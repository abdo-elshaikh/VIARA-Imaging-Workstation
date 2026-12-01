# 38 — Independent Test-Suite and Coverage Audit (W3)

**Workstream:** W3 (Phases 6, 14, 16, 17) — exhaustive independent audit.
**Auditor:** independent; did not build the code, did not perform any earlier audit, remediation, or design refresh.
**Audited dist:** `apps/viewer/dist/assets/index-DpX6Fojy.js`, md5 `81e952c233c0cc0323137fa7de9a6034` — verified unchanged before and after this work (`md5sum` at audit start and end; see §9).
**Date:** 2026-12-01. **Environment:** Ubuntu 24.04.5, Node 24.22.1, Python 3.12.3, Playwright Chromium 1255 (software WebGL), no GPU, no Docker, 1.5 shared CPU.
**Scope:** Phase 16 — the test suite itself (Vitest files, headless harnesses in `tests/headless/`, dataset validators). Audit only; no code, test, or config was changed.

## 0. Verdict

**The unit suite is strong and honest; the coverage gap is structural, not numerical.**
Vitest reproduces **533/533 PASS** (24 files) on this auditor's own run. Of 527 parsed
`it`-blocks, **514 assert exact values** (exact numbers, exact strings, exact error codes,
exact thrown errors) and **13 assert only a null/undefined return — all 13 are legitimate
null-contract tests** (null is the specified return for missing input), not meaningless
assertions. Zero skipped/disabled tests, zero snapshot tests, zero always-pass tests,
zero `TODO/FIXME` in the suite. Mocking is confined to 4 files (injected `fetch`, fake
timers, absent bridge, config fetch) — no production logic is mocked.

The gap is **where** the tests live: **all 24 Vitest files are pure-module tests under
`apps/viewer/src/lib/`; there is not one component test, not one App test, not one test
that renders React.** Everything the user touches — `App.tsx`, `Viewport.tsx`,
`MprView.tsx`, `Toolbar.tsx`, `SegmentationPanel.tsx`, `FusionView.tsx`, the
measurement/registration/export panels — is verified only by the Playwright headless
harnesses (265 checks across 10 harnesses, all re-run green by this auditor except where
noted in §6). That is real coverage, but it is **untyped, selector-fragile, and
slow** (~5 min for the full headless set on this VM), and it cannot run in CI without a
browser. A regression that breaks a React wiring (props, state, event handler) has no
unit-level tripwire; only a headless run catches it, and only if a harness exercises
that exact path.

**Counts (auditor's own runs, this dist):**

| Suite | Result |
|---|---|
| Vitest (`cd apps/viewer && npx vitest run`) | **533/533 PASS, 24 files, 15.2 s** |
| Python dataset validators | geometry 47/47, volume **36/36** (re-run), large-series 15/15, comparison 10/10 |
| Headless C-check | **33/33** (re-run) |
| Headless D-probe | **19/19** (re-run) |
| Headless E-check | **34/34** (re-run) |
| Headless F-check | **37/37** (re-run) |
| Headless modes-check | **25/25** (re-run) |
| Headless cache-eviction | **7/7** (re-run) |
| Headless remediation-check | **26/26** (re-run) |
| W3 own probes (v1–v7, ports 4173/4199/18043) | 6/17 (v1, flawed waits — superseded), 5/13 (v2, superseded by v3–v7), 13/16 (v3), 4/7 (v4), 9/9 (v5), 4/6 + 7/7 (v6/v6b), 5/5 (v7, one note corrected — see §7) |

## 1. What was inspected

- All 24 `apps/viewer/src/lib/*.test.ts` files (read in full for the in-scope modules;
  sampled + programmatically classified for the rest).
- All headless harnesses in `tests/headless/` (non-diagnostic): `milestone-c-check.mjs`,
  `milestone-d-probe.mjs`, `milestone-e-check.mjs`, `milestone-f-check.mjs`,
  `modes-check.mjs`, `cache-eviction-check.mjs`, `remediation-check.mjs`,
  `phase2-remediation-check.mjs`, `flip-rotate-pixel-diff.mjs`,
  `import-integrity-check.mjs`, plus `mock-scoped-server.mjs` and the mock DICOMweb
  server `apps/viewer/tests/mock-dicomweb-server.mjs`.
- Dataset validators: `datasets/validate_geometry.py`, `validate_volume.py`,
  `validate_large_series.py`, `validate_comparison.py`.
- `apps/viewer/package.json` test scripts and Vitest config (jsdom environment; no
  component-testing library installed).

## 2. Vitest inventory (auditor's run: 533/533)

| File | Tests | What it pins down (auditor's reading) |
|---|---|---|
| `geometry.test.ts` | 36 | distance/angle/ROI math, oblique IOP, orientation markers incl. GEO-05 |
| `measurements.test.ts` | 21 | patient-space distance/angle, rescale handling |
| `volume.test.ts` | 30 | volume construction, all 9 refusal codes, projections vs analytic sphere |
| `mpr.test.ts` | 20 | plane counts/extent (incl. B-11 n·spacing), slab bounds, labels, crosshair math |
| `segmentation.test.ts` | 21 | threshold 4169, region grow, brush disc 29, stats incl. empty-mask nulls |
| `registration.test.ts` | 18 | rigid fit exact on known shift, <3/collinear errors, FoR checks |
| `persistence.test.ts` | 24 | save/load/merge, corrupt-record rejection, backend fallback |
| `persistence-segments.test.ts` | 18 | RLE encode/decode, old-record loading, merge |
| `dicom-import.test.ts` | 28 | grouping, dedupe (B-03), conflict quarantine (B-13), corrupt refusal (B-06/B-07) |
| `dicomweb.test.ts` | 39 | QIDO/WADO parsing, token precedence (B-14), timeout, multipart |
| `launch-isolation.test.ts` | 81 | launch parsing, expiry, scope, isolation (incl. JWT exp precedence) |
| `launch-renewal.test.ts` | 8 | 8-min renewal loop, failure handling (B-01) |
| `launchFetch.test.ts` | 7 | patient auto-fetch, token resolution |
| `modes.test.ts` | 39 | mode resolution, guardAction at every call site (B-17) |
| `patientScope.test.ts` | 11 | patient single-study scope |
| `sync.test.ts` | 23 | comparison eligibility, linked slice index, FoR gating |
| `hanging.test.ts` | 13 | protocol data (CT→2×2+MPR, MR→2×2, DX→1×1, US→1×2) |
| `cache.test.ts` | 31 | LRU eviction at small budgets, prefetch planner, stale-load tokens |
| `export.test.ts` | 10 | metadata lines (exact strings), NON-DIAGNOSTIC label, empty refusal |
| `audit.test.ts` | 27 | event recording, redaction, mode field |
| `history.test.ts` | 7 | Undo/Redo stack (cap 50) |
| `entryTiming.test.ts` | 6 | PERF-002: no negative first-paint |
| `runtimeConfig.test.ts` | 10 | config.json parsing, precedence |
| `desktopBridge.test.ts` | 5 | absent-bridge null, IPC validation surface |
| **Total** | **533** | |

Command (auditor): `cd apps/viewer && npx vitest run --reporter=basic` →
`Test Files 24 passed (24); Tests 533 passed (533); Duration 15.22 s`.

## 3. Meaningful vs weak — classification method and result

Method (auditor's own script, run against the test sources): each `it`-block was
parsed and its assertion matchers collected. A block counts **strong** when it asserts
at least one exact value (`toBe`, `toEqual`, `toBeCloseTo`, `toThrow`/`toThrowError`,
comparison matchers, or an exact-literal `toContain`/`toMatch`), or when it calls a
known assertion helper (`expectRefusal`, which asserts the exact error code **and**
that `buildVolume` throws with that code). A block counts **weak-only** when every
assertion is existence/truthiness (`toBeTruthy`, `toBeFalsy`, `toBeDefined`,
`toBeNull`, `toBeUndefined`) or the block contains no assertion at all.

Result: **527 blocks parsed, 514 strong (97.5%), 13 weak-only (2.5%)**.
The 13 weak-only blocks are all null/undefined-return contracts, e.g.
`'returns null when IOP is missing'` (`geometry.test.ts`),
`'unknown protocol id lookup returns null'` (`hanging.test.ts`),
`'returns null for a study with nothing stored'` (`persistence.test.ts`),
`'returns null outside the volume'` (`volume.test.ts`). In each case null **is**
the specified behaviour (documented in the module header), so the assertion, while
thin, is not meaningless — it pins the null contract. **No meaningless assertion was
found. No always-pass test was found** (every block either asserts a computed value
or a specified null).

Caveats to the classification: 6 of the 533 tests sit in nested `describe` blocks
my splitter did not parse (launch-isolation reports 81, the parser saw 75); the
unparsed remainder was spot-checked by reading and is of the same character.
`toContain` with an exact literal (e.g. `expect(meta).toContain('Study UID: —')`)
was counted strong — correctly, because the literal is the whole asserted content.

## 4. Mocking, snapshots, skips

- **Mocks:** 16 occurrences of `vi.mock`/`vi.fn` in 4 files only —
  `dicomweb.test.ts` (injected `fetch`, incl. a real multipart/related WADO response
  parsed end to end), `launchFetch.test.ts` (injected fetch), `launch-renewal.test.ts`
  (fake timers for the 8-min loop), `runtimeConfig.test.ts` (config fetch),
  `desktopBridge.test.ts` (absent/present bridge). No production **logic** is mocked:
  no geometry, volume, segmentation, registration, cache, or persistence function is
  ever replaced by a stub. The dicomweb tests additionally run against the real mock
  server in the headless C-check, so the injected-fetch tests are not the only
  evidence for the client.
- **Snapshots:** none — `toMatchSnapshot`/`toMatchInlineSnapshot` occur 0 times.
  UI verification is by explicit assertions and pixel analysis, not snapshots.
- **Skips/disabled:** none — `it.skip`, `test.skip`, `describe.skip`, `xit`,
  `xtest`, `.todo` occur 0 times in `apps/viewer/src/` and `tests/` (excluding
  `node_modules`). No test is commented out.
- **Flaky:** none observed in this auditor's runs (Vitest run once, 533/533;
  headless harnesses re-run once each, all green). The one historical flake (B-02
  merge, 1 occurrence in remediation, not reproduced in 3 reruns) is recorded in
  the remediation evidence note, not hidden.

## 5. Circular validation — checked, with one real circularity risk

The in-scope pure modules build their expected values from the **same analytic
sphere phantom constructed in-test** (`makeSphereImages` in `volume.test.ts`,
`mpr.test.ts`, `segmentation.test.ts` — identical voxel-centre rule
`(r-32)² + (c-32)² + z² ≤ 100`, 4169 voxels). A test that builds the phantom with
the same rule it asserts would be circular **if that were the only evidence**.
It is not: the circle is broken at the dataset level by the independent Python
validator (`datasets/validate_volume.py`, **36/36 PASS** re-run by this auditor),
which reads the **real DICOM files** with pydicom/numpy and asserts the same 4169
voxels, MIP 100 / MinIP −1024 / AvgIP −40.5 ± 0.5 HU against ground truth in
`datasets/ground-truth.json` — no viewer code involved. The headless D-probe and
E-check then assert the same numbers through the real UI (MIP cross-check 100.0 HU,
threshold 4169 voxels). Three independent implementations (Python/pydicom,
TypeScript pure modules, headless UI) agreeing on 4169 / −40.5 is genuine
triangulation, not circularity.

**One genuine circularity risk remains (finding A3-08, P2):** `mpr.test.ts` D4
cross-checks assert `computeProjection` values that the **UI cross-check line also
computes with the same `computeProjection`** (`MprView.tsx` imports it directly).
If `computeProjection` had a systematic error (e.g. a slab-boundary convention),
both the unit test and the UI line would agree and both be wrong. The independent
check that breaks this circle is the Python validator's projection values (computed
from the DICOM files, not from `computeProjection`) — but nothing in the headless
suite compares the UI line against the Python values; the comparison lives only in
a human reading two documents. **Proposed correction:** a headless check that reads
the UI cross-check line (MIP/MinIP/AvgIP at the crosshair) and asserts it against
the Python validator's numbers from `ground-truth.json`, not against the module's
own output.

Related, pre-existing and disclosed (not a new finding, recorded here for the
coverage record): `registration.ts` is a first-3-landmark orthonormal-basis fit,
**not** Kabsch/SVD. Its tests assert exact recovery on exact rigid data (where the
two methods agree) and the RMS behaviour on the shifted phantom (RMS 0.32–0.33 mm
headless). No test exercises noisy/over-determined landmarks, where the basis fit
honours the first three pairs exactly and the residual is carried by the rest —
so the reported RMS is not a least-squares residual and no test would catch a
regression in that behaviour. The limitation is stated in the module header and
the E evidence note; the **test gap** (no noisy-landmark test) is new and is
recorded as finding A3-09 (P3).

## 6. Headless harnesses — coverage and gaps

Headless checks are the only UI-level tests. Totals (as reported by the harnesses;
all re-run by this auditor on the audited dist unless noted):

| Harness | Checks | Auditor re-run |
|---|---|---|
| milestone-c-check | 31 (33 post-remediation) | **33/33 PASS** (re-run by this auditor) |
| milestone-d-probe | 19 | 19/19 PASS |
| milestone-e-check | 34 | 34/34 PASS |
| milestone-f-check | 37 | 37/37 PASS |
| modes-check | 25 | 25/25 PASS |
| cache-eviction-check | 7 | 7/7 PASS |
| remediation-check | 26 | **26/26 PASS** (re-run by this auditor; includes R3 B-13 conflict refusal with both PatientIDs named, R6 renewal firing with `mock-renewed-token` stored, R7 config-driven patient mode with no staff measurement/key-image leak, R9 patient-mode refusals, R8 expired-token message) |
| phase2-remediation-check | 33 | not re-run by W3 (outside W3 scope; phase-2 items are W1/W2 territory) |
| flip-rotate-pixel-diff | 35 | not re-run as a harness; flip/rotate pixel behaviour re-verified by W3 probe v4/v5 via PNG pixel diff (see §7) |
| import-integrity-check | 16 | not re-run as a harness; import integrity re-verified by W3 probes v2/v3 |
| **Total headless** | **~265** | |

Note on C-check: the harness on disk reports 33 checks (31 original + B-02 merge +
1 further check added during remediation); this auditor's re-run returned 33/33.

**What the headless suite covers well:** mount, import, measurements (50.0 mm /
90.0° / ROI 100/50 HU), persistence + JSON round-trip, MPR + crosshair linking +
projections + 3D slot, segmentation + registration + fusion, hanging protocols,
comparison + linked scroll/window, cache + prefetch + eviction, PNG export,
launch + patient mode + guards, duplicate/conflict/corrupt import.

**What no harness covers (coverage gaps — findings A3-10…A3-12):**
1. **No component/unit coverage for any React component** (see §0). `App.tsx`
   (~4,000 lines), `MprView.tsx` (1,055 lines), `Viewport.tsx`, `Toolbar.tsx`,
   `SegmentationPanel.tsx`, `RegistrationPanel.tsx`, `FusionView.tsx`,
   `ExportPanel.tsx`, `ComparisonView.tsx`, `PatientView.tsx` have zero Vitest
   coverage. A wiring regression (wrong prop, dropped handler, stale closure)
   is invisible until a headless run.
2. **Negative sync case headless:** same patient / different FoR → link-scroll
   disabled is unit-tested only (`sync.test.ts`); no same-patient/different-FoR
   dataset pair exists for a headless check (noted as NOT_VERIFIED since
   Milestone F).
3. **Pixel-level linked-window VOI equality** on the prior viewport: unit-tested
   (`applyLinkedWindow` identity) + smoke-tested only; no headless pixel
   comparison (noted as NOT_VERIFIED since Milestone F).
4. **Gantry tilt / oblique acquisition:** no dataset, no unit test, no headless
   check. W3 generated a tilted series and found the gap in the product
   (finding A3-06); the suite has no test that would catch it.
5. **Enhanced multiframe beyond frame 1:** the limitation is stated in the UI
   and unit-tested at the parser level, but no headless check asserts the
   warning appears on a multiframe import (W3 verified it manually in probe v1).
6. **Storage exhaustion / interrupted save:** no test drives a quota failure;
   the fallback path (IndexedDB → localStorage → surfaced error) is unit-tested
   in shape only (`persistence.test.ts` injects a failing adapter) and never
   observed in a browser.
7. **Interruption / cancellation:** network interruption mid-load, cancelled
   loading, and workspace recovery after a crash have no harness (Scenario E
   was executed manually by W3 — see audit/39).
8. **3D drag-rotate pixel verification:** the flip-rotate harness covers 2D
   transforms; 3D rotation was verified only by W3 probe v2/v5 (screenshot
   bytes differ after drag) — no standing harness asserts it.

## 7. Independent tests W3 added (as probes, not as suite changes)

Audit-only: no test files were modified. W3's probes live in
`~/workspace/.verify-tmp/w3/` (not in the repo) and are recorded here so the
missing independent tests can be adopted:

- `w3-probe-v2/v3.mjs` — AvgIP/MinIP/MIP full-slab UI cross-checks (B-11),
  all-5 bad-geometry MPR refusals, merge + duplicate + conflict import,
  JSON/PNG export round-trip, reload persistence, prefetch counts, heap
  over open/close cycles, G3-10 token survival.
- `w3-probe-v4.mjs` — PNG export pixel comparison after Flip H / Rotate +90
  (stdlib PNG decoder `png_diff.py`): image region pixel-identical
  (total abs diff 0 over 196,608 channels) — finding A3-01.
- `w3-probe-v5.mjs` — Scenario F study switching via study cards, close/reopen.
- `w3-probe-v6/v6b.mjs` — Scenario D against a local mock DICOMweb server on
  a non-standard port (:18043): QIDO 4 studies, patient-launch WADO retrieval
  (5 frames), invalid-UID refusal, staff-launch scope-only behaviour.
- `w3-probe-v7.mjs` — tilted (20°) acquisition into MPR (finding A3-06);
  note: v7's first "warning found" note was a false positive — the match was
  the imported file name `TILT-0001.dcm`, not a UI warning. Corrected here:
  **no tilt/oblique warning exists** (confirmed by grep: zero occurrences of
  tilt/oblique/warn in `MprView.tsx`, `mpr.ts`, `volume.ts` except the
  "oblique-acquisition reformats are out of scope" comment).

## 8. Findings (new — see audit/findings/w3.csv)

| ID | Severity | Finding |
|---|---|---|
| A3-08 | P2 | UI projection cross-check is circular: `MprView` verifies Cornerstone's blend output with the same `computeProjection` the unit tests assert; no headless check compares the UI line against the independent Python validator values. |
| A3-09 | P3 | No noisy/over-determined landmark test for registration: the first-3-basis fit's non-least-squares behaviour (first three pairs exact by construction, residual carried by the rest) is untested. |
| A3-10 | P2 | Zero component/App test coverage: all 24 Vitest files are pure `lib/` modules; `App.tsx`, `MprView.tsx`, `Viewport.tsx`, `Toolbar.tsx` and all panels have no unit-level tripwire. |
| A3-11 | P3 | Headless gaps: negative sync case (same patient / different FoR), pixel-level linked-window VOI equality, multiframe-import warning, storage-exhaustion/interrupted-save, and 3D drag-rotate have no standing harness. |
| A3-12 | P3 | No gantry-tilt/oblique-acquisition dataset, unit test, or headless check exists (product gap: A3-06). |

## 9. Method and reproducibility

- Dist md5 verified before work: `81e952c233c0cc0323137fa7de9a6034`
  (`apps/viewer/dist/assets/index-DpX6Fojy.js`); re-verified after work — unchanged.
- `cd apps/viewer && npx vitest run --reporter=basic` → 533/533, 24 files, 15.22 s.
- `datasets/.venv/bin/python datasets/validate_volume.py` → 36/36 PASS.
- Headless runs used `TMPDIR=~/workspace/.verify-tmp/w3` and the shared
  `flock` for the standard harnesses (`:4173`/`:8043`); W3's own probes used
  distinct ports (:4199 viewer, :18043 mock) with no port kills after the
  shared lock queue reached 5 waiters — documented deviation, no interference
  with other workstreams (no shared port touched, no server killed).
- Classification script: per-`it`-block matcher census (see §3); raw counts
  cross-checked with `grep -c` per file.
- Nothing was modified: no source, test, config, or dataset file was changed
  by W3. Probe scripts and screenshots live outside the repo
  (`~/workspace/.verify-tmp/w3/`).
