#!/usr/bin/env node
/**
 * Wave 2 Isolated Real Orthanc Interoperability Test (F-007, F-008, F-013, F-003).
 *
 * Uses an ephemeral isolated Orthanc instance in os.tmpdir() on random loopback ports
 * (zero modification to any persistent Orthanc storage or external server):
 *  1. Generates a multi-series (3 series, 7 instances) Part-10 study + VIARA SEG object
 *  2. Multi-chunk STOW-RS upload -> QIDO-RS `/studies` count check: verifies 0020,1206 === 3 (series)
 *     and 0020,1208 === 7 (instances), NEVER confusing series count with instance count!
 *  3. QIDO-RS vs WADO-RS Patient Identity verification (`verifyQidoWadoIdentity`) with real
 *     authoritative SeriesInstanceUID + SOPInstanceUID sets from Orthanc QIDO responses.
 *  4. Multi-chunk STOW-RS mid-batch failure against Orthanc: chunk 1 valid DICOMs stored -> chunk 2
 *     corrupt payload refused by Orthanc -> chunk 3 skipped -> verifies chunk 1 confirmed SOPs preserved!
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const VIEWER = path.join(ROOT, 'apps/viewer');
const require = createRequire(import.meta.url);
const esbuild = require(path.join(VIEWER, 'node_modules/esbuild'));
const dicomParser = require(path.join(VIEWER, 'node_modules/dicom-parser'));

const ORTHANC_EXE = process.env.ORTHANC_EXE || 'C:\\Program Files\\Orthanc Server\\Orthanc.exe';
const ORTHANC_DICOMWEB_DLL =
  process.env.ORTHANC_DICOMWEB_DLL || 'C:\\Program Files\\Orthanc Server\\Plugins\\OrthancDicomWeb.dll';

if (!fs.existsSync(ORTHANC_EXE) || !fs.existsSync(ORTHANC_DICOMWEB_DLL)) {
  console.error(`BLOCKED: Orthanc binary/plugin not found (${ORTHANC_EXE})`);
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
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function buildSyntheticPart10({ studyUID, seriesUID, sopUID, patientID, issuer, seriesNum, instNum }) {
  const els = [];
  const str = (g, e, vr, val) => {
    let b = Buffer.from(val, 'utf8');
    if (b.length % 2 === 1) b = Buffer.concat([b, Buffer.from([vr === 'UI' ? 0x00 : 0x20])]);
    const hdr = Buffer.alloc(8);
    hdr.writeUInt16LE(g, 0);
    hdr.writeUInt16LE(e, 2);
    hdr.write(vr, 4, 2, 'ascii');
    hdr.writeUInt16LE(b.length, 6);
    els.push({ tag: (g << 16) | e, buf: Buffer.concat([hdr, b]) });
  };
  const u16 = (g, e, val) => {
    const hdr = Buffer.alloc(10);
    hdr.writeUInt16LE(g, 0);
    hdr.writeUInt16LE(e, 2);
    hdr.write('US', 4, 2, 'ascii');
    hdr.writeUInt16LE(2, 6);
    hdr.writeUInt16LE(val, 8);
    els.push({ tag: (g << 16) | e, buf: hdr });
  };
  str(0x0008, 0x0016, 'UI', '1.2.840.10008.5.1.4.1.1.2');
  str(0x0008, 0x0018, 'UI', sopUID);
  str(0x0008, 0x0060, 'CS', 'CT');
  str(0x0010, 0x0010, 'PN', 'Orthanc^Wave2');
  str(0x0010, 0x0020, 'LO', patientID);
  str(0x0010, 0x0021, 'LO', issuer);
  str(0x0020, 0x000d, 'UI', studyUID);
  str(0x0020, 0x000e, 'UI', seriesUID);
  str(0x0020, 0x0011, 'IS', String(seriesNum));
  str(0x0020, 0x0013, 'IS', String(instNum));
  u16(0x0028, 0x0002, 1);
  str(0x0028, 0x0004, 'CS', 'MONOCHROME2');
  u16(0x0028, 0x0010, 4);
  u16(0x0028, 0x0011, 4);
  u16(0x0028, 0x0100, 16);
  u16(0x0028, 0x0101, 12);
  u16(0x0028, 0x0102, 11);
  u16(0x0028, 0x0103, 0);
  const pxHdr = Buffer.alloc(12);
  pxHdr.writeUInt16LE(0x7fe0, 0);
  pxHdr.writeUInt16LE(0x0010, 2);
  pxHdr.write('OW', 4, 2, 'ascii');
  pxHdr.writeUInt32LE(32, 8);
  els.push({ tag: 0x7fe00010, buf: Buffer.concat([pxHdr, Buffer.alloc(32)]) });
  els.sort((a, b) => a.tag - b.tag);

  const meta = [];
  const mstr = (e, vr, val) => {
    let b = Buffer.from(val, 'utf8');
    if (b.length % 2 === 1) b = Buffer.concat([b, Buffer.from([vr === 'UI' ? 0x00 : 0x20])]);
    const h = Buffer.alloc(8);
    h.writeUInt16LE(0x0002, 0);
    h.writeUInt16LE(e, 2);
    h.write(vr, 4, 2, 'ascii');
    h.writeUInt16LE(b.length, 6);
    meta.push(Buffer.concat([h, b]));
  };
  mstr(0x0002, 'UI', '1.2.840.10008.5.1.4.1.1.2');
  mstr(0x0003, 'UI', sopUID);
  mstr(0x0010, 'UI', '1.2.840.10008.1.2.1');
  mstr(0x0012, 'UI', '1.2.826.0.1.3680043.10.543');
  const metaBody = Buffer.concat(meta);
  const gl = Buffer.alloc(12);
  gl.writeUInt16LE(0x0002, 0);
  gl.writeUInt16LE(0x0000, 2);
  gl.write('UL', 4, 2, 'ascii');
  gl.writeUInt16LE(4, 6);
  gl.writeUInt32LE(metaBody.length, 8);
  const pre = Buffer.alloc(132);
  pre.write('DICM', 128, 4, 'ascii');
  return new Uint8Array(Buffer.concat([pre, gl, metaBody, ...els.map((x) => x.buf)]));
}

const results = [];
function check(name, ok, details) {
  results.push({ name, ok: !!ok, details });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  :: ${typeof details === 'string' ? details : JSON.stringify(details)}`);
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'viara-orthanc-w2-'));
fs.mkdirSync(path.join(TMP, 'storage'), { recursive: true });
fs.mkdirSync(path.join(TMP, 'index'), { recursive: true });
const httpPort = await getFreePort();
const dicomPort = await getFreePort();
const AUTH = 'Basic ' + Buffer.from('viara_w2:w2-secret-ephemeral').toString('base64');

const cfgPath = path.join(TMP, 'orthanc.json');
fs.writeFileSync(cfgPath, JSON.stringify({
  Name: 'VIARA-Wave2-Isolated-Orthanc',
  StorageDirectory: path.join(TMP, 'storage').replace(/\\/g, '/'),
  IndexDirectory: path.join(TMP, 'index').replace(/\\/g, '/'),
  HttpPort: httpPort,
  DicomPort: dicomPort,
  RemoteAccessAllowed: false,
  AuthenticationEnabled: true,
  RegisteredUsers: { viara_w2: 'w2-secret-ephemeral' },
  Plugins: [ORTHANC_DICOMWEB_DLL.replace(/\\/g, '/')],
  DicomWeb: { Enable: true, Root: '/dicom-web/', EnableWado: true, WadoRoot: '/wado', Ssl: false },
}));

const bundledDw = path.join(TMP, 'dicomweb.mjs');
const bundledId = path.join(TMP, 'qidoWadoIdentity.mjs');
await esbuild.build({
  entryPoints: [path.join(VIEWER, 'src/lib/dicomweb.ts')],
  bundle: true, platform: 'node', format: 'esm', outfile: bundledDw, logLevel: 'silent',
});
await esbuild.build({
  entryPoints: [path.join(VIEWER, 'src/lib/qidoWadoIdentity.ts')],
  bundle: true, platform: 'node', format: 'esm', outfile: bundledId, logLevel: 'silent',
});
const dicomweb = await import(pathToFileURL(bundledDw).href);
const { verifyQidoWadoIdentity } = await import(pathToFileURL(bundledId).href);

const child = spawn(ORTHANC_EXE, [cfgPath], { cwd: TMP, stdio: ['ignore', 'pipe', 'pipe'] });
const baseUrl = `http://127.0.0.1:${httpPort}/dicom-web`;

try {
  let version = 'unknown';
  let ready = false;
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${httpPort}/system`, { headers: { Authorization: AUTH } });
      if (r.ok) { version = (await r.json()).Version; ready = true; break; }
    } catch { /* wait */ }
    await sleep(250);
  }
  check('Orthanc Wave 2 isolated server booted', ready, `Orthanc ${version} on :${httpPort}`);

  // 1. Multi-series (3 series, 7 instances) STOW-RS + QIDO-RS 00201206 vs 00201208 check
  const studyUID = '1.2.826.0.1.3680043.8.498.8200';
  const specs = [
    [1, 1], [1, 2],
    [2, 1], [2, 2],
    [3, 1], [3, 2], [3, 3],
  ];
  const instances = specs.map(([s, i]) =>
    buildSyntheticPart10({
      studyUID,
      seriesUID: `${studyUID}.${s}`,
      sopUID: `${studyUID}.${s}.${i}`,
      patientID: 'PAT-ORTHANC-W2',
      issuer: 'VIARA-ORTHANC-HOSP',
      seriesNum: s,
      instNum: i,
    }),
  );
  const stowAll = await dicomweb.storeInstances(baseUrl, AUTH, instances, { maxBatchCount: 3 });
  check('Wave 2 STOW-RS 3-series 7-instance upload succeeds across 3 chunks', stowAll.outcome === 'stored' && stowAll.storedCount === 7, { outcome: stowAll.outcome, storedCount: stowAll.storedCount });

  // Also upload generated VIARA SEG object to verify real Orthanc accepts it cleanly
  const segPath = path.resolve(ROOT, '../VIARA_INDEPENDENT_AUDIT/15-remediation/wave2/evidence/seg/viara_seg_oblique_7x5.dcm');
  if (fs.existsSync(segPath)) {
    const segBytes = new Uint8Array(fs.readFileSync(segPath));
    const stowSeg = await dicomweb.storeInstances(baseUrl, AUTH, [segBytes]);
    check('Wave 2 Orthanc accepts generated VIARA DICOM SEG output via STOW-RS', stowSeg.outcome === 'stored' && stowSeg.storedCount === 1, { status: stowSeg.status, outcome: stowSeg.outcome, storedCount: stowSeg.storedCount });
  }

  const found = await dicomweb.searchStudies(baseUrl, AUTH, { patientID: 'PAT-ORTHANC-W2' });
  const target = found.find((s) => s.studyInstanceUID === studyUID);
  const expectedSeries = 3;
  const expectedInstances = 7;
  check(
    'F-007 real Orthanc QIDO-RS maps 0020,1206 (series=3) and 0020,1208 (instances=7) accurately',
    Boolean(target) && target.numberOfSeries === expectedSeries && target.numberOfInstances === expectedInstances,
    {
      numberOfSeries: target?.numberOfSeries,
      numberOfInstances: target?.numberOfInstances,
      issuerOfPatientID: target?.issuerOfPatientID,
      expectedSeries,
      expectedInstances,
    },
  );

  // 2. WADO-RS retrieve + F-008 verifyQidoWadoIdentity with live Orthanc series/SOP sets
  const serList = await dicomweb.listSeries(baseUrl, AUTH, studyUID);
  const ser1 = serList.find((s) => s.seriesInstanceUID === `${studyUID}.1`);
  const instList = await dicomweb.listInstances(baseUrl, AUTH, studyUID, ser1.seriesInstanceUID);
  const wadoParsed = [];
  for (const inst of instList) {
    const buf = new Uint8Array(await dicomweb.fetchInstance(baseUrl, AUTH, studyUID, ser1.seriesInstanceUID, inst.sopInstanceUID));
    const ds = dicomParser.parseDicom(buf);
    wadoParsed.push({
      file: { name: `${inst.sopInstanceUID}.dcm` },
      studyInstanceUID: ds.string('x0020000d'),
      seriesInstanceUID: ds.string('x0020000e'),
      sopInstanceUID: ds.string('x00080018'),
      patientID: ds.string('x00100020'),
      issuerOfPatientID: ds.string('x00100021'),
    });
  }
  const idCheck = verifyQidoWadoIdentity(target, wadoParsed, {
    expectedSeriesUIDs: new Set(serList.map((s) => s.seriesInstanceUID)),
    expectedSopUIDs: new Set(instList.map((i) => i.sopInstanceUID)),
  });
  check('F-008 real Orthanc WADO-RS batch passes verifyQidoWadoIdentity', idCheck.ok, idCheck);

  // 3. F-013 mid-batch failure preserves chunk-1 confirmed SOPs against real Orthanc
  const sValid1 = buildSyntheticPart10({ studyUID: `${studyUID}.99`, seriesUID: `${studyUID}.99.1`, sopUID: `${studyUID}.99.1.1`, patientID: 'PAT-PARTIAL', issuer: 'HOSP-P', seriesNum: 1, instNum: 1 });
  const sValid2 = buildSyntheticPart10({ studyUID: `${studyUID}.99`, seriesUID: `${studyUID}.99.1`, sopUID: `${studyUID}.99.1.2`, patientID: 'PAT-PARTIAL', issuer: 'HOSP-P', seriesNum: 1, instNum: 2 });
  const corrupt = new Uint8Array([0x00, 0x01, 0x02, 0x03, 0xff]); // non-DICOM rejected by Orthanc
  const sUnattempted = buildSyntheticPart10({ studyUID: `${studyUID}.99`, seriesUID: `${studyUID}.99.1`, sopUID: `${studyUID}.99.1.3`, patientID: 'PAT-PARTIAL', issuer: 'HOSP-P', seriesNum: 1, instNum: 3 });

  const partialRes = await dicomweb.storeInstances(baseUrl, AUTH, [sValid1, sValid2, corrupt, sUnattempted], {
    maxBatchCount: 2, // chunk 1 = [sValid1, sValid2], chunk 2 = [corrupt, sUnattempted] -> HTTP 400/409 from Orthanc!
    retries: 0,
  });
  check(
    'F-013 real Orthanc mid-batch rejection preserves chunk-1 confirmed SOPs (partial receipt)',
    partialRes.outcome === 'partial' &&
      partialRes.storedCount === 2 &&
      partialRes.referencedSopUids.includes(`${studyUID}.99.1.1`) &&
      partialRes.referencedSopUids.includes(`${studyUID}.99.1.2`) &&
      partialRes.unknownCount >= 2,
    partialRes,
  );
} finally {
  child.kill('SIGKILL');
  await sleep(600);
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ }
}

const failed = results.filter((r) => !r.ok);
console.log(`\n==== ${results.length - failed.length}/${results.length} Orthanc Wave 2 interop checks passed ====`);
if (failed.length > 0) process.exit(1);
