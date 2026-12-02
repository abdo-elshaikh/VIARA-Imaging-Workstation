import { useEffect, useRef, useState } from 'react';
import {
  MISSING_SERIES_UID,
  MISSING_STUDY_UID,
  renderThumbnail,
  type ParsedDicom,
  type Study,
} from '../lib/dicom';
import { t, type UiLanguage } from '../lib/i18n';

interface Props {
  studies: Study[];
  selectedStudyUID: string | null;
  selectedSeriesUID: string | null;
  onSelectSeries: (studyUID: string, seriesUID: string) => void;
  onSelectStudy: (studyUID: string) => void;
  studyIndex: number;
  onPrevStudy: () => void;
  onNextStudy: () => void;
  /** Wave 2 design pass — UI language for the current-study block. */
  language?: UiLanguage;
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
  language = 'en',
}: Props) {
  const lang: UiLanguage = language;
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
      {studies.map((study) => {
        // Wave 2 design pass — Figma CURRENT STUDY strip, relocated:
        // a separate full-width strip row would cost T4/T5/T6 their
        // pass margins (see the design report), so the strip's
        // content lives on the selected study card instead — same
        // patient / ID / date / modality / series-count data, same
        // Figma styling, no new vertical chrome in the center.
        const isSelected = study.studyInstanceUID === selectedStudyUID;
        return (
        <div
          key={study.studyInstanceUID}
          className={`study-card${isSelected ? ' study-selected current-study-card' : ''}`}
        >
          {isSelected && (
            <div className="current-study-eyebrow">{t(lang, 'sbCurrentStudy')}</div>
          )}
          <button
            className="study-header"
            onClick={() => onSelectStudy(study.studyInstanceUID)}
            title="Select this study (loads its first series into the active viewport)"
          >
            <span className="patient ltr">
              {study.patientName ?? '—'}
              {isSelected && study.modalities.length > 0 ? ` / ${study.modalities.join(', ')}` : ''}
            </span>
          </button>
          {isSelected ? (
            <>
              <div className="current-study-grid">
                <div className="cs-cell">
                  <span className="cs-label">{t(lang, 'sbPatientId')}</span>
                  <span
                    className="cs-value ltr"
                    title={study.issuerOfPatientID ? `Issuer: ${study.issuerOfPatientID}` : undefined}
                  >
                    {study.patientID ?? '—'}
                  </span>
                </div>
                <div className="cs-cell">
                  <span className="cs-label">{t(lang, 'sbStudyDate')}</span>
                  <span className="cs-value ltr">{study.studyDate ?? '—'}</span>
                </div>
                <div className="cs-cell">
                  <span className="cs-label">{t(lang, 'sbModality')}</span>
                  <span className="cs-value ltr">
                    {study.modalities.length > 0 ? study.modalities.join(', ') : '—'}
                  </span>
                </div>
              </div>
              {/* Wave 2 design fix — the issuer must stay VISIBLE text on the
                  selected card, not only a title tooltip: the pre-pass card
                  showed "(Issuer: …)" in its sub-line, and the P4 STOW E2E
                  (U6) asserts "Issuer: …" in the workspace text. */}
              {study.issuerOfPatientID && (
                <div className="current-study-issuer ltr">Issuer: {study.issuerOfPatientID}</div>
              )}
            </>
          ) : (
            <div className="sub ltr">
              ID: {study.patientID ?? '—'}
              {study.issuerOfPatientID ? ` (Issuer: ${study.issuerOfPatientID})` : ''}
              {study.studyDate ? ` · ${study.studyDate}` : ''}
              {study.modalities.length > 0 ? ` · ${study.modalities.join(', ')}` : ''}
            </div>
          )}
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
        );
      })}
    </div>
  );
}
