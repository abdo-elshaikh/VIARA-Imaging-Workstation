/**
 * WorkstationHeader.tsx — Compact application shell header bar.
 *
 * Extracted from App.tsx during architectural refactoring; preserves every
 * exact tested status indicator ("Viewer ready", "Init failed:", Import/Close
 * actions, Desktop bridge). Wave 2 design pass — the header hint shows the
 * study count ("Viewer ready · N study/studies") once studies exist, and
 * only falls back to "${importedCount} file(s)" before any study loads.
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
  /** Wave 2 design pass — Figma header shows "Viewer ready / 1 study". */
  studyCount?: number;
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
  studyCount = 0,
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
  // Wave 2 design pass — Figma header: "● Viewer ready / 1 study".
  // The study count shows whenever studies exist, independent of the
  // ready state (in jsdom init fails yet the study still loads); the
  // transient imported-file count only shows pre-import (no studies).
  const statusText = ready
    ? t(language, 'ready')
    : initError
      ? `${t(language, 'hdrInitFailed')}: ${initError}`
      : t(language, 'hdrInitialising');
  const countText =
    studyCount > 0
      ? ` · ${studyCount} ${studyCount === 1 ? t(language, 'hdrStudyOne') : t(language, 'hdrStudies')}`
      : importedCount > 0
        ? ` · ${importedCount} ${t(language, 'hdrFileCount')}`
        : '';
  return (
    <header className="topbar">
      {mode !== 'patient' && (
        <button
          type="button"
          className="chrome-toggle"
          onClick={onToggleStudiesCollapsed}
          aria-expanded={!studiesCollapsed}
          aria-label={t(language, 'hdrToggleSeries')}
          title={studiesCollapsed ? t(language, 'hdrShowSeries') : t(language, 'hdrCollapseSeries')}
        >
          <Icon name={studiesCollapsed ? 'chevronRight' : 'chevronLeft'} size={15} />
        </button>
      )}
      <img src="./logo.png" alt="VIARA" className="brand-logo" width={26} height={26} />
      <h1>
        <span className="brand-title">VIARA</span>
        <span className="brand-sub">{t(language, 'hdrSubtitle')}</span>
      </h1>
      <span className="badge" title={t(language, 'nonDiagnosticBanner')}>{t(language, 'hdrBadgeShort')}</span>
      <span className="mode-label">{MODE_LABELS[mode]}</span>
      {activePatientContext && mode !== 'patient' && (
        <span className="patient-context-pill ltr" title={activePatientContext}>
          {activePatientContext}
        </span>
      )}
      <span className="spacer" />
      <span className={`hint${ready ? ' hint-ready' : ''}`}>
        {ready ? '● ' : ''}{statusText}{countText}
      </span>
      {/* Phase 4 (§13): the patient shell never imports — the Import /
          Close cluster is hidden in patient mode instead of sitting
          there disabled. The hint above stays: it is the only place
          the loaded-image count is visible. */}
      {mode !== 'patient' && (
      <>
      <button
        className="btn-primary"
        onClick={onImportFiles}
        disabled={importing || !importAllowed}
        title={importAllowed ? t(language, 'hdrImportFilesTitle') : importDisabledReason}
      >
        <Icon name="upload" />
        <span>{importing ? t(language, 'hdrImporting') : t(language, 'hdrImportFiles')}</span>
      </button>
      <button
        className="btn-ghost"
        onClick={onImportFolder}
        disabled={importing || !importAllowed}
        title={importAllowed ? t(language, 'hdrImportFolderTitle') : importDisabledReason}
      >
        <Icon name="folderUpload" />
        <span>{t(language, 'hdrImportFolder')}</span>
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
          title={t(language, 'hdrCancelImportTitle')}
        >
          <Icon name="close" />
          <span>{t(language, 'hdrCancelImport')}</span>
        </button>
      )}
      {mode === 'desktop' && desktopBridgeAvailable && (
        <button
          className="btn-ghost"
          onClick={onDesktopOpenFiles}
          disabled={importing}
          title={t(language, 'hdrOpenDesktopTitle')}
        >
          <Icon name="monitor" />
          <span>{t(language, 'hdrOpenDesktop')}</span>
        </button>
      )}
      <button
        className="btn-ghost"
        onClick={onCloseStudy}
        disabled={!selectedStudyUID}
        title={t(language, 'hdrCloseStudyTitle')}
      >
        <Icon name="close" />
        <span>{t(language, 'hdrCloseStudy')}</span>
      </button>
      <button
        className="btn-ghost"
        onClick={onCloseAll}
        disabled={!hasStudies}
        title={t(language, 'hdrCloseAllTitle')}
      >
        <Icon name="closeAll" />
        <span>{t(language, 'closeAll')}</span>
      </button>
      </>
      )}
      {mode !== 'patient' && (
        <button
          type="button"
          className="chrome-toggle"
          onClick={onToggleInspectorCollapsed}
          aria-expanded={!inspectorCollapsed}
          aria-label={t(language, 'hdrToggleInspector')}
          title={inspectorCollapsed ? t(language, 'hdrShowInspector') : t(language, 'hdrCollapseInspector')}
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
