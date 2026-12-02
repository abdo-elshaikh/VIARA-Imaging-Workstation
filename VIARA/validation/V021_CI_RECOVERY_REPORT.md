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
- All five Python validator scripts pass locally on **Python 3.13.5 (120/120)**; the pinned GitHub Python 3.12 job has not run on this candidate.
- The current lockfiles produced **0 OSV hits** (269 viewer and 266 desktop package versions). Isolated Orthanc 1.13.1 DICOMweb integration passed **8/8** using synthetic data.
- `scripts/test-release-provenance.mjs` passes **7/7**, including rejection of a validly checksummed artifact from a different commit and mocked end-to-end assembly from same-commit producers.
- The CI, build/mount, and browser workflows now include `release-hardening/v0.2.1` in push triggers, so a pushed candidate can be tested without pushing to `main`.
- Workflow YAML and embedded Bash scripts parse locally. Windows PowerShell workflow execution and GitHub-hosted runner behavior have not been independently executed.
- The flip/rotate pixel-restoration harness could not start on this Windows host because it invokes Linux-only shell commands. Its assertion was not weakened; the configured Ubuntu browser workflow must run it.

## Current external gate

This report does not include GitHub Actions run IDs qualifying the final hardening revision. The earlier successful runs (`46979847632`, `46979847415`, and `46979847558`) target the older `4715c132ff7ae83e323e74d8f9efcf45176adb34` source and do not qualify this candidate.

The base/documentation commit `82e0bc42b79cf49760c991fff4a6c27766accee3` subsequently passed CI (`46981815449`), build/mount (`46981815521`), and browser regression (`46981815526`). Those runs still predate the current hardening changes and are not candidate qualification.

After an immutable commit is created, CI, build/mount, browser regression, dependency/license scanning, and provenance negative tests must pass against that exact SHA. Windows/Linux package workflows require successful producers and explicit run/artifact identities; their output must not be represented as full platform qualification unless the remaining native workflows are actually exercised.

**Status:** local recovery checks pass; external current-candidate CI is **NOT VERIFIED**; release remains **BLOCKED**. No release was published or modified.
