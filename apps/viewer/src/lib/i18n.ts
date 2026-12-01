/**
 * i18n.ts — Bilingual English / Arabic localization with RTL/LTR isolation.
 *
 * Pure module: no DOM or React imports.
 * Clinical safety rule (Section 12): switching UI language to Arabic (`ar`)
 * sets `dir="rtl"` on the application chrome ONLY; medical viewport canvases
 * and radiological anatomical orientation markers (R/L, A/P, S/I, H/F)
 * NEVER reverse when switching interface direction.
 */
export type UiLanguage = 'en' | 'ar';

export function directionForLanguage(lang: UiLanguage): 'ltr' | 'rtl' {
  return lang === 'ar' ? 'rtl' : 'ltr';
}

export const UI_STRINGS = {
  en: {
    appName: 'VIARA Imaging Workstation',
    ready: 'Viewer ready',
    nonDiagnosticBanner: 'ENGINEERING PROTOTYPE — NOT FOR DIAGNOSTIC OR CLINICAL USE',
    importFiles: 'Open files',
    importFolder: 'Open folder / DICOMDIR',
    closeAll: 'Close all',
    seriesBrowser: 'Series Browser',
    inspector: 'Clinical Inspector',
    stackView: '2D Stack',
    mprView: 'MPR / 3D',
    cprView: 'CPR / Vessel',
    cinePlay: 'Play cine',
    cinePause: 'Pause cine',
    fullscreenEnter: 'Maximize viewport',
    fullscreenExit: 'Restore grid',
    preferences: 'Preferences',
    measurements: 'Measurements',
    metadata: 'DICOM Metadata',
    segmentation: 'Segmentation',
    registration: 'Registration & Fusion',
    exportPng: 'Export',
    dicomweb: 'PACS / DICOMweb',
    auditLog: 'Audit Log',
    languageLabel: 'Interface language',
    themeLabel: 'Workstation theme',
    overlaysLabel: 'Viewport overlays',
    hangingProtocols: 'Hanging protocols',
    shortcutsLabel: 'Keyboard & mouse bindings',
    toolbarCustomization: 'Toolbar visibility',
    uncalibratedNotice: 'Uncalibrated — pixel units only',
    patientIdentityVerified: 'Patient identity verified',
    noStudiesLoaded: 'Open DICOM files, a folder, or a DICOMDIR media directory to begin.',
  },
  ar: {
    appName: 'محطة عمل VIARA للتصوير الطبي',
    ready: 'العارض جاهز',
    nonDiagnosticBanner: 'نموذج هندسي أولي — غير مخصص للتشخيص أو الاستخدام السريري',
    importFiles: 'فتح ملفات',
    importFolder: 'فتح مجلد / DICOMDIR',
    closeAll: 'إغلاق الكل',
    seriesBrowser: 'متصفح السلاسل',
    inspector: 'المفتش السريري',
    stackView: 'عرض الشرائح ثنائي الأبعاد',
    mprView: 'إعادة التشكيل متعدد المستويات / 3D',
    cprView: 'إعادة التشكيل المنحنية / الأوعية',
    cinePlay: 'تشغيل الحركة',
    cinePause: 'إيقاف الحركة',
    fullscreenEnter: 'تكبير نافذة العرض',
    fullscreenExit: 'استعادة الشبكة',
    preferences: 'التفضيلات',
    measurements: 'القياسات',
    metadata: 'بيانات DICOM الوصفية',
    segmentation: 'التقطيع',
    registration: 'المطابقة والدمج',
    exportPng: 'التصدير',
    dicomweb: 'تكامل PACS / DICOMweb',
    auditLog: 'سجل التدقيق',
    languageLabel: 'لغة الواجهة',
    themeLabel: 'سمة محطة العمل',
    overlaysLabel: 'تراكبات نافذة العرض',
    hangingProtocols: 'بروتوكولات العرض',
    shortcutsLabel: 'اختصارات لوحة المفاتيح والفأرة',
    toolbarCustomization: 'تخصيص شريط الأدوات',
    uncalibratedNotice: 'غير معاير — بوحدات البكسل فقط',
    patientIdentityVerified: 'تم التحقق من هوية المريض',
    noStudiesLoaded: 'افتح ملفات DICOM أو مجلداً أو دليل DICOMDIR للبدء.',
  },
} as const;

export type UiStringKey = keyof typeof UI_STRINGS.en;

export function t(lang: UiLanguage, key: UiStringKey): string {
  return UI_STRINGS[lang][key] ?? UI_STRINGS.en[key];
}
