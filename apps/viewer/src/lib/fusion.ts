/**
 * fusion.ts — Milestone E3 fusion pixel math (pure functions, no DOM).
 *
 * The fusion view draws one axial slice of the FIXED (target) volume
 * in grey and resamples the MOVING (source) volume onto it through
 * the rigid transform (nearest neighbour, inverse mapping), tinted
 * red, mixed by the blend slider. This module owns that math so it
 * can be ground-truth tested without a canvas: `computeFusionPixels`
 * returns the exact RGBA bytes the canvas would show, and the
 * FusionView component is a thin renderer over it.
 *
 * Conventions (unchanged from the original FusionView.tsx inline
 * implementation — this is an extraction, not a behaviour change):
 * - Fixed window: CT soft tissue, WW 400 / WL 40.
 * - Inverse transform: moving point = R^T (fixed point - t).
 * - A moving voxel <= -500 HU (air / outside the body) or outside
 *   the moving volume renders as plain grey — no red tint.
 * - Blend `a = windowValue(moving) * blend`; red channel moves
 *   toward 255 by `a`, green/blue are scaled by (1 - a).
 */

import type { RigidTransform } from './registration';
import type { Vec3 } from './geometry';
import type { Volume } from './volume';

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/** Patient-space point of a voxel centre in a volume. */
export function fusionVoxelToPatient(
  volume: Volume,
  slice: number,
  row: number,
  col: number,
): Vec3 {
  const o = volume.origin;
  return [
    o[0] + col * volume.colSpacing * volume.rowDirection[0] +
      row * volume.rowSpacing * volume.colDirection[0] +
      slice * volume.sliceSpacing * volume.sliceNormal[0],
    o[1] + col * volume.colSpacing * volume.rowDirection[1] +
      row * volume.rowSpacing * volume.colDirection[1] +
      slice * volume.sliceSpacing * volume.sliceNormal[1],
    o[2] + col * volume.colSpacing * volume.rowDirection[2] +
      row * volume.rowSpacing * volume.colDirection[2] +
      slice * volume.sliceSpacing * volume.sliceNormal[2],
  ];
}

/** Nearest-neighbour sample of a volume at a patient-space point, or null outside. */
export function fusionSampleVolume(volume: Volume, point: Vec3): number | null {
  const d: Vec3 = [
    point[0] - volume.origin[0],
    point[1] - volume.origin[1],
    point[2] - volume.origin[2],
  ];
  const fx = dot(d, volume.rowDirection) / volume.colSpacing;
  const fy = dot(d, volume.colDirection) / volume.rowSpacing;
  const fz = dot(d, volume.sliceNormal) / volume.sliceSpacing;
  const col = Math.round(fx);
  const row = Math.round(fy);
  const slice = Math.round(fz);
  if (
    col < 0 || col >= volume.columns ||
    row < 0 || row >= volume.rows ||
    slice < 0 || slice >= volume.slices
  ) {
    return null;
  }
  return volume.sliceData[slice].pixelData[row * volume.columns + col];
}

/** Fixed/moving intensity window & background threshold options for non-CT modalities (F-023). */
export interface FusionWindow {
  width: number;
  center: number;
}

export interface FusionWindowOptions {
  fixedWindow?: FusionWindow;
  movingWindow?: FusionWindow;
  /** Moving values strictly <= this threshold (e.g. -500 HU for CT air) stay plain grey. */
  movingBackgroundThreshold?: number;
}

const DEFAULT_CT_WINDOW: FusionWindow = { width: 400, center: 40 };
const DEFAULT_CT_BG_THRESHOLD = -500;

/**
 * Derive an appropriate modality display window for fusion rendering.
 * CT defaults to clinical soft-tissue (WW 400, WL 40, -500 HU background);
 * non-CT modalities (MR, PT, NM, US, etc.) derive a robust P2–P98 or
 * min–max range directly from the volume's rescaled voxels.
 */
export function deriveFusionWindow(
  volume: Volume,
  modality?: string,
): { window: FusionWindow; backgroundThreshold: number } {
  const mod = typeof modality === 'string' ? modality.trim().toUpperCase() : '';
  if (mod === 'CT') {
    return { window: DEFAULT_CT_WINDOW, backgroundThreshold: DEFAULT_CT_BG_THRESHOLD };
  }
  let min = Infinity;
  let max = -Infinity;
  const samples: number[] = [];
  for (let s = 0; s < volume.slices; s++) {
    const px = volume.sliceData[s]!.pixelData;
    const step = Math.max(1, Math.floor(px.length / 4096));
    for (let i = 0; i < px.length; i += step) {
      const v = px[i]!;
      if (!Number.isFinite(v)) continue;
      if (v < min) min = v;
      if (v > max) max = v;
      samples.push(v);
    }
  }
  if (!Number.isFinite(min) || !Number.isFinite(max) || samples.length === 0) {
    return { window: DEFAULT_CT_WINDOW, backgroundThreshold: DEFAULT_CT_BG_THRESHOLD };
  }
  if (!mod && min <= -800 && max >= 50) {
    // Unlabelled CT-like Hounsfield range: preserve legacy CT default
    return { window: DEFAULT_CT_WINDOW, backgroundThreshold: DEFAULT_CT_BG_THRESHOLD };
  }
  samples.sort((a, b) => a - b);
  const p2 = samples[Math.floor((samples.length - 1) * 0.02)]!;
  const p98 = samples[Math.floor((samples.length - 1) * 0.98)]!;
  const lo = p98 > p2 ? p2 : min;
  const hi = p98 > p2 ? p98 : max;
  const width = Math.max(1e-3, hi - lo);
  const center = (lo + hi) / 2;
  // Background threshold sits just above the lowest signal floor (e.g. near-zero background for MR/PET)
  const bgThreshold = lo + width * 0.02;
  return {
    window: { width, center },
    backgroundThreshold: bgThreshold,
  };
}

/** Map `value` through `[center - width/2, center + width/2]` into 0..1. */
export function fusionWindowValue(
  hu: number,
  window: FusionWindow = DEFAULT_CT_WINDOW,
): number {
  const width = window.width > 0 ? window.width : 1;
  const v = (hu - (window.center - width / 2)) / width;
  return Math.max(0, Math.min(1, v));
}

export interface FusionPixels {
  rows: number;
  cols: number;
  /** Axial slice index actually rendered (clamped into the fixed volume). */
  slice: number;
  /** RGBA bytes, row-major, length rows * cols * 4. */
  data: Uint8ClampedArray;
}

/**
 * The exact RGBA bytes the fusion canvas shows for one axial slice
 * of the fixed volume. Pure: same inputs always give the same bytes.
 */
export function computeFusionPixels(
  fixedVolume: Volume,
  movingVolume: Volume,
  transform: RigidTransform,
  sliceIndex: number,
  blend: number,
  windowOptions?: FusionWindowOptions,
): FusionPixels {
  const fixedWin = windowOptions?.fixedWindow ?? DEFAULT_CT_WINDOW;
  const movingWin = windowOptions?.movingWindow ?? DEFAULT_CT_WINDOW;
  const bgThresh = windowOptions?.movingBackgroundThreshold ?? DEFAULT_CT_BG_THRESHOLD;
  const rows = fixedVolume.rows;
  const cols = fixedVolume.columns;
  const slice = Math.min(Math.max(0, sliceIndex), fixedVolume.slices - 1);
  const data = new Uint8ClampedArray(rows * cols * 4);
  // Inverse transform: moving point = R^T (fixed point - t).
  const r = transform.rotation;
  const t = transform.translation;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const fixedValue = fixedVolume.sliceData[slice].pixelData[row * cols + col];
      const grey = Math.round(fusionWindowValue(fixedValue, fixedWin) * 255);
      const p = fusionVoxelToPatient(fixedVolume, slice, row, col);
      const d: Vec3 = [p[0] - t[0], p[1] - t[1], p[2] - t[2]];
      const pm: Vec3 = [
        r[0][0] * d[0] + r[1][0] * d[1] + r[2][0] * d[2],
        r[0][1] * d[0] + r[1][1] * d[1] + r[2][1] * d[2],
        r[0][2] * d[0] + r[1][2] * d[1] + r[2][2] * d[2],
      ];
      const movingValue = fusionSampleVolume(movingVolume, pm);
      const i = (row * cols + col) * 4;
      if (movingValue === null || movingValue <= bgThresh) {
        data[i] = grey;
        data[i + 1] = grey;
        data[i + 2] = grey;
      } else {
        const a = fusionWindowValue(movingValue, movingWin) * blend;
        data[i] = Math.round(grey * (1 - a) + 255 * a);
        data[i + 1] = Math.round(grey * (1 - a));
        data[i + 2] = Math.round(grey * (1 - a));
      }
      data[i + 3] = 255;
    }
  }
  return { rows, cols, slice, data };
}

export type FusionMode = 'alpha' | 'checkerboard' | 'difference' | 'hot';

export function hotColormap(t: number): [number, number, number] {
  const x = Math.max(0, Math.min(1, t));
  const r = Math.min(255, Math.round(x * 3 * 255));
  const g = Math.min(255, Math.max(0, Math.round((x - 1 / 3) * 3 * 255)));
  const b = Math.min(255, Math.max(0, Math.round((x - 2 / 3) * 3 * 255)));
  return [r, g, b];
}

export function computeFusionPixelsWithMode(
  fixedVolume: Volume,
  movingVolume: Volume,
  transform: RigidTransform,
  sliceIndex: number,
  blend: number,
  mode: FusionMode = 'alpha',
  checkerSizePx = 16,
  windowOptions?: FusionWindowOptions,
): FusionPixels {
  if (mode === 'alpha') {
    return computeFusionPixels(
      fixedVolume,
      movingVolume,
      transform,
      sliceIndex,
      blend,
      windowOptions,
    );
  }
  const fixedWin = windowOptions?.fixedWindow ?? DEFAULT_CT_WINDOW;
  const movingWin = windowOptions?.movingWindow ?? DEFAULT_CT_WINDOW;
  const bgThresh = windowOptions?.movingBackgroundThreshold ?? DEFAULT_CT_BG_THRESHOLD;
  const rows = fixedVolume.rows;
  const cols = fixedVolume.columns;
  const slice = Math.min(Math.max(0, sliceIndex), fixedVolume.slices - 1);
  const data = new Uint8ClampedArray(rows * cols * 4);
  const r = transform.rotation;
  const t = transform.translation;

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const fixedValue = fixedVolume.sliceData[slice]!.pixelData[row * cols + col]!;
      const grey = Math.round(fusionWindowValue(fixedValue, fixedWin) * 255);
      const p = fusionVoxelToPatient(fixedVolume, slice, row, col);
      const d: Vec3 = [p[0] - t[0], p[1] - t[1], p[2] - t[2]];
      const pm: Vec3 = [
        r[0]![0]! * d[0] + r[1]![0]! * d[1] + r[2]![0]! * d[2],
        r[0]![1]! * d[0] + r[1]![1]! * d[1] + r[2]![1]! * d[2],
        r[0]![2]! * d[0] + r[1]![2]! * d[1] + r[2]![2]! * d[2],
      ];
      const movingValue = fusionSampleVolume(movingVolume, pm);
      const i = (row * cols + col) * 4;

      if (mode === 'checkerboard') {
        const tile = (Math.floor(row / checkerSizePx) + Math.floor(col / checkerSizePx)) % 2;
        if (tile === 1 && movingValue !== null) {
          const mg = Math.round(fusionWindowValue(movingValue, movingWin) * 255);
          data[i] = mg;
          data[i + 1] = Math.round(mg * 0.92);
          data[i + 2] = Math.min(255, Math.round(mg + 20));
        } else {
          data[i] = grey;
          data[i + 1] = grey;
          data[i + 2] = grey;
        }
      } else if (mode === 'difference') {
        const mv = movingValue ?? fixedValue;
        const scaleSpan = Math.max(fixedWin.width, movingWin.width, 1);
        const diff = Math.min(255, Math.round((Math.abs(fixedValue - mv) / scaleSpan) * 255));
        data[i] = diff;
        data[i + 1] = Math.round(diff * 0.45);
        data[i + 2] = Math.max(0, 200 - diff);
      } else {
        // 'hot' colormap overlay
        if (movingValue === null || movingValue <= bgThresh) {
          data[i] = grey;
          data[i + 1] = grey;
          data[i + 2] = grey;
        } else {
          const normM = fusionWindowValue(movingValue, movingWin);
          const a = normM * blend;
          const [hr, hg, hb] = hotColormap(normM);
          data[i] = Math.round(grey * (1 - a) + hr * a);
          data[i + 1] = Math.round(grey * (1 - a) + hg * a);
          data[i + 2] = Math.round(grey * (1 - a) + hb * a);
        }
      }
      data[i + 3] = 255;
    }
  }
  return { rows, cols, slice, data };
}

/**
 * A3-07 ground-truth helper: the red-channel centroid of fused
 * pixels (pixels where R exceeds G by at least `threshold`), in
 * output-pixel coordinates, plus how many such pixels there are.
 * A misregistered fusion (wrong transform direction, wrong sampling)
 * moves the red mass away from the analytically expected position,
 * so the centroid is the check the E-check's canvas-presence
 * assertion could never make.
 */
export function fusionRedCentroid(
  pixels: FusionPixels,
  threshold = 10,
): { count: number; cx: number | null; cy: number | null } {
  let count = 0;
  let sx = 0;
  let sy = 0;
  for (let row = 0; row < pixels.rows; row++) {
    for (let col = 0; col < pixels.cols; col++) {
      const i = (row * pixels.cols + col) * 4;
      const r = pixels.data[i];
      const g = pixels.data[i + 1];
      if (r - g >= threshold) {
        count += 1;
        sx += col;
        sy += row;
      }
    }
  }
  if (count === 0) return { count: 0, cx: null, cy: null };
  return { count, cx: sx / count, cy: sy / count };
}
