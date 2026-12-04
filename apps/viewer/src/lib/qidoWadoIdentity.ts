/**
 * qidoWadoIdentity.ts — fail-closed cross-check between a selected QIDO-RS
 * study (and optional series/SOP/launch expectations) and the actual DICOM
 * objects retrieved via WADO-RS (F-008).
 *
 * Missing identity evidence never counts as a match. Every instance must
 * verify before entering application state, image cache, or persistence.
 */

import type { ParsedDicom } from './dicom';
import type { DicomWebStudy } from './dicomweb';
import { isStudyInScope, type LaunchRequest } from './launch';
import {
  authorityKey,
  qualifiedPatientKey,
  type PatientAuthority,
} from './patientIdentity';

export interface QidoWadoIdentityOptions {
  expectedSeriesUIDs?: ReadonlySet<string>;
  expectedSopUIDs?: ReadonlySet<string>;
  launch?: LaunchRequest | null;
}

export interface QidoWadoIdentityResult {
  ok: boolean;
  problems: string[];
  verifiedPatientKey?: string;
}

function effectiveAuthority(
  issuer: string | undefined,
  authority: PatientAuthority | undefined,
): PatientAuthority | undefined {
  if (authority) return authority;
  const trimmed = issuer?.trim();
  return trimmed ? { issuer: trimmed } : undefined;
}

export function verifyQidoWadoIdentity(
  expected: DicomWebStudy,
  parsed: readonly ParsedDicom[],
  options: QidoWadoIdentityOptions = {},
): QidoWadoIdentityResult {
  const problems: string[] = [];

  if (parsed.length === 0) {
    return {
      ok: false,
      problems: [`Study ${expected.studyInstanceUID} returned 0 valid DICOM instances.`],
    };
  }

  if (options.launch && !isStudyInScope(options.launch, expected.studyInstanceUID)) {
    problems.push(
      `Study ${expected.studyInstanceUID} is outside the authorized VIARA launch scope.`,
    );
  }

  const expectedPid = expected.patientID?.trim() ?? '';
  if (!expectedPid) {
    problems.push(
      `QIDO-RS study ${expected.studyInstanceUID} has no PatientID — cannot verify retrieved patient identity (fail closed).`,
    );
  }

  const expectedAuth = effectiveAuthority(expected.issuerOfPatientID, expected.patientAuthority);
  const expectedAuthKey = authorityKey(expectedAuth);
  if (!expectedAuthKey) {
    problems.push(
      `QIDO-RS study ${expected.studyInstanceUID} has missing or invalid assigning authority (IssuerOfPatientID / qualifiers) — cannot verify retrieved patient identity (fail closed).`,
    );
  }

  const expectedPatientKey =
    expectedPid && expectedAuthKey
      ? qualifiedPatientKey({ patientID: expectedPid, patientAuthority: expectedAuth })
      : null;

  const seenSopCounts = new Map<string, number>();

  for (let i = 0; i < parsed.length; i++) {
    const img = parsed[i]!;
    const label = img.file?.name || `instance[${i}]`;

    if (!img.studyInstanceUID || img.studyInstanceUID !== expected.studyInstanceUID) {
      problems.push(
        `Retrieved ${label} carries StudyInstanceUID "${img.studyInstanceUID ?? '(missing)'}" instead of selected "${expected.studyInstanceUID}".`,
      );
    }

    if (options.launch && (!img.studyInstanceUID || !isStudyInScope(options.launch, img.studyInstanceUID))) {
      problems.push(
        `Retrieved ${label} (StudyInstanceUID "${img.studyInstanceUID ?? '(missing)'}") violates launch scope.`,
      );
    }

    if (
      options.expectedSeriesUIDs &&
      (!img.seriesInstanceUID || !options.expectedSeriesUIDs.has(img.seriesInstanceUID))
    ) {
      problems.push(
        `Retrieved ${label} carries unexpected SeriesInstanceUID "${img.seriesInstanceUID ?? '(missing)'}".`,
      );
    }

    if (
      options.expectedSopUIDs &&
      (!img.sopInstanceUID || !options.expectedSopUIDs.has(img.sopInstanceUID))
    ) {
      problems.push(
        `Retrieved ${label} carries unexpected SOPInstanceUID "${img.sopInstanceUID ?? '(missing)'}".`,
      );
    }

    if (img.sopInstanceUID) {
      const frameSuffix = img.frameNumber ? `#${img.frameNumber}` : '';
      const key = `${img.sopInstanceUID}${frameSuffix}`;
      seenSopCounts.set(key, (seenSopCounts.get(key) ?? 0) + 1);
    }

    const actualPid = img.patientID?.trim() ?? '';
    if (!actualPid) {
      problems.push(
        `Retrieved ${label} is missing PatientID (expected "${expectedPid || '(unknown)'}").`,
      );
    } else if (expectedPid && actualPid !== expectedPid) {
      problems.push(
        `PatientID mismatch on ${label}: expected "${expectedPid}", retrieved "${actualPid}".`,
      );
    }

    const actualAuth = effectiveAuthority(img.issuerOfPatientID, img.patientAuthority);
    const actualAuthKey = authorityKey(actualAuth);
    if (!actualAuthKey) {
      problems.push(
        `Retrieved ${label} has missing or invalid assigning authority (IssuerOfPatientID / qualifiers).`,
      );
    } else if (expectedAuthKey && actualAuthKey !== expectedAuthKey) {
      problems.push(
        `Assigning authority mismatch on ${label}: expected ${expectedAuthKey}, retrieved ${actualAuthKey}.`,
      );
    }
  }

  for (const [sopKey, count] of seenSopCounts) {
    if (count > 1) {
      problems.push(
        `Duplicate SOPInstanceUID ${sopKey} (${count} copies) returned in retrieved WADO-RS batch.`,
      );
    }
  }

  return {
    ok: problems.length === 0,
    problems,
    ...(problems.length === 0 && expectedPatientKey ? { verifiedPatientKey: expectedPatientKey } : {}),
  };
}
