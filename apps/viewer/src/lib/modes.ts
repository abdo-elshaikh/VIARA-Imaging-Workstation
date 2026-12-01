/**
 * modes.ts — viewer modes (Three-mode phase, workstream 1: M1 + M5).
 *
 * The mode system: mode parsing/resolution, the capability matrix as
 * DATA, the permission guard, and the audit-mode helper.
 *
 * Pure module: no React, no Cornerstone, no DOM, no I/O. Resolution
 * never throws and never returns an error for an unknown or missing
 * mode — it falls back to 'web'.
 *
 * Authority: docs/delivery/modes.md — the matrix in §2 of that
 * document was declared BEFORE this file, and this file must match
 * it. If they disagree, the document wins and this file is wrong.
 *
 * Modes (handover §9):
 * - 'web'     — VIARA Web Viewer: the full browser viewer.
 * - 'desktop' — VIARA Desktop Workstation: the full workstation.
 *   In this codebase 'desktop' has exactly the same capability row
 *   as 'web': no desktop-only capability is claimed yet. The desktop
 *   shell itself lives in apps/desktop/ (Electron); the two rows
 *   diverge by editing one row of MODE_CAPABILITIES when a
 *   desktop-only capability exists.
 * - 'patient' — VIARA Patient Viewer: simplified, read-only. The
 *   patient views their own launched study only: navigate, window/
 *   level, zoom/pan, key-image viewing, cine. No measuring,
 *   annotating, segmenting, registering, comparing, MPR/3D,
 *   persistence, DICOMweb browsing, PNG export, local import, or
 *   settings.
 *
 * Mode selection precedence (modes.md §3), highest first:
 *   1. URL query parameter `?mode=` (NOT the fragment — the launch
 *      token lives in the fragment and must never be confused with it)
 *   2. runtime config `public/config.json`, field `viewerMode`
 *   3. build default
 *   4. fallback 'web'
 * An invalid value at one level is treated as "not specified" and
 * falls through to the next level; 'web' is only the final fallback.
 *
 * Mode resolution (B-12, verified 2026-12-01): `resolveMode` is the
 * single source of truth, resolved synchronously at startup (URL
 * `?mode=` first, then the runtime config `viewerMode` field loaded by
 * App via `loadRuntimeConfig`, then the build default, then 'web').
 * App gates every persistence load and import on `modeResolved`, so
 * no staff record can load while the mode is still unresolved.
 * `AuditEvent` (lib/audit.ts) carries a `mode: ViewerMode` field; the
 * older `[mode:<mode>]` detail prefix is retired (AUD-14, 2026-12-01)
 * — mode attribution is a field now, not string parsing of free text.
 *
 * No diagnostic claim is made for any mode. No i18n system exists in
 * this app; patient-mode bilingual labels are a separate workstream.
 */

/** The three viewer modes. */
export type ViewerMode = 'web' | 'desktop' | 'patient';

/** Every mode value, in declaration order. */
export const VIEWER_MODES: readonly ViewerMode[] = ['web', 'desktop', 'patient'] as const;

/** Display names for the mode label in the UI (modes.md §5). */
export const MODE_LABELS: Record<ViewerMode, string> = {
  web: 'VIARA Web Viewer',
  desktop: 'VIARA Desktop Workstation',
  patient: 'VIARA Patient Viewer',
};

/**
 * One capability switch. Meanings are declared in modes.md §2 —
 * the meaning is part of the contract, because a guard is only as
 * honest as the definition it guards:
 * - viewNavigate: scroll slices, change frame, switch study/series, prev/next study.
 * - windowLevel: WW/WL (drag, numeric inputs, presets), invert, rotate/flip.
 * - zoomPan: zoom and pan the active viewport.
 * - keyImages: VIEW the key-image list and jump to a bookmarked frame
 *   (read-only use). Creating/deleting bookmarks is a write and is
 *   not covered by this capability — in patient mode the bookmark
 *   button is not rendered at all.
 * - reportView: view the radiology report alongside the images.
 *   Built ONLY as the PatientView report panel (Three-mode phase,
 *   M4): patient mode shows shared report text or an honest
 *   "not available yet" — never fabricated. Web/desktop have no
 *   report panel yet, so the capability is false there until one
 *   is built; the guard refuses it there with "not built yet".
 * - measure: distance / angle / point / text measurements.
 * - roiAnnotate: ellipse / rectangle ROI with HU stats, and any annotation write.
 * - segment: threshold / region-grow / brush segmentation.
 * - register: rigid registration, landmarks, fusion.
 * - compare: current-vs-prior comparison, linked scroll/window.
 * - hangingProtocols: modality hanging protocols and the protocol picker.
 * - mpr3d: MPR reformats, crosshairs, projections, 3D volume render.
 * - cine: play / pause frame playback, speed, frame slider.
 * - persistence: save measurements / key images / segments /
 *   registrations across reloads; JSON export/import of saved data.
 *   (The audit log is NOT part of this capability — viewing is still
 *   audited in patient mode; see modes.md §2.1.)
 * - dicomwebBrowse: DICOMweb settings panel (base URL + token) and QIDO-RS study search.
 * - pngExport: PNG export of the current viewport.
 * - localFileImport: import DICOM files / folders (picker, drag-and-drop).
 * - settings: viewer settings panels (DICOMweb settings).
 */
export interface ModeCapabilities {
  viewNavigate: boolean;
  windowLevel: boolean;
  zoomPan: boolean;
  keyImages: boolean;
  reportView: boolean;
  measure: boolean;
  roiAnnotate: boolean;
  segment: boolean;
  register: boolean;
  compare: boolean;
  hangingProtocols: boolean;
  mpr3d: boolean;
  cine: boolean;
  persistence: boolean;
  dicomwebBrowse: boolean;
  pngExport: boolean;
  localFileImport: boolean;
  settings: boolean;
}

/** Every capability key, in declaration order. */
export const MODE_CAPABILITY_KEYS: readonly (keyof ModeCapabilities)[] = [
  'viewNavigate',
  'windowLevel',
  'zoomPan',
  'keyImages',
  'reportView',
  'measure',
  'roiAnnotate',
  'segment',
  'register',
  'compare',
  'hangingProtocols',
  'mpr3d',
  'cine',
  'persistence',
  'dicomwebBrowse',
  'pngExport',
  'localFileImport',
  'settings',
] as const;

/**
 * The capability matrix, as DATA (modes.md §2). `web` and `desktop`
 * share the full row in this workstream (see the header note);
 * `patient` is read-only: 6 allowed, 11 refused. `reportView` is
 * true ONLY for patient — PatientView (M4) is the report panel;
 * web/desktop have no report panel yet.
 */
export const MODE_CAPABILITIES: Record<ViewerMode, ModeCapabilities> = {
  web: {
    viewNavigate: true,
    windowLevel: true,
    zoomPan: true,
    keyImages: true,
    reportView: false,
    measure: true,
    roiAnnotate: true,
    segment: true,
    register: true,
    compare: true,
    hangingProtocols: true,
    mpr3d: true,
    cine: true,
    persistence: true,
    dicomwebBrowse: true,
    pngExport: true,
    localFileImport: true,
    settings: true,
  },
  desktop: {
    viewNavigate: true,
    windowLevel: true,
    zoomPan: true,
    keyImages: true,
    reportView: false,
    measure: true,
    roiAnnotate: true,
    segment: true,
    register: true,
    compare: true,
    hangingProtocols: true,
    mpr3d: true,
    cine: true,
    persistence: true,
    dicomwebBrowse: true,
    pngExport: true,
    localFileImport: true,
    settings: true,
  },
  patient: {
    viewNavigate: true,
    windowLevel: true,
    zoomPan: true,
    keyImages: true,
    reportView: true,
    measure: false,
    roiAnnotate: false,
    segment: false,
    register: false,
    compare: false,
    hangingProtocols: false,
    mpr3d: false,
    cine: true,
    persistence: false,
    dicomwebBrowse: false,
    pngExport: false,
    localFileImport: false,
    settings: false,
  },
};

/** An action the guard can allow or refuse: one capability key. */
export type ModeAction = keyof ModeCapabilities;

/** Human-readable name for a capability, used in guard reasons. */
const ACTION_LABELS: Record<ModeAction, string> = {
  viewNavigate: 'study navigation',
  windowLevel: 'window/level adjustment',
  zoomPan: 'zoom/pan',
  keyImages: 'key-image viewing',
  reportView: 'report view',
  measure: 'measurements',
  roiAnnotate: 'ROI annotation',
  segment: 'segmentation',
  register: 'registration',
  compare: 'study comparison',
  hangingProtocols: 'hanging protocols',
  mpr3d: 'MPR/3D',
  cine: 'cine playback',
  persistence: 'saving annotations',
  dicomwebBrowse: 'DICOMweb browsing',
  pngExport: 'PNG export',
  localFileImport: 'local file import',
  settings: 'viewer settings',
};

/**
 * Parse one raw mode value. Normalises by trimming surrounding
 * whitespace and lowercasing; accepts exactly 'web', 'desktop', or
 * 'patient'. Anything else — unknown strings, empty strings, numbers,
 * objects, null, undefined — resolves to 'web'. Never throws.
 */
export function parseMode(raw: unknown): ViewerMode {
  if (typeof raw !== 'string') return 'web';
  const normalised = raw.trim().toLowerCase();
  if (
    normalised === 'web' ||
    normalised === 'desktop' ||
    normalised === 'patient'
  ) {
    return normalised;
  }
  return 'web';
}

/**
 * Strict parse: the mode when `raw` is a valid mode value, else null.
 * Used by `resolveMode` so an invalid value at one level is "not
 * specified" and falls through instead of forcing 'web'.
 */
function parseModeStrict(raw: unknown): ViewerMode | null {
  if (typeof raw !== 'string') return null;
  const normalised = raw.trim().toLowerCase();
  if (
    normalised === 'web' ||
    normalised === 'desktop' ||
    normalised === 'patient'
  ) {
    return normalised;
  }
  return null;
}

export interface ResolveModeInput {
  /** URL query parameter `?mode=` (string from URLSearchParams, or absent). */
  urlParam?: unknown;
  /**
   * Runtime config object as loaded from `public/config.json`
   * (field `viewerMode`). Typed loosely on purpose: `RuntimeConfig`
   * in lib/runtimeConfig.ts has no `viewerMode` field yet (modes.md
   * §3.1) — when the coordinator adds it, this input accepts the real
   * `RuntimeConfig` unchanged.
   */
  runtimeConfig?: { viewerMode?: unknown } | null;
  /** Build default (normally 'web'). */
  buildDefault?: unknown;
}

/**
 * Resolve the effective mode. Precedence (modes.md §3), highest first:
 * URL param > runtime config > build default > 'web'.
 *
 * An invalid value at any level is treated as "not specified" and
 * falls through to the next level; 'web' is only the final fallback.
 * Never throws.
 */
export function resolveMode(input: ResolveModeInput = {}): ViewerMode {
  const fromUrl = parseModeStrict(input.urlParam);
  if (fromUrl !== null) return fromUrl;
  const fromConfig = parseModeStrict(input.runtimeConfig?.viewerMode);
  if (fromConfig !== null) return fromConfig;
  const fromDefault = parseModeStrict(input.buildDefault);
  if (fromDefault !== null) return fromDefault;
  return 'web';
}

export type GuardResult =
  | { allowed: true }
  | { allowed: false; reason: string };

/**
 * Guard one action in one mode. Allowed actions return
 * `{ allowed: true }`; every refusal returns `{ allowed: false,
 * reason }` with an explicit human-readable reason — never a bare
 * boolean, never a silent refusal. The reason names the mode and the
 * action so the UI can show it as-is (banner or disabled-control
 * title). Pure: the decision comes from MODE_CAPABILITIES only.
 */
export function guardAction(mode: ViewerMode, action: ModeAction): GuardResult {
  if (MODE_CAPABILITIES[mode][action]) return { allowed: true };
  const label = ACTION_LABELS[action];
  if (action === 'reportView') {
    return {
      allowed: false,
      reason: `Report view is not available in ${MODE_LABELS[mode]}: no report panel exists in this viewer yet.`,
    };
  }
  if (mode === 'patient') {
    return {
      allowed: false,
      reason: `Patient mode is read-only: ${label} is not available in the Patient Viewer.`,
    };
  }
  return {
    allowed: false,
    reason: `${label} is not available in ${MODE_LABELS[mode]}.`,
  };
}

/**
 * The mode string to stamp on audit events. Returns the mode itself
 * ('web' | 'desktop' | 'patient'). AUD-14 remediation (2026-12-01):
 * `AuditEvent` (lib/audit.ts) now carries a structured `mode` field,
 * so callers pass the returned value as the event's `mode` — the old
 * `[mode:<mode>]` detail prefix is retired. Never derives anything
 * from the launch token — the mode is not an identity.
 */
export function auditModeField(mode: ViewerMode): string {
  return mode;
}

/** True exactly for the read-only patient mode. */
export function isReadOnlyMode(mode: ViewerMode): boolean {
  return mode === 'patient';
}
