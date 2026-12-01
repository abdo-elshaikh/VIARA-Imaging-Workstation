/**
 * preferences.ts — minimal viewer preferences (Wave 4, A4-15).
 *
 * The first preferences surface this viewer has ever had. Scope is
 * deliberately minimal (see the PARTIAL record in the Wave 4 evidence
 * doc): custom window presets (add / delete, persisted) + the toolbar
 * labels toggle (persisted) + a read-only keyboard-shortcuts
 * reference (the bindings themselves are fixed data in
 * lib/shortcuts.ts — there is no binding editor in this build).
 * NOT included: hanging-protocol editing (protocols are fixed data in
 * lib/hanging.ts; the toolbar Protocol picker already covers a
 * per-session pick), key-binding editing, or any clinical default.
 *
 * Persistence is plain localStorage under a `viara.*` key — the same
 * settings path the DICOMweb panel already uses for its base URL and
 * token (lib/dicomweb.ts DICOMWEB_BASE_URL_KEY / DICOMWEB_TOKEN_KEY).
 * Corrupt or foreign stored values fall back to defaults; nothing
 * here ever throws. Preferences are staff-mode only in the UI; the
 * module itself is storage-only and makes no mode decision.
 */

import { WINDOW_PRESETS, type WindowPreset } from './windowing';

export const PREFERENCES_STORAGE_KEY = 'viara.preferences.v1';

export interface ViewerPreferences {
  version: 1;
  /** User-added window presets (built-ins live in lib/windowing.ts). */
  customPresets: WindowPreset[];
  /** Toolbar tool labels visible (A4-09 toggle). Default off. */
  labelsVisible: boolean;
}

export function defaultPreferences(): ViewerPreferences {
  return { version: 1, customPresets: [], labelsVisible: false };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidPreset(value: unknown): value is WindowPreset {
  if (!isRecord(value)) return false;
  return (
    typeof value.name === 'string' &&
    value.name.trim() !== '' &&
    typeof value.windowWidth === 'number' &&
    Number.isFinite(value.windowWidth) &&
    value.windowWidth > 0 &&
    typeof value.windowCenter === 'number' &&
    Number.isFinite(value.windowCenter)
  );
}

/** Load stored preferences; any unreadable / invalid value → defaults. */
export function loadPreferences(): ViewerPreferences {
  const fallback = defaultPreferences();
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(PREFERENCES_STORAGE_KEY);
    if (raw === null) return fallback;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.version !== 1) return fallback;
    return {
      version: 1,
      customPresets: Array.isArray(parsed.customPresets)
        ? (parsed.customPresets as unknown[]).filter(isValidPreset).map((p) => ({
            name: (p as WindowPreset).name.trim(),
            windowWidth: (p as WindowPreset).windowWidth,
            windowCenter: (p as WindowPreset).windowCenter,
          }))
        : [],
      labelsVisible: parsed.labelsVisible === true,
    };
  } catch {
    return fallback;
  }
}

/** Persist preferences; storage failures are swallowed (best-effort). */
export function savePreferences(prefs: ViewerPreferences): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    /* Preferences are best-effort: a full / blocked store must never break the viewer. */
  }
}

/** Built-in presets plus the user's custom presets, in display order. */
export function allPresets(prefs: ViewerPreferences): WindowPreset[] {
  return [...WINDOW_PRESETS, ...prefs.customPresets];
}

/**
 * Validate a custom preset before it is added. Returns the error
 * message, or null when the preset is acceptable. Names must be unique
 * (case-insensitive) across built-ins and customs — a custom preset
 * never shadows a built-in.
 */
export function validateCustomPreset(
  prefs: ViewerPreferences,
  name: string,
  windowWidth: number,
  windowCenter: number,
): string | null {
  const trimmed = name.trim();
  if (trimmed === '') return 'Preset name is required.';
  if (trimmed.length > 40) return 'Preset name is too long (max 40 characters).';
  const taken = allPresets(prefs).some((p) => p.name.toLowerCase() === trimmed.toLowerCase());
  if (taken) return `A preset named “${trimmed}” already exists.`;
  if (!Number.isFinite(windowWidth) || windowWidth <= 0) {
    return 'Window width must be a number greater than 0.';
  }
  if (!Number.isFinite(windowCenter)) return 'Window level must be a number.';
  return null;
}
