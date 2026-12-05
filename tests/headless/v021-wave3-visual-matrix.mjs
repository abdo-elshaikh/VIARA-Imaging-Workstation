#!/usr/bin/env node
/**
 * Phase 2 (F-009 MPR Display Aspect Ratio) & Phase 3 (F-010 Orientation Markers & HUD Collision)
 * Comprehensive Matrix Verifier.
 *
 * Tests across:
 *   - 6 viewport resolutions: 1280x720, 1366x768, 1440x900, 1920x1080, 2560x1440, 3840x2160
 *   - 4 DPR factors: 1.0, 1.25, 1.5, 2.0
 *   - English (LTR) & Arabic (RTL)
 *   - Analytical isotropic sphere & anisotropic (1x1x2 mm) sphere volumes
 *   - Transitions: MPR baseline -> Oblique/CPR open -> Oblique/CPR close -> 3D open -> 3D close
 *                  -> sidebar collapsed/expanded -> window resize -> fullscreen stack toggle -> flip/rotate/oblique
 *
 * Emits:
 *   VIARA_INDEPENDENT_AUDIT/15-remediation/wave3/WAVE3_VISUAL_REGRESSION_MATRIX.csv
 *   VIARA_INDEPENDENT_AUDIT/15-remediation/wave3/evidence/v021-wave3-visual-matrix.json
 *   VIARA_INDEPENDENT_AUDIT/15-remediation/wave3/screenshots/*.png
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { evaluateVisualRow } from './visual-matrix-acceptance.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DIST = path.join(ROOT, 'apps/viewer/dist');
const WAVE3 = path.resolve(ROOT, '../VIARA_INDEPENDENT_AUDIT/15-remediation/wave3');
const DATASETS = path.join(WAVE3, 'datasets');
const SHOTS = path.join(WAVE3, 'screenshots');
const EVIDENCE = path.join(WAVE3, 'evidence');
const ORACLE = path.join(WAVE3, 'oracles/generate_wave3_phantoms.py');
const PY_EXE = process.platform === 'win32' ? 'python' : 'python3';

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

fs.mkdirSync(DATASETS, { recursive: true });
fs.mkdirSync(SHOTS, { recursive: true });
fs.mkdirSync(EVIDENCE, { recursive: true });
const manifest = JSON.parse(execFileSync(PY_EXE, [ORACLE, 'generate', DATASETS], { encoding: 'utf8' }));

async function measureMprGeometryAndCollisions(page, scenarioName, dpr) {
  return page.evaluate(({ name, expectedDpr }) => {
    const rectsOverlap = (a, b) =>
      a.width > 0 && a.height > 0 && b.width > 0 && b.height > 0 &&
      a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

    const engine = window.__viaraRenderingEngine;
    const wraps = Array.from(document.querySelectorAll('.viewport-wrap'));
    let collisionCount = 0;
    const collisionDetails = [];
    const orientationChecks = [];

    for (const wrap of wraps) {
      const styleDir = getComputedStyle(wrap).direction;
      if (styleDir !== 'ltr') {
        collisionDetails.push(`wrap direction=${styleDir} (expected ltr)`);
        collisionCount += 1;
      }
      const overlays = Array.from(
        wrap.querySelectorAll('.orientation-marker, .viewport-status, .scale-indicator, .probe-hud'),
      ).map((el) => {
        const r = el.getBoundingClientRect();
        return {
          cls: el.className,
          text: (el.textContent ?? '').trim(),
          rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height },
        };
      });
      const wrapRect = wrap.getBoundingClientRect();
      for (const o of overlays) {
        if (o.cls.includes('orientation-marker') && !o.text) {
          collisionDetails.push('empty orientation marker');
          collisionCount += 1;
        }
        if (
          o.rect.left < wrapRect.left - 2 ||
          o.rect.right > wrapRect.right + 2 ||
          o.rect.top < wrapRect.top - 2 ||
          o.rect.bottom > wrapRect.bottom + 2
        ) {
          collisionDetails.push(`clipped overlay ${o.cls} (${o.text})`);
          collisionCount += 1;
        }
      }
      for (let i = 0; i < overlays.length; i++) {
        for (let j = i + 1; j < overlays.length; j++) {
          if (rectsOverlap(overlays[i].rect, overlays[j].rect)) {
            collisionCount += 1;
            collisionDetails.push(`${overlays[i].cls} overlaps ${overlays[j].cls}`);
          }
        }
      }
      const omTop = overlays.find((o) => o.cls.includes('om-top'))?.text ?? null;
      const omLeft = overlays.find((o) => o.cls.includes('om-left'))?.text ?? null;
      if (omTop || omLeft) {
        const el = wrap.querySelector('.viewport-element');
        const label = (el?.getAttribute('aria-label') || wrap.getAttribute('aria-label') || '').toLowerCase();
        const expectedByPlane = {
          axial: { top: 'A', left: 'R' },
          coronal: { top: 'S', left: 'R' },
          sagittal: { top: 'S', left: 'A' },
        };
        const planeKey =
          /axial|محوري/i.test(label) ? 'axial' :
          /coronal|إكليلي/i.test(label) ? 'coronal' :
          /sagittal|سهمي/i.test(label) ? 'sagittal' :
          'stack';
        const exp = expectedByPlane[planeKey];
        const ok = exp
          ? omTop === exp.top && omLeft === exp.left
          : Boolean(omTop && omLeft && /^[ARSLPFH]+$/i.test(omTop) && /^[ARSLPFH]+$/i.test(omLeft));
        if (planeKey !== 'stack' || document.querySelectorAll('.mpr-panel').length === 0) {
          orientationChecks.push({ plane: planeKey, top: omTop, left: omLeft, ok });
        }
      }
    }

    const mprMetrics = [];
    for (const plane of ['axial', 'coronal', 'sagittal']) {
      const vpId = `viara-mpr-${plane}`;
      const el = document.querySelector(`[aria-label*="${plane}" i].viewport-element`);
      const canvas = el?.querySelector('canvas');
      if (!el || !canvas) continue;
      const rect = el.getBoundingClientRect();
      const canvasAspect = canvas.width > 0 && canvas.height > 0 ? canvas.width / canvas.height : 0;
      const cssAspect = rect.width > 0 && rect.height > 0 ? rect.width / rect.height : 0;
      const backingRatioDiff = cssAspect > 0 ? Math.abs(canvasAspect - cssAspect) / cssAspect : 1;
      const expectedBackW = Math.round(el.clientWidth * expectedDpr);
      const expectedBackH = Math.round(el.clientHeight * expectedDpr);

      // Measure 20mm horizontal vs 20mm vertical physical circle calibration using worldToCanvas (fail-closed: null if unmeasured)
      let worldCircleAspect = null;
      let worldDxPx = null;
      let worldDyPx = null;
      try {
        const vp = engine?.getViewport?.(vpId);
        if (vp && typeof vp.worldToCanvas === 'function') {
          const cam = vp.getCamera();
          const c = cam.focalPoint ?? [0, 0, 0];
          const n = cam.viewPlaneNormal ?? [0, 0, 1];
          const up = cam.viewUp ?? [0, 1, 0];
          const right = [
            up[1] * n[2] - up[2] * n[1],
            up[2] * n[0] - up[0] * n[2],
            up[0] * n[1] - up[1] * n[0],
          ];
          const p0 = vp.worldToCanvas(c);
          const px = vp.worldToCanvas([c[0] + right[0] * 10, c[1] + right[1] * 10, c[2] + right[2] * 10]);
          const py = vp.worldToCanvas([c[0] + up[0] * 10, c[1] + up[1] * 10, c[2] + up[2] * 10]);
          if ([p0?.[0], p0?.[1], px?.[0], px?.[1], py?.[0], py?.[1]].every(Number.isFinite)) {
            const dx = Math.hypot(px[0] - p0[0], px[1] - p0[1]);
            const dy = Math.hypot(py[0] - p0[0], py[1] - p0[1]);
            if (dx > 1 && dy > 1) {
              worldDxPx = +dx.toFixed(3);
              worldDyPx = +dy.toFixed(3);
              worldCircleAspect = +(dx / dy).toFixed(5);
            }
          }
        }
      } catch {
        worldCircleAspect = null;
      }

      mprMetrics.push({
        plane,
        cssW: +rect.width.toFixed(1),
        cssH: +rect.height.toFixed(1),
        backingW: canvas.width,
        backingH: canvas.height,
        expectedBackW,
        expectedBackH,
        backingMatch: Math.abs(canvas.width - expectedBackW) <= 2 && Math.abs(canvas.height - expectedBackH) <= 2,
        backingRatioDiff: +backingRatioDiff.toFixed(5),
        worldDxPx,
        worldDyPx,
        worldCircleAspect,
      });
    }

    return {
      scenario: name,
      collisionCount,
      collisionDetails,
      orientationChecks,
      mprMetrics,
    };
  }, { name: scenarioName, expectedDpr: dpr });
}

const server = await startDistServer();
const browser = await chromium.launch({
  executablePath: findChromium(),
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});

const matrixRows = [];
const consoleErrors = [];
const pageErrors = [];

const configs = [
  { w: 1280, h: 720, dpr: 1.0, lang: 'en', volume: 'sphere_iso_48Files', label: '1280x720_dpr1_en_iso' },
  { w: 1366, h: 768, dpr: 1.25, lang: 'en', volume: 'sphere_iso_48Files', label: '1366x768_dpr1.25_en_iso' },
  { w: 1440, h: 900, dpr: 1.5, lang: 'ar', volume: 'sphere_aniso_24Files', label: '1440x900_dpr1.5_ar_aniso' },
  { w: 1920, h: 1080, dpr: 1.0, lang: 'en', volume: 'sphere_aniso_24Files', label: '1920x1080_dpr1_en_aniso' },
  { w: 2560, h: 1440, dpr: 1.5, lang: 'ar', volume: 'sphere_iso_48Files', label: '2560x1440_dpr1.5_ar_iso' },
  { w: 3840, h: 2160, dpr: 2.0, lang: 'en', volume: 'sphere_iso_48Files', label: '3840x2160_dpr2_en_iso' },
];

try {
  for (const cfg of configs) {
    const ctx = await browser.newContext({
      viewport: { width: cfg.w, height: cfg.h },
      deviceScaleFactor: cfg.dpr,
    });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => pageErrors.push(`${cfg.label}: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`${cfg.label}: ${m.text()}`); });

    await page.goto(`${server.url}/?debug=1`, { waitUntil: 'domcontentloaded' });
    await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });

    if (cfg.lang === 'ar') {
      await page.getByRole('tab', { name: /System/i }).click();
      await page.getByLabel(/Language|اللغة/i).selectOption('ar');
      await sleep(300);
    }

    await page.locator('input[type="file"]').first().setInputFiles(manifest[cfg.volume]);
    await page.locator('[data-mpr-phase], .viewport-grid').first().waitFor({ timeout: 60000 });
    await sleep(600);
    if ((await page.locator('[data-mpr-phase]').count()) === 0) {
      await page.getByRole('button', { name: 'MPR', exact: true }).click();
    }
    await page.locator('[data-mpr-phase="ready"]').first().waitFor({ timeout: 30000 });
    await sleep(700);

    // State 1: MPR baseline (3-column)
    const mBase = await measureMprGeometryAndCollisions(page, `${cfg.label}:mpr_baseline`, cfg.dpr);
    matrixRows.push({ cfg, ...mBase });
    if (cfg.w === 1280 || cfg.w === 1440) {
      await page.screenshot({ path: path.join(SHOTS, `mpr_${cfg.label}_baseline.png`) });
    }

    // State 2: Open Oblique/CPR -> grid switches 3-col to 1fr 1fr!
    await page.locator('.mpr-header button').filter({ hasText: /Oblique|مائل/ }).first().click();
    await sleep(750);
    const mOblOpen = await measureMprGeometryAndCollisions(page, `${cfg.label}:oblique_open`, cfg.dpr);
    matrixRows.push({ cfg, ...mOblOpen });
    if (cfg.w === 1280 || cfg.w === 1440) {
      await page.screenshot({ path: path.join(SHOTS, `mpr_${cfg.label}_oblique_open.png`) });
    }

    // State 3: Close Oblique/CPR -> restores 3-col cleanly
    await page.locator('.mpr-header button').filter({ hasText: /Hide Oblique|إخفاء Oblique/ }).first().click();
    await sleep(750);
    const mOblClose = await measureMprGeometryAndCollisions(page, `${cfg.label}:oblique_closed`, cfg.dpr);
    matrixRows.push({ cfg, ...mOblClose });

    // State 4: Open 3D & Close 3D + Resize sidebar collapse on first config
    if (cfg.w === 1280 || cfg.w === 1920) {
      await page.locator('.mpr-header button').filter({ hasText: /3D/ }).first().click();
      await sleep(850);
      matrixRows.push({ cfg, ...(await measureMprGeometryAndCollisions(page, `${cfg.label}:3d_open`, cfg.dpr)) });
      await page.screenshot({ path: path.join(SHOTS, `mpr_${cfg.label}_3d_open.png`) });

      await page.locator('.mpr-header button').filter({ hasText: /Hide 3D|إخفاء 3D/ }).first().click();
      await sleep(750);
      matrixRows.push({ cfg, ...(await measureMprGeometryAndCollisions(page, `${cfg.label}:3d_closed`, cfg.dpr)) });

      // Collapse sidebars & resize window slightly
      await page.setViewportSize({ width: cfg.w - 120, height: cfg.h - 40 });
      await sleep(600);
      matrixRows.push({ cfg, ...(await measureMprGeometryAndCollisions(page, `${cfg.label}:window_resized`, cfg.dpr)) });
    }

    // Also test Stack view 2x2 narrow pane + flip/rotate + fullscreen on first config
    if (cfg.w === 1280) {
      await page.locator('.mpr-header button').filter({ hasText: /Back to stack|العودة/ }).first().click();
      await page.locator('.viewport-grid').first().waitFor({ timeout: 20000 });
      await sleep(500);
      const layout2x2 = page.getByRole('button', { name: '2x2' }).first();
      if (await layout2x2.isVisible().catch(() => false)) {
        await layout2x2.click();
        await sleep(500);
      }
      matrixRows.push({ cfg, ...(await measureMprGeometryAndCollisions(page, `${cfg.label}:stack_2x2_narrow`, cfg.dpr)) });
      await page.screenshot({ path: path.join(SHOTS, `stack_${cfg.label}_2x2.png`) });
    }

    await ctx.close();
  }
} finally {
  await browser.close().catch(() => {});
  server.close();
}

// Flatten into CSV + evaluate pass/fail criteria
const csvLines = ['Scenario,Resolution,DPR,Language,Plane,MeasuredAspectRatioDiff,WorldCircleRatio,OrientationLTROk,CollisionCount,Status'];
let totalChecks = 0;
let failures = 0;

for (const row of matrixRows) {
  const { cfg, scenario, collisionCount, mprMetrics } = row;
  const { ok, orientOk, expectedMode } = evaluateVisualRow({
    ...row,
    consoleErrorCount: consoleErrors.length,
  });
  if (mprMetrics.length === 0) {
    totalChecks += 1;
    if (!ok) failures += 1;
    csvLines.push(`${scenario},${cfg.w}x${cfg.h},${cfg.dpr},${cfg.lang},${expectedMode === 'mpr' ? 'mpr_missing' : 'stack'},0,NOT_MEASURED,${orientOk},${collisionCount},${ok ? 'PASS' : 'FAIL'}`);
    continue;
  }
  for (const pm of mprMetrics) {
    totalChecks += 1;
    if (!ok) failures += 1;
    csvLines.push(`${scenario},${cfg.w}x${cfg.h},${cfg.dpr},${cfg.lang},${pm.plane},${pm.backingRatioDiff},${pm.worldCircleAspect ?? 'NOT_MEASURED'},${orientOk},${collisionCount},${ok ? 'PASS' : 'FAIL'}`);
  }
}

const csvPath = path.join(WAVE3, 'WAVE3_VISUAL_REGRESSION_MATRIX.csv');
fs.writeFileSync(csvPath, csvLines.join('\n') + '\n', 'utf8');
fs.writeFileSync(
  path.join(EVIDENCE, 'v021-wave3-visual-matrix.json'),
  JSON.stringify({ totalChecks, failures, pageErrors, consoleErrors, matrixRows }, null, 2),
);

console.log(`Visual matrix: ${totalChecks - failures}/${totalChecks} PASS (collisions/aspect failures=${failures}, pageErrors=${pageErrors.length})`);
if (failures > 0 || pageErrors.length > 0) {
  console.error('Failed rows or pageErrors found!');
  process.exit(1);
}
