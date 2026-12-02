# VIARA Imaging Workstation

> **PROTOTYPE — NOT FOR CLINICAL USE (`ENGINEERING_PROTOTYPE_ONLY` / Gate H FAIL)**
>
> This software has **no regulatory clearance**, no ISO 14971 risk-management file, no IEC 62304 / IEC 62366-1 lifecycle approval, and has not been evaluated on real hospital PACS or clinical patient cohorts. It must **never** be used for medical diagnosis, clinical decision-making, or patient care.

![VIARA Imaging Workstation — 1440x900 2x2 Layout](artifacts/audit/screenshots/after-new/desktop-1440x900.png)

## Overview

VIARA Imaging Workstation (`v0.1.0`) is a multi-mode medical imaging engineering prototype built with **React 18.3**, **TypeScript 5.9**, **Cornerstone3D 5.24**, and **Electron 45** across three execution modes:

- **Web Viewer (`?mode=web`)**: Multi-viewport DICOM workstation with single-row `44 px` clinical toolbar, collapsible Series Browser & Inspector, custom `R×C` grids (`1×1`..`4×4`) + fullscreen (`F`/`Esc`), dark clinical themes, and English/Arabic i18n (chrome RTL while keeping medical image canvases strictly `ltr`).
- **Desktop Workstation (`apps/desktop`)**: Hardened Electron 45 shell (`contextIsolation`, `sandbox`, strict IPC file allow-listing, navigation policy) with native file/folder dialogs and Windows NSIS installer packaging (`VIARA Desktop Workstation-0.1.0-setup.exe` built on a Windows host; recorded by hash only in `VIARA/release-manifest.json` — the artifact is not in this repo and was not verified here, so B-16 is not closed).
- **Patient Viewer (`?mode=patient`)**: Responsive, read-only bilingual (`en`/`ar`) single-study viewer enforcing launch-scoped authorization (`launch.ts` / `modes.ts`).

---

## Implemented Capabilities

### Core DICOM & Viewport Workspace
- **Full Multi-Frame & Media Ingestion (`parseDicomFrames`, `dicomdir.ts`)**: Single-frame & multi-frame DICOM (Enhanced CT/MR functional groups, US Cine frame timing), plus `DICOMDIR` Basic Directory IOD resolution.
- **Photometric & LUT Qualification (`photometric.ts`, `lut.ts`)**: `MONOCHROME1`/`MONOCHROME2` polarity preservation, decoded pixel-count integrity checks (catching malformed JPEG Lossless payloads), transfer-syntax allow-list enforcement, and validated non-identity Modality LUT / VOI LUT evaluation.
- **Patient Identity Isolation (`patientIdentity.ts`, `annotationScope.ts`)**: Compound `(PatientID, IssuerOfPatientID)` key, SHA-256 content-hash deduplication for SOP-less objects, and strict staff/patient annotation scoping.
- **Measurement & Inspection Tools (`measurements.ts`, `Viewport.tsx`)**: Distance, Angle, Cobb Angle, Bidirectional long/short axis, Ellipse / Rectangle / Polygon / Freehand ROIs (mean/min/max/SD in Modality-LUT calibrated units), `2.5×` Magnify lens, Pixel Probe (intensity + LPS coordinates), calibrated `50 mm` scale indicator, configurable overlays, and per-study persistence (`IndexedDB` / `localStorage` fallback).

### Advanced Imaging & Export
- **MPR, Double-Oblique & CPR (`mpr.ts`, `cpr.ts`, `ObliqueCprPane.tsx`)**: Axial / Coronal / Sagittal synchronized crosshairs, `MIP`/`MinIP`/`AvgIP` slab projections, arbitrary Double-Oblique trilinear reslicing with live oblique distance/angle measurement, Catmull-Rom + Bishop parallel-transport Straightened/Stretched CPR, and 3D Dijkstra vessel centerline extraction.
- **Multilabel Segmentation & Standard Exports (`segmentation.ts`, `dicomSeg.ts`, `export.ts`)**: Thresholding, 3D region growing, brush/erase with undo, `6`/`26`-connected component labeling, keep-largest cleanup, watertight LPS binary `.stl` surface mesh generation, Part-10 **Binary DICOM SEG** (`1.2.840.10008.5.1.4.1.1.66.4`) export (verified with `pydicom`), and dual-chunk (`tEXt` + `iTXt`) transform-aware PNG export.
- **Registration & Fusion (`registration.ts`, `fusion.ts`, `FusionView.tsx`)**: 3-point basis and global least-squares Horn/Kabsch SVD rigid & affine registration with `alpha`, `checkerboard`, `difference`, and `hot` fusion modes.
- **DICOMweb PACS Client (`dicomweb.ts`)**: `QIDO-RS`, `WADO-RS`, and `STOW-RS` (`storeInstances` multipart upload) tested against `apps/viewer/tests/mock-dicomweb-server.mjs`.

### Explicitly Gated Capabilities & Architectural Boundaries
- **High-Risk Unqualified Features (`apps/viewer/src/lib/clinicalGates.ts`)**: `pet-suv`, `deformable-registration`, and `mammography-diagnostic` remain **disabled (`DISABLED_UNQUALIFIED`)** until dedicated physics/phantom and clinical validation is completed.
- **DIMSE (`DIMSE_ARCHITECTURAL_BOUNDARY`)**: Native DIMSE (`C-ECHO`/`C-FIND`/`C-MOVE`/`C-STORE`) requires a DICOMweb PACS gateway; browsers cannot open raw DICOM UL TCP sockets.
- **Linux AppImage (`VIARA/builds/linux/README.md`)**: Native Linux packaging built in this VM in Phase 5 (`npm run dist:linux` from the final dist `index-CdvEGHc6.js`) — AppImage 128,761,832 bytes, md5 `3cf57e84ba897685eb6928f80374a480`, smoke exit 0, upgrade/rollback verified. The AppImage is a gitignored build output (see `VIARA/builds/linux/README.md`).

---

## Repository Layout

| Path | Contents |
|---|---|
| `apps/viewer` | React/TypeScript Cornerstone3D imaging workstation (`v0.1.0`) |
| `apps/desktop` | Electron 45 desktop wrapper, IPC/navigation security modules, NSIS build config |
| `datasets` | Synthetic CT/MR/US/tilted/compressed/vessel phantoms + Python ground-truth validators |
| `audit` | Reconciled QA registers (`MASTER_FINDINGS`, `REMEDIATION`, `FEATURE_PARITY`, `RTM`, `DESIGN_ACCEPTANCE`, `EVIDENCE`), acceptance & blockers reports |
| `docs/validation` | [DICOM Conformance Statement (`v0.1.0`)](docs/validation/DICOM_CONFORMANCE_STATEMENT.md) & validation documentation |
| `artifacts` | Multi-resolution UI screenshots (`after-new/`), layout/functional metrics, 50–5000 image scale benchmarks |
| `deployment` | Nginx + CSP configuration & Docker Compose setup for static hosting + mock DICOMweb gateway |
| `scripts`, `tests`, `packages`, `services` | Verification gates, `NOTICE` generators, shared configs |
| `VIARA` | Reproducible release manifests, reconciled registers (Phase 5 merge: MASTER == REMEDIATION, 0 divergent rows), `SHA256SUMS` (in-repo entries verify with `sha256sum -c`; Windows installer recorded by hash only — see `VIARA/release-manifest.json`). Note: `builds/` (web dist copy + Linux AppImage) is gitignored build output that exists on disk in the delivery staging layout, not in Git. |

---

## Build & Verification Commands

### Viewer (Web)
```powershell
cd apps/viewer
npm install --legacy-peer-deps
npx tsc -b
npm test                    # 52 test files, 835 tests
npm run build:verified      # Vite production build + Chromium mount-gate check
```

### Desktop (Windows)
```powershell
cd apps/desktop
npm install
npm run typecheck
npm run test:ipc-validation       # 15/15 PASS
npm run test:navigation-policy    # 7/7 PASS
npm run dist:win-installer        # Outputs apps/desktop/release/VIARA Desktop Workstation-0.1.0-setup.exe
```

### Independent Python Ground-Truth & Vulnerability Checks
```powershell
python datasets/validate_geometry.py      # 47/47 PASS
python datasets/validate_volume.py        # 36/36 PASS
python datasets/validate_comparison.py    # 10/10 PASS
python datasets/validate_large_series.py  # 15/15 PASS
node audit/remediation/osv-scan.mjs       # viewer: 0/261 vulnerabilities
```

---

## Verified Baseline Summary

| Check | Result |
|---|---|
| Viewer TypeScript (`npx tsc -b`) | **0 errors** |
| Viewer Unit & Component Suite (`npm test`) | **52 / 52 files, 835 / 835 tests PASS** |
| Final viewer dist | `index-CdvEGHc6.js`, md5 `7231b5c063e260d9b8057a8dadb8d4ec` (rebuilt byte-identical, mount gate PASS) |
| Desktop IPC & Navigation Policy | **15 / 15 PASS**, **7 / 7 PASS**, Linux AppImage smoke exit **0** (mounted, 0 page errors); upgrade 0.1.0 → 0.1.1 → 0.1.0 **PASS** |
| Headless harnesses | **370 / 370 PASS** (Phase 4 final sweep, same dist) |
| Windows installer | v0.1.0 built on a Windows host; recorded by hash only (`985a4ad8…`, 124,139,168 B) — artifact NOT IN REPO; smoke/IPC/nav-tested on the host, uploaded as GitHub Release v0.1.0 asset (v0.1.0 B-16 closed by the user's own evidence; 0.2.0 installer still pending) |
| Python Independent Validators | **108 / 108 PASS** |
| Chromium Multi-Resolution UI (`1280×720`..`3840×2160` + `390×844`) | **0 px overflow**, **0 clipped buttons**, `44 px` primary toolbar |
| OSV Dependency Scan | **0 / 261** viewer, **0 / 266** desktop (0 hits total after npm overrides `minimatch@11.0.8` + `tar@8.0.2`; pre-override desktop had 19 advisories) |
| Clinical / Regulatory Status | **`ENGINEERING_PROTOTYPE_ONLY` (Gate H FAIL)** |
