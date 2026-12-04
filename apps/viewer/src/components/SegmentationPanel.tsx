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
import type { SegmentStatsWithGeometry } from '../lib/segmentation';
import { SEGMENT_COLORS, segmentColor } from '../lib/annotationTokens';
import Icon from './Icon';
import { t, tf, type UiLanguage } from '../lib/i18n';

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
  /** P2 (v0.2.0) — UI language; optional, defaults to English. */
  language?: UiLanguage;
  onBrushArm: (mode: BrushMode | null) => void;
  onBrushRadiusChange: (radiusMm: number) => void;
  onUndoSegments: () => void;
  onKeepLargestComponent?: () => void;
  onExportStl?: () => void;
  onExportDicomSeg?: () => void;
  componentSummary?: string | null;
}

function statsSummary(s: SegmentRecord): string {
  const st = s.stats as SegmentRecord['stats'] & Partial<SegmentStatsWithGeometry>;
  const geomCount = st.maskVoxelCount ?? st.voxelCount;
  const geomVol = st.maskVolumeMm3 ?? st.volumeMm3;
  const padExcluded = st.excludedPaddingCount ?? 0;
  if (geomCount === 0) return 'empty — no voxels';
  if (st.voxelCount === 0) {
    return `${geomCount} mask voxels · ${geomVol.toFixed(1)} mm³ geometric (0 valid samples, ${padExcluded} padding excluded)`;
  }
  const mean = st.mean !== null ? st.mean.toFixed(1) : '—';
  const min = st.min !== null ? st.min.toFixed(0) : '—';
  const max = st.max !== null ? st.max.toFixed(0) : '—';
  const padNote = padExcluded > 0 ? ` (${st.voxelCount} sampled · ${padExcluded} pad excluded)` : '';
  return (
    `${geomCount} voxels · ${geomVol.toFixed(1)} mm³${padNote} · ` +
    `mean ${mean} HU · min ${min} · max ${max}`
  );
}

export default function SegmentationPanel(props: Props) {
  const lang: UiLanguage = props.language ?? 'en';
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
  const thr = thresholdsValid();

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
    <section className="measure-panel seg-panel" aria-label={t(lang, 'segAria')}>
      <h2>{t(lang, 'segTitle')}</h2>
      {!studyUID && (
        <p className="empty-note">{t(lang, 'mpNoStudy')}</p>
      )}
      {studyUID && (
        <>
          <div className="mp-study ltr">{studyLabel}</div>
          <p className="empty-note">
            {t(lang, 'segNote')}
          </p>
          <div className="mp-actions">
            <label>
              {t(lang, 'segLower')}
              <input
                type="number"
                value={lower}
                aria-label={t(lang, 'segLowerAria')}
                onChange={(e) => setLower(e.target.value)}
              />
            </label>
            <label>
              {t(lang, 'segUpper')}
              <input
                type="number"
                value={upper}
                aria-label={t(lang, 'segUpperAria')}
                onChange={(e) => setUpper(e.target.value)}
              />
            </label>
          </div>
          <div className="mp-actions">
            <button
              onClick={() => thr && onThresholdSegment(thr.lower, thr.upper)}
              disabled={!canSegment || !thr || segmentBusy}
              title={
                canSegment
                  ? t(lang, 'segThresholdTitle')
                  : t(lang, 'segNeedSeries')
              }
            >
              <Icon name="sliders" />
              <span>{segmentBusy ? t(lang, 'segSegmenting') : t(lang, 'segThreshold')}</span>
            </button>
            <button
              onClick={() => thr && onRegionGrow(thr.lower, thr.upper)}
              disabled={!canSegment || !thr || segmentBusy}
              title={t(lang, 'segRegionGrowTitle')}
            >
              <Icon name="target" />
              <span>{t(lang, 'segRegionGrow')}</span>
            </button>
            <button
              onClick={onNewEmptySegment}
              disabled={!canSegment || segmentBusy}
              title={t(lang, 'segNewEmptyTitle')}
            >
              <Icon name="plusSquare" />
              <span>{t(lang, 'segNewEmpty')}</span>
            </button>
            <button
              onClick={onUndoSegments}
              disabled={!canUndoSegments}
              title={t(lang, 'segUndoTitle')}
            >
              <Icon name="undo" />
              <span>{t(lang, 'mpUndo')}</span>
            </button>
            {onKeepLargestComponent && (
              <button
                onClick={onKeepLargestComponent}
                disabled={!activeSegmentId || segmentBusy}
                title={t(lang, 'segLargestTitle')}
              >
                <Icon name="layers" />
                <span>{t(lang, 'segLargest')}</span>
              </button>
            )}
            {onExportStl && (
              <button
                onClick={onExportStl}
                disabled={!activeSegmentId || segmentBusy}
                title={t(lang, 'segStlTitle')}
              >
                <Icon name="cube" />
                <span>{t(lang, 'segStl')}</span>
              </button>
            )}
            {onExportDicomSeg && (
              <button
                onClick={onExportDicomSeg}
                disabled={segments.length === 0 || segmentBusy}
                title={t(lang, 'segSegTitle')}
              >
                <Icon name="download" />
                <span>{t(lang, 'segSeg')}</span>
              </button>
            )}
          </div>
          {componentSummary && (
            <p className="empty-note ltr" data-testid="seg-component-summary">
              {componentSummary}
            </p>
          )}
          {!thr && (
            <div className="import-errors" role="alert">
              {t(lang, 'segThresholdsInvalid')}
            </div>
          )}
          {segmentError && (
            <div className="import-errors" role="alert">
              {segmentError}
            </div>
          )}

          <h2>{t(lang, 'segBrush')}</h2>
          <div className="mp-actions">
            <label>
              {t(lang, 'segRadius')}
              <input
                type="number"
                min={0.5}
                step={0.5}
                value={brushRadiusMm}
                aria-label={t(lang, 'segBrushRadiusAria')}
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
              title={t(lang, 'segBrushAddTitle')}
            >
              <Icon name="brush" />
              <span>{t(lang, 'segBrushAdd')}</span>
            </button>
            <button
              className={brushArmed && brushMode === 'erase' ? 'active' : ''}
              onClick={() => onBrushArm(brushArmed && brushMode === 'erase' ? null : 'erase')}
              disabled={!activeSegmentId}
              title={t(lang, 'segBrushEraseTitle')}
            >
              <Icon name="eraser" />
              <span>{t(lang, 'segBrushErase')}</span>
            </button>
          </div>
          {brushArmed && (
            <p className="empty-note">
              {tf(lang, 'segBrushArmed', { mode: brushMode === 'add' ? t(lang, 'segBrushAddMode') : t(lang, 'segBrushEraseMode'), r: brushRadiusMm })}
            </p>
          )}
          {!activeSegmentId && segments.length > 0 && (
            <p className="empty-note">
              {t(lang, 'segSelectSegment')}
            </p>
          )}

          {segments.length === 0 ? (
            <p className="empty-note">
              {t(lang, 'segNoSegments')}
            </p>
          ) : (
            <ul className="mp-keylist">
              {segments.map((s) => (
                <li key={s.id} className="mp-item seg-item">
                  <span
                    className="seg-color-dot"
                    style={{ background: s.color }}
                    title={tf(lang, 'segOverlayColour', { c: s.color })}
                  />
                  <button
                    className="mp-item-main"
                    onClick={() => onSelectSegment(s.id)}
                    title={
                      s.id === activeSegmentId
                        ? t(lang, 'segActiveSeg')
                        : t(lang, 'segMakeActive')
                    }
                  >
                    <span className="mp-kind">
                      {s.id === activeSegmentId ? '● ' : ''}
                      {editingId === s.id ? (
                        <input
                          className="mp-edit"
                          value={draft}
                          autoFocus
                          aria-label={t(lang, 'segRenameAria')}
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
                      title={t(lang, 'segRenameTitle')}
                    >
                      <Icon name="pencil" />
                      <span>{t(lang, 'mpEdit')}</span>
                    </button>
                  )}
                  <button
                    className="mp-mini"
                    onClick={() => onToggleSegmentVisible(s.id)}
                    title={s.visible ? t(lang, 'segHideOverlay') : t(lang, 'segShowOverlay')}
                  >
                    {s.visible ? t(lang, 'segHide') : t(lang, 'segShow')}
                  </button>
                  <button
                    className="mp-mini mp-danger"
                    onClick={() => onDeleteSegment(s.id)}
                    title={t(lang, 'segDeleteTitle')}
                  >
                    <Icon name="trash" />
                    <span>{t(lang, 'mpDelete')}</span>
                  </button>
                  <label className="seg-opacity">
                    {t(lang, 'segOpacity')}
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={s.opacity}
                      aria-label={tf(lang, 'segOpacityAria', { name: s.name })}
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
