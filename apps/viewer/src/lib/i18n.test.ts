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

  it('Phase 4 (§12) — chrome keys keep the exact legacy English strings', () => {
    // Harness-visible names (modes-check, milestone checks, Toolbar.test)
    // and user-visible chrome must not change spelling when localized:
    // the English value IS the legacy string, Arabic is the translation.
    const pinned: [UiStringKey, string][] = [
      ['toolMeasure', 'Measure'],
      ['toolAngle', 'Angle'],
      ['toolZoom', 'Zoom'],
      ['toolPan', 'Pan'],
      ['layoutChoose', 'Choose viewport layout'],
      ['tabInfo', 'Info'],
      ['tabMeasure', 'Measure'],
      ['tabAdvanced', '3D / Seg'],
      ['tabSystem', 'System'],
      ['hdrBadgeShort', 'PROTOTYPE — NOT FOR CLINICAL USE'],
      ['presetPlaceholder', 'Preset…'],
      ['cineLabel', 'Cine'],
      ['flipH', 'Flip H'],
      ['flipV', 'Flip V'],
      ['fpsLabel', 'FPS'],
      ['wwLabel', 'WW'],
      ['wlLabel', 'WL'],
      ['viewStack', 'Stack'],
      ['sbTool', 'Tool:'],
      ['sbMode', 'Mode:'],
      ['sbStudies', 'Studies:'],
      ['hdrImportFiles', 'Import files'],
      ['hdrCloseStudy', 'Close study'],
      ['closeAll', 'Close all'],
      ['nonDiagnosticBanner', 'ENGINEERING PROTOTYPE — NOT FOR DIAGNOSTIC OR CLINICAL USE'],
    ];
    for (const [key, legacy] of pinned) {
      expect(t('en', key)).toBe(legacy);
      expect(t('ar', key).trim()).not.toBe('');
      expect(t('ar', key)).not.toBe(legacy);
    }
    // Acronyms stay identical in Arabic by design (MPR, FPS, WW/WL are
    // modality jargon, not translated words).
    expect(t('en', 'viewMpr')).toBe('MPR');
    expect(t('ar', 'viewMpr')).toBe('MPR');
    // The banner key is now wired (header tooltip + patient notice),
    // closing the RB-A2 dead-i18n finding: both languages present.
    expect(t('ar', 'nonDiagnosticBanner')).toBe(
      'نموذج هندسي أولي — غير مخصص للتشخيص أو الاستخدام السريري',
    );
  });
});
