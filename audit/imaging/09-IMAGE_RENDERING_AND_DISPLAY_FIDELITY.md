# 09 — Image Rendering and Display Fidelity (Phase 4)

**Workstream:** W2 (independent). **Audited dist:**
`apps/viewer/dist/assets/index-DpX6Fojy.js`, md5
`81e952c233c0cc0323137fa7de9a6034` (verified unchanged before/after).
**Date:** 2026-12-01. **Method:** source read
(`apps/viewer/src/components/Viewport.tsx`, `Toolbar.tsx`,
`App.tsx` export path) + headless renders of the exact dist with
pixel-level screenshot analysis (PIL/numpy), never visual similarity
alone. GSDF / physical display calibration is NOT claimed and was
not tested — that is a separate, unverified property.

## 1. Rendering pipeline (as inspected)

- One `StackViewport` per slot; the image is rendered by Cornerstone3D
  from the loader's decoded pixel data through the current VOI:
  `viewport.setProperties({ voiRange, invert })` on every VOI change
  (`Viewport.tsx`, `voiRange` from `windowWidth/windowCenter`, `invert`
  from the app's own `invert` state, default `false`).
- The file's own WindowCenter/WindowWidth are used as the initial VOI
  when present (`App.tsx:1029-1030, 3001-3002`); otherwise the default
  400/40. Presets: Brain 80/40, Lung 1500/−600, Bone 2000/500,
  Abdomen 400/50, Soft Tissue 350/50.
- No VOI LUT / Modality LUT is applied by the app (see doc 06 §4) —
  the displayed values are stored×slope+intercept through the
  window only.
- Interpolation is Cornerstone's default (linear for the StackViewport
  texture); no sharpening step exists in the app code.

## 2. WW/WL — verified numerically

| Check | Result |
|---|---|
| Preset changes the render | Lung preset: 381,276 px changed vs baseline; Invert: 381,266 px changed |
| Lung window math (WW 1500 / WC −600) | Background −1024 HU renders at centre-mean 43.1/255 (expected 55.4 before letterbox; the crop includes black letterbox, which pulls the mean down). Marker discs (76 HU) render at mean grey 224.7 (expected 242.4 at disc centre; the cluster mean includes bilinear edge pixels). Both consistent with the window, not with a wrong window. |
| File's own WW/WL used | Two-block fixtures (WC 125 / WW 250) render at that window; status bar reads `WW 250 / WL 125` |
| Invert button | Inverts the displayed grey (381k px changed) — the *manual* invert works |
| MONOCHROME1 | **WRONG POLARITY (A2-02, P1)** — see §6 |

## 3. Geometry of the display

- **Aspect ratio:** no distortion observed. The 256×256 phantom
  renders square; the oblique phantom (spacing [0.5, 1.0], 45° IOP)
  measures 39.9 mm for a 40.0 mm ground truth (inside ±0.5 mm).
- **No unintended cropping:** the full 256×256 image is visible at
  fit-to-viewport; markers at rows/cols 78/128/178 are all on screen.
- **No clipped intensities beyond the window:** background −1024 maps
  to 0 and markers 76 HU to ~150 under the default 400/40 window, as
  the window function requires. Values above the window top saturate
  to 255 (verified with the 500/3500 fixtures).
- **Orientation markers:** B-10 CONFIRMED-FIXED. Flip H swaps
  left/right only (A/P/L/R), Flip V swaps top/bottom only (P/A/R/L),
  Rotate +90° gives R/L/P/A (clockwise), Rotate −90° the reverse,
  Flip V + Rotate −90° composes to L/R/P/A, and the oblique series
  shows combined labels (L/A, R/P, …) per GEO-05.
- **Flip/rotate round-trip:** Flip H twice, Flip V twice, Rotate +90
  then −90, Rotate −90 then +90 — all restore the baseline pixels
  **exactly (0 px differ)** with no annotation on screen.
  B-08/B-09 CONFIRMED-FIXED.
- **Zoom / pan:** the Zoom tool (vertical drag; the tool uses
  `deltaPoints.canvas[1]`) and the Pan tool (drag) both work through
  the UI. A vertical drag changed the displayed scale 2.41 → 0.74
  (zoom out); a pan moved the markers 60 px with the scale unchanged.
  Measurements are invariant under both (see doc 11).
- **Viewport resize / layout change:** the image refits; measurements
  are invariant within tolerance (layout 2×2: 49.7 mm; resize
  1400×900 → 1100×750: 50.1 mm; both inside ±0.5 mm). The 900×600
  resize could not be measured by marker-clicking (the viewport
  element shrinks to ~324×106 and the markers are ~4 px) — the refit
  path is the same as the 1100×750 case, which passed.
- **DPR:** distance is invariant at deviceScaleFactor 2.0 (50.0 mm).

## 4. Overlays and annotations

- Orientation markers, slice/WW/WL status, and the
  `uncalibrated — pixels only` badge all render in the correct
  viewport and track the active image.
- Measurement annotations render on the image and follow it under
  flip (the distance line stays attached to the markers after Flip H).
- **Observation (not a finding):** with a distance annotation drawn,
  a Flip H → Flip H round-trip left 1624 px different from baseline,
  while the same round-trip with no annotation is pixel-exact (0 px).
  The difference is confined to the annotation overlay's rasterisation
  after a camera round-trip; the measurement *value* is unaffected
  (it is computed from image coordinates). Not isolated further in
  this workstream.

## 5. PNG export

- The export renders from the loader's rescaled pixel data through
  the current VOI (`mapPixelToDisplay`) on a 2D canvas — never a WebGL
  readback — and stamps derivation metadata (Study/Series/SOP UIDs,
  WW/WL, export timestamp) plus a `NON-DIAGNOSTIC — derived image`
  footer. Verified in the exported file.
- **Flip/rotate are NOT applied to the export (A2-07, P2).**
  With Flip H active in the display, the exported PNG shows the
  markers in the UNFLIPPED arrangement (two markers on the left, one
  on the right — verified visually and by cluster centroids in the
  exported file). The export applies VOI and the app's invert flag but
  not the camera flip/rotation, so the exported image disagrees with
  what is on screen. Rotation is the same code path (camera property,
  not applied in the export) — stated by code inspection, flip
  verified headlessly.
- The export DOES apply the MONOCHROME1 error too (it inverts only on
  the app's flag, same as the viewport — part of A2-02).

## 6. MONOCHROME1 polarity (A2-02, P1)

- Fixture genuinely tagged MONOCHROME1 (pydicom-confirmed, WC 125 /
  WW 250, slope 1 / intercept 0, left half stored 1000, right half
  stored 3000). Correct display: left (min) white, right (max) black.
- Observed: both halves white (255/255), identical to the MONOCHROME2
  control. The loader sets `invert: true` for MONOCHROME1
  (`createImage.js:266`), but the app overwrites it: `invert` state
  defaults `false` and is passed to every viewport via
  `setProperties({ invert })` on every VOI change. The thumbnail path
  (`dicom.ts:670`) handles MONOCHROME1 correctly — so thumbnails are
  right and the main viewport is wrong.
- Clinical note: a MONOCHROME1 image (e.g. some CR/DX, mammography,
  or scanned film) is displayed with inverted contrast. A reader
  relying on the display would see black where white belongs.

## 7. NOT_VERIFIED (Phase 4)

- Cine playback (frame advance / playback rate) — not exercised
  headlessly in this workstream.
- Display reset button behaviour — not exercised.
- Scale bar / calibration ruler overlay — no scale bar was observed
  in the UI; not a claimed feature.
- GSDF / physical display calibration — explicitly out of scope.
- Real clinical images, GPU-machine rendering, multi-monitor/DPR
  beyond 2.0.
- MPR/3D rendering fidelity beyond the crosshair + AvgIP/MIP/MinIP
  readouts (W4 scope for the 3D volume view).

## 8. Verdict

**Rendering: CONDITIONAL PASS.** WW/WL, aspect, markers, flip/rotate,
zoom/pan, resize/layout/DPR invariance, and the MPR readouts are all
correct. Two display defects block a clean verdict: MONOCHROME1
polarity (A2-02, P1) and the PNG export ignoring flip/rotation
(A2-07, P2). The JPEG Lossless black viewport (A2-01) is a decode
defect that also manifests as a rendering failure.
