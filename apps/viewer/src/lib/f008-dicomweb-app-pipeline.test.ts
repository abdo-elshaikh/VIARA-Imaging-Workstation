// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import App from '../App';

(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function installBlobArrayBufferPolyfill(): () => void {
  const blobProto = Blob.prototype as unknown as Record<string, unknown>;
  const orig = blobProto.arrayBuffer;
  blobProto.arrayBuffer = function (this: Blob) {
    return new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(this);
    });
  };
  return () => {
    if (orig === undefined) delete blobProto.arrayBuffer;
    else blobProto.arrayBuffer = orig;
  };
}

function buildDicomBytes({
  studyUID,
  seriesUID,
  sopUID,
  patientID,
  issuer,
  universalID,
  universalIDType,
}: {
  studyUID: string;
  seriesUID: string;
  sopUID: string;
  patientID: string;
  issuer: string;
  universalID?: string;
  universalIDType?: string;
}): Uint8Array {
  const enc = new TextEncoder();
  const els: { tag: number; vr: string; data: Uint8Array }[] = [];
  const padBytes = (raw: Uint8Array, vr: string): Uint8Array => {
    if (raw.length % 2 === 0) return raw;
    const out = new Uint8Array(raw.length + 1);
    out.set(raw);
    out[raw.length] = vr === 'UI' ? 0 : 0x20;
    return out;
  };
  const strEl = (group: number, elem: number, vr: string, val: string) => {
    els.push({ tag: (group << 16) | elem, vr, data: padBytes(enc.encode(val), vr) });
  };
  const u16El = (group: number, elem: number, val: number) => {
    const b = new Uint8Array(2);
    new DataView(b.buffer).setUint16(0, val, true);
    els.push({ tag: (group << 16) | elem, vr: 'US', data: b });
  };
  const encodeExplicit = (list: { tag: number; vr: string; data: Uint8Array }[]): Uint8Array => {
    const sorted = [...list].sort((a, b) => a.tag - b.tag);
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (const e of sorted) {
      const longVr = e.vr === 'OW' || e.vr === 'OB' || e.vr === 'SQ' || e.vr === 'UN' || e.vr === 'UT';
      const hdr = longVr ? 12 : 8;
      const buf = new Uint8Array(hdr + e.data.length);
      const dv = new DataView(buf.buffer);
      dv.setUint16(0, (e.tag >>> 16) & 0xffff, true);
      dv.setUint16(2, e.tag & 0xffff, true);
      buf[4] = e.vr.charCodeAt(0);
      buf[5] = e.vr.charCodeAt(1);
      if (longVr) {
        dv.setUint16(6, 0, true);
        dv.setUint32(8, e.data.length, true);
      } else {
        dv.setUint16(6, e.data.length, true);
      }
      buf.set(e.data, hdr);
      chunks.push(buf);
      total += buf.length;
    }
    const out = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) {
      out.set(c, off);
      off += c.length;
    }
    return out;
  };

  strEl(0x0008, 0x0016, 'UI', '1.2.840.10008.5.1.4.1.1.2');
  strEl(0x0008, 0x0018, 'UI', sopUID);
  strEl(0x0008, 0x0060, 'CS', 'CT');
  strEl(0x0010, 0x0010, 'PN', 'Qido^Wado');
  strEl(0x0010, 0x0020, 'LO', patientID);
  strEl(0x0010, 0x0021, 'LO', issuer);
  if (universalID || universalIDType) {
    const qEls: { tag: number; vr: string; data: Uint8Array }[] = [];
    if (universalID) qEls.push({ tag: 0x00400032, vr: 'UT', data: padBytes(enc.encode(universalID), 'UT') });
    if (universalIDType) qEls.push({ tag: 0x00400033, vr: 'CS', data: padBytes(enc.encode(universalIDType), 'CS') });
    const itemBody = encodeExplicit(qEls);
    const item = new Uint8Array(8 + itemBody.length);
    const idv = new DataView(item.buffer);
    idv.setUint16(0, 0xfffe, true);
    idv.setUint16(2, 0xe000, true);
    idv.setUint32(4, itemBody.length, true);
    item.set(itemBody, 8);
    els.push({ tag: 0x00100024, vr: 'SQ', data: item });
  }
  strEl(0x0020, 0x000d, 'UI', studyUID);
  strEl(0x0020, 0x000e, 'UI', seriesUID);
  strEl(0x0020, 0x0032, 'DS', '0\\0\\0');
  strEl(0x0020, 0x0037, 'DS', '1\\0\\0\\0\\1\\0');
  u16El(0x0028, 0x0002, 1);
  strEl(0x0028, 0x0004, 'CS', 'MONOCHROME2');
  u16El(0x0028, 0x0010, 4);
  u16El(0x0028, 0x0011, 4);
  strEl(0x0028, 0x0030, 'DS', '1\\1');
  u16El(0x0028, 0x0100, 16);
  u16El(0x0028, 0x0101, 16);
  u16El(0x0028, 0x0102, 15);
  u16El(0x0028, 0x0103, 0);
  els.push({ tag: 0x7fe00010, vr: 'OW', data: new Uint8Array(4 * 4 * 2) });

  const body = encodeExplicit(els);
  const metaEls: { tag: number; vr: string; data: Uint8Array }[] = [];
  const pushMeta = (elem: number, vr: string, s: string) => {
    metaEls.push({ tag: (0x0002 << 16) | elem, vr, data: padBytes(enc.encode(s), vr) });
  };
  pushMeta(0x0002, 'UI', '1.2.840.10008.5.1.4.1.1.2');
  pushMeta(0x0003, 'UI', sopUID);
  pushMeta(0x0010, 'UI', '1.2.840.10008.1.2.1');
  pushMeta(0x0012, 'UI', '1.2.826.0.1.3680043.8.498.1');
  const metaBody = encodeExplicit(metaEls);
  const groupLen = new Uint8Array(12);
  const gdv = new DataView(groupLen.buffer);
  gdv.setUint16(0, 0x0002, true);
  gdv.setUint16(2, 0x0000, true);
  groupLen[4] = 'U'.charCodeAt(0);
  groupLen[5] = 'L'.charCodeAt(0);
  gdv.setUint16(6, 4, true);
  gdv.setUint32(8, metaBody.length, true);

  const out = new Uint8Array(132 + groupLen.length + metaBody.length + body.length);
  out.set(enc.encode('DICM'), 128);
  let pos = 132;
  out.set(groupLen, pos);
  pos += groupLen.length;
  out.set(metaBody, pos);
  pos += metaBody.length;
  out.set(body, pos);
  return out;
}

describe('F-008 — App + DicomWebSettings QIDO/WADO identity pipeline', () => {
  const origFetch = globalThis.fetch;
  let restorePolyfill: (() => void) | null = null;
  let container: HTMLElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    restorePolyfill = installBlobArrayBufferPolyfill();
  });

  afterEach(async () => {
    globalThis.fetch = origFetch;
    if (root) {
      await act(async () => {
        root!.unmount();
      });
      root = null;
    }
    container?.remove();
    container = null;
    restorePolyfill?.();
    restorePolyfill = null;
    localStorage.clear();
    sessionStorage.clear();
  });

  it('refuses WADO-RS patient/issuer mismatch through DicomWebSettings UI without loading/persisting, then loads valid recovery', async () => {
    const studyUID = '1.2.826.0.1.3680043.8.498.5100';
    const seriesUID = `${studyUID}.1`;
    const sopUID = `${studyUID}.1.1`;
    const base = 'http://pacs.local/dicom-web';
    sessionStorage.setItem('viara.dicomweb.baseUrl', base);

    let currentWadoBytes = buildDicomBytes({
      studyUID,
      seriesUID,
      sopUID,
      patientID: 'PAT-IMPERSONATOR',
      issuer: 'HOSP-B',
      universalID: '1.2.840.999',
      universalIDType: 'ISO',
    });

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.startsWith(`${base}/studies`) && !url.includes('/series')) {
        return new Response(
          JSON.stringify([
            {
              '0020000D': { vr: 'UI', Value: [studyUID] },
              '00100010': { vr: 'PN', Value: [{ Alphabetic: 'Qido^Authorized' }] },
              '00100020': { vr: 'LO', Value: ['PAT-QIDO-A'] },
              '00100021': { vr: 'LO', Value: ['HOSP-A'] },
              '00100024': {
                vr: 'SQ',
                Value: [
                  {
                    '00400032': { vr: 'UT', Value: ['1.2.840.10'] },
                    '00400033': { vr: 'CS', Value: ['ISO'] },
                  },
                ],
              },
              '00080061': { vr: 'CS', Value: ['CT'] },
              '00201208': { vr: 'IS', Value: ['1'] },
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/dicom+json' } },
        );
      }
      if (url.endsWith('/series')) {
        return new Response(
          JSON.stringify([
            {
              '0020000D': { vr: 'UI', Value: [studyUID] },
              '0020000E': { vr: 'UI', Value: [seriesUID] },
              '00080060': { vr: 'CS', Value: ['CT'] },
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/dicom+json' } },
        );
      }
      if (url.endsWith('/instances')) {
        return new Response(
          JSON.stringify([
            {
              '0020000D': { vr: 'UI', Value: [studyUID] },
              '0020000E': { vr: 'UI', Value: [seriesUID] },
              '00080018': { vr: 'UI', Value: [sopUID] },
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/dicom+json' } },
        );
      }
      if (url.includes(`/instances/${encodeURIComponent(sopUID)}`)) {
        return new Response(currentWadoBytes.slice().buffer, {
          status: 200,
          headers: { 'content-type': 'application/dicom' },
        });
      }
      return new Response('Not Found', { status: 404 });
    }) as typeof fetch;

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(createElement(App));
      await new Promise((r) => setTimeout(r, 800));
    });

    const settingsDiv = container.querySelector('#dicomweb-base')?.closest('.settings');
    expect(settingsDiv).toBeTruthy();
    const testBtn = Array.from(settingsDiv!.querySelectorAll('button')).find((b) =>
      /Test connection/i.test(b.textContent ?? ''),
    );
    expect(testBtn).toBeDefined();

    await act(async () => {
      testBtn!.click();
      for (let i = 0; i < 20; i++) {
        await new Promise((r) => setTimeout(r, 100));
        if (settingsDiv!.querySelector('ul li button')) break;
      }
    });

    const openBtn = settingsDiv!.querySelector('ul li button') as HTMLButtonElement | null;
    expect(openBtn).not.toBeNull();

    // 1) Open study whose WADO-RS DICOM has wrong PatientID & Issuer -> must refuse
    await act(async () => {
      openBtn!.click();
      for (let i = 0; i < 30; i++) {
        await new Promise((r) => setTimeout(r, 150));
        if ((settingsDiv!.textContent ?? '').includes('QIDO/WADO identity verification failed')) break;
      }
    });

    expect(settingsDiv!.textContent ?? '').toContain('QIDO/WADO identity verification failed');
    expect(container.textContent ?? '').not.toContain('Slice 1 /');
    expect(localStorage.getItem(`viara.viewer.persistence.v1:${studyUID}`)).toBeNull();

    // 2) Replace server WADO-RS response with matching PatientID + Issuer + Qualifiers -> recovers cleanly
    currentWadoBytes = buildDicomBytes({
      studyUID,
      seriesUID,
      sopUID,
      patientID: 'PAT-QIDO-A',
      issuer: 'HOSP-A',
      universalID: '1.2.840.10',
      universalIDType: 'ISO',
    });

    const openBtnRetry = settingsDiv!.querySelector('ul li button') as HTMLButtonElement | null;
    expect(openBtnRetry).not.toBeNull();
    await act(async () => {
      openBtnRetry!.click();
      for (let i = 0; i < 40; i++) {
        await new Promise((r) => setTimeout(r, 150));
        if ((container!.textContent ?? '').includes('Slice 1 /')) break;
      }
    });

    expect(container.textContent ?? '').toContain('Slice 1 /');
  }, 60000);
});
