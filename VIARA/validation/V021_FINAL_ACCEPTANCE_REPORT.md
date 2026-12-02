# v0.2.1 Final Engineering Acceptance

**Candidate branch:** `release-hardening/v0.2.1`

**Base revision:** `82e0bc42b79cf49760c991fff4a6c27766accee3`

**Current GitHub main:** merge commit `4bdf96225a79bb270a78558b10f135727fa9f737`; its tree matches the superseded candidate `cd11407f8f047b123b8154508394e792da5a31e1`.

**Current source state:** follow-up packaging/provenance corrections are in the worktree and require a new immutable candidate SHA. The superseded candidate passed CI, build/mount, and browser regression, but its Windows packaging workflow failed before producing an installer.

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
| Python validators | **120/120 PASS locally on Python 3.13.5**; GitHub Python 3.12 job passed **120/120** on `cd11407`, not yet on the follow-up revision |
| OSV dependency scan | **0 hits locally**; GitHub dependency scan passed on `cd11407`, not yet rerun on the follow-up revision |
| Production license scan | **PASS locally**; GitHub license scan passed on `cd11407`, not yet rerun on the follow-up revision |
| Orthanc DICOMweb integration | **8/8 PASS locally** against isolated Orthanc 1.13.1 with synthetic DICOM; enterprise PACS is not qualified |
| Workflow YAML and embedded Bash syntax | **PASS local parse checks**; CI, build/mount, and browser workflows passed on superseded candidate `cd11407`; the follow-up revision still requires exact-SHA runs |
| Flip/rotate pixel restoration | **35/35 PASS** in the Ubuntu browser workflow on superseded candidate `cd11407`; assertions are unchanged and must rerun on the final revision |
| Windows package workflow | **FAILED before installer generation** on `cd11407`: pre-build Electron license-file preflight failed. Follow-up fix validates the final installed package and is not yet hosted-runner verified |
| Linux package workflow | **NOT RUN** on a candidate revision; no v0.2.1 AppImage qualification is claimed |

## Historical evidence (not evidence for the current candidate)

Earlier reports record GitHub Actions runs on `4715c132ff7ae83e323e74d8f9efcf45176adb34`: CI `46979847632`, build/mount `46979847415`, and browser regression `46979847558`. Those runs predate the current ROI/provenance hardening and must not be used to qualify it.

The base/documentation commit `82e0bc42b79cf49760c991fff4a6c27766accee3` has successful CI (`46981815449`), build/mount (`46981815521`), and browser regression (`46981815526`) runs; these do not qualify the hardening changes.

The superseded hardening candidate `cd11407f8f047b123b8154508394e792da5a31e1` passed [CI](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46990025689), [build/mount](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46990025481), and [405-check browser regression](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46990025493). Its [Windows packaging run](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46990554541) failed before producing an installer. The latest packaging/provenance fixes require a new exact-SHA qualification run; see the CI recovery report for the failure and remediation details.

Earlier local evidence records 120 Python validator checks, 394 browser checks, 7 mount-gate checks, Orthanc STOW/QIDO/WADO, visual/DPR checks, dependency scans, and a 30-minute synthetic memory soak. These results have not all been repeated against the final committed candidate.

The previously staged Windows installer and blockmap are historical, unqualified artifacts. Their hashes remain recorded as historical evidence only; they are not tied to this candidate. No v0.2.1 Linux AppImage has been built or qualified.

## Release blockers

1. Commit the follow-up corrections, then pass all mandatory CI workflows against that exact immutable candidate revision; predecessor results do not qualify it.
2. The Windows package workflow must run against that revision. Its current scripted scope is only clean hosted-runner install, embedded-viewer identity, first-launch smoke, and security probes; ordinary-user use, dialogs, DICOM import, MPR, measurement/export, offline behavior, v0.2.0 upgrade/rollback, data preservation, uninstall/reinstall, and screenshots remain unverified.
3. The Linux package workflow must run against the same revision. Its current scripted scope is headless AppImage extraction, embedded-viewer identity, and extract-and-run startup; full desktop workflows, offline operation, upgrade/rollback, and data preservation remain unverified.
4. Documentation and checksums must be reconciled with actual run evidence and independently checked.
5. Any release update must use the existing unpublished draft, attach only artifacts whose provenance is verified, and remain unpublished absent explicit authorization.

**Final disposition:** Do not attach artifacts or mark v0.2.1 qualified. Keep the candidate **BLOCKED** and `ENGINEERING_PROTOTYPE_ONLY`. This report is not human-factors validation, clinical validation, code-signing evidence, GPU qualification, PACS deployment evidence, or regulatory authorization.
