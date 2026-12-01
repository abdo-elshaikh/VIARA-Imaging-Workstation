export interface PatientAuthority {
  issuer?: string;
  universalID?: string;
  universalIDType?: string;
  identifierType?: string;
  invalid?: boolean;
}

export interface PatientIdentity {
  patientID?: string;
  patientAuthority?: PatientAuthority;
}

/**
 * Deployment/tenant claim carried alongside an identity. It is not a DICOM
 * attribute: it must come from the authenticated launch/deployment context.
 * When either side claims a scope, both sides must agree (fail closed).
 */
export interface IdentityScope {
  tenantId?: string;
  branchId?: string;
}

export interface ScopedIdentity extends PatientIdentity {
  identityScope?: IdentityScope;
}

/**
 * A mapping from one local assigning authority to a trusted enterprise
 * patient identifier. Mappings are deployment configuration, never data read
 * from an imported DICOM file or supplied by the client at comparison time.
 */
export interface EnterpriseIdentityMapping {
  tenantId: string;
  /** When present, the mapping only applies inside this branch. */
  branchId?: string;
  authorityKey: string;
  localPatientID: string;
  enterprisePatientID: string;
}

export type IdentityResolutionError =
  | 'missing-patient-id'
  | 'patient-id-mismatch'
  | 'missing-authority'
  | 'authority-mismatch'
  | 'tenant-mismatch'
  | 'branch-mismatch'
  | 'enterprise-unmapped'
  | 'enterprise-ambiguous'
  | 'enterprise-mismatch';

export interface IdentityResolution {
  ok: boolean;
  /** Stable namespace-qualified key when ok. */
  key?: string;
  basis?: 'authority' | 'enterprise';
  error?: IdentityResolutionError;
}

export interface IdentityResolutionOptions {
  enterpriseMappings?: readonly EnterpriseIdentityMapping[];
  /**
   * When true, local authority equality alone is not accepted: both
   * identities must resolve through the enterprise mapping. Deployments that
   * rely on an enterprise patient index enable this; a local/offline viewer
   * leaves it false and uses the assigning-authority namespace.
   */
  requireEnterpriseMapping?: boolean;
}

/** Use the complete assigning-authority claim. An incomplete universal ID is ambiguous. */
export function authorityKey(authority?: PatientAuthority): string | null {
  const issuer = authority?.issuer?.trim() ?? '';
  const universalID = authority?.universalID?.trim() ?? '';
  const universalIDType = authority?.universalIDType?.trim() ?? '';
  if (authority?.invalid || Boolean(universalID) !== Boolean(universalIDType)) return null;
  if (!issuer && !universalID) return null;
  return JSON.stringify([issuer, universalID, universalIDType, authority?.identifierType?.trim() ?? '']);
}

export function qualifiedPatientKey(identity?: PatientIdentity): string | null {
  const id = identity?.patientID;
  const authority = authorityKey(identity?.patientAuthority);
  return id?.trim() && authority ? JSON.stringify([id, authority]) : null;
}

/** A missing legacy ID can be viewed within a study. A conflicting namespace cannot merge. */
export function hasPatientIdentityConflict(first: PatientIdentity, second: PatientIdentity): boolean {
  if (first.patientID && second.patientID && first.patientID !== second.patientID) return true;
  if (!first.patientAuthority && !second.patientAuthority) return false;
  const firstKey = authorityKey(first.patientAuthority);
  return !firstKey || firstKey !== authorityKey(second.patientAuthority);
}

function normalized(value: string | undefined): string {
  return value?.trim() ?? '';
}

/**
 * Compare an optional scope claim. `mismatch` includes the fail-closed case
 * where only one side supplies the claim: silence is not agreement.
 */
function scopeComparison(
  first: IdentityScope | undefined,
  second: IdentityScope | undefined,
  field: 'tenantId' | 'branchId',
): 'absent' | 'match' | 'mismatch' {
  const firstValue = normalized(first?.[field]);
  const secondValue = normalized(second?.[field]);
  if (!firstValue && !secondValue) return 'absent';
  if (!firstValue || !secondValue) return 'mismatch';
  return firstValue === secondValue ? 'match' : 'mismatch';
}

interface EnterpriseMatch {
  mapping?: EnterpriseIdentityMapping;
  ambiguous?: boolean;
}

function matchEnterpriseIdentity(
  identity: ScopedIdentity,
  mappings: readonly EnterpriseIdentityMapping[],
): EnterpriseMatch {
  const patientID = identity.patientID ?? '';
  const authority = authorityKey(identity.patientAuthority);
  const tenantId = normalized(identity.identityScope?.tenantId);
  const branchId = normalized(identity.identityScope?.branchId);
  if (!patientID.trim() || !authority || !tenantId) return {};
  const matches = mappings.filter((mapping) => {
    if (normalized(mapping.tenantId) !== tenantId) return false;
    if (normalized(mapping.authorityKey) !== authority) return false;
    if (mapping.localPatientID !== patientID) return false;
    const mappedBranch = normalized(mapping.branchId);
    return mappedBranch === '' ? true : mappedBranch === branchId;
  });
  if (matches.length > 1) return { ambiguous: true };
  return matches.length === 1 ? { mapping: matches[0] } : {};
}

/**
 * Central patient-identity equivalence policy.
 *
 * Order of decisions (all fail closed):
 * 1. Both sides need a non-blank Patient ID.
 * 2. If either side claims a tenant, both must claim the same tenant.
 * 3. If either side claims a branch, both must claim the same branch.
 * 4. A trusted enterprise mapping may bridge local IDs/authorities, but only
 *    when both sides resolve to the same enterprise patient ID. A mapping
 *    that applies to only one side is unresolved, not a match.
 * 5. Otherwise the exact local Patient ID and the complete assigning
 *    authority must both match. Patient name is never consulted.
 */
export function resolveSamePatient(
  first: ScopedIdentity,
  second: ScopedIdentity,
  options: IdentityResolutionOptions = {},
): IdentityResolution {
  const firstID = first.patientID ?? '';
  const secondID = second.patientID ?? '';
  if (!firstID.trim() || !secondID.trim()) return { ok: false, error: 'missing-patient-id' };

  if (scopeComparison(first.identityScope, second.identityScope, 'tenantId') === 'mismatch') {
    return { ok: false, error: 'tenant-mismatch' };
  }
  if (scopeComparison(first.identityScope, second.identityScope, 'branchId') === 'mismatch') {
    return { ok: false, error: 'branch-mismatch' };
  }

  const mappings = options.enterpriseMappings ?? [];
  if (mappings.length > 0) {
    const firstMatch = matchEnterpriseIdentity(first, mappings);
    const secondMatch = matchEnterpriseIdentity(second, mappings);
    if (firstMatch.ambiguous || secondMatch.ambiguous) {
      return { ok: false, error: 'enterprise-ambiguous' };
    }
    if (Boolean(firstMatch.mapping) !== Boolean(secondMatch.mapping)) {
      return { ok: false, error: 'enterprise-unmapped' };
    }
    if (firstMatch.mapping && secondMatch.mapping) {
      const firstEnterpriseID = normalized(firstMatch.mapping.enterprisePatientID);
      const secondEnterpriseID = normalized(secondMatch.mapping.enterprisePatientID);
      if (!firstEnterpriseID || firstEnterpriseID !== secondEnterpriseID) {
        return { ok: false, error: 'enterprise-mismatch' };
      }
      return { ok: true, basis: 'enterprise', key: JSON.stringify(['enterprise', firstEnterpriseID]) };
    }
  }
  if (options.requireEnterpriseMapping) return { ok: false, error: 'enterprise-unmapped' };

  if (firstID !== secondID) return { ok: false, error: 'patient-id-mismatch' };
  const firstAuthority = authorityKey(first.patientAuthority);
  const secondAuthority = authorityKey(second.patientAuthority);
  if (!firstAuthority || !secondAuthority) return { ok: false, error: 'missing-authority' };
  if (firstAuthority !== secondAuthority) return { ok: false, error: 'authority-mismatch' };
  return { ok: true, basis: 'authority', key: JSON.stringify([firstID, firstAuthority]) };
}
