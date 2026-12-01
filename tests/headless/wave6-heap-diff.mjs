#!/usr/bin/env node
/**
 * wave6-heap-diff.mjs — Wave 6 / A5-06 heap-snapshot diff (diagnostic).
 *
 * A5-06: a small perfectly monotonic used-heap growth (+0.17 MB/cycle,
 * +1.7 MB over 10 open/close cycles) persists even after forced GC,
 * while total heap is flat and the LRU cache returns to 0 after every
 * close. This script reproduces the w5 method (10 open/close cycles
 * of the 5-slice phantom, window.gc() before each sample) and takes a
 * V8 heap snapshot BEFORE the cycles and AFTER them (forced GC before
 * each snapshot), then diffs the retained objects by (node type, class
 * name) — count and self-size — so the retained set can be named
 * instead of guessed.
 *
 * Same harness conventions as tests/headless/wave3-check.mjs: python
 * http.server on :4173 serving apps/viewer/dist, playwright-core,
 * --js-flags=--expose-gc, TMPDIR under ~/workspace/.verify-tmp.
 * Snapshots are written to $TMPDIR (they are tens of MB; /tmp is a
 * 512 MB tmpfs and must not be used).
 *
 * Usage: TMPDIR=~/workspace/.verify-tmp/wave6 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/wave6-heap-diff.mjs
 * Exits 0 when the diff is produced (this is a diagnostic, not a
 * pass/fail gate — the verdict is in the printed diff).
 */
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { aggregateSnapshot, reportDiff } from './heap-snapshot-lib.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const VIEWER = path.join(ROOT, 'apps/viewer');
const DIST = process.env.WAVE6_DIST ? path.resolve(process.env.WAVE6_DIST) : path.join(VIEWER, 'dist');
const DATASETS = path.join(ROOT, 'datasets');
const TMP = process.env.TMPDIR || os.tmpdir();

const PHANTOM = [1, 2, 3, 4, 5].map((n) =>
  path.join(DATASETS, 'synthetic-ct-phantom', `IM-000${n}.dcm`),
);

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function startServer(cmd, args, cwd) {
  const child = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  return child;
}
async function waitForHttp(url, tries = 40) {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(url); if (r.ok) return true; } catch { /* not up yet */ }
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

/** Take a V8 heap snapshot via CDP and write it to `file`. */
async function takeSnapshot(cdp, file) {
  const chunks = [];
  const onChunk = (params) => { chunks.push(params.chunk); };
  cdp.on('HeapProfiler.addHeapSnapshotChunk', onChunk);
  await cdp.send('HeapProfiler.enable');
  await cdp.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
  cdp.off('HeapProfiler.addHeapSnapshotChunk', onChunk);
  fs.writeFileSync(file, chunks.join(''));
  console.log(`snapshot written: ${file} (${(fs.statSync(file).size / 1048576).toFixed(1)} MB)`);
}

// Snapshot aggregation/diff lives in heap-snapshot-lib.mjs (shared
// with wave6-heap-parse.mjs so a re-parse uses identical code).

try { execSync('fuser -k 4173/tcp 2>/dev/null || true'); } catch { /* nothing listening */ }
await sleep(500);

const distServer = startServer('python3', ['-m', 'http.server', '4173', '--directory', DIST], ROOT);
let browser;
try {
  if (!(await waitForHttp('http://localhost:4173/'))) throw new Error('dist server did not come up');
  console.log('server up: dist :4173  (', DIST, ')');
  const executablePath = findChromium();
  browser = await chromium.launch({
    executablePath,
    args: ['--no-sandbox', '--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader', '--js-flags=--expose-gc'],
  });
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  await page.goto('http://localhost:4173/', { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  console.log('mounted');

  const heapMB = () =>
    page.evaluate(() => {
      if (typeof window.gc === 'function') { try { window.gc(); } catch { /* no gc */ } }
      const m = performance.memory;
      return m ? { used: +(m.usedJSHeapSize / 1048576).toFixed(1), total: +(m.totalJSHeapSize / 1048576).toFixed(1) } : null;
    });
  const forceGc = () =>
    page.evaluate(async () => {
      if (typeof window.gc === 'function') {
        window.gc();
        await new Promise((r) => setTimeout(r, 300));
        window.gc();
      }
    });

  const cdp = await context.newCDPSession(page);
  const snapBefore = path.join(TMP, 'wave6-heap-before.heapsnapshot');
  const snapAfter = path.join(TMP, 'wave6-heap-after.heapsnapshot');

  await forceGc();
  const baseline = await heapMB();
  console.log(`baseline (forced GC): used=${baseline?.used} MB total=${baseline?.total} MB`);
  await takeSnapshot(cdp, snapBefore);

  const heapSeries = [];
  for (let i = 0; i < 10; i++) {
    const closeBtn = page.getByRole('button', { name: /Close all/i }).first();
    if (await closeBtn.count()) { await closeBtn.click().catch(() => {}); await sleep(800); }
    await page.locator('input[type=file]').first().setInputFiles(PHANTOM);
    await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
    const closeBtn2 = page.getByRole('button', { name: /Close all/i }).first();
    if (await closeBtn2.count()) { await closeBtn2.click().catch(() => {}); await sleep(500); }
    const h = await heapMB();
    heapSeries.push(h?.used ?? null);
    console.log(`cycle ${i + 1}: heapUsed=${h?.used} MB total=${h?.total} MB`);
  }
  const delta = heapSeries[9] - heapSeries[0];
  console.log(`heap series: ${heapSeries.join(', ')} (delta first->last: +${delta.toFixed(1)} MB; w5 baseline was 20.9 -> 22.6, +1.7 MB)`);

  await forceGc();
  await sleep(500);
  await takeSnapshot(cdp, snapAfter);
  console.log(`page errors: ${pageErrors.length ? pageErrors.join(' | ') : 'none'}`);

  console.log('--- parsing snapshots (this takes a while) ---');
  const needles = ['1.2.826', 'VIARA-PHANTOM', 'Slice', 'audit', 'DICOM', 'imported', 'Viewer ready'];
  const before = aggregateSnapshot(snapBefore, needles);
  const after = aggregateSnapshot(snapAfter, needles);
  reportDiff(before, after);
  console.log('--- retained-string probes (string nodes containing needle) ---');
  for (const needle of needles) {
    console.log(`  "${needle}": before=${before.needleHits.get(needle)} after=${after.needleHits.get(needle)}`);
  }
} finally {
  try { await browser?.close(); } catch { /* already closed */ }
  try { distServer.kill(); } catch { /* already dead */ }
}
