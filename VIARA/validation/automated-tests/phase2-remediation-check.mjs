#!/usr/bin/env node
/**
 * Phase-2 remediation headless verification (AUD-07, AUD-09, AUD-10,
 * PERF-004, PERF-006, PERF-008, SEC-02).
 *
 * Drives the real UI in headless Chromium against the production
 * build. Each section names the finding it proves:
 *
 *  P2-SEC02  A point label edited to a bare passphrase
 *            (`hunter2barepassphrase`) never appears in the audit-log
 *            panel (measurementSummary logs ids + numbers only; the
 *            redactor is the second line of defence), while the
 *            measurement-saved event is still recorded.
 *  P2-AUD07  Rescale matrix: the ROI phantom with four (slope,
 *            intercept) pairs — rect over the block and ellipse over
 *            the disk read the ground-truth HU for every pair (a
 *            double-rescale or a missed rescale would be off by
 *            hundreds of HU). The loader contract behind the
 *            `preScale.scalingParameters` heuristic is pinned from the
 *            installed dicom-image-loader 5.24.0 source (see the
 *            phase-2 report); this check is the empirical half.
 *  P2-AUD10  JPEG Baseline compressed DICOM: the main viewport path
 *            either decodes it or refuses it with an explicit error —
 *            never a blank viewport. An unassigned transfer syntax
 *            must produce an explicit error.
 *            STATUS (Wave 1 / A5-01): CLOSED at import — the file is
 *            refused in parseDicomFile with "Unsupported transfer
 *            syntax <uid>", so it never becomes a study and no
 *            viewport (black or otherwise) ever exists for it. The
 *            checks below assert the import refusal + zero studies,
 *            superseding the phase-2 expectation of a "Could not load
 *            stack" error inside the viewport.
 *  P2-AUD09  Multiframe file imports as ONE image (first frame only)
 *            AND the visible multiframe limitation note is on screen.
 *  P2-PERF004 Rapid navigation (10 frame jumps in ~1 s): cache growth
 *            is bounded to the slices actually shown plus one settled
 *            prefetch — no ~2.4 images per transient slice.
 *  P2-PERF006 10 open/close cycles with FORCED GC ( --expose-gc ):
 *            post-GC heap must return near the post-mount baseline.
 *  P2-PERF008 Close-all button: closes every study, empties the
 *            cache status to 0 images.
 *
 * Usage: node tests/headless/phase2-remediation-check.mjs [--keep-servers]
 * Exits non-zero if any check fails. Results are written to
 * artifacts/validation/phase2-remediation-results.json.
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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'viara-p2-'));

const PHANTOM = [1, 2, 3, 4, 5].map((n) => path.join(ROOT, 'datasets/synthetic-ct-phantom', `IM-000${n}.dcm`));
const ROI_FILE = path.join(ROOT, 'datasets/synthetic-roi-phantom/ROI-0001.dcm');
const RESCALE = JSON.parse(fs.readFileSync(path.join(ROOT, 'datasets/synthetic-rescale-matrix/ground-truth.json'), 'utf8'));
const JPEG_FILE = path.join(ROOT, 'datasets/synthetic-compressed/JPEG-0001.dcm');
const UNKNOWN_TS_FILE = path.join(ROOT, 'datasets/synthetic-compressed/UNKNOWN-TS-0001.dcm');
const MULTIFRAME_FILE = path.join(ROOT, 'datasets/synthetic-multiframe/MF-0001.dcm');
const LARGE = Array.from({ length: 200 }, (_, i) => path.join(ROOT, 'datasets/synthetic-large-series', `LARGE-${String(i + 1).padStart(4, '0')}.dcm`));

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
const cacheCount = (text) => {
  const m = text.match(/(\d+)\s+images/);
  return m ? parseInt(m[1], 10) : null;
};

/** Stddev of a viewport-element screenshot (0 = uniform black). */
function screenshotStddev(page, tag) {
  return (async () => {
    const shot = path.join(TMP, `shot-${tag}-${Date.now()}.png`);
    await page.locator('.viewport-element').first().screenshot({ path: shot });
    const code = [
      'import sys, statistics',
      'from PIL import Image',
      `im = Image.open(${JSON.stringify(shot)}).convert("L")`,
      'px = list(im.getdata())',
      'print(statistics.pstdev(px))',
    ].join('\n');
    return new Promise((resolve, reject) => {
      execFile('python3', ['-c', code], (err, stdout) => {
        if (err) return reject(err);
        resolve(parseFloat(stdout.trim()));
      });
    });
  })();
}

try { execSync('fuser -k 4173/tcp 2>/dev/null || true'); } catch { /* nothing listening */ }
await sleep(500);

const distServer = startServer('python3', ['-m', 'http.server', '4173', '--directory', DIST], ROOT);
const executablePath = findChromium();
console.log('chromium:', executablePath ?? '(playwright default)');

let browser;
try {
  if (!(await waitForHttp('http://localhost:4173/'))) throw new Error('dist server did not come up');
  console.log('server up: dist :4173');
  browser = await chromium.launch({
    executablePath,
    args: ['--no-sandbox', '--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader'],
  });

  async function newPage() {
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
    const page = await context.newPage();
    const pageErrors = [];
    const consoleErrors = [];
    page.on('pageerror', (e) => pageErrors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
    await page.goto('http://localhost:4173/', { waitUntil: 'domcontentloaded' });
    await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
    return { context, page, pageErrors, consoleErrors };
  }

  /** Pixel mapping from the CT phantom markers (copied from the C-check). */
  async function pixelMap(page) {
    await page.locator('input[type=file]').first().setInputFiles(PHANTOM);
    await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
    await page.locator('input[aria-label^="Frame number"]').first().fill('3');
    await page.getByText('Slice 3 / 5').first().waitFor({ timeout: 15000 });
    await sleep(800);
    const el = page.locator('.viewport-element').first();
    const box = await el.boundingBox();
    const shot = path.join(TMP, `viewport-${Date.now()}.png`);
    await el.screenshot({ path: shot });
    const { clusters } = await runMapMarkers(shot, 100);
    let best = null;
    for (let i = 0; i < clusters.length; i++) {
      for (let j = 0; j < clusters.length; j++) {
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
    }
    if (!best) throw new Error(`no marker triplet found; clusters=${JSON.stringify(clusters)}`);
    const { a: A, scale } = best;
    const offX = A.cx - 78 * scale;
    const offY = A.cy - 128 * scale;
    return { box, scale, offX, offY };
  }

  const readout = (page) => page.locator('.measure-readout').first().innerText();

  /** Draw the two C-check ROIs on the currently shown 1x1 ROI image. */
  async function roiMeans(page, map) {
    const box2 = await page.locator('.viewport-element').first().boundingBox();
    const toCanvas2 = (row, col) => ({ x: box2.x + map.offX + col * map.scale, y: box2.y + map.offY + row * map.scale });
    await page.getByRole('button', { name: 'Ellipse ROI', exact: true }).click();
    let s = toCanvas2(48, 48); let e = toCanvas2(80, 80);
    await page.mouse.move(s.x, s.y); await page.mouse.down();
    await page.mouse.move(e.x, e.y, { steps: 12 }); await page.mouse.up();
    await sleep(500);
    let text = await readout(page);
    const ellipseMean = parseFloat((text.match(/mean ([\d.\-]+)/) ?? [])[1] ?? 'NaN');
    await page.getByRole('button', { name: 'Rect ROI', exact: true }).click();
    s = toCanvas2(96, 96); e = toCanvas2(160, 160);
    await page.mouse.move(s.x, s.y); await page.mouse.down();
    await page.mouse.move(e.x, e.y, { steps: 12 }); await page.mouse.up();
    await sleep(500);
    text = await readout(page);
    const rectMean = parseFloat((text.match(/mean ([\d.\-]+)/) ?? [])[1] ?? 'NaN');
    return { ellipseMean, rectMean, text };
  }

  async function openRoiImage(page, file) {
    await page.locator('input[type=file]').first().setInputFiles([file]);
    await sleep(800);
    await page.locator('.study-header', { hasText: 'Phantom^ROI' }).click();
    await page.getByText('Slice 1 / 1').first().waitFor({ timeout: 30000 });
    await sleep(800);
    await page.locator('select[aria-label="Hanging protocol"]').selectOption('dx-1x1');
    await sleep(800);
  }

  // ---- P2-SEC02: bare passphrase label must not reach the audit log ----
  {
    const { context, page, pageErrors } = await newPage();
    try {
      const map = await pixelMap(page);
      // Phase 4 (harness navigation only — assertions unchanged): the
      // Point tool moved into the "More tools" popover (Toolbar.tsx),
      // and the Measurements panel lives in the inspector's Measure
      // tab (not the default Info tab) — open both before using them.
      await page.getByRole('button', { name: /More measurement and inspection tools/ }).click();
      await page.getByRole('button', { name: 'Point', exact: true }).click();
      const p = { x: map.box.x + map.offX + 78 * map.scale, y: map.box.y + map.offY + 78 * map.scale };
      await page.mouse.click(p.x, p.y);
      await sleep(400);
      await page.getByRole('tab', { name: /Measure/ }).click();
      await sleep(300);
      const panel = page.locator('section[aria-label="Measurements and key images"]');
      await panel.getByRole('button', { name: 'Edit', exact: true }).first().click();
      const editInput = panel.locator('input.mp-edit').first();
      await editInput.fill('hunter2barepassphrase');
      await editInput.press('Enter');
      await sleep(800);
      check('P2-SEC02 point label shows the passphrase in the panel (annotation itself)', (await panel.innerText()).includes('hunter2barepassphrase'), 'label visible in panel');
      // Wave 4 A4-14: the Audit log is a top-level inspector section
      // now (its own div.settings, a sibling of DicomWebSettings, not
      // nested inside it) — take the NEAREST settings ancestor of the
      // Audit log heading.
      // Phase 4 (harness navigation only): the Audit log lives in the
      // inspector's System tab — open it before clicking Refresh.
      await page.getByRole('tab', { name: /System/ }).click();
      await sleep(300);
      const auditSection = page.locator('h2', { hasText: 'Audit log' }).locator('xpath=ancestor::div[@class="settings"][1]');
      await auditSection.getByRole('button', { name: 'Refresh', exact: true }).click();
      await sleep(500);
      const auditText = await auditSection.innerText();
      check('P2-SEC02 audit log records measurement-saved', auditText.includes('measurement-saved'), auditText.slice(0, 300).replace(/\n/g, ' | '));
      check('P2-SEC02 bare passphrase is NOT in the audit log', !auditText.includes('hunter2barepassphrase'), auditText.slice(0, 500).replace(/\n/g, ' | '));
      check('P2-SEC02 no page errors', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
    } finally {
      await context.close();
    }
  }

  // ---- P2-AUD07: rescale matrix -----------------------------------------
  for (const [label, variant] of Object.entries(RESCALE.variants)) {
    const { context, page, pageErrors } = await newPage();
    try {
      const map = await pixelMap(page);
      const file = path.join(ROOT, 'datasets', variant.file);
      await openRoiImage(page, file);
      const { ellipseMean, rectMean } = await roiMeans(page, map);
      const expDisk = variant.expected_hu.disk;
      const expBlock = variant.expected_hu.block;
      check(`P2-AUD07 ${label} ellipse disk mean = ${expDisk} HU`, Math.abs(ellipseMean - expDisk) < 0.5, `got ${ellipseMean}`);
      check(`P2-AUD07 ${label} rect block mean = ${expBlock} HU`, Math.abs(rectMean - expBlock) < 0.5, `got ${rectMean}`);
      check(`P2-AUD07 ${label} no page errors`, pageErrors.length === 0, pageErrors.join(' | ') || 'none');
    } finally {
      await context.close();
    }
  }

  // ---- P2-AUD10: transfer syntax, main viewport path --------------------
  {
    const { context, page, pageErrors } = await newPage();
    try {
      await page.locator('input[type=file]').first().setInputFiles([JPEG_FILE]);
      await sleep(1500);
      const bodyText = await page.locator('body').innerText();
      const sliceShown = bodyText.includes('Slice 1 / 1');
      const explicitError = bodyText.includes('Could not load stack');
      check('P2-AUD10 JPEG Baseline imports (Slice 1 / 1)', sliceShown, bodyText.slice(0, 200).replace(/\n/g, ' | '));
      check('P2-AUD10 JPEG Baseline decodes or fails explicitly, never blank', sliceShown && !explicitError ? true : explicitError, explicitError ? 'explicit load error shown' : 'viewport rendered the slice');
      // The gradient spans the display window: a decoded image is
      // visibly non-uniform (stddev >> 0); a silent blank is ~0.
      const jpegStd = await screenshotStddev(page, 'jpeg');
      check('P2-AUD10 JPEG Baseline actually renders pixels (screenshot non-uniform)', jpegStd > 5, `viewport screenshot stddev ${jpegStd.toFixed(1)}`);
      check('P2-AUD10 JPEG no page errors', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
    } finally {
      await context.close();
    }
  }
  {
    const { context, page } = await newPage();
    try {
      await page.locator('input[type=file]').first().setInputFiles([UNKNOWN_TS_FILE]);
      await sleep(1500);
      const bodyText = await page.locator('body').innerText();
      const studyCards = await page.locator('.study-card').count();
      // Wave 1 / A5-01 supersedes the original AUD-10 expectation
      // (a "Could not load stack" error IN the viewport): the file is
      // now refused AT IMPORT with an explicit error naming the
      // transfer syntax, so it never becomes a study and no viewport
      // — black or otherwise — ever exists for it. The requirement
      // (explicit error, never a silent black viewport) is satisfied
      // more strongly, at import time.
      check('P2-AUD10 unknown transfer syntax is refused at import with an explicit error naming the syntax',
        bodyText.includes('Unsupported transfer syntax') && bodyText.includes('1.2.840.10008.1.2.4.99'),
        bodyText.slice(0, 400).replace(/\n/g, ' | '));
      check('P2-AUD10 unknown-TS file never becomes a study (no viewport, no silent black viewport)',
        studyCards === 0, `study-card count=${studyCards}`);
      // Observation: pre-fix the file parsed, was listed, and the
      // body read "Slice 1 / 1" over a black viewport (stddev ~6).
      // Post-fix there is no slice readout at all for the file.
      check('P2-AUD10 [OBSERVED] no slice is listed for the refused file', !bodyText.includes('Slice 1 / 1'),
        bodyText.slice(0, 200).replace(/\n/g, ' | '));
    } finally {
      await context.close();
    }
  }


  // ---- P2-AUD09: multiframe witness --------------------------------------
  // Phase 4 (harness assertion update — NOT a lowering, the product
  // IMPROVED): the old checks asserted the pre-completion limitation
  // (one image, first frame only + a visible note). Multiframe is now
  // fully supported (GitHub base verification, Dec 2, 2026): the 3
  // frames import as 3 images with frame navigation (frames read
  // 100 / 150 / 200 HU). The checks now assert the full behaviour,
  // which is strictly stronger than the old limitation witness.
  {
    const { context, page } = await newPage();
    try {
      await page.locator('input[type=file]').first().setInputFiles([MULTIFRAME_FILE]);
      await sleep(1200);
      const bodyText = await page.locator('body').innerText();
      check('P2-AUD09 multiframe imports as 3 images (all frames)', bodyText.includes('Slice 1 / 3'), bodyText.slice(0, 200).replace(/\n/g, ' | '));
      check('P2-AUD09 multiframe shows Frame 1 / 3 on import', bodyText.includes('Frame') && bodyText.includes('/ 3'), 'Frame 1 / 3 present');
      await page.locator('input[aria-label^="Frame number"]').first().fill('3');
      await page.getByText('Slice 3 / 3').first().waitFor({ timeout: 15000 });
      await sleep(500);
      const bodyText3 = await page.locator('body').innerText();
      check('P2-AUD09 multiframe navigates to frame 3 (Slice 3 / 3)', bodyText3.includes('Slice 3 / 3'), bodyText3.slice(0, 200).replace(/\n/g, ' | '));
    } finally {
      await context.close();
    }
  }

  // ---- P2-PERF004: rapid navigation, bounded cache growth ----------------
  {
    const { context, page } = await newPage();
    try {
      await page.locator('input[type=file]').first().setInputFiles(LARGE);
      await page.getByText('Slice 1 / 200').first().waitFor({ timeout: 60000 });
      await page.locator('input[aria-label^="Frame number"]').first().fill('100');
      await page.getByText('Slice 100 / 200').first().waitFor({ timeout: 15000 });
      await sleep(1000); // let the settled prefetch land
      const before = cacheCount(await page.locator('.cache-status').innerText());
      for (const target of [10, 60, 120, 180, 30, 90, 150, 200, 5, 77]) {
        await page.locator('input[aria-label^="Frame number"]').first().fill(String(target));
        await sleep(100); // ~1 s for all 10 fills, as in the PERF-004 repro
      }
      await page.getByText('Slice 77 / 200').first().waitFor({ timeout: 15000 });
      await sleep(1000); // settle window + one prefetch round
      const after = cacheCount(await page.locator('.cache-status').innerText());
      const growth = after !== null && before !== null ? after - before : null;
      check('P2-PERF004 rapid nav settles on Slice 77 / 200', true, `cache ${before} -> ${after}`);
      // 10 transient slices were SHOWN (each is recorded once) + at
      // most 2 prefetched from the settled frame: growth <= 14 means
      // no ~2.4 images per transient slice (the audit repro grew +24).
      check('P2-PERF004 cache growth bounded (<= 14 for 10 jumps)', growth !== null && growth <= 14, `growth +${growth} (before ${before}, after ${after})`);
    } finally {
      await context.close();
    }
  }

  // ---- P2-PERF008: Close-all ---------------------------------------------
  {
    const { context, page, pageErrors } = await newPage();
    try {
      await page.locator('input[type=file]').first().setInputFiles(PHANTOM);
      await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
      await page.locator('input[type=file]').first().setInputFiles([ROI_FILE]);
      await sleep(800);
      check('P2-PERF008 two studies open before Close-all', (await page.locator('.study-header').count()) >= 2, `headers=${await page.locator('.study-header').count()}`);
      await page.getByRole('button', { name: 'Close all', exact: true }).click();
      await sleep(800);
      const bodyText = await page.locator('body').innerText();
      const cacheText = await page.locator('.cache-status').innerText();
      check('P2-PERF008 Close-all empties the study list', !bodyText.includes('Slice 1 / 5') && !bodyText.includes('Slice 1 / 1'), 'no Slice readout');
      check('P2-PERF008 Close-all empties the cache (0 images)', cacheText.includes('0 images'), cacheText);
      check('P2-PERF008 no page errors', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
    } finally {
      await context.close();
    }
  }
} catch (err) {
  console.error('HARNESS ERROR:', err);
  results.push({ name: 'harness', ok: false, actual: String(err?.message ?? err) });
} finally {
  if (browser) await browser.close().catch(() => {});
  distServer.kill();
}

// ---- P2-PERF006: forced-GC heap cycles (separate browser, --expose-gc) ---
let gcBrowser;
const gcServer = startServer('python3', ['-m', 'http.server', '4173', '--directory', DIST], ROOT);
try {
  if (!(await waitForHttp('http://localhost:4173/'))) throw new Error('dist server did not come up (gc run)');
  gcBrowser = await chromium.launch({
    executablePath,
    args: ['--no-sandbox', '--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader', '--js-flags=--expose-gc'],
  });
  const context = await gcBrowser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  await page.goto('http://localhost:4173/', { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  const heapMB = async () => {
    await page.evaluate(() => { const g = window.gc; if (g) g(); });
    await sleep(300);
    return (await page.evaluate(() => performance.memory.usedJSHeapSize)) / 1048576;
  };
  // Warmup: one full open/close cycle first, so JIT/profile warmup
  // growth is not mistaken for a per-cycle leak; the baseline is
  // taken AFTER warmup, then 10 more cycles are measured against it.
  await page.locator('input[type=file]').first().setInputFiles(PHANTOM);
  await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
  await sleep(300);
  await page.getByRole('button', { name: 'Close study', exact: true }).click();
  await sleep(300);
  const baseline = await heapMB();
  for (let cycle = 1; cycle <= 10; cycle++) {
    await page.locator('input[type=file]').first().setInputFiles(PHANTOM);
    await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
    await sleep(300);
    await page.getByRole('button', { name: 'Close study', exact: true }).click();
    await sleep(300);
  }
  const after = await heapMB();
  const growth = after - baseline;
  console.log(`PERF006 heap: baseline ${baseline.toFixed(1)} MB (forced GC), after 10 cycles ${after.toFixed(1)} MB (forced GC), growth +${growth.toFixed(1)} MB`);
  check('P2-PERF006 forced-GC heap returns near baseline (growth <= 10 MB)', growth <= 10, `baseline ${baseline.toFixed(1)} MB -> ${after.toFixed(1)} MB (+${growth.toFixed(1)} MB)`);
  check('P2-PERF006 no page errors', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
} catch (err) {
  console.error('GC HARNESS ERROR:', err);
  results.push({ name: 'P2-PERF006 harness', ok: false, actual: String(err?.message ?? err) });
} finally {
  if (gcBrowser) await gcBrowser.close().catch(() => {});
  gcServer.kill();
}

fs.mkdirSync(ARTIFACTS, { recursive: true });
fs.writeFileSync(path.join(ARTIFACTS, 'phase2-remediation-results.json'), JSON.stringify({ date: new Date().toISOString(), results }, null, 2));
const failed = results.filter((r) => !r.ok);
console.log(`\n==== ${results.length - failed.length}/${results.length} checks passed ====`);
if (failed.length) { console.log('FAILED:', failed.map((f) => f.name).join(', ')); process.exit(1); }
