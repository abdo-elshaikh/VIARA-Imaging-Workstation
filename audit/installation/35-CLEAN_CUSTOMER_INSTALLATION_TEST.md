# 35 — Clean Customer Installation Test (W6, Phase 15)

**Auditor:** independent workstream W6 (did not build this code).
**Date:** 2026-12-01.
**Audited dist:** `apps/viewer/dist/assets/index-DpX6Fojy.js`, md5 `81e952c233c0cc0323137fa7de9a6034` (verified unchanged before and after this workstream).
**Verdict: FAIL — the shipped Linux package bundles a superseded viewer build (READ-01 recurred). A clean install works mechanically, but it installs the wrong version of the viewer. Windows and macOS packages do not exist.**

## 1. What was tested

The actual deliverable, outside the dev environment, as far as this VM allows:

| Artifact | Result |
|---|---|
| Linux AppImage `apps/desktop/release/VIARA Desktop Workstation-0.1.0.AppImage` (128,647,333 bytes, md5 `62caadf71e0d6744887bfc50b6f11724`) | Exists. Extracts cleanly. **Embeds the pre-redesign dist** — see §2. |
| Windows installer | **Does not exist.** Only `viara-desktop-0.1.0-x64.nsis.7z` (123,249,724 bytes, dated 2026-12-01 08:50) — an NSIS payload intermediate, not an installer. No `.exe`. |
| macOS installer | **Does not exist.** No `.dmg`, no `.pkg`, no macOS build of any kind. |
| `.deb` / `.rpm` | None (target removed by design — needs a real homepage). |
| Web dist (for nginx/Docker deployment) | `apps/viewer/dist/` — the audited dist, mount-gate PASS on the exact files (see §3). |

## 2. AppImage extraction — READ-01 RECURRED

Extraction (2026-12-01, `~/workspace/.verify-tmp/w6/appimage`):

```
./"VIARA Desktop Workstation-0.1.0.AppImage" --appimage-extract   # exit 0
md5sum squashfs-root/resources/app.asar.unpacked/.../index-*.js
```

- Embedded bundle: **`index-DhlDSfUH.js`, md5 `17cf1578d34a7bb1f1c5ef0ba71bbfa7`** — the **pre-redesign (v7) dist**.
- Audited dist: **`index-DpX6Fojy.js`, md5 `81e952c233c0cc0323137fa7de9a6034`**.
- `diff -rq` between the extracted `viewer-dist/` and `apps/viewer/dist/` **differs** (bundle + stylesheet + `index.html`).
- The same stale bundle is in `apps/desktop/viewer-dist/` and `apps/desktop/release/linux-unpacked/`.

This is READ-01 recurring against the new dist: the design refresh (2026-12-01) changed the dist and nobody re-packed the AppImage. The defect is **process, not capability** — W6 proved a re-pack works (§4).

**Consequence:** a customer installing the shipped AppImage gets the old toolbar/header (pre-redesign icons, pre-redesign CSS), not the audited build. Every verification claim attached to the new dist (mount gate, 533/533 Vitest, modes 25/25, the design-refresh verification) does **not** apply to what the customer actually runs.

## 3. Clean-install smoke test (isolated profile)

Procedure (2026-12-01): extract the AppImage to a clean directory, run with an isolated `XDG_CONFIG_HOME` and `TMPDIR=~/workspace/.verify-tmp/w6` under `xvfb-run`, no dev servers running, no source tree on the path.

| Step | Result |
|---|---|
| Extract to clean dir | exit 0 |
| First launch (0.1.0 AppImage) | exit 0, `mounted: true`, **0 page errors**, `Viewer ready`, mode flag present, preload bridge (`window.viaraDesktop`) present |
| IPC abuse probes from the sandboxed renderer | `/etc/passwd` → REJECTED (not dialog-chosen); relative path → REJECTED (must be absolute); `~/.ssh/id_ed25519` → REJECTED (dotfile) |
| Dev-server independence | The packaged app loads `file://…/viewer-dist/index.html`; no `localhost:5173` dev server is contacted. `VIARA_VIEWER_DEV` is unset in the packaged environment. |
| Developer absolute paths | None observed in the packaged app's runtime behaviour; the embedded dist uses relative base (`'./'`). |
| Missing native binaries / unpackaged assets | None observed — the AppImage is self-contained (Electron + embedded dist). No missing-asset errors in the smoke log. |
| Undocumented env vars | None required for the packaged app to start and mount. |

**Caveats (honest limits):**
- All runs here were as **root** with `ELECTRON_DISABLE_SANDBOX=1` (the VM has no non-root user session with a display). A run under **ordinary user permissions is NOT_VERIFIED** — the sandbox, the user-data dir (`~/.config/viara-desktop/`) creation, and file-dialog behaviour under a real user account have not been exercised.
- **File associations:** the AppImage contains a `.desktop` file, but association/shortcut behaviour was **not tested on a real desktop** (no desktop environment in this VM beyond Xvfb). Whether double-clicking a `.dcm` file opens the viewer is NOT_VERIFIED.
- **Offline operation:** the AppImage starts and mounts with no network (no dev server, no gateway contacted at startup). Loading a study from a PACS obviously requires the network; local file import works offline by design (not separately re-run by W6 — the smoke test covers startup only).
- **Restart:** the app was run, closed, and re-run in the upgrade test (§5) — preferences persisted across restarts in the isolated profile. A clean-restart-with-study test (does a locally imported study survive a restart?) was not run: local imports are not persisted as images (only annotation records are), so there is nothing to restore — see doc 31 §6.
- **PACS config:** the packaged app reads `viewer-dist/config.json` at startup (`dicomwebBaseUrl`, `viewerMode`). No live PACS was configured or contacted in this test (deployment paused; no live gateway).

## 4. Re-pack proof (scratch build, project tree untouched)

To determine whether the stale dist is a capability failure or a process failure, W6 built a scratch 0.1.1 AppImage **outside the project tree** (`~/workspace/.verify-tmp/w6/desktop-011`, hardlink copy of `apps/desktop`, version bumped to 0.1.1 in the copy only; the original `apps/desktop/package.json` was verified still 0.1.0, md5 `fd113521f6816a5498d7eb3386da30fb`):

- Build: exit 0, 128,647,356 bytes, md5 `ec85b2f03355b749e2c8d0c23c7f3b2b`.
- Extracted embedded bundle: **`index-DpX6Fojy.js`, md5 `81e952c233c0cc0323137fa7de9a6034`** — the audited dist.
- `diff -rq` between the scratch `viewer-dist/` and `apps/viewer/dist/`: **clean (byte-identical)**.
- Smoke on the scratch build: exit 0, mounted, 0 page errors.

**Conclusion:** re-packing from the audited dist works. The shipped AppImage is stale because the release step was not re-run after the design refresh, not because the build is broken. The fix is to re-run the pack step and re-verify the embedded bundle md5 before any release — and to make that md5 check part of the release gate (it currently is not, which is why this recurred).

## 5. Upgrade / rollback — summary (full detail in doc 36)

Re-executed 2026-12-01 with isolated profiles: 0.1.0 AppImage smoke → marker prefs set (`windowBounds.width` 1234, `lastDirectory` `/tmp/upgrade-test`) → **0.1.1 scratch AppImage smoke PASS, prefs preserved** → **rollback to 0.1.0 smoke PASS, prefs preserved**. Linux AppImage upgrade/rollback: **PASS**. Caveat: the 0.1.1 artifact is W6's scratch build, not a shipped artifact; the shipped 0.1.0 still bundles the old dist. Windows upgrade/rollback: **NOT_VERIFIED** (no installer). Docker upgrade/rollback: **NOT_VERIFIED** (no Docker in this VM).

## 6. Uninstallation

- Linux AppImage: there is no installer and no uninstaller — "uninstall" is deleting the AppImage file and the user-data dir (`~/.config/viara-desktop/`). W6 verified the user-data dir location (`preferences.json` lives there) but did **not** delete a real user's data (no real user profile was used; all runs used isolated `XDG_CONFIG_HOME`). No uninstall script exists. Deleting the AppImage does **not** delete the user-data dir (preferences + any persisted study records remain) — that is standard AppImage behaviour, but it means patient annotation records in IndexedDB (inside the Electron profile) survive "uninstall" unless the profile is also deleted. For a clinical device this needs a documented data-removal step.
- No Windows/macOS uninstall path exists to test.

## 7. What could not be verified (and why)

| Item | Why |
|---|---|
| Ordinary-user-permission run | All runs as root in this VM; no non-root desktop session available. |
| File associations / shortcuts on a real desktop | No desktop environment beyond Xvfb. |
| Windows NSIS / macOS installers | Do not exist on disk; Windows build is environment-blocked (Wine lacks 32-bit support; `wine32:i386` uninstallable). |
| Docker-based installation / upgrade | No Docker in this VM (`docker: command not found`). |
| Live PACS configuration against the packaged app | Deployment paused; no live gateway. |
| Clean restart with a real clinical study | No clinical data; local imports are not persisted as images by design. |

## 8. Verdict

**FAIL.** The Linux AppImage installs and runs cleanly, but it installs the wrong build of the viewer (pre-redesign dist, READ-01 recurred). Until the AppImage is re-packed from the audited dist and the embedded bundle md5 is verified as a release gate, the production package does **not** match the audited product. Windows and macOS have no installable package at all (B-16 open).
