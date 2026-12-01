import { describe, expect, it } from 'vitest';
import {
  isDicomDirFileName,
  parseDicomDir,
  resolveDicomDirFiles,
  type DicomDirSummary,
} from './dicomdir';

/** Build a minimal Explicit VR LE DICOMDIR buffer with PATIENT -> STUDY -> SERIES -> IMAGE records. */
function buildSyntheticDicomDir(entries: { patientId: string; studyUid: string; seriesUid: string; sopUid: string; fileId: string }[]): Uint8Array {
  const chunks: number[] = [];
  const pushBytes = (arr: number[] | Uint8Array) => {
    for (const b of arr) chunks.push(b);
  };
  const pushU16 = (v: number) => pushBytes([v & 0xff, (v >> 8) & 0xff]);
  const pushU32 = (v: number) => pushBytes([v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff]);
  const pushStr = (s: string) => {
    const bytes = new TextEncoder().encode(s);
    pushBytes(bytes);
    if (bytes.length % 2 === 1) chunks.push(0x20);
  };
  const explicitElem = (group: number, elem: number, vr: string, val: string) => {
    pushU16(group);
    pushU16(elem);
    pushBytes(new TextEncoder().encode(vr));
    const paddedLen = val.length % 2 === 0 ? val.length : val.length + 1;
    pushU16(paddedLen);
    pushStr(val);
  };
  const itemHeader = (len: number) => {
    pushU16(0xfffe);
    pushU16(0xe000);
    pushU32(len);
  };
  const itemDelim = () => {
    pushU16(0xfffe);
    pushU16(0xe00d);
    pushU32(0);
  };
  const seqDelim = () => {
    pushU16(0xfffe);
    pushU16(0xe0dd);
    pushU32(0);
  };

  // 128-byte preamble + DICM
  for (let i = 0; i < 128; i++) chunks.push(0);
  pushBytes([0x44, 0x49, 0x43, 0x4d]);
  // File Meta: (0002,0002) MediaStorageSOPClassUID + (0002,0010) Explicit VR LE
  explicitElem(0x0002, 0x0002, 'UI', '1.2.840.10008.1.3.10');
  explicitElem(0x0002, 0x0010, 'UI', '1.2.840.10008.1.2.1');

  // DirectoryRecordSequence (0004,1220) SQ undefined length
  pushU16(0x0004);
  pushU16(0x1220);
  pushBytes(new TextEncoder().encode('SQ'));
  pushU16(0);
  pushU32(0xffffffff);

  for (const e of entries) {
    // PATIENT
    itemHeader(0xffffffff);
    explicitElem(0x0004, 0x1430, 'CS', 'PATIENT');
    explicitElem(0x0010, 0x0020, 'LO', e.patientId);
    itemDelim();
    // STUDY
    itemHeader(0xffffffff);
    explicitElem(0x0004, 0x1430, 'CS', 'STUDY');
    explicitElem(0x0020, 0x000d, 'UI', e.studyUid);
    itemDelim();
    // SERIES
    itemHeader(0xffffffff);
    explicitElem(0x0004, 0x1430, 'CS', 'SERIES');
    explicitElem(0x0020, 0x000e, 'UI', e.seriesUid);
    explicitElem(0x0008, 0x0060, 'CS', 'CT');
    itemDelim();
    // IMAGE
    itemHeader(0xffffffff);
    explicitElem(0x0004, 0x1430, 'CS', 'IMAGE');
    explicitElem(0x0004, 0x1500, 'CS', e.fileId);
    explicitElem(0x0004, 0x1511, 'UI', e.sopUid);
    itemDelim();
  }
  seqDelim();
  return new Uint8Array(chunks);
}

describe('dicomdir.ts — DICOMDIR parsing and file matching', () => {
  it('recognizes DICOMDIR filenames case-insensitively', () => {
    expect(isDicomDirFileName('DICOMDIR')).toBe(true);
    expect(isDicomDirFileName('folder/dicomdir')).toBe(true);
    expect(isDicomDirFileName('IM-0001.dcm')).toBe(false);
  });

  it('parses DirectoryRecordSequence hierarchy and resolves matching files', () => {
    const bytes = buildSyntheticDicomDir([
      {
        patientId: 'PAT-001',
        studyUid: '1.2.3.100',
        seriesUid: '1.2.3.101',
        sopUid: '1.2.3.102',
        fileId: 'DICOM\\IM0001',
      },
      {
        patientId: 'PAT-001',
        studyUid: '1.2.3.100',
        seriesUid: '1.2.3.101',
        sopUid: '1.2.3.103',
        fileId: 'DICOM\\IM0002',
      },
    ]);
    const summary: DicomDirSummary = parseDicomDir(bytes);
    expect(summary.patientCount).toBe(1);
    expect(summary.studyCount).toBe(1);
    expect(summary.seriesCount).toBe(1);
    expect(summary.images).toHaveLength(2);
    expect(summary.images[0]!.referencedFileId).toBe('DICOM/IM0001');
    expect(summary.images[0]!.modality).toBe('CT');

    const f1 = new File([new Uint8Array(10)], 'IM0001');
    Object.defineProperty(f1, 'webkitRelativePath', { value: 'StudyRoot/DICOM/IM0001' });
    const dirFile = new File([bytes.slice().buffer], 'DICOMDIR');

    const resolution = resolveDicomDirFiles(summary, [dirFile, f1]);
    expect(resolution.matchedFiles).toEqual([f1]);
    expect(resolution.missingFileIds).toEqual(['DICOM/IM0002']);
  });
});
