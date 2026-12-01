import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchStudyFiles, LAUNCH_FETCH_MAX_INSTANCES } from './launchFetch';
import { DicomWebError } from './dicomweb';

const STUDY = '1.2.3.4';
const SERIES = '1.2.3.4.1';
const SOP_A = '1.2.3.4.1.1';
const SOP_B = '1.2.3.4.1.2';

function qidoEntry(extra: Record<string, unknown>): Record<string, unknown> {
  return {
    '0020000D': { vr: 'UI', Value: [STUDY] },
    '0020000E': { vr: 'UI', Value: [SERIES] },
    ...extra,
  };
}

/** Stub fetchImpl: QIDO JSON for series/instances, raw bytes for WADO. */
type StubResponse = {
  ok: boolean;
  status: number;
  statusText: string;
  headers: { get: (name: string) => string | null };
  text: () => Promise<string>;
  arrayBuffer: () => Promise<ArrayBuffer>;
};

function stubFetchImpl() {
  const calls: string[] = [];
  const fn = vi.fn(async (input: string): Promise<StubResponse> => {
    calls.push(input);
    const url = new URL(input);
    const headers = { get: (name: string) => (name.toLowerCase() === 'content-type' ? 'application/dicom+json' : null) };
    if (url.pathname.endsWith('/series')) {
      return {
        ok: true, status: 200, statusText: 'OK', headers,
        text: async () => JSON.stringify([qidoEntry({})]),
        arrayBuffer: async () => new ArrayBuffer(0),
      };
    }
    if (url.pathname.endsWith('/instances')) {
      return {
        ok: true, status: 200, statusText: 'OK', headers,
        text: async () =>
          JSON.stringify([
            qidoEntry({ '00080018': { vr: 'UI', Value: [SOP_A] } }),
            qidoEntry({ '00080018': { vr: 'UI', Value: [SOP_B] } }),
          ]),
        arrayBuffer: async () => new ArrayBuffer(0),
      };
    }
    // WADO-RS whole instance: raw DICOM bytes.
    const bytes = new Uint8Array([0x44, 0x49, 0x43, 0x4d]).buffer;
    return {
      ok: true, status: 200, statusText: 'OK',
      headers: { get: () => 'application/dicom' },
      text: async () => '',
      arrayBuffer: async () => bytes,
    };
  });
  return { fn: fn as unknown as typeof fetch, calls };
}

describe('fetchStudyFiles', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('fetches every instance of the study as Files, in order', async () => {
    const { fn, calls } = stubFetchImpl();
    const files = await fetchStudyFiles({
      baseUrl: 'http://127.0.0.1:8043',
      studyInstanceUID: STUDY,
      options: { fetchImpl: fn },
    });
    expect(files).toHaveLength(2);
    expect(files[0]!.name).toBe(`${SOP_A}.dcm`);
    expect(files[1]!.name).toBe(`${SOP_B}.dcm`);
    expect(new Uint8Array(await files[0]!.arrayBuffer())).toEqual(
      new Uint8Array([0x44, 0x49, 0x43, 0x4d]),
    );
    // Series list, instance list, then one WADO fetch per instance.
    expect(calls).toHaveLength(4);
    expect(calls[0]).toContain(`/studies/${STUDY}/series`);
    expect(calls[1]).toContain(`/series/${SERIES}/instances`);
    expect(calls[2]).toContain(`/instances/${SOP_A}`);
    expect(calls[3]).toContain(`/instances/${SOP_B}`);
  });

  it('requires a StudyInstanceUID', async () => {
    await expect(
      fetchStudyFiles({ baseUrl: 'http://127.0.0.1:8043', studyInstanceUID: '' }),
    ).rejects.toThrow('requires a StudyInstanceUID');
  });

  it('passes server errors through as typed DicomWebError', async () => {
    const fn = vi.fn(async () => ({
      ok: false, status: 403, statusText: 'Forbidden',
      headers: { get: () => null },
      text: async () => '',
      arrayBuffer: async () => new ArrayBuffer(0),
    })) as unknown as typeof fetch;
    await expect(
      fetchStudyFiles({
        baseUrl: 'http://127.0.0.1:8043',
        studyInstanceUID: STUDY,
        options: { fetchImpl: fn },
      }),
    ).rejects.toBeInstanceOf(DicomWebError);
  });

  it('refuses a study over the instance cap', async () => {
    const many = Array.from({ length: LAUNCH_FETCH_MAX_INSTANCES + 1 }, (_, i) =>
      qidoEntry({ '00080018': { vr: 'UI', Value: [`1.2.3.4.1.${i + 1}`] } }),
    );
    const fn = vi.fn(async (input: string) => {
      const url = new URL(input);
      const headers = { get: () => 'application/dicom+json' };
      if (url.pathname.endsWith('/series')) {
        return { ok: true, status: 200, statusText: 'OK', headers, text: async () => JSON.stringify([qidoEntry({})]), arrayBuffer: async () => new ArrayBuffer(0) };
      }
      return { ok: true, status: 200, statusText: 'OK', headers, text: async () => JSON.stringify(many), arrayBuffer: async () => new ArrayBuffer(0) };
    }) as unknown as typeof fetch;
    await expect(
      fetchStudyFiles({
        baseUrl: 'http://127.0.0.1:8043',
        studyInstanceUID: STUDY,
        options: { fetchImpl: fn },
      }),
    ).rejects.toThrow(`more than ${LAUNCH_FETCH_MAX_INSTANCES} instances`);
  });

  // REMEDIATION (B-14): the patient auto-fetch used to send NO
  // Authorization header at all — the token travelled as `undefined`
  // to fetchDicomWeb, which only sends a header for a defined token.
  // An auth-enforcing gateway (scoped mock, real VIARA gateway)
  // answered 401 and the Patient Viewer could never load a study;
  // the unscoped mock hid it. These tests pin the documented
  // contract: explicit token wins, else the launch token from
  // sessionStorage, else the settings token. (Vitest runs these in
  // node, where sessionStorage does not exist — stub the global.)
  function stubSessionStorage() {
    const store = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
    });
  }

  it('sends the launch token from sessionStorage when no token is passed', async () => {
    stubSessionStorage();
    sessionStorage.setItem('viara.launch.token', 'launch-token-1');
    sessionStorage.setItem('viara.dicomweb.token', 'settings-token-1');
    const seen: (string | undefined)[] = [];
    const { fn } = stubFetchImpl();
    const recording = vi.fn(async (input: string, init?: { headers?: Record<string, string> }) => {
      seen.push(init?.headers?.Authorization);
      return fn(input);
    }) as unknown as typeof fetch;
    try {
      const files = await fetchStudyFiles({
        baseUrl: 'http://127.0.0.1:8043',
        studyInstanceUID: STUDY,
        options: { fetchImpl: recording },
      });
      expect(files).toHaveLength(2);
      expect(seen).toHaveLength(4);
      expect(seen.every((h) => h === 'Bearer launch-token-1')).toBe(true);
    } finally {
      sessionStorage.removeItem('viara.launch.token');
      sessionStorage.removeItem('viara.dicomweb.token');
    }
  });

  it('an explicit token beats both stored tokens', async () => {
    stubSessionStorage();
    sessionStorage.setItem('viara.launch.token', 'launch-token-1');
    sessionStorage.setItem('viara.dicomweb.token', 'settings-token-1');
    const seen: (string | undefined)[] = [];
    const { fn } = stubFetchImpl();
    const recording = vi.fn(async (input: string, init?: { headers?: Record<string, string> }) => {
      seen.push(init?.headers?.Authorization);
      return fn(input);
    }) as unknown as typeof fetch;
    try {
      await fetchStudyFiles({
        baseUrl: 'http://127.0.0.1:8043',
        token: 'explicit-token-1',
        studyInstanceUID: STUDY,
        options: { fetchImpl: recording },
      });
      expect(seen.every((h) => h === 'Bearer explicit-token-1')).toBe(true);
    } finally {
      sessionStorage.removeItem('viara.launch.token');
      sessionStorage.removeItem('viara.dicomweb.token');
    }
  });

  it('falls back to the settings token when no launch is active', async () => {
    stubSessionStorage();
    sessionStorage.setItem('viara.dicomweb.token', 'settings-token-1');
    const seen: (string | undefined)[] = [];
    const { fn } = stubFetchImpl();
    const recording = vi.fn(async (input: string, init?: { headers?: Record<string, string> }) => {
      seen.push(init?.headers?.Authorization);
      return fn(input);
    }) as unknown as typeof fetch;
    try {
      await fetchStudyFiles({
        baseUrl: 'http://127.0.0.1:8043',
        studyInstanceUID: STUDY,
        options: { fetchImpl: recording },
      });
      expect(seen.every((h) => h === 'Bearer settings-token-1')).toBe(true);
    } finally {
      sessionStorage.removeItem('viara.dicomweb.token');
    }
  });
});
