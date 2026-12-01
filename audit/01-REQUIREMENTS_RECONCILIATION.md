# 01 — Requirements Reconciliation (W1, exhaustive audit)

**Workstream:** W1 — Phases 0–2.
**Auditor:** Independent (did NOT build this code).
**Date:** 2026-12-01.
**Audited dist:** `apps/viewer/dist/assets/index-DpX6Fojy.js`, md5 `81e952c233c0cc0323137fa7de9a6034`.
**Sources reconciled:** Master Prompt (`VIARA_IMAGING_WORKSTATION.md`, Phases 0–22, Gates 1–8, §30), capability matrix (`docs/reverse-engineering/16-functional-capability-matrix.md`, MVP-01…MVP-20), architecture doc (`17-system-architecture.md` §8, §9), handover (`docs/delivery/handover.md`), modes matrix (`docs/delivery/modes.md` §2), launch contract (doc 18), evidence register, and the code itself (`apps/viewer/src`, `apps/desktop/src`, `deployment/`, `tests/`).

**Method:** every requirement was traced to implementing code (file + line) or marked MISSING / PARTIAL with evidence. Test counts and validators were re-run by this workstream (see baseline report §7): Vitest 533/533, validators 47/47 / 36/36 / 15/15 / 10/10, modes-check 25/25, remediation-check 26/26, phase-2 remediation check 33/33, mount gate PASS on the exact dist, entrypoint tests 32/32. Nothing here upgrades the release status: ENGINEERING_PROTOTYPE, NOT_READY for clinical use.

## 1. Requirement counts (this audit)

| Scope | Features inventoried | IMPLEMENTED | PARTIAL | MISSING | PLACEHOLDER |
|---|---|---|---|---|---|
| MVP-01…MVP-20 (matrix 16) | 20 | 18 | 2 (MVP-03, MVP-12*) | 0 | 0 |
| Milestone B (B1–B7) | 7 | 6 | 1 (B2 multiframe) | 0 | 0 |
| Milestone C (C1–C6) | 6 | 6 | 0 | 0 | 0 |
| Milestone D (volume/MPR/3D) | 9 | 6 | 3 (oblique MPR, MPR measurements, >1M-voxel cross-check) | 0 | 0 |
| Milestone E (segmentation/registration) | 8 | 6 | 1 (DICOM SEG export — deliberate absence) | 1 (deformable registration — out of scope) | 0 |
| Milestone F (hanging/comparison/sync/cache/export) | 8 | 7 | 1 (protocol customisation) | 0 | 0 |
| Milestone G (launch/deployment/security) | 7 | 5 | 2 (live gateway; deployment run) | 0 | 0 |
| Milestone H / Gates | 8 gates | 1 PASS (Gate 1) | 5 CONDITIONAL (Gates 2–6) | 1 NOT_VERIFIED (Gate 7) | 1 FAIL (Gate 8) |
| Three modes (web/desktop/patient) | 3 modes × 18 capabilities | web 17/18, desktop 17/18 (reportView not built in either) | patient 6 allowed / 11 refused / reportView+keyImages ◐ PARTIAL | desktop-only capabilities 0 built | 0 |
| Master Prompt Phases 6–22 (beyond MVP scope) | ~60 prompt-level features | — | — | most MISSING by design (see §5) | 0 |
| **Total inventoried in CSV** | **94 rows** | **—** | **—** | **—** | **0 placeholders on any production path** |

\* MVP-12 is IMPLEMENTED as a local-import browser; the QIDO half is the partial element (multi-study import originally replaced state — fixed by B-02 merge; QIDO browsing exists via DicomWebSettings). See CSV row MVP-12.

**Verification counts (this audit's own runs):** Vitest 533/533 PASS; geometry 47/47; volume 36/36; large-series 15/15; comparison 10/10; modes-check 25/25; remediation-check 26/26; mount gate PASS; entrypoint 32/32. Verification dimension per feature is in `audit/02-FEATURE_PARITY_AUDIT.csv` — VERIFIED means reproduced by this workstream or by a prior independent re-audit on a dist whose relevant code is byte-identical in the audited dist; PARTIALLY_VERIFIED means unit-tested or headless-only; NOT_TESTED means no evidence exists.

## 2. MVP matrix reconciliation (MVP-01…MVP-20)

| ID | Feature | Implementation | Verification | Evidence (this audit) |
|---|---|---|---|---|
| MVP-01 | Local import — file picker | IMPLEMENTED | VERIFIED | `App.tsx` header buttons + `importFiles`; modes-check/remediation R1 reproduce import |
| MVP-02 | Drag-drop + folder; duplicate detection | IMPLEMENTED | VERIFIED | `checkImportBatch` (`dicom.ts:414`) + `groupIntoStudies` backstop; remediation R1 reproduced (Slice 1/1, visible warning) |
| MVP-03 | Real decoding (Implicit/Explicit VR LE); unsupported syntax → explicit error | PARTIAL | PARTIALLY_VERIFIED | Uncompressed decoding VERIFIED (47/47); phase-2 remediation check 33/33 re-run by this workstream (JPEG Baseline decodes in main path; unknown syntax errors explicitly); JPEG 2000/JPEG-LS/RLE unexercised; thumbnail path uncompressed-only by design |
| MVP-04 | One interactive 2D stack viewport | IMPLEMENTED | VERIFIED | `Viewport.tsx`; modes-check + remediation mount the real viewport |
| MVP-05 | Zoom (display only) | IMPLEMENTED | VERIFIED | Cornerstone ZoomTool; measurements independent of camera (`geometry.ts`) |
| MVP-06 | Pan (display only) | IMPLEMENTED | VERIFIED | Cornerstone PanTool |
| MVP-07 | WW/WL + presets; file's own window values | IMPLEMENTED | VERIFIED | `windowing.ts` (5 presets); `App.tsx` applies file WW/WL on auto-select |
| MVP-08 | Inversion | IMPLEMENTED | VERIFIED | `Viewport.tsx` `setProperties({invert})`; flip-rotate harness control (384,360 px changed) |
| MVP-09 | Rotate/flip (display only) | IMPLEMENTED | VERIFIED | `setViewPresentation` + single-field `setCamera`; flip-rotate 35/35 in prior re-audit (not re-run here); code read + modes-check render |
| MVP-10 | Orientation markers from IOP; missing IOP explicit | IMPLEMENTED | VERIFIED | `orientationMarkersForDisplay` (`geometry.ts:288`); markers track flip/rotate (B-10 fix read in code) |
| MVP-11 | Metadata inspector; missing tags "—" | IMPLEMENTED | PARTIALLY_VERIFIED | `MetadataPanel.tsx`; `export.ts` "—" convention; tag-exactness vs pydicom dump per Milestone A record (not re-run here) |
| MVP-12 | Study/series browser; select series → viewport | IMPLEMENTED | PARTIALLY_VERIFIED | `StudyBrowser.tsx`; local browser VERIFIED headless; QIDO browser exists (`dicomweb.ts` `searchStudies`) but live-PACS browsing NOT_VERIFIED |
| MVP-13 | Calibrated distance 50.0 mm; angle 90.0° | IMPLEMENTED | VERIFIED | `geometry.ts:163`; `measurements.ts:144`; geometry validator 47/47 re-run; headless C-check values in prior runs |
| MVP-14 | Uncalibrated state ("pixels only", never mm) | IMPLEMENTED | VERIFIED | `geometry.ts:68` `calibrationStatus`; `measurements.ts` null-value contract; DIC-03 warnings at import |
| MVP-15 | Stack sorting by geometry | IMPLEMENTED | VERIFIED | `geometry.ts:186` `sortImagesByGeometry`; validator 47/47 |
| MVP-16 | Cine playback | IMPLEMENTED | PARTIALLY_VERIFIED | `Viewport.tsx` 1/4/8/16/30 fps; headless C-check exercises cine; frame-number timing not re-measured here |
| MVP-17 | DICOMweb client (configurable base + scoped token; real fetch, real status) | IMPLEMENTED | PARTIALLY_VERIFIED | `dicomweb.ts` QIDO/WADO, 30 s timeout, typed errors; mock-server only — live PACS NOT_VERIFIED |
| MVP-18 | Unit tests — geometry/WW-WL/sorting | IMPLEMENTED | VERIFIED | Vitest 533/533 re-run by this workstream |
| MVP-19 | Synthetic ground-truth dataset | IMPLEMENTED | VERIFIED | `datasets/` 17 folders; validators re-run 47/47, 36/36, 15/15, 10/10 |
| MVP-20 | Automated geometry validation | IMPLEMENTED | VERIFIED | `validate_geometry.py` 47/47 re-run |

## 3. Milestones B–H reconciliation (summary; detail in the CSV)

- **B1** study/series browser — IMPLEMENTED (local + QIDO; merge fixed B-02). **B2** stack/cine — PARTIAL: multi-slice cine IMPLEMENTED; multiframe shows frame 1 only with an explicit import warning (PAR-12, documented limitation). **B3** layouts — IMPLEMENTED for the five fixed layouts; 3×3/custom MISSING (architecture-corrected). **B4** measurements — IMPLEMENTED (distance, angle, ellipse/rect ROI with HU stats, point/text). **B5** launch contract — IMPLEMENTED client-side incl. renewal loop (B-01); live gateway NOT_VERIFIED. **B6** patient isolation — IMPLEMENTED (grouping + scope + `verifyNoMixing` in the production import path; remediation R3 reproduced). **B7** cleanup — IMPLEMENTED as state + Cornerstone cache cleanup; memory return-to-baseline NOT_VERIFIED at scale.
- **C1–C6** — all IMPLEMENTED (persistence IndexedDB/localStorage + JSON export/import; measurement panel + Undo/Redo ≤50; key images; audit events with structured `mode`; real DICOMweb client + mock :8043; ROI stats end-to-end). Verified headless in prior runs; unit tests re-run here (533/533).
- **D** — volume construction + 9 refusal codes IMPLEMENTED; MPR axial/coronal/sagittal + crosshairs IMPLEMENTED; MIP/MinIP/AvgIP + slab IMPLEMENTED (AvgIP −40.5 HU after B-11 fix); basic 3D IMPLEMENTED (4 presets; drag-rotate NOT_VERIFIED headlessly); oblique MPR MISSING (documented); MPR measurements MISSING (documented); projection cross-check skipped above 1M voxels (now shown in UI).
- **E** — threshold + region-grow segmentation IMPLEMENTED; brush/erase + undo IMPLEMENTED (axial only); rigid registration IMPLEMENTED (first-3-landmark orthonormal-basis fit, NOT Kabsch/SVD — documented); fusion IMPLEMENTED (nearest-neighbour, one axial slice, fixed WW 400/WL 40 — a visual aid, documented); DICOM SEG export MISSING by deliberate decision (JSON is the export); deformable registration MISSING (out of scope).
- **F** — hanging protocols as data IMPLEMENTED (4 fixed protocols + picker); customisation MISSING (PAR-09, documented); comparison IMPLEMENTED (same Patient ID required, refusal reproduced in prior runs); linked scroll/window IMPLEMENTED (FoR-verified only); LRU 512 MB + prefetch IMPLEMENTED with real byte sizes (B-15 fix; eviction driven headlessly in prior re-audit); PNG export IMPLEMENTED with NON-DIAGNOSTIC label + derivation metadata.
- **G** — launch contract match IMPLEMENTED (600 s, multi-study, JWT exp, renewal API + loop); deployment package PARTIAL (exists, never run — no Docker); security review done statically; CSP connect-src now deployment-configurable (SEC-06, re-verified: entrypoint 32/32); live gateway NOT_VERIFIED; `pacs_viewer_token` cookie discrepancy confirmed by plain reading (§5 of baseline report).
- **H** — Gates: 1 PASS; 2–6 CONDITIONAL; 7 NOT_VERIFIED; 8 FAIL. Unchanged by this audit.

## 4. Three-mode reconciliation

| Mode | Capabilities (18) | Status |
|---|---|---|
| Web | 17 allowed; `reportView` false (no panel built) | IMPLEMENTED |
| Desktop | 17 allowed, identical row to web; **zero desktop-only capabilities built** (no native file-system beyond dialogs, no multi-window/multi-monitor) | PARTIAL as a "Workstation" — it is the web viewer in an Electron shell; honest per modes.md §1.2, but the label overstates it. Linux AppImage exists but bundles the superseded v7 dist (A1-01); Windows installer absent (B-16) |
| Patient | 6 allowed (viewNavigate, windowLevel, zoomPan, keyImages, reportView, cine), 11 refused, `reportView`/`keyImages` ◐ PARTIAL | IMPLEMENTED with honest empty states; guards enforced in code (B-17, re-verified 26/26 + 25/25); no persistence (verified); no report source and no key-image source exist (PAR-04/PAR-05, now honestly labelled) |

## 5. Master Prompt phases beyond the MVP scope — what is MISSING (by design or by gap)

The Master Prompt (Phases 6–22) demands far more than the MVP slice the project deliberately built. The following are MISSING in the implementation. Items marked "by design" are explicitly out of scope in architecture §9 / handover §1 and are correctly absent (PAR-13); items marked "gap" are required by the prompt but have no implementation and no scope-reduction record beyond the MVP slice.

| Prompt area | Missing feature | By design or gap |
|---|---|---|
| Phase 6 (black-box RE) | Docs 05–11 (black-box analysis, feature inventory, UI catalog, interaction spec, keyboard/mouse matrix, screenshot index, behavioral test catalog) — no licensed reference app was ever installed/run | Gap (blocked on B4: no licensed RadiAnt/OsiriX) |
| Phase 3 (open-source investigation) | Docs 12–15 (open-source architecture analysis, dependency evaluation matrix, license-compliance register, code-reuse strategy); no SBOM | Gap — see A1-06 |
| Phase 5 (architecture) | Docs 18–22 (component, data-flow, API contracts, security, deployment architecture); `docs/architecture/adr/` has only ADR-001…004 | Gap (partially mitigated by doc 17 + ADRs) |
| Phase 6 (DICOM core) | DICOMDIR import; compressed-archive import; STOW-RS; native DIMSE (browser cannot — ADR-002, by design); multiframe expansion; RLE/JPEG 2000/JPEG-LS in main path unexercised; DICOM Conformance Statement (docs/validation/dicom-conformance-statement.md missing) | Mixed: DIMSE by design; DICOMDIR/STOW/multiframe/conformance statement = gap |
| Phase 7 (2D viewer) | 3×3/custom layouts; magnifying glass; pixel probe; scale indicators; series thumbnails for compressed/color images (thumbnail path is uncompressed MONOCHROME only); full-screen mode; configurable overlays; keyboard/mouse binding configuration; multi-monitor | Gap (some are W4/W5 scope) |
| Phase 8 (measurements) | Polyline, Cobb angle, bidirectional, freehand measurement; circle/polygon/freehand ROI; brush ROI in 2D; pixel probe; SUV metrics; ultrasound region calibration; projection magnification handling | Gap (basic set implemented; advanced set missing) |
| Phase 9 (MPR) | Oblique/double-oblique MPR; interactive plane rotation; reference lines; measurements on MPR planes; isotropic resampling; gantry-tilt handling | Gap (documented boundaries) |
| Phase 10 (3D) | Transfer-function editing; clipping planes; cropping; surface/isocontour rendering; CPR; vessel analysis; virtual endoscopy | Gap (basic 3D only) |
| Phase 11 (seg/registration) | DICOM SEG import/export; NIfTI; connected components; multilabel; surface mesh generation; affine/deformable registration; PET/CT fusion; checkerboard comparison | Gap / by design (SEG deliberately not built; deformable out of scope) |
| Phase 12 (workflow) | Modality-specific workflows (CT Chest/Abdomen/Brain, MRI Brain/Spine/MSK, mammography, US, PET/CT as verified capabilities); custom hanging protocols; user preferences; presentation-state persistence; report integration; study completion workflows | Gap |
| Phase 13 (PACS/VIARA) | STOW-RS; native DIMSE via server; MWL; report attachments; worklist/appointment integration; DICOM Conformance Statement | Gap / by design (DIMSE server-side concern) |
| Phase 14 (UI/UX) | Full i18n/RTL (AR/EN); theming; configurable font sizes; high-DPI/4K/multi-monitor support claims | Gap (patient shell bilingual only) |
| Phase 15 (desktop/offline) | Windows/macOS installers; DICOMDIR import; offline PACS sync; local study caching with retention; crash recovery; multi-window | Gap (B-16) |
| Phase 16 (export/print) | Original DICOM export; derived DICOM/SC/SR; JPEG/TIFF/PDF; DICOM print; cine video export; STL mesh export | Gap (PNG screenshot export only) |
| Phase 17 (performance) | Benchmarks at 50/200/500/1,000/2,000/5,000 images; compressed datasets; median/percentile reporting; hardware tiers; long-session stability | Gap (toy-scale only: 200–260 slices) |
| Phase 18 (safety/validation) | Risk-management register; IEC 62304 / ISO 14971 / IEC 62366-1 assessment; GSDF display validation | Gap — Gate 8 FAIL |
| Phase 19 (datasets) | Public de-identified datasets (TCIA etc.); enhanced multiframe; corrupted-metadata cases beyond the corrupt-phantom fixtures | Gap (synthetic only) |
| Phase 20 (testing) | Visual regression; accessibility; security/fault-injection; network-interruption; disk-exhaustion; GPU-context-loss; memory-pressure; installation/upgrade/rollback E2E (desktop upgrade/rollback executed once, not independently re-verified on the audited dist) | Gap |
| Phase 21 (security) | Threat model document; dependency scanning; SBOM; cache-retention controls; DICOM decompression-bomb limits (1 GiB desktop read cap exists; browser-side ingestion limits are not enforced — see A1-03 note in architecture doc) | Gap |
| Phase 22/§30 (delivery) | Installation/administrator/user/deployment/rollback guides (partially exist); known-limitations doc; final delivery readiness decision (NOT_READY — recorded) | Partial |

## 6. Requirements-traceability gaps (docs)

- **No `requirements-traceability-matrix.csv`** (Master Prompt §8/§28 requires it). The capability matrix (16) is the only traceability artefact, and it covers the MVP slice only.
- **No `feature-parity-matrix.json/.csv`** for the full reference set (Master Prompt §8). Reference parity is documented qualitatively in doc 03 (per-product capability table) — no per-feature parity denominator exists, so **no parity percentage is computed anywhere in this audit** (per the prompt's own rule).
- **Docs 05–15, 19–22 do not exist** (see §5). The evidence register (FINAL, Milestone H) does not cover the audited dist (A1-05).
- **No DICOM Conformance Statement, no risk-management register, no performance report, no security report as standalone validation docs** (Master Prompt §28) — security/performance evidence exists only inside milestone/audit notes.

## 7. Contradictions found between documents and code

| # | Contradiction | Resolution in this audit |
|---|---|---|
| 1 | Architecture doc 17 header says "PROPOSED, NOT IMPLEMENTED, NOT TESTED" and §8 checklists are all `[ ]`, while the build implements most of Milestones A–H | Doc is stale; the build followed it. Recorded, not a code defect. |
| 2 | `modes.ts` header (§46) says the `[mode:<mode>]` audit prefix "is retained only for backwards-compatible log reading"; `audit.ts:88` and `modes.ts:346` say it is retired/replaced | Comments contradict each other; no prefix is emitted in code (grep). See A1-04. |
| 3 | `apps/desktop/src/main.ts` `viewerUrl()` comment says "The viewer does not consume it yet" for `?mode=desktop`; the viewer does consume it (modes-check M-f: `data-mode="desktop"`) | Stale comment. See A1-04. |
| 4 | Handover says the desktop AppImage was re-packed from the "new final dist" (v7) while also noting (line 564) it "must be re-packed" after the design refresh; the file on disk still bundles v7 | Both statements are true at different times; the current state is: AppImage bundles v7, audited dist is v8. See A1-01 / B-16. |
| 5 | `MODE_CAPABILITIES.patient.keyImages/reportView` are `true` in code while `modes.md` §2 marks them ◐ PARTIAL | The boolean means "guard allows viewing"; the ◐ means "content source absent". Consistent once the footnote is read, but the code/data cannot express the partial state — a reader of `modes.ts` alone over-reads the capability. Noted in §4. |
| 6 | Evidence register says Gate 7 installer "no desktop application was ever built" (§2, Gate 7) — written at Milestone H, before the desktop phase | Stale; a desktop app + Linux AppImage now exist. The register was never updated. See A1-05. |
