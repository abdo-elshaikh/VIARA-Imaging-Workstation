# 23 — Interaction and Workflow Audit (Phase 8, W4)

**Audited dist:** `index-DpX6Fojy.js` md5 `81e952c2…`. **Method:** headless Chromium probes (toolbar click-through of all 24 buttons, keyboard, right-click, DICOMweb search, preset select, layout loop, MPR open/close) + source read of `App.tsx` (keyboard handler, `goToStudy`, `guardAction` call sites) and `Viewport.tsx` (tool hint logic). Synthetic data only; no code changed.

## Verdict

Every visible control that was exercised **does something sensible** — no dead buttons were found in the toolbar click-through (all 24 enabled buttons changed state or acted), all panels render, the preset select works (Lung → WW 1500/WL −600, screenshot 17), and disabled controls carry reasons. The interaction weaknesses are **state and feedback problems, not dead controls**: study navigation resets the slice (A4-03), tool state contradicts MPR mode (A4-02), the comparison picker defaults to a dead end (A4-08), patient mode contradicts itself (A4-04/A4-05), and destructive actions have no confirmation. Workflow efficiency for the core tasks is good (1–3 interactions each); the comparison workflow could not be completed in this workstream (see §6).

## 1. Control-by-control audit

| Control | Result |
|---|---|
| Header: Import files / Import folder | Work (file picker; 5-file import 184–310 ms). In patient mode disabled with title reason (correct per modes §6b). |
| Header: Close study / Close all | Disabled pre-import; enabled with a study. No confirmation (see §4). |
| Layout buttons (5) | Work; 1×1/1×2/2×1/2×2/2×3 produce 1/2/2/4/6 slots (probe 2). Active state correct. |
| Stack / MPR toggle | Works; MPR disabled pre-import with reason; MPR opens in ~1 s headless. Back to stack view works (probe 3 reached it; return verified in probe 1 screenshot flow). |
| Protocol select | Works (CT study → "CT — Axial + MPR (2x2)"); unconditional "session override" note (A4-01). |
| WW/WL, Zoom, Pan | Activate (active class toggles); WW/WL drag is the Cornerstone tool (not exercised by drag headless — see §6). |
| Measure / Angle / Ellipse ROI / Rect ROI / Point / Text | All activate; hint text in the readout updates per tool ("Click two points…", "Angle: click the vertex first…", "Text: click, then type…"). A drawn 50.0 mm measurement is evidenced in the supplied final-look screenshots (inspected), not re-drawn by this workstream. |
| Rotate ±90°, Flip H/V, Invert | Momentary actions; Invert toggles active (screenshot 08 shows the inverted image after the click-through). No persistent state for rotate/flip (correct — they are actions, not modes). |
| Cine play/pause + fps select | Button toggles; playback timing not measured headless (see §6). |
| Clear measures | Enabled with a study; clears the active viewport's measurements. No confirmation (see §4). |
| WW/WL number inputs | Work (values drive the viewport; Lung preset set them to 1500/−600). |
| Window preset select | Works; always displays "Preset…" (`value=""` pattern) — the applied preset is visible only in the WW/WL inputs, not in the select itself. |
| Frame slider + frame-number input | Work (frame 1→3 by typing 3 in probe 1). |
| Study Prev/Next + `[`/`]` | Work, but reset the frame to 1 on a single-study wrap (A4-03). |
| Series item click | Selects the series into the active slot (probe 1: Slice 1/5 after import auto-select). |
| Compare picker + Compare button | Picker renders; defaults Current=Prior (A4-08); opening the comparison view was **not completed** (see §6). |
| Measurement panel: list/jump/edit/delete/Undo/Redo/bookmark/Export/Import/Clear | Render and are wired (source + prior harness evidence 33/33 C-check); edit/delete/Undo/Redo were not re-exercised by this workstream. |
| Segmentation panel buttons | Render (Threshold segment, Region grow from centre seed, New empty segment, Brush add/erase); execution not re-run here (E-check 34/34 covers it). |
| Registration panel | Renders (source/target selects, Add landmark pair, Compute transform, Fusion); execution not re-run here. |
| Export panel: Download PNG | Renders with derivation metadata + NON-DIAGNOSTIC label; the download click was not executed here. |
| DICOMweb: Test connection | Works: with no base URL it answers "Enter a DICOMweb base URL first." (screenshot 17, ~3 s including waits). With the mock server the QIDO path is covered by the C-check, not re-run here. |
| Audit log: Refresh / Export JSON / Clear log | Render; Clear log has no confirmation and no tooltip (A4-13, §4). |
| Key image (star) | Renders in the readout; bookmark flow covered by the C-check. |

**Nonfunctional / misleading controls found: none dead.** Misleading (not dead): Compare default state (A4-08), "session override" note (A4-01), preset select display (always "Preset…"), patient Measure button + readout hint (A4-04). Duplicate: patient slice controls ×3 (A4-05).

## 2. Mouse behaviour

- Left click: tool activation, series selection, panel buttons — all predictable; no stuck-cursor state observed in the click-through (each tool click cleanly replaced the active tool; only one tool is active at a time — verified in the toolbar_clicks log: exactly one measurement/view tool active after each click).
- Right click: **no application context menu** (A4-07); right-click produced no app menu in probe 1 (screenshot 15). No `onContextMenu` handler exists in src. Whether the native browser menu appears was not recorded — the app does not suppress it (no preventDefault on contextmenu in src).
- Middle click: not exercised (no handler in src; no finding claimed).
- Wheel: stack scroll is the Cornerstone default (not exercised headless — see §6); MPR hint documents wheel scrolling through reformatted planes.
- Double-click: no double-click handler in src; no behaviour claimed.
- Drag: drag-drop series assignment to slots is implemented (`handleDropSeries`, slot highlight) but **not exercised headless** (see §6). WW/WL, zoom, pan, ROI drag are Cornerstone tools; drag interaction was not driven in this workstream.
- Modifiers: `[`/`]` ignore input/select/textarea targets and meta/ctrl/alt (source, App.tsx:2705-2723) — correct; no unintended browser actions observed from the toolbar click-through or keyboard probe (no navigation, no browser find, no tab switching).
- Tool activation/cancellation: clicking another tool replaces the active one; there is no explicit Esc-cancel observed in src (no Escape handler found) — pressing Esc during a two-click measurement was not tested; record as a gap in §6, not a finding.
- Simultaneous tools: none observed (single `activeTool` state).
- Wrong-viewport interactions: viewport focus follows click (active slot + "active" tag); tool actions target the active viewport only (source: `activeSlot`); no cross-viewport misapplication observed.

## 3. Workflow efficiency (measured, headless, 1400×900)

| Task | Interactions | Time (headless) | Errors / obstacles |
|---|---|---|---|
| Open study (5 local files) | 1 (file picker) | 184–310 ms to "Slice 1 / 5" | None |
| Find series | 1 click (series item) | <1 s | None; no search box (single-series phantom) |
| Apply lung window | 1 (preset select) | ~0.2 s (probe 2 select; verified WW 1500/WL −600 in screenshot 17) | Preset select never shows the applied preset (always "Preset…") |
| Measure distance | 3 (activate + 2 clicks) | Not timed here; 50.0 mm evidenced in final-look screenshots | None |
| Open MPR | 1 click | ~1 s to MPR panes | MPR disabled until ≥2 slices (correct, with reason) |
| Navigate to a slice | 1 (slider / number / `[`/`]`) | <1 s | `[`/`]` resets frame on single-study wrap (A4-03) |
| Compare with prior | — | — | **Not completed** (probe blocked; §6) |
| Save measurements | 0 (automatic debounced persistence) | — | None observed |
| Export PNG | 1 click (Download PNG) | — | Click not executed here |

No workflow exceeded 3 interactions for the tasks that could be completed. The longest path is measurement (3) — appropriate. No excessive steps, no dead ends except the comparison-picker default (A4-08) and the single-study `[`/`]` reset (A4-03).

## 4. Destructive actions & error recovery

- Destructive actions with **no confirmation**: Clear measures, Delete measurement, Delete-all, Clear saved data, Clear log, Close study, Close all. Measurements have Undo/Redo (capped at 50) as the recovery path; Clear log and Clear saved data have no undo observed. The danger colour distinguishes them, but a single misclick clears the audit log view or saved data.
- Error recovery is otherwise good: MPR refusal names the code and leaves the stack unchanged; import warnings name the problem (though under the wrong header — V3-01); DICOMweb refusal is explicit; comparison refusal is explicit (per prior evidence); launch errors show a banner with code.
- Missing feedback: none found among exercised controls (every exercised button produced a visible state change or message). The preset select is the one silent control (it never displays the applied preset).

## 5. Loading / feedback states

- Import: near-instant headless; no spinner observed (acceptable at this speed; a slow PACS load would need one — not verified).
- MPR: `.mpr-loading` text style exists; not observed firing headless.
- DICOMweb search: status line updates ("Enter a DICOMweb base URL first.").
- No wrong loading indicators were observed (no spinner shown for instant actions, no missing indicator for the ~1 s MPR open — the MPR panes simply appear).

## 6. Not verified (and why)

- Comparison view open + linked scroll/window (probe 3 hung at the comparison-pair import; probe 3b queued on the shared headless lock behind W5/W2/W6; probe 3c never launched).
- 3D drag-rotate, segmentation/registration execution, PNG export download, cine playback timing, drag-drop series assignment, wheel scroll, middle/double-click, Esc-cancel of an in-progress measurement, keyboard focus order / focus-visible appearance.
- All of the above are covered for *correctness* by other workstreams' harnesses (C/D/E/F/modes checks); this workstream's gap is only in *interaction-level* observation of them.
