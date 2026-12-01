# VIARA Imaging Workstation — Viewer (MVP)

Standalone web DICOM viewer. React 18 + TypeScript + Vite + Cornerstone3D 5.x.
Local file import is the primary path. **Not for diagnostic use.**

## Run

```bash
cd apps/viewer
npm install
npm run dev      # http://localhost:5173/
npm run build    # tsc + vite build -> dist/
npm run preview  # serves dist/ (default port 4173)
npm test         # vitest run
```

Verified on 2026-12-01 in this VM (Ubuntu 24.04, Node 24.22.1, npm 10.9.4),
re-verified after the Milestone B multi-viewport work the same day:

- `npm run build` — **pass** (tsc clean, vite built in ~28–34 s).
- `npm test` — **529/529 pass** (24 files, 2026-12-01, coordinator
  final verification after remediation; +1 AUD-09 multiframe test
  vs phase-2 528). Per-file: `geometry.test.ts` 36,
  `measurements.test.ts` 21, `launch-isolation.test.ts` 81,
  `persistence.test.ts` 24, `history.test.ts` 7, `audit.test.ts` 27,
  `dicomweb.test.ts` 39, `volume.test.ts` 30, `mpr.test.ts` 20,
  `segmentation.test.ts` 21, `registration.test.ts` 18,
  `persistence-segments.test.ts` 18, `hanging.test.ts` 13,
  `sync.test.ts` 23, `cache.test.ts` 31, `export.test.ts` 10,
  `runtimeConfig.test.ts` 10, `modes.test.ts` 39,
  `entryTiming.test.ts` 6, `patientScope.test.ts` 11,
  `launchFetch.test.ts` 7, `desktopBridge.test.ts` 5,
  `launch-renewal.test.ts` 8, `dicom-import.test.ts` 23. (The
  `launch-isolation` count is 81, not the 65 quoted in older notes —
  pre-existing drift, see the evidence register.)
- Three-mode phase (2026-12-01, COMPLETE M1–M5): one shared core,
  three shells — Web Viewer (`web`), Desktop Workstation
  (`desktop`, Electron 45 shell in `apps/desktop/`), Patient Viewer
  (`patient`, read-only, no persistence). Mode matrix:
  `docs/delivery/modes.md`; headless gate
  `tests/headless/modes-check.mjs` **25/25 pass**. Evidence:
  `artifacts/validation/modes-evidence-note.md`. Final dist bundle
  `index-DsypEMLi.js`, md5 `2b25a8e5181ac78b2b3aa70988f3bc05`.
- Milestone H (2026-12-01, COMPLETE H1–H4; H5 packaging pending):
  security fixes G3-3…G3-8 (out-of-scope refusal audited + banner,
  per-request launch-token expiry re-check with 401→token-expired, dead
  `launch.baseUrl` removed, `resolveDicomWebToken` consolidated,
  narrow audit redaction, out-of-scope imports refused in launched
  mode), G3-10 recorded by design, and the Milestone F LRU accounting
  gap fixed (first image counted at import). Final H2 numbers:
  Vitest **394/394**, F-check **37/37**. Three-mode update
  (2026-12-01): Vitest **456/456**, modes-check **25/25**. Phase-2
  remediation (2026-12-01): Vitest **528/528**; non-blocking
  findings fixed or explicitly accepted — see
  `tests/headless/phase2-remediation-check.mjs` and the phase-2
  report. See the Milestone H section
  below. **Standing rule: always mount-check the exact dist before
  shipping; never ship an unchecked rebuild** — the Milestone D
  transient was reproduced in H1 (bundler emits @oozcitak/dom
  lazy-module wrappers eagerly in ~1 of 5 builds; bad build md5
  `9d3527d14c67ee8cdaf4a7392f7b6965` crashed on mount). **B-05
  (2026-12-01): the mount check is now automated — `npm run
  build:verified` (`scripts/mount-gate.mjs`) builds the viewer, serves
  dist over HTTP, mount-checks it in headless Chromium, and FAILS the
  build on mount error; it caught a deliberately corrupted bundle in
  testing (exit 1). **Remediation (2026-12-01): the gate also drives
  a first interaction** — import the 5-file phantom, change frame
  1→3, wait past the prefetch settle window, and fail on any page
  error. This catches a second bad-build variant found in
  remediation: a build that mounted cleanly but whose bundle had
  dropped the `PREFETCH_SETTLE_MS` const declaration, so the first
  frame change threw `ReferenceError: PREFETCH_SETTLE_MS is not
  defined` (flip-rotate 34/35 on that build; the next rebuild of the
  same source inlined it correctly). A mount-only gate cannot catch
  that class of defect. Ship only a `build:verified` PASS. `npm run build`
  alone is not a shipping step.** **User note
  (G3-7): do not paste credentials into annotations — audit detail is
  redacted best-effort only.**
- Milestone F (2026-12-01, COMPLETE and headless-verified): hanging
  protocols, current-vs-prior comparison, linked windowing/scrolling,
  LRU cache + prefetch, honest PNG export — see the Milestone F section
  below. Headless check in `tests/headless/milestone-f-check.mjs`
  (**37/37 checks pass** in the final H2 run; 36/36 as at Milestone F,
  +1 H1 LRU assertion) — see
  `artifacts/validation/milestone-f-evidence-note.md`.
- Milestone E (2026-12-01, COMPLETE and headless-verified): segmentation + rigid registration UI, persistence and
  JSON export — see the Milestone E section below. Headless check in
  `tests/headless/milestone-e-check.mjs` (34 checks, **34/34 pass** on
  the final production build, coordinator re-run) — see
  `artifacts/validation/milestone-e-evidence-note.md`.
- Milestone D (2026-12-01, COMPLETE and headless-verified): MPR viewports,
  crosshairs, projections (MIP/MinIP/AvgIP + slab), basic 3D — see the
  Milestone D section below. Headless-browser probe in
  `tests/headless/milestone-d-probe.mjs` — **19/19 checks pass** — see
  `artifacts/validation/milestone-d-evidence-note.md`.
- Milestone C (2026-12-01, COMPLETE and headless-verified): persistence,
  measurement panel, key images, audit log, real DICOMweb client + mock
  server — see the Milestone C section below. Headless-browser
  verification (Playwright, software rendering) in
  `tests/headless/milestone-c-check.mjs` — **31/31 checks pass** — see
  `artifacts/validation/milestone-c-evidence-note.md`.
- `npm run dev` — **starts**, Vite 5.4.21 ready in 252 ms, `http://localhost:5173/` returns HTTP 200.
- `npm run preview` — **starts**, `http://localhost:4173/` returns HTTP 200.
- Browser rendering was **verified headless in this VM on 2026-12-01** after the startup-crash fix (Playwright headless Chromium, software rendering): the app mounts ("Viewer ready", zero page errors), the 5-slice synthetic phantom imports and renders with real image pixels (screenshot: `artifacts/validation/viewer-fixed-headless.png`). Real-browser render on a GPU machine is still an open verification step. The startup crash (2026-12-01, `Class extends value undefined`): Vite externalised Node's `events` builtin to an empty stub and `xmlbuilder2` (via vtk.js under Cornerstone) extends `require("events").EventEmitter` — fixed with the `events@3.3.0` browser polyfill + `resolve.alias: { events: 'events' }` in `vite.config.ts`. Do not remove that alias or dependency without re-running the headless browser check.

## Import

- **Import files** — pick one or more `.dcm` files.
- **Import folder** — pick a folder (recursive via `webkitdirectory`).
- **Drag & drop** — drop files or folders anywhere on the app (folder
  traversal via `webkitGetAsEntry`).
- Files are parsed locally with dicom-parser and registered with the
  Cornerstone wadouri file loader. Nothing is uploaded anywhere.
- Grouping is by **StudyInstanceUID → SeriesInstanceUID** (never filename).
  Images inside a series are sorted by geometry (IPP projected onto the
  slice normal), not by filename or InstanceNumber. Files missing a
  StudyInstanceUID land in one explicitly labelled "missing UID" bucket.
- Files that fail to parse are listed with filename + reason; the rest
  still load.

## Use

- **Stack scroll**: mouse wheel. **WW/WL**: left-drag (Window/Level tool),
  numeric WW/WL inputs, or presets (Brain 80/40, Lung 1500/−600,
  Bone 2000/500, Abdomen 400/50, Soft Tissue 350/50). **Zoom / Pan**:
  toolbar tools (also middle-drag = pan, right-drag = zoom). **Invert**,
  **rotate ±90°**, **flip H/V** in the toolbar (active viewport only).
  **Cine**: per-viewport play/pause + speed selector (1, 4, 8, 16, 30 fps);
  frame slider + numeric "Frame i / N" input under each viewport.
- **Measure**: select the Measure tool, click two points. The distance is
  computed in patient space from the two pixel positions
  (`P(r,c) = S + c·colSpacing·X + r·rowSpacing·Y`, zero-based, pixel-centre).
  If PixelSpacing / IOP / IPP are missing or inconsistent, the UI shows
  **"uncalibrated — pixels only"** and reports the distance in pixels
  only — never a mm value, never a substituted nominal spacing.
- **Angle**: select the Angle tool, click the **vertex first**, then two
  points. The angle is computed in patient space (`angleDegrees` in
  `lib/measurements.ts`); when uncalibrated it is stored as `null` and
  the overlay shows "uncalibrated" instead of a number.
- **ROI (ellipse / rectangle)**: select the ROI tool and drag to draw a
  region. Mean / SD / min / max / median / pixel count are computed from
  the decoded pixel data of the current slice
  (`computeRoiStats` in `lib/measurements.ts`) and the area in mm² when calibrated
  (`roiAreaMm2`), otherwise in px². Stats are in decoded stored-pixel
  values — rescale slope/intercept are already applied by the
  DICOM loader (preScale / modality LUT) before the app sees the
  pixels, so they are HU for CT and the app must NOT apply rescale
  again (double-rescale defect, fixed 2026-12-01: the HU-100 block
  used to read −924 — twice, because the first fix wrongly assumed
  the image cache held stored values). A region with no pixels,
  or a slice whose pixel data is unavailable, is **not** saved (no fake zeros);
  the readout says why.
- **Point / Text**: Point drops an auto-labelled point (`Point 1, 2, …`);
  Text asks for the annotation text with a prompt. All measurements are
  stored in App-level state keyed by imageId (each record also carries
  study/series/SOP UIDs + frameNumber + calibrated flag), so switching
  layouts never loses them. "Clear measures" clears only the active
  viewport's current image.
- **Layouts**: 1×1 (default), 1×2, 2×1, 2×2, 2×3 from the toolbar. Each
  viewport has its own viewportId + tool group (`viara-viewport-N`,
  `viara-tool-group-N`), its own series, and its own WW/WL, invert and
  cine state. Click a viewport to make it active (accent border +
  "active" tag); the toolbar's WW/WL, presets, invert, rotate/flip and
  cine controls act on the **active viewport only**. One shared
  RenderingEngine serves all slots.
- **Assigning series**: click a series in the Studies panel to load it
  into the active viewport, or **drag a series onto a viewport** to load
  it there (and activate that viewport). Clicking a study header applies
  that study's modality hanging protocol (Milestone F: CT → 2×2 + MPR,
  MR → 2×2 multi-series, DX/CR → 1×1, US → 1×2) and loads its first
  series into slot 0. Importing files does NOT apply a protocol — the
  layout stays as it was until a study is explicitly selected.
- **Study navigation**: Prev / Next buttons in the Studies panel (and
  the `[` / `]` keyboard shortcuts) move to the previous / next study
  (wrapping around), showing "Study i of N", and load that study's first
  series into the active viewport. Grouping stays by StudyInstanceUID.
  Current-vs-prior comparison is Milestone F (see below).
- **Cine**: per-viewport play/pause, speed selector (1, 4, 8, 16, 30 fps),
  and frame selection via a slice slider plus a numeric input showing
  "Frame i / N" under each viewport. Cine stops cleanly on series change,
  layout change, study close, and new import.
- **Orientation markers** (L/R, A/P, H/F) are computed from
  ImageOrientationPatient and shown on the viewport corners. If IOP is
  missing the viewport shows **"orientation unknown"**.
- **Metadata panel**: real tags from the loaded image (PatientID,
  PatientName, Study/Series/SOP UIDs, Modality, StudyDate, PixelSpacing,
  ImagePositionPatient, ImageOrientationPatient, Rescale Slope/Intercept,
  Rows/Columns, BitsStored, PhotometricInterpretation, …). Missing tags
  show "—"; nothing is fabricated.
- **DICOMweb (real client, Milestone C5)**: the right-hand panel stores a base URL + bearer
  token (in-memory + `sessionStorage` only — never `localStorage`, never
  hardcoded) and "Test connection (QIDO-RS search)" runs a real
  `searchStudies` against `{base}/studies` and lists the studies found
  (or the honest typed error: network / HTTP status / timeout /
  malformed). `src/lib/dicomweb.ts` also implements series/instance
  metadata (QIDO-RS) and WADO-RS frame/instance retrieval with a
  configurable timeout (default 30 s); the token is sent as
  `Authorization: Bearer` and never logged. No DIMSE, no direct
  Orthanc REST. A local mock DICOMweb server
  (`tests/mock-dicomweb-server.mjs`, Node built-ins only, serves the
  synthetic datasets' real metadata + pixel data; run
  `node tests/mock-dicomweb-server.mjs 8043`) is used for tests and for
  the headless browser check — no live PACS has been tested against.

## MPR, crosshairs, projections, 3D (Milestone D)

- **Opening MPR**: import a series with at least 2 slices, click it in the
  Studies panel, then click **MPR** in the toolbar (next to Stack). The
  button is disabled for single-slice series.
- **What you get**: three orthographic reformats — Axial, Coronal,
  Sagittal (plain world-space planes) — of the active series, each with
  its own plane slider (mouse wheel also scrolls planes), per-pane WW/WL,
  orientation labels (axial A/P/R/L, coronal H/F/R/L, sagittal H/F/A/P),
  and a shared crosshair: click/drag in one plane moves the crosshair in
  the other two at the same patient-space point, shown in the header as
  `x=…, y=…, z=… mm (LPS)`. **Show 3D** adds a volume render of the same
  volume in its own slot (presets CT-Bone / CT-Soft-Tissue / CT-Lung /
  CT-MIP, drag to rotate); **Back to stack view** returns.
- **Geometry gate (D2)**: the series is validated with `lib/volume.ts`
  BEFORE any volume is built. A series with inconsistent orientation /
  spacing, a slice gap, a duplicate slice, missing geometry, or too few
  slices is refused with its explicit error code (e.g. `slice-gap`) shown
  in a banner, the viewer stays in stack mode, and no volume is built.
  Pixel data is taken from the loader's already-rescaled (HU) pixels —
  rescale is never applied again.
- **Projections (D4)**: each pane has a Projection selector (Native slice /
  MIP / MinIP / AvgIP) and a slab-thickness control (mm). A projection is
  always labelled with its mode and slab (e.g. `MIP — 10 mm slab`), never
  presented as a native slice. For small volumes the pane also shows a
  cross-check of the displayed value against `computeProjection`
  (e.g. `MIP @ crosshair = 100.0 HU (slab −5.0–5.0 mm, 11 planes)`).
- **WebGL gate (D5)**: volume viewports need WebGL. If the browser reports
  no WebGL (or CPU fallback rendering is on), MPR shows an explicit
  "MPR/3D requires WebGL — not available in this environment" state
  instead of crashing.
- **What MPR does not do**: no measurements on MPR planes (use the stack
  view to measure — the stack tools are not verified on volume
  viewports), no oblique reformats, no segmentation. Slices are loaded
  through `imageLoader.loadImage` first so Cornerstone's metadata
  provider is populated before the volume is built (`dicomfile:` ids
  need metadata for every slice to sort by position).
- **Tests**: `mpr.test.ts` (19: plane geometry, slab bounds, labels,
  blend-mode mapping, `computeProjection` cross-check values on the
  analytic sphere phantom) and the headless probe
  `tests/headless/milestone-d-probe.mjs` (19 checks, incl. click/drag
  crosshair linking, the bad-gap refusal, and the layout re-fit check —
  see `artifacts/validation/milestone-d-evidence-note.md` for the two
  defects found and fixed: stretched canvases after a layout change,
  and a stale crosshair readout after a click).
- **Volume math (D1)**: `src/lib/volume.ts` (`validateSeriesGeometry`,
  `buildVolume`, `sampleMprPoint`, `mprPlaneIndex`, `computeProjection`,
  `volumeCoordinates`) + `volume.test.ts` (30 tests) against the
  synthetic volume phantom in `../datasets/synthetic-volume-phantom/`
  (24 slices, 64×64, 1 mm, 10 mm sphere HU 100 on −1024, 4169 voxels)
  and the bad-geometry series in
  `../datasets/synthetic-volume-bad-geometry/`.

## Segmentation and rigid registration (Milestone E)

- **Segmentation** (right inspector, next to Measurements): pick
  threshold bounds (default 0–200 HU) and click **Threshold segment**
  (every voxel in the validated volume in range) or **Region grow
  from centre seed** (6-connected grow from the centre voxel of the
  active slice, same thresholds), or **New empty segment** and paint
  with the **Brush** (radius in mm, add/erase — click on the image).
  Each segment lists voxel count, volume mm³, mean/min/max HU
  (an empty segment shows "empty — no voxels", never faked zeros),
  can be renamed, shown/hidden, given an opacity, or deleted.
  **Undo** covers segment actions (create/delete/brush) via the same
  snapshot stack as measurements (`lib/history.ts`). The overlay is a
  coloured aid on the current stack slice — never presented as
  diagnostic. Segments are per-study, keyed by StudyInstanceUID.
- **How segments are computed**: on demand from the active series'
  volume (`App.ensureVolume`: already-rescaled HU pixels from the
  Cornerstone cache / `imageLoader.loadImage`, validated with
  `lib/volume.ts` first — a series that fails validation produces an
  explicit error and no segment). Pure math in `lib/segmentation.ts`
  (sibling workstream): `thresholdSegment`, `regionGrow`,
  `segmentStats`, `brushStroke`, `maskSlice`. Ground truth on the
  sphere phantom: threshold 0–200 HU → 4169 voxels ±1%, mean 100 HU.
- **Registration (rigid)**: pick a **source series** and a **target
  series** (same study, or a second study) in the Registration panel.
  The **Frame of Reference check** is shown first: matched, or an
  explicit NOT-matched warning (a missing FoR UID on either side is
  NOT a match — alignment is never silently assumed). Click **Add
  landmark pair**, then click the landmark in the source viewport and
  its pair in the target viewport (use layout 1×2: source series in
  one viewport, target in the other); at least 3 non-collinear pairs,
  listed with delete. **Compute transform** shows translation +
  rotation + RMS (`transformToString`); fewer than 3 pairs or
  collinear landmarks produce an explicit error and **no transform**
  (any previous transform is cleared, never left stale). **Fusion**
  (after a transform exists) resamples the moving image onto the
  fixed slice (red over grey, blend slider) — a visual aid, one axial
  slice, nearest neighbour, fixed WW 400 / WL 40. **Rigid only** —
  rotation + translation; deformable registration is never claimed.
  Pure math in `lib/registration.ts` (sibling workstream): a
  first-3-landmarks orthonormal-basis fit, not a full Kabsch/SVD
  least-squares fit (for exact rigid data the two agree; see that
  module's header). Ground truth: the shifted phantom (same study,
  series 2, IPP shifted +5.0/−2.0/+3.0 mm) registers to the original
  with translation (+5.0, −2.0, +3.0) mm ±1.0/component, RMS ≤ 0.5 mm
  (aligned in Milestone H, 2026-12-01 — the tolerances file previously
  said ≤ 1.0 mm for the UI check; observed RMS 0.33 mm satisfies both;
  see `artifacts/validation/milestone-e-tolerances.md`).
- **Persistence / export**: segments + registrations persist with the
  study (same IndexedDB/localStorage store as Milestone C, same
  500 ms debounce) and survive reload; the JSON export/import
  includes them. The mask is stored as a **run-length encoded**
  string (`maskEncoding: 'rle'`, `value:length` runs). Schema version
  stays 1 — the fields are additive, and a pre-E record without them
  still loads with both as `[]`.
- **DICOM SEG export: NOT built.** JSON (RLE mask + stats +
  transform) is the export. Reason: no DICOM writer or SEG validator
  is a direct dependency (`dicom-parser` is parse-only; `dcmjs` is
  only a transitive dependency), and a hand-built SEG cannot be
  validated in this VM — shipping one would risk an invalid file
  presented as a standard object. A SEG file is never faked.
- **What E does not do**: no segment overlay on MPR planes (stack
  viewport only), brush paints on the axial plane of the active slice
  only, no automatic/intensity-based registration, fusion is one
  axial slice only, a registration is stored under its source study
  UID (a cross-study pair is not carried in the target study's
  record).
- **Tests**: `segmentation.test.ts` (21), `registration.test.ts` (18),
  `persistence-segments.test.ts` (18: RLE round-trip, old-record
  loading, merge, export/import), and the headless check
  `tests/headless/milestone-e-check.mjs` (**34/34 PASS**, coordinator
  re-run 2026-12-01 on the final production build — threshold 4169
  voxels, region grow 4169 voxels, brush 27 voxels with erase + undo,
  recovered translation (5.0, −2.0, 3.0) mm exact, RMS 0.33 mm,
  persistence across reload + JSON export round-trip, zero page/console
  errors). See `artifacts/validation/milestone-e-evidence-note.md` and
  `artifacts/validation/milestone-e-tolerances.md`.
- **Layout-change re-fit (coordinator fix, 2026-12-01)**: stack
  viewports re-fit when their element resizes (debounced
  ResizeObserver → `RenderingEngine.resize()` + an explicit
  `resetCameraForResize()` per viewport, preserving rotate/flip).
  `engine.resize()` alone is not enough — with `keepCamera=true`
  Cornerstone restores the previous camera and undoes the refit, which
  left click mapping stale after a layout change (landmarks recovered
  x=26.6 mm instead of +5.0 mm). The refit resets zoom/pan (the image
  re-fits the new pane).
- **Click mapping uses the down-frame pixel (coordinator fix,
  2026-12-01)**: activating a viewport used to grow its slot label
  (the "active" tag made the name wrap to a second line in narrow
  columns), shifting the element ~17 px down between pointerdown and
  pointerup — every click tool then mapped its point ~2.7 mm too high
  in y. Clicks (capture / measure / angle / point / text) now use the
  pixel captured in `handlePointerDown`; drags keep re-reading the
  live rect. The label is also forced to a single line in CSS, so
  activation no longer moves the layout at all.

## Hanging protocols, comparison, synchronisation, cache, export (Milestone F)

- **Hanging protocols (F1)**: modality-aware default layouts as DATA
  (`src/lib/hanging.ts`, rules + selectors — not per-modality code
  paths). CT opens 2×2 with axial + MPR, MR opens a 2×2 multi-series
  layout, DX/CR opens 1×1, US opens 1×2; an unknown modality falls
  back to 1×1. The **Protocol** picker in the toolbar shows the
  resolved protocol; picking one is a **session override** (shown as
  "session override", not persisted as a clinical preference) and
  re-applies immediately. A protocol only arranges what is shown — it
  never decides which series matter clinically. Importing files does
  not apply a protocol; an explicit study selection does.
- **Current-vs-prior comparison (F2)**: pick a Current and a Prior
  study in the "Compare studies" panel (left sidebar) and click
  **Compare**. Both studies must have the **same Patient ID** — the
  check is exact Patient ID equality; a missing ID refuses, and a
  patient name is never used as proof of identity. A mismatched pair
  (e.g. the two isolation studies, same name Ahmed^Mohamed, different
  IDs VIARA-ISO-001 / VIARA-ISO-002) is refused with an explicit
  error and no comparison view opens. When accepted, the current study
  stays in the main grid and the prior study gets one read-only
  viewport beside it, each group labelled with its study date
  (YYYY-MM-DD) and a patient-identity banner (Patient ID only).
  **Exit comparison** returns to the single-study view.
- **Synchronisation (F3)**: in comparison mode, **Link scroll** and
  **Link window** are opt-in checkboxes. Linked scroll moves the prior
  viewport to the nearest slice by patient-space position, but only
  when the pair is verified eligible (same Frame of Reference, or
  matching orientation + overlapping slice ranges) — otherwise the
  checkbox is disabled with the reason shown, and alignment is never
  assumed. Linked window applies the current viewport's WW/WL to the
  prior viewport. Sync is one-way, current → prior.
- **Performance / memory (F4)**: an LRU image cache with a declared
  **512 MB budget** (status line in the left sidebar, e.g.
  `Cache 0.0 MB / 512 MB · 3 images (tracked this session)`) evicts
  the least-recently-used images from the Cornerstone cache when the
  budget is exceeded; adjacent slices are prefetched (max 2, in the
  scroll direction, fire-and-forget, never awaited by the viewport); a
  navigation or a study close invalidates in-flight loads by token, so
  an abandoned load cannot overwrite the viewport. Measured headless
  (software rendering, this VM): 200-slice series imports in 1,366 ms;
  CT protocol MPR visible 166 ms after study selection. **LRU
  accounting gap — FIXED in Milestone H1:** the image first shown by
  an import used not to be counted until the first frame change; the
  first image is now counted at import (the F-check reads 2 images
  after the 200-slice import). **B-15 (2026-12-01) — the count is
  cumulative, not a window: the fix was to the CLAIM, not the count.**
  "3 images at slice 100" was path-dependent (3 on a fresh import
  navigated once to slice 100; the independent auditor measured 8 on
  a 1→50→100 path, and 41 after rapid navigation) — the status line
  now labels the count "(tracked this session)". Per-image bytes are
  measured from the decoded pixels (`measuredImageBytes` in
  `lib/cache.ts`; the prefetch path records the loader's
  `getPixelData().byteLength`). Eviction at the 512 MB budget was
  driven headlessly with a 260-slice 1024×1024 series — see
  `tests/headless/cache-eviction-check.mjs` and
  `artifacts/validation/cache-eviction-results.json`. Memory at
  clinical scale beyond that run is still NOT_VERIFIED.
- **PNG export (F5)**: the Export PNG panel (right inspector) shows
  the derivation metadata (Study / Series / SOP UID, Window Width /
  Center, Exported date) and the exact label
  `NON-DIAGNOSTIC — derived image`. **Download PNG** renders the
  current viewport from the loader's already-rescaled (HU) pixels
  through the current VOI on a 2D canvas — never a WebGL readback —
  with the metadata and label stamped in a 120 px footer. With no
  image loaded the button is disabled: an empty viewport is refused,
  never a blank PNG. No DICOM print, no STOW upload.
- **What F does not do**: no AI, no PET SUV, no mammography, no curved
  planar reconstruction, no vessel analysis, no virtual endoscopy, no
  desktop edition, no diagnostic/regulatory claim. The 512 MB budget
  was verified only at the 200-slice × 8 KB scale (~1.6 MB); memory
  at scale and real-GPU performance are NOT_VERIFIED.
- **Tests**: `hanging.test.ts` (13), `sync.test.ts` (23),
  `cache.test.ts` (22), `export.test.ts` (10), and the headless check
  `tests/headless/milestone-f-check.mjs` (**37/37 PASS** in the final H2
  run, 2026-12-01; 36/36 as at Milestone F, +1 H1 LRU assertion). Datasets:
  `../datasets/synthetic-large-series/` (200 slices, validator 15/15)
  and `../datasets/synthetic-comparison/` (same-patient pair, shared
  FoR, validator 10/10). See
  `artifacts/validation/milestone-f-evidence-note.md` and
  `artifacts/validation/milestone-f-tolerances.md`.

## Milestone H — Final verification (H1 fixes + H2 regression, 2026-12-01)

- **H1 fixes (all in the final build):** G3-3 out-of-scope refusal audited
  + banner (dedup by study UID); G3-4 per-request launch-token expiry
  re-check + 401→token-expired; G3-5 dead `launch.baseUrl` removed;
  G3-6 `resolveDicomWebToken` consolidated (DicomWebSettings delegates
  to it); G3-7 narrow audit redaction (`redactAuditDetail`,
  best-effort); G3-8 out-of-scope studies refused at import in launched
  mode; G3-10 recorded by design (settings token survives close-study
  until tab close); F LRU accounting gap fixed (first image counted at
  import).
- **G3-7 user note: do not paste credentials into annotations — audit
  detail is redacted best-effort only, not guaranteed.**
- **H2 final regression (exact final dist, bundle
  `index-C4vEbMX0.js`, md5 `2ae5a2ca14f6429daaa2ea1e6aca8458`,
  4,736,715 bytes; byte-identical to the H1 build 5, mount-checked):**
  `tsc -b` PASS; Vitest **394/394** (17 files); build PASS (27.59 s);
  geometry **47/47**; volume **36/36** (`volume-validation.txt`
  regenerated); large-series **15/15**; comparison **10/10**; headless
  C **31/31**, D **19/19**, E **34/34**, F **37/37**.
- **D-transient — reproduced in H1, mechanism identified:** the bundler
  emits @oozcitak/dom lazy-module wrappers eagerly in ~1 of 5 builds;
  the bad build (md5 `9d3527d14c67ee8cdaf4a7392f7b6965`,
  `index-DVkdCw1F.js`) crashed on mount with the exact
  `Object.defineProperty called on non-object` error. The deeper "why
  emission varies" is not fully established. **Standing rule: always
  mount-check the exact dist before shipping; never ship an unchecked
  rebuild.** Recommended follow-up: build-determinism fix (emission
  pinning / @oozcitak/dom dedupe / post-build mount gate in packaging).
- **Gates (final):** Gate 1 PASS; Gates 2–6 CONDITIONAL; Gate 7
  NOT_VERIFIED; Gate 8 FAIL (diagnostic use). Overall status remains
  **ENGINEERING_PROTOTYPE, NOT_READY for clinical use.** Full detail:
  `docs/validation/evidence-register.md`; handover:
  `docs/delivery/handover.md`.

## Persistence, measurement panel, key images (Milestone C)

- **What is stored**: every measurement / text annotation and every key
  image, per study (keyed by StudyInstanceUID), in
  `src/lib/persistence.ts`. Coordinates are stored in **image pixel
  space** (row/col in the DICOM matrix, pixel-centre convention) —
  stable across reloads and across zoom/pan/rotate/flip — plus a
  patient-space (LPS, mm) snapshot of each measurement's anchor points
  when the image geometry is available at save time. **Screen/canvas
  pixels are never stored.** Each record carries `calibrated: boolean`
  and `unit: 'mm' | 'px'` explicitly (`'mm'` iff calibrated); an
  uncalibrated record keeps pixel values only and never gains a
  fabricated mm value on round-trip.
- **Where it is stored**: **IndexedDB first** (`viara-viewer` DB,
  `study-data` store, one entry per study UID) — async, no main-thread
  blocking, no ~5 MB localStorage quota pressure. **localStorage is the
  fallback** (`viara.viewer.persistence.v1:*` keys) when IndexedDB is
  unavailable or a write fails; the backend in use is shown in the
  panel. Both backends hold the same schema. In-memory only when
  neither exists (tests / non-browser).
- **Lifecycle**: loaded on mount, merged by study UID when that study's
  DICOM files are imported (union by record id, newer record wins on
  conflict); saved on change, **debounced 500 ms** (`SAVE_DEBOUNCE_MS`
  in `App.tsx`), so a burst of annotations costs one write per study.
  Closing a study deletes its stored record (and its key images), so a
  later re-import does not resurrect it; "Clear saved data" in the
  panel deletes one study's stored record only.
- **Export / import**: the panel exports all studies' data as a
  versioned JSON download and re-imports from JSON. Import validates
  the schema version and every UID before accepting anything and
  **rejects a malformed file wholesale with an explicit error** — never
  silently drops records.
- **Measurement panel** (`src/components/MeasurementPanel.tsx`, in the
  right inspector): all measurements for the open study, grouped by
  series then frame, each showing its calibrated/uncalibrated state;
  click-to-jump loads that series/frame into the active viewport; text
  annotations and point labels edit in place; delete one / delete all
  (confirmed); **Undo/Redo** for annotation actions (add/delete/edit —
  pure snapshot stack in `src/lib/history.ts`, capped at 50).
- **Key images**: bookmark the current frame from the panel or the
  "☆ Key image" button in any viewport's readout; the list jumps to
  the bookmarked frame; deleting a key image removes only that
  bookmark. Key images persist and export with the study's annotations.
- **Audit log (Milestone C4)**: study-opened, measurement-saved/deleted,
  key-image-added/removed, export, import and error events, each with
  an ISO timestamp, study UID and detail (user id only if a launch
  identity exists — none is invented). Events are recorded by the
  `App.tsx` handlers (`recordAudit` → `lib/audit.ts`); the audit
  library and `AuditLog.tsx` view alone record nothing. Viewable in
  the right-hand panel (`src/components/AuditLog.tsx`), exportable as
  JSON; an audit-write failure is shown as an error banner in the
  inspector, never swallowed silently. The log shares the persistence
  store's key space under `viara.audit.log` (see `NON_STUDY_KEY_PREFIX`
  in `lib/persistence.ts`); the store's `loadAll()` skips `viara.*`
  keys so the event array is never misread as a study record.
- **Double-rescale defect (fixed 2026-12-01, Milestone C headless
  check)**: ROI stats used to read the viewport's already-rescaled
  pixel data and apply the DICOM rescale a second time (HU-100 block
  read −924). The loader applies the rescale itself at decode time
  (preScale / modality LUT), so `currentPixelData()` in `Viewport.tsx`
  reports `alreadyRescaled` from the image's own
  `preScale.scalingParameters` and rescale is applied only when the
  loader did not scale; see the `Viewport.tsx` header.
- **Tests**: `persistence.test.ts` (24: round-trip, reload merge,
  export/import round-trip, malformed JSON rejected, per-study clear
  leaves other studies intact, uncalibrated flag preserved, loadAll
  skips the audit-log key) and
  `history.test.ts` (7: undo/redo, new-action-clears-redo, cap).

## Launch contract (VIARA launch, Milestone B5/B6/B7, G1 — see `docs/reverse-engineering/18-viara-launch-contract.md`)

- **URL format**: `viewer/?StudyInstanceUIDs=<UID>[,<UID>…]#viaraToken=<token>`
  (fragment `studyUID=` is accepted as a fallback when the query param is
  absent; singular `StudyInstanceUID` / `studyUID` query keys are also
  accepted, matching the VIARA parent/gateway). Only Study UID(s) + a
  short-lived, study-scoped token arrive in the URL. An optional `exp=`
  unix-seconds expiry may ride in the fragment.
- **Token handling**: on mount the viewer parses the launch, stores the
  token in `sessionStorage` under `viara.launch.token` (never
  `localStorage`, never in logs, never in any error message), and strips
  the fragment from the address bar (`history.replaceState`) — on success
  and on failure. The token is valid for exactly the studies in its scope
  (`studyInstanceUIDs`, first = primary; reference claim of the same name)
  — `isStudyInScope` is list membership; there is no browse-all mode
  while launched.
- **Expiry**: precedence is fragment `exp` (if present), then the `exp`
  claim decoded from the JWT itself (read-only — the gateway verifies
  signatures), then `iat` + `maxAgeSeconds` (default **600 s**, the
  reference token lifetime `min(600, parent login remaining)`). An expired
  token fails with code `token-expired`. Renewal shape is implemented as
  `renewLaunchToken()` (`POST /api/pacs/viewer-renew`, 8-minute cadence,
  15 s timeout, same scope, `{ viewerToken }`); the viewer does **not**
  auto-schedule renewal — the caller owns the timer.
- **Errors** (explicit codes, no study is loaded on failure):
  `missing-token`, `missing-study-uid`, `malformed-study-uid`
  (digits/dots only, no leading/trailing dot; any malformed entry in the
  list rejects the whole launch), `token-expired`, `out-of-scope`, plus
  `renewal-failed` for renewal. A launch for a study that is not among the imported
  files shows "launched study not loaded — import its DICOM files" and
  never silently shows another study.
- **Patient isolation**: identity is by UID only, never by name. Two
  studies sharing PatientName `Ahmed^Mohamed` with different PatientIDs
  (`VIARA-ISO-001` / `VIARA-ISO-002`) stay distinct; `verifyNoMixing`
  flags images filed under the wrong study, SOP UIDs in two studies,
  series in two studies, and measurements referencing another study's SOP.
- **Close study**: the "Close study" button closes the active study only
  — its measurements and cache entries are removed, other open studies
  are untouched; closing the last study also purges the Cornerstone
  cache and discards the launch token. With a multi-study launch the token
  is discarded only when the last in-scope study closes. Real cleanup calls are
  `cache.removeImageLoadObject(id, { force: true })` per image and
  `cache.purgeCache()` when nothing remains (there is no
  `cache.removeImage`); the shared RenderingEngine is not destroyed.
  Runtime memory effect is NOT_VERIFIED in this VM (no GPU/browser).

## Test

```bash
npm test   # vitest run — 529 tests (24 files, 2026-12-01, coordinator final verification after remediation — see the top of this README)
```

Headless end-to-end check (Milestone C, `tests/headless/`):
```bash
node tests/headless/milestone-c-check.mjs   # serves dist/ + mock DICOMweb, drives headless Chromium — 31/31 checks pass (2026-12-01)
node tests/headless/milestone-d-probe.mjs   # serves dist/, drives headless Chromium — 19/19 checks pass (2026-12-01): MPR, crosshairs, MIP cross-check, 3D, geometry refusal
node tests/headless/milestone-e-check.mjs   # serves dist/, drives headless Chromium — 34/34 checks pass (2026-12-01, coordinator re-run): threshold/region-grow 4169 voxels, brush add/erase/undo, FoR warning, <3-pair error, shifted-series transform (5.0, −2.0, 3.0) mm RMS 0.33 mm, fusion, persistence across reload + JSON export
node tests/headless/milestone-f-check.mjs   # serves dist/, drives headless Chromium — 37/37 checks pass (2026-12-01, final H2 run; 36/36 as at Milestone F, +1 H1 LRU assertion): CT protocol MPR in 166 ms, 200-slice import 1,366 ms, cache 2 images right after import (H1 LRU fix) and 3 images at slice 100 on the F-check's fresh-import path (B-15: the count is cumulative and path-dependent — the auditor measured 8 at slice 100 on a 1→50→100 path; the status line now says "(tracked this session)"), PNG 64×184 with dark footer, same-patient comparison + linked scroll to slice 3/3, different-patient refusal, zero page/console errors
node tests/headless/cache-eviction-check.mjs  # B-15 / PERF-003: drives the real viewer with a 260-slice 1024×1024 series (520 MB decoded) until the 512 MB LRU budget is crossed and eviction fires — see artifacts/validation/cache-eviction-results.json

Diagnostic probes live alongside the checks (`tests/headless/e-*.mjs`):
`e-reg-diag` / `e-grid-diag` (landmark click mapping),
`e-canvas-diag` (canvas geometry), `e-state-diag` and `e-evt-diag`
(viewport/camera state and pointer-event rects). They read viewport and
camera state through the `window.__viaraRenderingEngine` debug handle
(set in `lib/cornerstone.ts`; exposes the rendering engine only — no
patient data, no credentials — and is never used by the app itself).
```

Coverage: patient-space transform (axial, anisotropic spacing, oblique IOP),
round-trip pixel↔patient, calibrated distance in mm, pixel-only distance,
calibration status (missing/invalid PixelSpacing, IOP, IPP, non-orthogonal
cosines, zero/negative spacing), stack sorting by projected slice position
(including oblique normals and geometry-less images sorting last, stable),
orientation markers (axial + sagittal), and WW/WL VOI mapping + presets.

Synthetic DICOM datasets live in `../datasets/` (no patient data):
a 5-slice CT phantom with a known 50.0 mm distance and 90.0° angle, an
oblique variant (40.0 mm), an ROI phantom (uniform HU 100 block, HU 50
disk), and two isolation studies with the same patient name but different
Patient IDs. The volume phantom (`synthetic-volume-phantom/`, 24 slices,
10 mm sphere, 4169 voxels) and the shifted phantom
(`synthetic-volume-shifted/`, same study, series 2, IPP shifted
+5.0/−2.0/+3.0 mm) back Milestones D and E. The unit tests use in-memory
synthetic geometry and need no DICOM files; the Python validators
(`datasets/validate_geometry.py`, 47/47 PASS;
`datasets/validate_volume.py`, 36/36 PASS) check the real files
independently.
End-to-end verification with real DICOM files (import → render → measure)
still needs to be done in a browser with a real dataset. The large
series (`synthetic-large-series/`, 200 slices, validator 15/15) and the
comparison pair (`synthetic-comparison/`, same-patient, shared FoR,
validator 10/10) back Milestone F.

## Known limitations (explicit)

- Basic MPR (axial/coronal/sagittal), crosshairs, MIP/MinIP/AvgIP + slab,
  and a basic 3D volume render exist (Milestone D, see above). Still no
  oblique reformats, no measurements on MPR planes.
- Hanging protocols, current-vs-prior comparison, linked
  windowing/scrolling, LRU cache + prefetch, and honest PNG export exist
  (Milestone F, see above). Still no AI, PET SUV, mammography, curved
  planar reconstruction, vessel analysis, virtual endoscopy, or desktop
  edition; the 512 MB cache budget is verified only at small scale.
- Segmentation and rigid registration exist (Milestone E, see above):
  stack-viewport overlay only (no MPR-plane overlay), brush on the
  axial plane only, rigid landmarks only (no automatic registration),
  fusion is one axial slice, DICOM SEG export not built (JSON is the
  export).
- Annotations are distance, angle, ellipse/rect ROI (stats from
  DICOM-rescaled pixel values — HU for CT), point and text only — no
  freehand, no Cobb angle, no calibration tool.
- No DIMSE (C-STORE/C-FIND/C-MOVE); DICOMweb is a real QIDO-RS/WADO-RS
  client tested only against the local mock server — no live PACS.
- No diagnostic claim, no regulatory approval. Do not use for diagnosis.
- Thumbnails only for uncompressed little-endian single-channel
  MONOCHROME1/2 images; other transfer syntaxes / pixel formats show
  "no preview" instead of a fake thumbnail.
- Transfer-syntax support in the MAIN viewport path (AUD-10, phase 2
  — exercised headlessly, `tests/headless/phase2-remediation-check.mjs`,
  datasets in `datasets/synthetic-compressed/`; updated Wave 1/2
  remediation, 2026-12-01 — the "STILL OPEN / silent black" text that
  used to sit here is superseded):
  - Implicit / Explicit VR Little Endian, uncompressed — decoded
    (all synthetic datasets; pydicom-validated ground truth).
  - JPEG Baseline (1.2.840.10008.1.2.4.50) — DECODES in the main
    viewport path (verified headlessly in phase 2: the 64×64 JPEG
    probe renders its slice; the bundled WASM decoder works).
  - Unknown / unassigned transfer syntax (probe:
    1.2.840.10008.1.2.4.99) — REFUSED AT IMPORT (Wave 1 A5-01): the
    import-time gate refuses the file with an explicit error naming
    the transfer syntax, so the file never reaches the viewport and
    the old silent-black-viewport failure cannot occur.
  - Deflated Explicit VR Little Endian (1.2.840.10008.1.2.1.99) —
    REFUSED AT PARSE (Wave 2 A2-03): the syntax is in the loader's
    supported set but is refused up front with an explicit error
    naming the transfer syntax (no deflate decoder is bundled).
  - JPEG Lossless, Non-Hierarchical (1.2.840.10008.1.2.4.57) — in
    the loader's supported set, but a decode that returns 3× the
    pixels of a 1-sample image is REFUSED by the decoded-pixel-count
    check (Wave 1 A2-01): the file is rejected with an explicit
    error instead of rendering black or mis-sized.
  - MONOCHROME1 — correct polarity (Wave 1 A2-02): the invert is
    seeded from the image's photometric interpretation, so
    MONOCHROME1 renders with the right black/white sense.
  - No other compressed syntax (JPEG 2000, JPEG-LS, RLE) has been
    exercised against the main path — do not claim support for them;
    the WASM decoder chunks exist in the bundle but their use is
    NOT_VERIFIED.
- Multiframe DICOM (AUD-09 / PAR-12): a multiframe file imports as
  ONE image — its first frame only. Frames 2..N are unreachable in
  this build. The limitation is stated in the UI next to the import
  controls (and here), not left silent.
- Console: the DICOM parser logs `Invalid vr type ox - using OW`
  warnings for some files (PERF-011, ~55 in a full audit run). The
  source is dcmjs, not dicom-parser: for Implicit VR LE files the
  PixelData VR reads as `ox` and dcmjs substitutes OW (correct for
  16-bit pixel data) while logging the triple via `console.error`.
  **Fixed 2026-12-01 (remediation):** a scoped `console.error`
  filter (`src/lib/suppressKnownWarnings.ts`, imported FIRST in
  `src/main.tsx` — dcmjs binds `console.error` at import time, so a
  later filter never sees the calls) suppresses only that exact
  triple and counts suppressions on
  `window.__viaraSuppressedVrWarnings`; `xs`→US and unknown→UN
  fallbacks stay visible, and real errors are untouched. Verified
  headless on the final dist: the cache-eviction run reports 0 such
  warnings in the console (was ~55), and every harness's "zero
  console errors" assertion now runs against a console that is
  genuinely clean, not merely filtered at the assertion.
- The custom distance tool assumes Cornerstone's `canvasToWorld` returns
  coordinates in the same patient (LPS) space as ImagePositionPatient
  (the documented Cornerstone world-space convention); the mm value itself
  is computed from pixel coordinates through the tested `geometry.ts`
  transform, not from world coordinates directly.
- Multi-viewport layouts (1×1–2×3) with independent series per viewport;
  hanging protocols (Milestone F) choose the layout per modality, and
  current-vs-prior comparison + linked scrolling/windowing exist (see
  the Milestone F section).
- Measurements and annotations now persist per study (IndexedDB with
  localStorage fallback, JSON export/import — see the Milestone C
  section); imported DICOM files themselves are still session-only.
- No auth integration with VIARA; the DICOMweb token is entered manually.
- Large bundle (~4.6 MB JS, ~1.3 MB gzip) — no code-splitting yet.

## Measurement implementation note

A custom two-click tool was chosen over Cornerstone's `LengthTool`
because the distance math is then entirely in `geometry.ts`, which is
directly unit-tested. For the record, code inspection of the installed
`@cornerstonejs/tools@5.24.0` (`utilities/getCalibratedUnits.js`,
`getCalibratedLengthUnitsAndScale`) shows `LengthTool` does use image
calibration: unit is `mm` when `image.hasPixelSpacing` is set and falls
back to `px` when uncalibrated (also honouring `calibration.scale` /
ultrasound regions when present). A future switch to `LengthTool` must
still gate on the same calibration status used here.

## Dependencies (pinned, verified installed)

| Package | Version | Licence (from its `package.json`) |
|---|---|---|
| react / react-dom | 18.3.1 | MIT |
| @cornerstonejs/core | 5.24.0 | MIT |
| @cornerstonejs/tools | 5.24.0 | MIT |
| @cornerstonejs/dicom-image-loader | 5.24.0 | MIT |
| dicom-parser | 1.8.21 | MIT |
| vite | 5.4.21 | MIT |
| @vitejs/plugin-react | 4.7.0 | MIT |
| typescript | 5.9.3 | Apache-2.0* |
| vitest | 3.2.4 | MIT |
| jsdom | 26.1.0 | MIT |

\* TypeScript's published `package.json` licence field reads `Apache-2.0`.
`@cornerstonejs/streaming-image-volume-loader` is intentionally **not**
installed: its functionality is built into `@cornerstonejs/core` 5.24.0
(the streaming volume loader is the default unknown volume loader), so
MPR/3D work without it.

## Layout

```
src/
  main.tsx            entry
  App.tsx             import flow, study/series selection, layout
  index.css           dark diagnostic theme
  lib/
    cornerstone.ts    one-time Cornerstone/tools/loader init
    dicom.ts          parse (dicom-parser), wadouri registration,
                      study/series grouping, thumbnails
    geometry.ts       patient-space transform, distance, slice sorting,
                      orientation markers, calibration status
    measurements.ts   measurement types + angle / ROI stats / ROI area
                      / rescale (pure functions; see its header for the
                      empty-ROI contract and the pixel-centre rule)
    persistence.ts    Milestone C1: per-study persistence of
                      measurements + key images (IndexedDB preferred,
                      localStorage fallback, JSON export/import with
                      schema validation; image pixel coordinates +
                      patient-space snapshot, never screen pixels)
    history.ts        Milestone C2: pure undo/redo snapshot stack for
                      annotation actions (capped at 50)
    audit.ts          Milestone C4: audit events (study-opened,
                      measurement-saved/deleted, key-image, export,
                      import, error) with visible write failures
    dicomweb.ts       Milestone C5: real QIDO-RS/WADO-RS client
                      (search/list/fetch, bearer token, timeouts,
                      typed errors)
    audit.test.ts     17 unit tests
    dicomweb.test.ts  19 unit tests (against the mock server)
    persistence.test.ts  24 unit tests
    history.test.ts   7 unit tests
    launch.ts         launch-contract parsing/validation (URL fragment
                      token + Study UID, expiry, scope)
    isolation.ts      patient-isolation checks (no mixing by UID)
    cleanup.ts        per-study cache/measurement cleanup
    windowing.ts      WW/WL presets + VOI mapping
    volume.ts         Milestone D1: volume-construction math
                      (validateSeriesGeometry, buildVolume, sampleMprPoint,
                      mprPlaneIndex, computeProjection — pure functions)
    volume.test.ts    30 unit tests (sphere phantom + refusal codes)
    segmentation.ts   Milestone E1/E2 (sibling workstream): threshold /
                      region-grow / brush / mask slices + stats over a
                      validated volume — pure functions
    segmentation.test.ts  21 unit tests (sphere phantom + brush disc)
    registration.ts   Milestone E3 (sibling workstream): rigid transform
                      fit (first-3 basis), FoR check, residuals —
                      pure functions
    registration.test.ts  18 unit tests (known rotation + shifted series)
    persistence-segments.test.ts  18 unit tests (RLE, old-record
                      loading, merge, export/import with E fields)
    mpr.ts            Milestone D2–D5: pure MPR helpers (plane geometry,
                      slab bounds, crosshair point, blend-mode names,
                      projection labels, orientation labels)
    mpr.test.ts       19 unit tests (incl. computeProjection cross-checks)
    hanging.ts        Milestone F1: hanging protocols as data (modality
                      → layout + display sets; CT 2×2+MPR, MR 2×2,
                      DX/CR 1×1, US 1×2) — pure functions
    hanging.test.ts   13 unit tests
    sync.ts           Milestone F2/F3: comparison gate (same Patient ID),
                      sync eligibility (FoR / geometry), linked slice
                      index, linked window — pure functions
    sync.test.ts      23 unit tests
    cache.ts          Milestone F4: LRU image cache (512 MB budget),
                      prefetch planner (max 2, scroll direction),
                      stale-load tokens — pure functions
    cache.test.ts     22 unit tests
    export.ts         Milestone F5: PNG export metadata (6 fixed-order
                      lines), exact NON-DIAGNOSTIC label, export gate
                      — pure functions
    export.test.ts    10 unit tests
    geometry.test.ts  25 unit tests
    measurements.test.ts  21 unit tests
    launch-isolation.test.ts  37 unit tests
  components/
    Viewport.tsx      one StackViewport slot: tools, per-viewport cine,
                      distance / angle / ROI / point / text tools,
                      drag-and-drop series target, key-image bookmark
                      button in the readout
    MeasurementPanel.tsx  Milestone C2/C3: measurement list grouped by
                      series/frame (click-to-jump, in-place edit of
                      text/point, delete one/all, undo/redo), key-image
                      list, JSON export/import, per-study clear
    StudyBrowser.tsx  study -> series tree + thumbnails/count,
                      draggable series, Prev/Next study navigation
    MetadataPanel.tsx real-tag inspector
    Toolbar.tsx       layout switcher, Stack/MPR view toggle, tools, WW/WL,
                      presets, rotate/flip/invert, cine play + fps (active viewport)
    MprView.tsx       Milestone D2–D5: three orthographic MPR viewports
                      (one shared CrosshairsTool group), per-pane plane
                      scroll / WW-WL / projection + slab, computeProjection
                      cross-check, 3D volume slot, WebGL gate, geometry
                      refusal via onRefused
    SegmentationPanel.tsx  Milestone E1/E2: threshold / region-grow /
                      empty-segment creation, segment list (rename,
                      show/hide, opacity, delete), stats, brush add/erase
                      with undo
    RegistrationPanel.tsx  Milestone E3: source/target series pickers,
                      Frame of Reference check, landmark pairing,
                      compute transform, fusion controls
    FusionView.tsx    Milestone E3: fusion canvas (moving resampled
                      onto the fixed slice, red over grey, blend)
    HangingProtocolPicker.tsx  Milestone F1: stateless protocol select
                      (session override; the parent owns the id and
                      applies it)
    ComparisonView.tsx  Milestone F2/F3: presentational comparison shell
                      (date labels, patient-identity banner, refusal
                      state, sync display; viewports supplied by App)
    ExportPanel.tsx   Milestone F5: derivation-metadata table, exact
                      NON-DIAGNOSTIC label, Download button (canvas
                      capture lives in App)
    DicomWebSettings.tsx  DICOMweb client (QIDO-RS search) + AuditLog
    AuditLog.tsx      Milestone C4: in-app audit log view + JSON export
```
tests/
  mock-dicomweb-server.mjs  Milestone C5: mock DICOMweb (QIDO/WADO)
                            serving the synthetic datasets (Node only)
  headless/
    milestone-c-check.mjs   Milestone C6: headless Chromium end-to-end
                            check (mount, measure, persist, ROI, QIDO)
    milestone-d-probe.mjs   Milestone D2–D5: headless Chromium probe
                            (MPR ready, crosshair click/drag linking,
                            MIP cross-check, 3D slot, geometry refusal,
                            single-slice MPR disabled) — 19/19 pass
    milestone-e-check.mjs   Milestone E1–E4: headless Chromium check
                            (threshold / region grow / brush / shifted
                            registration / fusion / persistence / JSON
                            export) — 34 checks, 34/34 pass (coordinator
                            re-run 2026-12-01 on the final production build)
    milestone-f-check.mjs   Milestone F1–F5: headless Chromium check
                            (protocol on study select, picker override,
                            200-slice import + cache + rapid navigation,
                            PNG export, same-patient comparison + linked
                            scroll, different-patient refusal) — 37 checks,
                            37/37 pass (final H2 run 2026-12-01 on the
                            final production build; 36/36 as at Milestone F)
    mpr-resize-diag.mjs / mpr-crosshair-diag.mjs  one-off diagnostics
                            for the D layout re-fit + crosshair defects
    map_markers.py          screenshot pixel-cluster finder for the
                            headless check (locates phantom markers)
    debug-viewport.mjs / debug-rescale.mjs  one-off diagnostics
