// @vitest-environment jsdom
/**
 * preferences.test.ts — Wave 4 A4-15 unit tests for preferences.ts.
 *
 * Storage is the real localStorage under jsdom; each test clears the
 * key first so tests never leak into each other (or into a developer's
 * stored preferences when run in a browser-like environment).
 */
import { describe, expect, it, beforeEach } from 'vitest';
import {
  PREFERENCES_STORAGE_KEY,
  allPresets,
  defaultPreferences,
  loadPreferences,
  savePreferences,
  validateCustomPreset,
} from './preferences';

beforeEach(() => {
  localStorage.removeItem(PREFERENCES_STORAGE_KEY);
});

describe('loadPreferences / savePreferences', () => {
  it('returns defaults when nothing is stored', () => {
    expect(loadPreferences()).toEqual(defaultPreferences());
  });

  it('round-trips custom presets, protocols, overlays, theme, language, and bindings', () => {
    const base = defaultPreferences();
    const prefs = {
      ...base,
      customPresets: [{ name: 'Custom', windowWidth: 500, windowCenter: 50 }],
      customProtocols: [
        {
          id: 'custom-ct',
          name: 'Custom CT 1x2',
          modality: ['CT'],
          layout: '1x2' as const,
          displaySets: [
            { seriesSelector: 'axial' as const, viewportSlot: 0 },
            { seriesSelector: 'mpr' as const, viewportSlot: 1 },
          ],
        },
      ],
      hiddenTools: ['magnify' as const],
      keyBindings: { 'tool:probe': 'q' },
      mouseBindings: { ...base.mouseBindings, wheel: 'zoom' as const },
      overlays: { ...base.overlays, scaleIndicator: false },
      theme: 'midnight' as const,
      language: 'ar' as const,
      labelsVisible: true,
    };
    savePreferences(prefs);
    expect(loadPreferences()).toEqual(prefs);
  });

  it('falls back to defaults on corrupt JSON', () => {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, '{not json');
    expect(loadPreferences()).toEqual(defaultPreferences());
  });

  it('falls back to defaults on a wrong version', () => {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({ version: 2, customPresets: [] }));
    expect(loadPreferences()).toEqual(defaultPreferences());
  });

  it('drops invalid custom presets instead of crashing', () => {
    localStorage.setItem(
      PREFERENCES_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        customPresets: [
          { name: 'Good', windowWidth: 500, windowCenter: 50 },
          { name: '', windowWidth: 500, windowCenter: 50 },
          { name: 'Bad WW', windowWidth: 0, windowCenter: 50 },
          'not an object',
        ],
        labelsVisible: false,
      }),
    );
    expect(loadPreferences().customPresets).toEqual([
      { name: 'Good', windowWidth: 500, windowCenter: 50 },
    ]);
  });
});

describe('allPresets', () => {
  it('lists built-ins first, then customs', () => {
    const prefs = {
      ...defaultPreferences(),
      customPresets: [{ name: 'Custom', windowWidth: 500, windowCenter: 50 }],
    };
    const names = allPresets(prefs).map((p) => p.name);
    expect(names.slice(0, 5)).toEqual(['Brain', 'Lung', 'Bone', 'Abdomen', 'Soft Tissue']);
    expect(names[5]).toBe('Custom');
  });
});

describe('validateCustomPreset', () => {
  const prefs = defaultPreferences();

  it('accepts a well-formed preset', () => {
    expect(validateCustomPreset(prefs, 'Custom', 500, 50)).toBeNull();
  });

  it('rejects an empty name', () => {
    expect(validateCustomPreset(prefs, '   ', 500, 50)).toMatch(/name is required/);
  });

  it('rejects a name that duplicates a built-in (case-insensitive)', () => {
    expect(validateCustomPreset(prefs, 'lung', 500, 50)).toMatch(/already exists/);
  });

  it('rejects a non-positive window width', () => {
    expect(validateCustomPreset(prefs, 'Custom', 0, 50)).toMatch(/greater than 0/);
    expect(validateCustomPreset(prefs, 'Custom', Number.NaN, 50)).toMatch(/greater than 0/);
  });

  it('rejects a non-finite window level', () => {
    expect(validateCustomPreset(prefs, 'Custom', 500, Number.NaN)).toMatch(/must be a number/);
  });
});
