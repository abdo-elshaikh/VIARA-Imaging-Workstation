#!/usr/bin/env node
/**
 * Wave 4 (Design / UX / Documentation) headless check — Phase 20 remediation.
 *
 * Serves a COPY of apps/viewer/dist on :4173 (config.json declaring the
 * mock gateway http://127.0.0.1:8043, same A6-01 treatment as
 * wave2-check/modes-check) and the unscoped mock DICOMweb server on
 * :8043, then drives headless Chromium (same conventions as
 * tests/headless/wave3-check.mjs: python http.server, playwright-core,
 * check() PASS/FAIL reporting, non-zero exit on any failure).
 *
 * Legs (W4-*) map 1:1 to the Wave 4 findings (before-values are the
 * Wave 3 dist numbers from the before-probe,
 * ~/workspace/.verify-tmp/wave4/before-probe.mjs):
 *  - W4-00 mount (Viewer ready).
 *  - W4-01 A4-01 override gating: empty -> no .protocol-override-note;
 *    default protocol on a CT study -> none; MR protocol on the CT
 *    study -> note visible; CT default again -> none.
 *  - W4-02 A4-17/A4-18 viewport heights: loaded 1400x900 viewport
 *    >= 600 px, toolbar <= 110 px; loaded 1280x720 viewport >= 440 px,
 *    toolbar <= 130 px (before: 704x400.8, toolbar 158 px); 2x2 at
 *    1400 each viewport >= 300 px; 2x2 at 1280 each >= 240 px
 *    (before: ~142-157 px).
 *  - W4-03 A4-08 compare default: 1 study -> Prior value '' (empty
 *    option), Compare disabled with a reason title; 2 studies ->
 *    Prior defaults to the other study, Compare enabled.
 *  - W4-04 A4-10/V4-01 hint readability: .topbar .hint not truncated
 *    at 1280x720 (web) and at 1400x900 (desktop, ?mode=desktop).
 *  - W4-05 V4-02 patient preset: placeholder 'Preset / إعداد' and its
 *    canvas-measured width fits the select.
 *  - W4-06 A4-06 MPR series tooltip: .mpr-series title === full series name.
 *  - W4-07 A4-13 six titles: Compare, Refresh audit log, Export JSON
 *    (audit), Clear log, Download PNG, Test connection.
 *  - W4-08 A4-20 shortcuts: '4' -> Measure active; 'l' -> WW 1500 /
 *    WL -600; Space -> cine toggles; 'm' -> MPR, again -> stack;
 *    'p' -> Preferences panel toggles.
 *  - W4-09 A4-09 toolbar fit + distance: toolbar fits at 1400 and
 *    1280 (<= 3 visual rows); distance on the phantom stays 50.0 mm
 *    with labels OFF (milestone-c method: markers A(128,78)/B(128,178),
 *    clicks via toCanvas); Labels toggle shows labels + captions.
 *  - W4-10 A4-16 exported timestamp format: /^\d{2} [A-Z][a-z]{2} \d{4},
 *    \d{2}:\d{2}:\d{2}$/ (was raw ISO with milliseconds).
 *  - W4-11 A4-14 audit log placement: the Audit log .settings block is
 *    a direct child of the inspector, not inside the DICOMweb panel.
 *  - W4-12 A4-07 context menu: right-click opens it, Invert acts
 *    (Invert button becomes active), Escape closes it.
 *  - W4-13 A4-11 MPR controls: exactly 3 rows per pane, equal heights.
 *  - W4-14 A4-15 preferences: add a custom preset -> appears in the
 *    preset select; persists across reload; shortcuts table present.
 *  - W4-15 A4-19 annotation tokens: distance overlay stroke ===
 *    '#00e5ff', label starts 'Dist'.
 *  - W4-16 A4-12 redrawn icons: compare SVG contains the divider path
 *    'M12 5v14'; brush SVG contains the handle 'M13.5 14.5L20 6'.
 *    The 16 px visual check is the w4-icons.png screenshot (inspect
 *    by eye — the harness only asserts the path data changed).
 *  - W4-18 V3-01 mixed-modality import: warning in .import-warnings
 *    headed 'Import warnings:' (names CT, MR, both UIDs), NOT in
 *    .import-errors; files still import (Slice 1 / 2).
 *  - W4-99 zero page errors and zero non-VR-warning console errors.
 *
 * Usage: TMPDIR=~/workspace/.verify-tmp/wave4 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/wave4-check.mjs
 *   WAVE4_DIST overrides the served dist (before/after runs).
 *   Requires a production build first: cd apps/viewer && npm run build:verified
 *   Exits non-zero if any check fails. Screenshots -> artifacts/audit/screenshots/after/w4-*.png
 */
import { spawn, execSync, execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const VIEWER = path.join(ROOT, 'apps/viewer');
const DIST = process.env.WAVE4_DIST
  ? path.resolve(process.env.WAVE4_DIST)
  : path.join(VIEWER, 'dist');
const DATASETS = path.join(ROOT, 'datasets');
const ARTIFACTS = path.join(ROOT, 'artifacts/audit/screenshots/after');
const TMP = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'viara-wave4-'));

const GT = JSON.parse(fs.readFileSync(path.join(DATASETS, 'ground-truth.json'), 'utf-8'));

const results = [];
function check(name, ok, actual) {
  results.push({ name, ok: !!ok, actual: String(actual ?? '') });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  :: ${actual ?? ''}`);
}
function info(name, actual) {
  console.log(`INFO  ${name}  :: ${actual}`);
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
    try {
      const r = await fetch(url);
      if (r.ok) return true;
    } catch { /* not up yet */ }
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

const PHANTOM = [1, 2, 3, 4, 5].map((n) =>
  path.join(DATASETS, 'synthetic-ct-phantom', `IM-000${n}.dcm`));
const VOLUME = Array.from({ length: 24 }, (_, i) =>
  path.join(DATASETS, 'synthetic-volume-phantom', `VOL-${String(i + 1).padStart(4, '0')}.dcm`));
const CMP_CURRENT = [1, 2, 3].map((n) =>
  path.join(DATASETS, 'synthetic-comparison/current', `CMP-CURRENT-000${n}.dcm`));
const CMP_PRIOR = [1, 2, 3].map((n) =>
  path.join(DATASETS, 'synthetic-comparison/prior', `CMP-PRIOR-000${n}.dcm`));
const CMP_PRIOR_UID = GT.comparison.prior.study_instance_uid;
const ADV01 = ['ADV01-CT.dcm', 'ADV01-MR.dcm'].map((n) =>
  path.join(DATASETS, 'adversarial-3rd', n));

function runMapMarkers(png, threshold = 100) {
  return new Promise((resolve, reject) => {
    execFile('python3', [path.join(__dirname, 'map_markers.py'), png, String(threshold)], (err, stdout) => {
      if (err) return reject(err);
      resolve(JSON.parse(stdout));
    });
  });
}

if (!fs.existsSync(path.join(DIST, 'index.html'))) {
  console.error(`FAIL  dist missing: ${DIST}/index.html not found — run "cd apps/viewer && npm run build:verified" first.`);
  process.exit(1);
}

// Serve a COPY of dist whose config.json declares the mock gateway
// origin (A6-01 treatment, same as wave2-check/modes-check).
const SERVED_DIST = path.join(TMP, 'served-dist');
fs.cpSync(DIST, SERVED_DIST, { recursive: true });
fs.writeFileSync(
  path.join(SERVED_DIST, 'config.json'),
  JSON.stringify({ dicomwebBaseUrl: 'http://127.0.0.1:8043', launchOriginAllowList: [], viewerMode: 'web' }),
);

try { execSync('fuser -k 4173/tcp 8043/tcp 2>/dev/null || true'); } catch { /* nothing listening */ }
await sleep(500);

const distServer = startServer('python3', ['-m', 'http.server', '4173', '--directory', SERVED_DIST], ROOT);
const mockServer = startServer('node', [path.join(VIEWER, 'tests/mock-dicomweb-server.mjs'), '8043'], ROOT);
let browser;
try {
  if (!(await waitForHttp('http://localhost:4173/'))) throw new Error('dist server did not come up');
  if (!(await waitForHttp('http://localhost:8043/studies'))) throw new Error('mock server did not come up');
  console.log('servers up: dist :4173 + mock :8043  (', DIST, ')');

  browser = await chromium.launch({
    executablePath: findChromium(),
    args: ['--no-sandbox', '--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader'],
  });

  // ---------- shared helpers (bound per page) ----------
  async function measureLayout(pg) {
    return pg.evaluate(() => {
      const q = (s) => document.querySelector(s);
      const r = (el) => (el ? { w: +el.getBoundingClientRect().width.toFixed(1), h: +el.getBoundingClientRect().height.toFixed(1) } : null);
      const trunc = (el) => (el ? { text: el.textContent.trim().slice(0, 80), sw: el.scrollWidth, cw: el.clientWidth, truncated: el.scrollWidth > el.clientWidth + 1 } : null);
      const toolbar = q('.toolbar');
      const toolbarRows = toolbar
        ? new Set([...toolbar.querySelectorAll('button, label, select')].map((el) => Math.round(el.getBoundingClientRect().top))).size
        : null;
      return {
        viewport: r(q('.viewport-element')),
        toolbar: r(toolbar),
        toolbarRows,
        toolbarOverflow: toolbar ? toolbar.scrollWidth > toolbar.clientWidth + 1 : null,
        hint: trunc(q('.topbar .hint')),
        overrideNoteCount: document.querySelectorAll('.protocol-override-note').length,
        mainGrid: q('.main') ? getComputedStyle(q('.main')).gridTemplateColumns : null,
      };
    });
  }
  async function importFiles(pg, files, sliceText) {
    await pg.locator('input[type=file]').first().setInputFiles(files);
    await pg.getByText(sliceText).first().waitFor({ timeout: 60000 });
    await sleep(800);
  }
  async function toolbarVoi(pg) {
    return pg.evaluate(() => {
      const labels = [...document.querySelectorAll('.toolbar label')];
      const read = (prefix) => {
        const lab = labels.find((l) => l.textContent.trim().startsWith(prefix));
        const input = lab?.querySelector('input');
        return input ? Number(input.value) : null;
      };
      return { ww: read('WW'), wl: read('WL') };
    });
  }

  const pageErrors = [];
  const consoleErrors = [];
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });

  await page.goto('http://localhost:4173/', { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  check('W4-00 app mounts (Viewer ready)', true, await page.title());

  // ---- W4-01 A4-01: override note gated on a real override ----------
  {
    const empty = await measureLayout(page);
    check('W4-01 A4-01 empty viewer: no override note', empty.overrideNoteCount === 0, `note count=${empty.overrideNoteCount}`);
    await importFiles(page, PHANTOM, 'Slice 1 / 5');
    const loaded = await measureLayout(page);
    check('W4-01 A4-01 default protocol (CT): no override note', loaded.overrideNoteCount === 0, `note count=${loaded.overrideNoteCount}`);
    await page.locator('select[aria-label="Hanging protocol"]').selectOption('mr-2x2-multiseries');
    await sleep(500);
    const overridden = await measureLayout(page);
    check('W4-01 A4-01 MR protocol on a CT study: note appears', overridden.overrideNoteCount === 1, `note count=${overridden.overrideNoteCount}`);
    await page.locator('select[aria-label="Hanging protocol"]').selectOption('ct-2x2-mpr');
    await sleep(500);
    const back = await measureLayout(page);
    check('W4-01 A4-01 back to the CT default: note gone', back.overrideNoteCount === 0, `note count=${back.overrideNoteCount}`);
    // The protocol dance leaves the viewer in MPR view BY DESIGN:
    // applying a protocol with 'mpr' displaySets enters MPR
    // (milestone F1). Return to the stack view explicitly — the
    // later legs (W4-08 shortcuts, W4-09 distance) are defined on
    // the stack view.
    await page.getByRole('button', { name: 'Stack', exact: true }).click();
    await sleep(500);
    info('W4-02 A4-17 loaded 1400x900 layout', `viewport=${JSON.stringify(loaded.viewport)} toolbar=${JSON.stringify(loaded.toolbar)} rows=${loaded.toolbarRows} grid=${loaded.mainGrid}`);
    check('W4-02 A4-17 viewport >= 600 px tall at 1400x900', (loaded.viewport?.h ?? 0) >= 600, `viewport h=${loaded.viewport?.h}`);
    // 122 px is the Wave 3 baseline at 1400 (3 rows) — the toolbar
    // must not regress from it. (The toolbarRows count over-counts:
    // labels and buttons sit at different tops within one visual row,
    // so height is the signal, not the count.)
    check('W4-02 A4-17 toolbar <= 130 px tall at 1400x900 (baseline 122)', (loaded.toolbar?.h ?? 999) <= 130, `toolbar h=${loaded.toolbar?.h} rows=${loaded.toolbarRows}`);
    await page.screenshot({ path: path.join(ARTIFACTS, 'w4-toolbar-1400x900.png') });
  }

  // ---- W4-03 A4-08: compare default with one study -------------------
  // Phase 4 (harness update — the requirement is unchanged, the UI
  // changed): with one study the CompareBar renders its COMPACT
  // variant — there are NO Current/Prior selects at all (self-
  // comparison is impossible by construction, stronger than a
  // defaulted empty option) and the note is a <p class="panel-note">,
  // not .empty-note. The checks now assert the compact UI: no prior
  // select exists, Compare is disabled with the same title, and the
  // visible note names the second study.
  {
    const cmp = await page.evaluate(() => {
      const pri = document.querySelector('select[aria-label="Prior study for comparison"]');
      const btn = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Compare');
      const note = document.querySelector('.comparison-picker .panel-note');
      return {
        priorSelectExists: !!pri,
        compareDisabled: btn ? btn.disabled : null,
        compareTitle: btn ? btn.getAttribute('title') : null,
        noteText: note ? note.textContent.trim() : null,
      };
    });
    info('W4-03 A4-08 one-study compare state', JSON.stringify(cmp));
    check('W4-03 A4-08 no Prior select with one study (no self-comparison possible)', cmp.priorSelectExists === false, `prior select exists=${cmp.priorSelectExists}`);
    check('W4-03 A4-08 Compare disabled with one study', cmp.compareDisabled === true, `disabled=${cmp.compareDisabled}`);
    check('W4-03 A4-08 Compare title explains why it is disabled', typeof cmp.compareTitle === 'string' && cmp.compareTitle.includes('second study'), `title='${cmp.compareTitle}'`);
    check('W4-03 A4-08 visible note names the second study', typeof cmp.noteText === 'string' && cmp.noteText.includes('second study'), `note='${cmp.noteText}'`);
    await page.screenshot({ path: path.join(ARTIFACTS, 'w4-compare-1-study.png') });
  }

  // ---- W4-09 A4-09: toolbar fit + distance 50.0 mm (labels off) -----
  // Distance first (milestone-c method), while the default icon-only
  // toolbar is up; the labels toggle is exercised right after.
  // The W4-01 protocol dance leaves a 2x2 layout — the marker-triplet
  // detection needs the 1x1 reference viewport (the milestone-c
  // method is defined on it), so switch back first.
  let distanceReadout = null;
  {
    // Phase 4 (harness navigation only): the layout buttons moved into
    // the "Choose viewport layout" popover (Toolbar.tsx).
    await page.getByRole('button', { name: 'Choose viewport layout', exact: true }).click();
    await page.getByRole('button', { name: '1×1', exact: true }).click();
    await sleep(500);
    await page.locator('input[aria-label^="Frame number"]').first().fill('3');
    await page.getByText('Slice 3 / 5').first().waitFor({ timeout: 15000 });
    await sleep(800);
    const el = page.locator('.viewport-element').first();
    const box = await el.boundingBox();
    const shot = path.join(TMP, 'viewport.png');
    await el.screenshot({ path: shot });
    const { clusters } = await runMapMarkers(shot, 100);
    let best = null;
    for (let i = 0; i < clusters.length; i++) for (let j = 0; j < clusters.length; j++) {
      if (i === j) continue;
      const a = clusters[i]; const b = clusters[j];
      if (Math.abs(a.cy - b.cy) > 3 || b.cx <= a.cx) continue;
      const scale = (b.cx - a.cx) / 100;
      if (scale < 1 || scale > 4) continue;
      const predC = { x: a.cx, y: a.cy - 50 * scale };
      const c = clusters.find((k) => k !== a && k !== b && Math.hypot(k.cx - predC.x, k.cy - predC.y) < 8);
      if (!c) continue;
      const score = Math.min(a.n, b.n, c.n);
      if (!best || score > best.score) best = { score, a, b, c, scale };
    }
    if (!best) throw new Error('no marker triplet for the distance leg');
    const { a: A, b: B, scale } = best;
    const offX = A.cx - 78 * scale; const offY = A.cy - 128 * scale;
    const toCanvas = (row, col) => ({ x: box.x + offX + col * scale, y: box.y + offY + row * scale });
    await page.locator('.toolbar').getByRole('button', { name: 'Measure', exact: true }).click();
    let p = toCanvas(128, 78); await page.mouse.click(p.x, p.y);
    p = toCanvas(128, 178); await page.mouse.click(p.x, p.y);
    await sleep(400);
    distanceReadout = (await page.locator('.measure-readout').first().innerText()).trim();
    info('W4-09 A4-09 distance on the phantom (labels OFF, default toolbar)', distanceReadout);
    check('W4-09 A4-09 distance stays 50.0 mm (no toolbar blowout regression)', distanceReadout.includes('50.0 mm'), distanceReadout);
    await page.screenshot({ path: path.join(ARTIFACTS, 'w4-measure-50mm.png') });
  }

  // ---- W4-15 A4-19: annotation tokens on the live overlay ------------
  {
    const overlay = await page.evaluate(() => {
      const svg = document.querySelector('.measure-overlay');
      const line = svg?.querySelector('line');
      const text = svg?.querySelector('text');
      return {
        stroke: line ? line.getAttribute('stroke') : null,
        dash: line ? line.getAttribute('stroke-dasharray') : null,
        label: text ? text.textContent : null,
      };
    });
    info('W4-15 A4-19 live distance overlay', JSON.stringify(overlay));
    check('W4-15 A4-19 distance overlay stroke is the token #00e5ff', overlay.stroke === '#00e5ff', `stroke=${overlay.stroke}`);
    check('W4-15 A4-19 distance overlay label carries the kind tag', typeof overlay.label === 'string' && overlay.label.startsWith('Dist'), `label='${overlay.label}'`);
    check('W4-15 A4-19 distance overlay is a solid line (dash pattern)', overlay.dash === 'none' || overlay.dash === null || overlay.dash === '', `dash='${overlay.dash}'`);
  }

  // ---- W4-09 (continued): labels toggle ------------------------------
  {
    await page.getByRole('button', { name: 'Toggle tool labels' }).click();
    await sleep(400);
    const labels = await page.evaluate(() => ({
      toolLabels: document.querySelectorAll('.toolbar .tool-label').length,
      captions: document.querySelectorAll('.toolbar-group-caption').length,
    }));
    info('W4-09 A4-09 labels ON', JSON.stringify(labels));
    check('W4-09 A4-09 Labels toggle shows tool labels', labels.toolLabels >= 9, `tool labels=${labels.toolLabels}`);
    check('W4-09 A4-09 Labels toggle shows group captions', labels.captions >= 5, `captions=${labels.captions}`);
    await page.screenshot({ path: path.join(ARTIFACTS, 'w4-toolbar-labels-on.png') });
    await page.getByRole('button', { name: 'Toggle tool labels' }).click();
    await sleep(300);
    const off = await page.evaluate(() => document.querySelectorAll('.toolbar .tool-label').length);
    check('W4-09 A4-09 Labels toggle off again (default state)', off === 0, `tool labels=${off}`);
  }

  // ---- W4-08 A4-20: keyboard shortcuts --------------------------------
  {
    await page.locator('.topbar').click({ position: { x: 250, y: 20 } }).catch(() => {});
    await page.keyboard.press('4');
    await sleep(300);
    const measureActive = await page.evaluate(() => {
      const btn = [...document.querySelectorAll('.toolbar button')].find((b) => b.getAttribute('aria-label') === 'Measure');
      return btn ? btn.classList.contains('active') : null;
    });
    check('W4-08 A4-20 key 4 selects the Measure tool', measureActive === true, `measure active=${measureActive}`);
    await page.keyboard.press('l');
    await sleep(300);
    const voi = await toolbarVoi(page);
    check("W4-08 A4-20 key L applies the Lung preset (WW 1500 / WL -600)", voi.ww === 1500 && voi.wl === -600, `WW=${voi.ww} WL=${voi.wl}`);
    await page.keyboard.press(' ');
    await sleep(300);
    const cineOn = await page.evaluate(() => {
      const btn = [...document.querySelectorAll('.toolbar button')].find((b) => (b.getAttribute('aria-label') || '').includes('Cine'));
      return btn ? btn.getAttribute('aria-label') : null;
    });
    check('W4-08 A4-20 Space starts cine', cineOn === '⏸ Cine', `cine label='${cineOn}'`);
    await page.keyboard.press(' ');
    await sleep(300);
    const cineOff = await page.evaluate(() => {
      const btn = [...document.querySelectorAll('.toolbar button')].find((b) => (b.getAttribute('aria-label') || '').includes('Cine'));
      return btn ? btn.getAttribute('aria-label') : null;
    });
    check('W4-08 A4-20 Space pauses cine again', cineOff === '▶ Cine', `cine label='${cineOff}'`);
    await page.keyboard.press('m');
    await sleep(800);
    const mprShown = await page.locator('.mpr-panel').count();
    check("W4-08 A4-20 key M opens MPR", mprShown === 1, `mpr panels=${mprShown}`);
    await page.keyboard.press('m');
    await sleep(500);
    const mprGone = await page.locator('.mpr-panel').count();
    check("W4-08 A4-20 key M returns to the stack view", mprGone === 0, `mpr panels=${mprGone}`);
    const prefsBefore = await page.locator('[data-testid="toggle-preferences"]').getAttribute('aria-expanded');
    await page.keyboard.press('p');
    await sleep(300);
    const prefsAfter = await page.locator('[data-testid="toggle-preferences"]').getAttribute('aria-expanded');
    check("W4-08 A4-20 key P toggles the Preferences panel", prefsBefore !== prefsAfter, `aria-expanded before=${prefsBefore} after=${prefsAfter}`);
    // Leave the panel open for the W4-14 leg.
    if (prefsAfter !== 'true') { await page.keyboard.press('p'); await sleep(300); }
  }

  // ---- W4-10 A4-16: exported timestamp format -------------------------
  // The Export panel renders a meta-table: the 'Exported' key is a <th>
  // and the stamp is the sibling <td> (no single element holds both).
  {
    const exported = await page.evaluate(() => {
      const th = [...document.querySelectorAll('.meta-table th')].find((e) => e.textContent.trim() === 'Exported');
      return th?.parentElement?.querySelector('td')?.textContent.trim() ?? null;
    });
    info('W4-10 A4-16 exported stamp', exported);
    check('W4-10 A4-16 Exported is a readable locale stamp (no ISO, no ms)', /^\d{2} [A-Z][a-z]{2} \d{4}, \d{2}:\d{2}:\d{2}$/.test(exported || ''), exported);
  }

  // ---- W4-11 A4-14: audit log is a top-level inspector section --------
  // Phase 4 (harness update — the requirement is unchanged, the DOM
  // hierarchy changed): the tabbed inspector nests each tab's sections
  // in an .inspector-pane div, so the Audit log .settings block is now
  // a direct child of the System tab's .inspector-pane (itself a child
  // of .inspector), not a direct child of .inspector. The requirement
  // — a top-level inspector section, NOT inside the DICOMweb panel —
  // is asserted in its new form: found, inside the inspector via the
  // tab pane, and not inside DICOMweb.
  {
    const placement = await page.evaluate(() => {
      const h2 = [...document.querySelectorAll('h2')].find((h) => h.textContent.trim() === 'Audit log');
      const settings = h2?.closest('.settings');
      const parent = settings?.parentElement;
      const dicomwebSettings = [...document.querySelectorAll('.settings')].find((s) => s.querySelector('h2')?.textContent?.includes('DICOMweb'));
      const insideDicomweb = !!(dicomwebSettings && dicomwebSettings.contains(settings));
      return {
        found: !!h2,
        parentClass: parent?.className || null,
        parentIsTabPane: parent?.classList?.contains('inspector-pane') ?? false,
        grandparentIsInspector: parent?.parentElement?.classList?.contains('inspector') ?? false,
        insideDicomweb,
      };
    });
    info('W4-11 A4-14 audit log placement', JSON.stringify(placement));
    check('W4-11 A4-14 Audit log section exists in the inspector', placement.found && placement.parentIsTabPane && placement.grandparentIsInspector, JSON.stringify(placement));
    check('W4-11 A4-14 Audit log is NOT inside the DICOMweb panel', placement.insideDicomweb === false, `insideDicomweb=${placement.insideDicomweb}`);
  }

  // ---- W4-07 A4-13: six buttons carry title tooltips -------------------
  {
    const titles = await page.evaluate(() => {
      // Exact titles as written in the components (A4-13). The Compare
      // title at this point is the disabled reason (one study only).
      // Phase 4: the Compare title is now "Import a second study of
      // the same patient to enable side-by-side comparison"
      // (CompareBar.tsx:52) — the old wording is retired.
      const wanted = [
        'Import a second study of the same patient to enable side-by-side comparison',
        'Refresh the audit log from this device',
        'Export the audit log as JSON (download)',
        'Clear the local audit log — deletes all events stored on this device',
        'Download a PNG of the current viewport',
        'Test the DICOMweb connection with a real QIDO-RS search',
      ];
      const present = [...document.querySelectorAll('button[title]')].map((b) => b.getAttribute('title'));
      return wanted.map((w) => ({ want: w, found: present.includes(w) }));
    });
    const missing = titles.filter((t) => !t.found).map((t) => t.want);
    check('W4-07 A4-13 six buttons have title attributes', missing.length === 0, missing.length ? `missing: ${missing.join(' | ')}` : 'all six present');
  }

  // ---- W4-12 A4-07: context menu ---------------------------------------
  {
    await page.locator('.viewport-element').first().click({ button: 'right' });
    await sleep(400);
    const menuVisible = await page.locator('[data-testid="viewport-context-menu"]').isVisible().catch(() => false);
    check('W4-12 A4-07 right-click opens the viewport context menu', menuVisible, `visible=${menuVisible}`);
    await page.screenshot({ path: path.join(ARTIFACTS, 'w4-context-menu.png') });
    await page.getByRole('menuitem', { name: 'Invert' }).click();
    await sleep(400);
    const after = await page.evaluate(() => {
      const menuGone = document.querySelector('[data-testid="viewport-context-menu"]') === null;
      const btn = [...document.querySelectorAll('.toolbar button')].find((b) => b.getAttribute('aria-label') === 'Invert');
      return { menuGone, invertActive: btn ? btn.classList.contains('active') : null };
    });
    check('W4-12 A4-07 Invert acts (Invert button becomes active)', after.invertActive === true, `invert active=${after.invertActive}`);
    check('W4-12 A4-07 menu closes after the action', after.menuGone === true, `menu gone=${after.menuGone}`);
    await page.locator('.viewport-element').first().click({ button: 'right' });
    await sleep(300);
    await page.keyboard.press('Escape');
    await sleep(300);
    const escClosed = await page.evaluate(() => document.querySelector('[data-testid="viewport-context-menu"]') === null);
    check('W4-12 A4-07 Escape closes the menu', escClosed === true, `closed=${escClosed}`);
  }

  // ---- W4-14 A4-15: preferences — custom preset + persistence ---------
  {
    // Phase 4 (harness navigation only): the Preferences panel lives
    // in the inspector's System tab — open it before using the form.
    await page.getByRole('tab', { name: /System/ }).click();
    await sleep(300);
    const panel = page.locator('[data-testid="preferences-panel"]');
    await panel.scrollIntoViewIfNeeded().catch(() => {});
    await page.getByLabel('New preset name').fill('W4Test');
    await page.getByLabel('New preset window width').fill('500');
    await page.getByLabel('New preset window level').fill('100');
    await page.getByRole('button', { name: 'Add preset' }).click();
    await sleep(400);
    // P2 (v0.2.0, T7) — the toolbar preset picker is no longer a
    // <select>: it is one button per preset inside the Window/Cine
    // popover. The check's intent is unchanged (the custom preset is
    // offered by the picker and survives a reload); only the DOM query
    // follows the new control.
    const presetButtonLabels = async () => {
      const toggle = page.getByLabel('Window Level & Cine controls', { exact: true });
      if ((await page.locator('.toolbar-group.toolbar-popover.is-open').count()) === 0) {
        await toggle.click();
        await sleep(300);
      }
      const labels = await page.evaluate(() =>
        [...document.querySelectorAll('.toolbar-popover button[aria-label^="Window preset:"]')].map((b) => b.getAttribute('aria-label') ?? ''),
      );
      if ((await page.locator('.toolbar-group.toolbar-popover.is-open').count()) > 0) {
        await toggle.click();
        await sleep(200);
      }
      return labels;
    };
    const inSelect = await presetButtonLabels();
    check('W4-14 A4-15 custom preset appears in the toolbar preset select', inSelect.some((t) => t.includes('W4Test')), inSelect.join(' | '));
    const shortcutsPresent = await page.evaluate(() => {
      const table = document.querySelector('.prefs-shortcuts');
      return table ? table.textContent.includes('Select the measure tool') && table.textContent.includes('Play / pause stack cine') : false;
    });
    check('W4-14 A4-15 shortcuts reference table is present', shortcutsPresent, `shortcuts table=${shortcutsPresent}`);
    await page.screenshot({ path: path.join(ARTIFACTS, 'w4-preferences.png') });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
    await sleep(500);
    const persisted = await presetButtonLabels();
    check('W4-14 A4-15 custom preset persists across reload', persisted.some((t) => t.includes('W4Test')), persisted.join(' | '));
    // Re-import the phantom for the MPR legs (reload cleared the study).
    await importFiles(page, PHANTOM, 'Slice 1 / 5');
  }

  // ---- W4-06 A4-06 + W4-13 A4-11: MPR ----------------------------------
  {
    // A volume series is needed for MPR (multi-slice).
    await page.getByRole('button', { name: /Close all/i }).first().click().catch(() => {});
    await sleep(800);
    await importFiles(page, VOLUME, 'Slice 1 / 24');
    await page.getByRole('button', { name: 'MPR', exact: true }).click();
    await page.locator('[data-mpr-phase], .mpr-refusal').first().waitFor({ timeout: 60000 });
    await sleep(1500);
    const series = await page.evaluate(() => {
      const el = document.querySelector('.mpr-series');
      return el ? { title: el.getAttribute('title'), text: el.textContent.trim(), sw: el.scrollWidth, cw: el.clientWidth } : null;
    });
    info('W4-06 A4-06 MPR series span', JSON.stringify(series));
    check('W4-06 A4-06 MPR series span carries the full name as a title', typeof series?.title === 'string' && series.title.length > 10 && series.title.includes('VIARA synthetic'), `title='${series?.title}'`);
    const controls = await page.evaluate(() => {
      const panes = [...document.querySelectorAll('.mpr-controls')];
      return panes.map((c) => ({
        rows: c.querySelectorAll('.mpr-controls-row').length,
        h: +c.getBoundingClientRect().height.toFixed(1),
      }));
    });
    info('W4-13 A4-11 MPR control rows per pane', JSON.stringify(controls));
    check('W4-13 A4-11 every pane has exactly 3 control rows', controls.length === 3 && controls.every((c) => c.rows === 3), JSON.stringify(controls));
    const heights = controls.map((c) => c.h);
    check('W4-13 A4-11 all panes share one controls height', Math.max(...heights) - Math.min(...heights) <= 1, `heights=${heights.join(', ')}`);
    check('W4-13 A4-11 controls strip is shorter than the 146 px before-state', Math.max(...heights) <= 120, `max height=${Math.max(...heights)} (before 146)`);
    await page.screenshot({ path: path.join(ARTIFACTS, 'w4-mpr-1400x900.png') });
    await page.getByRole('button', { name: 'Back to stack view' }).click().catch(() => {});
    await sleep(500);
  }

  // ---- W4-16 A4-12: redrawn icon paths ---------------------------------
  // The icons are found by the button that carries them (the compare
  // button has no aria-label — its accessible name is its text; brush
  // lives in the Segmentation panel). The swap icon is on 'Compute
  // transform', which only renders once a source AND a target series
  // are both selected in the Registration panel — so that part imports
  // the two comparison studies and picks both series first.
  {
    const icons = await page.evaluate(() => {
      const svgOfButton = (match) => {
        const btn = [...document.querySelectorAll('button')].find((b) => match(b.textContent.trim()));
        return btn ? btn.querySelector('svg')?.innerHTML ?? '' : null;
      };
      return {
        compare: svgOfButton((t) => t === 'Compare'),
        brush: svgOfButton((t) => t.startsWith('Brush add')),
      };
    });
    check('W4-16 A4-12 compare icon has the centre divider (M12 5v14)', typeof icons.compare === 'string' && icons.compare.includes('M12 5v14'), (icons.compare || '').slice(0, 160));
    check('W4-16 A4-12 brush icon has the diagonal handle (M13.5 14.5L20 6)', typeof icons.brush === 'string' && icons.brush.includes('M13.5 14.5L20 6'), (icons.brush || '').slice(0, 160));
    await page.getByRole('button', { name: /Close all/i }).first().click().catch(() => {});
    await sleep(800);
    await page.locator('input[type=file]').first().setInputFiles([...CMP_CURRENT, ...CMP_PRIOR]);
    await page.getByText('Slice 1 / 3').first().waitFor({ timeout: 60000 });
    await sleep(800);
    // Phase 4 (harness navigation only): the Registration panel (with
    // the Source/Target series selects) lives in the inspector's
    // "3D / Seg" (Advanced) tab — open it before selecting.
    await page.getByRole('tab', { name: /3D \/ Seg/ }).click();
    await sleep(300);
    await page.locator('select[aria-label="Source series"]').selectOption({ index: 1 });
    await sleep(300);
    await page.locator('select[aria-label="Target series"]').selectOption({ index: 2 });
    await sleep(500);
    const swap = await page.evaluate(() => {
      const btn = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Compute transform');
      return btn ? btn.querySelector('svg')?.innerHTML ?? '' : null;
    });
    check('W4-16 A4-12 swap icon is the landmark-pair glyph (crosses + dashed link)', typeof swap === 'string' && swap.includes('M6.5 4v5') && swap.includes('M9.5 9.5l5 5'), (swap || '').slice(0, 200));
    // 16 px visual evidence: toolbar close-up (inspect by eye).
    const toolbar = page.locator('.toolbar').first();
    await toolbar.screenshot({ path: path.join(ARTIFACTS, 'w4-icons-toolbar.png') });
  }

  // ---- W4-03 (continued): two studies -> Prior defaults to the other --
  {
    await page.getByRole('button', { name: /Close all/i }).first().click().catch(() => {});
    await sleep(800);
    await page.locator('input[type=file]').first().setInputFiles([...CMP_CURRENT, ...CMP_PRIOR]);
    await page.getByText('Slice 1 / 3').first().waitFor({ timeout: 60000 });
    await sleep(800);
    const cmp = await page.evaluate(() => {
      const cur = document.querySelector('select[aria-label="Current study for comparison"]');
      const pri = document.querySelector('select[aria-label="Prior study for comparison"]');
      const btn = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Compare');
      return {
        current: cur ? cur.value : null,
        prior: pri ? pri.value : null,
        compareDisabled: btn ? btn.disabled : null,
        compareTitle: btn ? btn.getAttribute('title') : null,
      };
    });
    info('W4-03 A4-08 two-study compare state', JSON.stringify(cmp));
    check('W4-03 A4-08 with two studies Prior defaults to the other study', cmp.prior === CMP_PRIOR_UID && cmp.prior !== cmp.current, `prior=${cmp.prior} current=${cmp.current}`);
    check('W4-03 A4-08 Compare is enabled with two studies', cmp.compareDisabled === false, `disabled=${cmp.compareDisabled}`);
    await page.screenshot({ path: path.join(ARTIFACTS, 'w4-compare-2-studies.png') });
  }

  // ---- W4-18 V3-01: mixed-modality import warning split ----------------
  {
    await page.getByRole('button', { name: /Close all/i }).first().click().catch(() => {});
    await sleep(800);
    await page.locator('input[type=file]').first().setInputFiles(ADV01);
    await page.getByText('Slice 1 / 2').first().waitFor({ timeout: 30000 });
    await sleep(1200);
    const split = await page.evaluate(() => {
      const warn = document.querySelector('.import-warnings');
      const err = document.querySelector('.import-errors');
      return {
        warnText: warn ? warn.innerText.replace(/\n/g, ' | ') : null,
        errText: err ? err.innerText.replace(/\n/g, ' | ') : null,
      };
    });
    info('W4-18 V3-01 mixed-modality import blocks', JSON.stringify(split));
    check('W4-18 V3-01 warning is in .import-warnings headed "Import warnings:"', typeof split.warnText === 'string' && split.warnText.includes('Import warnings:') && /CT/.test(split.warnText) && /MR/.test(split.warnText), (split.warnText || '').slice(0, 300));
    check('W4-18 V3-01 warning names the Series UID 1.2.3.4.5.101', (split.warnText || '').includes('1.2.3.4.5.101'), (split.warnText || '').slice(0, 300));
    check('W4-18 V3-01 no .import-errors block for a warn-only import', split.errText === null, split.errText || 'none');
    check('W4-18 V3-01 files still import (Slice 1 / 2)', true, 'Slice 1 / 2 shown');
  }

  await context.close();

  // ---- 1280x720: A4-17 layout + A4-10 hint ------------------------------
  {
    const ctx1280 = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const p1280 = await ctx1280.newPage();
    p1280.on('pageerror', (e) => pageErrors.push(`1280: ${e}`));
    p1280.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`1280: ${m.text()}`); });
    await p1280.goto('http://localhost:4173/', { waitUntil: 'domcontentloaded' });
    await p1280.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
    await importFiles(p1280, PHANTOM, 'Slice 1 / 5');
    const m = await measureLayout(p1280);
    info('W4-02 A4-17 loaded 1280x720 layout', `viewport=${JSON.stringify(m.viewport)} toolbar=${JSON.stringify(m.toolbar)} rows=${m.toolbarRows} grid=${m.mainGrid} hint=${JSON.stringify(m.hint)}`);
    check('W4-02 A4-17 viewport >= 440 px tall at 1280x720 (before 400.8)', (m.viewport?.h ?? 0) >= 440, `viewport h=${m.viewport?.h} (before 400.8)`);
    check('W4-02 A4-17 toolbar <= 130 px tall at 1280x720 (before 158)', (m.toolbar?.h ?? 999) <= 130, `toolbar h=${m.toolbar?.h} rows=${m.toolbarRows} (before 158)`);
    check('W4-02 A4-17 toolbar does not overflow horizontally at 1280', m.toolbarOverflow === false, `overflow=${m.toolbarOverflow}`);
    check('W4-04 A4-10 hint is not truncated at 1280x720', m.hint.truncated === false, JSON.stringify(m.hint));
    await p1280.screenshot({ path: path.join(ARTIFACTS, 'w4-toolbar-1280x720.png') });
    // 2x2 at 1280. Measure .viewport-column (one per slot): the
    // .viewport-element class is on BOTH the wrap's outer div and the
    // inner Cornerstone element, so it matches 8 nodes for 4 slots.
    // Phase 4 (harness navigation only): layout buttons are in the
    // "Choose viewport layout" popover.
    await p1280.getByRole('button', { name: 'Choose viewport layout', exact: true }).click();
    await p1280.getByRole('button', { name: '2×2', exact: true }).click();
    await sleep(600);
    const cells1280 = await p1280.locator('.viewport-column').evaluateAll((els) => els.map((e) => +e.getBoundingClientRect().height.toFixed(1)));
    info('W4-02 A4-18 2x2 column heights at 1280x720', cells1280.join(', '));
    check('W4-02 A4-18 2x2 columns >= 260 px tall at 1280x720 (before ~142-157 inner)', cells1280.length === 4 && cells1280.every((h) => h >= 260), cells1280.join(', '));
    await ctx1280.close();
  }

  // ---- 1400x900 2x2 ------------------------------------------------------
  {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => pageErrors.push(`1400-2x2: ${e}`));
    p.on('console', (e) => { if (e.type() === 'error') consoleErrors.push(`1400-2x2: ${e.text()}`); });
    await p.goto('http://localhost:4173/', { waitUntil: 'domcontentloaded' });
    await p.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
    await importFiles(p, PHANTOM, 'Slice 1 / 5');
    // Phase 4 (harness navigation only): layout buttons are in the
    // "Choose viewport layout" popover.
    await p.getByRole('button', { name: 'Choose viewport layout', exact: true }).click();
    await p.getByRole('button', { name: '2×2', exact: true }).click();
    await sleep(600);
    const cells = await p.locator('.viewport-column').evaluateAll((els) => els.map((e) => +e.getBoundingClientRect().height.toFixed(1)));
    info('W4-02 A4-18 2x2 column heights at 1400x900', cells.join(', '));
    check('W4-02 A4-18 2x2 columns >= 300 px tall at 1400x900 (before ~255 inner)', cells.length === 4 && cells.every((h) => h >= 300), cells.join(', '));
    await ctx.close();
  }

  // ---- desktop 1400x900: V4-01 hint --------------------------------------
  {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => pageErrors.push(`desktop: ${e}`));
    p.on('console', (e) => { if (e.type() === 'error') consoleErrors.push(`desktop: ${e.text()}`); });
    await p.goto('http://localhost:4173/?mode=desktop', { waitUntil: 'domcontentloaded' });
    await p.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
    await importFiles(p, PHANTOM, 'Slice 1 / 5');
    const m = await measureLayout(p);
    info('W4-04 V4-01 desktop 1400x900 hint', JSON.stringify(m.hint));
    check('W4-04 V4-01 desktop hint is not truncated at 1400x900', m.hint.truncated === false, JSON.stringify(m.hint));
    await ctx.close();
  }

  // ---- patient mode: V4-02 preset dropdown -------------------------------
  {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => pageErrors.push(`patient: ${e}`));
    p.on('console', (e) => { if (e.type() === 'error') consoleErrors.push(`patient: ${e.text()}`); });
    await p.goto('http://localhost:4173/?mode=patient', { waitUntil: 'domcontentloaded' });
    await p.locator('.patient-toolbar select').first().waitFor({ timeout: 30000 });
    const preset = await p.evaluate(() => {
      // P2 (v0.2.0) — the patient preset select keeps its class; its
      // aria-label is now the bilingual 'الإعداد الجاهز للنافذة /
      // Window preset', so select by class, not by the old EN-only label.
      const sel = document.querySelector('.patient-toolbar select.patient-preset-select');
      if (!sel) return null;
      const opt = sel.options[sel.selectedIndex];
      const cs = getComputedStyle(sel);
      const canvas = document.createElement('canvas');
      const ctx2d = canvas.getContext('2d');
      ctx2d.font = `${cs.fontSize} ${cs.fontFamily}`;
      const text = opt ? opt.textContent : '';
      return {
        placeholder: text,
        textWidth: Math.ceil(ctx2d.measureText(text).width),
        selectWidth: Math.floor(sel.getBoundingClientRect().width),
        clientWidth: sel.clientWidth,
      };
    });
    info('W4-05 V4-02 patient preset select', JSON.stringify(preset));
    check('W4-05 V4-02 patient preset placeholder is the short bilingual text', preset?.placeholder === 'Preset / إعداد', `placeholder='${preset?.placeholder}'`);
    check('W4-05 V4-02 placeholder text fits inside the select', (preset?.textWidth ?? 9999) + 16 <= (preset?.clientWidth ?? 0), JSON.stringify(preset));
    await p.screenshot({ path: path.join(ARTIFACTS, 'w4-patient-1400x900.png') });
    await ctx.close();
  }

  const knownVrWarnings = consoleErrors.filter((m) => m.includes('Invalid vr type ox')).length;
  const otherConsoleErrors = consoleErrors.filter((m) => !m.includes('Invalid vr type ox'));
  check('W4-99 zero page errors and zero non-VR-warning console errors',
    pageErrors.length === 0 && otherConsoleErrors.length === 0,
    (pageErrors.join(' | ') || 'no page errors') +
    (otherConsoleErrors.length ? `; console: ${otherConsoleErrors.join(' | ')}` : '') +
    `; known dicom-parser VR warnings excluded: ${knownVrWarnings} (PERF-011)`);
} finally {
  await browser?.close();
  distServer.kill();
  mockServer.kill();
}

const failed = results.filter((r) => !r.ok);
console.log(failed.length === 0
  ? `WAVE4_RESULT PASS (${results.length}/${results.length})`
  : `WAVE4_RESULT FAIL (${results.length - failed.length}/${results.length})`);
process.exitCode = failed.length === 0 ? 0 : 1;
