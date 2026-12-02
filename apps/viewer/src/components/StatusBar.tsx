/**
 * StatusBar.tsx — Compact bottom workstation status bar.
 */

import type { ParsedDicom } from '../lib/dicom';
import { t, type UiLanguage } from '../lib/i18n';
import { calibrationStatus } from '../lib/geometry';

interface Props {
  activeImage: ParsedDicom | null;
  cacheStatus: string;
  activeTool: string;
  viewMode: string;
  studyCount: number;
  /** UI language for chrome labels (Phase 4 §12); defaults to English. */
  language?: UiLanguage;
}

export default function StatusBar({
  activeImage,
  cacheStatus,
  activeTool,
  viewMode,
  studyCount,
  language = 'en',
}: Props) {
  const calib = activeImage
    ? activeImage.geometry
      ? calibrationStatus(activeImage.geometry)
      : { calibrated: false, reasons: ['No pixel geometry'] }
    : null;

  return (
    <footer className="workstation-statusbar" role="status" aria-label={t(language, 'sbAria')}>
      <span className="sb-item">
        {t(language, 'sbTool')} <strong>{activeTool}</strong>
      </span>
      <span className="sb-sep" />
      <span className="sb-item">
        {t(language, 'sbMode')} <strong>{viewMode.toUpperCase()}</strong>
      </span>
      <span className="sb-sep" />
      <span className="sb-item">
        {t(language, 'sbStudies')} <strong>{studyCount}</strong>
      </span>
      {activeImage && calib && (
        <>
          <span className="sb-sep" />
          <span className={`sb-item ${calib.calibrated ? 'sb-cal' : 'sb-uncal'}`}>
            {calib.calibrated
              ? `${t(language, 'sbCalibrated')} (${activeImage.geometry!.pixelSpacing[0].toFixed(2)}×${activeImage.geometry!.pixelSpacing[1].toFixed(2)} mm)`
              : t(language, 'sbUncalibrated')}
          </span>
          {activeImage.transferSyntaxUID && (
            <>
              <span className="sb-sep" />
              <span className="sb-item ltr">TS: {activeImage.transferSyntaxUID}</span>
            </>
          )}
        </>
      )}
      <span className="spacer" />
      <span className="sb-item ltr">
        {cacheStatus || t(language, 'sbCacheDefault')}
      </span>
    </footer>
  );
}
