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
import type { LaunchErrorCode, LaunchRequest } from '../lib/launch';
import type { SyncEligibility } from '../lib/sync';
import CompareBar from './CompareBar';
import EntryState from './EntryState';
import StudyBrowser from './StudyBrowser';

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
  } = props;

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
        />
      )}
      {launch && importing && !launchError && (
        <EntryState status="loading" studyInstanceUID={launch.studyInstanceUID} />
      )}
      {studies.length === 0 && !launch && !launchError && !importing && (
        <EntryState status="empty" />
      )}
      {launch && !launchError && (
        <div className="launch-status">
          <strong>Launched from VIARA</strong>
          <div className="ltr">Study: {launch.studyInstanceUID}</div>
          <div>Study-scoped token stored for this session only. Only this study can be opened.</div>
          {/* B-01: the session limit is visible, never silent. */}
          {launch.expiresAtSeconds ? (
            <div>
              Session token expires at{' '}
              {new Date(launch.expiresAtSeconds * 1000).toLocaleTimeString()}
              {renewalUnavailable
                ? ' — automatic renewal is not available for this endpoint; return to VIARA to relaunch.'
                : ' — renewed automatically every 8 minutes while this tab stays open.'}
            </div>
          ) : (
            <div>Session expiry is not known here — the gateway decides.</div>
          )}
          {renewalStatus && <div>{renewalStatus}</div>}
          {renewalFailure && (
            <div className="import-errors" role="alert">
              <strong>Session renewal failed.</strong> {renewalFailure}
            </div>
          )}
        </div>
      )}
      {launchedStudyNotLoaded && (
        <div className="import-errors" role="alert">
          <strong>Launched study not loaded.</strong>
          {' '}Study <span className="ltr">{launch!.studyInstanceUID}</span> is
          not among the imported files — import its DICOM files to open it.
          No other study is shown.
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
      />
      {importNotice && (
        <p className="panel-note" data-testid="import-notice">
          {importNotice}
        </p>
      )}
      {importErrors.length > 0 && (
        <div className="import-errors">
          <strong>Some files could not be imported:</strong>
          <ul>
            {importErrors.slice(0, 10).map((err) => (
              <li key={err}>{err}</li>
            ))}
            {importErrors.length > 10 && <li>…and {importErrors.length - 10} more</li>}
          </ul>
        </div>
      )}
      {importWarnings.length > 0 && (
        <div className="import-warnings">
          <strong>Import warnings:</strong>
          <ul>
            {importWarnings.slice(0, 10).map((warn) => (
              <li key={warn}>{warn}</li>
            ))}
            {importWarnings.length > 10 && <li>…and {importWarnings.length - 10} more</li>}
          </ul>
        </div>
      )}
      <div className="cache-status" title="LRU image cache — Milestone F4 (512 MB budget).">
        {cacheStatus || 'Cache 0.0 MB / 512 MB · 0 images (tracked this session)'}
      </div>
    </aside>
  );
}
