#!/usr/bin/env node
/**
 * w5-harness3.mjs — W5 follow-up: resolve the three run3 FAILs.
 * 1. Timeout: wait for the timeout message (up to 35 s), measure properly.
 * 2. B-14 QIDO: capture the Authorization header actually sent to the
 *    scoped mock + full panel text.
 * 3. Query-string token: fresh browser context (no prior launch).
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
const PHANTOM_UID = '1.2.826.0.1.3680043.8.498.38038141909108577931230305512492347028';
const SCOPED_TOKEN = 'remediation-scoped-token';
const RENEWED_TOKEN = 'mock-renewed-token';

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
  browser = await chromium.launch({ executablePath: findChromium(), args: ['--no-sandbox', '--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader'] });

  // ---- 1. Timeout, measured properly ----
  {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const pg = await ctx.newPage();
    await pg.goto('http://localhost:4173/?debug=1', { waitUntil: 'domcontentloaded' });
    await pg.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
    const panel = pg.locator('div.settings:has(#dicomweb-base)');
    await panel.locator('#dicomweb-base').fill('http://127.0.0.1:8043/__test/hang');
    const t0 = Date.now();
    await panel.getByRole('button', { name: /Test connection/ }).click();
    let seen = '';
    try {
      await panel.getByText(/timed out/i).first().waitFor({ timeout: 35000 });
      seen = 'timed out message appeared';
    } catch { seen = 'NO timeout message within 35 s'; }
    const ms = Date.now() - t0;
    const txt = await panel.innerText();
    check('P11 30 s timeout in UI (properly waited)', ms >= 29000 && ms <= 34000 && /timed out/i.test(txt), `${ms} ms :: ${seen} :: ${txt.replace(/\n/g, ' | ').slice(0, 300)}`);
    await ctx.close();
  }

  // ---- 2. B-14 QIDO: which token is actually sent? ----
  {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const pg = await ctx.newPage();
    const sentAuth = [];
    await pg.route('**/8044/**', async (route) => {
      sentAuth.push(route.request().headers().authorization ?? '(none)');
      await route.continue();
    });
    await pg.addInitScript(() => {
      sessionStorage.setItem('viara.dicomweb.baseUrl', 'http://127.0.0.1:8044/dicom-web');
      sessionStorage.setItem('viara.dicomweb.token', 'bogus-staff-settings-token');
    });
    const expFuture = Math.floor(Date.now() / 1000) + 600;
    await pg.goto(`http://localhost:4173/?StudyInstanceUIDs=${PHANTOM_UID}#viaraToken=${SCOPED_TOKEN}&exp=${expFuture}`, { waitUntil: 'domcontentloaded' });
    await pg.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
    await sleep(1000);
    const panelTokenField = await pg.locator('#dicomweb-token').inputValue().catch(() => '(no field)');
    const storedSettings = await pg.evaluate(() => sessionStorage.getItem('viara.dicomweb.token'));
    info('P11/B-14 panel token field value at test time', JSON.stringify(panelTokenField));
    info('P11/B-14 stored settings token at test time', JSON.stringify(storedSettings));
    const panel = pg.locator('div.settings:has(#dicomweb-base)');
    await panel.locator('#dicomweb-base').fill('http://127.0.0.1:8044');
    await panel.getByRole('button', { name: /Test connection/ }).click();
    await sleep(2500);
    const txt = await panel.innerText();
    info('P11/B-14 Authorization headers sent to scoped mock', JSON.stringify(sentAuth));
    info('P11/B-14 full panel text', txt.replace(/\n/g, ' | ').slice(0, 600));
    const sentLaunch = sentAuth.some((h) => h === `Bearer ${SCOPED_TOKEN}`);
    const sentBogus = sentAuth.some((h) => h === 'Bearer bogus-staff-settings-token');
    check('P11/B-14 launched QIDO sends the LAUNCH token (not the stale settings token)', sentLaunch && !sentBogus, `auth=${JSON.stringify(sentAuth)}`);
    await ctx.close();
  }

  // ---- 3. Query-string token, fresh context ----
  {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const pg = await ctx.newPage();
    await pg.goto(`http://localhost:4173/?StudyInstanceUIDs=${PHANTOM_UID}&viaraToken=${SCOPED_TOKEN}`, { waitUntil: 'domcontentloaded' });
    await pg.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
    await sleep(1000);
    const stored = await pg.evaluate(() => sessionStorage.getItem('viara.launch.token'));
    const body = await pg.locator('body').innerText();
    check('P11 token in QUERY string ignored (fresh context, no token stored)', stored === null, `stored=${stored} launchBanner=${/Launched from VIARA/.test(body)}`);
    await ctx.close();
  }

  fs.writeFileSync(path.join(__dirname, 'w5-results3.json'), JSON.stringify({ dist: 'index-DpX6Fojy.js', results }, null, 2));
  const fails = results.filter((r) => r.ok === false);
  console.log(`\nW5 harness3 done: ${results.length} checks, ${fails.length} FAIL`);
  for (const f of fails) console.log('  FAIL:', f.name, '::', f.actual);
} catch (e) {
  console.error('HARNESS ERROR:', e);
  fs.writeFileSync(path.join(__dirname, 'w5-results3.json'), JSON.stringify({ error: String(e), results }, null, 2));
} finally {
  try { if (browser) await browser.close(); } catch {}
  for (const s of [distServer, mockServer, scopedServer]) { try { s.kill(); } catch {} }
  try { execSync('fuser -k 4173/tcp 8043/tcp 8044/tcp 2>/dev/null || true'); } catch {}
}
