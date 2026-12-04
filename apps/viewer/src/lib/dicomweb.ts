/**
 * dicomweb.ts — real DICOMweb client (Milestone C5): QIDO-RS + WADO-RS.
 *
 * - QIDO-RS: GET {base}/studies (+ query params), {base}/studies/{uid}/series,
 *   {base}/studies/{uid}/series/{suid}/instances. Parses the DICOM JSON
 *   model (attributes as { vr, Value: [...] }); a plain-field JSON object
 *   is also accepted as a fallback, but a non-array body or an entry
 *   without a StudyInstanceUID is a malformed-response error, never
 *   silently skipped or faked.
 * - WADO-RS: GET .../instances/{iuid} (application/dicom) and
 *   .../frames/{n} (single-frame octet-stream). Multipart support: when
 *   the server answers multipart/related, the FIRST part is parsed and
 *   returned; multi-part / multi-frame responses beyond the first part
 *   are NOT reassembled — the caller gets the first part only (documented
 *   here, not silently merged).
 * - Auth: the token is sent as `Authorization: Bearer <token>`, resolved
 *   from the explicit argument first, else the LAUNCH token
 *   (sessionStorage `viara.launch.token`) whenever a launch is active,
 *   else the settings token (sessionStorage `viara.dicomweb.token`).
 *   B-14 remediation (2026-12-01): the launch token takes precedence
 *   over the settings token — a lingering staff settings token must
 *   never be exercised on behalf of a launched (patient) session, and
 *   a launched session must not 401 because the wrong credential was
 *   sent. The token is NEVER logged and NEVER included in any error
 *   message or returned object.
 * - Token expiry (H1/G3-4): the launch token's known expiry is stored
 *   alongside it (`viara.launch.token.exp`, see lib/launch.ts) and
 *   re-checked BEFORE every request that sends that token — a request
 *   with an already-expired launch token is refused client-side with a
 *   typed `token-expired` error and never sent. A settings token has no
 *   client-known expiry and an anonymous request has no token, so
 *   neither is pre-checked. An HTTP 401 answer is likewise mapped to
 *   `token-expired` (not a generic `http` error): the gateway is the
 *   authority on whether a token is genuine/expired, and a 401 means
 *   the session is gone — the user must relaunch from VIARA. These
 *   client-side checks are fast-fails only, never a security boundary.
 * - Timeouts: configurable, default 30 s, via AbortController. An abort
 *   caused by the timeout is a typed `timeout` error, not a generic
 *   network error.
 * - Retries (A5-09): transient failures (network errors, HTTP 5xx,
 *   HTTP 429) are retried up to 2 times with a bounded backoff
 *   (200 ms, then 400 ms) and reported through `options.onRetry`;
 *   401/403/404 and other 4xx, timeouts, malformed responses and
 *   expired tokens are never retried.
 * - Cancel (A3-14): `options.signal` (an AbortSignal from a user
 *   Cancel action) aborts the in-flight request — and a backoff wait
 *   — and rejects with a plain `Error('DICOMweb request cancelled.')`,
 *   never retried, so the caller can leave the workspace untouched.
 * - Errors are typed (DicomWebError: kind 'network' | 'http' | 'timeout'
 *   | 'malformed' | 'token-expired', plus HTTP status when known) and always thrown —
 *   never silent, never fake data. No Orthanc REST, no DIMSE.
 * - `fetchImpl` is injectable for tests; the default is global fetch.
 */

import { discardLaunchToken, LAUNCH_TOKEN_EXPIRY_KEY, LAUNCH_TOKEN_KEY } from './launch';
import type { PatientAuthority } from './patientIdentity';

export const DICOMWEB_TOKEN_KEY = 'viara.dicomweb.token';
/**
 * A6-01 — the stored DICOMweb base URL key. It used to live as a
 * private const in DicomWebSettings.tsx; it is exported from here
 * (same string) so the launch-success clear in App.tsx and the panel
 * cannot drift apart. A stored base URL from an earlier context must
 * never receive a launched session's scoped token.
 */
export const DICOMWEB_BASE_URL_KEY = 'viara.dicomweb.baseUrl';
export const DEFAULT_DICOMWEB_TIMEOUT_MS = 30_000;

export type DicomWebErrorKind = 'network' | 'http' | 'timeout' | 'malformed' | 'token-expired';

export class DicomWebError extends Error {
  readonly kind: DicomWebErrorKind;
  /** HTTP status when kind is 'http', otherwise undefined. */
  readonly status?: number;

  constructor(kind: DicomWebErrorKind, message: string, status?: number) {
    super(message);
    this.name = 'DicomWebError';
    this.kind = kind;
    if (status !== undefined) this.status = status;
  }
}

export interface DicomWebStudy {
  studyInstanceUID: string;
  patientName?: string;
  patientID?: string;
  /**
   * P4 (v0.2.0, B-13) — IssuerOfPatientID (0010,0021) as reported by
   * the QIDO-RS server. Part of the patient identity: the same
   * PatientID under different issuers is a different patient. The
   * client must surface it, never drop it — a search result without
   * an issuer is a study whose authority is unknown, not a study
   * with a blank issuer. The opened study's own issuer still comes
   * from the WADO-RS file bytes (dicom.ts reads x00100021); this
   * field is what the server claims before any file is fetched.
   */
  issuerOfPatientID?: string;
  /** Qualified assigning authority from IssuerOfPatientIDQualifiersSequence (0010,0024). */
  patientAuthority?: PatientAuthority;
  studyDate?: string;
  /** First modality in ModalitiesInStudy, when the server reports it. */
  modality?: string;
  modalities?: string[];
  /** Number of Study Related Series (0020,1206). */
  numberOfSeries?: number;
  /** Number of Study Related Instances (0020,1208). */
  numberOfInstances?: number;
}

export interface DicomWebSeries {
  studyInstanceUID: string;
  seriesInstanceUID: string;
  seriesNumber?: number;
  modality?: string;
  seriesDescription?: string;
  numberOfInstances?: number;
}

export interface DicomWebInstance {
  studyInstanceUID: string;
  seriesInstanceUID: string;
  sopInstanceUID: string;
  sopClassUID?: string;
  instanceNumber?: number;
  rows?: number;
  columns?: number;
  numberOfFrames?: number;
}

export interface StudyQuery {
  patientID?: string;
  patientName?: string;
  studyDate?: string;
  modality?: string;
  limit?: number;
  offset?: number;
}

export interface DicomWebOptions {
  /** Timeout in ms. Default 30_000. Must be > 0. */
  timeoutMs?: number;
  /** Injectable fetch (tests). Defaults to global fetch. */
  fetchImpl?: typeof fetch;
  /**
   * Injectable sessionStorage-like store for the launch-token expiry
   * pre-check (tests). Defaults to global sessionStorage when
   * available. Only `getItem` is read, only for the two launch-token
   * keys — the token value is compared, never logged.
   */
  storage?: Pick<Storage, 'getItem'> | null;
  /** Unix time (seconds) to judge the stored expiry against. Defaults to now. Injectable for tests. */
  nowSeconds?: number;
  /**
   * A5-09 — bounded retry of transient failures (network errors,
   * HTTP 5xx, HTTP 429): how many RETRIES after the first attempt.
   * Default 2 (3 attempts total). 0 disables retry. Non-transient
   * failures (401/403/404 and other 4xx, timeouts, malformed
   * responses, expired tokens) are never retried.
   */
  retries?: number;
  /**
   * A5-09 — base backoff between retries in ms (default 200).
   * The delay before retry N is `retryDelayMs * N` (200 ms, then
   * 400 ms at the defaults). Injectable so tests can use 1 ms.
   */
  retryDelayMs?: number;
  /**
   * A5-09 — called before each retry with the 1-based retry number
   * and the error that triggered it, so the UI / audit log can
   * surface the retry instead of failing silently. Never called
   * when the first attempt succeeds or the error is non-transient.
   */
  onRetry?: (retryNumber: number, error: DicomWebError) => void;
  /**
   * A3-14 — external abort signal (user Cancel). When it fires, the
   * in-flight request is aborted and the call rejects with a plain
   * `Error('DICOMweb request cancelled.')` — not a DicomWebError and
   * never retried — so the caller can tell a user cancel apart from
   * a failure and leave the workspace untouched.
   */
  signal?: AbortSignal | null;
}

/** A5-09 — default bounded retry: 2 retries (3 attempts total). */
export const DICOMWEB_MAX_RETRIES = 2;
/** A5-09 — default base backoff between retries (ms); retry N waits base * N. */
export const DICOMWEB_RETRY_BASE_DELAY_MS = 200;

/**
 * A5-09 — is this failure transient (worth one bounded retry)?
 * Transient: a network failure, HTTP 429 (rate-limited), or any HTTP
 * 5xx. Non-transient and NEVER retried: 401/403/404 and other 4xx
 * (retrying an auth or not-found failure cannot help), timeouts (the
 * attempt already consumed the full timeout budget — retrying would
 * triple a 30 s wait), malformed responses, and expired tokens.
 */
export function isRetryableDicomWebError(err: unknown): boolean {
  if (!(err instanceof DicomWebError)) return false;
  if (err.kind === 'network') return true;
  if (err.kind === 'http' && err.status !== undefined) {
    return err.status === 429 || err.status >= 500;
  }
  return false;
}

export type FetchFn = (
  input: string,
  init?: RequestInit,
) => Promise<{ ok: boolean; status: number; statusText: string; headers: { get(name: string): string | null }; text(): Promise<string>; arrayBuffer(): Promise<ArrayBuffer> }>;

function normaliseBaseUrl(baseUrl: string): string {
  const base = baseUrl.trim().replace(/\/+$/, '');
  if (!base) throw new DicomWebError('malformed', 'DICOMweb base URL is empty.');
  return base;
}

/**
 * Resolve the bearer token: explicit argument wins, then the LAUNCH
 * token (a launch is active when one is stored), then the settings
 * token. B-14: the launch token takes precedence whenever a launch
 * is active; the settings token is used only outside launched
 * sessions. Returns undefined when no token exists (anonymous
 * QIDO-RS is allowed by the standard; the server may 401).
 * The token value is never logged.
 */
export function resolveDicomWebToken(
  explicitToken?: string,
  storage?: Pick<Storage, 'getItem'> | null,
): string | undefined {
  if (explicitToken && explicitToken.trim() !== '') return explicitToken.trim();
  const store =
    storage ?? (typeof sessionStorage !== 'undefined' ? sessionStorage : null);
  if (!store) return undefined;
  try {
    const launch = store.getItem(LAUNCH_TOKEN_KEY);
    if (launch) return launch;
    return store.getItem(DICOMWEB_TOKEN_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * B-14 — clear the settings token (sessionStorage `viara.dicomweb.token`).
 * Called when a VIARA launch succeeds (see App.tsx): a lingering staff
 * settings token must not survive into a launched session. Precedence
 * in `resolveDicomWebToken` already makes the launch token win, so
 * this is defence in depth — it also keeps the settings panel from
 * re-offering a stale staff credential after the launch, and it means
 * a later `resolveDicomWebToken` call can never fall back to a staff
 * token if the launch token is discarded. The launch token itself is
 * never touched here. Returns false when no storage is available (or
 * the removal throws); true otherwise, including when no settings
 * token was stored. Never logs a token.
 */
export function clearSettingsToken(
  storage?: Pick<Storage, 'removeItem'> | null,
): boolean {
  const store =
    storage ?? (typeof sessionStorage !== 'undefined' ? sessionStorage : null);
  if (!store) return false;
  try {
    store.removeItem(DICOMWEB_TOKEN_KEY);
    return true;
  } catch {
    return false;
  }
}

/**
 * A6-01 — clear the stored DICOMweb base URL (sessionStorage
 * `viara.dicomweb.baseUrl`). Called when a VIARA launch succeeds
 * (see App.tsx): a base URL stored in an earlier context (another
 * PACS, another centre, or a typo'd/phished origin) must not survive
 * into a launched session, where it would otherwise receive the
 * scoped launch token. The mirror of clearSettingsToken; the launch
 * token itself is never touched here. Returns false when no storage
 * is available (or the removal throws); true otherwise, including
 * when no base URL was stored.
 */
export function clearStoredBaseUrl(
  storage?: Pick<Storage, 'removeItem'> | null,
): boolean {
  const store =
    storage ?? (typeof sessionStorage !== 'undefined' ? sessionStorage : null);
  if (!store) return false;
  try {
    store.removeItem(DICOMWEB_BASE_URL_KEY);
    return true;
  } catch {
    return false;
  }
}

function buildUrl(
  base: string,
  path: string,
  params?: Record<string, string | number | readonly string[] | undefined>,
): string {
  const url = new URL(`${base}${path}`);
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      if (Array.isArray(value)) {
        for (const item of value) {
          if (item !== undefined && item !== '') url.searchParams.append(key, String(item));
        }
      } else if (value !== undefined && value !== '') {
        url.searchParams.set(key, String(value));
      }
    }
  }
  return url.toString();
}

function formatAuthorizationHeader(token: string): string {
  const trimmed = token.trim();
  return /^(Bearer|Basic)\s+/i.test(trimmed) ? trimmed : `Bearer ${trimmed}`;
}

function headersFor(token: string | undefined, accept: string): Record<string, string> {
  const headers: Record<string, string> = { Accept: accept };
  if (token && token.trim() !== '') headers.Authorization = formatAuthorizationHeader(token);
  return headers;
}

/**
 * H1/G3-4 — re-check the stored launch token's expiry BEFORE a
 * DICOMweb request is sent. Applies ONLY when the token about to be
 * sent IS the stored launch token (same value) and a stored expiry
 * exists: a settings token has no client-known expiry, and an
 * anonymous request has no token to check. No expiry stored means
 * "unknown" — the request goes out and the gateway decides (it is
 * the authority). An unreadable store likewise does not block the
 * request. Throws a typed `token-expired` DicomWebError; the token
 * value is never logged or included in the error.
 */
function assertStoredLaunchTokenNotExpired(
  token: string | undefined,
  options: DicomWebOptions,
): void {
  if (!token) return;
  const store =
    options.storage ?? (typeof sessionStorage !== 'undefined' ? sessionStorage : null);
  if (!store) return;
  let storedToken: string | null = null;
  let expRaw: string | null = null;
  try {
    storedToken = store.getItem(LAUNCH_TOKEN_KEY);
    expRaw = store.getItem(LAUNCH_TOKEN_EXPIRY_KEY);
  } catch {
    return; // storage unreadable — do not block the request; gateway decides
  }
  if (!storedToken || storedToken !== token) return;
  const exp = expRaw !== null ? Number(expRaw) : NaN;
  if (!Number.isFinite(exp)) return;
  const nowSeconds = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (nowSeconds >= exp) {
    throw new DicomWebError(
      'token-expired',
      'The VIARA launch token has expired. Return to VIARA and launch the study again.',
    );
  }
}

/**
 * A6-11 — a launch token the gateway rejected (HTTP 401/403) is dead:
 * discard it (token + stored expiry) so it can never be re-sent or
 * survive a reload. Applies ONLY when the token that was just sent IS
 * the stored launch token (same value) — a rejected settings token is
 * left alone (the user entered it; only the launch contract owns the
 * launch token). The discard is best-effort and never blocks the
 * error being reported: a store that cannot be read or written is
 * skipped. The token value is never logged.
 */
function discardRejectedLaunchToken(
  token: string | undefined,
  options: DicomWebOptions,
): void {
  if (!token) return;
  const candidates: Array<Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null | undefined> = [
    options.storage as Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null | undefined,
    typeof sessionStorage !== 'undefined' ? sessionStorage : null,
  ];
  for (const store of candidates) {
    if (!store) continue;
    try {
      if (store.getItem(LAUNCH_TOKEN_KEY) === token) {
        discardLaunchToken({ storage: store });
        return;
      }
    } catch {
      /* unreadable store — try the next candidate */
    }
  }
}

/** A5-09 + A3-14 — one attempt: timeout + typed errors (+ external cancel). Never includes a token in any error. */
async function fetchDicomWebOnce(
  url: string,
  token: string | undefined,
  accept: string,
  options: DicomWebOptions,
): Promise<{ status: number; statusText: string; contentType: string | null; text: () => Promise<string>; arrayBuffer: () => Promise<ArrayBuffer> }> {
  // H1/G3-4: refuse an already-expired launch token before sending.
  assertStoredLaunchTokenNotExpired(token, options);
  const timeoutMs = options.timeoutMs ?? DEFAULT_DICOMWEB_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new DicomWebError('malformed', 'DICOMweb timeout must be a positive number of milliseconds.');
  }
  // A3-14: a user cancel that already fired aborts before sending.
  if (options.signal?.aborted) {
    throw new Error('DICOMweb request cancelled.');
  }
  const fetchFn: FetchFn = (options.fetchImpl as unknown as FetchFn | undefined) ?? (fetch as unknown as FetchFn);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  // A3-14: a user cancel aborts the same controller the timeout uses.
  const onExternalAbort = () => controller.abort();
  options.signal?.addEventListener('abort', onExternalAbort, { once: true });
  let res: Awaited<ReturnType<FetchFn>>;
  try {
    res = await fetchFn(url, {
      method: 'GET',
      headers: headersFor(token, accept),
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      // A3-14: the user cancelled — a plain Error, never retried,
      // so the caller can tell it apart from a failure.
      if (options.signal?.aborted) {
        throw new Error('DICOMweb request cancelled.');
      }
      throw new DicomWebError(
        'timeout',
        `DICOMweb request timed out after ${timeoutMs} ms.`,
      );
    }
    throw new DicomWebError(
      'network',
      `DICOMweb request failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onExternalAbort);
  }
  if (!res.ok) {
    // A6-11: a gateway rejection (401 or 403) of the stored launch
    // token discards that token — a rejected token must not stay in
    // sessionStorage to be re-sent or survive a reload. (The URL
    // fragment was already stripped at launch parse time by
    // settleLaunchAttempt, so nothing lingers in the address bar.)
    if (res.status === 401 || res.status === 403) {
      discardRejectedLaunchToken(token, options);
    }
    // H1/G3-4: a 401 is not a generic HTTP error — it means the
    // bearer token was rejected (expired, revoked, or not accepted).
    // The gateway is the authority; the session is gone and the user
    // must relaunch from VIARA. The token is never in the message.
    if (res.status === 401) {
      throw new DicomWebError(
        'token-expired',
        'DICOMweb server rejected the request (HTTP 401): the token is expired or not accepted. Return to VIARA and launch the study again.',
        res.status,
      );
    }
    throw new DicomWebError(
      'http',
      `DICOMweb server answered HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ''}.`,
      res.status,
    );
  }
  return {
    status: res.status,
    statusText: res.statusText,
    contentType: res.headers.get('content-type'),
    text: () => res.text(),
    arrayBuffer: () => res.arrayBuffer(),
  };
}

/**
 * A5-09 — the retrying wrapper around fetchDicomWebOnce: a transient
 * failure (network error, HTTP 5xx, HTTP 429) is retried up to
 * `options.retries` times (default DICOMWEB_MAX_RETRIES = 2) with a
 * bounded backoff (`retryDelayMs * retryNumber`), and each retry is
 * reported through `options.onRetry` so the UI / audit log can show
 * it. Non-transient failures and user cancels are never retried.
 * Every attempt gets a fresh timeout AbortController (inside
 * fetchDicomWebOnce); the external cancel signal is shared across
 * attempts, so a Cancel during backoff aborts the wait too.
 */
async function fetchDicomWeb(
  url: string,
  token: string | undefined,
  accept: string,
  options: DicomWebOptions,
): Promise<{ status: number; statusText: string; contentType: string | null; text: () => Promise<string>; arrayBuffer: () => Promise<ArrayBuffer> }> {
  const maxRetries = options.retries ?? DICOMWEB_MAX_RETRIES;
  const baseDelayMs = options.retryDelayMs ?? DICOMWEB_RETRY_BASE_DELAY_MS;
  let lastError: unknown = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fetchDicomWebOnce(url, token, accept, options);
    } catch (err) {
      lastError = err;
      if (attempt >= maxRetries || !isRetryableDicomWebError(err)) throw err;
      const retryNumber = attempt + 1;
      options.onRetry?.(retryNumber, err as DicomWebError);
      const delayMs = Math.max(0, baseDelayMs) * retryNumber;
      if (delayMs > 0) {
        // A3-14: a Cancel during the backoff wait aborts it at once.
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            options.signal?.removeEventListener('abort', onAbort);
            resolve();
          }, delayMs);
          const onAbort = () => {
            clearTimeout(timer);
            resolve();
          };
          options.signal?.addEventListener('abort', onAbort, { once: true });
        });
        if (options.signal?.aborted) {
          throw new Error('DICOMweb request cancelled.');
        }
      }
    }
  }
  throw lastError;
}

async function fetchJsonArray(
  url: string,
  token: string | undefined,
  options: DicomWebOptions,
): Promise<unknown[]> {
  const res = await fetchDicomWeb(url, token, 'application/dicom+json', options);
  const text = await res.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new DicomWebError('malformed', 'DICOMweb server returned a response that is not valid JSON.');
  }
  if (!Array.isArray(parsed)) {
    throw new DicomWebError('malformed', 'DICOMweb server returned JSON that is not an array of results.');
  }
  return parsed;
}

// ---- DICOM JSON model parsing -------------------------------------------
// A QIDO-RS entry looks like:
//   { "0020000D": { "vr": "UI", "Value": ["1.2.3..."] },
//     "00100010": { "vr": "PN", "Value": [{ "Alphabetic": "Doe^John" }] } }
// A plain-field fallback ({ StudyInstanceUID: "1.2.3..." }) is accepted
// for lenient servers, but the DICOM JSON model is what is expected.

function jsonValue(entry: Record<string, unknown>, tag: string): unknown[] | undefined {
  const attr = entry[tag] as { Value?: unknown[] } | undefined;
  if (attr && typeof attr === 'object' && Array.isArray(attr.Value)) return attr.Value;
  return undefined;
}

function jsonString(entry: Record<string, unknown>, tag: string, plainKey?: string): string | undefined {
  const values = jsonValue(entry, tag);
  if (values && values.length > 0) {
    const first = values[0];
    if (typeof first === 'string') return first;
    if (first && typeof first === 'object') {
      const person = first as Record<string, unknown>;
      if (typeof person.Alphabetic === 'string') return person.Alphabetic;
      if (typeof person.Ideographic === 'string') return person.Ideographic;
      if (typeof person.Phonetic === 'string') return person.Phonetic;
    }
  }
  if (plainKey) {
    const plain = entry[plainKey];
    if (typeof plain === 'string' && plain !== '') return plain;
  }
  return undefined;
}

function jsonNumber(entry: Record<string, unknown>, tag: string, plainKey?: string): number | undefined {
  const values = jsonValue(entry, tag);
  if (values && values.length > 0) {
    const n = Number(values[0]);
    if (Number.isFinite(n)) return n;
  }
  if (plainKey) {
    const n = Number(entry[plainKey]);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

function jsonStringArray(entry: Record<string, unknown>, tag: string, plainKey?: string): string[] | undefined {
  const values = jsonValue(entry, tag);
  if (values) {
    const strings = values.filter((v): v is string => typeof v === 'string');
    if (strings.length > 0) return strings;
  }
  if (plainKey) {
    const plain = entry[plainKey];
    if (Array.isArray(plain)) {
      const strings = plain.filter((v): v is string => typeof v === 'string');
      if (strings.length > 0) return strings;
    }
  }
  return undefined;
}

function requireStudyUID(entry: unknown, where: string): string {
  if (!entry || typeof entry !== 'object') {
    throw new DicomWebError('malformed', `DICOMweb ${where} entry is not a JSON object.`);
  }
  const rec = entry as Record<string, unknown>;
  const uid = jsonString(rec, '0020000D', 'StudyInstanceUID');
  if (!uid) {
    throw new DicomWebError('malformed', `DICOMweb ${where} entry has no StudyInstanceUID.`);
  }
  return uid;
}

/**
 * QIDO-RS: GET {base}/studies with optional query params.
 * Returns the studies in server order. Throws DicomWebError on any failure.
 */
export async function searchStudies(
  baseUrl: string,
  token: string | undefined,
  query: StudyQuery = {},
  options: DicomWebOptions = {},
): Promise<DicomWebStudy[]> {
  const base = normaliseBaseUrl(baseUrl);
  const url = buildUrl(base, '/studies', {
    PatientID: query.patientID,
    PatientName: query.patientName,
    StudyDate: query.studyDate,
    Modality: query.modality,
    includefield: ['00100021', '00100024', '00201206', '00201208'],
    limit: query.limit,
    offset: query.offset,
  });
  const entries = await fetchJsonArray(url, token, options);
  return entries.map((entry) => {
    const studyUID = requireStudyUID(entry, 'study');
    const rec = entry as Record<string, unknown>;
    const modalities = jsonStringArray(rec, '00080061', 'ModalitiesInStudy');
    const study: DicomWebStudy = { studyInstanceUID: studyUID };
    const patientName = jsonString(rec, '00100010', 'PatientName');
    if (patientName) study.patientName = patientName;
    const patientID = jsonString(rec, '00100020', 'PatientID');
    if (patientID) study.patientID = patientID;
    // P4 (v0.2.0, B-13) — IssuerOfPatientID (0010,0021) + (0010,0024)
    // IssuerOfPatientIDQualifiersSequence. Parsed when present; absent
    // stays absent (never defaulted to '').
    const issuer = jsonString(rec, '00100021', 'IssuerOfPatientID')?.trim() || undefined;
    if (issuer) study.issuerOfPatientID = issuer;
    const qualSeq = jsonValue(rec, '00100024');
    if (qualSeq) {
      if (qualSeq.length !== 1 || !qualSeq[0] || typeof qualSeq[0] !== 'object') {
        study.patientAuthority = { issuer, invalid: true };
      } else {
        const qItem = qualSeq[0] as Record<string, unknown>;
        study.patientAuthority = {
          issuer,
          universalID: jsonString(qItem, '00400032', 'UniversalEntityID')?.trim() || undefined,
          universalIDType: jsonString(qItem, '00400033', 'UniversalEntityIDType')?.trim() || undefined,
          identifierType: jsonString(qItem, '00400035', 'IdentifierTypeCode')?.trim() || undefined,
          invalid: Boolean(jsonValue(qItem, '00400039') || jsonValue(qItem, '0040003A')),
        };
      }
    } else if (issuer) {
      study.patientAuthority = { issuer };
    }
    const studyDate = jsonString(rec, '00080020', 'StudyDate');
    if (studyDate) study.studyDate = studyDate;
    const modality = jsonString(rec, '00080060', 'Modality');
    if (modality) study.modality = modality;
    else if (modalities && modalities.length > 0) study.modality = modalities[0];
    if (modalities) study.modalities = modalities;
    const parseNonNegInt = (n: number | undefined): number | undefined =>
      n !== undefined && Number.isFinite(n) && Number.isInteger(n) && n >= 0 ? n : undefined;
    const seriesCount = parseNonNegInt(jsonNumber(rec, '00201206', 'NumberOfStudyRelatedSeries'));
    if (seriesCount !== undefined) study.numberOfSeries = seriesCount;
    const instanceCount = parseNonNegInt(jsonNumber(rec, '00201208', 'NumberOfStudyRelatedInstances'));
    if (instanceCount !== undefined) study.numberOfInstances = instanceCount;
    return study;
  });
}

/** QIDO-RS: GET {base}/studies/{studyUID}/series. */
export async function listSeries(
  baseUrl: string,
  token: string | undefined,
  studyInstanceUID: string,
  options: DicomWebOptions = {},
): Promise<DicomWebSeries[]> {
  const base = normaliseBaseUrl(baseUrl);
  if (!studyInstanceUID) {
    throw new DicomWebError('malformed', 'listSeries requires a StudyInstanceUID.');
  }
  const url = buildUrl(base, `/studies/${encodeURIComponent(studyInstanceUID)}/series`);
  const entries = await fetchJsonArray(url, token, options);
  return entries.map((entry) => {
    const studyUID = requireStudyUID(entry, 'series');
    const rec = entry as Record<string, unknown>;
    const seriesUID = jsonString(rec, '0020000E', 'SeriesInstanceUID');
    if (!seriesUID) {
      throw new DicomWebError('malformed', 'DICOMweb series entry has no SeriesInstanceUID.');
    }
    const series: DicomWebSeries = { studyInstanceUID: studyUID, seriesInstanceUID: seriesUID };
    const seriesNumber = jsonNumber(rec, '00200011', 'SeriesNumber');
    if (seriesNumber !== undefined) series.seriesNumber = seriesNumber;
    const modality = jsonString(rec, '00080060', 'Modality');
    if (modality) series.modality = modality;
    const description = jsonString(rec, '0008103E', 'SeriesDescription');
    if (description) series.seriesDescription = description;
    const count = jsonNumber(rec, '00201209', 'NumberOfSeriesRelatedInstances');
    if (count !== undefined) series.numberOfInstances = count;
    return series;
  });
}

/** QIDO-RS: GET {base}/studies/{studyUID}/series/{seriesUID}/instances. */
export async function listInstances(
  baseUrl: string,
  token: string | undefined,
  studyInstanceUID: string,
  seriesInstanceUID: string,
  options: DicomWebOptions = {},
): Promise<DicomWebInstance[]> {
  const base = normaliseBaseUrl(baseUrl);
  if (!studyInstanceUID || !seriesInstanceUID) {
    throw new DicomWebError('malformed', 'listInstances requires a StudyInstanceUID and a SeriesInstanceUID.');
  }
  const url = buildUrl(
    base,
    `/studies/${encodeURIComponent(studyInstanceUID)}/series/${encodeURIComponent(seriesInstanceUID)}/instances`,
  );
  const entries = await fetchJsonArray(url, token, options);
  return entries.map((entry) => {
    const studyUID = requireStudyUID(entry, 'instance');
    const rec = entry as Record<string, unknown>;
    const seriesUID = jsonString(rec, '0020000E', 'SeriesInstanceUID');
    if (!seriesUID) {
      throw new DicomWebError('malformed', 'DICOMweb instance entry has no SeriesInstanceUID.');
    }
    const sopUID = jsonString(rec, '00080018', 'SOPInstanceUID');
    if (!sopUID) {
      throw new DicomWebError('malformed', 'DICOMweb instance entry has no SOPInstanceUID.');
    }
    const instance: DicomWebInstance = {
      studyInstanceUID: studyUID,
      seriesInstanceUID: seriesUID,
      sopInstanceUID: sopUID,
    };
    const sopClass = jsonString(rec, '00080016', 'SOPClassUID');
    if (sopClass) instance.sopClassUID = sopClass;
    const instanceNumber = jsonNumber(rec, '00200013', 'InstanceNumber');
    if (instanceNumber !== undefined) instance.instanceNumber = instanceNumber;
    const rows = jsonNumber(rec, '00280010', 'Rows');
    if (rows !== undefined) instance.rows = rows;
    const columns = jsonNumber(rec, '00280011', 'Columns');
    if (columns !== undefined) instance.columns = columns;
    const frames = jsonNumber(rec, '00280008', 'NumberOfFrames');
    if (frames !== undefined) instance.numberOfFrames = frames;
    return instance;
  });
}

// ---- WADO-RS multipart handling -----------------------------------------

function parseMultipartBoundary(contentType: string | null): string | null {
  if (!contentType) return null;
  const match = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType);
  const boundary = (match?.[1] ?? match?.[2] ?? '').trim();
  return boundary === '' ? null : boundary;
}

function indexOfBytes(haystack: Uint8Array, needle: Uint8Array, from = 0): number {
  outer: for (let i = from; i + needle.length <= haystack.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

/**
 * Parse a multipart/related body and return the FIRST part's payload.
 * Only the first part is returned (see header). Throws a malformed
 * error when the boundary is missing or no part can be found.
 */
export function parseMultipartRelatedFirstPart(
  body: ArrayBuffer,
  contentType: string | null,
): ArrayBuffer {
  const boundary = parseMultipartBoundary(contentType);
  if (!boundary) {
    throw new DicomWebError('malformed', 'Multipart DICOMweb response has no boundary in its Content-Type.');
  }
  const bytes = new Uint8Array(body);
  const enc = new TextEncoder();
  const delimiter = enc.encode(`--${boundary}`);
  const start = indexOfBytes(bytes, delimiter);
  if (start < 0) {
    throw new DicomWebError('malformed', 'Multipart DICOMweb response contains no part boundary.');
  }
  // Part headers end at the first blank line (\r\n\r\n) after the delimiter.
  const headerEnd = indexOfBytes(bytes, enc.encode('\r\n\r\n'), start);
  if (headerEnd < 0) {
    throw new DicomWebError('malformed', 'Multipart DICOMweb part has no header terminator.');
  }
  const payloadStart = headerEnd + 4;
  // Part ends at the next delimiter, preceded by \r\n.
  const next = indexOfBytes(bytes, delimiter, payloadStart);
  let payloadEnd = next < 0 ? bytes.length : next;
  if (payloadEnd >= 2 && bytes[payloadEnd - 2] === 13 && bytes[payloadEnd - 1] === 10) {
    payloadEnd -= 2;
  }
  return bytes.slice(payloadStart, payloadEnd).buffer as ArrayBuffer;
}

/** Decode a WADO-RS response body: raw bytes, or the first part when multipart/related. */
function decodeWadoBody(body: ArrayBuffer, contentType: string | null): ArrayBuffer {
  if (contentType && contentType.toLowerCase().includes('multipart/related')) {
    return parseMultipartRelatedFirstPart(body, contentType);
  }
  return body;
}

/**
 * WADO-RS: GET .../instances/{sopUID}/frames/{frame} (1-based frame number).
 * Returns the raw (uncompressed) frame bytes as an ArrayBuffer.
 * A zero-byte body is a malformed error, not an empty frame.
 */
export async function fetchFrame(
  baseUrl: string,
  token: string | undefined,
  studyInstanceUID: string,
  seriesInstanceUID: string,
  sopInstanceUID: string,
  frameNumber: number,
  options: DicomWebOptions = {},
): Promise<ArrayBuffer> {
  const base = normaliseBaseUrl(baseUrl);
  if (!studyInstanceUID || !seriesInstanceUID || !sopInstanceUID) {
    throw new DicomWebError('malformed', 'fetchFrame requires study, series and SOP instance UIDs.');
  }
  if (!Number.isInteger(frameNumber) || frameNumber < 1) {
    throw new DicomWebError('malformed', 'fetchFrame requires a 1-based frame number.');
  }
  const url = buildUrl(
    base,
    `/studies/${encodeURIComponent(studyInstanceUID)}/series/${encodeURIComponent(seriesInstanceUID)}/instances/${encodeURIComponent(sopInstanceUID)}/frames/${frameNumber}`,
  );
  const res = await fetchDicomWeb(
    url,
    token,
    'multipart/related; type=application/octet-stream, application/octet-stream',
    options,
  );
  const body = decodeWadoBody(await res.arrayBuffer(), res.contentType);
  if (body.byteLength === 0) {
    throw new DicomWebError('malformed', 'DICOMweb server returned an empty frame.');
  }
  return body;
}

/**
 * WADO-RS: GET .../instances/{sopUID} — retrieve the whole DICOM
 * instance (application/dicom; multipart/related is decoded to its
 * first part, same rule as fetchFrame). Returns the raw bytes.
 */
export async function fetchInstance(
  baseUrl: string,
  token: string | undefined,
  studyInstanceUID: string,
  seriesInstanceUID: string,
  sopInstanceUID: string,
  options: DicomWebOptions = {},
): Promise<ArrayBuffer> {
  const base = normaliseBaseUrl(baseUrl);
  if (!studyInstanceUID || !seriesInstanceUID || !sopInstanceUID) {
    throw new DicomWebError('malformed', 'fetchInstance requires study, series and SOP instance UIDs.');
  }
  const url = buildUrl(
    base,
    `/studies/${encodeURIComponent(studyInstanceUID)}/series/${encodeURIComponent(seriesInstanceUID)}/instances/${encodeURIComponent(sopInstanceUID)}`,
  );
  const res = await fetchDicomWeb(
    url,
    token,
    'multipart/related; type=application/dicom, application/dicom',
    options,
  );
  const body = decodeWadoBody(await res.arrayBuffer(), res.contentType);
  if (body.byteLength === 0) {
    throw new DicomWebError('malformed', 'DICOMweb server returned an empty instance.');
  }
  return body;
}

// ---- STOW-RS (Store Over the Web) & DIMSE boundary ------------------------

export const DIMSE_ARCHITECTURAL_BOUNDARY =
  'Native DICOM DIMSE (C-ECHO, C-FIND, C-MOVE, C-GET, C-STORE) requires raw TCP/TLS associations unsupported in sandboxed browser/renderer contexts and must terminate at an external PACS DICOMweb (QIDO-RS / WADO-RS / STOW-RS) gateway.' as const;

export const MAX_STOW_INSTANCE_BYTES = 128 * 1024 * 1024;
export const MAX_STOW_TOTAL_BYTES = 512 * 1024 * 1024;
export const DEFAULT_STOW_CHUNK_BYTES = 32 * 1024 * 1024;
export const DEFAULT_STOW_CHUNK_COUNT = 25;

export type StowOutcome = 'stored' | 'partial' | 'failed' | 'unconfirmed' | 'cancelled';

export interface StowFailedInstance {
  sopInstanceUid?: string;
  failureReason?: number;
}

export interface StowResult {
  status: number;
  outcome: StowOutcome;
  storedCount: number;
  failedCount: number;
  unknownCount: number;
  warningInstances?: number;
  unattemptedCount?: number;
  cancelled?: boolean;
  errors?: string[];
  referencedSopUids: string[];
  failedInstances: StowFailedInstance[];
  warning?: string;
  responseJson?: unknown;
}

export interface StowOptions extends DicomWebOptions {
  studyInstanceUID?: string;
  maxInstanceBytes?: number;
  maxTotalBytes?: number;
  maxBatchBytes?: number;
  maxBatchCount?: number;
  onProgress?: (info: { sentInstances: number; totalInstances: number }) => void;
}

export function buildStowMultipartBody(
  instances: readonly Uint8Array[],
  boundary = '----ViaraStowBoundary',
): { body: Uint8Array; contentType: string } {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  for (const dcm of instances) {
    parts.push(
      enc.encode(
        `--${boundary}\r\nContent-Type: application/dicom\r\nContent-Length: ${dcm.byteLength}\r\n\r\n`,
      ),
    );
    parts.push(dcm);
    parts.push(enc.encode('\r\n'));
  }
  parts.push(enc.encode(`--${boundary}--\r\n`));
  const totalLen = parts.reduce((sum, p) => sum + p.byteLength, 0);
  const body = new Uint8Array(totalLen);
  let off = 0;
  for (const p of parts) {
    body.set(p, off);
    off += p.byteLength;
  }
  return {
    body,
    contentType: `multipart/related; type="application/dicom"; boundary="${boundary}"`,
  };
}

function readDicomJsonSequenceItems(value: unknown): Record<string, unknown>[] | undefined {
  if (value === null || typeof value !== 'object') return undefined;
  const seq = (value as { Value?: unknown }).Value;
  if (!Array.isArray(seq)) return undefined;
  return seq.filter((it): it is Record<string, unknown> => it !== null && typeof it === 'object');
}

function readDicomJsonStringAttr(item: Record<string, unknown>, tag: string): string | undefined {
  const raw = item[tag];
  if (typeof raw === 'string') return raw.trim() || undefined;
  const attr = raw as { Value?: unknown } | undefined;
  const v = attr?.Value;
  if (Array.isArray(v) && typeof v[0] === 'string') return v[0].trim() || undefined;
  return undefined;
}

function readDicomJsonIntAttr(item: Record<string, unknown>, tag: string): number | undefined {
  const attr = item[tag] as { Value?: unknown } | undefined;
  const v = attr?.Value;
  if (Array.isArray(v) && v.length > 0) {
    const n = Number(v[0]);
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

async function stowChunkWithTimeoutAndRetries(
  url: string,
  token: string | undefined,
  chunkBytes: readonly Uint8Array[],
  options: StowOptions,
): Promise<{ status: number; statusText: string; responseText: string }> {
  const maxRetries = options.retries ?? DICOMWEB_MAX_RETRIES;
  const baseDelayMs = options.retryDelayMs ?? DICOMWEB_RETRY_BASE_DELAY_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_DICOMWEB_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new DicomWebError('malformed', 'DICOMweb timeout must be a positive number of milliseconds.');
  }
  const fetchFn: FetchFn =
    (options.fetchImpl as unknown as FetchFn | undefined) ?? (fetch as unknown as FetchFn);
  const { body, contentType } = buildStowMultipartBody(chunkBytes);

  let lastError: unknown = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    assertStoredLaunchTokenNotExpired(token, options);
    if (options.signal?.aborted) {
      throw new Error('DICOMweb request cancelled.');
    }
    const headers: Record<string, string> = {
      Accept: 'application/dicom+json, application/json',
      'Content-Type': contentType,
    };
    if (token && token.trim() !== '') {
      headers.Authorization = formatAuthorizationHeader(token);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onExternalAbort = () => controller.abort();
    options.signal?.addEventListener('abort', onExternalAbort, { once: true });

    try {
      const res = await (fetchFn as unknown as (
        input: string,
        init: RequestInit,
      ) => Promise<Awaited<ReturnType<FetchFn>>>)(url, {
        method: 'POST',
        headers,
        body: body.buffer as ArrayBuffer,
        signal: controller.signal,
      });

      if (res.status === 401 || res.status === 403) {
        discardRejectedLaunchToken(token, options);
        if (res.status === 401) {
          throw new DicomWebError('token-expired', 'STOW-RS failed: session expired (HTTP 401).', 401);
        }
        throw new DicomWebError('http', 'STOW-RS upload failed with HTTP 403 (Forbidden).', 403);
      }
      if (res.status < 200 || res.status >= 300) {
        throw new DicomWebError(
          'http',
          `STOW-RS upload failed with HTTP ${res.status} (${res.statusText}).`,
          res.status,
        );
      }

      // Keep the timeout active while reading the response body too.
      const responseText = await res.text();
      return { status: res.status, statusText: res.statusText, responseText };
    } catch (err) {
      let normalized: unknown = err;
      if (err instanceof Error && err.name === 'AbortError') {
        normalized = options.signal?.aborted
          ? new Error('DICOMweb request cancelled.')
          : new DicomWebError('timeout', `STOW-RS request timed out after ${timeoutMs} ms.`);
      } else if (!(err instanceof DicomWebError) && !(err instanceof Error && err.message === 'DICOMweb request cancelled.')) {
        normalized = new DicomWebError(
          'network',
          `STOW-RS request failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      lastError = normalized;
      if (attempt >= maxRetries || !isRetryableDicomWebError(normalized)) {
        throw normalized;
      }
      const retryNumber = attempt + 1;
      options.onRetry?.(retryNumber, normalized as DicomWebError);
      const delayMs = Math.max(0, baseDelayMs) * retryNumber;
      if (delayMs > 0) {
        await new Promise<void>((resolve) => {
          const bt = setTimeout(() => {
            options.signal?.removeEventListener('abort', onBackoffAbort);
            resolve();
          }, delayMs);
          const onBackoffAbort = () => {
            clearTimeout(bt);
            resolve();
          };
          options.signal?.addEventListener('abort', onBackoffAbort, { once: true });
        });
        if (options.signal?.aborted) {
          throw new Error('DICOMweb request cancelled.');
        }
      }
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onExternalAbort);
    }
  }
  throw lastError;
}

/**
 * STOW-RS (IMG-05): POST {base}/studies (or {base}/studies/{studyUID}) with one
 * or more Part-10 payloads in bounded chunks. Never fabricates success on a 2xx
 * response lacking parseable Referenced/Failed SOP Sequences; preserves HTTP 202
 * partial results, unknown counts, cancellation, and response-body timeouts.
 */
export async function storeInstances(
  baseUrl: string,
  token: string | undefined,
  instances: readonly (Uint8Array | File)[],
  options: StowOptions = {},
): Promise<StowResult> {
  const base = normaliseBaseUrl(baseUrl);
  if (instances.length === 0) {
    throw new DicomWebError('malformed', 'storeInstances requires at least one DICOM payload.');
  }
  assertStoredLaunchTokenNotExpired(token, options);
  if (options.signal?.aborted) {
    throw new Error('DICOMweb request cancelled.');
  }

  const maxInstanceBytes = options.maxInstanceBytes ?? MAX_STOW_INSTANCE_BYTES;
  const maxTotalBytes = options.maxTotalBytes ?? MAX_STOW_TOTAL_BYTES;
  const maxBatchBytes = options.maxBatchBytes ?? DEFAULT_STOW_CHUNK_BYTES;
  const maxBatchCount = options.maxBatchCount ?? DEFAULT_STOW_CHUNK_COUNT;

  let totalBytes = 0;
  for (let i = 0; i < instances.length; i++) {
    const item = instances[i]!;
    const sz = item instanceof Uint8Array ? item.byteLength : item.size;
    if (sz === 0) {
      throw new DicomWebError('malformed', `STOW-RS payload #${i + 1} is empty (0 bytes).`);
    }
    if (sz > maxInstanceBytes) {
      throw new DicomWebError(
        'malformed',
        `STOW-RS instance #${i + 1} is ${sz} bytes, exceeding the ${maxInstanceBytes}-byte per-instance limit.`,
      );
    }
    totalBytes += sz;
    if (totalBytes > maxTotalBytes) {
      throw new DicomWebError(
        'malformed',
        `STOW-RS batch exceeds the ${maxTotalBytes}-byte total upload limit.`,
      );
    }
  }

  const chunks: (readonly (Uint8Array | File)[])[] = [];
  let currentChunk: (Uint8Array | File)[] = [];
  let currentChunkBytes = 0;
  for (const item of instances) {
    const sz = item instanceof Uint8Array ? item.byteLength : item.size;
    if (
      currentChunk.length > 0 &&
      (currentChunk.length >= maxBatchCount || currentChunkBytes + sz > maxBatchBytes)
    ) {
      chunks.push(currentChunk);
      currentChunk = [];
      currentChunkBytes = 0;
    }
    currentChunk.push(item);
    currentChunkBytes += sz;
  }
  if (currentChunk.length > 0) chunks.push(currentChunk);

  const pathSuffix = options.studyInstanceUID
    ? `/studies/${encodeURIComponent(options.studyInstanceUID)}`
    : '/studies';
  const url = buildUrl(base, pathSuffix);

  let finalStatus = 200;
  let storedCount = 0;
  let failedCount = 0;
  let unknownCount = 0;
  let warningInstances = 0;
  let unattemptedCount = 0;
  let cancelled = false;
  let duplicateReceiptCount = 0;
  const seenRefSopUids = new Set<string>();
  const referencedSopUids: string[] = [];
  const failedInstances: StowFailedInstance[] = [];
  const warnings: string[] = [];
  const errors: string[] = [];
  let lastJson: unknown;
  let sentInstances = 0;

  for (let chunkIdx = 0; chunkIdx < chunks.length; chunkIdx++) {
    const chunk = chunks[chunkIdx]!;
    if (options.signal?.aborted) {
      if (chunkIdx === 0) {
        throw new Error('DICOMweb request cancelled.');
      }
      cancelled = true;
      unattemptedCount = instances.length - sentInstances;
      warnings.push(
        `STOW-RS upload cancelled after ${sentInstances} instance(s); preserved prior chunk receipts (${unattemptedCount} unattempted).`,
      );
      break;
    }

    const chunkBytes: Uint8Array[] = [];
    for (const item of chunk) {
      if (item instanceof Uint8Array) {
        chunkBytes.push(item);
      } else {
        const ab = await item.arrayBuffer();
        if (options.signal?.aborted) {
          if (chunkIdx === 0) {
            throw new Error('DICOMweb request cancelled.');
          }
          cancelled = true;
          unattemptedCount = instances.length - sentInstances;
          warnings.push(
            `STOW-RS upload cancelled before chunk ${chunkIdx + 1}; preserved prior chunk receipts (${unattemptedCount} unattempted).`,
          );
          break;
        }
        chunkBytes.push(new Uint8Array(ab));
      }
    }
    if (cancelled) break;

    let res: { status: number; responseText: string };
    try {
      res = await stowChunkWithTimeoutAndRetries(url, token, chunkBytes, options);
    } catch (err) {
      const isCancel =
        options.signal?.aborted === true ||
        (err instanceof Error && err.message === 'DICOMweb request cancelled.');
      if (chunkIdx === 0) {
        throw err;
      }
      if (err instanceof DicomWebError && typeof err.status === 'number') {
        finalStatus = err.status;
      }
      if (isCancel) cancelled = true;
      unknownCount += chunk.length;
      unattemptedCount = Math.max(0, instances.length - sentInstances - chunk.length);
      const errMsg = err instanceof Error ? err.message : String(err);
      errors.push(`Chunk ${chunkIdx + 1} failed (${errMsg})`);
      warnings.push(
        `Chunk ${chunkIdx + 1} ${isCancel ? 'cancelled' : 'failed'} (${errMsg}); preserved prior confirmed receipts (${storedCount} stored, ${failedCount} failed, ${unknownCount} unknown, ${unattemptedCount} unattempted).`,
      );
      break;
    }
    finalStatus = res.status;

    let parsedJson: unknown;
    const trimmed = res.responseText.trim();
    if (trimmed.length > 0) {
      try {
        parsedJson = JSON.parse(trimmed);
        lastJson = parsedJson;
      } catch {
        const malMsg = `STOW-RS returned malformed JSON with HTTP ${res.status}.`;
        if (chunkIdx === 0) {
          throw new DicomWebError('malformed', malMsg);
        }
        unknownCount += chunk.length;
        unattemptedCount = Math.max(0, instances.length - sentInstances - chunk.length);
        errors.push(`Chunk ${chunkIdx + 1}: ${malMsg}`);
        warnings.push(
          `Chunk ${chunkIdx + 1} returned malformed JSON; preserved prior confirmed receipts (${unknownCount} unknown, ${unattemptedCount} unattempted).`,
        );
        break;
      }
    }

    if (parsedJson !== null && typeof parsedJson === 'object' && !Array.isArray(parsedJson)) {
      const rec = parsedJson as Record<string, unknown>;
      const refItems = readDicomJsonSequenceItems(rec['00081199']);
      const failItems = readDicomJsonSequenceItems(rec['00081198']);
      const warnItems = readDicomJsonSequenceItems(rec['0008119A']) ?? readDicomJsonSequenceItems(rec['0008119a']);
      if (warnItems && warnItems.length > 0) {
        warningInstances += warnItems.length;
      }
      if (refItems !== undefined || failItems !== undefined) {
        let chunkStored = 0;
        for (const it of refItems ?? []) {
          const uid = readDicomJsonStringAttr(it, '00081155');
          if (uid) {
            if (seenRefSopUids.has(uid)) {
              duplicateReceiptCount++;
              continue;
            }
            seenRefSopUids.add(uid);
            referencedSopUids.push(uid);
          }
          chunkStored++;
        }
        const chunkFailed = failItems?.length ?? 0;
        storedCount += chunkStored;
        failedCount += chunkFailed;
        const unaccounted = Math.max(0, chunk.length - chunkStored - chunkFailed);
        unknownCount += unaccounted;
        if (unaccounted > 0) {
          warnings.push(
            `HTTP ${res.status} reported ${chunkStored} stored and ${chunkFailed} failed out of ${chunk.length} uploaded instances (${unaccounted} unconfirmed).`,
          );
        }
        for (const it of failItems ?? []) {
          failedInstances.push({
            sopInstanceUid: readDicomJsonStringAttr(it, '00081155'),
            failureReason: readDicomJsonIntAttr(it, '00081197'),
          });
        }
      } else {
        unknownCount += chunk.length;
        warnings.push(
          `HTTP ${res.status} JSON lacked ReferencedSOPSequence (0008,1199) and FailedSOPSequence (0008,1198); ${chunk.length} instance(s) unconfirmed.`,
        );
      }
    } else {
      unknownCount += chunk.length;
      warnings.push(
        `HTTP ${res.status} response lacked parseable DICOM+JSON instance details; ${chunk.length} instance(s) unconfirmed.`,
      );
    }

    sentInstances += chunk.length;
    options.onProgress?.({ sentInstances, totalInstances: instances.length });
  }

  if (duplicateReceiptCount > 0) {
    warnings.push(
      `Deduplicated ${duplicateReceiptCount} duplicate ReferencedSOPSequence receipt entry(ies).`,
    );
  }

  let outcome: StowOutcome;
  if (
    !cancelled &&
    storedCount === instances.length &&
    failedCount === 0 &&
    unknownCount === 0 &&
    unattemptedCount === 0
  ) {
    outcome = 'stored';
  } else if (cancelled && storedCount === 0 && failedCount === 0) {
    outcome = 'cancelled';
  } else if (storedCount === 0 && failedCount > 0 && unknownCount === 0 && unattemptedCount === 0) {
    outcome = 'failed';
  } else if (storedCount === 0 && failedCount === 0 && unattemptedCount === 0) {
    outcome = 'unconfirmed';
  } else {
    outcome = 'partial';
  }

  return {
    status: finalStatus,
    outcome,
    storedCount,
    failedCount,
    unknownCount,
    warningInstances,
    unattemptedCount,
    cancelled,
    ...(errors.length > 0 ? { errors } : {}),
    referencedSopUids,
    failedInstances,
    warning: warnings.length > 0 ? warnings.join(' ') : undefined,
    responseJson: lastJson,
  };
}
