#!/usr/bin/env node
/**
 * F-005 Real Headless Chromium Color Fidelity Verification.
 *
 * Imports independently generated non-square (32x24) color DICOMs (RGB interleaved,
 * RGB planar, YBR_FULL, PALETTE COLOR), verifies RGB Pixel Probe HUD readouts
 * (never HU), verifies scalar Rect ROI refusal on multi-channel color images,
 * exports PNGs through the real UI button (identity, Flip H, and Rotate +90°),
 * and validates every pixel against `oracles/generate_and_verify_color.py`.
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
const EVIDENCE_DIR = path.resolve(ROOT, '../VIARA_INDEPENDENT_AUDIT/15-remediation/wave2/evidence/color');
const ORACLE = path.resolve(ROOT, '../VIARA_INDEPENDENT_AUDIT/15-remediation/wave2/oracles/generate_and_verify_color.py');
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

fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
execFileSync(PY_EXE, [ORACLE, 'generate', EVIDENCE_DIR], { encoding: 'utf8' });

const server = await startDistServer();
const browser = await chromium.launch({
  executablePath: findChromium(),
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
const page = await ctx.newPage();
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));

async function importFreshColor(fileName) {
  await page.goto(`${server.url}/?debug=1`, { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  const filePath = path.join(EVIDENCE_DIR, fileName);
  await page.locator('input[type="file"]').first().setInputFiles([filePath]);
  await page.getByText('Slice 1 / 1').first().waitFor({ timeout: 25000 });
  await page.locator('.viewport-wrap > .viewport-element canvas').first().waitFor({ state: 'visible' });
  await sleep(900);
}

try {
  const cases = [
    { file: 'color_rgb_interleaved.dcm', name: 'rgb_interleaved', tol: 0 },
    { file: 'color_rgb_planar.dcm', name: 'rgb_planar', tol: 0 },
    // YBR_FULL BT.601 8-bit integer roundtrip has <= 3 LSB quantization delta
    { file: 'color_ybr_full.dcm', name: 'ybr_full', tol: 3 },
    { file: 'color_palette.dcm', name: 'palette_color', tol: 0 },
  ];

  for (const tc of cases) {
    await importFreshColor(tc.file);

    // 1. Pixel Probe on Red quadrant top-left interior
    await page.getByRole('button', { name: 'Probe', exact: true }).click();
    const elBox = await page.locator('.viewport-wrap > .viewport-element').first().boundingBox();
    // Image is 32x24 fitted into elBox; hover at col=5/32, row=6/24 (Red region)
    const scale = Math.min(elBox.width / 32, elBox.height / 24);
    const ox = elBox.x + (elBox.width - 32 * scale) / 2;
    const oy = elBox.y + (elBox.height - 24 * scale) / 2;
    await page.mouse.move(ox + 5.5 * scale, oy + 6.5 * scale);
    await sleep(250);
    const probeText = await page.locator('[data-testid="pixel-probe-readout"]').innerText().catch(() => '');
    const probeOk = probeText.includes('RGB(') && !probeText.includes('HU');
    check(`F-005 ${tc.name} Pixel Probe reports RGB(...) and never HU`, probeOk, probeText || 'missing');

    // 2. Scalar ROI refusal on color image
    await page.getByRole('button', { name: 'Rect ROI', exact: true }).click();
    await page.mouse.move(ox + 4 * scale, oy + 4 * scale);
    await page.mouse.down();
    await page.mouse.move(ox + 18 * scale, oy + 14 * scale, { steps: 6 });
    await page.mouse.up();
    await sleep(300);
    const noticeText = (await page.locator('.uncalibrated').allInnerTexts().catch(() => [])).join(' | ');
    check(
      `F-005 ${tc.name} scalar Rect ROI refused cleanly`,
      noticeText.includes('Scalar ROI intensity statistics are not supported'),
      noticeText.slice(0, 180) || 'no .uncalibrated notice',
    );

    // 3. Export PNG & verify pixel-for-pixel via independent Python oracle
    const exportBtn = page.getByRole('button', { name: /Export PNG/i }).first();
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), exportBtn.click()]);
    const pngOut = path.join(EVIDENCE_DIR, `exported_${tc.name}.png`);
    await dl.saveAs(pngOut);
    const oracleRes = JSON.parse(
      execFileSync(PY_EXE, [ORACLE, 'verify-png', pngOut, '--transform', 'identity', '--tol', String(tc.tol)], { encoding: 'utf8' }),
    );
    check(
      `F-005 ${tc.name} exported PNG matches Python RGB oracle (maxAbsDiff=${oracleRes.maxAbsDiff} <= ${tc.tol})`,
      oracleRes.ok,
      JSON.stringify(oracleRes.sampledPoints),
    );
  }

  // 4. Orientation transform preservation on RGB Interleaved: Flip H and Rotate +90°
  await importFreshColor('color_rgb_interleaved.dcm');
  await page.getByRole('button', { name: 'Transform tools', exact: true }).click();
  await page.getByRole('button', { name: 'Flip H', exact: true }).click();
  await sleep(600);
  {
    const [dlFlip] = await Promise.all([
      page.waitForEvent('download', { timeout: 15000 }),
      page.getByRole('button', { name: /Export PNG/i }).first().click(),
    ]);
    const pngFlip = path.join(EVIDENCE_DIR, 'exported_rgb_interleaved_fliph.png');
    await dlFlip.saveAs(pngFlip);
    const resFlip = JSON.parse(
      execFileSync(PY_EXE, [ORACLE, 'verify-png', pngFlip, '--transform', 'flip_h', '--tol', '0'], { encoding: 'utf8' }),
    );
    check(`F-005 rgb_interleaved Flip H export matches oracle exact (maxAbsDiff=${resFlip.maxAbsDiff})`, resFlip.ok, JSON.stringify(resFlip.sampledPoints));
  }

  // Un-flip H and apply Rotate +90°
  if ((await page.getByRole('button', { name: 'Transform tools', exact: true }).getAttribute('aria-expanded')) !== 'true') {
    await page.getByRole('button', { name: 'Transform tools', exact: true }).click();
  }
  await page.getByRole('button', { name: 'Flip H', exact: true }).click();
  await page.getByRole('button', { name: '⟳ 90°', exact: true }).click();
  await sleep(600);
  {
    const [dlRot] = await Promise.all([
      page.waitForEvent('download', { timeout: 15000 }),
      page.getByRole('button', { name: /Export PNG/i }).first().click(),
    ]);
    const pngRot = path.join(EVIDENCE_DIR, 'exported_rgb_interleaved_rot90.png');
    await dlRot.saveAs(pngRot);
    const resRot = JSON.parse(
      execFileSync(PY_EXE, [ORACLE, 'verify-png', pngRot, '--transform', 'rot_90', '--tol', '0'], { encoding: 'utf8' }),
    );
    check(`F-005 rgb_interleaved Rotate +90 export matches oracle exact (maxAbsDiff=${resRot.maxAbsDiff})`, resRot.ok, JSON.stringify(resRot.sampledPoints));
  }

  check('F-005 zero uncaught page errors', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
} finally {
  await browser.close().catch(() => {});
  server.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n==== ${results.length - failed.length}/${results.length} color verification checks passed ====`);
if (failed.length) {
  console.error('FAILED:', failed.map((f) => f.name).join(', '));
  process.exit(1);
}
