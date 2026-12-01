/**
 * PreferencesPanel.tsx — Full workstation preferences.
 *
 * - Custom window presets (add / delete, persisted locally)
 * - Custom hanging protocols (add / delete, persisted locally)
 * - Toolbar labels + tool visibility customization (`hiddenTools`)
 * - Keyboard bindings editor with collision detection & reset
 * - Mouse button / wheel assignments
 * - Viewport overlay visibility toggles
 * - Workstation theme & UI language (`en` | `ar`)
 */

import { useState } from 'react';
import {
  effectiveShortcuts,
  validateKeyBinding,
  type MouseBindings,
  type ShortcutActionId,
} from '../lib/shortcuts';
import {
  DEFAULT_OVERLAY_CONFIG,
  allPresets,
  validateCustomPreset,
  type OverlayConfig,
  type ViewerPreferences,
  type WorkstationTheme,
} from '../lib/preferences';
import { type HangingProtocol } from '../lib/hanging';
import type { ActiveTool } from './Viewport';
import type { LayoutId } from './Toolbar';
import { WINDOW_PRESETS } from '../lib/windowing';
import Icon from './Icon';

const CUSTOMIZABLE_TOOLS: { id: ActiveTool; label: string }[] = [
  { id: 'windowlevel', label: 'Window / Level' },
  { id: 'zoom', label: 'Zoom' },
  { id: 'pan', label: 'Pan' },
  { id: 'probe', label: 'Pixel Probe' },
  { id: 'magnify', label: 'Magnify' },
  { id: 'measure', label: 'Length' },
  { id: 'angle', label: 'Angle' },
  { id: 'cobb', label: 'Cobb Angle' },
  { id: 'bidirectional', label: 'Bidirectional' },
  { id: 'roiEllipse', label: 'Ellipse ROI' },
  { id: 'roiRect', label: 'Rect ROI' },
  { id: 'roiPolygon', label: 'Polygon ROI' },
  { id: 'roiFreehand', label: 'Freehand ROI' },
  { id: 'point', label: 'Point' },
  { id: 'text', label: 'Text' },
];

const OVERLAY_FIELDS: { key: keyof OverlayConfig; label: string }[] = [
  { key: 'patientInfo', label: 'Patient name & ID' },
  { key: 'studyInfo', label: 'Study / series info' },
  { key: 'windowLevel', label: 'WW / WL readout' },
  { key: 'sliceInfo', label: 'Slice / frame counter' },
  { key: 'scaleIndicator', label: 'Calibrated scale ruler' },
  { key: 'orientationMarkers', label: 'Orientation markers (A/P/L/R/S/I)' },
];

export interface PreferencesPanelProps {
  preferences: ViewerPreferences;
  onPreferencesChange: (next: ViewerPreferences) => void;
  /** Panel open / closed (collapsible; 'P' toggles it too). */
  open: boolean;
  onToggleOpen: () => void;
}

export default function PreferencesPanel({
  preferences,
  onPreferencesChange,
  open,
  onToggleOpen,
}: PreferencesPanelProps) {
  const [name, setName] = useState('');
  const [ww, setWw] = useState('');
  const [wl, setWl] = useState('');
  const [error, setError] = useState<string | null>(null);

  const [protoName, setProtoName] = useState('');
  const [protoModality, setProtoModality] = useState('CT');
  const [protoLayout, setProtoLayout] = useState<Exclude<LayoutId, 'custom'>>('1x2');
  const [protoError, setProtoError] = useState<string | null>(null);

  const [keyError, setKeyError] = useState<string | null>(null);

  const addPreset = () => {
    const width = Number(ww);
    const level = Number(wl);
    const problem = validateCustomPreset(preferences, name, width, level);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    onPreferencesChange({
      ...preferences,
      customPresets: [
        ...preferences.customPresets,
        { name: name.trim(), windowWidth: width, windowCenter: level },
      ],
    });
    setName('');
    setWw('');
    setWl('');
  };

  const deletePreset = (presetName: string) => {
    onPreferencesChange({
      ...preferences,
      customPresets: preferences.customPresets.filter((p) => p.name !== presetName),
    });
  };

  const addProtocol = () => {
    const clean = protoName.trim();
    if (!clean) {
      setProtoError('Protocol name is required.');
      return;
    }
    const modalities = protoModality
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    const slotCount =
      protoLayout === '1x1'
        ? 1
        : protoLayout === '1x2' || protoLayout === '2x1'
          ? 2
          : protoLayout === '2x2'
            ? 4
            : protoLayout === '2x3'
              ? 6
              : 9;
    const protocol: HangingProtocol = {
      id: `custom-${Date.now().toString(36)}`,
      name: clean,
      modality: modalities,
      layout: protoLayout,
      displaySets: Array.from({ length: slotCount }, (_, idx) => ({
        seriesSelector: idx === 0 ? 'first' : 'all',
        viewportSlot: idx,
      })),
    };
    setProtoError(null);
    onPreferencesChange({
      ...preferences,
      customProtocols: [...preferences.customProtocols, protocol],
    });
    setProtoName('');
  };

  const deleteProtocol = (id: string) => {
    onPreferencesChange({
      ...preferences,
      customProtocols: preferences.customProtocols.filter((p) => p.id !== id),
    });
  };

  const toggleHiddenTool = (tool: ActiveTool) => {
    const hidden = preferences.hiddenTools.includes(tool)
      ? preferences.hiddenTools.filter((t) => t !== tool)
      : [...preferences.hiddenTools, tool];
    onPreferencesChange({ ...preferences, hiddenTools: hidden });
  };

  const updateKeyBinding = (actionId: ShortcutActionId, rawKey: string) => {
    const problem = validateKeyBinding(actionId, rawKey, preferences.keyBindings);
    if (problem) {
      setKeyError(problem);
      return;
    }
    setKeyError(null);
    onPreferencesChange({
      ...preferences,
      keyBindings: {
        ...preferences.keyBindings,
        [actionId]: rawKey.trim(),
      },
    });
  };

  const updateMouseBinding = <K extends keyof MouseBindings>(key: K, val: MouseBindings[K]) => {
    onPreferencesChange({
      ...preferences,
      mouseBindings: { ...preferences.mouseBindings, [key]: val },
    });
  };

  const toggleOverlay = (key: keyof OverlayConfig) => {
    const current = preferences.overlays ?? DEFAULT_OVERLAY_CONFIG;
    onPreferencesChange({
      ...preferences,
      overlays: { ...current, [key]: !current[key] },
    });
  };

  const shortcuts = effectiveShortcuts(preferences.keyBindings);

  return (
    <div className="settings" data-testid="preferences-panel">
      <h2>
        Preferences
        <button
          type="button"
          className="mp-mini"
          onClick={onToggleOpen}
          aria-expanded={open}
          data-testid="toggle-preferences"
          title={open ? 'Hide the Preferences panel (shortcut: P)' : 'Show the Preferences panel (shortcut: P)'}
          style={{ marginInlineStart: 8 }}
        >
          {open ? 'Hide' : 'Show'}
        </button>
      </h2>
      {open && (
        <>
          <div className="mp-group-title">Appearance &amp; Language</div>
          <div className="prefs-row">
            <label htmlFor="pref-theme">Theme</label>
            <select
              id="pref-theme"
              value={preferences.theme}
              onChange={(e) =>
                onPreferencesChange({
                  ...preferences,
                  theme: e.target.value as WorkstationTheme,
                })
              }
            >
              <option value="obsidian">VIARA Obsidian Emerald (Default)</option>
              <option value="midnight">Midnight Slate</option>
              <option value="high-contrast">High Contrast Dark</option>
            </select>
          </div>
          <div className="prefs-row">
            <label htmlFor="pref-lang">Language</label>
            <select
              id="pref-lang"
              value={preferences.language}
              onChange={(e) =>
                onPreferencesChange({
                  ...preferences,
                  language: e.target.value === 'ar' ? 'ar' : 'en',
                })
              }
            >
              <option value="en">English (LTR)</option>
              <option value="ar">العربية (RTL)</option>
            </select>
          </div>
          <label className="prefs-row">
            <input
              type="checkbox"
              checked={preferences.labelsVisible}
              onChange={(e) =>
                onPreferencesChange({ ...preferences, labelsVisible: e.target.checked })
              }
            />
            {' '}Show tool labels next to toolbar icons
          </label>

          <div className="mp-group-title">Viewport Overlays</div>
          <div className="prefs-grid">
            {OVERLAY_FIELDS.map((field) => (
              <label key={field.key} className="prefs-row">
                <input
                  type="checkbox"
                  checked={preferences.overlays[field.key]}
                  onChange={() => toggleOverlay(field.key)}
                />
                {' '}{field.label}
              </label>
            ))}
          </div>

          <div className="mp-group-title">Toolbar Tools Visibility</div>
          <div className="prefs-grid">
            {CUSTOMIZABLE_TOOLS.map((tool) => (
              <label key={tool.id} className="prefs-row">
                <input
                  type="checkbox"
                  checked={!preferences.hiddenTools.includes(tool.id)}
                  onChange={() => toggleHiddenTool(tool.id)}
                />
                {' '}{tool.label}
              </label>
            ))}
          </div>

          <div className="mp-group-title">Window Presets</div>
          <div className="mp-storage">
            Built-in:{' '}
            {WINDOW_PRESETS.map((p) => `${p.name} (${p.windowWidth}/${p.windowCenter})`).join(', ')}
          </div>
          {preferences.customPresets.length > 0 && (
            <ul className="mp-keylist">
              {preferences.customPresets.map((p) => (
                <li key={p.name} className="prefs-row">
                  <span className="ltr">
                    {p.name} ({p.windowWidth}/{p.windowCenter})
                  </span>
                  <button
                    type="button"
                    className="mp-mini mp-danger"
                    onClick={() => deletePreset(p.name)}
                    title={`Delete the custom preset “${p.name}”`}
                  >
                    Delete
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="prefs-row">
            <input
              type="text"
              aria-label="New preset name"
              placeholder="Preset name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              style={{ flex: 1, minWidth: 0 }}
            />
            <input
              type="number"
              aria-label="New preset window width"
              placeholder="WW"
              value={ww}
              onChange={(e) => setWw(e.target.value)}
              style={{ width: 64 }}
            />
            <input
              type="number"
              aria-label="New preset window level"
              placeholder="WL"
              value={wl}
              onChange={(e) => setWl(e.target.value)}
              style={{ width: 64 }}
            />
            <button type="button" onClick={addPreset} title="Add this window preset (saved on this device)">
              Add preset
            </button>
          </div>
          {error && (
            <div className="status error" role="alert">
              {error}
            </div>
          )}

          <div className="mp-group-title">Custom Hanging Protocols</div>
          {preferences.customProtocols.length > 0 && (
            <ul className="mp-keylist">
              {preferences.customProtocols.map((p) => (
                <li key={p.id} className="prefs-row">
                  <span>
                    {p.name} ({p.modality.join('/') || 'Any'}, {p.layout})
                  </span>
                  <button
                    type="button"
                    className="mp-mini mp-danger"
                    onClick={() => deleteProtocol(p.id)}
                  >
                    Delete
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="prefs-row">
            <input
              type="text"
              aria-label="Custom protocol name"
              placeholder="Protocol name"
              value={protoName}
              onChange={(e) => setProtoName(e.target.value)}
              style={{ flex: 1, minWidth: 0 }}
            />
            <input
              type="text"
              aria-label="Protocol modality"
              placeholder="CT,MR"
              value={protoModality}
              onChange={(e) => setProtoModality(e.target.value)}
              style={{ width: 58 }}
            />
            <select
              aria-label="Protocol layout"
              value={protoLayout}
              onChange={(e) => setProtoLayout(e.target.value as Exclude<LayoutId, 'custom'>)}
            >
              <option value="1x1">1×1</option>
              <option value="1x2">1×2</option>
              <option value="2x1">2×1</option>
              <option value="2x2">2×2</option>
              <option value="2x3">2×3</option>
              <option value="3x3">3×3</option>
            </select>
            <button type="button" onClick={addProtocol}>
              Add
            </button>
          </div>
          {protoError && (
            <div className="status error" role="alert">
              {protoError}
            </div>
          )}

          <div className="mp-group-title">Mouse Bindings</div>
          <div className="prefs-row">
            <label htmlFor="mouse-middle">Middle click</label>
            <select
              id="mouse-middle"
              value={preferences.mouseBindings.middle}
              onChange={(e) =>
                updateMouseBinding('middle', e.target.value as MouseBindings['middle'])
              }
            >
              <option value="pan">Pan</option>
              <option value="zoom">Zoom</option>
              <option value="windowlevel">Window / Level</option>
            </select>
          </div>
          <div className="prefs-row">
            <label htmlFor="mouse-right">Right click</label>
            <select
              id="mouse-right"
              value={preferences.mouseBindings.right}
              onChange={(e) =>
                updateMouseBinding('right', e.target.value as MouseBindings['right'])
              }
            >
              <option value="contextmenu">Context Menu</option>
              <option value="zoom">Zoom</option>
              <option value="windowlevel">Window / Level</option>
            </select>
          </div>
          <div className="prefs-row">
            <label htmlFor="mouse-wheel">Wheel</label>
            <select
              id="mouse-wheel"
              value={preferences.mouseBindings.wheel}
              onChange={(e) =>
                updateMouseBinding('wheel', e.target.value as MouseBindings['wheel'])
              }
            >
              <option value="stack">Scroll Slice / Frame</option>
              <option value="zoom">Zoom</option>
            </select>
          </div>

          <div className="mp-group-title">
            Keyboard Shortcuts
            {Object.keys(preferences.keyBindings).length > 0 && (
              <button
                type="button"
                className="mp-mini"
                style={{ marginInlineStart: 8 }}
                onClick={() => {
                  setKeyError(null);
                  onPreferencesChange({ ...preferences, keyBindings: {} });
                }}
              >
                Reset keys
              </button>
            )}
          </div>
          {keyError && (
            <div className="status error" role="alert">
              {keyError}
            </div>
          )}
          <table className="prefs-shortcuts">
            <tbody>
              {shortcuts.map((s) => (
                <tr key={s.id}>
                  <td>
                    <input
                      type="text"
                      aria-label={`Key for ${s.action}`}
                      value={s.label}
                      maxLength={12}
                      style={{ width: 52, textAlign: 'center' }}
                      onChange={(e) => updateKeyBinding(s.id, e.target.value)}
                    />
                  </td>
                  <td>{s.action}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="panel-note">
            All {allPresets(preferences).length} presets are stored on this device.{' '}
            <Icon name="sliders" size={12} />
          </p>
        </>
      )}
    </div>
  );
}
