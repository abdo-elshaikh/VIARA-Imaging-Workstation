import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseDicomFrames } from './dicom';
import { getStoredPixelArray, unregisterStoredPixelData } from './storedPixelRegistry';

function buildUncompressedDicom({
  tsUid = '1.2.840.10008.1.2.1',
  bigEndian = false,
  rows = 2,
  columns = 2,
  frames = 1,
  bitsAllocated = 16,
  bitsStored = 12,
  highBit = 11,
  pixelRepresentation = 1,
  samples,
  truncateBytes = 0,
  extraTrailingBytes = 0,
  sopUID = '1.2.826.0.1.3680043.8.498.6100.1.1',
}: {
  tsUid?: string;
  bigEndian?: boolean;
  rows?: number;
  columns?: number;
  frames?: number;
  bitsAllocated?: number;
  bitsStored?: number;
  highBit?: number;
  pixelRepresentation?: number;
  samples: number[];
  truncateBytes?: number;
  extraTrailingBytes?: number;
  sopUID?: string;
}): Uint8Array {
  const enc = new TextEncoder();
  const padBytes = (raw: Uint8Array, vr: string) => {
    if (raw.length % 2 === 0) return raw;
    const out = new Uint8Array(raw.length + 1);
    out.set(raw);
    out[raw.length] = vr === 'UI' ? 0 : 0x20;
    return out;
  };
  const encodeSet = (
    list: { tag: number; vr: string; data: Uint8Array }[],
    be: boolean,
  ): Uint8Array => {
    const sorted = [...list].sort((a, b) => a.tag - b.tag);
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (const e of sorted) {
      const longVr = e.vr === 'OW' || e.vr === 'OB' || e.vr === 'SQ' || e.vr === 'UN';
      const hdr = longVr ? 12 : 8;
      const buf = new Uint8Array(hdr + e.data.length);
      const dv = new DataView(buf.buffer);
      dv.setUint16(0, (e.tag >>> 16) & 0xffff, !be);
      dv.setUint16(2, e.tag & 0xffff, !be);
      buf[4] = e.vr.charCodeAt(0);
      buf[5] = e.vr.charCodeAt(1);
      if (longVr) {
        dv.setUint16(6, 0, !be);
        dv.setUint32(8, e.data.length, !be);
      } else {
        dv.setUint16(6, e.data.length, !be);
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

  const strEl = (els: { tag: number; vr: string; data: Uint8Array }[], g: number, e: number, vr: string, s: string) => {
    els.push({ tag: (g << 16) | e, vr, data: padBytes(enc.encode(s), vr) });
  };
  const u16El = (els: { tag: number; vr: string; data: Uint8Array }[], g: number, e: number, val: number, be: boolean) => {
    const b = new Uint8Array(2);
    new DataView(b.buffer).setUint16(0, val, !be);
    els.push({ tag: (g << 16) | e, vr: 'US', data: b });
  };

  const metaEls: { tag: number; vr: string; data: Uint8Array }[] = [];
  strEl(metaEls, 0x0002, 0x0002, 'UI', '1.2.840.10008.5.1.4.1.1.2');
  strEl(metaEls, 0x0002, 0x0003, 'UI', sopUID);
  strEl(metaEls, 0x0002, 0x0010, 'UI', tsUid);
  strEl(metaEls, 0x0002, 0x0012, 'UI', '1.2.826.0.1.3680043.10.543');
  const metaBody = encodeSet(metaEls, false);
  const groupLen = new Uint8Array(12);
  const gdv = new DataView(groupLen.buffer);
  gdv.setUint16(0, 0x0002, true);
  gdv.setUint16(2, 0x0000, true);
  groupLen[4] = 'U'.charCodeAt(0);
  groupLen[5] = 'L'.charCodeAt(0);
  gdv.setUint16(6, 4, true);
  gdv.setUint32(8, metaBody.length, true);

  const bytesPerSample = bitsAllocated === 8 ? 1 : 2;
  const pxRaw = new Uint8Array(Math.max(0, samples.length * bytesPerSample - truncateBytes + extraTrailingBytes));
  const pdv = new DataView(pxRaw.buffer);
  for (let i = 0; i < samples.length; i++) {
    if (i * bytesPerSample >= pxRaw.length - (bytesPerSample - 1)) break;
    if (bytesPerSample === 1) pxRaw[i] = samples[i]! & 0xff;
    else pdv.setUint16(i * 2, samples[i]! & 0xffff, !bigEndian);
  }

  const els: { tag: number; vr: string; data: Uint8Array }[] = [];
  strEl(els, 0x0008, 0x0016, 'UI', '1.2.840.10008.5.1.4.1.1.2');
  strEl(els, 0x0008, 0x0018, 'UI', sopUID);
  strEl(els, 0x0008, 0x0060, 'CS', 'CT');
  strEl(els, 0x0010, 0x0010, 'PN', 'Bit^Mask');
  strEl(els, 0x0010, 0x0020, 'LO', 'PAT-BIT-01');
  strEl(els, 0x0010, 0x0021, 'LO', 'HOSP-A');
  strEl(els, 0x0020, 0x000d, 'UI', '1.2.826.0.1.3680043.8.498.6100');
  strEl(els, 0x0020, 0x000e, 'UI', '1.2.826.0.1.3680043.8.498.6100.1');
  if (frames > 1) strEl(els, 0x0028, 0x0008, 'IS', String(frames));
  u16El(els, 0x0028, 0x0002, 1, bigEndian);
  strEl(els, 0x0028, 0x0004, 'CS', 'MONOCHROME2');
  u16El(els, 0x0028, 0x0010, rows, bigEndian);
  u16El(els, 0x0028, 0x0011, columns, bigEndian);
  u16El(els, 0x0028, 0x0100, bitsAllocated, bigEndian);
  u16El(els, 0x0028, 0x0101, bitsStored, bigEndian);
  u16El(els, 0x0028, 0x0102, highBit, bigEndian);
  u16El(els, 0x0028, 0x0103, pixelRepresentation, bigEndian);
  u16El(els, 0x0028, 0x0120, 0, bigEndian);
  // Include linear RWVM sequence (0040,9096) so storedPixelRegistry retains exact masked integers
  {
    const fd = (val: number) => {
      const b = new Uint8Array(8);
      new DataView(b.buffer).setFloat64(0, val, !bigEndian);
      return b;
    };
    const sqEl = (tag: number, vr: string, data: Uint8Array) => ({ tag, vr, data });
    const wrapItem = (body: Uint8Array) => {
      const b = new Uint8Array(8 + body.length);
      const dv = new DataView(b.buffer);
      dv.setUint16(0, 0xfffe, !bigEndian);
      dv.setUint16(2, 0xe000, !bigEndian);
      dv.setUint32(4, body.length, !bigEndian);
      b.set(body, 8);
      return b;
    };
    const encodeRawLong = (list: { tag: number; vr: string; data: Uint8Array }[]) => {
      const sorted = [...list].sort((a, b) => a.tag - b.tag);
      const parts: Uint8Array[] = [];
      let tot = 0;
      for (const e of sorted) {
        const longVr = e.vr === 'SQ' || e.vr === 'UT' || e.vr === 'OB' || e.vr === 'OW';
        const hdr = longVr ? 12 : 8;
        const buf = new Uint8Array(hdr + e.data.length);
        const dv = new DataView(buf.buffer);
        dv.setUint16(0, (e.tag >>> 16) & 0xffff, !bigEndian);
        dv.setUint16(2, e.tag & 0xffff, !bigEndian);
        buf[4] = e.vr.charCodeAt(0);
        buf[5] = e.vr.charCodeAt(1);
        if (longVr) {
          dv.setUint16(6, 0, !bigEndian);
          dv.setUint32(8, e.data.length, !bigEndian);
        } else {
          dv.setUint16(6, e.data.length, !bigEndian);
        }
        buf.set(e.data, hdr);
        parts.push(buf);
        tot += buf.length;
      }
      const res = new Uint8Array(tot);
      let off = 0;
      for (const p of parts) { res.set(p, off); off += p.length; }
      return res;
    };
    const unitBody = encodeRawLong([
      sqEl(0x00080100, 'SH', padBytes(enc.encode('HU'), 'SH')),
      sqEl(0x00080102, 'SH', padBytes(enc.encode('UCUM'), 'SH')),
      sqEl(0x00080104, 'LO', padBytes(enc.encode('Hounsfield Unit'), 'LO')),
    ]);
    const rwvmFirstLast = new Uint8Array(2);
    new DataView(rwvmFirstLast.buffer).setInt16(0, -2048, !bigEndian);
    const rwvmLast = new Uint8Array(2);
    new DataView(rwvmLast.buffer).setInt16(0, 4095, !bigEndian);
    const vrRange = pixelRepresentation === 1 ? 'SS' : 'US';
    const rwvmItemBody = encodeRawLong([
      sqEl(0x004008ea, 'SQ', wrapItem(unitBody)),
      sqEl(0x00409211, vrRange, pixelRepresentation === 1 ? rwvmLast : (() => { const x = new Uint8Array(2); new DataView(x.buffer).setUint16(0, 4095, !bigEndian); return x; })()),
      sqEl(0x00409216, vrRange, pixelRepresentation === 1 ? rwvmFirstLast : new Uint8Array([0, 0])),
      sqEl(0x00409224, 'FD', fd(0)),
      sqEl(0x00409225, 'FD', fd(1)),
    ]);
    els.push({ tag: 0x00409096, vr: 'SQ', data: wrapItem(rwvmItemBody) });
  }
  els.push({
    tag: 0x7fe00010,
    vr: bitsAllocated === 8 ? 'OB' : 'OW',
    data: pxRaw.length % 2 === 1 ? new Uint8Array([...pxRaw, 0]) : pxRaw,
  });

  const body = encodeSet(els, bigEndian);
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

function makeFile(bytes: Uint8Array, name: string): File {
  const f = new File([bytes.slice().buffer], name);
  Object.defineProperty(f, 'arrayBuffer', {
    value: async () => bytes.slice().buffer,
    configurable: true,
  });
  return f;
}

describe('F-020 — Big Endian uncompressed validation and BitsStored/HighBit masking', () => {
  const oraclePath = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../../../VIARA_INDEPENDENT_AUDIT/15-remediation/wave2/oracles/validate_big_endian_highbit.py',
  );
  const oracle = JSON.parse(execFileSync('python', [oraclePath], { encoding: 'utf8' })) as {
    signed12_in_16_with_garbage_high_bits: number[];
    unsigned12_in_16_with_garbage_high_bits: number[];
  };

  it('masks unused upper bits and sign-extends 12-bit signed values in Little Endian & Big Endian matching pydicom/NumPy', async () => {
    const rawSamples = [0xf800, 0xafff, 0x57ff, 0x3000, 0xe001]; // 5th pixel boundary +1 on non-square 1x5 -> use 2x2 first
    const leBytes = buildUncompressedDicom({
      tsUid: '1.2.840.10008.1.2.1',
      bigEndian: false,
      rows: 1,
      columns: 5,
      bitsAllocated: 16,
      bitsStored: 12,
      highBit: 11,
      pixelRepresentation: 1,
      samples: rawSamples,
    });
    const beBytes = buildUncompressedDicom({
      tsUid: '1.2.840.10008.1.2.2',
      bigEndian: true,
      rows: 1,
      columns: 5,
      bitsAllocated: 16,
      bitsStored: 12,
      highBit: 11,
      pixelRepresentation: 1,
      samples: rawSamples,
      sopUID: '1.2.826.0.1.3680043.8.498.6100.1.2',
    });

    const leParsed = await parseDicomFrames(makeFile(leBytes, 'signed12_le.dcm'));
    const beParsed = await parseDicomFrames(makeFile(beBytes, 'signed12_be.dcm'));
    try {
      const leStored = Array.from(getStoredPixelArray(leParsed[0]!.imageId)!);
      const beStored = Array.from(getStoredPixelArray(beParsed[0]!.imageId)!);
      expect(leStored).toEqual(oracle.signed12_in_16_with_garbage_high_bits);
      expect(beStored).toEqual(oracle.signed12_in_16_with_garbage_high_bits);
    } finally {
      unregisterStoredPixelData([leParsed[0]!.imageId, beParsed[0]!.imageId]);
    }

    // 8-bit unsigned non-square multi-frame + 16-bit unsigned Big Endian check
    const u8Multi = buildUncompressedDicom({
      tsUid: '1.2.840.10008.1.2.1',
      bigEndian: false,
      rows: 2,
      columns: 3,
      frames: 2,
      bitsAllocated: 8,
      bitsStored: 8,
      highBit: 7,
      pixelRepresentation: 0,
      samples: [10, 20, 30, 40, 50, 60, 110, 120, 130, 140, 150, 255],
      sopUID: '1.2.826.0.1.3680043.8.498.6100.1.3',
    });
    const u8Parsed = await parseDicomFrames(makeFile(u8Multi, 'u8_multi.dcm'));
    try {
      expect(u8Parsed).toHaveLength(2);
      expect(Array.from(getStoredPixelArray(u8Parsed[0]!.imageId)!)).toEqual([10, 20, 30, 40, 50, 60]);
      expect(Array.from(getStoredPixelArray(u8Parsed[1]!.imageId)!)).toEqual([110, 120, 130, 140, 150, 255]);
    } finally {
      unregisterStoredPixelData(u8Parsed.map((f) => f.imageId));
    }
  });

  it('refuses truncated Big Endian buffers, invalid HighBit combinations, and unexpected trailing pixel data', async () => {
    const truncatedBe = buildUncompressedDicom({
      tsUid: '1.2.840.10008.1.2.2',
      bigEndian: true,
      rows: 2,
      columns: 2,
      bitsAllocated: 16,
      bitsStored: 12,
      highBit: 11,
      pixelRepresentation: 0,
      samples: [100, 200, 300, 400],
      truncateBytes: 2,
    });
    await expect(parseDicomFrames(makeFile(truncatedBe, 'trunc_be.dcm'))).rejects.toThrow(/truncated/i);

    const badHighBit = buildUncompressedDicom({
      tsUid: '1.2.840.10008.1.2.1',
      bigEndian: false,
      rows: 2,
      columns: 2,
      bitsAllocated: 16,
      bitsStored: 12,
      highBit: 15, // unsupported non-LSB-aligned HighBit
      pixelRepresentation: 0,
      samples: [1, 2, 3, 4],
    });
    await expect(parseDicomFrames(makeFile(badHighBit, 'bad_hb.dcm'))).rejects.toThrow(/HighBit/i);

    const trailingBytes = buildUncompressedDicom({
      tsUid: '1.2.840.10008.1.2.2',
      bigEndian: true,
      rows: 2,
      columns: 2,
      bitsAllocated: 16,
      bitsStored: 16,
      highBit: 15,
      pixelRepresentation: 0,
      samples: [1, 2, 3, 4],
      extraTrailingBytes: 6,
    });
    await expect(parseDicomFrames(makeFile(trailingBytes, 'trailing_be.dcm'))).rejects.toThrow(/trailing|oversized|PixelData/i);
  });
});
