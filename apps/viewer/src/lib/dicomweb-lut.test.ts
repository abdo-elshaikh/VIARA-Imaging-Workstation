import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchFrame, fetchInstance } from './dicomweb';
import { parseDicomFile } from './dicom';
import { transformMeasuredValue } from './lut';
import { startMockDicomwebServer } from '../../tests/mock-dicomweb-server.mjs';
import { readPixelDataBytes } from '../../tests/dicom-patch.mjs';

/**
 * P4 (v0.2.0) — Modality LUT handling on the DICOMweb path.
 *
 * READ-ONLY verification: this file imports P1's shared transform
 * (`transformMeasuredValue`, lut.ts) and the viewer parser, and
 * changes NEITHER. It proves the transform P1 owns produces the
 * same measured values for a study retrieved over DICOMweb (WADO-RS)
 * as for the same file opened locally — i.e. the DICOMweb path
 * neither drops the rescale/LUT parameters nor re-interprets the
 * pixels. Any discrepancy is reported to P1/the coordinator; this
 * file fixes nothing.
 *
 * Ground truth (datasets/ground-truth.json): phantom middle slice
 * (IM-0003.dcm, z = 0), rescale slope 1 / intercept -1024, marker
 * stored 1100 -> 76 HU at (row 128, col 78), background stored 0 ->
 * -1024 HU.
 */
const PHANTOM_STUDY = '1.2.826.0.1.3680043.8.498.38038141909108577931230305512492347028';
const PHANTOM_MAIN_SERIES = '1.2.826.0.1.3680043.8.498.90887875219130572927555218625521418270';
const MIDDLE_SLICE_SOP = '1.2.826.0.1.3680043.8.498.61797406349889313917037814697143495460';

describe('P4 Modality LUT on the DICOMweb path (read-only)', () => {
  /** Byte equality for ArrayBuffer/Uint8Array pairs (no node Buffer in tests). */
  function bytesEqual(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }
  const datasetsDir = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../../datasets',
  );
  let server: Awaited<ReturnType<typeof startMockDicomwebServer>>;
  let localBytes: Uint8Array<ArrayBuffer>;

  beforeAll(async () => {
    server = await startMockDicomwebServer();
    localBytes = fs.readFileSync(path.join(datasetsDir, 'synthetic-ct-phantom/IM-0003.dcm'));
  });

  afterAll(async () => {
    if (server) await server.close();
  });

  it('WADO-RS bytes and the local file parse to identical image parameters', async () => {
    const wadoBuf = await fetchInstance(server.url, undefined, PHANTOM_STUDY, PHANTOM_MAIN_SERIES, MIDDLE_SLICE_SOP);
    expect(bytesEqual(new Uint8Array(wadoBuf), localBytes)).toBe(true);
    const fromWado = await parseDicomFile(
      new File([wadoBuf], `${MIDDLE_SLICE_SOP}.dcm`, { type: 'application/dicom' }),
    );
    const fromLocal = await parseDicomFile(
      new File([localBytes], 'IM-0003.dcm', { type: 'application/dicom' }),
    );
    expect(fromWado.sopInstanceUID).toBe(fromLocal.sopInstanceUID);
    expect(fromWado.rescaleSlope).toBe(1);
    expect(fromWado.rescaleIntercept).toBe(-1024);
    expect(fromWado.rescaleSlope).toBe(fromLocal.rescaleSlope);
    expect(fromWado.rescaleIntercept).toBe(fromLocal.rescaleIntercept);
    expect(fromWado.modality).toBe('CT');
    expect(fromWado.modality).toBe(fromLocal.modality);
    // The parsed Modality LUT (if any) must be identical — the
    // DICOMweb path must not lose or alter LUT parameters.
    expect(JSON.stringify(fromWado.modalityLut ?? null)).toBe(JSON.stringify(fromLocal.modalityLut ?? null));
    expect(fromWado.rows).toBe(256);
    expect(fromWado.columns).toBe(256);
  });

  it('the shared transform gives identical HU on both paths, matching ground truth', async () => {
    const wadoBuf = await fetchInstance(server.url, undefined, PHANTOM_STUDY, PHANTOM_MAIN_SERIES, MIDDLE_SLICE_SOP);
    const fromWado = await parseDicomFile(
      new File([wadoBuf], `${MIDDLE_SLICE_SOP}.dcm`, { type: 'application/dicom' }),
    );
    const fromLocal = await parseDicomFile(
      new File([localBytes], 'IM-0003.dcm', { type: 'application/dicom' }),
    );
    // Stored (pre-transform) pixel values, read straight from the
    // file bytes: 16-bit unsigned, Pixel Representation 0.
    const pxBytes = readPixelDataBytes(localBytes);
    const stored = new Uint16Array(pxBytes.buffer, pxBytes.byteOffset, 256 * 256);
    expect(stored[128 * 256 + 78]).toBe(1100); // marker A
    expect(stored[0]).toBe(0); // background corner

    const inputOf = (img: typeof fromLocal) => ({
      alreadyRescaled: false,
      modalityLut: img.modalityLut ?? null,
      rescaleSlope: img.rescaleSlope,
      rescaleIntercept: img.rescaleIntercept,
      modality: img.modality,
    });
    const wadoInput = inputOf(fromWado);
    const localInput = inputOf(fromLocal);
    // Spot values first (ground truth), then the whole frame.
    for (const [index, expectedHU] of [
      [128 * 256 + 78, 76],
      [0, -1024],
    ] as const) {
      const viaWado = transformMeasuredValue(stored[index], wadoInput);
      const viaLocal = transformMeasuredValue(stored[index], localInput);
      expect(viaWado.value).toBe(expectedHU);
      expect(viaWado.unit).toBe('HU');
      expect(viaWado.transform).toBe('modality');
      expect(viaLocal).toEqual(viaWado);
    }
    // Full-frame equality: compare every pixel's transformed value
    // without an expect() per pixel (131k assertions would time the
    // test out) — count mismatches, assert once at the end.
    let mismatches = 0;
    let firstMismatch = -1;
    for (let i = 0; i < stored.length; i++) {
      const a = transformMeasuredValue(stored[i], wadoInput);
      const b = transformMeasuredValue(stored[i], localInput);
      if (a.value !== b.value || a.unit !== b.unit) {
        mismatches++;
        if (firstMismatch < 0) firstMismatch = i;
      }
    }
    expect(mismatches).toBe(0);
    expect(firstMismatch).toBe(-1);
  });

  it('WADO-RS frame bytes equal the local file PixelData', async () => {
    const frame = await fetchFrame(server.url, undefined, PHANTOM_STUDY, PHANTOM_MAIN_SERIES, MIDDLE_SLICE_SOP, 1);
    expect(bytesEqual(new Uint8Array(frame), readPixelDataBytes(localBytes))).toBe(true);
  });
});
