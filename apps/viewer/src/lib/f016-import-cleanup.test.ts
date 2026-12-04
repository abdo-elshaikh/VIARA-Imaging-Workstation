// @vitest-environment jsdom
/**
 * f016-import-cleanup.test.ts — Phase 5 (F-016): rejected import cleanup,
 * active-study isolation, multi-frame error release, and decoder cancellation semantics.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';

const state = vi.hoisted(() => ({
  fileSlots: [] as Array<unknown>,
  removedIndices: [] as number[],
  purgedFileManager: false,
  purgedDataSet: false,
  clearedAllMetadata: false,
  clearedTypedMetadata: [] as string[],
  removedCsImages: [] as string[],
}));

vi.mock('@cornerstonejs/dicom-image-loader', () => ({
  wadouri: {
    fileManager: {
      add: vi.fn((f: unknown) => {
        state.fileSlots.push(f);
        return `dicomfile:${state.fileSlots.length - 1}`;
      }),
      remove: vi.fn((i: number) => {
        state.fileSlots[i] = undefined;
        state.removedIndices.push(i);
      }),
      purge: vi.fn(() => {
        state.purgedFileManager = true;
      }),
    },
    dataSetCacheManager: {
      purge: vi.fn(() => {
        state.purgedDataSet = true;
      }),
    },
  },
  wadors: {
    metaDataManager: {
      remove: vi.fn(),
      purge: vi.fn(),
    },
  },
}));

vi.mock('@cornerstonejs/metadata', () => ({
  utilities: {
    clearCacheData: vi.fn(() => {
      state.clearedAllMetadata = true;
    }),
    clearTypedCacheData: vi.fn((_type: string, id: string) => {
      state.clearedTypedMetadata.push(id);
    }),
  },
}));

vi.mock('@cornerstonejs/core', () => ({
  Enums: {
    Events: {
      IMAGE_LOADED: 'IMAGE_LOADED',
      IMAGE_CACHE_IMAGE_REMOVED: 'IMAGE_CACHE_IMAGE_REMOVED',
    },
  },
  eventTarget: { addEventListener: vi.fn(), removeEventListener: vi.fn() },
  utilities: {},
  cache: {
    removeImageLoadObject: vi.fn((id: string) => {
      state.removedCsImages.push(id);
    }),
  },
}));

import { ImportTransaction } from './importTransaction';
import {
  getStoredPixelMemoryStats,
  registerStoredPixelConfig,
  captureStoredPixelData,
} from './storedPixelRegistry';
import { registerModalityLutImage } from './modalityLutDisplay';
import { parseFramesWithProgress } from './importPipeline';

describe('ImportTransaction resource isolation & cleanup (F-016)', () => {
  beforeEach(() => {
    state.fileSlots.length = 0;
    state.removedIndices.length = 0;
    state.purgedFileManager = false;
    state.purgedDataSet = false;
    state.clearedAllMetadata = false;
    state.clearedTypedMetadata.length = 0;
    state.removedCsImages.length = 0;
  });

  it('releases ONLY rejected batch resources (fileManager slots, LUTs, stored pixels, metadata, CS cache) without touching active studies', () => {
    // Seed an active surviving study at dicomfile:0
    state.fileSlots.push({ name: 'active.dcm' });
    registerStoredPixelConfig('dicomfile:0', {
      pixelPadding: { paddingValue: -1024 },
      pixelRepresentation: 1,
    });
    captureStoredPixelData('dicomfile:0', new Int16Array([10, -1024]), 2);

    // Begin a new import transaction that allocates dicomfile:1 and dicomfile:2 (multi-frame)
    state.fileSlots.push({ name: 'bad-1.dcm' }, { name: 'bad-2.dcm' });
    registerStoredPixelConfig('dicomfile:1', {
      pixelPadding: { paddingValue: -2000 },
      pixelRepresentation: 1,
    });
    captureStoredPixelData('dicomfile:1', new Int16Array([-2000, 50]), 2);
    registerModalityLutImage('dicomfile:2?frame=1', {
      valid: true,
      identity: false,
      firstMapped: 0,
      bitsPerEntry: 16,
      entries: 2,
      data: new Int32Array([0, 1]),
    });

    const beforeStats = getStoredPixelMemoryStats();
    expect(beforeStats.entryCount).toBeGreaterThanOrEqual(2);

    const tx = new ImportTransaction();
    tx.trackImageIds(['dicomfile:1', 'dicomfile:2?frame=1', 'dicomfile:0']);
    const blobUrl = 'blob:null/test-reject';
    const origRevoke = URL.revokeObjectURL;
    const revoked: string[] = [];
    URL.revokeObjectURL = ((u: string) => revoked.push(u)) as typeof URL.revokeObjectURL;
    tx.trackBlobUrl(blobUrl);

    const surviving = new Set(['dicomfile:0']);
    const result = tx.rollback(surviving);
    URL.revokeObjectURL = origRevoke;

    expect(result.skippedSurvivingIds).toContain('dicomfile:0');
    expect(result.releasedImageIds).toContain('dicomfile:1');
    expect(result.releasedImageIds).toContain('dicomfile:2?frame=1');
    expect(result.releasedImageIds).toContain('dicomfile:2');
    expect(result.revokedBlobUrls).toBe(1);
    expect(revoked).toEqual([blobUrl]);

    // fileManager never purged (ABA-safe), slot 0 untouched, slots 1 & 2 released
    expect(state.purgedFileManager).toBe(false);
    expect(state.purgedDataSet).toBe(false);
    expect(state.fileSlots[0]).toEqual({ name: 'active.dcm' });
    expect(state.removedIndices).toContain(1);
    expect(state.removedIndices).toContain(2);

    // Metadata cleared per-ID only (never global clearCacheData), CS image cache removed per-ID only
    expect(state.clearedAllMetadata).toBe(false);
    expect(state.clearedTypedMetadata).toContain('dicomfile:1');
    expect(state.clearedTypedMetadata).not.toContain('dicomfile:0');
    expect(state.removedCsImages).toContain('dicomfile:1');
    expect(state.removedCsImages).not.toContain('dicomfile:0');

    // Surviving study stored-pixel entry remains intact, rejected entry removed
    const afterStats = getStoredPixelMemoryStats();
    expect(afterStats.entryCount).toBe(beforeStats.entryCount - 1);
  });

  it('honors AbortController cooperative cancellation mid-batch without killing unrelated jobs', async () => {
    const ac = new AbortController();
    const files = [0, 1, 2, 3].map((i) => new File([`data-${i}`], `img-${i}.dcm`));
    const started: string[] = [];

    const res = await parseFramesWithProgress(files, {
      parse: async (f, opts) => {
        started.push(f.name);
        if (f.name === 'img-1.dcm') {
          ac.abort();
          const err = new Error('aborted');
          err.name = 'AbortError';
          throw err;
        }
        expect(opts?.signal).toBe(ac.signal);
        return [f.name];
      },
      isCancelled: () => ac.signal.aborted,
      signal: ac.signal,
      onProgress: () => {},
    });

    expect(res.cancelled).toBe(true);
    expect(started).toEqual(['img-0.dcm', 'img-1.dcm']);
    expect(res.parsed).toEqual(['img-0.dcm']);
  });
});
