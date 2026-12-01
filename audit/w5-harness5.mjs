#!/usr/bin/env node
/**
 * w5-harness5.mjs — decisive B-14 probe using request/response listeners
 * (no route patterns): record the Authorization header of every request
 * the DICOMweb panel sends to the scoped mock, with and without a
 * pre-stored settings token.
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
  const expFuture = Math.floor(Date.now() / 1000) + 600;

  async function leg(label, presetSettingsToken) {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const pg = await ctx.newPage();
    const reqs = [];
    pg.on('request', (r) => { if (r.url().includes(':8044')) reqs.push({ url: r.url(), auth: r.headers().authorization ?? '(none)' }); });
    pg.on('response', (r) => { if (r.url().includes(':8044')) reqs.push({ response: r.url(), status: r.status() }); });
    await pg.addInitScript((tok) => {
      sessionStorage.setItem('viara.dicomweb.baseUrl', 'http://127.0.0.1:8044/dicom-web');
      if (tok) sessionStorage.setItem('viara.dicomweb.token', tok);
    }, presetSettingsToken);
    await pg.goto(`http://localhost:4173/?StudyInstanceUIDs=${PHANTOM_UID}#viaraToken=${SCOPED_TOKEN}&exp=${expFuture}`, { waitUntil: 'domcontentloaded' });
    await pg.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
    await sleep(1000);
    const panel = pg.locator('div.settings:has(#dicomweb-base)');
    await panel.locator('#dicomweb-base').fill('http://127.0.0.1:8044');
    await panel.getByRole('button', { name: /Test connection/ }).click();
    await sleep(2500);
    const txt = await panel.innerText();
    const resultLine = (txt.match(/Server reachable[^\n]*|DICOMweb server rejected[^\n]*|Request timed out[^\n]*|Connection failed[^\n]*/g) || []).join(' // ');
    console.log(`${label} panel-token-field=${JSON.stringify(await pg.locator('#dicomweb-token').inputValue().catch(() => '?'))} stored-settings=${JSON.stringify(await pg.evaluate(() => sessionStorage.getItem('viara.dicomweb.token')))}`);
    console.log(`${label} requests: ${JSON.stringify(reqs)}`);
    console.log(`${label} result: ${resultLine}`);
    await ctx.close();
  }
  await leg('LEG-A pre-stored bogus settings token', 'bogus-staff-settings-token');
  await leg('LEG-B no pre-stored settings token (control)', null);
} catch (e) { console.error('HARNESS ERROR:', e); } finally {
  try { if (browser) await browser.close(); } catch {}
  for (const s of [distServer, scopedServer]) { try { s.kill(); } catch {} }
  try { execSync('fuser -k 4173/tcp 8044/tcp 2>/dev/null || true'); } catch {}
}
