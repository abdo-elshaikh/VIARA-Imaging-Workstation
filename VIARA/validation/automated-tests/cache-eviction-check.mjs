#!/usr/bin/env node
/**
 * cache-eviction-check.mjs — B-15 / PERF-003 headless eviction drive.
 *
 * The audit (PERF-003) found the 512 MB LRU budget exercised to at
 * most 0.4 MB (0.08%) in a browser: eviction never fired, and the
 * "3 images at slice 100" claim was path-dependent (auditor measured
 * 8). This check drives the REAL viewer in headless Chromium with a
 * scale series until the budget is crossed:
 *
 *   datasets/synthetic-scale-series/ — 260 slices, 1024x1024, 16-bit
 *   (2,097,152 B decoded per image; 256 images fill 512 MB exactly,
 *   the 257th recorded image must evict; 520 MB decoded total).
 *
 * It imports the series, navigates through it in +3 steps, and reads
 * the `.cache-status` line after every step, recording (slice, MB,
 * image count, JS heap). PASS requires:
 *   - eviction observed: the image count FALLS (or stops growing)
 *     while the MB figure stays at the ~512 MB budget — i.e. the LRU
 *     evicted least-recently-used entries instead of growing past
 *     the budget;
 *   - the cache NEVER exceeds 512 MB (sizeBytes <= budget after
 *     every step);
 *   - the viewport keeps rendering (final slice text matches, zero
 *     page errors).
 *
 * Results are printed as PASS/FAIL lines and written to
 * artifacts/validation/cache-eviction-results.json.
 *
 * Usage: node tests/headless/cache-eviction-check.mjs
 * Exits non-zero if any check fails. Slow by design (~2-4 min:
 * 260 x 2 MB files to import, ~86 navigations of 1024x1024 images
 * in SwiftShader). Run it when the VM is not loaded by other
 * headless checks — the renderer holds ~1 GB at the budget.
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
const SCALE = Array.from({ length: 260 }, (_, i) =>
  path.join(ROOT, 'datasets/synthetic-scale-series', `SCALE-${String(i + 1).padStart(4, '0')}.dcm`),
);
const BUDGET_MB = 512;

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
function parseCacheStatus(text) {
  const mb = text.match(/Cache ([\d.]+) MB \/ 512 MB/);
  const count = text.match(/· (\d+) images/);
  return {
    mb: mb ? parseFloat(mb[1]) : NaN,
    count: count ? parseInt(count[1], 10) : NaN,
    raw: text,
  };
}

// Preflight: free :4173 (a stale test server can shadow this run).
try { execSync('fuser -k 4173/tcp 2>/dev/null || true'); } catch { /* nothing listening */ }
await sleep(500);

const distServer = startServer('python3', ['-m', 'http.server', '4173', '--directory', DIST], ROOT);
let browser;
const samples = [];
try {
  if (!(await waitForHttp('http://localhost:4173/'))) throw new Error('dist server did not come up');
  console.log('server up: dist :4173');

  const executablePath = findChromium();
  browser = await chromium.launch({
    executablePath,
    args: ['--no-sandbox', '--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader'],
  });
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });

  await page.goto('http://localhost:4173/', { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  check('E0 app mounts (Viewer ready)', true, await page.title());

  // ---- import the 260-slice scale series ------------------------------
  const tImport = Date.now();
  await page.locator('input[type=file]').first().setInputFiles(SCALE);
  await page.getByText('Slice 1 / 260').first().waitFor({ timeout: 120000 });
  const importMs = Date.now() - tImport;
  check('E1 scale series imports (Slice 1 / 260)', true, `260 files in ${importMs} ms`);
  const afterImport = parseCacheStatus(await page.locator('.cache-status').innerText());
  check('E1 cache counts the initially shown image after import',
    Number.isFinite(afterImport.count) && afterImport.count >= 1, afterImport.raw);
  samples.push({ slice: 1, ...afterImport, heapMB: null });

  // ---- navigate in +3 steps until eviction fires ----------------------
  // Each navigation records the shown image + up to 2 prefetched
  // neighbours (3 x 2 MB = 6 MB per step). Eviction must fire once
  // 256 images (512 MB) are recorded — around slice 250.
  //
  // Eviction signal: the count PLATEAUS, it does not fall. Each put
  // past the budget evicts exactly one LRU entry before inserting,
  // so the count holds at 256 and the MB figure holds at 512.0 while
  // navigation keeps advancing (every new slice is still recorded —
  // without eviction the count would keep growing past 256 and the
  // MB past 512). A plateau of >=3 samples at 256 / 512.0 across
  // advancing slices therefore PROVES eviction fired.
  let maxCount = afterImport.count;
  let firstBudgetSample = null;
  let plateauSamples = 0;
  let evictionAt = null;
  let evictionSample = null;
  let overBudgetAt = null;
  const frameInput = page.locator('.viewport-column').nth(0).getByLabel(/Frame number/);
  // +3 steps until slice 250, then +1 steps to the end: the budget
  // fills at slice 256, and single steps past it give several
  // plateau samples (each a new slice recorded while the count
  // holds at 256) to prove eviction.
  const steps = [];
  for (let s = 4; s <= 250; s += 3) steps.push(s);
  for (let s = 251; s <= 260; s += 1) steps.push(s);
  for (const slice of steps) {
    await frameInput.fill(String(slice));
    await page.getByText(`Slice ${slice} / 260`).first().waitFor({ timeout: 60000 });
    await sleep(1200); // let the shown image + 2 prefetches land
    const status = parseCacheStatus(await page.locator('.cache-status').innerText());
    const heap = await page.evaluate(() => {
      const m = performance.memory;
      return m ? Math.round(m.usedJSHeapSize / 1048576) : null;
    });
    samples.push({ slice, ...status, heapMB: heap });
    if (Number.isFinite(status.mb) && status.mb > BUDGET_MB + 0.05 && !overBudgetAt) {
      overBudgetAt = { slice, ...status };
    }
    if (Number.isFinite(status.count)) {
      maxCount = Math.max(maxCount, status.count);
      if (Number.isFinite(status.mb) && status.mb >= 511.9 && firstBudgetSample === null) {
        firstBudgetSample = { slice, ...status, heapMB: heap };
      }
      if (firstBudgetSample !== null && status.count === maxCount && status.mb >= 511.9) {
        plateauSamples += 1;
        if (plateauSamples >= 3 && evictionAt === null) {
          evictionAt = slice;
          evictionSample = { slice, ...status, heapMB: heap, plateauCount: maxCount };
        }
      } else if (firstBudgetSample !== null) {
        plateauSamples = 0;
      }
    }
    console.log(`  slice ${slice}: ${status.raw} heap=${heap ?? '?'} MB`);
    // A few steps past the first eviction proof prove the viewport
    // keeps working after eviction; then stop (no need to walk to 260).
    if (evictionAt !== null && slice >= evictionAt + 9) break;
  }

  // ---- verdicts --------------------------------------------------------
  check('E2 eviction fired: count plateaus at 256 / 512.0 MB while slices advance',
    evictionAt !== null,
    evictionSample
      ? `plateau ${evictionSample.plateauCount} images / 512.0 MB across advancing slices, confirmed at slice ${evictionSample.slice} (${evictionSample.raw})`
      : `no plateau observed; max count ${maxCount}, first-budget sample ${JSON.stringify(firstBudgetSample)}, last sample ${JSON.stringify(samples[samples.length - 1])}`);
  check('E2 cache never exceeded the 512 MB budget',
    overBudgetAt === null,
    overBudgetAt ? `over budget at ${JSON.stringify(overBudgetAt)}` : `max ${Math.max(...samples.map((s) => s.mb))} MB`);
  const lastSlice = samples[samples.length - 1].slice;
  const sliceText = await page.locator('.viewport-column').nth(0).getByText(`Slice ${lastSlice} / 260`).innerText().catch(() => '');
  check('E3 viewport still renders after eviction (final slice visible)',
    sliceText.includes(`Slice ${lastSlice} / 260`), sliceText || '(no slice text)');
  // Console 'error' events include the known dicom-parser VR warning
  // ("Invalid vr type ox - using OW", one per decode — PERF-011,
  // non-blocking audit noise, also present in the auditors' own runs).
  // It is counted separately and does NOT fail the run; any other
  // console error, or any real pageerror, does.
  const knownVrWarnings = consoleErrors.filter((m) => m.includes('Invalid vr type ox')).length;
  const otherConsoleErrors = consoleErrors.filter((m) => !m.includes('Invalid vr type ox'));
  check('E3 zero page errors and zero non-VR-warning console errors through the eviction run',
    pageErrors.length === 0 && otherConsoleErrors.length === 0,
    (pageErrors.join(' | ') || 'no page errors') +
    (otherConsoleErrors.length ? `; console: ${otherConsoleErrors.join(' | ')}` : '') +
    `; known dicom-parser VR warnings excluded: ${knownVrWarnings} (PERF-011)`);

  const out = {
    check: 'cache-eviction',
    dataset: 'synthetic-scale-series (260 x 1024x1024x2 B = 520 MB decoded)',
    budgetMB: BUDGET_MB,
    importMs,
    evictionAtSlice: evictionAt,
    evictionSample,
    maxCount,
    maxMB: Math.max(...samples.map((s) => (Number.isFinite(s.mb) ? s.mb : 0))),
    pageErrors,
    consoleErrors,
    samples,
    results,
  };
  fs.mkdirSync(ARTIFACTS, { recursive: true });
  fs.writeFileSync(
    path.join(ARTIFACTS, 'cache-eviction-results.json'),
    JSON.stringify(out, null, 2),
  );
  console.log(`results: ${path.join(ARTIFACTS, 'cache-eviction-results.json')}`);
} finally {
  await browser?.close();
  distServer.kill();
}

const failed = results.filter((r) => !r.ok);
console.log(failed.length === 0
  ? `CACHE_EVICTION_RESULT PASS (${results.length}/${results.length})`
  : `CACHE_EVICTION_RESULT FAIL (${results.length - failed.length}/${results.length})`);
process.exitCode = failed.length === 0 ? 0 : 1;
