/**
 * exportDisplay.test.ts — P3 v0.2.0: PNG export must match the display
 * when a VOI LUT is present (P1 item 4 divergence). Characterization
 * tests written BEFORE wiring the helper into App.handleExportPng.
 */
import { describe, expect, it } from 'vitest';
import { mapPixelForExport } from './exportDisplay';
import type { ParsedLut } from './lut';

function lut(data: number[], firstMapped = 0): ParsedLut {
  return {
    valid: true,
    identity: false,
    entries: data.length,
    firstMapped,
    bitsPerEntry: 16,
    data: Int32Array.from(data),
  };
}

const WW = 400;
const WL = 40;

describe('mapPixelForExport', () => {
  it('without a VOI LUT it is exactly the old linear export mapping', () => {
    const input = { alreadyRescaled: true };
    expect(mapPixelForExport(-160, WW, WL, input)).toBeCloseTo(0, 6);
    expect(mapPixelForExport(40, WW, WL, input)).toBeCloseTo(127.5, 6);
    expect(mapPixelForExport(240, WW, WL, input)).toBeCloseTo(255, 6);
    expect(mapPixelForExport(1000, WW, WL, input)).toBeCloseTo(255, 6);
    expect(mapPixelForExport(-1024, WW, WL, input)).toBeCloseTo(0, 6);
  });

  it('with a linear VOI LUT (i*257) the marker matches the sampler, not the linear map', () => {
    // P1 VOI-max fixture: LUT[i] = i*257, max entry 65535. Stored 128
    // sits at window position (128+160)/400 = 0.72 -> LUT index 183.6
    // -> 183.6*257/65535*255 = 183.6 gray (same value as the linear
    // map for THIS linear LUT — the distinguishing case is below).
    const voi = lut(Array.from({ length: 256 }, (_, i) => i * 257));
    expect(
      mapPixelForExport(128, WW, WL, { alreadyRescaled: true, voiLut: voi }),
    ).toBeCloseTo(183.6, 1);
    // Halves clamp to the last entry -> 255.
    expect(
      mapPixelForExport(1000, WW, WL, { alreadyRescaled: true, voiLut: voi }),
    ).toBeCloseTo(255, 6);
  });

  it('with an inverted VOI LUT the export follows the LUT, not the linear map', () => {
    // LUT[i] = (255-i)*257: marker 128 -> 255-183.6 = 71.4 gray;
    // halves clamp to the last entry (LUT[255] = 0) -> 0, where the
    // old linear export would have given 183.6 / 255 (white).
    const voi = lut(Array.from({ length: 256 }, (_, i) => (255 - i) * 257));
    expect(
      mapPixelForExport(128, WW, WL, { alreadyRescaled: true, voiLut: voi }),
    ).toBeCloseTo(71.4, 1);
    expect(
      mapPixelForExport(1000, WW, WL, { alreadyRescaled: true, voiLut: voi }),
    ).toBeCloseTo(0, 6);
    expect(
      mapPixelForExport(3000, WW, WL, { alreadyRescaled: true, voiLut: voi }),
    ).toBeCloseTo(0, 6);
  });

  it('applies the Modality LUT first when it was not applied in place', () => {
    // Modality LUT[i] = i+1000 (P1 padding fixture shape); VOI LUT
    // linear i*257. Raw stored 100 -> modality 1100 -> clamps to the
    // last VOI entry -> 255. Without the modality step the raw 100
    // would sample mid-window (~153).
    const modality = lut(Array.from({ length: 1024 }, (_, i) => i + 1000), 0);
    const voi = lut(Array.from({ length: 256 }, (_, i) => i * 257));
    expect(
      mapPixelForExport(100, WW, WL, {
        alreadyRescaled: false,
        modalityLutApplied: false,
        modalityLut: modality,
        voiLut: voi,
      }),
    ).toBeCloseTo(255, 6);
  });

  it('does not double-apply the Modality LUT when it was applied in place', () => {
    // Raw already holds the modality value (1100); the modality LUT
    // must NOT be applied again (1100 -> 2100 would still clamp to
    // 255 here, so use a mid-window marker instead: modality 128).
    const modality = lut(Array.from({ length: 1024 }, (_, i) => i + 1000), 0);
    const voi = lut(Array.from({ length: 256 }, (_, i) => i * 257));
    expect(
      mapPixelForExport(128, WW, WL, {
        alreadyRescaled: false,
        modalityLutApplied: true,
        modalityLut: modality,
        voiLut: voi,
      }),
    ).toBeCloseTo(183.6, 1);
  });

  it('applies the rescale when the loader did not rescale and no LUT is present', () => {
    // Stored 1128, slope 1 / intercept -1024 -> modality 104; linear
    // window [-160,240]: (104+160)/400*255 = 168.3. The old export
    // applied the linear map to the raw 1128 -> 255 (wrong: the
    // display shows the rescaled value).
    expect(
      mapPixelForExport(1128, WW, WL, {
        alreadyRescaled: false,
        rescaleSlope: 1,
        rescaleIntercept: -1024,
      }),
    ).toBeCloseTo(168.3, 1);
  });

  it('an invalid VOI LUT falls back to the linear map', () => {
    const invalid: ParsedLut = {
      valid: false,
      identity: false,
      entries: 0,
      firstMapped: 0,
      bitsPerEntry: 16,
      data: new Int32Array(0),
    };
    expect(
      mapPixelForExport(128, WW, WL, { alreadyRescaled: true, voiLut: invalid }),
    ).toBeCloseTo(183.6, 6);
  });
});
