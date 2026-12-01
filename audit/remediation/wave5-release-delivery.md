# Wave 5 Remediation — Release / Delivery (2026-12-01)

**Wave:** 5 (release / delivery — last remediation wave).
**Agent:** Wave 5 remediation agent. Did NOT build the code, did NOT
perform the audit, did NOT do Waves 1–4.
**Dist (unchanged in this wave — no code changes, no viewer rebuild):**
`apps/viewer/dist/assets/index-D8krKyTt.js`, md5
`00ade9dd4d3db74df9cfba1d486a7b49`; stylesheet
`apps/viewer/dist/assets/index-C-u6QcJy.css`, md5
`880f93baef5d295fca3f0b2bab5cce46` (Wave 4 output, verified BEFORE any
change). Baseline Vitest 667/667 (36 files) per Wave 4.
**Decision: STILL NOT APPROVED.** ENGINEERING PROTOTYPE, no clinical
use. Nothing in this wave was uploaded (no upload approval).

## 0. Baseline sanity (before any change)

- `md5sum apps/viewer/dist/assets/index-D8krKyTt.js` →
  `00ade9dd4d3db74df9cfba1d486a7b49` ✓; CSS →
  `880f93baef5d295fca3f0b2bab5cce46` ✓.
- Mount gate on the exact dist (`scripts/mount-gate.mjs --skip-build`):
  PASS (`mounted:true`, phantom imported, frame 1 → 3, prefetch
  settled, 0 page errors).
- Modes check (`tests/headless/modes-check.mjs`): **25/25 PASS**.
- Backups before any change: `~/workspace/.audit-backup/wave5/`
  (`REMEDIATION_REGISTER.csv`, `PRIOR_FINDINGS_STATUS.csv`,
  `PROJECT_EXECUTION_STATE.md`, `docs/delivery/handover.md`,
  `apps/desktop/package.json` + pre-wiring copy).
- Scratch: `TMPDIR=~/workspace/.verify-tmp/wave5`; headless runs
  serialised with `flock -w 1800 ~/workspace/.verify-tmp/headless.lock`
  (never nested). No live-server change; deployment stays PAUSED.

## 1. A1-01 (P2) — Linux AppImage bundles a superseded dist (READ-01 recurrence)

**Before:** `apps/desktop/viewer-dist/` carried the design-refresh dist
`index-DpX6Fojy.js` (md5 `81e952c233c0cc0323137fa7de9a6034`), and the
shipped AppImage (`apps/desktop/release/VIARA Desktop Workstation-0.1.0.AppImage`,
128,647,354 bytes, md5 `a2c20cdfa31bb87563e2a305fb766516`) embedded
that superseded dist — the Wave 4 dist was never packed. Same class
as READ-01.

**Action:** in `apps/desktop`, `npm run copy-viewer-dist` (syncs
`apps/viewer/dist/` into `viewer-dist/`; `diff -rq` clean,
byte-identical), then `npm run pack:linux` + `npm run dist:linux`.
The AppImage was packed twice: the first pack was fully verified
(extraction, smoke, IPC, upgrade/rollback), then the desktop-NOTICE
step was wired into the pack chain (see §5) and the AppImage was
re-packed and fully re-verified. The hashes below are the FINAL
re-pack; the first pack (128,663,721 bytes, md5
`1a635591fcc7509ce3045846800bce88`) is superseded and no longer on
disk.

**After (final re-pack, verified by extraction):**

- AppImage: `apps/desktop/release/VIARA Desktop Workstation-0.1.0.AppImage`,
  **128,663,723 bytes**, md5
  `a5ed8f05fe18c2956f1dbba9869d73ad`, sha256
  `666c4bafc4f25b70cecb0164c6305ec669c129d980360a05c7774c24f7be828e`.
- Extraction (`--appimage-extract` under
  `~/workspace/.verify-tmp/wave5`, NOT /tmp): embedded
  `resources/viewer-dist/assets/index-D8krKyTt.js` md5
  `00ade9dd4d3db74df9cfba1d486a7b49` ✓; embedded CSS md5
  `880f93baef5d295fca3f0b2bab5cce46` ✓; `diff -rq` embedded
  `viewer-dist/` vs `apps/viewer/dist/` clean (byte-identical).
  Embedded `viewer-dist/NOTICE` present (101 packages).
- AppImage smoke on the artifact itself
  (`--appimage-extract-and-run`, FUSE is unavailable in this VM so
  direct execution fails): exit 0, `mounted:true`, 0 page errors,
  "Viewer ready", preload bridge present, all IPC abuse probes
  rejected. (The smoke log is `~/workspace/.verify-tmp/wave5/
  appimage-smoke-final.log`.)
- Desktop mount check (`npm run test:mount`): PASS
  (`desktop-payload-mount`, `mounted:true`, 0 page errors).
- Typecheck (`npm run typecheck`): exit 0.
- IPC validation (`npm run test:ipc-validation`): **13/13 PASS**
  (exit 0). First run under `TMPDIR=~/workspace/.verify-tmp/wave5`
  failed 11/13 — NOT a product defect: the test creates fixtures
  under `os.tmpdir()`, and the desktop path validator correctly
  rejects dot-directory components (`.verify-tmp`). Re-run with a
  non-hidden TMPDIR (`~/workspace/verify-tmp-wave5`) gives 13/13.
  Lesson recorded in the packaging checklist (§2.2b step 4).
- Upgrade/rollback (marker `windowBounds.width` 1234,
  `lastDirectory`
  `~/workspace/verify-tmp-wave5/upgrade-test` in
  `~/.config/viara-desktop/preferences.json`):
  - **Upgrade 0.1.0 → 0.1.1: PASS.** Final 0.1.0 AppImage smoke
    exit 0, log `starting VIARA Desktop Workstation 0.1.0`,
    mounted; 0.1.1 scratch-build AppImage (md5
    `92468b86fe4eb9170ca78309eba9deb9`, built only by bumping the
    version in a scratch copy of `apps/desktop` — no viewer code
    changed) smoke exit 0, log `starting VIARA Desktop Workstation
    0.1.1`, mounted; marker prefs preserved.
  - **Rollback 0.1.1 → 0.1.0: PASS.** Re-ran the final 0.1.0
    AppImage, smoke exit 0, log `starting VIARA Desktop
    Workstation 0.1.0`, mounted; marker prefs preserved.
  - Marker reset to defaults afterwards (width 1600,
    `lastDirectory` null); scratch `apps/desktop-011/` deleted.
  - Caveat: the 0.1.1 scratch AppImage did NOT contain `/NOTICE`
    (see §5 caveat) — irrelevant here, it is a version marker,
    not a deliverable.
- Packaging checklist: the re-pack is now a REQUIRED step in
  `docs/delivery/handover.md` §2.2b ("Packaging checklist —
  REQUIRED whenever the viewer dist changes"), steps 1–8.

**Status: A1-01 → FIXED / Final FIXED_NOT_VERIFIED.** (Phase 22
re-audit decides verification. READ-01 in
`audit/PRIOR_FINDINGS_STATUS.csv` updated to FIXED_NOT_VERIFIED
with this evidence.)

## 2. B-16 (prior, STILL FAILING) — Windows NSIS installer

**Before:** no Windows installer; prior runs failed at makensis
(Wine has no 32-bit support — `wine32` uninstallable in this VM:
amd64 `libzstd1` is a custom `+hatch2` build, i386 co-install
breaks). The old `nsis.7z` (123,249,724 bytes) is an
electron-builder NSIS intermediate, not a working installer.

**Action:** attempted ONCE in this VM: `npm run dist:win-installer`
in `apps/desktop` (build:main + copy-viewer-dist + electron-builder
--win nsis). Full log: `~/workspace/.verify-tmp/wave5/
b16-win-installer.log`.

**After — STILL FAILING (attempt evidence):**

- Exit 1. `failedTask=build`, `Error: wine process failed 1`.
  Decisive lines (repeated): `wine: failed to load
  L"\\??\\C:\\windows\\syswow64\\ntdll.dll" error c0000135`
  (Wine 9.0 `wine64` installed; 32-bit support missing).
  Also in the log: `no code signing certificate configured,
  signing is skipped` (electron-builder) — corroborates A6-04.
- The payload rebuilt from the CURRENT dist:
  `viara-desktop-0.1.0-x64.nsis.7z`, **123,267,251 bytes**, md5
  `31aff80edd8c6e293a29535b8937903f`, sha256
  `366b1c4ca4d11e16e9a8477bfe79a538dacd76064a5af4f22a2440a9aaf042e6`.
  It is still only the NSIS intermediate — NOT shipped as an
  installer.
- The 190,477-byte `.exe` stub left by the failed run was DELETED
  (NSIS exehead only, not an installer — same as the prior run's
  190,430-byte stub). The `win-unpacked/` dir left by the build was
  also removed (same cleanup as the prior run).
- No build was faked. The old `nsis.7z` was NOT shipped.

**User path (verified correct and complete):** the documented build
command is `cd apps/desktop && npm run dist:win-installer` → 
`release/VIARA Desktop Workstation-0.1.0-setup.exe`. The desktop
README (§Build/packaging) now states, in addition to the command:
Node.js 22+ + npm prerequisite (built here with Node 24.22.1),
`npm install` downloads Electron 45.5.0, electron-builder downloads
the NSIS toolchain itself on first run (no separate NSIS install),
the installer will be UNSIGNED without a code-signing certificate
(SmartScreen will warn — expected for this prototype), and the
Wine/`wine32` Linux workaround. The user builds it himself on his
Windows machine from the source tree (see §4b — final source ZIP
comes after Phase 22).

**Status: B-16 → STILL FAILING** (both `PRIOR_FINDINGS_STATUS.csv`
rows updated with the Wave 5 attempt evidence).

## 3. A6-04 (P3) — Code signing / distribution integrity

**Before:** no code-signing certificate; no checksums published
alongside artifacts.

**Action:** no certificate exists and none was pretended. The
achievable part was done: SHA-256 (+ md5) checksums for EVERY
Wave 5 artifact in `artifacts/validation/CHECKSUMS-wave5.sha256`,
paths relative to the project root, verifiable with
`sha256sum -c artifacts/validation/CHECKSUMS-wave5.sha256`
(all three entries OK — verified). The manual-update verification
step (download → verify sha256 → replace) is documented in
`docs/delivery/handover.md` §2.2b step 7.

**Status: A6-04 → PARTIAL / Final FIXED_NOT_VERIFIED** — split
honestly: signing BLOCKED (no certificate), checksum part FIXED.
Register records the split in the fix description.

## 4. Packaging — ON DISK ONLY (no upload)

Nothing in this wave was uploaded. No upload approval exists.

### 4a. Verification ZIP v9

- File: `artifacts/validation/VIARA-viewer-verification-v9.zip`,
  **3,313,633 bytes, 334 files, `unzip -t` clean** (v8 file
  untouched at `artifacts/validation/
  VIARA-viewer-verification.zip`, 3,295,717 bytes).
- Contents (same pattern as v8, from
  `artifacts/validation/VIARA-viewer-verification/`): `viewer-dist/`
  (exact Wave 4 dist, synced + `diff -rq` byte-identical),
  all 9 synthetic dataset folders (290 `.dcm` files) +
  `ground-truth.json` + `datasets/README.md`, updated checklist
  (header names the v9 bundle + Vitest 667/667), updated ZIP README
  (new "What changed in v9" section), current `handover.md`
  (§2.2 = v9, incl. §2.2b packaging checklist), `modes.md`,
  `mock-gateway/` (ZIP-layout adaptation only — `DATASETS_DIR`
  resolves to `../datasets`; behaviour identical to the project
  copy `apps/viewer/tests/mock-dicomweb-server.mjs`, incl. the
  B-01 CORS fix). 334 files vs v8's 333: the viewer NOTICE
  (`viewer-dist/NOTICE`, 101 packages) now ships in the dist.
- Verification inside the ZIP: bundle md5
  `00ade9dd4d3db74df9cfba1d486a7b49` ✓ (streamed from the ZIP and
  from a fresh extraction); no old bundle FILES in the ZIP
  (old names appear only in `handover.md` history sections — the
  audit trail, same convention as v8); mount gate PASS on the
  extracted copy (final ZIP re-extracted and re-gated: `mounted:
  true`, phantom imported, frame 1 → 3, prefetch settled, 0 page
  errors); `unzip -t` clean.
- Deliberately NOT included: the audit/remediation fixtures added
  to `datasets/` since v8 (`adversarial/`, `adversarial-3rd/`,
  `synthetic-wave2/`, `synthetic-tilted/`,
  `synthetic-large-volume/`, `comparison/negsync/`,
  `generate_*.py`) — the v9 ZIP keeps the v8 pattern (the 9
  browser-verification folders); the project `datasets/README.md`
  now documents fixtures not in the ZIP, so the v8-era staging
  README (which documents exactly what is in the ZIP) was kept.
  `datasets/.venv` stays excluded (the Dec 1 source ZIP
  accidentally included 6,026 `.venv` files despite claiming
  otherwise — see §4b).
- Hashes: md5 `38f8dcea1737ab08557f62a256acefa6`, sha256
  `a4cd5428497bcfddf5a0795c7375eac3af592cb8676eb2150da770f8c41f3a97`.
  (The size was stabilised to a fixed point over several zip
  passes: the handover states its own ZIP's size, so the number
  was iterated until stated = actual — 3,313,633 bytes. §2.2 now
  points at the §1 v9 line for the size instead of restating it.)

### 4b. Source ZIP — NOT produced by Wave 5 (superseded by parent delivery + user instruction)

- The parent delivered a fresh Wave 4 source ZIP separately while
  Wave 5 was running:
  `VIARA-Imaging-Workstation-source-wave4.zip`, **4,735,092
  bytes, md5 `732cfaad176818a14511bfe9033936b4`, 1,102 entries**,
  expires Dec 3, 2026 19:20 EET — packaged from a staging copy of
  the verified Wave 4 tree before Wave 5 edited the tree
  (much smaller than the Dec 1 ZIP's 70,812,650 bytes because the
  Dec 1 ZIP accidentally included `datasets/.venv`, 6,026 files;
  venv correctly excluded here; built dist NOT in the ZIP).
- The user then interrupted with "finish everything first" — do NOT
  send him the Wave 4 ZIP link now (it is packaged, uploaded and
  recorded, but HELD). The FINAL source ZIP is delivered only after
  Wave 5 + Phase 21 polish + Phase 22 second verification +
  scorecard/gates/final decision — and the Wave 4 link expires
  Dec 3, 2026 19:20 EET, so the final source needs a fresh
  package/upload at that point anyway.
- To avoid shipping two competing source ZIPs, Wave 5 produced NO
  `VIARA-Imaging-Workstation-source-v9.zip`. The staging copy
  prepared for it is retained at
  `~/workspace/.verify-tmp/wave5/source-staging/` (1,028 files,
  538 MB; Wave 4 tree + the one README sentence added by Wave 5
  for the Windows build instructions — see §2; `references/`
  excluded entirely, matching the Dec 1 ZIP which contained no
  `references/` at all; no `node_modules`, no `dist/`/
  `viewer-dist/`/`release/`, no `.venv`, no `artifacts/`, no
  `*.AppImage`/`*.tar.xz`/`*.zip`). The staging copy's source
  files were verified clean (no `apps/`/`scripts/`/`tests/` file
  newer than the Wave 4 dist; the only newer files are
  documentation/state written by Wave 4 after the build).
- **The final source ZIP must be re-packaged from the live tree
  after Wave 5, NOT from the Wave 4 staging copy:** Wave 5 changed
  the tree in ways the Windows builder needs —
  `scripts/generate-desktop-notice.mjs` (new),
  `apps/desktop/package.json` (NOTICE in `build.files` + 
  `generate-notice` wired into all four pack scripts),
  `apps/desktop/README.md` (Node.js/NSIS-download/unsigned
  prerequisites), the §2.2b packaging checklist, and the updated
  registers/evidence docs.

### 4c. tar.xz — not produced

No `tar.xz` was made: the AppImage is stored and handed over
directly. The Dec 1 `tar.xz` existed only because the AppImage
upload failed HTTP 413; there is no upload in this wave.

### Checksums

`artifacts/validation/CHECKSUMS-wave5.sha256` — AppImage,
ZIP v9, and the `nsis.7z` intermediate (marked NOT an installer).
`sha256sum -c` from the project root: all three OK.

## 5. Desktop-shell NOTICE (Wave 4 partial A6-10 remainder)

**Before:** Wave 4 generated the viewer `dist/NOTICE` (101
production packages, 9 licences) but no desktop-shell NOTICE, and
did not re-pack the AppImage.

**Action:** new generator `scripts/generate-desktop-notice.mjs`
(same approach as `scripts/generate-notice.mjs`, adapted: the
desktop `package.json` declares ZERO runtime dependencies and the
lockfile has zero non-dev packages, so a lockfile-closure scan
would produce an empty NOTICE. The generator instead reads the
INSTALLED `electron@45.5.0` package (MIT) — the shell's actual
runtime — records that Chromium/Node.js/V8 licences ship inside
the AppImage as `LICENSES.chromium.html`, points at the viewer
NOTICE for the viewer closure, and lists electron-builder/
typescript/@types/node as build-time only. It exits non-zero if
electron is uninstalled, the Chromium licences file is missing,
or the viewer NOTICE is missing). Output:
`apps/desktop/NOTICE` (1,479 bytes, md5
`5603a9d8fee275eb05dbd7b55af0aa8b`).

**Inclusion in the AppImage:** `build.files` in
`apps/desktop/package.json` now lists `"NOTICE"`, and
`generate-notice` (`node ../../scripts/generate-desktop-notice.mjs`)
is wired as the FIRST step of `pack:linux`, `dist:linux`,
`dist:win` and `dist:win-installer` — the NOTICE regenerates on
every pack and a failure fails the pack closed. Verified by
extraction: the AppImage's `app.asar` lists `/NOTICE` (content =
the generated desktop NOTICE), `LICENSES.chromium.html` is present
at the AppImage root, and `viewer-dist/NOTICE` rides along via
`copy-viewer-dist`.

**Caveat (recorded, not hidden):** the generator is
script-relative — it always writes `apps/desktop/NOTICE`. A
copied desktop tree (e.g. the 0.1.1 upgrade-test scratch copy)
does not get its own NOTICE, and electron-builder SILENTLY skips
a missing `files` entry (the 0.1.1 scratch AppImage has no
`/NOTICE`). The extraction check in handover §2.2b step 3
(confirm `/NOTICE` in `app.asar`) is the guard. The real
AppImage was verified to contain it.

**Status: A6-10 → FIXED / Final FIXED_NOT_VERIFIED.** (The
remainder is closed: the desktop NOTICE is generated AND ships
inside the AppImage, verified by extraction.)

## 6. Other doc updates

- `docs/delivery/handover.md`: v9 line (§1), §2.2 → v9 (current,
  on-disk-only), new §2.2b packaging checklist (steps 1–8,
  incl. the REQUIRED re-pack + NOTICE regeneration + IPC
  TMPDIR lesson + checksums + B-16).
- `docs/delivery/upgrade-rollback.md`: Wave 5 re-execution
  subsection (§1), §4 AppImage record updated to the final
  re-pack, §2 B-16 re-attempt note (new `nsis.7z` size, stub
  deletion), §3 smoke check unchanged.
- `deployment/README.md`: AppImage summary updated to the final
  re-pack.
- `artifacts/validation/browser-verification-results.md`: new
  §0g (v9, on-disk-only) + header status updated.
- `artifacts/validation/VIARA-viewer-verification/README.md` +
  `browser-verification-checklist.md`: v9 headers ("What changed
  in v9" section; checklist names the v9 bundle + Vitest 667/667).
- `apps/desktop/README.md`: Windows build prerequisites (Node.js
  22+ + npm, NSIS auto-download, unsigned), NOTICE auto-regeneration
  note.
- `PROJECT_EXECUTION_STATE.md`: Wave 5 section appended (history
  kept).

## 7. Register updates

- `audit/REMEDIATION_REGISTER.csv`: A1-01 OPEN → FIXED /
  FIXED_NOT_VERIFIED; A6-04 OPEN → PARTIAL (signing BLOCKED,
  checksums FIXED) / FIXED_NOT_VERIFIED; A6-10 PARTIAL → FIXED /
  FIXED_NOT_VERIFIED (desktop NOTICE generated + in AppImage).
  Counts after Wave 5: 62 FIXED_NOT_VERIFIED, 1
  ACCEPTED_WITH_DOCUMENTED_LIMITATION (A1-02), 6 OPEN.
- `audit/PRIOR_FINDINGS_STATUS.csv`: B-16 (w6 + w1 rows) evidence
  updated with the Wave 5 attempt (verdict stays STILL FAILING);
  READ-01 (w6) evidence updated, verdict STILL FAILING →
  FIXED_NOT_VERIFIED (AppImage now embeds the audited dist).

## 8. What remains

- **NOT_VERIFIED / still open:** B-16 (Windows installer — needs
  a Windows machine + the user's build; the final source ZIP for
  that build comes after Phase 22); live PACS / real VIARA portal
  launch; GPU-machine render (user's checklist run with ZIP v9);
  Gate 7; Gate 8 FAIL (no regulatory/clinical work attempted).
- **PARTIAL:** A6-04 (signing BLOCKED — no certificate; checksums
  done); A4-15 (preferences — no protocol/key-binding editing,
  Wave 4 remainder, untouched by Wave 5).
- **BLOCKED:** code signing (no certificate); Windows installer
  in this VM (Wine has no 32-bit support — environment, not code).
- **Held:** the Wave 4 source ZIP link (user: finish everything
  first; final source ZIP after Wave 5 + Phase 21 + Phase 22).
- **Release: STILL NOT APPROVED.** Phase 22 second independent
  re-audit decides verification of everything marked
  FIXED_NOT_VERIFIED above. Nothing was uploaded.
