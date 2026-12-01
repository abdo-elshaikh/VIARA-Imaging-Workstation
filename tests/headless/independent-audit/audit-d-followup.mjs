#!/usr/bin/env node
// Follow-up probe for audit-D: corrected WADO check, bare-browse scoped
// empty list, real 30s client timeout in the UI, CDP listeners after close.
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { startMockDicomwebServer } from '../../../apps/viewer/tests/mock-dicomweb-server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../..');
const DIST = path.join(ROOT, 'apps/viewer/dist');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PHANTOM_UID = '1.2.826.0.1.3680043.8.498.38038141909108577931230305512492347028';
const LARGE = Array.from({ length: 200 }, (_, i) => path.join(ROOT, 'datasets/synthetic-large-series', `LARGE-${String(i + 1).padStart(4, '0')}.dcm`));

try { execSync('fuser -k 4183/tcp 8053/tcp 8054/tcp 2>/dev/null || true'); } catch {}
await sleep(400);
const distServer = spawn('python3', ['-m', 'http.server', '4183', '--directory', DIST], { cwd: ROOT, stdio: 'ignore' });
const mockServer = spawn('node', [path.join(ROOT, 'apps/viewer/tests/mock-dicomweb-server.mjs'), '8053'], { cwd: ROOT, stdio: 'ignore' });
const scoped = await startMockDicomwebServer(8054, { scopedToken: 'mock-scoped-token', scopedStudyUIDs: [PHANTOM_UID], expiredToken: 'mock-expired-token' });
async function waitForHttp(url, tries = 40) { for (let i = 0; i < tries; i++) { try { const r = await fetch(url); if (r.ok) return true; } catch {} await sleep(500); } return false; }
let browser;
try {
  console.log('dist up:', await waitForHttp('http://localhost:4183/'), 'mock up:', await waitForHttp('http://localhost:8053/studies'));
  // --- corrected WADO via node fetch (no truncation before parse) ---
  const H = { Authorization: 'Bearer mock-scoped-token' };
  const series = await (await fetch(`http://127.0.0.1:8054/studies/${PHANTOM_UID}/series`, { headers: H })).json();
  console.log('WADO series count:', series.length, 'seriesUID:', series[0]['0020000E'].Value[0]);
  const inst = await (await fetch(`http://127.0.0.1:8054/studies/${PHANTOM_UID}/series/${series[0]['0020000E'].Value[0]}/instances`, { headers: H })).json();
  console.log('WADO instances count:', inst.length, 'first SOP:', inst[0]['00080018'].Value[0]);
  const sop = inst[0]['00080018'].Value[0];
  const fr = await fetch(`http://127.0.0.1:8054/studies/${PHANTOM_UID}/series/${series[0]['0020000E'].Value[0]}/instances/${sop}/frames/1`, { headers: H });
  const buf = await fr.arrayBuffer();
  console.log('WADO frame:', fr.status, 'content-type:', fr.headers.get('content-type'), 'bytes:', buf.byteLength, '(expect 256x256x2 = 131072 for phantom slice)');
  const whole = await fetch(`http://127.0.0.1:8054/studies/${PHANTOM_UID}/series/${series[0]['0020000E'].Value[0]}/instances/${sop}`, { headers: H });
  const wbuf = await whole.arrayBuffer();
  console.log('WADO whole instance:', whole.status, 'content-type:', whole.headers.get('content-type'), 'bytes:', wbuf.byteLength);
  const bare = await fetch('http://127.0.0.1:8054/studies', { headers: H });
  console.log('WADO bare browse with valid token:', bare.status, 'X-VIARA-DICOMweb-Scoped:', bare.headers.get('X-VIARA-DICOMweb-Scoped'), 'body:', (await bare.text()).slice(0, 80));
  const renew = await fetch('http://127.0.0.1:8054/viewer-renew', { method: 'POST', headers: H });
  console.log('WADO renew:', renew.status, (await renew.text()).slice(0, 120));

  browser = await chromium.launch({ executablePath: `${process.env.HOME}/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome`, args: ['--no-sandbox', '--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader'] });
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(String(e)));
  await page.goto('http://localhost:4183/', { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });

  // --- real 30s timeout via UI: base URL = hang root ---
  await page.locator('#dicomweb-base').fill('http://127.0.0.1:8053/__test/hang');
  await page.locator('#dicomweb-token').fill('');
  const t0 = Date.now();
  await page.getByRole('button', { name: /Test connection/ }).click();
  // poll panel text until it stops saying Searching (timeout expected ~30s)
  let panel = '';
  for (let i = 0; i < 45; i++) { await sleep(1000); panel = await page.locator('text=/DICOMweb/').first().locator('xpath=ancestor::div[1]').innerText().catch(() => ''); if (!panel.includes('Searching')) break; }
  console.log('TIMEOUT-UI:', `elapsed=${Date.now() - t0}ms panel~${panel.replace(/\n/g, ' | ').slice(0, 400)}`);
  // restore working base
  await page.locator('#dicomweb-base').fill('http://127.0.0.1:8053');

  // --- CDP listeners after load + close ---
  await page.locator('input[type=file]').first().setInputFiles(LARGE);
  await page.getByText('Slice 1 / 200').first().waitFor({ timeout: 60000 });
  await page.locator('.viewport-column').nth(0).getByLabel(/Frame number/).fill('100');
  await page.getByText('Slice 100 / 200').first().waitFor({ timeout: 30000 });
  await sleep(1200);
  const cdp = await ctx.newCDPSession(page);
  async function listeners(sel) {
    const { root } = await cdp.send('DOM.getDocument', { depth: -1 });
    // find node by selector via Runtime
    const { result } = await cdp.send('Runtime.evaluate', { expression: `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; window.__auditNode = el; return el.tagName; })()`, returnByValue: true });
    if (!result.value) return `${sel}: not found`;
    const { objectId } = await cdp.send('Runtime.evaluate', { expression: 'window.__auditNode' });
    const { listeners: ls } = await cdp.send('DOMDebugger.getEventListeners', { objectId });
    return `${sel}: ${ls.length} listeners [${ls.map((l) => l.type).join(',')}]`;
  }
  console.log('CDP listeners before close:', await listeners('body'), '|', await listeners('.viewport-element'));
  const timersBefore = await page.evaluate(() => ({ engine: !!window.__viaraRenderingEngine }));
  console.log('CDP engine handle:', JSON.stringify(timersBefore));
  await page.getByRole('button', { name: 'Close study', exact: true }).click();
  await sleep(2000);
  console.log('CDP listeners after close:', await listeners('body'), '|', await listeners('.viewport-element'));
  console.log('CDP after-close cache:', await page.locator('.cache-status').innerText());
  console.log('CDP pageErrors:', JSON.stringify(errs));
  await page.screenshot({ path: path.join(ROOT, 'docs/validation/independent-audit/audit-d-screenshots/followup-after-close.png') });
} catch (e) {
  console.log('FOLLOWUP-ERROR', String(e?.stack ?? e));
} finally {
  try { await browser?.close(); } catch {}
  try { distServer.kill(); mockServer.kill(); await scoped.close(); } catch {}
  console.log('FOLLOWUP-DONE');
}
