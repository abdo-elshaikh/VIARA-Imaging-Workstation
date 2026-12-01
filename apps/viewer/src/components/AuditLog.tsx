import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  clearAuditLog,
  exportAuditLog,
  filterAuditEventsByStudy,
  readAuditEvents,
  recordAuditEvent,
  resolveAuditStore,
  sortAuditEventsNewestFirst,
  type AuditEvent,
} from '../lib/audit';
import Icon from './Icon';

/**
 * AuditLog — in-app view of the local audit log (Milestone C4).
 *
 * Reads from the shared audit store (the persistence workstream's
 * adapter: IndexedDB first, localStorage fallback — see lib/audit.ts),
 * newest first, with a study-UID filter, JSON export (download) and
 * clear. Audit failures are shown in the UI, never swallowed: a
 * failed read or a failed write (e.g. the export recording) renders
 * an explicit error banner. Exporting records an `export` audit
 * event itself; if that recording fails, the download still happened
 * and the failure is shown.
 */
export default function AuditLog() {
  const { adapter, backend } = useMemo(() => resolveAuditStore(), []);
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [exportMessage, setExportMessage] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const { events: loaded, error: readError } = await readAuditEvents(adapter);
    setEvents(loaded);
    setError(readError);
  }, [adapter]);

  const onAuditChanged = useCallback(() => void refresh(), [refresh]);

  useEffect(() => {
    void refresh();
    window.addEventListener('viara:audit-changed', onAuditChanged);
    return () => window.removeEventListener('viara:audit-changed', onAuditChanged);
  }, [refresh, onAuditChanged]);

  const visible = sortAuditEventsNewestFirst(
    filter.trim() ? filterAuditEventsByStudy(events, filter.trim()) : events,
  );

  const handleExport = async () => {
    setExportMessage(null);
    const exported = await exportAuditLog(adapter);
    if (!exported.ok) {
      setError(exported.error);
      return;
    }
    const blob = new Blob([exported.json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'viara-audit-log.json';
    a.click();
    URL.revokeObjectURL(url);
    setExportMessage(`Exported ${exported.count} event(s) as JSON.`);
    const recorded = await recordAuditEvent(
      adapter,
      'export',
      filter.trim() || '',
      `Exported audit log (${exported.count} event(s)) as JSON.`,
    );
    if (!recorded.ok) setError(recorded.error);
    else void refresh();
  };

  const handleClear = async () => {
    const result = await clearAuditLog(adapter);
    if (!result.ok) setError(result.error);
    else {
      setEvents([]);
      setError(null);
      setExportMessage('Audit log cleared.');
    }
  };

  return (
    <div className="settings">
      <h2>Audit log</h2>
      <p className="panel-note">
        Local audit trail (study opened, measurements, key images,
        imports, exports, errors). Stored on this device only
        (backend: {backend}); user id is shown only when a launch
        identity exists, otherwise “—”.
      </p>
      {error && (
        <div className="status error" role="alert">
          Audit log error: {error}
        </div>
      )}
      <div className="row">
        <label htmlFor="audit-filter">Filter by StudyInstanceUID</label>
        <input
          id="audit-filter"
          type="text"
          className="ltr"
          placeholder="paste a StudyInstanceUID to filter"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </div>
      <div className="row" style={{ flexDirection: 'row', gap: 8 }}>
        {/* A4-13: every button carries a hover tooltip (the toolbar
            convention) — Clear log states what it clears. */}
        <button onClick={() => void refresh()} title="Refresh the audit log from this device">
          <Icon name="refresh" />
          <span>Refresh</span>
        </button>
        <button onClick={() => void handleExport()} disabled={events.length === 0} title="Export the audit log as JSON (download)">
          <Icon name="download" />
          <span>Export JSON</span>
        </button>
        <button onClick={() => void handleClear()} disabled={events.length === 0} title="Clear the local audit log — deletes all events stored on this device">
          <Icon name="trash" />
          <span>Clear log</span>
        </button>
      </div>
      {exportMessage && <div className="status ok">{exportMessage}</div>}
      {visible.length === 0 ? (
        <div className="status">No audit events yet.</div>
      ) : (
        <ul style={{ fontSize: 12, paddingLeft: 16, margin: '8px 0', overflowWrap: 'anywhere' }}>
          {visible.slice(0, 100).map((event) => (
            <li key={event.id}>
              <span className="ltr">{event.timestamp}</span>
              {' — '}
              <strong>{event.type}</strong>
              {event.studyInstanceUID ? (
                <>
                  {' — '}
                  <span className="ltr">{event.studyInstanceUID}</span>
                </>
              ) : null}
              {event.detail ? <> — {event.detail}</> : null}
              {event.userId ? <> — user {event.userId}</> : null}
            </li>
          ))}
        </ul>
      )}
      {visible.length > 100 && (
        <div className="status">Showing the newest 100 of {visible.length} event(s).</div>
      )}
    </div>
  );
}
