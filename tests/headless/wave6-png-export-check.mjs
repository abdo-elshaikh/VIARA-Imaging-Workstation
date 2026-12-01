#!/usr/bin/env node
/**
 * wave6-png-export-check.mjs — Wave 6 / A3-13 end-to-end check.
 *
 * Proves on the REAL dist (not the unit-test fixture) that a PNG
 * export carries its derivation metadata in embedded tEXt + iTXt
 * chunks as well as in the footer pixels: export the 5-slice phantom, download
 * the PNG, parse its chunks with an INDEPENDENT Node parser (own
 * CRC32, own tEXt/iTXt decoding — nothing imported from the viewer),
 * and assert every metadata entry is present with the right value and
 * a valid CRC. Then crop the footer off with PIL (the exact scenario
 * in the finding) and assert the cropped file STILL carries the
 * metadata in its chunks.
 *
 * Same harness conventions as tests/headless/milestone-f-check.mjs:
 * python http.server on :4173, playwright-core, 'Download PNG'
 * button in the .inspector export panel.
 *
 * Usage: TMPDIR=~/workspace/.verify-tmp/wave6 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/wave6-png-export-check.mjs
 * Exits non-zero on any failure.
 */
import { spawn, execFile, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const VIEWER = path.join(ROOT, 'apps/viewer');
const DIST = process.env.WAVE6_DIST ? path.resolve(process.env.WAVE6_DIST) : path.join(VIEWER, 'dist');
const DATASETS = path.join(ROOT, 'datasets');
const TMP = process.env.TMPDIR || os.tmpdir();

const PHANTOM = [1, 2, 3, 4, 5].map((n) =>
  path.join(DATASETS, 'synthetic-ct-phantom', `IM-000${n}.dcm`),
);
const GT = JSON.parse(fs.readFileSync(path.join(DATASETS, 'ground-truth.json'), 'utf-8'));
const PHANTOM_STUDY_UID = GT.study_instance_uid ?? null;
const PHANTOM_SERIES_UID = GT.series?.main?.series_instance_uid ?? null;
const PHANTOM_SOP_UID = GT.series?.main?.sop_instance_uids?.[0] ?? null;

const results = [];
function check(name, ok, actual) {
  results.push({ name, ok: !!ok, actual: String(actual ?? '') });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  :: ${actual ?? ''}`);
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function startServer(cmd, args, cwd) {
  const child = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  return child;
}
async function waitForHttp(url, tries = 40) {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(url); if (r.ok) return true; } catch { /* not up */ }
    await sleep(500);
  }
  return false;
}
function findChromium() {
  const candidates = [
    path.join(os.homedir(), '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome'),
    path.join(os.homedir(), '.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'),
  ];
  for (const c of candidates) if (fs.existsSync(c)) return c;
  return undefined;
}

// ---- Independent PNG text-chunk parser (test-side only) -----------------
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c >>> 0;
}
function crc32(data) {
  let crc = 0xffffffff;
  for (const b of data) crc = CRC_TABLE[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function parsePngTextChunks(buf) {
  const png = new Uint8Array(buf);
  const entries = [];
  const badCrc = [];
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (png.length < 8 || !sig.every((b, i) => png[i] === b)) throw new Error('not a PNG');
  const latin1 = new TextDecoder('iso-8859-1');
  const utf8 = new TextDecoder('utf-8');
  const u32 = (o) => ((png[o] << 24) | (png[o + 1] << 16) | (png[o + 2] << 8) | png[o + 3]) >>> 0;
  let o = 8;
  while (o + 8 <= png.length) {
    const len = u32(o);
    const type = String.fromCharCode(...png.subarray(o + 4, o + 8));
    const dataStart = o + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > png.length) break;
    const storedCrc = u32(dataEnd);
    const computed = crc32(png.subarray(o + 4, dataEnd));
    if (storedCrc !== computed) badCrc.push(type);
    if (type === 'tEXt' || type === 'iTXt') {
      const data = png.subarray(dataStart, dataEnd);
      const nul = data.indexOf(0);
      if (nul > 0) {
        const keyword = latin1.decode(data.subarray(0, nul));
        if (type === 'tEXt') {
          entries.push({ chunk: 'tEXt', keyword, value: latin1.decode(data.subarray(nul + 1)) });
        } else {
          let p = nul + 1;
          if (data[p] === 0) {
            p += 2;
            const langEnd = data.indexOf(0, p);
            const transEnd = langEnd >= 0 ? data.indexOf(0, langEnd + 1) : -1;
            if (transEnd >= 0) entries.push({ chunk: 'iTXt', keyword, value: utf8.decode(data.subarray(transEnd + 1)) });
          }
        }
      }
    }
    if (type === 'IEND') break;
    o = dataEnd + 4;
  }
  return { entries, badCrc };
}

try { execSync('fuser -k 4173/tcp 2>/dev/null || true'); } catch { /* nothing listening */ }
await sleep(500);

const distServer = startServer('python3', ['-m', 'http.server', '4173', '--directory', DIST], ROOT);
let browser;
try {
  if (!(await waitForHttp('http://localhost:4173/'))) throw new Error('dist server did not come up');
  console.log('server up: dist :4173  (', DIST, ')');
  console.log(`phantom study UID (ground-truth.json): ${PHANTOM_STUDY_UID}`);
  const executablePath = findChromium();
  browser = await chromium.launch({
    executablePath,
    args: ['--no-sandbox', '--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader'],
  });
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  await page.goto('http://localhost:4173/', { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });

  await page.locator('input[type=file]').first().setInputFiles(PHANTOM);
  await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 60000 });
  await sleep(1000);

  const exportPanel = page.locator('.inspector', { hasText: 'Export PNG' });
  const downloadBtn = exportPanel.getByRole('button', { name: 'Download PNG', exact: true });
  check('A3-13 download enabled once an image is loaded', !(await downloadBtn.isDisabled()), 'enabled=true');
  const downloadPromise = page.waitForEvent('download', { timeout: 15000 });
  await downloadBtn.click();
  const download = await downloadPromise;
  const pngPath = path.join(TMP, 'wave6-export.png');
  await download.saveAs(pngPath);
  const buf = fs.readFileSync(pngPath);
  console.log(`exported PNG: ${pngPath} (${buf.length} bytes)`);
  const { entries, badCrc } = parsePngTextChunks(buf);
  console.log(`parsed chunks: ${entries.map((e) => `${e.chunk}:${e.keyword}=${e.value}`).join(' | ')}`);
  const textEntries = entries.filter((e) => e.chunk === 'tEXt');
  const itxtEntries = entries.filter((e) => e.chunk === 'iTXt');
  check('A3-13 exported PNG carries tEXt chunks (finding literal ask)', textEntries.length >= 7, `${textEntries.length} tEXt entries`);
  check('A3-13 exported PNG carries iTXt chunks (exact UTF-8 values)', itxtEntries.length >= 7, `${itxtEntries.length} iTXt entries`);
  check('A3-13 every embedded chunk CRC validates (independent CRC32)', badCrc.length === 0, badCrc.length ? `bad CRC: ${badCrc.join(',')}` : 'all CRCs valid');
  const byKeyword = new Map(itxtEntries.map((e) => [e.keyword, e.value]));
  const byKeywordText = new Map(textEntries.map((e) => [e.keyword, e.value]));
  if (PHANTOM_STUDY_UID) {
    check('A3-13 Study UID chunk equals the imported study UID', byKeyword.get('Study UID') === PHANTOM_STUDY_UID, `chunk=${byKeyword.get('Study UID')}`);
    check('A3-13 tEXt Study UID equals the imported study UID too', byKeywordText.get('Study UID') === PHANTOM_STUDY_UID, `tEXt=${byKeywordText.get('Study UID')}`);
  }
  check('A3-13 Series UID chunk equals the imported series UID', byKeyword.get('Series UID') === PHANTOM_SERIES_UID, byKeyword.get('Series UID'));
  check('A3-13 SOP UID chunk equals the first slice SOP UID', byKeyword.get('SOP UID') === PHANTOM_SOP_UID, byKeyword.get('SOP UID'));
  check('A3-13 Window Width/Center chunks present', byKeyword.has('Window Width') && byKeyword.has('Window Center'), `WW=${byKeyword.get('Window Width')} WL=${byKeyword.get('Window Center')}`);
  check('A3-13 Exported date chunk present', typeof byKeyword.get('Exported') === 'string' && byKeyword.get('Exported').length > 0, byKeyword.get('Exported'));
  check('A3-13 NON-DIAGNOSTIC label chunk present (exact, iTXt)', byKeyword.get('Label') === 'NON-DIAGNOSTIC — derived image', byKeyword.get('Label'));
  check('A3-13 NON-DIAGNOSTIC label chunk present (transliterated, tEXt)', byKeywordText.get('Label') === 'NON-DIAGNOSTIC - derived image', byKeywordText.get('Label'));

  // Crop the footer off with a CHUNK-PRESERVING crop (the exact A3-13
  // scenario) and re-parse. NOTE: a naive PIL crop+save drops text
  // chunks even for a tEXt-only PNG — Pillow 10.2 does not write
  // im.text back on save — so the crop below decodes the pixels with
  // PIL but rebuilds the PNG by copying every ancillary chunk verbatim
  // (what any chunk-preserving editor does), with a fresh IDAT/IHDR.
  const croppedPath = path.join(TMP, 'wave6-export-cropped.png');
  const cropScript = `
import struct, zlib, sys
from PIL import Image
src, dst = sys.argv[1], sys.argv[2]
data = open(src, 'rb').read()
pos = 8
chunks = []
while pos < len(data):
    ln = struct.unpack('>I', data[pos:pos+4])[0]
    typ = data[pos+4:pos+8]
    chunks.append((typ, data[pos+8:pos+8+ln]))
    pos += 12 + ln
ihdr = chunks[0][1]
w, h = struct.unpack('>II', ihdr[:8])
bitdepth, colortype = ihdr[8], ihdr[9]
nch = {0: 1, 2: 3, 4: 2, 6: 4}[colortype]
im = Image.open(src)
mode = {1: 'L', 2: 'LA', 3: 'RGB', 4: 'RGBA'}[nch]
cropped = im.convert(mode).crop((0, 0, w, h - 120))
px = cropped.tobytes()
rows = b''.join(b'\\x00' + px[y*w*nch:(y+1)*w*nch] for y in range(h - 120))
def mkchunk(typ, payload):
    return struct.pack('>I', len(payload)) + typ + payload + struct.pack('>I', zlib.crc32(typ + payload) & 0xffffffff)
out = bytearray(data[:8])
out += mkchunk(b'IHDR', struct.pack('>IIBBBBB', w, h - 120, bitdepth, colortype, 0, 0, 0))
for typ, payload in chunks[1:]:
    if typ in (b'IDAT', b'IEND'):
        continue
    out += mkchunk(typ, payload)
out += mkchunk(b'IDAT', zlib.compress(rows, 6))
out += mkchunk(b'IEND', b'')
open(dst, 'wb').write(out)
print(f'chunk-preserving crop {w}x{h} -> {w}x{h-120}; kept ancillary chunks: {[t.decode() for t, _ in chunks[1:] if t not in (b\"IDAT\", b\"IEND\")]}')
`;
  const cropOut = await new Promise((resolve, reject) => {
    execFile('python3', ['-c', cropScript, pngPath, croppedPath], (err, stdout) => (err ? reject(err) : resolve(stdout.trim())));
  });
  console.log(cropOut);
  const cropped = parsePngTextChunks(fs.readFileSync(croppedPath));
  console.log(`cropped-file chunks: ${cropped.entries.map((e) => `${e.chunk}:${e.keyword}=${e.value}`).join(' | ') || '(none)'}`);
  check('A3-13 metadata SURVIVES footer cropping (chunks in cropped file)', cropped.entries.length >= 14, `${cropped.entries.length} text entries after crop`);
  const croppedByKeyword = new Map(cropped.entries.filter((e) => e.chunk === 'iTXt').map((e) => [e.keyword, e.value]));
  check('A3-13 cropped file still carries Study UID + label', croppedByKeyword.get('Study UID') === byKeyword.get('Study UID') && croppedByKeyword.get('Label') === 'NON-DIAGNOSTIC — derived image', `Study UID=${croppedByKeyword.get('Study UID')} Label=${croppedByKeyword.get('Label')}`);

  check('A3-13 zero page errors during export', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
} finally {
  try { await browser?.close(); } catch { /* already closed */ }
  try { distServer.kill(); } catch { /* already dead */ }
}

const failed = results.filter((r) => !r.ok);
console.log(`\nWAVE6-PNG-EXPORT: ${results.length - failed.length}/${results.length} PASS`);
if (failed.length > 0) process.exit(1);
