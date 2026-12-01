#!/usr/bin/env node
/** Control experiment: Invert is a known re-render trigger.
 * If Invert visibly changes pixels but Flip/Rotate do not, the
 * flip/rotate presentation path itself is broken (not screenshot staleness). */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../..');
const DS = path.join(ROOT, 'datasets');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'viara-audit4-'));
const BASE = process.env.VIARA_AUDIT_BASE || 'http://localhost:4191/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PHANTOM = [1, 2, 3, 4, 5].map((n) => path.join(DS, 'synthetic-ct-phantom', `IM-000${n}.dcm`));
const browser = await chromium.launch({
  executablePath: path.join(os.homedir(), '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome'),
  args: ['--no-sandbox', '--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader'],
});
try {
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await page.locator('input[type=file]').first().setInputFiles(PHANTOM);
  await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
  await page.locator('input[aria-label^="Frame number"]').first().fill('3');
  await page.getByText('Slice 3 / 5').first().waitFor({ timeout: 15000 });
  await sleep(800);
  const el = page.locator('.viewport-element').first();
  const shot = async (name) => {
    const p = path.join(TMP, name);
    await el.screenshot({ path: p });
    return p;
  };
  const cam = () => page.evaluate(() => {
    const vp = window.__viaraRenderingEngine?.getViewport('viara-viewport-0');
    if (!vp) return null;
    const c = vp.getCamera();
    return { flipH: c.flipHorizontal, flipV: c.flipVertical, rotation: c.rotation };
  });
  const base = await shot('c-base.png');
  // Control: Invert must change pixels.
  await page.getByRole('button', { name: 'Invert', exact: true }).click();
  await sleep(800);
  const inv = await shot('c-invert.png');
  console.log('camera after Invert:', JSON.stringify(await cam()));
  // Restore invert, then Flip H, then force another render via Invert on/off.
  await page.getByRole('button', { name: 'Invert', exact: true }).click();
  await sleep(500);
  await page.getByRole('button', { name: 'Flip H', exact: true }).click();
  await sleep(800);
  console.log('camera after Flip H:', JSON.stringify(await cam()));
  const flip = await shot('c-flipH.png');
  // Force a fresh render cycle: toggle invert on and off while flipped.
  await page.getByRole('button', { name: 'Invert', exact: true }).click();
  await sleep(500);
  const flipInv = await shot('c-flipH-invert.png');
  await page.getByRole('button', { name: 'Invert', exact: true }).click();
  await sleep(500);
  const flip2 = await shot('c-flipH2.png');
  console.log('page errors:', errs.length ? errs.join(' | ') : 'none');
  // Pixel diffs computed by the caller via python; stash paths.
  console.log('SHOTS:', JSON.stringify({ base, inv, flip, flipInv, flip2 }));
} finally {
  await browser.close().catch(() => {});
}
