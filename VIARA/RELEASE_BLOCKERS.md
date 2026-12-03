# FINAL RELEASE BLOCKERS (v0.2.1 update, 2026-12-03)

**Date:** 2026-12-03 (v0.2.1 candidate `cae3015` on branch
`qualification/v0.2.1-roi`; product commit `f119369`). **Final dist:**
`apps/viewer/dist/assets/index-CXUqWbG6.js`,
md5 `9c339513f5b11277a496d36d1b7304dc`,
sha256 `f302401d1653ce09d422bcca469b3d5df7ea538b989db5657d01b2891e662ea4`.
**AppImage (v0.2.1):** CI-built from `f119369` (run 47109638473),
sha256 `86767041b8fadd0b578a4dd11b7bae9242b9aafd1f312c9962b2492ae3ec375c`,
128,473,208 bytes.
**Decision:** ENGINEERING_PROTOTYPE_ONLY — see `FINAL_PRODUCT_ACCEPTANCE_REPORT.md`.
Supersedes `docs/validation/independent-audit/FINAL_RELEASE_BLOCKERS.md` (first audit,
17 blockers B-01…B-17, all but B-16 since closed and re-verified). This file was
rewritten in Phase 5, updated in v0.2.0 P6, and updated again here for the
v0.2.1 candidate: the header, the BL-02 / BL-03 / BL-06 statuses, and the
native-qualification subsection are now the current state. The v0.2.0 P6
paragraphs are preserved below as dated history where marked.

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

### BL-02 — Windows installer & Desktop Packaging (v0.2.1: BUILT in CI, NOT natively qualified)
- **Status:** OPEN (not closed by v0.2.1). **Source:** B-16 (2 rows REOPENED in
  `audit/PRIOR_FINDINGS_STATUS.csv`; completion `Current Verification`
  FIXED_AND_VERIFIED is carried, not re-probed here).
- **v0.2.1 (current):** the installer is BUILT in CI from candidate `f119369`
  (Package Windows installer run 47109386770, `success`):
  `VIARA Desktop Workstation-0.2.1-setup.exe`, 124,308,146 bytes,
  sha256 `c8cb4f093499e7d61bf778b92368c4f5e70bc49e532abadd38d69e01fa5c39f3`,
  blockmap sha256 `7159e548f31388088b707510bd04b8f6b5c52f2c1294aad07beaa71af932e734`.
  The artifact exists as a CI run artifact; it is NOT IN REPO and has NOT been
  installed or tested on a real Windows machine. The CI job covered the NSIS
  build + a clean hosted install check only. BL-02 stays OPEN because native
  qualification is BLOCKED — see the Native qualification subsection below
  (clean desktop, real install, ordinary-user use, native dialogs,
  upgrade/rollback, settings + measurements persist, uninstall/reinstall,
  screenshots + run logs — all awaiting the user's Windows machine).
- **Linux side (v0.2.1, current):** the AppImage 0.2.1 is BUILT in CI from
  `f119369` (Package Linux AppImage run 47109638473, `success`):
  128,473,208 bytes, sha256
  `86767041b8fadd0b578a4dd11b7bae9242b9aafd1f312c9962b2492ae3ec375c`.
  The workflow verified build + extraction + startup headlessly. A real
  X11/Wayland desktop run is BLOCKED — the user's Linux box is in "starting"
  state.
- **v0.2.0 history (dated 2026-12-02, preserved):** the v0.2.0 installer was
  NOT built in this VM (PENDING-ARTIFACT). The v0.1.0 installer was built on
  the user's Windows host via `electron-builder --win nsis` and is recorded by
  hash only: `VIARA Desktop Workstation-0.1.0-setup.exe`, 124,139,168 bytes,
  sha256 `985a4ad89df7eb9ba19c9772dd0e30b4ded7f92d6fd2f62a479fa2715c23ec65`
  (see `VIARA/release-manifest.json`, `artifacts.windowsInstaller010.status: BUILT_AND_VERIFIED_WINDOWS_HOST`).
  The artifact is NOT IN REPO, but it was built natively on the user's Windows host
  from c0e005b and smoke/IPC/nav-tested there (exit 0, 15/15, 7/7), then uploaded as a
  GitHub Release v0.1.0 asset (asset entry not independently confirmed from this VM).
  v0.1.0 B-16 is closed by the user's own evidence. It is a DIFFERENT, OLDER build
  from the 0.2.0 RC. The v0.2.0 installer was later built natively on the user's
  Windows host (`VIARA Desktop Workstation-0.2.0-setup.exe`, 124,162,792 bytes,
  sha256 `a7260024ffb25443de9ef8beb5b9c1b740733ef4bbc7edda3ca87c9f5e75d161`,
  blockmap sha256 `7efac1e84450678d4ec5f009450e4361a6793a27d3168d8ef3b0631e9af5deb0`;
  smoke exit 0, IPC 15/15, navigation 7/7) — hash-only evidence, binary never
  independently verified from this VM.
- **Linux side (v0.2.0 history, dated 2026-12-02, preserved):** the AppImage
  0.2.0 WAS re-packed in the re-baseline pass from the then-qualified dist
  (`index-C4je0Y11.js`) — 128,926,219 bytes, md5 `6b2e69f5…`, embedded viewer-dist
  byte-identical to `apps/viewer/dist/`, smoke exit 0, IPC 15/15, upgrade 0.1.0 →
  0.2.0 → 0.1.0 + rollback PASS. The v0.1.0 AppImage is retained unchanged as the
  upgrade/rollback reference (re-hashed by P6: same sha256/md5/bytes).
  The old "Linux host boundary" (Windows host with no WSL) does not apply here.
- **Windows packaging remains BLOCKED in this VM:** Wine 9.0 64-bit exists but
  `wine32:i386` is missing and uninstallable (verified repeatedly; P5 proved
  `electron-builder --win nsis` hangs at the NSIS step until timeout). It was NOT
  attempted in Phase 5 and NOT re-attempted in P6. (Superseded for building by
  the CI packaging workflows; native verification is the open item.)
- **Closes when:** the installer artifact itself is verified on a real Windows
  machine (hash match against the recorded sha256 + clean install,
  ordinary-user use, native dialogs, upgrade/rollback, settings + measurements
  persist, uninstall/reinstall, screenshots + run logs).

### BL-03 — Vulnerability disposition (CLOSED in Phase 5, re-confirmed in P6, re-scanned for v0.2.1)
- **Status:** **CLOSED.** v0.2.1 fresh OSV scan 2026-12-03 (see
  `audit/remediation/osv-scan-results.json`, synced to
  `VIARA/validation/osv-scan-results.json`):
  **viewer 0/269, desktop 0/266 — 0 hits total**, and CI security scan run
  47038781697 `success` on candidate `f119369`. (The P6 scan 2026-12-02T14:21:35Z
  was also viewer 0/269, desktop 0/266; the lockfiles are unchanged since P6 —
  their sha256 matches the manifest.)
- **Discrepancy note (2026-12-03):** the manifest
  (`verification.osvVulnerabilityScan`) records viewer `0/268`, desktop
  `0/265`. That is a denominator difference of 1 per scope against the scan
  evidence: the same script on the same lockfiles (sha256 verified against
  the manifest) queries 269/266 packages. The 0-hit conclusion is identical
  under both countings. Manifest correction pending (one-line fix, follow-up
  commit — not done in this docs pass).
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
  20 PASS; `dicomweb.test.ts` 53/53). In v0.2.0 P4 the mock gained real STOW-RS
  persistence (STOW → QIDO → WADO byte-identical round-trip; 43 PASS / 1 NOT
  IMPLEMENTED / 0 FAIL) and the app gained a STOW-RS upload UI in the DICOMweb
  panel; issuer is shown in search results and the study sidebar.
  Live hospital PACS, live portal launch, physical GPU workstations, and real
  clinical patient datasets remain external to this offline engineering workspace.

### BL-06 — Evidence register stale for the final dist (CLOSED in Phase 5, re-confirmed in P6, re-aligned for v0.2.1)
- **Status:** **CLOSED.** The Phase 5 merge (`completion/phase5/merge-registers.py`)
  closed the RB-D C-1 divergence: `MASTER_FINDINGS_REGISTER.csv` ==
  `REMEDIATION_REGISTER.csv` on all six `Current *` columns for all 69 rows
  (59-row divergence → 0). P6 added the five v0.2.0 findings identically to both
  registers (`completion/v020/p6/reconcile-registers-p6.py`; 74 rows, divergence
  still 0) and re-synced the `audit/` copies from the reconciled `VIARA/` copies
  (they had drifted: the `audit/` copies still held the 69-row state). The
  v0.2.1 alignment (2026-12-03, docs commit on top of `cae3015`) appended an
  identical `V021_Note` column to both registers in both locations (74 rows,
  divergence still 0) and updated the v0.2.1 findings register
  (`VIARA/validation/V021_INDEPENDENT_FINDINGS_REGISTER.csv`, 12 rows) to the
  `f119369` evidence. The acceptance report body names the v0.2.0 qualified dist
  `index-C4je0Y11.js` (re-baselined; the P6 dist was `index-Cd98pKR2.js`) as
  history, and its v0.2.1 addendum names the current candidate dist
  `index-CXUqWbG6.js` (md5 `9c339513…`); `VIARA/SHA256SUMS` was regenerated
  from the final state (`sha256sum -c` passes on the in-repo entries) and
  `VIARA/validation/V021_SHA256SUMS` from LF bytes (60 OK, 2 absent gitignored
  installer files). All 7 CSV registers and this report now trace exact
  artifacts for `index-CXUqWbG6.js` and the CI-built v0.2.1 packages.
  Caveat, stated plainly: the dist and the AppImage are gitignored build
  outputs, verifiable in this VM / staging layout, not committed to the repo;
  the Windows installer 0.2.1 is traced as BUILT_IN_CI (see BL-02), not
  natively verified.

## Native qualification (v0.2.1, BLOCKED — recorded 2026-12-03)

The v0.2.1 packages are CI-built and headless-verified only. The following
native qualification is **BLOCKED / awaiting the user's machines** — it cannot
be done from this VM and has not been done anywhere yet:

- **Native Windows (user's Windows machine):** clean desktop, real install of
  the v0.2.1 installer (sha256 `c8cb4f09…`, run 47109386770), ordinary-user use,
  native dialogs, DICOM import / MPR / measurement / export, offline behavior,
  upgrade/rollback (v0.2.0 → v0.2.1 → v0.2.0), settings + measurements
  persist, uninstall/reinstall, screenshots + run logs.
- **Native Linux (user's Linux desktop box, currently in "starting" state):**
  wake a real desktop box and run the v0.2.1 AppImage (sha256 `86767041…`,
  run 47109638473) on a real X11/Wayland desktop — DICOM import, MPR, offline
  operation, upgrade/rollback, preference preservation, removal, reinstallation.
- **Visual / Clinical (user + independent qualified reviewers):** review of the
  real app with real CT/MRI/X-ray images, including human-factors validation
  (IEC 62366-1). Synthetic phantom screenshots are not a substitute.

**Permanent barriers (user's rules, standing):**

- The package is **unsigned** (no code-signing certificate; see BL-04).
- **No clinical / regulatory / PACS / GPU validation** — Gate H FAIL stands.
- **No publishing and no draft update until native qualification is complete
  or documented as BLOCKED.** The existing unpublished v0.2.1 draft and the
  v0.2.0 assets are untouched; the CI-built v0.2.1 installer/AppImage exist
  only as Actions run artifacts.

## Non-blocking residuals (do NOT block ENGINEERING_PROTOTYPE_ONLY, recorded for the next wave)

- A3-11 storage-exhaustion / interrupted-save NOT_VERIFIED (no quota control in this VM).
- A1-02 god component ACCEPTED_WITH_DOCUMENTED_LIMITATION (`App.tsx` 3,861 lines
  after the v0.2.0 P3 decomposition — down from 4,717; T12 ≤ 3,900 target met.
  The register verdict stays MITIGATED_IMPROVED pending a re-verdict).
- A5-06 / PERF-006 heap residual: FIXED in Phase 3 (30-min soak +0.0061 MB/loop;
  P3 re-run on the v0.2.0 lineage dist +0.0063 MB/loop; retainers 3 vs 4,752 × 8 KB).
  Kept here as a residual note only — the PRIOR register now records it
  FIXED_AND_VERIFIED; the small warm-up ramp (probe-2 whole-run slope +0.0478)
  is the remaining observation. P6 did not re-run the 30-min soak.
- A5-08 real GPU context loss NOT_VERIFIED (synthetic events only).
- A2-04 LUT application — corrected in Phase 3 (display + probe agree via the
  shared transform; conformance statement updated). A3-02 staff auto-fetch
  deliberately not wired; SEC-02 best-effort redaction residual; SEC-06 CSP
  enforcement in a running server NOT_VERIFIED; workflows B (MRI) and C (X-ray)
  not executed (no datasets); Docker deployment run NOT_VERIFIED; memory at scale
  NOT_VERIFIED.
- Phase 4 redesign marginal misses — CLOSED in v0.2.0 P2 (NOT re-opened as
  findings): T1 header 38 px (target ≤40), T3 chrome 49 px/slot (target ≤54),
  T4 1×1 canvas 734 px (target ≥724), T5 utilization 50.10 %win (target ≥49),
  T6 2×2 canvas 340 px (target ≥332), T7 preset apply 2 clicks (target 2),
  T12 `App.tsx` 3,861 lines (target ≤3,900). All at all 7 measured resolutions.
  See `completion/v020/p2/redesign-report.md` and the Gate 4 table in the
  acceptance report.
- Patient mobile toolbar 390×844: redesigned in v0.2.0 P2 (217.8 px tall, slice
  slider bottom 841.5 ≤ 844, everything primary above the fold); the closing fix
  corrected the series-select truncation at its start. The restricted-note still
  sits below the fold (~988 px, reachable by scrolling). "6 file(s)" header label
  nit (counts images in the study, not files, for DICOMweb launches). 3840×2160 2×2
  backing-store observation (4th canvas 991 px vs 954 px, CSS box identical).
- File associations: the AppImage declares no `MimeType=` entry; `.dcm` files
  open from inside the app only (native file dialog), not by double-click.
- STOW-RS: UI entry point added in v0.2.0 P4 and the mock persists STOWed
  instances (round-trip verified); live-PACS STOW NOT_VERIFIED.

## What is NOT a blocker anymore (verified closed)

All 5 P1s (A2-01, A2-02, A3-01, A5-01, A5-02); B-01/B-12/B-13/B-14/B-15; READ-01
(AppImage re-packed from the final dist, extraction-verified — re-done in Phase 5
and again in P6 for 0.2.0);
all 23 A4 design findings FIXED_AND_VERIFIED (`DESIGN_ACCEPTANCE_MATRIX.csv`);
BL-03 (OSV disposition, Phase 5; re-confirmed P6); BL-06 (registers merged, Phase 5;
v0.2.0 findings added, P6); A4-15
(preferences now full: edit/reorder/bindings/workspace persistence) and A4-18
(viewport area — completion evidence; Phase 4 re-measurement noted above).
v0.2.0 closures: P5-B1 (viewer lockfile out of sync — `npm ci` now succeeds),
P4-D1 (DICOMweb-open viewport crash), DES-REG-01 (issuer hidden in design pass),
DES-REG-02 (cache-status element lost in design pass), W4-14 (stale wave4
preset selectors), and the Phase 4 marginal misses T1/T3/T4/T5/T6/T7/T12
(all PASS in v0.2.0). Full counts in the acceptance report.
