// @vitest-environment jsdom
/**
 * importPipeline.test.ts — Wave 3 A1-02 unit tests.
 *
 * The parse loop extracted from App.tsx importFiles: progress
 * cadence, cancel points, per-file error collection. These are the
 * exact semantics importFiles relied on; a regression here would
 * change import behaviour (silent cancel loss, progress spam, a
 * single bad file aborting the batch).
 */
import { describe, expect, it, vi } from 'vitest';
import { parseFilesWithProgress } from './importPipeline';

function makeFiles(n: number): File[] {
  return Array.from({ length: n }, (_, i) => new File([`x${i}`], `F-${i + 1}.dcm`));
}

describe('parseFilesWithProgress (A1-02)', () => {
  it('parses every file in order and reports progress at 0 and every 8', async () => {
    const files = makeFiles(20);
    const onProgress = vi.fn();
    const result = await parseFilesWithProgress(files, {
      parse: async (f) => `parsed:${f.name}`,
      isCancelled: () => false,
      onProgress,
    });
    expect(result.cancelled).toBe(false);
    expect(result.errors).toEqual([]);
    expect(result.parsed).toEqual(files.map((f) => `parsed:${f.name}`));
    expect(onProgress.mock.calls.map((c) => c[0].done)).toEqual([0, 8, 16]);
    expect(onProgress.mock.calls[0][0]).toEqual({ done: 0, total: 20, currentFile: 'F-1.dcm' });
    expect(onProgress.mock.calls[2][0]).toEqual({ done: 16, total: 20, currentFile: 'F-17.dcm' });
  });

  it('collects per-file errors as "name: message" and continues with the next file', async () => {
    const files = makeFiles(4);
    const result = await parseFilesWithProgress(files, {
      parse: async (f) => {
        if (f.name === 'F-2.dcm') throw new Error('no PixelData');
        if (f.name === 'F-3.dcm') throw new Error('truncated');
        return `ok:${f.name}`;
      },
      isCancelled: () => false,
      onProgress: () => {},
    });
    expect(result.cancelled).toBe(false);
    expect(result.parsed).toEqual(['ok:F-1.dcm', 'ok:F-4.dcm']);
    expect(result.errors).toEqual(['F-2.dcm: no PixelData', 'F-3.dcm: truncated']);
  });

  it('stops between files when cancelled, keeps what was parsed, reports cancelled', async () => {
    const files = makeFiles(10);
    let calls = 0;
    const result = await parseFilesWithProgress(files, {
      parse: async (f) => {
        calls += 1;
        return `ok:${f.name}`;
      },
      // Cancel lands after the 3rd file has been parsed.
      isCancelled: () => calls >= 3,
      onProgress: () => {},
    });
    expect(result.cancelled).toBe(true);
    expect(result.parsed).toEqual(['ok:F-1.dcm', 'ok:F-2.dcm', 'ok:F-3.dcm']);
    expect(result.errors).toEqual([]);
  });

  it('honours a cancel that is already set before the first file', async () => {
    const files = makeFiles(5);
    const parse = vi.fn(async (f: File) => `ok:${f.name}`);
    const onProgress = vi.fn();
    const result = await parseFilesWithProgress(files, {
      parse,
      isCancelled: () => true,
      onProgress,
    });
    expect(result).toEqual({ parsed: [], errors: [], cancelled: true });
    expect(parse).not.toHaveBeenCalled();
    expect(onProgress).not.toHaveBeenCalled();
  });

  it('does not report progress for files between the every-8 marks', async () => {
    const files = makeFiles(9);
    const onProgress = vi.fn();
    await parseFilesWithProgress(files, {
      parse: async (f) => f.name,
      isCancelled: () => false,
      onProgress,
    });
    expect(onProgress.mock.calls.map((c) => c[0].done)).toEqual([0, 8]);
  });
});
