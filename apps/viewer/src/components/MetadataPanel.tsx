import type { ParsedDicom } from '../lib/dicom';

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
 */
export default function MetadataPanel({ image }: { image: ParsedDicom | null }) {
  if (!image) {
    return (
      <div>
        <h2>Metadata</h2>
        <p className="empty-note">No image selected.</p>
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
      <h2>Metadata</h2>
      <table className="meta-table">
        <tbody>
          {rows.map(([label, value]) => (
            <tr key={label}>
              <th>{label}</th>
              <td className="ltr">
                <span className={value === undefined ? 'missing' : undefined}>{fmt(value)}</span>
              </td>
            </tr>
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
