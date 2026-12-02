#!/usr/bin/env node
/**
 * Milestone F headless check (Playwright + software WebGL).
 *
 * Serves the exact apps/viewer/dist on :4173, drives the real UI in
 * headless Chromium, and checks F1–F5 end to end:
 *  - app mounts with zero page errors / failed requests
 *  - F1 hanging protocol: importing a CT study does NOT re-layout
 *    (1x1 stack stays); clicking the study header applies the CT
 *    protocol (2x2 + MPR); the picker override to DX returns 1x1 stack
 *  - F2 comparison: same-patient pair (synthetic-comparison) opens
 *    with date labels + patient banner; different-patient pair
 *    (synthetic-isolation, same name, different Patient IDs) is
 *    refused with an explicit error and no comparison view opens
 *  - F3 sync: with the shared-FoR comparison pair, Link scroll is
 *    enabled and moving the current viewport to slice 3 moves the
 *    prior viewport to slice 3; Link window can be enabled
 *  - F4 performance: 200-slice series imports (timed), cache status
 *    shows the 512 MB budget and grows with prefetch, rapid
 *    navigation settles on the last requested slice
 *  - F5 export: with an image loaded the panel shows derivation
 *    metadata + the exact NON-DIAGNOSTIC label and Download PNG
 *    produces a 64x184 PNG (image + 120 px footer); with no image
 *    the download is disabled (checked at mount, before any import)
 *
 * Tolerances are pre-declared in artifacts/validation/milestone-f-tolerances.md.
 * Usage: node tests/headless/milestone-f-check.mjs
 * Exits non-zero if any check fails. Final screenshot goes to
 * artifacts/validation/milestone-f-headless.png.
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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'viara-f-'));

const VOLUME = Array.from({ length: 24 }, (_, i) =>
  path.join(ROOT, 'datasets/synthetic-volume-phantom', `VOL-${String(i + 1).padStart(4, '0')}.dcm`),
);
const LARGE = Array.from({ length: 200 }, (_, i) =>
  path.join(ROOT, 'datasets/synthetic-large-series', `LARGE-${String(i + 1).padStart(4, '0')}.dcm`),
);
const CMP_CURRENT = [1, 2, 3].map((i) =>
  path.join(ROOT, 'datasets/synthetic-comparison/current', `CMP-CURRENT-${String(i).padStart(4, '0')}.dcm`),
);
const CMP_PRIOR = [1, 2, 3].map((i) =>
  path.join(ROOT, 'datasets/synthetic-comparison/prior', `CMP-PRIOR-${String(i).padStart(4, '0')}.dcm`),
);
const ISO = [1, 2].flatMap((i) => [
  path.join(ROOT, 'datasets/synthetic-isolation', `ISO-A-${String(i).padStart(4, '0')}.dcm`),
  path.join(ROOT, 'datasets/synthetic-isolation', `ISO-B-${String(i).padStart(4, '0')}.dcm`),
]);

// Ground truth (datasets/ground-truth.json): same-patient pair shares
// Patient ID VIARA-CMP-001; the isolation pair shares a NAME only.
const CMP_CURRENT_UID = '1.2.826.0.1.3680043.8.498.66935906374440902170174507792457977756';
const CMP_PRIOR_UID = '1.2.826.0.1.3680043.8.498.14099607594034496420000448534967917549';
const ISO_A_UID = '1.2.826.0.1.3680043.8.498.63670198670743084921363012413450714471';
const ISO_B_UID = '1.2.826.0.1.3680043.8.498.25973082036611962513080466720512983444';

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
  check('F0 app mounts (Viewer ready)', true, await page.title());
  check('F0 zero page errors on mount', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
  check('F0 zero failed requests on mount', failedRequests.length === 0, failedRequests.join(' | ') || 'none');

  // ---- F5 (empty viewport): download refused before any import --------
  const exportPanel = page.locator('.inspector', { hasText: 'Export PNG' });
  const downloadBtn = exportPanel.getByRole('button', { name: 'Download PNG', exact: true });
  check('F5 export refused on empty viewport (button disabled)', await downloadBtn.isDisabled(), 'disabled=true');
  const exportText = await exportPanel.innerText();
  check('F5 export panel shows exact NON-DIAGNOSTIC label',
    exportText.includes('NON-DIAGNOSTIC — derived image'),
    exportText.replace(/\n/g, ' | ').slice(0, 200));

  // ---- F1: import the CT volume phantom ---------------------------------
  const tImportVol = Date.now();
  await page.locator('input[type=file]').first().setInputFiles(VOLUME);
  await page.getByText('Slice 1 / 24').first().waitFor({ timeout: 30000 });
  const importVolMs = Date.now() - tImportVol;
  check('F1 volume phantom imports (Slice 1 / 24)', true, `24 files in ${importVolMs} ms`);
  // Import auto-select must NOT apply the protocol: still 1x1 stack.
  check('F1 import does NOT re-layout (still 1 viewport, no MPR)',
    (await page.locator('.viewport-column').count()) === 1 &&
    (await page.locator('.mpr-panel').count()) === 0,
    `columns=${await page.locator('.viewport-column').count()}, mpr-panels=${await page.locator('.mpr-panel').count()}`);

  // Click the study header: explicit study selection applies the CT protocol.
  const tProtocol = Date.now();
  await page.locator('.study-header').first().click();
  await page.locator('.mpr-panel').first().waitFor({ timeout: 30000 });
  const protocolMs = Date.now() - tProtocol;
  const pickerValue = await page.locator('select[aria-label="Hanging protocol"]').inputValue();
  check('F1 CT protocol applies on study select (MPR renders)',
    true, `MPR visible ${protocolMs} ms after click (budget 10 s)`);
  check('F1 protocol picker shows the CT protocol (ct-2x2-mpr)',
    pickerValue === 'ct-2x2-mpr', `picker=${pickerValue}`);
  check('F1 CT protocol time within 10 s headless budget', protocolMs <= 10000, `${protocolMs} ms`);

  // Picker override: DX 1x1 returns to a single stack viewport.
  await page.locator('select[aria-label="Hanging protocol"]').selectOption('dx-1x1');
  await sleep(800);
  check('F1 picker override to DX 1x1 (1 viewport, MPR gone)',
    (await page.locator('.viewport-column').count()) === 1 &&
    (await page.locator('.mpr-panel').count()) === 0,
    `columns=${await page.locator('.viewport-column').count()}, mpr-panels=${await page.locator('.mpr-panel').count()}`);
  check('F1 picker keeps the session override (dx-1x1)',
    (await page.locator('select[aria-label="Hanging protocol"]').inputValue()) === 'dx-1x1',
    'picker=dx-1x1');

  // ---- F4: 200-slice large series ---------------------------------------
  const tImportLarge = Date.now();
  await page.locator('input[type=file]').first().setInputFiles(LARGE);
  await sleep(800);
  // B-02 (remediation): a merge import no longer auto-selects the new
  // study — the viewport stays on the volume phantom. Select the
  // large series explicitly (the dx-1x1 session override stays in
  // force, so the layout stays 1x1).
  await page.locator('.study-header', { hasText: 'Phantom^LargeSeries' }).click();
  await page.getByText('Slice 1 / 200').first().waitFor({ timeout: 60000 });
  const importLargeMs = Date.now() - tImportLarge;
  check('F4 200-slice series imports (Slice 1 / 200)', true, `200 files in ${importLargeMs} ms`);
  check('F4 large-series import within 60 s headless budget', importLargeMs <= 60000, `${importLargeMs} ms`);
  const cacheAfterImport = await page.locator('.cache-status').innerText();
  check('F4 cache status shows the 512 MB budget after import',
    cacheAfterImport.includes('/ 512 MB'), cacheAfterImport);
  // H1 (F LRU gap, fixed): the first image shown by the import is
  // LRU-counted at import/auto-select time, so the cache status is
  // correct immediately — it used to read "0 images" until the first
  // frame change. One image (slice 1) is shown, so count >= 1.
  const cacheImportCountM = cacheAfterImport.match(/· (\d+) images/);
  const cacheImportCount = cacheImportCountM ? parseInt(cacheImportCountM[1], 10) : NaN;
  check('F4 cache counts the initially shown image right after import (H1)',
    Number.isFinite(cacheImportCount) && cacheImportCount >= 1, cacheAfterImport);
  // Navigate deep, then rapidly: prefetch + cancellable loads.
  await page.locator('.viewport-column').nth(0).getByLabel(/Frame number/).fill('100');
  await page.getByText('Slice 100 / 200').first().waitFor({ timeout: 30000 });
  await sleep(1500); // prefetch (max 2, fire-and-forget) settles
  const cacheAt100 = await page.locator('.cache-status').innerText();
  const cacheCountM = cacheAt100.match(/· (\d+) images/);
  const cacheCount = cacheCountM ? parseInt(cacheCountM[1], 10) : NaN;
  check('F4 cache grows past the single shown image (prefetch ran)',
    Number.isFinite(cacheCount) && cacheCount >= 3, cacheAt100);
  check('F4 cache stays far under the 512 MB budget',
    cacheAt100.includes('/ 512 MB') && !cacheAt100.includes('512.0 MB'), cacheAt100);
  // Rapid navigation: 100 -> 50 in quick succession; the viewport
  // must settle on the LAST requested slice, not a stale load.
  await page.locator('.viewport-column').nth(0).getByLabel(/Frame number/).fill('50');
  await page.getByText('Slice 50 / 200').first().waitFor({ timeout: 30000 });
  check('F4 rapid navigation settles on the last requested slice (50/200)',
    true, await page.locator('.viewport-column').nth(0).getByText('Slice 50 / 200').innerText());

  // ---- F5: PNG export of the loaded viewport ----------------------------
  const exportText2 = await exportPanel.innerText();
  // The panel renders the metadata as a key/value table, so the
  // keys appear without the ': ' separator; 'Window Width' /
  // 'Window Center' / 'Exported' only come from the export panel
  // (the Metadata panel shows WW/WL as 'WW 400 / WL 40').
  check('F5 export panel shows derivation metadata (UIDs + window + date)',
    exportText2.includes('Study UID') && exportText2.includes('Series UID') &&
    exportText2.includes('SOP UID') && exportText2.includes('Window Width') &&
    exportText2.includes('Window Center') && exportText2.includes('Exported'),
    exportText2.replace(/\n/g, ' | ').slice(0, 300));
  check('F5 download enabled once an image is loaded', !(await downloadBtn.isDisabled()), 'enabled=true');
  const downloadPromise = page.waitForEvent('download', { timeout: 15000 });
  await downloadBtn.click();
  const download = await downloadPromise;
  const pngPath = path.join(TMP, 'export.png');
  await download.saveAs(pngPath);
  const pngInfo = await new Promise((resolve, reject) => {
    execFile('python3', ['-c',
      'import sys; from PIL import Image; im = Image.open(sys.argv[1]); ' +
      'px = im.convert("L"); w, h = im.size; ' +
      'footer = [px.getpixel((x, y)) for y in range(h - 120, h) for x in range(0, w, 4)]; ' +
      'body = [px.getpixel((x, y)) for y in range(0, h - 120) for x in range(0, w, 4)]; ' +
      'print(f"{w}x{h} footerMean={sum(footer)/len(footer):.1f} bodyMax={max(body)}")',
      pngPath], (err, stdout) => (err ? reject(err) : resolve(stdout.trim())));
  });
  // AUD-15 (remediation): the export canvas is widened so the footer
  // metadata lines (full Study/Series/SOP UIDs) fit — the footer must
  // never be cut off at the image width. Height is still image height
  // + 120 px; width is >= the image width (615 px for the 64 px LARGE
  // slice whose UID lines need ~595 px at 13 px monospace). The old
  // exact-64x184 assertion encoded the pre-AUD-15 behaviour (UID text
  // running off the edge) and is retired here.
  const pngDims = pngInfo.match(/^(\d+)x(\d+)/);
  const pngW = pngDims ? parseInt(pngDims[1] ?? '0', 10) : NaN;
  const pngH = pngDims ? parseInt(pngDims[2] ?? '0', 10) : NaN;
  check('F5 exported PNG is image height + 120 px footer, widened to fit the metadata (AUD-15)',
    pngH === 184 && Number.isFinite(pngW) && pngW >= 64, pngInfo);
  const footerMean = parseFloat((pngInfo.match(/footerMean=([\d.]+)/) || [])[1] ?? 'NaN');
  check('F5 exported PNG footer is dark (#111111 band)', Number.isFinite(footerMean) && footerMean < 50, pngInfo);

  // ---- F2/F3: same-patient comparison ------------------------------------
  await page.locator('input[type=file]').first().setInputFiles([...CMP_CURRENT, ...CMP_PRIOR]);
  await sleep(1500);
  await page.locator('select[aria-label="Current study for comparison"]').selectOption(CMP_CURRENT_UID);
  await page.locator('select[aria-label="Prior study for comparison"]').selectOption(CMP_PRIOR_UID);
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await page.locator('.comparison-view').first().waitFor({ timeout: 30000 });
  const cmpText = await page.locator('.comparison-view').innerText();
  check('F2 same-patient comparison opens (both study groups)',
    cmpText.includes('Current study') && cmpText.includes('Prior study'),
    cmpText.replace(/\n/g, ' | ').slice(0, 300));
  check('F2 patient-identity banner shows the shared Patient ID',
    cmpText.includes('VIARA-CMP-001'), cmpText.replace(/\n/g, ' | ').slice(0, 200));
  check('F2 study-date labels shown (2026-01-15 current, 2025-12-01 prior)',
    cmpText.includes('2026-01-15') && cmpText.includes('2025-12-01'),
    cmpText.replace(/\n/g, ' | ').slice(0, 300));
  const priorFirstSlice = page.locator('.comparison-group').nth(1).getByText('Slice 1 / 3');
  await priorFirstSlice.first().waitFor({ timeout: 15000 });
  check('F2 prior viewport shows its first slice (Slice 1 / 3)',
    (await priorFirstSlice.count()) >= 1,
    `prior group Slice 1 / 3 matches=${await priorFirstSlice.count()}`);

  // ---- F3: linked scroll (shared Frame of Reference) --------------------
  const linkScrollBox = page.locator('.comparison-picker input[type="checkbox"]').first();
  check('F3 link-scroll control is enabled for the shared-FoR pair',
    await linkScrollBox.isEnabled(), 'enabled=true');
  await linkScrollBox.check();
  await sleep(300);
  await page.locator('.comparison-group').nth(0).getByLabel(/Frame number/).fill('3');
  await page.locator('.comparison-group').nth(0).getByText('Slice 3 / 3').first().waitFor({ timeout: 15000 });
  await sleep(800);
  const priorSlice3 = await page.locator('.comparison-group').nth(1).getByText('Slice 3 / 3').count();
  check('F3 linked scroll moves the prior viewport to the same slice (3/3)',
    priorSlice3 >= 1, `prior Slice 3 / 3 matches=${priorSlice3}`);
  const linkWindowBox = page.locator('.comparison-picker input[type="checkbox"]').nth(1);
  check('F3 link-window control is enabled', await linkWindowBox.isEnabled(), 'enabled=true');
  await linkWindowBox.check();
  await sleep(300);
  // Change WW on the current viewport: the prior viewport must keep
  // rendering (linked VOI is applied, not a crash); the exact VOI
  // passthrough is covered by sync.test.ts (applyLinkedWindow).
  // Phase 4 (harness navigation only): the WW/WL number inputs live
  // inside the "Window Level & Cine controls" popover (Toolbar.tsx) —
  // open it before filling WW.
  await page.getByRole('button', { name: 'Window Level & Cine controls', exact: true }).click();
  await page.locator('label', { hasText: 'WW' }).locator('input[type="number"]').first().fill('800');
  await sleep(800);
  check('F3 linked window: prior viewport still renders after WW change',
    (await page.locator('.comparison-group').nth(1).getByText('Slice 3 / 3').count()) >= 1,
    'prior group still Slice 3 / 3');
  await page.locator('.comparison-picker').getByRole('button', { name: 'Exit comparison', exact: true }).click();
  await sleep(500);
  check('F2 exit comparison closes the comparison view',
    (await page.locator('.comparison-view').count()) === 0, 'comparison-view gone');

  // ---- F2: different-patient refusal (same name, different IDs) ---------
  await page.locator('input[type=file]').first().setInputFiles(ISO);
  await sleep(1500);
  await page.locator('select[aria-label="Current study for comparison"]').selectOption(ISO_A_UID);
  await page.locator('select[aria-label="Prior study for comparison"]').selectOption(ISO_B_UID);
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await sleep(800);
  const refusalText = await page.locator('.comparison-picker').innerText();
  check('F2 different-patient pair refused with an explicit error',
    refusalText.includes('Patient ID mismatch'),
    refusalText.replace(/\n/g, ' | ').slice(0, 300));
  check('F2 refusal opens no comparison view',
    (await page.locator('.comparison-view').count()) === 0, 'no comparison-view');

  check('F0 zero page errors at end', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
  check('F0 zero failed requests at end', failedRequests.length === 0, failedRequests.join(' | ') || 'none');
  const realConsoleErrors = consoleErrors.filter((t) => !t.includes('Invalid vr type'));
  check('F0 zero console errors at end (excl. known dicom-parser VR warning)', realConsoleErrors.length === 0,
    realConsoleErrors.join(' | ') || 'none');

  await page.screenshot({ path: path.join(ARTIFACTS, 'milestone-f-headless.png'), fullPage: false });
  console.log('final screenshot:', path.join(ARTIFACTS, 'milestone-f-headless.png'));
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
