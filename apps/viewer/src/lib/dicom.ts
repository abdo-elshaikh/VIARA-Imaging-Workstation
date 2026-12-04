/**
 * dicom.ts — local DICOM import, tag extraction and study/series grouping.
 *
 * Primary MVP path is local files. Parsing uses dicom-parser directly
 * (real tags, never fabricated); rendering uses the Cornerstone
 * wadouri file loader (imageId = wadouri:<file-id>).
 *
 * Grouping key is ALWAYS StudyInstanceUID / SeriesInstanceUID — never
 * the filename. Files missing a StudyInstanceUID are grouped under one
 * explicitly labelled "missing StudyInstanceUID" bucket.
 */

import * as dicomParser from 'dicom-parser';
import { wadouri } from '@cornerstonejs/dicom-image-loader';
import * as pako from 'pako';
import {
  sortImagesByGeometry,
  type ImageGeometry,
  type Vec3,
} from './geometry';
import {
  hasPatientIdentityConflict,
  type IdentityScope,
  type PatientAuthority,
  type PatientIdentity,
} from './patientIdentity';
import {
  allocateSafeModalityOutputArray,
  applyModalityLut,
  extractPixelPadding,
  isPixelPadding,
  parseLutSequence,
  parseRwvmSequence,
  type ParsedLut,
  type PixelPaddingRange,
  type RwvmInfo,
} from './lut';
import { clearMetadataCache, removeFileManagerEntries } from './loaderCache';
import { registerModalityLutImage, unregisterModalityLutImages } from './modalityLutDisplay';
import { captureStoredPixelData, registerStoredPixelConfig, unregisterStoredPixelData } from './storedPixelRegistry';

export interface PerFrameMetadata {
  temporalPositionIndex?: number;
  stackId?: string;
  inStackPositionNumber?: number;
  acquisitionDateTime?: string;
}

export interface ParsedDicom extends PatientIdentity {
  file: File;
  /** Cornerstone imageId, e.g. `dicomfile:0` or `dicomfile:0?frame=2`. */
  imageId: string;
  patientID?: string;
  /** Issuer of Patient ID (0010,0021) — part of the patient identity
   * (A2-06): the same PatientID under different issuers is a
   * different patient and must never merge silently. */
  issuerOfPatientID?: string;
  patientAuthority?: PatientAuthority;
  patientName?: string;
  studyInstanceUID?: string;
  seriesInstanceUID?: string;
  sopInstanceUID?: string;
  /** SHA-256 (or FNV-1a fallback) content hash, computed ONLY for
   * files without a SOP Instance UID (A2-08) — their stable dedupe
   * identity, so a re-import is recognised as a duplicate instead of
   * silently doubling the stack. */
  contentHash?: string;
  /** SOP Class UID (0008,0016), when the file carries one. */
  sopClassUID?: string;
  /** Transfer Syntax UID (0002,0010), when the file carries one. */
  transferSyntaxUID?: string;
  /** A2-04 — a Modality LUT Sequence (0028,3000) with at least one item is present. */
  modalityLutPresent?: boolean;
  /** A2-04 — a VOI LUT Sequence (0028,3010) with at least one item is present. */
  voiLutPresent?: boolean;
  /** A2-04 — a Real World Value Mapping Sequence (0040,9096) with at least one item is present. */
  rwvmPresent?: boolean;
  /** Validated parsed Modality LUT (applied to pixel probe, ROI, and thumbnail). */
  modalityLut?: ParsedLut | null;
  /** Validated parsed VOI LUT. */
  voiLut?: ParsedLut | null;
  /** Validated RWVM parameters. */
  rwvmInfo?: RwvmInfo;
  /**
   * A2-05 — where the image geometry came from: the top-level
   * IPP/IOP/PixelSpacing tags, or the Shared/Per-Frame Functional
   * Groups (enhanced objects carry geometry only there).
   */
  geometrySource?: 'top-level' | 'functional-groups';
  modality?: string;
  studyDate?: string;
  seriesDescription?: string;
  instanceNumber?: number;
  rows?: number;
  columns?: number;
  bitsStored?: number;
  pixelRepresentation?: number;
  samplesPerPixel?: number;
  planarConfiguration?: number;
  pixelPadding?: PixelPaddingRange;
  photometricInterpretation?: string;
  pixelSpacing?: [number, number];
  imagePositionPatient?: Vec3;
  imageOrientationPatient?: [Vec3, Vec3];
  rescaleSlope?: number;
  rescaleIntercept?: number;
  sliceThickness?: number;
  windowCenter?: number;
  windowWidth?: number;
  /** Frame of Reference UID (0020,0052), when the file carries one. */
  frameOfReferenceUID?: string;
  /** Number of Frames (0028,0008), 1 when absent. */
  numberOfFrames?: number;
  /** 1-based frame index inside a multiframe object (1 for single-frame). */
  frameNumber?: number;
  /** Nominal frame duration in ms (0018,1063 FrameTime or derived from CineRate). */
  frameTimeMs?: number;
  /** Recommended cine playback rate in fps (0018,0040 / 0008,2144 / FrameTime). */
  recommendedFps?: number;
  /** Per-frame content metadata from (0020,9111). */
  perFrameMeta?: PerFrameMetadata;
  /** Null when the geometry tags needed for calibration are absent. */
  geometry: ImageGeometry | null;
  parseWarnings: string[];
}

export interface Series {
  seriesInstanceUID: string;
  modality?: string;
  seriesDescription?: string;
  isMultiframe?: boolean;
  recommendedFps?: number;
  images: ParsedDicom[];
}

export interface Study extends PatientIdentity {
  studyInstanceUID: string;
  patientID?: string;
  /** Issuer of Patient ID (0010,0021) — part of the study identity (A2-06). */
  issuerOfPatientID?: string;
  patientAuthority?: PatientAuthority;
  identityScope?: IdentityScope;
  patientName?: string;
  studyDate?: string;
  modalities: string[];
  series: Series[];
}

export const MISSING_STUDY_UID = '__missing-study-instance-uid__';
export const MISSING_SERIES_UID = '__missing-series-instance-uid__';

const SUPPORTED_TRANSFER_SYNTAXES = new Set([
  '1.2.840.10008.1.2', // Implicit VR Little Endian
  '1.2.840.10008.1.2.1', // Explicit VR Little Endian
  '1.2.840.10008.1.2.2', // Explicit VR Big Endian
]);

/**
 * A5-01 — the transfer syntaxes the Cornerstone DICOM image loader
 * can actually decode. This mirrors the switch in
 * `@cornerstonejs/dicom-image-loader/.../imageLoader/decodeImageFrame.js`
 * (anything else there ends in
 * `Promise.reject(new Error('No decoder for transfer syntax ...'))`).
 * The import gate refuses anything outside this set BEFORE the file
 * can be listed as a normal study — the loader's rejection used to
 * be swallowed downstream and the file presented as a silent black
 * viewport. Keep this list in sync with the loader version in
 * package.json (currently @cornerstonejs/dicom-image-loader 4.x).
 * Note the `3.2.840...` entry: the loader really does list the
 * 3.2-prefixed JPEG 2000 Part 2 UID (a typo in the loader itself) —
 * it is mirrored here deliberately, not fixed.
 */
export const LOADER_SUPPORTED_TRANSFER_SYNTAXES: ReadonlySet<string> = new Set([
  '1.2.840.10008.1.2', // Implicit VR Little Endian
  '1.2.840.10008.1.2.1', // Explicit VR Little Endian
  '1.2.840.10008.1.2.2', // Explicit VR Big Endian
  '1.2.840.10008.1.2.1.99', // Deflated Explicit VR Little Endian
  '1.2.840.10008.1.2.1.98', // Fragmentable MP4
  '1.2.840.10008.1.2.8.1', // Papyrus 3 Implicit VR Little Endian
  '1.2.840.10008.1.2.5', // RLE Lossless
  '1.2.840.10008.1.2.4.50', // JPEG Baseline (Process 1)
  '1.2.840.10008.1.2.4.51', // JPEG Extended (Process 2 & 4)
  '1.2.840.10008.1.2.4.53', // JPEG Spectral Selection, Non-Hierarchical (6-8)
  '1.2.840.10008.1.2.4.55', // JPEG Full Progression, Non-Hierarchical (10-12)
  '1.2.840.10008.1.2.4.57', // JPEG Lossless, Non-Hierarchical (14)
  '1.2.840.10008.1.2.4.70', // JPEG Lossless, Non-Hierarchical, First-Order Prediction (14)
  '1.2.840.10008.1.2.4.80', // JPEG-LS Lossless
  '1.2.840.10008.1.2.4.81', // JPEG-LS Near-Lossless
  '1.2.840.10008.1.2.4.90', // JPEG 2000 Lossless
  '1.2.840.10008.1.2.4.91', // JPEG 2000
  '3.2.840.10008.1.2.4.96', // JPEG 2000 Part 2 (loader's own 3.2-prefixed UID)
  '1.2.840.10008.1.2.4.201', // High-Throughput JPEG 2000 Lossless
  '1.2.840.10008.1.2.4.202', // High-Throughput JPEG 2000 Lossy
  '1.2.840.10008.1.2.4.203', // High-Throughput JPEG 2000 with RPCL
  '1.2.840.10008.1.2.4.110', // JPEG XL Lossless
  '1.2.840.10008.1.2.4.111', // JPEG XL JPEG Recompression
  '1.2.840.10008.1.2.4.112', // JPEG XL
]);

/**
 * A6-02 — declared import size caps for local (web) imports.
 * A file over the per-file cap is refused BEFORE its bytes are read
 * (parseDicomFile checks `file.size` first); a batch over the batch
 * cap is refused by the caller before any file in it is parsed.
 * The limits are deliberately the same as the desktop IPC path's
 * 1 GiB per-file cap, so one number is quoted everywhere.
 */
export const MAX_IMPORT_FILE_BYTES = 1024 * 1024 * 1024; // 1 GiB per file
export const MAX_IMPORT_BATCH_BYTES = 4 * 1024 * 1024 * 1024; // 4 GiB per batch
/** A6-02 — decoded-pixel caps for encapsulated (compressed) frames:
 * a single declared frame over 64M pixels (8192x8192), or a file
 * whose declared frames total over 256M pixels, is refused
 * pre-decode. The caps use the DECLARED geometry, so they bite
 * before any decoder allocates. */
export const MAX_DECODED_PIXELS_PER_FRAME = 64 * 1024 * 1024;
export const MAX_DECODED_PIXELS_PER_FILE = 256 * 1024 * 1024;

/** Human-readable GiB value, e.g. `1 GiB` / `4 GiB` (used in refusal messages). */
export function formatGiB(bytes: number): string {
  return `${bytes / (1024 * 1024 * 1024)} GiB`;
}

/**
 * A2-01 — validate a decoded frame's pixel count against what the
 * image header promises. The loader's own length check is
 * tautological (decodeImageFrameWorker sets `pixelDataLength` FROM
 * the decoded array, so a decoder that returns a wrong-length array
 * passes it) — a JPEG Lossless 4.57 decode returned 3x the pixels
 * and rendered as a silent black viewport. Returns an explicit error
 * message, or null when the frame is exactly as promised.
 * `numberOfComponents` is the image's own component count (1 for
 * monochrome, 3 for RGB after the loader's RGBA strip, 4 for RGBA).
 */
export function decodedPixelCountError(
  rows: number | undefined,
  columns: number | undefined,
  numberOfComponents: number | undefined,
  actualLength: number | undefined,
): string | null {
  if (
    !rows || !columns || !numberOfComponents ||
    rows <= 0 || columns <= 0 || numberOfComponents <= 0
  ) {
    return 'Decoded image has no usable dimensions (rows, columns or components missing) — the decoder returned an invalid frame and the image is not displayed.';
  }
  if (actualLength === undefined || actualLength === null) {
    return 'Decoded image has no pixel data — the decoder returned an empty frame and the image is not displayed.';
  }
  const expected = rows * columns * numberOfComponents;
  if (actualLength !== expected) {
    return (
      `Decoded pixel data has ${actualLength} values but ${rows}x${columns} ` +
      `with ${numberOfComponents} component(s) needs ${expected} — the decoder ` +
      `returned a corrupt frame and the image is not displayed.`
    );
  }
  return null;
}

/**
 * RB-B-05 (Phase 3, 2026-12-02) — the header-aware version of
 * `decodedPixelCountError`. The old check trusted the LOADER's own
 * component count, so a JPEG whose SOF declares 3 components for a
 * DICOM file with SamplesPerPixel=1 passed it: the loader reported
 * `numberOfComponents=3`, 64x64x3=12,288 matched the decoded length,
 * and a silent all-black image was displayed (RB-B verified the
 * loader returns ok=true with 12,288 zero bytes). This variant
 * validates against the DICOM header's SamplesPerPixel instead, so
 * the decoder's component count is itself checked against the header.
 *
 * Legitimate multi-component decodes are allowed:
 * - SamplesPerPixel=3 decoded as RGBA (4 components): the loader
 *   keeps an alpha channel — expected rows*columns*4.
 * - PALETTE COLOR (SamplesPerPixel=1): the loader expands the palette
 *   to RGB (3) or RGBA (4) — expected rows*columns*decodedComponents.
 * - SamplesPerPixel=1 decoded as 1 component: expected rows*columns.
 * Anything else — including a 3-component decode of a MONOCHROME2
 * file — is refused loudly with the header values named, so the
 * reader sees WHY instead of a black viewport. When the header SPP
 * is unknown the check falls back to the loader-count behaviour.
 */
export function decodedPixelCountErrorForDicom(
  rows: number | undefined,
  columns: number | undefined,
  samplesPerPixel: number | undefined,
  photometricInterpretation: string | undefined,
  decodedComponents: number | undefined,
  actualLength: number | undefined,
): string | null {
  if (!rows || !columns || rows <= 0 || columns <= 0) {
    return 'Decoded image has no usable dimensions (rows or columns missing) — the decoder returned an invalid frame and the image is not displayed.';
  }
  if (actualLength === undefined || actualLength === null) {
    return 'Decoded image has no pixel data — the decoder returned an empty frame and the image is not displayed.';
  }
  if (
    !samplesPerPixel || samplesPerPixel <= 0 ||
    !decodedComponents || decodedComponents <= 0
  ) {
    // Header SPP unknown: fall back to validating against the
    // loader's own component count (the A2-01 behaviour).
    return decodedPixelCountError(rows, columns, decodedComponents, actualLength);
  }
  const isPalette =
    photometricInterpretation === 'PALETTE COLOR' && samplesPerPixel === 1;
  const expectedComponents =
    isPalette || (samplesPerPixel === 3 && decodedComponents === 4)
      ? decodedComponents
      : samplesPerPixel;
  const expected = rows * columns * expectedComponents;
  if (actualLength !== expected) {
    // Report the component count the DECODED DATA implies
    // (actualLength / pixels), not the loader's numberOfComponents
    // field: for the RB-B-05 file the field says 1 while the data
    // carries 3 components' worth of values.
    const pixels = rows * columns;
    const implied =
      actualLength % pixels === 0
        ? `${actualLength / pixels} component(s) per pixel`
        : 'a non-whole number of components per pixel';
    return (
      `Decoded pixel data has ${actualLength} values but the DICOM header ` +
      `declares ${rows}x${columns} with SamplesPerPixel=${samplesPerPixel} ` +
      `(${photometricInterpretation ?? 'unknown photometric interpretation'}), ` +
      `which needs ${expected} — the decoder returned ${actualLength} values ` +
      `(${implied}), so the frame is inconsistent with its header and the ` +
      `image is not displayed.`
    );
  }
  return null;
}

/**
 * A2-02 — the display polarity a photometric interpretation implies.
 * MONOCHROME1 means stored-minimum is brightest (the loader sets
 * `image.invert = true` for it); MONOCHROME2 and everything else
 * display stored-minimum as darkest. Slot `invert` state must be
 * seeded from this when a series is assigned, never left at a
 * hard-coded `false` that overrides the loader's inversion.
 */
export function photometricInvertDefault(
  photometricInterpretation?: string,
): boolean {
  return photometricInterpretation === 'MONOCHROME1';
}

/**
 * B-06/B-07 (remediation 2026-12-01): validate DICOM integrity at
 * import, before the file can be listed as a normal study.
 * - No PixelData element (7FE0,0010) → refused (black-viewport study).
 * - PixelData whose declared range runs past the end of the file, or
 *   whose length is shorter than the uncompressed pixel payload the
 *   header promises (rows × columns × frames × samples × bytes), →
 *   refused as truncated/corrupt.
 * - A zero-length PixelData element → refused.
 * Encapsulated (compressed) transfer syntaxes carry an undefined
 * length (0xffffffff) and are NOT length-checked here — only the
 * offset bound is checked — so this never refuses a compressed file
 * for a length it cannot know. Throws with an explicit message; the
 * caller reports the filename and the error, and the file never
 * enters App state.
 */
/**
 * P1 v0.2.0 — DICOM UID syntax (PS3.5 §9.1): 1..64 characters, digits
 * and dots only, no leading/trailing dot, no empty components. Leading
 * zeros inside a component are NOT rejected (some real-world UIDs have
 * them); the check is structural, to catch corruption, not to police
 * UID-issuing conventions.
 */
export function isValidDicomUid(value: string): boolean {
  if (value.length < 1 || value.length > 64) return false;
  if (value.startsWith('.') || value.endsWith('.') || value.includes('..')) return false;
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (!((c >= 48 && c <= 57) || c === 46)) return false;
  }
  return true;
}

export function validateDicomIntegrity(
  byteArray: Uint8Array,
  dataSet: dicomParser.DataSet,
  fileName: string,
): void {
  const pixelDataElement = dataSet.elements['x7fe00010'];
  if (!pixelDataElement) {
    throw new Error(
      `No PixelData (7FE0,0010) in file ${fileName} — the file has no image data and cannot be displayed.`,
    );
  }
  const offset = pixelDataElement.dataOffset;
  const length = pixelDataElement.length;
  if (length === 0) {
    throw new Error(
      `PixelData (7FE0,0010) is empty in file ${fileName} — the file has no image data and cannot be displayed.`,
    );
  }
  if (offset < 0 || offset > byteArray.length) {
    throw new Error(
      `PixelData offset ${offset} is outside file ${fileName} (${byteArray.length} bytes) — the file is truncated or corrupt.`,
    );
  }
  // Undefined length (encapsulated/compressed): only the offset bound
  // above applies; the payload length is not knowable from the header.
  if (length !== 0xffffffff && offset + length > byteArray.length) {
    throw new Error(
      `PixelData in file ${fileName} is truncated: declared ${length} bytes at offset ${offset} but the file is only ${byteArray.length} bytes.`,
    );
  }
  const ts = dataSet.string('x00020010');
  // A5-01: refuse an unsupported transfer syntax AT IMPORT, naming
  // the syntax. The loader rejects these at decode time, but that
  // rejection used to be swallowed downstream and the file listed as
  // a normal study with a silent black viewport.
  if (!ts) {
    throw new Error(
      `No Transfer Syntax UID (0002,0010) in file ${fileName} — the file declares no transfer syntax and cannot be decoded.`,
    );
  }
  if (!LOADER_SUPPORTED_TRANSFER_SYNTAXES.has(ts)) {
    throw new Error(
      `Unsupported transfer syntax ${ts} in file ${fileName} — this viewer cannot decode it (no decoder for this transfer syntax). The file was refused at import.`,
    );
  }
  // P1 v0.2.0 — UID syntax (PS3.5 §9.1: digits and dots, max 64 chars).
  // Raw deflate has no checksum, so a flipped byte in the dataset header
  // can silently rewrite a UID: p1-deflate-corrupt.dcm inflates fine with
  // byte-identical pixels, but its StudyInstanceUID becomes
  // "...6609.8CT\x1037" and its Series UID element is lost — pydicom
  // accepts that file with only a warning. A present-but-invalid UID is
  // refused loudly here instead. ABSENT UIDs keep the existing warning
  // path (grouped under "missing UID"): only present values are checked,
  // and trailing NUL/space padding is stripped before the check.
  for (const [tag, label] of [
    ['x0020000d', 'StudyInstanceUID (0020,000D)'],
    ['x0020000e', 'SeriesInstanceUID (0020,000E)'],
    ['x00080018', 'SOPInstanceUID (0008,0018)'],
    ['x00080016', 'SOPClassUID (0008,0016)'],
    ['x00020002', 'MediaStorageSOPClassUID (0002,0002)'],
    ['x00020003', 'MediaStorageSOPInstanceUID (0002,0003)'],
  ] as const) {
    const raw = dataSet.string(tag);
    if (raw === undefined) continue;
    const value = raw.replace(/\0+$/, '').trim();
    if (value === '') continue;
    if (!isValidDicomUid(value)) {
      throw new Error(
        `${label} in file ${fileName} is not a valid DICOM UID (${JSON.stringify(value.slice(0, 80))}) — the file is corrupt and was refused at import.`,
      );
    }
  }
  // A6-02: pixel-count caps on the DECLARED geometry, for every
  // transfer syntax. An encapsulated file with absurd declared
  // dimensions (e.g. 65535x65535 = 4.29 Gpx) is refused pre-decode,
  // before any decoder allocates. Products use plain numbers: the
  // tags are uint16, so rows*columns*frames fits exactly in a
  // double (max ~2.8e14 < 2^53).
  const capRows = dataSet.uint16('x00280010');
  const capColumns = dataSet.uint16('x00280011');
  const capFrames = dataSet.intString('x00280008') ?? 1;
  if (capRows && capColumns) {
    const perFrame = capRows * capColumns;
    if (perFrame > MAX_DECODED_PIXELS_PER_FRAME) {
      throw new Error(
        `Declared frame size ${capRows}x${capColumns} (${perFrame.toLocaleString('en-US')} pixels) in file ${fileName} exceeds the ${MAX_DECODED_PIXELS_PER_FRAME.toLocaleString('en-US')}-pixel per-frame decode limit. The file was refused at import.`,
      );
    }
    const total = perFrame * Math.max(1, capFrames);
    if (total > MAX_DECODED_PIXELS_PER_FILE) {
      throw new Error(
        `Declared pixel total ${total.toLocaleString('en-US')} pixels (${capFrames} frame(s) of ${capRows}x${capColumns}) in file ${fileName} exceeds the ${MAX_DECODED_PIXELS_PER_FILE.toLocaleString('en-US')}-pixel per-file decode limit. The file was refused at import.`,
      );
    }
  }
  const bitsAllocatedVal = dataSet.uint16('x00280100');
  const bitsStoredVal = dataSet.uint16('x00280101');
  const highBitVal = dataSet.uint16('x00280102');
  if (
    bitsAllocatedVal !== undefined &&
    bitsStoredVal !== undefined &&
    (bitsStoredVal < 1 || bitsStoredVal > bitsAllocatedVal)
  ) {
    throw new Error(
      `Invalid BitsStored (${bitsStoredVal}) for BitsAllocated=${bitsAllocatedVal} in file ${fileName} — refused at import.`,
    );
  }
  if (
    bitsStoredVal !== undefined &&
    highBitVal !== undefined &&
    highBitVal !== bitsStoredVal - 1
  ) {
    throw new Error(
      `Unsupported HighBit (${highBitVal}) for BitsStored=${bitsStoredVal} in file ${fileName} (expected LSB-aligned HighBit=${bitsStoredVal - 1}) — refused safely to avoid corrupt pixel shifts.`,
    );
  }
  if (SUPPORTED_TRANSFER_SYNTAXES.has(ts) && length !== 0xffffffff) {
    const rows = dataSet.uint16('x00280010');
    const columns = dataSet.uint16('x00280011');
    const bitsAllocated = dataSet.uint16('x00280100');
    const samplesPerPixel = dataSet.uint16('x00280002') ?? 1;
    const frames = dataSet.intString('x00280008') ?? 1;
    if (rows && columns && bitsAllocated && samplesPerPixel && frames) {
      const expected =
        bitsAllocated === 1
          ? Math.ceil((rows * columns * frames) / 8)
          : rows * columns * frames * samplesPerPixel * Math.ceil(bitsAllocated / 8);
      const legalMax = expected + (expected % 2);
      if (length < expected) {
        throw new Error(
          `PixelData in file ${fileName} is truncated: ${length} bytes present but ${rows}x${columns}x${frames} at ${bitsAllocated} bits needs ${expected} bytes.`,
        );
      }
      if (length > legalMax) {
        throw new Error(
          `PixelData in file ${fileName} has unexpected trailing bytes: ${length} bytes present but expected ${expected} bytes (max ${legalMax} with legal even padding).`,
        );
      }
    }
  }
}

function toVec3(get: (index: number) => number | undefined): Vec3 | undefined {
  const v0 = get(0);
  const v1 = get(1);
  const v2 = get(2);
  if (v0 === undefined || v1 === undefined || v2 === undefined) return undefined;
  return [v0, v1, v2];
}

function toVec3Pair(get: (index: number) => number | undefined): [Vec3, Vec3] | undefined {
  const v0 = get(0);
  const v1 = get(1);
  const v2 = get(2);
  const v3 = get(3);
  const v4 = get(4);
  const v5 = get(5);
  if (
    v0 === undefined || v1 === undefined || v2 === undefined ||
    v3 === undefined || v4 === undefined || v5 === undefined
  ) {
    return undefined;
  }
  return [
    [v0, v1, v2],
    [v3, v4, v5],
  ];
}

/**
 * Parse one local DICOM file: extract real tags with dicom-parser and
 * register the file with the Cornerstone wadouri file loader.
 * Throws on non-DICOM / unreadable files; the caller reports the
 * filename and the error.
 */
/**
 * A2-08 — stable content identity for files without a SOP Instance
 * UID. SHA-256 via the WebCrypto API when available (fast, native);
 * FNV-1a 64-bit over the bytes when it is not (non-secure contexts).
 * The hash covers the whole file, so two different SOP-less files
 * never share an identity and a re-import of the same file hashes
 * identically. The `sha256:` / `fnv1a64:` prefix records which
 * algorithm produced the value.
 */
export async function computeContentHash(byteArray: Uint8Array): Promise<string> {
  try {
    const subtle = globalThis.crypto?.subtle;
    if (subtle) {
      const digest = await subtle.digest('SHA-256', byteArray as BufferSource);
      return `sha256:${[...new Uint8Array(digest)]
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')}`;
    }
  } catch {
    /* fall through to the FNV-1a fallback below */
  }
  let h = 0xcbf29ce484222325n;
  for (const b of byteArray) {
    h ^= BigInt(b);
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return `fnv1a64:${h.toString(16).padStart(16, '0')}`;
}

/**
 * A2-08 — the stable dedupe identity of a parsed file: the SOP
 * Instance UID when present, otherwise the content hash. Returns
 * null only when the file has neither (cannot happen after
 * parseDicomFile, which always hashes SOP-less files).
 */
export function dedupeKey(img: ParsedDicom): string | null {
  const frameSuffix =
    img.numberOfFrames && img.numberOfFrames > 1
      ? `#frame=${img.frameNumber ?? 1}`
      : '';
  if (img.sopInstanceUID) return `sop:${img.sopInstanceUID}${frameSuffix}`;
  if (img.contentHash) return `content:${img.contentHash}${frameSuffix}`;
  return null;
}

/**
 * A2-04 / A2-05 — the item DataSets of a sequence (SQ) element.
 * dicom-parser represents a sequence as an element whose `items`
 * are Elements, each carrying its own `dataSet`. Returns [] when
 * the sequence is absent or has no parsed items.
 */
export function sequenceDataSets(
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

// ---- A2-04 — Modality LUT / VOI LUT / Real World Value Mapping ---------
// The viewer applies the stored rescale (slope/intercept) only; it
// does NOT apply LUT sequences. A non-identity LUT silently ignored
// would show and measure wrong values, so every present sequence is
// read here and either proven identity (no warning — it changes
// nothing) or warned about explicitly, naming the sequence.

/** One LUT sequence as read from the file (Modality or VOI LUT). */
export interface LutSequenceRead {
  /** At least one sequence item exists. */
  present: boolean;
  /**
   * The mapping could be read AND is the identity mapping
   * (LUTData[i] === firstMappedValue + i for every entry): the LUT
   * changes no value, so ignoring it is safe and unwarned. Null
   * when the mapping could not be verified (missing descriptor /
   * data, unreadable values) — warned as unverifiable, never
   * assumed identity.
   */
  identity: boolean | null;
}

/**
 * Read one LUT sequence (Modality LUT 0028,3000 or VOI LUT
 * 0028,3010) and decide whether its mapping is the identity. Only
 * the FIRST item is examined: a multi-item LUT (e.g. per-frame) is
 * not applied either, so a first item that is identity does not
 * prove the rest — but DICOM LUT sequences on single-frame images
 * carry one item, and a non-identity first item is enough to warn.
 * When the first item IS identity but further items exist, the
 * sequence is reported unverifiable (identity=null) so the extra
 * items are never silently assumed.
 */
export function readLutSequence(
  dataSet: dicomParser.DataSet,
  tag: string,
): LutSequenceRead {
  const items = sequenceDataSets(dataSet, tag);
  if (items.length === 0) return { present: false, identity: null };
  const first = items[0]!;
  const descriptorCount = first.uint16('x00283002', 0);
  const firstMapped = first.uint16('x00283002', 1);
  const dataElement = first.elements['x00283006'];
  if (
    descriptorCount === undefined ||
    firstMapped === undefined ||
    !dataElement ||
    dataElement.length === 0 ||
    dataElement.length % 2 !== 0
  ) {
    return { present: true, identity: null };
  }
  // Descriptor count 0 means 65536 entries (DICOM PS3.3 C.11.1).
  const entries = descriptorCount === 0 ? 65536 : descriptorCount;
  const available = Math.floor(dataElement.length / 2);
  const checkCount = Math.min(entries, available);
  if (checkCount === 0) return { present: true, identity: null };
  for (let i = 0; i < checkCount; i++) {
    // LUTData is US/SS/OW 16-bit: read the raw 16-bit value at i.
    // uint16() reads the element bytes regardless of VR, so OW
    // data is read correctly too.
    const v = first.uint16('x00283006', i);
    if (v === undefined || v !== firstMapped + i) {
      return { present: true, identity: false };
    }
  }
  // A non-identity value beyond the readable prefix, or further
  // items, cannot be excluded — only a fully-read single-item LUT
  // is proven identity.
  if (available < entries || items.length > 1) {
    return { present: true, identity: null };
  }
  return { present: true, identity: true };
}

/** What parseDicomFile found for the three LUT-related sequences. */
export interface LutInspection {
  modalityLut: LutSequenceRead;
  voiLut: LutSequenceRead;
  /** Real World Value Mapping Sequence (0040,9096) present (any item). */
  realWorldValueMappingPresent: boolean;
}

/** A2-04 — read the Modality LUT, VOI LUT and RWVM sequences. */
export function inspectLutSequences(
  dataSet: dicomParser.DataSet,
): LutInspection {
  const topRwvm = sequenceDataSets(dataSet, 'x00409096').length > 0;
  const sharedRwvm = sequenceDataSets(dataSet, 'x52009229').some(
    (g) => sequenceDataSets(g, 'x00409096').length > 0,
  );
  const perFrameRwvm = sequenceDataSets(dataSet, 'x52009230').some(
    (g) => sequenceDataSets(g, 'x00409096').length > 0,
  );
  return {
    modalityLut: readLutSequence(dataSet, 'x00283000'),
    voiLut: readLutSequence(dataSet, 'x00283010'),
    realWorldValueMappingPresent: topRwvm || sharedRwvm || perFrameRwvm,
  };
}

/**
 * A2-04 — the explicit warnings for LUT sequences that are present
 * and NOT proven identity.
 */
export function lutSequenceWarnings(inspection: LutInspection): string[] {
  const warnings: string[] = [];
  const { modalityLut, voiLut, realWorldValueMappingPresent } = inspection;
  if (modalityLut.present && modalityLut.identity !== true) {
    warnings.push(
      modalityLut.identity === false
        ? 'Modality LUT Sequence (0028,3000) present and is not the identity mapping — the LUT is applied uniformly to displayed and measured values (promoting pixel buffer precision when required); when a non-identity stored rescale (slope/intercept) is present the rescale is used instead'
        : 'Modality LUT Sequence (0028,3000) present but its mapping could not be verified as identity — the first item is applied to display and measurements; additional items are not verified',
    );
  }
  if (voiLut.present && voiLut.identity !== true) {
    warnings.push(
      voiLut.identity === false
        ? 'VOI LUT Sequence (0028,3010) present and is not the identity mapping — the LUT is applied to the display and to probe/ROI values (display values 0–255); window width/level sets the LUT sampling range instead of mapping values directly'
        : 'VOI LUT Sequence (0028,3010) present but its mapping could not be verified as identity — the first item is applied to display and measurements; additional items are not verified',
    );
  }
  if (realWorldValueMappingPresent) {
    warnings.push(
      'Real World Value Mapping Sequence (0040,9096) present — linear RWVM maps stored pixel values independently of Rescale/Modality LUT to real-world units for probe and ROI measurements; display uses the modality/VOI pipeline',
    );
  }
  return warnings;
}

// ---- A2-05 — functional groups / enhanced objects ------------------------
// Enhanced CT/MR objects carry geometry ONLY in the Shared and
// Per-Frame Functional Groups Sequences — the top-level IPP/IOP/
// PixelSpacing tags are legitimately absent. Geometry is read from
// there (shared first, then the first per-frame item) so such
// objects import calibrated; when no usable geometry can be read,
// the warning names the functional groups explicitly instead of
// silently treating the object as uncalibrated.

/** SOP Class UIDs whose geometry lives in functional groups. */
export const ENHANCED_SOP_CLASS_UIDS: ReadonlySet<string> = new Set([
  '1.2.840.10008.5.1.4.1.1.2.1', // Enhanced CT Image Storage
  '1.2.840.10008.5.1.4.1.1.4.1', // Enhanced MR Image Storage
  '1.2.840.10008.5.1.4.1.1.4.3', // Enhanced MR Color Image Storage
  '1.2.840.10008.5.1.4.1.1.12.1', // X-Ray Angiographic Image Storage
  '1.2.840.10008.5.1.4.1.1.12.2', // X-Ray Radiofluoroscopic Image Storage
  '1.2.840.10008.5.1.4.1.1.2.2', // Legacy Converted Enhanced CT Image Storage
  '1.2.840.10008.5.1.4.1.1.4.4', // Legacy Converted Enhanced MR Image Storage
]);

/** Geometry read from functional groups (partial — any field may be absent). */
export interface FunctionalGroupGeometry {
  imagePositionPatient?: Vec3;
  imageOrientationPatient?: [Vec3, Vec3];
  pixelSpacing?: [number, number];
  sliceThickness?: number;
  /** Which sequence supplied at least one value. */
  source: 'shared' | 'per-frame' | null;
}

/**
 * A2-05 — read geometry from the Shared Functional Groups Sequence
 * (5200,9229) and, for anything it lacks, the first Per-Frame
 * Functional Groups Sequence item (5200,9230, frame 1). Within each
 * group: Plane Position Sequence (0020,9113) → ImagePositionPatient
 * (0020,0032), Plane Orientation Sequence (0020,9116) →
 * ImageOrientationPatient (0020,0037), Pixel Measures Sequence
 * (0028,9110) → PixelSpacing (0028,0030) and SliceThickness
 * (0018,0050).
 */
export function readFunctionalGroupGeometry(
  dataSet: dicomParser.DataSet,
  frameIndex0 = 0,
): FunctionalGroupGeometry & {
  rescaleSlope?: number;
  rescaleIntercept?: number;
  windowCenter?: number;
  windowWidth?: number;
  perFrameMeta?: PerFrameMetadata;
} {
  const result: FunctionalGroupGeometry & {
    rescaleSlope?: number;
    rescaleIntercept?: number;
    windowCenter?: number;
    windowWidth?: number;
    perFrameMeta?: PerFrameMetadata;
  } = { source: null };
  const perFrameItems = sequenceDataSets(dataSet, 'x52009230');
  const perFrameItem = perFrameItems[frameIndex0];
  const groups: { source: 'shared' | 'per-frame'; dataSet: dicomParser.DataSet }[] = [
    ...sequenceDataSets(dataSet, 'x52009229').map((d) => ({
      source: 'shared' as const,
      dataSet: d,
    })),
    ...(perFrameItem ? [{ source: 'per-frame' as const, dataSet: perFrameItem }] : []),
  ];
  for (const { source: groupSource, dataSet: group } of groups) {
    const positionItems = sequenceDataSets(group, 'x00209113');
    const orientationItems = sequenceDataSets(group, 'x00209116');
    const measuresItems = sequenceDataSets(group, 'x00289110');
    const pvtItems = sequenceDataSets(group, 'x00289145');
    const voiItems = sequenceDataSets(group, 'x00289132');
    const contentItems = sequenceDataSets(group, 'x00209111');

    if (positionItems.length > 0) {
      const v = toVec3((i) => positionItems[0]!.floatString('x00200032', i));
      if (v) {
        result.imagePositionPatient = v;
        result.source = groupSource;
      }
    }
    if (orientationItems.length > 0) {
      const v = toVec3Pair((i) => orientationItems[0]!.floatString('x00200037', i));
      if (v) {
        result.imageOrientationPatient = v;
        result.source = groupSource;
      }
    }
    if (measuresItems.length > 0) {
      const measures = measuresItems[0]!;
      const s0 = measures.floatString('x00280030', 0);
      const s1 = measures.floatString('x00280030', 1);
      if (s0 !== undefined && s1 !== undefined) {
        result.pixelSpacing = [s0, s1];
        result.source = groupSource;
      }
      const t = measures.floatString('x00180050');
      if (t !== undefined) {
        result.sliceThickness = t;
        result.source = groupSource;
      }
    }
    if (pvtItems.length > 0) {
      const pvt = pvtItems[0]!;
      const slope = pvt.floatString('x00281053');
      const intercept = pvt.floatString('x00281052');
      if (slope !== undefined) result.rescaleSlope = slope;
      if (intercept !== undefined) result.rescaleIntercept = intercept;
    }
    if (voiItems.length > 0) {
      const voi = voiItems[0]!;
      const wc = voi.floatString('x00281050');
      const ww = voi.floatString('x00281051');
      if (wc !== undefined) result.windowCenter = wc;
      if (ww !== undefined) result.windowWidth = ww;
    }
    if (contentItems.length > 0) {
      const fc = contentItems[0]!;
      result.perFrameMeta = {
        temporalPositionIndex: fc.uint32('x00209128') ?? fc.intString('x00209128'),
        stackId: fc.string('x00209056')?.trim() || undefined,
        inStackPositionNumber: fc.uint32('x00209057') ?? fc.intString('x00209057'),
        acquisitionDateTime: fc.string('x00089007')?.trim() || undefined,
      };
    }
  }
  return result;
}

export function readPatientAuthority(dataSet: dicomParser.DataSet): PatientAuthority | undefined {
  const issuer = dataSet.string('x00100021')?.trim() || undefined;
  const sequence = dataSet.elements['x00100024'];
  if (!sequence) return issuer ? { issuer } : undefined;
  const qualifiers = sequence.items?.[0]?.dataSet;
  if (sequence.items?.length !== 1 || !qualifiers) return { issuer, invalid: true };
  return {
    issuer,
    universalID: qualifiers.string('x00400032')?.trim() || undefined,
    universalIDType: qualifiers.string('x00400033')?.trim() || undefined,
    identifierType: qualifiers.string('x00400035')?.trim() || undefined,
    invalid: Boolean(qualifiers.elements['x00400039'] || qualifiers.elements['x0040003a']),
  };
}

function readFrameTiming(
  dataSet: dicomParser.DataSet,
  frameIndex0: number,
): { frameTimeMs?: number; recommendedFps?: number } {
  // FrameTimeVector (0018,1065) gives per-frame interval in ms when present.
  const ftVec = dataSet.floatString('x00181065', frameIndex0);
  const frameTimeMs = ftVec ?? dataSet.floatString('x00181063');
  const cineRate =
    dataSet.floatString('x00180040') ??
    dataSet.intString('x00082144');
  let recommendedFps = cineRate;
  if ((!recommendedFps || recommendedFps <= 0) && frameTimeMs && frameTimeMs > 0) {
    recommendedFps = Math.round((1000 / frameTimeMs) * 10) / 10;
  }
  return {
    frameTimeMs: frameTimeMs && frameTimeMs > 0 ? frameTimeMs : undefined,
    recommendedFps: recommendedFps && recommendedFps > 0 ? recommendedFps : undefined,
  };
}

/** Deflated Explicit VR Little Endian — valid DICOM. D-03 (Phase 3,
 * 2026-12-02): such files are now ACCEPTED via in-app inflate
 * (`inflateDeflatedDicom`, fflate `unzlibSync`): the dataset is
 * inflated losslessly and the file is rebuilt as Explicit VR Little
 * Endian for parsing and loading, with a visible parse note. The old
 * refusal ("no inflater is available") was inaccurate — fflate has
 * been a dependency all along, and the legacy metadata path decoded
 * Deflated byte-exact (RB-B). A file whose dataset cannot be inflated
 * is still refused, with the inflate failure named. */
export const DEFLATED_TRANSFER_SYNTAX_UID = '1.2.840.10008.1.2.1.99';
export const EXPLICIT_VR_LITTLE_ENDIAN_UID = '1.2.840.10008.1.2.1';

/** One File Meta Information (group 0002) element, with byte spans. */
interface FileMetaElement {
  group: number;
  element: number;
  vr: string;
  /** Byte offset of the element's first tag byte. */
  start: number;
  /** Byte offset just past the element's value. */
  end: number;
  /** Byte offset of the element's value. */
  valueOffset: number;
  /** Length of the element's value in bytes. */
  valueLength: number;
}

/**
 * Walk the File Meta Information (group 0002) of a Part-10 file and
 * return every element's span plus the offset where the (deflated or
 * plain) dataset starts. Returns null when the file has no readable
 * meta header. The meta header is always Explicit VR Little Endian:
 * a 128-byte preamble + "DICM", then group-0002 elements as tag
 * (4 bytes) + VR (2) + length (2 bytes, or 4 bytes after 2 reserved
 * bytes for OB/OW/OF/SQ/UC/UR/UT/UN) + value.
 */
export function readFileMetaElements(
  byteArray: Uint8Array,
): { elements: FileMetaElement[]; datasetOffset: number } | null {
  if (byteArray.length < 132) return null;
  if (
    byteArray[128] !== 0x44 ||
    byteArray[129] !== 0x49 ||
    byteArray[130] !== 0x43 ||
    byteArray[131] !== 0x4d
  ) {
    return null;
  }
  const view = new DataView(
    byteArray.buffer,
    byteArray.byteOffset,
    byteArray.byteLength,
  );
  const LONG_VRS = new Set(['OB', 'OW', 'OF', 'SQ', 'UC', 'UR', 'UT', 'UN']);
  const elements: FileMetaElement[] = [];
  let offset = 132;
  while (offset + 8 <= byteArray.length) {
    const group = view.getUint16(offset, true);
    const element = view.getUint16(offset + 2, true);
    if (group !== 0x0002) break;
    const vr = String.fromCharCode(byteArray[offset + 4]!, byteArray[offset + 5]!);
    let length: number;
    let header = 8;
    if (LONG_VRS.has(vr)) {
      if (offset + 12 > byteArray.length) return null;
      length = view.getUint32(offset + 8, true);
      header = 12;
    } else {
      length = view.getUint16(offset + 6, true);
    }
    if (length === 0xffffffff) return null; // undefined length — cannot scan
    if (offset + header + length > byteArray.length) return null;
    elements.push({
      group,
      element,
      vr,
      start: offset,
      end: offset + header + length,
      valueOffset: offset + header,
      valueLength: length,
    });
    offset += header + length;
  }
  if (elements.length === 0) return null;
  return { elements, datasetOffset: offset };
}

/**
 * P1 v0.2.0 — options for DICOM parsing that touch Deflated data.
 * `maxInflatedBytes` caps the inflated dataset (default
 * MAX_IMPORT_FILE_BYTES, 1 GiB); `signal` cooperatively cancels the
 * inflate (checked before the inflate and between input slices).
 */
export interface ParseDicomOptions {
  /** Max inflated dataset bytes. Must be a positive number when given. */
  maxInflatedBytes?: number;
  /** Cooperative cancellation for the Deflated inflate. */
  signal?: AbortSignal;
}

/** Input slice size for bounded Deflated inflate (16 KiB). */
export const DEFLATED_INFLATE_SLICE_BYTES = 16 * 1024;
const DEFLATED_YIELD_EVERY_SLICES = 4;

interface InflateStepperResult {
  chunks: Uint8Array[];
  total: number;
  ps35PaddingTrimmed: boolean;
}

function createAbortError(message = 'DICOM import cancelled during Deflated decompression.'): Error {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

function checkAbort(signal?: AbortSignal): void {
  if (!signal) return;
  if (typeof signal.throwIfAborted === 'function') {
    signal.throwIfAborted();
  } else if (signal.aborted) {
    throw createAbortError();
  }
}

function createDeflateStepper(
  input: Uint8Array,
  options: ParseDicomOptions,
) {
  const maxInflatedBytes = options.maxInflatedBytes ?? MAX_IMPORT_FILE_BYTES;
  if (!Number.isFinite(maxInflatedBytes) || maxInflatedBytes <= 0) {
    throw new Error(
      `Deflated inflate limit must be a positive number of bytes, got ${String(options.maxInflatedBytes)} — the file was refused at import.`,
    );
  }
  checkAbort(options.signal);
  const inflater = new pako.Inflate({ raw: true });
  const chunks: Uint8Array[] = [];
  let total = 0;
  let limitError: Error | null = null;
  inflater.onData = (chunk: Uint8Array) => {
    if (limitError || chunk.length === 0) return;
    total += chunk.length;
    if (total > maxInflatedBytes) {
      // Drop oversized output immediately without retaining the chunk.
      limitError = new Error(
        `Deflated dataset inflates past the ${maxInflatedBytes.toLocaleString('en-US')}-byte limit (already ${total.toLocaleString('en-US')} bytes inflated) — the file was refused at import.`,
      );
      return;
    }
    chunks.push(chunk);
  };
  let pushed = 0;
  let slices = 0;

  const stepSlice = (): boolean => {
    checkAbort(options.signal);
    if (pushed >= input.length || inflater.ended) return false;
    const end = Math.min(input.length, pushed + DEFLATED_INFLATE_SLICE_BYTES);
    const isLast = end === input.length;
    try {
      inflater.push(input.subarray(pushed, end), isLast);
    } catch (err) {
      if (limitError) throw limitError;
      if (err instanceof Error && err.name === 'AbortError') throw err;
      throw new Error(
        `Deflated dataset could not be inflated (${err instanceof Error ? err.message : String(err)}) — the file was refused at import.`,
      );
    }
    if (limitError) throw limitError;
    if (inflater.err) {
      throw new Error(
        `Deflated dataset could not be inflated (${inflater.msg || `zlib status ${inflater.err}`}) — the file was refused at import.`,
      );
    }
    pushed = end;
    slices += 1;
    return pushed < input.length && !inflater.ended;
  };

  const finish = (): InflateStepperResult => {
    checkAbort(options.signal);
    if (!inflater.ended) {
      throw new Error(
        'Deflated dataset could not be inflated (the deflate stream ended without a final block) — the file was refused at import.',
      );
    }
    if (total === 0) {
      throw new Error(
        'Deflated dataset could not be inflated (the inflated dataset is empty) — the file was refused at import.',
      );
    }
    const consumed = inflater.strm.total_in;
    const trailingBytes = input.length - consumed;
    let ps35PaddingTrimmed = false;
    if (trailingBytes === 1) {
      const padByte = input[consumed]!;
      // DICOM PS3.5 Annex A.5: odd-length deflated bitstreams MUST be padded with
      // a single trailing 0x00 byte to achieve even dataset length.
      if (consumed % 2 === 1 && padByte === 0x00) {
        ps35PaddingTrimmed = true;
      } else if (padByte !== 0x00) {
        throw new Error(
          `Deflated dataset could not be inflated (1 unexpected trailing nonzero byte 0x${padByte.toString(16).padStart(2, '0')} after the deflate stream) — the file was refused at import.`,
        );
      } else {
        throw new Error(
          'Deflated dataset could not be inflated (1 trailing byte(s) after an already even-length deflate stream) — the file was refused at import.',
        );
      }
    } else if (trailingBytes > 1) {
      throw new Error(
        `Deflated dataset could not be inflated (${trailingBytes} trailing byte(s) after the deflate stream) — the file was refused at import.`,
      );
    }
    return { chunks, total, ps35PaddingTrimmed };
  };

  return {
    stepSlice,
    finish,
    getSlices: () => slices,
  };
}

function rebuildExplicitVrLeFromChunks(
  byteArray: Uint8Array,
  meta: NonNullable<ReturnType<typeof readFileMetaElements>>,
  inflated: InflateStepperResult,
): Uint8Array<ArrayBuffer> {
  const encodeStringElement = (
    group: number,
    element: number,
    vr: string,
    value: string,
  ): Uint8Array => {
    const raw = new TextEncoder().encode(value);
    const padded = raw.length % 2 === 1 ? raw.length + 1 : raw.length;
    const out = new Uint8Array(8 + padded);
    const view = new DataView(out.buffer);
    view.setUint16(0, group, true);
    view.setUint16(2, element, true);
    out[4] = vr.charCodeAt(0);
    out[5] = vr.charCodeAt(1);
    view.setUint16(6, padded, true);
    out.set(raw, 8);
    if (padded > raw.length) out[8 + raw.length] = vr === 'UI' ? 0 : 0x20;
    return out;
  };
  const metaBodyParts: Uint8Array[] = [];
  let metaBodyLength = 0;
  for (const el of meta.elements) {
    if (el.element === 0x0000) continue;
    const bytes =
      el.element === 0x0010
        ? encodeStringElement(0x0002, 0x0010, 'UI', EXPLICIT_VR_LITTLE_ENDIAN_UID)
        : byteArray.subarray(el.start, el.end);
    metaBodyParts.push(bytes);
    metaBodyLength += bytes.length;
  }
  const groupLength = new Uint8Array(12);
  const groupView = new DataView(groupLength.buffer);
  groupView.setUint16(0, 0x0002, true);
  groupView.setUint16(2, 0x0000, true);
  groupLength[4] = 'U'.charCodeAt(0);
  groupLength[5] = 'L'.charCodeAt(0);
  groupView.setUint16(6, 4, true);
  groupView.setUint32(8, metaBodyLength, true);
  const rebuilt = new Uint8Array(132 + groupLength.length + metaBodyLength + inflated.total);
  rebuilt.set(new TextEncoder().encode('DICM'), 128);
  let offset = 132;
  rebuilt.set(groupLength, offset);
  offset += groupLength.length;
  for (const part of metaBodyParts) {
    rebuilt.set(part, offset);
    offset += part.length;
  }
  for (const chunk of inflated.chunks) {
    rebuilt.set(chunk, offset);
    offset += chunk.length;
  }
  inflated.chunks.length = 0;
  return rebuilt;
}

function prepareDeflatedMeta(byteArray: Uint8Array) {
  const meta = readFileMetaElements(byteArray);
  const tsElement = meta?.elements.find((e) => e.element === 0x0010);
  if (!meta || !tsElement) {
    throw new Error(
      'Cannot inflate: the file has no readable File Meta Information (0002,0010) — it is not a Deflated DICOM file.',
    );
  }
  const tsRaw = new TextDecoder('ascii')
    .decode(byteArray.subarray(tsElement.valueOffset, tsElement.valueOffset + tsElement.valueLength))
    .replace(/\0+$/, '')
    .trim();
  if (tsRaw !== DEFLATED_TRANSFER_SYNTAX_UID) {
    throw new Error(
      `Cannot inflate: Transfer Syntax UID is ${tsRaw || '(missing)'}, not Deflated (1.2.840.10008.1.2.1.99).`,
    );
  }
  return meta;
}

/**
 * D-03 / IMG-04 — synchronously inflate a Deflated Explicit VR Little Endian
 * file (1.2.840.10008.1.2.1.99) via documented `pako.Inflate` streams,
 * accepting single trailing NULL padding on odd-length compressed streams
 * per DICOM PS3.5 Annex A.5 while rejecting corrupt/truncated/nonzero/excess
 * trailing bytes and enforcing the output byte cap cleanly.
 */
export function inflateDeflatedDicom(
  byteArray: Uint8Array,
  options: ParseDicomOptions = {},
): Uint8Array<ArrayBuffer> {
  const meta = prepareDeflatedMeta(byteArray);
  const stepper = createDeflateStepper(byteArray.subarray(meta.datasetOffset), options);
  while (stepper.stepSlice()) {
    /* synchronous bounded consumption */
  }
  const inflated = stepper.finish();
  return rebuildExplicitVrLeFromChunks(byteArray, meta, inflated);
}

/**
 * Cooperative asynchronous variant of `inflateDeflatedDicom`: yields to
 * the event loop every few slices so AbortController cancellation lands
 * mid-decompression and large files keep UI responsiveness intact.
 */
export async function inflateDeflatedDicomAsync(
  byteArray: Uint8Array,
  options: ParseDicomOptions = {},
): Promise<Uint8Array<ArrayBuffer>> {
  const meta = prepareDeflatedMeta(byteArray);
  const stepper = createDeflateStepper(byteArray.subarray(meta.datasetOffset), options);
  while (stepper.stepSlice()) {
    if (stepper.getSlices() % DEFLATED_YIELD_EVERY_SLICES === 0) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      checkAbort(options.signal);
    }
  }
  const inflated = stepper.finish();
  return rebuildExplicitVrLeFromChunks(byteArray, meta, inflated);
}

/**
 * A2-03 — read the Transfer Syntax UID (0002,0010) from the File
 * Meta Information without a full parse. Returns null when the file
 * has no readable meta header — the normal parse then reports the
 * real problem. Returns the raw UID string (trailing NULs and
 * padding stripped) otherwise.
 */
export function readTransferSyntaxUID(byteArray: Uint8Array): string | null {
  const meta = readFileMetaElements(byteArray);
  const tsElement = meta?.elements.find((e) => e.element === 0x0010);
  if (!tsElement) return null;
  return new TextDecoder('ascii')
    .decode(
      byteArray.subarray(tsElement.valueOffset, tsElement.valueOffset + tsElement.valueLength),
    )
    .replace(/\0+$/, '')
    .trim();
}

async function parseDicomInternal(
  file: File,
  expandFrames: boolean,
  options: ParseDicomOptions = {},
): Promise<ParsedDicom[]> {
  if (file.size > MAX_IMPORT_FILE_BYTES) {
    throw new Error(
      `File ${file.name} is ${(file.size / (1024 * 1024 * 1024)).toFixed(2)} GiB — over the ${formatGiB(MAX_IMPORT_FILE_BYTES)} per-file import limit. The file was refused at import.`,
    );
  }
  const buffer = await file.arrayBuffer();
  let byteArray = new Uint8Array(buffer);
  // D-03 (Phase 3): a Deflated file is inflated in-app and rebuilt as
  // Explicit VR Little Endian; the REBUILT file is registered with the
  // loader and parsed below (the original deflated bytes are never
  // handed to the loader). A file whose dataset cannot be inflated is
  // refused with the inflate failure named. P1 v0.2.0: the inflate is
  // bounded/cancellable (options) and an abort passes through unwrapped
  // — a cancelled import is not a decode failure.
  let deflatedNote: string | null = null;
  if (readTransferSyntaxUID(byteArray) === DEFLATED_TRANSFER_SYNTAX_UID) {
    try {
      byteArray = await inflateDeflatedDicomAsync(byteArray, options);
    } catch (err) {
      if (options.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
        throw err;
      }
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(
        `Deflated transfer syntax (1.2.840.10008.1.2.1.99) in ${file.name} could not be decoded: ${detail} — the file was refused at import.`,
      );
    }
    if (byteArray.length > MAX_IMPORT_FILE_BYTES) {
      throw new Error(
        `File ${file.name} inflates to ${(byteArray.length / (1024 * 1024 * 1024)).toFixed(2)} GiB — over the ${formatGiB(MAX_IMPORT_FILE_BYTES)} per-file import limit. The file was refused at import.`,
      );
    }
    file = new File([byteArray], file.name, {
      type: file.type || 'application/dicom',
    });
    deflatedNote =
      'Deflated transfer syntax (1.2.840.10008.1.2.1.99) — the dataset was inflated in the app to Explicit VR Little Endian (1.2.840.10008.1.2.1) for display; pixel values are unchanged.';
  }
  let dataSet: dicomParser.DataSet;
  try {
    dataSet = dicomParser.parseDicom(byteArray);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/deflat/i.test(message)) {
      throw new Error(
        `Deflated transfer syntax (1.2.840.10008.1.2.1.99) in ${file.name} could not be decoded (${message}) — the file was refused at import.`,
      );
    }
    throw new Error(`Not a readable DICOM file: ${message}`);
  }

  validateDicomIntegrity(byteArray, dataSet, file.name);

  const pixelRepresentation = dataSet.uint16('x00280103') ?? 0;
  const isSigned = pixelRepresentation === 1;
  const samplesPerPixel = dataSet.uint16('x00280002') ?? 1;
  const bitsAllocated = dataSet.uint16('x00280100') ?? 16;
  const bitsStored = dataSet.uint16('x00280101');
  const pixelPadding = extractPixelPadding(dataSet, pixelRepresentation);

  // Section 7 + IMG-02: validate Modality LUT, VOI LUT, and representable output range.
  const modLutSeq = parseLutSequence(dataSet, 'x00283000', isSigned);
  if (modLutSeq.present && modLutSeq.lut && !modLutSeq.lut.valid) {
    throw new Error(
      `Modality LUT Sequence (0028,3000) in ${file.name} is corrupt or unreadable (${modLutSeq.lut.error ?? 'invalid descriptor'}) — refused to prevent misleading display.`,
    );
  }
  if (
    modLutSeq.lut?.valid &&
    !modLutSeq.lut.identity &&
    !allocateSafeModalityOutputArray(modLutSeq.lut, 1, isSigned)
  ) {
    throw new Error(
      `Modality LUT Sequence (0028,3000) in ${file.name} produces values outside exact GPU/WebGL pixel representation limits — refused to prevent misleading display.`,
    );
  }
  const voiLutSeq = parseLutSequence(dataSet, 'x00283010', isSigned);
  if (voiLutSeq.present && voiLutSeq.lut && !voiLutSeq.lut.valid) {
    throw new Error(
      `VOI LUT Sequence (0028,3010) in ${file.name} is corrupt or unreadable (${voiLutSeq.lut.error ?? 'invalid descriptor'}) — refused to prevent misleading display.`,
    );
  }
  const topRwvm = parseRwvmSequence(dataSet, pixelRepresentation, 0);
  if (topRwvm.present && !topRwvm.valid) {
    throw new Error(
      topRwvm.error
        ? `${topRwvm.error.replace(/\.$/, '')} (${file.name}) — refused to prevent misleading measurements.`
        : `Real World Value Mapping Sequence (0040,9096) in ${file.name} is invalid — refused to prevent misleading measurements.`,
    );
  }

  const sopInstanceUID = dataSet.string('x00080018');
  const contentHash = sopInstanceUID ? undefined : await computeContentHash(byteArray);
  const sopClassUID = dataSet.string('x00080016');
  const isEnhancedSopClass =
    sopClassUID !== undefined && ENHANCED_SOP_CLASS_UIDS.has(sopClassUID);
  const functionalGroupsPresent =
    sequenceDataSets(dataSet, 'x52009229').length > 0 ||
    sequenceDataSets(dataSet, 'x52009230').length > 0;

  const rows = dataSet.uint16('x00280010');
  const columns = dataSet.uint16('x00280011');
  const pixelSpacing0 = dataSet.floatString('x00280030', 0);
  const pixelSpacing1 = dataSet.floatString('x00280030', 1);
  const topPixelSpacing =
    pixelSpacing0 !== undefined && pixelSpacing1 !== undefined
      ? ([pixelSpacing0, pixelSpacing1] as [number, number])
      : undefined;
  const topImagePositionPatient = toVec3((i) => dataSet.floatString('x00200032', i));
  const topImageOrientationPatient = toVec3Pair((i) => dataSet.floatString('x00200037', i));
  const topWindowCenter = dataSet.floatString('x00281050');
  const topWindowWidth = dataSet.floatString('x00281051');
  const topSlope = dataSet.floatString('x00281053');
  const topIntercept = dataSet.floatString('x00281052');
  const topSliceThickness = dataSet.floatString('x00180050');

  const lutInspection = inspectLutSequences(dataSet);
  const lutWarnings = lutSequenceWarnings(lutInspection);
  const patientAuthority = readPatientAuthority(dataSet);
  const numberOfFrames = Math.max(1, dataSet.intString('x00280008') ?? 1);
  const frameCountToEmit = expandFrames ? numberOfFrames : 1;

  // Register file ONCE with Cornerstone wadouri file loader.
  const baseImageId = wadouri.fileManager.add(file);
  const out: ParsedDicom[] = [];
  const registeredIds: string[] = [baseImageId];

  try {
  for (let frameIdx0 = 0; frameIdx0 < frameCountToEmit; frameIdx0++) {
    const frameNumber = frameIdx0 + 1;
    const warnings: string[] = [];
    if (!dataSet.string('x0020000d')) {
      warnings.push('StudyInstanceUID (0020,000D) missing — grouped under "missing UID"');
    }
    if (!dataSet.string('x0020000e')) {
      warnings.push('SeriesInstanceUID (0020,000E) missing — grouped under "missing UID"');
    }

    const fgGeometry = readFunctionalGroupGeometry(dataSet, frameIdx0);
    const imagePositionPatient =
      topImagePositionPatient ?? fgGeometry.imagePositionPatient;
    const imageOrientationPatient =
      topImageOrientationPatient ?? fgGeometry.imageOrientationPatient;
    const pixelSpacing = topPixelSpacing ?? fgGeometry.pixelSpacing;
    const geometryFromFunctionalGroups =
      (topImagePositionPatient === undefined && fgGeometry.imagePositionPatient !== undefined) ||
      (topImageOrientationPatient === undefined && fgGeometry.imageOrientationPatient !== undefined) ||
      (topPixelSpacing === undefined && fgGeometry.pixelSpacing !== undefined);

    warnings.push(...lutWarnings);
    if (deflatedNote) warnings.push(deflatedNote);

    const geometryUsable =
      imagePositionPatient !== undefined &&
      imageOrientationPatient !== undefined &&
      pixelSpacing !== undefined &&
      Number.isFinite(pixelSpacing[0]) &&
      Number.isFinite(pixelSpacing[1]) &&
      pixelSpacing[0] > 0 &&
      pixelSpacing[1] > 0;
    if (!geometryUsable && (functionalGroupsPresent || isEnhancedSopClass)) {
      warnings.push(
        `Enhanced object${sopClassUID ? ` (SOP Class ${sopClassUID})` : ''} carries geometry only in functional groups, but no usable geometry could be read from the Shared/Per-Frame Functional Groups — measurements will be pixels-only (uncalibrated)`,
      );
    } else {
      if (!imagePositionPatient) {
        warnings.push(
          'Image Position (Patient) (0020,0032) missing — no usable geometry, measurements will be pixels-only (uncalibrated)',
        );
      }
      if (!imageOrientationPatient) {
        warnings.push(
          'Image Orientation (Patient) (0020,0037) missing — no usable geometry, measurements will be pixels-only (uncalibrated)',
        );
      }
      if (pixelSpacing === undefined) {
        warnings.push(
          'PixelSpacing (0028,0030) missing — no usable geometry, measurements will be pixels-only (uncalibrated)',
        );
      } else if (
        !Number.isFinite(pixelSpacing[0]) ||
        !Number.isFinite(pixelSpacing[1]) ||
        pixelSpacing[0] <= 0 ||
        pixelSpacing[1] <= 0
      ) {
        warnings.push(
          `PixelSpacing (0028,0030) is zero or invalid (${pixelSpacing[0]}, ${pixelSpacing[1]}) — no usable geometry, measurements will be pixels-only (uncalibrated)`,
        );
      }
    }

    let geometry: ImageGeometry | null = null;
    if (imagePositionPatient && imageOrientationPatient && pixelSpacing && rows && columns) {
      geometry = {
        imagePositionPatient,
        imageOrientationPatient,
        pixelSpacing,
        rows,
        columns,
      };
    }

    if (!expandFrames && numberOfFrames > 1) {
      warnings.push(
        `Multiframe file (${numberOfFrames} frames) — only frame 1 is displayed; frames 2–${numberOfFrames} are not reachable in this viewer`,
      );
    }

    const timing = readFrameTiming(dataSet, frameIdx0);
    const frameRwvm =
      frameIdx0 === 0
        ? topRwvm
        : parseRwvmSequence(dataSet, pixelRepresentation, frameIdx0);
    if (frameRwvm.present && !frameRwvm.valid) {
      throw new Error(
        frameRwvm.error
          ? `${frameRwvm.error.replace(/\.$/, '')} (${file.name} frame ${frameNumber}) — refused to prevent misleading measurements.`
          : `Real World Value Mapping Sequence (0040,9096) in ${file.name} frame ${frameNumber} is invalid — refused to prevent misleading measurements.`,
      );
    }

    const imageId =
      numberOfFrames > 1 && expandFrames
        ? `${baseImageId}?frame=${frameNumber}`
        : baseImageId;
    if (imageId !== baseImageId) registeredIds.push(imageId);

    const effectiveSlope = fgGeometry.rescaleSlope ?? topSlope;
    const effectiveIntercept = fgGeometry.rescaleIntercept ?? topIntercept;

    if (modLutSeq.lut?.valid && !modLutSeq.lut.identity) {
      registerModalityLutImage(imageId, modLutSeq.lut);
    }

    registerStoredPixelConfig(imageId, {
      modalityLut: modLutSeq.lut,
      pixelPadding,
      pixelRepresentation,
      bitsStored,
      rescaleSlope: effectiveSlope,
      rescaleIntercept: effectiveIntercept,
      rwvmInfo: frameRwvm,
    });

    // Capture exact stored values at parse time for uncompressed monochrome frames
    // when RWVM or Pixel Padding requires stored-domain precision past preScale / LUT overwrite.
    const needsStoredCapture =
      (frameRwvm.present && frameRwvm.valid) ||
      Boolean(pixelPadding);
    const pxEl = dataSet.elements['x7fe00010'];
    const tsUid = dataSet.string('x00020010') ?? '';
    const isUncompressedStd =
      tsUid === '' ||
      tsUid === '1.2.840.10008.1.2' ||
      tsUid === EXPLICIT_VR_LITTLE_ENDIAN_UID ||
      tsUid === '1.2.840.10008.1.2.2';
    const littleEndian = tsUid !== '1.2.840.10008.1.2.2';
    if (
      needsStoredCapture &&
      isUncompressedStd &&
      pxEl &&
      pxEl.length !== 0xffffffff &&
      samplesPerPixel === 1 &&
      rows &&
      columns &&
      (bitsAllocated === 8 || bitsAllocated === 16)
    ) {
      const framePixels = rows * columns;
      const bytesPerSample = bitsAllocated / 8;
      const frameByteOffset = pxEl.dataOffset + frameIdx0 * framePixels * bytesPerSample;
      const effBitsStored =
        bitsStored && bitsStored >= 1 && bitsStored <= bitsAllocated ? bitsStored : bitsAllocated;
      const bitMask = effBitsStored === 16 ? 0xffff : effBitsStored === 8 ? 0xff : (1 << effBitsStored) - 1;
      const signBit = 1 << (effBitsStored - 1);
      const signExtDelta = 1 << effBitsStored;
      if (frameByteOffset + framePixels * bytesPerSample <= byteArray.length) {
        if (bytesPerSample === 1) {
          const rawSlice = isSigned
            ? new Int8Array(framePixels)
            : new Uint8Array(framePixels);
          for (let p = 0; p < framePixels; p++) {
            let val = (byteArray[frameByteOffset + p]! & bitMask);
            if (isSigned && (val & signBit) !== 0) val -= signExtDelta;
            rawSlice[p] = val;
          }
          captureStoredPixelData(imageId, rawSlice, 1);
        } else {
          const view = new DataView(
            byteArray.buffer,
            byteArray.byteOffset + frameByteOffset,
            framePixels * 2,
          );
          const rawSlice = isSigned
            ? new Int16Array(framePixels)
            : new Uint16Array(framePixels);
          for (let p = 0; p < framePixels; p++) {
            let val = view.getUint16(p * 2, littleEndian) & bitMask;
            if (isSigned && (val & signBit) !== 0) val -= signExtDelta;
            rawSlice[p] = val;
          }
          captureStoredPixelData(imageId, rawSlice, 2);
        }
      }
    }

    out.push({
      file,
      imageId,
      patientID: dataSet.string('x00100020'),
      issuerOfPatientID: patientAuthority?.issuer,
      patientAuthority,
      patientName: dataSet.string('x00100010'),
      studyInstanceUID: dataSet.string('x0020000d'),
      seriesInstanceUID: dataSet.string('x0020000e'),
      sopInstanceUID,
      contentHash,
      transferSyntaxUID: dataSet.string('x00020010'),
      sopClassUID,
      modalityLutPresent: lutInspection.modalityLut.present,
      voiLutPresent: lutInspection.voiLut.present,
      rwvmPresent: lutInspection.realWorldValueMappingPresent || frameRwvm.present,
      modalityLut: modLutSeq.lut,
      voiLut: voiLutSeq.lut,
      rwvmInfo: frameRwvm,
      geometrySource: geometry
        ? geometryFromFunctionalGroups
          ? 'functional-groups'
          : 'top-level'
        : undefined,
      modality: dataSet.string('x00080060'),
      studyDate: dataSet.string('x00080020'),
      seriesDescription: dataSet.string('x0008103e'),
      instanceNumber: dataSet.intString('x00200013'),
      rows,
      columns,
      bitsStored,
      pixelRepresentation,
      samplesPerPixel,
      planarConfiguration: dataSet.uint16('x00280006'),
      pixelPadding,
      photometricInterpretation: dataSet.string('x00280004'),
      pixelSpacing,
      imagePositionPatient,
      imageOrientationPatient,
      rescaleSlope: effectiveSlope,
      rescaleIntercept: effectiveIntercept,
      sliceThickness: topSliceThickness ?? fgGeometry.sliceThickness,
      windowCenter: fgGeometry.windowCenter ?? topWindowCenter,
      windowWidth: fgGeometry.windowWidth ?? topWindowWidth,
      frameOfReferenceUID: dataSet.string('x00200052'),
      numberOfFrames,
      frameNumber,
      frameTimeMs: timing.frameTimeMs,
      recommendedFps: timing.recommendedFps,
      perFrameMeta: fgGeometry.perFrameMeta,
      geometry,
      parseWarnings: warnings,
    });
  }

  return out;
  } catch (err) {
    try {
      removeFileManagerEntries([baseImageId]);
      unregisterModalityLutImages(registeredIds);
      unregisterStoredPixelData(registeredIds);
      clearMetadataCache(registeredIds);
    } catch {
      /* best-effort cleanup when multi-frame parse aborts mid-file */
    }
    throw err;
  }
}

export async function parseDicomFile(
  file: File,
  options: ParseDicomOptions = {},
): Promise<ParsedDicom> {
  const frames = await parseDicomInternal(file, false, options);
  return frames[0]!;
}

/**
 * Full frame-aware DICOM ingestion: returns one ParsedDicom per frame
 * (1..NumberOfFrames), extracting per-frame geometry, rescale, VOI, and
 * cine timing from functional groups while registering the File once.
 */
export async function parseDicomFrames(
  file: File,
  options: ParseDicomOptions = {},
): Promise<ParsedDicom[]> {
  return parseDicomInternal(file, true, options);
}

/** Group parsed images into studies -> series. Images inside a series are sorted by geometry.
 * B-03 backstop: a second copy of the same dedupe identity (SOP UID,
 * or content hash for SOP-less files — A2-08) inside one series is
 * dropped here (the import gate in checkImportBatch is what reports
 * it visibly to the user; this keeps grouping itself from ever
 * doubling a stack even if a caller skips the gate). */
export function groupIntoStudies(parsed: ParsedDicom[]): Study[] {
  const studyMap = new Map<string, Study>();
  const seenInSeries = new Set<string>();
  for (const img of parsed) {
    const studyUID = img.studyInstanceUID ?? MISSING_STUDY_UID;
    const seriesUID = img.seriesInstanceUID ?? MISSING_SERIES_UID;
    // Backstop dedupe: same dedupe identity twice in one series = one image.
    const key = dedupeKey(img);
    if (key) {
      const seriesKey = `${studyUID}|${seriesUID}|${key}`;
      if (seenInSeries.has(seriesKey)) continue;
      seenInSeries.add(seriesKey);
    }
    let study = studyMap.get(studyUID);
    if (!study) {
      study = {
        studyInstanceUID: studyUID,
        patientID: img.patientID,
        issuerOfPatientID: img.issuerOfPatientID,
        patientAuthority: img.patientAuthority,
        patientName: img.patientName,
        studyDate: img.studyDate,
        modalities: [],
        series: [],
      };
      studyMap.set(studyUID, study);
    }
    if (!study.issuerOfPatientID && img.issuerOfPatientID) {
      study.issuerOfPatientID = img.issuerOfPatientID;
    }
    if (!study.patientAuthority && img.patientAuthority) {
      study.patientAuthority = img.patientAuthority;
    }
    if (img.modality && !study.modalities.includes(img.modality)) {
      study.modalities.push(img.modality);
    }
    const seriesUID2 = img.seriesInstanceUID ?? MISSING_SERIES_UID;
    let series = study.series.find((s) => s.seriesInstanceUID === seriesUID2);
    if (!series) {
      series = {
        seriesInstanceUID: seriesUID2,
        modality: img.modality,
        seriesDescription: img.seriesDescription,
        isMultiframe: (img.numberOfFrames ?? 1) > 1,
        recommendedFps: img.recommendedFps,
        images: [],
      };
      study.series.push(series);
    }
    if ((img.numberOfFrames ?? 1) > 1) series.isMultiframe = true;
    if (!series.recommendedFps && img.recommendedFps) series.recommendedFps = img.recommendedFps;
    series.images.push(img);
  }
  for (const study of studyMap.values()) {
    for (const series of study.series) {
      series.images = sortImagesByGeometry(series.images);
    }
  }
  return [...studyMap.values()];
}

/** One refused duplicate: the file was skipped, not imported. */
export interface ImportDuplicate {
  fileName: string;
  sopInstanceUID: string;
}

/** One refused identity conflict: the file was quarantined, not merged. */
export interface ImportConflict {
  fileName: string;
  /** Human-readable, listing BOTH identities (never just the first). */
  message: string;
}

/**
 * ADV-01 — one series-modality incoherence: the same Series UID
 * carries more than one Modality. A DICOM series is single-modality
 * by construction, so this is malformed input. It is a WARNING, not
 * a refusal: the files themselves are intact and the merge is the
 * established grouping behaviour — but the merged series is shown
 * with no signal today, so the warning names every modality and
 * both UIDs. (Same visible mechanism as the B-13 conflicts.)
 */
export interface SeriesModalityWarning {
  studyInstanceUID: string;
  seriesInstanceUID: string;
  modalities: string[];
  /** Human-readable, naming every modality. */
  message: string;
}

/** Result of the import gate: what may load, what was skipped, what was refused. */
export interface ImportBatchCheck {
  accepted: ParsedDicom[];
  duplicates: ImportDuplicate[];
  conflicts: ImportConflict[];
  /** ADV-01: series carrying more than one Modality (warning only). */
  warnings: SeriesModalityWarning[];
}

/**
 * B-03 / B-13 — import gate, run on every batch BEFORE grouping.
 * Checks each parsed file against the files already loaded AND
 * against the rest of the batch:
 * - Same dedupe identity (SOP UID, or content hash for SOP-less
 *   files — A2-08), same patient identity → DUPLICATE: skipped
 *   (the stack must not double), reported visibly by the caller.
 * - Same dedupe identity with a DIFFERENT PatientID, or the same
 *   Study UID with a different PatientID (PID-03/PID-04) → CONFLICT:
 *   refused/quarantined, never silently merged under the first
 *   identity. The message names both PatientIDs and both UIDs.
 * - Same SOP UID filed under a different Study UID → CONFLICT.
 * - A2-06: the same PatientID under DIFFERENT IssuerOfPatientID
 *   values is a different patient → CONFLICT naming BOTH issuers,
 *   never a silent merge. (A file with a missing issuer never
 *   conflicts on issuer: missing data is not conflicting data —
 *   the same rule as a missing PatientID.)
 * A file with no PatientID never conflicts with a file that has one
 * (missing data is not conflicting data).
 */
export function checkImportBatch(
  parsed: ParsedDicom[],
  existingStudies: Study[],
): ImportBatchCheck {
  const accepted: ParsedDicom[] = [];
  const duplicates: ImportDuplicate[] = [];
  const conflicts: ImportConflict[] = [];

  // ADV-01: modalities seen per series (study UID + series UID).
  // Seeded from already-imported studies and extended by each
  // accepted file, so a cross-import mix is caught as well as a
  // same-batch mix. Refused/skipped files never contribute: they
  // are not merged, so they cannot incohere the series.
  const seriesModalities = new Map<
    string,
    { studyUID: string; seriesUID: string; mods: Set<string> }
  >();
  const noteModality = (img: ParsedDicom): void => {
    if (!img.modality || !img.seriesInstanceUID) return;
    const key = `${img.studyInstanceUID ?? ''}|${img.seriesInstanceUID}`;
    let entry = seriesModalities.get(key);
    if (!entry) {
      entry = {
        studyUID: img.studyInstanceUID ?? '',
        seriesUID: img.seriesInstanceUID,
        mods: new Set<string>(),
      };
      seriesModalities.set(key, entry);
    }
    entry.mods.add(img.modality);
  };

  // Known identities: dedupe key (SOP UID or content hash) ->
  // { patientID, issuer, studyUID }; Study UID -> { patientID, issuer }.
  const knownIdentity = new Map<
    string,
    { patientID?: string; issuerOfPatientID?: string; patientAuthority?: PatientAuthority; studyUID?: string }
  >();
  const studyPatient = new Map<
    string,
    { patientID: string; issuerOfPatientID?: string; patientAuthority?: PatientAuthority }
  >();
  const remember = (img: ParsedDicom): void => {
    const key = dedupeKey(img);
    const authority = img.patientAuthority ?? (img.issuerOfPatientID ? { issuer: img.issuerOfPatientID } : undefined);
    if (key && !knownIdentity.has(key)) {
      knownIdentity.set(key, {
        patientID: img.patientID,
        issuerOfPatientID: img.issuerOfPatientID ?? authority?.issuer,
        patientAuthority: authority,
        studyUID: img.studyInstanceUID,
      });
    }
    if (img.studyInstanceUID && img.patientID) {
      const existing = studyPatient.get(img.studyInstanceUID);
      if (!existing) {
        studyPatient.set(img.studyInstanceUID, {
          patientID: img.patientID,
          issuerOfPatientID: img.issuerOfPatientID ?? authority?.issuer,
          patientAuthority: authority,
        });
      } else if (
        existing.patientID === img.patientID &&
        !existing.patientAuthority &&
        !existing.issuerOfPatientID &&
        authority
      ) {
        existing.issuerOfPatientID = img.issuerOfPatientID ?? authority.issuer;
        existing.patientAuthority = authority;
      }
    }
    noteModality(img);
  };
  for (const study of existingStudies) {
    for (const series of study.series) {
      for (const img of series.images) remember(img);
    }
    // A study whose patientID is known even when no image carries it.
    if (study.studyInstanceUID && study.patientID && !studyPatient.has(study.studyInstanceUID)) {
      const authority = study.patientAuthority ?? (study.issuerOfPatientID ? { issuer: study.issuerOfPatientID } : undefined);
      studyPatient.set(study.studyInstanceUID, {
        patientID: study.patientID,
        issuerOfPatientID: study.issuerOfPatientID ?? authority?.issuer,
        patientAuthority: authority,
      });
    }
  }

  for (const img of parsed) {
    const fileName = img.file.name;
    // 1. Same dedupe identity seen before (SOP UID, or content hash
    // for SOP-less files — A2-08)?
    const key = dedupeKey(img);
    if (key) {
      const known = knownIdentity.get(key);
      if (known) {
        const knownPid = known.patientID;
        const newPid = img.patientID;
        if (knownPid && newPid && knownPid !== newPid) {
          conflicts.push({
            fileName,
            message:
              `PatientID conflict on ${img.sopInstanceUID ? `SOPInstanceUID ${img.sopInstanceUID}` : 'content hash'}: ` +
              `already imported as PatientID ${knownPid}, this file claims PatientID ${newPid}. ` +
              `The conflicting file was refused — it was not merged into the study.`,
          });
          continue;
        }
        // A2-06: same PatientID, different IssuerOfPatientID — a
        // different patient. Both issuers are named; a missing
        // issuer on either side is not conflicting data.
        const knownIssuer = known.issuerOfPatientID ?? known.patientAuthority?.issuer;
        const newIssuer = img.issuerOfPatientID ?? img.patientAuthority?.issuer;
        if (
          knownPid && newPid && knownPid === newPid &&
          knownIssuer && newIssuer && knownIssuer !== newIssuer
        ) {
          conflicts.push({
            fileName,
            message:
              `IssuerOfPatientID conflict for PatientID ${knownPid} ` +
              `(${img.sopInstanceUID ? `SOPInstanceUID ${img.sopInstanceUID}` : 'content hash'}): ` +
              `already imported with IssuerOfPatientID ${knownIssuer}, this file claims IssuerOfPatientID ${newIssuer}. ` +
              `The same PatientID under different issuers is a different patient — ` +
              `the conflicting file was refused and was not merged into the study.`,
          });
          continue;
        }
        const knownAuth = known.patientAuthority;
        const imgAuth = img.patientAuthority ?? (img.issuerOfPatientID ? { issuer: img.issuerOfPatientID } : undefined);
        if (
          knownAuth && imgAuth &&
          hasPatientIdentityConflict(
            { patientID: known.patientID, patientAuthority: knownAuth },
            { patientID: img.patientID, patientAuthority: imgAuth },
          )
        ) {
          conflicts.push({
            fileName,
            message:
              `Patient identity authority conflict for PatientID ${knownPid ?? 'unknown'}: ` +
              `the assigning authority qualifiers do not match the existing study — file refused.`,
          });
          continue;
        }
        if (known.studyUID && img.studyInstanceUID && known.studyUID !== img.studyInstanceUID) {
          conflicts.push({
            fileName,
            message:
              `${img.sopInstanceUID ? `SOPInstanceUID ${img.sopInstanceUID}` : 'Content hash'} belongs to two studies: ` +
              `${known.studyUID} and ${img.studyInstanceUID}. ` +
              `The conflicting file was refused — it was not merged into either study.`,
          });
          continue;
        }
        duplicates.push({
          fileName,
          sopInstanceUID:
            img.sopInstanceUID ?? `content-hash:${img.contentHash ?? 'unknown'}`,
        });
        continue;
      }
    }
    // 2. Same Study UID with a different PatientID (new series, PID-04)?
    if (img.studyInstanceUID && img.patientID) {
      const known = studyPatient.get(img.studyInstanceUID);
      if (known && known.patientID !== img.patientID) {
        conflicts.push({
          fileName,
          message:
            `PatientID conflict on StudyInstanceUID ${img.studyInstanceUID}: ` +
            `study already imported as PatientID ${known.patientID}, this file claims PatientID ${img.patientID}. ` +
            `The conflicting file was refused — it was not merged into the study.`,
        });
        continue;
      }
      // A2-06: same Study UID, same PatientID, different issuer / qualifiers.
      const knownStudyIssuer = known?.issuerOfPatientID ?? known?.patientAuthority?.issuer;
      const imgIssuer = img.issuerOfPatientID ?? img.patientAuthority?.issuer;
      if (
        known && known.patientID === img.patientID &&
        knownStudyIssuer && imgIssuer &&
        knownStudyIssuer !== imgIssuer
      ) {
        conflicts.push({
          fileName,
          message:
            `IssuerOfPatientID conflict on StudyInstanceUID ${img.studyInstanceUID} for PatientID ${img.patientID}: ` +
            `study already imported with IssuerOfPatientID ${knownStudyIssuer}, this file claims IssuerOfPatientID ${imgIssuer}. ` +
            `The same PatientID under different issuers is a different patient — ` +
            `the conflicting file was refused and was not merged into the study.`,
        });
        continue;
      }
      const knownAuth2 = known?.patientAuthority;
      const imgAuth2 = img.patientAuthority ?? (img.issuerOfPatientID ? { issuer: img.issuerOfPatientID } : undefined);
      if (
        known && knownAuth2 && imgAuth2 &&
        hasPatientIdentityConflict(
          { patientID: known.patientID, patientAuthority: knownAuth2 },
          { patientID: img.patientID, patientAuthority: imgAuth2 },
        )
      ) {
        conflicts.push({
          fileName,
          message:
            `Patient identity authority conflict on StudyInstanceUID ${img.studyInstanceUID} for PatientID ${img.patientID}: ` +
            `assigning authority qualifiers do not match the existing study — file refused.`,
        });
        continue;
      }
    }
    accepted.push(img);
    remember(img);
  }
  // ADV-01: a series carrying more than one Modality is warned
  // about, never silently merged. Files are still accepted (the
  // warning, not a refusal, is the remediation) and the message
  // names every modality plus both UIDs.
  const warnings: SeriesModalityWarning[] = [];
  for (const entry of seriesModalities.values()) {
    if (entry.mods.size > 1) {
      const modalities = [...entry.mods].sort();
      warnings.push({
        studyInstanceUID: entry.studyUID,
        seriesInstanceUID: entry.seriesUID,
        modalities,
        message:
          `Series ${entry.seriesUID} mixes modalities ${modalities.join(' and ')} ` +
          `(study ${entry.studyUID || 'unknown'}) — displayed as one series; ` +
          `verify before reading.`,
      });
    }
  }
  return { accepted, duplicates, conflicts, warnings };
}

/**
 * B-02 — merge imported studies into the existing list (scope-filtered
 * by the caller), preserving prior studies. Studies merge by Study
 * UID, series by Series UID; images append, with a defensive SOP-UID
 * dedupe so a merge can never double a stack even if the import gate
 * was bypassed. Returns a NEW array; inputs are not mutated.
 */
export function mergeStudies(existing: Study[], incoming: Study[]): Study[] {
  const merged: Study[] = existing.map((s) => ({
    ...s,
    modalities: [...s.modalities],
    series: s.series.map((ser) => ({ ...ser, images: [...ser.images] })),
  }));
  for (const inStudy of incoming) {
    let study = merged.find((s) => s.studyInstanceUID === inStudy.studyInstanceUID);
    if (!study) {
      merged.push({
        ...inStudy,
        modalities: [...inStudy.modalities],
        series: inStudy.series.map((ser) => ({ ...ser, images: [...ser.images] })),
      });
      continue;
    }
    if (!study.patientID && inStudy.patientID) study.patientID = inStudy.patientID;
    if (!study.issuerOfPatientID && inStudy.issuerOfPatientID) {
      study.issuerOfPatientID = inStudy.issuerOfPatientID;
    }
    if (!study.patientAuthority && inStudy.patientAuthority) {
      study.patientAuthority = inStudy.patientAuthority;
    }
    if (!study.patientName && inStudy.patientName) study.patientName = inStudy.patientName;
    if (!study.studyDate && inStudy.studyDate) study.studyDate = inStudy.studyDate;
    for (const mod of inStudy.modalities) {
      if (!study.modalities.includes(mod)) study.modalities.push(mod);
    }
    for (const inSeries of inStudy.series) {
      let series = study.series.find(
        (s) => s.seriesInstanceUID === inSeries.seriesInstanceUID,
      );
      if (!series) {
        study.series.push({ ...inSeries, images: [...inSeries.images] });
        continue;
      }
      const knownKeys = new Set(
        series.images.map((i) => dedupeKey(i)).filter((u): u is string => !!u),
      );
      for (const img of inSeries.images) {
        const key = dedupeKey(img);
        if (key && knownKeys.has(key)) continue;
        if (key) knownKeys.add(key);
        series.images.push(img);
      }
      series.images = sortImagesByGeometry(series.images);
    }
  }
  return merged;
}

export interface ThumbnailResult {
  ok: boolean;
  reason?: string;
}

/**
 * Render a real grayscale thumbnail of one image into a canvas.
 * Only uncompressed little-endian single-channel MONOCHROME1/2 is
 * supported; anything else returns { ok: false, reason } honestly
 * instead of a fake thumbnail.
 */
export async function renderThumbnail(
  file: File,
  canvas: HTMLCanvasElement,
  size = 96,
): Promise<ThumbnailResult> {
  const byteArray = new Uint8Array(await file.arrayBuffer());
  let dataSet: dicomParser.DataSet;
  try {
    dataSet = dicomParser.parseDicom(byteArray);
  } catch {
    return { ok: false, reason: 'unparseable DICOM' };
  }
  const ts = dataSet.string('x00020010');
  if (!ts || !SUPPORTED_TRANSFER_SYNTAXES.has(ts)) {
    return { ok: false, reason: `compressed/external TS ${ts ?? '—'}` };
  }
  const samplesPerPixel = dataSet.uint16('x00280002') ?? 1;
  const photometric = dataSet.string('x00280004');
  const bitsAllocated = dataSet.uint16('x00280100') ?? 8;
  const pixelRep = dataSet.uint16('x00280103') ?? 0;
  const rows = dataSet.uint16('x00280010');
  const columns = dataSet.uint16('x00280011');
  const pixelDataElement = dataSet.elements['x7fe00010'];
  const isMono = photometric === 'MONOCHROME1' || photometric === 'MONOCHROME2';
  const isRgb = samplesPerPixel === 3 && photometric === 'RGB' && bitsAllocated === 8;
  if (
    (!isMono && !isRgb) ||
    (isMono && samplesPerPixel !== 1) ||
    (bitsAllocated !== 8 && bitsAllocated !== 16) ||
    !rows ||
    !columns ||
    !pixelDataElement
  ) {
    return { ok: false, reason: 'unsupported pixel format for thumbnail' };
  }
  const count = rows * columns;
  const offset = pixelDataElement.dataOffset;
  const bytesPerPixel = (bitsAllocated === 16 ? 2 : 1) * samplesPerPixel;
  if (offset < 0 || offset + count * bytesPerPixel > byteArray.length) {
    return { ok: false, reason: 'truncated pixel data' };
  }

  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { ok: false, reason: 'no 2d canvas context' };
  const imageData = ctx.createImageData(size, size);

  if (isRgb) {
    const planar = dataSet.uint16('x00280006') ?? 0;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const srcRow = Math.min(rows - 1, Math.floor((y / size) * rows));
        const srcCol = Math.min(columns - 1, Math.floor((x / size) * columns));
        const idx = srcRow * columns + srcCol;
        const o = (y * size + x) * 4;
        if (planar === 1) {
          imageData.data[o] = byteArray[offset + idx]!;
          imageData.data[o + 1] = byteArray[offset + count + idx]!;
          imageData.data[o + 2] = byteArray[offset + count * 2 + idx]!;
        } else {
          const p = offset + idx * 3;
          imageData.data[o] = byteArray[p]!;
          imageData.data[o + 1] = byteArray[p + 1]!;
          imageData.data[o + 2] = byteArray[p + 2]!;
        }
        imageData.data[o + 3] = 255;
      }
    }
    ctx.putImageData(imageData, 0, 0);
    return { ok: true };
  }

  const padding = extractPixelPadding(dataSet, pixelRep);
  const modLutSeq = parseLutSequence(dataSet, 'x00283000', pixelRep === 1);
  const useModLut = Boolean(modLutSeq.present && modLutSeq.lut?.valid && !modLutSeq.lut.identity);
  const rawStored = new Float32Array(count);
  if (bitsAllocated === 16) {
    const view = new DataView(byteArray.buffer, byteArray.byteOffset + offset, count * 2);
    for (let i = 0; i < count; i++) {
      rawStored[i] = pixelRep === 1 ? view.getInt16(i * 2, true) : view.getUint16(i * 2, true);
    }
  } else {
    for (let i = 0; i < count; i++) {
      const b = byteArray[offset + i]!;
      rawStored[i] = pixelRep === 1 && b >= 128 ? b - 256 : b;
    }
  }

  let values: Float32Array;
  if (useModLut && modLutSeq.lut) {
    values = applyModalityLut(rawStored, modLutSeq.lut);
  } else {
    const slope = dataSet.floatString('x00281053') ?? 1;
    const intercept = dataSet.floatString('x00281052') ?? 0;
    values = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      values[i] = rawStored[i]! * slope + intercept;
    }
  }

  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < count; i++) {
    if (isPixelPadding(rawStored[i]!, padding)) continue;
    const v = values[i]!;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) {
    return { ok: false, reason: 'empty pixel data' };
  }
  const invert = photometric === 'MONOCHROME1';
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const srcRow = Math.min(rows - 1, Math.floor((y / size) * rows));
      const srcCol = Math.min(columns - 1, Math.floor((x / size) * columns));
      let g = ((values[srcRow * columns + srcCol]! - min) / (max - min)) * 255;
      if (invert) g = 255 - g;
      const o = (y * size + x) * 4;
      imageData.data[o] = g;
      imageData.data[o + 1] = g;
      imageData.data[o + 2] = g;
      imageData.data[o + 3] = 255;
    }
  }
  ctx.putImageData(imageData, 0, 0);
  return { ok: true };
}
