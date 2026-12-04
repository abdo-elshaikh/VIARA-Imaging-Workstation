/**
 * colorPixel.ts — Deterministic multi-channel color DICOM decoding,
 * Pixel Probe readout, and RGBA PNG export buffer construction (F-005).
 *
 * Handles:
 * - Cornerstone-converted color buffers (alreadyConvertedToRgb / image.color):
 *   interleaved RGB (length = 3 * W * H) or RGBA (length = 4 * W * H)
 * - Unconverted raw RGB interleaved (PlanarConfiguration = 0) and RGB planar (= 1)
 * - Unconverted YBR_FULL / YBR_FULL_422 (ITU-R BT.601 full-range, never double-converted
 *   when already converted to RGB/RGBA)
 * - PALETTE COLOR fallback via red/green/blue LUT descriptors when unexpanded
 *
 * Pure module: no DOM, no Cornerstone imports.
 */

import { mapPixelForExport, type ExportPixelTransformInput } from './exportDisplay';

export interface ColorPixelDescriptor {
  pixelData: ArrayLike<number>;
  rows: number;
  columns: number;
  samplesPerPixel?: number;
  photometricInterpretation?: string;
  planarConfiguration?: number;
  numberOfComponents?: number;
  /** True when the decoder/loader (e.g. Cornerstone createImage) already converted planar/YBR/palette to RGB(A). */
  alreadyConvertedToRgb?: boolean;
  paletteLut?: {
    red: ArrayLike<number>;
    green: ArrayLike<number>;
    blue: ArrayLike<number>;
    firstMappedPixelValue?: number;
    bitsPerEntry?: number;
  };
}

export interface RgbTuple {
  r: number;
  g: number;
  b: number;
  a: number;
}

const COLOR_PHOTOMETRICS = new Set([
  'RGB',
  'YBR_FULL',
  'YBR_FULL_422',
  'YBR_PARTIAL_422',
  'YBR_PARTIAL_420',
  'YBR_ICT',
  'YBR_RCT',
  'PALETTE COLOR',
]);

export function isColorDicomImage(info: {
  samplesPerPixel?: number;
  photometricInterpretation?: string;
  numberOfComponents?: number;
  color?: boolean;
} | null | undefined): boolean {
  if (!info) return false;
  if ((info.samplesPerPixel ?? 1) > 1) return true;
  if ((info.numberOfComponents ?? 1) >= 3) return true;
  if (info.color === true) return true;
  const pi = info.photometricInterpretation?.trim().toUpperCase();
  return Boolean(pi && COLOR_PHOTOMETRICS.has(pi));
}

function clampByte(v: number): number {
  if (!Number.isFinite(v)) return 0;
  if (v <= 0) return 0;
  if (v >= 255) return 255;
  return Math.round(v);
}

function ybrFullToRgb(yRaw: number, cbRaw: number, crRaw: number): [number, number, number] {
  const y = yRaw;
  const cb = cbRaw - 128;
  const cr = crRaw - 128;
  return [
    clampByte(y + 1.402 * cr),
    clampByte(y - 0.344136 * cb - 0.714136 * cr),
    clampByte(y + 1.772 * cb),
  ];
}

export function readColorPixelAt(
  row: number,
  col: number,
  desc: ColorPixelDescriptor,
): RgbTuple {
  const { rows, columns, pixelData } = desc;
  const totalPixels = rows * columns;
  if (row < 0 || row >= rows || col < 0 || col >= columns || totalPixels <= 0) {
    return { r: 0, g: 0, b: 0, a: 255 };
  }
  const p = row * columns + col;
  const len = pixelData.length;
  const pi = desc.photometricInterpretation?.trim().toUpperCase() ?? '';
  const alreadyRgb = desc.alreadyConvertedToRgb === true;

  if (len >= totalPixels * 4) {
    const base = p * 4;
    return {
      r: clampByte(pixelData[base] as number),
      g: clampByte(pixelData[base + 1] as number),
      b: clampByte(pixelData[base + 2] as number),
      a: 255,
    };
  }

  if (len >= totalPixels * 3) {
    let c0: number;
    let c1: number;
    let c2: number;
    if (desc.planarConfiguration === 1 && !alreadyRgb) {
      c0 = pixelData[p] as number;
      c1 = pixelData[totalPixels + p] as number;
      c2 = pixelData[totalPixels * 2 + p] as number;
    } else {
      const base = p * 3;
      c0 = pixelData[base] as number;
      c1 = pixelData[base + 1] as number;
      c2 = pixelData[base + 2] as number;
    }
    if (!alreadyRgb && (pi === 'YBR_FULL' || pi === 'YBR_FULL_422')) {
      const [r, g, b] = ybrFullToRgb(c0, c1, c2);
      return { r, g, b, a: 255 };
    }
    return {
      r: clampByte(c0),
      g: clampByte(c1),
      b: clampByte(c2),
      a: 255,
    };
  }

  if (pi === 'PALETTE COLOR' && desc.paletteLut && len >= totalPixels) {
    const first = desc.paletteLut.firstMappedPixelValue ?? 0;
    const idx = Math.max(
      0,
      Math.min(desc.paletteLut.red.length - 1, Math.round((pixelData[p] as number) - first)),
    );
    const shift = (desc.paletteLut.bitsPerEntry ?? 8) > 8 ? 8 : 0;
    return {
      r: clampByte((desc.paletteLut.red[idx] as number) >> shift),
      g: clampByte((desc.paletteLut.green[idx] as number) >> shift),
      b: clampByte((desc.paletteLut.blue[idx] as number) >> shift),
      a: 255,
    };
  }

  // Fallback monochrome intensity repeated cleanly if unexpectedly 1-component
  const v = clampByte(pixelData[p] as number);
  return { r: v, g: v, b: v, a: 255 };
}

export interface RenderExportRgbaOptions extends ColorPixelDescriptor {
  invert?: boolean;
  windowWidth: number;
  windowCenter: number;
  grayscaleInput: ExportPixelTransformInput;
  colorFlagFromLoader?: boolean;
}

/**
 * Render an RGBA byte buffer (`4 * rows * columns`) for PNG export.
 * Color images bypass grayscale window/leveling and write exact `(R, G, B, 255)`
 * channels; grayscale images flow identically through `mapPixelForExport`.
 */
export function renderExportRgbaBuffer(opts: RenderExportRgbaOptions): Uint8ClampedArray {
  const { rows, columns, pixelData, invert = false } = opts;
  const totalPixels = rows * columns;
  const out = new Uint8ClampedArray(totalPixels * 4);

  const isColor = isColorDicomImage({
    samplesPerPixel: opts.samplesPerPixel,
    photometricInterpretation: opts.photometricInterpretation,
    numberOfComponents: opts.numberOfComponents,
    color: opts.colorFlagFromLoader,
  });

  if (isColor) {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < columns; c++) {
        const px = readColorPixelAt(r, c, opts);
        const o = (r * columns + c) * 4;
        out[o] = invert ? 255 - px.r : px.r;
        out[o + 1] = invert ? 255 - px.g : px.g;
        out[o + 2] = invert ? 255 - px.b : px.b;
        out[o + 3] = 255;
      }
    }
    return out;
  }

  for (let i = 0; i < totalPixels; i++) {
    let v = mapPixelForExport(
      pixelData[i] as number,
      opts.windowWidth,
      opts.windowCenter,
      opts.grayscaleInput,
    );
    if (invert) v = 255 - v;
    const o = i * 4;
    out[o] = v;
    out[o + 1] = v;
    out[o + 2] = v;
    out[o + 3] = 255;
  }
  return out;
}
