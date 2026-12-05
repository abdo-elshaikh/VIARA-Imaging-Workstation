/**
 * Types for the `window.viaraDesktop` bridge exposed by the preload
 * script. Shared by the preload (implementation) and — once the viewer
 * adopts it — by the viewer (consumer). Keep this file free of
 * Electron imports so the viewer can type-check against it without a
 * Node/Electron dependency.
 */

export interface DesktopPreferencesShape {
  windowBounds: { width: number; height: number; x?: number; y?: number };
  lastDirectory: string | null;
  recentPaths: string[];
  dicomwebBaseUrl: string;
}

export interface AppInfo {
  /** Desktop shell version (apps/desktop/package.json). */
  appVersion: string;
  /** Electron / Chrome / Node versions of this shell. */
  electronVersion: string;
  chromeVersion: string;
  nodeVersion: string;
  /** Where the viewer build was loaded from: 'dev-server' | 'viewer-dist'. */
  viewerSource: 'dev-server' | 'viewer-dist';
  /** Mode flag the shell forces: always 'desktop'. */
  mode: 'desktop';
}

export interface DicomFolderImportResult {
  grantId?: string;
  folderPath: string;
  files: string[];
  skippedUnsupported: number;
  skippedSymlinks: number;
  truncated: boolean;
}

export interface ViaraDesktopApi {
  /** Mode flag: the shell always forces 'desktop'. The viewer does not
   * read this yet (viewer adoption is a later step); the flag is
   * carried so the viewer can branch on it without a new mechanism. */
  mode: 'desktop';
  platform: NodeJS.Platform;
  versions: { electron: string; chrome: string; node: string };

  /** Native file dialog: pick one or more DICOM files. Returns the
   * chosen absolute paths, or [] when the dialog is cancelled. */
  openDicomFiles: () => Promise<string[]>;
  /** Native folder dialog: pick one folder. Returns the chosen folder path, or null when cancelled. */
  openDicomFolder: () => Promise<string | null>;
  /** Native folder dialog + bounded main-process DICOM enumeration (F-019).
   * Returns authorized DICOM file paths and skip counts, or null when cancelled. */
  openDicomFolderFiles: () => Promise<DicomFolderImportResult | null>;
  /** Revoke a scoped folder/file import authorization grant after completion or cancellation (NEW-V4-08). */
  revokeImportGrant: (grantId: string) => Promise<boolean>;
  /** Read one file's bytes in the main process. Returns the raw bytes
   * (IPC-serialised). Refused by the main process for missing files
   * and for files over the size cap — see main.ts. */
  readDicomFile: (filePath: string) => Promise<Uint8Array>;

  getPreferences: () => Promise<DesktopPreferencesShape>;
  setPreferences: (
    prefs: DesktopPreferencesShape,
  ) => Promise<DesktopPreferencesShape>;
  getAppInfo: () => Promise<AppInfo>;

  /** Menu → renderer notifications (File > Open…). Returns an
   * unsubscribe function. */
  onMenuOpenFiles: (cb: () => void) => () => void;
  onMenuOpenFolder: (cb: () => void) => () => void;
}

declare global {
  interface Window {
    /** Present only inside the desktop shell; absent in the web viewer. */
    viaraDesktop?: ViaraDesktopApi;
  }
}

export {};
