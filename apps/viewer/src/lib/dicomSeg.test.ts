import * as dicomParser from 'dicom-parser';
import { describe, expect, it } from 'vitest';
import {
  DICOM_SEG_SOP_CLASS_UID,
  buildDicomSegBytes,
  type DicomSegMetadata,
} from './dicomSeg';
import { segExportMetadata } from './segExportSelection';
import type { Study } from './dicom';
import type { Volume } from './volume';

function makeTinyVolume(): Volume {
  const rows = 4;
  const columns = 4;
  const slices = 3;
  const sliceData: Volume['sliceData'] = [];
  for (let s = 0; s < slices; s++) {
    sliceData.push({ positionMm: s, pixelData: new Float32Array(rows * columns) });
  }
  return {
    rows,
    columns,
    slices,
    rowSpacing: 1,
    colSpacing: 1,
    sliceSpacing: 1,
    sliceThickness: 1,
    origin: [0, 0, 0],
    rowDirection: [1, 0, 0],
    colDirection: [0, 1, 0],
    sliceNormal: [0, 0, 1],
    slicePositions: [0, 1, 2],
    sliceData,
    rescaleSlope: 1,
    rescaleIntercept: 0,
  };
}

/** 48 voxels; foreground on slice 1 (4 voxels) and slice 2 (2 voxels) -> 2 frames. */
function makeMask(): Uint8Array {
  const mask = new Uint8Array(4 * 4 * 3);
  mask[16] = 1;
  mask[17] = 1;
  mask[20] = 1;
  mask[21] = 1;
  mask[32] = 1;
  mask[33] = 1;
  return mask;
}

const FULL_META: DicomSegMetadata = {
  patientName: 'PHANTOM^TEST',
  patientID: 'ID-001',
  studyInstanceUID: '1.2.3',
  seriesInstanceUID: '1.2.3.4',
  referencedSeriesUID: '1.2.3.5',
  sourceSopInstanceUIDs: ['1.2.3.5.1', '1.2.3.5.2', '1.2.3.5.3'],
  sourceSopClassUID: '1.2.840.10008.5.1.4.1.1.2',
  frameOfReferenceUID: '1.2.3.6',
};

function parseSeg(bytes: Uint8Array) {
  return dicomParser.parseDicom(bytes);
}

/** ReferencedSeriesSequence (0008,1115) item datasets, in order. */
function referencedSeriesItems(parsed: dicomParser.DataSet) {
  const seq = parsed.elements.x00081115;
  return seq?.items?.map((item) => item.dataSet) ?? [];
}

describe('dicomSeg.ts — RB-B-04 ReferencedSeriesSequence', () => {
  it('writes ReferencedSeriesSequence with the exact source SOP set when the metadata carries it', () => {
    const bytes = buildDicomSegBytes(
      makeTinyVolume(),
      [{ segmentNumber: 1, label: 'Test', mask: makeMask() }],
      FULL_META,
    );
    const parsed = parseSeg(bytes);
    expect(parsed.string('x00080016')).toBe(DICOM_SEG_SOP_CLASS_UID);
    const items = referencedSeriesItems(parsed);
    expect(items).toHaveLength(1);
    const item = items[0]!;
    expect(item.string('x0020000e')).toBe('1.2.3.5');
    const refs = item.elements.x0008114a?.items?.map((i) => i.dataSet) ?? [];
    expect(refs).toHaveLength(3);
    expect(refs.map((r) => r?.string('x00081155'))).toEqual([
      '1.2.3.5.1',
      '1.2.3.5.2',
      '1.2.3.5.3',
    ]);
    // Referenced SOP Class UID is the source series' class, not the SEG class.
    expect(refs.map((r) => r?.string('x00081150'))).toEqual([
      '1.2.840.10008.5.1.4.1.1.2',
      '1.2.840.10008.5.1.4.1.1.2',
      '1.2.840.10008.5.1.4.1.1.2',
    ]);
  });

  it('CHARACTERIZATION: without sourceSopInstanceUIDs the encoder writes NO ReferencedSeriesSequence (the pre-fix App call-site gap)', () => {
    const { sourceSopInstanceUIDs: _dropped, ...metaWithoutSops } = FULL_META;
    const bytes = buildDicomSegBytes(
      makeTinyVolume(),
      [{ segmentNumber: 1, label: 'Test', mask: makeMask() }],
      metaWithoutSops,
    );
    const parsed = parseSeg(bytes);
    expect(parsed.elements.x00081115).toBeUndefined();
  });
});

describe('dicomSeg.ts — RB-B-07 Frame of Reference UID preservation', () => {
  it('preserves the source Frame of Reference UID when the metadata carries it', () => {
    const bytes = buildDicomSegBytes(
      makeTinyVolume(),
      [{ segmentNumber: 1, label: 'Test', mask: makeMask() }],
      FULL_META,
    );
    expect(parseSeg(bytes).string('x00200052')).toBe('1.2.3.6');
  });

  it('CHARACTERIZATION: without a FoR UID the encoder regenerates one (the pre-fix App call-site gap)', () => {
    const { frameOfReferenceUID: _dropped, ...metaWithoutFoR } = FULL_META;
    const bytes = buildDicomSegBytes(
      makeTinyVolume(),
      [{ segmentNumber: 1, label: 'Test', mask: makeMask() }],
      metaWithoutFoR,
    );
    const foR = parseSeg(bytes).string('x00200052');
    expect(foR).toBeTruthy();
    expect(foR).not.toBe('1.2.3.6');
    expect(foR!.startsWith('2.25.')).toBe(true);
  });
});

describe('segExportSelection.ts — RB-B-04/RB-B-07 segExportMetadata', () => {
  function makeStudy(): Study {
    return {
      studyInstanceUID: '1.2.3',
      patientName: 'PHANTOM^TEST',
      patientID: 'ID-001',
      series: [
        {
          seriesInstanceUID: '1.2.3.5',
          modality: 'CT',
          images: [
            {
              imageId: 'dicomfile:0',
              fileName: 'IM0001',
              sopInstanceUID: '1.2.3.5.1',
              sopClassUID: '1.2.840.10008.5.1.4.1.1.2',
              frameOfReferenceUID: '1.2.3.6',
              geometry: null,
              parseWarnings: [],
            },
            {
              imageId: 'dicomfile:1',
              fileName: 'IM0002',
              sopInstanceUID: '1.2.3.5.2',
              sopClassUID: '1.2.840.10008.5.1.4.1.1.2',
              frameOfReferenceUID: '1.2.3.6',
              geometry: null,
              parseWarnings: [],
            },
            {
              imageId: 'dicomfile:2',
              fileName: 'IM0003',
              sopInstanceUID: '1.2.3.5.3',
              sopClassUID: '1.2.840.10008.5.1.4.1.1.2',
              frameOfReferenceUID: '1.2.3.6',
              geometry: null,
              parseWarnings: [],
            },
          ],
        },
      ],
    } as unknown as Study;
  }

  it('returns the source series SOP UIDs as an exact ordered set, its SOP class, and its FoR UID', () => {
    const meta = segExportMetadata(makeStudy(), '1.2.3.5');
    expect(meta).toEqual({
      referencedSeriesUID: '1.2.3.5',
      sourceSopInstanceUIDs: ['1.2.3.5.1', '1.2.3.5.2', '1.2.3.5.3'],
      sourceSopClassUID: '1.2.840.10008.5.1.4.1.1.2',
      frameOfReferenceUID: '1.2.3.6',
    });
  });

  it('returns null when the source series is absent or has no SOP UIDs', () => {
    expect(segExportMetadata(makeStudy(), '1.2.9.9')).toBeNull();
    expect(segExportMetadata(undefined, '1.2.3.5')).toBeNull();
    const empty = makeStudy();
    empty.series[0]!.images = [];
    expect(segExportMetadata(empty, '1.2.3.5')).toBeNull();
  });

  it('skips images without a SOP UID and keeps the first image FoR/class', () => {
    const study = makeStudy();
    study.series[0]!.images[1]!.sopInstanceUID = undefined;
    const meta = segExportMetadata(study, '1.2.3.5');
    expect(meta?.sourceSopInstanceUIDs).toEqual(['1.2.3.5.1', '1.2.3.5.3']);
    expect(meta?.sourceSopClassUID).toBe('1.2.840.10008.5.1.4.1.1.2');
    expect(meta?.frameOfReferenceUID).toBe('1.2.3.6');
  });
});
