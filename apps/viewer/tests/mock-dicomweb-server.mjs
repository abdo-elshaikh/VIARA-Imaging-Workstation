/**
 * mock-dicomweb-server.mjs — mock DICOMweb (QIDO-RS / WADO-RS) server for tests.
 *
 * Node built-ins only (http, fs, path, url). No new dependencies.
 *
 * Serves the synthetic datasets' REAL metadata (from
 * ../../datasets/ground-truth.json) and REAL pixel data (raw PixelData
 * bytes extracted from the synthetic .dcm files — Implicit VR Little
 * Endian, tag (7FE0,0010) located by byte search, last element in these
 * files). No patient data: all four studies are the synthetic phantoms.
 *
 * Endpoints:
 *   GET /studies                                   QIDO-RS study list
 *       (?PatientID= / PatientName= / StudyDate= / Modality= filter;
 *        ?limit= caps the list)
 *   GET /studies/:studyUID/series                 QIDO-RS series list
 *   GET /studies/:studyUID/series/:seriesUID/instances
 *                                                  QIDO-RS instance list
 *   GET .../instances/:sopUID                     WADO-RS whole instance
 *                                                  (application/dicom, the full .dcm file)
 *   GET .../instances/:sopUID/frames/:n           WADO-RS frame (raw pixel
 *                                                  bytes, application/octet-stream;
 *                                                  ?multipart=1 answers
 *                                                  multipart/related with one part)
 *   GET /hang                                     never responds (timeout tests)
 *   GET /__test/bad-json/studies, /__test/object-json/studies
 *                                                  malformed bodies (client error taxonomy)
 *   GET /__test/hang/...                           never responds (timeout tests)
 *
 * Auth: the server does NOT enforce auth. One test-only sentinel exists:
 * an `Authorization: Bearer bad-token` header is answered 401 on
 * /studies so the client can be tested against an auth failure. That
 * string is a test sentinel, not a credential.
 *
 * Scoped mode (Milestone G1 — mimics the VIARA gateway contract,
 * docs/reverse-engineering/18-viara-launch-contract.md §2/§5):
 *   startMockDicomwebServer(port, {
 *     scopedToken: 'mock-scoped-token',
 *     scopedStudyUIDs: ['<study-uid>', ...],
 *     expiredToken: 'mock-expired-token',   // optional
 *     renewedToken: 'mock-renewed-token',   // optional
 *   })
 * With a `scopedToken` the mock enforces the gateway rules it can
 * mimic without a database or JWTs:
 *   - no Authorization header → 401 { error: 'Access Denied: No Token Provided' }
 *   - wrong token → 401 { error: 'Invalid Token', code: 'INVALID_ACCESS_TOKEN' }
 *   - the `expiredToken` → 401 { error: 'Access token expired', code: 'TOKEN_EXPIRED' }
 *   - GET /studies with NO StudyInstanceUID(s) query → 200 [] with
 *     header `X-VIARA-DICOMweb-Scoped: empty-study-browse` (the
 *     gateway's deliberate empty answer for a scoped browse)
 *   - GET /studies?StudyInstanceUID=<uid> for a UID outside
 *     `scopedStudyUIDs` → 403 'PACS viewer session is not scoped to this study'
 *   - any /studies/<uid>/... path for a UID outside the scope → 403
 *   - POST /viewer-renew with the valid scoped token → 200
 *     { viewerToken: <renewedToken> }; the renewed token is then also
 *     accepted as a valid token (as a real renewal would be). With the
 *     expired token → 401 TOKEN_EXPIRED; without/with a wrong token → 401.
 * What is deliberately NOT mimicked: token issuance
 * (POST /api/pacs/viewer-session needs a staff JWT + exam access in
 * the database), JWT signature/expiry validation, branch checks, and
 * the httpOnly `pacs_viewer_token` cookie path (the reference code
 * itself never sets that cookie — see doc 18 §7).
 *
 * CORS: every response carries `Access-Control-Allow-Origin: *` and
 * OPTIONS preflights are answered 204, so a browser page served from a
 * different origin (e.g. the viewer on :4173 talking to this mock on
 * :8043) can fetch it. A real PACS gateway must send its own CORS
 * headers — the viewer cannot fix a gateway that does not.
 *
 * Every request's method, path and Authorization header is recorded
 * (handle.requests) so tests can assert the token was actually sent.
 *
 * Usage (from tests):
 *   import { startMockDicomwebServer } from '../tests/mock-dicomweb-server.mjs';
 *   const server = await startMockDicomwebServer(); // ephemeral port
 *   const baseUrl = server.url; // e.g. http://127.0.0.1:PORT
 *   await server.close(); // shuts down cleanly, destroys hanging sockets
 *
 * Standalone:
 *   node tests/mock-dicomweb-server.mjs [port]   # default 8043, Ctrl-C to stop
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATASETS_DIR = path.resolve(__dirname, '..', '..', '..', 'datasets');
const GROUND_TRUTH_PATH = path.join(DATASETS_DIR, 'ground-truth.json');

const SOP_CLASS_CT = '1.2.840.10008.5.1.4.1.1.2';
const PIXEL_DATA_TAG = Buffer.from([0xe0, 0x7f, 0x10, 0x00]); // (7FE0,0010) little-endian

function loadGroundTruth() {
  return JSON.parse(fs.readFileSync(GROUND_TRUTH_PATH, 'utf8'));
}

/** Extract raw PixelData bytes from an Implicit VR LE synthetic .dcm file. */
function readPixelData(filePath) {
  const buf = fs.readFileSync(filePath);
  const at = buf.indexOf(PIXEL_DATA_TAG);
  if (at < 0) throw new Error(`PixelData tag not found in ${filePath}`);
  const length = buf.readUInt32LE(at + 4);
  return buf.subarray(at + 8, at + 8 + length);
}

function attr(vr, values) {
  return { vr, Value: values };
}

/** Build the in-memory catalogue from ground-truth.json + the .dcm files on disk. */
function buildCatalogue() {
  const gt = loadGroundTruth();
  const studies = [];
  const fileBySop = new Map(); // sopUID -> { studyUID, seriesUID, filePath }

  function addStudy({ studyUID, patientName, patientID, series }) {
    studies.push({ studyUID, patientName, patientID, series });
  }

  // Phantom study: main series (5 slices) + oblique series (1 slice).
  const phantomSeries = [
    {
      seriesUID: gt.series.main.series_instance_uid,
      seriesNumber: gt.series.main.series_number,
      modality: 'CT',
      instances: gt.series.main.sop_instance_uids.map((sopUID, i) => {
        const file = path.join(DATASETS_DIR, gt.series.main.directory, gt.series.main.files[i]);
        fileBySop.set(sopUID, { studyUID: gt.study_instance_uid, seriesUID: gt.series.main.series_instance_uid, filePath: file });
        return { sopUID, instanceNumber: i + 1, file };
      }),
    },
    {
      seriesUID: gt.series.oblique_anisotropic.series_instance_uid,
      seriesNumber: gt.series.oblique_anisotropic.series_number,
      modality: 'CT',
      instances: [
        {
          sopUID: gt.series.oblique_anisotropic.sop_instance_uid,
          instanceNumber: 1,
          file: path.join(DATASETS_DIR, gt.series.oblique_anisotropic.directory, gt.series.oblique_anisotropic.files[0]),
        },
      ],
    },
  ];
  fileBySop.set(gt.series.oblique_anisotropic.sop_instance_uid, {
    studyUID: gt.study_instance_uid,
    seriesUID: gt.series.oblique_anisotropic.series_instance_uid,
    filePath: phantomSeries[1].instances[0].file,
  });
  addStudy({
    studyUID: gt.study_instance_uid,
    patientName: gt.patient_name,
    patientID: gt.patient_id,
    series: phantomSeries,
  });

  // ROI phantom study.
  const roi = gt.roi_phantom;
  const roiFile = path.join(DATASETS_DIR, roi.directory, roi.files[0]);
  fileBySop.set(roi.sop_instance_uid, { studyUID: roi.study_instance_uid, seriesUID: roi.series_instance_uid, filePath: roiFile });
  addStudy({
    studyUID: roi.study_instance_uid,
    patientName: roi.patient_name,
    patientID: roi.patient_id,
    series: [
      {
        seriesUID: roi.series_instance_uid,
        seriesNumber: roi.series_number,
        modality: 'CT',
        instances: [{ sopUID: roi.sop_instance_uid, instanceNumber: 1, file: roiFile }],
      },
    ],
  });

  // Isolation studies A and B.
  for (const iso of gt.isolation.studies) {
    const series = {
      seriesUID: iso.series_instance_uid,
      seriesNumber: iso.series_number,
      modality: 'CT',
      instances: iso.sop_instance_uids.map((sopUID, i) => {
        const file = path.join(DATASETS_DIR, iso.directory, iso.files[i]);
        fileBySop.set(sopUID, { studyUID: iso.study_instance_uid, seriesUID: iso.series_instance_uid, filePath: file });
        return { sopUID, instanceNumber: i + 1, file };
      }),
    };
    addStudy({
      studyUID: iso.study_instance_uid,
      patientName: iso.patient_name,
      patientID: iso.patient_id,
      series: [series],
    });
  }

  return { studies, fileBySop };
}

function studyJson(study) {
  const instanceCount = study.series.reduce((n, s) => n + s.instances.length, 0);
  const entry = {
    '0020000D': attr('UI', [study.studyUID]),
    '00100010': attr('PN', [{ Alphabetic: study.patientName }]),
    '00100020': attr('LO', [study.patientID]),
    '00080061': attr('CS', ['CT']),
    '00201206': attr('IS', [instanceCount]),
  };
  return entry;
}

function seriesJson(study, series) {
  return {
    '0020000D': attr('UI', [study.studyUID]),
    '0020000E': attr('UI', [series.seriesUID]),
    '00200011': attr('IS', [series.seriesNumber]),
    '00080060': attr('CS', [series.modality]),
    '00201209': attr('IS', [series.instances.length]),
  };
}

function instanceJson(study, series, instance) {
  return {
    '0020000D': attr('UI', [study.studyUID]),
    '0020000E': attr('UI', [series.seriesUID]),
    '00080018': attr('UI', [instance.sopUID]),
    '00080016': attr('UI', [SOP_CLASS_CT]),
    '00200013': attr('IS', [instance.instanceNumber]),
    '00280010': attr('US', [256]),
    '00280011': attr('US', [256]),
    '00280008': attr('IS', [1]),
  };
}

function sendJson(res, status, value, extraHeaders = {}) {
  const body = Buffer.from(JSON.stringify(value), 'utf8');
  res.writeHead(status, { 'Content-Type': 'application/dicom+json', 'Content-Length': body.length, ...extraHeaders });
  res.end(body);
}

function sendError(res, status, message) {
  sendJson(res, status, { error: message });
}

/**
 * Start the mock server on 127.0.0.1 (port 0 = ephemeral).
 * Resolves to { url, port, requests, close }.
 * `requests` is the live array of recorded requests:
 *   { method, pathname, authorization } (authorization may be null).
 * `options` (all optional) enables the G1 scoped mode (see header):
 *   { scopedToken, scopedStudyUIDs, expiredToken, renewedToken }.
 */
export function startMockDicomwebServer(port = 0, options = {}) {
  const { studies, fileBySop } = buildCatalogue();
  const requests = [];
  const sockets = new Set();
  // G1 scoped mode: opaque test tokens only — never real credentials.
  const scopedToken = typeof options.scopedToken === 'string' && options.scopedToken !== '' ? options.scopedToken : null;
  const scopedStudyUIDs = new Set(Array.isArray(options.scopedStudyUIDs) ? options.scopedStudyUIDs : []);
  const expiredToken = typeof options.expiredToken === 'string' && options.expiredToken !== '' ? options.expiredToken : null;
  const renewedToken = typeof options.renewedToken === 'string' && options.renewedToken !== '' ? options.renewedToken : 'mock-renewed-token';
  // Tokens the mock currently accepts: the scoped token plus any token
  // it has itself issued through /viewer-renew.
  const validTokens = new Set(scopedToken ? [scopedToken] : []);

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const pathname = url.pathname;
    // CORS (see header): browser fetches from another origin need this.
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    // POST is listed (not just GET/OPTIONS): the mock's own
    // /viewer-renew endpoint is a POST, and a browser preflight for
    // it checks Allow-Methods — without POST the renewal request is
    // blocked before it reaches the handler (remediation, B-01).
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    requests.push({
      method: req.method,
      pathname,
      authorization: req.headers.authorization ?? null,
    });

    const auth = req.headers.authorization ?? null;

    // G1: POST /viewer-renew — the gateway renewal endpoint (see header).
    // Handled before the GET-only guard below; unknown in unscoped mode.
    if (pathname === '/viewer-renew') {
      if (req.method !== 'POST') {
        sendError(res, 405, 'Only POST is supported by the mock renew endpoint');
        return;
      }
      if (!scopedToken) {
        sendError(res, 404, `Unknown path ${pathname}`);
        return;
      }
      if (expiredToken && auth === `Bearer ${expiredToken}`) {
        sendError(res, 401, 'Access token expired');
        return;
      }
      if (!auth) {
        sendError(res, 401, 'Access Denied: No Token Provided');
        return;
      }
      if (!validTokens.has(auth.slice('Bearer '.length))) {
        sendJson(res, 401, { error: 'Invalid Token', code: 'INVALID_ACCESS_TOKEN' });
        return;
      }
      validTokens.add(renewedToken);
      sendJson(res, 200, { viewerToken: renewedToken });
      return;
    }

    // G1 scoped mode: gateway auth behaviour (see header). The expired
    // sentinel is checked before the generic wrong-token 401 so the
    // TOKEN_EXPIRED shape is observable.
    if (scopedToken) {
      if (expiredToken && auth === `Bearer ${expiredToken}`) {
        sendJson(res, 401, { error: 'Access token expired', code: 'TOKEN_EXPIRED' });
        return;
      }
      if (!auth) {
        sendError(res, 401, 'Access Denied: No Token Provided');
        return;
      }
      if (!validTokens.has(auth.slice('Bearer '.length))) {
        sendJson(res, 401, { error: 'Invalid Token', code: 'INVALID_ACCESS_TOKEN' });
        return;
      }
    }

    // Test-only auth-failure sentinel (see header): not a credential.
    if (req.headers.authorization === 'Bearer bad-token') {
      sendError(res, 401, 'Unauthorized: invalid token');
      return;
    }

    if (pathname === '/hang' || pathname.startsWith('/__test/hang')) {
      // Intentionally never responds — the client must time out.
      return;
    }

    // Test-only routes (documented in the header): malformed bodies for
    // the client's error taxonomy. These are not real DICOMweb paths.
    if (pathname === '/__test/bad-json/studies') {
      const body = Buffer.from('this is not json', 'utf8');
      res.writeHead(200, { 'Content-Type': 'application/dicom+json', 'Content-Length': body.length });
      res.end(body);
      return;
    }
    if (pathname === '/__test/object-json/studies') {
      sendJson(res, 200, { StudyInstanceUID: '1.2.3' });
      return;
    }

    // STOW-RS: POST /studies or POST /studies/:studyUID
    if (req.method === 'POST' && (pathname === '/studies' || /^\/studies\/[^/]+$/.test(pathname))) {
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        const bodyBuf = Buffer.concat(chunks);
        const ct = String(req.headers['content-type'] ?? '');
        if (!ct.toLowerCase().includes('multipart/related')) {
          sendError(res, 415, 'STOW-RS requires multipart/related Content-Type');
          return;
        }
        sendJson(res, 200, {
          '00081199': {
            vr: 'SQ',
            Value: [{ '00081150': { vr: 'UI', Value: ['1.2.840.10008.5.1.4.1.1.2'] } }],
          },
          storedBytes: bodyBuf.length,
        });
      });
      return;
    }

    const parts = pathname.split('/').filter(Boolean);
    // parts: ['studies', ...]
    if (parts[0] !== 'studies') {
      sendError(res, 404, `Unknown path ${pathname}`);
      return;
    }

    if (req.method !== 'GET') {
      sendError(res, 405, 'Only GET is supported by the mock server');
      return;
    }

    // GET /studies
    if (parts.length === 1) {
      // G1 scoped mode: the gateway answers a bare study browse with an
      // empty list (never a 403, never an enumeration) and enforces scope
      // when a StudyInstanceUID is asked for (see header).
      if (scopedToken) {
        const requestedRaw =
          url.searchParams.get('StudyInstanceUIDs') ?? url.searchParams.get('StudyInstanceUID') ?? '';
        const requested = [...new Set(requestedRaw.split(',').map((u) => u.trim()).filter(Boolean))];
        if (requested.length === 0) {
          sendJson(res, 200, [], { 'X-VIARA-DICOMweb-Scoped': 'empty-study-browse' });
          return;
        }
        if (requested.some((uid) => !scopedStudyUIDs.has(uid))) {
          sendError(res, 403, 'PACS viewer session is not scoped to this study');
          return;
        }
        sendJson(res, 200, studies.filter((s) => requested.includes(s.studyUID)).map(studyJson));
        return;
      }
      let list = studies;
      const patientID = url.searchParams.get('PatientID');
      const patientName = url.searchParams.get('PatientName');
      const modality = url.searchParams.get('Modality');
      const studyDate = url.searchParams.get('StudyDate');
      if (patientID) list = list.filter((s) => s.patientID === patientID);
      if (patientName) list = list.filter((s) => s.patientName.includes(patientName));
      if (modality) list = list.filter((s) => s.series.some((se) => se.modality === modality));
      if (studyDate) list = []; // synthetic files carry no StudyDate — no study matches a date filter
      const limit = url.searchParams.get('limit');
      if (limit) list = list.slice(0, Number(limit));
      sendJson(res, 200, list.map(studyJson));
      return;
    }

    const studyUID = decodeURIComponent(parts[1]);
    // G1 scoped mode: a path study outside the token scope is refused
    // 403 before any lookup — the gateway's scope check runs before
    // the Orthanc proxy, so an out-of-scope UID never reaches it.
    if (scopedToken && !scopedStudyUIDs.has(studyUID)) {
      sendError(res, 403, 'PACS viewer session is not scoped to this study');
      return;
    }
    const study = studies.find((s) => s.studyUID === studyUID);
    if (!study) {
      sendError(res, 404, `Study not found: ${parts[1]}`);
      return;
    }

    // GET /studies/:uid/series
    if (parts.length === 3 && parts[2] === 'series') {
      sendJson(res, 200, study.series.map((se) => seriesJson(study, se)));
      return;
    }

    if (parts.length >= 4 && parts[2] === 'series') {
      const series = study.series.find((se) => se.seriesUID === decodeURIComponent(parts[3]));
      if (!series) {
        sendError(res, 404, `Series not found: ${parts[3]}`);
        return;
      }
      // GET .../series/:suid/instances
      if (parts.length === 5 && parts[4] === 'instances') {
        sendJson(res, 200, series.instances.map((inst) => instanceJson(study, series, inst)));
        return;
      }
      if (parts.length >= 6 && parts[4] === 'instances') {
        const sopUID = decodeURIComponent(parts[5]);
        const instance = series.instances.find((inst) => inst.sopUID === sopUID);
        if (!instance) {
          sendError(res, 404, `Instance not found: ${parts[5]}`);
          return;
        }
        // GET .../instances/:sopUID/frames/:n
        if (parts.length === 8 && parts[6] === 'frames') {
          const frameNumber = Number(parts[7]);
          if (!Number.isInteger(frameNumber) || frameNumber !== 1) {
            sendError(res, 404, `Frame not found: ${parts[7]} (single-frame instances only)`);
            return;
          }
          const pixels = readPixelData(instance.file);
          if (url.searchParams.get('multipart') === '1') {
            const boundary = 'viara-mock-boundary';
            const head = Buffer.from(
              `--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`,
              'utf8',
            );
            const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
            const body = Buffer.concat([head, pixels, tail]);
            res.writeHead(200, {
              'Content-Type': `multipart/related; boundary=${boundary}; type=application/octet-stream`,
              'Content-Length': body.length,
            });
            res.end(body);
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': pixels.length });
          res.end(pixels);
          return;
        }
        // GET .../instances/:sopUID — whole DICOM file.
        if (parts.length === 6) {
          const file = fs.readFileSync(instance.file);
          res.writeHead(200, { 'Content-Type': 'application/dicom', 'Content-Length': file.length });
          res.end(file);
          return;
        }
      }
    }

    sendError(res, 404, `Unknown path ${pathname}`);
  });

  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const address = server.address();
      const actualPort = typeof address === 'object' && address ? address.port : port;
      resolve({
        url: `http://127.0.0.1:${actualPort}`,
        port: actualPort,
        requests,
        close: () =>
          new Promise((resolveClose) => {
            for (const socket of sockets) socket.destroy();
            server.close(() => resolveClose());
          }),
      });
    });
  });
}

// Standalone: `node tests/mock-dicomweb-server.mjs [port]`
const invokedAsScript =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedAsScript) {
  const port = Number(process.argv[2] ?? 8043);
  startMockDicomwebServer(port).then((handle) => {
    console.log(`Mock DICOMweb server listening at ${handle.url}`);
    console.log('Endpoints: /studies, /studies/:uid/series, .../instances, .../frames/:n, /hang');
    console.log('Scoped mode + POST /viewer-renew are available via the options argument (see header).');
  });
}
