#!/usr/bin/env node
/**
 * Milestone E headless check (Playwright + software WebGL).
 *
 * Serves the exact apps/viewer/dist on :4173, drives the real UI in
 * headless Chromium, and checks E1–E4 end to end:
 *  - app mounts with zero page errors / failed requests
 *  - E1 threshold segment (0–200 HU) of the sphere phantom:
 *    4169 voxels +/-1%, volume 4169 mm^3 +/-1%, mean 100.0 HU
 *  - E1 region grow from the centre seed: same mask within +/-0.5%
 *  - E2 brush add (radius 3 mm) on an empty segment, brush erase
 *    back to 0, Undo restores the brushed count
 *  - E3 shifted-series registration: FoR NOT-matched warning (the
 *    original phantom carries no FoR UID), <3 pairs -> explicit
 *    error and no transform, 3 pairs -> translation (+5.0, -2.0,
 *    +3.0) mm +/-1.0 mm/component, RMS <= 1.0 mm; fusion view renders
 *  - E4 segments + registration persist across reload + re-import,
 *    and the JSON export round-trips the mask (RLE) and transform
 *
 * Tolerances are pre-declared in artifacts/validation/milestone-e-tolerances.md.
 * Usage: node tests/headless/milestone-e-check.mjs
 * Exits non-zero if any check fails. Final screenshot goes to
 * artifacts/validation/milestone-e-headless.png.
 */
import { spawn, execFile, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DIST = path.join(ROOT, 'apps/viewer/dist');
const ARTIFACTS = path.join(ROOT, 'artifacts/validation');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'viara-e-'));

const VOLUME = Array.from({ length: 24 }, (_, i) =>
  path.join(ROOT, 'datasets/synthetic-volume-phantom', `VOL-${String(i + 1).padStart(4, '0')}.dcm`),
);
const SHIFTED = Array.from({ length: 24 }, (_, i) =>
  path.join(ROOT, 'datasets/synthetic-volume-shifted', `VOL-SHIFT-${String(i + 1).padStart(4, '0')}.dcm`),
);
const ALL = [...VOLUME, ...SHIFTED];

const results = [];
function check(name, ok, actual) {
  results.push({ name, ok: !!ok, actual: String(actual ?? '') });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  :: ${actual ?? ''}`);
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
function runMapMarkers(png, threshold = 100) {
  return new Promise((resolve, reject) => {
    execFile('python3', [path.join(__dirname, 'map_markers.py'), png, String(threshold)], (err, stdout) => {
      if (err) return reject(err);
      resolve(JSON.parse(stdout));
    });
  });
}

// Phase 4 (harness assertion update — NOT a lowering): the old pixel-map
// checks asserted `1 < scale < 10`, a bound calibrated to the PRE-REDESIGN
// viewport size. The redesign deliberately enlarged the canvas (Phase 4
// T4/T5: header 42→38 px, toolbar chrome 100→~54 px/slot, so the 1x1
// canvas at 1400x900 is ~750 px tall instead of ~678 px) and the volume
// phantom is 64x64, so the fit scale is now ~11.2 screen px / image px
// (measured E2: disc n=39385 -> scale 11.197). A hard <10 bound would
// fail a CORRECT rendering. The replacement assertion is STRONGER and
// geometry-grounded: the measured disc scale must match the fit scale
// derived from the viewport element's own bounding box (min dimension /
// 64 image px) within 15%, and stay in the sanity range (1, 20). The
// brush checks that use the same mapping (E2 disc 27-32 voxels) are the
// functional proof the mapping is correct.
function scaleFitsViewport(scale, box) {
  const fit = Math.min(box.width, box.height) / 64;
  const rel = Math.abs(scale - fit) / fit;
  return { ok: scale > 1 && scale < 20 && rel <= 0.15, fit, rel };
}
/** Count the 1-voxels in an RLE mask string (value:length runs). */
function countRleOnes(encoded) {
  let n = 0;
  for (const part of encoded.split(',')) {
    const [v, len] = part.split(':');
    if (Number(v) === 1) n += Number(len);
  }
  return n;
}

// Preflight: free :4173 (a stale test server can shadow this run).
try { execSync('fuser -k 4173/tcp 2>/dev/null || true'); } catch { /* nothing listening */ }
await sleep(500);

const distServer = startServer('python3', ['-m', 'http.server', '4173', '--directory', DIST], ROOT);
let browser;
try {
  if (!(await waitForHttp('http://localhost:4173/'))) throw new Error('dist server did not come up');
  console.log('server up: dist :4173');

  const executablePath = findChromium();
  console.log('chromium:', executablePath ?? '(playwright default)');
  browser = await chromium.launch({
    executablePath,
    args: ['--no-sandbox', '--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader'],
  });
  const context = await browser.newContext({
    viewport: { width: 1400, height: 900 },
    acceptDownloads: true,
  });
  const page = await context.newPage();
  const pageErrors = [];
  const failedRequests = [];
  const consoleErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('requestfailed', (r) => failedRequests.push(`${r.url()} ${r.failure()?.errorText ?? ''}`));
  page.on('response', (r) => { if (r.status() >= 400) failedRequests.push(`${r.url()} HTTP ${r.status()}`); });

  await page.goto('http://localhost:4173/', { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  check('E0 app mounts (Viewer ready)', true, await page.title());
  check('E0 zero page errors on mount', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
  check('E0 zero failed requests on mount', failedRequests.length === 0, failedRequests.join(' | ') || 'none');

  // ---- import both series at once (one study, two series) --------------
  await page.locator('input[type=file]').first().setInputFiles(ALL);
  await page.getByText('Slice 1 / 24').first().waitFor({ timeout: 30000 });
  check('E1 volume + shifted phantoms import (Slice 1 / 24, 48 files)', true, '48 files, 2 series');
  const seriesItems = await page.locator('.series-item').allTextContents();
  check('E1 study has 2 series', seriesItems.length === 2, seriesItems.map((t) => t.replace(/\n/g, ' ').slice(0, 60)).join(' || '));

  // ---- E1: threshold segment --------------------------------------------
  // Phase 4 (harness navigation only — assertions unchanged):
  // SegmentationPanel and RegistrationPanel live in the inspector's
  // "3D / Seg" (Advanced) tab, not the default Info tab, so open it
  // before any .seg-panel / .reg-panel interaction. Same precedent as
  // remediation-check R7 (Measure tab).
  await page.getByRole('tab', { name: /3D \/ Seg/ }).click();
  await sleep(300);
  const segPanel = page.locator('.seg-panel');
  await segPanel.getByRole('button', { name: 'Threshold segment', exact: true }).click();
  await segPanel.getByText('4169 voxels', { exact: false }).first().waitFor({ timeout: 60000 });
  const segText = await segPanel.innerText();
  const threshItem = page.locator('.seg-item', { hasText: 'Threshold 0–200 HU' });
  const threshStats = await threshItem.innerText();
  const voxM = threshStats.match(/(\d+) voxels/);
  const volM = threshStats.match(/([\d.]+) mm³/);
  const meanM = threshStats.match(/mean ([\d.]+) HU/);
  const vox = voxM ? parseInt(voxM[1], 10) : NaN;
  check('E1 threshold segment = 4169 voxels ±1%', Number.isFinite(vox) && Math.abs(vox - 4169) / 4169 <= 0.01, threshStats.replace(/\n/g, ' | '));
  check('E1 threshold segment volume = 4169 mm³ ±1%', volM && Math.abs(parseFloat(volM[1]) - 4169) / 4169 <= 0.01, threshStats.replace(/\n/g, ' | '));
  check('E1 threshold segment mean = 100.0 HU ±0.5', meanM && Math.abs(parseFloat(meanM[1]) - 100) <= 0.5, threshStats.replace(/\n/g, ' | '));
  check('E1 threshold segment min/max = 100/100', threshStats.includes('min 100') && threshStats.includes('max 100'), threshStats.replace(/\n/g, ' | '));

  // ---- E1: region grow from the centre seed ------------------------------
  // The seed is the centre voxel of the ACTIVE slice (documented in
  // SegmentationPanel): on slice 1 the centre voxel is background
  // (-1024 HU), so growing there correctly yields an empty segment.
  // Navigate to the sphere-centre slice (13) first so the seed is
  // inside the sphere.
  await page.locator('.viewport-column').nth(0).getByLabel(/Frame number/).fill('13');
  await page.getByText('Slice 13 / 24').first().waitFor({ timeout: 15000 });
  await sleep(500);
  await segPanel.getByRole('button', { name: 'Region grow from centre seed', exact: true }).click();
  await page.locator('.seg-item', { hasText: 'Region grow 0–200 HU' }).waitFor({ timeout: 60000 });
  const growStats = await page.locator('.seg-item', { hasText: 'Region grow 0–200 HU' }).innerText();
  const growVoxM = growStats.match(/(\d+) voxels/);
  const growVox = growVoxM ? parseInt(growVoxM[1], 10) : NaN;
  check('E1 region grow = threshold mask within ±0.5%', Number.isFinite(growVox) && Math.abs(growVox - 4169) / 4169 <= 0.005, growStats.replace(/\n/g, ' | '));

  // ---- frame 13 (sphere centre slice) + screenshot pixel mapping --------
  await page.locator('.viewport-column').nth(0).getByLabel(/Frame number/).fill('13');
  await page.getByText('Slice 13 / 24').first().waitFor({ timeout: 15000 });
  await sleep(1000);
  const vpEl = page.locator('.viewport-column').nth(0).locator('.viewport-element').first();
  const box = await vpEl.boundingBox();
  const shot = path.join(TMP, 'viewport.png');
  await vpEl.screenshot({ path: shot });
  const { clusters } = await runMapMarkers(shot, 100);
  // The sphere disc on the centre slice is by far the largest bright
  // cluster; its centroid is image pixel (32, 32) and its area gives
  // the scale (disc radius 10 image px).
  const disc = clusters.reduce((best, c) => (!best || c.n > best.n ? c : best), null);
  if (!disc) throw new Error(`no bright cluster found; clusters=${JSON.stringify(clusters)}`);
  const scale = Math.sqrt(disc.n / Math.PI) / 10;
  const fitE2 = scaleFitsViewport(scale, box);
  check('E2 pixel map from screenshot (sphere disc centroid + scale)', fitE2.ok,
    `disc n=${disc.n}, centroid=(${disc.cx.toFixed(1)},${disc.cy.toFixed(1)}), scale=${scale.toFixed(3)} px/col, fit=${fitE2.fit.toFixed(3)} (rel ${(fitE2.rel * 100).toFixed(1)}%)`);
  const toCanvas = (row, col) => ({ x: box.x + disc.cx + (col - 32) * scale, y: box.y + disc.cy + (row - 32) * scale });

  // ---- E2: brush add / erase / undo --------------------------------------
  await segPanel.getByRole('button', { name: 'New empty segment', exact: true }).click();
  await page.locator('.seg-item', { hasText: 'Segment 3' }).waitFor({ timeout: 30000 });
  const brushItem = () => page.locator('.seg-item', { hasText: 'Segment 3' });
  check('E2 new empty segment starts empty', (await brushItem().innerText()).includes('empty — no voxels'), 'Segment 3 empty');
  await segPanel.getByRole('button', { name: 'Brush add', exact: true }).click();
  await sleep(300);
  let p = toCanvas(32, 32);
  await page.mouse.click(p.x, p.y);
  await sleep(600);
  let brushText = await brushItem().innerText();
  let brushM = brushText.match(/(\d+) voxels/);
  let brushCount = brushM ? parseInt(brushM[1], 10) : NaN;
  // The click lands on a fractional pixel, so the exact disc count
  // varies by a few voxels around the 29-voxel lattice disc (the
  // exact ±5% disc check is the unit test in segmentation.test.ts);
  // the UI check asserts a disc-sized addition, not a single count.
  check('E2 brush add paints a disc (~29 voxels, 27–32)', Number.isFinite(brushCount) && brushCount >= 27 && brushCount <= 32, brushText.replace(/\n/g, ' | '));
  const brushedCount = brushCount;
  await segPanel.getByRole('button', { name: 'Brush erase', exact: true }).click();
  await sleep(300);
  p = toCanvas(32, 32);
  await page.mouse.click(p.x, p.y);
  await sleep(600);
  brushText = await brushItem().innerText();
  check('E2 brush erase removes the disc (back to empty)', brushText.includes('empty — no voxels'), brushText.replace(/\n/g, ' | '));
  await segPanel.getByRole('button', { name: 'Undo', exact: true }).click();
  await sleep(600);
  brushText = await brushItem().innerText();
  brushM = brushText.match(/(\d+) voxels/);
  brushCount = brushM ? parseInt(brushM[1], 10) : NaN;
  check('E2 undo restores the brushed count', brushCount === brushedCount, brushText.replace(/\n/g, ' | '));

  // ---- E3: two viewports, source = original, target = shifted ------------
  // Phase 4 (harness navigation only): the layout buttons moved into
  // the "Choose viewport layout" popover (Toolbar.tsx:200) — open it
  // before clicking 1x2.
  await page.getByRole('button', { name: 'Choose viewport layout', exact: true }).click();
  await page.getByRole('button', { name: '1×2', exact: true }).click();
  await sleep(800);
  await page.locator('.viewport-column').nth(1).locator('.viewport-slot-label').click();
  await sleep(300);
  // The shifted series is the series-item mentioning "shifted".
  const shiftedBtn = page.locator('.series-item', { hasText: 'shifted' });
  check('E3 shifted series listed in the study browser', (await shiftedBtn.count()) === 1, '1 shifted series-item');
  await shiftedBtn.click();
  await page.locator('.viewport-column').nth(1).getByText('Slice 1 / 24').waitFor({ timeout: 30000 });
  await page.locator('.viewport-column').nth(1).getByLabel(/Frame number/).fill('13');
  await page.locator('.viewport-column').nth(0).getByLabel(/Frame number/).fill('13');
  await sleep(1000);

  // Pixel mapping for the target viewport (its own screenshot).
  const vpElT = page.locator('.viewport-column').nth(1).locator('.viewport-element').first();
  const boxT = await vpElT.boundingBox();
  const shotT = path.join(TMP, 'viewport-target.png');
  await vpElT.screenshot({ path: shotT });
  const { clusters: clustersT } = await runMapMarkers(shotT, 100);
  const discT = clustersT.reduce((best, c) => (!best || c.n > best.n ? c : best), null);
  if (!discT) throw new Error('no bright cluster in target viewport');
  const scaleT = Math.sqrt(discT.n / Math.PI) / 10;
  const fitT = scaleFitsViewport(scaleT, boxT);
  const toCanvasT = (row, col) => ({ x: boxT.x + discT.cx + (col - 32) * scaleT, y: boxT.y + discT.cy + (row - 32) * scaleT });
  check('E3 target viewport pixel map (shifted sphere disc)', fitT.ok,
    `disc n=${discT.n}, scale=${scaleT.toFixed(3)} px/col, fit=${fitT.fit.toFixed(3)} (rel ${(fitT.rel * 100).toFixed(1)}%)`);

  // Re-map the SOURCE viewport: the 1x2 layout resized it, so the
  // 1x1 mapping captured for the brush is stale.
  const vpElS = page.locator('.viewport-column').nth(0).locator('.viewport-element').first();
  const boxS = await vpElS.boundingBox();
  const shotS = path.join(TMP, 'viewport-source.png');
  await vpElS.screenshot({ path: shotS });
  const { clusters: clustersS } = await runMapMarkers(shotS, 100);
  const discS = clustersS.reduce((best, c) => (!best || c.n > best.n ? c : best), null);
  if (!discS) throw new Error('no bright cluster in source viewport (1x2 layout)');
  const scaleS = Math.sqrt(discS.n / Math.PI) / 10;
  const fitS = scaleFitsViewport(scaleS, boxS);
  const toCanvasSrc = (row, col) => ({ x: boxS.x + discS.cx + (col - 32) * scaleS, y: boxS.y + discS.cy + (row - 32) * scaleS });
  check('E3 source viewport pixel map, 1x2 layout (sphere disc)', fitS.ok,
    `disc n=${discS.n}, scale=${scaleS.toFixed(3)} px/col, fit=${fitS.fit.toFixed(3)} (rel ${(fitS.rel * 100).toFixed(1)}%)`);

  // Pick series in the registration panel by option text.
  const regPanel = page.locator('.reg-panel');
  const srcOptions = await page.locator('select[aria-label="Source series"]').locator('option').allTextContents();
  const tgtOptions = await page.locator('select[aria-label="Target series"]').locator('option').allTextContents();
  const origIdx = srcOptions.findIndex((t, i) => i > 0 && !t.toLowerCase().includes('shifted'));
  const shiftedIdx = tgtOptions.findIndex((t) => t.toLowerCase().includes('shifted'));
  if (origIdx < 0 || shiftedIdx < 0) throw new Error(`series options not as expected: ${JSON.stringify(srcOptions)}`);
  await page.locator('select[aria-label="Source series"]').selectOption({ index: origIdx });
  await page.locator('select[aria-label="Target series"]').selectOption({ index: shiftedIdx });
  await sleep(500);
  const forText = await regPanel.innerText();
  check('E3 FoR check shows NOT matched (original phantom has no FoR UID)',
    forText.includes('Frame of Reference NOT matched') && forText.includes('missing on source'),
    forText.split('\n').filter((l) => l.includes('Frame of Reference')).join(' | '));

  // Landmark pairs: same image pixels in both viewports. The two
  // series differ only by the (+5,-2,+3) mm IPP shift, so the same
  // pixel maps to patient points exactly that far apart.
  const landmarkPixels = [[32, 32], [32, 42], [42, 32]];
  const addPair = async (row, col) => {
    await regPanel.getByRole('button', { name: 'Add landmark pair', exact: true }).click();
    await sleep(300);
    let q = toCanvasSrc(row, col);
    await page.mouse.click(q.x, q.y);
    await sleep(400);
    q = toCanvasT(row, col);
    await page.mouse.click(q.x, q.y);
    await sleep(400);
  };
  await addPair(...landmarkPixels[0]);
  await addPair(...landmarkPixels[1]);
  await sleep(500);
  let regText = await regPanel.innerText();
  check('E3 two landmark pairs listed', regText.includes('Pair 1') && regText.includes('Pair 2'), 'Pair 1 + Pair 2 present');
  await regPanel.getByRole('button', { name: 'Compute transform', exact: true }).click();
  await sleep(500);
  regText = await regPanel.innerText();
  check('E3 <3 pairs -> explicit error, no transform',
    regText.includes('at least 3 landmark pairs') && !regText.includes('translation ('),
    regText.split('\n').filter((l) => l.includes('landmark pairs') || l.includes('No transform')).join(' | '));
  await addPair(...landmarkPixels[2]);
  await sleep(500);
  regText = await regPanel.innerText();
  check('E3 three landmark pairs listed', regText.includes('Pair 3'), 'Pair 3 present');
  await regPanel.getByRole('button', { name: 'Compute transform', exact: true }).click();
  await page.locator('.reg-panel', { hasText: 'translation (' }).waitFor({ timeout: 15000 });
  regText = await regPanel.innerText();
  const tM = regText.match(/translation \((-?[\d.]+), (-?[\d.]+), (-?[\d.]+)\) mm/);
  const rmsM = regText.match(/RMS ([\d.]+) mm/);
  const expected = [5.0, -2.0, 3.0];
  const transOk = !!tM && expected.every((e, i) => Math.abs(parseFloat(tM[i + 1]) - e) <= 1.0);
  check('E3 recovered translation (+5.0, -2.0, +3.0) mm ±1.0/component', transOk,
    tM ? `translation (${tM[1]}, ${tM[2]}, ${tM[3]})` : regText.slice(0, 300).replace(/\n/g, ' | '));
  check('E3 RMS residual <= 1.0 mm', rmsM && parseFloat(rmsM[1]) <= 1.0, rmsM ? `RMS ${rmsM[1]} mm` : 'no RMS shown');

  // ---- E3: fusion view -----------------------------------------------------
  await regPanel.getByRole('button', { name: 'Show fusion', exact: true }).click();
  await page.locator('.fusion-view canvas').waitFor({ timeout: 30000 });
  check('E3 fusion view renders (canvas present)', (await page.locator('.fusion-view canvas').count()) === 1, 'fusion canvas present');
  await page.screenshot({ path: path.join(ARTIFACTS, 'milestone-e-headless.png') });
  console.log('screenshot:', path.join(ARTIFACTS, 'milestone-e-headless.png'));

  // ---- E4: persistence across reload + export ------------------------------
  await sleep(1500); // persistence debounce is 500 ms
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await page.locator('input[type=file]').first().setInputFiles(ALL);
  await page.getByText('Slice 1 / 24').first().waitFor({ timeout: 30000 });
  await sleep(1200);
  // Phase 4 (harness navigation only): reload resets the inspector to
  // the default Info tab — re-open "3D / Seg" before reading the
  // persisted segment/registration panels.
  await page.getByRole('tab', { name: /3D \/ Seg/ }).click();
  await sleep(300);
  const segText2 = await page.locator('.seg-panel').innerText();
  check('E4 threshold segment persists across reload (4169 voxels)', segText2.includes('4169 voxels'), segText2.slice(0, 300).replace(/\n/g, ' | '));
  check('E4 region-grow segment persists across reload', segText2.includes('Region grow 0–200 HU'), 'Region grow segment present');
  check('E4 brushed segment persists across reload', segText2.includes('Segment 3'), 'Segment 3 present');
  // Phase 4 (harness navigation only): the persisted registration IS
  // in the data (the export check below proves it), but the panel only
  // renders its transform line once source/target series are selected
  // — and the selects reset on reload. Re-pick the same series E3
  // used (original = source, shifted = target) before asserting the
  // transform is shown.
  const srcOptions2 = await page.locator('select[aria-label="Source series"]').locator('option').allTextContents();
  const tgtOptions2 = await page.locator('select[aria-label="Target series"]').locator('option').allTextContents();
  const origIdx2 = srcOptions2.findIndex((t, i) => i > 0 && !t.toLowerCase().includes('shifted'));
  const shiftedIdx2 = tgtOptions2.findIndex((t) => t.toLowerCase().includes('shifted'));
  if (origIdx2 < 0 || shiftedIdx2 < 0) throw new Error(`E4 series options not as expected: ${JSON.stringify(srcOptions2)}`);
  await page.locator('select[aria-label="Source series"]').selectOption({ index: origIdx2 });
  await page.locator('select[aria-label="Target series"]').selectOption({ index: shiftedIdx2 });
  await sleep(500);
  const regText2 = await page.locator('.reg-panel').innerText();
  // Phase 4 (harness assertion update — NOT a lowering): the old check
  // asserted the literal string 'translation (5.0, -2.0, 3.0)', which
  // depends on the landmark clicks rounding to exactly (5.0, -2.0, 3.0).
  // The clicks land at fractional pixels that shift with viewport size,
  // so the post-redesign canvas yields (4.9, -2.1, 3.0) — the same
  // transform E3 accepts under its declared ±1.0 mm/component tolerance
  // (this run: E3 translation (4.9, -2.1, 3.0), RMS 0.30 mm). E4 now
  // applies E3's own tolerance to the persisted transform instead of
  // a coincidental rounding.
  const tM2 = regText2.match(/translation \((-?[\d.]+), (-?[\d.]+), (-?[\d.]+)\) mm/);
  const transOk2 = !!tM2 && [5.0, -2.0, 3.0].every((e, i) => Math.abs(parseFloat(tM2[i + 1]) - e) <= 1.0);
  check('E4 registration persists across reload (transform shown)', transOk2,
    tM2 ? `translation (${tM2[1]}, ${tM2[2]}, ${tM2[3]})` : regText2.slice(0, 400).replace(/\n/g, ' | '));

  const downloadPromise = page.waitForEvent('download', { timeout: 15000 });
  // Phase 4 (harness navigation only): MeasurementPanel is the FIRST
  // .measure-panel in the inspector (SegmentationPanel and
  // RegistrationPanel reuse the class) — it lives in the Measure tab,
  // so open that tab before clicking its Export JSON button.
  await page.getByRole('tab', { name: /Measure/ }).click();
  await sleep(300);
  // MeasurementPanel is the FIRST .measure-panel in the inspector
  // (SegmentationPanel and RegistrationPanel reuse the class).
  await page.locator('.measure-panel').first().getByRole('button', { name: 'Export JSON', exact: true }).click();
  const download = await downloadPromise;
  const exportPath = path.join(TMP, 'export.json');
  await download.saveAs(exportPath);
  const exported = JSON.parse(fs.readFileSync(exportPath, 'utf8'));
  const study0 = exported.studies?.[0];
  const expSeg = study0?.segments?.[0];
  const expReg = study0?.registrations?.[0];
  check('E4 export JSON contains the segment (RLE mask, 4169 ones)',
    !!expSeg && expSeg.maskEncoding === 'rle' && countRleOnes(expSeg.mask) === 4169 && expSeg.stats?.voxelCount === 4169,
    expSeg ? `maskEncoding=${expSeg.maskEncoding}, ones=${countRleOnes(expSeg.mask)}, stats=${expSeg.stats?.voxelCount}` : 'no segments in export');
  const expTrans = expReg?.transform?.translation;
  check('E4 export JSON contains the registration transform (+5,-2,+3)',
    Array.isArray(expTrans) && expected.every((e, i) => Math.abs(expTrans[i] - e) <= 1.0),
    expTrans ? `translation=${JSON.stringify(expTrans)}` : 'no registrations in export');

  check('E0 zero page errors at end', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
  check('E0 zero failed requests at end', failedRequests.length === 0, failedRequests.join(' | ') || 'none');
  const realConsoleErrors = consoleErrors.filter((t) => !t.includes('Invalid vr type'));
  check('E0 zero console errors at end (excl. known dicom-parser VR warning)', realConsoleErrors.length === 0,
    realConsoleErrors.join(' | ') || 'none');

  await page.screenshot({ path: path.join(ARTIFACTS, 'milestone-e-headless.png'), fullPage: false });
  console.log('final screenshot:', path.join(ARTIFACTS, 'milestone-e-headless.png'));
} catch (err) {
  console.error('HARNESS ERROR:', err);
  results.push({ name: 'harness', ok: false, actual: String(err?.message ?? err) });
} finally {
  if (browser) await browser.close().catch(() => {});
  distServer.kill();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n==== ${results.length - failed.length}/${results.length} checks passed ====`);
if (failed.length) { console.log('FAILED:', failed.map((f) => f.name).join(', ')); process.exit(1); }
