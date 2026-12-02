/**
 * EntryState.tsx — Web Viewer entry states (Three-mode phase, M2).
 *
 * Presentational only: no fetching, no Cornerstone, no persistence, no
 * launch parsing. App.tsx owns the state; this component only renders
 * it, so the coordinator can wire it without touching any logic.
 *
 * States:
 * - `loading` — a launched study is loading. Text only ("Loading
 *   study…"), NO spinner: a spinner implies measurable progress and
 *   there is none to report. The study UID is shown (truncated) so a
 *   user waiting on the wrong study can tell.
 * - `error` — a launch failed. Reuses the launch error codes from
 *   lib/launch.ts (`missing-token`, `missing-study-uid`,
 *   `malformed-study-uid`, `token-expired`, `out-of-scope`) with a
 *   plain-language title + guidance per code. The message defaults to
 *   `launchErrorMessage(code)`; App may pass its own message instead.
 *   Never renders a token (none is ever passed in).
 * - `empty` — no study is loaded and no launch is in flight:
 *   "Import DICOM files or launch from VIARA".
 *
 * ------------------------------------------------------------------
 * INTEGRATION NOTE — coordinator (App.tsx, ~line 2743 sidebar block):
 *
 *   import EntryState from './components/EntryState';
 *
 *   // Replace/augment the existing `launchError` banner with:
 *   {launchError && (
 *     <EntryState status="error" launchErrorCode={launchError.code}
 *       launchErrorMessage={launchError.error} />
 *   )}
 *   // Render while a launched study is awaited (App knows this as
 *   // `launch !== null && visibleStudies.length === 0 && !launchError`,
 *   // i.e. the launched study has not been imported yet — today that
 *   // renders `launchedStudyNotLoaded`; keep that text for the
 *   // "launched but not imported" case and use status="loading" while
 *   // `importing` is true for that study):
 *   {launch && importing && (
 *     <EntryState status="loading" studyInstanceUID={launch.studyInstanceUID} />
 *   )}
 *   // Render when nothing is loaded and nothing was launched:
 *   {studies.length === 0 && !launch && !launchError && !importing && (
 *     <EntryState status="empty" />
 *   )}
 *   The existing `launchedStudyNotLoaded` banner ("Launched study not
 *   loaded — import its DICOM files") stays as-is: it is a different
 *   state from "loading" (nothing is in flight) and from "empty".
 * ------------------------------------------------------------------
 */

import {
  launchErrorMessage,
  type LaunchErrorCode,
} from '../lib/launch';
import { t, tf, type UiLanguage, type UiStringKey } from '../lib/i18n';

export type EntryStatus = 'loading' | 'error' | 'empty';

export interface EntryStateProps {
  status: EntryStatus;
  /** Launch error code (required when status === 'error'). */
  launchErrorCode?: LaunchErrorCode | null;
  /** Plain-language message; defaults to launchErrorMessage(code). */
  launchErrorMessage?: string | null;
  /** Study UID being loaded (shown truncated, loading state only). */
  studyInstanceUID?: string | null;
  /** P2 (v0.2.0) — UI language; optional, defaults to English. */
  language?: UiLanguage;
}

/** Plain-language title + next step per launch error code (i18n keys). */
export const LAUNCH_ERROR_GUIDANCE_KEYS: Record<
  LaunchErrorCode,
  { title: UiStringKey; guidance: UiStringKey }
> = {
  'missing-token': { title: 'entryMissingTokenTitle', guidance: 'entryMissingTokenGuidance' },
  'missing-study-uid': { title: 'entryMissingStudyTitle', guidance: 'entryMissingStudyGuidance' },
  'malformed-study-uid': { title: 'entryMalformedUidTitle', guidance: 'entryMalformedUidGuidance' },
  'token-expired': { title: 'entryTokenExpiredTitle', guidance: 'entryTokenExpiredGuidance' },
  'out-of-scope': { title: 'entryOutOfScopeTitle', guidance: 'entryOutOfScopeGuidance' },
};

/** Plain-language title + next step per launch error code. */
export const LAUNCH_ERROR_GUIDANCE: Record<
  LaunchErrorCode,
  { title: string; guidance: string }
> = {
  'missing-token': {
    title: 'Launch token is missing',
    guidance:
      'Open the study from VIARA so a study-scoped token is issued. If you followed a link, ask the sender for a fresh VIARA launch link.',
  },
  'missing-study-uid': {
    title: 'Study is missing from the launch',
    guidance:
      'The launch link does not name a study. Return to VIARA and open the study from there.',
  },
  'malformed-study-uid': {
    title: 'Study link is not valid',
    guidance:
      'The study identifier in the launch link is not a valid DICOM UID (digits and dots only). Return to VIARA and open the study from there.',
  },
  'token-expired': {
    title: 'Launch has expired',
    guidance:
      'The launch token lasts 10 minutes. Return to VIARA and launch the study again — no study was loaded.',
  },
  'out-of-scope': {
    title: 'Study is outside this launch',
    guidance:
      'A launch token is valid for exactly the study it was issued for. Return to VIARA and launch this study again.',
  },
};

export default function EntryState({
  status,
  launchErrorCode,
  launchErrorMessage: messageProp,
  studyInstanceUID,
  language = 'en',
}: EntryStateProps) {
  const lang: UiLanguage = language;
  if (status === 'loading') {
    return (
      <div className="entry-state" data-testid="entry-state" data-entry-status="loading">
        <div role="status" data-testid="entry-loading">
          <strong>{t(lang, 'entryLoading')}</strong>
          {studyInstanceUID ? (
            <div className="ltr">{t(lang, 'entryStudyLabel')} {studyInstanceUID.slice(0, 24)}…</div>
          ) : null}
          <div className="empty-note">
            {t(lang, 'entryLoadingNote')}
          </div>
        </div>
      </div>
    );
  }

  if (status === 'error') {
    const code = launchErrorCode ?? 'missing-token';
    const guidance = LAUNCH_ERROR_GUIDANCE_KEYS[code];
    const message = messageProp ?? launchErrorMessage(code);
    return (
      <div className="entry-state" data-testid="entry-state" data-entry-status="error">
        <div className="import-errors" role="alert" data-testid="entry-error">
          <strong>{t(lang, guidance.title)}</strong>
          <div>{message}</div>
          <div className="empty-note">{t(lang, guidance.guidance)}</div>
          <div className="empty-note ltr" data-testid="entry-error-code">
            {tf(lang, 'entryLaunchFailed', { code })}
          </div>
        </div>
      </div>
    );
  }

  // status === 'empty'
  return (
    <div className="entry-state" data-testid="entry-state" data-entry-status="empty">
      <div data-testid="entry-empty">
        <strong>{t(lang, 'entryNoStudy')}</strong>
        <p className="empty-note">
          {t(lang, 'entryImportHint')}
        </p>
      </div>
    </div>
  );
}
