#!/usr/bin/env node
/**
 * INDEPENDENT browser audit (workstream B) — written from scratch by the
 * auditor. Does NOT reuse tests/headless/milestone-*-check.mjs; it drives
 * the same production dist through the real UI and compares what the app
 * shows against the auditor's own pydicom ground truth
 * (audit_decode.py, 82/82 PASS).
 *
 * Serves apps/viewer/dist over HTTP (never file://), headless Chromium
 * (Chrome for Testing, SwiftShader), fresh profile per run.
 *
 * Usage: node tests/headless/independent-audit/audit_browser.mjs
 * Output: JSON log + screenshots in artifacts/validation/independent-audit/
 * Exit 0 = audit ran to completion (individual checks may FAIL — see log).
 */
import { spawn, execFile, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../..');
const DIST = path.join(ROOT, 'apps/viewer/dist');
const DS = path.join(ROOT, 'datasets');
const ADV = path.join(__dirname, 'adversarial');
const OUT = path.join(ROOT, 'artifacts/validation/independent-audit');
fs.mkdirSync(OUT, { recursive: true });
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'viara-audit-'));
const PROFILE = path.join(TMP, 'profile');

const results = [];
function check(id, name, ok, actual) {
  results.push({ id, name, ok: !!ok, actual: String(actual ?? '') });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${id} ${name}  :: ${actual ?? ''}`);
}
function note(id, name, actual) {
  results.push({ id, name, ok: null, actual: String(actual ?? '') });
  console.log(`NOTE  ${id} ${name}  :: ${actual ?? ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function startServer(cmd, args, cwd) {
  const child = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', () => {}); child.stderr.on('data', () => {});
  return child;
}
async function waitForHttp(url, tries = 40) {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(url); if (r.ok) return true; } catch { /* retry */ }
    await sleep(500);
  }
  return false;
}
function findChromium() {
  const cands = [
    path.join(os.homedir(), '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome'),
    path.join(os.homedir(), '.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'),
  ];
  for (const c of cands) if (fs.existsSync(c)) return c;
  return undefined;
}
function mapBright(png, threshold = 100, minPx = 3) {
  return new Promise((resolve, reject) => {
    execFile('python3', [path.join(__dirname, 'map_bright.py'), png, String(threshold), String(minPx)],
      (err, stdout) => (err ? reject(err) : resolve(JSON.parse(stdout))));
  });
}
const PHANTOM = [1, 2, 3, 4, 5].map((n) => path.join(DS, 'synthetic-ct-phantom', `IM-000${n}.dcm`));
const PHANTOM_SHUFFLED = [PHANTOM[2], PHANTOM[0], PHANTOM[4], PHANTOM[1], PHANTOM[3]];
const OBLIQUE = path.join(DS, 'synthetic-ct-oblique/OBL-0001.dcm');
const ROI_FILE = path.join(DS, 'synthetic-roi-phantom/ROI-0001.dcm');
const VOLUME = Array.from({ length: 24 }, (_, i) => path.join(DS, 'synthetic-volume-phantom', `VOL-${String(i + 1).padStart(4, '0')}.dcm`));
const BAD = {
  'bad-spacing': { files: [1, 2, 3, 4, 5].map((n) => path.join(DS, `synthetic-volume-bad-geometry/bad-spacing/BAD-SPACING-000${n}.dcm`)), code: 'non-uniform-spacing' },
  'bad-gap': { files: [1, 2, 3, 4, 5].map((n) => path.join(DS, `synthetic-volume-bad-geometry/bad-gap/BAD-GAP-000${n}.dcm`)), code: 'slice-gap' },
  'bad-iop': { files: [1, 2, 3, 4, 5].map((n) => path.join(DS, `synthetic-volume-bad-geometry/bad-iop/BAD-IOP-000${n}.dcm`)), code: 'inconsistent-orientation' },
  'bad-duplicate': { files: [1, 2, 3, 4, 5].map((n) => path.join(DS, `synthetic-volume-bad-geometry/bad-duplicate/BAD-DUPLICATE-000${n}.dcm`)), code: 'duplicate-slice' },
  'bad-missing': { files: [1, 2, 3, 4, 5].map((n) => path.join(DS, `synthetic-volume-bad-geometry/bad-missing/BAD-MISSING-000${n}.dcm`)), code: 'missing-geometry' },
  'bad-dims': { files: [1, 2, 3, 4, 5].map((n) => path.join(ADV, `ADV-bad-dims-${n}.dcm`)), code: 'inconsistent-dimensions' },
  'bad-spacing2': { files: [1, 2, 3, 4, 5].map((n) => path.join(ADV, `ADV-bad-spacing2-${n}.dcm`)), code: 'inconsistent-pixel-spacing' },
  'bad-rescale': { files: [1, 2, 3, 4, 5].map((n) => path.join(ADV, `ADV-bad-rescale-${n}.dcm`)), code: 'inconsistent-rescale' },
};

try { execSync('fuser -k 4173/tcp 2>/dev/null || true'); } catch { /* none */ }
await sleep(500);
const distServer = startServer('python3', ['-m', 'http.server', '4173', '--directory', DIST], ROOT);
let browser;
const pageErrors = [], consoleErrors = [], failedRequests = [];
try {
  if (!(await waitForHttp('http://localhost:4173/'))) throw new Error('dist server did not come up');
  browser = await chromium.launch({
    executablePath: findChromium(),
    args: ['--no-sandbox', '--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader'],
  });
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('requestfailed', (r) => failedRequests.push(`${r.url()} ${r.failure()?.errorText ?? ''}`));
  page.on('response', (r) => { if (r.status() >= 400) failedRequests.push(`${r.url()} HTTP ${r.status()}`); });

  const readout = () => page.locator('.measure-readout').first().innerText();
  const markersText = async () => {
    const els = await page.locator('.orientation-marker').allInnerTexts();
    return els.join('/');
  };
  const importFiles = async (files, sliceLabel) => {
    await page.locator('input[type=file]').first().setInputFiles(files);
    if (sliceLabel) await page.getByText(sliceLabel).first().waitFor({ timeout: 30000 });
    await sleep(800);
  };

  // ---- 0. mount -------------------------------------------------------
  await page.goto('http://localhost:4173/', { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  check('DIC-10', 'app mounts (Viewer ready)', true, await page.title());
  check('DIC-10', 'zero page errors on mount', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
  check('DIC-10', 'zero failed requests on mount', failedRequests.length === 0, failedRequests.join(' | ') || 'none');

  // ---- 1. shuffled import: stack order must come from geometry -------
  await importFiles(PHANTOM_SHUFFLED, 'Slice 1 / 5');
  await page.locator('input[aria-label^="Frame number"]').first().fill('3');
  await page.getByText('Slice 3 / 5').first().waitFor({ timeout: 15000 });
  await sleep(800);
  const el = page.locator('.viewport-element').first();
  const box = await el.boundingBox();
  const shot1 = path.join(TMP, 'phantom-slice3.png');
  await el.screenshot({ path: shot1 });
  const { clusters } = await mapBright(shot1, 100);
  // A/B/C triplet: A,B share a row, B 100 px right of A; C 50 px above A.
  let best = null;
  for (let i = 0; i < clusters.length; i++) for (let j = 0; j < clusters.length; j++) {
    if (i === j) continue;
    const a = clusters[i], b = clusters[j];
    if (Math.abs(a.cy - b.cy) > 3 || b.cx <= a.cx) continue;
    const scale = (b.cx - a.cx) / 100;
    if (scale < 1 || scale > 4) continue;
    const predC = { x: a.cx, y: a.cy - 50 * scale };
    const c = clusters.find((k) => k !== a && k !== b && Math.hypot(k.cx - predC.x, k.cy - predC.y) < 8);
    if (!c) continue;
    const score = Math.min(a.n, b.n, c.n);
    if (!best || score > best.score) best = { score, a, b, c, scale };
  }
  check('GEO-01', 'shuffled import: frame 3 is the z=0 marker slice (geometry sort)',
    !!best, best ? `scale=${best.scale.toFixed(3)} A=(${best.a.cx.toFixed(1)},${best.a.cy.toFixed(1)})` : `no triplet; clusters=${JSON.stringify(clusters.slice(0, 6))}`);
  if (!best) throw new Error('marker triplet not found — cannot drive click tools');
  const { a: A, b: B, c: C, scale } = best;
  const offX = A.cx - 78 * scale, offY = A.cy - 128 * scale;
  const toCanvas = (row, col) => ({ x: box.x + offX + col * scale, y: box.y + offY + row * scale });

  // ---- 2. distance + angle (real clicks) ------------------------------
  await page.getByRole('button', { name: 'Measure', exact: true }).click();
  let p = toCanvas(128, 78); await page.mouse.click(p.x, p.y);
  p = toCanvas(128, 178); await page.mouse.click(p.x, p.y);
  await sleep(400);
  let text = await readout();
  check('GEO-02', 'distance A->B reads 50.0 mm (tol ±0.5)', text.includes('50.0 mm'), text.trim());
  await page.getByRole('button', { name: 'Angle', exact: true }).click();
  p = toCanvas(128, 78); await page.mouse.click(p.x, p.y);
  p = toCanvas(128, 178); await page.mouse.click(p.x, p.y);
  p = toCanvas(78, 78); await page.mouse.click(p.x, p.y);
  await sleep(400);
  text = await readout();
  check('GEO-03', 'angle at A reads 90.0 deg (tol ±0.5)', text.includes('90.0'), text.trim());

  // ---- 3. orientation markers: baseline, flip H/V, rotate -------------
  const mBase = await markersText();
  check('GEO-04', 'axial IOP markers top/bottom/left/right = A/P/R/L',
    mBase === 'A/P/R/L', mBase);
  await page.getByRole('button', { name: 'Flip H', exact: true }).click();
  await sleep(600);
  const mFlipH = await markersText();
  const shotFlip = path.join(TMP, 'phantom-flipH.png');
  await el.screenshot({ path: shotFlip });
  const flipClusters = (await mapBright(shotFlip, 100)).clusters;
  // After a true horizontal flip, marker A (left) and B (right) swap sides.
  // Find the two large clusters sharing a row (the A/B row) in the flipped shot.
  let flipSwap = null;
  for (let i = 0; i < flipClusters.length; i++) for (let j = 0; j < flipClusters.length; j++) {
    if (i === j) continue;
    const a = flipClusters[i], b = flipClusters[j];
    if (Math.abs(a.cy - b.cy) > 3 || a.n < 15 || b.n < 15) continue;
    flipSwap = { leftX: Math.min(a.cx, b.cx), rightX: Math.max(a.cx, b.cx), pair: [a, b] };
  }
  // Baseline: A is the LEFT cluster (cx smaller), B the RIGHT. After Flip H
  // the bright disk that was at A's screen spot must now be at B's spot.
  // We cannot tell A from B by brightness (identical), so instead verify the
  // image actually mirrored: the A/B row's left cluster must now sit where
  // B was (within 10 px) — i.e. the pair's midpoint must be unchanged but
  // the row must still exist; the decisive test is that the C marker (above
  // A) moved to above B. Check: a bright cluster near (B.cx, C.cy).
  const cMoved = flipClusters.some((k) => Math.hypot(k.cx - B.cx, k.cy - C.cy) < 10);
  check('GEO-05b', 'image actually mirrored on Flip H (C marker now above B\'s old spot)',
    cMoved, cMoved ? 'C cluster found above B' : `clusters=${JSON.stringify(flipClusters.slice(0, 6))}`);
  note('GEO-05', 'markers after Flip H (expect R/L swap if markers track display)', mFlipH);
  check('GEO-05', 'orientation markers update after Flip H', mFlipH !== mBase, `before=${mBase} after=${mFlipH}`);
  await page.getByRole('button', { name: 'Flip H', exact: true }).click(); // restore
  await sleep(400);
  await page.getByRole('button', { name: '⟳ 90°', exact: true }).click();
  await sleep(600);
  const mRot = await markersText();
  note('GEO-06', 'markers after Rotate +90° (expect rotation if markers track display)', mRot);
  check('GEO-06', 'orientation markers update after Rotate +90°', mRot !== mBase, `before=${mBase} after=${mRot}`);
  await page.getByRole('button', { name: '⟲ 90°', exact: true }).click(); // restore
  await sleep(400);
  check('GEO-06b', 'markers back to baseline after inverse rotate', (await markersText()) === mBase, await markersText());

  // ---- 4. oblique phantom: markers + 40.0 mm --------------------------
  await importFiles([OBLIQUE], 'Slice 1 / 1');
  await sleep(800);
  const mObl = await markersText();
  note('GEO-07', 'oblique (45° IOP) markers shown', mObl);
  const boxO = await page.locator('.viewport-element').first().boundingBox();
  const shotO = path.join(TMP, 'oblique.png');
  await page.locator('.viewport-element').first().screenshot({ path: shotO });
  const oblClusters = (await mapBright(shotO, 100)).clusters;
  // D and E: two bright disks on the same row, 40 px apart in image space.
  let oblBest = null;
  for (let i = 0; i < oblClusters.length; i++) for (let j = 0; j < oblClusters.length; j++) {
    if (i === j) continue;
    const a = oblClusters[i], b = oblClusters[j];
    if (Math.abs(a.cy - b.cy) > 3 || b.cx <= a.cx) continue;
    const scaleO = (b.cx - a.cx) / 40;
    if (scaleO < 1 || scaleO > 4) continue;
    oblBest = { a, b, scale: scaleO };
  }
  check('GEO-07', 'oblique markers D/E found on one row (mapping for clicks)',
    !!oblBest, oblBest ? `scale=${oblBest.scale.toFixed(3)}` : `clusters=${JSON.stringify(oblClusters.slice(0, 6))}`);
  if (oblBest) {
    const offXO = oblBest.a.cx - 88 * oblBest.scale, offYO = oblBest.a.cy - 128 * oblBest.scale;
    const toO = (row, col) => ({ x: boxO.x + offXO + col * oblBest.scale, y: boxO.y + offYO + row * oblBest.scale });
    await page.getByRole('button', { name: 'Measure', exact: true }).click();
    p = toO(128, 88); await page.mouse.click(p.x, p.y);
    p = toO(128, 128); await page.mouse.click(p.x, p.y);
    await sleep(400);
    text = await readout();
    check('GEO-08', 'oblique distance D->E reads 40.0 mm (tol ±0.5)', text.includes('40.0 mm'), text.trim());
  }

  // ---- 5. ROI phantom: ellipse + rect ----------------------------------
  await importFiles([ROI_FILE], 'Slice 1 / 1');
  await sleep(800);
  const boxR = await page.locator('.viewport-element').first().boundingBox();
  const shotR = path.join(TMP, 'roi.png');
  await page.locator('.viewport-element').first().screenshot({ path: shotR });
  const roiClusters = (await mapBright(shotR, 100)).clusters;
  // Brightest/largest cluster is the 64x64 block (rows/cols 96..159).
  const block = roiClusters.sort((x, y) => y.n - x.n)[0];
  check('DIC-11', 'ROI block visible as the largest bright cluster',
    !!block && block.n > 1000, block ? `n=${block.n} bbox=(${block.x0},${block.y0})-(${block.x1},${block.y1})` : 'none');
  // Derive mapping from the block bbox: (96,96) -> (x0,y0), (159,159) -> (x1,y1).
  const scaleR = ((block.x1 - block.x0) / 63 + (block.y1 - block.y0) / 63) / 2;
  const offXR = block.x0 - 96 * scaleR, offYR = block.y0 - 96 * scaleR;
  const toR = (row, col) => ({ x: boxR.x + offXR + col * scaleR, y: boxR.y + offYR + row * scaleR });
  // Ellipse inscribed r=16 over the disk centre (64,64): drag (48,48)->(80,80).
  await page.getByRole('button', { name: 'Ellipse ROI', exact: true }).click();
  let s = toR(48, 48), e = toR(80, 80);
  await page.mouse.move(s.x, s.y); await page.mouse.down();
  await page.mouse.move(e.x, e.y, { steps: 12 }); await page.mouse.up();
  await sleep(500);
  text = await readout();
  const meanM = text.match(/mean (-?[\d.]+)/);
  const countM = text.match(/n=(\d+)/);
  const areaM = text.match(/area ([\d.]+) mm/);
  check('DIC-12', 'ROI ellipse (inscribed r=16) mean = 50 HU exact',
    meanM && Math.abs(parseFloat(meanM[1]) - 50) < 0.5, text.trim());
  check('DIC-12', 'ROI ellipse count ~797 px (±2%)',
    countM && Math.abs(parseInt(countM[1], 10) - 797) / 797 <= 0.02, text.trim());
  check('DIC-12', 'ROI ellipse area ~201.1 mm² (±2%)',
    areaM && Math.abs(parseFloat(areaM[1]) - 201.062) / 201.062 <= 0.02, text.trim());
  // Rect over the full block: drag (96,96)->(160,160).
  await page.getByRole('button', { name: 'Rect ROI', exact: true }).click();
  s = toR(96, 96); e = toR(160, 160);
  await page.mouse.move(s.x, s.y); await page.mouse.down();
  await page.mouse.move(e.x, e.y, { steps: 12 }); await page.mouse.up();
  await sleep(500);
  text = await readout();
  const meanM2 = text.match(/mean (-?[\d.]+)/);
  const areaM2 = text.match(/area ([\d.]+) mm/);
  const countM2 = text.match(/n=(\d+)/);
  check('DIC-13', 'ROI rect block mean = 100 HU exact',
    meanM2 && Math.abs(parseFloat(meanM2[1]) - 100) < 0.5, text.trim());
  check('DIC-13', 'ROI rect block count = 4096 px exact',
    countM2 && parseInt(countM2[1], 10) === 4096, text.trim());
  check('DIC-13', 'ROI rect block area ~1024 mm² (±1%)',
    areaM2 && Math.abs(parseFloat(areaM2[1]) - 1024) / 1024 <= 0.01, text.trim());
  // Background ellipse over (200,200) r=10: expect mean -1024.
  await page.getByRole('button', { name: 'Ellipse ROI', exact: true }).click();
  s = toR(190, 190); e = toR(210, 210);
  await page.mouse.move(s.x, s.y); await page.mouse.down();
  await page.mouse.move(e.x, e.y, { steps: 12 }); await page.mouse.up();
  await sleep(500);
  text = await readout();
  const meanM3 = text.match(/mean (-?[\d.]+)/);
  check('DIC-14', 'ROI background ellipse mean = -1024 HU exact',
    meanM3 && Math.abs(parseFloat(meanM3[1]) - (-1024)) < 0.5, text.trim());

  // ---- 6. non-identity rescale: slope 2 / intercept -1000 -------------
  // Block stored 1124 -> 1124*2-1000 = 1248 HU. Double-rescale would give
  // 1496; ignoring rescale would give 1124; correct = 1248.
  await importFiles([path.join(ADV, 'ADV-slope2-roi.dcm')], 'Slice 1 / 1');
  await sleep(800);
  const boxS = await page.locator('.viewport-element').first().boundingBox();
  const shotS = path.join(TMP, 'slope2.png');
  await page.locator('.viewport-element').first().screenshot({ path: shotS });
  const sClusters = (await mapBright(shotS, 100)).clusters;
  const sBlock = sClusters.sort((x, y) => y.n - x.n)[0];
  const scaleS = ((sBlock.x1 - sBlock.x0) / 63 + (sBlock.y1 - sBlock.y0) / 63) / 2;
  const toS = (row, col) => ({ x: boxS.x + sBlock.x0 - 96 * scaleS + col * scaleS, y: boxS.y + sBlock.y0 - 96 * scaleS + row * scaleS });
  await page.getByRole('button', { name: 'Rect ROI', exact: true }).click();
  s = toS(96, 96); e = toS(160, 160);
  await page.mouse.move(s.x, s.y); await page.mouse.down();
  await page.mouse.move(e.x, e.y, { steps: 12 }); await page.mouse.up();
  await sleep(500);
  text = await readout();
  const meanS = text.match(/mean (-?[\d.]+)/);
  check('DIC-15', 'slope-2 ROI rect mean = 1248 HU (single rescale, tol ±0.5)',
    meanS && Math.abs(parseFloat(meanS[1]) - 1248) < 0.5, text.trim());

  // ---- 7. MPR: volume phantom ------------------------------------------
  await importFiles(VOLUME, 'Slice 1 / 24');
  await page.getByRole('button', { name: 'MPR', exact: true }).click();
  await page.locator('[data-mpr-phase], .mpr-refusal').first().waitFor({ timeout: 60000 });
  await sleep(1500);
  const phase = await page.locator('[data-mpr-phase]').first().getAttribute('data-mpr-phase').catch(() => null);
  check('GEO-09', 'MPR reaches ready phase headless (SwiftShader WebGL2)', phase === 'ready', `phase=${phase}`);
  if (phase === 'ready') {
    const crosshair = await page.locator('.mpr-crosshair').first().innerText().catch(() => '');
    check('GEO-10', 'MPR crosshair at sphere centre (0,0,0)',
      crosshair.includes('x=0.0, y=0.0, z=0.0'), crosshair.trim());
    const paneText = await page.locator('.mpr-pane').first().innerText();
    check('GEO-11', 'MPR axial plane 13 / 24 at centre', paneText.includes('Plane 13 / 24'),
      paneText.split('\n').slice(0, 3).join(' | '));
    const coronalText = await page.locator('.mpr-pane').nth(1).innerText();
    const sagittalText = await page.locator('.mpr-pane').nth(2).innerText();
    check('GEO-11', 'MPR coronal plane 33 / 64 at centre', coronalText.includes('Plane 33 / 64'),
      coronalText.split('\n').slice(0, 3).join(' | '));
    check('GEO-11', 'MPR sagittal plane 33 / 64 at centre', sagittalText.includes('Plane 33 / 64'),
      sagittalText.split('\n').slice(0, 3).join(' | '));
    // MIP on axial pane
    await page.getByLabel('Axial projection').selectOption('mip');
    await sleep(800);
    const axialText = await page.locator('.mpr-pane').first().innerText();
    check('GEO-12', 'axial pane labelled "MIP — 10 mm slab"', axialText.includes('MIP — 10 mm slab'),
      axialText.split('\n').slice(0, 4).join(' | '));
    check('GEO-12', 'MIP cross-check = 100.0 HU at crosshair', axialText.includes('MIP @ crosshair = 100.0 HU'),
      axialText.split('\n').filter((l) => l.includes('@ crosshair')).join(' | ') || 'no check line');
    // MinIP
    await page.getByLabel('Axial projection').selectOption('minip');
    await sleep(800);
    const minipText = await page.locator('.mpr-pane').first().innerText();
    check('GEO-13', 'MinIP cross-check = -1024.0 HU at crosshair', minipText.includes('MINIP @ crosshair = -1024.0 HU'),
      minipText.split('\n').filter((l) => l.includes('@ crosshair')).join(' | ') || 'no check line');
    // AvgIP: analytic -40.5 HU at centre (full 10 mm slab centred at 0
    // covers z=-5..+5 -> 11 slices, 11 inside sphere: (11*100 - 0)/11 = 100?
    // slab is 10 mm centred on crosshair z=0 -> [-5,+5] -> slices -5..+5,
    // all inside sphere (r=10) -> mean 100. Record actual, compare to
    // the value the app's own computeProjection produces for that slab.
    await page.getByLabel('Axial projection').selectOption('avgip');
    await sleep(800);
    const avgipText = await page.locator('.mpr-pane').first().innerText();
    const avgLine = avgipText.split('\n').filter((l) => l.includes('@ crosshair')).join(' | ');
    note('GEO-14', 'AvgIP cross-check at centre, 10 mm slab [-5,+5] (all 11 slices inside sphere -> 100.0 HU)', avgLine);
    check('GEO-14', 'AvgIP cross-check = 100.0 HU for 10 mm slab at centre',
      avgipText.includes('AVGIP @ crosshair = 100.0 HU'), avgLine || 'no check line');
    // Slab thickness change: 2 mm slab -> label + cross-check update.
    await page.getByLabel('Axial slab thickness in mm').fill('2');
    await sleep(800);
    const slabText = await page.locator('.mpr-pane').first().innerText();
    check('GEO-15', 'slab 2 mm: pane labelled "AVGIP — 2 mm slab"',
      slabText.includes('AVGIP — 2 mm slab'), slabText.split('\n').slice(0, 4).join(' | '));
    // 3D slot
    await page.getByRole('button', { name: 'Show 3D', exact: true }).click();
    await sleep(2000);
    const preset = page.getByLabel('3D volume preset');
    check('GEO-16', '3D slot opens with preset selector', (await preset.count()) === 1,
      `preset value: ${await preset.inputValue().catch(() => '?')}`);
    await page.screenshot({ path: path.join(OUT, 'audit-mpr-3d.png') });
    await page.getByRole('button', { name: 'Hide 3D', exact: true }).click();
    await sleep(800);
    await page.getByRole('button', { name: 'Back to stack view', exact: true }).click();
    await page.getByText('Slice 1 / 24').first().waitFor({ timeout: 15000 });
    check('GEO-16', 'back to stack view after MPR', true, 'stack view restored');
  } else {
    note('GEO-09', 'MPR not ready headless — remaining MPR checks NOT_VERIFIED', `phase=${phase}`);
  }

  // ---- 8. all 9 refusal codes -------------------------------------------
  for (const [name, { files, code }] of Object.entries(BAD)) {
    await importFiles(files, 'Slice 1 / 5');
    await page.getByRole('button', { name: 'MPR', exact: true }).click();
    try {
      await page.locator('.mpr-refusal').waitFor({ timeout: 30000 });
      const refusal = await page.locator('.mpr-refusal').first().innerText();
      check(`GEO-17-${name}`, `refusal code [${code}] for ${name}`,
        refusal.includes(`[${code}]`), refusal.slice(0, 200).replace(/\n/g, ' | '));
      check(`GEO-17-${name}`, `stack view retained after ${name} refusal`,
        (await page.locator('.viewport-grid').count()) === 1, 'viewport-grid present');
    } catch (err) {
      check(`GEO-17-${name}`, `refusal banner appears for ${name}`, false, String(err?.message ?? err).slice(0, 160));
    }
    await page.screenshot({ path: path.join(OUT, `audit-refusal-${name}.png`) });
  }
  // too-few-slices: single-slice series -> MPR button disabled
  await importFiles([ROI_FILE], 'Slice 1 / 1');
  const mprBtn = page.getByRole('button', { name: 'MPR', exact: true });
  check('GEO-17-too-few', 'MPR button disabled for single-slice series (too-few-slices)',
    await mprBtn.isDisabled(), '1-slice series');

  // ---- 9. adversarial imports (fresh page state each) --------------------
  const advCases = [
    { file: 'ADV-truncated.dcm', label: 'truncated file (50% of bytes)' },
    { file: 'ADV-no-pixeldata.dcm', label: 'missing PixelData' },
    { file: 'ADV-no-ipp.dcm', label: 'missing ImagePositionPatient' },
    { file: 'ADV-zero-spacing.dcm', label: 'zero PixelSpacing' },
    { file: 'ADV-1x1.dcm', label: '1x1 image' },
    { file: 'ADV-not-dicom.dcm', label: 'not a DICOM file' },
  ];
  for (const { file, label } of advCases) {
    const errsBefore = pageErrors.length;
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
    await page.locator('input[type=file]').first().setInputFiles([path.join(ADV, file)]);
    await sleep(2500);
    const body = await page.locator('body').innerText();
    const importErr = await page.locator('.import-errors').first().innerText().catch(() => '');
    const sliceShown = /Slice \d+ \/ \d+/.test(body);
    const newPageErrors = pageErrors.slice(errsBefore);
    note(`DIC-ADV-${file}`, label,
      `import-errors=${JSON.stringify(importErr.slice(0, 200))} sliceShown=${sliceShown} newPageErrors=${newPageErrors.length ? newPageErrors.join(' | ') : 'none'}`);
    check(`DIC-ADV-${file}`, `${label}: no uncaught page error / crash`,
      newPageErrors.length === 0, newPageErrors.join(' | ') || 'none');
    check(`DIC-ADV-${file}`, `${label}: explicit import error shown OR file honestly not displayed`,
      importErr.length > 0 || !sliceShown, `importErr=${importErr.slice(0, 120) || '(none)'} sliceShown=${sliceShown}`);
    await page.screenshot({ path: path.join(OUT, `audit-adv-${file}.png`) });
  }

  // ---- 10. end-of-run hygiene -------------------------------------------
  const realConsoleErrors = consoleErrors.filter((t) => !t.includes('Invalid vr type'));
  check('DIC-10', 'zero page errors at end', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
  check('DIC-10', 'zero failed requests at end', failedRequests.length === 0, failedRequests.join(' | ') || 'none');
  check('DIC-10', 'zero console errors at end (excl. known dicom-parser VR warning)',
    realConsoleErrors.length === 0, realConsoleErrors.join(' | ') || 'none');
  await page.screenshot({ path: path.join(OUT, 'audit-final.png') });
} catch (err) {
  console.error('HARNESS ERROR:', err);
  results.push({ id: 'harness', name: 'harness completed', ok: false, actual: String(err?.message ?? err) });
} finally {
  if (browser) await browser.close().catch(() => {});
  distServer.kill();
}
fs.writeFileSync(path.join(OUT, 'audit-browser-results.json'), JSON.stringify(results, null, 2));
const failed = results.filter((r) => r.ok === false);
const passed = results.filter((r) => r.ok === true);
console.log(`\n==== ${passed.length} PASS / ${failed.length} FAIL / ${results.length - passed.length - failed.length} NOTE ====`);
if (failed.length) console.log('FAILED:', failed.map((f) => `${f.id} ${f.name}`).join(' | '));
if (failed.length) process.exit(1);
