#!/usr/bin/env node
/**
 * THIRD-CHECK ADV-01 probe (own design): import two files sharing one
 * Study UID + one Series UID with Modality CT vs MR, and check:
 *  A1 a visible warning names BOTH modalities (CT and MR)
 *  A2 the warning names the Series UID (1.2.3.4.5.101) and the Study UID
 *      (1.2.3.4.5.100)
 *  A3 warn-only: the files still import as ONE study / ONE series
 *      (Slice 1 / 2) — not refused, not split
 *  A4 zero page errors
 * Usage: node tests/headless/third-adv01-check.mjs
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DIST = path.join(ROOT, 'apps/viewer/dist');
const FILES = ['ADV01-CT.dcm', 'ADV01-MR.dcm'].map((n) =>
  path.join(ROOT, 'datasets/adversarial-3rd', n),
);
const results = [];
function check(name, ok, actual) {
  results.push({ name, ok: !!ok, actual: String(actual ?? '') });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  :: ${actual ?? ''}`);
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
async function waitForHttp(url, tries = 40) {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(url); if (r.ok) return true; } catch { /* up yet */ }
    await sleep(500);
  }
  return false;
}
function findChromium() {
  const candidates = [
    path.join(process.env.HOME, '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome'),
    path.join(process.env.HOME, '.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'),
  ];
  for (const c of candidates) if (fs.existsSync(c)) return c;
  return undefined;
}

try { const { execSync } = await import('node:child_process'); execSync('fuser -k 4179/tcp 2>/dev/null || true'); } catch { /* none */ }
await sleep(500);
const server = spawn('python3', ['-m', 'http.server', '4179', '--directory', DIST], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
let browser;
try {
  if (!(await waitForHttp('http://localhost:4179/'))) throw new Error('dist server did not come up');
  browser = await chromium.launch({
    executablePath: findChromium(),
    args: ['--no-sandbox', '--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader'],
  });
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  await page.goto('http://localhost:4179/', { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await page.locator('input[type=file]').first().setInputFiles(FILES);
  await page.getByText('Slice 1 / 2').first().waitFor({ timeout: 30000 });
  await sleep(1200);
  const body = await page.locator('body').innerText();
  const errEls = page.locator('.import-errors,.import-warnings');
  // V3-01 (Wave 4): the mixed-modality notice is a WARNING now and
  // renders in .import-warnings, not .import-errors — the check reads
  // both blocks so it still finds the warning text either way.
  let warnText = '';
  for (let i = 0; i < await errEls.count(); i++) warnText += ` ${(await errEls.nth(i).innerText()).replace(/\n/g, ' | ')}`;
  const text = `${body} ||| ${warnText}`;
  check('A1 warning names both modalities CT and MR', /CT/.test(text) && /MR/.test(text) && /mix/i.test(text), warnText.slice(0, 400) || '(no import-errors text)');
  check('A2 warning names Series UID 1.2.3.4.5.101', text.includes('1.2.3.4.5.101'), warnText.slice(0, 400));
  check('A2 warning names Study UID 1.2.3.4.5.100', text.includes('1.2.3.4.5.100'), warnText.slice(0, 400));
  check('A3 warn-only: one series, Slice 1 / 2 still shown', body.includes('Slice 1 / 2'), 'slice counter');
  check('A3 not split: no second series slice counter', !/Slice 1 \/ 1/.test(body), 'no 1/1 counter');
  check('A4 zero page errors', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
} catch (err) {
  console.error('HARNESS ERROR:', err);
  results.push({ name: 'harness', ok: false, actual: String(err?.message ?? err) });
} finally {
  if (browser) await browser.close().catch(() => {});
  server.kill();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n==== ${results.length - failed.length}/${results.length} checks passed ====`);
if (failed.length) { console.log('FAILED:', failed.map((f) => f.name).join(', ')); process.exit(1); }
