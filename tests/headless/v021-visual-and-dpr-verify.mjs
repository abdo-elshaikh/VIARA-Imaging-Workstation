#!/usr/bin/env node
/**
 * v0.2.1 UI/UX, 4K 2x2 Backing-Store Parity, DPR Coordinate Integrity,
 * Mobile Control Visibility, and Localization Visual Acceptance Script.
 *
 * Saves actual runtime screenshots across every required viewport in:
 *   artifacts/validation/v021-screenshots/
 * Writes machine-readable metrics JSON to:
 *   artifacts/validation/v021-visual-metrics.json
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
const SHOTS = path.join(ROOT, 'artifacts/validation/v021-screenshots');
fs.mkdirSync(SHOTS, { recursive: true });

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

function startDistServer() {
  const server = http.createServer((req, res) => {
    const cleanPath = (req.url ?? '/').split('?')[0];
    const rel = cleanPath === '/' ? 'index.html' : cleanPath.replace(/^\/+/, '');
    const filePath = path.join(DIST, rel);
    if (!filePath.startsWith(DIST) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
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

const results = [];
const metrics = {};
function check(name, ok, details) {
  results.push({ name, ok: !!ok, details });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  :: ${typeof details === 'string' ? details : JSON.stringify(details)}`);
}

const PHANTOM = [1, 2, 3, 4, 5].map((n) =>
  path.join(ROOT, 'datasets/synthetic-ct-phantom', `IM-000${n}.dcm`),
);

const { server, url } = await startDistServer();
let browser;
const pageErrors = [];

try {
  browser = await chromium.launch({
    executablePath: findChromium(),
    args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });

  const viewports = [
    { name: '1280x720', width: 1280, height: 720, dpr: 1, layout2x2: false },
    { name: '1366x768', width: 1366, height: 768, dpr: 1, layout2x2: false },
    { name: '1440x900', width: 1440, height: 900, dpr: 1, layout2x2: false },
    { name: '1920x1080', width: 1920, height: 1080, dpr: 1, layout2x2: false },
    { name: '2560x1440', width: 2560, height: 1440, dpr: 1, layout2x2: false },
    { name: '3840x2160-2x2', width: 3840, height: 2160, dpr: 1, layout2x2: true },
    { name: '390x844-mobile-portrait', width: 390, height: 844, dpr: 2, layout2x2: false },
    { name: '844x390-mobile-landscape', width: 844, height: 390, dpr: 2, layout2x2: false },
  ];

  for (const vp of viewports) {
    // One slow viewport must not kill the run (review finding #6): a
    // timeout here used to throw uncaught and skip the remaining
    // viewports. Record this viewport's failure and continue; the run
    // still exits non-zero via the failed-check summary below.
    let ctx = null;
    try {
    ctx = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      deviceScaleFactor: vp.dpr,
    });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => pageErrors.push(`${vp.name}: ${e}`));

    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.getByText('Viewer ready').first().waitFor({ timeout: 30000 });
    await page.locator('input[type=file]').first().setInputFiles(PHANTOM);
    await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
    await page.locator('input[aria-label^="Frame number"]').first().fill('3');
    await page.getByText('Slice 3 / 5').first().waitFor({ timeout: 15000 });

    if (vp.layout2x2) {
      await page.getByRole('button', { name: /Choose viewport layout/i }).click();
      await page.getByRole('button', { name: /2.?2/ }).first().click();
      await sleep(1100);
    } else {
      await sleep(600);
    }

    const m = await page.evaluate(() => {
      const topbar = document.querySelector('.topbar')?.getBoundingClientRect();
      const toolbar = document.querySelector('.toolbar')?.getBoundingClientRect();
      const canvases = [...document.querySelectorAll('.viewport-column')].map((col, idx) => {
        const el = col.querySelector('.viewport-element');
        const c = col.querySelector('.viewport-element canvas');
        const r = el?.getBoundingClientRect();
        const cr = c?.getBoundingClientRect();
        return {
          idx,
          cssW: r ? Math.round(r.width * 10) / 10 : 0,
          cssH: r ? Math.round(r.height * 10) / 10 : 0,
          backingW: c?.width ?? 0,
          backingH: c?.height ?? 0,
          canvasCssW: cr ? Math.round(cr.width * 10) / 10 : 0,
          canvasCssH: cr ? Math.round(cr.height * 10) / 10 : 0,
        };
      });
      const btns = [...document.querySelectorAll('.toolbar button')].map((b) => {
        const r = b.getBoundingClientRect();
        return { visible: r.width > 0 && r.height > 0 };
      });
      return {
        dpr: window.devicePixelRatio,
        headerH: topbar ? Math.round(topbar.height * 10) / 10 : 0,
        toolbarH: toolbar ? Math.round(toolbar.height * 10) / 10 : 0,
        toolbarW: toolbar ? Math.round(toolbar.width * 10) / 10 : 0,
        visibleToolbarButtons: btns.filter((b) => b.visible).length,
        canvases,
      };
    });

    metrics[vp.name] = m;
    await page.screenshot({ path: path.join(SHOTS, `${vp.name}.png`), fullPage: false });

    const allValidCanvas = m.canvases.every(
      (c) =>
        c.cssW >= 180 &&
        c.cssH >= 150 &&
        Math.abs(c.backingW - Math.round(c.cssW * m.dpr)) <= 2 &&
        Math.abs(c.backingH - Math.round(c.cssH * m.dpr)) <= 2,
    );

    if (vp.layout2x2) {
      const heights = new Set(m.canvases.map((c) => c.backingH));
      const widths = new Set(m.canvases.map((c) => c.backingW));
      check(
        '4K 3840x2160 2x2 all 4 canvases have identical backing-store size',
        m.canvases.length === 4 && heights.size === 1 && widths.size === 1 && allValidCanvas,
        m.canvases,
      );
    } else if (vp.width >= 1280) {
      check(
        `Desktop ${vp.name} header<=40px, backing-store DPR exact, viewport visible`,
        m.headerH <= 40 && allValidCanvas,
        { headerH: m.headerH, toolbarH: m.toolbarH, canvas: m.canvases[0] },
      );
    } else {
      check(
        `Mobile ${vp.name} viewport uncrushed & toolbar controls visible`,
        m.canvases[0].cssW >= 200 && m.canvases[0].cssH >= 150 && m.visibleToolbarButtons >= 8 && allValidCanvas,
        { vp: m.canvases[0], toolbarW: m.toolbarW, buttons: m.visibleToolbarButtons },
      );
    }
    } catch (error) {
      check(
        `Viewport ${vp.name} ran to completion (no timeout/error)`,
        false,
        String(error?.message ?? error),
      );
    } finally {
      await ctx?.close().catch(() => {});
    }
  }

  // ---- DPR=1.5 Clinical Coordinate Integrity (calibrated 50.0 mm A-B markers) --
  for (const dpr of [1.25, 1.5, 2]) {
    // Same per-viewport isolation as the viewport loop above: a
    // timeout on one DPR must not kill the remaining checks.
    let ctx = null;
    try {
    ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: dpr });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => pageErrors.push(`DPR-${dpr}: ${e}`));
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.getByText('Viewer ready').first().waitFor({ timeout: 30000 });
    await page.locator('input[type=file]').first().setInputFiles(PHANTOM);
    await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
    await page.locator('input[aria-label^="Frame number"]').first().fill('3');
    await page.getByText('Slice 3 / 5').first().waitFor({ timeout: 15000 });
    await sleep(600);

    // Measure distance between known marker A (col=128, row=78) and marker B (col=128, row=178) on 256x256 (50.0 mm)
    const vpEl = page.locator('.viewport-element').first();
    const box = await vpEl.boundingBox();
    const side = Math.min(box.width, box.height);
    const ox = box.x + (box.width - side) / 2;
    const oy = box.y + (box.height - side) / 2;
    // PixelSpacing = 0.5 mm, 100 px vertically -> center of canvas col=128 is ox + side * 0.5
    const ax = ox + (128 / 256) * side;
    const ay = oy + (78 / 256) * side;
    const bx = ox + (128 / 256) * side;
    const by = oy + (178 / 256) * side;

    await page.getByRole('button', { name: 'Measure', exact: true }).click();
    await page.mouse.click(ax, ay);
    await page.mouse.click(bx, by);
    await sleep(300);
    const readout = await page.locator('.measure-readout').first().innerText().catch(() => '');
    const mmMatch = readout.match(/([0-9]+\.[0-9]+)\s*mm/);
    const measuredMm = mmMatch ? Number(mmMatch[1]) : NaN;
    const backing = await page.evaluate(() => {
      const el = document.querySelector('.viewport-element');
      const c = el?.querySelector('canvas');
      const r = el?.getBoundingClientRect();
      return {
        dpr: window.devicePixelRatio,
        cw: c?.width ?? 0,
        ch: c?.height ?? 0,
        expW: r ? Math.round(r.width * window.devicePixelRatio) : 0,
        expH: r ? Math.round(r.height * window.devicePixelRatio) : 0,
      };
    });
    const dprOk =
      Number.isFinite(measuredMm) &&
      Math.abs(measuredMm - 50.0) <= 1.0 &&
      Math.abs(backing.cw - backing.expW) <= 2 &&
      Math.abs(backing.ch - backing.expH) <= 2;
    metrics[`dpr-${dpr}`] = { measuredMm, ...backing };
    check(`DPR=${dpr} clinical coordinate accuracy (50.0mm +/-1.0mm) & backing store exact`, dprOk, {
      measuredMm,
      ...backing,
    });
    } catch (error) {
      check(
        `DPR=${dpr} clinical coordinate accuracy (50.0mm +/-1.0mm) & backing store exact`,
        false,
        `viewport error: ${String(error?.message ?? error)}`,
      );
    } finally {
      await ctx?.close().catch(() => {});
    }
  }

  // ---- Arabic RTL Localization + DICOMweb STOW panel check ----------
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.getByText('Viewer ready').first().waitFor({ timeout: 30000 });
    await page.locator('input[type=file]').first().setInputFiles(PHANTOM);
    await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
    await page.getByRole('tab', { name: /System/i }).click();
    await sleep(200);
    // Switch UI language to Arabic
    const langSel = page.locator('select').filter({ has: page.locator('option[value="ar"]') }).first();
    await langSel.selectOption('ar');
    await sleep(400);
    const rtlDir = await page.evaluate(() => document.documentElement.dir || document.querySelector('.app')?.getAttribute('dir'));
    const bodyText = await page.locator('body').innerText();
    await page.screenshot({ path: path.join(SHOTS, 'arabic-rtl-dicomweb.png') });
    check(
      'Arabic RTL switches layout to dir=rtl and localizes STOW-RS DICOMweb section',
      rtlDir === 'rtl' && bodyText.includes('رفع إلى PACS (STOW-RS)') && bodyText.includes('اختبار الاتصال (بحث QIDO-RS)'),
      { rtlDir, hasStowArabic: bodyText.includes('رفع إلى PACS (STOW-RS)') },
    );
    await ctx.close();
  }

  // ---- Patient Viewer Mobile Portrait (390x844) + Landscape (844x390) --
  for (const [label, w, h] of [['patient-390x844', 390, 844], ['patient-844x390', 844, 390]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    await page.goto(`${url}?mode=patient`, { waitUntil: 'domcontentloaded' });
    await sleep(600);
    const overflowX = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    await page.screenshot({ path: path.join(SHOTS, `${label}.png`) });
    check(`Patient Viewer ${label} renders cleanly without horizontal overflow`, !overflowX, { overflowX });
    await ctx.close();
  }

  check('Zero uncaught page errors across all visual checks', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
} finally {
  if (browser) await browser.close().catch(() => {});
  server.close();
}

fs.writeFileSync(
  path.join(ROOT, 'artifacts/validation/v021-visual-metrics.json'),
  JSON.stringify({ timestamp: new Date().toISOString(), metrics, results }, null, 2),
);

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} visual/DPR/mobile checks passed`);
if (failed.length > 0) process.exit(1);
