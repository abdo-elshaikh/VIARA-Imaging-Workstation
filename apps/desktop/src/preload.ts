/**
 * Preload — VIARA Desktop Workstation.
 *
 * Runs in the isolated preload context (`nodeIntegration: false`,
 * `contextIsolation: true`, `sandbox: true`). Exposes ONLY the minimal
 * `window.viaraDesktop` bridge via `contextBridge`.
 */
import { contextBridge, ipcRenderer } from 'electron';
import type {
  DesktopRisLaunchState,
  DesktopRisSessionInfo,
  DesktopSyncBookmarkPayload,
  DesktopSyncMeasurementPayload,
  ViaraDesktopApi,
} from './preload-api';

const api: ViaraDesktopApi = {
  mode: 'desktop',
  platform: process.platform,
  versions: {
    electron: process.versions.electron ?? '',
    chrome: process.versions.chrome ?? '',
    node: process.versions.node ?? '',
  },

  openDicomFiles: () => ipcRenderer.invoke('viara:open-dicom-files'),
  openDicomFolder: () => ipcRenderer.invoke('viara:open-dicom-folder'),
  openDicomFolderFiles: () => ipcRenderer.invoke('viara:open-dicom-folder-files'),
  revokeImportGrant: (grantId: string) =>
    ipcRenderer.invoke('viara:revoke-import-grant', grantId),
  readDicomFile: (filePath: string) =>
    ipcRenderer.invoke('viara:read-dicom-file', filePath),

  getPreferences: () => ipcRenderer.invoke('viara:get-preferences'),
  setPreferences: (prefs) => ipcRenderer.invoke('viara:set-preferences', prefs),
  getAppInfo: () => ipcRenderer.invoke('viara:get-app-info'),

  getRisLaunchState: () => ipcRenderer.invoke('viara:ris-get-launch-state'),
  getRisSession: () => ipcRenderer.invoke('viara:ris-get-session'),
  cancelRisLaunch: () => ipcRenderer.invoke('viara:ris-cancel-launch'),
  renewRisSession: () => ipcRenderer.invoke('viara:ris-renew-session'),
  logoutRisSession: () => ipcRenderer.invoke('viara:ris-logout-session'),
  fetchRisSyncContext: () => ipcRenderer.invoke('viara:ris-fetch-sync-context'),
  syncMeasurementToRis: (payload: DesktopSyncMeasurementPayload) =>
    ipcRenderer.invoke('viara:ris-sync-measurement', payload),
  syncBookmarkToRis: (payload: DesktopSyncBookmarkPayload) =>
    ipcRenderer.invoke('viara:ris-sync-bookmark', payload),
  openRisReportWindow: () => ipcRenderer.invoke('viara:ris-open-report-window'),
  toggleFullscreen: () => ipcRenderer.invoke('viara:toggle-fullscreen'),

  onMenuOpenFiles: (cb: () => void) => {
    const listener = () => cb();
    ipcRenderer.on('viara:menu-open-files', listener);
    return () => ipcRenderer.removeListener('viara:menu-open-files', listener);
  },
  onMenuOpenFolder: (cb: () => void) => {
    const listener = () => cb();
    ipcRenderer.on('viara:menu-open-folder', listener);
    return () => ipcRenderer.removeListener('viara:menu-open-folder', listener);
  },
  onRisLaunchStateChanged: (cb: (state: DesktopRisLaunchState) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, state: DesktopRisLaunchState) => cb(state);
    ipcRenderer.on('viara:ris-launch-state', listener);
    return () => ipcRenderer.removeListener('viara:ris-launch-state', listener);
  },
  onRisSessionChanged: (cb: (session: DesktopRisSessionInfo | null) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, session: DesktopRisSessionInfo | null) => cb(session);
    ipcRenderer.on('viara:ris-session-changed', listener);
    return () => ipcRenderer.removeListener('viara:ris-session-changed', listener);
  },
};

contextBridge.exposeInMainWorld('viaraDesktop', api);
