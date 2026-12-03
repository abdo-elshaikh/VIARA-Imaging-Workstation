import { describe, expect, it } from 'vitest';
import {
  computePolygonRoiStats,
  computeRoiStats,
  RoiSemanticsError,
  type RoiValueSemantics,
} from './measurements';
import { transformMeasuredValue } from './lut';

const fullTwoPixelRect = {
  kind: 'rect' as const,
  center: { row: 0, col: 0.5 },
  rx: 0.5,
  ry: 0.5,
};
const fullTwoPixelEllipse = {
  kind: 'ellipse' as const,
  center: { row: 0, col: 0.5 },
  rx: 1,
  ry: 1,
};
const fullTwoPixelPolygon = [
  { row: -1, col: -1 },
  { row: -1, col: 2 },
  { row: 1, col: 2 },
  { row: 1, col: -1 },
];

function fixtureTransform(
  storedValue: number,
  rwvmInfo: {
    present: boolean;
    valid: boolean;
    items: {
      firstMapped: number;
      lastMapped: number;
      slope: number;
      intercept: number;
      unitsCode: string;
      unitsCodingScheme?: string;
      unitCodeIdentity?: string;
      unitCodeIdentityValid?: boolean;
    }[];
  },
  voiLut?: {
    valid: boolean;
    identity: boolean;
    entries: number;
    firstMapped: number;
    bitsPerEntry: number;
    data: Int32Array;
  },
) {
  return transformMeasuredValue(storedValue, {
    storedValue,
    alreadyRescaled: false,
    modality: 'CT',
    rwvmInfo,
    voiLut,
    voiRange: { lower: 0, upper: 255 },
  });
}

function semanticsOf(values: ReturnType<typeof fixtureTransform>[]): RoiValueSemantics[] {
  return values.map((value) => ({
    unit: value.unit,
    source: value.transform,
    ...(value.unitCodeIdentity !== undefined
      ? { unitIdentity: value.unitCodeIdentity }
      : {}),
    ...(value.unitCodeIdentityValid !== undefined
      ? { unitIdentityValid: value.unitCodeIdentityValid }
      : {}),
    ...(value.rwvmMappingIndex !== undefined
      ? { mappingIndex: value.rwvmMappingIndex }
      : {}),
  }));
}

describe('ROI unit consistency', () => {
  const codedUnit = (unitsCode: string) => ({
    unitsCode,
    unitsCodingScheme: 'UCUM',
    unitCodeIdentity: JSON.stringify({
      codeType: 'code',
      code: unitsCode,
      codingSchemeDesignator: 'UCUM',
      codingSchemeVersion: null,
    }),
    unitCodeIdentityValid: true,
  });
  const disjointSameUnit = {
    present: true,
    valid: true,
    items: [
      { firstMapped: 0, lastMapped: 0, slope: 1, intercept: 10, ...codedUnit('HU') },
      { firstMapped: 1, lastMapped: 1, slope: 1, intercept: 20, ...codedUnit('HU') },
    ],
  };
  const disjointDifferentUnits = {
    ...disjointSameUnit,
    items: [
      { firstMapped: 0, lastMapped: 0, slope: 1, intercept: 10, ...codedUnit('U1') },
      { firstMapped: 1, lastMapped: 1, slope: 1, intercept: 20, ...codedUnit('U2') },
    ],
  };

  it('reproduces the old mixed-unit aggregate, then rejects it across all ROI shapes', () => {
    const transformed = [0, 1].map((stored) => fixtureTransform(stored, disjointDifferentUnits));
    expect(transformed.map(({ value, unit }) => ({ value, unit }))).toEqual([
      { value: 10, unit: 'U1' },
      { value: 21, unit: 'U2' },
    ]);

    const values = transformed.map(({ value }) => value);
    const semantics = semanticsOf(transformed);
    expect(() =>
      computeRoiStats(values, 1, 2, fullTwoPixelRect, undefined, (index) => semantics[index]!),
    ).toThrow(RoiSemanticsError);
    expect(() =>
      computeRoiStats(
        values,
        1,
        2,
        fullTwoPixelEllipse,
        undefined,
        (index) => semantics[index]!,
      ),
    ).toThrow(RoiSemanticsError);
    expect(() =>
      computePolygonRoiStats(
        values,
        1,
        2,
        fullTwoPixelPolygon,
        undefined,
        (index) => semantics[index]!,
      ),
    ).toThrow(RoiSemanticsError);
  });

  it('rejects disjoint mappings with the same unit code rather than assuming equal quantities', () => {
    const transformed = [0, 1].map((stored) => fixtureTransform(stored, disjointSameUnit));
    const semantics = semanticsOf(transformed);
    expect(() =>
      computeRoiStats(
        transformed.map(({ value }) => value),
        1,
        2,
        fullTwoPixelRect,
        undefined,
        (index) => semantics[index]!,
      ),
    ).toThrow(/one RWVM mapping item/);

    const oneMapping = {
      ...disjointSameUnit,
      items: [{
        firstMapped: 0,
        lastMapped: 1,
        slope: 2,
        intercept: 10,
        ...codedUnit('HU'),
      }],
    };
    const homogeneous = [0, 1].map((stored) => fixtureTransform(stored, oneMapping));
    const homogeneousSemantics = semanticsOf(homogeneous);
    expect(
      computeRoiStats(
        homogeneous.map(({ value }) => value),
        1,
        2,
        fullTwoPixelRect,
        undefined,
        (index) => homogeneousSemantics[index]!,
      ),
    ).toMatchObject({ count: 2, min: 10, max: 12, mean: 11, unit: 'HU' });
  });

  it('uses modality units for pixels outside every RWVM range', () => {
    const rwvm = {
      present: true,
      valid: true,
      items: [{
        firstMapped: 0,
        lastMapped: 0,
        slope: 1,
        intercept: 10,
        ...codedUnit('U1'),
      }],
    };
    const outside = [1, 2].map((stored) => fixtureTransform(stored, rwvm));
    expect(outside.map(({ transform, unit }) => ({ transform, unit }))).toEqual([
      { transform: 'modality', unit: 'HU' },
      { transform: 'modality', unit: 'HU' },
    ]);
    const semantics = semanticsOf(outside);
    expect(
      computeRoiStats(
        outside.map(({ value }) => value),
        1,
        2,
        fullTwoPixelRect,
        undefined,
        (index) => semantics[index]!,
      ),
    ).toMatchObject({ count: 2, mean: 1.5, unit: 'HU' });
  });

  it('rejects RWVM and modality values even when their unit codes agree', () => {
    const rwvm = {
      present: true,
      valid: true,
      items: [{
        firstMapped: 0,
        lastMapped: 0,
        slope: 1,
        intercept: 10,
        ...codedUnit('HU'),
      }],
    };
    const matching = [0, 1].map((stored) => fixtureTransform(stored, rwvm));
    const matchingSemantics = semanticsOf(matching);
    expect(() =>
      computeRoiStats(
        matching.map(({ value }) => value),
        1,
        2,
        fullTwoPixelRect,
        undefined,
        (index) => matchingSemantics[index]!,
      ),
    ).toThrow(RoiSemanticsError);
  });

  it('rejects mixed RWVM and VOI display values even when labels match', () => {
    const voiLut = {
      valid: true,
      identity: true,
      entries: 256,
      firstMapped: 0,
      bitsPerEntry: 8,
      data: Int32Array.from({ length: 256 }, (_, index) => index),
    };
    const rwvm = {
      present: true,
      valid: true,
      items: [{
        firstMapped: 0,
        lastMapped: 0,
        slope: 1,
        intercept: 10,
        ...codedUnit('gray'),
      }],
    };
    const transformed = [0, 1].map((stored) => fixtureTransform(stored, rwvm, voiLut));
    const semantics = semanticsOf(transformed);

    expect(transformed.map(({ unit, transform }) => ({ unit, transform }))).toEqual([
      { unit: 'gray', transform: 'rwvm' },
      { unit: 'gray', transform: 'voi-display' },
    ]);
    expect(() =>
      computeRoiStats(
        transformed.map(({ value }) => value),
        1,
        2,
        fullTwoPixelRect,
        undefined,
        (index) => semantics[index]!,
      ),
    ).toThrow(RoiSemanticsError);
  });

  it('ignores excluded padding before checking a second mapping unit', () => {
    const transformed = [0, 1].map((stored) => fixtureTransform(stored, disjointDifferentUnits));
    const semantics = semanticsOf(transformed);
    const stats = computeRoiStats(
      transformed.map(({ value }) => value),
      1,
      2,
      fullTwoPixelRect,
      (_row, col) => col === 1,
      (index) => semantics[index]!,
    );

    expect(stats).toMatchObject({ count: 1, mean: 10, unit: 'U1' });
  });

  it('refuses RWVM statistics without a unit code', () => {
    const semantics: RoiValueSemantics[] = [
      {
        unit: 'RWV',
        source: 'rwvm',
        unitIdentityValid: false,
        mappingIndex: 0,
      },
      {
        unit: 'RWV',
        source: 'rwvm',
        unitIdentityValid: false,
        mappingIndex: 0,
      },
    ];
    expect(() =>
      computeRoiStats([10, 20], 1, 2, fullTwoPixelRect, undefined, (index) => semantics[index]!),
    ).toThrow(/coded measurement unit/);
  });
});
