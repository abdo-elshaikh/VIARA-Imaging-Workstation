/**
 * registration.test.ts — Milestone E3 unit tests for registration.ts.
 *
 * Ground truth is the pre-declared case in
 * artifacts/validation/milestone-e-tolerances.md: a rotation of 90.0
 * degrees about the Z axis + translation (5.0, -3.0, 2.0) mm applied
 * to >= 4 non-collinear points. Recovered translation within +/-0.5 mm
 * per component, recovered rotation within +/-0.5 deg, RMS <= 0.5 mm.
 * The rotation is checked against the exact 90-degree Z-rotation
 * matrix (max abs entry difference <= sin(0.5 deg)) and through
 * transformToString, which reports the Euler angles.
 *
 * The shifted-series case uses the declared shift vector from
 * datasets/generate_volume_phantom.py (+5.0, -2.0, +3.0 mm); the
 * file-level ground truth for that series (UIDs, IPPs, voxel counts)
 * is asserted by datasets/validate_volume.py against the DICOM files,
 * not hand-typed here.
 */

import { describe, expect, it } from 'vitest';
import {
  applyRigidTransform,
  checkFrameOfReference,
  computeRigidTransform,
  registrationError,
  transformToString,
  type RigidTransform,
} from './registration';
import type { Vec3 } from './geometry';

/** 90-degree rotation about Z: (x, y, z) -> (-y, x, z). */
const RZ90: number[][] = [
  [0, -1, 0],
  [1, 0, 0],
  [0, 0, 1],
];
const KNOWN_TRANSLATION: Vec3 = [5, -3, 2];

/** Five non-collinear source landmarks (patient-space mm). */
const SOURCE: Vec3[] = [
  [0, 0, 0],
  [10, 0, 0],
  [0, 10, 0],
  [0, 0, 10],
  [5, 7, 3],
];

function applyKnown(p: Vec3): Vec3 {
  return [
    -p[1] + KNOWN_TRANSLATION[0],
    p[0] + KNOWN_TRANSLATION[1],
    p[2] + KNOWN_TRANSLATION[2],
  ];
}

const TARGET: Vec3[] = SOURCE.map(applyKnown);

function maxAbsMatrixDiff(a: number[][], b: number[][]): number {
  let max = 0;
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      max = Math.max(max, Math.abs(a[i][j] - b[i][j]));
    }
  }
  return max;
}

describe('computeRigidTransform — known 90-degree Z-rotation + translation', () => {
  it('recovers translation within +/-0.5 mm/component, rotation within +/-0.5 deg, RMS <= 0.5 mm', () => {
    const t = computeRigidTransform(SOURCE, TARGET);
    expect(t.landmarkCount).toBe(5);
    for (let i = 0; i < 3; i++) {
      expect(Math.abs(t.translation[i] - KNOWN_TRANSLATION[i])).toBeLessThanOrEqual(0.5);
    }
    // +/-0.5 deg of rotation == each matrix entry within sin(0.5 deg) of exact.
    expect(maxAbsMatrixDiff(t.rotation, RZ90)).toBeLessThanOrEqual(
      Math.sin((0.5 * Math.PI) / 180),
    );
    // Proper rotation: determinant +1.
    const det =
      t.rotation[0][0] * (t.rotation[1][1] * t.rotation[2][2] - t.rotation[1][2] * t.rotation[2][1]) -
      t.rotation[0][1] * (t.rotation[1][0] * t.rotation[2][2] - t.rotation[1][2] * t.rotation[2][0]) +
      t.rotation[0][2] * (t.rotation[1][0] * t.rotation[2][1] - t.rotation[1][1] * t.rotation[2][0]);
    expect(det).toBeCloseTo(1, 6);
    expect(t.rmsMm).toBeLessThanOrEqual(0.5);
    // The recovered transform maps every source landmark onto its target.
    for (let i = 0; i < SOURCE.length; i++) {
      const mapped = applyRigidTransform(t, SOURCE[i]);
      for (let k = 0; k < 3; k++) {
        expect(Math.abs(mapped[k] - TARGET[i][k])).toBeLessThanOrEqual(0.5);
      }
    }
  });

  it('reports the recovered angles in transformToString (Z 90.0 deg)', () => {
    const t = computeRigidTransform(SOURCE, TARGET);
    const s = transformToString(t);
    expect(s).toContain('translation (5.0, -3.0, 2.0) mm');
    expect(s).toContain('X 0.0°');
    expect(s).toContain('Y 0.0°');
    expect(s).toContain('Z 90.0°');
    expect(s).toContain('RMS 0.00 mm (n=5)');
  });

  it('recovers the shifted-series translation (+5.0, -2.0, +3.0 mm, no rotation)', () => {
    // Same landmarks, moved by the declared shifted-phantom shift only.
    const shift: Vec3 = [5, -2, 3];
    const shifted: Vec3[] = SOURCE.map((p) => [
      p[0] + shift[0],
      p[1] + shift[1],
      p[2] + shift[2],
    ]);
    const t = computeRigidTransform(SOURCE, shifted);
    for (let i = 0; i < 3; i++) {
      expect(Math.abs(t.translation[i] - shift[i])).toBeLessThanOrEqual(0.5);
    }
    expect(maxAbsMatrixDiff(t.rotation, [[1, 0, 0], [0, 1, 0], [0, 0, 1]])).toBeLessThanOrEqual(
      Math.sin((0.5 * Math.PI) / 180),
    );
    expect(t.rmsMm).toBeLessThanOrEqual(0.5);
  });
});

describe('computeRigidTransform — identity and error cases', () => {
  it('identity: source == target gives zero translation, identity rotation, RMS 0', () => {
    const t = computeRigidTransform(SOURCE, [...SOURCE]);
    expect(t.translation).toEqual([0, 0, 0]);
    expect(maxAbsMatrixDiff(t.rotation, [[1, 0, 0], [0, 1, 0], [0, 0, 1]])).toBeLessThanOrEqual(1e-12);
    expect(t.rmsMm).toBe(0);
    expect(t.landmarkCount).toBe(5);
  });

  it('throws with fewer than 3 landmark pairs', () => {
    expect(() => computeRigidTransform([], [])).toThrow(/at least 3 landmark pairs/);
    expect(() =>
      computeRigidTransform(
        [
          [0, 0, 0],
          [1, 0, 0],
        ],
        [
          [0, 0, 0],
          [1, 0, 0],
        ],
      ),
    ).toThrow(/at least 3 landmark pairs/);
  });

  it('throws when source and target lengths differ', () => {
    expect(() =>
      computeRigidTransform(SOURCE, TARGET.slice(0, 4)),
    ).toThrow(/counts differ/);
  });

  it('throws on collinear first-three source landmarks', () => {
    const collinear: Vec3[] = [
      [0, 0, 0],
      [5, 0, 0],
      [10, 0, 0],
      [0, 5, 0],
    ];
    const moved: Vec3[] = collinear.map((p) => [p[0] + 1, p[1], p[2]]);
    expect(() => computeRigidTransform(collinear, moved)).toThrow(/collinear or degenerate/);
  });

  it('throws on collinear first-three target landmarks', () => {
    const moved: Vec3[] = [
      [0, 0, 0],
      [5, 0, 0],
      [10, 0, 0],
      [0, 5, 0],
      [0, 0, 5],
    ];
    expect(() => computeRigidTransform(SOURCE, moved)).toThrow(
      /target landmarks are collinear or degenerate/,
    );
  });

  it('throws on coincident / degenerate first-three landmarks', () => {
    const degenerate: Vec3[] = [
      [1, 2, 3],
      [1, 2, 3],
      [1, 2, 3],
      [0, 0, 5],
    ];
    expect(() => computeRigidTransform(degenerate, SOURCE.slice(0, 4))).toThrow(
      /collinear or degenerate/,
    );
  });

  it('throws on a non-finite landmark', () => {
    const bad: Vec3[] = [...SOURCE];
    bad[2] = [0, Number.NaN, 0];
    expect(() => computeRigidTransform(bad, TARGET)).toThrow(/not a finite/);
    const badTarget: Vec3[] = [...TARGET];
    badTarget[0] = [Number.POSITIVE_INFINITY, 0, 0];
    expect(() => computeRigidTransform(SOURCE, badTarget)).toThrow(/not a finite/);
  });
});

describe('applyRigidTransform / registrationError', () => {
  it('applies the known transform to a fresh point', () => {
    const t: RigidTransform = {
      rotation: RZ90,
      translation: KNOWN_TRANSLATION,
      rmsMm: 0,
      landmarkCount: 5,
    };
    expect(applyRigidTransform(t, [10, 0, 0])).toEqual([5, 7, 2]);
    expect(applyRigidTransform(t, [0, 0, 0])).toEqual([5, -3, 2]);
  });

  it('registrationError reports per-point residuals, RMS and max', () => {
    const t = computeRigidTransform(SOURCE, TARGET);
    const err = registrationError(t, SOURCE, TARGET);
    expect(err.perPointMm).toHaveLength(5);
    expect(err.perPointMm.every((d) => d <= 0.5)).toBe(true);
    expect(err.rmsMm).toBeLessThanOrEqual(0.5);
    expect(err.maxMm).toBeLessThanOrEqual(0.5);
    expect(err.rmsMm).toBeCloseTo(t.rmsMm, 12);
  });

  it('registrationError throws on mismatched lengths', () => {
    const t = computeRigidTransform(SOURCE, TARGET);
    expect(() => registrationError(t, SOURCE, TARGET.slice(0, 4))).toThrow(/counts differ/);
  });
});

describe('checkFrameOfReference', () => {
  const uid = '1.2.826.0.1.3680043.8.498.12345';

  it('matched: same non-empty FoR UID on both sides', () => {
    const r = checkFrameOfReference(uid, uid);
    expect(r.matched).toBe(true);
    expect(r.message).toContain('matched');
  });

  it('mismatch: different FoR UIDs are not a match, with an explicit warning', () => {
    const r = checkFrameOfReference(uid, '1.2.826.0.1.3680043.8.498.99999');
    expect(r.matched).toBe(false);
    expect(r.message).toMatch(/mismatch/i);
    expect(r.message).toMatch(/do not treat as aligned/i);
  });

  it('missing on the source side is NOT a match', () => {
    for (const missing of [null, '', '   ']) {
      const r = checkFrameOfReference(missing, uid);
      expect(r.matched).toBe(false);
      expect(r.message).toMatch(/missing on source/i);
    }
  });

  it('missing on the target side is NOT a match', () => {
    for (const missing of [null, '', '   ']) {
      const r = checkFrameOfReference(uid, missing);
      expect(r.matched).toBe(false);
      expect(r.message).toMatch(/missing on target/i);
    }
  });

  it('missing on both sides is NOT a match', () => {
    const r = checkFrameOfReference(null, null);
    expect(r.matched).toBe(false);
    expect(r.message).toMatch(/missing on both/i);
  });
});

describe('computeRigidTransform — Wave 2 A3-09 noisy / over-determined landmarks', () => {
  // The fit is anchored on the FIRST pair (translation) and the
  // orthonormal basis of the first three (not a Kabsch least-squares
  // fit): when the first three pairs are rigid-consistent their
  // residuals are ~0 and the RMS is carried by the remaining pairs;
  // when noise corrupts the first three, their mutual distances
  // change and a rigid transform cannot reproduce them, so their
  // residuals are bounded by the noise scale instead of zero. These
  // tests pin that semantics (also documented next to the RMS in
  // RegistrationPanel) and bound the recovered error.
  const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

  it('4 exact landmarks: first three residuals are 0 and the 4th is exact too (RMS 0)', () => {
    const source: Vec3[] = [
      [0, 0, 0],
      [10, 0, 0],
      [0, 10, 0],
      [0, 0, 10],
    ];
    const target = source.map(applyKnown);
    const t = computeRigidTransform(source, target);
    const err = registrationError(t, source, target);
    expect(err.perPointMm.slice(0, 3).every((r) => r < 1e-9)).toBe(true);
    expect(err.perPointMm[3]).toBeLessThan(1e-9);
    expect(err.rmsMm).toBeLessThan(1e-9);
    expect(t.rmsMm).toBeLessThan(1e-9);
  });

  it('5 landmarks, noise only on the 4th/5th pair: first three stay exact, RMS is carried by the rest', () => {
    const source: Vec3[] = [
      [0, 0, 0],
      [10, 0, 0],
      [0, 10, 0],
      [0, 0, 10],
      [5, 7, 3],
    ];
    const noise: Vec3[] = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
      [0.3, -0.2, 0.1],
      [-0.2, 0.1, 0.4],
    ];
    const target = source.map((p, i) => add(applyKnown(p), noise[i]!));
    const t = computeRigidTransform(source, target);
    const err = registrationError(t, source, target);
    // First three pairs are fitted exactly by construction.
    expect(err.perPointMm.slice(0, 3).every((r) => r < 1e-9)).toBe(true);
    // The noisy pairs carry the whole residual: RMS^2 = (r4^2 + r5^2) / 5.
    const expectedRms = Math.sqrt(
      (err.perPointMm[3]! ** 2 + err.perPointMm[4]! ** 2) / 5,
    );
    expect(err.rmsMm).toBeCloseTo(expectedRms, 9);
    expect(err.perPointMm[3]!).toBeGreaterThan(0);
    expect(err.perPointMm[4]!).toBeGreaterThan(0);
    // The recovered translation stays within ~1 mm of the truth.
    for (let i = 0; i < 3; i++) {
      expect(Math.abs(t.translation[i]! - KNOWN_TRANSLATION[i]!)).toBeLessThan(1);
    }
  });

  it('5 landmarks, noise on ALL pairs: bounded error, translation within ~1 mm, RMS at noise scale', () => {
    const source: Vec3[] = [
      [0, 0, 0],
      [10, 0, 0],
      [0, 10, 0],
      [0, 0, 10],
      [5, 7, 3],
    ];
    const noise: Vec3[] = [
      [0.2, -0.1, 0.05],
      [-0.15, 0.25, -0.1],
      [0.1, 0.05, -0.2],
      [0.3, -0.2, 0.1],
      [-0.2, 0.1, 0.4],
    ];
    const target = source.map((p, i) => add(applyKnown(p), noise[i]!));
    const t = computeRigidTransform(source, target);
    const err = registrationError(t, source, target);
    // The fit is anchored on the FIRST pair (translation) and the
    // orthonormal basis of the first three — so the first pair is
    // exact, but pairs 2-3 are exact only when the first three are
    // rigid-consistent. Noise in the first three changes their
    // mutual distances, which a rigid transform cannot reproduce:
    // those residuals are bounded by the noise scale, not zero.
    expect(err.perPointMm[0]).toBeLessThan(1e-9);
    expect(err.perPointMm[1]!).toBeLessThan(1.0);
    expect(err.perPointMm[2]!).toBeLessThan(1.0);
    // The remaining pairs bound the error: RMS stays at noise scale.
    expect(err.rmsMm).toBeGreaterThan(0);
    expect(err.rmsMm).toBeLessThan(1.0);
    expect(err.maxMm).toBeLessThan(1.5);
    for (let i = 0; i < 3; i++) {
      expect(Math.abs(t.translation[i]! - KNOWN_TRANSLATION[i]!)).toBeLessThan(1);
    }
  });
});
