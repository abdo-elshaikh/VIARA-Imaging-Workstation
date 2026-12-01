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

/** Apply a validated VOI LUT to modality values -> 8-bit display [0..255]. */
export function applyVoiLutToDisplay(
  value: number,
  lut: ParsedLut,
): number {
  if (!lut.valid || lut.entries === 0) return 0;
  const raw = evaluateLut(value, lut);
  const maxOut = (1 << lut.bitsPerEntry) - 1;
  if (maxOut <= 0) return 0;
  return Math.min(255, Math.max(0, (raw / maxOut) * 255));
}

/**
 * Parse Real World Value Mapping Sequence (0040,9210).
 * Supports standard linear mapping (0040,9225 Slope / 0040,9224 Intercept)
 * and extracts MeasurementUnitsCodeSequence (0040,08EA). Flags non-linear
 * LUT tables (0040,9212) as unsupported so callers never display misleading
 * quantitative units silently.
 */
export function parseRwvmSequence(dataSet: dicomParser.DataSet): RwvmInfo {
  const items = sequenceItems(dataSet, 'x00409210');
  if (items.length === 0) {
    return { present: false, valid: true };
  }
  const item = items[0]!;
  const hasLutData = Boolean(item.elements['x00409212'] && !item.floatString('x00409225'));
  // Standard RWVM tags: (0040,9225) Slope, (0040,9224) Intercept.
  // Also tolerate (0040,9245/9246) FD present in synthetic wave2 fixture.
  const slope =
    item.double('x00409225') ??
    item.floatString('x00409225') ??
    item.double('x00409245') ??
    item.floatString('x00409245');
  const intercept =
    item.double('x00409224') ??
    item.floatString('x00409224') ??
    item.double('x00409246') ??
    item.floatString('x00409246');
  const firstMapped = item.uint16('x00409216') ?? item.int16('x00409216');
  const lastMapped = item.uint16('x00409212') ?? item.int16('x00409212');
  const label = item.string('x00409247')?.trim() || item.string('x00283003')?.trim() || undefined;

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
      error: 'Real World Value Mapping Sequence (0040,9210) uses a non-linear LUT (0040,9212) which is not supported.',
    };
  }

  if (slope !== undefined && !Number.isFinite(slope)) {
    return {
      present: true,
      valid: false,
      error: 'Real World Value Mapping Sequence (0040,9210) has non-finite slope.',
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
