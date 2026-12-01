/* One-off diag: dump the landmark points the E3 flow actually records. */
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileP = promisify(execFile);
const ROOT = path.resolve('/home/hatch/workspace/VIARA-Imaging-Workstation');
const DIST = `${ROOT}/apps/viewer/dist`;
const DATA = `${ROOT}/datasets/synthetic-volume-phantom`;
const SHIFT = `${ROOT}/datasets/synthetic-volume-shifted`;
const TMP = '/tmp/e-reg-diag';
fs.mkdirSync(TMP, { recursive: true });
const files = [...fs.readdirSync(DATA), ...fs.readdirSync(SHIFT)]
  .filter((f) => f.endsWith('.dcm'))
  .map((f) => (f.startsWith('VOL-SHIFT') ? `${SHIFT}/${f}` : `${DATA}/${f}`));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function runMapMarkers(png, thresh) {
  const { stdout } = await execFileP('python3', [`${ROOT}/tests/headless/map_markers.py`, png, String(thresh)]);
  return JSON.parse(stdout);
}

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
  // 1x2 layout, shifted series in slot 1, both frames to 13.
  await page.getByRole('button', { name: '1×2', exact: true }).click();
  await sleep(800);
  await page.locator('.viewport-column').nth(1).locator('.viewport-slot-label').click();
  await sleep(300);
  await page.locator('.series-item', { hasText: 'shifted' }).click();
  await page.locator('.viewport-column').nth(1).getByText('Slice 1 / 24').waitFor({ timeout: 30000 });
  await page.locator('.viewport-column').nth(1).getByLabel(/Frame number/).fill('13');
  await page.locator('.viewport-column').nth(0).getByLabel(/Frame number/).fill('13');
  await sleep(1000);
  const mapViewport = async (nth) => {
    const el = page.locator('.viewport-column').nth(nth).locator('.viewport-element').first();
    const box = await el.boundingBox();
    const shot = path.join(TMP, `vp${nth}.png`);
    await el.screenshot({ path: shot });
    const { clusters } = await runMapMarkers(shot, 100);
    const disc = clusters.reduce((b, c) => (!b || c.n > b.n ? c : b), null);
    const scale = Math.sqrt(disc.n / Math.PI) / 10;
    console.log(`viewport ${nth}: disc n=${disc.n} centroid=(${disc.cx.toFixed(1)},${disc.cy.toFixed(1)}) scale=${scale.toFixed(3)} box=(${box.x.toFixed(0)},${box.y.toFixed(0)},${box.width.toFixed(0)}x${box.height.toFixed(0)})`);
    return { box, disc, scale };
  };
  const mT = await mapViewport(1);
  const mS = await mapViewport(0);
  const toT = (row, col) => ({ x: mT.box.x + mT.disc.cx + (col - 32) * mT.scale, y: mT.box.y + mT.disc.cy + (row - 32) * mT.scale });
  const toS = (row, col) => ({ x: mS.box.x + mS.disc.cx + (col - 32) * mS.scale, y: mS.box.y + mS.disc.cy + (row - 32) * mS.scale });
  const regPanel = page.locator('.reg-panel');
  const srcOptions = await page.locator('select[aria-label="Source series"]').locator('option').allTextContents();
  const tgtOptions = await page.locator('select[aria-label="Target series"]').locator('option').allTextContents();
  console.log('src options:', JSON.stringify(srcOptions));
  console.log('tgt options:', JSON.stringify(tgtOptions));
  const origIdx = srcOptions.findIndex((t, i) => i > 0 && !t.toLowerCase().includes('shifted'));
  const shiftedIdx = tgtOptions.findIndex((t) => t.toLowerCase().includes('shifted'));
  await page.locator('select[aria-label="Source series"]').selectOption({ index: origIdx });
  await page.locator('select[aria-label="Target series"]').selectOption({ index: shiftedIdx });
  await sleep(500);
  for (const [row, col] of [[32, 32], [32, 42], [42, 32]]) {
    await regPanel.getByRole('button', { name: 'Add landmark pair', exact: true }).click();
    await sleep(300);
    const qS = toS(row, col);
    await page.mouse.click(qS.x, qS.y);
    await sleep(400);
    const qT = toT(row, col);
    await page.mouse.click(qT.x, qT.y);
    await sleep(400);
    console.log(`pair (${row},${col}) clicked src=(${qS.x.toFixed(1)},${qS.y.toFixed(1)}) tgt=(${qT.x.toFixed(1)},${qT.y.toFixed(1)})`);
  }
  await sleep(500);
  const regText = await regPanel.innerText();
  console.log('=== REG PANEL ===\n' + regText);
} finally {
  await browser.close();
  server.kill();
}
