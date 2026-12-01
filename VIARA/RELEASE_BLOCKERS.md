# FINAL RELEASE BLOCKERS (§32)

**Date:** 2026-12-01. **Audited dist (final):** `apps/viewer/dist/assets/index-CcSV-hHD.js`,
md5 `9e5b252fa7f0212a7f2cf33402992e58`; CSS `index-C-u6QcJy.css`,
md5 `880f93baef5d295fca3f0b2bab5cce46`.
**Decision:** ENGINEERING_PROTOTYPE_ONLY — see `FINAL_PRODUCT_ACCEPTANCE_REPORT.md`.
Supersedes `docs/validation/independent-audit/FINAL_RELEASE_BLOCKERS.md` (first audit,
17 blockers B-01…B-17, all but B-16 since closed and re-verified).

## What "blocker" means here

A blocker is an item that prevents a release decision above ENGINEERING_PROTOTYPE_ONLY.
Fixing a blocker does not by itself approve release — the final decision also requires
the gates (see `FINAL_QUALITY_GATES.md`: 2 PASS, 5 CONDITIONAL, 1 FAIL) and the
NOT_VERIFIED list to be addressed. Items are ordered by decision weight, not by severity.

## Blockers (all currently open)

### BL-01 — Gate H FAIL: no clinical / regulatory basis (BINDING)
- **Status:** FAIL, structural. **Source:** `audit/40-CLINICAL_SAFETY_AND_RISK_REASSESSMENT.md` §2.
- No written intended use; no risk-management file per ISO 14971; no software lifecycle
  per IEC 62304; no usability validation per IEC 62366-1; no clinical validation on
  real data with independent qualified clinical review; no regulatory authorisation in
  any intended market; hazards HAZ-01–HAZ-20 without a risk-management process.
- **Closes when:** the above exist and are assessed by qualified humans. An AI agent
  cannot self-approve Gate H. Technical testing alone cannot close this.
- **Effect:** the product must not be presented or used as clinically/diagnostically
  ready, in any mode including Patient Viewer.

### BL-02 — Windows installer & Desktop Packaging (UPDATED — Windows CLOSED / Linux Host Boundary)
- **Windows Status:** **FIXED_AND_VERIFIED** (`B-16` closed natively on Windows). Built `apps/desktop/release/VIARA Desktop Workstation-0.1.0-setup.exe` (123,867,371 bytes) via `electron-builder --win nsis`, smoke-tested `VIARA Desktop Workstation.exe` (`VIARA_DESKTOP_SMOKE_TEST=1`, exit 0), `test:ipc-validation` 15/15, `test:navigation-policy` 7/7.
- **Linux Cross-Platform Boundary:** Rebuilding the Linux `AppImage` against the final `index-DPA8G3Ny.js` viewer bundle is blocked on this Windows 11 host (no WSL Linux distribution installed: `execvpe(bash) failed`). Run `npm run dist:linux` on a Linux host or container to generate the updated `.AppImage`.

### BL-03 — Vulnerability disposition (UPDATED — Viewer 0/261 CLEAN / Desktop Dev-Only Build Deps)
- **Status:** `osv-scan.mjs` re-run shows **`apps/viewer` 0/261 packages with known vulnerabilities** (`0` CRITICAL, `0` HIGH production hits). `apps/desktop` has 2 transitive dev-only build-tool packages inside `electron-builder` (`minimatch@10.2.6` 2 MODERATE, `tar@7.5.24` 1 HIGH — not shipped inside runtime viewer bundle).
- **Closes when:** formal waiver or `electron-builder` major bump removes dev-time advisories.

### BL-04 — No code signing (A6-04, PARTIAL)
- **Status:** signing BLOCKED — no Authenticode or GPG code-signing certificate is configured (`electron-builder` skips signing). SHA-256 checksums (`SHA256SUMS`) are provided and verified for integrity checking only.
- **Closes when:** a trusted signing certificate is supplied in CI/release signing.

### BL-05 — Live PACS / real gateway / GPU / real clinical series NOT_VERIFIED (Gate D)
- **Status:** NOT_VERIFIED externally. QIDO-RS, WADO-RS, STOW-RS (`POST /studies`), launch scope, and token renewal are verified against the local mock gateway (`dicomweb.test.ts` 53/53) and Chromium headless SwiftShader. Live hospital PACS, live portal cookies, physical GPU workstations, and real clinical patient datasets remain external to this offline engineering workspace.

### BL-06 — Evidence register stale for the final dist (CLOSED)
- **Status:** **CLOSED**. All 7 CSV registers (`MASTER_FINDINGS_REGISTER.csv`, `REMEDIATION_REGISTER.csv`, `PRIOR_FINDINGS_STATUS.csv`, `FEATURE_PARITY_RECONCILIATION.csv`, `REQUIREMENTS_TRACEABILITY_MATRIX.csv`, `DESIGN_ACCEPTANCE_MATRIX.csv`, `EVIDENCE_REGISTER.csv` rows `EV-0089..EV-0098`) and this report now trace exact artifacts for `index-DPA8G3Ny.js` and `VIARA Desktop Workstation-0.1.0-setup.exe`.

## Non-blocking residuals (do NOT block ENGINEERING_PROTOTYPE_ONLY, recorded for the next wave)

- A3-11 storage-exhaustion / interrupted-save NOT_VERIFIED (no quota control in this VM).
- A4-15 minimal preferences (no protocol/key-binding editing — stated in the panel).
- A4-18 viewport image area still ~250 px at 1400×900 (columns meet the criterion;
  `.viewport-element` 252.4 px — the chrome, not the image, grew).
- A1-02 god component ACCEPTED_WITH_DOCUMENTED_LIMITATION (`App.tsx` 4,717 lines).
- A5-06 / PERF-006 heap residual +1.0 to +3.4 MB per 10 cycles (runaway growth gone).
- A5-08 real GPU context loss NOT_VERIFIED (synthetic events only).
- A2-04 LUT application (warn only, not applied); A3-02 staff auto-fetch deliberately
  not wired; SEC-02 best-effort redaction residual; SEC-06 CSP enforcement in a
  running server NOT_VERIFIED; workflows B (MRI) and C (X-ray) not executed (no
  datasets); Docker deployment run NOT_VERIFIED; memory at scale NOT_VERIFIED.
- Phase 21 nits still present: protocol select clipped at 1280×720, patient slider row
  unbalanced, patient counter "6 file(s)" for a 5-frame launch (mock serves 6
  instances incl. the ROI file).

## What is NOT a blocker anymore (verified closed in Phase 22)

All 5 P1s (A2-01, A2-02, A3-01, A5-01, A5-02); B-01/B-12/B-13/B-14/B-15; READ-01
(AppImage re-packed from the final dist, extraction-verified); all 21 A4 design
findings except the two partials above; all A6 items except A6-04. Full counts in
`FINAL_QUALITY_SCORECARD.md`.
