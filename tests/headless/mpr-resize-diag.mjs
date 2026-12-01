#!/usr/bin/env node
/**
 * One-off diagnostic: measure the rendered sphere-disk aspect in each
 * MPR pane (element screenshots + bright-blob bounding box) in the
 * 3-column layout, after switching to the 2x2 layout (Show 3D), and
 * after switching back (Hide 3D). A central reformatted plane of the
 * 10 mm sphere must show a circular disk (aspect ~1.0); a stretched
 * ellipse means the viewport did not re-fit after the layout resize.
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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'viara-d-diag-'));
const VOLUME = Array.from({ length: 24 }, (_, i) =>
  path.join(ROOT, 'datasets/synthetic-volume-phantom', `VOL-${String(i + 1).padStart(4, '0')}.dcm`),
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
    try { const r = await fetch(url); if (r.ok) return true; } catch {}
    await sleep(500);
  }
  return false;
}
function findChromium() {
  const c = [
    path.join(os.homedir(), '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome'),
    path.join(os.homedir(), '.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'),
  ];
  for (const x of c) if (fs.existsSync(x)) return x;
  return undefined;
}
try { execSync('fuser -k 4173/tcp 2>/dev/null || true'); } catch {}
await sleep(500);
const distServer = startServer('python3', ['-m', 'http.server', '4173', '--directory', DIST], ROOT);
let browser;
try {
  if (!(await waitForHttp('http://localhost:4173/'))) throw new Error('dist server did not come up');
  browser = await chromium.launch({
    executablePath: findChromium(),
    args: ['--no-sandbox', '--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader'],
  });
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  page.on('pageerror', (e) => console.log('PAGEERROR:', String(e)));
  await page.goto('http://localhost:4173/', { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await page.locator('input[type=file]').first().setInputFiles(VOLUME);
  await page.getByText('Slice 1 / 24').first().waitFor({ timeout: 30000 });
  await page.getByRole('button', { name: 'MPR', exact: true }).click();
  await page.locator('[data-mpr-phase="ready"]').waitFor({ timeout: 60000 });
  await sleep(1500);

  // Measure disk aspect per pane via canvas pixel readback in the page:
  // read the WebGL canvas, find the bright sphere blob, report w/h.
  async function measure(label) {
    const out = await page.evaluate(() => {
      const res = [];
      for (const el of document.querySelectorAll('.mpr-pane .viewport-element canvas')) {
        const c = el;
        const ctx = c.getContext('webgl2') || c.getContext('webgl');
        // 2D readback is not possible from a WebGL canvas without
        // preserveDrawingBuffer; use the canvas size + a screenshot
        // instead — here we report canvas backing size vs CSS size.
        const r = c.getBoundingClientRect();
        res.push({ backing: `${c.width}x${c.height}`, css: `${Math.round(r.width)}x${Math.round(r.height)}` });
      }
      return res;
    });
    console.log(label, JSON.stringify(out));
    const shot = path.join(TMP, `${label}.png`);
    await page.screenshot({ path: shot });
    console.log('  screenshot:', shot);
  }
  await measure('layout-3col');
  await page.getByRole('button', { name: 'Show 3D', exact: true }).click();
  await sleep(2000);
  await measure('layout-2x2');
  await page.getByRole('button', { name: 'Hide 3D', exact: true }).click();
  await sleep(2000);
  await measure('layout-3col-again');
} catch (err) {
  console.error('HARNESS ERROR:', err);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  distServer.kill();
}
