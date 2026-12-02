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
- The current viewer source passes `npm run build`, the complete Vitest suite (**894/894, 57 files**), and the expanded mixed-unit ROI browser harness (**20/20**) locally.
- All five Python validator scripts pass locally on **Python 3.13.5 (120/120)**. The pinned GitHub Python 3.12 job passed **120/120** on the superseded candidate SHA `cd11407f8f047b123b8154508394e792da5a31e1`; it must run again on the final source revision.
- The current lockfiles produced **0 OSV hits** (269 viewer and 266 desktop package versions). Isolated Orthanc 1.13.1 DICOMweb integration passed **8/8** using synthetic data.
- `scripts/test-release-provenance.mjs` passes **7/7**, including rejection of a validly checksummed artifact from a different commit and mocked end-to-end assembly from same-commit producers.
- The CI, build/mount, and browser workflows now include `release-hardening/v0.2.1` in push triggers, so a pushed candidate can be tested without pushing to `main`.
- Workflow YAML and embedded Bash scripts parse locally. The candidate CI, build/mount, and 405-check Ubuntu browser workflows have run successfully on `cd11407f8f047b123b8154508394e792da5a31e1` (links below); all must be repeated for the follow-up packaging revision.
- The flip/rotate pixel-restoration harness could not start on this Windows host because it invokes Linux-only shell commands. Its unchanged assertions passed in the Ubuntu browser workflow on the superseded candidate.

## Superseded candidate workflow evidence

The following GitHub Actions runs all target the same source SHA, `cd11407f8f047b123b8154508394e792da5a31e1`:

- [CI](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46990025689) — **success**, including Python 3.12 validators and dependency/license scans.
- [Build and mount](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46990025481) — **success**, including mount-gate and provenance negative tests.
- [Browser regression](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46990025493) — all 405 check steps completed successfully, including standards, pixel restoration, responsive/DPR, and import-integrity checks.
- [Windows package](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46990554541) — **failure before installer generation**. Desktop IPC/navigation passed, but the notice preflight incorrectly required `LICENSES.chromium.html` in the pre-build Electron installation tree.

The current follow-up corrects the preflight and instead requires the Chromium license file to be present in the final installed/extracted package; provenance verification also requires that evidence. Focused provenance tests pass **7/7**, and local workflow syntax checks pass. These changes are not part of `cd11407`; all mandatory workflows must be rerun against the new immutable revision. Linux packaging has not yet been run.

## Current external gate

The successful candidate runs above supersede the older results (`46979847632`, `46979847415`, and `46979847558`) on `4715c132ff7ae83e323e74d8f9efcf45176adb34`; however, they do not qualify the current follow-up packaging revision.

The base/documentation commit `82e0bc42b79cf49760c991fff4a6c27766accee3` subsequently passed CI (`46981815449`), build/mount (`46981815521`), and browser regression (`46981815526`). Those runs still predate the current hardening changes and are not candidate qualification.

GitHub `main` has since advanced to merge commit `4bdf96225a79bb270a78558b10f135727fa9f737`, which has the same tree as superseded candidate `cd11407f8f047b123b8154508394e792da5a31e1`. The current packaging/provenance follow-up remains outside that tree and requires its own immutable branch commit and exact-SHA runs.

After the follow-up changes are committed, CI, build/mount, browser regression, dependency/license scanning, and provenance negative tests must pass against that exact SHA. Windows/Linux package workflows require successful producers and explicit run/artifact identities; their output must not be represented as full platform qualification unless the remaining native workflows are actually exercised.

**Status:** the superseded candidate passed CI, build/mount, and browser regression; its Windows package workflow failed before producing an installer. The follow-up revision is not yet committed or externally qualified; Linux packaging and full native qualification remain outstanding. Release remains **BLOCKED**. No release was published or modified.
