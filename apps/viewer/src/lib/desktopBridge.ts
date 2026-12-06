/**
 * desktopBridge.ts — consumer side of the Electron shell bridge
 * (Three-mode phase, M3).
 *
 * The desktop shell (apps/desktop/) exposes a minimal, context-isolated
 * `window.viaraDesktop` API via its preload script — native file/folder
 * dialogs, main-process file reads, preferences, menu notifications
 * (see apps/desktop/src/preload-api.d.ts for the full contract). This
 * module is the viewer's side of that contract: the smallest subset
 * the viewer actually calls, typed locally so the viewer never imports
 * Electron or the desktop package. In the web viewer
 * `window.viaraDesktop` is absent and every function here degrades to
 * null / a no-op — never a throw.
 *
 * Only files can be opened through the bridge today: the shell's folder
 * dialog returns a path, but the main process exposes no recursive
 * directory read, so a folder pick cannot be turned into files from
 * the renderer. Folder import in desktop mode stays a documented
 * limitation (see docs/delivery/desktop-framework-decision.md).
 *
 * No patient data, no tokens, no credentials pass through this module
 * — only file paths chosen by the user in the native dialog and the
 * DICOM bytes the main process reads back for those paths.
 */

export interface DesktopFolderImportResult {
  grantId?: string;
  folderPath: string;
  files: string[];
  skippedUnsupported: number;
  skippedSymlinks: number;
  truncated: boolean;
}

export interface DesktopRisLaunchState {
  phase: 'idle' | 'claiming' | 'awaiting-approval' | 'authorized' | 'cancelled' | 'expired' | 'error';
  txnPrefix?: string;
  serverOrigin?: string;
  shortCode?: string;
  expiresAt?: string;
  code?: string;
  message?: string;
}

export interface DesktopRisSessionInfo {
  serverOrigin: string;
  viewerToken: string;
  expiresAt: string;
  examId: string;
  orderNumber: string | null;
  studyInstanceUids: string[];
  dicomwebBaseUrl: string;
  permittedOperations: string[];
  patientIdentity: {
    patientId: string;
    mrn: string | null;
    assigningAuthority: string | null;
    organizationId: string | null;
    branchId: string | null;
  };
  studyContext: {
    accession: string;
    modality: string;
    studyDescription: string;
    examStatus: string;
    reportLocked: boolean;
  };
}

export interface DesktopSyncMeasurementPayload {
  studyInstanceUid: string;
  seriesInstanceUid?: string;
  sopInstanceUid?: string;
  frameNumber?: number;
  measurementId: string;
  label: string;
  summary: string;
  unit?: string;
  idempotencyKey?: string;
  expectedUpdatedAt?: string | null;
}

export interface DesktopSyncBookmarkPayload {
  studyInstanceUid: string;
  seriesInstanceUid: string;
  sopInstanceUid: string;
  frameNumber: number;
  idempotencyKey?: string;
}

export interface DesktopSyncResult {
  ok: boolean;
  statusCode: number;
  error?: string;
  data?: Record<string, unknown>;
}

/** Minimal subset of the shell's ViaraDesktopApi that the viewer calls. */
export interface DesktopBridge {
  mode: 'desktop';
  /** Native file dialog: pick one or more DICOM files. [] when cancelled. */
  openDicomFiles: () => Promise<string[]>;
  /** Native folder dialog: pick one folder, or null when cancelled. */
  openDicomFolder: () => Promise<string | null>;
  /** Native folder dialog + bounded main-process DICOM enumeration (F-019). */
  openDicomFolderFiles?: () => Promise<DesktopFolderImportResult | null>;
  /** Revoke a scoped import authorization grant on completion or cancellation (NEW-V4-08). */
  revokeImportGrant?: (grantId: string) => Promise<boolean>;
  /** Read one file's bytes in the main process (1 GiB cap, main side). */
  readDicomFile: (filePath: string) => Promise<Uint8Array>;
  /** Menu → renderer notifications (File > Open…). Returns unsubscribe. */
  onMenuOpenFiles: (cb: () => void) => () => void;
  onMenuOpenFolder: (cb: () => void) => () => void;

  // Native RIS Launch & Sync APIs (optional for backwards compatibility with unit mocks)
  getRisLaunchState?: () => Promise<DesktopRisLaunchState>;
  getRisSession?: () => Promise<DesktopRisSessionInfo | null>;
  cancelRisLaunch?: () => Promise<boolean>;
  renewRisSession?: () => Promise<DesktopSyncResult>;
  logoutRisSession?: () => Promise<DesktopSyncResult>;
  fetchRisSyncContext?: () => Promise<DesktopSyncResult>;
  syncMeasurementToRis?: (payload: DesktopSyncMeasurementPayload) => Promise<DesktopSyncResult>;
  syncBookmarkToRis?: (payload: DesktopSyncBookmarkPayload) => Promise<DesktopSyncResult>;
  openRisReportWindow?: () => Promise<boolean>;
  toggleFullscreen?: () => Promise<boolean>;
  onRisLaunchStateChanged?: (cb: (state: DesktopRisLaunchState) => void) => () => void;
  onRisSessionChanged?: (cb: (session: DesktopRisSessionInfo | null) => void) => () => void;

  // Medical Media Export, Optical Burning & ISO/USB Packaging
  mediaListDrives?: () => Promise<{ supported: boolean; drives: Array<Record<string, unknown>>; warning?: string }>;
  mediaGetExamContext?: (examId?: string) => Promise<DesktopSyncResult>;
  mediaChooseOutputPath?: (mode: 'iso' | 'usb' | 'folder', defaultName?: string) => Promise<string | null>;
  mediaStartExport?: (payload: Record<string, unknown>) => Promise<Record<string, unknown>>;
  mediaCancelExport?: (localJobId: string) => Promise<boolean>;
  mediaListJobs?: () => Promise<Array<Record<string, unknown>>>;
  mediaEjectDrive?: (driveId: string) => Promise<boolean>;
  onMediaJobUpdated?: (cb: (job: Record<string, unknown>) => void) => () => void;
}

declare global {
  interface Window {
    /** Present only inside the desktop shell; absent in the web viewer. */
    viaraDesktop?: DesktopBridge;
  }
}

/**
 * The desktop bridge when the viewer runs inside the Electron shell,
 * null otherwise (web viewer, or a shell whose preload did not run).
 * `source` is injectable for tests (the suite runs in Node, where
 * `window` does not exist); it defaults to the real `window`.
 * Never throws.
 */
export function getDesktopBridge(
  source?: { viaraDesktop?: DesktopBridge },
): DesktopBridge | null {
  try {
    const s =
      source ??
      (typeof window !== 'undefined'
        ? (window as unknown as { viaraDesktop?: DesktopBridge })
        : undefined);
    return s?.viaraDesktop ?? null;
  } catch {
    return null;
  }
}

/** Basename of a path (either separator), for the File name. */
export function desktopFileName(filePath: string): string {
  const parts = filePath.split(/[\\/]/).filter((p) => p !== '');
  return parts.length > 0 ? parts[parts.length - 1]! : filePath;
}

/**
 * Read the bridge-selected files into `File` objects the viewer's
 * `importFiles` already accepts. One read per path, in dialog order.
 * A read failure rejects — the caller reports it like any import
 * error instead of silently dropping the file.
 */
export async function desktopFilesToFiles(
  bridge: DesktopBridge,
  paths: string[],
): Promise<File[]> {
  const out: File[] = [];
  for (const p of paths) {
    const bytes = await bridge.readDicomFile(p);
    // Copy into a fresh ArrayBuffer: TS 5.9's DOM lib types
    // Uint8Array<ArrayBufferLike> as not assignable to BlobPart.
    const buf = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(buf).set(bytes);
    out.push(new File([buf], desktopFileName(p)));
  }
  return out;
}
