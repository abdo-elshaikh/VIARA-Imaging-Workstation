#!/usr/bin/env node
/** Final probes (part 4):
 *  F1: Flip H, then Point-click exactly on marker C's DISPLAYED spot.
 *      Export measurements JSON and read the stored pixel coords.
 *      Display-consistent mapping -> (78,78). Camera-flipped mapping
 *      (camera says flipped, display is not) -> (78,178).
 *  F2: Clean adversarial screenshots taken IMMEDIATELY after the bad
 *      import (no recovery import first): study list, metadata, viewport.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../..');
const DS = path.join(ROOT, 'datasets');
const ADV = path.join(__dirname, 'adversarial');
const OUT = path.join(ROOT, 'artifacts/validation/independent-audit');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'viara-audit6-'));
const BASE = process.env.VIARA_AUDIT_BASE || 'http://localhost:4191/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PHANTOM = [1, 2, 3, 4, 5].map((n) => path.join(DS, 'synthetic-ct-phantom', `IM-000${n}.dcm`));
const browser = await chromium.launch({
  executablePath: path.join(os.homedir(), '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome'),
  args: ['--no-sandbox', '--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader'],
});
try {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await page.locator('input[type=file]').first().setInputFiles(PHANTOM);
  await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
  await page.locator('input[aria-label^="Frame number"]').first().fill('3');
  await page.getByText('Slice 3 / 5').first().waitFor({ timeout: 15000 });
  await sleep(800);
  // Marker C displayed at screen (291.6, 189.6) in the viewport-element
  // screenshot coords; element box offset converts to page coords.
  const box = await page.locator('.viewport-element').first().boundingBox();
  // Re-derive from the element screenshot instead of hard-coding: the
  // element screenshot is 824x620; C was at (291.6,189.6) in shot coords.
  const clickC = { x: box.x + 291.6, y: box.y + 189.6 };
  await page.getByRole('button', { name: 'Flip H', exact: true }).click();
  await sleep(700);
  const cam = await page.evaluate(() => {
    const c = window.__viaraRenderingEngine?.getViewport('viara-viewport-0')?.getCamera();
    return c ? { flipH: c.flipHorizontal } : null;
  });
  console.log('F1 camera after Flip H:', JSON.stringify(cam));
  await page.getByRole('button', { name: 'Point', exact: true }).click();
  await page.mouse.click(clickC.x, clickC.y);
  await sleep(600);
  const panel = await page.locator('section[aria-label="Measurements and key images"]').innerText();
  console.log('F1 panel after Point click on displayed C spot:', JSON.stringify(panel.slice(0, 400)));
  // Export JSON and read the stored point coords.
  const dl = page.waitForEvent('download', { timeout: 15000 });
  await page.locator('section[aria-label="Measurements and key images"]').getByRole('button', { name: 'Export JSON', exact: true }).click();
  const download = await dl;
  const exportPath = path.join(TMP, 'flip-point-export.json');
  await download.saveAs(exportPath);
  const exported = JSON.parse(fs.readFileSync(exportPath, 'utf8'));
  console.log('F1 exported point record:', JSON.stringify(exported).slice(0, 800));
  await page.screenshot({ path: path.join(OUT, 'audit-flip-point.png') });
  console.log('F1 page errors:', errs.length ? errs.join(' | ') : 'none');

  // ---- F2: clean adversarial screenshots --------------------------------
  for (const file of ['ADV-truncated.dcm', 'ADV-no-pixeldata.dcm', 'ADV-no-ipp.dcm', 'ADV-zero-spacing.dcm', 'ADV-1x1.dcm']) {
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
    await page.locator('input[type=file]').first().setInputFiles([path.join(ADV, file)]);
    await sleep(2500);
    const body = await page.locator('body').innerText();
    const studies = await page.locator('.study-browser, [aria-label="Study browser"], aside').first().innerText().catch(() => '');
    console.log(`F2 ${file}: slice=${(body.match(/Slice \d+ \/ \d+/) ?? ['none'])[0]} studies-snippet=${JSON.stringify(studies.slice(0, 200))} importErr=${(await page.locator('.import-errors').first().innerText().catch(() => '')).slice(0, 120) || '(none)'}`);
    await page.screenshot({ path: path.join(OUT, `audit-clean-adv-${file}.png`) });
  }
} finally {
  await browser.close().catch(() => {});
}
