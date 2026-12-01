# INDEPENDENT DELIVERY DECISION — VIARA Imaging Workstation

**Audit date:** 2026-12-01
**Auditor:** Independent auditor (did NOT build this code).
**Baseline audited:** shipped v6 dist, bundle `dist/assets/index-DsypEMLi.js`, md5 `2b25a8e5181ac78b2b3aa70988f3bc05`.
**Evidence base:** 7 baseline audit documents in `docs/validation/independent-audit/` (75 findings), plus `FINAL_RELEASE_BLOCKERS.md` (17 unique blocking root causes).

## Decision (one line)

**NOT APPROVED FOR RELEASE — do not deploy, distribute, or use clinically; the product remains an ENGINEERING PROTOTYPE, and 17 release-blocking root causes (including 3 patient-identity/privacy defects) must be remediated and independently re-verified first.**

## 1. What the audit established

**Genuinely verified as correct (independent reproduction, not trust):**
- Core calculations: distance 50.0 mm, angle 90.0°, oblique 40.0 mm, ROI rect 100.0 HU (n=4096), ellipse 50.0 HU (n=810), background −1024 HU, single-rescale proven (slope 2 → 1248.0 HU, SD 0.0), MPR crosshair (0,0,0), MIP 100 HU, MinIP −1024 HU, all 9 geometry-refusal codes exact, pydicom decode 82/82.
- Test suites as run by the auditors: Vitest 456/456, validators 47/47 / 36/36 / 15/15 / 10/10, headless C 31/31, D 19/19, E 34/34, F 37/37, modes-check 25/25 — all reproduced on the shipped dist.
- DICOMweb against the mock server: QIDO/WADO, scoped 401/403/empty-browse, renewal endpoint, 30 s timeout verified in the real UI at 30,438 ms, WADO frame 131,072 B exact.
- Patient isolation (A1–A12), comparison refusal for same-name/different-ID studies, launch-token cases (missing/malformed/expired/out-of-scope), patient-mode guard on the URL-param path, audit redaction for labelled/JWT/Bearer secrets.
- No live placeholders, mocks, simulations, or hardcoded clinical values in production code; no secrets in the codebase; out-of-scope items correctly absent, not over-claimed.

**What fails (blocking):** 17 unique root causes in `FINAL_RELEASE_BLOCKERS.md` (B-01–B-17), including:
- Patient-identity defects with no user-visible signal: conflicting PatientID silently merged under the first identity (B-13), staff key images leaking into a config-driven Patient Viewer session (B-12), and a staff settings token shadowing the scoped launch token (B-14).
- Import integrity: studies replaced on import (B-02), duplicates silently doubling stacks (B-03), corrupt/empty files presented as normal studies (B-06, B-07).
- Display transforms that do nothing: Flip and Rotate buttons change state but not pixels (B-08, B-09), with orientation markers that will mislabel laterality once fixed (B-10), and a wrong AvgIP slab (B-11).
- Sessions that die at 600 s with no renewal (B-01); a desktop IPC channel that reads arbitrary local files with the renderer unsandboxed (B-04); a build that crashes on mount ~1 in 5 times with no automated gate (B-05); no installers and no upgrade/rollback procedure (B-16); a cache budget never exercised (B-15).

## 2. Gates 1–8 — independent assessment

| Gate | Verdict | Basis |
|---|---|---|
| Gate 1 — Environment Readiness | **PASS** | Environment documented and verified; tooling present; synthetic data pipeline works. |
| Gate 2 — Research / Reference | **CONDITIONAL** | Docs-based reference work is sound; transfer-syntax and multiframe behaviour in the main path unverified (AUD-10, AUD-09). |
| Gate 3 — Core Imaging | **CONDITIONAL** | Decode/geometry/ROI verified correct on phantoms; Flip/Rotate do nothing (B-08, B-09); corrupt-file handling fails (B-06, B-07); import integrity fails (B-02, B-03). |
| Gate 4 — Measurement | **CONDITIONAL** | Distance/angle/ROI verified correct; ROI HU rests on an unverified loader heuristic (AUD-07); entry-timing claims incoherent (PERF-002). |
| Gate 5 — Advanced Imaging | **CONDITIONAL** | MPR/segmentation/registration verified on phantoms; AvgIP slab wrong (B-11); multiframe unreachable (AUD-09). |
| Gate 6 — Integration | **CONDITIONAL** | Launch contract documented from code and mock-verified; no renewal (B-01); token precedence wrong (B-14); live gateway never exercised (NOT_VERIFIED). |
| Gate 7 — Operational Readiness | **NOT_VERIFIED** | No installers, no upgrade/rollback (B-16); cache budget unexercised (B-15); Docker deployment never run; CSP unobserved in a running server; memory at scale unverified. |
| Gate 8 — Diagnostic Use Readiness | **FAIL** | No intended-use, regulatory, clinical-validation, or authorization work has been attempted. This audit does not change that, and no engineering fix in this report can pass it. |

## 3. What "release" would require (all must hold)

1. All 17 blocking root causes (B-01–B-17) remediated, with before/after evidence.
2. Every affected check re-run on the remediated build: Vitest, headless C/D/E/F/modes, validators, plus the auditors' own scripts in `tests/headless/independent-audit/` — and the re-run must be independently observed, not self-reported.
3. An independent re-audit of the remediated build confirming zero unresolved blocking findings.
4. A live-PACS verification (real Orthanc/VIARA gateway, real launch token, real study) for Gate 6 — the mock cannot close it.
5. A GPU-machine render verification (checklist C0–C12 + M1–M5) for Gate 3/5.
6. Gate 7 evidence: a produced installer, an executed upgrade + rollback, and a cache-eviction run at scale.
7. Gate 8 remains FAIL regardless of the above — diagnostic use needs formal intended use, IEC 62304 / ISO 14971 / IEC 62366-1 work, independent clinical validation, and regulatory authorization, none of which this project has attempted.

## 4. What is permitted now

- Continued engineering development and headless testing on synthetic data.
- Internal review of the audit findings and remediation planning.
- Nothing that puts the viewer in front of a patient, a referring doctor, or a clinical workflow — including the Patient Viewer mode, which has an open privacy defect (B-12) — until the re-audit in §3.3 passes.

## 5. Limitations of this decision

- Synthetic phantoms only; no real clinical DICOM was available in this VM.
- Mock DICOMweb server only; no live PACS/Orthanc; the live VIARA gateway was probed unauthenticated only (401/403 as expected) — issuance, renewal, scope, and the cookie discrepancy remain NOT_VERIFIED.
- No GPU, no Docker, no Windows/macOS installer run; deployment validation was static only.
- Headless Chromium/SwiftShader only for rendering; the Flip/Rotate no-op should be re-confirmed on a GPU machine, though the Invert control makes a headless-only artefact unlikely.
- This decision covers engineering readiness only. It is not a regulatory, clinical, or legal determination, and it does not authorise diagnostic use under any circumstances.
