#!/usr/bin/env node
/**
 * Re-baseline probe for V4-v020-01 (stale "Loaded saved data" status line).
 *
 * The mount-load status ("Loaded saved data for N studie(s): ...") was never
 * cleared on close, so after close + re-import the Measure tab showed the
 * stale line next to "No measurements yet". The fix clears
 * persistenceStatus in handleCloseStudy and handleCloseAllStudies.
 *
 * Sequence (faithful to the V4 finding):
 *  1. mount, import phantom, create a distance measurement, wait for the
 *     debounced save (500 ms), reload
 *  2. mount-load restores the measurement AND sets the status line — but
 *     the storage block only renders with a study open, so re-import
 *     first, then assert "Loaded saved data" is present with
 *     "1 measurement(s)"
 *  3. click "Close study", re-import again
 *  4. open the Measure tab: assert "No measurements yet" AND NO
 *     "Loaded saved data" text anywhere in the Measurements panel
 *     (the .mp-storage block in particular).
 *
 * Serves apps/viewer/dist on :4173 (frees the port first), drives the real
 * UI in headless Chromium. Exits non-zero if any check fails.
 * Usage: node tests/headless/rebaseline-v4-status-check.mjs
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
const TMPBASE = process.env.TMPDIR || os.tmpdir();
const TMP = fs.mkdtempSync(path.join(TMPBASE, 'viara-v4status-'));
const PROFILE = path.join(TMP, 'profile');

const PHANTOM = [1, 2, 3, 4, 5].map((n) =>
  path.join(ROOT, 'datasets/synthetic-ct-phantom', `IM-000${n}.dcm`),
);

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

// Preflight: free the dist port (a stale test server can shadow this run).
try { execSync('fuser -k 4173/tcp 2>/dev/null || true'); } catch { /* nothing listening */ }

const distServer = startServer('python3', ['-m', 'http.server', '4173', '--directory', DIST], ROOT);
let browser;
const pageErrors = [];
const failedRequests = [];
try {
  if (!(await waitForHttp('http://localhost:4173/'))) throw new Error('dist server did not come up');
  console.log('server up: dist :4173');
  browser = await chromium.launch({
    executablePath: findChromium(),
    args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, userDataDir: PROFILE });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('requestfailed', (r) => failedRequests.push(`${r.url()} ${r.failure()?.errorText ?? ''}`));

  const panel = () => page.locator('section[aria-label="Measurements and key images"]');

  // ---- mount + import + measure ---------------------------------------
  await page.goto('http://localhost:4173/', { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  check('V4S0 app mounts (Viewer ready)', true, await page.title());
  await page.locator('input[type=file]').first().setInputFiles(PHANTOM);
  await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
  await page.locator('input[aria-label^="Frame number"]').first().fill('3');
  await page.getByText('Slice 3 / 5').first().waitFor({ timeout: 15000 });
  await sleep(800);
  const el = page.locator('.viewport-element').first();
  const box = await el.boundingBox();
  await page.getByRole('button', { name: 'Measure', exact: true }).click();
  await page.mouse.click(box.x + box.width * 0.35, box.y + box.height * 0.4);
  await page.mouse.click(box.x + box.width * 0.65, box.y + box.height * 0.6);
  await sleep(400);
  const readout = await page.locator('.measure-readout').first().innerText().catch(() => '');
  check('V4S1 distance measurement created', /mm/.test(readout), readout.trim());
  await sleep(1500); // persistence debounce is 500 ms

  // ---- reload: mount-load restores the measurement + sets the status --
  // The storage block only renders with a study open, so re-import first.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await page.locator('input[type=file]').first().setInputFiles(PHANTOM);
  await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
  await sleep(800);
  await page.getByRole('tab', { name: /Measure/ }).click();
  await page.locator('.mp-storage', { hasText: 'Loaded saved data' }).first().waitFor({ timeout: 15000 });
  const afterReload = await panel().innerText();
  check('V4S2 status line present after reload+reimport', afterReload.includes('Loaded saved data'), afterReload.slice(0, 220).replace(/\n/g, ' | '));
  check('V4S2 status counts 1 measurement', /1 measurement\(s\)/.test(afterReload), 'status counts the saved measurement');

  // ---- close, re-import -----------------------------------------------
  await page.getByRole('button', { name: 'Close study', exact: true }).click();
  await sleep(800);
  await page.locator('input[type=file]').first().setInputFiles(PHANTOM);
  await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
  await sleep(800);
  await page.getByRole('tab', { name: /Measure/ }).click();
  await sleep(500);
  const afterClose = await panel().innerText();
  check('V4S3 panel shows no measurements after close+reimport', /No measurements yet/.test(afterClose), afterClose.slice(0, 200).replace(/\n/g, ' | '));
  check('V4S4 stale status line GONE after close+reimport', !afterClose.includes('Loaded saved data'), afterClose.slice(0, 200).replace(/\n/g, ' | '));
  const storageText = await page.locator('.mp-storage').innerText().catch(() => '');
  check('V4S5 .mp-storage block has no stale line', !storageText.includes('Loaded saved data'), storageText.replace(/\n/g, ' | '));

  check('V4S6 zero page errors', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
  check('V4S6 zero failed requests', failedRequests.length === 0, failedRequests.join(' | ') || 'none');
} finally {
  if (browser) await browser.close().catch(() => {});
  distServer.kill();
  fs.rmSync(TMP, { recursive: true, force: true });
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length > 0) {
  console.log(`FAILED: ${failed.map((r) => r.name).join(', ')}`);
  process.exit(1);
}
