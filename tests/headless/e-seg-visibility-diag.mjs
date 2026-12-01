/* One-off probe: why is the segment stats span hidden? */
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';

const ROOT = '/home/hatch/workspace/VIARA-Imaging-Workstation';
const DIST = `${ROOT}/apps/viewer/dist`;
const DATA = `${ROOT}/datasets/synthetic-volume-phantom`;
const files = readdirSync(DATA).filter((f) => f.endsWith('.dcm')).map((f) => `${DATA}/${f}`);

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
  const segPanel = page.locator('.seg-panel');
  await segPanel.getByRole('button', { name: 'Threshold segment', exact: true }).click();
  await sleep(3000);
  const info = await page.evaluate(() => {
    const spans = [...document.querySelectorAll('.seg-panel .mp-value')];
    return spans.map((s) => {
      const r = s.getBoundingClientRect();
      const cs = getComputedStyle(s);
      // walk ancestors for display/visibility
      const chain = [];
      let el = s;
      while (el && el !== document.body) {
        const c = getComputedStyle(el);
        chain.push(`${el.tagName}.${(el.className?.toString() || '').split(' ').join('.')} display=${c.display} vis=${c.visibility} h=${el.getBoundingClientRect().height}`);
        el = el.parentElement;
      }
      return { text: s.textContent, box: { x: r.x, y: r.y, w: r.width, h: r.height }, display: cs.display, visibility: cs.visibility, chain: chain.slice(0, 8) };
    });
  });
  console.log(JSON.stringify(info, null, 2));
  const segCount = await page.locator('.seg-panel').count();
  const itemCount = await page.locator('.seg-item').count();
  console.log('seg-panel count:', segCount, 'seg-item count:', itemCount);
} finally {
  await browser.close();
  server.kill();
}
