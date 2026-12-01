# 24 — Responsiveness / DPI / Localisation Report (Phase 9, W4)

**Audited dist:** `index-DpX6Fojy.js` md5 `81e952c2…`. **Method:** headless Chromium viewports + `deviceScaleFactor`, DOM geometry measurements, screenshot inspection, source read (`PatientView.tsx`, `index.css`, `modes.md` §5). Synthetic data only.

## 1. Responsiveness — measured matrix

| Viewport | Toolbar | Viewport (1×1) | Hint truncated? | Horiz. overflow? | Verdict |
|---|---|---|---|---|---|
| 1280×720 | 158px, 3 rows | 704×401 | **Yes** (A4-10) | No | Usable but cramped (A4-17) |
| 1366×768 | 121px, 3 rows | 790×486 | No | No | OK |
| 1400×900 | 122px, 3 rows | 824×617 | No (web); **Yes desktop** (V4-01) | No | OK (web) |
| 1920×1080 | 85px, 2 rows | 1344×834 | No | No | Good |
| 2560×1440 | 48px, 1 row | 1984×1231 | No | No | Good |
| 3840×2160 | **Not verified** — see §5 | — | — | — | — |
| Ultrawide 2560×1080 | **Not verified** — see §5 | — | — | — | — |
| 1024×768 | **Not verified** — see §5 | — | — | — | — |

- No clipped essential controls, no overlapping panels, no broken toolbars, no inaccessible menus, and no unintended horizontal scrolling at any verified width. Dialogs: none exist. Canvas sizing is correct at every verified width (viewport element = canvas box in all probes).
- Resized/maximised/full-screen windows: the layout is a fluid flex/grid shell (`height: 100%`, `grid-template-columns: 264px 1fr 300px`); it reflows on resize (verified across the five widths above). Window resize *within* a session (drag-resize) was not exercised; the refit-on-resize path (`resetCameraForResize`) is covered by the Milestone E evidence and the resize behaviour is therefore not claimed here.
- Monitor transitions / persisted window positions: N/A in the browser (no window-position persistence in web mode); the Electron shell's window state is W6's scope.
- Multi-viewport at small widths: 2×2 cells are 408×255 at 1400×900 and proportionally smaller at 1280×720 (A4-18); there is no minimum viewport size and no warning.
- Mobile: **the desktop diagnostic workspace is not forced into a mobile layout** (correct per the task) — no mobile viewport was tested and no mobile layout is claimed; the patient view is the only small-screen-adjacent surface (large touch targets, 48–56px) and it is a simplified viewer, not the diagnostic workspace.

## 2. DPI / OS scaling (deviceScaleFactor)

| DSF at 1920×1080 | Canvas backing width (CSS 1344px) | Overflow? | Viewport height |
|---|---|---|---|
| 1.25 | 1680 device-px (1344 × 1.25 exact) | No | 834px |
| 1.5 | 2016 device-px (exact) | No | 834px |
| 2.0 | 2688 device-px (exact) | No | 834px |

Canvas backing scales exactly with `devicePixelRatio` (Cornerstone handles DPR); no blurriness or mis-sized canvas observed. Pointer coordinates and measurement geometry at non-100% scaling were **not** re-verified in this workstream (the geometry harnesses run at DSF 1; the DPR probe measured sizing only). OS scaling 100/125/150/175/200% maps to DSF 1.0/1.25/1.5/1.75/2.0 — **1.75 was not tested** (1.25/1.5/2.0 were). No DPR handling defect was found.

## 3. Localisation — Arabic + English (Patient Viewer bilingual)

- Patient shell is `dir="rtl"` (verified: `document.querySelector('[dir]')` → `rtl` in probe 1). Bilingual labels throughout (e.g. "Previous / السابق", "Brightness / السطوع", "Key images (0) / الصور الرئيسية", "Report / التقرير"). No translation placeholders, no broken strings, no unintended mixed-language text in the patient view.
- LTR technical identifiers are isolated: frame counts, WW/WL numbers, and UIDs render LTR (`.ltr` class) inside the RTL shell — verified in screenshots 13 and source.
- Numerical formatting: numbers render in Western digits (e.g. "Image 3 of 5 / الصورة 3 من 5", "WW 1500 / WL −600") — consistent, no locale-dependent digit confusion.
- Anatomical orientation is unaffected by interface direction: orientation markers (A/P/R/L) are computed from IOP in patient space, not from CSS direction; in the RTL patient screenshot the markers read A (top), R (left), L (right), P (bottom) exactly as in the LTR web view. RTL mirroring affects only the chrome (button order, chevron direction — the design note records RTL-correct chevrons for Next/Previous, and screenshot 13 confirms: Next points left, Previous points right).
- The rest of the app is English-only (header Arabic subtitle + patient bilingual labels only; no i18n system — modes.md §5, PAR-08). This is a documented scope gap, not a localisation defect in the patient view.

## 4. Supported viewing modes (stated plainly)

- **Desktop (web/desktop modes):** full diagnostic-adjacent workspace; supported widths 1280–2560 verified, 3840 unverified.
- **Patient mode:** simplified read-only viewer, bilingual, large touch targets; works at 1400×900 verified. It is not a mobile layout of the diagnostic workspace — it is a separate shell.
- **Tablet/mobile:** no mode is claimed for phones; no mobile layout was tested. The patient view's large targets would plausibly work on a tablet, but that is **not verified** and is not claimed.

## 5. Not verified (and why)

- 3840×2160, ultrawide 2560×1080, 1024×768: probe 3 (which included them) hung after the DICOMweb-search step and was killed; probe 3b queued on the shared headless lock behind W5/W2/W6 and was killed while waiting; probe 3c was written but never launched. The 3840 run is additionally slow under SwiftShader (8.3 MP software rendering).
- DSF 1.75; pointer-coordinate / measurement-geometry accuracy at DSF ≠ 1; in-session window drag-resize; keyboard focus order and the visual appearance of `:focus-visible` outlines (CSS defines a 2px accent outline — not observed in a browser); monitor transitions; native Electron window scaling.
- Prior findings re-checked in this scope: **V4-01 STILL FAILING** (desktop hint, 1400), **V4-02 STILL FAILING** (patient preset, 1400), **PERF-002 CONFIRMED-FIXED** (entry timing: `firstPaintMs=168` < `moduleInitMs=391`, `timeToFirstPaintMs` correctly omitted, `timeToMountMs=585 ms`; plain load publishes nothing — gated behind `?debug=` per AUD-18, by design).
