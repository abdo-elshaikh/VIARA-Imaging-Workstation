/**
 * mpr.test.ts — Milestone D2–D4 unit tests for lib/mpr.ts.
 *
 * Ground truth is the same analytic sphere phantom as volume.test.ts
 * (24 slices, 64x64, 1.0 mm spacing, sphere centre (0,0,0) mm radius
 * 10 mm HU 100 on HU -1024, 4169 voxels). The cross-check tests (D4)
 * assert computeProjection values the Cornerstone blend modes must
 * agree with: a MIP over a slab shows the maximum HU in that slab,
 * MinIP the minimum, AvgIP the mean.
 */

import { describe, expect, it } from 'vitest';
import {
  acquisitionTilt,
  ACQUISITION_TILT_WARNING_DEGREES,
  blendModeName,
  clampSlabThickness,
  collapseCoordinateMm,
  defaultCrosshairPoint,
  formatPatientPoint,
  mprOrientationLabels,
  mprPointForPlaneIndex,
  mprSampleForPoint,
  mprWorldDistanceMm,
  planeCount,
  planeExtentMm,
  planeSpacingMm,
  projectionLabel,
  slabBoundsForPlane,
  volumeIdForSeries,
  volumeVoxelCount,
  DEFAULT_SLAB_THICKNESS_MM,
  MIN_SLAB_THICKNESS_MM,
  MPR_PLANES,
} from './mpr';
import {
  buildVolume,
  computeProjection,
  mprPlaneIndex,
  sampleMprPoint,
  type Volume,
  type VolumeImageInput,
} from './volume';
import type { ImageGeometry, Vec3 } from './geometry';

const ROWS = 64;
const COLS = 64;
const SLICES = 24;
const ORIGIN: Vec3 = [-32, -32, -12];
const IOP: [Vec3, Vec3] = [
  [1, 0, 0],
  [0, 1, 0],
];

function makeSphereImages(): VolumeImageInput[] {
  const images: VolumeImageInput[] = [];
  for (let k = 0; k < SLICES; k++) {
    const z = ORIGIN[2] + k;
    const data = new Float32Array(ROWS * COLS).fill(-1024);
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        if ((r - 32) ** 2 + (c - 32) ** 2 + z ** 2 <= 100) {
          data[r * COLS + c] = 100;
        }
      }
    }
    const geometry: ImageGeometry = {
      imagePositionPatient: [ORIGIN[0], ORIGIN[1], z],
      imageOrientationPatient: IOP,
      pixelSpacing: [1, 1],
      rows: ROWS,
      columns: COLS,
    };
    images.push({
      geometry,
      rows: ROWS,
      columns: COLS,
      pixelData: data,
      sopInstanceUID: `1.2.3.sphere.${k}`,
      rescaleSlope: 1,
      rescaleIntercept: -1024,
    });
  }
  return images;
}

function makeVolume(): Volume {
  return buildVolume(makeSphereImages());
}

describe('mpr ids / volume id', () => {
  it('uses one tool group id for all MPR planes (planes listed)', () => {
    expect(MPR_PLANES).toEqual(['axial', 'coronal', 'sagittal']);
  });

  it('volumeIdForSeries uses the streaming-loader scheme and sanitises', () => {
    expect(volumeIdForSeries('1.2.840.1', '1.2.840.2')).toBe(
      'cornerstoneStreamingImageVolumeLoader:viara-1.2.840.1-1.2.840.2',
    );
    expect(volumeIdForSeries('a b/c', 'd?e')).toBe(
      'cornerstoneStreamingImageVolumeLoader:viara-a-b-c-d-e',
    );
  });
});

describe('plane geometry', () => {
  it('plane counts and spacing match the phantom', () => {
    const v = makeVolume();
    expect(planeCount(v, 'axial')).toBe(24);
    expect(planeCount(v, 'coronal')).toBe(64);
    expect(planeCount(v, 'sagittal')).toBe(64);
    expect(planeSpacingMm(v, 'axial')).toBe(1.0);
    expect(planeSpacingMm(v, 'coronal')).toBe(1.0);
    expect(planeSpacingMm(v, 'sagittal')).toBe(1.0);
    expect(planeExtentMm(v, 'axial')).toBe(24);
    expect(planeExtentMm(v, 'coronal')).toBe(64);
    expect(volumeVoxelCount(v)).toBe(64 * 64 * 24);
  });

  it('default crosshair is the sphere centre (0,0,0)', () => {
    expect(defaultCrosshairPoint(makeVolume())).toEqual([0, 0, 0]);
  });

  it('mprPointForPlaneIndex inverts sampleMprPoint on every plane', () => {
    const v = makeVolume();
    const cases = [
      { plane: 'axial' as const, index: 12, row: 32, col: 32 },
      { plane: 'axial' as const, index: 0, row: 10, col: 20 },
      { plane: 'coronal' as const, index: 32, row: 12, col: 32 },
      { plane: 'coronal' as const, index: 5, row: 20, col: 40 },
      { plane: 'sagittal' as const, index: 32, row: 12, col: 32 },
      { plane: 'sagittal' as const, index: 60, row: 3, col: 7 },
    ];
    for (const c of cases) {
      const point = mprPointForPlaneIndex(v, c.plane, c.index, c.row, c.col);
      expect(sampleMprPoint(v, c.plane, point)).toEqual({
        plane: c.plane,
        planeIndex: c.index,
        row: c.row,
        col: c.col,
      });
      expect(mprPlaneIndex(v, c.plane, point)).toBe(c.index);
      expect(mprSampleForPoint(v, c.plane, point)).toEqual({
        planeIndex: c.index,
        row: c.row,
        col: c.col,
      });
    }
  });

  it('collapse coordinates match the computeProjection slab scale', () => {
    const v = makeVolume();
    // Axial collapse axis is +Z: dot((0,0,0), N) = 0; slice k sits at -12 + k.
    expect(collapseCoordinateMm(v, 'axial', [0, 0, 0])).toBe(0);
    expect(collapseCoordinateMm(v, 'axial', [0, 0, -12])).toBe(-12);
    expect(collapseCoordinateMm(v, 'coronal', [0, -32, 0])).toBe(-32);
    expect(collapseCoordinateMm(v, 'sagittal', [-32, 0, 0])).toBe(-32);
  });
});

describe('slab bounds', () => {
  it('10 mm slab centred on the sphere centre spans [-5, +5] with 11 planes', () => {
    const v = makeVolume();
    const b = slabBoundsForPlane(v, 'axial', [0, 0, 0], 10);
    expect(b.startMm).toBe(-5);
    expect(b.endMm).toBe(5);
    expect(b.includedCount).toBe(11);
  });

  it('a 0.05 mm slab between two slice centres widens to include one plane', () => {
    const v = makeVolume();
    const b = slabBoundsForPlane(v, 'axial', [0, 0, 0.5], 0.05);
    expect(b.includedCount).toBe(1);
    expect(b.startMm).toBeLessThanOrEqual(0);
    expect(b.endMm).toBeGreaterThanOrEqual(0);
  });

  it('a full-extent slab includes every plane (B-11/GEO-04 regression)', () => {
    const v = makeVolume();
    // The extent is n·spacing (24 mm axial), so a 24 mm slab centred
    // on the sphere centre must include all 24 slice centres — the
    // old (n−1)·spacing extent clamped it to 23 mm / 23 planes and
    // dropped the z=−12 edge slice, reading AvgIP 2.3 HU instead of
    // the ground-truth −40.5 HU at the centre pixel.
    const b = slabBoundsForPlane(v, 'axial', [0, 0, 0], planeExtentMm(v, 'axial'));
    expect(b.includedCount).toBe(24);
    expect(b.startMm).toBe(-12);
    expect(b.endMm).toBe(12);
    const avg = computeProjection(v, 'axial', b.startMm, b.endMm, 'avgip');
    expect(avg.includedIndices).toHaveLength(24);
    expect(avg.values[32 * COLS + 32]).toBeCloseTo(-40.5, 1);
    const mip = computeProjection(v, 'axial', b.startMm, b.endMm, 'mip');
    expect(mip.values[32 * COLS + 32]).toBe(100);
    const minip = computeProjection(v, 'axial', b.startMm, b.endMm, 'minip');
    expect(minip.values[32 * COLS + 32]).toBe(-1024);
  });

  it('clampSlabThickness enforces the 0.05 mm floor', () => {
    expect(clampSlabThickness(0, 23)).toBe(MIN_SLAB_THICKNESS_MM);
    expect(clampSlabThickness(-3, 23)).toBe(MIN_SLAB_THICKNESS_MM);
    expect(clampSlabThickness(100, 23)).toBe(23);
    expect(clampSlabThickness(10, 23)).toBe(10);
    expect(clampSlabThickness(NaN, 23)).toBe(DEFAULT_SLAB_THICKNESS_MM);
  });
});

describe('labels and blend modes', () => {
  it('orientation labels are anatomical for the world-space planes', () => {
    expect(mprOrientationLabels('axial')).toEqual({
      top: 'A',
      bottom: 'P',
      left: 'R',
      right: 'L',
    });
    expect(mprOrientationLabels('coronal')).toEqual({
      top: 'H',
      bottom: 'F',
      left: 'R',
      right: 'L',
    });
    expect(mprOrientationLabels('sagittal')).toEqual({
      top: 'H',
      bottom: 'F',
      left: 'A',
      right: 'P',
    });
  });

  it('projection labels never present a projection as a native slice', () => {
    expect(projectionLabel('slice', 10)).toBe('Native slice');
    expect(projectionLabel('mip', 10)).toBe('MIP — 10 mm slab');
    expect(projectionLabel('minip', 5)).toBe('MinIP — 5 mm slab');
    expect(projectionLabel('avgip', 20)).toBe('AvgIP — 20 mm slab');
  });

  it('blend mode names map to the Cornerstone BlendModes enum names', () => {
    expect(blendModeName('slice')).toBe('COMPOSITE');
    expect(blendModeName('mip')).toBe('MAXIMUM_INTENSITY_BLEND');
    expect(blendModeName('minip')).toBe('MINIMUM_INTENSITY_BLEND');
    expect(blendModeName('avgip')).toBe('AVERAGE_INTENSITY_BLEND');
  });

  it('formatPatientPoint prints LPS mm, null as a dash', () => {
    expect(formatPatientPoint([0, 0, 0])).toBe('x=0.0, y=0.0, z=0.0 mm (LPS)');
    expect(formatPatientPoint([1.25, -2.5, 10])).toBe(
      'x=1.3, y=-2.5, z=10.0 mm (LPS)',
    );
    expect(formatPatientPoint(null)).toBe('—');
  });
});

describe('D4 cross-check — computeProjection values the renderer must show', () => {
  it('MIP over the full axial slab is 100 HU at the centre, -1024 at the corner', () => {
    const v = makeVolume();
    const { startMm, endMm } = slabBoundsForPlane(v, 'axial', [0, 0, 0], 23);
    const p = computeProjection(v, 'axial', startMm, endMm, 'mip');
    expect(p.values[32 * COLS + 32]).toBe(100);
    expect(p.values[0]).toBe(-1024);
  });

  it('MIP over the 10 mm slab centred on the sphere is 100 HU at the centre', () => {
    const v = makeVolume();
    const { startMm, endMm } = slabBoundsForPlane(v, 'axial', [0, 0, 0], 10);
    const p = computeProjection(v, 'axial', startMm, endMm, 'mip');
    expect(p.includedIndices).toHaveLength(11);
    expect(p.values[32 * COLS + 32]).toBe(100);
    // 10 mm off centre the slab still cuts the sphere (r=10 at z=0).
    expect(p.values[32 * COLS + 42]).toBe(100);
    // 11 mm off centre the slab misses the sphere entirely.
    expect(p.values[32 * COLS + 43]).toBe(-1024);
  });

  it('MinIP over the 10 mm slab at the centre is 100 HU (slab is inside the sphere)', () => {
    const v = makeVolume();
    const { startMm, endMm } = slabBoundsForPlane(v, 'axial', [0, 0, 0], 10);
    const p = computeProjection(v, 'axial', startMm, endMm, 'minip');
    // All 11 slices in the slab are inside the sphere at (32,32).
    expect(p.values[32 * COLS + 32]).toBe(100);
  });

  it('MinIP over a 1 mm slab outside the sphere is -1024 HU at the centre', () => {
    const v = makeVolume();
    const { startMm, endMm } = slabBoundsForPlane(v, 'axial', [0, 0, 11], 1);
    const p = computeProjection(v, 'axial', startMm, endMm, 'minip');
    expect(p.includedIndices).toEqual([23]);
    expect(p.values[32 * COLS + 32]).toBe(-1024);
  });

  it('AvgIP over the 10 mm slab at the centre is the slab mean', () => {
    const v = makeVolume();
    const { startMm, endMm } = slabBoundsForPlane(v, 'axial', [0, 0, 0], 10);
    const p = computeProjection(v, 'axial', startMm, endMm, 'avgip');
    // Centre column: 11 slices, all inside the sphere at (32,32) -> 100.
    expect(p.values[32 * COLS + 32]).toBeCloseTo(100, 6);
  });

  it('coronal MIP over the full row slab is 100 HU at (slice 12, col 32)', () => {
    const v = makeVolume();
    const { startMm, endMm } = slabBoundsForPlane(v, 'coronal', [0, 0, 0], 63);
    const p = computeProjection(v, 'coronal', startMm, endMm, 'mip');
    expect(p.values[12 * COLS + 32]).toBe(100);
  });
});

describe('Wave 1 — A3-06 acquisition tilt vs the world axes', () => {
  it('an axial acquisition is 0° from axial and not tilted', () => {
    const t = acquisitionTilt([0, 0, 1]);
    expect(t.degrees).toBeCloseTo(0, 9);
    expect(t.nearestPlane).toBe('axial');
    expect(t.tilted).toBe(false);
  });

  it('a 20° gantry tilt is tilted, nearest axial, ~20° (the tilted fixture)', () => {
    // The W3 tilted fixture's slice normal: IOP row [1,0,0], column
    // [0, cos20°, sin20°] -> normal [0, -sin20°, cos20°].
    const rad = (20 * Math.PI) / 180;
    const t = acquisitionTilt([0, -Math.sin(rad), Math.cos(rad)]);
    expect(t.degrees).toBeCloseTo(20, 9);
    expect(t.nearestPlane).toBe('axial');
    expect(t.tilted).toBe(true);
  });

  it('a coronal acquisition is nearest coronal', () => {
    const t = acquisitionTilt([0, 1, 0]);
    expect(t.degrees).toBeCloseTo(0, 9);
    expect(t.nearestPlane).toBe('coronal');
    expect(t.tilted).toBe(false);
  });

  it('a sagittal acquisition is nearest sagittal', () => {
    const t = acquisitionTilt([1, 0, 0]);
    expect(t.degrees).toBeCloseTo(0, 9);
    expect(t.nearestPlane).toBe('sagittal');
    expect(t.tilted).toBe(false);
  });

  it('the normal sign is arbitrary: -Z is axial, not tilted', () => {
    const t = acquisitionTilt([0, 0, -1]);
    expect(t.degrees).toBeCloseTo(0, 9);
    expect(t.nearestPlane).toBe('axial');
    expect(t.tilted).toBe(false);
  });

  it('a 4° tilt is below the warning threshold, a 6° tilt is above it', () => {
    expect(ACQUISITION_TILT_WARNING_DEGREES).toBe(5);
    const small = acquisitionTilt([0, -Math.sin((4 * Math.PI) / 180), Math.cos((4 * Math.PI) / 180)]);
    expect(small.tilted).toBe(false);
    const big = acquisitionTilt([0, -Math.sin((6 * Math.PI) / 180), Math.cos((6 * Math.PI) / 180)]);
    expect(big.tilted).toBe(true);
  });

  it('a zero / non-finite normal reports 0° (not tilted) rather than inventing a warning', () => {
    expect(acquisitionTilt([0, 0, 0]).tilted).toBe(false);
    expect(acquisitionTilt([NaN, 0, 1]).tilted).toBe(false);
  });
});

describe('mprWorldDistanceMm (Phase 3 §11 — MPR-plane measurements)', () => {
  it('is the exact Euclidean distance between two world points', () => {
    // 3-4-5 triangle in the axial plane, plus a z component.
    expect(mprWorldDistanceMm([0, 0, 0], [3, 4, 0])).toBeCloseTo(5, 12);
    expect(mprWorldDistanceMm([1, 2, 3], [1, 2, 13])).toBeCloseTo(10, 12);
    expect(mprWorldDistanceMm([-10, 0, 0], [10, 0, 0])).toBeCloseTo(20, 12);
    expect(mprWorldDistanceMm([0, 0, 0], [0, 0, 0])).toBe(0);
  });
});
