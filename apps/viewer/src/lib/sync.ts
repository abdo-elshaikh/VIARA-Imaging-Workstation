/**
 * sync.ts — Milestone F2 (current-vs-prior comparison) + F3 (synchronisation).
 *
 * Pure functions only: no Cornerstone imports, no React, no DOM, no I/O.
 * Type-only imports from dicom.ts are erased at compile time, so this
 * module has no runtime dependency on the DICOM parser or the loader.
 *
 * Rules (pre-declared in artifacts/validation/milestone-f-tolerances.md,
 * F2/F3 sections — budgets already declared, not changed here):
 * - Comparison requires the SAME Patient ID on both studies (exact
 *   string equality). A different ID, or a missing ID on either side,
 *   is an explicit refusal. Patient name is NEVER used as a substitute
 *   for Patient ID.
 * - Linked scroll is allowed only when both series share a Frame of
 *   Reference UID, OR geometry verifies the same patient-space
 *   alignment (same ImageOrientationPatient + overlapping slice
 *   positions). Otherwise scroll sync is refused with an explicit
 *   reason — alignment is never silently assumed.
 * - Linked windowing is display-only and is always allowed.
 * - Linked scroll maps a patient-space slice position to the nearest
 *   slice of the other series; within the overlapping range the
 *   nearest slice is within one slice spacing (F3 tolerance). Callers
 *   MUST gate with syncEligibility first — linkedSliceIndex itself
 *   returns the nearest calibrated slice and -1 only when the series
 *   has no usable geometry.
 */

import type { ParsedDicom, Series, Study } from './dicom';
import { calibrationStatus, slicePosition, type Vec3 } from './geometry';
import { checkFrameOfReference } from './registration';
import {
  resolveSamePatient,
  type EnterpriseIdentityMapping,
  type ScopedIdentity,
} from './patientIdentity';

/** Tolerance for comparing ImageOrientationPatient direction cosines. */
const IOP_EPS = 1e-3;
/** Tolerance for deciding whether two slice-position ranges overlap (mm). */
const RANGE_EPS = 1e-3;

/** Machine-readable refusal codes from canCompare. */
export type CompareErrorCode =
  | 'patient-mismatch'
  | 'missing-patient-id'
  | 'missing-patient-authority'
  | 'patient-authority-mismatch'
  | 'patient-scope-mismatch'
  | 'enterprise-identity-unresolved'
  | 'missing-study';

export interface CompareOptions {
  /** Trusted deployment mapping; never supplied by imported DICOM data. */
  enterpriseMappings?: readonly EnterpriseIdentityMapping[];
  /** Require both studies to resolve through the enterprise mapping. */
  requireEnterpriseMapping?: boolean;
}

export interface CompareResult {
  ok: boolean;
  /** Machine-readable refusal code; absent when ok. */
  error?: CompareErrorCode;
  /** Human-readable refusal message; absent when ok. */
  message?: string;
}

export interface SyncEligibility {
  /** Linked scroll allowed (shared FoR, or geometry-verified alignment). */
  scroll: boolean;
  /** Linked windowing allowed — always true: it is display-only. */
  window: boolean;
  /** Explicit reason when scroll is refused; absent when scroll is allowed. */
  reason?: string;
}

/**
 * VOI (window width / level) pair, structurally identical to the `Voi`
 * type in components/Viewport.tsx. Defined here so this pure module
 * does not import from a React component file.
 */
export interface Voi {
  windowWidth: number;
  windowCenter: number;
}

/** Patient ID of a study, or null when it is missing / blank. Raw string is kept: comparison is exact. */
function patientIdOrNull(study: Study | null | undefined): string | null {
  if (!study) return null;
  const id = study.patientID;
  if (typeof id !== 'string' || id.trim() === '') return null;
  return id;
}

/** A2-06 — the study's IssuerOfPatientID, or null when missing/blank. */
function issuerOrNull(study: Study | null | undefined): string | null {
  if (!study) return null;
  const issuer = study.issuerOfPatientID;
  if (typeof issuer !== 'string' || issuer.trim() === '') return null;
  return issuer;
}

function toScopedIdentity(study: Study): ScopedIdentity {
  const issuer = issuerOrNull(study);
  return {
    patientID: study.patientID,
    patientAuthority: study.patientAuthority ?? (issuer ? { issuer } : undefined),
    identityScope: study.identityScope,
  };
}

/**
 * Gate for F2 comparison: both studies must resolve to the same patient.
 * Identity equivalence is delegated to `resolveSamePatient` (exact local
 * Patient ID + complete assigning authority, tenant/branch claims, or a
 * trusted enterprise mapping). A missing ID or authority is an explicit
 * refusal; patient name is never used as a substitute.
 */
export function canCompare(
  current: Study | null | undefined,
  prior: Study | null | undefined,
  options: CompareOptions = {},
): CompareResult {
  if (!current || !prior) {
    return {
      ok: false,
      error: 'missing-study',
      message:
        'Comparison refused: two studies are required — select a current study and a prior study.',
    };
  }
  const resolution = resolveSamePatient(
    toScopedIdentity(current),
    toScopedIdentity(prior),
    options,
  );
  if (resolution.ok) return { ok: true };

  switch (resolution.error) {
    case 'missing-patient-id': {
      const currentId = patientIdOrNull(current);
      const priorId = patientIdOrNull(prior);
      const side =
        !currentId && !priorId
          ? 'both studies'
          : !currentId
            ? 'the current study'
            : 'the prior study';
      return {
        ok: false,
        error: 'missing-patient-id',
        message:
          `Comparison refused: Patient ID is missing on ${side} — patient identity cannot be confirmed. ` +
          'Patient name is never used as a substitute for Patient ID.',
      };
    }
    case 'patient-id-mismatch':
      return {
        ok: false,
        error: 'patient-mismatch',
        message:
          `Comparison refused: Patient ID mismatch — current study is Patient ${patientIdOrNull(current)} ` +
          `and prior study is Patient ${patientIdOrNull(prior)}. The two studies are not for the same patient.`,
      };
    case 'tenant-mismatch':
      return {
        ok: false,
        error: 'patient-scope-mismatch',
        message:
          'Comparison refused: the studies were opened in different tenants. Patient identity cannot cross a tenant boundary.',
      };
    case 'branch-mismatch':
      return {
        ok: false,
        error: 'patient-scope-mismatch',
        message:
          'Comparison refused: the studies were opened in different branches with independently assigned identifiers.',
      };
    case 'enterprise-unmapped':
      return {
        ok: false,
        error: 'enterprise-identity-unresolved',
        message:
          'Comparison refused: the enterprise patient index does not map both studies to the same trusted patient. ' +
          'Unresolved enterprise identity is not treated as a match.',
      };
    case 'enterprise-ambiguous':
      return {
        ok: false,
        error: 'enterprise-identity-unresolved',
        message:
          'Comparison refused: more than one enterprise identity mapping matches a study. The mapping is ambiguous and was not applied.',
      };
    case 'enterprise-mismatch':
      return {
        ok: false,
        error: 'enterprise-identity-unresolved',
        message:
          'Comparison refused: the studies resolve to different enterprise patients.',
      };
    case 'missing-authority':
      return {
        ok: false,
        error: 'missing-patient-authority',
        message: 'Comparison refused: both studies require a complete Patient ID issuer.',
      };
    case 'authority-mismatch': {
      const currentIssuer = issuerOrNull(current) ?? 'qualifier mismatch';
      const priorIssuer = issuerOrNull(prior) ?? 'qualifier mismatch';
      return {
        ok: false,
        error: 'patient-authority-mismatch',
        message:
          `Comparison refused: IssuerOfPatientID mismatch for PatientID ${patientIdOrNull(current)} — ` +
          `current study was issued by ${currentIssuer} and prior study by ${priorIssuer}. ` +
          'The same PatientID under different issuers is a different patient.',
      };
    }
    default:
      return {
        ok: false,
        error: 'patient-mismatch',
        message: 'Comparison refused: patient identity could not be established.',
      };
  }
}

/** Distinct non-empty Frame of Reference UIDs carried by a series' images. */
function distinctFrameOfReferences(series: Series | null | undefined): string[] {
  if (!series || !Array.isArray(series.images)) return [];
  const out: string[] = [];
  for (const img of series.images) {
    const uid =
      typeof img.frameOfReferenceUID === 'string'
        ? img.frameOfReferenceUID.trim()
        : '';
    if (uid && !out.includes(uid)) out.push(uid);
  }
  return out;
}

/** Images of a series that carry calibrated geometry (usable for alignment checks). */
function calibratedImages(series: Series | null | undefined): ParsedDicom[] {
  if (!series || !Array.isArray(series.images)) return [];
  return series.images.filter(
    (img) => img.geometry && calibrationStatus(img.geometry).calibrated,
  );
}

/** Same ImageOrientationPatient (all six direction cosines within IOP_EPS). */
function iopEqual(a: [Vec3, Vec3], b: [Vec3, Vec3]): boolean {
  for (let k = 0; k < 2; k++) {
    for (let i = 0; i < 3; i++) {
      if (Math.abs(a[k][i] - b[k][i]) > IOP_EPS) return false;
    }
  }
  return true;
}

/** Min/max scalar slice positions (slicePosition, mm) of calibrated images, or null when none. */
function sliceRange(images: ParsedDicom[]): { min: number; max: number } | null {
  let min = Infinity;
  let max = -Infinity;
  for (const img of images) {
    if (!img.geometry) continue;
    const pos = slicePosition(img.geometry);
    if (pos < min) min = pos;
    if (pos > max) max = pos;
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
  return { min, max };
}

/**
 * F3 sync eligibility for two series.
 * Scroll sync is allowed when the series share a Frame of Reference
 * UID, OR when geometry verifies the same patient-space alignment
 * (same ImageOrientationPatient + overlapping slice-position ranges).
 * Otherwise scroll is refused with an explicit reason. Windowing sync
 * is always allowed: it changes display only, never alignment.
 */
export function syncEligibility(
  a: Series | null | undefined,
  b: Series | null | undefined,
): SyncEligibility {
  const window = true;
  if (!a || !b) {
    return {
      scroll: false,
      window,
      reason: 'Scroll sync refused: two series are required to link scrolling.',
    };
  }
  const forA = distinctFrameOfReferences(a);
  const forB = distinctFrameOfReferences(b);
  if (forA.length > 1 || forB.length > 1) {
    return {
      scroll: false,
      window,
      reason:
        'Scroll sync refused: inconsistent Frame of Reference UIDs within one series — alignment cannot be verified.',
    };
  }
  const forCheck = checkFrameOfReference(forA[0] ?? null, forB[0] ?? null);
  if (forCheck.matched) {
    return { scroll: true, window };
  }
  // Geometry fallback: same IOP + overlapping slice ranges verify the
  // same patient-space alignment even without a shared FoR.
  const geomA = calibratedImages(a);
  const geomB = calibratedImages(b);
  if (geomA.length === 0 || geomB.length === 0) {
    const side =
      geomA.length === 0 && geomB.length === 0
        ? 'both series'
        : geomA.length === 0
          ? 'the first series'
          : 'the second series';
    return {
      scroll: false,
      window,
      reason:
        `Scroll sync refused: ${forCheck.message}. ` +
        `Geometry cannot verify alignment either — no calibrated geometry on ${side}.`,
    };
  }
  const iopA = geomA[0].imageOrientationPatient;
  const iopB = geomB[0].imageOrientationPatient;
  if (!iopA || !iopB || !iopEqual(iopA, iopB)) {
    return {
      scroll: false,
      window,
      reason:
        'Scroll sync refused: the series do not share a Frame of Reference ' +
        'and their orientations differ (ImageOrientationPatient) — the same ' +
        'patient-space alignment cannot be verified, so scrolling is not linked.',
    };
  }
  const rangeA = sliceRange(geomA);
  const rangeB = sliceRange(geomB);
  if (
    !rangeA ||
    !rangeB ||
    Math.max(rangeA.min, rangeB.min) > Math.min(rangeA.max, rangeB.max) + RANGE_EPS
  ) {
    return {
      scroll: false,
      window,
      reason:
        'Scroll sync refused: the series do not share a Frame of Reference, ' +
        'their orientations match, but their slice ranges do not overlap in ' +
        'patient space — there is no common position to link scrolling to.',
    };
  }
  return { scroll: true, window };
}

/**
 * F3 linked scroll: index (into the `images` array as given) of the
 * slice whose patient-space slice position is nearest `targetPatientZ`.
 *
 * `targetPatientZ` is the scalar slice position — slicePosition() from
 * geometry.ts, i.e. the projection of ImagePositionPatient onto the
 * slice normal; for an axial series this equals the patient-space Z
 * coordinate. Returns -1 when the series has no image with usable
 * (calibrated) geometry, when the array is empty, or when the target
 * is not finite. Images without usable geometry are skipped, never
 * guessed at.
 *
 * Callers MUST gate with syncEligibility first: when the two series'
 * slice ranges overlap, the nearest slice is within one slice spacing
 * of the target (F3 tolerance). Without that gate the nearest slice
 * may be far from the target.
 */
export function linkedSliceIndex(
  images: ParsedDicom[] | null | undefined,
  targetPatientZ: number,
): number {
  if (!images || images.length === 0 || !Number.isFinite(targetPatientZ)) return -1;
  let best = -1;
  let bestDist = Infinity;
  for (let i = 0; i < images.length; i++) {
    const geom = images[i].geometry;
    if (!geom || !calibrationStatus(geom).calibrated) continue;
    const dist = Math.abs(slicePosition(geom) - targetPatientZ);
    if (dist < bestDist) {
      bestDist = dist;
      best = i;
    }
  }
  return best;
}

/**
 * F3 linked windowing: apply one WW/WL pair to a linked viewport.
 * Identity / passthrough — the VOI is returned unchanged, so linked
 * WW/WL has exactly one call site and no copy or conversion can drift
 * the values. Callers pass the result straight to the viewport's VOI.
 */
export function applyLinkedWindow(voi: Voi): Voi {
  return voi;
}
