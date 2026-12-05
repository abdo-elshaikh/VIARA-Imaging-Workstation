/**
 * MprView.tsx — Milestone D2–D5: MPR viewports, crosshairs, projections,
 * basic 3D volume rendering.
 *
 * Flow (in order, never a silently wrong volume):
 *  1. WebGL gate — `getRenderingCapabilities().webgl` + CPU-fallback
 *     check. When WebGL is unavailable the panel says so explicitly
 *     ("MPR/3D requires WebGL — not available in this environment")
 *     and no volume viewport is ever constructed: BaseVolumeViewport
 *     throws "VolumeViewports cannot be used whilst CPU Fallback
 *     Rendering is enabled" if you try.
 *  2. Load every slice once through `imageLoader.loadImage` first.
 *     This populates Cornerstone's metadata provider, which the
 *     volume loader needs for `dicomfile:` ids (non-`wadouri` branch
 *     reads metadata for EVERY image to sort by slice position).
 *     The decoded pixels are already rescaled (HU) by the loader —
 *     volume.ts must never apply rescale again (Milestone C defect).
 *  3. Validate the series with volume.ts FIRST. On refusal the
 *     explicit error code + message go to `onRefused` and App stays
 *     in (returns to) stack mode — no volume is built.
 *  4. `volumeLoader.createAndCacheVolume` + `volume.load()`, then
 *     three ORTHOGRAPHIC VolumeViewports (axial / coronal / sagittal,
 *     plain world-space orientations) sharing ONE tool group for the
 *     CrosshairsTool, so dragging the crosshair in one plane moves it
 *     in the others at the same patient-space point.
 *  5. Per-pane projection (Native slice / MIP / MinIP / AvgIP) via
 *     blend mode + `setSlabThickness`; the pane is always labelled
 *     with mode + slab, never presented as a native slice. A CPU
 *     cross-check against computeProjection is shown for small volumes.
 *  6. Basic 3D: a VOLUME_3D viewport on the same volume, preset
 *     selector, TrackballRotateTool drag-to-rotate, in its own slot.
 *
 * Scrolling through reformatted planes: mouse wheel on a pane, or the
 * plane slider under it (both move the viewport focal point along the
 * view-plane normal via mprPointForPlaneIndex / sampleMprPoint).
 *
 * Measurements are NOT offered on MPR planes in this milestone: the
 * stack-viewport measurement tools are not verified on volume
 * viewports (phase-D research, open question 6). MPR is for
 * orientation / review, not measurement.
 *
 * Phase 3 (§11): a two-click DISTANCE measurement is offered on the
 * three MPR planes behind a Measure toggle — the points are mapped
 * to patient space with `VolumeViewport.canvasToWorld` and the
 * distance is the calibrated world-space Euclidean distance
 * (`mprWorldDistanceMm`). While measuring, the CrosshairsTool is
 * disabled so clicks record points instead of moving the crosshair.
 * The measurement is a pane-local readout + overlay (not a stored
 * stack measurement: it has no stack frame, only a plane and two
 * world points).
 *
 * Cleanup mirrors Milestone B7: tool groups destroyed, elements
 * disabled, the volume removed from the cache on unmount / series
 * change. The image cache is left alone (the stack view owns it).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  cache,
  Enums,
  eventTarget,
  getRenderingCapabilities,
  getShouldUseCPURendering,
  imageLoader,
  volumeLoader,
  type VolumeViewport,
} from '@cornerstonejs/core';
import {
  annotation as csAnnotation,
  Enums as ToolsEnums,
  ToolGroupManager,
  CrosshairsTool,
  PanTool,
  TrackballRotateTool,
  ZoomTool,
} from '@cornerstonejs/tools';
import {
  MPR_RENDERING_ENGINE_ID,
  attachWebglContextLossHandler,
  createMprRenderingEngine,
  destroyMprRenderingEngine,
  ensureCornerstoneInitialized,
} from '../lib/cornerstone';
import {
  computeProjection,
  computeProjectionAtPoint,
  mprPlaneIndex,
  sampleMprPoint,
  validateSeriesGeometry,
  type MprPlane,
  type Volume,
  type VolumeErrorCode,
  type VolumeImageInput,
} from '../lib/volume';
import {
  blendModeName,
  clampSlabThickness,
  defaultCrosshairPoint,
  acquisitionTilt,
  formatPatientPoint,
  mprOrientationLabels,
  mprPointForPlaneIndex,
  mprViewportId,
  mprWorldDistanceMm,
  planeCount,
  planeExtentMm,
  projectionLabel,
  slabBoundsForPlane,
  volumeIdForSeries,
  volumeVoxelCount,
  DEFAULT_SLAB_THICKNESS_MM,
  MPR_3D_TOOL_GROUP_ID,
  MPR_3D_VIEWPORT_ID,
  MPR_PLANES,
  MPR_PROJECTION_MODES,
  MPR_TOOL_GROUP_ID,
  type MprProjectionMode,
} from '../lib/mpr';
import { voiRange } from '../lib/windowing';
import {
  getLaunchUserId,
  recordAuditEvent,
  resolveAuditStore,
} from '../lib/audit';
import type { Vec3 } from '../lib/geometry';
import type { ParsedDicom } from '../lib/dicom';
import { getPaddingMask } from '../lib/storedPixelRegistry';
import { t, type UiLanguage } from '../lib/i18n';
import type { Voi } from './Viewport';
import Icon from './Icon';
import ErrorBoundary from './ErrorBoundary';
import MprPlaneControls from './MprPlaneControls';
import ObliqueCprPane from './ObliqueCprPane';

export interface MprRefusal {
  code: VolumeErrorCode;
  message: string;
}

interface Props {
  images: ParsedDicom[];
  seriesLabel: string;
  studyUID: string;
  seriesUID: string;
  initialVoi: Voi;
  ready: boolean;
  onRefused: (error: MprRefusal) => void;
  onExit: () => void;
  /** P2 (v0.2.0) — UI language; optional, defaults to English. */
  language?: UiLanguage;
}

type Phase = 'init' | 'loading' | 'webgl-unavailable' | 'ready' | 'error';

/** 3D transfer-function presets (Cornerstone VIEWPORT_PRESETS). */
const MPR_3D_PRESETS = ['CT-Bone', 'CT-Soft-Tissue', 'CT-Lung', 'CT-MIP'] as const;
type Mpr3dPreset = (typeof MPR_3D_PRESETS)[number];

const ORIENTATION: Record<MprPlane, Enums.OrientationAxis> = {
  axial: Enums.OrientationAxis.AXIAL,
  coronal: Enums.OrientationAxis.CORONAL,
  sagittal: Enums.OrientationAxis.SAGITTAL,
};

const PLANE_TITLE: Record<MprPlane, string> = {
  axial: 'Axial',
  coronal: 'Coronal',
  sagittal: 'Sagittal',
};

/** CPU cross-check budget: above this, computeProjection is skipped. */
const PROJECTION_CHECK_MAX_VOXELS = 1_000_000;

/**
 * A3-04 — the output shape of a plane's projection (rows x cols),
 * without computing it: axial rows x cols, coronal slices x cols,
 * sagittal slices x rows (same mapping as computeProjection).
 */
function projectionDims(volume: Volume, plane: MprPlane): { rows: number; cols: number } {
  if (plane === 'axial') return { rows: volume.rows, cols: volume.columns };
  if (plane === 'coronal') return { rows: volume.slices, cols: volume.columns };
  return { rows: volume.slices, cols: volume.rows };
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export default function MprView({
  images,
  seriesLabel,
  studyUID,
  seriesUID,
  initialVoi,
  ready,
  onRefused,
  onExit,
  language = 'en',
}: Props) {
  const lang: UiLanguage = language;
  const [phase, setPhase] = useState<Phase>('init');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [volume, setVolume] = useState<Volume | null>(null);
  const [crosshair, setCrosshair] = useState<Vec3 | null>(null);
  const [planeIndex, setPlaneIndex] = useState<Record<MprPlane, number>>({
    axial: -1,
    coronal: -1,
    sagittal: -1,
  });
  const [voiByPlane, setVoiByPlane] = useState<Record<MprPlane, Voi>>(() => ({
    axial: initialVoi,
    coronal: initialVoi,
    sagittal: initialVoi,
  }));
  const [projByPlane, setProjByPlane] = useState<
    Record<MprPlane, { mode: MprProjectionMode; slabMm: number }>
  >(() => ({
    axial: { mode: 'slice', slabMm: DEFAULT_SLAB_THICKNESS_MM },
    coronal: { mode: 'slice', slabMm: DEFAULT_SLAB_THICKNESS_MM },
    sagittal: { mode: 'slice', slabMm: DEFAULT_SLAB_THICKNESS_MM },
  }));
  const [show3d, setShow3d] = useState(false);
  const [showObliqueCpr, setShowObliqueCpr] = useState(false);
  /**
   * Phase 3 (§11, MPR-plane measurements): two-click distance on the
   * reformatted planes. `measurePoints` holds the pending points
   * (canvas px + world point) for the plane being measured;
   * `measureReadout` is the completed distance line. See
   * `handlePaneMeasureClick` and the header comment.
   */
  const [measureMode, setMeasureMode] = useState(false);
  const [measurePoints, setMeasurePoints] = useState<
    { plane: MprPlane; x: number; y: number; world: Vec3 }[]
  >([]);
  const [measureReadout, setMeasureReadout] = useState<{
    plane: MprPlane;
    text: string;
  } | null>(null);
  const [preset3d, setPreset3d] = useState<Mpr3dPreset>('CT-Bone');
  const [threeDError, setThreeDError] = useState<string | null>(null);
  /**
   * A5-08 — true while the WebGL context is lost on any MPR plane /
   * the 3D view: the images may be blank, and the banner below offers
   * recovery. Set by the context-loss handlers (registered when the
   * view is ready); cleared on restore or a successful re-initialise.
   */
  const [contextLost, setContextLost] = useState(false);

  const elementRefs = useRef<Record<MprPlane, HTMLDivElement | null>>({
    axial: null,
    coronal: null,
    sagittal: null,
  });
  const gridRef = useRef<HTMLDivElement | null>(null);
  const threeDElementRef = useRef<HTMLDivElement | null>(null);
  const mountGenRef = useRef(0);
  const threeDGenRef = useRef(0);
  const refitRafRef = useRef<number | undefined>(undefined);
  const volumeRef = useRef<Volume | null>(null);
  const volumeIdRef = useRef<string | null>(null);
  const crosshairRef = useRef<Vec3 | null>(null);
  const viewportsRef = useRef<Record<MprPlane, VolumeViewport | null>>({
    axial: null,
    coronal: null,
    sagittal: null,
  });
  const threeDViewportRef = useRef<VolumeViewport | null>(null);
  const mprEngineRef = useRef<ReturnType<typeof createMprRenderingEngine> | null>(null);
  const imagesRef = useRef(images);
  imagesRef.current = images;
  const onRefusedRef = useRef(onRefused);
  onRefusedRef.current = onRefused;
  const refusedRef = useRef(false);
  // Refs mirroring state the mount effect reads (stable across renders).
  const voiByPlaneRef = useRef(voiByPlane);
  voiByPlaneRef.current = voiByPlane;
  const wheelHandlersRef = useRef<
    Partial<Record<MprPlane, (e: WheelEvent) => void>>
  >({});

  const imagesKey = images.map((i) => i.imageId).join('|');

  /**
   * Phase 3 (§11): while measure mode is on, the CrosshairsTool is
   * disabled so primary clicks record measurement points instead of
   * moving the crosshair; turning it off re-activates the tool with
   * its original binding and clears the pending points/readout.
   * Runs before the mount effect creates the group (then
   * `getToolGroup` returns undefined and this is a no-op) and on
   * every `measureMode` change after that.
   */
  useEffect(() => {
    const tg = ToolGroupManager.getToolGroup(MPR_TOOL_GROUP_ID);
    if (!tg || tg.getViewportIds().length < 2) return;
    try {
      if (measureMode) {
        tg.setToolDisabled(CrosshairsTool.toolName);
      } else {
        tg.setToolActive(CrosshairsTool.toolName, {
          bindings: [{ mouseButton: ToolsEnums.MouseBindings.Primary }],
        });
      }
    } catch {
      /* tool group gone */
    }
    if (!measureMode) {
      setMeasurePoints([]);
      setMeasureReadout(null);
    }
  }, [measureMode]);

  /**
   * Phase 3 (§11): record one measurement point on an MPR pane.
   * The click position (relative to the viewport element) is mapped
   * to patient space with `canvasToWorld`; the second point on the
   * same plane completes the distance. A point on a different plane
   * starts a new measurement; a third click after a completed pair
   * starts a new measurement on that plane. No-ops unless measure
   * mode is on and the viewports are ready.
   */
  const handlePaneMeasureClick = (plane: MprPlane, e: React.MouseEvent<HTMLDivElement>) => {
    if (!measureMode || phase !== 'ready') return;
    const vp = viewportsRef.current[plane];
    const el = elementRefs.current[plane];
    if (!vp || !el) return;
    const rect = el.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    let world: Vec3;
    try {
      const w = vp.canvasToWorld([x, y]);
      world = [w[0], w[1], w[2]];
    } catch {
      return;
    }
    const base =
      measurePoints.length > 0 && measurePoints[0]!.plane !== plane ? [] : measurePoints;
    const next = [...base, { plane, x, y, world }];
    if (next.length === 2) {
      const d = mprWorldDistanceMm(next[0]!.world, next[1]!.world);
      setMeasureReadout({
        plane,
        text: `MPR Distance (${plane}): ${d.toFixed(2)} mm (calibrated LPS)`,
      });
      setMeasurePoints(next);
    } else if (next.length > 2) {
      setMeasurePoints([{ plane, x, y, world }]);
      setMeasureReadout(null);
    } else {
      setMeasurePoints(next);
    }
  };

  // ---- crosshair / plane-index sync (refs only, stable) ------------------
  const updatePlaneIndices = useCallback(() => {
    const vol = volumeRef.current;
    if (!vol) return;
    const next: Record<MprPlane, number> = { axial: -1, coronal: -1, sagittal: -1 };
    for (const plane of MPR_PLANES) {
      const vp = viewportsRef.current[plane];
      if (!vp) continue;
      try {
        const f = vp.getCamera().focalPoint;
        if (!f) continue;
        const idx = mprPlaneIndex(vol, plane, [f[0], f[1], f[2]]);
        next[plane] = idx ?? vp.getSliceIndex();
      } catch {
        /* leave -1: no plane to show */
      }
    }
    setPlaneIndex(next);
  }, []);

  const syncCrosshairFromTool = useCallback(() => {
    // Source of truth for the displayed crosshair point is the
    // CROSSHAIR_TOOL_CENTER_CHANGED event (see below), NOT a
    // CAMERA_MODIFIED read of toolCenter: during a jump the tool
    // shifts the other cameras first (firing CAMERA_MODIFIED) and
    // only then recomputes toolCenter, so a CAMERA_MODIFIED read
    // returns the PRE-jump point and the readout goes stale.
    // This callback is kept only as the plane-index sync entry point.
    updatePlaneIndices();
  }, [updatePlaneIndices]);

  /**
   * Crosshair point, from the tool's own event. CrosshairsTool emits
   * CORNERSTONE_TOOLS_CROSSHAIR_TOOL_CENTER_CHANGED on the shared
   * eventTarget every time it recomputes the centre (jump, drag,
   * scroll, setToolCenter) — the event carries the fresh point, so
   * there is no read race. Filtered to this tool group.
   */
  const handleCrosshairCenterChanged = useCallback((e: Event) => {
    const detail = (e as CustomEvent<{ toolGroupId?: string; toolCenter?: Vec3 }>)
      .detail;
    if (detail?.toolGroupId && detail.toolGroupId !== MPR_TOOL_GROUP_ID) return;
    const p = detail?.toolCenter;
    if (p && p.length === 3 && p.every((v) => Number.isFinite(v))) {
      const point: Vec3 = [p[0], p[1], p[2]];
      crosshairRef.current = point;
      setCrosshair(point);
    }
  }, []);

  // Subscribe to the crosshair-centre event for the page session.
  useEffect(() => {
    eventTarget.addEventListener(
      ToolsEnums.Events.CROSSHAIR_TOOL_CENTER_CHANGED,
      handleCrosshairCenterChanged,
    );
    return () => {
      eventTarget.removeEventListener(
        ToolsEnums.Events.CROSSHAIR_TOOL_CENTER_CHANGED,
        handleCrosshairCenterChanged,
      );
    };
  }, [handleCrosshairCenterChanged]);

  const handleCameraModified = useCallback(() => {
    syncCrosshairFromTool();
  }, [syncCrosshairFromTool]);

  const stepPlane = useCallback(
    (plane: MprPlane, dir: 1 | -1) => {
      const vol = volumeRef.current;
      const vp = viewportsRef.current[plane];
      if (!vol || !vp) return;
      try {
        const focal = vp.getCamera().focalPoint;
        if (!focal) return;
        const s = sampleMprPoint(vol, plane, [focal[0], focal[1], focal[2]]);
        if (!s) return;
        const count = planeCount(vol, plane);
        const target = Math.min(count - 1, Math.max(0, s.planeIndex + dir));
        if (target === s.planeIndex) return;
        const point = mprPointForPlaneIndex(vol, plane, target, s.row, s.col);
        const cam = vp.getCamera();
        vp.setCamera({ ...cam, focalPoint: point });
        vp.render();
        updatePlaneIndices();
      } catch {
        /* scrolling past the volume edge is a no-op */
      }
    },
    [updatePlaneIndices],
  );

  const jumpToPlane = useCallback(
    (plane: MprPlane, index: number) => {
      const vol = volumeRef.current;
      const vp = viewportsRef.current[plane];
      if (!vol || !vp) return;
      try {
        const cross = crosshairRef.current;
        const s = cross ? sampleMprPoint(vol, plane, cross) : null;
        const row = s?.row ?? vol.rows / 2;
        const col = s?.col ?? vol.columns / 2;
        const point = mprPointForPlaneIndex(vol, plane, index, row, col);
        const cam = vp.getCamera();
        vp.setCamera({ ...cam, focalPoint: point });
        vp.render();
        updatePlaneIndices();
      } catch {
        /* ignore */
      }
    },
    [updatePlaneIndices],
  );

  /**
   * Re-fit every live volume viewport to its element's current size.
   * Defect found 2026-12-01 (headless probe): when the grid re-lays
   * out (Show/Hide 3D switches 3-col <-> 2x2) the MPR canvases keep
   * their old backing size (271x416) while CSS stretches them to the
   * new pane (410x201) — the sphere renders as a 3.1:1 ellipse.
   * Root cause: VolumeViewport defines NO `resize()` of its own
   * (only Stack/Video/ECG viewports do), so per-viewport `resize()`
   * is a no-op. The resize must go through the RenderingEngine,
   * which re-measures every enabled element and resizes the VTK
   * offscreen canvases (`RenderingEngine.resize()`). Afterwards
   * `resetCameraForResize` re-fits the camera to the new size. The
   * focal point is restored afterwards so the user's current plane /
   * crosshair survives the re-fit (resetCamera would otherwise
   * re-centre on the volume).
   */
  const refitViewports = useCallback(() => {
    const engine = mprEngineRef.current as
      | (ReturnType<typeof createMprRenderingEngine> & { hasBeenDestroyed?: boolean })
      | null;
    if (!engine || engine.hasBeenDestroyed) return;

    const applyRefit = () => {
      const curEngine = mprEngineRef.current as
        | (ReturnType<typeof createMprRenderingEngine> & { hasBeenDestroyed?: boolean })
        | null;
      if (!curEngine || curEngine.hasBeenDestroyed) return;
      try {
        curEngine.resize(true, false);
      } catch {
        /* engine gone */
      }
      const fit = (vp: VolumeViewport | null) => {
        if (!vp) return;
        try {
          const cam = vp.getCamera();
          const focal: Vec3 | null =
            cam.focalPoint && cam.focalPoint.every((v) => Number.isFinite(v))
              ? [cam.focalPoint[0], cam.focalPoint[1], cam.focalPoint[2]]
              : null;
          const v = vp as unknown as {
            resetCameraForResize?: () => boolean;
            resetCamera?: () => boolean;
          };
          if (typeof v.resetCameraForResize === 'function') {
            v.resetCameraForResize();
          } else if (typeof v.resetCamera === 'function') {
            v.resetCamera();
          }
          if (focal) {
            const cam2 = vp.getCamera();
            vp.setCamera({ ...cam2, focalPoint: focal });
          }
          vp.render();
        } catch {
          /* a gone viewport is a no-op */
        }
      };
      for (const plane of MPR_PLANES) fit(viewportsRef.current[plane]);
      fit(threeDViewportRef.current);
      updatePlaneIndices();
    };

    applyRefit();

    // Post-frame backing-store convergence pass (same hazard as Viewport.tsx):
    // ContextPoolRenderingEngine skips resize() if _animationFrameSet was already
    // queued or DOM grid heights settled on the next paint frame.
    if (typeof requestAnimationFrame !== 'undefined') {
      if (refitRafRef.current !== undefined && typeof cancelAnimationFrame !== 'undefined') {
        window.cancelAnimationFrame(refitRafRef.current);
      }
      refitRafRef.current = window.requestAnimationFrame(() => {
        refitRafRef.current = undefined;
        const curEngine = mprEngineRef.current as
          | (ReturnType<typeof createMprRenderingEngine> & { hasBeenDestroyed?: boolean })
          | null;
        if (!curEngine || curEngine.hasBeenDestroyed) return;
        const dpr = window.devicePixelRatio || 1;
        const elements: Array<HTMLDivElement | null> = [
          ...MPR_PLANES.map((p) => elementRefs.current[p]),
          threeDElementRef.current,
        ];
        const needsSync = elements.some((el) => {
          if (!el) return false;
          const canvas = el.querySelector('canvas');
          if (!canvas) return false;
          const rect = el.getBoundingClientRect();
          const targetW = Math.round(rect.width * dpr);
          const targetH = Math.round(rect.height * dpr);
          return targetW > 0 && targetH > 0 && (Math.abs(canvas.width - targetW) > 1 || Math.abs(canvas.height - targetH) > 1);
        });
        if (needsSync) {
          applyRefit();
        }
      });
    }
  }, [updatePlaneIndices]);

  // Re-fit after the grid re-lays out (Show/Hide 3D, Oblique/CPR toggle, language direction).
  useEffect(() => {
    if (phase !== 'ready') return;
    refitViewports();
    const t = window.setTimeout(() => refitViewports(), 60);
    return () => window.clearTimeout(t);
  }, [show3d, showObliqueCpr, language, phase, refitViewports]);

  // Observe MPR grid and pane container size changes + window resize + fullscreen + DPR.
  useEffect(() => {
    if (phase !== 'ready') return;
    let t: number | undefined;
    const scheduleRefit = (delayMs = 50) => {
      window.clearTimeout(t);
      t = window.setTimeout(refitViewports, delayMs);
    };
    const onResize = () => scheduleRefit(120);
    const onFullscreen = () => scheduleRefit(60);
    window.addEventListener('resize', onResize);
    document.addEventListener('fullscreenchange', onFullscreen);

    const observer =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => scheduleRefit(30))
        : null;
    if (observer) {
      if (gridRef.current) observer.observe(gridRef.current);
      for (const plane of MPR_PLANES) {
        const el = elementRefs.current[plane];
        if (el) observer.observe(el);
      }
      if (show3d && threeDElementRef.current) {
        observer.observe(threeDElementRef.current);
      }
    }

    let dprMql: MediaQueryList | null = null;
    const onDprChange = () => {
      attachDprListener();
      scheduleRefit(30);
    };
    const attachDprListener = () => {
      if (typeof window.matchMedia !== 'function') return;
      dprMql?.removeEventListener('change', onDprChange);
      dprMql = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
      dprMql.addEventListener('change', onDprChange);
    };
    attachDprListener();

    return () => {
      observer?.disconnect();
      dprMql?.removeEventListener('change', onDprChange);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('fullscreenchange', onFullscreen);
      window.clearTimeout(t);
    };
  }, [phase, show3d, showObliqueCpr, refitViewports]);

  // ---- mount: gate, load, validate, build volume, enable viewports -----
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    const gen = ++mountGenRef.current;
    const isStale = () =>
      cancelled ||
      mountGenRef.current !== gen ||
      (mprEngineRef.current as unknown as { hasBeenDestroyed?: boolean } | null)
        ?.hasBeenDestroyed === true;

    const run = async () => {
      const imgs = imagesRef.current;
      try {
        await ensureCornerstoneInitialized();
      } catch (err) {
        if (!cancelled && mountGenRef.current === gen) {
          setErrorMsg(`Cornerstone initialisation failed: ${errorMessage(err)}`);
          setPhase('error');
        }
        return;
      }
      if (cancelled || mountGenRef.current !== gen) return;

      // D5 gate: never construct a volume viewport without WebGL.
      let webgl = false;
      try {
        webgl =
          getRenderingCapabilities().webgl === true && !getShouldUseCPURendering();
      } catch {
        webgl = false;
      }
      if (!webgl) {
        if (!cancelled && mountGenRef.current === gen) setPhase('webgl-unavailable');
        return;
      }
      setPhase('loading');

      // Preload every slice so Cornerstone's metadata provider is
      // populated before the volume loader sorts by slice position.
      // getPixelData() is already rescaled (HU) — never rescale again.
      const inputs: VolumeImageInput[] = [];
      try {
        for (const img of imgs) {
          const loaded = await imageLoader.loadImage(img.imageId);
          if (cancelled || mountGenRef.current !== gen) return;
          inputs.push({
            geometry: img.geometry,
            rows: img.rows ?? loaded.rows,
            columns: img.columns ?? loaded.columns,
            pixelData: loaded.getPixelData(),
            paddingMask: getPaddingMask(img.imageId),
            sopInstanceUID: img.sopInstanceUID,
            rescaleSlope: img.rescaleSlope,
            rescaleIntercept: img.rescaleIntercept,
          });
        }
      } catch (err) {
        if (!cancelled && mountGenRef.current === gen) {
          setErrorMsg(`Could not load slices for MPR: ${errorMessage(err)}`);
          setPhase('error');
        }
        return;
      }

      // D2: validate FIRST — on refusal, report code + message and
      // build nothing. App returns to stack mode (onRefused).
      const result = validateSeriesGeometry(inputs);
      if (!result.ok) {
        if (!cancelled && mountGenRef.current === gen && !refusedRef.current) {
          refusedRef.current = true;
          onRefusedRef.current({ code: result.errorCode, message: result.message });
        }
        return;
      }
      const vol = result.volume;
      if (cancelled || mountGenRef.current !== gen) return;
      volumeRef.current = vol;
      setVolume(vol);

      // ImageIds in validated (ascending slice-position) order.
      const bySop = new Map<string, string>();
      for (const img of imgs) {
        if (img.sopInstanceUID) bySop.set(img.sopInstanceUID, img.imageId);
      }
      const used = new Set<string>();
      const orderedIds = vol.sliceData
        .map((s, k) => {
          const bySopId = s.sopInstanceUID ? bySop.get(s.sopInstanceUID) : undefined;
          if (bySopId && !used.has(bySopId)) {
            used.add(bySopId);
            return bySopId;
          }
          const fallback =
            imgs[k]?.imageId ?? imgs.find((i) => !used.has(i.imageId))?.imageId;
          if (fallback) used.add(fallback);
          return fallback ?? '';
        })
        .filter(Boolean);

      const vid = volumeIdForSeries(studyUID, seriesUID);
      volumeIdRef.current = vid;
      try {
        let volumeObj = cache.getVolume(vid) as unknown as
          | { load?: () => unknown }
          | undefined;
        if (!volumeObj) {
          const created = await volumeLoader.createAndCacheVolume(vid, {
            imageIds: orderedIds,
          });
          volumeObj = created as unknown as { load?: () => unknown };
          if (cancelled || mountGenRef.current !== gen) {
            if (cache.getVolume(vid)) cache.removeVolumeLoadObject(vid);
            return;
          }
          await Promise.resolve(volumeObj.load?.());
        }
        if (cancelled || mountGenRef.current !== gen) {
          if (cache.getVolume(vid)) cache.removeVolumeLoadObject(vid);
          return;
        }

        const engine = createMprRenderingEngine();
        mprEngineRef.current = engine;
        for (const plane of MPR_PLANES) {
          const el = elementRefs.current[plane];
          if (!el) throw new Error(`MPR element for ${plane} is not mounted`);
          engine.enableElement({
            viewportId: mprViewportId(plane),
            type: Enums.ViewportType.ORTHOGRAPHIC,
            element: el,
            defaultOptions: {
              orientation: ORIENTATION[plane],
              background: [0, 0, 0] as [number, number, number],
            },
          });
        }

        // D3: ONE shared tool group for the three MPR viewports —
        // CrosshairsTool only links viewports in the same group.
        let tg = ToolGroupManager.getToolGroup(MPR_TOOL_GROUP_ID);
        if (!tg) {
          tg = ToolGroupManager.createToolGroup(MPR_TOOL_GROUP_ID);
          if (!tg) throw new Error('Could not create the MPR tool group.');
          tg.addTool(CrosshairsTool.toolName);
          tg.addTool(PanTool.toolName);
          tg.addTool(ZoomTool.toolName);
        }
        for (const plane of MPR_PLANES) {
          if (isStale()) return;
          const vpId = mprViewportId(plane);
          tg.addViewport(vpId, MPR_RENDERING_ENGINE_ID);
          const vp = engine.getViewport(vpId) as VolumeViewport;
          viewportsRef.current[plane] = vp;
          await vp.setVolumes([{ volumeId: vid }]);
          if (isStale()) return;
          vp.setOrientation(ORIENTATION[plane]);
          const v = voiByPlaneRef.current[plane];
          vp.setProperties({
            voiRange: voiRange(v.windowWidth, v.windowCenter),
          });
          vp.resetCamera();
          vp.render();
        }
        if (isStale()) return;
        // Activate CrosshairsTool only AFTER all three MPR viewports are
        // registered and have their volumes loaded (prevents NEW-W3-02).
        if (!measureMode) {
          tg.setToolActive(CrosshairsTool.toolName, {
            bindings: [{ mouseButton: ToolsEnums.MouseBindings.Primary }],
          });
        } else {
          tg.setToolDisabled(CrosshairsTool.toolName);
        }
        tg.setToolActive(PanTool.toolName, {
          bindings: [{ mouseButton: ToolsEnums.MouseBindings.Secondary }],
        });
        tg.setToolActive(ZoomTool.toolName, {
          bindings: [{ mouseButton: ToolsEnums.MouseBindings.Auxiliary }],
        });

        const centre = defaultCrosshairPoint(vol);
        try {
          const inst = tg.getToolInstance(CrosshairsTool.toolName) as
            | { setToolCenter?: (p: Vec3, suppressEvents?: boolean) => void }
            | undefined;
          inst?.setToolCenter?.(centre);
        } catch {
          /* the tool reports its own centre; sync reads it back */
        }
        crosshairRef.current = centre;
        setCrosshair(centre);
        for (const plane of MPR_PLANES) {
          const el = elementRefs.current[plane];
          el?.addEventListener(Enums.Events.CAMERA_MODIFIED, handleCameraModified);
          // Wheel scrolls through reformatted planes. Native listener
          // with passive: false so preventDefault() works (React's
          // onWheel is passive and cannot prevent the page scroll).
          const wheel = (e: WheelEvent) => {
            e.preventDefault();
            stepPlane(plane, e.deltaY > 0 ? 1 : -1);
          };
          wheelHandlersRef.current[plane] = wheel;
          el?.addEventListener('wheel', wheel, { passive: false });
        }
        updatePlaneIndices();
        if (!isStale()) setPhase('ready');
      } catch (err) {
        if (!cancelled && mountGenRef.current === gen) {
          setErrorMsg(`Could not start the MPR viewports: ${errorMessage(err)}`);
          setPhase('error');
        }
      }
    };
    void run();
    return () => {
      cancelled = true;
      mountGenRef.current += 1;
      if (refitRafRef.current !== undefined && typeof cancelAnimationFrame !== 'undefined') {
        window.cancelAnimationFrame(refitRafRef.current);
        refitRafRef.current = undefined;
      }
      for (const plane of MPR_PLANES) {
        const el = elementRefs.current[plane];
        el?.removeEventListener(Enums.Events.CAMERA_MODIFIED, handleCameraModified);
        const wheel = wheelHandlersRef.current[plane];
        if (el && wheel) el.removeEventListener('wheel', wheel);
      }
      try {
        for (const a of csAnnotation.state.getAllAnnotations()) {
          if (a.metadata?.toolName === CrosshairsTool.toolName && a.annotationUID) {
            csAnnotation.state.removeAnnotation(a.annotationUID);
          }
        }
      } catch {
        /* annotation state cleanup best-effort */
      }
      try {
        ToolGroupManager.getToolGroup(MPR_TOOL_GROUP_ID)?.setToolDisabled(CrosshairsTool.toolName);
      } catch {
        /* ignore */
      }
      for (const tgId of [MPR_TOOL_GROUP_ID, MPR_3D_TOOL_GROUP_ID]) {
        try {
          ToolGroupManager.getToolGroup(tgId)?.removeViewports(MPR_RENDERING_ENGINE_ID);
        } catch {
          /* ignore */
        }
      }
      const engine = mprEngineRef.current;
      if (engine) {
        for (const plane of MPR_PLANES) {
          try {
            viewportsRef.current[plane]?.removeAllActors?.();
          } catch {
            /* ignore */
          }
          try {
            engine.disableElement(mprViewportId(plane));
          } catch {
            /* not enabled */
          }
        }
        try {
          threeDViewportRef.current?.removeAllActors?.();
        } catch {
          /* ignore */
        }
        try {
          if (engine.getViewport(MPR_3D_VIEWPORT_ID)) {
            engine.disableElement(MPR_3D_VIEWPORT_ID);
          }
        } catch {
          /* not enabled */
        }
        destroyMprRenderingEngine(engine);
        mprEngineRef.current = null;
      }
      try {
        ToolGroupManager.destroyToolGroup(MPR_TOOL_GROUP_ID);
      } catch {
        /* already destroyed */
      }
      try {
        ToolGroupManager.destroyToolGroup(MPR_3D_TOOL_GROUP_ID);
      } catch {
        /* already destroyed */
      }
      if (volumeIdRef.current) {
        try {
          cache.removeVolumeLoadObject(volumeIdRef.current);
        } catch {
          /* already removed */
        }
      }
      viewportsRef.current = { axial: null, coronal: null, sagittal: null };
      threeDViewportRef.current = null;
      volumeRef.current = null;
    };
    // Intentionally once per series (imagesKey) + ready.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, imagesKey]);

  // ---- VOI per MPR viewport ----------------------------------------------
  useEffect(() => {
    if (phase !== 'ready') return;
    for (const plane of MPR_PLANES) {
      const vp = viewportsRef.current[plane];
      if (!vp) continue;
      const v = voiByPlane[plane];
      try {
        vp.setProperties({ voiRange: voiRange(v.windowWidth, v.windowCenter) });
        vp.render();
      } catch {
        /* viewport gone */
      }
    }
  }, [voiByPlane, phase]);

  // ---- projections per MPR viewport (D4) ----------------------------------
  useEffect(() => {
    if (phase !== 'ready') return;
    const vol = volumeRef.current;
    for (const plane of MPR_PLANES) {
      const vp = viewportsRef.current[plane];
      if (!vp) continue;
      const p = projByPlane[plane];
      try {
        if (p.mode === 'slice') {
          vp.setBlendMode(Enums.BlendModes.COMPOSITE);
          vp.resetSlabThickness();
        } else {
          vp.setBlendMode(
            Enums.BlendModes[
              blendModeName(p.mode) as keyof typeof Enums.BlendModes
            ],
          );
          const maxSlab = vol ? planeExtentMm(vol, plane) : p.slabMm;
          vp.setSlabThickness(clampSlabThickness(p.slabMm, maxSlab));
        }
        vp.render();
      } catch {
        /* viewport gone */
      }
    }
  }, [projByPlane, phase]);

  // ---- 3D viewport (D5), created only when shown --------------------------
  useEffect(() => {
    if (!show3d || phase !== 'ready') return;
    const el = threeDElementRef.current;
    const vid = volumeIdRef.current;
    if (!el || !vid) return;
    let mounted = true;
    const gen3d = ++threeDGenRef.current;
    const isStale3d = () =>
      !mounted ||
      threeDGenRef.current !== gen3d ||
      !mprEngineRef.current ||
      (mprEngineRef.current as unknown as { hasBeenDestroyed?: boolean })
        .hasBeenDestroyed === true;

    void (async () => {
      try {
        await ensureCornerstoneInitialized();
        if (isStale3d()) return;
        const engine = mprEngineRef.current;
        if (!engine) return;
        engine.enableElement({
          viewportId: MPR_3D_VIEWPORT_ID,
          type: Enums.ViewportType.VOLUME_3D,
          element: el,
          defaultOptions: { background: [0, 0, 0] as [number, number, number] },
        });
        let tg = ToolGroupManager.getToolGroup(MPR_3D_TOOL_GROUP_ID);
        if (!tg) {
          tg = ToolGroupManager.createToolGroup(MPR_3D_TOOL_GROUP_ID);
          if (tg) {
            tg.addTool(TrackballRotateTool.toolName);
            tg.setToolActive(TrackballRotateTool.toolName, {
              bindings: [{ mouseButton: ToolsEnums.MouseBindings.Primary }],
            });
          }
        }
        tg?.addViewport(MPR_3D_VIEWPORT_ID, MPR_RENDERING_ENGINE_ID);
        const vp = engine.getViewport(MPR_3D_VIEWPORT_ID) as VolumeViewport;
        threeDViewportRef.current = vp;
        await vp.setVolumes([{ volumeId: vid }]);
        if (isStale3d()) return;
        vp.setProperties({ preset: preset3d });
        vp.resetCamera();
        vp.render();
        if (!isStale3d()) {
          setThreeDError(null);
          refitViewports();
        }
      } catch (err) {
        if (mounted && threeDGenRef.current === gen3d) {
          setThreeDError(`Could not start the 3D viewport: ${errorMessage(err)}`);
        }
      }
    })();
    return () => {
      mounted = false;
      threeDGenRef.current += 1;
      try {
        ToolGroupManager.getToolGroup(MPR_3D_TOOL_GROUP_ID)?.removeViewports(MPR_RENDERING_ENGINE_ID);
      } catch {
        /* ignore */
      }
      try {
        mprEngineRef.current?.disableElement(MPR_3D_VIEWPORT_ID);
      } catch {
        /* not enabled */
      }
      try {
        ToolGroupManager.destroyToolGroup(MPR_3D_TOOL_GROUP_ID);
      } catch {
        /* already destroyed */
      }
      threeDViewportRef.current = null;
    };
  }, [show3d, phase]);

  // 3D preset change.
  useEffect(() => {
    const vp = threeDViewportRef.current;
    if (!vp || !show3d) return;
    try {
      vp.setProperties({ preset: preset3d });
      vp.render();
    } catch {
      /* viewport gone */
    }
  }, [preset3d, show3d]);

  // A5-08 — WebGL context-loss handling on the three MPR plane
  // containers and the 3D container (when shown): a lost graphics
  // context shows an explicit banner with recovery instead of
  // silently blank planes. Registered once the view is ready (the
  // containers are mounted then); re-registered when the 3D view
  // toggles, since its container mounts/unmounts with it.
  useEffect(() => {
    if (phase !== 'ready') return;
    const targets: HTMLElement[] = [];
    for (const plane of MPR_PLANES) {
      const el = elementRefs.current[plane];
      if (el) targets.push(el);
    }
    if (threeDElementRef.current) targets.push(threeDElementRef.current);
    const detaches = targets.map((el) =>
      attachWebglContextLossHandler(el, {
        onLost: () => {
          setContextLost(true);
          void recordAuditEvent(
            resolveAuditStore().adapter,
            'error',
            studyUID,
            'WebGL context lost in the MPR view — the reformats may be blank until the graphics context is restored.',
            getLaunchUserId(),
          );
        },
          onRestored: () => {
          setContextLost(false);
          try {
            mprEngineRef.current?.render();
          } catch {
            /* re-render is best-effort; the banner stays if it fails */
          }
          void recordAuditEvent(
            resolveAuditStore().adapter,
            'error',
            studyUID,
            'WebGL context restored in the MPR view — the reformats were re-rendered.',
            getLaunchUserId(),
          );
        },
      }),
    );
    return () => {
      for (const detach of detaches) detach();
    };
  }, [phase, show3d, studyUID]);

  /**
   * A5-08 — recovery from a lost WebGL context: re-render the shared
   * engine and every MPR viewport, then check honestly whether a
   * plane canvas context is live again. The banner clears only when
   * the context really is back.
   */
  const reinitialiseMprRendering = (): void => {
    try {
      const engine = mprEngineRef.current;
      if (!engine) return;
      engine.render();
      for (const plane of MPR_PLANES) {
        viewportsRef.current[plane]?.render();
      }
      threeDViewportRef.current?.render();
    } catch {
      return;
    }
    try {
      const canvas = elementRefs.current.axial?.querySelector('canvas');
      const gl = canvas?.getContext('webgl2') as WebGL2RenderingContext | null;
      if (gl && !gl.isContextLost()) setContextLost(false);
    } catch {
      /* no canvas / no context to check — keep the banner up */
    }
  };

  // ---- D4 cross-check: displayed projection value vs computeProjection ---
  const projectionCheck = useMemo(() => {
    if (!volume || !crosshair) return null;
    const total = volumeVoxelCount(volume);
    const out: Partial<Record<MprPlane, string>> = {};
    for (const plane of MPR_PLANES) {
      const p = projByPlane[plane];
      if (p.mode === 'slice') continue;
      // A3-04: above the CPU budget the full-slab projection is never
      // computed — but the check is NOT silently skipped any more.
      // The sampled check verifies the displayed value at the
      // crosshair pixel only (computeProjectionAtPoint: same slab
      // inclusion and reduction, O(slab depth) work) and the label
      // says so explicitly, naming the volume size and the budget.
      if (total > PROJECTION_CHECK_MAX_VOXELS) {
        try {
          const { startMm, endMm, includedCount } = slabBoundsForPlane(
            volume,
            plane,
            crosshair,
            p.slabMm,
          );
          const s = sampleMprPoint(volume, plane, crosshair);
          if (!s) {
            out[plane] = 'Crosshair is outside the volume.';
            continue;
          }
          const dims = projectionDims(volume, plane);
          const r = Math.min(dims.rows - 1, Math.max(0, Math.round(s.row)));
          const c = Math.min(dims.cols - 1, Math.max(0, Math.round(s.col)));
          const v = computeProjectionAtPoint(volume, plane, startMm, endMm, p.mode, r, c);
          out[plane] =
            `${p.mode.toUpperCase()} @ crosshair = ${v.toFixed(1)} HU ` +
            `(sampled cross-check: crosshair pixel only — full-volume check skipped above ` +
            `${PROJECTION_CHECK_MAX_VOXELS.toLocaleString('en-US')} voxels, this volume is ` +
            `${total.toLocaleString('en-US')} voxels; slab ${startMm.toFixed(1)}–${endMm.toFixed(1)} mm, ` +
            `${includedCount} plane${includedCount === 1 ? '' : 's'})`;
        } catch (err) {
          out[plane] = `Sampled check failed: ${errorMessage(err)}`;
        }
        continue;
      }
      try {
        const { startMm, endMm, includedCount } = slabBoundsForPlane(
          volume,
          plane,
          crosshair,
          p.slabMm,
        );
        const proj = computeProjection(volume, plane, startMm, endMm, p.mode);
        const s = sampleMprPoint(volume, plane, crosshair);
        if (!s) {
          out[plane] = 'Crosshair is outside the volume.';
          continue;
        }
        const r = Math.min(proj.rows - 1, Math.max(0, Math.round(s.row)));
        const c = Math.min(proj.cols - 1, Math.max(0, Math.round(s.col)));
        const v = proj.values[r * proj.cols + c];
        out[plane] =
          `${p.mode.toUpperCase()} @ crosshair = ${v.toFixed(1)} HU ` +
          `(slab ${startMm.toFixed(1)}–${endMm.toFixed(1)} mm, ` +
          `${includedCount} plane${includedCount === 1 ? '' : 's'})`;
      } catch (err) {
        out[plane] = `Check failed: ${errorMessage(err)}`;
      }
    }
    return out;
  }, [volume, crosshair, projByPlane]);

  // ---- terminal states -----------------------------------------------------
  if (phase === 'webgl-unavailable') {
    return (
      <div className="mpr-panel" data-mpr-phase="webgl-unavailable">
        <div className="mpr-notice" role="alert">
          <strong>{t(lang, 'mprWebglTitle')}</strong>
          <div>
            {t(lang, 'mprWebglBody')}
          </div>
          <button onClick={onExit}>
            <Icon name="arrowLeft" />
            <span>{t(lang, 'mprBackToStack')}</span>
          </button>
        </div>
      </div>
    );
  }
  if (phase === 'error') {
    return (
      <div className="mpr-panel" data-mpr-phase="error">
        <div className="mpr-notice" role="alert">
          <strong>{t(lang, 'mprCouldNotStart')}</strong>
          <div className="ltr">{errorMsg ?? t(lang, 'mprUnknownError')}</div>
          <button onClick={onExit}>
            <Icon name="arrowLeft" />
            <span>{t(lang, 'mprBackToStack')}</span>
          </button>
        </div>
      </div>
    );
  }

  const loading = phase === 'init' || phase === 'loading';
  // A3-06: a tilted/oblique acquisition is reformatted to world axes
  // by the fixed MPR cameras, so the panes' axial/coronal/sagittal
  // labels describe world axes, not the acquisition axes. Warn
  // explicitly (tilt in degrees, nearest plane) instead of letting
  // the reader assume the labels are acquisition-axes.
  const tilt = volume ? acquisitionTilt(volume.sliceNormal) : null;
  return (
    <div className="mpr-panel" data-mpr-phase={phase}>
      <div className="mpr-header">
        <strong>MPR</strong>
        {/* A4-06: the series name is ellipsis-truncated — the full
            name is always available as a hover/focus tooltip. */}
        <span className="mpr-series ltr" title={seriesLabel}>{seriesLabel}</span>
        {volume && (
          <span className="mpr-meta ltr">
            {volume.slices} {t(lang, 'mprSlices')} · {volume.rows}×{volume.columns} ·{' '}
            {volume.sliceSpacing.toFixed(2)} {t(lang, 'mprSpacing')}
          </span>
        )}
        <span className="spacer" />
        <span className="mpr-crosshair ltr">
          {t(lang, 'mprCrosshair')} {formatPatientPoint(crosshair)}
        </span>
        <button
          onClick={() => setMeasureMode((v) => !v)}
          disabled={phase !== 'ready' || !volume}
          aria-pressed={measureMode}
          title={t(lang, 'mprMeasureTitle')}
        >
          <Icon name="ruler" />
          <span>{measureMode ? t(lang, 'mprMeasuring') : t(lang, 'mprMeasure')}</span>
        </button>
        <button
          onClick={() => setShowObliqueCpr((v) => !v)}
          disabled={phase !== 'ready' || !volume}
          title={t(lang, 'mprCprTitle')}
        >
          <Icon name="sliders" />
          <span>{showObliqueCpr ? t(lang, 'mprHideOblique') : t(lang, 'mprShowOblique')}</span>
        </button>
        <button
          onClick={() => setShow3d((v) => !v)}
          disabled={phase !== 'ready'}
          title={t(lang, 'mpr3dTitle')}
        >
<Icon name="cube" />
          <span>{show3d ? t(lang, 'mprHide3d') : t(lang, 'mprShow3d')}</span>
        </button>
        <button onClick={onExit} title={t(lang, 'mprExitTitle')}>
          <Icon name="arrowLeft" />
          <span>{t(lang, 'mprBackToStack')}</span>
        </button>
      </div>
      <div className="mpr-hint">
        {t(lang, 'mprHint')} {measureMode
          ? t(lang, 'mprHintMeasure')
          : t(lang, 'mprHintMeasureOff')}
      </div>
      {tilt?.tilted && (
        <div className="mpr-notice" role="alert">
          <strong>
            Tilted acquisition: {tilt.degrees.toFixed(1)}° from the{' '}
            {tilt.nearestPlane} plane — reformats use world axes.
          </strong>{' '}
          <span className="ltr">
            This series was acquired tilted, so the reformats and
            orientation labels below are world-axes (axial / coronal /
            sagittal), not acquisition-axes. Do not read the plane labels
            as the acquisition&apos;s own axes.
          </span>
        </div>
      )}
      {/* A5-08 — WebGL context lost: explicit message + recovery
          (re-initialise the rendering engine, or reload the viewer).
          The banner clears only when the context really is back. */}
      {contextLost && (
        <div className="mpr-notice" role="alert" data-testid="mpr-context-loss-banner">
          <strong>Graphics context lost — the MPR images may be blank.</strong>{' '}
          <span>
            The graphics processor was reset or the tab lost its WebGL context.
          </span>{' '}
          <button type="button" onClick={reinitialiseMprRendering}>
            Re-initialise rendering
          </button>{' '}
          <button type="button" onClick={() => window.location.reload()}>
            Reload viewer
          </button>
        </div>
      )}
      {loading && (
        <div className="mpr-loading">
          Loading slices and validating geometry…
        </div>
      )}
      <div
        ref={gridRef}
        className="mpr-grid"
        style={{
          gridTemplateColumns: show3d || showObliqueCpr ? '1fr 1fr' : 'repeat(3, 1fr)',
        }}
      >
        {MPR_PLANES.map((plane) => {
          const labels = mprOrientationLabels(plane);
          const proj = projByPlane[plane];
          const voi = voiByPlane[plane];
          const count = volume ? planeCount(volume, plane) : 0;
          const idx = planeIndex[plane];
          return (
            <div className="mpr-pane" key={plane}>
              <div className="mpr-pane-header">
                <strong>{PLANE_TITLE[plane]}</strong>
                <span>{projectionLabel(proj.mode, proj.slabMm)}</span>
                <span className="mpr-plane-index ltr">
                  Plane {idx >= 0 ? idx + 1 : '—'} / {count || '—'}
                </span>
              </div>
              <div
                className="viewport-wrap"
                data-viewport-id={mprViewportId(plane)}
                data-mpr-plane={plane}
              >
                <div
                  ref={(el) => {
                    elementRefs.current[plane] = el;
                  }}
                  className="viewport-element"
                  data-viewport-id={mprViewportId(plane)}
                  data-mpr-plane={plane}
                  aria-label={`${PLANE_TITLE[plane]} MPR viewport`}
                  onClick={(e) => handlePaneMeasureClick(plane, e)}
                />
                {/* Phase 3 (§11): measure-mode overlay for this plane. */}
                {measurePoints.some((p) => p.plane === plane) && (
                  <svg
                    className="measure-overlay"
                    width="100%"
                    height="100%"
                    aria-hidden="true"
                  >
                    {(() => {
                      const pts = measurePoints.filter((p) => p.plane === plane);
                      return (
                        <>
                          {pts.length === 2 && (
                            <line
                              x1={pts[0]!.x}
                              y1={pts[0]!.y}
                              x2={pts[1]!.x}
                              y2={pts[1]!.y}
                              stroke="#22d3ee"
                              strokeWidth={2}
                            />
                          )}
                          {pts.map((p, i) => (
                            <circle
                              key={i}
                              cx={p.x}
                              cy={p.y}
                              r={5}
                              fill="none"
                              stroke="#22d3ee"
                              strokeWidth={2}
                            />
                          ))}
                        </>
                      );
                    })()}
                  </svg>
                )}
                <span className="orientation-marker om-top">{labels.top}</span>
                <span className="orientation-marker om-bottom">{labels.bottom}</span>
                <span className="orientation-marker om-left">{labels.left}</span>
                <span className="orientation-marker om-right">{labels.right}</span>
                <div className="viewport-status ltr">
                  {PLANE_TITLE[plane]} · Plane {idx >= 0 ? idx + 1 : '—'} /{' '}
                  {count || '—'}
                  {'  ·  '}WW {voi.windowWidth} / WL {voi.windowCenter}
                </div>
              </div>
              <MprPlaneControls
                plane={plane}
                planeTitle={PLANE_TITLE[plane]}
                ready={phase === 'ready'}
                count={count}
                index={idx}
                projectionMode={proj.mode}
                slabMm={proj.slabMm}
                voi={voi}
                onPlaneJump={jumpToPlane}
                onProjectionChange={(pl, mode) => {
                  setProjByPlane((prev) => ({
                    ...prev,
                    [pl]: { ...prev[pl], mode },
                  }));
                }}
                onSlabChange={(pl, v) => {
                  setProjByPlane((prev) => ({
                    ...prev,
                    [pl]: { ...prev[pl], slabMm: v },
                  }));
                }}
                onVoiChange={(pl, next) => {
                  setVoiByPlane((prev) => ({ ...prev, [pl]: next }));
                }}
              />
              {projectionCheck?.[plane] && (
                <div className="mpr-check ltr">{projectionCheck[plane]}</div>
              )}
              {/* Phase 3 (§11): MPR-plane distance readout for this plane. */}
              {measureReadout?.plane === plane && (
                <div className="mpr-check ltr" data-testid={`mpr-measure-readout-${plane}`}>
                  {measureReadout.text}
                </div>
              )}
            </div>
          );
        })}
        {show3d && (
          <div className="mpr-pane" key="3d">
            <div className="mpr-pane-header">
              <strong>{t(lang, 'mpr3dVolume')}</strong>
              <span>{t(lang, 'mprPreset')} {preset3d}</span>
              <span className="mpr-plane-index">{t(lang, 'mprDragRotate')}</span>
            </div>
            <div
              className="viewport-wrap"
              data-viewport-id={MPR_3D_VIEWPORT_ID}
              data-mpr-plane="3d"
            >
              <div
                ref={threeDElementRef}
                className="viewport-element"
                data-viewport-id={MPR_3D_VIEWPORT_ID}
                data-mpr-plane="3d"
                aria-label={t(lang, 'mpr3dAria')}
              />
              {threeDError && (
                <div className="viewport-empty">
                  <div className="viewport-error">{threeDError}</div>
                </div>
              )}
            </div>
            <div className="mpr-controls">
              <label>
                3D preset
                <select
                  aria-label="3D volume preset"
                  value={preset3d}
                  onChange={(e) => setPreset3d(e.target.value as Mpr3dPreset)}
                >
                  {MPR_3D_PRESETS.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </label>
              <span className="mpr-hint-inline">
                {t(lang, 'mpr3dSameVolume')}
              </span>
            </div>
          </div>
        )}
        {showObliqueCpr && volume && (
          <ErrorBoundary label="Oblique / CPR">
            <ObliqueCprPane
              key="oblique-cpr"
              volume={volume}
              crosshair={crosshair}
              voi={voiByPlane.axial}
              language={lang}
            />
          </ErrorBoundary>
        )}
      </div>
    </div>
  );
}
