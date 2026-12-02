/**
 * segExportSelection.ts — Phase 2 extraction (step 5) from App.tsx.
 *
 * Pure selection logic behind `handleExportDicomSeg`: which of the
 * study's segments match the built volume's dimensions (a segment
 * from another geometry must never be encoded into this volume's
 * SEG — the encoder would throw on mask-length mismatch), the
 * 1-based segment descriptors handed to `buildDicomSegBytes`, and
 * the download filename. Moved byte-identical — no behaviour
 * change. The volume build, the encoder call, and the download
 * itself stay in App.tsx; this module only decides WHAT is
 * exported. (RB-B-04 / RB-B-07 — the missing ReferencedSeriesSequence
 * and regenerated FrameOfReferenceUID — were encoder-call gaps, not
 * selection gaps; `segExportMetadata` below, added in Phase 3, closes
 * them by deriving the reference metadata from the source series.)
 */

import type { DicomSegMetadata } from './dicomSeg';
import type { Study } from './dicom';
import type { DicomSegSegmentInput } from './dicomSeg';
import type { SegmentRecord } from './persistence';
import type { Volume } from './volume';

/** Segments whose mask geometry matches the built volume exactly. */
export function matchingSegmentsForVolume(
  studySegments: SegmentRecord[],
  volume: Volume,
): SegmentRecord[] {
  return studySegments.filter(
    (s) =>
      s.rows === volume.rows &&
      s.columns === volume.columns &&
      s.slices === volume.slices,
  );
}

/** 1-based segment descriptors for `buildDicomSegBytes`, in order. */
export function segExportDescriptors(
  matchingSegments: SegmentRecord[],
): DicomSegSegmentInput[] {
  return matchingSegments.map((s, idx) => ({
    segmentNumber: idx + 1,
    label: s.name,
    mask: s.mask,
  }));
}

/** Download filename for a SEG export of a study. */
export function segExportFileName(studyInstanceUID: string): string {
  return `viara-seg-${studyInstanceUID.slice(-8)}.dcm`;
}

/**
 * RB-B-04 + RB-B-07 (Phase 3, 2026-12-02) — the reference metadata
 * for a DICOM SEG export, derived from the SOURCE series the segment
 * was drawn on:
 * - `referencedSeriesUID`: the source series UID.
 * - `sourceSopInstanceUIDs`: the source series' SOP Instance UIDs,
 *   in image order, skipping images without one (a SEG cannot
 *   reference an imageless SOP). The encoder writes exactly this set
 *   into ReferencedSeriesSequence / ReferencedInstanceSequence.
 * - `sourceSopClassUID`: the first source image's SOP Class UID
 *   (the class the Referenced SOP Instance UIDs belong to).
 * - `frameOfReferenceUID`: the first source image's Frame of
 *   Reference UID — the SEG must share the source frame of
 *   reference, not regenerate one (undefined when the source carries
 *   none; the encoder then regenerates, as before).
 * Returns null when the source series is absent or has no SOP UIDs;
 * the caller then falls back to referencing the series UID alone
 * (no ReferencedSeriesSequence, as before) rather than failing the
 * export.
 */
export function segExportMetadata(
  study: Study | undefined,
  sourceSeriesUID: string,
): Pick<
  DicomSegMetadata,
  | 'referencedSeriesUID'
  | 'sourceSopInstanceUIDs'
  | 'sourceSopClassUID'
  | 'frameOfReferenceUID'
> | null {
  const series = study?.series.find((s) => s.seriesInstanceUID === sourceSeriesUID);
  const images = series?.images ?? [];
  const sourceSopInstanceUIDs = images
    .map((i) => i.sopInstanceUID)
    .filter((u): u is string => !!u);
  if (images.length === 0 || sourceSopInstanceUIDs.length === 0) return null;
  return {
    referencedSeriesUID: sourceSeriesUID,
    sourceSopInstanceUIDs,
    sourceSopClassUID: images[0]?.sopClassUID,
    frameOfReferenceUID: images[0]?.frameOfReferenceUID,
  };
}
