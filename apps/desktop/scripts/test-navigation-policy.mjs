#!/usr/bin/env node
/**
 * test-navigation-policy.mjs — unit tests for the desktop navigation /
 * new-window policy (A6-03, apps/desktop/src/navigationPolicy.ts).
 *
 * Runs against the COMPILED module (apps/desktop/dist/) — run
 * `npm run build:main` first (the `test:navigation-policy` script
 * does). Plain node:test, no Electron: the module under test is pure,
 * and the Electron wiring in main.ts (setWindowOpenHandler /
 * will-navigate / will-attach-webview) is covered by the desktop
 * smoke test's navigation probes (window.open returns null, the URL
 * never leaves the viewer document).
 *
 * Usage: npm run test:navigation-policy   (from apps/desktop)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  ALLOWED_EXTERNAL_ORIGINS,
  decideNavigation,
  decideWebviewAttach,
  decideWindowOpen,
  isViewerDocumentUrl,
} = require('../dist/navigationPolicy.js');

const VIEWER_FILE_URL = 'file:///opt/viara/viewer-dist/index.html?mode=desktop';
const VIEWER_DEV_URL = 'http://localhost:5173/?mode=desktop';

test('window.open is denied for every origin today (allow-list is empty)', () => {
  assert.deepEqual(decideWindowOpen('https://example.com/'), { action: 'deny' });
  assert.deepEqual(decideWindowOpen('https://viara.example/help'), { action: 'deny' });
  assert.deepEqual(decideWindowOpen('http://localhost:5173/'), { action: 'deny' });
});

test('window.open is denied for non-http(s) schemes and unparseable URLs', () => {
  assert.deepEqual(decideWindowOpen('file:///etc/passwd'), { action: 'deny' });
  assert.deepEqual(decideWindowOpen('javascript:alert(1)'), { action: 'deny' });
  assert.deepEqual(decideWindowOpen('data:text/html,<script>alert(1)</script>'), {
    action: 'deny',
  });
  assert.deepEqual(decideWindowOpen('not a url at all'), { action: 'deny' });
  assert.deepEqual(decideWindowOpen(''), { action: 'deny' });
});

test('the allow-list is empty: no external origin may open in the browser yet', () => {
  assert.equal(ALLOWED_EXTERNAL_ORIGINS.size, 0);
});

test('navigation to the viewer document itself is allowed (same file, any query)', () => {
  assert.equal(isViewerDocumentUrl(VIEWER_FILE_URL, VIEWER_FILE_URL), true);
  assert.equal(
    isViewerDocumentUrl('file:///opt/viara/viewer-dist/index.html', VIEWER_FILE_URL),
    true,
  );
  assert.equal(
    isViewerDocumentUrl('file:///opt/viara/viewer-dist/index.html?mode=patient', VIEWER_FILE_URL),
    true,
  );
});

test('navigation away from the viewer document is denied', () => {
  assert.equal(decideNavigation('https://example.com/', VIEWER_FILE_URL), false);
  assert.equal(
    decideNavigation('file:///opt/viara/viewer-dist/other.html', VIEWER_FILE_URL),
    false,
  );
  assert.equal(decideNavigation('file:///etc/passwd', VIEWER_FILE_URL), false);
  assert.equal(decideNavigation('https://viara.tailcdb840.ts.net/', VIEWER_FILE_URL), false);
  assert.equal(decideNavigation('not a url', VIEWER_FILE_URL), false);
});

test('dev-server viewer: same origin + path allowed, anything else denied', () => {
  assert.equal(isViewerDocumentUrl(VIEWER_DEV_URL, VIEWER_DEV_URL), true);
  assert.equal(
    isViewerDocumentUrl('http://localhost:5173/?mode=patient', VIEWER_DEV_URL),
    true,
  );
  assert.equal(decideNavigation('http://localhost:5173/other', VIEWER_DEV_URL), false);
  assert.equal(decideNavigation('http://localhost:9999/', VIEWER_DEV_URL), false);
  assert.equal(decideNavigation('https://example.com/', VIEWER_DEV_URL), false);
});

test('webview attach is always denied', () => {
  assert.equal(decideWebviewAttach(), 'deny');
});
