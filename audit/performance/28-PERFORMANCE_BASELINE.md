# 28 — Performance Baseline (Phase 12)

**Workstream:** W5 (independent audit; the auditor did not build the code and did not perform any earlier audit, remediation, or design refresh).
**Audited dist:** `apps/viewer/dist/assets/index-DpX6Fojy.js`, md5 `81e952c233c0cc0323137fa7de9a6034`; stylesheet `index-BmA07oG8.css`, md5 `f8a13688bbd30d0e81435b6755198126`. Verified unchanged before and after this audit's work. No build was run; the existing dist was exercised.
**Date:** 2026-12-01.
**Hardware (all numbers are labelled by this):** Ubuntu 24.04.5 VM, 4 vCPU visible (runtime shares 1.5), 7.7 GB RAM (~1.6 GB free at start, as low as ~155 MB free while other workstreams ran), no GPU, no Docker, Node v24.22.1. Headless Chromium (Playwright chromium-1255), software WebGL (SwiftShader). **Nothing in this document is GPU-machine performance.**
**Method:** harness `audit/w5-harness.mjs` (run1), `audit/w5-harness2.mjs` (run2), `audit/w5-harness3.mjs` (run3), `audit/w5-harness4.mjs`/`w5-harness5.mjs` (runs 5–6), and `tests/headless/cache-eviction-check.mjs` (eviction run). Logs: `~/workspace/.verify-tmp/w5/w5-run1.log` (aborted), `w5-run2.log` (aborted), `w5-run3.log` (complete, 29 checks), `w5-eviction.log` (7/7 PASS). Results JSON: `audit/w5-results.json`, `audit/w5-results2.json`, `audit/w5-results3.json`, `audit/w5-cache-eviction-results.json`.
**Datasets:** synthetic phantoms only — 5-slice phantom, 50-slice series, 200-slice series, 24-slice volume, 260×1024×1024 scale series (520 MB decoded). No real clinical series was available. Series above ~500 images were **not** run: the VM cannot be trusted for them (see §7).

## Verdict

On the datasets this VM can support, the viewer is fast: cold mount 508–1084 ms, 200-slice import 917 ms (faster than the documented 1366 ms claim), frame navigation 106–189 ms, MPR init 113 ms, PNG export 71 ms. The bundle is large (10.1 MB total, 4.79 MB main chunk) but gzip brings the main chunk to ~1.35 MB. Two performance defects remain: rapid navigation still accumulates transient slices in the cache (A5-05, P2 — improved but not fixed), and the 512 MB cache budget does not bound total JS heap, which reaches 711–775 MB at the eviction plateau (A5-11, P3). Small monotonic heap growth (~0.17 MB/cycle over 10 open/close cycles) is unexplained (A5-06, P3). Re-render counts, main-thread blocking, and GPU-side behaviour were not instrumented — see §7.

## 1. Bundle size and chunk analysis

`dist/` total **10,086,255 B**.

| Asset | Bytes | gzip (level 9) | Notes |
|---|---|---|---|
| `assets/index-DpX6Fojy.js` (main bundle) | 4,791,699 | 1,347,958 (earlier `gzip -c` gave 1,355,930) | App + Cornerstone + React. |
| `assets/computeWorker-Dr6lwuAg.js` | 3,061,477 | 858,818 | Volume/MPR compute worker — the second-largest chunk. |
| `assets/decodeImageFrameWorker-DYk2EFoU.js` | 211,758 | — | Frame decoder worker. |
| `assets/index-BmA07oG8.css` | 17,361 | 3,763 | Stylesheet. |
| WASM decoders (~1.9 MB total) | jpegxl 1,090,788; openjphjs 299,948; openjpeg 260,334; libjpegturbo 180,508; charlson 145,438 | — | Codec support for compressed transfer syntaxes. |
| `assets/jpeg-BQEpTZHd.js` | 10,527 | — | |
| `assets/lossless-BHCTlzxT.js` | 15,604 | — | |

Runtime dependencies: 7 (Cornerstone core/tools/dicom-image-loader, dicom-parser, events, react, react-dom). Dev dependencies: 7. No dependency bloat was found beyond what the feature set requires; the compute worker (3.06 MB) is the largest single cost after the main bundle and is the price of the MPR/segmentation features.

## 2. Startup

| Metric | Run1 (quiet VM) | Run2 (loaded VM) | Notes |
|---|---|---|---|
| Cold-load wall | 1379 / 1093 / 1074 ms | 1764 / 1560 / 1285 ms | Fresh contexts, 3 runs each. Load-sensitive. |
| `timeToMountMs` | 667.7 / 508 / 545.3 ms | 1083.9 / 734.3 / 612.8 ms | The honest mount number. The old 547–672 ms claim is roughly reproduced on a quiet VM but is load-sensitive. |
| `firstPaintMs` | 100 / 184 / 152 ms | 184 / 136 / 208 ms | **Pre-JS shell paint**, not time-to-first-image. Must be labelled as such. |
| `timeToFirstPaintMs` | omitted in all runs | omitted in all runs | Omitted when shell paint predates module init — correct per the PERF-002 fix; never negative. |
| Warm reload wall | 784 / 729 ms | 801 / 532 ms | |
| Baseline heap after mount | 15.5 MB used / 21.6 MB total | 15.7 / 23.5 MB | `performance.memory`. |
| Page errors at mount | 0 | 0 | |

## 3. Study load and navigation

| Operation | Measured | Notes |
|---|---|---|
| 5-slice phantom import | 211 ms (run1) / 183 ms (run2) | Cache `0.1 MB · 1 image` after import. |
| 50-slice import | 304 ms | |
| 200-slice import | **917 ms** | Faster than the documented 1366 ms claim. |
| 260×1024×1024 scale import | 2991 ms | 520 MB decoded; eviction run (see §5). |
| 24-slice volume import | 73 ms | |
| Frame navigation (50-slice, to slices 25/50/1) | 189 / 106 / 113 ms | |
| Series switching | Not measured as a separate timed operation | The merge test switched studies without timing; no defect observed. |
| Time to first image | No separate measurement | The first image renders as part of the import + mount; `firstPaintMs` (100–208 ms) is the shell paint, not the first image. |

## 4. Interaction latency

| Operation | Measured | Notes |
|---|---|---|
| MPR init (study-header click → `.mpr-panel` visible) | **113 ms** | 24-slice volume. |
| Threshold segmentation | **142 ms** (4169 voxels) | 24-slice volume. |
| PNG export | **71 ms** | Download received (`viara-export-1.2.826…png`). |
| requestAnimationFrame rate | **60.7 fps over 3 s** | **This is the page's rAF rate under SwiftShader — not a volume-render or 3D frame rate.** It must never be quoted as 3D performance. |
| Windowing / zoom / pan latency | Not measured | No timed probe was run for these interactions; no defect was observed in manual headless use. |
| 3D frame rate | n/a | No GPU in this VM; software WebGL only. |

## 5. Cache, prefetch, and eviction

- **Prefetch (PERF-004): PARTIAL.** 10 rapid frame fills in ~1 s on the 50-slice series: cache **3 → 14 images** (+11), settled Slice 25/50. Pre-fix baseline was 17 → 41 (+24). The settled-prefetch fix (400 ms timer, re-checks the slot is still on the scheduled frame) works for speculative prefetch, but every transient slice the viewport actually shows is still recorded immediately, so rapid scrolling still accumulates unviewed slices — **A5-05 (P2)**.
- **Cache accounting at small scale:** 200-slice series: 4 images at slice 50, 7 at 100, 10 at 150, 11 at 200, 13 returning to 100 — **cumulative and path-dependent**, consistent with the prior audit (not the old "3 images at slice 100" claim).
- **Eviction (B-15): CONFIRMED-FIXED by my own re-run** (`tests/headless/cache-eviction-check.mjs`, `w5-eviction.log`, 7/7 PASS; prior results file backed up to `/tmp` and restored byte-identically, md5 `6f79ca555917dc09c70d07570574fcfd`; my copy at `audit/w5-cache-eviction-results.json`). 260 files import in 2991 ms; cache counts the initially shown image after import (2.0 MB · 1 image); eviction fires at **slice 258**; count plateaus at **256 images / 512.0 MB** while slices advance to 260; cache never exceeds the 512 MB budget; viewport still renders after eviction (Slice 260 / 260 · WW 400 / WL 40); zero page errors and zero non-VR-warning console errors.
- **Heap vs budget (A5-11, P3):** at the eviction plateau the JS heap is **711–775 MB** (eviction sample 775 MB) while the tracked cache is 512.0 MB — ~200–260 MB above the budget. The budget bounds tracked LRU image bytes only, not decoder working memory, Cornerstone volumes/textures, DOM, or JS objects.

## 6. Comparison against documented claims

| Claim | Verdict | Evidence |
|---|---|---|
| PERF-002 entry timing (no negative `timeToFirstPaintMs`) | **CONFIRMED-FIXED** | §2: field omitted when paint predates module init; `timeToMountMs` 508–1084 ms. |
| PERF-004 rapid-navigation prefetch (cache no longer floods) | **PARTIAL** | §5: 3→14 vs pre-fix 17→41; transient slices still accumulate (A5-05). |
| PERF-005 / SEC-07 entrypoint escaping | **CONFIRMED-FIXED** | Doc 26 §6: hostile URLs round-trip or are sanitised; valid JSON in all cases. |
| PERF-006 heap growth over open/close cycles | **PARTIAL / improved** | Doc 29 §2: used heap 20.9→22.6 MB over 10 cycles with forced GC (+1.7 MB, monotonic ~0.17 MB/cycle — A5-06); total heap flat 28–31 MB (was 30.5→58.3 MB without forced GC). The deferred-GC explanation is confirmed; a small residual growth remains unexplained. |
| 200-slice import 1366 ms | **Holds (beaten)** | Measured 917 ms. |
| B-15 eviction at slice 258, plateau 512.0 MB / 256 images | **CONFIRMED-FIXED** | §5: reproduced exactly (eviction at 258, plateau 256 / 512.0 MB). |
| 60.7 fps | **Mislabeled if quoted as 3D fps** | §4: rAF rate under SwiftShader, not a render frame rate. |

## 7. What was not measured / NOT_VERIFIED

- **Series above ~500 images** (500 / 1000 / 5000-image series): not run. The VM (1.5 shared CPU, ~1.6 GB RAM free, as low as ~155 MB free while other workstreams ran) cannot be trusted for them; the largest series driven was 260×1024×1024 (520 MB decoded).
- **Real clinical series:** none available; all datasets are synthetic phantoms.
- **GPU-machine render:** no GPU in this VM; all rendering is SwiftShader software WebGL.
- **React re-renders:** no profiler instrumentation was run headless; no re-render counts are claimed.
- **Main-thread blocking:** no long-task instrumentation was run; no blocking measurements are claimed.
- **Redundant decoding / repeated network requests:** no duplicate fetch was observed in my runs (the B-14 header probe showed exactly one QIDO request per click), but no systematic request-deduplication audit was performed.
- **Unreleased GPU textures / workers / listeners:** not traced (no CDP DOMDebugger in this shell); worker lifecycle not traced.
- **Prolonged session:** no multi-hour soak; the longest single session was tens of minutes across probes. See doc 29.
- **Windowing / zoom / pan latency:** not timed (see §4).

## 8. Hardware budgets (proposals, not verified specs)

These are **proposals grounded in my measurements**, not verified vendor specs. They assume the viewer as shipped (10.1 MB dist, 512 MB tracked cache budget, ~775 MB JS heap at the eviction plateau).

| | Minimum (proposed) | Recommended (proposed) |
|---|---|---|
| RAM | 8 GB system (the viewer alone needs ~800 MB JS heap at the 512 MB cache plateau, plus browser and OS) | 16 GB |
| CPU | Dual-core, 2 GHz | Quad-core, 3 GHz+ |
| GPU | Any GPU with WebGL2, or SwiftShader-class software rendering for small series only | Discrete or modern integrated GPU with WebGL2 (required for smooth MPR/3D on large series; untested here) |
| Disk | SSD, 500 MB free for the app + cache | SSD, 2 GB free |
| Network | 10 Mb/s to the PACS/gateway | 100 Mb/s+ (a 200-slice study is ~25 MB at 131,072 B/frame) |

Grounding: baseline heap 15.5 MB after mount; 200-slice import 917 ms on 1.5 shared CPUs; heap at the 260-slice plateau 711–775 MB; cold mount 508–1084 ms headless. On a machine below the minimum (e.g. 4 GB RAM), the ~775 MB heap at plateau plus the OS and browser leaves little headroom and the OOM risk is real — this is why A5-11 matters.

## 9. New findings in this phase

| ID | Sev | Finding |
|---|---|---|
| A5-05 | P2 | Rapid navigation still accumulates transient slices in the cache (3→14 for 10 jumps; PERF-004 partial). |
| A5-06 | P3 | Small monotonic heap growth ~0.17 MB/cycle over 10 open/close cycles after forced GC (unconfirmed leak). |
| A5-11 | P3 | Cache budget does not bound total JS heap (711–775 MB at the 512 MB plateau). |

Full reproduction steps, baseline evidence, impact, and proposed corrections: `audit/findings/w5.csv`.
