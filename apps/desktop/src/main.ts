/**
 * Main process — VIARA Desktop Workstation (M3).
 *
 * A thin native shell around the SHARED viewer core. It does NOT fork,
 * copy, or rebuild the viewer source: it loads the viewer's production
 * build (`apps/viewer/dist`, copied at pack time to `viewer-dist/` —
 * see scripts/copy-viewer-dist.mjs) or, in dev, the viewer dev server.
 * The viewer's `events` polyfill alias, Cornerstone workers, and WASM
 * decoders therefore travel unchanged.
 *
 * What this shell adds:
 *  - a BrowserWindow + application menu (File > Open DICOM files/folder)
 *  - native file/folder dialogs + main-process file reads (IPC)
 *  - preferences persisted to the OS user-data dir (not browser storage)
 *  - a `?mode=desktop` flag on the loaded URL + `window.viaraDesktop`
 *    (preload) so the viewer can later branch on desktop mode
 *  - NO auto-update (B-16: the inert updater stub was removed; updates
 *    are manual — see docs/delivery/upgrade-rollback.md)
 *
 * Security posture: `nodeIntegration: false`, `contextIsolation: true`,
 * `sandbox: true`, no remote content is ever loaded (dev-server is
 * localhost only), and the preload exposes a minimal API. The renderer
 * never gets Node. Navigation is deny-by-default (A6-03): new windows
 * are denied in-app (allow-listed https origins open in the system
 * browser instead), in-page navigation is allowed only back to the
 * viewer document itself, and webviews are never attached — see
 * navigationPolicy.ts. The `viara:read-dicom-file` IPC channel is validated
 * in `dicomPathValidation.ts` (B-04): only dialog-chosen DICOM files
 * (extension + DICM magic + 1 GiB cap, no symlinks, no dotfiles, no
 * sensitive dot-directories — A6-07) are readable — a renderer
 * compromise cannot turn it into an arbitrary local file read.
 *
 * NOT for diagnostic use — same status as the viewer
 * (ENGINEERING_PROTOTYPE).
 */
import { app, BrowserWindow, dialog, ipcMain, Menu, shell } from 'electron';
import * as fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import * as path from 'node:path';

// NOTE: this VM runs as root, and Chromium refuses to start as root
// with its sandbox on. The `--no-sandbox` switch must reach Electron
// before its JS runs, so it cannot be set from this file — use the
// `ELECTRON_DISABLE_SANDBOX=1` env var (see the `smoke` npm script)
// or launch with `electron --no-sandbox`. Normal user installs,
// including the user's Windows machine, need neither.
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
} from './navigationPolicy';
import type { AppInfo } from './preload-api';

const APP_VERSION = app.getVersion();
const IS_DEV_SERVER =
  process.argv.includes('--dev') || process.env.VIARA_VIEWER_DEV === '1';
const IS_SMOKE_TEST =
  process.argv.includes('--smoke-test') ||
  process.env.VIARA_DESKTOP_SMOKE_TEST === '1';
const VIEWER_DEV_URL = 'http://localhost:5173/?mode=desktop';

/**
 * Paths the user chose in a native open dialog this session
 * (normalised). `viara:read-dicom-file` only serves members of this
 * set (B-04): the renderer cannot invent paths to read. Populated by
 * the dialog handlers below; never persisted.
 */
const authStore = new ImportAuthorizationStore();

let mainWindow: BrowserWindow | null = null;
let prefs: DesktopPreferences = loadPreferences(app.getPath('userData'));
let viewerSource: AppInfo['viewerSource'] = IS_DEV_SERVER
  ? 'dev-server'
  : 'viewer-dist';
/** Renderer page errors seen since launch (smoke-test reporting). */
const pageErrors: string[] = [];

function log(...args: unknown[]): void {
  // Plain stdout logging; the shell has no log file yet.
  console.log('[viara-desktop]', ...args);
}

/** Resolve the viewer build to load. Packaged: the `viewer-dist`
 * extraResource copied at pack time. Dev (unpacked): the real
 * `apps/viewer/dist` next to this app. Throws when missing. */
function resolveViewerDistDir(): string {
  const packaged = path.join(process.resourcesPath, 'viewer-dist');
  if (app.isPackaged && fs.existsSync(path.join(packaged, 'index.html'))) {
    return packaged;
  }
  const dev = path.resolve(__dirname, '..', '..', 'viewer', 'dist');
  if (fs.existsSync(path.join(dev, 'index.html'))) return dev;
  // Packaged fallback: resourcesPath copy even if the first check was
  // skipped (e.g. asar layout differences).
  if (fs.existsSync(path.join(packaged, 'index.html'))) return packaged;
  throw new Error(
    `Viewer build not found. Looked in ${packaged} and ${dev}. ` +
      `Run 'npm run copy-viewer-dist' (packaged) or 'npm run build' in apps/viewer (dev).`,
  );
}

function viewerUrl(): string {
  if (IS_DEV_SERVER) return VIEWER_DEV_URL;
  const dir = resolveViewerDistDir();
  // `?mode=desktop` is the mode flag the shell forces. The viewer
  // consumes it at startup (lib/modes.ts: URL `?mode=` first) and
  // resolves the desktop mode from it. Unknown query params are
  // ignored by the viewer's launch parser.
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
        { role: 'quit' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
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
                'Standalone DICOM viewer shell around the shared VIARA viewer.\n' +
                'ENGINEERING PROTOTYPE — not for diagnostic use.',
            });
          },
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function registerIpc(): void {
  ipcMain.handle('viara:open-dicom-files', async (): Promise<string[]> => {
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
    for (const p of res.filePaths) {
      rememberOpenedPath(p);
    }
    return res.filePaths;
  });

  ipcMain.handle('viara:open-dicom-folder', async (): Promise<string | null> => {
    const res = await dialog.showOpenDialog({
      title: 'Open DICOM folder',
      defaultPath: prefs.lastDirectory ?? undefined,
      properties: ['openDirectory'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    rememberOpenedPath(res.filePaths[0]);
    return res.filePaths[0];
  });

  ipcMain.handle(
    'viara:open-dicom-folder-files',
    async () => {
      const res = await dialog.showOpenDialog({
        title: 'Open DICOM folder',
        defaultPath: prefs.lastDirectory ?? undefined,
        properties: ['openDirectory'],
      });
      if (res.canceled || res.filePaths.length === 0) return null;
      authStore.pruneExpired();
      const enumerated = await enumerateDicomFolder(res.filePaths[0]);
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
    },
  );

  ipcMain.handle(
    'viara:revoke-import-grant',
    (_event, grantId: unknown): boolean => {
      if (typeof grantId !== 'string' || grantId.length === 0) return false;
      return authStore.revokeGrant(grantId);
    },
  );

  ipcMain.handle(
    'viara:read-dicom-file',
    async (_event, filePath: unknown): Promise<Uint8Array> => {
      // B-04 / SEC-05 / F-014 / NEW-V4-08: scoped root-bound, TTL-limited,
      // single-handle validation + read.
      return readValidatedDicomFile(filePath, {
        authorizationStore: authStore,
      });
    },
  );

  ipcMain.handle('viara:get-preferences', (): DesktopPreferences => prefs);

  ipcMain.handle(
    'viara:set-preferences',
    (_event, next: unknown): DesktopPreferences => {
      prefs = coercePreferences(next);
      persistPrefs();
      return prefs;
    },
  );

  ipcMain.handle('viara:get-app-info', (): AppInfo => ({
    appVersion: APP_VERSION,
    electronVersion: process.versions.electron ?? '',
    chromeVersion: process.versions.chrome ?? '',
    nodeVersion: process.versions.node ?? '',
    viewerSource,
    mode: 'desktop',
  }));
}

/**
 * Auto-update: REMOVED (B-16, 2026-12-01). The inert `electron-updater`
 * stub was deleted rather than wired: there is no update server, feed,
 * or signing key for this project, and an unwired stub invites the
 * false claim that auto-update works. Updates are MANUAL — see
 * docs/delivery/upgrade-rollback.md (download the new installer /
 * AppImage / .deb, install over the old version, preferences in the
 * OS user-data dir are preserved). If a feed is ever provisioned,
 * re-add electron-updater + a feed URL + opt-in behind a real test.
 */

function createWindow(): void {
  const bounds = prefs.windowBounds;
  const windowIcon = path.join(__dirname, '..', 'build', 'icon.png');
  mainWindow = new BrowserWindow({
    width: bounds.width,
    height: bounds.height,
    x: bounds.x,
    y: bounds.y,
    title: 'VIARA Desktop Workstation',
    ...(fs.existsSync(windowIcon) ? { icon: windowIcon } : {}),
    backgroundColor: '#06100d',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      // No Node in the renderer. The only bridge is the preload's
      // context-isolated `window.viaraDesktop` API.
      nodeIntegration: false,
      contextIsolation: true,
      // B-04 / SEC-05: sandboxed renderer (Electron default
      // recommendation). The preload only uses contextBridge /
      // ipcRenderer plus process.platform/versions, all available in
      // a sandboxed preload; the smoke test proves the bridge still
      // works (preloadBridgePresent). A renderer compromise no longer
      // has a Node-capable context to escalate from.
      sandbox: true,
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  mainWindow.setMenuBarVisibility(false);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // Persist window bounds on close (shell preference, not viewer data).
  mainWindow.on('close', () => {
    if (!mainWindow) return;
    const b = mainWindow.getBounds();
    prefs = { ...prefs, windowBounds: { width: b.width, height: b.height, x: b.x, y: b.y } };
    persistPrefs();
  });

  const wc = mainWindow.webContents;
  // Forward renderer console output so a headless smoke run can see
  // what the viewer did (and whether it errored). Uncaught renderer
  // exceptions surface here as error-level console messages; there is
  // no separate WebContents 'page-error' event in Electron 45.
  // NOTE: this uses the positional-arguments form, which Electron 45
  // logs a deprecation warning for at runtime (the event-object form
  // is not what this version's bundled types resolve to). It works;
  // revisit when upgrading Electron.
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
  });

  const url = viewerUrl();
  log('loading viewer from:', url);
  // A6-03: navigation / new-window policy — deny by default. A new
  // window never opens in-app (an allow-listed https origin opens in
  // the system browser instead — the list is empty today, so every
  // window.open is denied); in-page navigation is allowed only back
  // to the viewer document itself; webviews are never attached. Without
  // these handlers a future link would load untrusted web content in
  // the app window WITH the preload bridge attached.
  wc.setWindowOpenHandler(({ url: requestedUrl }) => {
    const decision = decideWindowOpen(requestedUrl);
    if (decision.action === 'allow-external') {
      log('opening externally (allow-listed):', decision.url);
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

/**
 * Smoke test (VIARA_DESKTOP_SMOKE_TEST=1 or --smoke-test): after the
 * window shows, wait for the viewer to mount, probe the DOM for the
 * mount signal ('Viewer ready' + a populated #root), print one JSON
 * result line, and quit. Exit code 0 only when the viewer mounted
 * with no page errors. This is the mount-check for the desktop shell
 * loading the real viewer build.
 */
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
  // B-04 live IPC probes: from the (sandboxed) renderer, attempt the
  // reads a compromised renderer would try. Every one must be
  // REJECTED by the main-process validation — an ALLOWED result fails
  // the smoke test. The valid DICOM path is deliberately NOT
  // dialog-chosen, so it must be refused by the allow-list too.
  const ipcProbes: Record<string, string> = {};
  const probeTargets: Array<[string, string]> = [
    ['etc-passwd', '/etc/passwd'],
    ['relative-path', 'relative/path.dcm'],
    ['dotfile-ssh-key', `${process.env.HOME ?? '/root'}/.ssh/id_ed25519`],
  ];
  const datasetProbe = path.resolve(
    __dirname,
    '..',
    '..',
    '..',
    'datasets',
    'synthetic-large-series',
    'LARGE-0001.dcm',
  );
  if (fs.existsSync(datasetProbe)) {
    probeTargets.push(['valid-dicom-not-dialog-chosen', datasetProbe]);
  }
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
  const ipcProbesAllRejected = Object.values(ipcProbes).every((v) =>
    v.startsWith('REJECTED'),
  );
  // A6-03 live navigation probes: from the (sandboxed) renderer,
  // window.open to an external URL must return null (denied in-app),
  // and assigning location.href to an external URL must leave the
  // window on the viewer document. These run after the mount check, so
  // a failure here cannot mask a mount failure.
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
      `(() => { try { window.location.href = 'https://example.com/'; } catch (e) { /* denied navigation is the expected outcome */ } return true; })()`,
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
    ipcAbuseProbes: ipcProbes,
    ipcAbuseProbesAllRejected: ipcProbesAllRejected,
    navigationProbes,
    navigationProbesAllDenied,
  };
  console.log(`DESKTOP_SMOKE_TEST_RESULT ${JSON.stringify(result)}`);
  // Persist prefs before exiting: app.exit() skips the window 'close'
  // handler, so without this the smoke run would never prove the
  // preferences write path.
  persistPrefs();
  app.exit(mounted && pageErrors.length === 0 && ipcProbesAllRejected && navigationProbesAllDenied ? 0 : 1);
}

async function main(): Promise<void> {
  log(`starting VIARA Desktop Workstation ${APP_VERSION}`);
  log(`preferences file: ${preferencesFilePath(app.getPath('userData'))}`);
  log(`Electron ${process.versions.electron} / Chrome ${process.versions.chrome}`);
  await app.whenReady();
  registerIpc();
  buildMenu();
  createWindow();
  // No auto-update: the updater stub was removed (B-16) — updates are
  // manual, see docs/delivery/upgrade-rollback.md.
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
