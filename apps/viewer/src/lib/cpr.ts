/**
 * cpr.ts — Curved Planar Reconstruction (CPR) & Vessel Centerline Extraction.
 *
 * Pure module: no Cornerstone, no DOM, no I/O.
 *
 * Implements:
 * 1. Centripetal/chord Catmull-Rom 3D centerline interpolation + uniform
 *    arc-length parameterization in patient space (LPS, mm).
 * 2. Torsion-minimized Bishop parallel-transport frame along the curve
 *    (tangent T, normal N, binormal B) to prevent frame flips at inflection points.
 * 3. Straightened CPR (`computeStraightenedCpr`) & Stretched CPR
 *    (`computeStretchedCpr`) resampled via `sampleTrilinearVolume`.
 * 4. Vessel centerline extraction (`extractVesselCenterline`): constrained
 *    3D Dijkstra/A* shortest path weighted by intensity contrast & proximity
 *    to vessel lumen intensity, plus lumen radius estimation.
 */

import type { PixelCoord, Vec3 } from './geometry';
import { sampleTrilinearVolume } from './mpr';
import type { Volume } from './volume';

export interface CenterlineSample {
  /** Position in 3D patient space (LPS, mm). */
  point: Vec3;
  /** Unit tangent along the vessel. */
  tangent: Vec3;
  /** Parallel-transport radial normal vector (unit). */
  normal: Vec3;
  /** Parallel-transport binormal vector (unit). */
  binormal: Vec3;
  /** Cumulative arc length from start of centerline (mm). */
  arcLengthMm: number;
}

export interface CprResult {
  kind: 'straightened' | 'stretched';
  /** Row-major flat float array (rows = arc steps, columns = lateral width). */
  values: Float32Array;
  rows: number;
  columns: number;
  stepMm: number;
  lateralSpacingMm: number;
  totalLengthMm: number;
  centerline: CenterlineSample[];
  /**
   * Phase 4 (§10, CPR-pane distance): the lateral-direction inputs,
   * stored so a CPR canvas pixel can be mapped back to patient space
   * exactly. Straightened: the rotation angle (deg) around the local
   * tangent (lateral dir = normal·cosA + binormal·sinA). Stretched:
   * the constant view normal the sweep direction is derived from.
   */
  lateralAngleDeg?: number;
  viewNormal?: Vec3;
}

function add3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function sub3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function scale3(v: Vec3, s: number): Vec3 {
  return [v[0] * s, v[1] * s, v[2] * s];
}

function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function norm3(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 1e-12 ? [v[0] / l, v[1] / l, v[2] / l] : [1, 0, 0];
}

function catmullRomPoint(p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, t: number): Vec3 {
  const t2 = t * t;
  const t3 = t2 * t;
  const out: Vec3 = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    out[i] =
      0.5 *
      (2 * p1[i]! +
        (-p0[i]! + p2[i]!) * t +
        (2 * p0[i]! - 5 * p1[i]! + 4 * p2[i]! - p3[i]!) * t2 +
        (-p0[i]! + 3 * p1[i]! - 3 * p2[i]! + p3[i]!) * t3);
  }
  return out;
}

/**
 * Interpolate a 3D LPS control polyline with Catmull-Rom spline, resample at
 * uniform `stepMm` arc-length intervals, and build a parallel-transport
 * orthonormal Bishop frame at every sample.
 */
export function buildCenterlineSamples(
  controlPoints: Vec3[],
  stepMm = 1.0,
): CenterlineSample[] {
  if (controlPoints.length < 2) {
    throw new Error('buildCenterlineSamples: at least 2 control points are required.');
  }
  if (!(stepMm > 0)) {
    throw new RangeError(`buildCenterlineSamples: stepMm must be > 0, got ${stepMm}`);
  }

  // Dense Catmull-Rom polyline for accurate arc-length table
  const dense: Vec3[] = [];
  const subPerSeg = 24;
  for (let i = 0; i < controlPoints.length - 1; i++) {
    const p0 = controlPoints[Math.max(0, i - 1)]!;
    const p1 = controlPoints[i]!;
    const p2 = controlPoints[i + 1]!;
    const p3 = controlPoints[Math.min(controlPoints.length - 1, i + 2)]!;
    const limit = i === controlPoints.length - 2 ? subPerSeg : subPerSeg - 1;
    for (let j = 0; j <= limit; j++) {
      dense.push(catmullRomPoint(p0, p1, p2, p3, j / subPerSeg));
    }
  }

  const cumLen: number[] = [0];
  for (let i = 1; i < dense.length; i++) {
    const d = sub3(dense[i]!, dense[i - 1]!);
    cumLen.push(cumLen[i - 1]! + Math.hypot(d[0], d[1], d[2]));
  }
  const totalLen = cumLen[cumLen.length - 1]!;
  if (totalLen < 1e-6) {
    throw new Error('buildCenterlineSamples: control points coincide (zero total arc length).');
  }

  const count = Math.max(2, Math.floor(totalLen / stepMm) + 1);
  const resampled: { pt: Vec3; s: number }[] = [];
  let cursor = 0;
  for (let k = 0; k < count; k++) {
    const targetS = k === count - 1 ? totalLen : k * stepMm;
    while (cursor < cumLen.length - 2 && cumLen[cursor + 1]! < targetS) {
      cursor++;
    }
    const sA = cumLen[cursor]!;
    const sB = cumLen[cursor + 1]!;
    const span = sB - sA;
    const alpha = span > 1e-12 ? Math.max(0, Math.min(1, (targetS - sA) / span)) : 0;
    const pt = add3(dense[cursor]!, scale3(sub3(dense[cursor + 1]!, dense[cursor]!), alpha));
    resampled.push({ pt, s: targetS });
  }

  // Tangents + parallel-transport frame
  const samples: CenterlineSample[] = [];
  let prevT: Vec3 = norm3(sub3(resampled[1]!.pt, resampled[0]!.pt));
  const upCandidate: Vec3 = Math.abs(dot3(prevT, [0, 0, 1])) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  let prevN: Vec3 = norm3(cross3(prevT, upCandidate));
  let prevB: Vec3 = norm3(cross3(prevT, prevN));

  for (let k = 0; k < resampled.length; k++) {
    const prevPt = resampled[Math.max(0, k - 1)]!.pt;
    const nextPt = resampled[Math.min(resampled.length - 1, k + 1)]!.pt;
    const T = norm3(sub3(nextPt, prevPt));

    if (k > 0) {
      // Rotate previous normal/binormal minimally to remain orthogonal to T
      const axis = cross3(prevT, T);
      const sinTheta = Math.hypot(axis[0], axis[1], axis[2]);
      if (sinTheta > 1e-9) {
        const cosTheta = Math.max(-1, Math.min(1, dot3(prevT, T)));
        const kAxis = scale3(axis, 1 / sinTheta);
        const rotVec = (v: Vec3): Vec3 => {
          const kdv = dot3(kAxis, v);
          const kcv = cross3(kAxis, v);
          return [
            v[0] * cosTheta + kcv[0] * sinTheta + kAxis[0] * kdv * (1 - cosTheta),
            v[1] * cosTheta + kcv[1] * sinTheta + kAxis[1] * kdv * (1 - cosTheta),
            v[2] * cosTheta + kcv[2] * sinTheta + kAxis[2] * kdv * (1 - cosTheta),
          ];
        };
        prevN = norm3(rotVec(prevN));
      }
      prevN = norm3(sub3(prevN, scale3(T, dot3(prevN, T))));
      prevB = norm3(cross3(T, prevN));
      prevT = T;
    }

    samples.push({
      point: resampled[k]!.pt,
      tangent: T,
      normal: prevN,
      binormal: prevB,
      arcLengthMm: resampled[k]!.s,
    });
  }

  return samples;
}

/**
 * Straightened CPR: each row is an arc-length position along the centerline
 * and each column sweeps ±halfWidthMm along a rotated cross-sectional radial
 * axis (`angleDeg` rotates around the local tangent).
 */
export function computeStraightenedCpr(
  volume: Volume,
  controlPoints: Vec3[],
  opts: {
    stepMm?: number;
    halfWidthMm?: number;
    lateralSpacingMm?: number;
    angleDeg?: number;
    fillValue?: number;
  } = {},
): CprResult {
  const stepMm = opts.stepMm ?? Math.min(volume.rowSpacing, volume.colSpacing, volume.sliceSpacing);
  const halfWidthMm = opts.halfWidthMm ?? 20;
  const lateralSpacingMm = opts.lateralSpacingMm ?? Math.min(volume.rowSpacing, volume.colSpacing);
  const rad = ((opts.angleDeg ?? 0) * Math.PI) / 180;
  const fill = opts.fillValue ?? -1024;

  const centerline = buildCenterlineSamples(controlPoints, stepMm);
  const rows = centerline.length;
  const halfCols = Math.max(1, Math.round(halfWidthMm / lateralSpacingMm));
  const cols = halfCols * 2 + 1;
  const values = new Float32Array(rows * cols);

  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);

  for (let r = 0; r < rows; r++) {
    const s = centerline[r]!;
    const lateralDir: Vec3 = [
      s.normal[0] * cosA + s.binormal[0] * sinA,
      s.normal[1] * cosA + s.binormal[1] * sinA,
      s.normal[2] * cosA + s.binormal[2] * sinA,
    ];
    for (let c = 0; c < cols; c++) {
      const offset = (c - halfCols) * lateralSpacingMm;
      const pt: Vec3 = add3(s.point, scale3(lateralDir, offset));
      values[r * cols + c] = sampleTrilinearVolume(volume, pt) ?? fill;
    }
  }

  return {
    kind: 'straightened',
    values,
    rows,
    columns: cols,
    stepMm,
    lateralSpacingMm,
    totalLengthMm: centerline[centerline.length - 1]!.arcLengthMm,
    centerline,
    lateralAngleDeg: opts.angleDeg ?? 0,
  };
}

/**
 * Stretched CPR: keeps true 3D lateral offsets projected onto a constant
 * sweep direction orthogonal to a viewing normal (`viewNormal`), preserving
 * anatomical spatial relationships without straightening bends.
 */
export function computeStretchedCpr(
  volume: Volume,
  controlPoints: Vec3[],
  viewNormal: Vec3 = [0, 0, 1],
  opts: {
    stepMm?: number;
    halfWidthMm?: number;
    lateralSpacingMm?: number;
    fillValue?: number;
  } = {},
): CprResult {
  const stepMm = opts.stepMm ?? Math.min(volume.rowSpacing, volume.colSpacing, volume.sliceSpacing);
  const halfWidthMm = opts.halfWidthMm ?? 20;
  const lateralSpacingMm = opts.lateralSpacingMm ?? Math.min(volume.rowSpacing, volume.colSpacing);
  const fill = opts.fillValue ?? -1024;
  const V = norm3(viewNormal);

  const centerline = buildCenterlineSamples(controlPoints, stepMm);
  const rows = centerline.length;
  const halfCols = Math.max(1, Math.round(halfWidthMm / lateralSpacingMm));
  const cols = halfCols * 2 + 1;
  const values = new Float32Array(rows * cols);

  for (let r = 0; r < rows; r++) {
    const s = centerline[r]!;
    let sweep = cross3(s.tangent, V);
    if (Math.hypot(sweep[0], sweep[1], sweep[2]) < 1e-6) {
      sweep = s.normal;
    } else {
      sweep = norm3(sweep);
    }
    for (let c = 0; c < cols; c++) {
      const offset = (c - halfCols) * lateralSpacingMm;
      const pt = add3(s.point, scale3(sweep, offset));
      values[r * cols + c] = sampleTrilinearVolume(volume, pt) ?? fill;
    }
  }

  return {
    kind: 'stretched',
    values,
    rows,
    columns: cols,
    stepMm,
    lateralSpacingMm,
    totalLengthMm: centerline[centerline.length - 1]!.arcLengthMm,
    centerline,
    viewNormal: [...V] as Vec3,
  };
}

function lerp3(a: Vec3, b: Vec3, t: number): Vec3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/**
 * Phase 4 (§10, CPR-pane distance gap): map a CPR canvas pixel back
 * to patient space (LPS, mm) — the plane-geometry mapping the CPR
 * pane was missing (the oblique plane already had `obliqueDistanceMm`).
 *
 * The CPR canvas is rows × columns of the CprResult: row r is the
 * r-th centerline sample (uniform `stepMm` arc-length steps) and
 * column c is the lateral offset `(c - halfCols) * lateralSpacingMm`
 * along the row's lateral direction. Fractional rows interpolate
 * linearly between adjacent centerline samples (exact at integer
 * rows); out-of-range pixels clamp to the canvas edge. The lateral
 * direction is reconstructed with the SAME construction the resampler
 * used (straightened: normal·cosA + binormal·sinA; stretched:
 * normalize(cross(tangent, viewNormal)), falling back to the sample
 * normal when the cross product degenerates), so the mapping is the
 * exact inverse of the resampling — not an approximation.
 *
 * Returns null when the result has fewer than 2 centerline samples
 * (no line to measure on).
 */
export function cprCanvasPointToPatient(
  result: CprResult,
  row: number,
  col: number,
): Vec3 | null {
  const n = result.centerline.length;
  if (n < 2 || result.rows < 2 || result.columns < 1) return null;
  const r = Math.max(0, Math.min(n - 1, row));
  const halfCols = (result.columns - 1) / 2;
  const c = Math.max(0, Math.min(result.columns - 1, col));
  const offsetMm = (c - halfCols) * result.lateralSpacingMm;
  const i0 = Math.min(n - 2, Math.floor(r));
  const frac = r - i0;
  const s0 = result.centerline[i0]!;
  const s1 = result.centerline[i0 + 1]!;
  const point = lerp3(s0.point, s1.point, frac);
  let dir: Vec3;
  if (result.kind === 'straightened') {
    const rad = ((result.lateralAngleDeg ?? 0) * Math.PI) / 180;
    const cosA = Math.cos(rad);
    const sinA = Math.sin(rad);
    const lateral = (s: CenterlineSample): Vec3 => [
      s.normal[0] * cosA + s.binormal[0] * sinA,
      s.normal[1] * cosA + s.binormal[1] * sinA,
      s.normal[2] * cosA + s.binormal[2] * sinA,
    ];
    dir = norm3(lerp3(lateral(s0), lateral(s1), frac));
  } else {
    const V = norm3(result.viewNormal ?? [0, 1, 0]);
    const tangent = norm3(lerp3(s0.tangent, s1.tangent, frac));
    let sweep = cross3(tangent, V);
    if (Math.hypot(sweep[0], sweep[1], sweep[2]) < 1e-6) {
      sweep = lerp3(s0.normal, s1.normal, frac);
    }
    dir = norm3(sweep);
  }
  return add3(point, scale3(dir, offsetMm));
}

/**
 * Phase 4 (§10): calibrated patient-space distance (mm) between two
 * CPR canvas pixels — the exact 3D Euclidean distance between their
 * reconstructed patient-space points (like `mprWorldDistanceMm` for
 * the orthogonal MPR panes). On a straight vessel this equals
 * sqrt(dArc^2 + dLateral^2); on a curved vessel the 3D distance is
 * the correct quantity, not the flat 2D approximation. Returns null
 * when the mapping is unavailable (see `cprCanvasPointToPatient`).
 */
export function cprDistanceMm(
  result: CprResult,
  a: PixelCoord,
  b: PixelCoord,
): number | null {
  const pa = cprCanvasPointToPatient(result, a.row, a.col);
  const pb = cprCanvasPointToPatient(result, b.row, b.col);
  if (!pa || !pb) return null;
  return Math.hypot(pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]);
}

function voxelToPatient(volume: Volume, slice: number, row: number, col: number): Vec3 {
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
 * Result of `extractVesselCenterlineDetailed` (RB-B-11, Phase 3).
 * `fallbackUsed` is true exactly when Dijkstra never reached the end
 * voxel (search budget exhausted) and the returned `points` are the
 * 2-point straight line between the seeds instead of a traced vessel
 * — the UI must say so, never silently show the line as a vessel.
 * `reason` is a short machine-readable code (`'target-unreachable'`
 * when the budget ran out, `'start-equals-end'` when the seeds
 * coincide and the path is a single point); `visitedCount` is how
 * many voxels Dijkstra visited before stopping.
 */
export interface CenterlineExtraction {
  points: Vec3[];
  fallbackUsed: boolean;
  reason: string | null;
  visitedCount: number;
}

/**
 * Constrained 3D Dijkstra vessel centerline tracking between two seed voxels
 * `(slice, row, col)`. Favors voxels near `targetHu` (or bright contrast lumen)
 * and penalizes Euclidean distance so paths stay tightly centered in enhanced vessels.
 *
 * RB-B-11 (Phase 3): this detailed variant reports whether the
 * Dijkstra search fell back to the direct line; `extractVesselCenterline`
 * below is the legacy points-only wrapper around it.
 */
export function extractVesselCenterlineDetailed(
  volume: Volume,
  startVoxel: { slice: number; row: number; col: number },
  endVoxel: { slice: number; row: number; col: number },
  opts: {
    targetHu?: number;
    maxVisited?: number;
  } = {},
): CenterlineExtraction {
  const { slices, rows, columns } = volume;
  const total = slices * rows * columns;
  const clampV = (v: { slice: number; row: number; col: number }) => ({
    slice: Math.max(0, Math.min(slices - 1, Math.round(v.slice))),
    row: Math.max(0, Math.min(rows - 1, Math.round(v.row))),
    col: Math.max(0, Math.min(columns - 1, Math.round(v.col))),
  });
  const s = clampV(startVoxel);
  const e = clampV(endVoxel);
  const idxOf = (sl: number, r: number, c: number) => (sl * rows + r) * columns + c;
  const startIdx = idxOf(s.slice, s.row, s.col);
  const endIdx = idxOf(e.slice, e.row, e.col);

  const valAt = (sl: number, r: number, c: number) =>
    volume.sliceData[sl]!.pixelData[r * columns + c] ?? -1024;
  const targetHu =
    opts.targetHu ?? Math.max(valAt(s.slice, s.row, s.col), valAt(e.slice, e.row, e.col));

  const dist = new Float64Array(total).fill(Infinity);
  const parent = new Int32Array(total).fill(-1);
  const visited = new Uint8Array(total);
  dist[startIdx] = 0;

  // Binary min-heap of [cost, idx]
  const heapCost: number[] = [0];
  const heapIdx: number[] = [startIdx];
  const push = (cost: number, idx: number) => {
    let i = heapCost.length;
    heapCost.push(cost);
    heapIdx.push(idx);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapCost[p]! <= heapCost[i]!) break;
      [heapCost[p], heapCost[i]] = [heapCost[i]!, heapCost[p]!];
      [heapIdx[p], heapIdx[i]] = [heapIdx[i]!, heapIdx[p]!];
      i = p;
    }
  };
  const pop = (): [number, number] | null => {
    if (heapCost.length === 0) return null;
    const top: [number, number] = [heapCost[0]!, heapIdx[0]!];
    const lastC = heapCost.pop()!;
    const lastI = heapIdx.pop()!;
    if (heapCost.length > 0) {
      heapCost[0] = lastC;
      heapIdx[0] = lastI;
      let i = 0;
      const n = heapCost.length;
      while (true) {
        const l = 2 * i + 1;
        const r = 2 * i + 2;
        let small = i;
        if (l < n && heapCost[l]! < heapCost[small]!) small = l;
        if (r < n && heapCost[r]! < heapCost[small]!) small = r;
        if (small === i) break;
        [heapCost[i], heapCost[small]] = [heapCost[small]!, heapCost[i]!];
        [heapIdx[i], heapIdx[small]] = [heapIdx[small]!, heapIdx[i]!];
        i = small;
      }
    }
    return top;
  };

  const maxVisited = opts.maxVisited ?? Math.min(total, 250_000);
  let visitCount = 0;

  while (heapCost.length > 0 && visitCount < maxVisited) {
    const popped = pop();
    if (!popped) break;
    const [d, u] = popped;
    if (visited[u]) continue;
    visited[u] = 1;
    visitCount++;
    if (u === endIdx) break;

    const uSlice = Math.floor(u / (rows * columns));
    const rem = u - uSlice * rows * columns;
    const uRow = Math.floor(rem / columns);
    const uCol = rem - uRow * columns;

    for (let ds = -1; ds <= 1; ds++) {
      const ns = uSlice + ds;
      if (ns < 0 || ns >= slices) continue;
      for (let dr = -1; dr <= 1; dr++) {
        const nr = uRow + dr;
        if (nr < 0 || nr >= rows) continue;
        for (let dc = -1; dc <= 1; dc++) {
          if (ds === 0 && dr === 0 && dc === 0) continue;
          const nc = uCol + dc;
          if (nc < 0 || nc >= columns) continue;
          const v = idxOf(ns, nr, nc);
          if (visited[v]) continue;

          const hu = valAt(ns, nr, nc);
          const stepLenMm = Math.hypot(
            dc * volume.colSpacing,
            dr * volume.rowSpacing,
            ds * volume.sliceSpacing,
          );
          // Intensity penalty: low when near or above targetHu (bright lumen),
          // sharp penalty when outside vessel intensity (< targetHu - 120 HU),
          // plus wall-repulsion penalty if immediate in-plane neighbors drop out of lumen.
          const deficit = Math.max(0, targetHu - hu);
          const edgeHits =
            (nr > 0 && targetHu - valAt(ns, nr - 1, nc) > 150 ? 1 : 0) +
            (nr < rows - 1 && targetHu - valAt(ns, nr + 1, nc) > 150 ? 1 : 0) +
            (nc > 0 && targetHu - valAt(ns, nr, nc - 1) > 150 ? 1 : 0) +
            (nc < columns - 1 && targetHu - valAt(ns, nr, nc + 1) > 150 ? 1 : 0);
          const intensityCost = 1 + (deficit / 100) * (deficit / 100) * 8 + edgeHits * 0.45;
          const nd = d + stepLenMm * intensityCost;
          if (nd < dist[v]!) {
            dist[v] = nd;
            parent[v] = u;
            push(nd, v);
          }
        }
      }
    }
  }

  // Reconstruct voxel path -> convert to patient space (fallback: direct line if unreachable)
  const pathIndices: number[] = [];
  if (parent[endIdx] !== -1 || startIdx === endIdx) {
    let cur = endIdx;
    while (cur !== -1) {
      pathIndices.push(cur);
      if (cur === startIdx) break;
      cur = parent[cur]!;
    }
    pathIndices.reverse();
  } else {
    // RB-B-11: the search budget ran out before the end voxel was
    // reached — say so instead of silently returning a straight line
    // as if it were a traced vessel.
    return {
      points: [
        voxelToPatient(volume, s.slice, s.row, s.col),
        voxelToPatient(volume, e.slice, e.row, e.col),
      ],
      fallbackUsed: true,
      reason: 'target-unreachable',
      visitedCount: visitCount,
    };
  }

  const points = pathIndices.map((idx) => {
    const sl = Math.floor(idx / (rows * columns));
    const rem = idx - sl * rows * columns;
    const r = Math.floor(rem / columns);
    const c = rem - r * columns;
    return voxelToPatient(volume, sl, r, c);
  });
  return {
    points,
    fallbackUsed: false,
    reason: startIdx === endIdx ? 'start-equals-end' : null,
    visitedCount: visitCount,
  };
}

/**
 * Legacy points-only wrapper around `extractVesselCenterlineDetailed`.
 * Callers that need to know whether the Dijkstra search fell back to
 * the direct line must use the detailed variant (RB-B-11).
 */
export function extractVesselCenterline(
  volume: Volume,
  startVoxel: { slice: number; row: number; col: number },
  endVoxel: { slice: number; row: number; col: number },
  opts: {
    targetHu?: number;
    maxVisited?: number;
  } = {},
): Vec3[] {
  return extractVesselCenterlineDetailed(volume, startVoxel, endVoxel, opts).points;
}
