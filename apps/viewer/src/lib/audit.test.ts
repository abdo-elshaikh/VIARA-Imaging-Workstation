import { describe, expect, it } from 'vitest';
import {
  AUDIT_STORAGE_KEY,
  clearAuditLog,
  createAuditEvent,
  exportAuditJson,
  exportAuditLog,
  filterAuditEventsByMode,
  filterAuditEventsByStudy,
  filterAuditEventsByType,
  getLaunchUserId,
  readAuditEvents,
  recordAuditEvent,
  recordAuditEventOrThrow,
  redactAuditDetail,
  sortAuditEventsNewestFirst,
  type AuditEvent,
} from './audit';
import {
  createMemoryAdapter,
  createPersistenceStore,
  emptyStudyData,
  type PersistenceAdapter,
} from './persistence';

/** In-memory adapter from the persistence workstream: no browser globals touched. */
function memoryStore(initial?: string): PersistenceAdapter {
  const initialMap = new Map<string, string>();
  if (initial !== undefined) initialMap.set(AUDIT_STORAGE_KEY, initial);
  return createMemoryAdapter(initialMap);
}

/** An adapter whose writes always fail — simulates storage-full / unavailable storage. */
function failingStore(): PersistenceAdapter {
  return {
    get: async () => null,
    set: async () => {
      throw new Error('QuotaExceededError: storage full');
    },
    remove: async () => {},
    keys: async () => [],
  };
}

const STUDY_A = '1.2.3.4.5.100';
const STUDY_B = '1.2.3.4.5.200';
const T0 = new Date('2026-12-01T00:00:00.000Z');
const T1 = new Date('2026-12-01T00:01:00.000Z');
const T2 = new Date('2026-12-01T00:02:00.000Z');

describe('audit event creation', () => {
  it('creates an event with all required fields and an ISO timestamp', () => {
    const event = createAuditEvent('study-opened', STUDY_A, 'Opened from study browser', null, T0);
    expect(event.type).toBe('study-opened');
    expect(event.studyInstanceUID).toBe(STUDY_A);
    expect(event.detail).toBe('Opened from study browser');
    expect(event.timestamp).toBe('2026-12-01T00:00:00.000Z');
    expect(event.id).toBeTruthy();
    expect(event.userId).toBeNull();
  });

  it('creates distinct ids for distinct events', () => {
    const a = createAuditEvent('import', STUDY_A, 'a');
    const b = createAuditEvent('import', STUDY_A, 'b');
    expect(a.id).not.toBe(b.id);
  });

  it('never invents a user id: no launch identity exists in the launch contract', async () => {
    expect(getLaunchUserId()).toBeNull();
    const event = createAuditEvent('study-opened', STUDY_A, 'opened');
    expect(event.userId).toBeNull();
    const recorded = await recordAuditEvent(memoryStore(), 'study-opened', STUDY_A, 'opened');
    expect(recorded.ok).toBe(true);
    if (recorded.ok) expect(recorded.event.userId).toBeNull();
  });

  it('keeps an explicitly passed user id, and only then', () => {
    const event = createAuditEvent('export', STUDY_A, 'exported log', 'user-42', T0);
    expect(event.userId).toBe('user-42');
  });

  it('AUD-14: records the viewer mode as a structured field, not a detail prefix', async () => {
    const event = createAuditEvent('study-opened', STUDY_A, 'Opened from study browser', null, T0, 'patient');
    expect(event.mode).toBe('patient');
    expect(event.detail).not.toContain('[mode:');
    const store = memoryStore();
    const recorded = await recordAuditEvent(store, 'import', STUDY_A, 'imported 5 files', null, T0, 'web');
    expect(recorded.ok).toBe(true);
    if (recorded.ok) {
      expect(recorded.event.mode).toBe('web');
      expect(recorded.event.detail).toBe('imported 5 files');
    }
    const { events } = await readAuditEvents(store);
    expect(events[0]?.mode).toBe('web');
  });

  it('AUD-14: filters events by structured mode', async () => {
    const store = memoryStore();
    await recordAuditEvent(store, 'import', STUDY_A, 'web import', null, T0, 'web');
    await recordAuditEvent(store, 'import', STUDY_A, 'patient import', null, T1, 'patient');
    await recordAuditEvent(store, 'import', STUDY_A, 'no mode import', null, T2);
    const { events } = await readAuditEvents(store);
    expect(filterAuditEventsByMode(events, 'patient').map((e) => e.detail)).toEqual([
      'patient import',
    ]);
    expect(filterAuditEventsByMode(events, 'web')).toHaveLength(1);
  });
});

describe('audit persistence and ordering', () => {
  it('persists events and reads them back in insertion (oldest-first) order', async () => {
    const store = memoryStore();
    expect((await recordAuditEvent(store, 'import', STUDY_A, 'imported 5 files', null, T0)).ok).toBe(true);
    expect((await recordAuditEvent(store, 'study-opened', STUDY_A, 'opened', null, T1)).ok).toBe(true);
    expect((await recordAuditEvent(store, 'measurement-saved', STUDY_A, 'distance 50.0 mm', null, T2)).ok).toBe(true);
    const { events, error } = await readAuditEvents(store);
    expect(error).toBeNull();
    expect(events.map((e) => e.type)).toEqual(['import', 'study-opened', 'measurement-saved']);
    expect(events.map((e) => e.timestamp)).toEqual([
      '2026-12-01T00:00:00.000Z',
      '2026-12-01T00:01:00.000Z',
      '2026-12-01T00:02:00.000Z',
    ]);
  });

  it('sorts newest-first for display without mutating the stored order', () => {
    const events: AuditEvent[] = [
      createAuditEvent('import', STUDY_A, 'a', null, T0),
      createAuditEvent('export', STUDY_A, 'b', null, T2),
      createAuditEvent('error', STUDY_A, 'c', null, T1),
    ];
    const sorted = sortAuditEventsNewestFirst(events);
    expect(sorted.map((e) => e.timestamp)).toEqual([
      '2026-12-01T00:02:00.000Z',
      '2026-12-01T00:01:00.000Z',
      '2026-12-01T00:00:00.000Z',
    ]);
    expect(events[0].timestamp).toBe('2026-12-01T00:00:00.000Z');
  });

  it('reads an empty log as [] with no error when nothing was stored', async () => {
    const { events, error } = await readAuditEvents(memoryStore());
    expect(events).toEqual([]);
    expect(error).toBeNull();
  });

  it('surfaces a corrupt stored log as an error instead of silently dropping it', async () => {
    const store = memoryStore('{not json');
    const { events, error } = await readAuditEvents(store);
    expect(events).toEqual([]);
    expect(error).toMatch(/corrupt/);
    // Recording on top of a corrupt log also fails visibly — no silent overwrite.
    const result = await recordAuditEvent(store, 'import', STUDY_A, 'x');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/corrupt/);
  });
});

describe('audit filtering and export', () => {
  async function seeded(): Promise<AuditEvent[]> {
    const store = memoryStore();
    await recordAuditEvent(store, 'study-opened', STUDY_A, 'opened A', null, T0);
    await recordAuditEvent(store, 'measurement-saved', STUDY_A, 'distance', null, T1);
    await recordAuditEvent(store, 'study-opened', STUDY_B, 'opened B', null, T2);
    return (await readAuditEvents(store)).events;
  }

  it('filters by study UID', async () => {
    const events = await seeded();
    expect(filterAuditEventsByStudy(events, STUDY_A).map((e) => e.type)).toEqual([
      'study-opened',
      'measurement-saved',
    ]);
    expect(filterAuditEventsByStudy(events, STUDY_B).map((e) => e.type)).toEqual(['study-opened']);
    expect(filterAuditEventsByStudy(events, '1.2.3.9')).toEqual([]);
  });

  it('filters by event type', async () => {
    const events = await seeded();
    expect(filterAuditEventsByType(events, 'study-opened')).toHaveLength(2);
    expect(filterAuditEventsByType(events, 'error')).toHaveLength(0);
  });

  it('export round-trips: exported JSON parses back to the same events', async () => {
    const store = memoryStore();
    await recordAuditEvent(store, 'import', STUDY_A, 'imported 5 files', null, T0);
    await recordAuditEvent(store, 'key-image-added', STUDY_A, 'SOP 1.2.3.4', null, T1);
    const exported = await exportAuditLog(store);
    expect(exported.ok).toBe(true);
    if (!exported.ok) return;
    expect(exported.count).toBe(2);
    const parsed = JSON.parse(exported.json) as AuditEvent[];
    expect(parsed).toHaveLength(2);
    expect(parsed[0].type).toBe('import');
    expect(parsed[1].type).toBe('key-image-added');
    expect(parsed[1].detail).toBe('SOP 1.2.3.4');
    // exportAuditJson of the parsed events is stable.
    expect(JSON.parse(exportAuditJson(parsed))).toEqual(parsed);
  });

  it('clear removes the whole log', async () => {
    const store = memoryStore();
    await recordAuditEvent(store, 'import', STUDY_A, 'x');
    expect((await clearAuditLog(store)).ok).toBe(true);
    expect((await readAuditEvents(store)).events).toEqual([]);
  });
});

describe('audit write failure is visible, never silent', () => {
  it('recordAuditEvent returns ok:false with an explicit error when the store throws', async () => {
    const result = await recordAuditEvent(failingStore(), 'import', STUDY_A, 'x');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/could not be written/i);
      expect(result.error).toMatch(/storage full/);
    }
  });

  it('recordAuditEventOrThrow rejects instead of swallowing the failure', async () => {
    await expect(
      recordAuditEventOrThrow(failingStore(), 'import', STUDY_A, 'x'),
    ).rejects.toThrow(/could not be written/i);
  });

  it('recordAuditEvent returns ok:false when no store exists at all', async () => {
    const result = await recordAuditEvent(null, 'import', STUDY_A, 'x');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/unavailable/);
  });

  it('export surfaces a corrupt stored log instead of returning fake empty JSON', async () => {
    const result = await exportAuditLog(memoryStore('not-json'));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/corrupt/);
  });
});

describe('audit log shares the persistence store (Defect 3 regression)', () => {
  it('recording audit events does not break the persistence store loadAll', async () => {
    // The audit log and the study records share one adapter / key
    // space (see persistence.ts NON_STUDY_KEY_PREFIX). Before the
    // fix, recording any audit event made loadAll() throw on the
    // audit key's JSON array and the app's mount load failed, so
    // measurements did not survive a reload. Both sides must keep
    // working on the same adapter.
    const adapter = createMemoryAdapter();
    const recorded = await recordAuditEvent(
      adapter,
      'study-opened',
      STUDY_A,
      'Opened study',
      null,
      T0,
    );
    expect(recorded.ok).toBe(true);
    const store = createPersistenceStore(adapter, 'memory');
    await store.saveStudy(emptyStudyData(STUDY_A));
    expect((await store.loadAll()).map((s) => s.studyInstanceUID)).toEqual([
      STUDY_A,
    ]);
    const { events, error } = await readAuditEvents(adapter);
    expect(error).toBeNull();
    expect(events.map((e) => e.type)).toEqual(['study-opened']);
  });
});

// ---- H1/G3-7 — best-effort redaction of credential-like detail --------

describe('redactAuditDetail (H1/G3-7)', () => {
  it('leaves benign annotation/measurement text unchanged', () => {
    expect(redactAuditDetail('Saved distance 50.0 mm on frame 3.')).toBe(
      'Saved distance 50.0 mm on frame 3.',
    );
    expect(redactAuditDetail('Opened study: 5 image(s) imported.')).toBe(
      'Opened study: 5 image(s) imported.',
    );
    expect(redactAuditDetail('Edited text annotation "lesion, follow up".')).toBe(
      'Edited text annotation "lesion, follow up".',
    );
  });

  it('leaves DICOM UIDs unchanged (digits + dots only — never token-shaped)', () => {
    const uid = '1.2.826.0.1.3680043.8.498.38038141909108577931230305512492347028';
    expect(redactAuditDetail(`SOP ${uid}`)).toBe(`SOP ${uid}`);
    expect(redactAuditDetail(`Out-of-scope assignment refused: study ${uid} is outside the launch scope.`)).toBe(
      `Out-of-scope assignment refused: study ${uid} is outside the launch scope.`,
    );
  });

  it('redacts password= / api_key= / secret values, keeping the key label', () => {
    expect(redactAuditDetail('note password=hunter2 here')).toBe('note password=[REDACTED] here');
    expect(redactAuditDetail('my api_key=AKIAIOSFODNN7EXAMPLE ok')).toBe(
      'my api_key=[REDACTED] ok',
    );
    expect(redactAuditDetail('client_secret: s3cr3t-value')).toBe('client_secret=[REDACTED]');
    expect(redactAuditDetail('token=abc123 sent')).toBe('token=[REDACTED] sent');
    expect(redactAuditDetail('Authorization: Bearer abcDEF123456')).toBe(
      'Authorization: Bearer [REDACTED]',
    );
  });

  it('redacts JWT-shaped strings (three base64url segments)', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsRRk';
    const redacted = redactAuditDetail(`pasted ${jwt} by mistake`);
    expect(redacted).toBe('pasted [REDACTED-TOKEN] by mistake');
    expect(redacted).not.toContain('eyJhbGciOi');
  });

  it('redacts a long unbroken mixed-case token-like run', () => {
    const token = 'aB3dEf6hIj9kLmN2oPqR5sTuV8wXyZ0aBcDeFgHiJkL';
    expect(redactAuditDetail(`key ${token} end`)).toBe('key [REDACTED-TOKEN] end');
  });

  it('SEC-02: redacts a bare passphrase with no key label and no token shape (audit repro)', () => {
    // The SEC-02 repro: a bare passphrase typed as an annotation
    // label was stored verbatim. A >= 20-char unbroken letter+digit
    // run is now redacted even with no label and no JWT shape.
    expect(redactAuditDetail('point "hunter2barepassphrase" saved')).toBe(
      'point "[REDACTED-TOKEN]" saved',
    );
    // Hyphenated IDs and DICOM UIDs must NOT match this rule.
    expect(redactAuditDetail('study VIARA-ISO-001 opened')).toBe('study VIARA-ISO-001 opened');
    expect(redactAuditDetail('SOP 1.2.826.0.1.3680043.8.498.12345678901234567890')).toBe(
      'SOP 1.2.826.0.1.3680043.8.498.12345678901234567890',
    );
  });

  it('SEC-02: a digit-less word passphrase is the accepted residual gap (documented)', () => {
    // Indistinguishable from ordinary words by any shape rule — the
    // control for this case is that free text never reaches audit
    // detail (measurementSummary logs ids + numbers only).
    expect(redactAuditDetail('point "correcthorsebatterystaple" saved')).toBe(
      'point "correcthorsebatterystaple" saved',
    );
  });

  it('recordAuditEvent stores the redacted detail, not the raw credential', async () => {
    const store = memoryStore();
    const result = await recordAuditEvent(
      store,
      'measurement-saved',
      STUDY_A,
      'note password=hunter2',
      null,
      T0,
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.event.detail).toBe('note password=[REDACTED]');
      expect(result.event.detail).not.toContain('hunter2');
    }
    const { events } = await readAuditEvents(store);
    expect(events).toHaveLength(1);
    expect(events[0]?.detail).toBe('note password=[REDACTED]');
  });
});
