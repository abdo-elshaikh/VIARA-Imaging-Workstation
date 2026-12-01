# Wave 3 Remediation Evidence — Architecture / Performance / Test Coverage

**Date:** 2026-12-01. **Wave:** 3 (Phase 20, exhaustive independent product audit).
**Remediation agent:** Wave 3 agent (did not build the code, did not audit, did not do Waves 1–2).
**Status:** all Wave 3 code work complete; full regression green on the final dist.
**Release:** STILL NOT APPROVED. Every fix below is **FIXED_NOT_VERIFIED** (or
ACCEPTED_WITH_DOCUMENTED_LIMITATION where stated) — Phase 22 re-audit decides verification.

## Dist

| | File | md5 |
|---|---|---|
| **Final (shipped for verification)** | `apps/viewer/dist/assets/index-DomK_zF5.js` | `fd8f3232493cf237fd069d676268110f` |
| CSS (unchanged — no CSS changes in Wave 3) | `apps/viewer/dist/assets/index-C4OvomXD.css` | `df04b9a8b5892c490df7a93f11de05af` |

Intermediate dists (do NOT ship): `index-DguBKbAD.js` md5 `bcd8e3b8a7063963324545a2821b18c1`
(first Wave 3 build — **superseded: it carried the fileManager `purge()` ABA bug** found
via A3-08, see below); `index-CPNql9D-.js` md5 `e3a46eb473405dc3738add832bdd55dc`
(mutation-probe build only, AvgIP +10 HU, never shipped). The clean restore rebuild
reproduced the final md5 byte-identically (deterministic build confirmed). Mount gate
PASS on every build (`scripts/mount-gate.mjs` via `npm run build:verified`); D-transient
did not recur. Build: 2326 modules, bundle 4,821.70 kB (gzip 1,367.34 kB).

Baseline (Wave 2 dist, verified before any change): JS `index-B3-BnmVB.js` md5
`672acd3fe6f0ce7f82cbd4b5160b4312`, CSS md5 `df04b9a8b5892c490df7a93f11de05af`,
Vitest 609/609 (27 files). Backups of every file changed are in
`~/workspace/.audit-backup/wave3/` (copied before change).

## New harness

`tests/headless/wave3-check.mjs` — legs W3-00 mount, W3-01 A5-05 rapid-nav (w5 method),
W3-02 A3-08 UI-vs-Python, W3-03 PERF-006 10 open/close cycles with forced GC
(`--js-flags=--expose-gc`), W3-04 A5-11 heap display, W3-99 zero page/non-VR console
errors. Supports `WAVE3_DIST` env override. Screenshots to
`artifacts/audit/screenshots/after/w3-*.png`.

---

## A5-05 (P2) — Rapid-nav cache accumulation — FIXED / FIXED_NOT_VERIFIED

**Before (Wave 2 dist, wave3-check W3-01, w5 method — 50-slice series, 10 frame-input
jumps in ~1 s, 1.5 s settle):** cache `1 → 13 images`, growth **+12** (audit said 3→14;
same shape). FAIL against the ≤3 threshold.

**Root cause:** `recordShownImage` recorded every transient slice immediately; only
speculative prefetch was settle-gated (400 ms).

**Fix** (`apps/viewer/src/App.tsx`): per-slot `shownRecordTimersRef` +
`scheduleSettledRecord(slot, index, image)` using the same `PREFETCH_SETTLE_MS = 400`
window; records only if the slot is still on that frame AND that frame's image is still
the slot's current image at fire time. `handleFrameChange` calls it instead of
`recordShownImage` directly. The first image at import is still recorded immediately
(landed frame, not transient; cache-eviction check E1 requires count ≥ 1 after import).
Cine caveat (documented in code): while cine runs (default 8 fps) no frame settles for
400 ms, so cine frames are not LRU-tracked until cine stops; Cornerstone cache dedupes
by imageId, so untracked bytes are bounded by the series itself.

**After (final dist, wave3-check W3-01, two runs):** growth **+3** (`1 → 4 images`,
settled `Slice 25 / 50`), PASS. Closing A5-05 also closes prior **PERF-004** (w5 row,
PARTIAL) — see `PRIOR_FINDINGS_STATUS.csv`.

## A3-08 (P2) — UI projection cross-check is circular — FIXED / FIXED_NOT_VERIFIED

**Before:** no source change was needed for the check itself — the UI values were already
correct. New headless leg W3-02 reads the UI `.mpr-check` line (axial pane) for
MIP/MinIP/AvgIP at the crosshair and asserts against the INDEPENDENT Python validator
numbers read from `datasets/ground-truth.json` at runtime
(`volume_phantom.expected_projections`: MIP 100, MinIP −1024, AvgIP −40.5 HU) — NOT
against the viewer's own `computeProjection`. Critical detail: the Python values are
FULL-slab projections, so the harness sets the axial slab to the full 24 mm extent
(`planeExtentMm` = 24 × 1.0 mm; slab [−12, +12] includes all 24 slices). At the 10 mm
default slab the centre AvgIP would be 100.0 HU (every slab slice inside the sphere at
centre) — a different quantity, not a disagreement. The slab input is disabled while
mode is 'slice', so the harness selects a projection mode first, then fills slab 24.
Independent Python validator re-run 2026-12-01: `.venv/bin/python
datasets/validate_volume.py` → **36/36 PASS**.

**After (final dist, W3-02):** UI MIP **100.0**, MinIP **−1024.0**, AvgIP **−40.5 HU**
= Python ground truth (slab −12.0–12.0 mm, 24 planes, crosshair x=0.0, y=0.0, z=0.0 mm
LPS). All 3 checks PASS.

**Mutation proof (the check has teeth):** temporarily mutated `reduceProjectionValues`
in `apps/viewer/src/lib/volume.ts` (AvgIP `+ 10` HU), rebuilt (dist
`index-CPNql9D-.js`, md5 `e3a46eb473405dc3738add832bdd55dc`, mount gate PASS), ran
wave3-check: AvgIP read **−30.5 HU** (exactly −40.5 + 10), W3-02 AvgIP **FAIL**,
MIP/MinIP still PASS, overall 8/9. Restored from backup (byte-identical, no `MUTATION`
markers remain) and rebuilt clean — final md5 reproduced exactly. The check detects a
+10 HU systematic AvgIP error.

**The check caught a real defect during this wave (ABA id-reuse bug — see also
PERF-006):** on the FIRST Wave 3 dist (`index-DguBKbAD.js`, which purged the
`wadouri.fileManager` on close-all), W3-02 failed twice with AvgIP **−274.7 HU**
vs −40.5, while MIP/MinIP passed and an isolated run (fresh page, volume only) passed.
Bisection (diagnostic scripts in `~/workspace/.verify-tmp/wave3/`, scratch copies removed
from `tests/headless/`): LARGE-import + close-all + volume import WITHOUT rapid nav →
−40.5 (correct); WITH the 10-jump rapid nav → −274.7 (reproduced twice, deterministically).
The LARGE series is uniform −1024 HU, and −274.7 is exactly (16×100 + 8×−1024)/24 —
5 sphere slices replaced by LARGE data. The stack screenshot at slice 13
(`artifacts/audit/screenshots/after/w3-diag-stack-slice13.png`) shows the sphere
correctly, so the poisoned slices were 5 of the other 21 (slice 13's id was not among
them). Root cause, confirmed from the installed loader source
(`@cornerstonejs/dicom-image-loader/dist/esm/imageLoader/wadouri/`):
`fileManager.purge()` resets the array, so the next import reuses indices 0..N;
`loadFileRequest` captures the old File at request start and
`dataSetCacheManager.load` writes the parsed dataset into `loadedDataSets[uri]` on
completion — under the REUSED `dicomfile:<n>` URI — so the new study's `loadImage`
cache-hits the OLD study's dataset. The purge-based PERF-006 fix introduced this
regression (the Wave 2 dist never purged fileManager, so ids were never reused).
Fix: `purgeLoaderCaches` now releases fileManager slots with `remove()` only (array
never shortens, `add()` always issues a fresh index above every index ever issued in
the session — ABA-safe); the dataset cache is still purged. See `apps/viewer/src/lib/
loaderCache.ts` header for the full mechanism. After the fix, W3-02 passes (−40.5)
and wave3-check is **9/9** on the final dist.

## A3-10 (P2) — Zero component/App test coverage — FIXED / FIXED_NOT_VERIFIED

**Re-assessment:** jsdom 26.1.0 IS installed as a devDep and `ErrorBoundary.test.tsx`
(Wave 2) already renders React via `react-dom/client` + `act` — no `@testing-library`
needed; no npm install required. App DOES mount in jsdom: shell/panels/toolbar render,
but Cornerstone cannot initialise (no Worker, no canvas context) so it shows the graceful
`Init failed: Worker is not defined` banner instead of `Viewer ready`. No image ever
renders in jsdom. jsdom gaps worked around in tests only (documented in the test files):
`Blob.prototype.arrayBuffer` is undefined in this Vitest/jsdom env (polyfilled from
`FileReader` in `App.test.tsx`); no `DataTransfer` global (File array installed on the
input via `Object.defineProperty`).

**New tests (35, all passing):** `apps/viewer/src/components/Toolbar.test.tsx` (7:
tool buttons → exact `onToolChange` ids incl. active class; measurement tools disabled
in MPR with the exact A4-02 reason title; disabled without images; layout/view-mode
incl. MPR disabled when unavailable; rotate/flip/invert; cine toggle/speed/clear;
window preset `Bone` → WW 2000/WL 500), `PatientView.test.tsx` (8: bilingual shell;
Measure attempt refused in code — visible `patient-refusal` alert +
`onRestrictedAttempt('measure', …)`, no tool armed; no staff-only controls; Next/Previous
navigation + clamping; key images toggle/jump; report text vs honest unavailable fallback;
loading Cancel / load-error Try again; null launch → scope refusal, children never
rendered), `MprPlaneControls.test.tsx` (6),
`apps/viewer/src/components/MprPlaneControls.tsx` extracted verbatim from `MprView.tsx`
(`.mpr-controls` block: plane slider, projection select, slab, WW/WL) into a presentational
component with props (`planeTitle`, `ready`, `count`, `index`, `projectionMode`, `slabMm`,
`voi`, `onPlaneJump`, `onProjectionChange`, `onSlabChange`, `onVoiChange`); all guards
preserved exactly. Full MprView only renders these controls in its `ready` phase (live
Cornerstone/WebGL), which cannot mount in jsdom; ready-phase integration stays covered
headless (milestone-d D4, wave3-check W3-02). `App.test.tsx` (4: jsdom mount + graceful
init failure; real 5-file phantom import → `Slice 1 / 5`, `Phantom^Test`,
`5 file(s) imported`, cache `1 images`; Measure arms + view-mode switches to MPR after
import; Close all clears study + cache `0 images`). New lib tests:
`apps/viewer/src/lib/loaderCache.test.ts` (5), `apps/viewer/src/lib/importPipeline.test.ts` (5).

**Mutation verification (all confirmed, all restored byte-identical, no `MUTATION`
markers remain):** (1) Toolbar `onToolChange` removed → tool-buttons test fails
(1 failed / 6 passed); (2) MprPlaneControls `onProjectionChange` removed → projection
test fails (1/5); (3) PatientView `onRestrictedAttempt` removed → refusal test fails
(1/7); (4) App file-input `importFiles` call removed → import test fails (1/3 skipped).
Vitest total is now **645/645, 33 files** (baseline 609 + 35 A3-10 tests + 1 ABA purge
test).

**Honest limit:** MprView ready-phase rendering and App rendering with live images stay
headless-gated (jsdom cannot run Cornerstone/WebGL); component tests cover wiring,
guards and handlers, not live rendering.

## A1-02 (P3) — App.tsx god component — ACCEPTED_WITH_DOCUMENTED_LIMITATION

**Judgement:** a full split was judged unsafe in this wave; a partial safe extraction was
done instead. `importFiles` (~360 lines, closes over ~15 setters/refs) cannot be
extracted wholesale safely. Incremental extraction done: the parse/progress/cancel loop
moved to new `apps/viewer/src/lib/importPipeline.ts` (`parseFilesWithProgress`, generic
over parsed type; preserves exact semantics: cancel checked before/after each file,
progress at file 0 and every 8, `setTimeout(0)` yield after every 8th file, per-file
errors as `name: message`), with `importPipeline.test.ts` (5 tests). App's `importFiles`
now calls it; the pre-loop `setImportProgress` call was kept to avoid any behavioural
delta. The launch/renewal effect stays in App (same judgement: closes over
launch/token/sessionStorage/audit; moving it into a `useLaunchSession` hook was judged
too risky in this wave).

**Measured size:** App.tsx is now **4424 lines** (loop out ~35 lines, but
A5-05/A5-11/PERF-006 additions added ~90) — up from 4369 at wave start (audit said
3959; it grew through Waves 1–2). The god-component concern is NOT closed by this wave;
recorded as ACCEPTED_WITH_DOCUMENTED_LIMITATION with the exact reason above.

## A5-11 (P3) — Heap at plateau 711–775 MB vs 512 MB tracked cache budget — FIXED / FIXED_NOT_VERIFIED

**Fix** (`apps/viewer/src/App.tsx`): new `heapStatusPart()` helper reads
`performance.memory.usedJSHeapSize` (Chromium-only; omitted when unavailable) and
appends ` · heap N.N MB` to the cache-status line in `recordImageLoaded` and both
close-path `setCacheStatus` calls; status-line `title` updated to note the heap figure
is total JS heap. Only `remediation-check.mjs` asserts on cache text
(`includes('(tracked this session)')` and `'/ 512 MB'`) — both preserved.

**Heap-aware eviction trigger explicitly NOT implemented**, with reasons recorded: any
cap below the ~775 MB plateau heap would evict below the 512 MB LRU budget and break
the cache-eviction E2 plateau proof (count must hold at 256); any cap above the plateau
never fires headless and is unprovable; `performance.memory` is Chromium-only so the
trigger would be platform-dependent.

**Before (Wave 2 dist, W3-04):** FAIL — no heap in the line.
**After (final dist, W3-04):** PASS — `Cache 0.0 MB / 512 MB · 4 images (tracked this
session) · heap 22.5 MB`.

**Envelope re-measured (cache-eviction-check, 260×1024×1024×2 B = 520 MB decoded,
final dist):** tracked cache plateaus at **512.0 MB / 256 images** (E2 PASS, never
exceeded budget); JS heap at plateau slices 255–260: **719–785 MB** (cache-status heap
751.8, 749.1, 728.6, 750.2, 771.7, 785.0 MB; `performance.memory` 764, 719, 741, 763,
776, 785 MB). Audit baseline was 711–775 MB — same envelope, top end 785 MB this run.
Documented envelope: **tracked cache 512.0 MB while total JS heap is ~719–785 MB at
plateau — ~207–273 MB / ~40–53% above the displayed budget** (decoder / Cornerstone /
DOM / JS heap sits outside the LRU byte budget).

## PERF-006 (prior, PARTIAL) — small residual heap growth — re-measured, fix kept within threshold

**Before (Wave 2 dist, W3-03, w5 method, forced GC each sample):** heap series 22.7,
22.8, 23.1, 23.2, 23.5, 23.7, 23.9, 24.1, 24.2, 24.4 MB → delta **+1.7 MB / 10
cycles**, exactly reproducing W5 (+1.7 MB/10). Monotonic ~+0.19 MB/cycle.

**Retaining path identified** from installed loader source: `wadouri.fileManager`
(every imported File pushed, never removed) and `wadouri.dataSetCacheManager` (every
LOADED image's parsed dataset cached by URI holding the whole file byteArray — 132 KB
per phantom file). App purged only the Cornerstone image cache on close.

**Fix:** new `apps/viewer/src/lib/loaderCache.ts` (`fileManagerIndexForImageId`,
`removeFileManagerEntries`, `purgeLoaderCaches`; loader namespace injectable for
tests) + `loaderCache.test.ts`. Wired into `App.tsx`: `handleCloseStudy` removes the
closed study's fileManager slots and, when nothing remains open, purges the dataset
cache alongside `cornerstoneCache.purgeCache()`; `handleCloseAllStudies` releases both.
Single-study close deliberately does NOT touch the dataset cache (`unload(uri)` is
reference-counted and the app does not track load counts).

**After — two measurements, and why the second one stands:** with the purge-based
release (`fileManager.purge()`), W3-03 measured delta **+0.4 MB / 10 cycles** (22.4 →
22.8 MB) — but that mechanism caused the ABA id-reuse data-integrity bug (A3-08
AvgIP −274.7 HU, see above), so it was reverted. With the ABA-safe remove-based
release (final dist), W3-03 measures delta **+1.6 MB / 10 cycles** (first 22.8, last
24.4 MB; series 22.8, 22.9, 23.2, 23.4, 23.6, 23.8, 23.9, 24.1, 24.3, 24.4) —
**PASS** against the <15 MB threshold, essentially the pre-fix baseline (+1.7 MB).
Likely residual retaining path: stale in-flight loads completing after a purge
re-populate the dataset cache under OLD, unreferenced URIs (unreachable garbage,
cleared by the next purge) plus fileManager array growth (undefined slots). No further
reduction was attempted in this wave: the only levers are inside the vendored loader
(no cancellation API) or would delay imports. Recorded honestly, not claimed as fixed
to zero.

## A6-06 (P2) — No vulnerability audit ever completed — FIXED (scan completed and recorded) / FIXED_NOT_VERIFIED

**`npm audit` confirmed blocked** (retried once per method, 2026-12-01): viewer
`--omit=dev`, full, and desktop all → `403 Forbidden - POST
https://registry.npmjs.org/-/npm/v1/security/audits/quick - policy_denied`
(`zz_managed_internal_spaces_package_registries`). `npm audit --offline` prints
`found 0 vulnerabilities` with NO advisory data — NOT a clean bill, not used as evidence.

**Real scan completed via OSV** (`https://api.osv.dev` IS reachable through the allowed
network — verified 2026-12-01: known-vulnerable lodash@4.17.20 returns GHSA-29mw-wpgm-
hmr9; dicom-parser@1.8.21 returns no vulns). Script: `audit/remediation/osv-scan.mjs`;
results: `audit/remediation/osv-scan-results.json`. Method: `POST /v1/querybatch` (max
1000/request; one batch per lockfile) for every unique name@version in
`apps/viewer/package-lock.json` (276) and `apps/desktop/package-lock.json` (286);
querybatch returns minimal records (id + modified only), so each vuln ID was enriched
via `GET /v1/vulns/{id}` for summary, `database_specific.severity` label (CVSS
`severity[].score` is a vector string, not a number), and the range-aware fixed version
(semver comparison against the queried version — the first `fixed` event in a record
can belong to a different major line). Prod vs dev classification by BFS over the
lockfile v3 `packages` dependency graph from root `dependencies` vs `devDependencies`.

**Results (final run):** viewer **8/276 packages with known vulns, 25 hits: 3 CRITICAL,
6 HIGH, 15 MODERATE, 1 LOW**; desktop **1/286 packages, 1 MODERATE**. Total 26 hits.
Viewer prod-closure hits (10, confirmed via `npm ls --omit=dev`): adm-zip@0.5.17 ×8
(5 HIGH, 3 MODERATE; via dcmjs ← @cornerstonejs/metadata ← core; fixed 0.6.1, one with
no fixed version listed), fflate@0.7.3 ×1 MODERATE (via @kitware/vtk.js ← core; fixed
0.7.5), uuid@9.0.1 ×1 MODERATE (via dicom-image-loader; fixed 11.1.1). Dev-only hits
(15): vite@5.4.21 ×8, vitest@3.2.4 ×2, @vitest/mocker@3.2.4 ×2, tinypool@1.1.1 ×2
CRITICAL (fixed 2.1.1/2.1.2), esbuild@0.21.5 ×1. Desktop: minimatch@10.2.6 ×1 MODERATE,
dev-only (fixed 11.0.1). Bundle-string check on the new dist found no `adm-zip` /
`fflate` / `unzipSync` / `crcTable` markers (`crypto.randomUUID` ×2, `getRandomValues`
×2 — inconclusive on their own); whether each prod-closure package's vulnerable code
is actually bundled cannot be settled by string search alone.

**Decision recorded verbatim:** A6-06 is marked FIXED (the audit now exists and is
recorded) with Final FIXED_NOT_VERIFIED, but the release-gate half of the acceptance
criteria is **NOT met** — 5 HIGH prod + 3 CRITICAL dev hits unaddressed; disposition
(upgrade/waive) is required before release.

---

## Full regression (EXACT final dist, `index-DomK_zF5.js` md5 fd8f3232493cf237fd069d676268110f)

`npx tsc -b` clean. Each headless check under its own flock,
`TMPDIR=~/workspace/.verify-tmp/wave3` (Wave 1 probe under `TMPDIR=~/workspace/.verify-tmp/wave1`).

| Check | Result |
|---|---|
| Vitest (33 files) | **645/645 PASS** (baseline 609 + 35 A3-10 + 1 ABA purge test) |
| wave3-check (new) | **9/9 PASS** (W3-01 +3, W3-02 MIP/MinIP/AvgIP = Python GT, W3-03 +1.6 MB, W3-04 heap shown, W3-00/W3-99 PASS). Same md5 as the final dist; the post-mutation-restore rebuild reproduced the identical md5, so the 9/9 stands on the final bytes. |
| wave2-check | **62/62 PASS** |
| modes-check | **25/25 PASS** |
| milestone C | **33/33 PASS** |
| milestone D | **19/19 PASS** |
| milestone E | **34/34 PASS** |
| milestone F | **37/37 PASS** |
| flip-rotate pixel diff | **35/35 PASS** (also independently confirms full-slab AvgIP −40.5 HU in the UI) |
| import-integrity | **16/16 PASS** |
| remediation-check | **26/26 PASS** |
| phase2-remediation-check | **33/33 PASS** |
| cache-eviction | **7/7 PASS** (plateau 256 / 512.0 MB, heap 719–785 MB) |
| Wave 1 probe re-run | **17/18, 0 failed, 1 info** (as expected) |

No regressions. One exec-service restart interrupted a combined flip-rotate +
import-integrity run; both were re-run individually and passed (16/16 and 35/35).

## After-screenshots

`artifacts/audit/screenshots/after/w3-cache-status-heap.png` (cache-status line with heap),
`w3-mpr-full-slab-avgip.png` (MPR full-slab AvgIP −40.5 HU),
`w3-diag-stack-slice13.png` (diagnostic: stack slice 13 shows the sphere correctly while
the ABA-poisoned MPR read −274.7 HU on the superseded dist).

## Decisions (summary)

- A1-02: partial extraction only; full split judged unsafe → ACCEPTED_WITH_DOCUMENTED_LIMITATION.
- A3-10: jsdom + `react-dom/client` + `act` suffice; no testing library install needed; live-render coverage stays headless-gated.
- A5-11: document + surface heap; no heap-aware eviction trigger (reasons recorded above).
- A6-06: scan completed via OSV; release-gate half NOT met (5 HIGH prod + 3 CRITICAL dev hits need disposition).
- PERF-006: ABA-safe fix kept at +1.6 MB/10 cycles (PASS <15 MB); the +0.4 MB purge-based measurement was discarded with the mechanism that produced it (it caused the ABA bug).

## What remains (carry forward — NOT closed by this wave)

- A3-11 storage-exhaustion, A5-08 real GPU loss, A2-04 LUT application — carry forward, NOT this wave's scope to close.
- B-16 Windows installer still open (user builds it himself from the fresh source ZIP).
- Live-PACS / GPU-machine render / Gate 7 / Gate 8 still NOT_VERIFIED (unchanged).
- A6-06 disposition: upgrade or waive adm-zip/fflate/uuid (prod) and tinypool/vite/vitest/esbuild (dev) before release.
