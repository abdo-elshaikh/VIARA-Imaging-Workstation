/**
 * measurements.ts — measurement types and pure computation for the VIARA viewer MVP.
 *
 * Pure functions only: no Cornerstone imports, no DOM, no I/O.
 * All calibrated (mm / mm² / degrees) values are computed in PATIENT space
 * via geometry.ts (`pixelToPatient`), so anisotropic spacing and oblique
 * orientations are handled exactly. Callers must check
 * `calibrationStatus(geom)` first: when the image is uncalibrated the
 * measurement interfaces carry `null` for the calibrated value
 * (`valueMm`, `valueDeg`, `areaMm2`) instead of a fabricated number,
 * while the uncalibrated pixel value (`valuePx`, `areaPx`) is still reported.
 *
 * Empty-ROI contract (decided for Milestone B, documented here and asserted
 * in measurements.test.ts): `computeRoiStats` NEVER throws for an empty
 * region and NEVER returns fake zeros. It returns
 * `{ count: 0, min: null, max: null, mean: null, stddev: null, median: null }`.
 * The `RoiStats` type makes the nulls explicit, so a caller that forgets
 * the empty case gets a type error instead of silently plotting 0 HU.
 * (A region with rx <= 0 or ry <= 0 contains no pixel centres and is
 * therefore empty under the same contract.)
 *
 * ROI inclusion rule (pixel-centre convention, shared with the Python
 * validator in datasets/validate_geometry.py): a pixel (row, col) is
 * included iff its centre falls inside the region —
 *   ellipse: ((row - cr) / ry)^2 + ((col - cc) / rx)^2 <= 1
 *   rect:    |row - cr| <= ry AND |col - cc| <= rx
 * where (cr, cc) = centre, rx = half-width in columns, ry = half-height
 * in rows. For a rect ROI, rx/ry are half-width/half-height in pixels.
 *
 * `stddev` is the POPULATION standard deviation (divide by N, not N-1).
 * `median` is the middle value (odd N) or the mean of the two middle
 * values (even N) of the included values. Non-finite input values are
 * ignored (not counted); `values` must have length rows * cols.
 */

import {
  pixelToPatient,
  type ImageGeometry,
  type PixelCoord,
  type Vec3,
} from './geometry';

export type { ImageGeometry, PixelCoord, Vec3 } from './geometry';

export type MeasurementKind =
  | 'distance'
  | 'angle'
  | 'ellipse-roi'
  | 'rect-roi'
  | 'point'
  | 'text';

export interface BaseMeasurement {
  id: string;
  kind: MeasurementKind;
  studyInstanceUID: string;
  seriesInstanceUID: string;
  sopInstanceUID: string;
  frameNumber: number;
  calibrated: boolean;
}

export interface DistanceMeasurement extends BaseMeasurement {
  kind: 'distance';
  p1: PixelCoord;
  p2: PixelCoord;
  /** Calibrated length in mm; null when uncalibrated. */
  valueMm: number | null;
  /** Uncalibrated length in pixel units (always present). */
  valuePx: number;
}

export interface AngleMeasurement extends BaseMeasurement {
  kind: 'angle';
  vertex: PixelCoord;
  p1: PixelCoord;
  p2: PixelCoord;
  /** Calibrated angle in degrees (0..180); null when uncalibrated. */
  valueDeg: number | null;
}

export interface RoiMeasurement extends BaseMeasurement {
  kind: 'ellipse-roi' | 'rect-roi';
  center: PixelCoord;
  /** Half-width (columns) / half-height (rows) in pixels; for a rect ROI these are half-width/half-height. */
  rx: number;
  ry: number;
  count: number;
  min: number;
  max: number;
  mean: number;
  stddev: number;
  median: number;
  /** Calibrated area in mm²; null when uncalibrated. */
  areaMm2: number | null;
  /** Area in pixel units (always present). */
  areaPx: number;
}

export interface PointAnnotation extends BaseMeasurement {
  kind: 'point';
  point: PixelCoord;
  label: string;
}

export interface TextAnnotation extends BaseMeasurement {
  kind: 'text';
  point: PixelCoord;
  text: string;
}

/** Region accepted by `computeRoiStats` (same inclusion rule as the file header). */
export interface RoiRegion {
  kind: 'ellipse' | 'rect';
  center: PixelCoord;
  rx: number;
  ry: number;
}

/**
 * ROI statistics. The value fields are `number | null`: they are null
 * exactly when `count === 0` (empty region — see the file header).
 * A non-empty region always has finite numbers in every field.
 */
export interface RoiStats {
  count: number;
  min: number | null;
  max: number | null;
  mean: number | null;
  stddev: number | null;
  median: number | null;
}

/**
 * Angle at `vertex` between the vectors to `a` and `b`, in degrees, 0..180.
 * Computed in PATIENT space via `pixelToPatient`, so anisotropic spacing
 * and oblique orientations are handled exactly (a right angle in pixel
 * space is generally NOT a right angle in patient space when spacing is
 * anisotropic or the plane is oblique).
 *
 * @throws Error when either arm has zero length in patient space
 * (vertex coincides with `a` or `b`), because the angle is then undefined.
 */
export function angleDegrees(
  geom: ImageGeometry,
  vertex: PixelCoord,
  a: PixelCoord,
  b: PixelCoord,
): number {
  const pv = pixelToPatient(geom, vertex);
  const pa = pixelToPatient(geom, a);
  const pb = pixelToPatient(geom, b);
  const v1: Vec3 = [pa[0] - pv[0], pa[1] - pv[1], pa[2] - pv[2]];
  const v2: Vec3 = [pb[0] - pv[0], pb[1] - pv[1], pb[2] - pv[2]];
  const n1 = Math.hypot(v1[0], v1[1], v1[2]);
  const n2 = Math.hypot(v2[0], v2[1], v2[2]);
  if (n1 === 0 || n2 === 0) {
    throw new Error(
      'angleDegrees: vertex coincides with one of the arm endpoints, angle is undefined',
    );
  }
  const cosang =
    (v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2]) / (n1 * n2);
  // Clamp against floating-point overshoot so acos never returns NaN.
  const clamped = Math.max(-1, Math.min(1, cosang));
  return (Math.acos(clamped) * 180) / Math.PI;
}

/**
 * Statistics of the pixel values whose centres fall inside `region`.
 * `values` is a row-major flat array of length `rows * cols`
 * (index = row * cols + col); non-finite values are ignored, not counted.
 *
 * Empty region: returns `{ count: 0, min: null, max: null, mean: null,
 * stddev: null, median: null }` — never throws, never fake zeros
 * (see the file header).
 *
 * @throws RangeError when `values.length !== rows * cols`, or when
 * rows/cols are not positive integers.
 */
export function computeRoiStats(
  values: ArrayLike<number>,
  rows: number,
  cols: number,
  region: RoiRegion,
): RoiStats {
  if (
    !Number.isInteger(rows) ||
    !Number.isInteger(cols) ||
    rows <= 0 ||
    cols <= 0
  ) {
    throw new RangeError(
      `computeRoiStats: rows and cols must be positive integers, got rows=${rows} cols=${cols}`,
    );
  }
  if (values.length !== rows * cols) {
    throw new RangeError(
      `computeRoiStats: values.length (${values.length}) !== rows * cols (${rows * cols})`,
    );
  }
  const { center, rx, ry } = region;
  const cr = center.row;
  const cc = center.col;

  const included: number[] = [];
  if (rx > 0 && ry > 0) {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        let inside: boolean;
        if (region.kind === 'ellipse') {
          const dr = (r - cr) / ry;
          const dc = (c - cc) / rx;
          inside = dr * dr + dc * dc <= 1;
        } else {
          inside = Math.abs(r - cr) <= ry && Math.abs(c - cc) <= rx;
        }
        if (inside) {
          const v = values[r * cols + c];
          if (Number.isFinite(v)) {
            included.push(v);
          }
        }
      }
    }
  }

  const count = included.length;
  if (count === 0) {
    return { count: 0, min: null, max: null, mean: null, stddev: null, median: null };
  }

  let min = included[0];
  let max = included[0];
  let sum = 0;
  for (const v of included) {
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
  }
  const mean = sum / count;
  let sqDiffSum = 0;
  for (const v of included) {
    const d = v - mean;
    sqDiffSum += d * d;
  }
  // Population stddev (divide by N).
  const stddev = Math.sqrt(sqDiffSum / count);

  const sorted = [...included].sort((x, y) => x - y);
  const mid = Math.floor(count / 2);
  const median =
    count % 2 === 1
      ? sorted[mid]
      : (sorted[mid - 1] + sorted[mid]) / 2;

  return { count, min, max, mean, stddev, median };
}

/**
 * Apply the DICOM rescale transform to decoded stored pixel values:
 * `value = stored * slope + intercept` (defaults slope 1, intercept 0).
 * Returns the input unchanged (same reference) when the transform is
 * the identity, so the common no-rescale path costs nothing.
 * ROI statistics must be computed on the rescaled values — for CT that
 * is HU (phantom marker: stored 1100 * 1 + (-1024) = 76 HU, not 1100).
 */
export function applyRescale(
  values: ArrayLike<number>,
  slope: number | undefined,
  intercept: number | undefined,
): ArrayLike<number> {
  const s = slope ?? 1;
  const b = intercept ?? 0;
  if (s === 1 && b === 0) {
    return values;
  }
  if (!Number.isFinite(s) || !Number.isFinite(b)) {
    throw new RangeError(
      `applyRescale: slope/intercept must be finite, got slope=${s} intercept=${b}`,
    );
  }
  return Float32Array.from(values as ArrayLike<number>, (v) => v * s + b);
}

/**
 * Calibrated ROI area in mm²: areaPx * rowSpacing * colSpacing.
 * Only valid when calibrated — the caller must check
 * `calibrationStatus(geom)` first and store `null` in
 * `RoiMeasurement.areaMm2` when uncalibrated instead of calling this.
 *
 * @throws RangeError for a negative area or non-positive / non-finite spacing.
 */
export function roiAreaMm2(geom: ImageGeometry, areaPx: number): number {
  const [rowSpacing, colSpacing] = geom.pixelSpacing;
  if (!Number.isFinite(areaPx) || areaPx < 0) {
    throw new RangeError(`roiAreaMm2: areaPx must be a finite number >= 0, got ${areaPx}`);
  }
  if (
    !Number.isFinite(rowSpacing) ||
    !Number.isFinite(colSpacing) ||
    rowSpacing <= 0 ||
    colSpacing <= 0
  ) {
    throw new RangeError(
      `roiAreaMm2: pixelSpacing must be positive and finite, got [${rowSpacing}, ${colSpacing}]`,
    );
  }
  return areaPx * rowSpacing * colSpacing;
}
