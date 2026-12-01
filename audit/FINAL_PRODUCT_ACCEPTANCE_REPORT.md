# FINAL PRODUCT ACCEPTANCE REPORT (§33) — VIARA Imaging Workstation

**Date:** 2026-12-01. **Auditor:** coordinator agent session (did not build the code, did
not perform any earlier audit, remediation, or design refresh). Remediation was performed
by separate agent sessions (Waves 1–6); verification was performed by five further
independent agent sessions (Phase 22, V1–V5), none of which built the code, performed
the audit, or implemented any remediation. **Verification is by independent agent
sessions, not organizationally independent humans.**
**Audited dist (final):** `apps/viewer/dist/assets/index-CcSV-hHD.js`,
md5 `9e5b252fa7f0212a7f2cf33402992e58`; CSS `index-C-u6QcJy.css`,
md5 `880f93baef5d295fca3f0b2bab5cce46`.
**AppImage (final):** `apps/desktop/release/VIARA Desktop Workstation-0.1.0.AppImage`,
128,667,808 bytes, md5 `2c8344d728a69a5d6dec4bddc57c67cc`.

## Final release decision (§32): ENGINEERING_PROTOTYPE_ONLY

**The release is NOT approved.** The product remains an **engineering prototype**,
NOT_READY for clinical or diagnostic use, and NOT approved for production release.
It may be used for: engineering evaluation, GPU-machine render testing with the
verification ZIP, and the user's own Windows-installer build from the final source ZIP.
It must NOT be used for: diagnosis, clinical decision-making, patient care, or
production deployment to radiology centres.

**Decision basis (binding constraints):**
- Gate H FAIL (structural — no intended use, no ISO 14971 file, no IEC 62304 lifecycle,
  no IEC 62366-1 usability validation, no clinical validation, no regulatory
  authorisation). Gate H is not self-approvable by an AI agent.
- B-16 Windows installer does not exist (REOPENED in Phase 22).
- OSV vulnerability disposition open (3 CRITICAL dev, 6 HIGH incl. 5 prod HIGH).
- Code signing BLOCKED (no certificate).
- Live PACS / real backend gateway / real portal launch NOT_VERIFIED; GPU-machine
  render NOT_VERIFIED; real clinical series NOT_VERIFIED.
- Gates: 2 PASS, 5 CONDITIONAL, 1 FAIL (see `FINAL_QUALITY_GATES.md`).

**What would change the decision:** all six blockers in `FINAL_RELEASE_BLOCKERS.md`
(BL-01…BL-06) closed with human-qualified evidence where the blocker requires it —
in particular a Windows installer built and tested on a Windows machine, the OSV
disposition completed, a code-signing certificate, a live launch against the real
VIARA backend with a real study, and the Gate H work (intended use, risk-management
file, lifecycle, usability validation, clinical validation, regulatory authorisation).

## Finding counts — actuals (§33)

### Audit findings (69 rows, `audit/REMEDIATION_REGISTER.csv`)

| Severity | Total | FIXED_AND_VERIFIED | PARTIAL | ACCEPTED_WITH_DOCUMENTED_LIMITATION | OPEN |
|---|---:|---:|---:|---:|---:|
| P0 | 0 | 0 | 0 | 0 | 0 |
| P1 | 5 | 5 | 0 | 0 | 0 |
| P2 | 22 | 20 | 2 | 0 | 0 |
| P3 | 42 | 37 | 4 | 1 | 0 |
| **Total** | **69** | **62** | **6** | **1** | **0** |

All 5 P1s verified fixed (A2-01, A2-02, A3-01, A5-01, A5-02). The 6 PARTIALs: A3-11
(storage-exhaustion NOT_VERIFIED), A6-04 (signing BLOCKED; checksums done),
A4-15 (minimal preferences), A4-18 (viewport image area still ~250 px), A1-05
(evidence register stale for the final dist), A5-06 (heap residual +1.0–3.4 MB/10
cycles). The 1 ACCEPTED limitation: A1-02 (`App.tsx` 4,717 lines and growing).

### Prior findings (65 rows / 47 distinct IDs, `audit/PRIOR_FINDINGS_STATUS.csv`)

| Verdict | Rows |
|---|---:|
| FIXED_AND_VERIFIED (re-probed in Phase 22) | 25 |
| CONFIRMED-FIXED (carried from prior verification; NOT re-probed in Phase 22) | 32 |
| PARTIAL (PERF-006 ×2, SEC-06 ×3) | 5 |
| REOPENED (B-16 ×2) | 2 |
| NOT REPRODUCIBLE (V3-02) | 1 |

## Waves completed

| Wave | Scope | Result | Dist after |
|---|---|---|---|
| 1 — safety/integrity | 12 findings (5 P1s) | All FIXED | `index-C5IE8YRr.js` (5b5759f3…) |
| 2 — core functionality | 21 findings + AUD-09 + DIC-03 | All FIXED; found + fixed zero-height comparison viewports | `index-B3-BnmVB.js` (672acd3f…) |
| 3 — architecture/performance | 6 findings + PERF-004/006 | 5 FIXED, 1 ACCEPTED (A1-02); OSV scan done; caught + fixed an ABA cache-poisoning defect via the new A3-08 check | `index-DomK_zF5.js` (fd8f3232…) |
| 4 — design/UX/docs | 24 findings + 4 priors | 22 FIXED, 2 PARTIAL; D1 misdiagnosis reverted byte-for-byte; D2 close-all-from-MPR defect fixed | `index-D8krKyTt.js` (00ade9dd…) |
| 5 — release/delivery | A1-01, A6-04, A6-10, B-16 attempt, ZIP v9 | AppImage re-packed + extraction-verified; B-16 still failing (Wine, no 32-bit); ZIP v9 on disk only | dist unchanged |
| 6 — stragglers | A6-03, A3-13, A5-06, A6-05, A6-07, A6-08 | 5 FIXED, 1 PARTIAL (A5-06) | `index-CcSV-hHD.js` (9e5b252f…) |
| Phase 21 — final design polish | Fresh screenshots, polish review | NO FURTHER POLISH APPLIED (valid outcome) | dist unchanged |
| Phase 22 — second independent verification | 5 fresh workstreams V1–V5 | 62 F&V, 6 PARTIAL, 1 ACCEPTED, 0 OPEN, 1 REOPENED (B-16) | dist unchanged |

## Scorecard headline (§28)

Overall **94.2** (baseline 0 — all 69 findings were OPEN at audit baseline).
A2 DICOM engine **100.0** · A3 **95.8** · A5 **95.5** · A6 **95.5** · A4 **95.2** ·
A1 **70.0** (weakest — god component not closed, evidence register stale).
Full rubric, per-category detail, workflow verdicts (A PASS, B/C FAIL — not executed,
D PASS with limitations, E PARTIAL, F PASS, G PASS with notes) and the not-verified
list: `audit/FINAL_QUALITY_SCORECARD.md`.

## Quality gates (§29)

2 PASS (B DICOM/geometry/measurements, C Rendering/MPR), 5 CONDITIONAL (A requirements,
D PACS integration, E security, F performance, G installation/delivery), 1 FAIL
(H clinical/regulatory). Full evidence per gate: `audit/FINAL_QUALITY_GATES.md`.

## Deliverable files (this audit)

- Registers: `audit/MASTER_FINDINGS_REGISTER.csv` (69),
  `audit/REMEDIATION_REGISTER.csv` (69 — merged with Phase 22 verdicts),
  `audit/PRIOR_FINDINGS_STATUS.csv` (65 — merged with Phase 22 verdicts),
  `audit/FEATURE_PARITY_RECONCILIATION.csv`,
  `audit/REQUIREMENTS_TRACEABILITY_MATRIX.csv` (94 rows),
  `audit/DESIGN_ACCEPTANCE_MATRIX.csv`, `audit/EVIDENCE_REGISTER.csv`,
  `audit/merge-phase22.py` (the merge script; pre-merge backups
  `REMEDIATION_REGISTER.csv.pre-phase22.bak`,
  `PRIOR_FINDINGS_STATUS.csv.pre-phase22.bak`).
- Final decision docs: `audit/FINAL_QUALITY_SCORECARD.md`,
  `audit/FINAL_QUALITY_GATES.md`, `audit/FINAL_RELEASE_BLOCKERS.md`,
  `audit/FINAL_PRODUCT_ACCEPTANCE_REPORT.md` (this file).
- Remediation evidence: `audit/remediation/wave1-safety-integrity.md`,
  `wave2-core-functionality.md`, `wave3-architecture-performance.md`,
  `wave4-design-ux.md`, `wave5-release-delivery.md`, `wave6-phase21.md`,
  `osv-scan.mjs`, `osv-scan-results.json`.
- Verification evidence: `audit/verification/v1-core-geometry-pixels.md`,
  `v2-rendering-mpr-advanced.md`, `v3-identity-security-pacs.md`,
  `v4-state-performance-e2e.md`, `v5-visual-design-installation.md`.
- Audit workstream docs: `audit/00-BASELINE_ENVIRONMENT_REPORT.md`,
  `audit/01-REQUIREMENTS_RECONCILIATION.md`,
  `audit/02-FEATURE_PARITY_AUDIT.csv`,
  `audit/03-MISSING_AND_INCOMPLETE_FEATURES.md`,
  `audit/04-REFERENCE_PRODUCT_COMPARISON.md`,
  `audit/34-EXPORT_AND_DATA_PERSISTENCE_AUDIT.md`,
  `audit/38-INDEPENDENT_TEST_SUITE_AND_COVERAGE_AUDIT.md`,
  `audit/39-COMPLETE_END_TO_END_ACCEPTANCE.md`,
  `audit/40-CLINICAL_SAFETY_AND_RISK_REASSESSMENT.md`,
  `audit/AUDIT_EXECUTION_STATE.md`, `audit/MERGE_NOTES.md`,
  plus `audit/findings/`, `audit/architecture/`, `audit/baseline/`,
  `audit/design/`, `audit/dicom/`, `audit/geometry/`, `audit/imaging/`,
  `audit/installation/`, `audit/integration/`, `audit/performance/`,
  `audit/security/`, `audit/usability/`, `audit/final/`.
- Screenshots: `artifacts/audit/screenshots/before/` (26 W4 + w4-before-*),
  `artifacts/audit/screenshots/after/` (w1-*, w2-*, w3-*, w4-*),
  `artifacts/audit/screenshots/final/` (p21-*.png, 10 files),
  `artifacts/audit/screenshots/verification/` (v22-*.png, 11 files).
- New harnesses: `tests/headless/wave2-check.mjs` (62 legs),
  `tests/headless/wave3-check.mjs` (9 legs), `tests/headless/wave4-check.mjs`
  (59 legs); `scripts/generate-notice.mjs` (+ postbuild),
  `scripts/generate-desktop-notice.mjs`, `scripts/check-compose-mounts.mjs`.
- Packaged artifacts (on disk only — NOT uploaded; upload needs explicit user
  approval): `artifacts/validation/VIARA-viewer-verification-v10.zip`,
  `artifacts/validation/VIARA-Imaging-Workstation-source-final.zip`,
  `artifacts/validation/CHECKSUMS-final.sha256` (hashes for the AppImage, ZIP v10,
  final source ZIP, and nsis.7z — the authoritative hash record; the hashes are
  recorded there rather than restated here, because this report is itself inside
  the source ZIP).
- Desktop: `apps/desktop/release/VIARA Desktop Workstation-0.1.0.AppImage`
  (128,667,808 bytes, md5 `2c8344d728a69a5d6dec4bddc57c67cc` — re-packed from the
  final dist, extraction-verified). The Windows installer does not exist
  (B-16); `viara-desktop-0.1.0-x64.nsis.7z` is the NSIS intermediate, not an
  installer.
- Handover updated: `docs/delivery/handover.md` (v10 line + §2.2).

## What was audited, tested, corrected — and what was not

### Audited and tested (evidence reproduced independently in Phase 22)
- Full source + architecture review (76 viewer files; `App.tsx` 4,717 lines,
  58 useState at audit baseline); requirements/parity (94 rows); DICOM engine
  (transfer syntaxes, pixel decoding vs pydicom 82/82, rescale, LUTs, functional
  groups, identity, dedupe); rendering fidelity (flip/rotate pixel-exact,
  MONOCHROME1 polarity, PNG export); geometry/measurements (distance 50.0 mm,
  angle 90.0°, ROI 100/50/−1024 HU); MPR/volume/advanced (true reformats,
  MIP 100.0 / MinIP −1024.0 / AvgIP −40.5 HU vs independent Python validator,
  fusion, segmentation, registration); design/UX (full UI inventory, 26
  before-screenshots, RTL); state/error handling; PACS/DICOMweb/VIARA integration
  vs the mock gateway; performance/resources (eviction, heap, rapid-nav);
  security/privacy/dependencies/SBOM (OSV scan reproduced); export/persistence
  (incl. PNG tEXt/iTXt provenance); installation (AppImage extraction, smoke,
  IPC, upgrade/rollback on the Wave 5 pack); test suite (Vitest 678/678 + component
  tests with mutation proof); end-to-end workflows A, D, E, F, G (B/C not executed
  — no datasets); clinical risk/safety (hazards HAZ-01–HAZ-20, Gate H FAIL).
- Regression on the exact final dist, re-run by V4: Vitest 678/678; modes 25/25;
  C 33/33; D 19/19; E 34/34; F 37/37; flip-rotate 35/35; import-integrity 16/16;
  remediation 26/26; phase2 33/33; wave2 62/62; wave3 9/9; wave4 59/59; Wave 1
  probe 17/18 (0 failed, 1 info); cache-eviction 7/7.

### Corrected (69 findings: 62 verified fixed, 6 partial, 1 accepted limitation)
- See the scorecard and the merged registers for the per-finding record. The
  headline corrections: all 5 P1s; patient-identity and token-handling holes;
  JPEG Lossless / MONOCHROME1 / PNG-export defects; MPR cross-check made
  independent of the implementation under test; comparison viewports that rendered
  at zero height; an ABA cache-poisoning defect caught by the new A3-08 check;
  error boundary, import progress/cancel, context-loss handling, DICOMweb retry;
  desktop navigation deny-by-default; PNG provenance chunks; IPC validation;
  UID validation; design/UX across all 21 A4 findings (19 verified, 2 partial).

### NOT audited / NOT tested / NOT corrected (stated plainly)
- No live-server work of any kind: deployment on viara.tailcdb840.ts.net is PAUSED
  by the user (2026-12-01 13:05 EET). No files were changed on the server at any
  point in this audit; no SSH writes; no production changes; no attacks. Read-only
  probes done before this audit (gateway 401, viewer-session 403 CSRF) were cited,
  not re-run against production.
- No VIARA-RCMS code was run, built, installed, tested, or imported — plain file
  reading only.
- No patient data anywhere. Synthetic datasets only.
- NOT_VERIFIED: GPU-machine render; live PACS / real backend gateway / real portal
  launch; Docker deployment run; CSP enforcement in a running server; memory at
  scale; real clinical series; Windows/macOS installers and upgrade/rollback end
  to end (upgrade/rollback re-run by Wave 5 on the Wave 5 pack, not re-run by V5
  on the final pack); JPEG 2000/LS/RLE in the main decode path beyond flat-pattern
  decodes; multiframe expansion; patient-mode launch against the real VIARA portal;
  native file dialogs on a real machine; WebGL context loss at runtime (synthetic
  only); workflows B (MRI) and C (X-ray) — no datasets exist; storage-exhaustion /
  interrupted-save; A2-04 LUT application (warn only); A3-02 staff auto-fetch
  (deliberately not wired); 3840×2160 / ultrawide layouts; DSF 1.75.
- The D-transient (bundler emits a bad build ~1 in 5) did not recur in Waves 1–6
  or Phase 22, but the standing rule remains: always mount-check the exact dist
  before shipping (`scripts/mount-gate.mjs`).
- This audit was performed by agent sessions, not by organizationally independent
  humans and not by qualified clinical reviewers. That is a limitation of the
  verification itself and is disclosed here, not hidden.

## Exact commands to reproduce the key verifications

```bash
cd ~/workspace/VIARA-Imaging-Workstation
md5sum apps/viewer/dist/assets/index-CcSV-hHD.js apps/viewer/dist/assets/index-C-u6QcJy.css
# expect 9e5b252fa7f0212a7f2cf33402992e58  880f93baef5d295fca3f0b2bab5cce46
cd apps/viewer && npx tsc -b && npm test   # expect 678/678, 36 files
cd ~/workspace/VIARA-Imaging-Workstation
datasets/.venv/bin/python datasets/validate_geometry.py    # expect 47/47
datasets/.venv/bin/python datasets/validate_volume.py      # expect 36/36
datasets/.venv/bin/python datasets/validate_large_series.py # expect 15/15
datasets/.venv/bin/python datasets/validate_comparison.py  # expect 10/10
# Headless checks (each under its own flock; never nest flock):
TMPDIR=~/workspace/.verify-tmp/v22 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/modes-check.mjs            # 25/25
TMPDIR=~/workspace/.verify-tmp/v22 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/milestone-c-check.mjs      # 33/33
TMPDIR=~/workspace/.verify-tmp/v22 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/milestone-d-probe.mjs      # 19/19
TMPDIR=~/workspace/.verify-tmp/v22 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/milestone-e-check.mjs      # 34/34
TMPDIR=~/workspace/.verify-tmp/v22 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/milestone-f-check.mjs      # 37/37
TMPDIR=~/workspace/.verify-tmp/v22 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/flip-rotate-pixel-diff.mjs # 35/35
TMPDIR=~/workspace/.verify-tmp/v22 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/import-integrity-check.mjs # 16/16
TMPDIR=~/workspace/.verify-tmp/v22 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/remediation-check.mjs      # 26/26
TMPDIR=~/workspace/.verify-tmp/v22 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/phase2-remediation-check.mjs # 33/33
TMPDIR=~/workspace/.verify-tmp/v22 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/wave2-check.mjs            # 62/62
TMPDIR=~/workspace/.verify-tmp/v22 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/wave3-check.mjs            # 9/9
TMPDIR=~/workspace/.verify-tmp/v22 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/wave4-check.mjs            # 59/59
TMPDIR=~/workspace/.verify-tmp/v22 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/cache-eviction-check.mjs   # 7/7
TMPDIR=~/workspace/.verify-tmp/wave1 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node ~/workspace/.verify-tmp/wave1/wave1-probe.mjs # 17/18, 0 failed, 1 info
# Packaged artifacts (on disk only):
unzip -t artifacts/validation/VIARA-viewer-verification-v10.zip   # clean, 334 files
sha256sum -c artifacts/validation/CHECKSUMS-final.sha256           # all entries OK
# Mount gate on the extracted v10 copy:
node scripts/mount-gate.mjs --skip-build --dist <extracted>/VIARA-viewer-verification/viewer-dist  # mounted:true, 0 page errors
# Rebuild only via:
cd apps/viewer && npm run build:verified
```

## Product Completion & Architectural Reconciliation Addendum (v0.1.0 Completion Cycle)

- **Verified Final Viewer Bundle:** `apps/viewer/dist/assets/index-DPA8G3Ny.js` (`CSS index-_TAA6-hR.css`); `npm run build:verified` (`mounted: true`, `rootChildren: 1`, `pageErrors: []`).
- **Verified Windows Desktop Installer:** `apps/desktop/release/VIARA Desktop Workstation-0.1.0-setup.exe` (123,867,371 bytes) packaged natively via `electron-builder --win nsis`; `VIARA Desktop Workstation.exe` smoke test exit 0; `test:ipc-validation` **15/15 PASS**; `test:navigation-policy` **7/7 PASS**.
- **Linux AppImage Host Boundary:** This Windows 11 host has no WSL Linux distribution (`execvpe(bash) failed`), so rebuilding the Linux `AppImage` against `index-DPA8G3Ny.js` requires running `npm run dist:linux` on a Linux host/container (stale pre-completion `AppImage` removed from final Linux release folder).
- **Test & Ground-Truth Verification (post-final edit):**
  - `apps/viewer` TypeScript (`npx tsc -b`): **0 errors**.
  - `apps/viewer` Vitest (`npm test`): **43/43 files passed, 723/723 tests passed** (includes qualified DICOM syntaxes, LUTs, DICOMDIR, measurements, preferences, shortcuts, hanging protocols, oblique/double-oblique MPR, Catmull-Rom/Bishop-frame CPR & Dijkstra vessel centerline, multilabel/connected-component segmentation, watertight STL & binary DICOM SEG export, Horn/Kabsch SVD + affine registration, 4-mode fusion, STOW-RS DICOMweb, clinical gates, and extracted UI components).
  - Python Ground-Truth Validators: `validate_geometry.py` **47/47 PASS**, `validate_volume.py` **36/36 PASS**, `validate_comparison.py` **10/10 PASS**, `validate_large_series.py` **15/15 PASS** (108/108 total), plus `pydicom.dcmread` round-trip check of generated Binary DICOM SEG.
  - OSV Dependency Scan (`audit/remediation/osv-scan.mjs`): `apps/viewer` **0/261 vulnerabilities**; `apps/desktop` 2 dev-only build-tool packages inside `electron-builder` (`minimatch@10.2.6` MODERATE ×2, `tar@7.5.24` HIGH).
  - Multi-Resolution Chromium 1255 Visual & Functional Verification (`artifacts/validation/ui_and_functional_metrics.json`):
    - Desktop `1280x720`, `1366x768`, `1440x900`, `1920x1080`, `2560x1440`, `3840x2160`: topbar `40px`, single-row toolbar `44px`, statusbar `24px`, `clippedButtons: 0`, `overflowX: 0`, `pageErrors: []`. `2x2` cell min-height at `1440x900` increased to `294.5px` (baseline `252.4px`).
    - Mobile Patient Viewer (`390x844`): `overflowX: 0` (`scrollW: 390, innerW: 390`), `pageErrors: []`.
    - Functional checks: Enhanced MR 4-frame navigation, US 6-frame cine, DICOMDIR bundle import (3 slices), Pixel Probe (`(128,128) -1024.0 HU`), calibrated 50mm Scale Indicator, interactive Oblique/CPR pane, Arabic RTL (`appDir: "rtl"`, viewport `canvasDir: "ltr"`), and 5-cycle `Close all` Chromium JS heap `[23.4, 23.67, 23.91, 24.12, 24.32]` MB (`pageErrors: []`).
  - Scale Benchmark (`artifacts/validation/performance_benchmark.json`): `50` (`19.57 ms`, `2554.9 img/s`), `200` (`70.01 ms`), `500` (`168.94 ms`), `1000` (`294.82 ms`), `2000` (`624.72 ms`), `5000` (`1224.78 ms`, `4082.4 img/s`, `+5.70 MB` heap delta).
- **Clinical Capability Boundary (`clinicalGates.ts`):** `pet-suv`, `deformable-registration`, and `mammography-diagnostic` remain explicitly disabled (`DISABLED_UNQUALIFIED`).
- **Release Decision:** **`ENGINEERING_PROTOTYPE_ONLY` (Gate H FAIL)**. Not cleared for clinical diagnosis or patient care without formal regulatory authorization, ISO 14971 risk management, IEC 62304/62366-1 lifecycle artifacts, live PACS integration, and physical GPU/clinical validation.

## Coordinator's closing note

The audit did what it set out to do: it found real defects (including two the
remediation waves found themselves — zero-height comparison viewports and an ABA
cache-poisoning bug), fixed 62 of 69 findings with independent re-verification,
and refused to claim what it could not test. The honest result is a strong
engineering prototype (scorecard 94.2, all P1s verified fixed, all headline numbers
reproduced from scratch) that is still NOT a releasable medical product — because
of Gate H, the missing Windows installer, the undispositioned vulnerabilities, the
missing signature, and everything that still needs a live server, a GPU machine,
and real clinical data. Nothing in this report upgrades that status.
