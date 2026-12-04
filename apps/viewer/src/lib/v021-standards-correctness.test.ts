import { describe, expect, it } from 'vitest';
import * as dicomParser from 'dicom-parser';
import * as pako from 'pako';
import {
  computePixelRepresentations,
  evaluateRwvmFromStored,
  parseRwvmSequence,
  transformMeasuredValue,
  type ParsedLut,
} from './lut';
import {
  applyModalityLutToLoadedImage,
  unregisterModalityLutImages,
  type LoadedImageLike,
} from './modalityLutDisplay';
import {
  buildPaddingMask,
  captureStoredPixelData,
  getPaddingMask,
  getStoredPixelArray,
  getStoredPixelMemoryStats,
  isPaddingBitSet,
  registerStoredPixelConfig,
  releaseEvictedImageBuffers,
} from './storedPixelRegistry';
import {
  inflateDeflatedDicom,
  inflateDeflatedDicomAsync,
  parseDicomFile,
  parseDicomFrames,
} from './dicom';
import { storeInstances, DicomWebError } from './dicomweb';
import { mapPixelForExport } from './exportDisplay';
import { computeRoiStats } from './measurements';
import { buildVolume } from './volume';
import { regionGrow, segmentStats, thresholdSegment } from './segmentation';

// ---- Minimal real Part-10 Explicit VR LE DICOM binary builder ----

function tagBytes(group: number, element: number): Uint8Array {
  const b = new Uint8Array(4);
  const v = new DataView(b.buffer);
  v.setUint16(0, group, true);
  v.setUint16(2, element, true);
  return b;
}

function elShortStr(group: number, element: number, vr: string, val: string): Uint8Array {
  const raw = new TextEncoder().encode(val);
  const evenLen = raw.length % 2 === 1 ? raw.length + 1 : raw.length;
  const out = new Uint8Array(8 + evenLen);
  out.set(tagBytes(group, element), 0);
  out[4] = vr.charCodeAt(0);
  out[5] = vr.charCodeAt(1);
  new DataView(out.buffer).setUint16(6, evenLen, true);
  out.set(raw, 8);
  if (evenLen > raw.length) out[8 + raw.length] = vr === 'UI' ? 0 : 0x20;
  return out;
}

function elUint16(group: number, element: number, vr: 'US' | 'SS', vals: number[]): Uint8Array {
  const out = new Uint8Array(8 + vals.length * 2);
  out.set(tagBytes(group, element), 0);
  out[4] = vr.charCodeAt(0);
  out[5] = vr.charCodeAt(1);
  const view = new DataView(out.buffer);
  view.setUint16(6, vals.length * 2, true);
  vals.forEach((n, idx) => {
    if (vr === 'SS') view.setInt16(8 + idx * 2, n, true);
    else view.setUint16(8 + idx * 2, n, true);
  });
  return out;
}

function elFloat64(group: number, element: number, val: number): Uint8Array {
  const out = new Uint8Array(16);
  out.set(tagBytes(group, element), 0);
  out[4] = 'F'.charCodeAt(0);
  out[5] = 'D'.charCodeAt(0);
  const view = new DataView(out.buffer);
  view.setUint16(6, 8, true);
  view.setFloat64(8, val, true);
  return out;
}

function elLongBytes(group: number, element: number, vr: 'OW' | 'OB', payload: Uint8Array): Uint8Array {
  const evenLen = payload.length % 2 === 1 ? payload.length + 1 : payload.length;
  const out = new Uint8Array(12 + evenLen);
  out.set(tagBytes(group, element), 0);
  out[4] = vr.charCodeAt(0);
  out[5] = vr.charCodeAt(1);
  new DataView(out.buffer).setUint32(8, evenLen, true);
  out.set(payload, 12);
  return out;
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const len = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(len);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function sqItem(parts: readonly Uint8Array[]): Uint8Array {
  const body = concatBytes(parts);
  const hdr = new Uint8Array(8);
  const view = new DataView(hdr.buffer);
  view.setUint16(0, 0xfffe, true);
  view.setUint16(2, 0xe000, true);
  view.setUint32(4, body.length, true);
  return concatBytes([hdr, body]);
}

function sqElement(group: number, element: number, items: readonly Uint8Array[]): Uint8Array {
  const body = concatBytes(items);
  const hdr = new Uint8Array(12);
  hdr.set(tagBytes(group, element), 0);
  hdr[4] = 'S'.charCodeAt(0);
  hdr[5] = 'Q'.charCodeAt(0);
  new DataView(hdr.buffer).setUint32(8, body.length, true);
  return concatBytes([hdr, body]);
}

function buildPart10(
  datasetParts: readonly Uint8Array[],
  opts: { tsUid?: string; sopUid?: string } = {},
): Uint8Array<ArrayBuffer> {
  const tsUid = opts.tsUid ?? '1.2.840.10008.1.2.1';
  const sopUid = opts.sopUid ?? '1.2.826.0.1.3680043.8.498.99990001.1';
  const preamble = new Uint8Array(132);
  preamble.set(new TextEncoder().encode('DICM'), 128);
  const metaBody = concatBytes([
    elShortStr(0x0002, 0x0002, 'UI', '1.2.840.10008.5.1.4.1.1.2'),
    elShortStr(0x0002, 0x0003, 'UI', sopUid),
    elShortStr(0x0002, 0x0010, 'UI', tsUid),
  ]);
  const groupLen = new Uint8Array(12);
  const gv = new DataView(groupLen.buffer);
  gv.setUint16(0, 0x0002, true);
  gv.setUint16(2, 0x0000, true);
  groupLen[4] = 'U'.charCodeAt(0);
  groupLen[5] = 'L'.charCodeAt(0);
  gv.setUint16(6, 4, true);
  gv.setUint32(8, metaBody.length, true);
  return concatBytes([preamble, groupLen, metaBody, ...datasetParts]);
}

function makeBaseCtDataset(opts: {
  sopUid: string;
  studyUid?: string;
  seriesUid?: string;
  rows?: number;
  cols?: number;
  bitsAllocated?: number;
  pixelRep?: number;
  slope?: string;
  intercept?: string;
  pixelBytes: Uint8Array;
  extra?: Uint8Array[];
}): Uint8Array[] {
  const bits = opts.bitsAllocated ?? 16;
  const parts: Uint8Array[] = [
    elShortStr(0x0008, 0x0016, 'UI', '1.2.840.10008.5.1.4.1.1.2'),
    elShortStr(0x0008, 0x0018, 'UI', opts.sopUid),
    elShortStr(0x0008, 0x0060, 'CS', 'CT'),
    elShortStr(0x0010, 0x0010, 'PN', 'V021^Audit'),
    elShortStr(0x0010, 0x0020, 'LO', 'V021-PAT-001'),
    elShortStr(0x0020, 0x000d, 'UI', opts.studyUid ?? '1.2.826.0.1.3680043.8.498.99990001'),
    elShortStr(0x0020, 0x000e, 'UI', opts.seriesUid ?? '1.2.826.0.1.3680043.8.498.99990002'),
    elShortStr(0x0020, 0x0013, 'IS', '1'),
    elShortStr(0x0020, 0x0032, 'DS', '0\\0\\0'),
    elShortStr(0x0020, 0x0037, 'DS', '1\\0\\0\\0\\1\\0'),
    elUint16(0x0028, 0x0002, 'US', [1]),
    elShortStr(0x0028, 0x0004, 'CS', 'MONOCHROME2'),
    elUint16(0x0028, 0x0010, 'US', [opts.rows ?? 4]),
    elUint16(0x0028, 0x0011, 'US', [opts.cols ?? 4]),
    elShortStr(0x0028, 0x0030, 'DS', '1\\1'),
    elUint16(0x0028, 0x0100, 'US', [bits]),
    elUint16(0x0028, 0x0101, 'US', [bits]),
    elUint16(0x0028, 0x0102, 'US', [bits - 1]),
    elUint16(0x0028, 0x0103, 'US', [opts.pixelRep ?? 0]),
  ];
  if (opts.intercept !== undefined) parts.push(elShortStr(0x0028, 0x1052, 'DS', opts.intercept));
  if (opts.slope !== undefined) parts.push(elShortStr(0x0028, 0x1053, 'DS', opts.slope));
  if (opts.extra) parts.push(...opts.extra);
  parts.push(elLongBytes(0x7fe0, 0x0010, bits === 8 ? 'OB' : 'OW', opts.pixelBytes));
  return parts;
}

describe('IMG-01 — DICOM PS3.3 C.7.6.16.2.11.1.1 independent RWVM conformance', () => {
  it('evaluates RWVM independently on stored value (analytical control: stored=100, rescale=(2,10), rwvm=(3,5) -> 305, NOT 635)', () => {
    const rawPreScaled = 210; // stored 100 * 2 + 10
    const reps = computePixelRepresentations(rawPreScaled, {
      alreadyRescaled: true,
      rescaleSlope: 2,
      rescaleIntercept: 10,
      rwvmInfo: {
        present: true,
        valid: true,
        slope: 3,
        intercept: 5,
        firstMapped: 0,
        lastMapped: 4095,
        unitsCode: 'mg/ml',
        unitsCodingScheme: 'UCUM',
        unitCodeIdentity: JSON.stringify({
          codeType: 'code',
          code: 'mg/ml',
          codingSchemeDesignator: 'UCUM',
          codingSchemeVersion: null,
        }),
        unitCodeIdentityValid: true,
      },
    });
    expect(reps.stored).toBe(100);
    expect(reps.modality).toBe(210);
    expect(reps.realWorld).toMatchObject({
      status: 'mapped',
      value: 305,
      unit: 'mg/ml',
      mappingIndex: 0,
      unitCodeIdentityValid: true,
    });
    const measured = transformMeasuredValue(rawPreScaled, {
      alreadyRescaled: true,
      rescaleSlope: 2,
      rescaleIntercept: 10,
      rwvmInfo: {
        present: true,
        valid: true,
        slope: 3,
        intercept: 5,
        firstMapped: 0,
        lastMapped: 4095,
        unitsCode: 'mg/ml',
        unitsCodingScheme: 'UCUM',
        unitCodeIdentity: JSON.stringify({
          codeType: 'code',
          code: 'mg/ml',
          codingSchemeDesignator: 'UCUM',
          codingSchemeVersion: null,
        }),
        unitCodeIdentityValid: true,
      },
    });
    expect(measured).toMatchObject({
      value: 305,
      unit: 'mg/ml',
      transform: 'rwvm',
      unitCodeIdentityValid: true,
      rwvmMappingIndex: 0,
    });
  });

  it('captures exact stored pixels from Part-10 DICOM with non-identity Rescale AND RWVM', async () => {
    const px = new Uint8Array(32);
    const dv = new DataView(px.buffer);
    for (let i = 0; i < 16; i++) dv.setUint16(i * 2, i === 5 ? 100 : 20, true);
    const rwvmItem = sqItem([
      elFloat64(0x0040, 0x9224, 5),
      elFloat64(0x0040, 0x9225, 3),
      elShortStr(0x0040, 0x9210, 'SH', 'CONC'),
      elUint16(0x0040, 0x9211, 'US', [4095]),
      elUint16(0x0040, 0x9216, 'US', [0]),
      sqElement(0x0040, 0x08ea, [
        sqItem([
          elShortStr(0x0008, 0x0100, 'SH', 'mg/ml'),
          elShortStr(0x0008, 0x0102, 'SH', 'UCUM'),
          elShortStr(0x0008, 0x0104, 'LO', 'mg/ml'),
        ]),
      ]),
    ]);
    const bytes = buildPart10(
      makeBaseCtDataset({
        sopUid: '1.2.826.0.1.3680043.8.498.99990001.10',
        slope: '2',
        intercept: '10',
        pixelBytes: px,
        extra: [sqElement(0x0040, 0x9096, [rwvmItem])],
      }),
      { sopUid: '1.2.826.0.1.3680043.8.498.99990001.10' },
    );
    const img = await parseDicomFile(new File([bytes], 'rwvm-rescale.dcm', { type: 'application/dicom' }));
    const storedArr = getStoredPixelArray(img.imageId);
    expect(storedArr?.[5]).toBe(100);
    const measured = transformMeasuredValue(210, {
      storedValue: storedArr?.[5],
      alreadyRescaled: true,
      rescaleSlope: img.rescaleSlope,
      rescaleIntercept: img.rescaleIntercept,
      rwvmInfo: img.rwvmInfo,
    });
    expect(measured).toMatchObject({
      value: 305,
      unit: 'mg/ml',
      transform: 'rwvm',
      unitCodeIdentityValid: true,
      rwvmMappingIndex: 0,
    });
    unregisterModalityLutImages([img.imageId]);
  });

  it('supports signed stored values, negative first/last mapped bounds, and range exclusion', () => {
    const dsBytes = buildPart10(
      makeBaseCtDataset({
        sopUid: '1.2.826.0.1.3680043.8.498.99990001.11',
        pixelRep: 1,
        pixelBytes: new Uint8Array(32),
        extra: [
          sqElement(0x0040, 0x9096, [
            sqItem([
              elFloat64(0x0040, 0x9224, -10),
              elFloat64(0x0040, 0x9225, 0.5),
              elUint16(0x0040, 0x9211, 'SS', [-10]),
              elUint16(0x0040, 0x9216, 'SS', [-500]),
              sqElement(0x0040, 0x08ea, [
                sqItem([
                  elShortStr(0x0008, 0x0100, 'SH', 'Z'),
                  elShortStr(0x0008, 0x0102, 'SH', 'UCUM'),
                  elShortStr(0x0008, 0x0104, 'LO', 'Z'),
                ]),
              ]),
            ]),
          ]),
        ],
      }),
      { sopUid: '1.2.826.0.1.3680043.8.498.99990001.11' },
    );
    const ds = dicomParser.parseDicom(dsBytes);
    const rwvm = parseRwvmSequence(ds, 1);
    expect(rwvm.valid).toBe(true);
    expect(rwvm.firstMapped).toBe(-500);
    expect(rwvm.lastMapped).toBe(-10);
    expect(evaluateRwvmFromStored(-100, rwvm)).toMatchObject({
      status: 'mapped',
      value: -60,
      unit: 'Z',
      unitCodeIdentityValid: true,
      mappingIndex: 0,
    });
    expect(evaluateRwvmFromStored(50, rwvm)).toEqual({ status: 'out-of-range' });
  });

  it('does not use Code Meaning as a coded unit when Code Value and coding scheme are missing', () => {
    const bytes = buildPart10(
      makeBaseCtDataset({
        sopUid: '1.2.826.0.1.3680043.8.498.99990001.16',
        pixelBytes: new Uint8Array(32),
        extra: [
          sqElement(0x0040, 0x9096, [
            sqItem([
              elFloat64(0x0040, 0x9224, 0),
              elFloat64(0x0040, 0x9225, 1),
              elUint16(0x0040, 0x9211, 'US', [255]),
              elUint16(0x0040, 0x9216, 'US', [0]),
              sqElement(0x0040, 0x08ea, [
                sqItem([elShortStr(0x0008, 0x0104, 'LO', 'milligrams per milliliter')]),
              ]),
            ]),
          ]),
        ],
      }),
    );
    const rwvm = parseRwvmSequence(dicomParser.parseDicom(bytes));
    expect(rwvm.valid).toBe(true);
    expect(rwvm.unitsCode).toBeUndefined();
    expect(rwvm.unitCodeIdentityValid).toBe(false);

    const measured = transformMeasuredValue(0, {
      storedValue: 0,
      alreadyRescaled: false,
      modality: 'CT',
      rwvmInfo: rwvm,
    });
    expect(() =>
      computeRoiStats(
        [measured.value],
        1,
        1,
        { kind: 'rect', center: { row: 0, col: 0 }, rx: 1, ry: 1 },
        undefined,
        () => ({
          unit: measured.unit,
          source: measured.transform,
          unitIdentityValid: measured.unitCodeIdentityValid,
          mappingIndex: measured.rwvmMappingIndex,
        }),
      ),
    ).toThrow(/coded measurement unit/);
  });

  it('handles disjoint multiple RWVM items by stored range and rejects overlapping multi-item sequences', () => {
    const disjointBytes = buildPart10(
      makeBaseCtDataset({
        sopUid: '1.2.826.0.1.3680043.8.498.99990001.12',
        pixelBytes: new Uint8Array(32),
        extra: [
          sqElement(0x0040, 0x9096, [
            sqItem([
              elFloat64(0x0040, 0x9224, 0),
              elFloat64(0x0040, 0x9225, 1),
              elUint16(0x0040, 0x9211, 'US', [100]),
              elUint16(0x0040, 0x9216, 'US', [0]),
              sqElement(0x0040, 0x08ea, [sqItem([elShortStr(0x0008, 0x0100, 'SH', 'U1')])]),
            ]),
            sqItem([
              elFloat64(0x0040, 0x9224, 1000),
              elFloat64(0x0040, 0x9225, 2),
              elUint16(0x0040, 0x9211, 'US', [255]),
              elUint16(0x0040, 0x9216, 'US', [101]),
              sqElement(0x0040, 0x08ea, [sqItem([elShortStr(0x0008, 0x0100, 'SH', 'U2')])]),
            ]),
          ]),
        ],
      }),
    );
    const disjointRwvm = parseRwvmSequence(dicomParser.parseDicom(disjointBytes), 0);
    expect(disjointRwvm.valid).toBe(true);
    expect(disjointRwvm.multipleItems).toBe(true);
    expect(evaluateRwvmFromStored(50, disjointRwvm)).toMatchObject({ status: 'mapped', value: 50, unit: 'U1' });
    expect(evaluateRwvmFromStored(150, disjointRwvm)).toMatchObject({ status: 'mapped', value: 1300, unit: 'U2' });

    const overlapBytes = buildPart10(
      makeBaseCtDataset({
        sopUid: '1.2.826.0.1.3680043.8.498.99990001.13',
        pixelBytes: new Uint8Array(32),
        extra: [
          sqElement(0x0040, 0x9096, [
            sqItem([elFloat64(0x0040, 0x9224, 0), elFloat64(0x0040, 0x9225, 1), elUint16(0x0040, 0x9211, 'US', [200]), elUint16(0x0040, 0x9216, 'US', [0])]),
            sqItem([elFloat64(0x0040, 0x9224, 0), elFloat64(0x0040, 0x9225, 5), elUint16(0x0040, 0x9211, 'US', [255]), elUint16(0x0040, 0x9216, 'US', [100])]),
          ]),
        ],
      }),
    );
    const overlapRwvm = parseRwvmSequence(dicomParser.parseDicom(overlapBytes), 0);
    expect(overlapRwvm.valid).toBe(false);
    expect(overlapRwvm.ambiguous).toBe(true);
  });

  it('refuses malformed mandatory RWVM attributes instead of defaulting slope=1 / intercept=0, and reads Per-Frame Functional Groups', async () => {
    const missingSlopeBytes = buildPart10(
      makeBaseCtDataset({
        sopUid: '1.2.826.0.1.3680043.8.498.99990001.14',
        pixelBytes: new Uint8Array(32),
        extra: [
          sqElement(0x0040, 0x9096, [
            sqItem([elFloat64(0x0040, 0x9224, 10), elUint16(0x0040, 0x9211, 'US', [255]), elUint16(0x0040, 0x9216, 'US', [0])]),
          ]),
        ],
      }),
    );
    const invalidRwvm = parseRwvmSequence(dicomParser.parseDicom(missingSlopeBytes), 0);
    expect(invalidRwvm.valid).toBe(false);
    expect(invalidRwvm.error).toMatch(/mandatory linear attributes/i);

    const enhancedBytes = buildPart10([
      ...makeBaseCtDataset({
        sopUid: '1.2.826.0.1.3680043.8.498.99990001.15',
        pixelBytes: new Uint8Array(64),
        extra: [
          elShortStr(0x0028, 0x0008, 'IS', '2'),
          sqElement(0x5200, 0x9230, [
            sqItem([
              sqElement(0x0040, 0x9096, [
                sqItem([elFloat64(0x0040, 0x9224, 0), elFloat64(0x0040, 0x9225, 2), elUint16(0x0040, 0x9211, 'US', [255]), elUint16(0x0040, 0x9216, 'US', [0]), sqElement(0x0040, 0x08ea, [sqItem([elShortStr(0x0008, 0x0100, 'SH', 'F1')])])]),
              ]),
            ]),
            sqItem([
              sqElement(0x0040, 0x9096, [
                sqItem([elFloat64(0x0040, 0x9224, 100), elFloat64(0x0040, 0x9225, 4), elUint16(0x0040, 0x9211, 'US', [255]), elUint16(0x0040, 0x9216, 'US', [0]), sqElement(0x0040, 0x08ea, [sqItem([elShortStr(0x0008, 0x0100, 'SH', 'F2')])])]),
              ]),
            ]),
          ]),
        ],
      }),
    ]);
    const frames = await parseDicomFrames(new File([enhancedBytes], 'fg-rwvm.dcm', { type: 'application/dicom' }));
    expect(frames).toHaveLength(2);
    expect(frames[0]!.rwvmInfo?.unitsCode).toBe('F1');
    expect(frames[0]!.rwvmInfo?.source).toBe('per-frame-functional-group');
    expect(frames[1]!.rwvmInfo?.unitsCode).toBe('F2');
    expect(frames[1]!.rwvmInfo?.slope).toBe(4);
    unregisterModalityLutImages(frames.map((f) => f.imageId));
  });
});

describe('IMG-02 & IMG-03 — Unified Modality LUT Overflow Promotion & Exact Bitmask Padding Exclusion', () => {
  it('promotes 8-bit pixels under signed and large Modality LUTs cleanly and preserves exact 1-bit padding mask on many-to-one LUTs', () => {
    // Many-to-one Modality LUT: BOTH stored 0 (padding) and stored 10 (tissue) map to 500!
    // Max output is 1000 (>255), so Uint8Array promotes to Uint16Array.
    const data = new Int32Array(256);
    for (let i = 0; i < 256; i++) data[i] = i * 4;
    data[0] = 500; // padding stored=0 -> 500
    data[10] = 500; // non-padding tissue stored=10 -> 500!
    const manyToOneLut: ParsedLut = {
      valid: true,
      identity: false,
      entries: 256,
      firstMapped: 0,
      bitsPerEntry: 16,
      data,
    };
    const imageId = 'viara-test:many-to-one-pad';
    // Layout: [padding(0), tissue(10), padding(0), tissue(10)] so both tissue
    // voxels on col 1 are 6-connected across row and across z-slices.
    const stored = new Uint8Array([0, 10, 0, 10]);
    registerStoredPixelConfig(imageId, {
      modalityLut: manyToOneLut,
      pixelPadding: { paddingValue: 0 },
      pixelRepresentation: 0,
    });
    const fakeImg: LoadedImageLike = {
      imageId,
      color: false,
      numberOfComponents: 1,
      rows: 2,
      columns: 2,
      getPixelData: () => stored,
    };
    expect(applyModalityLutToLoadedImage(fakeImg, () => manyToOneLut)).toBe('applied-upgraded');
    const displayArr = fakeImg.getPixelData();
    expect(displayArr).toBeInstanceOf(Uint16Array);
    expect([...(displayArr as Uint16Array)]).toEqual([500, 500, 500, 500]);

    const mask = getPaddingMask(imageId)!;
    expect(mask).toBeInstanceOf(Uint8Array);
    expect(isPaddingBitSet(mask, 0)).toBe(true);  // stored 0 -> padding excluded!
    expect(isPaddingBitSet(mask, 1)).toBe(false); // stored 10 -> preserved!
    expect(isPaddingBitSet(mask, 2)).toBe(true);
    expect(isPaddingBitSet(mask, 3)).toBe(false);

    const stats = computeRoiStats(
      displayArr,
      2,
      2,
      { kind: 'rect', center: { row: 1, col: 1 }, rx: 2, ry: 2 },
      (r, c) => isPaddingBitSet(mask, r * 2 + c),
    );
    expect(stats.count).toBe(2);
    expect(stats.mean).toBe(500);

    // Export matches display/probe (never skips LUT)
    expect(mapPixelForExport(displayArr[1]!, 1000, 500, { alreadyRescaled: false, modalityLutApplied: true })).toBeCloseTo(127.5, 4);

    // Volume & Segmentation exclude padding voxels via the same 1-bit mask
    const vol = buildVolume([
      {
        geometry: {
          imagePositionPatient: [0, 0, 0],
          imageOrientationPatient: [[1, 0, 0], [0, 1, 0]],
          pixelSpacing: [1, 1],
          rows: 2,
          columns: 2,
        },
        rows: 2,
        columns: 2,
        pixelData: displayArr,
        paddingMask: mask,
      },
      {
        geometry: {
          imagePositionPatient: [0, 0, 1],
          imageOrientationPatient: [[1, 0, 0], [0, 1, 0]],
          pixelSpacing: [1, 1],
          rows: 2,
          columns: 2,
        },
        rows: 2,
        columns: 2,
        pixelData: displayArr,
        paddingMask: mask,
      },
    ]);
    const segMask = thresholdSegment(vol, 400, 600);
    expect(segmentStats(segMask, vol).voxelCount).toBe(4);
    const grown = regionGrow(vol, { slice: 0, row: 0, col: 1 }, 400, 600);
    expect(segmentStats(grown, vol).voxelCount).toBe(4);

    // Cache eviction & close cleanup free buffers cleanly
    const before = getStoredPixelMemoryStats();
    expect(before.paddingMaskCount).toBeGreaterThanOrEqual(1);
    releaseEvictedImageBuffers(imageId);
    expect(getPaddingMask(imageId)).toBeUndefined();
    unregisterModalityLutImages([imageId]);
  });

  it('supports Pixel Padding Range Limit with signed pixels directly via buildPaddingMask', () => {
    const mask = buildPaddingMask(new Int16Array([-2000, -1950, -100, 50]), {
      paddingValue: -2000,
      rangeLimit: -1900,
    });
    expect(isPaddingBitSet(mask, 0)).toBe(true);
    expect(isPaddingBitSet(mask, 1)).toBe(true);
    expect(isPaddingBitSet(mask, 2)).toBe(false);
    expect(isPaddingBitSet(mask, 3)).toBe(false);
    captureStoredPixelData('nonexistent-id', new Uint8Array([0]), 1); // safe no-op
  });
});

describe('IMG-04 — DICOM PS3.5 Annex A.5 Deflated conformance and active cancellation', () => {
  it('accepts odd-length deflate bitstream with single trailing 0x00 padding byte (PS3.5 Annex A.5) and rejects nonzero/excess trailing bytes', async () => {
    const px = new Uint8Array(64 * 64 * 2);
    for (let i = 0; i < 64 * 64; i++) new DataView(px.buffer).setUint16(i * 2, (i * 7) % 4096, true);
    const datasetBytes = concatBytes(
      makeBaseCtDataset({
        sopUid: '1.2.826.0.1.3680043.8.498.99990001.20',
        rows: 64,
        cols: 64,
        pixelBytes: px,
      }),
    );
    const def = new pako.Deflate({ raw: true });
    def.push(datasetBytes, true);
    let rawCompressed = def.result as Uint8Array;
    if (rawCompressed.length % 2 === 0) {
      // Slightly vary one tag so compressed length is guaranteed odd.
      const altDataset = concatBytes(
        makeBaseCtDataset({
          sopUid: '1.2.826.0.1.3680043.8.498.99990001.201',
          rows: 64,
          cols: 64,
          pixelBytes: px,
        }),
      );
      const d2 = new pako.Deflate({ raw: true });
      d2.push(altDataset, true);
      rawCompressed = d2.result as Uint8Array;
    }
    if (rawCompressed.length % 2 === 1) {
      const paddedBody = concatBytes([rawCompressed, new Uint8Array([0x00])]);
      const dcmWithPad = buildPart10([paddedBody], {
        tsUid: '1.2.840.10008.1.2.1.99',
        sopUid: '1.2.826.0.1.3680043.8.498.99990001.20',
      });
      const rebuilt = inflateDeflatedDicom(dcmWithPad);
      expect(dicomParser.parseDicom(rebuilt).string('x00020010')).toBe('1.2.840.10008.1.2.1');
      const parsed = await parseDicomFile(new File([dcmWithPad], 'odd-ps35.dcm', { type: 'application/dicom' }));
      expect(parsed.rows).toBe(64);

      const nonZeroTrail = buildPart10([concatBytes([rawCompressed, new Uint8Array([0x42])])], {
        tsUid: '1.2.840.10008.1.2.1.99',
      });
      expect(() => inflateDeflatedDicom(nonZeroTrail)).toThrow(/trailing nonzero byte/i);

      const doublePad = buildPart10([concatBytes([rawCompressed, new Uint8Array([0x00, 0x00])])], {
        tsUid: '1.2.840.10008.1.2.1.99',
      });
      expect(() => inflateDeflatedDicom(doublePad)).toThrow(/2 trailing byte\(s\)/i);
    }
  });

  it('aborts DURING cooperative async decompression (not only pre-aborted)', async () => {
    // Build a >256 KiB truly incompressible payload (xorshift32 upper bits) so
    // the compressed bitstream spans >16 slices of 16 KiB and definitely hits
    // the cooperative event-loop yield boundary (`DEFLATED_YIELD_EVERY_SLICES`).
    const pseudoRandom = new Uint8Array(256 * 1024);
    let seed = 0x12345678;
    for (let i = 0; i < pseudoRandom.length; i++) {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      pseudoRandom[i] = (seed >>> 24) & 0xff;
    }
    const dsBytes = concatBytes(
      makeBaseCtDataset({
        sopUid: '1.2.826.0.1.3680043.8.498.99990001.21',
        rows: 256,
        cols: 512,
        pixelBytes: pseudoRandom,
      }),
    );
    const def = new pako.Deflate({ raw: true });
    def.push(dsBytes, true);
    const comp = def.result as Uint8Array;
    const padded = comp.length % 2 === 1 ? concatBytes([comp, new Uint8Array([0])]) : comp;
    const dcm = buildPart10([padded], { tsUid: '1.2.840.10008.1.2.1.99' });

    const controller = new AbortController();
    // Schedule abort BEFORE starting inflateDeflatedDicomAsync so the first
    // cooperative yield runs this timer right before checking the signal.
    setTimeout(() => controller.abort(), 0);
    await expect(inflateDeflatedDicomAsync(dcm, { signal: controller.signal })).rejects.toThrow(/abort|cancel/i);
  });
});

describe('IMG-05 — STOW-RS acceptance semantics, timeouts, limits, and cancellation', () => {
  it('never fabricates stored success when HTTP 200/202 omits Referenced/Failed SOP Sequence', async () => {
    const fetchEmpty = async () => ({
      ok: true,
      status: 200,
      statusText: 'OK',
      text: async () => '',
    });
    const resEmpty = await storeInstances('http://pacs.local/dicom-web', undefined, [new Uint8Array([1, 2, 3])], {
      fetchImpl: fetchEmpty as unknown as typeof fetch,
      retries: 0,
    });
    expect(resEmpty.outcome).toBe('unconfirmed');
    expect(resEmpty.storedCount).toBe(0);
    expect(resEmpty.unknownCount).toBe(1);

    const fetchMalformed = async () => ({
      ok: true,
      status: 200,
      statusText: 'OK',
      text: async () => '{broken json',
    });
    await expect(
      storeInstances('http://pacs.local/dicom-web', undefined, [new Uint8Array([1, 2])], {
        fetchImpl: fetchMalformed as unknown as typeof fetch,
        retries: 0,
      }),
    ).rejects.toBeInstanceOf(DicomWebError);
  });

  it('handles HTTP 202 partial acceptance, response-body timeout, size limits, and chunked batches', async () => {
    const fetchPartial = async () => ({
      ok: true,
      status: 202,
      statusText: 'Accepted',
      text: async () =>
        JSON.stringify({
          '00081199': { Value: [{ '00081155': { vr: 'UI', Value: ['1.2.3.1'] } }] },
          '00081198': { Value: [{ '00081155': { vr: 'UI', Value: ['1.2.3.2'] }, '00081197': { vr: 'US', Value: [0x0111] } }] },
        }),
    });
    const partial = await storeInstances(
      'http://pacs.local/dicom-web',
      undefined,
      [new Uint8Array([1]), new Uint8Array([2])],
      { fetchImpl: fetchPartial as unknown as typeof fetch, retries: 0 },
    );
    expect(partial.outcome).toBe('partial');
    expect(partial.storedCount).toBe(1);
    expect(partial.failedCount).toBe(1);
    expect(partial.unknownCount).toBe(0);
    expect(partial.referencedSopUids).toEqual(['1.2.3.1']);
    expect(partial.failedInstances).toEqual([{ sopInstanceUid: '1.2.3.2', failureReason: 0x0111 }]);

    // Enforces batch size cap BEFORE network call
    await expect(
      storeInstances('http://pacs.local/dicom-web', undefined, [new Uint8Array(100)], {
        maxInstanceBytes: 50,
      }),
    ).rejects.toMatchObject({ kind: 'malformed' });

    // Response-body timeout (headers resolved immediately, body never finishes before timeout)
    const fetchSlowBody = async (_url: string, init: RequestInit) => ({
      ok: true,
      status: 200,
      statusText: 'OK',
      text: () =>
        new Promise<string>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            const e = new Error('aborted');
            e.name = 'AbortError';
            reject(e);
          });
        }),
    });
    await expect(
      storeInstances('http://pacs.local/dicom-web', undefined, [new Uint8Array([1, 2])], {
        fetchImpl: fetchSlowBody as unknown as typeof fetch,
        timeoutMs: 25,
        retries: 0,
      }),
    ).rejects.toMatchObject({ kind: 'timeout' });

    // Chunked File upload (5 files at maxBatchCount=2 -> 3 POSTs)
    let posts = 0;
    const fetchChunked = async () => {
      posts += 1;
      const n = posts < 3 ? 2 : 1;
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        text: async () =>
          JSON.stringify({
            '00081199': {
              Value: Array.from({ length: n }, (_, k) => ({
                '00081155': { vr: 'UI', Value: [`1.2.9.${posts}.${k}`] },
              })),
            },
          }),
      };
    };
    const files = Array.from({ length: 5 }, (_, k) => new File([new Uint8Array([1, 2, 3])], `f${k}.dcm`));
    const chunked = await storeInstances('http://pacs.local/dicom-web', undefined, files, {
      fetchImpl: fetchChunked as unknown as typeof fetch,
      maxBatchCount: 2,
      retries: 0,
    });
    expect(posts).toBe(3);
    expect(chunked.outcome).toBe('stored');
    expect(chunked.storedCount).toBe(5);
    expect(chunked.referencedSopUids).toHaveLength(5);
  });
});
