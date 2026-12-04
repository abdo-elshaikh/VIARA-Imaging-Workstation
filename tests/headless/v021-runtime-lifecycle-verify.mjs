#!/usr/bin/env node
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { installRuntimeTelemetry } from './v021-runtime-telemetry.mjs';
import { captureRuntimeProvenance } from './v021-runtime-provenance.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DIST = path.join(ROOT, 'apps/viewer/dist');
const RUN_ID = (process.env.LIFECYCLE_RUN_ID || new Date().toISOString())
  .replace(/[^a-zA-Z0-9._-]/g, '-');
const EVIDENCE_DIR = process.env.LIFECYCLE_EVIDENCE_DIR
  ? path.resolve(process.env.LIFECYCLE_EVIDENCE_DIR)
  : path.join(ROOT, 'artifacts/validation/runtime-investigation', `lifecycle-${RUN_ID}`);
const RESULT_PATH = path.join(EVIDENCE_DIR, 'lifecycle-results.json');
const FAILURE_SCREENSHOT_PATH = path.join(EVIDENCE_DIR, 'failure.png');
const LOOP_TARGET = Number(process.env.LIFECYCLE_TRANSITIONS || '1000');
const CANCELLATION_ATTEMPTS = Number(process.env.LIFECYCLE_CANCELLATION_ATTEMPTS || '5');
const SAME_SERIES_IMPORTS = Number(process.env.LIFECYCLE_SAME_IMPORTS || '10');
const MINIMAL_MODE = process.env.LIFECYCLE_MINIMAL === '1';
const TRANSITIONS_ONLY = process.env.LIFECYCLE_TRANSITIONS_ONLY === '1';
const CACHE_ONLY = process.env.LIFECYCLE_CACHE_ONLY === '1';
const LARGE_SERIES = path.join(ROOT, 'datasets/synthetic-large-series');
const SIMPLE_SERIES = path.join(ROOT, 'datasets/synthetic-ct-phantom');
const SCALE_SERIES = path.join(ROOT, 'datasets/synthetic-scale-series');
const DIFFERENT_DATASETS = [
  'synthetic-comparison',
  'synthetic-ct-oblique',
  'synthetic-large-volume',
  'synthetic-tilted',
  'synthetic-volume-phantom',
  'synthetic-volume-shifted',
];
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
const LAUNCH_ARGS = [
  '--no-sandbox',
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
];

function findChromium() {
  const candidates = [
    process.env.CHROMIUM_EXECUTABLE,
    chromium.executablePath(),
    path.join(os.homedir(), '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome'),
    path.join(process.env.LOCALAPPDATA ?? '', 'ms-playwright/chromium-1255/chrome-win64/chrome.exe'),
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ].filter(Boolean);
  return candidates.find((candidate) => fs.existsSync(candidate));
}

function boundedPush(target, value, limit = 128) {
  target.push(value);
  if (target.length > limit) target.splice(0, target.length - limit);
}

if (!Number.isInteger(LOOP_TARGET) || LOOP_TARGET < 1) {
  throw new Error('LIFECYCLE_TRANSITIONS must be a positive integer.');
}
if (fs.existsSync(EVIDENCE_DIR)) {
  throw new Error(`Refusing to overwrite existing lifecycle evidence: ${EVIDENCE_DIR}`);
}
fs.mkdirSync(EVIDENCE_DIR, { recursive: true });

function getDicomFiles(directory) {
  const files = [];
  const visit = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) visit(fullPath);
      else if (entry.isFile() && entry.name.toLowerCase().endsWith('.dcm')) files.push(fullPath);
    }
  };
  visit(directory);
  return files.sort();
}

function getFileBytes(files) {
  return files.reduce((total, file) => total + fs.statSync(file).size, 0);
}

function startDistServer(rootDir) {
  const server = http.createServer((request, response) => {
    const cleanPath = (request.url ?? '/').split('?')[0];
    const relativePath = cleanPath === '/' ? 'index.html' : cleanPath.replace(/^\/+/, '');
    const filePath = path.join(rootDir, relativePath);
    if (!filePath.startsWith(rootDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      response.writeHead(404);
      response.end('Not found');
      return;
    }
    response.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream',
    });
    fs.createReadStream(filePath).pipe(response);
  });
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, url: `http://127.0.0.1:${server.address().port}/` });
    });
  });
}

async function waitReady(page, expectedSlice, telemetry, requestedAt) {
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="import-progress"]')
      && document.querySelectorAll('.study-card').length > 0
      && !!document.querySelector('.viewport-element canvas'),
    null,
    { timeout: 60000 },
  );
  if (expectedSlice) {
    await page.waitForFunction(
      (text) => (document.body?.innerText ?? '').includes(text),
      expectedSlice,
      { timeout: 60000 },
    );
  }
  await page.waitForFunction(
    () => !(document.body?.innerText ?? '').includes('Could not load'),
    null,
    { timeout: 10000 },
  );
  const deadline = Date.now() + 60000;
  let latestEventCounts = {};
  while (Date.now() < deadline) {
    const runtime = await telemetry.snapshot();
    latestEventCounts = runtime?.counts ?? {};
    const events = runtime?.events ?? [];
    const decoded = [...events].reverse().find((event) =>
      event.at >= requestedAt &&
      ['STACK_NEW_IMAGE', 'CORNERSTONE_STACK_NEW_IMAGE'].includes(event.type) &&
      event.detail?.viewportId &&
      event.detail?.image?.pixelCountValid === true &&
      event.detail?.image?.decodedPixelCount > 0,
    );
    if (decoded) {
      const expected = [...events].reverse().find((event) =>
        event.at >= requestedAt &&
        event.at <= decoded.at &&
        ['PRE_STACK_NEW_IMAGE', 'CORNERSTONE_PRE_STACK_NEW_IMAGE'].includes(event.type) &&
        event.detail?.viewportId === decoded.detail.viewportId &&
        event.detail?.imageId === decoded.detail.imageId,
      );
      const postedJob = events.find((event) =>
        event.at >= requestedAt &&
        event.type === 'decoder-job-posted' &&
        event.detail?.imageId === decoded.detail.imageId &&
        typeof event.detail?.requestId === 'string',
      );
      const decodeCompleted = postedJob && events.some((event) =>
        event.at >= postedJob.at &&
        event.type === 'decoder-job-completed' &&
        event.detail?.requestId === postedJob.detail.requestId &&
        event.detail?.pendingJobs === 0,
      );
      const rendered = events.find((event) =>
        event.at >= decoded.at &&
        ['IMAGE_RENDERED', 'CORNERSTONE_IMAGE_RENDERED'].includes(event.type) &&
        event.detail?.viewportId === decoded.detail.viewportId &&
        event.detail?.correlatedImageId === decoded.detail.imageId &&
        event.detail?.cachePresentAtRender !== false,
      );
      if (expected && decodeCompleted && rendered) {
        return {
          viewportId: decoded.detail.viewportId,
          expectedImageId: expected.detail.imageId,
          renderedImageId: rendered.detail.correlatedImageId,
          decodedPixelCount: decoded.detail.image.decodedPixelCount,
          pixelType: decoded.detail.image.pixelType,
          sampledPixels: decoded.detail.image.sampledPixels,
          cachePresentAtRender: rendered.detail.cachePresentAtRender ?? null,
          renderedAt: rendered.at,
        };
      }
    }
    await page.waitForTimeout(100);
  }
  throw new Error(
    `Image readiness was not proven for the current import; event counts=${JSON.stringify(latestEventCounts)}`,
  );
}

async function pageState(page, telemetry) {
  const dom = await page.evaluate(() => ({
    title: document.title,
    bodyText: document.body?.innerText?.slice(0, 8000) ?? '',
    studyCards: [...document.querySelectorAll('.study-card')].map((card) => card.textContent?.trim().slice(0, 500) ?? ''),
    patientData: [...document.querySelectorAll('.study-card')].map((card) => ({
      patientName: card.querySelector('.patient')?.textContent?.trim() ?? null,
      patientId: card.querySelector('.current-study-grid .cs-value')?.textContent?.trim() ?? null,
      studyUID: card.querySelector('.sub[title]')?.getAttribute('title') ?? null,
    })),
    frameInputs: [...document.querySelectorAll('input[aria-label^="Frame number"]')].map((input) => input.value),
    canvasCount: document.querySelectorAll('.viewport-element canvas').length,
    readiness: [...document.querySelectorAll('.viewport-element')].map((element) => ({
      state: element.dataset.readinessState ?? null,
      imageIdentityMatch: element.dataset.readinessImageIdentityMatch === 'true',
      pixelValidated: element.dataset.readinessPixelValidated === 'true',
    })),
    importProgress: document.querySelector('[data-testid="import-progress"]')?.textContent ?? null,
    cacheText: document.querySelector('.cache-status')?.textContent ?? '',
    visibleMeasurements: document.querySelectorAll('.measure-panel .mp-item').length,
    domNodes: document.querySelectorAll('*').length,
    jsHeap: performance.memory ? {
      usedBytes: performance.memory.usedJSHeapSize,
      totalBytes: performance.memory.totalJSHeapSize,
    } : null,
  }));
  return { ...dom, runtime: await telemetry.snapshot() };
}

const startedAt = new Date().toISOString();
const cases = [];
const state = {
  status: 'running',
  runId: RUN_ID,
  startedAt,
  environment: {
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    osRelease: os.release(),
    logicalCpuCount: os.cpus().length,
    totalMemoryBytes: os.totalmem(),
    browserExecutable: process.env.CHROMIUM_EXECUTABLE ?? null,
    browserLaunchArgs: LAUNCH_ARGS,
    viewport: { width: 1400, height: 900 },
  },
  workload: {
    same200SliceImports: SAME_SERIES_IMPORTS,
    differentDatasetDirectories: DIFFERENT_DATASETS,
    cancellationAttempts: CANCELLATION_ATTEMPTS,
    lifecycleTransitionsTarget: LOOP_TARGET,
    lifecycleCyclesTarget: Math.ceil(LOOP_TARGET / 2),
  },
  completedLifecycleTransitions: 0,
  completedLifecycleCycles: 0,
  imageReadiness: [],
  cancellationWindows: [],
  cases,
  failure: null,
};

function writeProgress() {
  state.updatedAt = new Date().toISOString();
  fs.writeFileSync(RESULT_PATH, JSON.stringify(state, null, 2));
}

let server;
let browser;
let page;
let cdp;
let telemetry;
let currentCase = 'startup';
let currentIteration = 0;
let expectedMalformedWindow = null;
const pageErrors = [];
const consoleErrors = [];
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'viara-v021-lifecycle-'));
const SOAK_DIST = path.join(TMP, 'dist');
fs.cpSync(DIST, SOAK_DIST, { recursive: true });
const provenance = captureRuntimeProvenance(
  ROOT,
  DIST,
  SOAK_DIST,
  [
    fileURLToPath(import.meta.url),
    fileURLToPath(new URL('./v021-runtime-telemetry.mjs', import.meta.url)),
    fileURLToPath(new URL('./v021-runtime-provenance.mjs', import.meta.url)),
  ],
);
state.sourceRevision = provenance.sourceRevision;
state.viewerDistributionSha256 = provenance.distributionManifestSha256;
const distributionManifestPath = path.join(EVIDENCE_DIR, 'tested-distribution-manifest.json');
fs.writeFileSync(
  distributionManifestPath,
  JSON.stringify(provenance.distributionManifest, null, 2),
);
const { distributionManifest, ...provenanceSummary } = provenance;
state.provenance = {
  ...provenanceSummary,
  distributionManifestPath,
};
state.historicalArtifactReference = process.env.CANDIDATE_ARTIFACT_ID ?? null;
state.declaredCandidateCommit = process.env.CANDIDATE_COMMIT ?? null;
writeProgress();

try {
  const largeFiles = getDicomFiles(LARGE_SERIES);
  const simpleFiles = getDicomFiles(SIMPLE_SERIES);
  if (largeFiles.length !== 200 || simpleFiles.length !== 5) {
    throw new Error(`Unexpected baseline fixture counts: large=${largeFiles.length}, simple=${simpleFiles.length}`);
  }
  const { server: distServer, url } = await startDistServer(SOAK_DIST);
  server = distServer;
  const executablePath = findChromium();
  if (!executablePath) throw new Error('No Chromium executable found for lifecycle qualification.');
  state.environment.browserExecutable = executablePath;
  browser = await chromium.launch({ executablePath, args: LAUNCH_ARGS });
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  page = await context.newPage();
  cdp = await context.newCDPSession(page);
  telemetry = await installRuntimeTelemetry(page);
  page.on('pageerror', (error) => boundedPush(pageErrors, {
    at: new Date().toISOString(),
    name: error.name,
    message: error.message?.slice(0, 3000),
    stack: error.stack?.slice(0, 3000),
  }));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      boundedPush(consoleErrors, { at: new Date().toISOString(), text: message.text().slice(0, 3000) });
    }
  });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  state.environment.browserVersion = browser.version();
  state.environment.userAgent = await page.evaluate(() => navigator.userAgent);
  await page.waitForFunction(
    () => {
      const bodyText = document.body?.innerText ?? '';
      return bodyText.includes('Viewer ready') || bodyText.includes('Init failed:');
    },
    null,
    { timeout: 30000 },
  );
  const initializationFailure = (await page.locator('body').innerText())
    .split('\n')
    .find((line) => line.startsWith('Init failed:'));
  if (initializationFailure) {
    throw new Error(`Viewer initialization failed: ${initializationFailure}`);
  }
  state.environment.largeSeriesFiles = largeFiles.length;
  state.environment.largeSeriesBytes = getFileBytes(largeFiles);
  writeProgress();

  async function closeAll() {
    await page.getByRole('button', { name: 'Close all', exact: true }).click();
    await page.waitForFunction(
      () => document.querySelectorAll('.study-card').length === 0
        && document.querySelectorAll('.measure-panel .mp-item').length === 0
        && !/Slice\s+\d+\s*\/\s*\d+/.test(document.body?.innerText ?? ''),
      null,
      { timeout: 30000 },
    );
    const closed = await page.evaluate(() => ({
      studyCards: document.querySelectorAll('.study-card').length,
      hasSliceStatus: /Slice\s+\d+\s*\/\s*\d+/.test(document.body?.innerText ?? ''),
      canvasCount: document.querySelectorAll('.viewport-element canvas').length,
      visibleMeasurements: document.querySelectorAll('.measure-panel .mp-item').length,
      cacheText: document.querySelector('.cache-status')?.textContent ?? '',
    }));
    if (
      closed.studyCards !== 0
      || closed.hasSliceStatus
      || closed.visibleMeasurements !== 0
    ) {
      throw new Error(`Study close left stale viewer state: ${JSON.stringify(closed)}`);
    }
    if (!/0 images/.test(closed.cacheText)) {
      throw new Error(`Study close did not empty image cache: ${closed.cacheText}`);
    }
    state.completedLifecycleTransitions += 1;
    return closed;
  }

  async function importAndWait(files, expectedSlice, label) {
    currentCase = label;
    const requestedAt = new Date().toISOString();
    await page.locator('input[type=file]').first().setInputFiles(files);
    const readiness = await waitReady(page, expectedSlice, telemetry, requestedAt);
    state.completedLifecycleTransitions += 1;
    const observedState = await pageState(page, telemetry);
    const cachedImageCount = Number(/(?:·\s*)?(\d+) images/.exec(observedState.cacheText)?.[1] ?? 0);
    if (cachedImageCount < 1) {
      throw new Error(`The active image was not represented in cache telemetry: ${observedState.cacheText}`);
    }
    boundedPush(state.imageReadiness, {
      case: label,
      iteration: currentIteration,
      readiness,
    }, 128);
    return {
      fileCount: files.length,
      bytes: getFileBytes(files),
      readiness,
      state: observedState,
    };
  }

  if (!CACHE_ONLY) {
    currentCase = 'repeat-same-200-slice-series';
    const sameSeries = [];
    for (let index = 1; index <= SAME_SERIES_IMPORTS; index += 1) {
      currentIteration = index;
      const loaded = await importAndWait(largeFiles, 'Slice 1 / 200', currentCase);
      sameSeries.push({
        iteration: index,
        fileCount: loaded.fileCount,
        bytes: loaded.bytes,
        pendingJobsAtReady: loaded.state.runtime?.workers?.pendingJobCount ?? null,
        cacheText: loaded.state.cacheText,
      });
      await closeAll();
      if (index % 2 === 0) {
        cases.push({ name: currentCase, iteration: index, status: 'running', recentSamples: sameSeries.slice(-2) });
        writeProgress();
      }
    }
    cases.push({ name: currentCase, status: 'passed', imports: sameSeries });
    writeProgress();
  }

  if ((!MINIMAL_MODE && !TRANSITIONS_ONLY) || CACHE_ONLY) {
  if (!CACHE_ONLY) {
  currentCase = 'repeat-different-synthetic-datasets';
  const differentSeries = [];
  for (let index = 0; index < DIFFERENT_DATASETS.length; index += 1) {
    const datasetName = DIFFERENT_DATASETS[index];
    const files = getDicomFiles(path.join(ROOT, 'datasets', datasetName));
    if (files.length === 0) throw new Error(`No DICOM fixtures in ${datasetName}`);
    const loaded = await importAndWait(files, null, `${currentCase}:${datasetName}`);
    differentSeries.push({
      dataset: datasetName,
      fileCount: loaded.fileCount,
      bytes: loaded.bytes,
      cacheText: loaded.state.cacheText,
    });
    await closeAll();
    cases.push({
      name: currentCase,
      iteration: index + 1,
      status: 'passed',
      dataset: differentSeries[differentSeries.length - 1],
    });
    writeProgress();
  }

  currentCase = 'measurement-cleanup-and-immediate-reopen';
  await importAndWait(simpleFiles, 'Slice 1 / 5', currentCase);
  await page.locator('input[aria-label^="Frame number"]').first().fill('3');
  await page.waitForFunction(
    () => (document.body?.innerText ?? '').includes('Slice 3 / 5'),
    null,
    { timeout: 15000 },
  );
  const canvasBox = await page.locator('.viewport-element canvas').first().boundingBox();
  if (!canvasBox) throw new Error('No visible canvas was available for the measurement cleanup check.');
  await page.getByRole('button', { name: 'Measure', exact: true }).click();
  await page.mouse.click(canvasBox.x + canvasBox.width * 0.4, canvasBox.y + canvasBox.height * 0.4);
  await page.mouse.click(canvasBox.x + canvasBox.width * 0.6, canvasBox.y + canvasBox.height * 0.4);
  await page.getByRole('tab', { name: /Measure/ }).click();
  await page.waitForFunction(
    () => document.querySelectorAll('.measure-panel .mp-item').length > 0,
    null,
    { timeout: 10000 },
  );
  await page.waitForTimeout(700);
  const measurementBeforeClose = await pageState(page, telemetry);
  if (measurementBeforeClose.visibleMeasurements === 0) {
    throw new Error('The cleanup check could not create a visible stored measurement.');
  }
  const closedAfterMeasurement = await closeAll();
  const reopenedAfterMeasurement = await importAndWait(
    simpleFiles,
    'Slice 1 / 5',
    `${currentCase}:immediate-reopen`,
  );
  await page.getByRole('tab', { name: /Measure/ }).click();
  await page.waitForTimeout(100);
  const measurementAfterReopen = await pageState(page, telemetry);
  if (measurementAfterReopen.visibleMeasurements !== 0) {
    throw new Error(`A stored measurement remained visible after close/reopen: ${measurementAfterReopen.visibleMeasurements}`);
  }
  cases.push({
    name: currentCase,
    status: 'passed',
    createdMeasurementCount: measurementBeforeClose.visibleMeasurements,
    closedAfterMeasurement,
    measurementsAfterImmediateReopen: measurementAfterReopen.visibleMeasurements,
  });
  await closeAll();
  writeProgress();
  }

  currentCase = 'cache-eviction-active-image-reference';
  const scaleFiles = getDicomFiles(SCALE_SERIES);
  const cacheMemoryFloor = Number(process.env.LIFECYCLE_CACHE_MEMORY_FLOOR_BYTES || 1 * 1024 ** 3);
  const freeMemoryBeforeCacheTest = os.freemem();
  if (scaleFiles.length !== 260) {
    throw new Error(`Unexpected scale-series fixture count: ${scaleFiles.length}/260`);
  }
  if (freeMemoryBeforeCacheTest < cacheMemoryFloor) {
    throw new Error(`Cache-pressure test withheld by memory safety floor: ${freeMemoryBeforeCacheTest}/${cacheMemoryFloor} bytes free.`);
  }
  const cacheStartedAt = new Date().toISOString();
  const scaleLoaded = await importAndWait(scaleFiles, 'Slice 1 / 260', currentCase);
  await page.waitForFunction(
    () => window.__viaraRuntimeDiagnostics?.snapshot()?.events
      ?.some((event) => event.type === 'CORNERSTONE_STACK_NEW_IMAGE' && event.detail?.imageId),
    null,
    { timeout: 30000 },
  );
  const firstScaleImage = (await telemetry.snapshot())?.events?.find((event) =>
    event.at >= cacheStartedAt
    && event.type === 'CORNERSTONE_STACK_NEW_IMAGE'
    && typeof event.detail?.imageId === 'string',
  );
  if (!firstScaleImage) throw new Error('No decoded image ID was observed for the scale-series first frame.');
  const firstScaleImageId = firstScaleImage.detail.imageId;
  const firstScaleImageMatch = firstScaleImageId.match(/^dicomfile:(\d+)(.*)$/);
  if (!firstScaleImageMatch) {
    throw new Error(`Unexpected first scale-series image ID: ${firstScaleImageId}`);
  }
  const scaleImageIdForFrame = (frame) =>
    `dicomfile:${Number(firstScaleImageMatch[1]) + frame - 1}${firstScaleImageMatch[2]}`;
  const scaleFrameInput = page.locator('input[aria-label^="Frame number"]').first();
  const scaleSteps = [];
  if (process.env.LIFECYCLE_CACHE_PREFLIGHT === '1') {
    scaleSteps.push(4, 250, 251, 260);
  } else {
    for (let frame = 4; frame <= 250; frame += 3) scaleSteps.push(frame);
    for (let frame = 251; frame <= 260; frame += 1) scaleSteps.push(frame);
  }
  const cacheSamples = [];
  let maxCacheMB = 0;
  let maxCachedImages = 0;
  for (const frame of scaleSteps) {
    await scaleFrameInput.fill(String(frame));
    await page.waitForFunction(
      (text) => (document.body?.innerText ?? '').includes(text),
      `Slice ${frame} / 260`,
      { timeout: 60000 },
    );
    await page.waitForTimeout(1200);
    const cacheText = await page.locator('.cache-status').innerText();
    const match = /Cache ([\d.]+) MB \/ 512 MB.*?(\d+) images/.exec(cacheText);
    if (!match) throw new Error(`Could not parse cache state during scale-series navigation: ${cacheText}`);
    const cacheMB = Number(match[1]);
    const cachedImages = Number(match[2]);
    cacheSamples.push({ frame, cacheMB, cachedImages });
    maxCacheMB = Math.max(maxCacheMB, cacheMB);
    maxCachedImages = Math.max(maxCachedImages, cachedImages);
  }
  const cacheSnapshot = await telemetry.snapshot();
  const cacheRemovalEvents = (cacheSnapshot?.events ?? []).filter((event) =>
    event.at >= cacheStartedAt
    && ['IMAGE_CACHE_IMAGE_REMOVED', 'CORNERSTONE_IMAGE_CACHE_IMAGE_REMOVED'].includes(event.type),
  );
  const evictedImageIds = [...new Set(cacheRemovalEvents
    .map((event) => event.detail?.imageId ?? event.detail?.image?.imageId)
    .filter((imageId) => typeof imageId === 'string'))];
  const cacheAddedEvents = (cacheSnapshot?.events ?? []).filter((event) =>
    event.at >= cacheStartedAt
    && ['IMAGE_CACHE_IMAGE_ADDED', 'CORNERSTONE_IMAGE_CACHE_IMAGE_ADDED'].includes(event.type),
  );
  const actuallyEvictedImageIds = evictedImageIds.filter((imageId) =>
    cacheAddedEvents.some((event) =>
      event.at < (cacheRemovalEvents.find((removed) =>
        (removed.detail?.imageId ?? removed.detail?.image?.imageId) === imageId,
      )?.at ?? Number.POSITIVE_INFINITY)
      && (event.detail?.imageId ?? event.detail?.image?.imageId) === imageId,
    ),
  );
  if (maxCachedImages < 256 || maxCacheMB > 512.05) {
    throw new Error(`Cache eviction threshold was not demonstrated: ${JSON.stringify({
      cacheRemovalEvents: cacheRemovalEvents.length,
      maxCachedImages,
      maxCacheMB,
      samples: cacheSamples.slice(-5),
    })}`);
  }
  const activeSliceState = await pageState(page, telemetry);
  const activeStackEvent = [...(cacheSnapshot?.events ?? [])].reverse().find((event) =>
    event.at >= cacheStartedAt
    && ['STACK_NEW_IMAGE', 'CORNERSTONE_STACK_NEW_IMAGE'].includes(event.type)
    && event.detail?.imageId === scaleImageIdForFrame(260)
    && event.detail?.image?.pixelCountValid === true,
  );
  const activeRenderEvent = activeStackEvent && (cacheSnapshot?.events ?? []).find((event) =>
    event.at >= activeStackEvent.at
    && ['IMAGE_RENDERED', 'CORNERSTONE_IMAGE_RENDERED'].includes(event.type)
    && event.detail?.viewportId === activeStackEvent.detail?.viewportId
    && event.detail?.correlatedImageId === activeStackEvent.detail?.imageId
    && event.detail?.cachePresentAtRender === true,
  );
  if (
    !activeSliceState.bodyText.includes('Slice 260 / 260')
    || !activeSliceState.frameInputs.includes('260')
    || activeSliceState.canvasCount === 0
    || activeStackEvent?.detail?.imageId !== scaleImageIdForFrame(260)
    || !activeSliceState.readiness.some((item) =>
      item.state === 'READY_VALID' && item.imageIdentityMatch && item.pixelValidated,
    )
    || !activeRenderEvent
  ) {
    throw new Error(`Active viewport did not remain rendered after cache eviction: ${JSON.stringify({
      bodyText: activeSliceState.bodyText.slice(-1000),
      frameInputs: activeSliceState.frameInputs,
      readiness: activeSliceState.readiness,
      activeImageId: activeStackEvent?.detail?.imageId ?? null,
      renderConfirmed: Boolean(activeRenderEvent),
      canvasCount: activeSliceState.canvasCount,
    })}`);
  }
  const cacheScreenshot = path.join(EVIDENCE_DIR, 'cache-eviction-active-reference.png');
  await page.screenshot({ path: cacheScreenshot, fullPage: true });

  const evictedImageId = actuallyEvictedImageIds.find((imageId) => imageId !== firstScaleImageId);
  const evictedFrameMatch = evictedImageId?.match(/^dicomfile:(\d+)(?:[?&]frame=\d+)?$/);
  let reloadedEvictedImage = null;
  if (evictedFrameMatch) {
    const evictedFrame = Number(evictedFrameMatch[1]) - Number(firstScaleImageMatch[1]) + 1;
    if (evictedFrame < 1 || evictedFrame > scaleFiles.length) {
      throw new Error(`Evicted image ID is outside the scale-series range: ${evictedImageId}`);
    }
    const evictionEvent = cacheRemovalEvents.find((event) =>
      (event.detail?.imageId ?? event.detail?.image?.imageId) === evictedImageId,
    );
    const preEvictionImageEvent = [...(cacheSnapshot?.events ?? [])].reverse().find((event) =>
      event.at < evictionEvent.at
      && ['STACK_NEW_IMAGE', 'CORNERSTONE_STACK_NEW_IMAGE'].includes(event.type)
      && event.detail?.imageId === evictedImageId
      && event.detail?.image?.pixelCountValid === true,
    );
    const expectedCenterPixel = Math.abs((evictedFrame - 1) - 130) <= 10 ? 100 : -1024;
    if (
      !preEvictionImageEvent
      || preEvictionImageEvent.detail.image.centerPixel !== expectedCenterPixel
      || !cacheAddedEvents.some((event) =>
        (event.detail?.imageId ?? event.detail?.image?.imageId) === evictedImageId
        && event.at < evictionEvent.at,
      )
    ) {
      throw new Error(`Evicted image was not independently verified before removal: ${JSON.stringify({
        imageId: evictedImageId,
        expectedCenterPixel,
        preEvictionImage: preEvictionImageEvent?.detail?.image ?? null,
      })}`);
    }
    const reloadStartedAt = new Date().toISOString();
    await scaleFrameInput.fill(String(evictedFrame));
    await page.waitForFunction(
      (text) => (document.body?.innerText ?? '').includes(text),
      `Slice ${evictedFrame} / 260`,
      { timeout: 60000 },
    );
    await page.waitForFunction(
      ({ imageId, since }) => window.__viaraRuntimeDiagnostics?.snapshot()?.events
        ?.some((event) =>
          event.at >= since
          && ['IMAGE_LOADED', 'CORNERSTONE_IMAGE_LOADED'].includes(event.type)
          && (event.detail?.image?.imageId === imageId || event.detail?.imageId === imageId),
        ),
      { imageId: evictedImageId, since: reloadStartedAt },
      { timeout: 30000 },
    );
    const reloadReadiness = await waitReady(
      page,
      `Slice ${evictedFrame} / 260`,
      telemetry,
      reloadStartedAt,
    );
    const reloadSnapshot = await telemetry.snapshot();
    const reloadStackEvent = (reloadSnapshot?.events ?? []).find((event) =>
      event.at >= reloadStartedAt
      && ['STACK_NEW_IMAGE', 'CORNERSTONE_STACK_NEW_IMAGE'].includes(event.type)
      && event.detail?.imageId === evictedImageId
      && event.detail?.image?.pixelCountValid === true,
    );
    const reloadRenderEvent = reloadStackEvent && (reloadSnapshot?.events ?? []).find((event) =>
      event.at >= reloadStackEvent.at
      && ['IMAGE_RENDERED', 'CORNERSTONE_IMAGE_RENDERED'].includes(event.type)
      && event.detail?.viewportId === reloadStackEvent.detail?.viewportId
      && event.detail?.correlatedImageId === evictedImageId
      && event.detail?.cachePresentAtRender === true,
    );
    const reloadCacheAdded = (reloadSnapshot?.events ?? []).some((event) =>
      event.at >= reloadStartedAt
      && ['IMAGE_CACHE_IMAGE_ADDED', 'CORNERSTONE_IMAGE_CACHE_IMAGE_ADDED'].includes(event.type)
      && (event.detail?.imageId ?? event.detail?.image?.imageId) === evictedImageId,
    );
    if (
      !reloadStackEvent
      || !reloadRenderEvent
      || !reloadCacheAdded
      || reloadStackEvent.detail.image.centerPixel !== expectedCenterPixel
      || reloadStackEvent.detail.image.decodedPixelCount !== 1024 * 1024
    ) {
      throw new Error(`Evicted image did not reload with expected pixels and render identity: ${JSON.stringify({
        imageId: evictedImageId,
        expectedCenterPixel,
        reloadReadiness,
        reloadImage: reloadStackEvent?.detail?.image ?? null,
        cacheAdded: reloadCacheAdded,
        renderConfirmed: Boolean(reloadRenderEvent),
      })}`);
    }
    reloadedEvictedImage = {
      imageId: evictedImageId,
      frame: evictedFrame,
      reloaded: true,
      independentlyExpectedCenterPixel: expectedCenterPixel,
      preEvictionCenterPixel: preEvictionImageEvent.detail.image.centerPixel,
      reloadedCenterPixel: reloadStackEvent.detail.image.centerPixel,
      decodedPixelCount: reloadStackEvent.detail.image.decodedPixelCount,
      cacheAddedAfterReload: reloadCacheAdded,
      renderConfirmedFromSameImage: true,
      readiness: reloadReadiness,
    };
  }
  if (cacheRemovalEvents.length === 0 || actuallyEvictedImageIds.length === 0 || !reloadedEvictedImage) {
    throw new Error(`Cache eviction/reload was not fully demonstrated: ${JSON.stringify({
      removalEvents: cacheRemovalEvents.length,
      removedIds: evictedImageIds.length,
      verifiedEvictions: actuallyEvictedImageIds.length,
      reloadedEvictedImage,
    })}`);
  }
  const cacheFailures = (cacheSnapshot?.failures ?? []).filter((event) => event.at >= cacheStartedAt);
  if (cacheFailures.length > 0) {
    throw new Error(`Runtime failures occurred during cache pressure: ${JSON.stringify(cacheFailures.slice(0, 5))}`);
  }
  const cacheClosed = await closeAll();
  cases.push({
    name: currentCase,
    status: 'passed',
    fileCount: scaleFiles.length,
    inputBytes: getFileBytes(scaleFiles),
    freeMemoryBeforeBytes: freeMemoryBeforeCacheTest,
    freeMemoryAfterBytes: os.freemem(),
    decodedFirstImageId: firstScaleImageId,
    maxCacheMB,
    maxCachedImages,
    cacheRemovalEventCount: cacheRemovalEvents.length,
    evictedImageIds: actuallyEvictedImageIds.slice(0, 16),
    reloadedEvictedImage,
    activeViewportAfterEviction: {
      visible: activeSliceState.bodyText.includes('Slice 260 / 260'),
      canvasCount: activeSliceState.canvasCount,
      screenshot: cacheScreenshot,
    },
    cacheClosed,
    cacheSamples,
    pendingJobsAtReady: scaleLoaded.state.runtime?.workers?.pendingJobCount ?? null,
  });
  writeProgress();

  currentCase = 'close-during-pending-decoder-job-and-reopen';
  if (process.env.LIFECYCLE_SKIP_CANCELLATION !== '1' && !CACHE_ONLY) {
  const cancellations = [];
  const cancellationScaleFiles = getDicomFiles(SCALE_SERIES);
  if (cancellationScaleFiles.length !== 260) {
    throw new Error(`Unexpected cancellation scale fixture count: ${cancellationScaleFiles.length}/260`);
  }
  for (let index = 1; index <= CANCELLATION_ATTEMPTS; index += 1) {
    currentIteration = index;
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 16 });
    await page.evaluate(() => {
      const diagnostics = window.__viaraRuntimeDiagnostics;
      if (!diagnostics) throw new Error('Runtime diagnostics were not installed before decoder cancellation.');
      diagnostics.armNextDecoderResponseHold();
    });
    await page.locator('input[type=file]').first().setInputFiles(cancellationScaleFiles);
    await page.waitForFunction(
      () => {
        const snapshot = window.__viaraRuntimeDiagnostics?.snapshot();
        const decoderWorkerIds = new Set(
          snapshot?.workers?.records
            ?.filter((worker) => /decodeImageFrameWorker/i.test(worker.url))
            .map((worker) => worker.workerId) ?? [],
        );
        const held = snapshot?.events?.filter((event) => event.type === 'decoder-response-held').at(-1);
        return held
          && decoderWorkerIds.has(held.detail?.workerId)
          && snapshot?.workers?.pending?.some((job) =>
            job.workerId === held.detail.workerId && job.requestId === held.detail.requestId,
          );
      },
      null,
      { timeout: 300000 },
    );
    const duringDecode = await telemetry.snapshot();
    const heldResponse = [...(duringDecode?.events ?? [])].reverse()
      .find((event) => event.type === 'decoder-response-held');
    const decoderWorkerIds = new Set(
      duringDecode?.workers?.records
        ?.filter((worker) => /decodeImageFrameWorker/i.test(worker.url))
        .map((worker) => worker.workerId) ?? [],
    );
    const pendingAtCancellation = (duringDecode?.workers?.pending ?? [])
      .filter((job) => decoderWorkerIds.has(job.workerId));
    if (pendingAtCancellation.length === 0) {
      throw new Error('Decoder cancellation synchronization observed no pending worker jobs.');
    }
    if (!heldResponse || !pendingAtCancellation.some((job) =>
      job.workerId === heldResponse.detail?.workerId && job.requestId === heldResponse.detail?.requestId,
    )) {
      throw new Error('No held decoder response matched an outstanding worker request.');
    }
    const stateAtCancellation = await pageState(page, telemetry);
    const cancelledStudyUIDs = new Set(
      stateAtCancellation.patientData.map((study) => study.studyUID).filter((uid) => typeof uid === 'string'),
    );
    if (cancelledStudyUIDs.size === 0) {
      throw new Error('No current study UID was observable at active decoder cancellation.');
    }
    const cancelledImageIds = new Set(
      pendingAtCancellation.map((job) => job.imageId).filter((imageId) => typeof imageId === 'string'),
    );
    const cancellationWindow = {
      start: new Date().toISOString(),
      end: null,
      imageIds: [...cancelledImageIds],
      workerIds: [...new Set(pendingAtCancellation.map((job) => job.workerId))],
      requestIds: pendingAtCancellation.map((job) => job.requestId),
      heldResponseRequestId: heldResponse.detail.requestId,
    };
    const closed = await closeAll();
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    const reopenedAt = new Date().toISOString();
    const recoveryFiles = getDicomFiles(path.join(ROOT, 'datasets/synthetic-volume-phantom'));
    const reopened = await importAndWait(recoveryFiles, null, `${currentCase}:reopen-${index}`);
    await page.getByRole('tab', { name: /Measure/ }).click();
    await page.waitForTimeout(500);
    const readyBeforeRelease = await pageState(page, telemetry);
    const recoveredStudyUID = readyBeforeRelease.patientData[0]?.studyUID;
    if (
      readyBeforeRelease.studyCards.length !== 1
      || !recoveredStudyUID
      || cancelledStudyUIDs.has(recoveredStudyUID)
      || readyBeforeRelease.visibleMeasurements !== 0
    ) {
      throw new Error(`New study did not remain current after cancellation: ${JSON.stringify({
        studyCards: readyBeforeRelease.studyCards.length,
        visibleMeasurements: readyBeforeRelease.visibleMeasurements,
        cancelledStudyUIDs: [...cancelledStudyUIDs],
        recoveredStudyUID,
      })}`);
    }
    const releasedResponses = await page.evaluate(
      () => window.__viaraRuntimeDiagnostics?.releaseHeldDecoderResponses(),
    );
    if (releasedResponses?.releasedCount !== 1) {
      throw new Error(`Expected one held decoder response to be released, got ${releasedResponses?.releasedCount ?? 0}.`);
    }
    const settledState = await pageState(page, telemetry);
    if (
      settledState.studyCards.length !== 1
      || settledState.patientData[0]?.studyUID !== recoveredStudyUID
      || settledState.visibleMeasurements !== 0
      || settledState.bodyText.includes('Could not load')
    ) {
      throw new Error(`Late decoder response changed the reopened study state: ${JSON.stringify({
        studyCards: settledState.studyCards.length,
        recoveredStudyUID,
        currentStudyUID: settledState.patientData[0]?.studyUID,
        visibleMeasurements: settledState.visibleMeasurements,
        loadingErrorVisible: settledState.bodyText.includes('Could not load'),
      })}`);
    }
    const heldResponseCompleted = settledState.runtime?.events?.some((event) =>
      event.type === 'decoder-job-completed'
      && event.detail?.requestId === heldResponse.detail.requestId,
    );
    if (!heldResponseCompleted || settledState.runtime?.workers?.pendingJobCount !== 0) {
      throw new Error(`Held decoder response did not settle cleanly after release: ${JSON.stringify({
        heldResponseCompleted,
        pendingJobCount: settledState.runtime?.workers?.pendingJobCount,
      })}`);
    }
    const staleRenders = (settledState.runtime?.events ?? []).filter((event) =>
      event.at >= reopenedAt
      && [
        'IMAGE_RENDERED',
        'CORNERSTONE_IMAGE_RENDERED',
        'STACK_NEW_IMAGE',
        'CORNERSTONE_STACK_NEW_IMAGE',
      ].includes(event.type)
      && cancelledImageIds.has(event.detail?.imageId ?? event.detail?.image?.imageId),
    );
    if (staleRenders.length > 0) {
      throw new Error(`Cancelled-study images rendered after reopening: ${JSON.stringify(staleRenders.slice(0, 5))}`);
    }
    cancellationWindow.end = new Date().toISOString();
    state.cancellationWindows.push(cancellationWindow);
    const afterReopen = await telemetry.snapshot();
    const decoderCompletionsAfterReopen = (afterReopen?.events ?? []).filter((event) =>
      event.at >= reopenedAt && event.type === 'decoder-job-completed',
    );
    if (decoderCompletionsAfterReopen.length === 0) {
      throw new Error('The recovery study rendered, but no decoder completion was recorded after reopening.');
    }
    const reusedDecoderWorkerIds = [...new Set(decoderCompletionsAfterReopen
      .map((event) => event.detail?.workerId)
      .filter((workerId) => decoderWorkerIds.has(workerId)))];
    cancellations.push({
      iteration: index,
      pendingAtCancellation,
      heldResponse,
      releasedResponses,
      closed,
      reopenedCardCount: reopened.state.studyCards.length,
      cancelledStudyUIDs: [...cancelledStudyUIDs],
      recoveredStudyUID,
      reopenedViewerReadyAfterSettle: true,
      staleImageRendersAfterReopen: staleRenders.length,
      decoderCompletionsAfterReopen: decoderCompletionsAfterReopen.length,
      reusedDecoderWorkerIds,
      activeWorkersAfterReopen: afterReopen?.workers?.activeCount ?? null,
      pendingJobsAfterReopen: afterReopen?.workers?.pendingJobCount ?? null,
      workerErrors: afterReopen?.workers?.records?.reduce((sum, worker) => sum + worker.errors, 0) ?? null,
    });
    await closeAll();
    cases.push({
      name: currentCase,
      iteration: index,
      status: 'passed',
      detail: cancellations[cancellations.length - 1],
    });
    writeProgress();
  }
  }

  if (!CACHE_ONLY) {
  currentCase = 'recovery-after-malformed-dicom';
  const malformedFiles = getDicomFiles(path.join(ROOT, 'datasets/synthetic-corrupt-phantom'));
  expectedMalformedWindow = { start: new Date().toISOString(), end: null };
  await page.locator('input[type=file]').first().setInputFiles(malformedFiles);
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="import-progress"]'),
    null,
    { timeout: 30000 },
  );
  const malformedState = await pageState(page, telemetry);
  await closeAll();
  const recovered = await importAndWait(simpleFiles, 'Slice 1 / 5', currentCase);
  await closeAll();
  expectedMalformedWindow.end = new Date().toISOString();
  const malformedTelemetry = await telemetry.snapshot();
  cases.push({
    name: currentCase,
    status: 'passed',
    malformedFileCount: malformedFiles.length,
    malformedStudyCards: malformedState.studyCards.length,
    recoveredStudyCards: recovered.state.studyCards.length,
    failureEventsDuringRecovery: malformedTelemetry?.failures?.filter((event) =>
      event.at >= expectedMalformedWindow.start && event.at <= expectedMalformedWindow.end,
    ) ?? [],
  });
  writeProgress();
  }

  }
  if ((!MINIMAL_MODE || TRANSITIONS_ONLY) && !CACHE_ONLY) {
  currentCase = `${LOOP_TARGET}-study-lifecycle-transitions`;
  const lifecycleCycles = Math.ceil(LOOP_TARGET / 2);
  const lifecycleSamples = [];
  for (let index = 1; index <= lifecycleCycles; index += 1) {
    currentIteration = index;
    const loaded = await importAndWait(simpleFiles, 'Slice 1 / 5', currentCase);
    const closed = await closeAll();
    state.completedLifecycleCycles = index;
    if (index === 1 || index % 25 === 0 || index === lifecycleCycles) {
      lifecycleSamples.push({
        cycle: index,
        transitions: state.completedLifecycleTransitions,
        cacheText: closed.cacheText,
        pendingJobs: loaded.state.runtime?.workers?.pendingJobCount ?? null,
        jsHeap: loaded.state.jsHeap,
        domNodes: loaded.state.domNodes,
      });
      cases.push({
        name: currentCase,
        status: 'running',
        cycle: index,
        transitions: state.completedLifecycleTransitions,
        sample: lifecycleSamples[lifecycleSamples.length - 1],
      });
      writeProgress();
    }
  }
  if (state.completedLifecycleTransitions < LOOP_TARGET) {
    throw new Error(`Lifecycle transitions shortfall: ${state.completedLifecycleTransitions}/${LOOP_TARGET}`);
  }
  cases.push({
    name: currentCase,
    status: 'passed',
    cycles: lifecycleCycles,
    transitions: state.completedLifecycleTransitions,
    samples: lifecycleSamples,
  });
  }

  const finalTelemetry = await telemetry.snapshot();
  const expectedNegativeFailureTypes = new Set([
    'IMAGE_LOAD_ERROR',
    'CORNERSTONE_IMAGE_LOAD_FAILED',
    'CORNERSTONE_VOLUME_LOADED_FAILED',
  ]);
  const expectedCancellationFailureTypes = new Set([
    'IMAGE_LOAD_ERROR',
    'CORNERSTONE_IMAGE_LOAD_FAILED',
    'CORNERSTONE_VOLUME_LOADED_FAILED',
  ]);
  const withinMalformedWindow = (at) => expectedMalformedWindow
    && at >= expectedMalformedWindow.start
    && at <= expectedMalformedWindow.end;
  const expectedCancellationFailure = (event) => {
    const imageId = event.detail?.imageId ?? event.detail?.image?.imageId;
    return expectedCancellationFailureTypes.has(event.type)
      && typeof imageId === 'string'
      && state.cancellationWindows.some((window) =>
        event.at >= window.start
        && event.at <= window.end
        && window.imageIds.includes(imageId),
      );
  };
  const unexpectedRuntimeFailures = (finalTelemetry?.failures ?? []).filter((event) =>
    !(withinMalformedWindow(event.at) && expectedNegativeFailureTypes.has(event.type))
    && !expectedCancellationFailure(event),
  );
  const unexpectedConsoleErrors = consoleErrors.filter((event) => !withinMalformedWindow(event.at));
  state.status = 'completed';
  state.qualificationPassed = pageErrors.length === 0
    && unexpectedConsoleErrors.length === 0
    && unexpectedRuntimeFailures.length === 0;
  state.unexpectedRuntimeFailures = unexpectedRuntimeFailures;
  state.unexpectedConsoleErrors = unexpectedConsoleErrors;
  state.completedAt = new Date().toISOString();
  state.elapsedSeconds = +((Date.now() - new Date(startedAt).getTime()) / 1000).toFixed(1);
  state.telemetry = finalTelemetry;
  state.pageErrors = pageErrors;
  state.consoleErrors = consoleErrors;
  writeProgress();
  console.log(`Lifecycle qualification completed: ${state.completedLifecycleTransitions} transitions.`);
  console.log(`Results: ${RESULT_PATH}`);
  if (!state.qualificationPassed) {
    process.exitCode = 1;
  }
} catch (error) {
  let stateAtFailure = null;
  if (page && telemetry) {
    try {
      stateAtFailure = await pageState(page, telemetry);
    } catch (captureError) {
      state.failureStateCaptureError = captureError.message;
    }
  }
  if (page) {
    try {
      await page.screenshot({ path: FAILURE_SCREENSHOT_PATH, fullPage: true });
    } catch (captureError) {
      state.failureScreenshotError = captureError.message;
    }
  }
  state.status = 'failed';
  state.failedAt = new Date().toISOString();
  state.failingCase = currentCase;
  state.failingIteration = currentIteration || null;
  state.exception = {
    name: error.name,
    message: error.message?.slice(0, 4000),
    stack: error.stack?.slice(0, 8000),
    cause: error.cause ? String(error.cause).slice(0, 4000) : null,
  };
  state.stateAtFailure = stateAtFailure;
  state.failureScreenshot = fs.existsSync(FAILURE_SCREENSHOT_PATH) ? FAILURE_SCREENSHOT_PATH : null;
  state.pageErrors = pageErrors;
  state.consoleErrors = consoleErrors;
  state.hostTelemetryEvents = telemetry?.hostEvents ?? [];
  writeProgress();
  console.error(`Lifecycle qualification failed at ${currentCase} iteration ${currentIteration}: ${error.stack ?? error}`);
  console.error(`Partial results: ${RESULT_PATH}`);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch((error) => console.error(`Browser close failed: ${error.message}`));
  if (server) server.close();
  fs.rmSync(TMP, { recursive: true, force: true });
}
