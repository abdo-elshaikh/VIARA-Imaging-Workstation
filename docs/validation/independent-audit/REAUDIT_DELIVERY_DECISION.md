# RE-AUDIT DELIVERY DECISION — VIARA Imaging Workstation

**Re-audit date:** 2026-12-01
**Re-auditor:** Independent auditor (did NOT build this code, did NOT perform the first audit, did NOT perform the remediation).
**Build under re-audit:** `apps/viewer/dist/assets/index-AXnfkXbO.js`, md5 `2d76ee1c8101b6133d9cd9212bd8af6f` (mount gate `build:verified`).
**Evidence base:** `REAUDIT_FINDINGS.md` (this directory) + the four workstream records in `artifacts/validation/reaudit-workstream-*.md`.
**First audit:** `INDEPENDENT_DELIVERY_DECISION.md` — NOT APPROVED (17 blocking root causes B-01..B-17).

## Decision (one line)

**STILL NOT APPROVED FOR RELEASE — do not deploy, distribute, or use clinically; the product remains an ENGINEERING PROTOTYPE. The remediation is real and independently verified (16 of 17 blockers fixed, 0 CRITICAL/HIGH findings remain open in the web viewer), but one blocking root cause remains open (B-16) plus one new MEDIUM release-blocking finding (READ-01), and the first decision's release conditions for live-PACS verification, GPU-machine render, and Gate 7 evidence are still unmet.**

## 1. What the re-audit established

**Independently verified as FIXED (reproduction by the re-audit team, not trust):**
- All patient-identity and credential defects: conflicting PatientID refused with both identities named in all three shapes (B-13); config-driven Patient Viewer leaks nothing (B-12); launch token beats settings token and the patient auto-fetch now sends `Authorization` on all 9 requests (B-14).
- All import-integrity defects: merge preserves prior studies (B-02); duplicate SOPs skipped with named warning (B-03); truncated and no-PixelData files refused with explicit errors, never listed as studies (B-06, B-07).
- All display-transform defects: Flip H 533 px / Flip V 558 px / Rotate ±90° 987 px, every toggle restoring baseline pixels exactly (B-08, B-09); orientation markers recomputed per transform (B-10); full-slab AvgIP −40.5 HU in the UI (B-11).
- Token renewal wired and observed against the mock gateway (B-01); desktop IPC validated with `sandbox: true` and all abuse probes rejected (B-04); the mount gate proven to fail a corrupted build (B-05); cache eviction demonstrated at scale — plateau exactly 512.0 MB / 256 images (B-15); `guardAction` at all four patient-mode call sites with runtime refusals observed (B-17).
- Full regression reproduced on the exact dist: Vitest **529/529**, tsc clean, geometry **47/47**, volume **36/36**, large-series **15/15**, comparison **10/10**, headless C **33/33**, D **19/19**, E **34/34**, F **37/37**, modes **25/25**, remediation **26/26**, flip-rotate **35/35**, cache-eviction **7/7**, phase-2 **33/33**, import-integrity **16/16**, P4 retest **7/7**, desktop IPC **13/13**, smoke + mount PASS. Independent recomputation: distance **50.0000 mm**, full-slab AvgIP **−40.5000 HU**.
- Non-blocking findings: 26 VERIFIED-FIXED, 6 VERIFIED-AS-ACCEPTED, **0 disagreements** with the remediation's acceptances.

**What still fails (blocking):**
- **B-16 — PARTIAL / STILL FAILING.** No Windows NSIS installer exists (never executed; environment-blocked — Wine needs `wine32:i386`, uninstallable in this VM); no macOS installer; no `.deb` (by design). The Linux AppImage exists and runs, but see READ-01.
- **READ-01 (MEDIUM, new, release-blocking for desktop distribution).** The shipped Linux AppImage bundles the superseded dist `index-Cp9uXTJm.js` (md5 `c86e028e…`), not the final `index-AXnfkXbO.js` — verified by the re-audit coordinator by extracting the AppImage. It therefore lacks the nine phase-2 patches, including the AUD-10 explicit transfer-syntax error (silent black viewport on unknown transfer syntax). This contradicts the remediation's Addendum 2 claim of a re-pack, and the AppImage md5 recorded in `docs/delivery/upgrade-rollback.md` §4 does not match the file in `release/`.
- **ADV-01 (LOW) and ADV-02 (LOW)** — new, not release-blocking (see `REAUDIT_FINDINGS.md` §4).

## 2. Gates 1–8 — re-assessed

| Gate | First-audit verdict | Re-audit verdict | Basis |
|---|---|---|---|
| Gate 1 — Environment Readiness | PASS | **PASS** | Unchanged. |
| Gate 2 — Research / Reference | CONDITIONAL | **CONDITIONAL** (narrowed) | AUD-09 (multiframe explicit) and AUD-10 (explicit transfer-syntax error) fixed and re-verified. Remaining: JPEG 2000 / JPEG-LS / RLE in the main decode path NOT_VERIFIED; multiframe expansion not built (documented limitation). |
| Gate 3 — Core Imaging | CONDITIONAL | **CONDITIONAL** (narrowed) | Flip/Rotate, corrupt-file handling, and import integrity all fixed and re-verified. Remaining: GPU-machine render, real clinical series. |
| Gate 4 — Measurement | CONDITIONAL | **CONDITIONAL** (narrowed) | AUD-07 rescale fallback and PERF-002 entry timing fixed and re-verified. Remaining: real clinical series. |
| Gate 5 — Advanced Imaging | CONDITIONAL | **CONDITIONAL** (narrowed) | AvgIP slab fixed and re-verified. Remaining: real clinical series, multiframe expansion. |
| Gate 6 — Integration | CONDITIONAL | **CONDITIONAL** (narrowed) | Renewal wired and mock-verified; token precedence fixed and mock-verified. Remaining: live gateway (issuance, renewal, scope, cookie discrepancy) NOT_VERIFIED. |
| Gate 7 — Operational Readiness | NOT_VERIFIED | **NOT_VERIFIED** (improved evidence) | Cache eviction at scale demonstrated; Linux AppImage exists but ships a stale dist (READ-01); desktop Linux upgrade/rollback executed per doc but not re-verified; no Windows installer; Docker deployment never run; CSP in a running server unobserved. |
| Gate 8 — Diagnostic Use Readiness | FAIL | **FAIL** | Unchanged. No intended-use, regulatory, clinical-validation, or authorization work has been attempted. No engineering fix in this re-audit can pass it. |

## 3. What "release" would require (all must hold)

1. **B-16 closed:** a Windows installer produced and executed on a Windows machine (or explicitly scoped out of the release with a documented reason), and a macOS installer produced or explicitly scoped out.
2. **READ-01 closed:** the Linux AppImage re-packed from the final dist, embedded bundle md5 verified as `2d76ee1c…` inside the extracted AppImage, the recorded AppImage md5 corrected in `upgrade-rollback.md`, and the desktop smoke test re-run on the repacked AppImage.
3. **ADV-01 and ADV-02** fixed or explicitly accepted in writing (both LOW; acceptance is acceptable, silence is not).
4. **Live-PACS verification** (real Orthanc/VIARA gateway, real launch token, real study) for Gate 6 — the mock cannot close it. This includes live token renewal and the `pacs_viewer_token` cookie discrepancy.
5. **GPU-machine render verification** (checklist C0–C12 + M1–M5) for Gates 3/5 — a fresh ZIP (v7) from the final dist is needed; v6/v5/v4 links are expired.
6. **Gate 7 evidence:** Docker deployment run end to end (including upgrade + rollback), CSP observed in a running server, and the desktop Linux upgrade/rollback re-executed against the repacked AppImage.
7. **Gate 8 remains FAIL regardless of the above** — diagnostic use needs formal intended use, IEC 62304 / ISO 14971 / IEC 62366-1 work, independent clinical validation, and regulatory authorization, none of which this project has attempted.
8. **A third independent check of the remediated desktop artifact only** (items 1–2 above) — the web viewer needs no further re-audit unless it changes; the desktop artifact was not fully re-verified because it ships a stale build.

## 4. What is permitted now

- Continued engineering development and headless testing on synthetic data.
- Internal review of the re-audit findings and remediation of B-16, READ-01, ADV-01, ADV-02.
- Nothing that puts the viewer in front of a patient, a referring doctor, or a clinical workflow — including the Patient Viewer mode and the Linux AppImage — until the conditions in §3 are met and the follow-up check in §3.8 passes. The Patient Viewer privacy defects themselves (B-12, B-13, B-14) are verified fixed; the prohibition stands because release as a whole is not approved.

## 5. Limitations of this decision

- Synthetic phantoms only; no real clinical DICOM was available in this VM.
- Mock DICOMweb server only; no live PACS/Orthanc; the live VIARA gateway was probed unauthenticated only (401/403 as expected).
- No GPU, no Docker, no Windows/macOS installer run; deployment validation was static only except the local `nginx -t` + test-port header check.
- Headless Chromium/SwiftShader only for rendering.
- The desktop Linux upgrade/rollback was not re-executed by this re-audit (test files ephemeral); the delivery document's claim is unconfirmed, not contradicted.
- This decision covers engineering readiness only. It is not a regulatory, clinical, or legal determination, and it does not authorise diagnostic use under any circumstances.
