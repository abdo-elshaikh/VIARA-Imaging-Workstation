/**
 * Types for the `window.viaraDesktop` bridge exposed by the preload
 * script. Keep this file free of Electron imports so the viewer can
 * type-check against it without a Node/Electron dependency.
 */

export interface DesktopPreferencesShape {
  windowBounds: { width: number; height: number; x?: number; y?: number; isMaximized?: boolean };
  lastDirectory: string | null;
  recentPaths: string[];
  dicomwebBaseUrl: string;
  trustedServerOrigin?: string;
}

export interface AppInfo {
  appVersion: string;
  electronVersion: string;
  chromeVersion: string;
  nodeVersion: string;
  viewerSource: 'dev-server' | 'viewer-dist';
  mode: 'desktop';
  protocolRegistered?: boolean;
}

export interface DicomFolderImportResult {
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

export interface DesktopOpticalDriveInfo {
  id: string;
  driveLetterOrDevice: string;
  vendorId: string;
  productId: string;
  displayName: string;
  supportsWrite: boolean;
  mediaLoaded: boolean;
  mediaType: string;
  mediaBlank: boolean;
  mediaWritable: boolean;
  freeBytes: number;
  totalBytes: number;
  supportedWriteSpeeds: number[];
  platform: 'win32' | 'linux';
  accessWarning?: string;
}

export interface DesktopMediaExportRequest {
  examId: string;
  studyInstanceUids?: string[];
  selectedSeriesUids?: string[];
  mediaType: 'CD-R' | 'DVD-R' | 'DVD+R' | 'DVD-RW' | 'DVD+RW' | 'BD-R' | 'BD-RE' | 'ISO' | 'USB' | 'FOLDER';
  targetMode: 'disc' | 'iso' | 'usb' | 'folder';
  driveId?: string;
  writeSpeed?: number;
  outputPath?: string;
  copies?: number;
  includePortableViewer?: boolean;
  includePdfReport?: boolean;
  verifyAfterBurn?: boolean;
  deidentifyForTeaching?: boolean;
  confirmIdentifiablePhi?: boolean;
  parentJobId?: string | null;
}

export interface DesktopMediaJobState {
  localJobId: string;
  backendJobId?: string;
  examId: string;
  orderNumber: string;
  targetMode: 'disc' | 'iso' | 'usb' | 'folder';
  mediaType: string;
  status: string;
  progressPercent: number;
  bytesDownloaded: number;
  totalBytesExpected: number;
  objectsDownloaded: number;
  totalObjects: number;
  discCount: number;
  currentDisc: number;
  copiesRequested: number;
  copiesCompleted: number;
  statusMessage: string;
  createdIsoPaths: string[];
  errorCode?: string;
  errorMessage?: string;
  createdAtUtc: string;
  updatedAtUtc: string;
  completedAtUtc?: string;
}

export interface ViaraDesktopApi {
  mode: 'desktop';
  platform: NodeJS.Platform;
  versions: { electron: string; chrome: string; node: string };

  openDicomFiles: () => Promise<string[]>;
  openDicomFolder: () => Promise<string | null>;
  openDicomFolderFiles: () => Promise<DicomFolderImportResult | null>;
  revokeImportGrant: (grantId: string) => Promise<boolean>;
  readDicomFile: (filePath: string) => Promise<Uint8Array>;

  getPreferences: () => Promise<DesktopPreferencesShape>;
  setPreferences: (prefs: DesktopPreferencesShape) => Promise<DesktopPreferencesShape>;
  getAppInfo: () => Promise<AppInfo>;

  // Native RIS Launch & Sync APIs (all executed over strict HTTPS in main process)
  getRisLaunchState: () => Promise<DesktopRisLaunchState>;
  getRisSession: () => Promise<DesktopRisSessionInfo | null>;
  cancelRisLaunch: () => Promise<boolean>;
  renewRisSession: () => Promise<DesktopSyncResult>;
  logoutRisSession: () => Promise<DesktopSyncResult>;
  fetchRisSyncContext: () => Promise<DesktopSyncResult>;
  syncMeasurementToRis: (payload: DesktopSyncMeasurementPayload) => Promise<DesktopSyncResult>;
  syncBookmarkToRis: (payload: DesktopSyncBookmarkPayload) => Promise<DesktopSyncResult>;
  openRisReportWindow: () => Promise<boolean>;
  toggleFullscreen: () => Promise<boolean>;

  // Medical Media Export, Optical Burning & ISO/USB Packaging APIs
  mediaListDrives: () => Promise<{ supported: boolean; drives: DesktopOpticalDriveInfo[]; warning?: string }>;
  mediaGetExamContext: (examId?: string) => Promise<DesktopSyncResult>;
  mediaChooseOutputPath: (mode: 'iso' | 'usb' | 'folder', defaultName?: string) => Promise<string | null>;
  mediaStartExport: (payload: DesktopMediaExportRequest) => Promise<DesktopMediaJobState>;
  mediaCancelExport: (localJobId: string) => Promise<boolean>;
  mediaListJobs: () => Promise<DesktopMediaJobState[]>;
  mediaEjectDrive: (driveId: string) => Promise<boolean>;

  onMenuOpenFiles: (cb: () => void) => () => void;
  onMenuOpenFolder: (cb: () => void) => () => void;
  onRisLaunchStateChanged: (cb: (state: DesktopRisLaunchState) => void) => () => void;
  onRisSessionChanged: (cb: (session: DesktopRisSessionInfo | null) => void) => () => void;
  onMediaJobUpdated: (cb: (job: DesktopMediaJobState) => void) => () => void;
}

declare global {
  interface Window {
    viaraDesktop?: ViaraDesktopApi;
  }
}

export {};
