/**
 * studyNavigation.ts — Phase 2 extraction (step 3) from App.tsx.
 *
 * Pure study/series selection and navigation decisions that lived
 * inline in App.tsx: which studies are visible under a launch scope,
 * which images an assignment resolves to, clamping a frame index to
 * a series, the study-browser index, and the next-study target for
 * goToStudy (A4-03: a single study has nowhere to go — return null
 * instead of wrapping modulo onto the same study and re-assigning
 * its first series, which reset the frame 3→1; a zero delta is also
 * a no-op, never a needless re-assignment). Moved byte-identical —
 * no behaviour change. All functions take plain data (no refs, no
 * React state); callers pass `studies` / `studiesRef.current`.
 */

import type { ParsedDicom, Study } from './dicom';
import { isStudyInScope, type LaunchRequest } from './launch';
import type { SlotAssignment } from './slots';

/**
 * Launched mode: only the launched study is ever visible or
 * selectable. Standalone mode: everything imported is visible.
 */
export function visibleStudiesForLaunch(
  studies: Study[],
  launch: LaunchRequest | null,
): Study[] {
  return launch
    ? studies.filter((s) => isStudyInScope(launch, s.studyInstanceUID))
    : studies;
}

/** Images of the series an assignment points at; [] when unassigned or missing. */
export function imagesForStudySeries(
  studies: Study[],
  assignment: SlotAssignment | null,
): ParsedDicom[] {
  if (!assignment) return [];
  return (
    studies
      .find((s) => s.studyInstanceUID === assignment.studyUID)
      ?.series.find((s) => s.seriesInstanceUID === assignment.seriesUID)
      ?.images ?? []
  );
}

/** Clamp a frame index into [0, imageCount - 1]; 0 when the series is empty. */
export function clampFrameIndex(frameIndex: number, imageCount: number): number {
  return Math.min(
    Math.max(0, frameIndex),
    Math.max(0, imageCount - 1),
  );
}

/** Index of the selected study in the visible list; 0 when absent. */
export function studyIndexFor(studies: Study[], selectedStudyUID: string | null): number {
  return Math.max(
    0,
    studies.findIndex((s) => s.studyInstanceUID === selectedStudyUID),
  );
}

export interface NextStudyTarget {
  studyUID: string;
  seriesUID: string;
}

/**
 * goToStudy decision (A4-03). Returns the target study + its first
 * series, or null when there is nowhere to go (≤1 study, zero delta
 * landing on the same study, or the target has no series).
 */
export function nextStudyTarget(
  visibleStudies: Study[],
  selectedStudyUID: string | null,
  delta: number,
): NextStudyTarget | null {
  if (visibleStudies.length <= 1) return null;
  const current = visibleStudies.findIndex(
    (s) => s.studyInstanceUID === selectedStudyUID,
  );
  const base = current === -1 ? 0 : current;
  const next =
    (base + delta + visibleStudies.length) % visibleStudies.length;
  // No-op when the target is the study already shown (can only
  // happen with a zero delta, but never re-assign a series
  // needlessly — re-assignment resets the frame to 0).
  if (next === base) return null;
  const study = visibleStudies[next];
  const firstSeries = study?.series[0];
  if (study && firstSeries) {
    return { studyUID: study.studyInstanceUID, seriesUID: firstSeries.seriesInstanceUID };
  }
  return null;
}
