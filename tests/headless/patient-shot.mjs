#!/usr/bin/env node
// One-off: re-take the patient final-look shot on slice 3 (markers live there).
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DIST = path.join(ROOT, 'apps/viewer/dist');
const PHANTOM_UID = '1.2.826.0.1.3680043.8.498.38038141909108577931230305512492347028';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function startServer(cmd, args, cwd) { const c = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] }); c.stdout.on('data', () => {}); c.stderr.on('data', () => {}); return c; }
async function waitForHttp(url, tries = 40) { for (let i = 0; i < tries; i++) { try { const r = await fetch(url); if (r.ok || r.status === 404) return true; } catch {} await sleep(250); } return false; }

try { execSync('fuser -k 4173/tcp 8043/tcp 2>/dev/null || true'); } catch {}
await sleep(500);
const s1 = startServer('python3', ['-m', 'http.server', '4173', '--directory', DIST], ROOT);
const s2 = startServer('node', [path.join(ROOT, 'apps/viewer/tests/mock-dicomweb-server.mjs'), '8043'], ROOT);
let browser;
try {
  if (!(await waitForHttp('http://localhost:4173/'))) throw new Error('dist down');
  if (!(await waitForHttp('http://localhost:8043/studies'))) throw new Error('mock down');
  const exe = path.join(os.homedir(), '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome');
  browser = await chromium.launch({ executablePath: fs.existsSync(exe) ? exe : undefined, args: ['--no-sandbox', '--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader'] });
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript(() => { sessionStorage.setItem('viara.dicomweb.baseUrl', 'http://127.0.0.1:8043'); });
  await page.goto(`http://localhost:4173/?mode=patient&StudyInstanceUIDs=${PHANTOM_UID}#viaraToken=modes-check-token`, { waitUntil: 'domcontentloaded' });
  await page.getByText('Slice 1 / 5').first().waitFor({ timeout: 30000 });
  await sleep(1000);
  await page.getByRole('button', { name: /Next/ }).click();
  await sleep(600);
  await page.getByRole('button', { name: /Next/ }).click();
  await page.getByText('Slice 3 / 5').first().waitFor({ timeout: 15000 });
  await sleep(1000);
  const out = path.join(ROOT, 'artifacts/validation/final-look-patient.png');
  await page.screenshot({ path: out });
  console.log('shot:', out, '| page errors:', errors.length ? errors.join(' | ') : 'none');
} finally { if (browser) await browser.close(); s1.kill(); s2.kill(); }
