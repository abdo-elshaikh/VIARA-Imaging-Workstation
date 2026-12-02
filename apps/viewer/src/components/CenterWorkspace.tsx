/**
 * CenterWorkspace.tsx — Phase 4 (§10, shell component-boundary redesign).
 *
 * The center column, extracted verbatim from App.tsx: the primary
 * clinical Toolbar, the scope/MPR refusal banners, and the
 * comparison / MPR / stack view switch. App owns all state and
 * callbacks; this component is pure JSX orchestration (no hooks, no
 * clinical logic). The Toolbar's props travel as one typed object
 * (`ComponentProps<typeof Toolbar>`) so the 30+ toolbar wires stay
 * exactly as App already builds them. Every prop is required so a
 * missed wire-up fails at compile time, not at runtime.
 */

import type { ComponentProps, ReactNode } from 'react';
import type { ParsedDicom, Study } from '../lib/dicom';
import { MISSING_SERIES_UID, MISSING_STUDY_UID } from '../lib/dicom';
import type { SyncEligibility } from '../lib/sync';
import ComparisonView from './ComparisonView';
import ErrorBoundary from './ErrorBoundary';
import MprView, { type MprRefusal } from './MprView';
import Toolbar, { type ViewMode } from './Toolbar';
import type { Voi } from './Viewport';

export interface CenterWorkspaceProps {
  toolbarProps: ComponentProps<typeof Toolbar>;
  stackGrid: ReactNode;
  priorViewport: ReactNode;
  scopeRefusal: string | null;
  onDismissScopeRefusal: () => void;
  mprRefusal: MprRefusal | null;
  onDismissMprRefusal: () => void;
  compareMode: boolean;
  currentCompareStudy: Study | null;
  priorCompareStudy: Study | null;
  syncEligibilityResult: SyncEligibility | null;
  onCompareRefuse: (code: string) => void;
  viewMode: ViewMode;
  activeImages: ParsedDicom[];
  activeSlotVoi: Voi;
  selectedSeriesUID: string | null;
  selectedStudyUID: string | null;
  ready: boolean;
  onMprRefused: (refusal: MprRefusal) => void;
  onExitMpr: () => void;
  onMprError: (error: Error) => void;
  onCloseStudy: () => void;
}

export default function CenterWorkspace(props: CenterWorkspaceProps) {
  const {
    toolbarProps,
    stackGrid,
    priorViewport,
    scopeRefusal,
    onDismissScopeRefusal,
    mprRefusal,
    onDismissMprRefusal,
    compareMode,
    currentCompareStudy,
    priorCompareStudy,
    syncEligibilityResult,
    onCompareRefuse,
    viewMode,
    activeImages,
    activeSlotVoi,
    selectedSeriesUID,
    selectedStudyUID,
    ready,
    onMprRefused,
    onExitMpr,
    onMprError,
    onCloseStudy,
  } = props;

  return (
    <main className="center">
      <Toolbar {...toolbarProps} />
      {scopeRefusal && (
        <div className="import-errors mpr-refusal" role="alert">
          <strong>Study outside the launch scope:</strong>{' '}
          <span className="ltr">{scopeRefusal}</span>
          {' '}is not part of this VIARA launch and was not opened.
          <button
            className="mp-mini"
            onClick={onDismissScopeRefusal}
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
            onClick={onDismissMprRefusal}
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
          onRefuse={onCompareRefuse}
          sync={syncEligibilityResult}
          currentViewports={stackGrid}
          priorViewports={priorViewport}
        />
      ) : viewMode === 'mpr' && activeImages.length >= 2 ? (
        <ErrorBoundary
          label="MPR view"
          onError={onMprError}
          onCloseStudy={onCloseStudy}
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
          initialVoi={activeSlotVoi}
          ready={ready}
          onRefused={onMprRefused}
          onExit={onExitMpr}
        />
        </ErrorBoundary>
      ) : (
        stackGrid
      )}
    </main>
  );
}
