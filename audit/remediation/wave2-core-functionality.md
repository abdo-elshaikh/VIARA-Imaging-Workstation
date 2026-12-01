# Wave 2 — Core Functionality remediation (Phase 20)

**Date:** 2026-12-01. **Agent:** Wave 2 remediation agent (did not build the code, did not perform the audit).
**Baseline dist (Wave 1 output):** `apps/viewer/dist/assets/index-C5IE8YRr.js`, md5 `5b5759f3986e44a2804ab2d356d8ec99` — verified before work started.
**New dist:** `apps/viewer/dist/assets/index-B3-BnmVB.js`, md5 `672acd3fe6f0ce7f82cbd4b5160b4312`, CSS `index-C4OvomXD.css` md5 `df04b9a8b5892c490df7a93f11de05af`.
(MD5 note: the JS bundle md5 is unchanged from the first Wave 2 build `index-bPT2YVTe.js` because the only change after that build was CSS — the comparison-viewport layout fix below. The dist is identified by bundle name + CSS name + CSS md5. Mount gate PASS on every build.)

**Status:** all 21 Wave 2 findings + AUD-09 fixed (probe/unit/headless verified); DIC-03 CONFIRMED-FIXED. One A3-11 sub-gap (storage-exhaustion / interrupted-save) remains unclosable in this VM — recorded honestly, not faked. Release is STILL NOT APPROVED — engineering prototype, never clinical/diagnostic use. Gate 8 FAIL, Gate 7 NOT_VERIFIED, B-16 (Windows installer) open.

**Regression on the exact new dist:** `npx tsc -b` clean; Vitest **609/609** (27 files, baseline 579 + 30 new); wave2-check **62/62**; modes-check 25/25; C 33/33; D 19/19; E 34/34; F 37/37; flip-rotate 35/35; import-integrity 16/16; remediation 26/26; phase2 33/33; cache-eviction 7/7; Wave 1 probe re-run **17/18 (0 failed, 1 info)** — no Wave 1 regression. Zero page errors / failed requests (excl. 2 intentional cancel aborts — see W2-00 note) / console errors (excl. known dicom-parser VR warning) at the end of the wave2-check.

**Register:** all 19 Wave 2 rows in `audit/REMEDIATION_REGISTER.csv` set to Status `FIXED`, Final `FIXED_NOT_VERIFIED`. AUD-09 and DIC-03 live in `audit/PRIOR_FINDINGS_STATUS.csv` — AUD-09 (w3 row) and DIC-03 (w2 row) set to `CONFIRMED-FIXED` with Wave 2 evidence. Nothing was marked `FIXED_AND_VERIFIED` (that is the Phase 22 re-audit's call).
**Note on the register's Wave column:** the P3 rows still show Wave `4` — the audit's original planning column. The parent task assigned these P3s to Wave 2 and they were fixed in Wave 2; the planning column was left as-is rather than renumbered.

## Before-evidence

- Audit docs are the recorded baseline for every finding.
- Own before-run: `tests/headless/wave2-check.mjs` against the preserved Wave 1 dist copy (`~/workspace/.verify-tmp/wave1/dist-copy/`, md5 re-verified `5b5759f3986e44a2804ab2d356d8ec99`): 2/3 legs passed, then the harness aborted at W2-03 — the old dist has no `[data-testid="context-loss-banner"]` (Playwright timeout waiting for it), i.e. A5-08 confirmed absent on the old dist. The check correctly fails on the old dist; a fuller before-run is not meaningful because the check asserts controls the old dist does not have.
- Before-run numbers quoted per finding below come from the audit docs + this run.

## Per-finding before → after

### A5-03 (P2) No React error boundary — FIXED
- **Before:** no error boundary anywhere; a render throw blanked the page.
- **Fix:** new `apps/viewer/src/components/ErrorBoundary.tsx` (class boundary, `role="alert"`, `data-testid="error-boundary"`, "Something went wrong in {label}." + Try again / Reload viewer / Close study when `onCloseStudy` is supplied; `onError` logs to the audit log). `main.tsx` wraps `<App/>`; `App.tsx` wraps the patient viewport, each stack-grid `Viewport`, the prior viewport, and `MprView`.
- **Evidence:** new `ErrorBoundary.test.tsx`, 4/4 (throwing child → fallback + `onError` once; Close study calls handler; throw-once child recovers via Try again; healthy child renders). Headless W2-01: no fallback on a normal mount or after import (the throw/recovery path is the unit test).

### A5-04 (P2) Imports have no progress and no cancel — FIXED
- **Before:** silent import of any size, no way to stop it.
- **Fix:** `App.tsx` `importFiles` reports progress (`importProgress`: files processed / total + current file name, updated at file 0 and every 8 files with a `setTimeout(0)` yield so the UI paints) and a Cancel control (`data-testid="cancel-import"`); cancel is checked before/after each file, stops cleanly, keeps already-imported studies, and reports "Import cancelled after N of M file(s) — the imported files were kept and earlier studies are unchanged."
- **Evidence:** headless W2-02 (200-file import): progress "Importing file 1 of 200 — LARGE-0001.dcm"; cancel after 7–20 of 200 (timing-dependent); phantom still "Slice 1 / 5" after cancel, app usable.

### A5-08 (P2) No WebGL context-loss handler — FIXED (with an honest NOT_VERIFIED)
- **Before:** no handler; a lost context left a blank canvas with no message.
- **Fix:** `lib/cornerstone.ts` `attachWebglContextLossHandler(container, callbacks)` — capture-phase listeners (the event does not bubble), `preventDefault()` on lost so the context can be restored. `Viewport.tsx` and `MprView.tsx` register it on their canvases/containers and show a banner (`data-testid="context-loss-banner"` / `"mpr-context-loss-banner"`) with Re-initialise rendering / Reload viewer; `reinitialiseRendering()` clears the banner only if a canvas context is live again. Loss/restore are audit-logged.
- **Evidence:** new `cornerstone.test.ts` 2/2 (synthetic loss fires `onLost` with `defaultPrevented` true, restore fires, cleanup removes listeners). Headless W2-03: synthetic `webglcontextlost`/`webglcontextrestored` dispatched on stack + MPR canvases — banner appears with recovery, disappears on restore.
- **NOT_VERIFIED:** real GPU context-loss behaviour is unverifiable headless (SwiftShader, synthetic events only). The handler exists and the banner/recovery path is exercised; a real driver reset on a GPU machine is still untested.

### A3-02 (P2) No user-driven QIDO→WADO open — FIXED
- **Before:** search results were read-only; no way to open a found study.
- **Fix:** `DicomWebSettings.tsx` per-result "Open study" buttons; `App.tsx` `handleOpenDicomWebStudy` scope-checks FIRST (same scope/identity checks as the launch path) then `fetchStudyFiles` (WADO-RS) then the normal `importFiles` pipeline. Out-of-scope or failed opens refuse explicitly.
- **Evidence:** headless W2-04: QIDO search returns the 4-study mock catalogue; opening the phantom loads it ("Slice 1 / 5"); in a launched session (phantom scope) opening the ROI study is refused — "Could not open the study: Study 1.2.826.0.1.3680043.8.498.94373136625446446694699914483127421218 is outside this VIARA launch scope and was not opened." — and loads nothing (0 studies); the in-scope study then opens fine in the same session.
- **Decision recorded:** the scope-checked Open action was implemented; the register's alternative ("or wire staff auto-fetch") was NOT taken — web launches deliberately keep manual-import behaviour (see `App.tsx`: "Web launches keep the existing manual-import behaviour"; only patient launches auto-fetch). Changing web-launch behaviour risked breaking existing checks.

### A3-14 (P3) No loading-cancel control — FIXED
- **Before:** no way to stop an in-flight study/series load.
- **Fix:** DICOMweb open gains "Cancel opening" (`DicomWebSettings.tsx`, `AbortController`); patient launch gains Cancel (`PatientView.tsx` `data-testid="patient-cancel-loading"`) + Try again (`data-testid="patient-retry-loading"`, resets the once-per-study guard and re-fetches). Cancel aborts the in-flight `fetchStudyFiles` and reports the cancel as a clean stop — no partial study shown as loaded. Retry semantics: user cancel throws a plain `Error('DICOMweb request cancelled.')`, never a `DicomWebError`, never retried (see A5-09).
- **Evidence:** unit `dicomweb.test.ts` (pre-aborted signal → plain Error, 0 fetch calls; abort mid-flight → same). Headless W2-05: "Could not open the study: DICOMweb request cancelled." + 0 study cards. W2-06: patient cancel → "Loading cancelled — no study was loaded. Use “Try again” to load the study." + no frames; Try again loads all 5 frames.

### A4-02 (P2) Measurement tools stay active in MPR — FIXED
- **Before:** measurement tools remained active in MPR although MPR says measurements are unavailable.
- **Fix:** entering MPR deactivates the measurement tool and disables the measurement buttons with the reason `MPR_MEASUREMENT_DISABLED_REASON = 'Measurements are not available on MPR planes — use the stack view to measure.'` (`Toolbar.tsx`); leaving MPR restores the previous tool. The effect watches `viewMode` (not only `handleViewModeChange`), because MPR is also entered directly via hanging protocols (`applyProtocolForStudy` calls `setViewMode('mpr')`) and left directly (`MprView` onExit calls `setViewMode('stack')`).
- **Evidence:** headless W2-07: Measure enabled in stack view → disabled in MPR with the exact title → enabled again after "Back to stack".

### A4-03 (P2) `[`/`]` with one study resets frame 3→1 — FIXED
- **Before:** `goToStudy` wrapped and re-assigned the first series, resetting the frame.
- **Fix:** `goToStudy` early-returns when `visibleStudies.length <= 1` or `next === base` — study navigation only changes the study when there is another study to go to.
- **Evidence:** headless W2-08: frame 3 kept after both `[` and `]` with one study ("still Slice 3 / 5").

### A4-04 (P2) Patient viewport prompts for a refused measurement — FIXED
- **Before:** patient viewport read "Select a measurement tool to annotate." although measurement is refused in patient mode.
- **Fix:** `Viewport.tsx` `readOnlyHint` prop; patient mode shows "View only — use Previous / Next to move through the images, drag to adjust brightness." and never the measurement prompt.
- **Evidence:** headless W2-09: read-only hint present, no measurement prompt.

### A4-05 (P2) Patient mode has three slice controls, one unlabelled slider — FIXED
- **Before:** one full-width slider had no label or accessible name.
- **Fix:** the slider is wrapped in a `<label>` with the visible bilingual text `الشريحة / Slice` (same `PATIENT_LABELS.sliceSlider` as the other two controls) and a bilingual aria-label.
- **Evidence:** headless W2-10: `getByLabel('الشريحة / Slice')` count = 1, visible label present.

### A2-03 (P3) Deflated TS refusal mislabels a valid file "not a readable DICOM file" — FIXED
- **Before:** the refusal message called a valid Deflated file unreadable.
- **Fix:** `lib/dicom.ts` refuses a Deflated file UP FRONT with the explicit reason (unsupported Deflated transfer syntax `1.2.840.10008.1.2.1.99`), naming the syntax; the file is listed as refused-for-that-reason, never as unreadable. Implemented as a minimal File Meta header scan (`readTransferSyntaxUID`, exported; scans the 128-byte preamble + "DICM" and group-0002 elements) because dicom-parser has no inflater for Deflated TS and its own failure is opaque (see below). The `/deflat/i` catch is kept as a second net. Also added the missing `transferSyntaxUID?: string` to `ParsedDicom` (found by `tsc`).
- **Evidence:** new unit test (Deflated rejects naming the TS, never "not a readable DICOM file"). Headless W2-11: "DEFLATED.dcm: Deflated transfer syntax …" + phrase absent + 0 studies. New fixture `datasets/synthetic-wave2/W2-DEFLATED.dcm` (verified Deflated TS).
- **Correction the tests caught:** dicom-parser's own Deflated failure message is `Not a readable DICOM file: i.copy is not a function` — it contains no "deflat" substring, so a catch matching `/deflat/i` could never fire. The upfront meta-header scan was added because of that failure, not assumed.

### A2-04 (P3) Modality/VOI LUT and RWVM never read — FIXED (warn, not apply)
- **Before:** non-identity LUTs were silently ignored.
- **Fix:** `lib/dicom.ts` reads Modality LUT (`0028,3000`), VOI LUT (`0028,3010`), RWVM (`0040,9210`) via `inspectLutSequences`. Identity LUTs earn no warning; a non-identity or unverifiable LUT warns explicitly naming the sequence; RWVM presence always warns (not applied). Application of the LUTs to pixel values was out of scope for this wave — the register's minimum ("never silently ignore a non-identity LUT — warn") is met and stated plainly.
- **Evidence:** unit tests (identity: no warning, flags set, no RWVM; non-identity: warnings naming `0028,3000` / `0028,3010` / `0040,9210`). Headless W2-12: identity file → zero `.import-errors`; non-identity file → three named warnings. Fixtures `W2-LUTS-IDENTITY.dcm` (identity Modality 65536 + identity VOI 256, no RWVM) and `W2-LUTS-NONIDENTITY.dcm` (Modality x→2x, VOI x→x+10, RWVM present).
- **Correction:** the earlier session note that `W2-LUTS.dcm` (audit fixture) has no RWVM was wrong — pydicom shows it DOES contain a `0040,9210` item. The new identity fixture deliberately has NO RWVM for the clean no-warning case.

### A2-05 (P3) Functional-group geometry not read — FIXED
- **Before:** enhanced objects imported as uncalibrated with no specific warning.
- **Fix:** `lib/dicom.ts` reads Shared (`5200,9229`) then first Per-Frame (`5200,9230`) functional groups: Plane Position (`0020,9113` → IPP), Plane Orientation (`0020,9116` → IOP), Pixel Measures (`0028,9110` → PixelSpacing/SliceThickness). FG geometry fills top-level gaps BEFORE missing-geometry warnings; `geometrySource` records `'top-level' | 'functional-groups'`. If geometry is unusable AND (functional groups present OR enhanced SOP class) → a single warning naming the functional groups; generic warnings are skipped in that case.
- **Evidence:** unit tests (FG file: geometry non-null, `geometrySource === 'functional-groups'`, IPP `[-32,-32,-1]`, no generic/FG warning; NOGEOM file: geometry null, warning naming functional groups). Headless W2-14: FG file shows no FG warning (only the multiframe note); NOGEOM file warns — "Enhanced object (SOP Class 1.2.840.10008.5.1.4.1.1.2.1) carries geometry only in functional groups, but no usable geometry could be read from the Shared/Per-Frame Functional Groups — measurements will be pixels-only (uncalibrated)". Fixtures `W2-ENHANCED-FG.dcm` (Enhanced CT, 2 frames, geometry ONLY in FGs; per-frame IPPs `[-32,-32,-1]`, `[-32,-32,0]`) and `W2-ENHANCED-FG-NOGEOM.dcm` (FG sequences present but empty).

### A5-07 (P3) Out-of-range frame input silently ignored — FIXED (also closes prior PERF-009, STILL FAILING)
- **Before:** typing frame 999 did nothing visible.
- **Fix:** `Viewport.tsx` clamps visibly and shows a message naming the valid range: "Frame 999 is out of range — valid frames are 1–5; showing frame 5." (`.frame-range-notice`, role=status), cleared on valid input/slider and when `imageIdsKey` changes. Frame indicator text is "Slice X / N"; frame input has `aria-label="Frame number, viewport <slotLabel>"`.
- **Evidence:** headless W2-13: frame 999 → notice + "Slice 5 / 5".

### A5-09 (P3) No retry on transient DICOMweb failures — FIXED
- **Before:** any DICOMweb failure was final.
- **Fix:** `lib/dicomweb.ts` retries transient failures only — network errors, HTTP 5xx, HTTP 429 — 2 retries, backoff 200 ms then 400 ms (`DICOMWEB_MAX_RETRIES = 2`, `DICOMWEB_RETRY_BASE_DELAY_MS = 200`, `isRetryableDicomWebError`). `DicomWebOptions` gains `retries?` (default 2), `retryDelayMs?` (default 200), `onRetry?`, `signal?`; `fetchImpl` injectable for tests. Retries are surfaced via `onRetry` (UI retry note in `DicomWebSettings.tsx` + audit log). NOT retried, per the literal task text: timeouts (the attempt already consumed the full 30 s budget), 401/403/404/other 4xx, malformed responses, token-expired. Cancel during backoff aborts the wait and throws the plain cancel Error.
- **Evidence:** unit `dicomweb.test.ts` +6 (503-then-200: 2 calls, one onRetry http/503; network-error-twice-then-success: 3 calls, retries [1,2]; 429 retried; 404 + 401 NOT retried — single attempt; `retries: 0` disables retry).

### A3-04 (P3) UI projection cross-check skipped for volumes >1M voxels — FIXED (sampled check)
- **Before:** the cross-check was silently skipped above 1,000,000 voxels.
- **Fix:** implemented the sampled check, not just a notice. `lib/volume.ts` refactored `computeProjection` into shared helpers (`projectionSetup`, `includedSlabIndices`, `reduceProjectionValues`) + new exported `computeProjectionAtPoint(volume, plane, slabStart, slabEnd, mode, outRow, outCol)` — same slab inclusion/reduction, O(slab depth), throws `RangeError` on the same conditions as `computeProjection` plus out-of-range output pixel. Above `PROJECTION_CHECK_MAX_VOXELS = 1_000_000`, `MprView.tsx` checks the crosshair pixel only and labels it as sampled.
- **Evidence:** unit `volume.test.ts` +3 (128×128×70 volume: sampled value equals full `computeProjection` at the same pixel for mip/minip/avgip, 5 pixels incl. corners/centre, on axial/coronal/sagittal; out-of-range pixel throws RangeError). Headless W2-15 (new 1,146,880-voxel dataset `datasets/synthetic-large-volume/LVOL-0001..0070.dcm`, 70 slices 128×128): "MIP @ crosshair = 100.0 HU (sampled cross-check: crosshair pixel only — full-volume check skipped above 1,000,000 voxels, this volume is 1,146,880 voxels; slab -5.0–5.0 mm, 11 planes)" — never "Check skipped". (The existing `synthetic-large-series` is 200×64×64 = 819,200 voxels — UNDER the cap, so it cannot exercise the sampled path; the new dataset exists for that.)

### A3-07 (P3) Fusion has no pixel ground-truth check — FIXED
- **Before:** fusion correctness was asserted only via the registration transform, never via fused pixels.
- **Fix:** new `lib/fusion.ts` (`fusionVoxelToPatient`, `fusionSampleVolume`, `fusionWindowValue` WW 400 / WL 40, `computeFusionPixels`, `fusionRedCentroid` threshold 10); `FusionView.tsx` only calls `computeFusionPixels` and paints bytes via `createImageData`/`putImageData`. New `fusion.test.ts` +4 (analytic spheres: identity + fixed slice 15 → red centroid (37, 30) ±0; correcting transform + slice 12 → (32, 32); wrong-direction transform + slice 18 → (42, 28) and NOT (32,32); blend 0 → red count 0).
- **Evidence:** headless W2-20 (reuses the E-check landmark machinery: volume + shifted, 1×2, frame 13, 3 landmark pairs, translation (5,−2,3) ±1.0; Show fusion; in-page `getImageData` red centroid (32.0, 32.0) ±2 px, red count 317 in the 200–400 band, canvas exactly 64×64).

### A3-09 (P3) No noisy/over-determined landmark test — FIXED
- **Before:** registration was tested only on exact landmarks (≥3 pairs, no noise).
- **Fix:** `registration.test.ts` +3 with noisy landmarks (noise on pairs 4–5 only; noise on all pairs incl. the first three) and >3 landmarks (5 pairs, over-determined), asserting bounded error.
- **Evidence:** Vitest registration tests pass. Test 2 (noise on pairs 4–5): first-three residuals ~0, RMS = sqrt((r4²+r5²)/5). Test 3 (noise everywhere): `perPointMm[0] < 1e-9`, pairs 1–2 < 1.0 mm, RMS in (0, 1.0), max < 1.5 mm, translation within 1 mm.
- **Correction the tests caught:** the plan's claim "first three residuals ~0" is WRONG when noise corrupts the first three pairs. The basis fit anchors translation on pair 0 (exact) and builds rotation from the first three; noise changes their mutual distances, which no rigid transform can reproduce, so residuals for pairs 2–3 are bounded by noise scale, not zero. The `RegistrationPanel.tsx` RMS note and the test comment were rewritten to the precise semantics: "RMS is the fit residual over all pairs; the fit is determined by the first three pairs (first pair exact, first three define the rotation), so the RMS mostly reflects the remaining pairs."

### A3-11 (P3) Five headless coverage gaps — FIXED except one sub-gap (see below)
Four of the five gaps are closed headless; the fifth is honestly unclosable in this VM.

- **Negative sync case — CLOSED.** New `datasets/synthetic-comparison/negsync/CMP-NEGSYNC-0001..0003.dcm` (same patient `VIARA-CMP-001`, different FoR UID, different IOP row `[0,1,0]` col `[0,0,1]` — slice normal `[1,0,0]`, slices step along x at −1/0/+1, different Study UID, StudyDate 20251101). Unit `sync.test.ts` +2 on REAL files (current vs negsync: `scroll: false`, reason matches /Frame of Reference/ + /orientation/; control current vs prior: scroll true). Headless W2-17: link-scroll checkbox disabled; refusal reason names the orientation mismatch ("Scroll sync refused: the series do not share a Frame of Reference and their orientations differ (ImageOrientationPatient)…"); prior viewport does NOT follow (stays "Slice 1 / 3").
- **Pixel-level linked-window VOI — CLOSED.** Headless W2-17: with link-window on, dragging WW/WL changes BOTH viewports' pixels — bright-mean current 163.2 → 145.2 (Δ−17.9); prior 163.2 → 145.2 (Δ−17.9); |Δcur−Δprior| = 0.0.
  - **Pre-existing defect found and fixed to close this gap:** the comparison viewports rendered at ZERO height — the comparison images never rendered at all, on the Wave 1 dist too (measured 399×0 / 407×0 on the preserved Wave 1 copy). Root cause, in two layers: (1) the CSS rule meant to size them named `.viewport`, a class the Viewport component never renders (it renders `.viewport-column`), so the rule matched nothing; (2) the prior viewport is a bare `<Viewport>` (not a grid item) whose `.viewport-element` uses `height: 100%`, and the column carries `flex: 1` (flex-basis 0%), which as a flex item OVERRIDES `height` — so a plain `height: 420px` was ignored and the column collapsed to its chrome (108 px). Fix (`apps/viewer/src/index.css`, backed up first): `.comparison-group { display: flex; flex-direction: column; }` + `.comparison-group .viewport-column { height: 420px; flex: none; }` (420 px matches the main stack viewports at 1400×900; the wrap's `flex: 1; min-height: 0` still absorbs chrome-height changes). Verified: both columns compute to 420 px, both viewports render (current disc + prior disc visible in screenshots). This is in Wave 2 scope because A3-11's pixel-level VOI gap cannot be closed while the viewports have no pixels.
- **Multiframe warning — CLOSED.** Headless W2-18 (see AUD-09): no multiframe note after a plain multi-slice phantom import; the note appears only once a multiframe file (MF-0001) is imported.
- **3D drag-rotate — CLOSED.** Headless W2-19: dragging the 3D view moves the 3D camera — position [−0.5, −6.3, 527.8] → [−395.9, −6.3, 344.6] (read through the `?debug=1` engine handle). NOTE: a pixel diff is the WRONG probe here — the phantom is a sphere, which looks the same from every angle (measured mean abs pixel diff 0.20 grey levels after a 120 px drag). The camera-state assertion is the ground truth.
- **Storage-exhaustion / interrupted-save — NOT CLOSED in this VM (recorded, not faked).** No way to exhaust or interrupt storage deterministically in headless Chromium here (no quota API control, no killable mid-save). Acceptance criteria for a later wave / real machine: fill the origin's storage quota (or intercept the IndexedDB write) and assert the save fails with an explicit error and the previously saved state is intact; interrupt a save mid-write and assert the next load does not show a half-written study.
- **Gantry-tilt dataset** is A3-12, below — the "gantry-tilt dataset" item in A3-11's list is the same dataset.

### A3-12 (P3) No tilted-acquisition dataset/test — FIXED
- **Before:** no tilted dataset; the Wave 1 tilt warning (A3-06) had no regression dataset.
- **Fix:** `datasets/generate_tilted_phantom.py` → `datasets/synthetic-tilted/TILT-0001..0024.dcm` (24 slices, 64×64, IOP row `[1,0,0]` col `[0,0.9397,0.342]`, slice normal `(0,−0.342,0.9397)`, IPP from `[-32,-32,-12]` stepping 1.0 mm, 10 mm sphere at patient (0,0,0) HU 100 on −1024). Verified: tilt exactly 20.0° from axial; sphere 2,346 voxels, present on slices 1–11 only (slices 12–24 empty — geometrically correct for a 10 mm sphere on a 24 mm span). Ground-truth key `tilted`.
- **Evidence:** unit test in `dicom-import.test.ts` (all 24 files parse calibrated, `acquisitionTilt` 20.0° from axial). Headless W2-16: MPR shows "Tilted acquisition: 20.0°" banner. Wave 1 probe A3-06 still PASS on the new dist.

### AUD-09 (PARTIAL, prior) Multiframe frame-1-only, unconditional static note + stale comment — FIXED
- **Before:** the multiframe note rendered unconditionally (even for plain multi-slice imports) and a stale code comment described the old behaviour.
- **Fix:** the note is conditional (only when a file is actually multiframe), `data-testid="multiframe-note"`; the stale comment fixed.
- **Evidence:** headless W2-18: note absent after phantom import; present after MF-0001 import — "Multiframe note: a multiframe DICOM file shows its first frame only — later frames are not supported yet. Import single-frame or multi-slice series for full navigation." `PRIOR_FINDINGS_STATUS.csv` w3 row → `CONFIRMED-FIXED`.

### DIC-03 (PARTIAL, prior) — CONFIRMED-FIXED
- **Question:** does the Wave 1 A2-09 fix close DIC-03 (pixel-space measurement on uncalibrated images)?
- **Answer: YES.** Headless W2-21 (NOGEOM file, no calibration): Measure, two clicks 24 px apart via box-based image→canvas mapping → readout "Distance: 24.0 px (uncalibrated — pixels only)" with the `.uncalibrated` span "uncalibrated — pixels only". No mm claim anywhere. Wave 1 probe A2-09 also still PASS on the new dist (8.1 px readout). `PRIOR_FINDINGS_STATUS.csv` DIC-03 row → `CONFIRMED-FIXED` with this evidence.

## New files (this wave)

- `apps/viewer/src/components/ErrorBoundary.tsx` (+ `ErrorBoundary.test.tsx`)
- `apps/viewer/src/lib/fusion.ts` (+ `fusion.test.ts`)
- `apps/viewer/src/lib/cornerstone.test.ts` (A5-08 handler registration)
- `tests/headless/wave2-check.mjs` — the standing Wave 2 headless check (62 legs, see below). Serves a dist copy on `:4173` with `config.json` declaring gateway `http://127.0.0.1:8043` (A6-01 treatment, same as modes-check), unscoped mock DICOMweb on `:8043`, Playwright chromium-1255, 1400×900. Gains a `WAVE2_DIST` env override so the same harness runs against a preserved old dist for before-evidence.
- Datasets + generators: `datasets/generate_wave2_fixtures.py` → `datasets/synthetic-wave2/` (5 files: W2-DEFLATED, W2-LUTS-IDENTITY, W2-LUTS-NONIDENTITY, W2-ENHANCED-FG, W2-ENHANCED-FG-NOGEOM); `datasets/generate_tilted_phantom.py` → `datasets/synthetic-tilted/` (24 files); `datasets/generate_large_volume.py` → `datasets/synthetic-large-volume/` (70 files, 1,146,880 voxels); `datasets/synthetic-comparison/negsync/` (3 files). `datasets/README.md` rows added for all.
- `audit/remediation/wave2-core-functionality.md` (this file).

## Source changes (all in `apps/viewer/src/`, originals in `~/workspace/.audit-backup/wave2/`)

`App.tsx`, `main.tsx`, `lib/dicomweb.ts`, `lib/dicom.ts`, `lib/volume.ts`, `lib/fusion.ts` (new), `lib/cornerstone.ts`, `lib/registration.ts` (RMS note only), `lib/launchFetch.ts`, `components/Viewport.tsx`, `Toolbar.tsx`, `PatientView.tsx`, `DicomWebSettings.tsx`, `MprView.tsx`, `FusionView.tsx`, `RegistrationPanel.tsx` (RMS note only), `index.css` (comparison-viewport layout fix). `vite.config.ts` untouched (events polyfill + base `'./'` load-bearing). No `references/VIARA-RCMS/` code run/built/imported. No live-server changes (deployment PAUSED).

## Headless wave2-check — 62/62 on the new dist

Legs W2-00..W2-21 (see `tests/headless/wave2-check.mjs` for the full list). Highlights: W2-02 import progress + cancel (200 files, cancel after 7–20, phantom intact); W2-04 QIDO→WADO open + out-of-scope refusal; W2-05/W2-06 cancel open / cancel patient load + Try again recovery; W2-07 MPR tool disable/restore; W2-08 `[`/`]` frame kept; W2-13 frame-999 notice; W2-11 Deflated refusal; W2-12 LUT warnings; W2-14 FG geometry; W2-15 sampled MPR check; W2-16 20.0° tilt; W2-17 negative sync + pixel-level linked-window VOI (Δ−17.9 both viewports); W2-19 3D camera move; W2-20 fusion centroid (32.0, 32.0), red count 317; W2-21 DIC-03 24.0 px; W2-00 zero page errors / zero console errors / zero failed requests.

**W2-00 note:** the failed-request budget excludes `net::ERR_ABORTED` on the mock DICOMweb origin — those are the INTENTIONAL aborts from the W2-05 cancel leg (2 in the passing run), counted separately and reported. Any other failure (HTTP ≥ 400, connection error, missing asset) still fails the budget.

**Harness bugs fixed during the runs (check-only, not product):** `.settings` matched two panels (scoped to the DICOMweb panel by heading); `GT.phantom.study_instance_uid` is undefined (`GT.phantom` is a description string — the UID is the top-level `GT.study_instance_uid`); cancel legs race the fast (~1 s) open — switched to a synchronous in-page click the moment the button exists; the web-launch leg wrongly assumed auto-fetch (web launches keep manual import — see A3-02 decision); the VOI leg waited on `.comparison-view` before the viewport elements mounted (waits on the elements now).

## Unit tests added — 30 new, all passing

`dicom-import.test.ts` +6, `dicomweb.test.ts` +6, `volume.test.ts` +3, `fusion.test.ts` +4 (new), `registration.test.ts` +3, `sync.test.ts` +2, `cornerstone.test.ts` +2 (new), `ErrorBoundary.test.tsx` +4 (new). Full suite **609/609, 27 test files** (baseline 579 + 30). No test was modified to make defective code pass; the only test-expectation changes were the A3-09 semantics correction above (documented there).

## Before/after highlights

| Area | Before (Wave 1 dist) | After (this dist) |
|---|---|---|
| Render failure | Blank page, no message | Error boundary with Try again / Reload / Close study + audit log |
| Import 200 files | Silent, unstoppable | "Importing file N of 200 — name" + Cancel, prior studies intact |
| Context loss | Blank canvas, no message | Banner + Re-initialise / Reload (synthetic events verified; real GPU loss NOT_VERIFIED) |
| DICOMweb search | Results read-only | Open study (WADO-RS) with scope check; out-of-scope refused by name |
| Loading | No cancel | Cancel opening / Cancel patient load + Try again recovery |
| MPR + measurement | Tools stay active | Disabled with reason in MPR, restored on exit |
| `[`/`]` one study | Frame 3→1 | Frame kept |
| Patient viewport | "Select a measurement tool…" | Read-only hint; slider labelled bilingually |
| Deflated file | "not a readable DICOM file" | Names the Deflated transfer syntax |
| LUTs / RWVM | Silently ignored | Non-identity LUT / RWVM warned by name; identity silent |
| Enhanced FG geometry | Uncalibrated, no reason | Geometry read from FGs; unusable FG geometry warned by name |
| Frame 999 | Silently ignored | "valid frames are 1–5; showing frame 5" |
| DICOMweb failure | Final, no retry | 2 retries (network/5xx/429 only), surfaced in UI + audit |
| Large-volume MPR check | Silently skipped >1M voxels | Sampled crosshair check, labelled as sampled |
| Fusion | No pixel check | Pixel ground truth: centroid (32, 32), count 317 |
| Registration | Exact landmarks only | Noisy + over-determined tests, bounded error |
| Comparison viewports | **Zero height — images never rendered** | Both render (420 px); linked-window VOI proven at pixel level |
| Multiframe note | Unconditional static text | Conditional, only for multiframe files |
| Uncalibrated measure | Impossible (DIC-03 PARTIAL) | 24.0 px, "pixels only" (CONFIRMED-FIXED) |

## What remains for later waves

- A3-11 storage-exhaustion / interrupted-save (see above for acceptance criteria).
- A5-08 real GPU context loss (needs a GPU machine / driver reset, not headless).
- A2-04 LUT application: LUTs are read and warned about, not applied to pixel values (out of scope this wave, stated in the fix).
- A3-02 staff-launch auto-fetch: deliberately not implemented (see decision above); if a later wave wants it, it is a web-launch behaviour change needing its own verification.
- B-16 Windows installer (user builds it himself on Windows; he is waiting for a fresh source ZIP — the source tree is now mid-Wave-2, so a ZIP packaged now would be a mid-wave snapshot, not the verified Wave 1 state).
- Release still NOT approved; Gates 7 (NOT_VERIFIED) and 8 (FAIL) unchanged; GPU-machine render, live PACS, real clinical series still NOT_VERIFIED.
- D-transient watch: this wave's rebuilds were mount-gated every time (`npm run build:verified`); the transient bad build did NOT recur. The standing rule (always mount-check the exact dist before shipping) remains.

## Reproduction commands

```bash
cd ~/workspace/VIARA-Imaging-Workstation
# Unit + typecheck (apps/viewer)
npx tsc -b
npm test                                   # expect 609/609, 27 files
# Headless Wave 2 check (new dist)
TMPDIR=~/workspace/.verify-tmp/wave2 flock -w 1800 ~/workspace/.verify-tmp/headless.lock \
  node tests/headless/wave2-check.mjs       # expect 62/62
# Full headless regression (each takes the lock itself; never wrap in an outer flock)
TMPDIR=~/workspace/.verify-tmp/wave2 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/modes-check.mjs
TMPDIR=~/workspace/.verify-tmp/wave2 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/milestone-c-check.mjs
TMPDIR=~/workspace/.verify-tmp/wave2 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/milestone-d-probe.mjs
TMPDIR=~/workspace/.verify-tmp/wave2 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/milestone-e-check.mjs
TMPDIR=~/workspace/.verify-tmp/wave2 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/milestone-f-check.mjs
TMPDIR=~/workspace/.verify-tmp/wave2 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/flip-rotate-pixel-diff.mjs
TMPDIR=~/workspace/.verify-tmp/wave2 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/import-integrity-check.mjs
TMPDIR=~/workspace/.verify-tmp/wave2 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/remediation-check.mjs
TMPDIR=~/workspace/.verify-tmp/wave2 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/phase2-remediation-check.mjs
TMPDIR=~/workspace/.verify-tmp/wave2 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/cache-eviction-check.mjs
# Wave 1 probe re-run (serves a fresh copy of the current dist itself)
TMPDIR=~/workspace/.verify-tmp/wave1 flock -w 1800 ~/workspace/.verify-tmp/headless.lock \
  node ~/workspace/.verify-tmp/wave1/wave1-probe.mjs   # expect 17/18 (0 failed, 1 info)
# Rebuild (mount gate; only via this command)
cd apps/viewer && npm run build:verified
md5sum dist/assets/index-*.js dist/assets/index-*.css
```

## After-screenshots

`artifacts/audit/screenshots/after/w2-dicomweb-open.png`, `w2-patient-view.png`, `w2-mpr-sampled-check.png`, `w2-mpr-tilt-3d.png`, `w2-fusion.png`, `w2-final.png`.
