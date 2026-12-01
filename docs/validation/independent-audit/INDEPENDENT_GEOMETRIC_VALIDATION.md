# Independent Geometric Validation — Workstream B Audit

**Auditor:** independent subagent (did not build the viewer).
**Date:** 2026-12-01. **Project:** VIARA Imaging Workstation.
**Scope:** measurement geometry, orientation / left-right, MPR + volume
(workstream B, items 2, 4, 5). Pixel decoding, ROI statistics, rescale and
import robustness are in `INDEPENDENT_DICOM_VALIDATION.md`.
**Build audited:** the shipped verification-ZIP v6 production dist,
`apps/viewer/dist/` — bundle `dist/assets/index-DsypEMLi.js`,
md5 `2b25a8e5181ac78b2b3aa70988f3bc05`, verified identical to the recorded v6
bundle hash. The app was **not rebuilt** for this audit. Served over HTTP
(`python3 -m http.server`, ports 4173/4191), never `file://`.
**Browser:** headless Chromium (Chrome for Testing, `~/.cache/ms-playwright/chromium-1255`),
SwiftShader software WebGL, viewport 1400×900. No GPU in this VM.

**Overall geometric verdict: CONDITIONAL — two HIGH findings block release.**
The core measurement engine is verified correct: distance 50.0 mm, angle
90.0°, oblique distance 40.0 mm, ROI areas, MPR crosshair at the sphere
centre (0,0,0), MIP/MinIP values, and all 9 volume-refusal codes are
exact. But the Flip H / Flip V / Rotate ±90° toolbar buttons do nothing
visually (GEO-01, GEO-02), and the maximum-slab AvgIP is wrong by 42.8 HU
because the slab extent is defined centre-to-centre (GEO-04).

## 0. Method and independence

- Claims read first (`PROJECT_EXECUTION_STATE.md`,
  `docs/validation/evidence-register.md`, `datasets/ground-truth.json`,
  `artifacts/validation/milestone-d-tolerances.md`,
  `milestone-e-tolerances.md`, `milestone-c-tolerances.md`).
- **Nothing taken on trust.** Geometry was recomputed from the DICOM tags
  with the auditor's own pydicom script (82/82 checks, see the DICOM
  validation doc §3), and every browser value was produced by driving the
  real UI headlessly (real mouse clicks/drags, real tool buttons) and
  reading the app's own readouts, then comparing against that ground truth.
- The project's validators and harnesses were read for UI patterns only
  and were **not** executed or used as evidence.
- `references/VIARA-RCMS/` was not read, run, built or imported.
- No source file was fixed or edited. All audit artefacts are new files.

## 1. Declared tolerances (written BEFORE any check ran)

| Quantity | Expected | Tolerance |
|---|---|---|
| Distance (main phantom A–B) | 50.0 mm | ±max(0.5 mm, 1%) |
| Angle at A | 90.0° | ±0.5° |
| Distance (oblique D–E) | 40.0 mm | ±max(0.5 mm, 1%) |
| ROI areas (browser) | ellipse 201.062 mm²; rect 1024 mm² | ellipse ±2%, rect ±1% |
| MPR crosshair at sphere centre | (0.0, 0.0, 0.0) mm | exact as displayed (0.1 mm readout) |
| MPR plane indices at centre | axial 13/24, coronal 33/64, sagittal 33/64 | exact |
| MIP / MinIP at crosshair | MIP 100 HU; MinIP −1024 HU (full slab) | exact (±0 HU) |
| AvgIP at crosshair | 10 mm slab: 100 HU; full slab: −40.5 HU | ±0.5 HU |
| Slab label | "MIP — 10 mm slab" etc., matching the selected mode + thickness | exact text |
| Volume-refusal codes | the 9 documented exact strings | exact string match in the refusal banner |
| Flip / rotate | displayed image mirrors / rotates; marker clusters move; orientation labels update | pixel-level (screenshot diff + cluster positions) |

## 2. Auditor's scripts (new files, clearly named)

Same scripts as the DICOM validation doc §2 (shared audit). The browser
scripts relevant here are `tests/headless/independent-audit/audit_browser.mjs`
(parts 1), `audit_browser2.mjs` (part 2 corrections),
`audit_browser3.mjs` (part 3), `audit_flip_probe.mjs` (camera-state
readback), `audit_flip_control.mjs` (Invert re-render control),
`audit_final_probes.mjs` (Flip H + Point-click mapping consistency), plus
`map_bright.py` (screenshot cluster analysis) and `audit_decode.py`
(pydicom ground truth). Run logs: `artifacts/validation/independent-audit/`
(`audit-browser{,2,3}-results.json`, `audit-*.png`, `audit-refusal-*.png`,
`audit-mpr-3d.png`).

## 3. Verified measurements (browser, real clicks)

| Check | App displayed | Expected | Verdict |
|---|---|---|---|
| Stack order, shuffled import | frame 3 is the z=0 marker slice (triplet found at scale 2.421) | geometry sort, not filename/input order | PASS |
| Distance A→B (2 clicks on markers) | **50.0 mm** | 50.0 ±0.5 | PASS |
| Angle at A, arms to B and C (3 clicks) | **90.0°** | 90.0 ±0.5 | PASS |
| Oblique distance D→E (2 clicks) | **40.0 mm** | 40.0 ±0.5 | PASS (after harness fix, see §7) |
| ROI ellipse area (inscribed r=16) | 202.2 mm² | 201.062 ±2% | PASS |
| ROI rect area (full block) | 1029.7 mm² | 1024 ±1% | PASS |
| Axial IOP markers | A / P / R / L (top/bottom/left/right) | A/P/R/L for IOP [1,0,0,0,1,0] | PASS |
| MPR phase | ready (SwiftShader exposes WebGL2) | ready or explicit WebGL gate | PASS |
| MPR crosshair | x=0.0, y=0.0, z=0.0 mm (LPS) | (0,0,0) | PASS |
| MPR planes at centre | axial Plane 13 / 24; coronal 33 / 64; sagittal 33 / 64 | 13/24, 33/64, 33/64 | PASS |
| MIP 10 mm slab | label "MIP — 10 mm slab"; cross-check 100.0 HU (slab −5.0–5.0, 11 planes) | 100 | PASS |
| MIP 2 mm slab | cross-check 100.0 HU (slab −1.0–1.0, 3 planes) | 100 | PASS |
| MinIP 24 mm slab | label "MinIP — 24 mm slab"; cross-check −1024.0 HU | −1024 | PASS |
| AvgIP 10 mm slab | cross-check 100.0 HU (slab −5.0–5.0, 11 planes) | 100 | PASS |
| Slab 2 mm label | "AvgIP — 2 mm slab" | exact | PASS |
| 3D slot | opens, preset selector present (CT-Bone) | present | PASS |
| Back to stack view | stack view restored, Slice 1 / 24 | restored | PASS |

Pydicom recomputation (own script, `audit_decode.py`): distance A–B
50.0000 mm, angle 90.0000°, oblique distance 40.0000 mm — all exact.

## 4. Volume-refusal codes — all 9 verified in the browser

Each series was imported and the MPR button clicked; the refusal banner
was read verbatim. The stack view was retained in every case
(`.viewport-grid` present).

| Series | Documented code | Banner actually shown | Verdict |
|---|---|---|---|
| bad-spacing | `non-uniform-spacing` | `[non-uniform-spacing] validateSeriesGeometry: slice spacing 1.2000 mm differs from the median spacing 1.0000 mm by more than 0.01 mm` | PASS |
| bad-gap | `slice-gap` | `[slice-gap] validateSeriesGeometry: slice spacing 2.0000 mm is >= 1.5x the median spacing 1.0000 mm (missing slice)` | PASS |
| bad-iop | `inconsistent-orientation` | `[inconsistent-orientation] validateSeriesGeometry: slice 4 ImageOrientationPatient differs from slice 0 by more than 0.001` | PASS |
| bad-duplicate | `duplicate-slice` | `[duplicate-slice] validateSeriesGeometry: two slices share a position (spacing 0.000000 mm <= 0.001 mm)` | PASS |
| bad-missing | `missing-geometry` | `[missing-geometry] validateSeriesGeometry: slice 4 has no usable geometry (geometry is null)` | PASS |
| bad-dims (auditor-generated: one 32×32 slice) | `inconsistent-dimensions` | `[inconsistent-dimensions] validateSeriesGeometry: slice 4 is 32x32, expected 64x64` | PASS |
| bad-spacing2 (auditor-generated: one slice 2.0 mm) | `inconsistent-pixel-spacing` | `[inconsistent-pixel-spacing] validateSeriesGeometry: slice 4 PixelSpacing [2, 2] differs from slice 0 [1, 1] by more than 0.001 mm` | PASS |
| bad-rescale (auditor-generated: one slice slope 2) | `inconsistent-rescale` | `[inconsistent-rescale] validateSeriesGeometry: RescaleSlope differs between slices` | PASS |
| single-slice series | `too-few-slices` | MPR toolbar button **disabled** (no refusal banner is reachable; the gate is the disabled button) | PASS (by design) |

Screenshots: `artifacts/validation/independent-audit/audit-refusal-*.png`.

## 5. Findings

### GEO-01 — Flip H / Flip V buttons change camera state but the displayed image does not change

- **Severity:** HIGH
- **Affected feature:** 2D stack viewport presentation (flip horizontal / vertical)
- **Affected implementation files:**
  `apps/viewer/src/components/Viewport.tsx:592-605` (flip handlers:
  `vp.setCamera({ ...cam, flipHorizontal: !cam.flipHorizontal })` +
  `vp.render()`); `apps/viewer/src/App.tsx:2708-2711` (dispatches
  `viara:flipH` / `viara:flipV` window events).
- **Reproduction steps:** (1) Serve the dist, open headless Chromium.
  (2) Import the 5-slice main phantom, go to frame 3 (marker slice).
  (3) Screenshot the viewport; click **Flip H**; wait 800 ms; screenshot
  again. (4) Repeat for **Flip V**. (5) Control: click **Invert** and
  screenshot.
- **Actual result:** After Flip H, the camera reports
  `flipHorizontal: true` (read via the app's own debug handle
  `window.__viaraRenderingEngine`), but the screenshot is **pixel-identical
  to baseline: 0 changed pixels, max abs diff 0** (824×620 element
  screenshot; marker clusters at exactly (533.6,310.6), (291.6,189.6),
  (291.6,310.6) before and after). After Flip V the camera reports
  `flipVertical: true` (and `rotation: 180`) with the same 0-pixel change.
  Forcing further render cycles (toggling Invert on/off while flipped)
  still leaves the image unflipped: flip+invert is pixel-identical to
  invert-only. The Invert control changes **384,360 px**, proving the
  screenshot path and the render pipeline do reflect re-renders — this is
  not a stale-screenshot artefact.
- **Expected result:** The displayed image mirrors horizontally (Flip H)
  / vertically (Flip V): marker A and B swap sides (Flip H); C moves to
  the opposite side.
- **Evidence:** `artifacts/validation/independent-audit/audit_flip_probe.mjs`
  (camera readback + screenshots); `audit_flip_control.mjs` (Invert
  control: 384,360 px vs 0 px); `audit-browser2-results.json` (GEO-05c);
  `audit-browser3-results.json` (GEO-05d); pixel diff computed with PIL
  on `/tmp/viara-audit3-*/p3-base.png` vs `p3-flipH.png` vs `p3-rot90.png`
  (0 changed pixels) and `/tmp/viara-audit4-*/c-*.png`.
- **Clinical or operational impact:** The flip controls are dead. A user
  who flips an image to match a hanging convention, or to compare with a
  prior, sees no change and may conclude the image is already in the
  desired orientation. No wrong measurement results from this alone: a
  follow-up probe (Flip H, then a Point click exactly on marker C's
  displayed spot) stored point (row 77.79, col 77.79) — the visually
  correct pixel — so click mapping stays display-consistent; the defect
  is confined to presentation.
- **Required remediation:** Establish why the camera flip flags are not
  honoured by the StackViewport render path in Cornerstone 3D 5.24.0 in
  this build (check `setViewPresentation({ flipHorizontal })` /
  `setViewPresentation({ flipVertical })` as the working path, whether a
  `resetCamera`/re-fit restores the old camera, and whether the VTK
  mapper needs an explicit re-render); add a headless pixel-diff
  regression test for flip (and rotate) — a camera-state assertion alone
  is insufficient, as this defect proves (state said flipped, pixels did
  not move). Until fixed, remove or disable the buttons rather than
  shipping dead controls.
- **Release-blocking:** yes

### GEO-02 — Rotate +90° / −90° buttons do nothing at all

- **Severity:** HIGH
- **Affected feature:** 2D stack viewport presentation (rotate)
- **Affected implementation files:**
  `apps/viewer/src/components/Viewport.tsx:585-591` (rotate handler:
  `vp.setCamera({ ...cam, rotation: (cam.rotation ?? 0) + degrees })`);
  `apps/viewer/src/App.tsx:2703-2707` (dispatches `viara:rotate:` with
  `detail: degrees`).
- **Reproduction steps:** As GEO-01, but click **⟳ 90°** / **⟲ 90°** and
  read the camera + screenshot.
- **Actual result:** After Rotate +90°, the camera reports `rotation: 0`
  (unchanged) and the screenshot is pixel-identical to baseline (0 changed
  pixels). After Rotate −90° (fresh page), the camera reports
  `rotation: 0` and the screenshot is unchanged; in one sequence the
  Rotate −90° click also **cleared a previously set flipV state**
  (`flipVertical: true, rotation: 180` → `flipVertical: false,
  rotation: 0`), i.e. the rotate handler resets presentation state
  instead of adding a rotation.
- **Expected result:** The image rotates 90° (marker row becomes a
  column) and the camera rotation reads ±90°.
- **Evidence:** Same probe/control files as GEO-01
  (`audit_flip_probe.mjs`, `audit_flip_control.mjs`,
  `audit-browser2-results.json` GEO-06/GEO-06c,
  `audit-browser3-results.json` GEO-06d).
- **Clinical or operational impact:** Same class as GEO-01: a dead
  orientation control. Additionally the state-clearing side effect means
  a rotate click can silently undo a flip.
- **Required remediation:** The file's own resize code
  (`Viewport.tsx:464-472`) treats rotation as view-presentation state
  (`viewport.getRotation?.()` / `viewport.setViewPresentation({ rotation })`),
  not as a camera property — the toolbar handler should use that path.
  Fix the handler to `setViewPresentation`, verify the camera readback
  and a pixel diff, and add the same pixel-diff regression test as GEO-01.
- **Release-blocking:** yes

### GEO-03 — Orientation markers are computed from IOP only and never track display transforms (latent)

- **Severity:** MEDIUM
- **Affected feature:** Orientation markers (A/P/R/L) on the stack viewport
- **Affected implementation files:**
  `apps/viewer/src/components/Viewport.tsx:285-287` (`markers =
  orientationMarkers(currentImage.imageOrientationPatient)`);
  `apps/viewer/src/lib/geometry.ts` (`orientationMarkers`,
  `labelForDirection`); `apps/viewer/src/components/Viewport.tsx:1227-1234`
  (marker rendering).
- **Reproduction steps:** Import the main phantom; read the four
  `.orientation-marker` texts (A/P/R/L); click Flip H / Rotate +90°; read
  them again.
- **Actual result:** Markers stay `A/P/R/L` after every flip/rotate click.
  This is currently *consistent with the display only because* GEO-01/GEO-02
  mean the display never moves. The moment flip/rotate are fixed, the
  labels will describe the pre-transform orientation while the image shows
  the transformed one — i.e. left/right will be swapped on screen with the
  labels claiming otherwise.
- **Expected result:** Markers are derived from the *displayed*
  orientation (IOP composed with the current flip/rotation presentation
  state), so the label on each screen edge always names the anatomy shown
  at that edge.
- **Evidence:** `audit-browser2-results.json` (GEO-05, GEO-06:
  before=A/P/R/L after=A/P/R/L); code read at the cited lines.
- **Clinical or operational impact:** Mislabelled left/right is a
  classic wrong-side error vector. Latent today, active the moment GEO-01
  / GEO-02 are fixed — so it must be fixed in the same change, not later.
- **Required remediation:** Compose the camera presentation state
  (flipHorizontal/flipVertical/rotation) into the marker computation, or
  recompute markers from the viewport's displayed view-up / view-right
  vectors; add a test that flips and then asserts the L/R labels swap.
- **Release-blocking:** yes (jointly with GEO-01/GEO-02 — fix together)

### GEO-04 — Full-slab AvgIP is wrong: the maximum slab is defined centre-to-centre, so the edge slice is dropped

- **Severity:** MEDIUM
- **Affected feature:** MPR projections (AvgIP), slab-thickness handling
- **Affected implementation files:**
  `apps/viewer/src/lib/mpr.ts:94-99` (`clampSlabThickness`),
  `mpr.ts:137-140` (`planeExtentMm` returns `(n − 1) * spacing`),
  `mpr.ts:182-218` (`slabBoundsForPlane`);
  `apps/viewer/src/components/MprView.tsx:677-678` (the display path
  applies the same clamp to `setSlabThickness`).
- **Reproduction steps:** (1) Import the 24-slice volume phantom, open
  MPR. (2) Select **AvgIP** on the axial pane, set slab thickness to
  **24 mm** (the full slice-centre range). (3) Read the cross-check line.
- **Actual result:** Cross-check reads `AVGIP @ crosshair = 2.3 HU
  (slab -11.5–11.5 mm, 23 planes)`. The requested 24 mm slab is clamped
  to the plane extent of 23 mm (centre-to-centre distance of the first
  and last slice), so the z = −12 mm edge slice is excluded. Analytic
  check of the app's own 23-plane slab: (21×100 + 2×(−1024))/23 = 2.26 HU
  ≈ 2.3 — the app's arithmetic is correct *for the slab it used*; the
  slab itself is wrong.
- **Expected result:** Per the pre-declared D1.3 tolerance
  (`artifacts/validation/milestone-d-tolerances.md`), AvgIP over the full
  slab [−12, +11] at the sphere centre is **−40.5 HU** ±0.5
  ((21×100 + 3×(−1024))/24). The UI must be able to request a slab that
  includes all 24 slice centres. Observed error: **+42.8 HU**.
- **Evidence:** `audit-browser3-results.json` (GEO-14b FAIL: 2.3 HU vs
  −40.5); the MinIP check on the same slab passed only because the edge
  slice is background at the centre column, which masks the dropped slice
  for MIP/MinIP; independent pydicom AvgIP over all 24 slices = −40.5000
  (`audit_decode.py`, DIC-05).
- **Clinical or operational impact:** A quantitative projection value
  shown in the UI is wrong by 42.8 HU at the maximum slab setting. AvgIP
  is used to estimate mean tissue density; a systematic edge-slice drop
  biases every full-slab average, and the bias grows as the slab
  approaches the volume extent. MIP/MinIP at the centre are unaffected in
  this phantom, but any statistic that averages over the slab is affected.
- **Required remediation:** Define the slab extent over voxel edges
  (`n * spacing`, or clamp to the full centre range [first, last] rather
  than (n−1)·spacing), so a requested thickness of the full centre range
  includes every slice; re-verify the D1.3 full-slab values (MIP 100,
  MinIP −1024, AvgIP −40.5) through the UI; add a regression test that
  sets the slab to the full extent and asserts 24 included planes.
- **Release-blocking:** yes

### GEO-05 — Oblique (45°) IOP orientation labels are an arbitrary dominant-axis tie-break

- **Severity:** LOW
- **Affected feature:** Orientation markers on oblique images
- **Affected implementation files:**
  `apps/viewer/src/lib/geometry.ts` (`labelForDirection` — picks the X
  axis on an exact |x| = |y| tie); `apps/viewer/src/components/Viewport.tsx:285-287`.
- **Reproduction steps:** Import `synthetic-ct-oblique/OBL-0001.dcm`
  (IOP [0.707, 0.707, 0, −0.707, 0.707, 0]); read the markers.
- **Actual result:** Markers read `L/R/R/L`. For this IOP both in-plane
  directions are exactly diagonal (45° between the L–R and A–P axes), so
  a single-letter label is inherently ambiguous; the code resolves the
  tie by preferring the X component, which is an arbitrary choice, not an
  anatomical fact.
- **Expected result:** Either no single-letter label for a diagonal
  direction (e.g. show the angle, or "oblique"), or a documented tie-break
  rule. At minimum the limitation should be recorded, since a user could
  read "L" as a confident anatomical statement.
- **Evidence:** `audit-browser-results.json` (GEO-07 NOTE: markers L/R/R/L);
  `labelForDirection` in `geometry.ts`.
- **Clinical or operational impact:** Low — oblique acquisitions are
  uncommon in this workflow, and the labels are at least self-consistent;
  but a confident-looking wrong label on a diagonal plane is misleading.
- **Required remediation:** When no axis dominates (e.g. the two largest
  components are within a small epsilon), render an oblique indicator
  instead of a single letter, or document the tie-break.
- **Release-blocking:** no

## 6. Harness errors found and corrected during this audit

Two part-1 FAILs were the auditor's own errors, not app defects; each was
re-run with a corrected probe and the corrected result is what is reported
above (see also the DICOM validation doc §7):

1. Oblique distance read 31.8 mm: the pair matcher kept the *last*
   matching bright pair — a junk bottom-band fragment — instead of D/E.
   Re-run with size-scored matching (part 2): D/E resolved at screen
   scale 3.216 px/col and the app reads **40.0 mm**.
2. MinIP / slab-label expectations: MinIP was checked against the full-slab
   value while the slab was 10 mm; the slab label is "AvgIP", not "AVGIP".
   Re-run with the projection selected before the slab input (part 3):
   MinIP **−1024.0 HU**, label **"AvgIP — 2 mm slab"**.

The flip/rotate failures were **not** harness errors: they survived a
camera-state readback, an Invert re-render control (384,360 px changed vs
0 px for flip), forced re-render cycles, and fresh-page re-runs.

## 7. NOT_VERIFIED

- **Real clinical DICOM / real multi-slice clinical series:** synthetic
  phantoms only; MPR/3D behaviour on a real series is unverified.
- **GPU-machine render:** headless SwiftShader only. The flip/rotate
  no-op should be re-confirmed on a real GPU machine; the Invert control
  makes a headless-only artefact unlikely, but the confirmation is still
  open.
- **Live PACS / DICOMweb volume loading:** no live PACS.
- **3D drag-rotate:** the 3D slot opens with a preset selector; dragging
  to rotate the 3D volume was not exercised.
- **MPR click/drag crosshair linking:** exercised by the Milestone D
  harness, not re-driven here (crosshair position and plane indices were
  verified at the centre only).
- **Segmentation / registration geometry:** out of scope for workstream B
  (Milestone E); the shifted-series ground truth was verified at the
  DICOM level only (origin delta (+5,−2,+3) mm, 4169 voxels).
- **Measurements on MPR planes:** not offered by the app in this
  milestone (stated in `MprView.tsx`); nothing to verify.
- **ADV-gap2 (2-slice series, z = 0 and 3 mm):** generated but not
  browser-tested.
- **Memory at scale, large-series performance, hanging-protocol geometry:**
  out of scope for workstream B.
