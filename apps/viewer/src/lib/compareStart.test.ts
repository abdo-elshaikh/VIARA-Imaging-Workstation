/**
 * compareStart.test.ts — Phase 2 step 4 characterization tests.
 *
 * Pins the F2 comparison-start decisions BEFORE they were moved out
 * of App.tsx into lib/compareStart.ts: the patient-mode guard (B-17),
 * the same-patient gate, the default-prior pick, the prior
 * assignment + MONOCHROME1 polarity seeding (A2-02), and the
 * prior-drop decision. Written against the App.tsx originals; a
 * failure after the move means the move is wrong, not the test.
 *
 * Note the same-patient gate needs more than an equal Patient ID:
 * `resolveSamePatient` also requires a matching assigning authority
 * on both studies — fixtures below carry one, and one case pins the
 * missing-authority refusal.
 */

import { describe, expect, it } from 'vitest';
import type { ParsedDicom, Study } from './dicom';
import { resolveComparisonStart, resolvePriorDrop } from './compareStart';

function image(photo?: string): ParsedDicom {
  return { imageId: `img-${photo ?? 'x'}`, photometricInterpretation: photo } as unknown as ParsedDicom;
}

function study(
  uid: string,
  patientID: string | undefined,
  opts: { authority?: boolean; photo?: string; series?: string[] } = {},
): Study {
  const seriesUids = opts.series ?? [`${uid}-SE1`];
  return {
    studyInstanceUID: uid,
    patientID,
    patientAuthority: opts.authority === false ? undefined : { issuer: 'HOSP' },
    modalities: ['CT'],
    series: seriesUids.map((seriesUID) => ({
      seriesInstanceUID: seriesUID,
      images: [image(opts.photo)],
    })),
  } as unknown as Study;
}

const samePatient = (a: string, b: string) => [study(a, 'P1'), study(b, 'P1')];

describe('compareStart — resolveComparisonStart', () => {
  it('starts a comparison for two same-patient studies, picking the first other study as prior', () => {
    const [s1, s2] = samePatient('S1', 'S2');
    const result = resolveComparisonStart({
      mode: 'web',
      currentStudyUID: null,
      priorStudyUID: null,
      selectedStudyUID: 'S1',
      visibleStudies: [s1, s2],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.currentUID).toBe('S1');
    expect(result.priorUID).toBe('S2');
    expect(result.currentFirstSeries).toEqual({ studyUID: 'S1', seriesUID: 'S1-SE1' });
    expect(result.priorAssignment).toEqual({ studyUID: 'S2', seriesUID: 'S2-SE1' });
    expect(result.priorState.invert).toBe(false);
    expect(result.priorStudyUIDForAudit).toBe('S2');
  });

  it('honours an explicit prior study instead of the default pick', () => {
    const [s1, s2] = samePatient('S1', 'S2');
    const s3 = study('S3', 'P1');
    const result = resolveComparisonStart({
      mode: 'web',
      currentStudyUID: 'S1',
      priorStudyUID: 'S3',
      selectedStudyUID: 'S1',
      visibleStudies: [s1, s2, s3],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.priorUID).toBe('S3');
    expect(result.priorAssignment).toEqual({ studyUID: 'S3', seriesUID: 'S3-SE1' });
  });

  it('B-17: patient mode refuses comparison even when called directly', () => {
    const [s1, s2] = samePatient('S1', 'S2');
    const result = resolveComparisonStart({
      mode: 'patient',
      currentStudyUID: null,
      priorStudyUID: null,
      selectedStudyUID: 'S1',
      visibleStudies: [s1, s2],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal).toMatch(/Patient mode is read-only/);
    expect(result.refusal).toMatch(/study comparison/);
    expect(result.auditDetail).toMatch(/^Comparison refused:/);
  });

  it('refuses different-patient studies (B-13 class: never silently merge)', () => {
    const s1 = study('S1', 'P1');
    const s2 = study('S2', 'P2');
    const result = resolveComparisonStart({
      mode: 'web',
      currentStudyUID: 'S1',
      priorStudyUID: 'S2',
      selectedStudyUID: 'S1',
      visibleStudies: [s1, s2],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal).toMatch(/Comparison refused/);
    expect(result.auditDetail).toBeNull();
  });

  it('refuses when a Patient ID is missing — name is never a substitute', () => {
    const s1 = study('S1', 'P1');
    const s2 = study('S2', undefined);
    const result = resolveComparisonStart({
      mode: 'web',
      currentStudyUID: 'S1',
      priorStudyUID: 'S2',
      selectedStudyUID: 'S1',
      visibleStudies: [s1, s2],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal).toMatch(/Patient ID is missing/);
  });

  it('refuses when the assigning authority is missing on a side', () => {
    const s1 = study('S1', 'P1');
    const s2 = study('S2', 'P1', { authority: false });
    const result = resolveComparisonStart({
      mode: 'web',
      currentStudyUID: 'S1',
      priorStudyUID: 'S2',
      selectedStudyUID: 'S1',
      visibleStudies: [s1, s2],
    });
    expect(result.ok).toBe(false);
  });

  it('refuses when there is only one study (no prior exists)', () => {
    const [s1] = samePatient('S1', 'S2').slice(0, 1);
    const result = resolveComparisonStart({
      mode: 'web',
      currentStudyUID: null,
      priorStudyUID: null,
      selectedStudyUID: 'S1',
      visibleStudies: [s1],
    });
    expect(result.ok).toBe(false);
  });

  it('A2-02: a MONOCHROME1 prior seeds the prior viewport inverted', () => {
    const s1 = study('S1', 'P1');
    const s2 = study('S2', 'P1', { photo: 'MONOCHROME1' });
    const result = resolveComparisonStart({
      mode: 'desktop',
      currentStudyUID: 'S1',
      priorStudyUID: 'S2',
      selectedStudyUID: 'S1',
      visibleStudies: [s1, s2],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.priorState.invert).toBe(true);
    expect(result.priorState.cinePlaying).toBe(false);
    expect(result.priorState.frameIndex).toBe(0);
  });

  it('A2-02: a MONOCHROME2 prior seeds the prior viewport non-inverted', () => {
    const s1 = study('S1', 'P1');
    const s2 = study('S2', 'P1', { photo: 'MONOCHROME2' });
    const result = resolveComparisonStart({
      mode: 'web',
      currentStudyUID: 'S1',
      priorStudyUID: 'S2',
      selectedStudyUID: 'S1',
      visibleStudies: [s1, s2],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.priorState.invert).toBe(false);
  });
});

describe('compareStart — resolvePriorDrop', () => {
  it('accepts a same-patient drop and seeds polarity from the dropped series', () => {
    const cur = study('S1', 'P1');
    const dropped = study('S2', 'P1', { photo: 'MONOCHROME1', series: ['SE-A', 'SE-B'] });
    const result = resolvePriorDrop({
      current: cur,
      dropped,
      studyUID: 'S2',
      seriesUID: 'SE-B',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.assignment).toEqual({ studyUID: 'S2', seriesUID: 'SE-B' });
    expect(result.priorState.invert).toBe(true);
  });

  it('refuses a different-patient drop with an explicit reason', () => {
    const cur = study('S1', 'P1');
    const dropped = study('S2', 'P2');
    const result = resolvePriorDrop({
      current: cur,
      dropped,
      studyUID: 'S2',
      seriesUID: 'S2-SE1',
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal).toMatch(/Comparison refused/);
  });
});
