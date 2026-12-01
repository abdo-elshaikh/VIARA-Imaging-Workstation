/**
 * annotationScope.ts — identity/reference gate for restoring persisted
 * annotations after a study or patient switch.
 *
 * Extracted from App.tsx so the policy is unit-testable without mounting the
 * application. It is intentionally strict: a record is restorable only when
 * the currently open study still carries the same qualified patient identity,
 * every referenced image still belongs to that study, and no measurement/key
 * image mixes patients. A file imported after switching to another patient is
 * refused wholesale by the caller when this returns false.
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
  if (!study || qualifiedPatientKey(study) !== record.patientIdentityKey) return false;
  if (!verifyNoMixing(studies, [...record.measurements, ...record.keyImages]).ok) return false;
  const ownsSeries = (item: Study, uid: string) =>
    item.series.some((series) => series.seriesInstanceUID === uid);
  return record.segments.every((segment) => ownsSeries(study, segment.seriesInstanceUID)) &&
    record.registrations.every((registration) => {
      const source = studies.find((item) => item.studyInstanceUID === registration.sourceStudyUID);
      const target = studies.find((item) => item.studyInstanceUID === registration.targetStudyUID);
      return source === study && Boolean(target && qualifiedPatientKey(target) === record.patientIdentityKey &&
        ownsSeries(study, registration.sourceSeriesUID) && ownsSeries(target, registration.targetSeriesUID));
    });
}
