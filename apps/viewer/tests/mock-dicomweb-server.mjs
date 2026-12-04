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
 *   POST /studies, POST /studies/:studyUID        STOW-RS — REAL
 *                                                  persistence (P4, v0.2.0): parts are
 *                                                  parsed and stored in memory; see
 *                                                  splitMultipartRelated / storeInstance.
 *                                                  QIDO-RS study entries carry
 *                                                  IssuerOfPatientID (0010,0021) when
 *                                                  the catalogue has one (B-13).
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
 *   - STOW-RS in scoped mode: every uploaded part's StudyInstanceUID
 *     must be in `scopedStudyUIDs` (and match a path UID when one is
 *     given), else 403/400 and nothing is stored.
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
import { readDicomTags, tagAsString, tagAsNumber, readPixelDataBytes } from './dicom-patch.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATASETS_DIR = path.resolve(__dirname, '..', '..', '..', 'datasets');
const GROUND_TRUTH_PATH = path.join(DATASETS_DIR, 'ground-truth.json');

const SOP_CLASS_CT = '1.2.840.10008.5.1.4.1.1.2';

/** P4 (v0.2.0) — STOW-RS failure reasons (DICOM PS3.18, Table 10.5-1). */
const STOW_FAILURE_PROCESSING = 0x0110; // Processing failure (unparseable / missing UIDs / unsupported part)
const STOW_FAILURE_DUPLICATE = 0x0210; // Duplicate SOP Instance
/** P4 — in-memory STOW store bound: the mock keeps stored bytes in RAM. */
const STOW_MAX_BODY_BYTES = 512 * 1024 * 1024;

function loadGroundTruth() {
  return JSON.parse(fs.readFileSync(GROUND_TRUTH_PATH, 'utf8'));
}

function attr(vr, values) {
  return { vr, Value: values };
}

/** Build the in-memory catalogue from ground-truth.json + the .dcm files on disk. */
function buildCatalogue() {
  const gt = loadGroundTruth();
  const studies = [];
  const fileBySop = new Map(); // sopUID -> { studyUID, seriesUID, filePath }
  // P4 (v0.2.0): STOW-RS store — sopUID -> { studyUID, seriesUID, bytes }.
  // Stored instances live in the same `studies` catalogue as the
  // built-ins (see storeInstance), so QIDO/WADO see them immediately.
  const storedBySop = new Map();

  // P4 — IssuerOfPatientID (0010,0021) carried by the built-in
  // catalogue, so the wire can prove issuer handling (B-13): the
  // phantom and ROI studies and isolation study A were issued by
  // VIARA-HOSP-A; isolation study B by VIARA-HOSP-B. The values are
  // synthetic (same file as the PatientIDs) and are NOT read from
  // the .dcm files, which carry no (0010,0021) tag.
  function addStudy({ studyUID, patientName, patientID, issuer, series }) {
    studies.push({ studyUID, patientName, patientID, issuer, series });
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
        return { sopUID, instanceNumber: i + 1, file, rows: 256, columns: 256, frames: 1 };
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
          rows: 256,
          columns: 256,
          frames: 1,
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
    issuer: 'VIARA-HOSP-A',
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
    issuer: 'VIARA-HOSP-A',
    series: [
      {
        seriesUID: roi.series_instance_uid,
        seriesNumber: roi.series_number,
        modality: 'CT',
        instances: [{ sopUID: roi.sop_instance_uid, instanceNumber: 1, file: roiFile, rows: 256, columns: 256, frames: 1 }],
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
        return { sopUID, instanceNumber: i + 1, file, rows: 256, columns: 256, frames: 1 };
      }),
    };
    addStudy({
      studyUID: iso.study_instance_uid,
      patientName: iso.patient_name,
      patientID: iso.patient_id,
      // P4 (B-13): A and B deliberately carry DIFFERENT issuers so
      // the wire shows the field varying across studies.
      issuer: iso.label === 'B' ? 'VIARA-HOSP-B' : 'VIARA-HOSP-A',
      series: [series],
    });
  }

  return { studies, fileBySop, storedBySop };
}

function studyJson(study) {
  const seriesCount = study.series.length;
  const instanceCount = study.series.reduce((n, s) => n + s.instances.length, 0);
  const entry = {
    '0020000D': attr('UI', [study.studyUID]),
    '00100010': attr('PN', [{ Alphabetic: study.patientName }]),
    '00100020': attr('LO', [study.patientID]),
    '00080061': attr('CS', ['CT']),
    '00201206': attr('IS', [seriesCount]),
    '00201208': attr('IS', [instanceCount]),
  };
  // P4 (B-13): IssuerOfPatientID (0010,0021) is emitted when the
  // catalogue carries one — STOWed studies carry the issuer parsed
  // from the uploaded file; built-ins carry the synthetic issuers
  // assigned in buildCatalogue. Absent issuer stays absent (never
  // invented), so a missing-authority refusal stays observable.
  if (typeof study.issuer === 'string' && study.issuer !== '') {
    entry['00100021'] = attr('LO', [study.issuer]);
  }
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
    '00280010': attr('US', [instance.rows ?? 256]),
    '00280011': attr('US', [instance.columns ?? 256]),
    '00280008': attr('IS', [instance.frames ?? 1]),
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
 * P4 (v0.2.0) — STOW-RS persistence.
 *
 * Split a multipart/related body into parts. Returns
 * `{ parts: [{ contentType, payload }] }` or `{ error }`. Each part
 * header block is parsed case-insensitively; the payload is the raw
 * bytes between the blank line after the headers and the CRLF before
 * the next boundary. The closing `--boundary--` delimiter ends the
 * body; preamble/epilogue bytes are ignored.
 */
function splitMultipartRelated(body, boundary) {
  const delimiter = Buffer.from(`--${boundary}`);
  const parts = [];
  let pos = 0;
  for (;;) {
    const at = body.indexOf(delimiter, pos);
    if (at < 0) {
      if (parts.length === 0) return { error: 'multipart body contains no boundary delimiter' };
      break;
    }
    const after = at + delimiter.length;
    if (body.subarray(after, after + 2).toString('latin1') === '--') break; // closing delimiter
    let p = after;
    if (body[p] === 0x0d && body[p + 1] === 0x0a) p += 2;
    else if (body[p] === 0x0a) p += 1;
    else return { error: 'malformed multipart delimiter line' };
    const headerEnd = body.indexOf(Buffer.from('\r\n\r\n'), p);
    if (headerEnd < 0) return { error: 'multipart part has no header terminator' };
    const headers = {};
    for (const line of body.toString('latin1', p, headerEnd).split('\r\n')) {
      const colon = line.indexOf(':');
      if (colon > 0) headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
    }
    const payloadStart = headerEnd + 4;
    const next = body.indexOf(delimiter, payloadStart);
    if (next < 0) return { error: 'multipart part is unterminated' };
    let payloadEnd = next;
    if (payloadEnd >= 2 && body[payloadEnd - 2] === 0x0d && body[payloadEnd - 1] === 0x0a) payloadEnd -= 2;
    parts.push({ contentType: headers['content-type'] ?? '', payload: body.subarray(payloadStart, payloadEnd) });
    pos = next;
  }
  if (parts.length === 0) return { error: 'multipart body contains no parts' };
  return { parts };
}

/** Tags the mock reads from an uploaded Part-10 file to index it. */
const STOW_INDEX_TAGS = [
  '00080016', // SOPClassUID
  '00080018', // SOPInstanceUID
  '00080060', // Modality
  '00100010', // PatientName
  '00100020', // PatientID
  '00100021', // IssuerOfPatientID
  '0020000D', // StudyInstanceUID
  '0020000E', // SeriesInstanceUID
  '00200011', // SeriesNumber
  '00200013', // InstanceNumber
  '00280010', // Rows
  '00280011', // Columns
  '00280008', // NumberOfFrames
];

/**
 * Index one uploaded Part-10 payload into the catalogue. Returns
 * `{ ok: true, sopUID, sopClassUID, studyUID, seriesUID }` on success
 * or `{ ok: false, reason, detail, sopUID?, sopClassUID? }` for the
 * Failed SOP Sequence. Rules (documented in the header):
 *   - unparseable file / missing required UID -> 0x0110, nothing stored;
 *   - SOP Instance UID already present (built-in or stored) -> 0x0210,
 *     nothing overwritten — a re-STOW never silently replaces pixels;
 *   - otherwise the instance is stored IN MEMORY (bytes + index) and
 *     is immediately visible to QIDO-RS and WADO-RS.
 */
function storeInstance(payload, studies, fileBySop, storedBySop) {
  let tags;
  try {
    tags = readDicomTags(payload, STOW_INDEX_TAGS);
  } catch (err) {
    return { ok: false, reason: STOW_FAILURE_PROCESSING, detail: `not a parseable Part-10 file: ${err.message}` };
  }
  const sopUID = tagAsString(tags.get('00080018'));
  const sopClassUID = tagAsString(tags.get('00080016'));
  const studyUID = tagAsString(tags.get('0020000d'));
  const seriesUID = tagAsString(tags.get('0020000e'));
  if (!sopUID || !studyUID || !seriesUID || !sopClassUID) {
    return {
      ok: false,
      reason: STOW_FAILURE_PROCESSING,
      detail: 'missing required UID (SOPInstanceUID, StudyInstanceUID, SeriesInstanceUID or SOPClassUID)',
      sopUID,
      sopClassUID,
    };
  }
  if (fileBySop.has(sopUID) || storedBySop.has(sopUID)) {
    return { ok: false, reason: STOW_FAILURE_DUPLICATE, detail: 'SOP Instance UID already stored', sopUID, sopClassUID };
  }
  let study = studies.find((s) => s.studyUID === studyUID);
  if (!study) {
    study = {
      studyUID,
      patientName: tagAsString(tags.get('00100010')) ?? '',
      patientID: tagAsString(tags.get('00100020')) ?? '',
      issuer: tagAsString(tags.get('00100021')),
      series: [],
    };
    studies.push(study);
  }
  let series = study.series.find((se) => se.seriesUID === seriesUID);
  if (!series) {
    series = {
      seriesUID,
      seriesNumber: tagAsNumber(tags.get('00200011'), 'IS') ?? study.series.length + 1,
      modality: tagAsString(tags.get('00080060')) ?? 'CT',
      instances: [],
    };
    study.series.push(series);
  }
  const bytes = Buffer.from(payload);
  series.instances.push({
    sopUID,
    instanceNumber: tagAsNumber(tags.get('00200013'), 'IS') ?? series.instances.length + 1,
    rows: tagAsNumber(tags.get('00280010'), 'US') ?? 0,
    columns: tagAsNumber(tags.get('00280011'), 'US') ?? 0,
    frames: tagAsNumber(tags.get('00280008'), 'IS') ?? 1,
    bytes,
  });
  storedBySop.set(sopUID, { studyUID, seriesUID, bytes });
  return { ok: true, sopUID, sopClassUID, studyUID, seriesUID };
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
  const { studies, fileBySop, storedBySop } = buildCatalogue();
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

    // STOW-RS: POST /studies or POST /studies/:studyUID — P4 (v0.2.0):
    // REAL persistence. Each application/dicom part is parsed and
    // indexed into the catalogue (see storeInstance); a stored
    // instance is immediately retrievable via QIDO-RS/WADO-RS with
    // byte-identical bytes. Response is the DICOM PS3.18 STOW-RS
    // result: Referenced SOP Sequence (0008,1199) for stored
    // instances, Failed SOP Sequence (0008,1198) for rejected ones —
    // 200 when all stored, 202 when any failed. Scope (scoped mode):
    // every part's StudyInstanceUID must be in the token scope and
    // must match a path UID when one is given, else 403/400 and
    // NOTHING is stored. Only application/dicom parts are supported:
    // a DICOM-JSON-metadata + bulk-data upload is refused 415 (the
    // viewer client only ever sends application/dicom parts).
    if (req.method === 'POST' && (pathname === '/studies' || /^\/studies\/[^/]+$/.test(pathname))) {
      const chunks = [];
      let bodyBytes = 0;
      let bodyTooLarge = false;
      req.on('data', (chunk) => {
        bodyBytes += chunk.length;
        if (bodyBytes > STOW_MAX_BODY_BYTES) bodyTooLarge = true;
        else chunks.push(chunk);
      });
      req.on('end', () => {
        if (bodyTooLarge) {
          sendError(res, 413, `STOW-RS body exceeds the mock limit of ${STOW_MAX_BODY_BYTES} bytes`);
          return;
        }
        const bodyBuf = Buffer.concat(chunks);
        const ct = String(req.headers['content-type'] ?? '');
        const boundaryMatch = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(ct);
        const boundary = (boundaryMatch?.[1] ?? boundaryMatch?.[2] ?? '').trim();
        if (!ct.toLowerCase().includes('multipart/related') || !boundary) {
          sendError(res, 415, 'STOW-RS requires multipart/related Content-Type with a boundary');
          return;
        }
        const split = splitMultipartRelated(bodyBuf, boundary);
        if (split.error) {
          sendError(res, 400, `Malformed STOW-RS multipart body: ${split.error}`);
          return;
        }
        const pathStudyUID = pathname === '/studies' ? null : decodeURIComponent(pathname.split('/')[2]);
        // Scoped mode: the path UID (when present) is scope-checked
        // before any part is parsed, exactly like the GET path rule.
        if (scopedToken && pathStudyUID !== null && !scopedStudyUIDs.has(pathStudyUID)) {
          sendError(res, 403, 'PACS viewer session is not scoped to this study');
          return;
        }
        // Parse every part first: an out-of-scope or path-mismatched
        // part refuses the WHOLE request and stores nothing.
        const parsed = [];
        for (const part of split.parts) {
          const mediaType = part.contentType.split(';')[0].trim().toLowerCase();
          if (mediaType !== 'application/dicom') {
            sendError(res, 415, `Mock STOW-RS supports application/dicom parts only (got ${mediaType || '(no Content-Type)'}); DICOM-JSON metadata + bulk-data uploads are not implemented`);
            return;
          }
          let tags;
          try {
            tags = readDicomTags(part.payload, STOW_INDEX_TAGS);
          } catch (err) {
            parsed.push({ part, tags: null, error: `not a parseable Part-10 file: ${err.message}` });
            continue;
          }
          const partStudyUID = tagAsString(tags.get('0020000d'));
          if (pathStudyUID !== null && partStudyUID !== null && partStudyUID !== pathStudyUID) {
            sendError(res, 400, `STOW-RS part StudyInstanceUID ${partStudyUID} does not match the path study ${pathStudyUID}`);
            return;
          }
          if (scopedToken && partStudyUID !== null && !scopedStudyUIDs.has(partStudyUID)) {
            sendError(res, 403, 'PACS viewer session is not scoped to this study');
            return;
          }
          parsed.push({ part, tags, error: null });
        }
        const stored = [];
        const failed = [];
        for (const { part, error } of parsed) {
          if (error) {
            failed.push({ '00081197': { vr: 'US', Value: [STOW_FAILURE_PROCESSING] } });
            continue;
          }
          const result = storeInstance(part.payload, studies, fileBySop, storedBySop);
          if (result.ok) {
            const host = req.headers.host ?? '127.0.0.1';
            const retrieveURL = `http://${host}/studies/${encodeURIComponent(result.studyUID)}/series/${encodeURIComponent(result.seriesUID)}/instances/${encodeURIComponent(result.sopUID)}`;
            stored.push({
              '00081150': { vr: 'UI', Value: [result.sopClassUID] },
              '00081155': { vr: 'UI', Value: [result.sopUID] },
              '00081190': { vr: 'UR', Value: [retrieveURL] },
            });
          } else {
            const item = {
              '00081197': { vr: 'US', Value: [result.reason] },
            };
            if (result.sopClassUID) item['00081150'] = { vr: 'UI', Value: [result.sopClassUID] };
            if (result.sopUID) item['00081155'] = { vr: 'UI', Value: [result.sopUID] };
            failed.push(item);
          }
        }
        const host = req.headers.host ?? '127.0.0.1';
        const response = {
          '00081190': { vr: 'UR', Value: [`http://${host}/studies`] },
          '00081199': { vr: 'SQ', Value: stored },
        };
        if (failed.length > 0) response['00081198'] = { vr: 'SQ', Value: failed };
        sendJson(res, failed.length > 0 ? 202 : 200, response);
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
      sendError(res, 405, 'Only GET, and STOW-RS POST /studies[/:studyUID], are supported by the mock server');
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
        // P4 (v0.2.0): scope first, then the same QIDO filters as the
        // unscoped branch — a PatientID filter cannot pull a study
        // outside the requested (in-scope) UIDs into the answer.
        let scopedList = studies.filter((s) => requested.includes(s.studyUID));
        const scopedPatientID = url.searchParams.get('PatientID');
        const scopedPatientName = url.searchParams.get('PatientName');
        const scopedModality = url.searchParams.get('Modality');
        if (scopedPatientID) scopedList = scopedList.filter((s) => s.patientID === scopedPatientID);
        if (scopedPatientName) scopedList = scopedList.filter((s) => s.patientName.includes(scopedPatientName));
        if (scopedModality) scopedList = scopedList.filter((s) => s.series.some((se) => se.modality === scopedModality));
        sendJson(res, 200, scopedList.map(studyJson));
        return;
      }
      let list = studies;
      const patientID = url.searchParams.get('PatientID');
      const patientName = url.searchParams.get('PatientName');
      const modality = url.searchParams.get('Modality');
      const studyDate = url.searchParams.get('StudyDate');
      // P4 (v0.2.0): QIDO StudyInstanceUID(s) filter (the unscoped
      // branch previously ignored it and returned the whole list).
      const studyUIDsRaw =
        url.searchParams.get('StudyInstanceUIDs') ?? url.searchParams.get('StudyInstanceUID') ?? '';
      const studyUIDs = [...new Set(studyUIDsRaw.split(',').map((u) => u.trim()).filter(Boolean))];
      if (studyUIDs.length > 0) list = list.filter((s) => studyUIDs.includes(s.studyUID));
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
          const pixels = readPixelDataBytes(instance.bytes ?? fs.readFileSync(instance.file));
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
        // GET .../instances/:sopUID — whole DICOM file (P4: a STOWed
        // instance returns its stored bytes verbatim).
        if (parts.length === 6) {
          const file = instance.bytes ?? fs.readFileSync(instance.file);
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
