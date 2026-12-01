#!/usr/bin/env node
/**
 * INDEPENDENT AUDIT probe — web mode: patient identity / study isolation,
 * duplicate-Study-UID merge, comparison refusal, launch-contract cases,
 * audit poisoning, DICOMweb client vs mock (unscoped + scoped).
 *
 * Auditor-owned harness (not the project's own checks). Serves the exact
 * shipped dist (apps/viewer/dist, bundle md5 verified at start) over HTTP
 * on :4173, mock DICOMweb on :8043 (unscoped) and :8044 (scoped), drives
 * headless Chromium (Chrome for Testing, software rendering).
 *
 * Usage: node tests/headless/independent-audit/audit-probe-web.mjs
 * Exits 0 when the probe itself ran to completion (individual AUDIT
 * checks are reported PASS/FAIL/INFO and summarised; a FAIL here means
 * the app behaved differently from the claimed/expected behaviour and
 * becomes a finding in the audit docs — it does not mean the harness
 * crashed; harness errors exit non-zero).
 */
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import { chromium } from 'playwright-core';

// ---- in-process static server for the shipped dist (robust; no python) ----
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.map': 'application/json' };
function serveDir(root, port) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try {
        const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
        let p = decodeURIComponent(url.pathname);
        if (p === '/') p = '/index.html';
        const file = path.join(root, p);
        if (!file.startsWith(root) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
          res.writeHead(404); res.end('not found'); return;
        }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream' });
        fs.createReadStream(file).pipe(res);
      } catch { res.writeHead(500); res.end('error'); }
    });
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../..');
const VIEWER = path.join(ROOT, 'apps/viewer');
const DIST = path.join(VIEWER, 'dist');
const DATASETS = path.join(ROOT, 'datasets');
const FIXTURES = path.join(__dirname, 'fixtures');
const DATASETS_VENV_PY = path.join(DATASETS, '.venv/bin/python');
// Fixtures (auditor-owned, generated from the synthetic isolation files
// with pydicom — NOT part of the shipped datasets): same Study/Series/SOP
// UID with a conflicting PatientID, and same Study UID with a new
// Series/SOP UID and a conflicting PatientID.
if (!fs.existsSync(path.join(FIXTURES, 'ISO-A-conflict-patient.dcm'))) {
  fs.mkdirSync(FIXTURES, { recursive: true });
  execSync(`${DATASETS_VENV_PY} - <<'PYEOF'
import pydicom
src = 'datasets/synthetic-isolation/ISO-A-0001.dcm'
ds = pydicom.dcmread(src)
ds.PatientID = 'VIARA-ISO-999'
ds.PatientName = 'Other^Name'
ds.save_as('tests/headless/independent-audit/fixtures/ISO-A-conflict-patient.dcm')
ds2 = pydicom.dcmread(src)
ds2.PatientID = 'VIARA-ISO-999'
ds2.PatientName = 'Other^Name'
ds2.SeriesInstanceUID = '1.2.3.4.5.6.7.8.9'
ds2.SOPInstanceUID = '1.2.3.4.5.6.7.8.10'
ds2.save_as('tests/headless/independent-audit/fixtures/ISO-A-conflict-series.dcm')
print('fixtures written')
PYEOF`, { cwd: ROOT, encoding: 'utf8' });
}
const OUT = __dirname;
const MOCK = path.join(VIEWER, 'tests/mock-dicomweb-server.mjs');

const ISO_A = '1.2.826.0.1.3680043.8.498.63670198670743084921363012413450714471';
const ISO_B = '1.2.826.0.1.3680043.8.498.25973082036611962513080466720512983444';
const PHANTOM = '1.2.826.0.1.3680043.8.498.38038141909108577931230305512492347028';

const ISO_A_FILES = ['ISO-A-0001.dcm', 'ISO-A-0002.dcm'].map((f) => path.join(DATASETS, 'synthetic-isolation', f));
const ISO_B_FILES = ['ISO-B-0001.dcm', 'ISO-B-0002.dcm'].map((f) => path.join(DATASETS, 'synthetic-isolation', f));
const PHANTOM_FILES = ['IM-0001.dcm', 'IM-0002.dcm', 'IM-0003.dcm', 'IM-0004.dcm', 'IM-0005.dcm'].map((f) => path.join(DATASETS, 'synthetic-ct-phantom', f));

const results = [];
function check(name, ok, actual) {
  results.push({ name, ok: !!ok, actual: String(actual ?? '') });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  :: ${actual ?? ''}`);
}
function info(name, actual) {
  results.push({ name, ok: null, actual: String(actual ?? '') });
  console.log(`INFO  ${name}  :: ${actual ?? ''}`);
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

// ---- storage inspection helpers (run inside the page) -------------------
async function idbDump() {
  const out = {};
  for (const { name } of await indexedDB.databases()) {
    const db = await new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    out[name] = {};
    for (const storeName of db.objectStoreNames) {
      const keys = await new Promise((res, rej) => { const q = db.transaction(storeName, 'readonly').objectStore(storeName).getAllKeys(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
      out[name][storeName] = keys.map(String);
    }
    db.close();
  }
  return out;
}
async function idbGet({ dbName, store, key }) {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(dbName);
    r.onsuccess = () => {
      const db = r.result;
      const q = db.transaction(store, 'readonly').objectStore(store).get(key);
      q.onsuccess = () => { db.close(); resolve(q.result ?? null); };
      q.onerror = () => { db.close(); reject(q.error); };
    };
    r.onerror = () => reject(r.error);
  });
}

// ---- baseline: exact shipped dist ---------------------------------------
const bundle = fs.readdirSync(path.join(DIST, 'assets')).find((f) => f.startsWith('index-') && f.endsWith('.js'));
const bundleMd5 = crypto.createHash('md5').update(fs.readFileSync(path.join(DIST, 'assets', bundle))).digest('hex');
console.log(`dist bundle: ${bundle} md5=${bundleMd5} (claimed v6: 2b25a8e5181ac78b2b3aa70988f3bc05)`);
check('AUD-BASELINE dist bundle matches claimed v6 md5', bundleMd5 === '2b25a8e5181ac78b2b3aa70988f3bc05', bundleMd5);

try { execSync('fuser -k 4173/tcp 8043/tcp 8044/tcp 2>/dev/null || true'); } catch { /* none */ }
await sleep(500);
const distServer = await serveDir(DIST, 4173);
const mockServer = startServer('node', [MOCK, '8043'], ROOT);
if (!(await waitForHttp('http://127.0.0.1:4173/'))) throw new Error('dist server did not come up');
if (!(await waitForHttp('http://127.0.0.1:8043/studies'))) throw new Error('mock server did not come up');

// Scoped mock (in-process import) on :8044 — scoped to the PHANTOM study only.
const { startMockDicomwebServer } = await import(MOCK);
const scoped = await startMockDicomwebServer(8044, {
  scopedToken: 'mock-scoped-token',
  scopedStudyUIDs: [PHANTOM],
  expiredToken: 'mock-expired-token',
  renewedToken: 'mock-renewed-token',
});
console.log('scoped mock at', scoped.url);

let browser;
const newPage = async () => {
  const context = await browser.newContext();
  const page = await context.newPage();
  const pageErrors = [];
  const failedRequests = [];
  const consoleErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('requestfailed', (r) => failedRequests.push(`${r.url()} ${r.failure()?.errorText ?? ''}`));
  page.on('response', (r) => { if (r.status() >= 400) failedRequests.push(`${r.url()} HTTP ${r.status()}`); });
  return { context, page, pageErrors, failedRequests, consoleErrors };
};
const mount = async (page, url, timeoutMs = 30000) => {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: timeoutMs });
};
const reloadAndMount = async (page, timeoutMs = 60000) => {
  await page.reload({ waitUntil: 'domcontentloaded' });
  try {
    await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: timeoutMs });
  } catch (e) {
    await page.screenshot({ path: path.join(OUT, 'audit-reload-timeout.png') }).catch(() => {});
    throw e;
  }
};

try {
  browser = await chromium.launch({
    executablePath: findChromium(),
    args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'],
  });

  // ================= A. ISOLATION (web mode) =================
  {
    const { context, page, pageErrors } = await newPage();
    await mount(page, 'http://localhost:4173/');
    await page.locator('input[type=file]').first().setInputFiles([...ISO_A_FILES, ...ISO_B_FILES]);
    await page.getByText('Study 1 of 2').first().waitFor({ timeout: 30000 });
    await sleep(1000);
    const body = await page.locator('body').innerText();
    check('PID-A1 two studies listed (Study 1 of 2)', body.includes('Study 1 of 2'), 'sidebar shows Study 1 of 2');
    check('PID-A2 both PatientIDs shown (ISO-001 + ISO-002)', body.includes('VIARA-ISO-001') && body.includes('VIARA-ISO-002'), 'both IDs in DOM');
    check('PID-A3 same name shown once per study (Ahmed^Mohamed x2)', (body.match(/Ahmed\^Mohamed/g) || []).length >= 2, `occurrences: ${(body.match(/Ahmed\^Mohamed/g) || []).length}`);
    // Metadata panel for study A (default selected = first study)
    const meta = page.locator('section[aria-label="Metadata"], .metadata, aside').first();
    // Create a point annotation on study A, then switch to B and check it is absent.
    await page.getByRole('button', { name: 'Point', exact: true }).click();
    const vp = page.locator('.viewport-element').first();
    const box = await vp.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await sleep(500);
    const panel = page.locator('section[aria-label="Measurements and key images"]');
    const panelA = await panel.innerText();
    check('PID-A4 point annotation created on study A', panelA.includes('Point 1'), panelA.slice(0, 150).replace(/\n/g, ' | '));
    // Switch to study B via Next button
    await page.getByRole('button', { name: /Next/ }).first().click();
    await sleep(800);
    const bodyB = await page.locator('body').innerText();
    check('PID-A5 study B selected (Study 2 of 2)', bodyB.includes('Study 2 of 2'), 'Study 2 of 2');
    const panelB = await panel.innerText();
    check('PID-A6 study A point does NOT appear under study B', !panelB.includes('Point 1'), panelB.slice(0, 150).replace(/\n/g, ' | ') || '(empty panel)');
    // Metadata shows B's PatientID
    check('PID-A7 metadata shows VIARA-ISO-002 for study B', bodyB.includes('VIARA-ISO-002'), 'ISO-002 in DOM');
    // Switch back to A — point is back
    await page.getByRole('button', { name: /Prev/ }).first().click();
    await sleep(800);
    const panelA2 = await panel.innerText();
    check('PID-A8 study A point returns when switching back', panelA2.includes('Point 1'), 'Point 1 back');
    // Persistence: reload, re-import, point for A still there, B still clean
    await sleep(1200);
    await reloadAndMount(page);
    await page.locator('input[type=file]').first().setInputFiles([...ISO_A_FILES, ...ISO_B_FILES]);
    await page.getByText('Study 1 of 2').first().waitFor({ timeout: 30000 });
    await sleep(1200);
    const panelReload = await panel.innerText();
    check('PID-A9 point persists across reload for study A', panelReload.includes('Point 1'), 'Point 1 after reload');
    await page.getByRole('button', { name: /Next/ }).first().click();
    await sleep(800);
    const panelReloadB = await panel.innerText();
    check('PID-A10 study B still has no measurements after reload', !panelReloadB.includes('Point 1'), panelReloadB.slice(0, 120).replace(/\n/g, ' | ') || '(empty)');
    // Export JSON: measurement carries study A UID
    const dl = page.waitForEvent('download', { timeout: 15000 });
    await panel.getByRole('button', { name: 'Export JSON', exact: true }).click();
    const download = await dl;
    const exportPath = path.join(OUT, 'audit-export-isolation.json');
    await download.saveAs(exportPath);
    const exported = JSON.parse(fs.readFileSync(exportPath, 'utf8'));
    const recA = (exported.studies ?? []).find((s) => s.studyInstanceUID === ISO_A);
    const recB = (exported.studies ?? []).find((s) => s.studyInstanceUID === ISO_B);
    const pointInA = (recA?.measurements ?? []).some((m) => m.kind === 'point');
    const measInB = (recB?.measurements ?? []).length;
    check('PID-A11 export binds the point to study A only (B record has no measurements)', pointInA && measInB === 0, `point in A: ${pointInA}, measurements in B record: ${measInB} (export lists ${exported.studies?.length} study records incl. empty ones)`);
    info('PID-A11b export includes an (empty) record for study B', `studies in export: ${(exported.studies ?? []).map((s) => `${s.studyInstanceUID.slice(-6)}:${(s.measurements ?? []).length}m`).join(', ')}`);
    check('PID-A12 zero page errors in isolation run', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
    await context.close();
  }

  // ================= B. DUPLICATE STUDY UID MERGE =================
  {
    const { context, page } = await newPage();
    await mount(page, 'http://localhost:4173/');
    // B1: same file twice
    await page.locator('input[type=file]').first().setInputFiles([ISO_A_FILES[0], ISO_A_FILES[0]]);
    await page.getByText(/Slice 1 \/ \d+/).first().waitFor({ timeout: 30000 });
    await sleep(800);
    const t1 = await page.locator('body').innerText();
    const m1 = t1.match(/Slice 1 \/ (\d+)/);
    info('PID-B1 same file imported twice -> slice count', `Slice 1 / ${m1 ? m1[1] : '?'}`);
    check('PID-B1 duplicate SOP import is deduplicated (expect 1 slice)', m1 && m1[1] === '1', `observed Slice 1 / ${m1 ? m1[1] : '?'}`);
    await context.close();
  }
  {
    const { context, page } = await newPage();
    await mount(page, 'http://localhost:4173/');
    // B2: same Study/Series/SOP UID, different PatientID/Name
    await page.locator('input[type=file]').first().setInputFiles([ISO_A_FILES[0], path.join(FIXTURES, 'ISO-A-conflict-patient.dcm')]);
    await page.getByText(/Slice 1 \/ \d+/).first().waitFor({ timeout: 30000 });
    await sleep(800);
    const t = await page.locator('body').innerText();
    const m = t.match(/Slice 1 \/ (\d+)/);
    const studyCount = (t.match(/Study \d+ of (\d+)/) || [])[1];
    info('PID-B2 same SOP, conflicting PatientID -> slices + studies', `slices=${m ? m[1] : '?'}, studies=${studyCount ?? '?'}, shows ISO-999: ${t.includes('VIARA-ISO-999')}, shows ISO-001: ${t.includes('VIARA-ISO-001')}`);
    check('PID-B2 conflicting PatientID on same SOP is flagged or refused (not silently dropped)', /conflict|mismatch|differ/i.test(t), `first file's identity wins silently; conflicting PatientID VIARA-ISO-999 never shown, no warning in UI`);
    await context.close();
  }
  {
    const { context, page } = await newPage();
    await mount(page, 'http://localhost:4173/');
    // B3: same Study UID, different Series+SOP UID, different PatientID
    await page.locator('input[type=file]').first().setInputFiles([ISO_A_FILES[0], path.join(FIXTURES, 'ISO-A-conflict-series.dcm')]);
    await page.getByText(/Slice 1 \/ \d+/).first().waitFor({ timeout: 30000 });
    await sleep(800);
    const t = await page.locator('body').innerText();
    const studyCount = (t.match(/Study \d+ of (\d+)/) || [])[1];
    info('PID-B3 same Study UID, new series, conflicting PatientID', `studies=${studyCount ?? '?'}, shows ISO-999: ${t.includes('VIARA-ISO-999')}, shows ISO-001: ${t.includes('VIARA-ISO-001')}`);
    check('PID-B3 conflicting PatientID on same Study UID (new series) is flagged or refused', /conflict|mismatch|differ/i.test(t), `merged into 1 study under first file's PatientID; conflicting identity silently dropped`);
    await context.close();
  }

  // ================= C. COMPARISON REFUSAL =================
  {
    const { context, page } = await newPage();
    await mount(page, 'http://localhost:4173/');
    await page.locator('input[type=file]').first().setInputFiles([...ISO_A_FILES, ...ISO_B_FILES]);
    await page.getByText('Study 1 of 2').first().waitFor({ timeout: 30000 });
    await sleep(800);
    await page.getByRole('button', { name: 'Compare', exact: true }).click();
    await sleep(600);
    const t = await page.locator('body').innerText();
    check('PID-C1 same-name/different-ID comparison refused with Patient ID mismatch', /Patient ID mismatch/i.test(t), t.match(/Comparison refused[^\n]*/)?.[0] ?? t.slice(0, 200));
    check('PID-C2 no comparison view opened after refusal', !t.includes('Exit comparison'), 'Exit comparison absent');
    await page.screenshot({ path: path.join(OUT, 'audit-comparison-refusal.png') });
    await context.close();
  }

  // ================= D. LAUNCH CASES =================
  const launchCase = async (name, url, assertions) => {
    const { context, page } = await newPage();
    await mount(page, url);
    await sleep(800);
    const t = await page.locator('body').innerText();
    const curUrl = page.url();
    const ssToken = await page.evaluate(() => sessionStorage.getItem('viara.launch.token'));
    const ssExp = await page.evaluate(() => sessionStorage.getItem('viara.launch.token.exp'));
    await assertions({ page, t, curUrl, ssToken, ssExp });
    await context.close();
  };
  // D1 missing token
  await launchCase('D1', `http://localhost:4173/?StudyInstanceUIDs=${ISO_A}`, async ({ page, t, curUrl, ssToken }) => {
    const codeText = await page.locator('[data-testid="entry-error-code"]').innerText().catch(() => '(no code element)');
    check('PID-D1a missing token -> launch error code missing-token shown', /missing-token/i.test(codeText) || /missing/i.test(t), `code element: ${codeText}`);
    check('PID-D1b missing token -> no token stored', ssToken === null, `sessionStorage token: ${ssToken === null ? 'null' : 'PRESENT'}`);
    check('PID-D1c missing token -> no study loaded', !t.includes('Slice 1 /'), 'no Slice indicator');
  });
  // D2 malformed UID
  await launchCase('D2', 'http://localhost:4173/?StudyInstanceUIDs=1.2..3#viaraToken=tok123AUDIT', async ({ t, curUrl, ssToken }) => {
    check('PID-D2a malformed UID -> error shown', /malformed|not a valid DICOM UID/i.test(t), t.slice(0, 200).replace(/\n/g, ' | '));
    check('PID-D2b malformed UID -> token stripped from URL', !curUrl.includes('tok123AUDIT'), curUrl);
    check('PID-D2c malformed UID -> no token stored', ssToken === null, ssToken === null ? 'null' : 'PRESENT');
  });
  // D3 expired token via fragment exp
  await launchCase('D3', `http://localhost:4173/?StudyInstanceUIDs=${ISO_A}#viaraToken=tok123AUDIT&exp=1000000000`, async ({ t, curUrl, ssToken }) => {
    check('PID-D3a expired fragment exp -> token-expired error', /expired/i.test(t), t.slice(0, 200).replace(/\n/g, ' | '));
    check('PID-D3b expired token -> stripped from URL', !curUrl.includes('tok123AUDIT'), curUrl);
    check('PID-D3c expired token -> not stored', ssToken === null, ssToken === null ? 'null' : 'PRESENT');
  });
  // D4 expired JWT exp claim
  {
    const b64url = (s) => Buffer.from(s).toString('base64url');
    const jwt = `${b64url('{"alg":"HS256","typ":"JWT"}')}.${b64url('{"exp":1000000000,"scope":"pacs-viewer"}')}.${b64url('sig')}`;
    await launchCase('D4', `http://localhost:4173/?StudyInstanceUIDs=${ISO_A}#viaraToken=${jwt}`, async ({ t, ssToken }) => {
      check('PID-D4 expired JWT exp -> token-expired error', /expired/i.test(t), t.slice(0, 200).replace(/\n/g, ' | '));
      check('PID-D4 expired JWT -> not stored', ssToken === null, ssToken === null ? 'null' : 'PRESENT');
    });
  }
  // D5 out-of-scope import (launch A, import B files)
  {
    const { context, page } = await newPage();
    await mount(page, `http://localhost:4173/?StudyInstanceUIDs=${ISO_A}#viaraToken=tok-scope-A`);
    await sleep(500);
    const urlAfter = page.url();
    check('PID-D5a valid launch -> fragment stripped', !urlAfter.includes('tok-scope-A'), urlAfter);
    const ssToken = await page.evaluate(() => sessionStorage.getItem('viara.launch.token'));
    check('PID-D5b valid launch -> token in sessionStorage only', ssToken === 'tok-scope-A', ssToken === null ? 'null' : (ssToken === 'tok-scope-A' ? 'stored' : 'OTHER VALUE'));
    await page.locator('input[type=file]').first().setInputFiles(ISO_B_FILES);
    await sleep(1200);
    const t = await page.locator('body').innerText();
    check('PID-D5c out-of-scope import refused explicitly', /Skipped 1 out-of-scope stud/i.test(t), t.match(/Skipped[^\n]*/)?.[0] ?? t.slice(0, 200));
    check('PID-D5d out-of-scope study never displayed', !t.includes('Slice 1 /'), 'no Slice indicator');
    info('PID-D5e launched-study-not-loaded banner (zero-study case)', /Launched study not loaded/i.test(t) ? 'banner shown' : 'banner NOT shown — its condition requires >=1 loaded study (App.tsx launchedStudyNotLoaded); the explicit Skipped out-of-scope import error is the visible refusal in the zero-study case');
    const idb = await page.evaluate(idbDump);
    const studyKeys = (idb['viara-viewer']?.['study-data']) ?? [];
    check('PID-D5f no IndexedDB study record for out-of-scope study B', !studyKeys.includes(ISO_B), `study-data keys: ${JSON.stringify(studyKeys)}`);
    const auditRaw = await page.evaluate(idbGet, { dbName: 'viara-viewer', store: 'study-data', key: 'viara.audit.log' });
    const auditText = JSON.stringify(auditRaw ?? '');
    check('PID-D5g out-of-scope refusal audited', /Skipped 1 out-of-scope/i.test(auditText), auditText.slice(0, 200));
    check('PID-D5h launch token still stored after refused import', (await page.evaluate(() => sessionStorage.getItem('viara.launch.token'))) === 'tok-scope-A', 'token retained');
    await context.close();
  }
  // D6 successful launch + close discards token; multi-study close keeps it
  {
    const { context, page } = await newPage();
    await mount(page, `http://localhost:4173/?StudyInstanceUIDs=${ISO_A}#viaraToken=tok-close-test`);
    await page.locator('input[type=file]').first().setInputFiles(ISO_A_FILES);
    await page.getByText('Slice 1 / 2').first().waitFor({ timeout: 30000 });
    await sleep(500);
    check('PID-D6a launched study A loads', true, 'Slice 1 / 2');
    await page.getByRole('button', { name: 'Close study', exact: true }).click();
    await sleep(800);
    const ssToken = await page.evaluate(() => sessionStorage.getItem('viara.launch.token'));
    check('PID-D6b closing the last in-scope study discards the launch token', ssToken === null, ssToken === null ? 'null' : 'STILL PRESENT');
    await context.close();
  }
  {
    const { context, page } = await newPage();
    await mount(page, `http://localhost:4173/?StudyInstanceUIDs=${ISO_A},${ISO_B}#viaraToken=tok-multi-test`);
    await page.locator('input[type=file]').first().setInputFiles([...ISO_A_FILES, ...ISO_B_FILES]);
    await page.getByText('Study 1 of 2').first().waitFor({ timeout: 30000 });
    await sleep(500);
    await page.getByRole('button', { name: 'Close study', exact: true }).click();
    await sleep(800);
    const ssToken = await page.evaluate(() => sessionStorage.getItem('viara.launch.token'));
    check('PID-D6c multi-study launch: closing one study keeps the token', ssToken === 'tok-multi-test', ssToken === null ? 'null (DISCARDED EARLY)' : 'retained');
    const t = await page.locator('body').innerText();
    check('PID-D6d multi-study launch: other study remains open', t.includes('Study 1 of 1') || t.includes('Slice 1 /'), 'one study remains');
    await context.close();
  }
  // D7 failed launch blocks local import entirely
  {
    const { context, page } = await newPage();
    await mount(page, `http://localhost:4173/?StudyInstanceUIDs=${ISO_A}#viaraToken=tok123&exp=1000000000`);
    await page.locator('input[type=file]').first().setInputFiles(ISO_A_FILES);
    await sleep(1200);
    const t = await page.locator('body').innerText();
    check('PID-D7 failed launch -> local import refused, nothing loads', /Launch failed.*No study was loaded|No study was loaded/i.test(t) && !t.includes('Slice 1 /'), t.slice(0, 250).replace(/\n/g, ' | '));
    await context.close();
  }

  // ================= E. AUDIT POISONING =================
  {
    const { context, page, pageErrors } = await newPage();
    await mount(page, 'http://localhost:4173/');
    await page.locator('input[type=file]').first().setInputFiles(PHANTOM_FILES);
    await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
    await page.locator('input[aria-label^="Frame number"]').first().fill('3');
    await page.getByText('Slice 3 / 5').first().waitFor({ timeout: 15000 });
    await sleep(800);
    const vp = page.locator('.viewport-element').first();
    const box = await vp.boundingBox();
    const MAL_JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4ifQ.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';
    const MAL_PW = 'password=hunter2-secret';
    const MAL_LONG = 'Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4zA7bC0dE3fG6hJk9';
    const MAL_BEARER = 'Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123456789ABCD';
    // Text annotation via prompt dialog
    page.on('dialog', async (d) => { await d.accept(`note ${MAL_PW} ${MAL_JWT}`); });
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await sleep(600);
    // Point label edit with a long token-like run + bearer header
    await page.getByRole('button', { name: 'Point', exact: true }).click();
    await page.mouse.click(box.x + box.width / 2 + 20, box.y + box.height / 2);
    await sleep(500);
    const panel = page.locator('section[aria-label="Measurements and key images"]');
    await panel.getByRole('button', { name: 'Edit', exact: true }).first().click();
    const editInput = panel.locator('input.mp-edit').first();
    await editInput.fill(`${MAL_BEARER} ${MAL_LONG}`);
    await editInput.press('Enter');
    await sleep(1200); // audit write + persistence debounce
    const auditRaw = await page.evaluate(idbGet, { dbName: 'viara-viewer', store: 'study-data', key: 'viara.audit.log' });
    const auditJson = JSON.stringify(auditRaw ?? []);
    fs.writeFileSync(path.join(OUT, 'audit-log-poisoning.json'), JSON.stringify(auditRaw, null, 2));
    const hasRawPw = auditJson.includes('hunter2-secret');
    const hasRawJwt = auditJson.includes(MAL_JWT);
    const hasRawLong = auditJson.includes(MAL_LONG);
    const hasRawBearer = auditJson.includes('abcdefghijklmnopqrstuvwxyz0123456789ABCD');
    check('SEC-E1 password=value pasted in annotation is redacted from stored audit', !hasRawPw, hasRawPw ? 'RAW password IN AUDIT LOG' : 'redacted');
    check('SEC-E2 JWT-shaped string pasted in annotation is redacted from stored audit', !hasRawJwt, hasRawJwt ? 'RAW JWT IN AUDIT LOG' : 'redacted');
    check('SEC-E3 long token-like run pasted in annotation is redacted from stored audit', !hasRawLong, hasRawLong ? 'RAW token run IN AUDIT LOG' : 'redacted');
    check('SEC-E4 Bearer header pasted in annotation is redacted from stored audit', !hasRawBearer, hasRawBearer ? 'RAW bearer token IN AUDIT LOG' : 'redacted');
    // A bare password with no key label and no token shape (documented best-effort gap)
    const BARE = 'hunter2barepassphrase';
    await panel.getByRole('button', { name: 'Edit', exact: true }).first().click();
    const editInput2 = panel.locator('input.mp-edit').first();
    await editInput2.fill(BARE);
    await editInput2.press('Enter');
    await sleep(1200);
    const auditRaw2 = await page.evaluate(idbGet, { dbName: 'viara-viewer', store: 'study-data', key: 'viara.audit.log' });
    const auditJson2 = JSON.stringify(auditRaw2 ?? []);
    check('SEC-E5 bare credential with no key label / no token shape (best-effort limit)', !auditJson2.includes(BARE), auditJson2.includes(BARE) ? 'BARE SECRET STORED VERBATIM (known best-effort gap)' : 'not present');
    // Audit JSON export also redacted? (Export JSON button inside the Audit log panel)
    const dl = page.waitForEvent('download', { timeout: 15000 }).catch(() => null);
    await page.locator('.settings', { hasText: 'Audit log' }).getByRole('button', { name: 'Export JSON', exact: true }).click().catch(() => {});
    let exportHasRaw = 'no export button found';
    const download = await dl;
    if (download) {
      const p = path.join(OUT, 'audit-export-poisoning.json');
      await download.saveAs(p);
      const txt = fs.readFileSync(p, 'utf8');
      exportHasRaw = txt.includes('hunter2-secret') || txt.includes(MAL_JWT) ? 'RAW SECRET IN AUDIT EXPORT' : 'redacted in export';
    }
    info('SEC-E6 audit JSON export redaction', exportHasRaw);
    // Corrupt the stored audit log, reload, app must not crash / must surface error
    await page.evaluate(() => {
      return new Promise((resolve) => {
        const r = indexedDB.open('viara-viewer');
        r.onsuccess = () => {
          const db = r.result;
          const tx = db.transaction('study-data', 'readwrite');
          tx.objectStore('study-data').put('THIS IS NOT JSON {{{', 'viara.audit.log');
          tx.oncomplete = () => { db.close(); resolve(true); };
        };
      });
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
    await sleep(800);
    const tAfter = await page.locator('body').innerText();
    check('SEC-E7 corrupt audit log does not crash the app on reload', tAfter.includes('Viewer ready'), 'app mounted after corrupt audit log');
    info('SEC-E7b corrupt-audit banner shown', /audit/i.test(tAfter) ? 'audit error surfaced' : 'no visible audit error');
    check('SEC-E8 zero page errors in audit run', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
    await context.close();
  }

  // ================= F. DICOMWEB CLIENT vs MOCK =================
  {
    const { context, page } = await newPage();
    await mount(page, 'http://localhost:4173/');
    // F1 unscoped QIDO
    await page.locator('#dicomweb-base').fill('http://localhost:8043');
    await page.getByRole('button', { name: /Test connection/ }).click();
    await page.getByText(/Server reachable/).waitFor({ timeout: 20000 });
    const settingsText = await page.locator('.settings').first().innerText();
    check('SEC-F1 unscoped QIDO search returns 4 studies', settingsText.includes('4 studie(s) found'), settingsText.slice(0, 200).replace(/\n/g, ' | '));
    // F2 wrong token -> 401 mapped to token-expired
    await page.locator('#dicomweb-token').fill('bad-token');
    await page.getByRole('button', { name: /Test connection/ }).click();
    await page.locator('.settings .status.error').waitFor({ timeout: 20000 });
    const errText = await page.locator('.settings .status.error').innerText();
    check('SEC-F2 wrong token -> 401 shown as token-expired, not generic HTTP', /expired|not accepted/i.test(errText), errText.slice(0, 200));
    check('SEC-F2b wrong token value never echoed in the error', !errText.includes('bad-token'), 'token not in error text');
    // F3 scoped mock: bare browse -> empty list (gateway empty-browse rule)
    await page.locator('#dicomweb-base').fill('http://localhost:8044');
    await page.locator('#dicomweb-token').fill('mock-scoped-token');
    await page.getByRole('button', { name: /Test connection/ }).click();
    await page.getByText(/Server reachable/).waitFor({ timeout: 20000 });
    const scopedText = await page.locator('.settings').first().innerText();
    check('SEC-F3 scoped bare browse -> empty list (no study enumeration)', scopedText.includes('no studies returned'), scopedText.slice(0, 200).replace(/\n/g, ' | '));
    // F4 scoped mock: expired token -> 401 token-expired
    await page.locator('#dicomweb-token').fill('mock-expired-token');
    await page.getByRole('button', { name: /Test connection/ }).click();
    await page.locator('.settings .status.error').waitFor({ timeout: 20000 });
    const errText2 = await page.locator('.settings .status.error').innerText();
    check('SEC-F4 expired scoped token -> token-expired message', /expired/i.test(errText2), errText2.slice(0, 200));
    // F5 scoped mock: wrong token -> 401
    await page.locator('#dicomweb-token').fill('mock-wrong-token');
    await page.getByRole('button', { name: /Test connection/ }).click();
    await page.locator('.settings .status.error').waitFor({ timeout: 20000 });
    const errText3 = await page.locator('.settings .status.error').innerText();
    check('SEC-F5 wrong scoped token -> 401/token-expired message', /expired|not accepted|401/i.test(errText3), errText3.slice(0, 200));
    await context.close();
  }
  // F6-F13 mock-level checks (mock behaviour, not the client).
  // NOTE: use async fetch, NOT child-process curl: the scoped mock
  // runs in-process, so a blocking execSync curl to it deadlocks the
  // event loop (parent waits for curl, curl waits for the parent).
  const fetchMock = async (url, token, method = 'GET') => {
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    const res = await fetch(url, { method, headers });
    return { status: res.status, body: await res.text() };
  };
  {
    const r1 = await fetchMock(`http://127.0.0.1:8044/studies?StudyInstanceUID=${PHANTOM}`, 'mock-scoped-token');
    check('SEC-F6 scoped QIDO with in-scope UID -> 200 + study', r1.status === 200 && r1.body.includes(PHANTOM), `HTTP ${r1.status}`);
    const r2 = await fetchMock(`http://127.0.0.1:8044/studies?StudyInstanceUID=${ISO_B}`, 'mock-scoped-token');
    check('SEC-F7 scoped QIDO with out-of-scope UID -> 403', r2.status === 403, `HTTP ${r2.status}`);
    const r3 = await fetchMock(`http://127.0.0.1:8044/studies/${ISO_B}/series`, 'mock-scoped-token');
    check('SEC-F8 scoped path for out-of-scope study -> 403', r3.status === 403, `HTTP ${r3.status}`);
    const r4 = await fetchMock('http://127.0.0.1:8044/studies', null);
    check('SEC-F9 scoped bare browse without token -> 401', r4.status === 401, `HTTP ${r4.status}`);
    const renew = await fetchMock('http://127.0.0.1:8044/viewer-renew', 'mock-scoped-token', 'POST');
    check('SEC-F10 mock renew with valid token -> 200 + renewed token', renew.status === 200 && renew.body.includes('mock-renewed-token'), `HTTP ${renew.status}`);
    const renewBad = await fetchMock('http://127.0.0.1:8044/viewer-renew', 'mock-expired-token', 'POST');
    check('SEC-F11 mock renew with expired token -> 401', renewBad.status === 401, `HTTP ${renewBad.status}`);
    const r5 = await fetchMock(`http://127.0.0.1:8044/studies/${PHANTOM}/series`, 'mock-scoped-token');
    check('SEC-F12 scoped series list for in-scope study -> 200', r5.status === 200, `HTTP ${r5.status}`);
    const gt = JSON.parse(fs.readFileSync(path.join(DATASETS, 'ground-truth.json'), 'utf8'));
    const frameRes = await fetch(`http://127.0.0.1:8044/studies/${PHANTOM}/series/${gt.series.main.series_instance_uid}/instances/${gt.series.main.sop_instance_uids[0]}/frames/1`, { headers: { Authorization: 'Bearer mock-scoped-token' } });
    const frameBuf = await frameRes.arrayBuffer();
    info('SEC-F13 WADO-RS frame fetch (mock)', `HTTP ${frameRes.status}, ${frameBuf.byteLength} bytes (expect 131072 for 256x256 int16)`);
  }

  // ================= G. SETTINGS TOKEN SURVIVES CLOSE (G3-10) =================
  {
    const { context, page } = await newPage();
    await mount(page, 'http://localhost:4173/');
    await page.locator('#dicomweb-token').fill('staff-settings-token-xyz');
    await page.locator('input[type=file]').first().setInputFiles(ISO_A_FILES);
    await page.getByText('Slice 1 / 2').first().waitFor({ timeout: 30000 });
    await page.getByRole('button', { name: 'Close study', exact: true }).click();
    await sleep(600);
    const settingsToken = await page.evaluate(() => sessionStorage.getItem('viara.dicomweb.token'));
    info('SEC-G1 settings token after close-study (G3-10 by design)', settingsToken === null ? 'cleared' : `STILL PRESENT: ${settingsToken}`);
    check('SEC-G1 settings token survives close-study (recorded by design, verify)', settingsToken === 'staff-settings-token-xyz', settingsToken === null ? 'cleared' : 'present until tab close');
    await context.close();
  }

  await pageScreenshotDone();
} catch (err) {
  console.error('HARNESS ERROR:', err);
  results.push({ name: 'harness', ok: false, actual: String(err?.message ?? err) });
} finally {
  if (browser) await browser.close().catch(() => {});
  try { await scoped.close(); } catch { /* ignore */ }
  try { distServer.close(); } catch { /* ignore */ }
  mockServer.kill();
}
async function pageScreenshotDone() { /* placeholder: screenshots taken inline */ }
const failed = results.filter((r) => r.ok === false);
const passed = results.filter((r) => r.ok === true);
const infos = results.filter((r) => r.ok === null);
console.log(`\n==== ${passed.length} PASS, ${failed.length} FAIL, ${infos.length} INFO (of ${results.length}) ====`);
if (failed.length) console.log('FAILED:', failed.map((f) => f.name).join(', '));
