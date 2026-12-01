/**
 * audit.ts — local audit log (Milestone C4).
 *
 * Event types: study-opened, measurement-saved, measurement-deleted,
 * key-image-added, key-image-removed, export, import, error.
 *
 * STORAGE — REUSES the persistence workstream's (C1) mechanism, as
 * instructed: the audit log is stored through `PersistenceAdapter`
 * from lib/persistence.ts, resolved by `resolveDefaultAdapter()` —
 * IndexedDB first, localStorage fallback, in-memory only when neither
 * is available. No separate store was invented for audit; the only
 * audit-specific piece is the storage key (`viara.audit.log`) and the
 * JSON-array schema below. The adapter is injectable, so unit tests
 * run against `createMemoryAdapter()` with no browser globals.
 * Because the adapter API is async, all audit I/O functions are
 * async and return explicit results (see below).
 *
 * FAILURE IS VISIBLE, NEVER SILENT: `recordAuditEvent` resolves to
 * `{ ok: false, error }` (and `recordAuditEventOrThrow` rejects) when
 * a write fails — e.g. storage full, storage unavailable, or the
 * stored log is corrupt JSON. Callers MUST surface that error in the
 * UI (AuditLog.tsx shows it). Nothing here swallows a storage
 * exception.
 *
 * USER IDENTITY: the launch contract (lib/launch.ts) carries NO user
 * identity — a LaunchRequest is only { studyInstanceUID,
 * studyInstanceUIDs, token, expiresAtSeconds? }. `getLaunchUserId()` therefore returns null, and events
 * recorded without an explicit userId carry `userId: null`. A user id
 * is NEVER invented from a token, a name, or a PatientID. If VIARA
 * later launches with a real user identity, pass it explicitly to
 * `recordAuditEvent` — do not derive it here.
 *
 * Pure logic + an injectable store: `createAuditEvent`, the filters
 * and `exportAuditJson` are pure; the I/O functions take a
 * PersistenceAdapter. No Cornerstone imports, no DOM access except
 * the guarded `notifyAuditChanged` window event (no-op outside a
 * browser).
 */

import {
  NON_STUDY_KEY_PREFIX,
  resolveDefaultAdapter,
  type PersistenceAdapter,
  type PersistenceBackend,
} from './persistence';
import type { ViewerMode } from './modes';

export type { PersistenceAdapter, PersistenceBackend };

export type AuditEventType =
  | 'study-opened'
  | 'measurement-saved'
  | 'measurement-deleted'
  | 'key-image-added'
  | 'key-image-removed'
  | 'export'
  | 'import'
  | 'error';

export const AUDIT_EVENT_TYPES: readonly AuditEventType[] = [
  'study-opened',
  'measurement-saved',
  'measurement-deleted',
  'key-image-added',
  'key-image-removed',
  'export',
  'import',
  'error',
] as const;

export interface AuditEvent {
  /** Unique id (crypto.randomUUID when available, else a timestamp + counter fallback). */
  id: string;
  /** ISO 8601 timestamp of when the event happened. */
  timestamp: string;
  type: AuditEventType;
  studyInstanceUID: string;
  /** Free-text detail. MUST NOT contain a token or any credential.
   * `recordAuditEvent` redacts obvious credential-like patterns
   * best-effort (see `redactAuditDetail`); callers must still never
   * pass a token or credential in. */
  detail: string;
  /** VIARA user id when a launch identity exists, otherwise null. Never invented. */
  userId: string | null;
  /**
   * AUD-14 (remediation 2026-12-01): structured viewer mode
   * ('web' | 'desktop' | 'patient') the event was recorded in.
   * Replaces the old `[mode:<mode>]` detail prefix — mode attribution
   * is a field now, not string parsing of free text. Optional so
   * older stored events (without it) still read.
   */
  mode?: ViewerMode;
}

/**
 * Storage key for the whole audit log (one JSON array) inside the
 * shared adapter. Built from the persistence module's non-study
 * namespace prefix, so the store's loadAll() (which loads study
 * records only) skips this key instead of trying to deserialise the
 * event array as a study record.
 */
export const AUDIT_STORAGE_KEY = `${NON_STUDY_KEY_PREFIX}audit.log`;

/** Cap: oldest events are dropped past this count (documented, not silent — the cap is a constant). */
export const MAX_AUDIT_EVENTS = 1000;

/**
 * H1/G3-7 — best-effort redaction of obvious credential-like
 * patterns in audit `detail` text before storage. Audit detail is
 * free text and can carry user-pasted annotation text; a credential
 * pasted into an annotation would otherwise land in the audit log
 * and its JSON export.
 *
 * Redacted (value replaced, key/label kept so the event stays
 * readable):
 * - `key=value` / `key: value` for credential-ish keys
 *   (password, api_key, secret, access_token, bearer, …);
 * - JWT-shaped strings (three base64url segments) — required to
 *   contain a letter, so DICOM UIDs (digits + dots only) never match;
 * - long unbroken token-like runs (>= 40 chars, mixed upper/lower/
 *   digit) — a bare pasted token with no key label;
 * - SEC-02 (remediation 2026-12-01): shorter unbroken
 *   letter+digit runs (>= 20 chars, e.g. `hunter2barepassphrase`)
 *   — a bare passphrase with no key label and no token shape. The
 *   run must contain BOTH a letter and a digit and must be unbroken
 *   [A-Za-z0-9] (hyphens/dots break it, so hyphenated IDs and DICOM
 *   UIDs never match).
 *
 * Deliberately NARROW: benign annotation/measurement text
 * ("Saved distance 50.0 mm", "SOP 1.2.840.…", "Opened study: 5
 * image(s) imported.") is unchanged (unit-tested). This is a
 * safety net, not a guarantee — a bare passphrase with no key label,
 * no token shape AND no digit (e.g. a multi-word passphrase) is
 * indistinguishable from ordinary words and can still pass through,
 * so the standing rule remains: do not paste credentials into
 * annotations. The primary SEC-02 control is that free text never
 * reaches audit detail at all: App's `measurementSummary` logs
 * measurement ids + numeric values only, never point labels or text
 * annotation content (see App.tsx).
 */
export function redactAuditDetail(detail: string): string {
  let out = detail;
  // Credential-ish key=value / key: value. The key text is kept, the
  // value (up to whitespace / , / ;) is replaced. Longer key forms
  // (access_token, session_token) precede bare `token` so the whole
  // key is kept in the output.
  out = out.replace(
    /(password|passwd|pwd|api[_-]?key|apikey|secret|client[_-]?secret|access[_-]?token|auth[_-]?token|bearer|session[_-]?token|token)\s*[:=]\s*[^\s,;]+/gi,
    (_match, key: string) => `${key}=[REDACTED]`,
  );
  // Pasted `Authorization: Bearer <token>` header form (no `=`).
  out = out.replace(/(bearer\s+)[^\s,;]+/gi, '$1[REDACTED]');
  // JWT-shaped: three base64url segments, each >= 10 chars, with at
  // least one letter in the whole match (excludes DICOM UIDs).
  out = out.replace(
    /\b[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    (match) => (/[A-Za-z]/.test(match) ? '[REDACTED-TOKEN]' : match),
  );
  // Long unbroken token-like run: >= 40 chars, mixed case + digit.
  out = out.replace(
    /\b(?=[A-Za-z0-9+/=_-]*[a-z])(?=[A-Za-z0-9+/=_-]*[A-Z])(?=[A-Za-z0-9+/=_-]*[0-9])[A-Za-z0-9+/=_-]{40,}\b/g,
    '[REDACTED-TOKEN]',
  );
  // SEC-02: shorter bare passphrase — an unbroken [A-Za-z0-9] run of
  // >= 20 chars containing both a letter and a digit (e.g. the audit
  // repro `hunter2barepassphrase`). Hyphens and dots break the run,
  // so hyphenated IDs ("VIARA-ISO-001") and DICOM UIDs (digits +
  // dots, no letters) never match. A digit-less word passphrase is
  // indistinguishable from ordinary words — accepted residual risk,
  // covered by the no-free-text control in App's measurementSummary.
  out = out.replace(
    /\b(?=[A-Za-z0-9]*[A-Za-z])(?=[A-Za-z0-9]*[0-9])[A-Za-z0-9]{20,}\b/g,
    '[REDACTED-TOKEN]',
  );
  return out;
}

export type AuditResult =
  | { ok: true; event: AuditEvent }
  | { ok: false; error: string };

let fallbackCounter = 0;

function newEventId(): string {
  try {
    const cryptoObj =
      typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
    if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
      return cryptoObj.randomUUID();
    }
  } catch {
    /* fall through to the timestamp fallback */
  }
  fallbackCounter += 1;
  return `audit-${Date.now()}-${fallbackCounter}`;
}

/**
 * The default audit store: the persistence workstream's resolved
 * adapter (IndexedDB → localStorage → memory) plus the backend name
 * so the UI can report honestly which one is in use.
 */
export function resolveAuditStore(): {
  adapter: PersistenceAdapter;
  backend: PersistenceBackend;
} {
  return resolveDefaultAdapter();
}

/**
 * Build an audit event. Pure: no I/O. `userId` defaults to null —
 * callers pass a real identity only when one exists (see header).
 * `mode` is the structured viewer mode (AUD-14); when present it is
 * stored as a field, never folded into `detail`.
 */
export function createAuditEvent(
  type: AuditEventType,
  studyInstanceUID: string,
  detail: string,
  userId: string | null = null,
  now: Date = new Date(),
  mode?: ViewerMode,
): AuditEvent {
  const event: AuditEvent = {
    id: newEventId(),
    timestamp: now.toISOString(),
    type,
    studyInstanceUID,
    detail,
    userId,
  };
  if (mode !== undefined) event.mode = mode;
  return event;
}

/**
 * The launch contract carries no user identity (see header), so there
 * is no launch user id to return. This function exists so the "null
 * unless a launch identity exists" rule is explicit and testable, not
 * an accident of forgetting to fill the field.
 */
export function getLaunchUserId(): string | null {
  return null;
}

function parseStored(raw: string | null): AuditEvent[] | { error: string } {
  if (raw === null || raw === '') return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return { error: 'Stored audit log is corrupt: expected a JSON array.' };
    }
    return parsed as AuditEvent[];
  } catch {
    return { error: 'Stored audit log is corrupt: not valid JSON.' };
  }
}

/** Read all events (oldest first). Returns [] + surfaces the error when the stored log is corrupt. */
export async function readAuditEvents(
  store: PersistenceAdapter | null,
): Promise<{ events: AuditEvent[]; error: string | null }> {
  if (!store) return { events: [], error: 'Audit storage is unavailable in this environment.' };
  let raw: string | null;
  try {
    raw = await store.get(AUDIT_STORAGE_KEY);
  } catch (err) {
    return {
      events: [],
      error: `Audit log could not be read: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  const parsed = parseStored(raw);
  if ('error' in parsed) return { events: [], error: parsed.error };
  return { events: parsed, error: null };
}

function notifyAuditChanged(): void {
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('viara:audit-changed'));
    }
  } catch {
    /* event dispatch is best-effort; the write itself already succeeded */
  }
}

/**
 * Append one event to the log. Resolves to `{ ok: true, event }` on
 * success or `{ ok: false, error }` on ANY failure (unavailable
 * store, corrupt stored log, write exception). Never throws, never
 * swallows: the caller must show the returned error. Events are
 * stored oldest first; past MAX_AUDIT_EVENTS the oldest are dropped.
 */
export async function recordAuditEvent(
  store: PersistenceAdapter | null,
  type: AuditEventType,
  studyInstanceUID: string,
  detail: string,
  userId: string | null = null,
  now: Date = new Date(),
  mode?: ViewerMode,
): Promise<AuditResult> {
  if (!store) {
    return { ok: false, error: 'Audit log could not be written: audit storage is unavailable.' };
  }
  const { events, error } = await readAuditEvents(store);
  if (error) return { ok: false, error: `Audit log could not be written: ${error}` };
  // H1/G3-7: redact obvious credential-like patterns from free-text
  // detail before storage (see redactAuditDetail). The stored event
  // carries the redacted text; the caller's string is untouched.
  const event = createAuditEvent(type, studyInstanceUID, redactAuditDetail(detail), userId, now, mode);
  const next = [...events, event];
  const trimmed = next.length > MAX_AUDIT_EVENTS ? next.slice(next.length - MAX_AUDIT_EVENTS) : next;
  try {
    await store.set(AUDIT_STORAGE_KEY, JSON.stringify(trimmed));
  } catch (err) {
    return {
      ok: false,
      error: `Audit log could not be written: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  notifyAuditChanged();
  return { ok: true, event };
}

/** Rejecting variant for callers that prefer exceptions over result objects. */
export async function recordAuditEventOrThrow(
  store: PersistenceAdapter | null,
  type: AuditEventType,
  studyInstanceUID: string,
  detail: string,
  userId: string | null = null,
  now: Date = new Date(),
  mode?: ViewerMode,
): Promise<AuditEvent> {
  const result = await recordAuditEvent(store, type, studyInstanceUID, detail, userId, now, mode);
  if (!result.ok) throw new Error(result.error);
  return result.event;
}

/** Events for one study, oldest first. */
export function filterAuditEventsByStudy(
  events: AuditEvent[],
  studyInstanceUID: string,
): AuditEvent[] {
  return events.filter((e) => e.studyInstanceUID === studyInstanceUID);
}

/** Events of one type, oldest first. */
export function filterAuditEventsByType(
  events: AuditEvent[],
  type: AuditEventType,
): AuditEvent[] {
  return events.filter((e) => e.type === type);
}

/** AUD-14 — events recorded in one viewer mode (structured `mode` field). */
export function filterAuditEventsByMode(
  events: AuditEvent[],
  mode: ViewerMode,
): AuditEvent[] {
  return events.filter((e) => e.mode === mode);
}

/** Newest first (display order). Does not mutate the input. */
export function sortAuditEventsNewestFirst(events: AuditEvent[]): AuditEvent[] {
  return [...events].sort((a, b) => (a.timestamp < b.timestamp ? 1 : a.timestamp > b.timestamp ? -1 : 0));
}

/** Serialise events as indented JSON. Pure; throws only on unserialisable input (never on real events). */
export function exportAuditJson(events: AuditEvent[]): string {
  return JSON.stringify(events, null, 2);
}

/** Read the stored log and serialise it. Failure is returned, never swallowed. */
export async function exportAuditLog(
  store: PersistenceAdapter | null,
): Promise<{ ok: true; json: string; count: number } | { ok: false; error: string }> {
  const { events, error } = await readAuditEvents(store);
  if (error) return { ok: false, error: `Audit log could not be exported: ${error}` };
  return { ok: true, json: exportAuditJson(events), count: events.length };
}

/** Remove the whole stored log. Failure is returned, never swallowed. */
export async function clearAuditLog(
  store: PersistenceAdapter | null,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!store) {
    return { ok: false, error: 'Audit log could not be cleared: audit storage is unavailable.' };
  }
  try {
    await store.remove(AUDIT_STORAGE_KEY);
  } catch (err) {
    return {
      ok: false,
      error: `Audit log could not be cleared: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  notifyAuditChanged();
  return { ok: true };
}
