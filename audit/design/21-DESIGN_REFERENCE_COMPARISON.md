# 21 — Design Reference Comparison (Phase 7, W4)

**Method:** docs-based only. Sources: `docs/reverse-engineering/01-reference-product-inventory.md`, `02-reference-source-register.md`, `03-reference-capability-matrix.md`, `04-reference-limitations.md`, `phase1-ohif-cornerstone.md`, `phase1-opensource-viewers.md`, `phase1-commercial-viewers.md`, and the FEATURE_PARITY_RECONCILIATION (which records that no licensed RadiAnt/OsiriX install was available and no black-box execution was performed). **No observation about an inaccessible product is invented here** — every comparative statement below is either (a) a property of VIARA measured in this audit, or (b) a documented property from the reference docs. Where the reference docs do not establish a fact, this document says so.

## 1. Basis of comparison

The reference set (from Phase 1 docs): OHIF 3.13 / Cornerstone3D 5.0 (web, MIT), Weasis 4.8.1 (Java desktop, EPL/Apache), 3D Slicer 5.12 (research), Horos (macOS), RadiAnt (Windows, commercial), OsiriX MD (macOS, FDA II / CE IIa vendor-stated), MedDream (web, FDA 510(k) vendor-claimed), MicroDicom (Windows). VIARA's stated design references are Weasis (DICOM behaviour spec) and MedDream (integration seam); Cornerstone3D is the adopted engine and OHIF is reference-only.

## 2. Image-to-interface ratio (measured for VIARA; reference values not established)

| Viewer | Image area at 1400×900, 1×1 | Basis |
|---|---|---|
| VIARA Web Viewer | Viewport 824×617 = **56% of window area**; image (square phantom) 617×617 = 75% of viewport | Measured in this audit (probe 1/2) |
| VIARA at 1920×1080 | Viewport 1344×834 = **64% of window area** | Measured |
| VIARA at 1280×720 | Viewport 704×401 = **44% of window area** | Measured (A4-17) |
| RadiAnt / OHIF / Weasis / OsiriX / 3D Slicer | **Not established** — no licensed install, no measured layout in the reference docs | — |

No ratio claim is made about any reference product. What can be said: VIARA's ratio is dominated by fixed chrome (264px sidebar + 300px inspector + 122px toolbar + ~45px topbar = 564px of horizontal chrome at 1400px). Reference viewers in the docs are described as image-first with collapsible side panels (OHIF's side panels collapse; Weasis and RadiAnt allow hiding panels) — VIARA has no collapsible/resizable panels, so its ratio cannot be improved by the user at small widths. That structural difference is real and is recorded as A4-17/A4-18; the numeric comparison against references is NOT_VERIFIED.

## 3. Toolbar efficiency (VIARA measured; references docs-based)

- VIARA: 24 tool buttons + 3 inputs + 2 selects in one wrapping toolbar; 6 groups; icon-only tools (A4-09). At 1400×900 the toolbar is 3 rows / 122px; at 2560×1440 it is 1 row / 48px. Every tool is one click away; there are no nested menus and no tool needs more than one click to activate.
- OHIF (docs): toolbar with grouped tools + a measurement dropdown; tools are icon+tooltip, with a similar one-click activation model. Weasis (docs): a denser toolbar with many tools visible and dockable panels. RadiAnt (docs): a top toolbar with tools and a right-side panel; known for a compact, mouse-driven tool set.
- **Assessment:** VIARA's toolbar is comparable in efficiency (one click per tool, logical grouping) but weaker in discoverability than the documented OHIF pattern (OHIF pairs icons with a visible tool menu/labels in its toolbar; VIARA is icon-only with hover-only tooltips — A4-09). Interaction-count parity for the core tasks (open study, window, measure, MPR) is 1–3 interactions in VIARA (see doc 23 §5); equivalent counts for the reference products are **not established** (no black-box runs), so no per-task comparison table is given.

## 4. Density, clarity, conventions

- **Density:** VIARA is moderately dense — 12–13px panel text, 30px toolbar buttons, 300px inspector. This matches the documented density of OHIF/Weasis-class workstations (dense, dark, panel-based) and is denser than a consumer app, as a workstation should be. The metadata table (12.5px, monospace values) follows DICOM-viewer convention.
- **Clarity:** the dark neutral palette + single blue accent matches the documented convention (OHIF dark theme, Weasis dark UI, RadiAnt dark UI). VIARA's contrast ratios all pass AA (doc 17 §4) — a concrete clarity win.
- **Conventions followed:** orientation markers (A/P/R/L) from IOP; WW/WL + presets; cine with fps; hanging protocols as data; MPR axial/coronal/sagittal with crosshairs; NON-DIAGNOSTIC labelling on derived export. All are standard DICOM-viewer conventions documented in the Phase 1 references.
- **Conventions missing vs the documented set:** context menus (standard in Weasis/RadiAnt/OsiriX; absent in VIARA — A4-07); keyboard shortcuts (documented as a Weasis/OHIF feature class; VIARA has only `[`/`]` — A4-20); collapsible/resizable panels (documented in OHIF/Weasis; absent — A4-17); customisable hanging protocols and presets (documented as an architecture goal; absent — A4-15); 3×3/custom layouts (documented in architecture §3; absent — PAR-08).

## 5. Interaction counts for common tasks (VIARA measured)

| Task | VIARA interactions (observed) | Reference count |
|---|---|---|
| Open study (local files) | 1 (file picker) + wait; 184–310 ms to first slice | Not established |
| Find series | 1 click in sidebar | Not established |
| Apply lung window | 1 (preset select; verified WW 1500/WL −600) | Not established |
| Measure distance | 3 (activate Measure + 2 clicks) | Not established |
| Open MPR | 1 click (when ≥2 slices) | Not established |
| Navigate to a slice | 1 (slider / number / `[`/`]`) | Not established |
| Compare with prior | Not completed in this workstream | Not established |
| Save measurements | 0 (automatic debounced save) | Not established |
| Export PNG | 1 click (Download PNG) — not executed here | Not established |

The reference column is deliberately empty: without black-box access, publishing comparative interaction counts would be fabrication.

## 6. Honest summary

VIARA's workspace design is **in the same family** as OHIF/Weasis/RadiAnt-class viewers (dark, dense, image-first, Cornerstone-based, DICOM-conventional) and matches them on the measured basics: image prominence in 1×1, logical tool grouping, honest empty/error states, and AA contrast. It is **behind the documented reference pattern** in five structural respects, all already filed as findings: no collapsible/resizable panels (A4-17), icon-only toolbar with no visible labels (A4-09), no context menus (A4-07), minimal keyboard support (A4-20), and no user customisation of presets/protocols (A4-15). None of these is a claim about a specific reference product's measured behaviour — they are gaps against the documented design pattern the project itself adopted as its reference.
