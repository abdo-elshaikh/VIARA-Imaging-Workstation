/**
 * ObliqueCprPane.tsx — Interactive Oblique / Double-Oblique MPR + Calibrated
 * Reconstructed-Plane Measurements + Curved Planar Reconstruction (CPR).
 *
 * Uses pure patient-space algorithms from lib/mpr.ts and lib/cpr.ts against
 * the validated Volume built by MprView.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import type { PixelCoord, Vec3 } from '../lib/geometry';
import {
  computeStraightenedCpr,
  computeStretchedCpr,
  cprDistanceMm,
  extractVesselCenterlineDetailed,
} from '../lib/cpr';
import {
  doubleObliqueBasis,
  obliqueAngleDegrees,
  obliqueDistanceMm,
  resampleIsotropicVolume,
  resliceObliquePlane,
  type MprPlane,
  type MprProjectionMode,
} from '../lib/mpr';
import type { Volume } from '../lib/volume';
import { t, tf, type UiLanguage } from '../lib/i18n';
import type { Voi } from './Viewport';

interface Props {
  volume: Volume;
  crosshair: Vec3 | null;
  voi: Voi;
  /** P2 (v0.2.0) — UI language; optional, defaults to English. */
  language?: UiLanguage;
}

function drawFloatSliceToCanvas(
  canvas: HTMLCanvasElement,
  values: Float32Array,
  rows: number,
  cols: number,
  voi: Voi,
) {
  canvas.width = cols;
  canvas.height = rows;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const img = ctx.createImageData(cols, rows);
  const low = voi.windowCenter - voi.windowWidth / 2;
  const invW = 1 / Math.max(1, voi.windowWidth);
  for (let i = 0; i < values.length; i++) {
    const t = Math.max(0, Math.min(1, (values[i]! - low) * invW));
    const g = Math.round(t * 255);
    const j = i * 4;
    img.data[j] = g;
    img.data[j + 1] = g;
    img.data[j + 2] = g;
    img.data[j + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

export default function ObliqueCprPane({ volume, crosshair, voi, language = 'en' }: Props) {
  const lang: UiLanguage = language;
  const [subTab, setSubTab] = useState<'oblique' | 'cpr'>('oblique');

  // ---- Oblique state ------------------------------------------------------
  const [basePlane, setBasePlane] = useState<MprPlane>('axial');
  const [pitch, setPitch] = useState(15);
  const [roll, setRoll] = useState(-10);
  const [yaw, setYaw] = useState(0);
  const [projMode, setProjMode] = useState<MprProjectionMode>('slice');
  const [slabMm, setSlabMm] = useState(5);
  const [useIsotropic, setUseIsotropic] = useState(false);
  const [measureMode, setMeasureMode] = useState<'distance' | 'angle'>('distance');
  const [measurePts, setMeasurePts] = useState<PixelCoord[]>([]);
  const [measureReadout, setMeasureReadout] = useState<string | null>(null);
  const obliqueCanvasRef = useRef<HTMLCanvasElement>(null);

  // ---- CPR state ----------------------------------------------------------
  const [cprKind, setCprKind] = useState<'straightened' | 'stretched'>('straightened');
  const [cprAngle, setCprAngle] = useState(0);
  const [cprHalfWidthMm, setCprHalfWidthMm] = useState(15);
  const [waypoints, setWaypoints] = useState<Vec3[]>(() => {
    const o = volume.origin;
    const zSpan = (volume.slices - 1) * volume.sliceSpacing;
    const cx = o[0] + ((volume.columns - 1) * volume.colSpacing) / 2;
    const cy = o[1] + ((volume.rows - 1) * volume.rowSpacing) / 2;
    return [
      [cx, cy, o[2]],
      [cx, cy, o[2] + zSpan / 2],
      [cx, cy, o[2] + zSpan],
    ];
  });
  const [useAutoVessel, setUseAutoVessel] = useState(false);
  const cprCanvasRef = useRef<HTMLCanvasElement>(null);
  // Phase 4 (§10, CPR-pane distance): two-click calibrated distance
  // on the CPR canvas, via the plane-geometry mapping
  // `cprDistanceMm` (lib/cpr.ts) — the same pattern as the oblique
  // pane's `obliqueDistanceMm`. Points clear whenever the CPR result
  // is rebuilt (new centerline/kind/angle), so a stale point can
  // never be measured against a different geometry.
  const [cprMeasurePts, setCprMeasurePts] = useState<PixelCoord[]>([]);
  const [cprMeasureReadout, setCprMeasureReadout] = useState<string | null>(null);

  const workingVolume = useMemo(() => {
    if (!useIsotropic) return volume;
    return resampleIsotropicVolume(volume, undefined, 2_000_000);
  }, [volume, useIsotropic]);

  const obliqueSlice = useMemo(() => {
    const center: Vec3 = crosshair ?? [
      workingVolume.origin[0] + ((workingVolume.columns - 1) * workingVolume.colSpacing) / 2,
      workingVolume.origin[1] + ((workingVolume.rows - 1) * workingVolume.rowSpacing) / 2,
      workingVolume.origin[2] + ((workingVolume.slices - 1) * workingVolume.sliceSpacing) / 2,
    ];
    const spacing = Math.min(workingVolume.rowSpacing, workingVolume.colSpacing);
    const basis = doubleObliqueBasis(basePlane, pitch, roll, yaw);
    return resliceObliquePlane(
      workingVolume,
      center,
      basis,
      spacing,
      Math.max(64, workingVolume.rows),
      Math.max(64, workingVolume.columns),
      projMode,
      slabMm,
    );
  }, [workingVolume, crosshair, basePlane, pitch, roll, yaw, projMode, slabMm]);

  useEffect(() => {
    if (subTab !== 'oblique' || !obliqueCanvasRef.current) return;
    drawFloatSliceToCanvas(
      obliqueCanvasRef.current,
      obliqueSlice.values,
      obliqueSlice.rows,
      obliqueSlice.columns,
      voi,
    );
  }, [subTab, obliqueSlice, voi]);

  const centerlineExtraction = useMemo(() => {
    if (!useAutoVessel || waypoints.length < 2) return null;
    const toVoxel = (pt: Vec3) => ({
      col: Math.round((pt[0] - workingVolume.origin[0]) / workingVolume.colSpacing),
      row: Math.round((pt[1] - workingVolume.origin[1]) / workingVolume.rowSpacing),
      slice: Math.round((pt[2] - workingVolume.origin[2]) / workingVolume.sliceSpacing),
    });
    return extractVesselCenterlineDetailed(
      workingVolume,
      toVoxel(waypoints[0]!),
      toVoxel(waypoints[waypoints.length - 1]!),
    );
  }, [useAutoVessel, waypoints, workingVolume]);

  // RB-B-11 (Phase 3): when the Dijkstra search falls back to the
  // direct line, the CPR is built on a straight line between the
  // seeds, not a traced vessel — the note below says so visibly.
  const cprFallbackNote = centerlineExtraction?.fallbackUsed
    ? `Auto-trace fallback: the vessel search did not reach the end waypoint (visited ${centerlineExtraction.visitedCount} voxel${centerlineExtraction.visitedCount === 1 ? '' : 's'}), so the CPR follows the straight line between the waypoints — not a traced vessel. Add more waypoints or move the seeds inside the vessel.`
    : null;

  const effectiveCenterline = useMemo(() => {
    if (!useAutoVessel || waypoints.length < 2) return waypoints;
    return centerlineExtraction?.points ?? waypoints;
  }, [useAutoVessel, waypoints, centerlineExtraction]);

  const cprResult = useMemo(() => {
    if (effectiveCenterline.length < 2) return null;
    if (cprKind === 'straightened') {
      return computeStraightenedCpr(workingVolume, effectiveCenterline, {
        halfWidthMm: cprHalfWidthMm,
        angleDeg: cprAngle,
      });
    }
    return computeStretchedCpr(workingVolume, effectiveCenterline, [0, 1, 0], {
      halfWidthMm: cprHalfWidthMm,
    });
  }, [workingVolume, effectiveCenterline, cprKind, cprHalfWidthMm, cprAngle]);

  useEffect(() => {
    if (subTab !== 'cpr' || !cprCanvasRef.current || !cprResult) return;
    drawFloatSliceToCanvas(
      cprCanvasRef.current,
      cprResult.values,
      cprResult.rows,
      cprResult.columns,
      voi,
    );
  }, [subTab, cprResult, voi]);

  // Phase 4: a rebuilt CPR invalidates any in-progress measurement.
  useEffect(() => {
    setCprMeasurePts([]);
    setCprMeasureReadout(null);
  }, [cprResult]);

  const handleCprClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = cprCanvasRef.current;
    if (!canvas || !cprResult) return;
    const rect = canvas.getBoundingClientRect();
    const col = ((e.clientX - rect.left) / Math.max(1, rect.width)) * cprResult.columns;
    const row = ((e.clientY - rect.top) / Math.max(1, rect.height)) * cprResult.rows;
    const next = [...cprMeasurePts, { row, col }];
    if (next.length >= 2) {
      const mm = cprDistanceMm(cprResult, next[0]!, next[1]!);
      setCprMeasureReadout(
        mm === null
          ? t(lang, 'cprDistUnavailable')
          : `CPR Distance: ${mm.toFixed(2)} mm (calibrated LPS)`,
      );
      setCprMeasurePts([]);
    } else {
      setCprMeasurePts(next);
    }
  };

  const handleObliqueClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = obliqueCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const col = ((e.clientX - rect.left) / Math.max(1, rect.width)) * obliqueSlice.columns;
    const row = ((e.clientY - rect.top) / Math.max(1, rect.height)) * obliqueSlice.rows;
    const next = [...measurePts, { row, col }];
    if (measureMode === 'distance') {
      if (next.length >= 2) {
        const mm = obliqueDistanceMm(obliqueSlice.geometry, next[0]!, next[1]!);
        setMeasureReadout(`Oblique Distance: ${mm.toFixed(2)} mm (calibrated LPS)`);
        setMeasurePts([]);
      } else {
        setMeasurePts(next);
      }
    } else {
      if (next.length >= 3) {
        try {
          const deg = obliqueAngleDegrees(obliqueSlice.geometry, next[0]!, next[1]!, next[2]!);
          setMeasureReadout(`Oblique Angle: ${deg.toFixed(1)}° (calibrated LPS)`);
        } catch {
          setMeasureReadout(t(lang, 'cprAngleCoincided'));
        }
        setMeasurePts([]);
      } else {
        setMeasurePts(next);
      }
    }
  };

  return (
    <div className="mpr-pane" data-testid="oblique-cpr-pane">
      <div className="mpr-pane-header">
        <strong>{t(lang, 'cprAdvanced')}</strong>
        <div className="mp-actions">
          <button
            type="button"
            className={subTab === 'oblique' ? 'active' : ''}
            onClick={() => setSubTab('oblique')}
          >
            {t(lang, 'cprObliqueTab')}
          </button>
          <button
            type="button"
            className={subTab === 'cpr' ? 'active' : ''}
            onClick={() => setSubTab('cpr')}
          >
            {t(lang, 'cprVesselTab')}
          </button>
        </div>
      </div>

      {subTab === 'oblique' ? (
        <>
          <div className="viewport-wrap" style={{ display: 'flex', justifyContent: 'center', background: '#000' }}>
            <canvas
              ref={obliqueCanvasRef}
              onClick={handleObliqueClick}
              aria-label={t(lang, 'cprCanvasAria')}
              style={{ maxWidth: '100%', maxHeight: 360, objectFit: 'contain', cursor: 'crosshair' }}
            />
          </div>
          {measureReadout && (
            <div className="mpr-check ltr" data-testid="oblique-measure-readout">
              {measureReadout}
            </div>
          )}
          <div className="mpr-controls">
            <div className="mpr-controls-row">
              <label>
                {t(lang, 'cprBase')}
                <select value={basePlane} onChange={(e) => setBasePlane(e.target.value as MprPlane)}>
                  <option value="axial">Axial</option>
                  <option value="coronal">Coronal</option>
                  <option value="sagittal">Sagittal</option>
                </select>
              </label>
              <label>
                {t(lang, 'cprPitch')} {pitch}°
                <input type="range" min={-45} max={45} value={pitch} onChange={(e) => setPitch(Number(e.target.value))} />
              </label>
              <label>
                {t(lang, 'cprRoll')} {roll}°
                <input type="range" min={-45} max={45} value={roll} onChange={(e) => setRoll(Number(e.target.value))} />
              </label>
              <label>
                {t(lang, 'cprYaw')} {yaw}°
                <input type="range" min={-45} max={45} value={yaw} onChange={(e) => setYaw(Number(e.target.value))} />
              </label>
            </div>
            <div className="mpr-controls-row">
              <label>
                {t(lang, 'cprMode')}
                <select value={projMode} onChange={(e) => setProjMode(e.target.value as MprProjectionMode)}>
                  <option value="slice">{t(lang, 'cprSlice')}</option>
                  <option value="mip">MIP</option>
                  <option value="minip">MinIP</option>
                  <option value="avgip">AvgIP</option>
                </select>
              </label>
              <label>
                {t(lang, 'cprSlab')}
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={slabMm}
                  disabled={projMode === 'slice'}
                  onChange={(e) => setSlabMm(Number(e.target.value) || 5)}
                  style={{ width: 54 }}
                />
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={useIsotropic}
                  onChange={(e) => setUseIsotropic(e.target.checked)}
                />{' '}
                {t(lang, 'cprIsotropic')}
              </label>
              <label>
                {t(lang, 'cprMeasure')}
                <select
                  value={measureMode}
                  onChange={(e) => {
                    setMeasureMode(e.target.value as 'distance' | 'angle');
                    setMeasurePts([]);
                  }}
                >
                  <option value="distance">Distance (2 clicks)</option>
                  <option value="angle">Angle (3 clicks)</option>
                </select>
              </label>
            </div>
          </div>
        </>
      ) : (
        <>
          <div className="viewport-wrap" style={{ display: 'flex', justifyContent: 'center', background: '#000' }}>
            <canvas
              ref={cprCanvasRef}
              onClick={handleCprClick}
              aria-label={t(lang, 'cprCanvasMeasureAria')}
              style={{ maxWidth: '100%', maxHeight: 360, objectFit: 'contain', cursor: 'crosshair' }}
            />
          </div>
          {cprMeasureReadout && (
            <div className="mpr-check ltr" data-testid="cpr-measure-readout">
              {cprMeasureReadout}
            </div>
          )}
          {cprResult && (
            <div className="mpr-check ltr">
              {cprKind === 'straightened' ? t(lang, 'cprStraightenedShort') : t(lang, 'cprStretchedShort')} CPR · {t(lang, 'cprLength')}{' '}
              {cprResult.totalLengthMm.toFixed(1)} mm · {cprResult.rows} {t(lang, 'cprSamples')} · ±{cprHalfWidthMm} mm {t(lang, 'cprWidth')}
            </div>
          )}
          {cprFallbackNote && (
            <div className="mpr-check ltr" data-testid="cpr-fallback-note">
              {cprFallbackNote}
            </div>
          )}
          <div className="mpr-controls">
            <div className="mpr-controls-row">
              <label>
                {t(lang, 'cprType')}
                <select
                  value={cprKind}
                  onChange={(e) => setCprKind(e.target.value as 'straightened' | 'stretched')}
                >
                  <option value="straightened">{t(lang, 'cprStraightened')}</option>
                  <option value="stretched">{t(lang, 'cprStretched')}</option>
                </select>
              </label>
              <label>
                {t(lang, 'cprAngle')} {cprAngle}°
                <input
                  type="range"
                  min={0}
                  max={360}
                  value={cprAngle}
                  disabled={cprKind !== 'straightened'}
                  onChange={(e) => setCprAngle(Number(e.target.value))}
                />
              </label>
              <label>
                {t(lang, 'cprHalfWidth')} {cprHalfWidthMm} mm
                <input
                  type="range"
                  min={5}
                  max={40}
                  value={cprHalfWidthMm}
                  onChange={(e) => setCprHalfWidthMm(Number(e.target.value))}
                />
              </label>
            </div>
            <div className="mpr-controls-row">
              <button
                type="button"
                disabled={!crosshair}
                onClick={() => crosshair && setWaypoints((prev) => [...prev, crosshair])}
              >
                {tf(lang, 'cprAddWaypoint', { n: waypoints.length })}
              </button>
              <button
                type="button"
                onClick={() => setWaypoints((prev) => (prev.length > 2 ? prev.slice(0, -1) : prev))}
              >
                {t(lang, 'cprRemoveLast')}
              </button>
              <label>
                <input
                  type="checkbox"
                  checked={useAutoVessel}
                  onChange={(e) => setUseAutoVessel(e.target.checked)}
                />{' '}
                {t(lang, 'cprAutoTrace')}
              </label>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
