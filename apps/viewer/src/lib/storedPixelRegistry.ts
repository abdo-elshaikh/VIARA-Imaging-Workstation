/**
 * storedPixelRegistry.ts — Explicit memory ownership for pre-transform
 * stored pixel arrays and compact bit-packed pixel-padding masks
 * (IMG-01 / IMG-03, v0.2.1).
 *
 * Why this exists:
 *  - Cornerstone's decode worker (`preScale`) and the Modality LUT
 *    display hook (`modalityLutDisplay.ts`) overwrite the cached image
 *    buffer with modality-transformed values so the GPU viewport and
 *    MPR volumes display HU / modality units consistently.
 *  - However, DICOM PS3.3 C.7.6.16.2.11.1.1 defines Real World Value
 *    Mapping (RWVM) on STORED pixel values independently of Rescale or
 *    Modality LUT, and Pixel Padding (0028,0120)/(0028,0121) is ALSO
 *    defined on STORED integer pixel values. Many-to-one or clamped
 *    Modality LUTs cannot be inverted unambiguously after overwrite.
 *
 * Ownership & bounds:
 *  - A compact 1-bit-per-pixel `Uint8Array` padding mask (1 bit =
 *    Math.ceil(N / 8) bytes; 32 KiB for 512x512) is built ONCE from
 *    exact stored pixels before overwrite whenever Pixel Padding exists.
 *  - Exact stored pixel arrays are retained ONLY when RWVM needs them
 *    (or transiently until IMAGE_LOADED finishes building the padding
 *    mask). Images without RWVM release `storedPixels` as soon as the
 *    1-bit padding mask is derived.
 *  - Every entry is keyed by `imageId` and evicted automatically on
 *    study close (`unregisterStoredPixelData`) AND Cornerstone's
 *    `IMAGE_CACHE_IMAGE_REMOVED` event.
 *
 * Pure module except for Weak/Map state: no DOM, no Cornerstone runtime
 * imports.
 */
import type { ParsedLut, PixelPaddingRange, RwvmInfo } from './lut';
import { isPixelPadding } from './lut';

export type StoredTypedArray =
  | Uint8Array
  | Int8Array
  | Uint16Array
  | Int16Array;

export interface StoredPixelConfig {
  modalityLut?: ParsedLut | null;
  pixelPadding?: PixelPaddingRange;
  pixelRepresentation?: number;
  bitsStored?: number;
  rescaleSlope?: number;
  rescaleIntercept?: number;
  rwvmInfo?: RwvmInfo;
}

export interface StoredPixelRecord extends StoredPixelConfig {
  storedPixels?: StoredTypedArray;
  paddingMask?: Uint8Array;
  pixelCount?: number;
}

const registry = new Map<string, StoredPixelRecord>();

/** Compute a compact 1-bit-per-pixel mask from exact stored pixels. */
export function buildPaddingMask(
  storedValues: ArrayLike<number>,
  padding: PixelPaddingRange,
): Uint8Array {
  const byteLen = Math.ceil(storedValues.length / 8);
  const mask = new Uint8Array(byteLen);
  for (let i = 0; i < storedValues.length; i++) {
    if (isPixelPadding(storedValues[i]!, padding)) {
      mask[i >>> 3]! |= 1 << (i & 7);
    }
  }
  return mask;
}

/** Query one bit from a 1-bit-per-pixel padding mask. */
export function isPaddingBitSet(mask: Uint8Array, index: number): boolean {
  const byteIdx = index >>> 3;
  if (byteIdx < 0 || byteIdx >= mask.length) return false;
  return (mask[byteIdx]! & (1 << (index & 7))) !== 0;
}

/** Register parse-time metadata for one imageId. */
export function registerStoredPixelConfig(
  imageId: string,
  config: StoredPixelConfig,
): void {
  const hasUsefulConfig =
    Boolean(config.modalityLut && config.modalityLut.valid && !config.modalityLut.identity) ||
    Boolean(config.pixelPadding) ||
    Boolean(config.rwvmInfo?.present);
  if (!hasUsefulConfig) {
    registry.delete(imageId);
    return;
  }
  const existing = registry.get(imageId);
  registry.set(imageId, {
    ...existing,
    ...config,
  });
}

/** Copy a raw typed pixel array if not already copied. */
function cloneStoredTypedArray(values: ArrayLike<number>, isSigned: boolean, bytesPerSample = 2): StoredTypedArray {
  if (values instanceof Uint8Array) return new Uint8Array(values);
  if (values instanceof Int8Array) return new Int8Array(values);
  if (values instanceof Uint16Array) return new Uint16Array(values);
  if (values instanceof Int16Array) return new Int16Array(values);
  if (bytesPerSample === 1) {
    const out = isSigned ? new Int8Array(values.length) : new Uint8Array(values.length);
    for (let i = 0; i < values.length; i++) out[i] = values[i]!;
    return out;
  }
  const out = isSigned ? new Int16Array(values.length) : new Uint16Array(values.length);
  for (let i = 0; i < values.length; i++) out[i] = values[i]!;
  return out;
}

/**
 * Capture stored pixel values & padding mask directly from true stored
 * values (e.g. uncompressed parse-time frame OR at IMAGE_LOADED before
 * preScale / in-place Modality LUT overwrite).
 */
export function captureStoredPixelData(
  imageId: string,
  storedValues: ArrayLike<number>,
  bytesPerSample = 2,
): void {
  const rec = registry.get(imageId);
  if (!rec) return;
  rec.pixelCount = storedValues.length;
  if (rec.pixelPadding && !rec.paddingMask) {
    rec.paddingMask = buildPaddingMask(storedValues, rec.pixelPadding);
  }
  if (rec.rwvmInfo?.present && rec.rwvmInfo.valid && !rec.storedPixels) {
    rec.storedPixels = cloneStoredTypedArray(
      storedValues,
      rec.pixelRepresentation === 1,
      bytesPerSample,
    );
  }
}

export function getStoredPixelRecord(imageId: string): StoredPixelRecord | undefined {
  return registry.get(imageId);
}

export function getStoredPixelArray(imageId: string): StoredTypedArray | undefined {
  return registry.get(imageId)?.storedPixels;
}

export function getPaddingMask(imageId: string): Uint8Array | undefined {
  return registry.get(imageId)?.paddingMask;
}

/** Release stored arrays and padding masks for closed or cache-evicted imageIds. */
export function unregisterStoredPixelData(imageIds?: readonly string[]): void {
  if (!imageIds) {
    registry.clear();
    return;
  }
  for (const id of imageIds) {
    registry.delete(id);
  }
}

/** Release cached pixel buffers on Cornerstone cache eviction while keeping parse metadata if re-loaded. */
export function releaseEvictedImageBuffers(imageId: string): void {
  const rec = registry.get(imageId);
  if (!rec) return;
  rec.storedPixels = undefined;
  rec.paddingMask = undefined;
}

/** Telemetry for Section 11 memory profiling. */
export function getStoredPixelMemoryStats(): {
  entryCount: number;
  storedPixelBuffers: number;
  storedPixelBytes: number;
  paddingMaskCount: number;
  paddingMaskBytes: number;
} {
  let storedPixelBuffers = 0;
  let storedPixelBytes = 0;
  let paddingMaskCount = 0;
  let paddingMaskBytes = 0;
  for (const rec of registry.values()) {
    if (rec.storedPixels) {
      storedPixelBuffers += 1;
      storedPixelBytes += rec.storedPixels.byteLength;
    }
    if (rec.paddingMask) {
      paddingMaskCount += 1;
      paddingMaskBytes += rec.paddingMask.byteLength;
    }
  }
  return {
    entryCount: registry.size,
    storedPixelBuffers,
    storedPixelBytes,
    paddingMaskCount,
    paddingMaskBytes,
  };
}
