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
import { installRuntimeTelemetry } from './v021-runtime-telemetry.mjs';
import { captureRuntimeProvenance } from './v021-runtime-provenance.mjs';
import {
  compareLatencyWindow,
  evaluateSoakAcceptance,
  summarizeLatencies,
} from './v021-soak-acceptance.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DIST = path.join(ROOT, 'apps/viewer/dist');
const ARTIFACTS = path.join(ROOT, 'artifacts/validation');
fs.mkdirSync(ARTIFACTS, { recursive: true });

const SOAK_SECONDS = Number(process.env.SOAK_SECONDS || '1800');
if (!Number.isFinite(SOAK_SECONDS) || SOAK_SECONDS <= 0) {
  throw new Error('SOAK_SECONDS must be a positive finite number.');
}
const WITH_MPR = process.env.SOAK_WITH_MPR !== '0';
const DOM_DIAGNOSTICS = process.env.SOAK_DOM_DIAGNOSTICS === '1';
const WAIT_FOR_MPR_READY = process.env.SOAK_MPR_WAIT_READY !== '0';
const HEAP_SNAPSHOT_CYCLES = Number(process.env.SOAK_HEAP_SNAPSHOT_CYCLES || '0');
const LATENCY_SAMPLE_LIMIT = 10000;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'viara-v021-soak-'));
const SOAK_DIST = path.join(TMP, 'dist');
fs.cpSync(DIST, SOAK_DIST, { recursive: true });
const runtimeProvenance = captureRuntimeProvenance(
  ROOT,
  DIST,
  SOAK_DIST,
  [
    fileURLToPath(import.meta.url),
    fileURLToPath(new URL('./v021-runtime-telemetry.mjs', import.meta.url)),
    fileURLToPath(new URL('./v021-runtime-provenance.mjs', import.meta.url)),
  ],
);
const RUN_ID = (process.env.SOAK_RUN_ID || new Date().toISOString())
  .replace(/[^a-zA-Z0-9._-]/g, '-');
const RESULT_PATH = process.env.SOAK_RESULT_FILE
  ? path.resolve(process.env.SOAK_RESULT_FILE)
  : path.join(ARTIFACTS, `v021-soak-results-${RUN_ID}.json`);
const FAILURE_SCREENSHOT_PATH = process.env.SOAK_FAILURE_SCREENSHOT
  ? path.resolve(process.env.SOAK_FAILURE_SCREENSHOT)
  : path.join(ARTIFACTS, `v021-soak-failure-${RUN_ID}.png`);
const CRITICAL_EVENTS_PATH = RESULT_PATH.replace(/\.json$/i, '-critical-events.jsonl');
const PROVENANCE_MANIFEST_PATH = RESULT_PATH.replace(/\.json$/i, '-distribution-manifest.json');
const { distributionManifest, ...provenanceSummary } = runtimeProvenance;
const provenanceRecord = {
  ...provenanceSummary,
  distributionManifestPath: PROVENANCE_MANIFEST_PATH,
};
const DIAGNOSTIC_LIMIT = 512;
const CHROMIUM_LAUNCH_ARGS = [
  '--no-sandbox',
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--js-flags=--expose-gc',
];
if (
  fs.existsSync(RESULT_PATH) ||
  fs.existsSync(FAILURE_SCREENSHOT_PATH) ||
  fs.existsSync(CRITICAL_EVENTS_PATH) ||
  fs.existsSync(PROVENANCE_MANIFEST_PATH)
) {
  throw new Error(`Refusing to overwrite existing soak evidence for run ${RUN_ID}`);
}
fs.writeFileSync(
  PROVENANCE_MANIFEST_PATH,
  JSON.stringify(distributionManifest, null, 2),
);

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

function boundedPush(target, value, limit = DIAGNOSTIC_LIMIT) {
  target.push(value);
  if (target.length > limit) target.splice(0, target.length - limit);
}

function classifyWarning(text) {
  if (/crosshairs/i.test(text) && /viewport|tool group|viewports/i.test(text)) {
    return 'crosshairs-viewport-count';
  }
  if (/viewport/i.test(text) && /missing|not found|undefined|no enabled/i.test(text)) {
    return 'missing-viewport';
  }
  if (/image.?id/i.test(text) && /lookup|not found|missing|undefined/i.test(text)) {
    return 'image-id-lookup';
  }
  return 'other';
}

function runtimeFailureCounts(snapshot) {
  const counts = snapshot?.counts ?? {};
  const sum = (names) => names.reduce((total, name) => total + (counts[name] ?? 0), 0);
  return {
    imageLoadFailures: sum([
      'IMAGE_LOAD_ERROR',
      'CORNERSTONE_IMAGE_LOAD_FAILED',
      'IMAGE_LOAD_FAILED',
      'CORNERSTONE_VOLUME_LOADED_FAILED',
    ]),
    workerFailures: sum([
      'worker-error',
      'worker-messageerror',
      'decoder-job-rejected',
    ]),
    criticalFailureEvents: sum([
      'IMAGE_LOAD_ERROR',
      'CORNERSTONE_IMAGE_LOAD_FAILED',
      'CORNERSTONE_VOLUME_LOADED_FAILED',
      'worker-error',
      'worker-messageerror',
      'decoder-job-rejected',
      'unhandledrejection',
      'window-error',
      'webglcontextlost',
      'WEBGL_CONTEXT_LOST',
      'CORNERSTONE_WEBGL_CONTEXT_LOST',
      'RENDERING_ERROR',
      'CORNERSTONE_RENDER_PATH_ERROR',
      'CACHE_SIZE_EXCEEDED',
    ]),
  };
}

function persistCriticalEvent(event) {
  criticalFailureCount += 1;
  try {
    fs.appendFileSync(CRITICAL_EVENTS_PATH, `${JSON.stringify(event)}\n`);
    return { ok: true };
  } catch (error) {
    criticalEvidenceWriteErrorCount += 1;
    recordDiagnostic('critical-evidence-write-failed', {
      error: serializeError(error),
    });
    return { ok: false };
  }
}

function serializeError(error) {
  const chain = [];
  const seen = new Set();
  let current = error;
  for (let depth = 0; current && depth < 8; depth += 1) {
    if (typeof current === 'object') {
      if (seen.has(current)) break;
      seen.add(current);
    }
    if (current instanceof Error) {
      chain.push({
        name: current.name,
        message: current.message.slice(0, 4000),
        stack: current.stack?.slice(0, 8000),
      });
      current = current.cause;
    } else if (typeof current === 'object') {
      chain.push({
        name: typeof current.name === 'string' ? current.name : undefined,
        message: typeof current.message === 'string' ? current.message.slice(0, 4000) : undefined,
        error: typeof current.error === 'string' ? current.error.slice(0, 4000) : undefined,
      });
      current = current.cause ?? current.error;
    } else {
      chain.push({ message: String(current).slice(0, 4000) });
      break;
    }
  }
  return chain;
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
let page;
let cdp;
let runtimeTelemetry;
let startTime = null;
let loop = 0;
let lastSuccessfulLoop = 0;
let currentStage = 'startup';
const pageErrors = [];
const consoleErrors = [];
const consoleWarnings = [];
const consoleSeverityCounts = { error: 0, warning: 0 };
const consoleWarningTypeCounts = Object.create(null);
const samples = [];
const mprLatenciesMs = [];
const mprLatencySamples = [];
const largeSeriesLatenciesMs = [];
const largeSeriesLatencySamples = [];
let droppedMprLatencySamples = 0;
let droppedLargeSeriesLatencySamples = 0;
let pageErrorCount = 0;
let criticalFailureCount = 0;
let criticalEvidenceWriteErrorCount = 0;
const heapSnapshotPaths = {};
const diagnosticEvents = [];
const imageReadinessSamples = [];
let imageReadinessSampleCount = 0;
let droppedImageReadinessSamples = 0;
let imageReadinessVerifiedLoopCount = 0;
let lastImageReadinessLoop = 0;
const pendingRequests = new Map();
const workerRecords = [];
let droppedDiagnosticEvents = 0;
let droppedPendingRequests = 0;
let nextRequestId = 0;
let nextWorkerId = 0;

function recordDiagnostic(type, detail = {}) {
  diagnosticEvents.push({ time: new Date().toISOString(), type, detail });
  if (diagnosticEvents.length > DIAGNOSTIC_LIMIT) {
    diagnosticEvents.splice(0, diagnosticEvents.length - DIAGNOSTIC_LIMIT);
    droppedDiagnosticEvents += 1;
  }
}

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
    args: CHROMIUM_LAUNCH_ARGS,
  });
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  page = await ctx.newPage();
  cdp = await ctx.newCDPSession(page);
  runtimeTelemetry = await installRuntimeTelemetry(page, {
    onCriticalEvent: (event) => persistCriticalEvent({
      source: 'browser-runtime',
      ...event,
    }),
  });
  await cdp.send('HeapProfiler.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Performance.enable');

  page.on('pageerror', (error) => {
    const record = {
      time: new Date().toISOString(),
      error: serializeError(error),
    };
    boundedPush(pageErrors, record, 128);
    pageErrorCount += 1;
    persistCriticalEvent({ source: 'playwright-pageerror', ...record });
    recordDiagnostic('page-error', { error: serializeError(error) });
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error' || msg.type() === 'warning') {
      const txt = msg.text();
      const record = {
        time: new Date().toISOString(),
        type: msg.type(),
        text: txt.slice(0, 4000),
      };
      if (msg.type() === 'error') {
        boundedPush(consoleErrors, record, 128);
        consoleSeverityCounts.error += 1;
        persistCriticalEvent({ source: 'playwright-console-error', ...record });
      } else {
        boundedPush(consoleWarnings, record, 128);
        consoleSeverityCounts.warning += 1;
        const warningType = classifyWarning(txt);
        consoleWarningTypeCounts[warningType] =
          (consoleWarningTypeCounts[warningType] ?? 0) + 1;
      }
      recordDiagnostic(`console-${msg.type()}`, { text: txt.slice(0, 2000) });
    }
  });
  page.on('request', (request) => {
    const requestId = ++nextRequestId;
    const detail = {
      requestId,
      url: request.url().slice(0, 1000),
      method: request.method(),
      resourceType: request.resourceType(),
      startedAt: new Date().toISOString(),
    };
    if (pendingRequests.size >= DIAGNOSTIC_LIMIT) {
      pendingRequests.delete(pendingRequests.keys().next().value);
      droppedPendingRequests += 1;
    }
    pendingRequests.set(request, detail);
    recordDiagnostic('request-start', detail);
  });
  page.on('requestfinished', (request) => {
    const detail = pendingRequests.get(request);
    pendingRequests.delete(request);
    recordDiagnostic('request-finished', {
      requestId: detail?.requestId,
      url: detail?.url,
      completedAt: new Date().toISOString(),
    });
  });
  page.on('requestfailed', (request) => {
    const detail = pendingRequests.get(request);
    pendingRequests.delete(request);
    recordDiagnostic('request-failed', {
      requestId: detail?.requestId,
      url: detail?.url ?? request.url().slice(0, 1000),
      failure: request.failure()?.errorText?.slice(0, 2000),
      failedAt: new Date().toISOString(),
    });
  });
  page.on('worker', (worker) => {
    const record = {
      workerId: ++nextWorkerId,
      url: worker.url().slice(0, 1000),
      createdAt: new Date().toISOString(),
    };
    boundedPush(workerRecords, record, 128);
    recordDiagnostic('worker-created', record);
  });
  cdp.on('Runtime.exceptionThrown', ({ exceptionDetails }) => {
    recordDiagnostic('runtime-exception', {
      text: exceptionDetails.text?.slice(0, 2000),
      exception: exceptionDetails.exception?.description?.slice(0, 4000),
      url: exceptionDetails.url,
      lineNumber: exceptionDetails.lineNumber,
      columnNumber: exceptionDetails.columnNumber,
    });
  });

  currentStage = 'initial-page-load';
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready').first().waitFor({ timeout: 30000 });

  async function sampleGcHeap(loop) {
    await cdp.send('HeapProfiler.collectGarbage');
    await page.evaluate(() => {
      if (typeof window.gc === 'function') window.gc();
    });
    await sleep(50);
    const sample = await page.evaluate(({ loop: l, domDiagnostics }) => {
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
    let v8Heap = null;
    let domCounters = null;
    try {
      v8Heap = await cdp.send('Runtime.getHeapUsage');
    } catch (error) {
      recordDiagnostic('v8-heap-snapshot-failed', { error: serializeError(error) });
    }
    try {
      domCounters = await cdp.send('Memory.getDOMCounters');
    } catch (error) {
      recordDiagnostic('dom-counter-snapshot-failed', { error: serializeError(error) });
    }
    let runtimeSnapshot = null;
    try {
      runtimeSnapshot = await runtimeTelemetry.snapshot();
    } catch (error) {
      recordDiagnostic('runtime-telemetry-snapshot-failed', { error: serializeError(error) });
    }
    const runtimeFailures = runtimeFailureCounts(runtimeSnapshot);
    return {
      ...sample,
      v8HeapUsedMB: v8Heap ? +(v8Heap.usedSize / 1048576).toFixed(3) : null,
      v8BackingStorageMB: v8Heap ? +(v8Heap.backingStorageSize / 1048576).toFixed(3) : null,
      domDocuments: domCounters?.documents ?? null,
      domJsEventListeners: domCounters?.jsEventListeners ?? null,
      domNodesByCdp: domCounters?.nodes ?? null,
      pendingBrowserRequests: pendingRequests.size,
      activePageWorkers: page.workers().length,
      pendingDecoderJobs: runtimeSnapshot?.workers?.pendingJobCount ?? null,
      observedWorkerCount: runtimeSnapshot?.workers?.activeCount ?? null,
      blobUrlTrackedActive: runtimeSnapshot?.blobUrls?.trackedActive ?? null,
      runtimeFailureEventCount: runtimeSnapshot
        ? runtimeFailures.criticalFailureEvents
        : null,
      runtimeImageLoadFailureCount: runtimeFailures.imageLoadFailures,
      workerFailureCount: runtimeFailures.workerFailures,
      runtimeEventCounts: runtimeSnapshot?.counts ?? null,
    };
  }

  async function waitForVerifiedImage(loop, stage) {
    await page.waitForFunction(() => {
      const visible = [...document.querySelectorAll('.viewport-element')]
        .filter((element) => element.getClientRects().length > 0);
      return visible.some((element) => {
        const canvas = element.querySelector('canvas');
        return (
          element.dataset.readinessState === 'READY_VALID' &&
          element.dataset.readinessImageIdentityMatch === 'true' &&
          element.dataset.readinessPixelValidated === 'true' &&
          Number(element.dataset.readinessStackGeneration) > 0 &&
          Number(element.dataset.readinessRequestGeneration) > 0 &&
          !!canvas &&
          canvas.width > 0 &&
          canvas.height > 0
        );
      });
    }, { timeout: 30000 });
    const evidence = await page.evaluate(() => {
      const element = [...document.querySelectorAll('.viewport-element')]
        .find((candidate) =>
          candidate.getClientRects().length > 0 &&
          candidate.dataset.readinessState === 'READY_VALID' &&
          candidate.dataset.readinessImageIdentityMatch === 'true' &&
          candidate.dataset.readinessPixelValidated === 'true',
        );
      const canvas = element?.querySelector('canvas');
      return element && canvas ? {
        state: element.dataset.readinessState,
        imageIdentityMatch: element.dataset.readinessImageIdentityMatch,
        pixelValidated: element.dataset.readinessPixelValidated,
        stackGeneration: Number(element.dataset.readinessStackGeneration),
        requestGeneration: Number(element.dataset.readinessRequestGeneration),
        canvasWidth: canvas.width,
        canvasHeight: canvas.height,
      } : null;
    });
    if (!evidence) {
      throw new Error(`Verified image readiness disappeared after ${stage}`);
    }
    imageReadinessSampleCount += 1;
    if (imageReadinessSamples.length < DIAGNOSTIC_LIMIT) {
      imageReadinessSamples.push({ loop, stage, ...evidence });
    } else {
      droppedImageReadinessSamples += 1;
    }
    if (lastImageReadinessLoop !== loop) {
      imageReadinessVerifiedLoopCount += 1;
      lastImageReadinessLoop = loop;
    }
    recordDiagnostic('verified-image-ready', { loop, stage, ...evidence });
    return evidence;
  }

  const baseline = await sampleGcHeap(0);
  console.log(`Baseline post-mount heap: ${baseline.usedMB} MB (DOM=${baseline.domNodes})`);
  if (HEAP_SNAPSHOT_CYCLES > 0) await takeHeapSnapshot('before', cdp);

  startTime = Date.now();
  const endTime = startTime + SOAK_SECONDS * 1000;

  while (Date.now() < endTime) {
    loop += 1;

    // Step A: Phantom 5-slice + Slice nav + Stack -> MPR -> Stack
    currentStage = 'load-phantom';
    await page.locator('input[type=file]').first().setInputFiles(PHANTOM);
    await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
    await page.waitForFunction(
      () => !document.querySelector('[data-testid="import-progress"]') && !!document.querySelector('.viewport-element canvas'),
      { timeout: 15000 },
    );
    await waitForVerifiedImage(loop, 'phantom-frame-1');
    await sleep(100);
    await page.locator('input[aria-label^="Frame number"]').first().fill('3');
    await page.getByText('Slice 3 / 5').first().waitFor({ timeout: 15000 });
    await waitForVerifiedImage(loop, 'phantom-frame-3');

    if (WITH_MPR) {
      currentStage = 'stack-to-mpr';
      const mprT0 = performance.now();
      await page.getByRole('button', { name: 'MPR', exact: true }).click();
      await page.locator('.mpr-panel').first().waitFor({ timeout: 20000 });
      if (WAIT_FOR_MPR_READY) {
        await page.locator('.mpr-panel[data-mpr-phase="ready"]').waitFor({ timeout: 20000 });
      } else {
        await sleep(200);
      }
      const mprElapsedMs = +(performance.now() - mprT0).toFixed(1);
      if (mprLatencySamples.length < LATENCY_SAMPLE_LIMIT) {
        mprLatenciesMs.push(mprElapsedMs);
        mprLatencySamples.push({
          loop,
          elapsedSec: +((Date.now() - startTime) / 1000).toFixed(1),
          durationMs: mprElapsedMs,
        });
      } else {
        droppedMprLatencySamples += 1;
      }
      await page.getByRole('button', { name: 'Stack', exact: true }).click();
      await page.locator('.viewport-element').first().waitFor({ timeout: 15000 });
    }

    // Step B: Modality LUT overflow + Padding Mask + Deflated DICOM
    currentStage = 'load-standards-fixtures';
    await page.locator('input[type=file]').first().setInputFiles([OVERFLOW_U8, ...PAD_SERIES, DEFLATED]);
    await page.waitForFunction(
      () => document.querySelectorAll('.study-card').length >= 3 && !document.querySelector('[data-testid="import-progress"]'),
      { timeout: 30000 },
    );

    // Step C: Every 10th loop (and loop 1), close current studies cleanly and benchmark 200-slice LARGE series load
    if (loop === 1 || loop % 10 === 0) {
      currentStage = 'close-before-large-series';
      await page.getByRole('button', { name: 'Close all', exact: true }).click();
      await page.waitForFunction(() => document.querySelectorAll('.study-card').length === 0, {
        timeout: 15000,
      });
      const largeT0 = performance.now();
      currentStage = 'load-200-slice-series';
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
        await page.screenshot({ path: FAILURE_SCREENSHOT_PATH, fullPage: true });
        recordDiagnostic('large-series-readiness-timeout', {
          loop,
          importState,
          screenshot: FAILURE_SCREENSHOT_PATH,
          error: serializeError(error),
        });
        console.error(`Large-series import stalled at loop ${loop}; UI state:`, JSON.stringify(importState));
        console.error(`Failure screenshot: ${FAILURE_SCREENSHOT_PATH}`);
        throw error;
      }
      const largeSeriesElapsedMs = +(performance.now() - largeT0).toFixed(1);
      if (largeSeriesLatencySamples.length < LATENCY_SAMPLE_LIMIT) {
        largeSeriesLatenciesMs.push(largeSeriesElapsedMs);
        largeSeriesLatencySamples.push({
          loop,
          elapsedSec: +((Date.now() - startTime) / 1000).toFixed(1),
          durationMs: largeSeriesElapsedMs,
        });
      } else {
        droppedLargeSeriesLatencySamples += 1;
      }
      await waitForVerifiedImage(loop, 'large-series-frame-1');
      await page.locator('input[aria-label^="Frame number"]').first().fill('100');
      await sleep(100);
      await waitForVerifiedImage(loop, 'large-series-frame-100');
    }

    // Step D: Close all and verify cleanup
    currentStage = 'close-and-sample-resources';
    await page.getByRole('button', { name: 'Close all', exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll('.study-card').length === 0, {
      timeout: 15000,
    });

    const snap = await sampleGcHeap(loop);
    snap.elapsedSec = +((Date.now() - startTime) / 1000).toFixed(1);
    samples.push(snap);
    lastSuccessfulLoop = loop;
    recordDiagnostic('loop-complete', {
      loop,
      elapsedSec: snap.elapsedSec,
      heapMB: snap.usedMB,
      backingStorageMB: snap.v8BackingStorageMB,
      domNodes: snap.domNodes,
      cacheText: snap.cacheText,
    });
    if (loop === 1 || loop % 10 === 0) {
      const runtimeProgress = await runtimeTelemetry.snapshot();
      fs.writeFileSync(RESULT_PATH, JSON.stringify({
        runId: RUN_ID,
        status: 'running',
        sourceRevision: runtimeProvenance.sourceRevision,
        historicalArtifactReference: process.env.CANDIDATE_ARTIFACT_ID ?? null,
        declaredCandidateCommit: process.env.CANDIDATE_COMMIT ?? null,
        viewerDistributionSha256: runtimeProvenance.distributionManifestSha256,
        provenance: provenanceRecord,
        configuredDurationSeconds: SOAK_SECONDS,
        mprEnabled: WITH_MPR,
        lastSuccessfulLoop,
        imageReadinessVerifiedLoopCount,
        imageReadinessSampleCount,
        imageReadinessSamples,
        droppedImageReadinessSamples,
        elapsedSec: snap.elapsedSec,
        samples,
        pendingRequests: [...pendingRequests.values()],
        droppedPendingRequests,
        workersObserved: workerRecords,
        nodeProcessMemory: process.memoryUsage(),
        runtimeTelemetry: runtimeProgress ? {
          counts: runtimeProgress.counts,
          droppedEvents: runtimeProgress.droppedEvents,
          droppedFailures: runtimeProgress.droppedFailures,
          droppedCounterKeys: runtimeProgress.droppedCounterKeys,
          criticalSinkErrors: runtimeProgress.criticalSinkErrors,
          failures: runtimeProgress.failures?.slice(-32) ?? [],
          events: runtimeProgress.events?.slice(-64) ?? [],
          workers: {
            activeCount: runtimeProgress.workers?.activeCount ?? null,
            pendingJobCount: runtimeProgress.workers?.pendingJobCount ?? null,
            pending: runtimeProgress.workers?.pending?.slice(-64) ?? [],
            records: runtimeProgress.workers?.records?.slice(-32) ?? [],
          },
          countsByWorker: runtimeProgress.countsByWorker,
          countsByViewport: runtimeProgress.countsByViewport,
          countsByImageRequest: runtimeProgress.countsByImageRequest,
          blobUrls: runtimeProgress.blobUrls,
          jsHeap: runtimeProgress.jsHeap,
          hostEvents: runtimeTelemetry.hostEvents.slice(-64),
        } : null,
        consoleSeverityCounts,
        consoleWarningTypeCounts,
        pageErrorCount,
        criticalFailureCount,
        criticalEvidenceWriteErrorCount,
        criticalFailureLogPath: CRITICAL_EVENTS_PATH,
        performance: {
          mprLatencySamples,
          droppedMprLatencySamples,
          largeSeriesLatencySamples,
          droppedLargeSeriesLatencySamples,
        },
        pageErrors,
        consoleErrors,
        consoleWarnings,
        diagnosticEvents,
        droppedDiagnosticEvents,
      }, null, 2));
    }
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
  await runtimeTelemetry.flushCriticalEvents();
  const finalRuntimeTelemetry = await runtimeTelemetry.snapshot();
  const runtimeFailures = runtimeFailureCounts(finalRuntimeTelemetry);
  const criticalEvidenceWriteErrors =
    criticalEvidenceWriteErrorCount +
    (finalRuntimeTelemetry?.criticalSinkErrors ?? 0);
  const mprLatencySummary = summarizeLatencies(mprLatenciesMs);
  const largeSeriesLatencySummary = summarizeLatencies(largeSeriesLatenciesMs);
  const avgMprMs = mprLatencySummary?.meanMs ?? 0;
  const avgLargeMs = largeSeriesLatencySummary?.meanMs ?? 0;
  const acceptance = evaluateSoakAcceptance({
    configuredDurationSeconds: SOAK_SECONDS,
    elapsedSeconds: elapsedSec,
    pageErrorCount,
    consoleErrorCount: consoleSeverityCounts.error,
    runtimeImageLoadFailureCount: runtimeFailures.imageLoadFailures,
    runtimeFailureEventCount: runtimeFailures.criticalFailureEvents,
    workerFailureCount: runtimeFailures.workerFailures,
    criticalEvidenceWriteErrors,
    pendingRequestCount: pendingRequests.size,
    droppedPendingRequests,
    pendingDecoderJobCount: finalRuntimeTelemetry?.workers?.pendingJobCount ?? null,
    allCleanCloses,
    completedLoops: loop,
    imageReadinessVerifiedLoops: imageReadinessVerifiedLoopCount,
    droppedPerformanceSamples:
      droppedMprLatencySamples + droppedLargeSeriesLatencySamples,
    steadyStateSlopeMbPerLoop: steadySlope,
    mprEnabled: WITH_MPR,
    mprWaitsForReady: WAIT_FOR_MPR_READY,
  });
  const acceptancePassed = acceptance.passed;

  const report = {
    runId: RUN_ID,
    status: acceptancePassed ? 'passed' : 'completed-with-threshold-failure',
    processExitStatus: acceptancePassed ? 0 : 1,
    acceptancePassed,
    acceptanceChecks: acceptance.checks,
    acceptanceFailures: acceptance.failures,
    isFullDurationQualification:
      SOAK_SECONDS >= 1800 && elapsedSec >= SOAK_SECONDS,
    sourceRevision: runtimeProvenance.sourceRevision,
    historicalArtifactReference: process.env.CANDIDATE_ARTIFACT_ID ?? null,
    declaredCandidateCommit: process.env.CANDIDATE_COMMIT ?? null,
    viewerDistributionSha256: runtimeProvenance.distributionManifestSha256,
    provenance: provenanceRecord,
    environment: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      osRelease: os.release(),
      logicalCpuCount: os.cpus().length,
      totalMemoryBytes: os.totalmem(),
      browserVersion: browser.version(),
      browserExecutable: findChromium(),
      browserLaunchArgs: CHROMIUM_LAUNCH_ARGS,
      viewport: { width: 1400, height: 900 },
      userAgent: await page.evaluate(() => navigator.userAgent),
    },
    workload: {
      fixtureFiles: LARGE_SERIES.length,
      fixtureBytes: LARGE_SERIES.reduce((sum, file) => sum + fs.statSync(file).size, 0),
      durationSeconds: SOAK_SECONDS,
      lastSuccessfulLoop,
    },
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
    performance: {
      mprSwitch: {
        summary: mprLatencySummary,
        earlyVsLate: compareLatencyWindow(mprLatenciesMs),
        samples: mprLatencySamples,
        droppedSamples: droppedMprLatencySamples,
      },
      largeSeries200Load: {
        summary: largeSeriesLatencySummary,
        earlyVsLate: compareLatencyWindow(largeSeriesLatenciesMs),
        samples: largeSeriesLatencySamples,
        droppedSamples: droppedLargeSeriesLatencySamples,
      },
    },
    imageReadiness: {
      verifiedLoopCount: imageReadinessVerifiedLoopCount,
      sampleCount: imageReadinessSampleCount,
      samples: imageReadinessSamples,
      droppedSamples: droppedImageReadinessSamples,
    },
    pageErrorCount,
    pageErrors,
    consoleSeverityCounts,
    consoleWarningTypeCounts,
    consoleErrors,
    consoleWarnings,
    criticalFailureCount,
    runtimeImageLoadFailureCount: runtimeFailures.imageLoadFailures,
    runtimeFailureEventCount: runtimeFailures.criticalFailureEvents,
    criticalFailureLogPath: CRITICAL_EVENTS_PATH,
    criticalEvidenceWriteErrors,
    runtimeTelemetry: {
      ...finalRuntimeTelemetry,
      hostEvents: runtimeTelemetry.hostEvents.slice(-512),
    },
    pendingRequestsAtEnd: [...pendingRequests.values()],
    pendingDecoderJobsAtEnd: finalRuntimeTelemetry?.workers?.pending ?? null,
    droppedPendingRequests,
    workersObserved: workerRecords,
    diagnosticEvents,
    droppedDiagnosticEvents,
    samples,
  };

  fs.writeFileSync(RESULT_PATH, JSON.stringify(report, null, 2));

  console.log(`\nSOAK COMPLETE: ${loop} loops in ${elapsedSec}s`);
  console.log(`Baseline=${baseline.usedMB} MB, Final=${report.finalSample?.usedMB} MB, Min=${minUsedMB} MB, Max=${maxUsedMB} MB`);
  console.log(`Whole-run slope=${wholeSlope} MB/loop, Steady-state slope=${steadySlope} MB/loop`);
  console.log(`Avg MPR switch=${avgMprMs} ms, Avg 200-slice load=${avgLargeMs} ms, Clean closes=${allCleanCloses}`);
  console.log(
  `PageErrors=${pageErrorCount}, ConsoleErrors=${consoleSeverityCounts.error}, ConsoleWarnings=${consoleSeverityCounts.warning}`,
  );
  console.log(`Acceptance=${acceptancePassed}; failed checks=${acceptance.failures.join(',') || 'none'}`);
  console.log(`Results=${RESULT_PATH}`);

  if (!acceptancePassed) {
    process.exitCode = 1;
  }
} catch (err) {
  const failureAt = new Date().toISOString();
  persistCriticalEvent({
    source: 'soak-harness',
    type: 'soak-failure',
    at: failureAt,
    stage: currentStage,
    lastSuccessfulLoop,
    failingLoop: loop > lastSuccessfulLoop ? loop : null,
    error: serializeError(err),
  });
  let pageState = null;
  if (page) {
    try {
      pageState = await page.evaluate(() => ({
        title: document.title,
        url: location.href,
        bodyText: document.body?.innerText?.slice(0, 12000) ?? null,
        domNodes: document.querySelectorAll('*').length,
        studyCards: document.querySelectorAll('.study-card').length,
        frameInputs: [...document.querySelectorAll('input[aria-label^="Frame number"]')].map((el) => ({
          value: el.value,
          visible: !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length),
        })),
        loadingIndicators: [...document.querySelectorAll('[data-testid="import-progress"]')].map((el) => el.textContent),
        readiness: [...document.querySelectorAll('.viewport-element')].map((el) => ({
          state: el.dataset.readinessState ?? null,
          stackGeneration: el.dataset.readinessStackGeneration ?? null,
          requestGeneration: el.dataset.readinessRequestGeneration ?? null,
          imageIdentityMatch: el.dataset.readinessImageIdentityMatch ?? null,
          pixelValidated: el.dataset.readinessPixelValidated ?? null,
        })),
      }));
    } catch (captureError) {
      recordDiagnostic('failure-dom-capture-failed', { error: serializeError(captureError) });
    }
  }
  if (page && !fs.existsSync(FAILURE_SCREENSHOT_PATH)) {
    try {
      await page.screenshot({ path: FAILURE_SCREENSHOT_PATH, fullPage: true });
    } catch (captureError) {
      recordDiagnostic('failure-screenshot-capture-failed', { error: serializeError(captureError) });
    }
  }
  let heapAtFailure = null;
  if (cdp) {
    try {
      heapAtFailure = await cdp.send('Runtime.getHeapUsage');
    } catch (captureError) {
      recordDiagnostic('failure-heap-capture-failed', { error: serializeError(captureError) });
    }
  }
  let runtimeTelemetryAtFailure = null;
  if (runtimeTelemetry) {
    try {
      await runtimeTelemetry.flushCriticalEvents();
      runtimeTelemetryAtFailure = {
        ...(await runtimeTelemetry.snapshot()),
        hostEvents: runtimeTelemetry.hostEvents.slice(-512),
      };
    } catch (captureError) {
      recordDiagnostic('failure-runtime-telemetry-capture-failed', { error: serializeError(captureError) });
    }
  }
  let activeWorkersAtFailure = null;
  if (page) {
    try {
      activeWorkersAtFailure = page.workers().map((worker) => worker.url());
    } catch (captureError) {
      recordDiagnostic('failure-worker-capture-failed', { error: serializeError(captureError) });
    }
  }
  const elapsedSec = startTime === null ? 0 : +((Date.now() - startTime) / 1000).toFixed(1);
  const partialReport = {
    runId: RUN_ID,
    status: 'failed',
    processExitStatus: 1,
    classification: 'runtime-or-test-failure',
    processExitStatus: 1,
    sourceRevision: runtimeProvenance.sourceRevision,
    historicalArtifactReference: process.env.CANDIDATE_ARTIFACT_ID ?? null,
    declaredCandidateCommit: process.env.CANDIDATE_COMMIT ?? null,
    viewerDistributionSha256: runtimeProvenance.distributionManifestSha256,
    provenance: provenanceRecord,
    environment: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      osRelease: os.release(),
      logicalCpuCount: os.cpus().length,
      totalMemoryBytes: os.totalmem(),
      browserVersion: browser?.version() ?? null,
      browserExecutable: findChromium(),
      browserLaunchArgs: CHROMIUM_LAUNCH_ARGS,
      viewport: { width: 1400, height: 900 },
    },
    configuredDurationSeconds: SOAK_SECONDS,
    configuredDurationCompleted: elapsedSec >= SOAK_SECONDS,
    mprEnabled: WITH_MPR,
    elapsedSec,
    lastSuccessfulLoop,
    failingLoop: loop > lastSuccessfulLoop ? loop : null,
    failureStage: currentStage,
    failureAt,
    exceptionChain: serializeError(err),
    resourceSnapshot: {
      heapAtFailure,
      nodeProcessMemory: process.memoryUsage(),
      recentSamples: samples.slice(-5),
      pendingRequests: [...pendingRequests.values()],
      droppedPendingRequests,
      activePageWorkers: activeWorkersAtFailure,
      runtimeTelemetry: runtimeTelemetryAtFailure,
    },
    pageState,
    screenshot: fs.existsSync(FAILURE_SCREENSHOT_PATH) ? FAILURE_SCREENSHOT_PATH : null,
    pageErrors,
    pageErrorCount,
    consoleSeverityCounts,
    consoleWarningTypeCounts,
    consoleErrors,
    consoleWarnings,
    criticalFailureCount,
    criticalEvidenceWriteErrorCount,
    criticalFailureLogPath: CRITICAL_EVENTS_PATH,
    imageReadiness: {
      verifiedLoopCount: imageReadinessVerifiedLoopCount,
      sampleCount: imageReadinessSampleCount,
      samples: imageReadinessSamples,
      droppedSamples: droppedImageReadinessSamples,
    },
    performance: {
      mprLatencySamples,
      droppedMprLatencySamples,
      largeSeriesLatencySamples,
      droppedLargeSeriesLatencySamples,
    },
    workersObserved: workerRecords,
    diagnosticEvents,
    droppedDiagnosticEvents,
  };
  fs.writeFileSync(RESULT_PATH, JSON.stringify(partialReport, null, 2));
  console.error('SOAK FAILURE:', JSON.stringify(partialReport, null, 2));
  console.error(`Partial results: ${RESULT_PATH}`);
  throw err;
} finally {
  if (browser) await browser.close().catch(() => {});
  server.close();
  fs.rmSync(TMP, { recursive: true, force: true });
}
