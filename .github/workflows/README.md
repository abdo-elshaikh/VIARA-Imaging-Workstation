# VIARA Imaging Workstation — GitHub CI/CD (v0.2.0, P5)

## Status: VALIDATED LOCALLY ONLY — LIVE EXECUTION BLOCKED

These workflows have **never run on GitHub**. A live run requires pushing
this directory to GitHub, which the user has **NOT** authorized. The honest
statement is: *"validated locally; live execution BLOCKED pending a push
the user has not authorized."* Never claim a workflow "passes on GitHub".

Local validation evidence: `completion/v020/p5/cicd-report.md`.

## Workflows

| File | Trigger | What it does |
| --- | --- | --- |
| `ci.yml` | push/PR to `main`, dispatch | Install (`npm ci`), TypeScript, Vitest (835), Python validators (108), OSV + npm audit + license scan, summary |
| `browser-regression.yml` | push/PR to `main`, dispatch | Build + mount-gate the exact dist, then the 11 headless Playwright harnesses (370 checks) |
| `build-verify.yml` | push/PR to `main`, dispatch | `npm run build:verified` (build + mount gate), SHA-256 the dist, upload dist + checksums |
| `security-scan.yml` | push/PR touching lockfiles, weekly Mon 06:00 UTC, dispatch | OSV scan (viewer 0/261, desktop 0/266 at baseline), fails on HIGH/CRITICAL; npm audit informational |
| `package-linux.yml` | dispatch, tags `v*` | Rebuild + mount-gate, `electron-builder --linux` AppImage, smoke test, SHA-256, upload. No release |
| `package-windows.yml` | dispatch, tags `v*` | **Windows runner only.** `electron-builder --win nsis`. Unsigned without a code-signing cert. No release |
| `release-provenance.yml` | dispatch only | Download verified artifacts, re-verify SHA-256, write `release-manifest.json`, attest provenance. **Creates NO release, publishes NOTHING** |

## Known blockers (2026-12-02)

- **P5-B1 — `npm ci` fails in `apps/viewer`.** package.json and
  package-lock.json are out of sync (EUSAGE; ~10 peer-dependency entries
  missing from the lockfile). Desktop and headless lockfiles pass
  `npm ci --dry-run`. Until the viewer lockfile is regenerated
  (`npm install` on a machine with registry access) and committed, the
  install/typecheck/vitest/build jobs cannot succeed on a fresh GitHub
  runner. The workflows intentionally keep `npm ci`; do not switch them
  to `npm install`.
- **Windows packaging cannot be validated in this VM.** Wine 9.0 64-bit
  exists but wine32:i386 is missing and uninstallable; `electron-builder
  --win` fails with `spawn wine ENOENT`. The job is windows-only by
  design; the user builds the Windows installer himself.
- **npm audit is blocked in this VM** (403 policy_denied from the egress
  proxy). It runs as an informational step only; the OSV scan is the
  evidence. `npm audit --offline` prints "found 0 vulnerabilities" with
  NO advisory data and is never used as evidence.
- **The viewer dist hash is a moving target during v0.2.0 work.**
  Parallel P1–P4 agents edit source concurrently; the 2026-12-02
  baseline dist (`index-CdvEGHc6.js`, md5
  `7231b5c063e260d9b8057a8dadb8d4ec`) was superseded during this cycle by
  a rebuild (`index-DSZTK5xF.js`, md5 `d1b16ead7a9997eaccd1b740c79dea06`,
  mount gate PASS). The mount gate — not a frozen hash — is the control.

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
