/**
 * preferences.ts — Complete workstation preferences (Section 12 / A4-15).
 *
 * Persisted in localStorage (`viara.preferences.v1` for seamless v1->v2
 * compatibility). Supports:
 * - Custom window presets (add / edit / delete)
 * - Custom hanging protocols (add / edit / delete / reorder)
 * - Toolbar visibility customization (hiddenTools)
 * - Custom keyboard bindings + mouse bindings
 * - Viewport overlay configuration (patient/study/WW-WL/slice/scale/orientation)
 * - Theme ('obsidian' | 'midnight' | 'high-contrast')
 * - Interface language ('en' | 'ar') with RTL/LTR support
 */

import type { ActiveTool } from '../components/Viewport';
import type { HangingProtocol } from './hanging';
import type { UiLanguage } from './i18n';
import {
  DEFAULT_MOUSE_BINDINGS,
  type KeyBindingsMap,
  type MouseBindings,
} from './shortcuts';
import { WINDOW_PRESETS, type WindowPreset } from './windowing';

export const PREFERENCES_STORAGE_KEY = 'viara.preferences.v1';

export type WorkstationTheme = 'obsidian' | 'midnight' | 'high-contrast';

export interface OverlayConfig {
  patientInfo: boolean;
  studyInfo: boolean;
  windowLevel: boolean;
  sliceInfo: boolean;
  scaleIndicator: boolean;
  orientationMarkers: boolean;
}

export const DEFAULT_OVERLAY_CONFIG: OverlayConfig = {
  patientInfo: true,
  studyInfo: true,
  windowLevel: true,
  sliceInfo: true,
  scaleIndicator: true,
  orientationMarkers: true,
};

export interface ViewerPreferences {
  version: 1;
  /** User-added window presets (built-ins live in lib/windowing.ts). */
  customPresets: WindowPreset[];
  /** User-defined / customized hanging protocols. */
  customProtocols: HangingProtocol[];
  /** Toolbar tool ids hidden by user customization. */
  hiddenTools: ActiveTool[];
  /** Custom keyboard bindings (overrides lib/shortcuts.ts defaults). */
  keyBindings: KeyBindingsMap;
  /** Mouse button / wheel assignments. */
  mouseBindings: MouseBindings;
  /** Configurable corner overlays & scale indicator. */
  overlays: OverlayConfig;
  /** Workstation visual theme. */
  theme: WorkstationTheme;
  /** UI language ('en' | 'ar'). */
  language: UiLanguage;
  /** Toolbar tool labels visible (A4-09 toggle). Default off. */
  labelsVisible: boolean;
}

export function defaultPreferences(): ViewerPreferences {
  return {
    version: 1,
    customPresets: [],
    customProtocols: [],
    hiddenTools: [],
    keyBindings: {},
    mouseBindings: { ...DEFAULT_MOUSE_BINDINGS },
    overlays: { ...DEFAULT_OVERLAY_CONFIG },
    theme: 'obsidian',
    language: 'en',
    labelsVisible: false,
  };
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

function isValidProtocol(value: unknown): value is HangingProtocol {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === 'string' &&
    value.id.trim() !== '' &&
    typeof value.name === 'string' &&
    value.name.trim() !== '' &&
    Array.isArray(value.modality) &&
    typeof value.layout === 'string' &&
    Array.isArray(value.displaySets)
  );
}

/** Load stored preferences; any unreadable / invalid value falls back safely. */
export function loadPreferences(): ViewerPreferences {
  const fallback = defaultPreferences();
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(PREFERENCES_STORAGE_KEY);
    if (raw === null) return fallback;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.version !== 1) return fallback;
    const overlaysRaw = isRecord(parsed.overlays) ? parsed.overlays : {};
    const mouseRaw = isRecord(parsed.mouseBindings) ? parsed.mouseBindings : {};
    const keyRaw = isRecord(parsed.keyBindings) ? parsed.keyBindings : {};
    const keyBindings: KeyBindingsMap = {};
    for (const [k, v] of Object.entries(keyRaw)) {
      if (typeof v === 'string' && v.trim() !== '') {
        keyBindings[k as keyof KeyBindingsMap] = v.trim();
      }
    }
    const theme: WorkstationTheme =
      parsed.theme === 'midnight' || parsed.theme === 'high-contrast'
        ? parsed.theme
        : 'obsidian';
    const language: UiLanguage = parsed.language === 'ar' ? 'ar' : 'en';

    return {
      version: 1,
      customPresets: Array.isArray(parsed.customPresets)
        ? (parsed.customPresets as unknown[]).filter(isValidPreset).map((p) => ({
            name: (p as WindowPreset).name.trim(),
            windowWidth: (p as WindowPreset).windowWidth,
            windowCenter: (p as WindowPreset).windowCenter,
          }))
        : [],
      customProtocols: Array.isArray(parsed.customProtocols)
        ? (parsed.customProtocols as unknown[]).filter(isValidProtocol)
        : [],
      hiddenTools: Array.isArray(parsed.hiddenTools)
        ? (parsed.hiddenTools as unknown[]).filter((x): x is ActiveTool => typeof x === 'string')
        : [],
      keyBindings,
      mouseBindings: {
        left:
          typeof mouseRaw.left === 'string'
            ? (mouseRaw.left as ActiveTool)
            : DEFAULT_MOUSE_BINDINGS.left,
        middle:
          mouseRaw.middle === 'zoom' || mouseRaw.middle === 'windowlevel'
            ? mouseRaw.middle
            : 'pan',
        right:
          mouseRaw.right === 'zoom' || mouseRaw.right === 'windowlevel'
            ? mouseRaw.right
            : 'contextmenu',
        wheel: mouseRaw.wheel === 'zoom' ? 'zoom' : 'stack',
      },
      overlays: {
        patientInfo: overlaysRaw.patientInfo !== false,
        studyInfo: overlaysRaw.studyInfo !== false,
        windowLevel: overlaysRaw.windowLevel !== false,
        sliceInfo: overlaysRaw.sliceInfo !== false,
        scaleIndicator: overlaysRaw.scaleIndicator !== false,
        orientationMarkers: overlaysRaw.orientationMarkers !== false,
      },
      theme,
      language,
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
 * message, or null when the preset is acceptable.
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
