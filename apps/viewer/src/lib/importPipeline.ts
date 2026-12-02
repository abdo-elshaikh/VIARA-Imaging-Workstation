/**
 * importPipeline.ts — the file-parse loop of the import pipeline
 * (Wave 3 A1-02, first incremental extraction out of App.tsx).
 *
 * `importFiles` in App.tsx owned the whole import (guards, batch
 * cap, parse loop, gate, merge, verify, persisted-merge, slot
 * assignment — ~360 lines closing over ~15 setters/refs). Extracting
 * it wholesale into a pure function would thread all of that state
 * through a deps object and risk behaviour change the regression
 * cannot fully verify, so the extraction is incremental: this module
 * owns ONLY the parse loop — the part with exact, unit-testable
 * semantics — and App keeps the orchestration (guards, gate, merge,
 * verify, state writes) where its state lives. The launch/renewal
 * effect stays in App for the same reason (see the wave report).
 *
 * The loop semantics are preserved exactly from importFiles:
 *  - cancel is checked before each file AND after each file (after
 *    the yield), so a Cancel click lands between files;
 *  - progress is reported at file 0 and every 8 files, so a
 *    2000-file import does not re-render the app per file;
 *  - the loop yields to the event loop (setTimeout 0) after every
 *    8th file, so the Cancel click is delivered instead of queuing
 *    until the import finishes;
 *  - per-file parse failures are collected as `name: message` and
 *    the loop continues with the next file.
 */
export interface ImportProgress {
  done: number;
  total: number;
  currentFile: string;
}

export interface ParseLoopOptions<T> {
  /** Parse one file (parseDicomFile in App; a fake in tests). */
  parse: (file: File, options?: { signal?: AbortSignal }) => Promise<T>;
  /** True when the user cancelled (importCancelRef in App). */
  isCancelled: () => boolean;
  /** Optional AbortSignal aborted on user cancel (passed into parse/inflate). */
  signal?: AbortSignal;
  /** Progress callback (setImportProgress in App). */
  onProgress: (progress: ImportProgress) => void;
}

export interface ParseLoopResult<T> {
  parsed: T[];
  errors: string[];
  cancelled: boolean;
}

/** Report progress at most every N files (matches importFiles). */
export const IMPORT_PROGRESS_EVERY = 8;

export async function parseFilesWithProgress<T>(
  files: readonly File[],
  opts: ParseLoopOptions<T>,
): Promise<ParseLoopResult<T>> {
  const parsed: T[] = [];
  const errors: string[] = [];
  let cancelled = false;
  for (let i = 0; i < files.length; i++) {
    if (opts.isCancelled()) {
      cancelled = true;
      break;
    }
    const file = files[i]!;
    if (i === 0 || i % IMPORT_PROGRESS_EVERY === 0) {
      opts.onProgress({ done: i, total: files.length, currentFile: file.name });
    }
    try {
      parsed.push(await opts.parse(file, opts.signal ? { signal: opts.signal } : undefined));
    } catch (err) {
      if (opts.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
        cancelled = true;
        break;
      }
      errors.push(`${file.name}: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (i % IMPORT_PROGRESS_EVERY === IMPORT_PROGRESS_EVERY - 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    if (opts.isCancelled()) {
      cancelled = true;
      break;
    }
  }
  return { parsed, errors, cancelled };
}

export async function parseFramesWithProgress<T>(
  files: readonly File[],
  opts: ParseLoopOptions<T[]>,
): Promise<ParseLoopResult<T>> {
  const parsed: T[] = [];
  const errors: string[] = [];
  let cancelled = false;
  for (let i = 0; i < files.length; i++) {
    if (opts.isCancelled()) {
      cancelled = true;
      break;
    }
    const file = files[i]!;
    if (i === 0 || i % IMPORT_PROGRESS_EVERY === 0) {
      opts.onProgress({ done: i, total: files.length, currentFile: file.name });
    }
    try {
      const items = await opts.parse(file, opts.signal ? { signal: opts.signal } : undefined);
      for (const item of items) parsed.push(item);
    } catch (err) {
      if (opts.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
        cancelled = true;
        break;
      }
      errors.push(`${file.name}: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (i % IMPORT_PROGRESS_EVERY === IMPORT_PROGRESS_EVERY - 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    if (opts.isCancelled()) {
      cancelled = true;
      break;
    }
  }
  return { parsed, errors, cancelled };
}
