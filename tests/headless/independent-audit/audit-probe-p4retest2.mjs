#!/usr/bin/env node
/**
 * INDEPENDENT AUDIT probe — P4 retest #2 (shared-context race test).
 *
 * Correction to the earlier P4 runs: Playwright `browser.newContext()`
 * gives each context ISOLATED storage (separate IndexedDB). The earlier
 * P4a/P4b/P4e runs used a fresh context per phase, so the patient phase
 * could never see the staff record — the race test was vacuous and
 * P4R-f's "measurements=0, keyImages=0" was context isolation, not the
 * app overwriting anything.
 *
 * This probe uses ONE browser context for all phases (the real-world
 * shape: staff tab and patient tab in the same browser profile share
 * IndexedDB for the origin). It seeds staff data in web mode, then
 * opens a config-driven patient session (mode ONLY from config.json,
 * no ?mode= param) in the SAME context and checks whether staff key
 * images leak into PatientView.
 *
 * Usage: node tests/headless/independent-audit/audit-probe-p4retest2.mjs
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
function parseRec(raw) {
  return typeof raw === 'string' ? JSON.parse(raw) : raw;
}

const bundle = fs.readdirSync(path.join(DIST, 'assets')).find((f) => f.startsWith('index-') && f.endsWith('.js'));
const bundleMd5 = crypto.createHash('md5').update(fs.readFileSync(path.join(DIST, 'assets', bundle))).digest('hex');
console.log(`dist bundle: ${bundle} md5=${bundleMd5}`);

try { execSync('fuser -k 4173/tcp 8043/tcp 8044/tcp 2>/dev/null || true'); } catch { /* none */ }
await sleep(500);
let distServer = await serveDir(DIST, 4173);
const mockServer = startServer('node', [MOCK, '8043'], ROOT);
if (!(await waitForHttp('http://127.0.0.1:4173/'))) throw new Error('dist server did not come up');
if (!(await waitForHttp('http://127.0.0.1:8043/studies'))) throw new Error('mock server did not come up');

let browser;
try {
  browser = await chromium.launch({
    executablePath: findChromium(),
    args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'],
  });
  // ONE context for the whole probe — staff and patient pages share storage.
  const context = await browser.newContext();
  const pageErrors = [];
  async function mount(page, url) {
    page.on('pageerror', (e) => pageErrors.push(String(e)));
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.getByText('Viewer ready').first().waitFor({ timeout: 30000 });
  }

  // ---- Phase 1: staff seed in web mode ----
  const staffPage = await context.newPage();
  await mount(staffPage, 'http://localhost:4173/');
  await staffPage.locator('input[type=file]').first().setInputFiles(ISO_A_FILES);
  await staffPage.getByText('Slice 1 / 2').first().waitFor({ timeout: 30000 });
  await sleep(1000);
  const panel = staffPage.locator('section[aria-label="Measurements and key images"]');
  await staffPage.getByRole('button', { name: 'Point', exact: true }).click();
  const vp = staffPage.locator('.viewport-element').first();
  const box = await vp.boundingBox();
  await staffPage.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  let panelText = '';
  for (let i = 0; i < 10; i++) {
    await sleep(500);
    panelText = await panel.innerText().catch(() => '');
    if (panelText.includes('Point 1')) break;
  }
  check('P4S-a staff point appears in panel', panelText.includes('Point 1'), panelText.slice(0, 100).replace(/\n/g, ' | '));
  const keyBtn = staffPage.locator('.measure-readout').getByRole('button', { name: /Key image/ });
  if ((await keyBtn.count()) > 0) await keyBtn.first().click();
  let rec = null;
  for (let i = 0; i < 16; i++) {
    await sleep(500);
    rec = parseRec(await staffPage.evaluate(idbGet, { dbName: 'viara-viewer', store: 'study-data', key: ISO_A }));
    if (rec && (rec.measurements?.length ?? 0) >= 1 && (rec.keyImages?.length ?? 0) >= 1) break;
  }
  const seedOk = !!(rec && (rec.measurements?.length ?? 0) === 1 && (rec.keyImages?.length ?? 0) === 1);
  check('P4S-b staff seed persisted (1 measurement + 1 key image)', seedOk,
    `measurements=${rec?.measurements?.length ?? 0}, keyImages=${rec?.keyImages?.length ?? 0}`);

  if (seedOk) {
    // ---- Phase 2: config-driven patient session, SAME context ----
    const tmpDist = fs.mkdtempSync(path.join(os.tmpdir(), 'viara-audit-patient-dist-'));
    fs.cpSync(DIST, tmpDist, { recursive: true });
    fs.writeFileSync(path.join(tmpDist, 'config.json'), JSON.stringify({ dicomwebBaseUrl: 'http://127.0.0.1:8043', launchOriginAllowList: [], viewerMode: 'patient' }));
    await new Promise((res) => distServer.close(() => res()));
    await sleep(500);
    distServer = await serveDir(tmpDist, 4173);

    const patientPage = await context.newPage();
    // Prove storage is shared within this context BEFORE the patient app loads:
    // navigate to a same-origin static document (no app JS) and read the record.
    await patientPage.goto('http://localhost:4173/config.json', { waitUntil: 'domcontentloaded' });
    const recShared = parseRec(await patientPage.evaluate(idbGet, { dbName: 'viara-viewer', store: 'study-data', key: ISO_A }).catch(() => null));
    info('P4S-c record visible from patient page before load (shared-context proof)',
      recShared ? `measurements=${recShared.measurements?.length ?? 0}, keyImages=${recShared.keyImages?.length ?? 0}` : 'NOT VISIBLE (contexts isolated?)');
    check('P4S-c staff record is visible in the patient page context (shared storage)', !!recShared && (recShared.keyImages?.length ?? 0) === 1,
      recShared ? `keyImages=${recShared.keyImages?.length ?? 0}` : 'record not visible');

    await mount(patientPage, `http://localhost:4173/?StudyInstanceUIDs=${ISO_A}#viaraToken=tok-patient-race3`);
    const label = await patientPage.locator('.mode-label').first().innerText().catch(() => '');
    check('P4S-d config-driven mode resolves to Patient Viewer (no ?mode= param)', /Patient Viewer/.test(label), `mode-label=${label}`);
    await patientPage.locator('[data-testid="patient-frame-count"]').waitFor({ timeout: 30000 });
    await sleep(1500);
    await patientPage.getByRole('button', { name: /Key images/ }).click();
    await sleep(500);
    const list = await patientPage.locator('[data-testid="patient-key-image-list"]').innerText().catch(() => '(no list)');
    const leaked = !/No key images yet/i.test(list);
    info('P4S-e key-image list in config-driven patient session', list.replace(/\n/g, ' | ').slice(0, 300));
    check('P4S-e config-driven patient launch: staff key images must NOT appear', !leaked, leaked ? `LEAKED: ${list.slice(0, 200)}` : 'no key images shown');
    const recAfter = parseRec(await patientPage.evaluate(idbGet, { dbName: 'viara-viewer', store: 'study-data', key: ISO_A }));
    info('P4S-f staff record after patient session', recAfter
      ? `measurements=${recAfter.measurements?.length ?? 0}, keyImages=${recAfter.keyImages?.length ?? 0}` : 'record ABSENT');
    check('P4S-f patient session did not destroy the staff record', !!recAfter && (recAfter.measurements?.length ?? 0) === 1 && (recAfter.keyImages?.length ?? 0) === 1,
      recAfter ? `measurements=${recAfter.measurements?.length ?? 0}, keyImages=${recAfter.keyImages?.length ?? 0}` : 'record absent');
    await patientPage.screenshot({ path: path.join(OUT, 'audit-patient-config-race-shared.png') });
    await patientPage.close();

    // Restore normal dist; staff page reloads and re-imports — is Point 1 still there?
    await new Promise((res) => distServer.close(() => res()));
    await sleep(300);
    distServer = await serveDir(DIST, 4173);
    await staffPage.goto('http://localhost:4173/', { waitUntil: 'domcontentloaded' });
    await staffPage.getByText('Viewer ready').first().waitFor({ timeout: 30000 });
    await staffPage.locator('input[type=file]').first().setInputFiles(ISO_A_FILES);
    await staffPage.getByText('Slice 1 / 2').first().waitFor({ timeout: 30000 });
    await sleep(1200);
    const panelAfter = await staffPage.locator('section[aria-label="Measurements and key images"]').innerText().catch(() => '');
    check('P4S-g staff point + key image survive after the patient session', panelAfter.includes('Point 1'), panelAfter.slice(0, 150).replace(/\n/g, ' | '));
  }
  check('P4S-h zero page errors in shared-context run', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
  await context.close();
} catch (err) {
  console.error('HARNESS ERROR:', err);
  results.push({ name: 'harness', ok: false, actual: String(err?.message ?? err) });
} finally {
  if (browser) await browser.close().catch(() => {});
  try { distServer.close(); } catch { /* ignore */ }
  mockServer.kill();
}
const failed = results.filter((r) => r.ok === false);
const passed = results.filter((r) => r.ok === true);
const infos = results.filter((r) => r.ok === null);
console.log(`\n==== ${passed.length} PASS, ${failed.length} FAIL, ${infos.length} INFO (of ${results.length}) ====`);
if (failed.length) console.log('FAILED:', failed.map((f) => f.name).join(', '));
