# 04 — Reference Product Comparison (W1, exhaustive audit)

**Auditor:** Independent (did NOT build this code). **Date:** 2026-12-01.
**Sources:** `docs/reverse-engineering/01-reference-product-inventory.md`, `02-reference-source-register.md`, `03-reference-capability-matrix.md`, `04-reference-limitations.md`, `phase1-ohif-cornerstone.md`, `phase1-opensource-viewers.md`, `phase1-commercial-viewers.md`, `17-system-architecture.md` + ADR-001…004, `18-viara-launch-contract.md`, and the code itself.

**Method limits (inherited from Phase 1, restated):** docs-based only. No reference application was installed, run, or decompiled by Phase 1 or by this workstream. No licensed RadiAnt / OsiriX install was available. No measurement, rendering, or performance claim about a reference product was tested. Vendor claims are vendor claims, not verified facts. **No parity percentage is computed** — the Master Prompt forbids reporting parity without a defined denominator and a documented feature inventory, and no full per-feature parity inventory exists (see §5).

## 1. Reference products and their role for VIARA

| # | Product | Version (as read) | Type / platform | Licence | Role for VIARA |
|---|---|---|---|---|---|
| 1 | OHIF Viewer | 3.13.0 (July 2026; Cornerstone 5.0); VIARA ships 3.12.6 | Open source, web (React SPA) | MIT | Reference engine host — NOT the host for the standalone viewer; Cornerstone underneath is the reuse target |
| 2 | Cornerstone3D | 5.x (5.0 paired with OHIF 3.13) | Open source, web (WebGL2) | MIT | **Adopted engine** (ADR-001): viewer uses Cornerstone3D 5.24.0 |
| 3 | VTK.js | v35 | Open source, web | BSD-3 | REFERENCE_ONLY; arrives transitively via Cornerstone; 3D only |
| 4 | Weasis | 4.8.1 (20 Nov 2026) | Open source, desktop (Java) | EPL-2.0 OR Apache-2.0 | Closest DICOM behavioural spec; ViewerHub gateway pattern VIARA already mirrors |
| 5 | Horos | 4.0.1 per one source / last release Apr 2024 per another — NOT_VERIFIED | Open source, macOS only | LGPL-3.0 | Reading-room UX reference; maintenance status NOT_VERIFIED |
| 6 | 3D Slicer | 5.12.x (Sep 2026) | Open source, desktop (C++/Python/Qt) | BSD-style | Algorithm backlog + module architecture; research use only |
| 7 | ITK-SNAP | 4.6.0 (24 Nov 2026) | Open source, desktop | GPL-3.0 | Segmentation UX reference; copyleft-blocked for closed code |
| 8 | MITK Workbench | Current version NOT_VERIFIED | Open source, desktop | BSD-3 | Plug-in architecture + DICOM SEG model |
| 9 | InVesalius | Licence conflict GPL-2.0 vs GPLv3 — unresolved | Open source, desktop (Python) | GPL (conflict) | 3D reconstruction scope / STL export |
| 10 | RadiAnt DICOM Viewer | Current; 1-yr plan 39 EUR/PC as stated officially | Commercial, Windows desktop | Commercial (terms unread) | Speed + workstation UX benchmark; regulatory status NOT_VERIFIED |
| 11 | OsiriX MD | Current; from $69.99/mo as stated | Commercial, macOS only | Commercial | Advanced reconstruction; FDA Class II + CE IIa vendor-stated (not independently verified) |
| 12 | MedDream | Current; price quote-only | Commercial, web (HTML5) + server | Commercial | Closest integration architecture (URL/API/Viewport seam); FDA 510(k) K222320 + CE IIb vendor-claimed |
| 13 | MicroDicom | Current | Commercial / free non-commercial, Windows desktop | Commercial | DICOM networking breadth (DIMSE + DICOMweb); explicitly no CE/FDA, not for clinical use |

**Not installed here:** none of the 13 products is installed in this VM. RadiAnt, OsiriX MD, Horos, Weasis, 3D Slicer, ITK-SNAP, MITK, InVesalius, MicroDicom, MedDream — all NOT_ACCESSIBLE for execution in this environment. OHIF itself is not installed here either; VIARA's OHIF 3.12.6 deployment exists only as code in `references/VIARA-RCMS/pacs/ohif/` (read, never run).

## 2. Capability comparison (from doc 03, restated with VIARA's actual state)

Legend: ● stated/verified in docs · ◐ partial / via engine or plug-in · ○ not stated on the pages read (does NOT mean the product lacks it) · — not applicable. VIARA column is this audit's own assessment of the audited dist.

| Capability | OHIF 3.13 | Cornerstone3D 5 | Weasis | 3D Slicer | RadiAnt | OsiriX MD | MedDream | MicroDicom | **VIARA viewer (audited dist)** |
|---|---|---|---|---|---|---|---|---|---|
| 2D stack viewing | ● | ● | ● | ● | ● | ● | ● | ● | ● IMPLEMENTED, headless-verified |
| Windowing / presets | ● | ● | ● | ● | ● | ● | ● | ● | ● IMPLEMENTED (5 presets + file WW/WL) |
| Measurements (distance, angle, ROI, HU) | ● | ● | ● | ● | ● | ● | ● | ● | ◐ IMPLEMENTED basic set; polyline/Cobb/freehand missing |
| MPR | ● | ● | ● | ● | ● | ● | ● | ● | ◐ axial/coronal/sagittal only; no oblique; no MPR measurements |
| MIP / MinIP | ● | ◐ | ● | ● | ● | ● | ● | ◐ | ● MIP/MinIP/AvgIP + slab (AvgIP −40.5 HU verified) |
| 3D volume rendering | ● | ● | ● | ● | ● | ● | ● | ● | ◐ basic 3D, 4 presets; drag-rotate untested; no GPU validation |
| Segmentation | ● | ◐ | ● | ● | ◐ | ● | ● | ○ | ◐ threshold/region-grow/brush only; no SEG export |
| Registration / fusion | ● | ◐ | ● | ● | ● | ● | ● | ○ | ◐ rigid only (first-3-landmark fit, not Kabsch/SVD); fusion is a visual aid |
| Hanging protocols | ● | ◐ | ● | ◐ | ● | ● | ● | ○ | ◐ 4 fixed protocols as data; no customisation |
| DICOMweb (QIDO/WADO/STOW) | ● | — | ● | ● | ◐ | ◐ | ● | ● | ◐ QIDO/WADO GET only; STOW missing; mock-only verification |
| Native DIMSE | ○ | — | ● | ● | ● | ● | ◐ | ● | — by design (ADR-002, browser cannot) |
| PACS worklist (MWL) | ◐ | — | ● | ◐ | ● | ● | ● | ● | ○ no MWL/worklist integration |
| Web / zero-footprint | ● | ● | ○ | ○ | ○ | ○ | ● | ○ | ● web SPA + Electron shell |
| Desktop | ○ | ○ | ● | ● | ● | ● | ○ | ● | ◐ Electron shell only; no Windows/macOS installer |
| Mammography workflow | ◐ | ◐ | ◐ | ○ | ◐ | ◐ | ● | ○ | ○ correctly absent |
| Export (DICOM SC / JPEG / PNG / PDF) | ● | ◐ | ● | ● | ● | ● | ● | ● | ◐ PNG screenshot only, NON-DIAGNOSTIC labelled |
| Regulatory clearance claimed | ○ | ○ | ○ | ○ | NOT_VERIFIED | ● vendor-stated | ● vendor-claimed | ○ explicitly none | ○ none — ENGINEERING_PROTOTYPE, Gate 8 FAIL |

## 3. Per-reference parity assessment (qualitative — no denominator, no percentage)

- **OHIF 3.13 (reference host):** VIARA deliberately does NOT fork OHIF; it builds its own shell on Cornerstone3D directly. Parity is therefore not the goal — the viewer reuses the engine, not the app. Where OHIF has a study list, hanging protocols, segmentation, and a plugin system, VIARA has a narrower, purpose-built subset. **Verdict: intentional divergence, not a parity gap.** The one place divergence hurts: VIARA's OHIF 3.12.6 (already deployed in VIARA RCMS) is a full viewer the new standalone viewer must justify replacing for its use cases — that justification lives in the user decision (standalone architectural unit), not in a feature comparison.
- **Cornerstone3D 5 (adopted engine):** VIARA uses 5.24.0 (newer than the OHIF 3.13 pairing of 5.0). The engine's 2D stack, volume/MPR, and codec capabilities are the viewer's capabilities. **Verdict: at parity with the engine for the features used; the viewer does not expose the engine's full API surface** (e.g. no custom tools beyond the registered set, no WebGPU).
- **Weasis (behavioural spec):** the closest behavioural reference. VIARA matches Weasis on DICOMweb launch-by-Study-UID, scoped tokens, and MPR-with-geometry-validation; it lacks Weasis's DIMSE, CPR, SEG overlay, fusion depth, and multi-monitor desktop workflows. **Verdict: partial parity on web-relevant behaviour; below on desktop/DIMSE/advanced reconstruction — by design (web + DICOMweb-only).**
- **3D Slicer (algorithm backlog):** VIARA implements a small subset (threshold/region-grow, rigid landmarks, MPR, MIP). Slicer's module architecture is a design reference only. **Verdict: far below on breadth; not a target — Slicer is research software, VIARA is a clinical viewer prototype.**
- **RadiAnt (speed/UX benchmark):** the stated benchmark for usability and responsiveness. **No comparative benchmark has ever been run** (no licensed install, no equivalent dataset, no timing comparison). Any speed claim vs RadiAnt would be fabrication. **Verdict: NOT_COMPARABLE — no evidence either way.**
- **OsiriX MD / MedDream (integration + clearance):** OsiriX is macOS-only and not a web target. MedDream's URL/API/Viewport integration seam is the closest architecture to VIARA's launch contract, and VIARA's contract (doc 18) matches its own backend, not MedDream's. Clearance claims for both are vendor claims, unverified here, and VIARA claims none. **Verdict: architectural similarity (MedDream seam) only; no product parity claimed.**
- **MicroDicom / Horos / ITK-SNAP / MITK / InVesalius:** desktop references. VIARA's desktop shell is far narrower (no DIMSE, no SEG, no multi-window). ITK-SNAP/MITK segmentation UX informed the panel design; InVesalius 3D/STL scope is not built. **Verdict: below on desktop breadth, by design; UX reference only.**

## 4. What no reference gives VIARA for free (confirmed by this audit)

A study list, worklist, auth, reporting, or native DIMSE in the browser — that is VIARA application work on top of the engine, and it is mostly still missing (worklist/MWL, report integration, STOW-RS — see `03-MISSING_AND_INCOMPLETE_FEATURES.md`). The viewer also cannot inherit any reference product's regulatory clearance: OHIF, Weasis, 3D Slicer, ITK-SNAP, MITK, InVesalius, and MicroDicom are not presented by their makers as cleared for primary diagnosis; OsiriX MD and MedDream clearance claims are vendor claims, not independently verified here.

## 5. Parity denominator — why no percentage is reported

The Master Prompt (§8) requires a defined denominator and a documented feature inventory before any parity percentage. The project has a 94-row inventory for the MVP + milestones scope (`audit/02-FEATURE_PARITY_AUDIT.csv`) but **no per-reference-product feature inventory** (docs 05–11, the black-box analysis that would produce one, do not exist — no licensed reference app was available). Reporting "X% parity with RadiAnt" would therefore be fabrication. This audit reports per-feature qualitative parity in the CSV instead.

## 6. Reference-version drift (noted, not a finding)

- Phase 1 pinned OHIF 3.13.0 / Cornerstone 5.0 (July 2026). The viewer uses Cornerstone3D **5.24.0** — a later minor line than the pinned pairing; the pairing decision was not re-checked before building (doc 04 item 4 flagged the transfer-syntax table as INFERRED; the viewer now documents its own table in `apps/viewer/README.md`, with JPEG 2000/JPEG-LS/RLE still unexercised).
- VIARA RCMS ships OHIF **3.12.6** (production) and a **3.13.13** staging image; only the production `app-config.js` was read for the launch contract (doc 18 §3 item 7).
- Horos maintenance status, InVesalius licence conflict, MITK current version, RadiAnt licence/regulatory status, MedDream specification file, MicroDicom conformance statement, VTK.js licence — all still NOT_VERIFIED / unread, as recorded in doc 04.
