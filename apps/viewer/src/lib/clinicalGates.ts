/**
 * clinicalGates.ts — Explicit activation gates for high-risk unvalidated capabilities.
 *
 * Per Section 8 & Mandatory Execution Rule ("Do not activate unvalidated
 * clinical functions"): PET SUV quantification, deformable image registration,
 * and mammography diagnostic CAD/tomosynthesis workflows require dedicated
 * phantoms, DICOM tag calibration qualification (decay/half-life/patient weight
 * or DM breast-density/projection CAD standards), and clinical verification
 * that exceed this engineering prototype's scope. They remain explicitly
 * disabled and documented rather than simulated or silently enabled.
 */

export type GatedCapabilityId =
  | 'pet-suv'
  | 'deformable-registration'
  | 'mammography-diagnostic';

export interface CapabilityGateStatus {
  id: GatedCapabilityId;
  label: string;
  enabled: false;
  status: 'DISABLED_UNQUALIFIED';
  reason: string;
}

export const ADVANCED_CAPABILITY_GATES: Record<GatedCapabilityId, CapabilityGateStatus> = {
  'pet-suv': {
    id: 'pet-suv',
    label: 'PET SUV (bw / lbm / bsa)',
    enabled: false,
    status: 'DISABLED_UNQUALIFIED',
    reason:
      'Disabled: Standardized Uptake Value calculation requires qualified Radiopharmaceutical Information Sequence decay/time-activity validation across multi-vendor NM/PT SOP instances.',
  },
  'deformable-registration': {
    id: 'deformable-registration',
    label: 'Deformable (B-Spline / Optical Flow) Registration',
    enabled: false,
    status: 'DISABLED_UNQUALIFIED',
    reason:
      'Disabled: Non-rigid/deformable registration requires biomechanical Jacobian determinant bounds and phantom DIR TRE validation; only Rigid / Affine landmark alignment is active.',
  },
  'mammography-diagnostic': {
    id: 'mammography-diagnostic',
    label: 'Mammography Diagnostic Hanging & CAD',
    enabled: false,
    status: 'DISABLED_UNQUALIFIED',
    reason:
      'Disabled: Diagnostic MG/DBT workflows require dedicated MG view-laterality chest-wall alignment, CAD SR rendering, and GSDF display calibration qualification.',
  },
};

export function checkCapabilityGate(id: GatedCapabilityId): CapabilityGateStatus {
  return ADVANCED_CAPABILITY_GATES[id];
}
