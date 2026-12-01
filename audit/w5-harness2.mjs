#!/usr/bin/env node
/**
 * w5-harness2.mjs — W5 follow-up: clean per-file P10 probes (fresh page
 * each, so error banners cannot leak between probes) + P11 browser
 * integration (fixed DICOMweb panel selector).
 * AUDIT ONLY. Existing dist; never builds.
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
const TMP = path.join(os.homedir(), 'workspace/.verify-tmp/w5');
const PHANTOM = [1, 2, 3, 4, 5].map((n) => path.join(ROOT, 'datasets/synthetic-ct-phantom', `IM-000${n}.dcm`));
const ISO = fs.readdirSync(path.join(ROOT, 'datasets/synthetic-isolation')).filter((f) => f.endsWith('.dcm')).map((f) => path.join(ROOT, 'datasets/synthetic-isolation', f));
const CORRUPT = path.join(ROOT, 'datasets/synthetic-corrupt-phantom');
const ADV = path.join(ROOT, 'datasets/adversarial');
const PHANTOM_UID = '1.2.826.0.1.3680043.8.498.38038141909108577931230305512492347028';
const SCOPED_TOKEN = 'remediation-scoped-token';
const EXPIRED_TOKEN = 'remediation-expired-token';
const RENEWED_TOKEN = 'mock-renewed-token';
const isoUid = JSON.parse(fs.readFileSync(path.join(ROOT, 'datasets/ground-truth.json'), 'utf8')).isolation.studies[0].study_instance_uid;

const results = [];
function check(name, ok, actual) { results.push({ name, ok: !!ok, actual: String(actual ?? '') }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  :: ${actual ?? ''}`); }
function info(name, actual) { results.push({ name, ok: null, actual: String(actual ?? '') }); console.log(`INFO  ${name}  :: ${actual ?? ''}`); }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function startServer(cmd, args, cwd) { const c = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] }); c.stdout.on('data', () => {}); c.stderr.on('data', () => {}); return c; }
async function waitForHttp(url, tries = 40) { for (let i = 0; i < tries; i++) { try { const r = await fetch(url); if (r.ok) return true; } catch {} await sleep(500); } return false; }
async function waitForHttpAny(url, tries = 40) { for (let i = 0; i < tries; i++) { try { await fetch(url); return true; } catch {} await sleep(500); } return false; }
function findChromium() {
  const cands = [path.join(os.homedir(), '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome'), path.join(os.homedir(), '.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell')];
  for (const c of cands) if (fs.existsSync(c)) return c;
  return undefined;
}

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
  console.log('servers up');

  browser = await chromium.launch({ executablePath: findChromium(), args: ['--no-sandbox', '--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader', '--js-flags=--expose-gc'] });

  // ---- P10 clean probes: one fresh page per file ----
  const txtFile = path.join(TMP, 'w5-not-dicom.txt');
  fs.writeFileSync(txtFile, 'hello, not dicom');
  const probes = [
    { label: 'truncated DICOM', files: [path.join(CORRUPT, 'TRUNCATED-0001.dcm')] },
    { label: 'empty DICOM', files: [path.join(CORRUPT, 'EMPTY-0001.dcm')] },
    { label: 'no-PixelData DICOM', files: [path.join(CORRUPT, 'NO-PIXELDATA-0001.dcm')] },
    { label: 'non-DICOM .txt', files: [txtFile] },
    { label: 'unknown transfer syntax 1.2.840.10008.1.2.4.99', files: [path.join(ROOT, 'datasets/synthetic-compressed/UNKNOWN-TS-0001.dcm')] },
    { label: 'JPEG baseline TS 1.2.840.10008.1.2.4.50', files: [path.join(ROOT, 'datasets/synthetic-compressed/JPEG-0001.dcm')] },
    { label: 'multiframe 3 frames', files: [path.join(ROOT, 'datasets/synthetic-multiframe/MF-0001.dcm')] },
    { label: 'missing IPP', files: [path.join(ADV, 'ADV-no-ipp.dcm')] },
    { label: 'zero PixelSpacing', files: [path.join(ADV, 'ADV-zero-spacing.dcm')] },
    { label: 'conflicting-identity file ALONE', files: [path.join(CORRUPT, 'CONFLICT-0001.dcm')] },
  ];
  for (const p of probes) {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const pg = await ctx.newPage();
    const errs = [];
    pg.on('pageerror', (e) => errs.push(String(e)));
    await pg.goto('http://localhost:4173/?debug=1', { waitUntil: 'domcontentloaded' });
    await pg.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
    await pg.locator('input[type=file]').first().setInputFiles(p.files);
    await sleep(3000);
    const body = await pg.locator('body').innerText().catch(() => '');
    const studyCount = await pg.locator('.study-header').count();
    const slice = (body.match(/Slice \d+ \/ \d+/g) || []).join(',');
    const errArea = await pg.locator('body').innerText().then((t) => {
      const m = t.match(/Some files could not be imported:[\s\S]{0,400}/);
      return m ? m[0].replace(/\n/g, ' | ') : '';
    });
    // viewport screenshot for pixel check (JPEG / unknown-TS / multiframe)
    let shot = '';
    if (/JPEG|unknown|multiframe/i.test(p.label)) {
      shot = path.join(TMP, `w5-${p.label.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`);
      await pg.locator('.viewport-element').first().screenshot({ path: shot }).catch(() => { shot = ''; });
    }
    info(`P10-clean ${p.label}`, `studies=${studyCount} slice=[${slice}] pageErrors=${errs.length} errArea=${errArea || '(none)'} shot=${shot || '(none)'}`);
    await ctx.close();
  }
  // JPEG pixel check is done outside (python PIL on the screenshots).
  // Multiframe frame count: fresh page, import MF, read slice readout + series info
  {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const pg = await ctx.newPage();
    await pg.goto('http://localhost:4173/?debug=1', { waitUntil: 'domcontentloaded' });
    await pg.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
    await pg.locator('input[type=file]').first().setInputFiles([path.join(ROOT, 'datasets/synthetic-multiframe/MF-0001.dcm')]);
    await sleep(2500);
    const body = await pg.locator('body').innerText();
    check('P10 multiframe: only frame 1 reachable, warned (not silent)', /only frame 1 is displayed|frames 2/i.test(body), body.replace(/\n/g, ' | ').slice(0, 400));
    await ctx.close();
  }

  // ---- P11-1: DICOMweb UI (fixed selector) ----
  const dwCtx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const dp = await dwCtx.newPage();
  const dPageErrors = [];
  dp.on('pageerror', (e) => dPageErrors.push(String(e)));
  await dp.goto('http://localhost:4173/?debug=1', { waitUntil: 'domcontentloaded' });
  await dp.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  const dwPanel = dp.locator('div.settings:has(#dicomweb-base)');
  async function testConn(baseUrl, token) {
    await dwPanel.locator('#dicomweb-base').fill(baseUrl);
    if (token !== undefined) await dwPanel.locator('#dicomweb-token').fill(token);
    await dwPanel.getByRole('button', { name: /Test connection/ }).click();
    await sleep(1200);
    return dwPanel.innerText();
  }
  let t = await testConn('http://127.0.0.1:8043', '');
  check('P11 QIDO-RS via UI finds 4 studies', /4 studie\(s\) found/.test(t), t.replace(/\n/g, ' | ').slice(0, 300));
  t = await testConn('http://127.0.0.1:8999', '');
  check('P11 PACS-down shows actionable error', /failed|no server|unreachable|timed out/i.test(t), t.replace(/\n/g, ' | ').slice(0, 250));
  await dp.route('**/studies*', async (route) => { await sleep(3000); await route.continue(); });
  await dwPanel.locator('#dicomweb-base').fill('http://127.0.0.1:8043');
  await dwPanel.getByRole('button', { name: /Test connection/ }).click();
  await sleep(600);
  const duringSlow = await dwPanel.innerText();
  check('P11 slow network shows loading indicator (Searching…)', /Searching/i.test(duringSlow), duringSlow.replace(/\n/g, ' | ').slice(0, 150));
  await dp.getByText(/4 studie\(s\) found/).first().waitFor({ timeout: 20000 }).catch(() => {});
  await dp.unrouteAll({ behavior: 'wait' });
  const tHang0 = Date.now();
  t = await testConn('http://127.0.0.1:8043/__test/hang', '');
  const hangMs = Date.now() - tHang0;
  check('P11 30 s timeout in UI', hangMs >= 29000 && hangMs <= 34000 && /timed out/i.test(t), `${hangMs} ms :: ${t.replace(/\n/g, ' | ').slice(0, 150)}`);
  // malformed server response via UI
  t = await testConn('http://127.0.0.1:8043/__test/bad-json', '');
  check('P11 malformed QIDO response surfaced (not silent, not fake studies)', /not a valid|malformed|failed/i.test(t), t.replace(/\n/g, ' | ').slice(0, 250));
  check('P11 DICOMweb run zero page errors', dPageErrors.length === 0, dPageErrors.join(' | ') || 'none');
  await dwCtx.close();

  // ---- P11-2: B-14 + B-01 ----
  const b14Ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const b14 = await b14Ctx.newPage();
  await b14.addInitScript(() => {
    sessionStorage.setItem('viara.dicomweb.baseUrl', 'http://127.0.0.1:8044/dicom-web');
    sessionStorage.setItem('viara.dicomweb.token', 'bogus-staff-settings-token');
  });
  await b14.clock.install();
  const expFuture = Math.floor(Date.now() / 1000) + 600;
  await b14.goto(`http://localhost:4173/?StudyInstanceUIDs=${PHANTOM_UID}#viaraToken=${SCOPED_TOKEN}&exp=${expFuture}`, { waitUntil: 'domcontentloaded' });
  await b14.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await sleep(1000);
  const settingsAfterLaunch = await b14.evaluate(() => sessionStorage.getItem('viara.dicomweb.token'));
  const launchStored = await b14.evaluate(() => sessionStorage.getItem('viara.launch.token'));
  check('P11/B-14 launch clears lingering settings token', settingsAfterLaunch === null, `settings token after launch=${settingsAfterLaunch}`);
  check('P11/B-14 launch token stored', launchStored === SCOPED_TOKEN, `stored=${launchStored}`);
  const b14Panel = b14.locator('div.settings:has(#dicomweb-base)');
  await b14Panel.locator('#dicomweb-base').fill('http://127.0.0.1:8044');
  await b14Panel.getByRole('button', { name: /Test connection/ }).click();
  await sleep(1500);
  const b14Text = await b14Panel.innerText();
  check('P11/B-14 launched session QIDO succeeds with launch token (not 401)', /studie\(s\) found|no studies returned/i.test(b14Text) && !/401|token-expired|rejected/i.test(b14Text), b14Text.replace(/\n/g, ' | ').slice(0, 250));
  const launchPanelBefore = await b14.locator('.launch-status').innerText().catch(() => '');
  info('P11/B-01 launch panel before renewal', launchPanelBefore.replace(/\n/g, ' | ').slice(0, 300));
  await b14.clock.fastForward(8 * 60 * 1000 + 5000).catch((e) => info('P11/B-01 clock fast-forward failed', String(e)));
  await b14.getByText(/Session renewed/i).first().waitFor({ timeout: 30000 }).catch(() => {});
  const storedAfterRenew = await b14.evaluate(() => sessionStorage.getItem('viara.launch.token'));
  check('P11/B-01 renewal fires at 8 min, renewed token stored', storedAfterRenew === RENEWED_TOKEN, `stored=${storedAfterRenew}`);
  await b14Ctx.close();

  // ---- P11-3: SEC-03 ----
  const secCtx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const sp = await secCtx.newPage();
  await sp.addInitScript(() => { sessionStorage.setItem('viara.dicomweb.baseUrl', 'http://127.0.0.1:8044/dicom-web'); });
  await sp.goto(`http://localhost:4173/?mode=patient&StudyInstanceUIDs=${PHANTOM_UID}#viaraToken=${EXPIRED_TOKEN}&exp=1000`, { waitUntil: 'domcontentloaded' });
  await sp.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await sleep(1200);
  const secBody = await sp.locator('body').innerText();
  check('P11/SEC-03 expired patient launch reports token-expired (not "no launch")', /expired/i.test(secBody), secBody.replace(/\n/g, ' | ').slice(0, 300));
  const fragAfter = await sp.evaluate(() => location.hash);
  check('P11 failed launch leaves no token in URL fragment', !fragAfter.includes('viaraToken'), `hash=${fragAfter}`);
  await secCtx.close();

  // ---- P11-4: attacks ----
  const atkCtx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const ap = await atkCtx.newPage();
  await ap.addInitScript(() => { sessionStorage.setItem('viara.dicomweb.baseUrl', 'http://127.0.0.1:8044/dicom-web'); });
  await ap.goto(`http://localhost:4173/?mode=patient&StudyInstanceUIDs=${isoUid}#viaraToken=${SCOPED_TOKEN}&exp=${expFuture}`, { waitUntil: 'domcontentloaded' });
  await ap.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await sleep(3000);
  const atkBody = await ap.locator('body').innerText();
  check('P11 tampered-UID patient launch does NOT load the out-of-scope study', !/Slice \d+ \/ \d+/.test(atkBody), atkBody.replace(/\n/g, ' | ').slice(0, 300));
  await ap.goto(`http://localhost:4173/?StudyInstanceUIDs=${PHANTOM_UID}&viaraToken=${SCOPED_TOKEN}`, { waitUntil: 'domcontentloaded' });
  await ap.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await sleep(1000);
  const qStored = await ap.evaluate(() => sessionStorage.getItem('viara.launch.token'));
  check('P11 token in QUERY string is ignored (no launch token stored)', qStored === null, `stored=${qStored}`);
  await ap.goto(`http://localhost:4173/?StudyInstanceUIDs=${PHANTOM_UID}#viaraToken=${SCOPED_TOKEN}&exp=${expFuture}`, { waitUntil: 'domcontentloaded' });
  await ap.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await ap.locator('input[type=file]').first().setInputFiles(ISO);
  await sleep(2500);
  const oosBody = await ap.locator('body').innerText();
  check('P11 out-of-scope local import refused (0 studies loaded)', !/Slice \d+ \/ \d+/.test(oosBody) && /out-of-scope|Skipped/i.test(oosBody), oosBody.replace(/\n/g, ' | ').slice(0, 300));
  await atkCtx.close();

  // ---- P11-5: B-02 merge + B-03 dedupe ----
  const mCtx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const mp = await mCtx.newPage();
  await mp.goto('http://localhost:4173/?debug=1', { waitUntil: 'domcontentloaded' });
  await mp.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await mp.locator('input[type=file]').first().setInputFiles(PHANTOM);
  await mp.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
  await mp.locator('input[type=file]').first().setInputFiles(ISO);
  await sleep(2500);
  const studyHeaders = await mp.locator('.study-header').count();
  check('P11/B-02 second import merges (prior study kept)', studyHeaders >= 3, `study-headers=${studyHeaders}`);
  await mp.locator('input[type=file]').first().setInputFiles(PHANTOM);
  await sleep(2500);
  await mp.locator('.study-header', { hasText: 'Phantom' }).first().click().catch(() => {});
  await sleep(1200);
  const dBody = await mp.locator('body').innerText();
  check('P11/B-03 duplicate re-import does not double the stack', !/Slice 1 \/ 10/.test(dBody), (dBody.match(/Slice \d+ \/ \d+/g) || []).join(','));
  await mCtx.close();

  fs.writeFileSync(path.join(__dirname, 'w5-results2.json'), JSON.stringify({ dist: 'index-DpX6Fojy.js', results }, null, 2));
  const fails = results.filter((r) => r.ok === false);
  console.log(`\nW5 harness2 done: ${results.length} checks, ${fails.length} FAIL`);
  for (const f of fails) console.log('  FAIL:', f.name, '::', f.actual);
} catch (e) {
  console.error('HARNESS ERROR:', e);
  fs.writeFileSync(path.join(__dirname, 'w5-results2.json'), JSON.stringify({ error: String(e), results }, null, 2));
} finally {
  try { if (browser) await browser.close(); } catch {}
  for (const s of [distServer, mockServer, scopedServer]) { try { s.kill(); } catch {} }
  try { execSync('fuser -k 4173/tcp 8043/tcp 8044/tcp 2>/dev/null || true'); } catch {}
}
