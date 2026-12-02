# VIARA Imaging Workstation

> **PROTOTYPE — NOT FOR CLINICAL USE (`ENGINEERING_PROTOTYPE_ONLY` / Gate H FAIL)**
>
> This software has **no regulatory clearance**, no ISO 14971 risk-management file, no IEC 62304 / IEC 62366-1 lifecycle approval, and has not been evaluated on real hospital PACS or clinical patient cohorts. It must **never** be used for medical diagnosis, clinical decision-making, or patient care.

![VIARA Imaging Workstation — 1440x900 2x2 Layout](artifacts/audit/screenshots/after-new/desktop-1440x900.png)

## Overview

VIARA Imaging Workstation (`v0.2.1` release candidate; GitHub Actions verified, unpublished) is a multi-mode medical imaging engineering prototype built with **React 18.3**, **TypeScript 5.9**, **Cornerstone3D 5.24**, and **Electron 45** across three execution modes:

- **Web Viewer (`?mode=web`)**: Multi-viewport DICOM workstation with single-row `44 px` clinical toolbar, collapsible Series Browser & Inspector, custom `R×C` grids (`1×1`..`4×4`) + fullscreen (`F`/`Esc`), dark clinical themes, and English/Arabic i18n (chrome RTL while keeping medical image canvases strictly `ltr`).
- **Desktop Workstation (`apps/desktop`)**: Hardened Electron 45 shell (`contextIsolation`, `sandbox`, strict IPC file allow-listing, navigation policy) with native file/folder dialogs and a locally staged v0.2.1 Windows NSIS installer. Clean-install, upgrade, rollback, and uninstall qualification remain open.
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
- **Linux AppImage (`VIARA/builds/linux/README.md`)**: The staged v0.1.0 and v0.2.0 AppImages are historical artifacts; neither qualifies the v0.2.1 candidate. Linux packaging and runtime qualification for v0.2.1 remain open. The AppImages are gitignored build outputs (see `VIARA/builds/linux/README.md`).

---

## Repository Layout

| Path | Contents |
|---|---|
| `apps/viewer` | React/TypeScript Cornerstone3D imaging workstation (`v0.2.1` candidate) |
| `apps/desktop` | Electron 45 desktop wrapper, IPC/navigation security modules, NSIS build config |
| `datasets` | Synthetic CT/MR/US/tilted/compressed/vessel phantoms + Python ground-truth validators |
| `audit` | Reconciled QA registers (`MASTER_FINDINGS`, `REMEDIATION`, `FEATURE_PARITY`, `RTM`, `DESIGN_ACCEPTANCE`, `EVIDENCE`), acceptance & blockers reports |
| `docs/validation` | [DICOM Conformance Statement (`v0.2.1`)](docs/validation/DICOM_CONFORMANCE_STATEMENT.md) & validation documentation |
| `artifacts` | Multi-resolution UI screenshots (`after-new/`), layout/functional metrics, 50–5000 image scale benchmarks |
| `deployment` | Nginx + CSP configuration & Docker Compose setup for static hosting + mock DICOMweb gateway |
| `scripts`, `tests`, `packages`, `services` | Verification gates, `NOTICE` generators, shared configs |
| `VIARA` | Reproducible release manifests, reconciled registers (Phase 5 merge: MASTER == REMEDIATION, 0 divergent rows), `SHA256SUMS` (in-repo entries verify with `sha256sum -c`; Windows installer recorded by hash only — see `VIARA/release-manifest.json`). Note: `builds/` (web dist copy + Linux AppImage) is gitignored build output that exists on disk in the delivery staging layout, not in Git. |

---

## Build & Verification Commands

### Viewer (Web)
```powershell
cd apps/viewer
npm ci
npx tsc -b
npm test                    # 56 test files, 885 tests
npm run build:verified      # Vite production build + Chromium mount-gate check
```

### Desktop (Windows)
```powershell
cd apps/desktop
npm ci
npm run typecheck
npm run test:ipc-validation       # 15/15 PASS
npm run test:navigation-policy    # 7/7 PASS
npm run dist:win-installer        # Outputs the v0.2.1 Windows installer
```

### Independent Python Ground-Truth & Vulnerability Checks
```powershell
python -m pip install -r datasets/requirements.txt
python datasets/validate_geometry.py      # 47/47 PASS
python datasets/validate_volume.py        # 36/36 PASS
python datasets/validate_comparison.py    # 10/10 PASS
python datasets/validate_large_series.py  # 15/15 PASS
python datasets/validate_v021_standards.py # 12/12 PASS
node audit/remediation/osv-scan.mjs       # viewer: 0/269, desktop: 0/266
```

---

## v0.2.1 Candidate Verification Status

| Check | Result |
|---|---|
| Viewer TypeScript (`tsc -b --force`) | **0 errors** |
| Viewer unit and component suite | **56 / 56 files, 885 / 885 tests PASS** |
| GitHub Actions CI | **PASS** — lockfiles, TypeScript, Vitest, 120 Python validators on Python 3.12, dependency and license checks ([run](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46979847632)) |
| Build and mount gate | **PASS**; all **7 / 7** CI-01 positive/negative controls pass ([run](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46979847415)) |
| Browser regression | **394 / 394 PASS**, including exact flip/rotate image restoration ([run](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46979847558)) |
| Standards browser checks | **9 / 9 PASS** (RWVM, promoted LUT, padding mask, deflated DICOM) |
| Visual/DPR/browser checks | **15 / 15 PASS** across desktop sizes, 4K 2×2, mobile, Arabic RTL, and DPR 1.25/1.5/2 |
| Python validators | **120 / 120 PASS** (108 historical + 12 v0.2.1 checks), including CI's pinned Python 3.12 run |
| Orthanc persistence probe | **8 / 8 PASS** (STOW → QIDO → WADO, SOP identity and pixel bytes) |
| OSV dependency scan | **0 hits** across 269 viewer and 266 desktop package versions |
| CI-built web viewer | Source commit `4715c132ff7ae83e323e74d8f9efcf45176adb34`; `index-BHvNXt72.js` SHA-256 `a72d1b978395cc548779307d7c23ec9ee321ca2583a5a278acbc1e1fda89f501` |
| v0.2.1 Windows installer | Built and staged locally; installer execution, upgrade, rollback, and uninstall are **not yet qualified**; local artifact is not tied to the CI commit |
| v0.2.1 Linux package | Packaging and packaged-runtime qualification remain open |
| 30-minute memory soak | **PASS**; 1,804.2 s, 515 loops, 0.00752 MB/loop steady-state slope (0.05 MB/loop limit), 0 browser/console errors, all closes clean |
| Clinical / regulatory status | **`ENGINEERING_PROTOTYPE_ONLY`**; not approved for diagnostic or production use |

The CI-built web bundle is verified against the source commit above; this does not establish provenance for the locally staged Windows installer. No installer or Linux package is attached as a qualified release asset. See the v0.2.1 validation evidence under `artifacts/validation/` and `VIARA/validation/`; `VIARA/validation/V021_SHA256SUMS` covers the local candidate artifacts while the historical `VIARA/SHA256SUMS` remains scoped to v0.2.0. This candidate is not approved for clinical use.
