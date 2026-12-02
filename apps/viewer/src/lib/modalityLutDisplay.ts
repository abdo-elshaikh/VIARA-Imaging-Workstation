/**
 * modalityLutDisplay.ts — RB-B-03: make the DISPLAY apply a non-identity
 * Modality LUT Sequence, so display and probe agree.
 *
 * Why a hook is needed: the DICOM Modality LUT Sequence (0028,3000) is NOT
 * applied anywhere in the Cornerstone WebGL display pipeline.
 * - The loader's preScale (`getScalingParameters`) carries ONLY the rescale
 *   slope/intercept (plus PT SUV / RTDOSE scaling) — the decode worker's
 *   `applyModalityLUT` is the rescale, not the sequence LUT.
 * - The loader DOES attach the sequence to the image (`image.modalityLUT`),
 *   but the WebGL StackViewport never reads it — only the CPU-fallback
 *   renderer does (`core/.../cpuFallback/rendering/getModalityLut.js`).
 *   The probe/ROI code, meanwhile, DID apply the sequence (when the loader
 *   had not already rescaled), so display and measurements disagreed in
 *   opposite directions for the two LUT types (RB-B §7).
 * - The fix applies the app-validated Modality LUT IN PLACE to the cached
 *   pixel array on `IMAGE_LOADED`, before the viewport's first render of
 *   that image: the Cornerstone voxel manager holds a reference to that
 *   exact array, so the viewport, the probe, ROI stats, MPR volumes and
 *   segmentation all see the same modality values afterwards.
 *
 * Rules (do not weaken them):
 * - Only when the loader did NOT already rescale (`preScale.scalingParameters`
 *   absent, i.e. slope==1 and intercept==0): applying the LUT on top of a
 *   rescale would double-transform. This matches the probe's pre-existing
 *   guard, so both sides agree in both branches.
 * - Only monochrome single-component images (`numberOfComponents === 1`):
 *   a colour image's interleaved RGBA array must never be LUT-mapped.
 * - Only when the decoded array's type can hold the LUT output range
 *   (`modalityLutFitsArray`): an 8-bit array cannot hold LUT values above
 *   255 — assigning them would wrap silently. Such files keep stored
 *   values on display (the probe still reports LUT-mapped values; the
 *   parse warning says so).
 * - Exactly once per pixel array (WeakSet): re-loads and re-renders never
 *   double-apply.
 * - After applying, `image.modalityLUT` is cleared so a CPU-fallback
 *   render can never apply the same LUT a second time.
 * - The registry holds references to the SAME ParsedLut objects the
 *   ParsedDicom records hold (no copies), and entries are removed when
 *   their study closes (`unregisterModalityLutImages`, called from App's
 *   close handlers) so the registry itself cannot retain parsed datasets.
 *
 * DICOMweb-loaded images are NOT registered (they never pass through
 * `parseDicomFile`, so the app has no validated ParsedLut for them) —
 * their Modality LUT is not applied by this hook; recorded in the
 * Phase 3 report as a known limitation.
 *
 * Pure module except for the one eventTarget listener installed by
 * `installModalityLutDisplayHook()` (called from `lib/cornerstone.ts`
 * during Cornerstone init, before any image loads). The per-image
 * application itself is a pure function of the image object and is
 * unit-tested without a browser.
 */
import { Enums, eventTarget } from '@cornerstonejs/core';
import {
  applyModalityLutInPlace,
  modalityLutFitsArray,
  type ParsedLut,
} from './lut';

/** imageId -> validated non-identity Modality LUT (same object as ParsedDicom.modalityLut). */
const registered = new Map<string, ParsedLut>();

/** Pixel arrays the LUT was already applied to (exactly-once guard). */
const appliedArrays = new WeakSet<object>();

/** Minimal shape of a Cornerstone loaded image this module touches. */
export interface LoadedImageLike {
  imageId: string;
  color?: boolean;
  numberOfComponents?: number;
  preScale?: { scalingParameters?: unknown };
  modalityLUT?: unknown;
  minPixelValue?: number;
  maxPixelValue?: number;
  imageFrame?: {
    smallestPixelValue?: number;
    largestPixelValue?: number;
  };
  getPixelData: () => ArrayLike<number>;
}

export type ModalityLutApplyOutcome =
  | 'applied'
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

/** Drop registry entries for closed images (called from App's close handlers). */
export function unregisterModalityLutImages(imageIds: readonly string[]): void {
  for (const id of imageIds) registered.delete(id);
}

/** True iff the given pixel array already had the Modality LUT applied in place (probe/ROI guard). */
export function isModalityLutApplied(values: ArrayLike<number>): boolean {
  return appliedArrays.has(values as unknown as object);
}

/**
 * Apply the registered Modality LUT to one loaded image, in place.
 * Returns what happened; 'applied' is the only outcome that changes pixels.
 */
export function applyModalityLutToLoadedImage(
  image: LoadedImageLike,
  lookup: (imageId: string) => ParsedLut | undefined = (id) => registered.get(id),
): ModalityLutApplyOutcome {
  const lut = lookup(image.imageId);
  if (!lut) return 'not-registered';
  if (image.preScale?.scalingParameters) return 'already-rescaled';
  if (image.color === true || image.numberOfComponents !== 1) return 'not-monochrome';
  let pixelData: ArrayLike<number>;
  try {
    pixelData = image.getPixelData();
  } catch {
    return 'no-pixel-data';
  }
  if (!pixelData || pixelData.length === 0) return 'no-pixel-data';
  if (appliedArrays.has(pixelData as unknown as object)) return 'already-applied';
  if (!modalityLutFitsArray(pixelData, lut)) return 'array-cannot-hold-lut';
  try {
    applyModalityLutInPlace(
      pixelData as ArrayLike<number> & { [index: number]: number },
      lut,
    );
  } catch {
    return 'no-pixel-data';
  }
  appliedArrays.add(pixelData as unknown as object);
  // CPU fallback would apply image.modalityLUT a second time at render:
  // clear it now that the pixels themselves carry the mapping.
  try {
    image.modalityLUT = undefined;
  } catch {
    /* non-writable in some mocks — the WeakSet still prevents a second in-place pass */
  }
  // Refresh the loader-computed min/max (they describe the pre-LUT pixels).
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < pixelData.length; i++) {
    const v = pixelData[i]!;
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
  return 'applied';
}

let installed = false;

/**
 * Install the IMAGE_LOADED hook once (called from `ensureCornerstoneInitialized`,
 * before any image loads, so the first render of an image already carries the
 * LUT). The loader resolves its load promise (which fires IMAGE_LOADED via
 * `handleImageLoadPromise`) before the viewport's own render continuation
 * runs, so the in-place transform lands before first paint.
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
      /* never break image loading because a LUT could not be applied */
    }
  }) as EventListener);
}
