/**
 * heapStatus.test.ts — Phase 2 step 2 characterization tests.
 *
 * Pins the status-line heap formatting BEFORE it was moved out of
 * App.tsx into lib/heapStatus.ts: the exact string shape, the MB
 * conversion (1 MiB divisor, one decimal), and the omission rules
 * for missing / non-finite values.
 */

import { describe, expect, it } from 'vitest';
import { formatHeapStatus, readHeapStatusPart } from './heapStatus';

describe('heapStatus — formatHeapStatus', () => {
  it('formats bytes as MiB with one decimal, prefixed by " · heap "', () => {
    expect(formatHeapStatus(1048576)).toBe(' · heap 1.0 MB');
    expect(formatHeapStatus(1572864)).toBe(' · heap 1.5 MB');
    expect(formatHeapStatus(0)).toBe(' · heap 0.0 MB');
  });

  it('rounds to one decimal (half-up via toFixed)', () => {
    // 25.0 MB exactly, and a value that rounds up at one decimal.
    expect(formatHeapStatus(25 * 1048576)).toBe(' · heap 25.0 MB');
    expect(formatHeapStatus(1048576 * 1.05)).toBe(' · heap 1.1 MB');
  });

  it('omits the heap part for missing / non-numeric / non-finite input', () => {
    expect(formatHeapStatus(undefined)).toBe('');
    expect(formatHeapStatus(null)).toBe('');
    expect(formatHeapStatus('123')).toBe('');
    expect(formatHeapStatus(Number.NaN)).toBe('');
    expect(formatHeapStatus(Number.POSITIVE_INFINITY)).toBe('');
    expect(formatHeapStatus(Number.NEGATIVE_INFINITY)).toBe('');
    expect(formatHeapStatus({})).toBe('');
  });
});

describe('heapStatus — readHeapStatusPart', () => {
  it('returns a string that is empty when performance.memory is unavailable', () => {
    const part = readHeapStatusPart();
    expect(typeof part).toBe('string');
    // jsdom / node has no performance.memory, so the part is omitted.
    if (typeof (performance as unknown as { memory?: unknown }).memory === 'undefined') {
      expect(part).toBe('');
    } else {
      expect(part).toMatch(/^ · heap \d+\.\d MB$/);
    }
  });
});
