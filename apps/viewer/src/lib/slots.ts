/**
 * slots.ts — Phase 2 extraction (step 1) from App.tsx.
 *
 * Viewport-slot state: the per-slot assignment (which study/series a
 * slot shows), the per-slot display state (VOI, invert, cine, frame),
 * and the layout → slot-count/column mapping. Pure functions only;
 * moved byte-identical from App.tsx (DEFAULT_VOI, SlotAssignment,
 * SlotState, defaultSlotState, layoutSlots, layoutColumns) — no
 * behaviour change, no numerical change. The default VOI (WW 400 /
 * WL 40) is the declared initial windowing; the default cine rate
 * (8 fps) is the declared first-import default (RB-B-08 notes the
 * file-recommended rate seeds it only on assignSeriesToSlot, not
 * here — that behaviour is preserved, not fixed, by this move).
 */

import { gridSpecForLayout, type LayoutId } from '../components/Toolbar';
import type { Voi } from '../components/Viewport';

export const DEFAULT_VOI: Voi = { windowWidth: 400, windowCenter: 40 };

export interface SlotAssignment {
  studyUID: string;
  seriesUID: string;
}

export interface SlotState {
  voi: Voi;
  invert: boolean;
  cinePlaying: boolean;
  cineFps: number;
  frameIndex: number;
}

export function defaultSlotState(voi: Voi = DEFAULT_VOI): SlotState {
  return { voi, invert: false, cinePlaying: false, cineFps: 8, frameIndex: 0 };
}

export function layoutSlots(layout: LayoutId, customGrid?: { rows: number; cols: number }): number {
  return gridSpecForLayout(layout, customGrid).slots;
}

export function layoutColumns(layout: LayoutId, customGrid?: { rows: number; cols: number }): number {
  return gridSpecForLayout(layout, customGrid).columns;
}
