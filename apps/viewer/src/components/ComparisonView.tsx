/**
 * ComparisonView.tsx — Milestone F2: current-vs-prior comparison shell.
 *
 * Presentational only. It renders two labelled viewport-group slots
 * (current study, prior study) with study-date labels and a
 * patient-identity banner — it never loads images itself and never
 * decides which viewports to show. The actual viewports are supplied
 * by the caller through the `currentViewports` / `priorViewports`
 * slots (the coordinator wires the existing viewport grid into them).
 *
 * Gating: the comparison is computed with canCompare() from
 * lib/sync.ts. On refusal (different Patient ID, or a missing Patient
 * ID on either side) the viewport slots are NOT rendered — nothing is
 * loaded into the comparison view — a "comparison refused" state is
 * shown instead and onRefuse(error code) is called once per distinct
 * refusal. Patient name is shown for display only, never as proof of
 * identity.
 */

import { useEffect, useRef, type ReactNode } from 'react';
import type { Study } from '../lib/dicom';
import { canCompare, type SyncEligibility } from '../lib/sync';

export interface ComparisonViewProps {
  /** Study shown on the "current" side. Null until the user picks one. */
  currentStudy: Study | null;
  /** Study shown on the "prior" side. Null until the user picks one. */
  priorStudy: Study | null;
  /**
   * Called once per distinct refusal with the machine-readable error
   * code ('patient-mismatch' | 'missing-patient-id' | 'missing-study').
   * The human-readable message is rendered in the refused state.
   */
  onRefuse?: (error: string) => void;
  /** Viewport group for the current study (supplied by the caller). */
  currentViewports?: ReactNode;
  /** Viewport group for the prior study (supplied by the caller). */
  priorViewports?: ReactNode;
  /** Optional F3 sync state to display (from syncEligibility). */
  sync?: SyncEligibility | null;
  /** Optional slot for the coordinator's sync opt-in controls. */
  syncControls?: ReactNode;
}

/**
 * DICOM StudyDate (YYYYMMDD) → "YYYY-MM-DD". Any other non-empty
 * value is shown as-is; a missing date is shown as "—", never fabricated.
 */
export function formatStudyDate(studyDate: string | undefined): string {
  if (!studyDate) return '—';
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(studyDate.trim());
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  return studyDate;
}

function studySummary(study: Study): string {
  const modalities = study.modalities.length > 0 ? study.modalities.join('/') : '—';
  return `${formatStudyDate(study.studyDate)} · ${modalities} · ${study.series.length} series`;
}

export default function ComparisonView({
  currentStudy,
  priorStudy,
  onRefuse,
  currentViewports,
  priorViewports,
  sync,
  syncControls,
}: ComparisonViewProps) {
  const comparison =
    currentStudy && priorStudy ? canCompare(currentStudy, priorStudy) : null;
  const refusalCode =
    comparison && !comparison.ok
      ? comparison.error ?? 'comparison-refused'
      : null;
  const refusalMessage =
    comparison && !comparison.ok
      ? comparison.message ?? 'Comparison refused.'
      : null;

  // Notify the caller once per distinct refusal (not on every render).
  const lastRefusedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!refusalCode) {
      lastRefusedRef.current = null;
      return;
    }
    if (lastRefusedRef.current !== refusalCode) {
      lastRefusedRef.current = refusalCode;
      onRefuse?.(refusalCode);
    }
  }, [refusalCode, onRefuse]);

  // Neither study picked yet: empty state, not a refusal.
  if (!currentStudy || !priorStudy) {
    return (
      <div className="comparison-view">
        <p className="empty-note">
          Select a current study and a prior study to compare. The prior
          study loads in its own viewport group; the two studies never
          share a viewport slot.
        </p>
      </div>
    );
  }

  // Refused: show the reason, render NO viewport slots.
  if (!comparison || !comparison.ok) {
    return (
      <div className="comparison-view">
        <div className="import-errors" role="alert">
          {refusalMessage ?? 'Comparison refused.'}
        </div>
        <p className="empty-note">
          Nothing was loaded into the comparison view. Pick two studies
          for the same patient (same Patient ID) to compare.
        </p>
      </div>
    );
  }

  // Accepted: same Patient ID on both sides. Warn if the labels look
  // backwards by date (the prop assignment still wins — dates are
  // labels, not the comparison key).
  const currentDate = currentStudy.studyDate ?? '';
  const priorDate = priorStudy.studyDate ?? '';
  const datesBackwards =
    currentDate.length === 8 && priorDate.length === 8 && priorDate > currentDate;

  return (
    <div className="comparison-view">
      <div className="comparison-banner">
        <span className="mp-kind">Patient {currentStudy.patientID}</span>
        {currentStudy.patientName ? (
          <span className="mp-value"> · {currentStudy.patientName}</span>
        ) : null}
        <span className="empty-note">
          {' '}
          — Patient ID matches on both studies. Identity is confirmed by
          Patient ID only, never by name.
        </span>
      </div>
      {datesBackwards ? (
        <p className="empty-note">
          Note: the study labelled “prior” is dated after the study
          labelled “current” — check the selection.
        </p>
      ) : null}
      {sync ? (
        <p className="empty-note">
          Sync: scroll {sync.scroll ? 'linked' : 'not linked'}
          {sync.scroll ? '' : ` — ${sync.reason ?? 'not available'}`} · window
          linking {sync.window ? 'available (opt-in)' : 'not available'}.
        </p>
      ) : null}
      {syncControls ? <div className="comparison-sync-controls">{syncControls}</div> : null}
      <div className="comparison-groups">
        <section className="comparison-group mp-group" aria-label="Current study">
          <div className="mp-group-title">Current study</div>
          <p className="mp-study">{studySummary(currentStudy)}</p>
          {currentViewports}
        </section>
        <section className="comparison-group mp-group" aria-label="Prior study">
          <div className="mp-group-title">Prior study</div>
          <p className="mp-study">{studySummary(priorStudy)}</p>
          {priorViewports}
        </section>
      </div>
    </div>
  );
}
