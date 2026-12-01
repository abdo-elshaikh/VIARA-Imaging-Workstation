/**
 * StatusBar.tsx — Compact bottom workstation status bar.
 */

import type { ParsedDicom } from '../lib/dicom';
import { calibrationStatus } from '../lib/geometry';

interface Props {
  activeImage: ParsedDicom | null;
  cacheStatus: string;
  activeTool: string;
  viewMode: string;
  studyCount: number;
}

export default function StatusBar({
  activeImage,
  cacheStatus,
  activeTool,
  viewMode,
  studyCount,
}: Props) {
  const calib = activeImage
    ? activeImage.geometry
      ? calibrationStatus(activeImage.geometry)
      : { calibrated: false, reasons: ['No pixel geometry'] }
    : null;

  return (
    <footer className="workstation-statusbar" role="status" aria-label="Workstation status bar">
      <span className="sb-item">
        Tool: <strong>{activeTool}</strong>
      </span>
      <span className="sb-sep" />
      <span className="sb-item">
        Mode: <strong>{viewMode.toUpperCase()}</strong>
      </span>
      <span className="sb-sep" />
      <span className="sb-item">
        Studies: <strong>{studyCount}</strong>
      </span>
      {activeImage && calib && (
        <>
          <span className="sb-sep" />
          <span className={`sb-item ${calib.calibrated ? 'sb-cal' : 'sb-uncal'}`}>
            {calib.calibrated
              ? `Calibrated (${activeImage.geometry!.pixelSpacing[0].toFixed(2)}×${activeImage.geometry!.pixelSpacing[1].toFixed(2)} mm)`
              : 'Uncalibrated (px only)'}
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
        {cacheStatus || 'Cache 0.0 MB / 512 MB · 0 images'}
      </span>
    </footer>
  );
}
