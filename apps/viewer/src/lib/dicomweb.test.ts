import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  clearSettingsToken,
  clearStoredBaseUrl,
  DICOMWEB_BASE_URL_KEY,
  DicomWebError,
  fetchFrame,
  fetchInstance,
  listInstances,
  listSeries,
  parseMultipartRelatedFirstPart,
  resolveDicomWebToken,
  searchStudies,
  storeInstances,
} from './dicomweb';
import { renewLaunchToken } from './launch';
import { groupIntoStudies, parseDicomFile } from './dicom';
import { canCompare } from './sync';
import { startMockDicomwebServer } from '../../tests/mock-dicomweb-server.mjs';
import { patchDicom, readPixelDataBytes } from '../../tests/dicom-patch.mjs';

// Ground-truth UIDs copied verbatim from datasets/ground-truth.json.
// The mock server derives its catalogue from that same file.
const PHANTOM_STUDY = '1.2.826.0.1.3680043.8.498.38038141909108577931230305512492347028';
const PHANTOM_MAIN_SERIES = '1.2.826.0.1.3680043.8.498.90887875219130572927555218625521418270';
const PHANTOM_OBLIQUE_SERIES = '1.2.826.0.1.3680043.8.498.19898527683204533194294905346384083252';
const PHANTOM_MAIN_SOPS = [
  '1.2.826.0.1.3680043.8.498.87495108298058283158138821750687714153',
  '1.2.826.0.1.3680043.8.498.72091295580446797336832544824479312598',
  '1.2.826.0.1.3680043.8.498.61797406349889313917037814697143495460',
  '1.2.826.0.1.3680043.8.498.9382663917416623478307800753820075359',
  '1.2.826.0.1.3680043.8.498.57781467347720194119005625641253377272',
];
const MIDDLE_SLICE_SOP = PHANTOM_MAIN_SOPS[2]; // IM-0003.dcm, z = 0, carries markers A/B/C
const ROI_STUDY = '1.2.826.0.1.3680043.8.498.94373136625446446694699914483127421218';
const ISO_A_STUDY = '1.2.826.0.1.3680043.8.498.63670198670743084921363012413450714471';
const ISO_B_STUDY = '1.2.826.0.1.3680043.8.498.25973082036611962513080466720512983444';

const TOKEN = 'test-token-123';

// G1 scoped-mode mock: mimics the VIARA gateway contract (doc 18).
const SCOPED_TOKEN = 'mock-scoped-token';
const SCOPED_EXPIRED_TOKEN = 'mock-expired-token';
const SCOPED_RENEWED_TOKEN = 'mock-renewed-token-1';
const SCOPED_STUDIES = [PHANTOM_STUDY, ISO_A_STUDY];

let mock: Awaited<ReturnType<typeof startMockDicomwebServer>>;
let scopedMock: Awaited<ReturnType<typeof startMockDicomwebServer>>;

beforeAll(async () => {
  mock = await startMockDicomwebServer();
  scopedMock = await startMockDicomwebServer(0, {
    scopedToken: SCOPED_TOKEN,
    scopedStudyUIDs: SCOPED_STUDIES,
    expiredToken: SCOPED_EXPIRED_TOKEN,
    renewedToken: SCOPED_RENEWED_TOKEN,
  });
}, 30_000);

afterAll(async () => {
  if (mock) await mock.close();
  if (scopedMock) await scopedMock.close();
});

describe('QIDO-RS searchStudies against the mock PACS', () => {
  it('returns all four synthetic studies with real metadata', async () => {
    const studies = await searchStudies(mock.url, TOKEN);
    expect(studies).toHaveLength(4);
    const byUID = new Map(studies.map((s) => [s.studyInstanceUID, s]));
    const phantom = byUID.get(PHANTOM_STUDY);
    expect(phantom?.patientName).toBe('Phantom^Test');
    expect(phantom?.patientID).toBe('VIARA-PHANTOM-001');
    expect(phantom?.numberOfInstances).toBe(6); // 5 main + 1 oblique
    expect(phantom?.modality).toBe('CT');
    expect(byUID.get(ROI_STUDY)?.patientID).toBe('VIARA-ROI-001');
    expect(byUID.get(ROI_STUDY)?.numberOfInstances).toBe(1);
    expect(byUID.get(ISO_A_STUDY)?.patientID).toBe('VIARA-ISO-001');
    expect(byUID.get(ISO_A_STUDY)?.patientName).toBe('Ahmed^Mohamed');
    expect(byUID.get(ISO_B_STUDY)?.patientID).toBe('VIARA-ISO-002');
    expect(byUID.get(ISO_B_STUDY)?.patientName).toBe('Ahmed^Mohamed');
    // Synthetic files carry no StudyDate — none is fabricated.
    expect(phantom?.studyDate).toBeUndefined();
  });

  it('filters by PatientID (isolation: same name, different IDs stay distinct)', async () => {
    const studies = await searchStudies(mock.url, TOKEN, { patientID: 'VIARA-ISO-001' });
    expect(studies).toHaveLength(1);
    expect(studies[0].studyInstanceUID).toBe(ISO_A_STUDY);
  });

  it('sends the token as an Authorization: Bearer header', async () => {
    const before = mock.requests.length;
    await searchStudies(mock.url, TOKEN);
    const recorded = mock.requests.slice(before);
    expect(recorded.length).toBeGreaterThan(0);
    expect(recorded[0].authorization).toBe(`Bearer ${TOKEN}`);
    expect(recorded[0].pathname).toBe('/studies');
  });

  it('surfaces a 401 as token-expired (not a generic http error) when the token is rejected', async () => {
    let caught: unknown;
    try {
      await searchStudies(mock.url, 'bad-token');
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(DicomWebError);
    const err = caught as DicomWebError;
    // H1/G3-4: a 401 means the bearer token was rejected (expired /
    // revoked / not accepted) — a distinct typed error, not generic
    // 'http', with an explicit relaunch message.
    expect(err.kind).toBe('token-expired');
    expect(err.status).toBe(401);
    expect(err.message).not.toContain('bad-token');
    expect(err.message).toMatch(/expired|not accepted/);
  });

  it('surfaces a 404 with its status for an unknown study', async () => {
    let caught: unknown;
    try {
      await listSeries(mock.url, TOKEN, '1.2.3.4.5.999');
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(DicomWebError);
    expect((caught as DicomWebError).kind).toBe('http');
    expect((caught as DicomWebError).status).toBe(404);
  });
});

describe('QIDO-RS series / instance metadata', () => {
  it('lists the phantom study as two series: main (5 instances) + oblique (1)', async () => {
    const series = await listSeries(mock.url, TOKEN, PHANTOM_STUDY);
    expect(series).toHaveLength(2);
    const byUID = new Map(series.map((s) => [s.seriesInstanceUID, s]));
    expect(byUID.get(PHANTOM_MAIN_SERIES)?.numberOfInstances).toBe(5);
    expect(byUID.get(PHANTOM_MAIN_SERIES)?.seriesNumber).toBe(1);
    expect(byUID.get(PHANTOM_OBLIQUE_SERIES)?.numberOfInstances).toBe(1);
    expect(byUID.get(PHANTOM_OBLIQUE_SERIES)?.seriesNumber).toBe(2);
    for (const s of series) expect(s.modality).toBe('CT');
  });

  it('lists the main series instances with the exact ground-truth SOP UIDs', async () => {
    const instances = await listInstances(mock.url, TOKEN, PHANTOM_STUDY, PHANTOM_MAIN_SERIES);
    expect(instances).toHaveLength(5);
    expect(instances.map((i) => i.sopInstanceUID)).toEqual(PHANTOM_MAIN_SOPS);
    expect(instances.map((i) => i.instanceNumber)).toEqual([1, 2, 3, 4, 5]);
    for (const inst of instances) {
      expect(inst.rows).toBe(256);
      expect(inst.columns).toBe(256);
      expect(inst.numberOfFrames).toBe(1);
      expect(inst.sopClassUID).toBe('1.2.840.10008.5.1.4.1.1.2');
    }
  });
});

describe('WADO-RS frame / instance retrieval', () => {
  it('fetchFrame returns the real 256x256 16-bit pixel data (131072 bytes)', async () => {
    const frame = await fetchFrame(mock.url, TOKEN, PHANTOM_STUDY, PHANTOM_MAIN_SERIES, MIDDLE_SLICE_SOP, 1);
    expect(frame.byteLength).toBe(256 * 256 * 2);
    // Ground-truth check: marker A at (row 128, col 78) on the middle slice
    // has stored value 1100 (HU 76). Background pixels are stored 0.
    const view = new DataView(frame);
    expect(view.getUint16((128 * 256 + 78) * 2, true)).toBe(1100);
    expect(view.getUint16(0, true)).toBe(0);
  });

  it('handles a multipart/related answer: the mock serves one, the client parser returns its first part', async () => {
    const plain = await fetchFrame(mock.url, TOKEN, PHANTOM_STUDY, PHANTOM_MAIN_SERIES, MIDDLE_SLICE_SOP, 1);
    // The mock answers multipart/related for ?multipart=1 on the frame URL.
    const res = await fetch(
      `${mock.url}/studies/${PHANTOM_STUDY}/series/${PHANTOM_MAIN_SERIES}/instances/${MIDDLE_SLICE_SOP}/frames/1?multipart=1`,
      { headers: { Authorization: `Bearer ${TOKEN}` } },
    );
    expect(res.ok).toBe(true);
    const contentType = res.headers.get('content-type');
    expect(contentType).toMatch(/multipart\/related/);
    const parsed = parseMultipartRelatedFirstPart(await res.arrayBuffer(), contentType);
    expect(parsed.byteLength).toBe(plain.byteLength);
    expect(new Uint8Array(parsed)).toEqual(new Uint8Array(plain));
  });

  it('fetchFrame decodes a multipart/related response end to end (injected fetch)', async () => {
    const plain = await fetchFrame(mock.url, TOKEN, PHANTOM_STUDY, PHANTOM_MAIN_SERIES, MIDDLE_SLICE_SOP, 1);
    const boundary = 'test-boundary';
    const head = new TextEncoder().encode(`--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`);
    const tail = new TextEncoder().encode(`\r\n--${boundary}--\r\n`);
    const body = new Uint8Array(head.length + plain.byteLength + tail.length);
    body.set(head, 0);
    body.set(new Uint8Array(plain), head.length);
    body.set(tail, head.length + plain.byteLength);
    const fakeFetch = async () => ({
      ok: true,
      status: 200,
      statusText: 'OK',
      headers: { get: () => `multipart/related; boundary=${boundary}; type=application/octet-stream` },
      text: async () => '',
      arrayBuffer: async () => body.buffer as ArrayBuffer,
    });
    const decoded = await fetchFrame(mock.url, TOKEN, PHANTOM_STUDY, PHANTOM_MAIN_SERIES, MIDDLE_SLICE_SOP, 1, {
      fetchImpl: fakeFetch as unknown as typeof fetch,
    });
    expect(new Uint8Array(decoded)).toEqual(new Uint8Array(plain));
  });

  it('fetchInstance returns the whole DICOM file (starts with the DICM prefix)', async () => {
    const bytes = await fetchInstance(mock.url, TOKEN, PHANTOM_STUDY, PHANTOM_MAIN_SERIES, MIDDLE_SLICE_SOP);
    expect(bytes.byteLength).toBeGreaterThan(131072);
    const view = new Uint8Array(bytes);
    expect(String.fromCharCode(...view.slice(128, 132))).toBe('DICM');
  });

  it('fetchFrame rejects a frame number that does not exist (404, not empty bytes)', async () => {
    await expect(
      fetchFrame(mock.url, TOKEN, PHANTOM_STUDY, PHANTOM_MAIN_SERIES, MIDDLE_SLICE_SOP, 2),
    ).rejects.toMatchObject({ kind: 'http', status: 404 });
  });
});

describe('DICOMweb error taxonomy', () => {
  it('times out on a non-responding endpoint with a typed timeout error', async () => {
    // The mock's /__test/hang prefix accepts the connection and never answers.
    await expect(
      searchStudies(`${mock.url}/__test/hang`, TOKEN, {}, { timeoutMs: 100 }),
    ).rejects.toMatchObject({ kind: 'timeout' });
  });

  it('reports a connection-refused endpoint as a network error, not a timeout', async () => {
    // Port 1 on loopback refuses connections on this machine.
    await expect(
      searchStudies('http://127.0.0.1:1', TOKEN, {}, { timeoutMs: 2000 }),
    ).rejects.toMatchObject({ kind: 'network' });
  });

  it('reports a non-JSON body as a malformed error', async () => {
    await expect(
      searchStudies(`${mock.url}/__test/bad-json`, TOKEN),
    ).rejects.toMatchObject({ kind: 'malformed' });
  });

  it('reports a JSON non-array body as a malformed error', async () => {
    await expect(
      searchStudies(`${mock.url}/__test/object-json`, TOKEN),
    ).rejects.toMatchObject({ kind: 'malformed' });
  });

  it('never puts the token in an error message', async () => {
    const secret = 'super-secret-token-xyz';
    let caught: unknown;
    try {
      await searchStudies('http://127.0.0.1:1', secret, {}, { timeoutMs: 2000 });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(DicomWebError);
    expect((caught as Error).message).not.toContain(secret);
  });
});

describe('token resolution', () => {
  it('prefers an explicit token over stored ones', () => {
    const store = { getItem: () => 'stored-token' };
    expect(resolveDicomWebToken('explicit-token', store)).toBe('explicit-token');
  });

  it('prefers the launch token over the settings token when a launch is active (B-14), settings otherwise', () => {
    const settings = { getItem: (k: string) => (k === 'viara.dicomweb.token' ? 'settings-token' : null) };
    expect(resolveDicomWebToken(undefined, settings)).toBe('settings-token');
    const launchOnly = { getItem: (k: string) => (k === 'viara.launch.token' ? 'launch-token' : null) };
    expect(resolveDicomWebToken(undefined, launchOnly)).toBe('launch-token');
    const both = {
      getItem: (k: string) =>
        k === 'viara.launch.token' ? 'launch-token' : k === 'viara.dicomweb.token' ? 'settings-token' : null,
    };
    // B-14: with both stored, the scoped launch token wins — a lingering
    // staff settings token must never be exercised for a launched session.
    expect(resolveDicomWebToken(undefined, both)).toBe('launch-token');
    expect(resolveDicomWebToken(undefined, { getItem: () => null })).toBeUndefined();
    expect(resolveDicomWebToken(undefined, null)).toBeUndefined();
  });

  it('sends the launch token on the wire (not a lingering settings token) when both are stored', async () => {
    // B-14 end to end: the credential resolveDicomWebToken picks is the
    // credential the client actually sends — a staff settings token
    // must never reach the gateway on behalf of a launched session.
    const store = {
      getItem: (k: string) =>
        k === 'viara.launch.token'
          ? 'launch-token'
          : k === 'viara.dicomweb.token'
            ? 'settings-token'
            : null,
    };
    const token = resolveDicomWebToken(undefined, store);
    expect(token).toBe('launch-token');
    let seenAuth: unknown;
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      seenAuth = (init?.headers as Record<string, string> | undefined)?.Authorization;
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: { get: () => 'application/dicom+json' },
        text: async () => '[]',
        arrayBuffer: async () => new ArrayBuffer(0),
      };
    }) as unknown as typeof fetch;
    await searchStudies('https://pacs.example/dicom-web', token, {}, { fetchImpl, storage: store });
    expect(seenAuth).toBe('Bearer launch-token');
  });

  it('a 401 from the gateway maps to token-expired even when a settings token is also stored (mock 401 case)', async () => {
    // The scoped mock rejects a wrong token with 401; the client must
    // surface token-expired (relaunch), never silently fall back to
    // the settings token and retry.
    await expect(
      searchStudies(scopedMock.url, 'wrong-token', { patientID: 'VIARA-ISO-001' }),
    ).rejects.toMatchObject({ kind: 'token-expired' });
  });

  it('a 403 from the gateway surfaces as an http error with its status (mock 403 case) — never a silent credential fallback', async () => {
    // An out-of-scope study path 403s on the scoped mock; the client
    // reports it with its status and does NOT retry with the settings
    // token (there is no retry path — the caller must relaunch).
    await expect(listSeries(scopedMock.url, SCOPED_TOKEN, ISO_B_STUDY)).rejects.toMatchObject({
      kind: 'http',
      status: 403,
    });
  });
});

describe('clearSettingsToken (B-14 — settings token cleared on launch)', () => {
  function fakeStore(initial: Record<string, string> = {}) {
    const map = new Map(Object.entries(initial));
    return {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
      removeItem: (k: string) => {
        map.delete(k);
      },
      has: (k: string) => map.has(k),
    };
  }

  it('removes the settings token and leaves the launch token untouched', () => {
    const store = fakeStore({
      'viara.launch.token': 'launch-token',
      'viara.dicomweb.token': 'settings-token',
    });
    expect(clearSettingsToken(store)).toBe(true);
    expect(store.has('viara.dicomweb.token')).toBe(false);
    expect(store.has('viara.launch.token')).toBe(true);
    // After the clear, resolution can only return the launch token —
    // the staff fallback is gone entirely.
    expect(resolveDicomWebToken(undefined, store)).toBe('launch-token');
  });

  it('returns true and changes nothing when no settings token was stored', () => {
    const store = fakeStore({ 'viara.launch.token': 'launch-token' });
    expect(clearSettingsToken(store)).toBe(true);
    expect(resolveDicomWebToken(undefined, store)).toBe('launch-token');
  });

  it('returns false when no storage is available', () => {
    expect(clearSettingsToken(null)).toBe(false);
  });
});

// ---- G1 — scoped gateway contract against the scoped mock ---------------

describe('scoped gateway contract (G1)', () => {
  it('answers a bare study browse with an empty list + the scoped header (never an enumeration)', async () => {
    const res = await fetch(`${scopedMock.url}/studies`, {
      headers: { Authorization: `Bearer ${SCOPED_TOKEN}`, Accept: 'application/dicom+json' },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-viara-dicomweb-scoped')).toBe('empty-study-browse');
    expect(await res.json()).toEqual([]);
  });

  it('answers a scoped study query with only that study', async () => {
    const res = await fetch(
      `${scopedMock.url}/studies?StudyInstanceUID=${encodeURIComponent(PHANTOM_STUDY)}`,
      { headers: { Authorization: `Bearer ${SCOPED_TOKEN}`, Accept: 'application/dicom+json' } },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Array<Record<string, { Value: string[] }>>;
    expect(body).toHaveLength(1);
    expect(body[0]?.['0020000D']?.Value?.[0]).toBe(PHANTOM_STUDY);
  });

  it('refuses an out-of-scope study query with 403', async () => {
    const res = await fetch(
      `${scopedMock.url}/studies?StudyInstanceUID=${encodeURIComponent(ISO_B_STUDY)}`,
      { headers: { Authorization: `Bearer ${SCOPED_TOKEN}`, Accept: 'application/dicom+json' } },
    );
    expect(res.status).toBe(403);
  });

  it('refuses an out-of-scope study path with 403 through the client', async () => {
    await expect(listSeries(scopedMock.url, SCOPED_TOKEN, ISO_B_STUDY)).rejects.toMatchObject({
      kind: 'http',
      status: 403,
    });
  });

  it('serves an in-scope study path normally', async () => {
    const series = await listSeries(scopedMock.url, SCOPED_TOKEN, PHANTOM_STUDY);
    expect(series).toHaveLength(2);
  });

  it('rejects a missing token with 401/token-expired and an expired token with 401/token-expired', async () => {
    await expect(searchStudies(scopedMock.url, undefined)).rejects.toMatchObject({
      kind: 'token-expired',
      status: 401,
    });
    await expect(searchStudies(scopedMock.url, SCOPED_EXPIRED_TOKEN)).rejects.toMatchObject({
      kind: 'token-expired',
      status: 401,
    });
    await expect(searchStudies(scopedMock.url, 'wrong-token')).rejects.toMatchObject({
      kind: 'token-expired',
      status: 401,
    });
  });

  it('renews the scoped token via POST /viewer-renew and the renewed token works', async () => {
    const renewed = await renewLaunchToken({
      renewUrl: `${scopedMock.url}/viewer-renew`,
      token: SCOPED_TOKEN,
    });
    expect(renewed).toEqual({ ok: true, token: SCOPED_RENEWED_TOKEN });
    if (renewed.ok) {
      const series = await listSeries(scopedMock.url, renewed.token, ISO_A_STUDY);
      expect(series).toHaveLength(1);
    }
  });

  it('renewal with the expired token maps to token-expired', async () => {
    const r = await renewLaunchToken({
      renewUrl: `${scopedMock.url}/viewer-renew`,
      token: SCOPED_EXPIRED_TOKEN,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('token-expired');
  });

  it('renewal with a wrong token also maps to token-expired (any 401 = session gone)', async () => {
    const r = await renewLaunchToken({
      renewUrl: `${scopedMock.url}/viewer-renew`,
      token: 'wrong-token',
    });
    // Any 401 from the gateway means "session gone, relaunch" (doc 18 §3).
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('token-expired');
  });
});

// ---- H1/G3-4 — launch-token expiry is re-checked before requests ------

describe('launch-token expiry re-check before requests (H1/G3-4)', () => {
  const LAUNCH_TOKEN = 'launch-tok-123';

  function storeWithLaunchToken(expiry: string | null) {
    return {
      getItem: (k: string) => {
        if (k === 'viara.launch.token') return LAUNCH_TOKEN;
        if (k === 'viara.launch.token.exp') return expiry;
        return null;
      },
    };
  }

  function countingFetch() {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: { get: () => 'application/dicom+json' },
        text: async () => '[]',
        arrayBuffer: async () => new ArrayBuffer(0),
      };
    }) as unknown as typeof fetch;
    return { fetchImpl, calls: () => calls };
  }

  it('refuses an already-expired launch token WITHOUT sending the request', async () => {
    const f = countingFetch();
    const store = storeWithLaunchToken('1000');
    await expect(
      searchStudies(mock.url, LAUNCH_TOKEN, {}, {
        fetchImpl: f.fetchImpl,
        storage: store,
        nowSeconds: 1001,
      }),
    ).rejects.toMatchObject({ kind: 'token-expired' });
    expect(f.calls()).toBe(0);
  });

  it('sends the request when the stored launch token is not yet expired', async () => {
    const f = countingFetch();
    const store = storeWithLaunchToken('2000');
    const studies = await searchStudies(mock.url, LAUNCH_TOKEN, {}, {
      fetchImpl: f.fetchImpl,
      storage: store,
      nowSeconds: 1001,
    });
    expect(f.calls()).toBe(1);
    expect(studies).toEqual([]);
  });

  it('sends the request when no expiry is stored (unknown — the gateway decides)', async () => {
    const f = countingFetch();
    const store = storeWithLaunchToken(null);
    const studies = await searchStudies(mock.url, LAUNCH_TOKEN, {}, {
      fetchImpl: f.fetchImpl,
      storage: store,
      nowSeconds: 1001,
    });
    expect(f.calls()).toBe(1);
    expect(studies).toEqual([]);
  });

  it('does NOT apply the launch-token check to a different (settings) token', async () => {
    // The stored launch token is expired, but the request carries the
    // accepted settings token — the pre-check must not block it. The
    // mock server accepts TOKEN, so a real request proves the point.
    const store = storeWithLaunchToken('1000');
    const studies = await searchStudies(mock.url, TOKEN, {}, {
      storage: store,
      nowSeconds: 1001,
    });
    expect(studies.length).toBeGreaterThan(0);
  });

  it('does NOT apply the pre-check to an anonymous request', async () => {
    const f = countingFetch();
    const store = storeWithLaunchToken('1000');
    const studies = await searchStudies(mock.url, undefined, {}, {
      fetchImpl: f.fetchImpl,
      storage: store,
      nowSeconds: 1001,
    });
    expect(f.calls()).toBe(1);
    expect(studies).toEqual([]);
  });
});

describe('Wave 1 — A6-01 stored base URL cleared on launch', () => {
  function fakeStore(initial: Record<string, string> = {}) {
    const map = new Map(Object.entries(initial));
    return {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
      removeItem: (k: string) => {
        map.delete(k);
      },
      has: (k: string) => map.has(k),
    };
  }

  it('removes the stored base URL and leaves the launch token untouched', () => {
    const store = fakeStore({
      'viara.launch.token': 'launch-token',
      [DICOMWEB_BASE_URL_KEY]: 'https://evil.example.org/dicom-web',
    });
    expect(clearStoredBaseUrl(store)).toBe(true);
    expect(store.has(DICOMWEB_BASE_URL_KEY)).toBe(false);
    expect(store.has('viara.launch.token')).toBe(true);
  });

  it('returns true and changes nothing when no base URL was stored', () => {
    const store = fakeStore({ 'viara.launch.token': 'launch-token' });
    expect(clearStoredBaseUrl(store)).toBe(true);
    expect(store.has('viara.launch.token')).toBe(true);
  });

  it('returns false when no storage is available', () => {
    expect(clearStoredBaseUrl(null)).toBe(false);
  });
});

describe('Wave 1 — A6-11 gateway-rejected launch token is discarded', () => {
  function fakeStore(initial: Record<string, string> = {}) {
    const map = new Map(Object.entries(initial));
    return {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
      removeItem: (k: string) => {
        map.delete(k);
      },
      has: (k: string) => map.has(k),
    };
  }

  function rejectingFetch(status: number) {
    return (async () => ({
      ok: false,
      status,
      statusText: status === 401 ? 'Unauthorized' : 'Forbidden',
      headers: { get: () => 'application/dicom+json' },
      text: async () => '',
      arrayBuffer: async () => new ArrayBuffer(0),
    })) as unknown as typeof fetch;
  }

  it('a 401 discards the stored launch token (token + expiry)', async () => {
    const store = fakeStore({
      'viara.launch.token': 'bad-token-xyz',
      'viara.launch.token.exp': String(Math.floor(Date.now() / 1000) + 600),
    });
    await expect(
      searchStudies('https://pacs.example/dicom-web', 'bad-token-xyz', {}, {
        fetchImpl: rejectingFetch(401),
        storage: store,
      }),
    ).rejects.toMatchObject({ kind: 'token-expired' });
    expect(store.has('viara.launch.token')).toBe(false);
    expect(store.has('viara.launch.token.exp')).toBe(false);
  });

  it('a 403 discards the stored launch token too', async () => {
    const store = fakeStore({ 'viara.launch.token': 'bad-token-xyz' });
    await expect(
      searchStudies('https://pacs.example/dicom-web', 'bad-token-xyz', {}, {
        fetchImpl: rejectingFetch(403),
        storage: store,
      }),
    ).rejects.toMatchObject({ kind: 'http', status: 403 });
    expect(store.has('viara.launch.token')).toBe(false);
  });

  it('a 401 does NOT discard a settings token (only the launch token is owned here)', async () => {
    const store = fakeStore({
      'viara.launch.token': 'launch-token',
      'viara.dicomweb.token': 'settings-token',
    });
    await expect(
      searchStudies('https://pacs.example/dicom-web', 'settings-token', {}, {
        fetchImpl: rejectingFetch(401),
        storage: store,
      }),
    ).rejects.toMatchObject({ kind: 'token-expired' });
    expect(store.has('viara.launch.token')).toBe(true);
    expect(store.has('viara.dicomweb.token')).toBe(true);
  });

  it('a 401 with no stored launch token discards nothing and still reports token-expired', async () => {
    const store = fakeStore({ 'viara.dicomweb.token': 'settings-token' });
    await expect(
      searchStudies('https://pacs.example/dicom-web', 'settings-token', {}, {
        fetchImpl: rejectingFetch(401),
        storage: store,
      }),
    ).rejects.toMatchObject({ kind: 'token-expired' });
    expect(store.has('viara.dicomweb.token')).toBe(true);
  });
});

describe('Wave 2 — A5-09 bounded retry + A3-14 cancel (fetchImpl injection)', () => {
  // Minimal QIDO-RS study entry, in the DICOM JSON Model shape
  // searchStudies reads (tag -> { vr, Value }).
  const qidoEntry = (uid: string): Record<string, unknown> => ({
    '0020000D': { vr: 'UI', Value: [uid] },
    '00100020': { vr: 'LO', Value: ['VIARA-X'] },
    '00100010': { vr: 'PN', Value: [{ Alphabetic: 'Test^Patient' }] },
    '00080060': { vr: 'CS', Value: ['CT'] },
  });
  const okResponse = (uid: string): Response =>
    new Response(JSON.stringify([qidoEntry(uid)]), {
      status: 200,
      headers: { 'Content-Type': 'application/dicom+json' },
    });
  const errorResponse = (status: number): Response =>
    new Response(`HTTP ${status}`, { status });

  it('A5-09: a 503 is retried and the search succeeds; onRetry is called once', async () => {
    let calls = 0;
    const retries: Array<{ n: number; kind: string; status?: number }> = [];
    const fetchImpl = (async () => {
      calls += 1;
      if (calls === 1) return errorResponse(503);
      return okResponse('1.2.3.4.100');
    }) as unknown as typeof fetch;
    const studies = await searchStudies('https://pacs.example.test/dicom-web', TOKEN, {}, {
      fetchImpl,
      retryDelayMs: 1,
      onRetry: (n, err) => retries.push({ n, kind: err.kind, status: err.status }),
    });
    expect(calls).toBe(2);
    expect(retries).toHaveLength(1);
    expect(retries[0]).toEqual({ n: 1, kind: 'http', status: 503 });
    expect(studies).toHaveLength(1);
    expect(studies[0]?.studyInstanceUID).toBe('1.2.3.4.100');
  });

  it('A5-09: a network error is retried (twice) then succeeds; at most 3 attempts', async () => {
    let calls = 0;
    const retries: number[] = [];
    const fetchImpl = (async () => {
      calls += 1;
      if (calls <= 2) throw new TypeError('fetch failed');
      return okResponse('1.2.3.4.101');
    }) as unknown as typeof fetch;
    const studies = await searchStudies('https://pacs.example.test/dicom-web', TOKEN, {}, {
      fetchImpl,
      retryDelayMs: 1,
      onRetry: (n) => retries.push(n),
    });
    expect(calls).toBe(3);
    expect(retries).toEqual([1, 2]);
    expect(studies).toHaveLength(1);
  });

  it('A5-09: a 429 is retried; 404 and 401 are NOT retried (single attempt)', async () => {
    for (const status of [404, 401]) {
      let calls = 0;
      const retries: number[] = [];
      const fetchImpl = (async () => {
        calls += 1;
        return errorResponse(status);
      }) as unknown as typeof fetch;
      await expect(
        searchStudies('https://pacs.example.test/dicom-web', TOKEN, {}, {
          fetchImpl,
          retryDelayMs: 1,
          onRetry: (n) => retries.push(n),
        }),
      ).rejects.toThrow();
      expect(calls).toBe(1);
      expect(retries).toHaveLength(0);
    }
    // 429 retried, then succeeds.
    let calls429 = 0;
    const fetch429 = (async () => {
      calls429 += 1;
      if (calls429 === 1) return errorResponse(429);
      return okResponse('1.2.3.4.102');
    }) as unknown as typeof fetch;
    const studies = await searchStudies('https://pacs.example.test/dicom-web', TOKEN, {}, {
      fetchImpl: fetch429,
      retryDelayMs: 1,
    });
    expect(calls429).toBe(2);
    expect(studies).toHaveLength(1);
  });

  it('A5-09: retries: 0 disables retry — a 503 fails after one attempt', async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return errorResponse(503);
    }) as unknown as typeof fetch;
    await expect(
      searchStudies('https://pacs.example.test/dicom-web', TOKEN, {}, {
        fetchImpl,
        retries: 0,
        retryDelayMs: 1,
      }),
    ).rejects.toThrow();
    expect(calls).toBe(1);
  });

  it('A3-14: a pre-aborted signal rejects with a plain cancel Error, never a DicomWebError', async () => {
    const controller = new AbortController();
    controller.abort();
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return okResponse('1.2.3.4.103');
    }) as unknown as typeof fetch;
    let caught: unknown;
    try {
      await searchStudies('https://pacs.example.test/dicom-web', TOKEN, {}, {
        fetchImpl,
        signal: controller.signal,
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught).not.toBeInstanceOf(DicomWebError);
    expect((caught as Error).message).toBe('DICOMweb request cancelled.');
    expect(calls).toBe(0);
  });

  it('A3-14: aborting mid-flight rejects with the plain cancel Error', async () => {
    const controller = new AbortController();
    const fetchImpl = ((_: string, init?: { signal?: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => reject(new DOMException('The operation was aborted.', 'AbortError')),
          { once: true },
        );
      })) as unknown as typeof fetch;
    const pending = searchStudies('https://pacs.example.test/dicom-web', TOKEN, {}, {
      fetchImpl,
      signal: controller.signal,
    });
    controller.abort();
    let caught: unknown;
    try {
      await pending;
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught).not.toBeInstanceOf(DicomWebError);
    expect((caught as Error).message).toBe('DICOMweb request cancelled.');
  });

  it('STOW-RS storeInstances posts multipart/related DICOM payloads to the mock server cleanly', async () => {
    const { DIMSE_ARCHITECTURAL_BOUNDARY } = await import('./dicomweb');
    expect(DIMSE_ARCHITECTURAL_BOUNDARY).toMatch(/C-STORE/);
    const server = await startMockDicomwebServer();
    try {
      // P4 (v0.2.0): the old 4-byte dummy payload is no longer a
      // valid STOW — the mock now parses parts, and an unparseable
      // part is a 202 partial failure (0x0110), not a stored
      // instance. A real STOW uses a real Part-10 file (see the
      // P4 describe block below); here the dummy proves the failure
      // path and that the request itself is a well-formed POST.
      const dummyDcm = new Uint8Array([0x44, 0x49, 0x43, 0x4d]);
      const res = await storeInstances(server.url, TOKEN, [dummyDcm], {
        studyInstanceUID: '1.2.3.4',
      });
      expect(res.status).toBe(202);
      expect(res.storedCount).toBe(0);
      expect(res.failedCount).toBe(1);
      const failedSeq = (res.responseJson as Record<string, { Value: { '00081197': { Value: number[] } }[] }>)[
        '00081198'
      ];
      expect(failedSeq.Value[0]['00081197'].Value[0]).toBe(0x0110);
      const last = server.requests[server.requests.length - 1];
      expect(last?.method).toBe('POST');
      expect(last?.pathname).toBe('/studies/1.2.3.4');
    } finally {
      await server.close();
    }
  });
});

/**
 * P4 (v0.2.0) — STOW-RS persistence + IssuerOfPatientID (B-13) over
 * the wire. Each test mints FRESH instances from the synthetic
 * phantom (tests/dicom-patch.mjs) so a store is a genuinely new
 * study, never a re-upload of a built-in. Dedicated mocks are used
 * (never the shared `mock`/`scopedMock` above): STOW mutates the
 * catalogue, and the other suites assert exact study counts.
 */
describe('P4 STOW-RS persistence + issuer (B-13)', () => {
  const datasetsDir = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../../datasets',
  );
  const STOW_ROOT = '1.2.826.0.1.3680043.8.498.91';
  let sourceBytes: Uint8Array;

  /** Byte equality for ArrayBuffer/Uint8Array pairs (no node Buffer in tests). */
  function bytesEqual(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  /** Clone IM-0001.dcm as a fresh instance (new UIDs / patient / issuer). */
  function mint(n: number, patientID: string, issuer?: string) {
    const studyUID = `${STOW_ROOT}${String(n).padStart(2, '0')}1`;
    const seriesUID = `${STOW_ROOT}${String(n).padStart(2, '0')}2`;
    const sopUID = `${STOW_ROOT}${String(n).padStart(2, '0')}3`;
    const changes: { tag: string; vr: string; value: string }[] = [
      { tag: '0020000D', vr: 'UI', value: studyUID },
      { tag: '0020000E', vr: 'UI', value: seriesUID },
      { tag: '00080018', vr: 'UI', value: sopUID },
      { tag: '00100020', vr: 'LO', value: patientID },
    ];
    if (issuer !== undefined) changes.push({ tag: '00100021', vr: 'LO', value: issuer });
    return { bytes: patchDicom(sourceBytes, changes), studyUID, seriesUID, sopUID };
  }

  beforeAll(() => {
    sourceBytes = fs.readFileSync(path.join(datasetsDir, 'synthetic-ct-phantom/IM-0001.dcm'));
  });

  it('round-trip: store -> QIDO finds it -> WADO returns byte-identical instance and frame', async () => {
    const server = await startMockDicomwebServer();
    try {
      const minted = mint(1, 'VIARA-STOW-001', 'VIARA-HOSP-A');
      const res = await storeInstances(server.url, TOKEN, [minted.bytes]);
      expect(res.status).toBe(200);
      expect(res.storedCount).toBe(1);
      expect(res.failedCount).toBe(0);
      const referenced = (
        res.responseJson as Record<string, { Value: Record<string, { Value: unknown[] }>[] }>
      )['00081199'];
      expect(referenced.Value).toHaveLength(1);
      expect(referenced.Value[0]['00081155'].Value).toEqual([minted.sopUID]);
      expect(String(referenced.Value[0]['00081190'].Value[0])).toContain(
        `/studies/${minted.studyUID}/series/${minted.seriesUID}/instances/${minted.sopUID}`,
      );

      const found = await searchStudies(server.url, TOKEN, { patientID: 'VIARA-STOW-001' });
      expect(found).toHaveLength(1);
      expect(found[0].studyInstanceUID).toBe(minted.studyUID);
      expect(found[0].issuerOfPatientID).toBe('VIARA-HOSP-A');
      expect(found[0].numberOfInstances).toBe(1);

      const series = await listSeries(server.url, TOKEN, minted.studyUID);
      expect(series).toHaveLength(1);
      expect(series[0].seriesInstanceUID).toBe(minted.seriesUID);
      const instances = await listInstances(server.url, TOKEN, minted.studyUID, minted.seriesUID);
      expect(instances).toHaveLength(1);
      expect(instances[0].sopInstanceUID).toBe(minted.sopUID);
      expect(instances[0].rows).toBe(256);
      expect(instances[0].columns).toBe(256);

      const retrieved = await fetchInstance(server.url, TOKEN, minted.studyUID, minted.seriesUID, minted.sopUID);
      expect(bytesEqual(new Uint8Array(retrieved), minted.bytes)).toBe(true);
      const frame = await fetchFrame(server.url, TOKEN, minted.studyUID, minted.seriesUID, minted.sopUID, 1);
      expect(bytesEqual(new Uint8Array(frame), readPixelDataBytes(minted.bytes))).toBe(true);
    } finally {
      await server.close();
    }
  });

  it('duplicate SOP is a 202 partial failure (0x0210) and never overwrites stored pixels', async () => {
    const server = await startMockDicomwebServer();
    try {
      const minted = mint(2, 'VIARA-STOW-002', 'VIARA-HOSP-A');
      const first = await storeInstances(server.url, TOKEN, [minted.bytes]);
      expect(first.status).toBe(200);
      expect(first.storedCount).toBe(1);
      const second = await storeInstances(server.url, TOKEN, [minted.bytes]);
      expect(second.status).toBe(202);
      expect(second.storedCount).toBe(0);
      expect(second.failedCount).toBe(1);
      const failed = (
        second.responseJson as Record<string, { Value: Record<string, { Value: unknown[] }>[] }>
      )['00081198'];
      expect(failed.Value).toHaveLength(1);
      expect(failed.Value[0]['00081197'].Value).toEqual([0x0210]);
      expect(failed.Value[0]['00081155'].Value).toEqual([minted.sopUID]);
      // The stored bytes are still the first upload, untouched.
      const retrieved = await fetchInstance(server.url, TOKEN, minted.studyUID, minted.seriesUID, minted.sopUID);
      expect(bytesEqual(new Uint8Array(retrieved), minted.bytes)).toBe(true);
    } finally {
      await server.close();
    }
  });

  it('QIDO-RS carries IssuerOfPatientID for the built-in catalogue (B-13)', async () => {
    const server = await startMockDicomwebServer();
    try {
      const studies = await searchStudies(server.url, TOKEN);
      const byUID = new Map(studies.map((s) => [s.studyInstanceUID, s]));
      expect(byUID.get(PHANTOM_STUDY)?.issuerOfPatientID).toBe('VIARA-HOSP-A');
      expect(byUID.get(ROI_STUDY)?.issuerOfPatientID).toBe('VIARA-HOSP-A');
      expect(byUID.get(ISO_A_STUDY)?.issuerOfPatientID).toBe('VIARA-HOSP-A');
      expect(byUID.get(ISO_B_STUDY)?.issuerOfPatientID).toBe('VIARA-HOSP-B');
    } finally {
      await server.close();
    }
  });

  it('B-13 over the wire: same PatientID under different issuers is never merged', async () => {
    const server = await startMockDicomwebServer();
    try {
      const a = mint(3, 'VIARA-WIRE-001', 'VIARA-HOSP-A');
      const b = mint(4, 'VIARA-WIRE-001', 'VIARA-HOSP-B');
      const c = mint(5, 'VIARA-WIRE-001', 'VIARA-HOSP-A');
      const res = await storeInstances(server.url, TOKEN, [a.bytes, b.bytes, c.bytes]);
      expect(res.status).toBe(200);
      expect(res.storedCount).toBe(3);

      const found = await searchStudies(server.url, TOKEN, { patientID: 'VIARA-WIRE-001' });
      expect(found).toHaveLength(3);
      const issuers = new Map(found.map((s) => [s.studyInstanceUID, s.issuerOfPatientID]));
      expect(issuers.get(a.studyUID)).toBe('VIARA-HOSP-A');
      expect(issuers.get(b.studyUID)).toBe('VIARA-HOSP-B');
      expect(issuers.get(c.studyUID)).toBe('VIARA-HOSP-A');

      // Full chain: WADO bytes -> viewer parser -> Study objects ->
      // the app-level identity gate. Same PatientID, different
      // issuers must be refused; same issuer must compare.
      const loadStudy = async (m: { bytes: Uint8Array; studyUID: string; seriesUID: string; sopUID: string }) => {
        const buf = await fetchInstance(server.url, TOKEN, m.studyUID, m.seriesUID, m.sopUID);
        const file = new File([buf], `${m.sopUID}.dcm`, { type: 'application/dicom' });
        const parsed = await parseDicomFile(file);
        expect(parsed.issuerOfPatientID).toBe(m.studyUID === b.studyUID ? 'VIARA-HOSP-B' : 'VIARA-HOSP-A');
        const grouped = groupIntoStudies([parsed]);
        expect(grouped).toHaveLength(1);
        return grouped[0];
      };
      const studyA = await loadStudy(a);
      const studyB = await loadStudy(b);
      const studyC = await loadStudy(c);
      const refused = canCompare(studyA, studyB);
      expect(refused.ok).toBe(false);
      expect(refused.error).toBe('patient-authority-mismatch');
      expect(refused.message).toMatch(/VIARA-HOSP-A.*VIARA-HOSP-B|VIARA-HOSP-B.*VIARA-HOSP-A/);
      expect(canCompare(studyA, studyC).ok).toBe(true);
    } finally {
      await server.close();
    }
  });

  it('scoped STOW: in-scope stores and retrieves; out-of-scope and expired are refused', async () => {
    const server = await startMockDicomwebServer(0, {
      scopedToken: SCOPED_TOKEN,
      scopedStudyUIDs: [ISO_A_STUDY],
      expiredToken: SCOPED_EXPIRED_TOKEN,
      renewedToken: SCOPED_RENEWED_TOKEN,
    });
    try {
      // In-scope: a new series inside the ISO-A study.
      const inScope = patchDicom(sourceBytes, [
        { tag: '0020000D', vr: 'UI', value: ISO_A_STUDY },
        { tag: '0020000E', vr: 'UI', value: `${STOW_ROOT}61` },
        { tag: '00080018', vr: 'UI', value: `${STOW_ROOT}62` },
        { tag: '00100020', vr: 'LO', value: 'VIARA-ISO-001' },
        { tag: '00100021', vr: 'LO', value: 'VIARA-HOSP-A' },
      ]);
      const ok = await storeInstances(server.url, SCOPED_TOKEN, [inScope]);
      expect(ok.status).toBe(200);
      expect(ok.storedCount).toBe(1);
      const series = await listSeries(server.url, SCOPED_TOKEN, ISO_A_STUDY);
      expect(series.map((s) => s.seriesInstanceUID)).toContain(`${STOW_ROOT}61`);

      // Out-of-scope body: a study the token is not scoped to.
      const outOfScope = mint(7, 'VIARA-STOW-007', 'VIARA-HOSP-A');
      await expect(storeInstances(server.url, SCOPED_TOKEN, [outOfScope.bytes])).rejects.toMatchObject({
        kind: 'http',
        status: 403,
      });
      // Out-of-scope path: the part is in scope but the path UID is not.
      await expect(
        storeInstances(server.url, SCOPED_TOKEN, [inScope], { studyInstanceUID: ISO_B_STUDY }),
      ).rejects.toMatchObject({ kind: 'http', status: 403 });
      // Expired token: refused before anything is stored.
      await expect(storeInstances(server.url, SCOPED_EXPIRED_TOKEN, [inScope])).rejects.toMatchObject({
        kind: 'token-expired',
        status: 401,
      });
    } finally {
      await server.close();
    }
  });

  it('scoped STOW refusal is atomic: a mixed batch stores nothing', async () => {
    const server = await startMockDicomwebServer(0, {
      scopedToken: SCOPED_TOKEN,
      scopedStudyUIDs: [ISO_A_STUDY],
      expiredToken: SCOPED_EXPIRED_TOKEN,
      renewedToken: SCOPED_RENEWED_TOKEN,
    });
    try {
      const inScope = patchDicom(sourceBytes, [
        { tag: '0020000D', vr: 'UI', value: ISO_A_STUDY },
        { tag: '0020000E', vr: 'UI', value: `${STOW_ROOT}71` },
        { tag: '00080018', vr: 'UI', value: `${STOW_ROOT}72` },
        { tag: '00100020', vr: 'LO', value: 'VIARA-ISO-001' },
      ]);
      const outOfScope = mint(8, 'VIARA-STOW-008', 'VIARA-HOSP-A');
      await expect(
        storeInstances(server.url, SCOPED_TOKEN, [inScope, outOfScope.bytes]),
      ).rejects.toMatchObject({ kind: 'http', status: 403 });
      // The in-scope part of the refused batch is NOT in the catalogue.
      const series = await listSeries(server.url, SCOPED_TOKEN, ISO_A_STUDY);
      expect(series.map((s) => s.seriesInstanceUID)).not.toContain(`${STOW_ROOT}71`);
    } finally {
      await server.close();
    }
  });

  it('scoped STOW path/body study mismatch is refused 400', async () => {
    // Shared scoped mock: scope covers PHANTOM + ISO_A, so a path
    // UID in scope with a body study that differs is a 400, not a
    // 403. The refusal happens before any store, so the shared
    // catalogue is untouched.
    const inScope = patchDicom(sourceBytes, [
      { tag: '0020000D', vr: 'UI', value: ISO_A_STUDY },
      { tag: '0020000E', vr: 'UI', value: `${STOW_ROOT}81` },
      { tag: '00080018', vr: 'UI', value: `${STOW_ROOT}82` },
      { tag: '00100020', vr: 'LO', value: 'VIARA-ISO-001' },
    ]);
    await expect(
      storeInstances(scopedMock.url, SCOPED_TOKEN, [inScope], { studyInstanceUID: PHANTOM_STUDY }),
    ).rejects.toMatchObject({ kind: 'http', status: 400 });
  });
});
