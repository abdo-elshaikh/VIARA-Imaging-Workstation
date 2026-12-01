/**
 * loaderCache.ts — wadouri loader-side caches (Wave 3 PERF-006).
 *
 * The app already purges the Cornerstone IMAGE cache on close
 * (`cache.purgeCache()`), but the dicom-image-loader keeps TWO more
 * caches that nothing ever purged, so heap grew ~+0.19 MB per
 * open/close cycle of the 5-slice phantom (10 cycles: 22.7 → 24.4 MB,
 * w5 method, forced GC each sample — reproduced exactly in Wave 3):
 *
 *  1. `wadouri.fileManager` — every imported File is pushed into an
 *     array and never removed (`add` returns `dicomfile:<index>`).
 *     `remove(index)` slots the entry to `undefined` WITHOUT shifting
 *     (indices of still-open studies stay valid) and `purge()`
 *     clears the whole array.
 *  2. `wadouri.dataSetCacheManager` — every LOADED image's parsed
 *     DICOM dataset is cached by URI, holding the whole file's
 *     byteArray (132 KB per phantom file). `purge()` drops all loaded
 *     datasets, pending promises and the byte counter. There is a
 *     per-URI `unload(uri)` but it is reference-counted (load
 *     increments, unload decrements, delete at 0) and the app does
 *     not track load counts — so single-study close does NOT touch
 *     the dataset cache (a miscount would either leak or drop a
 *     dataset another viewport still needs). Only close-all, where
 *     nothing remains open, purges it — mirroring the existing
 *     `cache.purgeCache()` rule.
 *
 * A3-08 / PERF-006 follow-up — NEVER call `fileManager.purge()`:
 * `purge()` resets the array, so the next import's files reuse
 * indices 0..N. In-flight loads from the CLOSED study (rapid-nav
 * stack loads and prefetches) complete AFTER the purge: `loadFileRequest`
 * captured the old File at request start and `dataSetCacheManager.load`
 * writes the parsed dataset into `loadedDataSets[uri]` on completion —
 * under the REUSED `dicomfile:<n>` URI. The new study's `loadImage`
 * then cache-hits the OLD study's dataset. Reproduced in Wave 3
 * (wave3-check W3-02): after a 50-slice import + rapid nav + close-all
 * + volume-phantom import, the MPR AvgIP read −274.7 HU instead of the
 * Python ground truth −40.5 HU — exactly 5 sphere slices replaced by
 * the uniform −1024 HU large-series data ((16×100 + 8×−1024)/24).
 * The fix below releases fileManager slots with `remove()` ONLY, so
 * the array never shortens and `add()` always issues a FRESH index
 * greater than every index ever issued in the session (ABA-safe):
 * a stale load can only ever poison an OLD, unreferenced URI.
 *
 * Verified against the INSTALLED @cornerstonejs/dicom-image-loader
 * source (`node_modules/.../wadouri/fileManager.js`,
 * `dataSetCacheManager.js`, `loadedDataSets.js`, `loadFileRequest.js`)
 * — both `purge` functions, the index-stable `remove`, the
 * request-start File capture and the completion-time cache write are
 * in the shipped code, and both namespaces are public exports of the
 * `wadouri` object. All calls are best-effort (try/catch at the call
 * site in App): a loader-cache failure must never break closing a study.
 */
import { wadouri, wadors } from '@cornerstonejs/dicom-image-loader';

/** Minimal shape of the loader namespaces this module touches. */
export interface LoaderFileManager {
  remove(index: number): void;
  purge(): void;
}
export interface LoaderDataSetCacheManager {
  unload?(uri: string): void;
  purge(): void;
}
export interface LoaderMetaDataManager {
  remove?(imageId: string): void;
  purge(): void;
}
export interface LoaderNamespaces {
  fileManager: LoaderFileManager;
  dataSetCacheManager: LoaderDataSetCacheManager;
  metaDataManager?: LoaderMetaDataManager;
}

const DEFAULT_LOADER: LoaderNamespaces = {
  fileManager: (wadouri as unknown as { fileManager: LoaderFileManager }).fileManager,
  dataSetCacheManager: (wadouri as unknown as { dataSetCacheManager: LoaderDataSetCacheManager }).dataSetCacheManager,
  metaDataManager: (wadors as unknown as { metaDataManager: LoaderMetaDataManager }).metaDataManager,
};

/**
 * High-water mark of fileManager indices ever parsed by this module
 * in this session. `remove()` never shortens the array, so a fresh
 * `add()` always returns an index above every index ever issued —
 * but only if a purge removes EVERY slot up to the high-water mark,
 * not just the ids the caller happens to pass (ids issued for a
 * study that was never passed through this module must not be left
 * holding a File, and must never be re-issued).
 */
let maxFileManagerIndexSeen = -1;

/**
 * Parse a `dicomfile:<index>` imageId (the id `fileManager.add`
 * returns for a locally imported file) into its fileManager index.
 * Anything else (DICOMweb `wadouri:http…` ids, unknown schemes)
 * returns null and is ignored by the removers below.
 */
export function fileManagerIndexForImageId(imageId: string): number | null {
  const m = /^dicomfile:(\d+)(?:[?&]frame=\d+)?$/.exec(imageId);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isSafeInteger(n) || n < 0) return null;
  if (n > maxFileManagerIndexSeen) maxFileManagerIndexSeen = n;
  return n;
}

/**
 * Drop the fileManager slots of the given imageIds (single-study
 * close). Index-stable: other studies' `dicomfile:<n>` ids keep
 * working. Non-file imageIds are skipped silently.
 */
export function removeFileManagerEntries(
  imageIds: readonly string[],
  fileManager: LoaderFileManager = DEFAULT_LOADER.fileManager,
  metaDataManager: LoaderMetaDataManager | undefined = DEFAULT_LOADER.metaDataManager,
): number {
  let removed = 0;
  for (const id of imageIds) {
    try {
      metaDataManager?.remove?.(id);
    } catch {
      /* best-effort metadata release */
    }
    const index = fileManagerIndexForImageId(id);
    if (index === null) continue;
    fileManager.remove(index);
    removed += 1;
  }
  return removed;
}

/**
 * Purge BOTH loader-side caches entirely (close-all only — nothing
 * remains open, so no live imageId can be hurt). The fileManager is
 * released with `remove()` per slot — NEVER `purge()`: `purge()`
 * resets the array and the next import reuses indices 0..N, letting
 * in-flight loads from the closed study poison the new study's cache
 * entries under the reused ids (see header). `remove()` keeps the
 * array length, so the next `add()` issues a fresh index above every
 * index ever issued. The passed ids are removed explicitly and every
 * slot up to the high-water mark is removed as well, so no File is
 * left held by a slot this module never saw. The dataset cache is
 * purged normally (its keys are URIs, and with non-reused fileManager
 * indices a stale completion can only write under an old,
 * unreferenced URI).
 */
export function purgeLoaderCaches(
  imageIds: readonly string[] = [],
  loader: LoaderNamespaces = DEFAULT_LOADER,
): void {
  const toRemove = new Set<number>();
  for (const id of imageIds) {
    const index = fileManagerIndexForImageId(id);
    if (index !== null) toRemove.add(index);
  }
  for (let i = 0; i <= maxFileManagerIndexSeen; i++) toRemove.add(i);
  for (const index of toRemove) loader.fileManager.remove(index);
  loader.dataSetCacheManager.purge();
  try {
    loader.metaDataManager?.purge();
  } catch {
    /* optional in unit mocks */
  }
}
