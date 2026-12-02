#!/usr/bin/env node
/**
 * Milestone D headless probe (Playwright + software WebGL).
 *
 * Drives the real UI in headless Chromium against the production build
 * and records what actually happens on the MPR path — it does NOT
 * assert a GPU-machine result, because this VM has no GPU and
 * software WebGL may or may not let a VolumeViewport construct
 * (Cornerstone throws when CPU fallback rendering is on).
 *
 * Probes, in order:
 *  D2a valid volume phantom (24 slices) -> MPR: either the three
 *      orthographic viewports come up (phase=ready, crosshair at the
 *      sphere centre, plane indices 13/33/33) or the explicit
 *      "MPR/3D requires WebGL" state appears. Either outcome is
 *      recorded, not forced.
 *  D4  if ready: switch the axial pane to MIP and check the pane is
 *      labelled "MIP — 10 mm slab" and the computeProjection
 *      cross-check reads 100 HU at the crosshair.
 *  D5  if ready: open the 3D slot and check the preset control exists.
 *  D2b bad-geometry series (bad-gap) -> MPR: expect the refusal banner
 *      with an explicit volume.ts error code (slice-gap) and stack
 *      mode retained.
 *  D2c single-slice series -> the MPR toolbar button is disabled.
 *
 * Usage: node tests/headless/milestone-d-probe.mjs
 * Exits 0 when the probe ran to completion and recorded its outcomes
 * (individual outcomes are reported, not asserted, except the refusal
 * banner, which must appear — it does not depend on WebGL).
 * Screenshots go to artifacts/validation/milestone-d-headless*.png.
 */
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DIST = path.join(ROOT, 'apps/viewer/dist');
const ARTIFACTS = path.join(ROOT, 'artifacts/validation');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'viara-d-'));
const PROFILE = path.join(TMP, 'profile');

const VOLUME = Array.from({ length: 24 }, (_, i) =>
  path.join(ROOT, 'datasets/synthetic-volume-phantom', `VOL-${String(i + 1).padStart(4, '0')}.dcm`),
);
const BAD_GAP = [1, 2, 3, 4, 5].map((n) =>
  path.join(ROOT, 'datasets/synthetic-volume-bad-geometry/bad-gap', `BAD-GAP-000${n}.dcm`),
);
const ROI_FILE = path.join(ROOT, 'datasets/synthetic-roi-phantom/ROI-0001.dcm');

const results = [];
function note(name, ok, actual) {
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

try { execSync('fuser -k 4173/tcp 2>/dev/null || true'); } catch { /* nothing listening */ }
await sleep(500);

const distServer = startServer('python3', ['-m', 'http.server', '4173', '--directory', DIST], ROOT);
let browser;
let refusalOk = false;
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

  await page.goto('http://localhost:4173/', { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  note('D0 app mounts (Viewer ready)', true, await page.title());

  // ---- D2a: valid volume phantom ---------------------------------------
  await page.locator('input[type=file]').first().setInputFiles(VOLUME);
  await page.getByText('Slice 1 / 24').first().waitFor({ timeout: 30000 });
  note('D2a volume phantom imports (Slice 1 / 24)', true, '24 files');
  await page.getByRole('button', { name: 'MPR', exact: true }).click();
  // Either the MPR panel reaches ready, the WebGL gate fires, or an
  // error/refusal appears. Wait for any terminal state.
  await page.locator('[data-mpr-phase], .mpr-refusal').first().waitFor({ timeout: 60000 });
  await sleep(1500);
  const phase = await page.locator('[data-mpr-phase]').first().getAttribute('data-mpr-phase').catch(() => null);
  const bodyText = await page.locator('body').innerText();
  console.log('D2a MPR phase:', phase ?? '(no panel — refusal banner?)');
  if (phase === 'ready') {
    note('D2a MPR viewports ready (WebGL available headless)', true, `phase=${phase}`);
    const crosshair = await page.locator('.mpr-crosshair').first().innerText().catch(() => '');
    note('D3 crosshair shown at the sphere centre (0,0,0)', crosshair.includes('x=0.0, y=0.0, z=0.0'), crosshair.trim());
    const paneText = await page.locator('.mpr-pane').first().innerText();
    note('D2a axial plane index 13 / 24 (centre slice)', paneText.includes('Plane 13 / 24'), paneText.split('\n').slice(0, 3).join(' | '));
    const canvases = await page.locator('.mpr-pane .viewport-element canvas').count();
    note('D2a three MPR canvases present', canvases === 3, `${canvases} canvases`);
    await page.screenshot({ path: path.join(ARTIFACTS, 'milestone-d-headless-mpr.png') });

    // ---- D4: MIP on the axial pane (crosshair still at the centre) -----
    // Runs BEFORE the D3 click/drag moves the crosshair off the sphere:
    // at the centre the MIP value must be 100 HU (sphere HU).
    await page.getByLabel('Axial projection').selectOption('mip');
    await sleep(800);
    const axialText = await page.locator('.mpr-pane').first().innerText();
    note('D4 axial pane labelled "MIP — 10 mm slab"', axialText.includes('MIP — 10 mm slab'), axialText.split('\n').slice(0, 4).join(' | '));
    note('D4 computeProjection cross-check reads 100 HU at crosshair', axialText.includes('MIP @ crosshair = 100.0 HU'), axialText.split('\n').filter((l) => l.includes('@ crosshair')).join(' | ') || 'no check line');
    await page.screenshot({ path: path.join(ARTIFACTS, 'milestone-d-headless-mip.png') });

    // ---- D3: click + drag the crosshair in the coronal pane --------------
    // NOTE: each MPR pane contains TWO `.viewport-element` divs — the
    // app's outer div and an inner div Cornerstone creates on
    // enableElement — so the pane must be picked by its aria-label,
    // not by nth() (nth(1) is the axial pane's inner div).
    // Click 30 px up-right of the centre (diagonal: OFF both reference
    // lines — a click exactly on a line selects the annotation instead
    // of jumping). Coronal viewUp is +Z, viewRight is +X, so the jump
    // should raise both x and z by ~7 mm.
    const coronalEl = page.locator('.viewport-element[aria-label="Coronal MPR viewport"]');
    const cbox = await coronalEl.boundingBox();
    const cx = cbox.x + cbox.width / 2;
    const cy = cbox.y + cbox.height / 2;
    await page.mouse.click(cx + 30, cy - 30);
    await sleep(800);
    const crosshairAfter = await page.locator('.mpr-crosshair').first().innerText().catch(() => '');
    const zMatch = crosshairAfter.match(/z=(-?[\d.]+)/);
    const zAfter = zMatch ? parseFloat(zMatch[1]) : NaN;
    note('D3 clicking in coronal moves the shared crosshair (z rises)', Number.isFinite(zAfter) && zAfter > 2, crosshairAfter.trim());
    const axialAfter = await page.locator('.mpr-pane').first().innerText();
    const planeMatch = axialAfter.match(/Plane (\d+) \/ 24/);
    const planeAfter = planeMatch ? parseInt(planeMatch[1], 10) : NaN;
    note('D3 linked viewports: axial plane follows the crosshair (13 -> higher)', Number.isFinite(planeAfter) && planeAfter > 13, `axial plane now ${planeAfter} / 24`);
    // Drag right 30 px starting ON the crosshair (its new screen spot
    // is the click point): x must rise by ~7 mm.
    const xBefore = parseFloat((crosshairAfter.match(/x=(-?[\d.]+)/) ?? [])[1] ?? 'NaN');
    await page.mouse.move(cx + 30, cy - 30);
    await page.mouse.down();
    await page.mouse.move(cx + 60, cy - 30, { steps: 10 });
    await page.mouse.up();
    await sleep(800);
    const crosshairDragged = await page.locator('.mpr-crosshair').first().innerText().catch(() => '');
    const xAfterDrag = parseFloat((crosshairDragged.match(/x=(-?[\d.]+)/) ?? [])[1] ?? 'NaN');
    note('D3 dragging the crosshair right in coronal raises x', Number.isFinite(xAfterDrag) && Number.isFinite(xBefore) && xAfterDrag > xBefore + 2, crosshairDragged.trim());

    // ---- D5: 3D slot ------------------------------------------------------
    await page.getByRole('button', { name: 'Show 3D', exact: true }).click();
    await sleep(2000);
    const preset = page.getByLabel('3D volume preset');
    note('D5 3D slot opens with preset selector', (await preset.count()) === 1, `preset value: ${await preset.inputValue().catch(() => '?')}`);
    await page.screenshot({ path: path.join(ARTIFACTS, 'milestone-d-headless-3d.png') });
    // Layout re-fit check: hiding 3D must not move the plane the
    // crosshair sits on (focal point restored across the re-fit).
    const axialBeforeHide = await page.locator('.mpr-pane').first().innerText();
    const planeBeforeHide = (axialBeforeHide.match(/Plane (\d+) \/ 24/) ?? [])[1];
    await page.getByRole('button', { name: 'Hide 3D', exact: true }).click();
    await sleep(1000);
    const axialAfterHide = await page.locator('.mpr-pane').first().innerText();
    const planeAfterHide = (axialAfterHide.match(/Plane (\d+) \/ 24/) ?? [])[1];
    note('D2a layout re-fit keeps the current plane (no jump on Hide 3D)', planeBeforeHide === planeAfterHide && planeBeforeHide !== undefined, `axial plane ${planeBeforeHide} -> ${planeAfterHide}`);
    await page.getByRole('button', { name: 'Back to stack view', exact: true }).click();
    await page.getByText('Slice 1 / 24').first().waitFor({ timeout: 15000 });
    note('D2a back to stack view', true, 'stack view restored');
  } else if (phase === 'webgl-unavailable') {
    const notice = await page.locator('.mpr-notice').first().innerText().catch(() => '');
    note('D2a WebGL gate fires explicitly (no crash, no silent failure)', notice.includes('MPR / 3D requires WebGL'), notice.slice(0, 120).replace(/\n/g, ' | '));
    console.log('NOTE: headless software WebGL did not expose WebGL to Cornerstone — MPR/3D render is NOT_VERIFIED here; GPU-machine check still required.');
    await page.screenshot({ path: path.join(ARTIFACTS, 'milestone-d-headless-webgl-gate.png') });
    await page.getByRole('button', { name: 'Back to stack view', exact: true }).click();
    await page.getByText('Slice 1 / 24').first().waitFor({ timeout: 15000 });
  } else {
    note('D2a MPR reached a terminal state (ready or WebGL gate)', false, `phase=${phase}`);
    await page.screenshot({ path: path.join(ARTIFACTS, 'milestone-d-headless-unexpected.png') });
  }

  // ---- D2b: bad-geometry series must be refused with a code ------------
  await page.locator('input[type=file]').first().setInputFiles(BAD_GAP);
  await sleep(800);
  // B-02 (remediation): a merge import no longer auto-selects the new
  // study — the viewport stays on the volume phantom. Select the
  // bad-gap study explicitly, like a user would, before opening MPR.
  // (Both volume studies are named "Phantom^Volume", so select by
  // PatientID, shown on the study card.)
  await page.locator('.study-card', { hasText: 'VIARA-VOLBAD-001' }).locator('.study-header').click();
  await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
  await page.getByRole('button', { name: 'MPR', exact: true }).click();
  await page.locator('.mpr-refusal').waitFor({ timeout: 60000 });
  const refusal = await page.locator('.mpr-refusal').first().innerText();
  refusalOk = refusal.includes('slice-gap') && refusal.includes('MPR refused');
  note('D2b bad-gap series refused with [slice-gap] code, stack mode kept', refusalOk, refusal.slice(0, 200).replace(/\n/g, ' | '));
  note('D2b stack view still shown after refusal', (await page.locator('.viewport-grid').count()) === 1, 'viewport-grid present');
  await page.screenshot({ path: path.join(ARTIFACTS, 'milestone-d-headless-refusal.png') });

  // ---- D2c: single-slice series -> MPR button disabled -------------------
  await page.locator('input[type=file]').first().setInputFiles([ROI_FILE]);
  await sleep(800);
  // B-02 (remediation): a merge import no longer auto-selects the new
  // study — select the ROI study explicitly, like a user would.
  await page.locator('.study-header', { hasText: 'Phantom^ROI' }).click();
  await page.getByText('Slice 1 / 1').first().waitFor({ timeout: 30000 });
  const mprBtn = page.getByRole('button', { name: 'MPR', exact: true });
  note('D2c MPR button disabled for a single-slice series', await mprBtn.isDisabled(), '1-slice series');

  note('D0 zero page errors at end', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
  const realConsoleErrors = consoleErrors.filter((t) => !t.includes('Invalid vr type'));
  note('D0 zero console errors at end (excl. known dicom-parser VR warning)', realConsoleErrors.length === 0,
    realConsoleErrors.join(' | ') || 'none');
} catch (err) {
  console.error('HARNESS ERROR:', err);
  results.push({ name: 'harness', ok: false, actual: String(err?.message ?? err) });
} finally {
  if (browser) await browser.close().catch(() => {});
  distServer.kill();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n==== ${results.length - failed.length}/${results.length} probe notes passed ====`);
if (!refusalOk) { console.log('REFUSAL CHECK FAILED — the volume.ts gate did not surface in the UI.'); process.exit(1); }
if (failed.length) { console.log('FAILED:', failed.map((f) => f.name).join(', ')); process.exit(1); }
