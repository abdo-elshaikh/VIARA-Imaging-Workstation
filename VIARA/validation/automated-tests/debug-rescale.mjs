#!/usr/bin/env node
// Probe: what Rescale Intercept does the app parse for the ROI phantom,
// and what does the metadata panel show? Distinguishes:
//  (A) viewport scalarData already HU, finishRoi double-applies rescale
//  (B) parsed intercept is wrong (-2048) and applied once to stored values
import { spawn } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DIST = path.join(ROOT, 'apps/viewer/dist');
const ROI = path.join(ROOT, 'datasets/synthetic-roi-phantom/ROI-0001.dcm');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = spawn('python3', ['-m', 'http.server', '4175', '--directory', DIST], { stdio: 'ignore' });
await sleep(1500);
const browser = await chromium.launch({
  executablePath: path.join(os.homedir(), '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome'),
  args: ['--no-sandbox', '--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
await page.goto('http://localhost:4175/', { waitUntil: 'domcontentloaded' });
await page.getByText('Viewer ready').first().waitFor({ timeout: 30000 });
await page.locator('input[type=file]').first().setInputFiles([ROI]);
await page.getByText('Slice 1 / 1').first().waitFor({ timeout: 30000 });
await sleep(800);
const inspector = await page.locator('.inspector').innerText();
console.log('--- inspector (metadata panel) ---');
console.log(inspector.split('\n').filter((l) => /Rescale|Slope|Intercept|Pixel Spacing/i.test(l)).join('\n'));
await browser.close();
server.kill();
