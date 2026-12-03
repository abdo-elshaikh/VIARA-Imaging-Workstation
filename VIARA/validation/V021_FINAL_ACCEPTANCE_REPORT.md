# v0.2.1 Final Engineering Acceptance

**Candidate branch:** `release-hardening/v0.2.1`

**Pre-correction branch HEAD:** `161fc4262c11de131ed828d86c015a6d30d07511`

**Current GitHub main:** merge commit `4bdf96225a79bb270a78558b10f135727fa9f737`; its tree matches the superseded candidate `cd11407f8f047b123b8154508394e792da5a31e1`.

**Previously artifact-qualified source:** `94a5fe0e25ba917146990cdbb036b6cb518e3d72`; combined Actions artifact `15668140015`, provenance workflow `46996388660`.

**Current correction:** ROI statistics now reject values crossing RWVM mapping items even when unit codes match, reject mixed RWVM/modality/display sources, validate coded unit identity, and retain unit identity/source in persistence and JSON export. The current source correction has only local verification; the previous artifact and CI results do not qualify it.

**Release state:** unpublished; existing draft not modified
**Decision:** **BLOCKED — `ENGINEERING_PROTOTYPE_ONLY`**

Clinical, diagnostic, and production use remain unauthorized. This report separates local verification of the current worktree from historical results on earlier source revisions.

## Current-worktree verification

| Area | Result |
|---|---|
| Viewer TypeScript and production build | **PASS locally** — `npm run build` in `apps/viewer` completed; existing Vite externalization and chunk-size warnings remain |
| Viewer Vitest suite | **895/895 PASS**, 57 files |
| Mixed-unit ROI statistics | **PASS locally** — cross-item RWVM, mixed-source, and invalid coded-unit aggregates reject; single-item measurements remain measurable |
| ROI persistence and export | **PASS locally** — coded unit identity and measurement source survive persistence and JSON export |
| ROI browser regression | **22/22 PASS locally** across synthetic cross-item, same-code/different-quantity, mixed-source, padding, persistence, and export cases; this is not clinical validation |
| Mount-gate regression | **7/7 PASS locally**; production build/mount also passed |
| Release provenance tests | **7/7 PASS locally**, including wrong-commit rejection, unsafe ZIP rejection, and mocked same-commit producer assembly |
| Python validators | **120/120 PASS locally on Python 3.13.5**; GitHub Python 3.12 job passed **120/120** on `8eaf4cb` |
| OSV dependency scan | **0 hits locally**; exact-SHA CI dependency scan and standalone security scan passed on `8eaf4cb` |
| Production license scan | **PASS locally**; exact-SHA GitHub license scan passed on `8eaf4cb` |
| Orthanc DICOMweb integration | **8/8 PASS locally** against isolated Orthanc 1.13.1 with synthetic DICOM; enterprise PACS is not qualified |
| Workflow YAML and embedded Bash syntax | **PASS local parse checks**; CI, build/mount, browser, and security workflows passed on `8eaf4cb` |
| Flip/rotate pixel restoration | **35/35 PASS** in the Ubuntu browser workflow on `8eaf4cb`; assertions are unchanged |
| Windows package workflow | Earlier **scoped hosted test** only; a clean interactive Windows desktop was unavailable. Native dialogs, ordinary-user use, DICOM/MPR/measurement/export/offline, upgrade/rollback, data preservation, and uninstall/reinstall remain unverified |
| Linux package workflow | Earlier **headless scope** only; the verified Actions artifact could not be made available inside the clean desktop session, so no AppImage runtime workflow was run here |
| Current correction exact-SHA CI/provenance | **NOT RUN**; no workflow results or package artifacts correspond to the current source correction |

## Historical evidence (not evidence for the current candidate)

Earlier reports record GitHub Actions runs on `4715c132ff7ae83e323e74d8f9efcf45176adb34`: CI `46979847632`, build/mount `46979847415`, and browser regression `46979847558`. Those runs predate the current ROI/provenance hardening and must not be used to qualify it.

The base/documentation commit `82e0bc42b79cf49760c991fff4a6c27766accee3` has successful CI (`46981815449`), build/mount (`46981815521`), and browser regression (`46981815526`) runs; these do not qualify the hardening changes.

The superseded hardening candidate `cd11407f8f047b123b8154508394e792da5a31e1` passed [CI](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46990025689), [build/mount](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46990025481), and [405-check browser regression](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46990025493). Its [Windows packaging run](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46990554541) failed before producing an installer; this was corrected in the package-fix candidate below.

The package-fix candidate `8eaf4cb538f7169209a163d180391db4ed0c44ad` passed [CI](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46992284988), [build/mount](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46992285138), [405-check browser regression](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46992285125), and [OSV security scan](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46992602080). Its [Windows package workflow](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46992934138) and [Linux AppImage workflow](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46992937697) passed their scoped hosted checks. The installer, AppImage, checksums, and workflow evidence remain Actions artifacts, not draft-release assets.

Earlier local evidence records 120 Python validator checks, 394 browser checks, 7 mount-gate checks, Orthanc STOW/QIDO/WADO, visual/DPR checks, dependency scans, and a 30-minute synthetic memory soak. These results have not all been repeated against the final committed candidate.

The previously staged Windows installer and blockmap are historical, unqualified artifacts. Their hashes remain recorded as historical evidence only; they are not tied to `8eaf4cb`. The new Windows installer and Linux AppImage are exact-source Actions artifacts for `8eaf4cb`, but do not establish full platform qualification.

The verified combined candidate artifact `15668140015` is bound to `94a5fe0` and is not qualified for a source revision containing the ROI correction. Its archive and internal checksums were independently checked; that proves byte integrity, not build provenance or native installation. The existing draft remains asset-free and unpublished.

## Release blockers

1. Run all mandatory CI, packaging, security, and provenance workflows against the exact source revision containing the ROI correction; generate and verify new artifacts for that revision.
2. Clean interactive Windows access is unavailable in this session. Ordinary-user use, native dialogs, DICOM import, MPR, measurement/export, offline operation, v0.2.0 upgrade/rollback, preference/data preservation, uninstall/reinstall, and screenshots remain unverified.
3. The clean Linux desktop could not obtain the verified Actions artifact through its browser/CLI session. AppImage startup and the requested desktop workflows were not run; prior headless evidence remains historical.
4. Repeat the resource soak on the selected source. Human-factors review on representative CT/MRI/X-ray studies, clinical validation, code signing, GPU qualification, real PACS deployment, and regulatory authorization remain unverified or blocked.
5. Any release update must use the existing unpublished draft, attach only artifacts for the exact qualified source, and remain unpublished absent explicit authorization.

**Final disposition:** Do not attach artifacts or mark v0.2.1 qualified. Keep the candidate **BLOCKED** and `ENGINEERING_PROTOTYPE_ONLY`. This report is not human-factors validation, clinical validation, code-signing evidence, GPU qualification, PACS deployment evidence, or regulatory authorization.
