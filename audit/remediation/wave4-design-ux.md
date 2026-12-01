# Wave 4 — Design / UX / Documentation Remediation Evidence

**Wave:** 4 (Phase 20, design / UX / documentation). **Date:** 2026-12-01.
**Agent:** Wave 4 remediation agent (did not build the code, did not audit,
did not do Waves 1–3). **Release: STILL NOT APPROVED — engineering
prototype, no clinical use.** All fixes below are **FIXED_NOT_VERIFIED**
(or PARTIAL / ACCEPTED_WITH_DOCUMENTED_LIMITATION where stated); Phase 22
re-audit decides verification. Nothing here is marked FIXED_AND_VERIFIED.

**Dist:** `apps/viewer/dist/assets/index-D8krKyTt.js`
md5 `00ade9dd4d3db74df9cfba1d486a7b49`; CSS
`apps/viewer/dist/assets/index-C-u6QcJy.css`
md5 `880f93baef5d295fca3f0b2bab5cce46` (CSS unchanged since build 4 —
JS-only change). Mount-gated via `npm run build:verified`
(mount-gate PASS on the exact dist; the build went through six
mount-gated builds in one day — `index-Tg8n7f81.js` →
`index-CXCYv5LN.js` → `index-CoTyY2U8.js` → `index-Dq4G4q59.js`
→ `index-28aK8x4U.js` → `index-D8krKyTt.js` — the first five are
superseded intermediates, not shipped dists). Baseline: Wave 3 dist
`index-DomK_zF5.js` md5 `fd8f3232493cf237fd069d676268110f`, CSS
`index-C4OvomXD.css` md5 `df04b9a8b5892c490df7a93f11de05af`, Vitest
645/645. Baseline verified before any change; every changed file was
backed up first to `~/workspace/.audit-backup/wave4/`.

**Tests:** Vitest **667/667 PASS** (36 files; 645 baseline + 22 new:
preferences 11, shortcuts 4, HangingProtocolPicker 3, Toolbar +3,
App.test updated for the new hint text — see A4-10). `npx tsc -b`
clean. **Headless:** `tests/headless/wave4-check.mjs` **59/59 PASS**
on the exact new dist; wave3-check 9/9; third-adv01-check 6/6.
Full regression: see § "Full regression" below.

**Before-probe:** `~/workspace/.verify-tmp/wave4/before-probe.mjs`
(JSON in the latest `~/workspace/.verify-tmp/wave4/viara-w4-before-*/before.json`).
Before-screenshots: `artifacts/audit/screenshots/before/w4-before-*.png`.
After-screenshots: `artifacts/audit/screenshots/after/w4-*.png`.

**Scope note:** this wave is visual/UX + docs. No measurement,
geometry, DICOM decoding, PACS, cache, or auth behaviour was changed
— except one pre-existing UX defect found *by* Wave 4 verification
in the exact features being verified (the sticky-MPR-after-close-all;
see "Defects found during Wave 4"). It is a UI state-transition fix,
verified by the existing regression suite (wave3-check 9/9,
wave4-check 59/59). (A second suspected defect — the protocol-pick
MPR jump — turned out to be the designed behaviour; see D1.)

---

## Per-finding evidence

### A4-01 (P2) — session-override note ungated → FIXED

- **Before:** the "session override" note rendered unconditionally
  whenever a protocol was picked — including with no study open and
  when the picked protocol was the modality default. Before-probe
  (empty 1400×900): override note visible with no study.
- **Fix:** `HangingProtocolPicker` takes an optional `isOverride`
  prop (default false); the note renders only when true. `App`
  computes `isProtocolOverride = protocolId !== null &&
  activeStudy !== null && protocolId !==
  resolveProtocol(activeStudy).id` and threads it App → Toolbar
  (`protocolIsOverride`) → picker. Picking the modality default is
  not an override; with no study there is nothing to override.
- **After (wave4-check W4-01):** empty viewer: no note; default CT
  protocol on a CT study: no note; MR protocol on the CT study: note
  appears (count 1); back to the CT default: note gone.
- **Test:** `HangingProtocolPicker.test.tsx` (3 tests: no note by
  default, note when `isOverride`, no note when false).

### A4-17 (P2) — viewport starved at 1280×720 → FIXED

- **Before:** 1280×720 loaded: viewport **704×400.8**, toolbar
  **158 px** (4 rows), side panels 264 + 300 px. 1400×900: viewport
  824×616.8, toolbar 122 px (3 rows).
- **Fix:** small-laptop media query (`@media (max-width: 1366px)`,
  `index.css`, at the END of the stylesheet so it overrides the base
  rules at equal specificity — an earlier placement before the base
  rules silently lost to them, caught by the harness): panels
  220/260 px, toolbar compaction (gap 4 px, padding 6×8 px, buttons
  4×6 px, number inputs 60 px, selects max-width 150 px), mode pill
  hidden below 1366 px. The 1400×900 default layout is untouched
  (the block only applies ≤1366 px).
- **After (wave4-check W4-02):** 1280×720 loaded: viewport
  **788×444.8** (+44 px tall, +84 px wide), toolbar **114 px** (was
  158); grid `220px 800px 260px`. 1400×900 unchanged: viewport
  824×616.8, toolbar 122 px. Hint not truncated at either width.

### A4-06 (P3) — MPR series span has no tooltip → FIXED

- **Before:** `.mpr-series` scrollWidth 356 vs clientWidth 23
  (shows "VI…"), title null.
- **Fix:** `MprView` renders `title={seriesLabel}` on the span.
- **After (W4-06):** title = "VIARA synthetic volume phantom -
  10mm sphere" (the full series name). Screenshot:
  `w4-mpr-1400x900.png`.

### A4-07 (P3) — no context menu → FIXED (minimal build)

- **Before:** right-click on a viewport: no menu (`menuPresent:
  false`).
- **Fix:** minimal context menu (`ViewportContextMenu.tsx`, role=
  "menu"): viewport actions that already exist as toolbar actions —
  Invert, Flip H/V, Rotate ±90°, Reset view, Clear measurements —
  plus the window presets. New `viara:resetView:<viewportId>` event
  in `Viewport` (resetCamera + clear flips + rotation 0). Position
  clamped to the viewport, Escape / outside-click / action closes
  it. Only on the stack grid with images loaded.
- **After (W4-12):** right-click opens the menu; Invert acts
  (Invert toolbar button becomes active); menu closes after the
  action; Escape closes it. Screenshot: `w4-context-menu.png`
  (left-aligned items — a centering defect from the base button rule
  was caught on the screenshot and fixed with
  `justify-content: flex-start`).
- **Decision:** built, not ACCEPTED — the minimal scope is the full
  toolbar-action set, nothing invented.

### A4-08 (P3) — compare defaults to self-comparison → FIXED

- **Before:** Current and Prior both = the only study
  (`1.2.826.0.1.3680043.8.498.38038141909108577931230305512492347028`,
  "Phantom^Test · —"), Compare disabled, no title.
- **Fix:** explicit empty Prior option ("— pick a prior study —");
  Compare gets a title/reason when disabled and a visible note
  ("Import a second study of the same patient to compare.") when
  <2 studies. With 2 studies the Prior still defaults to the other
  study.
- **After (W4-03):** 1 study: Prior value `''`, Compare disabled,
  title names the second study, empty note present. 2 studies
  (current+prior): Prior = the prior UID (≠ current), Compare
  enabled. Screenshots: `w4-compare-1-study.png`,
  `w4-compare-2-studies.png`.

### A4-09 (P3) — icon-only toolbar, no labels → FIXED (toggle, default off)

- **Before:** visible labels only Stack, MPR, "90°"×2, "Cine";
  everything else icon-only, group identity in title attributes.
- **Fix / trade-off:** a **Labels toggle** (default OFF), persisted
  in Preferences. When ON: short labels on tool buttons + visible
  group captions (Layout / View / View tools / Measure / Transform /
  Cine). Default-off toolbar is byte-identical to the icon-only
  toolbar that fixed the design-refresh blowout. This is the
  explicitly allowed resolution of the A4-09 tension: visible labels
  exist and are one click away, but the default state — the one the
  50.0 mm verification depends on — cannot blow out.
- **After (W4-09):** labels OFF: toolbar fits at 1400 (122 px) and
  1280 (114 px), distance **50.0 mm** on the phantom (milestone-c
  method, unchanged). Labels ON: 9 tool labels + 6 group captions.
  Screenshot: `w4-toolbar-labels-on.png` (captions + labels verified
  visually).

### A4-10 (P3) + V4-01 (INFO) — topbar hint starved → FIXED

- **Before:** hint "Viewer ready · 5 file(s) imported" (~178 px)
  truncated at 1280 px ("Viewer ready · 5 fil…", 113 px available)
  and in desktop mode at 1400 px ("5 file(s) import…", 174 px
  available).
- **Fix:** hint reads "Viewer ready · N file(s)" (~125 px) + the
  mode pill hides below 1366 px (CSS). The literal "Viewer ready"
  is kept — the mount gate and all harnesses wait for it.
- **After (W4-04):** hint not truncated at 1280×720 (sw 122, cw
  122) or desktop 1400×900. One test updated for the deliberate
  text change: `App.test.tsx:125` now asserts `'5 file(s)'`
  (commented as the A4-10 change — the count is still shown).

### A4-11 (P3) — MPR pane controls wrap → FIXED

- **Before:** `.mpr-controls` 146 px tall, 4 ragged label rows per
  pane at 1400 px (WL alone on its own row), pane width 273.3 px.
- **Fix:** three aligned rows by construction (not one-row fit — a
  pane is only ~273 px wide, five labelled controls can never fit
  one row): Row 1 = Plane slider (full width); Row 2 = Projection +
  Slab; Row 3 = WW + WL. "Slab (mm)" → "Slab" (full text stays in
  the aria-label); number inputs 52 px. Same aria-labels/handlers.
- **After (W4-13):** every pane exactly 3 rows, all panes 101 px
  tall (was 146), equal heights. Screenshot: `w4-mpr-1400x900.png`
  (visually verified: three clean, aligned rows per pane).

### A4-12 (P3) — three ambiguous icons → FIXED

- **Before:** compare, brush, swap glyphs near-duplicates /
  mismatched to their labels at 16 px.
- **Fix (`Icon.tsx`):** compare = two stroked rects + bold centre
  divider (`M12 5v14`, strokeWidth 2.4); brush = diagonal handle
  (`M13.5 14.5L20 6`) + filled leaf bristle; swap = two landmark
  crosses + dashed diagonal link (`M6.5 4v5…`, `M9.5 9.5l5 5`).
- **After (W4-16):** compare SVG contains `M12 5v14`; brush SVG
  contains `M13.5 14.5L20 6`; swap SVG contains `M6.5 4v5` +
  `M9.5 9.5l5 5`. Screenshot `w4-icons-toolbar.png` inspected by
  eye: toolbar icons distinct and legible at 16 px.

### A4-13 (P3) — six buttons lack title → FIXED

- **Fix:** titles added — Compare (disabled reason / "Compare the
  current and prior studies"), AuditLog Refresh ("Refresh the audit
  log from this device"), AuditLog Export JSON ("Export the audit
  log as JSON (download)"), AuditLog Clear log ("Clear the local
  audit log — deletes all events stored on this device"), ExportPanel
  Download PNG ("Download a PNG of the current viewport"),
  DicomWebSettings Test connection ("Test the DICOMweb connection
  with a real QIDO-RS search").
- **After (W4-07):** all six titles present (exact-match check).

### A4-14 (P3) — audit log buried in DICOMweb panel → FIXED

- **Before:** `<AuditLog />` rendered as the foot of the
  `DicomWebSettings` panel.
- **Fix:** moved to a top-level inspector section (rendered in
  `App` after ExportPanel, before DicomWebSettings); removed from
  `DicomWebSettings`.
- **After (W4-11):** the Audit log `.settings` block's parent is
  the inspector (`aside.inspector`), and it is NOT inside the
  DICOMweb panel.

### A4-15 (P3) — no preferences surface → PARTIAL (minimal panel)

- **Before:** no preferences surface; presets/protocols/bindings
  fixed data or a single toggle.
- **Fix (minimal):** `PreferencesPanel` (collapsible, `P` toggles
  it) with custom window presets (add/delete, persisted to
  localStorage via `lib/preferences.ts`, `viara.preferences.v1`),
  the toolbar-labels toggle, and a read-only shortcuts reference
  table. The panel states its own scope: protocol editing and
  key-binding editing are NOT part of it.
- **Scope cut (recorded, not hidden):** hanging-protocol editing
  NOT built (protocols are fixed data; the toolbar picker covers
  per-session picks); key-binding editing NOT built (bindings are
  fixed; collision risk). A full preferences system is NOT claimed.
- **After (W4-14):** custom preset "W4Test (500/100)" appears in
  the toolbar preset select, persists across reload; shortcuts
  table present (Measure, cine entries checked).
- **Tests:** `preferences.test.ts` (11 tests), `shortcuts.test.ts`
  (4 tests).

### A4-16 (P3) — raw ISO timestamps → FIXED

- **Before:** exported row showed raw ISO
  `2026-12-01T15:57:21.384Z` (milliseconds, wraps mid-token).
- **Fix:** `formatExportDate` (`lib/export.ts`, exported) via
  `toLocaleString('en-GB', {day, month, year, hour, minute, second,
  hour12: false})` — deterministic, local time, wraps at spaces.
  Invalid input returns the raw string; `''` → '—'.
- **After (W4-10):** Exported reads "01 Dec 2026, 16:26:12"
  (matches `/^\d{2} [A-Z][a-z]{2} \d{4}, \d{2}:\d{2}:\d{2}$/`).

### A4-18 (P3) — multi-viewport minimum size → FIXED

- **Before:** 2-row layouts got ~142–157 px-tall viewports at
  1280×720 (grid divided the centre evenly, no minimum).
- **Fix:** `.viewport-grid { grid-auto-rows: minmax(260px, 1fr);
  overflow-y: auto; }` — rows below the minimum scroll instead of
  clipping. (Measurement note: `.viewport-element` is on both the
  wrap's outer div and the inner Cornerstone element, so it matches
  8 nodes for 4 slots — the harness measures `.viewport-column`.)
- **After (W4-02):** 2×2 columns 274.4 px at 1280×720 (was ~142–157
  inner), 360.4 px at 1400×900 (was ~255 inner). Grid height 553.8
  at 1280 with rows 270.9 (probe-verified).

### A4-19 (P3) — hardcoded annotation colours → FIXED

- **Before:** annotation colours hardcoded hex in `Viewport.tsx`,
  colour the only in-viewport differentiator.
- **Fix:** shared lib token `lib/annotationTokens.ts`
  (ANNOTATION_COLORS: distance #00e5ff, angle #ffd166, roi #3fb950,
  point #ff7b72, text #d2a8ff; ANNOTATION_DASH per tool; kind tags
  Dist/Angle/ROI/Pt). `Viewport` and `SegmentationPanel` use it.
  The finding explicitly allows a shared lib token instead of CSS
  vars (SVG presentation attributes cannot read CSS vars). Values
  unchanged.
- **After (W4-15):** live distance overlay stroke `#00e5ff`,
  label "Dist 50.0 mm", solid dash pattern. Screenshot:
  `w4-measure-50mm.png` (cyan line + kind tag visible).

### A4-20 (P3) — one keyboard binding → FIXED

- **Before:** only `[` / `]` (previous/next study).
- **Fix:** documented shortcut set (`lib/shortcuts.ts`, rendered
  in the Preferences panel): digits 1–9 = tools in toolbar order;
  L = Lung preset, B = Brain preset; Space = cine play/pause; M =
  MPR toggle; P = Preferences toggle; Esc closes the context menu.
  Guards: ignored while typing; Space ignored on a focused button;
  measurement keys ignored in MPR mode and in patient mode; M is a
  no-op without a multi-slice series.
- **After (W4-08):** key 4 → Measure active; L → WW 1500 / WL
  −600; Space → cine starts (▶→⏸) and pauses again; M → MPR then
  back to stack; P → Preferences `aria-expanded` toggles.

### A4-21 (P3) — icon count claim 45 vs true 50 → FIXED

- **Fix:** counted `IconName` members directly: **50** (49 distinct
  glyphs — star/starFilled share one path). Corrected in
  `artifacts/validation/design-refresh-evidence-note.md` ("50 icon
  names (49 distinct glyphs)"), `docs/delivery/handover.md` §10,
  and `PROJECT_EXECUTION_STATE.md` (scope line + "50 icons render").

### V4-01 (INFO, prior) — desktop hint ellipsized → FIXED

- Same root as A4-10; verified together (W4-04): desktop 1400×900
  hint not truncated (sw 122, cw 122).

### V4-02 (INFO, prior) — patient preset dropdown truncated → FIXED

- **Before:** placeholder "Preset… / إعداد جاهز…" clipped at both
  ends (screenshot-confirmed visually, though scrollWidth said
  otherwise).
- **Fix:** placeholder shortened to "Preset / إعداد" + CSS
  `.patient-toolbar select { min-width: 170px; }`.
- **After (W4-05):** placeholder "Preset / إعداد", canvas-measured
  text width 77 px vs select clientWidth 168 px; zoomed screenshot
  (`~/workspace/.verify-tmp/wave4/patient-preset-zoom.png`) shows
  the full text "إعداد / Preset" with no clipping.

### V3-01 (INFO, prior) — warning mislabelled as import failure → FIXED

- **Before:** mixed-modality warnings went into the same
  `.import-errors` list under "Some files could not be imported:",
  so a warning about files that DID import read as a failed import.
- **Fix:** real split — new `importWarnings` state; warnings render
  in their own `.import-warnings` block headed "Import warnings:"
  (warn colour). Errors keep `.import-errors` + their header.
  `tests/headless/third-adv01-check.mjs` updated to read
  `.import-errors,.import-warnings` (legitimate maintenance for a
  deliberate UI change; its assertions are unchanged).
- **After (W4-18 + third-adv01 6/6):** warning in
  `.import-warnings` ("Import warnings: | Series 1.2.3.4.5.101
  mixes modalities CT and MR (study 1.2.3.4.5.100) — displayed as
  one series; verify before reading."); no `.import-errors` block;
  files still import (Slice 1 / 2).

### V3-03 (INFO, prior) — stale nginx comment → FIXED

- **Fix:** `deployment/nginx/nginx.conf` header now records the
  verified position: `nginx -t` WAS run and passes (2026-12-01,
  twice — audit + Wave 4 re-run — nginx 1.24.0 extracted from the
  Ubuntu package; VM-only adjustments `user root;` + stubs). The
  Docker-host run (nginx:1.27-alpine, `user nginx;`) is still
  NOT_VERIFIED.

### A5-10 (P3) — deployment README contradicts itself on nginx -t → FIXED

- **Before:** README table line 23 claimed `nginx -t` was run
  2026-12-01; the NOT_VERIFIED section (~line 365) said "no nginx
  binary in this VM (nginx -t was not run)".
- **Verification (my own run):** no nginx binary is installed in
  this VM; I downloaded the Ubuntu debs (`apt-get download nginx
  nginx-core`) and extracted the binary (nginx/1.24.0 (Ubuntu)).
  `nginx -t` on the shipped `deployment/nginx/nginx.conf`
  **passes** (syntax is ok / test is successful) with VM-only
  adjustments (`user nginx;` → `user root;`, mime.types stub,
  connect-src stub, security-headers path).
- **Fix:** the NOT_VERIFIED bullet now states the verified position
  (nginx -t WAS run and passes; Docker-host run still NOT_VERIFIED).
  The line-23 claim is TRUE; the ~365 claim was the stale one.

### A2-10 (P3) — viewer README transfer-syntax table stale → FIXED

- **Fix (`apps/viewer/README.md`):** unknown TS = import-time
  refusal naming the TS (Wave 1 A5-01); Deflated 1.2.840.10008.1.2.1.99
  = parse refusal naming the TS (Wave 2 A2-03); JPEG Lossless 4.57 =
  supported set but 3×-pixel decode refused by the
  decoded-pixel-count check (Wave 1 A2-01); MONOCHROME1 = correct
  polarity (Wave 1 A2-02). The "STILL OPEN / silent black" text is
  superseded. JPEG 2000 / JPEG-LS / RLE remain NOT_VERIFIED (kept).

### A1-04 (P3) — stale [mode:<mode>] comments → FIXED

- **Fix:** `lib/modes.ts:46` now says the prefix "is retired
  (AUD-14, 2026-12-01)"; `apps/desktop/src/main.ts` `viewerUrl()`
  now says the viewer consumes `?mode=desktop`. `lib/audit.ts:88`
  and `lib/modes.ts:346` were already correct (verified, unchanged);
  `App.tsx`'s comment is accurate (unchanged).

### A1-05 (P3) — evidence register stale at Milestone H → FIXED

- **Fix:** dated addendum appended to
  `docs/validation/evidence-register.md` (NOT stamped FINAL)
  tracing the three-mode, design-refresh, Wave 1, Wave 2, Wave 3
  and Wave 4 dists (bundle md5s, Vitest counts, headless gates),
  plus the Gate 7 installer sentence corrected in place ("no
  desktop application was ever built" → desktop WAS built, Electron
  45, AppImage packed; Windows NSIS installer still not built in
  this VM).

### A1-06 (P3) + A6-09 (P3) — SBOM / licence register + rechoir → FIXED

- **Fix:** new `docs/reverse-engineering/14-license-compliance-register.md`
  consolidating the SBOM CSVs, the OSV scan, and the doc-04 flag
  resolutions (ITK-SNAP GPL-3.0 block stands for adoption;
  InVesalius GPL conflict stands unresolved for the reference
  product; VTK.js confirmed BSD-3-Clause from the installed
  package + SBOM row). Viewer: 276 lockfile packages (101
  production, 175 dev); desktop: 286 (all dev-flagged; Electron is
  the shipped runtime). Zero copyleft. OHIF is NOT a dependency.
- **A6-09:** rechoir@0.6.2 recorded as **MIT** from its installed
  LICENSE file (`apps/viewer/node_modules/rechoir/LICENSE`,
  "Copyright (c) 2015 Tyler Kellen") — in the register doc, in
  `audit/security/sbom-viewer.csv` (row now
  `rechoir,0.6.2,MIT,False,False,transitive`; **0 MISSING rows**
  remain), and in the NOTICE generator's override. Neither
  `node_modules` nor `package-lock.json` was edited.

### A6-10 (P3) — no NOTICE file → FIXED (viewer; desktop honestly partial)

- **Fix:** `scripts/generate-notice.mjs` + `"postbuild"` in
  `apps/viewer/package.json`. The generator derives the production
  closure from `package-lock.json` (`dev` flag — reproduces doc 32's
  101 exactly), reads licences from installed `package.json` files,
  applies the rechoir LICENSE-file override, groups by licence, and
  writes `dist/NOTICE`. It exits non-zero if any production package
  has no determinable licence (rather than silently omitting one).
  It runs inside `npm run build` hence inside `build:verified`
  (verified: the NOTICE was regenerated in every Wave 4 build).
- **After:** `dist/NOTICE` lists **101 production packages, 9
  licences: MIT 69, ISC 19, BSD-3-Clause 5, Apache-2.0 2, (MIT AND
  Zlib) 2, Python-2.0 1, CC-BY-4.0 1, BSL-1.0 1, (WTFPL OR MIT) 1** —
  exactly doc 32's table with rechoir now MIT instead of MISSING.
- **Desktop (honest partial):** the NOTICE rides into the desktop
  package automatically (`copy-viewer-dist.mjs` copies the whole
  `dist/` dir — verified in source). It covers the **viewer**
  closure only. The desktop shell's own deps (Electron et al.,
  `sbom-desktop.csv`) have NO generated NOTICE in this wave —
  Electron is MIT and `LICENSES.chromium.html` is present in the
  AppImage (doc 32 §3) — and the AppImage was deliberately NOT
  re-packed in Wave 4. A desktop-shell NOTICE belongs with a
  desktop pack, not with the viewer build.

---

## Defects found during Wave 4 (pre-existing, found by verification)

### D1 — the protocol-pick MPR jump: MISDIAGNOSED, reverted (NOT a defect)

- **What happened:** during the A4-01 verification, picking the CT
  protocol on a loaded study switched the view to MPR
  (`.viewport-grid` null, zero frame inputs). I removed the
  `setViewMode` jump from `applyProtocolForStudy` as a "pre-existing
  defect" — and the Wave 4 harness passed on that dist.
- **Why it was wrong:** the jump is the DESIGNED behaviour, verified
  by milestone F1 ("CT protocol applies on study select (MPR
  renders)" — clicking a study header applies its protocol
  including the MPR view). Removing it broke the milestone-F
  regression (7/8, harness timeout waiting for `.mpr-panel`) and
  contradicted the milestone design: import does NOT apply a
  protocol (stays 1×1 stack), explicit study selection DOES. The
  correct fix was in my harness, not in the product.
- **Resolution:** the jump was restored byte-for-byte
  (`hasMpr && firstSeries.images.length >= 2 → setViewMode('mpr')`,
  else `'stack'`), with an accurate comment explaining the design
  (milestone F1) and the misdiagnosis. The A4-02 comment that I had
  edited was restored to its original text. `wave4-check` W4-01 now
  clicks the **Stack** button after its protocol dance to return to
  the stack view explicitly — the later legs (W4-08 shortcuts,
  W4-09 distance) are defined on the stack view. No product
  behaviour changed relative to the Wave 3 dist in this area.

### D2 — closing all studies from MPR left the next import in MPR view

- **Found by:** wave3-check W3-03 failing on the Wave 4 build-4
  dist (where the D1 removal had taken away the incidental
  `setViewMode('stack')` that protocol picks used to provide).
- **Mechanism:** `viewMode` is sticky: Close all (or closing the
  last study) left it at `'mpr'`, so the next import landed in the
  MPR view and 'Slice 1 / 5' never appeared. Reproduced on the
  **Wave 3 dist too** (probe `probe-w303.mjs` with
  `PROBE_DIST=dist-wave3` — same timeout) — pre-existing; Wave 3's
  wave3-check passed only because its W3-02 cleanup switched the
  protocol to dx-1x1, whose `else setViewMode('stack')` reset
  the view as a side effect.
- **Fix:** `handleCloseAllStudies` and `handleCloseStudy` (when the
  last study closes) now call `setViewMode('stack')`. With nothing
  open there is nothing to show in MPR; the empty state is the
  stack view's.
- **Verification:** wave3-check **9/9 PASS** on the exact new dist
  (W3-03 heap delta 1.6 MB over 10 cycles).

---

## Full regression (exact new dist `index-D8krKyTt.js`)

Run 2026-12-01 on the exact final dist (build 6, after the D1
revert + harness fixes). Every harness under its own flock,
`TMPDIR=~/workspace/.verify-tmp/wave4` (Wave 1 probe under
`~/workspace/.verify-tmp/wave1`).

| Check | Result |
|---|---|
| `npx tsc -b` | clean |
| Vitest | **667/667 PASS** (36 files; 645 baseline + 22 new) |
| wave4-check (new, this wave) | **PASS 59/59** |
| wave3-check | **PASS 9/9** |
| wave2-check | 62/62 |
| modes-check | 25/25 |
| milestone-c-check | 33/33 |
| milestone-d-probe | 19/19 probe notes |
| milestone-e-check | 34/34 |
| milestone-f-check | 37/37 |
| flip-rotate-pixel-diff | 35/35 |
| import-integrity-check | 16/16 |
| remediation-check | 26/26 |
| phase2-remediation-check | 33/33 |
| cache-eviction-check | PASS 7/7 |
| third-adv01-check | 6/6 |
| Wave 1 probe (re-run) | **17/18 (0 failed, 1 info)** — no Wave 1 regression |

**No regressions.** Three failures found during the run and fixed
before the final dist (see "Defects" and the D1 note): milestone-c
C5 (harness read `.settings.first()` — the A4-14 move made the
Audit log the first `.settings`; fixed the harness to select the
DICOMweb panel by `#dicomweb-base`); milestone-f F1 (my D1 removal
broke the designed protocol-applies-MPR behaviour — reverted, fixed
the Wave 4 harness instead); flip-rotate (harness waited for the
old "N file(s) imported" hint text — updated to the new A4-10
text). All three re-ran green on the final dist.

---

## Decisions

- **A4-07:** built the minimal context menu (not ACCEPTED) — only
  actions that already exist as toolbar actions.
- **A4-09:** labels toggle, default OFF (see the trade-off above).
  The default toolbar is the verified one; labels are one click
  away and persisted.
- **A4-15:** PARTIAL — custom presets + labels toggle + shortcuts
  reference only. No hanging-protocol editing, no key-binding
  editing. Stated in the panel itself.
- **A4-19:** shared lib token (`lib/annotationTokens.ts`), not CSS
  vars — the finding allows it; SVG attributes cannot read CSS
  vars. Values unchanged; dash patterns + kind tags added.
- **A6-10:** viewer NOTICE generated at build time; desktop-shell
  NOTICE not produced in this wave (see above — honest partial).
- **A1-05:** dated addendum, NOT re-stamped FINAL.
- **D1:** misdiagnosed and reverted (see above) — the protocol-pick
  MPR jump is the designed, milestone-F-verified behaviour; the
  Wave 4 harness was fixed instead of the product.
- **D2:** fixed as part of this wave (see above) — a genuine
  pre-existing UX defect in the exact features Wave 4 verifies,
  reproduced on the Wave 3 dist.

## What remains

- **NOT_VERIFIED (all fixes):** Phase 22 re-audit decides
  verification. Nothing is FIXED_AND_VERIFIED.
- **PARTIAL:** A4-15 (scope cut above), A6-10 desktop-shell NOTICE.
- **ACCEPTED_WITH_DOCUMENTED_LIMITATION:** none new in this wave
  (A1-02 from Wave 3 stands).
- **Still NOT verified (project-wide):** user GPU-machine render,
  live PACS/backend gateway, Docker deployment, CSP in a running
  server, memory at scale, real clinical series, Windows NSIS
  installer (user builds it himself), desktop installer on
  Windows/macOS, OSV release-gate disposition (25 viewer hits: 3
  CRITICAL, 6 HIGH).
- **Do NOT package a source ZIP now.** The tree is mid-remediation;
  the user chose (18:07 EET) to wait until Wave 4 completes and its
  regression is verified before packaging a fresh source ZIP.
- **Deployment stays PAUSED** (user, 2026-12-01 13:05 EET). No
  files were changed on the server.

## Files changed (Wave 4)

New: `apps/viewer/src/lib/shortcuts.ts`,
`apps/viewer/src/lib/preferences.ts`,
`apps/viewer/src/lib/annotationTokens.ts`,
`apps/viewer/src/lib/preferences.test.ts`,
`apps/viewer/src/lib/shortcuts.test.ts`,
`apps/viewer/src/components/HangingProtocolPicker.test.tsx`,
`apps/viewer/src/components/PreferencesPanel.tsx`,
`apps/viewer/src/components/ViewportContextMenu.tsx`,
`scripts/generate-notice.mjs`,
`tests/headless/wave4-check.mjs`,
`docs/reverse-engineering/14-license-compliance-register.md`,
`audit/remediation/wave4-design-ux.md` (this file).

Edited: `apps/viewer/src/App.tsx` (imports, state, keyboard,
reset-view, context-menu dispatch, hint, compare picker,
errors/warnings split, Toolbar props, inspector, patient presets,
protocol-jump removal, close-reset),
`apps/viewer/src/index.css` (1366 px media query, viewport min
rows, MPR rows, patient select, toolbar captions/labels,
import-warnings, context-menu + prefs styles),
`apps/viewer/src/components/{Toolbar,Toolbar.test,
HangingProtocolPicker,MprView,MprPlaneControls,Viewport,
SegmentationPanel,AuditLog,ExportPanel,DicomWebSettings,
PatientView,Icon}.tsx`,
`apps/viewer/src/lib/{export,export.test,modes}.ts`,
`apps/viewer/src/components/App.test.tsx` (hint text),
`apps/viewer/src/lib/preferences.test.ts` (jsdom directive),
`apps/viewer/package.json` (postbuild),
`apps/desktop/src/main.ts` (viewerUrl comment),
`deployment/README.md`, `deployment/nginx/nginx.conf`,
`apps/viewer/README.md`, `docs/validation/evidence-register.md`,
`artifacts/validation/design-refresh-evidence-note.md`,
`docs/delivery/handover.md`, `PROJECT_EXECUTION_STATE.md`,
`audit/security/sbom-viewer.csv` (rechoir MISSING → MIT),
`audit/REMEDIATION_REGISTER.csv`,
`audit/PRIOR_FINDINGS_STATUS.csv`,
`tests/headless/third-adv01-check.mjs` (selector).
