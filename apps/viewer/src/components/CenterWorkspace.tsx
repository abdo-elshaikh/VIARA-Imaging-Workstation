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
import { t, tf, type UiLanguage } from '../lib/i18n';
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
  /** P2 (v0.2.0) — UI language for the refusal banners + MPR chrome;
      optional, defaults to English (P3 wires preferences.language). */
  language?: UiLanguage;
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
    language = 'en',
  } = props;
  const lang: UiLanguage = language;

  return (
    <main className="center">
      <Toolbar {...toolbarProps} />
      {scopeRefusal && (
        <div className="import-errors mpr-refusal" role="alert">
          <strong>{t(lang, 'cwScopeTitle')}</strong>{' '}
          <span className="ltr">{scopeRefusal}</span>
          {' '}{t(lang, 'cwScopeBody')}
          <button
            className="mp-mini"
            onClick={onDismissScopeRefusal}
            title={t(lang, 'cwDismissTitle')}
          >
            {t(lang, 'cwDismiss')}
          </button>
        </div>
      )}
      {mprRefusal && (
        <div className="import-errors mpr-refusal" role="alert">
          <strong>{tf(lang, 'cwMprTitle', { code: mprRefusal.code })}</strong>{' '}
          <span className="ltr">{mprRefusal.message}</span>
          {' '}{t(lang, 'cwMprBody')}
          <button
            className="mp-mini"
            onClick={onDismissMprRefusal}
            title={t(lang, 'cwDismissMprTitle')}
          >
            {t(lang, 'cwDismiss')}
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
          language={language}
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
