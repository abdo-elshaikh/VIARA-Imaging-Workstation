/**
 * persistence-segments.test.ts — Milestone E4 unit tests for the
 * persistence extension (segments + registrations in persistence.ts).
 *
 * Covers: RLE round-trip, old v1 records without segments /
 * registrations still load (additive schema, no version bump),
 * malformed E fields are rejected, merge unions segments and
 * registrations by id, export/import round-trip preserves a segment
 * mask and a registration transform exactly.
 */

import { describe, expect, it } from 'vitest';
import {
  decodeMaskRLE,
  emptyStudyData,
  encodeMaskRLE,
  exportToJson,
  fromPersistedRegistration,
  fromPersistedSegment,
  importFromJson,
  mergeStudyData,
  toPersistedRegistration,
  toPersistedSegment,
  validateStudyData,
  type PersistedSegment,
  type RegistrationRecord,
  type SegmentRecord,
} from './persistence';
import type { SegmentStats } from './segmentation';

const UID = '1.2.3.4.100';
const SERIES = '1.2.3.4.100.1';

function makeMask(): Uint8Array {
  // 2 slices x 2 rows x 3 cols = 12 voxels; 5 inside.
  const mask = new Uint8Array(12);
  mask[0] = 1;
  mask[2] = 1;
  mask[5] = 1;
  mask[6] = 1;
  mask[11] = 1;
  return mask;
}

function makeStats(voxelCount: number): SegmentStats {
  return voxelCount === 0
    ? { voxelCount: 0, volumeMm3: 0, mean: null, min: null, max: null, stddev: null }
    : { voxelCount, volumeMm3: voxelCount, mean: 100, min: 100, max: 100, stddev: 0 };
}

function makeSegment(id = 'seg-1'): SegmentRecord {
  return {
    id,
    studyInstanceUID: UID,
    seriesInstanceUID: SERIES,
    name: 'Threshold 0–200 HU',
    color: '#ff7b72',
    visible: true,
    opacity: 0.5,
    method: 'threshold',
    lower: 0,
    upper: 200,
    mask: makeMask(),
    rows: 2,
    columns: 3,
    slices: 2,
    stats: makeStats(5),
    createdAt: '2026-12-01T00:00:00.000Z',
  };
}

function makeRegistration(id = 'reg-1'): RegistrationRecord {
  return {
    id,
    studyInstanceUID: UID,
    sourceStudyUID: UID,
    sourceSeriesUID: SERIES,
    targetStudyUID: UID,
    targetSeriesUID: '1.2.3.4.100.2',
    sourceFrameOfReferenceUID: null,
    targetFrameOfReferenceUID: '1.2.3.4.100.9',
    frameOfReferenceMatched: false,
    landmarks: [
      { source: [0, 0, 0], target: [5, -2, 3] },
      { source: [10, 0, 0], target: [15, -2, 3] },
      { source: [0, 10, 0], target: [5, 8, 3] },
    ],
    transform: {
      rotation: [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ],
      translation: [5, -2, 3],
      rmsMm: 0,
      landmarkCount: 3,
    },
    error: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
}

describe('encodeMaskRLE / decodeMaskRLE', () => {
  it('round-trips a mixed mask', () => {
    const mask = makeMask();
    const encoded = encodeMaskRLE(mask);
    expect(encoded).toBe('1:1,0:1,1:1,0:2,1:2,0:4,1:1');
    expect(decodeMaskRLE(encoded, 12)).toEqual(mask);
  });
  it('round-trips an all-zero mask as a single run', () => {
    expect(encodeMaskRLE(new Uint8Array(6))).toBe('0:6');
    expect(decodeMaskRLE('0:6', 6)).toEqual(new Uint8Array(6));
  });
  it('round-trips an empty mask', () => {
    expect(encodeMaskRLE(new Uint8Array(0))).toBe('');
    expect(decodeMaskRLE('', 0)).toEqual(new Uint8Array(0));
  });
  it('rejects a run that overruns the expected length', () => {
    expect(() => decodeMaskRLE('1:13', 12)).toThrow(/malformed run/);
  });
  it('rejects a decoded length shorter than expected', () => {
    expect(() => decodeMaskRLE('1:2', 12)).toThrow(/decoded length/);
  });
  it('rejects a non-binary run value', () => {
    expect(() => decodeMaskRLE('2:3', 12)).toThrow(/malformed run/);
  });
});

describe('old v1 records still load (additive schema)', () => {
  it('a record without segments/registrations loads with both as []', () => {
    const old = {
      version: 1,
      studyInstanceUID: UID,
      measurements: [],
      keyImages: [],
      updatedAt: '2026-12-01T00:00:00.000Z',
    };
    const loaded = validateStudyData(old);
    expect(loaded.segments).toEqual([]);
    expect(loaded.registrations).toEqual([]);
  });
  it('emptyStudyData writes both fields', () => {
    const data = emptyStudyData(UID);
    expect(data.segments).toEqual([]);
    expect(data.registrations).toEqual([]);
  });
});

describe('segment persist / restore', () => {
  it('toPersistedSegment/fromPersistedSegment round-trips the mask exactly', () => {
    const seg = makeSegment();
    const restored = fromPersistedSegment(toPersistedSegment(seg));
    expect(restored.mask).toEqual(seg.mask);
    expect(restored.stats).toEqual(seg.stats);
    expect(restored.name).toBe(seg.name);
    expect(restored.opacity).toBe(0.5);
  });
  it('rejects a segment whose stats disagree with its mask', () => {
    const persisted = toPersistedSegment(makeSegment());
    const bad: PersistedSegment = {
      ...persisted,
      stats: makeStats(4),
    };
    const record = { ...emptyStudyData(UID), segments: [bad] };
    expect(() => validateStudyData(record)).toThrow(/disagrees with the decoded mask/);
  });
  it('rejects a segment with a maskEncoding other than rle', () => {
    const persisted = toPersistedSegment(makeSegment());
    const bad = { ...persisted, maskEncoding: 'base64' };
    const record = { ...emptyStudyData(UID), segments: [bad] };
    expect(() => validateStudyData(record)).toThrow(/maskEncoding must be "rle"/);
  });
  it('rejects a segment from another study', () => {
    const persisted = toPersistedSegment(makeSegment());
    const bad = { ...persisted, studyInstanceUID: '1.2.3.4.999' };
    const record = { ...emptyStudyData(UID), segments: [bad] };
    expect(() => validateStudyData(record)).toThrow(/does not match the enclosing study/);
  });
  it('rejects an empty segment carrying non-null stats', () => {
    const seg = makeSegment();
    seg.mask = new Uint8Array(12);
    seg.stats = makeStats(5); // lies: mask is empty
    const persisted = toPersistedSegment(seg);
    const record = { ...emptyStudyData(UID), segments: [persisted] };
    expect(() => validateStudyData(record)).toThrow(/disagrees with the decoded mask/);
  });
});

describe('registration persist / restore', () => {
  it('round-trips landmarks + transform exactly', () => {
    const reg = makeRegistration();
    const restored = fromPersistedRegistration(toPersistedRegistration(reg));
    expect(restored).toEqual(reg);
  });
  it('a registration with a null transform (not yet computed) round-trips', () => {
    const reg = makeRegistration();
    reg.transform = null;
    reg.error = 'computeRigidTransform: need at least 3 landmark pairs';
    reg.frameOfReferenceMatched = null;
    const restored = fromPersistedRegistration(toPersistedRegistration(reg));
    expect(restored.transform).toBeNull();
    expect(restored.error).toContain('at least 3 landmark pairs');
  });
  it('rejects a registration with a non-3x3 rotation', () => {
    const reg = toPersistedRegistration(makeRegistration());
    const bad = {
      ...reg,
      transform: { ...reg.transform, rotation: [[1, 0], [0, 1]] },
    };
    const record = { ...emptyStudyData(UID), registrations: [bad] };
    expect(() => validateStudyData(record)).toThrow(/3x3 matrix/);
  });

  // A6-08 — registration UIDs are DICOM UIDs too: a malformed
  // source/target or FrameOfReference UID is rejected, never coerced.
  it('rejects a registration with malformed UIDs', () => {
    const reg = toPersistedRegistration(makeRegistration());
    const badSource = { ...reg, sourceSeriesUID: 'not-a-uid' };
    expect(() => validateStudyData({ ...emptyStudyData(UID), registrations: [badSource] })).toThrow(
      /sourceSeriesUID.*DICOM UID/,
    );
    const badFoR = { ...reg, targetFrameOfReferenceUID: '1.2.3.for' };
    expect(() => validateStudyData({ ...emptyStudyData(UID), registrations: [badFoR] })).toThrow(
      /targetFrameOfReferenceUID.*DICOM UID/,
    );
  });
});

describe('mergeStudyData with E fields', () => {
  it('unions segments and registrations by id, incoming wins on conflict', () => {
    const a = emptyStudyData(UID);
    a.segments = [toPersistedSegment(makeSegment('seg-1'))];
    a.registrations = [toPersistedRegistration(makeRegistration('reg-1'))];
    const b = emptyStudyData(UID);
    const seg2 = makeSegment('seg-2');
    b.segments = [toPersistedSegment(seg2), toPersistedSegment({ ...makeSegment('seg-1'), name: 'Renamed' })];
    const merged = mergeStudyData(a, b);
    expect(merged.segments.map((s) => s.id).sort()).toEqual(['seg-1', 'seg-2']);
    expect(merged.segments.find((s) => s.id === 'seg-1')?.name).toBe('Renamed');
    expect(merged.registrations.map((r) => r.id)).toEqual(['reg-1']);
  });
});

describe('export/import round-trip with E fields', () => {
  it('JSON export/import preserves the segment mask and the transform', () => {
    const record = emptyStudyData(UID);
    record.segments = [toPersistedSegment(makeSegment())];
    record.registrations = [toPersistedRegistration(makeRegistration())];
    const doc = importFromJson(exportToJson([record]));
    expect(doc.studies).toHaveLength(1);
    expect(doc.studies[0].segments).toHaveLength(1);
    expect(fromPersistedSegment(doc.studies[0].segments[0]).mask).toEqual(makeMask());
    expect(doc.studies[0].registrations[0].transform?.translation).toEqual([5, -2, 3]);
    expect(doc.studies[0].registrations[0].landmarks).toHaveLength(3);
  });
});
