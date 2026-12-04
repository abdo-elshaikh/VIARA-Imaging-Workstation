import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as volumeMod from './volume';
import type { Volume } from './volume';
import { obliqueDistanceMm, resliceObliquePlane, doubleObliqueBasis } from './mpr';
import { computeStraightenedCpr, computeStretchedCpr, extractVesselCenterlineDetailed } from './cpr';

function makeOrientedVolume(opts: {
  origin: [number, number, number];
  rowDirection: [number, number, number];
  colDirection: [number, number, number];
  sliceNormal: [number, number, number];
  spacing: [number, number, number];
  dims: [number, number, number]; // [rows, columns, slices]
}): Volume {
  const [rows, columns, slices] = opts.dims;
  return {
    rows,
    columns,
    slices,
    rowSpacing: opts.spacing[0],
    colSpacing: opts.spacing[1],
    sliceSpacing: opts.spacing[2],
    sliceThickness: opts.spacing[2],
    origin: [...opts.origin],
    rowDirection: [...opts.rowDirection],
    colDirection: [...opts.colDirection],
    sliceNormal: [...opts.sliceNormal],
    slicePositions: Array.from({ length: slices }, (_, s) => s * opts.spacing[2]),
    sliceData: Array.from({ length: slices }, (_, s) => {
      const px = new Float32Array(rows * columns);
      // Put high-HU lumen along exact volume centerline col=mid, row=mid
      const mr = Math.floor(rows / 2);
      const mc = Math.floor(columns / 2);
      px[mr * columns + mc] = 400;
      return { positionMm: s * opts.spacing[2], pixelData: px };
    }),
    rescaleSlope: 1,
    rescaleIntercept: 0,
  };
}

describe('F-011 — Oblique & CPR patient-space geometry validated against NumPy analytical oracle', () => {
  const oraclePath = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../../../VIARA_INDEPENDENT_AUDIT/15-remediation/wave2/oracles/validate_oblique_cpr_geometry.py',
  );
  const oracle = JSON.parse(execFileSync('python', [oraclePath], { encoding: 'utf8' })) as Record<
    string,
    {
      center: [number, number, number];
      defaultWaypoints: [[number, number, number], [number, number, number], [number, number, number]];
      centerlineLengthMm: number;
      sampleVoxel_1_2_3: [number, number, number];
      roundtrip_1_2_3: { slice: number; row: number; col: number };
    }
  >;

  it('matches independent NumPy LPS transforms across axial, coronal, sagittal, and 3D oblique anisotropic volumes', () => {
    const v2p = (volumeMod as Record<string, unknown>).volumeVoxelToPatient as
      | ((v: Volume, s: number, r: number, c: number) => [number, number, number] | null)
      | undefined;
    const p2v = (volumeMod as Record<string, unknown>).volumePatientToVoxel as
      | ((v: Volume, pt: [number, number, number]) => { slice: number; row: number; col: number } | null)
      | undefined;
    const ctr = (volumeMod as Record<string, unknown>).volumeCenterPatient as
      | ((v: Volume) => [number, number, number] | null)
      | undefined;
    const wps = (volumeMod as Record<string, unknown>).defaultCenterlineWaypoints as
      | ((v: Volume) => [[number, number, number], [number, number, number], [number, number, number]] | null)
      | undefined;

    expect(typeof v2p).toBe('function');
    expect(typeof p2v).toBe('function');
    expect(typeof ctr).toBe('function');
    expect(typeof wps).toBe('function');

    const configs: Array<[string, Parameters<typeof makeOrientedVolume>[0]]> = [
      ['axial_identity', { origin: [10, 20, 30], rowDirection: [1, 0, 0], colDirection: [0, 1, 0], sliceNormal: [0, 0, 1], spacing: [1, 1, 2], dims: [8, 10, 5] }],
      ['coronal_oriented', { origin: [-50, 100, 20], rowDirection: [1, 0, 0], colDirection: [0, 0, -1], sliceNormal: [0, 1, 0], spacing: [0.5, 0.8, 3], dims: [8, 10, 5] }],
      ['sagittal_oriented', { origin: [40, -30, 80], rowDirection: [0, 1, 0], colDirection: [0, 0, -1], sliceNormal: [-1, 0, 0], spacing: [0.6, 0.9, 2.5], dims: [8, 10, 5] }],
      ['oblique_rotated', { origin: [12, -7, 5], rowDirection: [Math.sqrt(3) / 2, 0.5, 0], colDirection: [-0.5, Math.sqrt(3) / 2, 0], sliceNormal: [0, 0, 1], spacing: [0.75, 1.25, 2.2], dims: [8, 10, 5] }],
    ];

    for (const [key, cfg] of configs) {
      const vol = makeOrientedVolume(cfg);
      const exp = oracle[key]!;

      const pt = v2p!(vol, 1, 2, 3)!;
      expect(pt[0]).toBeCloseTo(exp.sampleVoxel_1_2_3[0], 6);
      expect(pt[1]).toBeCloseTo(exp.sampleVoxel_1_2_3[1], 6);
      expect(pt[2]).toBeCloseTo(exp.sampleVoxel_1_2_3[2], 6);

      const rt = p2v!(vol, pt)!;
      expect(rt.slice).toBeCloseTo(exp.roundtrip_1_2_3.slice, 6);
      expect(rt.row).toBeCloseTo(exp.roundtrip_1_2_3.row, 6);
      expect(rt.col).toBeCloseTo(exp.roundtrip_1_2_3.col, 6);

      const cPt = ctr!(vol)!;
      expect(cPt[0]).toBeCloseTo(exp.center[0], 6);
      expect(cPt[1]).toBeCloseTo(exp.center[1], 6);
      expect(cPt[2]).toBeCloseTo(exp.center[2], 6);

      const waypoints = wps!(vol)!;
      for (let k = 0; k < 3; k++) {
        expect(waypoints[k]![0]).toBeCloseTo(exp.defaultWaypoints[k]![0], 6);
        expect(waypoints[k]![1]).toBeCloseTo(exp.defaultWaypoints[k]![1], 6);
        expect(waypoints[k]![2]).toBeCloseTo(exp.defaultWaypoints[k]![2], 6);
      }

      // Verify straightened + stretched CPR on the true patient-space waypoints
      const straightened = computeStraightenedCpr(vol, waypoints, { halfWidthMm: 4, angleDeg: 0 });
      expect(straightened.totalLengthMm).toBeCloseTo(exp.centerlineLengthMm, 4);
      const stretched = computeStretchedCpr(vol, waypoints, vol.colDirection, { halfWidthMm: 4 });
      expect(stretched.totalLengthMm).toBeCloseTo(exp.centerlineLengthMm, 4);

      // Oblique calibrated plane distance at oriented center
      const basis = doubleObliqueBasis('axial', 15, -10, 0);
      const slice = resliceObliquePlane(vol, cPt, basis, 1, 32, 32, 'slice', 1);
      expect(obliqueDistanceMm(slice.geometry, { row: 0, col: 0 }, { row: 0, col: 10 })).toBeCloseTo(10, 5);

      // Auto vessel extraction seeded from waypoints[0] -> waypoints[2] via volumePatientToVoxel
      const sVox = p2v!(vol, waypoints[0]!)!;
      const eVox = p2v!(vol, waypoints[2]!)!;
      const vessel = extractVesselCenterlineDetailed(
        vol,
        { slice: Math.round(sVox.slice), row: Math.round(sVox.row), col: Math.round(sVox.col) },
        { slice: Math.round(eVox.slice), row: Math.round(eVox.row), col: Math.round(eVox.col) },
      );
      expect(vessel.points.length).toBeGreaterThanOrEqual(2);
    }

    // Degenerate/collinear direction basis must fail closed (return null, never silently assume identity)
    const badVol = makeOrientedVolume({
      origin: [0, 0, 0],
      rowDirection: [1, 0, 0],
      colDirection: [1, 0, 0], // collinear -> singular matrix
      sliceNormal: [0, 0, 1],
      spacing: [1, 1, 1],
      dims: [4, 4, 3],
    });
    expect(p2v!(badVol, [1, 2, 3])).toBeNull();
    expect(v2p!(badVol, 0, 0, 0)).toBeNull();
  });
});
