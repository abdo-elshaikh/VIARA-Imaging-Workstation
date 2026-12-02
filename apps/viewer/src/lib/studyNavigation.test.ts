/**
 * studyNavigation.test.ts — Phase 2 step 3 characterization tests.
 *
 * Pins the study/series selection and navigation decisions BEFORE
 * they were moved out of App.tsx into lib/studyNavigation.ts:
 * launch scoping of the visible list, assignment → images lookup,
 * frame clamping, study index, and the goToStudy target decision
 * (A4-03 single-study / zero-delta no-ops). Written against the
 * App.tsx originals; a failure after the move means the move is
 * wrong, not the test.
 */

import { describe, expect, it } from 'vitest';
import type { ParsedDicom, Study } from './dicom';
import type { LaunchRequest } from './launch';
import {
  clampFrameIndex,
  imagesForStudySeries,
  nextStudyTarget,
  studyIndexFor,
  visibleStudiesForLaunch,
} from './studyNavigation';

function study(uid: string, seriesUids: string[], imageCounts: number[]): Study {
  return {
    studyInstanceUID: uid,
    modalities: ['CT'],
    series: seriesUids.map((seriesUID, i) => ({
      seriesInstanceUID: seriesUID,
      images: Array.from(
        { length: imageCounts[i] ?? 0 },
        (_, j) => ({ imageId: `${uid}/${seriesUID}/${j}` }) as unknown as ParsedDicom,
      ),
    })),
  } as unknown as Study;
}

function launch(uids: string[]): LaunchRequest {
  return {
    studyInstanceUID: uids[0] ?? '',
    studyInstanceUIDs: uids,
    token: 'test-token',
  } as LaunchRequest;
}

const S1 = () => study('S1', ['SE1', 'SE2'], [5, 3]);
const S2 = () => study('S2', ['SE3'], [4]);
const S3 = () => study('S3', ['SE4'], [2]);

describe('studyNavigation — visibleStudiesForLaunch', () => {
  it('standalone mode (no launch) shows everything imported', () => {
    expect(visibleStudiesForLaunch([S1(), S2()], null).map((s) => s.studyInstanceUID)).toEqual([
      'S1',
      'S2',
    ]);
  });

  it('launched mode shows only the launched study', () => {
    const visible = visibleStudiesForLaunch([S1(), S2(), S3()], launch(['S2']));
    expect(visible.map((s) => s.studyInstanceUID)).toEqual(['S2']);
  });

  it('launched mode with several scoped UIDs shows exactly those, in import order', () => {
    const visible = visibleStudiesForLaunch([S1(), S2(), S3()], launch(['S3', 'S1']));
    expect(visible.map((s) => s.studyInstanceUID)).toEqual(['S1', 'S3']);
  });

  it('launched mode with no matching study shows nothing', () => {
    expect(visibleStudiesForLaunch([S1(), S2()], launch(['S9']))).toEqual([]);
  });
});

describe('studyNavigation — imagesForStudySeries', () => {
  it('returns the images of the assigned series', () => {
    const images = imagesForStudySeries([S1(), S2()], { studyUID: 'S1', seriesUID: 'SE2' });
    expect(images).toHaveLength(3);
    expect(images[0]?.imageId).toBe('S1/SE2/0');
  });

  it('returns [] for a null assignment', () => {
    expect(imagesForStudySeries([S1()], null)).toEqual([]);
  });

  it('returns [] for an unknown study or series', () => {
    expect(imagesForStudySeries([S1()], { studyUID: 'S9', seriesUID: 'SE1' })).toEqual([]);
    expect(imagesForStudySeries([S1()], { studyUID: 'S1', seriesUID: 'SE9' })).toEqual([]);
  });
});

describe('studyNavigation — clampFrameIndex', () => {
  it('passes through in-range indices', () => {
    expect(clampFrameIndex(2, 5)).toBe(2);
    expect(clampFrameIndex(0, 5)).toBe(0);
    expect(clampFrameIndex(4, 5)).toBe(4);
  });

  it('clamps below 0 to 0 and above the last index down', () => {
    expect(clampFrameIndex(-3, 5)).toBe(0);
    expect(clampFrameIndex(9, 5)).toBe(4);
  });

  it('is 0 for an empty series', () => {
    expect(clampFrameIndex(0, 0)).toBe(0);
    expect(clampFrameIndex(7, 0)).toBe(0);
  });
});

describe('studyNavigation — studyIndexFor', () => {
  it('returns the position of the selected study', () => {
    expect(studyIndexFor([S1(), S2(), S3()], 'S2')).toBe(1);
  });

  it('returns 0 when the selection is absent (never -1)', () => {
    expect(studyIndexFor([S1(), S2()], 'S9')).toBe(0);
    expect(studyIndexFor([S1(), S2()], null)).toBe(0);
  });
});

describe('studyNavigation — nextStudyTarget (goToStudy)', () => {
  it('moves forward and wraps around', () => {
    expect(nextStudyTarget([S1(), S2(), S3()], 'S1', 1)).toEqual({
      studyUID: 'S2',
      seriesUID: 'SE3',
    });
    expect(nextStudyTarget([S1(), S2(), S3()], 'S3', 1)).toEqual({
      studyUID: 'S1',
      seriesUID: 'SE1',
    });
  });

  it('moves backward and wraps around', () => {
    expect(nextStudyTarget([S1(), S2(), S3()], 'S1', -1)).toEqual({
      studyUID: 'S3',
      seriesUID: 'SE4',
    });
  });

  it('starts from the first study when the selection is unknown', () => {
    expect(nextStudyTarget([S1(), S2(), S3()], 'S9', 1)).toEqual({
      studyUID: 'S2',
      seriesUID: 'SE3',
    });
  });

  it('A4-03: a single study has nowhere to go — null, no re-assignment', () => {
    expect(nextStudyTarget([S1()], 'S1', 1)).toBeNull();
    expect(nextStudyTarget([S1()], 'S1', -1)).toBeNull();
    expect(nextStudyTarget([], null, 1)).toBeNull();
  });

  it('zero delta is a no-op — null, never a needless re-assignment', () => {
    expect(nextStudyTarget([S1(), S2()], 'S1', 0)).toBeNull();
  });

  it('targets the first series of the target study', () => {
    expect(nextStudyTarget([S1(), S2()], 'S2', 1)).toEqual({
      studyUID: 'S1',
      seriesUID: 'SE1',
    });
  });
});
