/**
 * Desktop preferences — VIARA Desktop Workstation (M3).
 *
 * Persisted as plain JSON in the OS user-data directory
 * (`app.getPath('userData')/preferences.json`), NOT in browser storage.
 * The viewer itself keeps its own per-study data in IndexedDB; these
 * preferences are shell-level only (window geometry, last folder,
 * recent paths). No patient data is stored here — only
 * file/folder *paths* (recent list, max 10) and UI settings.
 * (B-16: the `autoUpdateEnabled` preference was removed with the
 * auto-update stub — updates are manual; old files carrying the key
 * still load, the unknown key is dropped on save.)
 *
 * Loading is defensive: a corrupt or wrong-shaped file falls back to
 * defaults instead of crashing the shell. Unknown keys are dropped on
 * save (defaults-merge), so old preference files stay forward
 * compatible.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

export interface DesktopPreferences {
  /** Last window bounds, restored on launch. */
  windowBounds: { width: number; height: number; x?: number; y?: number; isMaximized?: boolean };
  /** Last folder used in a native DICOM open dialog. */
  lastDirectory: string | null;
  /** Recently opened DICOM file/folder paths (paths only, max 10). */
  recentPaths: string[];
  /** Optional DICOMweb base URL remembered by the shell (empty = unset).
   * The viewer keeps its own session-scoped token handling; this is
   * only a remembered endpoint string, never a credential. */
  dicomwebBaseUrl: string;
  /** Trusted VIARA RIS server origin (non-sensitive preference, never a credential). */
  trustedServerOrigin: string;
}

export const DEFAULT_PREFERENCES: DesktopPreferences = {
  windowBounds: { width: 1600, height: 1000, isMaximized: false },
  lastDirectory: null,
  recentPaths: [],
  dicomwebBaseUrl: '',
  trustedServerOrigin: 'https://viara.tailcdb840.ts.net:9443',
};

const MAX_RECENT_PATHS = 10;
export const PREFERENCES_FILE = 'preferences.json';

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Merge a parsed JSON value over the defaults, dropping unknown keys
 * and wrong-typed values. Never throws. */
export function coercePreferences(raw: unknown): DesktopPreferences {
  const prefs: DesktopPreferences = {
    ...DEFAULT_PREFERENCES,
    windowBounds: { ...DEFAULT_PREFERENCES.windowBounds },
    recentPaths: [],
  };
  if (!isRecord(raw)) return prefs;
  if (isRecord(raw.windowBounds)) {
    const w = Number(raw.windowBounds.width);
    const h = Number(raw.windowBounds.height);
    if (Number.isFinite(w) && w >= 800) prefs.windowBounds.width = Math.floor(w);
    if (Number.isFinite(h) && h >= 600) prefs.windowBounds.height = Math.floor(h);
    const x = Number(raw.windowBounds.x);
    const y = Number(raw.windowBounds.y);
    if (Number.isFinite(x)) prefs.windowBounds.x = Math.floor(x);
    if (Number.isFinite(y)) prefs.windowBounds.y = Math.floor(y);
    if (typeof raw.windowBounds.isMaximized === 'boolean') {
      prefs.windowBounds.isMaximized = raw.windowBounds.isMaximized;
    }
  }
  if (typeof raw.lastDirectory === 'string' || raw.lastDirectory === null) {
    prefs.lastDirectory = raw.lastDirectory;
  }
  if (Array.isArray(raw.recentPaths)) {
    prefs.recentPaths = raw.recentPaths
      .filter((p): p is string => typeof p === 'string')
      .slice(0, MAX_RECENT_PATHS);
  }
  if (typeof raw.dicomwebBaseUrl === 'string') {
    prefs.dicomwebBaseUrl = raw.dicomwebBaseUrl;
  }
  if (typeof raw.trustedServerOrigin === 'string') {
    prefs.trustedServerOrigin = raw.trustedServerOrigin;
  }
  return prefs;
}

export function preferencesFilePath(userDataDir: string): string {
  return path.join(userDataDir, PREFERENCES_FILE);
}

export function loadPreferences(userDataDir: string): DesktopPreferences {
  try {
    const raw = fs.readFileSync(preferencesFilePath(userDataDir), 'utf-8');
    return coercePreferences(JSON.parse(raw));
  } catch {
    // Missing file, unreadable file, or invalid JSON: defaults.
    return coercePreferences(undefined);
  }
}

export function savePreferences(
  userDataDir: string,
  prefs: DesktopPreferences,
): void {
  const merged = coercePreferences(prefs);
  fs.mkdirSync(userDataDir, { recursive: true });
  const tmp = `${preferencesFilePath(userDataDir)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(merged, null, 2), 'utf-8');
  fs.renameSync(tmp, preferencesFilePath(userDataDir));
}

/** Prepend a path to the recent list (dedupe, cap 10). Pure. */
export function pushRecentPath(
  prefs: DesktopPreferences,
  p: string,
): DesktopPreferences {
  const recentPaths = [p, ...prefs.recentPaths.filter((x) => x !== p)].slice(
    0,
    MAX_RECENT_PATHS,
  );
  return { ...prefs, recentPaths };
}
