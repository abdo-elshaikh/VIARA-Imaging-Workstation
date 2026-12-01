/**
 * dicomdir.ts — DICOMDIR (Media Storage Directory Storage, 1.2.840.10008.1.3.10)
 * parser and batch file matcher.
 *
 * Pure module: no Cornerstone imports, no DOM.
 * Parses DirectoryRecordSequence (0004,1220) records (PATIENT, STUDY, SERIES,
 * IMAGE) and resolves ReferencedFileID (0004,1500) components against imported
 * File objects (webkitRelativePath / path / name).
 */
import * as dicomParser from 'dicom-parser';

export const DICOMDIR_SOP_CLASS_UID = '1.2.840.10008.1.3.10';

export interface DicomDirImageEntry {
  patientID?: string;
  patientName?: string;
  studyInstanceUID?: string;
  studyDescription?: string;
  seriesInstanceUID?: string;
  seriesDescription?: string;
  modality?: string;
  sopInstanceUID?: string;
  referencedFileId: string;
}

export interface DicomDirSummary {
  patientCount: number;
  studyCount: number;
  seriesCount: number;
  images: DicomDirImageEntry[];
}

export interface DicomDirResolution {
  matchedFiles: File[];
  missingFileIds: string[];
  summary: DicomDirSummary;
}

export function isDicomDirDataSet(dataSet: dicomParser.DataSet): boolean {
  const sopClass =
    dataSet.string('x00020002')?.trim() ||
    dataSet.string('x00080016')?.trim();
  if (sopClass === DICOMDIR_SOP_CLASS_UID) return true;
  return Boolean(dataSet.elements['x00041220']);
}

export function isDicomDirFileName(name: string): boolean {
  const base = name.replace(/\\/g, '/').split('/').pop() ?? name;
  return base.toUpperCase() === 'DICOMDIR';
}

function normalizeFileId(raw: string | undefined): string {
  if (!raw) return '';
  // DICOM ReferencedFileID (0004,1500) uses backslash-delimited multi-values
  // in dicom-parser string(), e.g. "DICOM\PAT001\STU001\IM0001".
  return raw
    .split(/[\\/]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .join('/');
}

/**
 * Parse a DICOMDIR byte array into structured PATIENT/STUDY/SERIES/IMAGE
 * references. Preserves hierarchical context as DirectoryRecordSequence
 * items are traversed in order.
 */
export function parseDicomDir(byteArray: Uint8Array): DicomDirSummary {
  const dataSet = dicomParser.parseDicom(byteArray);
  if (!isDicomDirDataSet(dataSet)) {
    throw new Error('File is not a DICOMDIR (missing Media Storage Directory SOP Class or DirectoryRecordSequence 0004,1220).');
  }
  const seq = dataSet.elements['x00041220'];
  const items = Array.isArray(seq?.items) ? seq.items : [];
  let currentPatientID: string | undefined;
  let currentPatientName: string | undefined;
  let currentStudyUID: string | undefined;
  let currentStudyDesc: string | undefined;
  let currentSeriesUID: string | undefined;
  let currentSeriesDesc: string | undefined;
  let currentModality: string | undefined;

  const patients = new Set<string>();
  const studies = new Set<string>();
  const series = new Set<string>();
  const images: DicomDirImageEntry[] = [];

  for (const item of items) {
    const rec = item.dataSet;
    if (!rec) continue;
    const recType = rec.string('x00041430')?.trim().toUpperCase();
    if (recType === 'PATIENT') {
      currentPatientID = rec.string('x00100020')?.trim() || undefined;
      currentPatientName = rec.string('x00100010')?.trim() || undefined;
      if (currentPatientID || currentPatientName) {
        patients.add(currentPatientID ?? currentPatientName!);
      }
      currentStudyUID = undefined;
      currentSeriesUID = undefined;
    } else if (recType === 'STUDY') {
      currentStudyUID = rec.string('x0020000d')?.trim() || undefined;
      currentStudyDesc = rec.string('x00081030')?.trim() || undefined;
      if (currentStudyUID) studies.add(currentStudyUID);
      currentSeriesUID = undefined;
    } else if (recType === 'SERIES') {
      currentSeriesUID = rec.string('x0020000e')?.trim() || undefined;
      currentSeriesDesc = rec.string('x0008103e')?.trim() || undefined;
      currentModality = rec.string('x00080060')?.trim() || undefined;
      if (currentSeriesUID) series.add(currentSeriesUID);
    } else if (recType === 'IMAGE') {
      const referencedFileId = normalizeFileId(rec.string('x00041500'));
      const sopInstanceUID =
        rec.string('x00041511')?.trim() ||
        rec.string('x00080018')?.trim() ||
        undefined;
      if (referencedFileId) {
        images.push({
          patientID: currentPatientID,
          patientName: currentPatientName,
          studyInstanceUID: currentStudyUID,
          studyDescription: currentStudyDesc,
          seriesInstanceUID: currentSeriesUID,
          seriesDescription: currentSeriesDesc,
          modality: currentModality,
          sopInstanceUID,
          referencedFileId,
        });
      }
    }
  }

  return {
    patientCount: patients.size,
    studyCount: studies.size,
    seriesCount: series.size,
    images,
  };
}

function fileLookupKeys(file: File): string[] {
  const keys: string[] = [];
  const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
  if (rel) {
    const norm = rel.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
    keys.push(norm);
    // Strip top-level folder prefix (common for folder pickers: "<root>/DICOM/IM1").
    const slash = norm.indexOf('/');
    if (slash >= 0) keys.push(norm.slice(slash + 1));
  }
  keys.push(file.name.replace(/\\/g, '/').toLowerCase());
  return keys;
}

/**
 * Match DICOMDIR image entries against a batch of local Files.
 * Uses relative path match first, then suffix / basename match.
 */
export function resolveDicomDirFiles(
  summary: DicomDirSummary,
  candidateFiles: readonly File[],
): DicomDirResolution {
  const byPath = new Map<string, File>();
  const byBasename = new Map<string, File[]>();
  for (const f of candidateFiles) {
    if (isDicomDirFileName(f.name)) continue;
    for (const k of fileLookupKeys(f)) {
      if (!byPath.has(k)) byPath.set(k, f);
    }
    const base = f.name.toLowerCase();
    const list = byBasename.get(base) ?? [];
    list.push(f);
    byBasename.set(base, list);
  }

  const matchedFiles: File[] = [];
  const seen = new Set<File>();
  const missingFileIds: string[] = [];

  for (const entry of summary.images) {
    const normRef = entry.referencedFileId.toLowerCase();
    let found = byPath.get(normRef);
    if (!found) {
      // Suffix match across webkitRelativePath entries.
      for (const [k, f] of byPath.entries()) {
        if (k.endsWith(`/${normRef}`) || k === normRef) {
          found = f;
          break;
        }
      }
    }
    if (!found) {
      const refBase = normRef.split('/').pop() ?? normRef;
      const baseMatches = byBasename.get(refBase);
      if (baseMatches && baseMatches.length === 1) {
        found = baseMatches[0];
      }
    }
    if (found) {
      if (!seen.has(found)) {
        seen.add(found);
        matchedFiles.push(found);
      }
    } else {
      missingFileIds.push(entry.referencedFileId);
    }
  }

  return { matchedFiles, missingFileIds, summary };
}
