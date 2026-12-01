/**
 * windowing.ts — window width / level (VOI LUT) helpers.
 * Pure functions, unit-tested in geometry.test.ts.
 */

export interface WindowPreset {
  name: string;
  windowWidth: number;
  windowCenter: number;
}

export const WINDOW_PRESETS: WindowPreset[] = [
  { name: 'Brain', windowWidth: 80, windowCenter: 40 },
  { name: 'Lung', windowWidth: 1500, windowCenter: -600 },
  { name: 'Bone', windowWidth: 2000, windowCenter: 500 },
  { name: 'Abdomen', windowWidth: 400, windowCenter: 50 },
  { name: 'Soft Tissue', windowWidth: 350, windowCenter: 50 },
];

/** VOI range [lower, upper] for a WW/WL pair (DICOM linear VOI LUT). */
export function voiRange(
  windowWidth: number,
  windowCenter: number,
): { lower: number; upper: number } {
  return {
    lower: windowCenter - windowWidth / 2,
    upper: windowCenter + windowWidth / 2,
  };
}

/**
 * Linear VOI mapping of a stored/rescaled pixel value to an 8-bit
 * display value (0–255). Values outside the window clamp.
 * WW <= 0 is invalid and returns 0 (callers validate input).
 */
export function mapPixelToDisplay(
  value: number,
  windowWidth: number,
  windowCenter: number,
): number {
  if (!(windowWidth > 0) || !Number.isFinite(value)) {
    return 0;
  }
  const { lower } = voiRange(windowWidth, windowCenter);
  const v = ((value - lower) / windowWidth) * 255;
  return Math.min(255, Math.max(0, v));
}
