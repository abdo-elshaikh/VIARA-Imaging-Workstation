# Independent DICOM Validation — Workstream B Audit

**Auditor:** independent subagent (did not build the viewer).
**Date:** 2026-12-01. **Project:** VIARA Imaging Workstation.
**Scope:** DICOM decoding, pixel values, rescale handling, import robustness
(workstream B, item 1 + item 3 + item 6). Geometric measurements, orientation,
MPR/volume are in `INDEPENDENT_GEOMETRIC_VALIDATION.md`.
**Build audited:** the shipped verification-ZIP v6 production dist,
`apps/viewer/dist/` — bundle `dist/assets/index-DsypEMLi.js`,
md5 `2b25a8e5181ac78b2b3aa70988f3bc05`, verified identical to the recorded v6
bundle hash. The app was **not rebuilt** for this audit. Served over HTTP
(`python3 -m http.server`, ports 4173/4191), never `file://`.
**Browser:** headless Chromium (Chrome for Testing, `~/.cache/ms-playwright/chromium-1255`),
SwiftShader software WebGL, viewport 1400×900. No GPU in this VM.

**Overall DICOM verdict: CONDITIONAL.** Pixel decoding, rescale handling and
ROI statistics are verified correct against independent pydicom ground truth
(82/82 decode checks; ROI means exact; non-identity rescale exact). Four
defects remain, two of them release-blocking: a truncated file throws an
uncaught exception and is silently listed as a normal study (DIC-01), and a
file without PixelData is silently accepted as a normal study with a black
viewport (DIC-02). No real clinical DICOM was available; all data is
synthetic (see NOT_VERIFIED).

## 0. Method and independence

- Claims were read first (`PROJECT_EXECUTION_STATE.md`,
  `docs/validation/evidence-register.md`, `datasets/ground-truth.json`,
  `datasets/README.md`, `artifacts/validation/milestone-*-tolerances.md`).
- **Nothing was taken on trust.** Every number below was recomputed by the
  auditor's own scripts. The project's validators
  (`datasets/validate_*.py`, `tests/headless/milestone-*-check.mjs`,
  `tests/headless/milestone-*-probe.mjs`) were read for UI patterns only and
  were **not** used as evidence; they were not executed.
- `references/VIARA-RCMS/` was not read, run, built or imported.
- No source file was fixed or edited. All audit artefacts are new files.

## 1. Declared tolerances (written BEFORE any check ran)

| Quantity | Expected | Tolerance |
|---|---|---|
| DICOM tags (dims, spacing, IOP, IPP, rescale, transfer syntax) | `ground-truth.json` values | exact |
| Pixel values (stored → HU via slope/intercept) | analytic from tags | exact (pydicom) |
| ROI mean/min/max (pydicom) | block 100 / disk 50 / background −1024 HU | exact (±0 HU) |
| ROI mean (browser readout, drag-based) | same | ±0.5 HU (readout shows 1 decimal) |
| ROI pixel count (pydicom) | block 4096 / disk 1257 / inscribed r=16 ellipse 797 | exact (±0 px) |
| ROI pixel count (browser, drag-based ellipse) | 797 | ±2% (drag endpoints are fractional pixels) |
| ROI pixel count (browser, full-block rect) | 4096 | exact |
| ROI area (browser) | ellipse π·16·16·0.25 = 201.062 mm²; rect 64·64·0.25 = 1024 mm² | ellipse ±2%, rect ±1% |
| Non-identity rescale (slope 2 / intercept −1000) | block stored 1124 → 1248 HU | ±0.5 HU (browser); exact (pydicom) |
| Sphere voxel count | 4169 | exact |
| Projection values (MIP/MinIP exact; AvgIP) | §D1.3 analytic values | MIP/MinIP ±0 HU; AvgIP ±0.5 HU |
| Volume-refusal codes | the 9 documented exact strings | exact string match in the refusal banner |
| Import of a malformed file | explicit import error OR file not displayed; no uncaught exception; app stays usable | exact (behavioural) |

## 2. Auditor's scripts (new files, clearly named)

| Script | Location | What it does |
|---|---|---|
| `audit_decode.py` | `tests/headless/independent-audit/audit_decode.py` | pydicom + numpy decode of all 7 dataset families; recomputes tags, pixel values, distances, ROI stats, sphere count, projections, bad-geometry defects |
| `gen_adversarial.py` | `tests/headless/independent-audit/gen_adversarial.py` | builds the adversarial files with pydicom (truncated, no PixelData, no IPP, zero spacing, 1×1, slope-2 ROI, bad-dims/spacing/rescale, 2-slice gap) |
| `map_bright.py` | `tests/headless/independent-audit/map_bright.py` | bright-cluster finder for viewport screenshots (PIL + numpy, own flood-fill; no scipy) |
| `audit_browser.mjs` | `tests/headless/independent-audit/audit_browser.mjs` | part-1 browser audit (mount, shuffled import, distance/angle, ROI, slope-2, MPR, 8 refusals, adversarial) |
| `audit_browser2.mjs` | `tests/headless/independent-audit/audit_browser2.mjs` | part-2 corrections (clean flip/rotate probe, scored oblique pair, inscribed slope-2 rect, full-slab MinIP/AvgIP, slab label) |
| `audit_browser3.mjs` | `tests/headless/independent-audit/audit_browser3.mjs` | part-3 (MPR full-slab re-check, Flip V / Rotate −90°, adversarial with full capture) |
| `audit_flip_probe.mjs` | `tests/headless/independent-audit/audit_flip_probe.mjs` | camera-state readback via `window.__viaraRenderingEngine` around flip/rotate clicks |
| `audit_flip_control.mjs` | `tests/headless/independent-audit/audit_flip_control.mjs` | Invert as a re-render control for the flip no-op |
| `audit_final_probes.mjs` | `tests/headless/independent-audit/audit_final_probes.mjs` | Flip H + Point-click mapping consistency; clean adversarial screenshots |
| adversarial files | `tests/headless/independent-audit/adversarial/` | `ADV-*.dcm` (see `gen_adversarial.py`) |

Run logs / JSON: `artifacts/validation/independent-audit/audit-browser-results.json`,
`audit-browser2-results.json`, `audit-browser3-results.json`; screenshots in the
same directory (`audit-*.png`, `audit-clean-adv-*.png`, `audit-refusal-*.png`,
`audit-mpr-3d.png`).

## 3. Independent decode results (pydicom, own script)

Command: `datasets/.venv/bin/python tests/headless/independent-audit/audit_decode.py`
**Result: 82/82 PASS.** Summary of measured values vs ground truth:

| Dataset | Measured (auditor) | Ground truth | Verdict |
|---|---|---|---|
| Main CT phantom, 5 slices | 256×256; spacing 0.5×0.5; IOP [1,0,0,0,1,0]; slope 1 / intercept −1024; Implicit VR LE; z = −4,−2,0,2,4 | identical | PASS |
| Markers A/B/C (middle slice) | HU 76 / 76 / 76; disk 29 px each; background −1024 | HU 76; 29 px; −1024 | PASS |
| Distance A–B (pydicom recompute) | 50.0000 mm | 50.0 mm | PASS |
| Angle at A (pydicom recompute) | 90.0000° | 90.0° | PASS |
| Oblique phantom | spacing [0.5, 1.0]; IOP 45°; D/E HU 76 | identical | PASS |
| Oblique distance D–E (pydicom) | 40.0000 mm | 40.0 mm | PASS |
| ROI phantom | block mean 100 HU, n=4096; disk mean 50 HU, n=1257; background −1024; inscribed r=16 ellipse n=797, mean 50 | identical | PASS |
| Isolation A / B | same name `Ahmed^Mohamed`; IDs VIARA-ISO-001/002; markers HU 76 / 200; distinct Study UIDs | identical | PASS |
| Volume phantom, 24 slices | 64×64; z −12…+11 step 1.0; sphere voxels 4169; centre HU 100; MIP axial centre 100 / corner −1024; MinIP centre −1024; AvgIP axial centre −40.5000; AvgIP (32,42) −977.1667; AvgIP coronal −655.1875 | identical | PASS |
| Bad geometry (5 sets) | bad-spacing z 0,1,2.2,3.2,4.2; bad-gap 0,1,2,4,5; bad-iop 2 distinct IOPs; bad-duplicate z 0,1,2,2,3; bad-missing exactly 1 slice without IOP | identical | PASS |
| Shifted series | origin delta (+5.0, −2.0, +3.0) mm; sphere voxels 4169 | identical | PASS |
| Large series | 200 slices, z −100…+99 step 1.0 | identical | PASS |
| Comparison current / prior | 3 slices each; PatientID VIARA-CMP-001; shared FoR UID | identical | PASS |

No tag, dimension, spacing, orientation, rescale or pixel-value discrepancy
was found in any of the 290 synthetic files.

## 4. Browser results — ROI statistics and rescale (real UI, real clicks)

| Check | App displayed | Expected | Verdict |
|---|---|---|---|
| ROI ellipse inscribed r=16 (drag) | mean 50.0 HU, SD 0.0, n=810, area 202.2 mm² | mean 50, n=797 ±2% (781–813), area 201.062 ±2% | PASS |
| ROI rect full block (drag) | mean 100.0 HU, SD 0.0, n=4096, area 1029.7 mm² | mean 100, n=4096, area 1024 ±1% | PASS |
| ROI background ellipse (200,200) | mean −1024.0 HU, n=317 | mean −1024 | PASS |
| Slope-2 ROI rect, inscribed (stored 1124, slope 2, intercept −1000) | mean **1248.0** HU, SD 0.0, min 1248, max 1248, n=3249, area 809.1 mm² | 1248 HU exact (single rescale); double-rescale would be 1496; ignored rescale would be 1124 | **PASS — single rescale proven** |
| Volume MIP cross-check (10 mm slab, centre) | 100.0 HU | 100 | PASS |
| Volume MinIP cross-check (24 mm slab, centre) | −1024.0 HU | −1024 | PASS |
| Volume AvgIP cross-check (10 mm slab, centre) | 100.0 HU | 100 (all 11 slab slices inside sphere) | PASS |

Rescale audit (code read + behaviour): the loader pre-scales pixel data
(modality LUT); `apps/viewer/src/components/Viewport.tsx:641-671,757-771`
(`currentPixelData` / `finishRoi`) applies `applyRescale` only when the
image's own `preScale.scalingParameters` record is absent, and
`apps/viewer/src/components/MprView.tsx:436` states `getPixelData()` is
already rescaled and never rescales again; `apps/viewer/src/lib/volume.ts`
never applies rescale. No second rescale path was found by grep over
`apps/viewer/src` (`preScale`, `alreadyRescaled`, `getPixelData`,
`applyRescale`). The slope-2 browser test (1248.0, SD 0.0) independently
confirms the single-rescale path end to end, including for a non-identity
slope — the case the earlier double-rescale defects (Milestone B/C) got
wrong. `apps/viewer/src/lib/dicom.ts` `renderThumbnail` applies rescale
itself to raw bytes (correct — it does not go through the loader).

## 5. Findings

### DIC-01 — Truncated DICOM throws an uncaught exception and is silently listed as a normal study

- **Severity:** HIGH
- **Affected feature:** Local DICOM import / error handling
- **Affected implementation files:** `apps/viewer/src/lib/dicom.ts`
  (`parseDicomFile` — parsing succeeds on the truncated file; the failure
  happens later at decode time and is not caught into `importErrors`);
  `apps/viewer/src/App.tsx:3144-3151` (import-errors banner only covers
  parse failures); the Cornerstone wadouri decode path that throws the
  `RangeError`.
- **Reproduction steps:** (1) Serve `apps/viewer/dist` over HTTP, open in
  headless Chromium. (2) Import
  `tests/headless/independent-audit/adversarial/ADV-truncated.dcm`
  (first 50% of the bytes of `synthetic-volume-phantom/VOL-0013.dcm`,
  4,635 of 9,270 bytes). (3) Observe the page.
- **Actual result:** Uncaught page error `RangeError: Invalid DataView
  length 8192`; no import error is shown (`.import-errors` empty); the
  file is listed as a normal 1-slice study (`Phantom^Volume`,
  `Slice 1 / 1`) with a black viewport and full metadata, indistinguishable
  from a valid black image. The app stays alive and a later good import
  works. Reproduced in two independent runs (part 1 and part 3).
- **Expected result:** The file is refused with an explicit, user-visible
  import error (e.g. "file is truncated / unreadable"), is not listed as a
  study, and no uncaught exception escapes to the page.
- **Evidence:** `artifacts/validation/independent-audit/audit-browser3-results.json`
  (`DIC-ADV-ADV-truncated.dcm` NOTE + FAIL lines);
  `artifacts/validation/independent-audit/audit-clean-adv-ADV-truncated.dcm.png`
  (black viewport, study listed, no error);
  `artifacts/validation/independent-audit/audit-browser-results.json` (same
  failure in part 1).
- **Clinical or operational impact:** A corrupt or partially transferred
  file is presented as a readable study with a black image. A user could
  mistake it for a genuinely empty/black acquisition, or waste time
  re-checking PACS. An uncaught exception also means the failure mode is
  untested by the app's own error handling.
- **Required remediation:** Validate decodability at import (e.g. attempt
  decode, or catch loader failures per file) and route decode failures
  into the existing `importErrors` banner with the filename; do not add
  undecodable files to the study list; add a regression test with a
  truncated file.
- **Release-blocking:** yes

### DIC-02 — File without PixelData is silently accepted as a normal study with a black viewport

- **Severity:** MEDIUM
- **Affected feature:** Local DICOM import / import validation
- **Affected implementation files:** `apps/viewer/src/lib/dicom.ts`
  (`parseDicomFile` — no PixelData presence check; `geometry` is built
  from tags alone); `apps/viewer/src/App.tsx` (import path).
- **Reproduction steps:** (1) Serve the dist, open in headless Chromium.
  (2) Import
  `tests/headless/independent-audit/adversarial/ADV-no-pixeldata.dcm`
  (copy of `VOL-0013.dcm` with the PixelData element deleted).
  (3) Observe the page.
- **Actual result:** No page error, no console error, no import error.
  The file is listed as a normal 1-slice study (`Phantom^Volume`,
  `Slice 1 / 1`); the viewport is black; the study thumbnail says
  "no preview"; the metadata panel shows Rows 64, Columns 64, spacing,
  IPP/IOP and rescale as if the file were fine. Reproduced twice.
- **Expected result:** The file is refused (or explicitly warned) at
  import: a DICOM image without PixelData cannot be displayed, and the
  UI should say so instead of showing a black viewport under a normal
  study entry.
- **Evidence:** `artifacts/validation/independent-audit/audit-browser3-results.json`
  (`DIC-ADV-ADV-no-pixeldata.dcm` NOTE + FAIL);
  `artifacts/validation/independent-audit/audit-clean-adv-ADV-no-pixeldata.dcm.png`
  (black viewport, "no preview" thumbnail, full metadata, no error).
- **Clinical or operational impact:** Same silent-failure class as DIC-01
  without the exception: a user sees a black image and cannot tell a
  missing-pixel file from a real acquisition. Low probability in normal
  PACS traffic, but import is exactly where malformed files arrive.
- **Required remediation:** At import, require the PixelData element
  (7FE0,0010) with a non-zero length for image SOP classes and report
  its absence in `importErrors`; keep the thumbnail "no preview" state
  only for files that passed that gate.
- **Release-blocking:** yes

### DIC-03 — Missing IPP / zero PixelSpacing import with no import-time warning

- **Severity:** LOW
- **Affected feature:** Local DICOM import / calibration surfacing
- **Affected implementation files:** `apps/viewer/src/lib/dicom.ts`
  (`parseDicomFile` warns only about missing Study/Series UID, not about
  missing geometry tags); `apps/viewer/src/App.tsx` (import path).
- **Reproduction steps:** Import
  `tests/headless/independent-audit/adversarial/ADV-no-ipp.dcm`
  (IPP deleted) or `ADV-zero-spacing.dcm` (PixelSpacing [0,0]) and observe.
- **Actual result:** No import error, no page error; the file renders
  (the sphere is visible for both) and is listed as `Slice 1 / 1`.
  Mitigation observed: the viewport footer shows
  "uncalibrated — pixels only" in orange, and the metadata panel shows
  "Image Position (Patient): —" for the no-IPP file. So the uncalibrated
  state is visible before any measurement is made.
- **Expected result:** Ideally an import-time warning naming the missing
  geometry ("no usable geometry — measurements will be pixels-only"),
  in addition to the footer badge.
- **Evidence:** `artifacts/validation/independent-audit/audit-browser3-results.json`
  (`DIC-ADV-ADV-no-ipp.dcm`, `DIC-ADV-ADV-zero-spacing.dcm` NOTEs);
  `artifacts/validation/independent-audit/audit-clean-adv-ADV-no-ipp.dcm.png`
  (sphere renders, IPP shown as "—", "uncalibrated — pixels only" badge).
- **Clinical or operational impact:** Low — the badge prevents a user
  from unknowingly taking calibrated measurements, which is the safety
  property that matters. The gap is discoverability at import time only.
- **Required remediation:** Add the missing-geometry reason to
  `parseWarnings` at import (same mechanism as the missing-UID warnings)
  so it surfaces in the import summary.
- **Release-blocking:** no

### DIC-04 — 1×1-pixel image is imported and listed as a normal study

- **Severity:** INFORMATIONAL
- **Affected feature:** Local DICOM import / degenerate input guard
- **Affected implementation files:** `apps/viewer/src/lib/dicom.ts`
  (`parseDicomFile` — no minimum-dimension check).
- **Reproduction steps:** Import
  `tests/headless/independent-audit/adversarial/ADV-1x1.dcm` (1 row ×
  1 column, HU 100 single pixel, built from `VOL-0013.dcm`).
- **Actual result:** No error; listed as `Slice 1 / 1`, thumbnail
  "no preview", black viewport. No crash; app stays usable.
- **Expected result:** No strict expectation — a 1×1 image is valid
  DICOM. A minimum-size guard or an explicit note would be nice but is
  not required.
- **Evidence:** `artifacts/validation/independent-audit/audit-browser3-results.json`
  (`DIC-ADV-ADV-1x1.dcm` NOTE); `audit-clean-adv-ADV-1x1.dcm.png`.
- **Clinical or operational impact:** Negligible — degenerate input, no
  wrong result produced, no crash.
- **Required remediation:** None required. Optionally refuse images
  smaller than 2×2 at import with an explanatory message.
- **Release-blocking:** no

## 6. Verified behaviours (no finding)

- Non-DICOM file (`ADV-not-dicom.dcm`, plain text) is refused with an
  explicit error: "Not a readable DICOM file:
  dicomParser.readPart10Header: DICM prefix not found at location 132",
  and is not displayed. (Part 3, `DIC-ADV-ADV-not-dicom.dcm` PASS.)
- After every malformed import, the app stays alive and a subsequent good
  import (ROI phantom) loads normally.
- Stack ordering is by geometry, not filename: importing the 5 main-phantom
  files shuffled still shows the marker slice (z=0) as frame 3.
  (See the geometric validation doc, GEO-01.)
- Zero failed HTTP requests and zero console errors (excluding the known
  dicom-parser VR warning) across the clean runs; the only page error in
  all browser runs is the DIC-01 `RangeError`.

## 7. Harness errors found and corrected during this audit

Four part-1 FAILs were the auditor's own errors, not app defects; each was
re-run with a corrected probe and the corrected result is what is reported
above:

1. Oblique distance read 31.8 mm: the pair matcher kept the *last*
   matching bright pair, which was a junk bottom-band fragment, not D/E.
   Re-run with size-scored matching (part 2, GEO-07b/GEO-08): D/E resolved
   at scale 3.216 and the app reads **40.0 mm**.
2. Slope-2 ROI mean 1179.4 HU: the drag was ~1 px too large (65×65 region,
   including a background ring). The readout itself proved the app correct
   (max 1248). Re-run with an inscribed rect (part 2, DIC-15): mean
   **1248.0** HU, SD 0.0.
3. MinIP cross-check 100.0 HU: the expectation assumed the *full* slab,
   but the slab was 10 mm (all 11 slices inside the sphere at centre).
   Re-run with a 24 mm slab (part 3, GEO-13): **−1024.0 HU**.
4. Slab label "AVGIP — 2 mm slab": the label is "AvgIP", not "AVGIP".
   Re-run (part 3, GEO-15): label reads **"AvgIP — 2 mm slab"**.

The flip/rotate and truncated-file failures survived every re-run and
control experiment (Invert changes 384,360 px; flip changes 0 px — see
the geometric validation doc).

## 8. NOT_VERIFIED

- **Real clinical DICOM:** none exists in this project; every file checked
  is synthetic. Transfer syntaxes other than Implicit VR Little Endian
  (Explicit VR LE, JPEG/JPEG-LS/JPEG 2000, RLE), multi-frame, colour,
  signed pixel data, and non-CT modalities were not exercised.
- **Live PACS / DICOMweb loading:** no live PACS; the mock server was not
  part of this workstream's scope.
- **GPU-machine render:** headless SwiftShader only; the flip/rotate
  no-op was observed headless and should be re-confirmed on a real GPU
  machine, though the Invert control makes a headless-only artefact
  unlikely.
- **DICOM SEG export:** not built by design (JSON is the export); nothing
  to verify.
- **ADV-gap2 (2-slice series, z = 0 and 3 mm):** generated by
  `gen_adversarial.py` but not browser-tested; its expected volume
  behaviour (accepted with 3 mm spacing, since a 2-slice series has no
  median to compare against) is unconfirmed.
- **Memory at scale / large-series MPR:** out of scope for workstream B.
- **DICOMweb QIDO/WADO against the mock server:** covered by the
  Milestone C harness, not re-run here.
