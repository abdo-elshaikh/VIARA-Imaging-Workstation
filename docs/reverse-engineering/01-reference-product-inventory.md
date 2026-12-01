# 01 — Reference Product Inventory (Phase 1)

**Date:** 2026-12-01
**Status:** Research complete, docs-based only. No reference application was installed, run, or decompiled. No licensed RadiAnt / OsiriX install was available.
**Detailed evidence:** `phase1-ohif-cornerstone.md`, `phase1-opensource-viewers.md`, `phase1-commercial-viewers.md` in this folder.

## Products investigated

| # | Product | Type | Platform | Role for VIARA |
|---|---|---|---|---|
| 1 | OHIF Viewer 3.13.0 | Open source, MIT | Web (React SPA) | Reference engine host — NOT the host for the standalone viewer; Cornerstone underneath is the reuse target |
| 2 | Cornerstone3D 5.x | Open source, MIT | Web (WebGL2) | Leading rendering-engine candidate (ADR-001) |
| 3 | VTK.js v35 | Open source, BSD-3 | Web | REFERENCE_ONLY; arrives transitively via Cornerstone; only for custom 3D later |
| 4 | Weasis 4.8.1 | Open source, EPL-2.0 OR Apache-2.0 | Desktop (Java) | Closest DICOM behavioural spec; ViewerHub gateway pattern VIARA already mirrors |
| 5 | Horos | Open source, LGPL-3.0 | macOS only | Reading-room UX reference; maintenance status NOT_VERIFIED |
| 6 | 3D Slicer 5.12.x | Open source, BSD-style | Desktop (C++/Python/Qt) | Algorithm backlog + module architecture; research use only |
| 7 | ITK-SNAP 4.6.0 | Open source, GPL-3.0 | Desktop | Segmentation UX reference; copyleft-blocked for closed code |
| 8 | MITK Workbench | Open source, BSD-3 | Desktop | Plug-in architecture + DICOM SEG model; version NOT_VERIFIED |
| 9 | InVesalius | Open source, GPL (v2/v3 conflict flagged) | Desktop (Python) | 3D reconstruction scope / STL export |
| 10 | RadiAnt DICOM Viewer | Commercial | Windows desktop | Speed + workstation UX benchmark; 1-yr plan 39 EUR/PC as stated officially; regulatory status NOT_VERIFIED |
| 11 | OsiriX MD | Commercial | macOS only | Advanced reconstruction; FDA Class II + CE IIa as stated by vendor; from $69.99/mo as stated |
| 12 | MedDream | Commercial | Web (HTML5) + server | Closest integration architecture (URL/API/Viewport seam); FDA 510(k) K222320 + CE IIb as claimed; price quote-only |
| 13 | MicroDicom | Commercial / free non-commercial | Windows desktop | DICOM networking breadth (DIMSE + DICOMweb); explicitly no CE/FDA, not for clinical use |

## What was NOT investigated in Phase 1

- No black-box execution of any commercial viewer (no licensed installs available).
- No source-level inspection of proprietary products.
- DICOM standard itself was not re-read end-to-end; it is the normative reference for Phase 6+ and must be consulted per feature, not assumed from viewer docs.
