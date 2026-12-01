#!/usr/bin/env node
/** Focused probe: does Flip H / Rotate actually change the camera?
 * Reads camera state via window.__viaraRenderingEngine (the app's own
 * debug handle) before/after toolbar clicks, and re-screenshots. */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../..');
const DS = path.join(ROOT, 'datasets');
const OUT = path.join(ROOT, 'artifacts/validation/independent-audit');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'viara-audit3-'));
const BASE = process.env.VIARA_AUDIT_BASE || 'http://localhost:4191/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function mapBright(png, threshold = 100, minPx = 15) {
  return new Promise((resolve, reject) => {
    execFile('python3', [path.join(__dirname, 'map_bright.py'), png, String(threshold), String(minPx)],
      (err, stdout) => (err ? reject(err) : resolve(JSON.parse(stdout))));
  });
}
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
  const cams = () => page.evaluate(() => {
    const eng = window.__viaraRenderingEngine;
    if (!eng) return 'NO ENGINE HANDLE';
    const vp = eng.getViewport('viara-viewport-0');
    if (!vp) return 'NO VIEWPORT viara-viewport-0';
    const cam = vp.getCamera();
    return { 'viara-viewport-0': { flipH: cam.flipHorizontal, flipV: cam.flipVertical, rotation: cam.rotation } };
  });
  const markers = () => page.locator('.orientation-marker').allInnerTexts().then((a) => a.join('/'));
  console.log('viewports+cameras baseline:', JSON.stringify(await cams()));
  console.log('markers baseline:', await markers());
  const shot = async (name) => {
    const p = path.join(TMP, name);
    await page.locator('.viewport-element').first().screenshot({ path: p });
    const cls = (await mapBright(p, 100, 15)).clusters.slice(0, 3)
      .map((c) => `(${c.cx.toFixed(1)},${c.cy.toFixed(1)},n=${c.n})`).join(' ');
    console.log(name, 'top clusters:', cls);
  };
  await shot('p3-base.png');
  await page.getByRole('button', { name: 'Flip H', exact: true }).click();
  await sleep(800);
  console.log('cameras after Flip H click:', JSON.stringify(await cams()));
  console.log('markers after Flip H:', await markers());
  await shot('p3-flipH.png');
  await page.getByRole('button', { name: '⟳ 90°', exact: true }).click();
  await sleep(800);
  console.log('cameras after Rotate +90 click:', JSON.stringify(await cams()));
  console.log('markers after Rotate:', await markers());
  await shot('p3-rot90.png');
  console.log('page errors:', errs.length ? errs.join(' | ') : 'none');
  await page.screenshot({ path: path.join(OUT, 'audit-flip-probe.png') });
} finally {
  await browser.close().catch(() => {});
}
