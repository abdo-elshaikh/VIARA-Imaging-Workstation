/**
 * Preload — VIARA Desktop Workstation (M3).
 *
 * Runs in the isolated preload context. The renderer has NO Node
 * access (`nodeIntegration: false`, `contextIsolation: true`); the
 * only bridge to the main process is the minimal `window.viaraDesktop`
 * API exposed here via `contextBridge`. Nothing else is exposed, and
 * no file-system or shell capability leaks into the page.
 *
 * The viewer (apps/viewer) does not consume this API yet — adopting
 * `window.viaraDesktop` in the viewer (native file open, mode-aware
 * UI) is a viewer change for a later step. The API is typed in
 * `preload-api.d.ts` so the viewer can adopt it without guessing.
 */
import { contextBridge, ipcRenderer } from 'electron';
import type { ViaraDesktopApi } from './preload-api';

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
  setPreferences: (prefs) =>
    ipcRenderer.invoke('viara:set-preferences', prefs),

  getAppInfo: () => ipcRenderer.invoke('viara:get-app-info'),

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
};

contextBridge.exposeInMainWorld('viaraDesktop', api);
