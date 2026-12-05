/**
 * Viewport.tsx — one interactive 2D Cornerstone3D StackViewport (one
 * layout slot). Milestone B: every slot gets its OWN viewportId +
 * tool group, its own VOI/invert/cine/frame state (owned by App, passed
 * in as props), and renders the measurements App stores for its
 * current image. Measurements live in App-level state keyed by
 * imageId, so switching layouts never loses them.
 *
 * Tools: stack scroll (wheel), zoom / pan / window-level (ToolGroup),
 * WW/WL + inversion through viewport VOI properties, rotate / flip
 * through the viewport camera (via per-viewport custom events, so the
 * toolbar only ever acts on the ACTIVE viewport).
 *
 * Measurement tools (all custom click/drag handlers, NOT Cornerstone
 * annotation tools — the math stays in geometry.ts, which is
 * unit-tested):
 * - distance: two clicks.
 * - angle: three clicks, click order vertex, point 1, point 2.
 * - ROI ellipse / rect: drag to draw; stats are computed from the
 *   decoded pixel data of the current slice
 *   (viewport.getImageData().scalarData, Cornerstone 5.24).
 * - point: single click, auto-labelled Point 1, 2, …
 * - text: single click + prompt for the text.
 *
 * MEASUREMENTS API: types and pure functions come from
 * src/lib/measurements.ts (DistanceMeasurement, AngleMeasurement,
 * RoiMeasurement, PointAnnotation, TextAnnotation, angleDegrees,
 * computeRoiStats, roiAreaMm2). Calibrated values are stored as null
 * when the image is uncalibrated — never a fabricated mm value.
 * ROI pixel data comes from the Cornerstone image cache
 * (`cache.getImage(imageId).getPixelData()`) with
 * `viewport.getImageData().scalarData` as fallback. Stats are in
 * rescaled values — i.e. HU for CT — see finishRoi.
 *
 * RESCALE CONTRACT (defect found 2026-12-01, Milestone C headless
 * check; first fix attempt was WRONG — see below): the DICOM rescale
 * transform is applied by the loader itself, BEFORE the app ever sees
 * the pixels. dicom-image-loader `createImage.js` enables `preScale`
 * by default (`preScale?.enabled ?? true`) and passes the
 * modality-LUT scaling parameters to the decode worker, which applies
 * them in place (`decodeImageFrameWorker.js`: `applyModalityLUT(
 * pixelDataArray, scalingParameters)`). So `getPixelData()`,
 * `imageFrame.pixelData` and the viewport's `scalarData` are ALL
 * already rescaled (HU) — the app must NOT apply rescale again.
 * The first (wrong) fix assumed the cache path held stored values and
 * applied rescale to it; the headless ROI check still read −924 for
 * the HU-100 block, proving the cache data was already HU. The
 * `alreadyRescaled` flag is therefore decided from the image's own
 * `preScale.scalingParameters` record (present iff the loader scaled
 * the data); when slope==1 and intercept==0 there is no scaling
 * record and rescale is the identity anyway. Do not reintroduce an
 * unconditional rescale without re-running the headless ROI check (C6).
 */

import { useEffect, useRef, useState } from 'react';
import {
  cache,
  Enums,
  eventTarget,
  type StackViewport,
} from '@cornerstonejs/core';
import {
  Enums as ToolsEnums,
  ToolGroupManager,
  StackScrollTool,
  ZoomTool,
  PanTool,
  WindowLevelTool,
} from '@cornerstonejs/tools';
import {
  RENDERING_ENGINE_ID,
  attachWebglContextLossHandler,
  ensureCornerstoneInitialized,
  getSharedRenderingEngine,
} from '../lib/cornerstone';
import { resolveStackFrameIdentity } from '../lib/stackFrameIdentity';
import {
  beginRequestFromPreStackEvent,
  cacheAddedImage,
  observeRenderedImage,
  resolveRequestFromStackEvent,
  StackImageReadiness,
  type ImageReadiness,
  type StackRequestToken,
} from '../lib/stackImageReadiness';
import {
  getLaunchUserId,
  recordAuditEvent,
  resolveAuditStore,
} from '../lib/audit';
import {
  calibrationStatus,
  distanceMm,
  distancePixels,
  orientationMarkersForDisplay,
  patientToPixel,
  pixelToPatient,
  type ImageGeometry,
  type PixelCoord,
  type Vec3,
} from '../lib/geometry';
import { decodedPixelCountErrorForDicom } from '../lib/dicom';
import {
  angleDegrees,
  bidirectionalDimensions,
  cobbAngleDegrees,
  cobbAnglePixels,
  computePolygonRoiStats,
  computeRoiStats,
  polygonAreaMm2,
  polygonAreaPx,
  polygonPerimeterMm,
  polygonPerimeterPx,
  roiAreaMm2,
  type AngleMeasurement,
  type BidirectionalMeasurement,
  type CobbAngleMeasurement,
  type DistanceMeasurement,
  type PointAnnotation,
  type PolygonRoiMeasurement,
  type RoiMeasurement,
  type RoiValueSemantics,
  type TextAnnotation,
} from '../lib/measurements';
import { isModalityLutApplied } from '../lib/modalityLutDisplay';
import { isColorDicomImage, readColorPixelAt } from '../lib/colorPixel';
import { isPixelPadding, transformMeasuredValue, buildModalityLutInverse, modalityValueIsPadding } from '../lib/lut';
import { getPaddingMask, getStoredPixelArray, isPaddingBitSet } from '../lib/storedPixelRegistry';
import {
  DEFAULT_OVERLAY_CONFIG,
  type OverlayConfig,
} from '../lib/preferences';
import {
  DEFAULT_MOUSE_BINDINGS,
  type MouseBindings,
} from '../lib/shortcuts';
import { voiRange } from '../lib/windowing';
import { t, tf, type UiLanguage } from '../lib/i18n';
import {
  ANNOTATION_COLORS,
  ANNOTATION_DASH,
  ANNOTATION_KIND_TAG,
} from '../lib/annotationTokens';
import Icon from './Icon';
import {
  MISSING_SERIES_UID,
  MISSING_STUDY_UID,
  type ParsedDicom,
} from '../lib/dicom';

declare global {
  interface Window {
    __viaraRuntimeDiagnostics?: {
      attachCornerstoneEventTarget?: (target: typeof eventTarget) => boolean;
    };
  }
}

export type ActiveTool =
  | 'windowlevel'
  | 'zoom'
  | 'pan'
  | 'probe'
  | 'magnify'
  | 'measure'
  | 'angle'
  | 'cobb'
  | 'bidirectional'
  | 'roiEllipse'
  | 'roiRect'
  | 'roiPolygon'
  | 'roiFreehand'
  | 'point'
  | 'text';

export interface Voi {
  windowWidth: number;
  windowCenter: number;
}

/** Frames-per-second choices for cine (B4). */
export const CINE_FPS_OPTIONS = [1, 4, 8, 16, 30] as const;

// ---- measurement types (from lib/measurements.ts) -----------------------
export type {
  AngleMeasurement,
  BidirectionalMeasurement,
  CobbAngleMeasurement,
  DistanceMeasurement,
  PointAnnotation,
  PolygonRoiMeasurement,
  RoiMeasurement,
  TextAnnotation,
} from '../lib/measurements';

export type AnyMeasurement =
  | DistanceMeasurement
  | AngleMeasurement
  | CobbAngleMeasurement
  | BidirectionalMeasurement
  | RoiMeasurement
  | PolygonRoiMeasurement
  | PointAnnotation
  | TextAnnotation;

/**
 * Milestone E — click capture: when App arms a capture mode, a plain
 * click in this viewport reports the clicked image pixel (+ patient
 * point when geometry exists) to App instead of driving a measurement
 * tool. 'brush' paints the active segment; 'landmark-source' /
 * 'landmark-target' pick one side of a registration landmark pair.
 */
export type ViewportCaptureMode =
  | 'brush'
  | 'landmark-source'
  | 'landmark-target'
  | null;

/** One visible segment's mask for THIS slice (axial slice = current frame). */
export interface SegmentOverlaySlice {
  id: string;
  color: string;
  opacity: number;
  /** Row-major mask of this slice, length rows * cols, 1 = in segment. */
  mask: Uint8Array;
  rows: number;
  cols: number;
}

/**
 * App-level stored record: a measurements.ts measurement plus the
 * Cornerstone imageId it belongs to. measurements.ts itself carries no
 * imageId, so App keys/slices by this field (by imageId, per the
 * Milestone B spec) while the measurement payload stays exactly the
 * measurements.ts shape.
 */
export type StoredMeasurement = AnyMeasurement & { imageId: string };

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
  ? Omit<T, K>
  : never;
type NewMeasurement = DistributiveOmit<AnyMeasurement, 'id'> & {
  imageId: string;
};

interface Props {
  viewportId: string;
  toolGroupId: string;
  slotLabel: string;
  images: ParsedDicom[];
  voi: Voi;
  /**
   * P2 (v0.2.0) — stale WW/WL readout fix. ROOT CAUSE (verified
   * 2026-12-02): the stack Viewport never reported drag-driven VOI
   * changes back to App. The WindowLevelTool drag mutates the
   * Cornerstone viewport's voiRange directly and core fires
   * VOI_MODIFIED on the element, but this component only listened to
   * IMAGE_RENDERED / CAMERA_MODIFIED and had no onVoiChange prop at
   * all — App passed onVoiChange only to the Toolbar and to
   * PatientShell/PatientView. So the status pill (which renders the
   * App-owned `voi` prop) kept showing the last preset/typed values
   * after every W/L drag, and the Toolbar WW/WL inputs went stale
   * the same way. This callback reports the live VOI (rounded to
   * whole HU — DICOM WW/WL are integers; the drag itself keeps full
   * precision in the viewport) so App state follows the drag; the
   * pill also keeps a local live copy so it stays correct even
   * before the parent wires this callback in.
   */
  onVoiChange?: (voi: Voi) => void;
  invert: boolean;
  activeTool: ActiveTool;
  cinePlaying: boolean;
  cineFps: number;
  /**
   * Wave 2 design pass — Design 1 borrowing: per-viewport cine
   * transport (play/pause + skip) in the bottom bar. Optional: only
   * the stack grid wires it (App owns per-slot cine state); the
   * patient shell and the comparison prior viewport do not, so no
   * transport buttons render there. When absent the bottom bar is
   * unchanged.
   */
  onCineToggle?: () => void;
  frameIndex: number;
  onFrameChange: (index: number, image: ParsedDicom | null) => void;
  /** Measurements for this viewport's CURRENT image (App filters by imageId). */
  measurements: StoredMeasurement[];
  onAddMeasurement: (m: StoredMeasurement) => void;
  /** C3 — bookmark this viewport's current frame as a key image. */
  onBookmarkKeyImage?: () => void;
  /** C3 — true when this viewport's current frame is already a key image. */
  isKeyImage?: boolean;
  active: boolean;
  onActivate: () => void;
  ready: boolean;
  onDropSeries: (studyUID: string, seriesUID: string) => void;
  /** Milestone E: armed click-capture mode (null = measurement tools). */
  captureMode?: ViewportCaptureMode;
  /** Milestone E: fired on a plain click while a capture mode is armed. */
  onCaptureClick?: (pixel: PixelCoord, patient: Vec3 | null) => void;
  /** Milestone E: visible segments' masks for the current slice. */
  segmentOverlays?: SegmentOverlaySlice[];
  /**
   * A4-04 — patient (read-only) viewport: measurement is refused in
   * patient mode, so the default readout hint must never prompt the
   * patient to "select a measurement tool". When true the hint is a
   * view-only one (slice / brightness) instead.
   */
  readOnlyHint?: boolean;
  /** Configurable overlay flags (preferences.overlays). */
  /** P2 (v0.2.0) — UI language for the viewport chrome (empty state,
      hints, readouts). Optional so existing callers still compile;
      App threads preferences.language through StackGrid (P3 wiring
      request) — until then the English default preserves the legacy
      strings exactly. */
  language?: UiLanguage;
  overlays?: OverlayConfig;
  /**
   * Phase 4 (§12) — mouse button / wheel assignments from preferences.
   * The ToolGroup merges bindings additively, so the effect below
   * resets stale bindings before re-applying; the defaults match the
   * pre-Phase-4 hardcoded bindings (wheel = stack scroll, right =
   * pan, middle = zoom).
   */
  mouseBindings?: MouseBindings;
  /** Fullscreen state for this viewport slot. */
  fullscreen?: boolean;
  /** Toggle fullscreen maximization for this viewport. */
  onToggleFullscreen?: () => void;
}

const PRIMARY_TOOLS = [
  WindowLevelTool.toolName,
  ZoomTool.toolName,
  PanTool.toolName,
] as const;

const CLICK_TOOLS: ActiveTool[] = [
  'probe',
  'measure',
  'angle',
  'cobb',
  'bidirectional',
  'roiPolygon',
  'point',
  'text',
];
const ROI_TOOLS: ActiveTool[] = ['roiEllipse', 'roiRect'];

/**
 * AUD-10 (remediation 2026-12-01) + A2-01 (Wave 1): core 5.24.0
 * The loader's length check is tautological, so validate against the DICOM
 * header's SamplesPerPixel once a decoded image is available.
 */
function imagePixelError(
  images: ParsedDicom[],
  actualImageId: string,
): string | null {
  try {
    const resolved = resolveStackFrameIdentity(images, actualImageId, -1);
    if (!resolved.image) {
      return null;
    }
    const parsed = resolved.image as ParsedDicom;
    const img = cache.getImage(parsed.imageId);
    if (!img || !cache.isLoaded(parsed.imageId)) return null;
    const px = img.getPixelData();
    return decodedPixelCountErrorForDicom(
      img.rows,
      img.columns,
      parsed.samplesPerPixel,
      parsed.photometricInterpretation,
      img.numberOfComponents,
      px ? px.length : undefined,
    );
  } catch {
    return 'the image failed to load (the image cache could not be read)';
  }
}

export default function Viewport({
  viewportId,
  toolGroupId,
  slotLabel,
  images,
  voi,
  onVoiChange,
  invert,
  activeTool,
  cinePlaying,
  cineFps,
  onCineToggle,
  frameIndex,
  onFrameChange,
  measurements,
  onAddMeasurement,
  onBookmarkKeyImage,
  isKeyImage,
  active,
  onActivate,
  ready,
  onDropSeries,
  captureMode,
  onCaptureClick,
  segmentOverlays,
  readOnlyHint = false,
  overlays = DEFAULT_OVERLAY_CONFIG,
  mouseBindings = DEFAULT_MOUSE_BINDINGS,
  fullscreen = false,
  onToggleFullscreen,
  language = 'en',
}: Props) {
  const lang: UiLanguage = language;
  const elementRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<StackViewport | null>(null);
  const columnRef = useRef<HTMLDivElement | null>(null);
  const [initError, setInitErrorState] = useState<string | null>(null);
  // A2-01: the onRendered handler (registered once at mount) needs
  // to know whether the current init error is a decode error, so it
  // can clear it when the user navigates to a slice that decodes
  // cleanly. State is stale inside that closure; the ref is not.
  const initErrorRef = useRef<string | null>(null);
  const setInitError = (error: string | null) => {
    initErrorRef.current = error;
    setInitErrorState(error);
  };
  const readinessRef = useRef(new StackImageReadiness());
  const [renderTick, setRenderTick] = useState(0);
  /**
   * Phase 4 (§12) — the tool group is created asynchronously inside
   * the setup effect's `.then()`; this sequence flips once it exists
   * so the mouse-bindings effect below re-runs at the right moment
   * instead of no-op-ing at mount.
   */
  const [toolGroupSeq, setToolGroupSeq] = useState(0);
  const [dropHighlight, setDropHighlight] = useState(false);
  /**
   * A5-08 — true while the WebGL context is lost: the viewport may
   * be blank, and the banner below offers recovery. Set by the
   * context-loss handler registered on the viewport element; cleared
   * on `webglcontextrestored` or by a successful re-initialisation.
   */
  const [contextLost, setContextLost] = useState(false);
  const contextLossDetachRef = useRef<(() => void) | null>(null);
  /**
   * A5-07 — visible feedback for an out-of-range frame number: the
   * input clamps to the valid range AND names it (the old code
   * clamped silently). Cleared by the next valid navigation or when
   * the stack changes.
   */
  const [frameRangeNotice, setFrameRangeNotice] = useState<string | null>(null);
  // Pending clicks for multi-click tools (distance, angle, cobb, bidirectional, polygon).
  const [pendingPoints, setPendingPoints] = useState<PixelCoord[]>([]);
  // Live freehand drag contour points.
  const [pendingFreehand, setPendingFreehand] = useState<PixelCoord[]>([]);
  // Live pixel probe readout at cursor.
  const [probeReadout, setProbeReadout] = useState<{
    row: number;
    col: number;
    value: number;
    unit: string;
    rgb?: [number, number, number];
    patient: Vec3 | null;
    canvasX: number;
    canvasY: number;
  } | null>(null);
  // Live magnifying lens cursor coordinates relative to viewport-element.
  const [magnifyPos, setMagnifyPos] = useState<{ x: number; y: number } | null>(null);
  const magnifyCanvasRef = useRef<HTMLCanvasElement | null>(null);
  // Live ROI drag preview (pixel bounds), cleared on pointer-up.
  const [pendingRect, setPendingRect] = useState<{
    row0: number;
    col0: number;
    row1: number;
    col1: number;
  } | null>(null);
  // Transient notice when an ROI could not be saved (no pixel data /
  // empty region) — shown in the readout instead of fake stats.
  const [roiNotice, setRoiNotice] = useState<string | null>(null);
  const pointerDownRef = useRef<{
    x: number;
    y: number;
    pixel: PixelCoord | null;
  } | null>(null);
  const handlersRef = useRef<{
    onRendered: (ev: Event) => void;
    onPreStackNewImage?: (ev: Event) => void;
    onStackNewImage?: (ev: Event) => void;
    onCameraModified: () => void;
    onVoiModified: (ev: Event) => void;
    onImageLoadError?: (ev: Event) => void;
    onImageCacheAdded?: (ev: Event) => void;
  } | null>(null);
  const currentIndexRef = useRef(0);
  const imagesRef = useRef(images);
  imagesRef.current = images;
  const frameIndexRef = useRef(frameIndex);
  frameIndexRef.current = frameIndex;
  const cineFpsRef = useRef(cineFps);
  cineFpsRef.current = cineFps;
  const onFrameChangeRef = useRef(onFrameChange);
  onFrameChangeRef.current = onFrameChange;
  // P2 (v0.2.0) — stale WW/WL readout: the VOI_MODIFIED handler is
  // registered once at mount, so it reads the live prop/callback
  // through refs (same pattern as onFrameChangeRef above).
  const voiRef = useRef(voi);
  voiRef.current = voi;
  const onVoiChangeRef = useRef(onVoiChange);
  onVoiChangeRef.current = onVoiChange;
  /**
   * P2 (v0.2.0) — live VOI as last reported by the Cornerstone
   * viewport itself (drag-driven). Null = the App-owned `voi` prop
   * is current. Cleared whenever the prop changes (App accepted the
   * change or applied a preset), so the prop stays the source of
   * truth and this is only a bridge until the parent wires
   * onVoiChange — the pill never shows a stale value either way.
   */
  const [liveVoi, setLiveVoi] = useState<Voi | null>(null);
  useEffect(() => {
    setLiveVoi(null);
  }, [voi.windowWidth, voi.windowCenter]);
  const nextMeasurementId = useRef(1);

  const imageIds = images.map((i) => i.imageId);
  const imageIdsKey = JSON.stringify(images.map((image) => [
    image.imageId,
    image.patientID,
    image.issuerOfPatientID,
    image.studyInstanceUID,
    image.seriesInstanceUID,
  ]));

  const evaluateCurrentImage = (
    token: StackRequestToken,
    actualImageId: string | null | undefined,
    requestFailure?: { imageId: string; reason: string },
  ): ImageReadiness => {
    let image: ReturnType<typeof cache.getImage> = undefined;
    let cacheLoaded = false;
    let pixelError: string | null = null;
    try {
      if (actualImageId) {
        image = cache.getImage(actualImageId);
        cacheLoaded = cache.isLoaded(actualImageId);
        if (image && cacheLoaded) {
          pixelError = imagePixelError(imagesRef.current, actualImageId);
          readinessRef.current.markPixelValidated(
            token,
            pixelError === null,
            pixelError,
          );
        }
      }
    } catch {
      pixelError = 'the image cache could not be read';
    }
    const result = readinessRef.current.evaluate(token, actualImageId, {
      cacheImage: image ?? null,
      cachePresent: Boolean(image),
      cacheLoaded,
      pixelError,
      requestFailure,
    });
    const status = readinessRef.current.getStatus();
    const element = elementRef.current;
    if (element) {
      element.dataset.readinessState = result.state;
      element.dataset.readinessStackGeneration = String(token.stackGeneration);
      element.dataset.readinessRequestGeneration = String(token.requestGeneration);
      element.dataset.readinessExpectedImageId = status.expectedImageId ?? '';
      element.dataset.readinessActualImageId = actualImageId ?? '';
      element.dataset.readinessImageIdentityMatch =
        result.state === 'READY_VALID' ? 'true' : 'false';
      element.dataset.readinessPixelValidated =
        status.pixelValidated && result.state === 'READY_VALID' ? 'true' : 'false';
    }
    return result;
  };

  const applyReadiness = (
    result: ImageReadiness,
    failurePrefix: string,
  ) => {
    if (result.state === 'FAILED') {
      setInitError(`${failurePrefix} — ${result.reason}`);
    } else if (
      result.state === 'READY_VALID' &&
      initErrorRef.current &&
      /decode|pixel data|image cache/i.test(initErrorRef.current)
    ) {
      setInitError(null);
    }
  };
  const clampedIndex = Math.min(
    Math.max(0, frameIndex),
    Math.max(0, images.length - 1),
  );
  const currentImage = images[clampedIndex] ?? null;
  // B-08/B-09/B-10 — the active display transform, mirrored from the
  // Cornerstone viewport after every rotate/flip (see the event
  // handlers below). Orientation markers are recomputed from IOP
  // composed with this transform, so a flipped/rotated view never
  // keeps the unflipped laterality labels.
  const [presentation, setPresentation] = useState({
    rotation: 0,
    flipHorizontal: false,
    flipVertical: false,
  });
  const markers = currentImage
    ? orientationMarkersForDisplay(currentImage.imageOrientationPatient, {
        rotationDegrees: presentation.rotation,
        flipHorizontal: presentation.flipHorizontal,
        flipVertical: presentation.flipVertical,
      })
    : null;
  const calib = currentImage
    ? calibrationStatus(currentImage.geometry)
    : { calibrated: false as const, reasons: ['no image loaded'] };

  // A5-07: an out-of-range frame notice belongs to the current stack
  // — a new stack clears it.
  useEffect(() => {
    setFrameRangeNotice(null);
  }, [imageIdsKey]);

  // ---- engine + viewport lifecycle (shared engine, per-slot viewport) ---
  useEffect(() => {
    if (!ready) return;
    const element = elementRef.current;
    if (!element) return;
    let destroyed = false;

    ensureCornerstoneInitialized()
      .then(() => {
        if (destroyed) return;
        const engine = getSharedRenderingEngine();
        try {
          engine.enableElement({
            viewportId,
            type: Enums.ViewportType.STACK,
            element,
            defaultOptions: { background: [0, 0, 0] as [number, number, number] },
          });
        } catch (err) {
          setInitError(
            `Could not enable the viewport (WebGL unavailable?): ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
          return;
        }
        const viewport = engine.getViewport(viewportId) as StackViewport;
        viewportRef.current = viewport;

        // A5-08 — WebGL context-loss handling: a lost graphics
        // context shows an explicit banner with recovery (below)
        // instead of a silently black viewport. Registered on the
        // viewport element (capture, so it fires even though the
        // event does not bubble). The detach is kept in a ref so
        // the effect cleanup below can remove it.
        contextLossDetachRef.current = attachWebglContextLossHandler(element, {
          onLost: () => {
            setContextLost(true);
            void recordAuditEvent(
              resolveAuditStore().adapter,
              'error',
              '',
              `WebGL context lost in ${viewportId} — the viewport may be blank until the graphics context is restored.`,
              getLaunchUserId(),
            );
          },
          onRestored: () => {
            setContextLost(false);
            try {
              getSharedRenderingEngine().render();
              viewport.render();
            } catch {
              /* re-render is best-effort; the banner stays if it fails */
            }
            void recordAuditEvent(
              resolveAuditStore().adapter,
              'error',
              '',
              `WebGL context restored in ${viewportId} — the viewport was re-rendered.`,
              getLaunchUserId(),
            );
          },
        });

        let toolGroup = ToolGroupManager.getToolGroup(toolGroupId);
        if (!toolGroup) {
          toolGroup = ToolGroupManager.createToolGroup(toolGroupId);
          if (toolGroup) {
            toolGroup.addTool(StackScrollTool.toolName);
            toolGroup.addTool(ZoomTool.toolName);
            toolGroup.addTool(PanTool.toolName);
            toolGroup.addTool(WindowLevelTool.toolName);
            toolGroup.setToolActive(StackScrollTool.toolName, {
              bindings: [{ mouseButton: ToolsEnums.MouseBindings.Wheel }],
            });
            toolGroup.setToolActive(WindowLevelTool.toolName, {
              bindings: [{ mouseButton: ToolsEnums.MouseBindings.Primary }],
            });
            toolGroup.setToolActive(PanTool.toolName, {
              bindings: [{ mouseButton: ToolsEnums.MouseBindings.Secondary }],
            });
            toolGroup.setToolActive(ZoomTool.toolName, {
              bindings: [{ mouseButton: ToolsEnums.MouseBindings.Auxiliary }],
            });
          }
        }
        if (!toolGroup) {
          setInitError('Could not create the Cornerstone tool group.');
          return;
        }
        toolGroup.addViewport(viewportId, RENDERING_ENGINE_ID);
        // Phase 4 (§12): the group now exists — wake the
        // mouse-bindings effect so the user's preferences (not the
        // setup effect's hardcoded defaults) are what is bound.
        setToolGroupSeq((s) => s + 1);

        const onRendered = (ev: Event) => {
          const vp = viewportRef.current;
          if (!vp) return;
          const actualImageId = vp.getCurrentImageId();
          const resolvedFrame = resolveStackFrameIdentity(
            imagesRef.current,
            actualImageId,
            -1,
          );
          if (resolvedFrame.index < 0) {
            return;
          }
          currentIndexRef.current = resolvedFrame.index;
          setRenderTick((t) => t + 1);
          if (resolvedFrame.index !== frameIndexRef.current) {
            onFrameChangeRef.current(
              resolvedFrame.index,
              resolvedFrame.image as ParsedDicom,
            );
          }
          const token = observeRenderedImage(
            readinessRef.current,
            (ev as CustomEvent).detail,
            {
              viewportId,
              imageId: actualImageId,
              imageIndex: vp.getCurrentImageIdIndex(),
              image: vp.getCornerstoneImage(),
            },
          );
          if (token) {
            applyReadiness(
              evaluateCurrentImage(token, actualImageId),
              'Could not load this image: it failed to decode',
            );
          } else {
            const currentToken = readinessRef.current.currentToken();
            if (currentToken) {
              applyReadiness(
                evaluateCurrentImage(currentToken, actualImageId),
                'Could not load this image: it failed to decode',
              );
            }
          }
        };
        const onPreStackNewImage = (ev: Event) => {
          const token = beginRequestFromPreStackEvent(
            readinessRef.current,
            (ev as CustomEvent).detail,
            viewportId,
            viewport.getImageIds(),
          );
          if (token) {
            evaluateCurrentImage(token, viewport.getCurrentImageId());
          }
        };
        const onStackNewImage = (ev: Event) => {
          const actualImageId = viewport.getCurrentImageId();
          const token = resolveRequestFromStackEvent(
            readinessRef.current,
            (ev as CustomEvent).detail,
            {
              viewportId,
              imageId: actualImageId,
              imageIndex: viewport.getCurrentImageIdIndex(),
              image: viewport.getCornerstoneImage(),
            },
          );
          if (!token) return;
          applyReadiness(
            evaluateCurrentImage(token, actualImageId),
            'Could not load this image: it failed to decode',
          );
        };
        const onCameraModified = () => {
          setRenderTick((t) => t + 1);
        };
        // P2 (v0.2.0) — stale WW/WL readout fix: a W/L drag changes
        // the viewport's voiRange inside Cornerstone and core fires
        // VOI_MODIFIED with detail.range {lower, upper} (the inverse
        // of lib/windowing voiRange: WW = upper-lower,
        // WL = (upper+lower)/2). Report it so App state — and the
        // status pill, Toolbar inputs and PNG-export audit — follow
        // the drag instead of the last preset. Echo guard: an
        // App-driven setProperties fires this event too; when the
        // values already match the prop there is nothing to report
        // (and reporting them would loop App setState → setProperties
        // → event) — but the prop IS current then, so any earlier
        // live value is dropped: at load the viewport first fires
        // this event for its own default VOI, which can sit 1 HU off
        // the preset (WW 399 vs 400), and leaving it on the pill
        // would show a value the engine no longer holds.
        // Rounds to whole HU (see the onVoiChange prop).
        const onVoiModified = (ev: Event) => {
          const detail = (ev as CustomEvent).detail as
            | { range?: { lower?: number; upper?: number } }
            | undefined;
          const lower = detail?.range?.lower;
          const upper = detail?.range?.upper;
          if (!Number.isFinite(lower) || !Number.isFinite(upper)) return;
          const windowWidth = Math.round((upper as number) - (lower as number));
          const windowCenter = Math.round(((upper as number) + (lower as number)) / 2);
          if (!(windowWidth > 0)) return;
          const current = voiRef.current;
          // P3 (v0.2.0) — VOI-LUT default guard: for an image with a
          // valid VOI LUT, Cornerstone's OWN initial VOI range is the
          // LUT's native range [firstMapped, firstMapped+entries-1]
          // (`_getInitialVOIRange`), NOT the image's WindowWidth /
          // Center that App seeds the slot with — and the viewport
          // reports that default via VOI_MODIFIED at load. Adopting
          // it would silently replace the user's window with the LUT
          // range (measured: VOI-max fixture flipped from the
          // P1-verified 183.6 gray to 127.5 gray once StackGrid
          // wiring let the report reach App) and change the display
          // itself, since App's voi is the sampler domain for the
          // LUT. A report that exactly equals the LUT's native range
          // is therefore the viewport default, not user intent: drop
          // it (and any earlier live value). A real W/L drag reports
          // continuously, so at most one drag step landing exactly
          // on the LUT range is ever dropped; the next drag or
          // preset resyncs. Non-LUT images are unaffected (no LUT
          // range exists to match).
          const lutImg = imagesRef.current[frameIndexRef.current] ?? null;
          const voiLut = lutImg?.voiLut;
          if (voiLut?.valid && voiLut.entries > 1) {
            const lutWidth = voiLut.entries - 1;
            const lutCenter = Math.round(
              voiLut.firstMapped + (voiLut.entries - 1) / 2,
            );
            if (windowWidth === lutWidth && windowCenter === lutCenter) {
              setLiveVoi(null);
              return;
            }
          }
          // Echo/noise guard: an App-driven setProperties fires this
          // event too, and at load the viewport first fires it for
          // its own default VOI, which can sit 1 HU off the preset
          // (WW 399 vs 400 — the DICOMweb patient launch showed the
          // 399 baked into App state). Anything within 2 HU of the
          // prop is float/default noise, not user intent: drop any
          // earlier live value and do not report it (a real W/L drag
          // moves WW/WL by tens of HU per pixel, so no drag is lost).
          if (
            Math.abs(windowWidth - current.windowWidth) < 2 &&
            Math.abs(windowCenter - current.windowCenter) < 2
          ) {
            setLiveVoi(null);
            return;
          }
          setLiveVoi({ windowWidth, windowCenter });
          onVoiChangeRef.current?.({ windowWidth, windowCenter });
        };
        element.addEventListener(Enums.Events.IMAGE_RENDERED, onRendered);
        element.addEventListener(
          Enums.Events.PRE_STACK_NEW_IMAGE,
          onPreStackNewImage,
        );
        element.addEventListener(Enums.Events.STACK_NEW_IMAGE, onStackNewImage);
        element.addEventListener(Enums.Events.CAMERA_MODIFIED, onCameraModified);
        element.addEventListener(Enums.Events.VOI_MODIFIED, onVoiModified);
        // Ignore failures unless they belong to the exact active request.
        const onImageLoadError = (ev: Event) => {
          const detail = (ev as CustomEvent).detail as unknown;
          const failures: Array<{ imageId: string; reason: string }> = [];
          if (Array.isArray(detail)) {
            for (const item of detail as Array<{ status?: string; reason?: { imageId?: string } }>) {
              if (item?.status === 'rejected' && item.reason?.imageId) {
                failures.push({
                  imageId: item.reason.imageId,
                  reason: 'unsupported transfer syntax or corrupt data',
                });
              }
            }
          } else if (
            detail &&
            typeof detail === 'object' &&
            typeof (detail as { imageId?: unknown }).imageId === 'string'
          ) {
            failures.push({
              imageId: (detail as { imageId: string }).imageId,
              reason: 'unsupported transfer syntax or corrupt data',
            });
          }
          const token = readinessRef.current.currentToken();
          const actualImageId = viewport.getCurrentImageId();
          const failure = failures.find(
            (item) => item.imageId === token?.imageId,
          );
          if (
            token &&
            failure &&
            !readinessRef.current.isRequestResolved(token)
          ) {
            readinessRef.current.markFailed(token, failure.imageId, failure.reason);
            applyReadiness(
              evaluateCurrentImage(token, actualImageId, failure),
              'Could not load this image: it failed to decode',
            );
          }
        };
        const onImageCacheAdded = (ev: Event) => {
          const cachedImage = cacheAddedImage((ev as CustomEvent).detail);
          const token = readinessRef.current.currentToken();
          const actualImageId = viewport.getCurrentImageId();
          if (
            !token ||
            !cachedImage ||
            cachedImage.imageId !== token.imageId
          ) return;
          readinessRef.current.markCacheInserted(
            token,
            cachedImage.imageId,
            cachedImage.image,
          );
          applyReadiness(
            evaluateCurrentImage(token, actualImageId),
            'Could not load this image: it failed to decode',
          );
        };
        window.__viaraRuntimeDiagnostics?.attachCornerstoneEventTarget?.(eventTarget);
        eventTarget.addEventListener(
          Enums.Events.IMAGE_LOAD_ERROR,
          onImageLoadError as EventListener,
        );
        eventTarget.addEventListener(
          Enums.Events.IMAGE_CACHE_IMAGE_ADDED,
          onImageCacheAdded as EventListener,
        );
        handlersRef.current = {
          onRendered,
          onPreStackNewImage,
          onStackNewImage,
          onCameraModified,
          onVoiModified,
          onImageLoadError,
          onImageCacheAdded,
        };
        // Load whatever stack App already assigned (covers late mount).
        const ids = imagesRef.current.map((i) => i.imageId);
        if (ids.length > 0) {
          const start = Math.min(
            Math.max(0, frameIndexRef.current),
            ids.length - 1,
          );
          const token = readinessRef.current.beginStack(ids, start, imageIdsKey);
          if (!token) return;
          void viewport
            .setStack(ids, start)
            .then((resolvedImageId) => {
              const actualImageId = viewport.getCurrentImageId();
              if (
                destroyed ||
                !readinessRef.current.isCurrent(token) ||
                resolvedImageId !== token.imageId ||
                actualImageId !== token.imageId
              ) return;
              readinessRef.current.markRequestResolved(
                token,
                resolvedImageId,
                viewport.getCornerstoneImage(),
              );
              applyReadiness(
                evaluateCurrentImage(token, actualImageId),
                'Could not load stack: the first image failed to decode',
              );
              viewport.setProperties({
                voiRange: voiRange(voi.windowWidth, voi.windowCenter),
                invert,
              });
              viewport.render();
            })
            .catch((err: unknown) => {
              const actualImageId = viewport.getCurrentImageId();
              if (destroyed || !readinessRef.current.isCurrent(token)) return;
              const reason = err instanceof Error ? err.message : String(err);
              readinessRef.current.markFailed(token, token.imageId, reason);
              applyReadiness(
                evaluateCurrentImage(
                  token,
                  actualImageId,
                  {
                    imageId: token.imageId,
                    reason,
                  },
                ),
                'Could not load stack',
              );
            });
        }
      })
      .catch((err: unknown) => {
        setInitError(
          `Cornerstone initialisation failed: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      });

    return () => {
      destroyed = true;
      contextLossDetachRef.current?.();
      contextLossDetachRef.current = null;
      const el = elementRef.current;
      const h = handlersRef.current;
      if (el && h) {
        el.removeEventListener(Enums.Events.IMAGE_RENDERED, h.onRendered);
        if (h.onPreStackNewImage) {
          el.removeEventListener(
            Enums.Events.PRE_STACK_NEW_IMAGE,
            h.onPreStackNewImage,
          );
        }
        if (h.onStackNewImage) {
          el.removeEventListener(Enums.Events.STACK_NEW_IMAGE, h.onStackNewImage);
        }
        el.removeEventListener(Enums.Events.CAMERA_MODIFIED, h.onCameraModified);
        el.removeEventListener(Enums.Events.VOI_MODIFIED, h.onVoiModified);
      }
      if (h?.onImageLoadError) {
        eventTarget.removeEventListener(
          Enums.Events.IMAGE_LOAD_ERROR,
          h.onImageLoadError as EventListener,
        );
      }
      if (h?.onImageCacheAdded) {
        eventTarget.removeEventListener(
          Enums.Events.IMAGE_CACHE_IMAGE_ADDED,
          h.onImageCacheAdded as EventListener,
        );
      }
      try {
        ToolGroupManager.getToolGroup(toolGroupId)?.removeViewports(
          RENDERING_ENGINE_ID,
          viewportId,
        );
      } catch {
        /* already removed */
      }
      try {
        getSharedRenderingEngine().disableElement(viewportId);
      } catch {
        /* engine already gone / element not enabled */
      }
      try {
        ToolGroupManager.destroyToolGroup(toolGroupId);
      } catch {
        /* already destroyed */
      }
      viewportRef.current = null;
    };
    // Intentionally run once per mount (viewportId/toolGroupId are stable
    // per slot). Stack (re)loading is handled by the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, viewportId, toolGroupId]);

  // ---- re-fit & backing-store DPR sync on resize (Milestone E + v0.2.1 4K DPR) --
  // Keeps every enabled Cornerstone canvas's backing store (`canvas.width` /
  // `canvas.height`) locked to `Math.round(rect.width * devicePixelRatio)` ×
  // `Math.round(rect.height * devicePixelRatio)` even when Cornerstone's
  // `ContextPoolRenderingEngine._resizeVTKViewports` skips an update during
  // `_animationFrameSet` or when DPR changes between monitors, and refits the
  // camera preserving flip/rotation so click mapping stays aligned.
  useEffect(() => {
    const element = elementRef.current;
    if (!element) return;
    let timer: number | undefined;
    let rafId: number | undefined;

    const syncBackingStore = (refitLoaded: boolean) => {
      const viewport = viewportRef.current;
      if (!viewport || !elementRef.current) return;
      const el = elementRef.current;
      const rect = el.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const targetW = Math.round(rect.width * dpr);
      const targetH = Math.round(rect.height * dpr);
      const canvas = el.querySelector('canvas');
      const mismatch =
        targetW > 0 &&
        targetH > 0 &&
        (!canvas || Math.abs(canvas.width - targetW) > 1 || Math.abs(canvas.height - targetH) > 1);

      if (refitLoaded || mismatch) {
        try {
          getSharedRenderingEngine().resize(true, true);
        } catch {
          /* engine gone — nothing to resize */
        }
      }

      if (viewport.getImageIds().length === 0) {
        if (canvas && targetW > 0 && targetH > 0 && (Math.abs(canvas.width - targetW) > 1 || Math.abs(canvas.height - targetH) > 1)) {
          canvas.width = targetW;
          canvas.height = targetH;
        }
        return;
      }

      try {
        const camera = viewport.getCamera();
        const rotation = viewport.getRotation?.() ?? 0;
        viewport.resetCameraForResize();
        viewport.setViewPresentation({
          rotation,
          flipHorizontal: !!camera.flipHorizontal,
          flipVertical: !!camera.flipVertical,
        });
        viewport.render();
      } catch {
        /* viewport gone mid-resize — a no-op */
      }

      // Post-frame pass: if ContextPoolRenderingEngine had `_animationFrameSet`
      // set during the first resize() call, verify after rAF that backing
      // store converged to `targetW × targetH`.
      if (typeof requestAnimationFrame !== 'undefined') {
        window.cancelAnimationFrame(rafId ?? 0);
        rafId = window.requestAnimationFrame(() => {
          const curEl = elementRef.current;
          const curVp = viewportRef.current;
          if (!curEl || !curVp) return;
          const c = curEl.querySelector('canvas');
          const r2 = curEl.getBoundingClientRect();
          const d2 = window.devicePixelRatio || 1;
          const w2 = Math.round(r2.width * d2);
          const h2 = Math.round(r2.height * d2);
          if (c && w2 > 0 && h2 > 0 && (Math.abs(c.width - w2) > 1 || Math.abs(c.height - h2) > 1)) {
            try {
              getSharedRenderingEngine().resize(true, true);
              curVp.resetCameraForResize();
              curVp.render();
            } catch {
              /* no-op */
            }
          }
        });
      }
    };

    const scheduleSync = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => syncBackingStore(true), 150);
    };

    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(scheduleSync) : null;
    observer?.observe(element);

    let dprMql: MediaQueryList | null = null;
    const attachDprListener = () => {
      if (typeof window.matchMedia !== 'function') return;
      dprMql?.removeEventListener('change', onDprChange);
      dprMql = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
      dprMql.addEventListener('change', onDprChange);
    };
    const onDprChange = () => {
      attachDprListener();
      syncBackingStore(true);
    };
    attachDprListener();

    return () => {
      observer?.disconnect();
      dprMql?.removeEventListener('change', onDprChange);
      window.clearTimeout(timer);
      if (rafId !== undefined && typeof cancelAnimationFrame !== 'undefined') {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [ready, viewportId]);

  // ---- load stack when the assigned series changes -----------------------
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    if (imageIds.length === 0) {
      readinessRef.current.beginStack([], 0, imageIdsKey);
      const element = elementRef.current;
      if (element) {
        delete element.dataset.readinessState;
        delete element.dataset.readinessStackGeneration;
        delete element.dataset.readinessRequestGeneration;
        delete element.dataset.readinessExpectedImageId;
        delete element.dataset.readinessActualImageId;
        delete element.dataset.readinessImageIdentityMatch;
        delete element.dataset.readinessPixelValidated;
      }
      try {
        viewport.removeAllActors();
        viewport.render();
      } catch {
        /* empty stack reset is best-effort */
      }
      return;
    }
    let cancelled = false;
    const start = Math.min(Math.max(0, frameIndexRef.current), imageIds.length - 1);
    const token = readinessRef.current.beginStack(imageIds, start, imageIdsKey);
    if (!token) return;
    viewport
      .setStack(imageIds, start)
      .then((resolvedImageId) => {
        const actualImageId = viewport.getCurrentImageId();
        if (
          cancelled ||
          !readinessRef.current.isCurrent(token) ||
          resolvedImageId !== token.imageId ||
          actualImageId !== token.imageId
        ) return;
        readinessRef.current.markRequestResolved(
          token,
          resolvedImageId,
          viewport.getCornerstoneImage(),
        );
        applyReadiness(
          evaluateCurrentImage(token, actualImageId),
          'Could not load stack: the first image failed to decode',
        );
        viewport.setProperties({
          voiRange: voiRange(voi.windowWidth, voi.windowCenter),
          invert,
        });
        viewport.render();
        const resolvedStart = resolveStackFrameIdentity(
          imagesRef.current,
          actualImageId,
          -1,
        );
        currentIndexRef.current = resolvedStart.index;
        if (resolvedStart.index >= 0 && resolvedStart.index !== frameIndexRef.current) {
          onFrameChangeRef.current(
            resolvedStart.index,
            resolvedStart.image as ParsedDicom,
          );
        }
      })
      .catch((err: unknown) => {
        const actualImageId = viewport.getCurrentImageId();
        if (cancelled || !readinessRef.current.isCurrent(token)) return;
        const reason = err instanceof Error ? err.message : String(err);
        readinessRef.current.markFailed(token, token.imageId, reason);
        applyReadiness(
          evaluateCurrentImage(
            token,
            actualImageId,
            {
              imageId: token.imageId,
              reason,
            },
          ),
          'Could not load stack',
        );
      });
    return () => {
      cancelled = true;
      readinessRef.current.markCancelled(token);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageIdsKey]);

  // ---- controlled frame index (slider / numeric input / cine) -------------
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || imageIds.length === 0) return;
    const target = Math.min(Math.max(0, frameIndex), imageIds.length - 1);
    if (viewport.getCurrentImageIdIndex() !== target) {
      let cancelled = false;
      const expectedImageId = imageIds[target];
      const token = readinessRef.current.beginRequest(expectedImageId);
      if (!token) return;
      void viewport
        .setImageIdIndex(target)
        .then((resolvedImageId) => {
          const actualImageId = viewport.getCurrentImageId();
          if (
            cancelled ||
            !readinessRef.current.isCurrent(token) ||
            resolvedImageId !== token.imageId ||
            actualImageId !== token.imageId
          ) return;
          readinessRef.current.markRequestResolved(
            token,
            resolvedImageId,
            viewport.getCornerstoneImage(),
          );
          applyReadiness(
            evaluateCurrentImage(token, actualImageId),
            'Could not load this image: it failed to decode',
          );
        })
        .catch((err: unknown) => {
          const actualImageId = viewport.getCurrentImageId();
          if (cancelled || !readinessRef.current.isCurrent(token)) return;
          const reason = err instanceof Error ? err.message : String(err);
          readinessRef.current.markFailed(token, token.imageId, reason);
          applyReadiness(
            evaluateCurrentImage(
              token,
              actualImageId,
              {
                imageId: token.imageId,
                reason,
              },
            ),
            'Could not load this image',
          );
        });
      return () => {
        cancelled = true;
      };
    }
  }, [frameIndex, imageIds.length]);

  // ---- VOI / inversion (per viewport) --------------------------------------
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || imageIds.length === 0) return;
    viewport.setProperties({
      voiRange: voiRange(voi.windowWidth, voi.windowCenter),
      invert,
    });
    viewport.render();
  }, [voi.windowWidth, voi.windowCenter, invert, imageIds.length]);

  // ---- primary tool switching (per viewport tool group) --------------------
  useEffect(() => {
    setPendingPoints([]);
    setPendingRect(null);
    setPendingFreehand([]);
    if (activeTool !== 'probe') setProbeReadout(null);
    if (activeTool !== 'magnify') setMagnifyPos(null);

    const toolGroup = ToolGroupManager.getToolGroup(toolGroupId);
    if (!toolGroup) return;
    for (const name of PRIMARY_TOOLS) {
      toolGroup.setToolPassive(name);
    }
    if (
      activeTool === 'probe' ||
      activeTool === 'magnify' ||
      activeTool === 'measure' ||
      activeTool === 'angle' ||
      activeTool === 'cobb' ||
      activeTool === 'bidirectional' ||
      activeTool === 'roiEllipse' ||
      activeTool === 'roiRect' ||
      activeTool === 'roiPolygon' ||
      activeTool === 'roiFreehand' ||
      activeTool === 'point' ||
      activeTool === 'text'
    ) {
      // No drag tool on primary: clicks/drags are handled by our own handlers.
      return;
    }
    const name =
      activeTool === 'zoom'
        ? ZoomTool.toolName
        : activeTool === 'pan'
          ? PanTool.toolName
          : WindowLevelTool.toolName;
    toolGroup.setToolActive(name, {
      bindings: [{ mouseButton: ToolsEnums.MouseBindings.Primary }],
    });
  }, [activeTool, toolGroupId]);

  // ---- mouse binding customization (Phase 4 §12) -------------------------
  // Cornerstone merges bindings additively (setToolActive keeps the
  // tool's previous bindings), so a changed preference must first
  // drop every drag tool's bindings and then re-apply the wanted set:
  // Primary = the active drag tool (click tools have none, as above),
  // Auxiliary (middle) / Secondary (right) / Wheel from preferences.
  // 'contextmenu' on the right button binds NO tool there, so the
  // right-click opens the viewport context menu instead of panning.
  // This effect is declared after the primary-tool effect and shares
  // its activeTool dependency, so it always runs after it and the two
  // can never disagree about the Primary binding.
  useEffect(() => {
    const toolGroup = ToolGroupManager.getToolGroup(toolGroupId);
    if (!toolGroup) return;
    const toolFor = (t: 'pan' | 'zoom' | 'windowlevel'): string =>
      t === 'pan'
        ? PanTool.toolName
        : t === 'zoom'
          ? ZoomTool.toolName
          : WindowLevelTool.toolName;
    for (const name of [
      ...PRIMARY_TOOLS,
      StackScrollTool.toolName,
    ]) {
      toolGroup.setToolPassive(name, { removeAllBindings: true });
    }
    const primaryName =
      activeTool === 'zoom'
        ? ZoomTool.toolName
        : activeTool === 'pan'
          ? PanTool.toolName
          : activeTool === 'windowlevel'
            ? WindowLevelTool.toolName
            : null;
    if (primaryName) {
      toolGroup.setToolActive(primaryName, {
        bindings: [{ mouseButton: ToolsEnums.MouseBindings.Primary }],
      });
    }
    toolGroup.setToolActive(toolFor(mouseBindings.middle), {
      bindings: [{ mouseButton: ToolsEnums.MouseBindings.Auxiliary }],
    });
    if (mouseBindings.right !== 'contextmenu') {
      toolGroup.setToolActive(toolFor(mouseBindings.right), {
        bindings: [{ mouseButton: ToolsEnums.MouseBindings.Secondary }],
      });
    }
    toolGroup.setToolActive(
      mouseBindings.wheel === 'zoom' ? ZoomTool.toolName : StackScrollTool.toolName,
      {
        bindings: [{ mouseButton: ToolsEnums.MouseBindings.Wheel }],
      },
    );
    // `ready` is in the deps on purpose: the tool group is created by
    // the setup effect when `ready` flips true, so this effect's mount
    // run (before the tool group exists) is a no-op — it must re-run
    // once the tool group is actually there, or the defaults from the
    // setup effect would silently win over the preferences.
    // `toolGroupSeq` is the actual trigger: the setup effect creates
    // the tool group inside an async `.then()` (after
    // ensureCornerstoneInitialized resolves), so `ready` alone is not
    // enough — the sequence flips only once the group exists.
  }, [mouseBindings, activeTool, toolGroupId, ready, toolGroupSeq]);

  // ---- cine (per viewport, adjustable fps; stops when cinePlaying flips) ---
  useEffect(() => {
    if (!cinePlaying || imageIds.length < 2) return;
    const id = window.setInterval(() => {
      const vp = viewportRef.current;
      if (!vp) return;
      const n = imagesRef.current.length;
      if (n < 2) return;
      const next = (currentIndexRef.current + 1) % n;
      const expectedImageId = imagesRef.current[next]?.imageId;
      if (!expectedImageId) return;
      const token = readinessRef.current.beginRequest(expectedImageId);
      if (!token) return;
      void vp
        .setImageIdIndex(next)
        .then((resolvedImageId) => {
          const actualImageId = vp.getCurrentImageId();
          if (
            !readinessRef.current.isCurrent(token) ||
            resolvedImageId !== token.imageId ||
            actualImageId !== token.imageId
          ) return;
          readinessRef.current.markRequestResolved(
            token,
            resolvedImageId,
            vp.getCornerstoneImage(),
          );
          applyReadiness(
            evaluateCurrentImage(token, actualImageId),
            'Could not load this image: it failed to decode',
          );
        })
        .catch((err: unknown) => {
          const actualImageId = vp.getCurrentImageId();
          if (!readinessRef.current.isCurrent(token)) return;
          const reason = err instanceof Error ? err.message : String(err);
          readinessRef.current.markFailed(token, token.imageId, reason);
          applyReadiness(
            evaluateCurrentImage(
              token,
              actualImageId,
              {
                imageId: token.imageId,
                reason,
              },
            ),
            'Could not load this image',
          );
        });
    }, 1000 / Math.max(1, cineFpsRef.current));
    return () => window.clearInterval(id);
  }, [cinePlaying, cineFps, imageIds.length]);

  // ---- rotate / flip (per-viewport events; toolbar targets active only) ----
  // B-08/B-09 remediation (2026-12-01, GEO-01/GEO-02): the previous
  // implementation set `rotation` / `flipHorizontal` / `flipVertical`
  // through `setCamera({ ...cam, ... })` — which only stored those
  // fields on the camera object and then restored the PRE-flip
  // viewUp / position / focalPoint from the spread `cam`, undoing
  // the flip visually, so Flip and Rotate were visual no-ops
  // (0 changed pixels headless) and Rotate −90° silently cleared a
  // previously set flipV state.
  //
  // The correct APIs, verified against Cornerstone 5.24.0 source
  // (RenderingEngine/Viewport.js):
  //  * Rotation is view-presentation state: `setViewPresentation`
  //    calls `setRotation()` with an ABSOLUTE rotation, so it works
  //    in both directions. It ignores a negative rotation
  //    (`rotation >= 0` guard), so the target is normalised to
  //    [0, 360). Omitted flip fields default to their CURRENT values
  //    in setViewPresentation, so a rotate never clears a flip.
  //  * Flip is NOT safely expressible through setViewPresentation:
  //    it forwards the DESIRED boolean to `flip()`, but `flip()`
  //    treats a truthy argument as a toggle trigger — passing
  //    `flipHorizontal: false` to turn a flip OFF is a no-op (the
  //    flag stays true forever; headless toggle-back checks caught
  //    this: Flip H on changed 533 px, Flip H off changed 0 px back).
  //    `setCamera`, by contrast, computes `desired !== current` and
  //    passes literal `true` to `flip()`, so it toggles correctly in
  //    BOTH directions — provided it is called with ONLY the flip
  //    field. Spreading the whole camera (`{ ...cam, flip... }`) is
  //    exactly the old bug: the stale viewUp/position overwrite the
  //    flip. So the flip handlers call setCamera with one field.
  // The React-side `presentation` state is mirrored from the viewport
  // after every change so the orientation markers (B-10) track the
  // transform.
  useEffect(() => {
    const syncPresentation = () => {
      const vp = viewportRef.current;
      if (!vp) return;
      const cam = vp.getCamera();
      setPresentation({
        rotation: vp.getRotation?.() ?? cam.rotation ?? 0,
        flipHorizontal: !!cam.flipHorizontal,
        flipVertical: !!cam.flipVertical,
      });
    };
    const rotate = (e: Event) => {
      const vp = viewportRef.current;
      if (!vp) return;
      const degrees = (e as CustomEvent<number>).detail ?? 90;
      const current = vp.getRotation?.() ?? vp.getCamera().rotation ?? 0;
      const next = (((current + degrees) % 360) + 360) % 360;
      vp.setViewPresentation({ rotation: next });
      vp.render();
      syncPresentation();
    };
    const flipH = () => {
      const vp = viewportRef.current;
      if (!vp) return;
      const cam = vp.getCamera();
      // Single-field setCamera: toggles the flip in either direction
      // (see the comment above). NEVER spread the camera here — the
      // stale viewUp/position would undo the flip visually.
      vp.setCamera({ flipHorizontal: !cam.flipHorizontal });
      vp.render();
      syncPresentation();
    };
    const flipV = () => {
      const vp = viewportRef.current;
      if (!vp) return;
      const cam = vp.getCamera();
      vp.setCamera({ flipVertical: !cam.flipVertical });
      vp.render();
      syncPresentation();
    };
    // A4-07 (context menu "Reset view"): restore the camera to the
    // fitted image — zoom/pan reset, rotation back to 0, both flips
    // cleared. resetCamera() itself clears the rotation/flip
    // presentation (see the resize comment above), so the explicit
    // setCamera / setViewPresentation after it only re-asserts the
    // defaults. VOI / invert are App-owned slot state and are reset
    // by the caller (handleResetActiveView), not here.
    const resetView = () => {
      const vp = viewportRef.current;
      if (!vp) return;
      vp.resetCamera();
      vp.setCamera({ flipHorizontal: false, flipVertical: false });
      vp.setViewPresentation({ rotation: 0 });
      vp.render();
      syncPresentation();
    };
    window.addEventListener(`viara:rotate:${viewportId}`, rotate);
    window.addEventListener(`viara:flipH:${viewportId}`, flipH);
    window.addEventListener(`viara:flipV:${viewportId}`, flipV);
    window.addEventListener(`viara:resetView:${viewportId}`, resetView);
    return () => {
      window.removeEventListener(`viara:rotate:${viewportId}`, rotate);
      window.removeEventListener(`viara:flipH:${viewportId}`, flipH);
      window.removeEventListener(`viara:flipV:${viewportId}`, flipV);
      window.removeEventListener(`viara:resetView:${viewportId}`, resetView);
    };
  }, [viewportId]);

  // ---- measurement helpers --------------------------------------------------
  /**
   * A2-09 — the pixel grid of the CURRENTLY DISPLAYED image as the
   * viewport itself renders it, for images without DICOM geometry.
   * `viewport.getImageData()` returns origin / direction / spacing /
   * dimensions for the displayed frame, defaulting a missing IPP to
   * [0,0,0], a missing IOP to axial [1,0,0]/[0,1,0] and a missing
   * spacing to 1 (Cornerstone `getImageDataMetadata.js`) — exactly
   * the grid the user sees on screen. It is returned as an
   * ImageGeometry so the existing patientToPixel / pixelToPatient
   * math is reused unchanged. Used ONLY when the image has no DICOM
   * geometry, so calibrated behaviour is byte-identical; without it
   * the click tools were silently dead on uncalibrated images
   * (canvasPointToPixel returned null and every click was dropped
   * with no message). Measurements made on this grid are pixel-space
   * only: the caller already stores valueMm as null and the readout
   * already renders them as "N px (uncalibrated — pixels only)".
   */
  const displayGeometry = (): ImageGeometry | null => {
    const vp = viewportRef.current;
    const img = currentImage;
    if (!vp || !img) return null;
    try {
      const data = vp.getImageData() as unknown as {
        origin?: [number, number, number];
        direction?: number[];
        spacing?: number[];
        dimensions?: number[];
      };
      if (!data?.origin || !data?.direction || !data?.spacing || !data?.dimensions) {
        return null;
      }
      const [ox, oy, oz] = data.origin;
      const d = data.direction;
      const rowDir: Vec3 = [d[0], d[1], d[2]];
      const colDir: Vec3 = [d[3], d[4], d[5]];
      const colSpacing = data.spacing[0];
      const rowSpacing = data.spacing[1];
      const cols = data.dimensions[0];
      const rows = data.dimensions[1];
      const nums = [ox, oy, oz, ...rowDir, ...colDir, rowSpacing, colSpacing];
      if (!nums.every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
      if (!(rowSpacing > 0) || !(colSpacing > 0) || !(rows > 0) || !(cols > 0)) {
        return null;
      }
      return {
        imagePositionPatient: [ox, oy, oz],
        imageOrientationPatient: [rowDir, colDir],
        pixelSpacing: [rowSpacing, colSpacing],
        rows,
        columns: cols,
      };
    } catch {
      return null;
    }
  };

  /**
   * P4-D1 (v0.2.0 P3) — the viewport has image data only once
   * `setStack` has loaded the first image. Until then
   * `viewport.getImageData()` returns `undefined` on BOTH render
   * paths (CPU: `getImageDataCPU` returns early when there is no
   * metadata; GPU: `getImageDataGPU` returns early with no default
   * actor) — and on the CPU path `worldToCanvas` destructures that
   * `undefined` (`Cannot destructure property 'spacing' ...`) and
   * throws. The render below calls `toCanvas` (scale bar,
   * measurement / segment overlays) as soon as a calibrated image
   * is assigned, i.e. one React render BEFORE the `setStack` effect
   * can load anything — so on any machine without WebGL2 (CPU
   * fallback; `useCPURendering` is auto-set from WebGL capability)
   * the FIRST import of any calibrated study crashed the viewport,
   * and "Try again" could never recover: the retry re-renders with
   * the same props, throws again before any effect runs, and the
   * image never loads. It was reported as DICOMweb-only because
   * the P4 probe launched Chromium without SwiftShader while the
   * mount gate and the P1/P2 probes all use SwiftShader (GPU
   * path, where `worldToCanvas` never touches `getImageData`);
   * a local import crashes identically without SwiftShader, and
   * both paths render with it — so this was never DICOMweb-
   * specific. Guard: no image data → no canvas mapping (the
   * overlays simply stay hidden until IMAGE_RENDERED re-renders).
   */
  const viewportHasImageData = (): boolean => {
    const vp = viewportRef.current;
    if (!vp) return false;
    try {
      const data = vp.getImageData() as unknown as {
        origin?: unknown;
        direction?: unknown;
        spacing?: unknown;
      } | null | undefined;
      return !!data?.origin && !!data?.direction && !!data?.spacing;
    } catch {
      return false;
    }
  };

  const canvasPointToPixel = (clientX: number, clientY: number): PixelCoord | null => {
    const vp = viewportRef.current;
    const element = elementRef.current;
    const img = currentImage;
    if (!vp || !element || !img) return null;
    // A2-09: fall back to the displayed grid when the image has no
    // DICOM geometry — the click tools must work in pixel space
    // instead of being silently dead.
    const geom = img.geometry ?? displayGeometry();
    if (!geom) return null;
    const rect = element.getBoundingClientRect();
    // P4-D1: on the CPU path canvasToWorld returns undefined while
    // no image is loaded — a click in that window must be dropped,
    // not throw on world[0].
    const world = vp.canvasToWorld([clientX - rect.left, clientY - rect.top]);
    if (!world) return null;
    return patientToPixel(geom, [world[0], world[1], world[2]]);
  };

  const measurementBase = (): Omit<NewMeasurement, 'kind'> | null => {
    const img = currentImage;
    if (!img) return null;
    return {
      imageId: img.imageId,
      studyInstanceUID: img.studyInstanceUID ?? MISSING_STUDY_UID,
      seriesInstanceUID: img.seriesInstanceUID ?? MISSING_SERIES_UID,
      sopInstanceUID: img.sopInstanceUID ?? '',
      frameNumber: clampedIndex,
      calibrated: calib.calibrated,
    };
  };

  /** Decoded pixel values for the current slice, or null if unavailable.
   * `alreadyRescaled` tells finishRoi whether the DICOM rescale
   * transform still needs applying. Both sources are pre-scaled by the
   * loader (see the header comment): the cache path reports it from
   * the image's own `preScale.scalingParameters` record (present iff
   * the loader applied the modality LUT); the viewport fallback comes
   * from the same pre-scaled pipeline. When slope==1 and intercept==0
   * there is no scaling record and rescale is the identity anyway.
   * `modalityLutApplied` reports whether the display hook
   * (lib/modalityLutDisplay.ts) already applied a Modality LUT in place
   * to this exact pixel array — the probe/ROI code must not apply it
   * a second time.
   */
  const currentPixelData = (): {
    values: ArrayLike<number>;
    rows: number;
    cols: number;
    alreadyRescaled: boolean;
    modalityLutApplied: boolean;
    numberOfComponents?: number;
    isColor?: boolean;
  } | null => {
    const vp = viewportRef.current;
    const img = currentImage;
    if (!vp || !img) return null;
    // Primary: the image cache.
    try {
      const cached = cache.getImage(img.imageId);
      if (cached) {
        const preScale = (
          cached as unknown as {
            preScale?: { scalingParameters?: unknown };
          }
        ).preScale;
        const values = cached.getPixelData();
        return {
          values,
          rows: cached.rows,
          cols: cached.columns,
          alreadyRescaled: !!preScale?.scalingParameters,
          modalityLutApplied: isModalityLutApplied(values),
          numberOfComponents: cached.numberOfComponents,
          isColor: (cached as unknown as { color?: boolean }).color,
        };
      }
    } catch {
      /* fall through to the viewport path */
    }
    // Fallback: viewport image data — same pre-scaled pipeline.
    try {
      const data = vp.getImageData() as unknown as {
        scalarData?: ArrayLike<number>;
        dimensions?: [number, number, number];
        preScale?: { scalingParameters?: unknown };
      };
      if (data?.scalarData && data.dimensions) {
        return {
          values: data.scalarData,
          rows: data.dimensions[1],
          cols: data.dimensions[0],
          // AUD-07: the fallback used to assume rescaling unconditionally.
          // Decide from the image's own preScale record, exactly like the
          // cache path above: present iff the loader applied the
          // modality LUT; when slope==1 and intercept==0 there is no
          // scaling record and rescale is the identity anyway.
          alreadyRescaled: !!data.preScale?.scalingParameters,
          modalityLutApplied: isModalityLutApplied(data.scalarData),
        };
      }
    } catch {
      /* no pixel data available */
    }
    return null;
  };

  /**
   * Measured values for the current slice — the SAME transformed values
   * the display shows (D-02 / RB-B-03 / D-01): one shared transform
   * (`transformMeasuredValue` in lib/lut.ts) for the probe and every ROI
   * finish path. Fast path: when the pixels are already modality values
   * and no RWVM/VOI step applies, the cached array is returned as-is.
   */
  const measuredValuesForCurrentSlice = (): {
    values: ArrayLike<number>;
    rows: number;
    cols: number;
    semanticsAt: (index: number) => RoiValueSemantics;
  } | null => {
    const px = currentPixelData();
    const img = currentImage;
    if (!px || !img) return null;
    const storedPixels = getStoredPixelArray(img.imageId);
    const input = {
      alreadyRescaled: px.alreadyRescaled,
      modalityLutApplied: px.modalityLutApplied,
      modalityLut: img.modalityLut ?? null,
      voiLut: img.voiLut ?? null,
      rwvmInfo: img.rwvmInfo,
      rescaleSlope: img.rescaleSlope,
      rescaleIntercept: img.rescaleIntercept,
      modality: img.modality,
      pixelRepresentation: img.pixelRepresentation,
      voiRange: voiRange(voi.windowWidth, voi.windowCenter),
    };
    if (px.values.length === 0) {
      return {
        values: px.values,
        rows: px.rows,
        cols: px.cols,
        semanticsAt: () => ({ unit: 'val', source: 'modality' }),
      };
    }
    const first = transformMeasuredValue(px.values[0]!, {
      ...input,
      storedValue: storedPixels?.[0],
    });
    if (
      !img.rwvmInfo?.present &&
      !img.voiLut?.valid &&
      first.transform === 'modality' &&
      (px.alreadyRescaled || px.modalityLutApplied)
    ) {
      return {
        values: px.values,
        rows: px.rows,
        cols: px.cols,
        semanticsAt: () => ({ unit: first.unit, source: 'modality' }),
      };
    }
    const out = new Float32Array(px.values.length);
    const semantics = new Array<RoiValueSemantics>(px.values.length);
    for (let i = 0; i < px.values.length; i++) {
      const m = transformMeasuredValue(px.values[i]!, {
        ...input,
        storedValue: storedPixels?.[i],
      });
      out[i] = m.value;
      semantics[i] = {
        unit: m.unit,
        source: m.transform,
        ...(m.unitCodeIdentity !== undefined ? { unitIdentity: m.unitCodeIdentity } : {}),
        ...(m.unitCodeIdentityValid !== undefined
          ? { unitIdentityValid: m.unitCodeIdentityValid }
          : {}),
        ...(m.rwvmMappingIndex !== undefined ? { mappingIndex: m.rwvmMappingIndex } : {}),
      };
    }
    return {
      values: out,
      rows: px.rows,
      cols: px.cols,
      semanticsAt: (index) => {
        const pixelSemantics = semantics[index];
        if (!pixelSemantics) {
          throw new RangeError(`Measured pixel semantics are missing at index ${index}.`);
        }
        return pixelSemantics;
      },
    };
  };

  /**
   * RB-B-09 + IMG-03 (v0.2.1): exact pixel-padding exclusion for ROI stats.
   * Uses the pre-transform 1-bit padding mask from storedPixelRegistry when
   * available (exact even under many-to-one or clamped Modality LUTs), and
   * falls back to rescale/LUT inversion only when no stored mask exists.
   */
  const paddingExclusionForCurrentSlice = (): {
    exclude: (row: number, col: number) => boolean;
    excludedCount: { n: number };
    ambiguousFallback: boolean;
  } | null => {
    const px = currentPixelData();
    const img = currentImage;
    const padding = img?.pixelPadding;
    if (!px || !img || !padding) return null;
    const { values, cols } = px;
    const mask = getPaddingMask(img.imageId);
    if (mask) {
      const counter = { n: 0 };
      const exclude = (row: number, col: number): boolean => {
        const hit = isPaddingBitSet(mask, row * cols + col);
        if (hit) counter.n += 1;
        return hit;
      };
      return { exclude, excludedCount: counter, ambiguousFallback: false };
    }
    const storedPixels = getStoredPixelArray(img.imageId);
    if (storedPixels) {
      const counter = { n: 0 };
      const exclude = (row: number, col: number): boolean => {
        const idx = row * cols + col;
        const sv = storedPixels[idx];
        const hit = sv !== undefined && isPixelPadding(sv, padding);
        if (hit) counter.n += 1;
        return hit;
      };
      return { exclude, excludedCount: counter, ambiguousFallback: false };
    }
    const slope = img.rescaleSlope ?? 1;
    const intercept = img.rescaleIntercept ?? 0;
    const bits = img.bitsStored;
    const storedRange =
      typeof bits === 'number' && Number.isFinite(bits) && bits > 0 && bits <= 32
        ? img.pixelRepresentation === 1
          ? { min: -(2 ** (bits - 1)), max: 2 ** (bits - 1) - 1 }
          : { min: 0, max: 2 ** bits - 1 }
        : undefined;
    const inverse =
      px.modalityLutApplied && img.modalityLut
        ? buildModalityLutInverse(img.modalityLut, storedRange)
        : null;
    const ambiguousFallback = Boolean(px.modalityLutApplied && (!inverse || !inverse.exact));
    const counter = { n: 0 };
    const exclude = (row: number, col: number): boolean => {
      const raw = values[row * cols + col]!;
      let hit: boolean;
      if (px.modalityLutApplied) {
        hit = modalityValueIsPadding(raw, inverse, padding);
      } else {
        const stored = px.alreadyRescaled
          ? slope !== 0
            ? Math.round((raw - intercept) / slope)
            : NaN
          : raw;
        hit = Number.isFinite(stored) && isPixelPadding(stored, padding);
      }
      if (hit) counter.n += 1;
      return hit;
    };
    return { exclude, excludedCount: counter, ambiguousFallback };
  };

  const addMeasurement = (m: NewMeasurement) => {
    onAddMeasurement({ ...m, id: `meas-${nextMeasurementId.current++}` });
    setRoiNotice(null);
  };

  const finishDistance = (p1: PixelCoord, p2: PixelCoord) => {
    const base = measurementBase();
    if (!base) return;
    const geom = currentImage?.geometry ?? null;
    addMeasurement({
      ...base,
      kind: 'distance',
      p1,
      p2,
      valueMm: geom && calib.calibrated ? distanceMm(geom, p1, p2) : null,
      valuePx: distancePixels(p1, p2),
    });
  };

  const finishAngle = (vertex: PixelCoord, p1: PixelCoord, p2: PixelCoord) => {
    const base = measurementBase();
    if (!base) return;
    const geom = currentImage?.geometry ?? null;
    let valueDeg: number | null = null;
    if (geom && calib.calibrated) {
      try {
        valueDeg = angleDegrees(geom, vertex, p1, p2);
      } catch {
        // Zero-length arm (vertex clicked twice): angle is undefined.
        // AUD-16: surface it instead of silently discarding the clicks.
        setRoiNotice('Angle not saved: two points were the same — click three different points.');
        setPendingPoints([]);
        return;
      }
    }
    addMeasurement({ ...base, kind: 'angle', vertex, p1, p2, valueDeg });
  };

  const finishRoi = (
    shape: 'ellipse' | 'rect',
    r0: number,
    c0: number,
    r1: number,
    c1: number,
  ) => {
    const base = measurementBase();
    if (!base) return;
    const geom = currentImage?.geometry ?? null;
    const row0 = Math.min(r0, r1);
    const col0 = Math.min(c0, c1);
    const row1 = Math.max(r0, r1);
    const col1 = Math.max(c0, c1);
    const center: PixelCoord = { row: (row0 + row1) / 2, col: (col0 + col1) / 2 };
    const rx = (col1 - col0) / 2;
    const ry = (row1 - row0) / 2;
    const areaPx =
      shape === 'ellipse' ? Math.PI * rx * ry : (col1 - col0) * (row1 - row0);
    const px = measuredValuesForCurrentSlice();
    if (!px) {
      setRoiNotice('ROI not saved: decoded pixel data was unavailable for this slice.');
      return;
    }
    if (
      isColorDicomImage({
        samplesPerPixel: currentImage?.samplesPerPixel,
        photometricInterpretation: currentImage?.photometricInterpretation,
      })
    ) {
      setRoiNotice(
        'Scalar ROI intensity statistics are not supported on multi-channel color images (RGB/YBR/Palette). Use Pixel Probe for RGB channel values or Line/Angle for geometry.',
      );
      return;
    }
    // Stats are computed on the measured values — the SAME transformed
    // values the display shows (D-02 / RB-B-03 / D-01): modality values
    // (rescale or Modality LUT), real-world values when a linear RWVM is
    // present, display values when a VOI LUT is present. See
    // measuredValuesForCurrentSlice / transformMeasuredValue.
    // RB-B-09: DICOM pixel-padding pixels are excluded from the stats
    // (the predicate reconstructs stored values; see
    // paddingExclusionForCurrentSlice).
    const values = px.values;
    const paddingExclusion = paddingExclusionForCurrentSlice();
    let stats;
    try {
      stats = computeRoiStats(
        values,
        px.rows,
        px.cols,
        {
          kind: shape,
          center,
          rx,
          ry,
        },
        paddingExclusion?.exclude,
        px.semanticsAt,
      );
    } catch (err) {
      setRoiNotice(
        `ROI not saved: ${err instanceof Error ? err.message : String(err)}`,
      );
      return;
    }
    if (
      stats.count === 0 ||
      stats.min === null ||
      stats.max === null ||
      stats.mean === null ||
      stats.stddev === null ||
      stats.median === null
    ) {
      // Empty region: never store fake zeros (measurements.ts contract).
      setRoiNotice('ROI not saved: the region contained no pixels — draw a larger region.');
      return;
    }
    if (!stats.unit) {
      setRoiNotice('ROI not saved: the pixel value unit could not be determined.');
      return;
    }
    addMeasurement({
      ...base,
      kind: shape === 'ellipse' ? 'ellipse-roi' : 'rect-roi',
      center,
      rx,
      ry,
      count: stats.count,
      min: stats.min,
      max: stats.max,
      mean: stats.mean,
      stddev: stats.stddev,
      median: stats.median,
      valueUnit: stats.unit,
      ...(stats.unitIdentity !== undefined ? { valueUnitIdentity: stats.unitIdentity } : {}),
      ...(stats.source !== undefined ? { valueSource: stats.source } : {}),
      areaPx,
      areaMm2: geom && calib.calibrated ? roiAreaMm2(geom, areaPx) : null,
    });
    // RB-B-09: say so when padding pixels were excluded, so the stats
    // are not mistaken for whole-region stats.
    if (paddingExclusion && paddingExclusion.excludedCount.n > 0) {
      const n = paddingExclusion.excludedCount.n;
      setRoiNotice(
        `${n} padding pixel${n === 1 ? '' : 's'} excluded from the ROI statistics.` +
          (paddingExclusion.ambiguousFallback
            ? ' Limitation: ambiguous Modality LUT values without a stored mask could not be disambiguated.'
            : ''),
      );
    } else if (paddingExclusion?.ambiguousFallback) {
      setRoiNotice(
        'Limitation: this slice uses Pixel Padding with a many-to-one Modality LUT without a stored mask; ambiguous padding values may remain in ROI statistics.',
      );
    }
  };

  const finishCobb = (a1: PixelCoord, b1: PixelCoord, a2: PixelCoord, b2: PixelCoord) => {
    const base = measurementBase();
    if (!base) return;
    const geom = currentImage?.geometry ?? null;
    try {
      const valuePxDeg = cobbAnglePixels(a1, b1, a2, b2);
      const valueDeg = geom && calib.calibrated ? cobbAngleDegrees(geom, a1, b1, a2, b2) : null;
      addMeasurement({
        ...base,
        kind: 'cobb-angle',
        line1: [a1, b1],
        line2: [a2, b2],
        valueDeg,
        valuePxDeg,
      });
    } catch {
      setRoiNotice('Cobb angle not saved: zero-length line segment.');
    }
  };

  const finishBidirectional = (
    l1: PixelCoord,
    l2: PixelCoord,
    s1: PixelCoord,
    s2: PixelCoord,
  ) => {
    const base = measurementBase();
    if (!base) return;
    const geom = currentImage?.geometry ?? null;
    const dims = bidirectionalDimensions(geom, calib.calibrated, l1, l2, s1, s2);
    addMeasurement({
      ...base,
      kind: 'bidirectional',
      longAxis: [l1, l2],
      shortAxis: [s1, s2],
      ...dims,
    });
  };

  const finishPolygonRoi = (
    kind: 'polygon-roi' | 'freehand-roi',
    points: PixelCoord[],
  ) => {
    const base = measurementBase();
    if (!base || points.length < 3) return;
    const geom = currentImage?.geometry ?? null;
    const px = measuredValuesForCurrentSlice();
    if (!px) {
      setRoiNotice('ROI not saved: decoded pixel data was unavailable for this slice.');
      return;
    }
    if (
      isColorDicomImage({
        samplesPerPixel: currentImage?.samplesPerPixel,
        photometricInterpretation: currentImage?.photometricInterpretation,
      })
    ) {
      setRoiNotice(
        'Scalar ROI intensity statistics are not supported on multi-channel color images (RGB/YBR/Palette). Use Pixel Probe for RGB channel values or Line/Angle for geometry.',
      );
      return;
    }
    // Same shared transform as finishRoi (see there).
    // RB-B-09: pixel-padding pixels are excluded from the stats.
    const values = px.values;
    const paddingExclusion = paddingExclusionForCurrentSlice();
    let stats;
    try {
      stats = computePolygonRoiStats(
        values,
        px.rows,
        px.cols,
        points,
        paddingExclusion?.exclude,
        px.semanticsAt,
      );
    } catch (err) {
      setRoiNotice(
        `ROI not saved: ${err instanceof Error ? err.message : String(err)}`,
      );
      return;
    }
    if (
      stats.count === 0 ||
      stats.min === null ||
      stats.max === null ||
      stats.mean === null ||
      stats.stddev === null ||
      stats.median === null
    ) {
      setRoiNotice('ROI not saved: the polygon contained no pixel centres.');
      return;
    }
    if (!stats.unit) {
      setRoiNotice('ROI not saved: the pixel value unit could not be determined.');
      return;
    }
    const areaPx = polygonAreaPx(points);
    const perimeterPx = polygonPerimeterPx(points);
    addMeasurement({
      ...base,
      kind,
      points,
      count: stats.count,
      min: stats.min,
      max: stats.max,
      mean: stats.mean,
      stddev: stats.stddev,
      median: stats.median,
      valueUnit: stats.unit,
      ...(stats.unitIdentity !== undefined ? { valueUnitIdentity: stats.unitIdentity } : {}),
      ...(stats.source !== undefined ? { valueSource: stats.source } : {}),
      areaPx,
      areaMm2: geom && calib.calibrated ? polygonAreaMm2(geom, points) : null,
      perimeterPx,
      perimeterMm: geom && calib.calibrated ? polygonPerimeterMm(geom, points) : null,
    });
    // RB-B-09: say so when padding pixels were excluded (see finishRoi).
    if (paddingExclusion && paddingExclusion.excludedCount.n > 0) {
      const n = paddingExclusion.excludedCount.n;
      setRoiNotice(
        `${n} padding pixel${n === 1 ? '' : 's'} excluded from the ROI statistics.` +
          (paddingExclusion.ambiguousFallback
            ? ' Limitation: ambiguous Modality LUT values without a stored mask could not be disambiguated.'
            : ''),
      );
    } else if (paddingExclusion?.ambiguousFallback) {
      setRoiNotice(
        'Limitation: this slice uses Pixel Padding with a many-to-one Modality LUT without a stored mask; ambiguous padding values may remain in ROI statistics.',
      );
    }
  };

  const finishPoint = (point: PixelCoord) => {
    const base = measurementBase();
    if (!base) return;
    const n = measurements.filter((m) => m.kind === 'point').length + 1;
    addMeasurement({ ...base, kind: 'point', point, label: `Point ${n}` });
  };

  const finishText = (point: PixelCoord) => {
    const base = measurementBase();
    if (!base) return;
    const text = window.prompt('Annotation text:');
    if (text === null) return; // cancelled
    const trimmed = text.trim();
    if (!trimmed) return;
    addMeasurement({ ...base, kind: 'text', point, text: trimmed });
  };

  const updateProbeAt = (clientX: number, clientY: number) => {
    const element = elementRef.current;
    const pixel = canvasPointToPixel(clientX, clientY);
    const px = currentPixelData();
    if (!element || !pixel || !px) {
      setProbeReadout(null);
      return;
    }
    const row = Math.round(pixel.row);
    const col = Math.round(pixel.col);
    if (row < 0 || row >= px.rows || col < 0 || col >= px.cols) {
      setProbeReadout(null);
      return;
    }
    const patient =
      currentImage?.geometry && calib.calibrated
        ? pixelToPatient(currentImage.geometry, { row, col })
        : null;
    const rect = element.getBoundingClientRect();
    const isColor = isColorDicomImage({
      samplesPerPixel: currentImage?.samplesPerPixel,
      photometricInterpretation: currentImage?.photometricInterpretation,
      numberOfComponents: px.numberOfComponents,
      color: px.isColor,
    });
    if (isColor) {
      const rgb = readColorPixelAt(row, col, {
        pixelData: px.values,
        rows: px.rows,
        columns: px.cols,
        samplesPerPixel: currentImage?.samplesPerPixel,
        photometricInterpretation: currentImage?.photometricInterpretation,
        planarConfiguration: currentImage?.planarConfiguration,
        numberOfComponents: px.numberOfComponents,
        alreadyConvertedToRgb: px.isColor === true,
      });
      setProbeReadout({
        row,
        col,
        value: rgb.r,
        unit: 'RGB',
        rgb: [rgb.r, rgb.g, rgb.b],
        patient,
        canvasX: clientX - rect.left,
        canvasY: clientY - rect.top,
      });
      return;
    }
    const pxIdx = row * px.cols + col;
    const raw = px.values[pxIdx] ?? 0;
    const storedValue = currentImage ? getStoredPixelArray(currentImage.imageId)?.[pxIdx] : undefined;
    const { value, unit } = transformMeasuredValue(raw, {
      storedValue,
      alreadyRescaled: px.alreadyRescaled,
      modalityLutApplied: px.modalityLutApplied,
      modalityLut: currentImage?.modalityLut ?? null,
      voiLut: currentImage?.voiLut ?? null,
      rwvmInfo: currentImage?.rwvmInfo,
      rescaleSlope: currentImage?.rescaleSlope,
      rescaleIntercept: currentImage?.rescaleIntercept,
      modality: currentImage?.modality,
      pixelRepresentation: currentImage?.pixelRepresentation,
      voiRange: voiRange(voi.windowWidth, voi.windowCenter),
    });
    setProbeReadout({
      row,
      col,
      value,
      unit,
      patient,
      canvasX: clientX - rect.left,
      canvasY: clientY - rect.top,
    });
  };

  useEffect(() => {
    if (activeTool !== 'magnify' || !magnifyPos) return;
    const element = elementRef.current;
    const lensCanvas = magnifyCanvasRef.current;
    const sourceCanvas = element?.querySelector('canvas');
    if (!element || !lensCanvas || !sourceCanvas) return;
    const ctx = lensCanvas.getContext('2d');
    if (!ctx) return;
    const rect = element.getBoundingClientRect();
    const scaleX = sourceCanvas.width / Math.max(1, rect.width);
    const scaleY = sourceCanvas.height / Math.max(1, rect.height);
    const zoom = 2.5;
    const lensSize = lensCanvas.width;
    const srcHalf = lensSize / (2 * zoom);
    const sx = magnifyPos.x * scaleX - srcHalf * scaleX;
    const sy = magnifyPos.y * scaleY - srcHalf * scaleY;
    ctx.clearRect(0, 0, lensSize, lensSize);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
      sourceCanvas,
      sx,
      sy,
      srcHalf * 2 * scaleX,
      srcHalf * 2 * scaleY,
      0,
      0,
      lensSize,
      lensSize,
    );
  }, [activeTool, magnifyPos, renderTick]);

  /**
   * Phase 4 (§13) — pinch-to-zoom (touch, two fingers). Cornerstone
   * binds mouse buttons + wheel only; there is no touch/pinch binding,
   * so a two-finger pinch did nothing (headless baseline: zoom 1 -> 1).
   * A native capture-phase pointer listener on the viewport COLUMN
   * intercepts ONLY the two-pointer gesture: stopPropagation() at the
   * column (an ancestor of the Cornerstone element) keeps the second
   * finger's events from ever reaching Cornerstone's drag tools or
   * React's pointer handlers, and the zoom is driven directly through
   * StackViewport.setZoom(). Single-finger events pass through
   * untouched, so mouse tools and single-touch drags are unaffected.
   * (touch-action: none on .viewport-element keeps the browser from
   * swallowing the gesture as a page pinch/scroll.)
   */
  useEffect(() => {
    const column = columnRef.current;
    if (!column) return;
    const pointers = new Map<number, { x: number; y: number }>();
    let startDist = 0;
    let startZoom = 1;
    let pinching = false;
    const distance = () => {
      const [a, b] = [...pointers.values()];
      if (!a || !b) return 0;
      return Math.hypot(a.x - b.x, a.y - b.y);
    };
    const onDown = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2) {
        const vp = viewportRef.current;
        startDist = distance();
        startZoom = typeof vp?.getZoom === 'function' ? vp.getZoom() : 1;
        pinching = startDist > 0;
        if (pinching) {
          e.stopPropagation();
          e.preventDefault();
        }
      }
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'touch' || !pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinching && pointers.size === 2) {
        e.stopPropagation();
        e.preventDefault();
        const vp = viewportRef.current;
        const d = distance();
        if (vp && startDist > 0 && d > 0) {
          vp.setZoom(startZoom * (d / startDist));
          vp.render();
        }
      }
    };
    const onUp = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinching = false;
    };
    column.addEventListener('pointerdown', onDown, true);
    column.addEventListener('pointermove', onMove, true);
    column.addEventListener('pointerup', onUp, true);
    column.addEventListener('pointercancel', onUp, true);
    return () => {
      column.removeEventListener('pointerdown', onDown, true);
      column.removeEventListener('pointermove', onMove, true);
      column.removeEventListener('pointerup', onUp, true);
      column.removeEventListener('pointercancel', onUp, true);
    };
  }, []);

  const handlePointerDown = (e: React.PointerEvent) => {
    onActivate();
    const pixel =
      captureMode ||
      ROI_TOOLS.includes(activeTool) ||
      CLICK_TOOLS.includes(activeTool) ||
      activeTool === 'roiFreehand'
        ? canvasPointToPixel(e.clientX, e.clientY)
        : null;
    pointerDownRef.current = { x: e.clientX, y: e.clientY, pixel };
    if (activeTool === 'roiFreehand' && pixel) {
      setPendingFreehand([pixel]);
    } else if (activeTool === 'probe') {
      updateProbeAt(e.clientX, e.clientY);
    }
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (activeTool === 'probe') {
      updateProbeAt(e.clientX, e.clientY);
      return;
    }
    if (activeTool === 'magnify') {
      const rect = elementRef.current?.getBoundingClientRect();
      if (rect) {
        setMagnifyPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
      }
      return;
    }
    if (activeTool === 'roiFreehand') {
      const down = pointerDownRef.current;
      if (!down) return;
      const pixel = canvasPointToPixel(e.clientX, e.clientY);
      if (!pixel) return;
      setPendingFreehand((prev) => {
        const last = prev[prev.length - 1];
        if (!last || Math.hypot(pixel.row - last.row, pixel.col - last.col) >= 2) {
          return [...prev, pixel];
        }
        return prev;
      });
      return;
    }
    if (!ROI_TOOLS.includes(activeTool)) return;
    const down = pointerDownRef.current;
    if (!down || !down.pixel) return;
    const pixel = canvasPointToPixel(e.clientX, e.clientY);
    if (!pixel) return;
    setPendingRect({
      row0: Math.min(down.pixel.row, pixel.row),
      col0: Math.min(down.pixel.col, pixel.col),
      row1: Math.max(down.pixel.row, pixel.row),
      col1: Math.max(down.pixel.col, pixel.col),
    });
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    const down = pointerDownRef.current;
    pointerDownRef.current = null;
    if (!down) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);

    if (captureMode) {
      if (moved > 6) return;
      const pixel = down.pixel ?? canvasPointToPixel(e.clientX, e.clientY);
      if (!pixel || !currentImage) return;
      const patient = currentImage.geometry
        ? pixelToPatient(currentImage.geometry, pixel)
        : null;
      onCaptureClick?.(pixel, patient);
      return;
    }

    if (activeTool === 'roiFreehand') {
      const pts = pendingFreehand;
      setPendingFreehand([]);
      if (moved <= 6 || pts.length < 3) return;
      finishPolygonRoi('freehand-roi', pts);
      return;
    }

    if (ROI_TOOLS.includes(activeTool)) {
      const pixel = canvasPointToPixel(e.clientX, e.clientY);
      if (!down.pixel || !pixel) {
        setPendingRect(null);
        return;
      }
      if (moved <= 6) {
        setPendingRect(null);
        return;
      }
      const shape = activeTool === 'roiEllipse' ? 'ellipse' : 'rect';
      finishRoi(shape, down.pixel.row, down.pixel.col, pixel.row, pixel.col);
      setPendingRect(null);
      return;
    }

    if (activeTool === 'probe') {
      updateProbeAt(e.clientX, e.clientY);
      return;
    }

    if (!CLICK_TOOLS.includes(activeTool)) return;
    if (moved > 6) return;
    const pixel = down.pixel ?? canvasPointToPixel(e.clientX, e.clientY);
    const img = currentImage;
    if (!pixel || !img) return;

    if (activeTool === 'measure') {
      if (pendingPoints.length === 0 || pendingPoints[0] === undefined) {
        setPendingPoints([pixel]);
      } else {
        finishDistance(pendingPoints[0], pixel);
        setPendingPoints([]);
      }
      return;
    }
    if (activeTool === 'angle') {
      if (pendingPoints.length < 2) {
        setPendingPoints([...pendingPoints, pixel]);
      } else {
        finishAngle(pendingPoints[0], pendingPoints[1], pixel);
        setPendingPoints([]);
      }
      return;
    }
    if (activeTool === 'cobb') {
      const next = [...pendingPoints, pixel];
      if (next.length < 4) {
        setPendingPoints(next);
      } else {
        finishCobb(next[0]!, next[1]!, next[2]!, next[3]!);
        setPendingPoints([]);
      }
      return;
    }
    if (activeTool === 'bidirectional') {
      const next = [...pendingPoints, pixel];
      if (next.length < 4) {
        setPendingPoints(next);
      } else {
        finishBidirectional(next[0]!, next[1]!, next[2]!, next[3]!);
        setPendingPoints([]);
      }
      return;
    }
    if (activeTool === 'roiPolygon') {
      if (pendingPoints.length >= 3) {
        const firstCanvas = toCanvas(pendingPoints[0]!);
        const curCanvas = toCanvas(pixel);
        if (
          firstCanvas &&
          curCanvas &&
          Math.hypot(firstCanvas.x - curCanvas.x, firstCanvas.y - curCanvas.y) <= 10
        ) {
          finishPolygonRoi('polygon-roi', pendingPoints);
          setPendingPoints([]);
          return;
        }
      }
      setPendingPoints([...pendingPoints, pixel]);
      return;
    }
    if (activeTool === 'point') {
      finishPoint(pixel);
      return;
    }
    if (activeTool === 'text') {
      finishText(pixel);
    }
  };

  const handleDoubleClick = () => {
    if (activeTool === 'roiPolygon' && pendingPoints.length >= 3) {
      finishPolygonRoi('polygon-roi', pendingPoints);
      setPendingPoints([]);
    }
  };

  const handlePointerLeave = () => {
    if (activeTool === 'probe') setProbeReadout(null);
    if (activeTool === 'magnify') setMagnifyPos(null);
  };

  // ---- overlay geometry -------------------------------------------------------
  const toCanvas = (pixel: PixelCoord): { x: number; y: number } | null => {
    const vp = viewportRef.current;
    const img = currentImage;
    if (!vp || !img) return null;
    // P4-D1: never call worldToCanvas before the viewport holds
    // image data — on the CPU path it throws inside React render
    // (see viewportHasImageData). The overlays re-render on
    // IMAGE_RENDERED once the image is loaded.
    if (!viewportHasImageData()) return null;
    // A2-09: the same display-grid fallback as canvasPointToPixel —
    // without it a measurement created on an uncalibrated image
    // would have no visible overlay.
    const geom = img.geometry ?? displayGeometry();
    if (!geom) return null;
    const world = pixelToPatient(geom, pixel);
    try {
      const [x, y] = vp.worldToCanvas(world);
      return { x, y };
    } catch {
      // P4-D1: image data can vanish between the guard above and
      // the call (cache eviction); a render-time throw here would
      // trip the viewport error boundary, so drop the point instead.
      return null;
    }
  };

  const visibleMeasurements = measurements.filter(
    (m) => currentImage && m.imageId === currentImage.imageId,
  );
  const latest = visibleMeasurements[visibleMeasurements.length - 1] ?? null;

  const distanceLabel = (m: DistanceMeasurement): string =>
    m.valueMm !== null
      ? `${m.valueMm.toFixed(1)} mm`
      : `${m.valuePx.toFixed(1)} px`;

  const latestSummary = (): string | null => {
    if (activeTool === 'probe' && probeReadout) {
      const lps = probeReadout.patient
        ? ` · LPS (${probeReadout.patient[0].toFixed(1)}, ${probeReadout.patient[1].toFixed(1)}, ${probeReadout.patient[2].toFixed(1)})`
        : '';
      return probeReadout.rgb
        ? `Probe (${probeReadout.row}, ${probeReadout.col}): RGB(${probeReadout.rgb[0]}, ${probeReadout.rgb[1]}, ${probeReadout.rgb[2]})${lps}`
        : `Probe (${probeReadout.row}, ${probeReadout.col}): ${probeReadout.value.toFixed(1)} ${probeReadout.unit}${lps}`;
    }
    if (!latest) return null;
    switch (latest.kind) {
      case 'distance':
        return `${t(lang, 'vpSumDistance')} ${distanceLabel(latest)}${calib.calibrated ? '' : ` ${t(lang, 'vpSumUncal')}`}`;
      case 'angle':
        return latest.valueDeg !== null
          ? `${t(lang, 'vpSumAngle')} ${latest.valueDeg.toFixed(1)}°`
          : t(lang, 'vpSumAngleUncal');
      case 'cobb-angle':
        return latest.valueDeg !== null
          ? `${t(lang, 'vpSumCobb')} ${latest.valueDeg.toFixed(1)}°`
          : `${t(lang, 'vpSumCobb')} ${latest.valuePxDeg.toFixed(1)}° ${t(lang, 'vpSumPx')}`;
      case 'bidirectional':
        return latest.longMm !== null && latest.shortMm !== null
          ? `${t(lang, 'vpSumBidirectional')} ${latest.longMm.toFixed(1)} × ${latest.shortMm.toFixed(1)} mm`
          : `${t(lang, 'vpSumBidirectional')} ${latest.longPx.toFixed(1)} × ${latest.shortPx.toFixed(1)} px`;
      case 'ellipse-roi':
      case 'rect-roi':
      case 'polygon-roi':
      case 'freehand-roi': {
        const unit = latest.valueUnit ?? t(lang, 'valueUnitUnknown');
        const area =
          latest.areaMm2 !== null
            ? `${latest.areaMm2.toFixed(1)} mm²`
            : `${latest.areaPx.toFixed(0)} px²`;
        return tf(lang, 'vpSumRoi', {
          kind: latest.kind,
          mean: `${latest.mean.toFixed(1)} ${unit}`,
          sd: `${latest.stddev.toFixed(1)} ${unit}`,
          min: latest.min,
          max: latest.max,
          n: latest.count,
          area,
        });
      }
      case 'point':
        return tf(lang, 'vpSumPoint', {
          label: latest.label,
          row: latest.point.row.toFixed(0),
          col: latest.point.col.toFixed(0),
        });
      case 'text':
        return tf(lang, 'vpSumNote', { text: latest.text });
      default:
        return null;
    }
  };

  const toolHint = (): string => {
    if (readOnlyHint) {
      return t(lang, 'vpReadOnlyHint');
    }
    switch (activeTool) {
      case 'probe':
        return t(lang, 'vpHintProbe');
      case 'magnify':
        return t(lang, 'vpHintMagnify');
      case 'measure':
        return t(lang, 'vpHintMeasure');
      case 'angle':
        return t(lang, 'vpHintAngle');
      case 'cobb':
        return t(lang, 'vpHintCobb');
      case 'bidirectional':
        return t(lang, 'vpHintBidirectional');
      case 'roiEllipse':
        return t(lang, 'vpHintRoiEllipse');
      case 'roiRect':
        return t(lang, 'vpHintRoiRect');
      case 'roiPolygon':
        return t(lang, 'vpHintRoiPolygon');
      case 'roiFreehand':
        return t(lang, 'vpHintRoiFreehand');
      case 'point':
        return t(lang, 'vpHintPoint');
      case 'text':
        return t(lang, 'vpHintText');
      default:
        return t(lang, 'vpHintDefault');
    }
  };

  /**
   * A5-08 — recovery from a lost WebGL context: re-render the shared
   * engine and this viewport, then check honestly whether the canvas
   * context is live again (`isContextLost()`). The banner clears
   * only when the context really is back — a failed re-render leaves
   * it up, and "Reload viewer" (full tab reload) is the fallback.
   * Returns true when the context is live again.
   */
  const reinitialiseRendering = (): boolean => {
    try {
      getSharedRenderingEngine().render();
      viewportRef.current?.render();
    } catch {
      return false;
    }
    try {
      const canvas = elementRef.current?.querySelector('canvas');
      const gl = canvas?.getContext('webgl2') as WebGL2RenderingContext | null;
      if (gl && !gl.isContextLost()) {
        setContextLost(false);
        return true;
      }
    } catch {
      /* no canvas / no context to check — keep the banner up */
    }
    return false;
  };

  const isRoiMeasurement = (m: AnyMeasurement): m is RoiMeasurement =>
    m.kind === 'ellipse-roi' || m.kind === 'rect-roi';

  const renderMeasurement = (m: AnyMeasurement) => {
    // A4-19: colours come from the shared token module
    // (lib/annotationTokens.ts), never hardcoded hex; each kind also
    // carries a dash pattern and a short kind tag on its label, so
    // the kind is identifiable without colour.
    if (m.kind === 'distance') {
      const a = toCanvas(m.p1);
      const b = toCanvas(m.p2);
      if (!a || !b) return null;
      return (
        <g key={m.id}>
          <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={ANNOTATION_COLORS.distance} strokeWidth={1.5} strokeDasharray={ANNOTATION_DASH.distance} />
          <circle cx={a.x} cy={a.y} r={3} fill={ANNOTATION_COLORS.distance} />
          <circle cx={b.x} cy={b.y} r={3} fill={ANNOTATION_COLORS.distance} />
          <text x={(a.x + b.x) / 2 + 6} y={(a.y + b.y) / 2 - 6} fill={ANNOTATION_COLORS.distance} fontSize={13} fontWeight={700}>
            {ANNOTATION_KIND_TAG.distance} {distanceLabel(m)}
          </text>
        </g>
      );
    }
    if (m.kind === 'angle') {
      const v = toCanvas(m.vertex);
      const a = toCanvas(m.p1);
      const b = toCanvas(m.p2);
      if (!v || !a || !b) return null;
      return (
        <g key={m.id}>
          <line x1={v.x} y1={v.y} x2={a.x} y2={a.y} stroke={ANNOTATION_COLORS.angle} strokeWidth={1.5} strokeDasharray={ANNOTATION_DASH.angle} />
          <line x1={v.x} y1={v.y} x2={b.x} y2={b.y} stroke={ANNOTATION_COLORS.angle} strokeWidth={1.5} strokeDasharray={ANNOTATION_DASH.angle} />
          <circle cx={v.x} cy={v.y} r={3} fill={ANNOTATION_COLORS.angle} />
          <text x={v.x + 8} y={v.y - 8} fill={ANNOTATION_COLORS.angle} fontSize={13} fontWeight={700}>
            {ANNOTATION_KIND_TAG.angle} {m.valueDeg !== null ? `${m.valueDeg.toFixed(1)}°` : 'uncalibrated'}
          </text>
        </g>
      );
    }
    if (isRoiMeasurement(m)) {
      const a = toCanvas({ row: m.center.row - m.ry, col: m.center.col - m.rx });
      const b = toCanvas({ row: m.center.row + m.ry, col: m.center.col + m.rx });
      if (!a || !b) return null;
      const x = Math.min(a.x, b.x);
      const y = Math.min(a.y, b.y);
      const w = Math.abs(b.x - a.x);
      const h = Math.abs(b.y - a.y);
      const valueUnit = m.valueUnit ?? t(lang, 'valueUnitUnknown');
      const label = `mean ${m.mean.toFixed(0)} ${valueUnit} · SD ${m.stddev.toFixed(0)} ${valueUnit}`;
      return (
        <g key={m.id}>
          {m.kind === 'ellipse-roi' ? (
            <ellipse cx={x + w / 2} cy={y + h / 2} rx={w / 2} ry={h / 2} fill="none" stroke={ANNOTATION_COLORS.roi} strokeWidth={1.5} strokeDasharray={ANNOTATION_DASH.roi} />
          ) : (
            <rect x={x} y={y} width={w} height={h} fill="none" stroke={ANNOTATION_COLORS.roi} strokeWidth={1.5} strokeDasharray={ANNOTATION_DASH.roi} />
          )}
          <text x={x + 4} y={y - 6} fill={ANNOTATION_COLORS.roi} fontSize={13} fontWeight={700}>
            {ANNOTATION_KIND_TAG.roi} {label}
          </text>
        </g>
      );
    }
    if (m.kind === 'point') {
      const p = toCanvas(m.point);
      if (!p) return null;
      return (
        <g key={m.id}>
          <line x1={p.x - 7} y1={p.y} x2={p.x + 7} y2={p.y} stroke={ANNOTATION_COLORS.point} strokeWidth={1.5} />
          <line x1={p.x} y1={p.y - 7} x2={p.x} y2={p.y + 7} stroke={ANNOTATION_COLORS.point} strokeWidth={1.5} />
          <text x={p.x + 9} y={p.y - 6} fill={ANNOTATION_COLORS.point} fontSize={13} fontWeight={700}>
            {ANNOTATION_KIND_TAG.point}: {m.label}
          </text>
        </g>
      );
    }
    if (m.kind === 'cobb-angle') {
      const a1 = toCanvas(m.line1[0]);
      const b1 = toCanvas(m.line1[1]);
      const a2 = toCanvas(m.line2[0]);
      const b2 = toCanvas(m.line2[1]);
      if (!a1 || !b1 || !a2 || !b2) return null;
      const deg = m.valueDeg ?? m.valuePxDeg;
      return (
        <g key={m.id}>
          <line x1={a1.x} y1={a1.y} x2={b1.x} y2={b1.y} stroke={ANNOTATION_COLORS.angle} strokeWidth={1.5} />
          <line x1={a2.x} y1={a2.y} x2={b2.x} y2={b2.y} stroke={ANNOTATION_COLORS.angle} strokeWidth={1.5} />
          <line x1={(a1.x + b1.x) / 2} y1={(a1.y + b1.y) / 2} x2={(a2.x + b2.x) / 2} y2={(a2.y + b2.y) / 2} stroke={ANNOTATION_COLORS.angle} strokeWidth={1} strokeDasharray="3 3" />
          <text x={(a2.x + b2.x) / 2 + 8} y={(a2.y + b2.y) / 2 - 6} fill={ANNOTATION_COLORS.angle} fontSize={13} fontWeight={700}>
            Cobb {deg.toFixed(1)}°{m.calibrated ? '' : ' (px)'}
          </text>
        </g>
      );
    }
    if (m.kind === 'bidirectional') {
      const l1 = toCanvas(m.longAxis[0]);
      const l2 = toCanvas(m.longAxis[1]);
      const s1 = toCanvas(m.shortAxis[0]);
      const s2 = toCanvas(m.shortAxis[1]);
      if (!l1 || !l2 || !s1 || !s2) return null;
      const text =
        m.longMm !== null && m.shortMm !== null
          ? `${m.longMm.toFixed(1)}×${m.shortMm.toFixed(1)} mm`
          : `${m.longPx.toFixed(1)}×${m.shortPx.toFixed(1)} px`;
      return (
        <g key={m.id}>
          <line x1={l1.x} y1={l1.y} x2={l2.x} y2={l2.y} stroke={ANNOTATION_COLORS.bidirectional} strokeWidth={1.5} />
          <line x1={s1.x} y1={s1.y} x2={s2.x} y2={s2.y} stroke={ANNOTATION_COLORS.bidirectional} strokeWidth={1.5} strokeDasharray={ANNOTATION_DASH.bidirectional} />
          <text x={l2.x + 6} y={l2.y - 6} fill={ANNOTATION_COLORS.bidirectional} fontSize={13} fontWeight={700}>
            {ANNOTATION_KIND_TAG.bidirectional} {text}
          </text>
        </g>
      );
    }
    if (m.kind === 'polygon-roi' || m.kind === 'freehand-roi') {
      const pts = m.points.map(toCanvas).filter((p): p is { x: number; y: number } => p !== null);
      if (pts.length < 3) return null;
      const polyAttr = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
      const first = pts[0]!;
      const valueUnit = m.valueUnit ?? t(lang, 'valueUnitUnknown');
      const label = `mean ${m.mean.toFixed(0)} ${valueUnit} · SD ${m.stddev.toFixed(0)} ${valueUnit}`;
      return (
        <g key={m.id}>
          <polygon points={polyAttr} fill="none" stroke={ANNOTATION_COLORS.roi} strokeWidth={1.5} strokeDasharray={ANNOTATION_DASH.roi} />
          <text x={first.x + 6} y={first.y - 6} fill={ANNOTATION_COLORS.roi} fontSize={13} fontWeight={700}>
            {ANNOTATION_KIND_TAG.roi} {label}
          </text>
        </g>
      );
    }
    // text (the only remaining member after the guards above)
    if (m.kind === 'text') {
      const p = toCanvas(m.point);
      if (!p) return null;
      return (
        <g key={m.id}>
          <circle cx={p.x} cy={p.y} r={3} fill={ANNOTATION_COLORS.text} />
          <text x={p.x + 8} y={p.y - 6} fill={ANNOTATION_COLORS.text} fontSize={13} fontWeight={700}>
            {m.text}
          </text>
        </g>
      );
    }
    return null;
  };

  const pendingRectOverlay = () => {
    if (!pendingRect) return null;
    const a = toCanvas({ row: pendingRect.row0, col: pendingRect.col0 });
    const b = toCanvas({ row: pendingRect.row1, col: pendingRect.col1 });
    if (!a || !b) return null;
    const x = Math.min(a.x, b.x);
    const y = Math.min(a.y, b.y);
    const w = Math.abs(b.x - a.x);
    const h = Math.abs(b.y - a.y);
    return activeTool === 'roiEllipse' ? (
      <ellipse cx={x + w / 2} cy={y + h / 2} rx={w / 2} ry={h / 2} fill="none" stroke={ANNOTATION_COLORS.roi} strokeWidth={1.5} strokeDasharray="5 3" />
    ) : (
      <rect x={x} y={y} width={w} height={h} fill="none" stroke={ANNOTATION_COLORS.roi} strokeWidth={1.5} strokeDasharray="5 3" />
    );
  };

  /**
   * Milestone E — segment overlay: one SVG rect per run of mask
   * pixels in a row, positioned through toCanvas (pixel -> canvas),
   * so the overlay follows zoom / pan / rotate / flip exactly like
   * the measurement overlay. Runs (not one rect per pixel) keep the
   * node count low. A segment whose mask does not match the current
   * image size is skipped, never drawn misaligned.
   */
  const renderSegmentOverlay = (overlay: SegmentOverlaySlice) => {
    if (overlay.mask.length !== overlay.rows * overlay.cols) return null;
    const rects: React.ReactNode[] = [];
    for (let r = 0; r < overlay.rows; r++) {
      let c = 0;
      while (c < overlay.cols) {
        if (overlay.mask[r * overlay.cols + c] !== 1) {
          c += 1;
          continue;
        }
        const c0 = c;
        while (c < overlay.cols && overlay.mask[r * overlay.cols + c] === 1) c += 1;
        const c1 = c - 1;
        const a = toCanvas({ row: r - 0.5, col: c0 - 0.5 });
        const b = toCanvas({ row: r + 0.5, col: c1 + 0.5 });
        if (!a || !b) continue;
        rects.push(
          <rect
            key={`${overlay.id}-${r}-${c0}`}
            x={Math.min(a.x, b.x)}
            y={Math.min(a.y, b.y)}
            width={Math.abs(b.x - a.x)}
            height={Math.abs(b.y - a.y)}
            fill={overlay.color}
            fillOpacity={overlay.opacity}
            stroke="none"
          />,
        );
      }
    }
    return <g key={overlay.id}>{rects}</g>;
  };

  const computeScaleBar = (): { widthPx: number; label: string } | null => {
    if (!overlays.scaleIndicator || !calib.calibrated || !currentImage?.geometry) return null;
    const p0 = toCanvas({ row: 0, col: 0 });
    const p1 = toCanvas({ row: 0, col: 10 });
    if (!p0 || !p1) return null;
    const tenColCanvasPx = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    const colSpacing = currentImage.geometry.pixelSpacing[1];
    if (!(tenColCanvasPx > 0.1) || !(colSpacing > 0)) return null;
    const pxPerMm = tenColCanvasPx / (10 * colSpacing);
    for (const mm of [100, 50, 20, 10, 5]) {
      const widthPx = mm * pxPerMm;
      if (widthPx >= 40 && widthPx <= 120) {
        return { widthPx, label: `${mm} mm` };
      }
    }
    return { widthPx: Math.max(24, Math.min(120, 20 * pxPerMm)), label: '20 mm' };
  };
  const scaleBar = computeScaleBar();
  // P2 (v0.2.0) — the status pill shows the LIVE window (drag-driven
  // VOI from liveVoi) when one is pending, else the App prop.
  const displayVoi = liveVoi ?? voi;

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDropHighlight(false);
    const raw = e.dataTransfer.getData('application/x-viara-series');
    if (!raw) return;
    try {
      const { studyUID, seriesUID } = JSON.parse(raw) as {
        studyUID: string;
        seriesUID: string;
      };
      if (studyUID && seriesUID) onDropSeries(studyUID, seriesUID);
    } catch {
      /* not a series drag — ignore */
    }
  };

  // Wave 2 design pass — Figma slot header "01 / OSAMA": the number
  // comes from the slotLabel prop ("Viewport N" — the prop itself is
  // unchanged so harnesses and the empty-state check keep working),
  // the series name from the current image (studyInfo overlay gate).
  // A non-numeric label ("Prior study") renders as-is.
  const slotNumMatch = slotLabel.match(/(\d+)/);
  const slotNumber = slotNumMatch ? slotNumMatch[1]!.padStart(2, '0') : slotLabel;
  const slotSeriesName =
    overlays.studyInfo && currentImage
      ? (currentImage.seriesDescription ?? currentImage.modality ?? 'Series')
      : null;
  // Wave 2 design pass — per-viewport cine transport (Design 1):
  // skip wraps like the cine engine itself
  // ((currentIndex + 1) % n in the cine effect above).
  const stepFrame = (delta: number) => {
    const n = imageIds.length;
    if (n < 2) return;
    const next = (clampedIndex + delta + n) % n;
    setFrameRangeNotice(null);
    onFrameChange(next, images[next] ?? null);
  };

  return (
    <div
      ref={columnRef}
      className={`viewport-column${active ? ' viewport-active' : ''}`}
      onClick={onActivate}
      onDragOver={(e) => {
        e.preventDefault();
        setDropHighlight(true);
      }}
      onDragLeave={() => setDropHighlight(false)}
      onDrop={onDrop}
      data-drop-highlight={dropHighlight ? 'true' : undefined}
      role="button"
      tabIndex={0}
      aria-label={`Viewport ${slotLabel}${active ? ` ${t(lang, 'vpActive')}` : ''}`}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onActivate();
      }}
    >
      <div className="viewport-slot-label">
        <span className="slot-num">{slotNumber}</span>
        {slotSeriesName && (
          <>
            <span className="slot-sep">/</span>
            <span className="slot-name ltr">{slotSeriesName}</span>
          </>
        )}
        {active && <span className="active-tag">ACTIVE</span>}
        {overlays.patientInfo && currentImage?.patientName && (
          <span className="slot-patient ltr" title={currentImage.patientID ?? ''}>
            {currentImage.patientName}
          </span>
        )}
        {onToggleFullscreen && (
          <button
            type="button"
            className="viewport-fullscreen-btn"
            aria-label={fullscreen ? 'Restore grid' : 'Maximize viewport'}
            title={fullscreen ? 'Restore viewport grid (F)' : 'Maximize viewport (F)'}
            onClick={(e) => {
              e.stopPropagation();
              onToggleFullscreen();
            }}
          >
            <Icon name={fullscreen ? 'minimize' : 'maximize'} size={13} />
          </button>
        )}
      </div>
      <div
        className="viewport-wrap"
        data-viewport-id={viewportId}
        data-viewport-occupied={currentImage ? 'true' : 'false'}
      >
        <div
          ref={elementRef}
          className="viewport-element"
          data-viewport-id={viewportId}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onDoubleClick={handleDoubleClick}
          onPointerLeave={handlePointerLeave}
        />
        <svg
          key={renderTick}
          className="measure-overlay"
          width="100%"
          height="100%"
          aria-hidden="true"
        >
          {visibleMeasurements.map(renderMeasurement)}
          {(segmentOverlays ?? []).map(renderSegmentOverlay)}
          {pendingRectOverlay()}
          {pendingFreehand.length > 1 && (
            <polyline
              points={pendingFreehand
                .map((p) => toCanvas(p))
                .filter((c): c is { x: number; y: number } => c !== null)
                .map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`)
                .join(' ')}
              fill="none"
              stroke={ANNOTATION_COLORS.roi}
              strokeWidth={1.5}
              strokeDasharray="4 2"
            />
          )}
          {activeTool === 'roiPolygon' && pendingPoints.length > 1 && (
            <polyline
              points={pendingPoints
                .map((p) => toCanvas(p))
                .filter((c): c is { x: number; y: number } => c !== null)
                .map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`)
                .join(' ')}
              fill="none"
              stroke={ANNOTATION_COLORS.roi}
              strokeWidth={1.5}
              strokeDasharray="4 2"
            />
          )}
          {pendingPoints.map((p, i) => {
            const c = toCanvas(p);
            if (!c) return null;
            return (
              <circle
                key={`pending-${i}`}
                cx={c.x}
                cy={c.y}
                r={4}
                fill="none"
                stroke={ANNOTATION_COLORS.distance}
                strokeWidth={1.5}
              />
            );
          })}
          {probeReadout && (
            <g>
              <line
                x1={probeReadout.canvasX - 6}
                y1={probeReadout.canvasY}
                x2={probeReadout.canvasX + 6}
                y2={probeReadout.canvasY}
                stroke="#00e5ff"
                strokeWidth={1}
              />
              <line
                x1={probeReadout.canvasX}
                y1={probeReadout.canvasY - 6}
                x2={probeReadout.canvasX}
                y2={probeReadout.canvasY + 6}
                stroke="#00e5ff"
                strokeWidth={1}
              />
            </g>
          )}
        </svg>
        {probeReadout && (
          <div
            className="probe-hud ltr"
            data-testid="pixel-probe-readout"
            style={{
              position: 'absolute',
              left: Math.max(8, probeReadout.canvasX + 12),
              top: Math.max(8, probeReadout.canvasY - 28),
              background: 'rgba(10, 14, 20, 0.88)',
              border: '1px solid #30363d',
              color: '#e6edf3',
              fontSize: 11,
              padding: '2px 6px',
              borderRadius: 4,
              pointerEvents: 'none',
            }}
          >
            {probeReadout.rgb
              ? `(${probeReadout.row},${probeReadout.col}) RGB(${probeReadout.rgb[0]}, ${probeReadout.rgb[1]}, ${probeReadout.rgb[2]})`
              : `(${probeReadout.row},${probeReadout.col}) ${probeReadout.value.toFixed(1)} ${probeReadout.unit}`}
          </div>
        )}
        {activeTool === 'magnify' && magnifyPos && (
          <canvas
            ref={magnifyCanvasRef}
            width={132}
            height={132}
            data-testid="magnify-lens"
            style={{
              position: 'absolute',
              left: Math.max(4, magnifyPos.x - 66),
              top: Math.max(4, magnifyPos.y - 66),
              width: 132,
              height: 132,
              borderRadius: '50%',
              border: '2px solid #58a6ff',
              boxShadow: '0 4px 16px rgba(0,0,0,0.65)',
              pointerEvents: 'none',
              background: '#000',
            }}
          />
        )}
        {scaleBar && (
          <div
            className="scale-indicator ltr"
            data-testid="scale-indicator"
            style={{
              position: 'absolute',
              left: 12,
              bottom: 8,
              pointerEvents: 'none',
              color: '#e6edf3',
              fontSize: 10,
              fontFamily: 'monospace',
            }}
          >
            <div
              style={{
                width: scaleBar.widthPx,
                height: 6,
                borderLeft: '2px solid var(--accent)',
                borderRight: '2px solid var(--accent)',
                borderBottom: '2px solid var(--accent)',
              }}
            />
            <div>{scaleBar.label}</div>
          </div>
        )}
        {overlays.orientationMarkers && (
          markers ? (
            <>
              <span className="orientation-marker om-top">{markers.top}</span>
              <span className="orientation-marker om-bottom">{markers.bottom}</span>
              <span className="orientation-marker om-left">{markers.left}</span>
              <span className="orientation-marker om-right">{markers.right}</span>
            </>
          ) : (
            currentImage && (
              <span className="orientation-marker om-top">{t(lang, 'vpOrientationUnknown')}</span>
            )
          )
        )}
        {imageIds.length > 0 && !initError && (overlays.sliceInfo || overlays.windowLevel) && (
          <div className="viewport-status ltr">
            {overlays.sliceInfo && `${t(lang, 'vpSlice')} ${clampedIndex + 1} / ${imageIds.length}`}
            {overlays.sliceInfo && overlays.windowLevel && '  ·  '}
            {overlays.windowLevel && `WW ${displayVoi.windowWidth} / WL ${displayVoi.windowCenter}`}
            {invert ? `  ·  ${t(lang, 'vpInverted')}` : ''}
            {cinePlaying ? `  ·  ${tf(lang, 'vpCine', { fps: cineFps })}` : ''}
          </div>
        )}
        {imageIds.length === 0 && !initError && (
          <div className="viewport-empty">
            {slotLabel === '1' || slotLabel === 'Viewport 1' ? (
              <div className="viewport-empty-card">
                <Icon name="stack" size={26} />
                <strong>{t(lang, 'vpNoSeries')}</strong>
                <span>
                  {t(lang, 'vpDropHint')}
                </span>
                <div className="viewport-empty-keys">
                  <kbd>1–9</kbd> {t(lang, 'vpToolsWord')} · <kbd>F</kbd> {t(lang, 'vpFullscreenWord')} · <kbd>M</kbd> MPR · <kbd>Space</kbd> {t(lang, 'vpCineWord')}
                </div>
              </div>
            ) : (
              <span className="viewport-empty-subtle">
                {slotLabel} — select or drop a series
              </span>
            )}
          </div>
        )}
        {initError && (
          <div className="viewport-empty">
            <div className="viewport-error">{initError}</div>
          </div>
        )}
        {/* A5-08 — WebGL context lost: explicit message + recovery
            (re-initialise the rendering engine, or reload the
            viewer). The banner clears only when the context really
            is back (restore event, or a successful re-initialise). */}
        {contextLost && (
          <div className="viewport-empty" data-testid="context-loss-banner">
            <div className="viewport-error" role="alert">
              {t(lang, 'vpContextLost')}
            </div>
            <div>
              <button
                type="button"
                onClick={() => {
                  reinitialiseRendering();
                }}
              >
                {t(lang, 'vpReinit')}
              </button>{' '}
              <button type="button" onClick={() => window.location.reload()}>
                {t(lang, 'vpReloadViewer')}
              </button>
            </div>
            <div>{t(lang, 'vpContextLostHint')}</div>
          </div>
        )}
      </div>
      {/* Phase 4 (T3): ONE combined bottom strip — the old framebar
          (39 px) + measure-readout (32 px) stacked to 71 px of chrome
          under every loaded viewport. The frame controls, the live
          measurement/tool hint, the uncalibrated notice and the Key
          image button now share a single ~28 px row; the readout text
          truncates instead of pushing the frame controls. All
          aria-labels, testids and callbacks are unchanged. */}
      {imageIds.length > 0 && (
      <div className="viewport-framebar measure-readout viewport-bottombar">
        <label className="vb-frame">
          {/* Wave 2 design pass — the "Frame"/"Slice" word is dropped
              here: the top-left pill already reads "Slice 1 / 5" and
              the number below says the same, so the word only cost
              30 px the cine transport now needs. The input keeps its
              "Frame slider" aria-label. */}
          <input
            type="range"
            min={0}
            max={Math.max(0, imageIds.length - 1)}
            value={clampedIndex}
            disabled={imageIds.length === 0}
            aria-label={tf(lang, 'vpFrameSliderAria', { slot: slotLabel })}
            onChange={(e) => {
              const idx = Number(e.target.value);
              if (Number.isFinite(idx)) {
                setFrameRangeNotice(null);
                onFrameChange(idx, images[idx] ?? null);
              }
            }}
            onClick={(e) => e.stopPropagation()}
          />
        </label>
        <label className="vb-framenum">
          <input
            type="number"
            min={1}
            max={imageIds.length}
            value={imageIds.length === 0 ? '' : clampedIndex + 1}
            disabled={imageIds.length === 0}
            aria-label={tf(lang, 'vpFrameNumberAria', { slot: slotLabel })}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v)) {
                // A5-07 / PERF-009: an out-of-range frame number
                // clamps AND says so, naming the valid range — the
                // old code clamped silently and the user could not
                // tell the jump was refused. The input is controlled
                // by clampedIndex + 1, so it re-renders to the
                // clamped value as well.
                if (v < 1 || v > imageIds.length) {
                  const clamped = Math.max(1, Math.min(imageIds.length, v));
                  setFrameRangeNotice(
                    tf(lang, 'vpFrameOutOfRange', { v, n: imageIds.length, c: clamped }),
                  );
                  onFrameChange(clamped - 1, images[clamped - 1] ?? null);
                } else {
                  setFrameRangeNotice(null);
                  onFrameChange(v - 1, images[v - 1] ?? null);
                }
              }
            }}
            onClick={(e) => e.stopPropagation()}
          />
          <span className="ltr">/ {imageIds.length}</span>
        </label>
        {/* Wave 2 design pass — Design 1 borrowing: per-viewport cine
            transport, wired to the real per-slot cine engine (play /
            pause toggles this slot's cinePlaying via onCineToggle;
            skip steps the frame and wraps like the engine). Rendered
            only when the parent wires onCineToggle — the patient
            shell and the prior viewport do not, so they keep their
            existing bottom bar. */}
        {onCineToggle && (
          <span className="vb-cine" role="group" aria-label={t(lang, 'cineLabel')}>
            <button
              type="button"
              className={cinePlaying ? 'vb-cine-playing' : ''}
              onClick={(e) => {
                e.stopPropagation();
                onCineToggle();
              }}
              disabled={imageIds.length < 2}
              title={cinePlaying ? t(lang, 'vpCinePause') : t(lang, 'vpCinePlay')}
              aria-label={cinePlaying ? t(lang, 'vpCinePause') : t(lang, 'vpCinePlay')}
            >
              <Icon name={cinePlaying ? 'pause' : 'play'} size={13} />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                stepFrame(-1);
              }}
              disabled={imageIds.length < 2}
              title={t(lang, 'vpCinePrevFrame')}
              aria-label={t(lang, 'vpCinePrevFrame')}
            >
              <Icon name="chevronLeft" size={13} />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                stepFrame(1);
              }}
              disabled={imageIds.length < 2}
              title={t(lang, 'vpCineNextFrame')}
              aria-label={t(lang, 'vpCineNextFrame')}
            >
              <Icon name="chevronRight" size={13} />
            </button>
          </span>
        )}
        {frameRangeNotice && (
          <span className="frame-range-notice" role="status">
            {frameRangeNotice}
          </span>
        )}
        <span className="vb-readout">
          {roiNotice ? (
            <span className="uncalibrated">{roiNotice}</span>
          ) : latestSummary() ? (
            <span className="value ltr">{latestSummary()}</span>
          ) : (
            <span className="hint">{toolHint()}</span>
          )}
          {!calib.calibrated && currentImage && (
            <span className="uncalibrated"> · {t(lang, 'vpUncalibrated')}</span>
          )}
        </span>
        {onBookmarkKeyImage && currentImage && (
          <button
            className="key-image-btn"
            onClick={(e) => {
              e.stopPropagation();
              onBookmarkKeyImage();
            }}
            disabled={isKeyImage}
            title={
              isKeyImage
                ? t(lang, 'vpKeyImageDoneTitle')
                : t(lang, 'vpKeyImageTitle')
            }
          >
            <Icon name={isKeyImage ? 'starFilled' : 'star'} />
            <span>{t(lang, 'vpKeyImage')}</span>
          </button>
        )}
      </div>
      )}
      {imageIds.length === 0 && (
        <div
          className="viewport-framebar measure-readout viewport-bottombar viewport-bottombar-empty"
          aria-hidden="true"
        />
      )}
    </div>
  );
}
