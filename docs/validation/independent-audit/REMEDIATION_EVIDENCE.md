# Remediation Evidence — VIARA Imaging Workstation (2026-12-01)

**Scope:** fix the 17 blocking root causes from the independent audit
(`FINAL_RELEASE_BLOCKERS.md` §§0–5, baseline unchanged) and re-run all
affected tests. **This document is the developer's fix record, not a
re-audit.** Release remains NOT approved until an independent re-audit
re-verifies every item.

**Final dist (all headless numbers below are on this exact dist):**
`apps/viewer/dist/assets/index-Cp9uXTJm.js`, md5
`c86e028e75fbd934d406ca61f44505c1`. A deterministic rebuild reproduced
the identical hash. `npm run build:verified` (mount + first-interaction
smoke) PASS on it. The desktop `viewer-dist/` was re-copied from this
dist (md5 match verified) before the desktop smoke + AppImage build.

**Note on the dist currently in the tree (added 09:25):** a parallel
worker edited `apps/viewer/src/App.tsx` at 09:15:18 (phase-2 work —
new datasets `synthetic-compressed/`, `synthetic-rescale-matrix/` and
`tests/headless/phase2-remediation-check.mjs`, which I did not review)
and rebuilt the viewer at 09:16:37, replacing the dist with bundle
`index-Cn6RKqtI.js`, md5 `eea5e74fda9679108f97635c874da69c`. I
spot-verified that dist: mount gate (with interaction) PASS,
remediation check **26/26**, flip-rotate **35/35**. The FULL regression
table below was run on Cp9uXTJm, NOT on Cn6RKqtI — the desktop
viewer-dist and the AppImage contain Cp9uXTJm, which is the verified
set. Re-run the full table on Cn6RKqtI (or rebuild + re-verify) before
shipping anything from the current tree.

**Baseline (before remediation, from the audit):** Vitest 456/456;
geometry 47/47; volume 36/36; large-series 15/15; comparison 10/10;
headless C 31/31, D 19/19, E 34/34, F 37/37 (36/36 + F5 in file terms),
modes 25/25.

## 1. Final regression table (final dist, 2026-12-01)

| Check | Command | Result |
|---|---|---|
| Vitest (apps/viewer) | `npx vitest run` | **526/526 PASS** (24 files; was 456/456, +70 tests) |
| TypeScript | `npx tsc -b` (apps/viewer) | clean |
| Build + mount gate | `npm run build:verified` | PASS — `mounted: true, rootChildren: 1, interaction: "phantom imported, frame 1 -> 3, prefetch settled", pageErrors: []` |
| Geometry validator | `.venv/bin/python datasets/validate_geometry.py` | **47/47** |
| Volume validator | `.venv/bin/python datasets/validate_volume.py` | **36/36** |
| Large-series validator | `.venv/bin/python datasets/validate_large_series.py` | **15/15** |
| Comparison validator | `.venv/bin/python datasets/validate_comparison.py` | **10/10** |
| Headless C | `node tests/headless/milestone-c-check.mjs` | **33/33** (was 31/31; +2: B-02 merge check, 1×1 layout check) |
| Headless D probe | `node tests/headless/milestone-d-probe.mjs` | **19/19** |
| Headless E | `node tests/headless/milestone-e-check.mjs` | **34/34** |
| Headless F | `node tests/headless/milestone-f-check.mjs` | **37/37** |
| Modes | `node tests/headless/modes-check.mjs` | **25/25** |
| Remediation check (new) | `node tests/headless/remediation-check.mjs` | **26/26** (R0–R10) |
| Flip-rotate pixel-diff (new) | `node tests/headless/flip-rotate-pixel-diff.mjs` | **35/35**; B-11 VERIFIED in the UI |
| Cache eviction (new) | `node tests/headless/cache-eviction-check.mjs` | **7/7** |
| Desktop IPC validation | `npm run test:ipc-validation` (apps/desktop) | **13/13** |
| Desktop mount | `npm run test:mount` (apps/desktop) | PASS |
| Desktop smoke (final dist) | `npm run smoke` (apps/desktop) | PASS — mounted, zero page errors, 4/4 abuse probes REJECTED |
| Linux AppImage (final dist) | `npm run dist:linux` + direct run | `VIARA Desktop Workstation-0.1.0.AppImage` (123 MB) — smoke PASS via `--appimage-extract-and-run` |

Headless checks were run on alternate ports (4183/4184/8053/8054) from
`/tmp/alt-checks/` copies while a parallel worker used the default
ports; the copies are generated from the real scripts by a `sed`
pipeline (port substitution + `ROOT` patch) and must be regenerated
after any edit to the originals.

## 2. Per-finding before / after

### B-13 — Conflicting PatientID silently merged (PID-03/04) — FIXED
- **Before:** a file with the same Study/Series UID but a different
  PatientID was merged into the existing study with no warning.
- **After:** `checkImportBatch` (`lib/dicom.ts`) detects the conflict
  before grouping and quarantines the file with an explicit visible
  warning naming both identities; `verifyNoMixing` (`lib/isolation.ts`)
  is wired into the production import path and refuses the whole
  import (keeping previous studies) on failure. A file with no
  PatientID never conflicts with one that has one.
- **Evidence:** remediation R3 — "conflict on StudyInstanceUID
  1.2.826.0.1.3680043.8.498.38038141909108577931230305512492347028:
  study already imported as PatientID VIARA-PHANTOM-001, this file
  claims PatientID VIARA-PHANTOM-999. The conflicting file was
  refused — it was not merged into the study." Study count stays 2.
  Fixture: `datasets/synthetic-corrupt-phantom/CONFLICT-0001.dcm`.

### B-12 — Config-driven patient-mode leak (PID-01) — FIXED
- **Before:** `config.json` `viewerMode: "patient"` (no `?mode=`) ran
  the persistence load while mode was still `'web'`, so staff key
  images leaked into Patient Viewer in a shared browser context.
  (`?mode=patient` URL-param launch did NOT leak.)
- **After:** the initial mode resolves `?mode=` synchronously; the
  persistence load is gated on `modeResolved` with a re-check after
  the load completes; the persisted-record merge is skipped entirely
  in patient mode or before resolution.
- **Evidence:** remediation R7 — config-driven patient mode loads the
  launched study (5 frames) and shows NO staff measurement label and
  NO staff key image (`Key images (0)`), while the control leg proves
  the same seed loads and surfaces in web mode. Seed shape note: the
  persistence store keeps each record as a JSON **string**
  (`loadAll` does `JSON.parse`); a raw-object seed fails with
  "Could not parse persisted data as JSON".

### B-14 — Token shadowing (SEC-01/AUD-11) — FIXED
- **Before:** `resolveDicomWebToken` preferred the settings token
  over the launch token.
- **After:** resolution order is explicit — launch → settings
  (`lib/dicomweb.ts` + `DicomWebSettings.tsx`). Deliberate choice:
  precedence only; the stored settings token is NOT silently cleared
  on launch (destructive to a user setting).
- **Evidence:** `dicomweb.test.ts` both-tokens test; `launchFetch`
  unit tests (explicit > launch > settings, all 4 calls carry the
  winning `Authorization` header).
- **New defect found during remediation (NOT in the audit baseline):**
  the patient auto-fetch sent **no Authorization header at all**.
  `resolveDicomWebToken` had no production call site, and
  `fetchStudyFiles` passed `undefined` through to `fetchDicomWeb`,
  which sends no header for an undefined token. The scoped mock
  (401 without a token) and the real VIARA gateway (live-probed 401
  on 2026-12-01) both reject such a request, so Patient Viewer could
  never load a study; the unscoped mock hid it (modes-check M-g
  passed without auth). Fixed in `lib/launchFetch.ts` — the token is
  resolved when undefined (`explicit > launch > settings`) and passed
  to `listSeries`/`listInstances`/`fetchInstance` — + 3 unit tests.
  Remediation R7 now loads the study against the scoped mock.

### B-03 — Duplicate SOP (AUD-03/PAR-02/PID-02/PERF-001) — FIXED
- **Before:** the same SOP Instance UID imported twice created
  duplicate images.
- **After:** `checkImportBatch` dedupes by SOP UID per study/series;
  duplicates are skipped with a visible warning + audit event;
  `groupIntoStudies` has a dedupe backstop.
- **Evidence:** remediation R1 — "Skipped 1 duplicate file (same SOP
  Instance UID already imported): IM-0001.dcm
  (1.2.826.0.1.3680043.8.498.87495108298058283158138821750687714153)";
  full phantom still imports (Slice 1 / 5, 1 study).

### B-06/B-07 — Corrupt/empty files (DIC-01/DIC-02) — FIXED
- **Before:** truncated files and files without PixelData were listed
  as normal studies (or threw late).
- **After:** `validateDicomIntegrity()` in `parseDicomFile` refuses
  no PixelData (7FE0,0010), zero-length PixelData, PixelData offset
  outside the file, declared length running past EOF, and
  uncompressed payload shorter than
  rows×columns×frames×samples×bytes; encapsulated/undefined-length
  PixelData is only offset-checked. `renderThumbnail` bounds-checks
  the PixelData read instead of throwing RangeError.
- **Evidence:** remediation R4 — corrupt files refused with explicit
  errors ("Some files could not be imported:"), study count stays 2.
  Fixtures: `datasets/synthetic-corrupt-phantom/` (`TRUNCATED-0001`,
  `EMPTY-0001`, `NO-PIXELDATA-0001`).

### B-02 — Replace-on-import (AUD-02/PAR-03) — FIXED
- **Before:** importing a second study replaced the first (viewport
  yanked to the new study, prior study gone).
- **After:** `mergeStudies` merges scope-filtered imports and
  preserves prior studies; the import only auto-selects/resets slots
  when nothing is assigned yet — otherwise the current slots and
  selection stay, and the new study is selected explicitly from the
  Studies panel.
- **Evidence:** C-check 33/33 (new B-02 merge check: viewport stays
  Slice 1/5 after the second import; ROI study selected explicitly,
  then the hanging protocol returned to dx-1x1 before ROI drags —
  explicit selection applies the CT 2×2+MPR protocol, which broke
  the drag mapping). Remediation R2: viewport stays on the phantom,
  2 studies listed.
- **Flake (recorded, not reproduced):** a single debug-probe run
  showed the ROI import yanking the viewport to Slice 1/1 despite
  the assignment; the same probe then passed twice and the C-check
  passed 33/33. Not reproduced in 3 reruns; recorded as a transient
  flake, possibly CPU contention with parallel runs — not treated as
  a logic defect without a reproduction.

### B-08/B-09/B-10 — Flip/rotate no-ops + orientation markers (GEO-01/02/03) — FIXED
- **Before:** `setCamera({rotation/flipHorizontal/flipVertical})`
  only stored fields and never re-rendered the VTK camera — 0
  changed pixels; markers ignored the display transform.
- **After:** rotate via `setViewPresentation` (normalised to
  [0,360) — it ignores negative rotations); flips via single-field
  `setCamera({flipHorizontal: !current})` — `setViewPresentation`
  forwards the DESIRED boolean to `flip()`, which treats a truthy
  argument as a toggle trigger, so passing `flipHorizontal: false`
  to turn a flip OFF was a no-op (caught by headless toggle-back
  checks: Flip H on changed 533 px, Flip H off changed 0 px back);
  never spread the whole camera in the flip call (stale
  viewUp/position undoes the flip visually). `presentation` state is
  mirrored from the viewport after every rotate/flip; markers use
  `orientationMarkersForDisplay(iop, displayTransform)` — flips
  first, then clockwise rotation.
- **Evidence:** flip-rotate pixel-diff **35/35** — Flip H 533 px
  changed (6 bright clusters mirrored x → W−1−x), Flip V 558 px,
  Rotate −90° 987 px (rotation 270, flipVertical preserved), Rotate
  +90° 987 px, every toggle restores the baseline pixels exactly
  (0 px differ); markers: Flip H A/P/L/R, Flip V P/A/R/L, Rotate
  +90° R/L/P/A, Rotate 180° P/A/L/R, Flip V + Rotate −90° L/R/P/A.
  **Rotation-direction assumption settled:** positive rotation is
  clockwise on screen (Rotate +90° markers R/L/P/A). Invert control
  384,360 px (harness sensitivity).

### B-11 — AvgIP slab off-by-one (GEO-04) — FIXED
- **Before:** slab extent was (n−1)·spacing — a 24 mm slab read 23
  planes and returned 2.3 HU at the sphere centre.
- **After:** `planeExtentMm` is n·spacing.
- **Evidence:** full-slab AvgIP at centre **−40.5 HU** (ground truth
  (21×100 + 3×(−1024))/24), MIP 100 HU, MinIP −1024 HU — verified in
  the UI (flip-rotate B-11: "AVGIP @ crosshair = -40.5 HU (slab
  -12.0–12.0 mm, 24 planes)", pane labelled "AvgIP — 24 mm slab")
  and in `mpr.test.ts` (24-plane regression test). Fixture: 24-slice
  volume phantom, 64×64, 1.0 mm, sphere centre (0,0,0), radius
  10 mm, HU 100 on −1024, 4169 voxels.

### B-01 — Token renewal (AUD-01/PAR-01/SEC-04) — FIXED
- **Before:** no renewal timer; the 600 s launch token silently
  expired mid-session.
- **After:** `startLaunchRenewalLoop` (`lib/launch.ts`, 8 min
  interval per `docs/reverse-engineering/18-viara-launch-contract.md`
  §1.3 — the documented requirement IS the scope): fires after the
  interval (never immediately), stores the new token + expiry via
  `storeLaunchToken`, stops on first failure (no retry); failure is
  shown visibly and audited; 401 → relaunch. Skipped in patient
  mode (the contract ties renewal to a parent staff session, which
  a patient launch has no parent for — the patient shell shows the
  600 s session limit instead) and when no VIARA renew endpoint can
  be derived (600 s hard cap, stated in the UI). Contract doc §5.2
  rewritten (renewal is now viewer-scheduled); §5.1 corrected to
  launch-first token resolution.
- **Evidence:** remediation R6 — panel shows "Session token expires
  at 9:13:05 AM — renewed automatically every 8 minutes while this
  tab stays open"; clock fast-forward fires renewal; stored token
  becomes `mock-renewed-token`. Mock CORS gap fixed along the way
  (mock answered OPTIONS with `GET, OPTIONS` — a preflight for
  `POST /viewer-renew` would have been blocked; now `GET, POST,
  OPTIONS`). Live renewal against the real VIARA gateway is
  NOT_VERIFIED (mock only).

### B-04 — Desktop IPC/sandbox (AUD-04/SEC-05) — FIXED
- **Before:** `sandbox: false`; IPC read accepted arbitrary paths.
- **After:** `sandbox: true`; `apps/desktop/src/dicomPathValidation.ts`
  validates `viara:read-dicom-file` input — DICOM only (extension +
  DICM magic + 1 GiB cap, no symlinks, no dotfiles) plus a
  dialog-allow-list (path must have been chosen in a native file
  dialog this session).
- **Evidence:** IPC validation **13/13 PASS**; desktop smoke + mount
  PASS on the final dist; abuse probes all REJECTED — `/etc/passwd`,
  relative path, `~/.ssh/id_ed25519`, valid DICOM not chosen in a
  dialog. (The 4th probe runs only when the dataset resolves next to
  the checkout — in the packaged app it is skipped by design; the
  source-tree smoke run covers all 4.)

### B-17 — Guard gaps (AUD-06/SEC-08) — FIXED
- **Before:** `handleExportPng`, `handleAddMeasurement`,
  `handleViewModeChange`, `importFiles` had no `guardAction` calls.
- **After:** guards added at all four (measurement guarded by kind;
  PNG export's vacuous `canExport(true)` replaced with
  `canExport(!!currentImage)`; `importFiles` guards
  `localFileImport` with one trusted exception:
  `importFiles(files, {internalPatientFetch: true})` — the launched
  study arriving over DICOMweb, scope-checked by the launch itself;
  without it Patient Viewer could never show images).
- **Evidence:** remediation R9 — the patient "Measure" attempt button
  shows the visible refusal ("not available in Patient Viewer") and
  the readout holds no values; no PNG export in the patient shell.
  Modes-check M-b covers the same guard path.

### B-05 — Automated mount gate (AUD-05) — FIXED
- **Before:** mount-check was manual; a bad build could ship.
- **After:** `scripts/mount-gate.mjs` + `npm run build:verified`
  (build → serve dist → headless mount check → fail on mount error),
  documented as a required shipping step in `apps/viewer/README.md`.
- **Second D-transient variant found during remediation:** a build of
  identical source emitted a bundle in which the module-level
  `const PREFETCH_SETTLE_MS = 150` declaration was dropped while its
  single use inside `schedulePrefetch` survived as a bare identifier
  (bundle `index-Bk-4ly5h.js`, md5
  `a3e144d496209360581c760b20be930b`). The app mounted cleanly and
  passed the mount-only gate, but the FIRST frame change threw
  `ReferenceError: PREFETCH_SETTLE_MS is not defined` (flip-rotate
  34/35; the next rebuild of the same source inlined the const
  correctly — bundle `index-Cp9uXTJm.js`, md5
  `c86e028e75fbd934d406ca61f44505c1`, deterministic rebuild
  reproduced the identical hash). The gate now also drives a first
  interaction (import phantom → frame 1→3 → wait past the 150 ms
  prefetch settle window) and fails on any page error.
  **Negative test:** a dist copy corrupted to reintroduce the bare
  identifier mounts fine but the gate exits 1 with the exact
  ReferenceError — the interaction step catches what the mount-only
  gate missed. (`/tmp/corrupt-dist.py` reproduces the corruption;
  the bad dist was deleted after the test.)

### B-15 — LRU budget (PERF-003/AUD-08/PAR-14) — FIXED
- **Before:** 512 MB budget exercised to at most 0.4 MB (0.08%) in
  the browser; eviction never fired; cache count cumulative and
  path-dependent (auditor: 8 images at slice 100 vs claimed 3).
- **After:** real per-image bytes — `decodedImageBytes(rows, columns,
  bitsStored)` in `lib/cache.ts`; prefetch records the loader's
  `getPixelData().byteLength`; frame change and first image use
  `decodedImageBytes`. The count claim was fixed, not the count:
  the status line reads `Cache X MB / 512 MB · N images (tracked
  this session)`.
- **Evidence:** cache-eviction check **7/7** on the final dist —
  260-slice 1024×1024 series (520 MB decoded): eviction fired at
  slice 258, count plateaus at **256 images / 512.0 MB** while slices
  advance, cache never exceeds the budget, viewport still renders
  (Slice 260 / 260). Unit tests prove eviction at a small budget
  (24 KB, 3×8192 B) and at 512 MB with clinical-size images
  (1025×512 KB → 1 eviction, count 1024, bytes exactly 512 MB).
  Results: `artifacts/validation/cache-eviction-results.json`
  (re-run on the final dist; the earlier 08:41 run on the previous
  dist recorded the same plateau).

### B-16 — Installers / upgrade / rollback (PERF-007/PAR-06) — PARTIAL / REMAINING
- **Linux DONE:** `npm run dist:linux` produced `VIARA Desktop
  Workstation-0.1.0.AppImage` (128,647,386 bytes ≈ 123 MB) from the
  final dist. Verified in this VM: the AppImage runs directly with
  `--appimage-extract-and-run` + `TMPDIR=~/tmp` (`/tmp` is a 512 MB
  tmpfs — the ~290 MB extraction fails there; on a normal machine it
  runs directly) and passes the desktop smoke test (mounted, zero
  page errors, IPC probes rejected). No `.deb` for this release —
  the deb target needs a project homepage URL and viara.net is a
  parked domain (never use it as the homepage); the target was
  removed from `build.linux.target` until a real homepage +
  maintainer email exist.
- **Upgrade/rollback:** desktop procedure tested (upgrade 0.1.0 →
  0.1.1 → rollback to 0.1.0, preferences preserved) in
  `docs/delivery/upgrade-rollback.md` §1; web-container procedure
  written in `deployment/README.md` (tag-before-rebuild, verify the
  new bundle hash is served, rollback = retag + recreate).
  **Docker-host steps NOT_VERIFIED** — no Docker in this VM.
- **Windows/macOS installer REMAINING:** `npm run dist:win-installer`
  fails at the makensis step (Wine has no 32-bit support;
  `wine32:i386` uninstallable — the VM's amd64 `libzstd1` is a
  custom `+hatch2` build while the i386 candidate differs, and
  multi-arch co-install requires identical versions). The
  `viara-desktop-0.1.0-x64.nsis.7z` payload (123,249,724 bytes) is
  NOT a tested installer. Needs a Windows/macOS machine (+ a
  code-signing certificate for a signed installer; unsigned
  installers trigger SmartScreen warnings).

### PERF-002 — Entry timing — FIXED
- **Before:** `timeToFirstPaintMs` was negative in every auditor run
  (−277 to −779 ms); the modes note cited first paint 92–144 ms and
  time-to-mount 547–672 ms, neither of which reproduced (auditor:
  first paint 120–460 ms, time-to-mount 806–2700 ms).
- **After:** `firstPaintMs` is the pre-JS shell paint
  (navigation-relative), reported only as such; `timeToFirstPaintMs`
  is omitted when the paint predates module init — never negative.
  `timeToMountMs` is the honest viewer-render number. Unit tests with
  faked paint entries before/after module init. **Neither old range
  may be cited as a viewer performance claim.**

### PERF-005/SEC-07 — Entrypoint escaping — FIXED
- **Before:** `sed_escape` did not escape `"` or control characters
  in `VIEWER_DICOMWEB_BASE_URL`.
- **After:** `json_string_escape()` (JSON layer then sed-replacement
  layer, controls stripped via `tr -d '\000-\037\177'`) for
  `VIEWER_DICOMWEB_BASE_URL` and `VIEWER_MODE`; `sed_escape()` (sed
  layer only) kept for the allow-list JSON fragment (its structural
  quotes must survive; each origin already got its JSON layer from
  `origin_escaped`).
- **Evidence:** verified end-to-end with a hostile URL (quote,
  newline, tab, backslashes, pipe, ampersand): output parses as
  valid JSON, values round-trip exactly, and an injection attempt
  (`x", "injected": true, "y": "z`) stays inside the string value.

### Cheap / safe extras — FIXED
- **AUD-13:** JWT `exp` claim takes precedence over URL/fragment
  `exp`/`iat`; URL `exp` only for non-JWT tokens, then `iat +
  maxAge`. Tests rewritten/added.
- **AUD-14:** structured `mode` field on `AuditEvent`
  (`filterAuditEventsByMode` added); old `[mode:<mode>]` detail
  prefix retired.
- **AUD-15:** PNG footer canvas widened to the longest metadata line
  (scratch-context measure, +20 px). F-check PNG now **615×184**
  (was 64×184, height unchanged); remediation R5 PNG **615×376**
  for the 256 px phantom.
- **SEC-03:** expired launch token in patient mode now reports
  `token-expired` with a bilingual expired-link message instead of
  the generic `no-launch`. Remediation R8.
- **PERF-010:** import-errors header is now generic ("Some files
  could not be imported:") with no misleading count.
- **PERF-011:** the dcmjs `Invalid vr type ox - using OW` triple is
  suppressed by a scoped `console.error` filter
  (`lib/suppressKnownWarnings.ts`), imported FIRST in `main.tsx` —
  dcmjs's bundled loglevel BINDS `console.error` at module-load
  time, so a filter installed after the dcmjs import never sees
  those calls (an inline filter in `main.tsx`'s body was proven
  ineffective by the remediation check). The substitution (OW for
  16-bit pixel data) is correct; `xs`→US and unknown→UN fallbacks
  stay visible. Counted on `window.__viaraSuppressedVrWarnings`.
  Cache-eviction run on the final dist: **0** such warnings in the
  console (was ~55 in the audit run).

### Not touched (by design)
- **AUD-07** (rescale heuristic) — needs a design decision on the
  heuristic; listed as a recommendation, not silently changed.
- **SEC-10, PAR-16, G3-10** — marked "by design" in the audit.

## 3. Commands run (final regression, in order)

```sh
cd apps/viewer && npx tsc -b                                  # clean
cd apps/viewer && npx vitest run                              # 526/526
cd apps/viewer && npm run build:verified                       # mount + interaction PASS
.venv/bin/python datasets/validate_geometry.py                 # 47/47
.venv/bin/python datasets/validate_volume.py                   # 36/36
.venv/bin/python datasets/validate_large_series.py             # 15/15
.venv/bin/python datasets/validate_comparison.py               # 10/10
node tests/headless/milestone-c-check.mjs                      # 33/33
node tests/headless/milestone-d-probe.mjs                      # 19/19
node tests/headless/milestone-e-check.mjs                      # 34/34
node tests/headless/milestone-f-check.mjs                      # 37/37
node tests/headless/modes-check.mjs                            # 25/25
node tests/headless/remediation-check.mjs                      # 26/26
node tests/headless/flip-rotate-pixel-diff.mjs                 # 35/35
node tests/headless/cache-eviction-check.mjs                   # 7/7
cd apps/desktop && npm run test:ipc-validation                 # 13/13
cd apps/desktop && npm run test:mount                          # PASS
cd apps/desktop && npm run smoke                              # PASS (final dist)
cd apps/desktop && npm run dist:linux                          # AppImage 123 MB
```

## 4. What remains NOT_VERIFIED

- User GPU-machine render; live PACS / real VIARA backend gateway
  (including live renewal and the `pacs_viewer_token` cookie
  discrepancy from the audit); Docker deployment run; CSP in a
  running server; memory at scale; real clinical series.
- Windows/macOS installer (needs a Windows/macOS machine); desktop
  native file dialogs on a real machine; desktop auto-update remains
  an inert stub by design.
- Gate 8 (Diagnostic Use Readiness) still FAIL — no engineering fix
  in this remediation passes it.
- The B-02 one-off flake (1 occurrence, not reproduced) — see §2.
- ZIP v6 (3.3 MB, link expired Dec 3, 2026 09:15 EET), ZIP v5
  (expired Dec 3, 2026 08:25 EET), ZIP v4 (expired Dec 3, 2026
  07:43 EET) are all expired; a fresh ZIP (v7) is needed from the
  final dist when the user tests.
- The Linux desktop tarball `viara-desktop-linux-x64.tar.xz` (92 MB,
  uploaded 2026-12-01, link expired Dec 3, 2026 09:21 EET) was never
  run on a real Linux desktop.

## Addendum — full regression re-run on the current tree dist (2026-12-01, audit coordinator)

The tree dist had been rebuilt by a parallel worker to `index-Cn6RKqtI.js` (md5 `eea5e74fda9679108f97635c874da69c`) after the remediation regression ran on Cp9uXTJm. The coordinator re-ran the full table against the current dist (no source changes in between; the mount gate's rebuild reproduced the identical hash):

- Vitest **528/528 PASS** (24 files; +2 tests vs the remediation run — the parallel worker's phase-2 tests)
- `tsc -b` clean; geometry **47/47**, volume **36/36**, large-series **15/15**, comparison **10/10**
- Mount gate **PASS** (`mounted: true`, interaction "phantom imported, frame 1 -> 3, prefetch settled", zero page errors)
- Headless C **33/33**, D **19/19**, E **34/34**, F **37/37**, modes **25/25**, remediation **26/26**, flip-rotate **35/35**, cache-eviction **7/7**
- B-11 headless verification: **VERIFIED** (full-slab AvgIP −40.5 HU in the UI)

The dist caveat in §0/§6 is now closed for this bundle. Release is still NOT approved — an independent re-audit is required.

## Addendum 2 — coordinator final verification after the nine remaining patches (2026-12-01)

After the §1/§3 regression, the coordinator applied nine further patches from the phase-2 report (see `artifacts/validation/remediation-evidence-note.md` for the full record): AUD-10 (unknown transfer syntax now errors explicitly instead of a silent black viewport — the one STILL OPEN defect at the end of phase 2), AUD-07 (rescale fallback), AUD-16 (zero-length angle surfaced), PERF-009 (frame input clamp), AUD-09 (`numberOfFrames` exposed + multiframe warning), SEC-06 (entrypoint writes the CSP override file), AUD-17 (stale comments), AUD-18 (debug handles gated behind dev/`?debug=`), and the desktop viewer-dist re-sync + AppImage re-pack.

Final dist: `index-AXnfkXbO.js`, md5 `2d76ee1c8101b6133d9cd9212bd8af6f`, mount-gate PASS. Final numbers on that exact dist: Vitest **529/529 PASS** (24 files), `tsc -b` clean, geometry **47/47**, volume **36/36**, large-series **15/15**, comparison **10/10**, headless modes **25/25**, C **33/33**, D **19/19**, E **34/34**, F **37/37**, import-integrity **16/16**, flip-rotate **35/35**, cache-eviction **7/7**, phase-2 **33/33** (the two AUD-10 gates now pass), remediation **26/26**, auditor P4 retest **7/7**, desktop IPC **13/13**, smoke/mount/pack:linux PASS. B-16 Windows NSIS remains STILL OPEN (environment-blocked); everything else in B-01..B-17 is FIXED. Release is still NOT approved — an independent re-audit is required.
