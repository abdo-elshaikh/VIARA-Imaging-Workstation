/**
 * MeasurementPanel.tsx — Milestone C2/C3: the measurement + key-image
 * panel for the open study.
 *
 * - Lists every measurement for the open study, grouped by series
 *   then frame; click-to-jump loads that series/frame into the active
 *   viewport (via onJumpToMeasurement).
 * - Shows the calibrated vs uncalibrated state of every item
 *   explicitly: calibrated items show mm (or mm² / degrees);
 *   uncalibrated items show pixels only and carry an
 *   "uncalibrated" badge — no fabricated mm value anywhere.
 * - Text annotations and point labels are editable in place.
 * - Delete one / delete all (delete-all asks for confirmation).
 * - Undo / redo for annotation actions (the stack itself lives in
 *   lib/history.ts and is owned by App; this panel only renders the
 *   buttons and calls the callbacks).
 * - Key images: bookmark the current frame, list bookmarks with
 *   jump-to, delete one bookmark (removes only that bookmark).
 * - Export / import / clear of the study's persisted data (JSON).
 *
 * Pure presentation + callbacks: no Cornerstone, no storage access.
 */

import { useRef, useState } from 'react';
import type { StoredMeasurement } from './Viewport';
import type { KeyImage } from '../lib/persistence';
import type { ParsedDicom } from '../lib/dicom';
import { t, tf, type UiLanguage } from '../lib/i18n';
import Icon from './Icon';

interface Props {
  /** UID of the open study, or null when no study is open. */
  studyUID: string | null;
  /** Human-readable label for the open study (patient / date). */
  studyLabel: string;
  /** Measurements belonging to the open study (App filters by study UID). */
  measurements: StoredMeasurement[];
  /** Key images belonging to the open study. */
  keyImages: KeyImage[];
  /** The active viewport's current image (bookmark target), or null. */
  currentImage: ParsedDicom | null;
  currentFrameIndex: number;
  /** True when the current frame is already bookmarked as a key image. */
  isCurrentFrameKeyImage: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onJumpToMeasurement: (m: StoredMeasurement) => void;
  onJumpToKeyImage: (k: KeyImage) => void;
  /** Edit a text annotation's text or a point's label. */
  onEditMeasurement: (id: string, patch: { text?: string; label?: string }) => void;
  onDeleteMeasurement: (id: string) => void;
  onDeleteAllMeasurements: () => void;
  /** Optional RIS integration callback: insert verified measurement into active draft report. */
  onInsertMeasurementToReport?: (m: StoredMeasurement) => void;
  onBookmarkCurrentFrame: () => void;
  onDeleteKeyImage: (id: string) => void;
  onExport: () => void;
  onImport: (file: File) => void;
  /** Last import/export error, shown verbatim (never swallowed). */
  persistenceError: string | null;
  onClearStudy: () => void;
  /** Which storage backend is in use (indexeddb / localstorage / memory). */
  persistenceBackend: string;
  /** Last persistence status line (loaded/saved counts), or null. */
  persistenceStatus: string | null;
  /** P2 (v0.2.0) — UI language; optional, defaults to English. */
  language?: UiLanguage;
}

function shortUid(uid: string): string {
  return uid.length > 18 ? `…${uid.slice(-16)}` : uid;
}

function kindLabel(lang: UiLanguage, m: StoredMeasurement): string {
  switch (m.kind) {
    case 'distance':
      return t(lang, 'mpKindDistance');
    case 'angle':
      return t(lang, 'mpKindAngle');
    case 'cobb-angle':
      return t(lang, 'mpKindCobb');
    case 'bidirectional':
      return t(lang, 'mpKindBidirectional');
    case 'ellipse-roi':
      return t(lang, 'mpKindEllipse');
    case 'rect-roi':
      return t(lang, 'mpKindRect');
    case 'polygon-roi':
      return t(lang, 'mpKindPolygon');
    case 'freehand-roi':
      return t(lang, 'mpKindFreehand');
    case 'point':
      return t(lang, 'mpKindPoint');
    case 'text':
      return t(lang, 'mpKindText');
    default:
      return t(lang, 'mpKindDefault');
  }
}

function valueSummary(lang: UiLanguage, m: StoredMeasurement): string {
  switch (m.kind) {
    case 'distance':
      return m.valueMm !== null
        ? `${m.valueMm.toFixed(1)} mm`
        : `${m.valuePx.toFixed(1)} px`;
    case 'angle':
      return m.valueDeg !== null ? `${m.valueDeg.toFixed(1)}°` : t(lang, 'mpNoValue');
    case 'cobb-angle':
      return m.valueDeg !== null
        ? `${m.valueDeg.toFixed(1)}°`
        : `${m.valuePxDeg.toFixed(1)}° ${t(lang, 'vpSumPx')}`;
    case 'bidirectional':
      return m.longMm !== null && m.shortMm !== null
        ? `${m.longMm.toFixed(1)} × ${m.shortMm.toFixed(1)} mm`
        : `${m.longPx.toFixed(1)} × ${m.shortPx.toFixed(1)} px`;
    case 'ellipse-roi':
    case 'rect-roi':
    case 'polygon-roi':
    case 'freehand-roi': {
      const area =
        m.areaMm2 !== null ? `${m.areaMm2.toFixed(1)} mm²` : `${m.areaPx.toFixed(0)} px²`;
      const valueUnit = m.valueUnit ?? t(lang, 'valueUnitUnknown');
      return `mean ${m.mean.toFixed(1)} ${valueUnit} · SD ${m.stddev.toFixed(1)} ${valueUnit} · n=${m.count} · ${area}`;
    }
    case 'point':
      return m.label;
    case 'text':
      return m.text;
    default:
      return '';
  }
}

interface Grouped {
  seriesUID: string;
  frames: { frameNumber: number; items: StoredMeasurement[] }[];
}

function groupMeasurements(measurements: StoredMeasurement[]): Grouped[] {
  const bySeries = new Map<string, Map<number, StoredMeasurement[]>>();
  for (const m of measurements) {
    let frames = bySeries.get(m.seriesInstanceUID);
    if (!frames) {
      frames = new Map();
      bySeries.set(m.seriesInstanceUID, frames);
    }
    const items = frames.get(m.frameNumber) ?? [];
    items.push(m);
    frames.set(m.frameNumber, items);
  }
  return [...bySeries.entries()].map(([seriesUID, frames]) => ({
    seriesUID,
    frames: [...frames.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([frameNumber, items]) => ({ frameNumber, items })),
  }));
}

export default function MeasurementPanel(props: Props) {
  const {
    studyUID,
    studyLabel,
    measurements,
    keyImages,
    currentImage,
    currentFrameIndex,
    isCurrentFrameKeyImage,
    canUndo,
    canRedo,
    onUndo,
    onRedo,
    onJumpToMeasurement,
    onJumpToKeyImage,
    onEditMeasurement,
    onDeleteMeasurement,
    onDeleteAllMeasurements,
    onInsertMeasurementToReport,
    onBookmarkCurrentFrame,
    onDeleteKeyImage,
    onExport,
    onImport,
    persistenceError,
    onClearStudy,
    persistenceBackend,
    persistenceStatus,
    language = 'en',
  } = props;
  const lang: UiLanguage = language;

  // In-place editing: which annotation is being edited + its draft text.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const importInputRef = useRef<HTMLInputElement>(null);

  const groups = groupMeasurements(measurements);

  const startEdit = (m: StoredMeasurement) => {
    if (m.kind === 'text') {
      setEditingId(m.id);
      setDraft(m.text);
    } else if (m.kind === 'point') {
      setEditingId(m.id);
      setDraft(m.label);
    }
  };

  const commitEdit = (m: StoredMeasurement) => {
    const trimmed = draft.trim();
    setEditingId(null);
    if (!trimmed) return;
    if (m.kind === 'text' && trimmed !== m.text) {
      onEditMeasurement(m.id, { text: trimmed });
    } else if (m.kind === 'point' && trimmed !== m.label) {
      onEditMeasurement(m.id, { label: trimmed });
    }
  };

  const confirmDeleteAll = () => {
    if (
      window.confirm(
        tf(lang, 'mpDeleteAllConfirm', { n: measurements.length }),
      )
    ) {
      onDeleteAllMeasurements();
    }
  };

  const confirmClearStudy = () => {
    if (window.confirm(t(lang, 'mpClearStudyConfirm'))) {
      onClearStudy();
    }
  };

  return (
    <section className="measure-panel" aria-label={t(lang, 'mpAria')}>
      <h2>{t(lang, 'mpTitle')}</h2>
      {!studyUID && <p className="empty-note">{t(lang, 'mpNoStudy')}</p>}
      {studyUID && (
        <>
          <div className="mp-study ltr">{studyLabel}</div>
          <div className="mp-actions">
            <button onClick={onUndo} disabled={!canUndo} title={t(lang, 'mpUndoTitle')}>
              <Icon name="undo" />
              <span>{t(lang, 'mpUndo')}</span>
            </button>
            <button onClick={onRedo} disabled={!canRedo} title={t(lang, 'mpRedoTitle')}>
              <Icon name="redo" />
              <span>{t(lang, 'mpRedo')}</span>
            </button>
            <button
              onClick={onBookmarkCurrentFrame}
              disabled={!currentImage || isCurrentFrameKeyImage}
              title={
                currentImage
                  ? isCurrentFrameKeyImage
                    ? t(lang, 'mpBookmarkDoneTitle')
                    : t(lang, 'mpBookmarkTitle')
                  : t(lang, 'mpBookmarkNoImage')
              }
            >
              <Icon name={isCurrentFrameKeyImage ? 'starFilled' : 'star'} />
              <span>{isCurrentFrameKeyImage ? t(lang, 'mpKeyImageDone') : t(lang, 'mpBookmarkFrame')}</span>
            </button>
          </div>

          {measurements.length === 0 ? (
            <p className="empty-note">
              {t(lang, 'mpNoMeasurements')}
            </p>
          ) : (
            <>
              {groups.map((group) => (
                <div key={group.seriesUID} className="mp-group">
                  <div className="mp-group-title ltr">
                    {t(lang, 'mpSeries')} {shortUid(group.seriesUID)}
                  </div>
                  {group.frames.map((frame) => (
                    <div key={frame.frameNumber} className="mp-frame">
                      <div className="mp-frame-title">{t(lang, 'mpFrame')} {frame.frameNumber + 1}</div>
                      {frame.items.map((m) => (
                        <div key={m.id} className="mp-item">
                          <button
                            className="mp-item-main"
                            onClick={() => onJumpToMeasurement(m)}
                            title={t(lang, 'mpJumpFrameTitle')}
                          >
                            <span className="mp-kind">{kindLabel(lang, m)}</span>
                            <span className="mp-value ltr">{valueSummary(lang, m)}</span>
                            <span
                              className={`mp-badge ${m.calibrated ? 'mp-cal' : 'mp-uncal'}`}
                              title={
                                m.calibrated
                                  ? t(lang, 'mpCalTitle')
                                  : t(lang, 'mpUncalTitle')
                              }
                            >
                              {m.calibrated ? t(lang, 'mpCal') : t(lang, 'mpUncal')}
                            </span>
                          </button>
                          {(m.kind === 'text' || m.kind === 'point') &&
                            (editingId === m.id ? (
                              <input
                                className="mp-edit"
                                value={draft}
                                autoFocus
                                aria-label={m.kind === 'text' ? t(lang, 'mpEditTextTitle') : t(lang, 'mpEditPointAria')}
                                onChange={(e) => setDraft(e.target.value)}
                                onBlur={() => commitEdit(m)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') commitEdit(m);
                                  if (e.key === 'Escape') setEditingId(null);
                                }}
                              />
                            ) : (
                              <button
                                className="mp-mini"
                                onClick={() => startEdit(m)}
                                title={t(lang, 'mpEditTextTitle')}
                              >
                                <Icon name="pencil" />
                                <span>{t(lang, 'mpEdit')}</span>
                              </button>
                            ))}
                          {onInsertMeasurementToReport && (
                            <button
                              type="button"
                              className="mp-mini"
                              data-testid="insert-measurement-to-report"
                              style={{
                                background: 'rgba(3, 188, 148, 0.18)',
                                borderColor: '#03BC94',
                                color: '#76e5cb',
                                fontWeight: 600,
                              }}
                              onClick={() => onInsertMeasurementToReport(m)}
                              title={lang === 'ar' ? 'إدراج القياس في مسودة التقرير' : 'Insert measurement into draft report'}
                            >
                              <span>{lang === 'ar' ? 'إدراج بالتقرير' : 'Insert into Report'}</span>
                            </button>
                          )}
                          <button
                            className="mp-mini mp-danger"
                            onClick={() => onDeleteMeasurement(m.id)}
                            title={t(lang, 'mpDeleteTitle')}
                          >
                            <Icon name="trash" />
                            <span>{t(lang, 'mpDelete')}</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              ))}
              <button className="mp-danger-btn" onClick={confirmDeleteAll}>
                <Icon name="trash" />
                <span>{tf(lang, 'mpDeleteAll', { n: measurements.length })}</span>
              </button>
            </>
          )}

          <h2>{t(lang, 'mpKeyImages')}</h2>
          {keyImages.length === 0 ? (
            <p className="empty-note">
              {t(lang, 'mpNoKeyImages')}
              {currentImage
                ? ` ${tf(lang, 'mpBookmarkHint', { n: currentFrameIndex + 1 })}`
                : ''}
            </p>
          ) : (
            <ul className="mp-keylist">
              {keyImages.map((k) => (
                <li key={k.id} className="mp-item">
                  <button
                    className="mp-item-main"
                    onClick={() => onJumpToKeyImage(k)}
                    title={t(lang, 'mpJumpKeyTitle')}
                  >
                    <span className="mp-kind">{t(lang, 'mpKeyImageDone')}</span>
                    <span className="mp-value ltr">
                      {k.label ?? `${t(lang, 'mpFrame')} ${k.frameNumber + 1}`} · {t(lang, 'mpSeries')}{' '}
                      {shortUid(k.seriesInstanceUID)}
                    </span>
                  </button>
                  <button
                    className="mp-mini mp-danger"
                    onClick={() => onDeleteKeyImage(k.id)}
                    title={t(lang, 'mpDeleteKeyTitle')}
                  >
                    <Icon name="trash" />
                    <span>{t(lang, 'mpDelete')}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          <h2>{t(lang, 'mpSavedData')}</h2>
          <div className="mp-storage">
            <div>{t(lang, 'mpStorage')} <span className="ltr">{persistenceBackend}</span></div>
            {persistenceStatus && <div>{persistenceStatus}</div>}
            {persistenceError && (
              <div className="import-errors" role="alert">{persistenceError}</div>
            )}
          </div>
          <div className="mp-actions">
            <button onClick={onExport} title={t(lang, 'mpExportTitle')}>
              <Icon name="download" />
              <span>{t(lang, 'mpExport')}</span>
            </button>
            <button
              onClick={() => importInputRef.current?.click()}
              title={t(lang, 'mpImportTitle')}
            >
              <Icon name="upload" />
              <span>{t(lang, 'mpImport')}</span>
            </button>
            <button
              className="mp-danger-btn"
              onClick={confirmClearStudy}
              title={t(lang, 'mpClearTitle')}
            >
              <Icon name="trash" />
              <span>{t(lang, 'mpClearSaved')}</span>
            </button>
            <input
              ref={importInputRef}
              type="file"
              accept="application/json,.json"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onImport(file);
                e.target.value = '';
              }}
            />
          </div>
        </>
      )}
    </section>
  );
}
