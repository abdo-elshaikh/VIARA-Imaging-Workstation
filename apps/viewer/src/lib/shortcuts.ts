/**
 * shortcuts.ts — the viewer's keyboard & mouse binding system.
 *
 * Single source of truth for default + user-customized bindings.
 * Preserves all Wave 4 defaults (`1`-`9` tools, `L`/`B`, `Space`, `M`,
 * `P`, `[`/`]`, `Esc`) and adds `F` (fullscreen viewport) + customizable
 * keyboard & mouse bindings with collision validation.
 */

import type { ActiveTool } from '../components/Viewport';

export type ShortcutActionId =
  | 'tool:windowlevel'
  | 'tool:zoom'
  | 'tool:pan'
  | 'tool:measure'
  | 'tool:angle'
  | 'tool:roiEllipse'
  | 'tool:roiRect'
  | 'tool:point'
  | 'tool:text'
  | 'tool:probe'
  | 'tool:magnify'
  | 'tool:cobb'
  | 'tool:bidirectional'
  | 'tool:roiPolygon'
  | 'tool:roiFreehand'
  | 'preset:lung'
  | 'preset:brain'
  | 'cine:toggle'
  | 'view:mpr'
  | 'view:fullscreen'
  | 'panel:preferences'
  | 'study:prev'
  | 'study:next'
  | 'menu:close';

export interface ShortcutDef {
  id: ShortcutActionId;
  /** Key as reported by KeyboardEvent.key (lower-cased for letters). */
  key: string;
  /** Short human label for the reference table. */
  label: string;
  /** What the binding does. */
  action: string;
}

export interface MouseBindings {
  left: ActiveTool;
  middle: 'pan' | 'zoom' | 'windowlevel';
  right: 'contextmenu' | 'zoom' | 'windowlevel';
  wheel: 'stack' | 'zoom';
}

export const DEFAULT_MOUSE_BINDINGS: MouseBindings = {
  left: 'windowlevel',
  middle: 'pan',
  right: 'contextmenu',
  wheel: 'stack',
};

/** Every tool id, for validating a stored left-click binding. */
export const ALL_ACTIVE_TOOLS: ActiveTool[] = [
  'windowlevel',
  'zoom',
  'pan',
  'probe',
  'magnify',
  'measure',
  'angle',
  'cobb',
  'bidirectional',
  'roiEllipse',
  'roiRect',
  'roiPolygon',
  'roiFreehand',
  'point',
  'text',
];

/** Tool keys 1–9, in toolbar order. */
export const TOOL_SHORTCUTS: { key: string; tool: ActiveTool }[] = [  { key: '1', tool: 'windowlevel' },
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
  'cobb',
  'bidirectional',
  'roiEllipse',
  'roiRect',
  'roiPolygon',
  'roiFreehand',
  'point',
  'text',
];

/** The full documented shortcut set (tools + actions + navigation). */
export const SHORTCUTS: ShortcutDef[] = [
  ...TOOL_SHORTCUTS.map((t) => ({
    id: `tool:${t.tool}` as ShortcutActionId,
    key: t.key,
    label: t.key,
    action: `Select the ${t.tool} tool`,
  })),
  { id: 'tool:probe', key: 'i', label: 'I', action: 'Select Pixel Probe tool' },
  { id: 'tool:magnify', key: 'z', label: 'Z', action: 'Select Magnifying Glass tool' },
  { id: 'tool:cobb', key: 'c', label: 'C', action: 'Select Cobb Angle tool' },
  { id: 'tool:bidirectional', key: 'd', label: 'D', action: 'Select Bidirectional measurement tool' },
  { id: 'tool:roiPolygon', key: 'g', label: 'G', action: 'Select Polygon ROI tool' },
  { id: 'tool:roiFreehand', key: 'h', label: 'H', action: 'Select Freehand ROI tool' },
  { id: 'preset:lung', key: 'L', label: 'L', action: 'Apply the Lung window preset (1500 / −600)' },
  { id: 'preset:brain', key: 'B', label: 'B', action: 'Apply the Brain window preset (80 / 40)' },
  { id: 'cine:toggle', key: 'Space', label: 'Space', action: 'Play / pause stack cine (active viewport)' },
  { id: 'view:mpr', key: 'M', label: 'M', action: 'Toggle MPR view (needs a series with 2+ slices)' },
  { id: 'view:fullscreen', key: 'F', label: 'F', action: 'Maximize / restore active viewport' },
  { id: 'panel:preferences', key: 'P', label: 'P', action: 'Show / hide the Preferences panel' },
  { id: 'study:prev', key: '[', label: '[', action: 'Previous study' },
  { id: 'study:next', key: ']', label: ']', action: 'Next study' },
  { id: 'menu:close', key: 'Esc', label: 'Esc', action: 'Close context menu / exit fullscreen' },
];

export type KeyBindingsMap = Partial<Record<ShortcutActionId, string>>;

function normalizeKey(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.toLowerCase() === 'space' || trimmed === ' ') return ' ';
  if (trimmed.toLowerCase() === 'esc' || trimmed.toLowerCase() === 'escape') return 'escape';
  return trimmed.length === 1 ? trimmed.toLowerCase() : trimmed.toLowerCase();
}

export function effectiveShortcuts(customBindings: KeyBindingsMap = {}): ShortcutDef[] {
  return SHORTCUTS.map((def) => {
    const custom = customBindings[def.id];
    if (!custom || custom.trim() === '') return def;
    const clean = custom.trim();
    return {
      ...def,
      key: clean,
      label: clean.length === 1 ? clean.toUpperCase() : clean,
    };
  });
}

/** Resolve which action id a keyboard event key triggers given optional custom bindings. */
export function resolveActionForKey(
  eventKey: string,
  customBindings: KeyBindingsMap = {},
): ShortcutActionId | null {
  const norm = normalizeKey(eventKey);
  const defs = effectiveShortcuts(customBindings);
  for (const def of defs) {
    if (normalizeKey(def.key) === norm) return def.id;
  }
  return null;
}

/** Validate a proposed key binding against existing bindings (returns error or null). */
export function validateKeyBinding(
  actionId: ShortcutActionId,
  newKey: string,
  customBindings: KeyBindingsMap = {},
): string | null {
  const clean = newKey.trim();
  if (!clean) return 'Key cannot be empty.';
  if (clean.length > 12) return 'Key name is too long.';
  const norm = normalizeKey(clean);
  const collision = effectiveShortcuts(customBindings).find(
    (s) => s.id !== actionId && normalizeKey(s.key) === norm,
  );
  if (collision) {
    return `Key "${clean}" is already assigned to "${collision.action}".`;
  }
  return null;
}

/** Look up the tool for a digit key (or custom tool binding), or null. */
export function toolForKey(key: string, customBindings: KeyBindingsMap = {}): ActiveTool | null {
  const action = resolveActionForKey(key, customBindings);
  if (action && action.startsWith('tool:')) {
    return action.slice(5) as ActiveTool;
  }
  return TOOL_SHORTCUTS.find((t) => t.key === key)?.tool ?? null;
}
