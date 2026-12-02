#!/usr/bin/env node
/**
 * Import-integrity headless check (B-03 / B-06 / B-07 / DIC-03 remediation).
 *
 * Serves apps/viewer/dist and drives the real UI in headless Chromium:
 *  - I1 phantom imports as Slice 1 / 5
 *  - I2 re-importing the same 5 files still shows Slice 1 / 5 (not 1 / 10)
 *    and a visible "Skipped 5 duplicate files" warning (B-03)
 *  - I3 truncated file (datasets/adversarial/ADV-truncated.dcm) is refused
 *    with an explicit import error, is NOT listed as a study, and throws
 *    no uncaught page error (B-06 / DIC-01 — auditor saw an uncaught
 *    RangeError and a bogus "Slice 1 / 1" study)
 *  - I4 no-PixelData file is refused with an explicit "No PixelData"
 *    error and is NOT listed as a study (B-07 / DIC-02)
 *  - I5 no-IPP file imports with a visible warning naming the missing
 *    Image Position (Patient) (DIC-03)
 *  - I6 zero-PixelSpacing file imports with a visible warning naming the
 *    zero PixelSpacing (DIC-03)
 *
 * Usage: node tests/headless/import-integrity-check.mjs
 * Requires a built dist (npm run build in apps/viewer) — run the
 * Milestone C check first if the dist is stale. Exits non-zero on failure.
 */
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const VIEWER = path.join(ROOT, 'apps/viewer');
const DIST = path.join(VIEWER, 'dist');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'viara-import-'));
const PROFILE = path.join(TMP, 'profile');

const PHANTOM = [1, 2, 3, 4, 5].map((n) => path.join(ROOT, 'datasets/synthetic-ct-phantom', `IM-000${n}.dcm`));
const TRUNCATED = path.join(ROOT, 'datasets/adversarial/ADV-truncated.dcm');
const NO_PIXELDATA = path.join(ROOT, 'datasets/adversarial/ADV-no-pixeldata.dcm');
const NO_IPP = path.join(ROOT, 'datasets/adversarial/ADV-no-ipp.dcm');
const ZERO_SPACING = path.join(ROOT, 'datasets/adversarial/ADV-zero-spacing.dcm');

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

try { execSync('fuser -k 4175/tcp 2>/dev/null || true'); } catch { /* nothing listening */ }
await sleep(500);

const distServer = startServer('python3', ['-m', 'http.server', '4175', '--directory', DIST], ROOT);

let browser;
try {
  if (!(await waitForHttp('http://localhost:4175/'))) throw new Error('dist server did not come up');
  console.log('server up: dist :4175');

  const executablePath = findChromium();
  console.log('chromium:', executablePath ?? '(playwright default)');
  browser = await chromium.launch({
    executablePath,
    args: ['--no-sandbox', '--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader'],
  });
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();
  const pageErrors = [];
  const failedRequests = [];
  const consoleErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('requestfailed', (r) => failedRequests.push(`${r.url()} ${r.failure()?.errorText ?? ''}`));
  page.on('response', (r) => { if (r.status() >= 400) failedRequests.push(`${r.url()} HTTP ${r.status()}`); });

  await page.goto('http://localhost:4175/', { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  check('I0 app mounts (Viewer ready)', true, await page.title());

  const fileInput = () => page.locator('input[type=file]').first();
  const importErrorsText = async () => {
    const els = page.locator('.import-errors');
    const n = await els.count();
    let out = '';
    for (let i = 0; i < n; i++) out += ` ${(await els.nth(i).innerText()).replace(/\n/g, ' | ')}`;
    return out;
  };

  // ---- I1/I2: phantom import, then re-import (B-03) ----------------------
  await fileInput().setInputFiles(PHANTOM);
  await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
  check('I1 phantom imports (Slice 1 / 5)', true, '5 files');
  await fileInput().setInputFiles(PHANTOM);
  await sleep(1500);
  const bodyAfterDup = await page.locator('body').innerText();
  check('I2 re-import still Slice 1 / 5 (not 1 / 10)', bodyAfterDup.includes('Slice 1 / 5') && !bodyAfterDup.includes('Slice 1 / 10'),
    'slice counter after second import');
  const dupErrors = await importErrorsText();
  check('I2 duplicate warning visible (Skipped 5 duplicate files)', /Skipped 5 duplicate files/.test(dupErrors), dupErrors.slice(0, 300) || '(no import-errors text)');

  // ---- I3: truncated file (B-06) ------------------------------------------
  const errorsBeforeTrunc = pageErrors.length;
  await fileInput().setInputFiles([TRUNCATED]);
  await sleep(1500);
  const bodyAfterTrunc = await page.locator('body').innerText();
  const truncErrors = await importErrorsText();
  check('I3 truncated file refused with explicit error', /ADV-truncated\.dcm/.test(truncErrors) && /truncated/i.test(truncErrors),
    truncErrors.slice(0, 300) || '(no import-errors text)');
  check('I3 truncated file NOT listed as a study (still Slice 1 / 5 only)',
    bodyAfterTrunc.includes('Slice 1 / 5') && !/Slice 1 \/ 1/.test(bodyAfterTrunc),
    'phantom study still the only one');
  check('I3 no uncaught page error on truncated import (was: RangeError)', pageErrors.length === errorsBeforeTrunc,
    pageErrors.slice(errorsBeforeTrunc).join(' | ') || 'none');

  // ---- I4: no-PixelData file (B-07) ----------------------------------------
  await fileInput().setInputFiles([NO_PIXELDATA]);
  await sleep(1500);
  const bodyAfterNoPix = await page.locator('body').innerText();
  const noPixErrors = await importErrorsText();
  check('I4 no-PixelData file refused with explicit error', /ADV-no-pixeldata\.dcm/.test(noPixErrors) && /No PixelData/.test(noPixErrors),
    noPixErrors.slice(0, 300) || '(no import-errors text)');
  check('I4 no-PixelData file NOT listed as a study (still Slice 1 / 5 only)',
    bodyAfterNoPix.includes('Slice 1 / 5') && !/Slice 1 \/ 1/.test(bodyAfterNoPix),
    'phantom study still the only one');

  // ---- I5/I6: DIC-03 warnings — each in a FRESH page ---------------------
  // The no-IPP and zero-spacing fixtures are both derived from the same
  // source slice (VOL-0013), so they share one SOP Instance UID: importing
  // the second after the first would correctly be skipped as a duplicate
  // (B-03). Each is therefore imported alone, in its own browser context
  // (clean IndexedDB), exactly as the auditor reproduced DIC-03.
  async function freshPageWithFile(file, sliceText) {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => pageErrors.push(String(e)));
    p.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
    await p.goto('http://localhost:4175/', { waitUntil: 'domcontentloaded' });
    await p.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
    await p.locator('input[type=file]').first().setInputFiles([file]);
    await p.getByText(sliceText).first().waitFor({ timeout: 30000 });
    await sleep(800);
    return { ctx, p, body: await p.locator('body').innerText() };
  }

  // ---- I5: no-IPP file imports with a visible warning (DIC-03) ------------
  const noIpp = await freshPageWithFile(NO_IPP, 'Slice 1 / 1');
  check('I5 no-IPP file imports (Slice 1 / 1)', true, 'volume slice imported');
  check('I5 missing-IPP warning visible at import', /Image Position \(Patient\).*missing/.test(noIpp.body),
    'warning names the missing IPP');
  check('I5 uncalibrated state visible', /uncalibrated/.test(noIpp.body), 'pixels-only badge/warning');
  await noIpp.ctx.close();

  // ---- I6: zero-PixelSpacing file imports with a visible warning (DIC-03) --
  const zero = await freshPageWithFile(ZERO_SPACING, 'Slice 1 / 1');
  check('I6 zero-spacing file imports (Slice 1 / 1)', true, 'volume slice imported');
  check('I6 zero-PixelSpacing warning visible at import', /PixelSpacing.*zero or invalid \(0, 0\)/.test(zero.body),
    'warning names the zero PixelSpacing');
  await zero.ctx.close();

  check('I0 zero page errors at end', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
  const realConsoleErrors = consoleErrors.filter((t) => !t.includes('Invalid vr type'));
  check('I0 zero console errors at end (excl. known dicom-parser VR warning)', realConsoleErrors.length === 0,
    realConsoleErrors.join(' | ') || 'none');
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
