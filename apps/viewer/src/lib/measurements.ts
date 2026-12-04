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
  distanceMm,
  distancePixels,
  pixelToPatient,
  type ImageGeometry,
  type PixelCoord,
  type Vec3,
} from './geometry';

export type { ImageGeometry, PixelCoord, Vec3 } from './geometry';

export type MeasurementKind =
  | 'distance'
  | 'angle'
  | 'cobb-angle'
  | 'bidirectional'
  | 'ellipse-roi'
  | 'rect-roi'
  | 'polygon-roi'
  | 'freehand-roi'
  | 'point'
  | 'text';

export type RoiValueSource = 'rwvm' | 'modality' | 'voi-display';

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

export interface CobbAngleMeasurement extends BaseMeasurement {
  kind: 'cobb-angle';
  line1: [PixelCoord, PixelCoord];
  line2: [PixelCoord, PixelCoord];
  /** Acute angle between the two lines in patient space (0..90 deg); null when uncalibrated. */
  valueDeg: number | null;
  /** Pixel-space angle fallback (0..90 deg). */
  valuePxDeg: number;
}

export interface BidirectionalMeasurement extends BaseMeasurement {
  kind: 'bidirectional';
  longAxis: [PixelCoord, PixelCoord];
  shortAxis: [PixelCoord, PixelCoord];
  longMm: number | null;
  shortMm: number | null;
  longPx: number;
  shortPx: number;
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
  /** Unit of the pixel statistics; absent only on legacy records. */
  valueUnit?: string;
  /** Coded DICOM unit identity for RWVM-backed statistics. */
  valueUnitIdentity?: string;
  /** Pixel-value transform used for the statistics. */
  valueSource?: RoiValueSource;
  /** Calibrated area in mm²; null when uncalibrated. */
  areaMm2: number | null;
  /** Area in pixel units (always present). */
  areaPx: number;
}

export interface PolygonRoiMeasurement extends BaseMeasurement {
  kind: 'polygon-roi' | 'freehand-roi';
  points: PixelCoord[];
  count: number;
  min: number;
  max: number;
  mean: number;
  stddev: number;
  median: number;
  /** Unit of the pixel statistics; absent only on legacy records. */
  valueUnit?: string;
  /** Coded DICOM unit identity for RWVM-backed statistics. */
  valueUnitIdentity?: string;
  /** Pixel-value transform used for the statistics. */
  valueSource?: RoiValueSource;
  areaMm2: number | null;
  areaPx: number;
  perimeterMm: number | null;
  perimeterPx: number;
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
 * RB-B-09 (Phase 3): optional per-pixel exclusion for ROI stats —
 * a pixel is dropped from the statistics when the predicate returns
 * true (it is not counted in `count`). The Viewport passes a
 * predicate that marks DICOM pixel-padding pixels (reconstructed
 * stored values checked against the image's Pixel Padding Value /
 * Range Limit), so padding never drags the ROI min/mean. The
 * predicate receives the pixel's row/col; the caller owns the
 * value lookup (the stats functions only see the measured values).
 */
export type RoiExclusion = (row: number, col: number) => boolean;

export interface RoiValueSemantics {
  unit: string;
  source: RoiValueSource;
  unitIdentity?: string;
  unitIdentityValid?: boolean;
  mappingIndex?: number;
}

export type RoiValueSemanticsAt = (index: number) => RoiValueSemantics;

export class RoiSemanticsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RoiSemanticsError';
  }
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
  unit?: string;
  unitIdentity?: string;
  source?: RoiValueSource;
}

function includeRoiValue(
  included: number[],
  value: number,
  index: number,
  semanticsAt: RoiValueSemanticsAt | undefined,
  state: {
    unit?: string;
    source?: RoiValueSemantics['source'];
    unitIdentity?: string;
    mappingIndex?: number;
  },
): void {
  if (semanticsAt) {
    const semantics = semanticsAt(index);
    const unit = semantics.unit.trim();
    if (
      semantics.source === 'rwvm' &&
      (!semantics.unitIdentityValid ||
        !semantics.unitIdentity ||
        !Number.isInteger(semantics.mappingIndex) ||
        semantics.mappingIndex! < 0)
    ) {
      throw new RoiSemanticsError(
        'The selected RWVM mapping has a missing or malformed coded measurement unit (Code Value/Coding Scheme Designator) or mapping identity, so its statistics cannot be interpreted quantitatively.',
      );
    }
    if (!Number.isFinite(value)) return;
    if (!unit) {
      throw new RoiSemanticsError(
        'The selected pixel value has no unit, so its statistics cannot be interpreted quantitatively.',
      );
    }
    const mixesMeasurementSources =
      state.source !== undefined && state.source !== semantics.source;
    const crossesRwvmMappings =
      state.source === 'rwvm' &&
      semantics.source === 'rwvm' &&
      state.mappingIndex !== semantics.mappingIndex;
    const mixesCodedUnitIdentities =
      state.unitIdentity !== undefined &&
      state.unitIdentity !== semantics.unitIdentity;
    if (
      (state.unit !== undefined && state.unit !== unit) ||
      mixesMeasurementSources ||
      crossesRwvmMappings ||
      mixesCodedUnitIdentities
    ) {
      throw new RoiSemanticsError(
        'Selected pixels do not share one compatible value unit and measurement source. Draw entirely within one RWVM mapping item or one consistent modality/display domain.',
      );
    }
    state.unit = unit;
    state.source = semantics.source;
    state.unitIdentity = semantics.unitIdentity;
    state.mappingIndex = semantics.mappingIndex;
  } else if (!Number.isFinite(value)) {
    return;
  }
  included.push(value);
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
 * (see the file header). The same empty result is returned when every
 * pixel in the region is excluded (RB-B-09).
 *
 * @throws RangeError when `values.length !== rows * cols`, or when
 * rows/cols are not positive integers.
 */
export function computeRoiStats(
  values: ArrayLike<number>,
  rows: number,
  cols: number,
  region: RoiRegion,
  exclude?: RoiExclusion,
  semanticsAt?: RoiValueSemanticsAt,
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
  const semantics: {
    unit?: string;
    source?: RoiValueSource;
    unitIdentity?: string;
    mappingIndex?: number;
  } = {};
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
        if (inside && !exclude?.(r, c)) {
          const index = r * cols + c;
          includeRoiValue(included, values[index]!, index, semanticsAt, semantics);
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

  return {
    count,
    min,
    max,
    mean,
    stddev,
    median,
    ...(semantics.unit !== undefined ? { unit: semantics.unit } : {}),
    ...(semantics.unitIdentity !== undefined ? { unitIdentity: semantics.unitIdentity } : {}),
    ...(semantics.source !== undefined ? { source: semantics.source } : {}),
  };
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

/**
 * Cobb angle: acute angle (0..90 deg) between two non-intersecting line
 * segments in 3D patient space (or 2D pixel space when uncalibrated).
 */
export function cobbAngleDegrees(
  geom: ImageGeometry,
  l1a: PixelCoord,
  l1b: PixelCoord,
  l2a: PixelCoord,
  l2b: PixelCoord,
): number {
  const p1a = pixelToPatient(geom, l1a);
  const p1b = pixelToPatient(geom, l1b);
  const p2a = pixelToPatient(geom, l2a);
  const p2b = pixelToPatient(geom, l2b);
  const v1: Vec3 = [p1b[0] - p1a[0], p1b[1] - p1a[1], p1b[2] - p1a[2]];
  const v2: Vec3 = [p2b[0] - p2a[0], p2b[1] - p2a[1], p2b[2] - p2a[2]];
  const n1 = Math.hypot(v1[0], v1[1], v1[2]);
  const n2 = Math.hypot(v2[0], v2[1], v2[2]);
  if (n1 === 0 || n2 === 0) {
    throw new Error('cobbAngleDegrees: one of the line segments has zero length.');
  }
  const cos = Math.abs(v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2]) / (n1 * n2);
  return (Math.acos(Math.min(1, Math.max(0, cos))) * 180) / Math.PI;
}

export function cobbAnglePixels(
  l1a: PixelCoord,
  l1b: PixelCoord,
  l2a: PixelCoord,
  l2b: PixelCoord,
): number {
  const v1r = l1b.row - l1a.row;
  const v1c = l1b.col - l1a.col;
  const v2r = l2b.row - l2a.row;
  const v2c = l2b.col - l2a.col;
  const n1 = Math.hypot(v1r, v1c);
  const n2 = Math.hypot(v2r, v2c);
  if (n1 === 0 || n2 === 0) {
    throw new Error('cobbAnglePixels: one of the line segments has zero length.');
  }
  const cos = Math.abs(v1r * v2r + v1c * v2c) / (n1 * n2);
  return (Math.acos(Math.min(1, Math.max(0, cos))) * 180) / Math.PI;
}

/**
 * Bidirectional measurement (long axis + orthogonal short axis).
 * Reports patient-space mm when `calibrated && geom !== null`, otherwise null
 * for mm while always preserving pixel lengths.
 */
export function bidirectionalDimensions(
  geom: ImageGeometry | null,
  calibrated: boolean,
  longA: PixelCoord,
  longB: PixelCoord,
  shortA: PixelCoord,
  shortB: PixelCoord,
): {
  longPx: number;
  shortPx: number;
  longMm: number | null;
  shortMm: number | null;
} {
  const longPx = distancePixels(longA, longB);
  const shortPx = distancePixels(shortA, shortB);
  if (!calibrated || !geom) {
    return { longPx, shortPx, longMm: null, shortMm: null };
  }
  return {
    longPx,
    shortPx,
    longMm: distanceMm(geom, longA, longB),
    shortMm: distanceMm(geom, shortA, shortB),
  };
}

/** Ray-casting point-in-polygon inclusion test in (row, col) pixel space. */
export function pointInPolygon(
  row: number,
  col: number,
  points: readonly PixelCoord[],
): boolean {
  if (points.length < 3) return false;
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const ri = points[i]!.row;
    const ci = points[i]!.col;
    const rj = points[j]!.row;
    const cj = points[j]!.col;
    const intersect =
      (ri > row) !== (rj > row) &&
      col < ((cj - ci) * (row - ri)) / (rj - ri) + ci;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function polygonAreaPx(points: readonly PixelCoord[]): number {
  if (points.length < 3) return 0;
  let sum = 0;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    sum += points[j]!.col * points[i]!.row - points[i]!.col * points[j]!.row;
  }
  return Math.abs(sum) / 2;
}

export function polygonPerimeterPx(points: readonly PixelCoord[]): number {
  if (points.length < 2) return 0;
  let total = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    total += Math.hypot(b.row - a.row, b.col - a.col);
  }
  return total;
}

export function polygonAreaMm2(geom: ImageGeometry, points: readonly PixelCoord[]): number {
  return roiAreaMm2(geom, polygonAreaPx(points));
}

export function polygonPerimeterMm(geom: ImageGeometry, points: readonly PixelCoord[]): number {
  if (points.length < 2) return 0;
  let total = 0;
  for (let i = 0; i < points.length; i++) {
    const pa = pixelToPatient(geom, points[i]!);
    const pb = pixelToPatient(geom, points[(i + 1) % points.length]!);
    total += Math.hypot(pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]);
  }
  return total;
}

/**
 * Statistics over pixel centres inside a closed polygon/freehand ROI.
 * Shares the exact same empty-ROI contract and population stddev rule
 * as `computeRoiStats`.
 */
export function computePolygonRoiStats(
  values: ArrayLike<number>,
  rows: number,
  cols: number,
  points: readonly PixelCoord[],
  exclude?: RoiExclusion,
  semanticsAt?: RoiValueSemanticsAt,
): RoiStats {
  if (!Number.isInteger(rows) || !Number.isInteger(cols) || rows <= 0 || cols <= 0) {
    throw new RangeError(`computePolygonRoiStats: invalid rows=${rows} cols=${cols}`);
  }
  if (values.length !== rows * cols) {
    throw new RangeError(`computePolygonRoiStats: values.length !== rows * cols`);
  }
  if (points.length < 3) {
    return { count: 0, min: null, max: null, mean: null, stddev: null, median: null };
  }
  let minR = Infinity;
  let maxR = -Infinity;
  let minC = Infinity;
  let maxC = -Infinity;
  for (const p of points) {
    if (p.row < minR) minR = p.row;
    if (p.row > maxR) maxR = p.row;
    if (p.col < minC) minC = p.col;
    if (p.col > maxC) maxC = p.col;
  }
  const rStart = Math.max(0, Math.floor(minR));
  const rEnd = Math.min(rows - 1, Math.ceil(maxR));
  const cStart = Math.max(0, Math.floor(minC));
  const cEnd = Math.min(cols - 1, Math.ceil(maxC));

  const included: number[] = [];
  const semantics: {
    unit?: string;
    source?: RoiValueSource;
    unitIdentity?: string;
    mappingIndex?: number;
  } = {};
  for (let r = rStart; r <= rEnd; r++) {
    for (let c = cStart; c <= cEnd; c++) {
      if (pointInPolygon(r, c, points) && !exclude?.(r, c)) {
        const index = r * cols + c;
        includeRoiValue(included, values[index]!, index, semanticsAt, semantics);
      }
    }
  }
  const count = included.length;
  if (count === 0) {
    return { count: 0, min: null, max: null, mean: null, stddev: null, median: null };
  }
  let min = included[0]!;
  let max = included[0]!;
  let sum = 0;
  for (const v of included) {
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
  }
  const mean = sum / count;
  let sqDiff = 0;
  for (const v of included) {
    const d = v - mean;
    sqDiff += d * d;
  }
  const stddev = Math.sqrt(sqDiff / count);
  const sorted = [...included].sort((a, b) => a - b);
  const mid = Math.floor(count / 2);
  const median = count % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  return {
    count,
    min,
    max,
    mean,
    stddev,
    median,
    ...(semantics.unit !== undefined ? { unit: semantics.unit } : {}),
    ...(semantics.unitIdentity !== undefined ? { unitIdentity: semantics.unitIdentity } : {}),
    ...(semantics.source !== undefined ? { source: semantics.source } : {}),
  };
}
