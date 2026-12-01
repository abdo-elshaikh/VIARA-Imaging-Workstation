#!/usr/bin/env node
/**
 * INDEPENDENT browser audit, part 3 (workstream B).
 *  - MPR MinIP/AvgIP full-slab cross-checks + slab label (projection
 *    selected BEFORE the slab input, which is disabled in slice mode)
 *  - Flip V + Rotate -90° pixel checks (Flip H / Rotate +90° already
 *    proven no-ops in audit_flip_probe / audit_flip_control)
 *  - Adversarial imports with full error capture + post-bad-file usability
 * Server is external (VIARA_AUDIT_BASE, default http://localhost:4191/).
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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'viara-audit5-'));
const BASE = process.env.VIARA_AUDIT_BASE || 'http://localhost:4191/';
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
function mapBright(png, threshold = 100, minPx = 15) {
  return new Promise((resolve, reject) => {
    execFile('python3', [path.join(__dirname, 'map_bright.py'), png, String(threshold), String(minPx)],
      (err, stdout) => (err ? reject(err) : resolve(JSON.parse(stdout))));
  });
}
const PHANTOM = [1, 2, 3, 4, 5].map((n) => path.join(DS, 'synthetic-ct-phantom', `IM-000${n}.dcm`));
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
  const fresh = async () => {
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  };
  const importFiles = async (files, sliceLabel) => {
    await page.locator('input[type=file]').first().setInputFiles(files);
    if (sliceLabel) await page.getByText(sliceLabel).first().waitFor({ timeout: 30000 });
    await sleep(800);
  };
  const cam = () => page.evaluate(() => {
    const vp = window.__viaraRenderingEngine?.getViewport('viara-viewport-0');
    if (!vp) return null;
    const c = vp.getCamera();
    return { flipH: c.flipHorizontal, flipV: c.flipVertical, rotation: c.rotation };
  });

  // ---- A. MPR full-slab projections -------------------------------------
  await fresh();
  await importFiles(VOLUME, 'Slice 1 / 24');
  await page.getByRole('button', { name: 'MPR', exact: true }).click();
  await page.locator('[data-mpr-phase], .mpr-refusal').first().waitFor({ timeout: 60000 });
  await sleep(1500);
  const phase = await page.locator('[data-mpr-phase]').first().getAttribute('data-mpr-phase').catch(() => null);
  check('GEO-09', 'MPR ready (part 3 re-confirm)', phase === 'ready', `phase=${phase}`);
  if (phase === 'ready') {
    // Select MinIP first (enables the slab input), then set full 24 mm slab.
    await page.getByLabel('Axial projection').selectOption('minip');
    await sleep(500);
    await page.getByLabel('Axial slab thickness in mm').fill('24');
    await sleep(800);
    let t = await page.locator('.mpr-pane').first().innerText();
    check('GEO-13', 'MinIP full 24 mm slab cross-check = -1024.0 HU at crosshair',
      t.includes('MINIP @ crosshair = -1024.0 HU'),
      t.split('\n').filter((l) => l.includes('@ crosshair')).join(' | ') || 'no check line');
    check('GEO-13b', 'MinIP pane labelled "MinIP — 24 mm slab"',
      t.includes('MinIP — 24 mm slab'), t.split('\n').slice(0, 4).join(' | '));
    await page.getByLabel('Axial projection').selectOption('avgip');
    await sleep(800);
    t = await page.locator('.mpr-pane').first().innerText();
    check('GEO-14b', 'AvgIP full 24 mm slab cross-check = -40.5 HU at crosshair',
      t.includes('AVGIP @ crosshair = -40.5 HU'),
      t.split('\n').filter((l) => l.includes('@ crosshair')).join(' | ') || 'no check line');
    await page.getByLabel('Axial slab thickness in mm').fill('2');
    await sleep(800);
    t = await page.locator('.mpr-pane').first().innerText();
    check('GEO-15', 'slab 2 mm: pane labelled "AvgIP — 2 mm slab"',
      t.includes('AvgIP — 2 mm slab'), t.split('\n').slice(0, 4).join(' | '));
    // MIP with a 2 mm slab at centre: slices -1..+1 all inside sphere -> 100.
    await page.getByLabel('Axial projection').selectOption('mip');
    await sleep(800);
    t = await page.locator('.mpr-pane').first().innerText();
    check('GEO-12b', 'MIP 2 mm slab cross-check = 100.0 HU at crosshair',
      t.includes('MIP @ crosshair = 100.0 HU'),
      t.split('\n').filter((l) => l.includes('@ crosshair')).join(' | ') || 'no check line');
    await page.getByRole('button', { name: 'Back to stack view', exact: true }).click();
    await page.getByText('Slice 1 / 24').first().waitFor({ timeout: 15000 });
  }

  // ---- B. Flip V + Rotate -90 pixel checks -------------------------------
  await fresh();
  await importFiles(PHANTOM, 'Slice 1 / 5');
  await page.locator('input[aria-label^="Frame number"]').first().fill('3');
  await page.getByText('Slice 3 / 5').first().waitFor({ timeout: 15000 });
  await sleep(800);
  const el = page.locator('.viewport-element').first();
  const baseShot = path.join(TMP, 'fv-base.png');
  await el.screenshot({ path: baseShot });
  const baseTop = (await mapBright(baseShot, 100, 15)).clusters.slice(0, 3)
    .map((c) => `${c.cx.toFixed(1)},${c.cy.toFixed(1)}`).join(' ');
  await page.getByRole('button', { name: 'Flip V', exact: true }).click();
  await sleep(800);
  console.log('camera after Flip V:', JSON.stringify(await cam()));
  const fvShot = path.join(TMP, 'fv-flipV.png');
  await el.screenshot({ path: fvShot });
  const fvTop = (await mapBright(fvShot, 100, 15)).clusters.slice(0, 3)
    .map((c) => `${c.cx.toFixed(1)},${c.cy.toFixed(1)}`).join(' ');
  check('GEO-05d', 'Flip V changes the displayed image (marker positions move)',
    fvTop !== baseTop, `base top3: ${baseTop} | flipV top3: ${fvTop}`);
  await page.getByRole('button', { name: 'Flip V', exact: true }).click();
  await sleep(500);
  await page.getByRole('button', { name: '⟲ 90°', exact: true }).click();
  await sleep(800);
  console.log('camera after Rotate -90:', JSON.stringify(await cam()));
  const rShot = path.join(TMP, 'fv-rot-90.png');
  await el.screenshot({ path: rShot });
  const rTop = (await mapBright(rShot, 100, 15)).clusters.slice(0, 3)
    .map((c) => `${c.cx.toFixed(1)},${c.cy.toFixed(1)}`).join(' ');
  check('GEO-06d', 'Rotate -90° changes the displayed image (marker positions move)',
    rTop !== baseTop, `base top3: ${baseTop} | rot-90 top3: ${rTop}`);

  // ---- C. adversarial imports --------------------------------------------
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
    const sliceMatch = body.match(/Slice \d+ \/ \d+/);
    const newPageErrors = pageErrors.slice(errsBefore);
    const stillAlive = await page.getByText('Viewer ready', { exact: false }).first().isVisible().catch(() => false);
    note(`DIC-ADV-${file}`, label,
      `import-errors=${JSON.stringify(importErr.slice(0, 300))} sliceShown=${sliceShown} (${sliceMatch?.[0] ?? ''}) newPageErrors=${newPageErrors.length ? newPageErrors.join(' | ').slice(0, 400) : 'none'} appAlive=${stillAlive}`);
    check(`DIC-ADV-${file}`, `${label}: no uncaught page error`,
      newPageErrors.length === 0, newPageErrors.join(' | ').slice(0, 300) || 'none');
    check(`DIC-ADV-${file}`, `${label}: explicit import error shown OR file honestly not displayed`,
      importErr.length > 0 || !sliceShown, `importErr=${importErr.slice(0, 120) || '(none)'} sliceShown=${sliceShown}`);
    await page.locator('input[type=file]').first().setInputFiles([ROI_FILE]);
    const okAfter = await page.getByText('Slice 1 / 1').first().waitFor({ timeout: 15000 }).then(() => true).catch(() => false);
    check(`DIC-ADV-${file}`, `${label}: app still imports a good file afterwards`, okAfter, okAfter ? 'ROI phantom loads' : 'good import failed after bad file');
    await page.screenshot({ path: path.join(OUT, `audit-adv-${file}.png`) });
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
fs.writeFileSync(path.join(OUT, 'audit-browser3-results.json'), JSON.stringify(results, null, 2));
const failed = results.filter((r) => r.ok === false);
const passed = results.filter((r) => r.ok === true);
console.log(`\n==== ${passed.length} PASS / ${failed.length} FAIL / ${results.length - passed.length - failed.length} NOTE ====`);
if (failed.length) console.log('FAILED:', failed.map((f) => `${f.id} ${f.name}`).join(' | '));
if (failed.length) process.exit(1);
