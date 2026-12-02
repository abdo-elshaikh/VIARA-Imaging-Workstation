# FINAL PRODUCT ACCEPTANCE REPORT — VIARA Imaging Workstation (Phase 5 rewrite)

**Date:** 2026-12-02 (Phase 5). **Rewritten by:** Phase 5 integration + packaging +
delivery-tree agent (did not build this code and did not write the GitHub
commits). This report REPLACES the Phase 22 body that previously stood here:
that body named `index-CcSV-hHD.js` as the final dist, said the Windows
installer did not exist and the OSV disposition was open, and contradicted the
registers (RB-D §2.1, §2.4 C-6). The Phase 22 body is preserved in git history
(`audit/FINAL_PRODUCT_ACCEPTANCE_REPORT.md` at `b4f5cfb` and earlier) — it is
not reproduced here. **Verification is by independent agent sessions, not
organizationally independent humans.**
**Final dist:** `apps/viewer/dist/assets/index-CdvEGHc6.js`,
md5 `7231b5c063e260d9b8057a8dadb8d4ec`,
sha256 `4d5988a29bb478caf00ee703ef019af3a7b1fea1739390b5b94982caf1d965c6`;
CSS `index-BOn7baKb.css`. Rebuilt byte-identical in Phase 5
(`npm run build:verified`, mount gate PASS).
**AppImage (final):** `apps/desktop/release/VIARA Desktop Workstation-0.1.0.AppImage`,
128,761,832 bytes, md5 `3cf57e84ba897685eb6928f80374a480`,
sha256 `7165479f91cbe5b33f9b188eadd9fee870258819c4aae6e3289a9c807c464d18`,
re-packed in Phase 5 from the final dist; embedded `viewer-dist/` byte-identical
to `apps/viewer/dist/` (`diff -rq` clean). Both are gitignored build outputs,
verified in this VM, not committed.
**Baseline:** GitHub lineage, HEAD `a6ad804` + the uncommitted Phase 2–4 working
tree. Git baseline in the manifest: `a6ad80423e821b877cd29ea8116d1c904c1448d6`.

## Final release decision: ENGINEERING_PROTOTYPE_ONLY

**The release is NOT approved.** The product remains an **engineering prototype**,
NOT_READY for clinical or diagnostic use, and NOT approved for production release.
It may be used for: engineering evaluation, GPU-machine render testing with the
verification ZIP, and the user's own Windows-installer build from the final source.
It must NOT be used for: diagnosis, clinical decision-making, patient care, or
production deployment to radiology centres.

**Decision basis (binding constraints):**
- Gate H FAIL (structural — no intended use, no ISO 14971 file, no IEC 62304 lifecycle,
  no IEC 62366-1 usability validation, no clinical validation, no regulatory
  authorisation). Gate H is not self-approvable by an AI agent.
- B-16 Windows installer: built on the user's Windows host and recorded by hash
  only (sha256 `e60f7e8a96036d0c14f75780d63dad55565db1a4a7fd99ed2cff3aedac218b47`,
  124,125,634 bytes in the updated manifest) — the artifact is NOT IN REPO and
  NOT VERIFIED from this VM. B-16 is NOT closed by Phase 5.
- OSV vulnerability disposition: CLOSED in Phase 5 (viewer 0/261, desktop 0/266
  after justified npm overrides + full packaging re-validation; see
  `VIARA/validation/security/README.md`). This constraint no longer blocks.
- Code signing BLOCKED (no certificate).
- Live PACS / real backend gateway / real portal launch NOT_VERIFIED; GPU-machine
  render NOT_VERIFIED; real clinical series NOT_VERIFIED.
- Gates: 2 PASS, 5 CONDITIONAL, 1 FAIL (see below).

**What would change the decision:** all six blockers in `FINAL_RELEASE_BLOCKERS.md`
(BL-01…BL-06) closed with human-qualified evidence where the blocker requires it —
in particular a Windows installer built and tested on a Windows machine (and its
artifact verified, not just its hash), a code-signing certificate, a live launch
against the real VIARA backend with a real study, and the Gate H work (intended use,
risk-management file, lifecycle, usability validation, clinical validation,
regulatory authorisation).

## Finding counts — reconciled (Phase 5 merge)

### Audit findings (69 rows, `audit/MASTER_FINDINGS_REGISTER.csv` == `audit/REMEDIATION_REGISTER.csv`)

The RB-D C-1 divergence (MASTER 59 rows OPEN vs REMEDIATION IMPLEMENTED) is
CLOSED by the Phase 5 merge (`completion/phase5/merge-registers.py`,
mapping in `completion/phase5/registers-mapping.md`): the two registers now
agree on all six `Current *` columns for all 69 rows. Baseline snapshot columns
are preserved under renamed headers (`Baseline Implementation status` /
`Baseline Final status`, still OPEN everywhere).

| Verdict (`Current Verification`) | Rows |
|---|---:|
| FIXED_AND_VERIFIED | 64 |
| FIXED_AND_VERIFIED_FOR_WINDOWS_ENV_BOUNDARY_LINUX (B-16/Windows) | 1 |
| VERIFIED_CLEAN_VIEWER_DEV_ONLY_DESKTOP (A6-06, pre-override; now 0/266 post-override) | 1 |
| MITIGATED_IMPROVED (A1-02, `App.tsx` god component accepted with limitation) | 1 |
| PARTIAL_QUOTA_NOT_INJECTABLE (A3-11, storage-exhaustion NOT_VERIFIED) | 1 |
| PARTIAL_BLOCKED_NO_SIGNING_CERT (A6-04, signing BLOCKED) | 1 |
| **Total** | **69** |

All 5 P1s verified fixed (A2-01, A2-02, A3-01, A5-01, A5-02). The 2 PARTIALs:
A3-11 (storage-exhaustion NOT_VERIFIED), A6-04 (signing BLOCKED; checksums done).
The 1 accepted limitation: A1-02 (`App.tsx` 4,459 lines after the Phase 2 shell
split + Phase 4 work — down from 4,717, target ≤3,900 NOT reached, T12 FAIL).
A4-15 (preferences) and A4-18 (viewport area) are FIXED_AND_VERIFIED in the
completion cycle; Phase 4 re-measured the redesigned UI (63 px chrome/slot,
717 px 1×1 canvas @1400×900) with marginal misses on T1/T3/T4/T5/T6 — recorded
in the redesign report, not re-opened as findings. A5-06 (heap residual) is
FIXED_AND_VERIFIED: the Phase 3 leak fix holds (30-min soak +0.0061 MB/loop).

### Prior findings (65 rows, `audit/PRIOR_FINDINGS_STATUS.csv`)

| Verdict (`Current Verification`) | Rows |
|---|---:|
| FIXED_AND_VERIFIED (re-probed in Phase 22, plus PERF-006 ×2 fixed in Phase 3) | 29 |
| CONFIRMED-FIXED (carried from prior verification; NOT re-probed in Phase 22) | 32 |
| PARTIAL (SEC-06 ×3, CSP in a running server NOT_VERIFIED) | 3 |
| REOPENED (B-16 ×2 — Windows installer hash-only, artifact not verified here) | 2 |
| NOT REPRODUCIBLE (V3-02) | 1 |

## Quality gates

2 PASS (B DICOM/geometry/measurements, C Rendering/MPR), 5 CONDITIONAL (A requirements,
D PACS integration, E security, F performance, G installation/delivery), 1 FAIL
(H clinical/regulatory). Gate 4 (design/redesign, Phase 4 T1–T15) is CONDITIONAL —
see the table below. Full Phase 22 gate evidence: `audit/FINAL_QUALITY_GATES.md`
(Phase 22 numbers; the Phase 5 state is this report).

### Phase 4 redesign targets T1–T15 (Gate 4 CONDITIONAL)

| # | Target | Measured after | Verdict |
|---|---|---|---|
| T1 | Header ≤ 40 px | 40 px @1280/1366; 41 px @≥1400 | FAIL (marginal, 1 px) |
| T2 | Toolbar 44–56 px, single row, no wrap | 45–47 px, single row, no overflow | PASS |
| T3 | Loaded-viewport chrome ≤ 54 px/slot | 63 px/slot (26 + 37) | FAIL (9 px over; real improvement 100→63) |
| T4 | 1×1 canvas height @1400×900 ≥ 724 px | 717 px (+39) | FAIL (marginal, 7 px) |
| T5 | 1×1 utilization @1400×900 ≥ 49 %win / ≥ 85 %center | 48.94 %win / 85.28 %center | FAIL (marginal — window leg 0.06 pp short) |
| T6 | 2×2 canvas height @1400×900 ≥ 332 px | 324.5 px (+38) | FAIL (marginal, 7.5 px) |
| T7 | WW/WL preset apply in 2 clicks | 3 clicks (structure verified, preset applies) | FAIL |
| T8 | Patient viewport @1280×720 ≥ 380 px, no page scroll | 380 px; toolbar bottom 708.2 | PASS |
| T9 | Patient toolbar @1280×720 ≤ 130 px | 104 px | PASS (390×844 still 462 px — disclosed mobile limitation) |
| T10 | Patient header Import/Close hidden | hidden | PASS |
| T11 | Scale-bar / status-pill collision gone | no overlap at any resolution | PASS |
| T12 | App.tsx ≤ 3,900 lines | 4,459 lines | FAIL |
| T13 | CPR distance, two-click calibrated | 5/5 headless PASS (10.18 / 3.61 mm vs 10.00 / 4.00 ±1.0) | PASS |
| T14 | Full non-diagnostic notice in Patient Viewer (AR+EN) | visible banner + badge tooltip; RB-A2 dead-string finding closed | PASS |
| T15 | No regressions | tsc 0; Vitest 835/835; mount gate PASS; harnesses 370/370 | PASS |

The five marginal FAILs (T1, T3, T4, T5, T6) share one cause: the redesign
delivered most of the planned chrome reduction but fell ~7–9 px short per slot.
Closing them needs a further CSS pass (slot label 26 → ~20 px, bottom strip
37 → ~28 px, header 41 → 38 px) — a follow-up decision, not a verification fix.
The targets were NOT re-defined to match the measurements.

## Scorecard headline

Overall **94.2** (Phase 22; baseline 0 — all 69 findings were OPEN at audit
baseline). A2 DICOM engine **100.0** · A3 **95.8** · A5 **95.5** · A6 **95.5** ·
A4 **95.2** · A1 **70.0** (weakest — god component not closed, evidence register
stale at that time). The score was NOT re-computed in Phases 2–5; the
capabilities (Phase 3), redesign (Phase 4), and integration/packaging/delivery
(Phase 5) work is recorded in `completion/phase3/capabilities-report.md`,
`completion/phase4/redesign-report.md`, and `completion/phase5/delivery-report.md`,
not folded into a new score. Full Phase 22 rubric: `audit/FINAL_QUALITY_SCORECARD.md`.

## Work completed since Phase 22

| Phase | Scope | Result | Dist after |
|---|---|---|---|
| Completion cycle (GitHub `c2c6c5f`) | Multiframe, DICOMDIR, oblique/CPR, SEG export, i18n, STOW-RS, gated capabilities, security upgrades (adm-zip/fflate/uuid/vite/vitest) | Vitest 723/723; Windows installer built on a Windows host (hash recorded); OSV viewer 0/261 | `index-DPA8G3Ny.js` / `index-Bk8yKaDq.js` |
| RB-A2 delta re-baseline (`a6ad804`) | Brand palette, logo.png, Windows icon; tabbed inspector | Build/tests reproduce; brand verified; harness staleness documented; `nonDiagnosticBanner` dead string found (HIGH, pre-existing) | `index-Bk8yKaDq.js` (sha256 `7d5942f9…`) |
| Phase 2 (App.tsx modularization) | Shell extraction (6 modules) | `App.tsx` 4,515 → 4,437 lines; tests green | — |
| Phase 3 (capabilities) | D-01 RWVM tag, D-02/D-03 LUT split + Deflated, RB-B-03/04/05/07/08/09/10/11/12, leak P1, per-frame metadata, surface validation, MPR-plane measurement | Vitest 825/825; leak soak +0.0061 MB/loop; SEG pydicom round-trip exact | `index-BECxMu_r.js` |
| Phase 4 (redesign + preferences + Patient Viewer) | Chrome reduction, resizable panels, shell split, mouse bindings, localization, patient improvements, CPR distance, harness modernization | Vitest 835/835; harnesses 370/370; T1–T15 table above (8 PASS, 7 FAIL) | `index-CdvEGHc6.js` (md5 `7231b5c0…`) |
| Phase 5 (this report) | Mock DICOMweb integration, desktop OSV overrides, Linux re-pack, delivery tree | Integration 20 PASS / 2 NOT IMPLEMENTED; OSV 0/0; AppImage re-packed + verified; registers merged (divergence 59 → 0); delivery tree complete | `index-CdvEGHc6.js` (unchanged, rebuilt byte-identical) |

## Deliverable files (Phase 5)

- Delivery tree: `VIARA/` — `FINAL_ACCEPTANCE_REPORT.md` (this file),
  `RELEASE_BLOCKERS.md`, `KNOWN_LIMITATIONS.md`, `release-manifest.json`,
  `SHA256SUMS` (in-repo entries verify with `sha256sum -c`; external artifacts
  in a separate marked section), `builds/web/` (final dist copy),
  `builds/linux/` (AppImage + README), `documentation/` (viewer README,
  desktop README, DICOM conformance statement),
  `validation/` (datasets + `SHA256SUMS`, automated-tests, test-results,
  numerical-results, performance, security, screenshots, registers).
- Registers: `audit/*.csv` (7 files, merged — see `completion/phase5/registers-mapping.md`),
  byte-identical copies in `VIARA/validation/registers/`.
- Phase 5 evidence: `completion/phase5/delivery-report.md`,
  `completion/phase5/probes/integration-probe.mjs`,
  `completion/phase5/logs/` (build, Vitest, harness, packaging, OSV logs),
  `completion/phase5/osv-scan-results.json` (0 hits) +
  `osv-scan-pre-override.json` (19 hits).
- Desktop: `apps/desktop/release/VIARA Desktop Workstation-0.1.0.AppImage`
  (128,761,832 bytes, md5 `3cf57e84ba897685eb6928f80374a480` — re-packed from
  the final dist, extraction-verified). The Windows installer is hash-only
  (see BL-02); `viara-desktop-0.1.0-x64.nsis.7z` is the NSIS intermediate,
  not an installer.
- Handover updated: `docs/delivery/upgrade-rollback.md` §4 (Phase 5 re-execution).

## What was verified (Phase 5, final dist)

- `npx tsc -b`: **0 errors**. Vitest: **52 files / 835 tests PASS**.
  `npm run build:verified`: mount gate **PASS** (phantom imported, frame 1 → 3,
  prefetch settled, 0 page errors); rebuild byte-identical to the Phase 4 dist.
- Headless harnesses re-run in Phase 5: modes-check **25/25**,
  milestone-f-check **37/37**, remediation-check **26/26** (all PASS).
  Phase 4 final sweep (same dist): **370/370** across 11 harnesses.
- Python validators (Phase 5 re-run): geometry **47/47**, volume **36/36**,
  large-series **15/15**, comparison **10/10**.
- Mock DICOMweb integration (Phase 5 probe, `completion/phase5/logs/integration-probe.json`):
  QIDO-RS study/series/instance search PASS; WADO-RS instance + frame retrieve
  byte-identical to the source files PASS; scoped launch (no/wrong/expired token
  → 401, out-of-scope → 403, bare browse → empty list) PASS; renewal
  (`POST /viewer-renew` → renewed token authorises QIDO) PASS; STOW-RS POST
  returns 200 but the mock discards the body — stored instances NOT retrievable
  (**NOT IMPLEMENTED**); mock QIDO carries no IssuerOfPatientID — B-13 proven at
  app level (sync.ts `canCompare` + milestone-f-check 37/37 + fixtures carrying
  `VIARA-HOSP-A`), not over the mock wire (**NOT IMPLEMENTED** in the mock).
- Native DIMSE (C-ECHO/C-FIND/C-MOVE/C-GET/C-STORE): no such capability exists
  in the tree (grep over `apps/viewer/src` + `apps/desktop/src`); the boundary
  is stated in code (`DIMSE_ARCHITECTURAL_BOUNDARY`, `dicomweb.ts`) and the
  conformance statement. DICOMweb-only by design.
- Workstation independence: verified by code inspection — the viewer talks to
  VIARA only through defined launch/auth contracts (launch token + DICOMweb
  gateway); no direct RIS database access, no shared-code coupling with
  `references/VIARA-RCMS/` (never run, built, or imported).
- Desktop packaging (Phase 5, after the OSV overrides): `pack:linux` exit 0,
  `dist:linux` exit 0, AppImage smoke exit 0 (mounted, 0 page errors, IPC abuse
  probes all rejected, navigation probes denied), IPC **15/15**, navigation
  **7/7**, desktop mount PASS, upgrade 0.1.0 → 0.1.1 → 0.1.0 PASS with
  preferences preserved, uninstall (delete the AppImage) leaves
  `~/.config/viara-desktop/preferences.json` intact.
- Security (Phase 5): OSV viewer **0/261**, desktop **0/266** — **0 hits total**
  after npm overrides (`minimatch@11.0.8`, `tar@8.0.2`) + full packaging
  re-validation. Pre-override the desktop had 19 hits (16 new tar advisories
  appeared in OSV in one day); the call sites were re-probed from the installed
  `node_modules/` before deciding.
- Numerical headline values (re-confirmed): distance **50.0 mm**, angle **90.0°**,
  ROI **100/50/−1024 HU**, MIP **100** / MinIP **−1024** / AvgIP **−40.5 HU**,
  CPR distance 10.18 / 3.61 mm, MPR distance 19.05 mm, sphere mesh volume
  0.47% error, leak soak +0.0061 MB/loop. Full tables:
  `VIARA/validation/numerical-results/README.md`.

## NOT verified / NOT done (stated plainly)

- No live-server work of any kind: deployment on viara.tailcdb840.ts.net is PAUSED
  by the user (2026-12-01 13:05 EET). No files were changed on the server at any
  point; no SSH writes; no production changes. Read-only probes done before
  (gateway 401, viewer-session 403 CSRF) were cited, not re-run against production.
- No VIARA-RCMS code was run, built, installed, tested, or imported — plain file
  reading only (and not needed in Phase 5).
- No patient data anywhere. Synthetic datasets only.
- NOT_VERIFIED: GPU-machine render; live PACS / real backend gateway / real portal
  launch; Docker deployment run; CSP enforcement in a running server; memory at
  scale; real clinical series; Windows installer artifact (hash only) and
  Windows/macOS upgrade/rollback end to end; native file dialogs on a real machine;
  desktop DICOM import via the native file dialog in the packaged app (viewer-level
  import is verified by the mount gate + IPC 15/15; the dialog click itself needs
  a human); WebGL context loss at runtime (synthetic only); workflows B (MRI) and
  C (X-ray) — no datasets exist; storage-exhaustion / interrupted-save (A3-11);
  3840×2160 2×2 backing-store observation; patient mobile toolbar 390×844 (462 px,
  below the fold — viewport itself visible); CPR Dijkstra fallback headless leg
  (unit-forced only); STOW-RS persistence against a real PACS (mock discards);
  STOW-RS has no UI entry point in the app (client library only).
- File associations: the AppImage declares NO `MimeType=` entry and the shell
  handles no file argument — `.dcm` files open from inside the app only.
- The D-transient (bundler emits a bad build ~1 in 5) did not recur in Phases 2–5,
  but the standing rule remains: always mount-check the exact dist before shipping.
- This verification was performed by agent sessions, not by organizationally
  independent humans and not by qualified clinical reviewers. That is a limitation
  of the verification itself and is disclosed here, not hidden.

## Exact commands to reproduce the key verifications

```bash
cd ~/workspace/VIARA-Imaging-Workstation-github
md5sum apps/viewer/dist/assets/index-CdvEGHc6.js
# expect 7231b5c063e260d9b8057a8dadb8d4ec
cd apps/viewer && npx tsc -b && npm test   # expect 0 errors; 835/835, 52 files
cd ~/workspace/VIARA-Imaging-Workstation-github
datasets/.venv/bin/python datasets/validate_geometry.py    # expect 47/47
datasets/.venv/bin/python datasets/validate_volume.py      # expect 36/36
datasets/.venv/bin/python datasets/validate_large_series.py # expect 15/15
datasets/.venv/bin/python datasets/validate_comparison.py  # expect 10/10
# Headless checks (each under its own flock; never nest flock):
TMPDIR=~/workspace/.verify-tmp/phase5 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/modes-check.mjs            # 25/25
TMPDIR=~/workspace/.verify-tmp/phase5 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/milestone-f-check.mjs      # 37/37
TMPDIR=~/workspace/.verify-tmp/phase5 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/remediation-check.mjs      # 26/26
# Integration probe (no browser):
node completion/phase5/probes/integration-probe.mjs   # 20 PASS, 2 NOT IMPLEMENTED
# OSV scan:
node completion/phase5/osv-scan-phase5.mjs            # viewer 0/261, desktop 0/266
# Delivery tree:
cd VIARA && sha256sum -c SHA256SUMS                   # in-repo entries all OK
cd ../VIARA/validation/datasets && sha256sum -c SHA256SUMS  # 767 entries OK
# Desktop pack (from the final dist):
cd ../../apps/desktop && npm run dist:linux           # AppImage in release/
# AppImage smoke (headless, Xvfb):
TMPDIR=~/workspace/.verify-tmp/phase5 VIARA_DESKTOP_SMOKE_TEST=1 ELECTRON_DISABLE_SANDBOX=1 xvfb-run -a \
  ./release/"VIARA Desktop Workstation-0.1.0.AppImage" --appimage-extract-and-run  # exit 0, mounted:true
```

## Coordinator's closing note

The Phase 5 rewrite closes the reconciliation gap the completion cycle left
open: the registers now agree (59-row divergence → 0), the acceptance body
names one final dist instead of two, the OSV disposition is closed by evidence
rather than by a waiver (0 hits after justified overrides and a full packaging
re-validation), and the Linux AppImage is re-packed from the final dist in this
VM and verified end to end. What has not changed is the decision: this is still
an engineering prototype, not a releasable medical product — because of Gate H,
the unverified Windows installer artifact, the missing signature, and everything
that still needs a live server, a GPU machine, and real clinical data. Nothing
in this report upgrades that status.
