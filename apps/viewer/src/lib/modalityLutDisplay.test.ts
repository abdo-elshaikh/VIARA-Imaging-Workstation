import { describe, expect, it } from 'vitest';
import {
  applyModalityLutToLoadedImage,
  isModalityLutApplied,
  registerModalityLutImage,
  unregisterModalityLutImages,
  type LoadedImageLike,
} from './modalityLutDisplay';
import type { ParsedLut } from './lut';

function modLut(): ParsedLut {
  return {
    valid: true,
    identity: false,
    entries: 256,
    firstMapped: 0,
    bitsPerEntry: 16,
    data: Int32Array.from({ length: 256 }, (_, i) => 2 * i),
  };
}

function fakeImage(overrides: Partial<LoadedImageLike> = {}): LoadedImageLike & {
  pixels: Uint16Array;
} {
  const pixels = new Uint16Array([0, 32, 255]);
  return {
    imageId: 'dicomfile:0',
    color: false,
    numberOfComponents: 1,
    minPixelValue: 0,
    maxPixelValue: 255,
    imageFrame: { smallestPixelValue: 0, largestPixelValue: 255 },
    getPixelData: () => pixels,
    pixels,
    ...overrides,
  };
}

describe('modalityLutDisplay.ts — RB-B-03 display applies the Modality LUT', () => {
  it('applies the registered LUT in place exactly once, and refreshes min/max', () => {
    const img = fakeImage();
    registerModalityLutImage(img.imageId, modLut());
    expect(applyModalityLutToLoadedImage(img)).toBe('applied');
    expect([...img.pixels]).toEqual([0, 64, 510]);
    expect(isModalityLutApplied(img.pixels)).toBe(true);
    expect(img.minPixelValue).toBe(0);
    expect(img.maxPixelValue).toBe(510);
    expect(img.imageFrame?.largestPixelValue).toBe(510);
    // Second application is a no-op (never double-applies).
    expect(applyModalityLutToLoadedImage(img)).toBe('already-applied');
    expect([...img.pixels]).toEqual([0, 64, 510]);
    unregisterModalityLutImages([img.imageId]);
  });

  it('does not apply when the loader already rescaled (would double-transform)', () => {
    const img = fakeImage({ preScale: { scalingParameters: { rescaleSlope: 2, rescaleIntercept: 0 } } });
    registerModalityLutImage(img.imageId, modLut());
    expect(applyModalityLutToLoadedImage(img)).toBe('already-rescaled');
    expect([...img.pixels]).toEqual([0, 32, 255]);
    expect(isModalityLutApplied(img.pixels)).toBe(false);
    unregisterModalityLutImages([img.imageId]);
  });

  it('does not apply to colour / multi-component images, and skips unregistered ids', () => {
    const colour = fakeImage({ imageId: 'dicomfile:1', color: true, numberOfComponents: 3 });
    registerModalityLutImage(colour.imageId, modLut());
    expect(applyModalityLutToLoadedImage(colour)).toBe('not-monochrome');
    expect([...colour.pixels]).toEqual([0, 32, 255]);
    const unknown = fakeImage({ imageId: 'dicomfile:99' });
    expect(applyModalityLutToLoadedImage(unknown)).toBe('not-registered');
    unregisterModalityLutImages([colour.imageId]);
  });

  it('promotes an 8-bit array when the LUT exceeds 255 so display matches measurements (IMG-02)', () => {
    const pixels = new Uint8Array([0, 32, 255]);
    let current: ArrayLike<number> = pixels;
    const img: LoadedImageLike = {
      imageId: 'dicomfile:2',
      color: false,
      numberOfComponents: 1,
      rows: 1,
      columns: 3,
      getPixelData: () => current,
    };
    // Monkeypatch check: updateImagePixelBuffer replaces img.getPixelData
    Object.defineProperty(img, 'getPixelData', {
      writable: true,
      value: () => current,
    });
    registerModalityLutImage(img.imageId, modLut());
    expect(applyModalityLutToLoadedImage(img)).toBe('applied-upgraded');
    const upgraded = img.getPixelData();
    expect(upgraded).toBeInstanceOf(Uint16Array);
    expect([...(upgraded as Uint16Array)]).toEqual([0, 64, 510]);
    expect(isModalityLutApplied(upgraded)).toBe(true);
    expect(img.dataType).toBe('Uint16Array');
    expect(img.minPixelValue).toBe(0);
    expect(img.maxPixelValue).toBe(510);
    unregisterModalityLutImages([img.imageId]);
  });

  it('rejects a LUT whose output exceeds exact Float32 integer precision (> 16,777,216)', () => {
    const pixels = new Uint8Array([0, 1]);
    const extremeLut: ParsedLut = {
      valid: true,
      identity: false,
      entries: 2,
      firstMapped: 0,
      bitsPerEntry: 16,
      data: new Int32Array([0, 20_000_000]),
    };
    const img: LoadedImageLike = {
      imageId: 'dicomfile:extreme',
      color: false,
      numberOfComponents: 1,
      getPixelData: () => pixels,
    };
    registerModalityLutImage(img.imageId, extremeLut);
    expect(applyModalityLutToLoadedImage(img)).toBe('array-cannot-hold-lut');
    unregisterModalityLutImages([img.imageId]);
  });

  it('unregistering drops the entry so a later load of the same id is untouched', () => {
    const img = fakeImage({ imageId: 'dicomfile:3' });
    registerModalityLutImage(img.imageId, modLut());
    unregisterModalityLutImages([img.imageId]);
    expect(applyModalityLutToLoadedImage(img)).toBe('not-registered');
    expect([...img.pixels]).toEqual([0, 32, 255]);
  });

  it('ignores identity / invalid LUTs at registration time', () => {
    const img = fakeImage({ imageId: 'dicomfile:4' });
    registerModalityLutImage(img.imageId, { ...modLut(), identity: true });
    expect(applyModalityLutToLoadedImage(img)).toBe('not-registered');
    registerModalityLutImage(img.imageId, { ...modLut(), valid: false, error: 'bad' });
    expect(applyModalityLutToLoadedImage(img)).toBe('not-registered');
  });
});
