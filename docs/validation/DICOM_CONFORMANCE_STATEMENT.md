# DICOM Conformance Statement — VIARA Imaging Workstation (v0.2.1)

**Document Status:** Engineering Qualification Artifact (`ENGINEERING_PROTOTYPE_ONLY`; NOT a cleared medical device; NOT authorized for clinical/diagnostic deployment).
**Application:** VIARA Imaging Workstation (`apps/viewer` + `apps/desktop`)  
**Rendering / Codec Foundation:** Cornerstone3D `5.24.0`, `@cornerstonejs/dicom-image-loader` `5.24.0`, `dicom-parser` `1.8.21`.

This document describes implementation scope and bounded engineering tests; it is not an independent DICOM conformance certification. The current release-hardening source includes a local ROI measurement-semantics correction, but has not completed exact-source CI, native Windows/Linux qualification, or clinical validation. Historical results on earlier commits must not be interpreted as qualification of the current candidate.

---

## 1. Implementation Model & Architecture

VIARA Imaging Workstation operates as a standalone DICOMweb and local-media workstation:

- **Web / Desktop Local Media Ingestion:** Local Part-10 files (`*.dcm`, `*.dicom`, extensionless Part-10 files) and `DICOMDIR` media directory sets (`1.2.840.10008.1.3.10`).
- **DICOMweb Services (RESTful PS3.18):**
  - **QIDO-RS (SCU):** Query studies, series, and instances (`GET /studies`, `/studies/{uid}/series`, `/studies/{uid}/series/{suid}/instances`).
  - **WADO-RS (SCU):** Retrieve instances (`application/dicom`, `multipart/related`) and frames (`application/octet-stream`).
  - **STOW-RS (SCU):** Store derived DICOM objects (`POST /studies` / `POST /studies/{uid}`, `multipart/related; type="application/dicom"`), e.g., DICOM Segmentation (SEG) objects.
- **Native DIMSE Networking (PS3.7 / PS3.8):** NOT implemented in the browser or Electron shell (`ADR-002`: DICOMweb-only workstation architecture; `C-ECHO`, `C-FIND`, `C-MOVE`, `C-GET`, `C-STORE` require a separate PACS/gateway tier such as Orthanc).

---

## 2. Supported SOP Classes

| SOP Class Name | SOP Class UID | Role | Notes |
|---|---|---|---|
| CT Image Storage | `1.2.840.10008.5.1.4.1.1.2` | SCU / Viewer | Calibrated 2D, MPR, 3D, Segmentation, Registration |
| Enhanced CT Image Storage | `1.2.840.10008.5.1.4.1.1.2.1` | SCU / Viewer | Frame-aware ingestion; Shared & Per-Frame Functional Groups |
| Legacy Converted Enhanced CT Image Storage | `1.2.840.10008.5.1.4.1.1.2.2` | SCU / Viewer | Shared & Per-Frame Functional Groups |
| MR Image Storage | `1.2.840.10008.5.1.4.1.1.4` | SCU / Viewer | 2D / MPR / Measurements |
| Enhanced MR Image Storage | `1.2.840.10008.5.1.4.1.1.4.1` | SCU / Viewer | Frame-aware ingestion; Per-frame IPP/IOP/Spacing & FrameTime |
| Enhanced MR Color Image Storage | `1.2.840.10008.5.1.4.1.1.4.3` | SCU / Viewer | Frame-aware ingestion |
| Legacy Converted Enhanced MR Image Storage | `1.2.840.10008.5.1.4.1.1.4.4` | SCU / Viewer | Shared & Per-Frame Functional Groups |
| Ultrasound Multi-frame Image Storage | `1.2.840.10008.5.1.4.1.1.3.1` | SCU / Viewer | Frame-aware cine (`FrameTime` / `CineRate`) |
| Ultrasound Image Storage | `1.2.840.10008.5.1.4.1.1.6.1` | SCU / Viewer | Single-frame 2D US |
| Digital X-Ray Image Storage - For Presentation | `1.2.840.10008.5.1.4.1.1.1.1` | SCU / Viewer | Calibrated / uncalibrated explicit handling |
| Computed Radiography Image Storage | `1.2.840.10008.5.1.4.1.1.1` | SCU / Viewer | 2D viewing & measurements |
| Secondary Capture Image Storage | `1.2.840.10008.5.1.4.1.1.7` | SCU / Viewer | Uncalibrated pixel-space measurements unless PixelSpacing present |
| X-Ray Angiographic / Radiofluoroscopic Image Storage | `1.2.840.10008.5.1.4.1.1.12.1`, `.2` | SCU / Viewer | Multiframe cine & functional groups |
| Segmentation Storage | `1.2.840.10008.5.1.4.1.1.66.4` | Export (Writer) / STOW-RS | Binary/multilabel Part-10 DICOM SEG export (`ExplicitVRLittleEndian`) |
| Media Storage Directory Storage (DICOMDIR) | `1.2.840.10008.1.3.10` | FSR (Reader) | `DirectoryRecordSequence` (`PATIENT`/`STUDY`/`SERIES`/`IMAGE`) |

---

## 3. Transfer Syntax Qualification Matrix

| Transfer Syntax Name | UID | Support Status | Verification Basis |
|---|---|---|---|
| Implicit VR Little Endian | `1.2.840.10008.1.2` | **SUPPORTED & QUALIFIED** | `pydicom` + headless Chromium pixel parity |
| Explicit VR Little Endian | `1.2.840.10008.1.2.1` | **SUPPORTED & QUALIFIED** | `pydicom` + headless Chromium pixel parity |
| Explicit VR Big Endian (Retired) | `1.2.840.10008.1.2.2` | **SUPPORTED WITH LSB HIGH-BIT & LENGTH GUARD** | Validated for uncompressed pixel-length bounds (including legal single-byte even padding), byte-swapped stored pixel capture, `BitsStored` masking, and `PixelRepresentation` sign extension; requires LSB-aligned `HighBit = BitsStored - 1` (non-standard shifted `HighBit` is explicitly refused rather than guessed) |
| Deflated Explicit VR Little Endian | `1.2.840.10008.1.2.1.99` | **SUPPORTED & QUALIFIED** | In-app cooperative streaming inflate (`pako.Inflate` raw deflate) + rebuild as Explicit VR Little Endian with DICOM PS3.5 Annex A.5 single trailing `0x00` odd-length padding acceptance, nonzero/excess trailing-byte rejection, inflated byte cap enforcement, and active `AbortController` mid-decompression cancellation (v0.2.1, IMG-04). |
| RLE Lossless | `1.2.840.10008.1.2.5` | **SUPPORTED & QUALIFIED** | `pydicom` + headless Chromium pixel parity |
| JPEG Baseline (Process 1, 8-bit) | `1.2.840.10008.1.2.4.50` | **SUPPORTED & QUALIFIED** | `pydicom` / Pillow + headless Chromium pixel parity |
| JPEG Extended (Process 2 & 4) | `1.2.840.10008.1.2.4.51` | **UNPROBED** | No probe file in the qualification suite; NOT claimed as supported until verified (RB-B-12) |
| JPEG Lossless, Non-Hierarchical (14) | `1.2.840.10008.1.2.4.57` | **SUPPORTED WITH PIXEL-COUNT GUARD** | Decoded frame length is validated against the DICOM header's SamplesPerPixel; a component-count mismatch (e.g. 3-component JPEG vs SPP=1) is refused loudly with the reason named, never silently shown as black (Phase 3, RB-B-05) |
| JPEG Lossless SV1 (Process 14, First-Order) | `1.2.840.10008.1.2.4.70` | **SUPPORTED & QUALIFIED** | GDCM / `pydicom` + headless Chromium pixel parity |
| JPEG-LS Lossless | `1.2.840.10008.1.2.4.80` | **SUPPORTED & QUALIFIED** | CharLS WASM + `pydicom` pixel parity |
| JPEG-LS Near-Lossless | `1.2.840.10008.1.2.4.81` | **UNPROBED** | No probe file in the qualification suite; NOT claimed as supported until verified (RB-B-12) |
| JPEG 2000 Lossless | `1.2.840.10008.1.2.4.90` | **SUPPORTED & QUALIFIED** | OpenJPEG WASM + `pydicom` pixel parity |
| JPEG 2000 Lossy | `1.2.840.10008.1.2.4.91` | **SUPPORTED-LOSSY** | OpenJPEG WASM decoder; verified EXACT vs `pydicom` (RB-B) |
| JPEG 2000 Part 2 / HTJ2K | `1.2.840.10008.1.2.4.92` / `.93` | **UNPROBED** | No probe file in the qualification suite; NOT claimed as supported until verified (RB-B-12) |
| HTJ2K | `1.2.840.10008.1.2.4.201`–`.203` | **UNPROBED** | No probe file in the qualification suite; NOT claimed as supported until verified (RB-B-12) |
| JPEG-XL Lossless | `1.2.840.10008.1.2.4.110` | **SUPPORTED** | Verified via cross-encoding md5 match vs the canonical gradient (RB-B) |
| JPEG-XL Lossy / Recompression | `1.2.840.10008.1.2.4.111` / `.112` | **UNPROBED** | No probe file in the qualification suite; NOT claimed as supported until verified (RB-B-12) |
| Unrecognized / Private Transfer Syntaxes | Any other UID | **EXPLICITLY REFUSED** | Refused at import naming the unsupported Transfer Syntax UID |

---

## 4. Photometric, Pixel & LUT Behavior

- **Photometric Interpretations:** `MONOCHROME1` (polarity inverted automatically so minimum stored pixel renders brightest, preserved in PNG export), `MONOCHROME2`, `RGB` (interleaved and planar), `YBR_FULL` / `YBR_FULL_422` (via Cornerstone color conversion with double-conversion guard), and `PALETTE COLOR` (decoded RGB/RGBA display probe and export). Pixel Probe renders `RGB(r, g, b)` for multi-channel color images (never `HU`), PNG export preserves true color channels bypassing grayscale WW/WL windowing, and scalar intensity ROI statistics are explicitly disabled on color images.
- **Bit Containers & HighBit Conformance:** Supports 8-bit and 16-bit integer containers (`BitsAllocated` `8`/`16`, `1 <= BitsStored <= BitsAllocated`, LSB-aligned `HighBit = BitsStored - 1`) with `BitsStored` masking and two's-complement sign extension across Little Endian and Explicit VR Big Endian stored pixel paths; shifted non-LSB `HighBit` layouts, truncated PixelData, and trailing oversized pixel buffers are refused fail-closed.
- **Signedness (`PixelRepresentation` `0028,0103`):** Both unsigned (`0`) and two's-complement signed (`1`) 8/16-bit integer pixels are preserved in viewport rendering, thumbnail generation, Modality/VOI LUT evaluation, and ROI statistics.
- **Pixel Padding (`0028,0120` / `0028,0121`):** Captured as a compact pre-transform 1-bit-per-pixel mask (`Uint8Array`) with explicit cache-eviction/study-close lifecycle before any irreversible Modality LUT mapping (preventing many-to-one LUT collisions), and excluded uniformly from ROI statistics, MPR volumes, threshold/region-grow segmentation, and thumbnail auto-windowing (v0.2.1, IMG-03).
- **Modality LUT (`0028,3000`) & VOI LUT (`0028,3010`):**
  - Descriptor `[count, firstMapped, bitsPerEntry]` and `LUTData` length/bounds (`US`/`SS`/`OW`) are validated at import.
  - **Corrupt or incomplete LUT sequences are refused at import** (fail-closed) rather than silently displaying misleading pixel intensities.
  - Validated Modality LUTs are applied uniformly across display, pixel probe, ROI, MPR, segmentation, and PNG export: when mapped outputs exceed the decoded array's numeric bounds (e.g., 8-bit pixels mapped to >255 or signed values), the pixel representation promotes cleanly to a safe typed array (`Uint16Array`, `Int16Array`, `Int32Array`, or exact-integer `Float32Array` within `±16,777,216`; v0.2.1, IMG-02), failing closed only if an exact representation cannot be guaranteed.
  - Validated VOI LUTs are applied by the display and PNG export uses the same VOI transform; pixel probe / ROI values operate in modality units unless RWVM applies.
- **Real World Value Mapping (`0040,9096`):** Top-level, Shared Functional Groups `(5200,9229)`, and Per-Frame Functional Groups `(5200,9230)` linear mappings (`Slope`/`Intercept`, stored-value first/last mapped bounds, and measurement units) are evaluated **independently on stored pixel values** per DICOM PS3.3 C.7.6.16.2.11.1.1 — never chained after Modality LUT or Rescale Slope/Intercept (v0.2.1, IMG-01). Measurement-unit identity uses the coded value form and coding-scheme identity; Code Meaning is not substituted for a missing Code Value. Malformed mandatory linear attributes, unsupported nonlinear LUT mappings (`0040,9212`), and overlapping multi-item mappings fail loudly without silent identity defaults.
- **Quantitative ROI statistics:** Pixel padding is excluded before validating measurement semantics. Every included pixel must share one measurement source; RWVM values must also have a valid coded unit identity and come from the same Real World Value Mapping Sequence item. Consequently, an ROI crossing distinct RWVM items is rejected even when the displayed unit strings match, and RWVM/modality or measurement/display mixtures are rejected with an actionable message. The conservative same-item rule avoids assuming that matching unit codes identify matching quantities; `Quantity Definition Sequence` describes mapped pixel values, not derived ROI aggregates. Saved ROI JSON retains coded unit identity and measurement source. Synthetic numerical and headless-browser regressions cover this behavior; broader vendor, modality, and clinical-dataset qualification remains open.

---

## 5. Patient Identity & Isolation Rules

- Study grouping uses `StudyInstanceUID (0020,000D)` and `SeriesInstanceUID (0020,000E)`.
- Intra-study conflict detection refuses mismatched `PatientID (0010,0020)` or conflicting `IssuerOfPatientID (0010,0021)` / `IssuerOfPatientIDQualifiersSequence (0010,0024)`.
- Cross-study comparison (`canCompare` / `resolveSamePatient`) fails closed unless both studies share an exact `PatientID` AND complete assigning authority (or resolve through a configured `EnterpriseIdentityMapping` within the same `tenantId` / `branchId`). `PatientName` is never used as an identity match.

---

## 6. Known Out-of-Scope / Gated Capabilities

- **PET SUV Quantification, Mammography CAD/Workflows, Deformable Registration:** Intentionally disabled/not activated in clinical mode without dedicated regulatory & physics qualification.
- **Display Calibration:** Standard sRGB browser display; DICOM Part 14 GSDF hardware calibration is outside software control and must be verified on target diagnostic monitors.
