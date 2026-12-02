# VIARA Imaging Workstation — GitHub CI/CD (v0.2.1)

## Status: CI Recovered for GitHub Execution

Workflows target clean GitHub runners (`ubuntu-24.04` / `windows-latest`) with
synchronized lockfiles (`npm ci` across `apps/viewer`, `apps/desktop`, and
`tests/headless`), `datasets/requirements.txt` for Python validator caching, and
clean-checkout mount-gate support (`CI-01`, `CI-02`).

## Workflows

| File | Trigger | What it does |
| --- | --- | --- |
| `ci.yml` | push/PR to `main`, dispatch | Install (`npm ci`), TypeScript, Vitest (885 tests / 56 files), Python validators (120 checks), OSV + npm audit + license scan, summary |
| `browser-regression.yml` | push/PR to `main`, dispatch | Build + mount-gate the exact dist, 11 legacy Playwright harnesses (370 checks) + 2 v0.2.1 harnesses (24 checks) |
| `build-verify.yml` | push/PR to `main`, dispatch | `npm run build:verified`, `node scripts/test-mount-gate.mjs` (7 negative/clean-checkout controls), SHA-256 dist, upload artifacts |
| `security-scan.yml` | push/PR touching lockfiles, weekly Mon 06:00 UTC, dispatch | OSV scan (`audit/remediation/osv-scan.mjs`), fails on HIGH/CRITICAL; npm audit informational |
| `package-linux.yml` | dispatch, tags `v*` | Rebuild + mount-gate, `electron-builder --linux` AppImage, smoke test, SHA-256, upload. No release |
| `package-windows.yml` | dispatch, tags `v*` | **Windows runner only.** Rebuild + mount-gate, `electron-builder --win nsis`, SHA-256, upload. Unsigned without code-signing cert. No release |
| `release-provenance.yml` | dispatch only | Download verified artifacts, re-verify SHA-256, write `release-manifest.json` (`0.2.1`), attest provenance. **Creates NO release, publishes NOTHING** |

## Environment Notes

- **npm audit** is informational alongside the authoritative OSV querybatch scan (`audit/remediation/osv-scan.mjs`).
- **Windows installer signing:** NSIS installers are unsigned when no code-signing certificate is provisioned.
- **Mount gate enforcement:** Production builds (`npm run build:verified`) gate all packaging and regression jobs and verify clean-checkout builds plus negative controls (`test-mount-gate.mjs`).

## Conventions

- **Least privilege:** `permissions: contents: read` by default on every
  workflow. Only the `attest` job in `release-provenance.yml` adds
  `id-token: write` + `attestations: write`, the minimum the attestation
  action requires. No workflow creates releases or publishes anything.
- **Pinned actions:** every third-party action is pinned to a full
  commit SHA with a `# vN` comment. SHAs were resolved with
  `git ls-remote` on 2026-12-02 (tags are lightweight, so the tag SHA is
  the commit SHA): checkout v5 `fbc6f399…`, setup-node v5 `a0853c24…`,
  setup-python v5 `a26af69b…`, upload-artifact v5 `330a01c4…`,
  download-artifact v5 `634f93cb…`, attest-build-provenance v4
  `8beda2b7…`.
- **Toolchain pins:** Node 24 (verified local: v24.22.1, npm 10.9.4),
  Python 3.12, pydicom 3.0.2, numpy 2.5.5, pillow 13.0.0 (from
  `datasets/.venv` pip freeze), Playwright Chromium 1.49.1 (matches
  `tests/headless/package-lock.json`).
- **Fail-fast:** CI jobs are separate so a failure in one area is
  visible; browser harnesses run serially under `flock` because several
  bind the same mock-server ports. Packaging workflows use
  `cancel-in-progress: false` so a started package is never half-built.
- **Synthetic data only.** No live server, no real patient data, no
  VIARA-RCMS code is ever run, built, installed, tested, or imported.
- **Engineering prototype only.** Gate H FAIL. Not approved for
  clinical/diagnostic use. The workflows enforce engineering checks;
  they do not confer clinical readiness.
