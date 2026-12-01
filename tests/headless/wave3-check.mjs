#!/usr/bin/env node
/**
 * Wave 3 (Architecture / Performance / Test-coverage) headless check —
 * Phase 20 remediation.
 *
 * Serves apps/viewer/dist on :4173 (plain static server; no DICOMweb
 * needed — all legs use local file import) and drives headless
 * Chromium (same conventions as tests/headless/wave2-check.mjs:
 * python http.server, playwright-core, check() PASS/FAIL reporting,
 * non-zero exit on any failure).
 *
 * Legs (W3-*) map 1:1 to the Wave 3 findings:
 *  - W3-01 A5-05 rapid-nav cache accumulation: import the 50-slice
 *    series, 10 frame-input jumps in ~1 s (w5 method), read
 *    .cache-status before/after with 1.5 s settle; assert the cache
 *    grows by <= 3 images for 10 jumps (settled frame + 2 prefetches).
 *    Before (Wave 2 dist): 3 -> 14 images (+11).
 *  - W3-02 A3-08 UI projection cross-check vs the INDEPENDENT Python
 *    validator: import the volume phantom, open MPR, set the axial
 *    slab to the full 24 mm extent, and read the UI cross-check line
 *    (.mpr-check) for MIP / MinIP / AvgIP at the crosshair; assert
 *    each equals the value in datasets/ground-truth.json
 *    (expected_projections, computed by datasets/validate_volume.py
 *    from the DICOM files — 36/36 PASS, re-run 2026-12-01), NOT a
 *    value computed by the viewer's own computeProjection. The slab
 *    is set to the full extent because the Python values are full-slab
 *    projections; at the 10 mm default slab the centre AvgIP would be
 *    100.0 HU (every slab slice is inside the sphere at the centre),
 *    which is a different quantity, not a disagreement.
 *  - W3-03 PERF-006 residual heap growth: the w5 method — 10
 *    open/close cycles of the 5-slice phantom with forced GC
 *    (--js-flags=--expose-gc, window.gc() before each sample);
 *    report first/last/delta. PASS threshold is the w5 one
 *    (delta < 15 MB); the leg REPORTS the delta honestly either way
 *    and the wave report records NOT_REPRODUCIBLE vs residual.
 *  - W3-04 A5-11 heap surfaced in the cache-status line: after an
 *    import the .cache-status line must carry a heap figure
 *    (performance.memory, Chromium-only) alongside the 512 MB budget.
 *
 * Usage: TMPDIR=~/workspace/.verify-tmp/wave3 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/wave3-check.mjs
 *   WAVE3_DIST overrides the served dist (before/after runs).
 *   Requires a production build first: cd apps/viewer && npm run build:verified
 *   Exits non-zero if any check fails. Screenshots -> artifacts/audit/screenshots/after/w3-*.png
 */
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const VIEWER = path.join(ROOT, 'apps/viewer');
const DIST = process.env.WAVE3_DIST
  ? path.resolve(process.env.WAVE3_DIST)
  : path.join(VIEWER, 'dist');
const DATASETS = path.join(ROOT, 'datasets');
const ARTIFACTS = path.join(ROOT, 'artifacts/audit/screenshots/after');
const TMP = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'viara-wave3-'));

const GT = JSON.parse(fs.readFileSync(path.join(DATASETS, 'ground-truth.json'), 'utf-8'));
const EXP = GT.volume_phantom.expected_projections;

const results = [];
function check(name, ok, actual) {
  results.push({ name, ok: !!ok, actual: String(actual ?? '') });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  :: ${actual ?? ''}`);
}
function info(name, actual) {
  console.log(`INFO  ${name}  :: ${actual}`);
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

const PHANTOM = [1, 2, 3, 4, 5].map((n) =>
  path.join(DATASETS, 'synthetic-ct-phantom', `IM-000${n}.dcm`));
const LARGE50 = Array.from({ length: 50 }, (_, i) =>
  path.join(DATASETS, 'synthetic-large-series', `LARGE-${String(i + 1).padStart(4, '0')}.dcm`));
const VOLUME = Array.from({ length: 24 }, (_, i) =>
  path.join(DATASETS, 'synthetic-volume-phantom', `VOL-${String(i + 1).padStart(4, '0')}.dcm`));

function parseCacheStatus(text) {
  const mb = text.match(/Cache ([\d.]+) MB \/ 512 MB/);
  const count = text.match(/· (\d+) images/);
  const heap = text.match(/heap ([\d.]+) MB/);
  return {
    mb: mb ? parseFloat(mb[1]) : NaN,
    count: count ? parseInt(count[1], 10) : NaN,
    heapMB: heap ? parseFloat(heap[1]) : null,
    raw: text,
  };
}
async function cacheStatus(page) {
  return page.locator('.cache-status').first().innerText().catch(() => 'n/a');
}
async function heapMB(page) {
  return page.evaluate(() => {
    if (typeof window.gc === 'function') { try { window.gc(); } catch { /* no gc */ } }
    const m = performance.memory;
    return m ? { used: +(m.usedJSHeapSize / 1048576).toFixed(1), total: +(m.totalJSHeapSize / 1048576).toFixed(1) } : null;
  });
}

try { execSync('fuser -k 4173/tcp 2>/dev/null || true'); } catch { /* nothing listening */ }
await sleep(500);

const distServer = startServer('python3', ['-m', 'http.server', '4173', '--directory', DIST], ROOT);
let browser;
try {
  if (!(await waitForHttp('http://localhost:4173/'))) throw new Error('dist server did not come up');
  console.log('server up: dist :4173  (', DIST, ')');

  const executablePath = findChromium();
  browser = await chromium.launch({
    executablePath,
    args: ['--no-sandbox', '--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader', '--js-flags=--expose-gc'],
  });
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });

  await page.goto('http://localhost:4173/', { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  check('W3-00 app mounts (Viewer ready)', true, await page.title());

  // ---- W3-01 A5-05: rapid navigation, settle-gated shown recording ----
  {
    await page.locator('input[type=file]').first().setInputFiles(LARGE50);
    await page.getByText('Slice 1 / 50').first().waitFor({ timeout: 60000 });
    await sleep(1500); // let the initial settled frame + prefetch land
    const before = parseCacheStatus(await cacheStatus(page));
    for (const f of [10, 40, 20, 45, 5, 30, 48, 12, 35, 25]) {
      await page.locator('input[aria-label^="Frame number"]').first().fill(String(f));
      await sleep(60);
    }
    await sleep(1500);
    const after = parseCacheStatus(await cacheStatus(page));
    const sliceNow = await page.locator('body').innerText().then((t) => (t.match(/Slice \d+ \/ 50/) || ['?'])[0]);
    const growth = after.count - before.count;
    info('W3-01 A5-05 rapid-nav (w5 method)', `before='${before.raw}' after='${after.raw}' settled='${sliceNow}' growth=+${growth}`);
    check('W3-01 A5-05 cache grows by <= 3 images for 10 rapid jumps', growth <= 3, `growth +${growth} (${before.count} -> ${after.count}); settled ${sliceNow}`);
  }

  // ---- W3-04 A5-11: heap surfaced in the cache-status line ------------
  {
    const status = parseCacheStatus(await cacheStatus(page));
    info('W3-04 A5-11 cache-status line', status.raw);
    check('W3-04 A5-11 cache-status line shows JS heap (MB)', status.heapMB !== null && Number.isFinite(status.heapMB), status.raw);
  }

  // ---- W3-02 A3-08: UI cross-check line vs Python validator -----------
  {
    await page.getByRole('button', { name: /Close all/i }).first().click().catch(() => {});
    await sleep(800);
    await page.locator('input[type=file]').first().setInputFiles(VOLUME);
    await page.getByText('Slice 1 / 24').first().waitFor({ timeout: 60000 });
    await page.getByRole('button', { name: 'MPR', exact: true }).click();
    await page.locator('[data-mpr-phase], .mpr-refusal').first().waitFor({ timeout: 60000 });
    await sleep(1500);
    const phase = await page.locator('[data-mpr-phase]').first().getAttribute('data-mpr-phase').catch(() => null);
    check('W3-02 A3-08 MPR reaches ready phase', phase === 'ready', `phase=${phase}`);
    if (phase === 'ready') {
      try {
      const crosshair = await page.locator('.mpr-crosshair').first().innerText().catch(() => '');
      info('W3-02 A3-08 crosshair at centre', crosshair.trim());
      // Full-slab comparison: the Python values are full-volume
      // projections, so set the axial slab to the full 24 mm extent
      // (planeExtentMm = 24 x 1.0 mm) before reading the check line.
      // The slab input is disabled while the mode is 'slice', so
      // select a projection mode first, then set the slab (slabMm is
      // kept when the mode changes, so it stays 24 for MinIP/AvgIP).
      await page.getByLabel('Axial projection').selectOption('mip');
      await sleep(400);
      await page.getByLabel('Axial slab thickness in mm').fill('24');
      await sleep(800);
      const axialPane = page.locator('.mpr-pane').first();
      async function readCheck(mode) {
        await page.getByLabel('Axial projection').selectOption(mode);
        await sleep(800);
        const text = await axialPane.innerText();
        const line = text.split('\n').find((l) => l.includes('@ crosshair')) || '';
        const m = line.match(/@ crosshair = (-?[\d.]+) HU/);
        return { line, value: m ? parseFloat(m[1]) : NaN };
      }
      const mip = await readCheck('mip');
      const minip = await readCheck('minip');
      const avgip = await readCheck('avgip');
      info('W3-02 A3-08 UI lines (Python GT in ground-truth.json)', `MIP UI=${mip.value} GT=${EXP.mip_axial_full_slab_centre_hu} | MinIP UI=${minip.value} GT=${EXP.minip_axial_full_slab_centre_hu} | AvgIP UI=${avgip.value} GT=${EXP.avgip_axial_full_slab_centre_hu}`);
      check('W3-02 A3-08 UI MIP @ crosshair equals Python validator (100.0 HU)',
        mip.value === EXP.mip_axial_full_slab_centre_hu, mip.line || 'no check line');
      check('W3-02 A3-08 UI MinIP @ crosshair equals Python validator (-1024.0 HU)',
        minip.value === EXP.minip_axial_full_slab_centre_hu, minip.line || 'no check line');
      check('W3-02 A3-08 UI AvgIP @ crosshair equals Python validator (-40.5 HU, +/-0.5)',
        Number.isFinite(avgip.value) && Math.abs(avgip.value - EXP.avgip_axial_full_slab_centre_hu) <= 0.5, avgip.line || 'no check line');
      await page.screenshot({ path: path.join(ARTIFACTS, 'w3-mpr-full-slab-avgip.png') });
      // Back to stack for the next leg.
      await page.locator('select[aria-label="Hanging protocol"]').selectOption('dx-1x1').catch(() => {});
      await sleep(800);
      } catch (err) {
        check('W3-02 A3-08 UI cross-check leg completed without harness error', false, String(err).slice(0, 300));
      }
    }
    await page.screenshot({ path: path.join(ARTIFACTS, 'w3-cache-status-heap.png') });
  }

  // ---- W3-03 PERF-006: open/close cycles x10 with forced GC (w5) -----
  {
    const heapSeries = [];
    for (let i = 0; i < 10; i++) {
      const closeBtn = page.getByRole('button', { name: /Close all/i }).first();
      if (await closeBtn.count()) { await closeBtn.click().catch(() => {}); await sleep(800); }
      await page.locator('input[type=file]').first().setInputFiles(PHANTOM);
      await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
      const closeBtn2 = page.getByRole('button', { name: /Close all/i }).first();
      if (await closeBtn2.count()) { await closeBtn2.click().catch(() => {}); await sleep(500); }
      const h = await heapMB(page);
      heapSeries.push(h?.used ?? null);
      info(`W3-03 PERF-006 open/close cycle ${i + 1}`, `heapUsed=${h?.used} MB total=${h?.total} MB cache=${await cacheStatus(page)}`);
    }
    const hFirst = heapSeries[0];
    const hLast = heapSeries[9];
    const delta = hLast !== null && hFirst !== null ? +(hLast - hFirst).toFixed(1) : null;
    info('W3-03 PERF-006 heap growth over 10 cycles (forced GC each sample)', `first=${hFirst} MB last=${hLast} MB delta=${delta} MB series=${heapSeries.join(',')}`);
    check('W3-03 PERF-006 heap returns near baseline after forced GC (delta < 15 MB)',
      delta !== null && delta < 15, `delta=${delta} MB (first ${hFirst}, last ${hLast})`);
  }

  const knownVrWarnings = consoleErrors.filter((m) => m.includes('Invalid vr type ox')).length;
  const otherConsoleErrors = consoleErrors.filter((m) => !m.includes('Invalid vr type ox'));
  check('W3-99 zero page errors and zero non-VR-warning console errors',
    pageErrors.length === 0 && otherConsoleErrors.length === 0,
    (pageErrors.join(' | ') || 'no page errors') +
    (otherConsoleErrors.length ? `; console: ${otherConsoleErrors.join(' | ')}` : '') +
    `; known dicom-parser VR warnings excluded: ${knownVrWarnings} (PERF-011)`);
  await context.close();
} finally {
  await browser?.close();
  distServer.kill();
}

const failed = results.filter((r) => !r.ok);
console.log(failed.length === 0
  ? `WAVE3_RESULT PASS (${results.length}/${results.length})`
  : `WAVE3_RESULT FAIL (${results.length - failed.length}/${results.length})`);
process.exitCode = failed.length === 0 ? 0 : 1;
