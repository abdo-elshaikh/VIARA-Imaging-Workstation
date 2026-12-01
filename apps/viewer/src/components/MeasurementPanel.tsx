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
}

function shortUid(uid: string): string {
  return uid.length > 18 ? `…${uid.slice(-16)}` : uid;
}

function kindLabel(m: StoredMeasurement): string {
  switch (m.kind) {
    case 'distance':
      return 'Distance';
    case 'angle':
      return 'Angle';
    case 'cobb-angle':
      return 'Cobb Angle';
    case 'bidirectional':
      return 'Bidirectional';
    case 'ellipse-roi':
      return 'Ellipse ROI';
    case 'rect-roi':
      return 'Rect ROI';
    case 'polygon-roi':
      return 'Polygon ROI';
    case 'freehand-roi':
      return 'Freehand ROI';
    case 'point':
      return 'Point';
    case 'text':
      return 'Note';
    default:
      return 'Measurement';
  }
}

function valueSummary(m: StoredMeasurement): string {
  switch (m.kind) {
    case 'distance':
      return m.valueMm !== null
        ? `${m.valueMm.toFixed(1)} mm`
        : `${m.valuePx.toFixed(1)} px`;
    case 'angle':
      return m.valueDeg !== null ? `${m.valueDeg.toFixed(1)}°` : 'no value';
    case 'cobb-angle':
      return m.valueDeg !== null
        ? `${m.valueDeg.toFixed(1)}°`
        : `${m.valuePxDeg.toFixed(1)}° (px)`;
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
      return `mean ${m.mean.toFixed(1)} · SD ${m.stddev.toFixed(1)} · n=${m.count} · ${area}`;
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
    onBookmarkCurrentFrame,
    onDeleteKeyImage,
    onExport,
    onImport,
    persistenceError,
    onClearStudy,
    persistenceBackend,
    persistenceStatus,
  } = props;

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
        `Delete all ${measurements.length} measurement(s) for this study? This cannot be undone except with Undo.`,
      )
    ) {
      onDeleteAllMeasurements();
    }
  };

  const confirmClearStudy = () => {
    if (
      window.confirm(
        'Delete all saved measurements and key images for this study (including the stored copy)? This cannot be undone.',
      )
    ) {
      onClearStudy();
    }
  };

  return (
    <section className="measure-panel" aria-label="Measurements and key images">
      <h2>Measurements</h2>
      {!studyUID && <p className="empty-note">No study open — import DICOM files to begin.</p>}
      {studyUID && (
        <>
          <div className="mp-study ltr">{studyLabel}</div>
          <div className="mp-actions">
            <button onClick={onUndo} disabled={!canUndo} title="Undo last annotation action">
              <Icon name="undo" />
              <span>Undo</span>
            </button>
            <button onClick={onRedo} disabled={!canRedo} title="Redo last undone annotation action">
              <Icon name="redo" />
              <span>Redo</span>
            </button>
            <button
              onClick={onBookmarkCurrentFrame}
              disabled={!currentImage || isCurrentFrameKeyImage}
              title={
                currentImage
                  ? isCurrentFrameKeyImage
                    ? 'This frame is already a key image'
                    : 'Bookmark the current frame as a key image'
                  : 'No image loaded in the active viewport'
              }
            >
              <Icon name={isCurrentFrameKeyImage ? 'starFilled' : 'star'} />
              <span>{isCurrentFrameKeyImage ? '★ Key image' : '☆ Bookmark frame'}</span>
            </button>
          </div>

          {measurements.length === 0 ? (
            <p className="empty-note">
              No measurements yet. Use the Measure, Angle, ROI, Point or Text tool on the image.
            </p>
          ) : (
            <>
              {groups.map((group) => (
                <div key={group.seriesUID} className="mp-group">
                  <div className="mp-group-title ltr">
                    Series {shortUid(group.seriesUID)}
                  </div>
                  {group.frames.map((frame) => (
                    <div key={frame.frameNumber} className="mp-frame">
                      <div className="mp-frame-title">Frame {frame.frameNumber + 1}</div>
                      {frame.items.map((m) => (
                        <div key={m.id} className="mp-item">
                          <button
                            className="mp-item-main"
                            onClick={() => onJumpToMeasurement(m)}
                            title="Jump to this measurement's frame"
                          >
                            <span className="mp-kind">{kindLabel(m)}</span>
                            <span className="mp-value ltr">{valueSummary(m)}</span>
                            <span
                              className={`mp-badge ${m.calibrated ? 'mp-cal' : 'mp-uncal'}`}
                              title={
                                m.calibrated
                                  ? 'Calibrated: values are in mm / mm² / degrees'
                                  : 'Uncalibrated: pixel values only, no mm value'
                              }
                            >
                              {m.calibrated ? 'calibrated' : 'uncalibrated'}
                            </span>
                          </button>
                          {(m.kind === 'text' || m.kind === 'point') &&
                            (editingId === m.id ? (
                              <input
                                className="mp-edit"
                                value={draft}
                                autoFocus
                                aria-label={m.kind === 'text' ? 'Edit annotation text' : 'Edit point label'}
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
                                title="Edit annotation text"
                              >
                                <Icon name="pencil" />
                                <span>Edit</span>
                              </button>
                            ))}
                          <button
                            className="mp-mini mp-danger"
                            onClick={() => onDeleteMeasurement(m.id)}
                            title="Delete this measurement"
                          >
                            <Icon name="trash" />
                            <span>Delete</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              ))}
              <button className="mp-danger-btn" onClick={confirmDeleteAll}>
                <Icon name="trash" />
                <span>Delete all {measurements.length} measurement(s)</span>
              </button>
            </>
          )}

          <h2>Key images</h2>
          {keyImages.length === 0 ? (
            <p className="empty-note">
              No key images yet.
              {currentImage
                ? ` Bookmark frame ${currentFrameIndex + 1} to add one.`
                : ''}
            </p>
          ) : (
            <ul className="mp-keylist">
              {keyImages.map((k) => (
                <li key={k.id} className="mp-item">
                  <button
                    className="mp-item-main"
                    onClick={() => onJumpToKeyImage(k)}
                    title="Jump to this key image's frame"
                  >
                    <span className="mp-kind">★ Key image</span>
                    <span className="mp-value ltr">
                      {k.label ?? `Frame ${k.frameNumber + 1}`} · Series{' '}
                      {shortUid(k.seriesInstanceUID)}
                    </span>
                  </button>
                  <button
                    className="mp-mini mp-danger"
                    onClick={() => onDeleteKeyImage(k.id)}
                    title="Delete this key image only"
                  >
                    <Icon name="trash" />
                    <span>Delete</span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          <h2>Saved data</h2>
          <div className="mp-storage">
            <div>Storage: <span className="ltr">{persistenceBackend}</span></div>
            {persistenceStatus && <div>{persistenceStatus}</div>}
            {persistenceError && (
              <div className="import-errors" role="alert">{persistenceError}</div>
            )}
          </div>
          <div className="mp-actions">
            <button onClick={onExport} title="Download this study's measurements and key images as JSON">
              <Icon name="download" />
              <span>Export JSON</span>
            </button>
            <button
              onClick={() => importInputRef.current?.click()}
              title="Import measurements and key images from a JSON export"
            >
              <Icon name="upload" />
              <span>Import JSON</span>
            </button>
            <button
              className="mp-danger-btn"
              onClick={confirmClearStudy}
              title="Delete all saved measurements and key images for this study"
            >
              <Icon name="trash" />
              <span>Clear saved data</span>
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
