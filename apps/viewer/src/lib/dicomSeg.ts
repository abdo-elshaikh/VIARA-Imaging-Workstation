/**
 * dicomSeg.ts — Pure standard DICOM Segmentation IOD binary encoder (SOP Class
 * 1.2.840.10008.5.1.4.1.1.66.4, Explicit VR Little Endian Part-10).
 *
 * Encodes multi-segment 3D binary masks (`BINARY`, BitsAllocated=1, BitsStored=1,
 * HighBit=0) with valid DICOM preamble (`DICM`), File Meta Information (0002,*),
 * Patient / Study / FrameOfReference / Series (`SEG`), SegmentSequence (0062,0002),
 * SharedFunctionalGroupsSequence (5200,9229), PerFrameFunctionalGroupsSequence
 * (5200,9230), and packed PixelData (7FE0,0010).
 *
 * Pure module: no DOM, no I/O, no Cornerstone runtime dependency.
 */

import type { Volume } from './volume';
import type { SegmentMask } from './segmentation';

export const DICOM_SEG_SOP_CLASS_UID = '1.2.840.10008.5.1.4.1.1.66.4';
export const EXPLICIT_VR_LITTLE_ENDIAN_UID = '1.2.840.10008.1.2.1';

export interface DicomSegSegmentInput {
  segmentNumber: number;
  label: string;
  mask: SegmentMask;
  categoryCodeValue?: string;
  categoryCodingScheme?: string;
  categoryMeaning?: string;
  rgbColor?: [number, number, number];
}

export interface DicomSegMetadata {
  patientName?: string;
  patientID?: string;
  patientBirthDate?: string;
  patientSex?: string;
  studyInstanceUID: string;
  studyDate?: string;
  studyTime?: string;
  accessionNumber?: string;
  studyID?: string;
  manufacturer?: string;
  referringPhysicianName?: string;
  seriesInstanceUID?: string;
  sopInstanceUID?: string;
  frameOfReferenceUID?: string;
  seriesDescription?: string;
  contentLabel?: string;
  contentCreationDate?: string;
  contentCreationTime?: string;
  contentCreatorName?: string;
  referencedSeriesUID?: string;
  sourceSopInstanceUIDs?: string[];
  sourceSopClassUID?: string;
}

function sanitizeCsLabel(raw: string | undefined, fallback: string): string {
  const cleaned = (raw ?? fallback)
    .toUpperCase()
    .replace(/[^A-Z0-9 _]/g, '_')
    .trim()
    .slice(0, 16);
  return cleaned.length > 0 ? cleaned : fallback;
}

function uid(suffix: number): string {
  return `2.25.${Date.now()}${Math.floor(Math.random() * 1e6)}.${suffix}`;
}

class ByteWriter {
  private chunks: Uint8Array[] = [];
  private totalLength = 0;
  private prevTag = -1;

  pushBytes(bytes: Uint8Array): void {
    this.chunks.push(bytes);
    this.totalLength += bytes.length;
  }

  pushAscii(text: string, padChar = ' '): Uint8Array {
    const encoder = new TextEncoder();
    const raw = encoder.encode(text);
    if (raw.length % 2 === 1) {
      const padded = new Uint8Array(raw.length + 1);
      padded.set(raw);
      padded[raw.length] = padChar.charCodeAt(0);
      return padded;
    }
    return raw;
  }

  pushTag(group: number, element: number): void {
    if (group !== 0xfffe) {
      const tagInt = ((group & 0xffff) << 16) | (element & 0xffff);
      // Allow unsigned comparison because groups >= 0x8000 would flip signed 32-bit sign bit
      const tagUnsigned = tagInt >>> 0;
      const prevUnsigned = this.prevTag >>> 0;
      if (this.prevTag !== -1 && tagUnsigned <= prevUnsigned) {
        const pg = ((this.prevTag >>> 16) & 0xffff).toString(16).padStart(4, '0');
        const pe = (this.prevTag & 0xffff).toString(16).padStart(4, '0');
        const cg = group.toString(16).padStart(4, '0');
        const ce = element.toString(16).padStart(4, '0');
        throw new Error(`DICOM PS3.5 tag order violation: (${cg},${ce}) after (${pg},${pe})`);
      }
      this.prevTag = tagInt;
    }
    const b = new Uint8Array(4);
    const v = new DataView(b.buffer);
    v.setUint16(0, group, true);
    v.setUint16(2, element, true);
    this.pushBytes(b);
  }

  pushElementString(group: number, element: number, vr: string, val: string): void {
    this.pushTag(group, element);
    const payload = this.pushAscii(val, vr === 'UI' ? '\0' : ' ');
    const isLong = vr === 'OB' || vr === 'OW' || vr === 'OF' || vr === 'SQ' || vr === 'UC' || vr === 'UR' || vr === 'UT' || vr === 'UN';
    if (isLong) {
      const hdr = new Uint8Array(8);
      hdr[0] = vr.charCodeAt(0);
      hdr[1] = vr.charCodeAt(1);
      new DataView(hdr.buffer).setUint32(4, payload.length, true);
      this.pushBytes(hdr);
    } else {
      const hdr = new Uint8Array(4);
      hdr[0] = vr.charCodeAt(0);
      hdr[1] = vr.charCodeAt(1);
      new DataView(hdr.buffer).setUint16(2, payload.length, true);
      this.pushBytes(hdr);
    }
    this.pushBytes(payload);
  }

  pushElementU16(group: number, element: number, vr: 'US' | 'SS', vals: number[]): void {
    this.pushTag(group, element);
    const hdr = new Uint8Array(4);
    hdr[0] = vr.charCodeAt(0);
    hdr[1] = vr.charCodeAt(1);
    new DataView(hdr.buffer).setUint16(2, vals.length * 2, true);
    this.pushBytes(hdr);
    const buf = new Uint8Array(vals.length * 2);
    const view = new DataView(buf.buffer);
    vals.forEach((x, idx) => {
      if (vr === 'US') view.setUint16(idx * 2, x, true);
      else view.setInt16(idx * 2, x, true);
    });
    this.pushBytes(buf);
  }

  pushElementU32(group: number, element: number, vr: 'UL' | 'SL', vals: number[]): void {
    this.pushTag(group, element);
    const hdr = new Uint8Array(4);
    hdr[0] = vr.charCodeAt(0);
    hdr[1] = vr.charCodeAt(1);
    new DataView(hdr.buffer).setUint16(2, vals.length * 4, true);
    this.pushBytes(hdr);
    const buf = new Uint8Array(vals.length * 4);
    const view = new DataView(buf.buffer);
    vals.forEach((x, idx) => {
      if (vr === 'UL') view.setUint32(idx * 4, x, true);
      else view.setInt32(idx * 4, x, true);
    });
    this.pushBytes(buf);
  }

  pushSequence(group: number, element: number, itemBuilders: ((w: ByteWriter) => void)[]): void {
    const seqContent = new ByteWriter();
    for (const build of itemBuilders) {
      const itemBody = new ByteWriter();
      build(itemBody);
      const itemBytes = itemBody.toUint8Array();
      seqContent.pushTag(0xfffe, 0xe000);
      const lenBuf = new Uint8Array(4);
      new DataView(lenBuf.buffer).setUint32(0, itemBytes.length, true);
      seqContent.pushBytes(lenBuf);
      seqContent.pushBytes(itemBytes);
    }
    const seqBytes = seqContent.toUint8Array();
    this.pushTag(group, element);
    const hdr = new Uint8Array(8);
    hdr[0] = 'S'.charCodeAt(0);
    hdr[1] = 'Q'.charCodeAt(0);
    new DataView(hdr.buffer).setUint32(4, seqBytes.length, true);
    this.pushBytes(hdr);
    this.pushBytes(seqBytes);
  }

  pushPixelDataOB(bytes: Uint8Array): void {
    const evenBytes =
      bytes.length % 2 === 1
        ? (() => {
            const p = new Uint8Array(bytes.length + 1);
            p.set(bytes);
            return p;
          })()
        : bytes;
    this.pushTag(0x7fe0, 0x0010);
    const hdr = new Uint8Array(8);
    hdr[0] = 'O'.charCodeAt(0);
    hdr[1] = 'B'.charCodeAt(0);
    new DataView(hdr.buffer).setUint32(4, evenBytes.length, true);
    this.pushBytes(hdr);
    this.pushBytes(evenBytes);
  }

  toUint8Array(): Uint8Array {
    const out = new Uint8Array(this.totalLength);
    let offset = 0;
    for (const c of this.chunks) {
      out.set(c, offset);
      offset += c.length;
    }
    return out;
  }
}

/**
 * Pack one 2D binary slice (length `rows * columns`) LSB-first per byte
 * matching DICOM PS3.3 Section 8.2 binary overlay / Segmentation IOD packing.
 */
function packBinaryFrame(sliceMask: Uint8Array, bitOffsetRef: { bit: number }, out: Uint8Array): void {
  for (let i = 0; i < sliceMask.length; i++) {
    const bitIdx = bitOffsetRef.bit;
    if (sliceMask[i] === 1) {
      out[bitIdx >> 3] |= 1 << (bitIdx & 7);
    }
    bitOffsetRef.bit++;
  }
}

/**
 * Build a Part-10 DICOM Segmentation IOD (`1.2.840.10008.5.1.4.1.1.66.4`) binary file.
 */
export function buildDicomSegBytes(
  volume: Volume,
  segments: DicomSegSegmentInput[],
  meta: DicomSegMetadata,
): Uint8Array {
  if (segments.length === 0) {
    throw new Error('buildDicomSegBytes: at least one segment is required.');
  }
  const { rows, columns, slices } = volume;
  const expectedMaskLen = rows * columns * slices;
  for (const seg of segments) {
    if (seg.mask.length !== expectedMaskLen) {
      throw new RangeError(
        `buildDicomSegBytes: segment "${seg.label}" mask length ${seg.mask.length} !== ${expectedMaskLen}`,
      );
    }
  }

  const sopInstanceUID = meta.sopInstanceUID ?? uid(1);
  const seriesInstanceUID = meta.seriesInstanceUID ?? uid(2);
  const frameOfRefUID = meta.frameOfReferenceUID ?? uid(3);

  // Determine non-empty per-segment frames so PixelData only encodes active frames
  const frames: { segIdx: number; segmentNumber: number; slice: number; sliceMask: Uint8Array }[] = [];
  for (let si = 0; si < segments.length; si++) {
    const seg = segments[si]!;
    for (let s = 0; s < slices; s++) {
      const start = s * rows * columns;
      const sliceMask = seg.mask.subarray(start, start + rows * columns);
      let hasForeground = false;
      for (let i = 0; i < sliceMask.length; i++) {
        if (sliceMask[i] === 1) {
          hasForeground = true;
          break;
        }
      }
      if (hasForeground) {
        frames.push({ segIdx: si, segmentNumber: seg.segmentNumber, slice: s, sliceMask });
      }
    }
  }
  if (frames.length === 0) {
    // Emit at least frame 0 for the first segment if all masks are empty
    frames.push({
      segIdx: 0,
      segmentNumber: segments[0]!.segmentNumber,
      slice: 0,
      sliceMask: segments[0]!.mask.subarray(0, rows * columns),
    });
  }

  const totalBits = frames.length * rows * columns;
  const packedBytes = new Uint8Array(Math.ceil(totalBits / 8));
  const bitOffsetRef = { bit: 0 };
  for (const f of frames) {
    packBinaryFrame(f.sliceMask, bitOffsetRef, packedBytes);
  }

  // Group 0002 File Meta Information
  const metaBody = new ByteWriter();
  metaBody.pushTag(0x0002, 0x0001);
  metaBody.pushBytes(new Uint8Array([0x4f, 0x42, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00, 0x00, 0x01])); // OB len 2: 0x00 0x01
  metaBody.pushElementString(0x0002, 0x0002, 'UI', DICOM_SEG_SOP_CLASS_UID);
  metaBody.pushElementString(0x0002, 0x0003, 'UI', sopInstanceUID);
  metaBody.pushElementString(0x0002, 0x0010, 'UI', EXPLICIT_VR_LITTLE_ENDIAN_UID);
  metaBody.pushElementString(0x0002, 0x0012, 'UI', '1.2.826.0.1.3680043.10.543');
  metaBody.pushElementString(0x0002, 0x0013, 'SH', 'VIARA_SEG_0_1');
  const metaBytes = metaBody.toUint8Array();

  const fileWriter = new ByteWriter();
  fileWriter.pushBytes(new Uint8Array(128));
  fileWriter.pushBytes(new TextEncoder().encode('DICM'));
  fileWriter.pushElementU32(0x0002, 0x0000, 'UL', [metaBytes.length]);
  fileWriter.pushBytes(metaBytes);

  // Main dataset (tags strictly ascending per DICOM PS3.5 Section 7.1)
  fileWriter.pushElementString(0x0008, 0x0005, 'CS', 'ISO_IR 192');
  fileWriter.pushElementString(0x0008, 0x0016, 'UI', DICOM_SEG_SOP_CLASS_UID);
  fileWriter.pushElementString(0x0008, 0x0018, 'UI', sopInstanceUID);
  fileWriter.pushElementString(0x0008, 0x0020, 'DA', meta.studyDate ?? '');
  fileWriter.pushElementString(0x0008, 0x0030, 'TM', meta.studyTime ?? '');
  fileWriter.pushElementString(0x0008, 0x0050, 'SH', meta.accessionNumber ?? '');
  fileWriter.pushElementString(0x0008, 0x0060, 'CS', 'SEG');
  fileWriter.pushElementString(0x0008, 0x0070, 'LO', meta.manufacturer ?? 'VIARA Imaging Workstation');
  fileWriter.pushElementString(0x0008, 0x0090, 'PN', meta.referringPhysicianName ?? '');
  fileWriter.pushElementString(0x0008, 0x103e, 'LO', meta.seriesDescription ?? 'VIARA Segmentation');

  if (meta.referencedSeriesUID && meta.sourceSopInstanceUIDs && meta.sourceSopInstanceUIDs.length > 0) {
    fileWriter.pushSequence(0x0008, 0x1115, [
      (w) => {
        w.pushSequence(
          0x0008,
          0x114a,
          meta.sourceSopInstanceUIDs!.map((sopUid) => (instW) => {
            instW.pushElementString(0x0008, 0x1150, 'UI', meta.sourceSopClassUID ?? '1.2.840.10008.5.1.4.1.1.2');
            instW.pushElementString(0x0008, 0x1155, 'UI', sopUid);
          }),
        );
        w.pushElementString(0x0020, 0x000e, 'UI', meta.referencedSeriesUID!);
      },
    ]);
  }

  fileWriter.pushElementString(0x0010, 0x0010, 'PN', meta.patientName ?? 'ANONYMOUS');
  fileWriter.pushElementString(0x0010, 0x0020, 'LO', meta.patientID ?? 'UNKNOWN');
  fileWriter.pushElementString(0x0010, 0x0030, 'DA', meta.patientBirthDate ?? '');
  fileWriter.pushElementString(0x0010, 0x0040, 'CS', meta.patientSex ?? '');

  fileWriter.pushElementString(0x0020, 0x000d, 'UI', meta.studyInstanceUID);
  fileWriter.pushElementString(0x0020, 0x000e, 'UI', seriesInstanceUID);
  fileWriter.pushElementString(0x0020, 0x0010, 'SH', meta.studyID ?? '1');
  fileWriter.pushElementString(0x0020, 0x0011, 'IS', '900');
  fileWriter.pushElementString(0x0020, 0x0013, 'IS', '1');
  fileWriter.pushElementString(0x0020, 0x0052, 'UI', frameOfRefUID);
  fileWriter.pushElementString(0x0020, 0x1040, 'LO', '');

  fileWriter.pushElementU16(0x0028, 0x0002, 'US', [1]);
  fileWriter.pushElementString(0x0028, 0x0004, 'CS', 'MONOCHROME2');
  fileWriter.pushElementString(0x0028, 0x0008, 'IS', String(frames.length));
  fileWriter.pushElementU16(0x0028, 0x0010, 'US', [rows]);
  fileWriter.pushElementU16(0x0028, 0x0011, 'US', [columns]);
  fileWriter.pushElementU16(0x0028, 0x0100, 'US', [1]);
  fileWriter.pushElementU16(0x0028, 0x0101, 'US', [1]);
  fileWriter.pushElementU16(0x0028, 0x0102, 'US', [0]);
  fileWriter.pushElementU16(0x0028, 0x0103, 'US', [0]);
  fileWriter.pushElementString(0x0028, 0x0301, 'CS', 'NO');
  fileWriter.pushElementString(0x0028, 0x2110, 'CS', '00');

  fileWriter.pushElementString(0x0062, 0x0001, 'CS', 'BINARY');
  fileWriter.pushSequence(
    0x0062,
    0x0002,
    segments.map((seg) => (sw) => {
      sw.pushSequence(0x0062, 0x0003, [
        (cw) => {
          cw.pushElementString(0x0008, 0x0100, 'SH', seg.categoryCodeValue ?? 'T-D0050');
          cw.pushElementString(0x0008, 0x0102, 'SH', seg.categoryCodingScheme ?? 'SRT');
          cw.pushElementString(0x0008, 0x0104, 'LO', seg.categoryMeaning ?? 'Tissue');
        },
      ]);
      sw.pushElementU16(0x0062, 0x0004, 'US', [seg.segmentNumber]);
      sw.pushElementString(0x0062, 0x0005, 'LO', seg.label.slice(0, 64));
      sw.pushElementString(0x0062, 0x0008, 'CS', 'SEMIAUTOMATIC');
      sw.pushElementString(0x0062, 0x0009, 'LO', 'VIARA_SEG');
      sw.pushElementU16(0x0062, 0x000d, 'US', [45000, 32768, 32768]);
      sw.pushSequence(0x0062, 0x000f, [
        (tw) => {
          tw.pushElementString(0x0008, 0x0100, 'SH', seg.categoryCodeValue ?? 'T-D0050');
          tw.pushElementString(0x0008, 0x0102, 'SH', seg.categoryCodingScheme ?? 'SRT');
          tw.pushElementString(0x0008, 0x0104, 'LO', seg.label.slice(0, 64));
        },
      ]);
    }),
  );

  fileWriter.pushElementString(0x0070, 0x0080, 'CS', sanitizeCsLabel(meta.contentLabel, 'VIARA_SEG'));
  fileWriter.pushElementString(0x0070, 0x0081, 'LO', 'VIARA Segmentation Export');
  fileWriter.pushElementString(0x0070, 0x0082, 'DA', meta.contentCreationDate ?? '20261201');
  fileWriter.pushElementString(0x0070, 0x0083, 'TM', meta.contentCreationTime ?? '000000');
  fileWriter.pushElementString(0x0070, 0x0084, 'PN', meta.contentCreatorName ?? 'VIARA^Workstation');

  // Shared Functional Groups (5200,9229)
  const iop = [
    volume.rowDirection[0].toFixed(6),
    volume.rowDirection[1].toFixed(6),
    volume.rowDirection[2].toFixed(6),
    volume.colDirection[0].toFixed(6),
    volume.colDirection[1].toFixed(6),
    volume.colDirection[2].toFixed(6),
  ].join('\\');
  const pxSpacing = `${volume.rowSpacing.toFixed(6)}\\${volume.colSpacing.toFixed(6)}`;

  fileWriter.pushSequence(0x5200, 0x9229, [
    (sh) => {
      sh.pushSequence(0x0020, 0x9116, [
        (ow) => ow.pushElementString(0x0020, 0x0037, 'DS', iop),
      ]);
      sh.pushSequence(0x0028, 0x9110, [
        (pm) => {
          pm.pushElementString(0x0018, 0x0050, 'DS', volume.sliceSpacing.toFixed(6));
          pm.pushElementString(0x0018, 0x0088, 'DS', volume.sliceSpacing.toFixed(6));
          pm.pushElementString(0x0028, 0x0030, 'DS', pxSpacing);
        },
      ]);
    },
  ]);

  // Per-Frame Functional Groups (5200,9230)
  fileWriter.pushSequence(
    0x5200,
    0x9230,
    frames.map((f) => (pf) => {
      const sourceSop = meta.sourceSopInstanceUIDs?.[f.slice];
      if (sourceSop) {
        pf.pushSequence(0x0008, 0x9124, [
          (dw) => {
            dw.pushSequence(0x0008, 0x2112, [
              (sw) => {
                sw.pushElementString(0x0008, 0x1150, 'UI', meta.sourceSopClassUID ?? '1.2.840.10008.5.1.4.1.1.2');
                sw.pushElementString(0x0008, 0x1155, 'UI', sourceSop);
              },
            ]);
          },
        ]);
      }
      const ipp: [number, number, number] = [
        volume.origin[0] + f.slice * volume.sliceSpacing * volume.sliceNormal[0],
        volume.origin[1] + f.slice * volume.sliceSpacing * volume.sliceNormal[1],
        volume.origin[2] + f.slice * volume.sliceSpacing * volume.sliceNormal[2],
      ];
      pf.pushSequence(0x0020, 0x9113, [
        (pw) =>
          pw.pushElementString(
            0x0020,
            0x0032,
            'DS',
            `${ipp[0].toFixed(6)}\\${ipp[1].toFixed(6)}\\${ipp[2].toFixed(6)}`,
          ),
      ]);
      pf.pushSequence(0x0062, 0x000a, [
        (idw) => idw.pushElementU16(0x0062, 0x000b, 'US', [f.segmentNumber]),
      ]);
    }),
  );

  fileWriter.pushPixelDataOB(packedBytes);
  return fileWriter.toUint8Array();
}
