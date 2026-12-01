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

import type { Volume } from './volume';
import type { MprPlane } from './volume';

/** A binary segment mask: 1 = in segment, 0 = out. See header for layout. */
export type SegmentMask = Uint8Array;

/** Statistics over the masked voxels of a volume (HU, already rescaled). */
export interface SegmentStats {
  voxelCount: number;
  /** voxelCount * rowSpacing * colSpacing * sliceSpacing (mm³). */
  volumeMm3: number;
  /** null when the mask is empty — never a faked zero. */
  mean: number | null;
  min: number | null;
  max: number | null;
  /** Population standard deviation (÷ N); null when the mask is empty. */
  stddev: number | null;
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
    const data = volume.sliceData[s].pixelData;
    for (let i = 0; i < data.length; i++) {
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
export function segmentStats(mask: SegmentMask, volume: Volume): SegmentStats {
  assertMaskLength(mask, volume, 'segmentStats');
  const voxelVolumeMm3 = volume.rowSpacing * volume.colSpacing * volume.sliceSpacing;
  let voxelCount = 0;
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  for (let s = 0; s < volume.slices; s++) {
    const data = volume.sliceData[s].pixelData;
    const base = s * volume.rows * volume.columns;
    for (let i = 0; i < data.length; i++) {
      if (mask[base + i] === 1) {
        const v = data[i];
        voxelCount++;
        sum += v;
        if (v < min) min = v;
        if (v > max) max = v;
      }
    }
  }
  if (voxelCount === 0) {
    return {
      voxelCount: 0,
      volumeMm3: 0,
      mean: null,
      min: null,
      max: null,
      stddev: null,
    };
  }
  const mean = sum / voxelCount;
  // Second pass for the population variance (stable for HU-scale values).
  let sqDiffSum = 0;
  for (let s = 0; s < volume.slices; s++) {
    const data = volume.sliceData[s].pixelData;
    const base = s * volume.rows * volume.columns;
    for (let i = 0; i < data.length; i++) {
      if (mask[base + i] === 1) {
        const d = data[i] - mean;
        sqDiffSum += d * d;
      }
    }
  }
  return {
    voxelCount,
    volumeMm3: voxelCount * voxelVolumeMm3,
    mean,
    min,
    max,
    stddev: Math.sqrt(sqDiffSum / voxelCount),
  };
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
