#!/usr/bin/env node
/**
 * IMG-05 Real PACS (Isolated Orthanc 26.11.1 + OrthancDicomWeb.dll) STOW -> QIDO -> WADO Verification.
 *
 * Spawns a completely isolated temporary Orthanc PACS process on localhost
 * using a temporary storage/index directory in os.tmpdir() and ephemeral ports,
 * compiles apps/viewer/src/lib/dicomweb.ts with esbuild, and verifies real
 * DICOMweb STOW-RS / QIDO-RS / WADO-RS interoperability, HTTP 401 rejection,
 * partial/corrupt rejection, duplicate SOP idempotence, and AbortController cancel.
 *
 * Uses synthetic phantom DICOMs only (`datasets/synthetic-ct-phantom/` +
 * `datasets/synthetic-corrupt-phantom/`). Never touches existing Orthanc data.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const VIEWER = path.join(ROOT, 'apps/viewer');
const ARTIFACTS = path.join(ROOT, 'artifacts/validation');
fs.mkdirSync(ARTIFACTS, { recursive: true });

const require = createRequire(import.meta.url);
const esbuild = require(path.join(VIEWER, 'node_modules/esbuild'));
const dicomParser = require(path.join(VIEWER, 'node_modules/dicom-parser'));

const ORTHANC_EXE = process.env.ORTHANC_EXE || 'C:\\Program Files\\Orthanc Server\\Orthanc.exe';
const ORTHANC_DICOMWEB_DLL =
  process.env.ORTHANC_DICOMWEB_DLL || 'C:\\Program Files\\Orthanc Server\\Plugins\\OrthancDicomWeb.dll';

if (!fs.existsSync(ORTHANC_EXE) || !fs.existsSync(ORTHANC_DICOMWEB_DLL)) {
  console.error(`Orthanc binary/plugin not found: ${ORTHANC_EXE}`);
  process.exit(2);
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
    s.on('error', reject);
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

const results = [];
function check(name, ok, details) {
  results.push({ name, ok: !!ok, details });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  :: ${typeof details === 'string' ? details : JSON.stringify(details)}`);
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'viara-orthanc-isolated-'));
const STORAGE_DIR = path.join(TMP, 'storage');
const INDEX_DIR = path.join(TMP, 'index');
fs.mkdirSync(STORAGE_DIR, { recursive: true });
fs.mkdirSync(INDEX_DIR, { recursive: true });

const httpPort = await getFreePort();
const dicomPort = await getFreePort();
const AUTH_USER = 'viara_pacs';
const AUTH_PASS = 'isolated-v021-secret';
const authHeaderGood = 'Basic ' + Buffer.from(`${AUTH_USER}:${AUTH_PASS}`).toString('base64');
const authHeaderBad = 'Basic ' + Buffer.from(`${AUTH_USER}:wrong-password`).toString('base64');

const orthancConfig = {
  Name: 'VIARA-Isolated-V021-PACS',
  StorageDirectory: STORAGE_DIR.replace(/\\/g, '/'),
  IndexDirectory: INDEX_DIR.replace(/\\/g, '/'),
  HttpPort: httpPort,
  DicomPort: dicomPort,
  RemoteAccessAllowed: false,
  AuthenticationEnabled: true,
  RegisteredUsers: {
    [AUTH_USER]: AUTH_PASS,
  },
  Plugins: [ORTHANC_DICOMWEB_DLL.replace(/\\/g, '/')],
  DicomWeb: {
    Enable: true,
    Root: '/dicom-web/',
    EnableWado: true,
    WadoRoot: '/wado',
    Ssl: false,
  },
};

const cfgPath = path.join(TMP, 'orthanc.json');
fs.writeFileSync(cfgPath, JSON.stringify(orthancConfig, null, 2));

// Bundle apps/viewer/src/lib/dicomweb.ts into TMP so we execute exact production TS logic
const bundledPath = path.join(TMP, 'dicomweb.mjs');
await esbuild.build({
  entryPoints: [path.join(VIEWER, 'src/lib/dicomweb.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: bundledPath,
  external: ['@cornerstonejs/*'],
  logLevel: 'silent',
});
const dicomweb = await import(pathToFileURL(bundledPath).href);

const orthancLog = [];
const child = spawn(ORTHANC_EXE, [cfgPath], {
  cwd: TMP,
  stdio: ['ignore', 'pipe', 'pipe'],
});
child.stdout.on('data', (d) => orthancLog.push(d.toString()));
child.stderr.on('data', (d) => orthancLog.push(d.toString()));

const baseUrl = `http://127.0.0.1:${httpPort}/dicom-web`;
let serverVersion = 'unknown';

try {
  // Wait for Orthanc /system endpoint to come online
  let ready = false;
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${httpPort}/system`, {
        headers: { Authorization: authHeaderGood },
      });
      if (r.ok) {
        const sys = await r.json();
        serverVersion = sys.Version ?? 'unknown';
        ready = true;
        break;
      }
    } catch {
      /* waiting */
    }
    await sleep(250);
  }
  if (!ready) {
    throw new Error(`Isolated Orthanc failed to start:\n${orthancLog.join('')}`);
  }
  check('Isolated Orthanc started cleanly', true, `Orthanc ${serverVersion} on 127.0.0.1:${httpPort}`);

  const phantomPaths = [1, 2, 3, 4, 5].map((n) =>
    path.join(ROOT, 'datasets/synthetic-ct-phantom', `IM-000${n}.dcm`),
  );
  const phantomBytes = phantomPaths.map((p) => new Uint8Array(fs.readFileSync(p)));
  const expectedMeta = phantomBytes.map((b) => {
    const ds = dicomParser.parseDicom(b);
    return {
      studyUid: ds.string('x0020000d'),
      seriesUid: ds.string('x0020000e'),
      sopUid: ds.string('x00080018'),
    };
  });
  const studyUid = expectedMeta[0].studyUid;
  const seriesUid = expectedMeta[0].seriesUid;
  const expectedSopSet = new Set(expectedMeta.map((m) => m.sopUid));

  // 1. Wrong credentials -> HTTP 401 raises explicit DicomWebError (token-expired)
  let unauthErr = null;
  try {
    await dicomweb.storeInstances(baseUrl, authHeaderBad, [phantomBytes[0]], {
      maxRetries: 0,
    });
  } catch (err) {
    unauthErr = err;
  }
  check(
    'IMG-05 HTTP 401 unauthorized STOW throws DicomWebError(token-expired, 401)',
    unauthErr instanceof dicomweb.DicomWebError && unauthErr.kind === 'token-expired' && unauthErr.status === 401,
    unauthErr ? { kind: unauthErr.kind, status: unauthErr.status, message: unauthErr.message } : 'no error thrown',
  );

  // 2. Valid 5-instance synthetic CT batch STOW -> HTTP 200 + ReferencedSOPSequence verified
  const storeRes = await dicomweb.storeInstances(baseUrl, authHeaderGood, phantomBytes);
  const returnedSops = new Set(storeRes.referencedSopUids);
  const allMatched =
    storeRes.storedCount === 5 &&
    expectedMeta.every((m) => returnedSops.has(m.sopUid));
  check(
    'IMG-05 real Orthanc STOW 5-slice phantom stored + ReferencedSOPSequence verified',
    storeRes.outcome === 'stored' && storeRes.status === 200 && allMatched && storeRes.failedCount === 0,
    {
      outcome: storeRes.outcome,
      status: storeRes.status,
      storedCount: storeRes.storedCount,
      failedCount: storeRes.failedCount,
      firstSop: storeRes.referencedSopUids[0],
    },
  );

  // 3. QIDO-RS persistence check (Study -> Series -> Instances)
  const studies = await dicomweb.searchStudies(baseUrl, authHeaderGood, { patientID: 'VIARA-PHANTOM-001' });
  const matchedStudy = studies.find((s) => s.studyInstanceUID === studyUid);
  const series = await dicomweb.listSeries(baseUrl, authHeaderGood, studyUid);
  const matchedSeries = series.find((s) => s.seriesInstanceUID === seriesUid);
  const qidoInstances = await dicomweb.listInstances(baseUrl, authHeaderGood, studyUid, seriesUid);
  const qidoSopSet = new Set(qidoInstances.map((i) => i.sopInstanceUID));
  check(
    'IMG-05 QIDO-RS discovers STOWed Study/Series and all 5 SOPInstanceUIDs',
    Boolean(matchedStudy) &&
      Boolean(matchedSeries) &&
      qidoInstances.length === 5 &&
      [...expectedSopSet].every((u) => qidoSopSet.has(u)),
    {
      studyFound: Boolean(matchedStudy),
      studyInstances: matchedStudy?.numberOfInstances,
      seriesFound: Boolean(matchedSeries),
      qidoInstanceCount: qidoInstances.length,
    },
  );

  // 4. WADO-RS Part-10 retrieval + SOP & PixelData parity verification
  const targetMeta = expectedMeta[2]; // middle slice z=0 with markers A, B, C
  const fetchedBuf = await dicomweb.fetchInstance(
    baseUrl,
    authHeaderGood,
    studyUid,
    seriesUid,
    targetMeta.sopUid,
  );
  const fetched = new Uint8Array(fetchedBuf);
  const fetchedDs = dicomParser.parseDicom(fetched);
  const fetchedSop = fetchedDs.string('x00080018');
  const origDs = dicomParser.parseDicom(phantomBytes[2]);
  const origPxTag = origDs.elements.x7fe00010;
  const fetchedPxTag = fetchedDs.elements.x7fe00010;
  const origPx = phantomBytes[2].subarray(origPxTag.dataOffset, origPxTag.dataOffset + origPxTag.length);
  const fetchedPx = fetched.subarray(fetchedPxTag.dataOffset, fetchedPxTag.dataOffset + fetchedPxTag.length);
  const pxIdentical =
    origPx.length === fetchedPx.length && origPx.every((v, i) => v === fetchedPx[i]);
  check(
    'IMG-05 WADO-RS retrieves middle slice with identical SOPInstanceUID and lossless PixelData',
    fetchedSop === targetMeta.sopUid && pxIdentical,
    { fetchedSop, expectedSop: targetMeta.sopUid, pixelBytes: fetchedPx.length, pxIdentical },
  );

  // 5. Duplicate SOP re-upload (idempotency vs Orthanc behavior)
  const dupRes = await dicomweb.storeInstances(baseUrl, authHeaderGood, phantomBytes);
  const postDupInstances = await dicomweb.listInstances(baseUrl, authHeaderGood, studyUid, seriesUid);
  check(
    'IMG-05 duplicate SOP STOW preserves 5 instances without duplication',
    postDupInstances.length === 5 && (dupRes.outcome === 'stored' || dupRes.outcome === 'partial'),
    {
      dupOutcome: dupRes.outcome,
      dupStatus: dupRes.status,
      storedCount: dupRes.storedCount,
      failedCount: dupRes.failedCount,
      qidoInstancesAfterDup: postDupInstances.length,
    },
  );

  // 6. Mixed corrupt + valid instance batch against real Orthanc
  const truncatedBytes = new Uint8Array(
    fs.readFileSync(path.join(ROOT, 'datasets/synthetic-corrupt-phantom/TRUNCATED-0001.dcm')),
  );
  const singleRoiBytes = new Uint8Array(
    fs.readFileSync(path.join(ROOT, 'datasets/synthetic-roi-phantom/ROI-0001.dcm')),
  );
  const roiDs = dicomParser.parseDicom(singleRoiBytes);
  const roiSop = roiDs.string('x00080018');
  let mixedRes = null;
  let mixedErr = null;
  try {
    mixedRes = await dicomweb.storeInstances(baseUrl, authHeaderGood, [
      singleRoiBytes,
      truncatedBytes,
    ], { maxRetries: 0 });
  } catch (err) {
    mixedErr = err;
  }
  // Orthanc rejects the malformed DICOM part: either partial (202/409 storing ROI-0001 only) or explicit DicomWebError, NEVER storedCount===2!
  check(
    'IMG-05 mixed valid+corrupt batch NEVER claims 2/2 stored',
    mixedErr !== null ||
      (mixedRes !== null &&
        mixedRes.storedCount <= 1 &&
        mixedRes.outcome !== 'stored' &&
        (mixedRes.failedCount >= 1 || mixedRes.unknownCount >= 1)),
    mixedErr
      ? { threwError: mixedErr.message, status: mixedErr.status }
      : {
          outcome: mixedRes.outcome,
          status: mixedRes.status,
          storedCount: mixedRes.storedCount,
          failedCount: mixedRes.failedCount,
          unknownCount: mixedRes.unknownCount,
          roiPersisted: mixedRes.referencedSopUids.includes(roiSop),
          failures: mixedRes.failedInstances,
        },
  );

  // 7. Cancellation via AbortController
  const cancelCtrl = new AbortController();
  cancelCtrl.abort();
  let cancelledCleanly = false;
  let cancelMsg = '';
  try {
    await dicomweb.storeInstances(baseUrl, authHeaderGood, phantomBytes, { signal: cancelCtrl.signal });
  } catch (err) {
    cancelledCleanly = err instanceof Error && err.message === 'DICOMweb request cancelled.';
    cancelMsg = err instanceof Error ? err.message : String(err);
  }
  check('IMG-05 AbortController cancels STOW upload cleanly', cancelledCleanly, { cancelledCleanly, cancelMsg });
} finally {
  child.kill('SIGKILL');
  await sleep(600);
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore late lock */ }
}

const outPath = path.resolve(
  process.env.V021_ORTHANC_RESULTS ?? path.join(ARTIFACTS, 'v021-orthanc-stow-results.json'),
);
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(
  outPath,
  JSON.stringify(
    {
      timestamp: new Date().toISOString(),
      pacs: `Orthanc ${serverVersion} + OrthancDicomWeb.dll (isolated temporary storage)`,
      passed: results.filter((r) => r.ok).length,
      total: results.length,
      results,
    },
    null,
    2,
  ),
);

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} Orthanc real-PACS checks passed`);
if (failed.length > 0) process.exit(1);
