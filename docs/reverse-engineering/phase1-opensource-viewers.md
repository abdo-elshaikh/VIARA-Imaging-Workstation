# Phase 1 — Open-Source DICOM Viewers (Research Only)

**Project:** VIARA Imaging Workstation — standalone architectural unit
**Date:** 2026-12-01
**Method:** Research only. Public sources via `browser.search` and `browser.open` (official docs, GitHub READMEs, project sites). No code was run, installed, built, or tested. No reference application was executed.
**Scope note:** VIARA already runs Orthanc 24.3.5 + OHIF 3.12.6 (web, React/TypeScript, Cornerstone3D). The new viewer is a standalone web unit. None of the six products below is a web-native viewer in VIARA's stack; that fact drives the reuse classifications in §4.

## Evidence classification used in this file

- `VERIFIED_BY_OFFICIAL_DOCUMENTATION` — stated on the project's own site/docs
- `VERIFIED_BY_SOURCE_CODE` — stated in the project's GitHub README/LICENSE, as returned by `browser.open` on github.com
- `VERIFIED_BY_PUBLIC_DEMONSTRATION` — stated on a public demo/comparison page maintained by a project
- `INFERRED` — a reasonable deduction from verified facts, labelled as such
- `NOT_VERIFIED` — claimed somewhere but not confirmed from an official source in this pass
- `NOT_ACCESSIBLE` — the official source could not be reached in this pass

Never present an `INFERRED` item as verified. Versions are given as found on 2026-11-30/2026-12-01; where two sources disagreed, both are recorded.

---

## 1. Per-product summary table

| Product | License | Language | Platform | DICOM support | 2D | MPR | 3D | Measurements | Segmentation | PACS |
|---|---|---|---|---|---|---|---|---|---|---|
| Weasis | EPL-2.0 OR Apache-2.0 (dual) | Java | Windows, macOS, Linux | Full: files, multiframe, Enhanced, SR/PR/KOS/SEG/RT/ECG; codecs incl. JPEG, JPEG-LS, JPEG 2000, JPEG-XL, RLE | Yes | Oblique MPR, gantry-tilt correction; CPR | Volume rendering, presets, SEG overlay | Length, area, angle incl. Cobb, ROI stats (min/max/mean/StDev/skewness/kurtosis/entropy), SUV, histogram | SEG overlay + volume/voxel count; Dicomizer converts images/video/PDF/STL to DICOM | DIMSE C-FIND/C-GET/C-MOVE/C-STORE; DICOMweb QIDO/WADO/STOW; WADO-URI; OIDC/OAuth2; ViewerHub gateway |
| Horos | LGPL-3.0 (plus AGPL Grok JPEG 2000 library) | Objective-C | macOS only | DICOM files; DCMTK/GDCM submodules | Yes | MPR incl. thick slab (Mean/MIP/VR), curved MPR | Volume rendering, surface rendering, 3D MIP | Distance, angle, area, Cobb, ROI tools, HU readout | Image segmentation; PET-CT/SPECT-CT fusion | DICOM networking (C-STORE/C-FIND, Query/Retrieve); local database; plugin manager |
| 3D Slicer | BSD-style (BWH-drafted, research-use disclaimer) | C++, Python, Qt | Windows, macOS, Linux | DICOM import/browser, PACS query; NIfTI, NRRD, MetaImage; DICOM SEG/SR in 5.12 | Yes (arbitrarily oriented slices) | Via slice views / volume resampling (see §2.3) | GPU volume rendering, surface models from labels | Fiducials, measurement widgets, colour maps | Segment Editor: manual, threshold, region growing, level-set; multi-label; AI extensions (MONAI Label) | DICOM module queries PACS; DICOMweb interface added in 5.0 (REST API + web server module) |
| ITK-SNAP | GPL-3.0 (GPL 3+) | C++ (ITK, VTK, Qt6 in v4) | Windows, macOS, Linux | DICOM, NIfTI, Analyze; 3D and 4D (3D+time) | Linked 3-plane navigation | No PACS-style MPR workstation (3 orthogonal views only) | Volume rendering in 3D window (v4.0+); mesh import/export (STL) | Not a measurement workstation (segmentation-focused) | Core purpose: manual delineation + semi-automatic active-contour/level-set; AI assist in v4.4; multi-label smoothing | None — no PACS Query/Retrieve (NOT_VERIFIED for any DICOM networking; none found in official sources) |
| MITK Workbench | BSD-3-Clause | C++ (ITK + VTK + Qt + DCMTK) | Windows, macOS, Linux | DICOM import/export, multi-volume/4D series, DICOM SEG read/write, RTSTRUCT rasterisation | Yes (2D + 3D views) | Via volume views (see §2.5) | Volume rendering, surface rendering | Measurement + image statistics | Interactive 2D/3D painting, threshold, region growing, Graph Cut, model-based; multi-label | DICOM import/retrieval; Chili PACS module mentioned in secondary sources (NOT_VERIFIED from official docs in this pass) |
| InVesalius | GPL-2.0 (GitHub LICENSE; see conflict note) | Python (VTK, wxPython, GDCM) | Windows, macOS, Linux | DICOM v3.0 incl. JPEG lossy/lossless + RLE; ACR-NEMA v1/v2; Analyze, NIfTI | Yes (slice manipulation) | Volume reorientation | Surface creation + high-quality volume rendering, presets, crop plane | Linear + angular measurement; 3D surface volume measurement | Threshold (tissue presets), watershed, brush editing on 2D slices | None — file-based import only (no PACS networking found in official sources) |

---

## 2. Per-product findings

### 2.1 Weasis — `github.com/nroduit/Weasis`

- **Identity / maintenance** — `VERIFIED_BY_SOURCE_CODE`: public repo, default branch `master`, 4,041 commits, 1,469 stars, 418 forks, 36 releases, 79 tags, created 2012-02-19. Stable release v4.8.1 on 20 November 2026 — `VERIFIED_BY_OFFICIAL_DOCUMENTATION` (Wikipedia infobox + Snapcraft listing, both citing 20 Nov 2026).
- **License** — `VERIFIED_BY_SOURCE_CODE`: README states "dual-licensed under EPL 2.0 and Apache 2.0"; repo contains `LICENSE`, `LICENSE.Apache-2.0`, `LICENSE.EPL-2.0`. GitHub's license field shows NOASSERTION (the dual-license files are the authoritative source). The Weasis comparison page (weasis.org, checked 17 Sep 2026) states the dual licence "permits derivative commercial products, certification included".
- **Language / architecture** — `VERIFIED_BY_SOURCE_CODE`: Java, Maven (`pom.xml`), modular OSGi-style layout: `weasis-core`, `weasis-dicom`, `weasis-base`, `weasis-imageio`, `weasis-opencv`, `weasis-acquire`, `weasis-launcher`, `weasis-distributions`, plus a plug-in archetype. Image pipeline uses OpenCV (`weasis-core-img`).
- **DICOM / DICOMweb** — `VERIFIED_BY_OFFICIAL_DOCUMENTATION` (GitHub README): classic DIMSE (C-FIND, C-GET, C-MOVE, C-STORE); DICOMweb QIDO-RS, WADO-RS, STOW-RS over HTTPS; WADO-URI; `weasis://` protocol launch; Basic / OAuth 2.0 / OIDC (Auth Code + PKCE, RFC 8252) against Keycloak, Google Cloud Healthcare, any OIDC provider. Two integration patterns: server-side gateway (ViewerHub — brokers PACS/DICOMweb, auth, manifest generation) or client-side configured DICOM nodes/DICOMweb sources.
- **Viewer capabilities** — `VERIFIED_BY_OFFICIAL_DOCUMENTATION`: multiframe + Enhanced CT/MR/US, MPEG-2/4, SR, PR, KOS, SEG, RT, ECG, Parametric Map; codecs JPEG (baseline/extended/lossless), JPEG-LS, JPEG 2000, JPEG-XL, RLE, Deflated Explicit VR LE; Modality/VOI/Presentation LUTs; GSPS overlays; lossy-compression indicator; geometry-issue warnings (inconsistent spacing/orientation); FrameOfReferenceUID-aware view synchronisation; oblique MPR with gantry-tilt correction (backward mapping + trilinear interpolation); curved MPR (dental arch/CBCT panoramic); MIP/MinIP/MeanIP; 3D volume rendering with presets, custom Volume LUTs, segmentation masks; DICOM SEG overlay in 2D/MPR/3D; PET/CT fusion with SUV; 4D/multi-phase series splitting; cross-lines, 3D cursor, magnifier, side-by-side layouts. Measurements: length, area, angle incl. Cobb, perpendicular/parallel/free-shape, ROI statistics, histogram, SUV, segmented-region volume/voxel count, pixel inspector. Export: DICOMDIR ZIP, ISO with embedded viewer, JPEG/PNG/TIFF, AVI/MP4; send via C-STORE/STOW-RS; measurements saved as DICOM PR or XML; DICOM + system printing; Key Object Selection.
- **Limitations** — `INFERRED` from verified architecture: Java desktop application, not a web/JS viewer. It cannot be embedded in VIARA's React/TypeScript web viewer as a component; the viable integration is the ViewerHub gateway pattern or a `weasis://` launch from VIARA. Not FDA/CE cleared as a diagnostic device (the Medicai comparison, Oct 2026, lists it as not presented by its makers as cleared for primary diagnosis) — `VERIFIED_BY_PUBLIC_DEMONSTRATION` (third-party comparison, not the project itself; treat as secondary evidence).
- **What it teaches VIARA:** the most complete DICOM behaviour specification of the six: the ViewerHub gateway pattern (exactly the pattern VIARA's backend DICOMweb gateway already uses for OHIF); study-scoped launch via manifest/`weasis://` (parallel to VIARA's study-scoped OHIF token); FrameOfReferenceUID-aware synchronisation (do not sync unrelated anatomy); geometry-issue warnings instead of silent failure; MPR gantry-tilt correction; and measurement definitions (ROI statistics set, SUV, Cobb) to copy as specifications, not code.

### 2.2 Horos — `github.com/horosproject/horos`

- **Identity / relationship to OsiriX** — `VERIFIED_BY_SOURCE_CODE`: "Horos is based upon OsiriX and other open source medical imaging libraries", goal "a fully functional, 64-bit medical image viewer for OS X". Public repo, 12,369 commits, 653 stars, 190 forks, 43 releases, created 2015-01-30. Build requires Xcode + CMake + git-lfs, submodules include DCMTK, GDCM, ITK, VTK, OpenJPEG, CharLS, Grok.
- **License** — `VERIFIED_BY_SOURCE_CODE`: LGPL-3.0 for Horos itself; the README states it "is linked against the Grok JPEG 2000 library … licensed under the terms of the GNU Affero General Public License" (AGPL). Any reuse must account for both licences.
- **Platform** — `VERIFIED_BY_OFFICIAL_DOCUMENTATION` (multiple sources): macOS only. No Windows/Linux build; the Xcode project builds only on a Mac.
- **Capabilities** — `VERIFIED_BY_OFFICIAL_DOCUMENTATION` (secondary sources: Radiology Cafe, Medicai, educationrevolutionaries — official Horos site was not reachable in this pass, see below): 2D viewing, MPR with thick slab (Mean/MIP/Volume Rendering), curved MPR, 3D volume/surface rendering, 3D MIP, PET-CT/SPECT-CT fusion, segmentation, measurement/annotation tools (length, angle, Cobb, ROI, HU readout), DICOM Query/Retrieve (C-FIND/C-STORE), local study database, anonymisation, plugin manager, OsiriX plugin compatibility, OsiriX migration assistant.
- **Maintenance status — CONFLICT, NOT_VERIFIED:** Medicai (checked Oct 2026) lists Horos 4.0.1 supporting Apple Silicon and macOS 26 Tahoe. SlideScope (checked 24 Nov 2026) reports horosproject.org did not respond, the newest GitHub release is a source-only release from April 2024 ("Pre-AppleSilicon Build", no installer), and the Homebrew cask fails because it downloads from horosproject.org. Do not state a current version or a healthy release pipeline without re-checking the site directly.
- **Regulatory distinction — do not conflate:** Horos (open source, LGPL) is **not** cleared for primary diagnosis. **Horos MD** is a separate commercial product with FDA 510(k) K232589 (CT/CR/MR/US viewing, Metal-accelerated 2D/3D, MPR, volume rendering, distance/angle/area measurement validated on 75 Digital Reference Objects at 99.19–100% accuracy) — `VERIFIED_BY_OFFICIAL_DOCUMENTATION` (FDA Innolitics summary). OsiriX MD is likewise a separate commercial, FDA-cleared (Class II) / CE-marked product from $69.99/month; OsiriX Lite is its free, non-certified demo.
- **Limitations** — macOS-only (excludes VIARA's Windows/Linux deployment), Objective-C/Cocoa codebase (no web reuse), LGPL + AGPL licensing, uncertain release/distribution health in late 2026.
- **What it teaches VIARA:** the radiologist's desktop workflow reference — database window with albums/smart albums, series thumbnail drawer, four-corner annotation layout, ROI manager/inspector, propagate-settings and key-images workflow, and the MPR/PET-CT feature set as a behavioural checklist. Nothing in Horos is reusable as code in a web viewer.

### 2.3 3D Slicer — `github.com/Slicer/Slicer`

- **Identity / maintenance** — `VERIFIED_BY_SOURCE_CODE`: public repo, `main` branch, 31,256 commits, 2,766 stars, 820 forks. Stable release: Wikipedia lists 5.12.4 / 10 Sep 2026 in one snapshot and 5.12.3 / 22 Jul 2026 in another — use 5.12.x (Sep 2026) and re-check before citing a point release.
- **License** — `VERIFIED_BY_OFFICIAL_DOCUMENTATION` (slicer.readthedocs.io "About" + slicer.org commercial-use page): BSD-style licence, drafted 2005 by Brigham and Women's Hospital lawyers, "no restrictions on use" including commercial use, but the software is "designed for research", "CLINICAL APPLICATIONS ARE NEITHER RECOMMENDED NOR ADVISED", and "NOT approved for clinical use". No GPL/copyleft code is allowed in the core, so extensions may carry different licences. The licence is BWH-specific and not directly reusable as a template.
- **Language / architecture** — `VERIFIED_BY_OFFICIAL_DOCUMENTATION` (Wikipedia + Slicer docs): C++ core with Python scripting, Qt UI, built on ITK (segmentation/registration algorithms) and VTK (visualisation pipeline). Central data model MRML (Medical Reality Markup Language) — scenes of volumes, segmentations, transforms, annotations, persisted as XML. Modular organisation: loadable C++/Python modules, CLI modules (external executables with an XML parameter contract), Extensions Manager for installable extensions (cardiac, radiotherapy, dental, AI segmentation via MONAI Label / NVIDIA).
- **DICOM / PACS** — `VERIFIED_BY_OFFICIAL_DOCUMENTATION`: handles DICOM (CT/MRI/PET/US) plus NIfTI, NRRD, MetaImage; DICOM module queries PACS directly; 5.0 added a web-server module exposing a REST API and DICOMweb interface; 5.12 added a redesigned DICOM browser for large databases and built-in support for DICOM segmentations and structured reports.
- **Capabilities** — `VERIFIED_BY_OFFICIAL_DOCUMENTATION`: arbitrarily oriented slice display, surface models from labels, GPU volume rendering, manual/semi-automatic/automatic segmentation (Segment Editor: paint/draw, threshold, region growing, level-set), rigid + affine + deformable registration and fusion, DTI tractography, fiducials and measurement widgets, 4D (3D+time) data, device tracking for image-guided procedures.
- **Limitations** — desktop C++/Qt research platform, not a web viewer and not embeddable in VIARA's browser app; not clinically approved; large build (SuperBuild with ITK/VTK/Qt); the web-server/DICOMweb module is an adjunct, not a PACS workstation.
- **What it teaches VIARA:** the algorithm and architecture reference for Milestones D–E — ITK registration/segmentation algorithms (via ITK-Wasm in the web viewer, not by porting Slicer), VTK volume-rendering concepts (via VTK.js), the MRML-style central scene/data model (one source of truth for volumes/segmentations/transforms/annotations), and the module/extension pattern for keeping advanced tools (segmentation, registration, CPR) as optional, separately validated modules rather than core viewer code.

### 2.4 ITK-SNAP — `itksnap.org`

- **Identity / maintenance** — `VERIFIED_BY_OFFICIAL_DOCUMENTATION`: developed at Penn Image Computing and Science Laboratory (PICSL), University of Pennsylvania. Latest release 4.6.0 announced 24 Nov 2026 (itksnap.org home + downloads page); previous stable 4.4.0 (AI-based segmentation, internationalisation). Version 4.0 (first major release since 2020) added 3D+time support, VTK-based slice rendering, volume rendering in the 3D window, external mesh loading, STL export.
- **License** — `VERIFIED_BY_OFFICIAL_DOCUMENTATION` (Wikipedia, NITRC, Guix, LinuxLinks — all agree): GNU General Public License, GPL-3.0 (GPL 3+). Copyleft: any incorporation into VIARA's closed commercial code would require the combined work to be GPL-licensed. **Distinct from the ITK library itself, which is Apache 2.0** (`VERIFIED_BY_OFFICIAL_DOCUMENTATION`, Wikipedia/ITK).
- **Language / architecture** — `VERIFIED_BY_OFFICIAL_DOCUMENTATION`: C++, built on ITK, VTK 9, Qt 6 (v4). Companion command-line tools: Convert3D (image pipelines) and Greedy (fast deformable registration).
- **Capabilities** — `VERIFIED_BY_OFFICIAL_DOCUMENTATION`: manual delineation in three orthogonal planes at once with linked cursor; semi-automatic segmentation using active-contour/level-set methods; AI-assisted segmentation in v4.4 (nnInteractive, clicks/scribbles, local/remote/cloud GPU); multi-label segmentation and smoothing; support for colour, multi-channel, 3D+time images; formats DICOM, NIfTI, MINC; mesh visualisation and STL export; remote images (SSH/HTTP/Flywheel) in 4.6.
- **Limitations** — segmentation-only tool, not a diagnostic viewer or PACS workstation: no PACS Query/Retrieve, no hanging protocols, no MPR workstation, no reporting/worklist. GPL-3.0 blocks code reuse in a closed product.
- **What it teaches VIARA:** the segmentation UX gold standard for Milestone E — paint/brush + threshold + level-set in three linked planes, multi-label handling, segmentation on its own grid (v4.6), and the active-contour algorithm family to re-implement (via ITK-Wasm) rather than copy. ITK-SNAP's own code is reference-only.

### 2.5 MITK Workbench — `github.com/MITK/MITK` (upstream `CBICA/MITK` in search results)

- **Identity** — `VERIFIED_BY_OFFICIAL_DOCUMENTATION` (docs.mitk.org): "free, open-source framework for medical image computing, developed at the German Cancer Research Center (DKFZ)". The MITK Workbench is the ready-to-run application for visualisation, segmentation, and registration of CT, MRI, PET, and other DICOM data.
- **License** — `VERIFIED_BY_SOURCE_CODE` (GitHub README, multiple mirrors): 3-clause BSD licence, free for research and commercial use. The docs site adds: "It is not a certified medical product and must not be used in patient care."
- **Language / architecture** — `VERIFIED_BY_OFFICIAL_DOCUMENTATION`: cross-platform C++ toolkit on ITK (analysis: segmentation, registration, morphology, filters) + VTK (3D rendering) + Qt (GUI) + DCMTK (DICOM I/O) + Poco. Own data model for clinical objects (volumes, segmentations, reference points, surfaces, plans) with shared properties and persistence. Workbench built on the BlueBerry plug-in framework (Eclipse-style plug-in framework ported to C++/Qt) with micro-services for small system-wide features; releases twice per year. Current version: NOT_VERIFIED in this pass (no point release confirmed from an official source).
- **Capabilities** — `VERIFIED_BY_OFFICIAL_DOCUMENTATION` (docs.mitk.org command-line apps page + secondary overviews): 2D and 3D views, multidimensional/time-dependent data, multi-modality comparison with overlay, volume rendering, manual and semi-automatic segmentation (2D/3D painting, threshold, region growing, Graph Cut, model-based), rigid/affine/deformable and landmark-based registration, DICOM import/export with private-tag handling, multi-volume and 4D series, DICOM SEG read/write, RTSTRUCT rasterisation, tumour volumetry, STL export for 3D printing, SUV computation, anonymisation pipeline. Command-line apps share the Workbench modules (file conversion, registration/mapping, stitching, resampling, DICOM volume diagnostics).
- **Limitations** — C++ desktop toolkit/framework, not a web viewer; no verified DICOMweb/PACS workstation behaviour from official docs in this pass (a "Chili" PACS module is mentioned only in secondary sources — NOT_VERIFIED); not a certified medical product.
- **What it teaches VIARA:** the modular architecture reference for Phase 5 — a central data model + plug-in framework (BlueBerry) + micro-services, with advanced tools as plug-ins, and the DICOM SEG / multi-label segmentation data model. The C++ code itself is not reusable in a web viewer; the architecture pattern is.

### 2.6 InVesalius — `github.com/invesalius/invesalius3`

- **Identity / maintenance** — `VERIFIED_BY_SOURCE_CODE`: public repo, `master` branch, 4,583 commits, 820 stars, 470 forks, 19 releases, 38 tags, created 2012-10-31. Developed at CTI (Renato Archer Information Technology Center), Brazil. Includes `orthanc.json` / `orthanc-compose.yml` and `dcm4chee-compose.yml` in the repo root (a deployment hint, not a PACS integration claim).
- **License** — `VERIFIED_BY_SOURCE_CODE`: GitHub license field and `LICENSE.txt` are GPL-2.0. **Conflict flagged:** SourceForge lists GPLv3 for InVesalius. The GitHub LICENSE file is the primary source used here; resolve the conflict with legal review before any reuse.
- **Language / architecture** — `VERIFIED_BY_OFFICIAL_DOCUMENTATION` (Wikipedia + GitHub README): Python (Python 3.12 per current source notes), VTK, wxPython, NumPy, SciPy, GDCM; a Rust component (`invesalius_rs`) and an AI brain-MRI directory exist in the current tree.
- **Capabilities** — `VERIFIED_BY_OFFICIAL_DOCUMENTATION` (GitHub README): generates 3D reconstructions from 2D DICOM CT/MRI sequences; DICOM v3.0 incl. JPEG lossy/lossless + RLE, ACR-NEMA v1/v2; Analyze, NIfTI, BMP/PNG/JPEG/TIFF; zoom/pan/rotation/brightness-contrast; segmentation on 2D slices (pre-defined tissue thresholds, watershed, brush editing); linear + angular measurement; volume reorientation; 3D surface creation, surface volume measurement, connectivity tools; surface export (STL binary/ASCII, PLY, OBJ, VRML, Inventor); high-quality volume rendering with presets and crop plane; picture export; neuronavigation (TMS) module; internationalised (10+ languages).
- **Limitations** — GPL-2.0 copyleft (blocks incorporation into closed VIARA code); Python desktop app, not a web viewer; file-based import only — no PACS Query/Retrieve or DICOMweb found in official sources; focus is 3D reconstruction/prototyping, not diagnostic reading.
- **What it teaches VIARA:** the 3D-reconstruction reference for Milestone D — tissue-threshold presets, watershed segmentation, volume-rendering presets + crop plane, and STL export as a defined, separately validated feature. Code is reference-only.

---

## 3. Comparison table — what each product is, in one line

| Product | What it is | Web? | VIARA fit |
|---|---|---|---|
| Weasis | Full Java DICOM workstation + PACS client | No (desktop; `weasis://` web launch) | Closest behavioural spec; ViewerHub gateway pattern |
| Horos | macOS desktop viewer, OsiriX fork | No | UX/workflow reference only |
| 3D Slicer | C++/Python research analysis platform | No (REST/DICOMweb module is an adjunct) | Algorithm + architecture reference (ITK/VTK/MRML) |
| ITK-SNAP | Segmentation-only desktop tool | No | Segmentation UX + algorithm reference |
| MITK Workbench | C++ toolkit + plug-in workbench | No | Modular architecture reference |
| InVesalius | Python 3D-reconstruction tool | No | 3D reconstruction + STL reference |

---

## 4. Reuse classification (per product, for VIARA's standalone web viewer)

| Product | Classification | Reason (licence + stack) |
|---|---|---|
| Weasis | REFERENCE_ONLY (whole app); REQUIRES_LEGAL_REVIEW (any code reuse) | Dual EPL-2.0 OR Apache-2.0 permits derivative commercial products, but the app is Java desktop — not embeddable in a React/TS web viewer. ViewerHub gateway pattern and DICOM behaviour specs are reusable as specifications. Any direct code reuse needs legal review of EPL copyleft scope. |
| Horos | REFERENCE_ONLY | LGPL-3.0 + AGPL Grok JPEG 2000; macOS-only Objective-C. Behaviour/UX reference only. |
| 3D Slicer | REFERENCE_ONLY (app); DIRECT_LIBRARY_DEPENDENCY (underlying libraries, web equivalents) | BSD-style licence permits commercial use, but Slicer is a C++/Qt desktop platform. Reusable: ITK algorithms via ITK-Wasm, VTK concepts via VTK.js, MRML-style scene model as a design pattern. Slicer code itself is not embedded. |
| ITK-SNAP | REFERENCE_ONLY | GPL-3.0 copyleft blocks incorporation into closed VIARA code. Segmentation UX/algorithms are specifications to re-implement. (The ITK library itself is Apache 2.0 and separately reusable.) |
| MITK Workbench | REFERENCE_ONLY (app); DIRECT_LIBRARY_DEPENDENCY (concepts only) | BSD-3-Clause permits commercial use, but the product is a C++ desktop toolkit. Reusable: data-model + BlueBerry-style plug-in architecture as a design pattern. |
| InVesalius | REFERENCE_ONLY | GPL-2.0 copyleft (plus a GPLv2-vs-v3 conflict to resolve); Python desktop. 3D-reconstruction behaviour reference only. |

**General rule applied:** "open source" is not "automatically reusable". Licence, language, and platform are all gates. For VIARA's web viewer, the directly reusable layer is libraries (ITK via ITK-Wasm, VTK via VTK.js, DCMTK/GDCM/OpenJPEG/CharLS as codecs, Cornerstone3D/dicomParser as the web rendering stack) — not these six applications.

---

## 5. What each product teaches VIARA's standalone viewer (design requirements)

1. **Weasis → the DICOM behaviour spec.** Gateway pattern (VIARA's backend DICOMweb gateway already mirrors this); study-scoped launch; FrameOfReferenceUID-aware synchronisation; geometry-issue warnings, never silent; MPR with gantry-tilt correction; measurement set (ROI statistics, SUV, Cobb, histogram); DICOM PR/KOS/SEG round-trip.
2. **Horos → the reading-room workflow.** Database window + albums, series thumbnail drawer, four-corner annotations, ROI manager, propagate-settings, key images, PET-CT fusion. Use as a UX checklist for Phase 2 black-box work (on a licensed Mac copy only).
3. **3D Slicer → the advanced-imaging architecture.** MRML-style central scene model; modules as separately validated plug-ins; ITK registration (rigid/affine/deformable) and Segment Editor as the Milestone E algorithm backlog; extensions as the model for optional AI tools.
4. **ITK-SNAP → the segmentation UX.** Three-plane linked manual delineation, active-contour/level-set semi-automatic segmentation, multi-label handling, segmentation on its own grid.
5. **MITK → the modular architecture.** Central data model + plug-in framework + micro-services; DICOM SEG as the multi-label persistence format; command-line apps sharing Workbench modules (the pattern for VIARA's headless processing services).
6. **InVesalius → the 3D-reconstruction scope.** Tissue-threshold presets, watershed, volume-rendering presets + crop plane, STL export as a bounded, separately validated feature — not a core viewer requirement.

---

## 6. Source register

| # | Source | URL (verbatim) | Used for | Evidence class |
|---|---|---|---|---|
| S1 | Weasis GitHub repo + README | https://github.com/nroduit/Weasis | Licence, architecture, features, DICOM/DICOMweb, maintenance (4,041 commits, 1,469 stars) | VERIFIED_BY_SOURCE_CODE |
| S2 | Weasis on Wikipedia | https://en.wikipedia.org/wiki/Weasis | v4.8.1 / 20 Nov 2026, Java, platforms, history | VERIFIED_BY_OFFICIAL_DOCUMENTATION (secondary: encyclopaedia) |
| S3 | Weasis on Snapcraft | https://snapcraft.io/install/weasis/debian | Licence (Apache-2.0 OR EPL-2.0), v4.8.1 date | VERIFIED_BY_PUBLIC_DEMONSTRATION |
| S4 | Weasis comparison page | https://weasis.org/en/dicom-viewer-comparison/ | Cross-viewer licences/platforms, commercial-derivative note | VERIFIED_BY_PUBLIC_DEMONSTRATION |
| S5 | Horos GitHub repo + README | https://github.com/horosproject/horos | LGPL-3.0, AGPL Grok, OsiriX basis, submodules, build (Xcode) | VERIFIED_BY_SOURCE_CODE |
| S6 | Medicai Mac viewer comparison | https://blog.medicai.io/en/dicom-viewer-mac/ | Horos 4.0.1, LGPL-3.0, not cleared for diagnosis; OsiriX MD pricing/clearance | VERIFIED_BY_PUBLIC_DEMONSTRATION (third-party, checked Oct 2026) |
| S7 | SlideScope Horos-for-Windows | https://slidescope.science/horos-for-windows-alternative/ | horosproject.org unresponsive Nov 2026; latest GitHub release Apr 2024 source-only | VERIFIED_BY_PUBLIC_DEMONSTRATION (third-party, checked 24 Nov 2026) — conflicts with S6 on version/health |
| S8 | Horos MD FDA 510(k) summary | https://fda.innolitics.com/device/K232589 | Horos MD is a separate cleared product; measurement validation 99.19–100% on 75 DROs | VERIFIED_BY_OFFICIAL_DOCUMENTATION |
| S9 | 3D Slicer GitHub repo | https://github.com/Slicer/Slicer | Repo stats, module structure, License.txt presence | VERIFIED_BY_SOURCE_CODE |
| S10 | 3D Slicer docs — About | https://slicer.readthedocs.io/en/latest/user_guide/about.html | BSD-style licence, research-use disclaimer, commercial use | VERIFIED_BY_OFFICIAL_DOCUMENTATION |
| S11 | 3D Slicer Wikipedia | https://en.wikipedia.org/wiki/3D_Slicer | 5.12.3/5.12.4, C++/Python/Qt, ITK/VTK, capabilities, not FDA approved | VERIFIED_BY_OFFICIAL_DOCUMENTATION (secondary) |
| S12 | ITK-SNAP official site | https://www.itksnap.org/pmwiki/pmwiki.php | 4.6.0 (24 Nov 2026), 4.4.0 AI features, Qt6, DICOM/NIfTI | VERIFIED_BY_OFFICIAL_DOCUMENTATION |
| S13 | ITK-SNAP Wikipedia / NITRC / Guix | https://en.wikipedia.org/wiki/ITK-SNAP | GPL-3.0, C++, ITK, manual + level-set segmentation | VERIFIED_BY_OFFICIAL_DOCUMENTATION (secondary, three sources agree) |
| S14 | MITK docs (nightly) | https://docs.mitk.org/nightly/ | BSD-3-Clause, DKFZ, Workbench, not a certified medical product | VERIFIED_BY_OFFICIAL_DOCUMENTATION |
| S15 | MITK GitHub README | https://github.com/CBICA/MITK | BSD-3-Clause, cross-platform C++, twice-yearly releases | VERIFIED_BY_SOURCE_CODE |
| S16 | MITK command-line apps docs | https://docs.mitk.org/nightly/MITKCmdAppsPage.html | DICOM SEG, registration, file conversion apps | VERIFIED_BY_OFFICIAL_DOCUMENTATION |
| S17 | InVesalius GitHub repo | https://github.com/invesalius/invesalius3/ | GPL-2.0, Python/VTK/GDCM, 4,583 commits, 820 stars, feature list | VERIFIED_BY_SOURCE_CODE |
| S18 | InVesalius Wikipedia | https://en.wikipedia.org/wiki/InVesalius | GPL-2, CTI Brazil, 3D reconstruction, STL | VERIFIED_BY_OFFICIAL_DOCUMENTATION (secondary) |

---

## 7. Open items / conflicts to resolve before reuse decisions

1. **Horos maintenance:** S6 (4.0.1, healthy) vs S7 (site down, last installer-less release Apr 2024). Re-check horosproject.org and the GitHub Releases page directly before citing Horos as an actively maintained reference.
2. **InVesalius licence:** GitHub says GPL-2.0; SourceForge says GPLv3. Resolve with legal review; do not reuse code until resolved.
3. **MITK current version:** not confirmed in this pass; check docs.mitk.org / GitHub Releases before citing.
4. **3D Slicer point release:** 5.12.3 (22 Jul 2026) vs 5.12.4 (10 Sep 2026) in different Wikipedia snapshots; confirm from slicer.org before citing.
5. **Weasis regulatory status:** no FDA/CE clearance claim was found from the project itself; do not present Weasis as a cleared diagnostic device.
6. **All six are desktop, not web:** the reuse conclusion in §4 follows from this verified fact, not from a preference. The web-viewer engine decision (Cornerstone3D / OHIF / VTK.js / ITK-Wasm) belongs to Phase 5 architecture work, not to this research file.
