#!/usr/bin/env node
/**
 * wave6-phase21-screenshots.mjs — Phase 21 final design polish pass.
 *
 * Takes FRESH screenshots of all three modes on the exact post-Wave-6
 * dist, at 1400x900 and 1280x720, into
 * artifacts/audit/screenshots/final/ (p21-*.png), and re-measures the
 * Wave 4 design fixes that Phase 21 must confirm still hold:
 *  - V4-01 / A4-10 topbar hint not truncated (web 1280x720, desktop
 *    1400x900, web 1400x900)
 *  - V4-02 patient preset dropdown: placeholder 'Preset / إعداد' fits
 *    the select (canvas-measured text width vs clientWidth)
 *  - A4-11 MPR pane controls: exactly 3 rows per pane, equal heights,
 *    <= 120 px, at 1400x900 (volume phantom)
 *  - A4-09 toolbar labels toggle ON: >= 9 tool labels + >= 5 group
 *    captions at both widths
 *  - A4-15 preferences panel still toggles with the P key (open ->
 *    closed -> open, via aria-expanded) and renders its content when
 *    scrolled into view (the panel lives in the right sidebar below
 *    the metadata panel, so the screenshot scrolls it into view like
 *    wave4-check's W4-14 leg does). Persistence of a custom preset
 *    across reload was verified in Wave 4 (W4-14) and is not re-tested
 *    here.
 *
 * Same harness conventions as tests/headless/wave4-check.mjs and
 * final-look-screenshots.mjs: python http.server on :4173 (+ mock
 * DICOMweb on :8043 for the patient launch), playwright-core, the
 * milestone-c marker method for the 50.0 mm distance. The patient
 * legs are served from a COPY of dist whose config.json declares the
 * mock gateway (A6-01: launches resolve the gateway from config.json
 * only — see the note above the server setup).
 *
 * Usage: TMPDIR=~/workspace/.verify-tmp/wave6 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/wave6-phase21-screenshots.mjs
 * Exits non-zero on any failed confirmation (a Wave 4 fix regressed).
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
const ARTIFACTS = path.join(ROOT, 'artifacts/audit/screenshots/final');
const TMP = process.env.TMPDIR || os.tmpdir();

const PHANTOM = [1, 2, 3, 4, 5].map((n) =>
  path.join(ROOT, 'datasets/synthetic-ct-phantom', `IM-000${n}.dcm`),
);
const VOLUME = Array.from({ length: 24 }, (_, i) =>
  path.join(ROOT, 'datasets/synthetic-volume-phantom', `VOL-${String(i + 1).padStart(4, '0')}.dcm`),
);
const PHANTOM_UID = '1.2.826.0.1.3680043.8.498.38038141909108577931230305512492347028';

const results = [];
function check(name, ok, actual) {
  results.push({ name, ok: !!ok, actual: String(actual ?? '') });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  :: ${actual ?? ''}`);
}
function info(name, actual) { console.log(`INFO  ${name}  :: ${actual}`); }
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
function runMapMarkers(png, threshold = 100) {
  return new Promise((resolve, reject) => {
    execFile('python3', [path.join(__dirname, 'map_markers.py'), png, String(threshold)], (err, stdout) => {
      if (err) return reject(err);
      resolve(JSON.parse(stdout));
    });
  });
}

async function hintProbe(page) {
  return page.evaluate(() => {
    const el = document.querySelector('.topbar .hint');
    if (!el) return null;
    return {
      text: el.textContent.trim(),
      sw: el.scrollWidth,
      cw: el.clientWidth,
      truncated: el.scrollWidth > el.clientWidth + 1,
    };
  });
}

async function importFiles(pg, files, sliceText) {
  await pg.locator('input[type=file]').first().setInputFiles(files);
  await pg.getByText(sliceText).first().waitFor({ timeout: 60000 });
  await sleep(800);
}

/** Milestone-c method: draw the 50.0 mm distance on the phantom. */
async function draw50mm(page) {
  await page.locator('input[aria-label^="Frame number"]').first().fill('3');
  await page.getByText('Slice 3 / 5').first().waitFor({ timeout: 15000 });
  await sleep(800);
  const el = page.locator('.viewport-element').first();
  const box = await el.boundingBox();
  const shot = path.join(TMP, 'p21-viewport.png');
  await el.screenshot({ path: shot });
  const { clusters } = await runMapMarkers(shot, 100);
  let best = null;
  for (let i = 0; i < clusters.length; i++) {
    for (let j = 0; j < clusters.length; j++) {
      if (i === j) continue;
      const a = clusters[i], b = clusters[j];
      if (Math.abs(a.cy - b.cy) > 3 || b.cx <= a.cx) continue;
      const scale = (b.cx - a.cx) / 100;
      if (scale < 1 || scale > 4) continue;
      const predC = { x: a.cx, y: a.cy - 50 * scale };
      const c = clusters.find((k) => k !== a && k !== b && Math.hypot(k.cx - predC.x, k.cy - predC.y) < 8);
      if (!c) continue;
      const score = Math.min(a.n, b.n, c.n);
      if (!best || score > best.score) best = { score, a, b, c, scale };
    }
  }
  if (!best) throw new Error('no marker triplet found for measurement');
  const { a: A, scale } = best;
  const offX = A.cx - 78 * scale;
  const offY = A.cy - 128 * scale;
  const toCanvas = (row, col) => ({ x: box.x + offX + col * scale, y: box.y + offY + row * scale });
  await page.getByRole('button', { name: 'Measure', exact: true }).click();
  let p = toCanvas(128, 78); await page.mouse.click(p.x, p.y);
  p = toCanvas(128, 178); await page.mouse.click(p.x, p.y);
  await sleep(500);
  const text = await page.locator('.measure-readout').first().innerText().catch(() => '');
  if (!text.includes('50.0 mm')) throw new Error(`measurement did not read 50.0 mm: ${text}`);
  return text.trim().replace(/\s+/g, ' ');
}

async function labelsOnProbe(page) {
  return page.evaluate(() => ({
    toolLabels: document.querySelectorAll('.toolbar .tool-label').length,
    captions: document.querySelectorAll('.toolbar-group-caption').length,
  }));
}

fs.mkdirSync(ARTIFACTS, { recursive: true });

try { execSync('fuser -k 4173/tcp 8043/tcp 2>/dev/null || true'); } catch { /* nothing listening */ }
await sleep(500);

// A6-01 (launch contract): a launched session resolves its gateway
// origin from config.json ONLY — a stored base URL is never used for
// a launch, and the shipped dist's config.json carries no base URL.
// So the patient legs are served from a COPY of dist whose config.json
// declares the mock gateway (same pattern as modes-check.mjs). The
// web/desktop legs import local files and are unaffected by the
// config.json value. The served copy is scratch under TMP, never the
// shipped dist.
const SERVED_DIST = path.join(TMP, 'served-dist');
fs.cpSync(DIST, SERVED_DIST, { recursive: true });
fs.writeFileSync(
  path.join(SERVED_DIST, 'config.json'),
  JSON.stringify({ dicomwebBaseUrl: 'http://127.0.0.1:8043', launchOriginAllowList: [], viewerMode: 'web' }),
);
console.log('served dist copy with test config.json (gateway origin 127.0.0.1:8043)');

const distServer = startServer('python3', ['-m', 'http.server', '4173', '--directory', SERVED_DIST], ROOT);
const mockServer = startServer('node', [path.join(VIEWER, 'tests/mock-dicomweb-server.mjs'), '8043'], ROOT);
let browser;
const shots = [];
const pageErrors = [];
try {
  if (!(await waitForHttp('http://localhost:4173/'))) throw new Error('dist server did not come up');
  if (!(await waitForHttp('http://localhost:8043/studies'))) throw new Error('mock DICOMweb server did not come up');
  console.log('servers up: dist :4173, mock DICOMweb :8043');
  browser = await chromium.launch({
    executablePath: findChromium(),
    args: ['--no-sandbox', '--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader'],
  });

  // ---- Web 1400x900 ------------------------------------------------------
  {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => pageErrors.push(`web-1400: ${e}`));
    await page.goto('http://localhost:4173/', { waitUntil: 'domcontentloaded' });
    await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
    await importFiles(page, PHANTOM, 'Slice 1 / 5');
    const readout = await draw50mm(page);
    info('P21 web 1400x900 measurement', readout);
    const hint = await hintProbe(page);
    info('P21 web 1400x900 hint', JSON.stringify(hint));
    check('P21 V4-01/A4-10 hint not truncated at 1400x900 (web)', hint?.truncated === false, JSON.stringify(hint));
    await page.screenshot({ path: path.join(ARTIFACTS, 'p21-web-1400x900.png') });
    shots.push('p21-web-1400x900.png');
    await page.getByRole('button', { name: 'Toggle tool labels' }).click();
    const labels = await labelsOnProbe(page);
    info('P21 web 1400x900 labels ON', JSON.stringify(labels));
    check('P21 A4-09 labels ON at 1400x900 (>= 9 labels, >= 5 captions)', labels.toolLabels >= 9 && labels.captions >= 5, JSON.stringify(labels));
    await page.screenshot({ path: path.join(ARTIFACTS, 'p21-web-labels-on-1400x900.png') });
    shots.push('p21-web-labels-on-1400x900.png');
    await page.getByRole('button', { name: 'Toggle tool labels' }).click();
    await ctx.close();
  }

  // ---- Web 1280x720 ------------------------------------------------------
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => pageErrors.push(`web-1280: ${e}`));
    await page.goto('http://localhost:4173/', { waitUntil: 'domcontentloaded' });
    await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
    await importFiles(page, PHANTOM, 'Slice 1 / 5');
    const hint = await hintProbe(page);
    info('P21 web 1280x720 hint', JSON.stringify(hint));
    check('P21 V4-01/A4-10 hint not truncated at 1280x720 (web)', hint?.truncated === false, JSON.stringify(hint));
    await page.screenshot({ path: path.join(ARTIFACTS, 'p21-web-1280x720.png') });
    shots.push('p21-web-1280x720.png');
    await page.getByRole('button', { name: 'Toggle tool labels' }).click();
    const labels = await labelsOnProbe(page);
    info('P21 web 1280x720 labels ON', JSON.stringify(labels));
    check('P21 A4-09 labels ON at 1280x720 (>= 9 labels, >= 5 captions)', labels.toolLabels >= 9 && labels.captions >= 5, JSON.stringify(labels));
    await page.screenshot({ path: path.join(ARTIFACTS, 'p21-web-labels-on-1280x720.png') });
    shots.push('p21-web-labels-on-1280x720.png');
    await ctx.close();
  }

  // ---- Desktop 1400x900 + 1280x720 ---------------------------------------
  for (const [w, h] of [[1400, 900], [1280, 720]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => pageErrors.push(`desktop-${w}: ${e}`));
    await page.goto('http://localhost:4173/?mode=desktop', { waitUntil: 'domcontentloaded' });
    await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
    await importFiles(page, PHANTOM, 'Slice 1 / 5');
    const hint = await hintProbe(page);
    info(`P21 desktop ${w}x${h} hint`, JSON.stringify(hint));
    check(`P21 V4-01 desktop hint not truncated at ${w}x${h}`, hint?.truncated === false, JSON.stringify(hint));
    await page.screenshot({ path: path.join(ARTIFACTS, `p21-desktop-${w}x${h}.png`) });
    shots.push(`p21-desktop-${w}x${h}.png`);
    await ctx.close();
  }

  // ---- Patient 1400x900 + 1280x720 (mock launch) -------------------------
  for (const [w, h] of [[1400, 900], [1280, 720]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => pageErrors.push(`patient-${w}: ${e}`));
    await page.goto(
      `http://localhost:4173/?mode=patient&StudyInstanceUIDs=${PHANTOM_UID}#viaraToken=modes-check-token`,
      { waitUntil: 'domcontentloaded' },
    );
    await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
    await sleep(1200);
    const preset = await page.evaluate(() => {
      const sel = document.querySelector('.patient-toolbar select[aria-label="Window preset"]');
      if (!sel) return null;
      const opt = sel.querySelector('option');
      const text = opt ? opt.textContent : '';
      const canvas = document.createElement('canvas').getContext('2d');
      let textW = null;
      if (canvas) {
        canvas.font = getComputedStyle(sel).font;
        textW = Math.ceil(canvas.measureText(text).width);
      }
      return { placeholder: text, textW, clientW: sel.clientWidth, fits: textW !== null && textW < sel.clientWidth };
    });
    info(`P21 patient ${w}x${h} preset select`, JSON.stringify(preset));
    check(`P21 V4-02 patient preset placeholder fits at ${w}x${h}`, preset?.placeholder === 'Preset / إعداد' && preset?.fits === true, JSON.stringify(preset));
    await page.screenshot({ path: path.join(ARTIFACTS, `p21-patient-${w}x${h}.png`) });
    shots.push(`p21-patient-${w}x${h}.png`);
    await ctx.close();
  }

  // ---- MPR 1400x900 (volume phantom) + Preferences -----------------------
  {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => pageErrors.push(`mpr: ${e}`));
    await page.goto('http://localhost:4173/', { waitUntil: 'domcontentloaded' });
    await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
    await page.getByRole('button', { name: /Close all/i }).first().click().catch(() => {});
    await sleep(500);
    await importFiles(page, VOLUME, 'Slice 1 / 24');
    await page.getByRole('button', { name: 'MPR', exact: true }).click();
    await page.locator('[data-mpr-phase], .mpr-refusal').first().waitFor({ timeout: 60000 });
    await sleep(1500);
    const controls = await page.evaluate(() => {
      const panes = [...document.querySelectorAll('.mpr-controls')];
      return panes.map((c) => ({
        rows: c.querySelectorAll('.mpr-controls-row').length,
        h: +c.getBoundingClientRect().height.toFixed(1),
      }));
    });
    info('P21 MPR control rows per pane at 1400x900', JSON.stringify(controls));
    check('P21 A4-11 every MPR pane has exactly 3 control rows', controls.length === 3 && controls.every((c) => c.rows === 3), JSON.stringify(controls));
    const heights = controls.map((c) => c.h);
    check('P21 A4-11 all MPR panes share one controls height (<= 120 px)', heights.length === 3 && Math.max(...heights) - Math.min(...heights) <= 1 && Math.max(...heights) <= 120, `heights=${heights.join(', ')}`);
    await page.screenshot({ path: path.join(ARTIFACTS, 'p21-web-mpr-1400x900.png') });
    shots.push('p21-web-mpr-1400x900.png');
    await page.getByRole('button', { name: 'Back to stack view' }).click().catch(() => {});
    await sleep(500);
    // Preferences panel (A4-15 PARTIAL review): the panel mounts OPEN
    // by default (prefsOpen=true) in the right sidebar, below the
    // metadata panel — so it is below the fold and invisible in a
    // plain screenshot. The P key TOGGLES it: verify open -> closed ->
    // open via aria-expanded on the toggle, then scroll it into view
    // so the screenshot actually shows it (same as wave4-check W4-14).
    // NOTE: an earlier draft of this leg pressed P once and asserted
    // height > 0 — that "passed" while the panel was in fact CLOSED
    // (42 px header) and below the fold. The toggle + scrollIntoView
    // below is the corrected check.
    const prefsToggle = page.locator('[data-testid="toggle-preferences"]');
    const prefsBefore = await prefsToggle.getAttribute('aria-expanded');
    await page.keyboard.press('p');
    await sleep(300);
    const prefsClosed = await prefsToggle.getAttribute('aria-expanded');
    await page.keyboard.press('p');
    await sleep(300);
    const prefsReopened = await prefsToggle.getAttribute('aria-expanded');
    const prefs = await page.evaluate(() => {
      const panel = document.querySelector('[data-testid="preferences-panel"]');
      if (!panel) return null;
      return { visible: panel.getBoundingClientRect().height > 100, text: panel.innerText.slice(0, 200) };
    });
    info('P21 preferences panel', JSON.stringify({ before: prefsBefore, closed: prefsClosed, reopened: prefsReopened, body: prefs }));
    check('P21 A4-15 preferences panel toggles with P key (open -> closed -> open)', prefsBefore === 'true' && prefsClosed === 'false' && prefsReopened === 'true', `before=${prefsBefore} closed=${prefsClosed} reopened=${prefsReopened}`);
    check('P21 A4-15 preferences panel body renders when open', prefs?.visible === true, prefs?.text?.replace(/\n/g, ' | ') ?? 'no panel');
    await page.locator('[data-testid="preferences-panel"]').scrollIntoViewIfNeeded().catch(() => {});
    await sleep(400);
    await page.screenshot({ path: path.join(ARTIFACTS, 'p21-web-preferences-1400x900.png') });
    shots.push('p21-web-preferences-1400x900.png');
    await ctx.close();
  }

  check('P21 zero page errors across all screenshot sessions', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
  console.log(`\nSHOTS: ${shots.join(', ')}`);
} finally {
  try { await browser?.close(); } catch { /* already closed */ }
  try { distServer.kill(); } catch { /* already dead */ }
  try { mockServer.kill(); } catch { /* already dead */ }
}

const failed = results.filter((r) => !r.ok);
console.log(`\nPHASE21-SCREENSHOTS: ${results.length - failed.length}/${results.length} PASS`);
if (failed.length > 0) process.exit(1);
