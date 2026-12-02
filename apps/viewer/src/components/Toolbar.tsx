import { useState } from 'react';
import { WINDOW_PRESETS, type WindowPreset } from '../lib/windowing';
import {
  DEFAULT_PROTOCOL_ID,
  listProtocols,
  type HangingProtocol,
} from '../lib/hanging';
import HangingProtocolPicker from './HangingProtocolPicker';
import { t, type UiLanguage } from '../lib/i18n';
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
  /** Window presets for the preset buttons (built-ins + user customs, A4-15). */
  presets?: WindowPreset[];
  /** Hidden tool IDs from PreferencesPanel toolbar customization. */
  hiddenTools?: ActiveTool[];
  /** UI language for chrome labels (Phase 4 §12); defaults to English. */
  language?: UiLanguage;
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
  language = 'en',
}: Props) {
  const lang: UiLanguage = language;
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
   * A4-02: in MPR mode the STACK measurement tools are disabled
   * with the reason (they are not verified on volume viewports) —
   * App also deactivates any measurement tool on entering MPR, so
   * none can show active there. Phase 3 (§11): the MPR view has
   * its own Measure toggle for distances on reformatted planes, so
   * the reason now points there instead of claiming no measurement
   * exists on MPR planes.
   */
  const [openMenu, setOpenMenu] = useState<'layout' | 'moreTools' | 'transform' | 'windowCine' | null>(null);
  const toggleMenu = (m: 'layout' | 'moreTools' | 'transform' | 'windowCine') =>
    setOpenMenu((prev) => (prev === m ? null : m));

  const MPR_MEASUREMENT_DISABLED_REASON = t(lang, 'mprMeasureDisabled');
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
          aria-label={t(lang, 'layoutChoose')}
          title={t(lang, 'layoutTitle')}
        >
          <Icon name={currentLayoutIcon} />
          <span className="caret">▾</span>
        </button>
        <span
          className={`toolbar-group toolbar-popover${openMenu === 'layout' ? ' is-open' : ' is-closed'}`}
          aria-label={t(lang, 'layoutGroup')}
        >
          {groupCaption(t(lang, 'layoutGroup'))}
          {LAYOUTS.map((l) => (
            <button
              key={l.id}
              className={layout === l.id ? 'active' : ''}
              onClick={() => {
                onLayoutChange(l.id);
                setOpenMenu(null);
              }}
              title={`${l.label} ${t(lang, 'layoutWord')} (${l.slots} ${t(lang, l.slots === 1 ? 'viewportSingular' : 'viewportPlural')})`}
              aria-label={l.label}
            >
              <Icon name={LAYOUT_ICONS[l.id]} />
            </button>
          ))}
          {onCustomGridChange && (
            <select
              aria-label={t(lang, 'customGridLabel')}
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
              title={t(lang, 'customGridTitle')}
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
          title={fullscreen ? t(lang, 'fullscreenRestoreTitle') : t(lang, 'fullscreenMaxTitle')}
          aria-label={fullscreen ? t(lang, 'fullscreenRestore') : t(lang, 'fullscreenMax')}
        >
          <Icon name={fullscreen ? 'minimize' : 'maximize'} />
        </button>
      )}
      <span className="sep" />
      <span className="toolbar-group" aria-label={t(lang, 'viewGroup')}>
        {groupCaption(t(lang, 'viewCaption'))}
        <button
          className={viewMode === 'stack' ? 'active' : ''}
          onClick={() => onViewModeChange('stack')}
          aria-label={t(lang, 'viewStack')}
          title={t(lang, 'viewStackTitle')}
        >
          <Icon name="stack" />
          <span className="mode-text-label">{t(lang, 'viewStack')}</span>
        </button>
        <button
          className={viewMode === 'mpr' ? 'active' : ''}
          onClick={() => onViewModeChange('mpr')}
          aria-label={t(lang, 'viewMpr')}
          disabled={!mprAvailable}
          title={
            mprAvailable
              ? t(lang, 'viewMprTitle')
              : t(lang, 'viewMprUnavailable')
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
        language={language}
      />
      <span className="sep" />
      <span className="toolbar-group" aria-label={t(lang, 'viewToolsGroup')}>
        {groupCaption(t(lang, 'viewToolsGroup'))}
        {toolButton('windowlevel', 'contrast', t(lang, 'toolWindowLevel'), t(lang, 'toolWindowLevelTitle'))}
        {toolButton('zoom', 'zoom', t(lang, 'toolZoom'), t(lang, 'toolZoomTitle'))}
        {toolButton('pan', 'move', t(lang, 'toolPan'), t(lang, 'toolPanTitle'))}
        {toolButton('probe', 'probe', t(lang, 'toolProbe'), t(lang, 'toolProbeTitle'))}
      </span>
      <span className="toolbar-group" aria-label={t(lang, 'measureGroup')}>
        {groupCaption(t(lang, 'measureGroup'))}
        {toolButton('measure', 'ruler', t(lang, 'toolMeasure'), t(lang, 'toolMeasureTitle'), true)}
        {toolButton('angle', 'angle', t(lang, 'toolAngle'), t(lang, 'toolAngleTitle'), true)}
        {toolButton('roiEllipse', 'ellipse', t(lang, 'toolRoiEllipse'), t(lang, 'toolRoiEllipseTitle'), true)}
        {toolButton('roiRect', 'rect', t(lang, 'toolRoiRect'), t(lang, 'toolRoiRectTitle'), true)}
      </span>
      <div className="toolbar-dropdown-anchor">
        <button
          type="button"
          className={secondaryToolsActive || openMenu === 'moreTools' ? 'active' : ''}
          onClick={() => toggleMenu('moreTools')}
          aria-expanded={openMenu === 'moreTools'}
          aria-label={t(lang, 'moreToolsLabel')}
          title={t(lang, 'moreToolsTitle')}
        >
          <Icon name="sliders" />
          <span className="caret">▾</span>
        </button>
        <span
          className={`toolbar-group toolbar-popover${openMenu === 'moreTools' ? ' is-open' : ' is-closed'}`}
          aria-label={t(lang, 'moreToolsGroup')}
        >
          {toolButton('magnify', 'magnify', t(lang, 'toolMagnify'), t(lang, 'toolMagnifyTitle'))}
          {toolButton('cobb', 'cobb', t(lang, 'toolCobb'), t(lang, 'toolCobbTitle'), true)}
          {toolButton('bidirectional', 'bidirectional', t(lang, 'toolBidirectional'), t(lang, 'toolBidirectionalTitle'), true)}
          {toolButton('roiPolygon', 'polygon', t(lang, 'toolRoiPolygon'), t(lang, 'toolRoiPolygonTitle'), true)}
          {toolButton('roiFreehand', 'freehand', t(lang, 'toolRoiFreehand'), t(lang, 'toolRoiFreehandTitle'), true)}
          {toolButton('point', 'pin', t(lang, 'toolPoint'), t(lang, 'toolPointTitle'), true)}
          {toolButton('text', 'text', t(lang, 'toolText'), t(lang, 'toolTextTitle'), true)}
        </span>
      </div>
      <span className="sep" />
      <div className="toolbar-dropdown-anchor">
        <button
          type="button"
          className={openMenu === 'transform' ? 'active' : ''}
          onClick={() => toggleMenu('transform')}
          aria-expanded={openMenu === 'transform'}
          aria-label={t(lang, 'transformLabel')}
          title={t(lang, 'transformTitle')}
        >
          <Icon name="rotateCw" />
          <span className="caret">▾</span>
        </button>
        <span
          className={`toolbar-group toolbar-popover${openMenu === 'transform' ? ' is-open' : ' is-closed'}`}
          aria-label={t(lang, 'transformGroup')}
        >
          {groupCaption(t(lang, 'transformGroup'))}
          <button
            onClick={() => onRotate(-90)}
            disabled={!hasImages}
            title={t(lang, 'rotateMinusTitle')}
            aria-label={t(lang, 'rotateCcwLabel')}
          >
            <Icon name="rotateCcw" />
            <span>90°</span>
          </button>
          <button
            onClick={() => onRotate(90)}
            disabled={!hasImages}
            title={t(lang, 'rotatePlusTitle')}
            aria-label={t(lang, 'rotateCwLabel')}
          >
            <Icon name="rotateCw" />
            <span>90°</span>
          </button>
          <button
            onClick={onFlipH}
            disabled={!hasImages}
            title={t(lang, 'flipHTitle')}
            aria-label={t(lang, 'flipH')}
          >
            <Icon name="flipH" />
          </button>
          <button onClick={onFlipV} disabled={!hasImages} title={t(lang, 'flipVTitle')} aria-label={t(lang, 'flipV')}>
            <Icon name="flipV" />
          </button>
          <button
            className={invert ? 'active' : ''}
            onClick={() => onInvertChange(!invert)}
            disabled={!hasImages}
            title={t(lang, 'invertTitle')}
            aria-label={t(lang, 'invertTool')}
          >
            <Icon name="invert" />
          </button>
        </span>
      </div>
      <span className="toolbar-group" aria-label={t(lang, 'cineGroup')}>
        {groupCaption(t(lang, 'cineCaption'))}
        <button
          onClick={onCineToggle}
          disabled={!hasImages}
          title={t(lang, 'cineToggleTitle')}
          aria-label={cinePlaying ? `⏸ ${t(lang, 'cineLabel')}` : `▶ ${t(lang, 'cineLabel')}`}
        >
          <Icon name={cinePlaying ? 'pause' : 'play'} />
          <span className="cine-label">{t(lang, 'cineLabel')}</span>
        </button>
        <div className="toolbar-dropdown-anchor">
          <button
            type="button"
            className={openMenu === 'windowCine' ? 'active' : ''}
            onClick={() => toggleMenu('windowCine')}
            aria-expanded={openMenu === 'windowCine'}
            aria-label={t(lang, 'windowCineLabel')}
            title={t(lang, 'windowCineTitle')}
          >
            <Icon name="contrast" />
            <span className="caret">▾</span>
          </button>
          <span
            className={`toolbar-group toolbar-popover${openMenu === 'windowCine' ? ' is-open' : ' is-closed'}`}
            aria-label={t(lang, 'windowCineGroup')}
          >
            <label title={t(lang, 'fpsTitle')}>
              {t(lang, 'fpsLabel')}
              <select
                aria-label={t(lang, 'fpsAria')}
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
              {t(lang, 'wwLabel')}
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
              {t(lang, 'wlLabel')}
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
            {/* P2 (v0.2.0) — T7: the preset <select> needed TWO clicks
                inside the popover (open dropdown + pick option), so a
                preset apply cost 3 clicks total (toggle + open + pick).
                One button per preset applies it in ONE click: toggle
                (1) + preset button (2) = 2 clicks. The buttons carry
                the same names/values as the old options (built-ins +
                user customs), so custom presets keep working; the
                full WW/WL shows in the title tooltip. A <select>
                cannot be one click — this is the smallest change that
                meets the target without widening the main toolbar row
                (toolbar slack is 0 px at 1280x720, so a main-row
                select would force horizontal scrolling). */}
            <span
              className="preset-buttons"
              role="group"
              aria-label={t(lang, 'presetAria')}
            >
              {presets.map((p) => (
                <button
                  key={p.name}
                  type="button"
                  onClick={() => {
                    onVoiChange({ windowWidth: p.windowWidth, windowCenter: p.windowCenter });
                  }}
                  disabled={!hasImages}
                  title={`${p.name} (${p.windowWidth}/${p.windowCenter})`}
                  aria-label={`${t(lang, 'presetAria')}: ${p.name} (${p.windowWidth}/${p.windowCenter})`}
                >
                  {p.name}
                </button>
              ))}
            </span>
          </span>
        </div>
        <button onClick={onClearMeasurements} disabled={!hasImages} title={t(lang, 'clearMeasuresTitle')} aria-label={t(lang, 'clearMeasures')}>
          <Icon name="close" />
        </button>
      </span>
      <button
        type="button"
        onClick={onLabelsToggle}
        aria-pressed={labelsVisible}
        title={
          labelsVisible
            ? t(lang, 'labelsHideTitle')
            : t(lang, 'labelsShowTitle')
        }
        aria-label={t(lang, 'labelsToggle')}
      >
        <Icon name="text" />
      </button>
    </div>
  );
}
