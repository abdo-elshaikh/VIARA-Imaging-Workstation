/**
 * AppShell.tsx — the workstation render shell (P3 v0.2.0 decomposition,
 * Move 2, T12).
 *
 * Moved byte-identically out of App.tsx (the region from the
 * comparison-viewports comment to the end of the component): the three
 * viewport JSX consts (patientViewElement, stackGrid, priorViewport)
 * and the whole `return (...)` render tree (WorkstationHeader, main
 * workspace, StatusBar, context menu). App keeps ALL state ownership
 * and clinical workflow orchestration; this component owns only
 * rendering, receiving everything it needs as explicit props — no
 * logic was changed in the move, and the callback identities App
 * passes are the same references, so no effect or memo behaviour
 * changes. The props are all required: tsc rejects an AppShell call
 * that forgets one.
 *
 * Characterization: the full headless harness sweep (370 checks) +
 * mount gate on the pre-move dist; re-run after any change here.
 * App.tsx line count: 4,282 before this move, ~3,700 after.
 */
import type { Dispatch, SetStateAction } from 'react';
import Viewport, {
  type ActiveTool,
  type StoredMeasurement,
  type SegmentOverlaySlice,
  type ViewportCaptureMode,
} from './Viewport';
import { type MprRefusal } from './MprView';
import { type LayoutId, type ViewMode } from './Toolbar';
import StudySidebar from './StudySidebar';
import CenterWorkspace from './CenterWorkspace';
import StackGrid from './StackGrid';
import { type RegistrationArming, type SeriesOption } from './RegistrationPanel';
import { type OpenStudyOptions } from './DicomWebSettings';
import { type ContextMenuAction } from './ViewportContextMenu';
import ViewportContextMenu from './ViewportContextMenu';
import ErrorBoundary from './ErrorBoundary';
import WorkstationHeader from './WorkstationHeader';
import InspectorSidebar from './InspectorSidebar';
import PanelResizer from './PanelResizer';
import StatusBar from './StatusBar';
import PatientShell from './PatientShell';
import { guardAction, MODE_CAPABILITIES } from '../lib/modes';
import type { ViewerMode } from '../lib/modes';
import type { AuditEventType } from '../lib/audit';
import {
  MISSING_SERIES_UID,
  MISSING_STUDY_UID,
  type ParsedDicom,
  type Study,
} from '../lib/dicom';
import { formatStudyLabel } from '../lib/appPersistence';
import { getDesktopBridge } from '../lib/desktopBridge';
import { directionForLanguage } from '../lib/i18n';
import { layoutColumns } from '../lib/slots';
import {
  defaultSlotState,
  type SlotAssignment,
  type SlotState,
} from '../lib/slots';
import { toolGroupIdForSlot, viewportIdForSlot } from '../lib/cornerstone';
import { applyLinkedWindow, type SyncEligibility } from '../lib/sync';
import type { ViewerPreferences, WorkspacePreferences } from '../lib/preferences';
import { allPresets } from '../lib/preferences';
import {
  DEFAULT_PROTOCOL_ID,
  listProtocols,
  resolveProtocol,
} from '../lib/hanging';
import type { LaunchErrorCode, LaunchRequest } from '../lib/launch';
import type { DicomWebStudy } from '../lib/dicomweb';
import type { FusionVolumes } from '../types/fusion';
import type { FusionMode } from '../lib/fusion';
import type { PixelCoord, Vec3 } from '../lib/geometry';
import type { UndoStack } from '../lib/history';
import {
  type KeyImage,
  type RegistrationRecord,
  type SegmentRecord,
} from '../lib/persistence';

export interface AppShellProps {
  // ---- derived values ----
  activeFrameIndex: number;
  activeImages: ParsedDicom[];
  activeSlotState: SlotState;
  activeStudy: Study | null;
  currentCompareStudy: Study | null;
  currentImage: ParsedDicom | null;
  currentRegistration: RegistrationRecord | null;
  effectiveGrid: { rows: number; cols: number };
  effectiveLayout: LayoutId;
  isProtocolOverride: boolean;
  launchedStudyNotLoaded: boolean;
  priorCompareStudy: Study | null;
  selectedSeriesUID: string | null;
  selectedStudyUID: string | null;
  seriesOptions: SeriesOption[];
  slotCount: number;
  sourceFoR: string | null;
  studyIndex: number;
  syncEligibilityResult: SyncEligibility | null;
  targetFoR: string | null;
  visibleStudies: Study[];
  // ---- state values ----
  activeSegmentId: string | null;
  activeSlot: number;
  activeTool: ActiveTool;
  auditError: string | null;
  brushMode: 'add' | 'erase' | null;
  brushRadiusMm: number;
  cacheStatus: string;
  compareMode: boolean;
  compareRefusal: string | null;
  componentSummary: string | null;
  contextMenu: { x: number; y: number } | null;
  currentStudyUID: string | null;
  customGrid: { rows: number; cols: number };
  dragging: boolean;
  exportError: string | null;
  fitMethod: '3-point-basis' | 'kabsch-svd';
  fullscreenSlot: number | null;
  fusionBusy: boolean;
  fusionMode: FusionMode;
  fusionVolumes: FusionVolumes | null;
  importErrors: string[];
  importNotice: string | null;
  importProgress: { done: number; total: number; currentFile: string } | null;
  importWarnings: string[];
  importedCount: number;
  importing: boolean;
  initError: string | null;
  inspectorCollapsed: boolean;
  inspectorWidth: number;
  keyImages: KeyImage[];
  launch: LaunchRequest | null;
  launchError: { code: LaunchErrorCode; error: string } | null;
  layout: LayoutId;
  linkScroll: boolean;
  linkWindow: boolean;
  measureHistory: UndoStack<StoredMeasurement[]>;
  measurements: StoredMeasurement[];
  mode: ViewerMode;
  embeddedRis?: boolean;
  onInsertMeasurementToReport?: (m: StoredMeasurement) => void;
  mprRefusal: MprRefusal | null;
  patientLoadError: string | null;
  patientLoading: boolean;
  persistenceBackend: string;
  persistenceError: string | null;
  persistenceStatus: string | null;
  preferences: ViewerPreferences;
  prefsOpen: boolean;
  priorAssignment: SlotAssignment | null;
  priorState: SlotState;
  priorStudyUID: string | null;
  protocolId: string | null;
  ready: boolean;
  regArming: RegistrationArming;
  regBlend: number;
  regSelection: {
    sourceStudyUID: string | null;
    sourceSeriesUID: string | null;
    targetStudyUID: string | null;
    targetSeriesUID: string | null;
  };
  regShowFusion: boolean;
  renewalFailure: string | null;
  renewalStatus: string | null;
  renewalUnavailable: boolean;
  scopeRefusal: string | null;
  segmentBusy: boolean;
  segmentError: string | null;
  segmentHistory: UndoStack<SegmentRecord[]>;
  segments: SegmentRecord[];
  sidebarWidth: number;
  slotAssignments: (SlotAssignment | null)[];
  slotStates: SlotState[];
  studies: Study[];
  studiesCollapsed: boolean;
  viewMode: ViewMode;
  // ---- setters ----
  setActiveSegmentId: Dispatch<SetStateAction<string | null>>;
  setActiveSlot: Dispatch<SetStateAction<number>>;
  setActiveTool: Dispatch<SetStateAction<ActiveTool>>;
  setBrushMode: Dispatch<SetStateAction<'add' | 'erase' | null>>;
  setBrushRadiusMm: Dispatch<SetStateAction<number>>;
  setCompareRefusal: Dispatch<SetStateAction<string | null>>;
  setContextMenu: Dispatch<SetStateAction<{ x: number; y: number } | null>>;
  setCurrentStudyUID: Dispatch<SetStateAction<string | null>>;
  setCustomGrid: Dispatch<SetStateAction<{ rows: number; cols: number }>>;
  setDragging: Dispatch<SetStateAction<boolean>>;
  setFitMethod: Dispatch<SetStateAction<'3-point-basis' | 'kabsch-svd'>>;
  setFullscreenSlot: Dispatch<SetStateAction<number | null>>;
  setFusionMode: Dispatch<SetStateAction<FusionMode>>;
  setInspectorCollapsed: Dispatch<SetStateAction<boolean>>;
  setInspectorWidth: Dispatch<SetStateAction<number>>;
  setLinkScroll: Dispatch<SetStateAction<boolean>>;
  setLinkWindow: Dispatch<SetStateAction<boolean>>;
  setMprRefusal: Dispatch<SetStateAction<MprRefusal | null>>;
  setPrefsOpen: Dispatch<SetStateAction<boolean>>;
  setPriorState: Dispatch<SetStateAction<SlotState>>;
  setPriorStudyUID: Dispatch<SetStateAction<string | null>>;
  setRegArming: Dispatch<SetStateAction<RegistrationArming>>;
  setRegBlend: Dispatch<SetStateAction<number>>;
  setSidebarWidth: Dispatch<SetStateAction<number>>;
  setStudiesCollapsed: Dispatch<SetStateAction<boolean>>;
  setViewMode: Dispatch<SetStateAction<ViewMode>>;
  // ---- refs (structural: readable + writable `current`) ----
  dragDepth: { current: number };
  fileInputRef: { current: HTMLInputElement | null };
  folderInputRef: { current: HTMLInputElement | null };
  regPendingSourceRef: { current: Vec3 | null };
  // ---- callbacks ----
  assignSeriesToSlot: (slot: number, studyUID: string, seriesUID: string) => void;
  bookmarkKeyImage: (image: ParsedDicom, frameNumber: number) => void;
  cancelImport: () => void;
  cancelPatientLoad: () => void;
  captureModeForSlot: (assignment: SlotAssignment | null) => ViewportCaptureMode;
  clampPanelWidth: (v: number) => number;
  collectFromDataTransfer: (dt: DataTransfer) => Promise<File[]>;
  dismissScopeRefusal: () => void;
  flipHActive: () => void;
  flipVActive: () => void;
  goToStudy: (delta: number) => void;
  handleAddMeasurement: (m: StoredMeasurement) => void;
  handleAddPair: () => void;
  handleBookmarkCurrentFrame: () => void;
  handleCancelPair: () => void;
  handleCaptureClick: (slot: number, pixel: PixelCoord, patient: Vec3 | null) => Promise<void>;
  handleClearMeasurements: () => void;
  handleClearRegistration: () => void;
  handleClearStudyData: () => void;
  handleCloseAllStudies: () => void;
  handleCloseStudy: () => void;
  handleComputeTransform: () => void;
  handleContextMenuAction: (action: ContextMenuAction) => void;
  handleDeleteAllMeasurements: () => void;
  handleDeleteKeyImage: (id: string) => void;
  handleDeleteMeasurement: (id: string) => void;
  handleDeletePair: (index: number) => void;
  handleDeleteSegment: (id: string) => void;
  handleDesktopOpenFiles: () => Promise<void>;
  handleDropSeries: (slot: number, studyUID: string, seriesUID: string) => void;
  handleEditMeasurement: (id: string, patch: { text?: string; label?: string }) => void;
  handleExitComparison: () => void;
  handleExport: () => void;
  handleExportDicomSeg: () => Promise<void>;
  handleExportPng: () => Promise<void>;
  handleExportStl: () => Promise<void>;
  handleFrameChange: (slot: number) => (index: number, image: ParsedDicom | null) => void;
  handleImportFile: (file: File) => Promise<void>;
  handleJumpToKeyImage: (k: KeyImage) => void;
  handleJumpToMeasurement: (m: StoredMeasurement) => void;
  handleKeepLargestComponent: () => Promise<void>;
  handleLayoutChange: (next: LayoutId, nextCustomGrid?: { rows: number; cols: number }) => void;
  handleMprRefused: (refusal: MprRefusal) => void;
  handleNewEmptySegment: () => Promise<void>;
  handleOpenDicomWebStudy: (
    study: DicomWebStudy,
    baseUrl: string,
    token: string | undefined,
    options: OpenStudyOptions,
  ) => Promise<void>;
  handlePriorDropSeries: (studyUID: string, seriesUID: string) => void;
  handleProtocolChange: (id: string) => void;
  handleRedoMeasurements: () => void;
  handleRegionGrow: (lower: number, upper: number) => Promise<void>;
  handleRenameSegment: (id: string, name: string) => void;
  handleSegmentOpacity: (id: string, opacity: number) => void;
  handleSelectSource: (studyUID: string, seriesUID: string) => void;
  handleSelectTarget: (studyUID: string, seriesUID: string) => void;
  handleStartComparison: () => void;
  handleThresholdSegment: (lower: number, upper: number) => Promise<void>;
  handleToggleFusion: (show: boolean) => Promise<void>;
  handleToggleSegmentVisible: (id: string) => void;
  handleUndoMeasurements: () => void;
  handleUndoSegments: () => void;
  handleViewModeChange: (mode: ViewMode) => void;
  imagesForAssignment: (assignment: SlotAssignment | null) => ParsedDicom[];
  importFiles: (files: File[], opts?: { internalPatientFetch?: boolean }) => Promise<void>;
  overlaysForSlot: (assignment: SlotAssignment | null, frameIndex: number) => SegmentOverlaySlice[];
  recordAudit: (type: AuditEventType, studyInstanceUID: string, detail: string) => void;
  retryPatientLoad: () => void;
  rotateActive: (degrees: number) => void;
  selectSeries: (studyUID: string, seriesUID: string) => void;
  selectStudy: (studyUID: string) => void;
  seriesFor: (assignment: SlotAssignment | null) => ParsedDicom[];
  updatePreferences: (next: ViewerPreferences) => void;
  updateSlotState: (slot: number, patch: Partial<SlotState>) => void;
  updateWorkspace: (patch: Partial<WorkspacePreferences>) => void;
}

export default function AppShell(props: AppShellProps) {
  const {
    activeFrameIndex,
    activeImages,
    activeSegmentId,
    activeSlot,
    activeSlotState,
    activeStudy,
    activeTool,
    assignSeriesToSlot,
    auditError,
    bookmarkKeyImage,
    brushMode,
    brushRadiusMm,
    cacheStatus,
    cancelImport,
    cancelPatientLoad,
    captureModeForSlot,
    clampPanelWidth,
    collectFromDataTransfer,
    compareMode,
    compareRefusal,
    componentSummary,
    contextMenu,
    currentCompareStudy,
    currentImage,
    currentRegistration,
    currentStudyUID,
    customGrid,
    dismissScopeRefusal,
    dragDepth,
    dragging,
    effectiveGrid,
    effectiveLayout,
    exportError,
    fileInputRef,
    fitMethod,
    flipHActive,
    flipVActive,
    folderInputRef,
    fullscreenSlot,
    fusionBusy,
    fusionMode,
    fusionVolumes,
    goToStudy,
    handleAddMeasurement,
    handleAddPair,
    handleBookmarkCurrentFrame,
    handleCancelPair,
    handleCaptureClick,
    handleClearMeasurements,
    handleClearRegistration,
    handleClearStudyData,
    handleCloseAllStudies,
    handleCloseStudy,
    handleComputeTransform,
    handleContextMenuAction,
    handleDeleteAllMeasurements,
    handleDeleteKeyImage,
    handleDeleteMeasurement,
    handleDeletePair,
    handleDeleteSegment,
    handleDesktopOpenFiles,
    handleDropSeries,
    handleEditMeasurement,
    handleExitComparison,
    handleExport,
    handleExportDicomSeg,
    handleExportPng,
    handleExportStl,
    handleFrameChange,
    handleImportFile,
    handleJumpToKeyImage,
    handleJumpToMeasurement,
    handleKeepLargestComponent,
    handleLayoutChange,
    handleMprRefused,
    handleNewEmptySegment,
    handleOpenDicomWebStudy,
    handlePriorDropSeries,
    handleProtocolChange,
    handleRedoMeasurements,
    handleRegionGrow,
    handleRenameSegment,
    handleSegmentOpacity,
    handleSelectSource,
    handleSelectTarget,
    handleStartComparison,
    handleThresholdSegment,
    handleToggleFusion,
    handleToggleSegmentVisible,
    handleUndoMeasurements,
    handleUndoSegments,
    handleViewModeChange,
    imagesForAssignment,
    importErrors,
    importFiles,
    importNotice,
    importProgress,
    importWarnings,
    importedCount,
    importing,
    initError,
    inspectorCollapsed,
    inspectorWidth,
    isProtocolOverride,
    keyImages,
    launch,
    launchError,
    launchedStudyNotLoaded,
    layout,
    linkScroll,
    linkWindow,
    measureHistory,
    measurements,
    mode,
    embeddedRis = false,
    onInsertMeasurementToReport,
    mprRefusal,
    overlaysForSlot,
    patientLoadError,
    patientLoading,
    persistenceBackend,
    persistenceError,
    persistenceStatus,
    preferences,
    prefsOpen,
    priorAssignment,
    priorCompareStudy,
    priorState,
    priorStudyUID,
    protocolId,
    ready,
    recordAudit,
    regArming,
    regBlend,
    regPendingSourceRef,
    regSelection,
    regShowFusion,
    renewalFailure,
    renewalStatus,
    renewalUnavailable,
    retryPatientLoad,
    rotateActive,
    scopeRefusal,
    segmentBusy,
    segmentError,
    segmentHistory,
    segments,
    selectSeries,
    selectStudy,
    selectedSeriesUID,
    selectedStudyUID,
    seriesFor,
    seriesOptions,
    setActiveSegmentId,
    setActiveSlot,
    setActiveTool,
    setBrushMode,
    setBrushRadiusMm,
    setCompareRefusal,
    setContextMenu,
    setCurrentStudyUID,
    setCustomGrid,
    setDragging,
    setFitMethod,
    setFullscreenSlot,
    setFusionMode,
    setInspectorCollapsed,
    setInspectorWidth,
    setLinkScroll,
    setLinkWindow,
    setMprRefusal,
    setPrefsOpen,
    setPriorState,
    setPriorStudyUID,
    setRegArming,
    setRegBlend,
    setSidebarWidth,
    setStudiesCollapsed,
    setViewMode,
    sidebarWidth,
    slotAssignments,
    slotCount,
    slotStates,
    sourceFoR,
    studies,
    studiesCollapsed,
    studyIndex,
    syncEligibilityResult,
    targetFoR,
    updatePreferences,
    updateSlotState,
    updateWorkspace,
    viewMode,
    visibleStudies,
  } = props;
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
  // Three-mode phase (M4): the patient shell — see
  // components/PatientShell.tsx for the read-only wiring guarantees.
  // Key images come from App state but are session-only here: the
  // persistence load/save effects are skipped in patient mode, so
  // nothing is read from or written to disk, and PatientView itself
  // creates no bookmarks. reportText is null — no report source
  // exists yet, so the panel honestly says the report is not
  // available (never fabricated).
  const patientViewElement = (
    <PatientShell
      viewportId={viewportIdForSlot(0)}
      toolGroupId={toolGroupIdForSlot(0)}
      activeImages={activeImages}
      voi={activeSlotState.voi}
      invert={activeSlotState.invert}
      cineFps={activeSlotState.cineFps}
      frameIndex={activeFrameIndex}
      onFrameChange={handleFrameChange(0)}
      onVoiChange={(voi) => updateSlotState(0, { voi })}
      // P2 v0.2.0 (P3 wiring): thread the UI language through.
      language={preferences.language}
      activeTool={activeTool}
      onToolChange={(tool) => setActiveTool(tool)}
      ready={ready}
      mouseBindings={preferences.mouseBindings}
      onPatientViewportError={(error) =>
        recordAudit('error', selectedStudyUID ?? '', `Render error in Patient viewport: ${error.message}`)
      }
      onCloseStudy={handleCloseStudy}
      onRefusedMeasure={() => {
        const g = guardAction('patient', 'measure');
        recordAudit(
          'error',
          selectedStudyUID ?? '',
          `Measurement refused in Patient Viewer: ${g.allowed ? 'not available' : g.reason}`,
        );
      }}
      onRefusedDrop={() => {
        recordAudit(
          'error',
          selectedStudyUID ?? '',
          'Series drop refused in Patient Viewer.',
        );
      }}
      onActivateSlot0={() => setActiveSlot(0)}
      launch={launch}
      studyUID={selectedStudyUID}
      studyLabel={
        activeStudy
          ? [activeStudy.modalities.join(', '), activeStudy.studyDate]
              .filter(Boolean)
              .join(' · ')
          : null
      }
      keyImages={
        selectedStudyUID
          ? keyImages.filter((k) => k.studyInstanceUID === selectedStudyUID)
          : []
      }
      presets={allPresets(preferences)}
      onShowKeyImage={handleJumpToKeyImage}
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
      seriesOptions={
        activeStudy
          ? activeStudy.series.map((s, idx) => ({
              uid: s.seriesInstanceUID,
              label: s.seriesDescription ?? `Series ${idx + 1}`,
              frames: s.images.length,
            }))
          : []
      }
      activeSeriesUID={activeImages[0]?.seriesInstanceUID ?? null}
      onSeriesChange={(seriesUID) => {
        // Phase 4 (§13) — switch series WITHIN the launched study only.
        // The list is built from the launched study, and this handler
        // re-checks membership before assigning; a foreign series is
        // refused + audited, never loaded. Study-level scope is also
        // enforced inside assignSeriesToSlot (launch scope refusal).
        if (!selectedStudyUID || !activeStudy) return;
        if (!activeStudy.series.some((s) => s.seriesInstanceUID === seriesUID)) {
          recordAudit(
            'error',
            selectedStudyUID,
            `Series change refused in Patient Viewer: series ${seriesUID} is not part of the launched study.`,
          );
          return;
        }
        assignSeriesToSlot(0, selectedStudyUID, seriesUID);
      }}
      studyInfo={
        activeStudy
          ? {
              modality: activeStudy.modalities.join(', ') || '—',
              studyDate: activeStudy.studyDate ?? null,
              seriesCount: activeStudy.series.length,
              totalImages: activeStudy.series.reduce((n, s) => n + s.images.length, 0),
            }
          : null
      }
    />
  );

  const stackGrid = (
    <StackGrid
      slotCount={slotCount}
      columns={layoutColumns(effectiveLayout, effectiveGrid)}
      fullscreenSlot={fullscreenSlot}
      hasImages={activeImages.length > 0}
      slotAssignments={slotAssignments}
      slotStates={slotStates}
      activeSlot={activeSlot}
      activeTool={activeTool}
      ready={ready}
      overlays={preferences.overlays}
      mouseBindings={preferences.mouseBindings}
      measurements={measurements}
      keyImages={keyImages}
      seriesFor={seriesFor}
      defaultSlotState={defaultSlotState}
      viewportIdForSlot={viewportIdForSlot}
      toolGroupIdForSlot={toolGroupIdForSlot}
      handleFrameChange={handleFrameChange}
      handleAddMeasurement={handleAddMeasurement}
      bookmarkKeyImage={bookmarkKeyImage}
      handleDropSeries={handleDropSeries}
      captureModeForSlot={captureModeForSlot}
      handleCaptureClick={handleCaptureClick}
      overlaysForSlot={overlaysForSlot}
      onActivateSlot={setActiveSlot}
      onToggleFullscreen={(slot) =>
        setFullscreenSlot((prev) => (prev === slot ? null : slot))
      }
      onViewportError={(slot, error) =>
        recordAudit('error', selectedStudyUID ?? '', `Render error in Viewport ${slot + 1}: ${error.message}`)
      }
      onCloseStudy={handleCloseStudy}
      onContextMenu={(e) => setContextMenu({ x: e.clientX, y: e.clientY })}
      // P2 v0.2.0 (P3 wiring): report drag-driven VOI changes back
      // to App state so the Toolbar WW/WL inputs (and the PNG-export
      // audit) follow W/L drags, and thread the UI language through.
      onVoiChange={(slot, voi) => updateSlotState(slot, { voi })}
      // Wave 2 design pass — per-viewport cine transport (Design 1):
      // toggles this slot's cine state in App (the real cine engine).
      onCineToggle={(slot) =>
        updateSlotState(slot, {
          cinePlaying: !(slotStates[slot] ?? defaultSlotState()).cinePlaying,
        })
      }
      language={preferences.language}
    />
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
      mouseBindings={preferences.mouseBindings}
    />
    </ErrorBoundary>
  ) : null;

  return (
    <div
      className={`app${embeddedRis ? ' app-embedded-ris' : ''}`}
      data-mode={mode}
      data-embedded-ris={embeddedRis ? 'true' : 'false'}
      data-theme={preferences.theme}
      dir={directionForLanguage(preferences.language)}
    >
      {mode !== 'patient' && !embeddedRis && (
      <WorkstationHeader
        mode={mode}
        ready={ready}
        initError={initError}
        importedCount={importedCount}
        importing={importing}
        importAllowed={importGuard.allowed}
        importDisabledReason={importGuard.allowed ? undefined : importGuard.reason}
        importProgress={importProgress}
        selectedStudyUID={selectedStudyUID}
        hasStudies={studies.length > 0}
        // Wave 2 design pass — Figma header "Viewer ready / 1 study".
        studyCount={visibleStudies.length}
        desktopBridgeAvailable={mode === 'desktop' && getDesktopBridge() !== null}
        activePatientContext={selectedStudyUID ? formatStudyLabel(studies, selectedStudyUID) : null}
        studiesCollapsed={studiesCollapsed}
        inspectorCollapsed={inspectorCollapsed}
        onToggleStudiesCollapsed={() => {
          const next = !studiesCollapsed;
          setStudiesCollapsed(next);
          updateWorkspace({ studiesCollapsed: next });
        }}
        onToggleInspectorCollapsed={() => {
          const next = !inspectorCollapsed;
          setInspectorCollapsed(next);
          updateWorkspace({ inspectorCollapsed: next });
        }}
        onImportFiles={() => fileInputRef.current?.click()}
        onImportFolder={() => folderInputRef.current?.click()}
        onCancelImport={cancelImport}
        onDesktopOpenFiles={() => void handleDesktopOpenFiles()}
        onCloseStudy={handleCloseStudy}
        onCloseAll={handleCloseAllStudies}
        fileInputRef={fileInputRef}
        folderInputRef={folderInputRef}
        onFilesSelected={(files) => void importFiles(files)}
        language={preferences.language}
      />
      )}
      {embeddedRis && mode !== 'patient' && (
        <div
          className="embedded-panel-controls"
          style={{
            position: 'fixed',
            top: 7,
            insetInlineEnd: inspectorCollapsed ? 10 : 292,
            zIndex: 35,
            display: 'flex',
            gap: 6,
            pointerEvents: 'auto',
          }}
        >
          <button
            type="button"
            className="chrome-toggle"
            data-testid="embedded-toggle-studies"
            onClick={() => {
              const next = !studiesCollapsed;
              setStudiesCollapsed(next);
              updateWorkspace({ studiesCollapsed: next });
            }}
            aria-expanded={!studiesCollapsed}
            title={studiesCollapsed ? 'Show series panel' : 'Hide series panel'}
          >
            {studiesCollapsed ? 'Series +' : 'Series −'}
          </button>
          <button
            type="button"
            className="chrome-toggle"
            data-testid="embedded-toggle-inspector"
            onClick={() => {
              const next = !inspectorCollapsed;
              setInspectorCollapsed(next);
              updateWorkspace({ inspectorCollapsed: next });
            }}
            aria-expanded={!inspectorCollapsed}
            title={inspectorCollapsed ? 'Show Measure & Metadata inspector' : 'Hide Measure & Metadata inspector'}
          >
            {inspectorCollapsed ? 'Inspector +' : 'Inspector −'}
          </button>
          <button
            type="button"
            className="chrome-toggle"
            data-testid="embedded-toggle-focus"
            onClick={() => {
              const bothCollapsed = studiesCollapsed && inspectorCollapsed;
              const next = !bothCollapsed;
              setStudiesCollapsed(next);
              setInspectorCollapsed(next);
              updateWorkspace({ studiesCollapsed: next, inspectorCollapsed: next });
            }}
            title="Toggle focused reading mode"
          >
            {studiesCollapsed && inspectorCollapsed ? 'Exit Focus' : 'Focus'}
          </button>
        </div>
      )}

      {mode === 'patient' ? (
        patientViewElement
      ) : (
      <>
      <div
        className={`main${dragging ? ' dragging' : ''}${studiesCollapsed ? ' studies-collapsed' : ''}${inspectorCollapsed ? ' inspector-collapsed' : ''}`}
        style={{
          gridTemplateColumns: [
            !studiesCollapsed ? `${sidebarWidth}px` : null,
            !studiesCollapsed ? '4px' : null,
            'minmax(0, 1fr)',
            !inspectorCollapsed ? '4px' : null,
            !inspectorCollapsed ? `${inspectorWidth}px` : null,
          ]
            .filter(Boolean)
            .join(' '),
        }}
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
        {!studiesCollapsed && (
          <StudySidebar
            launch={launch}
            launchError={launchError}
            importing={importing}
            studies={studies}
            visibleStudies={visibleStudies}
            selectedStudyUID={selectedStudyUID}
            selectedSeriesUID={selectedSeriesUID}
            studyIndex={studyIndex}
            launchedStudyNotLoaded={launchedStudyNotLoaded}
            renewalUnavailable={renewalUnavailable}
            renewalStatus={renewalStatus}
            renewalFailure={renewalFailure}
            importNotice={importNotice}
            importErrors={importErrors}
            importWarnings={importWarnings}
            cacheStatus={cacheStatus}
            currentStudyUID={currentStudyUID}
            priorStudyUID={priorStudyUID}
            compareMode={compareMode}
            linkScroll={linkScroll}
            linkWindow={linkWindow}
            syncEligibilityResult={syncEligibilityResult}
            compareRefusal={compareRefusal}
            onSelectSeries={selectSeries}
            onSelectStudy={selectStudy}
            onPrevStudy={() => goToStudy(-1)}
            onNextStudy={() => goToStudy(1)}
            onChangeCurrent={setCurrentStudyUID}
            onChangePrior={setPriorStudyUID}
            onChangeLinkScroll={setLinkScroll}
            onChangeLinkWindow={setLinkWindow}
            onStartComparison={handleStartComparison}
            onExitComparison={handleExitComparison}
            // Wave 2 design pass — visible export action (Design 1
            // "Study Actions"): the real PNG export, disabled with
            // the reason when no image is loaded.
            onExportPng={() => void handleExportPng()}
            canExportPng={activeImages.length > 0}
            // P2 v0.2.0 (P3 wiring): thread the UI language through.
            language={preferences.language}
          />
        )}
        {/* Phase 4 (§10): drag handle between the Series Browser and
            the workspace. In RTL the browser sits on the right, so the
            drag sign flips (the separator moves, the panel follows). */}
        {!studiesCollapsed && (
          <PanelResizer
            ariaLabel="Resize Series Browser"
            width={sidebarWidth}
            min={180}
            max={420}
            onResize={(dx) =>
              setSidebarWidth((w) =>
                clampPanelWidth(w + (directionForLanguage(preferences.language) === 'rtl' ? -dx : dx)),
              )
            }
            onResizeByKey={(dx) =>
              setSidebarWidth((w) =>
                clampPanelWidth(w + (directionForLanguage(preferences.language) === 'rtl' ? -dx : dx)),
              )
            }
          />
        )}

        <CenterWorkspace
          toolbarProps={{
            activeTool,
            onToolChange: setActiveTool,
            voi: activeSlotState.voi,
            onVoiChange: (voi) => updateSlotState(activeSlot, { voi }),
            invert: activeSlotState.invert,
            onInvertChange: (invert) => updateSlotState(activeSlot, { invert }),
            cinePlaying: activeSlotState.cinePlaying,
            onCineToggle: () =>
              updateSlotState(activeSlot, { cinePlaying: !activeSlotState.cinePlaying }),
            cineFps: activeSlotState.cineFps,
            onCineFpsChange: (cineFps) => updateSlotState(activeSlot, { cineFps }),
            onClearMeasurements: handleClearMeasurements,
            hasImages: activeImages.length > 0,
            layout,
            onLayoutChange: (nextLayout) => handleLayoutChange(nextLayout),
            customGrid,
            onCustomGridChange: (grid) => {
              setCustomGrid(grid);
              handleLayoutChange('custom', grid);
            },
            fullscreen: fullscreenSlot !== null,
            onToggleFullscreen: () =>
              setFullscreenSlot((prev) => (prev !== null ? null : activeSlot)),
            viewMode,
            onViewModeChange: handleViewModeChange,
            mprAvailable: activeImages.length >= 2,
            onRotate: rotateActive,
            onFlipH: flipHActive,
            onFlipV: flipVActive,
            protocolId:
              protocolId ??
              (activeStudy
                ? resolveProtocol(activeStudy, preferences.customProtocols).id
                : DEFAULT_PROTOCOL_ID),
            protocols: listProtocols(preferences.customProtocols),
            onProtocolChange: handleProtocolChange,
            isOverride: isProtocolOverride,
            labelsVisible: preferences.labelsVisible,
            onLabelsToggle: () =>
              updatePreferences({ ...preferences, labelsVisible: !preferences.labelsVisible }),
            presets: allPresets(preferences),
            hiddenTools: preferences.hiddenTools,
            language: preferences.language,
          }}
          stackGrid={stackGrid}
          priorViewport={priorViewport}
          scopeRefusal={scopeRefusal}
          // P2 v0.2.0 (P3 wiring): thread the UI language through.
          language={preferences.language}
          onDismissScopeRefusal={dismissScopeRefusal}
          mprRefusal={mprRefusal}
          onDismissMprRefusal={() => setMprRefusal(null)}
          compareMode={compareMode}
          currentCompareStudy={currentCompareStudy}
          priorCompareStudy={priorCompareStudy}
          syncEligibilityResult={syncEligibilityResult}
          onCompareRefuse={(code) => setCompareRefusal(code)}
          viewMode={viewMode}
          activeImages={activeImages}
          activeSlotVoi={activeSlotState.voi}
          selectedSeriesUID={selectedSeriesUID}
          selectedStudyUID={selectedStudyUID}
          ready={ready}
          onMprRefused={handleMprRefused}
          onExitMpr={() => setViewMode('stack')}
          onMprError={(error) =>
            recordAudit('error', selectedStudyUID ?? '', `Render error in MPR view: ${error.message}`)
          }
          onCloseStudy={handleCloseStudy}
        />

        {/* Phase 4 (§10): drag handle between the workspace and the
            Clinical Inspector (on the left in RTL, so the sign flips
            the other way from the browser handle). */}
        {!inspectorCollapsed && (
          <PanelResizer
            ariaLabel="Resize Clinical Inspector"
            width={inspectorWidth}
            min={180}
            max={420}
            onResize={(dx) =>
              setInspectorWidth((w) =>
                clampPanelWidth(w + (directionForLanguage(preferences.language) === 'rtl' ? dx : -dx)),
              )
            }
            onResizeByKey={(dx) =>
              setInspectorWidth((w) =>
                clampPanelWidth(w + (directionForLanguage(preferences.language) === 'rtl' ? dx : -dx)),
              )
            }
          />
        )}

        <InspectorSidebar
          collapsed={inspectorCollapsed}
          auditError={auditError}
          currentImage={currentImage}
          activeImagesCount={activeImages.length}
          activeFrameIndex={activeFrameIndex}
          activeSlotVoi={activeSlotState.voi}
          studies={studies}
          selectedStudyUID={selectedStudyUID}
          measurements={measurements}
          keyImages={keyImages}
          canUndoMeasurements={measureHistory.past.length > 0}
          canRedoMeasurements={measureHistory.future.length > 0}
          onUndoMeasurements={handleUndoMeasurements}
          onRedoMeasurements={handleRedoMeasurements}
          onJumpToMeasurement={handleJumpToMeasurement}
          onJumpToKeyImage={handleJumpToKeyImage}
          onEditMeasurement={handleEditMeasurement}
          onDeleteMeasurement={handleDeleteMeasurement}
          onDeleteAllMeasurements={handleDeleteAllMeasurements}
          onInsertMeasurementToReport={onInsertMeasurementToReport}
          onBookmarkCurrentFrame={handleBookmarkCurrentFrame}
          onDeleteKeyImage={handleDeleteKeyImage}
          onExportPersistence={handleExport}
          onImportPersistence={(file) => void handleImportFile(file)}
          persistenceError={persistenceError}
          onClearStudyData={handleClearStudyData}
          persistenceBackend={persistenceBackend}
          persistenceStatus={persistenceStatus}
          segments={segments}
          activeSegmentId={activeSegmentId}
          segmentError={segmentError}
          segmentBusy={segmentBusy}
          brushArmed={brushMode !== null}
          brushMode={brushMode ?? 'add'}
          brushRadiusMm={brushRadiusMm}
          canUndoSegments={segmentHistory.past.length > 0}
          componentSummary={componentSummary}
          onThresholdSegment={(lower, upper) => void handleThresholdSegment(lower, upper)}
          onRegionGrow={(lower, upper) => void handleRegionGrow(lower, upper)}
          onNewEmptySegment={() => void handleNewEmptySegment()}
          onSelectSegment={setActiveSegmentId}
          onRenameSegment={handleRenameSegment}
          onToggleSegmentVisible={handleToggleSegmentVisible}
          onDeleteSegment={handleDeleteSegment}
          onSegmentOpacity={handleSegmentOpacity}
          onBrushArm={(nextMode) => {
            setBrushMode(nextMode);
            if (nextMode) {
              setRegArming('idle');
              regPendingSourceRef.current = null;
            }
          }}
          onBrushRadiusChange={setBrushRadiusMm}
          onUndoSegments={handleUndoSegments}
          onKeepLargestComponent={() => void handleKeepLargestComponent()}
          onExportStl={() => void handleExportStl()}
          onExportDicomSeg={() => void handleExportDicomSeg()}
          seriesOptions={seriesOptions}
          sourceStudyUID={regSelection.sourceStudyUID}
          sourceSeriesUID={regSelection.sourceSeriesUID}
          targetStudyUID={regSelection.targetStudyUID}
          targetSeriesUID={regSelection.targetSeriesUID}
          onSelectSource={handleSelectSource}
          onSelectTarget={handleSelectTarget}
          currentRegistration={currentRegistration}
          regArming={regArming}
          onAddPair={handleAddPair}
          onCancelPair={handleCancelPair}
          onDeletePair={handleDeletePair}
          onComputeTransform={handleComputeTransform}
          onClearRegistration={handleClearRegistration}
          sourceFoR={sourceFoR}
          targetFoR={targetFoR}
          regBlend={regBlend}
          onFusionBlend={setRegBlend}
          regShowFusion={regShowFusion}
          onToggleFusion={(show) => void handleToggleFusion(show)}
          fusionVolumes={fusionVolumes}
          fusionBusy={fusionBusy}
          fitMethod={fitMethod}
          onFitMethodChange={setFitMethod}
          fusionMode={fusionMode}
          onFusionModeChange={setFusionMode}
          onExportPng={() => void handleExportPng()}
          exportError={exportError}
          preferences={preferences}
          onPreferencesChange={(next) => {
            // Phase 4 (§12) — the left-click binding is the primary
            // tool: changing it arms that tool immediately, not only
            // on the next launch.
            if (next.mouseBindings.left !== preferences.mouseBindings.left) {
              setActiveTool(next.mouseBindings.left);
            }
            updatePreferences(next);
          }}
          prefsOpen={prefsOpen}
          onTogglePrefsOpen={() => setPrefsOpen((v) => !v)}
          launchActive={launch !== null}
          onOpenDicomWebStudy={handleOpenDicomWebStudy}
        />
      </div>
      <StatusBar
        activeImage={currentImage}
        cacheStatus={cacheStatus}
        activeTool={activeTool}
        viewMode={viewMode}
        studyCount={visibleStudies.length}
        // Wave 2 design pass — Figma "● Ready" status item.
        ready={ready}
        language={preferences.language}
      />
      </>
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
          // P2 v0.2.0 (P3 wiring): thread the UI language through.
          language={preferences.language}
        />
      )}
    </div>
  );
}
