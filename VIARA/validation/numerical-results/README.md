# Validation — numerical results

All numbers below are measured values from the cited probe/validator logs in
this directory (Phase 3 probes on their step dists; Phase 5 re-runs on the
final dist `index-CdvEGHc6.js`). Tolerances were declared BEFORE each
acceptance run in `completion/phase3/capabilities-report.md` §1.

## Geometry / volume / comparison / large-series (Python ground truth, Phase 5 re-run)

| Validator | Result | Log |
|---|---|---|
| `validate_geometry.py` | **47/47 PASS** | `validate-geometry.log` |
| `validate_volume.py` | **36/36 PASS** | `validate-volume.log` |
| `validate_large_series.py` | **15/15 PASS** | `validate-large_series.log` |
| `validate_comparison.py` | **10/10 PASS** | `validate-comparison.log` |

Headline ground-truth values (Phase 22 / Phase 3, re-confirmed by the
validators above): distance **50.0 mm**, angle **90.0°**, ROI block **100 HU** /
disk **50 HU** / background **−1024 HU**; MIP **100** / MinIP **−1024** /
AvgIP **−40.5 HU** (full-slab, B-11 verified).

## LUT / RWVM (D-01, D-02, RB-B-03) — `lut-probe.json` (33/33 checks PASS)

- VOI non-identity probe **255.0 gray**, VOI identity **0.0 gray**.
- Modality non-identity probe **64.0 HU** (= LUT[32], default WW/WL and Brain
  preset), Modality identity **32.0 HU**.
- RWVM linear probe **2170.0 HU** (= 2×1080+10); non-linear RWVM refused loudly
  at import, error names (0040,9096). Screenshot means within ±5 of sampler
  prediction (`lut-shot-analysis.json`).

## JPEG component mismatch (RB-B-05) — `jpeg-mismatch-probe.json` (8/8 PASS)

Mismatch renders nothing (Slice 1/1 count=0); explicit error names
SamplesPerPixel=1 + 3 components + 12288 and says the image is not displayed.
Good JPEG Lossless still renders Slice 1/1.

## DICOM SEG export (RB-B-04/07) — `seg-export-probe.json` + `seg-validation.json`

pydicom round-trip: (0008,1115) present, Series UID == source, Referenced SOP
UIDs == 24 source SOPs as an exact set, SEG FoR == source FoR
`1.2.3.4.5.6.7.8.1`, 4169 voxels == ground truth, 21 frames, PixelData
10,752 bytes exact.

## Deflated (D-03) — `deflated-probe.json` (12/12 PASS)

Pixel md5 `274bf3dd…` (pydicom match), centre probe **1080.0 HU** /
**3000.0 HU** on the two fixtures; Deflated note visible in Metadata panel.

## Step 7 bundle (RB-B-08/09/10/11) — `step7-probe.json` (18/18 PASS)

Cine MR `cine 4 fps`, US `cine 10 fps`; padding ROI overlay mean −725 · SD 476,
panel `n=2304` (exact); notice "1664 padding pixels excluded"; zero
`/Invalid vr type/` console errors. CPR Dijkstra fallback is unit-forced only
(`maxVisited: 1` → `fallbackUsed=true` + 2-point line) — NOT headless-probed
(no shipped fixture exhausts the 250k-voxel budget).

## Per-frame metadata + surface volume (§11) — `step9-probe.json` (13/13 PASS)

EMR Frame 1/4, 250 ms, 4 fps; US Frame 1/6, 100 ms, 10 fps. Sphere mesh
(r=10 mm): measured volume **4169.000000000011 mm³** vs analytic
4188.790204786391 mm³ → **0.47%** relative error (tolerance ≤10%).

## MPR-plane measurement (§11) — `step10-probe.json` (13/13 PASS)

Calibration clicks: expected 19.02 mm, MPR readout **19.05 mm** (diff 0.03,
tolerance 0.5); absolute leg −10 mm → +10 mm reads **19.99 mm** vs the
20.00 mm sphere diameter (diff 0.01).

## CPR distance (Phase 4 T13) — see `completion/phase4/measurements/cpr-distance-final.json`

5/5 PASS: along-centreline **10.18 mm** (expected 10.00 ±1.0), lateral
**3.61 mm** (expected 4.00 ±1.0).
