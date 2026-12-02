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
import { t, tf, type UiLanguage } from '../lib/i18n';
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
 *
 * P2 (v0.2.0) — `language` is optional, defaults to English.
 */
export default function AuditLog({ language = 'en' }: { language?: UiLanguage }) {
  const lang: UiLanguage = language;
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
    setExportMessage(tf(lang, 'auditExported', { n: exported.count }));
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
      setExportMessage(t(lang, 'auditCleared'));
    }
  };

  return (
    <div className="settings">
      <h2>{t(lang, 'auditTitle')}</h2>
      <p className="panel-note">
        {tf(lang, 'auditNote', { backend })}
      </p>
      {error && (
        <div className="status error" role="alert">
          {t(lang, 'inspAuditError')} {error}
        </div>
      )}
      <div className="row">
        <label htmlFor="audit-filter">{t(lang, 'auditFilter')}</label>
        <input
          id="audit-filter"
          type="text"
          className="ltr"
          placeholder={t(lang, 'auditFilterPh')}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </div>
      <div className="row" style={{ flexDirection: 'row', gap: 8 }}>
        {/* A4-13: every button carries a hover tooltip (the toolbar
            convention) — Clear log states what it clears. */}
        <button onClick={() => void refresh()} title={t(lang, 'auditRefreshTitle')}>
          <Icon name="refresh" />
          <span>{t(lang, 'auditRefresh')}</span>
        </button>
        <button onClick={() => void handleExport()} disabled={events.length === 0} title={t(lang, 'auditExportTitle')}>
          <Icon name="download" />
          <span>{t(lang, 'auditExport')}</span>
        </button>
        <button onClick={() => void handleClear()} disabled={events.length === 0} title={t(lang, 'auditClearTitle')}>
          <Icon name="trash" />
          <span>{t(lang, 'auditClear')}</span>
        </button>
      </div>
      {exportMessage && <div className="status ok">{exportMessage}</div>}
      {visible.length === 0 ? (
        <div className="status">{t(lang, 'auditEmpty')}</div>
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
