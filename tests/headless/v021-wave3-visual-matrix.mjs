#!/usr/bin/env node
/**
 * Fail-Closed Medical Visual, Aspect-Ratio & BIPED Orientation Matrix Verifier.
 *
 * Uses the shared acceptance module `visual-matrix-acceptance.mjs` (same function
 * exercised by `v021-wave3b-negative-controls.mjs`).
 *
 * Tests across:
 *   - 6 viewport resolutions: 1280x720, 1366x768, 1440x900, 1920x1080, 2560x1440, 3840x2160
 *   - 4 DPR factors: 1.0, 1.25, 1.5, 2.0
 *   - English (LTR) & Arabic (RTL)
 *   - Analytical isotropic sphere, anisotropic (1x1x2 mm) sphere, and asymmetric landmark phantom
 *   - Transitions: MPR baseline -> Oblique/CPR open -> Oblique/CPR close -> 3D open -> 3D close
 *                  -> window resize -> Stack 2x2 narrow layout -> Asymmetric landmark pixel check
 *
 * Never overwrites historical Wave 3 evidence: writes into VIARA_VISUAL_OUT_DIR
 * (default: VIARA_INDEPENDENT_AUDIT/15-remediation/wave4/visual-closure).
 */
import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import {
  EXPECTED_BIPED_ORIENTATION,
  evaluateVisualRow,
} from './visual-matrix-acceptance.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DIST = path.join(ROOT, 'apps/viewer/dist');
const WAVE3 = path.resolve(ROOT, '../VIARA_INDEPENDENT_AUDIT/15-remediation/wave3');
const OUT_DIR = path.resolve(
  process.env.VIARA_VISUAL_OUT_DIR ||
    path.resolve(ROOT, '../VIARA_INDEPENDENT_AUDIT/15-remediation/wave4/visual-closure'),
);
const DATASETS = path.join(WAVE3, 'datasets');
const ASYM_DATASET = path.join(OUT_DIR, 'datasets/asymmetric_landmarks_64');
const SHOTS = path.join(OUT_DIR, 'screenshots');
const ORACLE = path.join(WAVE3, 'oracles/generate_wave3_phantoms.py');
const ASYM_ORACLE = path.join(__dirname, 'oracles/asymmetric_landmark_oracle.py');
const PY_EXE = process.platform === 'win32' ? 'python' : 'python3';

function sha256File(fp) {
  return crypto.createHash('sha256').update(fs.readFileSync(fp)).digest('hex');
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

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(SHOTS, { recursive: true });
const manifest = JSON.parse(execFileSync(PY_EXE, [ORACLE, 'generate', DATASETS], { encoding: 'utf8' }));
const asymManifest = JSON.parse(execFileSync(PY_EXE, [ASYM_ORACLE, 'generate', ASYM_DATASET], { encoding: 'utf8' }));

async function measureGeometryAndCollisions(page, configId, scenarioId, dpr) {
  return page.evaluate(
    ({ cfgId, scenId, expectedDpr, expectedBiped }) => {
      const rectsOverlap = (a, b) =>
        a.width > 0 && a.height > 0 && b.width > 0 && b.height > 0 &&
        a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

      const engine = window.__viaraRenderingEngine;
      const inMprMode = document.querySelectorAll('.mpr-panel').length > 0;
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
        const omBottom = overlays.find((o) => o.cls.includes('om-bottom'))?.text ?? null;
        const omLeft = overlays.find((o) => o.cls.includes('om-left'))?.text ?? null;
        const omRight = overlays.find((o) => o.cls.includes('om-right'))?.text ?? null;

        if (omTop || omBottom || omLeft || omRight) {
          const el = wrap.querySelector('.viewport-element');
          const mprPlane = wrap.getAttribute('data-mpr-plane') || el?.getAttribute('data-mpr-plane') || null;
          const viewportId = wrap.getAttribute('data-viewport-id') || el?.getAttribute('data-viewport-id') || null;
          const planeKey = mprPlane && ['axial', 'coronal', 'sagittal'].includes(mprPlane)
            ? mprPlane
            : (inMprMode ? 'other' : 'stack');
          if (planeKey !== 'other') {
            const exp = expectedBiped[planeKey];
            const actual = { top: omTop, bottom: omBottom, left: omLeft, right: omRight };
            const ok = Boolean(
              exp &&
              actual.top === exp.top &&
              actual.bottom === exp.bottom &&
              actual.left === exp.left &&
              actual.right === exp.right,
            );
            orientationChecks.push({
              plane: planeKey,
              viewportId,
              actual,
              expected: exp ?? null,
              ok,
            });
          }
        }
      }

      const mprMetrics = [];
      for (const plane of ['axial', 'coronal', 'sagittal']) {
        const vpId = `viara-mpr-${plane}`;
        const el =
          document.querySelector(`.viewport-element[data-viewport-id="${vpId}"]`) ||
          document.querySelector(`[data-mpr-plane="${plane}"].viewport-element`);
        const canvas = el?.querySelector('canvas');
        if (!el || !canvas) continue;
        const rect = el.getBoundingClientRect();
        const canvasAspect = canvas.width > 0 && canvas.height > 0 ? canvas.width / canvas.height : 0;
        const cssAspect = rect.width > 0 && rect.height > 0 ? rect.width / rect.height : 0;
        const backingRatioDiff = cssAspect > 0 ? Math.abs(canvasAspect - cssAspect) / cssAspect : 1;
        const expectedBackW = Math.round(el.clientWidth * expectedDpr);
        const expectedBackH = Math.round(el.clientHeight * expectedDpr);

        let worldCircleAspect = null;
        let worldDxPx = null;
        let worldDyPx = null;
        let worldCoords = null;
        let canvasCoords = null;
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
            const pRight = [c[0] + right[0] * 10, c[1] + right[1] * 10, c[2] + right[2] * 10];
            const pUp = [c[0] + up[0] * 10, c[1] + up[1] * 10, c[2] + up[2] * 10];
            const p0 = vp.worldToCanvas(c);
            const px = vp.worldToCanvas(pRight);
            const py = vp.worldToCanvas(pUp);
            if ([p0?.[0], p0?.[1], px?.[0], px?.[1], py?.[0], py?.[1]].every(Number.isFinite)) {
              const dx = Math.hypot(px[0] - p0[0], px[1] - p0[1]);
              const dy = Math.hypot(py[0] - p0[0], py[1] - p0[1]);
              if (dx > 1 && dy > 1) {
                worldDxPx = +dx.toFixed(3);
                worldDyPx = +dy.toFixed(3);
                worldCircleAspect = +(dx / dy).toFixed(5);
                worldCoords = {
                  c: c.map((v) => +v.toFixed(3)),
                  pRight: pRight.map((v) => +v.toFixed(3)),
                  pUp: pUp.map((v) => +v.toFixed(3)),
                };
                canvasCoords = {
                  p0: [+(p0[0]).toFixed(2), +(p0[1]).toFixed(2)],
                  px: [+(px[0]).toFixed(2), +(px[1]).toFixed(2)],
                  py: [+(py[0]).toFixed(2), +(py[1]).toFixed(2)],
                };
              }
            }
          }
        } catch {
          worldCircleAspect = null;
        }

        mprMetrics.push({
          plane,
          viewportId: vpId,
          cssW: +rect.width.toFixed(1),
          cssH: +rect.height.toFixed(1),
          backingW: canvas.width,
          backingH: canvas.height,
          expectedBackW,
          expectedBackH,
          backingMatch: Math.abs(canvas.width - expectedBackW) <= 2 && Math.abs(canvas.height - expectedBackH) <= 2,
          backingRatioDiff: +backingRatioDiff.toFixed(5),
          worldCoords,
          canvasCoords,
          worldDxPx,
          worldDyPx,
          worldCircleAspect,
        });
      }

      let stackMetrics = null;
      if (!inMprMode) {
        const stackWraps = wraps.filter((w) => w.hasAttribute('data-viewport-occupied'));
        const occupiedSlots = [];
        let emptyCount = 0;
        for (const w of stackWraps) {
          const vpId = w.getAttribute('data-viewport-id') || '';
          const occ = w.getAttribute('data-viewport-occupied') === 'true';
          if (!occ) {
            emptyCount += 1;
            continue;
          }
          const el = w.querySelector('.viewport-element');
          const canvas = el?.querySelector('canvas');
          const rect = el ? el.getBoundingClientRect() : { width: 0, height: 0 };
          const expectedBackW = el ? Math.round(el.clientWidth * expectedDpr) : 0;
          const expectedBackH = el ? Math.round(el.clientHeight * expectedDpr) : 0;
          const canvasAspect = canvas && canvas.width > 0 && canvas.height > 0 ? canvas.width / canvas.height : 0;
          const cssAspect = rect.width > 0 && rect.height > 0 ? rect.width / rect.height : 0;
          const backingRatioDiff = cssAspect > 0 ? Math.abs(canvasAspect - cssAspect) / cssAspect : 1;
          occupiedSlots.push({
            viewportId: vpId,
            imageReadiness: el?.getAttribute('data-image-readiness') ?? null,
            cssW: +rect.width.toFixed(1),
            cssH: +rect.height.toFixed(1),
            backingW: canvas?.width ?? 0,
            backingH: canvas?.height ?? 0,
            expectedBackW,
            expectedBackH,
            backingMatch: Boolean(
              canvas &&
              Math.abs(canvas.width - expectedBackW) <= 2 &&
              Math.abs(canvas.height - expectedBackH) <= 2,
            ),
            backingRatioDiff: +backingRatioDiff.toFixed(5),
          });
        }
        stackMetrics = {
          mode: 'stack',
          slotCount: stackWraps.length,
          occupiedCount: occupiedSlots.length,
          emptyCount,
          occupiedSlots,
        };
      }

      return {
        configId: cfgId,
        scenarioId: scenId,
        scenario: `${cfgId}:${scenId}`,
        engineId: engine?.id ?? null,
        mprPhase: document.querySelector('[data-mpr-phase]')?.getAttribute('data-mpr-phase') ?? null,
        collisionCount,
        collisionDetails,
        orientationChecks,
        mprMetrics,
        stackMetrics,
      };
    },
    {
      cfgId: configId,
      scenId: scenarioId,
      expectedDpr: dpr,
      expectedBiped: EXPECTED_BIPED_ORIENTATION,
    },
  );
}

const server = await startDistServer();
const browser = await chromium.launch({
  executablePath: findChromium(),
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});

const matrixRows = [];
const pageErrors = [];
const allConsoleErrors = [];
let asymmetricPixelVerification = null;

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
    const cfgConsoleErrors = [];
    page.on('pageerror', (e) => pageErrors.push(`${cfg.label}: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error') {
        cfgConsoleErrors.push(m.text());
        allConsoleErrors.push(`${cfg.label}: ${m.text()}`);
      }
    });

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

    const pushMeasured = async (scenarioId) => {
      const m = await measureGeometryAndCollisions(page, cfg.label, scenarioId, cfg.dpr);
      matrixRows.push({ cfg, ...m, consoleErrorCount: cfgConsoleErrors.length });
      return m;
    };

    // State 1: MPR baseline
    await pushMeasured('mpr_baseline');
    if (cfg.w === 1280 || cfg.w === 1440) {
      await page.screenshot({ path: path.join(SHOTS, `mpr_${cfg.label}_baseline.png`) });
    }

    // State 2: Open Oblique/CPR
    await page.locator('.mpr-header button').filter({ hasText: /Oblique|مائل/ }).first().click();
    await sleep(750);
    await pushMeasured('oblique_open');
    if (cfg.w === 1280 || cfg.w === 1440) {
      await page.screenshot({ path: path.join(SHOTS, `mpr_${cfg.label}_oblique_open.png`) });
    }

    // State 3: Close Oblique/CPR
    await page.locator('.mpr-header button').filter({ hasText: /Hide Oblique|إخفاء Oblique/ }).first().click();
    await sleep(750);
    await pushMeasured('oblique_closed');

    // State 4: Open/Close 3D + window resize
    if (cfg.w === 1280 || cfg.w === 1920) {
      await page.locator('.mpr-header button').filter({ hasText: /3D/ }).first().click();
      await sleep(850);
      await pushMeasured('3d_open');
      await page.screenshot({ path: path.join(SHOTS, `mpr_${cfg.label}_3d_open.png`) });

      await page.locator('.mpr-header button').filter({ hasText: /Hide 3D|إخفاء 3D/ }).first().click();
      await sleep(750);
      await pushMeasured('3d_closed');

      await page.setViewportSize({ width: cfg.w - 120, height: cfg.h - 40 });
      await sleep(600);
      await pushMeasured('window_resized');
    }

    // State 5: Stack 2x2 narrow pane at exact 1280x720
    if (cfg.w === 1280) {
      await page.setViewportSize({ width: cfg.w, height: cfg.h });
      await sleep(300);
      await page.locator('.mpr-header button').filter({ hasText: /Back to stack|العودة/ }).first().click();
      await page.locator('.viewport-grid').first().waitFor({ timeout: 20000 });
      await sleep(500);
      const layoutBtn = page.locator('.toolbar .toolbar-dropdown-anchor > button').first();
      await layoutBtn.waitFor({ state: 'visible', timeout: 10000 });
      await layoutBtn.click();
      const layout2x2 = page.locator('.toolbar-popover.is-open button[aria-label="2×2"]').first();
      await layout2x2.waitFor({ state: 'visible', timeout: 10000 });
      await layout2x2.click();
      await sleep(700);
      await pushMeasured('stack_2x2_narrow');
      await page.screenshot({ path: path.join(SHOTS, `stack_${cfg.label}_2x2.png`) });
    }

    await ctx.close();
  }

  // Independent Asymmetric Anatomical Landmark Phantom pixel-based verification
  {
    const asymCfg = { w: 1440, h: 900, dpr: 1.0, lang: 'en', volume: 'asymmetric_landmarks_64', label: '1440x900_dpr1_en_asym' };
    const ctx = await browser.newContext({ viewport: { width: asymCfg.w, height: asymCfg.h }, deviceScaleFactor: asymCfg.dpr });
    const page = await ctx.newPage();
    const asymConsoleErrors = [];
    page.on('pageerror', (e) => pageErrors.push(`${asymCfg.label}: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error') {
        asymConsoleErrors.push(m.text());
        allConsoleErrors.push(`${asymCfg.label}: ${m.text()}`);
      }
    });
    await page.goto(`${server.url}/?debug=1`, { waitUntil: 'domcontentloaded' });
    await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
    await page.locator('input[type="file"]').first().setInputFiles(asymManifest.files);
    await page.locator('[data-mpr-phase], .viewport-grid').first().waitFor({ timeout: 60000 });
    await sleep(600);
    if ((await page.locator('[data-mpr-phase]').count()) === 0) {
      await page.getByRole('button', { name: 'MPR', exact: true }).click();
    }
    await page.locator('[data-mpr-phase="ready"]').first().waitFor({ timeout: 30000 });
    await sleep(800);

    const mAsym = await measureGeometryAndCollisions(page, asymCfg.label, 'asymmetric_mpr', asymCfg.dpr);
    matrixRows.push({ cfg: asymCfg, ...mAsym, consoleErrorCount: asymConsoleErrors.length });
    await page.screenshot({ path: path.join(SHOTS, 'mpr_asymmetric_landmarks_full.png') });

    const planeShotPaths = [];
    for (const plane of ['axial', 'coronal', 'sagittal']) {
      const pShot = path.join(SHOTS, `asym_plane_${plane}.png`);
      await page.locator(`.viewport-element[data-viewport-id="viara-mpr-${plane}"]`).screenshot({ path: pShot });
      planeShotPaths.push(pShot);
    }

    try {
      const out = execFileSync(PY_EXE, [ASYM_ORACLE, 'verify', ...planeShotPaths], { encoding: 'utf8' });
      asymmetricPixelVerification = JSON.parse(out);
    } catch (err) {
      asymmetricPixelVerification = err.stdout ? JSON.parse(err.stdout) : { allOk: false, error: String(err) };
    }
    await ctx.close();
  }
} finally {
  await browser.close().catch(() => {});
  server.close();
}

// Flatten into CSV + evaluate pass/fail via shared evaluateVisualRow
const csvLines = [
  'Scenario,ScenarioId,Resolution,DPR,Language,Plane,MeasuredAspectRatioDiff,WorldCircleRatio,OrientationBiped4EdgeOk,CollisionCount,ConsoleErrors,Status',
];
let totalChecks = 0;
let failures = 0;

for (const row of matrixRows) {
  const { cfg, scenario, scenarioId, collisionCount, consoleErrorCount, mprMetrics, stackMetrics } = row;
  const evalRes = evaluateVisualRow(row);
  row.evaluation = evalRes;
  if (mprMetrics.length === 0) {
    totalChecks += 1;
    if (!evalRes.ok) failures += 1;
    const stackRatio = stackMetrics?.occupiedSlots?.[0]?.backingRatioDiff ?? 'NOT_MEASURED';
    csvLines.push(
      `${scenario},${scenarioId},${cfg.w}x${cfg.h},${cfg.dpr},${cfg.lang},${evalRes.expectedMode === 'mpr' ? 'mpr_missing' : 'stack_2x2'},${stackRatio},NOT_MEASURED,${evalRes.orientOk},${collisionCount},${consoleErrorCount},${evalRes.ok ? 'PASS' : 'FAIL'}`,
    );
    continue;
  }
  for (const pm of mprMetrics) {
    totalChecks += 1;
    if (!evalRes.ok) failures += 1;
    csvLines.push(
      `${scenario},${scenarioId},${cfg.w}x${cfg.h},${cfg.dpr},${cfg.lang},${pm.plane},${pm.backingRatioDiff},${pm.worldCircleAspect ?? 'NOT_MEASURED'},${evalRes.orientOk},${collisionCount},${consoleErrorCount},${evalRes.ok ? 'PASS' : 'FAIL'}`,
    );
  }
}

const asymOk = Boolean(asymmetricPixelVerification?.allOk);
if (!asymOk) failures += 1;

const indexJsName = fs.readdirSync(path.join(DIST, 'assets')).find((f) => /^index-.*\.js$/.test(f)) || 'unknown';
const provenance = {
  executedAtUtc: new Date().toISOString(),
  viewerBundle: indexJsName,
  viewerBundleSha256: indexJsName !== 'unknown' ? sha256File(path.join(DIST, 'assets', indexJsName)) : null,
  harnessSha256: sha256File(fileURLToPath(import.meta.url)),
  acceptanceModuleSha256: sha256File(path.join(__dirname, 'visual-matrix-acceptance.mjs')),
  asymmetricOracleSha256: sha256File(ASYM_ORACLE),
};

const csvPath = path.join(OUT_DIR, 'FINAL_VISUAL_VERIFICATION_MATRIX.csv');
const jsonPath = path.join(OUT_DIR, 'v021-visual-matrix-raw.json');
fs.writeFileSync(csvPath, csvLines.join('\n') + '\n', 'utf8');
fs.writeFileSync(
  jsonPath,
  JSON.stringify(
    {
      provenance,
      totalChecks,
      failures,
      asymmetricPixelOk: asymOk,
      asymmetricPixelVerification,
      pageErrors,
      consoleErrors: allConsoleErrors,
      matrixRows,
    },
    null,
    2,
  ),
  'utf8',
);

console.log(
  `Visual matrix: ${totalChecks - (failures - (asymOk ? 0 : 1))}/${totalChecks} PASS | Asymmetric pixel oracle: ${asymOk ? 'PASS' : 'FAIL'} | pageErrors=${pageErrors.length} | consoleErrors=${allConsoleErrors.length}`,
);
if (failures > 0 || pageErrors.length > 0 || !asymOk) {
  console.error('Failed rows, asymmetric pixel check, or pageErrors found!');
  process.exit(1);
}
