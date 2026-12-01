# Phase 1 — OHIF + Cornerstone3D Stack Research

**Project:** VIARA Imaging Workstation (standalone architectural unit)
**Date:** 2026-12-01
**Scope:** OHIF Viewers, Cornerstone3D (+ dicom-image-loader / dicom-parser), VTK.js — from official docs and GitHub only. Research only; no code was run, installed, or built.
**Context:** VIARA already runs Orthanc 24.3.5 + OHIF 3.12.6 via a backend DICOMweb gateway with study-scoped tokens. The new viewer must be standalone: own shell/UX, DICOMweb to any PACS, VIARA integration only via defined launch/auth contracts.

**Evidence key:** `VERIFIED_BY_OFFICIAL_DOCUMENTATION` / `VERIFIED_BY_SOURCE_CODE` / `VERIFIED_BY_PUBLIC_DEMONSTRATION` / `INFERRED` / `NOT_VERIFIED` / `NOT_ACCESSIBLE`. Nothing below marked INFERRED or NOT_VERIFIED is a commitment.

---

## 1. Source register

| # | Source (verbatim URL) | What it establishes | Evidence |
|---|---|---|---|
| S1 | https://github.com/OHIF/Viewers/releases | Latest activity is 3.14.0-beta pre-releases; newest seen 2026-11-30 is v3.14.0-beta.119 | VERIFIED_BY_SOURCE_CODE |
| S2 | https://ohif.org/release-notes/ | Latest stable labelled v3.13.0, July 2026 (Smart Scrollbar, New Study List, Appearance Themes & UI-next, Cornerstone 5.0); v3.12.0 Feb 2026; v3.11.0 Aug 2025; v3.10.0 Apr 2025 | VERIFIED_BY_OFFICIAL_DOCUMENTATION |
| S3 | https://docs.ohif.org/faq/general/ | OHIF is NOT FDA cleared / CE marked; NOT HIPAA compliant by itself; compliance is the user's responsibility; MIT licence does not block seeking clearance for a product built on it | VERIFIED_BY_OFFICIAL_DOCUMENTATION |
| S4 | https://github.com/cornerstonejs/cornerstone3D/ | Public repo, MIT licence, monorepo packages, WebGL + WASM decompression, DICOMweb out-of-the-box, OHIF downstream validation on every PR | VERIFIED_BY_SOURCE_CODE |
| S5 | https://docs.ohif.org/migration-guide/3p12-to-3p13/ | 3.13: pnpm workspaces (replaces yarn+lerna), Rspack v2 (replaces Webpack), minimum Node 24, DICOM video via Cornerstone viewport, mode extensibility changes | VERIFIED_BY_OFFICIAL_DOCUMENTATION |
| S6 | https://docs.ohif.org/migration-guide/3p13-to-3p14/ | 3.14 (beta): React 19.2.7, Cornerstone3D 5.12.0 → 5.17.0, multi-resolution volumes, 4D segmentation, published packages narrow to `@ohif/core`, `@ohif/ui-next`, `@ohif/i18n`, `@ohif/extension-default`, `@ohif/extension-cornerstone`, `create-ohif`, `@ohif/app` | VERIFIED_BY_OFFICIAL_DOCUMENTATION |
| S7 | https://v3-docs.ohif.org/migration-guide/3p13-to-3p14/multi-resolution-volumes/ | CS3D 5.17: multi-resolution volume textures, `coarseInterleavedRetrieveStages`, "Transient Low Fidelity" label, `RenderingCapabilities.webgl2` removed (use `RenderingCapabilities.webgl`), GPU presets (no preset = `high`, 32 GB — can crash mid-class devices; dev configs use `medium`) | VERIFIED_BY_OFFICIAL_DOCUMENTATION |
| S8 | https://www.kitware.com/vtk-js-v35-release/ | VTK.js v35: free for academic and commercial use, WebGL/WebGPU/WebXR, multi-image volume rendering, reslice label-outline rendering; VolView cited as a DICOM viewer built on it | VERIFIED_BY_OFFICIAL_DOCUMENTATION |
| S9 | https://raw.githubusercontent.com/rea-leaf/Viewers/master/README.md | OHIF README (mirror of repo README): zero-footprint PWA, DICOMweb, 2D/3D/MPR/MIP, labelmap + contour segmentation, RT STRUCT, SR/PDF, measurement tracking, extension system; "basis for many production and FDA-cleared viewers" | VERIFIED_BY_SOURCE_CODE |
| S10 | https://ohif.org/news/ | v3.13 (Jul 2026), v3.12 Contouring (Feb 2026), v3.11 Fusion/Ultrasound/RT (Aug 2025), v3.10 local AI segmentation (Apr 2025) | VERIFIED_BY_OFFICIAL_DOCUMENTATION |
| S11 | https://deepwiki.com/cornerstonejs/cornerstone3D/5.1-dicom-image-loader | Transfer-syntax → codec mapping for `@cornerstonejs/dicom-image-loader` (see §4; secondary summary of repo file `packages/dicomImageLoader/docs/TransferSyntaxes.md`) | INFERRED (secondary summary; authoritative file not opened directly) |
| S12 | https://npm.io/package/@cornerstonejs/dicom-codec | `@cornerstonejs/dicom-codec` 1.2.0 codec table incl. JPEG XL and HTJ2K | INFERRED (secondary registry mirror) |
| S13 | https://github.com/jmannau/vtk-js | VTK.js repo mirror page: BSD 3-Clause licence (fork page, not the official Kitware repo page) | INFERRED (secondary; re-check `github.com/Kitware/vtk-js` LICENSE before SBOM) |
| S14 | https://www.5cnetwork.com/compare/raddream-vs-ohif | OHIF: MIT, not FDA/CE per FAQ, MPR/MIP/volume/segmentation/RT STRUCT, needs own hosting + archive | VERIFIED_BY_PUBLIC_DEMONSTRATION (third-party comparison citing OHIF sources) |

---

## 2. Versions — what is current, what VIARA runs

| Item | Verified value | Evidence |
|---|---|---|
| OHIF latest stable | **v3.13.0** (July 2026) | VERIFIED_BY_OFFICIAL_DOCUMENTATION (S2) |
| OHIF 3.13 patch line | 3.13.9 / 3.13.10 reported published 2026-09-30 (newreleases.io) — not confirmed on the GitHub releases page in this pass | NOT_VERIFIED (secondary report only) |
| OHIF 3.12 line | 3.12.17 reported 2026-09-10 (security patches); 3.12.15/3.12.18 fix CVE-2026-118670 (dicom-pdf XSS) | NOT_VERIFIED (secondary report only; CVE fix versions from NVD/VulDB summaries) |
| OHIF 3.14 | **Beta only** — v3.14.0-beta.119, 2026-11-30 | VERIFIED_BY_SOURCE_CODE (S1) |
| OHIF in VIARA today | 3.12.6 (Phase 0, from VIARA repo — not re-verified here) | INFERRED (prior phase context) |
| Cornerstone3D paired with OHIF 3.13 | **5.0** (per OHIF release notes) | VERIFIED_BY_OFFICIAL_DOCUMENTATION (S2) |
| Cornerstone3D paired with OHIF 3.14 | **5.17.0** (from 5.12.0) | VERIFIED_BY_OFFICIAL_DOCUMENTATION (S6, S7) |
| Cornerstone3D standalone latest version | **NOT_VERIFIED** — not read from its releases page; secondary summaries conflict (4.6.1 / 4.20.0, stale). Do not quote a standalone version; pin via the OHIF pairing above | NOT_VERIFIED |
| VTK.js latest | **v35** (Kitware release post) | VERIFIED_BY_OFFICIAL_DOCUMENTATION (S8) |
| dicom-parser version used by the loader | 1.8.21 reported in secondary summary | INFERRED (S11) |

**Consequence:** VIARA's OHIF 3.12.6 is one stable line behind (3.13 is current stable) and has known patched CVEs in its line. Any OHIF-based path needs a planned upgrade; the 3.12 → 3.13 migration is a toolchain migration (pnpm, Rspack v2, Node ≥ 24), not a drop-in bump.

---

## 3. OHIF — architecture and capabilities

**Architecture (VERIFIED_BY_OFFICIAL_DOCUMENTATION / VERIFIED_BY_SOURCE_CODE):** React single-page web app, zero-footprint (nothing to install on the client), DICOMweb-native (QIDO-RS search, WADO-RS retrieve, WADO-URI, STOW-RS upload). Extension + mode + service system: core features are themselves extensions; modes are task presets (shipped modes named in the migration guides: `basic`, `longitudinal`, `segmentation`, `tmtv`, plus microscopy / dynamic-volume / video routes in the README demos). Rendering is Cornerstone3D. Auth is pluggable (OpenID Connect in the reference design; any data source / auth flow can be configured). UI is a standalone component library (`@ohif/ui-next` in 3.13+).

**Capabilities (VERIFIED_BY_SOURCE_CODE, S9; release notes S2/S10):**
- 2D stack viewing, MPR, MIP, 3D volume rendering, 4D / dynamic volume, PET/CT fusion (tmtv mode), ultrasound mode, whole-slide microscopy, DICOM video, ECG.
- Measurement tracking and annotations; segmentation as labelmaps and contours (3.12 added contour tools, combine/modify segments; 3.10 added in-browser AI segmentation; 3.14 beta adds 4D labelmaps).
- Hanging protocols, configurable layouts, linked/synchronised viewports, priors comparison, cine, hotkeys, i18n, offline use.
- DICOM Structured Reports and encapsulated PDF rendering; RT STRUCT / RTDOSE.
- Study list (redesigned in 3.13), theming / appearance, Smart Scrollbar (3.13).

**Exhaustive tool inventory (length/angle/area/ROI statistics, Cobb, etc.): NOT_VERIFIED** in this pass — not read from the official tools reference. Do not claim a tool list until it is read from `docs.ohif.org` / the extension-cornerstone source.

**Performance (VERIFIED_BY_OFFICIAL_DOCUMENTATION, S7):** CS3D 5.17 loads volumes coarse-first then refines (multi-resolution textures); a "Transient Low Fidelity" indicator is shown while a volume is incomplete and must not be disabled; GPU presets exist and the default `high` preset (32 GB) can crash mid-class devices. **No benchmark numbers were verified** — no time-to-first-image, frame-rate, or memory figures are claimed here (NOT_VERIFIED).

**Known limitations:**
- **Regulatory: NOT FDA cleared, NOT CE marked, NOT HIPAA compliant by itself** (S3). Using it (or Cornerstone) in a diagnostic product does not transfer any clearance; VIARA must own validation and any regulatory path. Commercial products built on OHIF have obtained clearance themselves — the platform does not prevent that.
- **No archive of its own:** OHIF needs a DICOMweb archive (Orthanc in VIARA's case) plus hosting, security, and maintenance — all VIARA's responsibility.
- **Native DICOM networking (C-ECHO/C-FIND/C-MOVE/C-STORE): INFERRED absent** — OHIF is documented as DICOMweb-native; no DIMSE service was found in the docs read. Do not assume it; confirm before any native-DICOM requirement.
- **Desktop/offline installer: INFERRED absent** — it is a web PWA; there is no desktop distribution in the sources read.
- **Security maintenance burden is real:** the 3.12 line needed security patches in Sep 2026 (CVE-2026-118670, dicom-pdf XSS; an SSRF fixed in 3.12.2). Pinning an old version and never upgrading is a risk, not a saving.
- **3.14 churn:** React 19, narrowed published packages, display-set storage moved to `@cornerstonejs/metadata`. Building on 3.14 beta now means tracking a moving API.

---

## 4. Cornerstone3D — engine, loaders, transfer syntaxes

**What it is (VERIFIED_BY_SOURCE_CODE, S4):** a set of MIT-licensed JavaScript/TypeScript libraries for web medical imaging; the rendering framework behind OHIF. Monorepo packages (from the README link table): `@cornerstonejs/core`, `tools`, `dicom-image-loader`, `adapters`, `ai`, `labelmap-interpolation`, `metadata`, `nifti-volume-loader`, `polymorphic-segmentation`. Claims: fast (WebGL rendering, WASM decompression), flexible (custom image/volume/metadata loading schemes), DICOMweb out-of-the-box. CI runs OHIF downstream validation (unit + Playwright e2e) against every Cornerstone PR — the two projects are tested together.

**Viewports (VERIFIED_BY_OFFICIAL_DOCUMENTATION, S6/S7 + README):** StackViewport (2D), VolumeViewport (3D/MPR, incl. oblique), volume rendering via VTK.js underneath. Multi-resolution volume textures and staged retrieval in 5.17. `RenderingCapabilities.webgl2` was removed in 5.17 — use `RenderingCapabilities.webgl`; do not specify WebGL2 as a hard requirement for a 5.17-based build.

**DICOM image loader + transfer syntaxes (INFERRED — secondary summary S11/S12, authoritative file not opened directly):**

| Transfer syntax | UID | Decoder |
|---|---|---|
| Implicit / Explicit VR Little Endian | 1.2.840.10008.1.2 / .1.2.1 | native (no codec) |
| Explicit VR Big Endian (retired) | 1.2.840.10008.1.2.2 | native |
| RLE Lossless | 1.2.840.10008.1.2.5 | built-in JS |
| JPEG Baseline 8-bit / 12-bit | …4.50 / …4.51 | codec-libjpeg-turbo-8bit / jpeg-lossless-decoder-js |
| JPEG Lossless | …4.57 / …4.70 | jpeg-lossless-decoder-js |
| JPEG-LS lossless / near-lossless | …4.80 / …4.81 | codec-charls (WASM) |
| JPEG 2000 lossless / lossy | …4.90 / …4.91 | codec-openjpeg (WASM) |
| HTJ2K | …4.201/202/203 | codec-openjph (WASM); newer `@cornerstonejs/dicom-codec` also lists JPEG XL (…4.110–112) |

Compressed codecs run in Web Workers (off the main thread). **Before committing to this table, open `packages/dicomImageLoader/docs/TransferSyntaxes.md` in the Cornerstone repo and re-verify** — this table is a secondary summary, and the newer `dicom-codec` package may supersede parts of it. Deflated Explicit VR Little Endian and MPEG video transfer syntaxes were not confirmed in this pass (NOT_VERIFIED).

**What Cornerstone3D does NOT do (INFERRED / NOT_VERIFIED):** it is a rendering + tools engine, not a viewer application. It provides no study list, no worklist, no hanging-protocol UI, no user management, no PACS storage, no reporting, no authentication, and no DICOM networking by itself — all of that is application work VIARA must build (or take from OHIF). It also does not provide a DICOM parser of its own; parsing is delegated to `dicom-parser` / `dcmjs` in the loader stack. Native DIMSE and DICOM print were not evidenced (NOT_VERIFIED).

---

## 5. VTK.js — brief alternative assessment

- **Version:** v35 (S8, VERIFIED_BY_OFFICIAL_DOCUMENTATION). **Licence:** BSD-3-Clause (S13, INFERRED — re-check the official `Kitware/vtk-js` LICENSE before SBOM). Kitware states it is free for academic and commercial use.
- **What it is:** a general scientific-visualisation library (WebGL/WebGPU/WebXR) — volume rendering, surface/mesh rendering, reslicing (incl. oblique and curviplanar), multi-image volume rendering and label-outline rendering added in v35. It is the 3D layer underneath Cornerstone3D, and the basis of VolView (a drag-and-drop DICOM web viewer with cinematic volume rendering).
- **When it beats Cornerstone:** only when VIARA needs a custom 3D pipeline outside DICOM workflows — cinematic volume rendering, custom shaders, surface/mesh work, WebGPU/WebXR, or a non-DICOM scientific visualisation. For ordinary DICOM 2D/MPR/measurement work it is the wrong layer to build on directly: no DICOM parsing, no DICOMweb, no measurement tools, no hanging protocols.
- **Reuse:** REFERENCE_ONLY as a direct dependency; it arrives transitively through Cornerstone3D anyway.

---

## 6. Licences and commercial redistribution

| Library | Licence (as evidenced) | Commercial redistribution note |
|---|---|---|
| OHIF Viewers | MIT (S3/S9/S14) | Permissive: commercial use, modification, redistribution allowed with licence notice. No fee, no per-seat cost. Does **not** confer FDA/CE/HIPAA compliance. Trademark "OHIF" is separate — a VIARA-branded product must not present itself as OHIF. |
| Cornerstone3D | MIT (S4) | Same as above. Transitive WASM codecs (CharLS, OpenJPEG, libjpeg-turbo, OpenJPH) carry their own licences — **each must be checked in the SBOM** before commercial shipment (NOT_VERIFIED here). |
| VTK.js | BSD-3-Clause (S13, INFERRED) | Permissive with attribution + no-endorsement clause. Re-check official LICENSE before SBOM. |
| dicom-parser / dcmjs | Not verified in this pass | NOT_VERIFIED — check before SBOM. |

**Requires legal review before shipment:** the full transitive licence list (codecs, VTK.js, dicom-parser/dcmjs, any OHIF extension reused), and the "no FDA/CE/HIPAA by itself" position in VIARA's own intended-use statement. Nothing in this file is legal advice.

---

## 7. Reuse classification

| Item | Classification | Rationale |
|---|---|---|
| `@cornerstonejs/core`, `tools`, `dicom-image-loader`, `adapters`, `polymorphic-segmentation`, `metadata` | **DIRECT_LIBRARY_DEPENDENCY** | MIT, actively maintained, pinned versions paired with a stable OHIF line; this is the rendering/measurement engine VIARA should build on |
| `@cornerstonejs/dicom-codec` (newer codec pack) | **REQUIRES_LEGAL_REVIEW** (then DIRECT_LIBRARY_DEPENDENCY if cleared) | Newer package; codec licences + JPEG XL/HTJ2K coverage not yet verified against VIARA's required transfer syntaxes |
| OHIF full application (`@ohif/app`, modes, extensions) | **REFERENCE_ONLY** | VIARA already ships OHIF 3.12.6 as an integration; the new unit must be a VIARA-owned shell, not a second OHIF fork. Reuse its *patterns* (DICOMweb data-source shape, hanging-protocol model, study-scoped token flow, measurement/segmentation adapters), not its app |
| OHIF `extension-cornerstone` / hanging-protocol definitions | **PERMITTED_CODE_REUSE** (MIT) — with attribution, and only where the code is taken, not the OHIF app identity | MIT allows it; but every reused piece must be vendored deliberately and listed in the SBOM, not pulled in as an unexamined dependency |
| VTK.js direct | **REFERENCE_ONLY** | Arrives via Cornerstone; direct use only for a custom 3D/CPR pipeline |
| `dicom-parser`, `dcmjs` | **REQUIRES_LEGAL_REVIEW** | Licences not verified in this pass |

---

## 8. What this means for VIARA's standalone viewer

**Recommended direction: build the standalone VIARA viewer on Cornerstone3D directly — not by forking the whole OHIF app, and not from a from-scratch engine.**

1. **Own shell, proven engine.** React 18 + TypeScript + Vite shell (matching VIARA's existing frontend stack) + `@cornerstonejs/*` 5.x as the rendering/measurement engine. VIARA owns the workspace, toolbars, hanging protocols, study/series browser, measurement persistence, and launch/auth — the parts that make it a VIARA product and sellable standalone.
2. **Pin to a stable pairing, not the newest beta.** Start from the **OHIF 3.13 / Cornerstone3D 5.0** pairing; evaluate 3.14 / CS3D 5.17 later as a deliberate upgrade (React 19 + API churn). Do not build on 3.14-beta. Plan the upgrade path for VIARA's existing OHIF 3.12.6 separately — it is a toolchain migration (pnpm, Rspack, Node ≥ 24).
3. **Reuse VIARA's existing integration seam.** The standalone viewer talks DICOMweb to PACS through the same pattern VIARA already uses: backend DICOMweb gateway, study-scoped short-lived bearer token, verified Study UID at launch, no study enumeration. For non-VIARA PACS, the same DICOMweb client points at the customer's QIDO/WADO roots with their auth — that is what makes it sellable standalone. No direct RIS database access, no shared-code coupling.
4. **Do not re-implement what Cornerstone already does:** 2D stack rendering, windowing, zoom/pan, volume/MPR, MIP, measurement tools, segmentation labelmaps/contours, and WASM codecs. VIARA's engineering effort goes into: calibrated measurement geometry and validation, hanging protocols per modality, prior-study comparison, key images/bookmarks, reporting integration, audit, Arabic/RTL UI, and performance on large studies.
5. **Mind the gaps that are VIARA's, not the engine's:** GPU presets and the low-fidelity indicator (mid-class devices can crash on the `high` preset — select a preset deliberately); transfer-syntax coverage must be re-verified from the loader source before committing; the exhaustive measurement-tool list, native DIMSE, mammography workflows, and benchmark numbers are all still NOT_VERIFIED and belong in Phase 2 / Phase 5, not in an architecture decision taken now.
6. **Regulatory honesty:** neither OHIF nor Cornerstone confers diagnostic clearance. The standalone viewer must carry its own intended-use statement and validation (Master Prompt Gate 8); shipping it as "diagnostic-ready" on the strength of these libraries alone would be false.

**Next steps:** (a) open `packages/dicomImageLoader/docs/TransferSyntaxes.md` and the OHIF tools reference to close the two NOT_VERIFIED items above; (b) Phase 5 architecture decision record (ADR) adopting Cornerstone3D 5.x + VIARA shell, with version pins and the DICOMweb/launch contract; (c) Milestone A vertical slice against the synthetic PACS corpus — import, decode, display, windowing, one calibrated measurement, validated against known ground truth.
