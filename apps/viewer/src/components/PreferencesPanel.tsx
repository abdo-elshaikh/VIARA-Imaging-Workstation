/**
 * PreferencesPanel.tsx — minimal viewer preferences (Wave 4, A4-15).
 *
 * The first preferences surface this viewer has ever had; scope is
 * deliberately minimal and is stated honestly in the panel itself:
 *
 * - Custom window presets: add / delete, persisted (localStorage,
 *   lib/preferences.ts). Built-ins are listed read-only.
 * - Toolbar labels toggle (A4-09): persisted; the toolbar applies it.
 * - Keyboard shortcuts reference (A4-20): the fixed binding table
 *   from lib/shortcuts.ts, rendered read-only.
 *
 * NOT built (recorded scope cut, see the Wave 4 evidence doc):
 * hanging-protocol editing (protocols are fixed data in
 * lib/hanging.ts — pick one per session from the toolbar Protocol
 * picker) and key-binding editing (bindings are fixed data; editing
 * risks collisions with browser shortcuts and the [ / ] navigation).
 * The panel says so instead of implying a full settings system.
 */

import { useState } from 'react';
import { SHORTCUTS } from '../lib/shortcuts';
import {
  allPresets,
  validateCustomPreset,
  type ViewerPreferences,
} from '../lib/preferences';
import { WINDOW_PRESETS } from '../lib/windowing';
import Icon from './Icon';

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
          <p className="panel-note">
            Minimal preferences (Wave 4): custom window presets and the
            toolbar labels toggle, stored on this device only. Protocol
            editing and key-binding editing are not part of this panel —
            protocols are fixed data (pick one per session from the
            toolbar Protocol picker) and bindings are fixed (see the
            shortcuts list below).
          </p>

          <div className="mp-group-title">Toolbar labels</div>
          <label className="prefs-row">
            <input
              type="checkbox"
              checked={preferences.labelsVisible}
              onChange={(e) =>
                onPreferencesChange({ ...preferences, labelsVisible: e.target.checked })
              }
            />
            {' '}Show tool labels next to the toolbar icons
          </label>

          <div className="mp-group-title">Window presets</div>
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
              style={{ width: 70 }}
            />
            <input
              type="number"
              aria-label="New preset window level"
              placeholder="WL"
              value={wl}
              onChange={(e) => setWl(e.target.value)}
              style={{ width: 70 }}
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

          <div className="mp-group-title">Keyboard shortcuts</div>
          <table className="prefs-shortcuts">
            <tbody>
              {SHORTCUTS.map((s) => (
                <tr key={s.key}>
                  <td>{s.label}</td>
                  <td>{s.action}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="panel-note">
            Key bindings are fixed in this build — there is no binding
            editor yet. Shortcuts are ignored while typing in a field,
            and measurement shortcuts do nothing on MPR planes or in
            Patient Viewer.
          </p>
          <p className="panel-note">
            All {allPresets(preferences).length} presets are available in
            the toolbar and patient preset selects.{' '}
            <Icon name="sliders" size={12} />
          </p>
        </>
      )}
    </div>
  );
}
