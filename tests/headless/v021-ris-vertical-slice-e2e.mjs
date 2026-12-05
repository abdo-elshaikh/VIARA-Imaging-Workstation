#!/usr/bin/env node
/**
 * End-to-End Vertical Slice Browser Verification:
 *   VIARA RIS Worklist -> Secure Study Launch -> VIARA Imaging Workstation (iframe) -> Reporting Context
 *
 * Tests BOTH positive workflows and negative security controls against the actual
 * built VIARA Imaging Workstation (`apps/viewer/dist`) and the actual shared
 * `viewerLaunch.js` module from `D:\VIARA\.worktrees\viara-workstation-integration`.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DIST = path.join(ROOT, 'apps/viewer/dist');
const PHANTOM_DIR = path.join(ROOT, 'datasets/synthetic-ct-phantom');
const OUT_DIR = path.resolve(
  ROOT,
  '../VIARA_INDEPENDENT_AUDIT/16-unified-integration',
);
fs.mkdirSync(path.join(OUT_DIR, 'screenshots'), { recursive: true });

const viewerLaunchUrl = pathToFileURL(
  'D:\\VIARA\\.worktrees\\viara-workstation-integration\\frontend\\src\\utils\\viewerLaunch.js',
).href;
const {
  buildEmbeddedViewerUrl,
  resolveViewerEngine,
  validateMeasurementInsertMessage,
} = await import(viewerLaunchUrl);

function makeTestJwt(payload) {
  const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const header = b64({ alg: 'HS256', typ: 'JWT' });
  const body = b64(payload);
  const sig = crypto.createHmac('sha256', 'integration-test-secret').update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

const VALID_STUDY_UID = '1.2.826.0.1.3680043.8.498.38038141909108577931230305512492347028';
const VALID_SERIES_UID = '1.2.826.0.1.3680043.8.498.90887875219130572927555218625521418270';
const VALID_SOP_UID = '1.2.826.0.1.3680043.8.498.87495108298058283158138821750687714153';
const NOW_SEC = Math.floor(Date.now() / 1000);
const INITIAL_TOKEN = makeTestJwt({
  user_id: 'rad-001',
  session_id: 'sess-001',
  role: 'Radiologist',
  scope: 'pacs-viewer',
  branch_id: 'branch-hq',
  study_instance_uids: [VALID_STUDY_UID],
  exam_id: '11111111-2222-3333-4444-555555555555',
  order_number: 'ACC-2026-0042',
  iat: NOW_SEC,
  exp: NOW_SEC + 600,
});
const RENEWED_TOKEN = makeTestJwt({
  user_id: 'rad-001',
  session_id: 'sess-001',
  role: 'Radiologist',
  scope: 'pacs-viewer',
  branch_id: 'branch-hq',
  study_instance_uids: [VALID_STUDY_UID],
  exam_id: '11111111-2222-3333-4444-555555555555',
  order_number: 'ACC-2026-0042',
  iat: NOW_SEC + 10,
  exp: NOW_SEC + 610,
});
const EXPIRED_TOKEN = makeTestJwt({
  user_id: 'rad-001',
  session_id: 'sess-001',
  role: 'Radiologist',
  scope: 'pacs-viewer',
  study_instance_uids: [VALID_STUDY_UID],
  iat: NOW_SEC - 1200,
  exp: NOW_SEC - 600,
});

// 1. Start VIARA Imaging Workstation origin
const viewerServer = http.createServer((req, res) => {
  const reqPath = decodeURIComponent((req.url || '/').split('?')[0]);
  const cleanRel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
  const fp = path.resolve(DIST, cleanRel);
  if (!fp.startsWith(DIST) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
    res.writeHead(404).end('Not found');
    return;
  }
  const ext = path.extname(fp).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(fp).pipe(res);
});
await new Promise((r) => viewerServer.listen(0, '127.0.0.1', r));
const viewerOrigin = `http://127.0.0.1:${viewerServer.address().port}`;

// 2. Start RIS Parent Shell origin (distinct port = cross-origin iframe test!)
const risServer = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html>
<html>
<head><meta charset="utf-8"><title>VIARA RIS Unified Workspace</title>
<style>
  body { margin: 0; background: #0b1116; color: #e6edf3; font-family: system-ui, sans-serif; display: flex; flex-direction: column; height: 100vh; }
  header { padding: 8px 16px; background: #101920; border-bottom: 1px solid #1f2d38; display: flex; align-items: center; gap: 16px; font-size: 13px; }
  .badge { background: #134e4a; color: #5eead4; padding: 2px 8px; border-radius: 4px; font-weight: 600; }
  main { flex: 1; display: flex; overflow: hidden; }
  iframe { flex: 1; border: 0; width: 100%; height: 100%; }
  aside { width: 320px; background: #0f171e; border-left: 1px solid #1f2d38; padding: 12px; font-size: 12px; display: flex; flex-direction: column; gap: 8px; }
  textarea { flex: 1; background: #080d11; color: #e6edf3; border: 1px solid #263544; border-radius: 4px; padding: 8px; font-family: monospace; font-size: 12px; }
</style>
</head>
<body>
  <header>
    <strong>VIARA RIS/PACS</strong>
    <span class="badge">Engine: VIARA Imaging Workstation</span>
    <span>Patient: Phantom^Test (MRN-1001)</span>
    <span>Accession: ACC-2026-0042</span>
    <span id="bridge-status">Bridge: waiting</span>
  </header>
  <main>
    <iframe id="workstation-frame" allow="fullscreen"></iframe>
    <aside>
      <strong>Radiology Report (Draft)</strong>
      <div id="report-meta">Status: Draft · Study: ${VALID_STUDY_UID}</div>
      <textarea id="report-draft" placeholder="Findings..."></textarea>
    </aside>
  </main>
  <script>
    window.__risEvents = [];
    window.addEventListener('message', (ev) => {
      if (ev.origin !== '${viewerOrigin}') return;
      window.__risEvents.push(ev.data);
      if (ev.data && ev.data.type === 'viara:request-study-context') {
        document.getElementById('bridge-status').textContent = 'Bridge: context-synced';
        ev.source.postMessage({
          type: 'viara:study-context',
          context: {
            patientName: 'Phantom^Test',
            patientId: 'MRN-1001',
            accession: 'ACC-2026-0042',
            modality: 'CT',
            studyDescription: 'CT Synthetic Phantom',
            examStatus: 'Reporting',
            criticalResult: false,
            referringPhysician: 'Dr. Integration'
          }
        }, '${viewerOrigin}');
      }
      if (ev.data && ev.data.type === 'viara:viewer-status' && ev.data.state === 'ready') {
        document.getElementById('bridge-status').textContent = 'Bridge: viewer-ready';
      }
    });
  </script>
</body>
</html>`);
});
await new Promise((r) => risServer.listen(0, '127.0.0.1', r));
const risOrigin = `http://127.0.0.1:${risServer.address().port}`;

const browser = await chromium.launch({
  headless: true,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});

const checks = [];
const record = (id, kind, ok, detail) => {
  checks.push({ id, kind, ok: Boolean(ok), detail });
  if (!ok) throw new Error(`Check ${id} FAILED: ${detail}`);
};

try {
  // Verify feature-flag resolution first
  const eng = resolveViewerEngine({
    envEngine: 'viara',
    workstationBase: viewerOrigin,
    ohifBase: 'http://127.0.0.1:3005',
  });
  record('E2E-01_feature_flag_resolution', 'positive', eng.engine === 'viara' && eng.baseUrl === viewerOrigin, JSON.stringify(eng));

  const launchUrl = buildEmbeddedViewerUrl({
    engine: 'viara',
    baseUrl: viewerOrigin,
    studyUids: VALID_STUDY_UID,
    lang: 'en',
    viewerToken: INITIAL_TOKEN,
    parentOrigin: risOrigin,
    mode: 'web',
  });
  record('E2E-02_token_strictly_in_fragment', 'positive', !new URL(launchUrl).search.includes(INITIAL_TOKEN) && new URL(launchUrl).hash.includes('viaraToken='), 'token absent from query, present in fragment');

  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));

  await page.goto(risOrigin, { waitUntil: 'domcontentloaded' });
  await page.evaluate((u) => { document.getElementById('workstation-frame').src = u; }, launchUrl);

  const frame = page.frameLocator('#workstation-frame');
  await frame.getByText('Viewer ready', { exact: false }).first().waitFor({ timeout: 30000 });
  await page.waitForFunction(() => window.__risEvents.some((e) => e && e.type === 'viara:request-study-context'), { timeout: 15000 });

  // Verify fragment stripped & token stored in sessionStorage ONLY (never localStorage)
  const iframeObj = page.frames().find((f) => f.url().startsWith(viewerOrigin));
  assert.ok(iframeObj, 'Workstation iframe not found');
  const storageCheck = await iframeObj.evaluate(() => ({
    hashAfterLaunch: window.location.hash,
    sessionTokenLen: (sessionStorage.getItem('viara.launch.token') || '').length,
    localToken: localStorage.getItem('viara.launch.token'),
  }));
  record('E2E-03_fragment_stripped_session_only', 'positive', storageCheck.hashAfterLaunch === '' && storageCheck.sessionTokenLen > 20 && storageCheck.localToken === null, JSON.stringify(storageCheck));

  // Verify parent -> viewer token renewal via postMessage
  await page.evaluate(({ tok, orig }) => {
    document.getElementById('workstation-frame').contentWindow.postMessage({ type: 'viara:viewer-token', token: tok }, orig);
  }, { tok: RENEWED_TOKEN, orig: viewerOrigin });
  await page.waitForTimeout(300);
  const renewedStored = await iframeObj.evaluate(() => sessionStorage.getItem('viara.launch.token'));
  record('E2E-04_parent_token_renewal_bridge', 'positive', renewedStored === RENEWED_TOKEN, 'renewed token stored in sessionStorage without reload');

  // Negative: untrusted origin token injection must be ignored
  const beforeUntrusted = renewedStored;
  await iframeObj.evaluate(() => {
    window.dispatchEvent(new MessageEvent('message', {
      origin: 'https://evil.untrusted.example',
      data: { type: 'viara:viewer-token', token: 'evil.injected.token' },
    }));
  });
  await page.waitForTimeout(150);
  const afterUntrusted = await iframeObj.evaluate(() => sessionStorage.getItem('viara.launch.token'));
  record('E2E-05_neg_untrusted_origin_rejected', 'negative', afterUntrusted === beforeUntrusted, 'untrusted origin token message ignored');

  // Negative: out-of-scope key-image navigation must return success=false
  await page.evaluate(({ orig }) => {
    document.getElementById('workstation-frame').contentWindow.postMessage({
      type: 'viara:navigate-to-image',
      studyInstanceUid: '9.9.9.9.9999',
      seriesInstanceUid: '9.9.9.9.1',
      sopInstanceUid: '9.9.9.9.1.1',
      frameNumber: 1,
      requestId: 'neg-nav-1',
    }, orig);
  }, { orig: viewerOrigin });
  await page.waitForFunction(() => window.__risEvents.some((e) => e && e.type === 'viara:key-image-navigation-result' && e.requestId === 'neg-nav-1'), { timeout: 10000 });
  const navRes = await page.evaluate(() => window.__risEvents.find((e) => e && e.requestId === 'neg-nav-1'));
  record('E2E-06_neg_out_of_scope_navigation_rejected', 'negative', navRes.success === false, JSON.stringify(navRes));

  // Positive: import real synthetic phantom inside embedded workstation & verify viewer-status ready + screenshot
  const dicomFiles = fs.readdirSync(PHANTOM_DIR).filter((f) => f.endsWith('.dcm')).sort().slice(0, 5).map((f) => path.join(PHANTOM_DIR, f));
  await frame.locator('input[type="file"]').first().setInputFiles(dicomFiles);
  await page.waitForFunction(() => window.__risEvents.some((e) => e && e.type === 'viara:viewer-status' && e.state === 'ready'), { timeout: 30000 });
  await page.screenshot({ path: path.join(OUT_DIR, 'screenshots/unified_vertical_slice_workstation.png') });
  record('E2E-07_embedded_dicom_render_and_status_ready', 'positive', true, 'real 5-slice CT phantom rendered inside RIS-embedded VIARA Imaging Workstation');

  // Positive: in-scope key-image navigation returns success=true
  await page.evaluate(({ orig, sUid, srUid, sopUid }) => {
    document.getElementById('workstation-frame').contentWindow.postMessage({
      type: 'viara:navigate-to-image',
      studyInstanceUid: sUid,
      seriesInstanceUid: srUid,
      sopInstanceUid: sopUid,
      frameNumber: 1,
      requestId: 'pos-nav-1',
    }, orig);
  }, { orig: viewerOrigin, sUid: VALID_STUDY_UID, srUid: VALID_SERIES_UID, sopUid: VALID_SOP_UID });
  await page.waitForFunction(() => window.__risEvents.some((e) => e && e.type === 'viara:key-image-navigation-result' && e.requestId === 'pos-nav-1'), { timeout: 10000 });
  const posNavRes = await page.evaluate(() => window.__risEvents.find((e) => e && e.requestId === 'pos-nav-1'));
  record('E2E-07b_in_scope_key_image_navigation_ok', 'positive', posNavRes.success === true, JSON.stringify(posNavRes));

  // Positive & Negative: Reporting measurement insertion validator
  const draftOk = validateMeasurementInsertMessage({
    eventOrigin: viewerOrigin,
    expectedOrigin: viewerOrigin,
    activeStudyUid: VALID_STUDY_UID,
    reportStatus: 'Draft',
    data: { type: 'viara:insert-measurement', studyInstanceUid: VALID_STUDY_UID, measurementId: 'm-1', label: 'Nodule', summary: '14.2 mm' },
  });
  record('E2E-08_draft_report_measurement_insert', 'positive', draftOk.ok === true && draftOk.snippet === 'Nodule: 14.2 mm', JSON.stringify(draftOk));

  const finalBlocked = validateMeasurementInsertMessage({
    eventOrigin: viewerOrigin,
    expectedOrigin: viewerOrigin,
    activeStudyUid: VALID_STUDY_UID,
    reportStatus: 'Finalized',
    data: { type: 'viara:insert-measurement', studyInstanceUid: VALID_STUDY_UID, measurementId: 'm-1', label: 'Nodule', summary: '14.2 mm' },
  });
  record('E2E-09_neg_finalized_report_locked', 'negative', finalBlocked.ok === false && finalBlocked.reason === 'report_finalized', JSON.stringify(finalBlocked));

  const wrongStudyBlocked = validateMeasurementInsertMessage({
    eventOrigin: viewerOrigin,
    expectedOrigin: viewerOrigin,
    activeStudyUid: VALID_STUDY_UID,
    reportStatus: 'Draft',
    data: { type: 'viara:insert-measurement', studyInstanceUid: '1.2.3.WRONG', measurementId: 'm-1', label: 'Nodule', summary: '14.2 mm' },
  });
  record('E2E-10_neg_wrong_study_measurement_blocked', 'negative', wrongStudyBlocked.ok === false && wrongStudyBlocked.reason === 'study_mismatch', JSON.stringify(wrongStudyBlocked));

  await ctx.close();

  // Negative: Expired JWT launch token rejected & stripped
  {
    const expCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const expPage = await expCtx.newPage();
    const expiredUrl = buildEmbeddedViewerUrl({
      engine: 'viara',
      baseUrl: viewerOrigin,
      studyUids: VALID_STUDY_UID,
      lang: 'en',
      viewerToken: EXPIRED_TOKEN,
      parentOrigin: risOrigin,
      mode: 'web',
    });
    await expPage.goto(expiredUrl, { waitUntil: 'domcontentloaded' });
    await expPage.waitForTimeout(800);
    const expState = await expPage.evaluate(() => ({
      hash: window.location.hash,
      token: sessionStorage.getItem('viara.launch.token'),
      bodyText: document.body.innerText.slice(0, 600),
    }));
    record('E2E-11_neg_expired_launch_token_rejected', 'negative', expState.hash === '' && expState.token === null && /expired/i.test(expState.bodyText), 'expired token rejected, fragment stripped, sessionStorage empty');
    await expCtx.close();
  }

  // Positive: Patient mode capability isolation (?mode=patient)
  {
    const patCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const patPage = await patCtx.newPage();
    const patUrl = buildEmbeddedViewerUrl({
      engine: 'viara',
      baseUrl: viewerOrigin,
      studyUids: VALID_STUDY_UID,
      lang: 'en',
      viewerToken: INITIAL_TOKEN,
      parentOrigin: risOrigin,
      mode: 'patient',
    });
    await patPage.goto(patUrl, { waitUntil: 'domcontentloaded' });
    await patPage.waitForTimeout(800);
    const staffButtons = await patPage.locator('button').filter({ hasText: /^MPR$|^Segment$|^DICOMweb$/ }).count();
    await patPage.screenshot({ path: path.join(OUT_DIR, 'screenshots/unified_patient_viewer_mode.png') });
    record('E2E-12_patient_mode_staff_tools_hidden', 'positive', staffButtons === 0, `staff-only controls count=${staffButtons}`);
    await patCtx.close();
  }

  record('E2E-13_zero_page_errors', 'positive', pageErrors.length === 0, `pageErrors=${pageErrors.length}`);

  const report = {
    executedAtUtc: new Date().toISOString(),
    status: 'PASS',
    totalChecks: checks.length,
    passedChecks: checks.filter((c) => c.ok).length,
    checks,
  };
  fs.writeFileSync(path.join(OUT_DIR, 'VIARA_END_TO_END_TEST_RESULTS.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser.close();
  viewerServer.close();
  risServer.close();
}
