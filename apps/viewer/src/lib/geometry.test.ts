import { describe, expect, it } from 'vitest';
import {
  calibrationStatus,
  distanceMm,
  distancePixels,
  labelForDirection,
  orientationMarkers,
  orientationMarkersForDisplay,
  patientToPixel,
  pixelToPatient,
  slicePosition,
  sortImagesByGeometry,
  type ImageGeometry,
  type Vec3,
} from './geometry';
import { mapPixelToDisplay, voiRange, WINDOW_PRESETS } from './windowing';

const axial: ImageGeometry = {
  imagePositionPatient: [0, 0, 0],
  imageOrientationPatient: [
    [1, 0, 0],
    [0, 1, 0],
  ],
  pixelSpacing: [1, 1],
  rows: 512,
  columns: 512,
};

const anisotropic: ImageGeometry = {
  imagePositionPatient: [10, -20, 30],
  imageOrientationPatient: [
    [1, 0, 0],
    [0, 1, 0],
  ],
  pixelSpacing: [0.5, 2.0], // rowSpacing 0.5 mm, colSpacing 2.0 mm
  rows: 256,
  columns: 256,
};

// Oblique: row dir 45° in the XY plane, column dir along Z.
const s45 = Math.SQRT1_2;
const oblique: ImageGeometry = {
  imagePositionPatient: [0, 0, 0],
  imageOrientationPatient: [
    [s45, s45, 0],
    [0, 0, 1],
  ],
  pixelSpacing: [1, 1],
  rows: 256,
  columns: 256,
};

describe('pixelToPatient (DICOM C.7.6.2.1.1)', () => {
  it('top-left pixel centre is IPP (zero-based, pixel-centre)', () => {
    expect(pixelToPatient(axial, { row: 0, col: 0 })).toEqual([0, 0, 0]);
    expect(pixelToPatient(anisotropic, { row: 0, col: 0 })).toEqual([10, -20, 30]);
  });

  it('moves along row/col direction cosines with spacing', () => {
    // axial, 1 mm spacing: col +10 -> +10 in X; row +5 -> +5 in Y
    expect(pixelToPatient(axial, { row: 5, col: 10 })).toEqual([10, 5, 0]);
    // anisotropic: col +10 * 2.0 mm = +20 X; row +4 * 0.5 mm = +2 Y
    expect(pixelToPatient(anisotropic, { row: 4, col: 10 })).toEqual([30, -18, 30]);
  });

  it('round-trips through patientToPixel', () => {
    for (const g of [axial, anisotropic, oblique]) {
      for (const p of [
        { row: 0, col: 0 },
        { row: 37, col: 123 },
        { row: 255, col: 255 },
      ]) {
        const back = patientToPixel(g, pixelToPatient(g, p));
        expect(back).not.toBeNull();
        expect(back!.row).toBeCloseTo(p.row, 9);
        expect(back!.col).toBeCloseTo(p.col, 9);
      }
    }
  });
});

describe('distance', () => {
  it('axial 3-4-5 triangle is 5 mm at 1 mm spacing', () => {
    expect(
      distanceMm(axial, { row: 0, col: 0 }, { row: 3, col: 4 }),
    ).toBeCloseTo(5, 9);
  });

  it('anisotropic spacing weights row/col differently', () => {
    // 10 cols * 2.0 mm = 20 mm; 0 rows -> 20 mm
    expect(
      distanceMm(anisotropic, { row: 0, col: 0 }, { row: 0, col: 10 }),
    ).toBeCloseTo(20, 9);
    // 4 rows * 0.5 mm = 2 mm
    expect(
      distanceMm(anisotropic, { row: 0, col: 0 }, { row: 4, col: 0 }),
    ).toBeCloseTo(2, 9);
    // combined: sqrt(20^2 + 2^2)
    expect(
      distanceMm(anisotropic, { row: 0, col: 0 }, { row: 4, col: 10 }),
    ).toBeCloseTo(Math.hypot(20, 2), 9);
  });

  it('oblique IOP: diagonal in-plane distance is exact', () => {
    // 10 cols along (s45,s45,0): displacement 10/sqrt(2) in X and Y
    const d = distanceMm(oblique, { row: 0, col: 0 }, { row: 0, col: 10 });
    expect(d).toBeCloseTo(10, 9);
    // row direction is Z: 7 rows -> 7 mm
    expect(
      distanceMm(oblique, { row: 0, col: 0 }, { row: 7, col: 0 }),
    ).toBeCloseTo(7, 9);
    // mixed: sqrt(10^2 + 7^2) — row and col dirs are orthogonal
    expect(
      distanceMm(oblique, { row: 0, col: 0 }, { row: 7, col: 10 }),
    ).toBeCloseTo(Math.hypot(10, 7), 9);
  });

  it('same point is zero; pixel distance ignores spacing', () => {
    expect(distanceMm(axial, { row: 5, col: 5 }, { row: 5, col: 5 })).toBe(0);
    expect(distancePixels({ row: 0, col: 0 }, { row: 3, col: 4 })).toBeCloseTo(5, 9);
    expect(distancePixels({ row: 0, col: 0 }, { row: 0, col: 10 })).toBe(10);
  });
});

describe('calibrationStatus', () => {
  it('calibrated for complete valid geometry', () => {
    expect(calibrationStatus(axial)).toEqual({ calibrated: true });
  });

  it('uncalibrated when PixelSpacing is missing', () => {
    const s = calibrationStatus({ ...axial, pixelSpacing: undefined });
    expect(s.calibrated).toBe(false);
    if (!s.calibrated) {
      expect(s.reasons.join(' ')).toMatch(/PixelSpacing/);
    }
  });

  it('uncalibrated when IOP is missing', () => {
    const s = calibrationStatus({ ...axial, imageOrientationPatient: undefined });
    expect(s.calibrated).toBe(false);
    if (!s.calibrated) {
      expect(s.reasons.join(' ')).toMatch(/ImageOrientationPatient/);
    }
  });

  it('uncalibrated when IPP is missing', () => {
    const s = calibrationStatus({ ...axial, imagePositionPatient: undefined });
    expect(s.calibrated).toBe(false);
  });

  it('uncalibrated for non-orthogonal direction cosines', () => {
    const bad: ImageGeometry = {
      ...axial,
      imageOrientationPatient: [
        [1, 0, 0],
        [1, 0, 0],
      ],
    };
    expect(calibrationStatus(bad).calibrated).toBe(false);
  });

  it('uncalibrated for zero or negative spacing', () => {
    expect(calibrationStatus({ ...axial, pixelSpacing: [0, 1] }).calibrated).toBe(false);
    expect(calibrationStatus({ ...axial, pixelSpacing: [1, -1] }).calibrated).toBe(false);
  });

  it('uncalibrated for null geometry', () => {
    expect(calibrationStatus(null).calibrated).toBe(false);
    expect(calibrationStatus(undefined).calibrated).toBe(false);
  });
});

describe('slice sorting by geometry', () => {
  it('sorts by projected IPP onto slice normal, not input order', () => {
    const mk = (z: number) => ({
      geometry: { ...axial, imagePositionPatient: [0, 0, z] as [number, number, number] },
      z,
    });
    const shuffled = [mk(30), mk(-10), mk(10), mk(0)];
    const sorted = sortImagesByGeometry(shuffled);
    expect(sorted.map((s) => s.z)).toEqual([-10, 0, 10, 30]);
  });

  it('uses the oblique slice normal, not the Z coordinate alone', () => {
    // Normal for oblique = X x Y = (s45,s45,0) x (0,0,1) = (s45,-s45,0).
    // Two IPPs with the same Z but different projection must order by projection.
    const a = {
      geometry: { ...oblique, imagePositionPatient: [10, 0, 5] as [number, number, number] },
      id: 'a',
    };
    const b = {
      geometry: { ...oblique, imagePositionPatient: [0, 10, 5] as [number, number, number] },
      id: 'b',
    };
    // pos(a) = 10*s45, pos(b) = -10*s45 -> b first
    expect(slicePosition(a.geometry)).toBeCloseTo(10 * s45, 9);
    expect(slicePosition(b.geometry)).toBeCloseTo(-10 * s45, 9);
    expect(sortImagesByGeometry([a, b]).map((s) => s.id)).toEqual(['b', 'a']);
  });

  it('images without geometry sort last, stable, and do not disturb the rest', () => {
    const mk = (z: number) => ({
      geometry: { ...axial, imagePositionPatient: [0, 0, z] as [number, number, number] },
      id: `z${z}`,
    });
    const noGeom = { geometry: null, id: 'nogeom' };
    const input = [mk(20), noGeom, mk(0)];
    expect(sortImagesByGeometry(input).map((s) => s.id)).toEqual(['z0', 'z20', 'nogeom']);
  });
});

describe('orientation markers', () => {
  it('axial: L/R and A/P', () => {
    expect(
      orientationMarkers([
        [1, 0, 0],
        [0, 1, 0],
      ]),
    ).toEqual({ top: 'A', bottom: 'P', left: 'R', right: 'L' });
  });

  it('sagittal-ish: head/feet on the vertical axis', () => {
    // Row dir = -Y (posterior), col dir = -Z (inferior): top = H, bottom = F.
    // Left edge = -X = +Y = P; right edge = +X = -Y = A.
    expect(
      orientationMarkers([
        [0, -1, 0],
        [0, 0, -1],
      ]),
    ).toEqual({ top: 'H', bottom: 'F', left: 'P', right: 'A' });
  });

  it('returns null when IOP is missing', () => {
    expect(orientationMarkers(null)).toBeNull();
    expect(orientationMarkers(undefined)).toBeNull();
  });

  it('labelForDirection picks the dominant LPS axis', () => {
    expect(labelForDirection([1, 0, 0])).toBe('L');
    expect(labelForDirection([0, -1, 0])).toBe('A');
    expect(labelForDirection([0, 0, -1])).toBe('F');
  });

  it('GEO-05: an exact 45° diagonal names both axes, never one by tie-break', () => {
    // The auditor's oblique IOP row direction: exactly between L and P.
    expect(labelForDirection([s45, s45, 0])).toBe('L/P');
    expect(labelForDirection([0, s45, s45])).toBe('P/H');
    expect(labelForDirection([-s45, -s45, 0])).toBe('R/A');
    expect(labelForDirection([0, -s45, -s45])).toBe('A/F');
  });

  it('GEO-05: a near-diagonal (42°, components 0.074 apart) is still oblique', () => {
    const a = (42 * Math.PI) / 180;
    expect(labelForDirection([Math.cos(a), Math.sin(a), 0])).toBe('L/P');
  });

  it('GEO-05: a clearly dominant direction keeps its single letter', () => {
    // 25° off the X axis: components differ by ~0.48, far above epsilon.
    const a = (25 * Math.PI) / 180;
    expect(labelForDirection([Math.cos(a), Math.sin(a), 0])).toBe('L');
    expect(labelForDirection([0, Math.cos(a), Math.sin(a)])).toBe('P');
  });

  it('GEO-05: the auditor oblique IOP gets combined markers, not L/R/R/L', () => {
    // IOP [0.707, 0.707, 0, -0.707, 0.707, 0]: both in-plane
    // directions are exactly diagonal, so every marker is combined.
    expect(
      orientationMarkers([
        [s45, s45, 0],
        [-s45, s45, 0],
      ]),
    ).toEqual({ top: 'L/A', bottom: 'R/P', left: 'R/A', right: 'L/P' });
  });
});

describe('orientation markers with display transform (B-10/GEO-03)', () => {
  const axialIop: [Vec3, Vec3] = [
    [1, 0, 0],
    [0, 1, 0],
  ];
  it('no transform matches the plain markers', () => {
    expect(orientationMarkersForDisplay(axialIop, {})).toEqual({
      top: 'A',
      bottom: 'P',
      left: 'R',
      right: 'L',
    });
  });

  it('flipHorizontal swaps left/right only', () => {
    expect(orientationMarkersForDisplay(axialIop, { flipHorizontal: true })).toEqual({
      top: 'A',
      bottom: 'P',
      left: 'L',
      right: 'R',
    });
  });

  it('flipVertical swaps top/bottom only', () => {
    expect(orientationMarkersForDisplay(axialIop, { flipVertical: true })).toEqual({
      top: 'P',
      bottom: 'A',
      left: 'R',
      right: 'L',
    });
  });

  it('rotate +90° (clockwise): old right edge moves to the bottom', () => {
    // Clockwise: screen-right = -Y, screen-down = +X.
    expect(orientationMarkersForDisplay(axialIop, { rotationDegrees: 90 })).toEqual({
      top: 'R',
      bottom: 'L',
      left: 'P',
      right: 'A',
    });
  });

  it('rotate 180° swaps both axes', () => {
    expect(orientationMarkersForDisplay(axialIop, { rotationDegrees: 180 })).toEqual({
      top: 'P',
      bottom: 'A',
      left: 'L',
      right: 'R',
    });
  });

  it('flip then rotate composes (flipHorizontal + rotate 90°)', () => {
    // FlipH first (X -> -X), then clockwise 90°: right = -Y, down = -X.
    expect(
      orientationMarkersForDisplay(axialIop, { flipHorizontal: true, rotationDegrees: 90 }),
    ).toEqual({ top: 'L', bottom: 'R', left: 'P', right: 'A' });
  });

  it('returns null when IOP is missing', () => {
    expect(orientationMarkersForDisplay(null, { rotationDegrees: 90 })).toBeNull();
  });
});

describe('windowing (VOI LUT)', () => {
  it('voiRange is centre ± width/2', () => {
    expect(voiRange(80, 40)).toEqual({ lower: 0, upper: 80 });
    expect(voiRange(1500, -600)).toEqual({ lower: -1350, upper: 150 });
  });

  it('maps window centre to mid-grey and clamps outside', () => {
    expect(mapPixelToDisplay(40, 80, 40)).toBeCloseTo(127.5, 9);
    expect(mapPixelToDisplay(0, 80, 40)).toBeCloseTo(0, 9);
    expect(mapPixelToDisplay(80, 80, 40)).toBeCloseTo(255, 9);
    expect(mapPixelToDisplay(-1000, 80, 40)).toBe(0);
    expect(mapPixelToDisplay(1000, 80, 40)).toBe(255);
  });

  it('lung preset maps air (-1000) dark and soft tissue bright', () => {
    const lung = WINDOW_PRESETS.find((p) => p.name === 'Lung')!;
    expect(mapPixelToDisplay(-1000, lung.windowWidth, lung.windowCenter)).toBeLessThan(100);
    expect(mapPixelToDisplay(0, lung.windowWidth, lung.windowCenter)).toBeGreaterThan(200);
  });

  it('all presets have positive width', () => {
    for (const p of WINDOW_PRESETS) {
      expect(p.windowWidth).toBeGreaterThan(0);
    }
    expect(WINDOW_PRESETS.map((p) => p.name)).toEqual([
      'Brain',
      'Lung',
      'Bone',
      'Abdomen',
      'Soft Tissue',
    ]);
  });
});
