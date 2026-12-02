// @vitest-environment jsdom
/**
 * loaderCache.test.ts — Wave 3 PERF-006 unit tests.
 *
 * The wadouri loader keeps fileManager slots and parsed datasets
 * past study close; these tests pin the purge/remove contract the
 * App close handlers rely on (injected fakes — the real loader is
 * exercised headlessly by wave3-check W3-03, which re-measures the
 * open/close heap delta on the built dist).
 */
import { describe, expect, it, vi } from 'vitest';
import {
  clearMetadataCache,
  fileManagerIndexForImageId,
  purgeLoaderCaches,
  removeFileManagerEntries,
} from './loaderCache';

describe('fileManagerIndexForImageId (PERF-006)', () => {
  it('parses dicomfile:<index> ids', () => {
    expect(fileManagerIndexForImageId('dicomfile:0')).toBe(0);
    expect(fileManagerIndexForImageId('dicomfile:42')).toBe(42);
  });
  it('rejects non-file ids (DICOMweb wadouri:http… and unknown schemes)', () => {
    expect(fileManagerIndexForImageId('wadouri:https://example.com/studies/1')).toBeNull();
    expect(fileManagerIndexForImageId('wadouri:0')).toBeNull();
    expect(fileManagerIndexForImageId('')).toBeNull();
    expect(fileManagerIndexForImageId('dicomfile:')).toBeNull();
    expect(fileManagerIndexForImageId('dicomfile:-1')).toBeNull();
    expect(fileManagerIndexForImageId('dicomfile:1.5')).toBeNull();
  });
});

describe('removeFileManagerEntries (PERF-006)', () => {
  it('removes only the dicomfile slots, in index order, and counts them', () => {
    const fileManager = { remove: vi.fn(), purge: vi.fn() };
    const removed = removeFileManagerEntries(
      ['dicomfile:3', 'wadouri:https://x/y', 'dicomfile:7', 'dicomfile:3'],
      fileManager,
    );
    expect(removed).toBe(3);
    expect(fileManager.remove).toHaveBeenCalledTimes(3);
    expect(fileManager.remove).toHaveBeenNthCalledWith(1, 3);
    expect(fileManager.remove).toHaveBeenNthCalledWith(2, 7);
    expect(fileManager.remove).toHaveBeenNthCalledWith(3, 3);
    expect(fileManager.purge).not.toHaveBeenCalled();
  });
  it('removes nothing for an empty / non-file list', () => {
    const fileManager = { remove: vi.fn(), purge: vi.fn() };
    expect(removeFileManagerEntries([], fileManager)).toBe(0);
    expect(removeFileManagerEntries(['wadouri:https://x/y'], fileManager)).toBe(0);
    expect(fileManager.remove).not.toHaveBeenCalled();
  });
});

describe('clearMetadataCache (Phase 3 — leak P1, RB-C)', () => {
  it('clears the whole metadata cache when no imageIds are given (close-all)', () => {
    const utils = { clearCacheData: vi.fn(), clearTypedCacheData: vi.fn() };
    clearMetadataCache([], utils);
    expect(utils.clearCacheData).toHaveBeenCalledTimes(1);
    expect(utils.clearTypedCacheData).not.toHaveBeenCalled();
  });

  it('clears only the given imageIds per-image (close-study) — naturalized, exact id plus base id for frame ids', () => {
    const utils = { clearCacheData: vi.fn(), clearTypedCacheData: vi.fn() };
    clearMetadataCache(
      ['dicomfile:3', 'dicomfile:7?frame=2', 'wadouri:https://x/y'],
      utils,
    );
    expect(utils.clearCacheData).not.toHaveBeenCalled();
    expect(utils.clearTypedCacheData).toHaveBeenCalledWith('naturalized', 'dicomfile:3');
    expect(utils.clearTypedCacheData).toHaveBeenCalledWith('naturalized', 'dicomfile:7?frame=2');
    expect(utils.clearTypedCacheData).toHaveBeenCalledWith('naturalized', 'dicomfile:7');
    expect(utils.clearTypedCacheData).toHaveBeenCalledWith('naturalized', 'wadouri:https://x/y');
    expect(utils.clearTypedCacheData).toHaveBeenCalledTimes(4);
  });

  it('deduplicates ids and survives a throwing utility (best-effort)', () => {
    const utils = {
      clearCacheData: vi.fn(),
      clearTypedCacheData: vi.fn(() => {
        throw new Error('boom');
      }),
    };
    expect(() =>
      clearMetadataCache(['dicomfile:3', 'dicomfile:3', 'dicomfile:3?frame=1'], utils),
    ).not.toThrow();
    // dicomfile:3, dicomfile:3?frame=1, base dicomfile:3 (deduped) = 2 calls
    expect(utils.clearTypedCacheData).toHaveBeenCalledTimes(2);
  });
});

describe('purgeLoaderCaches (PERF-006)', () => {
  it('purges the dataset cache and releases fileManager slots with remove() — never purge()', () => {
    const loader = {
      fileManager: { remove: vi.fn(), purge: vi.fn() },
      dataSetCacheManager: { purge: vi.fn() },
    };
    purgeLoaderCaches(['dicomfile:3', 'dicomfile:7'], loader);
    // A3-08 follow-up: fileManager.purge() resets the array and the
    // next import reuses indices 0..N, so in-flight loads from the
    // closed study poison the new study's cache entries (reproduced
    // headlessly as MPR AvgIP -274.7 HU vs Python -40.5 HU).
    expect(loader.fileManager.purge).not.toHaveBeenCalled();
    expect(loader.dataSetCacheManager.purge).toHaveBeenCalledTimes(1);
    expect(loader.fileManager.remove).toHaveBeenCalledWith(3);
    expect(loader.fileManager.remove).toHaveBeenCalledWith(7);
  });

  it('issues FRESH fileManager indices after a purge (array-backed fake with real add/remove semantics)', () => {
    // Fake with the real loader's semantics: add() pushes and returns
    // dicomfile:<length-1>; remove() slots undefined WITHOUT shifting;
    // purge() would reset the array (the bug). The purge under test
    // must never call it.
    const files: unknown[] = [];
    const fakeLoader = {
      fileManager: {
        add: (f: unknown) => {
          files.push(f);
          return `dicomfile:${files.length - 1}`;
        },
        remove: (i: number) => {
          files[i] = undefined;
        },
        purge: vi.fn(() => {
          files.length = 0;
        }),
      },
      dataSetCacheManager: { purge: vi.fn() },
    };
    const ids: string[] = [];
    for (let i = 0; i < 100; i++) ids.push(fakeLoader.fileManager.add({ name: `f${i}` }));
    expect(ids[0]).toBe('dicomfile:0');
    expect(ids[99]).toBe('dicomfile:99');
    purgeLoaderCaches(ids, fakeLoader);
    expect(fakeLoader.fileManager.purge).not.toHaveBeenCalled();
    // All 100 slots released (Files no longer held) …
    expect(files.every((f) => f === undefined)).toBe(true);
    // … and the array NOT shortened, so the next add is index 100,
    // not a reused 0 that a stale load could poison.
    expect(files.length).toBe(100);
    expect(fakeLoader.fileManager.add({ name: 'next' })).toBe('dicomfile:100');
  });
});
