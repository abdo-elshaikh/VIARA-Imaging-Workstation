import { chromium } from 'playwright-core';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const DIST_DIR = path.resolve('apps/viewer/dist');
const LOOPS = Number(process.env.VIARA_DIAG_LOOPS || 25);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  let fp = path.join(DIST_DIR, urlPath === '/' ? 'index.html' : urlPath);
  if (!fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
    fp = path.join(DIST_DIR, 'index.html');
  }
  const ext = path.extname(fp);
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp',
  });
  fs.createReadStream(fp).pipe(res);
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const url = `http://127.0.0.1:${port}/`;

const browser = await chromium.launch({
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
});
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await context.newPage();

const warnings = {};
let totalWarnings = 0;
let pageErrors = 0;
page.on('console', (msg) => {
  if (msg.type() === 'warning') {
    totalWarnings++;
    const txt = msg.text().slice(0, 120);
    warnings[txt] = (warnings[txt] || 0) + 1;
  }
});
page.on('pageerror', () => { pageErrors++; });

await page.addInitScript(() => {
  window.__viaraWebglLost = 0;
  window.__viaraWebglRestored = 0;
  window.addEventListener('webglcontextlost', () => { window.__viaraWebglLost++; }, true);
  window.addEventListener('webglcontextrestored', () => { window.__viaraWebglRestored++; }, true);
});
await page.goto(url, { waitUntil: 'networkidle' });
const dicomDir = path.resolve('../VIARA_INDEPENDENT_AUDIT/15-remediation/wave3/datasets/sphere_iso_48');
const dicomFiles = fs.readdirSync(dicomDir).filter((f) => f.endsWith('.dcm')).map((f) => path.join(dicomDir, f));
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
  await page.locator('[data-mpr-phase="ready"]').first().waitFor({ timeout: 15000 });
  const t1 = performance.now();
  latencies.push(Math.round((t1 - t0) * 10) / 10);
  await page.locator('[data-mpr-phase] button').filter({ hasText: /Back|Stack|Exit/i }).first().click();
  await page.locator('[data-mpr-phase]').waitFor({ state: 'detached', timeout: 15000 });
}

const early = latencies.slice(0, Math.floor(LOOPS / 2));
const late = latencies.slice(Math.floor(LOOPS / 2));
const mean = (arr) => Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 10) / 10;

const webglStats = await page.evaluate(() => ({
  webglcontextlost: window.__viaraWebglLost || 0,
  webglcontextrestored: window.__viaraWebglRestored || 0,
  remainingCanvases: document.querySelectorAll('canvas').length,
}));
console.log(JSON.stringify({
  loops: LOOPS,
  earlyMeanMs: mean(early),
  lateMeanMs: mean(late),
  minMs: Math.min(...latencies),
  maxMs: Math.max(...latencies),
  totalWarnings,
  pageErrors,
  webglStats,
  topWarnings: Object.entries(warnings).sort((a, b) => b[1] - a[1]).slice(0, 10),
}, null, 2));

await browser.close();
server.close();
