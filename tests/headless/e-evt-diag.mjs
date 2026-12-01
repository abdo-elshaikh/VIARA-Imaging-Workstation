/* One-off diag: record what the pointer handlers actually see — the
 * element rect and clientY at pointerdown and pointerup — for one click
 * at the source viewport centre, with capture mode armed. */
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
  await page.goto('http://localhost:4173/', { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await page.locator('input[type=file]').first().setInputFiles(files);
  await page.getByText('Slice 1 / 24').first().waitFor({ timeout: 30000 });
  await page.getByRole('button', { name: '1×2', exact: true }).click();
  await sleep(800);
  await page.locator('.viewport-column').nth(1).locator('.viewport-slot-label').click();
  await sleep(300);
  await page.locator('.series-item', { hasText: 'shifted' }).click();
  await page.locator('.viewport-column').nth(1).getByText('Slice 1 / 24').waitFor({ timeout: 30000 });
  await page.locator('.viewport-column').nth(1).getByLabel(/Frame number/).fill('13');
  await page.locator('.viewport-column').nth(0).getByLabel(/Frame number/).fill('13');
  await sleep(1000);
  const regPanel = page.locator('.reg-panel');
  const srcOptions = await page.locator('select[aria-label="Source series"]').locator('option').allTextContents();
  const tgtOptions = await page.locator('select[aria-label="Target series"]').locator('option').allTextContents();
  const origIdx = srcOptions.findIndex((t, i) => i > 0 && !t.toLowerCase().includes('shifted'));
  const shiftedIdx = tgtOptions.findIndex((t) => t.toLowerCase().includes('shifted'));
  await page.locator('select[aria-label="Source series"]').selectOption({ index: origIdx });
  await page.locator('select[aria-label="Target series"]').selectOption({ index: shiftedIdx });
  await sleep(500);
  // Instrument: capture rect + client coords at pointerdown/up on the
  // source viewport element, plus the element rect 50ms after pointerup.
  await page.evaluate(() => {
    window.__evtLog = [];
    const el = document.querySelectorAll('.viewport-column')[0].querySelector('.viewport-element');
    const snap = () => {
      const q = (sel) => {
        const n = document.querySelector(sel);
        if (!n) return null;
        const r = n.getBoundingClientRect();
        return `${Math.round(r.top)}+${Math.round(r.height)}`;
      };
      return {
        label: q('.viewport-column:nth-child(1) .viewport-slot-label'),
        wrap: q('.viewport-column:nth-child(1) .viewport-wrap'),
        framebar: q('.viewport-column:nth-child(1) .viewport-framebar'),
        col: q('.viewport-column:nth-child(1)'),
        grid: q('.viewport-grid'),
      };
    };
    const log = (tag, e) => {
      const r = el.getBoundingClientRect();
      window.__evtLog.push(`${tag} clientY=${e.clientY} rectTop=${Math.round(r.top)} rectH=${Math.round(r.height)} snap=${JSON.stringify(snap())}`);
    };
    el.addEventListener('pointerdown', (e) => log('down', e), true);
    el.addEventListener('pointerup', (e) => log('up', e), true);
  });
  await regPanel.getByRole('button', { name: 'Add landmark pair', exact: true }).click();
  await sleep(300);
  const boxS = await page.locator('.viewport-column').nth(0).locator('.viewport-element').first().boundingBox();
  console.log('box before click:', JSON.stringify(boxS));
  await page.mouse.click(boxS.x + boxS.width / 2, boxS.y + boxS.height / 2);
  await sleep(600);
  // Target click to complete the pair.
  const boxT = await page.locator('.viewport-column').nth(1).locator('.viewport-element').first().boundingBox();
  await page.mouse.click(boxT.x + boxT.width / 2, boxT.y + boxT.height / 2);
  await sleep(500);
  const log = await page.evaluate(() => window.__evtLog);
  console.log('event log:\n' + log.join('\n'));
  const regText = await regPanel.innerText();
  for (const line of regText.split('\n')) {
    if (line.includes('src (')) console.log('PAIR:', line.trim());
  }
  const boxAfter = await page.locator('.viewport-column').nth(0).locator('.viewport-element').first().boundingBox();
  console.log('box after clicks:', JSON.stringify(boxAfter));
} finally {
  await browser.close();
  server.kill();
}
