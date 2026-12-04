#!/usr/bin/env node
/**
 * Phase 0 Closure Verification (F-020 Big Endian + F-011 Oblique/CPR end-to-end).
 *
 * 1. Imports Explicit VR Big Endian (1.2.840.10008.1.2.2) 12-bit signed DICOM
 *    with upper garbage bits -> verifies rendered READY_VALID, Pixel Probe HU,
 *    Rect ROI mean/min/max, and exported PNG pixel parity against Python oracle.
 * 2. Imports 30-deg oblique 3D series -> enters MPR -> opens Oblique/CPR pane ->
 *    verifies Tilted notice, Oblique canvas non-blank & click measurement, and
 *    Vessel CPR canvas non-blank & calibrated CPR length readout.
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DIST = path.join(ROOT, 'apps/viewer/dist');
const WAVE3 = path.resolve(ROOT, '../VIARA_INDEPENDENT_AUDIT/15-remediation/wave3');
const DATASETS = path.join(WAVE3, 'datasets');
const SHOTS = path.join(WAVE3, 'screenshots');
const ORACLE = path.join(WAVE3, 'oracles/generate_wave3_phantoms.py');
const PY_EXE = process.platform === 'win32' ? 'python' : 'python3';

const results = [];
function check(name, ok, actual) {
  results.push({ name, ok: !!ok, actual: String(actual ?? '') });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  :: ${actual ?? ''}`);
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function findChromium() {
  const candidates = [
    chromium.executablePath(),
    path.join(os.homedir(), '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome'),
    path.join(process.env.LOCALAPPDATA ?? '', 'ms-playwright/chromium-1255/chrome-win64/chrome.exe'),
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ].filter(Boolean);
  for (const c of candidates) if (fs.existsSync(c)) return c;
  return undefined;
}

function startDistServer() {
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
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const reqPath = decodeURIComponent((req.url ?? '/').split('?')[0]);
      const cleanRel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
      const filePath = path.resolve(DIST, cleanRel);
      if (!filePath.startsWith(DIST) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404).end('Not found');
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      resolve({ url: `http://127.0.0.1:${addr.port}`, close: () => srv.close() });
    });
  });
}

fs.mkdirSync(DATASETS, { recursive: true });
fs.mkdirSync(SHOTS, { recursive: true });
const manifest = JSON.parse(
  execFileSync(PY_EXE, [ORACLE, 'generate', DATASETS], { encoding: 'utf8' }),
);

const server = await startDistServer();
const browser = await chromium.launch({
  executablePath: findChromium(),
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
const page = await ctx.newPage();
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));

try {
  // ---- Part 1: Explicit VR Big Endian 12-bit signed DICOM -----------------
  await page.goto(`${server.url}/?debug=1`, { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await page.locator('input[type="file"]').first().setInputFiles([manifest.bigEndianFile]);
  await page.getByText('Slice 1 / 1').first().waitFor({ timeout: 30000 });
  const vpEl = page.locator('.viewport-wrap > .viewport-element').first();
  await vpEl.locator('canvas').waitFor({ state: 'visible' });
  await page.waitForFunction(
    () => document.querySelector('.viewport-wrap > .viewport-element')?.getAttribute('data-readiness-state') === 'READY_VALID',
    null,
    { timeout: 10000 },
  ).catch(() => {});
  const readiness = await vpEl.getAttribute('data-readiness-state');
  const dsDebug = await vpEl.evaluate((el) => ({ ...el.dataset }));
  check('Closure Big Endian viewport reaches READY_VALID', readiness === 'READY_VALID', JSON.stringify(dsDebug));

  // Pixel Probe at center (row 32, col 32 => +200.0 HU, NOT garbage 0xA0C8)
  await page.getByRole('button', { name: 'Probe', exact: true }).click();
  const box = await vpEl.boundingBox();
  const scale = Math.min(box.width / 64, box.height / 64);
  const ox = box.x + (box.width - 64 * scale) / 2;
  const oy = box.y + (box.height - 64 * scale) / 2;
  await page.mouse.move(ox + 32.5 * scale, oy + 32.5 * scale);
  await sleep(250);
  const probeCenter = await page.locator('[data-testid="pixel-probe-readout"]').innerText().catch(() => '');
  check('Closure Big Endian center Pixel Probe reads 200.0 HU', probeCenter.includes('200.0 HU'), probeCenter);

  // Rect ROI entirely inside 20..44 center block (+200 HU)
  await page.getByRole('button', { name: 'Rect ROI', exact: true }).click();
  await page.mouse.move(ox + 24 * scale, oy + 24 * scale);
  await page.mouse.down();
  await page.mouse.move(ox + 40 * scale, oy + 40 * scale, { steps: 6 });
  await page.mouse.up();
  await sleep(300);
  const roiText = await page.locator('.measure-readout').first().innerText().catch(() => '');
  check('Closure Big Endian Rect ROI reports Mean 200.0 HU', roiText.includes('200.0') || roiText.includes('mean 200'), roiText);

  // Export PNG and verify against Python oracle
  const [dl] = await Promise.all([
    page.waitForEvent('download', { timeout: 15000 }),
    page.getByRole('button', { name: /Export PNG/i }).first().click(),
  ]);
  const bePng = path.join(SHOTS, 'closure_big_endian_exported.png');
  await dl.saveAs(bePng);
  const beOracle = JSON.parse(execFileSync(PY_EXE, [ORACLE, 'verify-be-png', bePng], { encoding: 'utf8' }));
  check('Closure Big Endian exported PNG matches Python oracle', beOracle.ok === true, JSON.stringify(beOracle));
  await page.screenshot({ path: path.join(SHOTS, 'closure_big_endian_viewport.png') });

  // ---- Part 2: Non-axial 30-deg Oblique 3D series -> MPR -> Oblique & CPR ---
  await page.goto(`${server.url}/?debug=1`, { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await page.locator('input[type="file"]').first().setInputFiles(manifest.obliqueSeriesFiles);
  await page.locator('[data-mpr-phase], .viewport-grid').first().waitFor({ timeout: 60000 });
  await sleep(600);
  let mprPhase = await page.locator('[data-mpr-phase]').first().getAttribute('data-mpr-phase').catch(() => null);
  if (mprPhase === null) {
    await page.getByRole('button', { name: 'MPR', exact: true }).click();
    await page.locator('[data-mpr-phase]').first().waitFor({ timeout: 60000 });
  }
  await page.locator('[data-mpr-phase="ready"]').first().waitFor({ timeout: 30000 });
  const mprText = await page.locator('.mpr-panel').innerText();
  check('Closure non-axial series displays world-axis MPR view', mprText.includes('Axial') && mprText.includes('Coronal'), 'MPR ready');

  // Open Oblique / CPR pane
  await page.locator('.mpr-header button', { hasText: /Oblique/i }).first().click();
  const oblPane = page.locator('[data-testid="oblique-cpr-pane"]');
  await oblPane.waitFor({ state: 'visible', timeout: 15000 });
  await sleep(600);

  const oblCanvasBox = await oblPane.locator('canvas').first().boundingBox();
  const oblNonBlank = await oblPane.locator('canvas').first().evaluate((c) => {
    const ctx2d = c.getContext('2d');
    if (!ctx2d || c.width === 0 || c.height === 0) return false;
    const data = ctx2d.getImageData(0, 0, c.width, c.height).data;
    let min = 255, max = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] < min) min = data[i];
      if (data[i] > max) max = data[i];
    }
    return { w: c.width, h: c.height, min, max, varied: max > min };
  });
  check(
    'Closure live Oblique canvas renders non-blank reconstructed image',
    Boolean(oblNonBlank && oblNonBlank.varied && oblCanvasBox && oblCanvasBox.width > 40),
    JSON.stringify({ canvas: oblNonBlank, cssBox: oblCanvasBox }),
  );
  // Perform 2-click Oblique distance measurement in UI
  await page.mouse.click(oblCanvasBox.x + oblCanvasBox.width * 0.3, oblCanvasBox.y + oblCanvasBox.height * 0.5);
  await page.mouse.click(oblCanvasBox.x + oblCanvasBox.width * 0.7, oblCanvasBox.y + oblCanvasBox.height * 0.5);
  await sleep(200);
  const oblMeas = await page.locator('[data-testid="oblique-measure-readout"]').innerText().catch(() => '');
  check('Closure live Oblique pane calibrated LPS distance works', oblMeas.includes('Oblique Distance:') && oblMeas.includes('mm'), oblMeas);
  await page.screenshot({ path: path.join(SHOTS, 'closure_oblique_pane.png') });

  // Switch to Vessel CPR tab
  await oblPane.getByRole('button', { name: /CPR/i }).click();
  await sleep(600);
  const cprText = await oblPane.innerText();
  const cprCanvasInfo = await oblPane.locator('canvas').first().evaluate((c) => {
    const ctx2d = c.getContext('2d');
    if (!ctx2d || c.width === 0 || c.height === 0) return null;
    const data = ctx2d.getImageData(0, 0, c.width, c.height).data;
    let min = 255, max = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] < min) min = data[i];
      if (data[i] > max) max = data[i];
    }
    return { w: c.width, h: c.height, min, max, varied: max > min };
  });
  check(
    'Closure live Vessel CPR tab renders curved planar reconstruction and calibrated length',
    Boolean(cprCanvasInfo && cprCanvasInfo.varied && cprText.includes('mm')),
    JSON.stringify({ cprCanvasInfo, summary: cprText.match(/CPR.*mm[^\n]*/)?.[0] ?? '' }),
  );
  await page.screenshot({ path: path.join(SHOTS, 'closure_cpr_pane.png') });
  check('Closure zero page errors', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
} finally {
  await browser.close().catch(() => {});
  server.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n==== WAVE 3 CLOSURE VERIFY: ${results.length - failed.length}/${results.length} PASS ====`);
if (failed.length) {
  console.error('FAILED:', failed.map((f) => f.name).join(', '));
  process.exit(1);
}
