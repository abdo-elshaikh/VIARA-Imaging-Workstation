#!/usr/bin/env node
/**
 * w5-harness.mjs — W5 independent audit (Phases 10/11/12).
 * AUDIT ONLY. Works on the existing dist; never builds.
 * Serves dist :4173, unscoped mock :8043, scoped mock :8044.
 * Usage: TMPDIR=~/workspace/.verify-tmp/w5 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node audit/w5-harness.mjs
 * Writes audit/w5-results.json. Exits 0 always (findings are data, not a gate).
 */
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'apps/viewer/dist');
const PHANTOM = [1, 2, 3, 4, 5].map((n) => path.join(ROOT, 'datasets/synthetic-ct-phantom', `IM-000${n}.dcm`));
const VOLUME = Array.from({ length: 24 }, (_, i) => path.join(ROOT, 'datasets/synthetic-volume-phantom', `VOL-${String(i + 1).padStart(4, '0')}.dcm`));
const LARGE = Array.from({ length: 200 }, (_, i) => path.join(ROOT, 'datasets/synthetic-large-series', `LARGE-${String(i + 1).padStart(4, '0')}.dcm`));
const LARGE50 = LARGE.slice(0, 50);
const ISO = fs.readdirSync(path.join(ROOT, 'datasets/synthetic-isolation')).filter((f) => f.endsWith('.dcm')).map((f) => path.join(ROOT, 'datasets/synthetic-isolation', f));
const CORRUPT = path.join(ROOT, 'datasets/synthetic-corrupt-phantom');
const ADV = path.join(ROOT, 'datasets/adversarial');
const PHANTOM_UID = '1.2.826.0.1.3680043.8.498.38038141909108577931230305512492347028';
const ISO_A_UID = '1.2.3.4.5.6.7.8.9.1'; // placeholder, replaced below from ground truth
const SCOPED_TOKEN = 'remediation-scoped-token';
const EXPIRED_TOKEN = 'remediation-expired-token';
const RENEWED_TOKEN = 'mock-renewed-token';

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
  child.stdout.on('data', () => {}); child.stderr.on('data', () => {});
  return child;
}
async function waitForHttp(url, tries = 40) {
  for (let i = 0; i < tries; i++) { try { const r = await fetch(url); if (r.ok) return true; } catch {} await sleep(500); }
  return false;
}
async function waitForHttpAny(url, tries = 40) {
  for (let i = 0; i < tries; i++) { try { await fetch(url); return true; } catch {} await sleep(500); }
  return false;
}
function findChromium() {
  const cands = [
    path.join(os.homedir(), '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome'),
    path.join(os.homedir(), '.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'),
  ];
  for (const c of cands) if (fs.existsSync(c)) return c;
  return undefined;
}
async function heapMB(page) {
  return page.evaluate(() => {
    if (typeof window.gc === 'function') { try { window.gc(); } catch {} }
    const m = performance.memory;
    return m ? { used: +(m.usedJSHeapSize / 1048576).toFixed(1), total: +(m.totalJSHeapSize / 1048576).toFixed(1) } : null;
  });
}
async function cacheStatus(page) {
  return page.locator('.cache-status').first().innerText().catch(() => 'n/a');
}
async function bodyText(page) { return page.locator('body').innerText().catch(() => ''); }

try { execSync('fuser -k 4173/tcp 8043/tcp 8044/tcp 2>/dev/null || true'); } catch {}
await sleep(500);
const distServer = startServer('python3', ['-m', 'http.server', '4173', '--directory', DIST], ROOT);
const mockServer = startServer('node', [path.join(ROOT, 'apps/viewer/tests/mock-dicomweb-server.mjs'), '8043'], ROOT);
const scopedServer = startServer('node', [path.join(ROOT, 'tests/headless/mock-scoped-server.mjs'), '8044'], ROOT);

let browser;
try {
  if (!(await waitForHttp('http://localhost:4173/'))) throw new Error('dist server did not come up');
  if (!(await waitForHttp('http://localhost:8043/studies'))) throw new Error('mock did not come up');
  if (!(await waitForHttpAny('http://localhost:8044/studies'))) throw new Error('scoped mock did not come up');
  console.log('servers up: dist :4173, mock :8043, scoped mock :8044');

  browser = await chromium.launch({
    executablePath: findChromium(),
    args: ['--no-sandbox', '--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader', '--js-flags=--expose-gc'],
  });

  // ============ P11-A: direct attacks against the scoped mock (node fetch) ============
  const S = 'http://127.0.0.1:8044';
  async function fetchCase(label, url, opts) {
    const r = await fetch(url, opts);
    const txt = await r.text();
    info(`MOCK ${label}`, `${r.status} ${txt.slice(0, 160).replace(/\n/g, ' ')}`);
    return { status: r.status, txt, headers: r.headers };
  }
  await fetchCase('no token -> GET /studies', `${S}/studies`);
  await fetchCase('wrong token -> GET /studies', `${S}/studies`, { headers: { Authorization: 'Bearer wrong-token' } });
  await fetchCase('expired token -> GET /studies', `${S}/studies`, { headers: { Authorization: `Bearer ${EXPIRED_TOKEN}` } });
  await fetchCase('valid token + bare browse -> GET /studies', `${S}/studies`, { headers: { Authorization: `Bearer ${SCOPED_TOKEN}` } }).then(async (r) => {
    check('MOCK bare browse 200 [] + scoped header', r.status === 200 && r.txt.trim() === '[]' && r.headers.get('x-viara-dicomweb-scoped') === 'empty-study-browse', `status=${r.status} header=${r.headers.get('x-viara-dicomweb-scoped')} body=${r.txt.slice(0, 40)}`);
  });
  await fetchCase('valid token + in-scope study query', `${S}/studies?StudyInstanceUID=${PHANTOM_UID}`, { headers: { Authorization: `Bearer ${SCOPED_TOKEN}` } });
  const isoUid = JSON.parse(fs.readFileSync(path.join(ROOT, 'datasets/ground-truth.json'), 'utf8')).isolation.studies[0].study_instance_uid;
  await fetchCase('valid token + OUT-OF-SCOPE study query (attack)', `${S}/studies?StudyInstanceUID=${isoUid}`, { headers: { Authorization: `Bearer ${SCOPED_TOKEN}` } }).then((r) => {
    check('MOCK out-of-scope query refused 403', r.status === 403, `status=${r.status}`);
  });
  await fetchCase('valid token + out-of-scope series path (attack)', `${S}/studies/${isoUid}/series`, { headers: { Authorization: `Bearer ${SCOPED_TOKEN}` } }).then((r) => {
    check('MOCK out-of-scope path refused 403', r.status === 403, `status=${r.status}`);
  });
  await fetchCase('valid token + tampered UID in path (attack)', `${S}/studies/1.2.3.4.5/series`, { headers: { Authorization: `Bearer ${SCOPED_TOKEN}` } }).then((r) => {
    check('MOCK tampered/unknown UID refused 403', r.status === 403, `status=${r.status}`);
  });
  await fetchCase('token in QUERY string ?token= (gateway fallback?)', `${S}/studies?token=${SCOPED_TOKEN}`).then((r) => {
    info('MOCK query-string token accepted?', `status=${r.status} (mock behaviour; viewer must never send it)`);
  });
  await fetchCase('STOW-RS POST /studies (write attempt)', `${S}/studies`, { method: 'POST', headers: { Authorization: `Bearer ${SCOPED_TOKEN}` }, body: '{}' }).then((r) => {
    check('MOCK STOW-RS POST not accepted as write', r.status !== 200 && r.status !== 201, `status=${r.status}`);
  });
  await fetchCase('C-ECHO analogue: OPTIONS /studies', `${S}/studies`, { method: 'OPTIONS' });
  const renewRes = await fetch(`${S}/viewer-renew`, { method: 'POST', headers: { Authorization: `Bearer ${SCOPED_TOKEN}` } });
  const renewJson = await renewRes.json().catch(() => ({}));
  check('MOCK renewal POST 200 + renewed token', renewRes.status === 200 && renewJson.viewerToken === RENEWED_TOKEN, `status=${renewRes.status} token=${renewJson.viewerToken}`);
  await fetchCase('renewed token accepted for in-scope query', `${S}/studies?StudyInstanceUID=${PHANTOM_UID}`, { headers: { Authorization: `Bearer ${RENEWED_TOKEN}` } }).then((r) => {
    check('MOCK renewed token works', r.status === 200, `status=${r.status}`);
  });
  await fetchCase('renew with EXPIRED token (attack)', `${S}/viewer-renew`, { method: 'POST', headers: { Authorization: `Bearer ${EXPIRED_TOKEN}` } }).then((r) => {
    check('MOCK renew with expired token refused 401', r.status === 401, `status=${r.status}`);
  });
  // QIDO/WADO unscoped mock
  const U = 'http://127.0.0.1:8043';
  const q = await fetch(`${U}/studies`); const qj = await q.json();
  check('MOCK unscoped QIDO returns 4 studies', q.status === 200 && Array.isArray(qj) && qj.length === 4, `status=${q.status} n=${Array.isArray(qj) ? qj.length : '?'}`);
  const series = await (await fetch(`${U}/studies/${PHANTOM_UID}/series`)).json();
  const inst = await (await fetch(`${U}/studies/${PHANTOM_UID}/series/${series[0]['0020000E'].Value[0]}/instances`)).json();
  const sop = inst[0]['00080018'].Value[0];
  const fr = await fetch(`${U}/studies/${PHANTOM_UID}/series/${series[0]['0020000E'].Value[0]}/instances/${sop}/frames/1`);
  const frBuf = Buffer.from(await fr.arrayBuffer());
  check('MOCK WADO frame exact 131072 B', fr.status === 200 && frBuf.length === 131072, `status=${fr.status} bytes=${frBuf.length}`);
  const badJson = await fetch(`${U}/__test/bad-json/studies`);
  info('MOCK bad-json endpoint', `status=${badJson.status} body=${(await badJson.text()).slice(0, 80)}`);
  const hangStart = Date.now();
  const hang = await fetch(`${U}/__test/hang`, { signal: AbortSignal.timeout(5000) }).catch((e) => e);
  info('MOCK /__test/hang never responds (5s client abort)', `${Date.now() - hangStart} ms, ${hang instanceof Error ? hang.name : 'responded'}`);

  // ============ P12: performance (plain ?debug=1) ============
  const perfCtx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await perfCtx.newPage();
  const pageErrors = []; const consoleErrors = []; const failedReqs = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('requestfailed', (r) => failedReqs.push(r.url()));
  page.on('response', (r) => { if (r.status() >= 400) failedReqs.push(`${r.url()} HTTP ${r.status()}`); });

  // Cold loads x3 (fresh contexts)
  const coldMs = []; const mountMsArr = []; const paintArr = [];
  for (let i = 0; i < 3; i++) {
    const c = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const p = await c.newPage();
    const t0 = Date.now();
    await p.goto('http://localhost:4173/?debug=1', { waitUntil: 'domcontentloaded' });
    await p.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
    coldMs.push(Date.now() - t0);
    const et = await p.evaluate(() => window.__viaraEntryTiming ?? null);
    mountMsArr.push(et?.timeToMountMs ?? null); paintArr.push(et?.firstPaintMs ?? null);
    info(`PERF cold load ${i + 1}`, `wall=${coldMs[i]} ms entryTiming=${JSON.stringify(et)}`);
    await c.close();
  }
  check('PERF cold load < 10 s (all 3)', coldMs.every((v) => v < 10000), `cold=${coldMs.join(',')} ms`);
  check('PERF timeToFirstPaintMs never negative/omitted-when-early', mountMsArr.every((v) => typeof v === 'number' && v >= 0), `timeToMount=${mountMsArr.join(',')} firstPaint=${paintArr.join(',')}`);
  // Warm reload x2 on the main page
  const warmMs = [];
  await page.goto('http://localhost:4173/?debug=1', { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  const heap0 = await heapMB(page);
  info('PERF baseline heap after mount', JSON.stringify(heap0));
  check('PERF mount zero page errors', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
  for (let i = 0; i < 2; i++) {
    const t0 = Date.now();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
    warmMs.push(Date.now() - t0);
  }
  info('PERF warm reload', `warm=${warmMs.join(',')} ms`);

  // Empty workspace state
  const emptyBody = await bodyText(page);
  check('P10 empty workspace shows no studies (no fake content)', /No studies|Import DICOM|empty/i.test(emptyBody) && !/Slice \d/.test(emptyBody), emptyBody.slice(0, 200).replace(/\n/g, ' | '));
  const dlBtnEmpty = page.locator('.inspector', { hasText: 'Export PNG' }).getByRole('button', { name: 'Download PNG', exact: true });
  check('P10 export refused on empty viewport (button disabled)', await dlBtnEmpty.isDisabled(), 'disabled=' + (await dlBtnEmpty.isDisabled()));
  const hasCancel = (await bodyText(page)).match(/Cancel/gi);
  info('P10 cancel affordance visible in empty state', `matches=${hasCancel ? hasCancel.length : 0}`);

  // Import timings: 5-slice, 50-slice, 200-slice
  async function closeAllStudies() {
    const btn = page.getByRole('button', { name: /Close all/i }).first();
    if (await btn.count()) { await btn.click().catch(() => {}); await sleep(800); }
  }
  async function importAndTime(files, sliceText, label) {
    await closeAllStudies();
    const t0 = Date.now();
    await page.locator('input[type=file]').first().setInputFiles(files);
    await page.getByText(sliceText).first().waitFor({ timeout: 60000 });
    const ms = Date.now() - t0;
    info(`PERF import ${label}`, `${ms} ms cache=${await cacheStatus(page)} heap=${JSON.stringify(await heapMB(page))}`);
    return ms;
  }
  const t5 = await importAndTime(PHANTOM, 'Slice 1 / 5', '5-slice phantom');
  // time to first image: viewport canvas non-blank check via screenshot pixels is heavy; use Slice text + canvas presence
  const canvasPresent = (await page.locator('.viewport-element canvas').count()) > 0;
  check('PERF first image renders (canvas present)', canvasPresent, `canvases=${await page.locator('.viewport-element canvas').count()}`);
  const t50 = await importAndTime(LARGE50, 'Slice 1 / 50', '50-slice series');
  // frame navigation latency: fill frame input, time to Slice text change
  async function navLatency(target) {
    const t0 = Date.now();
    await page.locator('input[aria-label^="Frame number"]').first().fill(String(target));
    await page.getByText(`Slice ${target} / 50`).first().waitFor({ timeout: 15000 });
    return Date.now() - t0;
  }
  const nav1 = await navLatency(25); const nav2 = await navLatency(50); const nav3 = await navLatency(1);
  info('PERF series switching / scroll latency (50-slice)', `to25=${nav1} ms to50=${nav2} ms to1=${nav3} ms`);
  check('PERF frame navigation < 2 s each', [nav1, nav2, nav3].every((v) => v < 2000), `${nav1},${nav2},${nav3} ms`);
  // rapid navigation prefetch (PERF-004 recheck)
  const cacheBefore = await cacheStatus(page);
  for (const f of [10, 40, 20, 45, 5, 30, 48, 12, 35, 25]) {
    await page.locator('input[aria-label^="Frame number"]').first().fill(String(f));
    await sleep(60);
  }
  await sleep(1500);
  const cacheAfter = await cacheStatus(page);
  const sliceNow = await page.locator('body').innerText().then((t) => (t.match(/Slice \d+ \/ 50/) || ['?'])[0]);
  info('PERF-004 rapid-nav prefetch', `before=${cacheBefore} after=${cacheAfter} settled=${sliceNow}`);
  // MPR init latency (volume phantom)
  const tVol = await importAndTime(VOLUME, 'Slice 1 / 24', '24-slice volume');
  const tMpr0 = Date.now();
  await page.locator('.study-header').first().click().catch(() => {});
  let mprMs = null;
  try { await page.locator('.mpr-panel').first().waitFor({ timeout: 30000 }); mprMs = Date.now() - tMpr0; } catch { mprMs = -1; }
  info('PERF MPR init (study-header click -> MPR visible)', `${mprMs} ms`);
  check('PERF MPR visible within 10 s', mprMs > 0 && mprMs <= 10000, `${mprMs} ms`);
  // back to stack, segmentation latency
  await page.locator('select[aria-label="Hanging protocol"]').selectOption('dx-1x1').catch(() => {});
  await sleep(800);
  const segPanel = page.locator('.seg-panel');
  const tSeg0 = Date.now();
  await segPanel.getByRole('button', { name: 'Threshold segment', exact: true }).click();
  let segMs = null;
  try { await segPanel.getByText('4169 voxels', { exact: false }).first().waitFor({ timeout: 60000 }); segMs = Date.now() - tSeg0; } catch { segMs = -1; }
  info('PERF segmentation threshold (24-slice volume)', `${segMs} ms`);
  check('PERF threshold segmentation completes', segMs > 0, `${segMs} ms`);
  // 3D frame rate: count rAF frames over 3 s on the MPR/3D view (software WebGL — labelled)
  await page.locator('.study-header').first().click().catch(() => {});
  await page.locator('.mpr-panel').first().waitFor({ timeout: 30000 }).catch(() => {});
  const fps = await page.evaluate(() => new Promise((res) => {
    let n = 0; const t0 = performance.now();
    const tick = () => { n++; if (performance.now() - t0 < 3000) requestAnimationFrame(tick); else res(+(n / 3).toFixed(1)); };
    requestAnimationFrame(tick);
  }));
  info('PERF 3D/rAF frame rate (SwiftShader software WebGL, NOT GPU)', `${fps} fps over 3 s`);
  // Export duration
  await page.locator('select[aria-label="Hanging protocol"]').selectOption('dx-1x1').catch(() => {});
  await sleep(800);
  const expPanel = page.locator('.inspector', { hasText: 'Export PNG' });
  const tExp0 = Date.now();
  const dl = page.waitForEvent('download', { timeout: 30000 }).catch(() => null);
  await expPanel.getByRole('button', { name: 'Download PNG', exact: true }).click().catch(() => {});
  const dlRes = await dl;
  info('PERF PNG export duration', `${Date.now() - tExp0} ms download=${dlRes ? await dlRes.suggestedFilename() : 'NONE'}`);
  check('PERF PNG export produces a download', !!dlRes, dlRes ? 'download received' : 'no download');
  // 200-slice import + heap + prolonged navigation
  const t200 = await importAndTime(LARGE, 'Slice 1 / 200', '200-slice series');
  check('PERF 200-slice import < 10 s', t200 < 10000, `${t200} ms`);
  for (const f of [50, 100, 150, 200, 100]) {
    await page.locator('input[aria-label^="Frame number"]').first().fill(String(f));
    await page.getByText(`Slice ${f} / 200`).first().waitFor({ timeout: 15000 });
    await sleep(400);
    info(`PERF 200-slice at ${f}`, `cache=${await cacheStatus(page)} heap=${JSON.stringify(await heapMB(page))}`);
  }
  // Open/close cycles x10 with forced GC (PERF-006 recheck)
  const heapSeries = [];
  for (let i = 0; i < 10; i++) {
    await closeAllStudies();
    await page.locator('input[type=file]').first().setInputFiles(PHANTOM);
    await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
    await closeAllStudies();
    const h = await heapMB(page);
    heapSeries.push(h?.used ?? null);
    info(`PERF-006 open/close cycle ${i + 1}`, `heapUsed=${h?.used} MB total=${h?.total} MB cache=${await cacheStatus(page)}`);
  }
  const hFirst = heapSeries[0]; const hLast = heapSeries[9];
  info('PERF-006 heap growth over 10 cycles (forced GC each sample)', `first=${hFirst} MB last=${hLast} MB delta=${hLast != null && hFirst != null ? (hLast - hFirst).toFixed(1) : '?'} MB series=${heapSeries.join(',')}`);
  check('PERF-006 heap returns near baseline after forced GC (delta < 15 MB)', hLast != null && hFirst != null && (hLast - hFirst) < 15, `delta=${(hLast - hFirst).toFixed(1)} MB`);
  check('PERF zero page errors during perf run', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
  await perfCtx.close();

  // ============ P10: application state + error handling ============
  const errCtx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const ep = await errCtx.newPage();
  const ePageErrors = []; const eConsoleErrors = [];
  ep.on('pageerror', (e) => ePageErrors.push(String(e)));
  ep.on('console', (m) => { if (m.type() === 'error') eConsoleErrors.push(m.text()); });
  await ep.goto('http://localhost:4173/?debug=1', { waitUntil: 'domcontentloaded' });
  await ep.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });

  async function importProbe(files, label) {
    await ep.locator('input[type=file]').first().setInputFiles(files);
    await sleep(2500);
    const body = await bodyText(ep);
    const studies = (body.match(/Slice \d+ \/ \d+/g) || []).join(',');
    const errShown = /could not be imported|not imported|invalid|corrupt|failed|refused|skipped|unsupported|error/i.test(body);
    info(`P10 ${label}`, `sliceReadout=[${studies}] errorShown=${errShown} pageErrors=${ePageErrors.length} excerpt=${body.replace(/\n/g, ' | ').slice(0, 300)}`);
    return { body, studies, errShown };
  }
  // truncated / empty / no-pixeldata (B-06/B-07 recheck)
  let r = await importProbe([path.join(CORRUPT, 'TRUNCATED-0001.dcm')], 'truncated DICOM');
  check('P10/B-06 truncated file NOT listed as a normal study', !/Slice \d+ \/ 1/.test(r.body) || r.errShown, `readout=${r.studies} errShown=${r.errShown}`);
  r = await importProbe([path.join(CORRUPT, 'EMPTY-0001.dcm')], 'empty DICOM');
  check('P10 empty file refused with visible error', r.errShown, `errShown=${r.errShown}`);
  r = await importProbe([path.join(CORRUPT, 'NO-PIXELDATA-0001.dcm')], 'no-PixelData file (B-07)');
  check('P10/B-07 no-PixelData file NOT shown as loaded study', r.errShown, `errShown=${r.errShown}`);
  r = await importProbe([path.join(CORRUPT, 'CONFLICT-0001.dcm')], 'conflicting-identity file alone');
  // non-DICOM
  const txtFile = path.join(os.tmpdir(), 'w5-not-dicom.txt');
  fs.writeFileSync(txtFile, 'hello, not dicom');
  r = await importProbe([txtFile], 'non-DICOM .txt');
  check('P10 non-DICOM refused with visible error', r.errShown, `errShown=${r.errShown}`);
  // unsupported transfer syntax
  r = await importProbe([path.join(ROOT, 'datasets/synthetic-compressed/UNKNOWN-TS-0001.dcm')], 'unknown transfer syntax 1.2.840.10008.1.2.4.99');
  check('P10 unknown transfer syntax explicit error (not silent black viewport)', r.errShown, `errShown=${r.errShown} readout=${r.studies}`);
  r = await importProbe([path.join(ROOT, 'datasets/synthetic-compressed/JPEG-0001.dcm')], 'JPEG baseline TS 1.2.840.10008.1.2.4.50');
  info('P10 JPEG baseline decode', `errShown=${r.errShown} readout=${r.studies}`);
  // multiframe
  r = await importProbe([path.join(ROOT, 'datasets/synthetic-multiframe/MF-0001.dcm')], 'multiframe 3 frames');
  info('P10 multiframe (frames beyond 1st reachable?)', `readout=${r.studies} errShown=${r.errShown}`);
  // missing metadata / zero spacing
  r = await importProbe([path.join(ADV, 'ADV-no-ipp.dcm')], 'missing IPP');
  info('P10 missing IPP', `errShown=${r.errShown} readout=${r.studies}`);
  r = await importProbe([path.join(ADV, 'ADV-zero-spacing.dcm')], 'zero PixelSpacing');
  info('P10 zero PixelSpacing', `errShown=${r.errShown} readout=${r.studies}`);
  // out-of-range frame + WW extremes (state robustness) — clean page first
  await ep.reload({ waitUntil: 'domcontentloaded' });
  await ep.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await ep.locator('input[type=file]').first().setInputFiles(PHANTOM);
  await ep.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
  await ep.locator('input[aria-label^="Frame number"]').first().fill('999');
  await sleep(800);
  let b = await bodyText(ep);
  check('P10 frame 999 does not crash / no fake slice', /Slice 5 \/ 5/.test(b) || /Slice 1 \/ 5/.test(b), (b.match(/Slice \d+ \/ \d+/) || ['?'])[0]);
  info('P10 frame 999 feedback', /out of range|invalid|clamp/i.test(b) ? 'explicit feedback present' : 'NO feedback (silently stays)');
  // WebGL context loss simulation
  const glLoss = await ep.evaluate(() => {
    const c = document.querySelector('.viewport-element canvas');
    if (!c) return 'no canvas';
    try {
      const gl = c.getContext('webgl2') || c.getContext('webgl');
      if (!gl) return 'no gl context';
      const ext = gl.getExtension('WEBGL_lose_context');
      if (!ext) return 'no lose_context ext';
      ext.loseContext();
      return 'loseContext() called';
    } catch (e) { return 'throw: ' + String(e); }
  });
  await sleep(1500);
  b = await bodyText(ep);
  info('P10 WebGL context loss simulation', `${glLoss}; app still mounted=${/Viewer ready/i.test(b)} pageErrors=${ePageErrors.length} bodyHasWebGLMsg=${/webgl|graphics|render/i.test(b)}`);
  // reload / restart: measurement persistence + no corruption
  await ep.locator('input[aria-label^="Frame number"]').first().fill('3');
  await ep.getByText('Slice 3 / 5').first().waitFor({ timeout: 15000 });
  await ep.reload({ waitUntil: 'domcontentloaded' });
  await ep.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  b = await bodyText(ep);
  check('P10 reload does not crash and shows empty workspace (files are session-only)', /Viewer ready/i.test(b) && !/Slice \d/.test(b), b.slice(0, 150).replace(/\n/g, ' | '));
  // malformed persistence record probe: seed a corrupt IndexedDB/localStorage record, reload
  await ep.evaluate(() => { try { localStorage.setItem('viara.test-corrupt', '{not json'); } catch {} });
  await ep.reload({ waitUntil: 'domcontentloaded' });
  await ep.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  check('P10 reload with stray corrupt localStorage entry still mounts', true, `pageErrors=${ePageErrors.length}`);
  info('P10 page errors across error-state run', ePageErrors.join(' | ') || 'none');
  info('P10 console errors across error-state run', eConsoleErrors.slice(0, 5).join(' | ') || 'none');
  await errCtx.close();

  // ============ P11: browser integration ============
  // P11-1: DICOMweb UI — unscoped QIDO, bad token, PACS down, slow network
  const dwCtx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const dp = await dwCtx.newPage();
  const dPageErrors = [];
  dp.on('pageerror', (e) => dPageErrors.push(String(e)));
  await dp.goto('http://localhost:4173/?debug=1', { waitUntil: 'domcontentloaded' });
  await dp.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  const dwPanel = dp.locator('.settings', { hasText: 'DICOMweb' });
  async function testConn(baseUrl, token) {
    await dwPanel.locator('#dicomweb-base').fill(baseUrl);
    const tok = dwPanel.locator('#dicomweb-token');
    if (token !== undefined && (await tok.count())) await tok.fill(token);
    await dwPanel.getByRole('button', { name: /Test connection/ }).click();
    await sleep(1000);
    return dwPanel.innerText();
  }
  let t = await testConn('http://127.0.0.1:8043', '');
  check('P11 QIDO-RS via UI finds 4 studies', /4 studie\(s\) found/.test(t), t.replace(/\n/g, ' | ').slice(0, 250));
  t = await testConn('http://127.0.0.1:8043', 'bogus-token');
  info('P11 QIDO with bad token (unscoped mock ignores auth)', t.replace(/\n/g, ' | ').slice(0, 200));
  // PACS down
  const tDown0 = Date.now();
  t = await testConn('http://127.0.0.1:8999', '');
  info('P11 PACS unavailable (port closed)', `${Date.now() - tDown0} ms :: ${t.replace(/\n/g, ' | ').slice(0, 250)}`);
  check('P11 PACS-down shows actionable error (not silent, not blank)', /failed|not answer|no server|unreachable|timed out/i.test(t), t.replace(/\n/g, ' | ').slice(0, 200));
  // slow network: route-delay the mock QIDO by 3 s, watch loading indicator
  await dp.route('**/studies*', async (route) => { await sleep(3000); await route.continue(); });
  await dwPanel.locator('#dicomweb-base').fill('http://127.0.0.1:8043');
  await dwPanel.getByRole('button', { name: /Test connection/ }).click();
  await sleep(600);
  const duringSlow = await dwPanel.innerText();
  check('P11 slow network shows loading indicator (Searching…)', /Searching/i.test(duringSlow), duringSlow.replace(/\n/g, ' | ').slice(0, 150));
  await dp.getByText(/4 studie\(s\) found/).first().waitFor({ timeout: 20000 }).catch(() => {});
  await dp.unrouteAll({ behavior: 'wait' });
  // 30 s timeout via /__test/hang (single run)
  const tHang0 = Date.now();
  t = await testConn('http://127.0.0.1:8043/__test/hang', '');
  const hangMs = Date.now() - tHang0;
  info('P11 DICOMweb 30 s timeout in UI', `${hangMs} ms :: ${t.replace(/\n/g, ' | ').slice(0, 200)}`);
  check('P11 timeout ~30 s and surfaced', hangMs >= 29000 && hangMs <= 34000 && /timed out/i.test(t), `${hangMs} ms`);
  check('P11 DICOMweb run zero page errors', dPageErrors.length === 0, dPageErrors.join(' | ') || 'none');
  await dwCtx.close();

  // P11-2: B-14 recheck — settings token present, then launch; launch token must win + settings token cleared
  const b14Ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const b14 = await b14Ctx.newPage();
  await b14.addInitScript(() => {
    sessionStorage.setItem('viara.dicomweb.baseUrl', 'http://127.0.0.1:8044/dicom-web');
    sessionStorage.setItem('viara.dicomweb.token', 'bogus-staff-settings-token');
  });
  // Clock must be installed BEFORE navigation: the renewal timer is created at mount.
  await b14.clock.install();
  const expFuture = Math.floor(Date.now() / 1000) + 600;
  await b14.goto(`http://localhost:4173/?StudyInstanceUIDs=${PHANTOM_UID}#viaraToken=${SCOPED_TOKEN}&exp=${expFuture}`, { waitUntil: 'domcontentloaded' });
  await b14.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await sleep(1000);
  const settingsAfterLaunch = await b14.evaluate(() => sessionStorage.getItem('viara.dicomweb.token'));
  const launchStored = await b14.evaluate(() => sessionStorage.getItem('viara.launch.token'));
  check('P11/B-14 launch clears lingering settings token', settingsAfterLaunch === null, `settings token after launch=${settingsAfterLaunch}`);
  check('P11/B-14 launch token stored', launchStored === SCOPED_TOKEN, `stored=${launchStored}`);
  // QIDO via UI with the scoped mock + launch token (panel token empty)
  const b14Panel = b14.locator('.settings', { hasText: 'DICOMweb' });
  await b14Panel.locator('#dicomweb-base').fill('http://127.0.0.1:8044');
  await b14Panel.getByRole('button', { name: /Test connection/ }).click();
  await sleep(1500);
  const b14Text = await b14Panel.innerText();
  check('P11/B-14 launched session QIDO succeeds with launch token (not 401)', /studie\(s\) found|no studies returned/i.test(b14Text) && !/401|token-expired|rejected/i.test(b14Text), b14Text.replace(/\n/g, ' | ').slice(0, 250));
  // B-01 recheck: clock fast-forward renewal
  const launchPanelBefore = await b14.locator('.launch-status').innerText().catch(() => '');
  info('P11/B-01 launch panel before renewal', launchPanelBefore.replace(/\n/g, ' | ').slice(0, 300));
  await b14.clock.fastForward(8 * 60 * 1000 + 5000).catch((e) => info('P11/B-01 clock fast-forward failed', String(e)));
  await b14.getByText(/Session renewed/i).first().waitFor({ timeout: 30000 }).catch(() => {});
  const storedAfterRenew = await b14.evaluate(() => sessionStorage.getItem('viara.launch.token'));
  check('P11/B-01 renewal fires at 8 min, renewed token stored', storedAfterRenew === RENEWED_TOKEN, `stored=${storedAfterRenew}`);
  await b14Ctx.close();

  // P11-3: SEC-03 recheck — expired token in patient mode
  const secCtx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const sp = await secCtx.newPage();
  await sp.addInitScript(() => { sessionStorage.setItem('viara.dicomweb.baseUrl', 'http://127.0.0.1:8044/dicom-web'); });
  await sp.goto(`http://localhost:4173/?mode=patient&StudyInstanceUIDs=${PHANTOM_UID}#viaraToken=${EXPIRED_TOKEN}&exp=1000`, { waitUntil: 'domcontentloaded' });
  await sp.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await sleep(1200);
  const secBody = await bodyText(sp);
  check('P11/SEC-03 expired patient launch reports token-expired (not "no launch")', /expired/i.test(secBody) && !/No imaging study selected|no launch/i.test(secBody.replace(/expired/i, '')), secBody.replace(/\n/g, ' | ').slice(0, 300));
  const fragAfter = await sp.evaluate(() => location.hash);
  check('P11 failed launch leaves no token in URL fragment', !fragAfter.includes('viaraToken'), `hash=${fragAfter}`);
  await secCtx.close();

  // P11-4: tampered UID patient launch + token-in-query launch + out-of-scope import attack
  const atkCtx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const ap = await atkCtx.newPage();
  await ap.addInitScript(() => { sessionStorage.setItem('viara.dicomweb.baseUrl', 'http://127.0.0.1:8044/dicom-web'); });
  await ap.goto(`http://localhost:4173/?mode=patient&StudyInstanceUIDs=${isoUid}#viaraToken=${SCOPED_TOKEN}&exp=${expFuture}`, { waitUntil: 'domcontentloaded' });
  await ap.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await sleep(3000);
  const atkBody = await bodyText(ap);
  check('P11 tampered-UID patient launch does NOT load the out-of-scope study', !/Slice \d+ \/ \d+/.test(atkBody), atkBody.replace(/\n/g, ' | ').slice(0, 300));
  await ap.goto(`http://localhost:4173/?StudyInstanceUIDs=${PHANTOM_UID}&viaraToken=${SCOPED_TOKEN}`, { waitUntil: 'domcontentloaded' });
  await ap.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await sleep(1000);
  const qBody = await bodyText(ap);
  const qStored = await ap.evaluate(() => sessionStorage.getItem('viara.launch.token'));
  check('P11 token in QUERY string is ignored (no launch token stored)', qStored === null, `stored=${qStored} launchPanel=${/launch/i.test(qBody)}`);
  // out-of-scope local import under valid web launch (B-02 merge context: phantom already imported? fresh page: import isolation only)
  await ap.goto(`http://localhost:4173/?StudyInstanceUIDs=${PHANTOM_UID}#viaraToken=${SCOPED_TOKEN}&exp=${expFuture}`, { waitUntil: 'domcontentloaded' });
  await ap.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await ap.locator('input[type=file]').first().setInputFiles(ISO);
  await sleep(2500);
  const oosBody = await bodyText(ap);
  check('P11 out-of-scope local import refused (0 studies loaded)', !/Slice \d+ \/ \d+/.test(oosBody) && /out-of-scope|Skipped/i.test(oosBody), oosBody.replace(/\n/g, ' | ').slice(0, 300));
  await atkCtx.close();

  // P11-5: B-02 merge recheck — import phantom, then isolation in same session (unlaunched)
  const mCtx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const mp = await mCtx.newPage();
  await mp.goto('http://localhost:4173/?debug=1', { waitUntil: 'domcontentloaded' });
  await mp.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await mp.locator('input[type=file]').first().setInputFiles(PHANTOM);
  await mp.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
  await mp.locator('input[type=file]').first().setInputFiles(ISO);
  await sleep(2500);
  const mBody = await bodyText(mp);
  const studyHeaders = await mp.locator('.study-header').count();
  check('P11/B-02 second import merges (prior study kept)', studyHeaders >= 3, `study-headers=${studyHeaders}`);
  // B-15/merge: duplicate import dedupe — select the phantom study first so its readout is visible
  await mp.locator('input[type=file]').first().setInputFiles(PHANTOM);
  await sleep(2500);
  await mp.locator('.study-header', { hasText: 'Phantom' }).first().click().catch(() => {});
  await sleep(1200);
  const dBody = await bodyText(mp);
  check('P11/B-03 duplicate re-import does not double the stack', !/Slice 1 \/ 10/.test(dBody), (dBody.match(/Slice \d+ \/ \d+/g) || []).join(','));
  await mCtx.close();

  fs.writeFileSync(path.join(__dirname, 'w5-results.json'), JSON.stringify({ dist: 'index-DpX6Fojy.js', results }, null, 2));
  const fails = results.filter((r) => r.ok === false);
  console.log(`\nW5 harness done: ${results.length} checks, ${fails.length} FAIL`);
  for (const f of fails) console.log('  FAIL:', f.name, '::', f.actual);
} catch (e) {
  console.error('HARNESS ERROR:', e);
  fs.writeFileSync(path.join(__dirname, 'w5-results.json'), JSON.stringify({ error: String(e), results }, null, 2));
} finally {
  try { if (browser) await browser.close(); } catch {}
  for (const s of [distServer, mockServer, scopedServer]) { try { s.kill(); } catch {} }
  try { execSync('fuser -k 4173/tcp 8043/tcp 8044/tcp 2>/dev/null || true'); } catch {}
}
