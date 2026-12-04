import { describe, expect, it } from 'vitest';
import {
  canRestoreStudyPersistence,
  groupStateForPersistence,
  measurementSummary,
} from './appPersistence';
import type { Study } from './dicom';
import { emptyStudyData } from './persistence';

function mockStudy(uid: string, patientID: string, issuer: string): Study {
  const patientAuthority = {
    issuer,
    universalID: issuer,
    universalIDType: 'DNS',
  };
  return {
    studyInstanceUID: uid,
    patientName: 'Test^Patient',
    patientID,
    issuerOfPatientID: issuer,
    patientAuthority,
    studyDate: '20260101',
    modalities: ['CT'],
    series: [
      {
        seriesInstanceUID: `${uid}.1`,
        seriesDescription: 'Axial',
        modality: 'CT',
        images: [
          {
            file: new File([new Uint8Array(4)], 'im1.dcm'),
            imageId: `dicomfile:0`,
            patientID,
            issuerOfPatientID: issuer,
            patientAuthority,
            studyInstanceUID: uid,
            seriesInstanceUID: `${uid}.1`,
            sopInstanceUID: `${uid}.1.1`,
            geometry: null,
            parseWarnings: [],
          },
        ],
      },
    ],
  };
}

describe('appPersistence', () => {
  it('summarizes new measurement kinds concisely without exposing free text', () => {
    expect(
      measurementSummary({
        id: 'm1',
        kind: 'cobb-angle',
        imageId: 'dicomfile:0',
        studyInstanceUID: 's1',
        seriesInstanceUID: 'ser1',
        sopInstanceUID: 'sop1',
        frameNumber: 0,
        calibrated: true,
        line1: [
          { row: 0, col: 0 },
          { row: 0, col: 10 },
        ],
        line2: [
          { row: 10, col: 0 },
          { row: 20, col: 10 },
        ],
        valueDeg: 45,
        valuePxDeg: 45,
      }),
    ).toBe('cobb m1 45.0°');

    expect(
      measurementSummary({
        id: 'm2',
        kind: 'text',
        imageId: 'dicomfile:0',
        studyInstanceUID: 's1',
        seriesInstanceUID: 'ser1',
        sopInstanceUID: 'sop1',
        frameNumber: 0,
        calibrated: true,
        point: { row: 1, col: 1 },
        text: 'SECRET_PASSPHRASE',
      }),
    ).toBe('text m2');
  });

  it('summarizes ROI values with their recorded unit instead of assuming HU', () => {
    const roi = {
      id: 'm-roi',
      kind: 'rect-roi' as const,
      imageId: 'dicomfile:0',
      studyInstanceUID: 's1',
      seriesInstanceUID: 'ser1',
      sopInstanceUID: 'sop1',
      frameNumber: 0,
      calibrated: false,
      center: { row: 1, col: 1 },
      rx: 1,
      ry: 1,
      count: 4,
      min: 1,
      max: 4,
      mean: 2.5,
      stddev: 1.1,
      median: 2.5,
      valueUnit: 'mg/ml',
      areaMm2: null,
      areaPx: 4,
    };
    expect(measurementSummary(roi)).toContain('mean 2.5 mg/ml');
    expect(measurementSummary({ ...roi, valueUnit: undefined })).toContain('unit not recorded');
    expect(measurementSummary(roi)).not.toContain('HU');
  });

  it('embeds qualified patient identity key in grouped persistence and rejects mismatch on restore', () => {
    const studyA = mockStudy('1.2.3', 'PAT-1', 'HOSP-A');
    const studyB = mockStudy('1.2.3', 'PAT-1', 'HOSP-B');
    const records = groupStateForPersistence([studyA], [], [], [], []);
    expect(records).toHaveLength(1);
    expect(records[0]!.patientIdentityKey).toContain('HOSP-A');
    expect(canRestoreStudyPersistence(studyA, records[0]!)).toBe(true);
    expect(canRestoreStudyPersistence(studyB, records[0]!)).toBe(false);

    const legacy = emptyStudyData('1.2.3');
    expect(canRestoreStudyPersistence(studyB, legacy)).toBe(false);
  });
});
