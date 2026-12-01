#!/usr/bin/env node
/**
 * Fallback mount-check for the desktop shell's viewer payload.
 *
 * Serves apps/viewer/dist over HTTP and loads it in headless Chromium
 * (playwright-core from tests/headless/node_modules) with the same
 * `?mode=desktop` flag the Electron shell appends, then checks the
 * viewer mounts ('Viewer ready', populated #root) with zero page
 * errors. This checks the *payload* the shell loads — it is NOT a
 * substitute for the Electron smoke test (`npm run smoke`), which
 * exercises the real shell (main + preload + file:// load).
 *
 * Usage: node scripts/mount-check.mjs
 * Exits 0 only when the viewer mounts with no page errors.
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

// playwright-core lives in tests/headless/node_modules (shared with the
// milestone headless checks) — not an ancestor of this script, so
// resolve it explicitly instead of a bare import.
const require = createRequire(import.meta.url);
const { chromium } = require('../../../tests/headless/node_modules/playwright-core');

const here = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(here, '..', '..', 'viewer', 'dist');

const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
  '.png': 'image/png',
};

function findChromium() {
  if (process.env.VIARA_CHROMIUM_PATH && fs.existsSync(process.env.VIARA_CHROMIUM_PATH)) {
    return process.env.VIARA_CHROMIUM_PATH;
  }
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const candidates = [
    path.join(localAppData, 'ms-playwright', 'chromium-1255', 'chrome-win64', 'chrome.exe'),
    path.join(localAppData, 'ms-playwright', 'chromium_headless_shell-1255', 'chrome-headless-shell-win64', 'chrome-headless-shell.exe'),
    path.join(os.homedir(), '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome'),
    path.join(os.homedir(), '.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'),
  ];
  return candidates.find((p) => fs.existsSync(p));
}

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
  const file = path.join(distDir, urlPath === '/' ? 'index.html' : urlPath);
  if (!file.startsWith(distDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404);
    res.end('not found');
    return;
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const pageErrors = [];
let browser;
try {
  const executablePath = findChromium();
  browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] });
  const page = await browser.newPage();
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') pageErrors.push(`console: ${m.text()}`);
  });
  await page.goto(`http://127.0.0.1:${port}/?mode=desktop`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => document.body.innerText.includes('Viewer ready'),
    { timeout: 30000 },
  );
  const rootChildren = await page.evaluate(
    () => document.getElementById('root')?.children.length ?? -1,
  );
  const result = {
    check: 'desktop-payload-mount',
    url: `http://127.0.0.1:${port}/?mode=desktop`,
    mounted: rootChildren > 0,
    rootChildren,
    pageErrors,
  };
  console.log(`MOUNT_CHECK_RESULT ${JSON.stringify(result)}`);
  process.exitCode = result.mounted && pageErrors.length === 0 ? 0 : 1;
} finally {
  await browser?.close();
  server.close();
}
