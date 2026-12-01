# 37 — Production Package Acceptance (W6, Phase 15)

**Auditor:** independent workstream W6 (did not build this code).
**Date:** 2026-12-01.
**Audited dist:** `apps/viewer/dist/assets/index-DpX6Fojy.js`, md5 `81e952c233c0cc0323137fa7de9a6034`.
**Verdict: REJECTED — the shipped production package does not contain the audited product.**

## 1. Acceptance checklist

| # | Criterion | Result | Evidence |
|---|---|---|---|
| 1 | Package contains the audited dist (`index-DpX6Fojy.js`, md5 `81e952c2…`) | **FAIL** | Shipped AppImage embeds `index-DhlDSfUH.js`, md5 `17cf1578d34a7bb1f1c5ef0ba71bbfa7` (pre-redesign v7 dist). `diff -rq` vs `apps/viewer/dist/` differs. Same stale bundle in `apps/desktop/viewer-dist/` and `release/linux-unpacked/`. READ-01 recurred. |
| 2 | Package mounts and runs cleanly from a clean directory | **PASS** | Extracted AppImage, isolated profile, `xvfb-run`: exit 0, mounted, 0 page errors, `Viewer ready`, preload bridge present. |
| 3 | Package does not depend on dev servers / source dirs / developer paths | **PASS** | Packaged app loads `file://…/viewer-dist/index.html`; no `localhost:5173` contact; no developer absolute path observed. |
| 4 | Package contains all required assets (no missing files) | **PASS** | No missing-asset errors in the smoke log; the AppImage is self-contained (Electron + embedded dist). |
| 5 | Package is signed / integrity-verifiable | **FAIL** | No code signing (no certificate exists). No checksum published with the AppImage. A customer cannot verify what they downloaded. (A6-04.) |
| 6 | Windows installer exists and matches the audited dist | **FAIL** | No `.exe`. Only `viara-desktop-0.1.0-x64.nsis.7z` (123,249,724 B) — an NSIS payload intermediate. B-16 open. |
| 7 | macOS installer exists and matches the audited dist | **FAIL** | No macOS package of any kind. B-16 open. |
| 8 | Upgrade preserves user data (prefs) | **PASS (Linux, re-executed)** | 0.1.0 → scratch 0.1.1 → 0.1.0, marker prefs preserved both ways (doc 36). |
| 9 | Rollback path exists on all supported platforms | **FAIL** | Linux mechanical PASS; Windows/macOS have no rollback path; Docker untested. (Doc 36 §4.) |
| 10 | No stale artifacts in the release tree | **FAIL** | `release/linux-unpacked/` bundles the stale dist; `win-unpacked/` is gone (V3-02 resolved) but the stale-dist risk moved into the AppImage itself. |
| 11 | Desktop IPC / sandbox controls present in the shipped package | **PASS** | Live smoke on the shipped AppImage: 3/3 IPC abuse probes REJECTED; `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false` in the shipped `main.ts` (verified by extraction + source). |
| 12 | Version identification | **PASS (weak)** | The app logs `starting VIARA Desktop Workstation 0.1.1` / `0.1.0` on startup; the embedded dist's bundle hash is the only reliable version identifier for the viewer itself, and it is **not** surfaced in the UI. |

**Score: 5 PASS / 7 FAIL (of 12 criteria).**

## 2. What a release gate must check (and currently does not)

The READ-01 recurrence happened because no release step verifies the embedded bundle. Before any package is accepted, the following must all pass — mechanically, not by inspection:

1. `md5sum` of the bundle inside the packaged artifact equals the audited dist md5 (`81e952c233c0cc0323137fa7de9a6034` for this release).
2. `diff -rq` between the packaged `viewer-dist/` and `apps/viewer/dist/` is clean.
3. Mount gate (`scripts/mount-gate.mjs --skip-build`) passes against the **extracted packaged dist**, not just the source dist.
4. Smoke test passes from a clean directory with an isolated profile (exit 0, mounted, 0 page errors).
5. IPC abuse probes pass (at least the three W6 probes: `/etc/passwd`, relative path, dotfile).
6. A checksum (SHA-256) of the package is published alongside it.

W6 proved steps 1–4 are achievable: the scratch 0.1.1 build (built outside the project tree, `~/workspace/.verify-tmp/w6/desktop-011`) embeds the audited dist byte-identically and passes the smoke test. The capability exists; the gate does not.

## 3. Acceptance decision

**REJECTED.** The shipped Linux AppImage is not the audited product (criterion 1 fails), there is no signed or checksummed package (criterion 5), and two of the three target platforms have no package at all (criteria 6–7). The package must be re-packed from the audited dist, re-verified against the gate in §2, and re-submitted. Windows and macOS remain out of scope for acceptance until installers exist (B-16).

This rejection is independent of the viewer code quality: the audited dist itself passed its mount gate and the headless security probes (doc 31). The failure is in **packaging and release process**, not in the viewer logic — which is exactly why the gate in §2 must be mechanical.
