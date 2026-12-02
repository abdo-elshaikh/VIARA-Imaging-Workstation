/**
 * StudySidebar.tsx — Phase 4 (§10, shell component-boundary redesign).
 *
 * The left sidebar, extracted verbatim from App.tsx: launch / entry
 * states, the Series Browser, the Compare bar, import notices/errors/
 * warnings and the LRU cache status line. App owns all state and
 * callbacks; this component is pure JSX orchestration (no hooks, no
 * clinical logic). Every prop is required so a missed wire-up fails
 * at compile time, not at runtime.
 */

import type { Study } from '../lib/dicom';
import { t, tf, type UiLanguage } from '../lib/i18n';
import type { LaunchErrorCode, LaunchRequest } from '../lib/launch';
import type { SyncEligibility } from '../lib/sync';
import CompareBar from './CompareBar';
import EntryState from './EntryState';
import Icon from './Icon';
import StudyBrowser from './StudyBrowser';

/**
 * Wave 2 design pass — Figma "Session cache" bar. Parses the real
 * LRU cache status string App owns ("Cache X MB / 512 MB · N
 * images…"); returns null when the string does not match, so the bar
 * never shows invented numbers.
 */
function parseCacheUsage(cacheStatus: string): { usedMb: number; budgetMb: number; images: number } | null {
  const m = /Cache ([\d.]+) MB \/ ([\d.]+) MB · (\d+) images/.exec(cacheStatus);
  if (!m) return null;
  const usedMb = Number(m[1]);
  const budgetMb = Number(m[2]);
  const images = Number(m[3]);
  if (!Number.isFinite(usedMb) || !Number.isFinite(budgetMb) || budgetMb <= 0 || !Number.isFinite(images)) {
    return null;
  }
  return { usedMb, budgetMb, images };
}

export interface StudySidebarProps {
  launch: LaunchRequest | null;
  launchError: { code: LaunchErrorCode; error: string } | null;
  importing: boolean;
  studies: Study[];
  visibleStudies: Study[];
  selectedStudyUID: string | null;
  selectedSeriesUID: string | null;
  studyIndex: number;
  launchedStudyNotLoaded: boolean;
  renewalUnavailable: boolean;
  renewalStatus: string | null;
  renewalFailure: string | null;
  importNotice: string | null;
  importErrors: string[];
  importWarnings: string[];
  cacheStatus: string;
  currentStudyUID: string | null;
  priorStudyUID: string | null;
  compareMode: boolean;
  linkScroll: boolean;
  linkWindow: boolean;
  syncEligibilityResult: SyncEligibility | null;
  compareRefusal: string | null;
  onSelectSeries: (studyUID: string, seriesUID: string) => void;
  onSelectStudy: (studyUID: string) => void;
  onPrevStudy: () => void;
  onNextStudy: () => void;
  onChangeCurrent: (uid: string | null) => void;
  onChangePrior: (uid: string | null) => void;
  onChangeLinkScroll: (v: boolean) => void;
  onChangeLinkWindow: (v: boolean) => void;
  onStartComparison: () => void;
  onExitComparison: () => void;
  /**
   * Wave 2 design pass — visible export action (Design 1 "Study
   * Actions"). Optional: the real PNG export of the active viewport.
   * When absent the section does not render.
   */
  onExportPng?: () => void;
  /** True when an image is loaded (export allowed). */
  canExportPng?: boolean;
  /** P2 (v0.2.0) — UI language for the launch/import notes; optional,
      defaults to English (P3 wires preferences.language). */
  language?: UiLanguage;
}

export default function StudySidebar(props: StudySidebarProps) {
  const {
    launch,
    launchError,
    importing,
    studies,
    visibleStudies,
    selectedStudyUID,
    selectedSeriesUID,
    studyIndex,
    launchedStudyNotLoaded,
    renewalUnavailable,
    renewalStatus,
    renewalFailure,
    importNotice,
    importErrors,
    importWarnings,
    cacheStatus,
    currentStudyUID,
    priorStudyUID,
    compareMode,
    linkScroll,
    linkWindow,
    syncEligibilityResult,
    compareRefusal,
    onSelectSeries,
    onSelectStudy,
    onPrevStudy,
    onNextStudy,
    onChangeCurrent,
    onChangePrior,
    onChangeLinkScroll,
    onChangeLinkWindow,
    onStartComparison,
    onExitComparison,
    onExportPng,
    canExportPng = false,
    language = 'en',
  } = props;
  const lang: UiLanguage = language;
  const cacheUsage = parseCacheUsage(cacheStatus);

  return (
    <aside className="sidebar">
      {/* Launch status (B5) — small, inside App; DicomWebSettings untouched. */}
      {/* Three-mode phase (M2): entry states — launch errors render
          as EntryState (plain-language title + guidance per code);
          loading while a launched study imports; empty when
          nothing is loaded and nothing was launched. */}
      {launchError && (
        <EntryState
          status="error"
          launchErrorCode={launchError.code}
          launchErrorMessage={launchError.error}
          language={language}
        />
      )}
      {launch && importing && !launchError && (
        <EntryState status="loading" studyInstanceUID={launch.studyInstanceUID} language={language} />
      )}
      {studies.length === 0 && !launch && !launchError && !importing && (
        <EntryState status="empty" language={language} />
      )}
      {launch && !launchError && (
        <div className="launch-status">
          <strong>{t(lang, 'sbLaunchedFrom')}</strong>
          <div className="ltr">{t(lang, 'sbStudyLabel')} {launch.studyInstanceUID}</div>
          <div>{t(lang, 'sbTokenNote')}</div>
          {/* B-01: the session limit is visible, never silent. */}
          {launch.expiresAtSeconds ? (
            <div>
              {t(lang, 'sbExpiresAt')}{' '}
              {new Date(launch.expiresAtSeconds * 1000).toLocaleTimeString()}
              {renewalUnavailable
                ? t(lang, 'sbRenewalUnavailable')
                : t(lang, 'sbRenewedAuto')}
            </div>
          ) : (
            <div>{t(lang, 'sbExpiryUnknown')}</div>
          )}
          {renewalStatus && <div>{renewalStatus}</div>}
          {renewalFailure && (
            <div className="import-errors" role="alert">
              <strong>{t(lang, 'sbRenewalFailed')}</strong> {renewalFailure}
            </div>
          )}
        </div>
      )}
      {launchedStudyNotLoaded && (
        <div className="import-errors" role="alert">
          <strong>{t(lang, 'sbLaunchedNotLoaded')}</strong>
          {' '}{tf(lang, 'sbLaunchedNotLoadedBody', { uid: launch!.studyInstanceUID })}
        </div>
      )}
      <StudyBrowser
        studies={visibleStudies}
        selectedStudyUID={selectedStudyUID}
        selectedSeriesUID={selectedSeriesUID}
        onSelectSeries={onSelectSeries}
        onSelectStudy={onSelectStudy}
        studyIndex={studyIndex}
        onPrevStudy={onPrevStudy}
        onNextStudy={onNextStudy}
        language={language}
      />
      <CompareBar
        visibleStudies={visibleStudies}
        selectedStudyUID={selectedStudyUID}
        currentStudyUID={currentStudyUID}
        priorStudyUID={priorStudyUID}
        compareMode={compareMode}
        linkScroll={linkScroll}
        linkWindow={linkWindow}
        syncEligibilityResult={syncEligibilityResult}
        compareRefusal={compareRefusal}
        onChangeCurrent={onChangeCurrent}
        onChangePrior={onChangePrior}
        onChangeLinkScroll={onChangeLinkScroll}
        onChangeLinkWindow={onChangeLinkWindow}
        onStartComparison={onStartComparison}
        onExitComparison={onExitComparison}
        language={language}
      />
      {/* Wave 2 design pass — Design 1 "Study Actions": the visible
          export action, wired to the real PNG export of the active
          viewport (same handler as the inspector's Export panel).
          Labelled honestly "Export PNG": the app has no series-as-
          DICOM/ZIP export, so "Export Series" would pretend. */}
      {onExportPng && (
        <div className="study-actions">
          <div className="study-actions-title">{t(lang, 'sbStudyActions')}</div>
          <button
            type="button"
            onClick={onExportPng}
            disabled={!canExportPng}
            title={canExportPng ? t(lang, 'expDownloadTitle') : t(lang, 'inspExportNoImage')}
          >
            <Icon name="download" />
            <span>{t(lang, 'sbExportPng')}</span>
          </button>
        </div>
      )}
      {importNotice && (
        <p className="panel-note" data-testid="import-notice">
          {importNotice}
        </p>
      )}
      {importErrors.length > 0 && (
        <div className="import-errors">
          <strong>{t(lang, 'sbImportErrors')}</strong>
          <ul>
            {importErrors.slice(0, 10).map((err) => (
              <li key={err}>{err}</li>
            ))}
            {importErrors.length > 10 && <li>{tf(lang, 'sbMore', { n: importErrors.length - 10 })}</li>}
          </ul>
        </div>
      )}
      {importWarnings.length > 0 && (
        <div className="import-warnings">
          <strong>{t(lang, 'sbImportWarnings')}</strong>
          <ul>
            {importWarnings.slice(0, 10).map((warn) => (
              <li key={warn}>{warn}</li>
            ))}
            {importWarnings.length > 10 && <li>{tf(lang, 'sbMore', { n: importWarnings.length - 10 })}</li>}
          </ul>
        </div>
      )}
      {/* Wave 2 design pass — Figma "Session cache" block: label +
          live usage bar + value. The value line renders App's
          cacheStatus string VERBATIM and keeps the legacy
          `cache-status` class: that string is a tested contract —
          R10 asserts "(tracked this session)", cache-eviction parses
          the "Cache … MB / 512 MB" prefix, wave3 parses "heap … MB",
          milestone-f / phase2 parse "· N images". Shortening it to
          "0.1 MB / 512 MB" broke those harnesses (sweep 2026-12-02:
          milestone-f and phase2-remediation died on `.cache-status`).
          Falls back to the plain status line when the usage string
          does not parse. */}
      {cacheUsage ? (
        <div className="cache-block" title={t(lang, 'sbCacheTitle')}>
          <div className="cache-label">{t(lang, 'sbSessionCache')}</div>
          <div className="cache-bar" role="progressbar" aria-valuenow={Math.round(cacheUsage.usedMb)} aria-valuemin={0} aria-valuemax={Math.round(cacheUsage.budgetMb)} aria-label={t(lang, 'sbSessionCache')}>
            <div
              className="cache-bar-fill"
              style={{ width: `${Math.min(100, (cacheUsage.usedMb / cacheUsage.budgetMb) * 100)}%` }}
            />
          </div>
          <div className="cache-value cache-status ltr">
            {cacheStatus}
          </div>
        </div>
      ) : (
        <div className="cache-status" title={t(lang, 'sbCacheTitle')}>
          {cacheStatus || t(lang, 'sbCacheTracked')}
        </div>
      )}
    </aside>
  );
}
