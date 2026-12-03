# v0.2.1 Final Engineering Acceptance

**Candidate branch:** `release-hardening/v0.2.1`

**Base revision:** `82e0bc42b79cf49760c991fff4a6c27766accee3`

**Current GitHub main:** merge commit `02f46fa0d68f9b6b815a9359255da213a89a6c7e` (merge of PR #2 from `release-hardening/v0.2.1`, Dec 3, 2026); the package-fix candidate `8eaf4cb538f7169209a163d180391db4ed0c44ad` is now merged into `main`. Former main `4bdf96225a79bb270a78558b10f135727fa9f737` had the tree of the superseded candidate `cd11407f8f047b123b8154508394e792da5a31e1`.

**Recorded package-fix candidate:** `8eaf4cb538f7169209a163d180391db4ed0c44ad` passed CI, build/mount, browser, security, and scoped Windows/Linux packaging workflows. Those results are bound only to that SHA; any later source revision needs its own exact-SHA evidence.

**Release state:** unpublished; existing draft not modified
**Decision:** **BLOCKED — `ENGINEERING_PROTOTYPE_ONLY`**

Clinical, diagnostic, and production use remain unauthorized. This report separates local verification of the current worktree from historical results on earlier source revisions.

## Current-worktree verification

| Area | Result |
|---|---|
| Viewer TypeScript and production build | **PASS locally** — `npm run build` in `apps/viewer` completed; existing Vite externalization and chunk-size warnings remain |
| Viewer Vitest suite | **894/894 PASS**, 57 files |
| Mixed-unit ROI statistics | **PASS locally** — incompatible units and RWVM/VOI semantics reject; homogeneous mapping units remain measurable |
| ROI persistence and export | **PASS locally** — unit metadata remains with saved records and exported JSON |
| ROI browser regression | **20/20 PASS locally** across the synthetic mixed-unit/mapping/padding cases; this is not clinical validation |
| Release provenance tests | **7/7 PASS locally**, including wrong-commit rejection, unsafe ZIP rejection, and mocked same-commit producer assembly |
| Python validators | **120/120 PASS locally on Python 3.13.5**; GitHub Python 3.12 job passed **120/120** on `8eaf4cb` |
| OSV dependency scan | **0 hits locally**; exact-SHA CI dependency scan and standalone security scan passed on `8eaf4cb` |
| Production license scan | **PASS locally**; exact-SHA GitHub license scan passed on `8eaf4cb` |
| Orthanc DICOMweb integration | **8/8 PASS locally** against isolated Orthanc 1.13.1 with synthetic DICOM; enterprise PACS is not qualified |
| Workflow YAML and embedded Bash syntax | **PASS local parse checks**; CI, build/mount, browser, and security workflows passed on `8eaf4cb` |
| Flip/rotate pixel restoration | **35/35 PASS** in the Ubuntu browser workflow on `8eaf4cb`; assertions are unchanged |
| Windows package workflow | **PASS scoped hosted test** on `8eaf4cb`: NSIS generated, clean hosted install succeeded, installed viewer matched the qualified distribution, Chromium license was present, IPC/navigation probes passed |
| Linux package workflow | **PASS headless scope** on `8eaf4cb`: AppImage generated/extracted, embedded viewer and Chromium license verified, extract-and-run startup passed |

## Historical evidence (not evidence for the current candidate)

Earlier reports record GitHub Actions runs on `4715c132ff7ae83e323e74d8f9efcf45176adb34`: CI `46979847632`, build/mount `46979847415`, and browser regression `46979847558`. Those runs predate the current ROI/provenance hardening and must not be used to qualify it.

The base/documentation commit `82e0bc42b79cf49760c991fff4a6c27766accee3` has successful CI (`46981815449`), build/mount (`46981815521`), and browser regression (`46981815526`) runs; these do not qualify the hardening changes.

The superseded hardening candidate `cd11407f8f047b123b8154508394e792da5a31e1` passed [CI](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46990025689), [build/mount](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46990025481), and [405-check browser regression](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46990025493). Its [Windows packaging run](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46990554541) failed before producing an installer; this was corrected in the package-fix candidate below.

The package-fix candidate `8eaf4cb538f7169209a163d180391db4ed0c44ad` passed [CI](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46992284988), [build/mount](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46992285138), [405-check browser regression](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46992285125), and [OSV security scan](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46992602080). Its [Windows package workflow](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46992934138) and [Linux AppImage workflow](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46992937697) passed their scoped hosted checks. The installer, AppImage, checksums, and workflow evidence remain Actions artifacts, not draft-release assets.

Earlier local evidence records 120 Python validator checks, 394 browser checks, 7 mount-gate checks, Orthanc STOW/QIDO/WADO, visual/DPR checks, dependency scans, and a 30-minute synthetic memory soak. These results have not all been repeated against the final committed candidate.

The previously staged Windows installer and blockmap are historical, unqualified artifacts. Their hashes remain recorded as historical evidence only; they are not tied to `8eaf4cb`. The new Windows installer and Linux AppImage are exact-source Actions artifacts for `8eaf4cb`, but do not establish full platform qualification.

## Release blockers

1. Strict provenance assembly must bind the exact final source commit to successful producer run IDs, head SHAs, repository ownership, artifact identities, and verified checksums.
2. The Windows workflow covers a clean hosted install, embedded-viewer identity, first-launch smoke, and security probes only. Ordinary-user use, native dialogs, DICOM import, MPR, measurement/export, offline operation, v0.2.0 upgrade/rollback, preference/data preservation, uninstall/reinstall, and screenshots remain unverified.
3. The Linux workflow covers headless AppImage extraction, embedded-viewer identity, license presence, and extract-and-run startup only. Full desktop workflows, offline operation, upgrade/rollback, and data preservation remain unverified.
4. Human-factors review on representative CT/MRI/X-ray studies, clinical validation, code signing, GPU qualification, real PACS deployment, and regulatory authorization remain unverified or blocked.
5. Any release update must use the existing unpublished draft, attach only artifacts whose provenance is verified, and remain unpublished absent explicit authorization.

**Final disposition:** Do not attach artifacts or mark v0.2.1 qualified. Keep the candidate **BLOCKED** and `ENGINEERING_PROTOTYPE_ONLY`. This report is not human-factors validation, clinical validation, code-signing evidence, GPU qualification, PACS deployment evidence, or regulatory authorization.
