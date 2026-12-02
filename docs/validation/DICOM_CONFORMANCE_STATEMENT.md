# DICOM Conformance Statement — VIARA Imaging Workstation (v0.1.0-qual)

**Document Status:** Engineering Qualification Artifact (NOT a cleared medical device; NOT authorized for clinical/diagnostic deployment).  
**Application:** VIARA Imaging Workstation (`apps/viewer` + `apps/desktop`)  
**Rendering / Codec Foundation:** Cornerstone3D `5.24.0`, `@cornerstonejs/dicom-image-loader` `5.24.0`, `dicom-parser` `1.8.21`.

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
| Explicit VR Big Endian (Retired) | `1.2.840.10008.1.2.2` | **SUPPORTED** | Cornerstone decoder |
| Deflated Explicit VR Little Endian | `1.2.840.10008.1.2.1.99` | **SUPPORTED & QUALIFIED** | In-app inflate (raw deflate, fflate) + rebuild as Explicit VR Little Endian; pixel md5 verified vs `pydicom` (Phase 3, D-03). Files whose dataset cannot be inflated are refused with the failure named |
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

- **Photometric Interpretations:** `MONOCHROME1` (polarity inverted automatically so minimum stored pixel renders brightest, preserved in PNG export), `MONOCHROME2`, `RGB` (interleaved and planar), `YBR_FULL` / `YBR_FULL_422` (via Cornerstone color conversion). `PALETTE COLOR` is **UNPROBED** — no probe file in the qualification suite; NOT claimed as supported until verified (RB-B-12).
- **Signedness (`PixelRepresentation` `0028,0103`):** Both unsigned (`0`) and two's-complement signed (`1`) 8/16-bit integer pixels are preserved in viewport rendering, thumbnail generation, Modality/VOI LUT evaluation, and ROI statistics.
- **Pixel Padding (`0028,0120` / `0028,0121`):** Parsed with image signedness and excluded from ROI statistics and thumbnail auto-windowing.
- **Modality LUT (`0028,3000`) & VOI LUT (`0028,3010`):**
  - Descriptor `[count, firstMapped, bitsPerEntry]` and `LUTData` length/bounds are validated at import.
  - **Corrupt or incomplete LUT sequences are refused at import** (fail-closed) rather than silently displaying misleading pixel intensities.
  - Validated Modality LUTs are applied to the display (in place, before first render) and to pixel probe / ROI values alongside `RescaleSlope` / `RescaleIntercept` (when a rescale is present it wins over the Modality LUT for both display and measurement; Phase 3, RB-B-03).
  - Validated VOI LUTs are applied by the display and the probe / ROI values use the SAME transformed values the display shows, sampled with the Cornerstone VOI-LUT sampler over the current window width/center (Phase 3, D-02).
- **Real World Value Mapping (`0040,9096`):** Linear mappings (`Slope` / `Intercept` + units) are applied to pixel probe and ROI values in real-world units, with a visible note naming the mapping (Phase 3, D-01); non-linear RWVM LUT tables (`0040,9212`) are refused explicitly at import to prevent misleading quantitative readouts.

---

## 5. Patient Identity & Isolation Rules

- Study grouping uses `StudyInstanceUID (0020,000D)` and `SeriesInstanceUID (0020,000E)`.
- Intra-study conflict detection refuses mismatched `PatientID (0010,0020)` or conflicting `IssuerOfPatientID (0010,0021)` / `IssuerOfPatientIDQualifiersSequence (0010,0024)`.
- Cross-study comparison (`canCompare` / `resolveSamePatient`) fails closed unless both studies share an exact `PatientID` AND complete assigning authority (or resolve through a configured `EnterpriseIdentityMapping` within the same `tenantId` / `branchId`). `PatientName` is never used as an identity match.

---

## 6. Known Out-of-Scope / Gated Capabilities

- **PET SUV Quantification, Mammography CAD/Workflows, Deformable Registration:** Intentionally disabled/not activated in clinical mode without dedicated regulatory & physics qualification.
- **Display Calibration:** Standard sRGB browser display; DICOM Part 14 GSDF hardware calibration is outside software control and must be verified on target diagnostic monitors.
