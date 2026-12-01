import { describe, expect, it } from 'vitest';
import {
  getEntryTiming,
  getModuleInitMs,
  publishEntryTiming,
  recordFirstPaint,
  recordMount,
  resetEntryTimingForTests,
} from './entryTiming';

describe('entryTiming', () => {
  it('module init is a finite non-negative ms timestamp', () => {
    const init = getModuleInitMs();
    expect(init).toBeDefined();
    expect(Number.isFinite(init)).toBe(true);
    expect(init!).toBeGreaterThanOrEqual(0);
  });

  it('mount is recorded once and timeToMountMs is finite and >= 0', () => {
    resetEntryTimingForTests();
    const first = recordMount();
    const second = recordMount();
    expect(first).toBeDefined();
    expect(second).toBe(first);
    const timing = getEntryTiming();
    expect(timing).not.toBeNull();
    expect(timing!.mountMs).toBe(first);
    expect(Number.isFinite(timing!.timeToMountMs)).toBe(true);
    expect(timing!.timeToMountMs!).toBeGreaterThanOrEqual(0);
    resetEntryTimingForTests();
  });

  it('publishes timing numbers only to an injectable target (no patient data)', () => {
    resetEntryTimingForTests();
    recordMount();
    recordFirstPaint();
    const target: Record<string, unknown> = {};
    expect(publishEntryTiming(target)).toBe(true);
    const published = target.__viaraEntryTiming as Record<string, unknown>;
    expect(published).toBeDefined();
    // Timing numbers only: every value is a finite number.
    for (const value of Object.values(published)) {
      expect(typeof value).toBe('number');
      expect(Number.isFinite(value as number)).toBe(true);
    }
    expect('studyInstanceUID' in published).toBe(false);
    expect('token' in published).toBe(false);
    resetEntryTimingForTests();
  });

  it('publishing without a window and without a target returns false instead of throwing', () => {
    resetEntryTimingForTests();
    recordMount();
    // In the node test env there is no window; no target => no destination.
    expect(publishEntryTiming()).toBe(false);
    resetEntryTimingForTests();
  });

  it('PERF-002: timeToFirstPaintMs is never negative when the shell painted before module init', () => {
    resetEntryTimingForTests();
    recordMount();
    const init = getModuleInitMs()!;
    // Fake a paint entry EARLIER than module init (the real browser
    // case: the pre-JS shell paints before the bundle is imported).
    const realGetEntries = performance.getEntriesByType.bind(performance);
    (performance as unknown as { getEntriesByType: (type: string) => PerformanceEntry[] }).getEntriesByType =
      () => [{ name: 'first-paint', startTime: Math.max(0, init - 250) } as unknown as PerformanceEntry];
    try {
      recordFirstPaint();
    } finally {
      (performance as unknown as { getEntriesByType: (type: string) => PerformanceEntry[] }).getEntriesByType = realGetEntries;
    }
    const timing = getEntryTiming();
    expect(timing).not.toBeNull();
    expect(timing!.firstPaintMs).toBeDefined();
    // The shell paint is still reported (navigation-relative), but the
    // derived "time since module init" is omitted — never negative.
    expect(timing!.timeToFirstPaintMs).toBeUndefined();
    resetEntryTimingForTests();
  });

  it('timeToFirstPaintMs is present when the paint entry is at/after module init', () => {
    resetEntryTimingForTests();
    recordMount();
    const init = getModuleInitMs()!;
    const realGetEntries = performance.getEntriesByType.bind(performance);
    (performance as unknown as { getEntriesByType: (type: string) => PerformanceEntry[] }).getEntriesByType =
      () => [{ name: 'first-paint', startTime: init + 120 } as unknown as PerformanceEntry];
    try {
      recordFirstPaint();
    } finally {
      (performance as unknown as { getEntriesByType: (type: string) => PerformanceEntry[] }).getEntriesByType = realGetEntries;
    }
    const timing = getEntryTiming();
    expect(timing!.timeToFirstPaintMs).toBeCloseTo(120, 5);
    resetEntryTimingForTests();
  });
});
