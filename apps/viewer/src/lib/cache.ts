/**
 * cache.ts — LRU image cache, prefetch planning and stale-load detection
 * (Milestone F4: performance / memory hardening).
 *
 * Pure module: no Cornerstone imports. `LruImageCache` wraps an
 * abstract byte store (`ImageByteStore`) so the eviction policy is
 * unit-testable without Cornerstone; the coordinator wires a real
 * Cornerstone-backed store around it (see the integration note in the
 * F4/F5 delivery report — App.tsx / dicom.ts are NOT touched here).
 *
 * Budgets are declared in artifacts/validation/milestone-f-tolerances.md:
 * default cache budget 512 MB; prefetch is the next 2 slices in the
 * scroll direction and must never block the current frame render.
 */

/** Default image-cache budget: 512 MB (F4 declared budget). */
export const DEFAULT_CACHE_BUDGET_BYTES = 512 * 1024 * 1024;

/** Number of slices prefetched ahead in the scroll direction (F4). */
export const PREFETCH_COUNT = 2;

/**
 * Abstract backing store for cached image bytes. The store holds the
 * byte size per imageId; the LRU order lives in `LruImageCache`.
 * A Cornerstone-backed implementation maps these onto the real
 * Cornerstone cache (`cache.isLoaded` / `cache.removeImageLoadObject`
 * / `cache.getImageLoadObject` — see cleanup.ts header for the exact
 * calls and their NOT_VERIFIED status); the in-memory implementation
 * below is what the unit tests use.
 */
export interface ImageByteStore {
  /** Byte size recorded for `id`, or `undefined` when not stored. */
  get(id: string): number | undefined;
  /** Record `bytes` for `id` (overwrite when already present). */
  set(id: string, bytes: number): void;
  /** Drop `id` from the store. No-op when absent. */
  delete(id: string): void;
  /** Drop every entry. */
  clear(): void;
  /** Number of stored entries. */
  size(): number;
}

/** In-memory `ImageByteStore` backed by a Map. */
export function createMemoryByteStore(): ImageByteStore {
  const entries = new Map<string, number>();
  return {
    get(id) {
      return entries.get(id);
    },
    set(id, bytes) {
      entries.set(id, bytes);
    },
    delete(id) {
      entries.delete(id);
    },
    clear() {
      entries.clear();
    },
    size() {
      return entries.size;
    },
  };
}

export interface PutResult {
  /** False when the item alone exceeds the budget and was refused. */
  stored: boolean;
  /** Ids evicted by this put, least-recently-used first. */
  evicted: string[];
}

/**
 * Byte-budgeted LRU cache over imageIds.
 *
 * - `put` evicts least-recently-used entries until the cache fits the
 *   budget; the cache is NEVER left above budget after a put.
 * - An item whose own byte size exceeds the whole budget is refused
 *   (`stored: false`) and the cache is left unchanged — storing it
 *   would violate the budget by itself.
 * - `get` marks the entry recently used (a cache hit refreshes LRU
 *   recency); `has` does not.
 * - Byte sizes are the caller's responsibility: pass the decoded
 *   image byte size (rows * columns * bytes-per-pixel, or the real
 *   Cornerstone image size when known), never a guessed constant.
 */
export class LruImageCache {
  private readonly store: ImageByteStore;
  private readonly budgetBytes: number;
  /** LRU order: insertion order = least-recently-used first. */
  private readonly order = new Map<string, number>();
  private bytesUsed = 0;

  constructor(store: ImageByteStore, budgetBytes: number = DEFAULT_CACHE_BUDGET_BYTES) {
    if (!Number.isFinite(budgetBytes) || budgetBytes <= 0) {
      throw new RangeError(`cache budget must be a positive byte count, got ${budgetBytes}`);
    }
    this.store = store;
    this.budgetBytes = budgetBytes;
  }

  get budget(): number {
    return this.budgetBytes;
  }

  /** Total bytes currently held. Never exceeds the budget. */
  sizeBytes(): number {
    return this.bytesUsed;
  }

  /** Number of entries currently held. */
  count(): number {
    return this.order.size;
  }

  has(id: string): boolean {
    return this.order.has(id);
  }

  /** Returns the recorded byte size, or `undefined` when not cached. Refreshes LRU recency on a hit. */
  get(id: string): number | undefined {
    const bytes = this.order.get(id);
    if (bytes === undefined) return undefined;
    // Refresh recency: delete + re-insert moves it to the newest end.
    this.order.delete(id);
    this.order.set(id, bytes);
    return bytes;
  }

  /**
   * Store `id` at `bytes`, evicting LRU entries as needed so the cache
   * ends within budget. Re-putting an existing id updates its size and
   * refreshes its recency.
   */
  put(id: string, bytes: number): PutResult {
    if (!Number.isFinite(bytes) || bytes < 0) {
      throw new RangeError(`image byte size must be a non-negative number, got ${bytes}`);
    }
    if (bytes > this.budgetBytes) {
      // A single image larger than the whole budget can never fit.
      return { stored: false, evicted: [] };
    }
    const evicted: string[] = [];
    const existing = this.order.get(id);
    if (existing !== undefined) {
      this.bytesUsed -= existing;
      this.order.delete(id);
    }
    while (this.bytesUsed + bytes > this.budgetBytes) {
      const lru = this.order.keys().next();
      if (lru.done) break; // cannot happen: bytes <= budget, so the loop ends
      const victim = lru.value;
      this.evictInternal(victim);
      evicted.push(victim);
    }
    this.order.set(id, bytes);
    this.store.set(id, bytes);
    this.bytesUsed += bytes;
    return { stored: true, evicted };
  }

  /**
   * Drop one entry. Returns true when an entry was removed.
   * Used by study-close cleanup (see cleanup.ts) and by explicit
   * eviction of a single imageId.
   */
  evict(id: string): boolean {
    if (!this.order.has(id)) return false;
    this.evictInternal(id);
    return true;
  }

  /** Drop every entry. */
  clear(): void {
    this.order.clear();
    this.store.clear();
    this.bytesUsed = 0;
  }

  private evictInternal(id: string): void {
    const bytes = this.order.get(id);
    if (bytes === undefined) return;
    this.order.delete(id);
    this.store.delete(id);
    this.bytesUsed -= bytes;
  }
}

/**
 * B-15 — real per-image byte size for the LRU budget. The decoded
 * pixel payload is rows × columns × bytes-per-sample (1 byte for
 * ≤8-bit stored data, 2 bytes above that).
 *
 * This is a HEADER-DERIVED ESTIMATE: it is exact for uncompressed
 * single-sample images (the decoded payload really is rows × columns
 * × bytes-per-sample), but it is not a measurement — it never looks
 * at decoded pixels, and it silently assumes 64×64 / 1 byte when the
 * header is missing rows/columns. It is the FALLBACK only.
 * The primary path is `measuredImageBytes()` below (decoded
 * `getPixelData().byteLength` from the loader, or Cornerstone's own
 * `sizeInBytes`); App records measured bytes wherever the loaded
 * image is available (prefetch path) — see the B-15 note in App.tsx.
 */
export function decodedImageBytes(
  rows: number | undefined,
  columns: number | undefined,
  bitsStored?: number,
): number {
  const r = rows ?? 64;
  const c = columns ?? 64;
  const bytesPerSample = bitsStored !== undefined && bitsStored > 8 ? 2 : 1;
  return r * c * bytesPerSample;
}

/**
 * A decoded image as the loader / Cornerstone presents it: the real
 * pixel payload when available, Cornerstone's own accounting, and
 * the header fields as a last resort.
 */
export interface DecodedImageLike {
  /** Decoded pixel payload; its byteLength IS the real image size. */
  getPixelData?: () => ArrayBufferView | undefined | null;
  /** Cornerstone's own per-image accounting (`IImage.sizeInBytes`). */
  sizeInBytes?: number;
  rows?: number;
  columns?: number;
  bitsStored?: number;
}

export interface MeasuredImageBytes {
  /** Bytes to charge against the LRU budget. */
  bytes: number;
  /** True when the value was measured from decoded pixels or from
   * Cornerstone's accounting; false when it fell back to the
   * header-derived `decodedImageBytes` estimate. */
  measured: boolean;
}

/**
 * B-15 — REAL per-image bytes for the LRU budget (not estimated).
 *
 * Preference order:
 *  1. `getPixelData().byteLength` — the decoded pixel payload
 *     itself, measured from the loader (what the prefetch path in
 *     App.tsx already records).
 *  2. `sizeInBytes` — Cornerstone's own per-image accounting.
 *  3. `decodedImageBytes(...)` — header-derived estimate, used ONLY
 *     when neither measured value exists; reported as
 *     `measured: false` so the caller (and any status line) can tell
 *     an estimate from a measurement.
 *
 * Never throws for a hostile/malformed image object: a throwing
 * `getPixelData` falls through to the next source.
 */
export function measuredImageBytes(
  image: DecodedImageLike | null | undefined,
): MeasuredImageBytes {
  if (image) {
    try {
      const pixels = image.getPixelData?.();
      if (
        pixels &&
        typeof pixels.byteLength === 'number' &&
        pixels.byteLength > 0
      ) {
        return { bytes: pixels.byteLength, measured: true };
      }
    } catch {
      /* a throwing loader falls through to sizeInBytes / estimate */
    }
    if (
      typeof image.sizeInBytes === 'number' &&
      Number.isFinite(image.sizeInBytes) &&
      image.sizeInBytes > 0
    ) {
      return { bytes: image.sizeInBytes, measured: true };
    }
    return {
      bytes: decodedImageBytes(image.rows, image.columns, image.bitsStored),
      measured: false,
    };
  }
  return { bytes: decodedImageBytes(undefined, undefined), measured: false };
}

/**
 * Prefetch planning (F4): the next `PREFETCH_COUNT` slice indices in
 * the scroll direction, never the current frame, never out of range.
 *
 * - `direction` is +1 (scrolling forward) or -1 (scrolling back);
 *   0 or any other value means "no direction known" and returns [].
 * - `currentIndex` outside [0, total) returns [] (defensive: an
 *   unknown position prefetches nothing rather than guessing).
 */
export class PrefetchPlanner {
  static nextToPrefetch(
    currentIndex: number,
    total: number,
    direction: 1 | -1 | 0,
  ): number[] {
    if (direction === 0) return [];
    if (!Number.isInteger(total) || total <= 0) return [];
    if (!Number.isInteger(currentIndex) || currentIndex < 0 || currentIndex >= total) {
      return [];
    }
    const out: number[] = [];
    for (let step = 1; step <= PREFETCH_COUNT; step++) {
      const idx = currentIndex + direction * step;
      if (idx < 0 || idx >= total) break;
      out.push(idx);
    }
    return out;
  }
}

/**
 * Cancellable-load guard (F4): a load whose token no longer matches
 * the current token is stale and must be discarded, never applied to
 * the viewport. Tokens are opaque (a monotonically increasing number
 * per navigation / study-open is the usual source); only equality
 * matters here.
 */
export function isLoadStale(loadToken: unknown, currentToken: unknown): boolean {
  return loadToken !== currentToken;
}
