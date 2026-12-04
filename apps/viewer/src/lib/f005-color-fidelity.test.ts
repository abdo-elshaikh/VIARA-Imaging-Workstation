// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { imageLoader, type Types } from '@cornerstonejs/core';
import { exportActiveViewportPng } from './exportPng';
import { isColorDicomImage, readColorPixelAt, renderExportRgbaBuffer } from './colorPixel';
import type { ParsedDicom } from './dicom';

describe('F-005 — Color DICOM Pixel Probe & PNG Export Fidelity', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('decodes RGB interleaved, RGB planar, YBR_FULL (without double conversion), Palette LUT, and non-square patterns accurately', () => {
    // 3x2 non-square image: Red, Green, Blue / White, Black, Mixed(128,64,192)
    const rows = 2;
    const columns = 3;
    const expected = [
      [255, 0, 0],
      [0, 255, 0],
      [0, 0, 255],
      [255, 255, 255],
      [0, 0, 0],
      [128, 64, 192],
    ];

    // 1. RGB Interleaved (PlanarConfiguration=0)
    const inter = new Uint8Array(expected.flat());
    expect(readColorPixelAt(0, 0, { pixelData: inter, rows, columns, samplesPerPixel: 3, photometricInterpretation: 'RGB', planarConfiguration: 0 })).toEqual({ r: 255, g: 0, b: 0, a: 255 });
    expect(readColorPixelAt(1, 2, { pixelData: inter, rows, columns, samplesPerPixel: 3, photometricInterpretation: 'RGB', planarConfiguration: 0 })).toEqual({ r: 128, g: 64, b: 192, a: 255 });

    // 2. RGB Planar (PlanarConfiguration=1, unconverted)
    const planar = new Uint8Array([
      ...expected.map((p) => p[0]!),
      ...expected.map((p) => p[1]!),
      ...expected.map((p) => p[2]!),
    ]);
    expect(readColorPixelAt(0, 1, { pixelData: planar, rows, columns, samplesPerPixel: 3, photometricInterpretation: 'RGB', planarConfiguration: 1, alreadyConvertedToRgb: false })).toEqual({ r: 0, g: 255, b: 0, a: 255 });
    expect(readColorPixelAt(1, 2, { pixelData: planar, rows, columns, samplesPerPixel: 3, photometricInterpretation: 'RGB', planarConfiguration: 1, alreadyConvertedToRgb: false })).toEqual({ r: 128, g: 64, b: 192, a: 255 });

    // 3. YBR_FULL raw vs Cornerstone-already-converted: must NOT double convert when alreadyConvertedToRgb=true!
    const ybrRaw = new Uint8Array([
      76, 85, 255,    // approx Pure Red
      150, 44, 21,    // approx Pure Green
      29, 255, 107,   // approx Pure Blue
      255, 128, 128,  // White
      0, 128, 128,    // Black
      94, 183, 152,   // Mixed(128,64,192)
    ]);
    const ybrDecoded = readColorPixelAt(0, 0, { pixelData: ybrRaw, rows, columns, samplesPerPixel: 3, photometricInterpretation: 'YBR_FULL', alreadyConvertedToRgb: false });
    expect(ybrDecoded.r).toBeGreaterThan(250);
    expect(ybrDecoded.g).toBeLessThanOrEqual(5);
    expect(ybrDecoded.b).toBeLessThanOrEqual(5);

    // Cornerstone already converted to RGB (alreadyConvertedToRgb=true): no second conversion!
    expect(readColorPixelAt(1, 2, { pixelData: inter, rows, columns, samplesPerPixel: 3, photometricInterpretation: 'YBR_FULL', alreadyConvertedToRgb: true })).toEqual({ r: 128, g: 64, b: 192, a: 255 });

    // 4. Cornerstone RGBA (len = 4*W*H) + PALETTE COLOR detection
    expect(isColorDicomImage({ samplesPerPixel: 1, photometricInterpretation: 'PALETTE COLOR' })).toBe(true);
    expect(isColorDicomImage({ samplesPerPixel: 1, photometricInterpretation: 'MONOCHROME2' })).toBe(false);
    const rgbaBuf = renderExportRgbaBuffer({
      pixelData: inter,
      rows,
      columns,
      samplesPerPixel: 3,
      photometricInterpretation: 'RGB',
      windowWidth: 10, // must be IGNORED for color!
      windowCenter: -500,
      grayscaleInput: {
        alreadyRescaled: false,
        modalityLutApplied: false,
        modalityLut: null,
        voiLut: null,
        rescaleSlope: 1,
        rescaleIntercept: 0,
      },
    });
    expect(Array.from(rgbaBuf.slice(0, 4))).toEqual([255, 0, 0, 255]);
    expect(Array.from(rgbaBuf.slice(20, 24))).toEqual([128, 64, 192, 255]);
  });

  it('exports exact RGB channels through exportActiveViewportPng bypassing grayscale WW/WL windowing', async () => {
    // 2x2 test image: (Red, Green / Blue, Mixed(128,64,192))
    const width = 2;
    const height = 2;
    const expectedRgba = new Uint8ClampedArray([
      255, 0, 0, 255,
      0, 255, 0, 255,
      0, 0, 255, 255,
      128, 64, 192, 255,
    ]);
    // Interleaved RGB pixel array returned by Cornerstone/dicomImageLoader
    const rgbInterleaved = new Uint8Array([
      255, 0, 0,
      0, 255, 0,
      0, 0, 255,
      128, 64, 192,
    ]);

    imageLoader.registerImageLoader('mockcolor', () => ({
      promise: Promise.resolve({
        rows: height,
        columns: width,
        numberOfComponents: 3,
        color: true,
        getPixelData: () => rgbInterleaved,
      } as unknown as Types.IImage),
    }));

    let capturedImageData: Uint8ClampedArray | null = null;
    const fakeCtx = {
      font: '',
      fillStyle: '',
      measureText: () => ({ width: 50 }),
      createImageData: (w: number, h: number) => ({
        width: w,
        height: h,
        data: new Uint8ClampedArray(w * h * 4),
      }),
      putImageData: (img: { data: Uint8ClampedArray }) => {
        capturedImageData = new Uint8ClampedArray(img.data);
      },
      save: () => {},
      translate: () => {},
      rotate: () => {},
      scale: () => {},
      drawImage: () => {},
      restore: () => {},
      fillRect: () => {},
      fillText: () => {},
    };
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: () => fakeCtx,
          toBlob: (cb: (b: Blob | null) => void) => cb(new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' })),
        } as unknown as HTMLElement;
      }
      if (tag === 'a') {
        return { href: '', download: '', click: () => {} } as unknown as HTMLElement;
      }
      return document.createElementNS('http://www.w3.org/1999/xhtml', tag);
    });
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    const parsedImage: ParsedDicom = {
      file: new File([], 'rgb.dcm'),
      imageId: 'mockcolor:rgb-1',
      studyInstanceUID: '1.2.3',
      seriesInstanceUID: '1.2.3.1',
      sopInstanceUID: '1.2.3.1.1',
      rows: height,
      columns: width,
      samplesPerPixel: 3,
      photometricInterpretation: 'RGB',
      geometry: null,
      parseWarnings: [],
    };

    const origArrayBuffer = Blob.prototype.arrayBuffer;
    Blob.prototype.arrayBuffer = async () => new Uint8Array([
      137, 80, 78, 71, 13, 10, 26, 10,
      0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 2, 0, 0, 0, 2, 8, 6, 0, 0, 0, 0x72, 0xb6, 0x0d, 0x24,
      0, 0, 0, 0, 73, 69, 78, 68, 0xae, 0x42, 0x60, 0x82,
    ]).buffer;

    try {
      await exportActiveViewportPng({
        image: parsedImage,
        slotState: {
          voi: { windowWidth: 256, windowCenter: 128 },
          invert: false,
          cinePlaying: false,
          cineFps: 10,
          frameIndex: 0,
        },
        activeSlot: 0,
        mode: 'web',
        recordAudit: () => {},
        setExportError: (err) => {
          if (err) throw new Error(err);
        },
      });
    } finally {
      Blob.prototype.arrayBuffer = origArrayBuffer;
    }

    expect(capturedImageData).not.toBeNull();
    expect(Array.from(capturedImageData!)).toEqual(Array.from(expectedRgba));
  });
});
