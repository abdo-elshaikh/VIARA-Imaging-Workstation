/**
 * fusion.test.ts — Wave 2 A3-07 pixel ground-truth check for fusion.
 *
 * Fusion had no pixel ground-truth check: the fused image was only
 * eyeballed. These tests assert fused pixels against an
 * independently computed expectation: two analytic sphere volumes
 * with a KNOWN rigid shift, so the red (moving-image) centroid in
 * the fused slice must land at a known pixel — and a transform with
 * the shift applied in the WRONG direction must land somewhere else.
 *
 * Geometry (all 1.0 mm, 64x64, 24 slices):
 * - fixed volume: 10 mm sphere at patient (0, 0, 0), origin
 *   [-32, -32, -12], HU 100 on HU -1024.
 * - moving volume: the same sphere at patient (5, -2, 3), origin
 *   [-27, -34, -9] (so the sphere is still at image (32, 32) in its
 *   own slices, on slice z = 3).
 * With the identity transform, the moving sphere appears in fixed
 * space at (5, -2, 3): on fixed axial slice z = 3 (index 15) its
 * centre is at row 30, col 37. With the correcting transform
 * (translation (-5, 2, -3)) it appears at (0, 0, 0): on fixed axial
 * slice z = 0 (index 12) its centre is at row 32, col 32.
 */
import { describe, expect, it } from 'vitest';
import { buildVolume, type Volume, type VolumeImageInput } from './volume';
import { computeFusionPixels, fusionRedCentroid } from './fusion';
import type { RigidTransform } from './registration';
import type { Vec3 } from './geometry';

const ROWS = 64;
const COLS = 64;
const SLICES = 24;
const SPACING = 1.0;
const IOP: [Vec3, Vec3] = [
  [1, 0, 0],
  [0, 1, 0],
];
const BACKGROUND_HU = -1024;
const SPHERE_HU = 100;
const SPHERE_RADIUS_MM = 10;

function makeSphereVolume(origin: Vec3, centre: Vec3): Volume {
  const images: VolumeImageInput[] = [];
  for (let k = 0; k < SLICES; k++) {
    const z = origin[2] + k * SPACING;
    const data = new Float32Array(ROWS * COLS).fill(BACKGROUND_HU);
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        // Patient point of this voxel: origin + col * rowDir + row * colDir.
        const px = origin[0] + c * SPACING;
        const py = origin[1] + r * SPACING;
        const pz = z;
        const d2 =
          (px - centre[0]) ** 2 + (py - centre[1]) ** 2 + (pz - centre[2]) ** 2;
        if (d2 <= SPHERE_RADIUS_MM ** 2) data[r * COLS + c] = SPHERE_HU;
      }
    }
    images.push({
      geometry: {
        imagePositionPatient: [origin[0], origin[1], z],
        imageOrientationPatient: IOP,
        pixelSpacing: [SPACING, SPACING],
        rows: ROWS,
        columns: COLS,
      },
      rows: ROWS,
      columns: COLS,
      pixelData: data,
      sopInstanceUID: `1.2.3.fusion.${origin[0]}.${k}`,
      rescaleSlope: 1,
      rescaleIntercept: -1024,
    });
  }
  return buildVolume(images);
}

const IDENTITY: RigidTransform = {
  rotation: [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
  translation: [0, 0, 0],
  rmsMm: 0,
  landmarkCount: 0,
};

describe('computeFusionPixels — A3-07 pixel ground truth', () => {
  it('identity transform: the moving sphere lands at its known shifted position', () => {
    const fixed = makeSphereVolume([-32, -32, -12], [0, 0, 0]);
    const moving = makeSphereVolume([-27, -34, -9], [5, -2, 3]);
    // Fixed axial slice z = 3 is index 15 (z = -12 + 15).
    const pixels = computeFusionPixels(fixed, moving, IDENTITY, 15, 1);
    const { count, cx, cy } = fusionRedCentroid(pixels);
    // The moving sphere cross-section at its centre is a disk of
    // radius 10 mm (~314 px); allow a wide band for the blend edge.
    expect(count).toBeGreaterThan(200);
    expect(count).toBeLessThan(400);
    // Centre patient (5, -2) -> row (-2 + 32) = 30, col (5 + 32) = 37.
    expect(cx).not.toBeNull();
    expect(cy).not.toBeNull();
    expect(cx!).toBeCloseTo(37, 0);
    expect(cy!).toBeCloseTo(30, 0);
  });

  it('correcting transform: the moving sphere is registered onto the fixed sphere', () => {
    const fixed = makeSphereVolume([-32, -32, -12], [0, 0, 0]);
    const moving = makeSphereVolume([-27, -34, -9], [5, -2, 3]);
    const correcting: RigidTransform = {
      ...IDENTITY,
      translation: [-5, 2, -3],
    };
    // Fixed axial slice z = 0 is index 12.
    const pixels = computeFusionPixels(fixed, moving, correcting, 12, 1);
    const { count, cx, cy } = fusionRedCentroid(pixels);
    expect(count).toBeGreaterThan(200);
    expect(cx).not.toBeNull();
    expect(cy).not.toBeNull();
    expect(cx!).toBeCloseTo(32, 0);
    expect(cy!).toBeCloseTo(32, 0);
  });

  it('a transform with the shift in the wrong direction lands elsewhere (the check can fail)', () => {
    const fixed = makeSphereVolume([-32, -32, -12], [0, 0, 0]);
    const moving = makeSphereVolume([-27, -34, -9], [5, -2, 3]);
    const wrong: RigidTransform = {
      ...IDENTITY,
      translation: [5, -2, 3],
    };
    // Wrong direction puts the sphere at (10, -4, 6): slice z = 6
    // (index 18), centre row 28, col 42 — NOT (32, 32).
    const pixels = computeFusionPixels(fixed, moving, wrong, 18, 1);
    const { cx, cy } = fusionRedCentroid(pixels);
    expect(cx).not.toBeNull();
    expect(cy).not.toBeNull();
    expect(cx!).toBeCloseTo(42, 0);
    expect(cy!).toBeCloseTo(28, 0);
    // And it must NOT coincide with the registered position.
    expect(Math.abs(cx! - 32) + Math.abs(cy! - 32)).toBeGreaterThan(5);
  });

  it('blend 0 shows no red (moving image contributes nothing)', () => {
    const fixed = makeSphereVolume([-32, -32, -12], [0, 0, 0]);
    const moving = makeSphereVolume([-27, -34, -9], [5, -2, 3]);
    const pixels = computeFusionPixels(fixed, moving, IDENTITY, 15, 0);
    const { count } = fusionRedCentroid(pixels);
    expect(count).toBe(0);
  });
});
