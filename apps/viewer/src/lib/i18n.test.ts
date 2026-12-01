import { describe, expect, it } from 'vitest';
import { UI_STRINGS, directionForLanguage, t, type UiStringKey } from './i18n';

describe('i18n', () => {
  it('maps English to LTR and Arabic to RTL', () => {
    expect(directionForLanguage('en')).toBe('ltr');
    expect(directionForLanguage('ar')).toBe('rtl');
  });

  it('provides non-empty Arabic translations for every English key', () => {
    const keys = Object.keys(UI_STRINGS.en) as UiStringKey[];
    expect(keys.length).toBeGreaterThan(20);
    for (const k of keys) {
      expect(t('en', k).trim()).not.toBe('');
      expect(t('ar', k).trim()).not.toBe('');
    }
  });
});
