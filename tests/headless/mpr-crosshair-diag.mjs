#!/usr/bin/env node
/** One-off diagnostic: which pane receives crosshair drags, and how the
 * shared point moves. Prints each MPR element's aria-label + box, then
 * drags up 30 px in each pane in turn (resetting via Back-to-stack +
 * re-enter is too slow, so drags accumulate) and prints the crosshair.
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
  await sleep(1200);

  const els = page.locator('.mpr-pane .viewport-element');
  console.log('element count:', await els.count());
  for (let i = 0; i < (await els.count()); i++) {
    const el = els.nth(i);
    const label = await el.getAttribute('aria-label');
    const box = await el.boundingBox();
    console.log(`  [${i}] ${label} box x=${box.x.toFixed(0)} y=${box.y.toFixed(0)} w=${box.width.toFixed(0)} h=${box.height.toFixed(0)}`);
  }
  const crosshair = async () => (await page.locator('.mpr-crosshair').first().innerText()).trim();
  console.log('start:', await crosshair());
  for (let i = 0; i < 3; i++) {
    const box = await els.nth(i).boundingBox();
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx, cy - 30, { steps: 10 });
    await page.mouse.up();
    await sleep(800);
    console.log(`after drag UP 30px in pane[${i}]:`, await crosshair());
    // drag right 30px in the same pane
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 30, cy, { steps: 10 });
    await page.mouse.up();
    await sleep(800);
    console.log(`after drag RIGHT 30px in pane[${i}]:`, await crosshair());
  }
} catch (err) {
  console.error('HARNESS ERROR:', err);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  distServer.kill();
}
