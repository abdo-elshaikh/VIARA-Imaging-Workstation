/**
 * InspectorSidebar.tsx — Collapsible right clinical inspector panel.
 *
 * Extracted from App.tsx during Step 6 refactoring; keeps every inspector
 * subpanel (Metadata, Measurements, Segmentation, Registration, Export,
 * AuditLog, Preferences, DICOMweb) accessible in the DOM with clean grouping.
 */

import { useEffect, useRef, useState } from 'react';
import type { ParsedDicom, Study } from '../lib/dicom';
import type { FusionMode } from '../lib/fusion';
import type { FusionVolumes } from '../types/fusion';
import type { KeyImage, RegistrationRecord, SegmentRecord } from '../lib/persistence';
import type { ViewerPreferences } from '../lib/preferences';
import { buildExportMetadata, canExport, exportLabel } from '../lib/export';
import { formatStudyLabel } from '../lib/appPersistence';
import { MISSING_SERIES_UID, MISSING_STUDY_UID } from '../lib/dicom';
import { t } from '../lib/i18n';
import type { RegistrationArming, SeriesOption } from './RegistrationPanel';
import type { BrushMode } from './SegmentationPanel';
import type { StoredMeasurement, Voi } from './Viewport';
import AuditLog from './AuditLog';
import ErrorBoundary from './ErrorBoundary';
import DicomWebSettings, { type DicomWebSettingsProps } from './DicomWebSettings';
import ExportPanel from './ExportPanel';
import MeasurementPanel from './MeasurementPanel';
import MetadataPanel from './MetadataPanel';
import PreferencesPanel from './PreferencesPanel';
import RegistrationPanel from './RegistrationPanel';
import SegmentationPanel from './SegmentationPanel';

export interface InspectorSidebarProps {
  collapsed: boolean;
  auditError: string | null;
  currentImage: ParsedDicom | null;
  activeImagesCount: number;
  activeFrameIndex: number;
  activeSlotVoi: Voi;
  studies: Study[];
  selectedStudyUID: string | null;
  measurements: StoredMeasurement[];
  keyImages: KeyImage[];
  canUndoMeasurements: boolean;
  canRedoMeasurements: boolean;
  onUndoMeasurements: () => void;
  onRedoMeasurements: () => void;
  onJumpToMeasurement: (m: StoredMeasurement) => void;
  onJumpToKeyImage: (k: KeyImage) => void;
  onEditMeasurement: (id: string, patch: { text?: string; label?: string }) => void;
  onDeleteMeasurement: (id: string) => void;
  onDeleteAllMeasurements: () => void;
  onInsertMeasurementToReport?: (m: StoredMeasurement) => void;
  onBookmarkCurrentFrame: () => void;
  onDeleteKeyImage: (id: string) => void;
  onExportPersistence: () => void;
  onImportPersistence: (file: File) => void;
  persistenceError: string | null;
  onClearStudyData: () => void;
  persistenceBackend: string;
  persistenceStatus: string | null;

  segments: SegmentRecord[];
  activeSegmentId: string | null;
  segmentError: string | null;
  segmentBusy: boolean;
  brushArmed: boolean;
  brushMode: BrushMode;
  brushRadiusMm: number;
  canUndoSegments: boolean;
  componentSummary: string | null;
  onThresholdSegment: (lower: number, upper: number) => void;
  onRegionGrow: (lower: number, upper: number) => void;
  onNewEmptySegment: () => void;
  onSelectSegment: (id: string) => void;
  onRenameSegment: (id: string, name: string) => void;
  onToggleSegmentVisible: (id: string) => void;
  onDeleteSegment: (id: string) => void;
  onSegmentOpacity: (id: string, opacity: number) => void;
  onBrushArm: (mode: BrushMode | null) => void;
  onBrushRadiusChange: (radiusMm: number) => void;
  onUndoSegments: () => void;
  onKeepLargestComponent: () => void;
  onExportStl: () => void;
  onExportDicomSeg: () => void;

  seriesOptions: SeriesOption[];
  sourceStudyUID: string | null;
  sourceSeriesUID: string | null;
  targetStudyUID: string | null;
  targetSeriesUID: string | null;
  onSelectSource: (studyUID: string, seriesUID: string) => void;
  onSelectTarget: (studyUID: string, seriesUID: string) => void;
  currentRegistration: RegistrationRecord | null;
  regArming: RegistrationArming;
  onAddPair: () => void;
  onCancelPair: () => void;
  onDeletePair: (index: number) => void;
  onComputeTransform: () => void;
  onClearRegistration: () => void;
  sourceFoR: string | null;
  targetFoR: string | null;
  regBlend: number;
  onFusionBlend: (blend: number) => void;
  regShowFusion: boolean;
  onToggleFusion: (show: boolean) => void;
  fusionVolumes: FusionVolumes | null;
  fusionBusy: boolean;
  fitMethod: '3-point-basis' | 'kabsch-svd';
  onFitMethodChange: (method: '3-point-basis' | 'kabsch-svd') => void;
  fusionMode: FusionMode;
  onFusionModeChange: (mode: FusionMode) => void;

  onExportPng: () => void;
  exportError: string | null;

  preferences: ViewerPreferences;
  onPreferencesChange: (next: ViewerPreferences) => void;
  prefsOpen: boolean;
  onTogglePrefsOpen: () => void;

  launchActive: boolean;
  onOpenDicomWebStudy: DicomWebSettingsProps['onOpenStudy'];
}

export default function InspectorSidebar(props: InspectorSidebarProps) {
  const {
    collapsed,
    auditError,
    currentImage,
    activeImagesCount,
    activeFrameIndex,
    activeSlotVoi,
    studies,
    selectedStudyUID,
    measurements,
    keyImages,
    canUndoMeasurements,
    canRedoMeasurements,
    onUndoMeasurements,
    onRedoMeasurements,
    onJumpToMeasurement,
    onJumpToKeyImage,
    onEditMeasurement,
    onDeleteMeasurement,
    onDeleteAllMeasurements,
    onInsertMeasurementToReport,
    onBookmarkCurrentFrame,
    onDeleteKeyImage,
    onExportPersistence,
    onImportPersistence,
    persistenceError,
    onClearStudyData,
    persistenceBackend,
    persistenceStatus,
    segments,
    activeSegmentId,
    segmentError,
    segmentBusy,
    brushArmed,
    brushMode,
    brushRadiusMm,
    canUndoSegments,
    componentSummary,
    onThresholdSegment,
    onRegionGrow,
    onNewEmptySegment,
    onSelectSegment,
    onRenameSegment,
    onToggleSegmentVisible,
    onDeleteSegment,
    onSegmentOpacity,
    onBrushArm,
    onBrushRadiusChange,
    onUndoSegments,
    onKeepLargestComponent,
    onExportStl,
    onExportDicomSeg,
    seriesOptions,
    sourceStudyUID,
    sourceSeriesUID,
    targetStudyUID,
    targetSeriesUID,
    onSelectSource,
    onSelectTarget,
    currentRegistration,
    regArming,
    onAddPair,
    onCancelPair,
    onDeletePair,
    onComputeTransform,
    onClearRegistration,
    sourceFoR,
    targetFoR,
    regBlend,
    onFusionBlend,
    regShowFusion,
    onToggleFusion,
    fusionVolumes,
    fusionBusy,
    fitMethod,
    onFitMethodChange,
    fusionMode,
    onFusionModeChange,
    onExportPng,
    exportError,
    preferences,
    onPreferencesChange,
    prefsOpen,
    onTogglePrefsOpen,
    launchActive,
    onOpenDicomWebStudy,
  } = props;

  const [activeTab, setActiveTab] = useState<'info' | 'measure' | 'advanced' | 'system'>('info');
  const prevPrefsOpenRef = useRef(prefsOpen);

  useEffect(() => {
    if (!prevPrefsOpenRef.current && prefsOpen) setActiveTab('system');
    prevPrefsOpenRef.current = prefsOpen;
  }, [prefsOpen]);

  if (collapsed) return null;

  const studyLabel = formatStudyLabel(studies, selectedStudyUID);
  const studyMeasurements = selectedStudyUID
    ? measurements.filter((m) => m.studyInstanceUID === selectedStudyUID)
    : [];
  const studyKeyImages = selectedStudyUID
    ? keyImages.filter((k) => k.studyInstanceUID === selectedStudyUID)
    : [];
  const studySegments = selectedStudyUID
    ? segments.filter((s) => s.studyInstanceUID === selectedStudyUID)
    : [];
  const isCurrentFrameKeyImage = currentImage
    ? keyImages.some(
        (k) =>
          k.studyInstanceUID === (currentImage.studyInstanceUID ?? MISSING_STUDY_UID) &&
          k.seriesInstanceUID === (currentImage.seriesInstanceUID ?? MISSING_SERIES_UID) &&
          k.sopInstanceUID === (currentImage.sopInstanceUID ?? '') &&
          k.frameNumber === activeFrameIndex,
      )
    : false;

  return (
    <aside className="inspector" aria-label={t(preferences.language, 'inspectorAria')}>
      <div className="inspector-tabs" role="tablist" aria-label={t(preferences.language, 'inspectorSections')}>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'info'}
          className={activeTab === 'info' ? 'active' : ''}
          onClick={() => setActiveTab('info')}
          title={t(preferences.language, 'tabInfoTitle')}
        >
          {t(preferences.language, 'tabInfo')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'measure'}
          className={activeTab === 'measure' ? 'active' : ''}
          onClick={() => setActiveTab('measure')}
          title={t(preferences.language, 'tabMeasureTitle')}
        >
          {t(preferences.language, 'tabMeasure')}{studyMeasurements.length > 0 ? ` (${studyMeasurements.length})` : ''}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'advanced'}
          className={activeTab === 'advanced' ? 'active' : ''}
          onClick={() => setActiveTab('advanced')}
          title={t(preferences.language, 'tabAdvancedTitle')}
        >
          {t(preferences.language, 'tabAdvanced')}{studySegments.length > 0 ? ` (${studySegments.length})` : ''}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'system'}
          className={activeTab === 'system' ? 'active' : ''}
          onClick={() => setActiveTab('system')}
          title={t(preferences.language, 'tabSystemTitle')}
        >
          {t(preferences.language, 'tabSystem')}
        </button>
      </div>
      {auditError && (
        <div className="import-errors" role="alert">
          <strong>{t(preferences.language, 'inspAuditError')}</strong> {auditError}
        </div>
      )}
      <div className={`inspector-pane${activeTab === 'info' ? '' : ' is-tab-hidden'}`}>
        <MetadataPanel image={currentImage} language={preferences.language} />
        <ExportPanel
          metadata={buildExportMetadata({
            studyUID: currentImage?.studyInstanceUID,
            seriesUID: currentImage?.seriesInstanceUID,
            sopUID: currentImage?.sopInstanceUID,
            windowWidth: activeSlotVoi.windowWidth,
            windowCenter: activeSlotVoi.windowCenter,
            exportedAt: new Date(),
          })}
          label={exportLabel()}
          onDownload={onExportPng}
          disabled={!canExport(activeImagesCount > 0)}
          language={preferences.language}
          reason={t(preferences.language, 'inspExportNoImage')}
        />
        {exportError ? (
          <div className="import-errors" role="alert">
            {t(preferences.language, 'inspExportFailed')} {exportError}
          </div>
        ) : null}
      </div>
      <div className={`inspector-pane${activeTab === 'measure' ? '' : ' is-tab-hidden'}`}>
        <MeasurementPanel
          studyUID={selectedStudyUID}
          studyLabel={studyLabel}
          measurements={studyMeasurements}
          keyImages={studyKeyImages}
          currentImage={currentImage}
          currentFrameIndex={activeFrameIndex}
          isCurrentFrameKeyImage={isCurrentFrameKeyImage}
          canUndo={canUndoMeasurements}
          canRedo={canRedoMeasurements}
          onUndo={onUndoMeasurements}
          onRedo={onRedoMeasurements}
          onJumpToMeasurement={onJumpToMeasurement}
          onJumpToKeyImage={onJumpToKeyImage}
          onEditMeasurement={onEditMeasurement}
          onDeleteMeasurement={onDeleteMeasurement}
          onDeleteAllMeasurements={onDeleteAllMeasurements}
          onInsertMeasurementToReport={onInsertMeasurementToReport}
          onBookmarkCurrentFrame={onBookmarkCurrentFrame}
          onDeleteKeyImage={onDeleteKeyImage}
          onExport={onExportPersistence}
          onImport={onImportPersistence}
          persistenceError={persistenceError}
          onClearStudy={onClearStudyData}
          persistenceBackend={persistenceBackend}
          persistenceStatus={persistenceStatus}
          language={preferences.language}
        />
      </div>
      <div className={`inspector-pane${activeTab === 'advanced' ? '' : ' is-tab-hidden'}`}>
        <ErrorBoundary label="Segmentation panel">
        <SegmentationPanel
          studyUID={selectedStudyUID}
          studyLabel={studyLabel}
          segments={studySegments}
          activeSegmentId={activeSegmentId}
          canSegment={activeImagesCount >= 2}
          segmentError={segmentError}
          segmentBusy={segmentBusy}
          brushArmed={brushArmed}
          brushMode={brushMode}
          brushRadiusMm={brushRadiusMm}
          canUndoSegments={canUndoSegments}
          componentSummary={componentSummary}
          onThresholdSegment={onThresholdSegment}
          onRegionGrow={onRegionGrow}
          onNewEmptySegment={onNewEmptySegment}
          onSelectSegment={onSelectSegment}
          onRenameSegment={onRenameSegment}
          onToggleSegmentVisible={onToggleSegmentVisible}
          onDeleteSegment={onDeleteSegment}
          onSegmentOpacity={onSegmentOpacity}
          onBrushArm={onBrushArm}
          onBrushRadiusChange={onBrushRadiusChange}
          onUndoSegments={onUndoSegments}
          onKeepLargestComponent={onKeepLargestComponent}
          onExportStl={onExportStl}
          onExportDicomSeg={onExportDicomSeg}
          language={preferences.language}
        />
        </ErrorBoundary>
        <ErrorBoundary label="Registration & fusion panel">
        <RegistrationPanel
          seriesOptions={seriesOptions}
          sourceStudyUID={sourceStudyUID}
          sourceSeriesUID={sourceSeriesUID}
          targetStudyUID={targetStudyUID}
          targetSeriesUID={targetSeriesUID}
          onSelectSource={onSelectSource}
          onSelectTarget={onSelectTarget}
          registration={currentRegistration}
          arming={regArming}
          onAddPair={onAddPair}
          onCancelPair={onCancelPair}
          onDeletePair={onDeletePair}
          onCompute={onComputeTransform}
          onClearRegistration={onClearRegistration}
          sourceFoR={sourceFoR}
          targetFoR={targetFoR}
          fusionBlend={regBlend}
          onFusionBlend={onFusionBlend}
          showFusion={regShowFusion}
          onToggleFusion={onToggleFusion}
          fusionFixedVolume={fusionVolumes?.fixed ?? null}
          fusionMovingVolume={fusionVolumes?.moving ?? null}
          fusionSliceIndex={fusionVolumes?.sliceIndex ?? 0}
          fusionBusy={fusionBusy}
          fusionFixedModality={fusionVolumes?.fixedModality}
          fusionMovingModality={fusionVolumes?.movingModality}
          fitMethod={fitMethod}
          onFitMethodChange={onFitMethodChange}
          fusionMode={fusionMode}
          onFusionModeChange={onFusionModeChange}
          language={preferences.language}
        />
        </ErrorBoundary>
      </div>
      <div className={`inspector-pane${activeTab === 'system' ? '' : ' is-tab-hidden'}`}>
        <PreferencesPanel
          preferences={preferences}
          onPreferencesChange={onPreferencesChange}
          open={prefsOpen}
          onToggleOpen={onTogglePrefsOpen}
        />
        <DicomWebSettings launchActive={launchActive} onOpenStudy={onOpenDicomWebStudy} language={preferences.language} />
        <AuditLog language={preferences.language} />
      </div>
    </aside>
  );
}
