/**
 * entryTiming.ts — Web Viewer entry-state performance marks (Three-mode
 * phase, workstream 3: M2).
 *
 * What this is: timing numbers ONLY — no patient data, no UIDs, no
 * tokens, no study content. It answers "how fast did the viewer first
 * render?" for the headless modes check (`tests/headless/modes-check.mjs`,
 * check M2) and for any later performance work.
 *
 * Clock: `performance.now()` (ms since the page time origin). The module
 * captures `moduleInitMs` at import time — main.tsx imports this module
 * first, so that timestamp is as close to "script started" as this app
 * can measure without a Navigation Timing dependency. `recordMount()` is
 * the App-mount timestamp; `timeToMountMs` is the difference.
 *
 * ------------------------------------------------------------------
 * INTEGRATION NOTE — coordinator, wire exactly this (do NOT edit this
 * file to do it; App.tsx / main.tsx are yours):
 *
 * 1. main.tsx — import FIRST, before App, so module init is early:
 *      import './lib/entryTiming';          // records moduleInitMs
 *      import { recordFirstPaint } from './lib/entryTiming';
 *    and after createRoot(...).render(...):
 *      recordFirstPaint();                  // reads the paint entries
 * 2. App.tsx — in the mount effect that runs ensureCornerstoneInitialized
 *    (the one that sets `ready`), call once when the app first becomes
 *    ready:
 *      import { recordMount, publishEntryTiming } from './lib/entryTiming';
 *      // ... inside the effect, after setReady(true) / on first ready:
 *      recordMount();
 *      publishEntryTiming();
 *    `publishEntryTiming()` writes `window.__viaraEntryTiming` (timing
 *    numbers only). The headless check reads that key; if it is absent
 *    the check FAILS with "entry timing not wired" — that is intentional.
 * 3. Do NOT call `recordMount()` on every render — once, on first mount.
 *    StrictMode double-invokes effects in dev; `recordMount()` keeps the
 *    FIRST call, so a dev double-mount does not move the number.
 * ------------------------------------------------------------------
 *
 * Non-browser safety: every function is a no-op (returns null / false)
 * when `performance` is unavailable. `publishEntryTiming` accepts an
 * injectable target so unit tests can assert the published shape
 * without a DOM.
 */

export interface EntryTiming {
  /** performance.now() at module import (ms since time origin). */
  moduleInitMs: number;
  /** performance.now() at first App mount (recordMount), if recorded. */
  mountMs?: number;
  /**
   * First-paint entry startTime, if the browser reported one.
   * Navigation-relative: this is the pre-JS HTML SHELL paint, not
   * the viewer rendering — see getEntryTiming (PERF-002).
   */
  firstPaintMs?: number;
  /** mountMs - moduleInitMs, when mount was recorded. */
  timeToMountMs?: number;
  /**
   * firstPaintMs - moduleInitMs, ONLY when the paint entry is at or
   * after module init. Omitted (never negative) when the shell
   * painted before this module was imported — see getEntryTiming.
   */
  timeToFirstPaintMs?: number;
  /** performance.now() when this snapshot was taken. */
  recordedAtMs: number;
}

declare global {
  interface Window {
    /** Published by publishEntryTiming(). Timing numbers only. */
    __viaraEntryTiming?: EntryTiming;
  }
}

/** performance.now() at the moment this module was first imported. */
const MODULE_INIT_MS: number | undefined = nowMs();

let mountMs: number | undefined;
let firstPaintMs: number | undefined;

function nowMs(): number | undefined {
  try {
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
      const v = performance.now();
      return Number.isFinite(v) ? v : undefined;
    }
  } catch {
    /* performance unavailable — timing is unavailable, not an error */
  }
  return undefined;
}

/** Module-init timestamp (ms since time origin), if measurable. */
export function getModuleInitMs(): number | undefined {
  return MODULE_INIT_MS;
}

/**
 * Record the first App mount. Keeps the FIRST call only (StrictMode
 * double-mounts in dev must not move the number). Returns the recorded
 * mount timestamp, or undefined when performance is unavailable.
 */
export function recordMount(): number | undefined {
  if (mountMs === undefined) mountMs = nowMs();
  return mountMs;
}

/**
 * Record first paint from the PerformancePaintTiming entries, if the
 * browser reported any. Keeps the first call's value. Returns the
 * first-paint timestamp, or undefined when no paint entry exists (yet).
 */
export function recordFirstPaint(): number | undefined {
  if (firstPaintMs === undefined) {
    try {
      if (typeof performance !== 'undefined' && typeof performance.getEntriesByType === 'function') {
        const paints = performance.getEntriesByType('paint') as PerformanceEntry[];
        const first = paints.find((e) => e.name === 'first-paint') ?? paints[0];
        if (first && Number.isFinite(first.startTime)) firstPaintMs = first.startTime;
      }
    } catch {
      /* paint entries unavailable — leave firstPaintMs unset */
    }
  }
  return firstPaintMs;
}

/**
 * Current timing snapshot, or null when even the module-init timestamp
 * could not be measured (no performance clock in this runtime).
 *
 * PERF-002 remediation (2026-12-01): `firstPaintMs` is a
 * PerformancePaintTiming entry — navigation-relative — and the
 * pre-JS HTML shell paints BEFORE this module is even imported, so
 * `firstPaintMs` is routinely EARLIER than `moduleInitMs` and the
 * old `firstPaintMs - moduleInitMs` derivation was negative in every
 * run (−277…−498 ms). `firstPaintMs` is therefore reported ONLY as
 * the shell paint (navigation-relative, labelled as such in the
 * README), and `timeToFirstPaintMs` is emitted ONLY when the paint
 * entry is at/after module init — otherwise it is omitted (the paint
 * predates the JS the viewer can measure; it is not a negative
 * duration). `timeToMountMs` (module import → App mount) is the
 * honest viewer-render number and is what any performance claim
 * must cite.
 */
export function getEntryTiming(): EntryTiming | null {
  if (MODULE_INIT_MS === undefined) return null;
  const recordedAt = nowMs() ?? MODULE_INIT_MS;
  const timing: EntryTiming = {
    moduleInitMs: MODULE_INIT_MS,
    recordedAtMs: recordedAt,
  };
  if (mountMs !== undefined) {
    timing.mountMs = mountMs;
    timing.timeToMountMs = mountMs - MODULE_INIT_MS;
  }
  if (firstPaintMs !== undefined) {
    timing.firstPaintMs = firstPaintMs;
    // Never negative: a shell paint before module init has no
    // meaningful "time since module init" — omit it instead.
    if (firstPaintMs >= MODULE_INIT_MS) {
      timing.timeToFirstPaintMs = firstPaintMs - MODULE_INIT_MS;
    }
  }
  return timing;
}

/**
 * AUD-18 (remediation 2026-12-01): debug handles (`window.__viara*`)
 * are exposed only in dev builds or with an explicit `?debug=` launch
 * flag — never in a plain production load. Headless harnesses launch
 * with `?debug=1`. The handles expose no patient data or credentials,
 * but an always-on introspection hook in a shipped clinical-adjacent
 * build is an unnecessary attack surface.
 *
 * Note: this repo has no vite/client types, so `import.meta.env` is
 * read through a cast (Vite still replaces it at build time).
 */
function isDevBuild(): boolean {
  try {
    const meta = import.meta as unknown as { env?: { DEV?: boolean } };
    return meta.env?.DEV === true;
  } catch {
    return false;
  }
}

export function debugHandlesEnabled(): boolean {
  if (isDevBuild()) return true;
  try {
    return new URLSearchParams(window.location.search).has('debug');
  } catch {
    return false;
  }
}

/**
 * Publish the current snapshot to `window.__viaraEntryTiming` (or to
 * the injectable `target`, for tests). Timing numbers only — never any
 * patient data. Returns false when there is no snapshot to publish or
 * no target to publish to.
 */
export function publishEntryTiming(
  target?: Record<string, unknown>,
): boolean {
  const timing = getEntryTiming();
  if (!timing) return false;
  // AUD-18: never publish to the real window in a plain production
  // load — only with ?debug= (or an explicit test target, which
  // bypasses the gate by design). The numbers are unchanged; only
  // the exposure is gated.
  if (!target && !debugHandlesEnabled()) return false;
  const dest =
    target ??
    (typeof window !== 'undefined'
      ? (window as unknown as Record<string, unknown>)
      : undefined);
  if (!dest) return false;
  dest.__viaraEntryTiming = timing;
  return true;
}

/** Test-only reset: clears recorded mount / paint so a test can re-record. */
export function resetEntryTimingForTests(): void {
  mountMs = undefined;
  firstPaintMs = undefined;
}
