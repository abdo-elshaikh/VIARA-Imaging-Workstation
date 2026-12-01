#!/usr/bin/env node
/**
 * INDEPENDENT browser audit, part 2 (workstream B) — follow-up probes.
 *
 * Corrects four harness errors found while reviewing part-1 results
 * (see INDEPENDENT_DICOM_VALIDATION.md §7):
 *  - oblique pair scoring (junk bottom-band clusters overwrote D/E)
 *  - slope-2 rect drag 1 px too large (inscribed rect now used)
 *  - MinIP expectation used a 10 mm slab, not the full slab
 *  - slab label case ("AvgIP", not "AVGIP")
 * Plus: clean flip/rotate probe with NO measurements drawn (part 1's
 * flip screenshot had annotation lines merging the marker clusters),
 * and the remaining adversarial imports (server started externally on
 * :4174 so a server death cannot abort the run mid-way).
 *
 * Usage: node tests/headless/independent-audit/audit_browser2.mjs
 * Env: VIARA_AUDIT_BASE (default http://localhost:4174/)
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../..');
const DS = path.join(ROOT, 'datasets');
const ADV = path.join(__dirname, 'adversarial');
const OUT = path.join(ROOT, 'artifacts/validation/independent-audit');
fs.mkdirSync(OUT, { recursive: true });
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'viara-audit2-'));
const BASE = process.env.VIARA_AUDIT_BASE || 'http://localhost:4174/';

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
const OBLIQUE = path.join(DS, 'synthetic-ct-oblique/OBL-0001.dcm');
const ROI_FILE = path.join(DS, 'synthetic-roi-phantom/ROI-0001.dcm');
const VOLUME = Array.from({ length: 24 }, (_, i) => path.join(DS, 'synthetic-volume-phantom', `VOL-${String(i + 1).padStart(4, '0')}.dcm`));

let browser;
const pageErrors = [], consoleErrors = [], failedRequests = [];
try {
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
  const markersText = async () => (await page.locator('.orientation-marker').allInnerTexts()).join('/');
  const importFiles = async (files, sliceLabel) => {
    await page.locator('input[type=file]').first().setInputFiles(files);
    if (sliceLabel) await page.getByText(sliceLabel).first().waitFor({ timeout: 30000 });
    await sleep(800);
  };
  const fresh = async () => {
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  };

  // ---- A. clean flip / rotate probe (no measurements drawn) ------------
  await fresh();
  await importFiles(PHANTOM, 'Slice 1 / 5');
  await page.locator('input[aria-label^="Frame number"]').first().fill('3');
  await page.getByText('Slice 3 / 5').first().waitFor({ timeout: 15000 });
  await sleep(800);
  const el = page.locator('.viewport-element').first();
  const shotA = path.join(TMP, 'clean-base.png');
  await el.screenshot({ path: shotA });
  const baseClusters = (await mapBright(shotA, 100)).clusters.filter((c) => c.n >= 15);
  // A/B/C are the three largest clusters sharing the marker geometry.
  const big = baseClusters.slice(0, 6);
  const rowPair = [];
  for (const a of big) for (const b of big) {
    if (a !== b && Math.abs(a.cy - b.cy) <= 3 && b.cx > a.cx) rowPair.push([a, b]);
  }
  rowPair.sort((p, q) => (q[0].n + q[1].n) - (p[0].n + p[1].n));
  const [Ab, Bb] = rowPair[0];
  const Cb = big.find((k) => k !== Ab && k !== Bb && Math.abs(k.cx - Ab.cx) < 8 && k.cy < Ab.cy - 30);
  check('GEO-05c', 'clean baseline: A/B/C triplet resolved without measurements',
    !!(Ab && Bb && Cb), `A=(${Ab.cx.toFixed(1)},${Ab.cy.toFixed(1)}) B=(${Bb.cx.toFixed(1)},${Bb.cy.toFixed(1)}) C=(${Cb?.cx.toFixed(1)},${Cb?.cy.toFixed(1)})`);
  const mBase = await markersText();
  await page.getByRole('button', { name: 'Flip H', exact: true }).click();
  await sleep(700);
  const shotF = path.join(TMP, 'clean-flipH.png');
  await el.screenshot({ path: shotF });
  const flipClusters = (await mapBright(shotF, 100)).clusters.filter((c) => c.n >= 15);
  // After a horizontal mirror, C must sit above B's old screen spot.
  const cMirrored = flipClusters.some((k) => Math.hypot(k.cx - Bb.cx, k.cy - Cb.cy) < 10);
  // And A must sit at B's old spot (same row, x = B.x).
  const aMirrored = flipClusters.some((k) => Math.hypot(k.cx - Bb.cx, k.cy - Ab.cy) < 10);
  check('GEO-05c', 'image truly mirrors on Flip H (C moves above B, A moves to B spot)',
    cMirrored && aMirrored, `cMirrored=${cMirrored} aMirrored=${aMirrored}`);
  const mFlipH = await markersText();
  check('GEO-05', 'orientation markers UNCHANGED after Flip H (display no longer matches labels)',
    mFlipH === mBase, `before=${mBase} after=${mFlipH}`);
  await page.getByRole('button', { name: 'Flip H', exact: true }).click();
  await sleep(500);
  await page.getByRole('button', { name: '⟳ 90°', exact: true }).click();
  await sleep(700);
  const shotR = path.join(TMP, 'clean-rot90.png');
  await el.screenshot({ path: shotR });
  const rotClusters = (await mapBright(shotR, 100)).clusters.filter((c) => c.n >= 15);
  // After +90° rotation the A-B row becomes a column: two clusters share
  // a column (x) and differ in y by ~100*scale.
  const colPair = rotClusters.some((a) => rotClusters.some((b) => b !== a && Math.abs(b.cx - a.cx) <= 3 && Math.abs(b.cy - a.cy) > 150));
  check('GEO-06c', 'image truly rotates on Rotate +90° (A/B row becomes a column)',
    colPair, `clusters=${JSON.stringify(rotClusters.slice(0, 5).map((c) => [Math.round(c.cx), Math.round(c.cy), c.n]))}`);
  const mRot = await markersText();
  check('GEO-06', 'orientation markers UNCHANGED after Rotate +90° (display no longer matches labels)',
    mRot === mBase, `before=${mBase} after=${mRot}`);
  await page.screenshot({ path: path.join(OUT, 'audit-flip-rotate.png') });

  // ---- B. oblique distance, scored pair --------------------------------
  await fresh();
  await importFiles([OBLIQUE], 'Slice 1 / 1');
  await sleep(800);
  const boxO = await page.locator('.viewport-element').first().boundingBox();
  const shotO = path.join(TMP, 'oblique2.png');
  await page.locator('.viewport-element').first().screenshot({ path: shotO });
  const oblClusters = (await mapBright(shotO, 100)).clusters.filter((c) => c.n >= 50);
  // D and E are the only two large bright disks; score pairs by min(n).
  let oblBest = null;
  for (const a of oblClusters) for (const b of oblClusters) {
    if (a === b || Math.abs(a.cy - b.cy) > 3 || b.cx <= a.cx) continue;
    const scale = (b.cx - a.cx) / 40;
    if (scale < 1 || scale > 5) continue;
    const score = Math.min(a.n, b.n);
    if (!oblBest || score > oblBest.score) oblBest = { a, b, scale, score };
  }
  check('GEO-07b', 'oblique D/E pair resolved by size-scored matching',
    !!oblBest, oblBest ? `scale=${oblBest.scale.toFixed(3)} D=(${oblBest.a.cx.toFixed(1)},${oblBest.a.cy.toFixed(1)}) E=(${oblBest.b.cx.toFixed(1)},${oblBest.b.cy.toFixed(1)})` : `large clusters=${JSON.stringify(oblClusters)}`);
  if (oblBest) {
    const offXO = oblBest.a.cx - 88 * oblBest.scale, offYO = oblBest.a.cy - 128 * oblBest.scale;
    const toO = (row, col) => ({ x: boxO.x + offXO + col * oblBest.scale, y: boxO.y + offYO + row * oblBest.scale });
    await page.getByRole('button', { name: 'Measure', exact: true }).click();
    let p = toO(128, 88); await page.mouse.click(p.x, p.y);
    p = toO(128, 128); await page.mouse.click(p.x, p.y);
    await sleep(400);
    const text = await readout();
    check('GEO-08', 'oblique distance D->E reads 40.0 mm (tol ±0.5)', text.includes('40.0 mm'), text.trim());
  }

  // ---- C. slope-2 ROI, inscribed rect -----------------------------------
  await fresh();
  await importFiles([path.join(ADV, 'ADV-slope2-roi.dcm')], 'Slice 1 / 1');
  await sleep(800);
  const boxS = await page.locator('.viewport-element').first().boundingBox();
  const shotS = path.join(TMP, 'slope2b.png');
  await page.locator('.viewport-element').first().screenshot({ path: shotS });
  const sClusters = (await mapBright(shotS, 100)).clusters;
  const sBlock = sClusters.sort((x, y) => y.n - x.n)[0];
  const scaleS = ((sBlock.x1 - sBlock.x0) / 63 + (sBlock.y1 - sBlock.y0) / 63) / 2;
  const toS = (row, col) => ({ x: boxS.x + sBlock.x0 - 96 * scaleS + col * scaleS, y: boxS.y + sBlock.y0 - 96 * scaleS + row * scaleS });
  await page.getByRole('button', { name: 'Rect ROI', exact: true }).click();
  // Inscribed 56x56 rect (100,100)-(156,156): safely inside the 64x64 block.
  let s = toS(100, 100), e = toS(156, 156);
  await page.mouse.move(s.x, s.y); await page.mouse.down();
  await page.mouse.move(e.x, e.y, { steps: 12 }); await page.mouse.up();
  await sleep(500);
  let text = await readout();
  const meanS = text.match(/mean (-?[\d.]+)/);
  const countS = text.match(/n=(\d+)/);
  check('DIC-15', 'slope-2 ROI rect (inscribed) mean = 1248 HU exact (single rescale)',
    meanS && Math.abs(parseFloat(meanS[1]) - 1248) < 0.5, text.trim());
  check('DIC-15', 'slope-2 ROI rect count = 3136 px (56x56)', countS && parseInt(countS[1], 10) === 3136, text.trim());

  // ---- D. MPR MinIP full slab + slab label ------------------------------
  await fresh();
  await importFiles(VOLUME, 'Slice 1 / 24');
  await page.getByRole('button', { name: 'MPR', exact: true }).click();
  await page.locator('[data-mpr-phase], .mpr-refusal').first().waitFor({ timeout: 60000 });
  await sleep(1500);
  const phase = await page.locator('[data-mpr-phase]').first().getAttribute('data-mpr-phase').catch(() => null);
  if (phase === 'ready') {
    // Full slab: 24 mm centred on z=0 covers all slices -> MinIP -1024.
    await page.getByLabel('Axial slab thickness in mm').fill('24');
    await sleep(600);
    await page.getByLabel('Axial projection').selectOption('minip');
    await sleep(800);
    const minipText = await page.locator('.mpr-pane').first().innerText();
    check('GEO-13', 'MinIP full 24 mm slab cross-check = -1024.0 HU at crosshair',
      minipText.includes('MINIP @ crosshair = -1024.0 HU'),
      minipText.split('\n').filter((l) => l.includes('@ crosshair')).join(' | ') || 'no check line');
    await page.getByLabel('Axial projection').selectOption('avgip');
    await sleep(800);
    const avgText = await page.locator('.mpr-pane').first().innerText();
    // Full slab AvgIP at centre: (21*100 + 3*(-1024))/24 = -40.5 HU.
    check('GEO-14b', 'AvgIP full 24 mm slab cross-check = -40.5 HU at crosshair',
      avgText.includes('AVGIP @ crosshair = -40.5 HU'),
      avgText.split('\n').filter((l) => l.includes('@ crosshair')).join(' | ') || 'no check line');
    // Slab label: 2 mm.
    await page.getByLabel('Axial slab thickness in mm').fill('2');
    await sleep(800);
    const slabText = await page.locator('.mpr-pane').first().innerText();
    check('GEO-15', 'slab 2 mm: pane labelled "AvgIP — 2 mm slab"',
      slabText.includes('AvgIP — 2 mm slab'), slabText.split('\n').slice(0, 4).join(' | '));
    await page.getByRole('button', { name: 'Back to stack view', exact: true }).click();
    await page.getByText('Slice 1 / 24').first().waitFor({ timeout: 15000 });
  } else {
    note('GEO-13', 'MPR not ready — MinIP/AvgIP full-slab checks NOT_VERIFIED', `phase=${phase}`);
  }

  // ---- E. adversarial imports (fresh page each, full error capture) -----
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
    await fresh();
    await page.locator('input[type=file]').first().setInputFiles([path.join(ADV, file)]);
    await sleep(2500);
    const body = await page.locator('body').innerText();
    const importErr = await page.locator('.import-errors').first().innerText().catch(() => '');
    const sliceShown = /Slice \d+ \/ \d+/.test(body);
    const newPageErrors = pageErrors.slice(errsBefore);
    const stillAlive = await page.getByText('Viewer ready', { exact: false }).first().isVisible().catch(() => false);
    note(`DIC-ADV-${file}`, label,
      `import-errors=${JSON.stringify(importErr.slice(0, 300))} sliceShown=${sliceShown} newPageErrors=${newPageErrors.length ? newPageErrors.join(' | ').slice(0, 300) : 'none'} appAlive=${stillAlive}`);
    check(`DIC-ADV-${file}`, `${label}: no uncaught page error`,
      newPageErrors.length === 0, newPageErrors.join(' | ') || 'none');
    check(`DIC-ADV-${file}`, `${label}: explicit import error shown OR file honestly not displayed`,
      importErr.length > 0 || !sliceShown, `importErr=${importErr.slice(0, 120) || '(none)'} sliceShown=${sliceShown}`);
    // After a bad import, is the app still usable? Import a good file.
    await page.locator('input[type=file]').first().setInputFiles([ROI_FILE]);
    const okAfter = await page.getByText('Slice 1 / 1').first().waitFor({ timeout: 15000 }).then(() => true).catch(() => false);
    check(`DIC-ADV-${file}`, `${label}: app still imports a good file afterwards`, okAfter, okAfter ? 'ROI phantom loads' : 'good import failed after bad file');
    await page.screenshot({ path: path.join(OUT, `audit2-adv-${file}.png`) });
  }

  const realConsoleErrors = consoleErrors.filter((t) => !t.includes('Invalid vr type'));
  check('DIC-10', 'zero page errors at end (whole run)', pageErrors.length === 0, pageErrors.join(' | ').slice(0, 500) || 'none');
  check('DIC-10', 'zero failed requests at end', failedRequests.length === 0, failedRequests.join(' | ') || 'none');
  check('DIC-10', 'zero console errors at end (excl. known dicom-parser VR warning)',
    realConsoleErrors.length === 0, realConsoleErrors.join(' | ').slice(0, 500) || 'none');
} catch (err) {
  console.error('HARNESS ERROR:', err);
  results.push({ id: 'harness', name: 'harness completed', ok: false, actual: String(err?.message ?? err) });
} finally {
  if (browser) await browser.close().catch(() => {});
}
fs.writeFileSync(path.join(OUT, 'audit-browser2-results.json'), JSON.stringify(results, null, 2));
const failed = results.filter((r) => r.ok === false);
const passed = results.filter((r) => r.ok === true);
console.log(`\n==== ${passed.length} PASS / ${failed.length} FAIL / ${results.length - passed.length - failed.length} NOTE ====`);
if (failed.length) console.log('FAILED:', failed.map((f) => `${f.id} ${f.name}`).join(' | '));
if (failed.length) process.exit(1);
