/**
 * WorkstationHeader.tsx — Compact application shell header bar.
 *
 * Extracted from App.tsx during architectural refactoring; preserves every
 * exact tested status indicator ("Viewer ready", "Init failed:",
 * "${importedCount} file(s)", Import/Close actions, Desktop bridge).
 */

import type { RefObject } from 'react';
import { t, type UiLanguage } from '../lib/i18n';
import { MODE_LABELS, type ViewerMode } from '../lib/modes';
import Icon from './Icon';

export interface ImportProgress {
  done: number;
  total: number;
  currentFile: string;
}

interface Props {
  mode: ViewerMode;
  ready: boolean;
  initError: string | null;
  importedCount: number;
  importing: boolean;
  importAllowed: boolean;
  importDisabledReason?: string;
  importProgress: ImportProgress | null;
  selectedStudyUID: string | null;
  hasStudies: boolean;
  desktopBridgeAvailable: boolean;
  activePatientContext: string | null;
  studiesCollapsed: boolean;
  inspectorCollapsed: boolean;
  onToggleStudiesCollapsed: () => void;
  onToggleInspectorCollapsed: () => void;
  onImportFiles: () => void;
  onImportFolder: () => void;
  onCancelImport: () => void;
  onDesktopOpenFiles: () => void;
  onCloseStudy: () => void;
  onCloseAll: () => void;
  fileInputRef: RefObject<HTMLInputElement>;
  folderInputRef: RefObject<HTMLInputElement>;
  onFilesSelected: (files: File[]) => void;
  language?: UiLanguage;
}

export default function WorkstationHeader({
  mode,
  ready,
  initError,
  importedCount,
  importing,
  importAllowed,
  importDisabledReason,
  importProgress,
  selectedStudyUID,
  hasStudies,
  desktopBridgeAvailable,
  activePatientContext,
  studiesCollapsed,
  inspectorCollapsed,
  onToggleStudiesCollapsed,
  onToggleInspectorCollapsed,
  onImportFiles,
  onImportFolder,
  onCancelImport,
  onDesktopOpenFiles,
  onCloseStudy,
  onCloseAll,
  fileInputRef,
  folderInputRef,
  onFilesSelected,
  language = 'en',
}: Props) {
  return (
    <header className="topbar">
      {mode !== 'patient' && (
        <button
          type="button"
          className="chrome-toggle"
          onClick={onToggleStudiesCollapsed}
          aria-expanded={!studiesCollapsed}
          aria-label="Toggle Series Browser"
          title={studiesCollapsed ? 'Show Series Browser' : 'Collapse Series Browser'}
        >
          <Icon name={studiesCollapsed ? 'chevronRight' : 'chevronLeft'} size={15} />
        </button>
      )}
      <img src="./logo.png" alt="VIARA" className="brand-logo" width={22} height={22} />
      <h1>
        VIARA Imaging Workstation<span className="ar">عارض الصور — VIARA</span>
      </h1>
      <span className="badge">PROTOTYPE — NOT FOR CLINICAL USE</span>
      <span className="mode-label">{MODE_LABELS[mode]}</span>
      {activePatientContext && mode !== 'patient' && (
        <span className="patient-context-pill ltr" title={activePatientContext}>
          {activePatientContext}
        </span>
      )}
      <span className="spacer" />
      <span className="hint">
        {ready
          ? t(language, 'ready') === 'العارض جاهز'
            ? 'Viewer ready'
            : 'Viewer ready'
          : initError
            ? `Init failed: ${initError}`
            : 'Initialising…'}
        {importedCount > 0 ? ` · ${importedCount} file(s)` : ''}
      </span>
      <button
        className="btn-primary"
        onClick={onImportFiles}
        disabled={importing || !importAllowed}
        title={importAllowed ? 'Import DICOM files' : importDisabledReason}
      >
        <Icon name="upload" />
        <span>{importing ? 'Importing…' : 'Import files'}</span>
      </button>
      <button
        className="btn-ghost"
        onClick={onImportFolder}
        disabled={importing || !importAllowed}
        title={importAllowed ? 'Import a folder / DICOMDIR media directory' : importDisabledReason}
      >
        <Icon name="folderUpload" />
        <span>Import folder</span>
      </button>
      {importing && importProgress && (
        <span className="hint" data-testid="import-progress">
          Importing {importProgress.done + 1} / {importProgress.total} —{' '}
          <span className="ltr">{importProgress.currentFile}</span>
        </span>
      )}
      {importing && (
        <button
          onClick={onCancelImport}
          data-testid="cancel-import"
          title="Stop importing: files already imported are kept"
        >
          <Icon name="close" />
          <span>Cancel import</span>
        </button>
      )}
      {mode === 'desktop' && desktopBridgeAvailable && (
        <button
          className="btn-ghost"
          onClick={onDesktopOpenFiles}
          disabled={importing}
          title="Open DICOM files with the native file dialog"
        >
          <Icon name="monitor" />
          <span>Open files (Desktop)</span>
        </button>
      )}
      <button
        className="btn-ghost"
        onClick={onCloseStudy}
        disabled={!selectedStudyUID}
        title="Close the active study: clears its images, measurements and cache entries"
      >
        <Icon name="close" />
        <span>Close study</span>
      </button>
      <button
        className="btn-ghost"
        onClick={onCloseAll}
        disabled={!hasStudies}
        title="Close all open studies: clears every study, its measurements and all cache entries"
      >
        <Icon name="closeAll" />
        <span>Close all</span>
      </button>
      {mode !== 'patient' && (
        <button
          type="button"
          className="chrome-toggle"
          onClick={onToggleInspectorCollapsed}
          aria-expanded={!inspectorCollapsed}
          aria-label="Toggle Clinical Inspector"
          title={inspectorCollapsed ? 'Show Clinical Inspector' : 'Collapse Clinical Inspector'}
        >
          <Icon name={inspectorCollapsed ? 'chevronLeft' : 'chevronRight'} size={15} />
        </button>
      )}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          onFilesSelected([...(e.target.files ?? [])]);
          e.target.value = '';
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          onFilesSelected([...(e.target.files ?? [])]);
          e.target.value = '';
        }}
      />
    </header>
  );
}
