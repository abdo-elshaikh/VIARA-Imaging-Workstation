/**
 * cleanup.ts — resource cleanup on study close (Milestone B7).
 *
 * Pure, testable core: `createImageCache` (a small Set-backed image-id
 * cache the App can use to track which imageIds belong to which study)
 * and `closeStudy` / `closeAllStudies` (pure state transitions that
 * remove one / all studies, their measurements, and their cache entries
 * while leaving other open studies untouched).
 *
 * ---- Real Cornerstone cleanup the App MUST perform around this ----
 * (verified against the INSTALLED @cornerstonejs/core@5.24.0 typings,
 * `node_modules/@cornerstonejs/core/dist/esm/cache/cache.d.ts` — NOT
 * verified at runtime in a real browser in this VM: no GPU, no browser
 * automation here, so the runtime effect is marked NOT_VERIFIED below)
 *
 * - `import { cache } from '@cornerstonejs/core'` — the singleton cache.
 * - For each imageId returned in `removedImageIds`:
 *     `if (cache.isLoaded(id)) cache.removeImageLoadObject(id, { force: true })`
 *   There is NO `cache.removeImage(...)` method — do not call it.
 * - When the last study is closed, additionally `cache.purgeCache()`
 *   (empties the whole image cache). Do NOT call purgeCache() when
 *   other studies stay open — it would evict their images too.
 * - Do NOT destroy the shared RenderingEngine on close-study: the
 *   Viewport reuses one engine for the session (Viewport.tsx creates /
 *   destroys it on mount / unmount only). `RenderingEngine.destroy()`
 *   exists in the typings, but calling it per close-study would break
 *   the next study open — NOT_VERIFIED as a close path, and not used.
 * - wadouri fileManager: `wadouri.fileManager.remove(index)` exists in
 *   the dicom-image-loader typings but is index-based (not imageId-based)
 *   and its behaviour for already-loaded files was NOT_VERIFIED here;
 *   the App does NOT call it on close-study. Files are browser-local
 *   File objects; dropping the Study references lets them be GC'd.
 * - On close in launched mode the App MUST also discard the launch
 *   token: `sessionStorage.removeItem('viara.launch.token')`
 *   (see `discardLaunchToken` in launch.ts). No study data may persist
 *   in the browser after close: no localStorage writes are made
 *   anywhere in this viewer, and sessionStorage holds only the
 *   DICOMweb base URL / token settings.
 *
 * Memory: this module tracks imageIds (strings), not pixels. Returning
 * "peak memory towards baseline" (architecture §8 B7) cannot be proven
 * by a unit test — it needs a browser memory measurement, NOT_VERIFIED
 * in this VM.
 */

import type { Study } from './dicom';
import type { MeasurementRef } from './isolation';

/** Small cache abstraction the App uses to track loaded imageIds per study. */
export interface ViewerCache {
  /** All tracked imageIds (insertion order). */
  imageIds: string[];
  /** Number of tracked imageIds. */
  size(): number;
  /** Track an imageId, optionally owned by a study UID. Idempotent. */
  add(imageId: string, studyUID?: string): void;
  /** Stop tracking one imageId. */
  remove(imageId: string): void;
  /** Stop tracking one imageId only if it belongs to the given study. */
  removeForStudy(imageId: string, studyUID: string): boolean;
  /** Drop every entry belonging to the given study; returns the dropped ids. */
  clearForStudy(studyUID: string): string[];
  /** Drop all entries. */
  clear(): void;
}

/** Set-backed ViewerCache (pure, testable — no Cornerstone dependency). */
export function createImageCache(): ViewerCache {
  const owners = new Map<string, string | undefined>();
  return {
    get imageIds() {
      return [...owners.keys()];
    },
    size() {
      return owners.size;
    },
    add(imageId: string, studyUID?: string) {
      if (!owners.has(imageId)) owners.set(imageId, studyUID);
    },
    remove(imageId: string) {
      owners.delete(imageId);
    },
    removeForStudy(imageId: string, studyUID: string) {
      if (owners.get(imageId) === studyUID) {
        owners.delete(imageId);
        return true;
      }
      return false;
    },
    clearForStudy(studyUID: string) {
      const removed: string[] = [];
      for (const [id, owner] of [...owners.entries()]) {
        if (owner === studyUID) {
          owners.delete(id);
          removed.push(id);
        }
      }
      return removed;
    },
    clear() {
      owners.clear();
    },
  };
}

export interface CloseStudyInput {
  studies: Study[];
  measurements: readonly MeasurementRef[];
  selectedStudyUID: string | null;
  selectedSeriesUID?: string | null;
  cache: ViewerCache;
}

export interface CloseStudyResult {
  studies: Study[];
  measurements: MeasurementRef[];
  selectedStudyUID: null;
  selectedSeriesUID: null;
  cache: ViewerCache;
  /** UID of the study that was closed, or null when nothing was closed. */
  closedStudyUID: string | null;
  /** imageIds dropped from the cache — the App must pass each to the real Cornerstone cache (see header). */
  removedImageIds: string[];
}

/**
 * Close one study (the selected study, or `studyUID` when given):
 * removes that study, every measurement belonging to it (by declared
 * study UID, or by a SOP UID that belongs to it), and its cache
 * entries. Other studies, their measurements, and their cache entries
 * are untouched. Selection is cleared. Closing with no study selected
 * is a no-op (closedStudyUID null, state otherwise unchanged).
 */
export function closeStudy(
  state: CloseStudyInput,
  studyUID?: string,
): CloseStudyResult {
  const uid = studyUID ?? state.selectedStudyUID;
  const noChange: CloseStudyResult = {
    studies: state.studies,
    measurements: [...state.measurements],
    selectedStudyUID: null,
    selectedSeriesUID: null,
    cache: state.cache,
    closedStudyUID: null,
    removedImageIds: [],
  };
  if (!uid) return noChange;

  const closed = state.studies.find((s) => s.studyInstanceUID === uid);
  if (!closed) return noChange;

  const closedSops = new Set(
    closed.series.flatMap((s) => s.images.map((i) => i.sopInstanceUID)),
  );
  const measurements = state.measurements.filter(
    (m) =>
      m.studyInstanceUID !== uid &&
      !(m.sopInstanceUID !== undefined && closedSops.has(m.sopInstanceUID)),
  );
  const removedImageIds = state.cache.clearForStudy(uid);
  return {
    studies: state.studies.filter((s) => s.studyInstanceUID !== uid),
    measurements,
    selectedStudyUID: null,
    selectedSeriesUID: null,
    cache: state.cache,
    closedStudyUID: uid,
    removedImageIds,
  };
}

export interface CloseAllResult extends CloseStudyResult {
  closedStudyUIDs: string[];
}

/** Close every open study: empty studies + measurements, cache size 0, no selection. */
export function closeAllStudies(state: CloseStudyInput): CloseAllResult {
  const removedImageIds = [...state.cache.imageIds];
  state.cache.clear();
  return {
    studies: [],
    measurements: [],
    selectedStudyUID: null,
    selectedSeriesUID: null,
    cache: state.cache,
    closedStudyUID: state.selectedStudyUID,
    closedStudyUIDs: state.studies.map((s) => s.studyInstanceUID),
    removedImageIds,
  };
}
