#!/usr/bin/env node
/**
 * Three-mode phase headless check — Web entry state (M2) + Patient Viewer (M4).
 *
 * Serves apps/viewer/dist on :4173 and drives headless Chromium (same
 * conventions as tests/headless/milestone-c-check.mjs: python http.server,
 * playwright-core, findChromium candidates, check() PASS/FAIL reporting,
 * non-zero exit on any failure).
 *
 * ------------------------------------------------------------------
 * WIRING CONTRACT — the coordinator must have wired ALL of this into
 * App.tsx / main.tsx before this script can pass. The script is
 * written to FAIL CLEARLY (not silently pass) when any piece is absent:
 *
 *  - Mode flag: `?mode=patient` (default `web`). The app root renders
 *    `data-mode="web" | "desktop" | "patient"` and a `.mode-label`
 *    element whose text is the modes.ts MODE_LABELS value:
 *    "VIARA Web Viewer" (web), "VIARA Desktop Workstation" (desktop)
 *    or "VIARA Patient Viewer" (patient). Resolve the mode with
 *    `resolveMode({ urlParam })` from lib/modes.ts (precedence: URL
 *    param > runtime config > build default > 'web').
 *    MISSING data-mode / mode-label => M-a FAILs with "mode wiring absent".
 *  - Entry timing (lib/entryTiming.ts): main.tsx imports it first,
 *    App calls recordMount() + publishEntryTiming() on first ready, so
 *    `window.__viaraEntryTiming` exists with numeric fields.
 *    MISSING key => M-d FAILs with "entry timing not wired".
 *  - EntryState (components/EntryState.tsx): App renders it for launch
 *    errors (data-testid="entry-error", code shown in
 *    data-testid="entry-error-code"). MISSING => M-e FAILs.
 *  - PatientView (components/PatientView.tsx): App renders it instead
 *    of the web shell when mode === 'patient', with the bilingual
 *    controls, the measure attempt surface
 *    (data-testid="patient-attempt-measure"), the visible refusal
 *    (data-testid="patient-refusal"), and the scope refusal
 *    (data-testid="patient-scope-refusal"). MISSING => M-b / M-c FAIL.
 *  - Patient scope gate: a `?mode=patient` launch whose scope lists
 *    more than one StudyInstanceUID must be refused before anything
 *    loads. The launch below uses a dummy opaque token
 *    ("modes-check-token") — parseLaunch accepts any non-empty token
 *    with no verifiable expiry, so no real VIARA token is needed.
 *  - Patient launch auto-fetch (lib/launchFetch.ts, coordinator
 *    integration): a single-study `?mode=patient` launch loads its
 *    study over DICOMweb from the mock server on :8043. The gateway
 *    origin is declared in the served dist copy's config.json
 *    (Wave 1 / A6-01: a launched session resolves its gateway origin
 *    from config.json only — a stored base URL is never used for a
 *    launch, so the harness must NOT pre-seed one into
 *    sessionStorage; the patient has no settings panel to type one).
 *    MISSING fetch => M-g FAILs (no frames, or patient-load-error).
 *    M-g also asserts NOTHING was persisted for the patient study
 *    (no IndexedDB record in `viara-viewer`/`study-data`, no
 *    `viara.viewer.persistence.v1:*` localStorage keys).
 *
 * Usage: node tests/headless/modes-check.mjs [--keep-servers]
 *   Requires a production build first: cd apps/viewer && npm run build
 *   Exits non-zero if any check fails. Screenshot -> artifacts/validation/modes-check.png
 *   25 checks: M-a(2) M-d(1) M-b(7) M-c(2) M-e(1) M-f(2) M-g(7) M-0(3).
 */
import { spawn, execSync, execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const VIEWER = path.join(ROOT, 'apps/viewer');
const DIST = path.join(VIEWER, 'dist');
const ARTIFACTS = path.join(ROOT, 'artifacts/validation');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'viara-modes-'));

const KEEP_SERVERS = process.argv.includes('--keep-servers');

const results = [];
function check(name, ok, actual) {
  results.push({ name, ok: !!ok, actual: String(actual ?? '') });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  :: ${actual ?? ''}`);
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function startServer(cmd, args, cwd) {
  const child = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  return child;
}
async function waitForHttp(url, tries = 40) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return true;
    } catch { /* not up yet */ }
    await sleep(500);
  }
  return false;
}
function findChromium() {
  const candidates = [
    // NOTE: /opt/meta-chromium/chrome refuses headless Playwright launches
    // ("Hatch WebGL domain policy is required for browser startup"), so it
    // is deliberately NOT in this list (same as milestone-c-check.mjs).
    path.join(os.homedir(), '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome'),
    path.join(os.homedir(), '.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'),
  ];
  for (const c of candidates) if (fs.existsSync(c)) return c;
  return undefined;
}

if (!fs.existsSync(path.join(DIST, 'index.html'))) {
  console.error(`FAIL  dist missing: ${DIST}/index.html not found — run "cd apps/viewer && npm run build" first.`);
  process.exit(1);
}

// Preflight: free :4173 and :8043 (same convention as milestone-c-check.mjs).
if (process.platform !== 'win32') {
  try { execSync('fuser -k 4173/tcp 8043/tcp 2>/dev/null || true'); } catch { /* nothing listening */ }
}
await sleep(500);

// Wave 1 / A6-01: serve a COPY of dist whose config.json declares the
// mock gateway origin (http://127.0.0.1:8043). A launched session
// resolves its gateway origin from config.json only; the shipped
// dist's config.json carries no base URL, and a stored base URL must
// never be used for a launch. viewerMode stays 'web' — ?mode=
// overrides it per leg (M-a expects the default mount to be web).
const SERVED_DIST = path.join(TMP, 'served-dist');
fs.cpSync(DIST, SERVED_DIST, { recursive: true });
fs.writeFileSync(
  path.join(SERVED_DIST, 'config.json'),
  JSON.stringify({ dicomwebBaseUrl: 'http://127.0.0.1:8043', launchOriginAllowList: [], viewerMode: 'web' }),
);
console.log('served dist copy with test config.json (gateway origin 127.0.0.1:8043)');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
};
const distHttpServer = http.createServer((req, res) => {
  const reqPath = decodeURIComponent((req.url ?? '/').split('?')[0]);
  const cleanRel = (reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, ''));
  const filePath = path.resolve(SERVED_DIST, cleanRel);
  if (!filePath.startsWith(SERVED_DIST) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404).end('Not found');
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
});
await new Promise((resolve) => distHttpServer.listen(4173, '127.0.0.1', resolve));
const distServer = { kill: () => { try { distHttpServer.close(); } catch { /* ignore */ } } };
const mockServer = startServer('node', [path.join(VIEWER, 'tests/mock-dicomweb-server.mjs'), '8043'], ROOT);

let browser;
try {
  if (!(await waitForHttp('http://localhost:4173/'))) throw new Error('dist server did not come up');
  if (!(await waitForHttp('http://localhost:8043/studies'))) throw new Error('mock DICOMweb server did not come up');
  console.log('servers up: dist :4173, mock DICOMweb :8043');

  const executablePath = findChromium();
  console.log('chromium:', executablePath ?? '(playwright default)');
  browser = await chromium.launch({
    executablePath,
    args: ['--no-sandbox', '--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader'],
  });
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  const failedRequests = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('requestfailed', (r) => failedRequests.push(`${r.url()} ${r.failure()?.errorText ?? ''}`));
  page.on('response', (r) => { if (r.status() >= 400) failedRequests.push(`${r.url()} HTTP ${r.status()}`); });

  const modeOf = () => page.locator('[data-mode]').first().getAttribute('data-mode');
  const modeLabelText = () => page.locator('.mode-label').first().innerText().catch(() => '');

  // ---- (a) default mount is web mode ----------------------------------
  // AUD-18: ?debug=1 so the entry-timing debug handle is exposed for M-d.
  await page.goto('http://localhost:4173/?debug=1', { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  const defaultMode = await modeOf().catch(() => null);
  check(
    'M-a default mount is web mode (data-mode="web")',
    defaultMode === 'web',
    defaultMode === null
      ? 'MODE WIRING ABSENT: no [data-mode] element on mount — coordinator has not wired the mode flag into App.tsx'
      : `data-mode="${defaultMode}"`,
  );
  const defaultLabel = await modeLabelText();
  check(
    'M-a mode label visible ("Web Viewer")',
    defaultLabel.includes('Web Viewer'),
    defaultLabel === '' ? 'MODE WIRING ABSENT: no .mode-label element — coordinator has not wired the mode label' : defaultLabel,
  );

  // ---- (d) first-render timing is recorded -----------------------------
  const timing = await page.evaluate(() => {
    const w = window;
    return w.__viaraEntryTiming ?? null;
  });
  const timingOk =
    timing !== null &&
    typeof timing.moduleInitMs === 'number' &&
    Number.isFinite(timing.moduleInitMs) &&
    (timing.timeToMountMs === undefined ||
      (typeof timing.timeToMountMs === 'number' && Number.isFinite(timing.timeToMountMs) && timing.timeToMountMs >= 0 && timing.timeToMountMs < 60000)) &&
    // PERF-002: the derived time-to-first-paint must never be
    // negative — the shell paint predates module init, so the field
    // is omitted in that case (entryTiming.ts), never negative.
    (timing.timeToFirstPaintMs === undefined ||
      (typeof timing.timeToFirstPaintMs === 'number' && Number.isFinite(timing.timeToFirstPaintMs) && timing.timeToFirstPaintMs >= 0));
  check(
    'M-d first-render timing recorded (window.__viaraEntryTiming)',
    timingOk,
    timing === null
      ? 'ENTRY TIMING NOT WIRED: window.__viaraEntryTiming is absent — main.tsx/App.tsx have not wired lib/entryTiming.ts (recordMount + publishEntryTiming)'
      : `moduleInitMs=${Number(timing.moduleInitMs).toFixed(1)}ms timeToMountMs=${timing.timeToMountMs === undefined ? 'n/a' : `${Number(timing.timeToMountMs).toFixed(1)}ms`} firstPaintMs=${timing.firstPaintMs === undefined ? 'n/a' : `${Number(timing.firstPaintMs).toFixed(1)}ms`}`,
  );

  // ---- (b) patient mode: simplified shell + refused measurement --------
  await page.goto('http://localhost:4173/?mode=patient', { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  const patientMode = await modeOf().catch(() => null);
  check(
    'M-b ?mode=patient mounts patient mode (data-mode="patient")',
    patientMode === 'patient',
    patientMode === null
      ? 'MODE WIRING ABSENT: no [data-mode] element in patient mode — coordinator has not wired ?mode=patient'
      : `data-mode="${patientMode}"`,
  );
  const patientLabel = await modeLabelText();
  check(
    'M-b patient mode label visible ("Patient Viewer")',
    patientLabel.includes('Patient Viewer'),
    patientLabel === '' ? 'no .mode-label element in patient mode' : patientLabel,
  );
  const patientBody = await page.locator('[data-testid="patient-view"]').innerText().catch(() => '');
  const shellLabels = ['التالي / Next', 'تكبير / Zoom', 'السطوع / Brightness', 'الصور الرئيسية / Key images', 'التقرير / Report'];
  const missingLabels = shellLabels.filter((l) => !patientBody.includes(l));
  check(
    'M-b patient shell shows bilingual controls (Next / Zoom / Brightness / Key images / Report)',
    patientBody !== '' && missingLabels.length === 0,
    patientBody === ''
      ? 'PATIENT VIEW NOT WIRED: no [data-testid="patient-view"] — coordinator has not rendered PatientView for ?mode=patient'
      : missingLabels.length ? `missing: ${missingLabels.join(', ')}` : 'all 5 bilingual labels present',
  );
  // Restricted controls must NOT exist as working controls: no
  // segmentation / registration / comparison / export UI in patient mode.
  const forbidden = ['Segmentation', 'Registration', 'Compare studies', 'Export PNG', 'Export JSON'];
  const presentForbidden = [];
  for (const name of forbidden) {
    const n = await page.getByRole('button', { name, exact: false }).count();
    if (n > 0) presentForbidden.push(`${name} (x${n})`);
  }
  check(
    'M-b no segmentation / registration / comparison / export controls in patient mode',
    presentForbidden.length === 0,
    presentForbidden.length ? `present: ${presentForbidden.join(', ')}` : 'none present',
  );
  // Measurement attempt: the attempt surface exists, guard refuses, nothing is created.
  const attemptCount = await page.locator('[data-testid="patient-attempt-measure"]').count();
  check(
    'M-b measure attempt surface exists (patient-attempt-measure)',
    attemptCount === 1,
    attemptCount === 0
      ? 'PATIENT VIEW NOT WIRED: no [data-testid="patient-attempt-measure"] — PatientView attempt surface is absent'
      : `count=${attemptCount}`,
  );
  if (attemptCount === 1) {
    await page.locator('[data-testid="patient-attempt-measure"]').click();
    await page.locator('[data-testid="patient-refusal"]').waitFor({ timeout: 10000 });
    const refusalText = await page.locator('[data-testid="patient-refusal"]').innerText();
    check(
      'M-b measurement attempt is refused (guard message visible)',
      refusalText.includes('not available in Patient Viewer') || refusalText.includes('غير متاح'),
      refusalText.slice(0, 200).replace(/\n/g, ' | '),
    );
  } else {
    check('M-b measurement attempt is refused (guard message visible)', false, 'attempt surface absent — cannot exercise the guard');
  }
  const measureReadouts = await page.locator('.measure-readout').count();
  check(
    'M-b no measurement was created (no .measure-readout after refused attempt)',
    measureReadouts === 0,
    `measure-readout count=${measureReadouts}`,
  );

  // ---- (c) patient mode with a multi-study launch scope is refused ----
  await page.goto(
    'http://localhost:4173/?mode=patient&StudyInstanceUIDs=1.2.3.4,1.2.3.5#viaraToken=modes-check-token',
    { waitUntil: 'domcontentloaded' },
  );
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  const scopeRefusalCount = await page.locator('[data-testid="patient-scope-refusal"]').count();
  let scopeText = '';
  if (scopeRefusalCount > 0) {
    scopeText = await page.locator('[data-testid="patient-scope-refusal"]').innerText();
  }
  check(
    'M-c multi-study patient launch is refused (scope refusal visible)',
    scopeRefusalCount === 1 && scopeText.includes('one study at a time'),
    scopeRefusalCount === 0
      ? 'PATIENT SCOPE GATE NOT WIRED: no [data-testid="patient-scope-refusal"] for a 2-study ?mode=patient launch — coordinator has not wired the PatientView scope check before loading'
      : scopeText.slice(0, 200).replace(/\n/g, ' | '),
  );
  const viewportCount = await page.locator('.viewport-element').count();
  check(
    'M-c multi-study patient launch loads nothing (no viewport element)',
    viewportCount === 0,
    `viewport-element count=${viewportCount}`,
  );

  // ---- entry state: malformed launch shows the launch-error state -----
  await page.goto(
    'http://localhost:4173/?StudyInstanceUIDs=not-a-uid#viaraToken=modes-check-token',
    { waitUntil: 'domcontentloaded' },
  );
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  const entryErrorCount = await page.locator('[data-testid="entry-error"]').count();
  let entryCode = '';
  if (entryErrorCount > 0) {
    entryCode = await page.locator('[data-testid="entry-error-code"]').innerText().catch(() => '');
  }
  check(
    'M-e malformed launch shows the entry error state (malformed-study-uid)',
    entryErrorCount === 1 && entryCode.includes('malformed-study-uid'),
    entryErrorCount === 0
      ? 'ENTRY STATE NOT WIRED: no [data-testid="entry-error"] for a malformed launch — coordinator has not rendered EntryState for launch errors'
      : entryCode,
  );

  // ---- (f) desktop mode flag ---------------------------------------------
  await page.goto('http://localhost:4173/?mode=desktop', { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  const desktopMode = await modeOf().catch(() => null);
  check(
    'M-f ?mode=desktop mounts desktop mode (data-mode="desktop")',
    desktopMode === 'desktop',
    desktopMode === null
      ? 'MODE WIRING ABSENT: no [data-mode] element in desktop mode — coordinator has not wired ?mode=desktop'
      : `data-mode="${desktopMode}"`,
  );
  const desktopLabel = await modeLabelText();
  check(
    'M-f desktop mode label visible ("Desktop Workstation")',
    desktopLabel.includes('Desktop Workstation'),
    desktopLabel === '' ? 'no .mode-label element in desktop mode' : desktopLabel,
  );

  // ---- (g) patient launch auto-fetch: single-study launch loads over DICOMweb ----
  // The mock server on :8043 (unscoped) serves the synthetic CT phantom.
  // The gateway origin comes from the served dist copy's config.json
  // (see the A6-01 note above the dist server): the patient has no
  // settings panel to type one, and a stored base URL must never be
  // used for a launched session.
  const PHANTOM_UID = '1.2.826.0.1.3680043.8.498.38038141909108577931230305512492347028';
  await page.goto(
    `http://localhost:4173/?mode=patient&StudyInstanceUIDs=${PHANTOM_UID}#viaraToken=modes-check-token`,
    { waitUntil: 'domcontentloaded' },
  );
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  // The launched study fetches (QIDO series/instances + WADO) then imports.
  await page.locator('[data-testid="patient-frame-count"]').getByText('من 5').waitFor({ timeout: 60000 });
  const gFrameText = await page.locator('[data-testid="patient-frame-count"]').innerText();
  check(
    'M-g patient launch loads the study over DICOMweb (5 frames)',
    gFrameText.includes('من 5'),
    gFrameText.replace(/\n/g, ' | '),
  );
  // NOTE: count `.viewport-wrap > .viewport-element` (the React element),
  // not `.viewport-element`: Cornerstone copies that class onto its own
  // inner wrapper div, so the plain selector counts 2 per viewport.
  const gViewports = await page.locator('.viewport-wrap > .viewport-element').count();
  check(
    'M-g patient viewport renders (1 viewport element)',
    gViewports === 1,
    `viewport-element count=${gViewports}`,
  );
  const gLoadError = await page.locator('[data-testid="patient-load-error"]').count();
  check(
    'M-g no patient load error',
    gLoadError === 0,
    `patient-load-error count=${gLoadError}`,
  );
  // Navigate to the next frame with the bilingual Next button.
  await page.getByRole('button', { name: 'التالي / Next', exact: false }).click();
  await page.locator('[data-testid="patient-frame-count"]').getByText('الصورة 2 من 5').waitFor({ timeout: 10000 });
  const gFrameText2 = await page.locator('[data-testid="patient-frame-count"]').innerText();
  check(
    'M-g patient navigation moves to frame 2 of 5',
    gFrameText2.includes('الصورة 2 من 5'),
    gFrameText2.replace(/\n/g, ' | '),
  );
  // Frame 3 of 5 is the middle slice — the only frame with markers.
  await page.getByRole('button', { name: 'التالي / Next', exact: false }).click();
  await page.locator('[data-testid="patient-frame-count"]').getByText('الصورة 3 من 5').waitFor({ timeout: 10000 });
  const gFrameText3 = await page.locator('[data-testid="patient-frame-count"]').innerText();
  check(
    'M-g patient navigation moves to frame 3 of 5 (middle slice)',
    gFrameText3.includes('الصورة 3 من 5'),
    gFrameText3.replace(/\n/g, ' | '),
  );
  // Real pixels, not a black canvas: the phantom's two HU-76 markers on
  // the MIDDLE slice (image coords A (col 78, row 128), B (col 178, row
  // 128), 256x256 image fitted into the element). Positions are computed
  // from the element's live bounding box, so the check is layout-proof.
  // NOTE: only frame 3 of 5 (IM-0003) carries markers — frames 1/2/4/5
  // are legitimately all-background (verified with pydicom), so the
  // probe runs here, on frame 3, not on the frame the study opens on.
  await sleep(500); // let the frame-3 render settle before screenshotting
  const gMarkerXY = await page.evaluate(() => {
    const el = document.querySelector('.viewport-wrap > .viewport-element');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const scale = Math.min(r.width, r.height) / 256;
    const ox = (r.width - 256 * scale) / 2;
    const oy = (r.height - 256 * scale) / 2;
    return { ax: ox + 78 * scale, ay: oy + 128 * scale, bx: ox + 178 * scale, by: oy + 128 * scale, w: r.width, h: r.height };
  });
  let gPixels = { ok: false, out: 'no viewport element for pixel probe' };
  if (gMarkerXY && gMarkerXY.h > 0) {
    const shot = path.join(TMP, 'patient-viewport.png');
    await page.locator('.viewport-wrap > .viewport-element').first().screenshot({ path: shot });
    gPixels = await new Promise((resolve) => {
      execFile(
        process.platform === 'win32' ? 'python' : 'python3',
        [
          path.join(__dirname, 'png_markers_bright.py'), shot,
          String(gMarkerXY.ax), String(gMarkerXY.ay),
          String(gMarkerXY.bx), String(gMarkerXY.by),
          '15', '20', '10',
        ],
        (err, stdout) => resolve({ ok: !err, out: (stdout || '').trim() || String(err ?? '') }),
      );
    });
  }
  check(
    'M-g patient viewport renders real phantom pixels (HU-76 markers visible)',
    gPixels.ok,
    gMarkerXY ? `element ${Math.round(gMarkerXY.w)}x${Math.round(gMarkerXY.h)} :: ${gPixels.out}` : gPixels.out,
  );
  // No persistence: nothing written for the patient study (IndexedDB + localStorage).
  const gPersistence = await page.evaluate(async (uid) => {
    const lsKeys = Object.keys(localStorage).filter((k) => k.startsWith('viara.viewer.persistence.v1:'));
    let idbRecord = 'indexeddb-unavailable';
    try {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('viara-viewer', 1);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      if (db.objectStoreNames.contains('study-data')) {
        const rec = await new Promise((resolve, reject) => {
          const tx = db.transaction('study-data', 'readonly');
          const rq = tx.objectStore('study-data').get(uid);
          rq.onsuccess = () => resolve(rq.result ?? null);
          rq.onerror = () => reject(rq.error);
        });
        idbRecord = rec === null ? 'absent' : 'PRESENT';
      } else {
        idbRecord = 'no-store';
      }
      db.close();
    } catch (e) {
      idbRecord = `error:${String(e)}`;
    }
    return { lsKeys, idbRecord };
  }, PHANTOM_UID);
  check(
    'M-g nothing persisted for the patient study (no IndexedDB record, no localStorage keys)',
    gPersistence.idbRecord !== 'PRESENT' && gPersistence.lsKeys.length === 0,
    `idb=${gPersistence.idbRecord} lsKeys=[${gPersistence.lsKeys.join(',')}]`,
  );

  // ---- (0) error budgets — last, so they cover every navigation above ----
  check('M-0 zero page errors at end', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
  check('M-0 zero failed requests at end', failedRequests.length === 0, failedRequests.join(' | ') || 'none');
  const realConsoleErrors = consoleErrors.filter((t) => !t.includes('Invalid vr type'));
  check('M-0 zero console errors at end (excl. known dicom-parser VR warning)', realConsoleErrors.length === 0,
    realConsoleErrors.join(' | ') || 'none');

  fs.mkdirSync(ARTIFACTS, { recursive: true });
  await page.screenshot({ path: path.join(ARTIFACTS, 'modes-check.png'), fullPage: false });
  console.log('final screenshot:', path.join(ARTIFACTS, 'modes-check.png'));
} catch (err) {
  console.error('HARNESS ERROR:', err);
  results.push({ name: 'harness', ok: false, actual: String(err?.message ?? err) });
} finally {
  if (browser) await browser.close().catch(() => {});
  if (!KEEP_SERVERS) { distServer.kill(); mockServer.kill(); }
}
const failed = results.filter((r) => !r.ok);
console.log(`\n==== ${results.length - failed.length}/${results.length} checks passed ====`);
console.log(`(tmp dir: ${TMP})`);
if (failed.length) { console.log('FAILED:', failed.map((f) => f.name).join(', ')); process.exit(1); }
