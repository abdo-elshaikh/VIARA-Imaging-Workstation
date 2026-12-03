# v0.2.1 CI Recovery Report

## Historical baseline failures

The earlier public `main` baseline `0eec1e167a6b0215775650125392a28cb7235df2` had these recorded failures:

- Build/mount run `46932806662` checked for `dist/index.html` before building.
- CI run `46932806700` failed in `actions/setup-python` because the pip cache dependency glob matched no requirements manifest.
- Browser regression run `46932806730` failed in the same build/mount lifecycle and skipped downstream harnesses.

These are historical baseline results, not current-candidate runs.

## Recovery changes and local evidence

- **CI-01:** `scripts/mount-gate.mjs` now builds before validating `dist` when `--skip-build` is not used. `scripts/test-mount-gate.mjs` exercises the seven positive/negative controls, including clean checkout without `dist`.
- **CI-02:** `datasets/requirements.txt` supplies the dependency manifest used by the Python setup cache.
- The viewer passes `npm run build`, the complete Vitest suite (**894/894, 57 files**), and the expanded mixed-unit ROI browser harness (**20/20**) locally. GitHub CI also passed **894/894** on candidate attempt `8eaf4cb538f7169209a163d180391db4ed0c44ad`.
- All five Python validator scripts pass locally on **Python 3.13.5 (120/120)**. The pinned GitHub Python 3.12 job passed **120/120** on `8eaf4cb538f7169209a163d180391db4ed0c44ad`.
- The current lockfiles produced **0 OSV hits** (269 viewer and 266 desktop package versions). Isolated Orthanc 1.13.1 DICOMweb integration passed **8/8** using synthetic data.
- `scripts/test-release-provenance.mjs` passes **7/7**, including rejection of a validly checksummed artifact from a different commit and mocked end-to-end assembly from same-commit producers.
- The CI, build/mount, and browser workflows now include `release-hardening/v0.2.1` in push triggers, so a pushed candidate can be tested without pushing to `main`.
- Workflow YAML and embedded Bash scripts parse locally. CI, build/mount, browser regression, dependency/license, and standalone OSV workflows all passed on candidate attempt `8eaf4cb538f7169209a163d180391db4ed0c44ad` (links below).
- The flip/rotate pixel-restoration harness could not start on this Windows host because it invokes Linux-only shell commands. Its unchanged assertions passed in the Ubuntu browser workflow on candidate attempt `8eaf4cb538f7169209a163d180391db4ed0c44ad`.

## Superseded candidate workflow evidence

The following GitHub Actions runs all target the same source SHA, `cd11407f8f047b123b8154508394e792da5a31e1`:

- [CI](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46990025689) — **success**, including Python 3.12 validators and dependency/license scans.
- [Build and mount](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46990025481) — **success**, including mount-gate and provenance negative tests.
- [Browser regression](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46990025493) — all 405 check steps completed successfully, including standards, pixel restoration, responsive/DPR, and import-integrity checks.
- [Windows package](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46990554541) — **failure before installer generation**. Desktop IPC/navigation passed, but the notice preflight incorrectly required `LICENSES.chromium.html` in the pre-build Electron installation tree.

The package fix corrects the preflight and requires the Chromium license file to be present in the final installed/extracted package; provenance verification also requires that evidence. Focused provenance tests pass **7/7**, and local workflow syntax checks pass. The fix is included in candidate `8eaf4cb`, whose exact-SHA package workflow results are listed below.

## Package-fix candidate workflow evidence

The package-fix candidate `8eaf4cb538f7169209a163d180391db4ed0c44ad` subsequently passed:

- [CI](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46992284988) — success; 894 Vitest tests, 120 Python validators, dependency and license checks.
- [Build and mount](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46992285138) — success; mount-gate and provenance negative tests; viewer distribution artifact `15663569971`, checksums artifact `15666495220`, build evidence `15666215641`.
- [Browser regression](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46992285125) — success; all 405 checks, including pixel restoration, standards, visual/DPR/RTL and import integrity.
- [Security scan](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46992602080) — success; OSV scan and high/critical gate passed.
- [Windows package](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46992934138) — success; NSIS installer built, installed on a clean hosted runner, installed viewer matched the qualified distribution, Chromium license notice was present, and IPC/navigation probes passed. Artifacts: installer `15666261680`, checksums `15665797021`, evidence `15666001839`.
- [Linux package](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46992937697) — success; AppImage built and extracted, embedded viewer and Chromium license were verified, and headless extract-and-run startup passed. Artifacts: AppImage `15665234816`, checksums `15666051571`, evidence `15665164909`.

These are scoped hosted-runner results, not full Windows or Linux platform qualification. Ordinary-user clinical workflows, native dialogs, DICOM import/MPR/measurement/export/offline use, v0.2.0 upgrade/rollback, preference preservation, uninstall/reinstall, representative-study visual review, and human-factors validation remain unverified. The run IDs bind only to `8eaf4cb`; later source revisions require their own exact-SHA checks. No GitHub Release or draft asset was changed.

## Current external gate

The successful candidate runs above supersede the older results (`46979847632`, `46979847415`, and `46979847558`) on `4715c132ff7ae83e323e74d8f9efcf45176adb34`. The package-fix candidate is still only a scoped automation result, not a full release qualification.

The base/documentation commit `82e0bc42b79cf49760c991fff4a6c27766accee3` subsequently passed CI (`46981815449`), build/mount (`46981815521`), and browser regression (`46981815526`). Those runs still predate the current hardening changes and are not candidate qualification.

GitHub `main` has since advanced to merge commit `4bdf96225a79bb270a78558b10f135727fa9f737`, which has the same tree as superseded candidate `cd11407f8f047b123b8154508394e792da5a31e1`. Package-fix commit `8eaf4cb538f7169209a163d180391db4ed0c44ad` is not included in `main`; its exact-source workflow results are listed above.

> **Note (Phase 1, Dec 3 2026):** the sentence above was true when this record was written. `main` has since advanced to merge commit `02f46fa0d68f9b6b815a9359255da213a89a6c7e` (merge of PR #2), which includes the package-fix commit `8eaf4cb`. This paragraph is preserved as the inspection-time record; it is not a claim about current `main`.

The run results above apply only to their listed SHA. Any later commit must be checked against its exact run head SHA. Windows/Linux package artifacts require strict producer/run/artifact identity verification; hosted package smoke must not be represented as full platform qualification.

**Status:** candidate `8eaf4cb` passed CI, build/mount, browser, security, and scoped Windows/Linux packaging checks. The Windows preflight failure on `cd11407` is historical and was corrected. Full native qualification and final provenance assembly remain outstanding; release remains **BLOCKED**. No release was published or modified.
