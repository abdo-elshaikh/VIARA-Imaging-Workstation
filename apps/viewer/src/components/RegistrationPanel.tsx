/**
 * RegistrationPanel.tsx — Milestone E3: rigid registration UI
 * (right inspector, below the SegmentationPanel).
 *
 * - Pick a source series and a target series (same study, or a
 *   second study) from the imported studies.
 * - Frame of Reference check display: matched, or an explicit
 *   NOT-matched warning — never silently treated as aligned.
 * - Landmark pairing: "Add landmark pair" arms the source viewport
 *   click, then the target viewport click; at least 3 pairs; list +
 *   delete pairs. Landmarks are patient-space (LPS, mm) points.
 * - "Compute transform" shows translation + rotation + RMS via
 *   transformToString; fewer than 3 pairs or collinear landmarks
 *   produce an explicit error and NO transform (the previous
 *   transform, if any, is cleared).
 * - Fusion: a blend/opacity slider over FusionView (registered
 *   moving image over the fixed image). Rigid only — deformable
 *   registration is never claimed.
 *
 * Pure presentation + callbacks: no Cornerstone, no storage access.
 * The transform math lives in lib/registration.ts.
 */

import { checkCapabilityGate } from '../lib/clinicalGates';
import type { FusionMode } from '../lib/fusion';
import { checkFrameOfReference, registrationError, transformToString, type RigidTransform } from '../lib/registration';
import type { RegistrationRecord } from '../lib/persistence';
import type { Vec3 } from '../lib/geometry';
import type { Volume } from '../lib/volume';
import FusionView from './FusionView';
import { t, tf, type UiLanguage } from '../lib/i18n';
import Icon from './Icon';

export interface SeriesOption {
  studyUID: string;
  seriesUID: string;
  label: string;
}

export type RegistrationArming = 'idle' | 'awaiting-source' | 'awaiting-target';

interface Props {
  seriesOptions: SeriesOption[];
  sourceStudyUID: string | null;
  sourceSeriesUID: string | null;
  targetStudyUID: string | null;
  targetSeriesUID: string | null;
  onSelectSource: (studyUID: string, seriesUID: string) => void;
  onSelectTarget: (studyUID: string, seriesUID: string) => void;
  /** The active registration record for the selected pair, or null. */
  registration: RegistrationRecord | null;
  arming: RegistrationArming;
  onAddPair: () => void;
  onCancelPair: () => void;
  onDeletePair: (index: number) => void;
  onCompute: () => void;
  onClearRegistration: () => void;
  /** FoR UID of the first image of the source / target series (null when absent). */
  sourceFoR: string | null;
  targetFoR: string | null;
  fusionBlend: number;
  onFusionBlend: (blend: number) => void;
  showFusion: boolean;
  onToggleFusion: (show: boolean) => void;
  /** P2 (v0.2.0) — UI language; optional, defaults to English. */
  language?: UiLanguage;
  /** Volumes for the fusion view (null while being built / unavailable). */
  fusionFixedVolume: Volume | null;
  fusionMovingVolume: Volume | null;
  fusionSliceIndex: number;
  fusionBusy: boolean;
  fusionFixedModality?: string;
  fusionMovingModality?: string;
  fitMethod?: '3-point-basis' | 'kabsch-svd';
  onFitMethodChange?: (method: '3-point-basis' | 'kabsch-svd') => void;
  fusionMode?: FusionMode;
  onFusionModeChange?: (mode: FusionMode) => void;
}

function fmtPoint(p: Vec3): string {
  return `(${p[0].toFixed(1)}, ${p[1].toFixed(1)}, ${p[2].toFixed(1)})`;
}

export default function RegistrationPanel(props: Props) {
  const lang: UiLanguage = props.language ?? 'en';
  const {
    seriesOptions,
    sourceStudyUID,
    sourceSeriesUID,
    targetStudyUID,
    targetSeriesUID,
    onSelectSource,
    onSelectTarget,
    registration,
    arming,
    onAddPair,
    onCancelPair,
    onDeletePair,
    onCompute,
    onClearRegistration,
    sourceFoR,
    targetFoR,
    fusionBlend,
    onFusionBlend,
    showFusion,
    onToggleFusion,
    fusionFixedVolume,
    fusionMovingVolume,
    fusionSliceIndex,
    fusionBusy,
    fusionFixedModality,
    fusionMovingModality,
    fitMethod = 'kabsch-svd',
    onFitMethodChange,
    fusionMode = 'alpha',
    onFusionModeChange,
  } = props;
  const deformableGate = checkCapabilityGate('deformable-registration');

  const bothSelected = !!sourceSeriesUID && !!targetSeriesUID;
  const forCheck = bothSelected ? checkFrameOfReference(sourceFoR, targetFoR) : null;
  const pairs = registration?.landmarks ?? [];
  const transform: RigidTransform | null = registration?.transform ?? null;
  const transformError = registration?.error ?? null;

  const parseSelection = (value: string): { studyUID: string; seriesUID: string } | null => {
    if (!value) return null;
    const [studyUID, seriesUID] = value.split('|');
    if (!studyUID || !seriesUID) return null;
    return { studyUID, seriesUID };
  };

  let residuals: { perPointMm: number[]; rmsMm: number; maxMm: number } | null = null;
  if (transform && pairs.length > 0) {
    try {
      residuals = registrationError(
        transform,
        pairs.map((lm) => lm.source),
        pairs.map((lm) => lm.target),
      );
    } catch {
      residuals = null;
    }
  }

  return (
    <section className="measure-panel reg-panel" aria-label={t(lang, 'regAria')}>
      <h2>{t(lang, 'regTitle')}</h2>
      <p className="empty-note">
        Rigid registration only — rotation + translation, no deformable
        registration. Landmarks are picked by clicking in the viewports.
        Alignment is never assumed: check the Frame of Reference line
        below before trusting any transform.
      </p>
      <div className="mp-actions">
        <label>
          Source series
          <select
            aria-label={t(lang, 'regSourceAria')}
            value={sourceSeriesUID ? `${sourceStudyUID}|${sourceSeriesUID}` : ''}
            onChange={(e) => {
              const sel = parseSelection(e.target.value);
              if (sel) onSelectSource(sel.studyUID, sel.seriesUID);
            }}
          >
            <option value="">— pick a source series —</option>
            {seriesOptions.map((o) => (
              <option key={`src-${o.studyUID}|${o.seriesUID}`} value={`${o.studyUID}|${o.seriesUID}`}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Target series
          <select
            aria-label={t(lang, 'regTargetAria')}
            value={targetSeriesUID ? `${targetStudyUID}|${targetSeriesUID}` : ''}
            onChange={(e) => {
              const sel = parseSelection(e.target.value);
              if (sel) onSelectTarget(sel.studyUID, sel.seriesUID);
            }}
          >
            <option value="">— pick a target series —</option>
            {seriesOptions.map((o) => (
              <option key={`tgt-${o.studyUID}|${o.seriesUID}`} value={`${o.studyUID}|${o.seriesUID}`}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {forCheck && (
        <div
          className={forCheck.matched ? 'for-ok' : 'for-warn'}
          role={forCheck.matched ? undefined : 'alert'}
        >
          {forCheck.matched ? t(lang, 'regForMatched') : t(lang, 'regForNotMatched')}
          <span className="ltr">{forCheck.message}</span>
        </div>
      )}

      {bothSelected && (
        <>
          <div className="mp-actions">
            <button
              onClick={onAddPair}
              disabled={arming !== 'idle'}
              title={t(lang, 'regAddPairTitle')}
            >
              <Icon name="pinPlus" />
              <span>{t(lang, 'regAddPair')}</span>
            </button>
            {arming !== 'idle' && (
              <button onClick={onCancelPair} title={t(lang, 'regCancelPairTitle')}>
                <Icon name="close" />
                <span>{t(lang, 'regCancel')}</span>
              </button>
            )}
            <button
              onClick={onCompute}
              disabled={pairs.length === 0}
              title={t(lang, 'regComputeTitle')}
            >
              <Icon name="swap" />
              <span>{t(lang, 'regCompute')}</span>
            </button>
            <button
              className="mp-danger-btn"
              onClick={onClearRegistration}
              disabled={pairs.length === 0 && !transform && !transformError}
              title={t(lang, 'regClearTitle')}
            >
              <Icon name="trash" />
              <span>{t(lang, 'regClear')}</span>
            </button>
          </div>
          {arming === 'awaiting-source' && (
            <p className="empty-note">
              {t(lang, 'regAwaitSource')}
            </p>
          )}
          {arming === 'awaiting-target' && (
            <p className="empty-note">
              {t(lang, 'regAwaitTarget')}
            </p>
          )}
          {pairs.length === 0 ? (
            <p className="empty-note">
              {t(lang, 'regNoPairs')}
            </p>
          ) : (
            <ul className="mp-keylist">
              {pairs.map((lm, i) => (
                <li key={`${i}-${lm.source.join(',')}`} className="mp-item">
                  <span className="mp-kind">{tf(lang, 'regPair', { n: i + 1 })}</span>
                  <span className="mp-value ltr">
                    src {fmtPoint(lm.source)} → tgt {fmtPoint(lm.target)}
                    {residuals ? ` · residual ${residuals.perPointMm[i]?.toFixed(2) ?? '—'} mm` : ''}
                  </span>
                  <button
                    className="mp-mini mp-danger"
                    onClick={() => onDeletePair(i)}
                    title={tf(lang, 'regDeletePairTitle', { n: i + 1 })}
                  >
                    <Icon name="trash" />
                    <span>{t(lang, 'mpDelete')}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {transformError && (
            <div className="import-errors" role="alert">
              {transformError}
              {' '}{t(lang, 'regNoTransform')}
            </div>
          )}
          {transform && (
            <div className="mp-storage">
              <div>
                <strong>{t(lang, 'regTransform')}</strong>
              </div>
              <div className="ltr">{transformToString(transform)}</div>
              {residuals && (
                <div className="ltr">
                  {tf(lang, 'regResiduals', { rms: residuals.rmsMm.toFixed(2), max: residuals.maxMm.toFixed(2), n: pairs.length })}
                  {/* A3-09 — RMS semantics, stated where the number is
                      read: the fit is determined by the FIRST THREE
                      landmark pairs (orthonormal-basis fit, not a
                      Kabsch least-squares fit) — the first pair is
                      honoured exactly and the first three define the
                      rotation, so the RMS mostly reflects the
                      remaining pairs, but noise in the first three
                      also leaks into it (a rigid transform cannot
                      reproduce changed distances between them). A
                      small RMS therefore does not prove all landmarks
                      agree. */}
                  <div className="empty-note">
                    {t(lang, 'regRmsNote')}
                  </div>
                </div>
              )}
            </div>
          )}

          <h2>{t(lang, 'regFusionTitle')}</h2>
          <div className="mp-actions">
            {onFitMethodChange && (
              <label>
                {t(lang, 'regSolver')}
                <select
                  aria-label={t(lang, 'regSolverAria')}
                  value={fitMethod}
                  onChange={(e) =>
                    onFitMethodChange(e.target.value as '3-point-basis' | 'kabsch-svd')
                  }
                >
                  <option value="kabsch-svd">Kabsch SVD (Least-Squares)</option>
                  <option value="3-point-basis">3-Point Basis</option>
                </select>
              </label>
            )}
            <button
              onClick={() => onToggleFusion(!showFusion)}
              disabled={!transform}
              title={transform ? t(lang, 'regShowFusionTitle') : t(lang, 'regComputeFirst')}
            >
<Icon name="layers" />
              <span>{showFusion ? t(lang, 'regHideFusion') : t(lang, 'regShowFusion')}</span>
            </button>
            {onFusionModeChange && (
              <label>
                {t(lang, 'cprMode')}
                <select
                  aria-label={t(lang, 'regFusionModeAria')}
                  value={fusionMode}
                  disabled={!showFusion || !transform}
                  onChange={(e) => onFusionModeChange(e.target.value as FusionMode)}
                >
                  <option value="alpha">{t(lang, 'regAlpha')}</option>
                  <option value="checkerboard">{t(lang, 'regChecker')}</option>
                  <option value="difference">{t(lang, 'regDifference')}</option>
                  <option value="hot">{t(lang, 'regHot')}</option>
                </select>
              </label>
            )}
            <label>
              {t(lang, 'regBlend')}
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={fusionBlend}
                disabled={!showFusion || !transform}
                aria-label={t(lang, 'regBlendAria')}
                onChange={(e) => onFusionModeChange ? onFusionBlend(Number(e.target.value)) : onFusionBlend(Number(e.target.value))}
              />
            </label>
          </div>
          <p className="panel-note" data-testid="deformable-gate-note">
            <strong>{deformableGate.label}:</strong> {deformableGate.status} — {deformableGate.reason}
          </p>
          {showFusion && !transform && (
            <p className="empty-note">{t(lang, 'regNeedTransform')}</p>
          )}
          {showFusion && transform && fusionBusy && (
            <p className="empty-note">{t(lang, 'regBuilding')}</p>
          )}
          {showFusion && transform && !fusionBusy && fusionFixedVolume && fusionMovingVolume && (
            <FusionView
              fixedVolume={fusionFixedVolume}
              movingVolume={fusionMovingVolume}
              transform={transform}
              sliceIndex={fusionSliceIndex}
              blend={fusionBlend}
              mode={fusionMode}
              fixedModality={fusionFixedModality}
              movingModality={fusionMovingModality}
              language={lang}
            />
          )}
          {showFusion && transform && !fusionBusy && (!fusionFixedVolume || !fusionMovingVolume) && (
            <div className="import-errors" role="alert">
              {t(lang, 'regFusionBuildError')}
            </div>
          )}
        </>
      )}
    </section>
  );
}
