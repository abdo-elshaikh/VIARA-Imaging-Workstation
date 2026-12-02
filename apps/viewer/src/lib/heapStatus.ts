/**
 * heapStatus.ts — Phase 2 extraction (step 2) from App.tsx.
 *
 * The status-line heap readout (A5-11): the 512 MB LRU figure is
 * never mistaken for the whole memory envelope, so the live JS heap
 * (performance.memory, Chromium-only) is shown next to it. Moved
 * byte-identical from App.tsx's `heapStatusPart` callback — the
 * only change is splitting the pure formatting (`formatHeapStatus`)
 * from the environment read (`readHeapStatusPart`), so the format
 * is unit-testable without a browser. When performance.memory is
 * unavailable the heap part is omitted (empty string), exactly as
 * before.
 */

export function formatHeapStatus(usedJSHeapSize: unknown): string {
  if (typeof usedJSHeapSize === 'number' && Number.isFinite(usedJSHeapSize)) {
    return ` · heap ${(usedJSHeapSize / 1048576).toFixed(1)} MB`;
  }
  return '';
}

export function readHeapStatusPart(): string {
  try {
    const mem = (performance as unknown as { memory?: { usedJSHeapSize?: number } }).memory;
    const used = mem?.usedJSHeapSize;
    return formatHeapStatus(used);
  } catch {
    /* performance.memory unavailable — omit the heap part. */
    return '';
  }
}
