# 03 — Reference Capability Matrix (Phase 1, consolidated)

**Date:** 2026-12-01
**Legend:** ● stated/verified in docs · ◐ partial / via engine or plug-in · ○ not stated on the pages read (does NOT mean the product lacks it) · — not applicable / out of scope for that product.
**Detail:** per-product tables live in `phase1-ohif-cornerstone.md`, `phase1-opensource-viewers.md`, `phase1-commercial-viewers.md`.

| Capability | OHIF 3.13 | Cornerstone3D 5 | Weasis | 3D Slicer | RadiAnt | OsiriX MD | MedDream | MicroDicom |
|---|---|---|---|---|---|---|---|---|
| 2D stack viewing | ● | ● | ● | ● | ● | ● | ● | ● |
| Windowing / presets | ● | ● | ● | ● | ● | ● | ● | ● |
| Measurements (distance, angle, ROI, HU) | ● | ● | ● | ● | ● | ● | ● | ● |
| MPR | ● | ● | ● | ● | ● | ● | ● | ● |
| MIP / MinIP | ● | ◐ | ● | ● | ● | ● | ● | ◐ |
| 3D volume rendering | ● | ● | ● | ● | ● | ● | ● | ● |
| Segmentation | ● | ◐ | ● | ● | ◐ | ● | ● | ○ |
| Registration / fusion | ● | ◐ | ● | ● | ● | ● | ● | ○ |
| Hanging protocols | ● | ◐ | ● | ◐ | ● | ● | ● | ○ |
| DICOMweb (QIDO/WADO/STOW) | ● | — | ● | ● | ◐ | ◐ | ● | ● |
| Native DIMSE (C-STORE/FIND/MOVE) | ○ | — | ● | ● | ● | ● | ◐ | ● |
| PACS worklist (MWL) | ◐ | — | ● | ◐ | ● | ● | ● | ● |
| Web / zero-footprint | ● | ● | ○ | ○ | ○ | ○ | ● | ○ |
| Desktop | ○ | ○ | ● | ● | ● | ● | ○ | ● |
| Mammography workflow | ◐ | ◐ | ◐ | ○ | ◐ | ◐ | ● | ○ |
| Export (DICOM SC / JPEG / PNG / PDF) | ● | ◐ | ● | ● | ● | ● | ● | ● |
| Regulatory clearance claimed | ○ | ○ | ○ | ○ | NOT_VERIFIED | ● (FDA II / CE IIa, vendor-stated) | ● (510(k) K222320 / CE IIb, vendor-claimed) | ○ (explicitly none) |

## Conclusions for VIARA's standalone viewer

1. **Engine:** Cornerstone3D 5.x is the only web-native, MIT-licensed engine that covers 2D + volume/MPR + codecs in one stack. Pin to the OHIF 3.13 / Cornerstone 5.0 pairing; do not chase the 3.14 beta.
2. **Host:** do not fork the whole OHIF app. Build VIARA's own React 18 / TypeScript / Vite shell on Cornerstone directly, with VIARA UX, tools, and hanging protocols. OHIF stays REFERENCE_ONLY.
3. **DICOM behaviour spec:** Weasis is the closest behavioural reference (DICOMweb + DIMSE, MPR with gantry-tilt correction, CPR, SEG overlay, fusion). VIARA's existing Orthanc + DICOMweb gateway already mirrors its ViewerHub pattern.
4. **Integration seam:** MedDream's URL / API / Viewport integration model is the closest reference architecture for launching a viewer by Study UID with a token.
5. **What no reference gives VIARA for free:** a study list, worklist, auth, reporting, or native DIMSE in the browser — that is VIARA application work, on top of the engine.
6. **Platform lesson:** RadiAnt (Windows-only) and OsiriX (macOS-only) show platform lock-in is the cost of desktop speed. VIARA's web viewer avoids it — but must then prove speed on large studies in the browser, which is untested.
