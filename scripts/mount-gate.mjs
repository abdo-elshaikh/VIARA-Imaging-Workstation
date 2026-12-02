#!/usr/bin/env node
/**
 * mount-gate.mjs — automated post-build mount gate (B-05).
 *
 * The Milestone H / audit finding (AUD-05): ~1 in 5 builds of identical
 * source emits a bundle that crashes on mount (`Object.defineProperty
 * called on non-object`, @oozcitak/dom lazy wrappers emitted eagerly).
 * Until this gate existed the only defence was a manual mount-check.
 *
 * This script is the REQUIRED shipping step (see apps/viewer/README.md
 * and `npm run build:verified` in apps/viewer/package.json):
 *
 *   1. build the viewer (`npm run build` in apps/viewer — tsc + vite),
 *      unless --skip-build,
 *   2. serve the built dist/ over HTTP on 127.0.0.1,
 *   3. load it in headless Chromium (playwright-core, shared with the
 *      milestone headless checks) and wait for the mount signal
 *      ('Viewer ready' + a populated #root),
 *   4. in web mode, ALSO drive a first interaction: import the 5-file
 *      synthetic CT phantom, wait for Slice 1 / 5, then change frame
 *      to Slice 3 / 5 and wait past the prefetch settle window,
 *   5. FAIL (non-zero exit) on any mount failure or page/console error.
 *
 * Step 4 exists because a second bad-build variant was found during
 * remediation (2026-12-01): a build of identical source emitted a
 * bundle in which the module-level `const PREFETCH_SETTLE_MS = 150`
 * declaration was dropped while its single use inside
 * `schedulePrefetch` survived as a bare identifier — the app mounted
 * cleanly and passed the mount-only gate, but the FIRST frame change
 * threw `ReferenceError: PREFETCH_SETTLE_MS is not defined`
 * (flip-rotate check 34/35; the next rebuild of the same source
 * inlined the const correctly, bundle md5 c86e028e…). A mount-only
 * gate cannot catch that class of defect: the bundle must be
 * exercised past the first frame change before it may ship.
 *
 * A build that does not mount here must never be shipped, packaged
 * into the desktop shell, or zipped for the GPU-machine test.
 *
 * Usage:
 *   node scripts/mount-gate.mjs [--skip-build] [--dist <path>] [--mode <web|desktop|patient>] [--timeout-ms <n>]
 *
 *   --dist is for testing the gate itself against a known-bad dist
 *   (see the bad-build test in the header of tests/headless/… — copy
 *   dist/, corrupt the bundle, run with --dist <copy> --skip-build
 *   and expect a non-zero exit).
 *
 * Exits 0 only when the viewer mounts with zero page errors.
 */
import { spawnSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('../tests/headless/node_modules/playwright-core');

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');
const args = process.argv.slice(2);
function flagValue(name, fallback) {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
}
const VIEWER_DIR = path.resolve(flagValue('--viewer-dir', path.join(ROOT, 'apps', 'viewer')));
const DEFAULT_DIST = path.join(VIEWER_DIR, 'dist');
const SKIP_BUILD = args.includes('--skip-build');
const DIST = path.resolve(flagValue('--dist', DEFAULT_DIST));
const MODE = flagValue('--mode', 'web');
const TIMEOUT_MS = Number(flagValue('--timeout-ms', '30000')) || 30000;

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

function fail(message, extra = {}) {
  console.log(`MOUNT_GATE_RESULT ${JSON.stringify({ check: 'viewer-mount-gate', dist: DIST, mode: MODE, mounted: false, pageErrors: [message], ...extra })}`);
  process.exit(1);
}

if (!SKIP_BUILD) {
  if (DIST !== DEFAULT_DIST) {
    fail(`--dist cannot be combined with a live build (use --skip-build to inspect a custom dist path: ${DIST})`);
  }
  console.log(`[mount-gate] building viewer in ${VIEWER_DIR} ...`);
  const build = spawnSync('npm', ['run', 'build'], {
    cwd: VIEWER_DIR,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (build.status !== 0) {
    fail(`viewer build failed (npm run build exit ${build.status})`);
  }
  console.log('[mount-gate] build OK');
}

const indexHtmlPath = path.join(DIST, 'index.html');
if (!fs.existsSync(indexHtmlPath)) {
  fail(`dist not found: ${DIST} (run the viewer build first)`);
}
const indexHtml = fs.readFileSync(indexHtmlPath, 'utf-8');
const scriptMatches = [...indexHtml.matchAll(/<script[^>]+src=["']([^"']+)["']/gi)];
if (scriptMatches.length === 0) {
  fail(`corrupt dist: ${indexHtmlPath} references no module/script entry`);
}
for (const m of scriptMatches) {
  const rel = m[1].replace(/^\/+/, '');
  const assetPath = path.join(DIST, rel);
  if (!fs.existsSync(assetPath) || fs.statSync(assetPath).size === 0) {
    fail(`corrupt dist: referenced bundle missing or empty (${rel})`);
  }
}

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
  const file = path.join(DIST, urlPath === '/' ? 'index.html' : urlPath);
  if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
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
  browser = await chromium.launch({
    executablePath,
    args: ['--no-sandbox', '--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader'],
  });
  const page = await browser.newPage();
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') pageErrors.push(`console: ${m.text()}`);
  });
  await page.goto(`http://127.0.0.1:${port}/?mode=${MODE}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => document.body.innerText.includes('Viewer ready'),
    { timeout: TIMEOUT_MS },
  );
  const rootChildren = await page.evaluate(
    () => document.getElementById('root')?.children.length ?? -1,
  );
  const mounted = rootChildren > 0;
  let interaction = null;
  if (mounted && MODE === 'web') {
    // First-interaction smoke (B-05, second bad-build variant): import
    // the synthetic phantom and change frame. The first frame change
    // calls schedulePrefetch, which is the path the dropped-const
    // bundle broke on (ReferenceError on PREFETCH_SETTLE_MS). Skip in
    // desktop/patient mode — no file input there.
    const phantomDir = path.join(ROOT, 'datasets', 'synthetic-ct-phantom');
    const phantom = [1, 2, 3, 4, 5].map((n) =>
      path.join(phantomDir, `IM-000${n}.dcm`),
    );
    const missing = phantom.filter((f) => !fs.existsSync(f));
    if (missing.length > 0) {
      fail(`mount-gate phantom fixture missing: ${missing.join(', ')}`);
    }
    try {
      await page.locator('input[type=file]').first().setInputFiles(phantom);
      await page.getByText('Slice 1 / 5').first().waitFor({ timeout: TIMEOUT_MS });
      await page.locator('input[aria-label^="Frame number"]').first().fill('3');
      await page.getByText('Slice 3 / 5').first().waitFor({ timeout: 15000 });
      // Past the 150 ms prefetch settle window, so the prefetch timer
      // has fired (or been replaced) before the error verdict.
      await page.waitForTimeout(800);
      interaction = 'phantom imported, frame 1 -> 3, prefetch settled';
    } catch (err) {
      fail(`mount-gate interaction smoke failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  const result = {
    check: 'viewer-mount-gate',
    dist: DIST,
    mode: MODE,
    mounted,
    rootChildren,
    interaction,
    pageErrors,
  };
  console.log(`MOUNT_GATE_RESULT ${JSON.stringify(result)}`);
  process.exitCode = mounted && pageErrors.length === 0 ? 0 : 1;
} catch (err) {
  fail(`mount check threw: ${err instanceof Error ? err.message : String(err)}`);
} finally {
  await browser?.close();
  server.close();
}
