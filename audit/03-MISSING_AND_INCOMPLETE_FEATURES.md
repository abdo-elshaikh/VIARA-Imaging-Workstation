# 03 — Missing and Incomplete Features (W1, exhaustive audit)

**Auditor:** Independent (did NOT build this code). **Date:** 2026-12-01.
**Audited dist:** `apps/viewer/dist/assets/index-DpX6Fojy.js`, md5 `81e952c233c0cc0323137fa7de9a6034`.
**Full inventory:** `audit/02-FEATURE_PARITY_AUDIT.csv` (94 rows). This document summarises the missing and incomplete items, grouped by whether the absence is a documented scope decision or an unrecorded gap.

## 1. Incomplete features (implemented but partial)

| Feature | What is missing / partial | Evidence | Impact |
|---|---|---|---|
| MVP-03 decoding | JPEG 2000 / JPEG-LS / RLE unexercised in the main viewport path; only JPEG Baseline verified decoding there; thumbnail path uncompressed-only | README transfer-syntax table; `dicom.ts` `SUPPORTED_TRANSFER_SYNTAXES` (Implicit/Explicit LE only) | First contact with real compressed PACS data beyond JPEG Baseline is uncharacterised |
| MVP-12 / B1 browser | QIDO browsing exists but is mock-only; live-PACS study/series browsing unproven | `dicomweb.ts` `searchStudies`; live PACS NOT_VERIFIED | Cannot claim PACS browsing works until a live gateway is exercised |
| B2 multiframe | Frames 2..N unreachable; only frame 1 shown | `dicom.ts` warning text; `datasets/synthetic-multiframe/` | US cine loops / multiframe CT-MR show one frame; now warned at import, not silent |
| D3 projection cross-check | Skipped for volumes >1M voxels (i.e. all real volumes) | `MprView.tsx:143` `PROJECTION_CHECK_MAX_VOXELS = 1_000_000` | The independent check that a displayed MPR value is right does not run at clinical scale |
| D4 3D | Drag-rotate never exercised; WebGL-gate never observed firing | Prior re-audit notes; SwiftShader exposes WebGL2 here | 3D interaction quality unknown |
| D7 3D drag-rotate | Implemented but NOT_TESTED anywhere | `TrackballRotateTool` registered; no headless or GPU check | Unknown whether 3D rotation works at all |
| F4 linked sync | Pixel-level linked-window VOI equality NOT_VERIFIED; negative sync case unit-tested only | Evidence register F-14 | Linked windowing could differ subtly between viewports |
| B7 cleanup | Memory return-to-baseline NOT_VERIFIED; wadouri `fileManager.remove` never called (NOT_VERIFIED behaviour) | `cleanup.ts` header; PERF-006 forced-GC result (+3.3 MB over 10 cycles, deferred GC) | Long-session memory behaviour unknown |
| G3 deployment | Package exists, never run: Dockerfile never built, stack never up, no `nginx -t`, Orthanc plugin unverified | `deployment/`; evidence register G-04 | Cannot claim any deployment works |
| G4 CSP | Enforcement in a running server NOT_VERIFIED; live gateway origin requires env var at deploy time | `security-headers.conf:94`; entrypoint tests 32/32 re-run (mechanism verified, enforcement not) | A deploy that forgets `VIEWER_CSP_CONNECT_SRC_ORIGINS` blocks all DICOMweb calls |
| G6 live gateway | Issuance, renewal, scope, cookie discrepancy, CORS — all NOT_VERIFIED live | Doc 18 §3; unauthenticated probes only | The launch contract is a code-reading, not a verified integration |
| MODE-DESKTOP | Zero desktop-only capabilities; AppImage bundles superseded v7 dist; no Windows/macOS installer | `modes.ts:150-177` identical rows; extraction md5 `17cf1578…` vs audited `81e952c2…`; wine32 missing | Desktop is a shell, not a workstation; see A1-01 / B-16 |
| Patient `reportView`/`keyImages` | Capability allowed by the guard but content source absent in every session | `App.tsx` `reportText={null}`; persistence load skipped in patient mode | Honest empty states; the features are ◐ PARTIAL, not ✅ |

## 2. Missing features — correctly absent (documented scope decisions)

These are MISSING by explicit design (architecture §9 / handover §1 / PAR-13). They are not defects; they are recorded so a reader does not mistake absence for oversight. No parity percentage is computed for them.

- PET SUV quantification; mammography diagnostic workflow; AI-assisted segmentation/diagnosis; deformable registration; DICOM SEG/SR export (JSON is the export, by decision); STOW-RS upload; DICOM print; native DIMSE in the browser (ADR-002); DICOMDIR import; curved planar reconstruction / vessel analysis / virtual endoscopy; multiframe expansion (warned, not built).

## 3. Missing features — unrecorded gaps (no scope-reduction record beyond the MVP slice)

These are required by the Master Prompt (Phases 6–22) but have neither implementation nor a dedicated scope decision. The project reduced scope to the MVP slice (Milestones A–H + three modes); the reduction itself is recorded in architecture §9 only for the MVP, not for the full prompt. Each item below needs either implementation or an explicit scope decision before any release claim beyond ENGINEERING_PROTOTYPE.

| Area | Missing items |
|---|---|
| DICOM core (Phase 6) | DICOMDIR; compressed-archive import; STOW-RS; multiframe expansion; DICOM Conformance Statement |
| 2D viewer (Phase 7) | 3×3/custom layouts; magnifying glass; pixel probe; scale indicators; full-screen mode; configurable overlays; keyboard/mouse binding configuration; multi-monitor |
| Measurements (Phase 8) | Polyline, Cobb angle, bidirectional, freehand; circle/polygon/freehand ROI; brush ROI in 2D; pixel probe; ultrasound region calibration; projection magnification |
| MPR (Phase 9) | Oblique/double-oblique MPR; interactive plane rotation; reference lines; MPR measurements; isotropic resampling; gantry-tilt handling |
| 3D (Phase 10) | Transfer-function editing; clipping planes; cropping; surface/isosurface rendering; CPR; vessel analysis; virtual endoscopy |
| Segmentation/registration (Phase 11) | DICOM SEG import/export; NIfTI; connected components; multilabel; surface mesh generation; affine registration; PET/CT fusion; checkerboard comparison |
| Workflow (Phase 12) | Modality-specific verified workflows (CT Chest/Abdomen/Brain, MRI Brain/Spine/MSK, X-Ray, Mammography, US, PET/CT); custom hanging protocols; user preferences; presentation-state persistence; report integration; study completion workflows |
| PACS/VIARA (Phase 13) | STOW-RS; MWL; report attachments; worklist/appointment integration; DICOM Conformance Statement |
| UI/UX (Phase 14) | Full i18n/RTL; theming; configurable font sizes; high-DPI/4K/multi-monitor support claims |
| Desktop (Phase 15) | Windows/macOS installers; DICOMDIR import; offline PACS sync; local study caching with retention; crash recovery; multi-window |
| Export (Phase 16) | Original DICOM export; derived DICOM/SC/SR; JPEG/TIFF/PDF; DICOM print; cine video; STL mesh |
| Performance (Phase 17) | Benchmarks at 500–5,000 images; compressed datasets; median/percentile reporting; hardware tiers; long-session stability |
| Safety (Phase 18) | Risk-management register; IEC 62304 / ISO 14971 / IEC 62366-1 assessment; GSDF display validation |
| Datasets (Phase 19) | Public de-identified datasets (TCIA etc.); enhanced multiframe; broader corrupted-metadata cases |
| Testing (Phase 20) | Visual regression; accessibility; fault-injection; network-interruption; disk-exhaustion; GPU-context-loss; memory-pressure; installation/upgrade/rollback E2E on the audited dist |
| Security (Phase 21) | Threat-model document; dependency scanning; SBOM; cache-retention controls; browser-side ingestion limits |
| Delivery (Phase 22/§30) | Installation/administrator/user/deployment/rollback guides (partial); known-limitations doc; DICOM Conformance Statement; SBOM; license-compliance register |

## 4. Documentation missing (Master Prompt §28)

- Docs 05–11 (black-box analysis, complete feature inventory, UI catalog, interaction spec, keyboard/mouse matrix, screenshot index, behavioral test catalog) — blocked on B4 (no licensed reference app).
- Docs 12–15 (open-source architecture analysis, dependency evaluation matrix, license-compliance register, code-reuse strategy).
- Docs 18–22 (component architecture, data-flow architecture, API contracts, security architecture, deployment architecture) — partially mitigated by doc 17 + ADR-001…004.
- `docs/validation/dicom-conformance-statement.md`, `risk-management-register.md`, `performance-report.md`, `security-report.md`, `requirements-traceability-matrix.csv`, `feature-parity-matrix.json/.csv`, `dataset-register.md`, `measurement-definitions.md`, `geometric-validation.md`, `measurement-accuracy-report.md` — none exist as standalone validation docs.
- `docs/delivery/installation-guide.md`, `administrator-guide.md`, `user-guide.md`, `deployment-guide.md`, `known-limitations.md`, `rollback-guide.md`, `final-delivery-readiness.md` — none exist (upgrade/rollback content lives in `docs/delivery/upgrade-rollback.md` and `deployment/README.md` instead).

## 5. What is NOT missing (verified present, to prevent re-litigation)

- No placeholder, mock, simulation, or hardcoded clinical value on any production path (verified by the first audit; re-confirmed by this workstream's code reads: zero TODO/FIXME, zero `as any`, no mock in `src/`).
- Core calculations are genuine: distance 50.0 mm, angle 90.0°, ROI 100/50 HU, MPR/MIP/MinIP, all 9 refusal codes — re-verified by validators re-run in this audit (47/47, 36/36).
- Patient isolation, comparison refusal, launch-token handling, patient-mode guards — re-verified headless by this workstream (modes-check 25/25, remediation-check 26/26).
