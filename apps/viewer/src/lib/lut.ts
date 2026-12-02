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
  data: Uint16Array;
  explanation?: string;
  modalityLutType?: string;
  error?: string;
}

export interface RwvmInfo {
  present: boolean;
  valid: boolean;
  slope?: number;
  intercept?: number;
  firstMapped?: number;
  lastMapped?: number;
  label?: string;
  unitsCode?: string;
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
      data: new Uint16Array(0),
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
      data: new Uint16Array(0),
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
      data: new Uint16Array(0),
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
      data: new Uint16Array(0),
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
      data: new Uint16Array(0),
      explanation,
      modalityLutType,
      error: `LUTData has ${available} entries, fewer than LUTDescriptor count ${entries}.`,
    };
  }

  const data = new Uint16Array(entries);
  let identity = true;
  if (isPacked8Bit) {
    const start = dataElement.dataOffset;
    for (let i = 0; i < entries; i++) {
      const v = item.byteArray[start + i]!;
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
          data: new Uint16Array(0),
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

/**
 * Apply a validated Modality LUT to a pixel array IN PLACE (same array
 * object, same length) -> the mutated array. Used by the display hook
 * (lib/modalityLutDisplay.ts): the Cornerstone voxel manager holds a
 * reference to this exact array, so only an in-place transform changes
 * what the viewport renders. Values are LUT integers, so the transform
 * is exact when the array's type can hold the LUT output range — callers
 * must check `modalityLutFitsArray` first (an 8-bit array cannot hold
 * LUT values above 255; assigning them would wrap silently).
 */
export function applyModalityLutInPlace(
  values: ArrayLike<number> & { [index: number]: number },
  lut: ParsedLut,
): void {
  if (!lut.valid) {
    throw new Error(`Cannot apply invalid Modality LUT: ${lut.error ?? 'unknown error'}`);
  }
  if (lut.identity) return;
  const first = lut.firstMapped;
  const last = lut.entries - 1;
  const data = lut.data;
  for (let i = 0; i < values.length; i++) {
    const idx = Math.round(values[i]!) - first;
    values[i] = idx <= 0 ? data[0]! : idx >= last ? data[last]! : data[idx]!;
  }
}

/** True iff every value of a validated Modality LUT fits in the given typed array without wrapping. */
export function modalityLutFitsArray(
  values: ArrayLike<number>,
  lut: ParsedLut,
): boolean {
  if (!lut.valid || lut.identity) return true;
  let maxEntry = 0;
  for (let i = 0; i < lut.entries; i++) {
    const v = lut.data[i]!;
    if (v > maxEntry) maxEntry = v;
  }
  if (values instanceof Uint8Array) return maxEntry <= 255;
  if (values instanceof Uint16Array) return maxEntry <= 65535;
  if (values instanceof Int16Array) return maxEntry <= 32767;
  if (values instanceof Uint32Array || values instanceof Int32Array) return true;
  if (values instanceof Float32Array || values instanceof Float64Array) return true;
  // Plain arrays / unknown typed arrays: assignment does not wrap.
  return true;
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
  /** Current viewport WW/WL range — the VOI-LUT sampling domain (display match). */
  voiRange?: { lower: number; upper: number };
}

export interface MeasuredValue {
  value: number;
  unit: string;
  /** Which step produced the value. */
  transform: 'rwvm' | 'voi-display' | 'modality';
}

export function transformMeasuredValue(
  raw: number,
  input: MeasuredValueInput,
): MeasuredValue {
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
  const rwvm = input.rwvmInfo;
  if (rwvm?.present && rwvm.valid && rwvm.slope !== undefined) {
    return {
      value: modalityValue * rwvm.slope + (rwvm.intercept ?? 0),
      unit: rwvm.unitsCode ?? 'RWV',
      transform: 'rwvm',
    };
  }
  const voi = input.voiLut;
  if (voi?.valid) {
    return {
      value: sampleVoiLutDisplayValue(modalityValue, voi, input.voiRange),
      unit: 'gray',
      transform: 'voi-display',
    };
  }
  return {
    value: modalityValue,
    unit: input.modality === 'CT' ? 'HU' : 'val',
    transform: 'modality',
  };
}

/**
 * Parse Real World Value Mapping Sequence (0040,9096).
 * DICOM PS3.3 C.11.8: the sequence tag is (0040,9096); (0040,9210) is
 * LUTLabel, which lives INSIDE the RWVM item (it is the label of the
 * mapping, not the sequence). Item tags: Real World Value Slope
 * (0040,9225, FD), Intercept (0040,9224, FD), First Value Mapped
 * (0040,9216, US), Last Value Mapped (0040,9211, US/SS), LUT Data
 * (0040,9212, US/SS — non-linear tables only), MeasurementUnitsCodeSequence
 * (0040,08EA). Supports standard linear mapping and extracts
 * MeasurementUnitsCodeSequence (0040,08EA). Flags non-linear LUT tables
 * (0040,9212) as unsupported so callers never display misleading
 * quantitative units silently.
 *
 * D-01 (2026-12-02): this previously read the sequence at (0040,9210)
 * (LUTLabel) and the slope/intercept from non-existent tags
 * (0040,9245)/(0040,9246), and read lastMapped from (0040,9212)
 * (LUT Data). Correct-tag files therefore earned no warning and their
 * RWVM was never applied; the wave2 fixture generator wrote the same
 * wrong tag, so the old unit test was circular.
 */
export function parseRwvmSequence(dataSet: dicomParser.DataSet): RwvmInfo {
  const items = sequenceItems(dataSet, 'x00409096');
  if (items.length === 0) {
    return { present: false, valid: true };
  }
  const item = items[0]!;
  const hasLutData = Boolean(item.elements['x00409212'] && !item.floatString('x00409225'));
  // Standard RWVM tags only: (0040,9225) Slope, (0040,9224) Intercept —
  // both FD (double) or DS (floatString). There are no (0040,9245/9246)
  // tags in the DICOM dictionary; tolerating them masked bad fixtures.
  const slope =
    item.double('x00409225') ??
    item.floatString('x00409225');
  const intercept =
    item.double('x00409224') ??
    item.floatString('x00409224');
  const firstMapped = item.uint16('x00409216') ?? item.int16('x00409216');
  const lastMapped = item.uint16('x00409211') ?? item.int16('x00409211');
  // LUTLabel (0040,9210) lives INSIDE the RWVM item.
  const label = item.string('x00409210')?.trim() || undefined;

  let unitsCode: string | undefined;
  const unitsSeq = sequenceItems(item, 'x004008ea');
  if (unitsSeq.length > 0) {
    unitsCode =
      unitsSeq[0]!.string('x00080100')?.trim() ||
      unitsSeq[0]!.string('x00080104')?.trim() ||
      undefined;
  }

  if (hasLutData && slope === undefined) {
    return {
      present: true,
      valid: false,
      unsupportedNonLinear: true,
      label,
      unitsCode,
      error: 'Real World Value Mapping Sequence (0040,9096) uses a non-linear LUT (0040,9212) which is not supported.',
    };
  }

  if (slope !== undefined && !Number.isFinite(slope)) {
    return {
      present: true,
      valid: false,
      error: 'Real World Value Mapping Sequence (0040,9096) has non-finite slope.',
    };
  }

  return {
    present: true,
    valid: true,
    slope: slope ?? 1,
    intercept: intercept ?? 0,
    firstMapped,
    lastMapped,
    label,
    unitsCode,
  };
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
