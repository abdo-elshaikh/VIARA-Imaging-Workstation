# VIARA Imaging Workstation — GitHub CI/CD (v0.2.1)

## Status: CI Recovered for GitHub Execution

Workflows target clean GitHub runners (`ubuntu-24.04` / `windows-latest`) with
synchronized lockfiles (`npm ci` across `apps/viewer`, `apps/desktop`, and
`tests/headless`), `datasets/requirements.txt` for Python validator caching, and
clean-checkout mount-gate support (`CI-01`, `CI-02`).

## Workflows

| File | Trigger | What it does |
| --- | --- | --- |
| `ci.yml` | push to `main` or `release-hardening/v0.2.1`, PR to `main`, dispatch | Install (`npm ci`), TypeScript, Vitest (894 tests / 57 files), Python validators (120 checks), OSV + npm audit + license scan, summary |
| `browser-regression.yml` | push to `main` or `release-hardening/v0.2.1`, PR to `main`, dispatch | Build + mount-gate the exact dist; 11 legacy Playwright harnesses (370 checks) + v0.2.1 harnesses (35 checks; 405 configured total) |
| `build-verify.yml` | push to `main` or `release-hardening/v0.2.1`, PR to `main`, dispatch | `npm run build:verified`, `node scripts/test-mount-gate.mjs` (7 negative/clean-checkout controls), SHA-256 dist, upload qualified build/evidence artifacts |
| `security-scan.yml` | push/PR touching lockfiles, weekly Mon 06:00 UTC, dispatch | OSV scan (`audit/remediation/osv-scan.mjs`), fails on HIGH/CRITICAL; npm audit informational |
| `package-linux.yml` | dispatch only | Download the exact verified viewer distribution, build AppImage, compare embedded viewer files, run headless extract-and-run smoke, record checksums/evidence, upload. Not full desktop qualification; no release |
| `package-windows.yml` | dispatch only | **Windows runner only.** Download the exact verified viewer distribution, build NSIS, compare installed viewer files, run limited install/launch/security smoke, record checksums/evidence, upload. Not full native qualification; unsigned without code-signing certificate; no release |
| `release-provenance.yml` | dispatch only | Require exact successful producer run IDs and head SHAs; verify repository/workflow identity, artifact IDs, archive digests and inner checksums; upload a verified candidate bundle. **Creates NO release, publishes NOTHING** |

## Environment Notes

- **npm audit** is informational alongside the authoritative OSV querybatch scan (`audit/remediation/osv-scan.mjs`).
- **Windows installer signing:** NSIS installers are unsigned when no code-signing certificate is provisioned.
- **Mount gate enforcement:** Production builds (`npm run build:verified`) gate all packaging and regression jobs and verify clean-checkout builds plus negative controls (`test-mount-gate.mjs`).

## Conventions

- **Least privilege:** workflows request only the permissions needed to
  retrieve producer artifacts and publish their own workflow artifacts.
  No workflow creates releases or publishes anything.
- **Pinned actions:** third-party GitHub Actions are pinned to full
  commit SHAs in the workflow files.
- **Toolchain pins:** workflows use Node 24 and Python 3.12. Local
  verification for this candidate used Node 22.17.0 and Python 3.13.5;
  those local results do not replace the pinned hosted-runner checks.
- **Fail-fast:** CI jobs are separate so a failure in one area is
  visible; browser harnesses run serially under `flock` because several
  bind the same mock-server ports. Packaging workflows use
  `cancel-in-progress: false` so a started package is never half-built.
- **Synthetic data only.** No live server, no real patient data, no
  VIARA-RCMS code is ever run, built, installed, tested, or imported.
- **Engineering prototype only.** Gate H FAIL. Not approved for
  clinical/diagnostic use. The workflows enforce engineering checks;
  they do not confer clinical readiness.
