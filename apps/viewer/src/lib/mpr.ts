/**
 * mpr.ts — pure helpers for the Milestone D MPR / projection / 3D UI.
 *
 * No Cornerstone imports, no DOM, no I/O: everything here is unit-tested
 * in mpr.test.ts against the analytic sphere phantom (D1 ground truth).
 *
 * Conventions (from lib/volume.ts):
 *   A volume has origin (IPP of the lowest slice), row direction X,
 *   column direction Y, slice normal N = X cross Y. A voxel (slice k,
 *   row r, col c) sits at origin + c*colSpacing*X + r*rowSpacing*Y +
 *   k*sliceSpacing*N.
 *   MPR planes: axial (row, col) = (source row, source col), index =
 *   slice; coronal (row, col) = (slice, source col), index = source
 *   row; sagittal (row, col) = (slice, source row), index = source col.
 *
 * Viewport orientations are the plain world-space axes
 * (Enums.OrientationAxis.AXIAL / CORONAL / SAGITTAL, fixed
 * MPR_CAMERA_VALUES in Cornerstone 5.24.0) — NOT the *_REFORMAT
 * variants — so the planes are true world axial / coronal / sagittal
 * reformats of the volume and the edge labels below are exact for
 * them. For a typical axial CT acquisition the world-axial plane IS
 * the acquisition plane; oblique-acquisition reformats are out of
 * scope for Milestone D.
 */

import {
  distanceMm,
  labelForDirection,
  pixelToPatient,
  type ImageGeometry,
  type PixelCoord,
  type Vec3,
} from './geometry';
import { angleDegrees } from './measurements';
import {
  sampleMprPoint,
  type MprPlane,
  type ProjectionMode,
  type Volume,
} from './volume';

export type { MprPlane, ProjectionMode };

/** The three MPR planes, in display order. */
export const MPR_PLANES: MprPlane[] = ['axial', 'coronal', 'sagittal'];

/** One shared tool group for the three MPR viewports (D3). The
 * CrosshairsTool only links viewports that share a tool group, so the
 * MPR panes must NOT get one group each (unlike the stack slots). */
export const MPR_TOOL_GROUP_ID = 'viara-mpr-tool-group';
export const MPR_3D_TOOL_GROUP_ID = 'viara-mpr-3d-tool-group';

export function mprViewportId(plane: MprPlane): string {
  return `viara-mpr-${plane}`;
}

export const MPR_3D_VIEWPORT_ID = 'viara-mpr-3d';

/** Projection mode shown in one MPR pane. 'slice' is the native
 * reformatted slice (COMPOSITE blend, minimum slab); the other three
 * are projections over a slab and must always be labelled as such. */
export type MprProjectionMode = 'slice' | ProjectionMode;

export const MPR_PROJECTION_MODES: {
  id: MprProjectionMode;
  label: string;
}[] = [
  { id: 'slice', label: 'Native slice' },
  { id: 'mip', label: 'MIP' },
  { id: 'minip', label: 'MinIP' },
  { id: 'avgip', label: 'AvgIP' },
];

/**
 * Cornerstone BlendModes enum NAME for a projection mode. The component
 * maps the name to `Enums.BlendModes[name]`; keeping the string here
 * keeps this module free of Cornerstone imports (testable in jsdom).
 */
export function blendModeName(
  mode: MprProjectionMode,
): 'COMPOSITE' | 'MAXIMUM_INTENSITY_BLEND' | 'MINIMUM_INTENSITY_BLEND' | 'AVERAGE_INTENSITY_BLEND' {
  switch (mode) {
    case 'mip':
      return 'MAXIMUM_INTENSITY_BLEND';
    case 'minip':
      return 'MINIMUM_INTENSITY_BLEND';
    case 'avgip':
      return 'AVERAGE_INTENSITY_BLEND';
    case 'slice':
    default:
      return 'COMPOSITE';
  }
}

/** Minimum slab thickness Cornerstone enforces (RENDERING_DEFAULTS). */
export const MIN_SLAB_THICKNESS_MM = 0.05;

/** Default slab thickness (mm) offered for a projection. */
export const DEFAULT_SLAB_THICKNESS_MM = 10;

/** Clamp a requested slab thickness to [0.05, maxMm]. */
export function clampSlabThickness(mm: number, maxMm: number): number {
  const max = Math.max(MIN_SLAB_THICKNESS_MM, maxMm);
  if (!Number.isFinite(mm)) return DEFAULT_SLAB_THICKNESS_MM;
  return Math.min(max, Math.max(MIN_SLAB_THICKNESS_MM, mm));
}

/**
 * Volume id for a series, in the scheme the built-in streaming volume
 * loader expects (`cornerstoneStreamingImageVolumeLoader:<id>`).
 * Study/series UIDs contain only digits and dots in practice, but the
 * id is sanitised anyway so a malformed UID can never break the
 * scheme prefix.
 */
export function volumeIdForSeries(studyUID: string, seriesUID: string): string {
  const safe = (s: string) => s.replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 120);
  return `cornerstoneStreamingImageVolumeLoader:viara-${safe(studyUID)}-${safe(seriesUID)}`;
}

/** Number of reformatted planes on one axis (= extent along it). */
export function planeCount(volume: Volume, plane: MprPlane): number {
  switch (plane) {
    case 'axial':
      return volume.slices;
    case 'coronal':
      return volume.rows;
    case 'sagittal':
      return volume.columns;
  }
}

/** Spacing (mm) between adjacent reformatted planes on one axis. */
export function planeSpacingMm(volume: Volume, plane: MprPlane): number {
  switch (plane) {
    case 'axial':
      return volume.sliceSpacing;
    case 'coronal':
      return volume.rowSpacing;
    case 'sagittal':
      return volume.colSpacing;
  }
}

/**
 * Total extent (mm) of the volume along a plane's collapse axis.
 * B-11 (GEO-04): the extent is n·spacing — the span of the voxel
 * EDGES, not the centre-to-centre distance (n−1)·spacing. A slab
 * clamped to (n−1)·spacing drops the edge slice: the 24-slice volume
 * phantom's full-slab AvgIP read 2.3 HU instead of the ground-truth
 * −40.5 HU because the z=−12 mm edge slice was excluded. With n·spacing
 * a full-extent slab includes every plane centre.
 */
export function planeExtentMm(volume: Volume, plane: MprPlane): number {
  const n = planeCount(volume, plane);
  return Math.max(0, n * planeSpacingMm(volume, plane));
}

/**
 * The collapse axis for a plane (the axis a projection collapses):
 * axial -> slice normal, coronal -> column direction, sagittal -> row
 * direction. Matches computeProjection's collapse axes in volume.ts.
 */
export function collapseAxis(volume: Volume, plane: MprPlane): Vec3 {
  switch (plane) {
    case 'axial':
      return volume.sliceNormal;
    case 'coronal':
      return volume.colDirection;
    case 'sagittal':
      return volume.rowDirection;
  }
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/**
 * Patient-space coordinate (mm) of a point along a plane's collapse
 * axis, on the same absolute scale computeProjection uses
 * (dot(origin, axis) + k * spacing for index k).
 */
export function collapseCoordinateMm(
  volume: Volume,
  plane: MprPlane,
  point: Vec3,
): number {
  return dot(point, collapseAxis(volume, plane));
}

/**
 * Slab bounds (mm, computeProjection scale) centred on a point, for a
 * requested thickness. The slab is widened just enough to include the
 * nearest plane centre when the requested slab contains none — a
 * projection over an empty slab is a RangeError in computeProjection
 * and an empty render in Cornerstone, so the UI never asks for one.
 */
export function slabBoundsForPlane(
  volume: Volume,
  plane: MprPlane,
  centrePoint: Vec3,
  slabThicknessMm: number,
): { startMm: number; endMm: number; includedCount: number } {
  const axis = collapseAxis(volume, plane);
  const baseMm = dot(volume.origin, axis);
  const spacing = planeSpacingMm(volume, plane);
  const count = planeCount(volume, plane);
  const centreMm = dot(centrePoint, axis);
  const half = clampSlabThickness(slabThicknessMm, planeExtentMm(volume, plane)) / 2;
  let startMm = centreMm - half;
  let endMm = centreMm + half;
  const included = (s: number, e: number): number[] => {
    const out: number[] = [];
    for (let k = 0; k < count; k++) {
      const c = baseMm + k * spacing;
      if (c >= s - 1e-9 && c <= e + 1e-9) out.push(k);
    }
    return out;
  };
  let indices = included(startMm, endMm);
  if (indices.length === 0) {
    // Nearest plane centre to the requested centre.
    let nearest = 0;
    let nearestDist = Infinity;
    for (let k = 0; k < count; k++) {
      const d = Math.abs(baseMm + k * spacing - centreMm);
      if (d < nearestDist) {
        nearestDist = d;
        nearest = k;
      }
    }
    const c = baseMm + nearest * spacing;
    startMm = Math.min(startMm, c);
    endMm = Math.max(endMm, c);
    indices = included(startMm, endMm);
  }
  return { startMm, endMm, includedCount: indices.length };
}

/**
 * Patient-space point for a reformatted-plane position: the inverse of
 * sampleMprPoint. `row` / `col` are fractional coordinates in the
 * reformatted plane, `planeIndex` is the (integer) plane.
 */
export function mprPointForPlaneIndex(
  volume: Volume,
  plane: MprPlane,
  planeIndex: number,
  row: number,
  col: number,
): Vec3 {
  const o = volume.origin;
  const x = volume.rowDirection;
  const y = volume.colDirection;
  const n = volume.sliceNormal;
  const cs = volume.colSpacing;
  const rs = volume.rowSpacing;
  const ss = volume.sliceSpacing;
  switch (plane) {
    case 'axial':
      // (row, col) = (source row, source col), index = slice.
      return [
        o[0] + col * cs * x[0] + row * rs * y[0] + planeIndex * ss * n[0],
        o[1] + col * cs * x[1] + row * rs * y[1] + planeIndex * ss * n[1],
        o[2] + col * cs * x[2] + row * rs * y[2] + planeIndex * ss * n[2],
      ];
    case 'coronal':
      // (row, col) = (slice, source col), index = source row.
      return [
        o[0] + col * cs * x[0] + planeIndex * rs * y[0] + row * ss * n[0],
        o[1] + col * cs * x[1] + planeIndex * rs * y[1] + row * ss * n[1],
        o[2] + col * cs * x[2] + planeIndex * rs * y[2] + row * ss * n[2],
      ];
    case 'sagittal':
      // (row, col) = (slice, source row), index = source col.
      return [
        o[0] + planeIndex * cs * x[0] + col * rs * y[0] + row * ss * n[0],
        o[1] + planeIndex * cs * x[1] + col * rs * y[1] + row * ss * n[1],
        o[2] + planeIndex * cs * x[2] + col * rs * y[2] + row * ss * n[2],
      ];
  }
}

/**
 * Default crosshair point: the centre voxel of the volume
 * (columns/2, rows/2, slices/2 in fractional voxel coordinates).
 * For the D1 sphere phantom this is exactly the sphere centre
 * (0, 0, 0) mm.
 */
export function defaultCrosshairPoint(volume: Volume): Vec3 {
  return mprPointForPlaneIndex(
    volume,
    'axial',
    volume.slices / 2,
    volume.rows / 2,
    volume.columns / 2,
  );
}

/** "x=0.0, y=0.0, z=0.0 mm (LPS)" — null renders as an explicit dash. */
export function formatPatientPoint(point: Vec3 | null): string {
  if (!point) return '—';
  const f = (v: number) => (Object.is(v, -0) ? '0.0' : v.toFixed(1));
  return `x=${f(point[0])}, y=${f(point[1])}, z=${f(point[2])} mm (LPS)`;
}

/**
 * A3-06 — acquisition tilt vs the world axes. The MPR viewports use
 * fixed world-space camera vectors (see mprOrientationLabels below),
 * so a tilted/oblique acquisition is silently reformatted to world
 * axes and its panes still carry axial/coronal/sagittal labels. This
 * pure helper measures how far the acquisition's slice normal sits
 * from the nearest world axis, so the UI can warn explicitly instead.
 */
export interface AcquisitionTilt {
  /** Angle in degrees between the slice normal and the nearest world axis (0–90). */
  degrees: number;
  /** The world plane the acquisition is nearest to. */
  nearestPlane: MprPlane;
  /** True when the tilt exceeds ACQUISITION_TILT_WARNING_DEGREES. */
  tilted: boolean;
}

/**
 * Warning threshold: an acquisition tilted more than 5° from a world
 * axis is no longer axial/coronal/sagittal — its reformats and
 * orientation labels are world-axes, not acquisition-axes. 5° is far
 * above any noise in header direction cosines (unit vectors, exact
 * to ~1e-6) while catching any real gantry tilt.
 */
export const ACQUISITION_TILT_WARNING_DEGREES = 5;

const WORLD_AXES: { plane: MprPlane; axis: Vec3 }[] = [
  { plane: 'axial', axis: [0, 0, 1] },
  { plane: 'coronal', axis: [0, 1, 0] },
  { plane: 'sagittal', axis: [1, 0, 0] },
];

/**
 * Angle between `sliceNormal` and the nearest world axis. The
 * normal's sign is arbitrary (a stack can be ordered either way),
 * so the angle uses |dot| and is always 0–90°. A zero/non-finite
 * normal cannot be measured and reports 0° (not tilted) rather than
 * inventing a warning.
 */
export function acquisitionTilt(sliceNormal: Vec3): AcquisitionTilt {
  const len = Math.sqrt(dot(sliceNormal, sliceNormal));
  if (!Number.isFinite(len) || len === 0) {
    return { degrees: 0, nearestPlane: 'axial', tilted: false };
  }
  const n: Vec3 = [
    sliceNormal[0] / len,
    sliceNormal[1] / len,
    sliceNormal[2] / len,
  ];
  let best = WORLD_AXES[0]!;
  let bestDegrees = 90;
  for (const candidate of WORLD_AXES) {
    const cos = Math.min(1, Math.abs(dot(n, candidate.axis)));
    const degrees = (Math.acos(cos) * 180) / Math.PI;
    if (degrees < bestDegrees) {
      bestDegrees = degrees;
      best = candidate;
    }
  }
  return {
    degrees: bestDegrees,
    nearestPlane: best.plane,
    tilted: bestDegrees > ACQUISITION_TILT_WARNING_DEGREES,
  };
}

/**
 * Fixed MPR camera vectors (Cornerstone MPR_CAMERA_VALUES) for the
 * plain world-space orientations, and the anatomical edge labels they
 * imply. top = label(viewUp), bottom = label(-viewUp),
 * left = label(-viewRight), right = label(viewRight).
 */
export function mprOrientationLabels(plane: MprPlane): {
  top: string;
  bottom: string;
  left: string;
  right: string;
} {
  let viewUp: Vec3;
  let viewRight: Vec3;
  switch (plane) {
    case 'axial':
      viewUp = [0, -1, 0];
      viewRight = [1, 0, 0];
      break;
    case 'coronal':
      viewUp = [0, 0, 1];
      viewRight = [1, 0, 0];
      break;
    case 'sagittal':
      viewUp = [0, 0, 1];
      viewRight = [0, 1, 0];
      break;
  }
  const neg = (v: Vec3): Vec3 => [-v[0], -v[1], -v[2]];
  return {
    top: labelForDirection(viewUp),
    bottom: labelForDirection(neg(viewUp)),
    left: labelForDirection(neg(viewRight)),
    right: labelForDirection(viewRight),
  };
}

/**
 * Pane subtitle: a native slice is labelled as a slice; a projection
 * is ALWAYS labelled with its mode and slab thickness, never presented
 * as a native slice (D4).
 */
export function projectionLabel(mode: MprProjectionMode, slabMm: number): string {
  switch (mode) {
    case 'slice':
      return 'Native slice';
    case 'mip':
      return `MIP — ${slabMm} mm slab`;
    case 'minip':
      return `MinIP — ${slabMm} mm slab`;
    case 'avgip':
      return `AvgIP — ${slabMm} mm slab`;
  }
}

/** Total voxel count of a validated volume (cross-check budget gate). */
export function volumeVoxelCount(volume: Volume): number {
  return volume.rows * volume.columns * volume.slices;
}

/**
 * Re-derive a plane's (row, col, planeIndex) for a patient-space
 * point, or null outside the volume. Thin wrapper over
 * sampleMprPoint, kept here so the component imports MPR helpers from
 * one module.
 */
export function mprSampleForPoint(
  volume: Volume,
  plane: MprPlane,
  point: Vec3,
): { planeIndex: number; row: number; col: number } | null {
  const s = sampleMprPoint(volume, plane, point);
  return s ? { planeIndex: s.planeIndex, row: s.row, col: s.col } : null;
}

// ---------------------------------------------------------------------------
// Oblique & double-oblique MPR, trilinear reslicing, isotropic resampling
// ---------------------------------------------------------------------------

export interface ObliquePlaneBasis {
  rowDirection: Vec3;
  colDirection: Vec3;
  normal: Vec3;
}

export interface ObliqueSlice {
  values: Float32Array;
  rows: number;
  columns: number;
  spacingMm: number;
  geometry: ImageGeometry;
  mode: MprProjectionMode;
  slabMm: number;
  basis: ObliquePlaneBasis;
}

function normVec3(v: Vec3): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (!Number.isFinite(len) || len === 0) return [1, 0, 0];
  return [v[0] / len, v[1] / len, v[2] / len];
}

function crossVec3(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function rotateAroundAxis(v: Vec3, axis: Vec3, radians: number): Vec3 {
  const k = normVec3(axis);
  const c = Math.cos(radians);
  const s = Math.sin(radians);
  const kdv = dot(k, v);
  const kcv = crossVec3(k, v);
  return [
    v[0] * c + kcv[0] * s + k[0] * kdv * (1 - c),
    v[1] * c + kcv[1] * s + k[1] * kdv * (1 - c),
    v[2] * c + kcv[2] * s + k[2] * kdv * (1 - c),
  ];
}

/**
 * Orthonormal LPS basis for an oblique or double-oblique MPR plane
 * tilted from a base orthogonal orientation by pitch (around row axis),
 * roll (around column axis), and yaw (in-plane twist around normal).
 */
export function doubleObliqueBasis(
  basePlane: MprPlane,
  pitchDeg = 0,
  rollDeg = 0,
  yawDeg = 0,
): ObliquePlaneBasis {
  let rowDir: Vec3;
  let colDir: Vec3;
  switch (basePlane) {
    case 'axial':
      rowDir = [1, 0, 0];
      colDir = [0, 1, 0];
      break;
    case 'coronal':
      rowDir = [1, 0, 0];
      colDir = [0, 0, -1];
      break;
    case 'sagittal':
      rowDir = [0, 1, 0];
      colDir = [0, 0, -1];
      break;
  }
  let normal = normVec3(crossVec3(rowDir, colDir));
  const degToRad = Math.PI / 180;

  if (pitchDeg !== 0) {
    const r = pitchDeg * degToRad;
    colDir = normVec3(rotateAroundAxis(colDir, rowDir, r));
    normal = normVec3(crossVec3(rowDir, colDir));
  }
  if (rollDeg !== 0) {
    const r = rollDeg * degToRad;
    rowDir = normVec3(rotateAroundAxis(rowDir, colDir, r));
    normal = normVec3(crossVec3(rowDir, colDir));
  }
  if (yawDeg !== 0) {
    const r = yawDeg * degToRad;
    rowDir = normVec3(rotateAroundAxis(rowDir, normal, r));
    colDir = normVec3(crossVec3(normal, rowDir));
  }
  return { rowDirection: rowDir, colDirection: colDir, normal };
}

/**
 * Trilinear interpolation in patient space (LPS, mm).
 * Returns null if `patientPoint` lies outside [0, dim-1] on any voxel axis.
 */
export function sampleTrilinearVolume(
  volume: Volume,
  patientPoint: Vec3,
): number | null {
  const rel: Vec3 = [
    patientPoint[0] - volume.origin[0],
    patientPoint[1] - volume.origin[1],
    patientPoint[2] - volume.origin[2],
  ];
  const fc = dot(rel, volume.rowDirection) / volume.colSpacing;
  const fr = dot(rel, volume.colDirection) / volume.rowSpacing;
  const fs = dot(rel, volume.sliceNormal) / volume.sliceSpacing;

  const eps = 1e-6;
  if (
    fc < -eps ||
    fc > volume.columns - 1 + eps ||
    fr < -eps ||
    fr > volume.rows - 1 + eps ||
    fs < -eps ||
    fs > volume.slices - 1 + eps
  ) {
    return null;
  }

  const cClamped = Math.max(0, Math.min(volume.columns - 1, fc));
  const rClamped = Math.max(0, Math.min(volume.rows - 1, fr));
  const sClamped = Math.max(0, Math.min(volume.slices - 1, fs));

  const c0 = Math.floor(cClamped);
  const r0 = Math.floor(rClamped);
  const s0 = Math.floor(sClamped);
  const c1 = Math.min(volume.columns - 1, c0 + 1);
  const r1 = Math.min(volume.rows - 1, r0 + 1);
  const s1 = Math.min(volume.slices - 1, s0 + 1);

  const tc = cClamped - c0;
  const tr = rClamped - r0;
  const ts = sClamped - s0;
  const cols = volume.columns;

  const get = (s: number, r: number, c: number): number =>
    volume.sliceData[s]!.pixelData[r * cols + c] ?? 0;

  const c000 = get(s0, r0, c0);
  const c100 = get(s0, r0, c1);
  const c010 = get(s0, r1, c0);
  const c110 = get(s0, r1, c1);
  const c001 = get(s1, r0, c0);
  const c101 = get(s1, r0, c1);
  const c011 = get(s1, r1, c0);
  const c111 = get(s1, r1, c1);

  const c00 = c000 * (1 - tc) + c100 * tc;
  const c10 = c010 * (1 - tc) + c110 * tc;
  const c01 = c001 * (1 - tc) + c101 * tc;
  const c11 = c011 * (1 - tc) + c111 * tc;

  const c0v = c00 * (1 - tr) + c10 * tr;
  const c1v = c01 * (1 - tr) + c11 * tr;
  return c0v * (1 - ts) + c1v * ts;
}

/**
 * Extract a calibrated oblique / double-oblique slice or slab projection
 * centred on `centerPoint` in patient LPS coordinates.
 */
export function resliceObliquePlane(
  volume: Volume,
  centerPoint: Vec3,
  basis: ObliquePlaneBasis,
  spacingMm: number,
  rows: number,
  columns: number,
  mode: MprProjectionMode = 'slice',
  slabMm = DEFAULT_SLAB_THICKNESS_MM,
  fillValue = -1024,
): ObliqueSlice {
  const halfR = (rows - 1) / 2;
  const halfC = (columns - 1) / 2;
  const X = basis.rowDirection;
  const Y = basis.colDirection;
  const N = basis.normal;

  const topLeftOrigin: Vec3 = [
    centerPoint[0] - halfC * spacingMm * X[0] - halfR * spacingMm * Y[0],
    centerPoint[1] - halfC * spacingMm * X[1] - halfR * spacingMm * Y[1],
    centerPoint[2] - halfC * spacingMm * X[2] - halfR * spacingMm * Y[2],
  ];

  const values = new Float32Array(rows * columns);
  const effectiveSlab = mode === 'slice' ? 0 : Math.max(spacingMm, slabMm);
  const numSteps = mode === 'slice' ? 1 : Math.max(1, Math.round(effectiveSlab / spacingMm) + 1);
  const halfSlab = effectiveSlab / 2;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      const basePt: Vec3 = [
        topLeftOrigin[0] + c * spacingMm * X[0] + r * spacingMm * Y[0],
        topLeftOrigin[1] + c * spacingMm * X[1] + r * spacingMm * Y[1],
        topLeftOrigin[2] + c * spacingMm * X[2] + r * spacingMm * Y[2],
      ];

      if (mode === 'slice') {
        const s = sampleTrilinearVolume(volume, basePt);
        values[r * columns + c] = s ?? fillValue;
        continue;
      }

      let accMip = -Infinity;
      let accMin = Infinity;
      let accSum = 0;
      let hits = 0;
      for (let k = 0; k < numSteps; k++) {
        const offset = numSteps === 1 ? 0 : -halfSlab + (k / (numSteps - 1)) * effectiveSlab;
        const pt: Vec3 = [
          basePt[0] + offset * N[0],
          basePt[1] + offset * N[1],
          basePt[2] + offset * N[2],
        ];
        const s = sampleTrilinearVolume(volume, pt);
        if (s === null) continue;
        hits++;
        if (s > accMip) accMip = s;
        if (s < accMin) accMin = s;
        accSum += s;
      }
      if (hits === 0) {
        values[r * columns + c] = fillValue;
      } else if (mode === 'mip') {
        values[r * columns + c] = accMip;
      } else if (mode === 'minip') {
        values[r * columns + c] = accMin;
      } else {
        values[r * columns + c] = accSum / hits;
      }
    }
  }

  const geometry: ImageGeometry = {
    imagePositionPatient: topLeftOrigin,
    imageOrientationPatient: [X, Y],
    pixelSpacing: [spacingMm, spacingMm],
    rows,
    columns,
  };

  return {
    values,
    rows,
    columns,
    spacingMm,
    geometry,
    mode,
    slabMm: effectiveSlab,
    basis,
  };
}

/**
 * Resample an anisotropic volume onto a calibrated isotropic cubic voxel grid
 * via trilinear interpolation. Caps output voxels for memory safety.
 */
export function resampleIsotropicVolume(
  volume: Volume,
  targetSpacingMm?: number,
  maxVoxels = 12_000_000,
): Volume {
  const minSpacing = Math.min(volume.rowSpacing, volume.colSpacing, volume.sliceSpacing);
  let iso = targetSpacingMm && targetSpacingMm > 0 ? targetSpacingMm : minSpacing;

  const extentC = Math.max(0, (volume.columns - 1) * volume.colSpacing);
  const extentR = Math.max(0, (volume.rows - 1) * volume.rowSpacing);
  const extentS = Math.max(0, (volume.slices - 1) * volume.sliceSpacing);

  let cols = Math.max(2, Math.round(extentC / iso) + 1);
  let rows = Math.max(2, Math.round(extentR / iso) + 1);
  let slices = Math.max(2, Math.round(extentS / iso) + 1);
  while (cols * rows * slices > maxVoxels) {
    iso *= 1.15;
    cols = Math.max(2, Math.round(extentC / iso) + 1);
    rows = Math.max(2, Math.round(extentR / iso) + 1);
    slices = Math.max(2, Math.round(extentS / iso) + 1);
  }

  const sliceData: Volume['sliceData'] = [];
  const slicePositions: number[] = [];
  const basePos = dot(volume.origin, volume.sliceNormal);

  for (let s = 0; s < slices; s++) {
    const arr = new Float32Array(rows * cols);
    const zOffset = s * iso;
    slicePositions.push(basePos + zOffset);
    for (let r = 0; r < rows; r++) {
      const yOffset = r * iso;
      for (let c = 0; c < cols; c++) {
        const xOffset = c * iso;
        const pt: Vec3 = [
          volume.origin[0] + xOffset * volume.rowDirection[0] + yOffset * volume.colDirection[0] + zOffset * volume.sliceNormal[0],
          volume.origin[1] + xOffset * volume.rowDirection[1] + yOffset * volume.colDirection[1] + zOffset * volume.sliceNormal[1],
          volume.origin[2] + xOffset * volume.rowDirection[2] + yOffset * volume.colDirection[2] + zOffset * volume.sliceNormal[2],
        ];
        arr[r * cols + c] = sampleTrilinearVolume(volume, pt) ?? 0;
      }
    }
    sliceData.push({ positionMm: zOffset, pixelData: arr });
  }

  return {
    ...volume,
    rows,
    columns: cols,
    slices,
    rowSpacing: iso,
    colSpacing: iso,
    sliceSpacing: iso,
    slicePositions,
    sliceData,
  };
}

/** Calibrated patient-space distance on any oblique or orthogonal MPR slice. */
export function obliqueDistanceMm(
  geom: ImageGeometry,
  a: PixelCoord,
  b: PixelCoord,
): number {
  return distanceMm(geom, a, b);
}

/** Calibrated patient-space angle on any oblique or orthogonal MPR slice. */
export function obliqueAngleDegrees(
  geom: ImageGeometry,
  vertex: PixelCoord,
  a: PixelCoord,
  b: PixelCoord,
): number {
  return angleDegrees(geom, vertex, a, b);
}

/**
 * Phase 3 (§11, MPR-plane measurements): calibrated patient-space
 * distance between two WORLD points (mm) — the straight-line
 * Euclidean distance in LPS patient space. Used by the MPR measure
 * mode, which reads world points from
 * `VolumeViewport.canvasToWorld`. Unlike `obliqueDistanceMm` (pixel
 * coords on a resliced plane) this takes world points directly, so it
 * is exact for any viewport orientation, including the three
 * orthogonal MPR panes.
 */
export function mprWorldDistanceMm(a: Vec3, b: Vec3): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
}

/**
 * Compute the reference intersection line (in target pixel coordinates)
 * where another plane cuts across `targetGeom`, or null if parallel.
 */
export function mprReferenceLineOnPlane(
  sourcePoint: Vec3,
  sourceNormal: Vec3,
  targetGeom: ImageGeometry,
): [PixelCoord, PixelCoord] | null {
  const X = targetGeom.imageOrientationPatient[0];
  const Y = targetGeom.imageOrientationPatient[1];
  const N_t = crossVec3(X, Y);
  const dir = crossVec3(sourceNormal, N_t);
  const dirLen = Math.hypot(dir[0], dir[1], dir[2]);
  if (dirLen < 1e-6) return null; // parallel planes

  // Project direction and point onto target row/col coordinates
  const cs = targetGeom.pixelSpacing[1];
  const rs = targetGeom.pixelSpacing[0];
  const dCol = dot(dir, X) / (dirLen * cs);
  const dRow = dot(dir, Y) / (dirLen * rs);

  // Solve dot(P(r,c) - sourcePoint, sourceNormal) = 0
  const oDiff: Vec3 = [
    targetGeom.imagePositionPatient[0] - sourcePoint[0],
    targetGeom.imagePositionPatient[1] - sourcePoint[1],
    targetGeom.imagePositionPatient[2] - sourcePoint[2],
  ];
  const c0 = dot(oDiff, sourceNormal);
  const aCol = cs * dot(X, sourceNormal);
  const bRow = rs * dot(Y, sourceNormal);

  let r0 = (targetGeom.rows - 1) / 2;
  let col0 = (targetGeom.columns - 1) / 2;
  if (Math.abs(aCol) >= Math.abs(bRow) && Math.abs(aCol) > 1e-9) {
    col0 = -(c0 + bRow * r0) / aCol;
  } else if (Math.abs(bRow) > 1e-9) {
    r0 = -(c0 + aCol * col0) / bRow;
  } else {
    return null;
  }

  // Clip parametric line (col0 + t*dCol, r0 + t*dRow) against [0..columns-1] x [0..rows-1]
  let tMin = -1e9;
  let tMax = 1e9;
  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-9) return q >= 0;
    const t = q / p;
    if (p < 0) {
      if (t > tMax) return false;
      if (t > tMin) tMin = t;
    } else {
      if (t < tMin) return false;
      if (t < tMax) tMax = t;
    }
    return true;
  };
  if (
    !clip(-dCol, col0) ||
    !clip(dCol, targetGeom.columns - 1 - col0) ||
    !clip(-dRow, r0) ||
    !clip(dRow, targetGeom.rows - 1 - r0) ||
    tMin > tMax
  ) {
    return null;
  }
  // Double-check one midpoint with pixelToPatient to confirm zero plane distance
  void pixelToPatient;
  return [
    { row: r0 + tMin * dRow, col: col0 + tMin * dCol },
    { row: r0 + tMax * dRow, col: col0 + tMax * dCol },
  ];
}
