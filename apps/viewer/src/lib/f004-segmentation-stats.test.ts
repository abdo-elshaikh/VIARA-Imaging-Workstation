import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPaddingMask } from './storedPixelRegistry';
import { segmentStats, segmentStatsWithGeometry } from './segmentation';
import type { Volume } from './volume';

function packBits(bits: number[]): Uint8Array {
  const out = new Uint8Array(Math.ceil(bits.length / 8));
  for (let i = 0; i < bits.length; i++) {
    if (bits[i] === 1) out[i >>> 3]! |= 1 << (i & 7);
  }
  return out;
}

function makeStatsVolume(
  slicesPixels: number[][],
  slicesPadBits: number[][],
  spacing: [number, number, number] = [1, 1, 1],
): Volume {
  const rows = 1;
  const columns = slicesPixels[0]!.length;
  return {
    rows,
    columns,
    slices: slicesPixels.length,
    rowSpacing: spacing[0],
    colSpacing: spacing[1],
    sliceSpacing: spacing[2],
    sliceThickness: spacing[2],
    origin: [0, 0, 0],
    rowDirection: [1, 0, 0],
    colDirection: [0, 1, 0],
    sliceNormal: [0, 0, 1],
    slicePositions: slicesPixels.map((_, s) => s * spacing[2]),
    sliceData: slicesPixels.map((px, s) => ({
      positionMm: s * spacing[2],
      pixelData: Float32Array.from(px),
      paddingMask: packBits(slicesPadBits[s]!),
    })),
    rescaleSlope: 1,
    rescaleIntercept: 0,
  };
}

describe('F-004 — Padding-safe segmentation statistics verified against NumPy oracle', () => {
  const oraclePath = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../../../VIARA_INDEPENDENT_AUDIT/15-remediation/wave2/oracles/validate_seg_stats.py',
  );
  const oracle = JSON.parse(execFileSync('python', [oraclePath], { encoding: 'utf8' })) as Record<
    string,
    {
      voxelCount: number;
      maskVoxelCount: number;
      excludedPaddingCount: number;
      volumeMm3: number;
      maskVolumeMm3: number;
      mean: number | null;
      min: number | null;
      max: number | null;
      stddev: number | null;
    }
  >;

  it('reproduces and fixes exact [100, 120] valid + [-1024, -1024] padding -> stddev 10.0 HU (not ~1134.04 HU)', () => {
    const vol = makeStatsVolume([[100, 120, -1024, -1024]], [[0, 0, 1, 1]]);
    const mask = new Uint8Array([1, 1, 1, 1]);
    const stats = segmentStatsWithGeometry(mask, vol);
    const plain = segmentStats(mask, vol);
    const exp = oracle.primary_padding_bug_fixture!;

    expect(plain.stddev).toBeCloseTo(exp.stddev!, 9);
    expect(plain.mean).toBeCloseTo(exp.mean!, 9);
    expect(plain.voxelCount).toBe(exp.voxelCount);

    expect(stats.voxelCount).toBe(exp.voxelCount);
    expect(stats.mean).toBeCloseTo(exp.mean!, 9);
    expect(stats.min).toBeCloseTo(exp.min!, 9);
    expect(stats.max).toBeCloseTo(exp.max!, 9);
    expect(stats.stddev).toBeCloseTo(exp.stddev!, 9);
    expect(stats.maskVoxelCount).toBe(exp.maskVoxelCount);
    expect(stats.excludedPaddingCount).toBe(exp.excludedPaddingCount);
    expect(stats.volumeMm3).toBeCloseTo(exp.volumeMm3, 9);
    expect(stats.maskVolumeMm3).toBeCloseTo(exp.maskVolumeMm3, 9);
  });

  it('handles all-padding, empty mask, and single valid voxel consistently', () => {
    const allPad = segmentStatsWithGeometry(
      new Uint8Array([1, 1, 0, 0]),
      makeStatsVolume([[-1024, -1024, 50, 60]], [[1, 1, 0, 0]]),
    );
    expect(allPad.voxelCount).toBe(0);
    expect(allPad.maskVoxelCount).toBe(2);
    expect(allPad.excludedPaddingCount).toBe(2);
    expect(allPad.volumeMm3).toBe(0);
    expect(allPad.maskVolumeMm3).toBe(2);
    expect(allPad.mean).toBeNull();
    expect(allPad.stddev).toBeNull();

    const empty = segmentStatsWithGeometry(
      new Uint8Array([0, 0, 0, 0]),
      makeStatsVolume([[100, 200, 300, 400]], [[0, 0, 0, 0]]),
    );
    expect(empty.voxelCount).toBe(0);
    expect(empty.maskVoxelCount).toBe(0);
    expect(empty.mean).toBeNull();

    const single = segmentStatsWithGeometry(
      new Uint8Array([1, 1, 1, 0]),
      makeStatsVolume([[42, -3000, -3000, -3000]], [[0, 1, 1, 0]]),
    );
    expect(single.voxelCount).toBe(1);
    expect(single.maskVoxelCount).toBe(3);
    expect(single.excludedPaddingCount).toBe(2);
    expect(single.mean).toBe(42);
    expect(single.stddev).toBe(0);
  });

  it('matches NumPy on multi-slice mixed signed anisotropic and large intensities, and skips non-finite voxels', () => {
    const volAniso = makeStatsVolume(
      [
        [-50, 0, 50, -2048],
        [100, 200, -2048, 300],
      ],
      [
        [0, 0, 0, 1],
        [0, 0, 1, 0],
      ],
      [0.5, 0.75, 2.5],
    );
    const statsAniso = segmentStatsWithGeometry(new Uint8Array([1, 1, 1, 1, 1, 1, 1, 0]), volAniso);
    const expAniso = oracle.mixed_signed_anisotropic!;
    expect(statsAniso.voxelCount).toBe(expAniso.voxelCount);
    expect(statsAniso.maskVoxelCount).toBe(expAniso.maskVoxelCount);
    expect(statsAniso.excludedPaddingCount).toBe(expAniso.excludedPaddingCount);
    expect(statsAniso.mean).toBeCloseTo(expAniso.mean!, 6);
    expect(statsAniso.stddev).toBeCloseTo(expAniso.stddev!, 6);
    expect(statsAniso.volumeMm3).toBeCloseTo(expAniso.volumeMm3, 6);
    expect(statsAniso.maskVolumeMm3).toBeCloseTo(expAniso.maskVolumeMm3, 6);

    const volLarge = makeStatsVolume([[1_000_000, 1_000_020, -500_000, 1_000_010]], [[0, 0, 1, 0]]);
    const statsLarge = segmentStats(new Uint8Array([1, 1, 1, 1]), volLarge);
    const expLarge = oracle.large_intensity_values!;
    expect(statsLarge.mean).toBeCloseTo(expLarge.mean!, 5);
    expect(statsLarge.stddev).toBeCloseTo(expLarge.stddev!, 4);

    // Non-finite voxel must not poison mean or stddev
    const volNaN = makeStatsVolume([[100, Number.NaN, 120, -1024]], [[0, 0, 0, 1]]);
    const statsNaN = segmentStats(new Uint8Array([1, 1, 1, 1]), volNaN);
    expect(statsNaN.voxelCount).toBe(2);
    expect(statsNaN.mean).toBeCloseTo(110, 9);
    expect(statsNaN.stddev).toBeCloseTo(10, 9);

    // Pixel Padding Range Limit [paddingValue=-2048 .. rangeLimit=-1024]
    const storedForRange = new Int16Array([-2048, -1500, -1024, 100, 120]);
    const rangePadMask = buildPaddingMask(storedForRange, { paddingValue: -2048, rangeLimit: -1024 });
    const volRange = makeStatsVolume([[-2048, -1500, -1024, 100, 120]], [[0, 0, 0, 0, 0]]);
    volRange.sliceData[0]!.paddingMask = rangePadMask;
    const statsRange = segmentStatsWithGeometry(new Uint8Array([1, 1, 1, 1, 1]), volRange);
    expect(statsRange.voxelCount).toBe(2);
    expect(statsRange.maskVoxelCount).toBe(5);
    expect(statsRange.excludedPaddingCount).toBe(3);
    expect(statsRange.mean).toBeCloseTo(110, 9);
    expect(statsRange.stddev).toBeCloseTo(10, 9);
  });
});
