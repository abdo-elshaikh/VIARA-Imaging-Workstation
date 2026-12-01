/* One-off diag: read the stack viewports' internal geometry/camera state
 * through the __viaraRenderingEngine debug handle, at the moment the
 * landmark clicks would happen (after a 1x1 -> 1x2 layout change). */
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
  page.on('pageerror', (e) => console.log('PAGEERROR:', String(e)));
  await page.goto('http://localhost:4173/?debug=1', { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await page.locator('input[type=file]').first().setInputFiles(files);
  await page.getByText('Slice 1 / 24').first().waitFor({ timeout: 30000 });
  const probe = () => page.evaluate(() => {
    const eng = window.__viaraRenderingEngine;
    if (!eng) return { error: 'no engine handle' };
    return eng.getViewports().map((vp) => {
      const el = vp.element;
      const r = el.getBoundingClientRect();
      const canvas = el.querySelector('canvas');
      const cr = canvas ? canvas.getBoundingClientRect() : null;
      let vtkViewport = null;
      try { vtkViewport = vp.getRenderer().getViewport(); } catch { /* no renderer */ }
      let cam = null;
      try {
        const c = vp.getCamera();
        cam = {
          focalPoint: c.focalPoint.map((v) => +v.toFixed(2)),
          parallelScale: +c.parallelScale.toFixed(2),
          position: c.position.map((v) => +v.toFixed(2)),
          viewUp: c.viewUp.map((v) => +v.toFixed(2)),
        };
      } catch { /* no camera */ }
      let centreWorld = null;
      let renderedSize = null;
      try {
        centreWorld = vp.canvasToWorld([r.width / 2, r.height / 2]).map((v) => +v.toFixed(2));
        renderedSize = vp.getRenderedCanvasSize();
      } catch { /* no image */ }
      return {
        id: vp.id,
        element: `${Math.round(r.width)}x${Math.round(r.height)} @(${Math.round(r.left)},${Math.round(r.top)})`,
        canvas: canvas ? `${Math.round(cr.width)}x${Math.round(cr.height)} @(${Math.round(cr.left)},${Math.round(cr.top)}) backing ${canvas.width}x${canvas.height}` : null,
        sWidth: vp.sWidth, sHeight: vp.sHeight,
        renderedSize,
        vtkViewport: vtkViewport ? vtkViewport.map((v) => +v.toFixed(4)) : null,
        camera: cam,
        centreWorld,
      };
    });
  });
  console.log('--- 1x1 ---');
  console.log(JSON.stringify(await probe(), null, 1));
  await page.getByRole('button', { name: '1×2', exact: true }).click();
  await sleep(800);
  await page.locator('.viewport-column').nth(1).locator('.viewport-slot-label').click();
  await sleep(300);
  await page.locator('.series-item', { hasText: 'shifted' }).click();
  await page.locator('.viewport-column').nth(1).getByText('Slice 1 / 24').waitFor({ timeout: 30000 });
  await page.locator('.viewport-column').nth(1).getByLabel(/Frame number/).fill('13');
  await page.locator('.viewport-column').nth(0).getByLabel(/Frame number/).fill('13');
  await sleep(1000);
  console.log('--- 1x2, after series load + frame 13 (click time) ---');
  console.log(JSON.stringify(await probe(), null, 1));
  await sleep(2000);
  console.log('--- 1x2, +2s later ---');
  console.log(JSON.stringify(await probe(), null, 1));
} finally {
  await browser.close();
  server.kill();
}
