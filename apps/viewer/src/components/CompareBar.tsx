/**
 * CompareBar.tsx — Current vs Prior Study Comparison & Sync Controls.
 */

import type { Study } from '../lib/dicom';
import { t, type UiLanguage } from '../lib/i18n';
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
  /** P2 (v0.2.0) — UI language; optional, defaults to English. */
  language?: UiLanguage;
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
  language = 'en',
}: Props) {
  const lang: UiLanguage = language;
  if (visibleStudies.length < 2 && !compareMode) {
    return (
      <div className="comparison-picker mp-group comparison-compact">
        <div className="mp-group-title">{t(lang, 'cmpTitle')}</div>
        <button
          type="button"
          className="mp-mini"
          disabled
          title={t(lang, 'cmpEnableTitle')}
        >
          <Icon name="compare" />
          <span>{t(lang, 'cmpCompare')}</span>
        </button>
        <p className="panel-note">{t(lang, 'cmpNote')}</p>
      </div>
    );
  }

  return (
    <div className="comparison-picker mp-group">
      <div className="mp-group-title">{t(lang, 'cmpTitle')}</div>
      <label className="comparison-row">
        {t(lang, 'cmpCurrent')}
        <select
          aria-label={t(lang, 'cmpCurrentAria')}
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
        {t(lang, 'cmpPrior')}
        <select
          aria-label={t(lang, 'cmpPriorAria')}
          value={
            priorStudyUID ??
            visibleStudies.find(
              (s) => s.studyInstanceUID !== (currentStudyUID ?? selectedStudyUID),
            )?.studyInstanceUID ??
            ''
          }
          onChange={(e) => onChangePrior(e.target.value || null)}
        >
          <option value="">{t(lang, 'cmpPickPrior')}</option>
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
          <span>{t(lang, 'cmpExit')}</span>
        </button>
      ) : (
        <button
          onClick={onStartComparison}
          disabled={visibleStudies.length < 2}
          title={
            visibleStudies.length < 2
              ? t(lang, 'cmpNeedTwoTitle')
              : t(lang, 'cmpCompareTitle')
          }
        >
          <Icon name="compare" />
          <span>{t(lang, 'cmpCompare')}</span>
        </button>
      )}
      {visibleStudies.length < 2 && !compareMode && (
        <p className="empty-note">{t(lang, 'cmpNote')}</p>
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
            {t(lang, 'cmpLinkScroll')}
          </label>
          <label>
            <input
              type="checkbox"
              checked={linkWindow}
              onChange={(e) => onChangeLinkWindow(e.target.checked)}
            />{' '}
            {t(lang, 'cmpLinkWindow')}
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
