#!/usr/bin/env node
/**
 * v0.2.1 Continuous 30-Minute Memory Soak & Performance Benchmark Harness.
 *
 * Copies `apps/viewer/dist` into an isolated temp directory, drives headless
 * Chromium with `--js-flags=--expose-gc` + CDP `HeapProfiler.collectGarbage`
 * for SOAK_SECONDS (default: 1800s = 30 full minutes), exercising:
 *   - 5-slice CT phantom + slice navigation + Stack <-> MPR switch latency
 *   - IMG-02 overflow Modality LUT (`p1-lut-overflow-u8.dcm`)
 *   - IMG-03 pixel padding mask (`p1-lut-padding-0001..0002.dcm`)
 *   - IMG-04 Deflated DICOM (`ts-deflated-16.dcm`)
 *   - Periodic 200-slice Large Series (`LARGE-0001..0200.dcm`) load latency
 *   - Close all cleanup verification (Cache 0.0 MB / 512 MB · 0 images)
 *
 * Writes telemetry & regression slopes to:
 *   artifacts/validation/v021-soak-results.json
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DIST = path.join(ROOT, 'apps/viewer/dist');
const ARTIFACTS = path.join(ROOT, 'artifacts/validation');
fs.mkdirSync(ARTIFACTS, { recursive: true });

const SOAK_SECONDS = Number(process.env.SOAK_SECONDS || '1800');
const WITH_MPR = process.env.SOAK_WITH_MPR !== '0';
const DOM_DIAGNOSTICS = process.env.SOAK_DOM_DIAGNOSTICS === '1';
const WAIT_FOR_MPR_READY = process.env.SOAK_MPR_WAIT_READY !== '0';
const HEAP_SNAPSHOT_CYCLES = Number(process.env.SOAK_HEAP_SNAPSHOT_CYCLES || '0');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'viara-v021-soak-'));
const SOAK_DIST = path.join(TMP, 'dist');
fs.cpSync(DIST, SOAK_DIST, { recursive: true });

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

function findChromium() {
  const candidates = [
    chromium.executablePath(),
    path.join(os.homedir(), '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome'),
    path.join(os.homedir(), '.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'),
    path.join(process.env.LOCALAPPDATA ?? '', 'ms-playwright/chromium-1255/chrome-win64/chrome.exe'),
    path.join(process.env.LOCALAPPDATA ?? '', 'ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-win64/chrome-headless-shell.exe'),
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return undefined;
}

function startDistServer(rootDir) {
  const server = http.createServer((req, res) => {
    const cleanPath = (req.url ?? '/').split('?')[0];
    const rel = cleanPath === '/' ? 'index.html' : cleanPath.replace(/^\/+/, '');
    const filePath = path.join(rootDir, rel);
    if (!filePath.startsWith(rootDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] ?? 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, url: `http://127.0.0.1:${server.address().port}/` });
    });
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function linearSlope(xs, ys) {
  const n = xs.length;
  if (n < 2) return 0;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let i = 0; i < n; i++) {
    sx += xs[i];
    sy += ys[i];
    sxx += xs[i] * xs[i];
    sxy += xs[i] * ys[i];
  }
  const denom = n * sxx - sx * sx;
  return denom === 0 ? 0 : (n * sxy - sx * sy) / denom;
}

const PHANTOM = [1, 2, 3, 4, 5].map((n) =>
  path.join(ROOT, 'datasets/synthetic-ct-phantom', `IM-000${n}.dcm`),
);
const OVERFLOW_U8 = path.join(ROOT, 'datasets/v020-p1-fixtures/p1-lut-overflow-u8.dcm');
const PAD_SERIES = [
  path.join(ROOT, 'datasets/v020-p1-fixtures/p1-lut-padding-0001.dcm'),
  path.join(ROOT, 'datasets/v020-p1-fixtures/p1-lut-padding-0002.dcm'),
];
const DEFLATED = path.join(ROOT, 'datasets/phase3-fixtures/ts-deflated-16.dcm');
const LARGE_SERIES = Array.from({ length: 200 }, (_, i) =>
  path.join(ROOT, 'datasets/synthetic-large-series', `LARGE-${String(i + 1).padStart(4, '0')}.dcm`),
);

const { server, url } = await startDistServer(SOAK_DIST);
let browser;
const pageErrors = [];
const consoleErrors = [];
const samples = [];
const mprLatenciesMs = [];
const largeSeriesLatenciesMs = [];
const heapSnapshotPaths = {};

async function takeHeapSnapshot(label, cdp) {
  const file = path.join(os.tmpdir(), `viara-v021-${process.pid}-${label}.heapsnapshot`);
  const chunks = [];
  const onChunk = ({ chunk }) => chunks.push(chunk);
  cdp.on('HeapProfiler.addHeapSnapshotChunk', onChunk);
  try {
    await cdp.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
  } finally {
    cdp.off('HeapProfiler.addHeapSnapshotChunk', onChunk);
  }
  fs.writeFileSync(file, chunks.join(''));
  heapSnapshotPaths[label] = file;
  console.log(`Heap snapshot ${label}: ${file} (${(fs.statSync(file).size / 1048576).toFixed(1)} MB)`);
}

try {
  browser = await chromium.launch({
    executablePath: findChromium(),
    args: [
      '--no-sandbox',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--js-flags=--expose-gc',
    ],
  });
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('HeapProfiler.enable');

  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      if (!txt.includes('dicom-parser')) consoleErrors.push(txt);
    }
  });

  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready').first().waitFor({ timeout: 30000 });

  async function sampleGcHeap(loop) {
    await cdp.send('HeapProfiler.collectGarbage');
    await page.evaluate(() => {
      if (typeof window.gc === 'function') window.gc();
    });
    await sleep(50);
    return page.evaluate(({ loop: l, domDiagnostics }) => {
      const mem = performance.memory;
      let domBreakdown;
      if (domDiagnostics) {
        const domCounts = new Map();
        for (const element of document.querySelectorAll('*')) {
          const className = typeof element.className === 'string' ? element.className.trim() : '';
          const key = `${element.tagName.toLowerCase()}${className ? `.${className.split(/\s+/).slice(0, 3).join('.')}` : ''}`;
          domCounts.set(key, (domCounts.get(key) ?? 0) + 1);
        }
        domBreakdown = [...domCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20);
      }
      return {
        loop: l,
        usedMB: mem ? +(mem.usedJSHeapSize / 1048576).toFixed(3) : 0,
        totalMB: mem ? +(mem.totalJSHeapSize / 1048576).toFixed(3) : 0,
        domNodes: document.querySelectorAll('*').length,
        ...(domBreakdown ? { domBreakdown } : {}),
        cacheText: document.querySelector('.cache-status')?.textContent ?? '',
        studiesRemaining: document.querySelectorAll('.study-card').length,
      };
    }, { loop, domDiagnostics: DOM_DIAGNOSTICS });
  }

  const baseline = await sampleGcHeap(0);
  console.log(`Baseline post-mount heap: ${baseline.usedMB} MB (DOM=${baseline.domNodes})`);
  if (HEAP_SNAPSHOT_CYCLES > 0) await takeHeapSnapshot('before', cdp);

  const startTime = Date.now();
  const endTime = startTime + SOAK_SECONDS * 1000;
  let loop = 0;

  while (Date.now() < endTime) {
    loop += 1;

    // Step A: Phantom 5-slice + Slice nav + Stack -> MPR -> Stack
    await page.locator('input[type=file]').first().setInputFiles(PHANTOM);
    await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
    await page.waitForFunction(
      () => !document.querySelector('[data-testid="import-progress"]') && !!document.querySelector('.viewport-element canvas'),
      { timeout: 15000 },
    );
    await sleep(100);
    await page.locator('input[aria-label^="Frame number"]').first().fill('3');
    await page.getByText('Slice 3 / 5').first().waitFor({ timeout: 15000 });

    if (WITH_MPR) {
      const mprT0 = performance.now();
      await page.getByRole('button', { name: 'MPR', exact: true }).click();
      await page.locator('.mpr-panel').first().waitFor({ timeout: 20000 });
      if (WAIT_FOR_MPR_READY) {
        await page.locator('.mpr-panel[data-mpr-phase="ready"]').waitFor({ timeout: 20000 });
      } else {
        await sleep(200);
      }
      mprLatenciesMs.push(+(performance.now() - mprT0).toFixed(1));
      await page.getByRole('button', { name: 'Stack', exact: true }).click();
      await page.locator('.viewport-element').first().waitFor({ timeout: 15000 });
    }

    // Step B: Modality LUT overflow + Padding Mask + Deflated DICOM
    await page.locator('input[type=file]').first().setInputFiles([OVERFLOW_U8, ...PAD_SERIES, DEFLATED]);
    await page.waitForFunction(
      () => document.querySelectorAll('.study-card').length >= 3 && !document.querySelector('[data-testid="import-progress"]'),
      { timeout: 30000 },
    );

    // Step C: Every 10th loop (and loop 1), close current studies cleanly and benchmark 200-slice LARGE series load
    if (loop === 1 || loop % 10 === 0) {
      await page.getByRole('button', { name: 'Close all', exact: true }).click();
      await page.waitForFunction(() => document.querySelectorAll('.study-card').length === 0, {
        timeout: 15000,
      });
      const largeT0 = performance.now();
      await page.locator('input[type=file]').first().setInputFiles(LARGE_SERIES);
      try {
        await page.getByText('Slice 1 / 200').first().waitFor({ timeout: 60000 });
      } catch (error) {
        const importState = await page.evaluate(() => ({
          bodyText: document.body.innerText.slice(0, 3000),
          importProgress: document.querySelector('[data-testid="import-progress"]')?.textContent ?? null,
          studyCards: document.querySelectorAll('.study-card').length,
          frameInputs: [...document.querySelectorAll('input[aria-label^="Frame number"]')].map((el) => ({
            value: el.value,
            visible: !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length),
          })),
          fileInputs: [...document.querySelectorAll('input[type=file]')].map((el) => el.files?.length ?? 0),
        }));
        const failureScreenshot = path.join(ARTIFACTS, 'v021-soak-failure.png');
        await page.screenshot({ path: failureScreenshot, fullPage: true }).catch(() => {});
        console.error(`Large-series import stalled at loop ${loop}; UI state:`, JSON.stringify(importState));
        console.error(`Failure screenshot: ${failureScreenshot}`);
        throw error;
      }
      largeSeriesLatenciesMs.push(+(performance.now() - largeT0).toFixed(1));
      await page.locator('input[aria-label^="Frame number"]').first().fill('100');
      await sleep(100);
    }

    // Step D: Close all and verify cleanup
    await page.getByRole('button', { name: 'Close all', exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll('.study-card').length === 0, {
      timeout: 15000,
    });

    const snap = await sampleGcHeap(loop);
    snap.elapsedSec = +((Date.now() - startTime) / 1000).toFixed(1);
    samples.push(snap);
    if (HEAP_SNAPSHOT_CYCLES > 0 && loop === HEAP_SNAPSHOT_CYCLES) {
      await takeHeapSnapshot('after', cdp);
    }

    if (loop === 1 || loop % 10 === 0) {
      console.log(
        `[soak t=${snap.elapsedSec}s loop=${loop}] used=${snap.usedMB} MB total=${snap.totalMB} MB dom=${snap.domNodes} cache="${snap.cacheText.trim()}"`,
      );
    }
  }

  const elapsedSec = +((Date.now() - startTime) / 1000).toFixed(1);
  const xs = samples.map((s) => s.loop);
  const ys = samples.map((s) => s.usedMB);
  const wholeSlope = +linearSlope(xs, ys).toFixed(5);
  const warmupCutoff = Math.min(20, Math.floor(samples.length * 0.1));
  const steadySamples = samples.filter((s) => s.loop >= warmupCutoff);
  const steadySlope = +linearSlope(
    steadySamples.map((s) => s.loop),
    steadySamples.map((s) => s.usedMB),
  ).toFixed(5);
  const maxUsedMB = Math.max(...ys);
  const minUsedMB = Math.min(...ys);
  const allCleanCloses = samples.every((s) => s.studiesRemaining === 0 && /0 images/.test(s.cacheText));
  const avgMprMs = mprLatenciesMs.length
    ? +(mprLatenciesMs.reduce((a, b) => a + b, 0) / mprLatenciesMs.length).toFixed(1)
    : 0;
  const avgLargeMs = largeSeriesLatenciesMs.length
    ? +(largeSeriesLatenciesMs.reduce((a, b) => a + b, 0) / largeSeriesLatenciesMs.length).toFixed(1)
    : 0;

  const report = {
    timestamp: new Date().toISOString(),
    soakSecondsConfigured: SOAK_SECONDS,
    mprEnabled: WITH_MPR,
    mprWaitsForReady: WAIT_FOR_MPR_READY,
    heapSnapshotPaths: Object.keys(heapSnapshotPaths).length ? heapSnapshotPaths : null,
    elapsedSec,
    totalLoops: loop,
    baseline,
    finalSample: samples[samples.length - 1] ?? null,
    minUsedMB,
    maxUsedMB,
    wholeRunSlopeMbPerLoop: wholeSlope,
    steadyStateSlopeMbPerLoop: steadySlope,
    allCleanCloses,
    avgMprSwitchMs: avgMprMs,
    avgLargeSeries200LoadMs: avgLargeMs,
    mprSamples: mprLatenciesMs.length,
    largeSeriesSamples: largeSeriesLatenciesMs.length,
    pageErrors,
    consoleErrors,
    samples,
  };

  const outPath = path.join(ARTIFACTS, 'v021-soak-results.json');
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2));

  console.log(`\nSOAK COMPLETE: ${loop} loops in ${elapsedSec}s`);
  console.log(`Baseline=${baseline.usedMB} MB, Final=${report.finalSample?.usedMB} MB, Min=${minUsedMB} MB, Max=${maxUsedMB} MB`);
  console.log(`Whole-run slope=${wholeSlope} MB/loop, Steady-state slope=${steadySlope} MB/loop`);
  console.log(`Avg MPR switch=${avgMprMs} ms, Avg 200-slice load=${avgLargeMs} ms, Clean closes=${allCleanCloses}`);
  console.log(`PageErrors=${pageErrors.length}, ConsoleErrors=${consoleErrors.length}`);

  if (pageErrors.length > 0 || !allCleanCloses || steadySlope > 0.05) {
    process.exitCode = 1;
  }
} catch (err) {
  console.error('SOAK FAILURE:', err);
  console.error('Last samples:', JSON.stringify(samples.slice(-3)));
  console.error('pageErrors:', pageErrors, 'consoleErrors:', consoleErrors);
  throw err;
} finally {
  if (browser) await browser.close().catch(() => {});
  server.close();
  fs.rmSync(TMP, { recursive: true, force: true });
}
