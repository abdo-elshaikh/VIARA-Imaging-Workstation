/**
 * modalityLutDisplay.ts — RB-B-03 + IMG-02 (v0.2.1): make the DISPLAY
 * apply a validated non-identity Modality LUT Sequence uniformly with
 * quantitative measurements, promoting the pixel buffer representation
 * whenever the raw stored typed array cannot hold the LUT output range
 * without wrapping (never leaving stored values on display while probes
 * report mapped values).
 *
 * Also hooks IMAGE_LOADED and IMAGE_CACHE_IMAGE_REMOVED so compact 1-bit
 * padding masks (IMG-03) and stored pixel buffers for RWVM (IMG-01) are
 * captured before mutation and freed on eviction/close.
 */
import { Enums, eventTarget, utilities } from '@cornerstonejs/core';
import {
  allocateSafeModalityOutputArray,
  applyModalityLutInPlace,
  applyModalityLutInto,
  modalityLutFitsArray,
  type ParsedLut,
} from './lut';
import {
  captureStoredPixelData,
  releaseEvictedImageBuffers,
  unregisterStoredPixelData,
} from './storedPixelRegistry';

/** imageId -> validated non-identity Modality LUT (same object as ParsedDicom.modalityLut). */
const registered = new Map<string, ParsedLut>();

/** Pixel arrays the LUT was already applied to (exactly-once guard). */
const appliedArrays = new WeakSet<object>();

export interface CornerstoneModalityLutObject {
  firstValueMapped?: number;
  numBitsPerEntry?: number;
  lut?: ArrayLike<number>;
  isSigned?: boolean;
}

/** Minimal shape of a Cornerstone loaded image this module touches. */
export interface LoadedImageLike {
  imageId: string;
  color?: boolean;
  numberOfComponents?: number;
  rows?: number;
  columns?: number;
  width?: number;
  height?: number;
  dataType?: string;
  sizeInBytes?: number;
  preScale?: { scalingParameters?: unknown };
  modalityLUT?: CornerstoneModalityLutObject | unknown;
  voxelManager?: unknown;
  minPixelValue?: number;
  maxPixelValue?: number;
  imageFrame?: {
    smallestPixelValue?: number;
    largestPixelValue?: number;
    pixelData?: ArrayLike<number>;
    pixelDataLength?: number;
  };
  getPixelData: () => ArrayLike<number>;
}

export type ModalityLutApplyOutcome =
  | 'applied'
  | 'applied-upgraded'
  | 'not-registered'
  | 'already-rescaled'
  | 'already-applied'
  | 'not-monochrome'
  | 'array-cannot-hold-lut'
  | 'no-pixel-data';

/** Register one parsed image's validated non-identity Modality LUT. No-op for identity/invalid LUTs. */
export function registerModalityLutImage(imageId: string, lut: ParsedLut | null | undefined): void {
  if (!lut || !lut.valid || lut.identity) return;
  registered.set(imageId, lut);
}

/** Drop registry entries and stored-pixel / padding-mask state for closed images. */
export function unregisterModalityLutImages(imageIds: readonly string[]): void {
  for (const id of imageIds) registered.delete(id);
  unregisterStoredPixelData(imageIds);
}

/** True iff the given pixel array already had the Modality LUT applied (in place or upgraded). */
export function isModalityLutApplied(values: ArrayLike<number>): boolean {
  return appliedArrays.has(values as unknown as object);
}

/** Parse Cornerstone-attached image.modalityLUT (e.g. raw WADO-RS path) into ParsedLut. */
function lutFromCornerstoneMetadata(raw: unknown): ParsedLut | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as CornerstoneModalityLutObject;
  if (!obj.lut || typeof obj.lut.length !== 'number' || obj.lut.length === 0) {
    return undefined;
  }
  const firstMapped = typeof obj.firstValueMapped === 'number' && Number.isFinite(obj.firstValueMapped)
    ? obj.firstValueMapped
    : 0;
  const entries = obj.lut.length;
  const bitsPerEntry = typeof obj.numBitsPerEntry === 'number' ? obj.numBitsPerEntry : 16;
  const data = new Int32Array(entries);
  let identity = true;
  for (let i = 0; i < entries; i++) {
    const rawVal = Number(obj.lut[i]);
    if (!Number.isFinite(rawVal)) return undefined;
    const v = obj.isSigned && rawVal >= 32768 ? rawVal - 65536 : Math.round(rawVal);
    data[i] = v;
    if (v !== firstMapped + i) identity = false;
  }
  if (identity) return undefined;
  return {
    valid: true,
    identity: false,
    entries,
    firstMapped,
    bitsPerEntry,
    data,
  };
}

function updateImagePixelBuffer(image: LoadedImageLike, target: ArrayLike<number> & ArrayBufferView): void {
  image.getPixelData = () => target;
  image.dataType = target.constructor.name;
  image.sizeInBytes = target.byteLength;
  if (image.imageFrame) {
    image.imageFrame.pixelData = target;
    image.imageFrame.pixelDataLength = target.length;
  }
  const width = image.columns ?? image.width;
  const height = image.rows ?? image.height;
  if (
    typeof width === 'number' &&
    width > 0 &&
    typeof height === 'number' &&
    height > 0 &&
    typeof utilities?.VoxelManager?.createImageVoxelManager === 'function'
  ) {
    try {
      image.voxelManager = utilities.VoxelManager.createImageVoxelManager({
        scalarData: target as Parameters<typeof utilities.VoxelManager.createImageVoxelManager>[0]['scalarData'],
        width,
        height,
        numberOfComponents: image.numberOfComponents ?? 1,
      });
    } catch {
      /* Test mocks without full Cornerstone runtime keep updated getPixelData */
    }
  }
}

/**
 * Apply the registered (or Cornerstone metadata-attached) Modality LUT to
 * one loaded image. Promotes the pixel array when the raw container cannot
 * represent the LUT range without wrapping (IMG-02).
 */
export function applyModalityLutToLoadedImage(
  image: LoadedImageLike,
  lookup: (imageId: string) => ParsedLut | undefined = (id) => registered.get(id),
): ModalityLutApplyOutcome {
  let pixelData: ArrayLike<number>;
  try {
    pixelData = image.getPixelData();
  } catch {
    return 'no-pixel-data';
  }
  if (!pixelData || pixelData.length === 0) return 'no-pixel-data';

  // Capture exact stored values / 1-bit padding mask BEFORE any LUT overwrite
  // when Cornerstone did not pre-scale in the decode worker.
  if (!image.preScale?.scalingParameters && !appliedArrays.has(pixelData as unknown as object)) {
    captureStoredPixelData(image.imageId, pixelData);
  }

  const lut = lookup(image.imageId) ?? lutFromCornerstoneMetadata(image.modalityLUT);
  if (!lut) return 'not-registered';
  if (image.preScale?.scalingParameters) return 'already-rescaled';
  if (image.color === true || image.numberOfComponents !== 1) return 'not-monochrome';
  if (appliedArrays.has(pixelData as unknown as object)) return 'already-applied';

  let outcome: ModalityLutApplyOutcome = 'applied';
  let resultArray: ArrayLike<number> = pixelData;

  if (modalityLutFitsArray(pixelData, lut)) {
    try {
      applyModalityLutInPlace(
        pixelData as ArrayLike<number> & { [index: number]: number },
        lut,
      );
    } catch {
      return 'no-pixel-data';
    }
  } else {
    const preferSigned = pixelData instanceof Int8Array || pixelData instanceof Int16Array;
    const upgraded = allocateSafeModalityOutputArray(lut, pixelData.length, preferSigned);
    if (!upgraded) {
      return 'array-cannot-hold-lut';
    }
    try {
      applyModalityLutInto(pixelData, lut, upgraded);
      updateImagePixelBuffer(image, upgraded);
      resultArray = upgraded;
      outcome = 'applied-upgraded';
    } catch {
      return 'no-pixel-data';
    }
  }

  appliedArrays.add(resultArray as unknown as object);
  // CPU fallback would apply image.modalityLUT a second time at render:
  // clear it now that the pixels themselves carry the mapping.
  try {
    image.modalityLUT = undefined;
  } catch {
    /* non-writable in some mocks */
  }
  // Refresh min/max for the mapped array so initial windowing/texture bounds match.
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < resultArray.length; i++) {
    const v = resultArray[i]!;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (Number.isFinite(min) && Number.isFinite(max)) {
    try {
      image.minPixelValue = min;
      image.maxPixelValue = max;
      if (image.imageFrame) {
        image.imageFrame.smallestPixelValue = min;
        image.imageFrame.largestPixelValue = max;
      }
    } catch {
      /* best-effort */
    }
  }
  return outcome;
}

let installed = false;

/**
 * Install the IMAGE_LOADED and IMAGE_CACHE_IMAGE_REMOVED hooks once
 * (called from `ensureCornerstoneInitialized`).
 */
export function installModalityLutDisplayHook(): void {
  if (installed) return;
  installed = true;
  eventTarget.addEventListener(Enums.Events.IMAGE_LOADED, ((ev: Event) => {
    const detail = (ev as CustomEvent).detail as { image?: LoadedImageLike } | undefined;
    if (!detail?.image) return;
    try {
      applyModalityLutToLoadedImage(detail.image);
    } catch {
      /* never break image loading because a LUT could not be processed */
    }
  }) as EventListener);
  eventTarget.addEventListener(Enums.Events.IMAGE_CACHE_IMAGE_REMOVED, ((ev: Event) => {
    const detail = (ev as CustomEvent).detail as { imageId?: string } | undefined;
    if (detail?.imageId) {
      releaseEvictedImageBuffers(detail.imageId);
    }
  }) as EventListener);
}
