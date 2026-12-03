# v0.2.1 Final Engineering Acceptance

## Qualification candidate (current) — branch `qualification/v0.2.1-roi`

**Product commit:** `f1193697ca7429da1c9fb877130734387e9c91e0` (merge
`df01a6a54d9901b3a109929ed038df15a1fb9daa` of Phase 1 prep `9e4fcb8` + ROI-guard
candidate `61628343e9a76bf7e0119369e3bccfea957e52e1`, plus the test-only
canvas-pixels patch). **Docs commit:**
`cae30158a382d0764d889d708dbf834d85d4c3ab` (manifest refresh only — no product,
test, or workflow code changed). GitHub `main` is still at `02f46fa`; this
candidate has not been merged to `main`.

**Dist:** `apps/viewer/dist/assets/index-CXUqWbG6.js`, 5,090,224 bytes, md5
`9c339513f5b11277a496d36d1b7304dc`, sha256
`f302401d1653ce09d422bcca469b3d5df7ea538b989db5657d01b2891e662ea4` (fresh local
rebuild byte-identical). **Verification:** Vitest **904/904** (57 files);
headless **405/405**; Python **120/120**; TypeScript 0 errors. GitHub Actions
on `f119369`, all `success`: CI 47038669558, build-verify 47038707993, browser
regression 47037342453 and 47038746087 (two consecutive successes), security
scan 47038781697. OSV **0/269 + 0/266**. Packages CI-built from `f119369`:
Windows installer sha256 `c8cb4f09…` (run 47109386770, 124,308,146 B),
AppImage sha256 `86767041…` (run 47109638473, 128,473,208 B). Provenance run
47114256666 `success` on `f119369` — it attested the f119369 manifest only;
re-attestation on the `cae3015` manifest is pending.

**Decision:** **BLOCKED — `ENGINEERING_PROTOTYPE_ONLY`** (unchanged). Native
qualification is BLOCKED — see the Release blockers below.

## Package-fix candidate (history) — branch `release-hardening/v0.2.1`

**Candidate branch:** `release-hardening/v0.2.1`

**Base revision:** `82e0bc42b79cf49760c991fff4a6c27766accee3`

**Current GitHub main:** merge commit `02f46fa0d68f9b6b815a9359255da213a89a6c7e` (merge of PR #2 from `release-hardening/v0.2.1`, Dec 3, 2026); the package-fix candidate `8eaf4cb538f7169209a163d180391db4ed0c44ad` is now merged into `main`. Former main `4bdf96225a79bb270a78558b10f135727fa9f737` had the tree of the superseded candidate `cd11407f8f047b123b8154508394e792da5a31e1`.

**Recorded package-fix candidate:** `8eaf4cb538f7169209a163d180391db4ed0c44ad` passed CI, build/mount, browser, security, and scoped Windows/Linux packaging workflows. Those results are bound only to that SHA; any later source revision needs its own exact-SHA evidence.

**Release state:** unpublished; existing draft not modified
**Decision:** **BLOCKED — `ENGINEERING_PROTOTYPE_ONLY`**

Clinical, diagnostic, and production use remain unauthorized. This report separates local verification of the current worktree from historical results on earlier source revisions.

## Current-worktree verification

The table below records the qualification candidate `f119369` (docs commit
`cae3015`). The `8eaf4cb` record is preserved in the Historical evidence
section below.

| Area | Result |
|---|---|
| Viewer TypeScript and production build | **PASS locally** — `npm run build` in `apps/viewer` completed; existing Vite externalization and chunk-size warnings remain; fresh rebuild from `f119369` byte-identical (dist `index-CXUqWbG6.js`, md5 `9c339513…`) |
| Viewer Vitest suite | **904/904 PASS**, 57 files (894 + 10 ROI-guard tests from `6162834`) |
| Mixed-unit ROI statistics | **PASS locally** — incompatible units and RWVM/VOI semantics reject; homogeneous mapping units remain measurable; ROI-QUANTITY fix (finding FAIL on `94a5fe0`) by `6162834` |
| ROI persistence and export | **PASS locally** — unit metadata remains with saved records and exported JSON |
| ROI browser regression | **20/20 PASS locally** across the synthetic mixed-unit/mapping/padding cases; this is not clinical validation |
| Release provenance tests | **7/7 PASS locally**, including wrong-commit rejection, unsafe ZIP rejection, and mocked same-commit producer assembly; release-provenance workflow run 47114256666 `success` on `f119369` (attested the f119369 manifest; re-attestation on `cae3015` pending) |
| Python validators | **120/120 PASS locally on Python 3.13.5**; GitHub Python 3.12 job passed **120/120** on `f119369` (CI run 47038669558) |
| OSV dependency scan | **0 hits locally (viewer 0/269, desktop 0/266)**; exact-SHA CI dependency scan and standalone security scan run 47038781697 passed on `f119369` (manifest records 268/265 — denominator differs by 1 per scope, see `RELEASE_BLOCKERS.md` BL-03) |
| Production license scan | **PASS locally**; exact-SHA GitHub license scan passed on `f119369` |
| Orthanc DICOMweb integration | **8/8 PASS locally** against isolated Orthanc 1.13.1 with synthetic DICOM; enterprise PACS is not qualified |
| Workflow YAML and embedded Bash syntax | **PASS local parse checks**; CI, build/mount, browser, and security workflows passed on `f119369` |
| Flip/rotate pixel restoration | **35/35 PASS** in the Ubuntu browser workflow on `f119369` (runs 47037342453 and 47038746087, two consecutive successes), with the overlay-isolation patch; independent review verdict: trustworthy in patched form; assertions are unchanged |
| Windows package workflow | **PASS scoped hosted test** on `f119369` (run 47109386770): NSIS generated (sha256 `c8cb4f09…`, 124,308,146 B), clean hosted install succeeded, installed viewer matched the qualified distribution, Chromium license was present, IPC/navigation probes passed |
| Linux package workflow | **PASS headless scope** on `f119369` (run 47109638473): AppImage generated/extracted (sha256 `86767041…`, 128,473,208 B), embedded viewer and Chromium license verified, extract-and-run startup passed |
| Visual/DPR review | **15/15 browser DPR/mobile/RTL checks passed** in the `f119369` browser runs; representative CT/MRI/X-ray review and human-factors validation were not performed |

## Historical evidence (not evidence for the current candidate)

Earlier reports record GitHub Actions runs on `4715c132ff7ae83e323e74d8f9efcf45176adb34`: CI `46979847632`, build/mount `46979847415`, and browser regression `46979847558`. Those runs predate the current ROI/provenance hardening and must not be used to qualify it.

The base/documentation commit `82e0bc42b79cf49760c991fff4a6c27766accee3` has successful CI (`46981815449`), build/mount (`46981815521`), and browser regression (`46981815526`) runs; these do not qualify the hardening changes.

The superseded hardening candidate `cd11407f8f047b123b8154508394e792da5a31e1` passed [CI](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46990025689), [build/mount](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46990025481), and [405-check browser regression](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46990025493). Its [Windows packaging run](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46990554541) failed before producing an installer; this was corrected in the package-fix candidate below.

The package-fix candidate `8eaf4cb538f7169209a163d180391db4ed0c44ad` passed [CI](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46992284988), [build/mount](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46992285138), [405-check browser regression](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46992285125), and [OSV security scan](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46992602080). Its [Windows package workflow](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46992934138) and [Linux AppImage workflow](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46992937697) passed their scoped hosted checks. The installer, AppImage, checksums, and workflow evidence remain Actions artifacts, not draft-release assets.

Earlier local evidence records 120 Python validator checks, 394 browser checks, 7 mount-gate checks, Orthanc STOW/QIDO/WADO, visual/DPR checks, dependency scans, and a 30-minute synthetic memory soak. These results have not all been repeated against the final committed candidate.

The previously staged Windows installer and blockmap are historical, unqualified artifacts. Their hashes remain recorded as historical evidence only; they are not tied to `8eaf4cb`. The new Windows installer and Linux AppImage are exact-source Actions artifacts for `8eaf4cb`, but do not establish full platform qualification.

## Release blockers (qualification candidate `f119369` / docs `cae3015`)

1. Strict provenance assembly must bind the exact final source commit to successful producer run IDs, head SHAs, repository ownership, artifact identities, and verified checksums. Run 47114256666 attested the `f119369` manifest; re-attestation on the `cae3015` manifest is pending.
2. **Native Windows qualification (BLOCKED):** the v0.2.1 installer is CI-built (run 47109386770, sha256 `c8cb4f09…`) and the CI job covered a clean hosted install only. Clean desktop, real install, ordinary-user use, native dialogs, DICOM import, MPR, measurement/export, offline operation, v0.2.0 upgrade/rollback, settings + measurements preservation, uninstall/reinstall, and screenshots + run logs remain unverified — awaiting the user's Windows machine.
3. **Native Linux qualification (BLOCKED):** the v0.2.1 AppImage is CI-built (run 47109638473, sha256 `86767041…`) and the workflow covered headless extraction/startup only. A real X11/Wayland desktop run (DICOM import, MPR, offline operation, upgrade/rollback, preference preservation, removal, reinstallation) remains unverified — the user's Linux box is in "starting" state.
4. Human-factors review on representative CT/MRI/X-ray studies, clinical validation, code signing, GPU qualification, real PACS deployment, and regulatory authorization remain unverified or blocked.
5. **Permanent barriers (user's rules):** the package is unsigned; no clinical/regulatory/PACS/GPU validation. No publishing and no draft update until native qualification is complete or documented as BLOCKED. Any release update must use the existing unpublished draft, attach only artifacts whose provenance is verified, and remain unpublished absent explicit authorization.

**Final disposition:** Do not attach artifacts or mark v0.2.1 qualified. Keep the candidate **BLOCKED** and `ENGINEERING_PROTOTYPE_ONLY`. This report is not human-factors validation, clinical validation, code-signing evidence, GPU qualification, PACS deployment evidence, or regulatory authorization.
