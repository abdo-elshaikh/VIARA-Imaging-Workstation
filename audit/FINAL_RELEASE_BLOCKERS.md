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

### BL-02 — Windows installer does not exist (B-16, REOPENED in Phase 22)
- **Status:** REOPENED (V5). No `.exe` in `apps/desktop/release/`; the nsis.7z on disk
  is electron-builder's NSIS intermediate (123,267,251 bytes, md5 `31aff80e…`), not an
  installer. Wave 5 attempt: exit 1, Wine has no 32-bit support (ntdll.dll c0000135).
- **Closes when:** the installer is built on a Windows machine from the final source
  ZIP and tested (install, launch, smoke). The user builds it himself; the documented
  build path is in `apps/desktop/README.md` (Node.js 22+ + npm; electron-builder
  downloads NSIS itself; unsigned without a certificate).
- **Effect:** no Windows delivery exists; the Desktop Workstation cannot be shipped to
  Windows radiologist workstations.

### BL-03 — Vulnerability disposition open (A6-06 release-gate half)
- **Status:** scan FIXED_AND_VERIFIED (V3 reproduced: viewer 25 hits, same IDs; desktop
  now 2 hits — new advisory GHSA-c859-jr93-m5j4 minimatch since the claimed scan);
  **disposition OPEN**.
- Undispositioned: prod `adm-zip` 5 HIGH + 3 MODERATE, `fflate` 1 MODERATE,
  `uuid` 1 MODERATE; dev `tinypool` 2 CRITICAL, `vitest` 1 CRITICAL, `vite` 1 HIGH;
  desktop minimatch GHSA-c859-jr93-m5j4. All still present in the lockfiles, none
  upgraded or waived.
- **Closes when:** each HIGH/CRITICAL item is upgraded, patched, or waived with a
  written reason, and the scan is re-run. A fresh scan is required after any
  dependency change (npm audit is blocked by the egress proxy; OSV is the working
  route — see `audit/remediation/osv-scan.mjs`).
- **Effect:** a known-vulnerable dependency may ship in a medical-imaging product.

### BL-04 — No code signing (A6-04, PARTIAL)
- **Status:** signing BLOCKED — no code-signing certificate exists; no signing config.
  Checksums half done (coordinator re-issued CHECKSUMS post-Phase 22 — see acceptance
  report); that covers integrity verification, not authenticity.
- **Closes when:** a certificate is obtained and the AppImage + Windows installer are
  signed; until then, manual sha256 verification is the documented update path.
- **Effect:** customers cannot verify that an installer came from VIARA.

### BL-05 — Live PACS / real gateway / real portal launch NOT_VERIFIED (Gate D)
- **Status:** NOT_VERIFIED. Integration is verified against the local mock gateway
  (:8043/:8044) only — QIDO/WADO, launch, renewal, scope, token handling all
  reproduced (V3+V4). No live launch against the real VIARA backend has happened;
  deployment is PAUSED by the user.
- **Closes when:** the viewer is served from the live server (or a staging copy of
  it), a real launch is performed against the real gateway with a real study, token
  renewal is observed live, and the `pacs_viewer_token` cookie discrepancy is
  confirmed live (backend has no setter, only `clearCookie` — confirmed by reading).
- **Effect:** the launch contract is proven against a mock, not against the system it
  must integrate with. GPU-machine render and real clinical series are likewise
  NOT_VERIFIED.

### BL-06 — Evidence register stale for the final dist (A1-05, PARTIAL)
- **Status:** PARTIAL. The addendum is present and explicitly NOT FINAL, but it traces
  dists only through Wave 4; the final dist `CcSV-hHD` appears nowhere in the
  register (V5, grep count 0).
- **Closes when:** the register is re-issued for the final dist (this audit's
  `FINAL_PRODUCT_ACCEPTANCE_REPORT.md` + `FINAL_QUALITY_SCORECARD.md` + registers
  are the current record; a consolidated re-issue is still owed).
- **Effect:** the formal evidence trail lags the shipped build by two waves.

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
