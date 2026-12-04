/**
 * volume.ts — volume construction math for the VIARA viewer (Milestone D1).
 *
 * Pure functions only: no Cornerstone imports, no DOM, no I/O.
 * Implements the Volume / MPR Engine contract from
 * docs/reverse-engineering/17-system-architecture.md §3: a volume is
 * built from validated geometry ONLY. Geometrically incompatible images
 * are refused with an explicit error code — never silently approximated.
 *
 * Tolerances are pre-declared in
 * artifacts/validation/milestone-d-tolerances.md BEFORE any test ran:
 *   IOP consistency:            max abs component diff <= 1e-3
 *   PixelSpacing uniformity:    max abs diff <= 1e-3 mm
 *   Slice-spacing uniformity:   each spacing within +/-0.01 mm of the median
 *   Slice gap:                  a spacing >= 1.5x the median spacing
 *   Duplicate slice:            two slice positions within 1e-3 mm
 *
 * Coordinate conventions (DICOM LPS, patient space, mm):
 *   A volume has an origin (IPP of the lowest slice), a row direction X,
 *   a column direction Y (both from ImageOrientationPatient), and a slice
 *   normal N = X cross Y. A voxel (slice k, row r, col c) has its centre at
 *   origin + c*colSpacing*X + r*rowSpacing*Y + k*sliceSpacing*N.
 *   Pixel data supplied to buildVolume MUST already be rescaled (HU for
 *   CT); volume.ts never applies rescale itself, so there is no
 *   double-rescale path (cf. the Milestone C defect).
 *
 * MPR plane conventions:
 *   axial:    plane (row, col) = source (row, col); index = slice index.
 *   coronal:  plane (row, col) = (slice index, source col); index = source row.
 *   sagittal: plane (row, col) = (slice index, source row); index = source col.
 *   The plane index is the NEAREST index (Math.round of the fractional
 *   coordinate); row/col are fractional.
 *
 * Projection (computeProjection) collapses one axis over a slab:
 *   axial    collapses the slice axis; output is rows x cols.
 *   coronal  collapses the row axis;   output is slices x cols.
 *   sagittal collapses the col axis;   output is slices x rows.
 *   A slice/row/col is included iff its CENTRE coordinate (patient-space
 *   mm along the collapse axis) falls inside [slabStart, slabEnd] inclusive.
 */

import {
  calibrationStatus,
  sliceNormal,
  slicePosition,
  type ImageGeometry,
  type Vec3,
} from './geometry';

/** Tolerances — see milestone-d-tolerances.md (declared before testing). */
export const VOLUME_TOLERANCES = {
  /** Max abs difference between direction-cosine components (unitless). */
  orientation: 1e-3,
  /** Max abs difference between PixelSpacing components (mm). */
  pixelSpacing: 1e-3,
  /** Max abs deviation of a slice spacing from the median spacing (mm). */
  sliceSpacing: 0.01,
  /** A spacing at or above this multiple of the median is a gap. */
  gapMultiple: 1.5,
  /** Two slice positions this close (mm) are duplicates. */
  duplicatePosition: 1e-3,
} as const;

export type VolumeErrorCode =
  | 'missing-geometry'
  | 'inconsistent-orientation'
  | 'inconsistent-pixel-spacing'
  | 'non-uniform-spacing'
  | 'slice-gap'
  | 'duplicate-slice'
  | 'inconsistent-dimensions'
  | 'too-few-slices'
  | 'inconsistent-rescale';

/**
 * One source image for volume construction. `pixelData` is a flat
 * row-major array of already-rescaled values (HU for CT), length
 * rows * columns, index = row * columns + col. `rescaleSlope` /
 * `rescaleIntercept` are provenance only: when present on every slice
 * they must agree, but they are NOT applied here.
 */
export interface VolumeImageInput {
  geometry: ImageGeometry | null;
  rows: number;
  columns: number;
  pixelData: ArrayLike<number>;
  /** Optional compact 1-bit-per-pixel padding mask (IMG-03). */
  paddingMask?: Uint8Array;
  sopInstanceUID?: string;
  rescaleSlope?: number;
  rescaleIntercept?: number;
}

/** One slice of a validated volume, in ascending slice-position order. */
export interface VolumeSlice {
  /** Scalar position along the slice normal (mm), relative to the origin. */
  positionMm: number;
  /** Reference to the slice's rescaled pixel data (not copied). */
  pixelData: ArrayLike<number>;
  /** Optional 1-bit-per-pixel stored padding mask for exclusion in volume/segmentation stats. */
  paddingMask?: Uint8Array;
  sopInstanceUID?: string;
}

/**
 * A validated volume descriptor. Slices are stored sorted by ascending
 * slice position; `origin` is the IPP of the lowest slice.
 */
export interface Volume {
  rows: number;
  columns: number;
  slices: number;
  rowSpacing: number;
  colSpacing: number;
  /** Uniform spacing between adjacent slices (mm). */
  sliceSpacing: number;
  /** SliceThickness from the files, when present and consistent; else null. */
  sliceThickness: number | null;
  /** IPP of the lowest slice (centre of its top-left pixel), mm (LPS). */
  origin: Vec3;
  rowDirection: Vec3;
  colDirection: Vec3;
  sliceNormal: Vec3;
  /** Scalar slice positions along the normal, ascending, mm from origin. */
  slicePositions: number[];
  sliceData: VolumeSlice[];
  rescaleSlope: number | null;
  rescaleIntercept: number | null;
}

export type ValidateSeriesResult =
  | { ok: true; volume: Volume }
  | { ok: false; errorCode: VolumeErrorCode; message: string };

function fail(
  errorCode: VolumeErrorCode,
  message: string,
): { ok: false; errorCode: VolumeErrorCode; message: string } {
  // The code is part of the message so logs / error surfaces carry it.
  return { ok: false, errorCode, message: `[${errorCode}] ${message}` };
}

function vecClose(a: Vec3, b: Vec3, tol: number): boolean {
  return (
    Math.abs(a[0] - b[0]) <= tol &&
    Math.abs(a[1] - b[1]) <= tol &&
    Math.abs(a[2] - b[2]) <= tol
  );
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

/**
 * Validate a series for volume construction and, when valid, assemble
 * the volume descriptor. Check order is deterministic (first failure
 * wins): too-few → missing-geometry → dimensions → orientation →
 * pixel-spacing → duplicate → gap → non-uniform-spacing → rescale.
 *
 * Refusal is the point: a series that fails any check returns
 * `{ ok: false, errorCode, message }` — the caller must surface the
 * error, never build a volume from the incompatible images.
 */
export function validateSeriesGeometry(
  images: VolumeImageInput[],
): ValidateSeriesResult {
  if (!Array.isArray(images) || images.length < 2) {
    return fail(
      'too-few-slices',
      `validateSeriesGeometry: a volume needs at least 2 slices, got ${Array.isArray(images) ? images.length : 0}`,
    );
  }

  // Missing / unusable geometry on any slice.
  for (let i = 0; i < images.length; i++) {
    const geom = images[i].geometry;
    const status = geom ? calibrationStatus(geom) : null;
    if (!status || !status.calibrated) {
      const reasons = status ? status.reasons : ['geometry is null'];
      return fail(
        'missing-geometry',
        `validateSeriesGeometry: slice ${i} has no usable geometry (${reasons.join('; ')})`,
      );
    }
  }

  const geoms = images.map((img) => img.geometry as ImageGeometry);

  // Dimensions must agree.
  const rows = images[0].rows;
  const cols = images[0].columns;
  for (let i = 0; i < images.length; i++) {
    if (images[i].rows !== rows || images[i].columns !== cols) {
      return fail(
        'inconsistent-dimensions',
        `validateSeriesGeometry: slice ${i} is ${images[i].rows}x${images[i].columns}, expected ${rows}x${cols}`,
      );
    }
    if (images[i].pixelData.length !== rows * cols) {
      return fail(
        'inconsistent-dimensions',
        `validateSeriesGeometry: slice ${i} pixelData length ${images[i].pixelData.length} !== rows*cols (${rows * cols})`,
      );
    }
  }

  // Orientation (IOP) must agree with the first slice.
  const [refX, refY] = geoms[0].imageOrientationPatient;
  for (let i = 1; i < geoms.length; i++) {
    const [x, y] = geoms[i].imageOrientationPatient;
    if (
      !vecClose(x, refX, VOLUME_TOLERANCES.orientation) ||
      !vecClose(y, refY, VOLUME_TOLERANCES.orientation)
    ) {
      return fail(
        'inconsistent-orientation',
        `validateSeriesGeometry: slice ${i} ImageOrientationPatient differs from slice 0 by more than ${VOLUME_TOLERANCES.orientation}`,
      );
    }
  }

  // PixelSpacing must agree with the first slice.
  const [refRowSpacing, refColSpacing] = geoms[0].pixelSpacing;
  for (let i = 1; i < geoms.length; i++) {
    const [rs, cs] = geoms[i].pixelSpacing;
    if (
      Math.abs(rs - refRowSpacing) > VOLUME_TOLERANCES.pixelSpacing ||
      Math.abs(cs - refColSpacing) > VOLUME_TOLERANCES.pixelSpacing
    ) {
      return fail(
        'inconsistent-pixel-spacing',
        `validateSeriesGeometry: slice ${i} PixelSpacing [${rs}, ${cs}] differs from slice 0 [${refRowSpacing}, ${refColSpacing}] by more than ${VOLUME_TOLERANCES.pixelSpacing} mm`,
      );
    }
  }

  // Slice positions along the (shared) slice normal, ascending.
  const normal = sliceNormal(geoms[0]);
  const positioned = geoms.map((g, i) => ({
    index: i,
    position: slicePosition(g),
  }));
  positioned.sort((a, b) => a.position - b.position || a.index - b.index);

  const spacings: number[] = [];
  for (let i = 1; i < positioned.length; i++) {
    spacings.push(positioned[i].position - positioned[i - 1].position);
  }

  // Duplicates first: two positions within tolerance are one slice twice.
  for (const s of spacings) {
    if (s <= VOLUME_TOLERANCES.duplicatePosition) {
      return fail(
        'duplicate-slice',
        `validateSeriesGeometry: two slices share a position (spacing ${s.toFixed(6)} mm <= ${VOLUME_TOLERANCES.duplicatePosition} mm)`,
      );
    }
  }

  const medianSpacing = median(spacings);

  // Gap: a spacing at or above 1.5x the median means a missing slice.
  for (const s of spacings) {
    if (s >= VOLUME_TOLERANCES.gapMultiple * medianSpacing) {
      return fail(
        'slice-gap',
        `validateSeriesGeometry: slice spacing ${s.toFixed(4)} mm is >= ${VOLUME_TOLERANCES.gapMultiple}x the median spacing ${medianSpacing.toFixed(4)} mm (missing slice)`,
      );
    }
  }

  // Non-uniform spacing: any spacing off the median by more than tolerance.
  for (const s of spacings) {
    if (Math.abs(s - medianSpacing) > VOLUME_TOLERANCES.sliceSpacing) {
      return fail(
        'non-uniform-spacing',
        `validateSeriesGeometry: slice spacing ${s.toFixed(4)} mm differs from the median spacing ${medianSpacing.toFixed(4)} mm by more than ${VOLUME_TOLERANCES.sliceSpacing} mm`,
      );
    }
  }

  // Rescale provenance must agree when present on every slice.
  let rescaleSlope: number | null = null;
  let rescaleIntercept: number | null = null;
  const slopes = images.map((img) => img.rescaleSlope);
  const intercepts = images.map((img) => img.rescaleIntercept);
  if (slopes.every((s) => typeof s === 'number')) {
    rescaleSlope = slopes[0] as number;
    if (!slopes.every((s) => s === rescaleSlope)) {
      return fail(
        'inconsistent-rescale',
        'validateSeriesGeometry: RescaleSlope differs between slices',
      );
    }
  }
  if (intercepts.every((b) => typeof b === 'number')) {
    rescaleIntercept = intercepts[0] as number;
    if (!intercepts.every((b) => b === rescaleIntercept)) {
      return fail(
        'inconsistent-rescale',
        'validateSeriesGeometry: RescaleIntercept differs between slices',
      );
    }
  }

  const origin = geoms[positioned[0].index].imagePositionPatient;
  const sliceData: VolumeSlice[] = positioned.map(({ index, position }) => ({
    positionMm: position - slicePosition(geoms[positioned[0].index]),
    pixelData: images[index].pixelData,
    paddingMask: images[index].paddingMask,
    sopInstanceUID: images[index].sopInstanceUID,
  }));

  const volume: Volume = {
    rows,
    columns: cols,
    slices: images.length,
    rowSpacing: refRowSpacing,
    colSpacing: refColSpacing,
    sliceSpacing: medianSpacing,
    sliceThickness: null,
    origin: [...origin] as Vec3,
    rowDirection: [...refX] as Vec3,
    colDirection: [...refY] as Vec3,
    sliceNormal: normal,
    slicePositions: sliceData.map((s) => s.positionMm),
    sliceData,
    rescaleSlope,
    rescaleIntercept,
  };
  return { ok: true, volume };
}

/**
 * Assemble a validated volume descriptor, or throw.
 * The thrown Error carries `.code: VolumeErrorCode` so callers can
 * branch on the refusal reason without parsing the message.
 */
export function buildVolume(images: VolumeImageInput[]): Volume {
  const result = validateSeriesGeometry(images);
  if (!result.ok) {
    const err = new Error(result.message) as Error & { code: VolumeErrorCode };
    err.code = result.errorCode;
    throw err;
  }
  return result.volume;
}

export type MprPlane = 'axial' | 'coronal' | 'sagittal';

/** Fractional (row, col) in a reformatted plane + the plane index. */
export interface MprSample {
  plane: MprPlane;
  /** Nearest plane index (integer). */
  planeIndex: number;
  /** Fractional row in the reformatted plane. */
  row: number;
  /** Fractional column in the reformatted plane. */
  col: number;
}

/**
 * Validate that a volume carries finite, non-degenerate, positive spacings
 * and non-coplanar patient-space basis vectors (F-011).
 */
export function volumeHasValidBasis(volume: Volume): boolean {
  if (
    !(volume.rows > 0) ||
    !(volume.columns > 0) ||
    !(volume.slices > 0) ||
    !(volume.rowSpacing > 0) ||
    !(volume.colSpacing > 0) ||
    !(volume.sliceSpacing > 0)
  ) {
    return false;
  }
  const vecs = [volume.origin, volume.rowDirection, volume.colDirection, volume.sliceNormal];
  for (const v of vecs) {
    if (!Number.isFinite(v[0]) || !Number.isFinite(v[1]) || !Number.isFinite(v[2])) {
      return false;
    }
  }
  const rx = volume.rowDirection;
  const cy = volume.colDirection;
  const sz = volume.sliceNormal;
  // Cross(rx, cy) . sz
  const cx = rx[1] * cy[2] - rx[2] * cy[1];
  const cyv = rx[2] * cy[0] - rx[0] * cy[2];
  const cz = rx[0] * cy[1] - rx[1] * cy[0];
  const det = cx * sz[0] + cyv * sz[1] + cz * sz[2];
  if (!Number.isFinite(det) || Math.abs(det) < 1e-6) return false;
  return true;
}

/**
 * Exact patient-space LPS point for continuous `(slice, row, col)` indices:
 * `origin + col * colSpacing * rowDirection + row * rowSpacing * colDirection + slice * sliceSpacing * sliceNormal`.
 * Returns `null` if the volume basis is invalid/degenerate.
 */
export function volumeVoxelToPatient(
  volume: Volume,
  slice: number,
  row: number,
  col: number,
): Vec3 | null {
  if (!volumeHasValidBasis(volume)) return null;
  if (!Number.isFinite(slice) || !Number.isFinite(row) || !Number.isFinite(col)) return null;
  return [
    volume.origin[0] +
      col * volume.colSpacing * volume.rowDirection[0] +
      row * volume.rowSpacing * volume.colDirection[0] +
      slice * volume.sliceSpacing * volume.sliceNormal[0],
    volume.origin[1] +
      col * volume.colSpacing * volume.rowDirection[1] +
      row * volume.rowSpacing * volume.colDirection[1] +
      slice * volume.sliceSpacing * volume.sliceNormal[1],
    volume.origin[2] +
      col * volume.colSpacing * volume.rowDirection[2] +
      row * volume.rowSpacing * volume.colDirection[2] +
      slice * volume.sliceSpacing * volume.sliceNormal[2],
  ];
}

/**
 * Inverse transform from patient-space LPS point to continuous `(slice, row, col)`
 * using the full 3x3 direction+spacing matrix (never assuming axis alignment).
 * Returns `null` when the volume basis is degenerate/singular.
 */
export function volumePatientToVoxel(
  volume: Volume,
  point: Vec3,
): { slice: number; row: number; col: number } | null {
  if (!volumeHasValidBasis(volume)) return null;
  if (!Number.isFinite(point[0]) || !Number.isFinite(point[1]) || !Number.isFinite(point[2])) {
    return null;
  }
  const ax = volume.colSpacing * volume.rowDirection[0];
  const ay = volume.colSpacing * volume.rowDirection[1];
  const az = volume.colSpacing * volume.rowDirection[2];
  const bx = volume.rowSpacing * volume.colDirection[0];
  const by = volume.rowSpacing * volume.colDirection[1];
  const bz = volume.rowSpacing * volume.colDirection[2];
  const cx = volume.sliceSpacing * volume.sliceNormal[0];
  const cy = volume.sliceSpacing * volume.sliceNormal[1];
  const cz = volume.sliceSpacing * volume.sliceNormal[2];

  const det =
    ax * (by * cz - bz * cy) -
    bx * (ay * cz - az * cy) +
    cx * (ay * bz - az * by);
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;

  const dx = point[0] - volume.origin[0];
  const dy = point[1] - volume.origin[1];
  const dz = point[2] - volume.origin[2];

  const col =
    (dx * (by * cz - bz * cy) - bx * (dy * cz - dz * cy) + cx * (dy * bz - dz * by)) / det;
  const row =
    (ax * (dy * cz - dz * cy) - dx * (ay * cz - az * cy) + cx * (ay * dz - az * dy)) / det;
  const slice =
    (ax * (by * dz - bz * dy) - bx * (ay * dz - az * dy) + dx * (ay * bz - az * by)) / det;

  return { slice, row, col };
}

/** Patient-space center of the volume along all three oriented axes. */
export function volumeCenterPatient(volume: Volume): Vec3 | null {
  return volumeVoxelToPatient(
    volume,
    (volume.slices - 1) / 2,
    (volume.rows - 1) / 2,
    (volume.columns - 1) / 2,
  );
}

/** Three default centerline waypoints spanning first -> center -> last slice along `sliceNormal`. */
export function defaultCenterlineWaypoints(volume: Volume): [Vec3, Vec3, Vec3] | null {
  const mr = (volume.rows - 1) / 2;
  const mc = (volume.columns - 1) / 2;
  const p0 = volumeVoxelToPatient(volume, 0, mr, mc);
  const p1 = volumeVoxelToPatient(volume, (volume.slices - 1) / 2, mr, mc);
  const p2 = volumeVoxelToPatient(volume, volume.slices - 1, mr, mc);
  if (!p0 || !p1 || !p2) return null;
  return [p0, p1, p2];
}

/**
 * Fractional volume coordinates of a patient-space point:
 * fx = columns, fy = rows, fz = slice index (all fractional, 0-based,
 * pixel/voxel-centre convention). Returns null when the point lies
 * outside the volume bounds (no clamping, no invented coordinate).
 */
export function volumeCoordinates(
  volume: Volume,
  point: Vec3,
): { fx: number; fy: number; fz: number } | null {
  const solved = volumePatientToVoxel(volume, point);
  if (!solved) return null;
  const { col: fx, row: fy, slice: fz } = solved;
  const eps = 1e-6;
  if (
    fx < -0.5 - eps ||
    fx > volume.columns - 0.5 + eps ||
    fy < -0.5 - eps ||
    fy > volume.rows - 0.5 + eps ||
    fz < -0.5 - eps ||
    fz > volume.slices - 0.5 + eps
  ) {
    return null;
  }
  return { fx, fy, fz };
}

/**
 * Given a patient-space point, return its (row, col) in a reformatted
 * axial / coronal / sagittal plane and the plane index (nearest index).
 * Returns null when the point is outside the volume.
 */
export function sampleMprPoint(
  volume: Volume,
  plane: MprPlane,
  point: Vec3,
): MprSample | null {
  const coords = volumeCoordinates(volume, point);
  if (!coords) {
    return null;
  }
  const { fx, fy, fz } = coords;
  switch (plane) {
    case 'axial':
      return { plane, planeIndex: Math.round(fz), row: fy, col: fx };
    case 'coronal':
      return { plane, planeIndex: Math.round(fy), row: fz, col: fx };
    case 'sagittal':
      return { plane, planeIndex: Math.round(fx), row: fz, col: fy };
  }
}

/**
 * Plane index only, for a patient-space point on the given MPR plane
 * (nearest index). Returns null when the point is outside the volume.
 * Convenience wrapper over sampleMprPoint for crosshair sync.
 */
export function mprPlaneIndex(
  volume: Volume,
  plane: MprPlane,
  point: Vec3,
): number | null {
  const sample = sampleMprPoint(volume, plane, point);
  return sample ? sample.planeIndex : null;
}

export type ProjectionMode = 'mip' | 'minip' | 'avgip';

export interface ProjectionResult {
  plane: MprPlane;
  mode: ProjectionMode;
  /** Output rows (axial: volume rows; coronal/sagittal: volume slices). */
  rows: number;
  /** Output cols (axial/coronal: volume cols; sagittal: volume rows). */
  cols: number;
  /** Row-major values, length rows * cols; index = row * cols + col. */
  values: Float32Array;
  /** Slab bounds as given (mm along the collapse axis from the origin). */
  slabStartMm: number;
  slabEndMm: number;
  /** Indices along the collapsed axis that were included. */
  includedIndices: number[];
}

/**
 * Pure projection over a slab of the volume.
 *
 * `slabStart` / `slabEnd` are patient-space mm along the collapse axis
 * (axial: along the slice normal; coronal: along the column direction;
 * sagittal: along the row direction). An index is included iff its
 * CENTRE coordinate falls inside [slabStart, slabEnd] inclusive. MIP
 * takes the max, MinIP the min, AvgIP the arithmetic mean over the
 * included indices.
 *
 * @throws RangeError when the slab includes no index (empty slab),
 * when slabStart > slabEnd, or when the mode is unknown.
 */
export function computeProjection(
  volume: Volume,
  plane: MprPlane,
  slabStart: number,
  slabEnd: number,
  mode: ProjectionMode,
): ProjectionResult {
  if (!Number.isFinite(slabStart) || !Number.isFinite(slabEnd)) {
    throw new RangeError(
      `computeProjection: slab bounds must be finite, got [${slabStart}, ${slabEnd}]`,
    );
  }
  if (slabStart > slabEnd) {
    throw new RangeError(
      `computeProjection: slabStart (${slabStart}) > slabEnd (${slabEnd})`,
    );
  }
  if (mode !== 'mip' && mode !== 'minip' && mode !== 'avgip') {
    throw new RangeError(`computeProjection: unknown mode '${String(mode)}'`);
  }

  // Collapse axis: which volume axis is projected away, its extent,
  // and the patient-space coordinate (mm along the collapse axis) of
  // each index on it. The collapse axis passes through the volume
  // origin, so index k sits at dot(origin, axis) + k * spacing.
  // A3-04: the setup / inclusion / reduction live in shared helpers
  // (projectionSetup, includedSlabIndices, reduceProjectionValues)
  // so computeProjection and the sampled computeProjectionAtPoint
  // can never drift apart.
  const setup = projectionSetup(volume, plane);
  const { collapsedCount, collapsedSpacing, collapsedBaseMm, outRows, outCols, valueAt } = setup;

  const includedIndices = includedSlabIndices(
    collapsedCount,
    collapsedSpacing,
    collapsedBaseMm,
    slabStart,
    slabEnd,
    plane,
  );

  const values = new Float32Array(outRows * outCols);
  for (let r = 0; r < outRows; r++) {
    for (let c = 0; c < outCols; c++) {
      values[r * outCols + c] = reduceProjectionValues(
        mode,
        includedIndices,
        (k) => valueAt(r, c, k),
      );
    }
  }

  return {
    plane,
    mode,
    rows: outRows,
    cols: outCols,
    values,
    slabStartMm: slabStart,
    slabEndMm: slabEnd,
    includedIndices,
  };
}

/**
 * A3-04 — the shared collapse-axis setup for computeProjection and
 * computeProjectionAtPoint, so the two can never drift apart: which
 * axis is projected away, its extent, the patient-space coordinate
 * of each index on it, the output shape, and the voxel reader
 * `valueAt(outRow, outCol, collapsedIndex)`.
 */
interface ProjectionSetup {
  collapsedCount: number;
  collapsedSpacing: number;
  collapsedBaseMm: number;
  outRows: number;
  outCols: number;
  valueAt: (outRow: number, outCol: number, k: number) => number;
}

function projectionSetup(volume: Volume, plane: MprPlane): ProjectionSetup {
  if (plane === 'axial') {
    return {
      collapsedCount: volume.slices,
      collapsedSpacing: volume.sliceSpacing,
      collapsedBaseMm: dot(volume.origin, volume.sliceNormal),
      outRows: volume.rows,
      outCols: volume.columns,
      valueAt: (r, c, k) => volume.sliceData[k].pixelData[r * volume.columns + c],
    };
  }
  if (plane === 'coronal') {
    return {
      collapsedCount: volume.rows,
      collapsedSpacing: volume.rowSpacing,
      collapsedBaseMm: dot(volume.origin, volume.colDirection),
      outRows: volume.slices,
      outCols: volume.columns,
      valueAt: (s, c, k) => volume.sliceData[s].pixelData[k * volume.columns + c],
    };
  }
  return {
    collapsedCount: volume.columns,
    collapsedSpacing: volume.colSpacing,
    collapsedBaseMm: dot(volume.origin, volume.rowDirection),
    outRows: volume.slices,
    outCols: volume.rows,
    valueAt: (s, r, k) => volume.sliceData[s].pixelData[r * volume.columns + k],
  };
}

/**
 * The slab's included indices: an index is included iff its CENTRE
 * coordinate falls inside [slabStart, slabEnd] inclusive. Throws
 * RangeError on an empty slab (same contract as computeProjection).
 */
function includedSlabIndices(
  collapsedCount: number,
  collapsedSpacing: number,
  collapsedBaseMm: number,
  slabStart: number,
  slabEnd: number,
  plane: MprPlane,
): number[] {
  const includedIndices: number[] = [];
  for (let k = 0; k < collapsedCount; k++) {
    const centreMm = collapsedBaseMm + k * collapsedSpacing;
    if (centreMm >= slabStart - 1e-9 && centreMm <= slabEnd + 1e-9) {
      includedIndices.push(k);
    }
  }
  if (includedIndices.length === 0) {
    throw new RangeError(
      `computeProjection: empty slab [${slabStart}, ${slabEnd}] mm on the ${plane} plane includes no ${plane === 'axial' ? 'slice' : plane === 'coronal' ? 'row' : 'column'} centre`,
    );
  }
  return includedIndices;
}

/** Reduce one output pixel's slab values: max (MIP), min (MinIP) or mean (AvgIP). */
function reduceProjectionValues(
  mode: ProjectionMode,
  includedIndices: number[],
  valueAt: (k: number) => number,
): number {
  let acc = valueAt(includedIndices[0]);
  if (mode === 'avgip') {
    let sum = acc;
    for (let i = 1; i < includedIndices.length; i++) {
      sum += valueAt(includedIndices[i]);
    }
    acc = sum / includedIndices.length;
  } else if (mode === 'mip') {
    for (let i = 1; i < includedIndices.length; i++) {
      const v = valueAt(includedIndices[i]);
      if (v > acc) acc = v;
    }
  } else {
    for (let i = 1; i < includedIndices.length; i++) {
      const v = valueAt(includedIndices[i]);
      if (v < acc) acc = v;
    }
  }
  return acc;
}

/**
 * A3-04 — the sampled cross-check for large volumes: the projection
 * value at ONE output pixel (the crosshair's row/col), computed with
 * exactly the same slab inclusion and reduction as computeProjection
 * (same setup, same included indices, same reduce) but touching only
 * the collapsed-axis column at that pixel — O(slab depth) work
 * instead of O(rows x cols x slab depth). A >1M-voxel volume's
 * full-slab projection is never computed for the check, yet the
 * displayed value at the crosshair is still independently verified
 * against the volume data, and the UI labels the check as sampled
 * (crosshair column only) instead of silently skipping it.
 *
 * @throws RangeError on the same conditions as computeProjection
 * (non-finite bounds, reversed slab, unknown mode, empty slab), and
 * on an out-of-range output pixel.
 */
export function computeProjectionAtPoint(
  volume: Volume,
  plane: MprPlane,
  slabStart: number,
  slabEnd: number,
  mode: ProjectionMode,
  outRow: number,
  outCol: number,
): number {
  if (!Number.isFinite(slabStart) || !Number.isFinite(slabEnd)) {
    throw new RangeError(
      `computeProjection: slab bounds must be finite, got [${slabStart}, ${slabEnd}]`,
    );
  }
  if (slabStart > slabEnd) {
    throw new RangeError(
      `computeProjection: slabStart (${slabStart}) > slabEnd (${slabEnd})`,
    );
  }
  if (mode !== 'mip' && mode !== 'minip' && mode !== 'avgip') {
    throw new RangeError(`computeProjection: unknown mode '${String(mode)}'`);
  }
  const setup = projectionSetup(volume, plane);
  if (
    !Number.isInteger(outRow) || !Number.isInteger(outCol) ||
    outRow < 0 || outRow >= setup.outRows ||
    outCol < 0 || outCol >= setup.outCols
  ) {
    throw new RangeError(
      `computeProjectionAtPoint: output pixel (${outRow}, ${outCol}) is outside the ${plane} projection (${setup.outRows}x${setup.outCols})`,
    );
  }
  const includedIndices = includedSlabIndices(
    setup.collapsedCount,
    setup.collapsedSpacing,
    setup.collapsedBaseMm,
    slabStart,
    slabEnd,
    plane,
  );
  return reduceProjectionValues(mode, includedIndices, (k) =>
    setup.valueAt(outRow, outCol, k),
  );
}
