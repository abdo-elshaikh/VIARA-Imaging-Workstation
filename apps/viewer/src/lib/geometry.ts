/**
 * geometry.ts — patient-space geometry for the VIARA viewer MVP.
 *
 * DICOM PS3.3 C.7.6.2.1.1: for a pixel at zero-based (row, column),
 * the centre of that pixel in patient (LPS) coordinates is
 *
 *   P(r, c) = S + c * colSpacing * X + r * rowSpacing * Y
 *
 * where S = ImagePositionPatient (centre of the top-left pixel),
 * X = row direction cosine (first triplet of ImageOrientationPatient),
 * Y = column direction cosine (second triplet),
 * rowSpacing = PixelSpacing[0], colSpacing = PixelSpacing[1].
 *
 * All functions here are pure and unit-tested (geometry.test.ts).
 * Nothing is fabricated: when the inputs are missing or inconsistent,
 * callers must surface "uncalibrated" instead of inventing spacing.
 */

export type Vec3 = [number, number, number];
export type PixelCoord = { row: number; col: number };

export interface ImageGeometry {
  /** ImagePositionPatient, centre of the top-left pixel, mm (LPS). */
  imagePositionPatient: Vec3;
  /** ImageOrientationPatient: [rowDirection, columnDirection], unit vectors. */
  imageOrientationPatient: [Vec3, Vec3];
  /** PixelSpacing: [rowSpacing, colSpacing] in mm. */
  pixelSpacing: [number, number];
  rows: number;
  columns: number;
}

export type CalibrationStatus =
  | { calibrated: true }
  | { calibrated: false; reasons: string[] };

const EPS = 1e-3;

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

function isFiniteVec3(v: unknown): v is Vec3 {
  return (
    Array.isArray(v) &&
    v.length === 3 &&
    v.every((n) => typeof n === 'number' && Number.isFinite(n))
  );
}

/**
 * Validate the geometry inputs needed for calibrated measurement.
 * Returns the concrete reasons when calibration is not possible so the
 * UI can show them instead of a mm value.
 */
export function calibrationStatus(
  geom: Partial<ImageGeometry> | null | undefined,
): CalibrationStatus {
  if (!geom) {
    return { calibrated: false, reasons: ['no geometry available'] };
  }
  const reasons: string[] = [];
  const { imagePositionPatient, imageOrientationPatient, pixelSpacing } = geom;

  if (!isFiniteVec3(imagePositionPatient)) {
    reasons.push('ImagePositionPatient (0020,0032) missing');
  }
  if (
    !imageOrientationPatient ||
    !isFiniteVec3(imageOrientationPatient[0]) ||
    !isFiniteVec3(imageOrientationPatient[1])
  ) {
    reasons.push('ImageOrientationPatient (0020,0037) missing');
  } else {
    const [x, y] = imageOrientationPatient;
    if (Math.abs(norm(x) - 1) > EPS) {
      reasons.push('row direction cosine is not a unit vector');
    }
    if (Math.abs(norm(y) - 1) > EPS) {
      reasons.push('column direction cosine is not a unit vector');
    }
    if (Math.abs(dot(x, y)) > EPS) {
      reasons.push('row/column direction cosines are not orthogonal');
    }
  }
  if (
    !pixelSpacing ||
    pixelSpacing.length !== 2 ||
    !pixelSpacing.every((s) => typeof s === 'number' && Number.isFinite(s) && s > 0)
  ) {
    reasons.push('PixelSpacing (0028,0030) missing or invalid');
  }
  return reasons.length === 0 ? { calibrated: true } : { calibrated: false, reasons };
}

/** Patient-space (LPS, mm) position of the centre of pixel (row, col). */
export function pixelToPatient(geom: ImageGeometry, pixel: PixelCoord): Vec3 {
  const { imagePositionPatient: s, imageOrientationPatient: [x, y], pixelSpacing } = geom;
  const [rowSpacing, colSpacing] = pixelSpacing;
  return [
    s[0] + pixel.col * colSpacing * x[0] + pixel.row * rowSpacing * y[0],
    s[1] + pixel.col * colSpacing * x[1] + pixel.row * rowSpacing * y[1],
    s[2] + pixel.col * colSpacing * x[2] + pixel.row * rowSpacing * y[2],
  ];
}

/**
 * Inverse of pixelToPatient: fractional (row, col) of the point on the
 * image plane closest to a patient-space point. Only meaningful for
 * points on (or near) the image plane; the out-of-plane component is
 * ignored. Returns null when the geometry basis is degenerate.
 */
export function patientToPixel(geom: ImageGeometry, p: Vec3): PixelCoord | null {
  const { imagePositionPatient: s, imageOrientationPatient: [x, y], pixelSpacing } = geom;
  const [rowSpacing, colSpacing] = pixelSpacing;
  const d: Vec3 = [p[0] - s[0], p[1] - s[1], p[2] - s[2]];
  // Solve d = col*colSpacing*X + row*rowSpacing*Y (+ out-of-plane n).
  // X and Y are orthonormal, so projection is exact for in-plane points.
  const col = dot(d, x) / colSpacing;
  const row = dot(d, y) / rowSpacing;
  if (!Number.isFinite(row) || !Number.isFinite(col)) {
    return null;
  }
  return { row, col };
}

/** Unit slice normal = X cross Y (points along increasing slice position). */
export function sliceNormal(geom: ImageGeometry): Vec3 {
  const [x, y] = geom.imageOrientationPatient;
  const n = cross(x, y);
  const len = norm(n);
  return [n[0] / len, n[1] / len, n[2] / len];
}

/** Scalar slice position: projection of IPP onto the slice normal. */
export function slicePosition(geom: ImageGeometry): number {
  return dot(geom.imagePositionPatient, sliceNormal(geom));
}

export function distanceBetween(a: Vec3, b: Vec3): number {
  return Math.sqrt(
    (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2,
  );
}

/**
 * Calibrated distance in mm between two pixel centres.
 * Uses the full patient-space transform, so oblique orientations and
 * anisotropic spacing are handled exactly.
 */
export function distanceMm(
  geom: ImageGeometry,
  a: PixelCoord,
  b: PixelCoord,
): number {
  return distanceBetween(pixelToPatient(geom, a), pixelToPatient(geom, b));
}

/** Uncalibrated distance in pixels (image-plane pixel units). */
export function distancePixels(a: PixelCoord, b: PixelCoord): number {
  return Math.hypot(b.row - a.row, b.col - a.col);
}

export interface SortableImage {
  geometry: ImageGeometry | null;
}

/**
 * Sort images by geometry: project each image's IPP onto the slice
 * normal and sort by that scalar position. Images without usable
 * geometry sort last, in their original relative order (stable).
 * Never sorts by filename or InstanceNumber.
 */
export function sortImagesByGeometry<T extends SortableImage>(images: T[]): T[] {
  const withGeom: { img: T; pos: number; idx: number }[] = [];
  const withoutGeom: { img: T; idx: number }[] = [];
  images.forEach((img, idx) => {
    if (img.geometry && calibrationStatus(img.geometry).calibrated) {
      withGeom.push({ img, pos: slicePosition(img.geometry), idx });
    } else {
      withoutGeom.push({ img, idx });
    }
  });
  withGeom.sort((a, b) => a.pos - b.pos || a.idx - b.idx);
  withoutGeom.sort((a, b) => a.idx - b.idx);
  return [...withGeom.map((e) => e.img), ...withoutGeom.map((e) => e.img)];
}

export type OrientationMarkers = {
  top: string;
  bottom: string;
  left: string;
  right: string;
};

/**
 * Anatomical label for a patient-space direction vector (DICOM LPS:
 * +X = left, +Y = posterior, +Z = superior).
 *
 * GEO-05 — oblique directions must NOT get a confident single-letter
 * label from an arbitrary tie-break. Rule (documented, unit-tested):
 * the two largest absolute components are compared; when they differ
 * by less than OBLIQUE_LABEL_EPSILON the direction lies close to the
 * diagonal between two anatomical axes, so the label names BOTH axes
 * (e.g. 'L/P' for a 45° L–P diagonal) instead of silently picking
 * one. Within a combined label the axes are ordered by descending
 * |component|, with exact ties listed in LPS axis order (X, then Y,
 * then Z) — that ordering is display order only, not a claim that
 * one axis dominates. When one axis dominates by >= epsilon the
 * single-letter label is exact enough to stand alone.
 */
export const OBLIQUE_LABEL_EPSILON = 0.1;

const AXIS_LABELS = [
  { axis: 0, positive: 'L', negative: 'R' },
  { axis: 1, positive: 'P', negative: 'A' },
  { axis: 2, positive: 'H', negative: 'F' },
] as const;

function axisLetter(v: Vec3, axis: 0 | 1 | 2): string {
  const spec = AXIS_LABELS[axis];
  return v[axis] >= 0 ? spec.positive : spec.negative;
}

export function labelForDirection(v: Vec3): string {
  const ranked = (AXIS_LABELS.map((s) => s.axis) as (0 | 1 | 2)[])
    .map((axis) => ({ axis, magnitude: Math.abs(v[axis]) }))
    .sort((a, b) => b.magnitude - a.magnitude || a.axis - b.axis);
  const [first, second] = ranked;
  if (first.magnitude - second.magnitude < OBLIQUE_LABEL_EPSILON) {
    // Oblique: name both axes so the label cannot be read as a
    // confident single-axis statement.
    return `${axisLetter(v, first.axis)}/${axisLetter(v, second.axis)}`;
  }
  return axisLetter(v, first.axis);
}

/**
 * Orientation markers for the four viewport edges, from IOP.
 * Image left edge  = -X, right edge = +X, top edge = -Y, bottom = +Y.
 * Returns null when IOP is missing/invalid — the UI must then show
 * "orientation unknown" instead of guessing. On an oblique plane a
 * marker may be a combined 'L/P'-style label (GEO-05): the direction
 * is genuinely diagonal and no single letter is claimed.
 */
export function orientationMarkers(
  iop: [Vec3, Vec3] | null | undefined,
): OrientationMarkers | null {
  return orientationMarkersForDisplay(iop, {});
}

/**
 * B-10 — the active display transform (Cornerstone `setViewPresentation`
 * convention: flips first, then a clockwise rotation by
 * `rotationDegrees` as seen on screen).
 *
 * Flips mirror the image plane axes (flipHorizontal negates the row
 * direction X, flipVertical negates the column direction Y); the
 * clockwise rotation then maps the flipped axes to screen edges:
 *   screen-right = cosθ·X' − sinθ·Y'
 *   screen-down  = sinθ·X' + cosθ·Y'
 * where X'/Y' are the flipped row/column directions. The markers are
 * the anatomical labels of those screen-edge directions, so they stay
 * correct after any flip/rotate — a flipped view must never keep the
 * unflipped laterality labels (latent wrong-side risk, GEO-03).
 */
export interface DisplayTransform {
  /** Clockwise rotation in degrees (Cornerstone convention). Default 0. */
  rotationDegrees?: number;
  /** Mirror left-right. Default false. */
  flipHorizontal?: boolean;
  /** Mirror top-bottom. Default false. */
  flipVertical?: boolean;
}

export function orientationMarkersForDisplay(
  iop: [Vec3, Vec3] | null | undefined,
  transform: DisplayTransform,
): OrientationMarkers | null {
  if (!iop || !isFiniteVec3(iop[0]) || !isFiniteVec3(iop[1])) {
    return null;
  }
  const [x, y] = iop;
  const theta = (((transform.rotationDegrees ?? 0) % 360) + 360) % 360;
  const rad = (theta * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const sx = transform.flipHorizontal ? -1 : 1;
  const sy = transform.flipVertical ? -1 : 1;
  const scale = (v: Vec3, s: number): Vec3 => [v[0] * s, v[1] * s, v[2] * s];
  const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const xPrime = scale(x, sx);
  const yPrime = scale(y, sy);
  // Screen-right / screen-down patient directions (see header).
  const right = add(scale(xPrime, cos), scale(yPrime, -sin));
  const down = add(scale(xPrime, sin), scale(yPrime, cos));
  const neg = (v: Vec3): Vec3 => [-v[0], -v[1], -v[2]];
  return {
    top: labelForDirection(neg(down)),
    bottom: labelForDirection(down),
    left: labelForDirection(neg(right)),
    right: labelForDirection(right),
  };
}
