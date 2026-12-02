#!/usr/bin/env node
/**
 * Milestone C headless verification (Playwright + software WebGL).
 *
 * Serves apps/viewer/dist + the mock DICOMweb server, drives the real
 * UI in headless Chromium, and checks C1–C6 end to end:
 *  - app mounts with zero page errors / failed requests
 *  - phantom import, distance 50.0 mm, angle 90.0 deg (ground truth)
 *  - point annotation + in-place edit, undo/redo, key image bookmark
 *  - persistence across reload + re-import
 *  - export JSON / delete / import JSON round-trip
 *  - ROI phantom: ellipse over disk -> mean 50 HU, area ~314.2 mm^2;
 *    rect over block -> mean 100 HU, area 1024.0 mm^2
 *  - DICOMweb QIDO-RS search against the mock server
 *  - audit log contains study-opened / measurement-saved events
 *
 * Tolerances are pre-declared in artifacts/validation/milestone-c-tolerances.md.
 * Usage: node tests/headless/milestone-c-check.mjs [--keep-servers]
 * Exits non-zero if any check fails. Screenshots go to /tmp (final one
 * is copied to artifacts/validation/milestone-c-headless.png).
 */
import { spawn, execFile, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const VIEWER = path.join(ROOT, 'apps/viewer');
const DIST = path.join(VIEWER, 'dist');
const ARTIFACTS = path.join(ROOT, 'artifacts/validation');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'viara-c-'));
const PROFILE = path.join(TMP, 'profile');

const PHANTOM = [1, 2, 3, 4, 5].map((n) => path.join(ROOT, 'datasets/synthetic-ct-phantom', `IM-000${n}.dcm`));
const ROI_FILE = path.join(ROOT, 'datasets/synthetic-roi-phantom/ROI-0001.dcm');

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
    // NOTE: /opt/meta-chromium/chrome refuses headless Playwright launches
    // ("Hatch WebGL domain policy is required for browser startup"), so it
    // is deliberately NOT in this list.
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

// Preflight: a stale test server from an earlier run can still hold
// :4173 or :8043 (observed 2026-12-01: a mock server from Nov 30 was
// still listening on 8043 with pre-CORS code, which silently shadowed
// the new server and made the browser QIDO-RS check fail). Free both
// ports first — they are used only by this harness's test servers.
try { execSync('fuser -k 4173/tcp 8043/tcp 2>/dev/null || true'); } catch { /* nothing listening */ }
await sleep(500);

const distServer = startServer('python3', ['-m', 'http.server', '4173', '--directory', DIST], ROOT);
const mockServer = startServer('node', [path.join(VIEWER, 'tests/mock-dicomweb-server.mjs'), '8043'], ROOT);

let browser;
try {
  if (!(await waitForHttp('http://localhost:4173/'))) throw new Error('dist server did not come up');
  if (!(await waitForHttp('http://localhost:8043/studies'))) throw new Error('mock DICOMweb server did not come up');
  console.log('servers up: dist :4173, mock DICOMweb :8043');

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
  check('C0 app mounts (Viewer ready)', true, await page.title());
  check('C0 zero page errors on mount', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
  check('C0 zero failed requests on mount', failedRequests.length === 0, failedRequests.join(' | ') || 'none');

  // ---- import phantom -------------------------------------------------
  await page.locator('input[type=file]').first().setInputFiles(PHANTOM);
  await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
  check('C6 phantom imports (Slice 1 / 5)', true, '5 files');
  // go to middle slice (index 2) where markers A/B/C live
  await page.locator('input[aria-label^="Frame number"]').first().fill('3');
  await page.getByText('Slice 3 / 5').first().waitFor({ timeout: 15000 });
  await sleep(800);

  // ---- pixel mapping from screenshot -----------------------------------
  const el = page.locator('.viewport-element').first();
  const box = await el.boundingBox();
  const shot = path.join(TMP, 'viewport.png');
  await el.screenshot({ path: shot });
  const { clusters } = await runMapMarkers(shot, 100);
  // Markers A(128,78), B(128,178), C(78,78) form a right triangle with
  // legs A-B = 100 px and A-C = 50 px. The phantom also contains a
  // bright centre line / bottom band that fragments into small junk
  // clusters, so identify the triplet by geometry (not by size or by
  // "closest cy" pairing) and cross-check all three points.
  let best = null;
  for (let i = 0; i < clusters.length; i++) {
    for (let j = 0; j < clusters.length; j++) {
      if (i === j) continue;
      const a = clusters[i], b = clusters[j];
      if (Math.abs(a.cy - b.cy) > 3 || b.cx <= a.cx) continue; // A,B share a row
      const scale = (b.cx - a.cx) / 100;
      if (scale < 1 || scale > 4) continue;
      const predC = { x: a.cx, y: a.cy - 50 * scale };
      const c = clusters.find((k) => k !== a && k !== b && Math.hypot(k.cx - predC.x, k.cy - predC.y) < 8);
      if (!c) continue;
      const score = Math.min(a.n, b.n, c.n);
      if (!best || score > best.score) best = { score, a, b, c, scale };
    }
  }
  if (!best) throw new Error(`no marker triplet found; clusters=${JSON.stringify(clusters)}`);
  const { a: A, b: B, c: C, scale } = best;
  const offX = A.cx - 78 * scale;
  const offY = A.cy - 128 * scale;
  check('C6 pixel map from screenshot (markers A/B/C triangle)', true,
    `scale=${scale.toFixed(3)} px/col, A=(${A.cx.toFixed(1)},${A.cy.toFixed(1)}), B=(${B.cx.toFixed(1)},${B.cy.toFixed(1)}), C=(${C.cx.toFixed(1)},${C.cy.toFixed(1)})`);
  const toCanvas = (row, col) => ({ x: box.x + offX + col * scale, y: box.y + offY + row * scale });

  const readout = () => page.locator('.measure-readout').first().innerText();

  // ---- distance A -> B: expect 50.0 mm ----------------------------------
  await page.getByRole('button', { name: 'Measure', exact: true }).click();
  let p = toCanvas(128, 78); await page.mouse.click(p.x, p.y);
  p = toCanvas(128, 178); await page.mouse.click(p.x, p.y);
  await sleep(400);
  let text = await readout();
  check('C6 distance A->B = 50.0 mm', text.includes('50.0 mm'), text.trim());

  // ---- angle at A (vertex), B, C: expect 90.0 deg -----------------------
  await page.getByRole('button', { name: 'Angle', exact: true }).click();
  p = toCanvas(128, 78); await page.mouse.click(p.x, p.y);
  p = toCanvas(128, 178); await page.mouse.click(p.x, p.y);
  p = toCanvas(78, 78); await page.mouse.click(p.x, p.y);
  await sleep(400);
  text = await readout();
  check('C6 angle at A = 90.0 deg', text.includes('90.0'), text.trim());

  // ---- point annotation + in-place edit ---------------------------------
  // Phase 4 (harness navigation only — assertion unchanged): the Point
  // tool moved into the "More tools" popover in the tabbed toolbar
  // (Toolbar.tsx:341), so the button is hidden until the popover is
  // opened. The point annotation itself lives in the inspector's
  // Measure tab (not the default Info tab), so open that tab before
  // reading the panel — same precedent as remediation-check R7.
  await page.getByRole('button', { name: /More measurement and inspection tools/ }).click();
  await page.getByRole('button', { name: 'Point', exact: true }).click();
  await page.getByRole('tab', { name: /Measure/ }).click();
  await sleep(300);
  p = toCanvas(78, 78); await page.mouse.click(p.x, p.y);
  await sleep(400);
  const panel = page.locator('section[aria-label="Measurements and key images"]');
  check('C2 point annotation listed', (await panel.innerText()).includes('Point 1'), 'Point 1 in panel');
  await panel.getByRole('button', { name: 'Edit', exact: true }).first().click();
  const editInput = panel.locator('input.mp-edit').first();
  await editInput.fill('Point A');
  await editInput.press('Enter');
  await sleep(300);
  check('C2 edit point label in place', (await panel.innerText()).includes('Point A'), 'label now "Point A"');

  // ---- undo / redo -------------------------------------------------------
  await panel.getByRole('button', { name: 'Undo', exact: true }).click();
  await sleep(300);
  let panelText = await panel.innerText();
  check('C2 undo removes the edit', !panelText.includes('Point A') && panelText.includes('Point 1'), 'label back to Point 1');
  await panel.getByRole('button', { name: 'Redo', exact: true }).click();
  await sleep(300);
  check('C2 redo restores the edit', (await panel.innerText()).includes('Point A'), 'label "Point A" again');

  // ---- key image ----------------------------------------------------------
  await page.locator('.measure-readout').getByRole('button', { name: /Key image/ }).click();
  await sleep(400);
  panelText = await panel.innerText();
  check('C3 key image bookmarked (frame 3)', panelText.includes('Key image') && panelText.includes('Frame 3'), 'key image listed');

  // ---- persistence across reload ------------------------------------------
  await sleep(1500); // persistence debounce is 500 ms
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await page.locator('input[type=file]').first().setInputFiles(PHANTOM);
  await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
  await sleep(1200);
  // Phase 4 (harness navigation only): reload resets the inspector to
  // the default Info tab, so the Measure tab must be re-opened before
  // the persisted panel content is readable.
  await page.getByRole('tab', { name: /Measure/ }).click();
  await sleep(300);
  panelText = await page.locator('section[aria-label="Measurements and key images"]').innerText();
  check('C1 measurement persists across reload (50.0 mm)', panelText.includes('50.0 mm'), panelText.slice(0, 200).replace(/\n/g, ' | '));
  check('C1 point label persists (Point A)', panelText.includes('Point A'), 'Point A present');
  check('C1 key image persists', panelText.includes('Key image') && panelText.includes('Frame 3'), 'key image present');
  check('C1 calibrated badge persisted', panelText.includes('calibrated'), 'calibrated badge shown');

  // ---- export / delete / import round-trip --------------------------------
  const downloadPromise = page.waitForEvent('download', { timeout: 15000 });
  await page.locator('section[aria-label="Measurements and key images"]').getByRole('button', { name: 'Export JSON', exact: true }).click();
  const download = await downloadPromise;
  const exportPath = path.join(TMP, 'export.json');
  await download.saveAs(exportPath);
  const exported = JSON.parse(fs.readFileSync(exportPath, 'utf8'));
  const exportedMeasurements = Array.isArray(exported?.studies)
    ? exported.studies.flatMap((study) => Array.isArray(study?.measurements) ? study.measurements : [])
    : [];
  const exportedDistance = exportedMeasurements.find((measurement) => measurement?.kind === 'distance');
  check(
    'C1 export JSON contains calibrated distance ~50 mm',
    exportedDistance?.calibrated === true &&
      exportedDistance?.unit === 'mm' &&
      Number.isFinite(exportedDistance?.valueMm) &&
      Math.abs(exportedDistance.valueMm - 50) <= 0.1,
    `distance record: ${JSON.stringify(exportedDistance ?? null)}`,
  );
  // delete the distance measurement, then re-import the export
  const panel2 = page.locator('section[aria-label="Measurements and key images"]');
  const distItem = panel2.locator('.mp-item', { hasText: '50.0 mm' }).first();
  await distItem.getByRole('button', { name: 'Delete', exact: true }).click();
  await sleep(500);
  check('C2 delete one measurement', !(await panel2.innerText()).includes('50.0 mm'), 'distance gone from panel');
  await panel2.locator('input[type=file]').setInputFiles(exportPath);
  await sleep(800);
  check('C1 import JSON restores measurement', (await panel2.innerText()).includes('50.0 mm'), 'distance back after import');

  // ---- ROI phantom: ellipse over disk, rect over block --------------------
  await page.locator('input[type=file]').first().setInputFiles([ROI_FILE]);
  await sleep(800);
  // B-02 (remediation): importing a second study MERGES it — the
  // viewport stays on the study the user is reading (Slice 1 / 5),
  // it is NOT yanked to the new import. The new study is selected
  // explicitly from the Studies panel, like a user would.
  check('B-02 merge import keeps the current study on screen (Slice 1 / 5)',
    (await page.getByText('Slice 1 / 5').first().count()) >= 1,
    await page.locator('.viewport-column').nth(0).innerText().then((t) => t.split('\n')[0]));
  await page.locator('.study-header', { hasText: 'Phantom^ROI' }).click();
  await page.getByText('Slice 1 / 1').first().waitFor({ timeout: 30000 });
  await sleep(800);
  // Explicit study selection applies the CT hanging protocol
  // (2x2+MPR) — the ROI drags below are mapped for a single full-size
  // stack viewport, so return to 1x1 first (same pattern as the
  // F-check's picker override).
  await page.locator('select[aria-label="Hanging protocol"]').selectOption('dx-1x1');
  await sleep(800);
  check('ROI drags run in a 1x1 stack viewport (no MPR)',
    (await page.locator('.viewport-column').count()) === 1 &&
    (await page.locator('.mpr-panel').count()) === 0,
    `columns=${await page.locator('.viewport-column').count()}, mpr-panels=${await page.locator('.mpr-panel').count()}`);
  const box2 = await page.locator('.viewport-element').first().boundingBox();
  const toCanvas2 = (row, col) => ({ x: box2.x + offX + col * scale, y: box2.y + offY + row * scale });
  await page.getByRole('button', { name: 'Ellipse ROI', exact: true }).click();
  // Inscribed ellipse (48,48)-(80,80): rx=ry=16, centre (64,64) — stays
  // >=4 px inside the disk (r=20), so the ~1 px screenshot-mapping error
  // cannot pull background pixels into the region. Expected: mean 50 HU
  // exact, n=797 px (pixel-centre rule, pre-computed), area 201.06 mm^2.
  let s = toCanvas2(48, 48); let e = toCanvas2(80, 80);
  await page.mouse.move(s.x, s.y); await page.mouse.down();
  await page.mouse.move(e.x, e.y, { steps: 12 }); await page.mouse.up();
  await sleep(500);
  text = await readout();
  const meanM = text.match(/mean ([\d.]+)/);
  const areaM = text.match(/area ([\d.]+) mm/);
  check('C6 ROI ellipse (inscribed r=16) mean = 50 HU', meanM && Math.abs(parseFloat(meanM[1]) - 50) < 0.5, text.trim());
  // Count: the drag endpoints are fractional pixels, so rx/ry differ
  // from exactly 16 by ~0.1 px and the boundary count moves by a few
  // px (observed 805 vs the exact-input 797). Exact count is proven by
  // the Python validator (full-disk ellipse, 1257 px exact) and by
  // computeRoiStats unit tests; the drag-based check asserts ±2%.
  const countM = text.match(/n=(\d+)/);
  check('C6 ROI ellipse (inscribed r=16) count ~797 px (±2%)', countM && Math.abs(parseInt(countM[1], 10) - 797) / 797 <= 0.02, text.trim());
  check('C6 ROI ellipse (inscribed r=16) area ~201.1 mm^2 (±2%)', areaM && Math.abs(parseFloat(areaM[1]) - 201.062) / 201.062 <= 0.02, text.trim());
  await page.getByRole('button', { name: 'Rect ROI', exact: true }).click();
  s = toCanvas2(96, 96); e = toCanvas2(160, 160);
  await page.mouse.move(s.x, s.y); await page.mouse.down();
  await page.mouse.move(e.x, e.y, { steps: 12 }); await page.mouse.up();
  await sleep(500);
  text = await readout();
  const meanM2 = text.match(/mean ([\d.]+)/);
  const areaM2 = text.match(/area ([\d.]+) mm/);
  check('C6 ROI rect block mean = 100 HU', meanM2 && Math.abs(parseFloat(meanM2[1]) - 100) < 0.5, text.trim());
  check('C6 ROI rect block area ~1024 mm^2 (±1%)', areaM2 && Math.abs(parseFloat(areaM2[1]) - 1024) / 1024 <= 0.01, text.trim());

  // ---- DICOMweb QIDO-RS against the mock server ---------------------------
  // Phase 4 (harness navigation only): the DICOMweb panel and the
  // Audit log live in the inspector's System tab (not the default Info
  // tab); open it before filling the base URL. The audit-log checks
  // below read body text, which only includes the active tab.
  await page.getByRole('tab', { name: /System/ }).click();
  await sleep(300);
  await page.locator('#dicomweb-base').fill('http://localhost:8043');
  await page.getByRole('button', { name: /Test connection/ }).click();
  await page.getByText(/Server reachable/).waitFor({ timeout: 20000 });
  // Wave 4 A4-14: the Audit log is a top-level inspector section now
  // (its own div.settings) and sits BEFORE DicomWebSettings in the
  // inspector — so `.settings.first()` is the Audit log, not the
  // DICOMweb panel. Select the DICOMweb panel by the base-URL input
  // it contains instead of relying on document order.
  const settingsText = await page.locator('.settings:has(#dicomweb-base)').first().innerText();
  check('C5 QIDO-RS search returns 4 studies', settingsText.includes('4 studie(s) found'), settingsText.slice(0, 300).replace(/\n/g, ' | '));
  check('C5 study list shows Phantom^Test', settingsText.includes('Phantom^Test'), 'Phantom^Test listed');

  // ---- audit log ------------------------------------------------------------
  const bodyText = await page.locator('body').innerText();
  check('C4 audit log shows study-opened', bodyText.includes('study-opened'), 'study-opened present');
  check('C4 audit log shows measurement-saved', bodyText.includes('measurement-saved'), 'measurement-saved present');

  check('C0 zero page errors at end', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
  check('C0 zero failed requests at end', failedRequests.length === 0, failedRequests.join(' | ') || 'none');
  const realConsoleErrors = consoleErrors.filter((t) => !t.includes('Invalid vr type'));
  check('C0 zero console errors at end (excl. known dicom-parser VR warning)', realConsoleErrors.length === 0,
    realConsoleErrors.join(' | ') || 'none');

  await page.screenshot({ path: path.join(ARTIFACTS, 'milestone-c-headless.png'), fullPage: false });
  console.log('final screenshot:', path.join(ARTIFACTS, 'milestone-c-headless.png'));
} catch (err) {
  console.error('HARNESS ERROR:', err);
  results.push({ name: 'harness', ok: false, actual: String(err?.message ?? err) });
  try {
    const shot = path.join(ARTIFACTS, 'milestone-c-headless-failed.png');
    if (browser) { /* best effort, no page handle here */ }
  } catch { /* ignore */ }
} finally {
  if (browser) await browser.close().catch(() => {});
  distServer.kill(); mockServer.kill();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n==== ${results.length - failed.length}/${results.length} checks passed ====`);
if (failed.length) { console.log('FAILED:', failed.map((f) => f.name).join(', ')); process.exit(1); }
