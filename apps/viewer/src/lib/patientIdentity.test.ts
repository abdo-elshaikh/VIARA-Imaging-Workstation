import { describe, expect, it } from 'vitest';
import {
  authorityKey,
  hasPatientIdentityConflict,
  qualifiedPatientKey,
  resolveSamePatient,
  type EnterpriseIdentityMapping,
} from './patientIdentity';
import { canCompare } from './sync';
import { checkImportBatch, type ParsedDicom, type Study } from './dicom';
import { canRestoreAnnotations } from './annotationScope';
import { emptyStudyData } from './persistence';
import { isLoadStale } from './cache';
import { buildExportMetadata, exportLabel } from './export';

function makeStudy(overrides: Partial<Study> = {}): Study {
  return {
    studyInstanceUID: '1.2.3.4.5.100',
    studyDate: '20261101',
    patientID: 'P123',
    patientAuthority: { issuer: 'HOSPITAL_A' },
    modalities: ['CT'],
    series: [],
    ...overrides,
  };
}

function makeImage(overrides: Partial<ParsedDicom> & { name: string }): ParsedDicom {
  const file = new File([], overrides.name);
  return {
    file,
    imageId: `wadouri:${overrides.name}`,
    patientID: 'P123',
    patientName: 'Test^Patient',
    patientAuthority: { issuer: 'HOSPITAL_A' },
    studyInstanceUID: '1.2.3.4.5.100',
    seriesInstanceUID: '1.2.3.4.5.101',
    sopInstanceUID: '1.2.3.4.5.102',
    modality: 'CT',
    studyDate: '20260101',
    geometry: null,
    parseWarnings: [],
    ...overrides,
  } as ParsedDicom;
}

function studyOf(image: ParsedDicom): Study {
  return {
    studyInstanceUID: image.studyInstanceUID ?? '1.2.3.4.5.100',
    patientID: image.patientID,
    patientAuthority: image.patientAuthority,
    patientName: image.patientName,
    studyDate: image.studyDate,
    modalities: ['CT'],
    series: [{
      seriesInstanceUID: image.seriesInstanceUID ?? '1.2.3.4.5.101',
      modality: 'CT',
      images: [image],
    }],
  };
}

const baseMapping: EnterpriseIdentityMapping = {
  tenantId: 'TENANT_A',
  authorityKey: authorityKey({ issuer: 'HOSPITAL_A' })!,
  localPatientID: 'P123',
  enterprisePatientID: 'ENT-0001',
};

describe('V8-01 — 12 required patient identity scenarios', () => {
  it('1. same Patient ID and verified same issuer is accepted', () => {
    const current = makeStudy();
    const prior = makeStudy({ studyInstanceUID: '1.2.3.4.5.200', studyDate: '20250101' });
    expect(canCompare(current, prior)).toEqual({ ok: true });
    expect(resolveSamePatient(current, prior)).toMatchObject({ ok: true, basis: 'authority' });
  });

  it('2. same Patient ID with different issuers is refused', () => {
    const current = makeStudy();
    const prior = makeStudy({ patientAuthority: { issuer: 'HOSPITAL_B' } });
    const result = canCompare(current, prior);
    expect(result.ok).toBe(false);
    expect(result.error).toBe('patient-authority-mismatch');
  });

  it('3. same Patient ID with a missing issuer is refused', () => {
    const current = makeStudy();
    const prior = makeStudy({ patientAuthority: undefined });
    const result = canCompare(current, prior);
    expect(result.ok).toBe(false);
    expect(result.error).toBe('missing-patient-authority');
    expect(canCompare(current, makeStudy({ patientAuthority: { issuer: '   ' } })).ok).toBe(false);
  });

  it('4. different Patient IDs are refused even with matching issuer and name', () => {
    const current = makeStudy({ patientID: 'P123', patientName: 'Ahmed^Ali' });
    const prior = makeStudy({ patientID: 'P124', patientName: 'Ahmed^Ali' });
    const result = canCompare(current, prior);
    expect(result.ok).toBe(false);
    expect(result.error).toBe('patient-mismatch');
  });

  it('5. conflicting issuer qualifiers are refused', () => {
    const current = makeStudy({
      patientAuthority: { issuer: 'HOSPITAL_A', universalID: '1.2.3', universalIDType: 'ISO' },
    });
    const differentUniversal = makeStudy({
      patientAuthority: { issuer: 'HOSPITAL_A', universalID: '1.2.4', universalIDType: 'ISO' },
    });
    const differentType = makeStudy({
      patientAuthority: { issuer: 'HOSPITAL_A', universalID: '1.2.3', universalIDType: 'UUID' },
    });
    const differentIdentifierType = makeStudy({
      patientAuthority: { issuer: 'HOSPITAL_A', universalID: '1.2.3', universalIDType: 'ISO', identifierType: 'MRN' },
    });
    const incompleteUniversal = makeStudy({
      patientAuthority: { issuer: 'HOSPITAL_A', universalID: '1.2.3' },
    });
    expect(canCompare(current, differentUniversal).error).toBe('patient-authority-mismatch');
    expect(canCompare(current, differentType).error).toBe('patient-authority-mismatch');
    expect(canCompare(current, differentIdentifierType).error).toBe('patient-authority-mismatch');
    expect(canCompare(current, incompleteUniversal).error).toBe('missing-patient-authority');
  });

  it('6. the same Study UID with conflicting patient attributes is refused at import', () => {
    const existing = makeImage({ name: 'base.dcm' });
    const otherPatient = makeImage({ name: 'other-patient.dcm', patientID: 'P999' });
    const otherIssuer = makeImage({ name: 'other-issuer.dcm', patientAuthority: { issuer: 'HOSPITAL_B' } });
    const otherSop = makeImage({ name: 'other-sop.dcm', sopInstanceUID: '1.2.3.4.5.999', patientID: 'P999' });

    expect(checkImportBatch([otherSop], [studyOf(existing)]).conflicts).toHaveLength(1);
    const sameSop = makeImage({ name: 'same-sop.dcm', patientID: 'P999' });
    expect(checkImportBatch([sameSop], [studyOf(existing)]).conflicts).toHaveLength(1);
    expect(checkImportBatch([otherIssuer], [studyOf(existing)]).conflicts).toHaveLength(1);
    expect(hasPatientIdentityConflict(existing, otherPatient)).toBe(true);
  });

  it('7. similar patient names never establish identity', () => {
    const sameNameDifferentID = canCompare(
      makeStudy({ patientID: 'P123', patientName: 'Mohamed^Ahmed' }),
      makeStudy({ patientID: 'P124', patientName: 'Mohamed^Ahmed' }),
    );
    expect(sameNameDifferentID.ok).toBe(false);
    const sameNameNoID = canCompare(
      makeStudy({ patientID: undefined, patientName: 'Mohamed^Ahmed' }),
      makeStudy({ patientID: 'P123', patientName: 'Mohamed^Ahmed' }),
    );
    expect(sameNameNoID.error).toBe('missing-patient-id');
    expect(qualifiedPatientKey(makeStudy({ patientID: undefined, patientName: 'X' }))).toBeNull();
  });

  it('8. different tenants are refused, including a one-sided tenant claim', () => {
    const tenantA = makeStudy({ identityScope: { tenantId: 'TENANT_A' } });
    const tenantB = makeStudy({ identityScope: { tenantId: 'TENANT_B' } });
    const noTenant = makeStudy();
    expect(canCompare(tenantA, tenantB).error).toBe('patient-scope-mismatch');
    expect(canCompare(tenantA, noTenant).error).toBe('patient-scope-mismatch');
    expect(canCompare(tenantA, makeStudy({ identityScope: { tenantId: 'TENANT_A' } })).ok).toBe(true);
  });

  it('9. different branches with independently assigned identifiers are refused', () => {
    const branchA = makeStudy({
      identityScope: { tenantId: 'TENANT_A', branchId: 'BRANCH_1' },
      patientAuthority: { issuer: 'BRANCH_1_MRN' },
    });
    const branchB = makeStudy({
      identityScope: { tenantId: 'TENANT_A', branchId: 'BRANCH_2' },
      patientAuthority: { issuer: 'BRANCH_2_MRN' },
    });
    expect(canCompare(branchA, branchB).error).toBe('patient-scope-mismatch');
    const sameIssuerOtherBranch = makeStudy({
      identityScope: { tenantId: 'TENANT_A', branchId: 'BRANCH_2' },
    });
    expect(canCompare(branchA, sameIssuerOtherBranch).error).toBe('patient-scope-mismatch');
  });

  it('10. a trusted enterprise mapping resolves identity, and only when it is unambiguous', () => {
    const first = makeStudy({
      identityScope: { tenantId: 'TENANT_A' },
      patientAuthority: { issuer: 'HOSPITAL_A' },
    });
    const second = makeStudy({
      identityScope: { tenantId: 'TENANT_A' },
      patientAuthority: { issuer: 'HOSPITAL_B' },
      patientID: 'LOCAL-B-77',
    });
    const mappings: EnterpriseIdentityMapping[] = [
      baseMapping,
      {
        ...baseMapping,
        authorityKey: authorityKey({ issuer: 'HOSPITAL_B' })!,
        localPatientID: 'LOCAL-B-77',
        enterprisePatientID: 'ENT-0001',
      },
    ];
    expect(canCompare(first, second)).toMatchObject({ ok: false, error: 'patient-mismatch' });
    expect(canCompare(first, second, { enterpriseMappings: mappings })).toEqual({ ok: true });

    const conflicting = mappings.map((mapping) =>
      mapping.authorityKey === authorityKey({ issuer: 'HOSPITAL_B' })
        ? { ...mapping, enterprisePatientID: 'ENT-9999' }
        : mapping,
    );
    expect(canCompare(first, second, { enterpriseMappings: conflicting }).error)
      .toBe('enterprise-identity-unresolved');
    expect(canCompare(first, second, { enterpriseMappings: [baseMapping] }).error)
      .toBe('enterprise-identity-unresolved');
    expect(canCompare(first, second, {
      enterpriseMappings: [baseMapping, { ...baseMapping, enterprisePatientID: 'ENT-0002' }, mappings[1]],
    }).error).toBe('enterprise-identity-unresolved');
    expect(canCompare(first, second, { requireEnterpriseMapping: true }).error)
      .toBe('enterprise-identity-unresolved');
  });

  it('11. a study switch during asynchronous loading discards the stale result', () => {
    let generation = 1;
    let visibleStudy = 'A';
    let applied: string | null = null;
    const applyIfCurrent = (token: number, studyUID: string) => {
      if (!isLoadStale(token, generation)) applied = studyUID;
    };

    const requestForA = generation;
    generation += 1;
    visibleStudy = 'B';
    applyIfCurrent(requestForA, 'A');
    expect(applied).toBeNull();
    expect(visibleStudy).toBe('B');

    const requestForB = generation;
    applyIfCurrent(requestForB, 'B');
    expect(applied).toBe('B');

    expect(canCompare(
      makeStudy({ studyInstanceUID: 'B', patientID: 'P-B' }),
      makeStudy({ studyInstanceUID: 'A', patientID: 'P-A' }),
    ).error).toBe('patient-mismatch');
  });

  it('12. annotations and exports after a patient switch stay with the original qualified patient', () => {
    const seriesUID = '1.2.3.4.5.101';
    const original = makeStudy({
      series: [{ seriesInstanceUID: seriesUID, images: [] }],
    });
    const record = emptyStudyData(original.studyInstanceUID);
    record.patientIdentityKey = qualifiedPatientKey(original)!;
    expect(canRestoreAnnotations(record, [original])).toBe(true);

    const switched = makeStudy({
      patientAuthority: { issuer: 'HOSPITAL_B' },
      series: [{ seriesInstanceUID: seriesUID, images: [] }],
    });
    expect(canRestoreAnnotations(record, [switched])).toBe(false);

    const legacy = { ...record, patientIdentityKey: undefined };
    expect(canRestoreAnnotations(legacy, [original])).toBe(false);

    const mixed = {
      ...record,
      keyImages: [{
        id: 'k1',
        studyInstanceUID: '9.9.9',
        seriesInstanceUID: seriesUID,
        sopInstanceUID: '9.9.9.1',
        frameNumber: 0,
        createdAt: new Date().toISOString(),
      }],
    };
    expect(canRestoreAnnotations(mixed, [original])).toBe(false);

    const metadata = buildExportMetadata({
      studyUID: switched.studyInstanceUID,
      seriesUID,
      sopUID: '1.2.3.4.5.777',
      windowWidth: 400,
      windowCenter: 40,
      exportedAt: '2026-12-01T00:00:00.000Z',
    });
    expect(metadata).toContain('Study UID: 1.2.3.4.5.100');
    expect(metadata).toContain('SOP UID: 1.2.3.4.5.777');
    expect(metadata).not.toContain('HOSPITAL_A');
    expect(exportLabel()).toMatch(/NON-DIAGNOSTIC/);
  });
});
