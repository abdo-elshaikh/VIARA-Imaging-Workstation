# 17 — Visual Design Audit (Phase 7, W4)

**Audited dist:** `index-DpX6Fojy.js` md5 `81e952c2…` (verified unchanged before/after). **Method:** headless Chromium probes + visual inspection of `artifacts/audit/screenshots/before/*.png` and the supplied `artifacts/validation/final-look-{web,desktop,patient}.png`; source read of `apps/viewer/src/index.css` (422 lines), `components/Icon.tsx` (435 lines), `components/Toolbar.tsx`, `components/PatientView.tsx`, `components/MprView.tsx`. Synthetic data only.

## Verdict

The viewer looks like a coherent, professional dark radiology workstation at first glance: one dark palette, consistent panels, restrained blue accent, honest empty states, and a clean header. It is **not yet at the polish level of a shipping clinical product**: the toolbar is icon-only with no visible labels, the topbar status hint truncates at two supported widths, the MPR header truncates the series name, patient mode carries a contradictory measurement hint, and a permanent false "session override" warning sits in the toolbar. None of these is functionally blocking; together they are the difference between "solid prototype UI" and "professional product UI". Detail findings: A4-01, A4-02, A4-04, A4-06, A4-09, A4-10, A4-11, A4-12, A4-17, A4-18, A4-19, A4-21 (see `audit/findings/w4.csv`).

## 1. Visual hierarchy

**What works.** Image prominence is correct in 1×1: the viewport is the largest region (824×617 at 1400×900), the image fills its height exactly, chrome is dark and quiet, and the active viewport is unmistakable (2px accent border + "active" pill). Patient identity is visible in the study card and metadata (Patient ID `VIARA-PHANTOM-001`, name `Phantom^Test`) and in the slot label (series name). The "MVP — NOT FOR DIAGNOSTIC USE" badge is always visible. Information density is appropriate for a workstation: the metadata table and panels are dense but legible.

**What does not.**
- The toolbar competes with the image at small widths: at 1280×720 it is 158px tall (3 rows, 22% of viewport height) and the image area drops to 704×401 (A4-17).
- The permanent amber "session override" note (A4-01) gives a warning-coloured element to a non-state, flattening the hierarchy of real warnings (import errors, refusals, NON-DIAGNOSTIC label).
- In MPR mode the toolbar still shows measurement tools as active (A4-02), so the "active tool" signal lies about what can be done.
- In 2×2/2×3 the viewports shrink to 408×255 / 269×250 (A4-18) with no minimum-size signal; the hierarchy inverts (chrome dominates image).

## 2. Layout / workspace architecture

- Grid: `264px 1fr 300px`, fixed side panels at every width (no breakpoints, no collapsing). No horizontal overflow at 1280–2560px (verified). No splitters: panels are not resizable or collapsible — a user cannot widen the viewport by narrowing the inspector, which is the standard workstation escape valve for small screens.
- Toolbar wraps (flex-wrap) into 1 row at 2560px, 2 rows at 1920px, 3 rows at 1400/1366/1280px. Wrapping is clean (groups wrap internally) except the MPR pane control row, where WL drops to a second row (A4-11).
- Viewport proportions: the square phantom fills height exactly in 1×1 (617×617 in 824×617); utilisation is geometry-driven (75% of viewport area), not a defect — the earlier impression of a "tiny image" in the final-look screenshots is the phantom itself (mostly −1024 HU background with small markers), confirmed by marker analysis (scale 2.41 px/image-px).
- Status bar: there is no dedicated status bar; status lives in the topbar hint (truncates — V4-01, A4-10) and the viewport status strip (good) plus the cache line in the sidebar.
- Modals: none exist (see inventory); confirmations and errors are inline banners — consistent, but destructive actions (Clear log, Clear saved data) have no confirmation step (see doc 23).
- Scroll behaviour: sidebar and inspector scroll independently; the centre column never scrolls. Dialog centring: N/A (no dialogs). Minimum window size: none declared or enforced; 1280×720 is the practical floor and is already cramped (A4-17).

## 3. Typography

- Family: system stack (`system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif`); no webfont, so rendering is offline-safe and consistent. Metadata values use `ui-monospace, monospace` — good for UIDs/numbers.
- Sizes (from `index.css`): base 14px; body/buttons 13px; section headings 12px/650/0.07em uppercase; metadata 12.5px (values 12px); viewport status/readout 12–13px (value bold); orientation markers 13px/600 with text-shadow; patient mode 17–18px with 48–56px targets. Smallest text: 10–10.5px badges ("no-thumb", `.mp-badge` 10.5px) — legible at 1× but near the floor for clinical text; nothing essential is set below 11px except badges.
- Numeric alignment: WW/WL and frame numbers are plain left-aligned inputs; no tabular figures (system stack, no `font-variant-numeric`). Measurement values are bold in the readout; ROI stats use the same 12.5px panel text. No excessive headings: one h1 (app title) + h2 section heads; hierarchy is flat and correct.
- Readability: patient/study/metadata/measurement text is readable at all tested sizes. Defects are truncation, not size: topbar hint (V4-01, A4-10), MPR series name (A4-06), patient preset (V4-02), series description wraps mid-word in the sidebar card (by design, `overflow-wrap:anywhere`).
- RTL: patient shell is `dir="rtl"`; technical identifiers carry `.ltr` (UIDs, numbers) — verified in source and screenshots (frame counts and WW/WL numbers render LTR inside RTL).

## 4. Colour system

- Palette (all in `:root`, 14 hex tokens + rgba soft variants): bg `#0b0d10`, bg-deep `#08090c`, panel `#14171c`, panel-2 `#1a1e24`, panel-raised `#20252d`, border `#2a2f37`, border-soft `#22272e`, text `#e6e9ee`, muted `#9aa3af`, muted-2 `#7d8590`, accent `#2f81f7`, accent-dim `#1f6feb`, danger `#f85149`, warn `#d29922`, ok `#3fb950`.
- Contrast (computed from the token values, WCAG): text/bg 15.99, muted/bg 7.63, muted-2/panel 4.82, text/panel 14.76, accent/bg 5.19, white/accent-dim 4.63, warn/bg 7.71, danger/bg 5.80, ok/bg 7.66 — **all pass AA (≥4.5)**, including the smallest muted text. No contrast failure found.
- Consistency: one accent does active/selected/focus/link duty; danger is reserved for destructive/error, warn for warnings, ok for success/confirmation. The palette is a neutral dark clinical surface with a restrained single accent — consistent with VIARA identity (blue) and with RadiAnt/OHIF-class dark workstations.
- Decorative gradients: none, except a dead no-op `background: linear-gradient(var(--panel), var(--panel))` on `.topbar` — harmless but should be removed.
- Image-value safety: **no CSS `filter:` exists anywhere in `index.css` or components** (grep verified), so the UI cannot alter displayed pixel values via CSS; windowing is done by Cornerstone. The one `image-rendering: pixelated` is on the fusion-view canvas only (a deliberate choice for a pixelated fusion preview).
- Colour never the sole indicator: mostly true (active viewport also has the "active" tag; selected study also has border + background; errors also have text). **Exception (A4-19):** in the viewport, measurement kind is encoded only by hue (distance `#00e5ff`, angle `#ffd166`, ROI `#3fb950`, point `#ff7b72`); the kind label lives only in the readout strip below. Segment colours are also hue-only in the overlay (the segment list names them, but the overlay itself does not).
- States: hover raises surface + accent border; active is accent-dim fill + white text/icon; disabled is 0.45 opacity; focus-visible is a 2px accent outline (CSS present; visual observation of focus was **not completed** — see doc 24 §5).

## 5. Iconography — the 45-icon claim is wrong

- `Icon.tsx` defines **50 names** in `IconName` (counted by regex; list: layout1x1, layout1x2, layout2x1, layout2x2, layout2x3, stack, cube, contrast, zoom, move, ruler, angle, ellipse, rect, pin, text, rotateCcw, rotateCw, flipH, flipV, invert, play, pause, close, closeAll, upload, folderUpload, monitor, compare, arrowLeft, star, starFilled, download, undo, redo, trash, pencil, sliders, target, plusSquare, brush, eraser, pinPlus, swap, layers, doc, chevronLeft, chevronRight, sun, refresh) — **49 distinct glyphs** (star/starFilled share one path). The design-refresh evidence note and handover claim "45 icons" (A4-21).
- Style is consistent: 24×24 viewBox, stroke `currentColor`, 1.8px, round caps/joins, fill none except solid markers (layout cells, play, pause, starFilled). Rendered size 16px (18–20px in patient mode). Icons render in all screenshots; no blurry or broken glyphs observed.
- Semantic correctness: most are clear (ruler, angle, ellipse, rect, pin, zoom, contrast half-circle, cube for MPR/3D, sun for brightness, target for region grow). **Ambiguous (A4-12):** Compare (two stroked rectangles) vs layout 1×2 (two filled rectangles) — near-identical at 16px; Brush is drawn as a paint roller, not a brush; Compute-transform ("swap") is generic vertical arrows; Close-all (two small X's) is cryptic without its tooltip.
- States: icon colour follows button state (muted → text on hover → white when active) — good. All icons are `aria-hidden`; buttons keep accessible names — good. No emoji, no external assets — good.

## 6. Visual detail / polish at actual display size

Verified clean: no overlapping text, no 1-px misalignment in the header/toolbar/panels at 1400×900; slot label single-line fix holds (no wrap shift); focus outlines defined; dropdowns not clipped by ancestors (they are native `<select>`); loading transitions: none (no spinners).
Defects found (all reproduced, see w4.csv): topbar hint truncation (V4-01 desktop 1400, A4-10 web 1280); patient preset truncation (V4-02); MPR series name truncation (A4-06); MPR WL wrap (A4-11); raw ISO timestamp wrap (A4-16); six missing tooltips (A4-13). The toolbar is 3 rows at 1400×900 as claimed (122px; 2 button rows + WW/WL row) — the "3 rows" claim is CONFIRMED, and at 2560px it collapses to 1 row (48px).

## 7. Clinical workspace design

- Tool reachability: all tools are one click away in a single toolbar; grouping is logical (layout / view mode / protocol / view / measure / transform / cine). Advanced tools (segmentation, registration, comparison, MPR) live in the inspector/sidebar, not the toolbar — the toolbar is not overwhelmed. Good.
- Active viewport is obvious; study/patient context is visible (study card + metadata + slot label). Measurements are readable (bold readout + overlay label). Thumbnails are meaningful (real 48×48 renders). Overlays do not obstruct anatomy (markers at edges, status strip at bottom).
- Unavailable tools are correctly disabled with reasons (MPR pre-import; tools pre-import; patient refusals in code). Destructive actions are distinguished by danger colour (Delete/Clear log/Clear saved data) but have no confirmation (see doc 23).
- Layout changes are predictable (layout buttons apply immediately; protocol picker changes layout + view mode with the "session override" note — whose unconditional display is A4-01).
- No business dashboards or decorations inside the workspace. The only non-clinical chrome is the MVP badge (required) and the mode pill (required).
- Customisation: none (A4-15) — no saved layouts, no panel resizing/collapsing, no user presets.

## 8. Prior findings in this scope — re-checked

| ID | Verdict | Evidence |
|---|---|---|
| V4-01 desktop hint ellipsised | **STILL FAILING** | probe: trunc true (sw 178 / cw 174) at 1400; screenshot 12 |
| V4-02 patient preset truncated | **STILL FAILING** | screenshot 13: "…Preset / إعداد جاهز…" clipped at both ends |
| Design-refresh: 45 icons render | **CONFIRMED** (count corrected to 50 names / 49 glyphs — A4-21) | screenshots 03/06/08/13; 35 SVGs in empty DOM |
| Design-refresh: toolbar fits in 3 rows | **CONFIRMED** at 1400 (122px) | probe geometry |
| Design-refresh: no clipped text | **PARTIAL** | V4-01, V4-02, A4-06, A4-10, A4-16 remain |
