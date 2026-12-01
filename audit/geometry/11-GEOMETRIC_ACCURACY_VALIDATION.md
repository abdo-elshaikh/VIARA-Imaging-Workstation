# 11 — Geometric Accuracy Validation (Phase 5)

**Workstream:** W2 (independent). **Audited dist:**
`apps/viewer/dist/assets/index-DpX6Fojy.js`, md5
`81e952c233c0cc0323137fa7de9a6034` (verified unchanged before/after).
**Date:** 2026-12-01. **Method:** synthetic known-ground-truth
datasets executed headlessly on the exact dist; every value below is
a UI readout or a screenshot measurement, compared with the
pre-declared tolerances (distance ±0.5 mm or ±1% whichever larger;
angle ±0.5°; pixel values exact for uncompressed data; ROI count
±2% for drag-based ROIs, ellipse area ±2%, rect area ±1%).
Full per-measurement rows: `12-QUANTITATIVE_IMAGING_TEST_RESULTS.csv`.

## 1. Results by tool

| Tool | Executed | PASS | FAIL | Notes |
|---|---|---|---|---|
| Distance (calibrated) | 9 | 9 | 0 | baseline 50.0 exact; oblique 39.9 (err 0.1); zoom 50.0; pan 50.0; Flip H 50.0; DPR 2.0 50.0; layout 2×2 49.7 (err 0.3); resize 50.1 (err 0.1). Two zoom rows (probe7 + probe8) both 50.0. |
| Distance (uncalibrated) | 1 | 0 | 1 | No measurement is created at all (A2-09). The px value is never reported. |
| Angle | 1 | 1 | 0 | 90.0° exact; zero-length angle gives an explicit notice (AUD-16). |
| Ellipse ROI | 3 | 3 | 0 | mean 50.0 HU exact; count 801 vs 797 (0.5%); area 201.0 vs 201.062 mm² (0.03%). |
| Rect ROI | 3 | 3 | 0 | mean 100.0 HU exact; count 4096 exact; area 1023.9 vs 1024 mm² (0.01%). |
| AvgIP (MPR) | 1 | 1 | 0 | −40.5 HU exact (full 24-plane slab). |
| MIP (MPR) | 1 | 1 | 0 | 100.0 HU exact. |
| MinIP (MPR) | 1 | 1 | 0 | −1024.0 HU exact. |
| **Total** | **20** | **19** | **1** | |

## 2. Invariance matrix (distance A–B, ground truth 50.0 mm)

| Condition | Result | Verdict |
|---|---|---|
| Baseline (1×1, DPR 1) | 50.0 mm | PASS |
| Flip H | 50.0 mm | PASS |
| UI zoom (vertical drag; scale 2.41 → 0.74) | 50.0 mm | PASS |
| UI pan (markers shifted 60 px) | 50.0 mm | PASS |
| Layout 1×1 → 2×2 | 49.7 mm (err 0.3) | PASS (within ±0.5) |
| Viewport resize 1400×900 → 1100×750 | 50.1 mm (err 0.1) | PASS (within ±0.5) |
| DPR 2.0 | 50.0 mm | PASS |

The 0.1–0.3 mm deviations in the small-viewport cases are
sub-pixel marker-centroid quantisation (the clusters are 16 px at
those scales), not a geometry error: the error scales with the
marker size, not with the transform.

## 3. Ground truth (independent)

- Main phantom: pydicom recompute of the stored pixels gives
  distance A–B 50.0000 mm, angle at A 90.0000° (`w2_decode.py`,
  45/45 PASS).
- ROI phantom: block 100 HU n=4096; disk 50 HU n=1257; inscribed
  r=16 ellipse n=797 mean 50, area 201.062 mm² (analytic).
- Volume phantom: sphere 4169 voxels; MIP 100, MinIP −1024,
  AvgIP full slab −40.5 HU.
- Oblique phantom: D–E 40.0 mm from spacing [0.5, 1.0] and the 45°
  IOP (pydicom-verified tags).

## 4. Prior findings re-checked (geometry scope)

| Prior ID | Verdict | Evidence (this workstream) |
|---|---|---|
| B-08 (flip) | CONFIRMED-FIXED | Flip H/V change the rendered pixels (2128/2149 px); round-trips restore baseline exactly (0 px differ) |
| B-09 (rotate) | CONFIRMED-FIXED | Rotate ±90° change the rendered pixels (2164 px); round-trips restore baseline exactly (0 px differ) |
| B-10 (markers) | CONFIRMED-FIXED | Flip H A/P/L/R; Flip V P/A/R/L; Rotate +90 R/L/P/A; Flip V + Rotate −90 L/R/P/A |
| B-11 (AvgIP) | CONFIRMED-FIXED | Crosshair (0,0,0); AvgIP −40.5 HU (slab −12.0–12.0 mm, 24 planes); MIP 100; MinIP −1024 |
| AUD-16 (zero-length angle) | CONFIRMED-FIXED | Explicit notice, no silent discard |
| GEO-05 (oblique labels) | CONFIRMED-FIXED | Markers are combined (L/A, R/P, …), never single letters on the oblique series |
| DIC-03 (missing IPP / zero spacing) | **PARTIAL** | Badge + import warning confirmed; but no measurement can be created on an uncalibrated image at all (A2-09) — the px-only path is dead in the UI |

## 5. Probe-methodology note (audit honesty)

Several invariance runs in this workstream produced void results
because of probe bugs, not app defects, and were **excluded** from
the CSV (they are not counted as PASS or FAIL):

- Probe 2's resize (103.5 mm) and Flip H triplet failures: the
  marker mapper was confused by the already-drawn annotation and by
  a wrong C-position prediction after mirroring.
- Probe 4/6's zoom/pan "results": the probes drove the camera via
  `window.__viaraRenderingEngine`, which does not exist — the calls
  were no-ops (`cam=no-viewport`). Zoom/pan were re-tested through
  the UI tools in probes 7/8.
- Probe 5/6/7's layout/resize "failures" (36.9/88.7 mm): the mapper
  picked two glyphs of the status-bar text `Slice 3 / 5 · WW 400 /
  WL 40` — the app faithfully measured the distance between two
  text glyphs. Fixed by restricting clusters to the image area
  (cy < 0.75 × height); re-run in probe 8.
- Probe 7's zoom "failure": the Zoom tool uses the *vertical* drag
  delta; probe 7 dragged horizontally. Re-run in probe 8 (vertical
  drag, scale 2.41 → 0.74, distance 50.0).
- Probe 2/5/6/7/8/9's uncalibrated "failures": the first four missed
  the image entirely (clicks outside the 64×64 disc). Probe 10
  verified the clicks land inside the disc (largest-component
  detection, n=27,292 px) and the measurement is still not created
  — that is the real finding A2-09, recorded in the CSV.
- Probe 3's PNG-export "PASS" (mean_x > 128) used a 256-px-frame
  centre against a 615-px-wide PNG. Re-analysed by cluster
  centroids and visual inspection: the export is unflipped (A2-07).

Every row in the CSV is a measurement whose screen points were
verified (marker clusters or disc component) to be the intended
anatomy.

## 6. NOT_VERIFIED

- Sub-pixel accuracy beyond the ±2% count tolerance; ROI median
  (not a feature); perimeter (not reported).
- Measurements on real clinical series (all synthetic).
- Measurement persistence across browser restarts (only page reload
  tested) and in the desktop app.
- Resize to 900×600 by marker-clicking (markers ~4 px at that size;
  the 1100×750 resize covers the same refit path).
- Cine-linked measurements (no cine exercised).
