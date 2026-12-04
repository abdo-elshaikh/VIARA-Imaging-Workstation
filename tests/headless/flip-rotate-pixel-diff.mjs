#!/usr/bin/env node
/**
 * Flip / rotate / orientation-marker headless pixel-diff check
 * (B-08, B-09, B-10 regression) + full-slab AvgIP headless check
 * (B-11 regression) + oblique-marker check (GEO-05).
 *
 * Method (the auditor's GEO-01/GEO-02 method, now a regression test):
 * drive the real UI in headless Chromium against the production build,
 * screenshot the Cornerstone image canvas before/after each toolbar
 * action, and count changed pixels with PIL (tests/headless/pixel_diff.py).
 * A camera-state assertion alone is NOT sufficient — the audited
 * defect had flipHorizontal:true in camera state with 0 changed
 * pixels — so every transform must move pixels AND move the
 * orientation markers, and toggling it back must restore the exact
 * baseline pixels (diff 0). The Invert control is the sensitivity
 * control: it changed 384,360 px in the audit, so a 0-px diff here
 * would mean a blind harness, not a passing transform. Thresholds:
 * flip/rotate must change > 100 px — the main phantom is mostly
 * black background with three small bright marker clusters, so a
 * true mirror moves only a few hundred pixels (Flip H: ~533 px);
 * the Invert control (> 100,000 px) proves the harness sees
 * whole-image changes. Flip H is additionally verified by
 * bright-cluster mirroring (map_markers.py): every baseline cluster
 * must reappear at the mirrored x in the flipped shot.
 *
 * Phases:
 *  1. Main phantom, frame 3 (marker slice): Flip H / Flip V /
 *     Rotate -90° (from a flipped state — B-09 must NOT clear the
 *     flip) / Rotate +90° / Invert control. Markers asserted after
 *     every step; camera state read via __viaraRenderingEngine.
 *  2. Volume phantom, MPR: AvgIP full 24 mm slab at the sphere centre
 *     must read -40.5 HU over 24 planes (B-11); MIP 100.0 HU and
 *     MinIP -1024.0 HU on the same slab. Skipped as NOT_VERIFIED if
 *     the WebGL gate fires (same precedent as milestone-d-probe).
 *  3. Oblique single slice: markers must be combined 'L/P'-style
 *     labels (GEO-05), never the old arbitrary L/R/R/L.
 *
 * Usage: node tests/headless/flip-rotate-pixel-diff.mjs
 * Exits non-zero if any applicable check fails.
 */
import { spawn, execFile, execSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
const PY_EXE = process.platform === 'win32' ? 'python' : 'python3';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DIST = path.join(ROOT, 'apps/viewer/dist');
const ARTIFACTS = path.join(ROOT, 'artifacts/validation');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'viara-flip-'));
const PROFILE = path.join(TMP, 'profile');

const PHANTOM = [1, 2, 3, 4, 5].map((n) =>
  path.join(ROOT, 'datasets/synthetic-ct-phantom', `IM-000${n}.dcm`),
);
const VOLUME = Array.from({ length: 24 }, (_, i) =>
  path.join(ROOT, 'datasets/synthetic-volume-phantom', `VOL-${String(i + 1).padStart(4, '0')}.dcm`),
);
const OBLIQUE = path.join(ROOT, 'datasets/synthetic-ct-oblique/OBL-0001.dcm');

const results = [];
function check(name, ok, actual) {
  results.push({ name, ok: !!ok, actual: String(actual ?? '') });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  :: ${actual ?? ''}`);
}
function note(name, ok, actual) {
  results.push({ name, ok: !!ok, actual: String(actual ?? '') });
  console.log(`${ok ? 'NOTE' : 'FAIL'}  ${name}  :: ${actual ?? ''}`);
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function startServer(cmd, args, cwd) {
  const child = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  return child;
}
async function waitForHttp(url, tries = 40) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return true;
    } catch { /* not up yet */ }
    await sleep(500);
  }
  return false;
}
function findChromium() {
  const candidates = [
    path.join(os.homedir(), '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome'),
    path.join(os.homedir(), '.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'),
  ];
  for (const c of candidates) if (fs.existsSync(c)) return c;
  return undefined;
}
function pixelDiff(a, b) {
  return new Promise((resolve, reject) => {
    // Full-canvas comparison — no inset. The blanket `--inset 40` added
    // by 4715c13 blinded ~19% of the canvas (121,120 of 631,240 px at the
    // 860x734 harness viewport) with no measured justification; the only
    // edge artifact it masked was the open Transform popover overlapping
    // the top ~14 px of the canvas (measured 2,858 px, x 557-761, y 0-13,
    // 2026-12-03 — see completion/v021-phase1/inset/INSET-REPORT.md).
    // That artifact is removed at its source instead: shot() closes the
    // popover and waits for the close to land before screenshotting.
    execFile(PY_EXE, [path.join(__dirname, 'pixel_diff.py'), a, b], (err, stdout) => {
      if (err) return reject(err);
      resolve(JSON.parse(stdout));
    });
  });
}
function mapMarkers(png, threshold = 100) {
  return new Promise((resolve, reject) => {
    execFile(PY_EXE, [path.join(__dirname, 'map_markers.py'), png, String(threshold)], (err, stdout) => {
      if (err) return reject(err);
      resolve(JSON.parse(stdout));
    });
  });
}
function pngSize(png) {
  return new Promise((resolve, reject) => {
    execFile(PY_EXE, ['-c', `from PIL import Image; print(Image.open(${JSON.stringify(png)}).size)`], (err, stdout) => {
      if (err) return reject(err);
      const [w, h] = stdout.trim().slice(1, -1).split(',').map((s) => parseInt(s.trim(), 10));
      resolve({ w, h });
    });
  });
}

if (process.platform !== 'win32') {
  try { execSync('fuser -k 4173/tcp 2>/dev/null || true'); } catch { /* nothing listening */ }
}
await sleep(500);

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
const distHttpServer = http.createServer((req, res) => {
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
await new Promise((resolve) => distHttpServer.listen(4173, '127.0.0.1', resolve));
const distServer = { kill: () => { try { distHttpServer.close(); } catch { /* ignore */ } } };
let browser;
let b11Verified = false;
try {
  if (!(await waitForHttp('http://localhost:4173/'))) throw new Error('dist server did not come up');
  console.log('server up: dist :4173');

  const executablePath = findChromium();
  console.log('chromium:', executablePath ?? '(playwright default)');
  browser = await chromium.launch({
    executablePath,
    args: ['--no-sandbox', '--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader'],
  });
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });

  await page.goto('http://localhost:4173/?debug=1', { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  check('app mounts (Viewer ready)', true, await page.title());

  const viewportCanvas = page.locator('.viewport-element canvas').first();
  const markers = async () => {
    const read = async (cls) =>
      page.locator(`.orientation-marker.${cls}`).first().innerText().catch(() => '?');
    return {
      top: await read('om-top'),
      bottom: await read('om-bottom'),
      left: await read('om-left'),
      right: await read('om-right'),
    };
  };
  const markersStr = (m) => `${m.top}/${m.bottom}/${m.left}/${m.right}`;
  const camera = async () =>
    page.evaluate(() => {
      const vp = window.__viaraRenderingEngine?.getViewport('viara-viewport-0');
      if (!vp) return null;
      const c = vp.getCamera();
      return {
        flipHorizontal: !!c.flipHorizontal,
        flipVertical: !!c.flipVertical,
        rotation: vp.getRotation?.() ?? c.rotation ?? 0,
        position: Array.from(c.position ?? []),
        focalPoint: Array.from(c.focalPoint ?? []),
        viewUp: Array.from(c.viewUp ?? []),
        viewPlaneNormal: Array.from(c.viewPlaneNormal ?? []),
        parallelScale: c.parallelScale,
      };
    });
  const shot = async (name) => {
    // Close the Transform popover before every screenshot. While open
    // it is `position: fixed; top: 88px` and overlaps the top ~14 px of
    // the canvas (measured: x 557-761, y 0-13, 2,858 px of popover panel
    // over black letterbox), so a shot taken with it open differs from
    // the menu-closed baseline by 2,858 px and breaks every exact-
    // restore check. This is the targeted replacement for 4715c13's
    // blanket `--inset 40` (which masked the artifact by blinding the
    // whole 40 px border) and for cea25172's close-and-park, which
    // screenshotted immediately after the close click and so raced
    // React's re-render — it failed in CI on cea25172 (browser run
    // 46979098548). The poll below waits for the close to land
    // (aria-expanded flips to 'false') plus a 250 ms settle before the
    // screenshot; if the menu is still open after 5 s the shot proceeds
    // and the pixel check fails loudly with the strip in its bbox.
    const transformToggle = page.getByRole('button', { name: 'Transform tools', exact: true });
    if ((await transformToggle.getAttribute('aria-expanded')) === 'true') {
      await transformToggle.click();
      for (let i = 0; i < 25; i++) {
        if ((await transformToggle.getAttribute('aria-expanded')) !== 'true') break;
        await sleep(200);
      }
      if ((await transformToggle.getAttribute('aria-expanded')) === 'true') {
        console.log(`shot(${name}): WARNING transform popover still open after 5 s — screenshot may include it`);
      }
      await sleep(250);
    }
    const p = path.join(TMP, `${name}.png`);
    // Element screenshots still composite sibling HTML painted above the
    // canvas. GitHub attempt 1 differed only in the status badge, cardinal
    // labels and scale bar; their text antialiasing changed on the same view.
    // Hide only those presentation elements during capture. Keep every
    // image pixel and the zero-diff restore assertion. Orientation labels
    // remain visible for the separate expectMarkers() UI checks.
    await viewportCanvas.screenshot({
      path: p,
      style: `.viewport-wrap .viewport-status,
              .viewport-wrap .orientation-marker,
              .viewport-wrap .scale-indicator { visibility: hidden !important; }`,
    });
    return p;
  };
  const expectMarkers = async (name, expected) => {
    const m = await markers();
    const got = markersStr(m);
    const want = markersStr(expected);
    check(name, got === want, `markers ${got} (expected ${want})`);
  };

  // ---- Phase 1: flip / rotate pixel diffs -------------------------------
  await page.locator('input[type=file]').first().setInputFiles(PHANTOM);
  await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
  await page.locator('input[aria-label^="Frame number"]').first().fill('3');
  await page.getByText('Slice 3 / 5').first().waitFor({ timeout: 15000 });
  await viewportCanvas.waitFor({ state: 'visible' });
  await sleep(800);

  const base = await shot('base');
  await expectMarkers('B-10 baseline markers A/P/R/L', { top: 'A', bottom: 'P', left: 'R', right: 'L' });
  const camBase = await camera();
  check('B-08/09 baseline camera (no flip, rotation 0)', camBase && !camBase.flipHorizontal && !camBase.flipVertical && camBase.rotation === 0, JSON.stringify(camBase));
  // Phase 4 (harness navigation only — assertions unchanged): Flip H/V,
  // Rotate +/-90 deg and Invert moved into the "Transform tools"
  // popover (Toolbar.tsx), so the buttons are hidden until it is
  // opened. The popover stays open across transform clicks (the
  // buttons do not close it), but openTransform() re-opens it whenever
  // it is closed, so every click below works regardless of state.
  const openTransform = async () => {
    const toggle = page.getByRole('button', { name: 'Transform tools', exact: true });
    if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  };

  // Flip H
  await openTransform();
  await page.getByRole('button', { name: 'Flip H', exact: true }).click();
  await sleep(800);
  const flipH = await shot('flipH');
  const dFlipH = await pixelDiff(base, flipH);
  check('B-08 Flip H changes rendered pixels', dFlipH.changed > 100, `${dFlipH.changed} px changed of ${dFlipH.total} (max diff ${dFlipH.maxDiff})`);
  // Cluster mirror: every bright baseline cluster (n>=15) must
  // reappear at x' = W-1-x, same y, in the flipped shot — i.e. the
  // image really mirrored, not just shifted or re-rendered.
  // Exclude the outer 30 px to avoid the synthetic phantom's border
  // banding; the identifying marker clusters are well inside this area.
  {
    const { w, h } = await pngSize(base);
    const inImage = (c) => c.n >= 15 && c.cy >= 45 && c.cy <= h - 30;
    const baseClusters = (await mapMarkers(base)).clusters.filter(inImage);
    const flipClusters = (await mapMarkers(flipH)).clusters.filter(inImage);
    const unmatched = baseClusters.filter(
      (b) => !flipClusters.some((f) => Math.abs(f.cx - (w - 1 - b.cx)) <= 4 && Math.abs(f.cy - b.cy) <= 4),
    );
    check('B-08 Flip H mirrors bright clusters (x -> W-1-x, y unchanged)', baseClusters.length > 0 && unmatched.length === 0,
      `${baseClusters.length} baseline clusters, ${flipClusters.length} flipped clusters, unmatched=${JSON.stringify(unmatched)}`);
  }
  await expectMarkers('B-10 Flip H swaps left/right only', { top: 'A', bottom: 'P', left: 'L', right: 'R' });
  const camFlipH = await camera();
  check('B-08 Flip H camera flipHorizontal=true', camFlipH?.flipHorizontal === true, JSON.stringify(camFlipH));
  // Flip H again restores the exact baseline pixels.
  await openTransform();
  await page.getByRole('button', { name: 'Flip H', exact: true }).click();
  await sleep(800);
  const dFlipHBack = await pixelDiff(base, await shot('flipH-back'));
  check('B-08 Flip H toggle restores baseline pixels exactly', dFlipHBack.changed === 0,
    JSON.stringify({ diff: dFlipHBack, baseline: camBase, restored: await camera() }));
  await expectMarkers('B-10 markers back to baseline after Flip H toggle', { top: 'A', bottom: 'P', left: 'R', right: 'L' });

  // Flip V
  await openTransform();
  await page.getByRole('button', { name: 'Flip V', exact: true }).click();
  await sleep(800);
  const flipV = await shot('flipV');
  const dFlipV = await pixelDiff(base, flipV);
  check('B-08 Flip V changes rendered pixels', dFlipV.changed > 100, `${dFlipV.changed} px changed of ${dFlipV.total}`);
  await expectMarkers('B-10 Flip V swaps top/bottom only', { top: 'P', bottom: 'A', left: 'R', right: 'L' });
  const camFlipV = await camera();
  check('B-08 Flip V camera flipVertical=true', camFlipV?.flipVertical === true, JSON.stringify(camFlipV));

  // Rotate -90° from the flipped-V state: must NOT clear flipV (B-09).
  await openTransform();
  await page.getByRole('button', { name: '⟲ 90°', exact: true }).click();
  await sleep(800);
  const rotM90 = await shot('flipV-rotM90');
  const dRotM90 = await pixelDiff(flipV, rotM90);
  check('B-09 Rotate -90° changes rendered pixels (from flipped state)', dRotM90.changed > 100, `${dRotM90.changed} px changed vs Flip V shot`);
  const camRotM90 = await camera();
  check('B-09 Rotate -90° preserves flipVertical (was true, still true)', camRotM90?.flipVertical === true, JSON.stringify(camRotM90));
  check('B-09 Rotate -90° camera rotation is 270 (normalised)', camRotM90?.rotation === 270, JSON.stringify(camRotM90));
  await expectMarkers('B-10 Flip V + Rotate -90° markers compose', { top: 'L', bottom: 'R', left: 'P', right: 'A' });
  // Rotate +90° returns to the exact Flip V pixels.
  await openTransform();
  await page.getByRole('button', { name: '⟳ 90°', exact: true }).click();
  await sleep(800);
  const dRotBack = await pixelDiff(flipV, await shot('flipV-rotBack'));
  check('B-09 Rotate +90° restores the Flip V pixels exactly', dRotBack.changed === 0,
    JSON.stringify({ diff: dRotBack, flipped: camFlipV, restored: await camera() }));
  await expectMarkers('B-10 markers back to Flip V after Rotate +90°', { top: 'P', bottom: 'A', left: 'R', right: 'L' });
  // Clear Flip V: exact baseline again.
  await openTransform();
  await page.getByRole('button', { name: 'Flip V', exact: true }).click();
  await sleep(800);
  const dClearV = await pixelDiff(base, await shot('base-restored'));
  check('B-08 Flip V toggle restores baseline pixels exactly', dClearV.changed === 0, JSON.stringify(dClearV));

  // Rotate +90° from baseline, then +90° again (180°).
  await openTransform();
  await page.getByRole('button', { name: '⟳ 90°', exact: true }).click();
  await sleep(800);
  const dRot90 = await pixelDiff(base, await shot('rot90'));
  check('B-09 Rotate +90° changes rendered pixels', dRot90.changed > 100, `${dRot90.changed} px changed of ${dRot90.total}`);
  await expectMarkers('B-10 Rotate +90° markers (clockwise)', { top: 'R', bottom: 'L', left: 'P', right: 'A' });
  const camRot90 = await camera();
  check('B-09 Rotate +90° camera rotation is 90, flips false', camRot90?.rotation === 90 && !camRot90.flipHorizontal && !camRot90.flipVertical, JSON.stringify(camRot90));
  await openTransform();
  await page.getByRole('button', { name: '⟳ 90°', exact: true }).click();
  await sleep(800);
  await expectMarkers('B-10 Rotate 180° markers swap both axes', { top: 'P', bottom: 'A', left: 'L', right: 'R' });
  const camRot180 = await camera();
  check('B-09 Rotate 180° camera rotation is 180', camRot180?.rotation === 180, JSON.stringify(camRot180));
  // Two Rotate -90° steps return to the exact baseline.
  await openTransform();
  await page.getByRole('button', { name: '⟲ 90°', exact: true }).click();
  await sleep(500);
  await openTransform();
  await page.getByRole('button', { name: '⟲ 90°', exact: true }).click();
  await sleep(800);
  const dRotRestore = await pixelDiff(base, await shot('base-restored-2'));
  check('B-09 rotations restore baseline pixels exactly', dRotRestore.changed === 0, JSON.stringify(dRotRestore));

  // Invert control: proves the pixel-diff harness is sensitive.
  await openTransform();
  await page.getByRole('button', { name: 'Invert', exact: true }).click();
  await sleep(800);
  const dInvert = await pixelDiff(base, await shot('invert'));
  check('CONTROL Invert changes rendered pixels (harness sensitivity)', dInvert.changed > 100000, `${dInvert.changed} px changed (audit control: 384,360)`);
  await openTransform();
  await page.getByRole('button', { name: 'Invert', exact: true }).click();
  await sleep(800);
  const dInvertBack = await pixelDiff(base, await shot('invert-back'));
  check('CONTROL Invert toggle restores baseline pixels exactly', dInvertBack.changed === 0,
    JSON.stringify({ diff: dInvertBack, baseline: camBase, restored: await camera() }));

  // ---- Phase 2: B-11 full-slab AvgIP in MPR ------------------------------
  // NOTE: import MERGES studies now (B-02 fix), so the viewport keeps
  // showing the phantom study after import — the volume study must be
  // selected explicitly via its study header.
  await page.locator('input[type=file]').first().setInputFiles(VOLUME);
  try {
    // Wave 2 design pass: the topbar hint is now the study count
    // ("Viewer ready · 2 studies" — phantom + Phantom^Volume), not
    // 'Viewer ready · N file(s)'. Waiting for the 2-study text is the
    // same import-settled signal under the new hint.
    await page.getByText('Viewer ready · 2 studies').first().waitFor({ timeout: 60000 });
  } catch (e) {
    const body = (await page.locator('body').innerText().catch(() => '')) || '';
    console.log('VOLUME IMPORT DIAGNOSTIC — body text:', body.slice(0, 600).replace(/\n/g, ' | '));
    throw e;
  }
  await page.getByRole('button', { name: 'Phantom^Volume' }).first().click();
  // Selecting a study applies its hanging protocol: for this CT
  // volume study the protocol includes an MPR display set, so the
  // app may ALREADY be in MPR mode (no 'Slice 1 / 24' stack text,
  // no MPR button to click). Branch on whichever mode we land in.
  await page.locator('[data-mpr-phase], .viewport-grid').first().waitFor({ timeout: 60000 });
  await sleep(1000);
  let phase = await page.locator('[data-mpr-phase]').first().getAttribute('data-mpr-phase').catch(() => null);
  if (phase === null) {
    await page.getByRole('button', { name: 'MPR', exact: true }).click();
    await page.locator('[data-mpr-phase], .mpr-refusal').first().waitFor({ timeout: 60000 });
    await sleep(1500);
    phase = await page.locator('[data-mpr-phase]').first().getAttribute('data-mpr-phase').catch(() => null);
  } else {
    await sleep(1500);
  }
  if (phase === 'ready') {
    const crosshair = await page.locator('.mpr-crosshair').first().innerText().catch(() => '');
    check('B-11 MPR crosshair at sphere centre (0,0,0)', crosshair.includes('x=0.0, y=0.0, z=0.0'), crosshair.trim());
    const axialPane = page.locator('.mpr-pane').first();
    const setProjection = async (mode) => {
      await page.getByLabel('Axial projection').selectOption(mode);
      await sleep(800);
    };
    const setSlab = async (mm) => {
      await page.getByLabel('Axial slab thickness in mm').fill(String(mm));
      await sleep(800);
    };
    const paneText = async () => axialPane.innerText();
    await setProjection('avgip');
    await setSlab(24);
    const avgText = await paneText();
    check('B-11 full-slab AvgIP reads -40.5 HU (24 planes, slab -12.0–12.0 mm)', avgText.includes('AVGIP @ crosshair = -40.5 HU') && avgText.includes('(slab -12.0–12.0 mm, 24 planes)'), avgText.split('\n').filter((l) => l.includes('@ crosshair')).join(' | ') || 'no check line');
    check('B-11 axial pane labelled "AvgIP — 24 mm slab"', avgText.includes('AvgIP — 24 mm slab'), avgText.split('\n').slice(0, 4).join(' | '));
    await page.screenshot({ path: path.join(ARTIFACTS, 'flip-rotate-mpr-avgip.png') });
    await setProjection('mip');
    const mipText = await paneText();
    check('B-11 full-slab MIP reads 100.0 HU', mipText.includes('MIP @ crosshair = 100.0 HU'), mipText.split('\n').filter((l) => l.includes('@ crosshair')).join(' | ') || 'no check line');
    await setProjection('minip');
    const minText = await paneText();
    check('B-11 full-slab MinIP reads -1024.0 HU', minText.includes('MINIP @ crosshair = -1024.0 HU'), minText.split('\n').filter((l) => l.includes('@ crosshair')).join(' | ') || 'no check line');
    b11Verified = true;
    await page.screenshot({ path: path.join(ARTIFACTS, 'flip-rotate-mpr-minip.png') });
    await page.getByRole('button', { name: 'Back to stack view', exact: true }).click();
    await page.getByText('Slice 1 / 24').first().waitFor({ timeout: 15000 });
  } else {
    note('B-11 NOT_VERIFIED headless: MPR WebGL gate fired (phase=' + phase + ') — unit tests (mpr.test.ts full-slab -40.5 HU) are the evidence here', true, 'phase=' + phase);
  }

  // ---- Phase 3: GEO-05 oblique markers ------------------------------------
  // The oblique file belongs to the SAME study as the main phantom
  // (same Study UID, PatientName Phantom^Test) — it is a second
  // SERIES in that study, not a new study. Click its series item
  // (not a study header) to load it into the active viewport.
  await page.locator('input[type=file]').first().setInputFiles([OBLIQUE]);
  // Wave 2 design pass: the oblique file joins the EXISTING phantom
  // study (second series, not a new study), so the header hint stays
  // "Viewer ready · 2 studies" and cannot signal the import — wait
  // for the new series button itself, the same 60 s settle window.
  await page.getByRole('button', { name: /oblique\/anisotropic variant/ }).first().waitFor({ timeout: 60000 });
  await page.getByRole('button', { name: /oblique\/anisotropic variant/ }).first().click();
  await page.getByText('Slice 1 / 1').first().waitFor({ timeout: 60000 });
  await sleep(800);
  await expectMarkers('GEO-05 oblique IOP markers are combined, not L/R/R/L', { top: 'L/A', bottom: 'R/P', left: 'R/A', right: 'L/P' });

  const realConsoleErrors = consoleErrors.filter((t) => !t.includes('Invalid vr type'));
  check('zero page errors at end', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
  check('zero console errors at end (excl. known dicom-parser VR warning)', realConsoleErrors.length === 0, realConsoleErrors.join(' | ') || 'none');
} catch (err) {
  console.error('HARNESS ERROR:', err);
  results.push({ name: 'harness', ok: false, actual: String(err?.message ?? err) });
} finally {
  if (browser) await browser.close().catch(() => {});
  distServer.kill();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n==== ${results.length - failed.length}/${results.length} checks passed ====`);
console.log(`B-11 headless verification: ${b11Verified ? 'VERIFIED (full-slab AvgIP -40.5 HU in the UI)' : 'NOT_VERIFIED in this run (WebGL gate) — see mpr.test.ts unit evidence'}`);
if (failed.length) { console.log('FAILED:', failed.map((f) => f.name).join(', ')); process.exit(1); }
