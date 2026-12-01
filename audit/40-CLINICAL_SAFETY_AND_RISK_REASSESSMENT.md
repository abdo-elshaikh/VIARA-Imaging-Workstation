# 40 — Clinical Safety and Risk Reassessment (W6, Phase 18)

**Auditor:** independent workstream W6 (did not build this code, did not perform any earlier audit or remediation).
**Date:** 2026-12-01.
**Audited dist:** `apps/viewer/dist/assets/index-DpX6Fojy.js`, md5 `81e952c233c0cc0323137fa7de9a6034` (verified unchanged before and after this workstream).
**Status of the product:** ENGINEERING PROTOTYPE, NOT READY for clinical use. Nothing in this document is a claim of compliance, clearance, or diagnostic suitability.

## 0. What this document is and is not

This is an **applicability assessment and hazard review**, not a risk-management file and not a regulatory submission. It reviews the standards that would apply to this product *if* it were developed as a medical device, lists hazards with causes, controls, verification evidence and residual risk, and records **Gate H as FAIL** with reasons. It does **not** claim compliance with any standard, does not establish an intended use, and does not authorise diagnostic use. Technical testing alone — including every headless check cited here — does not establish clinical suitability. That requires, at minimum: a written intended use, a risk-management file per ISO 14971, a software lifecycle per IEC 62304, usability validation per IEC 62366-1, clinical validation on real data with independent qualified clinical review, and regulatory authorisation in each intended market. None of that exists for this product.

## 1. Standards applicability (assessment only — no compliance claimed)

| Standard / regulation | What it covers | Applicability to this product | Status in this project |
|---|---|---|---|
| IEC 62304 (medical device software lifecycle) | Software development, maintenance, risk-based class (A/B/C) | **Applicable if the viewer is a medical device.** A viewer that displays images for diagnosis, measures anatomy, reconstructs MPR/3D and exports derived images would almost certainly be Class B or C software. | Not applied. No software safety classification, no lifecycle file, no SOUP list (the SBOM in `32-DEPENDENCY_AND_LICENSE_AUDIT.md` is a dependency inventory, not a 62304 SOUP record). |
| ISO 14971 (risk management) | Hazard identification, risk estimation/evaluation/control, residual-risk acceptability, production/post-production monitoring | **Applicable if the viewer is a medical device.** This document (§3) is a hazard *review*, not a 14971 risk-management file: no risk acceptability criteria, no risk-management plan, no traceability matrix. | Not applied. No risk-management file exists. |
| IEC 62366-1 (usability engineering) | Use-related hazard analysis, user-interface evaluation, usability validation | **Applicable.** A diagnostic viewer is used under time pressure by clinicians; use errors (wrong patient, wrong side, missed images) are clinical hazards. | Not applied. No use specification, no formative/summative usability evaluation. The design/UX audit (W4) is a design review, not usability validation. |
| DICOM PS3.14 (Grayscale Standard Display Function) | Consistent grayscale presentation across displays; calibration | **Applicable in part.** The viewer renders through the browser/Cornerstone VOI pipeline with no display calibration, no GSDF conformance statement, and no display QA. Headless pixel checks prove the *pipeline* maps values consistently, not that any physical display presents them correctly. | Not applied. No GSDF claim is made anywhere in the product, which is correct — but a diagnostic claim would require it. |
| DICOM PS3.3 / PS3.5 / PS3.6 (information model, encoding) | Correct interpretation of DICOM objects, transfer syntaxes, UIDs | **Applicable.** The viewer implements a subset: Implicit/Explicit VR Little Endian only in the main decode path (see HAZ-09), single-frame only for multiframe (HAZ-10), no DICOM SEG/SR writing. | Partially implemented; limitations are documented but not all are surfaced in the UI. |
| FDA 21 CFR 820 / QMSR; EU MDR 2017/745 (Class IIa/IIb imaging software) | Quality management, premarket authorisation (510(k) / CE) | **Applicable in the target markets if diagnostic use is intended.** A PACS viewer with measurement and MPR is a regulated device in the US and EU. | No QMS, no submission, no clearance. Gate 8 FAIL. |
| HIPAA / GDPR / local health-data law | Patient-data confidentiality, access control, audit, breach handling | **Applicable to any deployment handling patient data.** The viewer itself stores patient data in browser storage (see `31-SECURITY_AND_PRIVACY_AUDIT.md` §5) and audits access. | No privacy impact assessment, no data-protection review, no retention policy. Patient mode exists but its guarantees are code-level only (see HAZ-13). |
| IEC 62304 / ISO 14971 cybersecurity (FDA §524B, MDCG 2019-16) | Secure development, SBOM, vulnerability management | **Applicable.** A networked viewer handling patient data needs a vulnerability process. | No vulnerability process; `npm audit` has never completed successfully (see doc 32 §7). |

## 2. Gate H — FAIL

Gate H (Diagnostic Use Readiness) is recorded as **FAIL**, not NOT_VERIFIED, because the gap is structural: passing it requires work this project cannot do by itself. Reasons, each independently sufficient:

1. **No intended use exists.** No intended-use document, no intended user population, no clinical environment statement.
2. **No regulatory assessment exists.** IEC 62304 / ISO 14971 / IEC 62366-1 / target-market regulations have not been assessed beyond this document's applicability table.
3. **No risk-management file exists.** This document is a hazard review, not a 14971 file (no acceptability criteria, no plan, no production monitoring).
4. **No independent clinical review exists.** No radiologist has reviewed the viewer, its measurements, or its display against clinical ground truth.
5. **No clinical validation exists.** All validation is synthetic phantoms + headless Chromium. No real clinical series, no de-identified clinical dataset, no comparison against a reference viewer on clinical data.
6. **No regulatory authorisation exists.** No FDA 510(k), CE mark, or other clearance.
7. **No quality-management system exists** covering development, verification, release, and post-market surveillance.

## 3. Hazard register

Severity scale for residual risk: **P0** = can cause wrong-patient or wrong-side clinical action; **P1** = can materially misrepresent imaging information; **P2** = can mislead or lose work; **P3** = minor / operational. "Verification evidence" cites only evidence this workstream reproduced or read in the audit baseline; headless evidence is labelled as such and never upgraded to clinical evidence.

### HAZ-01 — Wrong-patient attribution at import (conflicting PatientID silently merged)

- **Cause:** `checkImportBatch` / `groupIntoStudies` merged files sharing a SOP UID or Study UID under the first file's PatientID with no warning (B-13, baseline). Remediation claims quarantine + `verifyNoMixing` wired into the import path.
- **Hazardous situation:** A study is displayed, measured, exported or compared under the wrong patient's identity.
- **Potential harm:** Wrong-patient diagnosis, treatment, or reporting. Death or serious injury is conceivable in a diagnostic workflow.
- **Existing controls:** Import-batch conflict quarantine (claimed fixed, re-verified by other workstreams, not re-run by W6 headlessly — see §4); patient-isolation checks in the headless C/F suites.
- **Control effectiveness:** PARTIAL — the control is code-level and unit/headless-tested only; no clinical-series test, no test with real-world messy data (e.g. same Study UID re-used across patients by a modality, which happens in practice).
- **Verification evidence:** Baseline audit PID-03/PID-04 reproduction (prior audit); remediation evidence (R3). W6 did not re-run the conflict import headlessly (lock contention; see §4).
- **Residual risk:** **P0.** The control must be re-verified by independent reproduction on the audited dist before any clinical claim; until then the capability (multi-study import) is blocked for clinical use.
- **Required remediation:** Independent headless + real-data re-verification of the quarantine path; a visible, persistent warning naming both identities; a regression test that cannot be bypassed by import order.
- **Required independent review:** Clinical safety review of the import path by a qualified reviewer before any release.

### HAZ-02 — Staff data visible in a Patient Viewer session (config-driven mode race)

- **Cause:** Mode resolved asynchronously; persistence load ran while mode was still `'web'`, merging staff records into a patient session (B-12, baseline). Remediation claims a synchronous `modeResolved` gate.
- **Hazardous situation:** A patient (or referring doctor) sees another patient's key images / measurements.
- **Potential harm:** Privacy breach; loss of trust; regulatory breach (HIPAA/GDPR). Not a misdiagnosis hazard, but a serious safety/privacy hazard.
- **Existing controls:** `modeResolved` gate + persisted-record merge skipped in patient mode (code, `App.tsx:761-886, 2871`); `guardAction` at the import funnel.
- **Control effectiveness:** Claimed fixed; **W6 re-verified headlessly (probe W6-6)** — see §4. Result recorded there.
- **Verification evidence:** W6 probe W6-6 (config-driven patient mode in a shared origin after a staff seed).
- **Residual risk:** **P1 while unverified; P2 if the W6 re-verification passes.** Even when fixed, the control is a single boolean gate in application code with no defence in depth at the storage layer (the IndexedDB store itself does not partition by mode).
- **Required remediation:** Storage-layer partitioning (patient mode cannot read web-mode keys at all); a regression test for config-driven patient mode in a shared context on every release.
- **Required independent review:** Privacy review of the patient-mode data model.

### HAZ-03 — Incorrect left/right orientation (markers, flip, rotate)

- **Cause:** Orientation markers derive from IOP only; flip/rotate were visual no-ops at baseline (B-08/B-09/B-10). Remediation claims presentation-path flip/rotate + `orientationMarkersForDisplay` composing IOP with the active transform.
- **Hazardous situation:** A flipped or rotated image is labelled with the wrong side, or a clinician believes a flip was applied when it was not.
- **Potential harm:** Wrong-side diagnosis or intervention. P0-class harm.
- **Existing controls:** `orientationMarkersForDisplay(iop, displayTransform)`; flip-rotate pixel-diff check 35/35 (baseline, re-verified by other workstreams on the audited dist).
- **Control effectiveness:** Claimed fixed and pixel-verified headlessly. W6 did not re-run the pixel-diff harness (lock contention; see §4). The rotation-direction assumption (+90° is clockwise on screen) is verified by a unit test, not by a clinical observer.
- **Verification evidence:** Baseline flip-rotate check 35/35; `mpr.test.ts` / `orientationMarkersForDisplay` unit tests.
- **Residual risk:** **P1.** Headless pixel-diff proves the transform moves pixels; it does not prove a radiologist reads the resulting markers correctly, and the oblique-IOP tie-break (GEO-05) is still an arbitrary dominant-axis choice.
- **Required remediation:** Clinical-observer verification of markers under every flip/rotate combination; a defined rule (not a tie-break) for oblique orientations, or an explicit "orientation uncertain" state.
- **Required independent review:** Clinical review of the orientation display.

### HAZ-04 — Incorrect pixel values (rescale, ROI statistics)

- **Cause:** ROI statistics depended on a loader-internal `preScale` heuristic (AUD-07, by design, not fixed); two rescale defects were found and fixed during Milestones B/C (ROI ignoring rescale → 1100 instead of HU 76; double-rescale → −924).
- **Hazardous situation:** An ROI reports wrong HU (e.g. a lesion characterised as fat instead of soft tissue).
- **Potential harm:** Mischaracterisation, missed finding, wrong follow-up.
- **Existing controls:** `applyRescale` + `alreadyRescaled` check; geometry validation 47/47 (HU 76/−1024 exact, ROI block 100 HU / disk 50 HU).
- **Control effectiveness:** PARTIAL — the `preScale` heuristic is still the mechanism (AUD-07 explicitly not touched by remediation, by design). It is correct for the tested transfer syntaxes and rescale shapes, unproven for others.
- **Verification evidence:** Geometry validation 47/47 (Python, synthetic); headless C-check ROI means (rect 100.0 HU, ellipse 50.0 HU).
- **Residual risk:** **P1.** The hazard is latent: it fires only for rescale shapes the heuristic misreads, which synthetic phantoms may not contain.
- **Required remediation:** A design decision on AUD-07 (explicit rescale-matrix handling with a test for every rescale shape), plus ROI verification on real clinical series with known HU.
- **Required independent review:** Quantitative-imaging review against a reference viewer.

### HAZ-05 — Incorrect measurements (distance / angle / area)

- **Cause:** Measurement math is patient-space (ADR-004) and validated against analytic ground truth (50.0 mm, 90.0°, oblique 40.0 mm). Failure modes: uncalibrated images (explicit `px` state), geometry-sorting errors, click-mapping shifts (fixed in Milestone E: label wrap shifted clicks ~2.7 mm).
- **Hazardous situation:** A lesion is measured wrong and staged or followed incorrectly.
- **Potential harm:** Wrong staging, wrong follow-up interval, unnecessary intervention.
- **Existing controls:** Patient-space geometry; explicit uncalibrated state; geometry validation 47/47; headless C-check distance 50.0 mm / angle 90.0°.
- **Control effectiveness:** GOOD for the tested cases (synthetic, axial, calibrated). Unproven for anisotropic spacing, oblique planes, and MPR planes (no measurements on MPR planes — an explicit limitation).
- **Verification evidence:** Geometry validation 47/47; headless C-check 31/31 (prior runs).
- **Residual risk:** **P2** for calibrated axial stacks; **P1** for uncalibrated or oblique data, where the only control is the explicit `px` label — which a hurried user can overlook.
- **Required remediation:** Make the uncalibrated state impossible to overlook (persistent banner, not just a unit label); clinical-series measurement comparison vs a reference viewer.
- **Required independent review:** Clinical measurement validation.

### HAZ-06 — Incorrect reconstruction (MPR / projections)

- **Cause:** Slab-extent off-by-one dropped the edge slice (B-11: full-slab AvgIP 2.3 HU instead of −40.5 HU). Remediation claims `planeExtentMm = n·spacing` and re-verification (−40.5 HU in the UI).
- **Hazardous situation:** An MPR or projection shows wrong values or omits anatomy at the slab edge.
- **Potential harm:** Missed lesion at the volume edge; wrong quantitative reading.
- **Existing controls:** `planeExtentMm` fix; MPR cross-check line (projection cross-check 100 HU); volume validation 36/36.
- **Control effectiveness:** Claimed fixed; B-11 re-verified by other workstreams on the audited dist. W6 did not re-run the MPR harness.
- **Verification evidence:** Volume validation 36/36; headless D-probe 19/19 (prior runs).
- **Residual risk:** **P2.** MPR is validated only on a 24-slice 64×64 phantom; no real multi-slice clinical series, no oblique MPR (explicitly skipped), no measurements on MPR planes.
- **Required remediation:** MPR verification on real clinical volumes (multiple vendors, anisotropic spacing, gaps); a defined policy for oblique MPR (build it or refuse it explicitly).
- **Required independent review:** Clinical review of MPR rendering.

### HAZ-07 — Missing images / incomplete studies (silent import failures, duplicates, replacement)

- **Cause:** Baseline: truncated files listed as normal studies (B-06), PixelData-less files accepted (B-07), duplicate SOP doubled stacks (B-03), import replaced all studies (B-02). All four claim remediation (integrity validation, dedupe, merge).
- **Hazardous situation:** A clinician reads a study believing it complete when slices are missing, doubled, or replaced.
- **Potential harm:** Missed finding (missing slice), double-counted anatomy (duplicated slice), wrong comparison (replaced study).
- **Existing controls:** `validateDicomIntegrity` (no/zero-length PixelData, offset/length past EOF, payload shorter than rows×cols×frames×samples×bytes); `checkImportBatch` dedupe by SOP UID; `mergeStudies`.
- **Control effectiveness:** **W6 re-verified headlessly (probes W6-4a/b/c)** for truncated, PixelData-less and huge-geometry files — see §4. Dedupe/merge re-verified by other workstreams (import-integrity 16/16), not by W6.
- **Verification evidence:** W6 probe W6-4 (fixtures crafted with pydicom from the synthetic phantom); baseline import-integrity check.
- **Residual risk:** **P2** for the verified refusal paths; **P1** for paths W6 did not re-run (dedupe, merge) and for transfer-syntax failures in the main decode path (AUD-10: explicit-error claim verified for thumbnails only).
- **Required remediation:** Independent re-verification of dedupe/merge on the audited dist; explicit-error verification for unsupported transfer syntaxes in the main viewport path; a study-completeness indicator (expected vs received instance count) in the UI.
- **Required independent review:** Clinical review of import failure handling.

### HAZ-08 — Misleading display (blank/black viewport presented as a loaded study)

- **Cause:** Same root as HAZ-07 (B-06/B-07). A black viewport with full metadata looks like a loaded study.
- **Hazardous situation:** A clinician acts on an empty viewport believing the study loaded.
- **Potential harm:** Missed diagnosis; false reassurance.
- **Existing controls:** Same integrity validation as HAZ-07; empty-viewport PNG export refused.
- **Control effectiveness:** As HAZ-07 (W6-4a/b/c re-verified).
- **Verification evidence:** W6 probe W6-4.
- **Residual risk:** **P2.**
- **Required remediation:** As HAZ-07; plus a "no image data" state that cannot be mistaken for a loaded image (distinct background, explicit text, no metadata panel implying a study).
- **Required independent review:** Usability review of failure states (IEC 62366-1).

### HAZ-09 — Unsupported transfer syntax silently mishandled

- **Cause:** Main decode path delegates transfer-syntax support to the loader; only Implicit/Explicit VR Little Endian are in `SUPPORTED_TRANSFER_SYNTAXES`; explicit-error behaviour verified for thumbnails only (AUD-10).
- **Hazardous situation:** A JPEG 2000 / JPEG-LS / RLE / MPEG study fails to decode, or decodes partially, without a clear error.
- **Potential harm:** Missing images (HAZ-07) or a misleading partial display.
- **Existing controls:** Thumbnail-path explicit error; WASM decoders for JPEG/JPEG-LS/JPEG 2000 are bundled (see SBOM doc 32).
- **Control effectiveness:** NOT_VERIFIED for the main viewport path.
- **Verification evidence:** None for the main path. The decoders exist in `dist/assets/` but were never exercised end-to-end on a compressed clinical series in any audit.
- **Residual risk:** **P1.** Compressed transfer syntaxes are the norm in clinical PACS, not the exception.
- **Required remediation:** End-to-end decode verification for every transfer syntax the product claims, on real compressed series; an explicit, visible refusal for anything unsupported.
- **Required independent review:** Interoperability testing against a real PACS.

### HAZ-10 — Multiframe data silently truncated to frame 1

- **Cause:** Multiframe files import as a single image showing frame 1 only (AUD-09); a warning exists but the limitation is structural.
- **Hazardous situation:** A cine / multiframe study (US, XA, CT perfusion) shows one frame as if it were the whole study.
- **Potential harm:** Missed temporal finding; wrong interpretation of a dynamic study.
- **Existing controls:** A warning at import ("only frame 1 is shown").
- **Control effectiveness:** WEAK — a warning is not a control for a diagnostic reader who may not see it, and the study browser still presents the file as a normal single-slice study.
- **Verification evidence:** Code + baseline audit; no headless multiframe test exists.
- **Residual risk:** **P1.**
- **Required remediation:** Either support multiframe (frame navigation) or refuse multiframe files explicitly at import; never present frame 1 as a complete study.
- **Required independent review:** Clinical review of multiframe handling.

### HAZ-11 — Incorrect registration / fusion

- **Cause:** Rigid-only registration with a first-3-landmark orthonormal-basis fit (NOT Kabsch/SVD least-squares); fusion is nearest-neighbour on one axial slice at fixed WW 400 / WL 40.
- **Hazardous situation:** A fused or registered overlay misaligns anatomy between two series.
- **Potential harm:** Wrong lesion correspondence; wrong change assessment.
- **Existing controls:** FoR check + explicit RMS display; recovered translation (5.0, −2.0, 3.0) mm exact, RMS 0.33 mm on the synthetic shifted series (headless E-check 34/34).
- **Control effectiveness:** GOOD for the synthetic case (exact, noise-free landmarks). Unproven for noisy/over-determined real landmarks, where the first-3-landmark fit honours the first three pairs exactly and carries residual in the rest.
- **Verification evidence:** Headless E-check 34/34 (prior runs); volume-shifted validation 10/10.
- **Residual risk:** **P2.** The fusion display is labelled a visual aid, not a diagnostic fusion — but nothing in the UI prevents a user from treating it as one.
- **Required remediation:** Least-squares (Kabsch) fit for over-determined landmark sets, or an explicit warning when >3 pairs disagree; label the fusion view as non-diagnostic in the UI, not only in docs.
- **Required independent review:** Clinical review of registration accuracy on real data.

### HAZ-12 — Incorrect export references (PNG export, JSON export/import)

- **Cause:** PNG export is a derived image (rendered from rescaled pixels through the current VOI on a 2D canvas, never a WebGL readback); JSON export/import carries measurements, segments and registrations.
- **Hazardous situation:** A derived PNG is mistaken for a diagnostic image, or an imported JSON silently changes measurements.
- **Potential harm:** Misdiagnosis from a derived image; wrong measurements from a tampered or mismatched import.
- **Existing controls:** PNG footer stamped `NON-DIAGNOSTIC — derived image` + derivation metadata; JSON import validated wholesale (`validateStudyData`, RLE mask re-decode + voxel-count agreement) and rejected wholesale on failure; empty viewport refused.
- **Control effectiveness:** GOOD for the tested paths. JSON import validation is strong (wholesale reject). The PNG label is a footer on the image itself, which survives forwarding.
- **Verification evidence:** Headless F-check PNG export (615×184 after the footer fix); persistence round-trip in C-check.
- **Residual risk:** **P2.** The PNG footer can be cropped; the JSON import trusts the file's UIDs (validated only as non-empty strings — `isValidUid` does not check DICOM UID syntax, G3 §3.4).
- **Required remediation:** Harden `isValidUid` to DICOM UID syntax on import; consider a visible on-screen (not just footer) non-diagnostic marker for exported PNGs.
- **Required independent review:** Review of export labelling against the intended use.

### HAZ-13 — Unauthorised patient access (token handling, session scope)

- **Cause:** Launch-token lifecycle (600 s, renewal loop, precedence), settings-token survival, stored base URL. Baseline defects B-01 (no renewal), B-14 (settings token shadows launch token), SEC-10 (settings token survives close-study by design).
- **Hazardous situation:** A patient session acts with a staff credential; a scoped token is sent to the wrong origin; an expired session is used; a study outside scope is accessed.
- **Potential harm:** Privacy breach; unauthorised access to patient data; a patient seeing another patient's study.
- **Existing controls:** Launch-token precedence in `resolveDicomWebToken` + `clearSettingsToken()` on successful launch; per-request expiry re-check; 401 → `token-expired`; out-of-scope refusal at import and at DICOMweb (403); renewal loop (8 min, web mode only).
- **Control effectiveness:** **W6 re-verified headlessly:** B-14 (probe W6-2: patient launch loads with a stale settings token seeded), out-of-scope refusal (probe W6-3), failed-launch fragment stripping (probe W6-1) — see §4. **New finding A6-01 (P2):** the stored DICOMweb base URL is never cleared or validated on launch, so a scoped launch token can be sent to a previously stored arbitrary origin (the `baseUrl` launch parameter was removed for exactly this reason in G3-5, but the stored-settings path reintroduces it).
- **Verification evidence:** W6 probes W6-1/W6-2/W6-3; Vitest security suites 194/194 (audit, dicomweb, launch-renewal, launch-isolation, modes).
- **Residual risk:** **P1.** The token model is client-side only; the gateway is the authority and has never been exercised live. Renewal has never been verified against the live gateway. Patient mode never auto-renews (by design), so a patient session silently dies at 600 s.
- **Required remediation:** Fix A6-01 (clear/validate the stored base URL on launch, or restrict launched fetches to the launch/operator-configured origin); live-gateway verification of issuance, renewal, scope and error shapes; a visible session-expiry warning before the 600 s limit in patient mode.
- **Required independent review:** Security review of the launch contract against the live gateway (not the mock).

### HAZ-14 — Data loss (persistence, cache, upgrade)

- **Cause:** Measurements/segments/registrations persist per study in IndexedDB (localStorage fallback); the LRU cache evicts under a 512 MB budget; upgrades replace the app bundle.
- **Hazardous situation:** Annotations are lost (storage failure, eviction, upgrade, uninstall) or silently differ after an upgrade.
- **Potential harm:** Lost clinical work; a re-read without the prior annotations; a measurement that disappears between sessions.
- **Existing controls:** IndexedDB preferred with localStorage fallback + in-memory fallback; audit-write failures surface as a banner; upgrade/rollback re-executed by W6 (preferences preserved, §4 of doc 36); cache eviction driven headlessly at 512 MB.
- **Control effectiveness:** PARTIAL — persistence is verified headlessly for the happy path; storage-quota failure, browser-profile loss, and cross-version data migration (there is no migration — "no data format to migrate in this prototype") are untested. There is no backup/export-by-default.
- **Verification evidence:** Headless C-check persistence across reload + export/import round-trip; W6 upgrade/rollback re-execution (desktop preferences only — the viewer has no server-side data to migrate).
- **Residual risk:** **P2.** Data loss here loses work, not images (the PACS remains the source of truth) — but in a standalone desktop workflow with local files, the browser store may be the only copy of the annotations.
- **Required remediation:** A data-migration policy and versioned persistence schema with upgrade tests; an explicit "annotations are stored locally in this browser" notice; a backup/export prompt before uninstall.
- **Required independent review:** Review of the persistence and migration design.

### HAZ-15 — Misleading application states (entry timing, WebGL gate, session limits)

- **Cause:** First-paint timing was incoherent (PERF-002, fixed: never negative, omitted when the paint predates module init); the WebGL-gate state is implemented but never observed firing; the 600 s session limit and the "no renewal in patient mode" rule are shown only in a panel.
- **Hazardous situation:** The application reports readiness it does not have, or fails silently (e.g. MPR unavailable with no explanation, session expiry with no warning).
- **Potential harm:** A user trusts a state that is not true (e.g. believes an image is rendered when the WebGL gate refused it).
- **Existing controls:** Entry-state component with explicit error codes; MPR refusal banner with explicit codes (`[slice-gap]` etc.); renewal-failure banner.
- **Control effectiveness:** PARTIAL — the refusal paths are good where they exist; the WebGL-gate state has never been observed, and the patient session limit is a note, not a countdown.
- **Verification evidence:** Headless checks for refusal codes (D-probe bad-gap); modes-check entry timing.
- **Residual risk:** **P2.**
- **Required remediation:** Observe the WebGL-gate state in a truly WebGL-less browser; add a visible session countdown in patient mode; never present a "ready" state when a subsystem refused.
- **Required independent review:** Usability review of failure and limit states.

### HAZ-16 — User interaction errors (slip, wrong tool, wrong viewport)

- **Cause:** Dense toolbar, per-viewport state, keyboard/mouse bindings, drag-and-drop series assignment.
- **Hazardous situation:** A measurement is placed on the wrong image, a series is dropped into the wrong viewport, a tool is applied to the wrong study.
- **Potential harm:** Wrong-image measurement; wrong-study annotation.
- **Existing controls:** Measurements keyed by imageId; per-slot state; undo/redo (capped at 50); click-to-jump from the measurement panel; out-of-scope assignment refused + audited (G3-3 fix).
- **Control effectiveness:** PARTIAL — undo mitigates slips; no confirmation exists for destructive actions beyond delete (which is undoable); no independent clinical usability evaluation exists.
- **Verification evidence:** Headless C-check undo/redo; E-check click-mapping fix (down-frame pixel capture).
- **Residual risk:** **P2.**
- **Required remediation:** Usability validation per IEC 62366-1 with representative users and tasks; a "measurement on image X of study Y" confirmation in the panel.
- **Required independent review:** Formative/summative usability evaluation.

### HAZ-17 — Inaccurate annotations (free-text labels, audit-log contamination)

- **Cause:** Point/text annotations carry free text; audit detail carried annotation text (SEC-02, partially fixed: `measurementSummary` logs ids + numbers only; the redactor is best-effort).
- **Hazardous situation:** A credential pasted into an annotation persists in the audit log and its JSON export (SEC-02); an annotation label misleads a later reader.
- **Potential harm:** Credential exposure (operational/privacy); a misleading annotation label affecting a later read.
- **Existing controls:** `measurementSummary` excludes labels/text; `redactAuditDetail` redacts labelled credentials, JWT shapes, ≥40-char token-like runs, and (since remediation) ≥20-char letter+digit runs.
- **Control effectiveness:** **W6 re-verified headlessly (probe W6-5c):** a bare passphrase `hunter2barepassphrase` used as a point label is NOT stored verbatim in the audit log — see §4. Residual: a bare passphrase with no digit, or a multi-word passphrase, is indistinguishable from ordinary words and can still pass through (documented by design).
- **Verification evidence:** W6 probe W6-5; audit unit tests 27/27 (incl. the `hunter2` cases).
- **Residual risk:** **P2.** The control is a safety net, not a guarantee; the standing rule ("do not paste credentials into annotations") is a user behaviour, not a control.
- **Required remediation:** Never put free text into audit detail at all (log ids/kinds only); treat the audit log as sensitive data with retention guidance.
- **Required independent review:** Privacy review of the audit log.

### HAZ-18 — Incorrect comparison / synchronisation (wrong prior, linked scroll/window)

- **Cause:** Comparison requires the same Patient ID (different-patient pair refused with an explicit error); linked scroll/window only on verified Frame of Reference / geometry.
- **Hazardous situation:** A current study is compared against the wrong prior, or linked scrolling misaligns slices.
- **Potential harm:** Wrong change assessment (lesion growth vs different anatomy).
- **Existing controls:** Patient-ID match gate; FoR/geometry gate for sync; study-date labels; patient-identity banner.
- **Control effectiveness:** GOOD for the tested cases (headless F-check: same-patient comparison opens, isolation pair refused, linked scroll moves the prior to slice 3/3). Unproven: pixel-level linked-window VOI equality on the prior viewport (unit + smoke only), negative sync case headless (unit only).
- **Verification evidence:** Headless F-check 37/37 (prior runs); comparison validation 10/10.
- **Residual risk:** **P2.**
- **Required remediation:** Headless verification of pixel-level linked-window equality and of the negative sync case; clinical comparison testing on real current/prior pairs.
- **Required independent review:** Clinical review of comparison behaviour.

### HAZ-19 — Dependency / supply-chain failure (vulnerable or unmaintained library)

- **Cause:** 276 viewer + 286 desktop packages; no vulnerability audit has ever completed (doc 32 §7); the build is non-deterministic ~1 in 5 (D-transient) with only a manual mount gate as defence.
- **Hazardous situation:** A vulnerable decoder/parser is exploited by a crafted DICOM file; a bad build ships a black page.
- **Potential harm:** Arbitrary code execution in the viewer context (via a crafted file); denial of service at the point of care.
- **Existing controls:** Mount gate (`scripts/mount-gate.mjs` + `build:verified`); DICOM integrity validation; sandboxed desktop renderer; CSP.
- **Control effectiveness:** PARTIAL — the mount gate is manual in practice (no automated post-build gate in the pipeline, B-05); no vulnerability process exists.
- **Verification evidence:** D-transient reproduced in Milestone H (1 of 5 builds differed and crashed on mount); dist md5 verified by W6 before/after this audit.
- **Residual risk:** **P1.** A crafted DICOM is the most plausible attack vector for this product, and the parsers/decoders that handle it have never had a vulnerability audit.
- **Required remediation:** Automated post-build mount gate in the packaging pipeline; a vulnerability audit on a host with registry access; a SOUP list with a monitoring process (IEC 62304).
- **Required independent review:** Security review of the DICOM parsing/decoding path, including fuzzing.

### HAZ-20 — Installation / deployment failure (wrong version shipped, config error)

- **Cause:** The shipped AppImage bundles a superseded viewer dist (READ-01 recurred against the new dist — see doc 37); the deployment package has never run (no Docker in this VM); CSP enforcement was unobserved in production until W6 (see doc 31 §7).
- **Hazardous situation:** A customer installs a version that does not match the verified dist, or a deployment serves a broken CSP/config.
- **Potential harm:** A known-fixed defect reappears in the field; a deployment fails to load studies (CSP) or serves the wrong mode (config).
- **Existing controls:** `copy-viewer-dist` refuses an empty/missing dist; mount gate; entrypoint config tests 32/32; W6 live nginx test (CSP header served with the declared origin despite stray files).
- **Control effectiveness:** WEAK — there is no automated check that the packaged dist matches the verified dist (READ-01 recurred precisely because re-packing is manual and was forgotten after the design refresh). The shipped AppImage *still* bundles the pre-redesign dist at the time of this audit.
- **Verification evidence:** W6 AppImage extraction (embedded `index-DhlDSfUH.js`, md5 `17cf1578…`, vs audited `index-DpX6Fojy.js`, md5 `81e952c2…`); W6 nginx live test; W6 scratch 0.1.1 build (bundles the new dist, byte-identical).
- **Residual risk:** **P1.** This is a release-process hazard, not a code hazard, and it has already happened twice.
- **Required remediation:** An automated packaging check (pack → extract → compare bundle md5 to the verified dist → fail the build on mismatch) and a re-pack from the audited dist before any distribution.
- **Required independent review:** Release-process review; the re-pack must be independently verified (as W6 did for the scratch build).

## 4. W6 re-verification summary (this workstream's own evidence)

| Item | Method | Result |
|---|---|---|
| Dist integrity | `md5sum apps/viewer/dist/assets/index-DpX6Fojy.js` before and after all W6 work | `81e952c233c0cc0323137fa7de9a6034` both times — unchanged |
| W6-1 failed launch strips fragment | Headless probe (audited dist, local servers only) | **PARTIAL — fragment stripped, token stored.** Hash is `""` and the URL contains no token after a failed launch, but `sessionStorage['viara.launch.token']` still holds the rejected token (`bad-token-xyz`), and it survives a plain reload (probe2 W6-1b). The token is stored at parse time, before the gateway validates it, and a gateway rejection does not clear it. New finding **A6-11 (P3)**. |
| W6-2 B-14 stale settings token | Headless probe, scoped mock :8044 | **PASS — B-14 CONFIRMED-FIXED.** Patient launch with a stale staff settings token seeded loads the study from the scoped mock (`من 5`); `viara.dicomweb.token` is cleared on launch. |
| W6-3 out-of-scope launch | Headless probe, scoped mock :8044 | **PASS — refused.** The scoped mock answers HTTP 403; the patient shell shows `Could not load the study / DICOMweb server answered HTTP 403 Forbidden`, the frame count reads `لا توجد دراسة مفتوحة / No study open`, and no image is shown (probe2 W6-3b). Note: the first probe's `frameCountEls=1` was a probe artifact — the frame-count element renders unconditionally and shows the no-study text when empty. |
| W6-4a/b/c/d malicious ingestion | Headless probe, pydicom-crafted fixtures | **PASS — all refused / harmless.** Truncated file, PixelData-less file and 60000×60000 geometry lie are all refused with explicit errors and never listed as studies. A valid DICOM named `../../evil.dcm` imports by UID; the only place the string `evil` appears is a SPAN echoing the raw filename (`../../evil.dcm`) in the import UI — a display echo, not a path traversal (probe2 W6-4d-b). |
| W6-5 SEC-02 bare passphrase | Headless probe (point label `hunter2barepassphrase`) + audit unit tests 27/27 | **PASS — SEC-02 CONFIRMED-FIXED for the tested shapes.** The label is visible in the panel but is NOT stored verbatim in the audit log. Residual best-effort limit (bare passphrase without a digit / multi-word passphrase) remains by design. |
| W6-6 B-12 config patient leak | Headless probe, dist copy with swappable config.json, shared origin | **PASS — B-12 CONFIRMED-FIXED.** The first probe's `data-mode=web` was a probe artifact (python http.server 1-second mtime granularity returning 304 for the flipped config.json); with the flip applied properly (probe2 W6-6b2/b3) config-driven patient mode resolves (`data-mode=patient`). Strong test (probe3): staff seeded a key image and a measurement labelled `STAFF-ONLY-MARKER` on the phantom in web mode, then a patient launch of the SAME study UID loaded the study (`من 5`) with **no staff key image, no `Point 1`, no marker** shown. Code gate: `mayMergePersisted = modeResolved && mode !== 'patient'` (`App.tsx:2871`) skips the whole persisted-record merge in patient mode. |
| W6-7 B-17 patient guards | Headless probe, scoped mock :8044 | **PASS — B-17 CONFIRMED-FIXED.** Measure attempt refused visibly (`غير متاح / Not available … Action refused: measure. No measurement was created.`); patient session persists no study record (IndexedDB keys `["viara.audit.log"]` only); zero PNG export buttons in the patient shell. |
| Security unit suites | `npx vitest run` (audit, dicomweb, launch-renewal, launch-isolation, modes) | **194/194 PASS** |
| Entrypoint config tests | `bash deployment/scripts/test-entrypoint-config.sh` | **32/32 PASS** |
| IPC validation | `node --test scripts/test-ipc-validation.mjs` (TMPDIR=/tmp) | **13/13 PASS** (see A6-07 for the TMPDIR interaction) |
| Desktop smoke (shipped AppImage, clean dir) | `xvfb-run` + smoke env, isolated XDG | Exit 0, mounted, 0 page errors, IPC abuse probes all rejected |
| Upgrade / rollback | Re-executed 0.1.0 → 0.1.1 (scratch build) → 0.1.0, marker prefs | **PASS**, preferences preserved |
| AppImage extraction | `--appimage-extract` of the shipped AppImage | Bundles pre-redesign dist (READ-01 recurred) — see doc 37 |

## 5. Probe log

Full W6 headless probe output (scratch, not deliverables): `~/workspace/.verify-tmp/w6/probe.log` (19/23 PASS — the 4 FAILs were 1 real finding, A6-11, and 3 probe artifacts resolved by follow-ups), `~/workspace/.verify-tmp/w6/probe2.log` (6/7 PASS — the 1 FAIL was a probe check that was too strict; the product behaviour was correct), `~/workspace/.verify-tmp/w6/probe3.log` (3/4 PASS — the 1 FAIL was a flaky seed step; the leak check itself passed). Probe scripts: `~/workspace/.verify-tmp/w6/w6-probe.mjs`, `w6-probe2.mjs`, `w6-probe3.mjs` (canonical copies; the copies briefly placed in `tests/headless/` for execution were deleted after the runs — they are audit evidence, not project tests). All probes drove only the audited dist and the local mock gateway (unscoped :8043, scoped :8044) with synthetic data. Results are summarised in `31-SECURITY_AND_PRIVACY_AUDIT.md` §8 and in `audit/findings/w6.csv`.

Probe artifacts found and resolved (so they are not misread as product defects):
- W6-3 first run: the patient frame-count element renders unconditionally, so "1 element present" did not mean a study loaded; the text read `لا توجد دراسة مفتوحة / No study open`.
- W6-6 first run: python `http.server` returned 304 for the flipped `config.json` because the rewrite happened within the same 1-second mtime granularity; with a future mtime (and with route interception) the flip is picked up and `data-mode=patient` resolves.
- W6-6 probe3 seed: the bookmark click did not produce a key image in that run (0 key images in the seed record), so the key-image leak path was exercised in probe2 (seed had the key image; config-patient session showed none) while probe3 exercised the measurement leak path (marker in the persisted record, not shown in the patient view of the same UID). Both paths share the single `mayMergePersisted` code gate.

## 6. Residual risk statement

**No clinical capability of this product is releasable.** The highest-residual-risk hazards (HAZ-01 wrong-patient, HAZ-03 wrong-side, HAZ-13 unauthorised access, HAZ-19 supply chain, HAZ-20 wrong version shipped) each independently block the affected capability. The hazards that W6 re-verified as fixed (B-12, B-14, SEC-02, B-17, malicious-ingestion refusals) reduce risk in those areas, but headless verification on synthetic data cannot close a clinical hazard: every hazard above still needs real-data verification, usability validation, and independent clinical review. **Any unresolved defect that can materially misrepresent medical imaging information must block the affected clinical capability** — that rule is applied here to HAZ-01, HAZ-03, HAZ-04, HAZ-06, HAZ-07, HAZ-09 and HAZ-10, none of which is closed to a clinical standard.

## 7. Required independent review (before any clinical or production use)

1. Clinical safety review of the import/identity path (HAZ-01, HAZ-07) on real data.
2. Clinical review of orientation and measurement display (HAZ-03, HAZ-05).
3. Quantitative-imaging review of ROI/rescale/MPR (HAZ-04, HAZ-06).
4. Privacy review of patient mode and the audit log (HAZ-02, HAZ-13, HAZ-17).
5. Security review of the launch contract against the live gateway, including A6-01 (HAZ-13).
6. Release-process review, including the automated packaging check (HAZ-20).
7. Usability validation per IEC 62366-1 (HAZ-15, HAZ-16).
8. Establishment of intended use, risk-management file, software lifecycle, QMS and regulatory authorisation (Gate H, §2).
