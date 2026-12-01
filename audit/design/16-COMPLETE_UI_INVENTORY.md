# 16 — Complete UI Inventory (Phase 7, W4)

**Auditor:** independent workstream W4 (did not build the code, did not perform any earlier audit/remediation/design refresh).
**Date:** 2026-12-01. **Audited dist:** `apps/viewer/dist/assets/index-DpX6Fojy.js`, md5 `81e952c233c0cc0323137fa7de9a6034` (stylesheet `index-BmA07oG8.css`, md5 `f8a13688bbd30d0e81435b6755198126`) — verified unchanged before and after this work.
**Method:** headless Chromium (Playwright chromium-1255, SwiftShader) serving `dist/` on :4173 + mock DICOMweb on :8043, synthetic data only. Two probe scripts (`~/workspace/.verify-tmp/w4/w4-probe.mjs`, `w4-probe2.mjs`), DOM inventory dumps, measured geometry, and visual inspection of every screenshot listed. No implementation code, test, or config was changed. No live-server work (deployment PAUSED).
**Screenshots (before baseline):** `artifacts/audit/screenshots/before/` — `01` empty web, `02` viewport, `03` web loaded, `04` after toolbar click-through, `05` layouts (probe-1 set is in MPR mode — see §7 note; valid layout geometry is in probe 2), `06` MPR, `07`/`08` inspector, `09` sidebar bottom, `10` resolutions, `11` DPR, `12` desktop, `13` patient, `14` ADV-01 warning, `15` after right-click, `16` 1×1 (mislabeled 2×2 by the probe), `17` DICOMweb search.

## 1. Application shell

| Screen / state | Present | Evidence |
|---|---|---|
| Topbar: logo mark (cube), title "VIARA Imaging Workstation", Arabic subtitle (hidden <1550px), "MVP — NOT FOR DIAGNOSTIC USE" badge, mode pill, status hint, Import files / Import folder / Close study / Close all | Yes | 01, 03, 12, 13 |
| Empty state (no study): "No study loaded", "Import DICOM files or launch from VIARA", honest empty panels, all tools disabled | Yes | 01 |
| Loaded state: study/series browser, viewports, metadata, measurement/segmentation/registration/export/DICOMweb/audit panels | Yes | 03, 08, 17 |
| Loading state: "Viewer ready" hint; no skeleton/spinner observed (import of 5 local files took 184–310 ms) | Partial | probe logs; no dedicated loading indicator was exercised (local import is near-instant headless) |
| Error state: launch error banner (EntryState), MPR refusal banner, import-errors list, DICOMweb status line | Yes (by code + screenshots 06, 14, 17) | see §4 |
| Disabled state: tools/panels disabled with `disabled` + title reason when no image is loaded | Yes | empty inventory: 17 of 36 buttons disabled pre-import |

## 2. Complete control inventory (web mode, 1400×900)

DOM inventory (empty state): **36 buttons, 15 inputs/selects, 35 SVGs**. Zero buttons without an accessible name; 6 without a tooltip (`title`): Compare, Download PNG, Test connection (QIDO-RS search), Refresh, Export JSON, Clear log (A4-13).

### Header (4 buttons)
Import files, Import folder, Close study (disabled, no study), Close all (disabled, no study). All have icons + text + title tooltips.

### Toolbar — 24 buttons + 3 inputs + 2 selects, 6 labelled groups
Groups (aria-label only, no visible caption — A4-09): Layout (1×1, 1×2, 2×1, 2×2, 2×3 — icon + "1×1" text), View mode (Stack, MPR — icon + text), Protocol (Hanging-protocol select + unconditional "session override" note — A4-01), View tools (WW/WL, Zoom, Pan — icon-only), Measurement tools (Measure, Angle, Ellipse ROI, Rect ROI, Point, Text — icon-only), Transform (Rotate −90° / +90°, Flip H, Flip V, Invert — icon-only except "90°" text), Cine and display (Cine play/pause, fps select, Clear measures — icon-only except "Cine" text). Row 3: WW number input, WL number input, Window-preset select ("Preset…"). Toolbar click-through (probe 1): every enabled button changed state or acted; rotate/flip/cine are momentary (no persistent active class — expected); Invert toggles active. MPR button disabled pre-import with reason "MPR needs a series with at least 2 slices".

### Study browser (left sidebar, 264px)
"Compare studies" block: Current select, Prior select, Compare button (disabled, no reason — A4-08). "STUDIES (N)": Prev / Study i of N / Next, study card (patient name, ID, modality, Study UID truncated), series item with 48×48 thumbnail + description + "N images · CT". Multiframe note (honest limitation text). Cache status line ("Cache 0.5 MB / 512 MB · 4 images (tracked this session)").

### Viewport (centre)
Slot label ("Viewport 1" + active tag + series name, single-line, ellipsis), viewport element + canvas, orientation markers (A/P/R/L), viewport status strip ("Slice 3 / 5 · WW 400 / WL 40"), framebar (Frame slider, frame-number input, "Frame 3 / 5", frame hint), measure-readout strip ("Select a measurement tool to annotate." / measurement values / "Key image" star button). Empty viewport: "No series assigned — Click a series in the Studies panel, or drag a series onto this viewport."

### Inspector (right, 300px) — all sections render in one scrollable column
METADATA (meta-table: Patient ID/Name, Study/Series/SOP UID, Modality, Study Date "—" when absent, Series Description, Instance Number, Rows/Columns, Bits Stored, Photometric Interpretation, Pixel Spacing, Image Position/Orientation, Rescale Slope/Intercept, Slice Thickness, Window Center/Width, File), MEASUREMENTS (list, jump/edit/delete, Undo/Redo, bookmark, Export/Import JSON, Clear saved data, Key images, Saved data), SEGMENTATION (Threshold segment, Region grow from centre seed, New empty segment, Brush add/erase, segment list with colour dot + opacity slider + stats), REGISTRATION (RIGID) (source/target series selects, Add landmark pair, Compute transform, Fusion, Clear), EXPORT PNG (NON-DIAGNOSTIC — derived image label, derivation metadata table, Download PNG), DICOMWEB (explanatory note, Base URL, Bearer token (session only), Test connection (QIDO-RS search), status line), AUDIT LOG (nested inside DICOMweb — A4-14; Refresh, Export JSON, Clear log, filter input, event list).

### MPR workspace (replaces centre column)
Header: "MPR" + truncated series name + "5 slices · 256×256 · 2.00 mm spacing" + Crosshair readout + Show 3D + Back to stack view. Hint line (crosshair instructions + "Measurements are not available on MPR planes"). Three panes (Axial / Coronal / Sagittal): pane header (plane name, "Native slice", "Plane n / N"), crosshair lines, orientation letters, per-pane footer (plane/WW/WL), per-pane controls (Plane slider, Projection select, Slab (mm), WW, WL). MPR refusal state: red-bordered notice with code + "No volume was built". 3D slot (VOLUME_3D, 4 presets) via "Show 3D" — opened in probe 1 (mpr:true); drag-rotate not exercised headless.

### Segmentation / registration / fusion
Segmentation panel + overlay on stack viewport (coloured mask, opacity slider). Registration panel + Fusion view (blend control). Both verified present in DOM (probe 2 seg_buttons: Threshold segment, Region grow from centre seed, New empty segment, Brush add, Brush erase); threshold/region-grow execution was not re-run in this workstream (covered by the Milestone E harness, 34/34).

### Comparison workspace
Sidebar picker + ComparisonView (banner with study dates, two groups, sync controls: Link scroll / Link window). End-to-end opening of the comparison view was **not completed** in this workstream (probe 3 hung at the comparison import step and the headless lock queue was occupied by W5/W2/W6 — see §7). Picker state itself is inventoried (A4-08).

### Dialogs / confirmations / notifications
**No modal dialogs exist in the app.** Confirmations are inline (Clear log / Clear saved data act on click with no confirmation dialog — see 23-INTERACTION_AND_WORKFLOW_AUDIT.md). Notifications are inline banners/status lines (import-errors, scope/mpr/compare refusals, DICOMweb status, launch status). No toast system. Tooltips are native `title` attributes (6 buttons lack them — A4-13).

### Settings / preferences / PACS configuration
DICOMweb settings panel (Base URL + bearer token, sessionStorage only) is the only settings surface. **No general preferences UI exists** (no window-preset editor, hanging-protocol editor, keyboard/mouse bindings, theme, or language switcher — A4-15). PACS query UI = "Test connection (QIDO-RS search)" button + status line; with the default `https://pacs.example.org/dicom-web` placeholder it answers "Enter a DICOMweb base URL first." (screenshot 17 — honest, but the placeholder looks like a configured endpoint).

### Desktop native window
**Not screenshottable headless here** (Electron window cannot be rendered by Playwright). `?mode=desktop` in the browser was inspected instead (screenshot 12): identical shell to web with the "VIARA Desktop Workstation" pill. Native menus/dialogs/installer are out of scope for this workstream (W6 covers installation).

### Patient Viewer (`?mode=patient`, RTL shell)
Header (bilingual "Patient Viewer / عارض المريض"), patient viewport (fixed 420px, min 320px), Previous/Next buttons, Zoom/Pan/Brightness buttons (48–56px touch targets, bilingual), WW/WL sliders + preset select, full-width "Image number" slider (A4-05), Key images (0) button, Report button, Measure attempt button with refusal "(not available in Patient Viewer / غير متاح في عارض المريض)". Topbar Import buttons visible but disabled; Close study/Close all enabled. Readout strip shows the staff hint (A4-04).

## 3. States inventoried

| State | Where seen |
|---|---|
| Empty (no study) | 01 |
| Loaded, 1 study, 1×1 | 03, 16, 17 |
| Loaded, layouts 1×2/2×1/2×2/2×3 | probe 2 geometry (viewport sizes §4) |
| MPR (5-slice volume) | 06 |
| Inverted image (Invert active after probe click-through) | 08 |
| Lung preset WW 1500/WL −600 | 16, 17 |
| Import warning (modality mix) | 14 |
| DICOMweb no-URL refusal | 17 |
| Patient launch (mock, frame 1/5) | 13 |
| Right-click (no menu) | 15 |
| Disabled controls (pre-import) | 01, empty inventory |

## 4. Measured geometry (1400×900 unless noted)

- Topbar ~45px; toolbar 122px (2 button rows + WW/WL row = 3 visual rows); sidebar 264px; inspector 300px; centre 836px.
- Viewport 1×1: 824×617px. Image (256×256 phantom) displayed 617×617px, scale 2.41 screen-px per image-px (marker analysis: A(292,309)→B(533,309) = 241px per 100 image-px) — image fills viewport height exactly; 75% of viewport area.
- Layouts at 1400×900: 1×2 → 408×617; 2×1 → 824×255; 2×2 → 408×255; 2×3 → 269×250.
- Resolutions: 1280×720 → viewport 704×401, toolbar 158px/3 rows; 1366×768 → 790×486, toolbar 121px; 1920×1080 → 1344×834, toolbar 85px/2 rows; 2560×1440 → 1984×1231, toolbar 48px/1 row. No horizontal overflow at any tested width.
- DPR (1920×1080): canvas backing width 1680 / 2016 / 2688 device-px at DSF 1.25 / 1.5 / 2.0 (exact scale).

## 5. What is NOT in the UI (verified absent)

No 3×3 or custom layouts (LayoutId is only the five); no report panel in web/desktop; no context menus (zero `onContextMenu` in src); no modal dialogs; no settings/preferences page; no in-app mode switcher; no search box for studies; no hanging-protocol editor; no multiframe navigation (honest note shown instead); no DICOM SEG/SR export UI; no print/STOW UI. All match the documented scope (FEATURE_PARITY_RECONCILIATION.md PAR-04/05/08/09/12).

## 6. Inventory coverage statement

Every accessible screen/state reachable in the web shell was opened or dumped: shell, study browser, worklist (sidebar), imaging workspace, all toolbar groups, all inspector panels, MPR, segmentation/registration panels, comparison picker, DICOMweb settings, audit log, empty/loaded/disabled/error states, patient mode. **Not covered:** comparison view open (probe blocked — see §7), 3D drag-rotate, segmentation execution, PNG export download, cine playback timing, drag-and-drop assignment, native Electron window, 3840×2160 / ultrawide / 1024×768 (lock queue), keyboard focus order. These are recorded as NOT_VERIFIED in 24-RESPONSIVENESS_DPI_AND_LOCALIZATION_REPORT.md §5 and 23-INTERACTION_AND_WORKFLOW_AUDIT.md §6.

## 7. Probe notes / anomalies

- Probe 1's layout screenshots (05-*) were taken while viewMode was MPR (the toolbar click-through had activated MPR first), so their `.viewport-column` count is 0; valid layout geometry comes from probe 2, which ran the layout loop in stack mode.
- `document.body.innerText` searches for panel headings returned false for panels that are demonstrably rendered (screenshot 08 shows AUDIT LOG; source renders all panels unconditionally). The innerText probe is unreliable in this harness; panel presence is established by source + screenshots, not by that probe.
- Probe 3 hung after the DICOMweb-search screenshot (at the comparison-pair import step) and was killed after ~11 min; probe 3b then queued on the shared headless lock behind W5/W2/W6 and was killed while waiting. Probe 3c was written but never launched.
