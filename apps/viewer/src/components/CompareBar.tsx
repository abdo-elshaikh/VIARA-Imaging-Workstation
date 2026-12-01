/**
 * CompareBar.tsx — Current vs Prior Study Comparison & Sync Controls.
 */

import type { Study } from '../lib/dicom';
import type { SyncEligibility } from '../lib/sync';
import Icon from './Icon';

interface Props {
  visibleStudies: Study[];
  selectedStudyUID: string | null;
  currentStudyUID: string | null;
  priorStudyUID: string | null;
  compareMode: boolean;
  linkScroll: boolean;
  linkWindow: boolean;
  syncEligibilityResult: SyncEligibility | null;
  compareRefusal: string | null;
  onChangeCurrent: (uid: string | null) => void;
  onChangePrior: (uid: string | null) => void;
  onChangeLinkScroll: (v: boolean) => void;
  onChangeLinkWindow: (v: boolean) => void;
  onStartComparison: () => void;
  onExitComparison: () => void;
}

export default function CompareBar({
  visibleStudies,
  selectedStudyUID,
  currentStudyUID,
  priorStudyUID,
  compareMode,
  linkScroll,
  linkWindow,
  syncEligibilityResult,
  compareRefusal,
  onChangeCurrent,
  onChangePrior,
  onChangeLinkScroll,
  onChangeLinkWindow,
  onStartComparison,
  onExitComparison,
}: Props) {
  if (visibleStudies.length < 2 && !compareMode) {
    return (
      <div className="comparison-picker mp-group comparison-compact">
        <div className="mp-group-title">Compare studies</div>
        <button
          type="button"
          className="mp-mini"
          disabled
          title="Import a second study of the same patient to enable side-by-side comparison"
        >
          <Icon name="compare" />
          <span>Compare</span>
        </button>
        <p className="panel-note">Import a second study of the same patient to compare.</p>
      </div>
    );
  }

  return (
    <div className="comparison-picker mp-group">
      <div className="mp-group-title">Compare studies</div>
      <label className="comparison-row">
        Current
        <select
          aria-label="Current study for comparison"
          value={currentStudyUID ?? selectedStudyUID ?? ''}
          onChange={(e) => onChangeCurrent(e.target.value || null)}
        >
          {visibleStudies.map((s) => (
            <option key={s.studyInstanceUID} value={s.studyInstanceUID}>
              {s.patientName ?? s.patientID ?? s.studyInstanceUID} · {s.studyDate ?? '—'}
            </option>
          ))}
        </select>
      </label>
      <label className="comparison-row">
        Prior
        <select
          aria-label="Prior study for comparison"
          value={
            priorStudyUID ??
            visibleStudies.find(
              (s) => s.studyInstanceUID !== (currentStudyUID ?? selectedStudyUID),
            )?.studyInstanceUID ??
            ''
          }
          onChange={(e) => onChangePrior(e.target.value || null)}
        >
          <option value="">— pick a prior study —</option>
          {visibleStudies.map((s) => (
            <option key={s.studyInstanceUID} value={s.studyInstanceUID}>
              {s.patientName ?? s.patientID ?? s.studyInstanceUID} · {s.studyDate ?? '—'}
            </option>
          ))}
        </select>
      </label>
      {compareMode ? (
        <button onClick={onExitComparison}>
          <Icon name="arrowLeft" />
          <span>Exit comparison</span>
        </button>
      ) : (
        <button
          onClick={onStartComparison}
          disabled={visibleStudies.length < 2}
          title={
            visibleStudies.length < 2
              ? 'Select two different studies of the same patient — import a second study to compare'
              : 'Compare the current and prior studies'
          }
        >
          <Icon name="compare" />
          <span>Compare</span>
        </button>
      )}
      {visibleStudies.length < 2 && !compareMode && (
        <p className="empty-note">Import a second study of the same patient to compare.</p>
      )}
      {compareMode && syncEligibilityResult ? (
        <div className="comparison-sync-controls">
          <label>
            <input
              type="checkbox"
              checked={linkScroll}
              disabled={!syncEligibilityResult.scroll}
              onChange={(e) => onChangeLinkScroll(e.target.checked)}
            />{' '}
            Link scroll
          </label>
          <label>
            <input
              type="checkbox"
              checked={linkWindow}
              onChange={(e) => onChangeLinkWindow(e.target.checked)}
            />{' '}
            Link window
          </label>
          {!syncEligibilityResult.scroll && syncEligibilityResult.reason ? (
            <p className="empty-note">{syncEligibilityResult.reason}</p>
          ) : null}
        </div>
      ) : null}
      {compareRefusal ? (
        <div className="import-errors" role="alert">
          {compareRefusal}
        </div>
      ) : null}
    </div>
  );
}
