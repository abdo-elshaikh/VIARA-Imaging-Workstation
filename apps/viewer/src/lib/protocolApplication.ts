/**
 * protocolApplication.ts — Phase 2 extraction (step 6) from App.tsx.
 *
 * Pure plan behind `applyProtocolForStudy` (Milestone F1 hanging
 * protocols): given a study and an optional session override, decide
 * WHICH protocol applies, WHICH series goes to WHICH viewport slot,
 * and whether the view switches to MPR. Moved byte-identical — the
 * override fallback (unknown override id → modality-resolved
 * protocol), the 'all'-selector walk (each 'all' display set
 * consumes the next series in study order even when its slot is out
 * of range, so a later 'all' never re-takes the skipped series),
 * the slot-bounds check against the protocol layout, and the MPR
 * rule (an 'mpr' display set AND ≥2 images in the first series →
 * 'mpr', else 'stack') are unchanged. The module only plans; the
 * caller still owns the layout change, the slot assignments, and
 * the view-mode set — including the ordering that the layout change
 * and active-slot reset happen even when the study has no series
 * (the plan then carries `firstSeries: null` and no assignments,
 * and the caller returns early, exactly as before).
 */

import type { ViewMode } from '../components/Toolbar';
import type { Series, Study } from './dicom';
import {
  getProtocolById,
  resolveProtocol,
  type HangingProtocol,
} from './hanging';
import { layoutSlots } from './slots';

export interface ProtocolSlotAssignment {
  slot: number;
  studyUID: string;
  seriesUID: string;
}

export interface ProtocolApplication {
  protocol: HangingProtocol;
  firstSeries: Series | null;
  /** 'mpr' only when an 'mpr' display set exists AND the first series has ≥2 images. */
  viewMode: ViewMode;
  /** Slot 0 first, then the 'all'-selector walk, in application order. */
  assignments: ProtocolSlotAssignment[];
}

export function resolveProtocolApplication(
  study: Study,
  overrideId: string | null,
  customProtocols: readonly HangingProtocol[],
  customGrid?: { rows: number; cols: number },
): ProtocolApplication {
  const protocol = overrideId
    ? (getProtocolById(overrideId, customProtocols) ??
      resolveProtocol(study, customProtocols))
    : resolveProtocol(study, customProtocols);
  const firstSeries = study.series[0] ?? null;
  if (!firstSeries) {
    return { protocol, firstSeries: null, viewMode: 'stack', assignments: [] };
  }
  const hasMpr = protocol.displaySets.some((d) => d.seriesSelector === 'mpr');
  const viewMode: ViewMode = hasMpr && firstSeries.images.length >= 2 ? 'mpr' : 'stack';
  const assignments: ProtocolSlotAssignment[] = [
    { slot: 0, studyUID: study.studyInstanceUID, seriesUID: firstSeries.seriesInstanceUID },
  ];
  let nextSeriesIdx = 1;
  for (const ds of protocol.displaySets) {
    if (ds.seriesSelector !== 'all') continue;
    const series = study.series[nextSeriesIdx++];
    if (series && ds.viewportSlot < layoutSlots(protocol.layout, customGrid)) {
      assignments.push({
        slot: ds.viewportSlot,
        studyUID: study.studyInstanceUID,
        seriesUID: series.seriesInstanceUID,
      });
    }
  }
  return { protocol, firstSeries, viewMode, assignments };
}
