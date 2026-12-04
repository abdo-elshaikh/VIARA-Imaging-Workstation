/**
 * importTransaction.ts — Explicit resource ownership for one DICOM import batch (F-016 / F-021).
 *
 * Tracks every imageId (and base wadouri fileManager ID) plus any Blob URLs
 * allocated during an import attempt so rejected or cancelled batches roll back
 * ONLY the resources owned by that transaction without touching unrelated
 * active studies in memory or caches.
 */
import { cache as cornerstoneCache } from '@cornerstonejs/core';
import {
  clearMetadataCache,
  fileManagerIndexForImageId,
  purgeLoaderCaches,
  removeFileManagerEntries,
} from './loaderCache';
import { unregisterModalityLutImages } from './modalityLutDisplay';
import { unregisterStoredPixelData } from './storedPixelRegistry';

export interface ImportResourceRollbackResult {
  releasedImageIds: string[];
  releasedBaseIds: string[];
  revokedBlobUrls: number;
  skippedSurvivingIds: string[];
}

function baseImageIdOf(imageId: string): string {
  const q = imageId.indexOf('?');
  return q >= 0 ? imageId.slice(0, q) : imageId;
}

export class ImportTransaction {
  private readonly ownedImageIds = new Set<string>();
  private readonly ownedBlobUrls = new Set<string>();
  private committed = false;
  private rolledBack = false;

  trackImageIds(imageIds: readonly string[]): void {
    for (const id of imageIds) {
      if (!id) continue;
      this.ownedImageIds.add(id);
      const base = baseImageIdOf(id);
      if (base && base !== id) this.ownedImageIds.add(base);
    }
  }

  trackBlobUrl(url: string): void {
    if (url) this.ownedBlobUrls.add(url);
  }

  getTrackedIds(): string[] {
    return Array.from(this.ownedImageIds);
  }

  isCommitted(): boolean {
    return this.committed;
  }

  isRolledBack(): boolean {
    return this.rolledBack;
  }

  commit(): void {
    this.committed = true;
  }

  /**
   * Release ONLY the resources owned by this transaction that are NOT
   * referenced by any surviving study (`survivingImageIds`).
   * Never calls `fileManager.purge()` (ABA index-reuse hazard).
   */
  rollback(
    survivingImageIds?: ReadonlySet<string>,
    specificImageIds?: readonly string[],
  ): ImportResourceRollbackResult {
    const candidates = specificImageIds
      ? Array.from(new Set(specificImageIds.flatMap((id) => [id, baseImageIdOf(id)])))
      : Array.from(this.ownedImageIds);

    const survivingBases = new Set<string>();
    if (survivingImageIds) {
      for (const s of survivingImageIds) {
        survivingBases.add(s);
        survivingBases.add(baseImageIdOf(s));
      }
    }

    const toRelease: string[] = [];
    const skippedSurvivingIds: string[] = [];
    const releasedBaseSet = new Set<string>();

    for (const id of candidates) {
      if (!id) continue;
      if (survivingBases.has(id) || survivingBases.has(baseImageIdOf(id))) {
        skippedSurvivingIds.push(id);
        continue;
      }
      toRelease.push(id);
      this.ownedImageIds.delete(id);
      const base = baseImageIdOf(id);
      if (fileManagerIndexForImageId(base) !== null) {
        releasedBaseSet.add(base);
      }
    }

    if (toRelease.length > 0) {
      try {
        removeFileManagerEntries(toRelease);
      } catch {
        /* best-effort fileManager slot release */
      }
      try {
        unregisterModalityLutImages(toRelease);
      } catch {
        /* best-effort LUT cleanup */
      }
      try {
        unregisterStoredPixelData(toRelease);
      } catch {
        /* best-effort stored-pixel & padding-mask cleanup */
      }
      try {
        clearMetadataCache(toRelease);
      } catch {
        /* best-effort naturalized metadata cache release */
      }
      for (const id of toRelease) {
        try {
          cornerstoneCache.removeImageLoadObject(id, { force: true });
        } catch {
          /* not cached yet or Cornerstone uninitialized */
        }
      }
    }

    let revokedBlobUrls = 0;
    if (!specificImageIds) {
      for (const url of this.ownedBlobUrls) {
        try {
          if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
            URL.revokeObjectURL(url);
            revokedBlobUrls += 1;
          }
        } catch {
          /* ignore */
        }
      }
      this.ownedBlobUrls.clear();
      this.rolledBack = true;
    }

    // Never purge global dataset cache while unrelated active studies exist;
    // avoid unused import lint while keeping loaderCache policy explicit.
    void purgeLoaderCaches;

    return {
      releasedImageIds: toRelease,
      releasedBaseIds: Array.from(releasedBaseSet),
      revokedBlobUrls,
      skippedSurvivingIds,
    };
  }
}
