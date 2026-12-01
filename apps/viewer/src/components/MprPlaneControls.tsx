/**
 * MprPlaneControls.tsx — per-plane MPR controls (Wave 3 A3-10).
 *
 * Extracted verbatim from MprView.tsx (the `.mpr-controls` block):
 * plane slider, projection select, slab thickness, WW/WL. The
 * component is purely presentational — all state lives in MprView,
 * which passes the current values and the same callbacks the inline
 * JSX used to call directly (`jumpToPlane`, `setProjByPlane`,
 * `setVoiByPlane`). The extraction exists so the highest-risk MPR
 * wiring (projection/slab controls) can be tested in Vitest under
 * jsdom: the full MprView only renders these controls in its
 * `ready` phase, which needs a live Cornerstone/WebGL viewport and
 * cannot mount in jsdom, so the controls themselves are the unit
 * under test here and the ready-phase integration stays covered by
 * the headless milestone-d check (D4) and wave3-check W3-02.
 *
 * All guards are preserved exactly from the inline version:
 *  - plane slider disabled unless ready and count > 0;
 *  - projection select disabled unless ready;
 *  - slab input disabled unless ready AND mode is not 'slice';
 *  - WW accepts only finite values > 0; WL accepts any finite value.
 */
import { MPR_PROJECTION_MODES, type MprPlane, type MprProjectionMode } from '../lib/mpr';
import type { Voi } from './Viewport';

export interface MprPlaneControlsProps {
  plane: MprPlane;
  /** Display title, e.g. 'Axial' (PLANE_TITLE in MprView). */
  planeTitle: string;
  /** True only when the MPR viewports are live (MprView ready phase). */
  ready: boolean;
  /** Number of planes in the volume along this plane's axis. */
  count: number;
  /** Current plane index (0-based; -1 when unknown). */
  index: number;
  projectionMode: MprProjectionMode;
  slabMm: number;
  voi: Voi;
  onPlaneJump: (plane: MprPlane, index: number) => void;
  onProjectionChange: (plane: MprPlane, mode: MprProjectionMode) => void;
  onSlabChange: (plane: MprPlane, slabMm: number) => void;
  onVoiChange: (plane: MprPlane, voi: Voi) => void;
}

export default function MprPlaneControls({
  plane,
  planeTitle,
  ready,
  count,
  index,
  projectionMode,
  slabMm,
  voi,
  onPlaneJump,
  onProjectionChange,
  onSlabChange,
  onVoiChange,
}: MprPlaneControlsProps) {
  // A4-11: three aligned rows by construction, not ragged wrapping.
  // A pane is ~273 px wide at 1400 px, so five labelled controls can
  // never fit on one row — the old single flex row wrapped mid-control
  // (the WL input dropped alone to a second row, 146 px tall, 4 label
  // rows). Row 1 is the Plane slider (full width, usable across 256
  // planes); row 2 is Projection + Slab; row 3 is WW + WL. Every pane
  // now has the same three-row height (~100 px instead of 146 px).
  // "Slab" is the visible label; the full "slab thickness in mm"
  // stays in the input's aria-label.
  return (
    <div className="mpr-controls">
      <div className="mpr-controls-row">
        <label>
          Plane
          <input
            type="range"
            min={0}
            max={Math.max(0, count - 1)}
            value={index < 0 ? 0 : index}
            disabled={!ready || count === 0}
            aria-label={`${planeTitle} plane slider`}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v)) onPlaneJump(plane, v);
            }}
          />
        </label>
      </div>
      <div className="mpr-controls-row">
        <label>
          Projection
          <select
            aria-label={`${planeTitle} projection`}
            value={projectionMode}
            disabled={!ready}
            onChange={(e) => {
              onProjectionChange(plane, e.target.value as MprProjectionMode);
            }}
          >
            {MPR_PROJECTION_MODES.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Slab
          <input
            type="number"
            min={0.05}
            step={1}
            value={slabMm}
            disabled={!ready || projectionMode === 'slice'}
            aria-label={`${planeTitle} slab thickness in mm`}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v) && v > 0) onSlabChange(plane, v);
            }}
          />
        </label>
      </div>
      <div className="mpr-controls-row">
        <label>
          WW
          <input
            type="number"
            min={1}
            value={voi.windowWidth}
            disabled={!ready}
            aria-label={`${planeTitle} window width`}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v) && v > 0) {
                onVoiChange(plane, { ...voi, windowWidth: v });
              }
            }}
          />
        </label>
        <label>
          WL
          <input
            type="number"
            value={voi.windowCenter}
            disabled={!ready}
            aria-label={`${planeTitle} window level`}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v)) {
                onVoiChange(plane, { ...voi, windowCenter: v });
              }
            }}
          />
        </label>
      </div>
    </div>
  );
}
