# 10 — Measurement Algorithm Audit (Phase 5)

**Workstream:** W2 (independent). **Audited dist:**
`apps/viewer/dist/assets/index-DpX6Fojy.js`, md5
`81e952c233c0cc0323137fa7de9a6034` (verified unchanged before/after).
**Date:** 2026-12-01. **Method:** source read
(`apps/viewer/src/lib/geometry.ts`, `measurements.ts`,
`volume.ts`, `mpr.ts`, `App.tsx` tool handlers) + independent
pydicom/numpy recomputation + headless execution on the exact dist
(probes 2/4/5). Tolerances declared before execution: distance
±0.5 mm or ±1% (whichever larger); angle ±0.5°; pixel values exact
for uncompressed data; ROI count ±2% (drag-based), area ellipse ±2%,
rect ±1%.

## 1. Tools that exist — and tools that do not

Present (verified in the UI and in source): distance (Length),
angle, ellipse ROI, rect ROI, point, text. Verified by grep over
`apps/viewer/src` and by the toolbar in the running dist.
**Absent:** polyline, bidirectional (long+short axis), Cobb angle,
SUV, polygon ROI, freehand ROI, circle ROI. No code, no toolbar
button, no measurement type for any of them. The capability matrix
(§16) does not claim them. This is a scope note, not a defect:
nothing in the UI promises a tool that is missing.

## 2. Algorithm inspection (per tool)

### Distance (`measurements.ts` `computeLengthMm`, `geometry.ts`)
- Points are image-pixel coordinates (from `canvasToWorld` →
  world → pixel via the image's geometry). The physical length is
  `‖Δ‖` in patient (LPS) space: `Δx·spacingX`, `Δy·spacingY` with
  the row/column direction cosines from ImageOrientationPatient, so
  non-square pixels and oblique orientations are handled by
  construction, not by assumption.
- Unit tests: 21/21 `measurements.test.ts` + 36/36
  `geometry.test.ts` pass in this workstream's re-run.
- Headless: A–B = 50.0 mm (exact); oblique D–E = 39.9 mm (error
  0.1 mm, inside ±0.5 mm); invariant under Flip H (probe5), resize
  (probe5), zoom 2× (probe4), pan (probe4), layout 1×1→2×2
  (probe4), DPR 2.0 (probe4).
- Uncalibrated (no IPP / zero spacing): the *design* is that the
  measurement is computed in pixels and reported in **px, never mm**
  (`finishDistance` stores `valuePx` with `valueMm: null`, and the
  summary string is `distance … px (uncalibrated)`). **In the UI this
  path is unreachable: `canvasPointToPixel` returns `null` whenever
  `img.geometry` is null (Viewport.tsx), and uncalibrated images have
  no geometry — so every click is silently ignored and no measurement
  is ever created** (three independent re-runs, probes 7/8/9/10, with
  clicks verified inside the image; no page/console error). Finding
  A2-09 (P2). DIC-03 is therefore PARTIAL: the badge and the import
  warning are fixed, but measuring an uncalibrated image does not
  work at all — not even in pixels.

### Angle (`geometry.ts` angle at vertex)
- `atan2` of the two arm vectors in image-pixel space, converted
  with the same spacing/IOP transform as distance.
- Headless: 90.0° at A (exact, tolerance ±0.5°).
- Zero-length angle (two coincident points): the tool now surfaces
  `Angle not saved: two points were the same — click three
  different points.` instead of silently discarding. AUD-16
  CONFIRMED-FIXED.

### Ellipse ROI (`measurements.ts` ROI stats)
- Pixel-inclusion rule: pixel **centre** inside the ellipse
  (verified against pydicom: inscribed r=16 ellipse n=797 expected;
  UI reported n=801, +0.5%, inside the ±2% drag tolerance; mean
  50.0 HU exact, area 201.0 mm² vs analytic 201.062 mm²).
- Stats reported: mean, SD, min, max, count, area. Median is **not**
  reported (no median in the readout; `measurements.ts` computes
  mean/SD/min/max/count only). Not a defect — the UI does not claim
  a median.
- Boundary handling: the ±4 px count difference on a 797 px ROI is
  consistent with sub-pixel drag endpoints, not with a wrong
  inclusion rule (pydicom's centre rule on the exact ellipse gives
  797; a boundary-inclusive rule would give ~830).

### Rect ROI
- Exact: block 64×64 → mean 100.0 HU, SD 0.0, min/max 100, n=4096,
  area 1023.9 mm² vs 1024 mm² (0.01%). Count is exact because the
  drag endpoints snap to pixel centres.

### Point / text annotations
- Point: created by clicking with the Point tool; listed in the
  measurements panel as `Point 1` with its coordinates; saved to
  the same persistence store as measurements. Persistence across
  page reload: (probe4).
- Text: a free-text annotation attached to a point; no numeric
  claim, so no numeric validation applies. Created and persisted
  alongside points (same store).

### Volume / MPR statistics (quantitative imaging)
- AvgIP / MIP / MinIP are computed on the **volume** (rescaled HU),
  not on the displayed 8-bit pixels: full-slab AvgIP −40.5 HU,
  MIP 100.0 HU, MinIP −1024.0 HU — all exact vs the independent
  volume recomputation (4169-voxel sphere, 24 planes). B-11
  CONFIRMED-FIXED. The crosshair readout is the slab mean at the
  crosshair position (`AVGIP @ crosshair = -40.5 HU (slab -12.0–12.0
  mm, 24 planes)`); the slab thickness is a real mm quantity
  (`planeExtentMm = n·spacing`, fixed in the B-11 remediation).
- HU statistics in segmentation are a separate feature (W4 scope);
  the ROI stats above are the measurement-tool HU path.

## 3. Coordinate transforms (screen → viewport → image → patient)

- The measurement tools read positions from Cornerstone's
  `canvasToWorld` (display camera) → `worldToImage` via the
  viewport's image plane (IPP/IOP/spacing). Flip/rotation are
  camera properties (`flipHorizontal`, `flipVertical`,
  `rotation`), so the same world point maps to the same image
  pixel regardless of display transform — this is why distance is
  invariant under Flip H (probe5) and why the annotation stays
  attached to the anatomy when flipped (verified: the distance
  line follows the markers after Flip H).
- The one transform risk found in this audit is **not** in the
  measurement math but in the *display* of the underlying pixels:
  MONOCHROME1 polarity (A2-02) changes which pixels look bright,
  but does not change any measurement value (measurements read
  rescaled HU, not display grey).

## 4. Persistence / reload

- Measurements, annotations, and key-image flags persist in
  localStorage keyed by study/series/SOP UIDs (verified by
  re-loading the same files after a page reload — probe4: a Point
  annotation created on slice 3 was still listed after reload and
  re-import).
- `verifyNoMixing` re-checks measurement→SOP→study ownership on
  every import, so a measurement cannot be silently re-attached to
  a different study after reload.
- **Uncalibrated images cannot be measured at all in the UI**
  (A2-09): the px-reporting design exists in `finishDistance` /
  `measurementSummary`, but `canvasPointToPixel` returns `null`
  without `img.geometry`, so clicks are silently dropped. No
  measurement is created, no error is shown, and the readout keeps
  showing `Measure: click two points on the image.`

## 5. Boundary conditions

| Condition | Behaviour |
|---|---|
| Zero-length angle | explicit notice, not saved (AUD-16 fixed) |
| Single-point / unclosed ROI | tool does not save until the drag completes |
| ROI dragged outside the image | clipped to the image bounds (drag endpoints are clamped in `finishRoi`) |
| Measurement on an uncalibrated image | **no measurement is created at all** (A2-09, P2) — clicks are silently dropped by `canvasPointToPixel` (null geometry). The px-only reporting path exists in code but is unreachable in the UI. No mm value is fabricated (that part holds). |
| Measurement across slices | each measurement belongs to one imageId (one SOP instance); no cross-slice measurement exists |
| Very small ROI (1–2 px) | not separately tested; the inclusion rule is centre-based, so a 1 px ROI reports n=1 |

## 6. NOT_VERIFIED

- Sub-pixel accuracy of the drag endpoints beyond the ±2% count
  tolerance (the readout rounds to 1 decimal / integer counts).
- ROI median (not a feature), perimeter (not reported), volume
  from ROI (not a measurement tool — segmentation scope, W4).
- Measurements on real clinical series (all synthetic).
- Measurement persistence across *browser* restarts (only page
  reload tested) and across the desktop app (W6 scope).
