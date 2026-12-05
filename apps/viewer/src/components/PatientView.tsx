/**
 * PatientView.tsx — Patient Viewer shell (Three-mode phase, M4).
 *
 * A simplified, calm shell for patients and referring doctors:
 * view + navigate + window level + zoom/pan + key images + report view
 * ONLY. It deliberately renders NO measurement, segmentation,
 * registration, comparison, or export controls — with ONE documented
 * exception (see "attempt surface" below).
 *
 * BILINGUAL LABELS: there is NO i18n system in this app (UI is
 * English). Patient labels are a small local map in this file only —
 * Arabic first, English second, always shown together (e.g.
 * "التالي / Next"). Do NOT build a full i18n framework here.
 *
 * NO PERSISTENCE: this component calls NO persistence function — no
 * `persistence.ts` import of any store/save/load/export function, no
 * IndexedDB, no localStorage. Key images arrive as props and are held
 * in memory only by the parent for this session; closing the patient
 * view must drop them (the coordinator must NOT feed App's persisted
 * key-image store into this component, and must skip the C1 debounced
 * save effect while mode === 'patient' — see integration note). The
 * only persistence import is the `KeyImage` TYPE (type-only, erased
 * at compile time). Verify with:
 *   grep -n "persistence\|localStorage\|indexedDB\|saveStudy" src/components/PatientView.tsx
 * — it must match only this comment and the type import.
 *
 * ATTEMPT SURFACE (why there is a "Measure" button at all): the guard
 * must be exercised by a real user attempt, not just asserted in code,
 * and the headless check must be able to observe a refusal. So the
 * shell renders ONE clearly-labelled attempt button, "قياس / Measure",
 * marked "(not available)" — it NEVER arms a measurement tool, it
 * only calls `attemptRestricted('measure')`, which calls the guard and
 * shows the visible refusal. It is an attempt surface, not a working
 * measurement control: no tool is armed, no points are captured, no
 * measurement is created. There is no segment / register / compare /
 * export button of any kind, working or otherwise.
 *
 * GUARD: every restricted attempt goes through `attemptRestricted`,
 * which calls the `guardAction` prop as `guardAction('patient',
 * action)` and shows the returned reason in a visible `role="alert"`
 * refusal (data-testid="patient-refusal"). When no `guardAction` prop
 * is passed, the local `patientGuard` from lib/patientScope.ts is
 * used, which delegates to the real lib/modes.ts guard (verified
 * against modes.ts on 2026-12-01 — see lib/patientScope.ts for the
 * action-name mapping). The `capabilities` prop, when passed, is the
 * real `ModeCapabilities` object from lib/modes.ts; it is advisory
 * only — the guard call is the enforcement point.
 *
 * KEY IMAGES are VIEW-ONLY here (modes.ts patient row): the key-image
 * list can be viewed and jumped to, but there is NO bookmark button —
 * creating a bookmark is a write and is not covered by the keyImages
 * capability. REPORT VIEW: the Report button shows report text shared
 * by the centre, or the honest "not available here yet" fallback —
 * report content is never fabricated. PAR-04/PAR-05 (2026-12-01):
 * both are PARTIAL in the modes matrix, not full ✅ — there is no
 * report source anywhere yet (reportText is always null, so the
 * fallback shows every time) and no key image can ever reach patient
 * mode (persistence load is skipped by design and there is no
 * DICOMweb key-image/KOS sharing path), so the list is structurally
 * empty in every patient session. The labels say so instead of
 * implying content is on its way; see docs/delivery/modes.md §2.1.
 *
 * SCOPE: single-study launch only. `validatePatientScope` refuses
 * (and this component renders NO viewport children) when there is
 * no launch, when the launch covers more than one study UID, or
 * when the loaded study is outside the launch scope. The refusal
 * itself renders the shell — disabled controls, the bilingual
 * labels, the measure attempt surface, and the visible refusal —
 * so a refused launch is observable and testable, but no study
 * content is ever shown. The token is never read, rendered, or
 * logged here.
 *
 * ------------------------------------------------------------------
 * INTEGRATION NOTE — coordinator (App.tsx; this component is NOT
 * wired in yet — modes-check.mjs FAILS until it is):
 *
 *   import PatientView from './components/PatientView';
 *
 *   // 1. Mode flag (owned by the modes workstream / lib/modes.ts):
 *   //    resolve `mode` from `?mode=patient` (default 'web'), render
 *   //    `data-mode={mode}` on the app root and a `.mode-label` element
 *   //    ("Web Viewer" / "Desktop Workstation" / "Patient Viewer").
 *   // 2. When mode === 'patient', render INSTEAD of the web shell:
 *   //      <PatientView
 *   //        launch={launch} studyUID={selectedStudyUID}
 *   //        studyLabel={...} frameCount={...} frameIndex={...}
 *   //        onFrameChange={...} voi={activeSlotState.voi}
 *   //        onVoiChange={...} activeTool={activeTool}
 *   //        onToolChange={setActiveTool}
 *   //        keyImages={keyImages}  // IN-MEMORY ONLY, view-only: no bookmark button exists
 *   //        onShowKeyImage={...}
 *   //        reportText={...} guardAction={guardAction}  // lib/modes.ts
 *   //        onRestrictedAttempt={(a, r) => recordAudit('error', studyUID, ...)}
 *   //      >
 *   //        {viewport element for the single patient slot}
 *   //      </PatientView>
 *   //    The viewport itself is passed as `children` so this file never
 *   //    touches Cornerstone. The active tool passed in MUST be one of
 *   //    'windowlevel' | 'zoom' | 'pan' — never a measurement tool.
 *   // 3. PERSISTENCE BYPASS (required, not optional): while
 *   //    mode === 'patient', skip the C1 debounced save effect and do
 *   //    NOT merge persisted records for the patient study; key images
 *   //    bookmarked here live in session state only and are dropped on
 *   //    close. If the save effect cannot be skipped, do not wire
 *   //    PatientView until it can be.
 *   // 4. CSS: the classNames below (patient-view, patient-btn, ...) are
 *   //    NEW — add them to index.css with large touch targets
 *   //    (min-height 48px, large type). Visibility in the headless
 *   //    check does not depend on that CSS.
 * ------------------------------------------------------------------
 */

import { useState, type ReactNode } from 'react';
import Icon from './Icon';
import { WINDOW_PRESETS, type WindowPreset } from '../lib/windowing';
import {
  normalizeGuardResult,
  patientGuard,
  toModeAction,
  validatePatientScope,
  type ModeGuardFn,
  type PatientRestrictedAction,
  type ViewerMode,
} from '../lib/patientScope';
import { t } from '../lib/i18n';
import type { ModeCapabilities } from '../lib/modes';
import type { LaunchErrorCode, LaunchRequest } from '../lib/launch';
import type { KeyImage } from '../lib/persistence';
import type { Voi } from './Viewport';
import './patient.css';

/** Tools the patient shell is allowed to drive. Measurement tools are NOT here. */
export type PatientTool = 'windowlevel' | 'zoom' | 'pan';

export interface PatientViewProps {
  /** Viewer mode; PatientView always renders the patient shell. Default 'patient'. */
  mode?: ViewerMode;
  /** VIARA launch (single-study scope). Null = refused, nothing loads. */
  launch: LaunchRequest | null;
  /** UID of the study currently loaded (null = none loaded yet). */
  studyUID: string | null;
  /** Patient-safe display label (e.g. modality + study date). Never a token. */
  studyLabel?: string | null;
  frameCount: number;
  frameIndex: number;
  onFrameChange: (index: number) => void;
  voi: Voi;
  onVoiChange: (voi: Voi) => void;
  activeTool: PatientTool;
  onToolChange: (tool: PatientTool) => void;
  /** Key images held IN MEMORY ONLY for this session (never persisted).
   *  View-only in patient mode (modes.ts): listed and jumped to, never
   *  created here — there is deliberately NO bookmark button. */
  keyImages?: KeyImage[];
  onShowKeyImage?: (keyImage: KeyImage) => void;
  /** Report text to show, when the centre has shared one. Null = "not available yet" (never fabricated). */
  reportText?: string | null;
  /** True while a launched study is being fetched over DICOMweb. */
  loading?: boolean;
  /** Visible load failure (e.g. no endpoint configured, fetch failed). Null = none. */
  loadError?: string | null;
  /**
   * A3-14 — cancel the in-flight launch fetch (shown while loading).
   * The app aborts the fetch and leaves the viewer clean (no partial
   * study); the patient can retry with onRetryLoad.
   */
  onCancelLoading?: () => void;
  /** A3-14 — retry a cancelled/failed launch fetch (shown with loadError). */
  onRetryLoad?: () => void;
  /** Guard from lib/modes.ts (`guardAction`); defaults to the local patientGuard (which delegates to it). */
  guardAction?: ModeGuardFn;
  /**
   * SEC-03: the launch-failure code when the launch was attempted and
   * failed (e.g. 'token-expired'). Passed to validatePatientScope so
   * the refusal names the real cause instead of collapsing every
   * failure into 'no-launch'. Null = no launch was attempted.
   */
  launchErrorCode?: LaunchErrorCode | null;
  /** Real ModeCapabilities from lib/modes.ts, when the parent has them. Advisory only — the guard is the enforcement point. */
  capabilities?: ModeCapabilities;
  /** Hook for the parent (e.g. audit the refused attempt). */
  onRestrictedAttempt?: (action: PatientRestrictedAction, reason: string) => void;
  /** Window presets for the preset select (built-ins + user customs, A4-15). */
  presets?: WindowPreset[];
  /** Phase 4 (§13) — series of the launched study (App-built, scope-checked). */
  seriesOptions?: PatientSeriesOption[];
  /** UID of the series currently shown in the patient viewport. */
  activeSeriesUID?: string | null;
  /** Switch the shown series within the launched study (App enforces scope). */
  onSeriesChange?: (seriesUID: string) => void;
  /** Phase 4 (§13) — study information (modality, date, series/image counts). */
  studyInfo?: PatientStudyInfo | null;
  /** The single patient viewport element, supplied by App. Never rendered when scope is refused. */
  children?: ReactNode;
}

/** Bilingual labels (Arabic first, English second). Local map only — no i18n framework. */
export const PATIENT_LABELS = {
  title: 'عارض المريض / Patient Viewer',
  modeLabel: 'Patient Viewer / عارض المريض',
  next: 'التالي / Next',
  previous: 'السابق / Previous',
  zoomIn: 'تكبير / Zoom',
  zoomOut: 'تصغير / Zoom out',
  resetView: 'إعادة العرض / Reset view',
  pan: 'تحريك / Pan',
  brightness: 'السطوع / Brightness',
  windowWidth: 'عرض النافذة / Window width',
  windowCenter: 'مستوى النافذة / Window level',
  keyImages: 'الصور الرئيسية / Key images',
  report: 'التقرير / Report',
  measureAttempt: 'قياس / Measure',
  measureUnavailableNote: '(غير متاح في عارض المريض / not available in Patient Viewer)',
  noKeyImages: 'لا توجد صور رئيسية بعد — لم تتم مشاركة أي منها في هذه المشاهدة / No key images yet — none were shared with this view',
  /** A4-05 — the visible label of the full-width slice slider below the controls. */
  sliceSlider: 'الشريحة / Slice',
  reportUnavailable:
    'التقرير غير متاح هنا بعد — اسأل المركز / The report is not available here yet — please ask your centre.',
  noStudy: 'لا توجد دراسة مفتوحة / No study open',
  /** Phase 4 (§13) — study information + series selector labels. */
  studyInfo: 'معلومات الدراسة / Study information',
  seriesSelect: 'السلسلة / Series',
  imageOf: (index: number, total: number) => `الصورة ${index + 1} من ${total} / Image ${index + 1} of ${total}`,
  toolbarAria: 'أدوات عارض المريض / Patient viewer controls',
  zoomTitle: 'تكبير: اسحب لتكبير الصورة / Zoom: drag to enlarge the image',
  panTitle: 'تحريك: اسحب لنقل الصورة / Pan: drag to move the image',
  brightnessTitle: 'السطوع: اسحب لتغيير عرض النافذة / المستوى / Brightness: drag to change window width / level',
  presetAria: 'الإعداد الجاهز للنافذة / Window preset',
  measureTitle: 'القياس غير متاح في عارض المريض / Measurement is not available in Patient Viewer',
} as const;

/** Phase 4 (§13) — one entry of the patient series selector. The list
 *  is built by App from the LAUNCHED study only (single-study scope);
 *  a series from any other study can never appear here. */
export interface PatientSeriesOption {
  uid: string;
  label: string;
  frames: number;
}

/** Phase 4 (§13) — study information shown in Patient Viewer. */
export interface PatientStudyInfo {
  modality: string;
  studyDate: string | null;
  seriesCount: number;
  totalImages: number;
}

export default function PatientView({
  mode = 'patient',
  launch,
  studyUID,
  studyLabel,
  frameCount,
  frameIndex,
  onFrameChange,
  voi,
  onVoiChange,
  activeTool,
  onToolChange,
  keyImages = [],
  onShowKeyImage,
  reportText = null,
  loading = false,
  loadError = null,
  onCancelLoading,
  onRetryLoad,
  guardAction,
  capabilities,
  onRestrictedAttempt,
  launchErrorCode = null,
  presets = WINDOW_PRESETS,
  seriesOptions = [],
  activeSeriesUID = null,
  onSeriesChange,
  studyInfo = null,
  children,
}: PatientViewProps) {
  const [refusal, setRefusal] = useState<{ action: PatientRestrictedAction; reason: string } | null>(null);
  const [showReport, setShowReport] = useState(false);
  const [showKeyImages, setShowKeyImages] = useState(false);

  // SEC-03: a failed launch reports its own code (token-expired, …),
  // not the generic no-launch refusal.
  const scope = validatePatientScope(
    launch ? { studyInstanceUIDs: launch.studyInstanceUIDs } : null,
    studyUID,
    launchErrorCode ?? null,
  );

  /**
   * The single choke point for restricted actions. Calls the guard
   * FIRST (never arms a tool first) and shows the refusal visibly.
   * `capabilities` is advisory only and is never consulted here —
   * the guard result is the decision.
   */
  const attemptRestricted = (action: PatientRestrictedAction): void => {
    void capabilities; // accepted for API compatibility; not an enforcement input
    const guard = guardAction ?? patientGuard;
    const result = normalizeGuardResult(guard(mode, toModeAction(action)), action);
    if (result.allowed) {
      // A guard that allows a restricted action in patient mode is a
      // misconfiguration: refuse anyway and say so plainly, never act.
      const reason =
        'This action was allowed by the mode guard, but Patient Viewer never performs it. It was refused.';
      setRefusal({ action, reason });
      onRestrictedAttempt?.(action, reason);
      return;
    }
    const reason = result.reason ?? 'This is not available in Patient Viewer.';
    setRefusal({ action, reason });
    onRestrictedAttempt?.(action, reason);
  };

  const clampFrame = (index: number): number => {
    if (frameCount <= 0) return 0;
    return Math.min(frameCount - 1, Math.max(0, index));
  };

  const hasImages = frameCount > 0;
  const patientState = !scope.ok
    ? (scope.code === 'token-expired' ? 'session-expired' : 'study-failed')
    : loadError
      ? 'study-failed'
      : loading
        ? 'study-loading'
        : hasImages
          ? 'study-ready'
          : 'app-ready';

  const stateBadgeLabel: Record<string, string> = {
    'app-ready': 'التطبيق جاهز / Application ready',
    'study-loading': 'جارٍ تحميل الدراسة / Loading study',
    'study-ready': 'الدراسة جاهزة / Study ready',
    'study-failed': 'تعذّر تحميل الدراسة / Study failed',
    'session-expired': 'انتهت الجلسة / Session expired',
  };

  return (
    <div
      className="patient-view"
      data-testid="patient-view"
      data-mode="patient"
      data-patient-state={patientState}
      dir="rtl"
      lang="ar"
    >
      <header className="patient-header">
        <img src="./logo.png" alt="VIARA" className="brand-logo" width={24} height={24} />
        <h1>{PATIENT_LABELS.title}</h1>
        <span className="mode-label">{PATIENT_LABELS.modeLabel}</span>
        <span
          className={`patient-state-pill patient-state-${patientState}`}
          data-testid="patient-state-badge"
        >
          {stateBadgeLabel[patientState]}
        </span>
        {studyLabel ? <span className="patient-study-label ltr">{studyLabel}</span> : null}
      </header>

      {/* Phase 4 (§12/T14) — the FULL non-diagnostic notice, visible in
          Patient Viewer in both languages, wired through the i18n key
          (this + the header badge tooltip close the RB-A2 dead-i18n
          finding: nonDiagnosticBanner is no longer unused code). */}
      <div className="patient-notice" role="note" data-testid="patient-non-diagnostic-notice">
        {t('ar', 'nonDiagnosticBanner')} / {t('en', 'nonDiagnosticBanner')}
      </div>

      {/* Phase 4 (§13) — study information + series selector. Read-only:
          it only DESCRIBES the launched study (modality, date, series /
          image counts) and lets the patient switch between that study's
          own series. The list comes from App, built from the launched
          study only; switching is scope-checked in App before anything
          loads. No measurement, edit, or cross-study action exists here. */}
      {studyInfo && (
        <div className="patient-study-info" data-testid="patient-study-info">
          <strong>{PATIENT_LABELS.studyInfo}</strong>
          <span className="ltr">
            {studyInfo.modality}
            {studyInfo.studyDate ? ` · ${studyInfo.studyDate}` : ''}
            {` · ${studyInfo.seriesCount} series · ${studyInfo.totalImages} images`}
          </span>
          {seriesOptions.length > 0 && (
            <label className="patient-series-select">
              {PATIENT_LABELS.seriesSelect}
              <select
                data-testid="patient-series-select"
                aria-label={PATIENT_LABELS.seriesSelect}
                dir="ltr"
                value={activeSeriesUID ?? ''}
                disabled={seriesOptions.length <= 1 || !onSeriesChange}
                onChange={(e) => {
                  if (e.target.value) onSeriesChange?.(e.target.value);
                }}
              >
                {seriesOptions.map((o) => (
                  <option key={o.uid} value={o.uid}>
                    {o.label} ({o.frames})
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}

      {/* Scope refusal — the shell still renders (disabled controls,
          attempt surface, refusal text) but NO viewport children and
          no study content are ever shown while the scope is refused. */}
      {/* B-01: the patient session limit is visible — patient launches
          are not auto-renewed (doc 18 §1.3 ties renewal to a parent
          staff session), so the 10-minute limit is stated up front. */}
      {launch?.expiresAtSeconds ? (
        <div className="patient-session-note" data-testid="patient-session-expiry">
          Session valid until {new Date(launch.expiresAtSeconds * 1000).toLocaleTimeString()} — patient
          sessions last 10 minutes and are not renewed automatically; return to VIARA for a new link
          after expiry. / الجلسة صالحة حتى {new Date(launch.expiresAtSeconds * 1000).toLocaleTimeString()} —
          جلسات المرضى 10 دقائق ولا تُجدَّد تلقائيًا.
        </div>
      ) : null}
      {!scope.ok && (
        <div className="patient-refusal" role="alert" data-testid="patient-scope-refusal">
          <strong>عارض المريض / Patient Viewer</strong>
          <div>{scope.message}</div>
          <div className="empty-note ltr">Refusal code: {scope.code}. No study was loaded.</div>
        </div>
      )}

      {/* Launch load state — a fetch failure is visible, never silent. */}
      {loading && (
        <div className="patient-loading" role="status" data-testid="patient-loading">
          <strong>Loading study… / جارٍ تحميل الدراسة…</strong>
          {/* A3-14 — cancel the in-flight load: the fetch is aborted
              and the viewer is left clean (no partial study). */}
          {onCancelLoading && (
            <button
              type="button"
              className="patient-btn"
              data-testid="patient-cancel-loading"
              onClick={onCancelLoading}
            >
              إلغاء / Cancel loading
            </button>
          )}
        </div>
      )}
      {loadError && (
        <div className="patient-refusal" role="alert" data-testid="patient-load-error">
          <strong>Could not load the study / تعذّر تحميل الدراسة</strong>
          <div>{loadError}</div>
          {onRetryLoad && (
            <button
              type="button"
              className="patient-btn"
              data-testid="patient-retry-loading"
              onClick={onRetryLoad}
            >
              إعادة المحاولة / Try again
            </button>
          )}
        </div>
      )}

      {/* Guard refusal — visible, never silent. */}
      {refusal && (
        <div className="patient-refusal" role="alert" data-testid="patient-refusal">
          <strong>غير متاح / Not available</strong>
          <div>{refusal.reason}</div>
          <div className="empty-note">
            Action refused: {refusal.action}. No measurement was created.
          </div>
          <button type="button" onClick={() => setRefusal(null)}>
            إغلاق / Dismiss
          </button>
        </div>
      )}

      {/* Viewport supplied by App. Only rendered when the scope is
          valid AND images exist — a refused scope never shows it. */}
      <div
        className="patient-viewport"
        data-testid="patient-viewport"
        onWheel={(e) => {
          if (!hasImages) return;
          if (Math.abs(e.deltaY) >= 8) {
            e.preventDefault();
            onFrameChange(clampFrame(frameIndex + (e.deltaY > 0 ? 1 : -1)));
          }
        }}
      >
        {scope.ok && hasImages ? children : <p className="empty-note">{PATIENT_LABELS.noStudy}</p>}
      </div>

      {/* Large, calm controls: navigate + window level + zoom/pan only. */}
      <div className="patient-toolbar" aria-label={PATIENT_LABELS.toolbarAria}>
        <button
          type="button"
          className="patient-btn patient-btn-large patient-nav-prev"
          onClick={() => onFrameChange(clampFrame(frameIndex - 1))}
          disabled={!hasImages || frameIndex <= 0}
        >
          <Icon name="chevronRight" size={20} />
          <span>{PATIENT_LABELS.previous}</span>
        </button>
        <span className="patient-frame-count" data-testid="patient-frame-count">
          {hasImages ? PATIENT_LABELS.imageOf(frameIndex, frameCount) : PATIENT_LABELS.noStudy}
        </span>
        <button
          type="button"
          className="patient-btn patient-btn-large patient-nav-next"
          onClick={() => onFrameChange(clampFrame(frameIndex + 1))}
          disabled={!hasImages || frameIndex >= frameCount - 1}
        >
          <span>{PATIENT_LABELS.next}</span>
          <Icon name="chevronLeft" size={20} />
        </button>

        <span className="patient-sep" />

        <button
          type="button"
          className="patient-btn patient-btn-large patient-tool-zoom"
          onClick={() => onToolChange('zoom')}
          disabled={!hasImages}
          aria-pressed={activeTool === 'zoom'}
          title={PATIENT_LABELS.zoomTitle}
        >
          <Icon name="zoom" size={20} />
          <span>{PATIENT_LABELS.zoomIn}</span>
        </button>
        <button
          type="button"
          className="patient-btn patient-btn-large patient-tool-pan"
          onClick={() => onToolChange('pan')}
          disabled={!hasImages}
          aria-pressed={activeTool === 'pan'}
          title={PATIENT_LABELS.panTitle}
        >
          <Icon name="move" size={20} />
          <span>{PATIENT_LABELS.pan}</span>
        </button>
        <button
          type="button"
          className="patient-btn patient-btn-large patient-tool-brightness"
          onClick={() => onToolChange('windowlevel')}
          disabled={!hasImages}
          aria-pressed={activeTool === 'windowlevel'}
          title={PATIENT_LABELS.brightnessTitle}
        >
          <Icon name="sun" size={20} />
          <span>{PATIENT_LABELS.brightness}</span>
        </button>

        <span className="patient-sep" />

        <label className="patient-voi patient-voi-ww">
          {PATIENT_LABELS.windowWidth}
          <input
            type="range"
            aria-label={PATIENT_LABELS.windowWidth}
            min={1}
            max={4000}
            value={voi.windowWidth}
            disabled={!hasImages}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v) && v > 0) onVoiChange({ ...voi, windowWidth: v });
            }}
          />
          <span className="ltr">{voi.windowWidth}</span>
        </label>
        <label className="patient-voi patient-voi-wl">
          {PATIENT_LABELS.windowCenter}
          <input
            type="range"
            aria-label={PATIENT_LABELS.windowCenter}
            min={-1000}
            max={1000}
            value={voi.windowCenter}
            disabled={!hasImages}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v)) onVoiChange({ ...voi, windowCenter: v });
            }}
          />
          <span className="ltr">{voi.windowCenter}</span>
        </label>
        <select
          className="patient-preset-select"
          aria-label={PATIENT_LABELS.presetAria}
          value=""
          disabled={!hasImages}
          onChange={(e) => {
            const preset = presets.find((p) => p.name === e.target.value);
            if (preset) {
              onVoiChange({ windowWidth: preset.windowWidth, windowCenter: preset.windowCenter });
            }
          }}
        >
          {/* V4-02: the placeholder used to read 'Preset… / إعداد
              جاهز…' — ~200 px of text in a ~170 px select, clipped at
              both ends. Shortened to 'Preset / إعداد' (and the select
              gets a min-width in index.css) so the full label reads. */}
          <option value="" disabled>
            Preset / إعداد
          </option>
          {presets.map((p) => (
            <option key={p.name} value={p.name}>
              {p.name} ({p.windowWidth}/{p.windowCenter})
            </option>
          ))}
        </select>
      </div>

      {/* A4-05 — the third slice control: the full-width slider below
          the controls. It used to be unlabelled (aria-label "Image
          number", no visible caption) while the Previous/Next buttons
          and the in-viewport frame slider are labelled. It now carries
          the same bilingual label as the other slice controls, a
          visible caption, and the current frame — all three slice
          controls are consistently labelled. */}
      {hasImages && (
        <label className="patient-slice-slider">
          <span>
            {PATIENT_LABELS.sliceSlider} — {PATIENT_LABELS.imageOf(frameIndex, frameCount)}
          </span>
          <input
            type="range"
            aria-label={`${PATIENT_LABELS.sliceSlider} — ${PATIENT_LABELS.imageOf(frameIndex, frameCount)}`}
            min={0}
            max={frameCount - 1}
            value={frameIndex}
            onChange={(e) => onFrameChange(clampFrame(Number(e.target.value)))}
          />
        </label>
      )}

      {/* Key images — in-memory only, never persisted (see header). */}
      <div className="patient-key-images">
        <button
          type="button"
          className="patient-btn patient-btn-large"
          onClick={() => setShowKeyImages((v) => !v)}
          aria-expanded={showKeyImages}
        >
          <Icon name="star" size={20} />
          <span>
            {PATIENT_LABELS.keyImages} ({keyImages.length})
          </span>
        </button>
        {showKeyImages && (
          <ul data-testid="patient-key-image-list">
            {keyImages.length === 0 && <li>{PATIENT_LABELS.noKeyImages}</li>}
            {keyImages.map((k) => (
              <li key={k.id}>
                <button
                  type="button"
                  onClick={() => onShowKeyImage?.(k)}
                  disabled={!onShowKeyImage}
                >
                  <span className="ltr">
                    {k.label ?? `Frame ${k.frameNumber + 1}`}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Report view — shows shared report text, or honestly says none is available. */}
      <div className="patient-report">
        <button
          type="button"
          className="patient-btn patient-btn-large"
          onClick={() => setShowReport((v) => !v)}
          aria-expanded={showReport}
        >
          <Icon name="doc" size={20} />
          <span>{PATIENT_LABELS.report}</span>
        </button>
        {showReport && (
          <div data-testid="patient-report-view">
            {reportText ? <p>{reportText}</p> : <p>{PATIENT_LABELS.reportUnavailable}</p>}
          </div>
        )}
      </div>

      {/*
       * ATTEMPT SURFACE (see header): the only measurement-adjacent
       * control in this shell. It never arms a tool — it calls the
       * guard and shows the refusal. No segmentation / registration /
       * comparison / export control exists here at all.
       */}
      <div className="patient-restricted-note">
        <button
          type="button"
          className="patient-btn"
          data-testid="patient-attempt-measure"
          onClick={() => attemptRestricted('measure')}
          title={PATIENT_LABELS.measureTitle}
        >
          <Icon name="ruler" size={20} />
          <span>
            {PATIENT_LABELS.measureAttempt} {PATIENT_LABELS.measureUnavailableNote}
          </span>
        </button>
      </div>
    </div>
  );
}

// PatientView renders the patient shell only; tool types stay in Viewport.tsx.
