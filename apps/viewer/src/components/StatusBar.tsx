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
  /** Wave 2 design pass — Figma status bar opens with "● Ready". */
  ready?: boolean;
  /** UI language for chrome labels (Phase 4 §12); defaults to English. */
  language?: UiLanguage;
}

export default function StatusBar({
  activeImage,
  cacheStatus,
  activeTool,
  viewMode,
  studyCount,
  ready = true,
  language = 'en',
}: Props) {
  const calib = activeImage
    ? activeImage.geometry
      ? calibrationStatus(activeImage.geometry)
      : { calibrated: false, reasons: ['No pixel geometry'] }
    : null;

  // Wave 2 design pass — Figma status bar: "● Ready" first, then
  // Tool · Mode · Studies (+ transfer syntax at wide widths),
  // calibration TRULY centred, cache + Prototype right. The
  // calibration is absolutely centred: two flex spacers only centre
  // the middle block between the unequal left/right groups (it sat
  // 122 px off-centre). The TS item hides below 1600 px so it can
  // never collide with the centred calibration.
  return (
    <footer className="workstation-statusbar" role="status" aria-label={t(language, 'sbAria')}>
      {ready && (
        <>
          <span className="sb-item sb-ready">● {t(language, 'sbReady')}</span>
          <span className="sb-sep" />
        </>
      )}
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
      {activeImage?.transferSyntaxUID && (
        <>
          <span className="sb-sep" />
          <span className="sb-item sb-ts ltr">TS: {activeImage.transferSyntaxUID}</span>
        </>
      )}
      <span className="spacer" />
      {activeImage && calib && (
        <span className={`sb-item sb-cal-center ${calib.calibrated ? 'sb-cal' : 'sb-uncal'}`}>
          {calib.calibrated
            ? `${t(language, 'sbCalibrated')} (${activeImage.geometry!.pixelSpacing[0].toFixed(2)}×${activeImage.geometry!.pixelSpacing[1].toFixed(2)} mm)`
            : t(language, 'sbUncalibrated')}
        </span>
      )}
      <span className="sb-item ltr">
        {cacheStatus || t(language, 'sbCacheDefault')}
      </span>
      <span className="sb-sep" />
      <span className="sb-item">{t(language, 'sbPrototype')}</span>
    </footer>
  );
}
