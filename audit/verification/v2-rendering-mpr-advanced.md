# Phase 22 Verification — Workstream V2: Rendering / MPR / Advanced Features

**Verifier role:** independent verification only. I did not build this code, did not perform
the original audit, and did not implement any remediation. Every number below was
re-executed by me from scratch on the exact dist named below; nothing is taken on trust
from a prior report.

**Date:** 1 December 2026 (EET)
**Project home:** `~/workspace/VIARA-Imaging-Workstation/`

## 0. Dist identity — verified FIRST, before anything else

| File | Expected md5 | Observed md5 |
|---|---|---|
| `apps/viewer/dist/assets/index-CcSV-hHD.js` | `9e5b252fa7f0212a7f2cf33402992e58` | `9e5b252fa7f0212a7f2cf33402992e58` ✓ |
| `apps/viewer/dist/assets/index-C-u6QcJy.css` | `880f93baef5d295fca3f0b2bab5cce46` | `880f93baef5d295fca3f0b2bab5cce46` ✓ |

md5 re-checked at the end of the work as well — unchanged. All verification below ran
against this exact build. Headless harness: Playwright `chromium-1255`, software WebGL
(`--use-gl=angle --use-angle=swiftshader`), `python3 -m http.server :4173` for the dist,
mock DICOMweb server on `:8043` only. No live-server use; deployment on
`viara.tailcdb840.ts.net` is PAUSED and was not touched. No code changes, no rebuilds,
no edits to tests, source, or registers. No uploads.

## 1. Headline numbers (all reproduced by me)

| Check | Claimed | Observed by me |
|---|---|---|
| `flip-rotate-pixel-diff.mjs` | 35/35 | **35/35** ✓ |
| `milestone-e-check.mjs` | 34/34 | **34/34** ✓ |
| `milestone-f-check.mjs` | 37/37 | **37/37** ✓ |
| `wave2-check.mjs` | 62/62 | **62/62** ✓ |
| `wave3-check.mjs` | 9/9 | **9/9** ✓ |
| `wave6-png-export-check.mjs` | 15/15 | **15/15** ✓ |
| Independent Python validator `datasets/validate_volume.py` | 36/36 | **36/36** ✓ (project `.venv`, pydicom) |
| Own V2 probe `v22-v2-probe.mjs` (new, scratch — not a repo test) | — | **24/24** ✓ |

**Verdict counts for my 10 findings:** 9 × FIXED_AND_VERIFIED, 1 × PARTIAL (A3-11),
0 × REOPENED, 0 × NOT_VERIFIED (as whole findings; one A3-11 sub-item is NOT_VERIFIED —
see §4).

## 2. Method and exact commands run

All headless runs serialised with the shared lock, `TMPDIR=~/workspace/.verify-tmp/v22-v2`
(not `/tmp`):

```bash
cd ~/workspace/VIARA-Imaging-Workstation
md5sum apps/viewer/dist/assets/index-CcSV-hHD.js apps/viewer/dist/assets/index-C-u6QcJy.css

TMPDIR=~/workspace/.verify-tmp/v22-v2 flock -w 1800 ~/workspace/.verify-tmp/headless.lock \
  node tests/headless/flip-rotate-pixel-diff.mjs
TMPDIR=~/workspace/.verify-tmp/v22-v2 flock -w 1800 ~/workspace/.verify-tmp/headless.lock \
  node tests/headless/milestone-e-check.mjs
TMPDIR=~/workspace/.verify-tmp/v22-v2 flock -w 1800 ~/workspace/.verify-tmp/headless.lock \
  node tests/headless/milestone-f-check.mjs
TMPDIR=~/workspace/.verify-tmp/v22-v2 flock -w 1800 ~/workspace/.verify-tmp/headless.lock \
  node tests/headless/wave2-check.mjs
TMPDIR=~/workspace/.verify-tmp/v22-v2 flock -w 1800 ~/workspace/.verify-tmp/headless.lock \
  node tests/headless/wave3-check.mjs
TMPDIR=~/workspace/.verify-tmp/v22-v2 flock -w 1800 ~/workspace/.verify-tmp/headless.lock \
  node tests/headless/wave6-png-export-check.mjs

.venv/bin/python datasets/validate_volume.py
```

Own probe (scratch scripts kept out of the repo, in `~/workspace/.verify-tmp/v22-v2/`):

```bash
TMPDIR=~/workspace/.verify-tmp/v22-v2 flock -w 1800 ~/workspace/.verify-tmp/headless.lock \
  node ~/workspace/.verify-tmp/v22-v2/v22-v2-probe.mjs
# helpers: ~/workspace/.verify-tmp/v22-v2/pngcmp.py (PIL pixel comparisons)
#          ~/workspace/.verify-tmp/v22-v2/v22-v2-probe.mjs (Playwright driver)
```

No step in this workstream required a live browser; everything above is headless
fetch / Playwright as listed. Nothing was run from `references/VIARA-RCMS/`.

## 3. Detailed observations

### 3.1 Flip / rotate — 35/35 reproduced
- Flip H: 559 px changed; bright clusters mirror exactly (6/6, unmatched=[]); markers
  A/P/L/R; toggle restores baseline pixels exactly (0 px).
- Flip V: 576 px changed; markers P/A/R/L; Rotate −90° from flipped state preserves
  `flipVertical=true`, rotation 270; Rotate +90° restores Flip V pixels exactly (0 px).
- Rotate +90°: 1009 px changed, rotation 90; Rotate 180° markers P/A/L/R; rotations
  restore baseline exactly (0 px). Invert control: 381,266 px changed (harness
  sensitivity control; audit control was 384,360).
- B-11 in the same run: crosshair (0,0,0); full 24 mm slab AvgIP **−40.5 HU** (24 planes),
  MIP **100.0 HU**, MinIP **−1024.0 HU**; oblique markers combined L/A/R/P/R/A/L/P.
- Zero page errors, zero console errors (excl. known dicom-parser VR warning).

### 3.2 Milestone E (segmentation / registration) — 34/34 reproduced
Threshold segment 4169 voxels / 4169.0 mm³ / mean 100.0 HU / min–max 100/100; region
grow identical (4169); brush add 27 voxels, erase back to empty, undo restores 27;
recovered translation **(+5.0, −2.0, +3.0) mm**, RMS 0.32 mm; fusion canvas present;
segments + registration persist across reload; export JSON mask RLE ones=4169,
translation=[5.012, −1.9996, 3.0]. Zero page/console errors.

### 3.3 Milestone F (protocols / large series / comparison / export) — 37/37 reproduced
200-slice import in 1071 ms; cache 0.0 MB / 512 MB, prefetch grows 1 → 4 images;
rapid nav settles Slice 50/200; export PNG 615×184, dark footer (mean 37.4);
comparison opens with Patient ID banner, prior Slice 1/3, linked scroll moves prior
to 3/3, different-patient pair refused with no comparison view. Zero page/console errors.

### 3.4 Wave 2 — 62/62 reproduced (legs in my scope)
- **W2-07 (A4-02):** Measure enabled in stack view → disabled in MPR with title
  `Measurements are not available on MPR planes — use the stack view to measure.` →
  enabled again after Back to stack.
- **W2-04 (A3-02):** QIDO-RS returns the mock catalogue (4 studies); Open loads the
  phantom (Slice 1/5); launched session starts empty (no auto-fetch); out-of-scope open
  refused by name — `Study 1.2.826.0.1.3680043.8.498.94373136625446446694699914483127421218
  is outside this VIARA launch scope and was not opened.` — and loads nothing
  (0 study cards); in-scope open then loads (Slice 1/5).
- **W2-05/W2-06 (A3-14):** cancelling a study open reports
  `Could not open the study: DICOMweb request cancelled.` and loads nothing;
  cancelling a patient load reports `Loading cancelled — no study was loaded` with
  `Try again`; retry loads 5 frames.
- **W2-15 (A3-04):** 1,146,880-voxel volume shows the sampled cross-check, labelled as
  such: `MIP @ crosshair = 100.0 HU (sampled cross-check: crosshair pixel only —
  full-volume check skipped above 1,000,000 voxels, this volume is 1,146,880 voxels;
  slab -5.0–5.0 mm, 11 planes)`; the text never says "Check skipped".
- **W2-16 (A3-06/A3-12):** tilted acquisition shows the 20.0-degree tilt warning in MPR.
- **W2-17 (A3-11):** negative sync — link-scroll disabled for the different-FoR/
  different-IOP pair; refusal names the orientation mismatch
  (`Scroll sync refused: the series do not share a Frame of Reference and their
  orientations differ (ImageOrientationPatient)…`); prior stays Slice 1/3.
  Pixel-level linked-window VOI: bright-mean current 163.2 → 145.2 (Δ−17.9) and prior
  163.2 → 145.2 (Δ−17.9) — identical.
- **W2-18 (A3-11):** no multiframe note on plain multi-slice import; note appears once
  a multiframe file is imported.
- **W2-19 (A3-11):** 3D drag-rotate moves the camera — position
  `[-0.5, -6.3, 527.8] → [-395.9, -6.3, 344.6]` (camera state, not pixel diff; pixel
  diff is the wrong probe for a sphere, as the finding notes).
- **W2-20 (fusion ground truth):** fused red centroid **(32.0, 32.0)**, red count **317**
  (expected ~(32,32), ~317).

### 3.5 Wave 3 — 9/9 reproduced; A3-08 cross-check against the INDEPENDENT validator
W3-02 reads the UI `.mpr-check` line at the crosshair and asserts it against
`datasets/ground-truth.json` (the Python validator's numbers), not against the viewer's
own `computeProjection`:
`MIP UI=100 GT=100 | MinIP UI=-1024 GT=-1024 | AvgIP UI=-40.5 GT=-40.5` — all PASS.
I additionally ran the independent validator myself with the project venv
(`.venv/bin/python datasets/validate_volume.py` — system python3 has no pydicom):
**36 PASS, 0 FAIL**, including `MIP(32,32) = 100 HU`, `MinIP(32,32) = -1024 HU`,
`AvgIP(32,32) = -40.5000 HU`, coronal `AvgIP_c(12,32) = -655.1875 HU`, sphere 4169
voxels at 100 HU, background −1024 HU. The ground-truth values the UI is checked
against are therefore independently confirmed from the DICOM files themselves.

### 3.6 Wave 6 PNG export — 15/15 reproduced; A3-13
Real export (32,336 bytes) carries **7 tEXt + 7 iTXt chunks, all CRCs valid**
(independent CRC32), exact Study/Series/SOP UIDs, WW 400 / WL 40, label exact in iTXt
(`NON-DIAGNOSTIC — derived image`) and transliterated in tEXt; all 14 entries survive
a chunk-preserving footer crop.

### 3.7 Own probe — 24/24 (scratch, not a repo test)
- **D1 distance vs labels:** distance **50.0 mm** with labels OFF (default toolbar),
  still **50.0 mm** with labels ON (9 tool labels, 6 group captions shown), still
  **50.0 mm** after toggling labels OFF again (0 tool labels). Zero page errors.
- **A3-01 export respects flip/rotate (pixel comparison):** all three exports
  615×376 (image region 615×256; the DICOM image is 256×256, drawn top-left of the
  metadata-widened canvas, so transforms apply *within the 256×256 image rect* —
  verified from the code at `App.tsx` `handleExportPng` and from pixel geometry).
  Flipped vs baseline: 86 px changed, total abs diff 38,700 (the export is the raw
  256×256 image, so only 87 bright marker px exist and 86 of them moved — my first
  probe run used a >100 px threshold calibrated for viewport screenshots and failed
  on this count alone; the threshold was wrong, the product was not).
  Flipped vs PIL-mirrored baseline (within the rect): **total abs diff 0, 0 px
  changed — pixel-exact**. Rotated vs baseline: 174 px changed, total abs diff
  78,300. Rotated vs PIL 90°-CW baseline (within the rect): **total abs diff 0 —
  pixel-exact**. Both transformed exports carry a `Display transform` tEXt + iTXt
  chunk. (Geometry cross-check: rotated bright bbox x 124–180 / y 75–181 is exactly
  the 90°-CW map of the baseline bbox x 75–181 / y 75–131.)
- **C1 comparison viewports render:** group 0 viewport 399×312 px, group 1 407×312 px
  (non-zero height — the Wave 2 zero-height defect is gone); both show a visible
  image (bright px >100: 7126 each, mean ≈9.8, max 255).
- **M1 MPR true reformats:** sphere bright disc present in **all three** panes —
  Axial Plane 13/24 (9203 bright px), Coronal Plane 33/64 (9425), Sagittal Plane
  33/64 (9391) — i.e. coronal/sagittal are genuine reformats, not an axial-only
  render. Cross-check lines (read after choosing a projection mode, as in B-11/W3-02):
  AvgIP **−40.5 HU** (slab −12.0–12.0 mm, 24 planes), MIP **100.0 HU**,
  MinIP **−1024.0 HU**. Note: with the default projection no `.mpr-check` line is
  rendered until a projection mode is chosen — that is the pre-existing UI behaviour
  also present in the B-11/W3-02 harnesses, not a defect I found.

## 4. Per-finding re-classification

| Finding | Verdict | Evidence (my own reproduction) |
|---|---|---|
| A3-01 PNG export must reflect flip/rotate | **FIXED_AND_VERIFIED** | Own probe: flipped export pixel-exact vs PIL mirror (abs diff 0); rotated export pixel-exact vs PIL 90° CW (abs diff 0); `Display transform` chunk present in both. |
| A3-02 DICOMweb user-driven open | **FIXED_AND_VERIFIED** | Wave2 W2-04 (62/62 run): QIDO 4-study catalogue; Open loads phantom Slice 1/5; out-of-scope open refused by name, loads nothing; in-scope open works. |
| A3-04 sampled cross-check >1M voxels | **FIXED_AND_VERIFIED** | Wave2 W2-15: 1,146,880-voxel volume shows the sampled cross-check, explicitly labelled; never says "Check skipped". |
| A3-06 tilt warning (20.0°) | **FIXED_AND_VERIFIED** | Wave2 W2-16: tilted acquisition shows the 20.0-degree tilt warning in MPR. |
| A3-08 UI projection vs independent Python validator | **FIXED_AND_VERIFIED** | Wave3 W3-02: UI MIP 100 / MinIP −1024 / AvgIP −40.5 = Python GT; plus my own run of `validate_volume.py` 36/36 confirming those GT values from the DICOM files. |
| A3-11 headless coverage (sync, VOI, multiframe, storage, 3D drag) | **PARTIAL** | 4 of 5 sub-items verified headless: negative sync (W2-17), pixel-level linked-window VOI Δ−17.9 = Δ−17.9 (W2-17), multiframe note (W2-18), 3D drag-rotate via camera state (W2-19). Storage-exhaustion / interrupted-save: **NOT_VERIFIED** — no quota control in this VM, so it cannot be tested here; not faked. |
| A3-12 tilted dataset + regression test | **FIXED_AND_VERIFIED** | `datasets/synthetic-tilted/` contains 24 files in the repo; W2-16 headless tilt check passes on the exact dist. |
| A3-13 PNG tEXt/iTXt provenance | **FIXED_AND_VERIFIED** | Wave6 check 15/15: 7 tEXt + 7 iTXt, all CRCs valid, exact UIDs/WW/WL/label, survives footer crop. |
| A3-14 loading cancel + recovery | **FIXED_AND_VERIFIED** | Wave2 W2-05/W2-06: cancel of DICOMweb open and of patient load both report cleanly, load nothing, Try again loads 5 frames. |
| A4-02 MPR tool state | **FIXED_AND_VERIFIED** | Wave2 W2-07: Measure disabled in MPR with the exact reason, restored on return to stack. |

**Counts: 9 FIXED_AND_VERIFIED, 1 PARTIAL, 0 REOPENED, 0 NOT_VERIFIED** (whole-finding
level; one A3-11 sub-item NOT_VERIFIED as stated above).

## 5. What remains NOT_VERIFIED

- **A3-11 sub-item — storage exhaustion / interrupted save:** this environment has no
  way to impose a storage quota or interrupt a save mid-flight in the browser, so no
  headless check can exercise it here. It must be verified on a machine/browser where
  quota can be controlled (or recorded as an accepted manual-verification item with an
  owner and cadence, per the finding's own acceptance criteria). I did not claim a pass.
- **Out of scope for this workstream (not re-verified here, not claimed):** GPU-machine
  render, live PACS / real backend gateway, real clinical series, Docker deployment,
  CSP in a running server, Windows/macOS desktop installer. The headless numbers above
  are software-WebGL, synthetic-data evidence only.

## 6. Commands to reproduce the key verifications

```bash
cd ~/workspace/VIARA-Imaging-Workstation
# dist identity
md5sum apps/viewer/dist/assets/index-CcSV-hHD.js apps/viewer/dist/assets/index-C-u6QcJy.css
# suites (each under the shared lock; TMPDIR under ~/workspace/.verify-tmp)
TMPDIR=~/workspace/.verify-tmp/v22-v2 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/flip-rotate-pixel-diff.mjs
TMPDIR=~/workspace/.verify-tmp/v22-v2 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/milestone-e-check.mjs
TMPDIR=~/workspace/.verify-tmp/v22-v2 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/milestone-f-check.mjs
TMPDIR=~/workspace/.verify-tmp/v22-v2 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/wave2-check.mjs
TMPDIR=~/workspace/.verify-tmp/v22-v2 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/wave3-check.mjs
TMPDIR=~/workspace/.verify-tmp/v22-v2 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/wave6-png-export-check.mjs
# independent Python validator (system python3 has no pydicom; use the project venv)
.venv/bin/python datasets/validate_volume.py
# own V2 probe (distance/labels, A3-01 pixel-exact export, comparison heights, MPR reformats)
TMPDIR=~/workspace/.verify-tmp/v22-v2 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node ~/workspace/.verify-tmp/v22-v2/v22-v2-probe.mjs
```

Scratch probe files (not part of the repo, no repo files touched):
`~/workspace/.verify-tmp/v22-v2/v22-v2-probe.mjs`,
`~/workspace/.verify-tmp/v22-v2/pngcmp.py`.
