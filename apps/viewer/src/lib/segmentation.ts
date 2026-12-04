/**
 * segmentation.ts — segmentation core for the VIARA viewer (Milestone E1+E2).
 *
 * Pure functions only: no Cornerstone imports, no DOM, no I/O.
 * Reuses the Volume type from volume.ts (buildVolume /
 * validateSeriesGeometry own all volume math); this module never
 * duplicates volume construction and never applies rescale — the
 * volume's pixel data is already rescaled (HU for CT), so stats read
 * it as-is (cf. the Milestone C double-rescale defect).
 *
 * Mask layout: a flat Uint8Array of length rows * columns * slices,
 * index = (slice * rows + row) * columns + col, 1 = in segment,
 * 0 = out. This matches the Volume slice-data layout
 * (sliceData[slice].pixelData[row * columns + col]).
 *
 * Plane conventions (same as volume.ts MPR):
 *   axial:    plane (row, col) = source (row, col); index = slice index.
 *   coronal:  plane (row, col) = (slice index, source col); index = source row.
 *   sagittal: plane (row, col) = (slice index, source row); index = source col.
 * A brush disc is measured in mm using the plane's own row/col
 * spacing (axial: rowSpacing/colSpacing; coronal: sliceSpacing/
 * colSpacing; sagittal: sliceSpacing/rowSpacing).
 *
 * Tolerances are pre-declared in
 * artifacts/validation/milestone-e-tolerances.md BEFORE any E test ran:
 *   threshold 0–200 HU on the sphere phantom: 4169 voxels ±1%,
 *   mean 100 ±0.5 HU, min/max 100/100 exact;
 *   region grow from the centre: within ±0.5% of the threshold mask;
 *   region grow from the background: 0 voxels;
 *   brush disc (radius 3 mm): added/removed count ±5%.
 */

import type { Vec3 } from './geometry';
import type { Volume } from './volume';
import type { MprPlane } from './volume';
import { isPaddingBitSet } from './storedPixelRegistry';

/** A binary segment mask: 1 = in segment, 0 = out. See header for layout. */
export type SegmentMask = Uint8Array;

/** Statistics over the masked voxels of a volume (HU, already rescaled).
 * `voxelCount` and `volumeMm3` count valid quantitative samples (mask === 1,
 * excluding Pixel Padding and non-finite samples). Use `segmentStatsWithGeometry`
 * when the total geometric mask count/volume is also required.
 */
export interface SegmentStats {
  voxelCount: number;
  /** voxelCount * rowSpacing * colSpacing * sliceSpacing (mm³). */
  volumeMm3: number;
  /** null when valid sample count is 0 — never a faked zero. */
  mean: number | null;
  min: number | null;
  max: number | null;
  /** Population standard deviation (÷ voxelCount); null when valid sample count is 0. */
  stddev: number | null;
}

export interface SegmentStatsWithGeometry extends SegmentStats {
  /** Physical mask voxel count (mask === 1 regardless of padding exclusion). */
  maskVoxelCount: number;
  /** Masked voxels excluded from intensity stats because stored Pixel Padding is set. */
  excludedPaddingCount: number;
  /** Physical geometric volume of all masked voxels (maskVoxelCount * voxelVolumeMm3). */
  maskVolumeMm3: number;
}

function assertMaskLength(mask: SegmentMask, volume: Volume, fn: string): void {
  const expected = volume.rows * volume.columns * volume.slices;
  if (mask.length !== expected) {
    throw new RangeError(
      `${fn}: mask length ${mask.length} !== rows*columns*slices (${expected})`,
    );
  }
}

function assertThresholds(lower: number, upper: number, fn: string): void {
  if (!Number.isFinite(lower) || !Number.isFinite(upper)) {
    throw new RangeError(
      `${fn}: thresholds must be finite, got [${lower}, ${upper}]`,
    );
  }
  if (lower > upper) {
    throw new RangeError(
      `${fn}: lower threshold (${lower}) > upper threshold (${upper})`,
    );
  }
}

/** Flat mask index for (slice, row, col). */
function maskIndex(volume: Volume, slice: number, row: number, col: number): number {
  return (slice * volume.rows + row) * volume.columns + col;
}

function voxelValue(volume: Volume, slice: number, row: number, col: number): number {
  return volume.sliceData[slice].pixelData[row * volume.columns + col];
}

function inBounds(volume: Volume, slice: number, row: number, col: number): boolean {
  return (
    slice >= 0 &&
    slice < volume.slices &&
    row >= 0 &&
    row < volume.rows &&
    col >= 0 &&
    col < volume.columns
  );
}

/**
 * Threshold segmentation: a voxel is included iff
 * lower <= HU <= upper (inclusive on both ends).
 *
 * @throws RangeError when a threshold is non-finite or lower > upper.
 */
export function thresholdSegment(
  volume: Volume,
  lower: number,
  upper: number,
): SegmentMask {
  assertThresholds(lower, upper, 'thresholdSegment');
  const mask = new Uint8Array(volume.rows * volume.columns * volume.slices);
  for (let s = 0; s < volume.slices; s++) {
    const slice = volume.sliceData[s];
    const data = slice.pixelData;
    const padMask = slice.paddingMask;
    for (let i = 0; i < data.length; i++) {
      if (padMask && isPaddingBitSet(padMask, i)) continue;
      const v = data[i];
      if (v >= lower && v <= upper) {
        mask[s * volume.rows * volume.columns + i] = 1;
      }
    }
  }
  return mask;
}

/**
 * 6-connected region growing from a seed voxel, through voxels in
 * [lower, upper] only. Iterative (explicit stack), never recursive.
 *
 * A seed out of bounds, or a seed voxel outside the threshold range,
 * yields an EMPTY mask — no throw (documented behaviour: a background
 * seed simply grows nothing, it is not an error).
 *
 * @throws RangeError when a threshold is non-finite or lower > upper.
 */
export function regionGrow(
  volume: Volume,
  seed: { slice: number; row: number; col: number },
  lower: number,
  upper: number,
): SegmentMask {
  assertThresholds(lower, upper, 'regionGrow');
  const total = volume.rows * volume.columns * volume.slices;
  const mask = new Uint8Array(total);
  if (!inBounds(volume, seed.slice, seed.row, seed.col)) {
    return mask;
  }
  const seedPad = volume.sliceData[seed.slice].paddingMask;
  if (seedPad && isPaddingBitSet(seedPad, seed.row * volume.columns + seed.col)) {
    return mask;
  }
  const seedValue = voxelValue(volume, seed.slice, seed.row, seed.col);
  if (seedValue < lower || seedValue > upper) {
    return mask;
  }
  // Explicit stack of flat mask indices; the mask itself is the visited set.
  const stack: number[] = [maskIndex(volume, seed.slice, seed.row, seed.col)];
  mask[stack[0]] = 1;
  const { rows, columns, slices } = volume;
  while (stack.length > 0) {
    const idx = stack.pop() as number;
    // Decode the flat index back to (slice, row, col).
    const slice = Math.floor(idx / (rows * columns));
    const rem = idx - slice * rows * columns;
    const row = Math.floor(rem / columns);
    const col = rem - row * columns;
    // 6 neighbours: slice ±1, row ±1, col ±1.
    const neighbours: [number, number, number][] = [
      [slice - 1, row, col],
      [slice + 1, row, col],
      [slice, row - 1, col],
      [slice, row + 1, col],
      [slice, row, col - 1],
      [slice, row, col + 1],
    ];
    for (const [ns, nr, nc] of neighbours) {
      if (!inBounds(volume, ns, nr, nc)) continue;
      const nIdx = maskIndex(volume, ns, nr, nc);
      if (mask[nIdx] === 1) continue;
      const nPad = volume.sliceData[ns].paddingMask;
      if (nPad && isPaddingBitSet(nPad, nr * columns + nc)) continue;
      const v = voxelValue(volume, ns, nr, nc);
      if (v >= lower && v <= upper) {
        mask[nIdx] = 1;
        stack.push(nIdx);
      }
    }
  }
  return mask;
}

/**
 * Statistics over the masked voxels, using the volume's rescaled
 * pixel data (HU) as-is — rescale is NEVER applied here.
 *
 * Empty mask → voxelCount 0, volumeMm3 0, and mean/min/max/stddev all
 * null (never faked zeros).
 */
export function segmentStatsWithGeometry(
  mask: SegmentMask,
  volume: Volume,
): SegmentStatsWithGeometry {
  assertMaskLength(mask, volume, 'segmentStats');
  const voxelVolumeMm3 = volume.rowSpacing * volume.colSpacing * volume.sliceSpacing;
  let voxelCount = 0;
  let maskVoxelCount = 0;
  let excludedPaddingCount = 0;
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  for (let s = 0; s < volume.slices; s++) {
    const slice = volume.sliceData[s];
    const data = slice.pixelData;
    const padMask = slice.paddingMask;
    const base = s * volume.rows * volume.columns;
    for (let i = 0; i < data.length; i++) {
      if (mask[base + i] !== 1) continue;
      maskVoxelCount++;
      if (padMask && isPaddingBitSet(padMask, i)) {
        excludedPaddingCount++;
        continue;
      }
      const v = data[i];
      if (!Number.isFinite(v)) continue;
      voxelCount++;
      sum += v;
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }
  const maskVolumeMm3 = maskVoxelCount * voxelVolumeMm3;
  if (voxelCount === 0) {
    return {
      voxelCount: 0,
      volumeMm3: 0,
      maskVoxelCount,
      excludedPaddingCount,
      maskVolumeMm3,
      mean: null,
      min: null,
      max: null,
      stddev: null,
    };
  }
  const mean = sum / voxelCount;
  // Second pass uses IDENTICAL inclusion criteria (mask === 1, non-padding, finite).
  let sqDiffSum = 0;
  for (let s = 0; s < volume.slices; s++) {
    const slice = volume.sliceData[s];
    const data = slice.pixelData;
    const padMask = slice.paddingMask;
    const base = s * volume.rows * volume.columns;
    for (let i = 0; i < data.length; i++) {
      if (mask[base + i] !== 1) continue;
      if (padMask && isPaddingBitSet(padMask, i)) continue;
      const v = data[i];
      if (!Number.isFinite(v)) continue;
      const d = v - mean;
      sqDiffSum += d * d;
    }
  }
  return {
    voxelCount,
    volumeMm3: voxelCount * voxelVolumeMm3,
    maskVoxelCount,
    excludedPaddingCount,
    maskVolumeMm3,
    mean,
    min,
    max,
    stddev: Math.sqrt(sqDiffSum / voxelCount),
  };
}

export function segmentStats(mask: SegmentMask, volume: Volume): SegmentStats {
  const { voxelCount, volumeMm3, mean, min, max, stddev } = segmentStatsWithGeometry(mask, volume);
  return { voxelCount, volumeMm3, mean, min, max, stddev };
}

/** Plane extent and per-axis spacing (mm) for a brush / slice operation. */
function planeGeometry(
  volume: Volume,
  plane: MprPlane,
): { planeRows: number; planeCols: number; rowSpacingMm: number; colSpacingMm: number } {
  switch (plane) {
    case 'axial':
      return {
        planeRows: volume.rows,
        planeCols: volume.columns,
        rowSpacingMm: volume.rowSpacing,
        colSpacingMm: volume.colSpacing,
      };
    case 'coronal':
      return {
        planeRows: volume.slices,
        planeCols: volume.columns,
        rowSpacingMm: volume.sliceSpacing,
        colSpacingMm: volume.colSpacing,
      };
    case 'sagittal':
      return {
        planeRows: volume.slices,
        planeCols: volume.rows,
        rowSpacingMm: volume.sliceSpacing,
        colSpacingMm: volume.rowSpacing,
      };
  }
}

/** Map a (plane row, plane col) on `plane` at `planeIndex` to (slice, row, col). */
function planeToVolume(
  plane: MprPlane,
  planeIndex: number,
  planeRow: number,
  planeCol: number,
): { slice: number; row: number; col: number } {
  switch (plane) {
    case 'axial':
      return { slice: planeIndex, row: planeRow, col: planeCol };
    case 'coronal':
      return { slice: planeRow, row: planeIndex, col: planeCol };
    case 'sagittal':
      return { slice: planeRow, row: planeCol, col: planeIndex };
  }
}

/**
 * Brush stroke: returns a NEW mask (the input is never mutated) with a
 * disc of the given radius (mm, in the plane's own row/col spacing)
 * added (add=true) or removed (add=false) on one plane. A voxel whose
 * centre lies within the disc (distance <= radiusMm, voxel-centre
 * rule) is set to 1 (add) or 0 (erase).
 *
 * An out-of-bounds plane index or centre, or a non-finite / negative
 * radius, returns an UNCHANGED COPY — no throw.
 */
export function brushStroke(
  mask: SegmentMask,
  volume: Volume,
  plane: MprPlane,
  planeIndex: number,
  centreRow: number,
  centreCol: number,
  radiusMm: number,
  add: boolean,
): SegmentMask {
  assertMaskLength(mask, volume, 'brushStroke');
  const out = new Uint8Array(mask);
  const { planeRows, planeCols, rowSpacingMm, colSpacingMm } = planeGeometry(
    volume,
    plane,
  );
  if (
    !Number.isInteger(planeIndex) ||
    planeIndex < 0 ||
    planeIndex >= (plane === 'axial' ? volume.slices : plane === 'coronal' ? volume.rows : volume.columns)
  ) {
    return out;
  }
  if (
    !Number.isFinite(centreRow) ||
    !Number.isFinite(centreCol) ||
    centreRow < 0 ||
    centreRow >= planeRows ||
    centreCol < 0 ||
    centreCol >= planeCols
  ) {
    return out;
  }
  if (!Number.isFinite(radiusMm) || radiusMm < 0) {
    return out;
  }
  const radiusSq = radiusMm * radiusMm;
  const rowReach = Math.ceil(radiusMm / rowSpacingMm);
  const colReach = Math.ceil(radiusMm / colSpacingMm);
  const r0 = Math.max(0, Math.ceil(centreRow - rowReach));
  const r1 = Math.min(planeRows - 1, Math.floor(centreRow + rowReach));
  const c0 = Math.max(0, Math.ceil(centreCol - colReach));
  const c1 = Math.min(planeCols - 1, Math.floor(centreCol + colReach));
  for (let pr = r0; pr <= r1; pr++) {
    const drMm = (pr - centreRow) * rowSpacingMm;
    for (let pc = c0; pc <= c1; pc++) {
      const dcMm = (pc - centreCol) * colSpacingMm;
      if (drMm * drMm + dcMm * dcMm <= radiusSq + 1e-9) {
        const { slice, row, col } = planeToVolume(plane, planeIndex, pr, pc);
        out[maskIndex(volume, slice, row, col)] = add ? 1 : 0;
      }
    }
  }
  return out;
}

/**
 * 2D slice of the mask for overlay rendering: a Uint8Array of length
 * rows * cols of the requested plane, row-major
 * (index = planeRow * cols + planeCol), 1 = in segment.
 * Axial: rows x cols; coronal: slices x cols; sagittal: slices x rows.
 *
 * @throws RangeError when the plane index is out of bounds.
 */
export function maskSlice(
  mask: SegmentMask,
  volume: Volume,
  plane: MprPlane,
  planeIndex: number,
): Uint8Array {
  assertMaskLength(mask, volume, 'maskSlice');
  const { planeRows, planeCols } = planeGeometry(volume, plane);
  const maxIndex =
    plane === 'axial' ? volume.slices : plane === 'coronal' ? volume.rows : volume.columns;
  if (!Number.isInteger(planeIndex) || planeIndex < 0 || planeIndex >= maxIndex) {
    throw new RangeError(
      `maskSlice: plane index ${planeIndex} out of bounds for the ${plane} plane (0..${maxIndex - 1})`,
    );
  }
  const out = new Uint8Array(planeRows * planeCols);
  for (let pr = 0; pr < planeRows; pr++) {
    for (let pc = 0; pc < planeCols; pc++) {
      const { slice, row, col } = planeToVolume(plane, planeIndex, pr, pc);
      out[pr * planeCols + pc] = mask[maskIndex(volume, slice, row, col)];
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Multilabel segmentation, 3D connected components, surface mesh & STL
// ---------------------------------------------------------------------------

export interface LabelMapVolume {
  rows: number;
  columns: number;
  slices: number;
  /** Integer label id per voxel (0 = background, 1..255 = segment label). */
  data: Uint8Array;
  names: Map<number, string>;
}

export function createLabelMap(volume: Volume): LabelMapVolume {
  return {
    rows: volume.rows,
    columns: volume.columns,
    slices: volume.slices,
    data: new Uint8Array(volume.rows * volume.columns * volume.slices),
    names: new Map(),
  };
}

export function assignLabelFromMask(
  labelMap: LabelMapVolume,
  mask: SegmentMask,
  labelId: number,
  name?: string,
): void {
  if (!Number.isInteger(labelId) || labelId < 1 || labelId > 255) {
    throw new RangeError(`assignLabelFromMask: labelId must be an integer 1..255, got ${labelId}`);
  }
  if (mask.length !== labelMap.data.length) {
    throw new RangeError(`assignLabelFromMask: mask length ${mask.length} !== ${labelMap.data.length}`);
  }
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] === 1) labelMap.data[i] = labelId;
  }
  if (name) labelMap.names.set(labelId, name);
}

export function extractMaskForLabel(
  labelMap: LabelMapVolume,
  labelId: number,
): SegmentMask {
  const out = new Uint8Array(labelMap.data.length);
  for (let i = 0; i < labelMap.data.length; i++) {
    if (labelMap.data[i] === labelId) out[i] = 1;
  }
  return out;
}

export function multilabelStats(
  labelMap: LabelMapVolume,
  volume: Volume,
): Map<number, SegmentStats> {
  const result = new Map<number, SegmentStats>();
  const present = new Set<number>();
  for (let i = 0; i < labelMap.data.length; i++) {
    const lbl = labelMap.data[i]!;
    if (lbl > 0) present.add(lbl);
  }
  for (const lbl of present) {
    result.set(lbl, segmentStats(extractMaskForLabel(labelMap, lbl), volume));
  }
  return result;
}

export interface ConnectedComponentInfo {
  id: number;
  voxelCount: number;
  volumeMm3: number;
  centroidVoxel: { slice: number; row: number; col: number };
  centroidPatient: Vec3;
  boundingBox: {
    minSlice: number;
    maxSlice: number;
    minRow: number;
    maxRow: number;
    minCol: number;
    maxCol: number;
  };
}

export interface ConnectedComponentsResult {
  componentCount: number;
  labels: Int32Array;
  components: ConnectedComponentInfo[];
}

/**
 * Iterative 3D connected-component labeling using 6- or 26-connectivity.
 * Components are sorted descending by voxel count and renumbered 1..K.
 */
export function connectedComponents3D(
  mask: SegmentMask,
  volume: Volume,
  connectivity: 6 | 26 = 6,
): ConnectedComponentsResult {
  const { rows, columns, slices } = volume;
  const total = rows * columns * slices;
  if (mask.length !== total) {
    throw new RangeError(`connectedComponents3D: mask length ${mask.length} !== ${total}`);
  }
  const rawLabels = new Int32Array(total);
  const voxelVol = volume.rowSpacing * volume.colSpacing * volume.sliceSpacing;

  const offsets: [number, number, number][] = [];
  for (let ds = -1; ds <= 1; ds++) {
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (ds === 0 && dr === 0 && dc === 0) continue;
        if (connectivity === 6 && Math.abs(ds) + Math.abs(dr) + Math.abs(dc) !== 1) continue;
        offsets.push([ds, dr, dc]);
      }
    }
  }

  let nextId = 1;
  const rawInfos: {
    rawId: number;
    voxelCount: number;
    sumS: number;
    sumR: number;
    sumC: number;
    minS: number;
    maxS: number;
    minR: number;
    maxR: number;
    minC: number;
    maxC: number;
  }[] = [];

  const stack: number[] = [];
  for (let i = 0; i < total; i++) {
    if (mask[i] !== 1 || rawLabels[i] !== 0) continue;
    const id = nextId++;
    rawLabels[i] = id;
    stack.push(i);
    let voxelCount = 0;
    let sumS = 0;
    let sumR = 0;
    let sumC = 0;
    let minS = slices;
    let maxS = -1;
    let minR = rows;
    let maxR = -1;
    let minC = columns;
    let maxC = -1;

    while (stack.length > 0) {
      const u = stack.pop()!;
      const s = Math.floor(u / (rows * columns));
      const rem = u - s * rows * columns;
      const r = Math.floor(rem / columns);
      const c = rem - r * columns;
      voxelCount++;
      sumS += s;
      sumR += r;
      sumC += c;
      if (s < minS) minS = s;
      if (s > maxS) maxS = s;
      if (r < minR) minR = r;
      if (r > maxR) maxR = r;
      if (c < minC) minC = c;
      if (c > maxC) maxC = c;

      for (const [ds, dr, dc] of offsets) {
        const ns = s + ds;
        const nr = r + dr;
        const nc = c + dc;
        if (ns < 0 || ns >= slices || nr < 0 || nr >= rows || nc < 0 || nc >= columns) continue;
        const v = (ns * rows + nr) * columns + nc;
        if (mask[v] === 1 && rawLabels[v] === 0) {
          rawLabels[v] = id;
          stack.push(v);
        }
      }
    }

    rawInfos.push({
      rawId: id,
      voxelCount,
      sumS,
      sumR,
      sumC,
      minS,
      maxS,
      minR,
      maxR,
      minC,
      maxC,
    });
  }

  rawInfos.sort((a, b) => b.voxelCount - a.voxelCount || a.rawId - b.rawId);
  const remap = new Int32Array(nextId);
  const components: ConnectedComponentInfo[] = rawInfos.map((info, idx) => {
    const newId = idx + 1;
    remap[info.rawId] = newId;
    const cs = info.sumS / info.voxelCount;
    const cr = info.sumR / info.voxelCount;
    const cc = info.sumC / info.voxelCount;
    const centroidPatient: Vec3 = [
      volume.origin[0] +
        cc * volume.colSpacing * volume.rowDirection[0] +
        cr * volume.rowSpacing * volume.colDirection[0] +
        cs * volume.sliceSpacing * volume.sliceNormal[0],
      volume.origin[1] +
        cc * volume.colSpacing * volume.rowDirection[1] +
        cr * volume.rowSpacing * volume.colDirection[1] +
        cs * volume.sliceSpacing * volume.sliceNormal[1],
      volume.origin[2] +
        cc * volume.colSpacing * volume.rowDirection[2] +
        cr * volume.rowSpacing * volume.colDirection[2] +
        cs * volume.sliceSpacing * volume.sliceNormal[2],
    ];
    return {
      id: newId,
      voxelCount: info.voxelCount,
      volumeMm3: info.voxelCount * voxelVol,
      centroidVoxel: { slice: cs, row: cr, col: cc },
      centroidPatient,
      boundingBox: {
        minSlice: info.minS,
        maxSlice: info.maxS,
        minRow: info.minR,
        maxRow: info.maxR,
        minCol: info.minC,
        maxCol: info.maxC,
      },
    };
  });

  const labels = new Int32Array(total);
  for (let i = 0; i < total; i++) {
    if (rawLabels[i] > 0) labels[i] = remap[rawLabels[i]!]!;
  }

  return {
    componentCount: components.length,
    labels,
    components,
  };
}

export function keepLargestComponent(
  mask: SegmentMask,
  volume: Volume,
  connectivity: 6 | 26 = 6,
): SegmentMask {
  const { labels } = connectedComponents3D(mask, volume, connectivity);
  const out = new Uint8Array(mask.length);
  for (let i = 0; i < labels.length; i++) {
    if (labels[i] === 1) out[i] = 1;
  }
  return out;
}

export interface SurfaceTriangle {
  v0: Vec3;
  v1: Vec3;
  v2: Vec3;
  normal: Vec3;
}

export interface SurfaceMesh {
  triangles: SurfaceTriangle[];
  surfaceAreaMm2: number;
  triangleCount: number;
}

/**
 * Watertight boundary surface extraction over a binary 3D segment mask in
 * LPS physical space (mm): emits 2 outward-oriented triangles for every exposed
 * voxel boundary face, producing a closed manifold surface suitable for STL
 * export and surface area measurement.
 */
export function extractSurfaceMesh(mask: SegmentMask, volume: Volume): SurfaceMesh {
  const { rows, columns, slices } = volume;
  const total = rows * columns * slices;
  if (mask.length !== total) {
    throw new RangeError(`extractSurfaceMesh: mask length ${mask.length} !== ${total}`);
  }

  const X = volume.rowDirection;
  const Y = volume.colDirection;
  const N = volume.sliceNormal;
  const cs = volume.colSpacing;
  const rs = volume.rowSpacing;
  const ss = volume.sliceSpacing;

  const isInside = (s: number, r: number, c: number): boolean => {
    if (s < 0 || s >= slices || r < 0 || r >= rows || c < 0 || c >= columns) return false;
    return mask[(s * rows + r) * columns + c] === 1;
  };

  const cornerPt = (s: number, r: number, c: number): Vec3 => [
    volume.origin[0] +
      (c - 0.5) * cs * X[0] +
      (r - 0.5) * rs * Y[0] +
      (s - 0.5) * ss * N[0],
    volume.origin[1] +
      (c - 0.5) * cs * X[1] +
      (r - 0.5) * rs * Y[1] +
      (s - 0.5) * ss * N[1],
    volume.origin[2] +
      (c - 0.5) * cs * X[2] +
      (r - 0.5) * rs * Y[2] +
      (s - 0.5) * ss * N[2],
  ];

  const triangles: SurfaceTriangle[] = [];
  let surfaceAreaMm2 = 0;

  const pushQuad = (a: Vec3, b: Vec3, c: Vec3, d: Vec3, nrm: Vec3, area: number) => {
    triangles.push({ v0: a, v1: b, v2: c, normal: nrm });
    triangles.push({ v0: a, v1: c, v2: d, normal: nrm });
    surfaceAreaMm2 += area;
  };

  for (let s = 0; s < slices; s++) {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < columns; c++) {
        if (!isInside(s, r, c)) continue;
        // 6 faces in LPS coordinates
        if (!isInside(s, r, c + 1)) {
          pushQuad(
            cornerPt(s, r, c + 1),
            cornerPt(s, r + 1, c + 1),
            cornerPt(s + 1, r + 1, c + 1),
            cornerPt(s + 1, r, c + 1),
            X,
            rs * ss,
          );
        }
        if (!isInside(s, r, c - 1)) {
          pushQuad(
            cornerPt(s, r, c),
            cornerPt(s + 1, r, c),
            cornerPt(s + 1, r + 1, c),
            cornerPt(s, r + 1, c),
            [-X[0], -X[1], -X[2]],
            rs * ss,
          );
        }
        if (!isInside(s, r + 1, c)) {
          pushQuad(
            cornerPt(s, r + 1, c),
            cornerPt(s + 1, r + 1, c),
            cornerPt(s + 1, r + 1, c + 1),
            cornerPt(s, r + 1, c + 1),
            Y,
            cs * ss,
          );
        }
        if (!isInside(s, r - 1, c)) {
          pushQuad(
            cornerPt(s, r, c),
            cornerPt(s, r, c + 1),
            cornerPt(s + 1, r, c + 1),
            cornerPt(s + 1, r, c),
            [-Y[0], -Y[1], -Y[2]],
            cs * ss,
          );
        }
        if (!isInside(s + 1, r, c)) {
          pushQuad(
            cornerPt(s + 1, r, c),
            cornerPt(s + 1, r, c + 1),
            cornerPt(s + 1, r + 1, c + 1),
            cornerPt(s + 1, r + 1, c),
            N,
            cs * rs,
          );
        }
        if (!isInside(s - 1, r, c)) {
          pushQuad(
            cornerPt(s, r, c),
            cornerPt(s, r + 1, c),
            cornerPt(s, r + 1, c + 1),
            cornerPt(s, r, c + 1),
            [-N[0], -N[1], -N[2]],
            cs * rs,
          );
        }
      }
    }
  }

  return {
    triangles,
    surfaceAreaMm2,
    triangleCount: triangles.length,
  };
}

/**
 * Phase 3 (§11, validated surface generation): enclosed volume of a
 * `SurfaceMesh` in mm³, by the divergence theorem — the signed sum
 * over triangles of v0·(v1×v2)/6. `extractSurfaceMesh` emits
 * outward-oriented triangles, so the signed sum is the enclosed
 * volume up to the coordinate handedness (LPS patient space); the
 * absolute value is returned. Returns 0 for an empty mesh. A mesh
 * that is not closed/watertight returns a partial sum, not an error
 * — callers must only pass meshes from `extractSurfaceMesh`.
 */
export function meshVolumeMm3(mesh: SurfaceMesh): number {
  let signed = 0;
  for (const t of mesh.triangles) {
    const [ax, ay, az] = t.v0;
    const [bx, by, bz] = t.v1;
    const [cx, cy, cz] = t.v2;
    // v1×v2 (with v0 as the tetrahedron apex at the origin shift):
    // cross = (by*cz - bz*cy, bz*cx - bx*cz, bx*cy - by*cx)
    const crossX = by * cz - bz * cy;
    const crossY = bz * cx - bx * cz;
    const crossZ = bx * cy - by * cx;
    signed += (ax * crossX + ay * crossY + az * crossZ) / 6;
  }
  return Math.abs(signed);
}

/** Serialize a `SurfaceMesh` as ASCII STL (mm units). */
export function surfaceMeshToStl(mesh: SurfaceMesh, solidName = 'viara_segment'): string {  const safeName = solidName.replace(/\s+/g, '_') || 'viara_segment';
  const lines: string[] = [`solid ${safeName}`];
  for (const t of mesh.triangles) {
    lines.push(
      `  facet normal ${t.normal[0].toFixed(6)} ${t.normal[1].toFixed(6)} ${t.normal[2].toFixed(6)}`,
    );
    lines.push('    outer loop');
    lines.push(`      vertex ${t.v0[0].toFixed(4)} ${t.v0[1].toFixed(4)} ${t.v0[2].toFixed(4)}`);
    lines.push(`      vertex ${t.v1[0].toFixed(4)} ${t.v1[1].toFixed(4)} ${t.v1[2].toFixed(4)}`);
    lines.push(`      vertex ${t.v2[0].toFixed(4)} ${t.v2[1].toFixed(4)} ${t.v2[2].toFixed(4)}`);
    lines.push('    endloop');
    lines.push('  endfacet');
  }
  lines.push(`endsolid ${safeName}`);
  return `${lines.join('\n')}\n`;
}
