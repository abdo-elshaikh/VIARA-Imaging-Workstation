import { useEffect, useRef, useState } from 'react';
import { t, tf, type UiLanguage } from '../lib/i18n';
import {
  DIMSE_ARCHITECTURAL_BOUNDARY,
  DicomWebError,
  DICOMWEB_BASE_URL_KEY,
  DICOMWEB_TOKEN_KEY,
  resolveDicomWebToken,
  searchStudies,
  storeInstances,
  type DicomWebStudy,
} from '../lib/dicomweb';
import { loadRuntimeConfig } from '../lib/runtimeConfig';
import { getLaunchUserId, recordAuditEvent, resolveAuditStore } from '../lib/audit';

type TestState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ok'; studies: DicomWebStudy[] }
  | { status: 'error'; message: string };

/**
 * P4 (v0.2.0) — STOW-RS upload state. `ok` carries the counts the
 * server actually reported (stored vs failed from the Referenced /
 * Failed SOP Sequences), never an assumption that every part landed.
 */
type StowState =
  | { status: 'idle' }
  | { status: 'uploading' }
  | {
      status: 'ok';
      stored: number;
      failed: number;
      unknown: number;
      unattempted: number;
      warningInstances: number;
      cancelled: boolean;
      total: number;
      outcome: string;
      httpStatus: number;
      warning?: string;
    }
  | { status: 'error'; message: string };

export interface DicomWebSettingsProps {
  /**
   * A5-02 / A6-01 — true while a VIARA launch is active. In launched
   * mode the panel must never send a stored settings token or a
   * stored base URL from an earlier context: the scoped launch token
   * goes only to the gateway origin established by the launch
   * (runtime config). Both fields are locked to the launch values.
   */
  launchActive?: boolean;
  /** P2 (v0.2.0) — UI language; optional, defaults to English. */
  language?: UiLanguage;
  /**
   * A3-02 — open a study found by the QIDO-RS search: the parent
   * fetches its instances over WADO-RS (scope-checked, same checks
   * as the launch path) and loads it. Absent when the parent cannot
   * open studies (no Open button is rendered then).
   */
  onOpenStudy?: (
    study: DicomWebStudy,
    baseUrl: string,
    token: string | undefined,
    options: OpenStudyOptions,
  ) => Promise<void>;
}

/**
 * A3-02 / A3-14 / A5-09 — what the panel passes to the parent's
 * open handler: the caller's abort signal (Cancel button) and the
 * retry callback (transient DICOMweb failures are retried with a
 * bounded backoff; each retry is surfaced in the UI + audit log).
 */
export interface OpenStudyOptions {
  signal?: AbortSignal;
  onRetry?: (retryNumber: number, error: DicomWebError) => void;
}

/**
 * DICOMweb settings — real QIDO-RS client (Milestone C5).
 *
 * - Base URL + bearer token only. The token is kept in memory and
 *   sessionStorage only — never localStorage, never hardcoded, never
 *   logged, never put in an error message. The token used for a
 *   request is the VIARA launch token whenever a launch is active —
 *   B-14: the launch token takes precedence over this settings token,
 *   and a successful launch clears the stored settings token
 *   (`clearSettingsToken` in App.tsx), so a lingering staff token
 *   can never be exercised on behalf of a launched (patient) session.
 *   The settings token is used ONLY outside a launched session.
 *   A5-02: in launched mode the panel passes NO explicit token at
 *   all (its mount-time state token is cleared on launch) — the
 *   launch token is read fresh from sessionStorage at call time, so
 *   mount-time state can never outrank it. A6-01: in launched mode
 *   the panel talks only to the gateway origin from runtime config;
 *   a stored base URL from another context is never used, and a
 *   successful launch clears it (`clearStoredBaseUrl` in App.tsx).
 * - "Test connection" performs a REAL QIDO-RS search
 *   (GET {base}/studies via lib/dicomweb.ts `searchStudies`) and shows
 *   the returned study list, or the honest typed error (network /
 *   HTTP status / timeout / malformed). With no server it fails —
 *   that is a correct result, not faked. WADO-RS retrieval lives in
 *   lib/dicomweb.ts (fetchFrame / fetchInstance); no DIMSE, no
 *   Orthanc REST.
 * - Milestone G2: when no base URL is stored yet, the field is prefilled
 *   from the deployment's runtime config.json (see lib/runtimeConfig.ts);
 *   a stored value always wins and a missing config.json changes nothing.
 * - Failures are also written to the local audit log as `error`
 *   events (visible in the Audit log below); an audit write failure
 *   is shown next to the connection error instead of swallowed.
 */
export default function DicomWebSettings({ launchActive = false, onOpenStudy, language = 'en' }: DicomWebSettingsProps) {
  const lang: UiLanguage = language;
  const [baseUrl, setBaseUrl] = useState(
    () => sessionStorage.getItem(DICOMWEB_BASE_URL_KEY) ?? '',
  );
  const [token, setToken] = useState(
    () => sessionStorage.getItem(DICOMWEB_TOKEN_KEY) ?? '',
  );
  // A6-01: the gateway origin the deployment declares (config.json),
  // loaded on mount regardless of any stored base URL — in launched
  // mode this (and only this) is where the launch token may go.
  const [configBaseUrl, setConfigBaseUrl] = useState('');
  const [test, setTest] = useState<TestState>({ status: 'idle' });
  const [auditError, setAuditError] = useState<string | null>(null);
  /**
   * A5-09 — the last transient-failure retry notice for the search
   * ("Retrying… attempt 1/2 (HTTP 503)"). Shown while the search is
   * still running; cleared on a new search.
   */
  const [retryNote, setRetryNote] = useState<string | null>(null);
  /**
   * A3-02 — the study currently being opened (WADO-RS retrieve in
   * progress), its error, and its retry notice. One open at a time:
   * the buttons disable while another open runs.
   */
  const [openingStudyUID, setOpeningStudyUID] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const [openRetryNote, setOpenRetryNote] = useState<string | null>(null);
  /** A3-14 — aborts the in-flight open (Cancel button). */
  const openAbortRef = useRef<AbortController | null>(null);

  /**
   * P4 (v0.2.0) — STOW-RS upload: send locally chosen Part-10 files
   * to the configured PACS. Offered ONLY outside a VIARA launch:
   * a launched session is a study-scoped READ session and the
   * reference gateway answers any DICOMweb write with 405 ("DICOMweb
   * writes are not supported through the viewer proxy"), so the panel
   * must not offer a write there. The patient shell never renders
   * this panel at all. Files are read as bytes and posted with
   * lib/dicomweb.ts `storeInstances`; the result shows the server's
   * own stored/failed counts.
   */
  const stowInputRef = useRef<HTMLInputElement | null>(null);
  const stowAbortRef = useRef<AbortController | null>(null);
  const [stowFiles, setStowFiles] = useState<File[]>([]);
  const [stow, setStow] = useState<StowState>({ status: 'idle' });
  const uploadToPacs = async (): Promise<void> => {
    const base = effectiveBaseUrl().trim().replace(/\/+$/, '');
    if (!base) {
      setStow({ status: 'error', message: 'Enter a DICOMweb base URL first — the upload has nowhere to go.' });
      return;
    }
    if (stowFiles.length === 0) {
      setStow({ status: 'error', message: 'Choose one or more .dcm files first.' });
      return;
    }
    stowAbortRef.current?.abort();
    const controller = new AbortController();
    stowAbortRef.current = controller;
    setStow({ status: 'uploading' });
    try {
      const result = await storeInstances(base, effectiveToken(), stowFiles, {
        signal: controller.signal,
      });
      setStow({
        status: 'ok',
        stored: result.storedCount,
        failed: result.failedCount,
        unknown: result.unknownCount,
        unattempted: result.unattemptedCount ?? 0,
        warningInstances: result.warningInstances ?? 0,
        cancelled: result.cancelled ?? false,
        total: stowFiles.length,
        outcome: result.outcome,
        httpStatus: result.status,
        warning: result.warning,
      });
      void recordAuditEvent(
        resolveAuditStore().adapter,
        result.failedCount > 0 || result.unknownCount > 0 || (result.unattemptedCount ?? 0) > 0 ? 'error' : 'import',
        '',
        `STOW-RS upload to DICOMweb (${result.outcome}, HTTP ${result.status}): stored ${result.storedCount} of ${stowFiles.length} instance(s)` +
          (result.failedCount > 0 ? `, ${result.failedCount} failed` : '') +
          (result.unknownCount > 0 ? `, ${result.unknownCount} unconfirmed` : '') +
          ((result.unattemptedCount ?? 0) > 0 ? `, ${result.unattemptedCount} unattempted` : '') +
          '.',
        getLaunchUserId(),
      );
    } catch (err) {
      const cancelled = controller.signal.aborted || (err instanceof Error && err.message === 'DICOMweb request cancelled.');
      const message = cancelled
        ? t(lang, 'dwStowCancelled')
        : err instanceof DicomWebError
          ? err.kind === 'token-expired'
            ? err.message
            : err.kind === 'http'
              ? `HTTP ${err.status ?? '?'} — the server refused the upload. Check the base URL and token.`
              : err.kind === 'timeout'
                ? 'Upload timed out — the server did not answer within the timeout.'
                : `Upload failed: ${err.message}`
          : `Upload failed: ${err instanceof Error ? err.message : String(err)}.`;
      setStow({ status: 'error', message });
      void recordAuditEvent(
        resolveAuditStore().adapter,
        'error',
        '',
        cancelled
          ? 'STOW-RS upload cancelled by user.'
          : `STOW-RS upload failed: ${err instanceof DicomWebError ? err.kind : 'network'}.`,
        getLaunchUserId(),
      );
    } finally {
      if (stowAbortRef.current === controller) stowAbortRef.current = null;
    }
  };

  /**
   * A5-09 — report a transient-failure retry to the UI and the audit
   * log (the retry itself is performed by the DICOMweb client, with
   * a bounded backoff). The audit event is an `error` event for the
   * failed attempt, not for the final outcome.
   */
  const auditRetry = (retryNumber: number, error: DicomWebError): void => {
    void recordAuditEvent(
      resolveAuditStore().adapter,
      'error',
      '',
      `DICOMweb request failed transiently (${error.kind}${error.status ? ` HTTP ${error.status}` : ''}); retry ${retryNumber} of 2.`,
      getLaunchUserId(),
    );
  };
  const searchRetry = (retryNumber: number, error: DicomWebError): void => {
    setRetryNote(
      `Retrying… attempt ${retryNumber} of 2 (${error.kind}${error.status ? ` HTTP ${error.status}` : ''}) — the server did not answer.`,
    );
    auditRetry(retryNumber, error);
  };
  const openRetry = (retryNumber: number, error: DicomWebError): void => {
    setOpenRetryNote(
      `Retrying… attempt ${retryNumber} of 2 (${error.kind}${error.status ? ` HTTP ${error.status}` : ''}) — the server did not answer.`,
    );
    auditRetry(retryNumber, error);
  };

  const saveBaseUrl = (v: string) => {
    setBaseUrl(v);
    sessionStorage.setItem(DICOMWEB_BASE_URL_KEY, v);
  };

  // Milestone G2 — deployment runtime config: when the operator has not
  // already stored a base URL, prefill it from config.json (served next
  // to index.html; rendered from VIEWER_DICOMWEB_BASE_URL at container
  // start — see lib/runtimeConfig.ts). A missing/invalid config.json is
  // a silent no-op; the field stays empty, exactly as before.
  // A6-01: the config origin is recorded even when a base URL is
  // already stored — launched mode needs it as the only permitted
  // destination for the launch token.
  useEffect(() => {
    let cancelled = false;
    loadRuntimeConfig()
      .then((config) => {
        if (cancelled) return;
        if (config.dicomwebBaseUrl) {
          setConfigBaseUrl(config.dicomwebBaseUrl);
          if (!sessionStorage.getItem(DICOMWEB_BASE_URL_KEY)) {
            saveBaseUrl(config.dicomwebBaseUrl);
          }
        }
      })
      .catch(() => {
        /* config.json is optional — keep the empty field */
      });
    return () => {
      cancelled = true;
    };
    // Runs once on mount; saveBaseUrl is stable enough for this prefill.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A5-02: the panel's mount-time React state is the hole — it was
  // initialised from sessionStorage BEFORE App's launch effect cleared
  // the stored settings token, so a stale staff token survived in
  // state and was passed as the explicit token (outranking the launch
  // token in resolveDicomWebToken). When a launch becomes active the
  // state token is dropped outright; effectiveToken() below never
  // reads it in launched mode either (defence in depth).
  useEffect(() => {
    if (launchActive) setToken('');
  }, [launchActive]);
  const saveToken = (v: string) => {
    setToken(v);
    if (v) {
      sessionStorage.setItem(DICOMWEB_TOKEN_KEY, v);
    } else {
      sessionStorage.removeItem(DICOMWEB_TOKEN_KEY);
    }
  };

  /**
   * Effective token: `resolveDicomWebToken` from lib/dicomweb.ts —
   * the single precedence (explicit, then launch, then settings —
   * B-14) — not a local duplicate, so the two cannot drift apart.
   * A5-02: in launched mode NO explicit token is ever passed — the
   * panel's state token (possibly a stale staff token captured at
   * mount) must not outrank the launch token. The call reads the
   * launch token fresh from sessionStorage at call time, so even a
   * token stored after this panel mounted is honoured.
   */
  const effectiveToken = (): string | undefined =>
    launchActive
      ? resolveDicomWebToken(undefined)
      : resolveDicomWebToken(token || undefined);

  /**
   * A6-01 — the effective base URL: in launched mode the deployment's
   * configured gateway origin ONLY (a stored base URL from another
   * context is never used); outside a launch, the operator's stored
   * value as before.
   */
  const effectiveBaseUrl = (): string =>
    launchActive ? configBaseUrl : baseUrl;

  const testConnection = async () => {
    const base = effectiveBaseUrl().trim().replace(/\/+$/, '');
    if (!base) {
      setTest({
        status: 'error',
        message: launchActive
          ? t(lang, 'dwErrNoLaunchGateway')
          : t(lang, 'dwErrEnterBaseUrl'),
      });
      return;
    }
    setTest({ status: 'loading' });
    setAuditError(null);
    setRetryNote(null);
    try {
      const studies = await searchStudies(base, effectiveToken(), {}, { onRetry: searchRetry });
      setTest({ status: 'ok', studies });
    } catch (err) {
      const message =
        err instanceof DicomWebError
          ? err.kind === 'token-expired'
            ? err.message
            : err.kind === 'http'
              ? tf(lang, 'dwErrHttpStatus', { status: err.status ?? '?' })
              : err.kind === 'timeout'
                ? t(lang, 'dwErrTimeout')
                : err.kind === 'malformed'
                  ? tf(lang, 'dwErrMalformed', { detail: err.message })
                  : tf(lang, 'dwErrConnection', { detail: err.message })
          : tf(lang, 'dwErrConnection', { detail: err instanceof Error ? err.message : String(err) });
      setTest({ status: 'error', message });
      const recorded = await recordAuditEvent(
        resolveAuditStore().adapter,
        'error',
        '',
        `DICOMweb search failed: ${err instanceof DicomWebError ? err.kind : 'network'}.`,
        getLaunchUserId(),
      );
      if (!recorded.ok) setAuditError(recorded.error);
    }
  };

  /**
   * A3-02 — open one search result: fetch its instances over WADO-RS
   * (the parent scope-checks first, then loads through the normal
   * import pipeline) and show the result. A3-14: the open is
   * cancellable — the Cancel button aborts the in-flight fetch and
   * the app is left clean (no partial study shown as loaded).
   */
  const openStudy = async (study: DicomWebStudy): Promise<void> => {
    if (!onOpenStudy || openingStudyUID) return;
    const base = effectiveBaseUrl().trim().replace(/\/+$/, '');
    if (!base) {
      setOpenError(t(lang, 'dwErrOpenNoUrl'));
      return;
    }
    const controller = new AbortController();
    openAbortRef.current = controller;
    setOpeningStudyUID(study.studyInstanceUID);
    setOpenError(null);
    setOpenRetryNote(null);
    try {
      await onOpenStudy(study, base, effectiveToken(), {
        signal: controller.signal,
        onRetry: openRetry,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setOpenError(message);
      void recordAuditEvent(
        resolveAuditStore().adapter,
        'error',
        study.studyInstanceUID,
        `DICOMweb open failed: ${message}`,
        getLaunchUserId(),
      );
    } finally {
      setOpeningStudyUID(null);
      openAbortRef.current = null;
    }
  };

  /** A3-14 — cancel the in-flight study open. */
  const cancelOpen = (): void => {
    openAbortRef.current?.abort();
  };

  return (
    <div className="settings">
      <h2>{t(lang, 'dwTitle')}</h2>
      <p className="panel-note">{t(lang, 'dwPanelNote')}</p>
      <div className="row">
        <label htmlFor="dicomweb-base">{t(lang, 'dwBaseUrl')}</label>
        <input
          id="dicomweb-base"
          type="text"
          className="ltr"
          placeholder="https://pacs.example.org/dicom-web"
          value={launchActive ? configBaseUrl : baseUrl}
          onChange={(e) => saveBaseUrl(e.target.value)}
          disabled={launchActive}
          title={
            launchActive
              ? t(lang, 'dwBaseUrlTitle')
              : undefined
          }
        />
      </div>
      <div className="row">
        <label htmlFor="dicomweb-token">{t(lang, 'dwTokenLabel')}</label>
        <input
          id="dicomweb-token"
          type="password"
          className="ltr"
          placeholder={t(lang, 'dwTokenPh')}
          value={launchActive ? '' : token}
          onChange={(e) => saveToken(e.target.value)}
          disabled={launchActive}
          autoComplete="off"
        />
      </div>
      {/* A4-13: the Test connection button carries a hover tooltip. */}
      <button
        onClick={testConnection}
        disabled={test.status === 'loading'}
        title={t(lang, 'dwTestTitle')}
      >
        {test.status === 'loading' ? t(lang, 'dwSearching') : t(lang, 'dwTestBtn')}
      </button>
      {test.status === 'loading' && <div className="status loading">{t(lang, 'dwContacting' )}</div>}
      {/* A5-09 — a transient failure is retried (bounded, 2 retries);
          the retry is visible while the search is still running. */}
      {test.status === 'loading' && retryNote && (
        <div className="status loading" role="status">
          {retryNote}
        </div>
      )}
      {test.status === 'error' && (
        <div className="status error" role="alert">
          {test.message}
        </div>
      )}
      {auditError && (
        <div className="status error" role="alert">
          {t(lang, 'inspAuditError')} {auditError}
        </div>
      )}
      {test.status === 'ok' && (
        <div className="status ok">
          {test.studies.length === 0
            ? t(lang, 'dwNoStudies')
            : tf(lang, 'dwStudiesFound', { n: test.studies.length })}
          <ul style={{ margin: '6px 0 0', paddingLeft: 16, overflowWrap: 'anywhere' }}>
            {test.studies.map((study) => (
              <li key={study.studyInstanceUID}>
                {study.patientName ?? '—'}
                {study.patientID ? ` (${study.patientID})` : ''}
                {/* P4 (v0.2.0, B-13) — show the issuer the server
                    reports, so a same-PatientID/different-issuer pair
                    is visible as two different patients, not one. */}
                {study.issuerOfPatientID ? ` · ${tf(lang, 'dwIssuerLabel', { issuer: study.issuerOfPatientID })}` : ''}
                {study.studyDate ? ` · ${study.studyDate}` : ''}
                {study.modality ? ` · ${study.modality}` : ''}
                {study.numberOfSeries !== undefined ? ` · ${study.numberOfSeries} series` : ''}
                {study.numberOfInstances !== undefined
                  ? ` · ${tf(lang, 'dwInstanceCount', { n: study.numberOfInstances })}`
                  : ''}
                <br />
                <span className="ltr">{study.studyInstanceUID}</span>
                {/* A3-02 — open a found study: fetch its instances
                    over WADO-RS (scope-checked by the parent) and
                    load it. An out-of-scope or failed open is
                    refused explicitly below, never silently. */}
                {onOpenStudy && (
                  <span>
                    {' '}
                    <button
                      type="button"
                      onClick={() => void openStudy(study)}
                      disabled={openingStudyUID !== null}
                      title={launchActive ? t(lang, 'dwOpenTitleLaunch') : t(lang, 'dwOpenTitle')}
                    >
                      {openingStudyUID === study.studyInstanceUID
                        ? t(lang, 'dwOpening')
                        : t(lang, 'dwOpenStudy')}
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
          {/* A3-14 — cancel the in-flight open; the app is left clean
              (no partial study shown as loaded). */}
          {openingStudyUID && (
            <div className="status loading" role="status">
              {t(lang, 'dwOpeningStudy')}{' '}
              <button type="button" onClick={cancelOpen}>
                {t(lang, 'dwCancelOpening')}
              </button>
            </div>
          )}
          {openRetryNote && (
            <div className="status loading" role="status">
              {openRetryNote}
            </div>
          )}
          {openError && (
            <div className="status error" role="alert">
              {t(lang, 'dwOpenError')} {openError}
            </div>
          )}
        </div>
      )}
      {/* P4 (v0.2.0) — STOW-RS upload. Outside a launch only: a
          launched session is a scoped read session and the reference
          gateway 405s DICOMweb writes, so no upload control is
          rendered while a launch is active. The patient shell never
          renders this panel. */}
      {!launchActive && (
        <div style={{ marginTop: 12 }}>
          <h3>{t(lang, 'dwStowTitle')}</h3>
          <p className="panel-note">
            {t(lang, 'dwStowNote')}
          </p>
          <input
            ref={stowInputRef}
            type="file"
            accept=".dcm,application/dicom"
            multiple
            data-testid="stow-file-input"
            onChange={(e) => {
              setStowFiles(Array.from(e.target.files ?? []));
              setStow({ status: 'idle' });
            }}
          />
          <button
            type="button"
            onClick={() => void uploadToPacs()}
            disabled={stow.status === 'uploading' || stowFiles.length === 0}
            data-testid="stow-upload-button"
            title={t(lang, 'dwStowBtnTitle')}
          >
            {stow.status === 'uploading' ? t(lang, 'dwUploading') : stowFiles.length > 0 ? tf(lang, 'dwUploadFiles', { n: stowFiles.length }) : t(lang, 'dwUpload')}
          </button>
          {stow.status === 'uploading' && (
            <button
              type="button"
              onClick={() => stowAbortRef.current?.abort()}
              data-testid="stow-cancel-button"
              style={{ marginLeft: 6 }}
            >
              {t(lang, 'dwStowCancel')}
            </button>
          )}
          {stow.status === 'ok' && (
            <div
              className={
                stow.outcome === 'unconfirmed' || stow.failed > 0 || stow.unknown > 0 || stow.unattempted > 0 || stow.cancelled
                  ? 'status error'
                  : 'status ok'
              }
              role="status"
              data-testid="stow-result"
            >
              {stow.outcome === 'unconfirmed'
                ? tf(lang, 'dwStowUnconfirmed', { status: stow.httpStatus, u: stow.unknown })
                : (
                  <>
                    {tf(lang, 'dwStored', { s: stow.stored, t: stow.total })}
                    {stow.failed > 0 ? tf(lang, 'dwStoredFailed', { f: stow.failed }) : ''}
                    {stow.unknown > 0 ? tf(lang, 'dwStowUnknownSuffix', { u: stow.unknown }) : stow.failed === 0 && stow.unattempted === 0 ? '.' : ''}
                    {stow.unattempted > 0 ? ` (${stow.unattempted} unattempted)` : ''}
                    {stow.warningInstances > 0 ? ` · ${stow.warningInstances} warning(s)` : ''}
                    {stow.cancelled ? ' [cancelled mid-batch — prior receipts preserved]' : ''}
                  </>
                )}
            </div>
          )}
          {stow.status === 'error' && (
            <div className="status error" role="alert" data-testid="stow-error">
              {stow.message}
            </div>
          )}
        </div>
      )}
      {/* A4-14: the audit log no longer lives here. It is a top-level
          inspector section rendered by App (after the Export panel),
          so it is reachable without scrolling past the DICOMweb
          settings. */}
      <p className="panel-note" data-testid="dimse-boundary-note">
        {DIMSE_ARCHITECTURAL_BOUNDARY}
      </p>
    </div>
  );
}
