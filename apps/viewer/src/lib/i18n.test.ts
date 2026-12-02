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

  it('P2 (v0.2.0) — newly wired panel keys keep the exact legacy English strings', () => {
    const pinned: Array<[Parameters<typeof t>[1], string]> = [
      ['mpNoStudy', 'No study open — import DICOM files to begin.'],
      ['mpUndo', 'Undo'],
      ['mpRedo', 'Redo'],
      ['mpBookmarkTitle', 'Bookmark the current frame as a key image'],
      ['mpNoMeasurements', 'No measurements yet. Use the Measure, Angle, ROI, Point or Text tool on the image.'],
      ['mpCalTitle', 'Calibrated: values are in mm / mm² / degrees'],
      ['mpDeleteAll', 'Delete all {n} measurement(s)'],
      ['mpExport', 'Export JSON'],
      ['mpImport', 'Import JSON'],
      ['mpKindDistance', 'Distance'],
      ['mpKindCobb', 'Cobb Angle'],
      ['ctxInvert', 'Invert'],
      ['ctxFlipH', 'Flip horizontal'],
      ['ctxRotateCcw', 'Rotate −90°'],
      ['ctxResetView', 'Reset view'],
      ['mprCouldNotStart', 'MPR could not start.'],
      ['mprBackToStack', 'Back to stack view'],
      ['mprMeasure', 'Measure'],
      ['mprHintMeasure', 'Measure mode: click two points in a plane for a calibrated distance (the crosshair is paused).'],
      ['cprAdvanced', 'Advanced Reformat'],
      ['cprObliqueTab', 'Double-Oblique MPR'],
      ['cprStraightened', 'Straightened CPR'],
      ['cprStretched', 'Stretched CPR'],
      ['cprHalfWidth', 'Half-width'],
      ['fusionCaption', 'Fusion — moving image in red over the fixed image in grey, axial slice {n} / {total}. Visual aid only, not diagnostic.'],
      ['regTitle', 'Registration (rigid)'],
      ['regAddPair', 'Add landmark pair'],
      ['regCompute', 'Compute transform'],
      ['regNoPairs', 'No landmark pairs yet. Add at least 3 non-collinear pairs to compute a transform. Use two viewports (layout 1×2): source series in one, target series in the other.'],
      ['regFusionTitle', 'Fusion'],
      ['regNeedTransform', 'Compute a transform first to show fusion.'],
      ['segTitle', 'Segmentation'],
      ['segThreshold', 'Threshold segment'],
      ['segRegionGrow', 'Region grow from centre seed'],
      ['segSeg', 'Export DICOM SEG'],
      ['segBrushAdd', 'Brush add'],
      ['dwTestBtn', 'Test connection (QIDO-RS search)'],
      ['dwOpenStudy', 'Open study'],
      ['dwUpload', 'Upload to PACS'],
      ['prefsPresetNamePh', 'Preset name'],
      ['prefsProtocolNamePh', 'Protocol name'],
      ['prefsSavePreset', 'Save preset'],
    ];
    for (const [key, legacy] of pinned) {
      expect(t('en', key)).toBe(legacy);
      expect(t('ar', key).trim()).not.toBe('');
      expect(t('ar', key)).not.toBe(legacy);
    }
    // Acronym / proper-noun keys stay identical in Arabic by design.
    expect(t('en', 'cprTab')).toBe('CPR');
    expect(t('ar', 'cprTab')).toBe('CPR');
    expect(t('en', 'dwTitle')).toBe('DICOMweb');
    expect(t('ar', 'dwTitle')).toBe('DICOMweb');
    expect(t('en', 'mprShowOblique')).toBe('Oblique / CPR');
    expect(t('ar', 'mprShowOblique')).toBe('Oblique / CPR');
  });
});
