#!/usr/bin/env node
// Minimal CDP listener probe for audit-D (retry with DOMDebugger enabled).
import { spawn, execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../..');
const DIST = path.join(ROOT, 'apps/viewer/dist');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LARGE = Array.from({ length: 200 }, (_, i) => path.join(ROOT, 'datasets/synthetic-large-series', `LARGE-${String(i + 1).padStart(4, '0')}.dcm`));
try { execSync('fuser -k 4185/tcp 2>/dev/null || true'); } catch {}
await sleep(400);
const distServer = spawn('python3', ['-m', 'http.server', '4185', '--directory', DIST], { cwd: ROOT, stdio: 'ignore' });
let browser;
try {
  for (let i = 0; i < 20; i++) { try { const r = await fetch('http://localhost:4185/'); if (r.ok) break; } catch {} await sleep(500); }
  browser = await chromium.launch({ executablePath: `${process.env.HOME}/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome`, args: ['--no-sandbox', '--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader'] });
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await ctx.newPage();
  await page.goto('http://localhost:4185/', { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await page.locator('input[type=file]').first().setInputFiles(LARGE);
  await page.getByText('Slice 1 / 200').first().waitFor({ timeout: 60000 });
  await page.locator('.viewport-column').nth(0).getByLabel(/Frame number/).fill('100');
  await page.getByText('Slice 100 / 200').first().waitFor({ timeout: 30000 });
  await sleep(1000);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('DOM.enable');
  await cdp.send('DOMDebugger.enable');
  await cdp.send('Runtime.enable');
  async function listenersFor(sel) {
    const ev = await cdp.send('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(sel)})`, returnByValue: false });
    if (!ev.result || !ev.result.objectId) return `${sel}: no objectId (${JSON.stringify(ev.result)})`;
    const { listeners } = await cdp.send('DOMDebugger.getEventListeners', { objectId: ev.result.objectId });
    return `${sel}: ${listeners.length} listeners [${listeners.map((l) => `${l.type}@${l.origin}`).join(', ')}]`;
  }
  console.log('BEFORE-CLOSE', await listenersFor('body'), '||', await listenersFor('.viewport-element'), '||', await listenersFor('document.documentElement'));
  // timers: count via a probe that wraps setTimeout/setInterval is not possible retroactively;
  // instead check for pending requestAnimationFrame / active intervals via CDP Target? Record engine handle + heap.
  console.log('ENGINE-HANDLE', await page.evaluate(() => ({ engine: !!window.__viaraRenderingEngine, timing: !!window.__viaraEntryTiming })));
  await page.getByRole('button', { name: 'Close study', exact: true }).click();
  await sleep(3000);
  console.log('AFTER-CLOSE', await listenersFor('body'), '||', await listenersFor('.viewport-element'));
  console.log('AFTER-CLOSE cache:', await page.locator('.cache-status').innerText());
  // second close attempt state: is Close study now disabled (no study)?
  console.log('AFTER-CLOSE close-btn-disabled:', await page.getByRole('button', { name: 'Close study', exact: true }).isDisabled());
} catch (e) { console.log('CDP-PROBE-ERROR', String(e?.stack ?? e)); } finally {
  try { await browser?.close(); } catch {}
  try { distServer.kill(); } catch {}
  console.log('CDP-PROBE-DONE');
}
