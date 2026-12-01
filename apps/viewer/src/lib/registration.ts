/**
 * registration.ts — rigid registration core for the VIARA viewer (Milestone E3).
 *
 * Pure functions only: no Cornerstone imports, no DOM, no I/O.
 * All coordinates are patient-space millimetres (DICOM LPS), as produced
 * by geometry.ts (`pixelToPatient` / `volumeCoordinates`).
 *
 * Method — 3-point orthonormal-basis construction
 * -----------------------------------------------
 * `computeRigidTransform` builds an orthonormal basis from the FIRST
 * THREE landmarks of each set and takes the rotation that maps the
 * source basis onto the target basis:
 *
 *   e1 = normalize(s1 - s0)
 *   e2 = normalize((s2 - s0) - dot(s2 - s0, e1) * e1)
 *   e3 = e1 x e2            (right-handed by construction)
 *   R  = [t_e1 t_e2 t_e3] . [s_e1 s_e2 s_e3]^T
 *   t  = t0 - R . s0
 *
 * The RMS residual is then computed over ALL landmark pairs, so a
 * transform fitted from the first three points is still scored against
 * every pair the caller supplied.
 *
 * Limitation (deliberate, pre-declared): this is NOT a full Kabsch /
 * SVD least-squares fit over all points. For exact rigid data the two
 * agree; for noisy or over-determined data the basis fit honours the
 * first three landmarks exactly and the residual is carried by the
 * remaining pairs (visible in `rmsMm`), whereas Kabsch would spread
 * the error and minimise the RMS over all pairs. If a future milestone
 * needs the minimum-RMS fit over many noisy landmarks, replace the
 * basis construction with a Kabsch SVD fit and keep this API and its
 * error contract unchanged.
 *
 * Tolerances are pre-declared in
 * artifacts/validation/milestone-e-tolerances.md BEFORE any E test ran:
 *   known 90-degree Z-rotation + (5, -3, 2) mm translation, >= 4
 *   non-collinear points: recovered translation +/-0.5 mm/component,
 *   recovered rotation +/-0.5 deg, RMS <= 0.5 mm.
 *   shifted-series ground truth: translation +/-1.0 mm/component,
 *   RMS <= 1.0 mm.
 */

import type { Vec3 } from './geometry';

/** Degeneracy threshold for the first-three-landmarks cross product (mm^2). */
const COLLINEAR_EPS = 1e-9;
/** Tolerance for the proper-rotation determinant check (unitless). */
const DET_TOL = 1e-6;

/**
 * A rigid transform mapping source landmarks onto target landmarks:
 * `target ~= R . source + translation`, patient-space mm.
 */
export interface RigidTransform {
  /** 3x3 rotation matrix, row-major. Proper rotation: orthonormal, det +1. */
  rotation: number[][];
  /** Translation in patient-space mm. */
  translation: Vec3;
  /** RMS residual over the landmark pairs the transform was fitted from (mm). */
  rmsMm: number;
  /** Number of landmark pairs used. */
  landmarkCount: number;
}

function isFiniteVec3(v: unknown): v is Vec3 {
  return (
    Array.isArray(v) &&
    v.length === 3 &&
    v.every((n) => typeof n === 'number' && Number.isFinite(n))
  );
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function norm(a: Vec3): number {
  return Math.sqrt(dot(a, a));
}

function scale(a: Vec3, s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}

/** Multiply a 3x3 row-major matrix by a vector. */
function matVec(m: number[][], v: Vec3): Vec3 {
  return [
    m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
    m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
    m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
  ];
}

/** Determinant of a 3x3 row-major matrix. */
function det3(m: number[][]): number {
  return (
    m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) -
    m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) +
    m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])
  );
}

/**
 * Orthonormal basis from three points, or null when they are collinear
 * or degenerate. The basis is right-handed: e3 = e1 x e2.
 */
function basisFromThreePoints(
  p0: Vec3,
  p1: Vec3,
  p2: Vec3,
): { e1: Vec3; e2: Vec3; e3: Vec3 } | null {
  const v1 = sub(p1, p0);
  const v2 = sub(p2, p0);
  // Collinearity / degeneracy: |v1 x v2| ~ 0 means the three points do
  // not span a plane (collinear, coincident, or near enough to be so).
  const c = cross(v1, v2);
  if (norm(c) < COLLINEAR_EPS) {
    return null;
  }
  const e1 = scale(v1, 1 / norm(v1));
  const along = scale(e1, dot(v2, e1));
  const perp = sub(v2, along);
  const e2 = scale(perp, 1 / norm(perp));
  const e3 = cross(e1, e2);
  return { e1, e2, e3 };
}

function validateLandmarks(source: Vec3[], target: Vec3[]): void {
  if (!Array.isArray(source) || !Array.isArray(target)) {
    throw new Error(
      'computeRigidTransform: source and target must be arrays of landmarks',
    );
  }
  if (source.length < 3 || target.length < 3) {
    throw new Error(
      `computeRigidTransform: need at least 3 landmark pairs, got source=${source.length}, target=${target.length}`,
    );
  }
  if (source.length !== target.length) {
    throw new Error(
      `computeRigidTransform: source (${source.length}) and target (${target.length}) landmark counts differ`,
    );
  }
  for (let i = 0; i < source.length; i++) {
    if (!isFiniteVec3(source[i])) {
      throw new Error(
        `computeRigidTransform: source landmark ${i} is not a finite [x, y, z] point: ${JSON.stringify(source[i])}`,
      );
    }
    if (!isFiniteVec3(target[i])) {
      throw new Error(
        `computeRigidTransform: target landmark ${i} is not a finite [x, y, z] point: ${JSON.stringify(target[i])}`,
      );
    }
  }
}

/**
 * Rigid (rotation + translation) least-squares fit mapping source
 * landmarks onto target landmarks, patient-space mm. See the file
 * header for the method (first-3 orthonormal basis) and its limitation
 * (not a full SVD Kabsch fit).
 *
 * @throws Error when there are fewer than 3 pairs, the arrays differ
 * in length, any landmark is non-finite, the first 3 source (or
 * target) landmarks are collinear / degenerate, or the recovered
 * rotation is not a proper rotation (det != +1).
 */
export function computeRigidTransform(
  source: Vec3[],
  target: Vec3[],
): RigidTransform {
  validateLandmarks(source, target);

  const sourceBasis = basisFromThreePoints(source[0], source[1], source[2]);
  if (!sourceBasis) {
    throw new Error(
      'computeRigidTransform: first 3 source landmarks are collinear or degenerate ' +
        '(cross-product norm below 1e-9) — they do not define a plane, so no rigid transform can be fitted',
    );
  }
  const targetBasis = basisFromThreePoints(target[0], target[1], target[2]);
  if (!targetBasis) {
    throw new Error(
      'computeRigidTransform: first 3 target landmarks are collinear or degenerate ' +
        '(cross-product norm below 1e-9) — they do not define a plane, so no rigid transform can be fitted',
    );
  }

  // R = T_basis . S_basis^T: columns are the target basis vectors,
  // rows are the source basis vectors (R[i][j] = t_e_j . s_e_i).
  const s = [sourceBasis.e1, sourceBasis.e2, sourceBasis.e3];
  const t = [targetBasis.e1, targetBasis.e2, targetBasis.e3];
  const rotation: number[][] = [
    [dot(t[0], s[0]), dot(t[1], s[0]), dot(t[2], s[0])],
    [dot(t[0], s[1]), dot(t[1], s[1]), dot(t[2], s[1])],
    [dot(t[0], s[2]), dot(t[1], s[2]), dot(t[2], s[2])],
  ];

  const det = det3(rotation);
  if (Math.abs(det - 1) > DET_TOL) {
    throw new Error(
      `computeRigidTransform: recovered rotation is not a proper rotation (determinant ${det}, expected +1)`,
    );
  }

  // Translation from the first landmark pair (exact for rigid data).
  const translation = sub(target[0], matVec(rotation, source[0]));
  const transform: RigidTransform = {
    rotation,
    translation,
    rmsMm: 0,
    landmarkCount: source.length,
  };
  const { rmsMm } = registrationError(transform, source, target);
  transform.rmsMm = rmsMm;
  return transform;
}

/** Apply a rigid transform to a patient-space point (mm). */
export function applyRigidTransform(
  transform: RigidTransform,
  point: Vec3,
): Vec3 {
  if (!isFiniteVec3(point)) {
    throw new Error(
      `applyRigidTransform: point is not a finite [x, y, z] point: ${JSON.stringify(point)}`,
    );
  }
  return add(matVec(transform.rotation, point), transform.translation);
}

/**
 * Euler angles (degrees) for a rotation matrix, XYZ order, defined as
 * R = Rz(gamma) . Ry(beta) . Rx(alpha) — i.e. the angles are reported
 * as (alpha about X, beta about Y, gamma about Z). Handles the gimbal
 * case (|beta| = 90 deg) by reporting alpha = 0 and folding the
 * remaining angle into gamma.
 */
function rotationToEulerDegreesXYZ(rotation: number[][]): {
  x: number;
  y: number;
  z: number;
} {
  const r = rotation;
  const sinBeta = Math.max(-1, Math.min(1, -r[2][0]));
  const beta = Math.asin(sinBeta);
  let alpha: number;
  let gamma: number;
  if (Math.abs(Math.cos(beta)) > 1e-6) {
    alpha = Math.atan2(r[2][1], r[2][2]);
    gamma = Math.atan2(r[1][0], r[0][0]);
  } else if (sinBeta > 0) {
    // beta = +90 deg: alpha - gamma = atan2(R[0][1], R[0][2]).
    alpha = 0;
    gamma = -Math.atan2(r[0][1], r[0][2]);
  } else {
    // beta = -90 deg: alpha + gamma = atan2(-R[0][1], -R[0][2]).
    alpha = 0;
    gamma = Math.atan2(-r[0][1], -r[0][2]);
  }
  const toDeg = (rad: number): number => (rad * 180) / Math.PI;
  return { x: toDeg(alpha), y: toDeg(beta), z: toDeg(gamma) };
}

function fmt1(n: number): string {
  // Normalise -0.0 to 0.0 so output never reads "-0.0".
  const v = Math.abs(n) < 0.05 ? 0 : n;
  return v.toFixed(1);
}

/**
 * Human-readable one-line summary: translation (x, y, z mm, 1 decimal)
 * + rotation as Euler angles in degrees (XYZ order, 1 decimal) + RMS.
 */
export function transformToString(transform: RigidTransform): string {
  const e = rotationToEulerDegreesXYZ(transform.rotation);
  const [tx, ty, tz] = transform.translation;
  return (
    `translation (${fmt1(tx)}, ${fmt1(ty)}, ${fmt1(tz)}) mm; ` +
    `rotation (X ${fmt1(e.x)}°, Y ${fmt1(e.y)}°, Z ${fmt1(e.z)}°); ` +
    `RMS ${transform.rmsMm.toFixed(2)} mm (n=${transform.landmarkCount})`
  );
}

/**
 * Frame of Reference check (DICOM FrameOfReferenceUID, 0020,0052).
 * Matched iff both sides carry a non-empty UID and the UIDs are equal.
 * A missing FoR on either side is NOT a match — it is reported as
 * such, never silently treated as aligned.
 */
export function checkFrameOfReference(
  sourceFoR: string | null,
  targetFoR: string | null,
): { matched: boolean; message: string } {
  const s = typeof sourceFoR === 'string' ? sourceFoR.trim() : '';
  const t = typeof targetFoR === 'string' ? targetFoR.trim() : '';
  if (!s && !t) {
    return {
      matched: false,
      message:
        'Frame of Reference missing on both source and target — cannot confirm alignment; do not treat as aligned',
    };
  }
  if (!s) {
    return {
      matched: false,
      message:
        'Frame of Reference missing on source — cannot confirm alignment; do not treat as aligned',
    };
  }
  if (!t) {
    return {
      matched: false,
      message:
        'Frame of Reference missing on target — cannot confirm alignment; do not treat as aligned',
    };
  }
  if (s === t) {
    return {
      matched: true,
      message: `Frame of Reference matched: ${s}`,
    };
  }
  return {
    matched: false,
    message:
      `Frame of Reference mismatch: source ${s} vs target ${t} — ` +
      'the two series are not in the same frame of reference; do not treat as aligned',
  };
}

/**
 * Residuals of a transform over landmark pairs: per-point Euclidean
 * distance (mm) between the transformed source point and its target,
 * plus the RMS and max over all pairs.
 *
 * @throws Error when the arrays differ in length or contain a
 * non-finite landmark.
 */
export function registrationError(
  transform: RigidTransform,
  source: Vec3[],
  target: Vec3[],
): { perPointMm: number[]; rmsMm: number; maxMm: number } {
  if (!Array.isArray(source) || !Array.isArray(target)) {
    throw new Error(
      'registrationError: source and target must be arrays of landmarks',
    );
  }
  if (source.length !== target.length) {
    throw new Error(
      `registrationError: source (${source.length}) and target (${target.length}) landmark counts differ`,
    );
  }
  const perPointMm: number[] = [];
  for (let i = 0; i < source.length; i++) {
    if (!isFiniteVec3(source[i])) {
      throw new Error(
        `registrationError: source landmark ${i} is not a finite [x, y, z] point: ${JSON.stringify(source[i])}`,
      );
    }
    if (!isFiniteVec3(target[i])) {
      throw new Error(
        `registrationError: target landmark ${i} is not a finite [x, y, z] point: ${JSON.stringify(target[i])}`,
      );
    }
    perPointMm.push(norm(sub(applyRigidTransform(transform, source[i]), target[i])));
  }
  if (perPointMm.length === 0) {
    return { perPointMm, rmsMm: 0, maxMm: 0 };
  }
  const rmsMm = Math.sqrt(
    perPointMm.reduce((sum, d) => sum + d * d, 0) / perPointMm.length,
  );
  const maxMm = Math.max(...perPointMm);
  return { perPointMm, rmsMm, maxMm };
}
