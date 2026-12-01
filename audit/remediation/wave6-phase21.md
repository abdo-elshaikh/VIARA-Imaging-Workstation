# Wave 6 + Phase 21 — Straggler Remediation and Final Design Polish

**Date:** 2026-12-01. **Agent:** Wave 6 + Phase 21 agent (did not build the code, did not
perform the audit or Waves 1–5). **Status: STILL NOT APPROVED** — engineering prototype,
no clinical use. Nothing in this wave is marked `FIXED_AND_VERIFIED`; Phase 22 re-audit
decides verification.

**Dist — before:** `apps/viewer/dist/assets/index-D8krKyTt.js`, md5
`00ade9dd4d3db74df9cfba1d486a7b49`; CSS `index-C-u6QcJy.css`, md5
`880f93baef5d295fca3f0b2bab5cce46` (Wave 5 output; verified before any change).
Baseline Vitest 667/667 (36 files); `npx tsc -b` clean.

**Dist — after (this wave):** `apps/viewer/dist/assets/index-CcSV-hHD.js`, md5
`9e5b252fa7f0212a7f2cf33402992e58`; CSS `index-C-u6QcJy.css`, md5
`880f93baef5d295fca3f0b2bab5cce46` (unchanged — all fixes are logic, no styles).
Built via `cd apps/viewer && npm run build:verified` (mount gate PASS first try).
Backups of every changed file: `~/workspace/.audit-backup/wave6-phase21/`.

**Register after this wave:** 68 rows with Final `FIXED_NOT_VERIFIED` (65 Status
FIXED + 3 Status PARTIAL: A4-15, A5-06, A6-04) — 62 from Waves 1–5 plus the 6
Wave 6 rows (A6-03, A3-13, A6-05, A6-07, A6-08 fixed; A5-06 PARTIAL), 1
ACCEPTED_WITH_DOCUMENTED_LIMITATION (A1-02), 0 OPEN from the Wave 6 scope.
A4-15 stays PARTIAL (scope unchanged in Phase 21 — see §B.3). Never
FIXED_AND_VERIFIED. B-16 (Windows installer) remains open — the user builds it
himself on his Windows machine.

**No uploads, no ZIPs packaged in this wave. No live-server changes**
(deployment on `viara.tailcdb840.ts.net` remains PAUSED by the user). No
`docker compose up` was run (no Docker in this VM). Synthetic datasets only.

---

## Part A — Wave 6 stragglers

### A6-03 (P2) — Desktop shell has no window-open / navigation / webview handlers — FIXED

**Before:** `grep` found zero hits for `setWindowOpenHandler`, `will-navigate`,
`will-attach-webview` in `apps/desktop/src`. Latent gap: no `window.open`,
`target=_blank`, or `location.href` exists in viewer or desktop source today,
so nothing was exploitable — but a future viewer change (or a loaded page)
could navigate the shell out of the viewer or open arbitrary external pages
inside the app window.

**Fix:**
- New pure module `apps/desktop/src/navigationPolicy.ts` (no Electron imports,
  unit-testable): `decideWindowOpen` (deny by default;
  `ALLOWED_EXTERNAL_ORIGINS` is EMPTY — no external link exists today, so every
  `window.open` is denied; an allow-listed https origin would return
  `allow-external` for `shell.openExternal`), `isViewerDocumentUrl` (same
  `file://` path with any query, or same origin+path for the localhost dev
  server), `decideNavigation` (only to the viewer document),
  `decideWebviewAttach` (always `'deny'`).
- `apps/desktop/src/main.ts`: imports `shell` + the policy functions; wires
  `wc.setWindowOpenHandler` (deny in-app, `openExternal` if allow-listed),
  `will-navigate` (`preventDefault` unless viewer document),
  `will-attach-webview` (`preventDefault`); header security-posture docstring
  updated. `runSmokeTest` extended with live probes (`window.open(
  'https://example.com')` must return null; `location.href` assignment must
  leave the window on the viewer document) and the exit condition now includes
  `navigationProbesAllDenied`.

**After (evidence):**
- New `apps/desktop/scripts/test-navigation-policy.mjs`: **7/7 PASS**; new npm
  script `test:navigation-policy`. Desktop `typecheck` clean.
- Live desktop smoke on the exact new dist (`npm run smoke`, non-hidden
  TMPDIR): `window.open('https://example.com')` → `DENIED-null`,
  `location.href` assignment → `DENIED-stayed-on-viewer`,
  `navigationProbesAllDenied: true`, `mounted: true`, 0 page errors.
- AppImage smoke on the re-packed artifact: same probes DENIED (see §A.7).

### A3-13 (P3) — PNG export metadata lives in footer pixels only; cropping strips it — FIXED

**Before:** derivation metadata (Study/Series/SOP UID, window, export date,
NON-DIAGNOSTIC label) was burned into the footer pixels only. Cropping the
footer removed ALL provenance from the file.

**Fix** (`apps/viewer/src/lib/export.ts`, `App.tsx` `handleExportPng`):
- `embedPngTextChunks` now inserts **TWO chunks per metadata field,
  immediately after IHDR**: a **tEXt** chunk (Latin-1, transliterated via
  exported `toLatin1Text`: '—'→'-', '°'→'deg', any other non-Latin-1→'?')
  first, then an **iTXt** chunk (UTF-8, exact). The finding's proposed
  correction literally says "tEXt chunks", and a Phase 22 re-audit may parse
  for tEXt specifically; the iTXt twin keeps the values verbatim ('—', '°'),
  which tEXt cannot encode. Dict-based readers (e.g. Pillow's `im.text`)
  keep the later iTXt value for a repeated keyword.
- Shared `assembleChunk(type, data)` (length + type + data + CRC32 over
  type+data) + `assertValidKeyword` (1–79 bytes, printable Latin-1, no
  leading/trailing/consecutive spaces); `buildTEXtChunk` / `buildITXtChunk`
  are thin wrappers. `embedPngTextChunks` throws on non-PNG / non-IHDR input,
  so the caller surfaces an export error instead of silently shipping a
  footer-only PNG. `parsePngTextChunks` now reports the chunk flavour
  (`chunk: 'tEXt' | 'iTXt'`) per entry. A `tsc` error from
  `new Blob([stamped])` (TS 5.9 `Uint8Array<ArrayBufferLike>` vs `BlobPart`)
  was fixed by typing the return as `Uint8Array<ArrayBuffer>`.
- Process note: the first dual-chunk edit attempt failed (`old_text` not
  found — I mistyped the original `buildITXtChunk`, including a duplicated
  "compression method" line that does not exist in the file). I re-read the
  actual function (lines ~170–210) and refactored cleanly; no file was left
  half-edited.

**After (evidence):**
- `export.test.ts` **20/20** (6 new: dual-chunk round-trip verbatim incl. '—'
  and '°'; chunks immediately after IHDR with CRCs validated by an
  INDEPENDENT test-side CRC32; `exportMetadataEntries` matches footer lines
  field-for-field; missing values render '—' in iTXt and '-' in tEXt; throws
  on non-PNG / bad keyword; `toLatin1Text` transliteration).
- Headless end-to-end `tests/headless/wave6-png-export-check.mjs` (independent
  Node parser, own CRC32) on the exact new dist: **15/15 PASS**. Real export
  (32,370 bytes) carries **7 tEXt + 7 iTXt chunks**, all CRCs valid, exact
  values: Study UID `1.2.826.0.1.3680043.8.498.38038141909108577931230305512492347028`,
  Series UID `...90887875219130572927555218625521418270`, SOP UID
  `...87495108298058283158138821750687714153`, WW 400, WL 40, Exported
  `01 Dec 2026, 17:59:56`, Label `NON-DIAGNOSTIC — derived image` (iTXt) /
  `NON-DIAGNOSTIC - derived image` (tEXt).
- **Crop survival proven:** all 14 entries survive a chunk-preserving footer
  crop (615×376 → 615×256). Investigation note: a naive PIL crop+save
  "fails" this test for ANY embedded-chunk approach — Pillow 10.2.0 reads
  iTXt into `im.text` correctly but `crop()` drops the `text` attribute and
  even a direct re-save of the loaded file writes no text chunks; a control
  test with a hand-built tEXt-only PNG failed identically. The check therefore
  crops with a chunk-preserving Python cropper (PIL decode + filter-0 IDAT
  re-encode + verbatim copy of ancillary chunks) — what any chunk-preserving
  editor does.

### A5-06 (P3) — Residual heap growth across open/close cycles — PARTIAL (identified, documented, not fixed)

**Before:** small perfectly monotonic used-heap growth persisted across
open/close cycles even after forced GC before each sample; total heap flat and
LRU returns to 0 after every close (Wave 5 baseline 20.9→22.6 MB, +1.7 MB).

**Investigation** (new diagnostic scripts `tests/headless/wave6-heap-diff.mjs`,
`heap-snapshot-lib.mjs`, `wave6-heap-parse.mjs`, `wave6-heap-retainers.mjs`,
`wave6-heap-buffers.mjs`):
- **Parser bug found and fixed mid-investigation:** my first
  `aggregateSnapshot` walked edges inline — wrong, because in `.heapsnapshot`
  JSON the top-level `nodes` array holds ONLY node records (`nodes.length` =
  `node_count × 6` exactly; edges live in a separate top-level `edges` array).
  The first diff was garbage (300k nodes in `undefined:undefined`, NaN
  self-sizes). Fixed to stride `nodeFieldCount` only with a layout assertion;
  the corrected parse is in `heap-snapshot-lib.mjs`, shared by the diff and
  parse scripts.
- **Reproduction** (new dist, Wave 5 method, 10 open/close cycles of the
  5-slice phantom, forced GC): heap series `18.1, 18.8, 19.4, 19.6, 19.9, 20.1,
  20.0, 20.2, 20.8, 21.0` MB — **+2.9 MB over 10 cycles** (different run
  baseline — first sample here is post-cycle-1, not a true pre-cycle baseline;
  total heap flat 28–31 MB; 0 page errors). Snapshot self-size: before 302,806
  nodes / 22.0 MB → after 342,815 nodes / 27.4 MB (**+40,009 nodes, +5.39 MB**).
  Snapshots: `~/workspace/.verify-tmp/wave6/wave6-heap-before.heapsnapshot`
  (31.5 MB), `wave6-heap-after.heapsnapshot` (35.3 MB).
- **Retained set identified with retainer paths (not guessed):**
  1. **12 × exactly 128.0 KB `JSArrayBufferData` = +1.54 MB** (70 buffers /
     1,671.5 KB after vs 39 / 133.3 KB before; +31 nodes). They are parsed DICOM
     dataset `PixelData` buffers held in Cornerstone's **global metadata
     cache** — `@cornerstonejs/metadata` `CacheData.mapCacheData` (static
     `Map`), which caches NATURALIZED/INSTANCE/etc. metadata per (type,
     imageId). Retainer path e.g.: `JSArrayBufferData ← ArrayBuffer ← Array[0]
     ← Array[0] ← Object[PixelData] ← … ← Map[table] ← closure:Nc[mapCacheData]
     ← Context ← closure ← console[error] ← Window`. The `console[error]` hop
     is the BFS *shortest* path (the viewer's `suppressKnownWarnings.ts`
     console.error wrapper closure shares the Rollup-hoisted bundle scope with
     the cache class) — it is NOT the sole cause; the class is a global
     singleton reachable from any live Cornerstone object. The `.dcm` files are
     132,160 bytes each; the retained buffers are exactly 131,072 bytes. A
     second buffer shape is retained via optimized code:
     `… ← Int16Array[pixelData] ← Object[imageFrame] ← Object:Wu[csImage] ←
     Context ← InstructionStream ← Code ← … ← (Strong root list)` (V8
     optimized code retaining its context).
  2. **V8 JIT/code growth ≈ +3 MB self-size**: `InstructionStream` +1,642
     nodes / +2,056 KB, `TrustedByteArray` +3,367 / +351 KB, `FeedbackVector`
     +1,454 / +221 KB, `Code` +1,642 / +116 KB, `BytecodeArray` +247 / +88 KB,
     `ScopeInfo` +1,199, closures +1,900, `SharedFunctionInfo` +578 — compiled
     code + feedback for hot import/close paths. Runtime infrastructure, not
     app data.
  3. **Interned UID strings: 61 string nodes containing '1.2.826', 4.7 KB
     total**, retained by V8's internalized/external string tables
     (`synthetic:(Internalized strings)` / `(External strings)` → GC roots),
     not by any app object. Small and bounded by distinct UIDs seen.
  4. **DOMRectReadOnly: 302 nodes, 16.5 KB**, retained by `LayoutShift`
     entries in the browser `performance` timeline (`LayoutShiftAttribution →
     LayoutShift → Performance → Window`). Blink infrastructure.
  5. Other small growth: `Map` +1,406, `Object` +1,206, `Array` +928 — ~100 KB
     generic.
- **"Never cleared" verified:** `grep metaData|clearCache|removeProvider`
  across `apps/viewer/src/lib/cornerstone.ts`, `cleanup.ts`, `loaderCache.ts`,
  `App.tsx` returns NOTHING — the viewer never touches the metadata cache.
  `@cornerstonejs/core` re-exports `metaData` but only 9 names (no
  `clear`/`clearQuery`); the cache-clear APIs (`clearCacheData`,
  `clearTypedCacheData`) live in `@cornerstonejs/metadata` 5.24.0, which is a
  transitive dep only (in `package-lock.json`, not in viewer `package.json`).
  `cleanup.ts` documents the close-path contract (image cache purge,
  fileManager removal) and is where a future fix would hook in.

**Verdict — PARTIAL, no code fix in this wave.** The fix needs
`@cornerstonejs/metadata` as a new direct dependency + a close-path change
(per-imageId `clearTypedCacheData` across NATURALIZED/INSTANCE/URI_MODULE/
IMAGE_PLANE/FRAME_MODULE/GENERAL_IMAGE + `clearQuery` for FRAME_IMAGE_IDS/
BASE_IMAGE_ID on close; full `clearCacheData()` only when nothing remains open)
+ heap-diff re-verification. The close path is the most regression-sensitive
area (Wave 3 ABA incident: a close-path purge poisoned the next import's
cache). A rushed change here is not safe in this wave; the retained set is now
precisely documented instead. The forced-GC cycle check WAS re-run (this
heap-diff run + `wave3-check` W3-03 in the final regression, threshold
<15 MB).

### A6-05 (P3) — Docker compose mock mount exposes the whole project tree — FIXED

**Before:** `deployment/docker-compose.yml` `mock-gateway` mounted `../:/app:ro`
— the whole project tree read-only — because the mock resolves datasets
relative to its own file. If a real `.env` ever existed in the tree it would be
exposed to the container.

**Fix:** two narrow read-only mounts: `../datasets:/app/datasets:ro` +
`../apps/viewer/tests/mock-dicomweb-server.mjs:/app/apps/viewer/tests/mock-dicomweb-server.mjs:ro`.
Layout mirrors the repo so the mock's relative resolution
(`apps/viewer/tests` → `../../../datasets`) still lands on `/app/datasets`.
Comment updated. New lint `scripts/check-compose-mounts.mjs`
(dependency-free line scan; fails exit 1 if any service bind-mounts the repo
root or above). Verified the mock's only filesystem dependencies are its own
file + `datasets/` (Node built-ins only; reads `ground-truth.json` + `.dcm`
files under `DATASETS_DIR`).

**After (evidence):**
- Lint **PASS** on the fixed compose (3 volume entries); **FAIL exit 1 on the
  pre-fix compose** (negative control). The control caught my own bug: the
  first regex `(\S+):` was greedy (captured to the last colon), so the pre-fix
  compose passed; fixed to `([^:]+):` — after the fix the control fails as it
  must (`mock-gateway: bind-mounts the repo root (or above): ../`).
- Mock verified serving from a container-equivalent narrowed layout (scratch
  tree `~/workspace/verify-tmp-wave6/mock-root/` with the mock file COPIED —
  not symlinked, so `__dirname` resolution is genuinely tested — and
  `datasets` symlinked): `/studies` 200, QIDO series/instances 200, WADO
  frame 200 (131,072 bytes), instance 200 (132,160 bytes). (An earlier 404 was
  my own invented-UID URL, corrected with real UIDs from the listing.)
- **Recorded honestly: a live `docker compose up` was NOT run here (no Docker
  in this VM).**

### A6-07 (P3) — Desktop IPC path validation rejects ANY dot-component path — FIXED

**Before:** `validateDicomPathString` rejected any path containing a
dot-component (dotfile/dot-directory). This was the exact cause of the Wave 5
honest finding: the IPC suite failed 11/13 under a hidden TMPDIR like
`~/workspace/.verify-tmp`.

**Fix** (`apps/desktop/src/dicomPathValidation.ts`): the dot rule is scoped to
(a) dot-FILE names (basename starts with '.') and (b) sensitive
dot-directories `SENSITIVE_DOT_DIRECTORIES = {'.ssh', '.gnupg', '.config'}`
(the register's exact list). Benign dot-directories (`.verify-tmp`, `.hidden`,
`.archive`) no longer block. Module docstring + `main.ts` comments updated.
`apps/desktop/scripts/test-ipc-validation.mjs`: old single dot test replaced
by 3 tests (benign `.hidden` dot-dir accepted; dotfile `.secret.dcm`
rejected; `.ssh`/`.gnupg`/`.config` rejected). Suite is now **15 tests** (was
13).

**After (evidence):** **15/15 PASS under all three TMPDIRs** — `/tmp`, hidden
`~/workspace/.verify-tmp/wave6` (the exact Wave 5 failure case), non-hidden
`~/workspace/verify-tmp-wave6`. Desktop `typecheck` clean. Live desktop smoke
on the final dist: `~/.ssh/id_ed25519` probe REJECTED ("sensitive
dot-directory component is not readable"), `ipcAbuseProbesAllRejected: true`.

### A6-08 (P3) — JSON study import accepts any non-empty string as a DICOM UID — FIXED

**Before:** `isValidUid(v)` was only `typeof v === 'string' && v.length > 0` —
no DICOM UID syntax check. A study with `studyInstanceUID: 'not-a-uid!!'`
imported silently.

**Fix** (`apps/viewer/src/lib/persistence.ts`): added exported `isValidDicomUid`
(DICOM PS3.5 §9.1: digits and dots only, ≤64 chars, regex
`^[0-9]+(\.[0-9]+)*$` — forbids leading/trailing dots and empty components).
Applied to all true UID fields: `validateStudyData.studyInstanceUID`,
`validateMeasurement` study/series/SOP, `validateKeyImage` series/SOP,
`validateSegment` series, `validateRegistration` source/target study+series
and non-null FrameOfReference UIDs. Malformed UIDs are rejected with an
explicit `PersistenceError` naming the field and the rule.
- Deliberate design decision, documented in code: record `id` fields
  (`'meas-1'`, `'key-1'`) are internal identifiers, NOT DICOM UIDs — they keep
  the non-empty-string check. Study/Series UID fields additionally accept the
  app's own grouping sentinels `MISSING_STUDY_UID` / `MISSING_SERIES_UID`
  (imported from `./dicom`; no circular import — `dicom.ts` imports only
  geometry + externals), because a DICOM file lacking the tag is grouped under
  the sentinel and its annotations are persisted under that key; rejecting the
  sentinel on load would make annotations on UID-less studies unloadable.
  SOP/FoR UIDs have no sentinel and are strict.
- Test fixture updates (test data, not weakened assertions — old fixtures used
  invalid letter-UIDs): `persistence.test.ts` `STUDY_A '1.2.3.4.A'`→
  `'1.2.3.4.1'`, `STUDY_B`→`'1.2.3.4.2'`, `SERIES_A`→`'1.2.3.4.1.1'`,
  SOPs→`'1.2.3.4.1.1.1'`/`'1.2.3.4.1.1.2'`; `persistence-segments.test.ts`
  UID `'1.2.3.study'`→`'1.2.3.4.100'`, `SERIES`→`'1.2.3.4.100.1'`,
  `targetFrameOfReferenceUID '1.2.3.for'`→`'1.2.3.4.100.9'`,
  `targetSeriesUID '1.2.3.series-shifted'`→`'1.2.3.4.100.2'`, mismatch-test
  UID `'1.2.3.other'`→`'1.2.3.4.999'`.

**After (evidence):** 5 new regression tests (4 in `persistence.test.ts`: 8
malformed study UIDs incl. `'not-a-uid!!'`, `'1..2.3'`, `'.1.2.3'`,
`'1.2.3.'`, 65-char, trailing space; malformed series/SOP in measurements and
key images; 64-char max UID imports; missing-study sentinel still loads; 1 in
`persistence-segments.test.ts`: malformed registration sourceSeriesUID /
targetFrameOfReferenceUID). Full Vitest **678/678** (36 files) on the exact new
dist.

### A6-07 / A6-03 — desktop re-pack (A1-01 guard)

The viewer dist changed in this wave, so the Wave 5 AppImage (which embedded
the Wave 4 dist) was stale. Re-packed via the documented chain
(`copy-viewer-dist` + `pack:linux` + `dist:linux`); see §A.7.

---

## Part B — Phase 21 final design polish pass

### B.1 Fresh screenshots — 13/13 PASS

Script: `tests/headless/wave6-phase21-screenshots.mjs` (fresh screenshots of all
three modes at 1400×900 and 1280×720 on the exact final dist, plus re-measurement
of the Wave 4 design fixes). **PHASE21-SCREENSHOTS: 13/13 PASS**, 0 page errors
across all sessions. Inventory (`artifacts/audit/screenshots/final/`):

| File | What it shows |
|---|---|
| `p21-web-1400x900.png` | Web Viewer, 5-slice phantom, 50.0 mm distance drawn |
| `p21-web-labels-on-1400x900.png` | Web, toolbar labels ON (9 labels, 6 captions) |
| `p21-web-1280x720.png` | Web Viewer at 1280×720 |
| `p21-web-labels-on-1280x720.png` | Web labels ON at 1280×720 |
| `p21-desktop-1400x900.png` | Desktop Workstation at 1400×900 |
| `p21-desktop-1280x720.png` | Desktop at 1280×720 |
| `p21-patient-1400x900.png` | Patient Viewer, study LOADED via mock launch |
| `p21-patient-1280x720.png` | Patient Viewer loaded at 1280×720 |
| `p21-web-mpr-1400x900.png` | MPR, volume phantom, 3 panes |
| `p21-web-preferences-1400x900.png` | Preferences panel open (scrolled into view) |

Measured confirmations (all on the new dist):
- **V4-01/A4-10** hint not truncated: web 1400×900, web 1280×720, desktop
  1400×900, desktop 1280×720 — text `"Viewer ready · 5 file(s)"`,
  scrollWidth = clientWidth = 122 in every case.
- **A4-09** labels ON: 9 tool labels, 6 group captions at both widths.
- **V4-02** patient preset placeholder `'Preset / إعداد'` fits at both widths
  (canvas-measured text 77 px vs select clientWidth 168 px).
- **A4-11** MPR panes: exactly 3 control rows each, heights 101 / 101 / 101 px
  (≤120 px).
- **A4-15** preferences panel toggles with the P key: `aria-expanded`
  true → false → true; body renders when open (header `PREFERENCESHide`,
  minimal-preferences text, presets, shortcuts table).

### B.2 Comparison vs Wave 4 after-screenshots — no visual regression

- **Web 1400×900** (`p21-web-1400x900.png` vs `w4-measure-50mm.png`):
  pixel-identical layout — same dark phantom slice 3 with the small marker and
  the `Dist 50.0 mm` line, same toolbar, same metadata panel. (The dark
  viewport is the phantom's nature at WW 400 / WL 40, not a render failure;
  identical in Wave 4.) Only difference: heap readout 31.8 MB (w4) vs 24.6 MB
  (p21) — runtime variance.
- **MPR** (`p21-web-mpr-1400x900.png` vs `w4-mpr-1400x900.png`): identical —
  same 10 mm sphere in all three planes, same crosshairs, same 3-row controls.
- **Labels ON** (`p21-web-labels-on-1400x900.png` vs `w4-toolbar-labels-on.png`):
  same grouped captions (LAYOUT / VIEW TOOLS / MEASURE / TRANSFORM / CINE)
  and legible tool labels; toolbar grows to 3 rows and the viewport shrinks
  accordingly — the designed trade-off of the toggle.
- **Web 1280×720** (`p21-web-1280x720.png` vs `w4-toolbar-1280x720.png`):
  pixel-identical layout, including the pre-existing nits (see §B.4).
- **Desktop 1400×900**: renders correctly with the "VIARA Desktop
  Workstation" pill; hint not truncated. (Mode pill hidden at 1280×720 is the
  intended A4-10 responsive rule — hidden below 1366 px.)
- **Patient — IMPROVED, not regressed:** the Wave 4 reference
  (`w4-patient-1400x900.png`) shows the **no-launch refusal state**
  ("Refusal code: no-launch. No study was loaded.") — Wave 4 never had a
  loaded patient-study screenshot. The Phase 21 shots show the study genuinely
  loaded (Slice 1/5, "Image 1 of 5", frame slider, CT badge, "Patient study"
  active). See the harness note below for how that was achieved.

### B.3 Two harness findings caught and fixed during Phase 21 (not product defects)

1. **Patient launch needs a config.json gateway (A6-01 launch contract).**
   The first Phase 21 run timed out waiting for `Slice 1 / 5` in patient mode.
   A debug probe showed the launched study failing with "No DICOMweb endpoint
   is configured for this launch." Root cause: a launched session resolves its
   gateway origin from **config.json only**; a stored base URL (sessionStorage
   `viara.dicomweb.baseUrl`) is never used for a launch, and the shipped
   dist's config.json carries `"dicomwebBaseUrl": ""`. The script (copied from
   the final-look pattern) set sessionStorage and served the raw dist, so the
   launch could never work. Fixed by adopting the modes-check pattern: serve a
   COPY of dist whose config.json declares the mock gateway
   (`http://127.0.0.1:8043`), and drop the sessionStorage init script. The
   served copy is scratch under TMP, never the shipped dist. In production the
   gateway comes from the deployed config.json, so this is a harness-config
   issue, not a product bug — but it does mean every earlier "patient
   screenshot" that used the sessionStorage pattern (including Wave 4's
   `w4-patient-1400x900.png`) was an unlaunched state, and that should be
   known when comparing.
2. **Preferences-probe correction.** The first draft of the Phase 21
   preferences check pressed P once and asserted panel height > 0 — it
   "passed" while the panel was in fact CLOSED (42 px header) and below the
   fold. The panel mounts OPEN by default (`prefsOpen=true`) in the right
   sidebar below the metadata panel, so P *closed* it, and the 42 px header
   sits at y≈2857, invisible in a 900 px screenshot. A focused debug probe
   (panel rect before P: y=2857.25, h=913.25; after P: h=42, button "Show")
   proved it. Corrected check: verify the toggle both ways via `aria-expanded`
   (true → false → true) and `scrollIntoViewIfNeeded()` before the screenshot.
   The corrected shot genuinely shows the panel. The script's header comment
   also claimed the leg checked the Wave 4 custom preset's persistence — it did
   not (a fresh browser context has no such preset); persistence was verified
   in Wave 4 (W4-14) and is not re-tested here. The comment was fixed.

### B.4 Polish decision — NO FURTHER POLISH APPLIED (valid outcome, with reasons)

**A4-15 stays PARTIAL.** The panel toggles correctly, renders its content, and
its stated minimal scope (custom presets persisted to localStorage
`viara.preferences.v1`, toolbar-labels toggle, read-only shortcuts table) is
honest and self-described in the panel itself. Extending it (hanging-protocol
editing, key-binding editing) is behaviour, not CSS/text — it belongs to a
later wave, not Phase 21. No safe small addition was identified: the panel
already states its own limits clearly.

**Remaining cosmetic nits (all pre-existing Wave 4 state, recorded, not fixed):**
1. Protocol select truncated at 1280×720 (`"CT — Axial + MPR (2…"` — the
   `(2x2)` is hidden). The toolbar is squeezed at that width; fixing it needs
   a toolbar layout change that risks the verified Wave 4 layout. Not a safe
   CSS-only tweak — belongs to a later wave.
2. Patient bottom slice-slider row slightly unbalanced (slider ~40% width,
   label right-aligned). Pre-existing layout; same reasoning.
3. Patient topbar reads `"Viewer ready · 6 file(s)"` for a 5-frame launch —
   an open counter question for Phase 22 (possibly counts something beyond
   the 5 instances; not investigated here).
4. Metadata panel at 1280×720 scrolls (long UIDs wrap, "Instance Number"
   label wraps to two lines). Functional, pre-existing.
5. Preferences screenshot: the panel header "PREFERENCES" is slightly clipped
   at the top edge after `scrollIntoViewIfNeeded` (the sticky topbar overlaps
   it) — a screenshot artifact, also present in `w4-preferences.png`; the
   panel content is fully readable.

No CSS or text change was made in Phase 21. Nothing was invented to justify
the pass.

### B.5 A6-07 / A6-03 — desktop re-pack and AppImage verification

- **Before:** on-disk AppImage was Wave 5's final (`128,663,723` bytes, md5
  `a5ed8f05fe18c2956f1dbba9869d73ad`, verified — it embedded the Wave 4 dist).
- **Action:** `npm run copy-viewer-dist` (embedded bundle md5 now
  `9e5b252f…`), then `npm run pack:linux` + `npm run dist:linux`.
- **After:** new AppImage `apps/desktop/release/VIARA Desktop Workstation-0.1.0.AppImage`,
  **128,667,808 bytes, md5 `2c8344d728a69a5d6dec4bddc57c67cc`**. Verified by
  extraction (`--appimage-extract` under `~/workspace/.verify-tmp/wave6/appimage-extract`,
  NOT /tmp): embedded `resources/viewer-dist/assets/index-CcSV-hHD.js` md5
  `9e5b252fa7f0212a7f2cf33402992e58` ✓, embedded CSS md5
  `880f93baef5d295fca3f0b2bab5cce46` ✓, `diff -rq` embedded `viewer-dist/` vs
  `apps/viewer/dist/` **clean (byte-identical)**, embedded
  `viewer-dist/NOTICE` present (101 packages).
- **AppImage smoke on the artifact itself** (`--appimage-extract-and-run`,
  `VIARA_DESKTOP_SMOKE_TEST=1`, exit 0): `mounted: true`, 0 page errors,
  "Viewer ready", preload bridge present, all IPC abuse probes rejected,
  navigation probes DENIED. Honest note: the artifact smoke ran **3 of 4**
  IPC probes — the 4th (`valid-dicom-not-dialog-chosen`) is conditional on the
  dataset file existing at a path resolved relative to `main.js`
  (`__dirname/../../..` → `datasets/synthetic-large-series/LARGE-0001.dcm`),
  which does not exist inside the extracted artifact; the same probe DID run
  and reject in the dev smoke (`npm run smoke`) on the same dist. Same
  behaviour as Wave 5's AppImage smoke. Not a product issue.
- The `linux-unpacked` directory in `apps/desktop/release/` is the
  `pack:linux` (`--dir`) output; the AppImage is the `dist:linux` output.
  The old `viara-desktop-0.1.0-x64.nsis.7z` (NSIS intermediate, not an
  installer) was not touched; B-16 remains open.

---

## Full regression on the EXACT final dist

Dist: `index-CcSV-hHD.js` md5 `9e5b252fa7f0212a7f2cf33402992e58`, CSS
`index-C-u6QcJy.css` md5 `880f93baef5d295fca3f0b2bab5cce46`. All headless checks
under their own `flock`, `TMPDIR=~/workspace/.verify-tmp/wave6` (Wave 1 probe
under `TMPDIR=~/workspace/.verify-tmp/wave1`).

| Check | Result | Expected |
|---|---|---|
| `npx tsc -b` (viewer) | clean | clean |
| Vitest | **678/678** (36 files) | 667 + 11 new |
| wave4-check | **59/59** | 59/59 |
| wave3-check | **9/9** | 9/9 |
| wave2-check | **62/62** | 62/62 |
| modes-check | **25/25** | 25/25 |
| milestone C | **33/33** | 33/33 |
| milestone D | **19/19** | 19/19 |
| milestone E | **34/34** | 34/34 |
| milestone F | **37/37** | 37/37 |
| flip-rotate-pixel-diff | **35/35** | 35/35 |
| import-integrity-check | **16/16** | 16/16 |
| remediation-check | **26/26** | 26/26 |
| phase2-remediation-check | **33/33** | 33/33 |
| cache-eviction-check | **7/7** | 7/7 |
| Wave 1 probe | **17/18 (0 failed, 1 info)** | 17/18, 0 failed, 1 info |
| wave6-png-export-check (A3-13) | **15/15** | new |
| wave6-phase21-screenshots (Phase 21) | **13/13** | new |
| test-navigation-policy (A6-03) | **7/7** | new |
| test-ipc-validation (A6-07) | **15/15** under /tmp, hidden TMPDIR, non-hidden TMPDIR | 13/13 under hidden TMPDIR |
| Desktop typecheck | clean | clean |
| Desktop smoke (`npm run smoke`, final dist) | mounted, 0 page errors, IPC all rejected, nav all denied | — |
| AppImage smoke (re-packed artifact) | exit 0, mounted, 0 page errors, IPC rejected, nav denied | — |
| Compose lint (A6-05) | PASS fixed / FAIL pre-fix (negative control) | — |
| Heap diff (A5-06) | reproduced +2.9 MB / 10 cycles, retained set identified | — |

**No regressions.** One Vitest note: the count is 678, not 677 — the 11th new
test is the `toLatin1Text` transliteration test added with the A3-13 dual-chunk
change (4 persistence + 1 persistence-segments + 6 export).

## Files changed / created in this wave

**Viewer (source):** `apps/viewer/src/lib/persistence.ts`,
`persistence.test.ts`, `persistence-segments.test.ts`, `export.ts`,
`export.test.ts`, `src/App.tsx` (export embedding only).
**Desktop (source):** `apps/desktop/src/main.ts`,
`apps/desktop/src/dicomPathValidation.ts`, `apps/desktop/src/navigationPolicy.ts`
(new), `apps/desktop/scripts/test-ipc-validation.mjs`,
`apps/desktop/scripts/test-navigation-policy.mjs` (new),
`apps/desktop/package.json` (`test:navigation-policy`).
**Deployment/lint:** `deployment/docker-compose.yml`,
`scripts/check-compose-mounts.mjs` (new).
**Tests/headless (new):** `tests/headless/wave6-heap-diff.mjs`,
`heap-snapshot-lib.mjs`, `wave6-heap-parse.mjs`, `wave6-heap-retainers.mjs`,
`wave6-heap-buffers.mjs`, `wave6-png-export-check.mjs`,
`wave6-phase21-screenshots.mjs`.
**Screenshots:** `artifacts/audit/screenshots/final/p21-*.png` (10 files).
**This doc:** `audit/remediation/wave6-phase21.md`.
**Register:** `audit/REMEDIATION_REGISTER.csv` — A6-03, A3-13, A6-05, A6-07,
A6-08 → FIXED / FIXED_NOT_VERIFIED; A5-06 → PARTIAL / FIXED_NOT_VERIFIED.
**Desktop artifact:** `apps/desktop/release/VIARA Desktop Workstation-0.1.0.AppImage`
re-packed and re-verified (see §B.5); `apps/desktop/viewer-dist/` synced to the
new dist.
**Backups:** `~/workspace/.audit-backup/wave6-phase21/` (all changed files copied
before change, plus the Wave 5 dist JS and the pre-update register).
**Scratch/evidence (not shipped):** `~/workspace/.verify-tmp/wave6/` (heap
snapshots, exported PNGs, AppImage extraction), `~/workspace/verify-tmp-wave6/`
(non-hidden TMPDIR, mock-root layout test, lint negative control).
**Deleted after use:** `tests/headless/debug-patient-launch.mjs`,
`tests/headless/debug-prefs-panel.mjs` (disposable debug probes for §B.3).

## What remains

- **NOT_VERIFIED (all Wave 6 fixes):** Phase 22 second independent re-audit
  decides verification. A5-06's proposed metadata-cache fix is unimplemented
  and unverified.
- **PARTIAL:** A5-06 (retained set identified + fix proposed, no code change);
  A4-15 (minimal preferences — no protocol/key-binding editing, by design).
- **OPEN:** B-16 (Windows installer — user builds it himself on his Windows
  machine from the source tree; the `nsis.7z` on disk is the NSIS intermediate,
  not an installer; the installer will be unsigned without a cert).
- **Still NOT verified by any headless pass (unchanged):** user GPU-machine
  render, live PACS/backend gateway, Docker deployment (`docker compose up`
  never run in this VM), CSP in a running server, memory at scale, real
  clinical series, desktop installer on Windows/macOS, native file dialogs on
  a real machine.
- **Phase 22 ahead:** second independent verification + scorecard + gates +
  final decision; the FINAL source ZIP is packaged only after Phase 22, from
  the live tree — not by this wave. The held Wave 4 source ZIP link expires
  Dec 3, 2026 19:20 EET.
- **Decision: STILL NOT APPROVED.** Gates unchanged from Wave 5: 1 PASS; 2–6
  CONDITIONAL; 7 NOT_VERIFIED; 8 FAIL.
