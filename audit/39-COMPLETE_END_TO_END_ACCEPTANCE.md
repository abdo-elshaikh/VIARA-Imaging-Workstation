# 39 — Complete End-to-End Acceptance (W3, Phase 17)

**Workstream:** W3. **Auditor:** independent. **Audited dist:**
`apps/viewer/dist/assets/index-DpX6Fojy.js`, md5 `81e952c233c0cc0323137fa7de9a6034`
(verified unchanged before/after). **Date:** 2026-12-01.
**Environment:** Ubuntu 24.04.5, Node 24.22.1, Playwright Chromium 1255
(SwiftShader software WebGL), no GPU, no Docker, 1.5 shared CPU.
**Datasets:** synthetic only (see §0). **Audit only; nothing was changed.**

## 0. Scenario results at a glance

| Scenario | Result | Basis |
|---|---|---|
| A — CT workflow | **PASS** (with A3-01 export caveat) | C-check 33/33, D-probe 19/19, E-check 34/34, F-check 37/37, W3 probes v2–v5 |
| B — MRI workflow | **FAIL — not executed as specified** | No MRI dataset exists in the repo (all 14 dataset folders are CT, one OT). Multi-series behaviour verified on CT proxy only. |
| C — X-ray workflow | **FAIL — not executed as specified** | No DX/CR dataset exists in the repo. Single-slice and uncalibrated-measurement behaviour verified on CT/ROI proxy only. |
| D — PACS workflow (local mock only) | **PASS with limitations** | QIDO + patient-launch WADO reproduced (W3 v6/v6b); staff launch is scope-only by design; no user-driven open (A3-02). |
| E — Failure recovery | **PARTIAL** | Invalid input, corrupt files, bad geometry, invalid UID, duplicate/conflict all refused explicitly. Network interruption mid-load and loading cancellation were not executed (no cancel control exists). |
| F — Multi-study session | **PASS** | W3 v5 9/9; F-check comparison 37/37; remediation R2. |
| G — Design / usability acceptance | **PASS with notes** | Toolbar/panels discoverable; bilingual patient mode; two pre-existing cosmetic INFO items (V4-01/V4-02) carried over. Full design audit is W4's scope. |

**Dataset inventory (auditor's own check, pydicom on first file of each folder):**
every dataset folder is CT except `synthetic-compressed` (OT, JPEG). There is no
MR, DX/CR, US, or MG dataset anywhere in the repo. Scenarios B and C therefore
cannot be executed as written; the verdicts above are **missing-test-data
failures, not product failures** — but they are failures of the acceptance
evidence, and the MR/DX hanging protocols (MR → 2×2 multi-series, DX → 1×1)
have never been exercised with images of their own modality.

## 1. Scenario A — CT (import → measure → MPR → 3D → save → reload → export)

**Preconditions:** audited dist served on :4173/:4199; synthetic CT phantom
(5 slices, 256×256, 0.5×0.5 mm), ROI phantom, volume phantom (24 slices,
64×64, 1.0 mm), large series (200 slices). **Expected:** every step succeeds
with the declared numeric values; nothing silently fails.

| Step | Expected | Actual (evidence) | Status |
|---|---|---|---|
| Import 5-slice CT | Slice 1/5, study listed | Slice 1/5 (C-check; W3 v5) | PASS |
| Patient identity | Phantom^Test · VIARA-PHANTOM-001 | Shown; isolation pair (same name, different IDs) never mixes (C-check; geometry 47/47) | PASS |
| Series grouping | 5 files → 1 series | 1 series (C-check) | PASS |
| Navigation (scroll/slider/frame input) | Slice 1→5, frame input follows | Frame input navigation verified (W3 v3: slices 50/100/180 on the large series) | PASS |
| Window presets | Brain/Lung/Bone presets change WW/WL | Preset buttons present with values (Brain 80/40, Lung 1500/−600, Bone 2000/500 — W3 v5 toolbar inventory); WW change verified in F-check linked-window step | PASS |
| Distance measurement | 50.0 mm ±0.5 | **50.0 mm** (C-check) | PASS |
| Angle | 90.0° ±0.5 | **90.0°** (C-check) | PASS |
| ROI ellipse / rect | disk 50 HU, block 100 HU, bg −1024 | ellipse mean **50.0 HU** (n=801, area 201.0 mm²); rect mean **100.0 HU** (n=4096, area 1023.9 mm²) (C-check) | PASS |
| MPR | axial 13/24, coronal/sagittal 33/64, crosshair (0,0,0) | Exact (D-probe 19/19) | PASS |
| Orientation markers | A/P/R/L correct | Markers shown; flip/rotate-aware after remediation (flip-rotate 35/35 in suite; W3 did not re-run that harness) | PASS |
| Crosshair sync | click/drag moves all planes | z 0→6.8, axial 13→20, x 6.4→13.5 (D-probe) | PASS |
| Slab projections | MIP 100, MinIP −1024, AvgIP −40.5 HU | Exact on full 24 mm slab (W3 v2/v3) | PASS |
| 3D | preset + drag-rotate | CT-Bone present; drag changes pixels (W3 v2) | PASS |
| Save annotations | measurement/segment/registration persist | 50.0 mm + Point A + key image persist across reload (C-check); segment + registration persist (E-check) | PASS |
| Reload / persistence | records restored | Same as above | PASS |
| Export PNG | labelled derived image | 615×376, NON-DIAGNOSTIC footer (W3 v3/v5) — **but ignores flip/rotate (A3-01)** | PASS* |
| Export JSON | round-trip restores | 50.0 mm restored after delete + import (C-check); RLE segment + transform in JSON (E-check, W3 v3) | PASS |

\* PASS with the A3-01 caveat: the PNG is correct for the untransformed image
but does not reflect flip/rotate.

**Screenshots/logs:** `artifacts/validation/milestone-c-headless.png`,
`milestone-d-headless-mpr/mip/3d.png`, `milestone-e-headless.png`,
`milestone-f-headless.png` (harness outputs); W3 probe logs in
`~/workspace/.verify-tmp/w3/w3-probe-*-results.json`.

## 2. Scenario B — MRI (multi-sequence)

**Result: FAIL — not executed as specified (no MRI test data).**

What was executed as a proxy, and what it showed:
- **Multi-series handling:** volume phantom + shifted series import as one
  study with 2 series (E-check: `2 series`, 48 files); series pickers list
  both; registration across the two series recovers (5.0, −2.0, 3.0) mm.
- **Comparison:** same-patient pair (dates 2026-01-15 / 2025-12-01) opens with
  date labels; linked scroll moves the prior viewport to slice 3/3; linked
  window keeps the prior viewport rendering (F-check 37/37).
- **Hanging protocol data:** MR → 2×2 multi-series is declared in
  `hanging.ts` and unit-tested (13 tests), but no MR images were ever loaded,
  so the protocol's series assignment for MR was never observed.
- **Windowing / measurements / sync / geometry on MR:** not executed — no MR
  pixel data, no MR geometry (different TR/TE/sequences, different contrast)
  exists to test against.

**Required to close:** an MR dataset (at least two sequences, e.g. T1 + T2, of
the same anatomy, with a known geometry), after which the B steps (series
separation, per-sequence windowing, comparison, sync eligibility on FoR) can be
executed. Until then, Scenario B is not accepted.

## 3. Scenario C — X-ray (DX/CR)

**Result: FAIL — not executed as specified (no DX/CR test data).**

What was executed as a proxy, and what it showed:
- **Single-slice behaviour:** ROI phantom (1 slice) imports; MPR button is
  disabled for a single-slice series (D-probe D2c); stack tools work on it
  (ROI 100/50 HU).
- **Calibrated vs uncalibrated measurement:** the uncalibrated state is
  explicit in the product (`calibrated: false`, `unit: 'px'`, "uncalibrated —
  pixels only") and unit-tested; a calibrated 50.0 mm measurement is verified
  (C-check). No uncalibrated X-ray image was ever measured in the UI, so the
  exact user-facing uncalibrated flow (pixels-only label on a real DX image)
  was not observed end to end.
- **Orientation / aspect ratio:** orientation markers are IOP-derived and
  flip/rotate-aware (suite: flip-rotate 35/35); aspect-ratio preservation on
  a non-square DX image was not tested (all datasets are square).
- **Zoom / inversion / annotations:** zoom/pan/invert are stack-viewport
  features verified in the C-check flow; no DX-specific check exists.
- **Export with limitations:** PNG export works (see §1) with the A3-01
  caveat; a DX export was never produced.

**Required to close:** a DX/CR dataset (including one image without
PixelSpacing, to exercise the uncalibrated path in the UI). Until then,
Scenario C is not accepted.

## 4. Scenario D — PACS workflow (local mock DICOMweb only)

**Preconditions:** mock DICOMweb server (`apps/viewer/tests/mock-dicomweb-server.mjs`)
on a non-standard port :18043 (W3 used :18043 to avoid the shared :8043 used by
other workstreams' harnesses); viewer on :4199; synthetic CT phantom as the
served study (Study UID `1.2.826.0.1.3680043.8.498.38038141909108577931230305512492347028`).
No live server was touched (deployment PAUSED).

| Step | Expected | Actual (evidence) | Status |
|---|---|---|---|
| Authenticate (token) | study-scoped token accepted | Launch with `#viaraToken=w3-token` accepted; token stored session-only; renewal loop verified in remediation R6 (`mock-renewed-token`) | PASS |
| Query (QIDO-RS) | search returns studies | **4 studie(s) found**, `Phantom^Test` listed (W3 v6; C-check C5) | PASS |
| Retrieve (WADO-RS) | open the correct patient | Patient launch: 5 frames retrieved + opened, frame counter `الصورة 1 من 5` (W3 v6b) | PASS |
| Open correct patient | no mixing | Patient launch loads only the launched study; modes-check 25/25 (no persistence, no leak) | PASS |
| Priors / compare | same-patient pair compares | F-check: comparison opens, dates shown, linked scroll 3/3 | PASS |
| Save | annotations persist (staff) / never persist (patient) | Staff: C-check reload; patient: `idb=absent lsKeys=[]` (modes-check) | PASS |
| Permissions | patient mode refuses measure/export | Modes-check + remediation R9: visible refusal, no measurement created, no PNG button | PASS |
| Audit records | study-opened etc. | study-opened + measurement-saved in log (C-check) | PASS |
| Invalid UID | explicit refusal | `Study link is not valid — StudyInstanceUID … is not a valid DICOM UID` (W3 v6b) | PASS |
| **Open from search results** | user picks a found study and opens it | **No such control exists** — search results are display-only list items; the only settings-panel button is `Test connection (QIDO-RS search)` (audit-log buttons aside). Staff launch does **not** auto-fetch (code comment: "Web launches keep the existing manual-import behaviour"); only patient mode auto-fetches. A launched staff session shows an empty viewer (`Launched from VIARA | Study: … | Study-scoped token stored… Only this study can be opened.`) until local files are imported. | **FAIL (A3-02)** |

**Scenario D verdict: PASS with limitations** — the PACS round-trip that exists
works (query + patient retrieval + permissions + audit); the staff retrieval
workflow is incomplete by design, recorded as finding A3-02 (P2), not as a
silent failure.

## 5. Scenario E — Failure recovery

| Case | Expected | Actual | Status |
|---|---|---|---|
| Invalid input (bad UID) | explicit refusal | `Study link is not valid…` (W3 v6b) | PASS |
| Corrupt / truncated / no-PixelData files | refused, never listed as studies | `Some files could not be imported:` with per-file errors; study count unchanged (remediation R4, 26/26) | PASS |
| Bad geometry (gap/spacing/IOP/duplicate/missing) | MPR refused with code, stack kept | All five refused with explicit codes (D-probe; W3 v2) | PASS |
| Duplicate / conflicting import | warn / refuse with identities | Duplicate warns; conflict refused naming both PatientIDs (R1/R3; W3 v2) | PASS |
| Multiframe file | first frame + explicit note | Note shown; frames 2..N unreachable (W3 v1) | PASS (disclosed) |
| Expired launch token (patient) | "expired", not generic "no launch" | Bilingual expired message (R8) | PASS |
| **Network interruption mid-load** | recover / visible error, workspace intact | **Not executed** — no harness; the DICOMweb client has a 30 s timeout and typed errors (unit-tested), but interruption mid-WADO was never observed in a browser. | NOT_EXECUTED |
| **Cancel loading** | user can cancel a load | **No cancel control exists** for import, DICOMweb fetch, or volume load (grep: the only `Cancel` in the UI cancels a landmark-pair pick; `AbortController` is used for the DICOMweb timeout, not exposed as a user action). | FAIL (A3-14, P3) |
| **Interrupted save / storage exhaustion** | data not lost silently | Not executed in a browser (see audit/34 §4; finding A3-11). | NOT_EXECUTED |
| Workspace recovery / data integrity after failures | prior studies intact | After every refusal above, prior studies and their annotations remained (study counts verified in R1–R4; W3 v5 close/reopen) | PASS |

**Scenario E verdict: PARTIAL** — every failure that was executed is handled
explicitly and safely; the unexecuted cases (network interruption, cancel,
interrupted save) are gaps in the test evidence, and the missing loading-cancel
control is a new finding (A3-14, P3).

## 6. Scenario F — Multi-study session

**Result: PASS.** Executed by W3 probe v5 (9/9) on this dist:
- Import CT (5 slices) then volume (24 slices) in separate imports → **2
  study cards**; viewport stays on the current study (B-02 merge).
- Click study card 2 → viewport shows **Slice 1 / 24**; click card 1 →
  **Slice 1 / 5** (switching works both directions, no mixing).
- Close study → study count 2 → 1; the remaining study is intact.
- Annotations stay associated: measurements/segments are keyed per study UID
  in persistence (C-check reload restores the correct study's records; the
  E-check reload restores segments + registration for the volume study).
- Patient contexts never mix: isolation pair (same name, different PatientIDs)
  and comparison refusal verified (F-check; remediation R3).
- Resource cleanup: close-study clears images, measurements, and cache entries
  (close handlers verified in the F-check flow; heap over 5 open/close cycles
  grew only 24.0 → 25.3 MB — see audit/13 §8, PERF-006).
- Layouts: 1×1/2×2/MPR layouts switch without losing the study selection
  (F-check protocol switching; D-probe layout re-fit).

## 7. Scenario G — Design / usability acceptance

**Result: PASS with notes.** (The full design audit — typography, colour,
icons, tokens, reference benchmarking — is W4's scope; this section records
the usability acceptance only.)

| Check | Observation |
|---|---|
| Common tasks without dev tools | Import, measure, MPR, segment, register, compare, export all reachable by mouse in the UI; no dev-tools handle needed for any Scenario A–F step (W3's probes used DOM selectors a user could click). |
| Discoverability | Toolbar exposes Stack/MPR, Protocol picker, rotate/flip, cine, WW/WL + presets (Brain/Lung/Bone), measurement tools; panels are labelled (MEASUREMENTS, SEGMENTATION, REGISTRATION (RIGID), DICOMWEB, METADATA). One gap: the Rotate buttons have `title` but no `aria-label` (W3 v4's `getByRole(name=/Rotate/i)` found nothing; `button[title^="Rotate +90"]` worked) — a screen-reader/assistant discoverability gap, not a visual one. |
| Workspace efficiency | 2×2 + MPR layout usable at 1400×900 headless; layout re-fit keeps the current plane (D-probe). |
| Toolbar organisation | Icon toolbar with labelled groups + dividers (design refresh); tool names preserved for harnesses. |
| Dialogs / feedback | Refusals are banners with codes (`MPR refused (slice-gap): …`, `Study link is not valid…`, `Some files could not be imported:`); save failures surface a persistence error; empty-viewport export is disabled with the label shown. |
| Visual clarity | Projection panes always labelled with mode + slab (`MIP — 10 mm slab`); exports always labelled NON-DIAGNOSTIC; fusion labelled "Visual aid only". |
| Arabic / English | Patient Viewer is bilingual (frame counter `الصورة 1 من 5 / Image 1 of 5`, expired-link message bilingual); staff UI is English. RTL layout is W4's scope. |
| Pre-existing cosmetic notes | V4-01 (desktop-mode status hint ellipsised) and V4-02 (patient preset dropdown truncated) — INFO, carried over from the design-refresh verification; not re-probed by W3. |

## 8. Defects found during end-to-end execution

All new findings are in `audit/findings/w3.csv`: A3-01 (PNG ignores flip/rotate,
P1), A3-02 (no user-driven QIDO→WADO open, P2), A3-06 (tilted acquisition
silence, P2), A3-14 (no loading-cancel control, P3). Prior findings re-checked
in the E2E runs: B-02, B-11, B-13, B-15 CONFIRMED-FIXED; AUD-09, PERF-004
PARTIAL; PERF-006 NOT_REPRODUCIBLE at this scale; G3-10 CONFIRMED by design
(see audit/13 §8 and audit/39 §9).

## 9. Prior findings re-check summary (W3 scope)

| Finding | Verdict | Evidence (this audit) |
|---|---|---|
| B-02 merge | CONFIRMED-FIXED | 2 studies after second import; viewport stays (v2/v3/v5; remediation 26/26 R2). |
| B-11 AvgIP | CONFIRMED-FIXED | −40.5 HU exact on full slab; MIP 100, MinIP −1024 (v2/v3). |
| B-15 LRU/cache budget | CONFIRMED-FIXED | Eviction 7/7: plateau 512.0 MB / 256 images at slice 258; first image counted at import. |
| PERF-004 prefetch | PARTIAL | Cumulative counts (7 at slice 100 on 1→50→100; 10 at 180); bounded by proven eviction; honestly labelled. |
| PERF-006 heap growth | NOT_REPRODUCIBLE | +1.2 MB over 5 cycles (24.0→25.3 MB, no forced GC); auditor's +27.8 MB over 10 cycles not reproduced. |
| G3-10 settings token survives close-study | CONFIRMED (by design) | Token `w3-test-token-abc` stored in `viara.dicomweb.token`, still present after Close study (v4). |
| AUD-09 multiframe | PARTIAL | Frame-1-only with explicit UI note; frames 2..N unreachable; note is unconditional static text; stale code comment. |

## 10. What could not be verified (and why)

- Scenarios B and C as specified: no MR or DX/CR datasets exist.
- Scenario E network interruption / interrupted save: no harness; not executed.
- GPU-machine render, live PACS, real clinical series, Docker/CSP in a running
  server, memory at scale: out of reach in this VM (no GPU/Docker; deployment
  PAUSED; live gateway not exercised).
- Gate 7/8 items: unchanged — NOT_VERIFIED / FAIL per the evidence register.
