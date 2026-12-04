// @vitest-environment jsdom
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { act } from 'react-dom/test-utils';
import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import App from '../App';
import { canRestoreAnnotations } from './annotationScope';
import { canRestoreStudyPersistence, groupStateForPersistence } from './appPersistence';
import type { ParsedDicom, Study } from './dicom';
import { qualifiedPatientKey } from './patientIdentity';
import {
  emptyStudyData,
  encodeMaskRLE,
  importFromJson,
  type KeyImage,
  type PersistedMeasurement,
  type PersistedRegistration,
  type PersistedSegment,
  type StudyPersistenceData,
} from './persistence';

(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function installBlobArrayBufferPolyfill(): () => void {
  const blobProto = Blob.prototype as unknown as Record<string, unknown>;
  const orig = blobProto.arrayBuffer;
  blobProto.arrayBuffer = function (this: Blob) {
    return new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(this);
    });
  };
  return () => {
    if (orig === undefined) delete blobProto.arrayBuffer;
    else blobProto.arrayBuffer = orig;
  };
}

function buildDicomBytes({
  studyUID,
  seriesUID,
  sopUID,
  patientID,
  issuer,
  patientName = 'Audit^Patient',
}: {
  studyUID: string;
  seriesUID: string;
  sopUID: string;
  patientID?: string;
  issuer?: string;
  patientName?: string;
}): Uint8Array {
  const els: { tag: number; vr: string; data: Uint8Array }[] = [];
  const enc = new TextEncoder();
  const strEl = (group: number, elem: number, vr: string, s: string) => {
    let raw = enc.encode(s);
    if (raw.length % 2 === 1) {
      const pad = new Uint8Array(raw.length + 1);
      pad.set(raw);
      pad[raw.length] = vr === 'UI' ? 0 : 0x20;
      raw = pad;
    }
    els.push({ tag: (group << 16) | elem, vr, data: raw });
  };
  const u16El = (group: number, elem: number, val: number) => {
    const b = new Uint8Array(2);
    new DataView(b.buffer).setUint16(0, val, true);
    els.push({ tag: (group << 16) | elem, vr: 'US', data: b });
  };

  strEl(0x0008, 0x0016, 'UI', '1.2.840.10008.5.1.4.1.1.2');
  strEl(0x0008, 0x0018, 'UI', sopUID);
  strEl(0x0008, 0x0060, 'CS', 'CT');
  strEl(0x0010, 0x0010, 'PN', patientName);
  if (patientID !== undefined) strEl(0x0010, 0x0020, 'LO', patientID);
  if (issuer !== undefined) strEl(0x0010, 0x0021, 'LO', issuer);
  strEl(0x0020, 0x000d, 'UI', studyUID);
  strEl(0x0020, 0x000e, 'UI', seriesUID);
  strEl(0x0020, 0x0032, 'DS', '0\\0\\0');
  strEl(0x0020, 0x0037, 'DS', '1\\0\\0\\0\\1\\0');
  u16El(0x0028, 0x0002, 1);
  strEl(0x0028, 0x0004, 'CS', 'MONOCHROME2');
  u16El(0x0028, 0x0010, 8);
  u16El(0x0028, 0x0011, 8);
  strEl(0x0028, 0x0030, 'DS', '1\\1');
  u16El(0x0028, 0x0100, 16);
  u16El(0x0028, 0x0101, 16);
  u16El(0x0028, 0x0102, 15);
  u16El(0x0028, 0x0103, 0);
  els.push({ tag: 0x7fe00010, vr: 'OW', data: new Uint8Array(8 * 8 * 2) });

  els.sort((a, b) => a.tag - b.tag);

  // Meta header (group 0002 Explicit VR LE)
  const metaEls: { tag: number; vr: string; data: Uint8Array }[] = [];
  const pushMetaStr = (elem: number, vr: string, s: string) => {
    let raw = enc.encode(s);
    if (raw.length % 2 === 1) {
      const pad = new Uint8Array(raw.length + 1);
      pad.set(raw);
      pad[raw.length] = 0;
      raw = pad;
    }
    metaEls.push({ tag: (0x0002 << 16) | elem, vr, data: raw });
  };
  pushMetaStr(0x0002, 'UI', '1.2.840.10008.5.1.4.1.1.2');
  pushMetaStr(0x0003, 'UI', sopUID);
  pushMetaStr(0x0010, 'UI', '1.2.840.10008.1.2.1');
  pushMetaStr(0x0012, 'UI', '1.2.826.0.1.3680043.8.498.1');

  const encodeExplicit = (list: typeof els): Uint8Array => {
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (const e of list) {
      const longVr = e.vr === 'OW' || e.vr === 'OB' || e.vr === 'SQ' || e.vr === 'UN';
      const hdrLen = longVr ? 12 : 8;
      const buf = new Uint8Array(hdrLen + e.data.length);
      const dv = new DataView(buf.buffer);
      dv.setUint16(0, (e.tag >>> 16) & 0xffff, true);
      dv.setUint16(2, e.tag & 0xffff, true);
      buf[4] = e.vr.charCodeAt(0);
      buf[5] = e.vr.charCodeAt(1);
      if (longVr) {
        dv.setUint16(6, 0, true);
        dv.setUint32(8, e.data.length, true);
      } else {
        dv.setUint16(6, e.data.length, true);
      }
      buf.set(e.data, hdrLen);
      chunks.push(buf);
      total += buf.length;
    }
    const out = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) {
      out.set(c, off);
      off += c.length;
    }
    return out;
  };

  const metaBody = encodeExplicit(metaEls);
  const groupLen = new Uint8Array(12);
  const gdv = new DataView(groupLen.buffer);
  gdv.setUint16(0, 0x0002, true);
  gdv.setUint16(2, 0x0000, true);
  groupLen[4] = 'U'.charCodeAt(0);
  groupLen[5] = 'L'.charCodeAt(0);
  gdv.setUint16(6, 4, true);
  gdv.setUint32(8, metaBody.length, true);

  const body = encodeExplicit(els);
  const out = new Uint8Array(132 + groupLen.length + metaBody.length + body.length);
  out.set(enc.encode('DICM'), 128);
  let pos = 132;
  out.set(groupLen, pos);
  pos += groupLen.length;
  out.set(metaBody, pos);
  pos += metaBody.length;
  out.set(body, pos);
  return out;
}

function makeStudy({
  studyUID = '1.2.826.0.1.3680043.8.498.1000',
  seriesUID = '1.2.826.0.1.3680043.8.498.1000.1',
  sopUID = '1.2.826.0.1.3680043.8.498.1000.1.1',
  patientID = 'PAT-001',
  issuer = 'HOSP-A',
  universalID = 'urn:oid:1.2.3.4',
  universalIDType = 'URI',
  noImages = false,
}: {
  studyUID?: string;
  seriesUID?: string;
  sopUID?: string;
  patientID?: string;
  issuer?: string;
  universalID?: string;
  universalIDType?: string;
  noImages?: boolean;
} = {}): Study {
  const patientAuthority =
    issuer || universalID
      ? {
          ...(issuer ? { issuer } : {}),
          ...(universalID ? { universalID, universalIDType } : {}),
        }
      : undefined;
  const img: ParsedDicom = {
    file: new File([new Uint8Array(4)], 'im1.dcm'),
    imageId: 'dicomfile:0',
    patientID,
    issuerOfPatientID: issuer,
    patientAuthority,
    studyInstanceUID: studyUID,
    seriesInstanceUID: seriesUID,
    sopInstanceUID: sopUID,
    geometry: null,
    parseWarnings: [],
  };
  return {
    studyInstanceUID: studyUID,
    patientName: 'Test^Patient',
    patientID,
    issuerOfPatientID: issuer,
    patientAuthority,
    studyDate: '20260101',
    modalities: ['CT'],
    series: noImages
      ? []
      : [
          {
            seriesInstanceUID: seriesUID,
            seriesDescription: 'Axial',
            modality: 'CT',
            images: [img],
          },
        ],
  };
}

function makeMeasurement(
  studyUID: string,
  seriesUID: string,
  sopUID: string,
  id = 'meas-1',
): PersistedMeasurement {
  return {
    id,
    kind: 'distance',
    imageId: 'dicomfile:0',
    studyInstanceUID: studyUID,
    seriesInstanceUID: seriesUID,
    sopInstanceUID: sopUID,
    frameNumber: 0,
    calibrated: true,
    p1: { row: 0, col: 0 },
    p2: { row: 0, col: 10 },
    valueMm: 10,
    valuePx: 10,
    unit: 'mm',
    savedAt: '2026-12-04T00:00:00.000Z',
  };
}

function makeKeyImage(
  studyUID: string,
  seriesUID: string,
  sopUID: string,
  id = 'key-1',
): KeyImage {
  return {
    id,
    studyInstanceUID: studyUID,
    seriesInstanceUID: seriesUID,
    sopInstanceUID: sopUID,
    frameNumber: 0,
    createdAt: '2026-12-04T00:00:00.000Z',
  };
}

function makeSegment(
  studyUID: string,
  seriesUID: string,
  id = 'seg-1',
): PersistedSegment {
  return {
    id,
    studyInstanceUID: studyUID,
    seriesInstanceUID: seriesUID,
    name: 'Lesion',
    color: '#22c55e',
    visible: true,
    opacity: 0.5,
    method: 'threshold',
    lower: 50,
    upper: 200,
    rows: 4,
    columns: 4,
    slices: 2,
    maskEncoding: 'rle',
    mask: encodeMaskRLE(new Uint8Array(32)),
    stats: { voxelCount: 0, volumeMm3: 0, min: null, max: null, mean: null, stddev: null },
    createdAt: '2026-12-04T00:00:00.000Z',
  };
}

function makeRegistration(
  studyUID: string,
  sourceSeriesUID: string,
  targetStudyUID: string,
  targetSeriesUID: string,
  id = 'reg-1',
): PersistedRegistration {
  return {
    id,
    studyInstanceUID: studyUID,
    sourceStudyUID: studyUID,
    sourceSeriesUID,
    targetStudyUID,
    targetSeriesUID,
    sourceFrameOfReferenceUID: '1.2.3.99',
    targetFrameOfReferenceUID: '1.2.3.99',
    frameOfReferenceMatched: true,
    landmarks: [],
    transform: null,
    error: null,
    createdAt: '2026-12-04T00:00:00.000Z',
    updatedAt: '2026-12-04T00:00:00.000Z',
  };
}

describe('F-001 — fail-closed persistence restoration safety', () => {
  it('negative 1: refuses persistence record missing patientIdentityKey', () => {
    const study = makeStudy();
    const saved = emptyStudyData(study.studyInstanceUID);
    saved.measurements = [makeMeasurement(study.studyInstanceUID, study.series[0]!.seriesInstanceUID, study.series[0]!.images[0]!.sopInstanceUID!)];
    expect(saved.patientIdentityKey).toBeUndefined();
    expect(canRestoreStudyPersistence(study, saved)).toBe(false);
    expect(canRestoreAnnotations(saved, [study])).toBe(false);
  });

  it('negative 2: refuses restoration when current study has no first image / missing study identity', () => {
    const emptyStudy = makeStudy({ noImages: true });
    const fullStudy = makeStudy();
    const saved = emptyStudyData(fullStudy.studyInstanceUID);
    saved.patientIdentityKey = qualifiedPatientKey(fullStudy)!;
    expect(canRestoreStudyPersistence(emptyStudy, saved)).toBe(false);

    const issuerlessStudy = makeStudy({ issuer: '', universalID: '', universalIDType: '' });
    expect(canRestoreStudyPersistence(issuerlessStudy, saved)).toBe(false);
  });

  it('negative 3 & 4: refuses same PatientID with different issuer or conflicting assigning authority', () => {
    const studyA = makeStudy({ issuer: 'HOSP-A', universalID: '1.2.840.1', universalIDType: 'ISO' });
    const studyB = makeStudy({ issuer: 'HOSP-B', universalID: '1.2.840.1', universalIDType: 'ISO' });
    const studyAltUid = makeStudy({ issuer: 'HOSP-A', universalID: '1.2.840.99', universalIDType: 'ISO' });

    const saved = emptyStudyData(studyA.studyInstanceUID);
    saved.patientIdentityKey = qualifiedPatientKey(studyA)!;
    saved.measurements = [makeMeasurement(studyA.studyInstanceUID, studyA.series[0]!.seriesInstanceUID, studyA.series[0]!.images[0]!.sopInstanceUID!)];

    expect(canRestoreStudyPersistence(studyB, saved)).toBe(false);
    expect(canRestoreStudyPersistence(studyAltUid, saved)).toBe(false);
  });

  it('negative 5: refuses same StudyInstanceUID with conflicting patient identity', () => {
    const studyA = makeStudy({ patientID: 'PAT-A', issuer: 'HOSP-A' });
    const studyB = makeStudy({ patientID: 'PAT-B', issuer: 'HOSP-A' });
    const saved = emptyStudyData(studyA.studyInstanceUID);
    saved.patientIdentityKey = qualifiedPatientKey(studyA)!;
    expect(canRestoreStudyPersistence(studyB, saved)).toBe(false);
  });

  it('negative 6, 7, 8: refuses foreign referenced image, foreign segmentation series, and cross-patient registration', () => {
    const studyA = makeStudy({ studyUID: '1.2.826.1', seriesUID: '1.2.826.1.1', sopUID: '1.2.826.1.1.1', patientID: 'PAT-A', issuer: 'HOSP-A' });
    const studyB = makeStudy({ studyUID: '1.2.826.2', seriesUID: '1.2.826.2.1', sopUID: '1.2.826.2.1.1', patientID: 'PAT-B', issuer: 'HOSP-B' });
    const keyA = qualifiedPatientKey(studyA)!;

    const badMeas = emptyStudyData(studyA.studyInstanceUID);
    badMeas.patientIdentityKey = keyA;
    badMeas.measurements = [makeMeasurement(studyA.studyInstanceUID, studyA.series[0]!.seriesInstanceUID, '1.2.826.999.999')];
    expect(canRestoreStudyPersistence(studyA, badMeas)).toBe(false);

    const badSeg = emptyStudyData(studyA.studyInstanceUID);
    badSeg.patientIdentityKey = keyA;
    badSeg.segments = [makeSegment(studyA.studyInstanceUID, '1.2.826.2.1')];
    expect(canRestoreStudyPersistence(studyA, badSeg)).toBe(false);

    const crossReg = emptyStudyData(studyA.studyInstanceUID);
    crossReg.patientIdentityKey = keyA;
    crossReg.registrations = [
      makeRegistration(studyA.studyInstanceUID, '1.2.826.1.1', studyB.studyInstanceUID, '1.2.826.2.1'),
    ];
    expect(canRestoreStudyPersistence(studyA, crossReg, [studyA, studyB])).toBe(false);
  });

  it('negative 9: refuses mixed valid and invalid annotation records wholesale (no partial restoration)', () => {
    const studyA = makeStudy();
    const ser = studyA.series[0]!.seriesInstanceUID;
    const sop = studyA.series[0]!.images[0]!.sopInstanceUID!;
    const mixed = emptyStudyData(studyA.studyInstanceUID);
    mixed.patientIdentityKey = qualifiedPatientKey(studyA)!;
    mixed.measurements = [
      makeMeasurement(studyA.studyInstanceUID, ser, sop, 'valid-m'),
      makeMeasurement(studyA.studyInstanceUID, ser, '1.2.826.999.foreign', 'invalid-m'),
    ];
    expect(canRestoreStudyPersistence(studyA, mixed)).toBe(false);
  });

  it('negative 11: rejects malformed/untrusted persistence JSON records on import', () => {
    expect(() => importFromJson('{"version": 1, "studies": [{"studyInstanceUID": "../bad"}]}')).toThrow();
    expect(() => importFromJson('not json')).toThrow();
  });

  it('positive: restores valid measurements, key images, segments, and registrations for matching patient/study', () => {
    const studyA1 = makeStudy({ studyUID: '1.2.826.1', seriesUID: '1.2.826.1.1', sopUID: '1.2.826.1.1.1', patientID: 'PAT-1', issuer: 'HOSP-A' });
    const studyA2 = makeStudy({ studyUID: '1.2.826.2', seriesUID: '1.2.826.2.1', sopUID: '1.2.826.2.1.1', patientID: 'PAT-1', issuer: 'HOSP-A' });
    const saved = emptyStudyData(studyA1.studyInstanceUID);
    saved.patientIdentityKey = qualifiedPatientKey(studyA1)!;
    saved.measurements = [makeMeasurement(studyA1.studyInstanceUID, '1.2.826.1.1', '1.2.826.1.1.1')];
    saved.keyImages = [makeKeyImage(studyA1.studyInstanceUID, '1.2.826.1.1', '1.2.826.1.1.1')];
    saved.segments = [makeSegment(studyA1.studyInstanceUID, '1.2.826.1.1')];
    saved.registrations = [makeRegistration(studyA1.studyInstanceUID, '1.2.826.1.1', studyA2.studyInstanceUID, '1.2.826.2.1')];

    expect(canRestoreStudyPersistence(studyA1, saved, [studyA1, studyA2])).toBe(true);
    expect(canRestoreAnnotations(saved, [studyA1, studyA2])).toBe(true);

    const grouped = groupStateForPersistence([studyA1], [], [], [], []);
    expect(grouped[0]!.patientIdentityKey).toBe(qualifiedPatientKey(studyA1));
  });
});

describe('F-001 — App integration workflow (localStorage restore + JSON import + rapid switch)', () => {
  let restorePolyfill: (() => void) | null = null;
  let container: HTMLElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    restorePolyfill = installBlobArrayBufferPolyfill();
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root!.unmount();
      });
    }
    container?.remove();
    restorePolyfill?.();
    localStorage.clear();
  });

  async function mountAndImportDicom(files: File[]) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(createElement(App));
      await new Promise((r) => setTimeout(r, 800));
    });
    const input = container.querySelector('input[type=file]') as HTMLInputElement;
    expect(input).not.toBeNull();
    Object.defineProperty(input, 'files', { value: files, configurable: true });
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
      for (let i = 0; i < 40; i++) {
        await new Promise((r) => setTimeout(r, 200));
        if ((container!.textContent ?? '').includes('Slice 1 /')) break;
      }
    });
    return container;
  }

  it('refuses legacy localStorage record missing patientIdentityKey without deleting it, and refuses untrusted JSON import', async () => {
    const studyUID = '1.2.826.0.1.3680043.8.498.7771';
    const seriesUID = `${studyUID}.1`;
    const sopUID = `${studyUID}.1.1`;
    const lsKey = `viara.viewer.persistence.v1:${studyUID}`;

    const legacyRecord: StudyPersistenceData = {
      ...emptyStudyData(studyUID),
      measurements: [makeMeasurement(studyUID, seriesUID, sopUID, 'legacy-meas-999')],
      keyImages: [makeKeyImage(studyUID, seriesUID, sopUID, 'legacy-key-999')],
    };
    localStorage.setItem(lsKey, JSON.stringify(legacyRecord));

    const dcm = buildDicomBytes({
      studyUID,
      seriesUID,
      sopUID,
      patientID: 'PAT-CURRENT',
      issuer: 'HOSP-A',
    });
    const c = await mountAndImportDicom([new File([dcm.buffer as ArrayBuffer], 'im1.dcm')]);

    // Switch to Measure tab to inspect rendered state
    const measureTab = Array.from(c.querySelectorAll('button')).find((b) =>
      /Measure/i.test(b.textContent ?? ''),
    );
    expect(measureTab).toBeDefined();
    await act(async () => {
      measureTab!.click();
      await new Promise((r) => setTimeout(r, 700)); // Wait past SAVE_DEBOUNCE_MS (500ms)
    });

    const panelText = c.querySelector('section[aria-label="Measurements and key images"]')?.textContent ?? '';
    expect(panelText).not.toContain('10.0 mm');
    expect(panelText).toContain('No key images yet');
    expect(panelText).toContain('was not restored');

    // Legacy record must NOT be silently deleted or overwritten in storage
    const retained = localStorage.getItem(lsKey);
    expect(retained).not.toBeNull();
    expect(retained).toContain('legacy-meas-999');

    // Attempt JSON persistence import with missing patientIdentityKey -> must refuse and NOT mutate state
    const jsonInput = c.querySelector('input[type="file"][accept*="json"]') as HTMLInputElement;
    expect(jsonInput).not.toBeNull();
    const badJsonPayload = JSON.stringify({
      version: 1,
      exportedAt: '2026-12-04T00:00:00.000Z',
      studies: [legacyRecord],
    });
    const badJsonFile = new File([badJsonPayload], 'untrusted.json', { type: 'application/json' });
    Object.defineProperty(jsonInput, 'files', { value: [badJsonFile], configurable: true });
    await act(async () => {
      jsonInput.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 200));
    });
    const panelAfterJson = c.querySelector('section[aria-label="Measurements and key images"]')?.textContent ?? '';
    expect(panelAfterJson).not.toContain('10.0 mm');
  }, 60000);

  it('restores valid matching patientIdentityKey record into App and rejects subsequent patient switch', async () => {
    const studyUID = '1.2.826.0.1.3680043.8.498.7772';
    const seriesUID = `${studyUID}.1`;
    const sopUID = `${studyUID}.1.1`;
    const lsKey = `viara.viewer.persistence.v1:${studyUID}`;
    const validKey = JSON.stringify(['PAT-VALID', JSON.stringify(['HOSP-A', '', '', ''])]);

    const validRecord: StudyPersistenceData = {
      ...emptyStudyData(studyUID),
      patientIdentityKey: validKey,
      measurements: [makeMeasurement(studyUID, seriesUID, sopUID, 'valid-meas-1')],
      keyImages: [makeKeyImage(studyUID, seriesUID, sopUID, 'valid-key-1')],
    };
    localStorage.setItem(lsKey, JSON.stringify(validRecord));

    const dcm = buildDicomBytes({
      studyUID,
      seriesUID,
      sopUID,
      patientID: 'PAT-VALID',
      issuer: 'HOSP-A',
    });
    const c = await mountAndImportDicom([new File([dcm.buffer as ArrayBuffer], 'valid.dcm')]);

    const measureTab = Array.from(c.querySelectorAll('button')).find((b) =>
      /Measure/i.test(b.textContent ?? ''),
    );
    await act(async () => {
      measureTab!.click();
      await new Promise((r) => setTimeout(r, 300));
    });
    const panelText = c.querySelector('section[aria-label="Measurements and key images"]')?.textContent ?? '';
    expect(panelText).toContain('10.0 mm');
    expect(panelText).toContain('Frame 1');

    // Close all and rapidly import a DIFFERENT patient sharing the same StudyInstanceUID -> must refuse stored record!
    const closeAllBtn = Array.from(c.querySelectorAll('button')).find((b) =>
      /Close all/i.test(b.textContent ?? ''),
    );
    expect(closeAllBtn).toBeDefined();
    await act(async () => {
      closeAllBtn!.click();
      await new Promise((r) => setTimeout(r, 300));
    });

    // Re-seed validRecord for PAT-VALID, then import PAT-SWITCHED sharing studyUID
    localStorage.setItem(lsKey, JSON.stringify(validRecord));
    const dcmSwitched = buildDicomBytes({
      studyUID,
      seriesUID,
      sopUID: `${sopUID}.2`,
      patientID: 'PAT-VALID',
      issuer: 'HOSP-B',
    });
    const input = c.querySelector('input[type=file]') as HTMLInputElement;
    Object.defineProperty(input, 'files', {
      value: [new File([dcmSwitched.buffer as ArrayBuffer], 'switched.dcm')],
      configurable: true,
    });
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
      for (let i = 0; i < 40; i++) {
        await new Promise((r) => setTimeout(r, 200));
        if ((c.textContent ?? '').includes('Slice 1 /')) break;
      }
    });
    const panelAfterSwitch = c.querySelector('section[aria-label="Measurements and key images"]')?.textContent ?? '';
    expect(panelAfterSwitch).not.toContain('10.0 mm');
    expect(panelAfterSwitch).toContain('No key images yet');
  }, 60000);
});
