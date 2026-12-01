# 15 — MPR and 3D Comparative Report (W3, Phase 6)

**Workstream:** W3. **Auditor:** independent. **Audited dist:**
`apps/viewer/dist/assets/index-DpX6Fojy.js`, md5 `81e952c233c0cc0323137fa7de9a6034`.
**Date:** 2026-12-01.
**Purpose:** compare the three MPR planes and the 3D view against each other and
against the independent ground truth, and compare this implementation's MPR/3D
behaviour with the documented reference behaviour (Cornerstone3D/OHIF/Weasis as
described in the project's own Phase 1 research — no reference product was
executed by this auditor).

## 1. Summary table — the three planes vs ground truth

Ground truth: 24-slice 64×64 volume phantom, 1.0 mm isotropic, 10 mm sphere
HU 100 at patient (0,0,0) on HU −1024; 4169 voxels (Python validator 36/36).

| Property | Axial | Coronal | Sagittal | Evidence |
|---|---|---|---|---|
| Plane count | 24 (slices) | 64 (rows) | 64 (columns) | `planeCount`, unit-tested; D-probe axial 13/24, coronal/sagittal 33/64 |
| Plane spacing | 1.0 mm | 1.0 mm | 1.0 mm | `planeSpacingMm`, unit-tested |
| Centre plane index | 13 / 24 | 33 / 64 | 33 / 64 | D-probe 19/19 (re-run) |
| Crosshair at centre | (0.0, 0.0, 0.0) mm LPS | same shared point | same shared point | D-probe; W3 v2/v3 |
| Native slice label | `Native slice` | `Native slice` | `Native slice` | `projectionLabel` |
| MIP @ crosshair (10 mm slab) | 100.0 HU | (same volume data; per-pane cross-check runs for every non-slice mode) | same | D-probe axial; code runs the check for all three planes |
| MIP @ crosshair (24 mm slab) | 100.0 HU | — (not separately probed; same code path) | — | W3 v3 |
| MinIP @ crosshair (24 mm slab) | −1024.0 HU | — | — | W3 v3 |
| AvgIP @ crosshair (24 mm slab) | −40.5 HU exact | — | — | W3 v2/v3 (B-11 fixed) |
| Reformat shape | disk, aspect 0.95–1.02 | disk (same sphere) | disk (same sphere) | Milestone D pixel analysis (screenshot blob analysis, aspect 0.95–1.00 in 3-col layout, 1.00–1.02 in 2×2) |
| Orientation labels | A/P/R/L | H/F/R/L | H/F/A/P | `mprOrientationLabels` from fixed camera vectors; exact for plain world-space orientations |
| Crosshair linking | shared tool group, click/drag in any pane moves all three | same | same | D-probe: coronal click moves axial 13→20, drag raises x 6.4→13.5 |

**Inter-plane consistency:** the three panes are reformats of one shared
streaming volume in one shared tool group (`MPR_TOOL_GROUP_ID`), so a crosshair
move in any pane is the same patient-space point in all three — verified by the
D-probe click/drag numbers, which are mutually consistent (a +6.8 mm z move in
coronal appears as axial plane 13 → 20, i.e. +7 planes at 1 mm spacing, within
click quantisation). No plane disagrees with another about the sphere centre or
the sphere HU.

## 2. MPR vs the 2D stack — same data, two presentations

- The stack viewport shows native acquisition slices; the MPR axial pane at
  plane 13 shows the same slice (the volume's centre slice) reformatted through
  the volume pipeline. Both read the same rescaled HU pixels; the MPR cross-check
  (100.0 HU MIP at the crosshair) agrees with the stack ROI reading (100 HU block
  in the ROI phantom is a different dataset, but the same rescale path).
- The MPR axial plane index (13/24) and the stack slice index (13/24) coincide
  for the axial acquisition — expected, since for an axial acquisition the
  world-axial plane **is** the acquisition plane (documented design decision).
- Differences that are real, not bugs: MPR panes have per-pane WW/WL and
  projection+slab controls the stack lacks; the stack has measurement/ROI/
  annotation tools the MPR panes lack (measurements are not offered on MPR
  planes — documented); the stack has cine, MPR does not.

## 3. 3D vs MPR — same volume, different rendering

| Property | MPR (3 orthographic viewports) | 3D (VOLUME_3D) |
|---|---|---|
| Volume source | same streaming volume, same series | same streaming volume, same series |
| Rendering | orthographic reformat slices / slab blends | volume ray-cast with transfer-function preset |
| Interaction | click/drag crosshair, plane slider, wheel scroll, per-pane WW/WL, projection+slab | TrackballRotate drag, preset selector |
| Numeric readout | crosshair (x,y,z) + projection cross-check (MIP/MinIP/AvgIP @ crosshair in HU) | none — preset name only (`Preset: CT-Bone`) |
| Verification | exact HU values reproduced (see §1) | presence + drag changes pixels (W3 v2); no numeric ground truth |
| Failure mode | WebGL gate → explicit notice | same gate (shared `phase`) |

The 3D view is a **review aid**, not a quantitative tool: it carries no HU
readout and no measurement. That matches its implementation (Cornerstone
`VOLUME_3D` with built-in presets) and its documentation. The MPR panes are
the quantitative surface (HU cross-checks); the 3D slot is the spatial
orientation surface.

## 4. Comparison with reference behaviour (docs-based, no reference executed)

The project's Phase 1 research (docs only, per the evidence register) records:
OHIF 3.13 / Cornerstone3D 5.0 offers MPR/MIP/3D with hanging protocols and
segmentation; Weasis 4.8.1 offers MPR/CPR/3D/fusion as a desktop app. Against
that documented bar, this viewer provides: MPR (3 planes, crosshairs, slab
projections) ✓; MIP/MinIP/AvgIP ✓; basic 3D with presets ✓; segmentation ✓
(threshold/region-grow/brush); rigid registration + fusion ✓ (visual aid);
**CPR ✗** (absent, out of scope); **oblique MPR ✗** (out of scope, documented);
**deformable registration ✗** (never claimed); **DICOM SEG export ✗**
(deliberate). Where this viewer is narrower than the references, the narrowing
is documented in the code and evidence notes rather than silently missing —
except for the tilted-acquisition silence (A3-06), where the narrowing is *not*
surfaced to the user.

## 5. Layout behaviour (re-fit)

- Switching Show/Hide 3D changes the grid (3-col → 2×2); the MPR canvases
  re-fit via `RenderingEngine.resize()` + per-viewport `resetCameraForResize()`
  with focal-point restore. Verified in the D-probe: hiding 3D keeps the axial
  plane (20 → 20); the Milestone D screenshot analysis found reformatted disks
  circular (aspect 0.95–1.02) in both layouts after the fix.
- Window resize triggers the same debounced re-fit. The refit preserves
  rotate/flip but resets zoom/pan (documented).

## 6. Findings carried from audit/13

- A3-06 (P2): tilted acquisition silently reformatted to world axes.
- A3-08 (P2): UI projection cross-check circular vs the unit tests.
- A3-04 (P3): cross-check skipped for volumes >1M voxels.

## 7. Not verified

- MPR/3D on a real clinical series or on a GPU (headless SwiftShader only).
- Coronal/sagittal full-slab AvgIP/MinIP values in the UI (axial verified
  exactly; coronal/sagittal use the identical `computeProjection` code path
  and the identical cross-check code, but were not separately probed — the
  D-probe asserts only the axial MIP line).
- Anisotropic volumes in MPR (no dataset).
- 3D preset transfer-function accuracy (no reference render to compare against).
