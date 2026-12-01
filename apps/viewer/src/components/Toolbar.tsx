import { useState } from 'react';
import { WINDOW_PRESETS, type WindowPreset } from '../lib/windowing';
import {
  DEFAULT_PROTOCOL_ID,
  listProtocols,
  type HangingProtocol,
} from '../lib/hanging';
import HangingProtocolPicker from './HangingProtocolPicker';
import Icon, { type IconName } from './Icon';
import { CINE_FPS_OPTIONS, type ActiveTool, type Voi } from './Viewport';

export type LayoutId = '1x1' | '1x2' | '2x1' | '2x2' | '2x3' | '3x3' | 'custom';

/** Stack view vs MPR view (Milestone D). The 3D slot lives inside MPR. */
export type ViewMode = 'stack' | 'mpr';

export const LAYOUTS: { id: Exclude<LayoutId, 'custom'>; label: string; slots: number; columns: number }[] = [
  { id: '1x1', label: '1×1', slots: 1, columns: 1 },
  { id: '1x2', label: '1×2', slots: 2, columns: 2 },
  { id: '2x1', label: '2×1', slots: 2, columns: 1 },
  { id: '2x2', label: '2×2', slots: 4, columns: 2 },
  { id: '2x3', label: '2×3', slots: 6, columns: 3 },
  { id: '3x3', label: '3×3', slots: 9, columns: 3 },
];

export function gridSpecForLayout(
  layout: LayoutId,
  customGrid?: { rows: number; cols: number },
): { rows: number; columns: number; slots: number } {
  if (layout === 'custom') {
    const rows = Math.max(1, Math.min(4, Math.round(customGrid?.rows ?? 2)));
    const columns = Math.max(1, Math.min(4, Math.round(customGrid?.cols ?? 2)));
    return { rows, columns, slots: rows * columns };
  }
  const found = LAYOUTS.find((l) => l.id === layout) ?? LAYOUTS[0]!;
  return {
    rows: Math.ceil(found.slots / found.columns),
    columns: found.columns,
    slots: found.slots,
  };
}

const LAYOUT_ICONS: Record<Exclude<LayoutId, 'custom'>, IconName> = {
  '1x1': 'layout1x1',
  '1x2': 'layout1x2',
  '2x1': 'layout2x1',
  '2x2': 'layout2x2',
  '2x3': 'layout2x3',
  '3x3': 'layout3x3',
};

interface Props {
  activeTool: ActiveTool;
  onToolChange: (tool: ActiveTool) => void;
  voi: Voi;
  onVoiChange: (voi: Voi) => void;
  invert: boolean;
  onInvertChange: (invert: boolean) => void;
  cinePlaying: boolean;
  onCineToggle: () => void;
  cineFps: number;
  onCineFpsChange: (fps: number) => void;
  onClearMeasurements: () => void;
  hasImages: boolean;
  layout: LayoutId;
  onLayoutChange: (layout: LayoutId) => void;
  customGrid?: { rows: number; cols: number };
  onCustomGridChange?: (grid: { rows: number; cols: number }) => void;
  fullscreen?: boolean;
  onToggleFullscreen?: () => void;
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
  /** MPR needs a series with at least 2 slices to build a volume. */
  mprAvailable: boolean;
  onRotate: (degrees: number) => void;
  onFlipH: () => void;
  onFlipV: () => void;
  /**
   * Hanging protocol (Milestone F1). All optional so existing callers
   * still compile: when omitted the picker lists all protocols, shows
   * the default, and selection is a no-op.
   */
  protocolId?: string;
  protocols?: HangingProtocol[];
  onProtocolChange?: (id: string) => void;
  /** A4-01 — the picker shows its 'session override' note only when true. */
  isOverride?: boolean;
  labelsVisible?: boolean;
  onLabelsToggle?: () => void;
  /** Window presets for the preset select (built-ins + user customs, A4-15). */
  presets?: WindowPreset[];
  /** Hidden tool IDs from PreferencesPanel toolbar customization. */
  hiddenTools?: ActiveTool[];
}

export default function Toolbar({
  activeTool,
  onToolChange,
  voi,
  onVoiChange,
  invert,
  onInvertChange,
  cinePlaying,
  onCineToggle,
  cineFps,
  onCineFpsChange,
  onClearMeasurements,
  hasImages,
  layout,
  onLayoutChange,
  customGrid = { rows: 2, cols: 2 },
  onCustomGridChange,
  fullscreen = false,
  onToggleFullscreen,
  viewMode,
  onViewModeChange,
  mprAvailable,
  onRotate,
  onFlipH,
  onFlipV,
  protocolId = DEFAULT_PROTOCOL_ID,
  protocols = listProtocols(),
  onProtocolChange = () => {},
  isOverride = false,
  labelsVisible = false,
  onLabelsToggle = () => {},
  presets = WINDOW_PRESETS,
  hiddenTools = [],
}: Props) {
  /**
   * Icon-only tool button. The accessible name comes from the explicit
   * aria-label (identical to the old text label), and the title tooltip
   * carries the same help text as before. Icon-only keeps the toolbar
   * to two rows at 1400x900: icon + label on every tool widened it to
   * five rows (200 px), shrinking the viewport and shifting click
   * mapping by a sub-pixel (distance read 50.1 mm instead of 50.0 mm).
   * A4-09: labels are opt-in via the Labels toggle (persisted) —
   * when on, the short label renders next to the icon and the group
   * caption renders above the group; the default (off) toolbar is
   * byte-identical to the icon-only one, so the 50.0 mm distance
   * verification still holds for the default state.
   * A4-02: in MPR mode measurement tools are disabled with the reason
   * (measurements are not available on MPR planes) — App also
   * deactivates any measurement tool on entering MPR, so none can
   * show active there.
   */
  const [openMenu, setOpenMenu] = useState<'layout' | 'moreTools' | 'transform' | 'windowCine' | null>(null);
  const toggleMenu = (m: 'layout' | 'moreTools' | 'transform' | 'windowCine') =>
    setOpenMenu((prev) => (prev === m ? null : m));

  const MPR_MEASUREMENT_DISABLED_REASON =
    'Measurements are not available on MPR planes — use the stack view to measure.';
  const measurementsDisabledInMpr = viewMode === 'mpr';
  const toolButton = (
    tool: ActiveTool,
    icon: IconName,
    label: string,
    title: string,
    isMeasurement = false,
  ) => {
    if (hiddenTools.includes(tool) && activeTool !== tool) {
      return null;
    }
    const disabledByMpr = isMeasurement && measurementsDisabledInMpr;
    return (
      <button
        className={activeTool === tool ? 'active' : ''}
        onClick={() => {
          onToolChange(tool);
          setOpenMenu(null);
        }}
        disabled={!hasImages || disabledByMpr}
        title={disabledByMpr ? MPR_MEASUREMENT_DISABLED_REASON : title}
        aria-label={label}
      >
        <Icon name={icon} />
        {labelsVisible && <span className="tool-label">{label}</span>}
      </button>
    );
  };
  /** A4-09: visible group caption, rendered only when labels are on. */
  const groupCaption = (caption: string) =>
    labelsVisible ? <span className="toolbar-group-caption">{caption}</span> : null;

  const currentLayoutIcon: IconName =
    layout === 'custom' ? 'layout2x2' : LAYOUT_ICONS[layout];
  const secondaryToolsActive = (
    ['magnify', 'cobb', 'bidirectional', 'roiPolygon', 'roiFreehand', 'point', 'text'] as ActiveTool[]
  ).includes(activeTool);

  return (
    <div className="toolbar">
      <div className="toolbar-dropdown-anchor">
        <button
          type="button"
          className={openMenu === 'layout' ? 'active' : ''}
          onClick={() => toggleMenu('layout')}
          aria-expanded={openMenu === 'layout'}
          aria-label="Choose viewport layout"
          title="Select viewport grid layout"
        >
          <Icon name={currentLayoutIcon} />
          <span className="caret">▾</span>
        </button>
        <span
          className={`toolbar-group toolbar-popover${openMenu === 'layout' ? ' is-open' : ' is-closed'}`}
          aria-label="Layout"
        >
          {groupCaption('Layout')}
          {LAYOUTS.map((l) => (
            <button
              key={l.id}
              className={layout === l.id ? 'active' : ''}
              onClick={() => {
                onLayoutChange(l.id);
                setOpenMenu(null);
              }}
              title={`${l.label} layout (${l.slots} viewport${l.slots === 1 ? '' : 's'})`}
              aria-label={l.label}
            >
              <Icon name={LAYOUT_ICONS[l.id]} />
            </button>
          ))}
          {onCustomGridChange && (
            <select
              aria-label="Custom layout grid"
              className={layout === 'custom' ? 'active' : ''}
              value={layout === 'custom' ? `${customGrid.rows}x${customGrid.cols}` : ''}
              onChange={(e) => {
                const parts = e.target.value.split('x').map(Number);
                if (parts.length === 2 && parts[0]! > 0 && parts[1]! > 0) {
                  onCustomGridChange({ rows: parts[0]!, cols: parts[1]! });
                  onLayoutChange('custom');
                  setOpenMenu(null);
                }
              }}
              title="Custom viewport grid (R×C)"
            >
              <option value="" disabled>
                R×C
              </option>
              {['1x3', '1x4', '2x4', '3x2', '3x4', '4x4'].map((spec) => (
                <option key={spec} value={spec}>
                  {spec.replace('x', '×')}
                </option>
              ))}
            </select>
          )}
        </span>
      </div>
      {onToggleFullscreen && (
        <button
          type="button"
          className={fullscreen ? 'active' : ''}
          onClick={onToggleFullscreen}
          disabled={!hasImages}
          title={fullscreen ? 'Restore viewport grid (F)' : 'Maximize active viewport (F)'}
          aria-label={fullscreen ? 'Restore grid' : 'Maximize viewport'}
        >
          <Icon name={fullscreen ? 'minimize' : 'maximize'} />
        </button>
      )}
      <span className="sep" />
      <span className="toolbar-group" aria-label="View mode">
        {groupCaption('View')}
        <button
          className={viewMode === 'stack' ? 'active' : ''}
          onClick={() => onViewModeChange('stack')}
          aria-label="Stack"
          title="Stack view: 2D slices, measurements, cine"
        >
          <Icon name="stack" />
          <span className="mode-text-label">Stack</span>
        </button>
        <button
          className={viewMode === 'mpr' ? 'active' : ''}
          onClick={() => onViewModeChange('mpr')}
          aria-label="MPR"
          disabled={!mprAvailable}
          title={
            mprAvailable
              ? 'MPR view: axial / coronal / sagittal reformats, crosshairs, projections, 3D'
              : 'MPR needs a series with at least 2 slices'
          }
        >
          <Icon name="cube" />
          <span className="mode-text-label">MPR</span>
        </button>
      </span>
      <HangingProtocolPicker
        currentProtocolId={protocolId}
        protocols={protocols}
        onSelect={onProtocolChange}
        disabled={!hasImages}
        isOverride={isOverride}
      />
      <span className="sep" />
      <span className="toolbar-group" aria-label="View tools">
        {groupCaption('View tools')}
        {toolButton('windowlevel', 'contrast', 'WW / WL', 'Left-drag to change window width / level')}
        {toolButton('zoom', 'zoom', 'Zoom', 'Left-drag to zoom')}
        {toolButton('pan', 'move', 'Pan', 'Left-drag to pan')}
        {toolButton('probe', 'probe', 'Probe', 'Inspect pixel intensity & LPS coordinates (I)')}
      </span>
      <span className="toolbar-group" aria-label="Measurement tools">
        {groupCaption('Measure')}
        {toolButton('measure', 'ruler', 'Measure', 'Click two points to measure a distance', true)}
        {toolButton('angle', 'angle', 'Angle', 'Click the vertex first, then two points', true)}
        {toolButton('roiEllipse', 'ellipse', 'Ellipse ROI', 'Drag to draw an ellipse ROI (mean / SD / area)', true)}
        {toolButton('roiRect', 'rect', 'Rect ROI', 'Drag to draw a rectangle ROI (mean / SD / area)', true)}
      </span>
      <div className="toolbar-dropdown-anchor">
        <button
          type="button"
          className={secondaryToolsActive || openMenu === 'moreTools' ? 'active' : ''}
          onClick={() => toggleMenu('moreTools')}
          aria-expanded={openMenu === 'moreTools'}
          aria-label="More measurement and inspection tools"
          title="Magnify, Cobb Angle, Bidirectional, Polygon ROI, Freehand ROI, Point, Text"
        >
          <Icon name="sliders" />
          <span className="caret">▾</span>
        </button>
        <span
          className={`toolbar-group toolbar-popover${openMenu === 'moreTools' ? ' is-open' : ' is-closed'}`}
          aria-label="More tools"
        >
          {toolButton('magnify', 'magnify', 'Magnify', '2.5× magnifying glass lens (Z)')}
          {toolButton('cobb', 'cobb', 'Cobb Angle', 'Click two lines to measure Cobb angle (C)', true)}
          {toolButton('bidirectional', 'bidirectional', 'Bidirectional', 'Long & short axis measurement (D)', true)}
          {toolButton('roiPolygon', 'polygon', 'Polygon ROI', 'Click vertices, double-click to close (G)', true)}
          {toolButton('roiFreehand', 'freehand', 'Freehand ROI', 'Drag to draw a freehand ROI (H)', true)}
          {toolButton('point', 'pin', 'Point', 'Click to drop a labelled point', true)}
          {toolButton('text', 'text', 'Text', 'Click, then type an annotation', true)}
        </span>
      </div>
      <span className="sep" />
      <div className="toolbar-dropdown-anchor">
        <button
          type="button"
          className={openMenu === 'transform' ? 'active' : ''}
          onClick={() => toggleMenu('transform')}
          aria-expanded={openMenu === 'transform'}
          aria-label="Transform tools"
          title="Rotate & Flip active viewport"
        >
          <Icon name="rotateCw" />
          <span className="caret">▾</span>
        </button>
        <span
          className={`toolbar-group toolbar-popover${openMenu === 'transform' ? ' is-open' : ' is-closed'}`}
          aria-label="Transform"
        >
          {groupCaption('Transform')}
          <button
            onClick={() => onRotate(-90)}
            disabled={!hasImages}
            title="Rotate -90° (active viewport)"
            aria-label="⟲ 90°"
          >
            <Icon name="rotateCcw" />
            <span>90°</span>
          </button>
          <button
            onClick={() => onRotate(90)}
            disabled={!hasImages}
            title="Rotate +90° (active viewport)"
            aria-label="⟳ 90°"
          >
            <Icon name="rotateCw" />
            <span>90°</span>
          </button>
          <button
            onClick={onFlipH}
            disabled={!hasImages}
            title="Flip horizontal (active viewport)"
            aria-label="Flip H"
          >
            <Icon name="flipH" />
          </button>
          <button onClick={onFlipV} disabled={!hasImages} title="Flip vertical (active viewport)" aria-label="Flip V">
            <Icon name="flipV" />
          </button>
          <button
            className={invert ? 'active' : ''}
            onClick={() => onInvertChange(!invert)}
            disabled={!hasImages}
            title="Invert grayscale (active viewport)"
            aria-label="Invert"
          >
            <Icon name="invert" />
          </button>
        </span>
      </div>
      <span className="toolbar-group" aria-label="Cine and display">
        {groupCaption('Cine')}
        <button
          onClick={onCineToggle}
          disabled={!hasImages}
          title="Play / pause stack cine (active viewport)"
          aria-label={cinePlaying ? '⏸ Cine' : '▶ Cine'}
        >
          <Icon name={cinePlaying ? 'pause' : 'play'} />
          <span className="cine-label">Cine</span>
        </button>
        <div className="toolbar-dropdown-anchor">
          <button
            type="button"
            className={openMenu === 'windowCine' ? 'active' : ''}
            onClick={() => toggleMenu('windowCine')}
            aria-expanded={openMenu === 'windowCine'}
            aria-label="Window Level & Cine controls"
            title="Window Width/Level, Presets, and Cine FPS"
          >
            <Icon name="contrast" />
            <span className="caret">▾</span>
          </button>
          <span
            className={`toolbar-group toolbar-popover${openMenu === 'windowCine' ? ' is-open' : ' is-closed'}`}
            aria-label="Window and cine parameters"
          >
            <label title="Cine speed (frames per second, active viewport)">
              FPS
              <select
                aria-label="Cine speed"
                value={cineFps}
                disabled={!hasImages}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) onCineFpsChange(v);
                }}
              >
                {CINE_FPS_OPTIONS.map((fps) => (
                  <option key={fps} value={fps}>
                    {fps} fps
                  </option>
                ))}
              </select>
            </label>
            <label>
              WW
              <input
                type="number"
                value={voi.windowWidth}
                min={1}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v) && v > 0) {
                    onVoiChange({ ...voi, windowWidth: v });
                  }
                }}
                disabled={!hasImages}
              />
            </label>
            <label>
              WL
              <input
                type="number"
                value={voi.windowCenter}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) {
                    onVoiChange({ ...voi, windowCenter: v });
                  }
                }}
                disabled={!hasImages}
              />
            </label>
            <select
              aria-label="Window preset"
              value=""
              onChange={(e) => {
                const preset = presets.find((p) => p.name === e.target.value);
                if (preset) {
                  onVoiChange({ windowWidth: preset.windowWidth, windowCenter: preset.windowCenter });
                }
              }}
              disabled={!hasImages}
            >
              <option value="" disabled>
                Preset…
              </option>
              {presets.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.name} ({p.windowWidth}/{p.windowCenter})
                </option>
              ))}
            </select>
          </span>
        </div>
        <button onClick={onClearMeasurements} disabled={!hasImages} title="Clear measurements on the active viewport's current image" aria-label="Clear measures">
          <Icon name="close" />
        </button>
      </span>
      <button
        type="button"
        onClick={onLabelsToggle}
        aria-pressed={labelsVisible}
        title={
          labelsVisible
            ? 'Hide tool labels (saved in Preferences)'
            : 'Show tool labels next to the icons (saved in Preferences)'
        }
        aria-label="Toggle tool labels"
      >
        <Icon name="text" />
      </button>
    </div>
  );
}
