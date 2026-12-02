/**
 * Type declarations for dicom-patch.mjs (used by
 * src/lib/dicomweb.test.ts and src/lib/dicomweb-lut.test.ts, and by
 * the P4 v0.2.0 integration probe). The .mjs itself uses Node
 * built-ins only. Buffers are typed as Uint8Array: at runtime Node
 * hands back Buffers (a Uint8Array subclass), and the patcher only
 * relies on Uint8Array behaviour.
 */

export interface DicomTagValue {
  /** VR as carried in the file (null for Implicit VR datasets). */
  vr: string | null;
  /** Raw value bytes. */
  value: Uint8Array;
}

export interface DicomPatchChange {
  /** 8-hex-digit tag, e.g. '0020000d'. */
  tag: string;
  /** VR to encode with (e.g. 'UI', 'LO', 'US'). */
  vr: string;
  /** New value: string for string VRs, number for US/SS/UL/SL/IS. */
  value: string | number;
}

/**
 * Read top-level tag values of a Part-10 file. Absent tags are
 * absent from the map (never null-padded guesses).
 */
export function readDicomTags(buffer: Uint8Array, tagKeys: readonly string[]): Map<string, DicomTagValue>;

/** Decode a tag value read by readDicomTags as a trimmed string. */
export function tagAsString(entry: DicomTagValue | undefined): string | undefined;

/**
 * Decode a US/SS (uint16 LE) or IS (ASCII integer) tag value.
 * `vrHint` supplies the VR for Implicit VR files.
 */
export function tagAsNumber(entry: DicomTagValue | undefined, vrHint?: string): number | undefined;

/** Extract raw PixelData bytes (single-frame, uncompressed files). */
export function readPixelDataBytes(buffer: Uint8Array): Uint8Array;

/**
 * Clone a Part-10 file with tags replaced or inserted (ascending tag
 * order). MediaStorageSOPInstanceUID (0002,0003) follows a changed
 * SOPInstanceUID (0008,0018); (0002,0000) is recomputed. The input
 * is never mutated.
 */
export function patchDicom(buffer: Uint8Array, changes: readonly DicomPatchChange[]): Uint8Array;
