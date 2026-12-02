#!/usr/bin/env node
/**
 * v0.2.1 Real Headless Chromium Verification (IMG-01, IMG-02, IMG-03, IMG-04).
 *
 * Drives the built production bundle (`apps/viewer/dist`) in headless Chromium
 * with Cornerstone WebGL rendering (SwiftShader) — verifying actual browser
 * rendering, GPU texture upload after Uint16 Modality LUT buffer promotion,
 * cursor pixel probes, ROI statistics, PNG export, independent RWVM evaluation,
 * exact padding bitmask exclusion, and DICOM PS3.5 Annex A.5 Deflated files.
 *
 * Cross-platform (Windows & Linux) via in-process Node static server on port 0.
 * Exits non-zero if any check fails.
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DIST = path.join(ROOT, 'apps/viewer/dist');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'viara-v021-browser-'));

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
};

const results = [];
function check(name, ok, actual) {
  results.push({ name, ok: !!ok, actual: String(actual ?? '') });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  :: ${actual ?? ''}`);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function findChromium() {
  const candidates = [
    chromium.executablePath(),
    path.join(os.homedir(), '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome'),
    path.join(os.homedir(), '.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'),
    path.join(process.env.LOCALAPPDATA ?? '', 'ms-playwright/chromium-1255/chrome-win64/chrome.exe'),
    path.join(process.env.LOCALAPPDATA ?? '', 'ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-win64/chrome-headless-shell.exe'),
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return undefined;
}

function startDistServer() {
  const server = http.createServer((req, res) => {
    const cleanPath = (req.url ?? '/').split('?')[0];
    const rel = cleanPath === '/' ? 'index.html' : cleanPath.replace(/^\/+/, '');
    const filePath = path.join(DIST, rel);
    if (!filePath.startsWith(DIST) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] ?? 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}/` });
    });
  });
}

// ---- Minimal Part-10 DICOM builder for controlled runtime fixtures ----
function elStr(group, element, vr, val) {
  const raw = Buffer.from(val, 'ascii');
  const len = raw.length % 2 === 1 ? raw.length + 1 : raw.length;
  const out = Buffer.alloc(8 + len);
  out.writeUInt16LE(group, 0);
  out.writeUInt16LE(element, 2);
  out.write(vr, 4, 2, 'ascii');
  out.writeUInt16LE(len, 6);
  raw.copy(out, 8);
  if (len > raw.length) out[8 + raw.length] = vr === 'UI' ? 0x00 : 0x20;
  return out;
}
function elU16(group, element, vr, vals) {
  const out = Buffer.alloc(8 + vals.length * 2);
  out.writeUInt16LE(group, 0);
  out.writeUInt16LE(element, 2);
  out.write(vr, 4, 2, 'ascii');
  out.writeUInt16LE(vals.length * 2, 6);
  vals.forEach((v, i) => out.writeUInt16LE(v, 8 + i * 2));
  return out;
}
function elF64(group, element, val) {
  const out = Buffer.alloc(16);
  out.writeUInt16LE(group, 0);
  out.writeUInt16LE(element, 2);
  out.write('FD', 4, 2, 'ascii');
  out.writeUInt16LE(8, 6);
  out.writeDoubleLE(val, 8);
  return out;
}
function elSq(group, element, items) {
  const inner = Buffer.concat(items);
  const head = Buffer.alloc(12);
  head.writeUInt16LE(group, 0);
  head.writeUInt16LE(element, 2);
  head.write('SQ', 4, 2, 'ascii');
  head.writeUInt32LE(inner.length, 8);
  return Buffer.concat([head, inner]);
}
function sqItem(children) {
  const body = Buffer.concat(children);
  const head = Buffer.alloc(8);
  head.writeUInt16LE(0xfffe, 0);
  head.writeUInt16LE(0xe000, 2);
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}
function elOwPixels(bytes) {
  const len = bytes.length % 2 === 1 ? bytes.length + 1 : bytes.length;
  const head = Buffer.alloc(12);
  head.writeUInt16LE(0x7fe0, 0);
  head.writeUInt16LE(0x0010, 2);
  head.write('OW', 4, 2, 'ascii');
  head.writeUInt32LE(len, 8);
  return Buffer.concat([head, bytes, Buffer.alloc(len - bytes.length)]);
}
function elOb2(group, element, bytes) {
  const head = Buffer.alloc(12);
  head.writeUInt16LE(group, 0);
  head.writeUInt16LE(element, 2);
  head.write('OB', 4, 2, 'ascii');
  head.writeUInt32LE(bytes.length, 8);
  return Buffer.concat([head, Buffer.from(bytes)]);
}
function wrapPart10(bodyParts, tsUid = '1.2.840.10008.1.2.1', sopUid = '1.2.826.0.1.3680043.8.498.9999021.1') {
  const preamble = Buffer.alloc(132);
  preamble.write('DICM', 128, 4, 'ascii');
  const metaBody = Buffer.concat([
    elOb2(0x0002, 0x0001, [0x00, 0x01]),
    elStr(0x0002, 0x0002, 'UI', '1.2.840.10008.5.1.4.1.1.2'),
    elStr(0x0002, 0x0003, 'UI', sopUid),
    elStr(0x0002, 0x0010, 'UI', tsUid),
    elStr(0x0002, 0x0012, 'UI', '1.2.826.0.1.3680043.8.498.9999'),
  ]);
  const gl = Buffer.alloc(12);
  gl.writeUInt16LE(0x0002, 0);
  gl.writeUInt16LE(0x0000, 2);
  gl.write('UL', 4, 2, 'ascii');
  gl.writeUInt16LE(4, 6);
  gl.writeUInt32LE(metaBody.length, 8);
  return Buffer.concat([preamble, gl, metaBody, ...bodyParts]);
}

function buildRwvmAnalyticalDcm(filePath) {
  const px = Buffer.alloc(64 * 64 * 2);
  for (let i = 0; i < 64 * 64; i++) px.writeUInt16LE(100, i * 2);
  const sopUid = '1.2.826.0.1.3680043.8.498.9999021.101';
  const studyUid = '1.2.826.0.1.3680043.8.498.9999021.100';
  const seriesUid = '1.2.826.0.1.3680043.8.498.9999021.102';
  const parts = [
    elStr(0x0008, 0x0016, 'UI', '1.2.840.10008.5.1.4.1.1.2'),
    elStr(0x0008, 0x0018, 'UI', sopUid),
    elStr(0x0008, 0x0060, 'CS', 'CT'),
    elStr(0x0010, 0x0010, 'PN', 'RWVM^Browser'),
    elStr(0x0010, 0x0020, 'LO', 'VIARA-RWVM-BROWSER'),
    elStr(0x0020, 0x000d, 'UI', studyUid),
    elStr(0x0020, 0x000e, 'UI', seriesUid),
    elStr(0x0020, 0x0013, 'IS', '1'),
    elStr(0x0020, 0x0032, 'DS', '0\\0\\0'),
    elStr(0x0020, 0x0037, 'DS', '1\\0\\0\\0\\1\\0'),
    elU16(0x0028, 0x0002, 'US', [1]),
    elStr(0x0028, 0x0004, 'CS', 'MONOCHROME2'),
    elU16(0x0028, 0x0010, 'US', [64]),
    elU16(0x0028, 0x0011, 'US', [64]),
    elStr(0x0028, 0x0030, 'DS', '1\\1'),
    elU16(0x0028, 0x0100, 'US', [16]),
    elU16(0x0028, 0x0101, 'US', [16]),
    elU16(0x0028, 0x0102, 'US', [15]),
    elU16(0x0028, 0x0103, 'US', [0]),
    elStr(0x0028, 0x1050, 'DS', '300'),
    elStr(0x0028, 0x1051, 'DS', '600'),
    elStr(0x0028, 0x1052, 'DS', '10'),
    elStr(0x0028, 0x1053, 'DS', '2'),
    elSq(0x0040, 0x9096, [
      sqItem([
        elF64(0x0040, 0x9224, 5),
        elF64(0x0040, 0x9225, 3),
        elU16(0x0040, 0x9211, 'US', [4095]),
        elU16(0x0040, 0x9216, 'US', [0]),
        elSq(0x0040, 0x08ea, [
          sqItem([
            elStr(0x0008, 0x0100, 'SH', 'SUVbw'),
            elStr(0x0008, 0x0102, 'SH', 'UCUM'),
            elStr(0x0008, 0x0104, 'LO', 'SUVbw'),
          ]),
        ]),
      ]),
    ]),
    elOwPixels(px),
  ];
  fs.writeFileSync(filePath, wrapPart10(parts, '1.2.840.10008.1.2.1', sopUid));
}

function buildOddDeflatePs35Dcm(filePath) {
  const px = Buffer.alloc(64 * 64 * 2);
  for (let i = 0; i < 64 * 64; i++) px.writeUInt16LE((i * 13) % 2048, i * 2);
  for (let variant = 0; variant < 32; variant++) {
    const sopUid = `1.2.826.0.1.3680043.8.498.9999021.20${variant}`;
    const ds = Buffer.concat([
      elStr(0x0008, 0x0016, 'UI', '1.2.840.10008.5.1.4.1.1.2'),
      elStr(0x0008, 0x0018, 'UI', sopUid),
      elStr(0x0008, 0x0060, 'CS', 'CT'),
      elStr(0x0010, 0x0010, 'PN', 'Deflate^PS35'),
      elStr(0x0010, 0x0020, 'LO', `VIARA-PS35-${variant}`),
      elStr(0x0020, 0x000d, 'UI', '1.2.826.0.1.3680043.8.498.9999021.200'),
      elStr(0x0020, 0x000e, 'UI', '1.2.826.0.1.3680043.8.498.9999021.201'),
      elStr(0x0020, 0x0013, 'IS', '1'),
      elStr(0x0020, 0x0032, 'DS', '0\\0\\0'),
      elStr(0x0020, 0x0037, 'DS', '1\\0\\0\\0\\1\\0'),
      elU16(0x0028, 0x0002, 'US', [1]),
      elStr(0x0028, 0x0004, 'CS', 'MONOCHROME2'),
      elU16(0x0028, 0x0010, 'US', [64]),
      elU16(0x0028, 0x0011, 'US', [64]),
      elStr(0x0028, 0x0030, 'DS', '1\\1'),
      elU16(0x0028, 0x0100, 'US', [16]),
      elU16(0x0028, 0x0101, 'US', [16]),
      elU16(0x0028, 0x0102, 'US', [15]),
      elU16(0x0028, 0x0103, 'US', [0]),
      elOwPixels(px),
    ]);
    const comp = zlib.deflateRawSync(ds);
    if (comp.length % 2 === 1) {
      const padded = Buffer.concat([comp, Buffer.from([0x00])]);
      fs.writeFileSync(filePath, wrapPart10([padded], '1.2.840.10008.1.2.1.99', sopUid));
      return true;
    }
  }
  throw new Error('Could not construct odd-length raw deflate payload');
}

const rwvmFile = path.join(TMP, 'rwvm-analytical.dcm');
const oddDeflateFile = path.join(TMP, 'ps35-odd-null.dcm');
buildRwvmAnalyticalDcm(rwvmFile);
buildOddDeflatePs35Dcm(oddDeflateFile);

const { server, url } = await startDistServer();
let browser;
const pageErrors = [];
try {
  browser = await chromium.launch({
    executablePath: findChromium(),
    args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => pageErrors.push(String(e)));

  // ---- TEST 1: IMG-02 overflow render + probe + ROI + PNG export -------
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready').first().waitFor({ timeout: 30000 });
  const overflowFile = path.join(ROOT, 'datasets/v020-p1-fixtures/p1-lut-overflow-u8.dcm');
  await page.locator('input[type=file]').first().setInputFiles([overflowFile]);
  await page.getByText('Slice 1 / 1').first().waitFor({ timeout: 30000 });
  await sleep(900);

  const importWarnings = await page.locator('.import-errors').innerText().catch(() => '');
  check(
    'IMG-02 overflow-u8 loads with zero overflow skip warning',
    !importWarnings.includes('cannot hold') && !importWarnings.includes('Modality LUT skipped'),
    importWarnings ? importWarnings.replace(/\n/g, ' | ').slice(0, 140) : 'clean import warnings check',
  );

  // Sample actual rendered WebGL pixels inside the canvas: because the 64x64
  // pattern repeats every 4 rows ((r*64+c)%256), LUT[i]=2*i maps stored 0..255
  // to modality 0..510, whereas WC=40/WW=400 clips >= 240 to 255 white!
  // On row r=0 (top of band), modality=0..126 -> dark/mid gray (< 240);
  // on row r=2..3 (bottom of band), modality=256..510 -> PURE WHITE (255)!
  // If display had skipped Modality LUT, max white bands wouldn't clip at 240!
  const canvasStats = await page.evaluate(() => {
    const c = document.querySelector('.viewport-element canvas');
    if (!c) return { ok: false, reason: 'no canvas' };
    const snap = document.createElement('canvas');
    snap.width = c.width;
    snap.height = c.height;
    const ctx2d = snap.getContext('2d');
    ctx2d.drawImage(c, 0, 0);
    const img = ctx2d.getImageData(0, 0, c.width, c.height).data;
    let nonZero = 0;
    let whiteCount = 0;
    let midGrayCount = 0;
    for (let i = 0; i < img.length; i += 4) {
      const v = img[i];
      if (v > 0) nonZero++;
      if (v >= 250) whiteCount++;
      if (v >= 80 && v <= 160) midGrayCount++;
    }
    return { ok: nonZero > 100 && whiteCount > 100 && midGrayCount > 100, nonZero, whiteCount, midGrayCount, w: c.width, h: c.height };
  });
  check(
    'IMG-02 overflow-u8 renders actual WebGL gradient + LUT saturation bands',
    canvasStats.ok,
    JSON.stringify(canvasStats),
  );

  // Activate Probe tool and hover near center of viewport to read real LUT value
  await page.getByRole('button', { name: 'Probe', exact: true }).click();
  const vpBox = await page.locator('.viewport-element').first().boundingBox();
  await page.mouse.move(vpBox.x + vpBox.width * 0.5, vpBox.y + vpBox.height * 0.5);
  await page.mouse.click(vpBox.x + vpBox.width * 0.5, vpBox.y + vpBox.height * 0.5);
  await sleep(250);
  const probeText = await page.locator('[data-testid="pixel-probe-readout"]').innerText().catch(() => '');
  const probeValMatch = probeText.match(/\)\s+([0-9.-]+)\s+/);
  const probeNum = probeValMatch ? Number(probeValMatch[1]) : NaN;
  // On any pixel near center (32,32): stored ~32 -> Modality LUT=2*32=64 (exact even integer!)
  check(
    'IMG-02 overflow-u8 browser Probe reads promoted LUT value (even integer in 0..510)',
    Number.isFinite(probeNum) && probeNum >= 0 && probeNum <= 510 && Math.abs(probeNum % 2) < 0.01 && probeNum > 50,
    probeText || 'no probe HUD',
  );

  // Trigger Export PNG button in StudySidebar and inspect downloaded PNG!
  const exportBtn = page.getByRole('button', { name: /Export PNG/i }).first();
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 10000 }), exportBtn.click()]);
  const dlPath = await dl.path();
  const stat = dlPath ? fs.statSync(dlPath) : null;
  check('IMG-02 PNG export produces valid image', !!stat && stat.size > 1000, `bytes=${stat?.size ?? 0}`);

  // ---- TEST 2: IMG-01 RWVM independent quantitative readout ----------
  await page.getByRole('button', { name: 'Close study', exact: true }).click();
  await sleep(300);
  await page.locator('input[type=file]').first().setInputFiles([rwvmFile]);
  await page.getByText('Slice 1 / 1').first().waitFor({ timeout: 30000 });
  await sleep(700);
  await page.getByRole('button', { name: 'Probe', exact: true }).click();
  await page.mouse.move(vpBox.x + vpBox.width * 0.5, vpBox.y + vpBox.height * 0.5);
  await page.mouse.click(vpBox.x + vpBox.width * 0.5, vpBox.y + vpBox.height * 0.5);
  await sleep(250);
  const rwvmProbeText = await page.locator('[data-testid="pixel-probe-readout"]').innerText().catch(() => '');
  check(
    'IMG-01 RWVM browser Probe reads independent 305.0 SUVbw (NOT chained 635)',
    rwvmProbeText.includes('305.0') && rwvmProbeText.includes('SUVbw') && !rwvmProbeText.includes('635'),
    rwvmProbeText || 'no RWVM probe readout',
  );

  // ---- TEST 3: IMG-03 Exact pixel padding exclusion in live ROI ------
  await page.getByRole('button', { name: 'Close study', exact: true }).click();
  await sleep(300);
  const padFiles = [
    path.join(ROOT, 'datasets/v020-p1-fixtures/p1-lut-padding-0001.dcm'),
    path.join(ROOT, 'datasets/v020-p1-fixtures/p1-lut-padding-0002.dcm'),
  ];
  await page.locator('input[type=file]').first().setInputFiles(padFiles);
  await page.getByText('Slice 1 / 2').first().waitFor({ timeout: 30000 });
  await sleep(700);
  await page.getByRole('button', { name: 'Rect ROI', exact: true }).click();
  // Cover background (stored=0 -> 1000) + uniform block (rows 16..31, cols 16..31 -> 1100)
  // On 64x64 fitted square centered inside vpBox (width > height):
  const side = Math.min(vpBox.width, vpBox.height);
  const ox = vpBox.x + (vpBox.width - side) / 2;
  const oy = vpBox.y + (vpBox.height - side) / 2;
  await page.mouse.move(ox + (8 / 64) * side, oy + (8 / 64) * side);
  await page.mouse.down();
  await page.mouse.move(ox + (38 / 64) * side, oy + (38 / 64) * side, { steps: 6 });
  await page.mouse.up();
  await sleep(300);
  const bottomBar = await page.locator('.measure-readout').first().innerText().catch(() => '');
  const svgLabels = await page.locator('.viewport-element svg text').allInnerTexts().catch(() => []);
  await page.getByRole('tab', { name: /Measure/i }).click();
  await sleep(200);
  const measureTabText = await page.locator('section[aria-label="Measurements and key images"]').innerText().catch(() => '');
  const combinedRoi = `${bottomBar}\n${svgLabels.join(' ')}\n${measureTabText}`;
  check(
    'IMG-03 ROI on background + block excludes padding (Mean 1100.0, never diluted ~1023)',
    combinedRoi.includes('1100.0') && combinedRoi.includes('padding pixels excluded'),
    combinedRoi.replace(/\n/g, ' | ').slice(0, 220),
  );

  // ---- TEST 4: IMG-04 Deflated PS3.5 Annex A.5 + trailing reject -----
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready').first().waitFor({ timeout: 30000 });
  await page.locator('input[type=file]').first().setInputFiles([oddDeflateFile]);
  await page.getByText('Slice 1 / 1').first().waitFor({ timeout: 30000 });
  await sleep(600);
  const oddStudies = await page.locator('.study-card').count();
  const oddNotice = await page.locator('.import-errors').innerText().catch(() => '');
  const bodyAfterOdd = await page.locator('body').innerText();
  const oddPixels = await page.evaluate(() => {
    const c = document.querySelector('.viewport-element canvas');
    if (!c) return 0;
    const s = document.createElement('canvas');
    s.width = c.width; s.height = c.height;
    const x = s.getContext('2d'); x.drawImage(c, 0, 0);
    const d = x.getImageData(0, 0, c.width, c.height).data;
    let nz = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 0) nz++;
    return nz;
  });
  check(
    'IMG-04 PS3.5 odd-length deflate with 0x00 padding imports & renders Slice 1 / 1',
    oddStudies === 1 && oddPixels > 100 && /Deflated|inflated/i.test(`${oddNotice}\n${bodyAfterOdd}`),
    `studies=${oddStudies} pixels=${oddPixels} notice=${oddNotice.replace(/\n/g, ' | ').slice(0, 140)}`,
  );

  await page.getByRole('button', { name: 'Close study', exact: true }).click();
  await sleep(300);
  const trailing17 = path.join(ROOT, 'datasets/v020-p1-fixtures/p1-deflate-trailing.dcm');
  await page.locator('input[type=file]').first().setInputFiles([trailing17]);
  await sleep(900);
  const studyCountAfterTrailing = await page.locator('.study-card').count();
  const trailWarn = await page.locator('.import-errors').innerText().catch(() => '');
  check(
    'IMG-04 excess 17 trailing deflate bytes refused with 0 studies',
    studyCountAfterTrailing === 0 && /trailing/i.test(trailWarn),
    `studies=${studyCountAfterTrailing} warn=${trailWarn.slice(0, 120)}`,
  );

  check('Zero uncaught page errors', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
} finally {
  if (browser) await browser.close().catch(() => {});
  server.close();
  fs.rmSync(TMP, { recursive: true, force: true });
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} browser checks passed`);
if (failed.length > 0) {
  console.log(`FAILED: ${failed.map((r) => r.name).join(', ')}`);
  process.exit(1);
}
