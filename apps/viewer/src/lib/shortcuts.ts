/**
 * shortcuts.ts — the viewer's keyboard shortcut table (Wave 4, A4-20).
 *
 * Single source of truth for every keyboard binding: App.tsx's keydown
 * handler dispatches from this table, and PreferencesPanel renders it
 * as the in-UI shortcuts reference. Bindings are FIXED in this build —
 * there is no binding editor (see A4-15 scope note in
 * PreferencesPanel): editing risks collisions with browser shortcuts
 * and with the [ / ] study navigation, and the table is small enough
 * to keep as data.
 *
 * Guard rules (enforced by the handler, not the table):
 * - bindings are ignored while typing in an input / textarea / select
 *   or a content-editable element;
 * - Space is ignored while a button has focus (the button's own
 *   activation wins);
 * - measurement-tool keys are ignored in MPR mode (measurements are
 *   unavailable on MPR planes, A4-02) and map to a view-only tool in
 *   patient mode (patientTool derivation in App);
 * - M is a no-op without a multi-slice series (same condition as the
 *   disabled toolbar MPR button).
 */

import type { ActiveTool } from '../components/Viewport';

export interface ShortcutDef {
  /** Key as reported by KeyboardEvent.key (lower-cased for letters). */
  key: string;
  /** Short human label for the reference table. */
  label: string;
  /** What the binding does. */
  action: string;
}

/** Tool keys 1–9, in toolbar order. */
export const TOOL_SHORTCUTS: { key: string; tool: ActiveTool }[] = [
  { key: '1', tool: 'windowlevel' },
  { key: '2', tool: 'zoom' },
  { key: '3', tool: 'pan' },
  { key: '4', tool: 'measure' },
  { key: '5', tool: 'angle' },
  { key: '6', tool: 'roiEllipse' },
  { key: '7', tool: 'roiRect' },
  { key: '8', tool: 'point' },
  { key: '9', tool: 'text' },
];

/** Measurement tools (the subset the MPR / patient guards apply to). */
export const MEASUREMENT_TOOLS: ActiveTool[] = [
  'measure',
  'angle',
  'roiEllipse',
  'roiRect',
  'point',
  'text',
];

/** The full documented shortcut set (tools + actions + navigation). */
export const SHORTCUTS: ShortcutDef[] = [
  ...TOOL_SHORTCUTS.map((t) => ({
    key: t.key,
    label: t.key,
    action: `Select the ${t.tool} tool`,
  })),
  { key: 'L', label: 'L', action: 'Apply the Lung window preset (1500 / −600)' },
  { key: 'B', label: 'B', action: 'Apply the Brain window preset (80 / 40)' },
  { key: 'Space', label: 'Space', action: 'Play / pause stack cine (active viewport)' },
  { key: 'M', label: 'M', action: 'Toggle MPR view (needs a series with 2+ slices)' },
  { key: 'P', label: 'P', action: 'Show / hide the Preferences panel' },
  { key: '[', label: '[', action: 'Previous study' },
  { key: ']', label: ']', action: 'Next study' },
  { key: 'Esc', label: 'Esc', action: 'Close the context menu' },
];

/** Look up the tool for a digit key, or null when the key selects no tool. */
export function toolForKey(key: string): ActiveTool | null {
  return TOOL_SHORTCUTS.find((t) => t.key === key)?.tool ?? null;
}
