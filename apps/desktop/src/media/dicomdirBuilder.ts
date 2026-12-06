import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface ParsedDicomMetadata {
  sopClassUid: string;
  sopInstanceUid: string;
  transferSyntaxUid: string;
  patientId: string;
  patientName: string;
  patientBirthDate: string;
  patientSex: string;
  studyInstanceUid: string;
  studyDate: string;
  studyTime: string;
  studyDescription: string;
  accessionNumber: string;
  studyId: string;
  seriesInstanceUid: string;
  modality: string;
  seriesNumber: string;
  seriesDescription: string;
  instanceNumber: string;
  numberOfFrames: number;
  rows: number;
  columns: number;
}

export interface DicomDirSourceEntry {
  sourcePath: string;
  /** Conformant PS3.10 / IHE PDI File-set ID path components (max 8 chars, [A-Z0-9_]) */
  fileIdParts: string[];
  sha256: string;
  sizeBytes: number;
  metadata: ParsedDicomMetadata;
}

export interface DicomDirValidationResult {
  valid: boolean;
  dicomDirPath: string;
  mediaStorageSopClassUid: string;
  fileSetId: string;
  recordCounts: {
    PATIENT: number;
    STUDY: number;
    SERIES: number;
    IMAGE: number;
  };
  referencedFilesVerified: number;
  errors: string[];
  referencedEntries: Array<{
    fileId: string;
    sopInstanceUid: string;
    sopClassUid: string;
    transferSyntaxUid: string;
  }>;
}

const EXPLICIT_LONG_VRS = new Set(['OB', 'OD', 'OF', 'OL', 'OW', 'SQ', 'UC', 'UN', 'UR', 'UT']);
const KNOWN_VRS = new Set([
  'AE', 'AS', 'AT', 'CS', 'DA', 'DS', 'DT', 'FL', 'FD', 'IS', 'LO', 'LT',
  'OB', 'OD', 'OF', 'OL', 'OW', 'PN', 'SH', 'SL', 'SQ', 'SS', 'ST', 'TM',
  'UC', 'UI', 'UL', 'UN', 'UR', 'US', 'UT'
]);

const MEDIA_STORAGE_DIRECTORY_SOP_CLASS = '1.2.840.10008.1.3.10';
const EXPLICIT_VR_LITTLE_ENDIAN = '1.2.840.10008.1.2.1';
const IMPLICIT_VR_LITTLE_ENDIAN = '1.2.840.10008.1.2';
const VIARA_IMPLEMENTATION_CLASS_UID = '1.2.826.0.1.3680043.10.1294.1';
const VIARA_IMPLEMENTATION_VERSION = 'VIARA_MEDIA_022';

const ENCAPSULATED_PHI_SOP_CLASSES = new Set([
  '1.2.840.10008.5.1.4.1.1.104.1', // Encapsulated PDF Storage
  '1.2.840.10008.5.1.4.1.1.104.2', // Encapsulated CDA Storage
  '1.2.840.10008.5.1.4.1.1.104.3', // Encapsulated STL Storage
]);

function padEven(buf: Buffer, padByte: number): Buffer {
  return buf.length % 2 === 0 ? buf : Buffer.concat([buf, Buffer.from([padByte])]);
}

function encodeElement(group: number, element: number, vr: string, value: Buffer): Buffer {
  const padByte = vr === 'UI' || vr === 'OB' || vr === 'UN' ? 0x00 : 0x20;
  const padded = EXPLICIT_LONG_VRS.has(vr) && vr === 'SQ' ? value : padEven(value, padByte);
  if (EXPLICIT_LONG_VRS.has(vr)) {
    const header = Buffer.alloc(12);
    header.writeUInt16LE(group, 0);
    header.writeUInt16LE(element, 2);
    header.write(vr, 4, 2, 'ascii');
    header.writeUInt16LE(0, 6);
    header.writeUInt32LE(padded.length >>> 0, 8);
    return Buffer.concat([header, padded]);
  }
  const header = Buffer.alloc(8);
  header.writeUInt16LE(group, 0);
  header.writeUInt16LE(element, 2);
  header.write(vr, 4, 2, 'ascii');
  header.writeUInt16LE(padded.length, 6);
  return Buffer.concat([header, padded]);
}

function encodeStringElement(group: number, element: number, vr: string, text: string): Buffer {
  return encodeElement(group, element, vr, Buffer.from(String(text || ''), 'latin1'));
}

function encodeUint16Element(group: number, element: number, value: number): Buffer {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(value & 0xffff, 0);
  return encodeElement(group, element, 'US', b);
}

function encodeUint32Element(group: number, element: number, value: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(value >>> 0, 0);
  return encodeElement(group, element, 'UL', b);
}

function cleanDicomStr(buf: Buffer): string {
  return buf.toString('latin1').replace(/\0+$/g, '').trim();
}

export function isValidDicomFileSetComponent(component: string): boolean {
  return /^[A-Z0-9_]{1,8}$/.test(component);
}

/**
 * Lightweight, zero-dependency DICOM Part 10 header reader that reads Group 0002
 * and essential top-level patient/study/series/instance attributes without touching pixel data.
 */
export function parseDicomPart10Metadata(raw: Buffer): ParsedDicomMetadata {
  if (raw.length < 132 || raw.toString('ascii', 128, 132) !== 'DICM') {
    throw new Error('Not a valid DICOM Part 10 file (missing DICM preamble at byte 128)');
  }

  const tags = new Map<string, Buffer>();
  let offset = 132;
  let transferSyntax = EXPLICIT_VR_LITTLE_ENDIAN;
  let metaEndOffset = raw.length;

  const readElement = (isExplicit: boolean): { group: number; element: number; vr: string; value: Buffer; next: number } | null => {
    if (offset + 8 > raw.length) return null;
    const group = raw.readUInt16LE(offset);
    const element = raw.readUInt16LE(offset + 2);
    if (group === 0x7fe0 && element === 0x0010) {
      // Stop cleanly at PixelData — preserve pixel data untouched
      return null;
    }

    let vr = 'UN';
    let length = 0;
    let valueStart = 0;

    if (isExplicit) {
      const candidateVr = raw.toString('ascii', offset + 4, offset + 6);
      if (KNOWN_VRS.has(candidateVr)) {
        vr = candidateVr;
        if (EXPLICIT_LONG_VRS.has(vr)) {
          if (offset + 12 > raw.length) return null;
          length = raw.readUInt32LE(offset + 8);
          valueStart = offset + 12;
        } else {
          length = raw.readUInt16LE(offset + 6);
          valueStart = offset + 8;
        }
      } else {
        // Fallback for implicit-encoded element
        length = raw.readUInt32LE(offset + 4);
        valueStart = offset + 8;
      }
    } else {
      length = raw.readUInt32LE(offset + 4);
      valueStart = offset + 8;
    }

    if (length === 0xffffffff) {
      // Undefined-length sequence: skip cleanly until matching Sequence Delimitation (FFFE,E0DD)
      let scan = valueStart;
      let depth = 1;
      while (scan + 8 <= raw.length && depth > 0) {
        const sg = raw.readUInt16LE(scan);
        const se = raw.readUInt16LE(scan + 2);
        if (sg === 0xfffe && se === 0xe0dd) {
          depth -= 1;
          scan += 8;
        } else if (sg === 0xfffe && se === 0xe000) {
          const itemLen = raw.readUInt32LE(scan + 4);
          if (itemLen === 0xffffffff) {
            scan += 8;
          } else {
            scan += 8 + itemLen;
          }
        } else if (sg === 0xfffe && se === 0xe00d) {
          scan += 8;
        } else {
          scan += 2;
        }
      }
      return { group, element, vr, value: Buffer.alloc(0), next: scan };
    }

    if (valueStart + length > raw.length) return null;
    const value = raw.subarray(valueStart, valueStart + length);
    return { group, element, vr, value, next: valueStart + length };
  };

  // Phase 1: Group 0002 (always Explicit VR Little Endian per PS3.10)
  while (offset + 8 <= raw.length) {
    const peekGroup = raw.readUInt16LE(offset);
    if (peekGroup !== 0x0002) break;
    const el = readElement(true);
    if (!el) break;
    const key = `${el.group.toString(16).padStart(4, '0')},${el.element.toString(16).padStart(4, '0')}`;
    tags.set(key, el.value);
    if (key === '0002,0000' && el.value.length >= 4) {
      metaEndOffset = el.next + el.value.readUInt32LE(0);
    }
    if (key === '0002,0010') {
      transferSyntax = cleanDicomStr(el.value) || EXPLICIT_VR_LITTLE_ENDIAN;
    }
    offset = el.next;
    if (offset >= metaEndOffset) break;
  }

  // Phase 2: Main dataset (stop at PixelData 7FE0,0010)
  const datasetExplicit = transferSyntax !== IMPLICIT_VR_LITTLE_ENDIAN;
  while (offset + 8 <= raw.length) {
    const el = readElement(datasetExplicit);
    if (!el) break;
    const key = `${el.group.toString(16).padStart(4, '0')},${el.element.toString(16).padStart(4, '0')}`;
    if (!tags.has(key) && el.group <= 0x0028) {
      tags.set(key, el.value);
    }
    offset = el.next;
  }

  const getStr = (k: string, fallback = '') => (tags.has(k) ? cleanDicomStr(tags.get(k)!) : fallback);
  const getU16 = (k: string, fallback = 0) => {
    const b = tags.get(k);
    return b && b.length >= 2 ? b.readUInt16LE(0) : fallback;
  };
  const framesRaw = parseInt(getStr('0028,0008', '1'), 10);

  return {
    sopClassUid: getStr('0002,0002') || getStr('0008,0016') || '1.2.840.10008.5.1.4.1.1.2',
    sopInstanceUid: getStr('0002,0003') || getStr('0008,0018'),
    transferSyntaxUid: transferSyntax,
    patientId: getStr('0010,0020', 'UNKNOWN'),
    patientName: getStr('0010,0010', 'ANONYMOUS'),
    patientBirthDate: getStr('0010,0030', ''),
    patientSex: getStr('0010,0040', ''),
    studyInstanceUid: getStr('0020,000d'),
    studyDate: getStr('0008,0020', ''),
    studyTime: getStr('0008,0030', ''),
    studyDescription: getStr('0008,1030', ''),
    accessionNumber: getStr('0008,0050', ''),
    studyId: getStr('0020,0010', '1'),
    seriesInstanceUid: getStr('0020,000e'),
    modality: getStr('0008,0060', 'OT'),
    seriesNumber: getStr('0020,0011', '1'),
    seriesDescription: getStr('0008,103e', ''),
    instanceNumber: getStr('0020,0013', '1'),
    numberOfFrames: Number.isFinite(framesRaw) && framesRaw > 0 ? framesRaw : 1,
    rows: getU16('0028,0010', 0),
    columns: getU16('0028,0011', 0)
  };
}

/**
 * Deterministically derives a valid DICOM 2.25.x UID (<= 64 chars) from a source UID
 * and per-job deidTag so Study/Series/SOP hierarchy remains consistent across a de-identified export
 * while preventing linkage back to the original clinical UIDs.
 */
function remapDicomUid(originalUid: string, deidTag: string, scope: string): string {
  const digest = crypto.createHash('sha256').update(`VIARA-DEID:${deidTag}:${scope}:${originalUid}`).digest();
  // Use 16 bytes (128-bit positive integer) -> max 39 decimal digits; "2.25." + 39 = 44 chars <= 64
  const num = BigInt('0x' + digest.subarray(0, 16).toString('hex')).toString(10);
  return `2.25.${num}`;
}

const DEID_TEXT_REPLACEMENTS = (deidTag: string): Record<string, string> => ({
  '0010,0010': `TEACHING^${deidTag}`,
  '0010,0020': `DEID-${deidTag}`,
  '0010,0030': '19000101',
  '0010,0040': 'O',
  '0010,1000': '',
  '0010,1001': '',
  '0010,1040': '',
  '0010,2154': '',
  '0008,0050': `TCH-${deidTag}`,
  '0008,0080': 'VIARA TEACHING ARCHIVE',
  '0008,0081': '',
  '0008,0090': 'REDACTED',
  '0008,1040': '',
  '0008,1050': '',
  '0008,1070': ''
});

function scrubSequencePayloadInPlace(buf: Buffer, isExplicit: boolean, replacements: Record<string, string>): void {
  let cursor = 0;
  while (cursor + 8 <= buf.length) {
    const g = buf.readUInt16LE(cursor);
    const e = buf.readUInt16LE(cursor + 2);
    if (g === 0xfffe) {
      const itemLen = buf.readUInt32LE(cursor + 4);
      if (e === 0xe000 && itemLen !== 0xffffffff && cursor + 8 + itemLen <= buf.length) {
        scrubSequencePayloadInPlace(buf.subarray(cursor + 8, cursor + 8 + itemLen), isExplicit, replacements);
        cursor += 8 + itemLen;
      } else {
        cursor += 8;
      }
      continue;
    }
    let vr = 'UN';
    let length = 0;
    let valueStart = 0;
    if (isExplicit) {
      const cand = buf.toString('ascii', cursor + 4, cursor + 6);
      if (KNOWN_VRS.has(cand)) {
        vr = cand;
        if (EXPLICIT_LONG_VRS.has(vr)) {
          if (cursor + 12 > buf.length) break;
          length = buf.readUInt32LE(cursor + 8);
          valueStart = cursor + 12;
        } else {
          length = buf.readUInt16LE(cursor + 6);
          valueStart = cursor + 8;
        }
      } else {
        length = buf.readUInt32LE(cursor + 4);
        valueStart = cursor + 8;
      }
    } else {
      length = buf.readUInt32LE(cursor + 4);
      valueStart = cursor + 8;
    }
    if (length === 0xffffffff || valueStart + length > buf.length) break;
    const key = `${g.toString(16).padStart(4, '0')},${e.toString(16).padStart(4, '0')}`;
    if (g % 2 === 1) {
      // Private tag inside sequence: zero-wipe bytes
      buf.fill(0x20, valueStart, valueStart + length);
    } else if (vr === 'SQ') {
      scrubSequencePayloadInPlace(buf.subarray(valueStart, valueStart + length), isExplicit, replacements);
    } else if (Object.prototype.hasOwnProperty.call(replacements, key) && length > 0) {
      const rep = replacements[key].slice(0, length).padEnd(length, ' ');
      buf.write(rep, valueStart, length, 'latin1');
    }
    cursor = valueStart + length;
  }
}

/**
 * Authorized teaching/research de-identification aligned with key DICOM PS3.15 Basic
 * Confidentiality controls:
 * - Rejects objects flagging Burned-In Annotation (0028,0301)=YES or Encapsulated PDF/CDA documents
 * - Removes private tags (odd DICOM group numbers) on Explicit VR datasets (or wipes in-place)
 * - Scrubs patient/institution/operator tags (including nested fixed-length SQ sequences)
 * - Deterministically remaps Study/Series/SOP Instance UIDs while preserving PixelData untouched
 *
 * NOTE: Does NOT perform OCR pixel redaction; visual pixel review for burned-in PHI remains mandatory.
 */
export function deidentifyDicomBuffer(raw: Buffer, deidTag: string): Buffer {
  if (raw.length < 132 || raw.toString('ascii', 128, 132) !== 'DICM') {
    throw new Error('Cannot de-identify non-DICOM Part 10 buffer');
  }
  const parsed = parseDicomPart10Metadata(raw);
  if (ENCAPSULATED_PHI_SOP_CLASSES.has(parsed.sopClassUid)) {
    throw Object.assign(
      new Error(`Teaching de-identification blocked: encapsulated document SOP class (${parsed.sopClassUid}) may contain embedded PHI`),
      { code: 'DEID_ENCAPSULATED_PHI_RISK' }
    );
  }

  const replacements = DEID_TEXT_REPLACEMENTS(deidTag);
  const newStudyUid = parsed.studyInstanceUid ? remapDicomUid(parsed.studyInstanceUid, deidTag, 'STUDY') : '';
  const newSeriesUid = parsed.seriesInstanceUid ? remapDicomUid(parsed.seriesInstanceUid, deidTag, 'SERIES') : '';
  const newSopUid = parsed.sopInstanceUid ? remapDicomUid(parsed.sopInstanceUid, deidTag, 'SOP') : '';

  const uidRemap: Record<string, string> = {
    '0002,0003': newSopUid,
    '0008,0018': newSopUid,
    '0020,000d': newStudyUid,
    '0020,000e': newSeriesUid
  };

  let offset = 132;
  let transferSyntax = parsed.transferSyntaxUid || EXPLICIT_VR_LITTLE_ENDIAN;
  const datasetExplicit = transferSyntax !== IMPLICIT_VR_LITTLE_ENDIAN;

  // For Explicit VR Little Endian (the standard PS3.10 media syntax), rebuild Group 0002 & pre-PixelData
  // dataset cleanly so private tags (odd groups) are completely removed and UIDs are cleanly remapped.
  if (datasetExplicit) {
    const metaElements: Buffer[] = [];
    const datasetElements: Buffer[] = [];
    let tailSlice: Buffer = Buffer.alloc(0);

    while (offset + 8 <= raw.length) {
      const group = raw.readUInt16LE(offset);
      const element = raw.readUInt16LE(offset + 2);
      if (group === 0x7fe0 && element === 0x0010) {
        tailSlice = raw.subarray(offset);
        break;
      }
      const candVr = raw.toString('ascii', offset + 4, offset + 6);
      if (!KNOWN_VRS.has(candVr)) {
        tailSlice = raw.subarray(offset);
        break;
      }
      const vr = candVr;
      let length = 0;
      let valueStart = 0;
      if (EXPLICIT_LONG_VRS.has(vr)) {
        if (offset + 12 > raw.length) { tailSlice = raw.subarray(offset); break; }
        length = raw.readUInt32LE(offset + 8);
        valueStart = offset + 12;
      } else {
        length = raw.readUInt16LE(offset + 6);
        valueStart = offset + 8;
      }
      if (length === 0xffffffff || valueStart + length > raw.length) {
        tailSlice = raw.subarray(offset);
        break;
      }

      const key = `${group.toString(16).padStart(4, '0')},${element.toString(16).padStart(4, '0')}`;
      const rawVal = Buffer.from(raw.subarray(valueStart, valueStart + length));
      offset = valueStart + length;

      if (key === '0002,0000') continue; // Recomputed accurately below
      if (key === '0002,0010') {
        transferSyntax = cleanDicomStr(rawVal) || EXPLICIT_VR_LITTLE_ENDIAN;
      }
      if (key === '0028,0301' && cleanDicomStr(rawVal).toUpperCase() === 'YES') {
        throw Object.assign(
          new Error('Teaching de-identification blocked: DICOM tag (0028,0301) BurnedInAnnotation=YES indicates burned-in pixel PHI'),
          { code: 'DEID_BURNED_IN_PHI_RISK' }
        );
      }
      // Strip all private tags (odd group numbers)
      if (group % 2 === 1) continue;

      let encoded: Buffer;
      if (uidRemap[key]) {
        encoded = encodeStringElement(group, element, 'UI', uidRemap[key]);
      } else if (Object.prototype.hasOwnProperty.call(replacements, key)) {
        encoded = encodeStringElement(group, element, vr, replacements[key]);
      } else if (vr === 'SQ') {
        scrubSequencePayloadInPlace(rawVal, true, replacements);
        encoded = encodeElement(group, element, 'SQ', rawVal);
      } else {
        encoded = encodeElement(group, element, vr, rawVal);
      }

      if (group === 0x0002) {
        metaElements.push(encoded);
      } else {
        datasetElements.push(encoded);
      }
    }

    const preamble = Buffer.from(raw.subarray(0, 132));
    const metaBody = Buffer.concat(metaElements);
    const metaGroupLen = encodeUint32Element(0x0002, 0x0000, metaBody.length);
    return Buffer.concat([preamble, metaGroupLen, metaBody, ...datasetElements, tailSlice]);
  }

  // Fallback for Implicit VR Little Endian: safe length-preserving in-place scrubbing + private tag wipe
  const out = Buffer.from(raw);
  while (offset + 8 <= out.length) {
    const group = out.readUInt16LE(offset);
    const element = out.readUInt16LE(offset + 2);
    if (group === 0x7fe0 && element === 0x0010) break;

    const isMeta = group === 0x0002;
    let vr = 'UN';
    let length = 0;
    let valueStart = 0;

    if (isMeta) {
      const cand = out.toString('ascii', offset + 4, offset + 6);
      if (KNOWN_VRS.has(cand)) {
        vr = cand;
        if (EXPLICIT_LONG_VRS.has(vr)) {
          length = out.readUInt32LE(offset + 8);
          valueStart = offset + 12;
        } else {
          length = out.readUInt16LE(offset + 6);
          valueStart = offset + 8;
        }
      } else {
        length = out.readUInt32LE(offset + 4);
        valueStart = offset + 8;
      }
    } else {
      length = out.readUInt32LE(offset + 4);
      valueStart = offset + 8;
    }

    if (length === 0xffffffff || valueStart + length > out.length) break;
    const key = `${group.toString(16).padStart(4, '0')},${element.toString(16).padStart(4, '0')}`;
    if (key === '0028,0301' && cleanDicomStr(out.subarray(valueStart, valueStart + length)).toUpperCase() === 'YES') {
      throw Object.assign(
        new Error('Teaching de-identification blocked: DICOM tag (0028,0301) BurnedInAnnotation=YES indicates burned-in pixel PHI'),
        { code: 'DEID_BURNED_IN_PHI_RISK' }
      );
    }
    if (group % 2 === 1 && length > 0) {
      out.fill(0x20, valueStart, valueStart + length);
    } else if (Object.prototype.hasOwnProperty.call(replacements, key) && length > 0) {
      const replacement = replacements[key].slice(0, length).padEnd(length, ' ');
      out.write(replacement, valueStart, length, 'latin1');
    }
    offset = valueStart + length;
  }
  return out;
}

interface DirRecordNode {
  type: 'PATIENT' | 'STUDY' | 'SERIES' | 'IMAGE';
  children: DirRecordNode[];
  bodyWithoutPointers: Buffer;
  /** Computed absolute file offset of this item (starting at FFFE,E000) */
  offset: number;
  nextSiblingOffset: number;
  firstChildOffset: number;
}

function buildRecordBody(type: DirRecordNode['type'], extraElements: Buffer[]): Buffer {
  // Exact tag ordering per DICOM PS3.10 / PS3.3 Directory Record:
  // (0004,1400) Next offset [inserted dynamically]
  // (0004,1410) Record In-use Flag = 0xFFFF
  // (0004,1420) Lower-level offset [inserted dynamically]
  // (0004,1430) Directory Record Type
  // ...extra elements sorted ascending by (group, element)
  return Buffer.concat([
    encodeStringElement(0x0004, 0x1430, 'CS', type),
    ...extraElements
  ]);
}

function serializeDirectoryItem(node: DirRecordNode): Buffer {
  const payload = Buffer.concat([
    encodeUint32Element(0x0004, 0x1400, node.nextSiblingOffset),
    encodeUint16Element(0x0004, 0x1410, 0xffff),
    encodeUint32Element(0x0004, 0x1420, node.firstChildOffset),
    node.bodyWithoutPointers
  ]);
  const itemHeader = Buffer.alloc(8);
  itemHeader.writeUInt16LE(0xfffe, 0);
  itemHeader.writeUInt16LE(0xe000, 2);
  itemHeader.writeUInt32LE(payload.length >>> 0, 4);
  return Buffer.concat([itemHeader, payload]);
}

/**
 * Generates a conformant DICOM PS3.10 / PS3.11 / IHE PDI binary DICOMDIR file
 * with exact byte offsets across the PATIENT -> STUDY -> SERIES -> IMAGE hierarchy.
 */
export function buildDicomDirBuffer(
  entries: DicomDirSourceEntry[],
  fileSetId = 'VIARA_PDI'
): Buffer {
  if (!entries.length) {
    throw new Error('Cannot create DICOMDIR with zero DICOM instances');
  }
  const cleanFileSetId = fileSetId.toUpperCase().replace(/[^A-Z0-9_]/g, '_').slice(0, 16) || 'VIARA_PDI';

  // Validate all File-set ID components strictly per PS3.10 Section 8.2 / IHE PDI
  for (const entry of entries) {
    if (!entry.fileIdParts.length || entry.fileIdParts.length > 8) {
      throw new Error(`Invalid DICOM File-set ID component count: ${entry.fileIdParts.join('\\')}`);
    }
    for (const part of entry.fileIdParts) {
      if (!isValidDicomFileSetComponent(part)) {
        throw new Error(`Non-conformant DICOM File-set ID component "${part}" (must match ^[A-Z0-9_]{1,8}$)`);
      }
    }
    if (!entry.metadata.sopInstanceUid || !entry.metadata.studyInstanceUid || !entry.metadata.seriesInstanceUid) {
      throw new Error(`DICOM object missing mandatory UIDs: ${entry.sourcePath}`);
    }
  }

  // Group entries into PATIENT -> STUDY -> SERIES -> IMAGE tree
  const patientMap = new Map<string, { meta: ParsedDicomMetadata; studies: Map<string, { meta: ParsedDicomMetadata; series: Map<string, { meta: ParsedDicomMetadata; images: DicomDirSourceEntry[] }> }> }>();
  for (const entry of entries) {
    const m = entry.metadata;
    const patKey = `${m.patientId}::${m.patientName}`;
    if (!patientMap.has(patKey)) {
      patientMap.set(patKey, { meta: m, studies: new Map() });
    }
    const patBucket = patientMap.get(patKey)!;
    if (!patBucket.studies.has(m.studyInstanceUid)) {
      patBucket.studies.set(m.studyInstanceUid, { meta: m, series: new Map() });
    }
    const studyBucket = patBucket.studies.get(m.studyInstanceUid)!;
    if (!studyBucket.series.has(m.seriesInstanceUid)) {
      studyBucket.series.set(m.seriesInstanceUid, { meta: m, images: [] });
    }
    studyBucket.series.get(m.seriesInstanceUid)!.images.push(entry);
  }

  const rootNodes: DirRecordNode[] = [];
  for (const pat of patientMap.values()) {
    const patNode: DirRecordNode = {
      type: 'PATIENT',
      children: [],
      offset: 0,
      nextSiblingOffset: 0,
      firstChildOffset: 0,
      bodyWithoutPointers: buildRecordBody('PATIENT', [
        encodeStringElement(0x0010, 0x0010, 'PN', pat.meta.patientName || 'ANONYMOUS'),
        encodeStringElement(0x0010, 0x0020, 'LO', pat.meta.patientId || 'UNKNOWN')
      ])
    };
    for (const st of pat.studies.values()) {
      const stNode: DirRecordNode = {
        type: 'STUDY',
        children: [],
        offset: 0,
        nextSiblingOffset: 0,
        firstChildOffset: 0,
        bodyWithoutPointers: buildRecordBody('STUDY', [
          encodeStringElement(0x0008, 0x0020, 'DA', st.meta.studyDate || '20260101'),
          encodeStringElement(0x0008, 0x0030, 'TM', st.meta.studyTime || '000000'),
          encodeStringElement(0x0008, 0x0050, 'SH', st.meta.accessionNumber || ''),
          encodeStringElement(0x0008, 0x1030, 'LO', st.meta.studyDescription || 'DICOM Study'),
          encodeStringElement(0x0020, 0x000d, 'UI', st.meta.studyInstanceUid),
          encodeStringElement(0x0020, 0x0010, 'SH', st.meta.studyId || '1')
        ])
      };
      for (const se of st.series.values()) {
        const seNode: DirRecordNode = {
          type: 'SERIES',
          children: [],
          offset: 0,
          nextSiblingOffset: 0,
          firstChildOffset: 0,
          bodyWithoutPointers: buildRecordBody('SERIES', [
            encodeStringElement(0x0008, 0x0060, 'CS', se.meta.modality || 'OT'),
            encodeStringElement(0x0008, 0x103e, 'LO', se.meta.seriesDescription || ''),
            encodeStringElement(0x0020, 0x000e, 'UI', se.meta.seriesInstanceUid),
            encodeStringElement(0x0020, 0x0011, 'IS', se.meta.seriesNumber || '1')
          ])
        };
        for (const img of se.images) {
          const imgNode: DirRecordNode = {
            type: 'IMAGE',
            children: [],
            offset: 0,
            nextSiblingOffset: 0,
            firstChildOffset: 0,
            bodyWithoutPointers: buildRecordBody('IMAGE', [
              encodeStringElement(0x0004, 0x1500, 'CS', img.fileIdParts.join('\\')),
              encodeStringElement(0x0004, 0x1510, 'UI', img.metadata.sopClassUid),
              encodeStringElement(0x0004, 0x1511, 'UI', img.metadata.sopInstanceUid),
              encodeStringElement(0x0004, 0x1512, 'UI', img.metadata.transferSyntaxUid),
              encodeStringElement(0x0020, 0x0013, 'IS', img.metadata.instanceNumber || '1')
            ])
          };
          seNode.children.push(imgNode);
        }
        stNode.children.push(seNode);
      }
      patNode.children.push(stNode);
    }
    rootNodes.push(patNode);
  }

  // Flatten in depth-first pre-order to compute exact file offsets
  const flatNodes: DirRecordNode[] = [];
  const walk = (nodes: DirRecordNode[]) => {
    for (const n of nodes) {
      flatNodes.push(n);
      walk(n.children);
    }
  };
  walk(rootNodes);

  // Build File Meta Information (Group 0002)
  const preamble = Buffer.alloc(132, 0);
  preamble.write('DICM', 128, 4, 'ascii');
  const dicomDirSopInstanceUid = `2.25.${BigInt('0x' + crypto.randomBytes(16).toString('hex')).toString()}`;
  const metaBody = Buffer.concat([
    encodeElement(0x0002, 0x0001, 'OB', Buffer.from([0x00, 0x01])),
    encodeStringElement(0x0002, 0x0002, 'UI', MEDIA_STORAGE_DIRECTORY_SOP_CLASS),
    encodeStringElement(0x0002, 0x0003, 'UI', dicomDirSopInstanceUid),
    encodeStringElement(0x0002, 0x0010, 'UI', EXPLICIT_VR_LITTLE_ENDIAN),
    encodeStringElement(0x0002, 0x0012, 'UI', VIARA_IMPLEMENTATION_CLASS_UID),
    encodeStringElement(0x0002, 0x0013, 'SH', VIARA_IMPLEMENTATION_VERSION)
  ]);
  const metaGroupLen = encodeUint32Element(0x0002, 0x0000, metaBody.length);
  const fileMeta = Buffer.concat([preamble, metaGroupLen, metaBody]);

  // Fixed-size Group 0004 prefix before Directory Record Sequence (0004,1220) items start
  const fileSetIdEl = encodeStringElement(0x0004, 0x1130, 'CS', cleanFileSetId);
  const firstRootElSize = 12; // (0004,1200) UL = 8 header + 4 value
  const lastRootElSize = 12;  // (0004,1202) UL = 8 header + 4 value
  const consistencyEl = encodeUint16Element(0x0004, 0x1212, 0x0000);
  const seqHeaderSize = 12;   // (0004,1220) SQ explicit long header

  const firstItemOffset = fileMeta.length + fileSetIdEl.length + firstRootElSize + lastRootElSize + consistencyEl.length + seqHeaderSize;

  // Pass 1: assign exact absolute byte offset to every record item
  let cursor = firstItemOffset;
  for (const node of flatNodes) {
    node.offset = cursor;
    cursor += serializeDirectoryItem(node).length;
  }

  // Pass 2: link sibling and child pointers
  const linkTree = (siblings: DirRecordNode[]) => {
    for (let i = 0; i < siblings.length; i++) {
      const node = siblings[i];
      node.nextSiblingOffset = i + 1 < siblings.length ? siblings[i + 1].offset : 0;
      node.firstChildOffset = node.children.length > 0 ? node.children[0].offset : 0;
      linkTree(node.children);
    }
  };
  linkTree(rootNodes);

  // Pass 3: serialize all items with exact pointers
  const serializedItems = Buffer.concat(flatNodes.map((n) => serializeDirectoryItem(n)));
  const firstRootOffset = rootNodes[0].offset;
  const lastRootOffset = rootNodes[rootNodes.length - 1].offset;

  const seqHeader = Buffer.alloc(12);
  seqHeader.writeUInt16LE(0x0004, 0);
  seqHeader.writeUInt16LE(0x1220, 2);
  seqHeader.write('SQ', 4, 2, 'ascii');
  seqHeader.writeUInt16LE(0, 6);
  seqHeader.writeUInt32LE(serializedItems.length >>> 0, 8);

  return Buffer.concat([
    fileMeta,
    fileSetIdEl,
    encodeUint32Element(0x0004, 0x1200, firstRootOffset),
    encodeUint32Element(0x0004, 0x1202, lastRootOffset),
    consistencyEl,
    seqHeader,
    serializedItems
  ]);
}

/**
 * Independently parses and validates a DICOMDIR file and every referenced DICOM Part 10 object on disk.
 */
export function validateDicomDirFile(mediaRootDir: string): DicomDirValidationResult {
  const dicomDirPath = path.join(mediaRootDir, 'DICOMDIR');
  const errors: string[] = [];
  const recordCounts = { PATIENT: 0, STUDY: 0, SERIES: 0, IMAGE: 0 };
  const referencedEntries: DicomDirValidationResult['referencedEntries'] = [];
  let mediaStorageSopClassUid = '';
  let fileSetId = '';
  let referencedFilesVerified = 0;

  if (!fs.existsSync(dicomDirPath)) {
    return {
      valid: false,
      dicomDirPath,
      mediaStorageSopClassUid,
      fileSetId,
      recordCounts,
      referencedFilesVerified,
      errors: ['DICOMDIR file missing at media root'],
      referencedEntries
    };
  }

  const raw = fs.readFileSync(dicomDirPath);
  if (raw.length < 132 || raw.toString('ascii', 128, 132) !== 'DICM') {
    errors.push('DICOMDIR missing valid DICM Part 10 preamble');
    return { valid: false, dicomDirPath, mediaStorageSopClassUid, fileSetId, recordCounts, referencedFilesVerified, errors, referencedEntries };
  }

  let offset = 132;
  let seqStart = -1;
  let seqEnd = -1;

  while (offset + 8 <= raw.length) {
    const group = raw.readUInt16LE(offset);
    const element = raw.readUInt16LE(offset + 2);
    const vr = raw.toString('ascii', offset + 4, offset + 6);
    let len = 0;
    let vStart = 0;
    if (EXPLICIT_LONG_VRS.has(vr)) {
      len = raw.readUInt32LE(offset + 8);
      vStart = offset + 12;
    } else {
      len = raw.readUInt16LE(offset + 6);
      vStart = offset + 8;
    }

    if (group === 0x0002 && element === 0x0002) {
      mediaStorageSopClassUid = cleanDicomStr(raw.subarray(vStart, vStart + len));
    } else if (group === 0x0004 && element === 0x1130) {
      fileSetId = cleanDicomStr(raw.subarray(vStart, vStart + len));
    } else if (group === 0x0004 && element === 0x1220) {
      seqStart = vStart;
      seqEnd = len === 0xffffffff ? raw.length : vStart + len;
      break;
    }
    offset = vStart + len;
  }

  if (mediaStorageSopClassUid !== MEDIA_STORAGE_DIRECTORY_SOP_CLASS) {
    errors.push(`Unexpected MediaStorageSOPClassUID: ${mediaStorageSopClassUid}`);
  }
  if (seqStart < 0 || seqEnd <= seqStart) {
    errors.push('Directory Record Sequence (0004,1220) not found in DICOMDIR');
    return { valid: false, dicomDirPath, mediaStorageSopClassUid, fileSetId, recordCounts, referencedFilesVerified, errors, referencedEntries };
  }

  // Parse each directory record item
  let itemCursor = seqStart;
  while (itemCursor + 8 <= seqEnd) {
    const ig = raw.readUInt16LE(itemCursor);
    const ie = raw.readUInt16LE(itemCursor + 2);
    if (ig === 0xfffe && ie === 0xe0dd) break;
    if (ig !== 0xfffe || ie !== 0xe000) {
      errors.push(`Unexpected item tag at offset ${itemCursor}: (${ig.toString(16)},${ie.toString(16)})`);
      break;
    }
    const itemLen = raw.readUInt32LE(itemCursor + 4);
    const itemEnd = itemCursor + 8 + itemLen;
    if (itemEnd > seqEnd) {
      errors.push(`Directory record item exceeds sequence boundary at offset ${itemCursor}`);
      break;
    }

    let c = itemCursor + 8;
    let recType = '';
    let refFileId = '';
    let refSopClass = '';
    let refSopUid = '';
    let refTs = '';

    while (c + 8 <= itemEnd) {
      const g = raw.readUInt16LE(c);
      const e = raw.readUInt16LE(c + 2);
      const vr = raw.toString('ascii', c + 4, c + 6);
      let l = 0;
      let vs = 0;
      if (EXPLICIT_LONG_VRS.has(vr)) {
        l = raw.readUInt32LE(c + 8);
        vs = c + 12;
      } else {
        l = raw.readUInt16LE(c + 6);
        vs = c + 8;
      }
      const val = cleanDicomStr(raw.subarray(vs, vs + l));
      if (g === 0x0004 && e === 0x1430) recType = val;
      if (g === 0x0004 && e === 0x1500) refFileId = val;
      if (g === 0x0004 && e === 0x1510) refSopClass = val;
      if (g === 0x0004 && e === 0x1511) refSopUid = val;
      if (g === 0x0004 && e === 0x1512) refTs = val;
      c = vs + l;
    }

    if (recType === 'PATIENT' || recType === 'STUDY' || recType === 'SERIES' || recType === 'IMAGE') {
      recordCounts[recType] += 1;
    }
    if (recType === 'IMAGE') {
      referencedEntries.push({
        fileId: refFileId,
        sopInstanceUid: refSopUid,
        sopClassUid: refSopClass,
        transferSyntaxUid: refTs
      });
      const parts = refFileId.split('\\').filter(Boolean);
      for (const p of parts) {
        if (!isValidDicomFileSetComponent(p)) {
          errors.push(`Invalid File-set ID component in DICOMDIR: ${refFileId}`);
        }
      }
      const diskPath = path.join(mediaRootDir, ...parts);
      if (!fs.existsSync(diskPath)) {
        errors.push(`Missing DICOM object referenced by DICOMDIR: ${refFileId}`);
      } else {
        try {
          const parsed = parseDicomPart10Metadata(fs.readFileSync(diskPath));
          if (parsed.sopInstanceUid !== refSopUid) {
            errors.push(`SOPInstanceUID mismatch for ${refFileId}: DICOMDIR=${refSopUid} vs File=${parsed.sopInstanceUid}`);
          } else {
            referencedFilesVerified += 1;
          }
        } catch (err) {
          errors.push(`Invalid DICOM Part 10 file ${refFileId}: ${(err as Error).message}`);
        }
      }
    }

    itemCursor = itemEnd;
  }

  if (recordCounts.PATIENT < 1 || recordCounts.STUDY < 1 || recordCounts.SERIES < 1 || recordCounts.IMAGE < 1) {
    errors.push(`Incomplete DICOMDIR hierarchy: ${JSON.stringify(recordCounts)}`);
  }

  return {
    valid: errors.length === 0,
    dicomDirPath,
    mediaStorageSopClassUid,
    fileSetId,
    recordCounts,
    referencedFilesVerified,
    errors,
    referencedEntries
  };
}
