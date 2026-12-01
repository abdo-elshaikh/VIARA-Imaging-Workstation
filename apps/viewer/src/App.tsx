import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  cache as cornerstoneCache,
  imageLoader,
} from '@cornerstonejs/core';
import Viewport, {
  type ActiveTool,
  type StoredMeasurement,
  type SegmentOverlaySlice,
  type ViewportCaptureMode,
  type Voi,
} from './components/Viewport';
import MprView, { type MprRefusal } from './components/MprView';
import Toolbar, { LAYOUTS, type LayoutId, type ViewMode } from './components/Toolbar';
import Icon from './components/Icon';
import StudyBrowser from './components/StudyBrowser';
import MetadataPanel from './components/MetadataPanel';
import MeasurementPanel from './components/MeasurementPanel';
import SegmentationPanel, { segmentColor } from './components/SegmentationPanel';
import RegistrationPanel, {
  type RegistrationArming,
  type SeriesOption,
} from './components/RegistrationPanel';
import DicomWebSettings, { type OpenStudyOptions } from './components/DicomWebSettings';
import ErrorBoundary from './components/ErrorBoundary';
import {
  ensureCornerstoneInitialized,
  getSharedRenderingEngine,
  toolGroupIdForSlot,
  viewportIdForSlot,
} from './lib/cornerstone';
import {
  checkImportBatch,
  decodedPixelCountError,
  formatGiB,
  groupIntoStudies,
  MAX_IMPORT_BATCH_BYTES,
  mergeStudies,
  parseDicomFile,
  photometricInvertDefault,
  MISSING_SERIES_UID,
  MISSING_STUDY_UID,
  type ParsedDicom,
  type Study,
} from './lib/dicom';
import {
  discardLaunchToken,
  hasLaunchParams,
  isStudyInScope,
  parseLaunch,
  partitionStudiesByScope,
  readCsrfTokenFromCookie,
  settleLaunchAttempt,
  startLaunchRenewalLoop,
  storeLaunchToken,
  viewerRenewUrlFromDicomWebBase,
  type LaunchErrorCode,
  type LaunchRequest,
} from './lib/launch';
import { verifyNoMixing } from './lib/isolation';
import { closeAllStudies, closeStudy, createImageCache } from './lib/cleanup';
import { parseFilesWithProgress } from './lib/importPipeline';
import { purgeLoaderCaches, removeFileManagerEntries } from './lib/loaderCache';
import {
  createUndoStack,
  pushHistory,
  redo as redoHistory,
  undo as undoHistory,
  type UndoStack,
} from './lib/history';
import {
  emptyStudyData,
  exportToJson,
  fromPersistedMeasurement,
  fromPersistedRegistration,
  fromPersistedSegment,
  getPersistenceStore,
  importFromJson,
  mergeStudyData,
  toPersistedMeasurement,
  toPersistedRegistration,
  toPersistedSegment,
  type KeyImage,
  type RegistrationRecord,
  type SegmentRecord,
  type StudyPersistenceData,
} from './lib/persistence';
import {
  brushStroke,
  regionGrow,
  segmentStats,
  thresholdSegment,
} from './lib/segmentation';
import {
  checkFrameOfReference,
  computeRigidTransform,
} from './lib/registration';
import {
  validateSeriesGeometry,
  type Volume,
  type VolumeImageInput,
} from './lib/volume';
import { slicePosition, type PixelCoord, type Vec3 } from './lib/geometry';
import {
  getLaunchUserId,
  recordAuditEvent,
  resolveAuditStore,
  type AuditEventType,
} from './lib/audit';

// Milestone F — clinical workflow + performance hardening.
// hanging.ts / sync.ts / cache.ts / export.ts are pure modules with
// their own Vitest suites; the components are presentational. See the
// F integration notes in PROJECT_EXECUTION_STATE.md.
import {
  DEFAULT_PROTOCOL_ID,
  getProtocolById,
  listProtocols,
  resolveProtocol,
} from './lib/hanging';
import ComparisonView from './components/ComparisonView';
import ExportPanel from './components/ExportPanel';
import {
  applyLinkedWindow,
  canCompare,
  linkedSliceIndex,
  syncEligibility,
  type SyncEligibility,
} from './lib/sync';
import {
  createMemoryByteStore,
  decodedImageBytes,
  isLoadStale,
  LruImageCache,
  measuredImageBytes,
  PrefetchPlanner,
} from './lib/cache';
import {
  buildExportMetadata,
  canExport,
  embedPngTextChunks,
  exportLabel,
  exportMetadataEntries,
} from './lib/export';
import { mapPixelToDisplay, WINDOW_PRESETS } from './lib/windowing';
import {
  allPresets,
  loadPreferences,
  savePreferences,
  type ViewerPreferences,
} from './lib/preferences';
import { MEASUREMENT_TOOLS, toolForKey } from './lib/shortcuts';
import AuditLog from './components/AuditLog';
import PreferencesPanel from './components/PreferencesPanel';
import ViewportContextMenu, { type ContextMenuAction } from './components/ViewportContextMenu';

// Three-mode phase (M1/M2/M3/M5): mode system + guard, entry timing,
// desktop-shell bridge, entry states, patient shell.
import {
  guardAction,
  MODE_CAPABILITIES,
  MODE_LABELS,
  resolveMode,
  type ViewerMode,
} from './lib/modes';
import { loadRuntimeConfig, resolveLaunchBaseUrl, type RuntimeConfig } from './lib/runtimeConfig';
import { clearSettingsToken, clearStoredBaseUrl, type DicomWebError, type DicomWebStudy } from './lib/dicomweb';
import { fetchStudyFiles } from './lib/launchFetch';
import {
  publishEntryTiming,
  recordFirstPaint,
  recordMount,
} from './lib/entryTiming';
import {
  desktopFilesToFiles,
  getDesktopBridge,
} from './lib/desktopBridge';
import EntryState from './components/EntryState';
import PatientView, { type PatientTool } from './components/PatientView';

const DEFAULT_VOI: Voi = { windowWidth: 400, windowCenter: 40 };

interface SlotAssignment {
  studyUID: string;
  seriesUID: string;
}

interface SlotState {
  voi: Voi;
  invert: boolean;
  cinePlaying: boolean;
  cineFps: number;
  frameIndex: number;
}

function defaultSlotState(voi: Voi = DEFAULT_VOI): SlotState {
  return { voi, invert: false, cinePlaying: false, cineFps: 8, frameIndex: 0 };
}

function layoutSlots(layout: LayoutId): number {
  return LAYOUTS.find((l) => l.id === layout)?.slots ?? 1;
}

function layoutColumns(layout: LayoutId): number {
  return LAYOUTS.find((l) => l.id === layout)?.columns ?? 1;
}

/**
 * Milestone C1 — debounce for persistence writes: measurements and
 * key images are saved 500 ms after the last change, so a burst of
 * annotations (several ROIs drawn in quick succession) costs one
 * write per study instead of one write per click. Recorded here and
 * in the README's persistence section.
 */
const SAVE_DEBOUNCE_MS = 500;

/**
 * PERF-004 — prefetch settle delay: a frame change schedules a
 * prefetch this far out; a further frame change inside the window
 * replaces the timer, so only the settled frame prefetches.
 * 400 ms, not 150 ms: the first attempt used 150 ms and still grew
 * +20 images for 10 rapid fills in the headless check, because a
 * fill + event dispatch takes ~150–250 ms in the harness (and real
 * rapid wheel scrolling arrives every ~16–100 ms) — the timer fired
 * between fills while the slot still read the transient frame, so
 * the settle check passed spuriously. 400 ms exceeds the
 * inter-arrival time of rapid navigation, so a transient prefetch
 * can only fire after the user actually stops.
 */
const PREFETCH_SETTLE_MS = 400;

/**
 * C4 — one-line human summary of a measurement for audit details.
 * Calibrated values are shown when present; uncalibrated state is
 * explicit (never silently presented as calibrated).
 *
 * SEC-02 (remediation 2026-12-01): free text NEVER goes in here.
 * Point labels and text annotations are user-typed free text — a
 * bare passphrase typed as a label used to land verbatim in the
 * audit log (and its JSON export), because the redactor can only
 * recognise labelled / token-shaped credentials. The summary now
 * carries the measurement id + kind + numeric value only; the label
 * text itself is never written to the audit log.
 */
function measurementSummary(m: StoredMeasurement): string {
  switch (m.kind) {
    case 'distance':
      return m.valueMm !== null
        ? `distance ${m.id} ${m.valueMm.toFixed(1)} mm`
        : `distance ${m.id} ${m.valuePx.toFixed(1)} px (uncalibrated)`;
    case 'angle':
      return m.valueDeg !== null
        ? `angle ${m.id} ${m.valueDeg.toFixed(1)}°`
        : `angle ${m.id} (uncalibrated)`;
    case 'ellipse-roi':
    case 'rect-roi':
      return `${m.kind === 'ellipse-roi' ? 'ellipse' : 'rect'} ROI ${m.id} mean ${m.mean.toFixed(1)} HU, n=${m.count}`;
    case 'point':
      return `point ${m.id}`;
    case 'text':
      return `text ${m.id}`;
  }
}

/**
 * Build one persistence record per study UID from the App's live
 * state. The UID set is the union of open studies and studies
 * referenced by measurements / key images / segments / registrations,
 * so imported JSON for a study whose images are not currently open is
 * still saved (and re-exported) instead of being dropped. Geometry is
 * looked up per imageId so the persisted record can carry the
 * patient-space snapshot (see persistence.ts); images without geometry
 * simply store pixel coordinates alone.
 */
function groupStateForPersistence(
  studies: Study[],
  measurements: StoredMeasurement[],
  keyImages: KeyImage[],
  segments: SegmentRecord[],
  registrations: RegistrationRecord[],
): StudyPersistenceData[] {
  const geometryByImageId = new Map<string, ParsedDicom['geometry']>();
  for (const study of studies) {
    for (const series of study.series) {
      for (const img of series.images) {
        geometryByImageId.set(img.imageId, img.geometry);
      }
    }
  }
  const uids = new Set<string>();
  for (const s of studies) uids.add(s.studyInstanceUID);
  for (const m of measurements) uids.add(m.studyInstanceUID);
  for (const k of keyImages) uids.add(k.studyInstanceUID);
  for (const s of segments) uids.add(s.studyInstanceUID);
  for (const r of registrations) uids.add(r.studyInstanceUID);
  return [...uids].map((uid) => {
    const record = emptyStudyData(uid);
    record.measurements = measurements
      .filter((m) => m.studyInstanceUID === uid)
      .map((m) => toPersistedMeasurement(m, geometryByImageId.get(m.imageId) ?? null));
    record.keyImages = keyImages.filter((k) => k.studyInstanceUID === uid);
    record.segments = segments
      .filter((s) => s.studyInstanceUID === uid)
      .map((s) => toPersistedSegment(s));
    record.registrations = registrations
      .filter((r) => r.studyInstanceUID === uid)
      .map((r) => toPersistedRegistration(r));
    record.updatedAt = new Date().toISOString();
    return record;
  });
}

export default function App() {
  const [ready, setReady] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);
  /**
   * Three-mode phase (M1): the viewer mode — 'web' | 'desktop' |
   * 'patient'. B-12 remediation (2026-12-01): the URL `?mode=` is
   * resolved SYNCHRONOUSLY in the initial state (no 'web' interim
   * state on the URL path), and the runtime-config level resolves
   * before any persistence load or saved-record merge (see
   * `modeResolved` below) — a config-driven patient mode can never
   * again load staff records while the mode still reads 'web'.
   * modeRef mirrors it for stable callbacks (recordAudit,
   * persistence guards) that must not re-subscribe on every mode change.
   */
  const [mode, setMode] = useState<ViewerMode>(() =>
    resolveMode({
      urlParam: new URLSearchParams(window.location.search).get('mode'),
      runtimeConfig: null,
      buildDefault: 'web',
    }),
  );
  const modeRef = useRef<ViewerMode>(mode);
  /**
   * B-12: true once the runtime config load has settled and the
   * effective mode is final (URL > config > default). Persistence
   * load and the saved-record merge in importFiles are gated on this
   * — they must never run while the mode is still unresolved.
   */
  const [modeResolved, setModeResolved] = useState(false);
  const modeResolvedRef = useRef(false);
  /**
   * Three-mode phase (M4): the runtime config loaded by the mode
   * effect, and whether that load has settled. The patient launch
   * auto-fetch waits for it so a not-yet-loaded config.json is never
   * mistaken for "no endpoint configured".
   */
  const [runtimeConfig, setRuntimeConfig] = useState<RuntimeConfig>({});
  const [runtimeConfigReady, setRuntimeConfigReady] = useState(false);
  /** Three-mode phase (M4): patient launch fetch state (visible in PatientView). */
  const [patientLoading, setPatientLoading] = useState(false);
  const [patientLoadError, setPatientLoadError] = useState<string | null>(null);
  /** A3-14 — aborts the in-flight patient launch fetch (Cancel button). */
  const launchFetchAbortRef = useRef<AbortController | null>(null);
  /**
   * A3-14 — re-attempt counter for the patient launch fetch: the
   * "Try again" button after a cancelled/failed load resets the
   * once-per-study guard and bumps this, re-running the effect.
   */
  const [patientLoadAttempt, setPatientLoadAttempt] = useState(0);
  const [studies, setStudies] = useState<Study[]>([]);
  const [layout, setLayout] = useState<LayoutId>('1x1');
  /** Milestone D: 'stack' (2D viewports) or 'mpr' (MPR + 3D). */
  const [viewMode, setViewMode] = useState<ViewMode>('stack');
  /**
   * Last MPR geometry refusal (D2): the explicit volume.ts error code
   * + message. Shown as a banner in stack mode; the viewer stays in
   * stack mode and no volume is built.
   */
  const [mprRefusal, setMprRefusal] = useState<MprRefusal | null>(null);
  /**
   * H1/G3-3 — last out-of-scope assignment refusal in launched mode:
   * the refused study UID. Shown as a banner (next to the MPR refusal)
   * and audited as an `error` event. `lastScopeRefusalRef` dedups:
   * repeated refusals of the same study while the banner is shown
   * write one audit event only (no log spam from repeated clicks);
   * dismissing the banner (or a later successful assignment) re-arms it.
   */
  const [scopeRefusal, setScopeRefusal] = useState<string | null>(null);
  const lastScopeRefusalRef = useRef<string | null>(null);

  // ---- Milestone F1 — hanging protocol ----------------------------------
  /** Session override protocol id; null = resolve from the study's modality. */
  const [protocolId, setProtocolId] = useState<string | null>(null);
  // ---- Milestone F2/F3 — comparison + sync ------------------------------
  const [compareMode, setCompareMode] = useState(false);
  const [currentStudyUID, setCurrentStudyUID] = useState<string | null>(null);
  const [priorStudyUID, setPriorStudyUID] = useState<string | null>(null);
  const [linkScroll, setLinkScroll] = useState(false);
  const [linkWindow, setLinkWindow] = useState(false);
  const [compareRefusal, setCompareRefusal] = useState<string | null>(null);
  const [priorAssignment, setPriorAssignment] = useState<SlotAssignment | null>(null);
  const [priorState, setPriorState] = useState<SlotState>(defaultSlotState());
  // ---- Milestone F4 — LRU cache / prefetch / stale loads ----------------
  const lruCacheRef = useRef<LruImageCache | null>(null);
  if (lruCacheRef.current === null) {
    lruCacheRef.current = new LruImageCache(createMemoryByteStore());
  }
  const [cacheStatus, setCacheStatus] = useState<string>('');
  const loadTokenRef = useRef(0);
  // ---- Milestone F5 — PNG export ----------------------------------------
  const [exportError, setExportError] = useState<string | null>(null);
  const [activeSlot, setActiveSlot] = useState(0);
  const [slotAssignments, setSlotAssignments] = useState<(SlotAssignment | null)[]>([null]);
  const [slotStates, setSlotStates] = useState<SlotState[]>([defaultSlotState()]);
  /**
   * All measurements, owned by App and keyed by imageId (each record
   * carries its imageId + study/series/SOP UIDs + frameNumber). Layout
   * switches only re-render viewports, so measurements survive them.
   */
  const [measurements, setMeasurements] = useState<StoredMeasurement[]>([]);
  /**
   * Undo/redo for annotation actions (C2): a snapshot stack over the
   * whole measurements list (pure functions in lib/history.ts).
   * Every panel/viewport mutation of measurements goes through
   * `applyMeasurementChange`, which pushes the new list; undo/redo
   * swap `measurements` back to the stored snapshot. Study close and
   * new import reset the stack (they are not annotation actions).
   */
  const [measureHistory, setMeasureHistory] = useState<UndoStack<StoredMeasurement[]>>(() =>
    createUndoStack<StoredMeasurement[]>([]),
  );
  /** Key-image bookmarks for all open studies (C3). */
  const [keyImages, setKeyImages] = useState<KeyImage[]>([]);
  /**
   * Milestone E — segments (per study, keyed by study UID on the
   * record) and their undo stack. The stack snapshots the whole
   * segments list (same pattern as measurements in lib/history.ts):
   * create / delete / brush push a snapshot; visibility / opacity /
   * rename do not (display-only, not undoable actions).
   */
  const [segments, setSegments] = useState<SegmentRecord[]>([]);
  const [segmentHistory, setSegmentHistory] = useState<UndoStack<SegmentRecord[]>>(() =>
    createUndoStack<SegmentRecord[]>([]),
  );
  const [activeSegmentId, setActiveSegmentId] = useState<string | null>(null);
  const [segmentError, setSegmentError] = useState<string | null>(null);
  const [segmentBusy, setSegmentBusy] = useState(false);
  /** Brush arming (E2): null = not armed; radius in mm. */
  const [brushMode, setBrushMode] = useState<'add' | 'erase' | null>(null);
  const [brushRadiusMm, setBrushRadiusMm] = useState(3);
  /**
   * Milestone E — registrations (one record per source/target series
   * pair) and the current pair selection. Landmark picking is armed
   * through `regArming`; the pending source point of the pair being
   * picked lives in a ref (the panel only needs the arming state).
   */
  const [registrations, setRegistrations] = useState<RegistrationRecord[]>([]);
  const [regSelection, setRegSelection] = useState<{
    sourceStudyUID: string | null;
    sourceSeriesUID: string | null;
    targetStudyUID: string | null;
    targetSeriesUID: string | null;
  }>({ sourceStudyUID: null, sourceSeriesUID: null, targetStudyUID: null, targetSeriesUID: null });
  const [regArming, setRegArming] = useState<RegistrationArming>('idle');
  const regPendingSourceRef = useRef<Vec3 | null>(null);
  /** Fusion blend (0–1) + visibility + built volumes. */
  const [regBlend, setRegBlend] = useState(0.5);
  const [regShowFusion, setRegShowFusion] = useState(false);
  const [fusionVolumes, setFusionVolumes] = useState<{
    fixed: Volume;
    moving: Volume;
    sliceIndex: number;
  } | null>(null);
  const [fusionBusy, setFusionBusy] = useState(false);
  // Refs mirroring live state, so the mount-load effect (empty deps)
  // can merge late-arriving saved records into already-imported studies.
  const studiesRef = useRef(studies);
  studiesRef.current = studies;
  const measurementsRef = useRef(measurements);
  measurementsRef.current = measurements;
  const keyImagesRef = useRef(keyImages);
  keyImagesRef.current = keyImages;
  const segmentsRef = useRef(segments);
  segmentsRef.current = segments;
  const registrationsRef = useRef(registrations);
  registrationsRef.current = registrations;
  const regSelectionRef = useRef(regSelection);
  regSelectionRef.current = regSelection;

  // Milestone F4/F3: slot state/assignment mirrors so the stable
  // prefetch and linked-scroll callbacks always read the current
  // values without re-subscribing the Viewport tool groups.
  const slotAssignmentsRef = useRef(slotAssignments);
  slotAssignmentsRef.current = slotAssignments;
  const slotStatesRef = useRef(slotStates);
  slotStatesRef.current = slotStates;
  const priorAssignmentRef = useRef(priorAssignment);
  priorAssignmentRef.current = priorAssignment;
  const activeSegmentIdRef = useRef(activeSegmentId);
  activeSegmentIdRef.current = activeSegmentId;
  /**
   * Validated volumes, keyed `studyUID|seriesUID` (E1/E3): built
   * on demand from the already-rescaled (HU) pixels via
   * imageLoader.loadImage / the Cornerstone cache, validated with
   * volume.ts first. A failed build caches its error so the panel
   * can show it without rebuilding on every click.
   */
  const volumeCacheRef = useRef(
    new Map<string, { volume: Volume | null; error: string | null }>(),
  );
  // Persistence (C1): records loaded from storage on mount, keyed by
  // study UID; merged into state when that study's files are imported.
  const persistedRef = useRef(new Map<string, StudyPersistenceData>());
  const persistenceLoadedRef = useRef(false);
  const [persistenceBackend, setPersistenceBackend] = useState<string>('…');
  const [persistenceStatus, setPersistenceStatus] = useState<string | null>(null);
  const [persistenceError, setPersistenceError] = useState<string | null>(null);
  /**
   * C4 — last audit-write failure, if any. Audit failure must be
   * VISIBLE, not silent: recordAudit sets this and it renders as a
   * banner in the inspector next to the audit log.
   */
  const [auditError, setAuditError] = useState<string | null>(null);
  const [activeTool, setActiveTool] = useState<ActiveTool>('windowlevel');
  const activeToolRef = useRef<ActiveTool>('windowlevel');
  activeToolRef.current = activeTool;
  /**
   * A4-02 — the measurement tool active before entering MPR, so
   * leaving MPR restores it (the MPR entry effect stashes it here).
   * Null when no tool needs restoring.
   */
  const preMprToolRef = useRef<ActiveTool | null>(null);
  const [importing, setImporting] = useState(false);
  const [importErrors, setImportErrors] = useState<string[]>([]);
  /**
   * V3-01 — import WARNINGS are separate state from import ERRORS.
   * The two used to share one list under the header "Some files could
   * not be imported", so a warning (e.g. a series mixing modalities,
   * which still imports) read as a failed import. Warnings render in
   * their own labelled block below the errors.
   */
  const [importWarnings, setImportWarnings] = useState<string[]>([]);
  /**
   * Wave 4 A4-15 — minimal preferences (custom presets + toolbar
   * labels), loaded once from localStorage (lib/preferences.ts).
   */
  const [preferences, setPreferences] = useState<ViewerPreferences>(() => loadPreferences());
  /** Wave 4 A4-20 — the Preferences panel is collapsible ('P' toggles it). */
  const [prefsOpen, setPrefsOpen] = useState(true);
  /** Wave 4 A4-07 — viewport context menu position, or null when closed. */
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  /**
   * A5-04 — live import progress: the file being parsed, how many
   * files are done, and how many there are in total. Null when no
   * import is running. Updated at most every 8 files so a 2000-file
   * import does not re-render the whole app per file.
   */
  const [importProgress, setImportProgress] = useState<{
    done: number;
    total: number;
    currentFile: string;
  } | null>(null);
  /** A5-04 — set by the Cancel button; the import loop stops between files. */
  const importCancelRef = useRef(false);
  /**
   * A5-04/A3-14 — a cancelled (partial) import is a visible neutral
   * note, not an error: the imported files were kept and earlier
   * studies are unchanged.
   */
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [importedCount, setImportedCount] = useState(0);
  const [dragging, setDragging] = useState(false);
  // Launch contract (B5): a VIARA launch restricts the viewer to exactly
  // one study. `launch` is null in standalone (local-import) mode.
  const [launch, setLaunch] = useState<LaunchRequest | null>(null);
  const [launchError, setLaunchError] = useState<{
    code: LaunchErrorCode;
    error: string;
  } | null>(null);
  const launchRef = useRef<LaunchRequest | null>(null);
  const launchErrorRef = useRef<typeof launchError>(null);
  /**
   * B-01 — launch-token renewal state. `renewalStatus` is the last
   * successful renewal (visible in the launch-status panel);
   * `renewalFailure` is a visible, persistent failure banner (the
   * loop stops on the first failure, per the reference — no retry).
   * Patient mode never auto-renews (doc 18 §1.3 ties renewal to a
   * parent staff session); its 600 s limit is shown instead.
   */
  const [renewalStatus, setRenewalStatus] = useState<string | null>(null);
  const [renewalFailure, setRenewalFailure] = useState<string | null>(null);
  /**
   * B-01: true when the launch is live but no VIARA renew endpoint
   * can be derived from the DICOMweb base URL (a non-VIARA PACS) —
   * the 600 s hard cap then applies and the panel says so.
   */
  const [renewalUnavailable, setRenewalUnavailable] = useState(false);
  // B7: tracks which imageIds belong to which study, so Close Study can
  // evict exactly that study's entries from the real Cornerstone cache.
  const imageCacheRef = useRef(createImageCache());
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);

  const slotCount = layoutSlots(layout);
  const activeAssignment = slotAssignments[activeSlot] ?? null;
  const selectedStudyUID = activeAssignment?.studyUID ?? null;
  const selectedSeriesUID = activeAssignment?.seriesUID ?? null;
  const activeSlotState = slotStates[activeSlot] ?? defaultSlotState();

  // Launched mode: only the launched study is ever visible or selectable.
  // Standalone mode: everything imported is visible.
  const visibleStudies = launch
    ? studies.filter((s) => isStudyInScope(launch, s.studyInstanceUID))
    : studies;
  const launchedStudyNotLoaded =
    launch !== null && studies.length > 0 && visibleStudies.length === 0;

  const seriesFor = useCallback(
    (assignment: SlotAssignment | null): ParsedDicom[] => {
      if (!assignment) return [];
      return (
        studies
          .find((s) => s.studyInstanceUID === assignment.studyUID)
          ?.series.find((s) => s.seriesInstanceUID === assignment.seriesUID)
          ?.images ?? []
      );
    },
    [studies],
  );

  const activeImages = seriesFor(activeAssignment);
  const activeFrameIndex = Math.min(
    Math.max(0, activeSlotState.frameIndex),
    Math.max(0, activeImages.length - 1),
  );
  const currentImage = activeImages[activeFrameIndex] ?? null;
  const activeStudy = selectedStudyUID
    ? (studies.find((s) => s.studyInstanceUID === selectedStudyUID) ?? null)
    : null;

  // ---- Milestone F2/F3 — comparison derived values -----------------------
  // The current side of a comparison is the slot-0 viewport's series;
  // the prior side is a single read-only viewport (priorAssignment).
  const currentCompareStudy = compareMode
    ? (studies.find((s) => s.studyInstanceUID === currentStudyUID) ?? null)
    : null;
  const priorCompareStudy = compareMode
    ? (studies.find((s) => s.studyInstanceUID === priorStudyUID) ?? null)
    : null;
  const currentCompareSeries =
    currentCompareStudy && slotAssignments[0]
      ? (currentCompareStudy.series.find(
          (s) => s.seriesInstanceUID === slotAssignments[0]?.seriesUID,
        ) ?? null)
      : null;
  const priorCompareSeries =
    priorCompareStudy && priorAssignment
      ? (priorCompareStudy.series.find(
          (s) => s.seriesInstanceUID === priorAssignment.seriesUID,
        ) ?? null)
      : null;
  const syncEligibilityResult: SyncEligibility | null = useMemo(() => {
    if (!compareMode || !currentCompareSeries || !priorCompareSeries) return null;
    return syncEligibility(currentCompareSeries, priorCompareSeries);
  }, [compareMode, currentCompareSeries, priorCompareSeries]);
  const syncEligibilityRef = useRef(syncEligibilityResult);
  syncEligibilityRef.current = syncEligibilityResult;
  const studyIndex = Math.max(
    0,
    visibleStudies.findIndex((s) => s.studyInstanceUID === selectedStudyUID),
  );

  useEffect(() => {
    ensureCornerstoneInitialized()
      .then(() => setReady(true))
      .catch((err: unknown) =>
        setInitError(err instanceof Error ? err.message : String(err)),
      );
  }, []);

  // Three-mode phase (M1/M2): resolve the mode at mount. B-12: the
  // URL `?mode=` is already resolved synchronously in the initial
  // state; this effect only applies the runtime-config level, then
  // marks the mode resolved — persistence load and saved-record
  // merging wait for that flag and never run against an interim mode.
  // Never blocks Cornerstone init.
  useEffect(() => {
    const urlParam = new URLSearchParams(window.location.search).get('mode');
    void loadRuntimeConfig().then((cfg) => {
      const step2 = resolveMode({ urlParam, runtimeConfig: cfg, buildDefault: 'web' });
      modeRef.current = step2;
      setMode(step2);
      setRuntimeConfig(cfg);
      setRuntimeConfigReady(true);
      modeResolvedRef.current = true;
      setModeResolved(true);
    });
  }, []);

  // M2 — first-render timing: once, when the app first becomes ready.
  // recordMount keeps the first call (StrictMode double-mount safe);
  // publishEntryTiming writes window.__viaraEntryTiming for the
  // headless modes check.
  useEffect(() => {
    if (!ready) return;
    recordMount();
    recordFirstPaint();
    publishEntryTiming();
  }, [ready]);

  // Parse a VIARA launch from the URL once, on mount. On success the
  // token is consumed (stored in sessionStorage, fragment stripped);
  // on failure nothing is loaded — see the launch error banner below.
  // G3: settleLaunchAttempt strips the fragment on failure too, so a
  // rejected token never lingers in the URL; the failure is audited
  // (code only — never the token) at the time it happens, not only if
  // the user later tries a local import.
  useEffect(() => {
    if (
      !hasLaunchParams({
        hash: window.location.hash,
        search: window.location.search,
      })
    ) {
      return;
    }
    const result = parseLaunch({
      hash: window.location.hash,
      search: window.location.search,
    });
    if (result.ok) {
      launchRef.current = result.launch;
      setLaunch(result.launch);
      settleLaunchAttempt(result);
      // B-14: a successful launch clears any lingering settings token
      // (`viara.dicomweb.token`) — the scoped launch token is the only
      // credential for this session, and a staff token from an earlier
      // session in this tab must never be exercised on its behalf.
      // Precedence in resolveDicomWebToken already favours the launch
      // token; this removes the fallback entirely.
      clearSettingsToken();
      // A6-01: a successful launch also clears any stored DICOMweb
      // base URL (`viara.dicomweb.baseUrl`) — a base URL stored in
      // an earlier context must never receive this launch's scoped
      // token. The launched session talks only to the gateway origin
      // established by the launch (runtime config); see
      // resolveLaunchBaseUrl in lib/runtimeConfig.ts.
      clearStoredBaseUrl();
    } else {
      launchErrorRef.current = { code: result.code, error: result.error };
      setLaunchError({ code: result.code, error: result.error });
      settleLaunchAttempt(result);
      void recordAuditEvent(
        resolveAuditStore().adapter,
        'error',
        '',
        `Launch failed (${result.code}).`,
        getLaunchUserId(),
        undefined,
        modeRef.current,
      ).then((recorded) => {
        if (!recorded.ok) setAuditError(recorded.error);
      });
    }
  }, []);

  // B-01 — launch-token renewal (doc 18 §1.3 Path A: a detached
  // viewer owns its own 8-minute renewal). Starts when a launch is
  // active and the DICOMweb base URL derives a VIARA renew endpoint;
  // stops when the launch ends, the mode changes, or the first
  // renewal fails (no retry, per the reference). Patient mode never
  // auto-renews — doc 18 §1.3 ties renewal to a parent staff session
  // (`parent_session_expires_at`), which a patient launch has no
  // parent for — so the patient shell shows the 600 s session limit
  // instead (see the launch-status panel below). When no renew
  // endpoint can be derived (a non-VIARA PACS base URL), the session
  // simply expires at its stored expiry and the panel says so.
  useEffect(() => {
    if (!launch || mode === 'patient' || !runtimeConfigReady) return;
    // A6-01: renewal in a launched session talks ONLY to the gateway
    // origin established by the launch (runtime config) — a stored
    // base URL from another context must never receive the launch
    // token, not even for renewal.
    const baseUrl = resolveLaunchBaseUrl(runtimeConfig);
    const renewUrl = baseUrl ? viewerRenewUrlFromDicomWebBase(baseUrl) : null;
    if (!renewUrl) {
      // No VIARA renew endpoint for this base URL: the session ends
      // at its stored expiry. Say so in the panel (B-01 hard cap).
      setRenewalUnavailable(true);
      return;
    }
    setRenewalUnavailable(false);
    setRenewalFailure(null);
    const stop = startLaunchRenewalLoop({
      renewUrl,
      getToken: () => {
        try {
          return sessionStorage.getItem('viara.launch.token') ?? undefined;
        } catch {
          return launchRef.current?.token;
        }
      },
      getCsrfToken: () => readCsrfTokenFromCookie(),
      onRenewed: (token, expiresAtSeconds) => {
        const current = launchRef.current;
        if (!current) return;
        const renewed: LaunchRequest = { ...current, token, expiresAtSeconds };
        launchRef.current = renewed;
        setLaunch(renewed);
        storeLaunchToken(renewed);
        setRenewalStatus(
          `Session renewed at ${new Date().toLocaleTimeString()} — valid until ${new Date(expiresAtSeconds * 1000).toLocaleTimeString()}.`,
        );
      },
      onFailed: (error, code) => {
        setRenewalFailure(error);
        // recordAudit is declared below this effect, so the audit is
        // written directly here (same call recordAudit makes).
        void recordAuditEvent(
          resolveAuditStore().adapter,
          'error',
          launchRef.current?.studyInstanceUID ?? '',
          `Viewer session renewal failed (${code}).`,
          getLaunchUserId(),
          undefined,
          modeRef.current,
        );
        if (code === 'token-expired') {
          // The session is gone: drop the stored token and surface
          // the relaunch state (the launch-error banner). Local
          // imports stay refused while this stands (see importFiles).
          discardLaunchToken();
          const failure = { code: 'token-expired' as const, error };
          launchErrorRef.current = failure;
          setLaunchError(failure);
        }
      },
    });
    return stop;
  }, [launch, mode, runtimeConfigReady, runtimeConfig]);

  // C1 — load persisted annotations on mount (IndexedDB preferred,
  // localStorage fallback; see lib/persistence.ts). Nothing is merged
  // into state here: measurements only exist once a study's DICOM
  // files are imported, so the records wait in `persistedRef` and
  // are merged by study UID in importFiles below.
  // Three-mode phase (M4) / B-12: patient mode never loads saved
  // annotations — nothing is read into state, nothing is merged.
  // B-12: this effect does NOT run until `modeResolved` — the mode
  // (URL > config.json > default) must be final before ANY stored
  // record is read, so a config-driven patient mode can never load
  // staff records while the mode still reads 'web' (PID-01). The
  // load-completion path re-checks the mode for the same reason.
  useEffect(() => {
    if (!modeResolved) return;
    if (modeRef.current === 'patient') {
      setPersistenceStatus('Patient mode: saved annotations are not loaded or saved.');
      persistenceLoadedRef.current = true;
      return;
    }
    let cancelled = false;
    const store = getPersistenceStore();
    setPersistenceBackend(store.backend);
    store
      .loadAll()
      .then((list) => {
        if (cancelled) return;
        // B-12 re-check: the mode may have resolved to patient while
        // the load was in flight — never merge staff records then.
        if (modeRef.current === 'patient') {
          setPersistenceStatus('Patient mode: saved annotations are not loaded or saved.');
          persistenceLoadedRef.current = true;
          return;
        }
        for (const record of list) {
          persistedRef.current.set(record.studyInstanceUID, record);
        }
        const withData = list.filter(
          (d) =>
            d.measurements.length > 0 ||
            d.keyImages.length > 0 ||
            d.segments.length > 0 ||
            d.registrations.length > 0,
        );
        const totalMeas = withData.reduce((n, d) => n + d.measurements.length, 0);
        const totalKeys = withData.reduce((n, d) => n + d.keyImages.length, 0);
        const totalSegs = withData.reduce((n, d) => n + d.segments.length, 0);
        const totalRegs = withData.reduce((n, d) => n + d.registrations.length, 0);
        // Late-load merge: if studies were already imported before
        // this load finished, merge their saved records now (the
        // normal path merges in importFiles instead).
        if (studiesRef.current.length > 0) {
          const mergedM = [...measurementsRef.current];
          const mergedK = [...keyImagesRef.current];
          const mergedS = [...segmentsRef.current];
          const mergedR = [...registrationsRef.current];
          let changed = false;
          for (const record of list) {
            if (
              !studiesRef.current.some(
                (s) => s.studyInstanceUID === record.studyInstanceUID,
              )
            ) {
              continue;
            }
            for (const m of record.measurements) {
              if (!mergedM.some((x) => x.id === m.id)) {
                mergedM.push(fromPersistedMeasurement(m));
                changed = true;
              }
            }
            for (const k of record.keyImages) {
              if (!mergedK.some((x) => x.id === k.id)) {
                mergedK.push(k);
                changed = true;
              }
            }
            for (const s of record.segments) {
              if (!mergedS.some((x) => x.id === s.id)) {
                mergedS.push(fromPersistedSegment(s));
                changed = true;
              }
            }
            for (const r of record.registrations) {
              if (!mergedR.some((x) => x.id === r.id)) {
                mergedR.push(fromPersistedRegistration(r));
                changed = true;
              }
            }
          }
          if (changed) {
            setMeasurements(mergedM);
            setMeasureHistory(createUndoStack(mergedM));
            setKeyImages(mergedK);
            setSegments(mergedS);
            setSegmentHistory(createUndoStack(mergedS));
            setRegistrations(mergedR);
            // Restore the registration selection from the first saved
            // registration so its transform stays visible after reload.
            if (
              mergedR.length > 0 &&
              !regSelectionRef.current.sourceSeriesUID &&
              !regSelectionRef.current.targetSeriesUID
            ) {
              const first = mergedR[0];
              setRegSelection({
                sourceStudyUID: first.sourceStudyUID,
                sourceSeriesUID: first.sourceSeriesUID,
                targetStudyUID: first.targetStudyUID,
                targetSeriesUID: first.targetSeriesUID,
              });
            }
          }
        }
        setPersistenceStatus(
          withData.length > 0
            ? `Loaded saved data for ${withData.length} studie(s): ${totalMeas} measurement(s), ${totalKeys} key image(s), ${totalSegs} segment(s), ${totalRegs} registration(s) (storage: ${store.backend})`
            : `No saved annotations yet (storage: ${store.backend})`,
        );
        persistenceLoadedRef.current = true;
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setPersistenceError(
          `Could not load saved annotations: ${err instanceof Error ? err.message : String(err)}`,
        );
        // Mark loaded anyway: saving must not be blocked forever by a
        // failed load (a later save overwrites the unreadable entry).
        persistenceLoadedRef.current = true;
      });
    return () => {
      cancelled = true;
    };
  }, [modeResolved]);

  // C1 — save on change, debounced (SAVE_DEBOUNCE_MS). Guarded until
  // the mount load has finished, so an empty initial state never
  // overwrites stored annotations.
  // Three-mode phase (M4): patient mode never saves annotations.
  useEffect(() => {
    if (mode === 'patient') return;
    if (!persistenceLoadedRef.current) return;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const store = getPersistenceStore();
          const records = groupStateForPersistence(
            studies,
            measurements,
            keyImages,
            segments,
            registrations,
          );
          for (const record of records) {
            await store.saveStudy(record);
            persistedRef.current.set(record.studyInstanceUID, record);
          }
          setPersistenceBackend(store.backend);
        } catch (err: unknown) {
          setPersistenceError(
            `Could not save annotations: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      })();
    }, SAVE_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [studies, measurements, keyImages, segments, registrations, mode]);

  // Folder picker needs the webkitdirectory attribute (not in React's types).
  useEffect(() => {
    folderInputRef.current?.setAttribute('webkitdirectory', '');
  }, []);

  const updateSlotState = useCallback(
    (slot: number, patch: Partial<SlotState>) => {
      setSlotStates((prev) => {
        const next = [...prev];
        next[slot] = { ...(next[slot] ?? defaultSlotState()), ...patch };
        return next;
      });
    },
    [],
  );

  const updateSlotFrame = useCallback((slot: number, index: number) => {
    setSlotStates((prev) => {
      const cur = prev[slot] ?? defaultSlotState();
      if (cur.frameIndex === index) return prev;
      const next = [...prev];
      next[slot] = { ...cur, frameIndex: index };
      return next;
    });
  }, []);

  /**
   * C4 — record one audit event (fire-and-forget from the UI
   * handlers). `userId` is null: no launch identity exists — see
   * lib/audit.ts getLaunchUserId(); never invent one. A failed write
   * resolves `{ ok: false }` and sets `auditError` so the failure is
   * visible in the inspector instead of silent.
   *
   * Declared before `assignSeriesToSlot` (H1/G3-3): the scope
   * refusal inside the assignment path audits through this wrapper,
   * and a `const` used before its declaration is a TS2448 error.
   */
  const recordAudit = useCallback(
    (type: AuditEventType, studyInstanceUID: string, detail: string) => {
      void recordAuditEvent(
        resolveAuditStore().adapter,
        type,
        studyInstanceUID,
        detail,
        getLaunchUserId(),
        undefined,
        // AUD-14: the viewer mode is a structured field on the event,
        // not a [mode:...] prefix folded into the detail text.
        modeRef.current,
      ).then((result) => {
        if (result.ok) setAuditError(null);
        else setAuditError(result.error);
      });
    },
    [],
  );

  /** H1/G3-3 — dismiss the out-of-scope refusal banner (re-arms the audit dedup). */
  const dismissScopeRefusal = useCallback(() => {
    lastScopeRefusalRef.current = null;
    setScopeRefusal(null);
  }, []);

  /**
   * Assign a series to a slot. Resets that slot's frame to 0, stops its
   * cine (cine must stop cleanly on series change), and seeds its VOI
   * from the first image's DICOM window when present.
   */
  const assignSeriesToSlot = useCallback(
    (slot: number, studyUID: string, seriesUID: string) => {
      // Launched mode: a token is valid for exactly one study — refuse
      // any assignment outside its scope (covers browser clicks, study
      // navigation, and drag-and-drop onto a viewport).
      // H1/G3-3: the refusal is VISIBLE, not silent — an `error` audit
      // event + a banner (see `scopeRefusal`). Dedup: repeated
      // refusals of the same study while the banner is shown write
      // one audit event only; dismissing the banner re-arms it.
      if (launchRef.current && !isStudyInScope(launchRef.current, studyUID)) {
        if (lastScopeRefusalRef.current !== studyUID) {
          lastScopeRefusalRef.current = studyUID;
          setScopeRefusal(studyUID);
          recordAudit(
            'error',
            studyUID,
            `Out-of-scope assignment refused: study ${studyUID} is outside the launch scope and was not opened.`,
          );
        }
        return;
      }
      // A successful assignment clears a stale refusal banner.
      if (lastScopeRefusalRef.current !== null) {
        lastScopeRefusalRef.current = null;
        setScopeRefusal(null);
      }
      const series = studies
        .find((s) => s.studyInstanceUID === studyUID)
        ?.series.find((s) => s.seriesInstanceUID === seriesUID);
      const first = series?.images[0];
      setSlotAssignments((prev) => {
        const next = [...prev];
        while (next.length <= slot) next.push(null);
        next[slot] = { studyUID, seriesUID };
        return next;
      });
      updateSlotState(slot, {
        frameIndex: 0,
        cinePlaying: false,
        voi:
          first?.windowWidth && first?.windowCenter
            ? { windowWidth: first.windowWidth, windowCenter: first.windowCenter }
            : DEFAULT_VOI,
        // A2-02: seed polarity from the first image's photometric
        // interpretation — MONOCHROME1 displays inverted (stored-min
        // is brightest). A hard-coded `invert: false` here overrode
        // the loader's own inversion and showed MONOCHROME1
        // backwards in the viewport and in PNG exports.
        invert: photometricInvertDefault(first?.photometricInterpretation),
      });
    },
    [studies, updateSlotState, recordAudit],
  );

  const handleLayoutChange = useCallback((next: LayoutId) => {
    const n = layoutSlots(next);
    // Cine stops cleanly on layout change.
    setSlotStates((prev) => {
      const stopped = prev.map((s) => ({ ...s, cinePlaying: false }));
      while (stopped.length < n) stopped.push(defaultSlotState());
      return stopped.slice(0, n);
    });
    setSlotAssignments((prev) => {
      const nextAssignments = [...prev];
      while (nextAssignments.length < n) nextAssignments.push(null);
      return nextAssignments.slice(0, n);
    });
    setActiveSlot((prev) => Math.min(prev, n - 1));
    setLayout(next);
  }, []);

  /**
   * Milestone F1 — apply a hanging protocol to a study: layout via the
   * existing handleLayoutChange, slot 0 ← first series, an 'mpr'
   * display set switches to MPR mode when the series has >= 2 slices,
   * and 'all' selectors assign the next series in study order to the
   * next viewport. Protocols only arrange display — they never choose
   * which series matter clinically (see lib/hanging.ts).
   * (Declared before selectStudy so the protocol can be applied on
   * study selection without a use-before-declaration error.)
   */
  const applyProtocolForStudy = useCallback(
    (study: Study, overrideId: string | null) => {
      const protocol = overrideId
        ? (getProtocolById(overrideId) ?? resolveProtocol(study))
        : resolveProtocol(study);
      handleLayoutChange(protocol.layout);
      setActiveSlot(0);
      const firstSeries = study.series[0];
      if (!firstSeries) return;
      assignSeriesToSlot(0, study.studyInstanceUID, firstSeries.seriesInstanceUID);
      // The protocol's view mode is part of applying it: a protocol
      // with 'mpr' displaySets enters MPR (and a non-MPR protocol
      // returns to the stack view). This is the designed behaviour —
      // milestone F1 verifies it (explicit study selection applies
      // the CT protocol and MPR renders) — and import never calls
      // this function, so importing stays 1x1 stack (F1 'import does
      // NOT re-layout'). Wave 4 initially removed this jump as a
      // suspected defect (D1); the milestone-F regression proved the
      // jump is intended, so it was restored and the Wave 4 harness
      // was fixed to return to the stack view after its protocol
      // dance instead.
      const hasMpr = protocol.displaySets.some((d) => d.seriesSelector === 'mpr');
      if (hasMpr && firstSeries.images.length >= 2) setViewMode('mpr');
      else setViewMode('stack');
      let nextSeriesIdx = 1;
      for (const ds of protocol.displaySets) {
        if (ds.seriesSelector !== 'all') continue;
        const series = study.series[nextSeriesIdx++];
        if (series && ds.viewportSlot < layoutSlots(protocol.layout)) {
          assignSeriesToSlot(ds.viewportSlot, study.studyInstanceUID, series.seriesInstanceUID);
        }
      }
    },
    [handleLayoutChange, assignSeriesToSlot],
  );

  const handleProtocolChange = useCallback(
    (id: string) => {
      setProtocolId(id);
      const study = studies.find((s) => s.studyInstanceUID === selectedStudyUID);
      if (study) applyProtocolForStudy(study, id);
    },
    [studies, selectedStudyUID, applyProtocolForStudy],
  );

  /**
   * Wave 4 A4-15 — persist a preferences change (localStorage) and
   * apply it. One function so the panel and the toolbar toggle cannot
   * drift apart.
   */
  const updatePreferences = useCallback((next: ViewerPreferences) => {
    setPreferences(next);
    savePreferences(next);
  }, []);

  /**
   * A4-01 — the session-override note is shown only when the picked
   * protocol actually differs from the modality-resolved default for
   * the open study. Picking the modality default itself is not an
   * override, and with no study (or no pick) there is nothing to
   * override.
   */
  const isProtocolOverride =
    protocolId !== null &&
    activeStudy !== null &&
    protocolId !== resolveProtocol(activeStudy).id;

  /** Click a series in the browser: load it into the ACTIVE viewport. */
  const selectSeries = useCallback(
    (studyUID: string, seriesUID: string) => {
      assignSeriesToSlot(activeSlot, studyUID, seriesUID);
    },
    [activeSlot, assignSeriesToSlot],
  );

  /** Select a study: apply its modality hanging protocol (F1). */
  const selectStudy = useCallback(
    (studyUID: string) => {
      const study = studies.find((s) => s.studyInstanceUID === studyUID);
      if (!study) return;
      // F1: an explicit study selection applies the modality protocol
      // (or the session override). Import auto-select does NOT call
      // this — it must not re-layout the headless harness's stack.
      applyProtocolForStudy(study, protocolId);
    },
    [studies, applyProtocolForStudy, protocolId],
  );

  const goToStudy = useCallback(
    (delta: number) => {
      // A4-03: with a single study there is nowhere to go — return
      // early instead of wrapping modulo onto the same study and
      // re-assigning its first series, which reset the frame 3→1.
      if (visibleStudies.length <= 1) return;
      const current = visibleStudies.findIndex(
        (s) => s.studyInstanceUID === selectedStudyUID,
      );
      const base = current === -1 ? 0 : current;
      const next =
        (base + delta + visibleStudies.length) % visibleStudies.length;
      // No-op when the target is the study already shown (can only
      // happen with a zero delta, but never re-assign a series
      // needlessly — re-assignment resets the frame to 0).
      if (next === base) return;
      const study = visibleStudies[next];
      const firstSeries = study?.series[0];
      if (study && firstSeries) {
        assignSeriesToSlot(activeSlot, study.studyInstanceUID, firstSeries.seriesInstanceUID);
      }
    },
    [visibleStudies, selectedStudyUID, activeSlot, assignSeriesToSlot],
  );


  /**
   * Milestone F2 — start a current-vs-prior comparison. Both studies
   * must pass canCompare (same Patient ID); a refusal is shown, never
   * silently ignored, and no viewport is opened for the refused pair.
   */
  const handleStartComparison = useCallback(() => {
    // B-17: comparison is refused in patient mode at the handler —
    // the patient shell never offers it, but the handler must refuse
    // it even if called directly.
    const g = guardAction(modeRef.current, 'compare');
    if (!g.allowed) {
      setCompareRefusal(g.reason ?? 'Comparison is not available in this mode.');
      recordAudit('error', '', `Comparison refused: ${g.reason ?? ''}`);
      return;
    }
    const curUID = currentStudyUID ?? selectedStudyUID;
    const priUID =
      priorStudyUID ??
      visibleStudies.find((s) => s.studyInstanceUID !== curUID)?.studyInstanceUID ??
      null;
    const cur = visibleStudies.find((s) => s.studyInstanceUID === curUID) ?? null;
    const pri = visibleStudies.find((s) => s.studyInstanceUID === priUID) ?? null;
    const result = canCompare(cur, pri);
    if (!result.ok) {
      setCompareRefusal(result.message ?? 'Comparison refused.');
      return;
    }
    setCompareRefusal(null);
    setCurrentStudyUID(curUID);
    setPriorStudyUID(priUID);
    setCompareMode(true);
    setLinkScroll(false);
    setLinkWindow(false);
    // The current side is the slot-0 viewport: point it at the
    // current study's first series so the comparison really shows
    // the two studies the user picked (not whatever was loaded).
    if (cur?.series[0]) {
      assignSeriesToSlot(0, cur.studyInstanceUID, cur.series[0].seriesInstanceUID);
    }
    const priorFirst = pri?.series[0];
    setPriorAssignment(
      priorFirst && pri
        ? { studyUID: pri.studyInstanceUID, seriesUID: priorFirst.seriesInstanceUID }
        : null,
    );
    // A2-02: the prior viewport's polarity is seeded from its first
    // image, exactly like a slot assignment — otherwise a MONOCHROME1
    // prior study displays inverted in comparison.
    setPriorState({
      ...defaultSlotState(),
      invert: photometricInvertDefault(priorFirst?.images[0]?.photometricInterpretation),
    });
    recordAudit(
      'study-opened',
      pri?.studyInstanceUID ?? MISSING_STUDY_UID,
      'Prior study opened for comparison.',
    );
  }, [currentStudyUID, priorStudyUID, selectedStudyUID, visibleStudies, assignSeriesToSlot]);

  const handleExitComparison = useCallback(() => {
    setCompareMode(false);
    setPriorAssignment(null);
    setCompareRefusal(null);
  }, []);

  /** Drop a series onto the prior viewport: same patient check applies. */
  const handlePriorDropSeries = useCallback(
    (studyUID: string, seriesUID: string) => {
      const cur =
        studies.find((s) => s.studyInstanceUID === (currentStudyUID ?? selectedStudyUID)) ?? null;
      const dropped = studies.find((s) => s.studyInstanceUID === studyUID) ?? null;
      const result = canCompare(cur, dropped);
      if (!result.ok) {
        setCompareRefusal(result.message ?? 'Comparison refused.');
        return;
      }
      setCompareRefusal(null);
      setPriorAssignment({ studyUID, seriesUID });
      // A2-02: seed the prior viewport's polarity from the dropped
      // series' first image (see handleStartComparison).
      const droppedFirst = dropped?.series
        .find((s) => s.seriesInstanceUID === seriesUID)
        ?.images[0];
      setPriorState({
        ...defaultSlotState(),
        invert: photometricInvertDefault(droppedFirst?.photometricInterpretation),
      });
    },
    [currentStudyUID, selectedStudyUID, studies],
  );

  /** Drop a series onto a viewport: assign it there and activate that slot. */
  const handleDropSeries = useCallback(
    (slot: number, studyUID: string, seriesUID: string) => {
      setActiveSlot(slot);
      assignSeriesToSlot(slot, studyUID, seriesUID);
    },
    [assignSeriesToSlot],
  );

  // ---- Milestone F4 — LRU cache / prefetch / stale loads ----------------
  /** Ref-stable image lookup for a slot assignment (prefetch / linked scroll). */
  const imagesForAssignment = useCallback((assignment: SlotAssignment | null): ParsedDicom[] => {
    if (!assignment) return [];
    return (
      studiesRef.current
        .find((s) => s.studyInstanceUID === assignment.studyUID)
        ?.series.find((s) => s.seriesInstanceUID === assignment.seriesUID)
        ?.images ?? []
    );
  }, []);

  // The LRU accounts every image the viewport shows, in bytes, and
  // evicts from the Cornerstone cache when the 512 MB budget is
  // exceeded (see lib/cache.ts). Prefetch is fire-and-forget and
  // never awaited by the viewport.
  // A5-11: the status line also carries the live JS heap
  // (performance.memory, Chromium-only) so the 512 MB figure is
  // never mistaken for the whole memory envelope — at the eviction
  // plateau the heap runs ~200–260 MB above the tracked budget
  // (decoder / Cornerstone / DOM / JS heap sits outside the LRU).
  // When performance.memory is unavailable the heap part is omitted.
  const heapStatusPart = useCallback((): string => {
    try {
      const mem = (performance as unknown as { memory?: { usedJSHeapSize?: number } }).memory;
      const used = mem?.usedJSHeapSize;
      if (typeof used === 'number' && Number.isFinite(used)) {
        return ` · heap ${(used / 1048576).toFixed(1)} MB`;
      }
    } catch {
      /* performance.memory unavailable — omit the heap part. */
    }
    return '';
  }, []);
  const recordImageLoaded = useCallback((imageId: string, bytes: number) => {
    const lru = lruCacheRef.current;
    if (!lru) return;
    const result = lru.put(imageId, bytes);
    for (const evicted of result.evicted) {
      try {
        if (cornerstoneCache.isLoaded(evicted)) {
          cornerstoneCache.removeImageLoadObject(evicted, { force: true });
        }
      } catch {
        /* Eviction is best-effort; the LRU accounting is already done. */
      }
    }
    setCacheStatus(
      // B-15/PERF-003: the count is the LRU's cumulative tracked
      // entries this session (shown + prefetched, never evicted below
      // budget) — labelled as such, never presented as a sliding
      // window ("3 images at slice 100" was path-dependent).
      `Cache ${(lru.sizeBytes() / 1048576).toFixed(1)} MB / 512 MB · ${lru.count()} images (tracked this session)${heapStatusPart()}`,
    );
  }, [heapStatusPart]);

  /**
   * B-15 pending patch (phase 2, 2026-12-01): record a SHOWN image
   * with MEASURED bytes from the loaded Cornerstone image, not the
   * header-derived estimate. `handleFrameChange` fires from the
   * viewport's IMAGE_RENDERED event, so the image is in the
   * Cornerstone cache by then and `getPixelData().byteLength` (via
   * `measuredImageBytes`) is the real decoded payload; `sizeInBytes`
   * is Cornerstone's own accounting as second choice. Only when the
   * image is not (yet) in the cache — e.g. a frame change driven by
   * the slider before the load lands, where the rendered event will
   * report the same frame again — does it fall back to the
   * header-derived `decodedImageBytes` estimate. The prefetch path
   * below already recorded measured bytes; this makes the shown-image
   * path match it, so the LRU budget is charged with measurements on
   * every path.
   */
  const recordShownImage = useCallback(
    (image: ParsedDicom) => {
      let measured: { bytes: number; measured: boolean } | null = null;
      try {
        const cached = cornerstoneCache.getImage(image.imageId) as unknown as Parameters<
          typeof measuredImageBytes
        >[0];
        if (cached) measured = measuredImageBytes(cached);
      } catch {
        /* Not in the Cornerstone cache yet — fall through to the estimate. */
      }
      recordImageLoaded(
        image.imageId,
        measured?.measured
          ? measured.bytes
          : decodedImageBytes(image.rows, image.columns, image.bitsStored),
      );
    },
    [recordImageLoaded],
  );

  const prefetchAround = useCallback(
    (slot: number, newIndex: number, direction?: 1 | -1 | 0) => {
      // Direction is normally derived from the frame the slot is
      // leaving; the settled-prefetch caller (schedulePrefetch) passes
      // the direction captured at schedule time, because by fire time
      // the slot is already ON newIndex and no direction is derivable.
      const prevIndex = slotStatesRef.current[slot]?.frameIndex ?? newIndex;
      const dir =
        direction !== undefined
          ? direction
          : (Math.sign(newIndex - prevIndex) as 1 | -1 | 0);
      if (dir === 0) return;
      const images = imagesForAssignment(slotAssignmentsRef.current[slot] ?? null);
      if (images.length === 0) return;
      const token = ++loadTokenRef.current;
      for (const nextIdx of PrefetchPlanner.nextToPrefetch(newIndex, images.length, dir)) {
        const target = images[nextIdx];
        if (!target) continue;
        void imageLoader
          .loadImage(target.imageId)
          .then((loaded) => {
            if (isLoadStale(token, loadTokenRef.current)) return;
            // B-15: real decoded bytes from the loader, not an estimate.
            const bytes = loaded.getPixelData
              ? loaded.getPixelData().byteLength
              : decodedImageBytes(loaded.rows, loaded.columns, target.bitsStored);
            recordImageLoaded(target.imageId, bytes);
          })
          .catch(() => undefined);
      }
    },
    [imagesForAssignment, recordImageLoaded],
  );

  /**
   * PERF-004 (remediation 2026-12-01): prefetch only from a SETTLED
   * frame. Rapid navigation used to prefetch around every transient
   * slice (17 → 41 cached images for 10 frame jumps in ~1 s — the
   * stale-load token could not stop it because 8 KB images load
   * faster than the next navigation arrives). A frame change now
   * only SCHEDULES a prefetch PREFETCH_SETTLE_MS out; if another
   * frame change lands first the timer is replaced, and when it
   * fires it re-checks that the slot is still on the scheduled frame
   * before prefetching. The window is 400 ms because 150 ms was
   * measured to fire between rapid fills (fill + dispatch takes
   * ~150–250 ms), letting transient prefetches through.
   *
   * A5-05 (remediation 2026-12-01): the SHOWN image is recorded on
   * the same settle rule (scheduleSettledRecord below). Before this
   * fix the shown image was still recorded immediately, so rapid
   * scrolling accumulated one cached image per transient slice
   * (3 → 14 images for the same 10 jumps). Now only the frame the
   * slot is still on after 400 ms is recorded, plus its 2 prefetched
   * neighbours — at most +3 images per rapid-navigation burst.
   * Cine caveat: while cine runs no frame settles for 400 ms, so
   * cine frames are not LRU-tracked until cine stops; the
   * Cornerstone cache still dedupes by imageId, so the untracked
   * bytes are bounded by the series itself, not by cine duration.
   * The first image at import is still recorded immediately (see
   * importFiles auto-select): that is the landed frame, not a
   * transient navigation, and the eviction check requires a count
   * >= 1 right after import.
   */
  const prefetchTimerRef = useRef<ReturnType<typeof window.setTimeout> | null>(null);
  const schedulePrefetch = useCallback(
    (slot: number, index: number) => {
      // Capture the scroll direction NOW: by the time the timer
      // fires the slot is already on `index` and the direction is
      // no longer derivable from state (see prefetchAround).
      const from = slotStatesRef.current[slot]?.frameIndex ?? index;
      const dir = Math.sign(index - from) as 1 | -1 | 0;
      if (prefetchTimerRef.current !== null) {
        window.clearTimeout(prefetchTimerRef.current);
      }
      prefetchTimerRef.current = window.setTimeout(() => {
        prefetchTimerRef.current = null;
        // Settle check: prefetch only if the slot is still on the
        // frame this timer was scheduled for.
        if ((slotStatesRef.current[slot]?.frameIndex ?? -1) !== index) return;
        prefetchAround(slot, index, dir);
      }, PREFETCH_SETTLE_MS);
    },
    [prefetchAround],
  );

  // A5-05: one pending settled-record timer per slot. A frame change
  // replaces the slot's pending timer; when it fires it records the
  // image ONLY if the slot is still on that frame and that frame's
  // image is still the slot's current image (a re-import can reuse
  // the same index for a different image). Transient slices never
  // reach the LRU; the settled frame records exactly once (LRU put
  // is idempotent, so a re-render of the same frame just refreshes
  // recency).
  const shownRecordTimersRef = useRef<Map<number, ReturnType<typeof window.setTimeout>>>(
    new Map(),
  );
  const scheduleSettledRecord = useCallback(
    (slot: number, index: number, image: ParsedDicom) => {
      const pending = shownRecordTimersRef.current.get(slot);
      if (pending !== undefined) window.clearTimeout(pending);
      const timer = window.setTimeout(() => {
        shownRecordTimersRef.current.delete(slot);
        if ((slotStatesRef.current[slot]?.frameIndex ?? -1) !== index) return;
        const current =
          imagesForAssignment(slotAssignmentsRef.current[slot] ?? null)[index];
        if (!current || current.imageId !== image.imageId) return;
        recordShownImage(image);
      }, PREFETCH_SETTLE_MS);
      shownRecordTimersRef.current.set(slot, timer);
    },
    [imagesForAssignment, recordShownImage],
  );

  const handleFrameChange = useCallback(
    (slot: number) => (index: number, image: ParsedDicom | null) => {
      updateSlotFrame(slot, index);
      // F4 / A5-05: the newly shown image is recorded only once its
      // frame has settled (400 ms, same window as prefetch) — a
      // transient slice scrolled past in <400 ms is never recorded.
      if (image) {
        scheduleSettledRecord(slot, index, image);
      }
      schedulePrefetch(slot, index);
      // F3: linked scroll — the current (slot 0) viewport drives the
      // prior viewport to the nearest slice by patient-space position.
      // Only when the pair was verified eligible (same Frame of
      // Reference or matching geometry); otherwise nothing moves.
      if (compareMode && linkScroll && slot === 0 && image?.geometry) {
        const elig = syncEligibilityRef.current;
        const priorImages = imagesForAssignment(priorAssignmentRef.current);
        if (elig?.scroll && priorImages.length > 0) {
          const z = slicePosition(image.geometry);
          const targetIdx = linkedSliceIndex(priorImages, z);
          if (targetIdx >= 0) {
            setPriorState((prev) => ({ ...prev, frameIndex: targetIdx }));
          }
        }
      }
    },
    [updateSlotFrame, scheduleSettledRecord, schedulePrefetch, compareMode, linkScroll, imagesForAssignment],
  );

  /**
   * The single funnel for annotation mutations (add / delete / edit /
   * delete-all): pushes the new list onto the undo stack and sets it.
   * Everything that changes measurements from the UI goes through
   * here, so Undo/Redo covers every annotation action.
   */
  const applyMeasurementChange = useCallback((next: StoredMeasurement[]) => {
    setMeasureHistory((prev) => pushHistory(prev, next));
    setMeasurements(next);
  }, []);

  // ---- Milestone E: volumes, segmentation, registration --------------

  /** Frame of Reference UID of a series' first image (null when absent). */
  const foRForSeries = useCallback((studyUID: string, seriesUID: string): string | null => {
    const series = studiesRef.current
      .find((s) => s.studyInstanceUID === studyUID)
      ?.series.find((s) => s.seriesInstanceUID === seriesUID);
    return series?.images[0]?.frameOfReferenceUID ?? null;
  }, []);

  /**
   * Build (once, then cached) the validated volume for a series from
   * the loader's already-rescaled (HU) pixels — cache first, else
   * imageLoader.loadImage — then validateSeriesGeometry. A series
   * that fails validation yields { volume: null, error } and no
   * segment / fusion is ever built from it.
   */
  const ensureVolume = useCallback(
    async (
      studyUID: string,
      seriesUID: string,
    ): Promise<{ volume: Volume | null; error: string | null }> => {
      const key = `${studyUID}|${seriesUID}`;
      const cached = volumeCacheRef.current.get(key);
      if (cached) return cached;
      const fail = (error: string): { volume: Volume | null; error: string | null } => {
        const result = { volume: null, error };
        volumeCacheRef.current.set(key, result);
        return result;
      };
      const series = studiesRef.current
        .find((s) => s.studyInstanceUID === studyUID)
        ?.series.find((s) => s.seriesInstanceUID === seriesUID);
      if (!series || series.images.length === 0) {
        return fail(`No images found for series ${seriesUID}.`);
      }
      const inputs: VolumeImageInput[] = [];
      for (const img of series.images) {
        let pixelData: ArrayLike<number> | null = null;
        let rows = img.rows ?? 0;
        let columns = img.columns ?? 0;
        try {
          const cachedImage = cornerstoneCache.getImage(img.imageId);
          if (cachedImage) {
            pixelData = cachedImage.getPixelData();
            rows = cachedImage.rows;
            columns = cachedImage.columns;
          }
        } catch {
          /* fall through to loadImage */
        }
        if (!pixelData) {
          try {
            const loaded = await imageLoader.loadImage(img.imageId);
            pixelData = loaded.getPixelData();
            rows = loaded.rows;
            columns = loaded.columns;
          } catch (err) {
            return fail(
              `Could not load slices for segmentation: ${err instanceof Error ? err.message : String(err)}`,
            );
          }
        }
        inputs.push({
          geometry: img.geometry,
          rows,
          columns,
          pixelData,
          sopInstanceUID: img.sopInstanceUID,
          rescaleSlope: img.rescaleSlope,
          rescaleIntercept: img.rescaleIntercept,
        });
      }
      const result = validateSeriesGeometry(inputs);
      if (!result.ok) {
        return fail(`Volume validation failed (${result.errorCode}): ${result.message}`);
      }
      const ok = { volume: result.volume, error: null as string | null };
      volumeCacheRef.current.set(key, ok);
      return ok;
    },
    [],
  );

  /** Single funnel for segment-list mutations that are undoable. */
  const applySegmentChange = useCallback((next: SegmentRecord[]) => {
    setSegmentHistory((prev) => pushHistory(prev, next));
    setSegments(next);
  }, []);

  const handleUndoSegments = useCallback(() => {
    const next = undoHistory(segmentHistory);
    if (next === segmentHistory) return;
    setSegmentHistory(next);
    setSegments(next.present);
  }, [segmentHistory]);

  /** E1 — threshold-segment the active series' volume. */
  const handleThresholdSegment = useCallback(
    async (lower: number, upper: number) => {
      if (!selectedStudyUID || !selectedSeriesUID || activeImages.length < 2) {
        setSegmentError(
          'Segmentation needs a series with at least 2 slices in the active viewport.',
        );
        return;
      }
      setSegmentBusy(true);
      setSegmentError(null);
      try {
        const { volume, error } = await ensureVolume(selectedStudyUID, selectedSeriesUID);
        if (!volume) {
          setSegmentError(error ?? 'Could not build a volume for this series.');
          return;
        }
        const mask = thresholdSegment(volume, lower, upper);
        const stats = segmentStats(mask, volume);
        const count = segmentsRef.current.filter(
          (s) => s.studyInstanceUID === selectedStudyUID,
        ).length;
        const seg: SegmentRecord = {
          id: `seg-${Date.now()}-${count}`,
          studyInstanceUID: selectedStudyUID,
          seriesInstanceUID: selectedSeriesUID,
          name: `Threshold ${lower}–${upper} HU`,
          color: segmentColor(count),
          visible: true,
          opacity: 0.5,
          method: 'threshold',
          lower,
          upper,
          mask,
          rows: volume.rows,
          columns: volume.columns,
          slices: volume.slices,
          stats,
          createdAt: new Date().toISOString(),
        };
        applySegmentChange([...segmentsRef.current, seg]);
        setActiveSegmentId(seg.id);
      } catch (err: unknown) {
        setSegmentError(err instanceof Error ? err.message : String(err));
      } finally {
        setSegmentBusy(false);
      }
    },
    [selectedStudyUID, selectedSeriesUID, activeImages.length, ensureVolume, applySegmentChange],
  );

  /** E1 — region-grow from the centre voxel of the active slice. */
  const handleRegionGrow = useCallback(
    async (lower: number, upper: number) => {
      if (!selectedStudyUID || !selectedSeriesUID || activeImages.length < 2) {
        setSegmentError(
          'Segmentation needs a series with at least 2 slices in the active viewport.',
        );
        return;
      }
      setSegmentBusy(true);
      setSegmentError(null);
      try {
        const { volume, error } = await ensureVolume(selectedStudyUID, selectedSeriesUID);
        if (!volume) {
          setSegmentError(error ?? 'Could not build a volume for this series.');
          return;
        }
        const seed = {
          slice: Math.min(Math.max(0, activeFrameIndex), volume.slices - 1),
          row: Math.floor(volume.rows / 2),
          col: Math.floor(volume.columns / 2),
        };
        const mask = regionGrow(volume, seed, lower, upper);
        const stats = segmentStats(mask, volume);
        const count = segmentsRef.current.filter(
          (s) => s.studyInstanceUID === selectedStudyUID,
        ).length;
        const seg: SegmentRecord = {
          id: `seg-${Date.now()}-${count}`,
          studyInstanceUID: selectedStudyUID,
          seriesInstanceUID: selectedSeriesUID,
          name: `Region grow ${lower}–${upper} HU`,
          color: segmentColor(count),
          visible: true,
          opacity: 0.5,
          method: 'region-grow',
          lower,
          upper,
          mask,
          rows: volume.rows,
          columns: volume.columns,
          slices: volume.slices,
          stats,
          createdAt: new Date().toISOString(),
        };
        applySegmentChange([...segmentsRef.current, seg]);
        setActiveSegmentId(seg.id);
      } catch (err: unknown) {
        setSegmentError(err instanceof Error ? err.message : String(err));
      } finally {
        setSegmentBusy(false);
      }
    },
    [
      selectedStudyUID,
      selectedSeriesUID,
      activeImages.length,
      activeFrameIndex,
      ensureVolume,
      applySegmentChange,
    ],
  );

  /** E2 — create an empty segment to paint with the brush. */
  const handleNewEmptySegment = useCallback(async () => {
    if (!selectedStudyUID || !selectedSeriesUID || activeImages.length < 2) {
      setSegmentError(
        'Segmentation needs a series with at least 2 slices in the active viewport.',
      );
      return;
    }
    setSegmentBusy(true);
    setSegmentError(null);
    try {
      const { volume, error } = await ensureVolume(selectedStudyUID, selectedSeriesUID);
      if (!volume) {
        setSegmentError(error ?? 'Could not build a volume for this series.');
        return;
      }
      const mask = new Uint8Array(volume.rows * volume.columns * volume.slices);
      const stats = segmentStats(mask, volume);
      const count = segmentsRef.current.filter(
        (s) => s.studyInstanceUID === selectedStudyUID,
      ).length;
      const seg: SegmentRecord = {
        id: `seg-${Date.now()}-${count}`,
        studyInstanceUID: selectedStudyUID,
        seriesInstanceUID: selectedSeriesUID,
        name: `Segment ${count + 1}`,
        color: segmentColor(count),
        visible: true,
        opacity: 0.5,
        method: 'empty',
        lower: 0,
        upper: 200,
        mask,
        rows: volume.rows,
        columns: volume.columns,
        slices: volume.slices,
        stats,
        createdAt: new Date().toISOString(),
      };
      applySegmentChange([...segmentsRef.current, seg]);
      setActiveSegmentId(seg.id);
    } catch (err: unknown) {
      setSegmentError(err instanceof Error ? err.message : String(err));
    } finally {
      setSegmentBusy(false);
    }
  }, [selectedStudyUID, selectedSeriesUID, activeImages.length, ensureVolume, applySegmentChange]);

  /** Display-only segment edits (no undo snapshot — see state comment). */
  const handleRenameSegment = useCallback((id: string, name: string) => {
    setSegments((prev) => prev.map((s) => (s.id === id ? { ...s, name } : s)));
  }, []);
  const handleToggleSegmentVisible = useCallback((id: string) => {
    setSegments((prev) =>
      prev.map((s) => (s.id === id ? { ...s, visible: !s.visible } : s)),
    );
  }, []);
  const handleSegmentOpacity = useCallback((id: string, opacity: number) => {
    setSegments((prev) => prev.map((s) => (s.id === id ? { ...s, opacity } : s)));
  }, []);
  const handleDeleteSegment = useCallback(
    (id: string) => {
      const next = segmentsRef.current.filter((s) => s.id !== id);
      applySegmentChange(next);
      if (activeSegmentIdRef.current === id) setActiveSegmentId(null);
    },
    [applySegmentChange],
  );

  // ---- registration ------------------------------------------------------

  /** Upsert one registration record by id. */
  const upsertRegistration = useCallback((next: RegistrationRecord) => {
    setRegistrations((prev) => {
      const i = prev.findIndex((r) => r.id === next.id);
      if (i >= 0) {
        const arr = [...prev];
        arr[i] = next;
        return arr;
      }
      return [...prev, next];
    });
  }, []);

  /** The registration record for the current source/target pair, if any. */
  const activeRegistration = (
    list: RegistrationRecord[],
    sel: typeof regSelection,
  ): RegistrationRecord | null => {
    if (!sel.sourceSeriesUID || !sel.targetSeriesUID) return null;
    return (
      list.find(
        (r) =>
          r.sourceStudyUID === sel.sourceStudyUID &&
          r.sourceSeriesUID === sel.sourceSeriesUID &&
          r.targetStudyUID === sel.targetStudyUID &&
          r.targetSeriesUID === sel.targetSeriesUID,
      ) ?? null
    );
  };

  /** Create the record for the current pair if it does not exist yet. */
  const ensureRegistrationRecord = useCallback((): RegistrationRecord | null => {
    const sel = regSelectionRef.current;
    if (!sel.sourceStudyUID || !sel.sourceSeriesUID || !sel.targetStudyUID || !sel.targetSeriesUID) {
      return null;
    }
    const existing = activeRegistration(registrationsRef.current, sel);
    if (existing) return existing;
    const now = new Date().toISOString();
    const rec: RegistrationRecord = {
      id: `reg-${sel.sourceSeriesUID}-${sel.targetSeriesUID}`,
      studyInstanceUID: sel.sourceStudyUID,
      sourceStudyUID: sel.sourceStudyUID,
      sourceSeriesUID: sel.sourceSeriesUID,
      targetStudyUID: sel.targetStudyUID,
      targetSeriesUID: sel.targetSeriesUID,
      sourceFrameOfReferenceUID: foRForSeries(sel.sourceStudyUID, sel.sourceSeriesUID),
      targetFrameOfReferenceUID: foRForSeries(sel.targetStudyUID, sel.targetSeriesUID),
      frameOfReferenceMatched: null,
      landmarks: [],
      transform: null,
      error: null,
      createdAt: now,
      updatedAt: now,
    };
    upsertRegistration(rec);
    return rec;
  }, [foRForSeries, upsertRegistration]);

  const handleSelectSource = useCallback((studyUID: string, seriesUID: string) => {
    setRegSelection((prev) => ({ ...prev, sourceStudyUID: studyUID, sourceSeriesUID: seriesUID }));
    setRegArming('idle');
    regPendingSourceRef.current = null;
    setRegShowFusion(false);
    setFusionVolumes(null);
  }, []);
  const handleSelectTarget = useCallback((studyUID: string, seriesUID: string) => {
    setRegSelection((prev) => ({ ...prev, targetStudyUID: studyUID, targetSeriesUID: seriesUID }));
    setRegArming('idle');
    regPendingSourceRef.current = null;
    setRegShowFusion(false);
    setFusionVolumes(null);
  }, []);

  const handleAddPair = useCallback(() => {
    if (!regSelectionRef.current.sourceSeriesUID || !regSelectionRef.current.targetSeriesUID) return;
    setBrushMode(null);
    setRegArming('awaiting-source');
  }, []);
  const handleCancelPair = useCallback(() => {
    setRegArming('idle');
    regPendingSourceRef.current = null;
  }, []);

  const handleDeletePair = useCallback(
    (index: number) => {
      const rec = activeRegistration(registrationsRef.current, regSelectionRef.current);
      if (!rec) return;
      const landmarks = rec.landmarks.filter((_, i) => i !== index);
      upsertRegistration({
        ...rec,
        landmarks,
        // Dropping a pair invalidates the fitted transform.
        transform: null,
        error: null,
        updatedAt: new Date().toISOString(),
      });
    },
    [upsertRegistration],
  );

  /** E3 — fit the rigid transform, or record an explicit error (no transform). */
  const handleComputeTransform = useCallback(() => {
    const rec = activeRegistration(registrationsRef.current, regSelectionRef.current);
    if (!rec) return;
    try {
      const transform = computeRigidTransform(
        rec.landmarks.map((lm) => lm.source),
        rec.landmarks.map((lm) => lm.target),
      );
      upsertRegistration({
        ...rec,
        transform,
        error: null,
        frameOfReferenceMatched: checkFrameOfReference(
          rec.sourceFrameOfReferenceUID,
          rec.targetFrameOfReferenceUID,
        ).matched,
        updatedAt: new Date().toISOString(),
      });
    } catch (err: unknown) {
      // Refused (too few pairs / collinear / mismatched): explicit
      // error, transform cleared — never a stale transform.
      upsertRegistration({
        ...rec,
        transform: null,
        error: err instanceof Error ? err.message : String(err),
        updatedAt: new Date().toISOString(),
      });
    }
  }, [upsertRegistration]);

  const handleClearRegistration = useCallback(() => {
    const rec = activeRegistration(registrationsRef.current, regSelectionRef.current);
    if (!rec) return;
    setRegistrations((prev) => prev.filter((r) => r.id !== rec.id));
    setRegArming('idle');
    regPendingSourceRef.current = null;
    setRegShowFusion(false);
    setFusionVolumes(null);
  }, []);

  /** E3 — build both volumes and show the fusion view. */
  const handleToggleFusion = useCallback(
    async (show: boolean) => {
      setRegShowFusion(show);
      if (!show) return;
      const rec = activeRegistration(registrationsRef.current, regSelectionRef.current);
      if (!rec?.transform) return;
      setFusionBusy(true);
      try {
        const fixed = await ensureVolume(rec.targetStudyUID, rec.targetSeriesUID);
        const moving = await ensureVolume(rec.sourceStudyUID, rec.sourceSeriesUID);
        if (!fixed.volume || !moving.volume) {
          setFusionVolumes(null);
          return;
        }
        const slotIdx = slotAssignments.findIndex(
          (a) => a?.seriesUID === rec.targetSeriesUID,
        );
        const sliceIndex =
          slotIdx >= 0
            ? Math.min(
                Math.max(0, slotStates[slotIdx]?.frameIndex ?? 0),
                fixed.volume.slices - 1,
              )
            : Math.floor(fixed.volume.slices / 2);
        setFusionVolumes({ fixed: fixed.volume, moving: moving.volume, sliceIndex });
      } finally {
        setFusionBusy(false);
      }
    },
    [ensureVolume, slotAssignments, slotStates],
  );

  /**
   * E2/E3 — one funnel for clicks while a capture mode is armed:
   * brush paint/erase on the active segment, or one side of a
   * registration landmark pair. `slot` is the clicked viewport, so
   * the brush uses that viewport's frame (not the active slot's).
   */
  const handleCaptureClick = useCallback(
    async (slot: number, pixel: PixelCoord, patient: Vec3 | null) => {
      if (brushMode) {
        const assignment = slotAssignments[slot] ?? null;
        const seg = segmentsRef.current.find((s) => s.id === activeSegmentIdRef.current) ?? null;
        if (!seg) {
          setSegmentError('Select a segment first to brush on it.');
          return;
        }
        if (!assignment || assignment.seriesUID !== seg.seriesInstanceUID) {
          setSegmentError('Brush works in the viewport showing the active segment’s series.');
          return;
        }
        const frame = Math.min(
          Math.max(0, slotStates[slot]?.frameIndex ?? 0),
          seg.slices - 1,
        );
        const { volume, error } = await ensureVolume(assignment.studyUID, assignment.seriesUID);
        if (!volume) {
          setSegmentError(error ?? 'Could not build a volume for this series.');
          return;
        }
        const nextMask = brushStroke(
          seg.mask,
          volume,
          'axial',
          frame,
          pixel.row,
          pixel.col,
          brushRadiusMm,
          brushMode === 'add',
        );
        const nextSeg: SegmentRecord = {
          ...seg,
          mask: nextMask,
          stats: segmentStats(nextMask, volume),
          method: seg.method === 'empty' ? 'brush' : seg.method,
        };
        applySegmentChange(
          segmentsRef.current.map((s) => (s.id === seg.id ? nextSeg : s)),
        );
        return;
      }
      if (regArming === 'awaiting-source') {
        if (!patient) {
          const rec = ensureRegistrationRecord();
          if (rec) {
            upsertRegistration({
              ...rec,
              error: 'Landmark needs calibrated geometry — this image has none.',
              updatedAt: new Date().toISOString(),
            });
          }
          return;
        }
        regPendingSourceRef.current = patient;
        setRegArming('awaiting-target');
        return;
      }
      if (regArming === 'awaiting-target') {
        if (!patient) {
          const rec = ensureRegistrationRecord();
          if (rec) {
            upsertRegistration({
              ...rec,
              error: 'Landmark needs calibrated geometry — this image has none.',
              updatedAt: new Date().toISOString(),
            });
          }
          return;
        }
        const pending = regPendingSourceRef.current;
        if (!pending) {
          setRegArming('awaiting-source');
          return;
        }
        const rec = ensureRegistrationRecord();
        if (!rec) return;
        upsertRegistration({
          ...rec,
          landmarks: [...rec.landmarks, { source: pending, target: patient }],
          // A new pair invalidates the fitted transform.
          transform: null,
          error: null,
          updatedAt: new Date().toISOString(),
        });
        regPendingSourceRef.current = null;
        setRegArming('idle');
      }
    },
    [
      brushMode,
      brushRadiusMm,
      regArming,
      slotAssignments,
      slotStates,
      ensureVolume,
      applySegmentChange,
      ensureRegistrationRecord,
      upsertRegistration,
    ],
  );

  /**
   * D2 — MPR geometry refusal: the series failed volume.ts validation
   * (explicit code + message). Stay in stack mode, show the refusal as
   * a banner, and audit it as an error event. No volume is built.
   */
  const handleMprRefused = useCallback(
    (refusal: MprRefusal) => {
      setMprRefusal(refusal);
      setViewMode('stack');
      recordAudit(
        'error',
        selectedStudyUID ?? '',
        `MPR refused (${refusal.code}): ${refusal.message}`,
      );
    },
    [recordAudit, selectedStudyUID],
  );

  const handleViewModeChange = useCallback((mode: ViewMode) => {
    // B-17: the view-mode switch is guarded — the MPR/3D view is
    // refused in patient mode (defence in depth: the patient shell
    // never offers the switch, but the handler must refuse it even
    // if a future caller does). ViewMode is only 'stack' | 'mpr';
    // comparison is a separate toggle whose guard lives in
    // handleOpenComparison.
    if (mode === 'mpr') {
      const g = guardAction(modeRef.current, 'mpr3d');
      if (!g.allowed) {
        recordAudit('error', selectedStudyUID ?? '', `View-mode change refused: ${g.reason}`);
        return;
      }
      setMprRefusal(null);
    }
    setViewMode(mode);
  }, [recordAudit, selectedStudyUID]);

  /**
   * A4-02 — measurement tools are unavailable on MPR planes (the
   * MPR hint says so), so entering MPR must deactivate them instead
   * of leaving one visibly active in the toolbar; leaving MPR
   * restores the tool that was active before. This is an effect on
   * viewMode — not part of handleViewModeChange — because MPR is
   * also entered directly (hanging protocols, applyProtocolForStudy)
   * and left directly (MprView's onExit calls setViewMode('stack')),
   * and every path must deactivate / restore the same way.
   */
  const MEASUREMENT_TOOLS: ActiveTool[] = [
    'measure',
    'angle',
    'roiEllipse',
    'roiRect',
    'point',
    'text',
  ];
  useEffect(() => {
    if (viewMode === 'mpr') {
      const current = activeToolRef.current;
      if (MEASUREMENT_TOOLS.includes(current)) {
        preMprToolRef.current = current;
        setActiveTool('windowlevel');
      }
    } else if (preMprToolRef.current) {
      const restore = preMprToolRef.current;
      preMprToolRef.current = null;
      setActiveTool(restore);
    }
    // Runs on viewMode only; activeTool is read through its ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewMode]);

  const handleUndoMeasurements = useCallback(() => {
    const next = undoHistory(measureHistory);
    if (next === measureHistory) return;
    setMeasureHistory(next);
    setMeasurements(next.present);
  }, [measureHistory]);

  const handleRedoMeasurements = useCallback(() => {
    const next = redoHistory(measureHistory);
    if (next === measureHistory) return;
    setMeasureHistory(next);
    setMeasurements(next.present);
  }, [measureHistory]);

  const handleAddMeasurement = useCallback(
    (m: StoredMeasurement) => {
      // B-17: measurements are guarded at the funnel — distance /
      // angle / point / text use 'measure', ROIs use 'roiAnnotate'.
      // In patient mode this refuses (and audits) instead of storing.
      const action = m.kind === 'ellipse-roi' || m.kind === 'rect-roi' ? 'roiAnnotate' : 'measure';
      const g = guardAction(modeRef.current, action);
      if (!g.allowed) {
        recordAudit(
          'error',
          m.studyInstanceUID,
          `Measurement refused: ${g.reason}`,
        );
        return;
      }
      applyMeasurementChange([...measurements, m]);
      recordAudit(
        'measurement-saved',
        m.studyInstanceUID,
        `Saved ${measurementSummary(m)} on frame ${m.frameNumber + 1}.`,
      );
    },
    [measurements, applyMeasurementChange, recordAudit],
  );

  /** Clear measurements on the ACTIVE viewport's current image only. */
  const handleClearMeasurements = useCallback(() => {
    if (!currentImage) return;
    const imageId = currentImage.imageId;
    const cleared = measurements.filter((m) => m.imageId === imageId);
    if (cleared.length === 0) return;
    applyMeasurementChange(measurements.filter((m) => m.imageId !== imageId));
    recordAudit(
      'measurement-deleted',
      currentImage.studyInstanceUID ?? MISSING_STUDY_UID,
      `Cleared ${cleared.length} measurement(s) on the current image.`,
    );
  }, [currentImage, measurements, applyMeasurementChange, recordAudit]);

  /** C2 — edit a text annotation's text or a point's label, in place. */
  const handleEditMeasurement = useCallback(
    (id: string, patch: { text?: string; label?: string }) => {
      const target = measurements.find((m) => m.id === id);
      applyMeasurementChange(
        measurements.map((m) =>
          m.id === id ? ({ ...m, ...patch } as StoredMeasurement) : m,
        ),
      );
      if (target) {
        recordAudit(
          'measurement-saved',
          target.studyInstanceUID,
          `Edited ${measurementSummary({ ...target, ...patch } as StoredMeasurement)}.`,
        );
      }
    },
    [measurements, applyMeasurementChange, recordAudit],
  );

  const handleDeleteMeasurement = useCallback(
    (id: string) => {
      const target = measurements.find((m) => m.id === id);
      applyMeasurementChange(measurements.filter((m) => m.id !== id));
      if (target) {
        recordAudit(
          'measurement-deleted',
          target.studyInstanceUID,
          `Deleted ${measurementSummary(target)}.`,
        );
      }
    },
    [measurements, applyMeasurementChange, recordAudit],
  );

  /** C2 — delete all measurements for the open study only. */
  const handleDeleteAllMeasurements = useCallback(() => {
    if (!selectedStudyUID) return;
    const removed = measurements.filter(
      (m) => m.studyInstanceUID === selectedStudyUID,
    );
    if (removed.length === 0) return;
    applyMeasurementChange(
      measurements.filter((m) => m.studyInstanceUID !== selectedStudyUID),
    );
    recordAudit(
      'measurement-deleted',
      selectedStudyUID,
      `Deleted all ${removed.length} measurement(s) for this study.`,
    );
  }, [selectedStudyUID, measurements, applyMeasurementChange, recordAudit]);

  /**
   * C2/C3 — jump to a measurement's (or key image's) frame: load its
   * series into the active viewport and set its frame. assignSeries
   * resets the frame to 0, so the frame is set after it (both are
   * functional setState calls, so they apply in order).
   */
  const jumpToFrame = useCallback(
    (studyUID: string, seriesUID: string, frameNumber: number) => {
      assignSeriesToSlot(activeSlot, studyUID, seriesUID);
      updateSlotState(activeSlot, { frameIndex: frameNumber, cinePlaying: false });
    },
    [activeSlot, assignSeriesToSlot, updateSlotState],
  );

  const handleJumpToMeasurement = useCallback(
    (m: StoredMeasurement) => {
      jumpToFrame(m.studyInstanceUID, m.seriesInstanceUID, m.frameNumber);
    },
    [jumpToFrame],
  );

  const handleJumpToKeyImage = useCallback(
    (k: KeyImage) => {
      jumpToFrame(k.studyInstanceUID, k.seriesInstanceUID, k.frameNumber);
    },
    [jumpToFrame],
  );

  /** C3 — bookmark a frame as a key image (deduped by SOP + frame). */
  const bookmarkKeyImage = useCallback(
    (image: ParsedDicom, frameNumber: number) => {
      const studyUID = image.studyInstanceUID ?? MISSING_STUDY_UID;
      const seriesUID = image.seriesInstanceUID ?? MISSING_SERIES_UID;
      const sopUID = image.sopInstanceUID ?? '';
      // Dedup pre-check (against the ref, not inside the updater) so
      // the audit event is only recorded when a bookmark is actually
      // added — a duplicate click must not write a key-image-added
      // event for a bookmark that already exists.
      if (
        keyImagesRef.current.some(
          (k) =>
            k.studyInstanceUID === studyUID &&
            k.seriesInstanceUID === seriesUID &&
            k.sopInstanceUID === sopUID &&
            k.frameNumber === frameNumber,
        )
      ) {
        return;
      }
      setKeyImages((prev) => [
        ...prev,
        {
          id: `key-${Date.now()}-${prev.length}`,
          studyInstanceUID: studyUID,
          seriesInstanceUID: seriesUID,
          sopInstanceUID: sopUID,
          frameNumber,
          imageId: image.imageId,
          label: `Frame ${frameNumber + 1}`,
          createdAt: new Date().toISOString(),
        },
      ]);
      recordAudit(
        'key-image-added',
        studyUID,
        `Bookmarked frame ${frameNumber + 1} as a key image.`,
      );
    },
    [recordAudit],
  );

  const handleBookmarkCurrentFrame = useCallback(() => {
    if (!currentImage) return;
    bookmarkKeyImage(currentImage, activeFrameIndex);
  }, [currentImage, activeFrameIndex, bookmarkKeyImage]);

  /** C3 — deleting a key image removes only that bookmark. */
  const handleDeleteKeyImage = useCallback((id: string) => {
    const target = keyImagesRef.current.find((k) => k.id === id);
    setKeyImages((prev) => prev.filter((k) => k.id !== id));
    if (target) {
      recordAudit(
        'key-image-removed',
        target.studyInstanceUID,
        `Removed key image: ${target.label}.`,
      );
    }
  }, [recordAudit]);

  /** C1 — export all persisted studies (live state) as a JSON download. */
  const handleExport = useCallback(() => {
    try {
      const records = groupStateForPersistence(
        studies,
        measurements,
        keyImages,
        segments,
        registrations,
      );
      const json = exportToJson(records);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `viara-annotations-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      const totalMeas = records.reduce((n, r) => n + r.measurements.length, 0);
      const totalKeys = records.reduce((n, r) => n + r.keyImages.length, 0);
      const totalSegs = records.reduce((n, r) => n + r.segments.length, 0);
      const totalRegs = records.reduce((n, r) => n + r.registrations.length, 0);
      setPersistenceError(null);
      setPersistenceStatus(
        `Exported ${totalMeas} measurement(s), ${totalKeys} key image(s), ${totalSegs} segment(s) and ${totalRegs} registration(s) for ${records.length} studie(s) as JSON.`,
      );
      recordAudit(
        'export',
        selectedStudyUID ?? '',
        `Exported ${totalMeas} measurement(s), ${totalKeys} key image(s), ${totalSegs} segment(s) and ${totalRegs} registration(s) for ${records.length} studie(s) as JSON.`,
      );
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      setPersistenceError(`Export failed: ${message}`);
      recordAudit(
        'error',
        selectedStudyUID ?? '',
        `Annotation export failed: ${message}`,
      );
    }
  }, [studies, measurements, keyImages, segments, registrations, recordAudit, selectedStudyUID]);

  /**
   * Milestone F5 — export the active viewport's current image as a PNG.
   * Rendered from the loader's already-rescaled (HU) pixels through the
   * current VOI (mapPixelToDisplay) on a 2D canvas — never a WebGL
   * readback (no preserveDrawingBuffer) — with the derivation metadata
   * and the NON-DIAGNOSTIC label stamped in a footer. An empty
   * viewport is refused (canExport), never a blank PNG.
   */
  const handleExportPng = useCallback(async () => {
    // B-17: PNG export is guarded — patient mode refuses (the old
    // code called canExport(true), a vacuous check that could never
    // refuse anything). An empty viewport is still refused by
    // canExport(hasImage) with an explicit message, never a blank PNG.
    const guard = guardAction(modeRef.current, 'pngExport');
    if (!guard.allowed) {
      setExportError(guard.reason);
      recordAudit(
        'error',
        currentImage?.studyInstanceUID ?? MISSING_STUDY_UID,
        `PNG export refused: ${guard.reason}`,
      );
      return;
    }
    if (!currentImage || !canExport(!!currentImage)) return;
    setExportError(null);
    try {
      const image = await imageLoader.loadImage(currentImage.imageId);
      const pixelData = image.getPixelData();
      const w = image.columns;
      const h = image.rows;
      if (!pixelData || w <= 0 || h <= 0) {
        throw new Error('No pixel data for the current image.');
      }
      // A2-01 backstop in the export path: never export a frame
      // whose decode returned the wrong number of pixels.
      const decodeError = decodedPixelCountError(
        image.rows,
        image.columns,
        image.numberOfComponents,
        pixelData.length,
      );
      if (decodeError) {
        throw new Error(`Cannot export this image: ${decodeError}`);
      }
      // A3-01: read the LIVE display transform (flip / rotation) from
      // the active viewport's camera at export time — the export must
      // show what the reader sees, not the untransformed frame. A
      // missing/unreadable viewport exports untransformed rather than
      // refusing: the transform is presentation, not the image.
      let flipHorizontal = false;
      let flipVertical = false;
      let rotation = 0;
      try {
        const vp = getSharedRenderingEngine().getViewport(
          viewportIdForSlot(activeSlot),
        ) as unknown as {
          getCamera?: () => {
            flipHorizontal?: boolean;
            flipVertical?: boolean;
            rotation?: number;
          };
          getRotation?: () => number;
        } | null | undefined;
        const cam = vp?.getCamera?.();
        flipHorizontal = !!cam?.flipHorizontal;
        flipVertical = !!cam?.flipVertical;
        rotation = vp?.getRotation?.() ?? cam?.rotation ?? 0;
      } catch {
        /* engine/viewport unavailable — export untransformed */
      }
      rotation = Number.isFinite(rotation)
        ? (((Math.round(rotation) % 360) + 360) % 360)
        : 0;
      const transformParts: string[] = [];
      if (rotation !== 0) transformParts.push(`rotation ${rotation}°`);
      if (flipHorizontal) transformParts.push('flip H');
      if (flipVertical) transformParts.push('flip V');
      const displayTransform =
        transformParts.length > 0 ? transformParts.join(', ') : undefined;
      // A 90°/270° rotation swaps the image dimensions; the output
      // image region (and the footer below it) uses the swapped size.
      const rotated = rotation === 90 || rotation === 270;
      const iw = rotated ? h : w;
      const ih = rotated ? w : h;
      const FOOTER_H = 120;
      const voi = activeSlotState.voi;
      // A3-13: the footer lines and the embedded PNG chunks are built
      // from the SAME input, so they can never disagree. The chunks
      // carry the provenance even if the footer is cropped off.
      const metadataInput = {
        studyUID: currentImage.studyInstanceUID,
        seriesUID: currentImage.seriesInstanceUID,
        sopUID: currentImage.sopInstanceUID,
        windowWidth: voi.windowWidth,
        windowCenter: voi.windowCenter,
        exportedAt: new Date(),
        displayTransform,
      };
      const metadata = buildExportMetadata(metadataInput);
      const lines = [...metadata.split('\n'), exportLabel()];
      // AUD-15: the footer must be at least as wide as its longest
      // line — on a 64 px image the UID lines used to run off the
      // right edge unreadably, so the provenance the export exists
      // to carry was lost. Measure with a scratch context and widen
      // the canvas; the image itself stays at its native width.
      let footerWidth = iw;
      const measureCtx = document.createElement('canvas').getContext('2d');
      if (measureCtx) {
        measureCtx.font = '13px monospace';
        for (const line of lines) {
          footerWidth = Math.max(
            footerWidth,
            Math.ceil(measureCtx.measureText(line).width) + 20,
          );
        }
      }
      // Base grayscale image at native size (VOI + polarity).
      const base = document.createElement('canvas');
      base.width = w;
      base.height = h;
      const baseCtx = base.getContext('2d');
      if (!baseCtx) throw new Error('2D canvas unavailable.');
      const imgData = baseCtx.createImageData(w, h);
      for (let i = 0; i < w * h; i++) {
        let v = mapPixelToDisplay(pixelData[i] as number, voi.windowWidth, voi.windowCenter);
        if (activeSlotState.invert) v = 255 - v;
        imgData.data[i * 4] = v;
        imgData.data[i * 4 + 1] = v;
        imgData.data[i * 4 + 2] = v;
        imgData.data[i * 4 + 3] = 255;
      }
      baseCtx.putImageData(imgData, 0, 0);
      const out = document.createElement('canvas');
      out.width = footerWidth;
      out.height = ih + FOOTER_H;
      const ctx = out.getContext('2d');
      if (!ctx) throw new Error('2D canvas unavailable.');
      // A3-01: composite the base image with the live display
      // transform. Cornerstone's convention (see geometry.ts
      // orientationMarkersForDisplay) is flips first, then a
      // clockwise rotation as seen on screen. Canvas rotate(+) is
      // clockwise as seen on screen, and canvas transforms compose
      // right-to-left, so rotate() then scale() applies the flips
      // first and the rotation second — exactly the display order.
      ctx.save();
      ctx.translate(iw / 2, ih / 2);
      ctx.rotate((rotation * Math.PI) / 180);
      ctx.scale(flipHorizontal ? -1 : 1, flipVertical ? -1 : 1);
      ctx.drawImage(base, -w / 2, -h / 2);
      ctx.restore();
      ctx.fillStyle = '#111111';
      ctx.fillRect(0, ih, footerWidth, FOOTER_H);
      ctx.fillStyle = '#ffffff';
      ctx.font = '13px monospace';
      lines.forEach((line, i) => ctx.fillText(line, 10, ih + 20 + i * 15));
      await new Promise<void>((resolve, reject) => {
        out.toBlob((blob) => {
          if (!blob) {
            reject(new Error('PNG encoding failed.'));
            return;
          }
          // A3-13: embed the derivation metadata as PNG iTXt chunks
          // (in addition to the footer burned into the pixels) so it
          // survives cropping. A failure here is surfaced as an export
          // error, never a silently footer-only PNG.
          void blob
            .arrayBuffer()
            .then((buf) => {
              const stamped = embedPngTextChunks(
                new Uint8Array(buf),
                exportMetadataEntries(metadataInput),
              );
              const stampedBlob = new Blob([stamped], {
                type: 'image/png',
              });
              const url = URL.createObjectURL(stampedBlob);
              const a = document.createElement('a');
              a.href = url;
              a.download = `viara-export-${currentImage.sopInstanceUID ?? 'image'}.png`;
              a.click();
              URL.revokeObjectURL(url);
              resolve();
            })
            .catch(reject);
        }, 'image/png');
      });
      recordAudit(
        'export',
        currentImage.studyInstanceUID ?? MISSING_STUDY_UID,
        `PNG export of ${currentImage.sopInstanceUID ?? 'image'} (WW ${voi.windowWidth} / WL ${voi.windowCenter}).`,
      );
    } catch (err) {
      setExportError(err instanceof Error ? err.message : String(err));
    }
  }, [currentImage, activeSlot, activeSlotState, recordAudit]);

  /**
   * C1 — import a JSON export: the file is validated wholesale
   * (schema version + UIDs); a malformed file is rejected with an
   * explicit error and imports nothing. Valid records merge by study
   * UID (union by id, imported record wins on conflict).
   */
  const handleImportFile = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        const doc = importFromJson(text);
        let addedMeas = 0;
        let addedKeys = 0;
        let addedSegs = 0;
        let addedRegs = 0;
        const nextMeasurements = [...measurements];
        const nextKeyImages = [...keyImages];
        const nextSegments = [...segments];
        const nextRegistrations = [...registrations];
        for (const record of doc.studies) {
          const existing = persistedRef.current.get(record.studyInstanceUID) ?? null;
          const merged = mergeStudyData(existing, record);
          persistedRef.current.set(record.studyInstanceUID, merged);
          for (const m of record.measurements) {
            const idx = nextMeasurements.findIndex((x) => x.id === m.id);
            const restored = fromPersistedMeasurement(m);
            if (idx >= 0) nextMeasurements[idx] = restored;
            else {
              nextMeasurements.push(restored);
              addedMeas += 1;
            }
          }
          for (const k of record.keyImages) {
            const idx = nextKeyImages.findIndex((x) => x.id === k.id);
            if (idx >= 0) nextKeyImages[idx] = k;
            else {
              nextKeyImages.push(k);
              addedKeys += 1;
            }
          }
          for (const s of record.segments) {
            const idx = nextSegments.findIndex((x) => x.id === s.id);
            const restored = fromPersistedSegment(s);
            if (idx >= 0) nextSegments[idx] = restored;
            else {
              nextSegments.push(restored);
              addedSegs += 1;
            }
          }
          for (const r of record.registrations) {
            const idx = nextRegistrations.findIndex((x) => x.id === r.id);
            const restored = fromPersistedRegistration(r);
            if (idx >= 0) nextRegistrations[idx] = restored;
            else {
              nextRegistrations.push(restored);
              addedRegs += 1;
            }
          }
        }
        applyMeasurementChange(nextMeasurements);
        setKeyImages(nextKeyImages);
        setSegments(nextSegments);
        setSegmentHistory(createUndoStack(nextSegments));
        setRegistrations(nextRegistrations);
        if (
          nextRegistrations.length > 0 &&
          !regSelectionRef.current.sourceSeriesUID &&
          !regSelectionRef.current.targetSeriesUID
        ) {
          const first = nextRegistrations[0];
          setRegSelection({
            sourceStudyUID: first.sourceStudyUID,
            sourceSeriesUID: first.sourceSeriesUID,
            targetStudyUID: first.targetStudyUID,
            targetSeriesUID: first.targetSeriesUID,
          });
        }
        setPersistenceError(null);
        setPersistenceStatus(
          `Imported ${addedMeas} new measurement(s), ${addedKeys} new key image(s), ${addedSegs} new segment(s) and ${addedRegs} new registration(s) from ${file.name} (${doc.studies.length} studie(s)).`,
        );
        recordAudit(
          'import',
          doc.studies[0]?.studyInstanceUID ?? selectedStudyUID ?? '',
          `Imported ${addedMeas} new measurement(s), ${addedKeys} new key image(s), ${addedSegs} new segment(s) and ${addedRegs} new registration(s) from ${file.name} (${doc.studies.length} studie(s)).`,
        );
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        setPersistenceError(message);
        recordAudit(
          'error',
          selectedStudyUID ?? '',
          `Annotation import failed (${file.name}): ${message}`,
        );
      }
    },
    [measurements, keyImages, segments, registrations, applyMeasurementChange, recordAudit, selectedStudyUID],
  );

  /** C1 — delete the open study's saved measurements + key images. */
  const handleClearStudyData = useCallback(() => {
    if (!selectedStudyUID) return;
    const uid = selectedStudyUID;
    const removedMeas = measurements.filter((m) => m.studyInstanceUID === uid);
    const removedKeys = keyImagesRef.current.filter(
      (k) => k.studyInstanceUID === uid,
    );
    const removedSegs = segmentsRef.current.filter((s) => s.studyInstanceUID === uid);
    const removedRegs = registrationsRef.current.filter((r) => r.studyInstanceUID === uid);
    applyMeasurementChange(
      measurements.filter((m) => m.studyInstanceUID !== uid),
    );
    setKeyImages((prev) => prev.filter((k) => k.studyInstanceUID !== uid));
    const remainingSegs = segmentsRef.current.filter((s) => s.studyInstanceUID !== uid);
    setSegments(remainingSegs);
    setSegmentHistory(createUndoStack(remainingSegs));
    setActiveSegmentId((prev) =>
      removedSegs.some((s) => s.id === prev) ? null : prev,
    );
    setRegistrations((prev) => prev.filter((r) => r.studyInstanceUID !== uid));
    if (removedRegs.length > 0) {
      setRegSelection({
        sourceStudyUID: null,
        sourceSeriesUID: null,
        targetStudyUID: null,
        targetSeriesUID: null,
      });
      setRegArming('idle');
      regPendingSourceRef.current = null;
      setRegShowFusion(false);
      setFusionVolumes(null);
    }
    persistedRef.current.delete(uid);
    void getPersistenceStore()
      .clearStudy(uid)
      .catch((err: unknown) => {
        setPersistenceError(
          `Could not clear saved data: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
    setPersistenceStatus(`Cleared saved measurements, key images, segments and registrations for this study.`);
    if (removedMeas.length > 0) {
      recordAudit(
        'measurement-deleted',
        uid,
        `Cleared ${removedMeas.length} measurement(s) for this study.`,
      );
    }
    if (removedKeys.length > 0) {
      recordAudit(
        'key-image-removed',
        uid,
        `Cleared ${removedKeys.length} key image(s) for this study.`,
      );
    }
    if (removedSegs.length > 0 || removedRegs.length > 0) {
      recordAudit(
        'measurement-deleted',
        uid,
        `Cleared ${removedSegs.length} segment(s) and ${removedRegs.length} registration(s) for this study.`,
      );
    }
  }, [selectedStudyUID, measurements, applyMeasurementChange, recordAudit]);

  /**
   * Close the ACTIVE study (B7): pure state transition via closeStudy
   * (removes the study, its measurements, its tracked cache entries;
   * other open studies untouched), then the real Cornerstone cleanup —
   * per-image `cache.removeImageLoadObject(id, { force: true })`, plus
   * `cache.purgeCache()` only when nothing remains open. The shared
   * RenderingEngine is NOT destroyed (viewports reuse it). In launched
   * mode the launch token is discarded only when the last in-scope
   * study closes (G1: a launch may scope several studies). Runtime effect of the
   * Cornerstone calls is NOT_VERIFIED in this VM (no GPU / browser).
   */
  const handleCloseStudy = useCallback(() => {
    if (!selectedStudyUID) return;
    const uid = selectedStudyUID;
    const result = closeStudy({
      studies,
      measurements,
      selectedStudyUID: uid,
      selectedSeriesUID,
      cache: imageCacheRef.current,
    });
    try {
      for (const id of result.removedImageIds) {
        if (cornerstoneCache.isLoaded(id)) {
          cornerstoneCache.removeImageLoadObject(id, { force: true });
        }
        // F4: the LRU accounting drops the closed study's images too,
        // and every in-flight prefetch from before the close is stale.
        lruCacheRef.current?.evict(id);
      }
      // PERF-006: drop this study's wadouri fileManager slots
      // (index-stable — other studies' dicomfile:<n> ids keep
      // working). When nothing remains open, purge the loader's
      // parsed-dataset cache too: it holds whole file byteArrays and
      // was never purged, which retained ~+0.19 MB per open/close
      // cycle (see lib/loaderCache.ts).
      removeFileManagerEntries(result.removedImageIds);
      if (result.studies.length === 0) {
        cornerstoneCache.purgeCache();
        purgeLoaderCaches(result.removedImageIds);
      }
    } catch {
      /* Cache eviction is best-effort; the App state is already cleared. */
    }
    loadTokenRef.current += 1;
    const lru = lruCacheRef.current;
    if (lru) {
      setCacheStatus(
        `Cache ${(lru.sizeBytes() / 1048576).toFixed(1)} MB / 512 MB · ${lru.count()} images${heapStatusPart()}`,
      );
    }
    // G1: a launch may scope several studies (primary + same-patient
    // comparisons, as in the reference `study_instance_uids` claim).
    // Discard the launch token only when NO in-scope study remains
    // open — closing one study of a multi-study launch must not kill
    // the session for the others.
    if (
      launchRef.current &&
      isStudyInScope(launchRef.current, uid) &&
      !result.studies.some((s) => isStudyInScope(launchRef.current!, s.studyInstanceUID))
    ) {
      discardLaunchToken();
    }
    setStudies(result.studies);
    setMeasurements(result.measurements as unknown as StoredMeasurement[]);
    // Closing is not an annotation action: reset the undo stack to
    // the post-close list so Undo cannot resurrect a closed study.
    setMeasureHistory(
      createUndoStack(result.measurements as unknown as StoredMeasurement[]),
    );
    // C1/C3: the closed study's key images go with it, and its stored
    // record is deleted so a later re-import does not resurrect it.
    // Milestone E: its segments and registrations go with it too.
    setKeyImages((prev) => prev.filter((k) => k.studyInstanceUID !== uid));
    const remainingSegs = segmentsRef.current.filter((s) => s.studyInstanceUID !== uid);
    setSegments(remainingSegs);
    setSegmentHistory(createUndoStack(remainingSegs));
    setActiveSegmentId((prev) =>
      segmentsRef.current.some((s) => s.id === prev && s.studyInstanceUID === uid)
        ? null
        : prev,
    );
    setRegistrations((prev) => prev.filter((r) => r.studyInstanceUID !== uid));
    if (regSelectionRef.current.sourceStudyUID === uid || regSelectionRef.current.targetStudyUID === uid) {
      setRegSelection({
        sourceStudyUID: null,
        sourceSeriesUID: null,
        targetStudyUID: null,
        targetSeriesUID: null,
      });
      setRegArming('idle');
      regPendingSourceRef.current = null;
      setRegShowFusion(false);
      setFusionVolumes(null);
    }
    persistedRef.current.delete(uid);
    void getPersistenceStore()
      .clearStudy(uid)
      .catch(() => {
        /* The in-memory state is already cleared; a stale stored copy
           is reported on the next load, not fatal here. */
      });
    setImportedCount(
      result.studies.reduce(
        (n, s) => n + s.series.reduce((m, ser) => m + ser.images.length, 0),
        0,
      ),
    );
    setSlotAssignments((prev) =>
      prev.map((a) => (a?.studyUID === uid ? null : a)),
    );
    setSlotStates((prev) =>
      prev.map((s, i) =>
        slotAssignments[i]?.studyUID === uid
          ? { ...defaultSlotState(), cinePlaying: false }
          : s,
      ),
    );
    // Wave 4: same sticky-MPR reset as handleCloseAllStudies — when
    // the last study closes, the view returns to the stack empty
    // state so the next import lands in the stack view.
    if (result.studies.length === 0) setViewMode('stack');
  }, [selectedStudyUID, selectedSeriesUID, studies, measurements, slotAssignments, heapStatusPart]);

  /**
   * PERF-008 (remediation 2026-12-01): Close ALL studies — the
   * close-all path (`closeAllStudies` in lib/cleanup.ts) was
   * unit-tested only and had no UI control; the only way to reach
   * the full purge (`cache.purgeCache()` when nothing remains) was
   * closing studies one by one. This mirrors handleCloseStudy for
   * every open study at once: all Cornerstone images evicted, the
   * LRU emptied, `purgeCache()` called (nothing remains), all
   * measurements / key images / segments / registrations cleared,
   * all stored records deleted, slots reset, and — since no
   * in-scope study can remain — the launch token discarded. The
   * button lives in the web-shell header only (patient mode never
   * renders it); like handleCloseStudy it is a state transition,
   * not an annotation action, so the undo stacks reset to empty.
   */
  const handleCloseAllStudies = useCallback(() => {
    if (studies.length === 0) return;
    const result = closeAllStudies({
      studies,
      measurements,
      selectedStudyUID,
      selectedSeriesUID,
      cache: imageCacheRef.current,
    });
    try {
      for (const id of result.removedImageIds) {
        if (cornerstoneCache.isLoaded(id)) {
          cornerstoneCache.removeImageLoadObject(id, { force: true });
        }
        lruCacheRef.current?.evict(id);
      }
      cornerstoneCache.purgeCache();
      // PERF-006: purge the loader-side caches too (fileManager slots
      // + parsed-dataset cache holding whole file byteArrays) — see
      // lib/loaderCache.ts. Nothing remains open here, so the purge
      // cannot hurt a live imageId. The fileManager release uses
      // remove() per slot, never purge(): purge() would reset the
      // array and let in-flight loads from the closed study poison
      // the next import's cache entries under reused ids.
      purgeLoaderCaches(result.removedImageIds);
    } catch {
      /* Cache eviction is best-effort; the App state is already cleared. */
    }
    loadTokenRef.current += 1;
    const lru = lruCacheRef.current;
    if (lru) {
      setCacheStatus(
        `Cache ${(lru.sizeBytes() / 1048576).toFixed(1)} MB / 512 MB · ${lru.count()} images${heapStatusPart()}`,
      );
    }
    if (launchRef.current) {
      discardLaunchToken();
    }
    const closedUIDs = result.closedStudyUIDs;
    setStudies(result.studies);
    setMeasurements([]);
    setMeasureHistory(createUndoStack<StoredMeasurement[]>([]));
    setKeyImages([]);
    setSegments([]);
    setSegmentHistory(createUndoStack<SegmentRecord[]>([]));
    setActiveSegmentId(null);
    setRegistrations([]);
    setRegSelection({
      sourceStudyUID: null,
      sourceSeriesUID: null,
      targetStudyUID: null,
      targetSeriesUID: null,
    });
    setRegArming('idle');
    regPendingSourceRef.current = null;
    setRegShowFusion(false);
    setFusionVolumes(null);
    for (const studyUID of closedUIDs) {
      persistedRef.current.delete(studyUID);
      void getPersistenceStore()
        .clearStudy(studyUID)
        .catch(() => {
          /* See handleCloseStudy: a stale stored copy is reported on the next load. */
        });
    }
    setImportedCount(0);
    setSlotAssignments((prev) => prev.map(() => null));
    setSlotStates((prev) => prev.map(() => defaultSlotState()));
    // Wave 4 (pre-existing defect found by the wave3-check W3-03
    // regression): closing all studies left viewMode wherever it was,
    // so closing from MPR and importing again landed the fresh study
    // in the MPR view instead of the stack — 'Slice 1 / 5' never
    // appeared. With nothing open there is nothing to show in MPR;
    // the empty state is the stack view's. (A protocol pick to a
    // non-MPR protocol would reset the view via
    // applyProtocolForStudy's else-branch, but close-all is not a
    // protocol pick — the close paths must own the reset for the
    // general case.)
    setViewMode('stack');
  }, [studies, measurements, selectedStudyUID, selectedSeriesUID, heapStatusPart]);

  // Keyboard shortcuts (A4-20; the table lives in lib/shortcuts.ts
  // and is rendered in the Preferences panel). [ / ] — previous /
  // next study; 1–9 — tools; L / B — Lung / Brain preset; Space —
  // cine; M — MPR toggle; P — Preferences panel. Ignored while typing
  // in a field; Space on a focused button lets the button activate.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '[') {
        e.preventDefault();
        goToStudy(-1);
        return;
      }
      if (e.key === ']') {
        e.preventDefault();
        goToStudy(1);
        return;
      }
      if (e.key === ' ') {
        // A focused button owns Space (its own activation wins).
        if (target && target.tagName === 'BUTTON') return;
        e.preventDefault();
        updateSlotState(activeSlot, { cinePlaying: !activeSlotState.cinePlaying });
        return;
      }
      const tool = toolForKey(e.key);
      if (tool) {
        // A4-02: measurement tools stay unavailable on MPR planes —
        // the keyboard must not bypass the disabled toolbar buttons.
        if (viewMode === 'mpr' && MEASUREMENT_TOOLS.includes(tool)) return;
        e.preventDefault();
        setActiveTool(tool);
        return;
      }
      const key = e.key.toLowerCase();
      if (key === 'l' || key === 'b') {
        const preset = WINDOW_PRESETS.find((p) => p.name === (key === 'l' ? 'Lung' : 'Brain'));
        if (preset) {
          e.preventDefault();
          updateSlotState(activeSlot, {
            voi: { windowWidth: preset.windowWidth, windowCenter: preset.windowCenter },
          });
        }
        return;
      }
      if (key === 'm') {
        e.preventDefault();
        if (viewMode === 'mpr') handleViewModeChange('stack');
        else if (activeImages.length >= 2) handleViewModeChange('mpr');
        return;
      }
      if (key === 'p') {
        e.preventDefault();
        setPrefsOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [goToStudy, viewMode, activeImages.length, activeSlot, activeSlotState, updateSlotState, handleViewModeChange]);

  const importFiles = useCallback(async (files: File[], opts?: { internalPatientFetch?: boolean }) => {
    if (files.length === 0) return;
    // V3-01: a new import clears the previous warnings with the errors.
    setImportWarnings([]);
    // B-17: local import is guarded — patient mode is read-only and
    // refuses file import at the funnel (the header buttons are
    // disabled too, but the handler must refuse even if called
    // directly, e.g. by drag-and-drop or the desktop bridge).
    // The ONE exception is the patient launch auto-fetch
    // (`internalPatientFetch`): that is not a local import — it is
    // the launched study arriving over DICOMweb for the single-study
    // patient shell, scope-checked by the launch itself. Without it
    // Patient Viewer could never show images.
    const isPatientFetch = opts?.internalPatientFetch === true && modeRef.current === 'patient' && launchRef.current !== null;
    if (!isPatientFetch) {
      const importGuard = guardAction(modeRef.current, 'localFileImport');
      if (!importGuard.allowed) {
        setImportErrors([`Import refused: ${importGuard.reason}`]);
        recordAudit('error', '', `Local import refused: ${importGuard.reason}`);
        return;
      }
    }
    // A failed launch loads nothing — not even local files.
    if (launchErrorRef.current) {
      setImportErrors([
        `Launch failed (${launchErrorRef.current.code}): ${launchErrorRef.current.error} No study was loaded.`,
      ]);
      recordAudit(
        'error',
        '',
        `Local import refused: launch failed (${launchErrorRef.current.code}).`,
      );
      return;
    }
    // A6-02: per-batch size cap, checked on the files' declared
    // sizes BEFORE any byte is read or parsed — a multi-GiB batch
    // used to be read fully into the tab. The whole batch is refused
    // with the limit named; no file in it is parsed. The internal
    // patient-fetch path is exempt: it is the launched study arriving
    // over DICOMweb (a legitimately large study must still load for
    // the patient), and each fetched file is still subject to the
    // per-file cap in parseDicomFile.
    if (!isPatientFetch) {
      const batchBytes = files.reduce((n, f) => n + f.size, 0);
      if (batchBytes > MAX_IMPORT_BATCH_BYTES) {
        const message =
          `Import refused: this batch is ${(batchBytes / (1024 * 1024 * 1024)).toFixed(2)} GiB — over the ${formatGiB(MAX_IMPORT_BATCH_BYTES)} per-batch import limit (${files.length} file(s)). No file was imported.`;
        setImportErrors([message]);
        recordAudit(
          'error',
          '',
          `Local import refused: batch over the ${formatGiB(MAX_IMPORT_BATCH_BYTES)} limit.`,
        );
        return;
      }
    }
    setImporting(true);
    setImportErrors([]);
    setImportNotice(null);
    // A5-04: a Cancel button (header) sets this flag; the loop stops
    // between files and keeps whatever was already parsed.
    importCancelRef.current = false;
    setImportProgress({ done: 0, total: files.length, currentFile: files[0]!.name });
    // A1-02: the parse loop lives in lib/importPipeline.ts
    // (parseFilesWithProgress) with the same unit-test coverage —
    // progress at file 0 and every 8, cancel checked before/after
    // each file, per-file errors collected as `name: message`.
    // B-06/B-07: parseDicomFile refuses corrupt/truncated files and
    // files without PixelData with an explicit error — they are
    // listed here as failed files, never as studies.
    const { parsed, errors, cancelled } = await parseFilesWithProgress(files, {
      parse: parseDicomFile,
      isCancelled: () => importCancelRef.current,
      onProgress: (p) => setImportProgress(p),
    });
    setImportProgress(null);
    setImporting(false);
    if (cancelled) {
      if (parsed.length === 0) {
        // Nothing was imported — the app is exactly as it was.
        setImportNotice(
          'Import cancelled — no files were imported. Earlier studies are unchanged.',
        );
        recordAudit(
          'error',
          '',
          'Local import cancelled by the user before any file was imported.',
        );
        return;
      }
      // Partial import: the parsed files continue through the normal
      // gate/merge below; the note says so, and earlier studies are
      // untouched (mergeStudies preserves them — see B-02).
      setImportNotice(
        `Import cancelled after ${parsed.length} of ${files.length} file(s) — the imported files were kept and earlier studies are unchanged.`,
      );
      recordAudit(
        'error',
        '',
        `Local import cancelled by the user after ${parsed.length} of ${files.length} file(s); the partial import was kept.`,
      );
    }
    if (parsed.length === 0) {
      setImportErrors(errors);
      return;
    }
    // B-03/B-13 — import gate: dedupe by SOP Instance UID and refuse
    // PatientID conflicts (same SOP UID or same Study UID under a
    // different PatientID), with both identities named in the error.
    // Duplicates are skipped visibly; conflicts are quarantined —
    // neither is ever silently merged.
    const gate = checkImportBatch(parsed, studiesRef.current);
    if (gate.duplicates.length > 0) {
      const noun = gate.duplicates.length === 1 ? 'duplicate file' : 'duplicate files';
      errors.push(
        `Skipped ${gate.duplicates.length} ${noun} (same SOP Instance UID already imported): ` +
          gate.duplicates.map((d) => `${d.fileName} (${d.sopInstanceUID})`).join(', '),
      );
    }
    if (gate.conflicts.length > 0) {
      for (const c of gate.conflicts) errors.push(c.message);
      recordAudit(
        'error',
        '',
        `${gate.conflicts.length} conflicting file(s) refused at import: ${gate.conflicts[0]?.message ?? ''}`,
      );
    }
    // ADV-01 / V3-01: a series carrying more than one Modality is
    // warned about visibly — in the WARNINGS block, not the errors
    // list: the files are still accepted, so the message must never
    // read as a failed import.
    if (gate.warnings.length > 0) {
      setImportWarnings(gate.warnings.map((w) => w.message));
    }
    const grouped = groupIntoStudies(gate.accepted);
    // H1/G3-8: in launched mode, locally imported out-of-scope studies
    // are refused AT IMPORT — they never enter App state (previously
    // they were loaded into state and only hidden by the display
    // filter, so state-level isolation was weaker than display-level
    // isolation). In-scope studies still load. The refusal is
    // explicit: an import error listing the skipped studies, plus an
    // audit `error` event. Local files never touch the launch token,
    // so this is not a token-scope change — it is state hygiene.
    const { inScope: inScopeStudies, outOfScope: skippedStudies } =
      partitionStudiesByScope(grouped, launchRef.current);
    if (skippedStudies.length > 0) {
      const skippedUIDs = skippedStudies.map((s) => s.studyInstanceUID).join(', ');
      const skipNoun = skippedStudies.length === 1 ? 'study' : 'studies';
      errors.push(
        `Skipped ${skippedStudies.length} out-of-scope ${skipNoun} in launched mode (not part of this VIARA launch): ${skippedUIDs}`,
      );
      recordAudit(
        'error',
        '',
        `Skipped ${skippedStudies.length} out-of-scope ${skipNoun} on import in launched mode: ${skippedUIDs}.`,
      );
    }
    setImportErrors(errors);
    for (const study of inScopeStudies) {
      for (const series of study.series) {
        for (const img of series.images) {
          imageCacheRef.current.add(img.imageId, study.studyInstanceUID);
        }
      }
    }
    // B-02: merge into the existing list (scope-filtered), preserving
    // prior studies — importing a second study no longer replaces the
    // first. B-13/PID-05: the merged result is verified with
    // verifyNoMixing (production import path, not test-only); a
    // mixing problem refuses the whole import and keeps the previous
    // studies untouched.
    const mergedStudies = mergeStudies(studiesRef.current, inScopeStudies);
    const isolation = verifyNoMixing(mergedStudies, measurementsRef.current);
    if (!isolation.ok) {
      const detail = isolation.problems.join(' ');
      setImportErrors([...errors, `Import refused — patient/study isolation check failed: ${detail}`]);
      recordAudit('error', '', `Import refused by isolation check: ${detail}`);
      return;
    }
    setStudies(mergedStudies);
    // The header count is the images actually loaded (in scope), not
    // every file parsed — skipped studies are not imported.
    setImportedCount(
      inScopeStudies.reduce(
        (n, s) => n + s.series.reduce((m, ser) => m + ser.images.length, 0),
        0,
      ),
    );
    // C1 — merge persisted annotations for the imported studies (by
    // study UID) into the live state, deduplicated by record id.
    // A new import resets the undo stack to the merged list.
    // Milestone E: segments and registrations merge the same way.
    // B-12: saved records merge ONLY when the mode is resolved and
    // is not patient — the patient fetch path above loads the study
    // but must never pull staff annotations/key images into state.
    const mayMergePersisted = modeResolvedRef.current && modeRef.current !== 'patient';
    const mergedMeasurements = [...measurements];
    const mergedKeyImages = [...keyImages];
    const mergedSegments = [...segmentsRef.current];
    const mergedRegistrations = [...registrationsRef.current];
    for (const study of mayMergePersisted ? inScopeStudies : []) {
      const saved = persistedRef.current.get(study.studyInstanceUID);
      if (!saved) continue;
      for (const m of saved.measurements) {
        const idx = mergedMeasurements.findIndex((x) => x.id === m.id);
        const restored = fromPersistedMeasurement(m);
        if (idx >= 0) mergedMeasurements[idx] = restored;
        else mergedMeasurements.push(restored);
      }
      for (const k of saved.keyImages) {
        if (!mergedKeyImages.some((x) => x.id === k.id)) mergedKeyImages.push(k);
      }
      for (const s of saved.segments) {
        const idx = mergedSegments.findIndex((x) => x.id === s.id);
        const restored = fromPersistedSegment(s);
        if (idx >= 0) mergedSegments[idx] = restored;
        else mergedSegments.push(restored);
      }
      for (const r of saved.registrations) {
        const idx = mergedRegistrations.findIndex((x) => x.id === r.id);
        const restored = fromPersistedRegistration(r);
        if (idx >= 0) mergedRegistrations[idx] = restored;
        else mergedRegistrations.push(restored);
      }
    }
    setMeasurements(mergedMeasurements);
    setMeasureHistory(createUndoStack(mergedMeasurements));
    setKeyImages(mergedKeyImages);
    setSegments(mergedSegments);
    setSegmentHistory(createUndoStack(mergedSegments));
    setRegistrations(mergedRegistrations);
    // Restore the registration selection from the first saved
    // registration for an imported study, so its transform stays
    // visible after a reload + re-import.
    if (
      mayMergePersisted &&
      mergedRegistrations.length > 0 &&
      !regSelectionRef.current.sourceSeriesUID &&
      !regSelectionRef.current.targetSeriesUID
    ) {
      const first = mergedRegistrations.find((r) =>
        inScopeStudies.some((s) => s.studyInstanceUID === r.studyInstanceUID),
      );
      if (first) {
        setRegSelection({
          sourceStudyUID: first.sourceStudyUID,
          sourceSeriesUID: first.sourceSeriesUID,
          targetStudyUID: first.targetStudyUID,
          targetSeriesUID: first.targetSeriesUID,
        });
      }
    }
    // C4 — importing a study's files opens it: one study-opened event
    // per study. Unparseable files are audited as an error event.
    for (const study of inScopeStudies) {
      const imageCount = study.series.reduce(
        (n, s) => n + s.images.length,
        0,
      );
      recordAudit(
        'study-opened',
        study.studyInstanceUID,
        `Opened study: ${imageCount} image(s) imported.`,
      );
    }
    if (errors.length > 0) {
      recordAudit(
        'error',
        inScopeStudies[0]?.studyInstanceUID ?? '',
        // PERF-010: no numeric "file(s)" claim here — the list mixes
        // per-file errors and per-study-group skips, so a count would
        // mislabel the group entries. The header below is generic too.
        `Import problems: ${errors[0]}`,
      );
    }
    // B-02: a merge into existing studies keeps the current slots
    // and selection — only when nothing is assigned yet (a first
    // import, or the launched study not loaded before) do slots reset
    // and the first study's first series load into slot 0. A later
    // import must NOT yank the reader to the new study (C-check B-02);
    // the new study is selected explicitly from the Studies panel,
    // like a user would (F-check F4 does exactly that via Next ›).
    const hasAssignment = slotAssignmentsRef.current.some((a) => a !== null);
    if (!hasAssignment) {
      // A new import: stop all cine, reset slots, load the first
      // study's first series into slot 0.
      setSlotStates((prev) =>
        prev.map(() => ({ ...defaultSlotState(), cinePlaying: false })),
      );
      setActiveSlot(0);
      // In launched mode only the launched study may be auto-selected; if
      // it is not among the imported files, select nothing (never silently
      // show another study — see the launched-study-not-loaded banner).
      // `inScopeStudies` is already scope-filtered in launched mode, so
      // its first study is the auto-select candidate in both modes.
      const firstStudy = inScopeStudies[0];
      const firstSeries = firstStudy?.series[0];
      if (firstStudy && firstSeries) {
      const first = firstSeries.images[0];
      // H1 (F LRU gap): the first image is the one the viewport shows
      // immediately, but the Viewport only reports frame CHANGES — so
      // without this the image is not LRU-counted until the user
      // navigates and the cache status reads "0 images" right after
      // import. Record it at auto-select time (put is idempotent: a
      // later frame-change report of the same image just refreshes
      // recency). recordShownImage measures from the Cornerstone
      // cache when the image is already loaded, and falls back to the
      // header estimate at auto-select time (the viewport has not
      // loaded it yet); the rendered frame-change report re-records
      // the same image with measured bytes once it loads.
      if (first) {
        recordShownImage(first);
      }
      setSlotAssignments((prev) => {
        const next = prev.map(() => null as SlotAssignment | null);
        next[0] = {
          studyUID: firstStudy.studyInstanceUID,
          seriesUID: firstSeries.seriesInstanceUID,
        };
        return next;
      });
      updateSlotState(0, {
        frameIndex: 0,
        cinePlaying: false,
        voi:
          first?.windowWidth && first?.windowCenter
            ? { windowWidth: first.windowWidth, windowCenter: first.windowCenter }
            : DEFAULT_VOI,
        // A2-02: same polarity seeding as assignSeriesToSlot — the
        // first import's auto-select must not leave MONOCHROME1
        // inverted (see there).
        invert: photometricInvertDefault(first?.photometricInterpretation),
      });
    } else {
      // No selectable study (launched study not among the imports):
      // clear every slot so no stale study stays on screen.
      setSlotAssignments((prev) => prev.map(() => null));
    }
    }
  }, [updateSlotState, measurements, keyImages, recordAudit, recordShownImage]);

  /** A5-04 — Cancel the running import: the loop stops between files. */
  const cancelImport = useCallback(() => {
    importCancelRef.current = true;
  }, []);

  /**
   * A3-02 — open a study found by a QIDO-RS search: fetch its
   * instances over WADO-RS and load them through the normal
   * importFiles pipeline (which still applies the launch-scope
   * partition, the PatientID/issuer identity gate and the
   * isolation check — the same checks the launch path gets). The
   * scope check runs FIRST, before any request: an out-of-scope
   * study in a launched session is refused explicitly and nothing
   * is fetched. Failures throw with the DICOMweb client's message
   * (or the import gate's), and the panel shows them; no partial
   * study is ever shown as loaded.
   */
  const handleOpenDicomWebStudy = useCallback(
    async (
      study: DicomWebStudy,
      baseUrl: string,
      token: string | undefined,
      options: OpenStudyOptions,
    ): Promise<void> => {
      if (launchRef.current && !isStudyInScope(launchRef.current, study.studyInstanceUID)) {
        const message = `Study ${study.studyInstanceUID} is outside this VIARA launch scope and was not opened.`;
        recordAudit(
          'error',
          study.studyInstanceUID,
          `DICOMweb open refused: ${message}`,
        );
        throw new Error(message);
      }
      const files = await fetchStudyFiles({
        baseUrl,
        token,
        studyInstanceUID: study.studyInstanceUID,
        options: { signal: options.signal, onRetry: options.onRetry },
      });
      if (files.length === 0) {
        throw new Error(
          `Study ${study.studyInstanceUID} has no instances to open — the server returned an empty study.`,
        );
      }
      await importFiles(files);
      recordAudit(
        'study-opened',
        study.studyInstanceUID,
        `Opened study from DICOMweb search: ${files.length} instance(s) retrieved.`,
      );
    },
    [importFiles, recordAudit],
  );

  /** A3-14 — cancel the in-flight patient launch fetch (PatientView Cancel button). */
  const cancelPatientLoad = useCallback(() => {
    launchFetchAbortRef.current?.abort();
  }, []);

  /** A3-14 — retry a cancelled/failed patient launch fetch (PatientView Try again button). */
  const retryPatientLoad = useCallback(() => {
    launchFetchRef.current = null;
    setPatientLoadError(null);
    setPatientLoadAttempt((n) => n + 1);
  }, []);

  /**
   * Three-mode phase (M3): open DICOM files through the desktop
   * shell's native dialog. Only inside the Electron shell (mode
   * 'desktop' + window.viaraDesktop present); a no-op elsewhere.
   * The bridge returns paths, the main process reads the bytes, and
   * they enter the normal importFiles path (launch-scope
   * partitioning still applies). Folder import is NOT available
   * through the bridge — the main process exposes no recursive
   * directory read (see lib/desktopBridge.ts).
   */
  const handleDesktopOpenFiles = useCallback(async () => {
    const bridge = getDesktopBridge();
    if (!bridge) return;
    try {
      const paths = await bridge.openDicomFiles();
      if (paths.length === 0) return;
      const files = await desktopFilesToFiles(bridge, paths);
      await importFiles(files);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      setImportErrors((prev) => [...prev, `Desktop file open failed: ${message}`]);
      recordAudit('error', selectedStudyUID ?? '', `Desktop file open failed: ${message}`);
    }
  }, [importFiles, recordAudit, selectedStudyUID]);

  // Three-mode phase (M3): the desktop shell's File menu notifies the
  // renderer; subscribe only inside the shell.
  useEffect(() => {
    if (mode !== 'desktop') return;
    const bridge = getDesktopBridge();
    if (!bridge) return;
    const offFiles = bridge.onMenuOpenFiles(() => void handleDesktopOpenFiles());
    return () => offFiles();
  }, [mode, handleDesktopOpenFiles]);

  // Three-mode phase (M4): a patient launch loads its single study
  // over DICOMweb — the patient has no file import and no DICOMweb
  // settings, so without this the Patient Viewer could never show
  // images. Web launches keep the existing manual-import behaviour.
  // One attempt per launched study UID; a failure is a visible
  // patient-load error, never a silent empty viewer. The base URL
  // comes from the launch's gateway origin (runtime config) only —
  // A6-01: never from a stored setting, never from patient input.
  // The launch token is resolved by the DICOMweb client from
  // sessionStorage (launch token first when a launch is active, then
  // the settings token — B-14).
  const launchFetchRef = useRef<string | null>(null);
  useEffect(() => {
    if (mode !== 'patient' || !launch || !runtimeConfigReady) return;
    if (launch.studyInstanceUIDs.length !== 1) return;
    const studyUID = launch.studyInstanceUIDs[0]!;
    if (launchFetchRef.current === studyUID) return;
    launchFetchRef.current = studyUID;
    // A6-01: the patient auto-fetch in a launched session talks ONLY
    // to the gateway origin established by the launch (runtime
    // config) — a stored base URL from another context must never
    // receive the launch token.
    const baseUrl = resolveLaunchBaseUrl(runtimeConfig);
    if (!baseUrl) {
      setPatientLoadError(
        'No DICOMweb endpoint is configured for this launch. Ask the centre to check the viewer configuration — no study was loaded.',
      );
      return;
    }
    setPatientLoading(true);
    setPatientLoadError(null);
    // A3-14: the fetch is cancellable — PatientView's Cancel button
    // aborts this controller, and the catch below reports the cancel
    // as a clean stop (no partial study, workspace usable) instead
    // of a failure. A cancelled load can be retried from PatientView
    // (retryPatientLoad resets the once-per-study guard above).
    const controller = new AbortController();
    launchFetchAbortRef.current = controller;
    void fetchStudyFiles({ baseUrl, studyInstanceUID: studyUID, options: { signal: controller.signal } })
      // B-17: the patient fetch is the one trusted internal caller of
      // importFiles — the launched study arriving over DICOMweb, not
      // a local file import (local import stays refused in patient mode).
      .then((files) => importFiles(files, { internalPatientFetch: true }))
      .catch((err: unknown) => {
        if (controller.signal.aborted) {
          setPatientLoadError(
            'Loading cancelled — no study was loaded. Use “Try again” to load the study.',
          );
          return;
        }
        setPatientLoadError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        launchFetchAbortRef.current = null;
        setPatientLoading(false);
      });
    // patientLoadAttempt re-runs the effect after a retry; the
    // once-per-study guard (launchFetchRef) is reset by retryPatientLoad.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, launch, runtimeConfigReady, runtimeConfig, importFiles, patientLoadAttempt]);

  // ---- drag & drop (files + folders via webkitGetAsEntry) ---------------
  const collectFromDataTransfer = async (dt: DataTransfer): Promise<File[]> => {
    const items = [...dt.items].filter((i) => i.kind === 'file');
    const entries = items
      .map((i) => (i as DataTransferItem & { webkitGetAsEntry?: () => unknown }).webkitGetAsEntry?.())
      .filter(Boolean) as { isFile?: boolean; isDirectory?: boolean; file?: (cb: (f: File) => void) => void; createReader?: () => { readEntries: (cb: (es: unknown[]) => void) => void } }[];
    if (entries.length === 0) return [...dt.files];
    const out: File[] = [];
    const walk = async (entry: (typeof entries)[number]): Promise<void> => {
      if (entry.isFile && entry.file) {
        out.push(await new Promise<File>((resolve) => entry.file!(resolve)));
      } else if (entry.isDirectory && entry.createReader) {
        const reader = entry.createReader();
        const children = await new Promise<unknown[]>((resolve) =>
          reader.readEntries(resolve),
        );
        for (const child of children) {
          await walk(child as (typeof entries)[number]);
        }
      }
    };
    for (const entry of entries) {
      await walk(entry);
    }
    return out.length > 0 ? out : [...dt.files];
  };

  /**
   * Milestone E — which click-capture mode (if any) applies to a
   * viewport slot: brush only in a viewport showing the active
   * segment's series; landmark source/target only in viewports
   * showing the selected source/target series.
   */
  const captureModeForSlot = (
    assignment: SlotAssignment | null,
  ): ViewportCaptureMode => {
    if (!assignment) return null;
    if (brushMode) {
      const seg = segments.find((s) => s.id === activeSegmentId);
      if (seg && seg.seriesInstanceUID === assignment.seriesUID) return 'brush';
      return null;
    }
    if (
      regArming === 'awaiting-source' &&
      assignment.studyUID === regSelection.sourceStudyUID &&
      assignment.seriesUID === regSelection.sourceSeriesUID
    ) {
      return 'landmark-source';
    }
    if (
      regArming === 'awaiting-target' &&
      assignment.studyUID === regSelection.targetStudyUID &&
      assignment.seriesUID === regSelection.targetSeriesUID
    ) {
      return 'landmark-target';
    }
    return null;
  };

  /** Milestone E — visible segments' axial masks for a slot's current frame. */
  const overlaysForSlot = (
    assignment: SlotAssignment | null,
    frameIndex: number,
  ): SegmentOverlaySlice[] => {
    if (!assignment) return [];
    return segments
      .filter((s) => s.seriesInstanceUID === assignment.seriesUID && s.visible)
      .map((s) => {
        const perSlice = s.rows * s.columns;
        const frame = Math.min(Math.max(0, frameIndex), s.slices - 1);
        return {
          id: s.id,
          color: s.color,
          opacity: s.opacity,
          mask: s.mask.subarray(frame * perSlice, (frame + 1) * perSlice),
          rows: s.rows,
          cols: s.columns,
        };
      });
  };

  /** Milestone E — series picker options for the registration panel. */
  const seriesOptions: SeriesOption[] = studies.flatMap((s) =>
    s.series.map((ser) => ({
      studyUID: s.studyInstanceUID,
      seriesUID: ser.seriesInstanceUID,
      label: `${s.patientName ?? 'Unknown patient'} · ${ser.seriesDescription ?? ser.modality ?? 'Series'} · …${ser.seriesInstanceUID.slice(-12)}`,
    })),
  );
  const currentRegistration = activeRegistration(registrations, regSelection);
  const sourceFoR =
    regSelection.sourceStudyUID && regSelection.sourceSeriesUID
      ? foRForSeries(regSelection.sourceStudyUID, regSelection.sourceSeriesUID)
      : null;
  const targetFoR =
    regSelection.targetStudyUID && regSelection.targetSeriesUID
      ? foRForSeries(regSelection.targetStudyUID, regSelection.targetSeriesUID)
      : null;

  const activeViewportId = viewportIdForSlot(activeSlot);
  const rotateActive = (degrees: number) =>
    window.dispatchEvent(
      new CustomEvent(`viara:rotate:${activeViewportId}`, { detail: degrees }),
    );
  const flipHActive = () =>
    window.dispatchEvent(new CustomEvent(`viara:flipH:${activeViewportId}`));
  const flipVActive = () =>
    window.dispatchEvent(new CustomEvent(`viara:flipV:${activeViewportId}`));

  /**
   * A4-07 — "Reset view" (context menu): VOI back to the image's
   * DICOM window (or the 400/40 default), invert back to the
   * photometric default, and the camera reset via the Viewport's
   * `viara:resetView:<id>` event (zoom/pan/rotation/flips).
   */
  const handleResetActiveView = useCallback(() => {
    updateSlotState(activeSlot, {
      voi: {
        windowWidth: currentImage?.windowWidth ?? DEFAULT_VOI.windowWidth,
        windowCenter: currentImage?.windowCenter ?? DEFAULT_VOI.windowCenter,
      },
      invert: photometricInvertDefault(currentImage?.photometricInterpretation),
    });
    window.dispatchEvent(new CustomEvent(`viara:resetView:${activeViewportId}`));
  }, [activeSlot, activeViewportId, currentImage, updateSlotState]);

  /** A4-07 — one dispatch point for every context-menu action. */
  const handleContextMenuAction = useCallback(
    (action: ContextMenuAction) => {
      if (action === 'invert') {
        updateSlotState(activeSlot, { invert: !activeSlotState.invert });
      } else if (action === 'flipH') {
        flipHActive();
      } else if (action === 'flipV') {
        flipVActive();
      } else if (action === 'rotateCcw') {
        rotateActive(-90);
      } else if (action === 'rotateCw') {
        rotateActive(90);
      } else if (action === 'resetView') {
        handleResetActiveView();
      } else if (action === 'clearMeasurements') {
        handleClearMeasurements();
      } else if (action.startsWith('preset:')) {
        const preset = allPresets(preferences).find(
          (p) => p.name === action.slice('preset:'.length),
        );
        if (preset) {
          updateSlotState(activeSlot, {
            voi: { windowWidth: preset.windowWidth, windowCenter: preset.windowCenter },
          });
        }
      }
    },
    [
      activeSlot,
      activeSlotState.invert,
      flipHActive,
      flipVActive,
      rotateActive,
      handleClearMeasurements,
      handleResetActiveView,
      preferences,
      updateSlotState,
    ],
  );

  // ---- Milestone F2/F3 — comparison viewports ---------------------------
  // stackGrid is the normal viewport grid (extracted so ComparisonView
  // can render it as the current-study group). priorViewport is the
  // single read-only prior-study viewport: its own tool group, its own
  // frame state, linked scroll driven one-way from slot 0 (see
  // handleFrameChange), linked window applied as the single VOI call
  // site via applyLinkedWindow.
  // Three-mode phase (M1/M5): the local-import guard for the header
  // buttons — patient mode is read-only, so the buttons are disabled
  // with the guard's reason as their title (never silently hidden).
  const importGuard = guardAction(mode, 'localFileImport');

  // Three-mode phase (M4): the single patient viewport (slot 0).
  // View-only: no measurement callback that can create anything —
  // onAddMeasurement refuses through the guard and audits, the
  // active tool can never be a measurement tool here, and no
  // bookmark / series-drop handlers are attached.
  // A5-03: the viewport is wrapped in an error boundary so a render
  // failure shows an actionable fallback instead of blanking the
  // patient shell; the error is audited.
  const patientTool: PatientTool =
    activeTool === 'windowlevel' || activeTool === 'zoom' || activeTool === 'pan'
      ? activeTool
      : 'windowlevel';
  const patientViewport = (
    <ErrorBoundary
      label="Patient viewport"
      onError={(error) =>
        recordAudit('error', selectedStudyUID ?? '', `Render error in Patient viewport: ${error.message}`)
      }
      onCloseStudy={handleCloseStudy}
    >
    <Viewport
      viewportId={viewportIdForSlot(0)}
      toolGroupId={toolGroupIdForSlot(0)}
      slotLabel="Patient study"
      images={activeImages}
      voi={activeSlotState.voi}
      invert={activeSlotState.invert}
      activeTool={patientTool}
      cinePlaying={false}
      cineFps={activeSlotState.cineFps}
      frameIndex={activeFrameIndex}
      onFrameChange={handleFrameChange(0)}
      measurements={[]}
      readOnlyHint
      onAddMeasurement={() => {
        const g = guardAction('patient', 'measure');
        recordAudit(
          'error',
          selectedStudyUID ?? '',
          `Measurement refused in Patient Viewer: ${g.allowed ? 'not available' : g.reason}`,
        );
      }}
      onBookmarkKeyImage={undefined}
      isKeyImage={false}
      active
      onActivate={() => setActiveSlot(0)}
      ready={ready}
      onDropSeries={() => {
        recordAudit(
          'error',
          selectedStudyUID ?? '',
          'Series drop refused in Patient Viewer.',
        );
      }}
    />
    </ErrorBoundary>
  );

  // Three-mode phase (M4): the patient shell, rendered INSTEAD of the
  // web shell when mode === 'patient'. Key images come from App state
  // but are session-only here: the persistence load/save effects are
  // skipped in patient mode, so nothing is read from or written to
  // disk, and PatientView itself creates no bookmarks. reportText is
  // null — no report source exists yet, so the panel honestly says
  // the report is not available (never fabricated).
  const patientViewElement = (
    <PatientView
      launch={launch}
      studyUID={selectedStudyUID}
      studyLabel={
        activeStudy
          ? [activeStudy.modalities.join(', '), activeStudy.studyDate]
              .filter(Boolean)
              .join(' · ')
          : null
      }
      frameCount={activeImages.length}
      frameIndex={activeFrameIndex}
      onFrameChange={(index) => handleFrameChange(0)(index, activeImages[index] ?? null)}
      voi={activeSlotState.voi}
      onVoiChange={(voi) => updateSlotState(0, { voi })}
      activeTool={patientTool}
      onToolChange={(tool) => setActiveTool(tool)}
      keyImages={
        selectedStudyUID
          ? keyImages.filter((k) => k.studyInstanceUID === selectedStudyUID)
          : []
      }
      presets={allPresets(preferences)}
      onShowKeyImage={handleJumpToKeyImage}
      reportText={null}
      loading={patientLoading}
      loadError={patientLoadError}
      onCancelLoading={cancelPatientLoad}
      onRetryLoad={retryPatientLoad}
      launchErrorCode={launchError?.code ?? null}
      guardAction={guardAction}
      capabilities={MODE_CAPABILITIES[mode]}
      onRestrictedAttempt={(action, reason) =>
        recordAudit(
          'error',
          selectedStudyUID ?? '',
          `Restricted attempt refused in Patient Viewer (${action}): ${reason}`,
        )
      }
    >
      {patientViewport}
    </PatientView>
  );

  const stackGrid = (
    <div
      className="viewport-grid"
      style={{ gridTemplateColumns: `repeat(${layoutColumns(layout)}, 1fr)` }}
      onContextMenu={(e) => {
        // A4-07: right-click on a viewport opens the viewport context
        // menu (viewport actions that already exist as toolbar
        // actions). No images → no actions apply, so no menu.
        if (activeImages.length === 0) return;
        e.preventDefault();
        setContextMenu({ x: e.clientX, y: e.clientY });
      }}
    >
      {Array.from({ length: slotCount }, (_, slot) => {
        const assignment = slotAssignments[slot] ?? null;
        const images = seriesFor(assignment);
        const state = slotStates[slot] ?? defaultSlotState();
        const frameIdx = Math.min(
          Math.max(0, state.frameIndex),
          Math.max(0, images.length - 1),
        );
        const slotImage = images[frameIdx] ?? null;
        const slotMeasurements = slotImage
          ? measurements.filter((m) => m.imageId === slotImage.imageId)
          : [];
        // A5-03: each viewport is wrapped in an error boundary so a
        // render failure in one slot shows an actionable fallback
        // instead of blanking the whole workspace; the error is
        // audited with the slot label.
        return (
          <ErrorBoundary
            key={slot}
            label={`Viewport ${slot + 1}`}
            onError={(error) =>
              recordAudit('error', selectedStudyUID ?? '', `Render error in Viewport ${slot + 1}: ${error.message}`)
            }
            onCloseStudy={handleCloseStudy}
          >
          <Viewport
            viewportId={viewportIdForSlot(slot)}
            toolGroupId={toolGroupIdForSlot(slot)}
            slotLabel={`Viewport ${slot + 1}`}
            images={images}
            voi={state.voi}
            invert={state.invert}
            activeTool={activeTool}
            cinePlaying={state.cinePlaying}
            cineFps={state.cineFps}
            frameIndex={state.frameIndex}
            onFrameChange={handleFrameChange(slot)}
            measurements={slotMeasurements}
            onAddMeasurement={handleAddMeasurement}
            onBookmarkKeyImage={
              slotImage ? () => bookmarkKeyImage(slotImage, frameIdx) : undefined
            }
            isKeyImage={
              slotImage
                ? keyImages.some(
                    (k) =>
                      k.studyInstanceUID ===
                        (slotImage.studyInstanceUID ?? MISSING_STUDY_UID) &&
                      k.seriesInstanceUID ===
                        (slotImage.seriesInstanceUID ?? MISSING_SERIES_UID) &&
                      k.sopInstanceUID === (slotImage.sopInstanceUID ?? '') &&
                      k.frameNumber === frameIdx,
                  )
                : false
            }
            active={slot === activeSlot}
            onActivate={() => setActiveSlot(slot)}
            ready={ready}
            onDropSeries={(studyUID, seriesUID) =>
              handleDropSeries(slot, studyUID, seriesUID)
            }
            captureMode={captureModeForSlot(assignment)}
            onCaptureClick={(pixel, patient) =>
              void handleCaptureClick(slot, pixel, patient)
            }
            segmentOverlays={overlaysForSlot(assignment, frameIdx)}
          />
          </ErrorBoundary>
        );
      })}
    </div>
  );

  const priorImages = imagesForAssignment(priorAssignment);
  const priorFrameIdx = Math.min(
    Math.max(0, priorState.frameIndex),
    Math.max(0, priorImages.length - 1),
  );
  const priorImage = priorImages[priorFrameIdx] ?? null;
  const priorMeasurements = priorImage
    ? measurements.filter((m) => m.imageId === priorImage.imageId)
    : [];
  // A5-03: the prior viewport gets the same error boundary as the
  // stack viewports (a render failure shows a fallback, not a blank).
  const priorViewport = priorAssignment ? (
    <ErrorBoundary
      label="Prior viewport"
      onError={(error) =>
        recordAudit('error', priorAssignment.studyUID ?? '', `Render error in Prior viewport: ${error.message}`)
      }
      onCloseStudy={handleCloseStudy}
    >
    <Viewport
      viewportId="viara-viewport-compare-prior"
      toolGroupId="viara-tool-group-compare-prior"
      slotLabel="Prior study"
      images={priorImages}
      voi={linkWindow ? applyLinkedWindow(activeSlotState.voi) : priorState.voi}
      invert={priorState.invert}
      activeTool={activeTool}
      cinePlaying={priorState.cinePlaying}
      cineFps={priorState.cineFps}
      frameIndex={priorState.frameIndex}
      onFrameChange={(index) =>
        setPriorState((prev) => ({ ...prev, frameIndex: index }))
      }
      measurements={priorMeasurements}
      onAddMeasurement={handleAddMeasurement}
      onBookmarkKeyImage={
        priorImage ? () => bookmarkKeyImage(priorImage, priorFrameIdx) : undefined
      }
      isKeyImage={
        priorImage
          ? keyImages.some(
              (k) =>
                k.studyInstanceUID ===
                  (priorImage.studyInstanceUID ?? MISSING_STUDY_UID) &&
                k.seriesInstanceUID ===
                  (priorImage.seriesInstanceUID ?? MISSING_SERIES_UID) &&
                k.sopInstanceUID === (priorImage.sopInstanceUID ?? '') &&
                k.frameNumber === priorFrameIdx,
            )
          : false
      }
      active={false}
      onActivate={() => undefined}
      ready={ready}
      onDropSeries={handlePriorDropSeries}
      captureMode={null}
      segmentOverlays={overlaysForSlot(priorAssignment, priorFrameIdx)}
    />
    </ErrorBoundary>
  ) : null;

  return (
    <div className="app" data-mode={mode}>
      <header className="topbar">
        <Icon name="cube" size={22} className="logo-mark" />
        <h1>
          VIARA Imaging Workstation<span className="ar">عارض الصور — VIARA</span>
        </h1>
        <span className="badge">MVP — NOT FOR DIAGNOSTIC USE</span>
        {/* Three-mode phase (M1): the explicit mode label. */}
        <span className="mode-label">{MODE_LABELS[mode]}</span>
        <span className="spacer" />
        {/* A4-10 / V4-01: the hint used to read "Viewer ready ·
            N file(s) imported" — 178 px, which truncated to "Viewer
            ready · 5 fil…" at 1280 px (113 px available) and to "5
            file(s) import…" in desktop mode at 1400 px (174 px
            available). "Viewer ready · N files" needs ~125 px and
            fits both; the mode pill also hides below 1366 px (CSS),
            freeing the hint further at the smallest width. The text
            still starts with "Viewer ready" — the mount gate and the
            headless harnesses wait for exactly that string. */}
        <span className="hint">
          {ready ? 'Viewer ready' : initError ? `Init failed: ${initError}` : 'Initialising…'}
          {importedCount > 0 ? ` · ${importedCount} file(s)` : ''}
        </span>
        <button
          onClick={() => fileInputRef.current?.click()}
          disabled={importing || !importGuard.allowed}
          title={importGuard.allowed ? 'Import DICOM files' : importGuard.reason}
        >
          <Icon name="upload" />
          <span>{importing ? 'Importing…' : 'Import files'}</span>
        </button>
        <button
          onClick={() => folderInputRef.current?.click()}
          disabled={importing || !importGuard.allowed}
          title={importGuard.allowed ? 'Import a folder of DICOM files' : importGuard.reason}
        >
          <Icon name="folderUpload" />
          <span>Import folder</span>
        </button>
        {/* A5-04 — live import progress + Cancel: a long import shows
            which file is being parsed and can be stopped cleanly
            (already-imported files are kept, earlier studies untouched). */}
        {importing && importProgress && (
          <span className="hint" data-testid="import-progress">
            Importing file {importProgress.done + 1} of {importProgress.total} —{' '}
            <span className="ltr">{importProgress.currentFile}</span>
          </span>
        )}
        {importing && (
          <button onClick={cancelImport} data-testid="cancel-import" title="Stop importing: files already imported are kept">
            <Icon name="close" />
            <span>Cancel import</span>
          </button>
        )}
        {/* Three-mode phase (M3): native file dialog, desktop shell only. */}
        {mode === 'desktop' && getDesktopBridge() !== null && (
          <button
            onClick={() => void handleDesktopOpenFiles()}
            disabled={importing}
            title="Open DICOM files with the native file dialog"
          >
            <Icon name="monitor" />
            <span>Open files (Desktop)</span>
          </button>
        )}
        <button onClick={handleCloseStudy} disabled={!selectedStudyUID} title="Close the active study: clears its images, measurements and cache entries">
          <Icon name="close" />
          <span>Close study</span>
        </button>
        <button onClick={handleCloseAllStudies} disabled={studies.length === 0} title="Close all open studies: clears every study, its measurements and all cache entries">
          <Icon name="closeAll" />
          <span>Close all</span>
        </button>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            void importFiles([...(e.target.files ?? [])]);
            e.target.value = '';
          }}
        />
        <input
          ref={folderInputRef}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            void importFiles([...(e.target.files ?? [])]);
            e.target.value = '';
          }}
        />
      </header>

      {mode === 'patient' ? (
        patientViewElement
      ) : (
      <div
        className={`main${dragging ? ' dragging' : ''}`}
        onDragEnter={(e) => {
          e.preventDefault();
          dragDepth.current += 1;
          setDragging(true);
        }}
        onDragOver={(e) => e.preventDefault()}
        onDragLeave={(e) => {
          e.preventDefault();
          dragDepth.current = Math.max(0, dragDepth.current - 1);
          if (dragDepth.current === 0) setDragging(false);
        }}
        onDrop={async (e) => {
          e.preventDefault();
          dragDepth.current = 0;
          setDragging(false);
          const files = await collectFromDataTransfer(e.dataTransfer);
          await importFiles(files);
        }}
      >
        <aside className="sidebar">
          {/* Launch status (B5) — small, inside App; DicomWebSettings untouched. */}
          {/* Three-mode phase (M2): entry states — launch errors render
              as EntryState (plain-language title + guidance per code);
              loading while a launched study imports; empty when
              nothing is loaded and nothing was launched. */}
          {launchError && (
            <EntryState
              status="error"
              launchErrorCode={launchError.code}
              launchErrorMessage={launchError.error}
            />
          )}
          {launch && importing && !launchError && (
            <EntryState status="loading" studyInstanceUID={launch.studyInstanceUID} />
          )}
          {studies.length === 0 && !launch && !launchError && !importing && (
            <EntryState status="empty" />
          )}
          {launch && !launchError && (
            <div className="launch-status">
              <strong>Launched from VIARA</strong>
              <div className="ltr">Study: {launch.studyInstanceUID}</div>
              <div>Study-scoped token stored for this session only. Only this study can be opened.</div>
              {/* B-01: the session limit is visible, never silent. */}
              {launch.expiresAtSeconds ? (
                <div>
                  Session token expires at{' '}
                  {new Date(launch.expiresAtSeconds * 1000).toLocaleTimeString()}
                  {renewalUnavailable
                    ? ' — automatic renewal is not available for this endpoint; return to VIARA to relaunch.'
                    : ' — renewed automatically every 8 minutes while this tab stays open.'}
                </div>
              ) : (
                <div>Session expiry is not known here — the gateway decides.</div>
              )}
              {renewalStatus && <div>{renewalStatus}</div>}
              {renewalFailure && (
                <div className="import-errors" role="alert">
                  <strong>Session renewal failed.</strong> {renewalFailure}
                </div>
              )}
            </div>
          )}
          {launchedStudyNotLoaded && (
            <div className="import-errors" role="alert">
              <strong>Launched study not loaded.</strong>
              {' '}Study <span className="ltr">{launch!.studyInstanceUID}</span> is
              not among the imported files — import its DICOM files to open it.
              No other study is shown.
            </div>
          )}
          {/* Milestone F2 — current-vs-prior comparison picker. The
              patient-identity check (same Patient ID) runs in
              handleStartComparison / handlePriorDropSeries; a refusal
              is shown below and no comparison viewport is opened. */}
          <div className="comparison-picker mp-group">
            <div className="mp-group-title">Compare studies</div>
            <label className="comparison-row">
              Current
              <select
                aria-label="Current study for comparison"
                value={currentStudyUID ?? selectedStudyUID ?? ''}
                onChange={(e) => setCurrentStudyUID(e.target.value || null)}
              >
                {visibleStudies.map((s) => (
                  <option key={s.studyInstanceUID} value={s.studyInstanceUID}>
                    {s.patientName ?? s.patientID ?? s.studyInstanceUID} · {s.studyDate ?? '—'}
                  </option>
                ))}
              </select>
            </label>
            <label className="comparison-row">
              Prior
              <select
                aria-label="Prior study for comparison"
                value={
                  priorStudyUID ??
                  visibleStudies.find(
                    (s) => s.studyInstanceUID !== (currentStudyUID ?? selectedStudyUID),
                  )?.studyInstanceUID ??
                  ''
                }
                onChange={(e) => setPriorStudyUID(e.target.value || null)}
              >
                {/* A4-08: an explicit empty option. Without it, a
                    single study showed as the selected Prior (the
                    browser falls back to the only option) and the
                    default state was a self-comparison with Compare
                    disabled and no reason shown. */}
                <option value="">— pick a prior study —</option>
                {visibleStudies.map((s) => (
                  <option key={s.studyInstanceUID} value={s.studyInstanceUID}>
                    {s.patientName ?? s.patientID ?? s.studyInstanceUID} · {s.studyDate ?? '—'}
                  </option>
                ))}
              </select>
            </label>
            {compareMode ? (
              <button onClick={handleExitComparison}>
                <Icon name="arrowLeft" />
                <span>Exit comparison</span>
              </button>
            ) : (
              <button
                onClick={handleStartComparison}
                disabled={visibleStudies.length < 2}
                title={
                  visibleStudies.length < 2
                    ? 'Select two different studies of the same patient — import a second study to compare'
                    : 'Compare the current and prior studies'
                }
              >
                <Icon name="compare" />
                <span>Compare</span>
              </button>
            )}
            {visibleStudies.length < 2 && !compareMode && (
              <p className="empty-note">
                Import a second study of the same patient to compare.
              </p>
            )}
            {compareMode && syncEligibilityResult ? (
              <div className="comparison-sync-controls">
                <label>
                  <input
                    type="checkbox"
                    checked={linkScroll}
                    disabled={!syncEligibilityResult.scroll}
                    onChange={(e) => setLinkScroll(e.target.checked)}
                  />
                  {' '}Link scroll
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={linkWindow}
                    onChange={(e) => setLinkWindow(e.target.checked)}
                  />
                  {' '}Link window
                </label>
                {!syncEligibilityResult.scroll && syncEligibilityResult.reason ? (
                  <p className="empty-note">{syncEligibilityResult.reason}</p>
                ) : null}
              </div>
            ) : null}
            {compareRefusal ? (
              <div className="import-errors" role="alert">
                {compareRefusal}
              </div>
            ) : null}
          </div>
          <StudyBrowser
            studies={visibleStudies}
            selectedStudyUID={selectedStudyUID}
            selectedSeriesUID={selectedSeriesUID}
            onSelectSeries={selectSeries}
            onSelectStudy={selectStudy}
            studyIndex={studyIndex}
            onPrevStudy={() => goToStudy(-1)}
            onNextStudy={() => goToStudy(1)}
          />
          {/* AUD-09 — multiframe limitation, stated in the UI instead
              of left silent — but ONLY when a multiframe file is
              actually imported (Wave 2 fix: the note used to be
              unconditional static text shown even with no multiframe
              file anywhere). A multiframe DICOM file (e.g. an
              ultrasound cine, NumberOfFrames > 1) imports as ONE
              image — its first frame only. Frames 2..N are unreachable
              in this build; there is no frame selector for them. The
              file is not refused (its first frame is real, viewable
              data), but the limitation is shown here, next to the
              import controls, so nobody reads a multiframe study
              believing they saw the whole series. ParsedDicom carries
              numberOfFrames (lib/dicom.ts) and parseWarnings names
              the frame count at import; expanding multiframe files
              into per-frame images is a feature, not a bug fix. */}
          {studies.some((s) =>
            s.series.some((ser) =>
              ser.images.some((img) => (img.numberOfFrames ?? 1) > 1),
            ),
          ) && (
            <p className="panel-note" data-testid="multiframe-note">
              Multiframe note: a multiframe DICOM file shows its first frame only — later frames are not
              supported yet. Import single-frame or multi-slice series for full navigation.
            </p>
          )}
          {importNotice && (
            <p className="panel-note" data-testid="import-notice">
              {importNotice}
            </p>
          )}
          {/* V3-01 — errors and warnings are separate, labelled
              blocks. The old single list headed "Some files could not
              be imported" mixed real failures (refused files,
              conflicts, out-of-scope skips) with warnings about files
              that DID import (e.g. a series mixing modalities), so a
              warning read as a failed import. */}
          {importErrors.length > 0 && (
            <div className="import-errors">
              {/* PERF-010: generic header, no count — the list mixes
                  per-file errors ("a.dcm: …") and per-study-group
                  skips ("Skipped 2 out-of-scope studies…"), so
                  "{n} file(s)" miscounted the group entries. */}
              <strong>Some files could not be imported:</strong>
              <ul>
                {importErrors.slice(0, 10).map((err) => (
                  <li key={err}>{err}</li>
                ))}
                {importErrors.length > 10 && <li>…and {importErrors.length - 10} more</li>}
              </ul>
            </div>
          )}
          {importWarnings.length > 0 && (
            <div className="import-warnings">
              <strong>Import warnings:</strong>
              <ul>
                {importWarnings.slice(0, 10).map((warn) => (
                  <li key={warn}>{warn}</li>
                ))}
                {importWarnings.length > 10 && <li>…and {importWarnings.length - 10} more</li>}
              </ul>
            </div>
          )}
          {/* Milestone F4 — LRU image-cache status (512 MB budget). */}
          <div className="cache-status" title="LRU image cache — Milestone F4 (512 MB budget). The heap figure is the total JS heap (Chromium only); it runs above the tracked budget — see A5-11.">
            {cacheStatus || 'Cache 0.0 MB / 512 MB · 0 images (tracked this session)'}
          </div>
        </aside>

        <main className="center">
          <Toolbar
            activeTool={activeTool}
            onToolChange={setActiveTool}
            voi={activeSlotState.voi}
            onVoiChange={(voi) => updateSlotState(activeSlot, { voi })}
            invert={activeSlotState.invert}
            onInvertChange={(invert) => updateSlotState(activeSlot, { invert })}
            cinePlaying={activeSlotState.cinePlaying}
            onCineToggle={() =>
              updateSlotState(activeSlot, { cinePlaying: !activeSlotState.cinePlaying })
            }
            cineFps={activeSlotState.cineFps}
            onCineFpsChange={(cineFps) => updateSlotState(activeSlot, { cineFps })}
            onClearMeasurements={handleClearMeasurements}
            hasImages={activeImages.length > 0}
            layout={layout}
            onLayoutChange={handleLayoutChange}
            viewMode={viewMode}
            onViewModeChange={handleViewModeChange}
            mprAvailable={activeImages.length >= 2}
            onRotate={rotateActive}
            onFlipH={flipHActive}
            onFlipV={flipVActive}
            protocolId={protocolId ?? (activeStudy ? resolveProtocol(activeStudy).id : DEFAULT_PROTOCOL_ID)}
            protocols={listProtocols()}
            onProtocolChange={handleProtocolChange}
            isOverride={isProtocolOverride}
            labelsVisible={preferences.labelsVisible}
            onLabelsToggle={() =>
              updatePreferences({ ...preferences, labelsVisible: !preferences.labelsVisible })
            }
            presets={allPresets(preferences)}
          />
          {scopeRefusal && (
            <div className="import-errors mpr-refusal" role="alert">
              <strong>Study outside the launch scope:</strong>{' '}
              <span className="ltr">{scopeRefusal}</span>
              {' '}is not part of this VIARA launch and was not opened.
              <button
                className="mp-mini"
                onClick={dismissScopeRefusal}
                title="Dismiss this refusal"
              >
                Dismiss
              </button>
            </div>
          )}
          {mprRefusal && (
            <div className="import-errors mpr-refusal" role="alert">
              <strong>MPR refused ({mprRefusal.code}):</strong>{' '}
              <span className="ltr">{mprRefusal.message}</span>
              {' '}No volume was built — the stack view is unchanged.
              <button
                className="mp-mini"
                onClick={() => setMprRefusal(null)}
                title="Dismiss this MPR refusal"
              >
                Dismiss
              </button>
            </div>
          )}
          {compareMode && currentCompareStudy && priorCompareStudy ? (
            <ComparisonView
              currentStudy={currentCompareStudy}
              priorStudy={priorCompareStudy}
              onRefuse={(code) => setCompareRefusal(code)}
              sync={syncEligibilityResult}
              currentViewports={stackGrid}
              priorViewports={priorViewport}
            />
          ) : viewMode === 'mpr' && activeImages.length >= 2 ? (
            <ErrorBoundary
              label="MPR view"
              onError={(error) =>
                recordAudit('error', selectedStudyUID ?? '', `Render error in MPR view: ${error.message}`)
              }
              onCloseStudy={handleCloseStudy}
            >
            <MprView
              key={selectedSeriesUID ?? 'mpr'}
              images={activeImages}
              seriesLabel={
                activeImages[0]?.seriesDescription ??
                activeImages[0]?.modality ??
                'Series'
              }
              studyUID={selectedStudyUID ?? MISSING_STUDY_UID}
              seriesUID={selectedSeriesUID ?? MISSING_SERIES_UID}
              initialVoi={activeSlotState.voi}
              ready={ready}
              onRefused={handleMprRefused}
              onExit={() => setViewMode('stack')}
            />
            </ErrorBoundary>
          ) : (
            stackGrid
          )}
        </main>

        <aside className="inspector">
          {auditError && (
            <div className="import-errors" role="alert">
              <strong>Audit log error:</strong> {auditError}
            </div>
          )}
          <MetadataPanel image={currentImage} />
          <MeasurementPanel
            studyUID={selectedStudyUID}
            studyLabel={
              selectedStudyUID
                ? (() => {
                    const study = studies.find(
                      (s) => s.studyInstanceUID === selectedStudyUID,
                    );
                    return [
                      study?.patientName ?? 'Unknown patient',
                      study?.patientID,
                      study?.studyDate,
                    ]
                      .filter(Boolean)
                      .join(' · ');
                  })()
                : ''
            }
            measurements={
              selectedStudyUID
                ? measurements.filter((m) => m.studyInstanceUID === selectedStudyUID)
                : []
            }
            keyImages={
              selectedStudyUID
                ? keyImages.filter((k) => k.studyInstanceUID === selectedStudyUID)
                : []
            }
            currentImage={currentImage}
            currentFrameIndex={activeFrameIndex}
            isCurrentFrameKeyImage={
              currentImage
                ? keyImages.some(
                    (k) =>
                      k.studyInstanceUID ===
                        (currentImage.studyInstanceUID ?? MISSING_STUDY_UID) &&
                      k.seriesInstanceUID ===
                        (currentImage.seriesInstanceUID ?? MISSING_SERIES_UID) &&
                      k.sopInstanceUID === (currentImage.sopInstanceUID ?? '') &&
                      k.frameNumber === activeFrameIndex,
                  )
                : false
            }
            canUndo={measureHistory.past.length > 0}
            canRedo={measureHistory.future.length > 0}
            onUndo={handleUndoMeasurements}
            onRedo={handleRedoMeasurements}
            onJumpToMeasurement={handleJumpToMeasurement}
            onJumpToKeyImage={handleJumpToKeyImage}
            onEditMeasurement={handleEditMeasurement}
            onDeleteMeasurement={handleDeleteMeasurement}
            onDeleteAllMeasurements={handleDeleteAllMeasurements}
            onBookmarkCurrentFrame={handleBookmarkCurrentFrame}
            onDeleteKeyImage={handleDeleteKeyImage}
            onExport={handleExport}
            onImport={(file) => void handleImportFile(file)}
            persistenceError={persistenceError}
            onClearStudy={handleClearStudyData}
            persistenceBackend={persistenceBackend}
            persistenceStatus={persistenceStatus}
          />
          <SegmentationPanel
            studyUID={selectedStudyUID}
            studyLabel={
              selectedStudyUID
                ? (() => {
                    const study = studies.find(
                      (s) => s.studyInstanceUID === selectedStudyUID,
                    );
                    return [
                      study?.patientName ?? 'Unknown patient',
                      study?.patientID,
                      study?.studyDate,
                    ]
                      .filter(Boolean)
                      .join(' · ');
                  })()
                : ''
            }
            segments={
              selectedStudyUID
                ? segments.filter((s) => s.studyInstanceUID === selectedStudyUID)
                : []
            }
            activeSegmentId={activeSegmentId}
            canSegment={activeImages.length >= 2}
            segmentError={segmentError}
            segmentBusy={segmentBusy}
            brushArmed={brushMode !== null}
            brushMode={brushMode ?? 'add'}
            brushRadiusMm={brushRadiusMm}
            canUndoSegments={segmentHistory.past.length > 0}
            onThresholdSegment={(lower, upper) => void handleThresholdSegment(lower, upper)}
            onRegionGrow={(lower, upper) => void handleRegionGrow(lower, upper)}
            onNewEmptySegment={() => void handleNewEmptySegment()}
            onSelectSegment={setActiveSegmentId}
            onRenameSegment={handleRenameSegment}
            onToggleSegmentVisible={handleToggleSegmentVisible}
            onDeleteSegment={handleDeleteSegment}
            onSegmentOpacity={handleSegmentOpacity}
            onBrushArm={(mode) => {
              setBrushMode(mode);
              if (mode) {
                setRegArming('idle');
                regPendingSourceRef.current = null;
              }
            }}
            onBrushRadiusChange={setBrushRadiusMm}
            onUndoSegments={handleUndoSegments}
          />
          <RegistrationPanel
            seriesOptions={seriesOptions}
            sourceStudyUID={regSelection.sourceStudyUID}
            sourceSeriesUID={regSelection.sourceSeriesUID}
            targetStudyUID={regSelection.targetStudyUID}
            targetSeriesUID={regSelection.targetSeriesUID}
            onSelectSource={handleSelectSource}
            onSelectTarget={handleSelectTarget}
            registration={currentRegistration}
            arming={regArming}
            onAddPair={handleAddPair}
            onCancelPair={handleCancelPair}
            onDeletePair={handleDeletePair}
            onCompute={handleComputeTransform}
            onClearRegistration={handleClearRegistration}
            sourceFoR={sourceFoR}
            targetFoR={targetFoR}
            fusionBlend={regBlend}
            onFusionBlend={setRegBlend}
            showFusion={regShowFusion}
            onToggleFusion={(show) => void handleToggleFusion(show)}
            fusionFixedVolume={fusionVolumes?.fixed ?? null}
            fusionMovingVolume={fusionVolumes?.moving ?? null}
            fusionSliceIndex={fusionVolumes?.sliceIndex ?? 0}
            fusionBusy={fusionBusy}
          />
          {/* Milestone F5 — PNG export of the current viewport (see
              ExportPanel: derivation metadata + NON-DIAGNOSTIC label;
              empty viewport is refused, never a blank PNG). */}
          <ExportPanel
            metadata={buildExportMetadata({
              studyUID: currentImage?.studyInstanceUID,
              seriesUID: currentImage?.seriesInstanceUID,
              sopUID: currentImage?.sopInstanceUID,
              windowWidth: activeSlotState.voi.windowWidth,
              windowCenter: activeSlotState.voi.windowCenter,
              exportedAt: new Date(),
            })}
            label={exportLabel()}
            onDownload={() => void handleExportPng()}
            disabled={!canExport(activeImages.length > 0)}
            reason="No image loaded in this viewport."
          />
          {exportError ? (
            <div className="import-errors" role="alert">
              PNG export failed: {exportError}
            </div>
          ) : null}
          {/* A4-14 — the audit log is a top-level inspector section
              here (its own heading, reachable without scrolling past
              the DICOMweb settings). It used to render as the foot of
              the DicomWebSettings panel. */}
          <AuditLog />
          {/* A4-15 — minimal preferences (custom presets, toolbar
              labels, shortcuts reference). */}
          <PreferencesPanel
            preferences={preferences}
            onPreferencesChange={updatePreferences}
            open={prefsOpen}
            onToggleOpen={() => setPrefsOpen((v) => !v)}
          />
          <DicomWebSettings launchActive={launch !== null} onOpenStudy={handleOpenDicomWebStudy} />
        </aside>
      </div>
      )}
      {/* A4-07 — viewport context menu (stack view only; the patient
          shell never renders the stack grid). */}
      {contextMenu && (
        <ViewportContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          invertActive={activeSlotState.invert}
          onAction={handleContextMenuAction}
          onClose={() => setContextMenu(null)}
        />
      )}
    </div>
  );
}
