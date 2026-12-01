/**
 * patientScope.ts — Patient Viewer scope + guard helpers (Three-mode
 * phase, workstream 3: M4).
 *
 * Pure functions, no DOM, no persistence, no Cornerstone. Unit-tested
 * in patientScope.test.ts.
 *
 * ------------------------------------------------------------------
 * MODES API — VERIFIED against the real lib/modes.ts (workstream 1,
 * landed while this workstream was in progress; checked 2026-12-01):
 * `ViewerMode`, `ModeCapabilities`, `ModeAction`, `guardAction(mode,
 * action)` and `MODE_CAPABILITIES` are imported from './modes' — this
 * file defines NO local mirror of them. The real guard returns
 * `{ allowed: true } | { allowed: false; reason: string }` (never a
 * bare boolean); `normalizeGuardResult` still accepts a boolean for
 * tolerance toward other/future callers, but the real guard never
 * produces one.
 *
 * ACTION-NAME MAPPING: PatientView speaks UI-level action names
 * ('measure', 'angle', 'roi', 'point', 'text', 'segment', 'register',
 * 'compare', 'export', 'annotate'); the modes guard speaks capability
 * keys (`ModeAction`). `toModeAction` maps them — measure/angle/point/
 * text -> 'measure' (modes.md: measure covers distance / angle /
 * point / text), roi/annotate -> 'roiAnnotate', export -> 'pngExport',
 * the rest map 1:1. If modes.ts ever renames a capability key, update
 * the map HERE (and its tests) — never silently adapt at a call site.
 * A guard that is mis-wired fails open, so the mapping is explicit
 * and tested.
 *
 * CAPABILITY NOTE (patient row, modes.ts): keyImages is VIEW-ONLY —
 * creating/deleting bookmarks is a write and is not covered, so
 * PatientView renders NO bookmark button. reportView is false in
 * EVERY mode in modes.ts because no report panel existed when it was
 * written; PatientView (M4) IS the report panel, so the coordinator /
 * modes owner should flip patient reportView to true when PatientView
 * is wired, or the guard's "no report panel exists yet" reason goes
 * stale. PatientView's report button does NOT consult the guard for
 * exactly that reason — the panel is the M4 deliverable.
 * ------------------------------------------------------------------
 *
 * Patient mode rules enforced here (and rendered by PatientView):
 * - Single-study scope ONLY: a launch covering more than one study UID
 *   is refused and nothing loads (`multi-study-scope`).
 * - No launch at all is refused (`no-launch`): a patient must arrive
 *   via a VIARA launch, never by browsing.
 * - A study outside the launch scope is refused (`out-of-scope`).
 * - Restricted actions (measure / annotate / segment / register /
 *   compare / export) are refused in patient mode, always, with a
 *   visible reason — never silently hidden in a way that leaves the
 *   user wondering whether the tap registered.
 */

import {
  guardAction as realGuardAction,
  type GuardResult,
  type ModeAction,
  type ViewerMode,
} from './modes';
import { launchErrorMessage, type LaunchErrorCode } from './launch';

export type { GuardResult, ModeAction, ViewerMode };

/** Actions that exist in web/desktop mode but are forbidden in patient mode. */
export type PatientRestrictedAction =
  | 'measure'
  | 'angle'
  | 'roi'
  | 'point'
  | 'text'
  | 'segment'
  | 'register'
  | 'compare'
  | 'export'
  | 'annotate';

export const PATIENT_RESTRICTED_ACTIONS: readonly PatientRestrictedAction[] = [
  'measure',
  'angle',
  'roi',
  'point',
  'text',
  'segment',
  'register',
  'compare',
  'export',
  'annotate',
];

/** Map a UI-level restricted action to the modes.ts capability key it guards. */
export function toModeAction(action: PatientRestrictedAction): ModeAction {
  switch (action) {
    case 'measure':
    case 'angle':
    case 'point':
    case 'text':
      return 'measure';
    case 'roi':
    case 'annotate':
      return 'roiAnnotate';
    case 'segment':
      return 'segment';
    case 'register':
      return 'register';
    case 'compare':
      return 'compare';
    case 'export':
      return 'pngExport';
  }
}

/**
 * Guard function shape (lib/modes.ts): `guardAction(mode, action)` ->
 * `{ allowed, reason? }`. A plain boolean return is also accepted by
 * `normalizeGuardResult` for tolerance, but the real guard never
 * returns one.
 */
export type ModeGuardFn = (
  mode: ViewerMode,
  action: ModeAction,
) => GuardResult | boolean;

/** Normalise a guard return (object or plain boolean) to GuardResult. */
export function normalizeGuardResult(
  result: GuardResult | boolean | undefined,
  action: string,
): GuardResult {
  if (typeof result === 'boolean') {
    return result
      ? { allowed: true }
      : { allowed: false, reason: `${action} is not available in this view.` };
  }
  if (result && typeof result === 'object') {
    if (result.allowed === true) return { allowed: true };
    const reason =
      (result as { reason?: unknown }).reason as string | undefined;
    return {
      allowed: false,
      reason: reason ?? `${action} is not available in this view.`,
    };
  }
  return { allowed: false, reason: `${action} is not available in this view.` };
}

/**
 * Default patient-mode guard: the real lib/modes.ts `guardAction`,
 * called with a capability key. PatientView maps its UI action names
 * to capability keys with `toModeAction` before calling this (or the
 * real guard directly) — this function itself takes a ModeAction.
 */
export function patientGuard(mode: ViewerMode, action: ModeAction): GuardResult {
  return realGuardAction(mode, action);
}

/** Minimal launch-scope shape (subset of LaunchRequest — no token). */
export interface PatientLaunchScope {
  studyInstanceUIDs: string[];
}

export type PatientScopeCode =
  | 'no-launch'
  | 'multi-study-scope'
  | 'out-of-scope'
  | LaunchErrorCode;

export type PatientScopeResult =
  | { ok: true; studyUID: string }
  | { ok: false; code: PatientScopeCode; message: string };

/**
 * Validate a launch for Patient Viewer. `studyUID` is the study the
 * caller wants to open (when one is already loaded/selected); when it
 * is absent the launch's primary (first) UID is the candidate.
 * The token is never inspected here — scope is UID membership only.
 *
 * SEC-03: when there is no launch BECAUSE the launch failed, the
 * caller passes the launch-failure code (`launchErrorCode`) and the
 * refusal reports THAT cause — an expired link must say "expired",
 * not the generic "no study was launched". With no failure code the
 * refusal stays `no-launch` (genuinely no launch was attempted).
 */
export function validatePatientScope(
  launch: PatientLaunchScope | null | undefined,
  studyUID?: string | null,
  launchErrorCode?: LaunchErrorCode | null,
): PatientScopeResult {
  if (!launch || !Array.isArray(launch.studyInstanceUIDs) || launch.studyInstanceUIDs.length === 0) {
    if (launchErrorCode) {
      return {
        ok: false,
        code: launchErrorCode,
        message:
          `${launchErrorMessage(launchErrorCode)} ` +
          'Your link has expired or is not valid — return to VIARA for a new link. ' +
          'انتهت صلاحية الرابط أو أنه غير صالح — عُد إلى نظام VIARA للحصول على رابط جديد.',
      };
    }
    return {
      ok: false,
      code: 'no-launch',
      message:
        'No study was launched for Patient Viewer. Open your images from VIARA. ' +
        'لم يتم فتح أي دراسة — افتح صورك من نظام VIARA.',
    };
  }
  if (launch.studyInstanceUIDs.length > 1) {
    return {
      ok: false,
      code: 'multi-study-scope',
      message:
        `Patient Viewer opens one study at a time. This launch covers ${launch.studyInstanceUIDs.length} studies, so nothing was loaded. ` +
        `عارض المريض يعرض دراسة واحدة فقط — هذا الرابط يشمل ${launch.studyInstanceUIDs.length} دراسات، لذلك لم يتم فتح أي دراسة.`,
    };
  }
  const scopedUID = launch.studyInstanceUIDs[0]!;
  if (studyUID && studyUID !== scopedUID) {
    return {
      ok: false,
      code: 'out-of-scope',
      message:
        'This study is outside the scope of your launch, so it was not opened. ' +
        'هذه الدراسة خارج نطاق الرابط، لذلك لم يتم فتحها.',
    };
  }
  return { ok: true, studyUID: studyUID ?? scopedUID };
}
