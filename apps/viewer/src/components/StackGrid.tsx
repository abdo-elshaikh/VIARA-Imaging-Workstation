/**
 * StackGrid.tsx — Phase 4 (§10, shell component-boundary redesign).
 *
 * The stack viewport grid, extracted verbatim from App.tsx: the
 * `viewport-grid` div with one Cornerstone Viewport per slot (each in
 * its own ErrorBoundary), fullscreen handling, and the right-click
 * context-menu entry point. App owns all state, slot assignments and
 * callbacks; this component is pure JSX orchestration (no hooks, no
 * clinical logic). Every prop is required so a missed wire-up fails
 * at compile time, not at runtime.
 */

import type { MouseEvent } from 'react';
import type { ParsedDicom } from '../lib/dicom';
import { MISSING_SERIES_UID, MISSING_STUDY_UID } from '../lib/dicom';
import type { PixelCoord, Vec3 } from '../lib/geometry';
import type { KeyImage } from '../lib/persistence';
import type { OverlayConfig } from '../lib/preferences';
import type { MouseBindings } from '../lib/shortcuts';
import type { SlotAssignment, SlotState } from '../lib/slots';
import type { UiLanguage } from '../lib/i18n';
import type { Voi } from './Viewport';
import ErrorBoundary from './ErrorBoundary';
import Viewport, {
  type ActiveTool,
  type SegmentOverlaySlice,
  type StoredMeasurement,
  type ViewportCaptureMode,
} from './Viewport';

export interface StackGridProps {
  slotCount: number;
  columns: number;
  fullscreenSlot: number | null;
  hasImages: boolean;
  slotAssignments: (SlotAssignment | null)[];
  slotStates: SlotState[];
  activeSlot: number;
  activeTool: ActiveTool;
  ready: boolean;
  overlays: OverlayConfig;
  /** Phase 4 (§12) — mouse button / wheel assignments from preferences. */
  mouseBindings: MouseBindings;
  measurements: StoredMeasurement[];
  keyImages: KeyImage[];
  seriesFor: (assignment: SlotAssignment | null) => ParsedDicom[];
  defaultSlotState: () => SlotState;
  viewportIdForSlot: (slot: number) => string;
  toolGroupIdForSlot: (slot: number) => string;
  handleFrameChange: (slot: number) => (index: number, image: ParsedDicom | null) => void;
  /**
   * P2 (v0.2.0) — stale WW/WL readout fix: per-slot live-VOI report
   * from the Viewport (drag-driven). OPTIONAL until App wires it —
   * App owns slot state; the P3 wiring request is one line in
   * App.tsx (StackGrid usage): onVoiChange={(slot, voi) =>
   * updateSlotState(slot, { voi })}. Until then the pill still shows
   * the live drag values via the Viewport's local liveVoi.
   */
  onVoiChange?: (slot: number, voi: Voi) => void;
  /**
   * Wave 2 design pass — per-viewport cine transport (Design 1).
   * Optional; App wires it to per-slot cine state. Until then the
   * Viewport renders no transport buttons.
   */
  onCineToggle?: (slot: number) => void;
  /**
   * P2 (v0.2.0) — UI language for the viewport chrome. Optional so
   * App still compiles; App threads preferences.language here (P3
   * wiring request) — until then the English default preserves the
   * legacy strings exactly.
   */
  language?: UiLanguage;
  handleAddMeasurement: (m: StoredMeasurement) => void;
  bookmarkKeyImage: (image: ParsedDicom, frameIndex: number) => void;
  handleDropSeries: (slot: number, studyUID: string, seriesUID: string) => void;
  captureModeForSlot: (assignment: SlotAssignment | null) => ViewportCaptureMode;
  handleCaptureClick: (slot: number, pixel: PixelCoord, patient: Vec3 | null) => void;
  overlaysForSlot: (assignment: SlotAssignment | null, frameIndex: number) => SegmentOverlaySlice[];
  onActivateSlot: (slot: number) => void;
  onToggleFullscreen: (slot: number) => void;
  onViewportError: (slot: number, error: Error) => void;
  onCloseStudy: () => void;
  onContextMenu: (e: MouseEvent) => void;
}

export default function StackGrid(props: StackGridProps) {
  const {
    slotCount,
    columns,
    fullscreenSlot,
    hasImages,
    slotAssignments,
    slotStates,
    activeSlot,
    activeTool,
    ready,
    overlays,
    mouseBindings,
    measurements,
    keyImages,
    seriesFor,
    defaultSlotState,
    viewportIdForSlot,
    toolGroupIdForSlot,
    handleFrameChange,
    onVoiChange,
    onCineToggle,
    language,
    handleAddMeasurement,
    bookmarkKeyImage,
    handleDropSeries,
    captureModeForSlot,
    handleCaptureClick,
    overlaysForSlot,
    onActivateSlot,
    onToggleFullscreen,
    onViewportError,
    onCloseStudy,
    onContextMenu,
  } = props;

  const visibleSlotIndices =
    fullscreenSlot !== null && fullscreenSlot < slotCount
      ? [fullscreenSlot]
      : Array.from({ length: slotCount }, (_, slot) => slot);

  return (
    <div
      className="viewport-grid"
      style={{
        gridTemplateColumns: `repeat(${columns}, 1fr)`,
      }}
      onContextMenu={(e) => {
        if (!hasImages) return;
        e.preventDefault();
        onContextMenu(e);
      }}
    >
      {visibleSlotIndices.map((slot) => {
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
        return (
          <ErrorBoundary
            key={slot}
            label={`Viewport ${slot + 1}`}
            onError={(error) => onViewportError(slot, error)}
            onCloseStudy={onCloseStudy}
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
            onVoiChange={onVoiChange ? (voi) => onVoiChange(slot, voi) : undefined}
            onCineToggle={onCineToggle ? () => onCineToggle(slot) : undefined}
            language={language}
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
            onActivate={() => onActivateSlot(slot)}
            ready={ready}
            onDropSeries={(studyUID, seriesUID) =>
              handleDropSeries(slot, studyUID, seriesUID)
            }
            captureMode={captureModeForSlot(assignment)}
            onCaptureClick={(pixel, patient) =>
              void handleCaptureClick(slot, pixel, patient)
            }
            segmentOverlays={overlaysForSlot(assignment, frameIdx)}
            overlays={overlays}
            mouseBindings={mouseBindings}
            fullscreen={fullscreenSlot === slot}
            onToggleFullscreen={() => onToggleFullscreen(slot)}
          />
          </ErrorBoundary>
        );
      })}
    </div>
  );
}
