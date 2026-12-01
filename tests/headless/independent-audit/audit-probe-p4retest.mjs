#!/usr/bin/env node
/**
 * INDEPENDENT AUDIT probe — P4 retest (diagnostic): does the staff seed
 * (point measurement + key image for ISO-A) actually persist, and does a
 * config-driven patient launch (mode from config.json only) leak staff
 * key images into PatientView?
 *
 * Also re-checks P3c wording (expired token in patient mode).
 *
 * Auditor-owned harness. Serves the exact shipped dist over HTTP on
 * :4173, mock DICOMweb on :8043, drives headless Chromium.
 *
 * Usage: node tests/headless/independent-audit/audit-probe-p4retest.mjs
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
  async function mount(page, url) {
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.getByText('Viewer ready').first().waitFor({ timeout: 30000 });
  }

  // ---- Phase 1: staff seed in web mode (same origin :4173) ----
  let seedOk = false;
  {
    const context = await browser.newContext();
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(String(e)));
    await mount(page, 'http://localhost:4173/');
    await page.locator('input[type=file]').first().setInputFiles(ISO_A_FILES);
    await page.getByText('Slice 1 / 2').first().waitFor({ timeout: 30000 });
    await sleep(1000);
    const panel = page.locator('section[aria-label="Measurements and key images"]');
    await page.getByRole('button', { name: 'Point', exact: true }).click();
    const vp = page.locator('.viewport-element').first();
    const box = await vp.boundingBox();
    info('P4R-viewport box', JSON.stringify(box));
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    // Poll for the point to appear in the measurements panel.
    let panelText = '';
    for (let i = 0; i < 10; i++) {
      await sleep(500);
      panelText = await panel.innerText().catch(() => '');
      if (panelText.includes('Point 1')) break;
    }
    info('P4R-panel after point click', panelText.replace(/\n/g, ' | ').slice(0, 200));
    check('P4R-a point measurement appears in the panel', panelText.includes('Point 1'), panelText.slice(0, 120).replace(/\n/g, ' | '));
    // Mark it as a key image.
    const keyBtn = page.locator('.measure-readout').getByRole('button', { name: /Key image/ });
    const keyBtnCount = await keyBtn.count();
    info('P4R-key-image buttons found', String(keyBtnCount));
    if (keyBtnCount > 0) {
      await keyBtn.first().click();
      await sleep(500);
    }
    // Poll IndexedDB for the persisted record. NOTE: the record is
    // stored as a JSON STRING, not an object — parse before inspecting.
    let rec = null;
    for (let i = 0; i < 16; i++) {
      await sleep(500);
      const raw = await page.evaluate(idbGet, { dbName: 'viara-viewer', store: 'study-data', key: ISO_A });
      rec = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (rec && (rec.measurements?.length ?? 0) >= 1 && (rec.keyImages?.length ?? 0) >= 1) break;
    }
    info('P4R-persisted record', JSON.stringify(rec ?? null).slice(0, 600));
    seedOk = !!(rec && /Point 1/.test(JSON.stringify(rec)) && (rec.keyImages?.length ?? 0) === 1);
    check('P4R-b staff seed persisted (measurement + 1 key image)', seedOk,
      `measurements=${rec?.measurements?.length ?? 0}, keyImages=${rec?.keyImages?.length ?? 0}, pageErrors=${pageErrors.join('|') || 'none'}`);
    await context.close();
  }

  // ---- Phase 2b (race): mode ONLY from config.json, same origin ----
  if (seedOk) {
    const tmpDist = fs.mkdtempSync(path.join(os.tmpdir(), 'viara-audit-patient-dist-'));
    fs.cpSync(DIST, tmpDist, { recursive: true });
    fs.writeFileSync(path.join(tmpDist, 'config.json'), JSON.stringify({ dicomwebBaseUrl: 'http://127.0.0.1:8043', launchOriginAllowList: [], viewerMode: 'patient' }));
    const md5b = crypto.createHash('md5').update(fs.readFileSync(path.join(tmpDist, 'assets', bundle))).digest('hex');
    check('P4R-c patient-config copy is the same bundle', md5b === bundleMd5, md5b);
    await new Promise((res) => distServer.close(() => res()));
    await sleep(500);
    distServer = await serveDir(tmpDist, 4173);
    const context = await browser.newContext();
    await context.addInitScript(() => sessionStorage.setItem('viara.dicomweb.baseUrl', 'http://127.0.0.1:8043'));
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(String(e)));
    await mount(page, `http://localhost:4173/?StudyInstanceUIDs=${ISO_A}#viaraToken=tok-patient-race2`);
    const label = await page.locator('.mode-label').first().innerText().catch(() => '');
    check('P4R-d config-driven mode resolves to Patient Viewer (no ?mode= param)', /Patient Viewer/.test(label), `mode-label=${label}`);
    await page.locator('[data-testid="patient-frame-count"]').waitFor({ timeout: 30000 });
    await sleep(1500);
    await page.getByRole('button', { name: /Key images/ }).click();
    await sleep(500);
    const list = await page.locator('[data-testid="patient-key-image-list"]').innerText().catch(() => '(no list)');
    const leaked = !/No key images yet/i.test(list);
    info('P4R-e key-image list in config-driven patient session', list.replace(/\n/g, ' | ').slice(0, 300));
    check('P4R-e config-driven patient launch: staff key images must NOT appear', !leaked, leaked ? `LEAKED: ${list.slice(0, 200)}` : 'no key images shown');
    // Did the patient session touch the staff record?
    const recAfterRaw = await page.evaluate(idbGet, { dbName: 'viara-viewer', store: 'study-data', key: ISO_A });
    const recAfter = typeof recAfterRaw === 'string' ? JSON.parse(recAfterRaw) : recAfterRaw;
    info('P4R-f staff record after patient session', `measurements=${recAfter?.measurements?.length ?? 0}, keyImages=${recAfter?.keyImages?.length ?? 0}`);
    check('P4R-g zero page errors in race run', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
    await page.screenshot({ path: path.join(OUT, 'audit-patient-config-race-retest.png') });
    await context.close();
    await new Promise((res) => distServer.close(() => res()));
    await sleep(300);
    distServer = await serveDir(DIST, 4173);
  } else {
    info('P4R-race skipped', 'seed failed; race test remains inconclusive');
  }

  // ---- P3c re-check: expired token in patient mode, exact wording ----
  {
    const context = await browser.newContext();
    await context.addInitScript(() => sessionStorage.setItem('viara.dicomweb.baseUrl', 'http://127.0.0.1:8043'));
    const page = await context.newPage();
    await mount(page, `http://localhost:4173/?mode=patient&StudyInstanceUIDs=${ISO_A}#viaraToken=tok-patient-exp&exp=1000000000`);
    await sleep(1500);
    const t = await page.locator('body').innerText();
    const hasExpired = /expired/i.test(t);
    const hasNoStudy = /No study was launched/i.test(t);
    const hasImages = t.includes('Image 1 of');
    info('P3R-c expired token in patient mode', `expired-word=${hasExpired}, no-launch-screen=${hasNoStudy}, images=${hasImages}`);
    info('P3R-c body text', t.replace(/\n/g, ' | ').slice(0, 500));
    check('P3R-c expired token loads nothing', !hasImages, hasImages ? 'images shown' : 'no images');
    await context.close();
  }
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
