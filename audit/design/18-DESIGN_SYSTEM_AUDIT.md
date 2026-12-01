# 18 — Design System Audit (Phase 7, W4)

**Audited dist:** `index-DpX6Fojy.js` md5 `81e952c2…`. **Sources read:** `apps/viewer/src/index.css` (422 lines, the only stylesheet), `apps/viewer/src/components/*.tsx`, `apps/viewer/src/App.tsx`. No code changed.

## Verdict

There is a **partial design system, not a complete one**. The colour palette is properly tokenised (14 hex tokens, 129 `var(--…)` uses) and buttons/inputs/selects share base styles. But typography, spacing, radii, borders, elevation, z-index, and animation have **no semantic tokens** — values are hardcoded per rule (30× `font-size: 12px`, 13× `gap: 6px`, 11× `padding: 6px`, etc.), annotation/segment colours live outside the system entirely, and there is no documented component spec. Duplicated implementations exist (frame navigation ×3 in patient mode; two WW/WL paths). Severity: systemic P3 (A4-15, A4-19, plus the token gaps recorded below as system-level observations, not per-component findings).

## 1. Components — consistency table

| Component | Size / padding / radius / border / type | States observed |
|---|---|---|
| Buttons (base) | 13px, 6px 10px, 6px radius, 1px `--border`, `panel-2` bg, inline-flex, 6px gap, 120ms transitions | hover (accent border + raised bg), active (accent-dim fill, white), disabled (0.45 opacity), focus-visible (2px accent outline) — consistent everywhere |
| Toolbar buttons | min-height 30px, 4px 8px, icon 16px muted → text on hover → white when active | same states; momentary tools (rotate/flip/cine) show no persistent active state (correct) |
| Patient buttons | min-height 48px (large 56px), 10px 16px, 17–18px, 10px radius, accent icon | same states; large touch targets kept |
| Inputs / selects | 13px, 6px 8px, 6px radius, 1px `--border`, `panel-2` bg; focus 1px accent outline (note: inputs use `outline: 1px` on `:focus` while buttons use 2px on `:focus-visible` — inconsistent) | disabled (native), no error state styling for inputs (errors are shown as separate text) |
| Segmented controls | None — layout/view-mode are button groups with dividers (`.sep` 1px × 24px), not segmented controls | active = accent fill per button |
| Sliders | `accent-color: var(--accent)`; widths vary (140px frame, 110px MPR, 160px patient) | no custom track/thumb styling; native rendering |
| Toggles | None (checkboxes are native, unstyled, in comparison sync controls) | — |
| Tabs | None — inspector is one long scrolling column of sections | — |
| Menus / dropdowns | Native `<select>` everywhere (protocol, preset, compare, registration series) | no custom menu component; no context menu (A4-07) |
| Dialogs | None | — |
| Tooltips | Native `title` attributes | 6 buttons lack them (A4-13) |
| Side panels | Sidebar 264px, inspector 300px, `panel` bg, 10px padding, h2 12px/650/uppercase/0.07em | not resizable/collapsible |
| Splitters | None | — |
| Thumbnails | 48×48, 4px radius, black bg, "no-thumb" 10px fallback text | selected = accent border + soft fill |
| Status indicators | Text + colour (`.status.ok/error/loading`, `.for-ok/.for-warn`, badges `.mp-cal/.mp-uncal`) | colour + text (good — not colour-only) |
| Notifications | Inline banners (`.import-errors`, `.mpr-refusal`, `.patient-refusal`, `.launch-status`) | red border (error), amber border (warning); no auto-dismiss, no toast |
| Loading indicators | None observed (no spinner/skeleton in the shell) | MPR has a `.mpr-loading` text style (not observed firing headless) |
| Viewport overlays | Orientation markers 13px/600 + text-shadow; status strip (rgba black 0.65, 12px); measure overlay SVG (hardcoded colours — A4-19) | overlays are `pointer-events: none` except the canvas |

**Assessment:** the base button/input/select system is consistent and professional. The gaps are: no tabs (the inspector is a 1000px+ scroll — Measurement → Segmentation → Registration → Export → DICOMweb → Audit in one column, which buries the audit log, A4-14); no splitters; no toggles/dialogs/toast; native selects used for everything (acceptable, but the preset select's always-`"Preset…"` display is a consequence of the `value=""` pattern — see doc 23 §3).

## 2. Design tokens

| Token class | Centralised? | Evidence |
|---|---|---|
| Colours (surfaces/text/accent/danger/warn/ok) | **Yes** — 14 hex vars in `:root`, 129 `var(--` uses; only the annotation/segment colours escape (A4-19) | `index.css:4-25` |
| Radii | **Partial** — `--radius: 8px`, `--radius-sm: 6px` exist but 4px/6px/8px/999px are also hardcoded per rule (8× `border-radius: 6px`, 5× `4px`, 4× `999px`) | grep counts |
| Typography | **No** — no `--font-size-*` / `--line-height` / `--font-weight` tokens; 10px–22px hardcoded (30× 12px, 12× 12.5px, 10× 13px); weights 400/600/650/700 inline | `index.css` |
| Spacing | **No** — no spacing scale; gaps/paddings hardcoded (13× gap 6px, 9× gap 10px, 11× padding 6px, 5× padding 8px, 4× padding 10px…) | `index.css` |
| Dimensions | **No** — sidebar 264px, inspector 300px, toolbar input widths (76/60/64/140/110/160px), patient viewport 420px/320px all hardcoded | `index.css` |
| Borders | **Partial** — `--border`, `--border-soft` exist; widths (1px/2px) and the viewport active border (2px accent) hardcoded | `index.css` |
| States | **Partial** — hover/active/disabled/focus-visible defined once for buttons; input focus uses a different outline (1px vs 2px); no error/disabled tokens for inputs | `index.css:56-66` |
| Elevation | **Minimal** — one `--shadow: 0 1px 2px rgba(0,0,0,0.4)`; topbar + active buttons only; no elevation scale (no dialogs/menus to elevate) | `index.css` |
| z-index | **No scale** — only `z-index: 3` in two places (orientation markers, viewport status); no `--z-*` tokens; works only because the stacking context is flat | `index.css:200,207` |
| Animation | **Minimal** — one 120ms ease transition set for buttons; no animation tokens; no loading transitions | `index.css:53` |
| Focus | Defined (2px accent, offset 2px) for buttons/inputs/selects via `:focus-visible`; inputs additionally use 1px on `:focus` — the two rules overlap inconsistently | `index.css:62-66, 84` |

**Hardcoded values that should be tokens:** annotation colours (`#00e5ff`, `#ffd166`, `#3fb950`, `#ff7b72` in `Viewport.tsx:1179-1233`), segment palette (`#ff7b72`, `#3fb950`, `#00e5ff`, `#ffd166`, `#d2a8ff`, `#ff9e64` in `SegmentationPanel.tsx:28-33`), overlay font sizes (`fontSize={13}` ×5 in `Viewport.tsx`), the dead `linear-gradient(var(--panel), var(--panel))` on `.topbar`.

## 3. Duplicated implementations

| Duplication | Locations | Impact |
|---|---|---|
| Frame/slice navigation ×3 in patient mode | Previous/Next buttons + in-viewport framebar slider + full-width "Image number" slider (`PatientView.tsx:448`) | A4-05 — three controls, one unlabelled |
| WW/WL control ×3 | Toolbar number inputs + preset select; MPR per-pane WW/WL inputs; patient VOI sliders | Acceptable (different workspaces), but values are separate state per pane with no shared control component |
| Measurement list vs key-image list | `MeasurementPanel.tsx` (measurements + key images + saved data in one component, three h2 sections) | Acceptable; the component is coherent |
| Inline `style={{}}` | 6 sites (`AuditLog`, `ComparisonView`, `DicomWebSettings`, `MprView`, `SegmentationPanel`, `App`) | Minor — small one-off styles, not a parallel system |
| Two frame readouts | Viewport status strip ("Slice 3 / 5 · WW 400 / WL 40") + framebar ("Frame 3 / 5") | Redundant but harmless; both update together |

No duplicated button/input/select implementations were found — the base styles are shared. No second icon set exists (single `Icon.tsx`, 50 names).

## 4. What is missing from the system (vs a shipping workstation DS)

Tabs or an accordion for the inspector (it is a single scroll of six sections); resizable/collapsible panels and splitters; a dialog/modal primitive (confirmations are inline or absent); a toast/notification primitive; a settings/preferences surface (A4-15); a documented token/component spec (the only documentation is code comments in `index.css`/`Icon.tsx`); a z-index/elevation scale (currently unnecessary but unscalable); a focus-visible verification (CSS exists, browser observation pending — doc 24 §5).
