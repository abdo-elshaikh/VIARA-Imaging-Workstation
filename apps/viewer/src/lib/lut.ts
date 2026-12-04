/**
 * lut.ts — Validated DICOM Modality LUT, VOI LUT, RWVM, and Pixel Padding.
 *
 * Replaces warn-only LUT handling with verified LUT parsing & evaluation
 * (Section 7):
 * - Modality LUT Sequence (0028,3000): descriptor [entries, firstMapped, bits]
 *   and LUTData (0028,3006). Maps stored integer pixel values -> modality values.
 * - VOI LUT Sequence (0028,3010): maps modality values -> display range [0..255].
 * - Corrupt / truncated / unverifiable LUT sequences are flagged `valid: false`
 *   so callers can safely refuse affected objects rather than displaying
 *   clinically misleading images.
 * - Pixel Padding Value (0028,0120) & Pixel Padding Range Limit (0028,0121):
 *   signedness-aware exclusion for ROI stats and auto-windowing.
 *
 * Pure module: no Cornerstone imports, no DOM, no I/O.
 */
import type * as dicomParser from 'dicom-parser';

export interface ParsedLut {
  /** True iff descriptor & LUTData are present, consistent, and complete. */
  valid: boolean;
  /** True iff valid AND LUTData[i] === firstMapped + i for every entry. */
  identity: boolean;
  entries: number;
  firstMapped: number;
  bitsPerEntry: number;
  /**
   * LUT entries as SIGNED 32-bit values (P1 v0.2.0): LUT Data (0028,3006)
   * is US or SS per DICOM PS3.3 C.11 — an SS LUT with negative entries
   * (e.g. -100) must NOT be read as an unsigned 65436. Int32Array holds
   * both. All readers treat entries as plain numbers; the array type is
   * never written back to a file.
   */
  data: Int32Array;
  explanation?: string;
  modalityLutType?: string;
  error?: string;
}

export interface RwvmItem {
  slope: number;
  intercept: number;
  firstMapped: number;
  lastMapped: number;
  label?: string;
  unitsCode?: string;
  unitsMeaning?: string;
  unitsCodingScheme?: string;
  unitsCodingSchemeVersion?: string;
  unitCodeIdentity?: string;
  unitCodeIdentityValid?: boolean;
}

export interface RwvmInfo {
  present: boolean;
  valid: boolean;
  /** Validated linear parameters when unambiguous / single-range; undefined if invalid/ambiguous. */
  slope?: number;
  intercept?: number;
  firstMapped?: number;
  lastMapped?: number;
  label?: string;
  unitsCode?: string;
  unitsCodingScheme?: string;
  unitsCodingSchemeVersion?: string;
  unitCodeIdentity?: string;
  unitCodeIdentityValid?: boolean;
  /** All parsed linear items when valid or inspected. */
  items?: RwvmItem[];
  multipleItems?: boolean;
  ambiguous?: boolean;
  source?: 'top-level' | 'shared-functional-group' | 'per-frame-functional-group';
  /** Non-linear RWVM LUT data (0040,9212) when present without linear slope/intercept. */
  unsupportedNonLinear?: boolean;
  error?: string;
}

export interface PixelPaddingRange {
  paddingValue: number;
  rangeLimit?: number;
}

function sequenceItems(
  dataSet: dicomParser.DataSet,
  tag: string,
): dicomParser.DataSet[] {
  const el = dataSet.elements[tag];
  if (!el || !Array.isArray(el.items)) return [];
  const out: dicomParser.DataSet[] = [];
  for (const item of el.items) {
    if (item.dataSet) out.push(item.dataSet);
  }
  return out;
}

/** Sign-extend a 16-bit unsigned integer to signed int16 when PixelRepresentation == 1. */
export function interpret16BitSigned(raw: number, isSigned: boolean): number {
  if (!isSigned) return raw & 0xffff;
  return (raw << 16) >> 16;
}

/**
 * Parse one LUT Sequence item (Modality LUT 0028,3000 or VOI LUT 0028,3010).
 * Per DICOM PS3.3 C.11.1 / C.11.2:
 *   LUTDescriptor (0028,3002) = [numEntries (0 means 65536), firstMapped, bitsPerEntry]
 *   LUTData (0028,3006) = numEntries 16-bit entries (or packed 8-bit if bits==8 and length==entries).
 */
export function parseLutItem(
  item: dicomParser.DataSet,
  firstMappedIsSigned = false,
): ParsedLut {
  const rawCount = item.uint16('x00283002', 0);
  const rawFirst = item.uint16('x00283002', 1);
  const bitsPerEntry = item.uint16('x00283002', 2);
  const explanation = item.string('x00283003')?.trim() || undefined;
  const modalityLutType = item.string('x00283004')?.trim() || undefined;
  const dataElement = item.elements['x00283006'];

  if (
    rawCount === undefined ||
    rawFirst === undefined ||
    bitsPerEntry === undefined ||
    !dataElement
  ) {
    return {
      valid: false,
      identity: false,
      entries: 0,
      firstMapped: 0,
      bitsPerEntry: 0,
      data: new Int32Array(0),
      explanation,
      modalityLutType,
      error: 'LUTDescriptor (0028,3002) or LUTData (0028,3006) is missing or incomplete.',
    };
  }

  if (bitsPerEntry < 8 || bitsPerEntry > 16) {
    return {
      valid: false,
      identity: false,
      entries: 0,
      firstMapped: 0,
      bitsPerEntry,
      data: new Int32Array(0),
      explanation,
      modalityLutType,
      error: `Unsupported LUT bits-per-entry ${bitsPerEntry} (expected 8..16).`,
    };
  }

  const entries = rawCount === 0 ? 65536 : rawCount;
  const firstMapped = interpret16BitSigned(rawFirst, firstMappedIsSigned);

  if (dataElement.length === 0) {
    return {
      valid: false,
      identity: false,
      entries,
      firstMapped,
      bitsPerEntry,
      data: new Int32Array(0),
      explanation,
      modalityLutType,
      error: 'LUTData (0028,3006) is empty.',
    };
  }

  const isPacked8Bit = bitsPerEntry === 8 && dataElement.length === entries;
  if (!isPacked8Bit && dataElement.length % 2 !== 0) {
    return {
      valid: false,
      identity: false,
      entries,
      firstMapped,
      bitsPerEntry,
      data: new Int32Array(0),
      explanation,
      modalityLutType,
      error: `LUTData byte length ${dataElement.length} is odd for ${bitsPerEntry}-bit LUT.`,
    };
  }

  const available = isPacked8Bit ? dataElement.length : Math.floor(dataElement.length / 2);
  if (available < entries) {
    return {
      valid: false,
      identity: false,
      entries,
      firstMapped,
      bitsPerEntry,
      data: new Int32Array(0),
      explanation,
      modalityLutType,
      error: `LUTData has ${available} entries, fewer than LUTDescriptor count ${entries}.`,
    };
  }

  const data = new Int32Array(entries);
  let identity = true;
  if (isPacked8Bit) {
    const start = dataElement.dataOffset;
    for (let i = 0; i < entries; i++) {
      const v = item.byteArray[start + i]!;
      data[i] = v;
      if (v !== firstMapped + i) identity = false;
    }
  } else if (
    // P1 v0.2.0: LUT Data (0028,3006) is US or SS (DICOM PS3.3 C.11).
    // An SS LUT's negative entries must be read signed: the old code
    // always read uint16, so -100 came back as 65436 — the probe then
    // reported 65436 and the display hook refused the (bogus) range.
    // VR is absent in Implicit VR files: unsigned is the safe default
    // there, matching the old behaviour for every existing fixture.
    dataElement.vr === 'SS' &&
    typeof item.int16 === 'function'
  ) {
    for (let i = 0; i < entries; i++) {
      const v = item.int16('x00283006', i);
      if (v === undefined) {
        return {
          valid: false,
          identity: false,
          entries,
          firstMapped,
          bitsPerEntry,
          data: new Int32Array(0),
          explanation,
          modalityLutType,
          error: `LUTData entry ${i} could not be read.`,
        };
      }
      data[i] = v;
      if (v !== firstMapped + i) identity = false;
    }
  } else {
    for (let i = 0; i < entries; i++) {
      const v = item.uint16('x00283006', i);
      if (v === undefined) {
        return {
          valid: false,
          identity: false,
          entries,
          firstMapped,
          bitsPerEntry,
          data: new Int32Array(0),
          explanation,
          modalityLutType,
          error: `LUTData entry ${i} could not be read.`,
        };
      }
      data[i] = v;
      if (v !== firstMapped + i) identity = false;
    }
  }

  return {
    valid: true,
    identity,
    entries,
    firstMapped,
    bitsPerEntry,
    data,
    explanation,
    modalityLutType,
  };
}

/**
 * Parse a LUT sequence (0028,3000 or 0028,3010). Returns null if absent.
 * If multiple items exist, the first item is parsed and validated (multi-item
 * VOI LUTs offer alternatives; if any item is malformed it fails closed).
 */
export function parseLutSequence(
  dataSet: dicomParser.DataSet,
  tag: 'x00283000' | 'x00283010',
  firstMappedIsSigned = false,
): { present: boolean; lut: ParsedLut | null; itemCount: number } {
  const items = sequenceItems(dataSet, tag);
  if (items.length === 0) {
    return { present: false, lut: null, itemCount: 0 };
  }
  const parsed = parseLutItem(items[0]!, firstMappedIsSigned);
  // Check remaining items for structural validity too so no malformed item hides.
  for (let i = 1; i < items.length; i++) {
    const extra = parseLutItem(items[i]!, firstMappedIsSigned);
    if (!extra.valid) {
      return { present: true, lut: extra, itemCount: items.length };
    }
  }
  return { present: true, lut: parsed, itemCount: items.length };
}

/** Evaluate a single stored/modality value through a validated LUT (clamped at ends). */
export function evaluateLut(value: number, lut: ParsedLut): number {
  if (!lut.valid || lut.entries === 0) return value;
  const idx = Math.round(value) - lut.firstMapped;
  if (idx <= 0) return lut.data[0]!;
  if (idx >= lut.entries - 1) return lut.data[lut.entries - 1]!;
  return lut.data[idx]!;
}

/** Apply a validated Modality LUT to a pixel array -> Float32Array. */
export function applyModalityLut(
  values: ArrayLike<number>,
  lut: ParsedLut,
): Float32Array {
  if (!lut.valid) {
    throw new Error(`Cannot apply invalid Modality LUT: ${lut.error ?? 'unknown error'}`);
  }
  const out = new Float32Array(values.length);
  if (lut.identity) {
    for (let i = 0; i < values.length; i++) out[i] = values[i]!;
    return out;
  }
  const first = lut.firstMapped;
  const last = lut.entries - 1;
  const data = lut.data;
  for (let i = 0; i < values.length; i++) {
    const idx = Math.round(values[i]!) - first;
    out[i] = idx <= 0 ? data[0]! : idx >= last ? data[last]! : data[idx]!;
  }
  return out;
}

/** Apply a validated VOI LUT to modality values -> 8-bit display [0..255].
 * Normalisation mirrors @cornerstonejs/core's VOI-LUT sampler
 * (`createVOILUTSequenceTransferFunction`): the output scale is derived
 * from the LARGEST LUT entry (2^ceil(log2(max+1))-1), NOT from
 * bitsPerEntry — a 16-bit LUT whose entries only span 0..255 displays
 * 255 as white, not as ~1 gray level. The domain here is the LUT's own
 * [firstMapped, firstMapped+entries-1]; `sampleVoiLutDisplayValue`
 * below is the same sampler over an explicit (WW/WL) domain, which is
 * what the Cornerstone viewport actually uses — so the probe must use
 * that one to match the display.
 */
export function applyVoiLutToDisplay(
  value: number,
  lut: ParsedLut,
): number {
  if (!lut.valid || lut.entries === 0) return 0;
  const raw = evaluateLut(value, lut);
  const scale = voiLutOutputScale(lut);
  if (scale <= 0) return 0;
  return Math.min(255, Math.max(0, (raw / scale) * 255));
}

/**
 * Output scale of a VOI LUT: 2^ceil(log2(maxEntry+1))-1, exactly as
 * @cornerstonejs/core computes it (`getVOILUTOutputScale`). 0 when the
 * LUT's largest entry is <= 0 (unrenderable).
 */
export function voiLutOutputScale(lut: ParsedLut): number {
  if (!lut.valid || lut.entries === 0) return 0;
  let maxEntry = -Infinity;
  for (let i = 0; i < lut.entries; i++) {
    const v = lut.data[i]!;
    if (v > maxEntry) maxEntry = v;
  }
  if (maxEntry <= 0) return 0;
  return Math.pow(2, Math.ceil(Math.log2(maxEntry + 1))) - 1;
}

/**
 * Sample a validated VOI LUT to an 8-bit display value [0..255], mirroring
 * @cornerstonejs/core's `createVOILUTSampler` exactly: the input domain is
 * `voiRange` when given and non-degenerate (that is what the Cornerstone
 * StackViewport passes — the current WW/WL range), otherwise the LUT's own
 * [firstMapped, firstMapped+entries-1]; the LUT is sampled with linear
 * interpolation between entries and normalised by `voiLutOutputScale`.
 * This is the function the pixel probe and ROI stats use so a measured
 * value is the SAME display value the viewport shows for that pixel.
 */
export function sampleVoiLutDisplayValue(
  value: number,
  lut: ParsedLut,
  voiRange?: { lower: number; upper: number },
): number {
  if (!lut.valid || lut.entries === 0) return 0;
  const scale = voiLutOutputScale(lut);
  if (scale <= 0) return 0;
  const lower =
    voiRange && voiRange.upper !== voiRange.lower
      ? Math.min(voiRange.lower, voiRange.upper)
      : lut.firstMapped;
  const upper =
    voiRange && voiRange.upper !== voiRange.lower
      ? Math.max(voiRange.lower, voiRange.upper)
      : lut.firstMapped + lut.entries - 1;
  const span = upper - lower;
  const lastIndex = lut.entries - 1;
  let position: number;
  if (span <= 0) {
    return (value < lower ? lut.data[0]! : lut.data[lastIndex]!) / scale * 255;
  }
  position = Math.min(Math.max(((value - lower) / span) * lastIndex, 0), lastIndex);
  const index = Math.floor(position);
  const entry = lut.data[index]!;
  const fraction = position - index;
  const sampled = fraction
    ? entry + (lut.data[index + 1]! - entry) * fraction
    : entry;
  return Math.min(255, Math.max(0, (sampled / scale) * 255));
}

/** Apply a validated Modality LUT from `src` into pre-allocated `dst`. */
export function applyModalityLutInto(
  src: ArrayLike<number>,
  lut: ParsedLut,
  dst: { length: number; [index: number]: number },
): void {
  if (!lut.valid) {
    throw new Error(`Cannot apply invalid Modality LUT: ${lut.error ?? 'unknown error'}`);
  }
  const len = Math.min(src.length, dst.length);
  if (lut.identity) {
    for (let i = 0; i < len; i++) dst[i] = src[i]!;
    return;
  }
  const first = lut.firstMapped;
  const last = lut.entries - 1;
  const data = lut.data;
  for (let i = 0; i < len; i++) {
    const idx = Math.round(src[i]!) - first;
    dst[i] = idx <= 0 ? data[0]! : idx >= last ? data[last]! : data[idx]!;
  }
}

/**
 * Apply a validated Modality LUT to a pixel array IN PLACE (same array
 * object, same length) -> the mutated array. Used by the display hook
 * (lib/modalityLutDisplay.ts) when the array's type can hold the output
 * range without wrapping (`modalityLutFitsArray`).
 */
export function applyModalityLutInPlace(
  values: ArrayLike<number> & { [index: number]: number },
  lut: ParsedLut,
): void {
  applyModalityLutInto(values, lut, values);
}

/** Compute the inclusive min and max values produced by a validated LUT. */
export function lutOutputBounds(lut: ParsedLut): { min: number; max: number } {
  if (!lut.valid || lut.entries === 0) return { min: 0, max: 0 };
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < lut.entries; i++) {
    const v = lut.data[i]!;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return { min, max };
}

export type ModalityOutputArray =
  | Uint8Array
  | Int8Array
  | Uint16Array
  | Int16Array
  | Float32Array;

/**
 * Choose and allocate a Cornerstone/WebGL-compatible typed array capable
 * of holding every entry of `lut` without wrapping or precision loss
 * (IMG-02). Exact integers fit Float32Array up to +-16,777,216 (2^24);
 * returns null if outside that exact range.
 */
export function allocateSafeModalityOutputArray(
  lut: ParsedLut,
  length: number,
  preferSigned = false,
): ModalityOutputArray | null {
  const { min, max } = lutOutputBounds(lut);
  if (min >= 0 && max <= 255 && !preferSigned) return new Uint8Array(length);
  if (min >= -128 && max <= 127) return new Int8Array(length);
  if (min >= 0 && max <= 65535 && !preferSigned) return new Uint16Array(length);
  if (min >= -32768 && max <= 32767) return new Int16Array(length);
  if (min >= -16_777_216 && max <= 16_777_216) return new Float32Array(length);
  return null;
}

/**
 * True iff every value of a validated Modality LUT fits in the given typed
 * array without wrapping.
 */
export function modalityLutFitsArray(
  values: ArrayLike<number>,
  lut: ParsedLut,
): boolean {
  if (!lut.valid || lut.identity) return true;
  const { min: minEntry, max: maxEntry } = lutOutputBounds(lut);
  if (values instanceof Uint8Array) return minEntry >= 0 && maxEntry <= 255;
  if (values instanceof Int8Array) return minEntry >= -128 && maxEntry <= 127;
  if (values instanceof Uint16Array) return minEntry >= 0 && maxEntry <= 65535;
  if (values instanceof Int16Array) return minEntry >= -32768 && maxEntry <= 32767;
  if (values instanceof Uint32Array) return minEntry >= 0;
  if (values instanceof Int32Array) return true;
  if (values instanceof Float32Array) return minEntry >= -16_777_216 && maxEntry <= 16_777_216;
  if (values instanceof Float64Array) return true;
  return true;
}

/**
 * The inverse of a validated Modality LUT: stored value(s) for a modality
 * value. P1 v0.2.0 — pixel-padding exclusion after an in-place LUT
 * (item 3): the display hook overwrites stored values with LUT outputs,
 * so the padding predicate (defined on STORED values) cannot be evaluated
 * from the array directly. The inverse reconstructs the stored value
 * exactly when the forward map is unambiguous for that output.
 *
 * Forward map (evaluateLut): stored <= firstMapped clamps to data[0],
 * stored >= lastMapped clamps to data[last]. So the preimage of data[0]
 * is every stored value in [range.min, firstMapped] and the preimage of
 * data[last] is every stored value in [lastMapped, range.max]; interior
 * entries map 1:1. `storedRange` is the stored-value domain the image
 * can actually hold (unsigned 16-bit: [0, 65535]; signed: [-32768, 32767];
 * or the BitsStored range) — without it the clamp plateaus cannot be
 * sized, so the LUT domain itself is assumed (exact only inside it).
 * A modality value with zero preimages (not a LUT output) or more than
 * one (folded LUT, or a plateau wider than one stored value) inverts to
 * null: the caller must treat it as "not excludable", never guess.
 * Returns null when the LUT is invalid or identity (identity needs no
 * inversion: stored == modality).
 */
export interface ModalityLutInverse {
  /** Unique stored value for a modality value, or null when ambiguous/unknown. */
  storedFor(modalityValue: number): number | null;
  /** False when any LUT-produced value has more than one preimage in range. */
  exact: boolean;
}

const AMBIGUOUS = Number.NaN;

export function buildModalityLutInverse(
  lut: ParsedLut,
  storedRange?: { min: number; max: number },
): ModalityLutInverse | null {
  if (!lut.valid || lut.identity || lut.entries === 0) return null;
  const firstMapped = lut.firstMapped;
  const lastMapped = firstMapped + lut.entries - 1;
  const range = storedRange ?? { min: firstMapped, max: lastMapped };
  const map = new Map<number, number>();
  let exact = true;
  const record = (modalityValue: number, stored: number | typeof AMBIGUOUS): void => {
    const prev = map.get(modalityValue);
    if (prev === undefined) {
      map.set(modalityValue, stored);
      if (Number.isNaN(stored)) exact = false;
      return;
    }
    if (prev !== stored) {
      map.set(modalityValue, AMBIGUOUS);
      exact = false;
    }
  };
  // Low clamp plateau: every stored value in [range.min, firstMapped]
  // maps to data[0]. Exactly one such value -> unique; more -> ambiguous.
  const lowCount = Math.max(0, Math.min(firstMapped, range.max) - range.min + 1);
  if (lowCount === 1) record(lut.data[0]!, range.min);
  else if (lowCount > 1) record(lut.data[0]!, AMBIGUOUS);
  // High clamp plateau: every stored value in [lastMapped, range.max]
  // maps to data[last]. (When the LUT has one entry, low and high are
  // the same plateau: record() merges them into one ambiguous entry
  // unless the range holds exactly one stored value.)
  const highCount = Math.max(0, range.max - Math.max(lastMapped, range.min) + 1);
  if (lut.entries === 1) {
    const total = Math.max(0, range.max - range.min + 1);
    if (total === 1) record(lut.data[0]!, range.min);
    else if (total > 1) record(lut.data[0]!, AMBIGUOUS);
  } else if (highCount === 1) {
    record(lut.data[lut.entries - 1]!, range.max);
  } else if (highCount > 1) {
    record(lut.data[lut.entries - 1]!, AMBIGUOUS);
  }
  // Interior entries: stored = firstMapped + i, when inside the range.
  for (let i = 0; i < lut.entries; i++) {
    const stored = firstMapped + i;
    if (stored < range.min || stored > range.max) continue;
    // Entries already covered by a singleton plateau keep their value;
    // record() only flips to ambiguous on a genuine conflict.
    record(lut.data[i]!, stored);
  }
  return {
    storedFor(modalityValue: number): number | null {
      if (!Number.isInteger(modalityValue)) return null;
      const stored = map.get(modalityValue);
      if (stored === undefined || Number.isNaN(stored)) return null;
      return stored;
    },
    exact,
  };
}

/**
 * Is this modality value (a LUT output sitting in the pixel array) a
 * pixel-padding value? Inverts through `inverse` first; ambiguous or
 * unknown values are NOT padding (conservative: the pixel stays in the
 * stats, exactly as it does today when no exclusion is available).
 * A null inverse means "no inversion possible" — never padding.
 */
export function modalityValueIsPadding(
  modalityValue: number,
  inverse: ModalityLutInverse | null,
  padding: PixelPaddingRange | undefined,
): boolean {
  if (!padding || !inverse) return false;
  const stored = inverse.storedFor(modalityValue);
  if (stored === null) return false;
  return isPixelPadding(stored, padding);
}

/**
 * The single shared measurement transform (D-02 / RB-B-03, 2026-12-02):
 * one function used by the pixel probe and by every ROI finish path, so
 * measurements always use the SAME transformed values the display shows.
 *
 * Pipeline (DICOM PS3.3 C.11 order):
 *   stored --modality--> modality value --RWVM--> real-world value
 *   stored --modality--> modality value --VOI LUT--> display value (0-255)
 * 1. Modality step: when the loader already rescaled the pixels
 *    (`alreadyRescaled`, i.e. preScale.scalingParameters present) or the
 *    display hook already applied the Modality LUT in place
 *    (`modalityLutApplied`), the raw value IS the modality value. Otherwise
 *    the validated Modality LUT is applied when present (its identity case
 *    is a no-op); when no LUT is present the rescale is applied — in this
 *    branch the rescale is the identity anyway (the loader only reports
 *    `alreadyRescaled=false` when slope==1 and intercept==0).
 * 2. RWVM step (quantitative, wins over the VOI step): a valid linear RWVM
 *    maps the modality value to real-world units; the unit becomes the
 *    RWVM units code (fallback `RWV`). The display does NOT apply RWVM —
 *    that is not a split: the display shows a gray, the probe shows a
 *    real-world quantity.
 * 3. VOI step (display, only when no RWVM applies): a valid VOI LUT —
 *    identity or not — maps the modality value to the display value with
 *    the same sampler the Cornerstone viewport uses (same WW/WL domain),
 *    unit `gray`. The identity case is deliberately NOT skipped: an
 *    identity VOI LUT is a no-op only inside its own domain, but the
 *    sampler's input domain is the WW/WL range, so values outside that
 *    range clamp to the first/last entry (e.g. WW 2000/WL 1500 over
 *    stored 0..255 clamps everything to LUT[0] — 255 for the inverted
 *    LUT, 0 for the identity LUT). The display applies the LUT either
 *    way, so the probe must sample it either way; skipping identity
 *    would re-open the D-02 split in the other direction (found
 *    headlessly 2026-12-02: identity probe read 32.0 HU, display 0).
 * 4. Otherwise the modality value itself, unit `HU` for CT else `val`.
 */
export interface MeasuredValueInput {
  /** Exact pre-transform stored pixel value when known (required for independent RWVM on many-to-one / non-identity LUTs). */
  storedValue?: number;
  /** Loader pre-scaled the pixels (preScale.scalingParameters present). */
  alreadyRescaled: boolean;
  /** The display hook already applied the Modality LUT in place. */
  modalityLutApplied?: boolean;
  modalityLut?: ParsedLut | null;
  voiLut?: ParsedLut | null;
  rwvmInfo?: RwvmInfo;
  rescaleSlope?: number;
  rescaleIntercept?: number;
  modality?: string;
  /** Stored-value signedness (1 = signed, 0 = unsigned) for inverse recovery when storedValue is omitted. */
  pixelRepresentation?: number;
  /** Current viewport WW/WL range — the VOI-LUT sampling domain (display match). */
  voiRange?: { lower: number; upper: number };
}

export interface MeasuredValue {
  value: number;
  unit: string;
  /** Which step produced the value. */
  transform: 'rwvm' | 'voi-display' | 'modality';
  /** Canonical DICOM coded-unit identity, present for RWVM values. */
  unitCodeIdentity?: string;
  /** False when the RWVM unit code sequence is missing or malformed. */
  unitCodeIdentityValid?: boolean;
  /** Item index in the Real World Value Mapping Sequence. */
  rwvmMappingIndex?: number;
  /** True when RWVM exists for the image but storedValue fell outside mapped item bounds. */
  rwvmOutOfRange?: boolean;
}

export interface PixelRepresentations {
  stored: number | null;
  modality: number;
  realWorld: {
    status: 'mapped' | 'out-of-range' | 'invalid' | 'absent';
    value: number | null;
    unit?: string;
    label?: string;
    unitCodeIdentity?: string;
    unitCodeIdentityValid?: boolean;
    mappingIndex?: number;
  };
  voiDisplay: number | null;
}

/**
 * Resolve the exact stored pixel value from either explicit `storedValue`,
 * untransformed `raw`, exact rescale inverse, or unambiguous LUT inverse.
 */
export function resolveStoredPixelValue(
  raw: number,
  input: Pick<
    MeasuredValueInput,
    'storedValue' | 'alreadyRescaled' | 'modalityLutApplied' | 'modalityLut' | 'rescaleSlope' | 'rescaleIntercept' | 'pixelRepresentation'
  >,
): number | null {
  if (input.storedValue !== undefined && Number.isFinite(input.storedValue)) {
    return input.storedValue;
  }
  if (!input.alreadyRescaled && !input.modalityLutApplied) {
    return raw;
  }
  if (input.alreadyRescaled && !input.modalityLutApplied) {
    const slope = input.rescaleSlope ?? 1;
    const intercept = input.rescaleIntercept ?? 0;
    if (!Number.isFinite(slope) || slope === 0) return null;
    const recovered = (raw - intercept) / slope;
    const rounded = Math.round(recovered);
    return Math.abs(recovered - rounded) < 1e-6 ? rounded : recovered;
  }
  if (input.modalityLutApplied && input.modalityLut?.valid && !input.modalityLut.identity) {
    const storedRange =
      input.pixelRepresentation === 1
        ? { min: -32768, max: 32767 }
        : { min: 0, max: 65535 };
    const inv = buildModalityLutInverse(input.modalityLut, storedRange);
    return inv ? inv.storedFor(raw) : null;
  }
  return null;
}

export type RwvmEvalResult =
  | {
      status: 'mapped';
      value: number;
      unit: string;
      label?: string;
      unitCodeIdentity?: string;
      unitCodeIdentityValid?: boolean;
      mappingIndex: number;
    }
  | { status: 'out-of-range' }
  | { status: 'invalid'; error?: string }
  | { status: 'absent' };

/**
 * Evaluate Real World Value Mapping strictly from the STORED pixel value
 * per DICOM PS3.3 C.7.6.16.2.11.1.1 (never chained after Modality LUT or Rescale).
 */
export function evaluateRwvmFromStored(
  storedValue: number,
  rwvm: RwvmInfo | undefined,
): RwvmEvalResult {
  if (!rwvm || !rwvm.present) return { status: 'absent' };
  if (!rwvm.valid || rwvm.ambiguous) {
    return { status: 'invalid', error: rwvm.error };
  }
  if (rwvm.items && rwvm.items.length > 0) {
    const matches = rwvm.items
      .map((item, mappingIndex) => ({ item, mappingIndex }))
      .filter(
        ({ item }) => storedValue >= item.firstMapped && storedValue <= item.lastMapped,
      );
    if (matches.length === 0) return { status: 'out-of-range' };
    if (matches.length > 1) {
      return {
        status: 'invalid',
        error: 'Multiple overlapping RWVM items match stored pixel value.',
      };
    }
    const { item, mappingIndex } = matches[0]!;
    return {
      status: 'mapped',
      value: storedValue * item.slope + item.intercept,
      unit: item.unitsCode ?? 'RWV',
      label: item.label,
      unitCodeIdentity: item.unitCodeIdentity,
      unitCodeIdentityValid: item.unitCodeIdentityValid,
      mappingIndex,
    };
  }
  if (rwvm.slope !== undefined) {
    if (
      (rwvm.firstMapped !== undefined && storedValue < rwvm.firstMapped) ||
      (rwvm.lastMapped !== undefined && storedValue > rwvm.lastMapped)
    ) {
      return { status: 'out-of-range' };
    }
    return {
      status: 'mapped',
      value: storedValue * rwvm.slope + (rwvm.intercept ?? 0),
      unit: rwvm.unitsCode ?? 'RWV',
      label: rwvm.label,
      unitCodeIdentity: rwvm.unitCodeIdentity,
      unitCodeIdentityValid: rwvm.unitCodeIdentityValid,
      mappingIndex: 0,
    };
  }
  return { status: 'invalid', error: rwvm.error ?? 'Missing RWVM mapping parameters.' };
}

/**
 * Compute all four DICOM pixel value representations separately:
 *  1) Stored pixel value
 *  2) Modality-transformed value
 *  3) Real-world quantitative value (from stored, independent of Modality/Rescale)
 *  4) VOI/display value (from modality)
 */
export function computePixelRepresentations(
  raw: number,
  input: MeasuredValueInput,
): PixelRepresentations {
  const stored = resolveStoredPixelValue(raw, input);
  let modalityValue = raw;
  if (!input.alreadyRescaled && !input.modalityLutApplied) {
    if (input.modalityLut?.valid) {
      modalityValue = evaluateLut(raw, input.modalityLut);
    } else {
      const slope = input.rescaleSlope ?? 1;
      const intercept = input.rescaleIntercept ?? 0;
      modalityValue = raw * slope + intercept;
    }
  }
  let realWorld: PixelRepresentations['realWorld'] = { status: 'absent', value: null };
  if (input.rwvmInfo?.present) {
    if (!input.rwvmInfo.valid || stored === null) {
      realWorld = { status: 'invalid', value: null };
    } else {
      const rwRes = evaluateRwvmFromStored(stored, input.rwvmInfo);
      realWorld =
        rwRes.status === 'mapped'
          ? {
              status: 'mapped',
              value: rwRes.value,
              unit: rwRes.unit,
              label: rwRes.label,
              ...(rwRes.unitCodeIdentity !== undefined
                ? { unitCodeIdentity: rwRes.unitCodeIdentity }
                : {}),
              ...(rwRes.unitCodeIdentityValid !== undefined
                ? { unitCodeIdentityValid: rwRes.unitCodeIdentityValid }
                : {}),
              mappingIndex: rwRes.mappingIndex,
            }
          : { status: rwRes.status, value: null };
    }
  }
  const voi = input.voiLut;
  const voiDisplay = voi?.valid
    ? sampleVoiLutDisplayValue(modalityValue, voi, input.voiRange)
    : null;
  return {
    stored,
    modality: modalityValue,
    realWorld,
    voiDisplay,
  };
}

export function transformMeasuredValue(
  raw: number,
  input: MeasuredValueInput,
): MeasuredValue {
  const reps = computePixelRepresentations(raw, input);
  if (input.rwvmInfo?.present && input.rwvmInfo.valid) {
    if (reps.realWorld.status === 'mapped' && reps.realWorld.value !== null) {
      return {
        value: reps.realWorld.value,
        unit: reps.realWorld.unit ?? 'RWV',
        transform: 'rwvm',
        ...(reps.realWorld.unitCodeIdentity !== undefined
          ? { unitCodeIdentity: reps.realWorld.unitCodeIdentity }
          : {}),
        unitCodeIdentityValid: reps.realWorld.unitCodeIdentityValid ?? false,
        rwvmMappingIndex: reps.realWorld.mappingIndex ?? 0,
      };
    }
    if (reps.realWorld.status === 'out-of-range') {
      if (reps.voiDisplay !== null) {
        return { value: reps.voiDisplay, unit: 'gray', transform: 'voi-display', rwvmOutOfRange: true };
      }
      return {
        value: reps.modality,
        unit: input.modality === 'CT' ? 'HU' : 'val',
        transform: 'modality',
        rwvmOutOfRange: true,
      };
    }
  }
  if (reps.voiDisplay !== null) {
    return {
      value: reps.voiDisplay,
      unit: 'gray',
      transform: 'voi-display',
    };
  }
  return {
    value: reps.modality,
    unit: input.modality === 'CT' ? 'HU' : 'val',
    transform: 'modality',
  };
}

function readRwvmFloat(item: dicomParser.DataSet, tag: string): number | undefined {
  const el = item.elements[tag];
  if (!el) return undefined;
  const vr = el.vr;
  if (vr === 'FD') return item.double(tag);
  if (vr === 'FL') return item.float(tag);
  if (vr === 'DS') return item.floatString(tag);
  if (el.length === 8) return item.double(tag);
  if (el.length === 4) return item.float(tag);
  return item.double(tag) ?? item.floatString(tag);
}

function readRwvmBound(
  item: dicomParser.DataSet,
  tag: string,
  pixelRepresentation = 0,
): number | undefined {
  const el = item.elements[tag];
  if (!el) return undefined;
  if (el.vr === 'SS') return item.int16(tag);
  if (el.vr === 'US') return item.uint16(tag);
  return pixelRepresentation === 1 ? item.int16(tag) : item.uint16(tag);
}

function parseRwvmUnitIdentity(item: dicomParser.DataSet): {
  unitsCode?: string;
  unitsMeaning?: string;
  unitsCodingScheme?: string;
  unitsCodingSchemeVersion?: string;
  unitCodeIdentity?: string;
  unitCodeIdentityValid: boolean;
} {
  const unitsSeq = sequenceItems(item, 'x004008ea');
  if (unitsSeq.length !== 1) return { unitCodeIdentityValid: false };

  const unitItem = unitsSeq[0]!;
  const codeValue = unitItem.string('x00080100')?.trim() || undefined;
  const longCodeValue = unitItem.string('x00080119')?.trim() || undefined;
  const urnCodeValue = unitItem.string('x00080120')?.trim() || undefined;
  const codingScheme = unitItem.string('x00080102')?.trim() || undefined;
  const codingSchemeVersion = unitItem.string('x00080103')?.trim() || undefined;
  const meaning = unitItem.string('x00080104')?.trim() || undefined;
  const codes = [
    codeValue ? { type: 'code', value: codeValue } : undefined,
    longCodeValue ? { type: 'long-code', value: longCodeValue } : undefined,
    urnCodeValue ? { type: 'urn', value: urnCodeValue } : undefined,
  ].filter((code) => code !== undefined);
  const code = codes.length === 1 ? codes[0] : undefined;
  const valid =
    code !== undefined &&
    meaning !== undefined &&
    (code.type === 'urn' || codingScheme !== undefined) &&
    (codingSchemeVersion === undefined || codingScheme !== undefined);

  return {
    unitsCode: code?.value,
    unitsMeaning: meaning,
    unitsCodingScheme: codingScheme,
    unitsCodingSchemeVersion: codingSchemeVersion,
    unitCodeIdentity: valid
      ? JSON.stringify({
          codeType: code!.type,
          code: code!.value,
          codingSchemeDesignator: codingScheme ?? null,
          codingSchemeVersion: codingSchemeVersion ?? null,
        })
      : undefined,
    unitCodeIdentityValid: valid,
  };
}

function parseRwvmItemList(
  items: dicomParser.DataSet[],
  pixelRepresentation: number,
  source: NonNullable<RwvmInfo['source']>,
): RwvmInfo {
  const parsedItems: RwvmItem[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    const hasLutData = Boolean(item.elements['x00409212']);
    const slope = readRwvmFloat(item, 'x00409225');
    const intercept = readRwvmFloat(item, 'x00409224');
    const firstMapped = readRwvmBound(item, 'x00409216', pixelRepresentation);
    const lastMapped = readRwvmBound(item, 'x00409211', pixelRepresentation);
    const label = item.string('x00409210')?.trim() || undefined;
    const unitIdentity = parseRwvmUnitIdentity(item);
    const {
      unitsCode,
      unitsMeaning,
      unitsCodingScheme,
      unitsCodingSchemeVersion,
      unitCodeIdentity,
      unitCodeIdentityValid,
    } = unitIdentity;

    if (hasLutData && slope === undefined) {
      return {
        present: true,
        valid: false,
        unsupportedNonLinear: true,
        label,
        unitsCode,
        source,
        error: 'Real World Value Mapping Sequence (0040,9096) uses a non-linear LUT (0040,9212) which is not supported.',
      };
    }

    if (
      slope === undefined ||
      intercept === undefined ||
      firstMapped === undefined ||
      lastMapped === undefined
    ) {
      return {
        present: true,
        valid: false,
        label,
        unitsCode,
        source,
        multipleItems: items.length > 1,
        error: `Real World Value Mapping Sequence (0040,9096) item ${i + 1} is missing mandatory linear attributes (0040,9225 Slope / 0040,9224 Intercept / 0040,9216 First Value Mapped / 0040,9211 Last Value Mapped).`,
      };
    }

    if (!Number.isFinite(slope) || !Number.isFinite(intercept)) {
      return {
        present: true,
        valid: false,
        label,
        unitsCode,
        source,
        multipleItems: items.length > 1,
        error: `Real World Value Mapping Sequence (0040,9096) item ${i + 1} has non-finite slope or intercept.`,
      };
    }

    if (firstMapped > lastMapped) {
      return {
        present: true,
        valid: false,
        label,
        unitsCode,
        source,
        multipleItems: items.length > 1,
        error: `Real World Value Mapping Sequence (0040,9096) item ${i + 1} has invalid range (${firstMapped} > ${lastMapped}).`,
      };
    }

    parsedItems.push({
      slope,
      intercept,
      firstMapped,
      lastMapped,
      label,
      unitsCode,
      unitsMeaning,
      unitsCodingScheme,
      unitsCodingSchemeVersion,
      unitCodeIdentity,
      unitCodeIdentityValid,
    });
  }

  if (parsedItems.length > 1) {
    for (let i = 0; i < parsedItems.length; i++) {
      for (let j = i + 1; j < parsedItems.length; j++) {
        const a = parsedItems[i]!;
        const b = parsedItems[j]!;
        if (a.firstMapped <= b.lastMapped && b.firstMapped <= a.lastMapped) {
          return {
            present: true,
            valid: false,
            multipleItems: true,
            ambiguous: true,
            items: parsedItems,
            source,
            error: `Real World Value Mapping Sequence (0040,9096) contains ${parsedItems.length} overlapping mappings (${a.firstMapped}..${a.lastMapped} and ${b.firstMapped}..${b.lastMapped}) — refused to select one silently.`,
          };
        }
      }
    }
    return {
      present: true,
      valid: true,
      multipleItems: true,
      ambiguous: false,
      items: parsedItems,
      source,
    };
  }

  const single = parsedItems[0]!;
  return {
    present: true,
    valid: true,
    slope: single.slope,
    intercept: single.intercept,
    firstMapped: single.firstMapped,
    lastMapped: single.lastMapped,
    label: single.label,
    unitsCode: single.unitsCode,
    unitsCodingScheme: single.unitsCodingScheme,
    unitsCodingSchemeVersion: single.unitsCodingSchemeVersion,
    unitCodeIdentity: single.unitCodeIdentity,
    unitCodeIdentityValid: single.unitCodeIdentityValid,
    items: parsedItems,
    multipleItems: false,
    ambiguous: false,
    source,
  };
}

/**
 * Parse Real World Value Mapping Sequence (0040,9096) from Per-Frame
 * Functional Groups (5200,9230)[frameIndex0], Shared Functional Groups
 * (5200,9229), or top-level dataset, per DICOM PS3.3 C.7.6.16.2.11.
 */
export function parseRwvmSequence(
  dataSet: dicomParser.DataSet,
  pixelRepresentation = 0,
  frameIndex0 = 0,
): RwvmInfo {
  const perFrame = sequenceItems(dataSet, 'x52009230')[frameIndex0];
  if (perFrame) {
    const pfItems = sequenceItems(perFrame, 'x00409096');
    if (pfItems.length > 0) {
      return parseRwvmItemList(pfItems, pixelRepresentation, 'per-frame-functional-group');
    }
  }
  const shared = sequenceItems(dataSet, 'x52009229')[0];
  if (shared) {
    const shItems = sequenceItems(shared, 'x00409096');
    if (shItems.length > 0) {
      return parseRwvmItemList(shItems, pixelRepresentation, 'shared-functional-group');
    }
  }
  const topItems = sequenceItems(dataSet, 'x00409096');
  if (topItems.length > 0) {
    return parseRwvmItemList(topItems, pixelRepresentation, 'top-level');
  }
  return { present: false, valid: true };
}

/** Extract Pixel Padding Value (0028,0120) and Range Limit (0028,0121) with proper signedness. */
export function extractPixelPadding(
  dataSet: dicomParser.DataSet,
  pixelRepresentation = 0,
): PixelPaddingRange | undefined {
  const el = dataSet.elements['x00280120'];
  if (!el) return undefined;
  const isSigned = pixelRepresentation === 1;
  const raw = isSigned ? dataSet.int16('x00280120') : dataSet.uint16('x00280120');
  if (raw === undefined) return undefined;
  const limitEl = dataSet.elements['x00280121'];
  const rangeLimit = limitEl
    ? (isSigned ? dataSet.int16('x00280121') : dataSet.uint16('x00280121'))
    : undefined;
  return {
    paddingValue: raw,
    rangeLimit,
  };
}

/** True iff stored pixel value falls within the DICOM Pixel Padding range. */
export function isPixelPadding(
  storedValue: number,
  padding: PixelPaddingRange | undefined,
): boolean {
  if (!padding) return false;
  if (padding.rangeLimit === undefined) {
    return storedValue === padding.paddingValue;
  }
  const lo = Math.min(padding.paddingValue, padding.rangeLimit);
  const hi = Math.max(padding.paddingValue, padding.rangeLimit);
  return storedValue >= lo && storedValue <= hi;
}
