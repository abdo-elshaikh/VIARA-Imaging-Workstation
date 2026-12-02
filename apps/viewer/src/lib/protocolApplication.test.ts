/**
 * protocolApplication.test.ts — Phase 2 step 6 characterization tests.
 *
 * Pins the hanging-protocol application plan BEFORE it was moved out
 * of App.tsx into lib/protocolApplication.ts: override resolution
 * and fallback, the slot-0 first-series assignment, the 'all'
 * walk (including consume-on-skip), the slot-bounds check, and the
 * MPR view-mode rule. Written against the App.tsx originals; a
 * failure after the move means the move is wrong, not the test.
 */

import { describe, expect, it } from 'vitest';
import type { ParsedDicom, Study } from './dicom';
import { resolveProtocol } from './hanging';
import type { HangingProtocol } from './hanging';
import { resolveProtocolApplication } from './protocolApplication';

function study(seriesImages: number[], modality = 'CT'): Study {
  return {
    studyInstanceUID: 'S1',
    modalities: [modality],
    series: seriesImages.map((n, i) => ({
      seriesInstanceUID: `SE${i + 1}`,
      images: Array.from({ length: n }, (_, j) => ({
        imageId: `SE${i + 1}/${j}`,
      })) as ParsedDicom[],
    })),
  } as unknown as Study;
}

function protocol(
  id: string,
  layout: HangingProtocol['layout'],
  displaySets: HangingProtocol['displaySets'],
): HangingProtocol {
  return {
    id,
    name: id,
    modality: ['CT'],
    layout,
    displaySets,
  } as HangingProtocol;
}

const STACK_PROTO = () =>
  protocol('stack-proto', '1x2', [
    { seriesSelector: 'first', viewportSlot: 0 },
    { seriesSelector: 'all', viewportSlot: 1 },
  ]);

const MPR_PROTO = () =>
  protocol('mpr-proto', '2x2', [
    { seriesSelector: 'first', viewportSlot: 0 },
    { seriesSelector: 'mpr', viewportSlot: 1 },
    { seriesSelector: 'mpr', viewportSlot: 2 },
    { seriesSelector: 'mpr', viewportSlot: 3 },
  ]);

describe('protocolApplication — resolveProtocolApplication', () => {
  it('uses the override protocol and assigns slot 0 + the "all" walk', () => {
    const plan = resolveProtocolApplication(study([5, 4, 3]), 'stack-proto', [STACK_PROTO()]);
    expect(plan.protocol.id).toBe('stack-proto');
    expect(plan.firstSeries?.seriesInstanceUID).toBe('SE1');
    expect(plan.viewMode).toBe('stack');
    expect(plan.assignments).toEqual([
      { slot: 0, studyUID: 'S1', seriesUID: 'SE1' },
      { slot: 1, studyUID: 'S1', seriesUID: 'SE2' },
    ]);
  });

  it('MPR rule: an "mpr" display set + ≥2 images in the first series → mpr', () => {
    const plan = resolveProtocolApplication(study([5]), 'mpr-proto', [MPR_PROTO()]);
    expect(plan.viewMode).toBe('mpr');
    expect(plan.assignments).toEqual([{ slot: 0, studyUID: 'S1', seriesUID: 'SE1' }]);
  });

  it('MPR rule: an "mpr" display set + a single-image first series → stack', () => {
    const plan = resolveProtocolApplication(study([1]), 'mpr-proto', [MPR_PROTO()]);
    expect(plan.viewMode).toBe('stack');
  });

  it('MPR rule: no "mpr" display set, even with many images → stack', () => {
    const plan = resolveProtocolApplication(study([5, 4]), 'stack-proto', [STACK_PROTO()]);
    expect(plan.viewMode).toBe('stack');
  });

  it('"all" walk: each "all" display set consumes the next series in order', () => {
    const proto = protocol('walk', '2x2', [
      { seriesSelector: 'first', viewportSlot: 0 },
      { seriesSelector: 'all', viewportSlot: 1 },
      { seriesSelector: 'all', viewportSlot: 2 },
    ]);
    const plan = resolveProtocolApplication(study([5, 4, 3]), 'walk', [proto]);
    expect(plan.assignments).toEqual([
      { slot: 0, studyUID: 'S1', seriesUID: 'SE1' },
      { slot: 1, studyUID: 'S1', seriesUID: 'SE2' },
      { slot: 2, studyUID: 'S1', seriesUID: 'SE3' },
    ]);
  });

  it('"all" walk: an out-of-range slot still consumes its series (no re-take)', () => {
    const proto = protocol('skip', '1x1', [
      { seriesSelector: 'first', viewportSlot: 0 },
      { seriesSelector: 'all', viewportSlot: 1 },
      { seriesSelector: 'all', viewportSlot: 0 },
    ]);
    const plan = resolveProtocolApplication(study([5, 4, 3]), 'skip', [proto]);
    // SE2 is consumed by the out-of-range slot-1 display set and is
    // never assigned; the next "all" takes SE3 into slot 0.
    expect(plan.assignments).toEqual([
      { slot: 0, studyUID: 'S1', seriesUID: 'SE1' },
      { slot: 0, studyUID: 'S1', seriesUID: 'SE3' },
    ]);
  });

  it('"all" walk: stops assigning when the study runs out of series', () => {
    const plan = resolveProtocolApplication(study([5]), 'stack-proto', [STACK_PROTO()]);
    expect(plan.assignments).toEqual([{ slot: 0, studyUID: 'S1', seriesUID: 'SE1' }]);
  });

  it('no series: null first series and no assignments', () => {
    const plan = resolveProtocolApplication(study([]), 'stack-proto', [STACK_PROTO()]);
    expect(plan.firstSeries).toBeNull();
    expect(plan.assignments).toEqual([]);
  });

  it('unknown override id falls back to the modality-resolved protocol', () => {
    const s = study([5]);
    const plan = resolveProtocolApplication(s, 'no-such-protocol', [STACK_PROTO()]);
    expect(plan.protocol.id).toBe(resolveProtocol(s, [STACK_PROTO()]).id);
  });

  it('no override resolves the protocol from the study modality', () => {
    const s = study([5]);
    const plan = resolveProtocolApplication(s, null, [STACK_PROTO()]);
    expect(plan.protocol.id).toBe(resolveProtocol(s, [STACK_PROTO()]).id);
  });
});
