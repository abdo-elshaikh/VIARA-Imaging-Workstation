#!/usr/bin/env node
/**
 * w5-harness4.mjs — W5 final probe: capture the exact Authorization
 * header the DICOMweb panel sends after a launch that cleared the
 * stored settings token (panel state captured the token at mount).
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

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function startServer(cmd, args, cwd) { const c = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] }); c.stdout.on('data', () => {}); c.stderr.on('data', () => {}); return c; }
async function waitForHttp(url, tries = 40) { for (let i = 0; i < tries; i++) { try { const r = await fetch(url); if (r.ok) return true; } catch {} await sleep(500); } return false; }
async function waitForHttpAny(url, tries = 40) { for (let i = 0; i < tries; i++) { try { await fetch(url); return true; } catch {} await sleep(500); } return false; }
function findChromium() {
  const cands = [path.join(os.homedir(), '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome'), path.join(os.homedir(), '.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell')];
  for (const c of cands) if (fs.existsSync(c)) return c;
  return undefined;
}

try { execSync('fuser -k 4173/tcp 8044/tcp 2>/dev/null || true'); } catch {}
await sleep(500);
const distServer = startServer('python3', ['-m', 'http.server', '4173', '--directory', DIST], ROOT);
const scopedServer = startServer('node', [path.join(ROOT, 'tests/headless/mock-scoped-server.mjs'), '8044'], ROOT);
let browser;
try {
  if (!(await waitForHttp('http://localhost:4173/'))) throw new Error('dist down');
  if (!(await waitForHttpAny('http://localhost:8044/studies'))) throw new Error('scoped mock down');
  browser = await chromium.launch({ executablePath: findChromium(), args: ['--no-sandbox', '--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader'] });
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const pg = await ctx.newPage();
  const seen = [];
  await pg.route('**127.0.0.1:8044**', async (route) => {
    seen.push({ url: route.request().url(), auth: route.request().headers().authorization ?? '(none)' });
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
  console.log('panel token field:', JSON.stringify(await pg.locator('#dicomweb-token').inputValue().catch(() => '(no field)')));
  console.log('stored settings token:', JSON.stringify(await pg.evaluate(() => sessionStorage.getItem('viara.dicomweb.token'))));
  console.log('stored launch token:', JSON.stringify(await pg.evaluate(() => sessionStorage.getItem('viara.launch.token'))));
  const panel = pg.locator('div.settings:has(#dicomweb-base)');
  await panel.locator('#dicomweb-base').fill('http://127.0.0.1:8044');
  await panel.getByRole('button', { name: /Test connection/ }).click();
  await sleep(2500);
  console.log('requests to :8044:', JSON.stringify(seen, null, 2));
  console.log('panel result:', (await panel.innerText()).replace(/\n/g, ' | ').slice(0, 800));
  // Control: same flow WITHOUT a pre-stored settings token — launch token must be sent.
  await ctx.close();
  const ctx2 = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const pg2 = await ctx2.newPage();
  const seen2 = [];
  await pg2.route('**127.0.0.1:8044**', async (route) => {
    seen2.push({ url: route.request().url(), auth: route.request().headers().authorization ?? '(none)' });
    await route.continue();
  });
  await pg2.addInitScript(() => { sessionStorage.setItem('viara.dicomweb.baseUrl', 'http://127.0.0.1:8044/dicom-web'); });
  await pg2.goto(`http://localhost:4173/?StudyInstanceUIDs=${PHANTOM_UID}#viaraToken=${SCOPED_TOKEN}&exp=${expFuture}`, { waitUntil: 'domcontentloaded' });
  await pg2.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await sleep(1000);
  const panel2 = pg2.locator('div.settings:has(#dicomweb-base)');
  await panel2.locator('#dicomweb-base').fill('http://127.0.0.1:8044');
  await panel2.getByRole('button', { name: /Test connection/ }).click();
  await sleep(2500);
  console.log('CONTROL (no pre-stored settings token) requests:', JSON.stringify(seen2, null, 2));
  console.log('CONTROL panel result:', (await panel2.innerText()).replace(/\n/g, ' | ').slice(0, 400));
  await ctx2.close();
} catch (e) { console.error('HARNESS ERROR:', e); } finally {
  try { if (browser) await browser.close(); } catch {}
  for (const s of [distServer, scopedServer]) { try { s.kill(); } catch {} }
  try { execSync('fuser -k 4173/tcp 8044/tcp 2>/dev/null || true'); } catch {}
}
