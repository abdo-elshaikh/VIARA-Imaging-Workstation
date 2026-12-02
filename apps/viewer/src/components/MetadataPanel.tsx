import { Fragment } from 'react';
import type { ParsedDicom } from '../lib/dicom';
import { t, type UiLanguage } from '../lib/i18n';

function fmt(value: unknown): string {
  if (value === undefined || value === null || value === '') return '—';
  if (Array.isArray(value)) {
    return value.map((v) => String(v)).join(', ');
  }
  return String(value);
}

/**
 * Metadata inspector: shows real tags from the loaded image only.
 * Missing tags render as "—"; nothing is fabricated.
 * (Row labels are DICOM keywords — standard identifiers, kept in
 * English by design; only the section title + empty note localize.)
 */
/** P2 (v0.2.0) — UI language; optional, defaults to English. */
export interface MetadataPanelProps {
  image: ParsedDicom | null;
  language?: UiLanguage;
}
export default function MetadataPanel({ image, language = 'en' }: MetadataPanelProps) {
  const lang: UiLanguage = language;
  if (!image) {
    return (
      <div>
        <h2>{t(lang, 'metaTitle')}</h2>
        <p className="empty-note">{t(lang, 'metaNoImage')}</p>
      </div>
    );
  }
  const rows: [string, unknown][] = [
    ['Patient ID', image.patientID],
    ['Patient Name', image.patientName],
    ['Study UID', image.studyInstanceUID],
    ['Series UID', image.seriesInstanceUID],
    ['SOP UID', image.sopInstanceUID],
    ['Modality', image.modality],
    ['Study Date', image.studyDate],
    ['Series Description', image.seriesDescription],
    ['Instance Number', image.instanceNumber],
    // Phase 3 (§11, per-frame metadata/geometry/timing): the panel
    // receives the CURRENT frame's ParsedDicom (App passes
    // activeImages[activeFrameIndex]), so these rows follow the frame
    // the reader is on. Frame Time / Recommended fps come from
    // (0018,1063) / (0018,0040) / (0008,2144) at parse time; the
    // Image Position / Orientation rows below are per-frame for
    // enhanced objects (functional groups). Missing values render
    // as "—"; nothing is fabricated.
    ['Frame', image.numberOfFrames ? `${image.frameNumber ?? 1} / ${image.numberOfFrames}` : undefined],
    ['Frame Time', image.frameTimeMs !== undefined ? `${image.frameTimeMs} ms` : undefined],
    ['Recommended Display Frame Rate', image.recommendedFps !== undefined ? `${image.recommendedFps} fps` : undefined],
    ['Temporal Position Index', image.perFrameMeta?.temporalPositionIndex],
    ['In-Stack Position Number', image.perFrameMeta?.inStackPositionNumber],
    ['Acquisition Date/Time', image.perFrameMeta?.acquisitionDateTime],
    ['Rows', image.rows],
    ['Columns', image.columns],
    ['Bits Stored', image.bitsStored],
    ['Photometric Interpretation', image.photometricInterpretation],
    ['Pixel Spacing', image.pixelSpacing ? `${image.pixelSpacing[0]} \\ ${image.pixelSpacing[1]} mm` : undefined],
    ['Image Position (Patient)', image.imagePositionPatient],
    ['Image Orientation (Patient)', image.imageOrientationPatient?.flat()],
    ['Rescale Slope', image.rescaleSlope],
    ['Rescale Intercept', image.rescaleIntercept],
    ['Slice Thickness', image.sliceThickness],
    ['Window Center', image.windowCenter],
    ['Window Width', image.windowWidth],
    ['File', image.file.name],
  ];
  return (
    <div>
      <h2>{t(lang, 'metaTitle')}</h2>
      <table className="meta-table">
        <tbody>
          {rows.map(([label, value], i) => (
            <Fragment key={label}>
              {/* Wave 2 design pass — Figma inspector sections. The
                  per-frame rows sit under PATIENT & STUDY (instance
                  identity); geometry rows under IMAGE GEOMETRY. */}
              {i === 0 && (
                <tr className="meta-section">
                  <td colSpan={2}>{t(lang, 'metaPatientStudy')}</td>
                </tr>
              )}
              {label === 'Rows' && (
                <tr className="meta-section">
                  <td colSpan={2}>{t(lang, 'metaImageGeometry')}</td>
                </tr>
              )}
              <tr>
                <th>{label}</th>
                <td className="ltr">
                  <span className={value === undefined ? 'missing' : undefined}>{fmt(value)}</span>
                </td>
              </tr>
            </Fragment>
          ))}
        </tbody>
      </table>
      {image.parseWarnings.length > 0 && (
        <div className="import-errors">
          <ul>
            {image.parseWarnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
