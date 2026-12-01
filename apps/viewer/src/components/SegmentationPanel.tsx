/**
 * SegmentationPanel.tsx — Milestone E1/E2: the segmentation panel
 * for the open study (right inspector, next to MeasurementPanel).
 *
 * - Threshold inputs + "Threshold segment" and "Region grow from
 *   centre seed" (the seed is the centre voxel of the active slice —
 *   the sphere phantom's centre; the panel says so).
 * - Segment list: create (threshold / region-grow / empty), rename,
 *   show/hide, opacity slider, delete. Per-segment stats (voxel
 *   count, volume mm³, mean/min/max HU) — empty segments show "empty"
 *   instead of faked zeros.
 * - Brush tool: radius (mm) + add/erase arming; while armed, a click
 *   on the image paints the active segment (App wires the click
 *   through Viewport's capture mode). Undo covers segment actions
 *   (the stack lives in lib/history.ts and is owned by App).
 *
 * Pure presentation + callbacks: no Cornerstone, no storage access.
 * The overlay is a coloured aid — never presented as diagnostic
 * (see the panel note and the README's Milestone E section).
 */

import { useState } from 'react';
import type { SegmentRecord } from '../lib/persistence';
import { SEGMENT_COLORS, segmentColor } from '../lib/annotationTokens';
import Icon from './Icon';

/**
 * Distinct overlay colours, cycled per segment — re-exported from
 * the shared token module (lib/annotationTokens.ts, A4-19) so the
 * palette has one home. Existing importers keep importing from here.
 */
export { SEGMENT_COLORS, segmentColor };

export type BrushMode = 'add' | 'erase';

interface Props {
  /** UID of the open study, or null when no study is open. */
  studyUID: string | null;
  /** Human-readable label for the open study (patient / date). */
  studyLabel: string;
  /** Segments belonging to the open study (App filters by study UID). */
  segments: SegmentRecord[];
  /** Id of the segment the brush / overlay acts on, or null. */
  activeSegmentId: string | null;
  /** True when the active viewport holds a series with >= 2 slices. */
  canSegment: boolean;
  /** Last segmentation error (volume build / thresholds), or null. */
  segmentError: string | null;
  /** True while a volume is being built for a segmentation action. */
  segmentBusy: boolean;
  brushArmed: boolean;
  brushMode: BrushMode;
  brushRadiusMm: number;
  canUndoSegments: boolean;
  onThresholdSegment: (lower: number, upper: number) => void;
  onRegionGrow: (lower: number, upper: number) => void;
  onNewEmptySegment: () => void;
  onSelectSegment: (id: string) => void;
  onRenameSegment: (id: string, name: string) => void;
  onToggleSegmentVisible: (id: string) => void;
  onDeleteSegment: (id: string) => void;
  onSegmentOpacity: (id: string, opacity: number) => void;
  onBrushArm: (mode: BrushMode | null) => void;
  onBrushRadiusChange: (radiusMm: number) => void;
  onUndoSegments: () => void;
  onKeepLargestComponent?: () => void;
  onExportStl?: () => void;
  onExportDicomSeg?: () => void;
  componentSummary?: string | null;
}

function statsSummary(s: SegmentRecord): string {
  const st = s.stats;
  if (st.voxelCount === 0) return 'empty — no voxels';
  const mean = st.mean !== null ? st.mean.toFixed(1) : '—';
  const min = st.min !== null ? st.min.toFixed(0) : '—';
  const max = st.max !== null ? st.max.toFixed(0) : '—';
  return (
    `${st.voxelCount} voxels · ${st.volumeMm3.toFixed(1)} mm³ · ` +
    `mean ${mean} HU · min ${min} · max ${max}`
  );
}

export default function SegmentationPanel(props: Props) {
  const {
    studyUID,
    studyLabel,
    segments,
    activeSegmentId,
    canSegment,
    segmentError,
    segmentBusy,
    brushArmed,
    brushMode,
    brushRadiusMm,
    canUndoSegments,
    onThresholdSegment,
    onRegionGrow,
    onNewEmptySegment,
    onSelectSegment,
    onRenameSegment,
    onToggleSegmentVisible,
    onDeleteSegment,
    onSegmentOpacity,
    onBrushArm,
    onBrushRadiusChange,
    onUndoSegments,
    onKeepLargestComponent,
    onExportStl,
    onExportDicomSeg,
    componentSummary = null,
  } = props;

  const [lower, setLower] = useState('0');
  const [upper, setUpper] = useState('200');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');

  const thresholdsValid = (): { lower: number; upper: number } | null => {
    const lo = Number(lower);
    const hi = Number(upper);
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo > hi) return null;
    return { lower: lo, upper: hi };
  };
  const t = thresholdsValid();

  const startEdit = (s: SegmentRecord) => {
    setEditingId(s.id);
    setDraft(s.name);
  };
  const commitEdit = (s: SegmentRecord) => {
    const trimmed = draft.trim();
    setEditingId(null);
    if (trimmed && trimmed !== s.name) onRenameSegment(s.id, trimmed);
  };

  return (
    <section className="measure-panel seg-panel" aria-label="Segmentation">
      <h2>Segmentation</h2>
      {!studyUID && (
        <p className="empty-note">No study open — import DICOM files to begin.</p>
      )}
      {studyUID && (
        <>
          <div className="mp-study ltr">{studyLabel}</div>
          <p className="empty-note">
            Segmentation overlay is a visual aid — not for diagnostic use.
            Segments are computed from the validated volume of the active
            series (rescaled HU values, never rescaled twice).
          </p>
          <div className="mp-actions">
            <label>
              Lower (HU)
              <input
                type="number"
                value={lower}
                aria-label="Lower threshold (HU)"
                onChange={(e) => setLower(e.target.value)}
              />
            </label>
            <label>
              Upper (HU)
              <input
                type="number"
                value={upper}
                aria-label="Upper threshold (HU)"
                onChange={(e) => setUpper(e.target.value)}
              />
            </label>
          </div>
          <div className="mp-actions">
            <button
              onClick={() => t && onThresholdSegment(t.lower, t.upper)}
              disabled={!canSegment || !t || segmentBusy}
              title={
                canSegment
                  ? 'Segment every voxel in the volume whose HU lies in [lower, upper]'
                  : 'Load a series with at least 2 slices in the active viewport first'
              }
            >
              <Icon name="sliders" />
              <span>{segmentBusy ? 'Segmenting…' : 'Threshold segment'}</span>
            </button>
            <button
              onClick={() => t && onRegionGrow(t.lower, t.upper)}
              disabled={!canSegment || !t || segmentBusy}
              title="Region-grow from the centre voxel of the active slice (6-connected, same thresholds)"
            >
              <Icon name="target" />
              <span>Region grow from centre seed</span>
            </button>
            <button
              onClick={onNewEmptySegment}
              disabled={!canSegment || segmentBusy}
              title="Create an empty segment to paint with the brush"
            >
              <Icon name="plusSquare" />
              <span>New empty segment</span>
            </button>
            <button
              onClick={onUndoSegments}
              disabled={!canUndoSegments}
              title="Undo last segmentation action"
            >
              <Icon name="undo" />
              <span>Undo</span>
            </button>
            {onKeepLargestComponent && (
              <button
                onClick={onKeepLargestComponent}
                disabled={!activeSegmentId || segmentBusy}
                title="Run 3D connected-component analysis and keep the largest island"
              >
                <Icon name="layers" />
                <span>Keep largest island</span>
              </button>
            )}
            {onExportStl && (
              <button
                onClick={onExportStl}
                disabled={!activeSegmentId || segmentBusy}
                title="Extract boundary surface mesh and export ASCII STL"
              >
                <Icon name="cube" />
                <span>Export STL</span>
              </button>
            )}
            {onExportDicomSeg && (
              <button
                onClick={onExportDicomSeg}
                disabled={segments.length === 0 || segmentBusy}
                title="Export standard DICOM Segmentation IOD (.dcm)"
              >
                <Icon name="download" />
                <span>Export DICOM SEG</span>
              </button>
            )}
          </div>
          {componentSummary && (
            <p className="empty-note ltr" data-testid="seg-component-summary">
              {componentSummary}
            </p>
          )}
          {!t && (
            <div className="import-errors" role="alert">
              Thresholds must be finite numbers with lower ≤ upper.
            </div>
          )}
          {segmentError && (
            <div className="import-errors" role="alert">
              {segmentError}
            </div>
          )}

          <h2>Brush</h2>
          <div className="mp-actions">
            <label>
              Radius (mm)
              <input
                type="number"
                min={0.5}
                step={0.5}
                value={brushRadiusMm}
                aria-label="Brush radius (mm)"
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v) && v > 0) onBrushRadiusChange(v);
                }}
              />
            </label>
            <button
              className={brushArmed && brushMode === 'add' ? 'active' : ''}
              onClick={() => onBrushArm(brushArmed && brushMode === 'add' ? null : 'add')}
              disabled={!activeSegmentId}
              title="Arm the brush: click on the image to paint the active segment"
            >
              <Icon name="brush" />
              <span>Brush add</span>
            </button>
            <button
              className={brushArmed && brushMode === 'erase' ? 'active' : ''}
              onClick={() => onBrushArm(brushArmed && brushMode === 'erase' ? null : 'erase')}
              disabled={!activeSegmentId}
              title="Arm the brush: click on the image to erase from the active segment"
            >
              <Icon name="eraser" />
              <span>Brush erase</span>
            </button>
          </div>
          {brushArmed && (
            <p className="empty-note">
              Brush {brushMode === 'add' ? 'add' : 'erase'} armed (radius{' '}
              {brushRadiusMm} mm) — click on the image to paint the active
              segment. Click the button again to disarm.
            </p>
          )}
          {!activeSegmentId && segments.length > 0 && (
            <p className="empty-note">
              Select a segment below to brush on it.
            </p>
          )}

          {segments.length === 0 ? (
            <p className="empty-note">
              No segments yet. Threshold-segment or region-grow the active
              series, or create an empty segment and brush on it.
            </p>
          ) : (
            <ul className="mp-keylist">
              {segments.map((s) => (
                <li key={s.id} className="mp-item seg-item">
                  <span
                    className="seg-color-dot"
                    style={{ background: s.color }}
                    title={`Overlay colour ${s.color}`}
                  />
                  <button
                    className="mp-item-main"
                    onClick={() => onSelectSegment(s.id)}
                    title={
                      s.id === activeSegmentId
                        ? 'Active segment (brush target)'
                        : 'Make this the active segment (brush target)'
                    }
                  >
                    <span className="mp-kind">
                      {s.id === activeSegmentId ? '● ' : ''}
                      {editingId === s.id ? (
                        <input
                          className="mp-edit"
                          value={draft}
                          autoFocus
                          aria-label="Rename segment"
                          onChange={(e) => setDraft(e.target.value)}
                          onBlur={() => commitEdit(s)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitEdit(s);
                            if (e.key === 'Escape') setEditingId(null);
                          }}
                          onClick={(e) => e.stopPropagation()}
                        />
                      ) : (
                        s.name
                      )}
                    </span>
                    <span className="mp-value ltr">{statsSummary(s)}</span>
                  </button>
                  {editingId !== s.id && (
                    <button
                      className="mp-mini"
                      onClick={() => startEdit(s)}
                      title="Rename segment"
                    >
                      <Icon name="pencil" />
                      <span>Edit</span>
                    </button>
                  )}
                  <button
                    className="mp-mini"
                    onClick={() => onToggleSegmentVisible(s.id)}
                    title={s.visible ? 'Hide overlay' : 'Show overlay'}
                  >
                    {s.visible ? 'Hide' : 'Show'}
                  </button>
                  <button
                    className="mp-mini mp-danger"
                    onClick={() => onDeleteSegment(s.id)}
                    title="Delete this segment"
                  >
                    <Icon name="trash" />
                    <span>Delete</span>
                  </button>
                  <label className="seg-opacity">
                    Opacity
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={s.opacity}
                      aria-label={`Opacity for ${s.name}`}
                      onChange={(e) => onSegmentOpacity(s.id, Number(e.target.value))}
                    />
                  </label>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
