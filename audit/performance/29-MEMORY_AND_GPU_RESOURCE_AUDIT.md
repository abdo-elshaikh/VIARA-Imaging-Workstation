# 29 — Memory and GPU Resource Audit (Phase 12)

**Workstream:** W5 (independent audit; the auditor did not build the code and did not perform any earlier audit, remediation, or design refresh).
**Audited dist:** `apps/viewer/dist/assets/index-DpX6Fojy.js`, md5 `81e952c233c0cc0323137fa7de9a6034`; stylesheet `index-BmA07oG8.css`, md5 `f8a13688bbd30d0e81435b6755198126`. Verified unchanged before and after this audit's work. No build was run; the existing dist was exercised.
**Date:** 2026-12-01.
**Hardware (all numbers are labelled by this):** Ubuntu 24.04.5 VM, 4 vCPU visible (runtime shares 1.5), 7.7 GB RAM (~1.6 GB free at start, as low as ~155 MB free while other workstreams ran), no GPU, no Docker, Node v24.22.1. Headless Chromium (Playwright chromium-1255), software WebGL (SwiftShader). **There is no GPU in this VM; GPU memory is n/a and every rendering number is software WebGL.**
**Method:** harness `audit/w5-harness2.mjs` (PERF-006 cycles), `tests/headless/cache-eviction-check.mjs` (eviction run, `w5-eviction.log`, 7/7 PASS), code reading of `apps/viewer/src/lib/imageCache.ts` and `apps/viewer/src/lib/cleanup.ts`. Evidence: `~/workspace/.verify-tmp/w5/w5-run2.log`, `w5-eviction.log`, `audit/w5-cache-eviction-results.json`.

## Verdict

Memory behaviour is much improved over the pre-fix baseline but not fully explained. The tracked LRU cache never exceeds its 512 MB budget and evicts exactly as documented (plateau 256 images / 512.0 MB from slice 258). Total heap, however, runs 711–775 MB at that plateau — the 512 MB budget does not bound real memory (A5-11, P3). Open/close cycles show a small, perfectly monotonic used-heap growth of ~0.17 MB/cycle after forced GC (A5-06, P3) — not a confirmed leak, but unexplained. GPU-side behaviour is entirely unverified: no GPU, no context-loss handler, no texture/worker lifecycle tracing.

## 1. Heap baseline

| State | Used JS heap | Total JS heap |
|---|---|---|
| After mount (run1, quiet VM) | 15.5 MB | 21.6 MB |
| After mount (run2, loaded VM) | 15.7 MB | 23.5 MB |
| After 5-slice phantom import | ~20 MB (cycle 1 sample 20.9 MB) | 28–31 MB |

## 2. Open/close cycles (PERF-006)

**Method:** headless Chromium with `--js-flags=--expose-gc`; import the 5-slice phantom, close all studies, repeat 10×; call `window.gc()` then sample `performance.memory` before each sample. Cache returns to 0 images after every close.

| Cycle | Used heap (MB) | Total heap (MB) |
|---|---|---|
| 1 | 20.9 | 28–31 (oscillating) |
| 2 | 21.1 | 28–31 |
| 3 | 21.3 | 28–31 |
| 4 | 21.5 | 28–31 |
| 5 | 21.7 | 28–31 |
| 6 | 21.9 | 28–31 |
| 7 | 22.1 | 28–31 |
| 8 | 22.2 | 28–31 |
| 9 | 22.4 | 28–31 |
| 10 | 22.6 | 28–31 |

**Delta: +1.7 MB over 10 cycles, ~0.17 MB/cycle, monotonic in every single cycle.** Total heap is flat (28–31 MB) and the cache is 0 after every close, so this is **not** the previously suspected runaway growth (pre-fix baseline: total heap 30.5 → 58.3 MB over 10 cycles without forced GC). The deferred-GC explanation for the old growth is confirmed. What remains is a small residual retention of unknown origin — **A5-06 (P3)**. It is recorded as an observation, not a confirmed leak: no heap-snapshot diff was taken. If it is a real retention it accumulates ~17 MB per 100 studies opened in a long session.

**Verdict on PERF-006: PARTIAL / improved** — the runaway growth is gone; a small unexplained residual remains.

## 3. LRU cache and eviction (B-15)

- **Budget:** `DEFAULT_CACHE_BUDGET_BYTES = 512 MB`, `PREFETCH_COUNT = 2` (`imageCache.ts`).
- **Accounting:** `measuredImageBytes` prefers `getPixelData().byteLength`, then `sizeInBytes`, then a header estimate from `decodedImageBytes` (falls back to a 64×64 assumption when rows/columns are missing). `LruImageCache.put` evicts LRU entries until within budget and refuses single images over budget.
- **My re-run (7/7 PASS):** 260×1024×1024 scale series (520 MB decoded) imports in 2991 ms; cache counts the initially shown image after import (2.0 MB · 1 image); eviction fires at **slice 258**; count plateaus at **256 images / 512.0 MB** while slices advance to 260; cache never exceeds the budget; viewport still renders after eviction (Slice 260 / 260 · WW 400 / WL 40); zero page errors.
- **Verdict on B-15: CONFIRMED-FIXED** — reproduced exactly (eviction at 258, plateau 256 / 512.0 MB). Prior results file was backed up to `/tmp` before the run and restored byte-identically (md5 `6f79ca555917dc09c70d07570574fcfd`); my copy is at `audit/w5-cache-eviction-results.json`.
- **Heap vs budget (A5-11, P3):** at the plateau the JS heap is **711–775 MB** (eviction sample 775 MB; plateau samples 711, 733, 754, 775, 729, 738 MB) while the tracked cache is 512.0 MB. The budget bounds tracked LRU image bytes only — decoder working memory, Cornerstone volumes/textures, DOM, and JS objects are outside it. The 512 MB figure understates the real footprint by ~40–50%. On a low-memory machine the viewer can approach OOM even though the cache-status line says it is "within budget".

## 4. Cache growth during navigation (PERF-004)

- 10 rapid frame fills in ~1 s (50-slice series): cache **3 → 14 images** (+11). Pre-fix baseline: 17 → 41 (+24). The settled-prefetch fix works for speculative prefetch, but shown images are recorded immediately, so transient slices still accumulate — **A5-05 (P2)**, see doc 28 §5.
- At 200-slice scale the cache is cumulative and path-dependent: 4 images at slice 50, 7 at 100, 10 at 150, 11 at 200, 13 returning to 100.

## 5. Prolonged session

- **No multi-hour soak was run.** The longest single session in this audit was tens of minutes across probes. The 10-cycle PERF-006 run (§2) is the only repeated-lifecycle evidence; it shows +1.7 MB over 10 cycles after forced GC (A5-06). A prolonged-session soak with a heap-snapshot diff is still needed before any claim about long-session stability can be made.

## 6. GPU resources

- **GPU memory: n/a.** No GPU in this VM; all rendering is SwiftShader software WebGL.
- **3D frame rate: n/a.** The 60.7 fps number recorded in doc 28 is the page's requestAnimationFrame rate under SwiftShader, not a volume-render or 3D frame rate, and must never be quoted as GPU performance.
- **WebGL context loss: no handler.** There is no `webglcontextlost`/`webglcontextrestored`/`loseContext` listener anywhere in `apps/viewer/src/` (grep 0 matches). The headless probe could not obtain a GL context to lose ("no gl context"), so runtime behaviour is **NOT_VERIFIED**; statically there is no recovery path — **A5-08 (P2)**, see doc 25 §1 row 19.
- **Unreleased GPU textures / workers / listeners:** not traced. No CDP DOMDebugger in this shell, so no listener/timer enumeration was performed after close; worker lifecycle (compute worker 3.06 MB, decode worker 212 KB, WASM decoders ~1.9 MB) was not traced. Indirect evidence only: 0 page errors across all runs and the cache returning to 0 after every close.
- **GC pressure:** no GC-pause instrumentation was run; the oscillating total heap (28–31 MB in the cycle run; 52–775 MB across the eviction run's samples) is consistent with normal V8 behaviour at these sizes, but no pause-time claim is made.

## 7. Memory copies and redundant decoding

- No redundant decoding was demonstrated: the cache is keyed per image and the B-14 header probe showed exactly one QIDO request per click (no duplicate fetch observed). No systematic audit of decode duplication or memory copies was performed — no claim is made either way.
- The main import path parses files sequentially (`for…await parseDicomFile`) with no progress or cancel (A5-04, doc 25); a large import holds the main thread in parse chunks, but no long-task measurement was taken.

## 8. Prior findings in scope — re-check verdicts

| Finding | Verdict | My evidence |
|---|---|---|
| B-15 LRU budget / eviction | CONFIRMED-FIXED | §3: eviction at slice 258, plateau 256 / 512.0 MB, 7/7 PASS, my own re-run. |
| PERF-006 heap growth over open/close cycles | PARTIAL / improved | §2: +1.7 MB over 10 cycles after forced GC (was 30.5→58.3 MB total without forced GC); residual +0.17 MB/cycle unexplained (A5-06). |
| PERF-004 rapid-navigation prefetch | PARTIAL | §4 / A5-05. |
| ADV-02 CSP wildcard include | CONFIRMED-FIXED | Doc 26 §6 (live nginx, stray file ignored). |
| SEC-06 CSP connect-src | CONFIRMED-FIXED | Doc 26 §6 (live header served by host nginx 1.24.0; container check still NOT_VERIFIED). |

## 9. New findings in this phase

| ID | Sev | Finding |
|---|---|---|
| A5-06 | P3 | Small monotonic heap growth ~0.17 MB/cycle over 10 open/close cycles after forced GC (unconfirmed leak — needs a heap-snapshot diff). |
| A5-11 | P3 | Cache budget does not bound total JS heap (711–775 MB at the 512 MB plateau). |
| A5-05 | P2 | Rapid navigation still accumulates transient slices in the cache (cross-referenced from doc 28). |

Full reproduction steps, baseline evidence, impact, and proposed corrections: `audit/findings/w5.csv`.

## 10. NOT_VERIFIED (Phase 12 — memory/GPU)

- GPU-machine render and GPU memory (no GPU in this VM).
- WebGL context-loss / GPU failure handling at runtime (could not trigger headless; no handler in code — A5-08).
- Prolonged (multi-hour) session behaviour; heap-snapshot diff for the A5-06 residual.
- Listener/timer/worker/texture lifecycle after close (not traced).
- Series above ~500 images; real clinical series.
- React re-render counts and main-thread blocking (no profiler/long-task instrumentation).
- Docker deployment (Dockerfile build, compose up, nginx from the container, `nginx -t` inside the image).
