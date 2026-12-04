/**
 * appPersistence.ts — Pure persistence grouping, audit summary & download helpers
 * extracted cleanly from App.tsx during Step 6 architectural refactoring.
 */

import type { StoredMeasurement } from '../components/Viewport';
import { canRestoreAnnotations } from './annotationScope';
import { MISSING_STUDY_UID, type ParsedDicom, type Study } from './dicom';
import { qualifiedPatientKey } from './patientIdentity';
import {
  emptyStudyData,
  toPersistedMeasurement,
  toPersistedRegistration,
  toPersistedSegment,
  type KeyImage,
  type RegistrationRecord,
  type SegmentRecord,
  type StudyPersistenceData,
} from './persistence';

export function measurementSummary(m: StoredMeasurement): string {
  switch (m.kind) {
    case 'distance':
      return m.valueMm !== null
        ? `distance ${m.id} ${m.valueMm.toFixed(1)} mm`
        : `distance ${m.id} ${m.valuePx.toFixed(1)} px (uncalibrated)`;
    case 'angle':
      return m.valueDeg !== null
        ? `angle ${m.id} ${m.valueDeg.toFixed(1)}°`
        : `angle ${m.id} (uncalibrated)`;
    case 'cobb-angle':
      return m.valueDeg !== null
        ? `cobb ${m.id} ${m.valueDeg.toFixed(1)}°`
        : `cobb ${m.id} ${m.valuePxDeg.toFixed(1)}° (uncalibrated)`;
    case 'bidirectional':
      return m.longMm !== null && m.shortMm !== null
        ? `bidirectional ${m.id} ${m.longMm.toFixed(1)}×${m.shortMm.toFixed(1)} mm`
        : `bidirectional ${m.id} ${m.longPx.toFixed(1)}×${m.shortPx.toFixed(1)} px`;
    case 'ellipse-roi':
    case 'rect-roi':
    case 'polygon-roi':
    case 'freehand-roi': {
      const shape =
        m.kind === 'ellipse-roi'
          ? 'ellipse'
          : m.kind === 'rect-roi'
            ? 'rect'
            : m.kind === 'polygon-roi'
              ? 'polygon'
              : 'freehand';
      return `${shape} ROI ${m.id} mean ${m.mean.toFixed(1)} ${m.valueUnit ?? 'unit not recorded'}, n=${m.count}`;
    }
    case 'point':
      return `point ${m.id}`;
    case 'text':
      return `text ${m.id}`;
  }
}

export function patientKeyForStudy(study: Study | undefined): string | undefined {
  if (!study) return undefined;
  const first = study.series[0]?.images[0];
  if (!first) return undefined;
  return qualifiedPatientKey(first) ?? undefined;
}

export type PersistenceRestoreRejectionReason =
  | 'missing-study-identity'
  | 'missing-saved-patient-identity'
  | 'identity-or-scope-mismatch';

export interface PersistenceRestoreDecision {
  ok: boolean;
  reason?: PersistenceRestoreRejectionReason;
  message?: string;
}

/**
 * Verify that saved persistence data belongs safely to the imported study's
 * qualified patient identity (`PatientID` + assigning authority) before restoring
 * any annotations into live App state. Strictly fail-closed (F-001): missing
 * identity on either side is refused rather than assumed to match.
 */
export function evaluateStudyPersistenceRestoration(
  study: Study,
  saved: StudyPersistenceData,
  allStudies: Study[] = [study],
): PersistenceRestoreDecision {
  const first = study.series[0]?.images[0];
  const studyKey = qualifiedPatientKey(study);
  if (!first || !studyKey) {
    return {
      ok: false,
      reason: 'missing-study-identity',
      message: `Saved annotations for study ${study.studyInstanceUID} were not restored because the open study has no qualified patient identity (PatientID + IssuerOfPatientID); any stored record was preserved untouched.`,
    };
  }
  if (!saved.patientIdentityKey) {
    return {
      ok: false,
      reason: 'missing-saved-patient-identity',
      message: `Legacy/unverified persistence record for study ${study.studyInstanceUID} has no patientIdentityKey and was not restored; the stored record was preserved untouched.`,
    };
  }
  const studiesForCheck = allStudies.some((s) => s.studyInstanceUID === study.studyInstanceUID)
    ? allStudies
    : [study, ...allStudies];
  if (!canRestoreAnnotations(saved, studiesForCheck)) {
    return {
      ok: false,
      reason: 'identity-or-scope-mismatch',
      message: `Saved annotations for study ${study.studyInstanceUID} failed patient/reference verification and were not restored; the stored record was preserved untouched.`,
    };
  }
  return { ok: true };
}

export function canRestoreStudyPersistence(
  study: Study,
  saved: StudyPersistenceData,
  allStudies: Study[] = [study],
): boolean {
  return evaluateStudyPersistenceRestoration(study, saved, allStudies).ok;
}

export function groupStateForPersistence(
  studies: Study[],
  measurements: StoredMeasurement[],
  keyImages: KeyImage[],
  segments: SegmentRecord[],
  registrations: RegistrationRecord[],
): StudyPersistenceData[] {
  const geometryByImageId = new Map<string, ParsedDicom['geometry']>();
  const studyMap = new Map<string, Study>();
  for (const study of studies) {
    studyMap.set(study.studyInstanceUID, study);
    for (const series of study.series) {
      for (const img of series.images) {
        geometryByImageId.set(img.imageId, img.geometry);
      }
    }
  }
  const uids = new Set<string>();
  for (const s of studies) uids.add(s.studyInstanceUID);
  for (const m of measurements) uids.add(m.studyInstanceUID);
  for (const k of keyImages) uids.add(k.studyInstanceUID);
  for (const s of segments) uids.add(s.studyInstanceUID);
  for (const r of registrations) uids.add(r.studyInstanceUID);
  return [...uids].map((uid) => {
    const record = emptyStudyData(uid);
    const key = patientKeyForStudy(studyMap.get(uid));
    if (key) record.patientIdentityKey = key;
    record.measurements = measurements
      .filter((m) => m.studyInstanceUID === uid)
      .map((m) => toPersistedMeasurement(m, geometryByImageId.get(m.imageId) ?? null));
    record.keyImages = keyImages.filter((k) => k.studyInstanceUID === uid);
    record.segments = segments
      .filter((s) => s.studyInstanceUID === uid)
      .map((s) => toPersistedSegment(s));
    record.registrations = registrations
      .filter((r) => r.studyInstanceUID === uid)
      .map((r) => toPersistedRegistration(r));
    record.updatedAt = new Date().toISOString();
    return record;
  });
}

export function formatStudyLabel(studies: Study[], studyUID: string | null): string {
  if (!studyUID) return '';
  const study = studies.find((s) => s.studyInstanceUID === studyUID);
  return [
    study?.patientName ?? 'Unknown patient',
    study?.patientID,
    study?.studyDate,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function triggerFileDownload(
  filename: string,
  data: BlobPart,
  mimeType: string,
): void {
  const blob = new Blob([data], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export { MISSING_STUDY_UID };
