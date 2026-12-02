#!/usr/bin/env node
// Debug: what does the viewport actually show? Prints element box,
// canvas size, screenshot size, and all bright clusters.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { execFile } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DIST = path.join(ROOT, 'apps/viewer/dist');
const PHANTOM = [1, 2, 3, 4, 5].map((n) => path.join(ROOT, 'datasets/synthetic-ct-phantom', `IM-000${n}.dcm`));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = spawn('python3', ['-m', 'http.server', '4174', '--directory', DIST], { stdio: 'ignore' });
await sleep(1500);
const browser = await chromium.launch({
  executablePath: path.join(os.homedir(), '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome'),
  args: ['--no-sandbox', '--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
await page.goto('http://localhost:4174/', { waitUntil: 'domcontentloaded' });
await page.getByText('Viewer ready').first().waitFor({ timeout: 30000 });
await page.locator('input[type=file]').first().setInputFiles(PHANTOM);
await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
await page.locator('input[aria-label^="Frame number"]').first().fill('3');
await page.getByText('Slice 3 / 5').first().waitFor({ timeout: 15000 });
await sleep(1000);
const info = await page.evaluate(() => {
  const el = document.querySelector('.viewport-element');
  const canvas = el.querySelector('canvas');
  const r = el.getBoundingClientRect();
  return {
    elementBox: { x: r.x, y: r.y, w: r.width, h: r.height },
    canvas: canvas ? { w: canvas.width, h: canvas.height, cw: canvas.clientWidth, ch: canvas.clientHeight } : null,
    dpr: window.devicePixelRatio,
  };
});
console.log(JSON.stringify(info, null, 1));
const shot = '/tmp/viewport-debug.png';
await page.locator('.viewport-element').first().screenshot({ path: shot });
console.log('screenshot saved', shot);
await new Promise((resolve, reject) => {
  execFile('python3', [path.join(__dirname, 'map_markers.py'), shot, '100'], (err, stdout) => {
    if (err) return reject(err);
    console.log('clusters:', stdout);
    resolve();
  });
});
// ASCII brightness map, downsampled 8x, to see what is bright and where
await new Promise((resolve, reject) => {
  const py = `from PIL import Image
import numpy as np
im = np.asarray(Image.open('${shot}').convert('L'))
h, w = im.shape
print('shot size', w, h)
for y in range(0, h, 16):
    row = ''
    for x in range(0, w, 8):
        v = im[y:y+16, x:x+8].max()
        row += '#' if v > 180 else ('+' if v > 100 else ('.' if v > 20 else ' '))
    print(f'{y:4d} {row}')`;
  execFile('python3', ['-c', py], (err, stdout, stderr) => {
    console.log(stdout); if (stderr) console.log('STDERR', stderr);
    err ? reject(err) : resolve();
  });
});
await browser.close();
server.kill();
