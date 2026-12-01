# FEATURE-PARITY RECONCILIATION — VIARA Imaging Workstation (Workstream A)

**Auditor:** Independent auditor (did NOT build this code).
**Date:** 2026-12-01.
**Project home:** `~/workspace/VIARA-Imaging-Workstation/`
**Sources reconciled:** architecture §8 MVP checklist (`docs/reverse-engineering/17-system-architecture.md`), MVP matrix (`docs/reverse-engineering/16-functional-capability-matrix.md`, MVP-01…MVP-20), handover (`docs/delivery/handover.md` §1, §4, §9), modes matrix (`docs/delivery/modes.md` §2), Master Prompt milestones A–H / Gates 1–8 (`VIARA_IMAGING_WORKSTATION.md`), `apps/viewer/README.md`.
**Method:** every claimed feature was traced to implementing code (file + line) or marked ABSENT / PARTIAL / MOCKED with evidence. Test counts and build outputs were re-run by the auditor (see §4): `npm test` 456/456, `tsc -b` exit 0, `npm run build` PASS with bundle md5 `2b25a8e5181ac78b2b3aa70988f3bc05` (byte-identical to the claimed three-mode dist), Python validators 47/47, 36/36, 15/15, 10/10, headless modes-check 25/25.
**Status key:** IMPLEMENTED (code exists and does the claimed thing) / PARTIAL (code exists but the claim is only partly true) / ABSENT (no code) / MOCKED (test/mock-only stand-in on a production path — none found on any production path; see PAR-13 note).
**Overall status:** ENGINEERING_PROTOTYPE, NOT_READY for clinical use. Nothing here upgrades that status.

## 1. Reconciliation table — architecture §8 (Milestones A + B) vs code

| # | Claimed feature (arch §8) | Status | File evidence |
|---|---|---|---|
| A1 | Import a genuine DICOM study (local files), grouped by Study UID | IMPLEMENTED | `apps/viewer/src/lib/dicom.ts:109-183` (`parseDicomFile`), `:185-223` (`groupIntoStudies`); `apps/viewer/src/App.tsx:2332` (`importFiles`) |
| A1b | Duplicate files detected, not duplicated (MVP-02 criterion) | ABSENT — see PAR-02 | No dedupe in `dicom.ts:185-223` or `App.tsx:2345-2355` |
| A2 | Decode a real image; pixel values verified | IMPLEMENTED (uncompressed only) | Cornerstone `dicom-image-loader` via `apps/viewer/src/lib/cornerstone.ts:47-66`; thumbnails decoded by hand in `dicom.ts:239-334` |
| A3 | Display interactively; zoom, pan, stack scroll; no placeholder image | IMPLEMENTED | `apps/viewer/src/components/Viewport.tsx` (StackViewport, tools registered `cornerstone.ts:58-65`); first-image timing via `lib/entryTiming.ts` |
| A4 | Accurate metadata + orientation markers from IOP | IMPLEMENTED | `apps/viewer/src/lib/geometry.ts:212-231` (`orientationMarkers`); `apps/viewer/src/components/MetadataPanel.tsx`; `Viewport.tsx:283-286` |
| A5 | Windowing (WW/WL + presets, file's own window values where present) | IMPLEMENTED | `apps/viewer/src/lib/windowing.ts:11-16` (5 presets), `:25,44`; `App.tsx:2508-2514` (file WW/WL applied on auto-select) |
| A6 | One calibrated distance measurement; uncalibrated → "pixels only", never mm | IMPLEMENTED | `apps/viewer/src/lib/geometry.ts:163` (`distanceMm`), `:68` (`calibrationStatus`); `Viewport.tsx` `finishDistance` stores `valueMm: null` when uncalibrated |
| A7 | Automated validation (tests + evidence register) | IMPLEMENTED | Vitest 456/456 (re-run by auditor); `datasets/validate_geometry.py` 47/47 (re-run); `docs/validation/evidence-register.md` |
| B1 | Study/series browser (QIDO + series load) | PARTIAL — local import browser IMPLEMENTED; QIDO browser exists but multi-study import replaces state (AUD-02) | `apps/viewer/src/components/StudyBrowser.tsx`; `apps/viewer/src/lib/dicomweb.ts:366` (`searchStudies`); `App.tsx:2393` (`setStudies` replaces) |
| B2 | Stack navigation + cine; multiframe support | PARTIAL — multi-slice cine IMPLEMENTED; multiframe ABSENT, see PAR-12 | `Viewport.tsx:568-580` (cine 1/4/8/16/30 fps); `NumberOfFrames` never read for local files (`dicom.ts` has no `x00280008`) |
| B3 | Multi-viewport layouts 1×1/2×2; independent state; drag-drop assignment | IMPLEMENTED (1×1, 1×2, 2×1, 2×2, 2×3) | `apps/viewer/src/components/Toolbar.tsx:10-15` (`LAYOUTS`); `App.tsx` `stackGrid` (~line 2820); `handleDropSeries` `:1039` |
| B3b | Layouts 3×3 / custom (arch §3 Workspace Manager) | ABSENT | `Toolbar.tsx:10` — `LayoutId` is only `'1x1' \| '1x2' \| '2x1' \| '2x2' \| '2x3'` |
| B4 | Basic measurements: length, angle, ellipse ROI (area + mean/min/max/std-dev), patient space | IMPLEMENTED | `apps/viewer/src/lib/measurements.ts:144,181,294`; `Viewport.tsx` `finishDistance`/`finishAngle`/`finishRoi` |
| B5 | Launch contract (scoped token, X cannot open Y, expired fails explicitly) | PARTIAL — client-side IMPLEMENTED; renewal ABSENT, see PAR-01; live gateway NOT_VERIFIED | `apps/viewer/src/lib/launch.ts:253,330,344`; `App.tsx:2362-2382` (out-of-scope import refusal); no `renewLaunchToken` call site |
| B6 | Patient isolation (similar names never mixed) | IMPLEMENTED (grouping + scope partition); runtime verifier ABSENT, see AUD-12 | `dicom.ts:185-223`; `launch.ts:344`; `isolation.ts` (`verifyNoMixing`, no production call site) |
| B7 | Resource cleanup; memory returns toward baseline; nothing persists after close | PARTIAL — state + Cornerstone cleanup wired; memory baseline NOT_VERIFIED | `apps/viewer/src/lib/cleanup.ts`; `App.tsx:2197-2230` (`removeImageLoadObject`, `purgeCache`); `cleanup.ts` header marks runtime effect NOT_VERIFIED |

## 2. Reconciliation table — MVP matrix (MVP-01…MVP-20) vs code

Note: the matrix itself still lists every MVP row as **PLANNED** (21 `PLANNED` hits, 0 `IMPLEMENTED` — see PAR-10). The table below is the auditor's independent status, not the document's.

| ID | Feature | Status | File evidence |
|---|---|---|---|
| MVP-01 | Local import — file picker | IMPLEMENTED | `App.tsx` header buttons + `fileInputRef` (`:2955-2975`); `importFiles` |
| MVP-02 | Local import — drag-drop + folder; duplicates detected | PARTIAL — picker/folder/drag-drop IMPLEMENTED; duplicate detection ABSENT (PAR-02) | `App.tsx:3015` (`onDrop`); `folderInputRef` webkitdirectory |
| MVP-03 | Real decoding (Implicit VR LE); unsupported syntax → explicit error | PARTIAL — uncompressed decoding IMPLEMENTED; explicit-error path verified for thumbnails only (PAR-07) | `dicom.ts:230-233` (syntax list, thumbnail-only); `Viewport.tsx:376-384` (loader error → "Could not load stack") |
| MVP-04 | One interactive 2D stack viewport | IMPLEMENTED | `Viewport.tsx` |
| MVP-05 | Zoom (display only; measurement unchanged) | IMPLEMENTED | Cornerstone `ZoomTool`; `geometry.ts` (measurements independent of camera) |
| MVP-06 | Pan (display only) | IMPLEMENTED | Cornerstone `PanTool` |
| MVP-07 | WW/WL + presets; file's own window values | IMPLEMENTED | `windowing.ts`; `App.tsx:2508-2514` |
| MVP-08 | Inversion (display only) | IMPLEMENTED | `Viewport.tsx` (`invert` → `viewport.setProperties({ invert })`); export also inverts (`App.tsx:1989`) |
| MVP-09 | Rotate/flip (display only) | IMPLEMENTED | Toolbar rotate/flip; measurements use patient space, not display transform |
| MVP-10 | Orientation markers from IOP; missing IOP explicit | IMPLEMENTED | `geometry.ts:212-231`; `Viewport.tsx:283-286` |
| MVP-11 | Metadata inspector; missing tags "—", never fabricated | IMPLEMENTED | `MetadataPanel.tsx`; `export.ts` `fmtUid`/`fmtWindow` ("—" convention) |
| MVP-12 | Study/series browser; select series → active viewport | IMPLEMENTED (subject to AUD-02 replace-on-import) | `StudyBrowser.tsx`; `App.tsx` `selectSeries` |
| MVP-13 | Calibrated distance 50.0 mm; angle 90.0° | IMPLEMENTED | `geometry.ts:163`; `measurements.ts:144`; headless C-check values reproduced in modes-check run (50.0 mm / 90.0° per evidence register; ROI 50/100 HU) |
| MVP-14 | Uncalibrated state ("pixels only", never mm) | IMPLEMENTED | `geometry.ts:68`; `measurements.ts` null-calibrated-value contract; `Viewport.tsx` |
| MVP-15 | Stack sorting by geometry (IPP onto slice normal) | IMPLEMENTED | `geometry.ts:186` (`sortImagesByGeometry`); used in `dicom.ts:217` |
| MVP-16 | Cine playback; frame number matches displayed slice | IMPLEMENTED | `Viewport.tsx:568-580`; `CINE_FPS_OPTIONS = [1,4,8,16,30]` (`:119`) |
| MVP-17 | DICOMweb client (configurable base URL + scoped token; real fetch, real status; no hardcoded credentials; no Orthanc REST) | IMPLEMENTED (mock-server only; live PACS NOT_VERIFIED) | `dicomweb.ts:366,404,437,550,588`; `DicomWebSettings.tsx` (sessionStorage only); `tests/mock-dicomweb-server.mjs` |
| MVP-18 | Unit tests — geometry / WW/WL / sorting | IMPLEMENTED | Vitest 456/456 re-run by auditor (22 files) |
| MVP-19 | Synthetic ground-truth dataset | IMPLEMENTED | `datasets/` (9 dataset folders, `ground-truth.json`, generators + validators) |
| MVP-20 | Automated geometry validation | IMPLEMENTED | `validate_geometry.py` 47/47 re-run by auditor |

## 3. Reconciliation table — handover milestones C–H + three modes vs code

| Claim (handover) | Status | File evidence |
|---|---|---|
| C1 Persistence per study (IndexedDB preferred, localStorage fallback, JSON export/import) | IMPLEMENTED | `apps/viewer/src/lib/persistence.ts:1053,1105,1137` (adapters + resolver); `App.tsx:605-752` (load/save effects) |
| C2 Measurement panel (list, jump, edit, delete, Undo/Redo ≤50) | IMPLEMENTED | `apps/viewer/src/components/MeasurementPanel.tsx`; `lib/history.ts` |
| C3 Key images (bookmark/list/jump, persist) | IMPLEMENTED (web/desktop); patient mode: no source, see PAR-05 | `App.tsx` `bookmarkKeyImage` (`:1859`); `MeasurementPanel.tsx` |
| C4 Audit events (open/save/delete/key-image/export/import/error; failure visible) | IMPLEMENTED | `apps/viewer/src/lib/audit.ts`; `App.tsx:797-800` (`recordAudit`); `AuditLog.tsx` |
| C5 Real DICOMweb client + mock server :8043 | IMPLEMENTED (mock only) | `dicomweb.ts`; `tests/mock-dicomweb-server.mjs` |
| D Volume construction, 9 refusal codes | IMPLEMENTED | `volume.ts:64-72,173` |
| D MPR axial/coronal/sagittal + crosshairs | IMPLEMENTED | `apps/viewer/src/components/MprView.tsx`; `lib/mpr.ts` |
| D MIP/MinIP/AvgIP + slab thickness | IMPLEMENTED | `volume.ts:468`; `mpr.ts:94,182` |
| D Basic 3D volume render, 4 presets | IMPLEMENTED | `MprView.tsx:701,719` (`VOLUME_3D`, presets incl. `CT-Bone`); drag-rotate NOT_VERIFIED headlessly |
| D Oblique MPR | ABSENT (documented) | No oblique plane in `mpr.ts:37` (`MPR_PLANES = axial/coronal/sagittal`) |
| D Measurements on MPR planes | ABSENT (documented) | No measurement code path in `MprView.tsx` |
| E Threshold + region-growing segmentation, overlay, stats | IMPLEMENTED | `segmentation.ts:100,129,186`; `SegmentationPanel.tsx` |
| E Brush/erase with undo | IMPLEMENTED | `segmentation.ts:296` (`brushStroke`); axial plane only |
| E Rigid registration (FoR check + ≥3 landmarks, fusion) | IMPLEMENTED (first-3-landmark fit, NOT Kabsch/SVD — documented) | `registration.ts:185,308`; `RegistrationPanel.tsx`; `FusionView.tsx` |
| E DICOM SEG export | ABSENT (deliberate, documented — JSON is the export) | No SEG writer anywhere in `apps/viewer/src` |
| F Hanging protocols as data (CT 2×2+MPR, MR 2×2, DX 1×1, US 1×2) | IMPLEMENTED | `hanging.ts:73-118`; `App.tsx:896-908` (`applyProtocolForStudy`) |
| F Hanging-protocol customisation (arch §3 Settings Service) | ABSENT — see PAR-09 | Protocols are a hardcoded `const PROTOCOLS` array; no settings UI |
| F Current-vs-prior comparison (same Patient ID required) | IMPLEMENTED | `sync.ts:84`; `ComparisonView.tsx`; `App.tsx:975` |
| F Linked scroll/window (FoR-verified only) | IMPLEMENTED | `sync.ts:179,272,297`; `App.tsx:1116-1127` |
| F LRU cache 512 MB + prefetch (max 2) | PARTIAL — policy + eviction wired; byte sizes estimated, see PAR-14 | `cache.ts`; `App.tsx:1063-1110` (`(rows ?? 64) * (cols ?? 64) * 2`) |
| F PNG export with NON-DIAGNOSTIC label | IMPLEMENTED (footer legibility gap, see AUD-15) | `export.ts`; `App.tsx:1962-2012` |
| G Launch contract matches VIARA code (600 s, multi-study, JWT exp, renewal API) | PARTIAL — matching IMPLEMENTED except renewal, see PAR-01 | `launch.ts:253,388,412`; doc 18 (code-reading only, live NOT_VERIFIED) |
| G Deployment package (Dockerfile + nginx + CSP + compose + Orthanc) | PARTIAL — package exists, never run (NOT_VERIFIED) | `deployment/`; `milestone-g2-deployment-validation.md` (static only) |
| G Security review (2 fixed, 8 recorded) | IMPLEMENTED as recorded; G3-10 by design | `milestone-g-security-review.md`; `App.tsx` H1 fixes |
| H Gates 1–8 (Gate 1 PASS; 2–6 CONDITIONAL; 7 NOT_VERIFIED; 8 FAIL) | CONFIRMED by this audit — no gate changes | `docs/validation/evidence-register.md` §2 |
| Modes: web = full viewer | IMPLEMENTED | `App.tsx` web shell |
| Modes: desktop = full workstation | PARTIAL — shell exists, no desktop-only capability, no Windows installer, see PAR-06 | `apps/desktop/src/main.ts`; `apps/viewer/src/lib/modes.ts:150` (desktop row identical to web) |
| Modes: patient = read-only, 6 allowed / 11 refused, guard-enforced | IMPLEMENTED with gaps — see AUD-06 (defence-in-depth), PAR-04, PAR-05 | `modes.ts:320` (`guardAction`); `App.tsx:2999` (separate patient tree); `PatientView.tsx` |
| Modes: report view (patient ✅, web/desktop ❌) | PARTIAL — patient button exists, content always absent, see PAR-04 | `PatientView.tsx` report panel; `App.tsx:2802` (`reportText={null}`) |
| Modes: no persistence in patient mode | IMPLEMENTED (verified: modes-check 25/25, incl. "nothing persisted" check, re-run by auditor) | `App.tsx:608,726`; `modes-check.mjs` M-g |

## 4. Findings

### PAR-01 — Token renewal claimed but absent: launched sessions end at 600 s

- **Severity:** HIGH
- **Affected feature:** VIARA launch sessions / DICOMweb access
- **Affected implementation files:** `apps/viewer/src/lib/launch.ts` (412+ `renewLaunchToken`, 388 `viewerRenewUrlFromDicomWebBase`), `apps/viewer/src/App.tsx` (no call site), `docs/reverse-engineering/18-viara-launch-contract.md`, `docs/delivery/handover.md` §2.4
- **Reproduction steps:** `grep -rn 'renewLaunchToken\|viewerRenewUrl' apps/viewer/src/App.tsx apps/viewer/src/lib/*.ts apps/viewer/src/components/*.tsx | grep -v test | grep -v 'lib/launch.ts'` → zero hits. Launch, wait past 600 s, use the viewer.
- **Actual result:** No renewal timer, loop, or UI exists. `launch.ts:59-62` states the viewer does not auto-renew and "the caller owns scheduling" — no caller does.
- **Expected result:** Handover §2.4: token "renewed via `POST /api/pacs/viewer-renew` every 8 min"; doc 18 renewal row. Either renewal is wired or the claim is removed and the 10-minute cap is surfaced.
- **Evidence:** Grep output (zero call sites); handover §2.4 quote; `launch.ts:59-62` quote.
- **Clinical or operational impact:** Every launched session longer than 10 minutes breaks mid-use (all PACS reads fail, user must relaunch from VIARA). First live use will hit this.
- **Required remediation:** Wire renewal at ~8 min with visible failure handling, or document the hard cap and correct the handover/doc 18.
- **Release-blocking:** yes.

### PAR-02 — MVP-02 duplicate detection: acceptance criterion unmet (duplicates imported silently)

- **Severity:** HIGH
- **Affected feature:** Local DICOM import / stack integrity
- **Affected implementation files:** `apps/viewer/src/lib/dicom.ts` (185-223), `apps/viewer/src/App.tsx` (2345-2355), `docs/reverse-engineering/16-functional-capability-matrix.md` (MVP-02)
- **Reproduction steps:** Import a folder containing the same SOP Instance UID twice (or the same files twice in one multi-select); count frames in the series.
- **Actual result:** Same SOP appears twice; frame count doubles; cine repeats slices. No SOP-UID dedupe exists anywhere on the import path.
- **Expected result:** MVP-02: "duplicate files detected, not duplicated in the browser".
- **Evidence:** `dicom.ts:185-223` (grouping only); `grep -ri duplicat apps/viewer/src` (dedupe only for launch lists, persistence records, volume slices — never import).
- **Clinical or operational impact:** Doubled frames corrupt navigation/cine and can make MPR refuse the series (`duplicate-slice`, `volume.ts:259-264`) after a "successful" import.
- **Required remediation:** Dedupe by SOP Instance UID on import, surface a "duplicates skipped" notice, add a regression test.
- **Release-blocking:** yes.

### PAR-03 — Multi-study workflows are broken by replace-on-import (B1 / comparison)

- **Severity:** HIGH
- **Affected feature:** Study browser, prev/next study, current-vs-prior comparison
- **Affected implementation files:** `apps/viewer/src/App.tsx` (2393 `setStudies(inScopeStudies)`; comment at 2483), `docs/reverse-engineering/17-system-architecture.md` §8 B1, `docs/delivery/handover.md` §1 (Milestone F)
- **Reproduction steps:** Import study A, then import study B in a separate action; check the study browser and the comparison picker (which needs two studies present).
- **Actual result:** Study A vanishes from state; only B remains. Comparison across separately imported studies is impossible — the F-check only worked because both studies arrived in one batch.
- **Expected result:** The study browser accumulates imported studies (B1: "Study list … selecting a series opens it"), and comparison works for any two loaded same-patient studies.
- **Evidence:** `App.tsx:2393`; no merge with existing `studies` (contrast measurements, which are merged at `:2403`).
- **Clinical or operational impact:** The normal PACS workflow (open current, then open prior) silently loses the current study. Cross-reference AUD-02.
- **Required remediation:** Merge imports by StudyInstanceUID, or document replace-on-import and change the comparison workflow accordingly.
- **Release-blocking:** yes.

### PAR-04 — Patient `reportView` is ✅ in the modes matrix, but the report content is always absent

- **Severity:** MEDIUM
- **Affected feature:** Patient Viewer — report view
- **Affected implementation files:** `apps/viewer/src/App.tsx` (2802 `reportText={null}`; comment at 2775: "reportText is null — no report source exists yet"), `apps/viewer/src/components/PatientView.tsx` (report panel renders `PATIENT_LABELS.reportUnavailable` when null), `docs/delivery/modes.md` §2 (`reportView` patient ✅)
- **Reproduction steps:** Open any patient launch; tap Report. The panel always shows "The report is not available here yet — please ask your centre."
- **Actual result:** The capability matrix grants `reportView` to patient mode and the button exists, but there is no report source anywhere in the codebase — no DICOMweb SR fetch, no VIARA report endpoint, no passed text. The honest fallback message is shown every time.
- **Expected result:** Either a real report source exists (and `reportView` ✅ is earned), or the matrix marks it PARTIAL/ABSENT with the honest fallback as the documented behaviour.
- **Evidence:** `App.tsx:2802`; `PatientView.tsx` `reportUnavailable` string; grep for report fetching in `src/` returns nothing.
- **Clinical or operational impact:** Low-moderate: patients are promised a report view that never delivers content; the fallback is honest, so the harm is a permanently unfulfilled feature rather than a wrong one. The matrix overstates the mode.
- **Required remediation:** Implement a report source (or mark `reportView` as not-yet-built in the matrix and modes.md, keeping the honest fallback).
- **Release-blocking:** no.

### PAR-05 — Patient `keyImages` is ✅ in the modes matrix, but no key image can ever appear in patient mode

- **Severity:** MEDIUM
- **Affected feature:** Patient Viewer — key-image viewing
- **Affected implementation files:** `apps/viewer/src/App.tsx` (persistence load skipped in patient mode, lines 605-612; `patientViewport` passes `measurements={[]}`, `onBookmarkKeyImage={undefined}`; `PatientView` receives `keyImages` from App state), `apps/viewer/src/components/PatientView.tsx` (key-image list renders from props)
- **Reproduction steps:** Open any patient launch; open the key-images list. It always shows "No key images yet" — there is no path by which a key image enters patient-mode state (persistence load skipped by design, no DICOMweb key-image/KOS fetch, no bookmark creation in the patient shell).
- **Actual result:** The list UI exists and the capability is ✅, but its content source is empty by construction in every patient session.
- **Expected result:** Either key images marked by the radiologist are fetched/shared into the patient launch (the actual clinical intent), or the matrix notes that the list is structurally empty in patient mode.
- **Evidence:** `App.tsx:605-612` (load skipped); no KOS/SR/key-image fetch in `lib/dicomweb.ts` or `lib/launchFetch.ts` (which fetches instances only).
- **Clinical or operational impact:** Low-moderate: a patient feature that can never show content; the radiologist's key images (the reason the feature exists) never reach the patient.
- **Required remediation:** Define and implement the key-image sharing path for patient launches, or correct the matrix.
- **Release-blocking:** no.

### PAR-06 — Desktop Workstation: no desktop-only capability, no Windows installer, auto-update is an inert stub

- **Severity:** MEDIUM
- **Affected feature:** VIARA Desktop Workstation (mode + Electron shell + distribution)
- **Affected implementation files:** `apps/viewer/src/lib/modes.ts` (150-177: desktop row identical to web), `apps/desktop/src/main.ts` (237-258 inert auto-updater; `viewerUrl` loads `file://…/index.html?mode=desktop`), `apps/desktop/package.json` (`dist:win-installer` script; NSIS config), `docs/delivery/desktop-framework-decision.md` §4, `docs/delivery/handover.md` §9
- **Reproduction steps:** (1) Compare `MODE_CAPABILITIES.desktop` with `.web` — identical in all 18 cells. (2) `npm run dist:win-installer` in this VM fails (`spawn wine ENOENT`, per the framework-decision doc) — no Windows installer was produced. (3) Read `setupAutoUpdater`: returns immediately unless `VIARA_UPDATE_FEED_URL` is set AND the user opts in; no feed/server/signing key exists.
- **Actual result:** "Desktop Workstation" today is the web viewer in an Electron shell with native file dialogs + preferences. The handover is honest about this ("Windows NSIS installer NOT produced"; modes.md §1.2: identical rows are "deliberate and honest"), but the user-facing label and the package.json NSIS config imply a distributable workstation that does not exist.
- **Expected result:** Either desktop-only capabilities are built (native file-system access beyond dialogs, multi-window/multi-monitor — the future divergences modes.md §1.2 names), or the mode is presented as "web viewer in a desktop shell" until then, with the installer produced on a Windows machine or via a CI runner with Wine.
- **Evidence:** `modes.ts:150-177`; framework-decision doc §4 (Wine absent, NSIS failed); `main.ts:237-258`.
- **Clinical or operational impact:** Moderate: the Linux `.tar.xz` build exists (92 MB, per MEMORY), but the user's Windows machine — the stated target — has no installer, no update path, and no capability beyond the browser viewer.
- **Required remediation:** Produce the Windows installer on a suitable machine (or document that desktop distribution is Linux-only for now); decide the auto-update story; diverge the desktop capability row only when a desktop-only feature lands.
- **Release-blocking:** no (for the web viewer; yes for any desktop release claim).

### PAR-07 — MVP-03 unsupported-transfer-syntax error: verified for thumbnails only, not the main viewport path

- **Severity:** MEDIUM
- **Affected feature:** DICOM decoding (compressed transfer syntaxes)
- **Affected implementation files:** `apps/viewer/src/lib/dicom.ts` (230-233 syntax list, used only by `renderThumbnail`), `apps/viewer/src/lib/cornerstone.ts` (47-66, no syntax handling), `apps/viewer/src/components/Viewport.tsx` (376-384, loader error → "Could not load stack: …"), `docs/reverse-engineering/16-functional-capability-matrix.md` (MVP-03)
- **Reproduction steps:** Import a JPEG/JPEG 2000/JPEG-LS/RLE DICOM; observe the viewport. No dataset, test, or headless check in this repo does this (all 9 datasets are Implicit VR LE uncompressed).
- **Actual result:** Behaviour unknown — may decode via bundled WASM decoders, may fail with a loader message, may fail per-frame. The explicit-error criterion is proven only for `renderThumbnail` (`{ ok: false, reason }`).
- **Expected result:** MVP-03 as written: "unsupported transfer syntax produces an explicit error, never a blank image" — for the viewer itself, not just thumbnails.
- **Evidence:** `dicom.ts:230-233`; `cornerstone.ts` (no codec/syntax registration); `dist/assets/` WASM decoders present but never observed in use.
- **Clinical or operational impact:** Real PACS data is commonly compressed; first contact with it is uncharacterised.
- **Required remediation:** Add one compressed synthetic dataset, record behaviour per syntax, declare the support table, make the viewport refuse unsupported syntaxes explicitly.
- **Release-blocking:** no (prototype; blocking before any live-PACS claim).

### PAR-08 — Architecture §3 promises beyond the build: 3×3/custom layouts, i18n/RTL, keyboard/mouse bindings

- **Severity:** MEDIUM
- **Affected feature:** Application shell (architecture §3)
- **Affected implementation files:** `apps/viewer/src/components/Toolbar.tsx` (10: `LayoutId = '1x1' | '1x2' | '2x1' | '2x2' | '2x3'`), `apps/viewer/src/App.tsx` (2300-2326: only `[`/`]` study navigation as a keyboard binding), `apps/viewer/src/components/PatientView.tsx` (`PATIENT_LABELS` — the only bilingual strings; no i18n framework), `docs/reverse-engineering/17-system-architecture.md` §3
- **Reproduction steps:** (1) List layouts — no 3×3, no custom layout. (2) Search for an i18n system — none; the app is English-only except the header Arabic subtitle and the patient-view bilingual labels. (3) Search for keyboard/mouse binding configuration — only the `[`/`]` handler exists.
- **Actual result:** Three architecture-§3 shell items are absent or partial: layouts (5 of the promised set, no 3×3/custom), i18n/RTL (patient view only, hard-coded strings, no locale switcher), bindings (one hardcoded shortcut, no configuration).
- **Expected result:** Architecture §3 as written (layouts "1×1, 1×2, 2×2, 2×3, 3×3, custom"; "i18n (AR/EN, RTL)"; "keyboard/mouse bindings").
- **Evidence:** Cited lines; `modes.md` §5 ("the app currently has no i18n system").
- **Clinical or operational impact:** Low-moderate: an Arabic-first user base gets an English-only workstation (except the patient shell); no 3×3 layout for multi-series review.
- **Required remediation:** Either build the missing shell pieces or downgrade architecture §3 to the implemented set (5 layouts; patient-only bilingual; `[`/`]` navigation).
- **Release-blocking:** no.

### PAR-09 — Hanging-protocol customisation (architecture §3 Settings Service) is absent

- **Severity:** MEDIUM
- **Affected feature:** Settings / hanging protocols
- **Affected implementation files:** `apps/viewer/src/lib/hanging.ts` (73-118: hardcoded `const PROTOCOLS` array), `apps/viewer/src/components/HangingProtocolPicker.tsx` (picker over the fixed list only), `docs/reverse-engineering/17-system-architecture.md` §3 ("Settings Service … hanging-protocol customisation, mouse/keyboard bindings, window presets")
- **Reproduction steps:** Look for any UI or persistence for editing, adding, or reordering protocols — none exists. Protocols can only change by editing source.
- **Actual result:** Protocols are data (good — `resolveProtocol`, `hanging.ts:158`), but the catalogue is fixed at build time; a centre cannot adapt a protocol without a code change.
- **Expected result:** Architecture §3: user preferences including hanging-protocol customisation.
- **Evidence:** `hanging.ts:73` (`const PROTOCOLS: HangingProtocol[] = [` — module-level constant, no load/save path).
- **Clinical or operational impact:** Low-moderate: workflow customisation is a stated design goal; without it every centre gets the same four protocols.
- **Required remediation:** Add protocol persistence + an editor (or record customisation as out of scope in the architecture doc).
- **Release-blocking:** no.

### PAR-10 — The MVP matrix still lists every MVP row as PLANNED; README contradicts itself on test counts

- **Severity:** LOW
- **Affected feature:** Documentation accuracy (evidence docs)
- **Affected implementation files:** `docs/reverse-engineering/16-functional-capability-matrix.md` (21 `PLANNED` hits, 0 `IMPLEMENTED`), `apps/viewer/README.md` (line 21: "456/456 pass"; line 555: "npm test — 394 tests (17 files)")
- **Reproduction steps:** `grep -c PLANNED` on the matrix → 21; `grep -n '456\|394' apps/viewer/README.md`.
- **Actual result:** The matrix was never updated from its pre-build state, so a reader cannot tell from it what is built. The README states both the current (456) and the superseded Milestone-H (394) test counts.
- **Expected result:** Matrix rows updated to the auditor's §2 statuses (or at least to IMPLEMENTED/PARTIAL/ABSENT); README counts consistent.
- **Evidence:** Grep counts above; this document's §2 table is the corrected record.
- **Clinical or operational impact:** None directly; stale scope docs mislead planning and future audits.
- **Required remediation:** Update the matrix statuses and the README test count; treat the matrix as a living doc on each milestone.
- **Release-blocking:** no.

### PAR-11 — Audit mode attribution is a string prefix, not a structured field

- **Severity:** LOW
- **Affected feature:** Audit log
- **Affected implementation files:** `apps/viewer/src/lib/audit.ts` (no `mode` field), `apps/viewer/src/App.tsx` (797-800), `docs/delivery/modes.md` §4
- **Reproduction steps:** `grep -n mode apps/viewer/src/lib/audit.ts` → no hits; inspect a recorded event — mode appears only inside free-text `detail`.
- **Actual result:** The interim `[mode:<mode>]` prefix (modes.md §4) is still the only mode record; the "proper fix" (optional `mode` field on `AuditEvent`) was never done.
- **Expected result:** Structured `mode` field; prefix migrated and removed in the same change.
- **Evidence:** Grep result; modes.md §4.
- **Clinical or operational impact:** Low: mode-filtered audit review depends on string parsing; a pasted annotation containing `[mode:…]` could confuse a grep-based reader.
- **Required remediation:** Add the field and migrate.
- **Release-blocking:** no.

### PAR-12 — Multiframe series are not navigable (architecture §8 B2, local import)

- **Severity:** MEDIUM
- **Affected feature:** Stack navigation / cine for multiframe series
- **Affected implementation files:** `apps/viewer/src/lib/dicom.ts` (109-183: `NumberOfFrames` never read), `apps/viewer/src/App.tsx` (one `ParsedDicom`/imageId per file), `docs/reverse-engineering/17-system-architecture.md` §8 B2
- **Reproduction steps:** `grep -ri 'NumberOfFrames\|multiframe' apps/viewer/src` → only `dicomweb.ts:89,477-478` (QIDO metadata). Import a multiframe file: it appears as one image; frames 2..N unreachable.
- **Actual result:** B2 ("Scroll/cine through a multiframe or multi-slice series") holds only for multi-slice series. A multiframe file silently shows frame 1 with no notice.
- **Expected result:** Multiframe expansion (or an explicit "multiframe not supported" refusal at import).
- **Evidence:** Cited grep; `dicom.ts` has no `x00280008` read.
- **Clinical or operational impact:** Ultrasound cine loops and multiframe CT/MR show only the first frame; a user could believe they saw the whole series.
- **Required remediation:** Implement multiframe expansion or an explicit refusal; add a multiframe synthetic test case.
- **Release-blocking:** no (prototype scope).

### PAR-13 — Out-of-scope items are correctly absent (no over-claim) — recorded as a pass

- **Severity:** INFORMATIONAL
- **Affected feature:** Scope discipline (architecture §9)
- **Affected implementation files:** Whole of `apps/viewer/src/` (searched): no mammography workflow, no PET SUV, no STOW-RS, no DIMSE, no DICOM print, no DICOM SEG/SR writer, no AI segmentation/diagnosis, no deformable registration, no curved planar reconstruction / vessel analysis / virtual endoscopy, no DICOMDIR support, no diagnostic/regulatory claim in UI or README (the header badge reads "MVP — NOT FOR DIAGNOSTIC USE").
- **Reproduction steps:** Greps for `SEG\b`, `STOW`, `DIMSE`, `SUV`, `mammograph`, `print` across `apps/viewer/src` return only comments stating these are out of scope / not built.
- **Actual result:** The out-of-scope list in architecture §9 and handover §1 ("What was NOT built") matches the code exactly. No mock or stub stands in for any of these on a production path — the only mock in the project is the test DICOMweb gateway (profile-gated, loopback, synthetic data).
- **Expected result:** (Baseline recorded; no action.)
- **Evidence:** Grep results; handover §1 out-of-scope list; `segmentation.ts` header (SEG deliberately not built).
- **Clinical or operational impact:** None — correct scope discipline is the baseline.
- **Required remediation:** None.
- **Release-blocking:** no.

### PAR-14 — LRU 512 MB budget: policy implemented, measurement estimated (F4 claim is partial)

- **Severity:** LOW
- **Affected feature:** Memory budget / cache (Milestone F4)
- **Affected implementation files:** `apps/viewer/src/lib/cache.ts`, `apps/viewer/src/App.tsx` (1063-1110, 2504)
- **Reproduction steps:** Read the byte-size arguments: `(image.rows ?? 64) * (image.columns ?? 64) * 2` — a 2-bytes/pixel estimate with 64×64 fallbacks. Largest validation: 200 × 64×64 × 2 B ≈ 1.6 MB vs a 512 MB budget.
- **Actual result:** Eviction is real and wired to the Cornerstone cache, but the budget is enforced in estimated bytes; the "Cache X MB / 512 MB" readout is an estimate, not a measurement.
- **Expected result:** Real decoded byte sizes, or the readout labelled as estimated; budget validated at realistic series sizes.
- **Evidence:** `App.tsx:1109,2504`; `cache.ts` header ("never a guessed constant" — the caller passes a guessed constant).
- **Clinical or operational impact:** Low at prototype scale; at real scale the estimate can be wrong 2× either way (early eviction/thrashing or late eviction/memory pressure).
- **Required remediation:** Use real image byte sizes; validate at 1,000–5,000 images.
- **Release-blocking:** no (blocking for any memory claim).

### PAR-15 — MPR/3D boundaries are partial exactly as documented (oblique MPR, MPR measurements, >1M-voxel cross-check)

- **Severity:** MEDIUM
- **Affected feature:** MPR / 3D / projections
- **Affected implementation files:** `apps/viewer/src/lib/mpr.ts` (37: planes axial/coronal/sagittal only), `apps/viewer/src/components/MprView.tsx` (143: `PROJECTION_CHECK_MAX_VOXELS = 1_000_000`; 766: cross-check skipped above it), `docs/validation/evidence-register.md` Gate 5
- **Reproduction steps:** Read `MPR_PLANES` and the cross-check gate; confirm no measurement tool is wired in `MprView.tsx`.
- **Actual result:** The handover's documented limitations are accurate: no oblique MPR, no measurements on MPR planes, projection cross-check skipped for volumes over 1M voxels, 3D drag-rotate never exercised headlessly.
- **Expected result:** (Boundaries as documented; no action unless the claims change.)
- **Evidence:** Cited lines; handover §4 items 7-11.
- **Clinical or operational impact:** Moderate for advanced use: reformats cannot be measured on, and the independent projection cross-check — the only check that the displayed MPR value is right — silently does not run on large (i.e. real) volumes.
- **Required remediation:** Implement MPR measurements and oblique reformats, or keep them explicitly out of scope; make the cross-check skip visible in the UI (it currently is a status line — verify it is shown, not just computed).
- **Release-blocking:** no.

### PAR-16 — Settings token survives close-study until tab close (G3-10, by design)

- **Severity:** LOW
- **Affected feature:** DICOMweb token lifecycle
- **Affected implementation files:** `apps/viewer/src/components/DicomWebSettings.tsx` (sessionStorage token), `apps/viewer/src/App.tsx` (2244: `discardLaunchToken()` only for the launch token, only when no in-scope study remains), `artifacts/validation/milestone-g-security-review.md` (G3-10)
- **Reproduction steps:** Set a DICOMweb token in settings, close the study, reopen settings — the token is still stored for the tab lifetime.
- **Actual result:** As recorded: by design, not a bug. The launch token is discarded on last-study close; the settings token is not.
- **Expected result:** (Recorded design decision; no action unless the decision changes.)
- **Evidence:** G3-10 in the security review; `App.tsx:2244`.
- **Clinical or operational impact:** Low: a settings token persists longer than the study it was used for, in the same tab. Combined with PAR-11's override behaviour (AUD-11), the interaction deserves a decision note.
- **Required remediation:** None required; re-confirm the design decision alongside the AUD-11 fix.
- **Release-blocking:** no.

## 5. Findings summary

| Severity | Count | Release-blocking |
|---|---|---|
| CRITICAL | 0 | 0 |
| HIGH | 3 (PAR-01, PAR-02, PAR-03) | 3 |
| MEDIUM | 8 (PAR-04, PAR-05, PAR-06, PAR-07, PAR-08, PAR-09, PAR-12, PAR-15) | 0 |
| LOW | 4 (PAR-10, PAR-11, PAR-14, PAR-16) | 0 |
| INFORMATIONAL | 1 (PAR-13) | 0 |
| **Total** | **16** | **3** |

The 3 most serious findings: **PAR-01** (token renewal claimed but absent — sessions die at 600 s), **PAR-02** (duplicate detection criterion unmet), **PAR-03** (replace-on-import breaks multi-study workflows). PAR-01/02/03 share root causes with AUD-01/03/02 in the companion audit (`INDEPENDENT_IMPLEMENTATION_AUDIT.md`).

## 6. NOT_VERIFIED list (this reconciliation could not verify — never PASS)

- Live PACS / real VIARA gateway: token issuance, renewal, scope enforcement, error shapes, gateway DICOMweb root path, CORS, `pacs_viewer_token` cookie discrepancy.
- Real-browser GPU render (user checklist C0–C12 + D/E/F/G + M1–M5 pending); real clinical DICOM of any kind.
- Compressed transfer syntaxes and multiframe series in the main path (PAR-07, PAR-12).
- Docker deployment run: Dockerfile never built, stack never up, no study loaded, no `nginx -t`, Orthanc DICOMweb plugin unverified, CSP enforcement in a running server.
- Memory at scale (512 MB budget exercised only at ~1.6 MB); memory return-to-baseline after close; 1,000–5,000-image series; real-GPU performance.
- WebGL-gate state in a truly WebGL-less browser; 3D drag-rotate; MPR/3D on real clinical series.
- Windows/macOS desktop installer; desktop native dialogs on a real machine; desktop auto-update (inert by design).
- Pixel-level linked-window VOI equality on the prior viewport; negative sync case headless.
- Patient report content and radiologist key images reaching the patient launch (no source exists — PAR-04, PAR-05).
- Any diagnostic / regulatory readiness (Gate 8 FAIL, unchanged).

## 7. Verification record (commands run by the auditor)

| Command | Result |
|---|---|
| `cd apps/viewer && npm test` | 456/456 PASS (22 files), 20.10 s |
| `cd apps/viewer && npx tsc -b` | exit 0 |
| `cd apps/viewer && npm run build` | PASS, 33.38 s; `index-DsypEMLi.js` md5 `2b25a8e5181ac78b2b3aa70988f3bc05` (byte-identical to claimed dist) |
| `datasets/.venv/bin/python datasets/validate_geometry.py` | 47/47 PASS |
| `datasets/.venv/bin/python datasets/validate_volume.py` | 36/36 PASS |
| `datasets/.venv/bin/python datasets/validate_large_series.py` | 15/15 PASS |
| `datasets/.venv/bin/python datasets/validate_comparison.py` | 10/10 PASS |
| `node tests/headless/modes-check.mjs` | 25/25 PASS on the rebuilt dist |
| `grep -c PLANNED docs/reverse-engineering/16-functional-capability-matrix.md` | 21 (matrix never updated from pre-build state) |

*End of feature-parity reconciliation. Baseline recorded 2026-12-01. No source file was modified.*
