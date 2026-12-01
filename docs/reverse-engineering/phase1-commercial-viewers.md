# Phase 1 — Commercial DICOM Viewers (Docs-Only Research)

**Project:** VIARA Imaging Workstation — standalone architectural unit
**Date of research:** 2026-11-30 (pages crawled 2026-11-30, per tool output; OsiriX/RadiAnt/MedDream/MicroDicom pages)
**Method:** Official product documentation, official feature pages, official pricing pages only, via `browser.search` + `browser.open`. No software was downloaded, installed, run, or decompiled. No licence was bypassed. No RadiAnt / OsiriX MD / MedDream / MicroDicom install was available to this agent.
**Scope of this file:** Commercial viewers only (RadiAnt, OsiriX MD, MedDream, MicroDicom). Open-source references (OHIF, Weasis, Horos, 3D Slicer) are a separate Phase 1 file and are NOT covered here, except where an official page mentions them.

## Evidence classification

- **VERIFIED_BY_OFFICIAL_DOCUMENTATION** — stated on the vendor's own page read in this pass (URL in §6).
- **VERIFIED_BY_PUBLIC_DEMONSTRATION** — shown in an official demo/video linked from a vendor page read in this pass. None claimed in this file: no demo was watched.
- **INFERRED** — a reasonable reading of official wording, labelled as such; never treated as a tested fact.
- **NOT_VERIFIED** — claimed by a third party, or plausible, but not confirmed on an official page read in this pass.
- **NOT_ACCESSIBLE** — the official source was not reached, or the information is not published there.

**Standing warning:** every capability below is a *vendor claim as documented*, not a tested fact. Marketing superlatives ("most widely used", "ultrafast", "unique experience") are vendor wording and are not evidence of performance. No performance comparison in this file is a measured comparison — where a vendor publishes its own timing table (OsiriX MD vs Lite), that is reported as a vendor-published table, not an independent result. Nothing here establishes diagnostic suitability for VIARA; regulatory status is reported exactly as the vendor states it, and where the vendor states nothing, this file says so.

---

## 1. RadiAnt DICOM Viewer — Medixant (Poland)

**Form:** Windows desktop application. **Latest version seen:** 2026.1 (7 Aug 2026, per official homepage search snippet; security fix for an out-of-bounds write). **Vendor site:** radiantviewer.com.

### 1.1 What the official feature page states
**VERIFIED_BY_OFFICIAL_DOCUMENTATION** — `http://www.RadiAntViewer.com/store/features/std/`

- **Platform / footprint:** Windows 7/8/8.1/10/11; native ARM 64-bit version; no .NET/Java dependencies; installer 7 MB, installed size 10 MB. 32- and 64-bit builds, multi-core optimised. Minimum: 1 GHz CPU, 1 GB RAM, 1024×768. Recommended: Windows 10/11, 3 GHz 4+ cores, 4 GB RAM (8 GB for 3D), fast SSD, 1920×1080, NVIDIA 10-series or newer for GPU-accelerated 3D VR/MPR.
- **Performance behaviour (vendor claim):** asynchronous reading — browse images while a study is still opening; advanced memory management for concurrent opening of studies with thousands of images. *Not tested here.*
- **Modalities / formats:** CR, DX, MG, CT, MR, PT, US, XA, NM, SC, SR. Monochrome and colour; static and dynamic sequences. Uncompressed (little/big endian, implicit/explicit VR); compressed RLE, JPEG Lossy, JPEG Lossless, JPEG 2000, JPEG-LS. Structured Reports, Encapsulated PDF, MPEG-4/MPEG-2 DICOM video.
- **Access / sources:** CD/DVD/Blu-ray, local and network folders, USB drives, ZIP archives (unencrypted/encrypted). PACS search and download of studies or selected series; accept and display studies pushed from other PACS locations.
- **Local archive:** local database, multiple databases supported, import from disc/folder/USB/ZIP/PACS, organise by keywords, export study list to CSV.
- **Basic tools:** fluid zoom/pan; brightness/contrast (window level/width); negative mode; CT window presets (lung, bone, etc.) plus custom presets and precise values with SUVbw support for PET; rotate 90/180, flip H/V; image filters (sharpen, smooth, edge, emboss); CINE with adjustable fps; DICOM overlays; searchable DICOM tag browser.
- **Measurements / ROI:** segment length; manual calibration; calibrated regions in ultrasound; mean/min/max (e.g. HU in CT, SUVbw in PET) within circle/ellipse and its area; area and perimeter of a closed polygon; open-polygon length; angle; Cobb angle; deviation distance; arrow and pencil (freehand) annotation tools.
- **Comparison:** compare multiple series in same or different windows; automatic synchronisation between series in the same plane (same study only, per footnote); manual synchronisation between series from different studies with similar orientation; cross-reference lines; 3D cursor; split multi-sequence series into separate panels.
- **Advanced tools:** 2D MPR (orthogonal); 3D MPR (oblique) with MIP / MinIP / Avg modes; 3D VR (volume rendering) with 3D snapshots and quick/advanced snapshot-based videos; export 3D models to STL; GPU acceleration for 3D VR and 3D MPR/MIP (64-bit only, supported NVIDIA card required); fusion of series across modalities (e.g. PET-CT) or protocols (e.g. MR T1/T2–DWI); time-intensity curves (TIC, e.g. breast MRI); DSA mode with auto/manual pixel-shift, split mask and magic mask.
- **Export:** DICOM to JPEG/BMP images, MP4/WMV movies, original format; copy to Windows clipboard; send studies to PACS locations (requires the DCMTK add-on package, per footnote). Footnote: secondary images from MPR, 3D VR, Fusion, or TIC **cannot** be exported to DICOM files.
- **Interface / integration:** simple interface, full-screen and distraction-free modes, multi-touch (Windows 8/8.1/10/11), multilingual interface — 30+ community translations (English and Polish shipped; Arabic is listed among community translations, with a note that not all translations are updated for the newest version); customisable keyboard shortcuts; third-party integration via command-line arguments and the `radiant://` URL protocol.

### 1.2 PACS / DICOM networking
**VERIFIED_BY_OFFICIAL_DOCUMENTATION** (feature page, as above): PACS client — search/download studies or selected series, accept pushed studies, send studies to PACS (DCMTK add-on). **NOT_VERIFIED in this pass:** the exact DICOM service list (C-ECHO/C-FIND/C-MOVE/C-STORE) is *not* spelled out on the feature page read; third-party summaries list those services, but that is NOT_VERIFIED here. Do not cite it as official.

### 1.3 Licence / price — as stated officially
**VERIFIED_BY_OFFICIAL_DOCUMENTATION** — `https://www.radiantviewer.com/store/pricing/`
- Subscription plan, per PC (one client terminal), time-based: access + all updates for the prepaid term; after expiry a new plan is required. Manual renewal only (no auto-renewal). 1 month 5 EUR, 3 months 11 EUR, 6 months 20 EUR, 1 year 39 EUR, 2 years 76 EUR, 3 years 111 EUR, 5 years 179 EUR (1 PC; volume discounts for 2–5, 6–15, >15). Early-renewal bonus adds 20% of the current plan length.
- CD/DVD edition: permanent licence, 399 EUR per recorder, 12 months of free updates; maintenance renewal 80 EUR/recorder. This edition is for distributing studies on disc/USB media, not for general installation.
- Prices in EUR, excluding local taxes/customs; vendor reserves the right to change the offer. Prices change — re-check before quoting.

### 1.4 Regulatory status
**NOT_VERIFIED from the official pages read in this pass.** The feature and pricing pages read here make **no FDA clearance and no CE marking claim** for RadiAnt. Secondary sources (not the vendor pages read) report that RadiAnt's licence terms state it is not certified as a medical product and must not be used for diagnostic/therapeutic decisions — that is **NOT_VERIFIED** here and must be checked directly against the current licence terms before any diagnostic claim is made or denied. Do not present RadiAnt as diagnostic-cleared, and do not present the secondary claim as verified either.

### 1.5 Known limitations — as stated officially
**VERIFIED_BY_OFFICIAL_DOCUMENTATION** (footnotes on the feature page): MPR/3D VR/Fusion/TIC secondary images cannot be exported to DICOM; PACS send needs the DCMTK add-on; GPU acceleration needs 64-bit + supported NVIDIA card; automatic series synchronisation only within the same study. Windows-only (no macOS/Linux native version stated).

### 1.6 What RadiAnt teaches VIARA
- **Speed as a feature, not a slogan:** async loading, browse-while-loading, and a tiny install footprint are the core of its reputation. VIARA's standalone viewer should define the same budgets explicitly (time to first image, time to interactive, study with N images) and measure them — RadiAnt's *claims* are not VIARA's evidence.
- **The 2D toolset is the product:** windowing presets, calibration, HU/SUV ROI stats, Cobb angle, synchronised comparison, cross-reference lines and a 3D cursor cover most daily reading before any 3D is opened. Milestone B should be this list, not a 3D showcase.
- **Integration by URL protocol + CLI:** `radiant://` and command-line launch is a cheap, robust RIS-launch pattern. VIARA already has a study-scoped token launch for OHIF; the standalone viewer should keep an equivalent, documented launch contract.
- **Honest export limits:** RadiAnt documents what *cannot* be exported to DICOM. VIARA should do the same for derived/MPR/3D images.

---

## 2. OsiriX MD — Pixmeo (Switzerland)

**Form:** macOS-only desktop workstation. **Vendor site:** osirix-viewer.com. **Price seen on the official page:** from $69.99/mo.

### 2.1 What the official page states
**VERIFIED_BY_OFFICIAL_DOCUMENTATION** — `https://www.osirix-viewer.com/osirix/osirix-md/`

- **Positioning (vendor wording):** "certified for clinical use", "most widely used medical images viewer in the world" — the second phrase is a marketing claim, **not verified**.
- **Platform:** Apple Mac only; macOS 12–27 (page lists 12, 13, 14, 15, 26, 27; 27 "Golden Gate" recommended); Intel and Apple Silicon builds; minimum 6 GB RAM; install in under 5 minutes (vendor claim).
- **2D viewer:** high-quality interpolation, Retina support; Key Images and ROIs (lines, polygons, 3D ball) saved in the database; convolution filters (bone, lung); 4D images (cardiac, perfusion) and parametric images (PET-CT); hanging protocols with multi-screen support.
- **3D post-processing:** MPR; 3D rendering — MIP, volume rendering, surface rendering; curved planar reconstruction (3D-MPR) to follow organs such as aorta or bronchi; export 3D reconstructions as movies and archive them on PACS.
- **Formats:** DICOM plus non-DICOM (LSM, BioRadPIC, TIFF, ANALYZE, PNG, JPEG, PDF, QuickTime, AVI, MPEG, and more). Reads all DICOM fields (e.g. radiation dose, image position, referring physician).
- **Database / networking:** SQL database to store and index images, "several millions of images" (vendor claim); DICOM Network protocol to PACS — "supports all the compression algorithms and transfer syntaxes" (vendor wording, no enumerated list on the page read); send/receive DICOM files; print on DICOM printers; export to CD/DVD/USB with a stand-alone cross-platform viewer.
- **Performance (vendor claim):** multi-core and GPU optimised; asynchronous reading — images display immediately even for very large series. *Not tested here.*
- **Extensibility:** dynamic plugin architecture; plugins can access image pixels as 32-bit float, create/manage windows, use the Cocoa framework including OpenGL views. Vendor comparison: "a plugin is faster than IDL, and easier than ImageJ" — marketing, not evidence.
- **MD vs Lite (official comparison table on the same page):** MD is FDA-cleared and CE IIa labelled; Lite is a free demo with "NOT FOR MEDICAL USAGE" on all images, demo-limited 3D MPR / curved MPR / 3D rendering / local database / web server / DICOM services / PET-CT / 32-bit pipeline / JPEG2000, 2 DICOM nodes max, 2 web-server nodes max. MD: unlimited DICOM nodes, unlimited web-server users, 500+ image series.
- **Vendor-published performance table (MD vs Lite, same page):** e.g. 3D region-growing segmentation of a colonic CT (965 images, 1 mm) 22 s Lite vs 5 s MD; bone-removal segmentation in 3D VR (1,020 images) 128 s vs 31 s (iMac) and 38 s vs 9 s (Mac Pro); 360° 3D VR rotation 138 s vs 85 s; large-series loading 1,400 vs 6,500 images (Mac Pro). **This is a vendor-published table on the vendor's own page — it is NOT an independent benchmark, and the hardware/configurations are the vendor's. Do not quote it as "OsiriX is 4.4× faster" without that qualification.**

### 2.2 Segmentation / reconstruction claims
**VERIFIED_BY_OFFICIAL_DOCUMENTATION** (as claims): 3D region-growing segmentation (the vendor table's test case), MPR, curved MPR, MIP / volume / surface rendering. **NOT_VERIFIED:** the exact ROI/segmentation tool inventory (threshold, brush, region growing parameters, DICOM SEG export) is not enumerated on the page read — do not infer a full segmentation suite from the table alone. Plugin-based segmentation is plausible via the plugin API (**INFERRED** from the plugin description, not verified as a shipped tool).

### 2.3 PACS / DICOM networking
**VERIFIED_BY_OFFICIAL_DOCUMENTATION** (as claims): "complete integration with any PACS", DICOM Network protocol, send/receive, DICOM print. **NOT_VERIFIED:** exact service list (C-ECHO/C-FIND/C-MOVE/C-STORE/C-GET), DICOMweb support, and transfer-syntax enumeration are not spelled out on the page read.

### 2.4 Licence / price — as stated officially
**VERIFIED_BY_OFFICIAL_DOCUMENTATION:** "OsiriX MD from $69.99/mo" on the official page. **NOT_VERIFIED:** whether that is per seat, what tiers exist, and whether older perpetual pricing ($699 / $199 per year, seen in third-party pages) is still offered — third-party figures conflict with the current official page and are not used here. Re-check the official page before quoting.

### 2.5 Regulatory status — as stated officially
**VERIFIED_BY_OFFICIAL_DOCUMENTATION:** "cleared by the FDA, as a Class II Medical Device, for diagnostic imaging in medicine" and "complies with European Directive 93/42/EEC concerning medical devices (CE labeled)", regarded as a Class IIa product under that directive. The directive reference (93/42/EEC) is the vendor's wording; the EU MDR has superseded that directive — the page's wording is reported as-is, not updated by this file. **NOT_VERIFIED:** applicability to any specific jurisdiction (including Egypt), the 510(k) number, or the current certificate — none of those appear on the page read.

### 2.6 Known limitations — as stated officially
**VERIFIED_BY_OFFICIAL_DOCUMENTATION:** macOS only; 6 GB RAM minimum; macOS 12 minimum. **INFERRED:** a Windows/Linux radiology centre cannot use it as its primary workstation — this is a direct consequence of the stated platform limit, and it is the single most important strategic contrast with VIARA (web-based, platform-neutral).

### 2.7 What OsiriX MD teaches VIARA
- **The workstation, not the viewer:** local SQL database with millions of images, Key Images + ROIs persisted, hanging protocols across multiple screens, CD export with a portable viewer. VIARA's standalone viewer needs the same "reading-room" persistence story (annotations, key images, presentation state), not just pixels.
- **Curved MPR as a differentiator:** following a vessel/airway is the advanced-reconstruction feature that separates a workstation from a viewer. It belongs in Milestone E, with its own validation (centreline sampling, orientation, measurements) — not in the MVP.
- **Plugin architecture as a product decision:** an open extension point (pixels as 32-bit float, own windows) is how a viewer becomes a platform. VIARA should design the tool/extension seam early, even if no plugins ship in v1.
- **Regulatory clarity as a feature:** MD vs Lite is a clean, public split — certified vs "NOT FOR MEDICAL USAGE" watermarked demo. VIARA should keep the same discipline: never blur engineering readiness and diagnostic authorisation.

---

## 3. MedDream DICOM Viewer — MedDream, UAB (Lithuania)

**Form:** Web-based, HTML5, zero-footprint viewer (browser) + application server; white-label / OEM component. **Vendor site:** meddream.com. **Regulatory claim (vendor):** FDA 510(k) cleared (K222320) for diagnostic use including mammography; CE Class IIb certified.

### 3.1 What the official pages state
**VERIFIED_BY_OFFICIAL_DOCUMENTATION** — `https://meddream.com/products/meddream-dicom-viewer/` and `https://meddream.com/products/meddream-dicom-viewer/radiology-viewer/` and `https://meddream.com/products/meddream-dicom-viewer/viewer-integration/`

- **Architecture:** viewer component runs in the browser with no client installation; a MedDream application server handles communication with HIS/RIS/PACS/VNA/EMR and prepares images for streaming. Deployable on-premise, cloud, or hybrid; on Google, Amazon (AWS), Microsoft, Oracle, Alibaba clouds. Responsive design — desktop, tablet, smartphone.
- **Integration model (the closest analogue to VIARA's standalone unit):** vendor-neutral; integration via URL, Communication API, or Viewport API; token-based launch by Patient UID, Study UID, or Accession Number; integrates with PACS/VNA, HIS/RIS, EHR/EMR, Telemedicine, Patient Portals, eHealth, Cloud, CAD, AI platforms. Compatible PACS named on the official pages: MedDream PACS, PacsOne, Orthanc, dcm4chee, Conquest, ClearCanvas, plus cloud DICOM services (Google Cloud Healthcare, Azure Health Data Services, AWS HealthImaging / S3). DICOMweb protocols for cloud retrieval — "no proprietary connectors" (vendor wording).
- **Modalities / specialties (vendor claim):** universal multimodality — radiology, cardiology, ultrasound, surgery, endoscopy, ophthalmology, orthopedics, dentistry, digital pathology, mammography, AI data. ECG, video (MPEG-2/MPEG-4), PDF, SR, PR (Presentation State), non-DICOM (BMP/JPG/TIFF/MPEG/PDF/TXT).
- **Transfer syntaxes (viewer integration page):** Implicit/Explicit Little Endian, JPEG, JPEG-LS, JPEG 2000, RLE, MPEG-2, MPEG-4.
- **2D / radiology toolset:** window/level (mouse or presets), pan, zoom, scroll (wheel/drag/keyboard), rotate/flip with revert, magnifier, ROI window/level is listed for MicroDicom, not MedDream — do not conflate. Cine / multiframe; reference lines (scout lines); crosshair; VOI LUT; histogram with Y-axis zoom; colour palette; pixel interpolation (5 methods listed: Linear, Bicubic, Bicubic spline (default), Linear (WebGL), Lanczos); rulers; orientation labels; info labels.
- **Measurements (extensive, vendor-listed):** line, angle, Cobb angle, polyline, area, ellipse, rectangle, volume (2D area spun around an axis), height difference, CTR (cardiothoracic ratio), flatfoot, goniometry, TT-TG distance, HTO angles, spine labelling, vertebra angle, time-intensity curve, ROI (stored per study instance), closed polygon, flexpoly, pencil, arrow, text, myocardium ROI (repulsor/brush), continuous measurement, intensity (HU at a point), calibration line, show-angles, delete/save annotations. ROI statistics: min/max/mean/standard deviation, HU.
- **Segmentation:** free-drawing contour segmentation with adjustable radius/sensitivity, 2D and 3D modes; bounding-box annotation (2D/3D).
- **Layouts / workflow:** layouts up to 16 instances at once; panels up to 6; thumbnails (repositionable); full screen; multi-image/series; split-view; related studies; multiple studies; multi-monitor support; hanging protocols (with previous/next/quick-save, save workspace state per study and user); patient history with filters including a year filter; preload series/study; linked scrolling (Disabled/Manual/Automatic/Distance modes); sync windowing, sync actions (windowing, palette, pan, zoom), sync multiframe; align & lock; quadrant zoom and fit-to-image for mammography.
- **MPR / MIP / 3D:** orthogonal MPR (axial/coronal/sagittal); axial/coronal/sagittal MPR; MIST MIP (axial/coronal/sagittal MIP); oblique MIST with MIP/MinIP/AVG, slab thickness (8 options + default/scroll), 3D rendering (rotation, pan, zoom, windowing, transfer-function presets, copy viewport to clipboard); curved MPR (CPR); MPR/MIP/3D comparison; 4D series construction; PET-CT/MR/NM fusion, advanced PET fusion (multiple PET reconstructions); digital subtraction (DSA mask for XA); spin of sagittal/coronal reconstructions; montage (secondary capture in a new series); Key Objects (KO); CAD marks on mammography; DICOM overlay.
- **Cardiology / ECG:** dedicated ECG module — measurements (mV, s, bpm), QT/QTc (Bazett), heart rate with interval variance, QRS axis, ECG parameters from DICOM data in the viewport, side-by-side ECG comparison, ECG print with templates, selectable Hz noise filter; cardiac volume (Simpson's rule on 2D ultrasound).
- **Supporting functions:** search, comparison study, report writing/storing/viewing with templates, image print, DICOM print (via third-party software; compatible with MedDream PACS, PacsOne, Orthanc, dcm4chee v2/v5), forward studies to DICOM partners, export (multiple studies, CD/DVD), anonymise and share (via DICOM Library), DICOM upload (files/directories/ZIP, web plugin), study update tracking from PACS (MedDream PACS, PacsOne, Query/Retrieve, dcm4chee v2/v5, Orthanc), plugins (links to external systems), Live Share (real-time diagnostic sharing / conference mode), presenter tools (fading line/arrow, laser pointer, whiteboard), MS Teams/Zoom integration (plugin-based).
- **White-label / OEM:** logotype, system name, colour scheme, contact details customisable; theme switch (default red to blue in one click, per the radiology page). The vendor positions MedDream explicitly as a certified viewer that vendors/OEMs can embed under their own brand *instead of building or certifying a viewer themselves* — this is the direct commercial alternative to VIARA building its own viewer, and it must be weighed as such (see §5).
- **Security (vendor claim):** ISO/IEC 27001:2022 certified (company), annual third-party penetration tests. *Not independently verified here.*

### 3.2 PACS / DICOM networking
**VERIFIED_BY_OFFICIAL_DOCUMENTATION:** vendor-neutral PACS/VNA integration; DICOMweb for cloud; PACS Server (separate product) supports C-STORE, C-FIND, C-GET, C-MOVE; viewer integration with Orthanc and others named above. **NOT_VERIFIED:** whether the *viewer alone* (without MedDream PACS Server) speaks native DICOM networking (C-FIND/C-MOVE) or only DICOMweb/URL/API via its server — the pages describe the server as the component that "handles communication with the hospital systems", which suggests the latter, but the pages do not state it unambiguously. Do not assume native DIMSE in the viewer.

### 3.3 Licence / price
**NOT_ACCESSIBLE / NOT_VERIFIED:** no price is published on the pages read; the viewer page says "Download and try for free … Contact Us" and "contact our sales team" for quotes. Commercial licence, sold to vendors/OEMs/integrators/resellers/providers. Do not quote a price.

### 3.4 Regulatory status — as stated officially
**VERIFIED_BY_OFFICIAL_DOCUMENTATION (as a vendor claim):** "FDA 510(k) cleared (K222320) for diagnostic use, including mammographic images" and "CE Class IIb certified as a medical device" (MDR). Also listed: registered in Canada, Brazil (ANVISA), Colombia (INVIMA), UK (MHRA), Switzerland (Swissmedic), France, Serbia, Bosnia and Herzegovina, Australia (TGA), Singapore, Malaysia, Thailand, Morocco. **NOT_VERIFIED:** the 510(k) clearance and CE certificate were not checked against the FDA/CE databases in this pass; Egypt (EDA) registration is not listed. The claim is reported as the vendor's claim, not as an independently verified fact.

### 3.5 Known limitations — as stated officially
None enumerated as limitations on the pages read. **INFERRED gaps:** no public pricing; the full feature list is deferred to a "Specification file" / User Guide not read in this pass; specialty tools (ECG, mammography, pathology) are separate surfaces, not one uniform toolset. Do not present the absence of a limitations section as "no limitations".

### 3.6 What MedDream teaches VIARA
- **This is the reference architecture for VIARA's standalone unit:** a zero-footprint web viewer + a server that talks to PACS/RIS + three integration seams (URL, Communication API, Viewport API) + token launch by Study UID / Patient UID / Accession. VIARA already has two of these pieces (Orthanc + a DICOMweb gateway + study-scoped tokens for OHIF); the standalone viewer should formalise the same three seams as its public contract.
- **White-label is a product decision, not a skin:** logotype, system name, colour, contact details — and, for VIARA, Arabic/RTL as a first-class locale, not a community translation.
- **Hanging protocols + workspace state are workflow, not chrome:** previous/next/quick-save protocol, per-study per-user workspace state, patient history with year filter, linked scrolling modes (Disabled/Manual/Automatic/Distance). These are the features that make a viewer fast in a reading room.
- **Specialty depth is a roadmap, not a launch list:** ECG, mammography (quadrant zoom, fit-to-image, CAD marks), cardiology volumes, orthopaedic measurements (CTR, TT-TG, HTO, goniometry) are each a verified capability with their own validation. VIARA should ship radiology-core first and gate each specialty separately.
- **The buy-vs-build question is real:** MedDream exists precisely so vendors do not have to build/certify a viewer. VIARA's decision to build must be justified on the record (own UX, own roadmap, no per-seat OEM dependency, Arabic-first) — not assumed.

---

## 4. MicroDicom DICOM Viewer

**Form:** Windows desktop application, lightweight. **Vendor site:** microdicom.com. **Licence:** free for non-commercial use; commercial use requires a store licence.

### 4.1 What the official pages state
**VERIFIED_BY_OFFICIAL_DOCUMENTATION** — `https://www.microdicom.com/dicom-viewer.html` and `https://www.microdicom.com/dicom-viewer-user-manual/features.html`

- **Positioning (vendor):** fast, lightweight, intuitive; "over 18 years of active development", "over 2 million downloads", interface in 40+ languages, no advertisements. Download counts and age are vendor claims, not verified.
- **Sources:** DICOM files, folders, DICOMDIR with patient list for the whole disc; patient CDs/DVDs, USB, network folders; ZIP files including password-protected ZIP; drag & drop; double-click in File Explorer; JPEG/BMP/PNG/GIF/TIFF as input; DICOMDIR patient list; scan for DICOM images; DICOM Anonymizer; edit DICOM tags; command line for automated conversion, anonymisation, copy and download from PACS.
- **Formats:** uncompressed, RLE, JPEG Lossy, JPEG Lossless, JPEG 2000 Lossy and Lossless; Structured Reports, Encapsulated PDF, MPEG-2 and MPEG-4 video.
- **View / measure / annotate:** window/level with presets, own presets, ROI window/level (auto-fit contrast to a drawn rectangle); zoom, pan, scroll, rotate, flip, invert; cine loop (US, angiography); measurements — distance, angle, Cobb angle, rectangle, ellipse, freehand, open and closed curve, calibration; annotations — arrow, text, spine labelling, hide area; ROI statistics — mean, median, minimum, maximum, standard deviation; HU density; SUVbw for PET; image filters (blur, edge, sharpness, morphological); full-screen; multi-touch; customisable toolbars and preferences; DICOM tag display/edit with favourite-tags list.
- **Comparison:** split screen to compare series from the same or different studies; synchronised by slice position, zoom, pan and windowing; reference lines.
- **MPR / 3D:** MPR in axial, coronal, sagittal and oblique planes; 3D MPR with MIP, MinIP and AVG and adjustable slab thickness; 3D volume rendering of CT and MR series with presets, clipping and scalpel tools; measurements and annotations on the 3D surface; export 3D model to STL and 3D movies to MP4; PET-CT and PET-MR fusion.
- **PACS / DICOMweb:** PACS client — search, download, send and receive with C-ECHO, C-FIND, C-MOVE, C-GET and C-STORE, and DICOMweb QIDO-RS, WADO-RS, STOW-RS. A DICOM Conformance Statement is referenced on the page (not read in this pass — **NOT_VERIFIED** in detail).
- **Local database:** import studies from CD/DVD, USB, local/network folders; study status (Unread, In Progress, Reviewed, Urgent, Signed).
- **Export / convert / print:** DICOM to JPEG/BMP/PNG/GIF/TIFF; to MP4/AVI/WMV video; tags to text/CSV/JSON; image formats to DICOM (single or batch); clipboard; selected-region screen capture; standard-printer printing, several images per page.
- **Anonymise / edit:** DICOM anonymizer; view/edit tags; hide patient information in exported/printed images.
- **Editions:** installer (32/64-bit Windows); portable ZIP (runs from USB without installation); CD/DVD/USB autorun version for discs given to patients/doctors; runs on macOS with Wine (per the vendor page).
- **System requirements:** Windows 7/8/8.1/10/11; x86/x64; "No special hardware is needed. A graphics card is used automatically for 3D when it is available."

### 4.2 Licence / price
**VERIFIED_BY_OFFICIAL_DOCUMENTATION (in part):** free for non-commercial use; commercial use via the Online Store. **NOT_VERIFIED:** the commercial price — no price is stated on the pages read.

### 4.3 Regulatory status — as stated officially
**VERIFIED_BY_OFFICIAL_DOCUMENTATION:** "This program has no CE mark (EU), no FDA approval (USA), and no other national or international approval as a medical device. It must therefore not be used for clinical purposes or to affect patient management in any way." This is stated verbatim in substance on the vendor's own feature page. It is the clearest regulatory statement of the four products in this file.

### 4.4 Known limitations — as stated officially
The regulatory statement above is itself the limitation: not for clinical use. Windows-native (macOS only via Wine, per the vendor page). **INFERRED:** as a lightweight desktop viewer it has no server component, no multi-user workflow, and no RIS/reporting integration on the pages read — do not assume those exist.

### 4.5 What MicroDicom teaches VIARA
- **The floor, not the ceiling:** the complete 2D + MPR + 3D + PACS-client + anonymiser + local-database checklist is achievable in a small Windows app. If VIARA's standalone viewer cannot match this list in its core, it is behind the free floor.
- **ROI window/level and favourite tags are small, high-value UX:** auto-fit contrast to a drawn rectangle, and a favourite-tags list, are the kind of one-line features radiologists actually use daily.
- **Study status in the local database (Unread / In Progress / Reviewed / Urgent / Signed)** is a minimal worklist state machine. VIARA's viewer should carry study status from the RIS worklist instead of inventing a parallel one.
- **Regulatory honesty as a template:** MicroDicom's plain "no CE, no FDA, must not be used for clinical purposes" is the standard VIARA should hold itself to until Gate 8 is independently passed.

---

## 5. Capability table (docs-based only)

Legend: ● stated on the official page read · ◐ stated in part / ambiguous · ○ not stated on the official page read · — not applicable / not claimed. "Stated" means vendor claim, not tested fact.

| Capability | RadiAnt | OsiriX MD | MedDream | MicroDicom |
|---|---|---|---|---|
| Form | Windows desktop | macOS desktop | Web (HTML5, zero-footprint) + server | Windows desktop |
| Modalities (as listed) | CR DX MG CT MR PT US XA NM SC SR | CT MR US X-ray (all DICOM, per page) | Multimodality; radiology, cardio, US, mammo, pathology, AI | CT MR US X-ray PET-CT |
| Local files / folders / DICOMDIR | ● | ● (CD/USB) | ○ (upload via plugin) | ● |
| ZIP / CD / USB import | ● | ● | ○ | ● |
| Native DICOM networking (C-FIND/C-MOVE/C-STORE) | ● PACS client (exact services NOT_VERIFIED) | ● (exact services NOT_VERIFIED) | ◐ via PACS Server (C-STORE/FIND/GET/MOVE); viewer alone NOT_VERIFIED | ● C-ECHO/FIND/MOVE/GET/STORE |
| DICOMweb (QIDO/WADO/STOW) | ○ not stated | ○ not stated | ● (cloud DICOMweb) | ● QIDO/WADO/STOW |
| Local study database / archive | ● (multiple DBs) | ● (SQL, millions) | ○ (via PACS/VNA) | ● (status workflow) |
| 2D: zoom/pan/window/rotate/flip/cine | ● | ● | ● | ● |
| Window presets + custom presets | ● | ◐ (filters; presets NOT_VERIFIED) | ● | ● |
| Measurements: length/angle/Cobb | ● | ◐ (ROI lines/polygons; Cobb NOT_VERIFIED) | ● (+CTR, TT-TG, HTO, goniometry, spine) | ● |
| ROI stats (HU, SUV, mean/min/max/SD) | ● (HU, SUVbw) | ◐ (ROI density, per tutorials — NOT_VERIFIED on official page) | ● (HU, min/max/mean/SD) | ● (HU, SUVbw, median) |
| Calibration / US calibrated regions | ● | ○ | ● (calibration line) | ● (calibration) |
| Comparison / sync / reference lines / 3D cursor | ● | ○ not stated | ● (sync, reference lines, crosshair) | ● (sync, reference lines) |
| Hanging protocols | ○ not stated | ● (multi-screen) | ● (prev/next/quick-save, workspace state) | ○ not stated |
| 2D MPR (orthogonal) | ● | ● | ● | ● |
| 3D MPR oblique + MIP/MinIP/Avg | ● | ● (MPR; MIP/VR/surface) | ● (oblique MIST, slab) | ● |
| 3D volume rendering | ● (GPU) | ● | ● | ● |
| Curved MPR (CPR) | ○ not stated | ● | ● | ○ not stated |
| Fusion (PET-CT / multi-modality) | ● | ● (PET-CT, SPECT-CT) | ● (PET-CT/MR/NM) | ● (PET-CT/MR) |
| Segmentation | ○ not stated | ● (3D region growing, per vendor table) | ● (free-draw, 2D/3D, bounding box) | ○ not stated |
| Time-intensity curve | ● | ○ not stated | ● | ○ not stated |
| DSA | ● | ○ not stated | ● (mask for XA) | ○ not stated |
| ECG / cardiology module | ○ not stated | ○ not stated | ● (dedicated ECG) | ○ not stated |
| Mammography tools | ○ not stated | ○ not stated | ● (quadrant zoom, fit-to-image, CAD marks) | ○ not stated |
| Key images / bookmarks | ○ not stated | ● (Key Images) | ● (Key Objects) | ○ not stated |
| Annotations saved / presentation state | ◐ (pencil/arrow; persistence NOT_VERIFIED) | ● (ROIs saved in DB) | ● (save/display annotations) | ◐ (annotations; persistence NOT_VERIFIED) |
| Export: images / video / STL / DICOM | ● (JPEG/BMP, MP4/WMV, STL; MPR/3D→DICOM NOT allowed) | ● (movies, CD/USB; STL NOT_VERIFIED on page) | ● (multi-study export, CD/DVD, montage→SC) | ● (images, video, STL, tags CSV/JSON) |
| Anonymiser / tag editor | ○ not stated | ● (DICOM editing, per table) | ● (anonymise/share) | ● |
| White-label / OEM | ○ not stated | ○ not stated | ● (full rebrand) | ○ not stated |
| Plugin / extension API | ○ (CLI + URL protocol only) | ● (dynamic plugins, 32-bit float pixels) | ● (plugins = external-system links) | ○ (CLI only) |
| Multi-monitor / multi-screen | ○ not stated | ● | ● | ○ not stated |
| Languages | 30+ (community; Arabic listed) | ○ not stated | EN + DE/FR/IT/ES/LT; more on request | 40+ (vendor claim) |
| Regulatory (vendor's own words) | No claim found on pages read | FDA Class II, CE IIa | FDA 510(k) K222320, CE IIb | Explicitly none — not for clinical use |
| Price (official page) | 39 EUR / 1 PC / 1 yr | From $69.99/mo | Quote only (NOT_VERIFIED) | Free non-commercial; commercial price NOT_VERIFIED |
| Min. system (official) | Win 7–11, 1 GB RAM (8 GB for 3D) | macOS 12–27, 6 GB RAM, Mac only | Browser only (server-side, NOT_VERIFIED) | Win 7–11, no special HW |

**Reading the table:** ○ means "not stated on the official page read", not "the product lacks it". A feature may exist and simply not be on the page. Do not use this table to claim a product lacks a feature.

---

## 6. Source register

All URLs verbatim from search/open results. Accessed 2026-11-30.

| # | Product | Source | URL | Evidence class |
|---|---|---|---|---|
| S1 | RadiAnt | Official feature list (Standard) | http://www.RadiAntViewer.com/store/features/std/ | VERIFIED_BY_OFFICIAL_DOCUMENTATION |
| S2 | RadiAnt | Official pricing | https://www.radiantviewer.com/store/pricing/ | VERIFIED_BY_OFFICIAL_DOCUMENTATION |
| S3 | RadiAnt | Official homepage (version 2026.1 note) | https://www.radiantviewer.com/ | VERIFIED_BY_OFFICIAL_DOCUMENTATION (via search snippet; version note) |
| S4 | OsiriX MD | Official product page | https://www.osirix-viewer.com/osirix/osirix-md/?utm_source=b2saas&utm_medium=listing&utm_campaign=b2saas&utm_id=b2saas | VERIFIED_BY_OFFICIAL_DOCUMENTATION |
| S5 | MedDream | Official viewer page | https://meddream.com/products/meddream-dicom-viewer/ | VERIFIED_BY_OFFICIAL_DOCUMENTATION |
| S6 | MedDream | Official radiology viewer page | https://meddream.com/products/meddream-dicom-viewer/radiology-viewer/ | VERIFIED_BY_OFFICIAL_DOCUMENTATION |
| S7 | MedDream | Official integration page | https://meddream.com/products/meddream-dicom-viewer/viewer-integration/ | VERIFIED_BY_OFFICIAL_DOCUMENTATION |
| S8 | MedDream | Official PACS Server page | https://meddream.com/products/meddream-pacs-server/ | VERIFIED_BY_OFFICIAL_DOCUMENTATION |
| S9 | MicroDicom | Official features (homepage) | https://www.microdicom.com/dicom-viewer.html | VERIFIED_BY_OFFICIAL_DOCUMENTATION |
| S10 | MicroDicom | Official user-manual features | https://www.microdicom.com/dicom-viewer-user-manual/features.html | VERIFIED_BY_OFFICIAL_DOCUMENTATION |
| S11 | All | Secondary comparison (regulatory/pricing context only; NOT used as primary evidence) | https://www.5cnetwork.com/resources/best-dicom-viewers | NOT_VERIFIED (secondary) |
| S12 | OsiriX | Secondary pricing cross-check (NOT used for the price; official page governs) | https://www.itqlick.com/osirix/pricing | NOT_VERIFIED (secondary) |

**Not accessed / not in scope:** RadiAnt licence terms page (needed to settle the regulatory question in §1.4); MedDream Specification file / User Guide (full feature list deferred there); MicroDicom DICOM Conformance Statement (referenced, not read); OsiriX user manual (segmentation tool inventory); any vendor demo video (none watched). These are recorded as follow-ups, not as findings.

---

## 7. UX / interaction patterns worth borrowing (behaviour, not copied UI)

These are *behaviours* to specify independently for VIARA. No layout, icon, wording, or visual design is copied from any product. Each pattern is tied to the product whose official page documents it.

1. **Browse while loading (RadiAnt, OsiriX MD).** Async reading: the first image is interactive before the whole study has arrived. VIARA spec: time-to-first-image and time-to-interactive budgets, with progressive loading and adjacent-slice prefetch — measure, don't assert.
2. **One-key tool discipline (all four).** Zoom / pan / window / scroll are mouse-first, keyboard-second, with customisable shortcuts (RadiAnt) and favourite mouse-button assignments (MedDream). VIARA spec: a fixed, documented mouse+keyboard matrix (Master Prompt Phase 2, doc 09) before any toolbar is drawn.
3. **ROI window/level (MicroDicom).** Draw a rectangle and fit contrast to that region. Cheap to build, used daily. VIARA Milestone B candidate.
4. **Synchronised comparison as a first-class mode (RadiAnt, MedDream, MicroDicom).** Same-plane auto-sync, manual sync across studies, linked scrolling with explicit modes (MedDream: Disabled/Manual/Automatic/Distance), sync windowing/actions, reference lines and crosshair. VIARA spec: sync is a mode with visible state, not a hidden default.
5. **3D cursor / crosshair across views (RadiAnt, MedDream).** A point in one plane is a point in every plane. This is the interaction that makes MPR feel like one volume instead of three stacks. VIARA Milestone D requirement.
6. **Hanging protocols + workspace state (OsiriX MD, MedDream).** Modality-aware layouts, previous/next/quick-save protocol, per-study per-user workspace state, patient history with a year filter. VIARA spec: protocols are data (named, versioned, user-overridable), not hard-coded layouts.
7. **Key Images / Key Objects (OsiriX MD, MedDream).** Mark a frame, persist it, navigate back to it. VIARA already has this in OHIF (key-image bookmarking, 'K' shortcut); the standalone viewer must keep the same behaviour and the same persistence contract.
8. **Study status as workflow (MicroDicom).** Unread / In Progress / Reviewed / Urgent / Signed in the local database. VIARA: carry status from the RIS worklist; do not invent a second status system in the viewer.
9. **Honest limits in the UI (RadiAnt, MicroDicom).** RadiAnt documents what cannot be exported to DICOM; MicroDicom states plainly that it is not for clinical use. VIARA: uncalibrated measurements shown as pixels/unavailable, unsupported transfer syntaxes as explicit errors, and a visible readiness state — never a silent approximation.
10. **Launch by identifier, not by browsing (MedDream, RadiAnt).** URL launch by Study UID / Patient UID / Accession, `radiant://` protocol, CLI launch. VIARA: the standalone viewer launches from a verified Study UID + short-lived token (already the OHIF pattern); it must never enumerate studies from a scoped token.
11. **White-label as a contract (MedDream).** Logotype, system name, colour, contact details as configuration. VIARA: branding and Arabic/RTL as configuration, not as a fork.
12. **Distraction-free reading (RadiAnt).** Full-screen and distraction-free modes. VIARA: the diagnostic viewport is black, chrome collapses, and the viewer stays usable with the series browser and settings panel collapsed (Master Prompt Phase 14).

---

## 8. What each product teaches VIARA's standalone viewer — synthesis

| Lesson | Source product | Consequence for VIARA (standalone unit) |
|---|---|---|
| Speed is the product: async load, browse-while-loading, tiny footprint | RadiAnt, OsiriX MD | Milestone A/B performance budgets are requirements, with benchmarks on defined hardware — not adjectives. |
| The 2D toolset is the daily product; 3D is the differentiator | RadiAnt, MicroDicom | Build Milestone B (2D + measurements + comparison) completely before Milestone D/E (MPR/3D/CPR). |
| A viewer becomes a workstation through persistence: DB, Key Images, ROIs, hanging protocols, workspace state | OsiriX MD, MedDream | Annotation/measurement persistence with study/series/SOP/frame references is a Milestone B/C requirement, not a later add-on. |
| The integration seam is the product for a standalone unit: URL / Communication API / Viewport API + token launch | MedDream | Formalise VIARA's three seams (launch URL, backend DICOMweb gateway, viewer API) as the standalone unit's public contract; OHIF already uses two of them. |
| Specialties are separate, gated capabilities | MedDream | ECG, mammography, orthopaedic measurements, cardiology volumes: each needs its own validation gate. Do not ship them as "the viewer supports them" without it. |
| Regulatory clarity is a feature | OsiriX MD (MD vs Lite), MicroDicom (explicit none) | Keep engineering readiness and diagnostic authorisation separate in every document and in the UI. Gate 8 is not passed by tests. |
| A certified white-label viewer is the buy alternative | MedDream | Record the buy-vs-build justification (own UX/roadmap, Arabic-first, no OEM dependency) in an ADR; revisit it if the build slips. |
| Platform lock-in is a strategic cost | OsiriX MD (macOS only), RadiAnt/MicroDicom (Windows only) | VIARA's web-based, platform-neutral viewer is the differentiator for mixed-platform centres — protect it; do not trade it for a desktop-only shortcut. |
| Honest limitations build trust | RadiAnt (export limits), MicroDicom (no clinical use) | Document unsupported transfer syntaxes, uncalibrated measurements, and MPR/3D limits explicitly in the viewer and in `known-limitations.md`. |

---

## 9. Gaps, follow-ups, and what was NOT done

1. **No black-box execution.** No RadiAnt/OsiriX install was available; Phase 2 (controlled black-box analysis) for these four products is NOT_STARTED and cannot start until a licensed install is available on an observable machine.
2. **RadiAnt regulatory status unresolved.** Read the current RadiAnt licence terms directly before making any diagnostic claim in either direction.
3. **MedDream full specification not read.** The Specification file / User Guide linked from the radiology page holds the complete feature list; the table in §5 is limited to what the pages read state.
4. **MicroDicom Conformance Statement not read.** Needed before claiming exact transfer-syntax / DIMSE coverage for comparison.
5. **OsiriX segmentation inventory not enumerated.** The official page does not list the ROI/segmentation tools in detail; the user manual is the follow-up source.
6. **Prices are point-in-time.** RadiAnt (EUR, per PC) and OsiriX MD (from $69.99/mo) are as published on the pages read on 2026-11-30; MedDream and MicroDicom commercial prices are not published on the pages read. Re-check before any commercial decision.
7. **No performance comparison was made or is implied.** Vendor timing tables are reported as vendor-published, not as measured results. Any future benchmark must use identical datasets, identical hardware, and pre-defined tolerances (Master Prompt Phase 17/19).

**Next step (per Master Prompt):** Phase 1 continues with the open-source references (OHIF, Cornerstone3D, Weasis, 3D Slicer, Horos) as a separate file, then Phase 4 (feature parity matrix) can be built from this file + the open-source file + the VIARA repo mapping (Phase 0, `00-environment-readiness.md`). No viewer code should be written on the basis of this file alone.
