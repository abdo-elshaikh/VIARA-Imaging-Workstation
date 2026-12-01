# 36 — Upgrade and Rollback Validation (W6, Phase 15)

**Auditor:** independent workstream W6 (did not build this code).
**Date:** 2026-12-01.
**Audited dist:** `apps/viewer/dist/assets/index-DpX6Fojy.js`, md5 `81e952c233c0cc0323137fa7de9a6034`.
**Verdict: PARTIAL — Linux AppImage upgrade/rollback PASS when re-executed by W6; overall rollback readiness FAILED because the shipped package is stale (READ-01) and Windows has no rollback path at all.**

## 1. Procedure re-executed by W6 (2026-12-01)

The documented upgrade/rollback procedure (`docs/delivery/upgrade-rollback.md`) was re-executed against the actual artifacts, with isolated profiles (`XDG_CONFIG_HOME` under `~/workspace/.verify-tmp/w6`, `TMPDIR=~/workspace/.verify-tmp/w6`, `xvfb-run`). Synthetic data only. No live server, no real user profile.

| Step | Artifact | Result |
|---|---|---|
| 1. Baseline smoke | Shipped 0.1.0 AppImage (128,647,333 B, md5 `62caadf71e0d6744887bfc50b6f11724`) | exit 0, mounted, 0 page errors, `Viewer ready` |
| 2. Set marker prefs | In the isolated profile: `windowBounds.width` = 1234, `lastDirectory` = `/tmp/upgrade-test` (written via the app's own preferences path) | Set, verified in `preferences.json` |
| 3. Upgrade | Scratch 0.1.1 AppImage built by W6 from the audited dist (128,647,356 B, md5 `ec85b2f03355b749e2c8d0c23c7f3b2b`; project tree untouched — build lived in `~/workspace/.verify-tmp/w6/desktop-011`) | exit 0, log confirms `starting VIARA Desktop Workstation 0.1.1`, mounted, 0 page errors |
| 4. Verify prefs after upgrade | Same isolated profile | **PRESERVED** — `windowBounds.width` 1234, `lastDirectory` `/tmp/upgrade-test` |
| 5. Rollback | Shipped 0.1.0 AppImage again, same profile | exit 0, log confirms version 0.1.0, mounted, 0 page errors |
| 6. Verify prefs after rollback | Same isolated profile | **PRESERVED** — width 1234, `/tmp/upgrade-test` |

**Linux AppImage upgrade/rollback: PASS** (mechanical). The preference store is version-tolerant: unknown keys are dropped, corrupt JSON falls back to defaults, and the schema (window bounds, last directory, recent paths, DICOMweb base URL) did not change between 0.1.0 and 0.1.1.

## 2. Caveats on the PASS

- The 0.1.1 artifact is **W6's scratch build, not a shipped artifact**. It proves the upgrade path works and that a re-pack from the audited dist is possible; it does not prove that a shipped 0.1.1 exists. The shipped 0.1.0 still bundles the pre-redesign dist (READ-01), so "upgrading" a customer from the shipped 0.1.0 to a re-packed 0.1.1 would also silently change the viewer build — which is the desired outcome here, but it means the upgrade has never been exercised as a *shipped* artifact.
- **No data migration was exercised** beyond preferences. There is no database migration in the desktop app (preferences JSON only; study data lives in the renderer's IndexedDB, which is keyed by StudyInstanceUID and has no versioned migration). A future IndexedDB schema change has no tested migration path — the `viara-viewer` database is opened at version 1 with no upgrade handler tested.
- **No clinical data was at risk**: only synthetic phantom data and marker preferences were used. The upgrade/rollback did not destroy the marker prefs; whether it preserves *patient annotation records* in IndexedDB across an AppImage upgrade was **not** tested (the Electron profile dir is separate from the AppImage, so it should survive, but that was not exercised — the smoke tests used fresh isolated profiles per run except for the shared profile in this sequence, and no study record was seeded in that profile).
- All runs as root (see doc 35 §3 caveats); ordinary-user upgrade behaviour is NOT_VERIFIED.

## 3. What was NOT executed

| Path | Status | Why |
|---|---|---|
| Windows upgrade / rollback | **NOT_VERIFIED** | No Windows installer exists (only the `nsis.7z` payload intermediate). There is nothing to upgrade from or roll back to. B-16 open. |
| macOS upgrade / rollback | **NOT_VERIFIED** | No macOS package exists at all. |
| Docker upgrade / rollback | **NOT_VERIFIED** | No Docker in this VM (`docker: command not found`). The compose file defines named volumes (`orthanc-test-data`) and a `healthcheck` for Orthanc, but the stack was never brought up, never upgraded, never rolled back. The documented Docker upgrade path (`docker compose pull` + `up -d`) is untested. |
| Web (nginx) upgrade / rollback | **NOT_VERIFIED as a deployment** | The dist itself is static files; "upgrade" is replacing `apps/viewer/dist/` and "rollback" is restoring the previous dist. W6 verified the dist is served correctly from a test nginx (doc 31 §4) but never performed a live swap/rollback on a running server (deployment paused). |
| Downgrade with a newer IndexedDB schema | **NOT_VERIFIED** | No schema version exists beyond v1; nothing to downgrade. |

## 4. Rollback readiness

| Dimension | Verdict |
|---|---|
| Linux AppImage (mechanical) | **PASS** — re-executed 0.1.0 → 0.1.1 → 0.1.0, prefs preserved, both versions mount cleanly. |
| Linux AppImage (as shipped) | **FAIL** — the shipped 0.1.0 bundles a superseded dist; rolling back to it installs the wrong viewer build. |
| Windows | **FAILED** — no installer, no rollback path. |
| macOS | **FAILED** — no package, no rollback path. |
| Docker | **NOT_VERIFIED** — never run. |
| Web/nginx | **NOT_VERIFIED as a deployment** — static-file swap is trivial in principle, untested live. |
| **Overall rollback readiness** | **FAILED** — a release cannot be rolled back on Windows/macOS at all, and the only shippable Linux artifact is stale. |

## 5. Required corrections

1. Re-pack the AppImage from the audited dist and verify the embedded bundle md5 as a release gate (READ-01 — blocks any release).
2. Produce a Windows installer (B-16) and exercise its upgrade/rollback before claiming Windows support.
3. Exercise a Docker upgrade/rollback on a machine with Docker, including the Orthanc volume, before claiming the Docker deployment is upgradeable.
4. Seed a study record in the upgrade profile and verify IndexedDB annotation records survive an AppImage upgrade (not just preferences).
5. Document the data-removal step for uninstall (IndexedDB records survive AppImage deletion — see doc 35 §6).
