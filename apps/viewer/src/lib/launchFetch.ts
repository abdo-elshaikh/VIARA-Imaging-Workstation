/**
 * launchFetch.ts — load a launched study over DICOMweb (Three-mode
 * phase, M4).
 *
 * Why this exists: the Patient Viewer has no file import and no
 * DICOMweb settings panel (both refused by the mode guard), so a
 * patient launch could never show images — the shell, scope gate and
 * guards were verified, but there was no image path at all. This
 * module is that path: given the launched study UID and a DICOMweb
 * base URL (from a stored setting or runtime config — never from
 * patient input), it lists the study's series, lists each series'
 * instances, fetches every instance with WADO-RS, and returns them as
 * `File` objects for the viewer's existing `importFiles` pipeline
 * (which still applies launch-scope partitioning, geometry sorting
 * and the LRU accounting). The bearer token is resolved by the
 * DICOMweb client itself from sessionStorage — the launch token
 * first whenever a launch is active, else the settings token
 * (B-14) — and is never read, logged, or rendered here.
 *
 * Scope: patient launches ONLY (App gates on mode === 'patient' and a
 * single-study scope). Web launches keep the existing manual-import
 * behaviour. Failures throw (typed DicomWebError from the client, or
 * a plain Error for the safety cap) — the caller shows them, never a
 * silent empty viewer.
 *
 * Safety cap: a study with more than LAUNCH_FETCH_MAX_INSTANCES
 * instances is refused outright, so a bad/large launch cannot
 * trigger an unbounded fetch loop in a patient's browser.
 */

import {
  fetchInstance,
  listInstances,
  listSeries,
  resolveDicomWebToken,
  type DicomWebOptions,
} from './dicomweb';

/** Safety cap: refuse to fetch a study with more instances than this. */
export const LAUNCH_FETCH_MAX_INSTANCES = 2000;

export interface FetchStudyFilesInput {
  /** DICOMweb base URL (QIDO/WADO-RS root). Never patient-supplied. */
  baseUrl: string;
  /** Bearer token; undefined lets the client resolve it from sessionStorage. */
  token?: string;
  /** The single launched study UID. */
  studyInstanceUID: string;
  /** Client options (timeout, injectable fetch for tests). */
  options?: DicomWebOptions;
}

/**
 * Fetch every instance of one study as `File` objects, in server
 * order (series order, then instance order). The files are named
 * `<SOPInstanceUID>.dcm` — importFiles groups by UID, never by
 * filename, so the name is only a label.
 */
export async function fetchStudyFiles(input: FetchStudyFilesInput): Promise<File[]> {
  const { baseUrl, token, studyInstanceUID, options = {} } = input;
  if (!studyInstanceUID) {
    throw new Error('fetchStudyFiles requires a StudyInstanceUID.');
  }
  // REMEDIATION (B-14, found by the scoped-mock remediation check):
  // an explicit token wins; otherwise the token is resolved from
  // sessionStorage — launch token first when a launch is active, else
  // the settings token. The documented contract ("undefined lets the
  // client resolve it from sessionStorage") was NEVER honoured: the
  // token travelled as `undefined` all the way to fetchDicomWeb,
  // which sends no Authorization header at all — so the patient
  // auto-fetch was anonymous and any auth-enforcing gateway (the
  // real VIARA gateway returns 401 without a token) rejected it.
  // The unscoped mock hid this: it serves without auth, which is why
  // modes-check M-g passed. Resolving here also feeds the resolved
  // token to fetchDicomWeb's stored-launch-token expiry pre-check.
  const resolvedToken = resolveDicomWebToken(token);
  const series = await listSeries(baseUrl, resolvedToken, studyInstanceUID, options);
  const files: File[] = [];
  let total = 0;
  for (const s of series) {
    const instances = await listInstances(
      baseUrl,
      resolvedToken,
      studyInstanceUID,
      s.seriesInstanceUID,
      options,
    );
    total += instances.length;
    if (total > LAUNCH_FETCH_MAX_INSTANCES) {
      throw new Error(
        `Study has more than ${LAUNCH_FETCH_MAX_INSTANCES} instances; refusing to fetch it in one launch.`,
      );
    }
    for (const inst of instances) {
      const buf = await fetchInstance(
        baseUrl,
        resolvedToken,
        studyInstanceUID,
        s.seriesInstanceUID,
        inst.sopInstanceUID,
        options,
      );
      // Copy into a fresh ArrayBuffer: TS 5.9's DOM lib types
      // Uint8Array<ArrayBufferLike> as not assignable to BlobPart.
      const copy = new ArrayBuffer(buf.byteLength);
      new Uint8Array(copy).set(new Uint8Array(buf));
      files.push(new File([copy], `${inst.sopInstanceUID}.dcm`));
    }
  }
  return files;
}
