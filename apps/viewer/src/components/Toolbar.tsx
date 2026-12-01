import { WINDOW_PRESETS, type WindowPreset } from '../lib/windowing';
import {
  DEFAULT_PROTOCOL_ID,
  listProtocols,
  type HangingProtocol,
} from '../lib/hanging';
import HangingProtocolPicker from './HangingProtocolPicker';
import Icon, { type IconName } from './Icon';
import { CINE_FPS_OPTIONS, type ActiveTool, type Voi } from './Viewport';

export type LayoutId = '1x1' | '1x2' | '2x1' | '2x2' | '2x3';

/** Stack view vs MPR view (Milestone D). The 3D slot lives inside MPR. */
export type ViewMode = 'stack' | 'mpr';

export const LAYOUTS: { id: LayoutId; label: string; slots: number; columns: number }[] = [
  { id: '1x1', label: '1×1', slots: 1, columns: 1 },
  { id: '1x2', label: '1×2', slots: 2, columns: 2 },
  { id: '2x1', label: '2×1', slots: 2, columns: 1 },
  { id: '2x2', label: '2×2', slots: 4, columns: 2 },
  { id: '2x3', label: '2×3', slots: 6, columns: 3 },
];

const LAYOUT_ICONS: Record<LayoutId, IconName> = {
  '1x1': 'layout1x1',
  '1x2': 'layout1x2',
  '2x1': 'layout2x1',
  '2x2': 'layout2x2',
  '2x3': 'layout2x3',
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
  /**
   * A4-09 — visible tool labels (persisted in Preferences, default
   * off). Icon-only is the default because labelled tools widened the
   * toolbar to five rows and shifted the distance readout to 50.1 mm
   * (see the note on toolButton below); the toggle is opt-in, so the
   * default toolbar is unchanged. When on, every tool button shows
   * its short label and every group shows a visible caption — group
   * identity no longer lives only in title attributes.
   */
  labelsVisible?: boolean;
  onLabelsToggle?: () => void;
  /** Window presets for the preset select (built-ins + user customs, A4-15). */
  presets?: WindowPreset[];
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
    const disabledByMpr = isMeasurement && measurementsDisabledInMpr;
    return (
      <button
        className={activeTool === tool ? 'active' : ''}
        onClick={() => onToolChange(tool)}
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

  return (
    <div className="toolbar">
      <span className="toolbar-group" aria-label="Layout">
        {groupCaption('Layout')}
        {LAYOUTS.map((l) => (
          <button
            key={l.id}
            className={layout === l.id ? 'active' : ''}
            onClick={() => onLayoutChange(l.id)}
            title={`${l.label} layout (${l.slots} viewport${l.slots === 1 ? '' : 's'})`}
            aria-label={l.label}
          >
            <Icon name={LAYOUT_ICONS[l.id]} />
          </button>
        ))}
      </span>
      <span className="sep" />
      <span className="toolbar-group" aria-label="View mode">
        {groupCaption('View')}
        <button
          className={viewMode === 'stack' ? 'active' : ''}
          onClick={() => onViewModeChange('stack')}
          title="Stack view: 2D slices, measurements, cine"
        >
          <Icon name="stack" />
          <span>Stack</span>
        </button>
        <button
          className={viewMode === 'mpr' ? 'active' : ''}
          onClick={() => onViewModeChange('mpr')}
          disabled={!mprAvailable}
          title={
            mprAvailable
              ? 'MPR view: axial / coronal / sagittal reformats, crosshairs, projections, 3D'
              : 'MPR needs a series with at least 2 slices'
          }
        >
          <Icon name="cube" />
          <span>MPR</span>
        </button>
      </span>
      <span className="sep" />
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
      </span>
      <span className="toolbar-group" aria-label="Measurement tools">
        {groupCaption('Measure')}
        {toolButton('measure', 'ruler', 'Measure', 'Click two points to measure a distance', true)}
        {toolButton('angle', 'angle', 'Angle', 'Click the vertex first, then two points', true)}
        {toolButton('roiEllipse', 'ellipse', 'Ellipse ROI', 'Drag to draw an ellipse ROI (mean / SD / area)', true)}
        {toolButton('roiRect', 'rect', 'Rect ROI', 'Drag to draw a rectangle ROI (mean / SD / area)', true)}
        {toolButton('point', 'pin', 'Point', 'Click to drop a labelled point', true)}
        {toolButton('text', 'text', 'Text', 'Click, then type an annotation', true)}
      </span>
      <span className="sep" />
      <span className="toolbar-group" aria-label="Transform">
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
      <span className="sep" />
      <span className="toolbar-group" aria-label="Cine and display">
        {groupCaption('Cine')}
        <button
          onClick={onCineToggle}
          disabled={!hasImages}
          title="Play / pause stack cine (active viewport)"
          aria-label={cinePlaying ? '⏸ Cine' : '▶ Cine'}
        >
          <Icon name={cinePlaying ? 'pause' : 'play'} />
          <span>Cine</span>
        </button>
        <label title="Cine speed (frames per second, active viewport)">
          fps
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
                {fps}
              </option>
            ))}
          </select>
        </label>
        <button onClick={onClearMeasurements} disabled={!hasImages} title="Clear measurements on the active viewport's current image" aria-label="Clear measures">
          <Icon name="close" />
        </button>
      </span>
      <span className="sep" />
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
      {/* A4-09: labels toggle — always labelled itself so it can be
          found without hovering; persisted via Preferences. */}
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
        <span>Labels</span>
      </button>
    </div>
  );
}
