/**
 * compareStart.ts — Phase 2 extraction (step 4) from App.tsx.
 *
 * Pure decisions behind Milestone F2 comparison start
 * (`handleStartComparison`) and the prior-viewport drop
 * (`handlePriorDropSeries`). Both handlers must refuse with an
 * explicit reason, never silently, and both seed the prior
 * viewport's polarity from its first image (A2-02: a MONOCHROME1
 * prior study displays inverted otherwise). Moved byte-identical —
 * the guard (B-17: comparison is refused in patient mode even when
 * called directly), the same-patient gate (`canCompare`), the
 * default-prior pick (first other visible study), and the
 * MONOCHROME1 seeding are unchanged. The module only decides; the
 * caller still owns the setState calls and the audit record, so the
 * refusal/audit strings are returned, not emitted.
 */

import { MISSING_STUDY_UID, photometricInvertDefault, type Study } from './dicom';
import { guardAction, type ViewerMode } from './modes';
import type { SlotAssignment, SlotState } from './slots';
import { defaultSlotState } from './slots';
import { canCompare } from './sync';

export type ComparisonStart =
  | {
      ok: false;
      /** Refusal text for the compare banner. */
      refusal: string;
      /** Audit detail for the refusal, or null when no audit is written. */
      auditDetail: string | null;
    }
  | {
      ok: true;
      currentUID: string | null;
      priorUID: string | null;
      /** First series of the current study (assigned to slot 0). */
      currentFirstSeries: SlotAssignment | null;
      priorAssignment: SlotAssignment | null;
      /** Prior viewport state, polarity-seeded from its first image (A2-02). */
      priorState: SlotState;
      /** Study UID stamped on the 'prior study opened' audit event. */
      priorStudyUIDForAudit: string;
    };

export function resolveComparisonStart(input: {
  mode: ViewerMode;
  currentStudyUID: string | null;
  priorStudyUID: string | null;
  selectedStudyUID: string | null;
  visibleStudies: Study[];
}): ComparisonStart {
  // B-17: comparison is refused in patient mode at the handler —
  // the patient shell never offers it, but the handler must refuse
  // it even if called directly.
  const g = guardAction(input.mode, 'compare');
  if (!g.allowed) {
    const reason = g.reason ?? 'Comparison is not available in this mode.';
    return {
      ok: false,
      refusal: reason,
      auditDetail: `Comparison refused: ${g.reason ?? ''}`,
    };
  }
  const curUID = input.currentStudyUID ?? input.selectedStudyUID;
  const priUID =
    input.priorStudyUID ??
    input.visibleStudies.find((s) => s.studyInstanceUID !== curUID)?.studyInstanceUID ??
    null;
  const cur = input.visibleStudies.find((s) => s.studyInstanceUID === curUID) ?? null;
  const pri = input.visibleStudies.find((s) => s.studyInstanceUID === priUID) ?? null;
  const result = canCompare(cur, pri);
  if (!result.ok) {
    return { ok: false, refusal: result.message ?? 'Comparison refused.', auditDetail: null };
  }
  const priorFirst = pri?.series[0];
  return {
    ok: true,
    currentUID: curUID,
    priorUID: priUID,
    currentFirstSeries:
      cur?.series[0] != null
        ? { studyUID: cur.studyInstanceUID, seriesUID: cur.series[0].seriesInstanceUID }
        : null,
    priorAssignment:
      priorFirst && pri
        ? { studyUID: pri.studyInstanceUID, seriesUID: priorFirst.seriesInstanceUID }
        : null,
    // A2-02: the prior viewport's polarity is seeded from its first
    // image, exactly like a slot assignment — otherwise a MONOCHROME1
    // prior study displays inverted in comparison.
    priorState: {
      ...defaultSlotState(),
      invert: photometricInvertDefault(priorFirst?.images[0]?.photometricInterpretation),
    },
    priorStudyUIDForAudit: pri?.studyInstanceUID ?? MISSING_STUDY_UID,
  };
}

export type PriorDrop =
  | { ok: false; refusal: string }
  | {
      ok: true;
      assignment: SlotAssignment;
      /** Prior viewport state, polarity-seeded from the dropped series (A2-02). */
      priorState: SlotState;
    };

export function resolvePriorDrop(input: {
  current: Study | null;
  dropped: Study | null;
  studyUID: string;
  seriesUID: string;
}): PriorDrop {
  const result = canCompare(input.current, input.dropped);
  if (!result.ok) {
    return { ok: false, refusal: result.message ?? 'Comparison refused.' };
  }
  const droppedFirst = input.dropped?.series
    .find((s) => s.seriesInstanceUID === input.seriesUID)
    ?.images[0];
  return {
    ok: true,
    assignment: { studyUID: input.studyUID, seriesUID: input.seriesUID },
    priorState: {
      ...defaultSlotState(),
      invert: photometricInvertDefault(droppedFirst?.photometricInterpretation),
    },
  };
}
