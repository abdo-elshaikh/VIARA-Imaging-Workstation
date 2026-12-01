/**
 * cache.test.ts — Milestone F4 unit tests for cache.ts.
 *
 * Budgets are the declared F4 values (default 512 MB); the tests use
 * tiny budgets so eviction is exercised without allocating real
 * images. No Cornerstone dependency — the LRU wraps the abstract
 * `ImageByteStore` (in-memory store here).
 */

import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CACHE_BUDGET_BYTES,
  decodedImageBytes,
  LruImageCache,
  PrefetchPlanner,
  createMemoryByteStore,
  isLoadStale,
  measuredImageBytes,
} from './cache';

describe('LruImageCache — budget', () => {
  it('default budget is the declared 512 MB', () => {
    expect(DEFAULT_CACHE_BUDGET_BYTES).toBe(512 * 1024 * 1024);
    const cache = new LruImageCache(createMemoryByteStore());
    expect(cache.budget).toBe(512 * 1024 * 1024);
  });

  it('never leaves the cache above budget after over-budget puts', () => {
    const cache = new LruImageCache(createMemoryByteStore(), 100);
    cache.put('a', 60);
    cache.put('b', 60);
    expect(cache.sizeBytes()).toBeLessThanOrEqual(100);
    expect(cache.count()).toBe(1);
    expect(cache.has('b')).toBe(true);
    cache.put('c', 60);
    cache.put('d', 60);
    expect(cache.sizeBytes()).toBeLessThanOrEqual(100);
    expect(cache.count()).toBe(1);
  });

  it('evicts least-recently-used first across many puts', () => {
    const cache = new LruImageCache(createMemoryByteStore(), 100);
    cache.put('a', 40);
    cache.put('b', 40);
    const result = cache.put('c', 40);
    expect(result.stored).toBe(true);
    expect(result.evicted).toEqual(['a']);
    expect(cache.sizeBytes()).toBe(80);
    expect(cache.has('a')).toBe(false);
    expect(cache.has('b')).toBe(true);
    expect(cache.has('c')).toBe(true);
  });

  it('refuses a single item larger than the whole budget and leaves the cache unchanged', () => {
    const cache = new LruImageCache(createMemoryByteStore(), 100);
    cache.put('a', 40);
    cache.put('b', 40);
    const result = cache.put('huge', 101);
    expect(result.stored).toBe(false);
    expect(result.evicted).toEqual([]);
    expect(cache.sizeBytes()).toBe(80);
    expect(cache.count()).toBe(2);
    expect(cache.has('huge')).toBe(false);
  });

  it('re-putting an existing id updates its size and does not double-count', () => {
    const cache = new LruImageCache(createMemoryByteStore(), 100);
    cache.put('a', 40);
    cache.put('b', 40);
    cache.put('a', 30);
    expect(cache.sizeBytes()).toBe(70);
    expect(cache.count()).toBe(2);
    expect(cache.get('a')).toBe(30);
  });

  it('rejects a non-positive budget and negative byte sizes', () => {
    expect(() => new LruImageCache(createMemoryByteStore(), 0)).toThrow(RangeError);
    const cache = new LruImageCache(createMemoryByteStore(), 100);
    expect(() => cache.put('a', -1)).toThrow(RangeError);
  });

  it('B-15: eviction fires and the count FALLS under a small-budget override (real per-image bytes)', () => {
    // 8 KB per phantom image (64x64x2 bytes, the real decoded size);
    // a 24 KB budget holds 3 images — the 4th put must evict the LRU.
    const budget = 3 * 8192;
    const cache = new LruImageCache(createMemoryByteStore(), budget);
    const bytes = decodedImageBytes(64, 64, 16);
    expect(bytes).toBe(8192);
    const r1 = cache.put('img-0', bytes);
    const r2 = cache.put('img-1', bytes);
    const r3 = cache.put('img-2', bytes);
    expect(r1.evicted).toEqual([]);
    expect(r2.evicted).toEqual([]);
    expect(r3.evicted).toEqual([]);
    expect(cache.count()).toBe(3);
    expect(cache.sizeBytes()).toBe(24576);
    const r4 = cache.put('img-3', bytes);
    expect(r4.stored).toBe(true);
    expect(r4.evicted).toEqual(['img-0']);
    expect(cache.count()).toBe(3); // count falls back instead of growing to 4
    expect(cache.sizeBytes()).toBe(24576);
    expect(cache.has('img-0')).toBe(false);
    expect(cache.has('img-3')).toBe(true);
  });

  it('B-15: a 512 MB budget load evicts once the budget is crossed (large synthetic load)', () => {
    // 512x512x2 = 512 KB per clinical-size image; 1024 images fit in
    // 512 MB exactly, the 1025th must evict. This is the scale the
    // browser never reached (0.4 MB max) — the policy itself holds.
    const cache = new LruImageCache(createMemoryByteStore());
    const bytes = decodedImageBytes(512, 512, 16);
    expect(bytes).toBe(524288);
    let evictedTotal = 0;
    for (let i = 0; i < 1025; i++) {
      const r = cache.put(`img-${i}`, bytes);
      evictedTotal += r.evicted.length;
    }
    expect(evictedTotal).toBe(1);
    expect(cache.count()).toBe(1024);
    expect(cache.sizeBytes()).toBe(512 * 1024 * 1024);
    expect(cache.has('img-0')).toBe(false);
    expect(cache.has('img-1024')).toBe(true);
  });

  it('decodedImageBytes uses 1 byte/sample at <=8 bits, 2 above', () => {
    expect(decodedImageBytes(64, 64, 8)).toBe(4096);
    expect(decodedImageBytes(64, 64, 16)).toBe(8192);
    expect(decodedImageBytes(256, 256, 16)).toBe(131072);
    expect(decodedImageBytes(undefined, undefined)).toBe(4096); // 64x64 default, 1 byte
  });
});

describe('measuredImageBytes (B-15: real bytes, not estimates)', () => {
  it('prefers the decoded getPixelData().byteLength', () => {
    const image = {
      getPixelData: () => new Uint8Array(12345),
      sizeInBytes: 99999,
      rows: 64,
      columns: 64,
      bitsStored: 16,
    };
    expect(measuredImageBytes(image)).toEqual({ bytes: 12345, measured: true });
  });

  it('falls back to Cornerstone sizeInBytes when there is no pixel accessor', () => {
    const image = { sizeInBytes: 524288, rows: 512, columns: 512, bitsStored: 16 };
    expect(measuredImageBytes(image)).toEqual({ bytes: 524288, measured: true });
  });

  it('falls back to the header estimate (measured:false) when nothing measured exists', () => {
    expect(measuredImageBytes({ rows: 512, columns: 512, bitsStored: 16 })).toEqual({
      bytes: 524288,
      measured: false,
    });
    expect(measuredImageBytes(null)).toEqual({ bytes: 4096, measured: false });
    expect(measuredImageBytes(undefined)).toEqual({ bytes: 4096, measured: false });
  });

  it('a throwing getPixelData falls through instead of throwing', () => {
    const image = {
      getPixelData: () => {
        throw new Error('loader exploded');
      },
      sizeInBytes: 777,
    };
    expect(measuredImageBytes(image)).toEqual({ bytes: 777, measured: true });
  });

  it('an empty pixel payload falls through to sizeInBytes', () => {
    const image = {
      getPixelData: () => new Uint8Array(0),
      sizeInBytes: 4242,
    };
    expect(measuredImageBytes(image)).toEqual({ bytes: 4242, measured: true });
  });

  it('measured bytes agree with the header estimate for uncompressed 16-bit data', () => {
    // 512x512x2: the number the LRU charges for a clinical-size slice.
    const image = {
      getPixelData: () => new Uint16Array(512 * 512),
      rows: 512,
      columns: 512,
      bitsStored: 16,
    };
    const measured = measuredImageBytes(image);
    expect(measured.measured).toBe(true);
    expect(measured.bytes).toBe(decodedImageBytes(512, 512, 16));
    expect(measured.bytes).toBe(524288);
  });
});

describe('LruImageCache — LRU order', () => {
  it('a recently-used entry survives eviction', () => {
    const cache = new LruImageCache(createMemoryByteStore(), 100);
    cache.put('a', 40);
    cache.put('b', 40);
    cache.get('a'); // 'a' is now most recently used; 'b' is LRU
    const result = cache.put('c', 40);
    expect(result.evicted).toEqual(['b']);
    expect(cache.has('a')).toBe(true);
    expect(cache.has('b')).toBe(false);
    expect(cache.has('c')).toBe(true);
  });

  it('a re-put refreshes recency', () => {
    const cache = new LruImageCache(createMemoryByteStore(), 100);
    cache.put('a', 40);
    cache.put('b', 40);
    cache.put('a', 40); // re-put 'a' -> 'b' becomes LRU
    const result = cache.put('c', 40);
    expect(result.evicted).toEqual(['b']);
    expect(cache.has('a')).toBe(true);
  });

  it('has() does not refresh recency, get() does', () => {
    const cache = new LruImageCache(createMemoryByteStore(), 100);
    cache.put('a', 40);
    cache.put('b', 40);
    expect(cache.has('a')).toBe(true); // must NOT refresh 'a'
    const result = cache.put('c', 40);
    expect(result.evicted).toEqual(['a']);
  });

  it('get() returns undefined for a missing id and does not create it', () => {
    const cache = new LruImageCache(createMemoryByteStore(), 100);
    expect(cache.get('missing')).toBeUndefined();
    expect(cache.count()).toBe(0);
  });

  it('evict() removes one entry and frees its bytes; evicting a missing id is a no-op', () => {
    const cache = new LruImageCache(createMemoryByteStore(), 100);
    cache.put('a', 40);
    cache.put('b', 40);
    expect(cache.evict('a')).toBe(true);
    expect(cache.sizeBytes()).toBe(40);
    expect(cache.has('a')).toBe(false);
    expect(cache.evict('a')).toBe(false);
    expect(cache.sizeBytes()).toBe(40);
  });

  it('clear() empties the cache', () => {
    const cache = new LruImageCache(createMemoryByteStore(), 100);
    cache.put('a', 40);
    cache.put('b', 40);
    cache.clear();
    expect(cache.sizeBytes()).toBe(0);
    expect(cache.count()).toBe(0);
    expect(cache.has('a')).toBe(false);
  });
});

describe('PrefetchPlanner.nextToPrefetch', () => {
  it('returns at most the next 2 indices forward', () => {
    expect(PrefetchPlanner.nextToPrefetch(5, 200, 1)).toEqual([6, 7]);
  });

  it('returns at most the next 2 indices backward', () => {
    expect(PrefetchPlanner.nextToPrefetch(5, 200, -1)).toEqual([4, 3]);
  });

  it('never returns the current frame', () => {
    for (const dir of [1, -1] as const) {
      expect(PrefetchPlanner.nextToPrefetch(10, 200, dir)).not.toContain(10);
    }
  });

  it('stops at the end of the stack (forward)', () => {
    expect(PrefetchPlanner.nextToPrefetch(199, 200, 1)).toEqual([]);
    expect(PrefetchPlanner.nextToPrefetch(198, 200, 1)).toEqual([199]);
  });

  it('stops at the start of the stack (backward)', () => {
    expect(PrefetchPlanner.nextToPrefetch(0, 200, -1)).toEqual([]);
    expect(PrefetchPlanner.nextToPrefetch(1, 200, -1)).toEqual([0]);
  });

  it('returns [] with no scroll direction', () => {
    expect(PrefetchPlanner.nextToPrefetch(5, 200, 0)).toEqual([]);
  });

  it('returns [] for an out-of-range current index or an empty stack', () => {
    expect(PrefetchPlanner.nextToPrefetch(-1, 200, 1)).toEqual([]);
    expect(PrefetchPlanner.nextToPrefetch(200, 200, 1)).toEqual([]);
    expect(PrefetchPlanner.nextToPrefetch(0, 0, 1)).toEqual([]);
    expect(PrefetchPlanner.nextToPrefetch(0, 1, 1)).toEqual([]);
  });
});

describe('isLoadStale', () => {
  it('a load whose token matches the current token is not stale', () => {
    expect(isLoadStale(3, 3)).toBe(false);
    expect(isLoadStale('tok-a', 'tok-a')).toBe(false);
  });

  it('a load whose token no longer matches is stale and must be discarded', () => {
    expect(isLoadStale(2, 3)).toBe(true);
    expect(isLoadStale('tok-old', 'tok-new')).toBe(true);
  });

  it('a load started before any current token exists is stale', () => {
    expect(isLoadStale(undefined, 1)).toBe(true);
  });
});
