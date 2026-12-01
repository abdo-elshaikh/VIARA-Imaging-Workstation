# 13 — Volumetric Reconstruction Audit (W3, Phase 6)

**Workstream:** W3 — exhaustive independent audit. **Auditor:** independent; did not
build the code and did not perform any earlier audit, remediation, or design refresh.
**Audited dist:** `apps/viewer/dist/assets/index-DpX6Fojy.js`, md5
`81e952c233c0cc0323137fa7de9a6034` (verified unchanged before/after).
**Date:** 2026-12-01. **Environment:** Ubuntu 24.04.5, Node 24.22.1, Playwright Chromium
1255 (SwiftShader software WebGL), no GPU, no Docker.
**Scope:** Phase 6 — volume construction, MPR geometry, projections, 3D, segmentation,
registration, fusion (and CPR if present). Audit only; nothing was changed.

## 0. Verdict — what is real vs approximate

**The volume is real.** The volume descriptor (`lib/volume.ts`) is built from validated
DICOM geometry only — IPP/IOP/PixelSpacing per slice, slice positions along the true
slice normal (X×Y), ascending sort, uniform-spacing enforcement — and the MPR panes
are true Cornerstone `VolumeViewport` reformats of a streaming volume loaded from the
actual slice pixels, not 2D rearrangements or static approximations. Projections are
computed over real voxel slabs (MIP/MinIP/AvgIP), and the UI cross-checks them with an
independent CPU implementation (`computeProjection`) against the same volume data.
This auditor reproduced, on the audited dist: MPR ready with crosshair exactly at the
sphere centre (0,0,0); axial 13/24, coronal/sagittal 33/64; MIP 100.0 HU, MinIP
−1024.0 HU, AvgIP −40.5 HU on the full 24 mm slab (B-11 fixed); 3D drag-rotate
changes the rendered pixels; all five bad-geometry series refused with explicit codes.

**The approximations and limits are these (all verified by this auditor):**
1. **Reformats are world-axial/coronal/sagittal only.** A uniformly tilted
   (gantry-tilt / oblique) acquisition passes validation and is reformatted to
   world axes with plain anatomical labels and **no indication** the acquisition
   was tilted (finding A3-06, P2).
2. **Projections are nearest-plane-centre slab inclusions** (a plane is in the slab
   iff its centre falls inside [start, end]); there is no partial-voxel weighting.
   At 1 mm spacing this is exact for the phantom; at anisotropic/clinical spacing
   the slab edge behaviour is untested.
3. **The UI cross-check is circular** (it verifies Cornerstone's blend output with
   the same `computeProjection` the unit tests assert) and is **skipped entirely
   for volumes >1M voxels** — i.e. for every clinical-size volume (finding A3-08,
   P2; A3-04, P3).
4. **Segmentation is a voxel mask on the axial stack only** (no MPR overlay);
   **registration is a first-3-landmark basis fit, not Kabsch/SVD**; **fusion is a
   nearest-neighbour single-slice red/grey overlay** with a fixed WW 400 / WL 40.
   All three are honestly labelled in the UI as visual aids / rigid-only, and the
   numbers check out on the phantoms — but none of them is a clinical-grade
   implementation, and none claims to be.
5. **CPR (curved planar reconstruction) does not exist** — no code, no UI, no
   claim. Correctly absent.

## 1. Volume construction — code inspection (`lib/volume.ts`, 572 lines)

`validateSeriesGeometry` (check order deterministic, first failure wins):
too-few (<2) → missing-geometry (uncalibrated slice) → inconsistent-dimensions
(incl. pixelData length) → inconsistent-orientation (IOP diff > 1e-3) →
inconsistent-pixel-spacing (> 1e-3 mm) → duplicate-slice (spacing ≤ 1e-3 mm) →
slice-gap (spacing ≥ 1.5× median) → non-uniform-spacing (> 0.01 mm from median) →
inconsistent-rescale (slope/intercept must agree when present on all slices).
On failure it returns `{ok:false, errorCode, message}` with the code embedded in the
message; `buildVolume` throws an Error carrying `.code`. The caller (`MprView`)
surfaces the code in a refusal banner and builds **no** volume.

Coordinate conventions (verified against the code and the phantom):
- Origin = IPP of the lowest slice; row direction X, column direction Y from IOP;
  slice normal N = X×Y; voxel (k,r,c) centre at
  `origin + c·colSpacing·X + r·rowSpacing·Y + k·sliceSpacing·N`.
- Pixel data supplied to the volume **must already be rescaled** (HU); `volume.ts`
  never applies rescale — no double-rescale path (cf. the Milestone C defect).
- `volumeCoordinates` returns null outside the volume (no clamping, no invented
  coordinate); `sampleMprPoint` maps a patient point to (row, col, planeIndex)
  with the plane index the **nearest** index (`Math.round`).
- `computeProjection` collapses one axis over a slab: an index is included iff its
  centre falls inside [slabStart, slabEnd] inclusive; MIP = max, MinIP = min,
  AvgIP = arithmetic mean. Empty slab / reversed bounds / unknown mode throw
  `RangeError`. **Note:** `computeProjection` uses `collapsedBaseMm =
  dot(origin, axis)` — an absolute patient-space scale shared with
  `slabBoundsForPlane` in `mpr.ts`; the two modules agree by construction, and
  the UI cross-check exercises that agreement (see §5).

What the validator does **not** check (verified by reading): gantry tilt (a uniform
tilt passes — see §6); SliceThickness (parsed but stored as `sliceThickness: null`
— the field is never populated from the files, so thickness plays no role in
reconstruction); Frame of Reference (not a volume-construction input — FoR is
checked only at registration/comparison time); overlapping (non-duplicate but
sub-spacing) slices below the 1e-3 mm duplicate threshold are treated as distinct
only if spacing > 1e-3 mm — a 0.5 mm-spaced stack with 1 mm nominal spacing would
be refused as non-uniform, which is the safe direction.

## 2. Independent ground-truth verification (Python, no viewer code)

Command (auditor): `datasets/.venv/bin/python datasets/validate_volume.py` →
**36/36 PASS** (reproduced). The validator reads the real DICOM files with
pydicom/numpy and asserts, against `datasets/ground-truth.json`:
- 24 slices, 64×64, 1.0 mm spacing, z = −12…+11 mm; sphere 4169 voxels at 100 HU
  on −1024 background (voxel-centre rule `(r−32)² + (c−32)² + z² ≤ 100`);
- MIP / MinIP / AvgIP over the full slab vs analytic values (AvgIP ±0.5 HU);
- shifted phantom: same 4169 voxels, centre at patient (5.0, −2.0, 3.0) mm;
- all five bad-geometry sets carry exactly the defect claimed
  (bad-spacing: spacings [1.0, 1.2, 1.0, 1.0] → non-uniform-spacing;
  bad-gap: [1.0, 1.0, 2.0, 1.0] → slice-gap; bad-iop: slice 4 rotated IOP →
  inconsistent-orientation; bad-duplicate: two slices at z = 2.0 →
  duplicate-slice; bad-missing: slice 2 lacks IOP → missing-geometry).

## 3. MPR in the browser — reproduced on the audited dist

Harness re-run by this auditor: `node tests/headless/milestone-d-probe.mjs` →
**19/19 PASS** (full output in the run log; key lines):
- D2a MPR `phase=ready` (SwiftShader exposes WebGL2 headless); crosshair
  `x=0.0, y=0.0, z=0.0 mm (LPS)`; axial `Plane 13 / 24`; three MPR canvases.
- D4 axial pane labelled `MIP — 10 mm slab`; cross-check
  `MIP @ crosshair = 100.0 HU (slab −5.0–5.0 mm, 11 planes)`.
- D3 click in coronal moves the shared point (z 0 → 6.8, axial plane 13 → 20);
  drag right raises x (6.4 → 13.5).
- D5 3D slot opens, preset `CT-Bone`; hiding 3D keeps the plane (20 → 20).
- D2b bad-gap refused: `MPR refused (slice-gap): [slice-gap]
  validateSeriesGeometry: slice spacing 2.0000 mm is >= 1.5x the median spacing
  1.0000 mm (missing slice)`; stack mode kept.
- D2c MPR button disabled for a single-slice series. Zero page/console errors.

W3's own probe (v2/v3, port 4199) additionally verified on this dist:
- **B-11 (AvgIP) CONFIRMED-FIXED:** axial AvgIP, 24 mm slab →
  `AVGIP @ crosshair = -40.5 HU (slab −12.0–12.0 mm, 24 planes)` — exact against
  the analytic −40.5 HU. MinIP full slab → `MINIP @ crosshair = -1024.0 HU`;
  MIP full slab → `MIP @ crosshair = 100.0 HU`.
- **All five bad-geometry series refused in the UI** (fresh page each):
  `MPR refused (non-uniform-spacing)`, `(slice-gap)`, `(inconsistent-orientation)`,
  `(duplicate-slice)`, `(missing-geometry)` — each with the volume.ts code.
- **Reversed-order import** (24 files fed in reverse) still yields Slice 1/24
  and a valid MPR — slice ordering is by computed position, not file order.
- **3D drag-rotate changes pixels:** screenshot bytes 248,618 → 248,954 after a
  60 px drag on the 3D viewport (v2); 3D preset selector present (`CT-Bone`).

## 4. Crosshair sync accuracy

D-probe click/drag figures (above) are consistent with the pane geometry: a 30 px
click diagonally off the crosshair lines moved the shared point by (+6.4, 0, +6.8)
mm and the axial plane 13 → 20 (7 mm ≈ 7 planes at 1 mm spacing — exact within
the 0.4 mm click quantisation). The readout is taken from the tool's own
`CORNERSTONE_TOOLS_CROSSHAIR_TOOL_CENTER_CHANGED` event (the Milestone D fix for
the stale-readout defect); this auditor observed the readout update on click and
drag in the D-probe run. **Limitation:** sync accuracy was verified only on the
1 mm isotropic phantom. Anisotropic volumes (e.g. 0.5×0.5×3 mm) have no dataset
and no headless check; `sampleMprPoint` uses nearest-index rounding, so the
crosshair can sit up to half a plane-spacing from the clicked point in the
through-plane direction by design — acceptable, but unmeasured at clinical
spacing. No measurement tools exist on MPR planes (documented; the stack tools
are not wired to volume viewports).

## 5. Slab thickness accuracy and intensity preservation

- Slab bounds: `slabBoundsForPlane` centres the slab on the crosshair, clamps the
  thickness with `clampSlabThickness` to [0.05, `planeExtentMm`], and widens the
  slab just enough to include the nearest plane centre so a projection is never
  over an empty slab. `planeExtentMm` is n·spacing (B-11 fix) — the full-slab
  AvgIP now includes the z = −12 mm edge slice: 24 planes, −40.5 HU exact.
- Intensity preservation: MIP/MinIP/AvgIP at the crosshair match the analytic
  values exactly (100 / −1024 / −40.5 HU) on the full slab, and MIP 100.0 HU on
  the 10 mm slab — within the declared ±0.5 HU tolerance with zero error observed.
- **Caveat (finding A3-08):** the UI cross-check line is computed by the same
  `computeProjection` the unit tests assert. The independent Python validator
  confirms the same numbers from the DICOM files, but no automated check
  compares the UI line to the Python values.
- **Caveat (finding A3-04):** the cross-check is skipped for volumes
  > 1,000,000 voxels (`PROJECTION_CHECK_MAX_VOXELS` in `MprView.tsx`), showing
  `Check skipped: volume too large for a CPU cross-check.` A 512×512×300
  clinical volume (78M voxels) therefore never gets an in-UI numeric check of
  its projections; the displayed values are Cornerstone blend-mode outputs only.

## 6. Tilted / oblique / irregular geometry — new reproduction (A3-06)

W3 generated a tilted series from the volume phantom (own fixture,
`~/workspace/.verify-tmp/w3/tilted/`, 24 files): uniform IOP rotated 20° about
the row axis (row [1,0,0], col [0, cos20°, sin20°]), IPPs recomputed so slice
positions along the tilted normal stay uniform at 1.0 mm. The series is
geometrically self-consistent — only the acquisition plane is tilted (gantry
tilt). Observed on the audited dist (probe v7): imports as Slice 1/24; MPR
`phase=ready`; **no tilt/oblique/gantry warning anywhere in the UI** (the only
"tilt" string present was the imported file name `TILT-0001.dcm` — an earlier
probe note mistaking it for a warning is corrected here); the axial pane is
labelled with plain anatomical markers (`Axial | Native slice | Plane 13 / 24 |
A | P | R | L`) as if the acquisition were axial. Code confirms the gap:
`MprView.tsx`, `mpr.ts`, and `volume.ts` contain zero occurrences of
tilt/oblique/warning logic — the only mention is the `mpr.ts` comment that
"oblique-acquisition reformats are out of scope". The reformats themselves are
true world-space reformats of the volume (not a wrong image), but a tilted
acquisition is silently presented with axial labels. **Finding A3-06 (P2).**

Also verified by code inspection (no dataset exists to execute them, so these
are recorded as NOT_VERIFIED, not as pass/fail):
- **Gantry tilt as encoded in DICOM** (no distinct tag is read; tilt is only
  visible as a non-axial IOP, which the code does not test for).
- **Non-parallel slices / mixed acquisitions:** any IOP inconsistency is refused
  (`inconsistent-orientation`), which is the safe behaviour — but a *uniformly*
  mixed acquisition (e.g. two different tilts in one series) is refused only if
  the IOPs differ; a series whose slices share one tilted IOP passes.
- **Irregular spacing:** refused (`non-uniform-spacing` / `slice-gap`) — verified
  on the bad-geometry sets.
- **Missing/duplicate slices:** refused — verified on the bad-geometry sets.
- **Anisotropic volumes:** accepted when uniform (PixelSpacing per-slice
  consistency is checked, anisotropy itself is not refused); MPR plane counts
  use per-axis spacing, but no anisotropic dataset exists and no headless check
  measures crosshair/slab accuracy on one.
- **Enhanced multiframe:** local import shows frame 1 only with an explicit UI
  note (verified in probe v1: `Multiframe note: a multiframe DICOM file shows
  its first frame only…`); a multiframe series can therefore never form a
  volume — the MPR button is disabled for the single imported image. Correctly
  refused-by-design, not silently approximated. See also AUD-09 re-check (§8).

## 7. Segmentation, registration, fusion

Reproduced on the audited dist (`milestone-e-check.mjs` re-run by this auditor →
**34/34 PASS**):
- Threshold 0–200 HU → **4169 voxels, 4169.0 mm³, mean 100.0 HU, min/max
  100/100** (ground truth 4169). Region grow from the centre slice → 4169
  voxels. Brush radius 3 mm → 27 voxels (analytic 29, tolerance 27–32) with
  erase + undo. All persist across reload; JSON export carries the RLE mask
  (4169 ones) and the registration transform.
- Registration (original → shifted, 3 landmark pairs) → translation
  **(5.0, −2.0, 3.0) mm exact, RMS 0.32 mm** (tolerance ±1.0 mm/component,
  RMS ≤ 1.0 mm). <3 pairs → explicit error, no transform. FoR: NOT matched
  (original phantom has no FoR UID — kept as-is by coordinator decision);
  the panel shows the explicit warning.
- Fusion view renders (canvas present); it is a nearest-neighbour resample of
  the moving volume onto one fixed axial slice, red over grey, fixed
  WW 400 / WL 40, blend slider — labelled "Visual aid only, not diagnostic"
  in the component.

Code-level findings (all inspected, not silently assumed):
- **Segmentation is a voxel mask over the validated volume**
  (`thresholdSegment`, `regionGrow` 6-connected flood fill, `brushStroke`
  returns a new mask, `segmentStats` returns null mean/min/max/stddev for an
  empty mask — never fake zeros). The overlay is one SVG rect per mask run on
  the **stack viewport only**; there is **no overlay on MPR planes**
  (documented limitation). Label-map interpolation is therefore nearest-voxel
  by construction (rects aligned to pixel boundaries through `toCanvas`); no
  smoothing/interpolation is applied or claimed — correct for a label map.
- **Registration is rigid-only, first-3-landmark orthonormal-basis fit, NOT
  Kabsch/SVD** (stated in `registration.ts` header). For exact rigid data the
  two agree (verified: (5.0, −2.0, 3.0) exact). For noisy/over-determined data
  the basis honours the first three landmarks exactly and the residual is
  carried by the remaining pairs — the reported RMS is therefore not a
  least-squares residual, and no test covers the noisy case (finding A3-09,
  P3, in audit/38).
- **Segmentation references:** segments are stored per study UID with series
  UID + rows/columns/slices + RLE mask; a segment built from one series is not
  silently applied to another series (the panel builds from the active
  series' volume). Cross-study registration is stored under its **source**
  study UID; the target study's record does not carry it (documented).
- **Unsupported geometry in segmentation/registration:** segmentation refuses
  series with <2 slices (`Segmentation needs a series with at least 2 slices
  in the active viewport`); registration refuses <3 pairs and collinear
  first-3 triples with explicit errors and clears any stale transform.
- **DICOM SEG export does not exist** (deliberate; JSON is the export) — see
  audit/34 for the export verdict.

## 8. Prior findings in scope — re-check verdicts

| Finding | Verdict | W3 evidence |
|---|---|---|
| B-11 AvgIP slab off-by-one | **CONFIRMED-FIXED** | Full-slab AvgIP −40.5 HU exact (24 planes, slab −12.0–12.0 mm), MinIP −1024.0, MIP 100.0 (probes v2/v3); Python validator 36/36; `planeExtentMm` = n·spacing in code. |
| AUD-09 multiframe | **PARTIAL** (disclosed, not implemented) | Local import of `synthetic-multiframe/MF-0001.dcm` shows the explicit note `Multiframe note: a multiframe DICOM file shows its first frame only — later frames are not supported yet.` (probe v1). Frames 2..N remain unreachable; the note is unconditional static text next to the import controls (shown even for single-frame imports), and the code comment claiming "ParsedDicom carries no frame count today" is stale — `dicom.ts` now parses `numberOfFrames`. |
| B-02 merge | **CONFIRMED-FIXED** | Second import preserves the first study (2 study cards; viewport stays on the current study) — probes v2/v3/v5. |
| B-15 LRU/cache budget | **CONFIRMED-FIXED** | Cache-eviction harness re-run 7/7: eviction at slice 258, plateau exactly 512.0 MB / 256 images, viewport still renders; first image counted at import (1 image right after a 200-slice import). See audit/39 §E. |
| PERF-004 prefetch | **PARTIAL** | Cache is cumulative/tracked: 7 images at slice 100 on the 1→50→100 path (auditor previously measured 8; W3 measured 7), 10 images at slice 180, 4 images shortly after a 200-slice import. Prefetch still loads slices the user never views; the harm is now bounded by the proven 512 MB eviction and the count is honestly labelled "(tracked this session)". |
| PERF-006 heap growth | **NOT_REPRODUCIBLE** (at this scale) | 5 open/close cycles on the 24-slice volume phantom: heap 24.0 → 25.3 MB (Δ +1.2 MB, no forced GC). The auditor's 30.5 → 58.3 MB over 10 cycles was not reproduced; the growth observed is within deferred-GC noise. A leak is neither confirmed nor excluded — a forced-GC measurement is still missing. |

## 9. Findings (new — see audit/findings/w3.csv)

| ID | Sev | Finding |
|---|---|---|
| A3-06 | P2 | Uniformly tilted/oblique acquisition passes validation and is reformatted to world axes with plain anatomical labels and no warning (reproduced with a generated 20°-tilt series). |
| A3-08 | P2 | UI projection cross-check is circular (same `computeProjection` as the unit tests) and never compared against the independent Python validator values. |
| A3-04 | P3 | Projection cross-check skipped for volumes >1M voxels, so clinical-size volumes never get an in-UI numeric check of MIP/MinIP/AvgIP. |
| A3-09 | P3 | No noisy/over-determined landmark test for registration (see audit/38 §5). |

## 10. Not verified (and why)

- **GPU-machine render** of MPR/3D: headless SwiftShader only; the WebGL gate
  (`webgl-unavailable` phase) is implemented but never observed firing.
- **Real clinical series:** all volumes are the 24-slice 64×64 phantom (or the
  200-slice 64×64 large series); a 512×512×300 series was never loaded —
  volume-load time, memory, and the >1M-voxel cross-check skip are unmeasured
  at that scale.
- **Anisotropic clinical volumes, enhanced multiframe volumes, non-parallel
  slices, mixed acquisitions:** no datasets exist; refusal behaviour for the
  inconsistent cases is verified, but the uniformly-tilted case (A3-06) shows
  the validator's blind spot.
- **3D preset correctness beyond presence:** presets (CT-Bone etc.) are
  Cornerstone built-ins; drag-rotate was verified by pixel change, but no
  transfer-function ground truth exists.
- **CPR:** correctly absent; nothing to verify.
