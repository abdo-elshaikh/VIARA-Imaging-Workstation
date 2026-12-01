/**
 * launch.ts — VIARA launch contract (Milestone B5).
 *
 * Pure, testable launch parsing. No DOM access except through the
 * explicitly guarded / injectable helpers at the bottom
 * (`stripLaunchFragment`, `storeLaunchToken`, `consumeLaunchToken`).
 *
 * Contract (docs/reverse-engineering/17-system-architecture.md §5.1/§6,
 * docs/reverse-engineering/18-viara-launch-contract.md — Milestone G1,
 * verified by plain reading of the VIARA-RCMS reference):
 * - VIARA launches the viewer with a URL carrying ONLY Study Instance
 *   UID reference(s) plus a short-lived, study-scoped bearer token.
 * - Token arrives in the URL fragment (`#viaraToken=...`) — never in the
 *   query string (query strings are logged by servers/proxies; fragments
 *   are not sent to the server). The reference parent (PacsViewer.jsx)
 *   builds `${OHIF_BASE}/viewer?StudyInstanceUIDs=<comma-joined>&lang=…`
 *   `#viaraToken=<token>&parentOrigin=<origin>`.
 * - Study UIDs arrive in the `StudyInstanceUIDs` query parameter
 *   (comma-separated list; first value is the primary study) or, as a
 *   fallback, in the fragment as `studyUID`. The reference also accepts
 *   the singular `StudyInstanceUID` and `studyUID(s)` query keys.
 * - After a launch attempt the caller MUST strip the fragment from the
 *   URL (`stripLaunchFragment`) — on success AND on failure — and store
 *   the token in sessionStorage under `viara.launch.token` on success
 *   only — NEVER localStorage, NEVER in logs, and NEVER in any error
 *   message / returned object other than the launch itself. Stripping
 *   on failure matters: a rejected token (expired, malformed UID) must
 *   not linger in the address bar (G3). `settleLaunchAttempt` does
 *   both steps for a `LaunchResult` in one call. (The reference OHIF app uses the key `VIARA_viewer_token`;
 *   the key is internal to each app — see doc 18.)
 * - A token is valid for exactly the studies in its scope:
 *   `isStudyInScope` is membership in `studyInstanceUIDs` (the full
 *   comma list from the launch URL, matching the reference token claim
 *   `study_instance_uids: string[]`); there is no "browse all" mode in
 *   launched mode. The reference additionally requires comparison
 *   studies to belong to the same patient — that check lives in the
 *   issuer, not in the launch URL, and is NOT re-derived here.
 *
 * Token expiry: the reference token is a JWT whose lifetime is
 * `min(600, parent staff-login remaining)` seconds
 * (`createViewerSession`, pacsController.js); the fragment carries NO
 * `exp`/`iat` — expiry lives inside the JWT. The viewer therefore
 * fast-fails on, in precedence order: the `exp` claim decoded from
 * the JWT payload itself (read-only, no signature verification —
 * verification is the gateway's job), an `exp` (unix seconds) carried
 * in the fragment (viewer-local extension, kept for tooling, used
 * only when the token carries no JWT `exp` claim), or `iat` +
 * `maxAgeSeconds` (default 600 s, matching the reference lifetime).
 * AUD-13 remediation (2026-12-01): the JWT claim takes precedence
 * over URL-supplied `exp`/`iat` — a caller-supplied URL parameter
 * must never extend a token's lifetime. If none is present the token
 * carries no verifiable expiry here — the PACS / gateway is still
 * the authority and must reject an expired token on first use; this
 * client-side check is a fast-fail only, not a security boundary.
 *
 * Expiry is ALSO stored alongside the token (`viara.launch.token.exp`,
 * unix seconds) when it is known, so DICOMweb requests can re-check
 * it before sending (H1/G3-4 — see `isStoredLaunchTokenExpired` and
 * the pre-request check in lib/dicomweb.ts). The stored expiry is a
 * client-side fast-fail only; the gateway remains the authority.
 *
 * Token renewal: the reference renews every 8 minutes
 * (`POST /api/pacs/viewer-renew`, Bearer + `x-csrf-token`, 15 s
 * timeout, response `{ viewerToken }`; see `renewLaunchToken`).
 * B-01 remediation (2026-12-01): the standalone viewer DOES
 * auto-renew a live VIARA launch — `startLaunchRenewalLoop` below
 * owns the 8-minute timer (VIEWER_RENEW_INTERVAL_MS) for a detached
 * launch (Path A of doc 18 §1.3: the timer runs only when the viewer
 * is detached, `window.parent === window`; this standalone viewer
 * is never the OHIF iframe, so it always owns its own renewal).
 * The loop stops on the first failure (no retry, per the reference);
 * the caller stores the renewed token and shows a visible
 * renewal-failed state. Patient mode does NOT auto-renew: doc 18
 * §1.3 ties renewal to a parent staff session
 * (`parent_session_expires_at`), which a patient launch has no
 * parent for — the patient shell shows the 600 s session limit
 * instead (see App.tsx).
 */

export interface LaunchRequest {
  /** Primary study: the first UID in the launch list. */
  studyInstanceUID: string;
  /**
   * Full scope of the launch: every UID from the comma-separated
   * `StudyInstanceUIDs` list, de-duplicated, order-preserved.
   * Mirrors the reference token claim `study_instance_uids: string[]`
   * (primary study + same-patient comparison studies). `isStudyInScope`
   * is membership in this list — never anything outside it.
   */
  studyInstanceUIDs: string[];
  token: string;
  /**
   * Known client-side expiry of the token (unix seconds), when one
   * could be established at parse time: explicit fragment/query `exp`,
   * the JWT `exp` claim, or `iat` + `maxAgeSeconds`. Absent when the
   * token carries no verifiable expiry — the gateway is the authority
   * then. Stored alongside the token by `storeLaunchToken` (H1/G3-4)
   * so later requests can re-check it; never a security boundary.
   */
  expiresAtSeconds?: number;
}

export type LaunchErrorCode =
  | 'missing-token'
  | 'missing-study-uid'
  | 'malformed-study-uid'
  | 'token-expired'
  | 'out-of-scope';

export type LaunchResult =
  | { ok: true; launch: LaunchRequest }
  | { ok: false; error: string; code: LaunchErrorCode };

/** sessionStorage key for the launch token. NEVER localStorage. */
export const LAUNCH_TOKEN_KEY = 'viara.launch.token';

/**
 * sessionStorage key for the launch token's known expiry (unix
 * seconds, stored as a decimal string). Written by `storeLaunchToken`
 * only when the parsed launch carried a known expiry
 * (`LaunchRequest.expiresAtSeconds`); removed by `discardLaunchToken`
 * and whenever a stored token has no known expiry, so a stale expiry
 * can never outlive its token. NEVER localStorage. Read by
 * `isStoredLaunchTokenExpired` / the DICOMweb pre-request check
 * (H1/G3-4). The value is a timestamp, not a credential.
 */
export const LAUNCH_TOKEN_EXPIRY_KEY = 'viara.launch.token.exp';

/**
 * Reference viewer-token lifetime in seconds: the VIARA gateway mints
 * viewer tokens with `expiresIn: min(600, parentRemaining)` — 600 s
 * maximum, bounded by the parent staff login
 * (`createViewerSession`, backend/src/controllers/pacsController.js).
 * Used as the default `maxAgeSeconds` for the `iat` fast-fail below.
 */
export const VIEWER_TOKEN_LIFETIME_SECONDS = 600;

/** Default token lifetime when judging `iat` without an `exp` (seconds). */
export const DEFAULT_TOKEN_MAX_AGE_SECONDS = VIEWER_TOKEN_LIFETIME_SECONDS;

/**
 * Reference renewal cadence: the OHIF app-config and the VIARA parent
 * both renew every 8 minutes — inside the 600 s token lifetime, so a
 * long reading session never hits expiry mid-study.
 */
export const VIEWER_RENEW_INTERVAL_MS = 8 * 60 * 1000;

/** Reference renewal timeout: `AbortSignal.timeout(15000)` in app-config.js. */
export const VIEWER_RENEW_TIMEOUT_MS = 15_000;

export interface ParseLaunchOptions {
  /** Max token age in seconds when only `iat` is present. Default 300. */
  maxAgeSeconds?: number;
  /** Unix time (seconds) to judge expiry against. Defaults to now. Injectable for tests. */
  nowSeconds?: number;
}

/**
 * DICOM UID syntax (PS3.5 §9.1): dot-separated numeric components,
 * 1–64 characters, no leading/trailing dot, no empty component.
 * Leading zeros inside a component are also rejected (a component is
 * either "0" or starts with a non-zero digit) — that is part of DICOM
 * UID syntax, not just this viewer.
 */
const UID_RE = /^(0|[1-9][0-9]*)(\.(0|[1-9][0-9]*))*$/;

export function isValidStudyUID(uid: string): boolean {
  return uid.length >= 1 && uid.length <= 64 && UID_RE.test(uid);
}

/** Human-readable message for a launch error code. Never contains a token. */
export function launchErrorMessage(code: LaunchErrorCode): string {
  switch (code) {
    case 'missing-token':
      return 'Launch token is missing. Open the study from VIARA so a study-scoped token is issued.';
    case 'missing-study-uid':
      return 'StudyInstanceUID is missing from the launch URL.';
    case 'malformed-study-uid':
      return 'StudyInstanceUID in the launch URL is not a valid DICOM UID (digits and dots only).';
    case 'token-expired':
      return 'Launch token has expired. Return to VIARA and launch the study again.';
    case 'out-of-scope':
      return 'This study is outside the scope of the launch token. A token is valid for exactly one study.';
  }
}

function fail(code: LaunchErrorCode): LaunchResult {
  return { ok: false, error: launchErrorMessage(code), code };
}

function parseParams(raw: string): URLSearchParams {
  return new URLSearchParams(raw.replace(/^[#?]/, ''));
}

/**
 * Read the `exp` (unix seconds) claim out of a JWT payload, if the
 * token looks like a JWT (`header.payload.signature`) and the payload
 * decodes to JSON with a finite numeric `exp`.
 *
 * Read-only fast-fail helper: NO signature verification happens here —
 * the gateway is the only authority on whether the token is genuine.
 * Returns undefined for non-JWT tokens, undecodable payloads, or a
 * payload without a numeric `exp`. Never throws, never logs the token.
 */
export function readJwtExpirySeconds(token: string): number | undefined {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return undefined;
    const payload = parts[1] ?? '';
    if (!payload) return undefined;
    // base64url -> base64; atob is available in browsers and Node 16+.
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const json = atob(padded);
    const decoded = JSON.parse(json) as unknown;
    if (!decoded || typeof decoded !== 'object') return undefined;
    const exp = (decoded as Record<string, unknown>).exp;
    return typeof exp === 'number' && Number.isFinite(exp) ? exp : undefined;
  } catch {
    return undefined;
  }
}

/** Split a comma-separated UID list, trimming and dropping empties. */
function parseStudyUidList(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(',')) {
    const uid = part.trim();
    if (uid !== '' && !seen.has(uid)) {
      seen.add(uid);
      out.push(uid);
    }
  }
  return out;
}

/**
 * Parse a launch from a URL's fragment (`hash`) and query (`search`).
 *
 * Reads (in priority order):
 * - token: fragment `viaraToken` (fallback: fragment `token`)
 * - study UIDs: query `StudyInstanceUIDs` (comma-separated list;
 *   first value is the primary study) — singular `StudyInstanceUID`,
 *   `studyUIDs`, `studyUID` query keys are also accepted, matching the
 *   reference parent (PacsViewer.jsx) and gateway (`getRequestedStudyUids`)
 *   — or fragment `studyUID` / `studyUIDs`
 * - expiry: the JWT `exp` claim inside the token itself FIRST
 *   (AUD-13: a URL `exp` must never extend a token's lifetime), then
 *   fragment/query `exp` (unix seconds), then `iat` + `maxAgeSeconds`
 *
 * NOTE (H1/G3-5): a `baseUrl` launch parameter was parsed here in an
 * earlier revision and removed entirely: it was never consumed by any
 * call site, and if it ever were wired up a crafted launch URL could
 * direct the bearer token to an arbitrary origin. No `baseUrl` field
 * exists on `LaunchRequest` anymore; a `baseUrl` query/fragment
 * parameter, if present, is ignored.
 *
 * Every UID in the list is validated; one malformed entry rejects the
 * whole launch with `malformed-study-uid` rather than silently
 * dropping a study the issuer intended to be in scope.
 *
 * The token value is NEVER included in any error message, log, or
 * returned object other than the successful `launch` itself.
 */
export function parseLaunch(
  input: { hash: string; search: string },
  options: ParseLaunchOptions = {},
): LaunchResult {
  const hash = parseParams(input.hash ?? '');
  const search = parseParams(input.search ?? '');

  const token = (hash.get('viaraToken') ?? hash.get('token') ?? '').trim();
  if (!token) return fail('missing-token');

  const studyParam =
    search.get('StudyInstanceUIDs') ??
    search.get('StudyInstanceUID') ??
    search.get('studyUIDs') ??
    search.get('studyUID') ??
    '';
  const studyRaw = studyParam !== '' ? studyParam : (hash.get('studyUID') ?? hash.get('studyUIDs') ?? '');
  const studyUIDs = parseStudyUidList(studyRaw);
  if (studyUIDs.length === 0) return fail('missing-study-uid');
  if (studyUIDs.some((uid) => !isValidStudyUID(uid))) return fail('malformed-study-uid');
  const studyUID = studyUIDs[0]!;

  const maxAgeSeconds = options.maxAgeSeconds ?? DEFAULT_TOKEN_MAX_AGE_SECONDS;
  const nowSeconds = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const expRaw = hash.get('exp') ?? search.get('exp');
  const iatRaw = hash.get('iat') ?? search.get('iat');
  const expFromParams = expRaw !== null && expRaw !== '' ? Number(expRaw) : NaN;
  const iat = iatRaw !== null && iatRaw !== '' ? Number(iatRaw) : NaN;
  // AUD-13 precedence: the JWT `exp` claim inside the token wins
  // over any URL/fragment `exp` (a URL parameter must never extend a
  // token's lifetime); the URL `exp` is used only when the token
  // carries no JWT claim, then `iat` + maxAge. The JWT read is
  // best-effort: a non-JWT token simply yields no exp and falls
  // through to the URL rules.
  const jwtExp = readJwtExpirySeconds(token);
  const exp = jwtExp !== undefined ? jwtExp : Number.isFinite(expFromParams) ? expFromParams : undefined;
  if (exp !== undefined && nowSeconds >= exp) return fail('token-expired');
  if (exp === undefined && Number.isFinite(iat) && nowSeconds - iat > maxAgeSeconds) {
    return fail('token-expired');
  }

  // H1/G3-4: remember the known expiry on the launch itself so the
  // token store (and later DICOMweb requests) can re-check it. When
  // no exp is known, iat + maxAge is the fallback expiry; when
  // neither is present there is no verifiable expiry and the field
  // stays absent — the gateway is the authority then.
  const expiresAtSeconds =
    exp !== undefined
      ? exp
      : Number.isFinite(iat)
        ? iat + maxAgeSeconds
        : undefined;
  const launch: LaunchRequest = { studyInstanceUID: studyUID, studyInstanceUIDs: studyUIDs, token };
  if (expiresAtSeconds !== undefined) launch.expiresAtSeconds = expiresAtSeconds;
  return { ok: true, launch };
}

/** True when the URL carries any launch parameter at all (token or study UID). */
export function hasLaunchParams(input: { hash: string; search: string }): boolean {
  const hash = parseParams(input.hash ?? '');
  const search = parseParams(input.search ?? '');
  return (
    hash.has('viaraToken') ||
    hash.has('token') ||
    hash.has('studyUID') ||
    hash.has('studyUIDs') ||
    search.has('StudyInstanceUIDs') ||
    search.has('StudyInstanceUID') ||
    search.has('studyUIDs') ||
    search.has('studyUID')
  );
}

/**
 * Scope check: a study is in scope exactly when its UID is a member of
 * the launch's `studyInstanceUIDs` list. Launches built without the
 * list (e.g. older callers) fall back to the single primary UID.
 * There is no "browse all" mode in launched mode, and membership is
 * never widened by patient name, modality, or anything else.
 */
export function isStudyInScope(launch: LaunchRequest, studyUID: string): boolean {
  if (!studyUID) return false;
  const scoped = launch.studyInstanceUIDs ?? [launch.studyInstanceUID];
  return scoped.includes(studyUID);
}

/**
 * H1/G3-8 — split imported studies by launch scope. In standalone
 * mode (`launch` null) everything is in scope and nothing is skipped.
 * In launched mode a study is in scope exactly when
 * `isStudyInScope` says so. Pure (no I/O): the caller decides what
 * to do with each side — App.tsx loads `inScope` into state and
 * refuses `outOfScope` with an explicit error at import.
 */
export function partitionStudiesByScope<T extends { studyInstanceUID: string }>(
  studies: T[],
  launch: LaunchRequest | null,
): { inScope: T[]; outOfScope: T[] } {
  if (!launch) return { inScope: [...studies], outOfScope: [] };
  const inScope: T[] = [];
  const outOfScope: T[] = [];
  for (const study of studies) {
    if (isStudyInScope(launch, study.studyInstanceUID)) inScope.push(study);
    else outOfScope.push(study);
  }
  return { inScope, outOfScope };
}

// ---- viewer-session renewal (reference: POST /api/pacs/viewer-renew) ----

export type LaunchRenewalErrorCode = 'token-expired' | 'renewal-failed';

export type LaunchRenewalResult =
  | { ok: true; token: string }
  | { ok: false; error: string; code: LaunchRenewalErrorCode };

export interface RenewLaunchTokenInput {
  /** Full renewal URL, e.g. `<origin>/api/pacs/viewer-renew`. */
  renewUrl: string;
  /** Current viewer token (sent as `Authorization: Bearer <token>`). */
  token: string;
  /** Optional CSRF token, sent as `x-csrf-token` (reference app-config reads the `csrf_token` cookie). */
  csrfToken?: string;
  /** Request timeout in ms. Default VIEWER_RENEW_TIMEOUT_MS (15 s, as in the reference). */
  timeoutMs?: number;
  /** Injectable fetch (tests). Defaults to global fetch. */
  fetchImpl?: typeof fetch;
}

/**
 * Derive the viewer-renew URL from a DICOMweb base URL: the gateway
 * exposes DICOMweb at `/api/pacs/dicom-web` (legacy alias `/wado`) and
 * renewal at the sibling `/api/pacs/viewer-renew`
 * (backend/src/routes/pacsRoutes.js). Returns null when the base URL
 * does not end in a known gateway root — a non-VIARA PACS has no
 * viewer-renew endpoint the viewer knows about, and renewal must not
 * be attempted against a guessed URL.
 */
export function viewerRenewUrlFromDicomWebBase(baseUrl: string): string | null {
  const base = baseUrl.trim().replace(/\/+$/, '');
  if (!base) return null;
  if (base.endsWith('/dicom-web')) return `${base.slice(0, -'/dicom-web'.length)}/viewer-renew`;
  if (base.endsWith('/wado')) return `${base.slice(0, -'/wado'.length)}/viewer-renew`;
  return null;
}

/**
 * Renew a viewer session against the VIARA gateway
 * (`POST /api/pacs/viewer-renew`, backend/src/controllers/
 * pacsMeasurementsController.js `renewViewerSession`): the gateway
 * re-issues a token with the SAME scope (`study_instance_uids` are
 * copied from the presented token, never widened) and a fresh
 * `min(600, parent remaining)` lifetime, and answers `{ viewerToken }`.
 *
 * Semantics mirror the reference: HTTP 401 means the session is gone
 * (`token-expired` — the caller must send the user back to VIARA to
 * relaunch); any other failure (network, timeout, non-401 status,
 * malformed body, empty `viewerToken`) is `renewal-failed`. The token
 * value is never included in any error. Scheduling is owned by
 * `startLaunchRenewalLoop` (reference cadence: every
 * VIEWER_RENEW_INTERVAL_MS); on success the caller stores the new
 * token via `storeLaunchToken`.
 */
export async function renewLaunchToken(
  input: RenewLaunchTokenInput,
): Promise<LaunchRenewalResult> {
  const renewUrl = input.renewUrl.trim();
  const token = input.token.trim();
  if (!renewUrl || !token) {
    return { ok: false, error: 'Viewer session renewal failed. Return to VIARA and launch the study again.', code: 'renewal-failed' };
  }
  const timeoutMs = input.timeoutMs ?? VIEWER_RENEW_TIMEOUT_MS;
  const fetchFn = input.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    };
    if (input.csrfToken) headers['x-csrf-token'] = input.csrfToken;
    let res: Response;
    try {
      res = await fetchFn(renewUrl, {
        method: 'POST',
        headers,
        signal: controller.signal,
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return { ok: false, error: 'Viewer session renewal timed out. Return to VIARA and launch the study again.', code: 'renewal-failed' };
      }
      return { ok: false, error: 'Viewer session renewal failed. Return to VIARA and launch the study again.', code: 'renewal-failed' };
    }
    if (res.status === 401) {
      return { ok: false, error: launchErrorMessage('token-expired'), code: 'token-expired' };
    }
    if (!res.ok) {
      return { ok: false, error: 'Viewer session renewal failed. Return to VIARA and launch the study again.', code: 'renewal-failed' };
    }
    let data: unknown;
    try {
      data = (await res.json()) as unknown;
    } catch {
      return { ok: false, error: 'Viewer session renewal failed. Return to VIARA and launch the study again.', code: 'renewal-failed' };
    }
    const renewed =
      data && typeof data === 'object'
        ? (data as Record<string, unknown>).viewerToken
        : undefined;
    if (typeof renewed !== 'string' || renewed.trim() === '') {
      return { ok: false, error: 'Viewer session renewal failed. Return to VIARA and launch the study again.', code: 'renewal-failed' };
    }
    return { ok: true, token: renewed.trim() };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Read the `csrf_token` cookie (the reference app-config reads the
 * same cookie and sends it as `x-csrf-token` on renewal). Returns
 * undefined when there is no cookie store (tests / non-browser) or
 * no such cookie. Never throws; the value is a CSRF token, not a
 * credential, and is only ever sent to the renewal endpoint.
 */
export function readCsrfTokenFromCookie(
  cookie?: string,
): string | undefined {
  try {
    const raw =
      cookie ??
      (typeof document !== 'undefined' ? document.cookie : '');
    if (!raw) return undefined;
    for (const part of raw.split(';')) {
      const [name, ...rest] = part.trim().split('=');
      if (name === 'csrf_token') {
        const value = rest.join('=').trim();
        return value === '' ? undefined : decodeURIComponent(value);
      }
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export interface LaunchRenewalLoopOptions {
  /** Full renewal URL, e.g. `<origin>/api/pacs/viewer-renew`. */
  renewUrl: string;
  /** Current viewer token at each tick (read fresh — the token rotates). */
  getToken: () => string | undefined;
  /** CSRF token at each tick, when one is available. */
  getCsrfToken?: () => string | undefined;
  /** Called on every successful renewal, with the new token and its
   * known expiry (JWT `exp` when the renewed token carries one, else
   * now + VIEWER_TOKEN_LIFETIME_SECONDS). The caller MUST store the
   * new token + expiry (storeLaunchToken) before the old one dies. */
  onRenewed: (token: string, expiresAtSeconds: number) => void;
  /** Called on the first failure, then the loop STOPS (no retry, per
   * the reference). `token-expired` means the session is gone
   * (relaunch); `renewal-failed` means the session will die at its
   * stored expiry — the caller must show this visibly. */
  onFailed: (error: string, code: LaunchRenewalErrorCode) => void;
  /** Renewal cadence. Default VIEWER_RENEW_INTERVAL_MS (8 min). */
  intervalMs?: number;
  /** Injectable renew implementation (tests). Defaults to renewLaunchToken. */
  renewFn?: (input: RenewLaunchTokenInput) => Promise<LaunchRenewalResult>;
  /** Injectable timers (tests). Defaults to the globals. */
  setIntervalFn?: typeof setInterval;
  clearIntervalFn?: typeof clearInterval;
  /** Injectable clock (tests). Defaults to Date.now. */
  nowSecondsFn?: () => number;
}

/**
 * B-01 — own the 8-minute renewal timer for a live VIARA launch.
 * Returns a `stop()` function; the caller must call it when the
 * launch ends (close-study / unmount / token discarded). The first
 * renewal fires after `intervalMs`, never immediately. A tick with
 * no current token stops the loop silently (nothing left to renew).
 * The renewed token's scope is whatever the gateway re-issued — the
 * gateway copies the scope verbatim (doc 18 §1.3); this loop never
 * widens it, and the caller re-validates scope through the normal
 * launch path (storeLaunchToken + isStudyInScope) on renewal.
 */
export function startLaunchRenewalLoop(
  options: LaunchRenewalLoopOptions,
): () => void {
  const intervalMs = options.intervalMs ?? VIEWER_RENEW_INTERVAL_MS;
  const renewFn = options.renewFn ?? renewLaunchToken;
  const setIntervalFn = options.setIntervalFn ?? setInterval;
  const clearIntervalFn = options.clearIntervalFn ?? clearInterval;
  const nowSecondsFn =
    options.nowSecondsFn ?? (() => Math.floor(Date.now() / 1000));
  let stopped = false;
  const timer = setIntervalFn(() => {
    if (stopped) return;
    const token = options.getToken();
    if (!token) {
      stop();
      return;
    }
    void renewFn({
      renewUrl: options.renewUrl,
      token,
      csrfToken: options.getCsrfToken?.(),
    }).then((result) => {
      if (stopped) return;
      if (result.ok) {
        const jwtExp = readJwtExpirySeconds(result.token);
        const expiresAtSeconds =
          jwtExp ?? nowSecondsFn() + VIEWER_TOKEN_LIFETIME_SECONDS;
        options.onRenewed(result.token, expiresAtSeconds);
      } else {
        stop();
        options.onFailed(result.error, result.code);
      }
    });
  }, intervalMs);
  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    clearIntervalFn(timer);
  };
  return stop;
}

// ---- browser side-effects (guarded / injectable) ------------------------

export interface LaunchSideEffects {
  /** Defaults to global sessionStorage when available. */
  storage?: Pick<Storage, 'setItem' | 'removeItem'> | null;
  /** Defaults to global history when available. */
  history?: Pick<History, 'replaceState'> | null;
  /** Defaults to global location when available; used to rebuild the URL without the fragment. */
  location?: Pick<Location, 'pathname' | 'search'> | null;
}

/**
 * Strip the launch fragment from the address bar (history.replaceState,
 * no navigation, no reload) so the token never lingers in the URL.
 * Safe to call anywhere: a no-op when there is no browser history
 * (tests, SSR). The replacement URL is pathname + search only — the
 * token is never written into it.
 */
export function stripLaunchFragment(deps: LaunchSideEffects = {}): void {
  const historyObj =
    deps.history ?? (typeof history !== 'undefined' ? history : null);
  if (!historyObj) return;
  const locationObj =
    deps.location ?? (typeof window !== 'undefined' ? window.location : null);
  const url = locationObj ? `${locationObj.pathname}${locationObj.search}` : '';
  try {
    historyObj.replaceState(null, '', url);
  } catch {
    /* history unavailable (e.g. sandboxed iframe) — token stays out of storage regardless */
  }
}

/**
 * Store the launch token in sessionStorage under `viara.launch.token`.
 * NEVER localStorage. When the launch carries a known expiry
 * (`expiresAtSeconds`, H1/G3-4) it is stored alongside under
 * `viara.launch.token.exp` so later requests can re-check it; when
 * the launch has no known expiry any stale stored expiry is removed,
 * so an expiry can never outlive its token. Returns false when no
 * storage is available. The token value itself is never logged.
 */
export function storeLaunchToken(
  launch: LaunchRequest,
  deps: LaunchSideEffects = {},
): boolean {
  const storage =
    deps.storage ??
    (typeof sessionStorage !== 'undefined' ? sessionStorage : null);
  if (!storage) return false;
  try {
    storage.setItem(LAUNCH_TOKEN_KEY, launch.token);
    if (launch.expiresAtSeconds !== undefined) {
      storage.setItem(LAUNCH_TOKEN_EXPIRY_KEY, String(launch.expiresAtSeconds));
    } else {
      storage.removeItem(LAUNCH_TOKEN_EXPIRY_KEY);
    }
    return true;
  } catch {
    return false;
  }
}

/** Discard the launch token (e.g. on close-study) — and its stored expiry with it. Returns false when no storage is available. */
export function discardLaunchToken(deps: LaunchSideEffects = {}): boolean {
  const storage =
    deps.storage ??
    (typeof sessionStorage !== 'undefined' ? sessionStorage : null);
  if (!storage) return false;
  try {
    storage.removeItem(LAUNCH_TOKEN_KEY);
    storage.removeItem(LAUNCH_TOKEN_EXPIRY_KEY);
    return true;
  } catch {
    return false;
  }
}

/**
 * Read the stored launch-token expiry (unix seconds), if one was
 * stored with the token. Returns undefined when no expiry is stored
 * or it is not a finite number — "unknown", not "expired": the
 * gateway is the authority then. Never returns or logs the token.
 */
export function readStoredLaunchTokenExpirySeconds(
  storage?: Pick<Storage, 'getItem'> | null,
): number | undefined {
  const store =
    storage ?? (typeof sessionStorage !== 'undefined' ? sessionStorage : null);
  if (!store) return undefined;
  try {
    const raw = store.getItem(LAUNCH_TOKEN_EXPIRY_KEY);
    if (raw === null) return undefined;
    const exp = Number(raw);
    return Number.isFinite(exp) ? exp : undefined;
  } catch {
    return undefined;
  }
}

/**
 * H1/G3-4 — is the stored launch token expired, by its stored
 * expiry? True only when a finite expiry is stored AND now is at or
 * past it. False when no expiry is stored (unknown — the gateway
 * decides), when no token is stored, or when storage is unreadable.
 * Injectable storage / clock for tests; defaults to sessionStorage
 * and the current time. Never logs the token.
 */
export function isStoredLaunchTokenExpired(
  storage?: Pick<Storage, 'getItem'> | null,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): boolean {
  const exp = readStoredLaunchTokenExpirySeconds(storage);
  return exp !== undefined && nowSeconds >= exp;
}

/**
 * Consume a successfully parsed launch: store its token in sessionStorage
 * and strip the fragment from the URL. Call exactly once, immediately
 * after `parseLaunch` succeeds, before any DICOMweb request.
 * Returns true when the token was stored.
 */
export function consumeLaunchToken(
  launch: LaunchRequest,
  deps: LaunchSideEffects = {},
): boolean {
  const stored = storeLaunchToken(launch, deps);
  stripLaunchFragment(deps);
  return stored;
}

/**
 * Settle a launch attempt (G3): on success store the token and strip
 * the fragment (`consumeLaunchToken`); on failure strip the fragment
 * WITHOUT storing anything. A failed launch — expired token,
 * malformed UID, missing study — must not leave the token in the
 * address-bar fragment: before this fix the fragment was stripped
 * only on success, so a rejected token lingered in the URL (visible
 * in the address bar and browser history, copyable / shareable by
 * the user). Fragments are never sent to the server, but a lingering
 * token in the URL is still a leak. Returns true only when the token
 * was stored.
 */
export function settleLaunchAttempt(
  result: LaunchResult,
  deps: LaunchSideEffects = {},
): boolean {
  if (result.ok) return consumeLaunchToken(result.launch, deps);
  stripLaunchFragment(deps);
  return false;
}

/**
 * Parse a launch from the current browser URL, if one is present.
 * Returns `{ ok: false, code: 'missing-token', ... }` when there is no
 * browser location (tests / non-browser runtimes) — callers should first
 * check `hasLaunchParams` when they need to distinguish "no launch
 * attempted" from "launch attempted and invalid".
 */
export function parseLaunchFromCurrentUrl(
  options: ParseLaunchOptions = {},
): LaunchResult {
  if (typeof window === 'undefined') return fail('missing-token');
  return parseLaunch(
    { hash: window.location.hash, search: window.location.search },
    options,
  );
}
