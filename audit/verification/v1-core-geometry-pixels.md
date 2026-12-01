# Phase 22 Verification V1 — Core Tests / Geometry / Pixel Decoding

**Verifier role:** independent verification only. I did not build this code, did not perform the
original audit, and did not implement any remediation. Every number below was reproduced by me
from scratch on the exact dist named below. No code, tests, sources, or registers were modified;
no rebuilds, no uploads, no live-server changes (deployment on `viara.tailcdb840.ts.net` remains
PAUSED; only the local mock DICOMweb server on :8043 was used).

**Date:** 2026-12-01 (EET). **Workstream:** V1 (core tests / geometry / pixel decoding).

## 0. Dist identity — verified FIRST

| File | Expected md5 | Observed md5 | Verdict |
|---|---|---|---|
| `apps/viewer/dist/assets/index-CcSV-hHD.js` | `9e5b252fa7f0212a7f2cf33402992e58` | `9e5b252fa7f0212a7f2cf33402992e58` | MATCH |
| `apps/viewer/dist/assets/index-C-u6QcJy.css` | `880f93baef5d295fca3f0b2bab5cce46` | `880f93baef5d295fca3f0b2bab5cce46` | MATCH |

The wave1 probe's served dist-copy was re-checked after the run and has the same two md5s.
All headless runs below used this exact dist (wave1/wave2 harnesses serve a fresh copy of
`apps/viewer/dist`; milestone C/D serve `apps/viewer/dist` directly).

## 1. Headline numbers (all reproduced)

| Check | Claimed | Observed | Verdict |
|---|---|---|---|
| `npx tsc -b` in `apps/viewer` | clean | clean, exit 0 | PASS |
| Vitest full suite | 678/678 (36 files) | **678/678, 36 files passed** (56.08 s) | PASS |
| `datasets/validate_geometry.py` | 47/47 | **47/47** (47 PASS, 0 FAIL) | PASS |
| `datasets/validate_volume.py` | 36/36 | **36/36** (36 PASS, 0 FAIL) | PASS |
| `datasets/validate_large_series.py` | 15/15 | **15/15** (15 PASS, 0 FAIL) | PASS |
| `datasets/validate_comparison.py` | 10/10 | **10/10** (10/10 PASS) | PASS |
| Independent pydicom decode (`tests/headless/independent-audit/audit_decode.py`) | 45/45 claimed* | **82/82** checks passed | PASS |
| My own pydicom fixture ground-truth script (26 checks, incl. all Wave-2 fixtures) | — | **25/26** (see §3) | PASS with 1 env limitation |
| Wave 1 probe legs A2-01/A2-02/A2-06/A2-08/A2-09 | — | **6/6** | PASS |
| Wave 2 headless check (`wave2-check.mjs`) | 62/62 | **62/62** | PASS |
| Milestone C headless check | 33/33 | **33/33** | PASS |
| Milestone D probe | 19/19 | **19/19** | PASS |
| GEO-05 headless probe (written by me for this verification) | — | **2/2** (oblique combined + axial control) | PASS |

\* The task brief cites a "45/45 claimed" pixel-decoding comparison. I could not locate a
45-check script or a 45/45 record in the repo; the project's documented independent decoder
`audit_decode.py` contains 82 checks and all 82 pass. I report the 82/82 actually run rather
than the 45/45 I could not source. The viewer-side pixel comparison is covered by the
headless probes (viewport pixel sampling in milestone-c, wave1, wave2) and by the ffmpeg
check in §3.

## 2. Method and exact commands

All commands run from `~/workspace/VIARA-Imaging-Workstation/` unless noted.
`TMPDIR=~/workspace/.verify-tmp/v22-v1` for every headless run; headless runs serialised with
`flock -w 1800 ~/workspace/.verify-tmp/headless.lock <command>` (never nested).

```bash
# 0. Dist identity
md5sum apps/viewer/dist/assets/index-CcSV-hHD.js apps/viewer/dist/assets/index-C-u6QcJy.css

# 1. Type check + full test suite
cd apps/viewer && npx tsc -b
cd apps/viewer && npx vitest run

# 1b. Targeted in-scope test files (subset of the 678)
npx vitest run src/lib/registration.test.ts src/lib/fusion.test.ts src/lib/geometry.test.ts src/lib/volume.test.ts
npx vitest run src/lib/dicom-import.test.ts src/lib/sync.test.ts

# 2. Validators
cd datasets
.venv/bin/python validate_geometry.py
.venv/bin/python validate_volume.py
.venv/bin/python validate_large_series.py
.venv/bin/python validate_comparison.py

# 3. Pixel decoding vs pydicom
datasets/.venv/bin/python tests/headless/independent-audit/audit_decode.py
datasets/.venv/bin/python ~/workspace/.verify-tmp/v22-v1/v1_pydicom_fixtures.py
# JPEG Lossless payload, pydicom-independent (pydicom has no lossless plugin in this venv):
# extract frame with pydicom.encaps.get_frame, decode with ffmpeg to 8-bit raw, compare blocks.

# 4-6. Headless on the exact dist
TMPDIR=~/workspace/.verify-tmp/v22-v1 flock -w 1800 ~/workspace/.verify-tmp/headless.lock \
  node ~/workspace/.verify-tmp/wave1/wave1-probe.mjs --leg=A2-01,A2-02,A2-06,A2-08,A2-09
TMPDIR=~/workspace/.verify-tmp/v22-v1 flock -w 1800 ~/workspace/.verify-tmp/headless.lock \
  node tests/headless/wave2-check.mjs
TMPDIR=~/workspace/.verify-tmp/v22-v1 flock -w 1800 ~/workspace/.verify-tmp/headless.lock \
  node tests/headless/milestone-c-check.mjs
TMPDIR=~/workspace/.verify-tmp/v22-v1 flock -w 1800 ~/workspace/.verify-tmp/headless.lock \
  node tests/headless/milestone-d-probe.mjs
TMPDIR=~/workspace/.verify-tmp/v22-v1 flock -w 1800 ~/workspace/.verify-tmp/headless.lock \
  node ~/workspace/.verify-tmp/v22-v1/v1_geo05_probe.mjs
```

Supporting artefacts I created (scratch only, in `~/workspace/.verify-tmp/v22-v1/`):
`v1_pydicom_fixtures.py`, `v1_geo05_probe.mjs`, `jloss.jpg`, `jloss.raw`, `jloss8.raw`.
No files in the project tree were created or modified by me.

## 3. Pixel decoding vs pydicom

### 3a. Independent decoder — 82/82

`tests/headless/independent-audit/audit_decode.py` (pydicom + numpy only, does not reuse the
project's validators) re-run by me: **82/82 checks passed**, exit 0. It confirms from the DICOM
tags themselves: phantom 5×256×256, spacing 0.5×0.5, IOP [1,0,0,0,1,0], rescale 1/−1024,
markers A/B/C HU 76 (29 px disks), background −1024, A–B distance 50.0 mm, angle 90.0°;
oblique D–E 40.0 mm; ROI block 100 HU (n=4096), disk 50 HU (1257 px), background −1024;
volume sphere 4169 voxels, MIP 100 / MinIP −1024 / AvgIP −40.5; bad-geometry z-positions;
shifted origin delta (+5,−2,+3) mm; large series 200 slices; comparison FoR shared.

### 3b. My own fixture ground-truth script — 25/26

`v1_pydicom_fixtures.py` checks the Wave-2 / audit fixtures directly with pydicom:

- **A2-01 JPEG Lossless** — fixture TS is `1.2.840.10008.1.2.4.57`, 64×64, 1 sample.
  pydicom in this venv **cannot** decode it (no gdcm / pylibjpeg plugin installed) — that is
  the single FAIL in my script and is an environment limitation, not a fixture defect.
  I verified the payload independently with ffmpeg instead: extracted the encapsulated frame
  (`pydicom.encaps.get_frame`, 3646 bytes, `ffd8fffe…`) and decoded with
  `ffmpeg -i jloss.jpg -f rawvideo -pix_fmt gray`: left block **exactly 50**, right block
  **exactly 200** (4096 px) — byte-exact to the claimed two-block pattern.
  (Decoding to `gray16le` gives 12849/51400, i.e. ffmpeg's 8→16-bit scaling, not a payload
  difference; the 8-bit decode is the exact one.)
- **A2-02 MONOCHROME1** — `W2-MONO1.dcm` PI=MONOCHROME1, `W2-MONO2-16.dcm` PI=MONOCHROME2;
  both left stored 1000 / right stored 3000 HU (rescale applied). Confirmed.
- **A2-03 Deflated** — `W2-DEFLATED.dcm` TS `1.2.840.10008.1.2.1.99`. Confirmed.
- **A2-04 LUTs** — identity fixture has Modality LUT + VOI LUT and **no RWVM** (by design —
  the remediation claim is "identity → flags set, no RWVM"); non-identity fixture has all
  three sequences. Confirmed (my first draft wrongly expected RWVM on the identity file;
  corrected after inspecting the fixture).
- **A2-05 functional groups** — `W2-ENHANCED-FG.dcm` (Enhanced CT, SOP
  `1.2.840.10008.5.1.4.1.1.2.1`): no top-level IPP/IOP/Spacing; Shared FG (5200,9229) carries
  IOP [1,0,0,0,1,0] and PixelSpacing [1,1]; first Per-Frame FG (5200,9230) carries IPP
  [−32,−32,−1]. NOGEOM variant has no top-level IPP and an empty per-frame item. Confirmed.
  (My first draft used the wrong tag path for PlanePositionSequence — (0020,9113), not
  (0028,9110) — corrected after inspecting the fixture.)
- **A3-12 tilted** — 24 slices; slice normal (0, −0.3420, 0.9397); tilt **20.0000°**;
  sphere 2346 voxels at HU 100. Confirmed.
- **ROI phantom** — block 100 HU, disk 50 HU, background −1024 HU. Confirmed.
- **A2-06 issuer** — both fixtures PatientID `VIARA-ISO-001`; A=`HOSPITAL-A`,
  B=`HOSPITAL-B`. Confirmed.
- **A2-08 NOSOP** — no SOPInstanceUID present. Confirmed.

### 3c. Viewer-side decoded values (headless, exact dist)

The viewer-side half of "decoding vs pydicom" is the headless probes: milestone-c pixel-map
distance/angle and ROI readouts (§4), wave1 A2-01/A2-02 viewport pixel sampling (§5), and
wave2 W2-20 fusion pixel ground truth (§5). All agree with the pydicom ground truth above.

## 4. Measurements on the exact dist (milestone C, 33/33)

`milestone-c-check.mjs` re-run: **33/33 checks passed**, 0 page errors, 0 failed requests,
0 console errors (excl. the known dicom-parser VR warning).

- Distance A→B: **"Distance: 50.0 mm"** (pixel map scale 2.410 px/col, A=(292.4,309.4),
  B=(533.4,309.4), C=(292.4,188.6)).
- Angle at A: **"Angle: 90.0°"**.
- ROI ellipse (inscribed r=16) over disk: mean **50.0 HU**, SD 0.0, n=801, area **201.0 mm²**
  (expected ~797 px / ~201.1 mm², within ±2%).
- ROI rect over block: mean **100.0 HU**, SD 0.0, n=4096, area **1023.9 mm²**
  (expected 1024 mm², within ±1%).
- Background −1024 HU: verified via pydicom ground truth (§3a/§3b, ROI phantom background
  region mean −1024 exact); the C-check itself has no background-ROI leg, so the headless
  viewport background value is covered only indirectly (phantom background renders −1024 in
  the pydicom comparison). Noted as a coverage gap, not a defect.
- Measurements persist across reload (50.0 mm, "calibrated" badge), export/import JSON
  round-trip restores the 50 mm distance; audit log shows study-opened and measurement-saved.

Milestone D probe re-run: **19/19 passed** — MPR crosshair at sphere centre (0,0,0),
axial plane 13/24, MIP @ crosshair **100.0 HU** (slab −5.0–5.0 mm, 11 planes), linked
crosshair moves, bad-gap series refused with `[slice-gap]` code, 0 page/console errors.

## 5. Wave 1 / Wave 2 headless legs (in-scope findings)

### Wave 1 probe legs (exact dist, served-copy md5 re-verified): 6/6

- **A2-01** — `slice=false`, viewport error:
  "Could not load this image: it failed to decode — Decoded pixel data has 12288 values but
  64x64 with 1 component(s) needs 4096 — the decoder returned a corrupt f…" — explicit error,
  never a silent black viewport. pageErr=0.
- **A2-02** — viewport L=188.2 R=0.8 (left bright / right dark); PNG export L=255.0 R=0.0.
  pageErr=0.
- **A2-06** — 1 study; import error names **both** issuers:
  "IssuerOfPatientID conflict on StudyInstanceUID … for PatientID VIARA-ISO-001: study already
  imported with IssuerOfPatientID HOSPITAL-A, this file claims IssuerOfPatientID HOSPITAL-B…"
  No silent merge. pageErr=0.
- **A2-08** — re-import recognised as duplicate:
  "Skipped 1 duplicate file (same SOP Instance UID already imported): W2-NOSOP.dcm
  (content-hash:sha256:24cb28ffd8fa6a0a67cc2ebb5f2c520ebe3e7ae12bae0940f340d2e510e7592c)";
  Slice stays 1/1, no stack doubling. pageErr=0.
- **A2-09** — two clicks on the uncalibrated disc (disc n=27292, clicks (648,510)/(726,510)):
  readout **"Distance: 8.1 px (uncalibrated — pixels only)"**. pageErr=0.

### Wave 2 check: 62/62, 0 page errors / 0 failed requests / 0 console errors

In-scope legs (all PASS):

- **W2-11 A2-03** — Deflated file refused naming the transfer syntax; the phrase
  "not a readable DICOM file" is absent; 0 studies created.
- **W2-12 A2-04** — identity LUTs: no import-errors; non-identity Modality LUT warned by
  name, non-identity VOI LUT warned by name, RWVM warned by name.
- **W2-14 A2-05** — enhanced-CT geometry read from functional groups (no FG warning; only the
  multiframe frame-1 note); unusable-FG variant warns naming the functional groups:
  "Enhanced object … carries geometry only in functional groups, but no usable geometry could
  be read from the Shared/Per-Frame Functional Groups — measurements will be pixels-only
  (uncalibrated)".
- **W2-16 A3-12** — tilted acquisition shows the **"20.0-degree"** tilt warning in MPR.
- **W2-20 A3-07** — volume + shifted import as one study, 2 series; recovered translation
  **(5.0, −2.0, 3.0)** mm; fused red centroid **(32.0, 32.0)** ±2 px on a 64×64 canvas;
  red count **317** (band 200–400).
- **W2-21 DIC-03** — two clicks 24 px apart on the uncalibrated image:
  **"Distance: 24.0 px (uncalibrated — pixels only)"**, no mm claim; the readout says
  "pixels only".

## 6. Test-suite spot-check (no weakened tests found)

Full suite: **678/678, 36 files**. Targeted re-runs: registration 21 tests, fusion 4,
geometry 36, volume 33 (94/94 across those four files); dicom-import 51 + sync 28 (79/79).

I read the in-scope test bodies rather than trusting counts:

- **A3-09** (`registration.test.ts`, "Wave 2 A3-09 noisy / over-determined landmarks", 3 tests):
  4 exact landmarks → first-three residuals <1e-9, RMS <1e-9; 5 landmarks with noise only on
  pairs 4–5 → first three <1e-9, RMS = sqrt((r4²+r5²)/5) asserted with `toBeCloseTo(..., 9)`,
  translation within 1 mm; noise on ALL pairs → perPoint[0] <1e-9, pairs 1–2 <1.0 mm,
  RMS >0 and <1.0 mm, max <1.5 mm, translation within 1 mm. These are tight, exact-value
  assertions that pin the documented first-3-anchored semantics (including the corrected
  statement that pairs 2–3 are bounded by noise scale, not zero). Not weakened.
- **A3-07** (`fusion.test.ts`, 4 tests): analytic spheres; identity → centroid (37,30);
  correcting transform → (32,32); wrong-direction → (42,28), not (32,32); blend 0 → red
  count 0; count band 200–400. Exact centroids asserted with `toBeCloseTo(..., 0)`.
- **A2-03/A2-04/A2-05** (`dicom-import.test.ts`): Deflated rejection asserted with the exact
  regex `/Deflated transfer syntax \(1\.2\.840\.10008\.1\.2\.1\.99\)/i`; identity LUTs → no
  warning matching `/LUT|Real World/i`; non-identity → warnings matching
  `/Modality LUT Sequence \(0028,3000\)/` and `/VOI LUT Sequence \(0028,3010\)/`; FG file →
  `geometrySource === 'functional-groups'`, IPP [−32,−32,−1].
- **A2-06/A2-08** (`dicom-import.test.ts`): issuer-conflict and content-hash dedupe tests
  present (identity key includes issuer; SOP-less files dedupe on `contentHash`).
- **GEO-05** (`geometry.test.ts`): `labelForDirection([s45,s45,0]) === 'L/P'`,
  near-diagonal 42° still 'L/P', 25°-off keeps single 'L'; oblique IOP markers all combined.

Limitation: there is no git history in this checkout (`git status` fails — not a git repo),
so I could not diff test files against a pre-remediation version. The "no weakening" verdict
rests on reading the current assertions (exact values, tight bounds, negative controls such as
the wrong-direction fusion case), not on a diff.

## 7. Per-finding re-classification

| Finding | Verdict | Evidence (my own reproduction, exact dist) |
|---|---|---|
| A2-01 JPEG Lossless 4.57 | **FIXED_AND_VERIFIED** | Wave1 leg: explicit decode error naming 12288 vs 4096 values; no silent black viewport. ffmpeg confirms fixture payload is genuinely 50/200 two-block. |
| A2-02 MONOCHROME1 polarity | **FIXED_AND_VERIFIED** | Wave1 leg: viewport L=188.2 R=0.8; PNG export L=255.0 R=0.0. Left bright / right dark in both. |
| A2-03 Deflated refusal wording | **FIXED_AND_VERIFIED** | Wave2 W2-11: refusal names the Deflated TS; "not a readable DICOM file" absent; 0 studies. Unit test asserts the exact TS string. |
| A2-04 LUT/RWVM warning | **FIXED_AND_VERIFIED** | Wave2 W2-12: identity → no warnings; non-identity Modality/VOI LUT + RWVM each warned by name. Unit tests assert exact sequence names. |
| A2-05 functional-group geometry | **FIXED_AND_VERIFIED** | Wave2 W2-14: FG file reads geometry (no FG warning); unusable-FG variant warns naming functional groups. Pydicom confirms FG IPP [−32,−32,−1], IOP [1,0,0,0,1,0], spacing [1,1]. |
| A2-06 IssuerOfPatientID identity key | **FIXED_AND_VERIFIED** | Wave1 leg: same PatientID under HOSPITAL-A/HOSPITAL-B refused with a conflict naming both issuers; no merge. |
| A2-08 SOP-less dedupe by content hash | **FIXED_AND_VERIFIED** | Wave1 leg: re-import skipped with `content-hash:sha256:24cb28ff…`; Slice stays 1/1. |
| A2-09 uncalibrated measurement (px) | **FIXED_AND_VERIFIED** | Wave1 leg: two clicks → "Distance: 8.1 px (uncalibrated — pixels only)". |
| A3-07 fusion pixel ground truth | **FIXED_AND_VERIFIED** | Wave2 W2-20: centroid (32.0, 32.0), red count 317 (band 200–400); translation (5.0,−2.0,3.0) recovered. Unit tests assert exact centroids incl. wrong-direction control (42,28). |
| A3-09 noisy/over-determined landmarks | **FIXED_AND_VERIFIED** | `registration.test.ts` 3 tests pass: first-three-exact under noise on pairs 4–5, bounded error (<1.0 mm per-point, RMS <1.0, max <1.5) under noise everywhere, translation within 1 mm. Semantics documented in test header and panel note. |
| A3-12 tilted dataset 20.0° | **FIXED_AND_VERIFIED** | Pydicom: tilt exactly 20.0000°, 24 slices, sphere 2346 voxels. Wave2 W2-16: MPR shows the 20.0° tilt warning. |
| DIC-03 uncalibrated px-only | **FIXED_AND_VERIFIED** | Wave2 W2-21: "Distance: 24.0 px (uncalibrated — pixels only)", no mm claim. (Closes the prior PARTIAL: the px path is now reachable in the UI.) |
| GEO-05 combined oblique labels | **FIXED_AND_VERIFIED** | My headless probe: oblique series markers ["L/A","R/P","R/A","L/P"]; axial control ["A","P","R","L"]; 0 page errors. Unit tests assert 'L/P' for the exact 45° diagonal. |

**Counts: 13 FIXED_AND_VERIFIED, 0 REOPENED, 0 PARTIAL, 0 NOT_REPRODUCIBLE, 0 NOT_VERIFIED**
(out of 13 findings in scope: 11 audit findings + DIC-03 + GEO-05).

## 8. What remains NOT_VERIFIED (in my scope)

- **Real clinical / non-synthetic data:** all checks above use synthetic datasets and fixtures
  only. Behaviour on real PACS studies (real JPEG Lossless payloads from scanners, real
  enhanced objects, real non-identity LUTs) is NOT_VERIFIED in this environment.
- **GPU-machine render:** all headless runs use software WebGL (SwiftShader) in this VM;
  first render on the user's GPU Windows machine is NOT_VERIFIED.
- **Live PACS / backend gateway:** only the local mock DICOMweb server on :8043 was used;
  launch against the live server is NOT_VERIFIED (and deployment is paused).
- **pydicom JPEG Lossless decode in this venv:** pydicom cannot decode the 4.57 fixture here
  (missing gdcm/pylibjpeg plugins); the payload was instead verified byte-exact with ffmpeg.
  A pydicom-native decode of that fixture remains unrun in this environment.
- **Background −1024 HU in the headless viewport:** verified via pydicom ground truth, not by
  a dedicated headless background-ROI leg (milestone C has no such leg). Minor coverage gap.
- **Test-file history:** no git repo in this checkout, so "no test was weakened" could not be
  checked by diff; it rests on reading the current exact-value assertions (§6).

## 9. Caveats

- One jsdom stderr note appears in the full Vitest run (`HTMLCanvasElement.prototype.getContext`
  not implemented, in `App.test.tsx` thumbnail rendering) — it is a known jsdom limitation,
  not a test failure; all 678 tests pass.
- The wave1 probe's first GEO-05 control attempt (re-importing the phantom into the same page)
  still showed the oblique study's markers — the probe was corrected to use a fresh page for
  the axial control, after which the control passed. The oblique result itself was unaffected.
- My fixture script's first draft had two of my own errors (wrong RWVM expectation for the
  identity LUT file; wrong tag path for PlanePositionSequence). Both were corrected after
  inspecting the fixtures, and the corrected run is the one reported (25/26).
