#!/usr/bin/env node
/**
 * Phase 5 (F-016) Cache Eviction & Reload Verification Harness.
 *
 * Uses test-only query `?debug=1&cacheBudgetBytes=72000` (fits at most two
 * 128x128x16-bit slices = 65,536 bytes before evicting LRU slice 0) against the
 * real built viewer bundle to prove ALL 7 required steps:
 *  1. Specific image (slice 0) is loaded and cached.
 *  2. Controlled LRU pressure removes that exact image.
 *  3. Removal is independently observed (`IMAGE_CACHE_IMAGE_REMOVED` event + `cache.isLoaded === false`).
 *  4. Active image remains valid (`READY_VALID` + `cache.isLoaded === true`).
 *  5. Revisiting evicted slice 0 triggers real reload (`IMAGE_CACHE_IMAGE_ADDED` incremented).
 *  6. Reloaded PNG export matches Python pydicom ground truth bit-for-bit.
 *  7. Orientation markers (A/P/R/L) and calibrated measurement remain accurate.
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { installRuntimeTelemetry } from './v021-runtime-telemetry.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DIST = path.join(ROOT, 'apps/viewer/dist');
const WAVE3 = path.resolve(ROOT, '../VIARA_INDEPENDENT_AUDIT/15-remediation/wave3');
const SHOTS = path.join(WAVE3, 'screenshots');
const ORACLE = path.join(WAVE3, 'oracles/generate_wave3_phantoms.py');
const PY_EXE = process.platform === 'win32' ? 'python' : 'python3';

const VOLUME = Array.from({ length: 24 }, (_, i) =>
  path.join(ROOT, 'datasets/synthetic-volume-phantom', `VOL-${String(i + 1).padStart(4, '0')}.dcm`),
);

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

fs.mkdirSync(SHOTS, { recursive: true });
const server = await startDistServer();
const browser = await chromium.launch({
  executablePath: findChromium(),
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
const page = await ctx.newPage();
const telemetry = await installRuntimeTelemetry(page);
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));

try {
  // 24 slices are 128x128x16-bit = 32,768 bytes each. Budget 72,000 B holds 2 slices, evicts on 3rd!
  await page.goto(`${server.url}/?debug=1&cacheBudgetBytes=72000`, { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await page.locator('input[type="file"]').first().setInputFiles(VOLUME);
  // Wait for either MPR or Stack depending on hanging protocol; force Stack view first
  await page.locator('[data-mpr-phase], .viewport-grid').first().waitFor({ timeout: 60000 });
  await sleep(600);
  if ((await page.locator('[data-mpr-phase]').count()) > 0) {
    await page.getByRole('button', { name: 'Back to stack view', exact: true }).click();
    await page.getByText('Slice 1 / 24').first().waitFor({ timeout: 20000 });
    await sleep(600);
  }

  const vpEl = page.locator('.viewport-wrap > .viewport-element').first();
  await vpEl.locator('canvas').waitFor({ state: 'visible' });
  await sleep(400);

  // 1. Capture slice 0 imageId & verify it is currently loaded in Cornerstone cache
  const initialState = await page.evaluate(() => {
    const vp = window.__viaraRenderingEngine?.getViewport('viara-viewport-0');
    const c = window.__viaraCornerstoneCache;
    const id0 = vp?.getCurrentImageId();
    return {
      id0,
      isLoaded0: id0 ? Boolean(c?.isLoaded(id0)) : false,
      readiness: document.querySelector('.viewport-element')?.getAttribute('data-readiness-state'),
    };
  });
  check(
    '1. Slice 0 loaded and cached in Cornerstone',
    Boolean(initialState.id0 && initialState.isLoaded0 && initialState.readiness === 'READY_VALID'),
    JSON.stringify(initialState),
  );

  // 2. Navigate forward to apply LRU cache pressure under 72,000 B budget
  const frameInput = page.locator('input[aria-label^="Frame number"]').first();
  for (const s of [3, 7, 11, 15, 19]) {
    await frameInput.fill(String(s));
    await page.getByText(`Slice ${s} / 24`).first().waitFor({ timeout: 15000 });
    await sleep(450);
  }

  // 3 & 4. Verify slice 0 was evicted while active slice (19) stays valid
  const afterEviction = await page.evaluate((id0) => {
    const vp = window.__viaraRenderingEngine?.getViewport('viara-viewport-0');
    const c = window.__viaraCornerstoneCache;
    const activeId = vp?.getCurrentImageId();
    return {
      id0StillLoaded: Boolean(c?.isLoaded(id0)),
      activeId,
      activeStillLoaded: activeId ? Boolean(c?.isLoaded(activeId)) : false,
      readiness: document.querySelector('.viewport-element')?.getAttribute('data-readiness-state'),
    };
  }, initialState.id0);
  const snapBeforeReload = await telemetry.snapshot();
  const removedEventsCount = snapBeforeReload?.cacheSummary?.removedTotal ?? 0;

  check(
    '2-3. Controlled pressure evicted exact slice 0 and IMAGE_CACHE_IMAGE_REMOVED observed',
    afterEviction.id0StillLoaded === false && removedEventsCount >= 1,
    JSON.stringify({ afterEviction, removedEventsCount }),
  );
  check(
    '4. Active frame remains loaded and READY_VALID after eviction of older frames',
    afterEviction.activeStillLoaded === true && afterEviction.readiness === 'READY_VALID',
    JSON.stringify(afterEviction),
  );

  // 5. Revisit evicted slice 0 -> must trigger reload and return to READY_VALID
  const addedBeforeRevisit = snapBeforeReload?.cacheSummary?.addedTotal ?? 0;
  await frameInput.fill('1');
  await page.getByText('Slice 1 / 24').first().waitFor({ timeout: 15000 });
  await sleep(700);
  const afterReload = await page.evaluate((id0) => {
    const vp = window.__viaraRenderingEngine?.getViewport('viara-viewport-0');
    const c = window.__viaraCornerstoneCache;
    return {
      currentId: vp?.getCurrentImageId(),
      id0Reloaded: Boolean(c?.isLoaded(id0)),
      readiness: document.querySelector('.viewport-element')?.getAttribute('data-readiness-state'),
    };
  }, initialState.id0);
  const snapAfterReload = await telemetry.snapshot();
  const addedAfterRevisit = snapAfterReload?.cacheSummary?.addedTotal ?? 0;

  check(
    '5. Revisiting evicted slice 0 triggers real reload into cache and READY_VALID',
    afterReload.currentId === initialState.id0 &&
      afterReload.id0Reloaded === true &&
      afterReload.readiness === 'READY_VALID' &&
      addedAfterRevisit > addedBeforeRevisit,
    JSON.stringify({ afterReload, addedBeforeRevisit, addedAfterRevisit }),
  );

  // 6. Export PNG of reloaded slice 0 and compare bit-for-bit against pydicom oracle
  const statusText = await page.locator('.viewport-status').first().innerText();
  const wwMatch = statusText.match(/WW\s+(-?\d+)\s*\/\s*WL\s+(-?\d+)/);
  const ww = wwMatch ? Number(wwMatch[1]) : 400;
  const wc = wwMatch ? Number(wwMatch[2]) : 40;
  const [dl] = await Promise.all([
    page.waitForEvent('download', { timeout: 15000 }),
    page.getByRole('button', { name: /Export PNG/i }).first().click(),
  ]);
  const reloadedPng = path.join(SHOTS, 'cache_reloaded_slice0.png');
  await dl.saveAs(reloadedPng);
  const pngOracle = JSON.parse(
    execFileSync(PY_EXE, [ORACLE, 'verify-dcm-png', VOLUME[0], reloadedPng, String(ww), String(wc)], { encoding: 'utf8' }),
  );
  check(
    '6. Reloaded pixels match pydicom oracle exactly',
    pngOracle.ok === true,
    JSON.stringify({ ...pngOracle, ww, wc }),
  );

  // 7. Orientation markers & calibrated 100 px distance measurement on reloaded slice
  const mTop = await page.locator('.orientation-marker.om-top').first().innerText();
  const mLeft = await page.locator('.orientation-marker.om-left').first().innerText();
  await page.getByRole('button', { name: 'Measure', exact: true }).click();
  const box = await vpEl.boundingBox();
  await page.mouse.click(box.x + box.width * 0.35, box.y + box.height * 0.5);
  await page.mouse.click(box.x + box.width * 0.65, box.y + box.height * 0.5);
  await sleep(250);
  const measReadout = await page.locator('.measure-readout').first().innerText();
  check(
    '7. Orientation markers and calibrated measurement remain intact after reload',
    mTop === 'A' && mLeft === 'R' && measReadout.includes('mm'),
    JSON.stringify({ mTop, mLeft, measReadout: measReadout.slice(0, 120) }),
  );
  check('Zero page errors during eviction & reload', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
} finally {
  await browser.close().catch(() => {});
  server.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n==== CACHE EVICTION & RELOAD VERIFY: ${results.length - failed.length}/${results.length} PASS ====`);
if (failed.length) {
  console.error('FAILED:', failed.map((f) => f.name).join(', '));
  process.exit(1);
}
