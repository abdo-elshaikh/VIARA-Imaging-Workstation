# 06 — DICOM Engine Audit (Phase 3)

**Workstream:** W2 (independent; did not build the code, did not perform any
earlier audit, remediation, or design refresh).
**Audited dist:** `apps/viewer/dist/assets/index-DpX6Fojy.js`,
md5 `81e952c233c0cc0323137fa7de9a6034` — verified unchanged before and after
this workstream's runs (`md5sum` at start and at end of each probe run).
**Date:** 2026-12-01. **Status:** AUDIT ONLY — no implementation code,
test, or config was changed.
**Method:** source read (`apps/viewer/src/lib/dicom.ts`,
`geometry.ts`, `isolation.ts`, `App.tsx` import path) + independent
pydicom recomputation (own script, `datasets/.venv/bin/python`) + headless
Chromium drives of the exact dist (own probe scripts). Nothing was taken
on trust from earlier reports; every prior finding in scope was
re-reproduced or explicitly marked.

## 0. Tolerances (declared before any check ran)

| Quantity | Expected | Tolerance |
|---|---|---|
| DICOM tags (dims, spacing, IOP, IPP, rescale, TS) | `datasets/ground-truth.json` | exact |
| Pixel values (stored → HU) | pydicom decode | exact |
| ROI mean/min/max | pydicom recompute | exact (pydicom); ±0.5 HU (browser readout, 1 decimal) |
| ROI count | pydicom pixel-centre rule | exact (pydicom); ±2% (drag-based browser) |
| ROI area | analytic (π·rx·ry·spacing, rect w·h·spacing) | ellipse ±2%, rect ±1% |
| Transfer-syntax decode | renders the known pattern or refuses with an explicit error | exact (behavioural) |
| Import of a malformed file | explicit import error, never listed as a study, no uncaught exception | exact (behavioural) |

## 1. Pipeline as inspected

```
File → dicom-parser parseDicom → validateDicomIntegrity (B-06/B-07)
     → tag extraction (parseDicomFile) → checkImportBatch (B-03/B-13/ADV-01)
     → groupIntoStudies (SOP dedupe backstop, geometry sort)
     → mergeStudies (B-02) → verifyNoMixing (PID-05, production path)
     → wadouri file loader (Cornerstone dicom-image-loader 5.24.0,
       decode web workers + WASM decoders) → StackViewport
```

- Parsing is `dicom-parser` directly on the file bytes; rendering is the
  Cornerstone `wadouri` file loader (`imageId = wadouri:<file-id>`).
- Grouping key is always StudyInstanceUID / SeriesInstanceUID, never the
  filename. Files missing a Study UID go to an explicit
  `__missing-study-instance-uid__` bucket.
- `SUPPORTED_TRANSFER_SYNTAXES` in `dicom.ts` covers only Implicit VR LE
  and Explicit VR LE — and only for the *thumbnail* path and the
  uncompressed length check. The main decode path delegates every
  transfer syntax to the loader; there is no app-level allow-list that
  refuses unsupported syntaxes at import.
- `renderThumbnail` supports only uncompressed little-endian
  single-channel MONOCHROME1/2, 8/16-bit, and returns `{ok:false, reason}`
  for anything else — honest, verified by code read.
- No code anywhere in `apps/viewer/src` reads: VOI LUT Sequence
  (0028,3010), Modality LUT Sequence (0028,3000), Real World Value Mapping
  (0040,9210), Pixel Padding Value (0028,0120), PixelRepresentation
  (0028,0103), BitsStored/HighBit beyond display, functional groups
  (Per-Frame / Shared Functional Groups), or IssuerOfPatientID (0010,0021).
  Whatever handling exists for those is entirely inside the loader
  (Modality LUT via `preScale`) or absent. See §5 and findings A2-02…A2-06.

## 2. Independent decode vs pydicom (reference)

Own script: `~/workspace/.verify-tmp/w2/w2_decode.py`
(run: `datasets/.venv/bin/python w2_decode.py` from the project root).
**Result: 45/45 PASS, 0 FAIL** (full output in
`w2_decode_results.json` in the same directory).

| Dataset | Independent result | Ground truth |
|---|---|---|
| Main CT phantom, 5 slices | 256×256, 0.5×0.5 mm, Implicit VR LE, slope 1 / intercept −1024, z −4…+4 | identical |
| Markers A/B/C (middle slice) | HU 76 / 76 / 76; background −1024 | identical |
| Distance A–B / angle at A (pydicom recompute) | 50.0000 mm / 90.0000° | 50.0 / 90.0 |
| Oblique phantom | spacing [0.5, 1.0], IOP 45° | identical |
| ROI phantom | block 100 HU n=4096; disk 50 HU n=1257; inscribed r=16 ellipse n=797 mean 50; background −1024 | identical |
| Rescale matrix (4 variants) | RS-S2 1224/1124; RS-S05 562/537; RS-I100 1024/974; RS-S2I0 2248/2148 | identical |
| Volume phantom, 24 slices | sphere 4169 voxels; MIP 100; MinIP −1024; AvgIP full slab −40.5; AvgIP 10 mm slab 100 | identical |
| Multiframe | NumberOfFrames 3 | — |
| Existing JPEG Baseline | TS 1.2.840.10008.1.2.4.50; pydicom cannot decode (no plugin) | — |
| Unknown TS | TS 1.2.840.10008.1.2.4.99 | — |
| Corrupt fixtures | TRUNCATED 2048 B with DICM header; NO-PIXELDATA lacks (7FE0,0010); EMPTY is 0 bytes | — |
| W2 fixtures (own) | EVRLE/EVRBE/Deflated markers HU 76; RLE exact 1000/3000; signed −500/500; Bits12 500/3500; LUTS 1000/3000 | identical |

No tag, dimension, spacing, orientation, rescale, or pixel-value
discrepancy was found in any shipped synthetic file. pydicom cannot
decode the compressed fixtures (no JPEG/JPEG-LS/JPEG 2000/RLE plugin in
this venv); for those, ground truth is the pre-encoding array, verified
independently with ffmpeg/PIL (all four payloads decode byte-exact to the
original pattern — see §3).

## 3. Transfer syntaxes — claimed vs actually exercised

Fixtures: own generator `~/workspace/.verify-tmp/w2/gen_fixtures.py`
(64×64 two-block pattern: left stored 50, right stored 200, 8-bit;
or left 1000 / right 3000, 16-bit; slope 1, intercept 0 unless noted).
Headless probe: `w2_probe1.mjs` + `w2_probe1b.mjs` (fresh browser context
per file; verdict = renders the known pattern, or refuses explicitly).

| Transfer syntax | UID | Main-path result (this audit) | Evidence |
|---|---|---|---|
| Implicit VR LE | 1.2.840.10008.1.2 | DECODES (all shipped datasets; pydicom-exact) | decode 45/45; probe1 |
| Explicit VR LE | 1.2.840.10008.1.2.1 | DECODES (markers HU 76 via ROI/screenshot) | probe1 PASS, std 7.4 |
| Explicit VR BE | 1.2.840.10008.1.2.2 | DECODES (markers HU 76) | probe1 PASS, std 7.4 |
| Deflated Explicit VR LE | 1.2.840.10008.1.2.1.99 | NOT SUPPORTED — explicitly refused at parse: `Not a readable DICOM file: dicomParser.parseDicom: no inflater available to handle deflate transfer syntax` | probe1; finding A2-03 (wording) |
| RLE Lossless | 1.2.840.10008.1.2.5 | DECODES (left/right saturate as expected; pydicom cross-check exact 1000/3000) | probe1 PASS |
| JPEG Baseline | 1.2.840.10008.1.2.4.50 | DECODES (left dark grey 50, right light grey 200; screenshot L≈39 R≈152 incl. letterbox) | probe1 PASS; visually inspected |
| JPEG Lossless, Non-Hierarchical, Process 14 (Selection Value 1) | 1.2.840.10008.1.2.4.57 | **DECODES TO BLACK — silent black viewport, no error** (see finding A2-01) | probe1 std 12.1, visually black; probe3 12 s re-probe: still black (std 12.1, mean 1.7); ROI stats refuse with `computeRoiStats: values.length (12288) !== rows * cols (4096)` — the decode yields 3× the expected pixel count |
| JPEG Lossless, Non-Hierarchical (Process 14) | 1.2.840.10008.1.2.4.70 | NOT EXERCISED — no fixture produced (ffmpeg `ljpeg` emits 4.57, not 4.70; PIL has no lossless-JPEG encoder) | NOT_VERIFIED |
| JPEG-LS Lossless | 1.2.840.10008.1.2.4.80 | DECODES (identical render to JPEG Baseline on the flat pattern) | probe1 PASS |
| JPEG 2000 Lossless | 1.2.840.10008.1.2.4.90 | DECODES (identical render on the flat pattern) | probe1 PASS |
| Unknown / unassigned | 1.2.840.10008.1.2.4.99 | EXPLICIT ERROR in viewport: `Could not load stack: the first image failed to decode (unsupported transfer syntax or corrupt data).` — study entry still shows `Slice 1 / 1` | probe1 + probe1b 10 s re-probe; AUD-10 CONFIRMED-FIXED |

Notes:
- The three lossless/lossy renders that look identical (Baseline,
  JPEG-LS, JPEG 2000: std 86.0, L 38.7, R 152.3) are expected to agree
  on this fixture: a flat two-block image whose step falls on a DCT
  block boundary decodes to exactly 50/200 under every codec, and the
  independent ffmpeg/PIL decodes confirmed byte-exact equality with the
  original pattern for all four payloads.
- The loader's dispatch table (`decodeImageFrame.js` in the installed
  dicom-image-loader 5.24.0) lists 4.57 and 4.70 separately and rejects
  anything else with `No decoder for transfer syntax …`. WASM decoder
  chunks are bundled (`charlswasm`, `libjpegturbowasm`,
  `openjpegwasm`, `openjphjs`, `jpegxlwasm`), which is consistent with
  — but not proof of — the decode results above; the table above rests
  on the headless renders, not on the bundle listing.
- `apps/viewer/README.md`'s transfer-syntax table is stale relative to
  this audit: it still describes the unknown-TS case as "STILL OPEN"
  (pre-remediation) and does not mention 4.57, Deflated, or MONOCHROME1.
  The README was not updated after the remediation it cites.

## 4. Pixel formats and DICOM features

All verified headlessly in probe1 (screenshot halves + channel means;
MONO1/MONO2 compared directly):

| Feature | Result |
|---|---|
| Bits Allocated 8 / 16 | decode; 16-bit values exact vs pydicom |
| Bits Stored 12 / HighBit 11 | DECODES (500 / 3500) |
| Signed pixel data (PixelRepresentation 1) | DECODES, left −500 dark, right +500 bright |
| MONOCHROME2 | DECODES |
| MONOCHROME1 | **DECODES WITH WRONG POLARITY — rendered identically to MONOCHROME2** (finding A2-02; P1). Loader sets `invert` for MONOCHROME1 (`createImage.js:266`); the app overwrites it with its own `invert: false` via `viewport.setProperties` on every VOI change, and never reads the image's photometric invert. Same defect in PNG export (`App.tsx:2315` inverts only on the app's own flag). |
| RGB colour | DECODES correctly (left red-dominant r=189/b=1, right blue-dominant r=1/b=190) |
| Pixel Padding Value (0028,0120)=0 | DECODES (1000/3000); no corruption observed |
| Rescale Slope/Intercept (incl. slope 2, 0.5; intercept −100, 0) | single rescale proven end to end (AUD-07, all 4 matrix variants exact in the UI: 1224/562/1024/2248 HU) |
| Modality LUT / VOI LUT / RWVM sequences present | import succeeds; pixels read as stored×slope+intercept (1000/3000). The sequences are **not applied** (no code reads them) and their presence does not break import. Whether a non-identity Modality LUT should change the displayed values is untested — no non-identity LUT fixture was produced (finding A2-04, P3). |
| Functional groups (Per-Frame/Shared) | not read; no multiframe functional-group fixture exists. Enhanced MR/CT objects that carry geometry only in functional groups would import as uncalibrated. NOT_VERIFIED (finding A2-05, P3). |
| Multiframe | imports as ONE image, frame 1 only; limitation stated in the UI (`Multiframe file (3 frames) — only frame 1 is displayed`). AUD-09 CONFIRMED-FIXED (as a stated limitation, not as multiframe support). |

## 5. Import robustness (re-checked)

| Case | Result |
|---|---|
| Truncated file (2048 B, DICM header, PixelData cut off) | Refused with explicit error, never listed. B-06 CONFIRMED-FIXED. |
| No PixelData | Refused with explicit error, never listed. B-07 CONFIRMED-FIXED. |
| Empty (0-byte) file | Refused with explicit error, never listed. |
| Non-DICOM text file | Refused: `Not a readable DICOM file: … DICM prefix not found`. |
| Duplicate SOP UID (re-import ×2) | `Skipped 5 duplicate files (same SOP Instance UID already imported)`; stack stays `Slice 1 / 5`. B-03 CONFIRMED-FIXED. |
| Missing IPP / zero PixelSpacing | Imports; `uncalibrated — pixels only` badge + import warning naming the missing geometry. DIC-03 CONFIRMED-FIXED. |
| File with no SOP Instance UID, imported twice | **Doubles the stack silently** — `Slice 1 / 2`, no warning, no dedupe (finding A2-08, P2). `checkImportBatch` accepts SOP-less files "on their own merits" and `groupIntoStudies` has no dedupe key for them. |
| Oversized file (>1 GiB / very large multiframe) | NOT_VERIFIED headlessly in this workstream (no such fixture run; the 200-slice series and 260-slice cache-eviction series are covered by other workstreams). The import path has no explicit file-size guard in `dicom.ts`; the only size cap found is the desktop IPC 1 GiB cap (out of this workstream's scope). |

## 6. Study / series grouping and patient identity

- Grouping is by Study/Series UID; geometry sort is by IPP projected
  onto the slice normal (unit-tested, 36/36 geometry tests pass in
  this workstream's re-run; shuffled import verified headless by the
  marker-slice check in probe2).
- `checkImportBatch` + `verifyNoMixing` (wired into the production
  import path at `App.tsx:2847-2856`) were re-verified headlessly:
  - Same SOP UID, conflicting PatientID → refused, both IDs named.
    B-13 (PID-03) CONFIRMED-FIXED.
  - Same Study UID, new series, conflicting PatientID → refused, both
    IDs named. B-13 (PID-04) CONFIRMED-FIXED.
  - Same SOP UID filed under a different Study UID → conflict (code
    path inspected; not separately headless-tested — see §8).
  - Same Series UID carrying CT + MR → visible warning naming both
    modalities, files still accepted. ADV-01 CONFIRMED-FIXED (as a
    warning, per its remediation design).
- Patient identity keys on the PatientID **string only**:
  IssuerOfPatientID (0010,0021) is never read (grep: zero hits in
  `apps/viewer/src`). Two files with the same PatientID string under
  different issuers merge silently (probe3 §C). Finding A2-06.
- A file with no PatientID never conflicts with one that has one
  (by design in the gate; missing data is not conflicting data).
- No patient/study/series/frame mis-association was observed in any
  headless run: measurements are keyed by imageId + study/series/SOP
  UIDs, and `verifyNoMixing` re-checks measurement→SOP→study
  ownership on every import.

## 7. Caching / export input (engine side)

- LRU cache accounting uses real decoded bytes
  (`getPixelData().byteLength`); eviction behaviour is W5/W3 scope and
  was not re-driven here.
- PNG export input is the loader's already-rescaled pixel data through
  the current VOI (`mapPixelToDisplay`) on a 2D canvas — never a WebGL
  readback. Export does **not** apply the display flip/rotation (see
  finding A2-07 in the rendering doc; verified in probe3 §B).
- Thumbnails: uncompressed MONOCHROME1/2 only, with the MONOCHROME1
  inversion applied correctly there (`dicom.ts:670`) — i.e. the
  thumbnail path handles MONOCHROME1 while the main viewport does not
  (A2-02).

## 8. What was NOT verified (Phase 3)

- JPEG Lossless 4.70 (no encoder available in this VM for a genuine
  4.70 payload); JPEG Baseline 12-bit (4.51), JPEG-LS Near-Lossless
  (4.81), JPEG 2000 lossy (4.91), HTJ2K (4.201–4.203), JPEG XL
  (4.110–4.112), MPEG/video transfer syntaxes — no fixtures, no claim.
- Real clinical DICOM (all data synthetic); non-CT modalities beyond
  the synthetic MR-modality label in the ADV-01 fixture; enhanced
  multi-frame objects with functional-group geometry.
- Live PACS / DICOMweb loading of these syntaxes (mock gateway only,
  W5 scope); DICOMweb WADO-RS transfer-syntax behaviour.
- Oversized files, very large multiframe series, mixed-modality
  studies beyond the ADV-01 pair.
- GSDF / display calibration (out of scope by design).

## 9. Findings in this document's scope

| ID | Severity | Title |
|---|---|---|
| A2-01 | P1 | JPEG Lossless 1.2.840.10008.1.2.4.57 decodes to a silent black viewport |
| A2-02 | P1 | MONOCHROME1 images display with inverted (wrong) polarity in the main viewport and PNG export |
| A2-03 | P3 | Deflated transfer syntax unsupported; refusal message mislabels a valid DICOM file as "not a readable DICOM file" |
| A2-04 | P3 | Modality LUT / VOI LUT / RWVM sequences are never read; a non-identity LUT would be silently ignored |
| A2-05 | P3 | Functional-group geometry not read; enhanced objects would import as uncalibrated with no specific warning |
| A2-06 | P2 | IssuerOfPatientID ignored — same PatientID under different issuers merges silently |
| A2-08 | P2 | File with no SOP Instance UID cannot be deduped — importing it twice doubles the stack silently |
| A2-10 | P3 | `apps/viewer/README.md` transfer-syntax table is stale (still says unknown-TS is "STILL OPEN"; omits 4.57, Deflated, MONOCHROME1 status) |

Full reproduction, evidence, and proposed corrections: `audit/findings/w2.csv`.
Prior findings re-checked here: B-03 CONFIRMED-FIXED, B-06
CONFIRMED-FIXED, B-07 CONFIRMED-FIXED, B-13 CONFIRMED-FIXED,
AUD-07 CONFIRMED-FIXED, AUD-09 CONFIRMED-FIXED (stated limitation),
AUD-10 CONFIRMED-FIXED, DIC-03 CONFIRMED-FIXED, ADV-01
CONFIRMED-FIXED (warning, as designed).
