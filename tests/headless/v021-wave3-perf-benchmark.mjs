#!/usr/bin/env node
/**
 * Phase 9 Performance & Responsiveness Benchmark.
 *
 * Measures actual P50, P95, P99, max, and average latencies across all 10 required
 * Wave 3 workloads on the built viewer candidate, plus early-vs-late comparison
 * within a continuous session:
 *  1. First image latency
 *  2. 200-slice study import
 *  3. Frame navigation
 *  4. MPR initialization
 *  5. Stack-to-MPR transitions
 *  6. MPR-to-Stack transitions
 *  7. Oblique and CPR initialization
 *  8. Viewport resizing
 *  9. Segmentation interaction
 * 10. Recovery after cancellation
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { compareLatencyWindow, summarizeLatencies } from './v021-soak-acceptance.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DIST = path.join(ROOT, 'apps/viewer/dist');
const WAVE3 = path.resolve(ROOT, '../VIARA_INDEPENDENT_AUDIT/15-remediation/wave3');
const EVIDENCE = path.join(WAVE3, 'evidence');

const PHANTOM = [1, 2, 3, 4, 5].map((n) =>
  path.join(ROOT, 'datasets/synthetic-ct-phantom', `IM-000${n}.dcm`),
);
const VOLUME = Array.from({ length: 24 }, (_, i) =>
  path.join(ROOT, 'datasets/synthetic-volume-phantom', `VOL-${String(i + 1).padStart(4, '0')}.dcm`),
);
const LARGE_200 = Array.from({ length: 200 }, (_, i) =>
  path.join(ROOT, 'datasets/synthetic-large-series', `LARGE-${String(i + 1).padStart(4, '0')}.dcm`),
);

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

fs.mkdirSync(EVIDENCE, { recursive: true });
const server = await startDistServer();
const browser = await chromium.launch({
  executablePath: findChromium(),
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});

const samples = {
  firstImageLatencyMs: [],
  import200SlicesMs: [],
  frameNavigationMs: [],
  mprInitMs: [],
  stackToMprMs: [],
  mprToStackMs: [],
  obliqueCprInitMs: [],
  viewportResizeMs: [],
  segmentationThresholdMs: [],
  recoveryAfterCancelMs: [],
};

const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const page = await ctx.newPage();

try {
  await page.goto(`${server.url}/?debug=1`, { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });

  // 1. First image latency (small phantom)
  {
    const t0 = performance.now();
    await page.locator('input[type="file"]').first().setInputFiles(PHANTOM);
    await page.locator('.viewport-element[data-readiness-state="READY_VALID"]').first().waitFor({ timeout: 30000 });
    samples.firstImageLatencyMs.push(+(performance.now() - t0).toFixed(1));
  }

  // 2 & 10. Cancelled 200-slice import + recovery, then full 200-slice import
  {
    await page.getByRole('button', { name: 'Close study', exact: true }).first().click().catch(() => {});
    await sleep(300);
    const tCancel0 = performance.now();
    await page.locator('input[type="file"]').first().setInputFiles(LARGE_200);
    const cancelBtn = page.getByRole('button', { name: /Cancel/i }).first();
    if (await cancelBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
      await cancelBtn.click();
    }
    await sleep(400);
    // Recover by importing phantom cleanly
    await page.locator('input[type="file"]').first().setInputFiles(PHANTOM);
    await page.locator('.viewport-element[data-readiness-state="READY_VALID"]').first().waitFor({ timeout: 30000 });
    samples.recoveryAfterCancelMs.push(+(performance.now() - tCancel0).toFixed(1));

    await page.getByRole('button', { name: 'Close study', exact: true }).first().click().catch(() => {});
    await sleep(300);
    const t200 = performance.now();
    await page.locator('input[type="file"]').first().setInputFiles(LARGE_200);
    await page.getByText('Slice 1 / 200').first().waitFor({ timeout: 120000 });
    samples.import200SlicesMs.push(+(performance.now() - t200).toFixed(1));

    await page.getByRole('button', { name: 'Close study', exact: true }).first().click().catch(() => {});
    await sleep(300);
  }

  // Load 24-slice volume phantom for interactive loops
  await page.locator('input[type="file"]').first().setInputFiles(VOLUME);
  await page.locator('[data-mpr-phase], .viewport-grid').first().waitFor({ timeout: 60000 });
  if ((await page.locator('[data-mpr-phase]').count()) > 0) {
    const tMprInit = performance.now();
    await page.locator('[data-mpr-phase="ready"]').first().waitFor({ timeout: 30000 });
    samples.mprInitMs.push(+(performance.now() - tMprInit).toFixed(1));
    await page.getByRole('button', { name: 'Back to stack view', exact: true }).click();
    await page.getByText('Slice 1 / 24').first().waitFor({ timeout: 20000 });
  }

  // 3. Frame navigation (16 transitions)
  const frameInput = page.locator('input[aria-label^="Frame number"]').first();
  for (let i = 2; i <= 17; i++) {
    const t0 = performance.now();
    await frameInput.fill(String(i));
    await page.getByText(`Slice ${i} / 24`).first().waitFor({ timeout: 15000 });
    samples.frameNavigationMs.push(+(performance.now() - t0).toFixed(1));
  }

  // 4, 5, 6, 7. Stack<->MPR transitions + Oblique/CPR init (8 cycles for early-vs-late trend)
  for (let cycle = 0; cycle < 8; cycle++) {
    const tStackToMpr = performance.now();
    await page.getByRole('button', { name: 'MPR', exact: true }).click();
    await page.locator('[data-mpr-phase="ready"]').first().waitFor({ timeout: 30000 });
    const dtMpr = +(performance.now() - tStackToMpr).toFixed(1);
    samples.stackToMprMs.push(dtMpr);
    samples.mprInitMs.push(dtMpr);

    if (cycle < 4) {
      const tObl = performance.now();
      await page.locator('.mpr-header button', { hasText: /Oblique/i }).first().click();
      await page.locator('[data-testid="oblique-cpr-pane"] canvas').waitFor({ state: 'visible', timeout: 15000 });
      samples.obliqueCprInitMs.push(+(performance.now() - tObl).toFixed(1));
      await page.locator('.mpr-header button', { hasText: /Hide Oblique/i }).first().click();
    }

    const tMprToStack = performance.now();
    await page.getByRole('button', { name: 'Back to stack view', exact: true }).click();
    await page.locator('.viewport-element[data-readiness-state="READY_VALID"]').first().waitFor({ timeout: 20000 });
    samples.mprToStackMs.push(+(performance.now() - tMprToStack).toFixed(1));
  }

  // 8. Viewport resizing (4 cycles)
  for (const sz of [
    { width: 1280, height: 720 },
    { width: 1920, height: 1080 },
    { width: 1366, height: 768 },
    { width: 1400, height: 900 },
  ]) {
    const t0 = performance.now();
    await page.setViewportSize(sz);
    await page.waitForFunction(
      ([w, h]) => window.innerWidth === w && window.innerHeight === h,
      [sz.width, sz.height],
    );
    await sleep(180);
    samples.viewportResizeMs.push(+(performance.now() - t0).toFixed(1));
  }

  // 9. Segmentation interaction
  await page.locator('[role="tab"]').nth(2).click();
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    await page.getByRole('button', { name: /Threshold segment/i }).click();
    await page.locator('.seg-item').nth(i).waitFor({ timeout: 20000 });
    samples.segmentationThresholdMs.push(+(performance.now() - t0).toFixed(1));
  }
} finally {
  await browser.close().catch(() => {});
  server.close();
}

const summary = {};
for (const [k, vals] of Object.entries(samples)) {
  summary[k] = {
    stats: summarizeLatencies(vals),
    earlyVsLate: compareLatencyWindow(vals, 0.25),
    samples: vals,
  };
}

fs.writeFileSync(
  path.join(EVIDENCE, 'v021-wave3-perf-benchmark.json'),
  JSON.stringify({ environment: 'Chromium Headless + SwiftShader WebGL', summary }, null, 2),
);
console.log('Performance summary written cleanly.');
for (const [k, v] of Object.entries(summary)) {
  console.log(`${k}: ${JSON.stringify(v.stats)}`);
}
