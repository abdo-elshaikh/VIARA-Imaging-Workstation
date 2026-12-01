#!/usr/bin/env node
// Independent audit harness — Workstream D (PERF). NOT part of the app.
// Serves apps/viewer/dist on :4173, mock DICOMweb on :8043 (unscoped, standalone
// script) + scoped mock on :8044 (imported startMockDicomwebServer), drives the
// real UI in headless Chromium (Chrome for Testing, SwiftShader).
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { startMockDicomwebServer } from '../../../apps/viewer/tests/mock-dicomweb-server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../..');
const DIST = path.join(ROOT, 'apps/viewer/dist');
const OUT = path.join(ROOT, 'docs/validation/independent-audit/audit-d-results.json');
const SHOT = path.join(ROOT, 'docs/validation/independent-audit/audit-d-screenshots');
fs.mkdirSync(SHOT, { recursive: true });
const log = [];
function rec(id, ok, actual) { log.push({ id, ok: !!ok, actual: String(actual ?? '') }); console.log(`${ok ? 'PASS' : 'FAIL'} ${id} :: ${actual ?? ''}`); }
function note(id, actual) { log.push({ id, ok: null, actual: String(actual ?? '') }); console.log(`NOTE ${id} :: ${actual ?? ''}`); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function startServer(cmd, args, cwd) { const c = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] }); c.stdout.on('data', () => {}); c.stderr.on('data', () => {}); return c; }
async function waitForHttp(url, tries = 40) { for (let i = 0; i < tries; i++) { try { const r = await fetch(url); if (r.ok) return true; } catch {} await sleep(500); } return false; }
function findChromium() { const c = [path.join(os.homedir(), '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome'), path.join(os.homedir(), '.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell')]; return c.find((p) => fs.existsSync(p)); }
const files = (dir, prefix, n) => Array.from({ length: n }, (_, i) => path.join(ROOT, dir, `${prefix}${String(i + 1).padStart(4, '0')}.dcm`));
const PHANTOM = [1, 2, 3, 4, 5].map((n) => path.join(ROOT, 'datasets/synthetic-ct-phantom', `IM-000${n}.dcm`));
const LARGE = files('datasets/synthetic-large-series', 'LARGE-', 200);
const VOLUME = files('datasets/synthetic-volume-phantom', 'VOL-', 24);
const ISO_A = [1, 2].map((n) => path.join(ROOT, 'datasets/synthetic-isolation', `ISO-A-000${n}.dcm`));
const ISO_B = [1, 2].map((n) => path.join(ROOT, 'datasets/synthetic-isolation', `ISO-B-000${n}.dcm`));
const PHANTOM_UID = '1.2.826.0.1.3680043.8.498.38038141909108577931230305512492347028';
const ISO_A_UID = '1.2.826.0.1.3680043.8.498.63670198670743084921363012413450714471';
const ISO_B_UID = '1.2.826.0.1.3680043.8.498.25973082036611962513080466720512983444';
const b64url = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const fakeJwt = (exp) => `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ exp, iat: exp - 600, scope: 'pacs-viewer' })}.fakesig`;

try { execSync('fuser -k 4181/tcp 8051/tcp 8052/tcp 2>/dev/null || true'); } catch {}
await sleep(500);
const distServer = startServer('python3', ['-m', 'http.server', '4181', '--directory', DIST], ROOT);
const mockServer = startServer('node', [path.join(ROOT, 'apps/viewer/tests/mock-dicomweb-server.mjs'), '8051'], ROOT);
const scoped = await startMockDicomwebServer(8052, { scopedToken: 'mock-scoped-token', scopedStudyUIDs: [PHANTOM_UID], expiredToken: 'mock-expired-token', renewedToken: 'mock-renewed-token' });
let browser;
const mem = async (page) => page.evaluate(() => { const m = performance.memory; return m ? { usedMB: +(m.usedJSHeapSize / 1048576).toFixed(1), totalMB: +(m.totalJSHeapSize / 1048576).toFixed(1), limitMB: +(m.jsHeapSizeLimit / 1048576).toFixed(1) } : null; });
const cacheText = async (page) => { try { return (await page.locator('.cache-status').innerText()).trim(); } catch { return '(no .cache-status)'; } };
const sliceText = async (page) => { try { return (await page.locator('.viewport-column').first().getByText(/Slice \d+ \/ \d+/).innerText()); } catch { return '(no slice text)'; } };
const gotoSlice = async (page, n, timeout = 30000) => { await page.locator('.viewport-column').nth(0).getByLabel(/Frame number/).fill(String(n)); await page.getByText(new RegExp(`Slice ${n} /`)).first().waitFor({ timeout }); };
try {
  if (!(await waitForHttp('http://localhost:4181/'))) throw new Error('dist server down');
  if (!(await waitForHttp('http://localhost:8051/studies'))) throw new Error('mock 8051 down');
  if (!(await waitForHttp('http://localhost:8052/studies', 5))) note('DICOMWEB-scoped-mock-up', 'scoped mock on 8052 did not answer bare /studies (expected: scoped mode 401s bare browse — checking via fetch below)');
  const navStart = Date.now();
  browser = await chromium.launch({ executablePath: findChromium(), args: ['--no-sandbox', '--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader'] });
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  const pageErrors = [], failedRequests = [], consoleErrors = [], requestsAfterClose = [];
  let closeArmed = false;
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('requestfailed', (r) => failedRequests.push(`${r.url()} ${r.failure()?.errorText ?? ''}`));
  page.on('response', (r) => { if (r.status() >= 400) failedRequests.push(`${r.url()} HTTP ${r.status()}`); });
  page.on('request', (r) => { if (closeArmed) requestsAfterClose.push(r.url()); });

  // --- 1. Mount / first paint (3 cold loads, fresh contexts) ---
  const mounts = [];
  for (let i = 0; i < 3; i++) {
    const ctx2 = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const p2 = await ctx2.newPage();
    const t0 = Date.now();
    await p2.goto('http://localhost:4181/', { waitUntil: 'domcontentloaded' });
    await p2.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
    const wallToReady = Date.now() - t0;
    const timing = await p2.evaluate(() => ({ entry: window.__viaraEntryTiming ?? null, nav: performance.getEntriesByType('navigation')[0] ? { domContentLoaded: performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd, load: performance.getEntriesByType('navigation')[0].loadEventEnd, transfer: performance.getEntriesByType('navigation')[0].transferSize } : null, paints: performance.getEntriesByType('paint').map((e) => ({ name: e.name, start: +e.startTime.toFixed(1) })), mem: performance.memory ? { usedMB: +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) } : null }));
    mounts.push({ wallToReady, ...timing });
    await ctx2.close();
  }
  note('PERF-mount-3runs', JSON.stringify(mounts));
  rec('PERF-mount-ready-under-30s', mounts.every((m) => m.wallToReady < 30000), mounts.map((m) => m.wallToReady).join(',') + ' ms wall to Viewer ready');
  rec('PERF-entry-timing-present', mounts.every((m) => m.entry && typeof m.entry.timeToMountMs === 'number'), JSON.stringify(mounts.map((m) => m.entry)));
  note('PERF-first-paint-claim-check', 'claimed firstPaint 92-144ms (modes note: moduleInit 381-428, timeToMount 547-672); my runs: ' + mounts.map((m) => `fp=${m.entry?.firstPaintMs} mount=${m.entry?.timeToMountMs} init=${m.entry?.moduleInitMs}`).join(' | '));

  await page.goto('http://localhost:4181/', { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  const baseMem = await mem(page);
  note('PERF-baseline-memory', `post-mount performance.memory=${JSON.stringify(baseMem)} cache=${await cacheText(page)} pageErrors=${pageErrors.length} consoleErrors=${JSON.stringify(consoleErrors)} failedReq=${JSON.stringify(failedRequests)}`);

  // --- 2. 5-slice phantom import ---
  let t = Date.now();
  await page.locator('input[type=file]').first().setInputFiles(PHANTOM);
  await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
  const phantomMs = Date.now() - t;
  note('PERF-phantom-5slice-import', `${phantomMs} ms, cache=${await cacheText(page)}, mem=${JSON.stringify(await mem(page))}`);

  // --- 3. 200-slice import + cache at slices ---
  t = Date.now();
  await page.locator('input[type=file]').first().setInputFiles(LARGE);
  await page.getByText('Slice 1 / 200').first().waitFor({ timeout: 60000 });
  const largeMs = Date.now() - t;
  note('PERF-large-200-import', `${largeMs} ms (claimed 1366 ms) cache-after-import=${await cacheText(page)} mem=${JSON.stringify(await mem(page))}`);
  rec('PERF-large-import-under-60s', largeMs <= 60000, `${largeMs} ms`);
  const cacheSeries = {};
  for (const n of [50, 100, 150, 200]) {
    t = Date.now();
    await gotoSlice(page, n);
    const settleMs = Date.now() - t;
    await sleep(1500);
    cacheSeries[n] = { settleMs, cache: await cacheText(page), mem: await mem(page), slice: await sliceText(page) };
    note(`PERF-cache-slice-${n}`, JSON.stringify(cacheSeries[n]));
  }
  rec('PERF-cache-at-100-gte-3', /· (\d+) images/.test(cacheSeries[100].cache) && parseInt(cacheSeries[100].cache.match(/· (\d+) images/)[1]) >= 3, cacheSeries[100].cache);
  // prefetch near end: slice 200 should prefetch nothing forward
  note('PERF-prefetch-end', `slice200 cache=${cacheSeries[200].cache} (forward prefetch must stop at end)`);
  // navigate back: slice 199 then 100, check backward prefetch
  await gotoSlice(page, 199); await sleep(1500); note('PERF-cache-199', await cacheText(page));
  await gotoSlice(page, 100); await sleep(1500); note('PERF-cache-back-to-100', await cacheText(page));

  // --- 4. Rapid navigation ---
  t = Date.now();
  const frameInput = page.locator('.viewport-column').nth(0).getByLabel(/Frame number/);
  for (const n of [10, 60, 120, 180, 30, 90, 150, 200, 5, 77]) { await frameInput.fill(String(n)); }
  await page.getByText('Slice 77 / 200').first().waitFor({ timeout: 30000 });
  const rapidMs = Date.now() - t;
  await sleep(800);
  note('PERF-rapid-nav-10fills', `settled on ${await sliceText(page)} in ${rapidMs} ms after 10 rapid fills ending 77; cache=${await cacheText(page)}`);
  rec('PERF-rapid-nav-settles-last', (await sliceText(page)).includes('77 / 200'), await sliceText(page));
  // rapid wheel-like: 5 fills in <100ms apart via evaluate? fills above are already sequential; also test jump 77->1->200
  await gotoSlice(page, 1); await gotoSlice(page, 200); await sleep(1200);
  note('PERF-rapid-1-to-200', `slice=${await sliceText(page)} cache=${await cacheText(page)}`);

  // --- 5. Memory / close ---
  await gotoSlice(page, 100); await sleep(1500);
  const memBeforeClose = await mem(page); const cacheBeforeClose = await cacheText(page);
  note('PERF-mem-before-close', `mem=${JSON.stringify(memBeforeClose)} cache=${cacheBeforeClose}`);
  closeArmed = true; requestsAfterClose.length = 0;
  t = Date.now();
  await page.getByRole('button', { name: 'Close study', exact: true }).click();
  await sleep(200);
  const close0 = { cache: await cacheText(page), mem: await mem(page), bodyHasSlice: await page.locator('text=/Slice \\d+ \\/ 200/').count() };
  await sleep(5000);
  const close5 = { cache: await cacheText(page), mem: await mem(page) };
  await sleep(25000);
  const close30 = { cache: await cacheText(page), mem: await mem(page), requestsAfterClose: requestsAfterClose.length };
  note('PERF-close-0s', JSON.stringify(close0));
  note('PERF-close-5s', JSON.stringify(close5));
  note('PERF-close-30s', JSON.stringify(close30));
  rec('PERF-close-clears-cache-status', close0.cache.includes('0 images') || close0.cache.includes('· 0 images'), close0.cache);
  rec('PERF-close-no-slice-text', close0.bodyHasSlice === 0, `slice-text count=${close0.bodyHasSlice}`);
  // reload: leaked state?
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await sleep(1000);
  const afterReload = { body: (await page.locator('body').innerText()).slice(0, 400).replace(/\n/g, ' | '), cache: await cacheText(page), mem: await mem(page), studies: await page.locator('.study-header').count() };
  note('PERF-reload-after-close', JSON.stringify(afterReload));
  rec('PERF-reload-no-leaked-study', afterReload.studies === 0, `study-headers=${afterReload.studies}`);

  // --- 6. Adversarial: empty / bad import ---
  fs.mkdirSync(path.join(ROOT, 'docs/validation/independent-audit'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'docs/validation/independent-audit/not-dicom.txt'), 'hello, not dicom');
  fs.writeFileSync(path.join(ROOT, 'docs/validation/independent-audit/empty.dcm'), Buffer.alloc(0));
  t = Date.now();
  await page.locator('input[type=file]').first().setInputFiles([path.join(ROOT, 'docs/validation/independent-audit/not-dicom.txt'), path.join(ROOT, 'docs/validation/independent-audit/empty.dcm')]);
  await sleep(3000);
  const badBody = (await page.locator('body').innerText()).replace(/\n/g, ' | ').slice(0, 600);
  note('ADV-empty-bad-import', `after 3s: pageErrors=${JSON.stringify(pageErrors)} body~ ${badBody}`);
  await page.screenshot({ path: `${SHOT}/adv-bad-import.png` });
  rec('ADV-bad-import-no-crash', pageErrors.length === 0, `pageErrors=${JSON.stringify(pageErrors)}`);

  // --- 7. Rapid open/close 10x (phantom) ---
  const cycles = [];
  for (let i = 0; i < 10; i++) {
    t = Date.now();
    await page.locator('input[type=file]').first().setInputFiles(PHANTOM);
    await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
    const imp = Date.now() - t;
    await page.getByRole('button', { name: 'Close study', exact: true }).click();
    await sleep(300);
    cycles.push({ i: i + 1, importMs: imp, cache: await cacheText(page), sliceGone: (await page.locator('text=/Slice \\d+ \\/ 5/').count()) === 0 });
  }
  note('ADV-open-close-10x', JSON.stringify(cycles) + ` mem-end=${JSON.stringify(await mem(page))} pageErrors=${JSON.stringify(pageErrors)}`);
  rec('ADV-open-close-10x-all-settle', cycles.every((c) => c.sliceGone), cycles.map((c) => c.sliceGone).join(','));

  // --- 8. Reload mid-measurement: draw distance on phantom, reload ---
  await page.locator('input[type=file]').first().setInputFiles(PHANTOM);
  await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
  await page.locator('input[aria-label^="Frame number"]').first().fill('3');
  await page.getByText('Slice 3 / 5').first().waitFor({ timeout: 15000 });
  await sleep(800);
  const vpBox = await page.locator('.viewport-element').first().boundingBox();
  await page.getByRole('button', { name: 'Measure', exact: true }).click();
  await page.mouse.click(vpBox.x + vpBox.width * 0.35, vpBox.y + vpBox.height * 0.4);
  await page.mouse.click(vpBox.x + vpBox.width * 0.65, vpBox.y + vpBox.height * 0.4);
  await sleep(600);
  const readoutBefore = await page.locator('.measure-readout').first().innerText().catch(() => '(no readout)');
  const panelBefore = await page.locator('body').innerText().then((s) => s.includes('mm') ? 'panel mentions mm' : 'no mm in body');
  note('ADV-measure-before-reload', `readout=${readoutBefore.trim()} | ${panelBefore}`);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await sleep(1200);
  const bodyAfterReload = await page.locator('body').innerText();
  note('ADV-measure-after-reload-no-reimport', `measurement visible without re-import? ${/50\.0 mm|mm/.test(bodyAfterReload)} | studies=${await page.locator('.study-header').count()} | excerpt=${bodyAfterReload.replace(/\n/g, ' | ').slice(0, 400)}`);
  // re-import same study: does the measurement resurrect?
  await page.locator('input[type=file]').first().setInputFiles(PHANTOM);
  await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
  await sleep(1200);
  const bodyAfterReimport = await page.locator('body').innerText();
  note('ADV-measure-after-reimport', `measurement resurrects on re-import? excerpt=${bodyAfterReimport.replace(/\n/g, ' | ').slice(0, 500)}`);
  await page.screenshot({ path: `${SHOT}/adv-measure-reimport.png` });

  // --- 9. Duplicate import of same file twice ---
  await page.locator('input[type=file]').first().setInputFiles([...PHANTOM, ...PHANTOM]);
  await sleep(2500);
  const dupBody = await page.locator('body').innerText();
  note('ADV-duplicate-import', `studies=${await page.locator('.study-header').count()} slice=${await sliceText(page)} cache=${await cacheText(page)} body-has-duplicate-warning=${/duplicate/i.test(dupBody)}`);
  await page.screenshot({ path: `${SHOT}/adv-duplicate.png` });

  // --- 10. Scroll beyond last slice + WW extremes ---
  await gotoSlice(page, 5);
  await page.locator('input[aria-label^="Frame number"]').first().fill('999');
  await sleep(1200);
  note('ADV-slice-999', `slice=${await sliceText(page)} (expect clamp/stay at 5/5 or explicit refusal, not crash) pageErrors=${JSON.stringify(pageErrors)}`);
  await page.locator('input[aria-label^="Frame number"]').first().fill('0');
  await sleep(1200);
  note('ADV-slice-0', `slice=${await sliceText(page)} pageErrors=${JSON.stringify(pageErrors)}`);
  // WW extremes via toolbar inputs (label WW then WL)
  const wwInput = page.locator('label', { hasText: 'WW' }).locator('input').first();
  await wwInput.fill('1'); await sleep(600);
  note('ADV-WW-1', `no crash; slice=${await sliceText(page)} pageErrors=${JSON.stringify(pageErrors)}`);
  await page.screenshot({ path: `${SHOT}/adv-ww1.png` });
  await wwInput.fill('100000'); await sleep(600);
  note('ADV-WW-100000', `no crash; slice=${await sliceText(page)} pageErrors=${JSON.stringify(pageErrors)}`);
  await page.screenshot({ path: `${SHOT}/adv-ww100000.png` });
  await wwInput.fill('400'); await sleep(400);

  // --- 11. DICOMweb via real UI (unscoped mock :8043) ---
  await page.locator('#dicomweb-base').fill('http://127.0.0.1:8051');
  await page.locator('#dicomweb-token').fill('');
  await page.getByRole('button', { name: /Test connection/ }).click();
  await sleep(2500);
  const dw1 = await page.locator('.inspector, body').first().innerText().then((s) => s);
  const dwPanel = await page.locator('text=/DICOMweb/').first().locator('xpath=ancestor::div[1]').innerText().catch(() => '');
  note('DICOMWEB-ui-qido-8043', `panel excerpt: ${dwPanel.replace(/\n/g, ' | ').slice(0, 500)}`);
  rec('DICOMWEB-ui-qido-lists-studies', /Phantom|4 studies|found 4/i.test(dwPanel + dw1), dwPanel.replace(/\n/g, ' | ').slice(0, 300));
  // bad token sentinel on unscoped mock
  await page.locator('#dicomweb-token').fill('bad-token');
  await page.getByRole('button', { name: /Test connection/ }).click();
  await sleep(2500);
  const dwBad = await page.locator('text=/DICOMweb/').first().locator('xpath=ancestor::div[1]').innerText().catch(() => '');
  note('DICOMWEB-ui-bad-token-401', dwBad.replace(/\n/g, ' | ').slice(0, 400));
  rec('DICOMWEB-ui-bad-token-error-shown', /401|expired|rejected|failed/i.test(dwBad), dwBad.replace(/\n/g, ' | ').slice(0, 200));

  // --- 12. DICOMweb direct (page fetch) vs scoped mock :8044 + /hang timeout ---
  const dwDirect = await page.evaluate(async () => {
    const out = {};
    const get = async (url, token) => { const r = await fetch(url, token ? { headers: { Authorization: `Bearer ${token}` } } : {}); const t = await r.text(); return { status: r.status, headers: { scoped: r.headers.get('X-VIARA-DICOMweb-Scoped') }, body: t.slice(0, 300) }; };
    out.noToken = await get('http://127.0.0.1:8052/studies');
    out.wrongToken = await get('http://127.0.0.1:8052/studies', 'wrong');
    out.expiredToken = await get('http://127.0.0.1:8052/studies', 'mock-expired-token');
    out.scopedOk = await get('http://127.0.0.1:8052/studies?StudyInstanceUID=1.2.826.0.1.3680043.8.498.38038141909108577931230305512492347028', 'mock-scoped-token');
    out.scopedOut = await get('http://127.0.0.1:8052/studies?StudyInstanceUID=1.2.826.0.1.3680043.8.498.63670198670743084921363012413450714471', 'mock-scoped-token');
    out.seriesOk = await get('http://127.0.0.1:8052/studies/1.2.826.0.1.3680043.8.498.38038141909108577931230305512492347028/series', 'mock-scoped-token');
    out.seriesOut = await get('http://127.0.0.1:8052/studies/1.2.826.0.1.3680043.8.498.63670198670743084921363012413450714471/series', 'mock-scoped-token');
    // WADO frame: need a SOP UID from ground truth — use series list body to extract one
    try { const s = JSON.parse(out.seriesOk.body); const serUid = s[0]?.['0020000E']?.Value?.[0]; const inst = await get(`http://127.0.0.1:8052/studies/1.2.826.0.1.3680043.8.498.38038141909108577931230305512492347028/series/${serUid}/instances`, 'mock-scoped-token'); out.instances = { status: inst.status, body: inst.body.slice(0, 200) }; const ij = JSON.parse(inst.body); const sop = ij[0]?.['00080018']?.Value?.[0]; if (sop) { const fr = await fetch(`http://127.0.0.1:8052/studies/1.2.826.0.1.3680043.8.498.38038141909108577931230305512492347028/series/${serUid}/instances/${sop}/frames/1`, { headers: { Authorization: 'Bearer mock-scoped-token' } }); const buf = await fr.arrayBuffer(); out.wadoFrame = { status: fr.status, bytes: buf.byteLength, ct: fr.headers.get('content-type') }; } } catch (e) { out.instancesError = String(e); }
    // timeout: /hang with 3s AbortController (client default is 30s; direct fetch proves server hangs, client timeout is unit-tested not browser-observed here)
    try { const c = new AbortController(); const to = setTimeout(() => c.abort(), 3000); const t0 = Date.now(); await fetch('http://127.0.0.1:8051/__test/hang/studies', { signal: c.signal }); clearTimeout(to); out.hang = 'responded unexpectedly'; } catch (e) { out.hang = `aborted after ~3s as expected (${e.name})`; }
    return out;
  });
  note('DICOMWEB-direct-scoped-8044', JSON.stringify(dwDirect, null, 1));
  rec('DICOMWEB-scoped-no-token-401', dwDirect.noToken.status === 401, `status=${dwDirect.noToken.status}`);
  rec('DICOMWEB-scoped-out-403', dwDirect.scopedOut.status === 403, `status=${dwDirect.scopedOut.status}`);
  rec('DICOMWEB-scoped-in-200', dwDirect.scopedOk.status === 200, `status=${dwDirect.scopedOk.status} body~${dwDirect.scopedOk.body.slice(0, 120)}`);
  rec('DICOMWEB-wado-frame-bytes', dwDirect.wadoFrame && dwDirect.wadoFrame.status === 200 && dwDirect.wadoFrame.bytes > 0, JSON.stringify(dwDirect.wadoFrame));

  // --- 13. Launch: expired token + out-of-scope import ---
  const ctx3 = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const p3 = await ctx3.newPage();
  const errs3 = []; p3.on('pageerror', (e) => errs3.push(String(e)));
  const expiredJwt = fakeJwt(Math.floor(Date.now() / 1000) - 3600);
  await p3.goto(`http://localhost:4181/?StudyInstanceUIDs=${PHANTOM_UID}#viaraToken=${expiredJwt}`, { waitUntil: 'domcontentloaded' });
  await p3.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await sleep(1200);
  const expBody = await p3.locator('body').innerText();
  note('ADV-expired-launch', `url-after=${p3.url()} token-lingers-in-url=${p3.url().includes('viaraToken')} body~${expBody.replace(/\n/g, ' | ').slice(0, 400)} sessionToken=${await p3.evaluate(() => sessionStorage.getItem('viara.launch.token') ? 'PRESENT' : 'absent')}`);
  rec('ADV-expired-launch-refused', /expired/i.test(expBody), expBody.replace(/\n/g, ' | ').slice(0, 200));
  rec('ADV-expired-launch-no-token-in-url', !p3.url().includes('viaraToken'), p3.url());
  // valid launch, import a DIFFERENT study
  const ctx4 = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const p4 = await ctx4.newPage();
  const validJwt = fakeJwt(Math.floor(Date.now() / 1000) + 600);
  await p4.goto(`http://localhost:4181/?StudyInstanceUIDs=${PHANTOM_UID}#viaraToken=${validJwt}`, { waitUntil: 'domcontentloaded' });
  await p4.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await sleep(800);
  await p4.locator('input[type=file]').first().setInputFiles([...ISO_A, ...ISO_B]);
  await sleep(3000);
  const oosBody = await p4.locator('body').innerText();
  note('ADV-out-of-scope-import', `studies-shown=${await p4.locator('.study-header').count()} body~${oosBody.replace(/\n/g, ' | ').slice(0, 500)}`);
  rec('ADV-out-of-scope-import-refused-or-warned', /outside|out.of.scope|not.*scope|launched study/i.test(oosBody), oosBody.replace(/\n/g, ' | ').slice(0, 300));
  await p4.screenshot({ path: `${SHOT}/adv-out-of-scope.png` });
  await ctx3.close(); await ctx4.close();

  // --- 14. Patient mode refusal (UI visibility of unsupported) ---
  const ctx5 = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const p5 = await ctx5.newPage();
  await p5.goto('http://localhost:4181/?mode=patient', { waitUntil: 'domcontentloaded' });
  await p5.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  const patientBody = await p5.locator('body').innerText();
  note('MODES-patient-shell', patientBody.replace(/\n/g, ' | ').slice(0, 500));
  await ctx5.close();

  note('PERF-final-errors', `pageErrors=${JSON.stringify(pageErrors)} consoleErrors=${JSON.stringify(consoleErrors)} failedRequests=${JSON.stringify(failedRequests)}`);
  await page.screenshot({ path: `${SHOT}/final.png` });
} catch (e) {
  note('HARNESS-ERROR', String(e?.stack ?? e));
} finally {
  try { await browser?.close(); } catch {}
  try { distServer.kill(); mockServer.kill(); await scoped.close(); } catch {}
  fs.writeFileSync(OUT, JSON.stringify({ log, at: new Date().toISOString() }, null, 2));
  console.log('WROTE', OUT);
}
