# v0.2.1 CI Recovery Report

## Public baseline evidence

The latest public `main` commit inspected was
`0eec1e167a6b0215775650125392a28cb7235df2`. Its actual workflow runs were:

- [Build and mount verification — run 46932806662](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46932806662):
  failed because `build:verified` checked for `dist/index.html` before a build.
- [CI — run 46932806700](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46932806700):
  Python job failed in `actions/setup-python` because no requirements or
  pyproject file matched the pip cache glob. Node install, typecheck, Vitest,
  and security-scan jobs passed on that baseline.
- [Browser regression — run 46932806730](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46932806730):
  failed at the same build/mount lifecycle step; downstream harnesses were
  skipped.

These results predate the current edits; they are not evidence of a current
candidate GitHub run.

## Local recovery evidence

CI-01 now builds before validating `dist` when `--skip-build` is absent, and
the test script covers the seven required positive and negative cases. Local
result: **7/7 PASS**, including a clean checkout with no dist, failed build,
corrupt bundle, runtime mount failure, and successful import/frame change.

CI-02 now has `datasets/requirements.txt`, referenced by
`cache-dependency-path: datasets/requirements.txt`. Pinned NumPy 2.5.5,
Pillow 13.0.0, and pydicom 3.0.2 installed successfully into an isolated
Python 3.13 environment. Historical and v0.2.1 validators passed **120/120**.
The workflow selects Python 3.12; the same pinned packages must still be
confirmed by the actual GitHub runner.

## External gate

The candidate edits are uncommitted. No push or live workflow dispatch was
authorized, and no GitHub Actions run exists for these changes. CI recovery is
therefore locally verified but externally **NOT VERIFIED**. Release acceptance
requires the user-authorized commit/push and successful actual runs of CI,
browser regression, build/mount, security scan, Windows/Linux packaging, and
release provenance. A workflow definition alone does not satisfy this gate.
