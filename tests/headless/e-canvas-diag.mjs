/* One-off diag: inspect the actual canvas elements inside each viewport
 * after a 1x1 -> 1x2 layout change, and compare with the target (fresh) viewport. */
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve('/home/hatch/workspace/VIARA-Imaging-Workstation');
const DIST = `${ROOT}/apps/viewer/dist`;
const DATA = `${ROOT}/datasets/synthetic-volume-phantom`;
const SHIFT = `${ROOT}/datasets/synthetic-volume-shifted`;
const files = [...fs.readdirSync(DATA), ...fs.readdirSync(SHIFT)]
  .filter((f) => f.endsWith('.dcm'))
  .map((f) => (f.startsWith('VOL-SHIFT') ? `${SHIFT}/${f}` : `${DATA}/${f}`));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = spawn('python3', ['-m', 'http.server', '4173'], { cwd: DIST, stdio: 'ignore' });
await sleep(1500);
const browser = await chromium.launch({
  executablePath: '/home/hatch/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome',
  args: ['--no-sandbox', '--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader'],
});
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  await page.goto('http://localhost:4173/', { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await page.locator('input[type=file]').first().setInputFiles(files);
  await page.getByText('Slice 1 / 24').first().waitFor({ timeout: 30000 });
  const dump = () => page.evaluate(() => {
    const out = [];
    document.querySelectorAll('.viewport-column').forEach((col, ci) => {
      const el = col.querySelector('.viewport-element');
      const r = el.getBoundingClientRect();
      const canvases = [...el.querySelectorAll('canvas')].map((c) => {
        const cr = c.getBoundingClientRect();
        return {
          css: `${Math.round(cr.width)}x${Math.round(cr.height)} @(${Math.round(cr.left)},${Math.round(cr.top)})`,
          backing: `${c.width}x${c.height}`,
          style: c.getAttribute('style'),
        };
      });
      out.push({
        col: ci,
        element: `${Math.round(r.width)}x${Math.round(r.height)} @(${Math.round(r.left)},${Math.round(r.top)})`,
        canvases,
        children: [...el.children].map((ch) => ch.tagName + '.' + (ch.className || '')),
      });
    });
    return out;
  });
  console.log('--- 1x1 ---');
  console.log(JSON.stringify(await dump(), null, 1));
  await page.getByRole('button', { name: '1×2', exact: true }).click();
  await sleep(1000);
  console.log('--- 1x2 (1s after layout change) ---');
  console.log(JSON.stringify(await dump(), null, 1));
  await page.locator('.viewport-column').nth(1).locator('.viewport-slot-label').click();
  await sleep(300);
  await page.locator('.series-item', { hasText: 'shifted' }).click();
  await page.locator('.viewport-column').nth(1).getByText('Slice 1 / 24').waitFor({ timeout: 30000 });
  await sleep(1500);
  console.log('--- 1x2 (after target series load, 1.5s) ---');
  console.log(JSON.stringify(await dump(), null, 1));
} finally {
  await browser.close();
  server.kill();
}
