# 19 — Clinical Workspace Design Review (Phase 7, W4)

**Audited dist:** `index-DpX6Fojy.js` md5 `81e952c2…`. **Method:** headless probes + screenshot inspection + source read (see doc 16 for method). Reference comparison is in doc 21; this document judges the workspace on its own clinical merits.

## Verdict

The workspace is **clinically organised and honest, but not yet efficient for sustained reading**. Strengths: image-first layout, logical tool grouping, advanced tools kept out of the toolbar, clear active-viewport indication, visible patient/study context, readable measurements, real thumbnails, and honest empty/error states everywhere. Weaknesses that matter in a reading session: the toolbar costs 122–158px of vertical space at laptop widths (A4-17); multi-viewport cells shrink to ~250px with no warning (A4-18); the toolbar is icon-only so tool identity depends on hover (A4-09); tool state contradicts the workspace in MPR mode (A4-02); there is no way to resize/collapse panels; and there is no preferences surface to adapt the workspace to a centre or a reader (A4-15). No business dashboard or decoration intrudes into the workspace.

## 1. Tool reachability & grouping

- All day-to-day tools are one click away in a single toolbar; groups are logical and in a sensible order (layout → view mode → protocol → view → measure → transform → cine). The order matches a reading flow (arrange, then view, then measure).
- Advanced tools do not overwhelm the toolbar: segmentation, registration, comparison, and export live in the inspector/sidebar and are reached by scrolling, not by toolbar sprawl. This is the right trade-off.
- Reachability cost: the inspector is a single scrolling column — reaching the audit log requires scrolling past five sections (A4-14); reaching Registration requires scrolling past Measurements and Segmentation. A tabbed inspector would cut this to one click.
- Tool state is understandable **except** in MPR mode (A4-02) and for momentary tools, which correctly show no persistent state. The active tool is accent-filled; the active viewport has a 2px accent border + "active" pill; the active layout button is filled. All good.

## 2. Study / patient context

- Always visible: study card (patient name/ID/modality), metadata panel, slot label with series name, viewport status (slice/WW/WL). Patient identity is never hidden behind a tab.
- Identity safety is designed in (isolation pair, scope banners — covered by other workstreams), and the UI never mixes studies: the comparison picker shows Current/Prior explicitly, and the slot label names its series.
- Weakness: the metadata panel shows UIDs wrapped mid-token with no copy button; the "Exported" timestamp is raw ISO (A4-16). Neither affects safety.

## 3. Measurements & annotations

- Readable: overlay label (e.g. "50.0 mm") + bold readout strip value; ROI stats in the panel. The 50.0 mm measurement in the final-look screenshots is legible at 1400×900.
- Kind identification relies on overlay colour alone (A4-19); the readout strip names the kind, but a screenshot of the viewport alone does not.
- Measurements are keyed to the image (patient space), survive layout changes, and the readout shows the uncalibrated state explicitly ("pixels only" path — verified by other workstreams).
- MPR planes cannot be measured (honest hint shown); the toolbar should reflect that (A4-02).

## 4. Thumbnails & series navigation

- Thumbnails are real 48×48 renders (not placeholders) with description + count; selection is a click; drag-drop assignment to slots is implemented (not exercised headless here — see doc 23 §6).
- Series navigation: Prev/Next study buttons + `[`/`]` keys; frame slider + number input + wheel (wheel behaviour not exercised headless — doc 23 §6). The `[`/`]` single-study reset is A4-03.
- The study browser shows one study at a time well; with many studies it is a scrolling list with no search/filter — acceptable for the prototype, a gap for a PACS worklist.

## 5. Overlays & obstruction

- Orientation markers (A/P/R/L) sit at the viewport edges with text-shadow; the status strip sits at the bottom over black; the measure readout is below the viewport, not over it. Nothing obstructs the image centre.
- The slot label (top) and framebar (bottom) consume ~60px per viewport in multi-viewport layouts — part of why 2-row cells are only ~250px tall (A4-18).

## 6. Layout predictability & customisation

- Layout changes are immediate and predictable (layout buttons; protocol picker changes layout + view mode together, with the "session override" note — A4-01).
- No customisation exists: panels cannot be resized, collapsed, reordered, or hidden; no saved layouts; no user presets/protocols (A4-15). A reader cannot trade inspector width for image width, which is the main reason the 1280×720 layout is cramped (A4-17).

## 7. Unavailable & destructive actions

- Unavailable tools are disabled with reasons (MPR pre-import; all tools pre-import; patient refusals enforced in code via `guardAction`). Correct.
- Destructive actions (Delete measurement, Delete-all, Clear saved data, Clear log, Close study/all) are danger-coloured but have **no confirmation dialog** (there are no dialogs in the app). Close study/all also clear cache entries. The risk is mitigated by Undo/Redo for measurements (capped at 50) but not for Clear log / Clear saved data. See doc 23 §4.

## 8. What a radiologist would miss (workflow gaps, not visual defects)

- No 3×3/custom layouts; no hanging-protocol customisation; no report view in web/desktop; no multiframe navigation; no keyboard shortcuts beyond `[`/`]` (A4-20); no context menus (A4-07); no worklist search; no measurement on MPR planes. All are documented scope gaps (see doc 16 §5), listed here so the workspace review is complete.
