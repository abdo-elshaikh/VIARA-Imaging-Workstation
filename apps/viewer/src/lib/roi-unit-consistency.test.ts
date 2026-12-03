import { describe, expect, it } from 'vitest';
import {
  computePolygonRoiStats,
  computeRoiStats,
  RoiSemanticsError,
  type RoiValueSemantics,
} from './measurements';
import type { DataSet } from 'dicom-parser';
import { parseRwvmSequence, transformRoiMeasuredValue, type RwvmInfo } from './lut';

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
  rwvmInfo: RwvmInfo,
  voiLut?: {
    valid: boolean;
    identity: boolean;
    entries: number;
    firstMapped: number;
    bitsPerEntry: number;
    data: Int32Array;
  },
) {
  return transformRoiMeasuredValue(storedValue, {
    storedValue,
    alreadyRescaled: false,
    modality: 'CT',
    rwvmInfo,
    voiLut,
    voiRange: { lower: 0, upper: 255 },
  });
}

function semanticsOf(values: ReturnType<typeof fixtureTransform>[]): RoiValueSemantics[] {
  return values.map(({ unit, transform, rwvmMapping, invalidRwvm }) => ({
    unit, source: transform, rwvmMapping, invalidRwvm,
  }));
}

type UnitFields = { code?: string; scheme?: string; meaning?: string };
function fakeRwvmDataset(items: { first?: number; last?: number; units: UnitFields[]; quantity?: string }[]): DataSet {
  const dataSet = (elements: object, methods = {}) => ({ elements, ...methods }) as DataSet;
  const sq = (children: DataSet[]) => ({ items: children.map((dataSet) => ({ dataSet })) });
  return dataSet({
    x00409096: sq(items.map(({ first = 0, last = 1, units, quantity }) => dataSet({
      x00409225: { vr: 'FD' },
      x00409224: { vr: 'FD' },
      x00409216: { vr: 'US' },
      x00409211: { vr: 'US' },
      x004008ea: sq(units.map(({ code, scheme, meaning }) => dataSet({}, {
        string: (tag: string) => ({ x00080100: code, x00080102: scheme, x00080104: meaning } as Record<string, string | undefined>)[tag],
      }))),
      ...(quantity ? { x00409220: sq([dataSet({}, { string: () => quantity })]) } : {}),
    }, {
      string: () => undefined,
      double: (tag: string) => tag === 'x00409225' ? 1 : 10,
      uint16: (tag: string) => tag === 'x00409216' ? first : last,
    }))),
  });
}

function roiAcrossParsedMappings(items: Parameters<typeof fakeRwvmDataset>[0]) {
  const rwvm = parseRwvmSequence(fakeRwvmDataset(items));
  const values = [0, 1].map((stored) => fixtureTransform(stored, rwvm));
  const semantics = semanticsOf(values);
  return computeRoiStats(
    values.map(({ value }) => value),
    1, 2, fullTwoPixelRect, undefined, (index) => semantics[index]!,
  );
}

describe('parser to ROI quantitative safety', () => {
  const coded = { code: 'HU', scheme: 'UCUM', meaning: 'HU' };

  it('accepts one valid coded mapping without requiring optional Quantity Definition', () => {
    expect(roiAcrossParsedMappings([{ units: [coded] }])).toMatchObject({
      count: 2, mean: 10.5, unit: 'HU',
    });
  });

  it.each([
    ['display meaning only', [{ meaning: 'HU' }]],
    ['missing scheme', [{ code: 'HU', meaning: 'HU' }]],
    ['invalid short code', [{ ...coded, code: 'CodeValueTooLongForSH' }]],
    ['multiple unit items', [coded, coded]],
    ['missing unit item', []],
  ] as [string, UnitFields[]][])('refuses malformed coded units: %s', (_name, units) => {
    expect(() => roiAcrossParsedMappings([{ units }])).toThrow(RoiSemanticsError);
  });

  it('rejects identical unit text in different coding schemes', () => {
    expect(() => roiAcrossParsedMappings([
      { first: 0, last: 0, units: [coded] },
      { first: 1, last: 1, units: [{ ...coded, scheme: '99LOCAL' }] },
    ])).toThrow(RoiSemanticsError);
  });

  it('rejects the same coded unit across unrelated quantity definitions', () => {
    expect(() => roiAcrossParsedMappings([
      { first: 0, last: 0, units: [coded], quantity: 'A' },
      { first: 1, last: 1, units: [coded], quantity: 'B' },
    ])).toThrow(RoiSemanticsError);
  });

  it('does not replace overlapping mappings with a misleading modality aggregate', () => {
    expect(() => roiAcrossParsedMappings([
      { first: 0, last: 1, units: [coded] },
      { first: 0, last: 1, units: [coded] },
    ])).toThrow(RoiSemanticsError);
  });
});

describe('ROI unit consistency', () => {
  const disjointSameUnit = {
    present: true,
    valid: true,
    items: [
      { firstMapped: 0, lastMapped: 0, slope: 1, intercept: 10, unitsCode: 'HU', codedUnit: { codeValue: 'HU', codingScheme: 'UCUM' } },
      { firstMapped: 1, lastMapped: 1, slope: 1, intercept: 20, unitsCode: 'HU', codedUnit: { codeValue: 'HU', codingScheme: 'UCUM' } },
    ],
  };
  const disjointDifferentUnits = {
    ...disjointSameUnit,
    items: [
      { firstMapped: 0, lastMapped: 0, slope: 1, intercept: 10, unitsCode: 'U1', codedUnit: { codeValue: 'U1', codingScheme: 'UCUM' } },
      { firstMapped: 1, lastMapped: 1, slope: 1, intercept: 20, unitsCode: 'U2', codedUnit: { codeValue: 'U2', codingScheme: 'UCUM' } },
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

  it('rejects disjoint mappings even when the coded unit matches', () => {
    const transformed = [0, 1].map((stored) => fixtureTransform(stored, disjointSameUnit));
    const semantics = semanticsOf(transformed);
    expect(() => computeRoiStats(
      transformed.map(({ value }) => value),
      1, 2, fullTwoPixelRect, undefined, (index) => semantics[index]!,
    )).toThrow(/compatible value unit/);
  });

  it('preserves a single coded mapping and hand-checks the mean', () => {
    const rwvm = {
      ...disjointSameUnit,
      items: [{ ...disjointSameUnit.items[0]!, lastMapped: 1 }],
    };
    const values = [0, 1].map((stored) => fixtureTransform(stored, rwvm));
    const semantics = semanticsOf(values);
    expect(computeRoiStats(
      values.map(({ value }) => value),
      1, 2, fullTwoPixelRect, undefined, (index) => semantics[index]!,
    )).toMatchObject({ count: 2, min: 10, max: 11, mean: 10.5, unit: 'HU' });
  });

  it('uses modality units for pixels outside every RWVM range', () => {
    const rwvm = {
      present: true,
      valid: true,
      items: [{ firstMapped: 0, lastMapped: 0, slope: 1, intercept: 10, unitsCode: 'U1', codedUnit: { codeValue: 'U1', codingScheme: 'UCUM' } }],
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
      items: [{ firstMapped: 0, lastMapped: 0, slope: 1, intercept: 10, unitsCode: 'HU', codedUnit: { codeValue: 'HU', codingScheme: 'UCUM' } }],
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

    const different = [0, 1].map((stored) => fixtureTransform(stored, {
      ...rwvm,
      items: [{ ...rwvm.items[0]!, unitsCode: 'U1', codedUnit: { codeValue: 'U1', codingScheme: 'UCUM' } }],
    }));
    const differentSemantics = semanticsOf(different);
    expect(() =>
      computeRoiStats(
        different.map(({ value }) => value),
        1,
        2,
        fullTwoPixelRect,
        undefined,
        (index) => differentSemantics[index]!,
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
      items: [{ firstMapped: 0, lastMapped: 0, slope: 1, intercept: 10, unitsCode: 'gray', codedUnit: { codeValue: 'gray', codingScheme: 'UCUM' } }],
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
      { unit: 'RWV', source: 'rwvm' },
      { unit: 'RWV', source: 'rwvm' },
    ];
    expect(() =>
      computeRoiStats([10, 20], 1, 2, fullTwoPixelRect, undefined, (index) => semantics[index]!),
    ).toThrow(/valid mapping and coded unit/);
  });
});
