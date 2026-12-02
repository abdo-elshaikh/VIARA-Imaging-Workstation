/**
 * slots.test.ts — Phase 2 step 1 characterization tests.
 *
 * Pins the behaviour of the slot-state block BEFORE it was moved out
 * of App.tsx into lib/slots.ts: default VOI, default slot state,
 * layout → slot-count/column mapping. These tests were written
 * against the App.tsx originals and must pass unchanged after the
 * move (if one fails after a move, the move is wrong, not the test).
 */

import { describe, expect, it } from 'vitest';
import {
  DEFAULT_VOI,
  defaultSlotState,
  layoutColumns,
  layoutSlots,
} from './slots';

describe('slots — default VOI', () => {
  it('default VOI is WW 400 / WL 40 (the declared initial windowing)', () => {
    expect(DEFAULT_VOI).toEqual({ windowWidth: 400, windowCenter: 40 });
  });
});

describe('slots — defaultSlotState', () => {
  it('defaults to the default VOI, not inverted, cine stopped at 8 fps, frame 0', () => {
    expect(defaultSlotState()).toEqual({
      voi: { windowWidth: 400, windowCenter: 40 },
      invert: false,
      cinePlaying: false,
      cineFps: 8,
      frameIndex: 0,
    });
  });

  it('accepts a custom VOI and keeps the other defaults', () => {
    const state = defaultSlotState({ windowWidth: 1500, windowCenter: -600 });
    expect(state.voi).toEqual({ windowWidth: 1500, windowCenter: -600 });
    expect(state.invert).toBe(false);
    expect(state.cinePlaying).toBe(false);
    expect(state.cineFps).toBe(8);
    expect(state.frameIndex).toBe(0);
  });

  it('returns a fresh slot object on each call, sharing the default VOI object', () => {
    const a = defaultSlotState();
    const b = defaultSlotState();
    expect(a).not.toBe(b);
    // The default VOI object itself is shared by design (default
    // parameter `voi = DEFAULT_VOI`); only the slot wrapper is fresh.
    expect(a.voi).toBe(b.voi);
    expect(a.voi).toBe(DEFAULT_VOI);
    a.frameIndex = 5;
    expect(b.frameIndex).toBe(0);
  });
});

describe('slots — layout mapping', () => {
  it('1x1 is one slot, one column', () => {
    expect(layoutSlots('1x1')).toBe(1);
    expect(layoutColumns('1x1')).toBe(1);
  });

  it('1x2 is two slots, two columns', () => {
    expect(layoutSlots('1x2')).toBe(2);
    expect(layoutColumns('1x2')).toBe(2);
  });

  it('2x1 is two slots, one column', () => {
    expect(layoutSlots('2x1')).toBe(2);
    expect(layoutColumns('2x1')).toBe(1);
  });

  it('2x2 is four slots, two columns', () => {
    expect(layoutSlots('2x2')).toBe(4);
    expect(layoutColumns('2x2')).toBe(2);
  });

  it('custom grid honours rows x cols', () => {
    expect(layoutSlots('custom', { rows: 3, cols: 2 })).toBe(6);
    expect(layoutColumns('custom', { rows: 3, cols: 2 })).toBe(2);
    expect(layoutSlots('custom', { rows: 1, cols: 3 })).toBe(3);
    expect(layoutColumns('custom', { rows: 1, cols: 3 })).toBe(3);
  });
});
