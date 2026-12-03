# VIARA Imaging Workstation

> **PROTOTYPE — NOT FOR CLINICAL USE (`ENGINEERING_PROTOTYPE_ONLY` / Gate H FAIL)**
>
> This software has **no regulatory clearance**, no ISO 14971 risk-management file, no IEC 62304 / IEC 62366-1 lifecycle approval, and has not been evaluated on real hospital PACS or clinical patient cohorts. It must **never** be used for medical diagnosis, clinical decision-making, or patient care.

![VIARA Imaging Workstation — 1440x900 2x2 Layout](artifacts/audit/screenshots/after/w4-toolbar-1400x900.png)

## Overview

VIARA Imaging Workstation (`v0.2.1` engineering candidate; unpublished and not release-qualified) is a multi-mode medical imaging engineering prototype built with **React 18.3**, **TypeScript 5.9**, **Cornerstone3D 5.24**, and **Electron 45** across three execution modes:

- **Web Viewer (`?mode=web`)**: Multi-viewport DICOM workstation with single-row `44 px` clinical toolbar, collapsible Series Browser & Inspector, custom `R×C` grids (`1×1`..`4×4`) + fullscreen (`F`/`Esc`), dark clinical themes, and English/Arabic i18n (chrome RTL while keeping medical image canvases strictly `ltr`).
- **Desktop Workstation (`apps/desktop`)**: Electron 45 shell (`contextIsolation`, `sandbox`, strict IPC file allow-listing, navigation policy) with native file/folder dialogs. The v0.2.1 Windows installer and Linux AppImage from earlier source revisions are not qualified against the current candidate. Clean native install/use, upgrade, rollback, and uninstall qualification remain open.
- **Patient Viewer (`?mode=patient`)**: Responsive, read-only bilingual (`en`/`ar`) single-study viewer enforcing launch-scoped authorization (`launch.ts` / `modes.ts`).

---

## Implemented Capabilities

### Core DICOM & Viewport Workspace
- **Full Multi-Frame & Media Ingestion (`parseDicomFrames`, `dicomdir.ts`)**: Single-frame & multi-frame DICOM (Enhanced CT/MR functional groups, US Cine frame timing), plus `DICOMDIR` Basic Directory IOD resolution.
- **Photometric & LUT Qualification (`photometric.ts`, `lut.ts`)**: `MONOCHROME1`/`MONOCHROME2` polarity preservation, decoded pixel-count integrity checks (catching malformed JPEG Lossless payloads), transfer-syntax allow-list enforcement, and validated non-identity Modality LUT / VOI LUT evaluation.
- **Patient Identity Isolation (`patientIdentity.ts`, `annotationScope.ts`)**: Compound `(PatientID, IssuerOfPatientID)` key, SHA-256 content-hash deduplication for SOP-less objects, and strict staff/patient annotation scoping.
- **Measurement & Inspection Tools (`measurements.ts`, `Viewport.tsx`)**: Distance, Angle, Cobb Angle, Bidirectional long/short axis, Ellipse / Rectangle / Polygon / Freehand ROIs, `2.5×` Magnify lens, Pixel Probe (intensity + LPS coordinates), calibrated `50 mm` scale indicator, configurable overlays, and per-study persistence (`IndexedDB` / `localStorage` fallback). ROI pixel statistics are saved only for a homogeneous transform and coded unit; values crossing RWVM mapping items or mixing RWVM with modality/display values are rejected.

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
npm test                    # Current local candidate: 57 test files, 895 tests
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

**Release state:** **BLOCKED / `ENGINEERING_PROTOTYPE_ONLY`**, unpublished. Artifact `15668140015` and its successful provenance workflow `46996388660` are bound to `94a5fe0e25ba917146990cdbb036b6cb518e3d72`; a subsequent targeted review found a remaining mixed-quantity ROI risk. The current release-hardening work rejects cross-item RWVM aggregation and mixed RWVM/modality/display sources, but its results below are local only and do not inherit the earlier artifact's provenance or CI. GitHub `main` remains `4bdf96225a79bb270a78558b10f135727fa9f737`. The existing v0.2.1 draft and all v0.2.0 assets remain unchanged.

| Check | Current evidence |
|---|---|
| Viewer TypeScript + production build | **PASS locally** — `npm run build` in `apps/viewer` completed; existing bundler externalization and chunk-size warnings remain |
| Viewer unit and component suite | **895 / 895 tests, 57 / 57 files PASS locally** |
| Mixed-unit ROI numerical regressions | **PASS locally** — different RWVM items reject even when unit codes match; mixed value sources and malformed unit identities reject; valid single-item measurements persist and export coded unit identity/source |
| ROI browser regression | **22 / 22 PASS locally** — synthetic DICOM fixtures cover cross-item same-unit and RWVM/modality rejection, persistence, export, and padding; not clinical or human-factors validation |
| Production build and mount gate | **PASS locally** — build completed; all 7 mount-gate regression checks passed |
| Release provenance tests | **7 / 7 PASS locally**, including wrong-commit rejection, unsafe ZIP rejection, and mocked end-to-end assembly from same-commit producers |
| Flip/rotate pixel restoration | **35/35 PASS** in Ubuntu browser run 46992285125 on `8eaf4cb`; exact-source results are required for later commits |
| Full browser regression workflow | All **405 checks passed** on `8eaf4cb` |
| Python validators | **120 / 120 PASS locally on Python 3.13.5** and in GitHub Python 3.12 CI on `8eaf4cb` |
| OSV dependency scan | **0 hits locally**; GitHub dependency and standalone security workflows passed on `8eaf4cb` |
| Production license scan | **PASS locally** and in GitHub CI on `8eaf4cb` |
| Orthanc DICOMweb integration | **8 / 8 PASS locally** against isolated Orthanc 1.13.1 with synthetic DICOM; this does not establish enterprise PACS interoperability |
| Windows NSIS installer | **Earlier scoped hosted test only**; no clean interactive Windows environment is available in this session. Native dialogs, ordinary-user use, DICOM/MPR/measurement/export/offline, upgrade/rollback, data preservation, and uninstall/reinstall remain unverified |
| Linux AppImage | **Earlier headless scope only**; the verified Actions artifact could not be made available inside the clean desktop session. Full desktop, offline, upgrade/rollback, and data-preservation qualification remain unverified |
| Visual/DPR review and 30-minute soak | **15/15 browser DPR/mobile/RTL checks passed** on `8eaf4cb`; representative CT/MRI/X-ray review and human-factors validation were not performed. Earlier memory-soak evidence is historical. The checked-in screenshot uses a synthetic phantom |
| Clinical / regulatory status | **`ENGINEERING_PROTOTYPE_ONLY`**; clinical, diagnostic, and production use remain unauthorized |

Release decision is **BLOCKED** because the current ROI correction has no exact-SHA CI/package/provenance runs, full native Windows/Linux workflows remain outstanding, and clinical/human-factors review is unavailable. The verified artifact for `94a5fe0` remains historical and must not be attached to a release identifying a different source. `VIARA/validation/V021_SHA256SUMS` records byte integrity only for its listed files; it does not establish provenance or release qualification. The unpublished v0.2.1 draft has not been changed, and v0.2.0 assets remain untouched.
