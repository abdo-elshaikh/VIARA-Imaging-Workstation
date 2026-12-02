/**
 * segExportSelection.test.ts — Phase 2 step 5 characterization tests.
 *
 * Pins the SEG-export selection BEFORE it was moved out of App.tsx
 * into lib/segExportSelection.ts: dimension matching, 1-based
 * numbering in order, and the filename shape. Written against the
 * App.tsx originals; a failure after the move means the move is
 * wrong, not the test.
 */

import { describe, expect, it } from 'vitest';
import type { SegmentRecord } from './persistence';
import type { Volume } from './volume';
import {
  matchingSegmentsForVolume,
  segExportDescriptors,
  segExportFileName,
} from './segExportSelection';

function segment(
  name: string,
  rows: number,
  columns: number,
  slices: number,
): SegmentRecord {
  return {
    id: `seg-${name}`,
    studyInstanceUID: 'S1',
    seriesInstanceUID: 'SE1',
    name,
    color: '#ff0000',
    visible: true,
    opacity: 0.5,
    method: 'threshold',
    lower: 0,
    upper: 200,
    mask: new Uint8Array(rows * columns * slices),
    rows,
    columns,
    slices,
  } as SegmentRecord;
}

function volume(rows: number, columns: number, slices: number): Volume {
  return { rows, columns, slices } as Volume;
}

describe('segExportSelection — matchingSegmentsForVolume', () => {
  it('keeps only segments whose rows/columns/slices match the volume', () => {
    const segs = [
      segment('match-64', 64, 64, 21),
      segment('wrong-rows', 32, 64, 21),
      segment('wrong-cols', 64, 32, 21),
      segment('wrong-slices', 64, 64, 20),
      segment('match-again', 64, 64, 21),
    ];
    const kept = matchingSegmentsForVolume(segs, volume(64, 64, 21));
    expect(kept.map((s) => s.name)).toEqual(['match-64', 'match-again']);
  });

  it('keeps every dimension of the comparison exact (no partial match)', () => {
    const kept = matchingSegmentsForVolume(
      [segment('a', 64, 64, 21)],
      volume(64, 64, 22),
    );
    expect(kept).toEqual([]);
  });

  it('returns [] when nothing matches', () => {
    expect(matchingSegmentsForVolume([], volume(64, 64, 21))).toEqual([]);
  });
});

describe('segExportSelection — segExportDescriptors', () => {
  it('numbers segments 1-based, in order, carrying label + mask', () => {
    const segs = [segment('first', 2, 2, 1), segment('second', 2, 2, 1)];
    const descriptors = segExportDescriptors(segs);
    expect(descriptors).toHaveLength(2);
    expect(descriptors[0]?.segmentNumber).toBe(1);
    expect(descriptors[0]?.label).toBe('first');
    expect(descriptors[0]?.mask).toBe(segs[0]?.mask);
    expect(descriptors[1]?.segmentNumber).toBe(2);
    expect(descriptors[1]?.label).toBe('second');
  });

  it('is empty for no segments', () => {
    expect(segExportDescriptors([])).toEqual([]);
  });
});

describe('segExportSelection — segExportFileName', () => {
  it('uses the last 8 characters of the study UID', () => {
    expect(segExportFileName('1.2.3.45678901')).toBe('viara-seg-45678901.dcm');
  });

  it('uses the whole UID when it is shorter than 8 characters', () => {
    expect(segExportFileName('S1')).toBe('viara-seg-S1.dcm');
  });
});
