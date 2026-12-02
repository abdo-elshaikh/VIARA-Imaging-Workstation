/**
 * PatientShell.tsx — Phase 4 (§10, shell component-boundary redesign).
 *
 * The patient shell, extracted verbatim from App.tsx: the single
 * read-only patient Viewport (slot 0, wrapped in an ErrorBoundary)
 * inside the PatientView shell. App owns all state and callbacks;
 * this component is pure JSX orchestration (no hooks, no clinical
 * logic). The read-only guarantees live here as wiring, exactly as
 * App had them: no measurement callback that can create anything
 * (onAddMeasurement refuses through the guard), the active tool can
 * never be a measurement tool, no bookmark / series-drop handlers
 * are attached, and key images arrive session-only. Every prop is
 * required so a missed wire-up fails at compile time, not at runtime.
 */

import type { ParsedDicom } from '../lib/dicom';
import type { LaunchErrorCode, LaunchRequest } from '../lib/launch';
import type { ModeCapabilities } from '../lib/modes';
import type { ModeGuardFn, PatientRestrictedAction } from '../lib/patientScope';
import type { KeyImage } from '../lib/persistence';
import type { MouseBindings } from '../lib/shortcuts';
import type { UiLanguage } from '../lib/i18n';
import type { WindowPreset } from '../lib/windowing';
import ErrorBoundary from './ErrorBoundary';
import PatientView, { type PatientSeriesOption, type PatientStudyInfo, type PatientTool } from './PatientView';
import Viewport, { type ActiveTool, type Voi } from './Viewport';

export interface PatientShellProps {
  viewportId: string;
  toolGroupId: string;
  activeImages: ParsedDicom[];
  voi: Voi;
  invert: boolean;
  cineFps: number;
  frameIndex: number;
  onFrameChange: (index: number, image: ParsedDicom | null) => void;
  onVoiChange: (voi: Voi) => void;
  /** P2 (v0.2.0) — UI language for the patient viewport chrome;
      optional, defaults to English (P3 wires preferences.language). */
  language?: UiLanguage;
  activeTool: ActiveTool;
  onToolChange: (tool: PatientTool) => void;
  ready: boolean;
  onPatientViewportError: (error: Error) => void;
  onCloseStudy: () => void;
  /** Phase 4 (§12) — mouse button / wheel assignments from preferences. */
  mouseBindings: MouseBindings;
  onRefusedMeasure: () => void;
  onRefusedDrop: () => void;
  onActivateSlot0: () => void;
  launch: LaunchRequest | null;
  studyUID: string | null;
  studyLabel: string | null;
  keyImages: KeyImage[];
  presets: WindowPreset[];
  onShowKeyImage: (keyImage: KeyImage) => void;
  loading: boolean;
  loadError: string | null;
  onCancelLoading: () => void;
  onRetryLoad: () => void;
  launchErrorCode: LaunchErrorCode | null;
  guardAction: ModeGuardFn;
  capabilities: ModeCapabilities;
  onRestrictedAttempt: (action: PatientRestrictedAction, reason: string) => void;
  /** Phase 4 (§13) — series of the launched study + study info (App-built). */
  seriesOptions: PatientSeriesOption[];
  activeSeriesUID: string | null;
  onSeriesChange: (seriesUID: string) => void;
  studyInfo: PatientStudyInfo | null;
}

export default function PatientShell(props: PatientShellProps) {
  const {
    viewportId,
    toolGroupId,
    activeImages,
    voi,
    invert,
    cineFps,
    frameIndex,
    onFrameChange,
    onVoiChange,
    language,
    activeTool,
    onToolChange,
    ready,
    mouseBindings,
    onPatientViewportError,
    onCloseStudy,
    onRefusedMeasure,
    onRefusedDrop,
    onActivateSlot0,
    launch,
    studyUID,
    studyLabel,
    keyImages,
    presets,
    onShowKeyImage,
    loading,
    loadError,
    onCancelLoading,
    onRetryLoad,
    launchErrorCode,
    guardAction,
    capabilities,
    onRestrictedAttempt,
    seriesOptions,
    activeSeriesUID,
    onSeriesChange,
    studyInfo,
  } = props;

  // The active tool can never be a measurement tool in patient mode.
  const patientTool: PatientTool =
    activeTool === 'windowlevel' || activeTool === 'zoom' || activeTool === 'pan'
      ? activeTool
      : 'windowlevel';

  // A5-03: the viewport is wrapped in an error boundary so a render
  // failure shows an actionable fallback instead of blanking the
  // patient shell; the error is audited by the parent.
  const patientViewport = (
    <ErrorBoundary
      label="Patient viewport"
      onError={onPatientViewportError}
      onCloseStudy={onCloseStudy}
    >
    <Viewport
      viewportId={viewportId}
      toolGroupId={toolGroupId}
      slotLabel="Patient study"
      images={activeImages}
      voi={voi}
      invert={invert}
      activeTool={patientTool}
      cinePlaying={false}
      cineFps={cineFps}
      frameIndex={frameIndex}
      onFrameChange={onFrameChange}
      onVoiChange={onVoiChange}
      language={language}
      measurements={[]}
      readOnlyHint
      onAddMeasurement={onRefusedMeasure}
      onBookmarkKeyImage={undefined}
      isKeyImage={false}
      active
      onActivate={onActivateSlot0}
      ready={ready}
      onDropSeries={onRefusedDrop}
      mouseBindings={mouseBindings}
    />
    </ErrorBoundary>
  );

  return (
    <PatientView
      launch={launch}
      studyUID={studyUID}
      studyLabel={studyLabel}
      frameCount={activeImages.length}
      frameIndex={frameIndex}
      onFrameChange={(index) => onFrameChange(index, activeImages[index] ?? null)}
      voi={voi}
      onVoiChange={onVoiChange}
      activeTool={patientTool}
      onToolChange={onToolChange}
      keyImages={keyImages}
      presets={presets}
      onShowKeyImage={onShowKeyImage}
      reportText={null}
      loading={loading}
      loadError={loadError}
      onCancelLoading={onCancelLoading}
      onRetryLoad={onRetryLoad}
      launchErrorCode={launchErrorCode}
      guardAction={guardAction}
      capabilities={capabilities}
      onRestrictedAttempt={onRestrictedAttempt}
      seriesOptions={seriesOptions}
      activeSeriesUID={activeSeriesUID}
      onSeriesChange={onSeriesChange}
      studyInfo={studyInfo}
    >
      {patientViewport}
    </PatientView>
  );
}
