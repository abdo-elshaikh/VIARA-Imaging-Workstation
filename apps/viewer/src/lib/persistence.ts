/**
 * persistence.ts — Milestone C1: persistence of measurements, text
 * annotations and key images, per study.
 *
 * COORDINATES — what is stored, and what is never stored:
 * Coordinates are stored in IMAGE pixel space (row/col in the DICOM
 * image matrix, zero-based, pixel-centre convention — the same
 * coordinates `measurements.ts` / `geometry.ts` use). Image pixel
 * coordinates are stable across page reloads and across zoom / pan /
 * rotate / flip, because they describe a position in the image, not
 * on the screen. SCREEN / canvas pixel coordinates are NEVER stored.
 * The patient-space position of any stored point is recoverable at
 * any time with `pixelToPatient(geometry, point)`; when geometry is
 * available at save time, `measurementPatientPoints` also snapshots
 * those patient-space (LPS, mm) coordinates into the record so the
 * exported JSON carries them explicitly. The pixel coordinates stay
 * authoritative for rendering (patient coordinates alone cannot be
 * mapped back to pixels when the image is uncalibrated / geometry is
 * missing).
 *
 * STORAGE CHOICE — IndexedDB (preferred) with a localStorage fallback:
 * IndexedDB is preferred because it is asynchronous (no main-thread
 * blocking on large annotation sets), stores structured values
 * without JSON string size pressure, and is not subject to the ~5 MB
 * synchronous localStorage quota that a study with many measurements
 * could approach. localStorage is used only when IndexedDB is
 * unavailable (private-browsing restrictions, disabled storage) or
 * throws on open/write — the fallback is recorded on the store
 * (`backend` field) so the UI can report honestly which one is in
 * use. Both backends hold the same schema, so switching backends
 * does not change the data. The storage layer is injectable
 * (`createPersistenceStore(adapter?)`) so unit tests run against an
 * in-memory adapter with no browser globals.
 *
 * SCHEMA — one record per study, keyed by StudyInstanceUID:
 *   { version: 1, studyInstanceUID, measurements: [...], keyImages: [...],
 *     segments: [...], registrations: [...], updatedAt }
 * Milestone E added `segments` / `registrations` additively (version
 * stays 1): old records without those fields still load, with both
 * defaulting to [] — see validateStudyData.
 * Each measurement record carries `calibrated: boolean` and
 * `unit: 'mm' | 'px'` explicitly — calibrated === true iff unit is
 * 'mm'; uncalibrated records keep their pixel values only and never
 * gain a fabricated mm value on round-trip.
 *
 * EXPORT / IMPORT — `exportToJson` serialises the whole store to a
 * versioned JSON document; `importFromJson` validates the schema
 * version and every UID before accepting anything and throws a
 * `PersistenceError` naming the problem on malformed input. It never
 * silently drops records: a file that fails validation is rejected
 * wholesale.
 *
 * Pure functions only in this module except the storage adapters
 * (which are the only I/O). No Cornerstone imports, no DOM access at
 * module scope.
 */

import { MISSING_SERIES_UID, MISSING_STUDY_UID } from './dicom';
import { pixelToPatient, type ImageGeometry, type PixelCoord, type Vec3 } from './geometry';
import type { SegmentStats, SegmentStatsWithGeometry } from './segmentation';
import type { RigidTransform } from './registration';
import type { StoredMeasurement } from '../components/Viewport';

export const PERSISTENCE_SCHEMA_VERSION = 1;

/**
 * SHARED KEY SPACE — the storage adapter holds more than study
 * records: the audit log (C4, lib/audit.ts) lives under a key in this
 * namespace (`viara.audit.log`). Study keys are DICOM UIDs (digits
 * and dots) or the `__missing-...__` sentinel — none starts with
 * `viara.` — so `loadAll()` skips `viara.*` keys (see below) instead
 * of trying to deserialise them as study records. The prefix is the
 * single source of truth for that namespace; audit.ts builds its key
 * from it. Never store a study record under a `viara.*` key.
 */
export const NON_STUDY_KEY_PREFIX = 'viara.';

/** Display unit of a persisted measurement: 'mm' iff calibrated. */
export type PersistedUnit = 'mm' | 'px';

/**
 * A bookmarked frame. The bookmark identifies the frame by
 * study/series/SOP UID + frameNumber (stable across reloads); the
 * session-only `imageId` (wadouri file id) is kept only as a hint
 * and is never required to resolve the bookmark.
 */
export interface KeyImage {
  id: string;
  studyInstanceUID: string;
  seriesInstanceUID: string;
  sopInstanceUID: string;
  frameNumber: number;
  /** Session-only Cornerstone imageId; a hint only, may be absent/stale. */
  imageId?: string;
  label?: string;
  createdAt: string;
}

/** A stored measurement plus its explicit unit (see module header). */
export type PersistedMeasurement = StoredMeasurement & {
  unit: PersistedUnit;
  /**
   * Patient-space (LPS, mm) snapshot of the measurement's anchor
   * points, in the same order as the measurement's own points
   * (distance: [p1, p2]; angle: [vertex, p1, p2]; ROI: [center];
   * point/text: [point]). Present only when geometry was available
   * at save time; pixel coordinates stay authoritative.
   */
  patientPoints?: Vec3[];
  savedAt: string;
};

/** Everything persisted for one study. */
export interface StudyPersistenceData {
  version: number;
  studyInstanceUID: string;
  /** Optional qualified patient identity key (V8-01 / annotationScope). */
  patientIdentityKey?: string;
  measurements: PersistedMeasurement[];
  keyImages: KeyImage[];
  /**
   * Milestone E (additive, schema version stays 1): segments and
   * registrations. OPTIONAL on read — a v1 record written before
   * Milestone E has neither field and loads with both defaulting to
   * [] (see validateStudyData). Always present on write.
   */
  segments: PersistedSegment[];
  registrations: PersistedRegistration[];
  updatedAt: string;
}

/**
 * Milestone E — a live segment: a binary mask over a validated
 * volume (contract indexing from lib/segmentation.ts:
 * (slice * rows + row) * cols + col), plus display + provenance.
 * The mask lives in App state as a Uint8Array; only the RLE string
 * (PersistedSegment) is ever written to storage / JSON.
 */
export interface SegmentRecord {
  id: string;
  studyInstanceUID: string;
  seriesInstanceUID: string;
  name: string;
  /** CSS colour used for the overlay. */
  color: string;
  visible: boolean;
  /** Overlay opacity 0–1. */
  opacity: number;
  method: 'threshold' | 'region-grow' | 'brush' | 'empty';
  lower: number;
  upper: number;
  mask: Uint8Array;
  rows: number;
  columns: number;
  slices: number;
  stats: SegmentStats;
  createdAt: string;
}

/** A segment as stored: mask as a run-length encoded string. */
export interface PersistedSegment {
  id: string;
  studyInstanceUID: string;
  seriesInstanceUID: string;
  name: string;
  color: string;
  visible: boolean;
  opacity: number;
  method: 'threshold' | 'region-grow' | 'brush' | 'empty';
  lower: number;
  upper: number;
  rows: number;
  columns: number;
  slices: number;
  /** Mask encoding — currently only 'rle' (see encodeMaskRLE). */
  maskEncoding: 'rle';
  /** RLE mask string (encodeMaskRLE / decodeMaskRLE below). */
  mask: string;
  stats: SegmentStats;
  createdAt: string;
}

/**
 * Milestone E — a live rigid registration between two series:
 * landmark pairs (patient-space mm, LPS) plus the fitted transform
 * (null until computed — a failed / not-yet-computed registration
 * never carries a stale transform) and the Frame of Reference
 * check that was in force when it was computed.
 */
export interface RegistrationRecord {
  id: string;
  studyInstanceUID: string;
  sourceStudyUID: string;
  sourceSeriesUID: string;
  targetStudyUID: string;
  targetSeriesUID: string;
  sourceFrameOfReferenceUID: string | null;
  targetFrameOfReferenceUID: string | null;
  /** Result of checkFrameOfReference at compute time (null until computed). */
  frameOfReferenceMatched: boolean | null;
  landmarks: { source: Vec3; target: Vec3 }[];
  transform: RigidTransform | null;
  /** Explicit error when computation was refused / failed; null otherwise. */
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

/** A registration as stored (plain JSON; transform is plain data). */
export type PersistedRegistration = Omit<RegistrationRecord, 'transform'> & {
  transform: RigidTransform | null;
};

/** Whole-store export document (versioned, validated on import). */
export interface PersistenceExport {
  version: number;
  exportedAt: string;
  studies: StudyPersistenceData[];
}

export class PersistenceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PersistenceError';
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/**
 * Record ids (`id` fields) are INTERNAL identifiers (e.g. 'meas-1',
 * 'key-1') — not DICOM UIDs — so they only need to be non-empty
 * strings. UID fields use isValidDicomUid below (A6-08).
 */
function isValidUid(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0;
}

/**
 * A6-08 — DICOM UID syntax (DICOM PS3.5 §9.1): digits and dots
 * only, at most 64 characters, no leading or trailing dot, no empty
 * components. The regex alone enforces the dot rules
 * (`^[0-9]+(\.[0-9]+)*$`); the length check enforces the 64-char cap.
 * Malformed UIDs are REJECTED (never coerced) by the validators below
 * with an explicit PersistenceError.
 */
export function isValidDicomUid(v: unknown): v is string {
  return (
    typeof v === 'string' &&
    v.length >= 1 &&
    v.length <= 64 &&
    /^[0-9]+(\.[0-9]+)*$/.test(v)
  );
}

/**
 * Study/Series UID fields additionally accept the app's own grouping
 * sentinels (dicom.ts): a DICOM file that lacks the Study/Series UID
 * tag is grouped under MISSING_STUDY_UID / MISSING_SERIES_UID, and
 * its annotations are persisted under that key. Rejecting the
 * sentinel on load would make annotations on UID-less studies
 * unloadable after a reload, so the exact sentinel strings are
 * accepted here — they are fixed internal keys, not user-supplied
 * UIDs, and an import carrying one lands in the same "missing" bucket
 * a UID-less DICOM import would. SOP / FrameOfReference UIDs have no
 * sentinel and are strict (isValidDicomUid only).
 */
function isValidStudyUid(v: unknown): v is string {
  return isValidDicomUid(v) || v === MISSING_STUDY_UID;
}

function isValidSeriesUid(v: unknown): v is string {
  return isValidDicomUid(v) || v === MISSING_SERIES_UID;
}

function isPixelCoord(v: unknown): v is PixelCoord {
  return (
    isRecord(v) &&
    isFiniteNumber(v.row) &&
    isFiniteNumber(v.col)
  );
}

function isVec3(v: unknown): v is Vec3 {
  return (
    Array.isArray(v) &&
    v.length === 3 &&
    v.every((n) => isFiniteNumber(n))
  );
}

/**
 * Anchor points of a measurement, in the order documented on
 * `PersistedMeasurement.patientPoints`. Returns [] for a kind with
 * no anchor (none exist today — every kind has at least one point).
 */
export function measurementAnchorPoints(m: StoredMeasurement): PixelCoord[] {
  switch (m.kind) {
    case 'distance':
      return [m.p1, m.p2];
    case 'angle':
      return [m.vertex, m.p1, m.p2];
    case 'cobb-angle':
      return [m.line1[0], m.line1[1], m.line2[0], m.line2[1]];
    case 'bidirectional':
      return [m.longAxis[0], m.longAxis[1], m.shortAxis[0], m.shortAxis[1]];
    case 'ellipse-roi':
    case 'rect-roi':
      return [m.center];
    case 'polygon-roi':
    case 'freehand-roi':
      return m.points;
    case 'point':
    case 'text':
      return [m.point];
    default:
      return [];
  }
}

/**
 * Snapshot the patient-space (LPS, mm) coordinates of a measurement's
 * anchor points using the image geometry. Returns undefined when no
 * geometry is available (uncalibrated / geometry-less image) — the
 * caller stores the pixel coordinates alone in that case.
 */
export function measurementPatientPoints(
  m: StoredMeasurement,
  geometry: ImageGeometry | null | undefined,
): Vec3[] | undefined {
  if (!geometry) return undefined;
  return measurementAnchorPoints(m).map((p) => pixelToPatient(geometry, p));
}

/** Unit implied by the calibrated flag — the single source of truth. */
export function unitForMeasurement(m: Pick<StoredMeasurement, 'calibrated'>): PersistedUnit {
  return m.calibrated ? 'mm' : 'px';
}

/** Serialise one measurement for storage (adds unit + savedAt + optional patient points). */
export function toPersistedMeasurement(
  m: StoredMeasurement,
  geometry?: ImageGeometry | null,
  savedAt: string = new Date().toISOString(),
): PersistedMeasurement {
  const patientPoints = measurementPatientPoints(m, geometry ?? null);
  return {
    ...m,
    unit: unitForMeasurement(m),
    ...(patientPoints ? { patientPoints } : {}),
    savedAt,
  };
}

/** Strip the persistence-only fields back to the App's StoredMeasurement shape. */
export function fromPersistedMeasurement(m: PersistedMeasurement): StoredMeasurement {
  const { unit: _unit, patientPoints: _patientPoints, savedAt: _savedAt, ...rest } = m;
  return rest;
}

// ---- Milestone E: segment mask serialisation (RLE) ------------------------

/**
 * Run-length encoding of a binary mask: comma-joined `value:length`
 * runs, e.g. `0:98304,1:4169,0:120`. Runs always alternate values
 * and cover the whole mask, so decoding is unambiguous. Chosen over
 * base64 because a mostly-empty mask compresses to a short string
 * and the encoding stays human-inspectable in the JSON export.
 * Documented in the README's Milestone E section (export format).
 */
export function encodeMaskRLE(mask: Uint8Array): string {
  if (mask.length === 0) return '';
  const parts: string[] = [];
  let value = mask[0];
  let run = 1;
  for (let i = 1; i < mask.length; i++) {
    if (mask[i] === value) {
      run += 1;
    } else {
      parts.push(`${value}:${run}`);
      value = mask[i];
      run = 1;
    }
  }
  parts.push(`${value}:${run}`);
  return parts.join(',');
}

/** Decode an RLE string produced by encodeMaskRLE. Throws PersistenceError on malformed input. */
export function decodeMaskRLE(encoded: string, expectedLength: number): Uint8Array {
  const out = new Uint8Array(expectedLength);
  if (encoded === '') {
    if (expectedLength !== 0) {
      throw new PersistenceError('decodeMaskRLE: empty encoding for a non-empty mask');
    }
    return out;
  }
  let pos = 0;
  for (const part of encoded.split(',')) {
    const [v, n] = part.split(':');
    const value = Number(v);
    const count = Number(n);
    if (
      (value !== 0 && value !== 1) ||
      !Number.isInteger(count) ||
      count <= 0 ||
      pos + count > expectedLength
    ) {
      throw new PersistenceError(`decodeMaskRLE: malformed run "${part}"`);
    }
    out.fill(value, pos, pos + count);
    pos += count;
  }
  if (pos !== expectedLength) {
    throw new PersistenceError(
      `decodeMaskRLE: decoded length ${pos} !== expected ${expectedLength}`,
    );
  }
  return out;
}

/** Serialise a live segment for storage (mask -> RLE string). */
export function toPersistedSegment(s: SegmentRecord): PersistedSegment {
  return {
    id: s.id,
    studyInstanceUID: s.studyInstanceUID,
    seriesInstanceUID: s.seriesInstanceUID,
    name: s.name,
    color: s.color,
    visible: s.visible,
    opacity: s.opacity,
    method: s.method,
    lower: s.lower,
    upper: s.upper,
    rows: s.rows,
    columns: s.columns,
    slices: s.slices,
    maskEncoding: 'rle',
    mask: encodeMaskRLE(s.mask),
    stats: s.stats,
    createdAt: s.createdAt,
  };
}

/** Restore a live segment from storage (RLE string -> Uint8Array mask). */
export function fromPersistedSegment(s: PersistedSegment): SegmentRecord {
  return {
    id: s.id,
    studyInstanceUID: s.studyInstanceUID,
    seriesInstanceUID: s.seriesInstanceUID,
    name: s.name,
    color: s.color,
    visible: s.visible,
    opacity: s.opacity,
    method: s.method,
    lower: s.lower,
    upper: s.upper,
    mask: decodeMaskRLE(s.mask, s.rows * s.columns * s.slices),
    rows: s.rows,
    columns: s.columns,
    slices: s.slices,
    stats: s.stats,
    createdAt: s.createdAt,
  };
}

/** A persisted registration is already plain JSON — a shallow copy. */
export function toPersistedRegistration(r: RegistrationRecord): PersistedRegistration {
  return {
    ...r,
    landmarks: r.landmarks.map((lm) => ({
      source: [...lm.source] as Vec3,
      target: [...lm.target] as Vec3,
    })),
    transform: r.transform
      ? {
          rotation: r.transform.rotation.map((row) => [...row]),
          translation: [...r.transform.translation] as Vec3,
          rmsMm: r.transform.rmsMm,
          landmarkCount: r.transform.landmarkCount,
        }
      : null,
  };
}

/** Restore a live registration from storage (shallow copy). */
export function fromPersistedRegistration(r: PersistedRegistration): RegistrationRecord {
  return toPersistedRegistration(r);
}

export function emptyStudyData(studyInstanceUID: string): StudyPersistenceData {
  const now = new Date().toISOString();
  return {
    version: PERSISTENCE_SCHEMA_VERSION,
    studyInstanceUID,
    measurements: [],
    keyImages: [],
    segments: [],
    registrations: [],
    updatedAt: now,
  };
}

/** Serialise one study's data to a JSON string (schema version included). */
export function serializeStudyData(data: StudyPersistenceData): string {
  return JSON.stringify({ ...data, version: PERSISTENCE_SCHEMA_VERSION });
}

/** Validate + deserialise one study record. Throws PersistenceError on any problem. */
export function deserializeStudyData(raw: string): StudyPersistenceData {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new PersistenceError(
      `Could not parse persisted data as JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  return validateStudyData(parsed);
}

/** Validate an unknown value as a StudyPersistenceData record. Throws PersistenceError. */
export function validateStudyData(value: unknown): StudyPersistenceData {
  if (!isRecord(value)) {
    throw new PersistenceError('Persisted study data must be a JSON object.');
  }
  if (value.version !== PERSISTENCE_SCHEMA_VERSION) {
    throw new PersistenceError(
      `Unsupported persistence schema version ${String(value.version)} (expected ${PERSISTENCE_SCHEMA_VERSION}).`,
    );
  }
  if (!isValidStudyUid(value.studyInstanceUID)) {
    throw new PersistenceError(
      'Persisted study data has an invalid studyInstanceUID (must be a DICOM UID: digits and dots only, max 64 characters).',
    );
  }
  if (!Array.isArray(value.measurements)) {
    throw new PersistenceError(
      `Persisted data for study ${value.studyInstanceUID}: "measurements" must be an array.`,
    );
  }
  if (!Array.isArray(value.keyImages)) {
    throw new PersistenceError(
      `Persisted data for study ${value.studyInstanceUID}: "keyImages" must be an array.`,
    );
  }
  const measurements = value.measurements.map((m, i) => validateMeasurement(m, i));
  const keyImages = value.keyImages.map((k, i) =>
    validateKeyImage(k, i, value.studyInstanceUID as string),
  );
  // Milestone E fields are OPTIONAL on read: a v1 record written
  // before Milestone E has neither and loads with both as []. A
  // present-but-malformed field is still rejected (never silently
  // dropped) — only a missing field defaults.
  const segments =
    value.segments === undefined
      ? []
      : (() => {
          if (!Array.isArray(value.segments)) {
            throw new PersistenceError(
              `Persisted data for study ${value.studyInstanceUID}: "segments" must be an array.`,
            );
          }
          return value.segments.map((s, i) =>
            validateSegment(s, i, value.studyInstanceUID as string),
          );
        })();
  const registrations =
    value.registrations === undefined
      ? []
      : (() => {
          if (!Array.isArray(value.registrations)) {
            throw new PersistenceError(
              `Persisted data for study ${value.studyInstanceUID}: "registrations" must be an array.`,
            );
          }
          return value.registrations.map((r, i) =>
            validateRegistration(r, i, value.studyInstanceUID as string),
          );
        })();
  return {
    version: PERSISTENCE_SCHEMA_VERSION,
    studyInstanceUID: value.studyInstanceUID as string,
    ...(typeof value.patientIdentityKey === 'string' && value.patientIdentityKey.trim() !== ''
      ? { patientIdentityKey: value.patientIdentityKey }
      : {}),
    measurements,
    keyImages,
    segments,
    registrations,
    updatedAt:
      typeof value.updatedAt === 'string' ? value.updatedAt : new Date().toISOString(),
  };
}

function validateSegmentStats(value: unknown, where: string): SegmentStats {
  if (!isRecord(value)) {
    throw new PersistenceError(`${where}: stats must be an object.`);
  }
  if (!Number.isInteger(value.voxelCount) || (value.voxelCount as number) < 0) {
    throw new PersistenceError(`${where}: voxelCount must be an integer >= 0.`);
  }
  if (!isFiniteNumber(value.volumeMm3) || (value.volumeMm3 as number) < 0) {
    throw new PersistenceError(`${where}: volumeMm3 must be a finite number >= 0.`);
  }
  for (const field of ['maskVoxelCount', 'excludedPaddingCount'] as const) {
    if (value[field] !== undefined && (!Number.isInteger(value[field]) || (value[field] as number) < 0)) {
      throw new PersistenceError(`${where}: ${field} must be an integer >= 0.`);
    }
  }
  if (
    value.maskVolumeMm3 !== undefined &&
    (!isFiniteNumber(value.maskVolumeMm3) || (value.maskVolumeMm3 as number) < 0)
  ) {
    throw new PersistenceError(`${where}: maskVolumeMm3 must be a finite number >= 0.`);
  }
  for (const field of ['mean', 'min', 'max', 'stddev'] as const) {
    const v = value[field];
    if (v !== null && !isFiniteNumber(v)) {
      throw new PersistenceError(`${where}: ${field} must be a finite number or null.`);
    }
  }
  // An empty segment must carry null stats, never faked zeros.
  if (value.voxelCount === 0) {
    for (const field of ['mean', 'min', 'max', 'stddev'] as const) {
      if (value[field] !== null) {
        throw new PersistenceError(
          `${where}: empty segment (voxelCount 0) must have ${field} null.`,
        );
      }
    }
  }
  return value as unknown as SegmentStats;
}

function validateSegment(
  value: unknown,
  index: number,
  studyUID: string,
): PersistedSegment {
  const where = `segments[${index}]`;
  if (!isRecord(value)) {
    throw new PersistenceError(`${where}: must be an object.`);
  }
  if (!isValidUid(value.id)) throw new PersistenceError(`${where}: missing "id".`);
  if (value.studyInstanceUID !== studyUID) {
    throw new PersistenceError(
      `${where}: studyInstanceUID ${String(value.studyInstanceUID)} does not match the enclosing study ${studyUID}.`,
    );
  }
  if (!isValidSeriesUid(value.seriesInstanceUID)) {
    throw new PersistenceError(
      `${where}: seriesInstanceUID must be a valid DICOM UID (digits and dots only, max 64 characters).`,
    );
  }
  if (typeof value.name !== 'string') {
    throw new PersistenceError(`${where}: name must be a string.`);
  }
  if (typeof value.color !== 'string') {
    throw new PersistenceError(`${where}: color must be a string.`);
  }
  if (typeof value.visible !== 'boolean') {
    throw new PersistenceError(`${where}: visible must be a boolean.`);
  }
  if (
    !isFiniteNumber(value.opacity) ||
    (value.opacity as number) < 0 ||
    (value.opacity as number) > 1
  ) {
    throw new PersistenceError(`${where}: opacity must be a number in [0, 1].`);
  }
  if (
    value.method !== 'threshold' &&
    value.method !== 'region-grow' &&
    value.method !== 'brush' &&
    value.method !== 'empty'
  ) {
    throw new PersistenceError(`${where}: unknown method ${String(value.method)}.`);
  }
  if (!isFiniteNumber(value.lower) || !isFiniteNumber(value.upper)) {
    throw new PersistenceError(`${where}: lower/upper must be finite numbers.`);
  }
  for (const field of ['rows', 'columns', 'slices'] as const) {
    if (!Number.isInteger(value[field]) || (value[field] as number) <= 0) {
      throw new PersistenceError(`${where}: ${field} must be a positive integer.`);
    }
  }
  if (value.maskEncoding !== 'rle') {
    throw new PersistenceError(`${where}: maskEncoding must be "rle".`);
  }
  if (typeof value.mask !== 'string') {
    throw new PersistenceError(`${where}: mask must be an RLE string.`);
  }
  // The RLE string must decode to exactly rows*columns*slices.
  try {
    decodeMaskRLE(
      value.mask,
      (value.rows as number) * (value.columns as number) * (value.slices as number),
    );
  } catch (err) {
    throw new PersistenceError(
      `${where}: mask does not decode: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const stats = validateSegmentStats(value.stats, `${where}.stats`);
  // The stored geometric mask count (or voxelCount on legacy records) must agree with the decoded mask.
  const decoded = decodeMaskRLE(
    value.mask,
    (value.rows as number) * (value.columns as number) * (value.slices as number),
  );
  let counted = 0;
  for (let i = 0; i < decoded.length; i++) if (decoded[i] === 1) counted += 1;
  const geomStats = stats as Partial<SegmentStatsWithGeometry>;
  const expectedMaskCount =
    typeof geomStats.maskVoxelCount === 'number' ? geomStats.maskVoxelCount : stats.voxelCount;
  if (counted !== expectedMaskCount) {
    throw new PersistenceError(
      `${where}: stats.voxelCount ${expectedMaskCount} disagrees with the decoded mask (${counted}).`,
    );
  }
  return {
    id: value.id as string,
    studyInstanceUID: studyUID,
    seriesInstanceUID: value.seriesInstanceUID as string,
    name: value.name as string,
    color: value.color as string,
    visible: value.visible as boolean,
    opacity: value.opacity as number,
    method: value.method as PersistedSegment['method'],
    lower: value.lower as number,
    upper: value.upper as number,
    rows: value.rows as number,
    columns: value.columns as number,
    slices: value.slices as number,
    maskEncoding: 'rle',
    mask: value.mask as string,
    stats,
    createdAt: typeof value.createdAt === 'string' ? value.createdAt : new Date().toISOString(),
  };
}

function validateRegistration(
  value: unknown,
  index: number,
  studyUID: string,
): PersistedRegistration {
  const where = `registrations[${index}]`;
  if (!isRecord(value)) {
    throw new PersistenceError(`${where}: must be an object.`);
  }
  if (!isValidUid(value.id)) throw new PersistenceError(`${where}: missing "id".`);
  if (value.studyInstanceUID !== studyUID) {
    throw new PersistenceError(
      `${where}: studyInstanceUID ${String(value.studyInstanceUID)} does not match the enclosing study ${studyUID}.`,
    );
  }
  for (const field of ['sourceStudyUID', 'targetStudyUID'] as const) {
    if (!isValidStudyUid(value[field])) {
      throw new PersistenceError(
        `${where}: ${field} must be a valid DICOM UID (digits and dots only, max 64 characters).`,
      );
    }
  }
  for (const field of ['sourceSeriesUID', 'targetSeriesUID'] as const) {
    if (!isValidSeriesUid(value[field])) {
      throw new PersistenceError(
        `${where}: ${field} must be a valid DICOM UID (digits and dots only, max 64 characters).`,
      );
    }
  }
  for (const field of ['sourceFrameOfReferenceUID', 'targetFrameOfReferenceUID'] as const) {
    const v = value[field];
    if (v !== null && !isValidDicomUid(v)) {
      throw new PersistenceError(
        `${where}: ${field} must be a valid DICOM UID (digits and dots only, max 64 characters) or null.`,
      );
    }
  }
  if (value.frameOfReferenceMatched !== null && typeof value.frameOfReferenceMatched !== 'boolean') {
    throw new PersistenceError(`${where}: frameOfReferenceMatched must be a boolean or null.`);
  }
  if (!Array.isArray(value.landmarks)) {
    throw new PersistenceError(`${where}: landmarks must be an array.`);
  }
  for (const [i, lm] of value.landmarks.entries()) {
    if (!isRecord(lm) || !isVec3(lm.source) || !isVec3(lm.target)) {
      throw new PersistenceError(
        `${where}: landmarks[${i}] must be { source: [x,y,z], target: [x,y,z] }.`,
      );
    }
  }
  let transform: RigidTransform | null = null;
  if (value.transform !== null) {
    if (!isRecord(value.transform)) {
      throw new PersistenceError(`${where}: transform must be an object or null.`);
    }
    const rot = value.transform.rotation;
    if (
      !Array.isArray(rot) ||
      rot.length !== 3 ||
      !rot.every((row) => Array.isArray(row) && row.length === 3 && row.every(isFiniteNumber))
    ) {
      throw new PersistenceError(`${where}: transform.rotation must be a 3x3 matrix of finite numbers.`);
    }
    if (!isVec3(value.transform.translation)) {
      throw new PersistenceError(`${where}: transform.translation must be a [x, y, z] triple.`);
    }
    if (!isFiniteNumber(value.transform.rmsMm) || (value.transform.rmsMm as number) < 0) {
      throw new PersistenceError(`${where}: transform.rmsMm must be a finite number >= 0.`);
    }
    if (
      !Number.isInteger(value.transform.landmarkCount) ||
      (value.transform.landmarkCount as number) < 0
    ) {
      throw new PersistenceError(`${where}: transform.landmarkCount must be an integer >= 0.`);
    }
    transform = value.transform as unknown as RigidTransform;
  }
  if (value.error !== null && typeof value.error !== 'string') {
    throw new PersistenceError(`${where}: error must be a string or null.`);
  }
  return {
    id: value.id as string,
    studyInstanceUID: studyUID,
    sourceStudyUID: value.sourceStudyUID as string,
    sourceSeriesUID: value.sourceSeriesUID as string,
    targetStudyUID: value.targetStudyUID as string,
    targetSeriesUID: value.targetSeriesUID as string,
    sourceFrameOfReferenceUID: value.sourceFrameOfReferenceUID as string | null,
    targetFrameOfReferenceUID: value.targetFrameOfReferenceUID as string | null,
    frameOfReferenceMatched: value.frameOfReferenceMatched as boolean | null,
    landmarks: (value.landmarks as { source: Vec3; target: Vec3 }[]).map((lm) => ({
      source: [...lm.source] as Vec3,
      target: [...lm.target] as Vec3,
    })),
    transform,
    error: value.error as string | null,
    createdAt: typeof value.createdAt === 'string' ? value.createdAt : new Date().toISOString(),
    updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : new Date().toISOString(),
  };
}

function validateMeasurement(value: unknown, index: number): PersistedMeasurement {
  const where = `measurement[${index}]`;
  if (!isRecord(value)) {
    throw new PersistenceError(`${where}: must be an object.`);
  }
  if (!isValidUid(value.id)) throw new PersistenceError(`${where}: missing "id".`);
  const kind = value.kind;
  if (
    kind !== 'distance' &&
    kind !== 'angle' &&
    kind !== 'cobb-angle' &&
    kind !== 'bidirectional' &&
    kind !== 'ellipse-roi' &&
    kind !== 'rect-roi' &&
    kind !== 'polygon-roi' &&
    kind !== 'freehand-roi' &&
    kind !== 'point' &&
    kind !== 'text'
  ) {
    throw new PersistenceError(`${where}: unknown kind ${String(kind)}.`);
  }
  if (!isValidStudyUid(value.studyInstanceUID)) {
    throw new PersistenceError(
      `${where}: studyInstanceUID must be a valid DICOM UID (digits and dots only, max 64 characters).`,
    );
  }
  if (!isValidSeriesUid(value.seriesInstanceUID)) {
    throw new PersistenceError(
      `${where}: seriesInstanceUID must be a valid DICOM UID (digits and dots only, max 64 characters).`,
    );
  }
  if (!isValidDicomUid(value.sopInstanceUID)) {
    throw new PersistenceError(
      `${where}: sopInstanceUID must be a valid DICOM UID (digits and dots only, max 64 characters).`,
    );
  }
  if (!Number.isInteger(value.frameNumber) || (value.frameNumber as number) < 0) {
    throw new PersistenceError(`${where}: frameNumber must be an integer >= 0.`);
  }
  if (typeof value.calibrated !== 'boolean') {
    throw new PersistenceError(`${where}: calibrated must be a boolean.`);
  }
  if (value.unit !== 'mm' && value.unit !== 'px') {
    throw new PersistenceError(`${where}: unit must be "mm" or "px".`);
  }
  // The unit must agree with the calibrated flag — an uncalibrated
  // record must never claim mm, and vice versa.
  if ((value.unit === 'mm') !== value.calibrated) {
    throw new PersistenceError(
      `${where}: unit "${String(value.unit)}" disagrees with calibrated=${String(value.calibrated)}.`,
    );
  }
  const isRoiKind =
    kind === 'ellipse-roi' ||
    kind === 'rect-roi' ||
    kind === 'polygon-roi' ||
    kind === 'freehand-roi';
  if (value.valueUnit !== undefined) {
    if (!isRoiKind) {
      throw new PersistenceError(`${where}: valueUnit is only valid for ROI measurements.`);
    }
    if (
      typeof value.valueUnit !== 'string' ||
      value.valueUnit.trim().length === 0 ||
      value.valueUnit.length > 64
    ) {
      throw new PersistenceError(`${where}: valueUnit must be a non-empty string of at most 64 characters.`);
    }
  }
  if (value.valueUnitIdentity !== undefined) {
    if (!isRoiKind || value.valueUnit === undefined) {
      throw new PersistenceError(`${where}: valueUnitIdentity is only valid with an ROI valueUnit.`);
    }
    if (
      typeof value.valueUnitIdentity !== 'string' ||
      value.valueUnitIdentity.trim().length === 0 ||
      value.valueUnitIdentity.length > 512
    ) {
      throw new PersistenceError(`${where}: valueUnitIdentity must be a non-empty string of at most 512 characters.`);
    }
  }
  if (value.valueSource !== undefined) {
    if (!isRoiKind) {
      throw new PersistenceError(`${where}: valueSource is only valid for ROI measurements.`);
    }
    if (
      value.valueSource !== 'rwvm' &&
      value.valueSource !== 'modality' &&
      value.valueSource !== 'voi-display'
    ) {
      throw new PersistenceError(`${where}: valueSource must identify an RWVM, modality, or VOI-display transform.`);
    }
  }
  // Kind-specific anchor coordinates (image pixel space — never screen pixels).
  const anchorError = `${where}: missing or invalid anchor coordinates.`;
  switch (kind) {
    case 'distance':
      if (!isPixelCoord(value.p1) || !isPixelCoord(value.p2)) throw new PersistenceError(anchorError);
      if (!isFiniteNumber(value.valuePx)) throw new PersistenceError(`${where}: valuePx must be a finite number.`);
      if (value.valueMm !== null && !isFiniteNumber(value.valueMm)) {
        throw new PersistenceError(`${where}: valueMm must be a finite number or null.`);
      }
      break;
    case 'angle':
      if (!isPixelCoord(value.vertex) || !isPixelCoord(value.p1) || !isPixelCoord(value.p2)) {
        throw new PersistenceError(anchorError);
      }
      if (value.valueDeg !== null && !isFiniteNumber(value.valueDeg)) {
        throw new PersistenceError(`${where}: valueDeg must be a finite number or null.`);
      }
      break;
    case 'cobb-angle':
      if (
        !Array.isArray(value.line1) || value.line1.length !== 2 ||
        !isPixelCoord(value.line1[0]) || !isPixelCoord(value.line1[1]) ||
        !Array.isArray(value.line2) || value.line2.length !== 2 ||
        !isPixelCoord(value.line2[0]) || !isPixelCoord(value.line2[1])
      ) {
        throw new PersistenceError(anchorError);
      }
      break;
    case 'bidirectional':
      if (
        !Array.isArray(value.longAxis) || value.longAxis.length !== 2 ||
        !isPixelCoord(value.longAxis[0]) || !isPixelCoord(value.longAxis[1]) ||
        !Array.isArray(value.shortAxis) || value.shortAxis.length !== 2 ||
        !isPixelCoord(value.shortAxis[0]) || !isPixelCoord(value.shortAxis[1])
      ) {
        throw new PersistenceError(anchorError);
      }
      break;
    case 'ellipse-roi':
    case 'rect-roi':
      if (!isPixelCoord(value.center)) throw new PersistenceError(anchorError);
      if (!isFiniteNumber(value.rx) || !isFiniteNumber(value.ry)) {
        throw new PersistenceError(`${where}: rx/ry must be finite numbers.`);
      }
      break;
    case 'polygon-roi':
    case 'freehand-roi':
      if (!Array.isArray(value.points) || value.points.length < 3 || !value.points.every(isPixelCoord)) {
        throw new PersistenceError(anchorError);
      }
      break;
    case 'point':
      if (!isPixelCoord(value.point)) throw new PersistenceError(anchorError);
      if (typeof value.label !== 'string') throw new PersistenceError(`${where}: label must be a string.`);
      break;
    case 'text':
      if (!isPixelCoord(value.point)) throw new PersistenceError(anchorError);
      if (typeof value.text !== 'string') throw new PersistenceError(`${where}: text must be a string.`);
      break;
  }
  if (value.patientPoints !== undefined) {
    if (!Array.isArray(value.patientPoints) || !value.patientPoints.every(isVec3)) {
      throw new PersistenceError(`${where}: patientPoints must be an array of [x, y, z] triples.`);
    }
  }
  return value as unknown as PersistedMeasurement;
}

function validateKeyImage(
  value: unknown,
  index: number,
  studyUID: string,
): KeyImage {
  const where = `keyImages[${index}]`;
  if (!isRecord(value)) {
    throw new PersistenceError(`${where}: must be an object.`);
  }
  if (!isValidUid(value.id)) throw new PersistenceError(`${where}: missing "id".`);
  if (value.studyInstanceUID !== studyUID) {
    throw new PersistenceError(
      `${where}: studyInstanceUID ${String(value.studyInstanceUID)} does not match the enclosing study ${studyUID}.`,
    );
  }
  if (!isValidSeriesUid(value.seriesInstanceUID)) {
    throw new PersistenceError(
      `${where}: seriesInstanceUID must be a valid DICOM UID (digits and dots only, max 64 characters).`,
    );
  }
  if (!isValidDicomUid(value.sopInstanceUID)) {
    throw new PersistenceError(
      `${where}: sopInstanceUID must be a valid DICOM UID (digits and dots only, max 64 characters).`,
    );
  }
  if (!Number.isInteger(value.frameNumber) || (value.frameNumber as number) < 0) {
    throw new PersistenceError(`${where}: frameNumber must be an integer >= 0.`);
  }
  return {
    id: value.id as string,
    studyInstanceUID: studyUID,
    seriesInstanceUID: value.seriesInstanceUID as string,
    sopInstanceUID: value.sopInstanceUID as string,
    frameNumber: value.frameNumber as number,
    ...(typeof value.imageId === 'string' ? { imageId: value.imageId } : {}),
    ...(typeof value.label === 'string' ? { label: value.label } : {}),
    createdAt: typeof value.createdAt === 'string' ? value.createdAt : new Date().toISOString(),
  };
}

/**
 * Merge incoming study data into existing data, keyed by study UID.
 * Records are deduplicated by id; when the same id exists in both,
 * the incoming record wins (it is the newer save). Key images merge
 * the same way. Studies present in only one side are kept as-is.
 * Never drops a record silently — the merge is a union by id.
 */
export function mergeStudyData(
  existing: StudyPersistenceData | null,
  incoming: StudyPersistenceData,
): StudyPersistenceData {
  if (!existing) return incoming;
  if (existing.studyInstanceUID !== incoming.studyInstanceUID) {
    throw new PersistenceError(
      `mergeStudyData: study UID mismatch (${existing.studyInstanceUID} vs ${incoming.studyInstanceUID}).`,
    );
  }
  const byId = new Map<string, PersistedMeasurement>();
  for (const m of existing.measurements) byId.set(m.id, m);
  for (const m of incoming.measurements) byId.set(m.id, m);
  const keyById = new Map<string, KeyImage>();
  for (const k of existing.keyImages) keyById.set(k.id, k);
  for (const k of incoming.keyImages) keyById.set(k.id, k);
  const segById = new Map<string, PersistedSegment>();
  for (const s of existing.segments) segById.set(s.id, s);
  for (const s of incoming.segments) segById.set(s.id, s);
  const regById = new Map<string, PersistedRegistration>();
  for (const r of existing.registrations) regById.set(r.id, r);
  for (const r of incoming.registrations) regById.set(r.id, r);
  return {
    version: PERSISTENCE_SCHEMA_VERSION,
    studyInstanceUID: existing.studyInstanceUID,
    measurements: [...byId.values()],
    keyImages: [...keyById.values()],
    segments: [...segById.values()],
    registrations: [...regById.values()],
    updatedAt: new Date().toISOString(),
  };
}

/** Serialise the whole store (all studies) to an export document. */
export function exportToJson(studies: StudyPersistenceData[]): string {
  const doc: PersistenceExport = {
    version: PERSISTENCE_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    studies: studies.map((s) => ({ ...s, version: PERSISTENCE_SCHEMA_VERSION })),
  };
  return JSON.stringify(doc, null, 2);
}

/**
 * Parse + validate an export document. Throws PersistenceError on any
 * malformed input (bad JSON, wrong version, missing UIDs, bad records)
 * — the whole file is rejected, never partially imported.
 */
export function importFromJson(raw: string): PersistenceExport {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new PersistenceError(
      `Import failed: file is not valid JSON (${err instanceof Error ? err.message : String(err)}).`,
    );
  }
  if (!isRecord(parsed)) {
    throw new PersistenceError('Import failed: file must contain a JSON object.');
  }
  if (parsed.version !== PERSISTENCE_SCHEMA_VERSION) {
    throw new PersistenceError(
      `Import failed: unsupported schema version ${String(parsed.version)} (expected ${PERSISTENCE_SCHEMA_VERSION}).`,
    );
  }
  if (!Array.isArray(parsed.studies)) {
    throw new PersistenceError('Import failed: "studies" must be an array.');
  }
  const studies = parsed.studies.map((s, i) => {
    try {
      return validateStudyData(s);
    } catch (err) {
      if (err instanceof PersistenceError) {
        throw new PersistenceError(`Import failed at studies[${i}]: ${err.message}`);
      }
      throw err;
    }
  });
  return {
    version: PERSISTENCE_SCHEMA_VERSION,
    exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : new Date().toISOString(),
    studies,
  };
}

// ---- storage adapters -----------------------------------------------------

/** Minimal key/value adapter the store persists through. */
export interface PersistenceAdapter {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
  keys(): Promise<string[]>;
}

/** In-memory adapter (used by unit tests and as a last-resort fallback). */
export function createMemoryAdapter(initial?: Map<string, string>): PersistenceAdapter {
  const map = initial ?? new Map<string, string>();
  return {
    async get(key) {
      return map.has(key) ? map.get(key)! : null;
    },
    async set(key, value) {
      map.set(key, value);
    },
    async remove(key) {
      map.delete(key);
    },
    async keys() {
      return [...map.keys()];
    },
  };
}

const INDEXEDDB_NAME = 'viara-viewer';
const INDEXEDDB_STORE = 'study-data';
const LOCALSTORAGE_PREFIX = 'viara.viewer.persistence.v1:';

function indexedDBAvailable(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

function localStorageAvailable(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage !== null;
  } catch {
    return false;
  }
}

function openIndexedDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(INDEXEDDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(INDEXEDDB_STORE)) {
        req.result.createObjectStore(INDEXEDDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
    req.onblocked = () => reject(new Error('IndexedDB open blocked'));
  });
}

function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

/** IndexedDB adapter: one object store, one entry per study UID. */
export function createIndexedDBAdapter(): PersistenceAdapter {
  return {
    async get(key) {
      const db = await openIndexedDB();
      try {
        const tx = db.transaction(INDEXEDDB_STORE, 'readonly');
        const value = await idbRequest<string | undefined>(
          tx.objectStore(INDEXEDDB_STORE).get(key),
        );
        return value ?? null;
      } finally {
        db.close();
      }
    },
    async set(key, value) {
      const db = await openIndexedDB();
      try {
        const tx = db.transaction(INDEXEDDB_STORE, 'readwrite');
        await idbRequest(tx.objectStore(INDEXEDDB_STORE).put(value, key));
        await new Promise<void>((resolve, reject) => {
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
        });
      } finally {
        db.close();
      }
    },
    async remove(key) {
      const db = await openIndexedDB();
      try {
        const tx = db.transaction(INDEXEDDB_STORE, 'readwrite');
        await idbRequest(tx.objectStore(INDEXEDDB_STORE).delete(key));
      } finally {
        db.close();
      }
    },
    async keys() {
      const db = await openIndexedDB();
      try {
        const tx = db.transaction(INDEXEDDB_STORE, 'readonly');
        const keys = await idbRequest<IDBValidKey[]>(
          tx.objectStore(INDEXEDDB_STORE).getAllKeys(),
        );
        return keys.map((k) => String(k));
      } finally {
        db.close();
      }
    },
  };
}

/** localStorage adapter (fallback only — see module header). */
export function createLocalStorageAdapter(): PersistenceAdapter {
  return {
    async get(key) {
      return localStorage.getItem(LOCALSTORAGE_PREFIX + key);
    },
    async set(key, value) {
      localStorage.setItem(LOCALSTORAGE_PREFIX + key, value);
    },
    async remove(key) {
      localStorage.removeItem(LOCALSTORAGE_PREFIX + key);
    },
    async keys() {
      const out: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(LOCALSTORAGE_PREFIX)) {
          out.push(k.slice(LOCALSTORAGE_PREFIX.length));
        }
      }
      return out;
    },
  };
}

export type PersistenceBackend = 'indexeddb' | 'localstorage' | 'memory';

/**
 * Pick the best available backend: IndexedDB first, localStorage as
 * fallback, in-memory (non-persistent) only when neither is available
 * — e.g. server-side / test environments with no browser storage.
 * The chosen backend is exposed so the UI can report it honestly.
 */
export function resolveDefaultAdapter(): { adapter: PersistenceAdapter; backend: PersistenceBackend } {
  if (indexedDBAvailable()) {
    return { adapter: createIndexedDBAdapter(), backend: 'indexeddb' };
  }
  if (localStorageAvailable()) {
    return { adapter: createLocalStorageAdapter(), backend: 'localstorage' };
  }
  return { adapter: createMemoryAdapter(), backend: 'memory' };
}

export interface PersistenceStore {
  backend: PersistenceBackend;
  saveStudy(data: StudyPersistenceData): Promise<void>;
  loadStudy(studyInstanceUID: string): Promise<StudyPersistenceData | null>;
  loadAll(): Promise<StudyPersistenceData[]>;
  clearStudy(studyInstanceUID: string): Promise<void>;
  clearAll(): Promise<void>;
}

/**
 * Create the store. With no adapter the default backend resolution
 * runs (IndexedDB → localStorage → memory). A failed IndexedDB write
 * falls back to localStorage for that write so one storage failure
 * does not lose the user's annotations.
 */
export function createPersistenceStore(
  adapter?: PersistenceAdapter,
  backend?: PersistenceBackend,
): PersistenceStore {
  const resolved = adapter
    ? { adapter, backend: backend ?? 'memory' }
    : resolveDefaultAdapter();
  let current = resolved.adapter;
  let currentBackend = resolved.backend;

  const saveStudy = async (data: StudyPersistenceData): Promise<void> => {
    const raw = serializeStudyData(data);
    try {
      await current.set(data.studyInstanceUID, raw);
    } catch (err) {
      // IndexedDB failed mid-flight (quota / blocked / disabled):
      // fall back to localStorage once so the save is not lost.
      if (currentBackend === 'indexeddb' && localStorageAvailable()) {
        const fallback = createLocalStorageAdapter();
        await fallback.set(data.studyInstanceUID, raw);
        current = fallback;
        currentBackend = 'localstorage';
        return;
      }
      throw err;
    }
  };

  return {
    get backend() {
      return currentBackend;
    },
    saveStudy,
    async loadStudy(studyInstanceUID: string) {
      const raw = await current.get(studyInstanceUID);
      if (raw === null) return null;
      // A corrupt entry is reported, not silently skipped: the caller
      // surfaces the error and the entry stays until explicitly cleared.
      return deserializeStudyData(raw);
    },
    async loadAll() {
      const out: StudyPersistenceData[] = [];
      for (const key of await current.keys()) {
        // Skip non-study namespaced keys (the audit log lives in this
        // shared store — see NON_STUDY_KEY_PREFIX above). Its value is
        // a JSON array of events, not a study record; deserialising it
        // as one throws and would break the whole load (Defect 3,
        // Milestone C headless check: recording audit events made
        // reload persistence fail). Skipping these keys is NOT the
        // corrupt-entry path: a UID-keyed entry with bad content
        // still throws in loadStudy below and is reported, not skipped.
        if (key.startsWith(NON_STUDY_KEY_PREFIX)) continue;
        const data = await this.loadStudy(key);
        if (data) out.push(data);
      }
      return out;
    },
    async clearStudy(studyInstanceUID: string) {
      await current.remove(studyInstanceUID);
    },
    async clearAll() {
      for (const key of await current.keys()) {
        await current.remove(key);
      }
    },
  };
}

/** Default store for the App (resolved lazily at first use, not at import). */
let defaultStore: PersistenceStore | null = null;
export function getPersistenceStore(): PersistenceStore {
  if (!defaultStore) defaultStore = createPersistenceStore();
  return defaultStore;
}
