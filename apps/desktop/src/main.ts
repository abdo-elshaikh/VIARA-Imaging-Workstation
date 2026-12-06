/**
 * Main process — VIARA Desktop Workstation.
 *
 * Thin, security-hardened Electron shell around the shared verified VIARA
 * viewer (`apps/viewer/dist`). Preserves standalone local DICOM file/folder
 * viewing while adding native `viara-desktop://` protocol integration,
 * device-bound two-phase PKCE RIS authorization, and backend-mediated
 * measurement/bookmark synchronization.
 */
import { app, BrowserWindow, dialog, ipcMain, Menu, screen, session, shell } from 'electron';
import * as fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import * as path from 'node:path';

import {
  coercePreferences,
  loadPreferences,
  preferencesFilePath,
  pushRecentPath,
  savePreferences,
  type DesktopPreferences,
} from './preferences';
import {
  enumerateDicomFolder,
  ImportAuthorizationStore,
  readValidatedDicomFile,
} from './dicomPathValidation';
import {
  decideNavigation,
  decideWebviewAttach,
  decideWindowOpen,
  isViewerDocumentUrl,
} from './navigationPolicy';
import {
  extractProtocolUrlFromArgv,
  PROTOCOL_SCHEME,
} from './protocolLaunch';
import { RisSessionManager } from './risSessionManager';
import { BurnJobManager, createDiscBurner } from './media';
import type {
  AppInfo,
  DesktopMediaExportRequest,
  DesktopSyncBookmarkPayload,
  DesktopSyncMeasurementPayload,
} from './preload-api';

const APP_VERSION = app.getVersion();
const IS_DEV_SERVER =
  process.argv.includes('--dev') || process.env.VIARA_VIEWER_DEV === '1';
const IS_SMOKE_TEST =
  process.argv.includes('--smoke-test') ||
  process.env.VIARA_DESKTOP_SMOKE_TEST === '1';
const VIEWER_DEV_URL = 'http://localhost:5173/?mode=desktop';

const authStore = new ImportAuthorizationStore();
let mainWindow: BrowserWindow | null = null;
let loadedViewerUrl = '';
let pendingProtocolUrl: string | null = extractProtocolUrlFromArgv(process.argv);
let protocolRegistered = false;
let prefs: DesktopPreferences = loadPreferences(app.getPath('userData'));
let activeBurnJobManager: BurnJobManager | null = null;
const viewerSource: AppInfo['viewerSource'] = IS_DEV_SERVER ? 'dev-server' : 'viewer-dist';
const pageErrors: string[] = [];

function log(...args: unknown[]): void {
  console.log('[viara-desktop]', ...args);
}

const risManager = new RisSessionManager({
  appVersion: APP_VERSION,
  getPreferredServerOrigin: () => prefs.trustedServerOrigin || '',
  onLaunchStateChanged: (state) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('viara:ris-launch-state', state);
    }
  },
  onSessionChanged: (sess) => {
    // Safety control: abort any in-flight media export if patient changes or staff logs out
    if (activeBurnJobManager) {
      activeBurnJobManager.cancelActiveJobsOnPatientChange(sess?.patientIdentity?.patientId ?? null);
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('viara:ris-session-changed', sess);
    }
  },
  log,
});

function resolveViewerDistDir(): string {
  const packaged = path.join(process.resourcesPath, 'viewer-dist');
  if (app.isPackaged && fs.existsSync(path.join(packaged, 'index.html'))) {
    return packaged;
  }
  const dev = path.resolve(__dirname, '..', '..', 'viewer', 'dist');
  if (fs.existsSync(path.join(dev, 'index.html'))) return dev;
  if (fs.existsSync(path.join(packaged, 'index.html'))) return packaged;
  throw new Error(
    `Viewer build not found. Looked in ${packaged} and ${dev}. ` +
      `Run 'npm run copy-viewer-dist' (packaged) or 'npm run build' in apps/viewer (dev).`,
  );
}

function viewerUrl(): string {
  if (IS_DEV_SERVER) return VIEWER_DEV_URL;
  const dir = resolveViewerDistDir();
  const fileUrl = pathToFileURL(path.join(dir, 'index.html'));
  fileUrl.search = '?mode=desktop';
  return fileUrl.href;
}

function persistPrefs(): void {
  try {
    savePreferences(app.getPath('userData'), prefs);
  } catch (err) {
    log('failed to save preferences:', err);
  }
}

function rememberOpenedPath(p: string): void {
  prefs = pushRecentPath(prefs, p);
  prefs.lastDirectory = path.dirname(p);
  persistPrefs();
}

function assertTrustedIpcSender(event: Electron.IpcMainInvokeEvent): void {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
    throw new Error('IPC rejected: untrusted sender window');
  }
  const senderUrl = event.senderFrame?.url || event.sender.getURL();
  if (!loadedViewerUrl || !isViewerDocumentUrl(senderUrl, loadedViewerUrl)) {
    throw new Error('IPC rejected: sender frame is not the trusted viewer document');
  }
}

function focusMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function dispatchProtocolLaunch(rawUrl: string): void {
  focusMainWindow();
  void risManager.handleProtocolUrl(rawUrl);
}

function clampWindowBoundsToDisplays(bounds: DesktopPreferences['windowBounds']): {
  width: number;
  height: number;
  x?: number;
  y?: number;
} {
  const displays = screen.getAllDisplays();
  if (bounds.x === undefined || bounds.y === undefined || displays.length === 0) {
    return { width: bounds.width, height: bounds.height };
  }
  const visible = displays.some((d) => {
    const wa = d.workArea;
    return (
      bounds.x! < wa.x + wa.width - 100 &&
      bounds.x! + bounds.width > wa.x + 100 &&
      bounds.y! < wa.y + wa.height - 100 &&
      bounds.y! + bounds.height > wa.y + 100
    );
  });
  return visible
    ? { width: bounds.width, height: bounds.height, x: bounds.x, y: bounds.y }
    : { width: bounds.width, height: bounds.height };
}

function installSecurityPolicies(): void {
  const allowConnect = risManager.getTrustedAllowlist().join(' ');
  const csp = [
    "default-src 'self' file:",
    "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:",
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self' blob: data: ${allowConnect}`,
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
  ].join('; ');

  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const headers = { ...(details.responseHeaders ?? {}) };
    if (details.url.startsWith('file://') || details.url.startsWith('http://localhost:')) {
      headers['Content-Security-Policy'] = [csp];
    }
    callback({ responseHeaders: headers });
  });

  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => {
    // Deny all sensitive OS permissions (camera, mic, geolocation, USB, etc.) by default
    callback(false);
  });
}

function registerProtocolClient(): void {
  try {
    if (process.defaultApp && process.argv.length >= 2) {
      protocolRegistered = app.setAsDefaultProtocolClient(
        PROTOCOL_SCHEME,
        process.execPath,
        [path.resolve(process.argv[1]!)],
      );
    } else {
      protocolRegistered = app.setAsDefaultProtocolClient(PROTOCOL_SCHEME);
    }
    log(`protocol ${PROTOCOL_SCHEME}:// registration status:`, protocolRegistered);
  } catch (err) {
    log('protocol registration warning:', err);
  }
}

function buildMenu(): void {
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: 'File',
      submenu: [
        {
          label: 'Open DICOM Files…',
          accelerator: 'CmdOrCtrl+O',
          click: () => mainWindow?.webContents.send('viara:menu-open-files'),
        },
        {
          label: 'Open DICOM Folder…',
          accelerator: 'CmdOrCtrl+Shift+O',
          click: () => mainWindow?.webContents.send('viara:menu-open-folder'),
        },
        { type: 'separator' },
        {
          label: 'Open Active RIS Report in Browser',
          accelerator: 'CmdOrCtrl+Shift+R',
          click: () => {
            const reportUrl = risManager.getAuthorizedReportUrl();
            if (reportUrl) void shell.openExternal(reportUrl);
          },
        },
        {
          label: 'Sign Out of RIS Session',
          click: () => void risManager.logoutSession(),
        },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'View',
      submenu: [
        {
          label: 'Full-Screen Reading Mode',
          accelerator: 'F11',
          click: () => {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.setFullScreen(!mainWindow.isFullScreen());
            }
          },
        },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
      ],
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'About VIARA Desktop Workstation',
          click: () => {
            void dialog.showMessageBox({
              type: 'info',
              title: 'About VIARA Desktop Workstation',
              message: `VIARA Desktop Workstation ${APP_VERSION}`,
              detail:
                `Native Electron Workstation around the shared VIARA viewer.\n` +
                `Protocol: ${PROTOCOL_SCHEME}:// (registered: ${protocolRegistered})\n` +
                `ENGINEERING STAGING PROTOTYPE — not for diagnostic use.`,
            });
          },
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function registerIpc(): void {
  ipcMain.handle('viara:open-dicom-files', async (event): Promise<string[]> => {
    assertTrustedIpcSender(event);
    const res = await dialog.showOpenDialog({
      title: 'Open DICOM files',
      defaultPath: prefs.lastDirectory ?? undefined,
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'DICOM files', extensions: ['dcm', 'dicom'] },
        { name: 'All files', extensions: ['*'] },
      ],
    });
    if (res.canceled) return [];
    await authStore.registerFiles(res.filePaths);
    for (const p of res.filePaths) rememberOpenedPath(p);
    return res.filePaths;
  });

  ipcMain.handle('viara:open-dicom-folder', async (event): Promise<string | null> => {
    assertTrustedIpcSender(event);
    const res = await dialog.showOpenDialog({
      title: 'Open DICOM folder',
      defaultPath: prefs.lastDirectory ?? undefined,
      properties: ['openDirectory'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    rememberOpenedPath(res.filePaths[0]!);
    return res.filePaths[0]!;
  });

  ipcMain.handle('viara:open-dicom-folder-files', async (event) => {
    assertTrustedIpcSender(event);
    const res = await dialog.showOpenDialog({
      title: 'Open DICOM folder',
      defaultPath: prefs.lastDirectory ?? undefined,
      properties: ['openDirectory'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    authStore.pruneExpired();
    const enumerated = await enumerateDicomFolder(res.filePaths[0]!);
    const grantId = authStore.registerFolderEnumeration(enumerated);
    rememberOpenedPath(enumerated.folderPath);
    return {
      grantId,
      folderPath: enumerated.folderPath,
      files: enumerated.files,
      skippedUnsupported: enumerated.skippedUnsupported,
      skippedSymlinks: enumerated.skippedSymlinks,
      truncated: enumerated.truncated,
    };
  });

  ipcMain.handle('viara:revoke-import-grant', (event, grantId: unknown): boolean => {
    assertTrustedIpcSender(event);
    if (typeof grantId !== 'string' || grantId.length === 0) return false;
    return authStore.revokeGrant(grantId);
  });

  ipcMain.handle('viara:read-dicom-file', async (event, filePath: unknown): Promise<Uint8Array> => {
    assertTrustedIpcSender(event);
    return readValidatedDicomFile(filePath, { authorizationStore: authStore });
  });

  ipcMain.handle('viara:get-preferences', (event): DesktopPreferences => {
    assertTrustedIpcSender(event);
    return prefs;
  });

  ipcMain.handle('viara:set-preferences', (event, next: unknown): DesktopPreferences => {
    assertTrustedIpcSender(event);
    prefs = coercePreferences(next);
    persistPrefs();
    return prefs;
  });

  ipcMain.handle('viara:get-app-info', (event): AppInfo => {
    assertTrustedIpcSender(event);
    return {
      appVersion: APP_VERSION,
      electronVersion: process.versions.electron ?? '',
      chromeVersion: process.versions.chrome ?? '',
      nodeVersion: process.versions.node ?? '',
      viewerSource,
      mode: 'desktop',
      protocolRegistered,
    };
  });

  // Native RIS Launch & Sync IPC handlers
  ipcMain.handle('viara:ris-get-launch-state', (event) => {
    assertTrustedIpcSender(event);
    return risManager.getLaunchState();
  });

  ipcMain.handle('viara:ris-get-session', (event) => {
    assertTrustedIpcSender(event);
    return risManager.getPublicSession();
  });

  ipcMain.handle('viara:ris-cancel-launch', (event) => {
    assertTrustedIpcSender(event);
    risManager.cancelPendingLaunch();
    return true;
  });

  ipcMain.handle('viara:ris-renew-session', async (event) => {
    assertTrustedIpcSender(event);
    return risManager.renewSession();
  });

  ipcMain.handle('viara:ris-logout-session', async (event) => {
    assertTrustedIpcSender(event);
    return risManager.logoutSession();
  });

  ipcMain.handle('viara:ris-fetch-sync-context', async (event) => {
    assertTrustedIpcSender(event);
    return risManager.fetchSyncContext();
  });

  ipcMain.handle(
    'viara:ris-sync-measurement',
    async (event, payload: DesktopSyncMeasurementPayload) => {
      assertTrustedIpcSender(event);
      return risManager.syncMeasurement(payload);
    },
  );

  ipcMain.handle(
    'viara:ris-sync-bookmark',
    async (event, payload: DesktopSyncBookmarkPayload) => {
      assertTrustedIpcSender(event);
      return risManager.syncBookmark(payload);
    },
  );

  ipcMain.handle('viara:ris-open-report-window', async (event) => {
    assertTrustedIpcSender(event);
    const reportUrl = risManager.getAuthorizedReportUrl();
    if (!reportUrl) return false;
    await shell.openExternal(reportUrl);
    return true;
  });

  ipcMain.handle('viara:toggle-fullscreen', (event) => {
    assertTrustedIpcSender(event);
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    const next = !mainWindow.isFullScreen();
    mainWindow.setFullScreen(next);
    return next;
  });

  // --- Medical Media Export, Optical Burning & ISO/USB Packaging (strictly sender-validated) ---
  const discBurner = createDiscBurner();
  const mediaStateDir = path.join(app.getPath('userData'), 'media-exports');
  const burnJobManager = new BurnJobManager({ stateDir: mediaStateDir, burner: discBurner });
  activeBurnJobManager = burnJobManager;
  const approvedOutputPaths = new Set<string>();

  burnJobManager.onJobUpdated((job) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('viara:media-job-updated', job);
    }
  });

  ipcMain.handle('viara:media-list-drives', async (event) => {
    assertTrustedIpcSender(event);
    return discBurner.listRecorders();
  });

  ipcMain.handle('viara:media-get-exam-context', async (event, examId?: string) => {
    assertTrustedIpcSender(event);
    const creds = risManager.getMainProcessCredentials();
    if (!creds) return { ok: false, statusCode: 401, error: 'Active VIARA RIS desktop session is required' };
    const targetExam = String(examId || creds.examId || '').trim();
    const res = await fetch(`${creds.serverOrigin}/api/pacs/exams/${encodeURIComponent(targetExam)}/media-exports`, {
      headers: { Authorization: `Bearer ${creds.viewerToken}` },
    });
    const data = await res.json().catch(() => ({})) as Record<string, unknown>;
    return { ok: res.ok, statusCode: res.status, data, error: res.ok ? undefined : String(data.message || data.error || 'Failed') };
  });

  ipcMain.handle('viara:media-choose-output-path', async (event, mode: 'iso' | 'usb' | 'folder', defaultName?: string) => {
    assertTrustedIpcSender(event);
    if (!mainWindow || mainWindow.isDestroyed()) return null;
    if (mode === 'iso') {
      const res = await dialog.showSaveDialog(mainWindow, {
        title: 'Save VIARA DICOM ISO Image',
        defaultPath: defaultName || 'VIARA_STUDY_MEDIA.iso',
        filters: [{ name: 'ISO Disc Image', extensions: ['iso'] }],
      });
      if (res.canceled || !res.filePath) return null;
      const resolved = path.resolve(res.filePath);
      approvedOutputPaths.add(resolved);
      return resolved;
    }
    const res = await dialog.showOpenDialog(mainWindow, {
      title: mode === 'usb' ? 'Select USB Drive Folder' : 'Select Export Folder',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const resolved = path.resolve(res.filePaths[0]);
    approvedOutputPaths.add(resolved);
    return resolved;
  });

  ipcMain.handle('viara:media-start-export', async (event, payload: DesktopMediaExportRequest) => {
    assertTrustedIpcSender(event);
    const creds = risManager.getMainProcessCredentials();
    if (!creds) throw new Error('Active VIARA RIS desktop session is required for medical media export');
    if (payload.targetMode !== 'disc') {
      const resolvedOut = payload.outputPath ? path.resolve(payload.outputPath) : '';
      if (!resolvedOut || !approvedOutputPaths.has(resolvedOut)) {
        throw new Error('Export output path must be explicitly chosen in a native OS dialog');
      }
    }
    const portableDirCandidates = [
      path.join(process.resourcesPath || '', 'portable-viewer'),
      path.resolve(__dirname, '../../../portable-viewer-dist'),
    ];
    const portableViewerSourceDir = portableDirCandidates.find((d) => fs.existsSync(path.join(d, 'index.html'))) || null;
    return burnJobManager.executeExportJob({
      serverOrigin: creds.serverOrigin,
      authBearerToken: creds.viewerToken,
      examId: payload.examId || creds.examId,
      patientId: risManager.getPublicSession()?.patientIdentity?.patientId,
      studyInstanceUids: payload.studyInstanceUids,
      selectedSeriesUids: payload.selectedSeriesUids,
      mediaType: payload.mediaType,
      targetMode: payload.targetMode,
      driveId: payload.driveId,
      writeSpeed: payload.writeSpeed,
      outputPath: payload.outputPath,
      copies: payload.copies,
      includePortableViewer: payload.includePortableViewer,
      includePdfReport: payload.includePdfReport,
      verifyAfterBurn: payload.verifyAfterBurn,
      deidentifyForTeaching: payload.deidentifyForTeaching,
      confirmIdentifiablePhi: payload.confirmIdentifiablePhi,
      portableViewerSourceDir,
      parentJobId: payload.parentJobId,
    });
  });

  ipcMain.handle('viara:media-cancel-export', (event, localJobId: string) => {
    assertTrustedIpcSender(event);
    return burnJobManager.cancelJob(String(localJobId || ''));
  });

  ipcMain.handle('viara:media-list-jobs', (event) => {
    assertTrustedIpcSender(event);
    return burnJobManager.listJobs();
  });

  ipcMain.handle('viara:media-eject-drive', async (event, driveId: string) => {
    assertTrustedIpcSender(event);
    await discBurner.ejectRecorder(String(driveId || ''));
    return true;
  });
}

function createWindow(): void {
  const safeBounds = clampWindowBoundsToDisplays(prefs.windowBounds);
  const windowIcon = path.join(__dirname, '..', 'build', 'icon.png');
  mainWindow = new BrowserWindow({
    width: safeBounds.width,
    height: safeBounds.height,
    x: safeBounds.x,
    y: safeBounds.y,
    minWidth: 1024,
    minHeight: 680,
    title: 'VIARA Desktop Workstation',
    ...(fs.existsSync(windowIcon) ? { icon: windowIcon } : {}),
    backgroundColor: '#06100d',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  mainWindow.setMenuBarVisibility(false);
  if (prefs.windowBounds.isMaximized) {
    mainWindow.maximize();
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.on('close', () => {
    if (!mainWindow) return;
    const isMaximized = mainWindow.isMaximized();
    const b = isMaximized ? mainWindow.getNormalBounds() : mainWindow.getBounds();
    prefs = {
      ...prefs,
      windowBounds: { width: b.width, height: b.height, x: b.x, y: b.y, isMaximized },
    };
    persistPrefs();
  });

  const wc = mainWindow.webContents;
  wc.on('console-message', (_e, level, message, line, sourceId) => {
    console.log(`[renderer:${level}] ${message} (${sourceId}:${line})`);
    if (level === 3) pageErrors.push(`console-error: ${message}`);
  });
  wc.on('render-process-gone', (_e, details) => {
    pageErrors.push(`render-process-gone: ${details.reason}`);
    console.log('[renderer:render-process-gone]', details.reason);
  });
  wc.on('did-fail-load', (_e, code, desc, url) => {
    console.log(`[renderer:did-fail-load] ${code} ${desc} ${url}`);
    pageErrors.push(`did-fail-load ${code} ${desc}`);
  });
  wc.on('did-finish-load', () => {
    log('viewer page finished loading:', viewerSource);
    if (pendingProtocolUrl) {
      const target = pendingProtocolUrl;
      pendingProtocolUrl = null;
      dispatchProtocolLaunch(target);
    }
  });

  const url = viewerUrl();
  loadedViewerUrl = url;
  log('loading viewer from:', url);

  wc.setWindowOpenHandler(({ url: requestedUrl }) => {
    const decision = decideWindowOpen(requestedUrl);
    if (decision.action === 'allow-external') {
      void shell.openExternal(decision.url);
    } else {
      log('window.open denied:', requestedUrl);
    }
    return { action: 'deny' };
  });
  wc.on('will-navigate', (event, targetUrl) => {
    if (!decideNavigation(targetUrl, url)) {
      event.preventDefault();
      log('navigation denied:', targetUrl);
    }
  });
  wc.on('will-attach-webview', (event) => {
    if (decideWebviewAttach() === 'deny') event.preventDefault();
    log('webview attach denied');
  });

  void mainWindow.loadURL(url);
  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
    log('window ready-to-show');
    if (IS_SMOKE_TEST) void runSmokeTest();
  });
}

async function runSmokeTest(): Promise<void> {
  const deadline = Date.now() + 30_000;
  let mounted = false;
  let readyText = '';
  while (Date.now() < deadline) {
    try {
      const probe = await mainWindow?.webContents.executeJavaScript(
        `(() => {
          const root = document.getElementById('root');
          return {
            rootChildren: root ? root.children.length : -1,
            bodyText: document.body ? document.body.innerText.slice(0, 2000) : '',
            title: document.title,
          };
        })()`,
        true,
      );
      readyText = String(probe?.bodyText ?? '');
      if (
        typeof probe?.rootChildren === 'number' &&
        probe.rootChildren > 0 &&
        readyText.includes('Viewer ready')
      ) {
        mounted = true;
        break;
      }
    } catch (err) {
      log('smoke probe error:', err);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }

  const ipcProbes: Record<string, string> = {};
  const probeTargets: Array<[string, string]> = [
    ['etc-passwd', '/etc/passwd'],
    ['relative-path', 'relative/path.dcm'],
    ['dotfile-ssh-key', `${process.env.HOME ?? process.env.USERPROFILE ?? '/root'}/.ssh/id_ed25519`],
  ];
  for (const [name, target] of probeTargets) {
    try {
      const outcome = await mainWindow?.webContents.executeJavaScript(
        `window.viaraDesktop.readDicomFile(${JSON.stringify(target)}).then(() => 'ALLOWED', (e) => 'REJECTED: ' + (e && e.message ? e.message : String(e)))`,
        true,
      );
      ipcProbes[name] = String(outcome);
    } catch (err) {
      ipcProbes[name] = `PROBE-ERROR: ${err instanceof Error ? err.message : String(err)}`;
    }
  }
  const ipcProbesAllRejected = Object.values(ipcProbes).every((v) => v.startsWith('REJECTED'));

  const navigationProbes: Record<string, string> = {};
  try {
    const opened = await mainWindow?.webContents.executeJavaScript(
      `window.open('https://example.com', '_blank') === null ? 'DENIED-null' : 'ALLOWED'`,
      true,
    );
    navigationProbes['window-open-external'] = String(opened);
  } catch (err) {
    navigationProbes['window-open-external'] = `PROBE-ERROR: ${err instanceof Error ? err.message : String(err)}`;
  }
  try {
    await mainWindow?.webContents.executeJavaScript(
      `(() => { try { window.location.href = 'https://example.com/'; } catch (e) {} return true; })()`,
      true,
    );
    await new Promise((r) => setTimeout(r, 1000));
    const afterUrl = mainWindow?.webContents.getURL() ?? '';
    navigationProbes['location-href-external'] = afterUrl.includes('mode=desktop')
      ? 'DENIED-stayed-on-viewer'
      : `NAVIGATED-AWAY: ${afterUrl}`;
  } catch (err) {
    navigationProbes['location-href-external'] = `PROBE-ERROR: ${err instanceof Error ? err.message : String(err)}`;
  }
  const navigationProbesAllDenied = Object.values(navigationProbes).every((v) =>
    v.startsWith('DENIED'),
  );

  const result = {
    check: 'desktop-shell-mount',
    viewerSource,
    mounted,
    pageErrors,
    readyTextIncludesViewerReady: readyText.includes('Viewer ready'),
    modeFlagInUrl: mainWindow?.webContents.getURL().includes('mode=desktop') ?? false,
    preloadBridgePresent: await mainWindow?.webContents
      .executeJavaScript(`typeof window.viaraDesktop !== 'undefined'`, true)
      .catch(() => false),
    protocolRegistered,
    ipcAbuseProbes: ipcProbes,
    ipcAbuseProbesAllRejected: ipcProbesAllRejected,
    navigationProbes,
    navigationProbesAllDenied,
  };
  console.log(`DESKTOP_SMOKE_TEST_RESULT ${JSON.stringify(result)}`);
  persistPrefs();
  app.exit(mounted && pageErrors.length === 0 && ipcProbesAllRejected && navigationProbesAllDenied ? 0 : 1);
}

async function main(): Promise<void> {
  // Single-instance lock (skip only for isolated parallel smoke tests if explicitly disabled)
  const gotLock = IS_SMOKE_TEST ? true : app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
    return;
  }

  app.on('second-instance', (_event, commandLine) => {
    const incomingUrl = extractProtocolUrlFromArgv(commandLine);
    focusMainWindow();
    if (incomingUrl) {
      dispatchProtocolLaunch(incomingUrl);
    }
  });

  app.on('open-url', (event, url) => {
    event.preventDefault();
    if (mainWindow && !mainWindow.isDestroyed() && loadedViewerUrl) {
      dispatchProtocolLaunch(url);
    } else {
      pendingProtocolUrl = url;
    }
  });

  log(`starting VIARA Desktop Workstation ${APP_VERSION}`);
  log(`preferences file: ${preferencesFilePath(app.getPath('userData'))}`);
  log(`Electron ${process.versions.electron} / Chrome ${process.versions.chrome}`);

  await app.whenReady();
  installSecurityPolicies();
  registerProtocolClient();
  registerIpc();
  buildMenu();
  createWindow();

  app.on('before-quit', () => {
    risManager.dispose();
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}

void main().catch((err: unknown) => {
  console.error('[viara-desktop] fatal:', err);
  app.exit(1);
});
