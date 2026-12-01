/**
 * shortcuts.test.ts — Wave 4 A4-20 unit tests for shortcuts.ts.
 *
 * The table is data, so the tests pin its invariants: every key is
 * unique, the digit keys cover exactly the nine toolbar tools in
 * toolbar order, no binding collides with the [ / ] study navigation,
 * and every documented key has a non-empty action description (the
 * Preferences panel renders this table verbatim).
 */
import { describe, expect, it } from 'vitest';
import {
  MEASUREMENT_TOOLS,
  SHORTCUTS,
  TOOL_SHORTCUTS,
  effectiveShortcuts,
  resolveActionForKey,
  toolForKey,
  validateKeyBinding,
} from './shortcuts';

describe('TOOL_SHORTCUTS', () => {
  it('covers the nine toolbar tools on keys 1–9 in toolbar order', () => {
    expect(TOOL_SHORTCUTS.map((t) => t.key)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9']);
    expect(TOOL_SHORTCUTS.map((t) => t.tool)).toEqual([
      'windowlevel',
      'zoom',
      'pan',
      'measure',
      'angle',
      'roiEllipse',
      'roiRect',
      'point',
      'text',
    ]);
  });

  it('toolForKey resolves digits and returns null for anything else', () => {
    expect(toolForKey('4')).toBe('measure');
    expect(toolForKey('9')).toBe('text');
    expect(toolForKey('0')).toBeNull();
    expect(toolForKey('l')).toBeNull();
  });
});

describe('MEASUREMENT_TOOLS', () => {
  it('covers all measurement and annotation tools gated on MPR/patient mode', () => {
    expect(MEASUREMENT_TOOLS).toEqual([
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
    ]);
  });
});

describe('custom key bindings', () => {
  it('resolves custom key bindings and rejects collisions', () => {
    expect(validateKeyBinding('tool:probe', '1')).toMatch(/already assigned/);
    expect(validateKeyBinding('tool:probe', 'q')).toBeNull();
    const custom = { 'tool:probe': 'q' };
    expect(resolveActionForKey('Q', custom)).toBe('tool:probe');
    expect(toolForKey('q', custom)).toBe('probe');
    expect(effectiveShortcuts(custom).find((s) => s.id === 'tool:probe')?.key).toBe('q');
  });
});

describe('SHORTCUTS', () => {
  it('has unique keys and a non-empty action for every binding', () => {
    const keys = SHORTCUTS.map((s) => s.key.toLowerCase());
    expect(new Set(keys).size).toBe(keys.length);
    for (const s of SHORTCUTS) {
      expect(s.label.trim()).not.toBe('');
      expect(s.action.trim()).not.toBe('');
    }
  });

  it('documents the study navigation and the cine / MPR / preferences keys', () => {
    const byKey = new Map(SHORTCUTS.map((s) => [s.key.toLowerCase(), s.action]));
    expect(byKey.get('[')).toMatch(/Previous study/);
    expect(byKey.get(']')).toMatch(/Next study/);
    expect(byKey.get('space')).toMatch(/cine/);
    expect(byKey.get('m')).toMatch(/MPR/);
    expect(byKey.get('p')).toMatch(/Preferences/);
    expect(byKey.get('l')).toMatch(/Lung/);
  });
});
