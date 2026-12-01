/**
 * hanging.ts — Hanging Protocol Engine (Milestone F1).
 *
 * Protocols are DATA (rules + display-set selectors), not code paths
 * per modality — see docs/reverse-engineering/17-system-architecture.md
 * §3 "Hanging Protocol Engine" and §4 (Hanging Protocol Engine ↔
 * Workspace Manager: `resolveProtocol(study) → { layout, displaySets[] }`).
 *
 * A protocol NEVER decides which series matter clinically. It only
 * arranges display: which layout grid to use, and which kind of
 * display set goes in each viewport slot. Clinical relevance of a
 * series is the radiologist's (and the study/series manager's)
 * decision; this module only says "slot N shows the axial stack" or
 * "slot N shows the next series in order".
 *
 * Pure module: no Cornerstone, no React, no DOM, no I/O. Resolution
 * never throws and never returns an error for an unknown or missing
 * modality — it falls back to the 1×1 default protocol.
 */

import type { LayoutId } from '../components/Toolbar';
import type { Study } from './dicom';

/** How a display set picks the series it shows. */
export type SeriesSelector =
  | 'first'
  | 'axial'
  | 'mpr'
  | 'all';

export interface DisplaySet {
  /**
   * - 'first': the study's first series.
   * - 'axial': the axial stack of the (first) volumetric series.
   * - 'mpr': an MPR pane (axial / coronal / sagittal) derived from
   *   the volumetric series; the coordinator assigns one plane per
   *   slot in order.
   * - 'all': the next series in study order not already assigned to
   *   an earlier slot (multi-series layouts).
   */
  seriesSelector: SeriesSelector;
  /** Zero-based slot index in the layout grid. */
  viewportSlot: number;
}

export interface HangingProtocol {
  id: string;
  name: string;
  /**
   * DICOM modalities this protocol applies to (uppercase in the data;
   * matching is case-insensitive). Empty means "default fallback",
   * matched only when no modality-specific protocol matches.
   */
  modality: string[];
  layout: LayoutId;
  displaySets: DisplaySet[];
}

export const DEFAULT_PROTOCOL_ID = 'default-1x1';

const DEFAULT_PROTOCOL: HangingProtocol = {
  id: DEFAULT_PROTOCOL_ID,
  name: 'Default — Single viewport',
  modality: [],
  layout: '1x1',
  displaySets: [{ seriesSelector: 'first', viewportSlot: 0 }],
};

/**
 * The protocol catalogue. Order matters only for the picker listing;
 * lookup is by modality match, not by position.
 */
const PROTOCOLS: HangingProtocol[] = [
  {
    id: 'ct-2x2-mpr',
    name: 'CT — Axial + MPR',
    modality: ['CT'],
    layout: '2x2',
    displaySets: [
      { seriesSelector: 'axial', viewportSlot: 0 },
      { seriesSelector: 'mpr', viewportSlot: 1 },
      { seriesSelector: 'mpr', viewportSlot: 2 },
      { seriesSelector: 'mpr', viewportSlot: 3 },
    ],
  },
  {
    id: 'mr-2x2-multiseries',
    name: 'MR — Multi-series',
    modality: ['MR'],
    layout: '2x2',
    displaySets: [
      { seriesSelector: 'first', viewportSlot: 0 },
      { seriesSelector: 'all', viewportSlot: 1 },
      { seriesSelector: 'all', viewportSlot: 2 },
      { seriesSelector: 'all', viewportSlot: 3 },
    ],
  },
  {
    id: 'dx-1x1',
    name: 'DX / CR — Single image',
    modality: ['DX', 'CR'],
    layout: '1x1',
    displaySets: [{ seriesSelector: 'first', viewportSlot: 0 }],
  },
  {
    id: 'us-1x2',
    name: 'US — Dual',
    modality: ['US'],
    layout: '1x2',
    displaySets: [
      { seriesSelector: 'first', viewportSlot: 0 },
      { seriesSelector: 'all', viewportSlot: 1 },
    ],
  },
  DEFAULT_PROTOCOL,
];

/** All protocols, including the default fallback, in picker order. */
export function listProtocols(): HangingProtocol[] {
  return [...PROTOCOLS];
}

/** Look up one protocol by id. Returns null for an unknown id. */
export function getProtocolById(id: string | null | undefined): HangingProtocol | null {
  if (!id) return null;
  return PROTOCOLS.find((p) => p.id === id) ?? null;
}

/** Normalise a modality for matching: trimmed, upper-case, or '' when absent. */
function normaliseModality(modality: string | null | undefined): string {
  return (modality ?? '').trim().toUpperCase();
}

/**
 * Protocol for one modality string. Unknown, empty, or missing
 * modality returns the 1×1 default protocol — never an error, never null.
 */
export function protocolForModality(
  modality: string | null | undefined,
): HangingProtocol {
  const wanted = normaliseModality(modality);
  if (wanted) {
    const match = PROTOCOLS.find(
      (p) => p.modality.length > 0 && p.modality.some((m) => m.toUpperCase() === wanted),
    );
    if (match) return match;
  }
  return DEFAULT_PROTOCOL;
}

/**
 * Resolve the hanging protocol for a study. Modality is taken from
 * `study.modalities[0]` when present, else the first series'
 * modality, else absent. A null/undefined study, an unknown modality,
 * or a missing modality all resolve to the 1×1 default protocol —
 * never an error.
 */
export function resolveProtocol(study: Study | null | undefined): HangingProtocol {
  const fromStudy = study?.modalities?.find((m) => normaliseModality(m) !== '');
  const fromSeries = !fromStudy
    ? study?.series?.find((s) => normaliseModality(s.modality) !== '')?.modality
    : undefined;
  return protocolForModality(fromStudy ?? fromSeries ?? null);
}
