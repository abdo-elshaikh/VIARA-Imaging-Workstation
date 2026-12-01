import { useEffect, useRef, useState } from 'react';
import {
  MISSING_SERIES_UID,
  MISSING_STUDY_UID,
  renderThumbnail,
  type ParsedDicom,
  type Study,
} from '../lib/dicom';

interface Props {
  studies: Study[];
  selectedStudyUID: string | null;
  selectedSeriesUID: string | null;
  onSelectSeries: (studyUID: string, seriesUID: string) => void;
  onSelectStudy: (studyUID: string) => void;
  studyIndex: number;
  onPrevStudy: () => void;
  onNextStudy: () => void;
}

function SeriesThumbnail({ image }: { image: ParsedDicom }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const canvas = canvasRef.current;
    if (!canvas) return;
    renderThumbnail(image.file, canvas, 96).then((r) => {
      if (!cancelled && !r.ok) setFailed(true);
    });
    return () => {
      cancelled = true;
    };
  }, [image]);
  if (failed) {
    return <div className="no-thumb">no preview</div>;
  }
  return <canvas ref={canvasRef} width={96} height={96} />;
}

export default function StudyBrowser({
  studies,
  selectedStudyUID,
  selectedSeriesUID,
  onSelectSeries,
  onSelectStudy,
  studyIndex,
  onPrevStudy,
  onNextStudy,
}: Props) {
  if (studies.length === 0) {
    return (
      <div>
        <h2>Studies</h2>
        <p className="empty-note">
          No studies loaded yet. Import DICOM files or a folder to begin.
        </p>
      </div>
    );
  }
  return (
    <div>
      <h2>Studies ({studies.length})</h2>
      <div className="study-nav">
        <button onClick={onPrevStudy} disabled={studies.length < 2} title="Previous study ( [ )">
          ‹ Prev
        </button>
        <span className="study-count ltr">
          Study {studyIndex + 1} of {studies.length}
        </span>
        <button onClick={onNextStudy} disabled={studies.length < 2} title="Next study ( ] )">
          Next ›
        </button>
      </div>
      {studies.map((study) => (
        <div
          key={study.studyInstanceUID}
          className={`study-card${study.studyInstanceUID === selectedStudyUID ? ' study-selected' : ''}`}
        >
          <button
            className="study-header"
            onClick={() => onSelectStudy(study.studyInstanceUID)}
            title="Select this study (loads its first series into the active viewport)"
          >
            <span className="patient ltr">
              {study.patientName ?? '—'}
            </span>
          </button>
          <div className="sub ltr">
            ID: {study.patientID ?? '—'}
            {study.issuerOfPatientID ? ` (Issuer: ${study.issuerOfPatientID})` : ''}
            {study.studyDate ? ` · ${study.studyDate}` : ''}
            {study.modalities.length > 0 ? ` · ${study.modalities.join(', ')}` : ''}
          </div>
          <div className="sub ltr" title={study.studyInstanceUID}>
            Study UID:{' '}
            {study.studyInstanceUID === MISSING_STUDY_UID
              ? '— (missing)'
              : `${study.studyInstanceUID.slice(0, 24)}…`}
          </div>
          {study.series.map((series) => {
            const middle = series.images[Math.floor(series.images.length / 2)];
            return (
              <button
                key={series.seriesInstanceUID}
                className={`series-item${series.seriesInstanceUID === selectedSeriesUID ? ' selected' : ''}`}
                onClick={() => onSelectSeries(study.studyInstanceUID, series.seriesInstanceUID)}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData(
                    'application/x-viara-series',
                    JSON.stringify({
                      studyUID: study.studyInstanceUID,
                      seriesUID: series.seriesInstanceUID,
                    }),
                  );
                  e.dataTransfer.effectAllowed = 'copy';
                }}
                title="Click to load into the active viewport, or drag onto a viewport"
              >
                <span className="thumb">
                  {middle ? <SeriesThumbnail image={middle} /> : <span className="no-thumb">—</span>}
                </span>
                <span className="smeta">
                  <span className="desc">
                    {series.seriesDescription ?? series.modality ?? 'Series'}
                  </span>
                  <span className="count ltr">
                    {series.images.length} image{series.images.length === 1 ? '' : 's'}
                    {series.modality ? ` · ${series.modality}` : ''}
                  </span>
                  {series.seriesInstanceUID === MISSING_SERIES_UID && (
                    <span className="count"> · UID missing</span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}
