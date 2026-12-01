# Desktop framework decision — VIARA Desktop Workstation (M3)

**Date:** 2026-12-01. **Status:** DECIDED — **Electron**.
**Scope:** framework choice for the Desktop Workstation mode only. The
viewer core in `apps/viewer/` is untouched by this decision; the desktop
app is a native shell around it (see `apps/desktop/README.md`).

**Bottom line:** Electron, because it is the only option that can
actually be installed, run, and packaged in this VM today, it reuses
the existing Vite/React/Cornerstone build byte-for-byte, and it is the
lowest-risk path to a Windows installer for the user. Tauri was not
chosen — not because it is a bad framework, but because its two hard
prerequisites (a Rust toolchain and WebKitGTK/GTK dev libraries) are
both absent in this VM and one of them is not even installable from the
configured apt sources. Choosing Tauri would mean deciding on a stack
nothing in this environment can build or smoke-test.

---

## 1. Evidence gathered in THIS VM (2026-12-01)

All commands run in this VM (Ubuntu 24.04.5, Node 24.22.1, npm 10.9.4,
x64, no GPU, no Docker). Nothing below is taken from documentation
alone; each row states what was actually observed.

| Check | Command / observation | Result |
|---|---|---|
| Rust toolchain | `which cargo rustc` / `command -v cargo` | **ABSENT** — no output, exit non-zero. `cargo` and `rustc` are not installed. |
| Tauri CLI availability (npm) | `npm view @tauri-apps/cli version` | 2.13.0 exists on npm — but the CLI alone cannot build without Rust. |
| WebKitGTK (Tauri's Linux webview) | `pkg-config --exists webkit2gtk-4.1` and `-4.0` | **ABSENT** — both exit 1. No `libwebkit2gtk` in `/usr/lib/x86_64-linux-gnu/`. |
| GTK dev headers | `pkg-config --exists gtk+-3.0` | **ABSENT** — exit 1. Runtime `libgtk-3-0t64` 3.24.41 is present, dev files are not. |
| Tauri system deps via apt | `apt-cache policy libwebkit2gtk-4.1-dev libgtk-3-dev` | **NO CANDIDATE** — `Installed: (none)`, `Candidate: (none)`, empty version table. Not installable from the configured apt sources in this VM. |
| Electron availability | `npm view electron version` | **45.5.0** (latest, 2026-12-01). |
| Electron binary size | `curl -sIL` on the v45.5.0 `linux-x64.zip` release asset | **123,890,853 bytes (~118 MB)** download; `win32-x64.zip` is the same release line (size not measured — HEAD returned no `Content-Length` for it). |
| Electron packager | `npm view electron-builder version` | **26.18.0** available. |
| Display for GUI smoke test | `which xvfb-run Xvfb` | **PRESENT** — `/usr/bin/xvfb-run`, `/usr/bin/Xvfb`. |
| Wine (Windows cross-build aid) | `which wine` | **ABSENT** — and this turned out to matter: the NSIS installer build (`npm run dist:win-installer`) fails with `spawn wine ENOENT` because electron-builder runs `makensis` via Wine on Linux. Unpacked Windows dirs build fine without Wine; the installer does not. See §4. |
| Viewer dist to load | `ls apps/viewer/dist/` | Present: `index.html` + `assets/index-C4vEbMX0.js` (the H2-verified bundle, md5 `2ae5a2ca14f6429daaa2ea1e6aca8458`), 9.6 MB total. |

What was **not** attempted for Tauri: installing Rust via rustup
(a ~200 MB+ toolchain download plus a new shell environment) was not
attempted, because even a working Rust toolchain would still hit the
missing WebKitGTK dev libraries, which apt cannot supply here. One
missing prerequisite might be fixable; two stacked ones, one of them
unavailable from the package sources, is a decision against Tauri in
this environment — recorded here rather than worked around silently.

---

## 2. Comparison against the criteria

| Criterion | Electron (chosen) | Tauri |
|---|---|---|
| **Local file/folder access** | Full Node.js in the main process: native `dialog.showOpenDialog` (files + folders, multi-select), `fs.readFile` for DICOM bytes, no browser sandbox limits. Implemented in the scaffold (`src/main.ts` + `src/preload.ts`). | Same capability via Rust commands + `@tauri-apps/plugin-dialog` / `plugin-fs`. Equivalent on paper; **unverifiable here** (no Rust, no build). |
| **Distribution — Windows installer (user is on Windows)** | Standard path: electron-builder NSIS installer (`.exe`), plus portable `.exe` and MSI options; auto-update via `electron-updater`. Windows is Electron's best-supported target. | NSIS/MSI via Tauri bundler, smaller installer. Also viable on Windows (WebView2 ships with Windows 10/11). No advantage that outweighs the build blocker here. |
| **Distribution — macOS / Linux** | `.dmg`/`.pkg` (macOS needs a Mac or CI for signing/notarisation), AppImage/`.deb`/`.rpm` on Linux. All from one config. | `.dmg`/`.app`, AppImage/`.deb`/`.rpm`. Equivalent breadth. |
| **Binary / installed size** | **Large.** ~118 MB Electron binary download per platform; installed app is typically 150–250 MB with the viewer bundled. This is the real cost of Electron and it is accepted for a radiologist workstation (not a consumer download). | **Small.** ~10–20 MB installed (system WebView2/WebKitGTK). Tauri wins this row clearly — but size alone does not justify an unbuildable stack. |
| **Maintenance burden** | Main process is TypeScript/Node — the same language and toolchain as the viewer team already uses. No second language, no native build chain. Upgrades are npm version bumps. Security surface is larger (full Chromium + Node in main) and must be managed: context isolation, no `nodeIntegration`, minimal preload API (scaffold does this). | Rust main process + JS frontend: a second language and a native toolchain the team does not currently use, plus per-OS webview quirks (WebView2 vs WebKitGTK vs WKWebView behave differently). Smaller runtime, but a wider skill surface. |
| **Reuse of the existing Vite/React/Cornerstone codebase** | **Exact reuse.** The desktop shell loads the viewer's production `dist/` unchanged — same bundle, same `events` polyfill alias, same Cornerstone workers/WASM. Zero viewer changes, zero fork. Verified by the scaffold's mount-check (see §4). | Also loads the same `dist/` in a webview — reuse is equally possible in principle. But Cornerstone's decode workers/WASM under WebKitGTK (Linux) and WebView2 (Windows) is a **different rendering host from the Chromium the viewer was verified in**; it would need its own mount-check on each platform, which cannot be done here. |
| **Offline use** | Fully offline once installed: viewer `dist/` is bundled as an extra resource; DICOMweb is optional; no network needed for local files. | Same, in principle. |
| **Auto-update path** | `electron-updater` + a static file host / GitHub Releases / S3. Mature, well-documented; the scaffold wires it as an inert stub until a feed URL is configured (no update server exists yet — see §5). | Built-in updater (Tauri v2) with a signed JSON feed. Also mature. No practical difference for this decision. |
| **Buildable / testable in THIS VM** | **Yes** — npm-installable, binary downloads from GitHub (reachable here), GUI smoke-testable under Xvfb, packagable with electron-builder. | **No** — no Rust toolchain; WebKitGTK dev libs absent and not installable via apt here. Cannot build, cannot smoke-test, cannot verify the Cornerstone render path. |

---

## 3. Decision

**Use Electron 45 (Chromium) + electron-builder for the VIARA Desktop
Workstation.**

Reasons, in order:

1. **It builds and runs here.** The whole point of this phase is a
   working scaffold with evidence, not a paper comparison. Electron is
   the only candidate that can be installed, smoke-tested under Xvfb,
   and packaged in this VM today.
2. **Zero viewer fork.** The desktop shell loads the exact H2-verified
   viewer `dist/`; the `events` polyfill alias, the Cornerstone
   workers, and the WASM decoders all travel unchanged, and the
   rendering host is Chromium — the same engine the viewer was
   headless-verified in. A Tauri webview would be a new, unverified
   rendering host on every platform.
3. **Same-language maintenance.** The shell is TypeScript/Node, the
   stack the viewer team already owns. No Rust toolchain to install,
   maintain, or teach.
4. **Windows-first distribution fits.** The user is on Windows;
   electron-builder's NSIS installer + `electron-updater` is the
   standard, boring path to a signed Windows installer with updates.

**Accepted costs (stated plainly):** a ~118 MB runtime download per
platform and a 150–250 MB installed app; a larger security surface
than Tauri (mitigated by context isolation, no Node in the renderer,
and a minimal preload API — see the scaffold); and a Chromium version
tied to the Electron release line, so Electron upgrades must be
regression-tested against the viewer suite.

**What would change this decision:** if Tauri becomes buildable and
verifiable in the team's real environment (Rust toolchain + WebKitGTK
dev libs present, and a mount-check of the viewer `dist/` passing in
the Tauri webview on Windows and Linux), the size and security
arguments favour revisiting it. That evidence does not exist today and
was not manufactured here.

---

## 4. What was validated in this VM (2026-12-01)

- Electron 45.5.0 installed from npm in `apps/desktop/` (291 packages,
  28 s; binary download ~118 MB; `npx electron --version` → v45.5.0).
- The desktop shell (main + preload + preferences) type-checks
  (`tsc` clean) and launches under `xvfb-run`; the dev-mode smoke test
  (`npm run smoke`) loads the real viewer production `dist/` and
  reports `mounted:true, pageErrors:[], 'Viewer ready' present,
  ?mode=desktop in URL, window.viaraDesktop present`, exit 0. The
  fallback payload mount-check (`npm run test:mount`, headless
  Chromium) also passes with zero page errors.
- **Linux unpacked package built and smoke-tested:**
  `release/linux-unpacked/` (286 MB, `app.asar` 2.2 MB +
  `resources/viewer-dist/` 9.6 MB with bundle `index-C4vEbMX0.js`).
  Running the packaged binary under Xvfb mounts the bundled viewer
  with zero page errors (same smoke-test result, exit 0).
- **Windows unpacked package built:** `release/win-unpacked/`
  (370 MB) with `resources/viewer-dist/index.html` and an unsigned
  `.exe` — but the Windows binary was never run here (no Wine, no
  Windows).
- **Windows NSIS installer: attempted, FAILED in this VM.**
  `npm run dist:win-installer` aborts with
  `Exit code: ENOENT. spawn wine ENOENT` — electron-builder runs
  `makensis` via Wine on Linux and Wine is not installed. It left a
  190,430-byte NSIS exehead stub (no app payload — far too small);
  the stub was deleted, not kept. No valid Windows installer exists.
- Preferences persistence verified end to end: the smoke run wrote
  `~/.config/viara-desktop/preferences.json` (defaults), and a Node
  round-trip test showed save→load equality plus corrupt-file fallback
  to defaults.
- The viewer suite was re-run after this work and stayed green — see
  §6. Nothing under `apps/viewer/` was changed by this workstream.

---

## 5. NOT_VERIFIED (explicit — do not claim otherwise)

- **Packaged Windows installer** (NSIS `.exe`) — **attempted and
  failed in this VM** (missing Wine; see §4). A Linux unpacked
  directory and a Windows unpacked directory were built; a Windows
  installer needs a Windows machine/CI (or Wine installed here) and,
  for a signed installer, a code-signing certificate the project does
  not have.
- **Native file/folder dialog on a real machine** — the dialog code is
  real (`dialog.showOpenDialog` in the main process), but it has only
  been exercised under Xvfb in this VM, never on the user's Windows
  machine.
- **Auto-update end to end** — `electron-updater` is wired as an inert
  stub: it does nothing until a feed URL is configured
  (`VIARA_UPDATE_FEED_URL`). No update server, feed, or signature
  exists; no update was ever downloaded or applied.
- **Upgrade / rollback** — no installer exists, so install, upgrade,
  and rollback are all untested. Gate 7 therefore remains
  NOT_VERIFIED on the installer/upgrade/rollback items (see
  `docs/validation/evidence-register.md` Gate 7).
- **Cornerstone rendering inside the Electron window on real GPU
  hardware** — the mount-check runs under Xvfb with software
  rendering, exactly like the headless checks; real-GPU behaviour on
  Windows is still the user's checklist (C0–C12 + D/E/F/G).
- **Tauri as an alternative** — never built, never run; the comparison
  above is evidence-based only for the "cannot build here" finding.
- **No diagnostic / regulatory claim** follows from any of this. The
  viewer remains an ENGINEERING_PROTOTYPE (Milestone H final status).

---

## 6. Viewer suite status after this work

`cd apps/viewer && npm test` re-run at the end of this workstream:
**446/446 PASS (20 files), 9.18 s.** The count moved from 394/394
(Milestone H) because a parallel three-mode workstream added 3 test
files (`src/lib/entryTiming.test.ts`, `modes.test.ts`,
`patientScope.test.ts` — 52 tests); all pass. Nothing under
`apps/viewer/` was modified by this workstream (only reads + `npm
test`) — no `package.json`, `vite.config.ts`, or `events` alias change.
