import { describe, expect, it } from 'vitest';
import * as dicomParser from 'dicom-parser';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildModalityLutInverse,
  evaluateLut,
  modalityLutFitsArray,
  modalityValueIsPadding,
  parseLutItem,
  sampleVoiLutDisplayValue,
  transformMeasuredValue,
  type ParsedLut,
} from './lut';
import {
  applyModalityLutToLoadedImage,
  isModalityLutApplied,
  unregisterModalityLutImages,
  type LoadedImageLike,
} from './modalityLutDisplay';
import {
  inflateDeflatedDicom,
  parseDicomFile,
} from './dicom';
import { fetchStudyFiles } from './launchFetch';
import { computeRoiStats } from './measurements';
import { buildVolume, type VolumeImageInput } from './volume';
import { segmentStats, thresholdSegment } from './segmentation';

const datasetsDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../datasets',
);

function readBytes(rel: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(fs.readFileSync(path.join(datasetsDir, rel)));
}

function readFile(rel: string): File {
  return new File([readBytes(rel)], path.basename(rel), {
    type: 'application/dicom',
  });
}

/** Stored 16-bit pixels of a fixture, read straight from its PixelData. */
function storedPixels16(rel: string): { pixels: Uint16Array | Int16Array; signed: boolean } {
  const bytes = readBytes(rel);
  const dataSet = dicomParser.parseDicom(bytes);
  const el = dataSet.elements['x7fe00010']!;
  const signed = (dataSet.uint16('x00280103') ?? 0) === 1;
  const view = new DataView(bytes.buffer, bytes.byteOffset + el.dataOffset, el.length);
  const n = el.length / 2;
  if (signed) {
    const out = new Int16Array(n);
    for (let i = 0; i < n; i++) out[i] = view.getInt16(i * 2, true);
    return { pixels: out, signed };
  }
  const out = new Uint16Array(n);
  for (let i = 0; i < n; i++) out[i] = view.getUint16(i * 2, true);
  return { pixels: out, signed };
}

const P1 = 'v020-p1-fixtures';

describe('P1 item 2 — signed LUT data and LUT output-range validation', () => {
  it('parses SS LUTData as SIGNED values (LUT[i] = i-100), not unsigned', async () => {
    const img = await parseDicomFile(readFile(`${P1}/p1-lut-signed-ss.dcm`));
    const lut = img.modalityLut!;
    expect(lut.valid).toBe(true);
    expect(lut.identity).toBe(false);
    expect(lut.entries).toBe(256);
    expect(lut.firstMapped).toBe(0);
    // The old parser read LUTData with uint16: -100 came back as 65436.
    expect(lut.data[0]).toBe(-100);
    expect(lut.data[50]).toBe(-50);
    expect(lut.data[100]).toBe(0);
    expect(lut.data[255]).toBe(155);
    expect(evaluateLut(0, lut)).toBe(-100);
    expect(evaluateLut(50, lut)).toBe(-50);
    expect(evaluateLut(100, lut)).toBe(0);
    // Stored -20 is below firstMapped 0: clamps to LUT[0], exactly as the
    // unsigned reader would for an out-of-range value — but to -100, not 65436.
    expect(evaluateLut(-20, lut)).toBe(-100);
  });

  it('modalityLutFitsArray checks the MINIMUM too: negative LUT outputs wrap unsigned arrays', () => {
    const lut: ParsedLut = {
      valid: true,
      identity: false,
      entries: 6,
      firstMapped: 0,
      bitsPerEntry: 16,
      data: new Int32Array([-100, -50, 0, 50, 100, 150]),
    };
    // Old code checked only maxEntry: a Uint8 array "fit" (max 150 <= 255
    // is false actually — use a max that passes the old check).
    const smallNegative: ParsedLut = {
      ...lut,
      entries: 3,
      data: new Int32Array([-100, 0, 100]),
    };
    // max 100 <= 255, so the old max-only check said "fits" — but -100
    // assigned to a Uint8Array wraps to 156. Must refuse.
    expect(modalityLutFitsArray(new Uint8Array([0, 1]), smallNegative)).toBe(false);
    expect(modalityLutFitsArray(new Uint16Array([0, 1]), smallNegative)).toBe(false);
    expect(modalityLutFitsArray(new Int16Array([0, 1]), smallNegative)).toBe(true);
    expect(modalityLutFitsArray(new Float32Array([0, 1]), smallNegative)).toBe(true);
    // Int8Array was not handled at all (fell through to `return true`):
    // LUT up to 200 does not fit, -100..100 does.
    const wide: ParsedLut = { ...lut, data: new Int32Array([-100, 0, 200]) };
    expect(modalityLutFitsArray(new Int8Array([0, 1]), wide)).toBe(false);
    expect(modalityLutFitsArray(new Int8Array([0, 1]), smallNegative)).toBe(true);
    // Int16Array upper bound: LUT up to 40000 does not fit.
    const huge: ParsedLut = { ...lut, data: new Int32Array([0, 40000]) };
    expect(modalityLutFitsArray(new Int16Array([0, 1]), huge)).toBe(false);
    expect(modalityLutFitsArray(new Uint16Array([0, 1]), huge)).toBe(true);
  });

  it('parseLutItem reads SS LUTData through the element VR (fake item)', () => {
    const bytes = new Uint8Array(8);
    const view = new DataView(bytes.buffer);
    view.setInt16(0, -100, true);
    view.setInt16(2, -50, true);
    view.setInt16(4, 0, true);
    view.setInt16(6, 50, true);
    const fakeItem = {
      elements: {
        x00283002: { tag: 'x00283002', length: 6, dataOffset: 0 },
        x00283006: { tag: 'x00283006', length: 8, dataOffset: 0, vr: 'SS' },
      },
      uint16: (tag: string, idx = 0) => (tag === 'x00283002' ? [4, 0, 16][idx] : undefined),
      int16: (tag: string, idx = 0) =>
        tag === 'x00283006' ? [-100, -50, 0, 50][idx] : undefined,
      string: () => undefined,
      byteArray: bytes,
    } as unknown as dicomParser.DataSet;
    const res = parseLutItem(fakeItem);
    expect(res.valid).toBe(true);
    expect([...res.data]).toEqual([-100, -50, 0, 50]);
    expect(res.identity).toBe(false);
  });

  it('VOI LUT spanning 0..65535 normalises by the max-entry scale (regression guard)', async () => {
    const img = await parseDicomFile(readFile(`${P1}/p1-voi-lut-max.dcm`));
    const voi = img.voiLut!;
    expect(voi.valid).toBe(true);
    expect(voi.data[255]).toBe(65535);
    expect(sampleVoiLutDisplayValue(0, voi)).toBeCloseTo(0, 6);
    expect(sampleVoiLutDisplayValue(255, voi)).toBeCloseTo(255, 6);
    expect(sampleVoiLutDisplayValue(128, voi)).toBeCloseTo(128.0, 6);
  });
});

describe('P1 item 3 — pixel-padding exclusion after an in-place Modality LUT', () => {
  it('buildModalityLutInverse inverts the padding LUT exactly inside its domain', async () => {
    const img = await parseDicomFile(readFile(`${P1}/p1-lut-padding-0001.dcm`));
    const lut = img.modalityLut!;
    expect(lut.valid).toBe(true);
    expect(img.pixelPadding).toEqual({ paddingValue: 0, rangeLimit: undefined });
    const inv = buildModalityLutInverse(lut, { min: 0, max: 1023 })!;
    expect(inv).not.toBeNull();
    expect(inv.exact).toBe(true);
    expect(inv.storedFor(1000)).toBe(0);
    expect(inv.storedFor(1100)).toBe(100);
    expect(inv.storedFor(1050)).toBe(50);
    expect(inv.storedFor(2000)).toBe(1000);
    expect(inv.storedFor(2023)).toBe(1023);
    expect(inv.storedFor(999)).toBeNull(); // not a LUT output
    // Full 16-bit stored range: the high clamp plateau (stored 1023..65535
    // all map to 2023) is ambiguous, so 2023 inverts to null and exact is false.
    const wide = buildModalityLutInverse(lut, { min: 0, max: 65535 })!;
    expect(wide.exact).toBe(false);
    expect(wide.storedFor(1000)).toBe(0);
    expect(wide.storedFor(1100)).toBe(100);
    expect(wide.storedFor(2023)).toBeNull();
  });

  it('buildModalityLutInverse returns null for identity/invalid LUTs and nulls ambiguous values', () => {
    const identity: ParsedLut = {
      valid: true, identity: true, entries: 4, firstMapped: 0,
      bitsPerEntry: 16, data: new Int32Array([0, 1, 2, 3]),
    };
    expect(buildModalityLutInverse(identity)).toBeNull();
    const invalid: ParsedLut = {
      valid: false, identity: false, entries: 0, firstMapped: 0,
      bitsPerEntry: 0, data: new Int32Array(0), error: 'bad',
    };
    expect(buildModalityLutInverse(invalid)).toBeNull();
    // Non-monotonic LUT: two stored values map to 10 — ambiguous.
    const folded: ParsedLut = {
      valid: true, identity: false, entries: 4, firstMapped: 0,
      bitsPerEntry: 16, data: new Int32Array([10, 20, 10, 30]),
    };
    const inv = buildModalityLutInverse(folded)!;
    expect(inv.exact).toBe(false);
    expect(inv.storedFor(10)).toBeNull();
    expect(inv.storedFor(20)).toBe(1);
    expect(inv.storedFor(30)).toBe(3);
  });

  it('modalityValueIsPadding recovers the padding predicate from LUT outputs', async () => {
    const img = await parseDicomFile(readFile(`${P1}/p1-lut-padding-0001.dcm`));
    const inv = buildModalityLutInverse(img.modalityLut!, { min: 0, max: 65535 })!;
    const padding = img.pixelPadding!;
    expect(modalityValueIsPadding(1000, inv, padding)).toBe(true);
    expect(modalityValueIsPadding(1100, inv, padding)).toBe(false);
    expect(modalityValueIsPadding(1050, inv, padding)).toBe(false);
    expect(modalityValueIsPadding(2000, inv, padding)).toBe(false);
    // Ambiguous clamp value: not excluded (conservative — same as today).
    expect(modalityValueIsPadding(2023, inv, padding)).toBe(false);
    expect(modalityValueIsPadding(1000, null, padding)).toBe(false);
  });
});

describe('P1 item 4 — one fixture, one value set: probe, ROI, MPR/volume, segmentation', () => {
  it('padding fixture: display-hook values, probe, ROI stats, volume and threshold agree', async () => {
    const img1 = await parseDicomFile(readFile(`${P1}/p1-lut-padding-0001.dcm`));
    const img2 = await parseDicomFile(readFile(`${P1}/p1-lut-padding-0002.dcm`));
    const inputs: VolumeImageInput[] = [];
    for (const img of [img1, img2]) {
      const { pixels } = storedPixels16(
        img === img1 ? `${P1}/p1-lut-padding-0001.dcm` : `${P1}/p1-lut-padding-0002.dcm`,
      );
      // Simulate the display hook: same registration, same in-place apply.
      const fake: LoadedImageLike = {
        imageId: img.imageId,
        color: false,
        numberOfComponents: 1,
        getPixelData: () => pixels as unknown as ArrayLike<number>,
      };
      expect(applyModalityLutToLoadedImage(fake)).toBe('applied');
      expect(isModalityLutApplied(pixels as unknown as ArrayLike<number>)).toBe(true);
      // Stored 0 -> 1000 (background/padding), 100 -> 1100 (block), 50 -> 1050.
      expect(pixels[0]).toBe(1000);
      expect(pixels[20 * 64 + 20]).toBe(1100);
      expect(pixels[48 * 64 + 48]).toBe(1050);
      expect(pixels[63 * 64 + 63]).toBe(2000);
      // Probe: the shared transform on the LUT-applied array.
      const probe = transformMeasuredValue(pixels[20 * 64 + 20]!, {
        alreadyRescaled: false,
        modalityLutApplied: true,
        modalityLut: img.modalityLut ?? null,
        modality: 'CT',
      });
      expect(probe).toEqual({ value: 1100, unit: 'HU', transform: 'modality' });
      inputs.push({
        geometry: img.geometry ?? null,
        rows: img.rows ?? 64,
        columns: img.columns ?? 64,
        pixelData: pixels as unknown as ArrayLike<number>,
        sopInstanceUID: img.sopInstanceUID,
        rescaleSlope: img.rescaleSlope,
        rescaleIntercept: img.rescaleIntercept,
      });
      unregisterModalityLutImages([img.imageId]);
    }

    // ROI rect rows 8..40 / cols 8..40 (centre 24,24, rx=ry=16): 1089 px,
    // 256 @1100 (block) + 833 @1000 (padding). With the inversion
    // exclusion the padding drops out: count 256, mean/min/max 1100.
    const measured = inputs[0]!.pixelData;
    const inv = buildModalityLutInverse(img1.modalityLut!, { min: 0, max: 65535 })!;
    const padding = img1.pixelPadding!;
    let excluded = 0;
    const exclude = (r: number, c: number): boolean => {
      const hit = modalityValueIsPadding(measured[r * 64 + c]!, inv, padding);
      if (hit) excluded += 1;
      return hit;
    };
    const stats = computeRoiStats(measured, 64, 64, {
      kind: 'rect', center: { row: 24, col: 24 }, rx: 16, ry: 16,
    }, exclude);
    expect(excluded).toBe(833);
    expect(stats.count).toBe(256);
    expect(stats.mean).toBe(1100);
    expect(stats.min).toBe(1100);
    expect(stats.max).toBe(1100);
    // Without exclusion the same ROI is polluted by padding values.
    const polluted = computeRoiStats(measured, 64, 64, {
      kind: 'rect', center: { row: 24, col: 24 }, rx: 16, ry: 16,
    });
    expect(polluted.count).toBe(1089);
    expect(polluted.mean).toBeCloseTo(1023.506, 2);
    expect(polluted.min).toBe(1000);

    // Volume / MPR / segmentation read the SAME array: block voxels 1100.
    const volume = buildVolume(inputs);
    expect(volume.slices).toBe(2);
    expect(volume.sliceData[0]!.pixelData[20 * 64 + 20]).toBe(1100);
    expect(volume.sliceData[1]!.pixelData[20 * 64 + 20]).toBe(1100);
    const mask = thresholdSegment(volume, 1060, 1150);
    const segStats = segmentStats(mask, volume);
    expect(segStats.voxelCount).toBe(512); // 256 block voxels x 2 slices
    expect(segStats.min).toBe(1100);
    expect(segStats.max).toBe(1100);
    // The disk (1050) is inside [1050, 1150]: 113 disk voxels per slice
    // join the 256 block voxels -> 738. Threshold bounds are inclusive.
    const wide = thresholdSegment(volume, 1050, 1150);
    expect(segmentStats(wide, volume).voxelCount).toBe(738);
  });

  it('signed-SS fixture: hook applies in place and probe agrees', async () => {
    const img = await parseDicomFile(readFile(`${P1}/p1-lut-signed-ss.dcm`));
    const { pixels } = storedPixels16(`${P1}/p1-lut-signed-ss.dcm`);
    expect(pixels).toBeInstanceOf(Int16Array);
    const fake: LoadedImageLike = {
      imageId: img.imageId,
      color: false,
      numberOfComponents: 1,
      getPixelData: () => pixels as unknown as ArrayLike<number>,
    };
    expect(applyModalityLutToLoadedImage(fake)).toBe('applied');
    expect(pixels[0]).toBe(-100); // background stored 0
    expect(pixels[20 * 64 + 20]).toBe(0); // block stored 100
    expect(pixels[48 * 64 + 48]).toBe(-50); // disk stored 50
    const probe = transformMeasuredValue(pixels[20 * 64 + 20]!, {
      alreadyRescaled: false,
      modalityLutApplied: true,
      modalityLut: img.modalityLut ?? null,
      modality: 'CT',
    });
    expect(probe.value).toBe(0);
    expect(probe.unit).toBe('HU');
    unregisterModalityLutImages([img.imageId]);
  });
});

describe('P1 item 1 — DICOMweb path takes the identical LUT path as local import', () => {
  /** Mock fetchImpl serving the given file bytes per SOP UID (QIDO JSON + raw WADO). */
  function mockDicomweb(files: Map<string, Uint8Array>, studyUID: string, seriesUID: string) {
    return async (input: string) => {
      const url = new URL(input);
      const jsonHeaders = {
        get: (name: string) =>
          name.toLowerCase() === 'content-type' ? 'application/dicom+json' : null,
      };
      const entry = (extra: Record<string, unknown>) => ({
        '0020000D': { vr: 'UI', Value: [studyUID] },
        '0020000E': { vr: 'UI', Value: [seriesUID] },
        ...extra,
      });
      if (url.pathname.endsWith('/series')) {
        return { ok: true, status: 200, statusText: 'OK', headers: jsonHeaders,
          text: async () => JSON.stringify([entry({})]),
          arrayBuffer: async () => new ArrayBuffer(0) };
      }
      if (url.pathname.endsWith('/instances')) {
        return { ok: true, status: 200, statusText: 'OK', headers: jsonHeaders,
          text: async () =>
            JSON.stringify([...files.keys()].map((sop) => entry({ '00080018': { vr: 'UI', Value: [sop] } }))),
          arrayBuffer: async () => new ArrayBuffer(0) };
      }
      const sop = decodeURIComponent(url.pathname.split('/instances/')[1]!.split('/')[0]!);
      const bytes = files.get(sop)!;
      const copy = bytes.slice().buffer as ArrayBuffer;
      return { ok: true, status: 200, statusText: 'OK',
        headers: { get: () => 'application/dicom' },
        text: async () => '',
        arrayBuffer: async () => copy };
    };
  }

  it('WADO-RS bytes parse and register exactly like a local file (padding fixture)', async () => {
    const img0 = await parseDicomFile(readFile(`${P1}/p1-lut-padding-0001.dcm`));
    const studyUID = img0.studyInstanceUID!;
    const seriesUID = img0.seriesInstanceUID!;
    const sopUID = img0.sopInstanceUID!;
    const bytes = readBytes(`${P1}/p1-lut-padding-0001.dcm`);
    const fetchImpl = mockDicomweb(new Map([[sopUID, bytes]]), studyUID, seriesUID);
    const files = await fetchStudyFiles({
      baseUrl: 'http://127.0.0.1:8043/dicom-web',
      studyInstanceUID: studyUID,
      options: { fetchImpl: fetchImpl as unknown as typeof fetch },
    });
    expect(files).toHaveLength(1);
    // WADO-RS bytes are byte-identical to the fixture file.
    expect(new Uint8Array(await files[0]!.arrayBuffer())).toEqual(bytes);
    const img = await parseDicomFile(files[0]!);
    expect(img.modalityLut?.valid).toBe(true);
    expect(img.modalityLut?.identity).toBe(false);
    expect(img.pixelPadding).toEqual({ paddingValue: 0, rangeLimit: undefined });
    // The display hook sees the registration from the DICOMweb-fetched File.
    const { pixels } = storedPixels16(`${P1}/p1-lut-padding-0001.dcm`);
    const fake: LoadedImageLike = {
      imageId: img.imageId,
      color: false,
      numberOfComponents: 1,
      getPixelData: () => pixels as unknown as ArrayLike<number>,
    };
    expect(applyModalityLutToLoadedImage(fake)).toBe('applied');
    expect(pixels[20 * 64 + 20]).toBe(1100);
    const probe = transformMeasuredValue(pixels[20 * 64 + 20]!, {
      alreadyRescaled: false,
      modalityLutApplied: true,
      modalityLut: img.modalityLut ?? null,
      modality: 'CT',
    });
    expect(probe.value).toBe(1100);
    unregisterModalityLutImages([img.imageId, img0.imageId]);
  });

  it('the 8-bit range-overflow case behaves identically over DICOMweb and local import', async () => {
    // p1-lut-overflow-u8.dcm: stored 8-bit, LUT[i] = 2*i UNCAPPED (max 510).
    // (The phase3 lut-modality-nonidentity fixture does NOT exercise this:
    // its LUT is min(2*i, 255), max 255, so it fits Uint8 and applies.)
    const local = await parseDicomFile(readFile(`${P1}/p1-lut-overflow-u8.dcm`));
    expect(local.modalityLut?.valid).toBe(true);
    expect(local.modalityLut ? Math.max(...local.modalityLut.data) : 0).toBe(510);
    const bytes = readBytes(`${P1}/p1-lut-overflow-u8.dcm`);
    const fetchImpl = mockDicomweb(
      new Map([[local.sopInstanceUID!, bytes]]),
      local.studyInstanceUID!, local.seriesInstanceUID!,
    );
    const files = await fetchStudyFiles({
      baseUrl: 'http://127.0.0.1:8043/dicom-web',
      studyInstanceUID: local.studyInstanceUID!,
      options: { fetchImpl: fetchImpl as unknown as typeof fetch },
    });
    const img = await parseDicomFile(files[0]!);
    expect(img.modalityLut?.valid).toBe(true);
    // The decoded array for this 8-bit file is Uint8Array: LUT max 510
    // cannot be held, so the hook refuses on BOTH paths alike — display
    // keeps stored values while the probe reports LUT-mapped values
    // (the known, warned split — see the parse warning text).
    const u8 = new Uint8Array([0, 32, 255]);
    const fake: LoadedImageLike = {
      imageId: img.imageId,
      color: false,
      numberOfComponents: 1,
      getPixelData: () => u8,
    };
    expect(applyModalityLutToLoadedImage(fake)).toBe('array-cannot-hold-lut');
    expect([...u8]).toEqual([0, 32, 255]);
    const probe = transformMeasuredValue(32, {
      alreadyRescaled: false,
      modalityLutApplied: false,
      modalityLut: img.modalityLut ?? null,
      modality: 'CT',
    });
    expect(probe.value).toBe(64);
    expect(img.parseWarnings.join(' ')).toMatch(/cannot hold the LUT output range/);
    unregisterModalityLutImages([img.imageId, local.imageId]);
  });
});

describe('P1 item 5 — bounded, cancellable Deflated processing + adversarial streams', () => {
  it('inflateDeflatedDicom inflates the valid control to the exact dataset (8746 bytes)', () => {
    const rebuilt = inflateDeflatedDicom(readBytes(`${P1}/p1-deflate-valid.dcm`));
    expect(rebuilt.length).toBeGreaterThan(8746);
    const ds = dicomParser.parseDicom(rebuilt);
    expect(ds.string('x00020010')).toBe('1.2.840.10008.1.2.1');
    const px = ds.elements['x7fe00010']!;
    expect(px.length).toBe(64 * 64 * 2);
  });

  it('a ~8 MiB bomb inflates under the default cap and imports', async () => {
    // inflateDeflatedDicom returns the REBUILT Part-10 file (preamble +
    // meta + inflated dataset), so check the dataset inside it.
    const rebuilt = inflateDeflatedDicom(readBytes(`${P1}/p1-deflate-bomb-valid.dcm`));
    const ds = dicomParser.parseDicom(rebuilt);
    expect(ds.elements['x7fe00010']!.length).toBe(2048 * 2048 * 2);
    const img = await parseDicomFile(readFile(`${P1}/p1-deflate-bomb-valid.dcm`));
    expect(img.rows).toBe(2048);
    expect(img.parseWarnings.join(' ')).toMatch(/Deflated.*inflated/i);
  });

  it('the inflated-size cap trips during inflate — before the output exists', () => {
    expect(() =>
      inflateDeflatedDicom(readBytes(`${P1}/p1-deflate-bomb-valid.dcm`), {
        maxInflatedBytes: 1_000_000,
      }),
    ).toThrow(/inflates past the .*1,000,000.*byte.*limit/i);
    expect(() =>
      inflateDeflatedDicom(readBytes(`${P1}/p1-deflate-bomb-raw.dcm`), {
        maxInflatedBytes: 1_000_000,
      }),
    ).toThrow(/inflates past the .*1,000,000.*byte.*limit/i);
  });

  it('parseDicomFile enforces the inflated-size cap (refused at import)', async () => {
    await expect(
      parseDicomFile(readFile(`${P1}/p1-deflate-bomb-valid.dcm`), {
        maxInflatedBytes: 1_000_000,
      }),
    ).rejects.toThrow(/inflates past the .*1,000,000.*byte.*limit/i);
  });

  it('truncated and zlib-wrapped streams are refused with the inflate failure named', () => {
    expect(() => inflateDeflatedDicom(readBytes(`${P1}/p1-deflate-truncated.dcm`))).toThrow(
      /could not be inflated/i,
    );
    expect(() => inflateDeflatedDicom(readBytes(`${P1}/p1-deflate-zlib.dcm`))).toThrow(
      /could not be inflated/i,
    );
    expect(() => inflateDeflatedDicom(readBytes(`${P1}/p1-deflate-empty.dcm`))).toThrow(
      /inflated dataset is empty/i,
    );
  });

  it('trailing garbage after the deflate stream is refused, not silently dropped', () => {
    expect(() => inflateDeflatedDicom(readBytes(`${P1}/p1-deflate-trailing.dcm`))).toThrow(
      /trailing byte\(s\) after the deflate stream/i,
    );
    expect(() => inflateDeflatedDicom(readBytes(`${P1}/p1-deflate-valid.dcm`))).not.toThrow();
  });

  it('a pre-aborted signal cancels the inflate instead of decoding', () => {
    const controller = new AbortController();
    controller.abort();
    expect(() =>
      inflateDeflatedDicom(readBytes(`${P1}/p1-deflate-bomb-valid.dcm`), {
        signal: controller.signal,
      }),
    ).toThrow(/abort/i);
  });

  it('parseDicomFile surfaces an abort unwrapped (not as a decode failure)', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      parseDicomFile(readFile(`${P1}/p1-deflate-valid.dcm`), { signal: controller.signal }),
    ).rejects.toThrow(/abort/i);
  });

  it('a corrupt deflate stream (valid inflate, garbage UIDs) is refused by UID validation', async () => {
    // Raw deflate has no checksum: this stream inflates fine (the flip
    // hit the dataset header, pixels are byte-identical — pydicom accepts
    // it too, with only a warning). The backstop is UID syntax: the
    // corrupt StudyInstanceUID contains letters/control characters and
    // the Series UID element is lost, so import must refuse loudly.
    // inflateDeflatedDicom returns the REBUILT file: verify the dataset
    // inside it still has its full PixelData (inflate itself succeeded).
    const rebuilt = inflateDeflatedDicom(readBytes(`${P1}/p1-deflate-corrupt.dcm`));
    const ds = dicomParser.parseDicom(rebuilt);
    expect(ds.elements['x7fe00010']!.length).toBe(64 * 64 * 2);
    await expect(
      parseDicomFile(readFile(`${P1}/p1-deflate-corrupt.dcm`)),
    ).rejects.toThrow(/not a valid.*UID|invalid UID/i);
  });
});
