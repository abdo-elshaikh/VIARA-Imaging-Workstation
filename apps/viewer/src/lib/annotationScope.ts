/**
 * annotationScope.ts — strict fail-closed identity & reference gate for
 * restoring persisted annotations, key images, segments, and registrations.
 *
 * Missing identity is never treated as matching identity; StudyInstanceUID
 * alone never substitutes for verified patient ownership. Every referenced
 * measurement, key image, segment, and registration is validated before any
 * state mutation so a mixed batch is rejected wholesale.
 */

import type { Study } from './dicom';
import { verifyNoMixing } from './isolation';
import { qualifiedPatientKey } from './patientIdentity';
import type { StudyPersistenceData } from './persistence';

export function canRestoreAnnotations(
  record: StudyPersistenceData,
  studies: Study[],
): boolean {
  if (!record.patientIdentityKey) return false;
  const study = studies.find((item) => item.studyInstanceUID === record.studyInstanceUID);
  if (!study) return false;

  const studyKey = qualifiedPatientKey(study);
  if (!studyKey || studyKey !== record.patientIdentityKey) return false;

  const allImages = study.series.flatMap((series) => series.images);
  // Whenever images are loaded on the study, every image must agree on the
  // verified qualified identity (abstract Study stubs without images still
  // must carry study-level qualifiedPatientKey, while evaluateStudyPersistenceRestoration
  // requires at least one loaded image before App restoration).
  for (const img of allImages) {
    if (qualifiedPatientKey(img) !== record.patientIdentityKey) return false;
  }

  // Every measurement and key image must belong to this study and an owned series/SOP.
  for (const m of record.measurements) {
    if (m.studyInstanceUID !== record.studyInstanceUID) return false;
  }
  for (const k of record.keyImages) {
    if (k.studyInstanceUID !== record.studyInstanceUID) return false;
  }

  if (!verifyNoMixing(studies, [...record.measurements, ...record.keyImages]).ok) return false;

  const ownsSeries = (item: Study, uid: string) =>
    item.series.some((series) => series.seriesInstanceUID === uid);

  return (
    record.segments.every(
      (segment) =>
        segment.studyInstanceUID === record.studyInstanceUID &&
        ownsSeries(study, segment.seriesInstanceUID),
    ) &&
    record.registrations.every((registration) => {
      if (
        registration.studyInstanceUID !== record.studyInstanceUID ||
        registration.sourceStudyUID !== record.studyInstanceUID
      ) {
        return false;
      }
      const target = studies.find(
        (item) => item.studyInstanceUID === registration.targetStudyUID,
      );
      if (!target) return false;
      const targetKey = qualifiedPatientKey(target);
      const targetImages = target.series.flatMap((s) => s.images);
      if (
        !targetKey ||
        targetKey !== record.patientIdentityKey ||
        targetImages.length === 0 ||
        targetImages.some((img) => qualifiedPatientKey(img) !== record.patientIdentityKey)
      ) {
        return false;
      }
      return (
        ownsSeries(study, registration.sourceSeriesUID) &&
        ownsSeries(target, registration.targetSeriesUID)
      );
    })
  );
}
