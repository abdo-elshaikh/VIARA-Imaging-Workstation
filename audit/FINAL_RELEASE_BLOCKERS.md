# FINAL RELEASE BLOCKERS (Phase 5 rewrite)

**Date:** 2026-12-02 (Phase 5). **Final dist:** `apps/viewer/dist/assets/index-CdvEGHc6.js`,
md5 `7231b5c063e260d9b8057a8dadb8d4ec`,
sha256 `4d5988a29bb478caf00ee703ef019af3a7b1fea1739390b5b94982caf1d965c6`.
**AppImage (final):** `apps/desktop/release/VIARA Desktop Workstation-0.1.0.AppImage`,
128,761,832 bytes, md5 `3cf57e84ba897685eb6928f80374a480`.
**Decision:** ENGINEERING_PROTOTYPE_ONLY — see `FINAL_PRODUCT_ACCEPTANCE_REPORT.md`.
Supersedes `docs/validation/independent-audit/FINAL_RELEASE_BLOCKERS.md` (first audit,
17 blockers B-01…B-17, all but B-16 since closed and re-verified). This file was
rewritten in Phase 5: the header, the "all currently open" heading, the A4-15 /
A4-18 / A1-02 residual lines, and the BL-02 / BL-03 / BL-06 statuses are now the
current state (RB-D 5-09…5-12).

## What "blocker" means here

A blocker is an item that prevents a release decision above ENGINEERING_PROTOTYPE_ONLY.
Fixing a blocker does not by itself approve release — the final decision also requires
the gates (2 PASS, 5 CONDITIONAL, 1 FAIL) and the NOT_VERIFIED list to be addressed.
Items are ordered by decision weight, not by severity. Each blocker carries its own
status below.

## Blockers

### BL-01 — Gate H FAIL: no clinical / regulatory basis (BINDING, OPEN)
- **Status:** FAIL, structural. **Source:** `audit/40-CLINICAL_SAFETY_AND_RISK_REASSESSMENT.md` §2.
- No written intended use; no risk-management file per ISO 14971; no software lifecycle
  per IEC 62304; no usability validation per IEC 62366-1; no clinical validation on
  real data with independent qualified clinical review; no regulatory authorisation in
  any intended market; hazards HAZ-01–HAZ-20 without a risk-management process.
- **Closes when:** the above exist and are assessed by qualified humans. An AI agent
  cannot self-approve Gate H. Technical testing alone cannot close this.
- **Effect:** the product must not be presented or used as clinically/diagnostically
  ready, in any mode including Patient Viewer.

### BL-02 — Windows installer & Desktop Packaging (Windows: hash recorded, artifact NOT VERIFIED here)
- **Status:** OPEN (not closed by Phase 5). **Source:** B-16 (2 rows REOPENED in
  `audit/PRIOR_FINDINGS_STATUS.csv`; completion `Current Verification`
  FIXED_AND_VERIFIED is carried, not re-probed here).
- The installer was built on the user's Windows host via
  `electron-builder --win nsis` and is recorded by hash only:
  `VIARA Desktop Workstation-0.1.0-setup.exe`, 124,125,634 bytes,
  sha256 `e60f7e8a96036d0c14f75780d63dad55565db1a4a7fd99ed2cff3aedac218b47`
  (see `VIARA/release-manifest.json`, `artifacts.windowsInstaller.status: NOT_IN_REPO`).
  The artifact is NOT IN REPO and NOT VERIFIED from this VM — do NOT claim B-16 closed.
- **Linux side (this VM):** the AppImage WAS re-packed in Phase 5 from the final dist
  (`index-CdvEGHc6.js`) — 128,761,832 bytes, md5 `3cf57e84…`, embedded viewer-dist
  byte-identical to `apps/viewer/dist/`, smoke exit 0, IPC 15/15, upgrade/rollback PASS.
  The old "Linux host boundary" (Windows host with no WSL) does not apply here.
- **Windows packaging remains BLOCKED in this VM:** Wine 9.0 64-bit exists but
  `wine32:i386` is missing and uninstallable (verified repeatedly; `electron-builder
  --win` fails with `spawn wine ENOENT`). It was NOT attempted in Phase 5.
- **Closes when:** the installer artifact itself is verified (hash match against
  the recorded sha256 + smoke/IPC/navigation checks on a Windows machine).

### BL-03 — Vulnerability disposition (CLOSED in Phase 5)
- **Status:** **CLOSED.** Final OSV scan 2026-12-02T05:16:17Z
  (`VIARA/validation/security/osv-scan-results-phase5.json`):
  **viewer 0/261, desktop 0/266 — 0 hits total.**
- What happened: the pre-override re-scan found 19 advisories in 2 dev-only
  desktop packages (minimatch ×2 MODERATE, tar ×17 — 16 new tar advisories had
  appeared in OSV in one day). The call sites were re-probed from the installed
  `node_modules/` (`tar.extract({file, cwd, strip: 1})` only; `minimatch` via
  `new Minimatch()` on developer-authored patterns; `escape()` never called).
  Justified npm overrides were applied (`apps/desktop/package.json`:
  `minimatch@11.0.8`, `tar@8.0.2` — exact pins, no force-upgrade) and packaging
  was re-validated end to end (`pack:linux` + `dist:linux` + AppImage smoke +
  IPC 15/15 + upgrade/rollback). Post-override scan: 0 hits.
  Full record: `VIARA/validation/security/README.md`.
- **Standing rule:** re-run the OSV scan after any dependency change and before
  any release; OSV is a live database.

### BL-04 — No code signing (A6-04, PARTIAL, OPEN)
- **Status:** signing BLOCKED — no Authenticode or GPG code-signing certificate is configured (`electron-builder` skips signing). SHA-256 checksums (`VIARA/SHA256SUMS`) are provided and verified for integrity checking only.
- **Closes when:** a trusted signing certificate is supplied in CI/release signing.

### BL-05 — Live PACS / real gateway / GPU / real clinical series NOT_VERIFIED (Gate D, OPEN)
- **Status:** NOT_VERIFIED externally. QIDO-RS, WADO-RS, launch scope, and token
  renewal are verified against the local mock gateway (Phase 5 integration probe:
  20 PASS; `dicomweb.test.ts` 53/53) and Chromium headless SwiftShader.
  STOW-RS `POST /studies` returns 200 from the mock but the mock discards the
  body — stored instances are NOT retrievable (NOT IMPLEMENTED in the mock), and
  STOW-RS has no UI entry point in the app (client library only).
  Live hospital PACS, live portal launch, physical GPU workstations, and real
  clinical patient datasets remain external to this offline engineering workspace.

### BL-06 — Evidence register stale for the final dist (CLOSED in Phase 5)
- **Status:** **CLOSED.** The Phase 5 merge (`completion/phase5/merge-registers.py`)
  closed the RB-D C-1 divergence: `MASTER_FINDINGS_REGISTER.csv` ==
  `REMEDIATION_REGISTER.csv` on all six `Current *` columns for all 69 rows
  (59-row divergence → 0). The acceptance report body was rewritten for the
  final dist `index-CdvEGHc6.js` (no longer naming two different "final" dists),
  and `VIARA/SHA256SUMS` was regenerated from the final state (`sha256sum -c`
  passes on the in-repo entries). All 7 CSV registers and this report now trace
  exact artifacts for `index-CdvEGHc6.js` and the Phase 5 AppImage
  (md5 `3cf57e84…`). Caveat, stated plainly: the dist and the AppImage are
  gitignored build outputs, verifiable in this VM / staging layout, not committed
  to the repo; the Windows installer is traced by hash only (see BL-02).

## Non-blocking residuals (do NOT block ENGINEERING_PROTOTYPE_ONLY, recorded for the next wave)

- A3-11 storage-exhaustion / interrupted-save NOT_VERIFIED (no quota control in this VM).
- A1-02 god component ACCEPTED_WITH_DOCUMENTED_LIMITATION (`App.tsx` 4,459 lines;
  Phase 2 shell split + Phase 4 work; target ≤3,900 NOT reached — T12 FAIL).
- A5-06 / PERF-006 heap residual: FIXED in Phase 3 (30-min soak +0.0061 MB/loop;
  retainers 3 vs 4,752 × 8 KB). Kept here as a residual note only — the PRIOR
  register now records it FIXED_AND_VERIFIED; the small warm-up ramp
  (probe-2 whole-run slope +0.0478) is the remaining observation.
- A5-08 real GPU context loss NOT_VERIFIED (synthetic events only).
- A2-04 LUT application — corrected in Phase 3 (display + probe agree via the
  shared transform; conformance statement updated). A3-02 staff auto-fetch
  deliberately not wired; SEC-02 best-effort redaction residual; SEC-06 CSP
  enforcement in a running server NOT_VERIFIED; workflows B (MRI) and C (X-ray)
  not executed (no datasets); Docker deployment run NOT_VERIFIED; memory at scale
  NOT_VERIFIED.
- Phase 4 redesign marginal misses (NOT re-opened as findings): T1 header 41 px
  (target ≤40), T3 chrome 63 px/slot (target ≤54), T4 1×1 canvas 717 px
  (target ≥724), T5 utilization 48.94 %win (target ≥49), T6 2×2 canvas 324.5 px
  (target ≥332), T7 preset apply 3 clicks (target 2). Levers listed in
  `completion/phase4/redesign-report.md` §10.
- Patient mobile toolbar 390×844: 462 px tall, below the fold (viewport itself
  visible). "6 file(s)" header label nit (counts images in the study, not files,
  for DICOMweb launches). Stack Viewport reports no VOI change back to App —
  W/L drags are invisible in the status-pill readout. 3840×2160 2×2
  backing-store observation (4th canvas 991 px vs 954 px, CSS box identical).
- File associations: the AppImage declares no `MimeType=` entry; `.dcm` files
  open from inside the app only (native file dialog), not by double-click.
- STOW-RS: no UI entry point (client library `storeInstances` only); mock does
  not persist STOWed instances; live-PACS STOW NOT_VERIFIED.

## What is NOT a blocker anymore (verified closed)

All 5 P1s (A2-01, A2-02, A3-01, A5-01, A5-02); B-01/B-12/B-13/B-14/B-15; READ-01
(AppImage re-packed from the final dist, extraction-verified — re-done in Phase 5);
all 23 A4 design findings FIXED_AND_VERIFIED (`DESIGN_ACCEPTANCE_MATRIX.csv`);
BL-03 (OSV disposition, Phase 5); BL-06 (registers merged, Phase 5); A4-15
(preferences now full: edit/reorder/bindings/workspace persistence) and A4-18
(viewport area — completion evidence; Phase 4 re-measurement noted above).
Full counts in the acceptance report.
