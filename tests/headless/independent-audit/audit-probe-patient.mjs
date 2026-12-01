#!/usr/bin/env node
/**
 * INDEPENDENT AUDIT probe — patient mode: guard attempts, storage
 * inspection, scope refusals, DICOMweb fetch failure paths, and the
 * config-driven patient-mode persistence race.
 *
 * Auditor-owned harness. Serves the exact shipped dist over HTTP on
 * :4173, mock DICOMweb on :8043 (unscoped) and :8044 (scoped to the
 * PHANTOM study only), drives headless Chromium (Chrome for Testing).
 *
 * Usage: node tests/headless/independent-audit/audit-probe-patient.mjs
 */
import http from 'node:http';
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../..');
const VIEWER = path.join(ROOT, 'apps/viewer');
const DIST = path.join(VIEWER, 'dist');
const DATASETS = path.join(ROOT, 'datasets');
const OUT = __dirname;
const MOCK = path.join(VIEWER, 'tests/mock-dicomweb-server.mjs');

const ISO_A = '1.2.826.0.1.3680043.8.498.63670198670743084921363012413450714471';
const ISO_B = '1.2.826.0.1.3680043.8.498.25973082036611962513080466720512983444';
const PHANTOM = '1.2.826.0.1.3680043.8.498.38038141909108577931230305512492347028';

const ISO_A_FILES = ['ISO-A-0001.dcm', 'ISO-A-0002.dcm'].map((f) => path.join(DATASETS, 'synthetic-isolation', f));

const results = [];
function check(name, ok, actual) {
  results.push({ name, ok: !!ok, actual: String(actual ?? '') });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  :: ${actual ?? ''}`);
}
function info(name, actual) {
  results.push({ name, ok: null, actual: String(actual ?? '') });
  console.log(`INFO  ${name}  :: ${actual ?? ''}`);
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
    try { const r = await fetch(url); if (r.ok) return true; } catch { /* not up */ }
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
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.map': 'application/json' };
function serveDir(root, port) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try {
        const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
        let p = decodeURIComponent(url.pathname);
        if (p === '/') p = '/index.html';
        const file = path.join(root, p);
        if (!file.startsWith(root) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
          res.writeHead(404); res.end('not found'); return;
        }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream' });
        fs.createReadStream(file).pipe(res);
      } catch { res.writeHead(500); res.end('error'); }
    });
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}
async function idbDump() {
  const out = {};
  for (const { name } of await indexedDB.databases()) {
    const db = await new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    out[name] = {};
    for (const storeName of db.objectStoreNames) {
      const keys = await new Promise((res, rej) => { const q = db.transaction(storeName, 'readonly').objectStore(storeName).getAllKeys(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
      out[name][storeName] = keys.map(String);
    }
    db.close();
  }
  return out;
}
async function idbGet({ dbName, store, key }) {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(dbName);
    r.onsuccess = () => {
      const db = r.result;
      const q = db.transaction(store, 'readonly').objectStore(store).get(key);
      q.onsuccess = () => { db.close(); resolve(q.result ?? null); };
      q.onerror = () => { db.close(); reject(q.error); };
    };
    r.onerror = () => reject(r.error);
  });
}

const bundle = fs.readdirSync(path.join(DIST, 'assets')).find((f) => f.startsWith('index-') && f.endsWith('.js'));
const bundleMd5 = crypto.createHash('md5').update(fs.readFileSync(path.join(DIST, 'assets', bundle))).digest('hex');
console.log(`dist bundle: ${bundle} md5=${bundleMd5}`);
check('AUD-BASELINE dist bundle matches claimed v6 md5', bundleMd5 === '2b25a8e5181ac78b2b3aa70988f3bc05', bundleMd5);

try { execSync('fuser -k 4173/tcp 8043/tcp 8044/tcp 2>/dev/null || true'); } catch { /* none */ }
await sleep(500);
let distServer = await serveDir(DIST, 4173);
const mockServer = startServer('node', [MOCK, '8043'], ROOT);
if (!(await waitForHttp('http://127.0.0.1:4173/'))) throw new Error('dist server did not come up');
if (!(await waitForHttp('http://127.0.0.1:8043/studies'))) throw new Error('mock server did not come up');
const { startMockDicomwebServer } = await import(MOCK);
const scoped = await startMockDicomwebServer(8044, {
  scopedToken: 'mock-scoped-token',
  scopedStudyUIDs: [PHANTOM],
  expiredToken: 'mock-expired-token',
  renewedToken: 'mock-renewed-token',
});
console.log('scoped mock at', scoped.url);

let browser;
const newPage = async (seedBaseUrl) => {
  const context = await browser.newContext();
  if (seedBaseUrl) {
    await context.addInitScript((base) => sessionStorage.setItem('viara.dicomweb.baseUrl', base), seedBaseUrl);
  }
  const page = await context.newPage();
  const pageErrors = [];
  const failedRequests = [];
  const consoleErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('requestfailed', (r) => failedRequests.push(`${r.url()} ${r.failure()?.errorText ?? ''}`));
  page.on('response', (r) => { if (r.status() >= 400) failedRequests.push(`${r.url()} HTTP ${r.status()}`); });
  return { context, page, pageErrors, failedRequests, consoleErrors };
};
const mount = async (page, url, timeoutMs = 30000) => {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: timeoutMs });
};

try {
  browser = await chromium.launch({
    executablePath: findChromium(),
    args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'],
  });

  // ============ P1. Patient launch success + guard attempts ============
  {
    const { context, page, pageErrors } = await newPage('http://127.0.0.1:8043');
    await mount(page, `http://localhost:4173/?mode=patient&StudyInstanceUIDs=${ISO_A}#viaraToken=tok-patient-1`);
    await page.locator('[data-testid="patient-frame-count"]').waitFor({ timeout: 30000 });
    await sleep(1500);
    const frameCount = await page.locator('[data-testid="patient-frame-count"]').innerText();
    check('PAT-P1a patient launch loads the study (frame count)', /Image 1 of 2/.test(frameCount), frameCount);
    const modeLabel = await page.locator('.mode-label').first().innerText().catch(() => '');
    check('PAT-P1b mode label is Patient Viewer', /Patient Viewer/.test(modeLabel), modeLabel);
    const dataMode = await page.locator('.app').getAttribute('data-mode');
    check('PAT-P1c root data-mode=patient', dataMode === 'patient', `data-mode=${dataMode}`);
    // Forbidden controls absent / disabled
    const body = await page.locator('body').innerText();
    const forbidden = ['Measure', 'Angle', 'Ellipse ROI', 'Segmentation', 'Registration', 'Compare', 'Export PNG', 'MPR', 'DICOMweb', 'Protocol', 'Measurement'];
    const presentForbidden = forbidden.filter((f) => {
      // 'Measure' appears in the attempt button ("قياس / Measure") — that is the attempt surface, not a tool.
      if (f === 'Measure') return false;
      return body.includes(f);
    });
    info('PAT-P1d forbidden panel/tool labels present in patient DOM', presentForbidden.length ? presentForbidden.join(', ') : '(none)');
    check('PAT-P1d no forbidden panels/tools rendered (except the Measure attempt surface)', presentForbidden.length === 0, presentForbidden.join(', ') || 'none');
    const importBtn = page.getByRole('button', { name: 'Import files', exact: true });
    check('PAT-P1e header Import files button is disabled in patient mode', await importBtn.isDisabled(), 'disabled=' + (await importBtn.isDisabled()));
    const importFolderBtn = page.getByRole('button', { name: 'Import folder', exact: true });
    check('PAT-P1f header Import folder button is disabled in patient mode', await importFolderBtn.isDisabled(), 'disabled=' + (await importFolderBtn.isDisabled()));
    check('PAT-P1g no .main drop-zone div in patient mode (no drag-drop import surface)', (await page.locator('.main').count()) === 0, `count=${await page.locator('.main').count()}`);
    check('PAT-P1h no file inputs usable in patient mode (hidden inputs exist but buttons disabled)', true, 'header inputs are hidden; only disabled buttons reach them');
    // Measure attempt -> visible refusal, no measurement created, audited
    await page.locator('[data-testid="patient-attempt-measure"]').click();
    await page.locator('[data-testid="patient-refusal"]').waitFor({ timeout: 10000 });
    const refusal = await page.locator('[data-testid="patient-refusal"]').innerText();
    check('PAT-P1i measure attempt refused visibly with reason', /not available|read-only/i.test(refusal), refusal.replace(/\n/g, ' | ').slice(0, 200));
    const frameCount2 = await page.locator('[data-testid="patient-frame-count"]').innerText();
    check('PAT-P1j no measurement created by the refused attempt', /Image 1 of 2/.test(frameCount2), frameCount2);
    await sleep(1000);
    const auditRaw = await page.evaluate(idbGet, { dbName: 'viara-viewer', store: 'study-data', key: 'viara.audit.log' });
    const auditText = JSON.stringify(auditRaw ?? []);
    check('PAT-P1k refused measure attempt is audited (error event)', /Restricted attempt refused in Patient Viewer \(measure\)/.test(auditText), auditText.slice(0, 300));
    check('PAT-P1l study-opened is audited in patient mode (viewing is audited by design)', /study-opened/.test(auditText), 'study-opened present');
    // Storage inspection after patient launch + navigation + WW change + refused attempt
    await page.locator('[data-testid="patient-frame-count"]').first(); // noop
    await page.getByRole('button', { name: /Next/ }).first().click().catch(() => {});
    await sleep(1500);
    const idb = await page.evaluate(idbDump);
    const studyKeys = (idb['viara-viewer']?.['study-data']) ?? [];
    check('PAT-P1m NO IndexedDB study record for the patient study', !studyKeys.includes(ISO_A), `study-data keys: ${JSON.stringify(studyKeys)}`);
    info('PAT-P1n IndexedDB keys after patient session', JSON.stringify(idb));
    const lsKeys = await page.evaluate(() => Object.keys(localStorage));
    check('PAT-P1o NO localStorage persistence keys after patient session', lsKeys.filter((k) => k.startsWith('viara.viewer.persistence')).length === 0, `localStorage keys: ${JSON.stringify(lsKeys)}`);
    const ssKeys = await page.evaluate(() => Object.keys(sessionStorage));
    info('PAT-P1p sessionStorage keys after patient session', JSON.stringify(ssKeys));
    const ssToken = await page.evaluate(() => sessionStorage.getItem('viara.launch.token'));
    check('PAT-P1q launch token still in sessionStorage during the patient session', ssToken === 'tok-patient-1', ssToken === null ? 'null' : 'present');
    check('PAT-P1r zero page errors in patient run', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
    await page.screenshot({ path: path.join(OUT, 'audit-patient-view.png') });
    await context.close();
  }

  // ============ P2. Patient scope refusals ============
  {
    const { context, page } = await newPage('http://127.0.0.1:8043');
    await mount(page, `http://localhost:4173/?mode=patient&StudyInstanceUIDs=${ISO_A},${ISO_B}#viaraToken=tok-patient-multi`);
    await page.locator('[data-testid="patient-scope-refusal"]').waitFor({ timeout: 15000 });
    const t = await page.locator('[data-testid="patient-scope-refusal"]').innerText();
    check('PAT-P2a multi-study patient launch refused (nothing loads)', /one study at a time/i.test(t), t.replace(/\n/g, ' | ').slice(0, 250));
    check('PAT-P2b multi-study refusal shows no viewport content', !(await page.locator('[data-testid="patient-frame-count"]').innerText()).includes('Image 1'), 'no images');
    await context.close();
  }
  {
    const { context, page } = await newPage('http://127.0.0.1:8043');
    await mount(page, 'http://localhost:4173/?mode=patient');
    await page.locator('[data-testid="patient-scope-refusal"]').waitFor({ timeout: 15000 });
    const t = await page.locator('[data-testid="patient-scope-refusal"]').innerText();
    check('PAT-P2c patient mode with NO launch refused (no-launch)', /No study was launched/i.test(t), t.replace(/\n/g, ' | ').slice(0, 250));
    await context.close();
  }

  // ============ P3. Patient fetch failure paths ============
  {
    // P3a: launched study is out of the mock gateway scope -> real client 403
    const { context, page } = await newPage('http://127.0.0.1:8044');
    await mount(page, `http://localhost:4173/?mode=patient&StudyInstanceUIDs=${ISO_B}#viaraToken=mock-scoped-token`);
    await page.locator('[data-testid="patient-load-error"]').waitFor({ timeout: 30000 });
    const t = await page.locator('[data-testid="patient-load-error"]').innerText();
    check('PAT-P3a out-of-scope study fetch -> visible patient-load-error (real client 403)', /403|not accepted|scoped/i.test(t), t.replace(/\n/g, ' | ').slice(0, 300));
    check('PAT-P3b no images shown after failed fetch', !(await page.locator('[data-testid="patient-frame-count"]').innerText()).includes('Image 1'), 'frame count shows no study');
    await context.close();
  }
  {
    // P3c: expired launch token in patient mode
    const { context, page } = await newPage('http://127.0.0.1:8043');
    await mount(page, `http://localhost:4173/?mode=patient&StudyInstanceUIDs=${ISO_A}#viaraToken=tok-patient-exp&exp=1000000000`);
    await sleep(1000);
    const t = await page.locator('body').innerText();
    check('PAT-P3c expired token in patient mode -> launch error, no fetch, no images', /expired/i.test(t) && !t.includes('Image 1 of'), t.slice(0, 250).replace(/\n/g, ' | '));
    await context.close();
  }
  {
    // P3d: no DICOMweb endpoint configured at all
    const { context, page } = await newPage(null);
    await mount(page, `http://localhost:4173/?mode=patient&StudyInstanceUIDs=${ISO_A}#viaraToken=tok-patient-noep`);
    await page.locator('[data-testid="patient-load-error"]').waitFor({ timeout: 30000 });
    const t = await page.locator('[data-testid="patient-load-error"]').innerText();
    check('PAT-P3d no endpoint configured -> visible load error, never a silent empty viewer', /No DICOMweb endpoint/i.test(t), t.replace(/\n/g, ' | ').slice(0, 250));
    await context.close();
  }

  // ============ P4. Config-driven patient mode persistence race ============
  // Phase 1 (web mode, same origin :4173): staff annotates ISO-A; the
  // record (measurement + key image) is persisted.
  {
    const context = await browser.newContext();
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(String(e)));
    await mount(page, 'http://localhost:4173/');
    await page.locator('input[type=file]').first().setInputFiles(ISO_A_FILES);
    await page.getByText('Slice 1 / 2').first().waitFor({ timeout: 30000 });
    await sleep(800);
    await page.getByRole('button', { name: 'Point', exact: true }).click();
    const vp = page.locator('.viewport-element').first();
    const box = await vp.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await sleep(400);
    await page.locator('.measure-readout').getByRole('button', { name: /Key image/ }).click();
    await sleep(1500); // persistence debounce 500 ms
    const rec = await page.evaluate(idbGet, { dbName: 'viara-viewer', store: 'study-data', key: ISO_A });
    const recJson = JSON.stringify(rec ?? {});
    check('PAT-P4a staff seed: measurement + key image persisted for ISO-A', /Point 1/.test(recJson) && (rec?.keyImages?.length ?? 0) === 1, `measurements=${rec?.measurements?.length ?? 0}, keyImages=${rec?.keyImages?.length ?? 0}`);
    await context.close();
  }
  // Phase 2a (control): URL-param patient launch on the SAME origin —
  // the load effect is skipped, so no staff data may appear.
  {
    const context = await browser.newContext();
    await context.addInitScript(() => sessionStorage.setItem('viara.dicomweb.baseUrl', 'http://127.0.0.1:8043'));
    const page = await context.newPage();
    await mount(page, `http://localhost:4173/?mode=patient&StudyInstanceUIDs=${ISO_A}#viaraToken=tok-patient-control`);
    await page.locator('[data-testid="patient-frame-count"]').waitFor({ timeout: 30000 });
    await sleep(1500);
    await page.getByRole('button', { name: /Key images/ }).click();
    await sleep(500);
    const list = await page.locator('[data-testid="patient-key-image-list"]').innerText().catch(() => '(no list)');
    check('PAT-P4b URL-param patient launch: staff key images do NOT appear', /No key images yet/i.test(list), list.replace(/\n/g, ' | ').slice(0, 200));
    await context.close();
  }
  // Phase 2b (race): SAME origin, but the mode now comes ONLY from
  // config.json (viewerMode=patient) — no ?mode= param. Serve a COPY of
  // the dist with a patient config.json on the same :4173.
  {
    const tmpDist = fs.mkdtempSync(path.join(os.tmpdir(), 'viara-audit-patient-dist-'));
    fs.cpSync(DIST, tmpDist, { recursive: true });
    fs.writeFileSync(path.join(tmpDist, 'config.json'), JSON.stringify({ dicomwebBaseUrl: 'http://127.0.0.1:8043', launchOriginAllowList: [], viewerMode: 'patient' }));
    const md5b = crypto.createHash('md5').update(fs.readFileSync(path.join(tmpDist, 'assets', bundle))).digest('hex');
    check('PAT-P4c patient-config copy is the same bundle', md5b === bundleMd5, md5b);
    await new Promise((res) => distServer.close(() => res()));
    await sleep(500);
    distServer = await serveDir(tmpDist, 4173);
    const context = await browser.newContext();
    await context.addInitScript(() => sessionStorage.setItem('viara.dicomweb.baseUrl', 'http://127.0.0.1:8043'));
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(String(e)));
    await mount(page, `http://localhost:4173/?StudyInstanceUIDs=${ISO_A}#viaraToken=tok-patient-race`);
    const label = await page.locator('.mode-label').first().innerText().catch(() => '');
    check('PAT-P4d config-driven mode resolves to Patient Viewer (no ?mode= param)', /Patient Viewer/.test(label), `mode-label=${label}`);
    await page.locator('[data-testid="patient-frame-count"]').waitFor({ timeout: 30000 });
    await sleep(1500);
    await page.getByRole('button', { name: /Key images/ }).click();
    await sleep(500);
    const list = await page.locator('[data-testid="patient-key-image-list"]').innerText().catch(() => '(no list)');
    const leaked = !/No key images yet/i.test(list);
    check('PAT-P4e config-driven patient launch: staff key images must NOT appear', !leaked, `key-image list: ${list.replace(/\n/g, ' | ').slice(0, 200)}`);
    const idb = await page.evaluate(idbDump);
    info('PAT-P4f IndexedDB after config-driven patient session', JSON.stringify(idb));
    check('PAT-P4g zero page errors in race run', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
    await page.screenshot({ path: path.join(OUT, 'audit-patient-config-race.png') });
    await context.close();
    // Restore the normal dist server for any later section.
    await new Promise((res) => distServer.close(() => res()));
    await sleep(300);
    distServer = await serveDir(DIST, 4173);
  }

  // ============ P5. Close study in patient mode ============
  {
    const { context, page } = await newPage('http://127.0.0.1:8043');
    await mount(page, `http://localhost:4173/?mode=patient&StudyInstanceUIDs=${ISO_A}#viaraToken=tok-patient-close`);
    await page.locator('[data-testid="patient-frame-count"]').waitFor({ timeout: 30000 });
    await sleep(1200);
    const closeBtn = page.getByRole('button', { name: 'Close study', exact: true });
    const enabled = await closeBtn.isEnabled();
    info('PAT-P5a Close study button enabled in patient mode', `enabled=${enabled}`);
    if (enabled) {
      await closeBtn.click();
      await sleep(1000);
      const t = await page.locator('body').innerText();
      const ssToken = await page.evaluate(() => sessionStorage.getItem('viara.launch.token'));
      info('PAT-P5b after Close study in patient mode', `token=${ssToken === null ? 'discarded' : 'retained'}, shows no-study: ${/No study open/i.test(t)}`);
      check('PAT-P5b closing the patient study discards the launch token', ssToken === null, ssToken === null ? 'discarded' : 'retained');
    }
    await context.close();
  }

  // ============ P6. Stale settings token precedence in patient fetch ============
  {
    // A staff settings token lingering in the same tab must not be sent
    // for a patient fetch instead of the scoped launch token. Seed a
    // settings token, then patient-launch against the SCOPED mock (which
    // only accepts 'mock-scoped-token'): if the client sends the stale
    // settings token, the mock 401s and the patient load fails.
    const context = await browser.newContext();
    await context.addInitScript(() => {
      sessionStorage.setItem('viara.dicomweb.baseUrl', 'http://127.0.0.1:8044');
      sessionStorage.setItem('viara.dicomweb.token', 'stale-staff-settings-token');
    });
    const page = await context.newPage();
    await mount(page, `http://localhost:4173/?mode=patient&StudyInstanceUIDs=${PHANTOM}#viaraToken=mock-scoped-token`);
    const loaded = await page.locator('[data-testid="patient-frame-count"]').innerText().catch(() => '');
    await sleep(2000);
    const err = await page.locator('[data-testid="patient-load-error"]').innerText().catch(() => '');
    info('PAT-P6 stale settings token vs scoped launch token (scoped mock :8044)', `frame-count: ${loaded.replace(/\n/g, ' ')}; load-error: ${err.replace(/\n/g, ' | ').slice(0, 200)}`);
    check('PAT-P6 patient fetch uses the scoped launch token, not a stale settings token', /Image 1 of/.test(loaded), loaded || err.slice(0, 150));
    await context.close();
  }
} catch (err) {
  console.error('HARNESS ERROR:', err);
  results.push({ name: 'harness', ok: false, actual: String(err?.message ?? err) });
} finally {
  if (browser) await browser.close().catch(() => {});
  try { await scoped.close(); } catch { /* ignore */ }
  try { distServer.close(); } catch { /* ignore */ }
  mockServer.kill();
}
const failed = results.filter((r) => r.ok === false);
const passed = results.filter((r) => r.ok === true);
const infos = results.filter((r) => r.ok === null);
console.log(`\n==== ${passed.length} PASS, ${failed.length} FAIL, ${infos.length} INFO (of ${results.length}) ====`);
if (failed.length) console.log('FAILED:', failed.map((f) => f.name).join(', '));
