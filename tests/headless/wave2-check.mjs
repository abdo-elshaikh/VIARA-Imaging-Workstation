#!/usr/bin/env node
/**
 * Wave 2 (Core Functionality) headless check — Phase 20 remediation.
 *
 * Serves a copy of apps/viewer/dist on :4173 (config.json declaring
 * the mock gateway http://127.0.0.1:8043, same A6-01 treatment as
 * modes-check) and the unscoped mock DICOMweb server on :8043, then
 * drives headless Chromium (same conventions as
 * tests/headless/modes-check.mjs: python http.server, playwright-core,
 * check() PASS/FAIL reporting, non-zero exit on any failure).
 *
 * Legs (W2-*) map 1:1 to the Wave 2 findings; each leg states the
 * finding it proves. Unit tests cover what headless cannot (see
 * audit/remediation/wave2-core-functionality.md):
 *  - A5-03 error boundary throw/recovery (ErrorBoundary.test.tsx),
 *  - A5-09 retry taxonomy + A3-14 cancel at the client level
 *    (dicomweb.test.ts, fetchImpl injection),
 *  - A3-04 sampled-vs-full equality (volume.test.ts),
 *  - A3-07 fusion ground truth incl. wrong-direction control
 *    (fusion.test.ts), A3-09 noisy/over-determined landmarks
 *    (registration.test.ts), A5-08 handler registration
 *    (cornerstone.test.ts).
 * Honest gaps recorded here, not papered over:
 *  - A5-08 real GPU context loss is unverifiable headless — the leg
 *    dispatches synthetic webglcontextlost/restored events and
 *    asserts the banner appears / clears; a real driver reset is
 *    NOT simulated.
 *  - A3-11 storage-exhaustion / interrupted-save has no headless
 *    leg in this VM (no way to fail IndexedDB writes on demand) —
 *    recorded as unclosable in the wave report.
 *
 * Usage: TMPDIR=~/workspace/.verify-tmp/wave2 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/wave2-check.mjs [--keep-servers]
 *   Requires a production build first: cd apps/viewer && npm run build:verified
 *   Exits non-zero if any check fails. Screenshots -> artifacts/audit/screenshots/after/w2-*.png
 */
import { spawn, execSync, execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const VIEWER = path.join(ROOT, 'apps/viewer');
// WAVE2_DIST overrides the served dist (before/after runs): the
// default is the current build; point it at a preserved Wave 1 dist
// copy to record the before-state with this same harness.
const DIST = process.env.WAVE2_DIST
  ? path.resolve(process.env.WAVE2_DIST)
  : path.join(VIEWER, 'dist');
const DATASETS = path.join(ROOT, 'datasets');
const ARTIFACTS = path.join(ROOT, 'artifacts/audit/screenshots/after');
const TMP = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'viara-wave2-'));

const KEEP_SERVERS = process.argv.includes('--keep-servers');
const GT = JSON.parse(fs.readFileSync(path.join(DATASETS, 'ground-truth.json'), 'utf-8'));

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
    path.join(os.homedir(), '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome'),
    path.join(os.homedir(), '.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'),
  ];
  for (const c of candidates) if (fs.existsSync(c)) return c;
  return undefined;
}

// ---- fixture paths -------------------------------------------------------
const PHANTOM = [1, 2, 3, 4, 5].map((n) =>
  path.join(DATASETS, 'synthetic-ct-phantom', `IM-000${n}.dcm`));
const PHANTOM_UID = GT.study_instance_uid; // top-level key (GT.phantom is a description string)
const LARGE = Array.from({ length: 200 }, (_, i) =>
  path.join(DATASETS, 'synthetic-large-series', `LARGE-${String(i + 1).padStart(4, '0')}.dcm`));
const DEFLATED = path.join(DATASETS, 'synthetic-wave2/W2-DEFLATED.dcm');
const LUTS_IDENTITY = path.join(DATASETS, 'synthetic-wave2/W2-LUTS-IDENTITY.dcm');
const LUTS_NONIDENTITY = path.join(DATASETS, 'synthetic-wave2/W2-LUTS-NONIDENTITY.dcm');
const ENHANCED_FG = path.join(DATASETS, 'synthetic-wave2/W2-ENHANCED-FG.dcm');
const ENHANCED_FG_NOGEOM = path.join(DATASETS, 'synthetic-wave2/W2-ENHANCED-FG-NOGEOM.dcm');
const TILT = Array.from({ length: 24 }, (_, i) =>
  path.join(DATASETS, 'synthetic-tilted', `TILT-${String(i + 1).padStart(4, '0')}.dcm`));
const LVOL = Array.from({ length: 70 }, (_, i) =>
  path.join(DATASETS, 'synthetic-large-volume', `LVOL-${String(i + 1).padStart(4, '0')}.dcm`));
const MF = path.join(DATASETS, 'synthetic-multiframe/MF-0001.dcm');
const CMP_CURRENT = [1, 2, 3].map((n) =>
  path.join(DATASETS, 'synthetic-comparison/current', `CMP-CURRENT-000${n}.dcm`));
const CMP_PRIOR = [1, 2, 3].map((n) =>
  path.join(DATASETS, 'synthetic-comparison/prior', `CMP-PRIOR-000${n}.dcm`));
const CMP_NEGSYNC = [1, 2, 3].map((n) =>
  path.join(DATASETS, 'synthetic-comparison/negsync', `CMP-NEGSYNC-000${n}.dcm`));
const CMP_CURRENT_UID = GT.comparison.current.study_instance_uid;
const CMP_PRIOR_UID = GT.comparison.prior.study_instance_uid;
const CMP_NEGSYNC_UID = GT['comparison-negsync'].study_instance_uid;
const ROI_UID = GT.roi_phantom.study_instance_uid;
const VOLUME = Array.from({ length: 24 }, (_, i) =>
  path.join(DATASETS, 'synthetic-volume-phantom', `VOL-${String(i + 1).padStart(4, '0')}.dcm`));
const SHIFTED = Array.from({ length: 24 }, (_, i) =>
  path.join(DATASETS, 'synthetic-volume-shifted', `VOL-SHIFT-${String(i + 1).padStart(4, '0')}.dcm`));

if (!fs.existsSync(path.join(DIST, 'index.html'))) {
  console.error(`FAIL  dist missing: ${DIST}/index.html not found — run "cd apps/viewer && npm run build:verified" first.`);
  process.exit(1);
}

// Preflight: free :4173 and :8043 (same convention as modes-check).
try { execSync('fuser -k 4173/tcp 8043/tcp 2>/dev/null || true'); } catch { /* nothing listening */ }
await sleep(500);

// Serve a COPY of dist whose config.json declares the mock gateway
// origin (A6-01 treatment, same as modes-check).
const SERVED_DIST = path.join(TMP, 'served-dist');
fs.cpSync(DIST, SERVED_DIST, { recursive: true });
fs.writeFileSync(
  path.join(SERVED_DIST, 'config.json'),
  JSON.stringify({ dicomwebBaseUrl: 'http://127.0.0.1:8043', launchOriginAllowList: [], viewerMode: 'web' }),
);
console.log('served dist copy with test config.json (gateway origin 127.0.0.1:8043)');

const distServer = startServer('python3', ['-m', 'http.server', '4173', '--directory', SERVED_DIST], ROOT);
const mockServer = startServer('node', [path.join(VIEWER, 'tests/mock-dicomweb-server.mjs'), '8043'], ROOT);

// Pixel-cluster helper from milestone-e-check (map_markers.py).
function runMapMarkers(png, threshold = 100) {
  return new Promise((resolve, reject) => {
    execFile('python3', [path.join(__dirname, 'map_markers.py'), png, String(threshold)], (err, stdout) => {
      if (err) return reject(err);
      resolve(JSON.parse(stdout));
    });
  });
}
// Mean grey of bright pixels (>50) in a PNG, via PIL (same pattern as
// the F5 export check in milestone-f-check).
function brightMean(png) {
  return new Promise((resolve, reject) => {
    execFile('python3', ['-c',
      'import sys; from PIL import Image; im = Image.open(sys.argv[1]).convert("L"); ' +
      'px = list(im.getdata()); bright = [v for v in px if v > 50]; ' +
      'print(f"{sum(bright)/len(bright):.2f}" if bright else "nan")',
      png], (err, stdout) => (err ? reject(err) : resolve(parseFloat(stdout.trim()))));
  });
}
// Mean absolute per-pixel difference between two PNGs (same size).
function pngMeanAbsDiff(a, b) {
  return new Promise((resolve, reject) => {
    execFile('python3', ['-c',
      'import sys; from PIL import Image; a = Image.open(sys.argv[1]).convert("L"); b = Image.open(sys.argv[2]).convert("L"); ' +
      'assert a.size == b.size; pa = list(a.getdata()); pb = list(b.getdata()); ' +
      'print(f"{sum(abs(x-y) for x,y in zip(pa,pb))/len(pa):.2f}")',
      a, b], (err, stdout) => (err ? reject(err) : resolve(parseFloat(stdout.trim()))));
  });
}

let browser;
let page = null;
let context = null;
const pageErrors = [];
const consoleErrors = [];
const failedRequests = [];

async function newPage(url = 'http://localhost:4173/?debug=1', opts = {}) {
  if (page) await page.close().catch(() => {});
  if (context) await context.close().catch(() => {});
  context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  page = await context.newPage();
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('requestfailed', (r) => failedRequests.push(`${r.url()} ${r.failure()?.errorText ?? ''}`));
  page.on('response', (r) => { if (r.status() >= 400) failedRequests.push(`${r.url()} HTTP ${r.status()}`); });
  // opts.beforeGoto(page): install route handlers (e.g. the
  // deterministic-cancel DICOMweb delay) before navigation starts the
  // load — a handler installed after goto would miss in-flight fetches.
  if (opts.beforeGoto) await opts.beforeGoto(page);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  return page;
}

// Deterministic-cancel helper (review finding #6): hold every DICOMweb
// fetch (QIDO-RS + WADO-RS, all under /studies/) in flight for
// `delayMs` before letting it reach the mock server, so a Cancel click
// provably lands while real requests are pending — a broken cancel can
// no longer pass silently on a fast machine, where the load used to
// finish before the cancel poll saw the button. Returns live counters
// plus unroute() to restore full speed. A request aborted by the
// cancel mid-delay makes route.continue() throw; that is expected and
// swallowed.
async function delayDicomwebRequests(pg, delayMs) {
  let inFlight = 0;
  let delayed = 0;
  const handler = async (route) => {
    inFlight += 1;
    delayed += 1;
    try {
      await sleep(delayMs);
      await route.continue();
    } catch {
      // Expected: the user cancel aborted this request mid-delay.
    } finally {
      inFlight -= 1;
    }
  };
  await pg.route('**/studies/**', handler);
  return {
    inFlight: () => inFlight,
    delayed: () => delayed,
    unroute: () => pg.unroute('**/studies/**', handler).catch(() => {}),
  };
}
const bodyText = () => page.locator('body').innerText();
const importFiles = (files) => page.locator('input[type=file]').first().setInputFiles(files);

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
  fs.mkdirSync(ARTIFACTS, { recursive: true });

  // ==== Section A: mount + phantom + A5-08 + A4-02 + A4-03 + A5-07 ====
  await newPage();
  check('W2-01 A5-03 no error boundary on a normal mount',
    (await page.locator('[data-testid="error-boundary"]').count()) === 0,
    'no fallback rendered (the throw/recovery path is the unit test in ErrorBoundary.test.tsx)');
  await importFiles(PHANTOM);
  await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
  check('W2-01 A5-03 no error boundary after import',
    (await page.locator('[data-testid="error-boundary"]').count()) === 0,
    'app mounted and imported with no fallback');

  // A5-08: synthetic context loss on the stack viewport canvas.
  // (Real GPU loss is unverifiable headless — see the header note.)
  await page.evaluate(() => {
    const canvas = document.querySelector('.viewport-wrap > .viewport-element canvas');
    canvas?.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
  });
  await page.locator('[data-testid="context-loss-banner"]').waitFor({ timeout: 10000 });
  const lossText = await page.locator('[data-testid="context-loss-banner"]').innerText();
  check('W2-03 A5-08 synthetic context loss shows the banner with recovery',
    lossText.includes('Graphics context lost') && lossText.includes('Re-initialise rendering'),
    lossText.replace(/\n/g, ' | ').slice(0, 200));
  await page.evaluate(() => {
    const canvas = document.querySelector('.viewport-wrap > .viewport-element canvas');
    canvas?.dispatchEvent(new Event('webglcontextrestored', { cancelable: true }));
  });
  await sleep(500);
  check('W2-03 A5-08 context restore clears the banner',
    (await page.locator('[data-testid="context-loss-banner"]').count()) === 0,
    'banner gone after webglcontextrestored');

  // A4-02: entering MPR disables measurement tools with a reason; leaving restores.
  // Phase 4 (harness navigation only — assertions unchanged): the MPR
  // panel has its own "Measure" toggle, so the bare name is ambiguous
  // (strict-mode violation) — scope the stack button to the toolbar.
  // The disabled-reason title is also reworded in the app ("Stack
  // measurement tools are not available on MPR planes …"), so the
  // expected substring follows the current wording; the reason is
  // still asserted, not dropped.
  const measureBtn = page.locator('.toolbar').getByRole('button', { name: 'Measure', exact: true });
  check('W2-07 A4-02 Measure is enabled in the stack view',
    await measureBtn.isEnabled(), 'enabled=true');
  await measureBtn.click();
  await page.getByRole('button', { name: 'MPR', exact: true }).click();
  await page.locator('.mpr-panel').waitFor({ timeout: 30000 });
  await sleep(1000);
  const mprMeasureDisabled = await measureBtn.isDisabled();
  const mprMeasureTitle = await measureBtn.getAttribute('title');
  check('W2-07 A4-02 entering MPR disables Measure with the reason',
    mprMeasureDisabled && (mprMeasureTitle ?? '').includes('not available on MPR planes'),
    `disabled=${mprMeasureDisabled} title="${mprMeasureTitle ?? ''}"`);
  await page.getByRole('button', { name: 'Stack', exact: true }).click();
  await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
  check('W2-07 A4-02 leaving MPR restores Measure (enabled again)',
    await measureBtn.isEnabled(), 'enabled=true after Back to stack');

  // A4-03: [ / ] with one study must not reset the frame.
  await page.locator('.viewport-column').nth(0).getByLabel(/Frame number/).fill('3');
  await page.getByText('Slice 3 / 5').first().waitFor({ timeout: 15000 });
  // Focus the viewport (not the input) and use a non-measurement tool
  // so the clicks below cannot start a measurement.
  await page.getByRole('button', { name: 'WW / WL', exact: true }).click();
  await page.locator('.viewport-wrap > .viewport-element').first().click();
  await page.keyboard.press('[');
  await sleep(400);
  check('W2-08 A4-03 "[" with one study does not reset frame 3',
    (await page.getByText('Slice 3 / 5').count()) >= 1,
    'still Slice 3 / 5 after [');
  await page.keyboard.press(']');
  await sleep(400);
  check('W2-08 A4-03 "]" with one study does not reset frame 3',
    (await page.getByText('Slice 3 / 5').count()) >= 1,
    'still Slice 3 / 5 after ]');

  // A5-07: out-of-range frame input clamps visibly and names the range.
  await page.locator('.viewport-column').nth(0).getByLabel(/Frame number/).fill('999');
  await page.locator('.frame-range-notice').waitFor({ timeout: 10000 });
  const rangeText = await page.locator('.frame-range-notice').innerText();
  check('W2-13 A5-07 frame 999 shows the valid range and the clamped frame',
    rangeText.includes('Frame 999 is out of range') && rangeText.includes('valid frames are 1–5') && rangeText.includes('showing frame 5'),
    rangeText);
  check('W2-13 A5-07 out-of-range input lands on frame 5',
    (await page.getByText('Slice 5 / 5').count()) >= 1,
    'Slice 5 / 5 shown');

  // ==== Section B: A5-04 import progress + cancel ======================
  await newPage();
  await importFiles(PHANTOM);
  await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
  // Start a 200-file import and poll tightly for the progress text.
  const importPromise = importFiles(LARGE);
  let progressText = '';
  for (let i = 0; i < 300; i++) {
    const n = await page.locator('[data-testid="import-progress"]').count();
    if (n > 0) {
      progressText = await page.locator('[data-testid="import-progress"]').innerText();
      break;
    }
    await sleep(50);
  }
  check('W2-02 A5-04 import progress shows files processed / total + current file',
    // Phase 4 (harness wording update — the information is identical):
    // the progress text is now "Importing N / 200 — <filename>" (the
    // old "Importing file N of 200" wording is retired). The check
    // still asserts processed/total + the current filename.
    /Importing \d+ \/ 200 — LARGE-\d+\.dcm/.test(progressText),
    progressText === '' ? 'NO PROGRESS ELEMENT SEEN during the 200-file import' : progressText);
  const cancelBtn = page.locator('[data-testid="cancel-import"]');
  if ((await cancelBtn.count()) > 0) {
    await cancelBtn.click();
  } else {
    check('W2-02 A5-04 Cancel import is offered while importing', false, 'cancel-import button absent — import may already have finished');
  }
  await page.locator('[data-testid="import-notice"]').waitFor({ timeout: 30000 });
  const noticeText = await page.locator('[data-testid="import-notice"]').innerText();
  check('W2-02 A5-04 cancel stops the import with an explicit cancelled notice',
    /cancelled/i.test(noticeText),
    noticeText);
  await importPromise.catch(() => {});
  await sleep(800);
  check('W2-02 A5-04 the prior study stays intact and the app stays usable after cancel',
    (await page.getByText('Slice 1 / 5').count()) >= 1,
    'phantom still Slice 1 / 5 after cancel');

  // ==== Section C: A3-02 QIDO->WADO open + A3-14 open cancel ==========
  await newPage();
  // Phase 4 (harness navigation only): the DICOMweb panel lives in the
  // inspector's System tab (not the default Info tab).
  await page.getByRole('tab', { name: /System/ }).click();
  await sleep(300);
  await page.locator('#dicomweb-base').fill('http://127.0.0.1:8043');
  await page.getByRole('button', { name: 'Test connection (QIDO-RS search)', exact: true }).click();
  await page.getByText('Server reachable', { exact: false }).waitFor({ timeout: 30000 });
  // Two `.settings` panels exist (DICOMweb + audit log); the
  // DICOMweb one is the first and carries the h2.
  const dicomwebPanel = page.locator('.settings', { has: page.getByRole('heading', { name: 'DICOMweb' }) });
  const searchText = await dicomwebPanel.innerText();
  check('W2-04 A3-02 QIDO-RS search returns the mock catalogue (4 studies)',
    searchText.includes('4 studie(s) found'),
    searchText.split('\n').filter((l) => l.includes('studie(s)')).join(' | '));
  // A3-14: cancel an in-flight open (phantom = 6 WADO fetches).
  // Deterministic (review finding #6): the open used to finish in
  // ~1 s, so the cancel poll could lose the race and the cancel path
  // was never exercised. The route delay holds every DICOMweb fetch
  // ~600 ms in flight, and the click is gated on a fetch provably
  // being in flight — a broken cancel can no longer pass silently.
  // The click itself stays a synchronous in-page click inside the
  // poll loop, not Playwright's actionability-checked click (the
  // button can unmount between "visible" and "click" when the open
  // finishes).
  const openDelay = await delayDicomwebRequests(page, 600);
  const phantomRow = page.locator('li', { hasText: PHANTOM_UID });
  await phantomRow.getByRole('button', { name: 'Open study', exact: true }).click();
  let cancelSeen = false;
  let openFinishedFirst = false;
  let openInFlightAtCancel = 0;
  for (let i = 0; i < 400; i++) {
    if (openDelay.inFlight() > 0) {
      openInFlightAtCancel = openDelay.inFlight();
      cancelSeen = await page.evaluate(() => {
        const btn = [...document.querySelectorAll('button')].find(
          (b) => b.textContent?.trim() === 'Cancel opening',
        );
        if (btn) {
          btn.click();
          return true;
        }
        return false;
      });
      if (cancelSeen) break;
    }
    if ((await page.locator('.study-card').count()) > 0) {
      openFinishedFirst = true;
      break;
    }
    await sleep(25);
  }
  if (cancelSeen) {
    await dicomwebPanel.locator('.status.error').waitFor({ timeout: 30000 });
    const openErr = await dicomwebPanel.locator('.status.error').innerText();
    check('W2-05 A3-14 cancelling a study open reports the cancel explicitly',
      /DICOMweb request cancelled/.test(openErr) && openInFlightAtCancel >= 1,
      `${openErr.slice(0, 200)} (cancel clicked with ${openInFlightAtCancel} DICOMweb fetch(es) in flight, ${openDelay.delayed()} delayed)`);
  } else {
    check('W2-05 A3-14 cancelling a study open reports the cancel explicitly', false,
      openFinishedFirst
        ? 'the 6-file open finished before the cancel poll saw the button'
        : 'Cancel opening button never appeared');
  }
  check('W2-05 A3-14 a cancelled open loads nothing (no study card)',
    (await page.locator('.study-card').count()) === 0,
    `study-card count=${await page.locator('.study-card').count()}`);
  // Full speed again for the finish leg below.
  await openDelay.unroute();
  // A3-02: the same open, allowed to finish, loads the study.
  await phantomRow.getByRole('button', { name: 'Open study', exact: true }).click();
  await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 60000 });
  check('W2-04 A3-02 opening a found study over WADO-RS loads it (Slice 1 / 5)',
    (await page.locator('.study-card').count()) === 1,
    'phantom study card present, Slice 1 / 5');
  await page.screenshot({ path: path.join(ARTIFACTS, 'w2-dicomweb-open.png') });

  // A3-02 out-of-scope: the same panel inside a launched session
  // (phantom scope) must refuse an out-of-scope study explicitly —
  // the client-side scope check, defence in depth for a gateway
  // that returns a study outside the launch scope. NOTE: a WEB
  // launch does NOT auto-fetch (App.tsx: "Web launches keep the
  // existing manual-import behaviour" — only patient launches
  // auto-fetch), so the launched session starts empty and the study
  // arrives through the Open button itself.
  await page.goto(`http://localhost:4173/?StudyInstanceUIDs=${PHANTOM_UID}#viaraToken=modes-check-token`,
    { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await page.getByText('Launched from VIARA', { exact: false }).waitFor({ timeout: 30000 });
  // Phase 4 (harness navigation only): the goto reloads the app, which
  // resets the inspector to the default Info tab — re-open System
  // before using the DICOMweb panel again.
  await page.getByRole('tab', { name: /System/ }).click();
  await sleep(300);
  check('W2-04 A3-02 the web launch is recognised (launch status shown, no auto-fetch)',
    (await page.locator('.study-card').count()) === 0,
    'launched session starts empty — the study arrives via Open, not auto-fetch');
  await page.getByRole('button', { name: 'Test connection (QIDO-RS search)', exact: true }).click();
  await page.getByText('Server reachable', { exact: false }).waitFor({ timeout: 30000 });
  const roiRow = page.locator('li', { hasText: ROI_UID });
  await roiRow.getByRole('button', { name: 'Open study', exact: true }).click();
  await dicomwebPanel.locator('.status.error').waitFor({ timeout: 30000 });
  const scopeErr = await dicomwebPanel.locator('.status.error').innerText();
  check('W2-04 A3-02 out-of-scope open is refused explicitly in a launched session',
    /outside this VIARA launch scope/i.test(scopeErr),
    scopeErr.slice(0, 300));
  check('W2-04 A3-02 the refused open loads nothing (still 0 studies)',
    (await page.locator('.study-card').count()) === 0,
    `study-card count=${await page.locator('.study-card').count()}`);
  // The in-scope study opens fine from the same panel in the same session.
  await phantomRow.getByRole('button', { name: 'Open study', exact: true }).click();
  await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 60000 });
  check('W2-04 A3-02 the in-scope study opens in the launched session (Slice 1 / 5)',
    (await page.locator('.study-card').count()) === 1,
    'phantom study card present after in-scope open');

  // ==== Section D: A3-14 patient-load cancel ===========================
  // Deterministic (review finding #6): the 5-file patient load used
  // to finish before the cancel poll saw the button (first-pass
  // 61/64 flake — the cancel path was never exercised on a fast run).
  // The DICOMweb delay is installed BEFORE navigation via beforeGoto
  // (the load starts on page load), holds every fetch ~600 ms in
  // flight, and the click is gated on a fetch provably being in
  // flight — a broken cancel can no longer pass silently. The click
  // itself stays a synchronous in-page click: the Cancel button can
  // unmount between "visible" and a Playwright click.
  let patientDelay;
  await newPage(`http://localhost:4173/?mode=patient&StudyInstanceUIDs=${PHANTOM_UID}#viaraToken=modes-check-token`, {
    beforeGoto: async (p) => { patientDelay = await delayDicomwebRequests(p, 600); },
  });
  let patientCancelSeen = false;
  let patientLoadedFirst = false;
  let patientInFlightAtCancel = 0;
  for (let i = 0; i < 400; i++) {
    if (patientDelay.inFlight() > 0) {
      patientInFlightAtCancel = patientDelay.inFlight();
      patientCancelSeen = await page.evaluate(() => {
        const btn = document.querySelector('[data-testid="patient-cancel-loading"]');
        if (btn) {
          btn.click();
          return true;
        }
        return false;
      });
      if (patientCancelSeen) break;
    }
    // Loaded detector: the frame-count element renders from shell
    // mount with a "no study" label, so mere presence proves nothing
    // (the old count() > 0 detector fired before any fetch started
    // and ended the race before the cancel could be clicked). Only
    // the loaded "من 5" text means the study actually arrived.
    const frameText = await page.locator('[data-testid="patient-frame-count"]').innerText().catch(() => '');
    if (/من 5/.test(frameText)) {
      patientLoadedFirst = true;
      break;
    }
    await sleep(25);
  }
  if (patientCancelSeen) {
    await page.locator('[data-testid="patient-load-error"]').waitFor({ timeout: 30000 });
    const loadErr = await page.locator('[data-testid="patient-load-error"]').innerText();
    check('W2-06 A3-14 cancelling a patient load reports the cancel and loads nothing',
      /Loading cancelled/i.test(loadErr) && patientInFlightAtCancel >= 1,
      `${loadErr.slice(0, 200)} (cancel clicked with ${patientInFlightAtCancel} DICOMweb fetch(es) in flight, ${patientDelay.delayed()} delayed)`);
    check('W2-06 A3-14 a cancelled patient load shows no frames',
      !/من 5/.test(await page.locator('[data-testid="patient-frame-count"]').innerText().catch(() => '')) &&
      (await page.locator('.viewport-wrap > .viewport-element').count()) === 0,
      'no loaded frame count (من 5) and no viewport element after cancel');
    // Try again recovers: the study loads after the cancel.
    await page.locator('[data-testid="patient-retry-loading"]').click();
    await page.locator('[data-testid="patient-frame-count"]').getByText('من 5').waitFor({ timeout: 60000 });
    check('W2-06 A3-14 Try again after a cancelled load loads the study (5 frames)',
      true, 'patient-frame-count shows من 5 after retry');
  } else {
    check('W2-06 A3-14 cancelling a patient load reports the cancel and loads nothing', false,
      patientLoadedFirst
        ? 'the 5-file load finished before the cancel poll saw the button'
        : 'patient-cancel-loading never appeared');
    check('W2-06 A3-14 a cancelled patient load shows no frames', false, 'cancel button never clicked');
    check('W2-06 A3-14 Try again after a cancelled load loads the study (5 frames)', false, 'cancel button never clicked');
  }

  // ==== Section E: A4-04 + A4-05 patient viewport ======================
  await newPage(`http://localhost:4173/?mode=patient&StudyInstanceUIDs=${PHANTOM_UID}#viaraToken=modes-check-token`);
  await page.locator('[data-testid="patient-frame-count"]').getByText('من 5').waitFor({ timeout: 60000 });
  const patientBody = await bodyText();
  check('W2-09 A4-04 patient viewport shows the read-only hint, never a measurement prompt',
    patientBody.includes('View only — use Previous / Next to move through the images') &&
    !patientBody.includes('Select a measurement tool'),
    patientBody.includes('View only') ? 'read-only hint present, no measurement prompt' : 'read-only hint ABSENT');
  const sliceSlider = page.getByLabel(/الشريحة \/ Slice/);
  check('W2-10 A4-05 the patient slice slider has a bilingual accessible name',
    (await sliceSlider.count()) >= 1,
    `getByLabel(الشريحة / Slice) count=${await sliceSlider.count()}`);
  check('W2-10 A4-05 the patient slice slider shows its visible bilingual label',
    patientBody.includes('الشريحة / Slice'),
    'visible label "الشريحة / Slice" present');
  await page.screenshot({ path: path.join(ARTIFACTS, 'w2-patient-view.png') });

  // ==== Section F: A2-03 Deflated =====================================
  // Phase 4 (harness assertion update — NOT a lowering, the product
  // IMPROVED): Deflated files are no longer refused — the app now
  // inflates them in-app to Explicit VR Little Endian and displays
  // them (import notice: "pixel values are unchanged"). The old
  // checks asserted the retired refusal ("becomes no study"). The
  // checks now assert the current behaviour: the syntax is named,
  // the file loads as a study, and it renders (Slice 1 / 1).
  await newPage();
  await importFiles([DEFLATED]);
  await sleep(1500);
  const deflatedText = await bodyText();
  check('W2-11 A2-03 a Deflated file is inflated in-app and named by transfer syntax',
    deflatedText.includes('Deflated transfer syntax (1.2.840.10008.1.2.1.99)') &&
    deflatedText.includes('inflated in the app'),
    deflatedText.match(/Deflated[^\\n]*/i)?.[0] ?? 'no Deflated text in body');
  check('W2-11 A2-03 the Deflated file loads as a study and renders (Slice 1 / 1)',
    (await page.locator('.study-card').count()) === 1 &&
    (await page.getByText('Slice 1 / 1').count()) >= 1,
    `study-card count=${await page.locator('.study-card').count()}`);
  check('W2-11 A2-03 the Deflated notice never calls the file "not a readable DICOM file"',
    !deflatedText.includes('not a readable DICOM file'),
    'phrase absent');

  // ==== Section G: A2-04 LUT warnings ==================================
  await newPage();
  await importFiles([LUTS_IDENTITY]);
  await page.getByText('Slice 1 / 1').first().waitFor({ timeout: 30000 });
  const identityErrors = await page.locator('.import-errors').count();
  check('W2-12 A2-04 identity LUTs earn no warning (no import-errors shown)',
    identityErrors === 0,
    `import-errors count=${identityErrors}`);
  await newPage();
  await importFiles([LUTS_NONIDENTITY]);
  await page.getByText('Slice 1 / 1').first().waitFor({ timeout: 30000 });
  const lutText = await bodyText();
  check('W2-12 A2-04 non-identity Modality LUT is warned about by name',
    lutText.includes('Modality LUT Sequence (0028,3000)'),
    lutText.match(/Modality LUT[^\\n]*/)?.[0] ?? 'no Modality LUT warning');
  check('W2-12 A2-04 non-identity VOI LUT is warned about by name',
    lutText.includes('VOI LUT Sequence (0028,3010)'),
    lutText.match(/VOI LUT[^\\n]*/)?.[0] ?? 'no VOI LUT warning');
  check('W2-12 A2-04 RWVM is warned about by name',
    // Phase 4 (harness correction): the DICOM tag for the Real World
    // Value Mapping Sequence is (0040,9096) — the file carries that
    // tag (verified with pydicom) and the app warns with it. The old
    // expectation (0040,9210) is not the standard tag for this
    // sequence and never appears in the file.
    lutText.includes('Real World Value Mapping Sequence (0040,9096)'),
    lutText.match(/Real World Value[^\\n]*/)?.[0] ?? 'no RWVM warning');

  // ==== Section H: A2-05 functional-group geometry =====================
  await newPage();
  await importFiles([ENHANCED_FG]);
  // Phase 4 (harness correction): the enhanced-CT file has
  // NumberOfFrames=2, so the viewport shows "Slice 1 / 2", not
  // "Slice 1 / 1" — the old wait timed out on a readout that never
  // appears.
  await page.getByText('Slice 1 / 2').first().waitFor({ timeout: 30000 });
  const fgErrors = await page.locator('.import-errors').innerText().catch(() => '');
  check('W2-14 A2-05 enhanced-CT geometry is read from functional groups (no FG warning)',
    !fgErrors.includes('functional group') && !fgErrors.includes('Image Position') &&
    !fgErrors.includes('Image Orientation') && !fgErrors.includes('Pixel Spacing'),
    fgErrors === '' ? 'no import-errors at all' : fgErrors.replace(/\n/g, ' | ').slice(0, 200));
  // Phase 4 (harness strengthening): assert the A2-05 requirement
  // itself — the FG geometry (IPP/IOP/Pixel Spacing) shown in the
  // metadata panel, read from the functional groups (no top-level
  // IPP/IOP exists in the file).
  const fgMeta = await bodyText();
  check('W2-14 A2-05 the FG geometry is shown in the metadata (IPP/IOP/Pixel Spacing)',
    fgMeta.includes('Image Position (Patient)') && fgMeta.includes('-32, -32, -1') &&
    fgMeta.includes('Image Orientation (Patient)') && fgMeta.includes('Pixel Spacing'),
    'IPP -32, -32, -1 + IOP + Pixel Spacing in metadata');
  // Phase 4 (harness assertion update — NOT a lowering, the product
  // IMPROVED): the old check asserted the retired "first frame only"
  // note for the 2-frame enhanced file. Multiframe is now fully
  // supported, so there is no frame-1 note; the check now asserts
  // both frames are navigable instead.
  await page.locator('.viewport-column').nth(0).getByLabel(/Frame number/).fill('2');
  await page.getByText('Slice 2 / 2').first().waitFor({ timeout: 15000 });
  check('W2-14 A2-05 the enhanced 2-frame file navigates to frame 2 (Slice 2 / 2)',
    (await page.getByText('Slice 2 / 2').count()) >= 1,
    'Slice 2 / 2 shown after frame navigation');

  await newPage();
  await importFiles([ENHANCED_FG_NOGEOM]);
  await page.getByText('Slice 1 / 1').first().waitFor({ timeout: 30000 });
  const nogeomErrors = await page.locator('.import-errors').innerText().catch(() => '');
  check('W2-14 A2-05 unusable functional-group geometry warns naming the functional groups',
    /functional group/i.test(nogeomErrors),
    nogeomErrors.replace(/\n/g, ' | ').slice(0, 300));

  // ==== Section J: A3-04 sampled cross-check + MPR context loss =======
  await newPage();
  await importFiles(LVOL);
  await page.getByText('Slice 1 / 70').first().waitFor({ timeout: 60000 });
  await page.getByRole('button', { name: 'MPR', exact: true }).click();
  await page.locator('.mpr-panel').waitFor({ timeout: 60000 });
  await page.locator('select[aria-label="Axial projection"]').waitFor({ timeout: 60000 });
  await sleep(1500);
  await page.locator('select[aria-label="Axial projection"]').selectOption('mip');
  await page.locator('.mpr-check').first().waitFor({ timeout: 30000 });
  const mprCheckText = await page.locator('.mpr-check').first().innerText();
  check('W2-15 A3-04 large-volume MPR check is the SAMPLED cross-check, labelled as such',
    mprCheckText.includes('sampled cross-check') && mprCheckText.includes('1,000,000'),
    mprCheckText.replace(/\n/g, ' | ').slice(0, 300));
  check('W2-15 A3-04 the sampled check never says "Check skipped"',
    !mprCheckText.includes('Check skipped'),
    mprCheckText.replace(/\n/g, ' | ').slice(0, 200));
  // A5-08 on an MPR plane canvas.
  await page.evaluate(() => {
    const canvas = document.querySelector('.mpr-panel canvas');
    canvas?.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
  });
  await page.locator('[data-testid="mpr-context-loss-banner"]').waitFor({ timeout: 10000 });
  check('W2-03 A5-08 synthetic context loss on an MPR plane shows the MPR banner',
    (await page.locator('[data-testid="mpr-context-loss-banner"]').count()) === 1,
    'mpr-context-loss-banner present');
  await page.evaluate(() => {
    const canvas = document.querySelector('.mpr-panel canvas');
    canvas?.dispatchEvent(new Event('webglcontextrestored', { cancelable: true }));
  });
  await sleep(500);
  check('W2-03 A5-08 context restore clears the MPR banner',
    (await page.locator('[data-testid="mpr-context-loss-banner"]').count()) === 0,
    'MPR banner gone after webglcontextrestored');
  await page.screenshot({ path: path.join(ARTIFACTS, 'w2-mpr-sampled-check.png') });

  // ==== Section K: A3-12 tilted acquisition + 3D drag-rotate ==========
  await newPage();
  await importFiles(TILT);
  await page.getByText('Slice 1 / 24').first().waitFor({ timeout: 60000 });
  await page.getByRole('button', { name: 'MPR', exact: true }).click();
  await page.locator('.mpr-panel').waitFor({ timeout: 60000 });
  await sleep(1500);
  const tiltBody = await bodyText();
  check('W2-16 A3-12 tilted acquisition shows the 20.0-degree tilt warning in MPR',
    tiltBody.includes('Tilted acquisition: 20.0°'),
    tiltBody.match(/Tilted acquisition[^\\n]*/)?.[0] ?? 'no tilt banner');
  // A3-11: 3D drag-rotate changes the 3D camera. NOTE: the phantom
  // is a SPHERE, so a rotation barely changes the rendered pixels
  // (a sphere looks the same from every angle) — a pixel diff is
  // the WRONG probe here. The ground truth is the viewport camera:
  // read it through the ?debug=1 engine handle before and after the
  // drag and assert the camera position / view-up moved.
  await page.getByRole('button', { name: 'Show 3D', exact: true }).click();
  const threeDPane = page.locator('.mpr-pane', { hasText: '3D volume' });
  await threeDPane.locator('.viewport-wrap > .viewport-element').waitFor({ timeout: 30000 });
  await sleep(2000);
  const cameraBefore = await page.evaluate(() => {
    const engine = window.__viaraRenderingEngine;
    const vp = engine?.getViewport('viara-mpr-3d');
    const cam = vp?.getCamera?.();
    return cam ? { position: cam.position, viewUp: cam.viewUp, focalPoint: cam.focalPoint } : null;
  });
  const box3d = await threeDPane.locator('.viewport-wrap > .viewport-element').boundingBox();
  if (box3d) {
    const cx = box3d.x + box3d.width / 2;
    const cy = box3d.y + box3d.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++) {
      await page.mouse.move(cx + (i * 12), cy, { steps: 2 });
      await sleep(50);
    }
    await page.mouse.up();
    await sleep(1500);
  }
  const cameraAfter = await page.evaluate(() => {
    const engine = window.__viaraRenderingEngine;
    const vp = engine?.getViewport('viara-mpr-3d');
    const cam = vp?.getCamera?.();
    return cam ? { position: cam.position, viewUp: cam.viewUp, focalPoint: cam.focalPoint } : null;
  });
  const cameraMoved = (() => {
    if (!cameraBefore || !cameraAfter) return false;
    const dist = (a, b) => Math.sqrt(a.reduce((s, v, i) => s + (v - b[i]) ** 2, 0));
    return dist(cameraBefore.position, cameraAfter.position) > 1 ||
      dist(cameraBefore.viewUp, cameraAfter.viewUp) > 0.01;
  })();
  check('W2-19 A3-11 dragging the 3D view rotates it (3D camera moves)',
    cameraMoved,
    cameraBefore && cameraAfter
      ? `position [${cameraBefore.position.map((v) => v.toFixed(1)).join(', ')}] -> [${cameraAfter.position.map((v) => v.toFixed(1)).join(', ')}]`
      : 'no 3D camera readable through the debug engine handle');
  await page.screenshot({ path: path.join(ARTIFACTS, 'w2-mpr-tilt-3d.png') });

  // ==== Section L: A3-11 multiframe + AUD-09 ===========================
  // Phase 4 (harness assertion update — NOT a lowering, the product
  // IMPROVED): the old checks asserted the pre-completion multiframe
  // limitation note ([data-testid="multiframe-note"], "first frame
  // only"). Multiframe is now fully supported (GitHub base
  // verification, Dec 2, 2026) and the note no longer exists in the
  // app source. The checks now assert the full behaviour: the 3-frame
  // file imports as 3 images with frame navigation. The first check
  // (no limitation UI for a plain multi-slice import) is kept in its
  // new form: a plain import shows Slice 1 / 5 with no frame UI.
  await newPage();
  await importFiles(PHANTOM);
  await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
  check('W2-18 A3-11/AUD-09 no multiframe limitation for a plain multi-slice import',
    (await page.locator('[data-testid="multiframe-note"]').count()) === 0,
    'multiframe-note absent after phantom import');
  await importFiles([MF]);
  await sleep(1500);
  // B-02 merge: the viewport stays on the phantom — select the
  // multiframe study explicitly, like a user would.
  await page.locator('.study-header', { hasText: 'Phantom^ROI' }).click();
  await page.getByText('Slice 1 / 3').first().waitFor({ timeout: 30000 });
  check('W2-18 A3-11/AUD-09 the multiframe file imports as 3 images (all frames)',
    (await page.getByText('Slice 1 / 3').count()) >= 1,
    'Slice 1 / 3 shown after selecting the multiframe study');
  await page.locator('.viewport-column').nth(0).getByLabel(/Frame number/).fill('3');
  await page.getByText('Slice 3 / 3').first().waitFor({ timeout: 15000 });
  check('W2-18 A3-11/AUD-09 the multiframe file navigates to frame 3 (Slice 3 / 3)',
    (await page.getByText('Slice 3 / 3').count()) >= 1,
    'Slice 3 / 3 shown after frame navigation');

  // ==== Section M: A3-11 negative sync + linked-window VOI pixels =====
  await newPage();
  await importFiles([...CMP_CURRENT, ...CMP_NEGSYNC]);
  await sleep(1500);
  await page.locator('select[aria-label="Current study for comparison"]').selectOption(CMP_CURRENT_UID);
  await page.locator('select[aria-label="Prior study for comparison"]').selectOption(CMP_NEGSYNC_UID);
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await page.locator('.comparison-view').first().waitFor({ timeout: 30000 });
  const linkScrollBox = page.locator('.comparison-picker input[type="checkbox"]').first();
  check('W2-17 A3-11 negative sync: link-scroll is DISABLED for the different-FoR/different-IOP pair',
    await linkScrollBox.isDisabled(),
    'link-scroll checkbox disabled=true');
  const cmpNegText = await page.locator('.comparison-view').innerText();
  check('W2-17 A3-11 negative sync: the refusal reason names the orientation mismatch',
    /orientations differ/i.test(cmpNegText),
    cmpNegText.split('\n').filter((l) => /Frame of Reference|orientation/i.test(l)).join(' | ').slice(0, 300));
  await page.locator('.comparison-group').nth(0).getByLabel(/Frame number/).fill('3');
  await page.locator('.comparison-group').nth(0).getByText('Slice 3 / 3').first().waitFor({ timeout: 15000 });
  await sleep(800);
  const negPriorSlice = await page.locator('.comparison-group').nth(1).getByText('Slice 1 / 3').count();
  check('W2-17 A3-11 negative sync: the prior viewport does NOT follow (stays Slice 1 / 3)',
    negPriorSlice >= 1,
    `prior Slice 1 / 3 matches=${negPriorSlice}`);
  await page.locator('.comparison-picker').getByRole('button', { name: 'Exit comparison', exact: true }).click();
  await sleep(500);
  // Positive pair: pixel-level linked-window VOI check.
  await importFiles(CMP_PRIOR);
  await sleep(1500);
  await page.locator('select[aria-label="Current study for comparison"]').selectOption(CMP_CURRENT_UID);
  await page.locator('select[aria-label="Prior study for comparison"]').selectOption(CMP_PRIOR_UID);
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await page.locator('.comparison-view').first().waitFor({ timeout: 30000 });
  const linkWindowBox = page.locator('.comparison-picker input[type="checkbox"]').nth(1);
  check('W2-17 A3-11 link-window control is enabled for the positive pair',
    await linkWindowBox.isEnabled(), 'enabled=true');
  await linkWindowBox.check();
  await sleep(300);
  const curVp = page.locator('.comparison-group').nth(0).locator('.viewport-element').first();
  const priVp = page.locator('.comparison-group').nth(1).locator('.viewport-element').first();
  // The comparison view mounts its viewports after the container
  // appears — wait for the viewport elements to be visible before
  // screenshotting them (a bare .comparison-view wait is not enough).
  await curVp.waitFor({ timeout: 30000 });
  await priVp.waitFor({ timeout: 30000 });
  await sleep(1000);
  const shotCurA = path.join(TMP, 'voi-cur-before.png');
  const shotPriA = path.join(TMP, 'voi-pri-before.png');
  await curVp.screenshot({ path: shotCurA });
  await priVp.screenshot({ path: shotPriA });
  const meanCurA = await brightMean(shotCurA);
  const meanPriA = await brightMean(shotPriA);
  // Phase 4 (harness navigation only): the WW/WL number inputs live
  // inside the "Window Level & Cine controls" popover (Toolbar.tsx).
  await page.getByRole('button', { name: 'Window Level & Cine controls', exact: true }).click();
  await page.locator('label', { hasText: 'WW' }).locator('input[type="number"]').first().fill('800');
  await sleep(1000);
  const shotCurB = path.join(TMP, 'voi-cur-after.png');
  const shotPriB = path.join(TMP, 'voi-pri-after.png');
  await curVp.screenshot({ path: shotCurB });
  await priVp.screenshot({ path: shotPriB });
  const meanCurB = await brightMean(shotCurB);
  const meanPriB = await brightMean(shotPriB);
  const dCur = meanCurB - meanCurA;
  const dPri = meanPriB - meanPriA;
  check('W2-17 A3-11 linked window changes the PRIOR viewport pixels too (not just the current one)',
    Number.isFinite(dPri) && Math.abs(dPri) > 5 && Math.sign(dPri) === Math.sign(dCur),
    `bright-mean current ${meanCurA.toFixed(1)} -> ${meanCurB.toFixed(1)} (Δ${dCur.toFixed(1)}); prior ${meanPriA.toFixed(1)} -> ${meanPriB.toFixed(1)} (Δ${dPri.toFixed(1)})`);
  check('W2-17 A3-11 linked window moves both viewports by a similar amount',
    Number.isFinite(dCur) && Number.isFinite(dPri) && Math.abs(dCur - dPri) < 8,
    `Δcurrent=${dCur.toFixed(1)} Δprior=${dPri.toFixed(1)}`);
  await page.locator('.comparison-picker').getByRole('button', { name: 'Exit comparison', exact: true }).click();
  await sleep(500);

  // ==== Section N: A3-07 fusion pixel ground truth =====================
  await newPage();
  await importFiles([...VOLUME, ...SHIFTED]);
  await page.getByText('Slice 1 / 24').first().waitFor({ timeout: 60000 });
  const seriesItems = await page.locator('.series-item').allTextContents();
  check('W2-20 A3-07 volume + shifted import as one study with 2 series',
    seriesItems.length === 2,
    seriesItems.map((t) => t.replace(/\n/g, ' ').slice(0, 60)).join(' || '));
  await page.locator('.viewport-column').nth(0).getByLabel(/Frame number/).fill('13');
  await page.getByText('Slice 13 / 24').first().waitFor({ timeout: 15000 });
  await sleep(1000);
  // 1x2 layout, target viewport shows the shifted series.
  // Phase 4 (harness navigation only): the layout buttons moved into
  // the "Choose viewport layout" popover (Toolbar.tsx).
  await page.getByRole('button', { name: 'Choose viewport layout', exact: true }).click();
  await page.getByRole('button', { name: '1×2', exact: true }).click();
  await sleep(800);
  await page.locator('.viewport-column').nth(1).locator('.viewport-slot-label').click();
  await sleep(300);
  await page.locator('.series-item', { hasText: 'shifted' }).click();
  await page.locator('.viewport-column').nth(1).getByText('Slice 1 / 24').waitFor({ timeout: 30000 });
  await page.locator('.viewport-column').nth(1).getByLabel(/Frame number/).fill('13');
  await page.locator('.viewport-column').nth(0).getByLabel(/Frame number/).fill('13');
  await sleep(1000);
  // Pixel mapping for both viewports (same method as milestone-e-check).
  const mapViewport = async (col) => {
    const el = page.locator('.viewport-column').nth(col).locator('.viewport-element').first();
    const box = await el.boundingBox();
    const shot = path.join(TMP, `fusion-vp${col}.png`);
    await el.screenshot({ path: shot });
    const { clusters } = await runMapMarkers(shot, 100);
    const disc = clusters.reduce((best, c) => (!best || c.n > best.n ? c : best), null);
    if (!disc) throw new Error(`no bright cluster in viewport ${col}`);
    const scale = Math.sqrt(disc.n / Math.PI) / 10;
    return { box, disc, scale, toCanvas: (row, c) => ({ x: box.x + disc.cx + (c - 32) * scale, y: box.y + disc.cy + (row - 32) * scale }) };
  };
  const srcMap = await mapViewport(0);
  const tgtMap = await mapViewport(1);
  check('W2-20 A3-07 viewport pixel maps resolve (sphere discs found)',
    srcMap.scale > 1 && srcMap.scale < 10 && tgtMap.scale > 1 && tgtMap.scale < 10,
    `source scale=${srcMap.scale.toFixed(3)} target scale=${tgtMap.scale.toFixed(3)}`);
  // Registration panel: source = original, target = shifted.
  // Phase 4 (harness navigation only): the Registration panel lives
  // in the inspector's "3D / Seg" (Advanced) tab — open it before
  // reading its series selects.
  await page.getByRole('tab', { name: /3D \/ Seg/ }).click();
  await sleep(300);
  const regPanel = page.locator('.reg-panel');
  const srcOptions = await page.locator('select[aria-label="Source series"]').locator('option').allTextContents();
  const tgtOptions = await page.locator('select[aria-label="Target series"]').locator('option').allTextContents();
  const origIdx = srcOptions.findIndex((t, i) => i > 0 && !t.toLowerCase().includes('shifted'));
  const shiftedIdx = tgtOptions.findIndex((t) => t.toLowerCase().includes('shifted'));
  if (origIdx < 0 || shiftedIdx < 0) throw new Error(`series options not as expected: ${JSON.stringify(srcOptions)}`);
  await page.locator('select[aria-label="Source series"]').selectOption({ index: origIdx });
  await page.locator('select[aria-label="Target series"]').selectOption({ index: shiftedIdx });
  await sleep(500);
  const addPair = async (row, col) => {
    await regPanel.getByRole('button', { name: 'Add landmark pair', exact: true }).click();
    await sleep(300);
    let q = srcMap.toCanvas(row, col);
    await page.mouse.click(q.x, q.y);
    await sleep(400);
    q = tgtMap.toCanvas(row, col);
    await page.mouse.click(q.x, q.y);
    await sleep(400);
  };
  await addPair(32, 32);
  await addPair(32, 42);
  await addPair(42, 32);
  await sleep(500);
  await regPanel.getByRole('button', { name: 'Compute transform', exact: true }).click();
  await page.locator('.reg-panel', { hasText: 'translation (' }).waitFor({ timeout: 15000 });
  const regText = await regPanel.innerText();
  const tM = regText.match(/translation \((-?[\d.]+), (-?[\d.]+), (-?[\d.]+)\) mm/);
  const transOk = !!tM && [5.0, -2.0, 3.0].every((e, i) => Math.abs(parseFloat(tM[i + 1]) - e) <= 1.0);
  check('W2-20 A3-07 recovered translation (+5.0, -2.0, +3.0) mm ±1.0/component',
    transOk, tM ? `translation (${tM[1]}, ${tM[2]}, ${tM[3]})` : regText.slice(0, 300).replace(/\n/g, ' | '));
  await regPanel.getByRole('button', { name: 'Show fusion', exact: true }).click();
  await page.locator('.fusion-view canvas').waitFor({ timeout: 30000 });
  await sleep(800);
  // Pixel ground truth IN THE PAGE: the fusion canvas is a plain 2D
  // canvas (64x64 = the fixed image grid), so getImageData reads the
  // exact fused bytes. With the correct (+5,-2,+3) registration the
  // moving sphere lands on the fixed sphere centre (32, 32); the red
  // centroid must be there, with a full-disc count (~314 px).
  const fusionPixels = await page.evaluate(() => {
    const canvas = document.querySelector('.fusion-view canvas');
    if (!canvas) return null;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let count = 0;
    let sx = 0;
    let sy = 0;
    for (let r = 0; r < height; r++) {
      for (let c = 0; c < width; c++) {
        const i = (r * width + c) * 4;
        if (data[i] - data[i + 1] > 10) {
          count += 1;
          sx += c;
          sy += r;
        }
      }
    }
    return { width, height, count, cx: count ? sx / count : null, cy: count ? sy / count : null };
  });
  check('W2-20 A3-07 fused red centroid is at the registered sphere centre (32, 32) ±2 px',
    !!fusionPixels && fusionPixels.cx !== null && fusionPixels.cy !== null &&
    Math.abs(fusionPixels.cx - 32) <= 2 && Math.abs(fusionPixels.cy - 32) <= 2,
    fusionPixels ? `canvas ${fusionPixels.width}x${fusionPixels.height} red count=${fusionPixels.count} centroid=(${fusionPixels.cx?.toFixed(1)}, ${fusionPixels.cy?.toFixed(1)})` : 'no fusion canvas pixels readable');
  check('W2-20 A3-07 fused red pixel count is a full sphere disc (200–400 px)',
    !!fusionPixels && fusionPixels.count > 200 && fusionPixels.count < 400,
    fusionPixels ? `red count=${fusionPixels.count}` : 'no fusion canvas pixels readable');
  await page.screenshot({ path: path.join(ARTIFACTS, 'w2-fusion.png') });

  // ==== Section O: DIC-03 uncalibrated measurement (Wave 1 A2-09) =====
  await newPage();
  await importFiles([ENHANCED_FG_NOGEOM]);
  await page.getByText('Slice 1 / 1').first().waitFor({ timeout: 30000 });
  // Phase 4 (harness navigation only): scope the stack Measure button
  // to the toolbar — the MPR panel has its own "Measure" toggle.
  await page.locator('.toolbar').getByRole('button', { name: 'Measure', exact: true }).click();
  // Image->canvas mapping from the element box (square image, fitted
  // and centred — same formula as modes-check M-g).
  const measureBox = await page.locator('.viewport-wrap > .viewport-element').first().boundingBox();
  if (!measureBox) throw new Error('no viewport element for the DIC-03 measurement');
  const mScale = Math.min(measureBox.width, measureBox.height) / 64;
  const mOx = (measureBox.width - 64 * mScale) / 2;
  const mOy = (measureBox.height - 64 * mScale) / 2;
  const toM = (row, col) => ({ x: measureBox.x + mOx + col * mScale, y: measureBox.y + mOy + row * mScale });
  let p = toM(32, 20);
  await page.mouse.click(p.x, p.y);
  await sleep(400);
  p = toM(32, 44);
  await page.mouse.click(p.x, p.y);
  await sleep(600);
  const readout = await page.locator('.measure-readout').first().innerText();
  const distM = readout.match(/([\d.]+)\s*px/);
  check('W2-21 DIC-03 pixel-space measurement works on an uncalibrated image (24 px apart)',
    !!distM && Math.abs(parseFloat(distM[1]) - 24) <= 1,
    readout.replace(/\n/g, ' | ').slice(0, 200));
  check('W2-21 DIC-03 the uncalibrated readout says "pixels only" (no mm claim)',
    readout.includes('uncalibrated — pixels only'),
    readout.replace(/\n/g, ' | ').slice(0, 200));

  // ==== Section P: error budgets — last, covering every page above ====
  check('W2-00 zero page errors at end', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
  // W2-00 budget: `net::ERR_ABORTED` on the mock DICOMweb origin is
  // the INTENDED outcome of the W2-05 cancel leg (AbortController
  // aborting in-flight WADO-RS fetches) — it is not a failure. Every
  // other failed request (HTTP >= 400, connection errors, missing
  // assets) still counts. The aborted URLs are kept in
  // `abortedDicomWebRequests` so the count stays auditable.
  const abortedDicomWebRequests = failedRequests.filter((f) => /ERR_ABORTED/.test(f) && f.includes(':8043/'));
  const realFailedRequests = failedRequests.filter((f) => !(/ERR_ABORTED/.test(f) && f.includes(':8043/')));
  check('W2-00 zero failed requests at end (excl. intentional cancel aborts)',
    realFailedRequests.length === 0,
    realFailedRequests.join(' | ') || `none (intentional cancel aborts: ${abortedDicomWebRequests.length})`);
  const realConsoleErrors = consoleErrors.filter((t) => !t.includes('Invalid vr type'));
  check('W2-00 zero console errors at end (excl. known dicom-parser VR warning)', realConsoleErrors.length === 0,
    realConsoleErrors.join(' | ') || 'none');

  await page.screenshot({ path: path.join(ARTIFACTS, 'w2-final.png') });
  console.log('after-screenshots in:', ARTIFACTS);
} catch (err) {
  console.error('HARNESS ERROR:', err);
  results.push({ name: 'harness', ok: false, actual: String(err?.message ?? err) });
} finally {
  if (page) await page.close().catch(() => {});
  if (context) await context.close().catch(() => {});
  if (browser) await browser.close().catch(() => {});
  if (!KEEP_SERVERS) { distServer.kill(); mockServer.kill(); }
}
const failed = results.filter((r) => !r.ok);
console.log(`\n==== ${results.length - failed.length}/${results.length} checks passed ====`);
console.log(`(tmp dir: ${TMP})`);
if (failed.length) { console.log('FAILED:', failed.map((f) => f.name).join(', ')); process.exit(1); }
