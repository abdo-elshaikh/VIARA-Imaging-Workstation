# 02 — Reference Source Register (Phase 1)

**Date:** 2026-12-01
**Rule:** every material claim in Phase 1 traces to a source below, or to a `phase1-*.md` file in this folder that lists its own sources. Secondary sources are marked as such and were not used as primary evidence.

## Primary sources (official docs / GitHub)

- OHIF Viewers — GitHub `OHIF/Viewers`, official OHIF docs and FAQ (licence, DICOMweb modes, regulatory FAQ: not FDA cleared / CE marked / HIPAA compliant by itself).
- Cornerstone3D — CornerstoneJS docs and GitHub (v5.x, Stack/Volume viewports, MPR, WASM codecs).
- VTK.js — official docs / GitHub (v35, BSD-3-Clause; re-check official LICENSE before SBOM).
- Weasis — official docs and GitHub `nroduit/Weasis` (v4.8.1, 20 Nov 2026).
- Horos — official site / project pages (maintenance status conflicting: 4.0.1 per one source vs last release Apr 2024 per another — NOT_VERIFIED).
- 3D Slicer — official docs and GitHub `Slicer/Slicer` (5.12.x, Sep 2026).
- ITK-SNAP — official site / GitHub (v4.6.0, 24 Nov 2026).
- MITK — DKFZ official pages (current version NOT_VERIFIED).
- InVesalius — GitHub / SourceForge (licence conflict: GPL-2.0 vs GPLv3 — flagged, unresolved).
- RadiAnt — official features and pricing pages (radiantviewer.com).
- OsiriX MD — official product page (osirix-viewer.com).
- MedDream — official viewer / radiology / integration pages.
- MicroDicom — official product pages.
- VIARA RCMS (internal, Phase 0) — cloned repo, plain file reading only: Orthanc 24.3.5-full, OHIF 3.12.6, backend DICOMweb gateway, study-scoped tokens. See `00-environment-readiness.md`.

## Evidence classification used throughout Phase 1

- VERIFIED_BY_EXECUTION — only for things actually run (none in Phase 1 for reference apps).
- VERIFIED_BY_SOURCE_CODE — open-source code read on GitHub.
- VERIFIED_BY_OFFICIAL_DOCUMENTATION — official docs/manuals/pages.
- VERIFIED_BY_PUBLIC_DEMONSTRATION — public demo environments.
- INFERRED — reasoned from evidence, labelled as such (e.g. Cornerstone transfer-syntax table, inferred from a secondary summary — must be re-verified before committing).
- NOT_VERIFIED — claimed by a vendor or secondary source, not independently checked.
- NOT_ACCESSIBLE — could not be reached (e.g. MedDream Specification file, MicroDicom Conformance Statement, RadiAnt licence terms — all unread in Phase 1).
