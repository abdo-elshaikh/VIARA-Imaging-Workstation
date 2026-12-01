// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as dicomParser from 'dicom-parser';
import { describe, expect, it } from 'vitest';
import { parseDicomFile, type ParsedDicom } from './dicom';
import {
  buildCenterlineSamples,
  computeStraightenedCpr,
  computeStretchedCpr,
  extractVesselCenterline,
} from './cpr';
import { checkCapabilityGate } from './clinicalGates';
import { DICOM_SEG_SOP_CLASS_UID, buildDicomSegBytes } from './dicomSeg';
import { computeFusionPixelsWithMode } from './fusion';
import {
  doubleObliqueBasis,
  mprReferenceLineOnPlane,
  obliqueAngleDegrees,
  obliqueDistanceMm,
  resampleIsotropicVolume,
  resliceObliquePlane,
  sampleTrilinearVolume,
} from './mpr';
import {
  computeAffineTransform,
  computeRigidTransform,
  computeRigidTransformKabsch,
  normalizedCrossCorrelation,
} from './registration';
import {
  assignLabelFromMask,
  connectedComponents3D,
  createLabelMap,
  extractSurfaceMesh,
  keepLargestComponent,
  multilabelStats,
  surfaceMeshToStl,
  thresholdSegment,
} from './segmentation';
import { buildVolume, validateSeriesGeometry, type Volume } from './volume';

const HERE = path.dirname(fileURLToPath(import.meta.url));

function makeSphereVolume(
  slices = 20,
  rows = 24,
  columns = 24,
  spacing: [number, number, number] = [1, 1, 2],
): Volume & { sliceArrays: Float32Array[] } {
  const [rs, cs, ss] = spacing;
  const origin: [number, number, number] = [
    -((columns - 1) * cs) / 2,
    -((rows - 1) * rs) / 2,
    -((slices - 1) * ss) / 2,
  ];
  const sliceData: Volume['sliceData'] = [];
  const sliceArrays: Float32Array[] = [];
  const slicePositions: number[] = [];
  for (let s = 0; s < slices; s++) {
    const z = origin[2] + s * ss;
    slicePositions.push(s * ss);
    const arr = new Float32Array(rows * columns);
    for (let r = 0; r < rows; r++) {
      const y = origin[1] + r * rs;
      for (let c = 0; c < columns; c++) {
        const x = origin[0] + c * cs;
        const dist = Math.hypot(x, y, z);
        arr[r * columns + c] = dist <= 7.0 ? 250 : -1000;
      }
    }
    sliceArrays.push(arr);
    sliceData.push({ positionMm: s * ss, pixelData: arr });
  }
  return {
    rows,
    columns,
    slices,
    rowSpacing: rs,
    colSpacing: cs,
    sliceSpacing: ss,
    sliceThickness: ss,
    origin,
    rowDirection: [1, 0, 0],
    colDirection: [0, 1, 0],
    sliceNormal: [0, 0, 1],
    slicePositions,
    sliceData,
    sliceArrays,
    rescaleSlope: 1,
    rescaleIntercept: 0,
  };
}

describe('Oblique & Double-Oblique MPR + Isotropic Resampling', () => {
  it('constructs orthonormal double-oblique bases and samples exact sphere cross-sections', () => {
    const vol = makeSphereVolume(20, 32, 32, [1, 1, 2]);
    const basis = doubleObliqueBasis('axial', 35, 25, 15);
    const dotRC =
      basis.rowDirection[0] * basis.colDirection[0] +
      basis.rowDirection[1] * basis.colDirection[1] +
      basis.rowDirection[2] * basis.colDirection[2];
    const dotRN =
      basis.rowDirection[0] * basis.normal[0] +
      basis.rowDirection[1] * basis.normal[1] +
      basis.rowDirection[2] * basis.normal[2];
    expect(Math.abs(dotRC)).toBeLessThan(1e-6);
    expect(Math.abs(dotRN)).toBeLessThan(1e-6);

    const slice = resliceObliquePlane(vol, [0, 0, 0], basis, 1.0, 21, 21, 'slice');
    // Center point (0,0,0) must sample deep inside sphere (+250 HU)
    expect(slice.values[10 * 21 + 10]).toBeCloseTo(250, 1);
    // Corner at ~14 mm from center must sample outside (-1000 HU)
    expect(slice.values[0]).toBeCloseTo(-1000, 1);

    // Calibrated measurements on the oblique geometry
    const dist = obliqueDistanceMm(slice.geometry, { row: 10, col: 5 }, { row: 10, col: 15 });
    expect(dist).toBeCloseTo(10, 4);
    const ang = obliqueAngleDegrees(
      slice.geometry,
      { row: 10, col: 10 },
      { row: 10, col: 15 },
      { row: 5, col: 10 },
    );
    expect(ang).toBeCloseTo(90, 4);

    // Reference line intersection with axial target geometry
    const axialSlice = resliceObliquePlane(
      vol,
      [0, 0, 0],
      doubleObliqueBasis('axial', 0, 0, 0),
      1.0,
      21,
      21,
    );
    const refLine = mprReferenceLineOnPlane([0, 0, 0], basis.normal, axialSlice.geometry);
    expect(refLine).not.toBeNull();
  });

  it('resamples anisotropic volume onto isotropic cubic grid preserving center HU', () => {
    const vol = makeSphereVolume(14, 24, 24, [1, 1, 2.5]);
    const iso = resampleIsotropicVolume(vol, 1.0);
    expect(iso.rowSpacing).toBeCloseTo(1.0, 6);
    expect(iso.colSpacing).toBeCloseTo(1.0, 6);
    expect(iso.sliceSpacing).toBeCloseTo(1.0, 6);
    expect(iso.slices).toBeGreaterThan(vol.slices);
    expect(sampleTrilinearVolume(iso, [0, 0, 0])).toBeCloseTo(250, 1);
  });
});

describe('Curved Planar Reconstruction (CPR) & Vessel Centerline', () => {
  it('builds torsion-free Bishop frames and straightened/stretched CPR on synthetic curved lumen', () => {
    const vol = makeSphereVolume(24, 32, 32, [1, 1, 1]);
    // Carve bright curved sinusoidal lumen (+500 HU) along Z in Y=0, X = 4*sin(z/4)
    for (let s = 0; s < vol.slices; s++) {
      const z = vol.origin[2] + s * vol.sliceSpacing;
      const cx = 4 * Math.sin(z / 4);
      for (let r = 0; r < vol.rows; r++) {
        const y = vol.origin[1] + r * vol.rowSpacing;
        for (let c = 0; c < vol.columns; c++) {
          const x = vol.origin[0] + c * vol.colSpacing;
          vol.sliceArrays[s]![r * vol.columns + c] =
            Math.hypot(x - cx, y) <= 2.2 ? 500 : -200;
        }
      }
    }

    const startCenterCol = Math.round((4 * Math.sin(vol.origin[2] / 4) - vol.origin[0]) / vol.colSpacing);
    const endZ = vol.origin[2] + (vol.slices - 1) * vol.sliceSpacing;
    const endCenterCol = Math.round((4 * Math.sin(endZ / 4) - vol.origin[0]) / vol.colSpacing);
    const midRow = Math.round(-vol.origin[1] / vol.rowSpacing);

    const path = extractVesselCenterline(
      vol,
      { slice: 0, row: midRow, col: startCenterCol },
      { slice: vol.slices - 1, row: midRow, col: endCenterCol },
      { targetHu: 500 },
    );
    expect(path.length).toBeGreaterThanOrEqual(vol.slices);

    const samples = buildCenterlineSamples(path, 1.0);
    expect(samples.length).toBeGreaterThan(15);

    const straight = computeStraightenedCpr(vol, path, { stepMm: 1.0, halfWidthMm: 8 });
    const midCol = Math.floor(straight.columns / 2);
    // Center column along entire straightened CPR must lie inside high-HU lumen
    let meanCenter = 0;
    for (let r = 0; r < straight.rows; r++) {
      meanCenter += straight.values[r * straight.columns + midCol]!;
    }
    meanCenter /= straight.rows;
    expect(meanCenter).toBeGreaterThan(400);

    const stretched = computeStretchedCpr(vol, path, [0, 1, 0], { stepMm: 1.0, halfWidthMm: 8 });
    expect(stretched.rows).toBe(straight.rows);
    expect(stretched.values[midCol]!).toBeGreaterThan(350);
  });

  it('validates vessel extraction & CPR against actual curved-vessel-phantom DICOM fixture', async () => {
    const dir = path.resolve(HERE, '../../../../datasets/synthetic-qualified-suite/curved-vessel-phantom');
    const files = fs
      .readdirSync(dir)
      .filter((f: string) => f.endsWith('.dcm'))
      .sort();
    expect(files.length).toBeGreaterThan(10);

    const parsed = await Promise.all(
      files.map((name: string) => {
        const bytes = fs.readFileSync(path.join(dir, name));
        const file = new File([bytes], name, { type: 'application/dicom' });
        return parseDicomFile(file);
      }),
    );

    // Attach decoded stored arrays manually using pixelDataElement from dicom-parser
    const volumeInputs = parsed.map((meta: ParsedDicom, idx: number) => {
      const ds = dicomParser.parseDicom(new Uint8Array(fs.readFileSync(path.join(dir, files[idx]!))));
      const px = ds.elements.x7fe00010!;
      const raw = new Int16Array(ds.byteArray.buffer, ds.byteArray.byteOffset + px.dataOffset, px.length / 2);
      const slope = meta.rescaleSlope ?? 1;
      const intercept = meta.rescaleIntercept ?? 0;
      const scaled = Float32Array.from(raw, (v) => v * slope + intercept);
      return {
        geometry: meta.geometry,
        rows: meta.rows!,
        columns: meta.columns!,
        pixelData: scaled,
        rescaleSlope: slope,
        rescaleIntercept: intercept,
      };
    });
    const volRes = validateSeriesGeometry(volumeInputs);
    expect(volRes.ok).toBe(true);
    if (!volRes.ok) return;
    const vol = volRes.volume;
    void buildVolume;

    // Locate lumen centroid on first and last slice (contrast vessel ends)
    const brightestOnSlice = (s: number) => {
      const data = vol.sliceData[s]!.pixelData;
      let maxVal = -Infinity;
      for (let i = 0; i < data.length; i++) {
        if (data[i]! > maxVal) maxVal = data[i]!;
      }
      let sumR = 0;
      let sumC = 0;
      let cnt = 0;
      for (let r = 0; r < vol.rows; r++) {
        for (let c = 0; c < vol.columns; c++) {
          if (data[r * vol.columns + c]! >= maxVal - 10) {
            sumR += r;
            sumC += c;
            cnt++;
          }
        }
      }
      return {
        slice: s,
        row: Math.round(sumR / Math.max(1, cnt)),
        col: Math.round(sumC / Math.max(1, cnt)),
        val: maxVal,
      };
    };
    const startSeed = brightestOnSlice(0);
    const endSeed = brightestOnSlice(vol.slices - 1);
    expect(startSeed.val).toBeGreaterThan(200);
    expect(endSeed.val).toBeGreaterThan(200);

    const centerline = extractVesselCenterline(vol, startSeed, endSeed, { targetHu: startSeed.val });
    const cpr = computeStraightenedCpr(vol, centerline, { stepMm: 1.0, halfWidthMm: 10 });
    const midCol = Math.floor(cpr.columns / 2);
    let minCenterHu = Infinity;
    for (let r = 0; r < cpr.rows; r++) {
      minCenterHu = Math.min(minCenterHu, cpr.values[r * cpr.columns + midCol]!);
    }
    expect(minCenterHu).toBeGreaterThan(150);
  });
});

describe('Multilabel Segmentation, 3D Connected Components, Surface Mesh & DICOM SEG', () => {
  it('separates disconnected components, extracts exact closed box STL & exports valid DICOM SEG', () => {
    const vol = makeSphereVolume(10, 12, 12, [1, 1, 1]);
    // Clear volume and place 2 separate 2x2x2 boxes (8 voxels each) and 1 1x1x1 island
    for (const sl of vol.sliceArrays) sl.fill(-1000);
    const setBox = (s0: number, r0: number, c0: number, size: number, hu: number) => {
      for (let s = s0; s < s0 + size; s++) {
        for (let r = r0; r < r0 + size; r++) {
          for (let c = c0; c < c0 + size; c++) {
            vol.sliceArrays[s]![r * vol.columns + c] = hu;
          }
        }
      }
    };
    setBox(1, 1, 1, 2, 300); // 8 voxels -> surface area 24 mm^2
    setBox(6, 7, 7, 3, 600); // 27 voxels -> largest component (surface area 54 mm^2)
    setBox(4, 5, 2, 1, 300); // 1 voxel island

    const maskAll = thresholdSegment(vol, 200, 800);
    const cc = connectedComponents3D(maskAll, vol, 6);
    expect(cc.componentCount).toBe(3);
    expect(cc.components[0]!.voxelCount).toBe(27);
    expect(cc.components[1]!.voxelCount).toBe(8);
    expect(cc.components[2]!.voxelCount).toBe(1);

    const largest = keepLargestComponent(maskAll, vol, 6);
    const mesh = extractSurfaceMesh(largest, vol);
    expect(mesh.surfaceAreaMm2).toBeCloseTo(54, 6);
    expect(mesh.triangleCount).toBe(54 * 2); // 54 exposed unit quad faces * 2 triangles
    const stl = surfaceMeshToStl(mesh, 'box_27');
    expect(stl).toContain('solid box_27');
    expect(stl).toContain('endsolid box_27');

    // Multilabel map
    const labelMap = createLabelMap(vol);
    assignLabelFromMask(labelMap, thresholdSegment(vol, 250, 400), 1, 'Vessel');
    assignLabelFromMask(labelMap, thresholdSegment(vol, 500, 700), 2, 'Stent');
    const allStats = multilabelStats(labelMap, vol);
    expect(allStats.get(1)?.voxelCount).toBe(9);
    expect(allStats.get(2)?.voxelCount).toBe(27);

    // DICOM SEG Part-10 binary round-trip via dicom-parser
    const dcmBytes = buildDicomSegBytes(
      vol,
      [
        { segmentNumber: 1, label: 'Largest Component', mask: largest },
      ],
      {
        patientName: 'PHANTOM^TEST',
        patientID: 'ID-001',
        studyInstanceUID: '1.2.3.4',
        seriesInstanceUID: '1.2.3.4.5',
      },
    );
    const parsed = dicomParser.parseDicom(dcmBytes);
    expect(parsed.string('x00080016')).toBe(DICOM_SEG_SOP_CLASS_UID);
    expect(parsed.string('x00080060')).toBe('SEG');
    expect(parsed.uint16('x00280100')).toBe(1); // BitsAllocated
    expect(parsed.string('x00620001')).toBe('BINARY');
    expect(parsed.elements.x00620002?.items?.length).toBe(1);
    expect(parsed.elements.x52009229?.items?.length).toBe(1);
    // Largest box spans slices 6,7,8 -> 3 non-empty frames
    expect(parsed.string('x00280008')).toBe('3');
    expect(parsed.elements.x52009230?.items?.length).toBe(3);

    // Verify unpacked PixelData bits equal exact 27 foreground voxels
    const pxElem = parsed.elements.x7fe00010!;
    let bitSum = 0;
    for (let i = 0; i < pxElem.length; i++) {
      let b = dcmBytes[pxElem.dataOffset + i]!;
      while (b) {
        bitSum += b & 1;
        b >>= 1;
      }
    }
    expect(bitSum).toBe(27);
  });
});

describe('Kabsch Registration, Affine Fit, NCC, Fusion Modes & Clinical Gates', () => {
  it('Kabsch SVD improves noisy multi-point fit over 3-point fit and Affine fits anisotropic scale', () => {
    const src: [number, number, number][] = [
      [0, 0, 0],
      [20, 0, 0],
      [0, 20, 0],
      [0, 0, 20],
      [20, 20, 20],
      [-10, 15, 5],
    ];
    // Add symmetric noise that cancels in least squares; 3-pt would bias by +0.8mm
    const tgt: [number, number, number][] = src.map((p, i) => [
      p[0] + 4 + (i === 0 ? 0.6 : -0.12),
      p[1] - 2 + (i === 1 ? -0.6 : 0.12),
      p[2] + 7,
    ]);
    const basis3 = computeRigidTransform(src, tgt);
    const kabsch = computeRigidTransformKabsch(src, tgt);
    expect(kabsch.rmsMm).toBeLessThanOrEqual(basis3.rmsMm);
    expect(kabsch.rmsMm).toBeLessThan(0.5);
    expect(kabsch.translation[0]).toBeCloseTo(4, 0);

    const scaledTgt: [number, number, number][] = src.map((p) => [
      p[0] * 1.15 + 3,
      p[1] * 0.9 - 2,
      p[2] * 1.05 + 1,
    ]);
    const affine = computeAffineTransform(src, scaledTgt);
    expect(affine.rmsMm).toBeLessThan(1e-6);
    expect(affine.matrix[0]![0]).toBeCloseTo(1.15, 4);
    expect(normalizedCrossCorrelation([1, 2, 3, 4], [2, 4, 6, 8])).toBeCloseTo(1, 8);
  });

  it('supports checkerboard, difference, and hot fusion modes cleanly', () => {
    const fixed = makeSphereVolume(4, 16, 16, [1, 1, 1]);
    const moving = makeSphereVolume(4, 16, 16, [1, 1, 1]);
    const idTransform = {
      rotation: [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ],
      translation: [0, 0, 0] as [number, number, number],
      rmsMm: 0,
      landmarkCount: 3,
    };
    const checker = computeFusionPixelsWithMode(fixed, moving, idTransform, 2, 0.5, 'checkerboard', 4);
    const diff = computeFusionPixelsWithMode(fixed, moving, idTransform, 2, 0.5, 'difference');
    const hot = computeFusionPixelsWithMode(fixed, moving, idTransform, 2, 0.7, 'hot');
    expect(checker.data.length).toBe(16 * 16 * 4);
    expect(diff.data[0]).toBe(0); // identical background -> 0 difference
    expect(hot.data.some((v, idx) => idx % 4 === 0 && v > 128)).toBe(true);
  });

  it('keeps high-risk unvalidated capabilities explicitly gated off', () => {
    expect(checkCapabilityGate('pet-suv').enabled).toBe(false);
    expect(checkCapabilityGate('deformable-registration').enabled).toBe(false);
    expect(checkCapabilityGate('mammography-diagnostic').enabled).toBe(false);
  });
});
