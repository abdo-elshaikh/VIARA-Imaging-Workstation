import { describe, expect, it } from 'vitest';
import {
  angleDegrees,
  applyRescale,
  bidirectionalDimensions,
  cobbAngleDegrees,
  cobbAnglePixels,
  computePolygonRoiStats,
  computeRoiStats,
  polygonAreaMm2,
  polygonAreaPx,
  polygonPerimeterMm,
  polygonPerimeterPx,
  roiAreaMm2,
  type ImageGeometry,
  type RoiMeasurement,
} from './measurements';

/** Phantom geometry: axial, 0.5 x 0.5 mm (datasets/synthetic-ct-phantom). */
const phantom: ImageGeometry = {
  imagePositionPatient: [0, 0, 0],
  imageOrientationPatient: [
    [1, 0, 0],
    [0, 1, 0],
  ],
  pixelSpacing: [0.5, 0.5],
  rows: 256,
  columns: 256,
};

/** Anisotropic axial geometry: row 0.5 mm, col 2.0 mm. */
const anisotropic: ImageGeometry = {
  imagePositionPatient: [10, -20, 30],
  imageOrientationPatient: [
    [1, 0, 0],
    [0, 1, 0],
  ],
  pixelSpacing: [0.5, 2.0],
  rows: 256,
  columns: 256,
};

/** Oblique: row dir 45° in XY, col dir along Z, 1 x 1 mm. */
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

describe('angleDegrees', () => {
  it('phantom markers: angle at A between B and C is 90 degrees', () => {
    // A(128,78) B(128,178) C(78,78): A->B is +100 cols, A->C is -50 rows,
    // orthogonal in patient space at 0.5 mm spacing.
    expect(
      angleDegrees(
        phantom,
        { row: 128, col: 78 },
        { row: 128, col: 178 },
        { row: 78, col: 78 },
      ),
    ).toBeCloseTo(90, 9);
  });

  it('anisotropic: hand-computed 26.565 deg (atan(1/2))', () => {
    // Vertex (0,0), a=(row 2, col 1), b=(row 0, col 1).
    // Patient space (col along X at 2.0 mm, row along Y at 0.5 mm):
    //   Va = (1*2.0, 2*0.5, 0) = (2, 1, 0); Vb = (2, 0, 0).
    // Angle between (2,1) and (2,0): tan(angle) = 1/2, angle = atan(0.5)
    // = 26.56505118 deg. Computed here from atan, independently of
    // angleDegrees (which uses acos of the dot product).
    expect(
      angleDegrees(
        anisotropic,
        { row: 0, col: 0 },
        { row: 2, col: 1 },
        { row: 0, col: 1 },
      ),
    ).toBeCloseTo((Math.atan(0.5) * 180) / Math.PI, 9);
  });

  it('anisotropic: pixel-space 45 deg is NOT the patient-space angle', () => {
    // Pixel vectors (1,1) and (0,1) make 45 deg in pixel space.
    // Patient space: Va = (2, 0.5, 0), Vb = (2, 0, 0);
    // tan(angle) = 0.5/2 = 0.25, angle = atan(0.25) = 14.03624347 deg.
    const ang = angleDegrees(
      anisotropic,
      { row: 0, col: 0 },
      { row: 1, col: 1 },
      { row: 0, col: 1 },
    );
    expect(ang).toBeCloseTo((Math.atan(0.25) * 180) / Math.PI, 9);
    expect(ang).not.toBeCloseTo(45, 1);
  });

  it('oblique: hand-computed 45 deg', () => {
    // Vertex (0,0), a=(row 0, col 10), b=(row 10, col 10), spacing 1x1.
    // Va = 10*(s45, s45, 0) = (7.071, 7.071, 0), |Va| = 10.
    // Vb = Va + 10*(0,0,1) = (7.071, 7.071, 10), |Vb| = sqrt(200) = 14.142.
    // Va.Vb = 50 + 50 + 0 = 100; cos = 100 / (10 * 14.142) = 0.7071 -> 45 deg.
    expect(
      angleDegrees(
        oblique,
        { row: 0, col: 0 },
        { row: 0, col: 10 },
        { row: 10, col: 10 },
      ),
    ).toBeCloseTo(45, 9);
  });

  it('collinear points give 0 deg; opposite directions give 180 deg', () => {
    expect(
      angleDegrees(
        phantom,
        { row: 0, col: 0 },
        { row: 0, col: 10 },
        { row: 0, col: 20 },
      ),
    ).toBeCloseTo(0, 9);
    expect(
      angleDegrees(
        phantom,
        { row: 0, col: 10 },
        { row: 0, col: 0 },
        { row: 0, col: 20 },
      ),
    ).toBeCloseTo(180, 9);
  });

  it('throws when the vertex coincides with an arm endpoint', () => {
    expect(() =>
      angleDegrees(
        phantom,
        { row: 5, col: 5 },
        { row: 5, col: 5 },
        { row: 5, col: 9 },
      ),
    ).toThrow(/undefined/);
  });
});

describe('computeRoiStats — padding exclusion (RB-B-09)', () => {
  // Mirrors the real fixture (datasets/synthetic-qualified-suite/
  // signed-16bit-padding.dcm): 64x64, padding -2000, ring -1000,
  // centre 100 — scaled down to 5x5 here for exact hand-checks.
  //   -2000 -2000 -1000 -2000 -2000
  //   -2000 -1000 -1000 -1000 -2000
  //   -1000 -1000   100 -1000 -1000
  //   -2000 -1000 -1000 -1000 -2000
  //   -2000 -2000 -1000 -2000 -2000
  const PADDED_5X5 = [
    -2000, -2000, -1000, -2000, -2000,
    -2000, -1000, -1000, -1000, -2000,
    -1000, -1000, 100, -1000, -1000,
    -2000, -1000, -1000, -1000, -2000,
    -2000, -2000, -1000, -2000, -2000,
  ];
  const isPadding = (row: number, col: number) => PADDED_5X5[row * 5 + col] === -2000;
  const fullRect = { kind: 'rect' as const, center: { row: 2, col: 2 }, rx: 2, ry: 2 };

  it('without an exclusion the padding pixels drag the min to -2000', () => {
    const stats = computeRoiStats(PADDED_5X5, 5, 5, fullRect);
    expect(stats.count).toBe(25);
    expect(stats.min).toBe(-2000);
  });

  it('with an exclusion the padding pixels are not counted: min is the -1000 ring', () => {
    const stats = computeRoiStats(PADDED_5X5, 5, 5, fullRect, isPadding);
    expect(stats.count).toBe(13); // 12 ring pixels at -1000 + centre 100
    expect(stats.min).toBe(-1000);
    expect(stats.max).toBe(100);
    expect(stats.mean).toBeCloseTo((-1000 * 12 + 100) / 13, 10);
  });

  it('an all-padding region excludes to an empty region (never fake zeros)', () => {
    const stats = computeRoiStats(PADDED_5X5, 5, 5, {
      kind: 'rect',
      center: { row: 0, col: 0 },
      rx: 0,
      ry: 0,
    }, isPadding);
    expect(stats.count).toBe(0);
    expect(stats.min).toBeNull();
    expect(stats.mean).toBeNull();
  });

  it('computePolygonRoiStats honours the same exclusion', () => {
    const poly = [
      { row: 0, col: 0 },
      { row: 0, col: 4 },
      { row: 4, col: 4 },
      { row: 4, col: 0 },
    ];
    const without = computePolygonRoiStats(PADDED_5X5, 5, 5, poly);
    expect(without.min).toBe(-2000);
    // Ray casting includes rows 0..3, cols 0..3 (16 pixels); 5 of
    // them are padding — (0,0), (0,1), (0,3), (1,0), (3,0) — so 11
    // remain, min the -1000 ring.
    const stats = computePolygonRoiStats(PADDED_5X5, 5, 5, poly, isPadding);
    expect(stats.count).toBe(11);
    expect(stats.min).toBe(-1000);
  });
});

describe('computeRoiStats', () => {
  it('uniform array: mean/min/max exact, stddev 0', () => {
    const values = new Array(16).fill(7); // 4x4, all 7
    const stats = computeRoiStats(values, 4, 4, {
      kind: 'rect',
      center: { row: 1.5, col: 1.5 },
      rx: 1.5,
      ry: 1.5,
    });
    expect(stats).toEqual({
      count: 16,
      min: 7,
      max: 7,
      mean: 7,
      stddev: 0,
      median: 7,
    });
  });

  it('3x3 values 1..9, full rect: exact mean/median/stddev', () => {
    // values 1..9, mean 5; squared diffs 16+9+4+1+0+1+4+9+16 = 60;
    // population variance 60/9, stddev sqrt(60/9) = 2.58198889.
    const values = [1, 2, 3, 4, 5, 6, 7, 8, 9];
    const stats = computeRoiStats(values, 3, 3, {
      kind: 'rect',
      center: { row: 1, col: 1 },
      rx: 1,
      ry: 1,
    });
    expect(stats.count).toBe(9);
    expect(stats.min).toBe(1);
    expect(stats.max).toBe(9);
    expect(stats.mean).toBeCloseTo(5, 12);
    expect(stats.median).toBe(5);
    expect(stats.stddev).toBeCloseTo(Math.sqrt(60 / 9), 12);
  });

  it('even count: median is the mean of the two middle values', () => {
    // 2x2 [1,2,3,100]: mean 26.5, median (2+3)/2 = 2.5;
    // squared diffs 650.25+600.25+552.25+5402.25 = 7205; var 7205/4.
    const stats = computeRoiStats([1, 2, 3, 100], 2, 2, {
      kind: 'rect',
      center: { row: 0.5, col: 0.5 },
      rx: 0.5,
      ry: 0.5,
    });
    expect(stats.count).toBe(4);
    expect(stats.mean).toBeCloseTo(26.5, 12);
    expect(stats.median).toBe(2.5);
    expect(stats.stddev).toBeCloseTo(Math.sqrt(1801.25), 9);
  });

  it('ellipse excludes corners: 3x3 cross of 5 pixels, exact stats', () => {
    // Ellipse centre (1,1) rx=1 ry=1 includes (0,1),(1,0),(1,1),(1,2),(2,1)
    // only: corners have (dr^2+dc^2)=2 > 1. Included values 2,4,5,6,8:
    // mean 5, median 5, min 2, max 8, sq diffs 9+1+0+1+9=20, var 20/5=4.
    const stats = computeRoiStats([1, 2, 3, 4, 5, 6, 7, 8, 9], 3, 3, {
      kind: 'ellipse',
      center: { row: 1, col: 1 },
      rx: 1,
      ry: 1,
    });
    expect(stats).toEqual({
      count: 5,
      min: 2,
      max: 8,
      mean: 5,
      stddev: 2,
      median: 5,
    });
  });

  it('ellipse pixel count vs analytic area pi*rx*ry within 5%', () => {
    // Analytic area pi*20*10 = 628.319 px. Pixel-centre counting differs
    // from the continuous area only by boundary pixels (~perimeter scale),
    // so a 5% tolerance is generous for rx=20, ry=10 and stated here.
    const values = new Array(101 * 101).fill(1);
    const stats = computeRoiStats(values, 101, 101, {
      kind: 'ellipse',
      center: { row: 50, col: 50 },
      rx: 20,
      ry: 10,
    });
    const analytic = Math.PI * 20 * 10;
    expect(stats.count).toBeGreaterThan(0);
    expect(Math.abs(stats.count - analytic) / analytic).toBeLessThan(0.05);
    expect(stats.mean).toBe(1);
    expect(stats.stddev).toBe(0);
  });

  it('rect ROI exact count on a uniform block', () => {
    // 8x8, all 0 except rows 2..5, cols 3..6 set to 5 (a 4x4 = 16 px block).
    // Rect centre (3.5, 4.5), rx=1.5, ry=1.5 covers exactly rows 2..5 and
    // cols 3..6 (|r-3.5|<=1.5 -> r in {2,3,4,5}; |c-4.5|<=1.5 -> c in {3,4,5,6}).
    const values = new Array(64).fill(0);
    for (let r = 2; r <= 5; r++) {
      for (let c = 3; c <= 6; c++) {
        values[r * 8 + c] = 5;
      }
    }
    const stats = computeRoiStats(values, 8, 8, {
      kind: 'rect',
      center: { row: 3.5, col: 4.5 },
      rx: 1.5,
      ry: 1.5,
    });
    expect(stats).toEqual({
      count: 16,
      min: 5,
      max: 5,
      mean: 5,
      stddev: 0,
      median: 5,
    });
  });

  it('empty region: count 0 and every stat null (no fake zeros, no throw)', () => {
    // Region entirely outside the image.
    const outside = computeRoiStats([1, 2, 3, 4], 2, 2, {
      kind: 'ellipse',
      center: { row: 1000, col: 1000 },
      rx: 5,
      ry: 5,
    });
    expect(outside).toEqual({
      count: 0,
      min: null,
      max: null,
      mean: null,
      stddev: null,
      median: null,
    });
    // Degenerate radii (rx = 0) also contain no pixel centres.
    const degenerate = computeRoiStats([1, 2, 3, 4], 2, 2, {
      kind: 'rect',
      center: { row: 0, col: 0 },
      rx: 0,
      ry: 1,
    });
    expect(degenerate.count).toBe(0);
    expect(degenerate.mean).toBeNull();
  });

  it('throws RangeError when values.length !== rows * cols', () => {
    expect(() =>
      computeRoiStats([1, 2, 3], 2, 2, {
        kind: 'rect',
        center: { row: 0, col: 0 },
        rx: 1,
        ry: 1,
      }),
    ).toThrow(RangeError);
  });
});

describe('roiAreaMm2 and uncalibrated ROI', () => {
  it('areaMm2 = areaPx * rowSpacing * colSpacing', () => {
    // Phantom spacing 0.5 x 0.5 mm: 100 px -> 25 mm^2.
    expect(roiAreaMm2(phantom, 100)).toBeCloseTo(25, 12);
    // Anisotropic 0.5 x 2.0 mm: 100 px -> 100 mm^2.
    expect(roiAreaMm2(anisotropic, 100)).toBeCloseTo(100, 12);
    expect(roiAreaMm2(phantom, 0)).toBe(0);
  });

  it('uncalibrated ROI carries areaMm2 null while areaPx is present', () => {
    // Interface contract: when calibrated is false the calibrated value
    // is null rather than a fabricated number; the pixel area survives.
    const roi: RoiMeasurement = {
      id: 'roi-1',
      kind: 'ellipse-roi',
      studyInstanceUID: 'study',
      seriesInstanceUID: 'series',
      sopInstanceUID: 'sop',
      frameNumber: 1,
      calibrated: false,
      center: { row: 10, col: 10 },
      rx: 5,
      ry: 5,
      count: 81,
      min: -1024,
      max: -1024,
      mean: -1024,
      stddev: 0,
      median: -1024,
      areaMm2: null,
      areaPx: 81,
    };
    expect(roi.calibrated).toBe(false);
    expect(roi.areaMm2).toBeNull();
    expect(roi.areaPx).toBe(81);
  });

  it('roiAreaMm2 throws for invalid spacing or negative area', () => {
    const bad: ImageGeometry = { ...phantom, pixelSpacing: [0, 0.5] };
    expect(() => roiAreaMm2(bad, 10)).toThrow(RangeError);
    expect(() => roiAreaMm2(phantom, -1)).toThrow(RangeError);
  });
});

describe('applyRescale', () => {
  it('identity transform returns the same values unchanged', () => {
    const values = new Uint16Array([0, 1100, 2048]);
    expect(applyRescale(values, 1, 0)).toBe(values);
    expect(applyRescale(values, undefined, undefined)).toBe(values);
  });

  it('phantom CT rescale: stored 1100 -> HU 76, stored 0 -> HU -1024', () => {
    // Slope 1, intercept -1024 (datasets/synthetic-ct-phantom).
    const out = applyRescale(new Uint16Array([0, 1100]), 1, -1024);
    expect(out[0]).toBe(-1024);
    expect(out[1]).toBe(76);
  });

  it('applies slope and intercept', () => {
    const out = applyRescale(new Uint16Array([10, 20]), 2, 5);
    expect(out[0]).toBe(25);
    expect(out[1]).toBe(45);
  });

  it('throws on non-finite slope/intercept', () => {
    const values = new Uint16Array([1, 2]);
    expect(() => applyRescale(values, Number.NaN, 0)).toThrow(RangeError);
    expect(() => applyRescale(values, 1, Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });
});

describe('cobbAngleDegrees / cobbAnglePixels', () => {
  it('computes 0 deg for parallel lines and 90 deg for orthogonal lines', () => {
    expect(
      cobbAngleDegrees(
        phantom,
        { row: 10, col: 10 },
        { row: 10, col: 40 },
        { row: 30, col: 10 },
        { row: 30, col: 40 },
      ),
    ).toBeCloseTo(0, 8);
    expect(
      cobbAngleDegrees(
        phantom,
        { row: 10, col: 10 },
        { row: 10, col: 40 },
        { row: 20, col: 25 },
        { row: 50, col: 25 },
      ),
    ).toBeCloseTo(90, 8);
  });

  it('always returns acute angle in [0, 90] and accounts for anisotropic spacing', () => {
    const degPx = cobbAnglePixels(
      { row: 0, col: 0 },
      { row: 0, col: 10 },
      { row: 10, col: 10 },
      { row: 0, col: 0 },
    );
    expect(degPx).toBeCloseTo(45, 8);
    // Anisotropic: rowSpacing=0.5, colSpacing=2.0 -> dr=10 is 5mm, dc=10 is 20mm -> atan(5/20) ≈ 14.036°
    const degAniso = cobbAngleDegrees(
      anisotropic,
      { row: 0, col: 0 },
      { row: 0, col: 10 },
      { row: 0, col: 0 },
      { row: 10, col: 10 },
    );
    expect(degAniso).toBeCloseTo((Math.atan(5 / 20) * 180) / Math.PI, 6);
  });
});

describe('bidirectionalDimensions & polygon ROI', () => {
  it('measures long and short axes in mm when calibrated and null when uncalibrated', () => {
    const res = bidirectionalDimensions(
      phantom,
      true,
      { row: 10, col: 10 },
      { row: 10, col: 30 }, // 20 px * 0.5 = 10 mm
      { row: 5, col: 20 },
      { row: 15, col: 20 }, // 10 px * 0.5 = 5 mm
    );
    expect(res.longPx).toBeCloseTo(20, 8);
    expect(res.shortPx).toBeCloseTo(10, 8);
    expect(res.longMm).toBeCloseTo(10, 8);
    expect(res.shortMm).toBeCloseTo(5, 8);

    const uncal = bidirectionalDimensions(
      phantom,
      false,
      { row: 10, col: 10 },
      { row: 10, col: 30 },
      { row: 5, col: 20 },
      { row: 15, col: 20 },
    );
    expect(uncal.longMm).toBeNull();
    expect(uncal.shortMm).toBeNull();
  });

  it('computes polygon area, perimeter, and exact pixel stats matching shoelace & inclusion', () => {
    // 5x5 grid: rectangle corners forming a 2x2 unit square around (1.5..3.5, 1.5..3.5) -> includes (2,2),(2,3),(3,2),(3,3)
    const vals = new Float32Array(25).fill(0);
    vals[2 * 5 + 2] = 10;
    vals[2 * 5 + 3] = 20;
    vals[3 * 5 + 2] = 30;
    vals[3 * 5 + 3] = 40;
    const poly = [
      { row: 1.5, col: 1.5 },
      { row: 1.5, col: 3.5 },
      { row: 3.5, col: 3.5 },
      { row: 3.5, col: 1.5 },
    ];
    expect(polygonAreaPx(poly)).toBeCloseTo(4, 8);
    expect(polygonPerimeterPx(poly)).toBeCloseTo(8, 8);
    expect(polygonAreaMm2(phantom, poly)).toBeCloseTo(1, 8); // 4 * 0.5 * 0.5
    expect(polygonPerimeterMm(phantom, poly)).toBeCloseTo(4, 8);
    expect(computePolygonRoiStats(vals, 5, 5, poly)).toEqual({
      count: 4,
      min: 10,
      max: 40,
      mean: 25,
      stddev: Math.sqrt(125),
      median: 25,
    });
  });
});
