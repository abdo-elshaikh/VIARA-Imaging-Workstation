# FINAL PRODUCT ACCEPTANCE REPORT — VIARA Imaging Workstation (v0.2.0 P6 update)

## v0.2.1 addendum — qualification candidate (2026-12-03)

This addendum is the current-candidate record. The v0.2.0 P6 body below is
preserved as history; where the two disagree, this addendum governs.

- **Candidate branch:** `qualification/v0.2.1-roi`. **Product commit:**
  `f1193697ca7429da1c9fb877130734387e9c91e0` (merge `df01a6a54d9901b3a109929ed038df15a1fb9daa`
  of Phase 1 prep `9e4fcb8` + ROI-guard candidate `61628343e9a76bf7e0119369e3bccfea957e52e1`,
  plus the test-only canvas-pixels patch). **Docs commit:**
  `cae30158a382d0764d889d708dbf834d85d4c3ab` (manifest refresh only — no product,
  test, or workflow code changed). GitHub `main` is still at `02f46fa`; this
  candidate has not been merged to `main`.
- **Qualified dist:** `apps/viewer/dist/assets/index-CXUqWbG6.js`, 5,090,224 bytes,
  md5 `9c339513f5b11277a496d36d1b7304dc`,
  sha256 `f302401d1653ce09d422bcca469b3d5df7ea538b989db5657d01b2891e662ea4`;
  CSS `index-CFVKzOvY.css`, 41,511 bytes, md5 `fe988bdbb7b3c1e6f44b4001bcdeae0a`.
  Fresh local rebuild from `f119369` is byte-identical (deterministic build).
- **Verification on the candidate (all fresh):** Vitest **904/904** (57 files);
  headless harnesses **405/405** (C 33, E 34, F 37, flip-rotate 35, phase2 34,
  wave2 64, wave4 59, modes 25, remediation 26, cache-eviction 7,
  v021-browser 20, v021-visual-DPR 15, import-integrity 16) + D-probe 19/19;
  Python validators **120/120**; TypeScript 0 errors; `build:verified` + mount
  gate PASS. GitHub Actions on `f119369`: CI run 47038669558, build-verify
  run 47038707993, browser regression runs 47037342453 and 47038746087 (two
  consecutive successes), security scan run 47038781697 — all `success`.
  OSV **0/269 + 0/266** (CI security scan 47038781697; the manifest records
  268/265 — denominator differs by 1 per scope, see BL-03; the 0-hit
  conclusion is identical). Design probe 37/37
  carried from v0.2.0 (no design change since).
- **Packages (CI-built from `f119369`, not natively qualified):** Windows
  installer sha256 `c8cb4f093499e7d61bf778b92368c4f5e70bc49e532abadd38d69e01fa5c39f3`,
  124,308,146 bytes, run 47109386770; blockmap sha256
  `7159e548f31388088b707510bd04b8f6b5c52f2c1294aad07beaa71af932e734`; Linux
  AppImage sha256 `86767041b8fadd0b578a4dd11b7bae9242b9aafd1f312c9962b2492ae3ec375c`,
  128,473,208 bytes, run 47109638473. Both exist as CI run artifacts only;
  neither has been installed or run on a real Windows/Linux desktop.
- **Provenance:** release-provenance run 47114256666 `success` on `f119369`
  (attested the f119369 manifest). It does NOT cover the `cae3015` manifest;
  re-attestation on `cae3015` is pending (watch armed).
- **Decision unchanged: ENGINEERING_PROTOTYPE_ONLY, Gate H FAIL.** The
  candidate is not approved for clinical/diagnostic use or production release.
  Native qualification is BLOCKED — see `RELEASE_BLOCKERS.md` (BL-02 and the
  Native qualification subsection): clean-desktop Windows install,
  ordinary-user use, native dialogs, upgrade/rollback, settings + measurements
  persist, uninstall/reinstall, screenshots + run logs; real X11/Wayland
  desktop AppImage run; real CT/MRI/X-ray visual review + human-factors
  validation. Permanent barriers: unsigned package; no
  clinical/regulatory/PACS/GPU validation; no publishing or draft update until
  native qualification is complete or documented as BLOCKED.

### Current-candidate reproduction commands

```bash
md5sum apps/viewer/dist/assets/index-CXUqWbG6.js
# expect 9c339513f5b11277a496d36d1b7304dc
cd apps/viewer && npx tsc -b --force && npm test   # expect 0 errors; 904/904, 57 files
# Headless sweep on the candidate dist: expect 405/405 + 120/120 Python
# (see completion/v021-phase1/MERGE-REPORT.md for the harness list)
node audit/remediation/osv-scan.mjs            # viewer 0/269, desktop 0/266
cd VIARA && sha256sum -c SHA256SUMS                   # in-repo entries all OK
cd ../VIARA/validation && sha256sum -c V021_SHA256SUMS  # 60 OK, 2 absent gitignored installer files
```

The v0.2.0 "Exact commands" block near the end of this file is the v0.2.0
record (dist `index-C4je0Y11.js`, 873/873, 370/370, 108/108) — do not use it
as the current-candidate commands.

**Date:** 2026-12-02 (v0.2.0 P6). **Updated by:** P6 release-reconciliation agent
(did not build this code and did not write the GitHub commits). This update
supersedes the Phase 5 header figures: the final dist, the AppImage, the
verification numbers, the finding counts (69 → 74 rows), and the T1–T15 table
are now the v0.2.0 RC values. The Phase 5 body is preserved below except where
a v0.2.0 note says otherwise; the Phase 22 body is preserved in git history
(`audit/FINAL_PRODUCT_ACCEPTANCE_REPORT.md` at `b4f5cfb` and earlier).
**Verification is by independent agent sessions, not organizationally
independent humans.**
**Final dist (v0.2.0 qualified, re-baselined 2026-12-02):** `apps/viewer/dist/assets/index-C4je0Y11.js`,
md5 `793c4030019f3d0aeed9575e0f18b67a`,
sha256 `b88f7e54819e2f13c880718e0da3076b1222e89502ab91c620c59b831ee1eed2`;
CSS `index-CWaZgos5.css`, md5 `35d056e07db8ec5f7ec8d498a3cfcc7c`.
Rebuilt by the re-baseline pass (`npm run build:verified`, mount gate PASS) from the
tree re-based onto remote HEAD `b4afde57`; the JS differs from the P6 dist
`index-Cd98pKR2.js` only by the V4-v020-01 status-line fix (two
`setPersistenceStatus(null)` calls in the close handlers, App.tsx); the CSS is
byte-identical to P6.
**AppImage (v0.2.0):** `apps/desktop/release/VIARA Desktop Workstation-0.2.0.AppImage`,
128,926,219 bytes, md5 `6b2e69f57740dc299095fce2ebb36a0b`,
sha256 `c75434300bd655509c3aa31a8dcd34fd3fbd4d75a8a6cd131e0e6a861f93e153`,
re-packed in the re-baseline pass from the new qualified dist; embedded `viewer-dist/` byte-identical
to `apps/viewer/dist/` (`diff -rq` clean). The v0.1.0 AppImage
(128,761,832 bytes, md5 `3cf57e84ba897685eb6928f80374a480`) is retained
unchanged as the upgrade/rollback reference. Both are gitignored build outputs,
verified in this VM, not committed.
**Baseline:** GitHub lineage, base commit `c0e005b`
(`c0e005bd4a6776467d3b83da057febef6fa2514b`) + the uncommitted v0.2.0 working
tree (P1–P5, lockfile fix, Wave 2 design pass, closing fix). Local git HEAD in
this clone is `a6ad804`; the `c0e005b` commit object is not present in this
local clone, and remote HEAD observed 2026-12-02 ~14:34 UTC is
`b4afde57ab2e23f48b9a1685efdf77905f7036ed` (newer user pushes not fetched here)
— see the manifest for the full honest identification.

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
- B-16 Windows installer: the v0.1.0 installer is built on the user's Windows
  host and recorded by hash only (sha256 `985a4ad89df7eb9ba19c9772dd0e30b4ded7f92d6fd2f62a479fa2715c23ec65`,
  124,139,168 bytes) — the artifact is NOT IN REPO; it was smoke/IPC/nav-tested
  on the Windows host (exit 0, 15/15, 7/7) and uploaded as a GitHub Release v0.1.0
  asset (asset entry not independently confirmed here). v0.1.0 B-16 is
  closed by the user's own evidence. The v0.2.0 installer is built and verified
  natively on the Windows host (`VIARA Desktop Workstation-0.2.0-setup.exe`,
  124,162,792 bytes, sha256 `a7260024ffb25443de9ef8beb5b9c1b740733ef4bbc7edda3ca87c9f5e75d161`,
  blockmap sha256 `7efac1e84450678d4ec5f009450e4361a6793a27d3168d8ef3b0631e9af5deb0`;
  `VIARA_DESKTOP_SMOKE_TEST=1` exit 0, IPC 15/15, navigation policy 7/7; viewer
  `55/55` files / `873/873` tests passed; packages gitignored binary locally under
  `VIARA/builds/windows/`).
- OSV vulnerability disposition: CLOSED in Phase 5 and re-confirmed in P6
  (fresh scan 2026-12-02T14:21:35Z: viewer 0/269, desktop 0/266 — 0 hits
  total; see `VIARA/validation/security/README.md`). This constraint no longer
  blocks.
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

### Audit findings (74 rows, `audit/MASTER_FINDINGS_REGISTER.csv` == `audit/REMEDIATION_REGISTER.csv`)

The RB-D C-1 divergence (MASTER 59 rows OPEN vs REMEDIATION IMPLEMENTED) is
CLOSED by the Phase 5 merge (`completion/phase5/merge-registers.py`,
mapping in `completion/phase5/registers-mapping.md`): the two registers now
agree on all six `Current *` columns. P6 added the five v0.2.0 findings
(P5-B1, P4-D1, DES-REG-01, DES-REG-02, W4-14) identically to both registers
(`completion/v020/p6/reconcile-registers-p6.py`; divergence 0 on 74 rows).
Baseline snapshot columns are preserved under renamed headers
(`Baseline Implementation status` / `Baseline Final status`, still OPEN everywhere).

| Verdict (`Current Verification`) | Rows |
|---|---:|
| FIXED_AND_VERIFIED | 69 |
| FIXED_AND_VERIFIED_FOR_WINDOWS_ENV_BOUNDARY_LINUX (B-16/Windows) | 1 |
| VERIFIED_CLEAN_VIEWER_DEV_ONLY_DESKTOP (A6-06, pre-override; now 0/266 post-override) | 1 |
| MITIGATED_IMPROVED (A1-02, `App.tsx` god component accepted with limitation) | 1 |
| PARTIAL_QUOTA_NOT_INJECTABLE (A3-11, storage-exhaustion NOT_VERIFIED) | 1 |
| PARTIAL_BLOCKED_NO_SIGNING_CERT (A6-04, signing BLOCKED) | 1 |
| **Total** | **74** |

All 5 P1s verified fixed (A2-01, A2-02, A3-01, A5-01, A5-02). The 2 PARTIALs:
A3-11 (storage-exhaustion NOT_VERIFIED), A6-04 (signing BLOCKED; checksums done).
The 1 accepted limitation: A1-02 (`App.tsx` — v0.2.0 P3 reduced it 4,459 →
3,861 lines, verified by `wc -l` in P6, so the T12 ≤ 3,900 target is now met;
the register verdict stays MITIGATED_IMPROVED pending a re-verdict, not
silently upgraded).
A4-15 (preferences) and A4-18 (viewport area) are FIXED_AND_VERIFIED in the
completion cycle; the v0.2.0 P2 redesign closed the remaining marginal misses
(T1, T3, T4, T5, T6, T7 — see the Gate 4 table below). A5-06 (heap residual) is
FIXED_AND_VERIFIED: the Phase 3 leak fix holds (P3 30-min soak +0.0063 MB/loop
on the v0.2.0 lineage dist; P6 did not re-run the soak).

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
(H clinical/regulatory). Gate 4 (design/redesign, Phase 4 T1–T15) was CONDITIONAL
in Phase 5; in v0.2.0 **all 15 targets PASS** (P2 fresh measurements at all 7
resolutions + P3 T12 + P6 design-probe re-run 37/37 on the qualified dist) —
Gate 4 is PASS for this RC. The A–H gate line above is unchanged: Gate H is
still FAIL and the release decision is unchanged. Full Phase 22 gate evidence:
`audit/FINAL_QUALITY_GATES.md` (Phase 22 numbers; the Phase 5 state is this report).

### Phase 4 redesign targets T1–T15 (Gate 4 — v0.2.0: 15/15 PASS)

| # | Target | Measured (v0.2.0, P2/P3) | Verdict |
|---|---|---|---|
| T1 | Header ≤ 40 px | 38 px at all 7 resolutions | PASS |
| T2 | Toolbar 44–56 px, single row, no wrap | 45–47 px, single row, no overflow | PASS |
| T3 | Loaded-viewport chrome ≤ 54 px/slot | 49 px/slot (21 + 28) | PASS |
| T4 | 1×1 canvas height @1400×900 ≥ 724 px | 734 px | PASS |
| T5 | 1×1 utilization @1400×900 ≥ 49 %win / ≥ 85 %center | 50.10 %win | PASS |
| T6 | 2×2 canvas height @1400×900 ≥ 332 px | 340 px | PASS |
| T7 | WW/WL preset apply in 2 clicks | 2 clicks (toggle + preset button) | PASS |
| T8 | Patient viewport @1280×720 ≥ 380 px, no page scroll | 380 px; toolbar bottom 708.2 | PASS |
| T9 | Patient toolbar @1280×720 ≤ 130 px | 104 px | PASS (390×844 toolbar redesigned: 217.8 px, slice slider bottom 841.5 ≤ 844) |
| T10 | Patient header Import/Close hidden | hidden | PASS |
| T11 | Scale-bar / status-pill collision gone | no overlap at any resolution | PASS |
| T12 | App.tsx ≤ 3,900 lines | 3,861 lines (P6 `wc -l`) | PASS |
| T13 | CPR distance, two-click calibrated | 5/5 headless PASS (10.18 / 3.61 mm vs 10.00 / 4.00 ±1.0) | PASS |
| T14 | Full non-diagnostic notice in Patient Viewer (AR+EN) | visible banner + badge tooltip; RB-A2 dead-string finding closed | PASS |
| T15 | No regressions | tsc 0; Vitest 873/873; mount gate PASS; harnesses 370/370 | PASS |

The five marginal FAILs from Phase 4 (T1, T3, T4, T5, T6) plus T7 and T12 are
closed in v0.2.0 by real chrome reduction (P2: explicit `line-height` on the
topbar/slot-label/bottombar rules — the overage shared one root cause, a
`line-height: normal` resolving to ~2.1× font size in this VM's font-fallback
stack) and the P3 App.tsx decomposition (4,459 → 3,861 lines). The targets were
NOT re-defined to match the measurements. The closing fix (mobile patient
series-select truncation) was verified separately (design probe 37/37, T1–T7
no failures) and is included in the qualified dist.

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
| Phase 4 (redesign + preferences + Patient Viewer) | Chrome reduction, resizable panels, shell split, mouse bindings, localization, patient improvements, CPR distance, harness modernization | Vitest 835/835; harnesses 370/370; T1–T15 8 PASS / 7 FAIL at the time (all 15 PASS in v0.2.0 — see the Gate 4 table above) | `index-CdvEGHc6.js` (md5 `7231b5c0…`) |
| Phase 5 | Mock DICOMweb integration, desktop OSV overrides, Linux re-pack, delivery tree | Integration 20 PASS / 2 NOT IMPLEMENTED; OSV 0/0; AppImage re-packed + verified; registers merged (divergence 59 → 0); delivery tree complete | `index-CdvEGHc6.js` (unchanged, rebuilt byte-identical) |
| v0.2.0 P1–P5 + design pass + closing fix + re-baseline (this update) | Medical-image correctness (Modality LUT, LUT range, pixel padding, Deflated hardening), UI/UX redesign (T1–T15 all PASS), architecture (App.tsx 3,861 lines, P4-D1 viewport-crash fix, VOI-aware PNG export), STOW-RS mock persistence + UI, CI workflows (not yet run), Wave 2 Figma design + brand palette, mobile patient series-select closing fix; re-baseline onto `b4afde57` (user's v0.1.0 installer update), V3-01 wording fix, V4-v020-01 stale-status fix | Vitest 873/873 (55 files); harnesses 370/370; Python 108/108; OSV viewer 0/269, desktop 0/266; design probe 37/37; registers 74 rows, divergence 0; AppImage 0.2.0 re-packed + re-verified; Windows installer 0.2.0 PENDING-ARTIFACT | `index-C4je0Y11.js` (md5 `793c4030…`) |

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
  byte-identical copies in `VIARA/validation/registers/` (P6 re-synced the
  `audit/` copies from the reconciled `VIARA/` copies after the v0.2.0
  additions; divergence 0 on both sets, 74 rows).
- P6 evidence: `completion/v020/p6/release-report.md`,
  `completion/v020/p6/measurements/` (build:verified, tsc, Vitest, sweep,
  design-probe, desktop IPC/nav/mount/smoke/upgrade logs),
  `completion/v020/p6/reconcile-registers-p6.py`,
  `completion/v020/p6/rebuild-delivery-tree-p6.sh`,
  `completion/v020/p6/regenerate-sha256sums-p6.sh`,
  `completion/v020/p6/windows-build-instructions.md`,
  `completion/v020/p6/RELEASE_NOTES_v0.2.0.md`.
  Phase 5 evidence: `completion/phase5/delivery-report.md`,
  `completion/phase5/probes/integration-probe.mjs`,
  `completion/phase5/logs/` (build, Vitest, harness, packaging, OSV logs),
  `completion/phase5/osv-scan-results.json` (0 hits) +
  `osv-scan-pre-override.json` (19 hits).
- Desktop: `apps/desktop/release/VIARA Desktop Workstation-0.2.0.AppImage`
  (128,926,219 bytes, md5 `6b2e69f57740dc299095fce2ebb36a0b` — re-packed in the
  re-baseline pass from the new qualified dist, extraction-verified). The v0.1.0 AppImage is retained
  in `VIARA/builds/linux/` unchanged. The Windows installer 0.2.0 is
  PENDING-ARTIFACT (see BL-02); the v0.1.0 installer is hash-only;
  `viara-desktop-0.1.0-x64.nsis.7z` is the NSIS intermediate,
  not an installer.
- Handover updated: `docs/delivery/upgrade-rollback.md` §4 (Phase 5 re-execution).

## What was verified (v0.2.0 P6 + re-baseline, qualified dist `index-C4je0Y11.js`)

- `npx tsc -b --force`: **0 errors**. Vitest: **55 files / 873 tests PASS**.
  `npm run build:verified`: mount gate **PASS** (phantom imported, frame 1 → 3,
  prefetch settled, 0 page errors); JS differs from the P6 dist only by the
  V4-v020-01 status-line fix (two `setPersistenceStatus(null)` calls in the
  close handlers); CSS byte-identical to P6. Full harness sweep **370/370**
  re-run on the new dist, plus the V4-v020-01 targeted probe **9/9** and the
  design probe **37/37** re-run on the new dist.
- Headless harnesses (P6 fresh sweep): **370/370** across 11 harnesses
  (modes 25/25, milestone-c 33/33, milestone-e 34/34, milestone-f 37/37,
  flip-rotate 35/35, phase2-remediation 34/34, wave2 64/64, remediation 26/26,
  cache-eviction 7/7, import-integrity 16/16, wave4 59/59).
- Design probe (P6 fresh re-run): **37/37 PASS**, 0 page errors.
- Python validators (P6 fresh re-run): geometry **47/47**, volume **36/36**,
  large-series **15/15**, comparison **10/10** (108/108).
- Mock DICOMweb integration (P4, v0.2.0): STOW-RS real persistence in the mock,
  STOW → QIDO → WADO byte-identical round-trip; 43 PASS / 1 NOT IMPLEMENTED /
  0 FAIL. P6 did not re-run the P4 probe; the P6 sweep covers the same dist.
- Native DIMSE (C-ECHO/C-FIND/C-MOVE/C-GET/C-STORE): no such capability exists
  in the tree (grep over `apps/viewer/src` + `apps/desktop/src`); the boundary
  is stated in code (`DIMSE_ARCHITECTURAL_BOUNDARY`, `dicomweb.ts`) and the
  conformance statement. DICOMweb-only by design.
- Workstation independence: verified by code inspection — the viewer talks to
  VIARA only through defined launch/auth contracts (launch token + DICOMweb
  gateway); no direct RIS database access, no shared-code coupling with
  `references/VIARA-RCMS/` (never run, built, or imported).
- Desktop packaging (P6, from the qualified dist): `dist:linux` exit 0,
  AppImage 0.2.0 smoke exit 0 (mounted, 0 page errors, IPC abuse
  probes all rejected, navigation probes denied), IPC **15/15**, navigation
  **7/7**, desktop mount PASS, typecheck 0 errors, upgrade 0.1.0 → 0.2.0 →
  0.1.0 PASS with preferences preserved, uninstall (delete the AppImage) leaves
  `~/.config/viara-desktop/preferences.json` intact.
- Security (P6 fresh scan 2026-12-02T14:21:35Z): OSV viewer **0/269**, desktop
  **0/266** — **0 hits total** after npm overrides (`minimatch@11.0.8`,
  `tar@8.0.2`) + full packaging re-validation. The desktop lockfile repaired
  state was re-verified (`npm ci --dry-run` passes; diff vs HEAD 17 insertions
  / 235 deletions — only the tar/minimatch version changes).
- Numerical headline values (re-confirmed): distance **50.0 mm**, angle **90.0°**,
  ROI **100/50/−1024 HU**, MIP **100** / MinIP **−1024** / AvgIP **−40.5 HU**,
  CPR distance 10.18 / 3.61 mm, MPR distance 19.05 mm, sphere mesh volume
  0.47% error, leak soak +0.0063 MB/loop (P3 re-run on the v0.2.0 lineage dist;
  P6 did not re-run the soak). Full tables:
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
  scale; real clinical series; Windows installer 0.2.0 artifact (PENDING-ARTIFACT)
  and Windows/macOS upgrade/rollback end to end; native file dialogs on a real machine;
  desktop DICOM import via the native file dialog in the packaged app (viewer-level
  import is verified by the mount gate + IPC 15/15; the dialog click itself needs
  a human); WebGL context loss at runtime (synthetic only); workflows B (MRI) and
  C (X-ray) — no datasets exist; storage-exhaustion / interrupted-save (A3-11);
  3840×2160 2×2 backing-store observation; patient mobile toolbar 390×844 — the
  toolbar itself is now 217.8 px with the slice slider bottom at 841.5 ≤ 844, but
  the restricted-note still sits below the fold (~988 px, reachable by scrolling)
  and testing was headless emulation only (390×844), no physical mobile device;
  CPR Dijkstra fallback headless leg (unit-forced only); STOW-RS persistence against
  a real PACS (mock persistence only).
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
md5sum apps/viewer/dist/assets/index-C4je0Y11.js
# expect 793c4030019f3d0aeed9575e0f18b67a
cd apps/viewer && npx tsc -b --force && npm test   # expect 0 errors; 873/873, 55 files
cd ~/workspace/VIARA-Imaging-Workstation-github
datasets/.venv/bin/python datasets/validate_geometry.py    # expect 47/47
datasets/.venv/bin/python datasets/validate_volume.py      # expect 36/36
datasets/.venv/bin/python datasets/validate_large_series.py # expect 15/15
datasets/.venv/bin/python datasets/validate_comparison.py  # expect 10/10
# Headless sweep (P6 runner; each harness under its own flock; never nest flock):
bash completion/v020/p6/run-sweep-p6.sh   # expect 370/370 + 108/108 Python
# Design probe:
TMPDIR=~/workspace/.verify-tmp flock -w 1800 ~/workspace/.verify-tmp/headless.lock node completion/v020/design/probes/design-probe.mjs   # 37/37
# OSV scan:
node audit/remediation/osv-scan.mjs            # viewer 0/269, desktop 0/266
# Delivery tree:
cd VIARA && sha256sum -c SHA256SUMS                   # in-repo entries all OK
cd ../VIARA/validation/datasets && sha256sum -c SHA256SUMS  # 784 entries OK
# Desktop pack (from the final dist):
cd ../../apps/desktop && npm run dist:linux           # AppImage in release/
# AppImage smoke (headless, Xvfb):
TMPDIR=~/workspace/.verify-tmp VIARA_DESKTOP_SMOKE_TEST=1 ELECTRON_DISABLE_SANDBOX=1 xvfb-run -a \
  ./release/"VIARA Desktop Workstation-0.2.0.AppImage" --appimage-extract-and-run  # exit 0, mounted:true
```

## Coordinator's closing note (P6)

The P6 update closes the v0.2.0 release reconciliation, and the re-baseline pass
(2026-12-02) re-based it onto remote HEAD `b4afde57` and rebuilt it: the qualified dist is
now `index-C4je0Y11.js` (JS differs from the P6 dist only by the V4-v020-01 status-line
fix; CSS byte-identical), the Linux AppImage 0.2.0 is re-packed from it (128,926,219 bytes,
md5 `6b2e69f5…`) and verified end to end (smoke, IPC, navigation, mount, upgrade
0.1.0 → 0.2.0 → 0.1.0, rollback, uninstall), the registers carry the five v0.2.0
findings with divergence 0 on 74 rows (and the `audit/` copies were re-synced to the
reconciled `VIARA/` copies), the OSV disposition is re-confirmed by a fresh scan
(0/269 + 0/266), and the delivery tree, manifest, and checksums describe the exact
v0.2.0 artifacts. The re-baseline also resolved the remote-HEAD caveat: the tree is now
based on `b4afde57` (the user's v0.1.0 installer update, hash `985a4ad8…`), with datasets
SHA256SUMS regenerated for the user's W2 fixture and the V3-01/V4-v020-01 fixes folded
in; the push commit will be a new commit on top of `b4afde57`. What has not changed is
the decision: this is
still an engineering prototype, not a releasable medical product — because of
Gate H, the unverified Windows installer 0.2.0 (PENDING-ARTIFACT), the missing
signature, and everything that still needs a live server, a GPU machine, and
real clinical data. Nothing in this report upgrades that status.
