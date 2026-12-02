# Upgrade & rollback — VIARA Imaging Workstation (B-16)

**Date:** 2026-12-01. **Status:** procedures written and tested where
noted; anything marked NOT_VERIFIED was not runnable in this VM.
**There is no auto-update** (B-16): the `electron-updater` stub was
removed from the desktop shell. Every update below is manual: install
the new package over the old one. The viewer web deployment is a
static SPA behind nginx; the desktop is an Electron app.

**What survives an upgrade (both targets):** user data is never stored
inside the application bundle. Desktop preferences live in the OS
user-data dir (`~/.config/viara-desktop/preferences.json` on Linux,
`%APPDATA%\VIARA Desktop Workstation\preferences.json` on Windows);
viewer study data lives in the browser's IndexedDB (web) and is
session-only for local file imports. An upgrade replaces the app
only — it never touches those locations. The rollback procedures
below verify exactly that.

**What an upgrade does NOT do:** it does not migrate or convert any
data (there is no data format to migrate in this prototype), and it
does not preserve a running session — close the app / finish the
review before upgrading.

---

## 1. Desktop — Linux (AppImage)

Installers produced in this VM: `apps/desktop/release/`
(see §4 for the exact artifacts of the tested build).

### Install (first time)

```bash
chmod +x "VIARA Desktop Workstation-0.1.0.AppImage"
./"VIARA Desktop Workstation-0.1.0.AppImage"   # runs in place; no install step
```

The AppImage is portable: it runs from any directory and writes
nothing next to itself (preferences go to `~/.config/viara-desktop/`).
There is no `.deb` for this release: the deb target needs a project
homepage URL and this standalone viewer has none yet (viara.net is a
parked domain — never use it as the homepage). The `.deb` target was
removed from `apps/desktop/package.json` (`build.linux.target`) until
a real homepage + maintainer email exist; re-enable it by adding
`"homepage"` and restoring `"deb"` there.

### Upgrade (AppImage → newer AppImage)

1. Close the running Workstation (or it keeps running the old
   in-memory copy — the file on disk is replaced underneath it).
2. Download the new AppImage; verify it mounts/runs (see the smoke
   check in §3) before replacing the old one.
3. Replace the old file with the new one (same filename or a new
   filename — the app does not care; shortcuts pointing at the old
   path must be updated if the name changed).
4. Launch the new AppImage; confirm the version in Help → About and
   that preferences (window size, recent paths) are intact.
5. Keep the previous AppImage file until the new one is verified —
   that file IS the rollback (§1 rollback).

### Rollback (AppImage)

1. Close the Workstation.
2. Replace the current AppImage with the previous version's file.
3. Launch; confirm the version in Help → About and that preferences
   are intact. No data restore is needed (preferences were never in
   the AppImage).

### Tested in this VM (2026-12-01)

- **Upgrade 0.1.0 → 0.1.1: PASS.** Ran the 0.1.0 AppImage headless
  (smoke exit 0, mounted, no page errors); set a marker in
  `~/.config/viara-desktop/preferences.json` (`windowBounds.width`
  1234, `lastDirectory` `/tmp/upgrade-test`); ran the 0.1.1 AppImage
  headless (smoke exit 0, log confirms `starting VIARA Desktop
  Workstation 0.1.1`, mounted, no page errors); preferences file
  after the run still read width 1234 + `lastDirectory`
  `/tmp/upgrade-test` — the new version loaded and preserved the old
  preferences.
- **Rollback 0.1.1 → 0.1.0: PASS.** Re-ran the 0.1.0 AppImage
  headless (smoke exit 0, log confirms `starting VIARA Desktop
  Workstation 0.1.0`, mounted, no page errors); preferences still
  width 1234 + `lastDirectory` `/tmp/upgrade-test`.
- **Caveat:** AppImages were run with
  `--appimage-extract-and-run` and `TMPDIR=~/tmp` because /tmp is a
  512 MB tmpfs and the extraction (~290 MB) failed there with exit
  127 on first attempt (out of space). On a normal machine the
  AppImage runs directly; no TMPDIR is needed.
- The marker was reset to defaults afterwards (width 1600,
  `lastDirectory` null) so it does not leak into the user's next run.

### Re-executed against the repacked AppImage (2026-12-01, desktop follow-up)

The second independent re-audit found the shipped AppImage bundled a
superseded viewer dist (READ-01); the AppImage was re-packed from the
new final dist (see §4) and the upgrade/rollback procedure above was
re-executed against it:

- **Upgrade 0.1.0 → 0.1.1: PASS.** Repacked 0.1.0 AppImage (md5
  `62caadf71e0d6744887bfc50b6f11724`) smoke exit 0, mounted, no page
  errors; marker set in `~/.config/viara-desktop/preferences.json`
  (`windowBounds.width` 1234, `lastDirectory` `/tmp/upgrade-test`);
  0.1.1 AppImage (md5 `a62adc6fbf2502f0990e0b339aaf5a09`) smoke exit
  0, log confirms `starting VIARA Desktop Workstation 0.1.1`,
  mounted, no page errors; preferences after the run still read
  width 1234 + `lastDirectory` `/tmp/upgrade-test`.
- **Rollback 0.1.1 → 0.1.0: PASS.** Re-ran the repacked 0.1.0
  AppImage (smoke exit 0, log confirms `starting VIARA Desktop
  Workstation 0.1.0`, mounted, no page errors); preferences still
  width 1234 + `lastDirectory` `/tmp/upgrade-test`.
- **Caveat:** same TMPDIR workaround — /tmp is a 512 MB tmpfs and
  was 98% full at the time, so extraction ran with
  `TMPDIR=~/workspace/.upgrade-test/tmp`. The 0.1.1 test AppImage
  is kept at `~/workspace/.upgrade-test/` (test-only, not shipped).
- The marker was reset to defaults afterwards (width 1600,
  `lastDirectory` null).

### Re-executed against the re-packed AppImage (2026-12-01, source delivery)

The design refresh produced a new final viewer dist (`index-DpX6Fojy.js`); the AppImage was re-packed from it (see §4) and the upgrade/rollback procedure above was re-executed against it:

- **Upgrade 0.1.0 → 0.1.1: PASS.** Re-packed 0.1.0 AppImage (md5
  `a2c20cdfa31bb87563e2a305fb766516`) smoke exit 0, mounted, no page
  errors; marker set in `~/.config/viara-desktop/preferences.json`
  (`windowBounds.width` 1234, `lastDirectory` `/tmp/upgrade-test`);
  0.1.1 AppImage (md5 `a62adc6fbf2502f0990e0b339aaf5a09`) smoke exit
  0, log confirms `starting VIARA Desktop Workstation 0.1.1`,
  mounted, no page errors; preferences after the run still read
  width 1234 + `lastDirectory` `/tmp/upgrade-test`.
- **Rollback 0.1.1 → 0.1.0: PASS.** Re-ran the re-packed 0.1.0
  AppImage (smoke exit 0, log confirms `starting VIARA Desktop
  Workstation 0.1.0`, mounted, no page errors); preferences still
  width 1234 + `lastDirectory` `/tmp/upgrade-test`.
- **Caveat:** same TMPDIR workaround — /tmp is a 512 MB tmpfs, so
  extraction ran with `TMPDIR=~/workspace/.verify-tmp`.
- The marker was reset to defaults afterwards (width 1600,
  `lastDirectory` null).

### Re-executed against the re-packed AppImage (2026-12-01, Wave 5 release/delivery)

Wave 4 produced a new final viewer dist (`index-D8krKyTt.js`, md5
`00ade9dd4d3db74df9cfba1d486a7b49`); the AppImage bundled the superseded
design-refresh dist until Wave 5 re-packed it from the current dist
(A1-01 recurrence — see §4). The AppImage was packed twice in Wave 5:
the first pack was fully verified (extraction, smoke, IPC, upgrade/
rollback), then the desktop-NOTICE step was wired into the pack chain
(`npm run generate-notice` first in every pack script, A6-10) and the
AppImage was re-packed and fully re-verified; the md5 recorded here
and in §4 is the final re-pack. The upgrade/rollback procedure above
was re-executed against the final re-packed AppImage:

- **Upgrade 0.1.0 → 0.1.1: PASS.** Re-packed 0.1.0 AppImage (md5
  `a5ed8f05fe18c2956f1dbba9869d73ad`, 128,663,723 bytes) smoke exit 0,
  mounted, no page errors, IPC abuse probes all rejected; marker set
  in `~/.config/viara-desktop/preferences.json`
  (`windowBounds.width` 1234, `lastDirectory`
  `~/workspace/verify-tmp-wave5/upgrade-test`); 0.1.1 scratch-build
  AppImage (md5 `92468b86fe4eb9170ca78309eba9deb9`, built only by
  bumping the version in a scratch copy of `apps/desktop` — no viewer
  code changed) smoke exit 0, log confirms `starting VIARA Desktop
  Workstation 0.1.1`, mounted, no page errors; preferences after the
  run still read width 1234 + `lastDirectory`
  `~/workspace/verify-tmp-wave5/upgrade-test`.
- **Rollback 0.1.1 → 0.1.0: PASS.** Re-ran the re-packed 0.1.0
  AppImage (smoke exit 0, log confirms `starting VIARA Desktop
  Workstation 0.1.0`, mounted, no page errors); preferences still
  width 1234 + `lastDirectory`
  `~/workspace/verify-tmp-wave5/upgrade-test`.
- **Caveats:** the AppImage cannot mount via FUSE in this VM, so all
  runs used `--appimage-extract-and-run` (extraction under
  `TMPDIR=~/workspace/.verify-tmp/wave5`); the IPC validation suite
  must run with a NON-hidden TMPDIR (the path validator rejects
  dot-directories — `~/workspace/.verify-tmp/...` fails 11/13
  spuriously; re-run with `TMPDIR=~/workspace/verify-tmp-wave5`
  gives 13/13 PASS). The 0.1.1 scratch build directory was deleted
  after the test (test-only, not shipped). The desktop-NOTICE
  generator (`scripts/generate-desktop-notice.mjs`) is script-relative:
  it always writes `apps/desktop/NOTICE`, so a copied desktop tree
  does not get its own NOTICE — electron-builder silently skips a
  missing `files` entry, so the extraction check in
  `docs/delivery/handover.md` §2.2b step 3 (confirm `/NOTICE` in
  `app.asar`) is the guard that catches a missing NOTICE.
- The marker was reset to defaults afterwards (width 1600,
  `lastDirectory` null).

## 2. Desktop — Windows (NSIS installer)

Installer: `apps/desktop/release/VIARA Desktop Workstation-0.1.0-setup.exe`
(see §4). Unsigned (no code-signing certificate) — Windows
SmartScreen will warn; that is expected for this prototype.

### Install (first time)

Run the `.exe`; NSIS installs to `%LOCALAPPDATA%\Programs\VIARA
Desktop Workstation` (per-user, `oneClick: false` — the installer
lets the user change the directory) and creates desktop + Start menu
shortcuts.

### Upgrade (installer → newer installer)

1. Close the running Workstation.
2. Run the newer `.exe`. NSIS detects the existing install and
   upgrades it in place (same install directory); shortcuts are
   re-created. No uninstall step is needed.
3. Launch; confirm the version in Help → About and that preferences
   (`%APPDATA%\VIARA Desktop Workstation\preferences.json`) are intact.

### Rollback (Windows)

1. Close the Workstation.
2. Run the PREVIOUS version's `.exe` (same in-place upgrade path,
   now downgrading). NSIS overwrites the install with the older
   version. Preferences are not touched by the installer.
3. Launch; confirm the version in Help → About.
4. If the previous installer is unavailable, uninstall from
   Settings → Apps and install the older `.exe` fresh — preferences
   in `%APPDATA%` survive an uninstall (NSIS does not delete them),
   but verify them after reinstalling.

### Tested in this VM (2026-12-01)

- **Windows installer: NOT PRODUCED — STILL OPEN (environment
  blocker, not a code problem).** `npm run dist:win-installer`
  builds the payload (`viara-desktop-0.1.0-x64.nsis.7z`, 123,249,724
  bytes) but fails at the makensis step: `wine: failed to load
  L"\??\C:\windows\syswow64\ntdll.dll" error c0000135` — Wine has no
  32-bit support. `wine64` 9.0 installs and runs, but
  `apt-get install -y wine32:i386` fails (exit 100,
  `pkgProblemResolver::Resolve generated breaks`): the VM's amd64
  `libzstd1` is a custom `1.5.5+dfsg2-2build1.1+hatch2` build while
  the i386 candidate is `1.5.5+dfsg2-2build1.1`, and multi-arch
  co-installable libraries require identical versions. Tried:
  adding the i386 architecture + `apt-get update` (works),
  `libc6:i386` (installs fine), wine32 twice (both fail on the
  libzstd1 skew). Downgrading the VM's libzstd1 was NOT attempted —
  it is a core library of the shared VM image and outside this task.
  **Fix on a normal machine:** `dpkg --add-architecture i386 &&
  apt-get update && apt-get install -y wine32:i386`, then
  `npm run dist:win-installer`. The 190,430-byte `.exe` stub left by
  the failed run was deleted (it is only the NSIS exehead, not an
  installer). **Wave 5 re-attempt (2026-12-01, same VM):**
  `npm run dist:win-installer` run once more — same failure at the
  makensis step (`wine: failed to load
  L"\\??\\C:\\windows\\syswow64\\ntdll.dll" error c0000135`,
  `failedTask=build`, exit 1). The payload rebuilt from the current
  dist (`viara-desktop-0.1.0-x64.nsis.7z`, 123,267,251 bytes); the
  190,477-byte `.exe` stub left by this run was deleted (NSIS exehead
  only, not an installer). B-16 remains STILL FAILING. The Windows upgrade/rollback steps above are therefore
  NOT_VERIFIED end to end; they follow NSIS's standard in-place
  upgrade behaviour and must be run once on a Windows machine.

## 3. Desktop — smoke check after any install / upgrade / rollback

The check proves the installed app actually mounts the viewer (not
just that the file exists). Run headless under Xvfb on Linux; on
Windows run the installed app and confirm "Viewer ready" appears.

```bash
# Linux, headless (AppImage or unpacked binary):
VIARA_DESKTOP_SMOKE_TEST=1 ELECTRON_DISABLE_SANDBOX=1 xvfb-run -a \
  ./"VIARA Desktop Workstation-0.1.0.AppImage" --appimage-extract-and-run
# Exit 0 + DESKTOP_SMOKE_TEST_RESULT {"mounted":true,"pageErrors":[],
# "ipcAbuseProbesAllRejected":true} = the installed app mounts cleanly.
```

On a normal (non-root) machine the `ELECTRON_DISABLE_SANDBOX=1` /
`--no-sandbox` is not needed; it is only for this VM running as root.

## 4. Artifacts of the tested build (2026-12-01)

- Linux AppImage (0.1.0, shipped): `apps/desktop/release/VIARA
  Desktop Workstation-0.1.0.AppImage`, **128,663,723 bytes**, md5
  `a5ed8f05fe18c2956f1dbba9869d73ad`, sha256
  `666c4bafc4f25b70cecb0164c6305ec669c129d980360a05c7774c24f7be828e`,
  built by `npm run dist:linux`
  (exit 0) from the Wave 4 final viewer dist `index-D8krKyTt.js` (md5
  `00ade9dd4d3db74df9cfba1d486a7b49`). Verified by extraction:
  the embedded bundle name + md5 match the final dist exactly and
  the full embedded `viewer-dist/` is byte-identical to
  `apps/viewer/dist/` (`diff -rq` clean). The desktop-shell NOTICE
  ships inside the AppImage (`app.asar` lists `/NOTICE`) and the
  viewer NOTICE is in the embedded `viewer-dist/NOTICE`. Headless smoke on the
  packaged AppImage: exit 0, mounted, no page errors, IPC abuse
  probes all rejected. (This replaces the previous 0.1.0 AppImage
  recorded here — 128,647,354 bytes, md5
  `a2c20cdfa31bb87563e2a305fb766516`, bundled
  `index-DpX6Fojy.js` — the design-refresh repack; the one before
  that bundled the superseded dist `index-DhlDSfUH.js`,
  md5 `c86e028e75fbd934d406ca61f44505c1`; see READ-01 in
  `docs/validation/independent-audit/REAUDIT_FINDINGS.md`.)
- Upgrade-test 0.1.1 AppImage (test-only, not shipped):
  `VIARA Desktop Workstation-0.1.1.AppImage`, 128,647,333 bytes,
  md5 `a62adc6fbf2502f0990e0b339aaf5a09`. Built by temporarily
  bumping `apps/desktop/package.json` `version` to 0.1.1 and
  restoring it to 0.1.0 afterwards; the package.json version is
  0.1.0 in the final state. Test copy kept at
  `~/workspace/.upgrade-test/` (this run; /tmp was 98% full, so
  the test copy lives in the workspace instead of
  `/tmp/upgrade-test/`).
- Windows NSIS installer: **not produced** (see §2). Payload
  intermediate `apps/desktop/release/viara-desktop-0.1.0-x64.nsis.7z`
  (123,249,724 bytes) was built; the failed-run `.exe` stub was
  deleted.
- `.deb`: not produced by design — target removed from
  `build.linux.target` (needs a real project homepage; see §1).
- Viewer regression at this point: `npx tsc -b` exit 0; Vitest
  **533/533 PASS** (24 files). Desktop: `typecheck` exit 0,
  `test:ipc-validation` **13/13 PASS**, `smoke` exit 0,
  `test:mount` exit 0, `pack:linux` exit 0, `dist:linux` exit 0.

### Re-executed against the re-packed AppImage (2026-12-02, Phase 5 — final dist `index-CdvEGHc6.js`)

Phase 5 re-packed the AppImage from the final dist after applying npm
overrides (`minimatch@11.0.8`, `tar@8.0.2` in `apps/desktop/package.json`;
post-override OSV scan: viewer 0/261, desktop 0/266 — 0 hits) and re-executed
the procedure above against the new pack:

- **Upgrade 0.1.0 → 0.1.1: PASS.** Phase 5 0.1.0 AppImage (128,761,832 bytes,
  md5 `3cf57e84ba897685eb6928f80374a480`, sha256
  `7165479f91cbe5b33f9b188eadd9fee870258819c4aae6e3289a9c807c464d18`) smoke
  exit 0, mounted, no page errors, IPC abuse probes all rejected; marker set
  in `~/.config/viara-desktop/preferences.json` (`windowBounds.width` 1234,
  `lastDirectory` `~/workspace/verify-tmp-phase5/upgrade-test`); 0.1.1
  scratch-build AppImage (128,897,412 bytes, md5
  `b7699b4bd890aa1bf2eda423e649ce47`, built by bumping the version in a scratch
  copy of `apps/desktop` — no viewer code changed) smoke exit 0, log confirms
  `starting VIARA Desktop Workstation 0.1.1`, mounted, no page errors;
  preferences after the run still read width 1234 + `lastDirectory`
  `~/workspace/verify-tmp-phase5/upgrade-test`.
- **Rollback 0.1.1 → 0.1.0: PASS.** Re-ran the Phase 5 0.1.0 AppImage (smoke
  exit 0, log confirms `starting VIARA Desktop Workstation 0.1.0`, mounted,
  no page errors); preferences still width 1234 + `lastDirectory`
  `~/workspace/verify-tmp-phase5/upgrade-test`.
- **Uninstallation + data preservation: PASS.** Deleting the AppImage file
  leaves `~/.config/viara-desktop/preferences.json` intact and no residue
  next to the AppImage (tested on a copy; the shipped AppImage was not deleted).
- **Caveats:** the AppImage cannot mount via FUSE in this VM, so all runs used
  `--appimage-extract-and-run` (extraction under
  `TMPDIR=~/workspace/.verify-tmp/phase5`); the IPC validation suite ran with
  a NON-hidden TMPDIR (`~/workspace/verify-tmp-phase5`, 15/15 PASS). The 0.1.1
  scratch build directory was kept at
  `~/workspace/verify-tmp-phase5/upgrade-test/` (test-only, not shipped).
  The embedded `viewer-dist/` in the 0.1.0 AppImage is byte-identical to
  `apps/viewer/dist/` (`diff -rq` clean; bundle md5 `7231b5c0…`).
- The marker was reset to defaults afterwards (width 1600, `lastDirectory` null).
- **File associations (new finding):** the AppImage's `.desktop` file declares
  no `MimeType=` entry and the shell handles no file argument — `.dcm` files
  open from inside the app only. Recorded as a known limitation, not a pack failure.

## 5. Web deployment — Docker (viewer + Orthanc + mock gateway)

**NOT_VERIFIED in this VM (no Docker): the whole section below is a
procedure to run on a Docker host, not a tested result.**

### Upgrade (viewer image rebuild)

```bash
cd <project-root>
docker compose -f deployment/docker-compose.yml down        # stops viewer + orthanc; named volume orthanc-test-data is KEPT
docker compose -f deployment/docker-compose.yml up --build -d
curl -s http://127.0.0.1:8080/config.json   # confirm the rendered config (DICOMweb base URL, mode)
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/   # expect 200
```

### Rollback (viewer image)

The viewer image is built locally as `viara-viewer:test` (not pulled
from a registry), so "the previous image" only exists if it was
tagged before the rebuild:

```bash
docker image tag viara-viewer:test viara-viewer:previous   # BEFORE upgrading, every time
# ... upgrade ...
docker compose -f deployment/docker-compose.yml down
docker image tag viara-viewer:previous viara-viewer:test
docker compose -f deployment/docker-compose.yml up -d     # --build NOT passed: reuses the tagged image
```

Without the `previous` tag there is no viewer rollback except
rebuilding from the previous source checkout.

### Data safety

- `docker compose down -v` DELETES the Orthanc test data (named
  volume `orthanc-test-data`). Never use `-v` for an upgrade or a
  rollback. The plain `down` above keeps the volume.
- The viewer itself is stateless (static files + runtime
  `config.json`); there is no viewer data to back up. The Orthanc
  volume holds only synthetic test studies in this deployment; back
  it up (`docker run --rm -v viara-viewer-test-orthanc-data:/data
  -v "$PWD":/backup alpine tar czf /backup/orthanc-data.tgz -C /data .`)
  before any upgrade that touches the Orthanc service.

### Tested in this VM

- None of §5 was run here: no Docker in this VM (`docker compose
  up`, `nginx -t`, the Orthanc DICOMweb plugin, and the rendered
  `config.json` served from nginx are all NOT_VERIFIED). The
  entrypoint script itself (`deployment/nginx/40-viara-config.sh`)
  IS tested: `bash deployment/scripts/test-entrypoint-config.sh`
  (26/26 PASS under dash and BusyBox sh, incl. adversarial
  quote/backslash/newline/control-byte values).

## 6. Versioning rule (so upgrade/rollback stay possible)

- Every shipped desktop build bumps `apps/desktop/package.json`
  `version` (semver); the installer filename carries the version
  (`VIARA Desktop Workstation-<version>-setup.exe`,
  `...-<version>.AppImage`).
- Keep the previous version's installer file alongside the new one
  until the new one is verified on the target machine. A rollback
  needs the old installer — without it, "rollback" is a rebuild.
- The web viewer has no versioned image tag in this deployment
  (`viara-viewer:test`); tag `viara-viewer:previous` before every
  upgrade (§5) or the rollback path does not exist.
