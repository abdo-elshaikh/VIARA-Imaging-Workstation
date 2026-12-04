/**
 * isolation.ts — patient / study isolation checks (Milestone B6).
 *
 * Pure functions. Identity is ALWAYS by UID — never by patient name.
 * Two studies sharing a PatientName (e.g. "Ahmed^Mohamed") but with
 * different PatientIDs are distinct patients/studies and must never be
 * merged, cross-selected, or have measurements / images moved between
 * them. Problem strings name the offending UID, never a patient name.
 */

import type { ParsedDicom, Study } from './dicom';
import { MISSING_SERIES_UID, MISSING_STUDY_UID } from './dicom';
import { authorityKey, type PatientAuthority } from './patientIdentity';

/**
 * A measurement / annotation reference, as the App (and later the
 * measurement engine) must carry it: study + series + SOP UIDs, so a
 * measurement can always be checked against the study it claims to
 * belong to. The Viewport's in-memory distance measurements currently
 * carry only an imageId; when they are lifted to App state they must
 * be converted to this shape (study/series/SOP from the image) before
 * they are persisted or checked here.
 */
export interface MeasurementRef {
  id?: string | number;
  studyInstanceUID?: string;
  seriesInstanceUID?: string;
  sopInstanceUID?: string;
}

export interface IsolationCheck {
  ok: boolean;
  problems: string[];
}

/**
 * Verify that no image, series, SOP instance, or measurement is mixed
 * between studies. Checks:
 * 1. Every image's studyInstanceUID equals its parent study's UID, and
 *    its seriesInstanceUID equals its parent series' UID.
 * 2. Every series belongs to exactly one study (same Series UID in two
 *    studies is a problem).
 * 3. No SOP Instance UID appears in two different studies.
 * 4. No measurement references a SOP UID that does not belong to its
 *    declared study/series (or a SOP UID that is not present at all),
 *    and no measurement declares a study UID that is not loaded.
 * 5. No duplicate Study object for the same StudyInstanceUID (files for
 *    one study must merge into ONE study — see groupIntoStudies).
 * 6. B-13/PID-04 backstop: every image in one study (and the study's own
 *    PatientID) carries the SAME PatientID. A study mixing two PatientIDs
 *    is refused even if it got past the import gate (`checkImportBatch`
 *    in dicom.ts) — the gate is the primary defence, this is the
 *    last-resort check on the merged result. A missing PatientID is not
 *    a conflict (missing data is not conflicting data).
 *    A2-06: the same rule applies to IssuerOfPatientID — one study,
 *    one (PatientID, Issuer) identity. The same PatientID under two
 *    different issuers in one study is a mixing problem naming both
 *    issuers; a missing issuer on either side is not a conflict.
 *
 * Problems name the offending UID. Patient names are never used as keys
 * and never appear in problems.
 */
export function verifyNoMixing(
  studies: Study[],
  measurements: readonly MeasurementRef[] = [],
): IsolationCheck {
  const problems: string[] = [];

  const sopToStudy = new Map<string, string>();
  const sopToSeries = new Map<string, string>();
  const seriesToStudy = new Map<string, string>();
  const studyUIDs = new Set<string>();

  for (const study of studies) {
    if (studyUIDs.has(study.studyInstanceUID)) {
      problems.push(
        `Duplicate study entry for StudyInstanceUID ${study.studyInstanceUID} — files for one study must merge into a single study.`,
      );
    }
    studyUIDs.add(study.studyInstanceUID);

    // B-13/PID-04 backstop (check 6): one study, one PatientID. The
    // study-level ID and every image-level ID must agree; a missing
    // ID on either side is not a conflict.
    const studyPatientIDs = new Set<string>();
    if (study.patientID) studyPatientIDs.add(study.patientID);
    for (const series of study.series) {
      for (const img of series.images) {
        if (img.patientID) studyPatientIDs.add(img.patientID);
      }
    }
    if (studyPatientIDs.size > 1) {
      problems.push(
        `Study ${study.studyInstanceUID} mixes PatientIDs ${[...studyPatientIDs].join(' and ')} — files for one study must carry a single PatientID.`,
      );
    }
    // A2-06: one study, one (PatientID, AssigningAuthority) identity.
    // The same PatientID under two different authorities in one study is
    // mixing — the problem names both authorities. A missing authority on
    // either side is not a conflict (viewing an SC slice without issuer).
    const authoritiesByPatient = new Map<string, Set<string>>();
    const noteAuthority = (
      pid: string | undefined,
      issuer: string | undefined,
      patientAuthority: PatientAuthority | undefined,
    ): void => {
      if (!pid) return;
      const auth = patientAuthority ?? (issuer ? { issuer } : undefined);
      if (!auth) return;
      const key = authorityKey(auth);
      if (!key) {
        let set = authoritiesByPatient.get(pid);
        if (!set) {
          set = new Set<string>();
          authoritiesByPatient.set(pid, set);
        }
        set.add(`invalid:${issuer ?? ''}`);
        return;
      }
      const label = issuer?.trim() || auth.universalID?.trim() || key;
      let set = authoritiesByPatient.get(pid);
      if (!set) {
        set = new Set<string>();
        authoritiesByPatient.set(pid, set);
      }
      set.add(`${label}|${key}`);
    };
    noteAuthority(study.patientID, study.issuerOfPatientID, study.patientAuthority);
    for (const series of study.series) {
      for (const img of series.images) {
        noteAuthority(img.patientID, img.issuerOfPatientID, img.patientAuthority);
      }
    }
    for (const [pid, authorities] of authoritiesByPatient) {
      if (authorities.size > 1) {
        const labels = [...authorities].map((entry) => entry.split('|')[0]);
        problems.push(
          `Study ${study.studyInstanceUID} mixes IssuerOfPatientID / assigning authority values ${labels.join(' and ')} for PatientID ${pid} — the same PatientID under different authorities is a different patient.`,
        );
      }
    }

    for (const series of study.series) {
      const prevStudy = seriesToStudy.get(series.seriesInstanceUID);
      if (prevStudy !== undefined && prevStudy !== study.studyInstanceUID) {
        problems.push(
          `SeriesInstanceUID ${series.seriesInstanceUID} belongs to two studies: ${prevStudy} and ${study.studyInstanceUID}.`,
        );
      }
      seriesToStudy.set(series.seriesInstanceUID, study.studyInstanceUID);

      for (const img of series.images) {
        // B-13/PID-05 remediation: an image with no Study/Series UID
        // is filed under the explicit "missing UID" bucket by
        // groupIntoStudies — that is the bucket's UID, not mixing.
        const imgStudyUID = img.studyInstanceUID ?? MISSING_STUDY_UID;
        const imgSeriesUID = img.seriesInstanceUID ?? MISSING_SERIES_UID;
        if (imgStudyUID !== study.studyInstanceUID) {
          problems.push(
            `Image SOPInstanceUID ${img.sopInstanceUID ?? img.imageId} has studyInstanceUID ${img.studyInstanceUID ?? '(missing)'} but is filed under study ${study.studyInstanceUID}.`,
          );
        }
        if (imgSeriesUID !== series.seriesInstanceUID) {
          problems.push(
            `Image SOPInstanceUID ${img.sopInstanceUID ?? img.imageId} has seriesInstanceUID ${img.seriesInstanceUID ?? '(missing)'} but is filed under series ${series.seriesInstanceUID}.`,
          );
        }
        if (img.sopInstanceUID) {
          const prevSopStudy = sopToStudy.get(img.sopInstanceUID);
          if (prevSopStudy !== undefined && prevSopStudy !== study.studyInstanceUID) {
            problems.push(
              `SOPInstanceUID ${img.sopInstanceUID} appears in two studies: ${prevSopStudy} and ${study.studyInstanceUID}.`,
            );
          }
          sopToStudy.set(img.sopInstanceUID, study.studyInstanceUID);
          sopToSeries.set(img.sopInstanceUID, series.seriesInstanceUID);
        }
      }
    }
  }

  for (const m of measurements) {
    const label = m.id !== undefined ? `Measurement ${String(m.id)}` : 'Measurement';
    if (m.studyInstanceUID && !studyUIDs.has(m.studyInstanceUID)) {
      problems.push(
        `${label} references study ${m.studyInstanceUID}, which is not loaded.`,
      );
      continue;
    }
    if (m.sopInstanceUID) {
      const ownerStudy = sopToStudy.get(m.sopInstanceUID);
      if (ownerStudy === undefined) {
        problems.push(
          `${label} references SOPInstanceUID ${m.sopInstanceUID}, which is not present in any loaded study.`,
        );
      } else if (m.studyInstanceUID && ownerStudy !== m.studyInstanceUID) {
        problems.push(
          `${label} declares study ${m.studyInstanceUID} but references SOPInstanceUID ${m.sopInstanceUID}, which belongs to study ${ownerStudy}.`,
        );
      } else if (
        m.seriesInstanceUID &&
        sopToSeries.get(m.sopInstanceUID) !== m.seriesInstanceUID
      ) {
        problems.push(
          `${label} declares series ${m.seriesInstanceUID} but references SOPInstanceUID ${m.sopInstanceUID}, which belongs to series ${sopToSeries.get(m.sopInstanceUID)}.`,
        );
      }
    }
  }

  return { ok: problems.length === 0, problems };
}

/**
 * Find a study by PatientID — exact match only, never by name.
 * Two studies sharing a PatientName remain distinct; looking a patient
 * up by name is not supported (returns undefined for a name passed as
 * the ID — a name is not an ID). An empty / missing PatientID matches
 * nothing.
 */
export function findStudyByPatientId(
  studies: Study[],
  patientID: string | undefined,
): Study | undefined {
  if (!patientID) return undefined;
  return studies.find((s) => s.patientID === patientID);
}

/** All images of a study, flattened (helper for cleanup / audit callers). */
export function allImagesOfStudy(study: Study): ParsedDicom[] {
  return study.series.flatMap((s) => s.images);
}
