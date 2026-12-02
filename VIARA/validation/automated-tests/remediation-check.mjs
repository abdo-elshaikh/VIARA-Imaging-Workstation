#!/usr/bin/env node
/**
 * Remediation headless verification (B-01–B-17 + cheap/safe extras).
 *
 * Drives the real UI in headless Chromium against the production build
 * and checks the remediation fixes end to end. Each section names the
 * finding it proves; unit tests prove the same logic at the function
 * level (see apps/viewer/src/lib/*.test.ts), this script proves the
 * wiring in the shipped dist.
 *
 *  R1  B-03 duplicate SOP: importing the same file twice keeps 5 slices
 *      and shows a visible duplicate warning (no doubled study).
 *  R2  B-02 merge-on-import: importing a second study keeps the current
 *      study on screen and preserves the first study (no replace).
 *  R3  B-13 conflicting PatientID: same StudyUID + different PatientID
 *      is refused, naming BOTH identities; no study is added.
 *  R4  B-06/B-07 corrupt files: truncated / empty / no-PixelData files
 *      are refused with explicit errors and never become studies.
 *  R5  AUD-15 PNG footer: export of the phantom widens the canvas past
 *      the image width so the UID footer lines are not clipped.
 *  R6  B-01 token renewal: a web launch against the scoped mock renews
 *      after a clock fast-forward of 8 minutes (mock issues a new
 *      token; the panel shows "Session renewed" and sessionStorage
 *      holds the renewed token).
 *  R7  B-12 config-driven patient mode: a patient-mode deployment
 *      (config.json, no ?mode=) in a context that already holds staff
 *      persistence records never shows staff measurements/key images,
 *      while the launched study itself still loads (5 frames).
 *  R8  SEC-03 expired launch token in patient mode: the refusal names
 *      the expiry ("expired"), it does not collapse to "no study was
 *      launched".
 *  R9  B-17 guards in patient mode: the single "Measure" attempt
 *      button shows the visible refusal when clicked and creates no
 *      measurement; no PNG export is offered in the patient shell.
 *  R10 B-15 cache status: after import the status labels the count as
 *      tracked-this-session (never a sliding-window claim).
 *
 * Flip/rotate pixel diffs (B-08/B-09/B-10) and the full-slab AvgIP
 * (B-11) are covered by tests/headless/flip-rotate-pixel-diff.mjs;
 * the mount gate (B-05) is scripts/mount-gate.mjs. This script does
 * not re-prove them.
 *
 * Usage: node tests/headless/remediation-check.mjs [--keep-servers]
 * Exits non-zero if any check fails.
 */
import { spawn, execFile, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const VIEWER = path.join(ROOT, 'apps/viewer');
const DIST = path.join(VIEWER, 'dist');
const ARTIFACTS = path.join(ROOT, 'artifacts/validation');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'viara-remediation-'));
const PROFILE = path.join(TMP, 'profile');

const PHANTOM = [1, 2, 3, 4, 5].map((n) => path.join(ROOT, 'datasets/synthetic-ct-phantom', `IM-000${n}.dcm`));
const PHANTOM_UID = '1.2.826.0.1.3680043.8.498.38038141909108577931230305512492347028';
const ROI_FILE = path.join(ROOT, 'datasets/synthetic-roi-phantom/ROI-0001.dcm');
const CORRUPT_DIR = path.join(ROOT, 'datasets/synthetic-corrupt-phantom');
const TRUNCATED_FILE = path.join(CORRUPT_DIR, 'TRUNCATED-0001.dcm');
const EMPTY_FILE = path.join(CORRUPT_DIR, 'EMPTY-0001.dcm');
const NO_PIXELDATA_FILE = path.join(CORRUPT_DIR, 'NO-PIXELDATA-0001.dcm');
const CONFLICT_FILE = path.join(CORRUPT_DIR, 'CONFLICT-0001.dcm');

const SCOPED_TOKEN = 'remediation-scoped-token';
const EXPIRED_TOKEN = 'remediation-expired-token';
const RENEWED_TOKEN = 'mock-renewed-token';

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
// The scoped mock answers 401 without a token, so "up" is any HTTP
// response at all (a connection refusal means it is not listening).
async function waitForHttpAny(url, tries = 40) {
  for (let i = 0; i < tries; i++) {
    try {
      await fetch(url);
      return true;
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
function pngSize(pngPath) {
  return new Promise((resolve, reject) => {
    execFile('python3', ['-c', `import sys; from PIL import Image; im = Image.open(sys.argv[1]); print(f"{im.width}x{im.height}")`, pngPath], (err, stdout) => {
      if (err) return reject(err);
      resolve(stdout.trim());
    });
  });
}

if (!fs.existsSync(path.join(DIST, 'index.html'))) {
  console.error(`FAIL  dist missing: ${DIST}/index.html not found — run "cd apps/viewer && npm run build" first.`);
  process.exit(1);
}

// Patient dist copy: same build, config-driven patient mode (no ?mode=).
const PATIENT_DIST = path.join(TMP, 'patient-dist');
fs.cpSync(DIST, PATIENT_DIST, { recursive: true });
fs.writeFileSync(
  path.join(PATIENT_DIST, 'config.json'),
  JSON.stringify({ dicomwebBaseUrl: 'http://127.0.0.1:8044', launchOriginAllowList: [], viewerMode: 'patient' }),
);

// Renewal dist copy (Wave 1 / A6-01): same build, config declares the
// scoped mock gateway origin with the /dicom-web suffix the renewal
// URL derivation requires (viewerRenewUrlFromDicomWebBase). A launched
// session resolves its gateway origin from config.json only — the R6
// leg previously pre-seeded the origin into sessionStorage, which the
// new contract must never use for a launch.
const RENEW_DIST = path.join(TMP, 'renew-dist');
fs.cpSync(DIST, RENEW_DIST, { recursive: true });
fs.writeFileSync(
  path.join(RENEW_DIST, 'config.json'),
  JSON.stringify({ dicomwebBaseUrl: 'http://127.0.0.1:8044/dicom-web', launchOriginAllowList: [], viewerMode: 'web' }),
);

try { execSync('fuser -k 4173/tcp 4174/tcp 4175/tcp 8043/tcp 8044/tcp 2>/dev/null || true'); } catch { /* nothing listening */ }
await sleep(500);

const distServer = startServer('python3', ['-m', 'http.server', '4173', '--directory', DIST], ROOT);
const patientServer = startServer('python3', ['-m', 'http.server', '4174', '--directory', PATIENT_DIST], ROOT);
const renewServer = startServer('python3', ['-m', 'http.server', '4175', '--directory', RENEW_DIST], ROOT);
const mockServer = startServer('node', [path.join(VIEWER, 'tests/mock-dicomweb-server.mjs'), '8043'], ROOT);
const scopedServer = startServer('node', [path.join(__dirname, 'mock-scoped-server.mjs'), '8044'], ROOT);

let browser;
try {
  if (!(await waitForHttp('http://localhost:4173/'))) throw new Error('dist server did not come up');
  if (!(await waitForHttp('http://localhost:4174/'))) throw new Error('patient dist server did not come up');
  if (!(await waitForHttp('http://localhost:4175/'))) throw new Error('renew dist server did not come up');
  if (!(await waitForHttp('http://localhost:8043/studies'))) throw new Error('mock DICOMweb server did not come up');
  if (!(await waitForHttpAny('http://localhost:8044/studies'))) throw new Error('scoped mock server did not come up');
  console.log('servers up: dist :4173, patient dist :4174, renew dist :4175, mock :8043, scoped mock :8044');

  const executablePath = findChromium();
  browser = await chromium.launch({
    executablePath,
    args: ['--no-sandbox', '--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader'],
  });

  // ================= web-mode import gate (R1–R5, R10) =================
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });

  await page.goto('http://localhost:4173/', { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  check('R0 app mounts (Viewer ready)', true, await page.title());

  const studyCount = () => page.locator('.study-card').count();
  const bodyText = () => page.locator('body').innerText();

  // R1 — duplicate SOP in one batch.
  await page.locator('input[type=file]').first().setInputFiles([PHANTOM[0], PHANTOM[0]]);
  await page.getByText('Slice 1 / 1').first().waitFor({ timeout: 30000 });
  await sleep(500);
  let text = await bodyText();
  check('R1 duplicate SOP imports once (Slice 1 / 1, one image)', (await page.getByText('Slice 1 / 1').count()) >= 1, 'single slice shown');
  check('R1 duplicate SOP warns visibly', /duplicate/i.test(text), text.match(/duplicate[^\n]*/i)?.[0] ?? 'no duplicate text');
  // Import the rest of the phantom (fresh SOPs) to reach the full study.
  await page.locator('input[type=file]').first().setInputFiles(PHANTOM.slice(1));
  await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
  check('R1 full phantom present after rest (Slice 1 / 5, 1 study)', (await studyCount()) === 1, `studies=${await studyCount()}`);

  // R2 — merge import of a second study (B-02).
  await page.locator('input[type=file]').first().setInputFiles([ROI_FILE]);
  await sleep(800);
  check('R2 merge import keeps the current study on screen (Slice 1 / 5)', (await page.getByText('Slice 1 / 5').count()) >= 1, 'viewport stayed on phantom');
  check('R2 merge import preserves the first study (2 studies listed)', (await studyCount()) === 2, `studies=${await studyCount()}`);

  // R3 — conflicting PatientID (B-13): same StudyUID, different PatientID.
  await page.locator('input[type=file]').first().setInputFiles([CONFLICT_FILE]);
  await sleep(800);
  text = await bodyText();
  check('R3 conflicting PatientID is refused with both identities named',
    /conflict/i.test(text) && text.includes('VIARA-PHANTOM-001') && text.includes('VIARA-PHANTOM-999'),
    text.match(/conflict[^\n]*/i)?.[0] ?? 'no conflict text');
  check('R3 conflicting file adds no study (still 2)', (await studyCount()) === 2, `studies=${await studyCount()}`);

  // R4 — corrupt / empty / no-PixelData files (B-06/B-07).
  await page.locator('input[type=file]').first().setInputFiles([TRUNCATED_FILE, EMPTY_FILE, NO_PIXELDATA_FILE]);
  await sleep(800);
  text = await bodyText();
  check('R4 corrupt files refused with explicit errors',
    /could not be imported/i.test(text) && /truncat|pixel data|empty|parse|invalid/i.test(text),
    text.match(/Some files could not be imported:[^\n]*/i)?.[0] ?? text.slice(0, 300));
  check('R4 corrupt files never become studies (still 2)', (await studyCount()) === 2, `studies=${await studyCount()}`);

  // R10 — cache status wording (B-15).
  const cacheText = await page.locator('.cache-status').innerText();
  check('R10 cache status labels the count as tracked-this-session',
    cacheText.includes('(tracked this session)') && cacheText.includes('/ 512 MB'),
    cacheText);

  // R5 — PNG export footer widening (AUD-15): the phantom is 256 px
  // wide; the UID footer lines are longer, so the exported PNG must
  // be wider than the image (previously the footer ran off the edge).
  const downloadPromise = page.waitForEvent('download', { timeout: 30000 });
  await page.getByRole('button', { name: 'Download PNG', exact: true }).first().click();
  const download = await downloadPromise;
  const pngPath = path.join(TMP, 'export.png');
  await download.saveAs(pngPath);
  const size = await pngSize(pngPath);
  const pngWidth = parseInt(size.split('x')[0], 10);
  check('R5 PNG export widens past the image width for the UID footer', pngWidth > 256, `exported PNG: ${size} (image 256 px wide)`);

  check('R0 zero page errors during import checks', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
  // PERF-011: the only console.error the app may emit for Implicit VR
  // files is the suppressed dcmjs triple — which never reaches the
  // console at all. Any other error here is real.
  check('R0 zero console errors during import checks', consoleErrors.length === 0, consoleErrors.join(' | ') || 'none');
  await context.close();

  // ================= B-01 renewal (R6) =================
  // Served from the renew-dist copy on :4175, whose config.json
  // declares the scoped mock gateway origin (Wave 1 / A6-01: the
  // launch must resolve its gateway from config, never from a stored
  // base URL — the old sessionStorage pre-seed is gone).
  const renewContext = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const renewPage = await renewContext.newPage();
  // The clock must be installed BEFORE navigation: the renewal timer
  // is created at mount, and only timers created under the mocked
  // clock answer to fastForward.
  await renewPage.clock.install();
  // exp= (fragment) gives the launch a stored expiry so the panel
  // shows the renewal note (an opaque token with no expiry shows
  // "expiry is not known" instead).
  const expFuture = Math.floor(Date.now() / 1000) + 600;
  await renewPage.goto(
    `http://localhost:4175/?StudyInstanceUIDs=${PHANTOM_UID}#viaraToken=${SCOPED_TOKEN}&exp=${expFuture}`,
    { waitUntil: 'domcontentloaded' },
  );
  await renewPage.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await sleep(1000);
  const launchPanel = await renewPage.locator('.launch-status').innerText().catch(() => '');
  check('R6 launch panel shows the session expiry / renewal note',
    /expires at/i.test(launchPanel) && /renewed automatically every 8 minutes/i.test(launchPanel),
    launchPanel.replace(/\n/g, ' | ').slice(0, 300));
  // Fast-forward the page clock past the 8-minute renewal interval.
  await renewPage.clock.fastForward(8 * 60 * 1000 + 5000);
  await renewPage.getByText(/Session renewed/i).first().waitFor({ timeout: 30000 });
  const renewedText = await renewPage.locator('.launch-status').innerText();
  const storedToken = await renewPage.evaluate(() => sessionStorage.getItem('viara.launch.token'));
  check('R6 renewal fires at 8 min and the panel says so', /Session renewed/i.test(renewedText), renewedText.replace(/\n/g, ' | ').slice(0, 200));
  check('R6 renewed token is stored (mock-renewed-token)', storedToken === RENEWED_TOKEN, `stored token: ${storedToken}`);
  await renewContext.close();

  // ================= B-12 / SEC-03 / B-17 patient mode (R7–R9) =================
  // Seed staff persistence records for the phantom study. Shapes are
  // exactly what lib/persistence.ts validateStudyData accepts (a
  // point annotation carries the visible label; a key image is the
  // vector the audit saw leak into Patient Viewer). The same seed is
  // first proven in WEB mode (control leg below): if the seed were
  // malformed, validateStudyData would drop it there too and the
  // patient leg would pass vacuously — so the control must pass.
  const staffRecord = {
    version: 1,
    studyInstanceUID: PHANTOM_UID,
    measurements: [{
      id: 'staff-point-1', kind: 'point', label: 'STAFF-LEAK-PROBE',
      point: { row: 64, col: 64 },
      studyInstanceUID: PHANTOM_UID,
      seriesInstanceUID: '1.2.826.0.1.3680043.8.498.90887875219130572927555218625521418270',
      sopInstanceUID: '1.2.826.0.1.3680043.8.498.87495108298058283158138821750687714153',
      frameNumber: 0, calibrated: false, unit: 'px',
      imageId: 'seed-probe-image', savedAt: new Date().toISOString(),
    }],
    keyImages: [{
      id: 'staff-key-1', studyInstanceUID: PHANTOM_UID,
      seriesInstanceUID: '1.2.826.0.1.3680043.8.498.90887875219130572927555218625521418270',
      sopInstanceUID: '1.2.826.0.1.3680043.8.498.87495108298058283158138821750687714153',
      frameNumber: 2, label: 'STAFF-KEY-IMAGE', createdAt: new Date().toISOString(),
    }],
    segments: [], registrations: [], updatedAt: new Date().toISOString(),
  };
  const seedStaffRecord = async (pg) => {
    // The persistence store keeps each study record as a JSON STRING
    // (loadAll JSON.parses the stored value) — storing the raw object
    // makes the load fail with "Could not parse persisted data as
    // JSON: [object Object] is not valid JSON".
    await pg.evaluate(async (recordJson) => {
      const record = JSON.parse(recordJson);
      await new Promise((resolve, reject) => {
        const req = indexedDB.open('viara-viewer', 1);
        req.onupgradeneeded = () => { req.result.createObjectStore('study-data'); };
        req.onsuccess = () => {
          const tx = req.result.transaction('study-data', 'readwrite');
          tx.objectStore('study-data').put(recordJson, record.studyInstanceUID);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => reject(new Error('seed tx failed'));
        };
        req.onerror = () => reject(new Error('seed open failed'));
      });
    }, JSON.stringify(staffRecord));
  };

  // Control leg (web mode, :4173): the same seed MUST surface after
  // import — otherwise the seed is invalid and the patient leg below
  // proves nothing.
  const controlContext = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const controlPage = await controlContext.newPage();
  await controlPage.goto('http://localhost:4173/', { waitUntil: 'domcontentloaded' });
  await controlPage.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await seedStaffRecord(controlPage);
  await controlPage.reload({ waitUntil: 'domcontentloaded' });
  await controlPage.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await controlPage.locator('input[type=file]').first().setInputFiles(PHANTOM);
  await controlPage.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
  await sleep(1200);
  // Phase 3 (harness navigation only — the assertion is unchanged):
  // the seeded point label and key-image label live in the Measure
  // tab, which is NOT the default tab (Info is). body.innerText()
  // only includes the active tab's content, so the labels are
  // invisible until the tab is opened — RB-A2 probe P2 proved the
  // seed loads once the Measure tab is clicked. Before this change
  // the control failed 25/26 identically at RB-A2 and Phase 2.
  await controlPage.getByRole('tab', { name: /Measure/ }).click();
  await sleep(500);
  const controlText = await controlPage.locator('body').innerText();
  check('R7-control staff seed is valid (label surfaces in web mode)',
    controlText.includes('STAFF-LEAK-PROBE') && controlText.includes('STAFF-KEY-IMAGE'),
    'seed loads in web mode');
  await controlContext.close();

  // Patient leg: seed the staff record in the patient origin BEFORE
  // loading, then load the config-driven launch (NO ?mode= — the
  // mode comes from config.json alone). If the B-12 race existed,
  // the staff records would leak into the Patient Viewer.
  const patientContext = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const patientPage = await patientContext.newPage();
  await patientPage.goto('http://localhost:4174/', { waitUntil: 'domcontentloaded' });
  await seedStaffRecord(patientPage);
  await patientPage.goto(
    `http://localhost:4174/?StudyInstanceUIDs=${PHANTOM_UID}#viaraToken=${SCOPED_TOKEN}`,
    { waitUntil: 'domcontentloaded' },
  );
  await patientPage.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  // The launched study fetches over DICOMweb, then imports.
  await patientPage.locator('[data-testid="patient-frame-count"]').getByText('من 5').waitFor({ timeout: 60000 });
  await sleep(2000); // persistence load would have merged by now if it ran
  const patientText = await patientPage.locator('body').innerText();
  check('R7 launched study loads in config-driven patient mode (5 frames)',
    patientText.includes('من 5'), 'frame count 5 shown');
  check('R7 staff measurement does NOT leak into Patient Viewer',
    !patientText.includes('STAFF-LEAK-PROBE'), 'staff label absent');
  check('R7 staff key image does NOT leak into Patient Viewer',
    !patientText.includes('STAFF-KEY-IMAGE'), 'staff key image absent');
  const persistText = await patientPage.locator('body').innerText();
  // The persistence status line lives in the web shell, not the
  // patient shell — what proves "not loaded" here is the key-images
  // section staying at 0 despite the seeded staff key image.
  check('R7 patient key-images section stays empty (seeded staff key image not listed)',
    /Key images \(0\)/.test(persistText), 'Key images (0) shown');
  // B-17: the patient shell renders ONE attempt button
  // ("قياس / Measure", data-testid patient-attempt-measure) that is
  // clickable by design — the guard must be exercised by a real
  // attempt, not asserted in code. Clicking it shows the visible
  // refusal and creates no measurement (modes-check M-b proves the
  // same for the guard path; this proves it on the loaded study).
  await patientPage.locator('[data-testid="patient-attempt-measure"]').click();
  await sleep(500);
  const refusalText = await patientPage.locator('body').innerText();
  check('R9 measurement attempt is refused visibly in patient mode',
    /not available in Patient Viewer/i.test(refusalText),
    refusalText.match(/not available in Patient Viewer[^\n]*/i)?.[0] ?? 'no refusal text');
  const readoutText = await patientPage.locator('.measure-readout').allInnerTexts().catch(() => []);
  check('R9 no measurement was created in patient mode (readout holds no values)',
    readoutText.every((t) => !/mm|°|Distance|Angle/.test(t)),
    readoutText.join(' | ').slice(0, 200) || 'no readout text');
  check('R9 no PNG export in patient mode',
    (await patientPage.getByRole('button', { name: 'Download PNG', exact: true }).count()) === 0,
    'PNG export button absent');
  await patientContext.close();

  // R8 — SEC-03: expired launch token in patient mode names the expiry.
  const expiredContext = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const expiredPage = await expiredContext.newPage();
  await expiredPage.goto(
    `http://localhost:4174/?mode=patient&StudyInstanceUIDs=${PHANTOM_UID}#viaraToken=${EXPIRED_TOKEN}&exp=1000`,
    { waitUntil: 'domcontentloaded' },
  );
  await expiredPage.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await sleep(1000);
  const expiredText = await expiredPage.locator('body').innerText();
  check('R8 expired patient launch says "expired" (not generic no-launch)',
    /expired/i.test(expiredText),
    expiredText.match(/expired[^\n]*/i)?.[0] ?? expiredText.slice(0, 200));
  await expiredContext.close();
} catch (err) {
  console.error('HARNESS ERROR:', err);
  results.push({ name: 'harness', ok: false, actual: String(err?.message ?? err) });
} finally {
  if (browser) await browser.close().catch(() => {});
  for (const s of [distServer, patientServer, renewServer, mockServer, scopedServer]) {
    try { s.kill(); } catch { /* already dead */ }
  }
}

const passed = results.filter((r) => r.ok).length;
console.log(`\n==== ${passed}/${results.length} checks passed ====`);
const failed = results.filter((r) => !r.ok);
if (failed.length > 0) {
  console.log(`FAILED: ${failed.map((r) => r.name).join(', ')}`);
  process.exit(1);
}
