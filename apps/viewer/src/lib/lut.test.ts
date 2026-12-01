import { describe, expect, it } from 'vitest';
import * as dicomParser from 'dicom-parser';
import {
  applyModalityLut,
  applyVoiLutToDisplay,
  evaluateLut,
  interpret16BitSigned,
  isPixelPadding,
  parseLutItem,
  type ParsedLut,
} from './lut';
import { parseDicomFrames } from './dicom';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const datasetsDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../datasets',
);

function readDicomFile(rel: string): File {
  const buf = fs.readFileSync(path.join(datasetsDir, rel));
  return new File([buf], path.basename(rel), { type: 'application/dicom' });
}

describe('lut.ts — Modality LUT, VOI LUT, signedness, and pixel padding', () => {
  it('interprets 16-bit two-complement signed values accurately', () => {
    expect(interpret16BitSigned(0xffff, true)).toBe(-1);
    expect(interpret16BitSigned(0xfc00, true)).toBe(-1024);
    expect(interpret16BitSigned(0xffff, false)).toBe(65535);
  });

  it('evaluates and applies a validated non-identity Modality LUT with end-clamping', () => {
    const lut: ParsedLut = {
      valid: true,
      identity: false,
      entries: 4,
      firstMapped: 10,
      bitsPerEntry: 16,
      data: new Uint16Array([100, 200, 350, 500]),
    };
    expect(evaluateLut(5, lut)).toBe(100);
    expect(evaluateLut(10, lut)).toBe(100);
    expect(evaluateLut(12, lut)).toBe(350);
    expect(evaluateLut(99, lut)).toBe(500);
    const out = applyModalityLut([5, 10, 11, 13, 50], lut);
    expect([...out]).toEqual([100, 100, 200, 500, 500]);
  });

  it('maps VOI LUT output into 0..255 display range', () => {
    const voiLut: ParsedLut = {
      valid: true,
      identity: false,
      entries: 3,
      firstMapped: 0,
      bitsPerEntry: 8,
      data: new Uint16Array([0, 128, 255]),
    };
    expect(applyVoiLutToDisplay(0, voiLut)).toBe(0);
    expect(applyVoiLutToDisplay(1, voiLut)).toBeCloseTo(128, 1);
    expect(applyVoiLutToDisplay(2, voiLut)).toBe(255);
  });

  it('excludes single-value and range pixel padding accurately', () => {
    expect(isPixelPadding(-2000, { paddingValue: -2000 })).toBe(true);
    expect(isPixelPadding(-1999, { paddingValue: -2000 })).toBe(false);
    expect(isPixelPadding(5, { paddingValue: 0, rangeLimit: 10 })).toBe(true);
    expect(isPixelPadding(11, { paddingValue: 0, rangeLimit: 10 })).toBe(false);
  });

  it('parses W2-LUTS-NONIDENTITY.dcm with valid non-identity Modality and VOI LUTs', async () => {
    const frames = await parseDicomFrames(readDicomFile('synthetic-wave2/W2-LUTS-NONIDENTITY.dcm'));
    expect(frames).toHaveLength(1);
    const img = frames[0]!;
    expect(img.modalityLut?.valid).toBe(true);
    expect(img.modalityLut?.identity).toBe(false);
    expect(img.modalityLut?.entries).toBe(65536);
    expect(evaluateLut(1000, img.modalityLut!)).toBe(2000);
    expect(evaluateLut(3000, img.modalityLut!)).toBe(6000);
    expect(img.voiLut?.valid).toBe(true);
    expect(img.voiLut?.identity).toBe(false);
    expect(evaluateLut(10, img.voiLut!)).toBe(20);
  });

  it('flags a truncated/malformed LUTData item as invalid (fail closed)', () => {
    const fakeItem = {
      elements: {
        x00283002: { tag: 'x00283002', length: 6, dataOffset: 0 },
        x00283006: { tag: 'x00283006', length: 4, dataOffset: 0 }, // only 2 entries, descriptor asks 10
      },
      uint16: (tag: string, idx = 0) => {
        if (tag === 'x00283002') return [10, 0, 16][idx];
        return [1, 2][idx];
      },
      string: () => undefined,
      byteArray: new Uint8Array(16),
    } as unknown as dicomParser.DataSet;
    const res = parseLutItem(fakeItem);
    expect(res.valid).toBe(false);
    expect(res.error).toMatch(/fewer than LUTDescriptor count 10/);
  });

  it('parseDicomFrames expands MF-0001.dcm into all 3 navigable frames with distinct frame imageIds', async () => {
    const frames = await parseDicomFrames(readDicomFile('synthetic-multiframe/MF-0001.dcm'));
    expect(frames).toHaveLength(3);
    expect(frames.map((f) => f.frameNumber)).toEqual([1, 2, 3]);
    expect(frames[0]!.imageId).toMatch(/\?frame=1$/);
    expect(frames[1]!.imageId).toMatch(/\?frame=2$/);
    expect(frames[2]!.imageId).toMatch(/\?frame=3$/);
  });
});
