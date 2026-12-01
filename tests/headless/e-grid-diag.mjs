/* One-off diag: map the source viewport's click->patient mapping on a grid.
 * Clicks at element-relative offsets from the element centre; each source
 * click is paired with a fixed target click (target disc centre). Prints
 * the recorded source landmark points so the mapping offset/scale can be fit. */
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
const TMP = '/tmp/e-grid-diag';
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
  await page.goto('http://localhost:4173/?debug=1', { waitUntil: 'domcontentloaded' });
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
  // Target disc centre (for the fixed target click of every pair).
  const vpElT = page.locator('.viewport-column').nth(1).locator('.viewport-element').first();
  const boxT = await vpElT.boundingBox();
  const shotT = path.join(TMP, 'vpT.png');
  await vpElT.screenshot({ path: shotT });
  const { clusters: cT } = await runMapMarkers(shotT, 100);
  const discT = cT.reduce((b, c) => (!b || c.n > b.n ? c : b), null);
  const tgtClick = { x: boxT.x + discT.cx, y: boxT.y + discT.cy };
  // Source element geometry + disc centroid.
  const vpElS = page.locator('.viewport-column').nth(0).locator('.viewport-element').first();
  const boxS = await vpElS.boundingBox();
  const shotS = path.join(TMP, 'vpS.png');
  await vpElS.screenshot({ path: shotS });
  const { clusters: cS } = await runMapMarkers(shotS, 100);
  const discS = cS.reduce((b, c) => (!b || c.n > b.n ? c : b), null);
  console.log(`source element box=(${boxS.x},${boxS.y},${boxS.width}x${boxS.height}) centre=(${(boxS.x + boxS.width / 2).toFixed(1)},${(boxS.y + boxS.height / 2).toFixed(1)}) disc centroid=(${(boxS.x + discS.cx).toFixed(1)},${(boxS.y + discS.cy).toFixed(1)}) disc n=${discS.n}`);
  console.log(`target disc centroid=(${(boxT.x + discT.cx).toFixed(1)},${(boxT.y + discT.cy).toFixed(1)})`);
  const regPanel = page.locator('.reg-panel');
  const srcOptions = await page.locator('select[aria-label="Source series"]').locator('option').allTextContents();
  const tgtOptions = await page.locator('select[aria-label="Target series"]').locator('option').allTextContents();
  const origIdx = srcOptions.findIndex((t, i) => i > 0 && !t.toLowerCase().includes('shifted'));
  const shiftedIdx = tgtOptions.findIndex((t) => t.toLowerCase().includes('shifted'));
  const probeState = async (tag) => {
    const s = await page.evaluate(() => {
      const eng = window.__viaraRenderingEngine;
      const el = document.querySelectorAll('.viewport-column')[0].querySelector('.viewport-element');
      const r = el.getBoundingClientRect();
      const vp = eng.getViewport('viara-viewport-0');
      return {
        rect: `${Math.round(r.width)}x${Math.round(r.height)} @(${Math.round(r.left)},${Math.round(r.top)})`,
        centreWorld: vp.canvasToWorld([r.width / 2, r.height / 2]).map((v) => +v.toFixed(2)),
        sHeight: vp.sHeight,
      };
    });
    console.log(`[${tag}] element ${s.rect} centreWorld=${JSON.stringify(s.centreWorld)} sHeight=${s.sHeight}`);
    return s;
  };
  await probeState('before reg-panel selects');
  await page.locator('select[aria-label="Source series"]').selectOption({ index: origIdx });
  await page.locator('select[aria-label="Target series"]').selectOption({ index: shiftedIdx });
  await sleep(500);
  await probeState('after reg-panel selects');
  const cx = boxS.x + boxS.width / 2;
  const cy = boxS.y + boxS.height / 2;
  const probes = [
    ['centre', cx, cy],
    ['centre+100x', cx + 100, cy],
    ['centre-100x', cx - 100, cy],
    ['centre+100y', cx, cy + 100],
    ['centre-100y', cx, cy - 100],
  ];
  for (const [name, x, y] of probes) {
    await regPanel.getByRole('button', { name: 'Add landmark pair', exact: true }).click();
    await sleep(300);
    await probeState(`before click ${name}`);
    await page.mouse.click(x, y);
    await sleep(400);
    await page.mouse.click(tgtClick.x, tgtClick.y);
    await sleep(400);
    console.log(`clicked ${name} at (${x.toFixed(1)},${y.toFixed(1)})`);
  }
  await sleep(500);
  const regText = await regPanel.innerText();
  console.log('=== PAIRS ===');
  for (const line of regText.split('\n')) {
    if (line.includes('src (')) console.log(line.trim());
  }
} finally {
  await browser.close();
  server.kill();
}
