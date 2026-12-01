# 14 — Advanced Imaging Validation (W3, Phase 6)

**Workstream:** W3. **Auditor:** independent. **Audited dist:**
`apps/viewer/dist/assets/index-DpX6Fojy.js`, md5 `81e952c233c0cc0323137fa7de9a6034`
(verified unchanged before/after). **Date:** 2026-12-01.
**Scope:** Phase 6 advanced imaging — segmentation, registration, fusion, 3D volume
rendering (and CPR if present). Audit only; nothing was changed.

## 0. Verdict

Advanced imaging is **real but narrow, and honestly labelled**. Threshold and
region-growing segmentation recover the analytic ground truth exactly (4169
voxels); rigid registration recovers the known (+5.0, −2.0, +3.0) mm shift exactly
(RMS 0.32 mm); fusion renders as a red-over-grey single-slice overlay; 3D volume
rendering opens with presets and drag-rotate changes the image. Every one of these
is a genuine computation on the validated volume — none is a static picture or a
2D rearrangement. At the same time, each is the **simplest possible implementation
of its kind**: segmentation is a voxel mask with no interpolation or MPR overlay;
registration is a first-3-landmark fit, not a least-squares fit; fusion is
nearest-neighbour on one slice with a fixed window. The UI says so ("Visual aid
only, not diagnostic", "Rigid registration only — rotation + translation, no
deformable registration"). **CPR does not exist** — no code, no UI, no claim.

## 1. Segmentation

### What exists (inspected + reproduced)

- **Threshold** (`thresholdSegment`, `lib/segmentation.ts`): HU range → voxel
  mask over the validated volume. Reproduced headless (E-check re-run 34/34):
  0–200 HU → **4169 voxels, 4169.0 mm³, mean 100.0 HU, min/max 100/100** —
  exact against the analytic ground truth (4169 voxels, Python validator 36/36).
- **Region grow** (6-connected flood fill from the centre voxel of the active
  slice): reproduced → **4169 voxels**, identical to the threshold mask.
  Background seed correctly yields an empty segment (unit-tested; the E-check
  harness navigates to slice 13 first, which is documented behaviour, not a
  workaround — the panel states the seed is the active slice's centre voxel).
- **Brush / erase** with undo: reproduced → radius 3 mm paints **27 voxels**
  (analytic disc 29, tolerance 27–32 — the click lands on a fractional pixel);
  erase returns to empty; undo restores 27.
- **Stats:** per-segment voxel count, volume mm³, mean/min/max HU. Empty masks
  report null mean/min/max/stddev, never fake zeros (code + unit tests).
- **Persistence + export:** segments persist across reload (E-check E4; W3 probe
  v3 re-verified threshold persistence) and export as JSON with an RLE mask
  (`maskEncoding: 'rle'`, e.g. `0:10272,1:1,0:3838,…`; 4169 ones verified in
  the exported JSON by this auditor). DICOM SEG export does **not** exist
  (deliberate — see audit/34).

### What is approximate / limited (all verified)

- **Overlay only on the stack viewport** (axial slice = current frame). There is
  **no segment overlay on MPR planes** (documented in the E evidence note and in
  the code — `MprView` has no overlay path). A segment reviewed in MPR is
  invisible there.
- **Brush paints on the axial plane of the active slice only.**
- **Label-map interpolation:** the overlay is one SVG rect per mask run,
  positioned through `toCanvas`, so it follows zoom/pan/rotate/flip like the
  measurements. Interpolation is nearest-voxel by construction — no smoothing
  is applied or claimed. That is the correct choice for a label map; it is
  recorded here because the phase scope asks for it explicitly.
- **Segmentation references:** a segment record carries study UID, series UID,
  rows/columns/slices, method, thresholds, and the RLE mask; it is built from
  the active series' validated volume and is not silently applied to another
  series. A present-but-malformed segment field in a stored record is rejected,
  never silently dropped (unit-tested in `persistence-segments.test.ts`).
- **No intensity-based / AI segmentation** exists or is claimed.

## 2. Registration

### What exists (inspected + reproduced)

- **Rigid only** (translation + rotation). Reproduced headless: original →
  shifted series, 3 landmark pairs → translation **(5.0, −2.0, 3.0) mm exact,
  RMS 0.32 mm** (tolerances ±1.0 mm/component, RMS ≤ 1.0 mm).
- **Frame of Reference check:** automatic; the panel shows `Frame of Reference
  NOT matched — Frame of Reference missing on source` for the volume phantom
  (the original phantom carries no FoR UID — kept as-is by coordinator decision)
  and refuses to treat the pair as aligned. The matched path is unit-tested.
- **Failure modes are explicit:** <3 pairs → `computeRigidTransform: need at
  least 3 landmark pairs, got source=2, target=2`, no transform produced;
  collinear first-3 triples throw; a stale transform is cleared on error
  (code + E-check).
- **Persistence:** the registration (landmarks + transform + FoR) persists
  across reload under its **source** study UID and exports in JSON
  (translation `[5.012, −1.999, 3.000]` in the exported file — the persisted
  transform, which differs in the third decimal from the live (5.0, −2.0, 3.0)
  because the exported transform is the stored one recomputed from the
  persisted landmarks; both are within tolerance).

### What is approximate (verified)

- **First-3-landmark orthonormal-basis fit, NOT Kabsch/SVD least-squares**
  (`registration.ts` header states this). For exact rigid data the two agree
  (verified). For noisy or over-determined data the basis honours the first
  three landmarks exactly and the residual is carried by the remaining pairs,
  so the reported RMS is **not** a least-squares residual. No test covers the
  noisy case (finding A3-09, P3 — see audit/38 §5). The limitation is disclosed
  in the module header, the E evidence note, and the panel text ("Alignment is
  never assumed: check the Frame of Reference line below before trusting any
  transform").
- **Landmarks are clicked points only** — no automatic or intensity-based
  registration exists or is claimed.
- **No deformable registration** exists or is claimed.

## 3. Fusion

- **What it is:** `FusionView.tsx` — one axial slice of the fixed (target)
  volume in grey, the moving (source) volume resampled onto it through the
  rigid transform (nearest-neighbour, inverse mapping), tinted red, mixed by a
  blend slider. Reproduced headless: fusion canvas renders (E-check).
- **What it is not (stated in the component header and the UI):** a diagnostic
  fusion, a deformable registration, or a claim that the images are aligned.
  The FoR check in the registration panel is the authority on alignment.
- **Verified limitations:** nearest-neighbour resampling (no interpolation —
  correct for a visual aid, but blocky at high zoom); **fixed window WW 400 /
  WL 40** for both images regardless of modality or user windowing (so a lung
  or bone window in the main viewer does not carry into the fusion view);
  single axial slice only (no MPR fusion, no 3D fusion); the moving image
  outside the fixed slice's z-range simply does not appear.
- **Correctness check:** the inverse transform is applied as Rᵀ(p − t) with
  nearest-voxel sampling and explicit out-of-bounds → fixed grey (code
  inspection). No independent numeric ground truth for the fusion pixels
  exists in the suite — the E-check asserts only that the canvas renders.
  Finding A3-07 (P3): no pixel-level fusion ground-truth check.

## 4. 3D volume rendering

- **What it is:** a Cornerstone `VOLUME_3D` viewport on the same streaming
  volume as the MPR panes, with 4 presets (CT-Bone / CT-Soft-Tissue / CT-Lung /
  CT-MIP) and `TrackballRotateTool` drag-to-rotate, in its own tool group.
  Reproduced headless (D-probe): slot opens, preset `CT-Bone` present.
  Reproduced by W3 (probe v2): dragging 60 px in the 3D viewport changes the
  rendered pixels (screenshot 248,618 → 248,954 bytes; not identical).
- **Gate:** the 3D slot is constructed only when `getRenderingCapabilities().webgl
  === true && !getShouldUseCPURendering()`; otherwise the panel shows the
  explicit `MPR / 3D requires WebGL` state. The gate state was **never observed
  firing** (SwiftShader exposes WebGL2 in this VM) — implemented, not observed.
- **Limits:** presets are Cornerstone built-ins; no transfer-function ground
  truth exists in the suite, so preset correctness is "present and rendering",
  not "verified against a reference render". 3D rendering at clinical volume
  size, on a real GPU, and with large-series memory behaviour are NOT_VERIFIED.
  No clipping-plane UI, no 3D measurement, no 3D segmentation overlay exists
  (none claimed).

## 5. CPR and other advanced imaging

- **CPR (curved planar reconstruction):** does not exist — zero matches for
  `CPR|curved` in `apps/viewer/src/` (only the word "curved" nowhere; the
  architecture doc lists it out of scope). Correctly absent.
- **Vessel analysis / virtual endoscopy:** absent, correctly out of scope.
- **PET SUV quantification:** absent, correctly out of scope.
- **Mammography workflow:** absent, correctly out of scope.
- **AI-assisted segmentation/diagnosis:** absent, correctly out of scope.

## 6. Findings (new — see audit/findings/w3.csv)

| ID | Sev | Finding |
|---|---|---|
| A3-07 | P3 | Fusion has no pixel-level ground-truth check: the E-check asserts only that the fusion canvas renders; the resampling math (nearest-neighbour, fixed WW 400/WL 40) is verified by code reading only. |
| A3-09 | P3 | No noisy/over-determined landmark test for registration (see audit/38 §5). |

## 7. Not verified (and why)

- GPU-machine 3D render; 3D on a real clinical series; 3D memory at scale.
- Segmentation/registration on a real multi-slice clinical series (phantom only:
  24 slices, 64×64).
- Fusion pixel accuracy against an independent resampling implementation.
- The WebGL-gate state in a truly WebGL-less browser.
- Registration with >3 landmarks on noisy data (no dataset; the fit's
  non-least-squares behaviour is untested — A3-09).
