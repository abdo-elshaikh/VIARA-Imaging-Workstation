# VIARA Desktop Workstation — Electron shell (M3)

Advanced desktop app for radiologists: the full viewer (measurements,
MPR/3D, segmentation, registration, comparison, hanging protocols) in
a native shell with local DICOM file/folder open and locally persisted
preferences. **Not for diagnostic use** — same ENGINEERING_PROTOTYPE
status as the viewer.

## How it reuses the viewer (no fork)

The shell loads the **shared viewer core** — it never copies viewer
source and never edits `apps/viewer/`:

- **Production / packaged:** `scripts/copy-viewer-dist.mjs` copies the
  viewer's production build (`apps/viewer/dist/`, a build artifact) to
  `apps/desktop/viewer-dist/`, which electron-builder ships as an
  extra resource. The main process loads
  `viewer-dist/index.html?mode=desktop` from `process.resourcesPath`.
- **Dev:** `npm run dev` loads the viewer dev server
  (`http://localhost:5173/?mode=desktop`) — run `npm run dev` in
  `apps/viewer/` first.
- **Unpackaged run:** `npm start` loads the real `apps/viewer/dist/`
  directly (no copy step).

Because the loaded bundle is the viewer's own `dist/`, the `events`
polyfill alias, Cornerstone decode workers, and WASM decoders travel
unchanged, and the rendering host is Chromium — the same engine the
viewer was headless-verified in. **Standing rule (from Milestone H):
always mount-check the exact dist before shipping; never ship an
unchecked rebuild.**

What the shell adds (all in `apps/desktop/src/`):

| File | What it does |
|---|---|
| `main.ts` | BrowserWindow + menu (File > Open DICOM Files/Folder), native dialogs + validated file reads over IPC (B-04: dialog allow-list, DICOM extension + DICM magic, no symlinks/dotfiles), window-bounds persistence, `?mode=desktop` flag, sandboxed renderer (`sandbox: true`), Electron smoke test (incl. live IPC abuse probes) |
| `preload.ts` | Context-isolated bridge: the only API the renderer gets is `window.viaraDesktop` (open dialogs, read file bytes, preferences, app info). No Node in the renderer. |
| `preload-api.d.ts` | Types for `window.viaraDesktop`, shared with the viewer when it adopts the bridge |
| `preferences.ts` | Shell preferences as JSON in the OS user-data dir (`preferences.json`): window bounds, last folder, recent paths (max 10, paths only), remembered DICOMweb base URL. Corrupt files fall back to defaults. No patient data is stored here. (B-16: the `autoUpdateEnabled` preference was removed with the auto-update stub.) |

## The `mode=desktop` flag — and what it does NOT do yet

The shell forces desktop mode two ways: the loaded URL carries
`?mode=desktop`, and the preload exposes `window.viaraDesktop.mode ===
'desktop'`. **The viewer does not consume either yet** — `apps/viewer`
was not edited in this workstream, and there is no mode-aware UI in
the viewer today. Adopting the flag in the viewer (e.g. desktop-only
affordances, native file open wired into the import flow) is a viewer
change for a later step. Until then the flag is carried, not acted on.

Likewise, the native dialog returns **paths** and the preload can read
**bytes** (`readDicomFile`), but the viewer's import flow still takes
browser `File` objects — wiring the bridge into the import flow is
also a later viewer change. The shell side is real and complete; the
renderer side is pending.

## Run

```bash
cd apps/desktop
npm install          # installs Electron 45.5.0 (~118 MB binary download) + electron-builder
npm run typecheck    # tsc --noEmit
npm start            # build main process, load apps/viewer/dist in a window
npm run dev          # same, but loads the viewer dev server (run apps/viewer `npm run dev` first)
npm run smoke        # headless mount-check under Xvfb (see below)
npm run test:mount   # fallback payload mount-check (headless Chromium, no Electron)
```

## Build / package

```bash
npm run pack:linux          # unpacked Linux dir in release/linux-unpacked/ (no installer)
npm run dist:linux          # Linux AppImage (no .deb for this release — see docs/delivery/upgrade-rollback.md §1: the deb target needs a project homepage URL and viara.net is a parked domain)
npm run dist:win            # unpacked Windows dir in release/win-unpacked/ (no installer)
npm run dist:win-installer  # Windows NSIS installer (.exe)
```

Each script rebuilds the main process and re-copies the viewer `dist/`
first. Every pack also regenerates the desktop-shell third-party
notices (`apps/desktop/NOTICE`, via `npm run generate-notice`) before
anything else, so the AppImage always ships a current NOTICE (A6-10). **Prerequisites:** Node.js 22+ and npm (built here with Node
24.22.1); run `npm install` in `apps/desktop` first — it downloads the
Electron 45.5.0 binary. **Building the Windows installer on a Windows
machine:** `cd apps/desktop && npm run dist:win-installer` — no
separate NSIS install is needed, electron-builder downloads the NSIS
toolchain itself on first run. The installer will be **unsigned**
without a code-signing certificate (Windows SmartScreen will warn —
expected for this prototype). The Windows installer is built on Linux by electron-builder
**via Wine** (`makensis` runs under Wine). Wine 9.0 (`wine64`) IS
installed in this VM (2026-12-01), but `dist:win-installer` still
fails: makensis is a 32-bit Windows binary and Wine has no 32-bit
support without `wine32:i386`, which cannot be installed here — the
VM's amd64 `libzstd1` is a custom `+hatch2` build and multi-arch
co-install requires identical versions (see Validation below and
`docs/delivery/upgrade-rollback.md` §2). On a normal machine:
`dpkg --add-architecture i386 && apt-get update && apt-get install
-y wine32:i386`, then `npm run dist:win-installer`. A **signed**
installer needs a code-signing certificate, which this project does
not have — unsigned installers trigger Windows SmartScreen warnings.

**Updates are manual — there is no auto-update (B-16, 2026-12-01).**
The inert `electron-updater` stub was removed (dependency included):
no feed URL, no update server, no signing key, and the app never
checks for, downloads, or applies an update. To update, download the
new installer / AppImage and install it over the old version
— see `docs/delivery/upgrade-rollback.md` for the tested upgrade and
rollback procedures. Preferences (window bounds, recent paths) live
in the OS user-data dir and survive an upgrade.

## Validation in this VM (2026-12-01)

Framework decision (Electron vs Tauri, with evidence gathered here):
`docs/delivery/desktop-framework-decision.md` — Electron chosen because
Tauri cannot build in this VM (no Rust toolchain; WebKitGTK dev libs
absent and not installable via apt).

- `npm install` (Electron 45.5.0): **PASS** — 291 packages in 28 s;
  Electron binary (~118 MB) downloaded from GitHub releases;
  `node_modules` 129 MB. `npx electron --no-sandbox --version` →
  **v45.5.0** (Electron 45.5.0 / Chrome 156.0.8078.109 at runtime).
  Note: this VM runs as root, so Electron needs
  `ELECTRON_DISABLE_SANDBOX=1` / `--no-sandbox` here; normal user
  installs need neither.
- `npm run typecheck`: **PASS** (tsc clean).
- `npm run smoke` (Electron under Xvfb, loads the real viewer `dist/`
  via `file://…/index.html?mode=desktop`): **PASS**, exit 0 —
  `DESKTOP_SMOKE_TEST_RESULT {"check":"desktop-shell-mount","viewerSource":"viewer-dist","mounted":true,"pageErrors":[],"readyTextIncludesViewerReady":true,"modeFlagInUrl":true,"preloadBridgePresent":true}`.
  The same run wrote the real preferences file
  `~/.config/viara-desktop/preferences.json` (defaults; window
  1600×1000). Preferences round-trip was also verified in Node
  (save→load equal; corrupt file falls back to defaults).
- `npm run test:mount` (fallback payload check, headless Chromium):
  **PASS**, exit 0 — `MOUNT_CHECK_RESULT {"check":"desktop-payload-mount","mounted":true,"rootChildren":1,"pageErrors":[]}`.
- `npm run pack:linux`: **PASS** — `release/linux-unpacked/` (286 MB),
  contains `resources/app.asar` (shell, 2.2 MB) +
  `resources/viewer-dist/` (9.6 MB, bundle `index-C4vEbMX0.js`).
  The packaged binary was itself smoke-tested under Xvfb:
  same `DESKTOP_SMOKE_TEST_RESULT` as above, `mounted:true`,
  `pageErrors:[]`, exit 0 — the packaged app loads the bundled viewer
  from `resources/viewer-dist/index.html?mode=desktop`.
- `npm run dist:win`: **PASS** — `release/win-unpacked/` (370 MB) with
  `resources/viewer-dist/index.html` present and an unsigned
  `VIARA Desktop Workstation.exe` (no code-signing certificate
  configured — expected). The Windows binary was **not run** here
  (no Wine, no Windows); Windows runtime behaviour is NOT_VERIFIED.
- `npm run dist:win-installer` (NSIS `.exe`): **FAILED in this VM** —
  the payload builds (`viara-desktop-0.1.0-x64.nsis.7z`, 123 MB) but
  electron-builder aborts at the makensis step: `wine: failed to
  load L"\??\C:\windows\syswow64\ntdll.dll" error c0000135`
  (Wine 9.0 `wine64` is installed; 32-bit support is missing).
  `apt-get install -y wine32:i386` fails (exit 100,
  `pkgProblemResolver::Resolve generated breaks`) because this VM's
  amd64 `libzstd1` is a custom `1.5.5+dfsg2-2build1.1+hatch2` build
  while the i386 candidate is `1.5.5+dfsg2-2build1.1` — multi-arch
  co-install requires identical versions. Downgrading the VM's
  libzstd1 was not attempted (core library of the shared image).
  It left a 190,430-byte NSIS exehead stub file — far too small
  to contain the app payload, i.e. **not a valid installer** — the stub
  was deleted so it cannot be mistaken for one. A real Windows
  installer needs a Windows machine/CI (or wine32 installed on a
  normal Linux host) and, for a signed installer, a code-signing
  certificate. Upgrade/rollback procedures: see
  `docs/delivery/upgrade-rollback.md` (Linux AppImage upgrade +
  rollback TESTED here; Windows NOT_VERIFIED).
- Viewer suite (`cd apps/viewer && npm test`):
  **523/523 PASS (24 files)** (regression run 2026-12-01).
  **Nothing under `apps/viewer/` was changed by this workstream**
  (only reads + `npm test`); no `package.json`, `vite.config.ts`, or
  `events` alias change.

## NOT_VERIFIED (explicit)

- Packaged **Windows installer** (NSIS `.exe`) — **attempted and
  FAILED in this VM** (see validation section: `wine64` installed
  but `wine32:i386` uninstallable — custom `libzstd1+hatch2` blocks
  multi-arch; no valid installer produced). Needs a Windows
  machine/CI or wine32 on a normal Linux host, plus a code-signing
  certificate for a signed installer.
- Native file/folder dialog on a real machine — real code, exercised
  only under Xvfb in this VM.
- Auto-update end to end — no feed, no server, no update ever applied.
- Upgrade / rollback — no installer exists to test against. Gate 7
  remains NOT_VERIFIED on installer/upgrade/rollback.
- Viewer adoption of `window.viaraDesktop` / `?mode=desktop` — the
  bridge exists, the viewer does not use it yet.
- Real-GPU rendering inside the Electron window — smoke tests run
  under Xvfb with software rendering, like the headless checks.
- No diagnostic / regulatory claim. ENGINEERING_PROTOTYPE.
