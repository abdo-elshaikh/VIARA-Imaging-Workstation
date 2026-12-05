#!/usr/bin/env node
/**
 * Application-level Docker Container Verification (F-015):
 * Verifies the running Docker container serves the exact final viewer distribution
 * (HTML, JS bundle hash match, NOTICE, config.json) AND completes real browser
 * DICOM import, Stack rendering, MPR transition, and non-blank canvas rendering.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DIST = path.join(ROOT, 'apps/viewer/dist');
const DICOM_DIR = path.resolve(
  ROOT,
  '../VIARA_INDEPENDENT_AUDIT/15-remediation/wave3/datasets/sphere_iso_48',
);
const BASE_URL = process.env.VIARA_DOCKER_URL || 'http://127.0.0.1:8089';

function sha256Buf(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

const localIndexJs = fs.readdirSync(path.join(DIST, 'assets')).find((f) => /^index-.*\.js$/.test(f));
assert.ok(localIndexJs, 'Local index-*.js bundle not found');
const localJsSha = sha256Buf(fs.readFileSync(path.join(DIST, 'assets', localIndexJs)));

// 1. Static assets & bundle identity check over HTTP
const htmlRes = await fetch(`${BASE_URL}/`);
assert.equal(htmlRes.status, 200, 'GET / must return 200');
const html = await htmlRes.text();
assert.ok(html.includes(localIndexJs), `Docker index.html must reference ${localIndexJs}`);

const jsRes = await fetch(`${BASE_URL}/assets/${localIndexJs}`);
assert.equal(jsRes.status, 200, `GET /assets/${localIndexJs} must return 200`);
const dockerJsSha = sha256Buf(Buffer.from(await jsRes.arrayBuffer()));
assert.equal(dockerJsSha, localJsSha, 'Docker-served JS bundle SHA-256 must match local build');

const noticeRes = await fetch(`${BASE_URL}/NOTICE`);
assert.equal(noticeRes.status, 200, 'GET /NOTICE must return 200');
const noticeTxt = await noticeRes.text();
assert.ok(noticeTxt.length > 500, 'NOTICE must be non-empty');

const cfgRes = await fetch(`${BASE_URL}/config.json`);
assert.equal(cfgRes.status, 200, 'GET /config.json must return 200');
JSON.parse(await cfgRes.text());

// 2. Real browser DICOM import, Stack & MPR workflow against running Docker container
const browser = await chromium.launch({
  headless: true,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const pageErrors = [];
const consoleErrors = [];
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });

  await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
  await page.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });

  const dicomFiles = fs.readdirSync(DICOM_DIR).filter((f) => f.endsWith('.dcm')).map((f) => path.join(DICOM_DIR, f));
  await page.locator('input[type="file"]').first().setInputFiles(dicomFiles);
  await page.locator('[data-mpr-phase], .viewport-grid').first().waitFor({ timeout: 60000 });
  if ((await page.locator('[data-mpr-phase]').count()) === 0) {
    await page.getByRole('button', { name: 'MPR', exact: true }).click();
  }
  await page.locator('[data-mpr-phase="ready"]').first().waitFor({ timeout: 30000 });
  const mprShot = await page.locator('.viewport-element[data-viewport-id="viara-mpr-axial"]').screenshot();
  assert.ok(mprShot.length > 2000, `MPR canvas screenshot unexpectedly small (${mprShot.length} bytes)`);

  // Switch back to Stack and verify 2D rendering
  await page.locator('.mpr-header button').filter({ hasText: /Back to stack|العودة/ }).first().click();
  await page.locator('.viewport-grid').first().waitFor({ timeout: 20000 });
  const stackShot = await page.locator('.viewport-element').first().screenshot();
  assert.ok(stackShot.length > 2000, `Stack canvas screenshot unexpectedly small (${stackShot.length} bytes)`);

  assert.equal(pageErrors.length, 0, `Page errors in Docker app: ${pageErrors.join('; ')}`);
  assert.equal(consoleErrors.length, 0, `Console errors in Docker app: ${consoleErrors.join('; ')}`);

  console.log(JSON.stringify({
    status: 'PASS',
    baseUrl: BASE_URL,
    deployedBundle: localIndexJs,
    bundleSha256Match: dockerJsSha === localJsSha,
    bundleSha256: dockerJsSha,
    noticeBytes: noticeTxt.length,
    mprAxialScreenshotBytes: mprShot.length,
    stackScreenshotBytes: stackShot.length,
    pageErrors: pageErrors.length,
    consoleErrors: consoleErrors.length,
  }, null, 2));
} finally {
  await browser.close();
}
