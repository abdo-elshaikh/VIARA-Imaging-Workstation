# 07 — Pixel Decoding Validation (Phase 3)

**Workstream:** W2 (independent). **Audited dist:**
`apps/viewer/dist/assets/index-DpX6Fojy.js`, md5
`81e952c233c0cc0323137fa7de9a6034` (verified unchanged before/after).
**Date:** 2026-12-01. **Method:** independent reference decoder
(pydicom 3.0.2 in `datasets/.venv`) + own fixtures + headless renders of
the exact dist. Pixel values were never judged by visual similarity
alone: every numeric claim below is a pydicom recomputation, a UI
readout, or a screenshot pixel measurement.

## 1. Reference-decoder comparison (pydicom)

Own script `~/workspace/.verify-tmp/w2/w2_decode.py`:
**45/45 PASS** (results in `w2_decode_results.json`).

- Main phantom: stored values → HU via slope 1 / intercept −1024 are
  exact (markers 76, background −1024) on all 5 slices.
- ROI phantom: block 100 HU (n=4096), disk 50 HU (n=1257), inscribed
  r=16 ellipse n=797 mean 50, background −1024 — all exact.
- Rescale matrix: all four (slope, intercept) pairs exact in pydicom
  and exact in the UI (see §3).
- Volume phantom: sphere 4169 voxels; MIP 100, MinIP −1024,
  AvgIP full slab −40.5 — exact.
- Own fixtures: EVRLE/EVRBE/Deflated markers HU 76; RLE exact
  1000/3000; signed −500/500; BitsStored-12 500/3500; LUT fixture
  1000/3000 — all exact in pydicom.
- Compressed payloads cannot be decoded by pydicom in this VM (no
  JPEG/JPEG-LS/JPEG 2000 plugin). Their ground truth is the
  pre-encoding array; independent ffmpeg/PIL decodes of all four
  payloads (JPEG Baseline, JPEG Lossless 4.57, JPEG-LS, JPEG 2000)
  reproduce the original 64×64 pattern **byte-exactly**. The viewer
  comparison for those four therefore runs against a verified
  ground-truth pattern, not against pydicom.

## 2. Viewer decode vs ground truth (headless, exact dist)

Probe: `w2_probe1.mjs` / `w2_probe1b.mjs` (fresh context per file;
screenshot statistics via PIL; ROI readouts where applicable).

| Input | Viewer decoded pixels vs ground truth | Verdict |
|---|---|---|
| Implicit VR LE (all shipped datasets) | exact (markers HU 76; ROI means exact) | PASS |
| Explicit VR LE | markers render; identical screenshot stats to Implicit (std 7.4) | PASS |
| Explicit VR BE | markers render; identical screenshot stats to Explicit LE | PASS |
| Deflated | refused at parse (no inflater); no pixels shown | explicit refusal (A2-03 wording) |
| RLE Lossless | renders; both halves saturate at the file's WW/WL as expected; pydicom cross-check exact | PASS |
| JPEG Baseline | left 50 → dark grey, right 200 → light grey; matches independent PIL decode | PASS |
| JPEG Lossless 4.57 | **black viewport; decoded values ~0** — still black after a 12 s wait (std 12.1, mean 1.7, both halves 1.7); no error, no page/console error. The ROI tool refuses with `computeRoiStats: values.length (12288) !== rows * cols (4096)` — the decode yields a 12288-value array for a 4096-pixel image (3×). The same payload decodes byte-exactly with ffmpeg, so the payload is valid and the failure is in the viewer's 4.57 decode path. | **FAIL — A2-01 (P1)** |
| JPEG-LS Lossless | renders identically to JPEG Baseline on the flat pattern; matches independent ffmpeg decode | PASS |
| JPEG 2000 Lossless | renders identically to JPEG Baseline on the flat pattern; matches independent ffmpeg decode | PASS |
| Signed 16-bit | left −500 black, right +500 white at the file's WW/WL | PASS |
| Bits Stored 12 | renders; values 500/3500 (both saturate at the file's window, as expected) | PASS |
| MONOCHROME2 | renders | PASS |
| MONOCHROME1 | renders **with MONOCHROME2 polarity** (both halves white; expected left white / right black) | **FAIL — A2-02 (P1)** |
| RGB | renders in colour (left red, right blue) | PASS |
| Pixel Padding 0 | renders; no corruption | PASS |
| VOI/Modality LUT/RWVM sequences present | renders as stored×slope+intercept; sequences not applied | PASS with limitation (A2-04) |
| Unknown transfer syntax 4.99 | explicit viewport error, no image | PASS (AUD-10 fixed) |

## 3. Rescale / VOI LUT correctness (single-rescale proof)

Browser ROI (rect over the 64×64 block), all four rescale-matrix
variants, re-run by this workstream (probe1b):

| Variant | Slope / intercept | Expected block HU | UI readout | Verdict |
|---|---|---|---|---|
| RS-S2 | 2 / −1024 | 1224 | mean 1224.0, SD 0.0, n=4096 | PASS |
| RS-S05 | 0.5 / 0 | 562 | mean 562.0, SD 0.0, n=4096 | PASS |
| RS-I100 | 1 / −100 | 1024 | mean 1024.0, SD 0.0, n=4096 | PASS |
| RS-S2I0 | 2 / 0 | 2248 | mean 2248.0, SD 0.0, n=4096 | PASS |

A double rescale would read 1496/1124/… and a missed rescale would
read the stored values; the UI reads the singly-rescaled HU exactly
in all four cases. The loader pre-scales (`preScale.scalingParameters`)
and the app applies rescale only when that record is absent
(`Viewport.tsx` `currentPixelData` / `finishRoi`) — the heuristic is
decided from the image's own record, not assumed. AUD-07
CONFIRMED-FIXED.

The file's own WindowCenter/WindowWidth are used as the initial VOI
(`App.tsx:1029-1030, 3001-3002`: first image's window values when
present, else default 400/40). The two-block fixtures (WC 125 / WW 250)
render at that window (status bar reads `WW 250 / WL 125`), and the
JPEG-Lossless black viewport also shows `WW 250 / WL 125` — the window
is applied; the pixel values themselves are ~0.

## 4. What the viewer does NOT decode (verified)

- Deflated transfer syntax: parse-time refusal (dicom-parser has no
  inflater in this build).
- Unknown transfer syntax: loader rejects (`No decoder for transfer
  syntax …`); the viewport shows the explicit `Could not load stack`
  error instead of an image.
- JPEG Lossless 4.57: the loader accepts the syntax (it is in the
  dispatch table) but the rendered pixels are ~0 — the failure is in
  the decode itself, not in syntax dispatch. The JS lossless decoder
  (`@cornerstonejs/jpeg-lossless-decoder-js`) is the suspect path; the
  bundled WASM `lossless-*` chunk is a separate decoder used for
  other paths. Root-cause isolation between the two is NOT_VERIFIED
  (would need a 4.70 fixture and worker-level tracing).

## 5. NOT_VERIFIED

- JPEG Lossless 4.70, JPEG Baseline 12-bit, JPEG-LS Near-Lossless,
  JPEG 2000 lossy, HTJ2K, JPEG XL, MPEG/video syntaxes.
- 12-bit JPEG baseline rendering, 16-bit JPEG lossless, multi-frame
  compressed data.
- Non-identity Modality/VOI LUT application (sequences parsed but not
  applied — no non-identity fixture produced).
- Real clinical images of any syntax (all data synthetic).
