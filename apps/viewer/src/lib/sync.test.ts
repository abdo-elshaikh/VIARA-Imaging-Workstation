/**
 * sync.test.ts — Milestone F2/F3 unit tests for sync.ts.
 *
 * Ground truth is the pre-declared F2/F3 section of
 * artifacts/validation/milestone-f-tolerances.md:
 * - same Patient ID required; different IDs → explicit refusal.
 * - linked scroll moves to the nearest slice, within one slice spacing.
 * - linked windowing applies the same WW/WL (opt-in, display-only).
 * - sync refused with an explicit message when the series do NOT share
 *   a Frame of Reference AND geometry cannot verify alignment.
 *
 * Fixtures are hand-built ParsedDicom/Study/Series objects (no DICOM
 * files, no Cornerstone): axial IOP [[1,0,0],[0,1,0]], 1.0 mm spacing,
 * 64x64, slice positions z = 0..4 mm unless stated otherwise.
 */

import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applyLinkedWindow,
  canCompare,
  linkedSliceIndex,
  syncEligibility,
  type Voi,
} from './sync';
import {
  groupIntoStudies,
  parseDicomFile,
  type ParsedDicom,
  type Series,
  type Study,
} from './dicom';
import type { Vec3 } from './geometry';

const AXIAL_IOP: [Vec3, Vec3] = [
  [1, 0, 0],
  [0, 1, 0],
];
/** Sagittal-ish IOP: row direction +Y, column direction +Z, normal +X. */
const SAGITTAL_IOP: [Vec3, Vec3] = [
  [0, 1, 0],
  [0, 0, 1],
];
const FOR_A = '1.2.826.0.1.3680043.8.498.10001';
const FOR_B = '1.2.826.0.1.3680043.8.498.10002';

function makeImage(opts: {
  z?: number;
  x?: number;
  iop?: [Vec3, Vec3];
  forUID?: string;
  withGeometry?: boolean;
}): ParsedDicom {
  const { z = 0, x = 0, iop = AXIAL_IOP, forUID, withGeometry = true } = opts;
  const imagePositionPatient: Vec3 = [x, 0, z];
  const geometry = withGeometry
    ? {
        imagePositionPatient,
        imageOrientationPatient: iop,
        pixelSpacing: [1, 1] as [number, number],
        rows: 64,
        columns: 64,
      }
    : null;
  return {
    file: {} as File,
    imageId: 'wadouri:0',
    geometry,
    parseWarnings: [],
    frameOfReferenceUID: forUID,
    imagePositionPatient,
    imageOrientationPatient: iop,
    pixelSpacing: [1, 1],
    rows: 64,
    columns: 64,
  } as ParsedDicom;
}

/** Axial series, slices at z = `from` .. `from + count - 1` (1.0 mm spacing). */
function makeAxialSeries(
  opts: {
    from?: number;
    count?: number;
    forUID?: string;
    iop?: [Vec3, Vec3];
    withGeometry?: boolean;
  } = {},
): Series {
  const { from = 0, count = 5, forUID, iop, withGeometry } = opts;
  const images: ParsedDicom[] = [];
  for (let i = 0; i < count; i++) {
    images.push(makeImage({ z: from + i, forUID, iop, withGeometry }));
  }
  return { seriesInstanceUID: '1.2.3.series', images };
}

function makeStudy(patientID: string | undefined, studyDate = '20261101'): Study {
  const study: Study = {
    studyInstanceUID: '1.2.3.study',
    studyDate,
    patientAuthority: { issuer: 'TEST_HOSPITAL' },
    modalities: ['CT'],
    series: [],
  };
  if (patientID !== undefined) study.patientID = patientID;
  return study;
}

describe('canCompare — same Patient ID required (F2)', () => {
  it('same PatientID on both studies passes', () => {
    const result = canCompare(makeStudy('P123'), makeStudy('P123', '20250115'));
    expect(result.ok).toBe(true);
    expect(result.error).toBeUndefined();
  });

  it('different Patient IDs are refused with error patient-mismatch', () => {
    const result = canCompare(makeStudy('P123'), makeStudy('P999'));
    expect(result.ok).toBe(false);
    expect(result.error).toBe('patient-mismatch');
    expect(result.message).toMatch(/mismatch/i);
    expect(result.message).toContain('P123');
    expect(result.message).toContain('P999');
  });

  it('missing PatientID on the current study is refused (never matched by name)', () => {
    const current = makeStudy(undefined);
    current.patientName = 'Same Name';
    const prior = makeStudy('P123');
    prior.patientName = 'Same Name';
    const result = canCompare(current, prior);
    expect(result.ok).toBe(false);
    expect(result.error).toBe('missing-patient-id');
    expect(result.message).toMatch(/missing/i);
  });

  it('missing PatientID on the prior study is refused', () => {
    const result = canCompare(makeStudy('P123'), makeStudy(undefined));
    expect(result.ok).toBe(false);
    expect(result.error).toBe('missing-patient-id');
  });

  it('missing PatientID on both studies is refused', () => {
    const result = canCompare(makeStudy(undefined), makeStudy(undefined));
    expect(result.ok).toBe(false);
    expect(result.error).toBe('missing-patient-id');
  });

  it('blank PatientID (empty / whitespace-only) counts as missing, not as a match', () => {
    expect(canCompare(makeStudy(''), makeStudy('')).ok).toBe(false);
    expect(canCompare(makeStudy(''), makeStudy('')).error).toBe('missing-patient-id');
    expect(canCompare(makeStudy('   '), makeStudy('P123')).error).toBe('missing-patient-id');
  });

  it('Patient ID comparison is exact: trailing whitespace does not match', () => {
    const result = canCompare(makeStudy('P123'), makeStudy('P123 '));
    expect(result.ok).toBe(false);
    expect(result.error).toBe('patient-mismatch');
  });
});

describe('syncEligibility — scroll sync gating (F3)', () => {
  it('same Frame of Reference UID on both series allows scroll sync', () => {
    const a = makeAxialSeries({ forUID: FOR_A });
    const b = makeAxialSeries({ forUID: FOR_A });
    const r = syncEligibility(a, b);
    expect(r.scroll).toBe(true);
    expect(r.window).toBe(true);
    expect(r.reason).toBeUndefined();
  });

  it('different FoR + same IOP + overlapping range allows scroll sync via geometry', () => {
    const a = makeAxialSeries({ from: 0, forUID: FOR_A });
    const b = makeAxialSeries({ from: 2, forUID: FOR_B });
    const r = syncEligibility(a, b);
    expect(r.scroll).toBe(true);
    expect(r.window).toBe(true);
  });

  it('missing FoR on both sides + same IOP + overlapping range allows scroll sync via geometry', () => {
    const a = makeAxialSeries({ from: 0 });
    const b = makeAxialSeries({ from: 1 });
    const r = syncEligibility(a, b);
    expect(r.scroll).toBe(true);
    expect(r.window).toBe(true);
  });

  it('different FoR + different IOP refuses scroll sync with an explicit reason', () => {
    const a = makeAxialSeries({ forUID: FOR_A });
    // Sagittal series: slices vary along x, orientation differs from axial.
    const b: Series = {
      seriesInstanceUID: '1.2.3.series-b',
      images: [0, 1, 2, 3, 4].map((x) =>
        makeImage({ x, iop: SAGITTAL_IOP, forUID: FOR_B }),
      ),
    };
    const r = syncEligibility(a, b);
    expect(r.scroll).toBe(false);
    expect(r.window).toBe(true);
    expect(r.reason).toMatch(/Frame of Reference/i);
    expect(r.reason).toMatch(/orientation/i);
  });

  it('different FoR + same IOP + non-overlapping ranges refuses scroll sync', () => {
    const a = makeAxialSeries({ from: 0, forUID: FOR_A });
    const b = makeAxialSeries({ from: 100, forUID: FOR_B });
    const r = syncEligibility(a, b);
    expect(r.scroll).toBe(false);
    expect(r.window).toBe(true);
    expect(r.reason).toMatch(/do not overlap/i);
  });

  it('different FoR + no usable geometry on one side refuses scroll sync', () => {
    const a = makeAxialSeries({ forUID: FOR_A });
    const b = makeAxialSeries({ forUID: FOR_B, withGeometry: false });
    const r = syncEligibility(a, b);
    expect(r.scroll).toBe(false);
    expect(r.window).toBe(true);
    expect(r.reason).toMatch(/geometry/i);
  });

  it('inconsistent FoR UIDs within one series refuses scroll sync', () => {
    const mixed: Series = {
      seriesInstanceUID: '1.2.3.series-mixed',
      images: [
        makeImage({ z: 0, forUID: FOR_A }),
        makeImage({ z: 1, forUID: FOR_B }),
      ],
    };
    const r = syncEligibility(mixed, makeAxialSeries({ forUID: FOR_A }));
    expect(r.scroll).toBe(false);
    expect(r.reason).toMatch(/inconsistent Frame of Reference/i);
  });
});

describe('syncEligibility — windowing sync is always allowed (F3)', () => {
  it('window is true even when scroll sync is refused (different IOP)', () => {
    const a = makeAxialSeries({ forUID: FOR_A });
    const b: Series = {
      seriesInstanceUID: '1.2.3.series-b',
      images: [0, 1, 2].map((x) => makeImage({ x, iop: SAGITTAL_IOP, forUID: FOR_B })),
    };
    expect(syncEligibility(a, b).window).toBe(true);
  });

  it('window is true even with no geometry at all on either side', () => {
    const a = makeAxialSeries({ withGeometry: false });
    const b = makeAxialSeries({ withGeometry: false });
    const r = syncEligibility(a, b);
    expect(r.scroll).toBe(false);
    expect(r.window).toBe(true);
  });
});

describe('linkedSliceIndex — nearest slice in patient space (F3)', () => {
  it('returns the index of the slice nearest the target position', () => {
    const images = makeAxialSeries({ from: 0, count: 5 }).images; // z = 0..4
    expect(linkedSliceIndex(images, 2.0)).toBe(2);
    expect(linkedSliceIndex(images, 2.4)).toBe(2);
    expect(linkedSliceIndex(images, 2.6)).toBe(3);
    expect(linkedSliceIndex(images, 0.0)).toBe(0);
    expect(linkedSliceIndex(images, 4.0)).toBe(4);
  });

  it('nearest slice is within one slice spacing (1.0 mm) of the target', () => {
    const images = makeAxialSeries({ from: 0, count: 5 }).images;
    for (const target of [0.3, 1.5, 2.9, 3.7]) {
      const idx = linkedSliceIndex(images, target);
      expect(idx).toBeGreaterThanOrEqual(0);
      expect(Math.abs(idx - target)).toBeLessThanOrEqual(1.0);
    }
  });

  it('returns -1 for a series with no usable geometry', () => {
    const images = makeAxialSeries({ withGeometry: false }).images;
    expect(linkedSliceIndex(images, 2.0)).toBe(-1);
  });

  it('returns -1 for an empty series and for a non-finite target', () => {
    expect(linkedSliceIndex([], 2.0)).toBe(-1);
    expect(linkedSliceIndex(null, 2.0)).toBe(-1);
    const images = makeAxialSeries().images;
    expect(linkedSliceIndex(images, Number.NaN)).toBe(-1);
  });

  it('returns the index into the array as given, not into a sorted order', () => {
    // Input order shuffled: z = 3, 0, 2, 1, 4.
    const images = [3, 0, 2, 1, 4].map((z) => makeImage({ z }));
    expect(linkedSliceIndex(images, 0.2)).toBe(1); // z = 0 lives at input index 1
    expect(linkedSliceIndex(images, 3.9)).toBe(4); // z = 4 lives at input index 4
  });

  it('skips images without usable geometry instead of guessing at them', () => {
    const images = [
      makeImage({ z: 2, withGeometry: false }), // would be nearest, must be skipped
      makeImage({ z: 0 }),
      makeImage({ z: 4 }),
    ];
    expect(linkedSliceIndex(images, 2.0)).toBe(1); // z = 0 (tie with z = 4, first wins)
  });
});

describe('applyLinkedWindow — linked WW/WL passthrough (F3)', () => {
  it('returns the same VOI object unchanged (identity)', () => {
    const voi: Voi = { windowWidth: 400, windowCenter: 40 };
    expect(applyLinkedWindow(voi)).toBe(voi);
    expect(applyLinkedWindow(voi)).toEqual({ windowWidth: 400, windowCenter: 40 });
  });
});

describe('Wave 1 — A2-06 canCompare refuses same PatientID under different issuers', () => {
  it('same PatientID + same issuer compares', () => {
    const a = makeStudy('P123');
    a.issuerOfPatientID = 'HOSPITAL-A';
    a.patientAuthority = { issuer: 'HOSPITAL-A' };
    const b = makeStudy('P123');
    b.issuerOfPatientID = 'HOSPITAL-A';
    b.patientAuthority = { issuer: 'HOSPITAL-A' };
    const result = canCompare(a, b);
    expect(result.ok).toBe(true);
  });

  it('same PatientID under different issuers is refused, naming both issuers', () => {
    const a = makeStudy('P123');
    a.issuerOfPatientID = 'HOSPITAL-A';
    a.patientAuthority = { issuer: 'HOSPITAL-A' };
    const b = makeStudy('P123');
    b.issuerOfPatientID = 'HOSPITAL-B';
    b.patientAuthority = { issuer: 'HOSPITAL-B' };
    const result = canCompare(a, b);
    expect(result.ok).toBe(false);
    expect(result.error).toBe('patient-authority-mismatch');
    expect(result.message).toContain('HOSPITAL-A');
    expect(result.message).toContain('HOSPITAL-B');
  });

  it('V8-01: a missing issuer on one side fails closed with missing-patient-authority', () => {
    const a = makeStudy('P123');
    a.issuerOfPatientID = 'HOSPITAL-A';
    a.patientAuthority = { issuer: 'HOSPITAL-A' };
    const b = makeStudy('P123');
    b.patientAuthority = undefined;
    b.issuerOfPatientID = undefined;
    const result = canCompare(a, b);
    expect(result.ok).toBe(false);
    expect(result.error).toBe('missing-patient-authority');
  });
});

describe('syncEligibility — Wave 2 A3-11 negative sync case on real files', () => {
  // The hand-built negative case above pins the rule; this one pins
  // the FIXTURE: the real comparison current series vs the real
  // negative-sync prior (datasets/synthetic-comparison/negsync/,
  // same patient VIARA-CMP-001, different FoR, different IOP) must
  // refuse linked scrolling with an explicit reason. canCompare
  // still allows the pair (same patient) — only scrolling is refused.
  const datasetsDir = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../../datasets',
  );
  const readFile = (rel: string): File => {
    const buf = fs.readFileSync(path.join(datasetsDir, rel));
    return new File([buf], path.basename(rel), { type: 'application/dicom' });
  };
  const parseSeries = async (rels: string[]): Promise<Series> => {
    const parsed: ParsedDicom[] = [];
    for (const rel of rels) parsed.push(await parseDicomFile(readFile(rel)));
    const grouped = groupIntoStudies(parsed);
    expect(grouped).toHaveLength(1);
    expect(grouped[0]?.series).toHaveLength(1);
    return grouped[0]!.series[0]!;
  };

  it('real current vs real negsync prior: same patient, scroll refused, reason names FoR/orientation', async () => {
    const current = await parseSeries([
      'synthetic-comparison/current/CMP-CURRENT-0001.dcm',
      'synthetic-comparison/current/CMP-CURRENT-0002.dcm',
      'synthetic-comparison/current/CMP-CURRENT-0003.dcm',
    ]);
    const negsync = await parseSeries([
      'synthetic-comparison/negsync/CMP-NEGSYNC-0001.dcm',
      'synthetic-comparison/negsync/CMP-NEGSYNC-0002.dcm',
      'synthetic-comparison/negsync/CMP-NEGSYNC-0003.dcm',
    ]);
    const r = syncEligibility(current, negsync);
    expect(r.scroll).toBe(false);
    expect(r.window).toBe(true);
    expect(r.reason).toMatch(/Frame of Reference/i);
    expect(r.reason).toMatch(/orientation/i);
  });

  it('real current vs real prior: scroll allowed (control — the fixture did not break the positive case)', async () => {
    const current = await parseSeries([
      'synthetic-comparison/current/CMP-CURRENT-0001.dcm',
      'synthetic-comparison/current/CMP-CURRENT-0002.dcm',
      'synthetic-comparison/current/CMP-CURRENT-0003.dcm',
    ]);
    const prior = await parseSeries([
      'synthetic-comparison/prior/CMP-PRIOR-0001.dcm',
      'synthetic-comparison/prior/CMP-PRIOR-0002.dcm',
      'synthetic-comparison/prior/CMP-PRIOR-0003.dcm',
    ]);
    const r = syncEligibility(current, prior);
    expect(r.scroll).toBe(true);
    expect(r.reason).toBeUndefined();
  });
});
