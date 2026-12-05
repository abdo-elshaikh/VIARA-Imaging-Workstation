#!/usr/bin/env node
/**
 * 3-Way WebGL & MPR Resource Comparison Harness (NEW-W3B-01):
 *   A. Chromium + SwiftShader (software ANGLE)
 *   B. Chromium + Physical Hardware GPU (ANGLE D3D11)
 *   C. Native Electron 45.5.0 + Physical Hardware GPU
 *
 * Uses non-retaining WeakSet instrumentation on HTMLCanvasElement.prototype.getContext
 * and OffscreenCanvas.prototype.getContext WITHOUT creating any extra WebGL contexts.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, _electron as electron } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DIST = path.join(ROOT, 'apps/viewer/dist');
const DESKTOP_MAIN = path.join(ROOT, 'apps/desktop/dist/main.js');
const ELECTRON_EXE = path.join(
  ROOT,
  'apps/desktop/node_modules/electron/dist',
  process.platform === 'win32' ? 'electron.exe' : 'electron',
);
const DICOM_DIR = path.resolve(
  ROOT,
  '../VIARA_INDEPENDENT_AUDIT/15-remediation/wave3/datasets/sphere_iso_48',
);
const OUT_JSON = path.resolve(
  process.env.VIARA_GPU_OUT ||
    path.resolve(ROOT, '../VIARA_INDEPENDENT_AUDIT/15-remediation/wave4/logs/gpu-comparison-c5d2f6d.json'),
);
const LOOPS = Number(process.env.VIARA_DIAG_LOOPS || 20);

function sha256File(fp) {
  return crypto.createHash('sha256').update(fs.readFileSync(fp)).digest('hex');
}

function startDistServer() {
  const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.wasm': 'application/wasm',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
  };
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const reqPath = decodeURIComponent((req.url || '/').split('?')[0]);
      const cleanRel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
      const fp = path.resolve(DIST, cleanRel);
      if (!fp.startsWith(DIST) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
        res.writeHead(404).end('Not found');
        return;
      }
      const ext = path.extname(fp).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(fp).pipe(res);
    });
    srv.listen(0, '127.0.0.1', () => {
      resolve({ url: `http://127.0.0.1:${srv.address().port}`, close: () => srv.close() });
    });
  });
}

const INIT_INSTRUMENTATION = () => {
  const seenContexts = new WeakSet();
  const seenCanvases = new WeakSet();
  const stats = {
    webglCalls: 0,
    uniqueWebglContexts: 0,
    repeatedAcquisitions: 0,
    offscreenWebglCalls: 0,
    webglcontextlost: 0,
    webglcontextrestored: 0,
    gpuVendor: null,
    gpuRenderer: null,
  };
  window.__viaraGpuStats = stats;

  const hookProto = (proto, isOffscreen) => {
    if (!proto || !proto.getContext) return;
    const orig = proto.getContext;
    proto.getContext = function (type, ...rest) {
      const ctx = orig.apply(this, [type, ...rest]);
      if (ctx && typeof type === 'string' && type.toLowerCase().startsWith('webgl')) {
        stats.webglCalls += 1;
        if (isOffscreen) stats.offscreenWebglCalls += 1;
        if (!seenContexts.has(ctx)) {
          seenContexts.add(ctx);
          stats.uniqueWebglContexts += 1;
          if (!stats.gpuRenderer) {
            try {
              const dbg = ctx.getExtension('WEBGL_debug_renderer_info');
              stats.gpuVendor = dbg
                ? ctx.getParameter(dbg.UNMASKED_VENDOR_WEBGL)
                : ctx.getParameter(ctx.VENDOR);
              stats.gpuRenderer = dbg
                ? ctx.getParameter(dbg.UNMASKED_RENDERER_WEBGL)
                : ctx.getParameter(ctx.RENDERER);
            } catch {
              /* ignore */
            }
          }
        } else {
          stats.repeatedAcquisitions += 1;
        }
        if (!isOffscreen && this && !seenCanvases.has(this)) {
          seenCanvases.add(this);
          this.addEventListener('webglcontextlost', () => { stats.webglcontextlost += 1; });
          this.addEventListener('webglcontextrestored', () => { stats.webglcontextrestored += 1; });
        }
      }
      return ctx;
    };
  };

  hookProto(HTMLCanvasElement.prototype, false);
  if (typeof OffscreenCanvas !== 'undefined') {
    hookProto(OffscreenCanvas.prototype, true);
  }
};

function summarizeLatencies(arr) {
  const sorted = [...arr].sort((a, b) => a - b);
  const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
  const half = Math.floor(arr.length / 2);
  const mean = (a) => +(a.reduce((s, x) => s + x, 0) / a.length).toFixed(1);
  return {
    earlyMeanMs: mean(arr.slice(0, half)),
    lateMeanMs: mean(arr.slice(half)),
    p50Ms: pct(50),
    p95Ms: pct(95),
    p99Ms: pct(99),
    minMs: sorted[0],
    maxMs: sorted[sorted.length - 1],
    rawSamplesMs: arr,
  };
}

async function runWorkloadOnPage(page, label, dicomFiles) {
  const warnings = {};
  let totalWarnings = 0;
  let contextLimitWarnings = 0;
  let crosshairsWarnings = 0;
  let pageErrors = 0;

  page.on('console', (msg) => {
    if (msg.type() === 'warning') {
      totalWarnings += 1;
      const txt = msg.text();
      if (txt.includes('Too many active WebGL contexts')) contextLimitWarnings += 1;
      if (txt.includes('crosshairs')) crosshairsWarnings += 1;
      const key = txt.slice(0, 110);
      warnings[key] = (warnings[key] || 0) + 1;
    }
  });
  page.on('pageerror', () => { pageErrors += 1; });

  await page.locator('input[type="file"]').first().setInputFiles(dicomFiles);
  await page.locator('[data-mpr-phase], .viewport-grid').first().waitFor({ timeout: 30000 });
  if ((await page.locator('[data-mpr-phase]').count()) > 0) {
    await page.locator('[data-mpr-phase] button').filter({ hasText: /Back|Stack|Exit/i }).first().click();
    await page.locator('[data-mpr-phase]').waitFor({ state: 'detached', timeout: 15000 });
  }

  const latencies = [];
  for (let i = 0; i < LOOPS; i++) {
    const t0 = performance.now();
    await page.getByRole('button', { name: 'MPR', exact: true }).click();
    await page.locator('[data-mpr-phase="ready"]').first().waitFor({ timeout: 20000 });
    const t1 = performance.now();
    latencies.push(+(t1 - t0).toFixed(1));
    await page.locator('[data-mpr-phase] button').filter({ hasText: /Back|Stack|Exit/i }).first().click();
    await page.locator('[data-mpr-phase]').waitFor({ state: 'detached', timeout: 15000 });
  }

  // Final MPR open to verify actual rendered pixel non-blankness
  await page.getByRole('button', { name: 'MPR', exact: true }).click();
  await page.locator('[data-mpr-phase="ready"]').first().waitFor({ timeout: 20000 });
  const shotBuf = await page.locator('.viewport-element[data-viewport-id="viara-mpr-axial"]').screenshot();
  const finalMprRenderedBytes = shotBuf.length;

  const stats = await page.evaluate(() => ({
    ...(window.__viaraGpuStats || {}),
    remainingCanvases: document.querySelectorAll('canvas').length,
  }));

  return {
    backendLabel: label,
    loops: LOOPS,
    ...summarizeLatencies(latencies),
    totalWarnings,
    contextLimitWarnings,
    crosshairsWarnings,
    pageErrors,
    finalMprRenderedBytes,
    gpuStats: stats,
    topWarnings: Object.entries(warnings).sort((a, b) => b[1] - a[1]).slice(0, 6),
  };
}

const dicomFiles = fs.readdirSync(DICOM_DIR).filter((f) => f.endsWith('.dcm')).map((f) => path.join(DICOM_DIR, f));
const server = await startDistServer();
const results = {};

try {
  // A. Chromium + SwiftShader
  {
    const browser = await chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    });
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    await page.addInitScript(INIT_INSTRUMENTATION);
    await page.goto(`${server.url}/?debug=1`, { waitUntil: 'networkidle' });
    results.chromium_swiftshader = await runWorkloadOnPage(page, 'Chromium SwiftShader (software ANGLE)', dicomFiles);
    await browser.close();
  }

  // B. Chromium + Physical Hardware GPU (ANGLE D3D11)
  {
    const browser = await chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--use-gl=angle', '--use-angle=d3d11', '--enable-webgl', '--ignore-gpu-blocklist'],
    });
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    await page.addInitScript(INIT_INSTRUMENTATION);
    await page.goto(`${server.url}/?debug=1`, { waitUntil: 'networkidle' });
    results.chromium_hardware_gpu = await runWorkloadOnPage(page, 'Chromium Hardware GPU (ANGLE D3D11)', dicomFiles);
    await browser.close();
  }

  // C. Native Electron 45.5.0 + Physical Hardware GPU
  if (fs.existsSync(ELECTRON_EXE) && fs.existsSync(DESKTOP_MAIN)) {
    try {
      const app = await electron.launch({
        executablePath: ELECTRON_EXE,
        args: [DESKTOP_MAIN],
        env: {
          ...process.env,
          VIARA_VIEWER_DIR: DIST,
        },
      });
      const page = await app.firstWindow();
      await page.addInitScript(INIT_INSTRUMENTATION);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
      results.native_electron_gpu = await runWorkloadOnPage(page, 'Native Electron 45.5.0 (Physical Hardware GPU)', dicomFiles);
      await app.close();
    } catch (err) {
      results.native_electron_gpu = {
        backendLabel: 'Native Electron 45.5.0',
        status: 'BLOCKED_OR_ERROR',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  } else {
    results.native_electron_gpu = {
      backendLabel: 'Native Electron 45.5.0',
      status: 'BLOCKED',
      error: `Missing executable (${ELECTRON_EXE}) or main.js (${DESKTOP_MAIN})`,
    };
  }
} finally {
  server.close();
}

const indexJs = fs.readdirSync(path.join(DIST, 'assets')).find((f) => /^index-.*\.js$/.test(f)) || 'unknown';
const payload = {
  executedAtUtc: new Date().toISOString(),
  viewerBundle: indexJs,
  viewerBundleSha256: indexJs !== 'unknown' ? sha256File(path.join(DIST, 'assets', indexJs)) : null,
  harnessSha256: sha256File(fileURLToPath(import.meta.url)),
  loops: LOOPS,
  results,
};

fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });
fs.writeFileSync(OUT_JSON, JSON.stringify(payload, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(payload, null, 2));
