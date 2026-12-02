#!/usr/bin/env node
/**
 * Final-look screenshots for the user — one per viewer mode.
 *
 * Serves apps/viewer/dist on :4173 (+ mock DICOMweb on :8043 for the
 * patient launch) and drives headless Chromium with the same conventions
 * as tests/headless/milestone-c-check.mjs.
 *
 * Shots (artifacts/validation/):
 *   final-look-web.png     — Web Viewer, phantom loaded, 50.0 mm measurement
 *   final-look-desktop.png — Desktop Workstation mode (?mode=desktop), same
 *   final-look-patient.png — Patient Viewer, single-study launch via mock
 *
 * Usage: node tests/headless/final-look-screenshots.mjs [--keep-servers]
 * Requires a production build first: cd apps/viewer && npm run build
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
const DIST = path.join(VIEWER, 'dist');
const ARTIFACTS = path.join(ROOT, 'artifacts/validation');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'viara-shots-'));
const KEEP_SERVERS = process.argv.includes('--keep-servers');

const PHANTOM = [1, 2, 3, 4, 5].map((n) => path.join(ROOT, 'datasets/synthetic-ct-phantom', `IM-000${n}.dcm`));
const PHANTOM_UID = '1.2.826.0.1.3680043.8.498.38038141909108577931230305512492347028';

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
      const res = await fetch(url);
      if (res.ok || res.status === 404) return true;
    } catch { /* not up yet */ }
    await sleep(250);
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
function runMapMarkers(png, threshold = 100) {
  return new Promise((resolve, reject) => {
    execFile('python3', [path.join(__dirname, 'map_markers.py'), png, String(threshold)], (err, stdout) => {
      if (err) return reject(err);
      resolve(JSON.parse(stdout));
    });
  });
}

try { execSync('fuser -k 4173/tcp 8043/tcp 2>/dev/null || true'); } catch { /* nothing listening */ }
await sleep(500);

const distServer = startServer('python3', ['-m', 'http.server', '4173', '--directory', DIST], ROOT);
const mockServer = startServer('node', [path.join(VIEWER, 'tests/mock-dicomweb-server.mjs'), '8043'], ROOT);

let browser;
const shots = [];
try {
  if (!(await waitForHttp('http://localhost:4173/'))) throw new Error('dist server did not come up');
  if (!(await waitForHttp('http://localhost:8043/studies'))) throw new Error('mock DICOMweb server did not come up');
  console.log('servers up: dist :4173, mock DICOMweb :8043');

  browser = await chromium.launch({
    executablePath: findChromium(),
    args: ['--no-sandbox', '--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader'],
  });

  // ---- shared: load phantom + draw the 50.0 mm distance ----------------
  async function loadPhantomWithMeasurement(page) {
    await page.locator('input[type=file]').first().setInputFiles(PHANTOM);
    await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
    await page.locator('input[aria-label^="Frame number"]').first().fill('3');
    await page.getByText('Slice 3 / 5').first().waitFor({ timeout: 15000 });
    await sleep(800);
    const el = page.locator('.viewport-element').first();
    const box = await el.boundingBox();
    const shot = path.join(TMP, 'viewport.png');
    await el.screenshot({ path: shot });
    const { clusters } = await runMapMarkers(shot, 100);
    let best = null;
    for (let i = 0; i < clusters.length; i++) {
      for (let j = 0; j < clusters.length; j++) {
        if (i === j) continue;
        const a = clusters[i], b = clusters[j];
        if (Math.abs(a.cy - b.cy) > 3 || b.cx <= a.cx) continue;
        const scale = (b.cx - a.cx) / 100;
        if (scale < 1 || scale > 4) continue;
        const predC = { x: a.cx, y: a.cy - 50 * scale };
        const c = clusters.find((k) => k !== a && k !== b && Math.hypot(k.cx - predC.x, k.cy - predC.y) < 8);
        if (!c) continue;
        const score = Math.min(a.n, b.n, c.n);
        if (!best || score > best.score) best = { score, a, b, c, scale };
      }
    }
    if (!best) throw new Error('no marker triplet found for measurement');
    const { a: A, b: B, scale } = best;
    const offX = A.cx - 78 * scale;
    const offY = A.cy - 128 * scale;
    const toCanvas = (row, col) => ({ x: box.x + offX + col * scale, y: box.y + offY + row * scale });
    await page.getByRole('button', { name: 'Measure', exact: true }).click();
    let p = toCanvas(128, 78); await page.mouse.click(p.x, p.y);
    p = toCanvas(128, 178); await page.mouse.click(p.x, p.y);
    await sleep(500);
    const text = await page.locator('.measure-readout').first().innerText().catch(() => '');
    console.log('  measurement readout:', text.trim().replace(/\s+/g, ' '));
    if (!text.includes('50.0 mm')) throw new Error(`measurement did not read 50.0 mm: ${text}`);
  }

  // ---- 1. Web Viewer ----------------------------------------------------
  {
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto('http://localhost:4173/', { waitUntil: 'domcontentloaded' });
    await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
    await loadPhantomWithMeasurement(page);
    await sleep(400);
    const out = path.join(ARTIFACTS, 'final-look-web.png');
    await page.screenshot({ path: out });
    shots.push(out);
    console.log('shot:', out, '| page errors:', errors.length ? errors.join(' | ') : 'none');
    await context.close();
  }

  // ---- 2. Desktop Workstation (?mode=desktop) ---------------------------
  {
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto('http://localhost:4173/?mode=desktop', { waitUntil: 'domcontentloaded' });
    await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
    await loadPhantomWithMeasurement(page);
    await sleep(400);
    const out = path.join(ARTIFACTS, 'final-look-desktop.png');
    await page.screenshot({ path: out });
    shots.push(out);
    console.log('shot:', out, '| page errors:', errors.length ? errors.join(' | ') : 'none');
    await context.close();
  }

  // ---- 3. Patient Viewer (single-study launch via mock gateway) ---------
  {
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.addInitScript(() => {
      sessionStorage.setItem('viara.dicomweb.baseUrl', 'http://127.0.0.1:8043');
    });
    await page.goto(
      `http://localhost:4173/?mode=patient&StudyInstanceUIDs=${PHANTOM_UID}#viaraToken=modes-check-token`,
      { waitUntil: 'domcontentloaded' },
    );
    await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
    await sleep(1200);
    const out = path.join(ARTIFACTS, 'final-look-patient.png');
    await page.screenshot({ path: out });
    shots.push(out);
    console.log('shot:', out, '| page errors:', errors.length ? errors.join(' | ') : 'none');
    await context.close();
  }

  console.log('DONE:', shots.join(', '));
} finally {
  if (browser) await browser.close();
  if (!KEEP_SERVERS) { distServer.kill(); mockServer.kill(); }
}
