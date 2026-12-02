# VIARA Imaging Workstation — Synthetic DICOM datasets

Synthetic data only. No patient data anywhere in this directory.

## Contents

| Path | What it is |
|---|---|
| `generate_volume_phantom.py` | Generates the volumetric sphere phantom + bad-geometry sets, merges `volume_phantom` / `volume_bad_geometry` into `ground-truth.json` |
| `validate_volume.py` | Independent volume validation (geometry + sphere HU + projections + bad-geometry defects) |
| `synthetic-volume-phantom/VOL-0001.dcm` … `VOL-0024.dcm` | Volumetric CT-like series, 24 slices, sphere phantom (Milestone D1) |
| `synthetic-volume-bad-geometry/bad-spacing/`, `bad-gap/`, `bad-iop/`, `bad-duplicate/`, `bad-missing/` | Five incompatible-geometry series, one deliberate defect each (Milestone D1 refusal tests) |
| `synthetic-ct-phantom/IM-0001.dcm` … `IM-0005.dcm` | Main CT-like series, 5 slices |
| `synthetic-ct-oblique/OBL-0001.dcm` | Single-slice anisotropic / 45°-oblique variant |
| `synthetic-roi-phantom/ROI-0001.dcm` | Single-slice ROI phantom: uniform 64×64 block (HU 100) + uniform disk (HU 50) on HU −1024 background |
| `synthetic-isolation/ISO-A-0001.dcm`, `ISO-A-0002.dcm` | Isolation study A: PatientName `Ahmed^Mohamed`, PatientID `VIARA-ISO-001`, markers HU 76 |
| `synthetic-isolation/ISO-B-0001.dcm`, `ISO-B-0002.dcm` | Isolation study B: PatientName `Ahmed^Mohamed`, PatientID `VIARA-ISO-002`, markers HU 200 |
| `generate_wave2_fixtures.py` | Generates the Wave 2 fixtures (A2-03/A2-04/A2-05/A3-11): Deflated TS, identity/non-identity LUTs, enhanced-CT functional-group geometry, negative-sync prior — merges `wave2` / `comparison-negsync` into `ground-truth.json` |
| `synthetic-wave2/W2-DEFLATED.dcm` | Deflated transfer syntax 1.2.840.10008.1.2.1.99 — valid DICOM, not decodable by this viewer (A2-03) |
| `synthetic-wave2/W2-LUTS-IDENTITY.dcm` | Identity Modality LUT + identity VOI LUT, no RWVM (A2-04: no LUT warning) |
| `synthetic-wave2/W2-LUTS-NONIDENTITY.dcm` | Non-identity Modality LUT (x→2x) + non-identity VOI LUT (x→x+10) + RWVM present (A2-04: each must be warned about by name) |
| `synthetic-wave2/W2-ENHANCED-FG.dcm` | Enhanced CT, 2 frames, geometry only in Shared/Per-Frame Functional Groups (A2-05) |
| `synthetic-wave2/W2-ENHANCED-FG-NOGEOM.dcm` | Enhanced CT, functional groups present but no usable geometry (A2-05: explicit warning) |
| `synthetic-comparison/negsync/CMP-NEGSYNC-0001.dcm` … `CMP-NEGSYNC-0003.dcm` | Negative-sync prior: same patient `VIARA-CMP-001`, different FoR + different IOP (A3-11: linked scrolling must be refused) |
| `generate_tilted_phantom.py` | Generates the 20° tilted-acquisition phantom — merges `tilted` into `ground-truth.json` |
| `synthetic-tilted/TILT-0001.dcm` … `TILT-0024.dcm` | Tilted acquisition, 24 slices, 64×64, IOP tilted 20° from axial, 10 mm sphere at patient (0,0,0) (A3-12) |
| `generate_large_volume.py` | Generates the large-volume phantom (128×128×70, above the 1M-voxel cross-check budget) — merges `large_volume` into `ground-truth.json` |
| `synthetic-large-volume/LVOL-0001.dcm` … `LVOL-0070.dcm` | Large volume, 70 slices, 128×128, 10 mm sphere at patient (0,0,0) (A3-04: MPR cross-check must use the sampled path) |
| `ground-truth.json` | Analytically known values; UIDs read back from the generated files |
| `.venv/` | Python venv with pydicom + numpy (created by the commands below) |

## Regenerate (exact commands)

```bash
cd ~/workspace/VIARA-Imaging-Workstation/datasets
python3 -m venv .venv
.venv/bin/pip install --upgrade pip
.venv/bin/pip install pydicom numpy
.venv/bin/python -c "import pydicom; print(pydicom.__version__)"
.venv/bin/python generate_synthetic.py
.venv/bin/python generate_volume_phantom.py
.venv/bin/python validate_geometry.py
.venv/bin/python validate_volume.py
```

Verified environment (2026-12-01): Python 3.12.3, pydicom 3.0.2, numpy 2.5.5.

Regeneration creates **new** Study/Series/SOP UIDs each run
(`pydicom.uid.generate_uid`); `ground-truth.json` is rewritten from the
files just written, so always re-run the validator after regenerating —
never copy UIDs from an old `ground-truth.json` onto new files.

Exception (Milestone B): re-running `generate_synthetic.py` when the
legacy phantom already exists does **not** regenerate it — its files
and UIDs are frozen, and only the ROI phantom and isolation studies
are generated (or read back, if already present) and merged into
`ground-truth.json`. The generator is idempotent: a second run rewrites
no DICOM file. To force a full fresh regeneration, delete the
`synthetic-*/` directories first.

## What the phantom contains

Main series — CT-like, uncompressed (Implicit VR Little Endian,
`1.2.840.10008.1.2`), SOP Class CT Image Storage:

- 5 slices, 256×256, 16-bit unsigned, `MONOCHROME2`, Modality CT
- Pixel Spacing 0.5 × 0.5 mm, IOP `[1,0,0, 0,1,0]`
- IPP z = −4, −2, 0, +2, +4 mm (2.0 mm per slice), Slice Thickness 2.0 mm
- Rescale Slope 1, Intercept −1024; Window Center 40, Window Width 400
- PatientID `VIARA-PHANTOM-001`, PatientName `Phantom^Test`
- Background stored value 0 → HU −1024

Markers — three bright disks (radius 3 px, stored value 1100 → HU 76),
on the middle slice only (slice index 2, z = 0):

| Marker | Pixel (row, col) | Purpose |
|---|---|---|
| A | (128, 78) | Distance endpoint / angle vertex |
| B | (128, 178) | Distance endpoint |
| C | (78, 78) | Right-angle arm |

Oblique variant — one slice, Pixel Spacing [row, col] = [0.5, 1.0] mm,
IOP `[0.70710678, 0.70710678, 0, −0.70710678, 0.70710678, 0]`
(45° in-plane rotation), markers D (128, 88) and E (128, 128), same
Study UID as the main series, different Series UID.

ROI phantom (`synthetic-roi-phantom/ROI-0001.dcm`, new Study UID) —
one slice, 256×256, 0.5 × 0.5 mm, background HU −1024, PatientID
`VIARA-ROI-001`, PatientName `Phantom^ROI`:

- Uniform square block, HU 100 (stored 1124): rows 96–159, cols 96–159
  (64×64 px = 4096 px, centre (127.5, 127.5)).
- Uniform disk, HU 50 (stored 1074): centre (64, 64), radius 20 px,
  1257 px (pixel centres with d² ≤ r²).
- Ground truth in `ground-truth.json` under the `roi_phantom` key,
  including the expected ROI checks: ellipse (200, 200) rx/ry 10 over
  background → mean −1024, stddev 0; rect (127.5, 127.5) rx/ry 32 over
  the block → mean 100, count 4096; ellipse (64, 64) rx/ry 20 over the
  disk → mean 50, count 1257.

Isolation studies (`synthetic-isolation/`, `isolation` key in
`ground-truth.json`) — two studies, 2 slices each (z = −1, +1 mm),
markers at the same pixel coords as the main phantom (A (128, 78),
B (128, 178), radius 3 px, first slice only), so a mix is detectable
only by identity / pixel values, never by geometry:

| Study | PatientName | PatientID | Marker HU |
|---|---|---|---|
| A (`ISO-A-0001/0002.dcm`) | `Ahmed^Mohamed` | `VIARA-ISO-001` | 76 (stored 1100) |
| B (`ISO-B-0001/0002.dcm`) | `Ahmed^Mohamed` | `VIARA-ISO-002` | 200 (stored 1224) |

Different Study UIDs and Series UIDs per study; slices within a study
share its Study UID.

## Ground-truth table

| Quantity | Expected | How it is known |
|---|---|---|
| Distance A–B | 50.0 mm | 100 px × 0.5 mm/col-spacing, patient space via `P(r,c) = S + c·colSpacing·X + r·rowSpacing·Y` |
| Angle at A (B–A–C) | 90.0° | A→B is pure +X, A→C is pure −Y in patient space |
| Marker HU | 76 | 1100 × 1 + (−1024) |
| Background HU | −1024 | 0 × 1 + (−1024) |
| Marker centroid error | 0.000 px | Symmetric r=3 disks (29 px each) centred exactly on integer pixels |
| Slice z positions | −4, −2, 0, 2, 4 mm | IPP projected onto slice normal `cross(X, Y)` |
| Stack order | IM-0001 → IM-0005 | By geometry (IPP · normal), not filename |
| Distance D–E (oblique) | 40.0 mm | 40 px × 1.0 mm col-spacing along the 45° row direction |
| ROI block rect (127.5, 127.5) rx/ry 32 | mean 100 HU, count 4096, stddev 0 | Uniform 64×64 block, HU 100; rect covers exactly rows/cols 96–159 |
| ROI background ellipse (200, 200) rx/ry 10 | mean −1024 HU, stddev 0 | Pure background region |
| ROI disk ellipse (64, 64) rx/ry 20 | mean 50 HU, count 1257, stddev 0 | Uniform disk, HU 50; ellipse = disk definition |
| Isolation: same name, different IDs | `Ahmed^Mohamed` both; `VIARA-ISO-001` vs `VIARA-ISO-002`; Study/Series UIDs differ | Identity separation, not geometry |
| Isolation marker HU | A: 76, B: 200 | Same marker coords; a mix is detectable by pixel value |

Tolerances (defined before running): distance ±max(0.5 mm, 1% of
expected); angle ±0.5°; WW/WL + rescale mapping exact for uncompressed data;
ROI HU and ROI pixel counts exact.

Latest validation result: **47 PASS, 0 FAIL** (31 original + 16 new
ROI/isolation checks) — see
`../artifacts/validation/geometry-validation.txt` for the full output.

Volume validation (Milestone D1): **25 PASS, 0 FAIL** — see
`../artifacts/validation/volume-validation.txt`.

## Volume phantom (Milestone D1)

`synthetic-volume-phantom/` — 24 slices, 64×64, Pixel Spacing 1.0 × 1.0 mm,
IOP `[1,0,0, 0,1,0]`, IPP origin `[-32, -32, z]`, z = −12…+11 mm (1.0 mm
spacing), Slice Thickness 1.0 mm, Rescale slope 1 / intercept −1024,
PatientID `VIARA-VOL-001`, PatientName `Phantom^Volume`. A uniform sphere,
centre patient (0, 0, 0) mm, radius 10.0 mm, HU 100 (stored 1124), on
background HU −1024 (stored 0). Voxel (row r, col c, slice z) is inside the
sphere iff `(r−32)² + (c−32)² + z² ≤ 100` (voxel-centre convention) — 4169
voxels. The sphere centre lands exactly on voxel (row 32, col 32, slice 12,
z = 0), so MPR crosshair coordinates and MIP/MinIP/AvgIP values are
analytically checkable. Ground truth under `volume_phantom` in
`ground-truth.json`; tolerances pre-declared in
`../artifacts/validation/milestone-d-tolerances.md`; independent validation
`validate_volume.py` (**25/25 PASS**).

Analytic projection values (full slab): MIP axial centre 100 HU, corner
−1024 HU; MinIP axial centre −1024 HU; AvgIP axial centre −40.5 HU
(21 of 24 slices inside the sphere), AvgIP at (32, 42) −977.1667 HU (only
z = 0 inside); AvgIP coronal at (slice 12, col 32) −655.1875 HU (21 of 64
rows inside).

Bad-geometry sets (`synthetic-volume-bad-geometry/`, PatientID
`VIARA-VOLBAD-001`, uniform HU −1024 background, no sphere) — each 5 slices,
64×64, one deliberate defect, for the refusal tests in
`apps/viewer/src/lib/volume.test.ts`:

| Case | Defect | Expected error code |
|---|---|---|
| `bad-spacing/` | z = 0, 1, 2.2, 3.2, 4.2 (non-uniform, no gap) | `non-uniform-spacing` |
| `bad-gap/` | z = 0, 1, 2, 4, 5 (2× spacing = missing slice) | `slice-gap` |
| `bad-iop/` | slice 4 IOP rotated 90° in-plane | `inconsistent-orientation` |
| `bad-duplicate/` | two slices at z = 2.0 | `duplicate-slice` |
| `bad-missing/` | slice 2 has no ImageOrientationPatient tag | `missing-geometry` |

`generate_volume_phantom.py` is idempotent like the Milestone B additions:
existing files are never rewritten, UIDs are read back from disk.

## Loading a real de-identified public set later

Do **not** download patient data. For a real-data check, use pydicom's
own bundled test data (synthetic / de-identified samples shipped with
the library, no download of patient data required):

```python
from pydicom.data import get_testdata_file
path = get_testdata_file("CT_small.dcm")  # pydicom test file, bundled with the package
```

That only exercises a real-world file layout — the analytic ground
truth for measurements stays with this phantom. Any other public set
(TCIA, etc.) must be de-identified, explicitly licensed for the purpose,
and approved before download; record its source, licence, and
de-identification status in this README before use.
