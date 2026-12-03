import { describe, expect, it } from 'vitest';
import {
  createMemoryAdapter,
  createPersistenceStore,
  deserializeStudyData,
  emptyStudyData,
  exportToJson,
  fromPersistedMeasurement,
  importFromJson,
  isValidDicomUid,
  measurementPatientPoints,
  mergeStudyData,
  PersistenceError,
  serializeStudyData,
  toPersistedMeasurement,
  type PersistedMeasurement,
  type StudyPersistenceData,
} from './persistence';
import { MISSING_STUDY_UID } from './dicom';
import type { StoredMeasurement } from '../components/Viewport';
import type { ImageGeometry } from './geometry';

/** Phantom geometry: axial, 0.5 x 0.5 mm. */
const phantom: ImageGeometry = {
  imagePositionPatient: [0, 0, 0],
  imageOrientationPatient: [
    [1, 0, 0],
    [0, 1, 0],
  ],
  pixelSpacing: [0.5, 0.5],
  rows: 256,
  columns: 256,
};

// A6-08: fixture UIDs are real DICOM UID syntax (digits and dots
// only) — validateStudyData now enforces that, so the old
// letter-containing placeholders ('1.2.3.4.A') are no longer valid
// test data.
const STUDY_A = '1.2.3.4.1';
const STUDY_B = '1.2.3.4.2';
const SERIES_A = '1.2.3.4.1.1';

const calibratedDistance: StoredMeasurement = {
  id: 'meas-1',
  kind: 'distance',
  imageId: 'wadouri:0',
  studyInstanceUID: STUDY_A,
  seriesInstanceUID: SERIES_A,
  sopInstanceUID: '1.2.3.4.1.1.1',
  frameNumber: 2,
  calibrated: true,
  p1: { row: 10, col: 10 },
  p2: { row: 10, col: 110 },
  valueMm: 50,
  valuePx: 100,
};

/** Uncalibrated: pixels only, valueMm must stay null — never a fake mm. */
const uncalibratedDistance: StoredMeasurement = {
  id: 'meas-2',
  kind: 'distance',
  imageId: 'wadouri:1',
  studyInstanceUID: STUDY_A,
  seriesInstanceUID: SERIES_A,
  sopInstanceUID: '1.2.3.4.1.1.2',
  frameNumber: 3,
  calibrated: false,
  p1: { row: 0, col: 0 },
  p2: { row: 3, col: 4 },
  valueMm: null,
  valuePx: 5,
};

const textAnnotation: StoredMeasurement = {
  id: 'meas-3',
  kind: 'text',
  imageId: 'wadouri:0',
  studyInstanceUID: STUDY_A,
  seriesInstanceUID: SERIES_A,
  sopInstanceUID: '1.2.3.4.1.1.1',
  frameNumber: 2,
  calibrated: false,
  point: { row: 20, col: 30 },
  text: 'suspicious nodule?',
};

const roiMeasurement: StoredMeasurement = {
  id: 'meas-roi',
  kind: 'rect-roi',
  imageId: 'wadouri:0',
  studyInstanceUID: STUDY_A,
  seriesInstanceUID: SERIES_A,
  sopInstanceUID: '1.2.3.4.1.1.1',
  frameNumber: 2,
  calibrated: true,
  center: { row: 10, col: 10 },
  rx: 2,
  ry: 2,
  count: 9,
  min: 1,
  max: 9,
  mean: 5,
  stddev: 2,
  median: 5,
  valueUnit: 'mg/ml',
  valueUnitIdentity: JSON.stringify({
    codeType: 'code',
    code: 'mg/ml',
    codingSchemeDesignator: 'UCUM',
    codingSchemeVersion: null,
  }),
  valueSource: 'rwvm',
  areaMm2: 4,
  areaPx: 16,
};

function studyData(
  studyUID: string,
  measurements: StoredMeasurement[],
  keyImages: StudyPersistenceData['keyImages'] = [],
): StudyPersistenceData {
  return {
    version: 1,
    studyInstanceUID: studyUID,
    measurements: measurements.map((m) => toPersistedMeasurement(m, phantom)),
    keyImages,
    // Milestone E fields (additive): this pre-E helper builds records
    // with no segments / registrations.
    segments: [],
    registrations: [],
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
}

describe('toPersistedMeasurement / fromPersistedMeasurement', () => {
  it('round-trips a calibrated measurement with unit mm and patient-space points', () => {
    const persisted = toPersistedMeasurement(calibratedDistance, phantom);
    expect(persisted.unit).toBe('mm');
    expect(persisted.calibrated).toBe(true);
    // 100 px apart at 0.5 mm/px, axial: patient points 50 mm apart in x.
    expect(persisted.patientPoints).toEqual([
      [5, 5, 0],
      [55, 5, 0],
    ]);
    const restored = fromPersistedMeasurement(persisted);
    expect(restored).toEqual(calibratedDistance);
  });

  it('preserves the uncalibrated flag and unit px, with valueMm staying null', () => {
    const persisted = toPersistedMeasurement(uncalibratedDistance, phantom);
    expect(persisted.unit).toBe('px');
    expect(persisted.calibrated).toBe(false);
    expect(persisted.kind).toBe('distance');
    if (persisted.kind !== 'distance') throw new Error('expected a distance measurement');
    expect(persisted.valueMm).toBeNull();
    const restored = fromPersistedMeasurement(persisted);
    expect(restored.kind).toBe('distance');
    if (restored.kind !== 'distance') throw new Error('expected a distance measurement');
    expect(restored.valueMm).toBeNull();
    expect(restored.calibrated).toBe(false);
  });

  it('stores no patient points when geometry is unavailable', () => {
    const persisted = toPersistedMeasurement(calibratedDistance, null);
    expect(persisted.patientPoints).toBeUndefined();
    expect(persisted.kind).toBe('distance');
    if (persisted.kind !== 'distance') throw new Error('expected a distance measurement');
    expect(persisted.p1).toEqual({ row: 10, col: 10 });
  });

  it('measurementPatientPoints returns undefined without geometry', () => {
    expect(measurementPatientPoints(calibratedDistance, null)).toBeUndefined();
    expect(measurementPatientPoints(calibratedDistance, undefined)).toBeUndefined();
  });
});

describe('serialize / deserialize round-trip', () => {
  it('round-trips a study record including key images', () => {
    const data = studyData(STUDY_A, [calibratedDistance, uncalibratedDistance, textAnnotation], [
      {
        id: 'key-1',
        studyInstanceUID: STUDY_A,
        seriesInstanceUID: SERIES_A,
        sopInstanceUID: '1.2.3.4.1.1.1',
        frameNumber: 2,
        imageId: 'wadouri:0',
        label: 'Key frame',
        createdAt: '2026-12-01T00:00:00.000Z',
      },
    ]);
    const restored = deserializeStudyData(serializeStudyData(data));
    expect(restored.studyInstanceUID).toBe(STUDY_A);
    expect(restored.measurements).toHaveLength(3);
    expect(restored.measurements[1].unit).toBe('px');
    expect(restored.measurements[1].calibrated).toBe(false);
    expect(restored.keyImages).toHaveLength(1);
    expect(restored.keyImages[0].frameNumber).toBe(2);
  });

  it('preserves ROI statistic units through JSON persistence and accepts legacy ROI records', () => {
    const withUnit = deserializeStudyData(
      serializeStudyData(studyData(STUDY_A, [roiMeasurement])),
    );
    const restored = withUnit.measurements[0]!;
    if (restored.kind !== 'rect-roi') throw new Error('expected a rect ROI measurement');
    expect(restored.valueUnit).toBe('mg/ml');
    expect(restored.valueUnitIdentity).toBe(roiMeasurement.valueUnitIdentity);
    expect(restored.valueSource).toBe('rwvm');

    const legacyMeasurement = {
      ...roiMeasurement,
      valueUnit: undefined,
      valueUnitIdentity: undefined,
      valueSource: undefined,
    };
    const legacy = deserializeStudyData(
      serializeStudyData(studyData(STUDY_A, [legacyMeasurement])),
    );
    const restoredLegacy = legacy.measurements[0]!;
    if (restoredLegacy.kind !== 'rect-roi') throw new Error('expected a legacy rect ROI measurement');
    expect(restoredLegacy.valueUnit).toBeUndefined();
  });

  it('rejects malformed JSON', () => {
    expect(() => deserializeStudyData('{not json')).toThrow(PersistenceError);
    expect(() => deserializeStudyData('[]')).toThrow(PersistenceError);
  });

  it('rejects a wrong schema version', () => {
    const data = studyData(STUDY_A, []);
    const wrong = JSON.stringify({ ...data, version: 99 });
    expect(() => deserializeStudyData(wrong)).toThrow(/version 99/);
  });

  it('rejects a record missing UIDs', () => {
    const data = studyData(STUDY_A, []);
    const bad = JSON.stringify({ ...data, studyInstanceUID: '' });
    expect(() => deserializeStudyData(bad)).toThrow(/studyInstanceUID/);
  });

  // A6-08 — DICOM UID syntax on JSON import: malformed UIDs are
  // rejected with an explicit error, never coerced or silently
  // accepted as study keys.
  it('rejects malformed study UIDs (letters, empty components, leading/trailing dots, >64 chars)', () => {
    const malformed = [
      'not-a-uid!!',
      '1.2.3.A',
      '1..2.3',
      '.1.2.3',
      '1.2.3.',
      '1.2.3.4-5',
      '1'.repeat(65),
      '1.2.3.4 ',
    ];
    for (const uid of malformed) {
      const data = studyData(STUDY_A, []);
      const bad = JSON.stringify({ ...data, studyInstanceUID: uid });
      expect(() => deserializeStudyData(bad), `UID ${JSON.stringify(uid)}`).toThrow(
        /studyInstanceUID.*DICOM UID/,
      );
    }
  });

  it('rejects malformed series / SOP UIDs inside measurements and key images', () => {
    const persisted = toPersistedMeasurement(calibratedDistance, phantom);
    const data = studyData(STUDY_A, []);
    data.measurements = [{ ...persisted, seriesInstanceUID: 'series-x' }];
    expect(() => deserializeStudyData(serializeStudyData(data))).toThrow(
      /seriesInstanceUID.*DICOM UID/,
    );
    data.measurements = [{ ...persisted, sopInstanceUID: '1.2.3..4' }];
    expect(() => deserializeStudyData(serializeStudyData(data))).toThrow(
      /sopInstanceUID.*DICOM UID/,
    );
    const keyed = studyData(STUDY_A, [], [
      {
        id: 'key-1',
        studyInstanceUID: STUDY_A,
        seriesInstanceUID: SERIES_A,
        sopInstanceUID: 'not-a-uid',
        frameNumber: 0,
        imageId: 'wadouri:0',
        label: 'Key frame',
        createdAt: '2026-12-01T00:00:00.000Z',
      },
    ]);
    expect(() => deserializeStudyData(serializeStudyData(keyed))).toThrow(
      /sopInstanceUID.*DICOM UID/,
    );
  });

  it('still imports records with valid UIDs, including the 64-char cap', () => {
    const maxUid = `1.${'2'.repeat(62)}`; // 64 chars, digits and dots only
    expect(maxUid.length).toBe(64);
    const data = studyData(maxUid, []);
    expect(deserializeStudyData(serializeStudyData(data)).studyInstanceUID).toBe(maxUid);
    expect(isValidDicomUid('1.2.840.10008.1.2.1')).toBe(true);
    expect(isValidDicomUid('1.2.3.4.5.6.7.8.9.0')).toBe(true);
    expect(isValidDicomUid('')).toBe(false);
    expect(isValidDicomUid('1.2.3.')).toBe(false);
    expect(isValidDicomUid('1..2')).toBe(false);
    expect(isValidDicomUid('1'.repeat(65))).toBe(false);
    expect(isValidDicomUid(42)).toBe(false);
  });

  it('still loads the missing-study sentinel (UID-less DICOM grouping key)', () => {
    // A6-08 design note: the app groups a DICOM file that lacks a
    // StudyInstanceUID under MISSING_STUDY_UID and persists its
    // annotations under that key; the sentinel must keep loading.
    const data = studyData(MISSING_STUDY_UID, []);
    expect(deserializeStudyData(serializeStudyData(data)).studyInstanceUID).toBe(
      MISSING_STUDY_UID,
    );
  });

  it('rejects a unit that disagrees with the calibrated flag', () => {
    const persisted = toPersistedMeasurement(uncalibratedDistance, phantom);
    const data = studyData(STUDY_A, []);
    data.measurements = [{ ...persisted, unit: 'mm' }];
    expect(() => deserializeStudyData(serializeStudyData(data))).toThrow(/disagrees/);
  });

  it('rejects a measurement with screen-pixel-free but invalid anchors', () => {
    const data = studyData(STUDY_A, []);
    const bad = {
      ...toPersistedMeasurement(calibratedDistance, phantom),
      p1: { row: NaN, col: 0 },
    } as unknown as PersistedMeasurement;
    data.measurements = [bad];
    expect(() => deserializeStudyData(serializeStudyData(data))).toThrow(PersistenceError);
  });
});

describe('mergeStudyData (reload merge by study UID)', () => {
  it('unions records by id and lets the incoming record win on conflict', () => {
    const existing = studyData(STUDY_A, [calibratedDistance]);
    const edited = { ...calibratedDistance, valueMm: 51, valuePx: 102 };
    const incoming = studyData(STUDY_A, [edited, uncalibratedDistance]);
    const merged = mergeStudyData(existing, incoming);
    expect(merged.measurements).toHaveLength(2);
    const editedBack = merged.measurements.find((m) => m.id === 'meas-1');
    expect(editedBack?.kind).toBe('distance');
    if (editedBack?.kind !== 'distance') throw new Error('expected a distance measurement');
    expect(editedBack.valueMm).toBe(51);
  });

  it('returns the incoming data when there is nothing stored yet', () => {
    const incoming = studyData(STUDY_A, [calibratedDistance]);
    expect(mergeStudyData(null, incoming)).toBe(incoming);
  });

  it('refuses to merge records from different studies', () => {
    expect(() =>
      mergeStudyData(studyData(STUDY_A, []), studyData(STUDY_B, [])),
    ).toThrow(/mismatch/);
  });
});

describe('export / import round-trip', () => {
  it('round-trips multiple studies through JSON', () => {
    const exported = exportToJson([
      studyData(STUDY_A, [calibratedDistance, uncalibratedDistance]),
      studyData(STUDY_B, [textAnnotation]),
    ]);
    const imported = importFromJson(exported);
    expect(imported.version).toBe(1);
    expect(imported.studies).toHaveLength(2);
    expect(imported.studies[0].measurements).toHaveLength(2);
    expect(imported.studies[1].measurements[0].kind).toBe('text');
  });

  it('rejects malformed JSON with an explicit error', () => {
    expect(() => importFromJson('this is not json')).toThrow(/not valid JSON/);
  });

  it('rejects a wrong-version export wholesale', () => {
    expect(() => importFromJson(JSON.stringify({ version: 2, studies: [] }))).toThrow(
      /version 2/,
    );
  });

  it('rejects an export whose studies array contains a bad record', () => {
    const bad = JSON.stringify({
      version: 1,
      exportedAt: '2026-12-01T00:00:00.000Z',
      studies: [{ ...studyData(STUDY_A, []), measurements: [{ id: 'x' }] }],
    });
    expect(() => importFromJson(bad)).toThrow(/studies\[0\]/);
  });

  it('rejects a non-object document', () => {
    expect(() => importFromJson('[1,2,3]')).toThrow(/JSON object/);
  });
});

describe('PersistenceStore (in-memory adapter)', () => {
  it('saves and loads per study, and loadAll returns every study', async () => {
    const store = createPersistenceStore(createMemoryAdapter(), 'memory');
    await store.saveStudy(studyData(STUDY_A, [calibratedDistance]));
    await store.saveStudy(studyData(STUDY_B, [textAnnotation]));
    const loaded = await store.loadStudy(STUDY_A);
    expect(loaded?.measurements).toHaveLength(1);
    expect(loaded?.measurements[0].id).toBe('meas-1');
    expect((await store.loadAll()).map((s) => s.studyInstanceUID).sort()).toEqual([
      STUDY_A,
      STUDY_B,
    ]);
  });

  it('returns null for a study with nothing stored', async () => {
    const store = createPersistenceStore(createMemoryAdapter(), 'memory');
    expect(await store.loadStudy(STUDY_A)).toBeNull();
  });

  it('loadAll skips non-study namespaced keys (e.g. the audit log)', async () => {
    // Regression test for Defect 3 (Milestone C headless check): the
    // audit log shares this store's key space (lib/audit.ts) and its
    // value is a JSON array of events, not a study record. loadAll
    // must skip that key instead of throwing in deserialisation and
    // breaking the whole mount load (which lost reload persistence).
    const adapter = createMemoryAdapter();
    await adapter.set(
      'viara.audit.log',
      JSON.stringify([
        {
          id: 'audit-1',
          timestamp: '2026-12-01T00:00:00.000Z',
          type: 'study-opened',
          studyInstanceUID: STUDY_A,
          detail: 'Opened study',
          userId: null,
        },
      ]),
    );
    const store = createPersistenceStore(adapter, 'memory');
    await store.saveStudy(studyData(STUDY_A, [calibratedDistance]));
    expect((await store.loadAll()).map((s) => s.studyInstanceUID)).toEqual([
      STUDY_A,
    ]);
    // The audit key itself is untouched by loadAll — it is not a
    // study record and must not be deleted or rewritten by it.
    expect(await adapter.get('viara.audit.log')).toContain('study-opened');
  });

  it('per-study clear leaves other studies intact', async () => {
    const store = createPersistenceStore(createMemoryAdapter(), 'memory');
    await store.saveStudy(studyData(STUDY_A, [calibratedDistance, uncalibratedDistance]));
    await store.saveStudy(studyData(STUDY_B, [textAnnotation]));
    await store.clearStudy(STUDY_A);
    expect(await store.loadStudy(STUDY_A)).toBeNull();
    const b = await store.loadStudy(STUDY_B);
    expect(b?.measurements).toHaveLength(1);
    expect(b?.measurements[0].id).toBe('meas-3');
  });

  it('clearAll empties the store', async () => {
    const store = createPersistenceStore(createMemoryAdapter(), 'memory');
    await store.saveStudy(studyData(STUDY_A, [calibratedDistance]));
    await store.clearAll();
    expect(await store.loadAll()).toEqual([]);
  });

  it('emptyStudyData produces a valid empty record', () => {
    const data = emptyStudyData(STUDY_A);
    expect(() => deserializeStudyData(serializeStudyData(data))).not.toThrow();
    expect(data.measurements).toEqual([]);
    expect(data.keyImages).toEqual([]);
  });
});
