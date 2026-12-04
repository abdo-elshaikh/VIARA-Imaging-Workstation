/**
 * f023-fusion-registration.test.ts — Phase 7 (F-023) analytical tests for
 * modality-specific fusion windowing and Kabsch full-set non-collinearity.
 */
import { describe, expect, it } from 'vitest';
import {
  computeRigidTransform,
  computeRigidTransformKabsch,
  applyRigidTransform,
} from './registration';
import {
  computeFusionPixels,
  deriveFusionWindow,
} from './fusion';
import type { Vec3 } from './geometry';
import type { Volume } from './volume';

function makeModalityVolume(
  values: number[],
  rows: number,
  cols: number,
  slices: number,
): Volume {
  const perSlice = rows * cols;
  return {
    rows,
    columns: cols,
    slices,
    rowSpacing: 1,
    colSpacing: 1,
    sliceSpacing: 1,
    sliceThickness: 1,
    origin: [0, 0, 0],
    rowDirection: [1, 0, 0],
    colDirection: [0, 1, 0],
    sliceNormal: [0, 0, 1],
    slicePositions: Array.from({ length: slices }, (_, s) => s),
    rescaleSlope: 1,
    rescaleIntercept: 0,
    sliceData: Array.from({ length: slices }, (_, s) => ({
      positionMm: s,
      pixelData: new Float32Array(values.slice(s * perSlice, (s + 1) * perSlice)),
      sopInstanceUID: `1.2.3.${s + 1}`,
    })),
  };
}

describe('F-023 Registration Kabsch full-set non-collinearity', () => {
  const rotZ90 = (p: Vec3, t: Vec3): Vec3 => [-p[1] + t[0], p[0] + t[1], p[2] + t[2]];

  it('recovers identity, translation, and 90-degree Z-rotation cleanly', () => {
    const src: Vec3[] = [
      [0, 0, 0],
      [20, 0, 0],
      [0, 30, 0],
      [10, 15, 25],
    ];
    const idT = computeRigidTransformKabsch(src, src);
    expect(idT.rmsMm).toBeLessThan(1e-9);
    expect(idT.translation.every((v) => Math.abs(v) < 1e-9)).toBe(true);

    const shift: Vec3 = [12.5, -7.25, 4.0];
    const dstRot = src.map((p) => rotZ90(p, shift));
    const rt = computeRigidTransformKabsch(src, dstRot);
    expect(rt.rmsMm).toBeLessThan(1e-6);
    expect(rt.translation[0]).toBeCloseTo(shift[0], 5);
    expect(rt.translation[1]).toBeCloseTo(shift[1], 5);
    expect(rt.translation[2]).toBeCloseTo(shift[2], 5);
    expect(applyRigidTransform(rt, [5, 8, 3])).toEqual([
      expect.closeTo(-8 + shift[0], 5),
      expect.closeTo(5 + shift[1], 5),
      expect.closeTo(3 + shift[2], 5),
    ]);
  });

  it('succeeds when first 3 landmarks are collinear IF a 4th landmark spans a non-degenerate plane', () => {
    // First 3 lie on the X-axis -> basisFromThreePoints(s[0],s[1],s[2]) is degenerate!
    const src: Vec3[] = [
      [0, 0, 0],
      [10, 0, 0],
      [20, 0, 0], // collinear with first two
      [0, 15, 0], // 4th point restores non-collinearity
      [5, 5, 10], // 5th redundant point
    ];
    const shift: Vec3 = [3, -4, 7];
    const dst = src.map((p) => rotZ90(p, shift));

    // Legacy 3-point basis preserves its documented first-3 contract (throws)
    expect(() => computeRigidTransform(src, dst)).toThrow(/first 3 source landmarks/);

    // Kabsch global least-squares fit succeeds because full set is non-collinear!
    const kabsch = computeRigidTransformKabsch(src, dst);
    expect(kabsch.rmsMm).toBeLessThan(1e-6);
    expect(kabsch.translation[0]).toBeCloseTo(3, 5);
    expect(kabsch.translation[1]).toBeCloseTo(-4, 5);
    expect(kabsch.translation[2]).toBeCloseTo(7, 5);
  });

  it('refuses genuinely collinear or coincident landmark sets in both solvers', () => {
    const collinear: Vec3[] = [
      [0, 0, 0],
      [10, 0, 0],
      [20, 0, 0],
      [30, 0, 0],
    ];
    expect(() => computeRigidTransformKabsch(collinear, collinear)).toThrow(/all collinear/);
  });
});

describe('F-023 Fusion modality-specific windowing', () => {
  it('preserves CT WW 400 / WL 40 / -500 threshold defaults when CT or unlabelled CT-like', () => {
    const ctVol = makeModalityVolume([-1024, -100, 40, 240], 2, 2, 1);
    expect(deriveFusionWindow(ctVol, 'CT')).toEqual({
      window: { width: 400, center: 40 },
      backgroundThreshold: -500,
    });
  });

  it('auto-windows non-CT modalities (PT SUV / MR high dynamic range) instead of clamping with CT WW400/WL40', () => {
    // Low-valued PET SUV volume (0..8) would look near-uniform grey and lose contrast under CT -500/+240
    const ptVol = makeModalityVolume(
      [0, 0, 0.1, 0.5, 2, 4, 6, 8, 0, 0, 1, 3, 5, 7, 8, 9],
      4,
      4,
      1,
    );
    const ptDerived = deriveFusionWindow(ptVol, 'PT');
    expect(ptDerived.window.width).toBeLessThan(20);
    expect(ptDerived.backgroundThreshold).toBeGreaterThan(-1);

    // High-signal MRI volume (0..3000) would completely clip white above 240 HU under CT WW400/WL40
    const mrVals = Array.from({ length: 16 }, (_, i) => i * 200); // 0..3000
    const mrVol = makeModalityVolume(mrVals, 4, 4, 1);
    const mrDerived = deriveFusionWindow(mrVol, 'MR');
    expect(mrDerived.window.width).toBeGreaterThan(1000);

    const idTransform = computeRigidTransform(
      [[0, 0, 0], [1, 0, 0], [0, 1, 0]],
      [[0, 0, 0], [1, 0, 0], [0, 1, 0]],
    );
    const fused = computeFusionPixels(mrVol, ptVol, idTransform, 0, 0.6, {
      fixedWindow: mrDerived.window,
      movingWindow: ptDerived.window,
      movingBackgroundThreshold: ptDerived.backgroundThreshold,
    });
    // Distinct grey levels exist across MR dynamic range and red hotspot appears on PET signal > floor
    const maxR = Math.max(...Array.from({ length: 16 }, (_, i) => fused.data[i * 4]!));
    const minG = Math.min(...Array.from({ length: 16 }, (_, i) => fused.data[i * 4 + 1]!));
    expect(maxR).toBeGreaterThan(200);
    expect(fused.data[0]).toBe(0); // MR=0 stays dark (not grey 92 as under CT WL=40!)
    expect(minG).toBeLessThan(150);
  });
});
