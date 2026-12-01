# 17 — System Architecture (DRAFT — PROPOSED, NOT IMPLEMENTED, NOT TESTED)

**Project:** VIARA Imaging Workstation — standalone architectural unit
**Date:** 2026-12-01
**Status:** PROPOSED draft. No code has been written, run, built, installed, or tested for this architecture. Every decision below is a proposal to validate in Phase 5 / Milestone A. Nothing here is a claim of implementation.
**Source of facts:** Phase 0 verified findings only. Everything else is marked PROPOSED or NOT_VERIFIED.

## 0. Verified facts this draft rests on (do not re-verify here)

- VIARA RCMS: Node/Express backend port 3000, React 18 + Vite frontend, separate portal, PostgreSQL 15 + Redis, Orthanc 24.3.5-full (DICOM 4242, REST 8042), OHIF 3.12.6 on port 3005 via a backend DICOMweb gateway with short-lived study-scoped bearer tokens, hanging protocols for DX/CT/MR/US, MWL via pacs-worklists, ClamAV, Prometheus/Grafana opt-in.
- This VM: Ubuntu 24.04, no GPU, no Docker, Node 24, Python 3.12.
- User decisions: standalone architectural unit; own VIARA shell/UX/branding; DICOMweb to any PACS; VIARA integration only via defined launch/auth contracts (verified Study UID + study-scoped token); no direct RIS database access; no shared-code coupling. Existing OHIF stays as reference, not host.

## 1. Architectural intent

One sentence: a single, independently deployable imaging workstation that a radiologist can open from VIARA — or from any DICOMweb-capable PACS — and trust to show the right patient, the right study, and physically correct measurements.

Three rules that decide every later trade-off:

1. **The viewer never invents clinical truth.** If geometry, calibration, or identity is missing or inconsistent, it says so explicitly instead of silently approximating.
2. **The viewer never reaches around its contracts.** All patient/study data arrives through DICOMweb (or a local file import in a later milestone) under a scoped token. No RIS database access, no shared-code coupling with VIARA RCMS.
3. **The viewer is replaceable at its seams.** Rendering engine, DICOM client, and measurement engine are modules behind interfaces, so an engine can be swapped without rewriting the workstation.

## 2. Module diagram (text)

```
┌─────────────────────────────────────────────────────────────────┐
│  VIARA Imaging Workstation — standalone web app (browser)       │
│                                                                 │
│  ┌────────────────── Application Shell ──────────────────────┐  │
│  │  top bar · patient/study bar · toolbar · series browser    │  │
│  │  viewport area · measurement panel · status bar            │  │
│  │  patient-view bilingual labels only (no i18n system) ·    │  │
│  │  no theming system · `[`/`]` study navigation only         │  │
│  └────────────────────────────────────────────────────────────┘  │
│        │              │               │              │           │
│  ┌──────────┐  ┌─────────────┐  ┌──────────┐  ┌──────────────┐  │
│  │ Workspace│  │ Study /     │  │ Hanging  │  │ Tool         │  │
│  │ Manager  │  │ Series      │  │ Protocol │  │ Manager      │  │
│  │ (layouts,│  │ Manager     │  │ Engine   │  │ (active tool,│  │
│  │ viewports,│  │ (study/     │  │ (modality│  │ undo/redo,   │  │
│  │ sync)    │  │ series/     │  │ rules)   │  │ bindings)    │  │
│  └──────────┘  └─────────────┘  └──────────┘  └──────────────┘  │
│        │              │               │              │           │
│  ┌───────────────────────────────────────────────────────────┐  │
│  │  Rendering Engine (PROPOSED: Cornerstone3D — see ADR-001) │  │
│  │  2D stack viewports · volume/MPR viewports · GPU/WebGL2   │  │
│  │  CPU fallback where feasible · texture/memory budget       │  │
│  └───────────────────────────────────────────────────────────┘  │
│        │              │               │              │           │
│  ┌──────────────┐ ┌──────────────┐ ┌──────────────┐ ┌─────────┐ │
│  │ Measurement  │ │ Annotation   │ │ Volume / MPR │ │ Sync    │ │
│  │ Engine       │ │ Engine       │ │ Engine       │ │ Engine  │ │
│  │ (patient-    │ │ (points,     │ │ (volume      │ │ (linked │ │
│  │  space geom, │ │  arrows,     │ │  build,      │ │  window,│ │
│  │  ROI stats,  │ │  text, key   │ │  MIP/MinIP,  │ │  cross- │ │
│  │  HU)         │ │  images)     │ │  crosshairs) │ │  hairs) │ │
│  └──────────────┘ └──────────────┘ └──────────────┘ └─────────┘ │
│        │              │               │              │           │
│  ┌───────────────────────────────────────────────────────────┐  │
│  │  DICOM Core: ingestion · metadata normalisation ·         │  │
│  │  decoding (via loader/codecs) · image cache (LRU,         │  │
│  │  prefetch, cancellation) · coordinate transforms          │  │
│  └───────────────────────────────────────────────────────────┘  │
│        │                              │                         │
│  ┌──────────────┐            ┌──────────────────┐               │
│  │ DICOMweb     │            │ Local import     │               │
│  │ Client       │            │ (Milestone A:    │               │
│  │ QIDO/WADO/   │            │ files/drag-drop, │               │
│  │ STOW (later) │            │ DICOMDIR later)  │               │
│  └──────────────┘            └──────────────────┘               │
│        │                                                         │
│  ┌───────────────────────────────────────────────────────────┐  │
│  │  Cross-cutting: Security · Audit · Settings · Logging     │  │
│  │  (token handling, scoped access, audit events, prefs)     │  │
│  └───────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────┘
         │  DICOMweb (HTTPS)                │  launch contract
         ▼                                  ▼
  ┌──────────────┐                   ┌──────────────────┐
  │ PACS         │                   │ VIARA RCMS       │
  │ Orthanc      │                   │ (existing)       │
  │ (VIARA) or   │                   │ launch only:     │
  │ any DICOMweb │                   │ Study UID +      │
  │ PACS         │                   │ scoped token     │
  └──────────────┘                   └──────────────────┘
```

## 3. Modules and responsibilities

| Module | Owns | Does NOT own |
|---|---|---|
| Application Shell | Layout, navigation, toolbar, panels, focus/active viewport, error surfaces; patient-view bilingual labels (AR/EN, hardcoded map in PatientView.tsx — no i18n framework, no RTL layout, no locale switcher) | Any pixel decoding or measurement maths; i18n/RTL and theming are NOT built (see §3.1) |
| Workspace Manager | Viewport layouts (1×1, 1×2, 2×1, 2×2, 2×3 — five fixed layouts; no 3×3, no custom layouts), viewport lifecycle, drag-and-drop series assignment, multi-study comparison state | Rendering internals |
| Study / Series Manager | Study/series/instance identity (UIDs), study list from QIDO, series browser, prior-study retrieval, key-image list | Patient identity resolution (that belongs to the launch contract / PACS) |
| Hanging Protocol Engine | Modality-aware default layouts and display-set selection (DX/CT/MR/US first; see §7 out of scope) | Clinical decisions about which series matter |
| Tool Manager | Active tool, tool switching/cancellation, undo/redo for annotations; the only keyboard binding is `[` / `]` study navigation (App.tsx) — no mouse/keyboard binding configuration | Measurement maths |
| Rendering Engine | Drawing pixels, windowing display, zoom/pan/rotate/flip, cine, viewport rendering, GPU texture management | DICOM parsing, measurement values |
| DICOM Core — Ingestion | File/directory/DICOMweb intake, duplicate detection, UID integrity, corrupt-file handling, resource limits | Clinical interpretation |
| DICOM Core — Metadata | Normalised metadata: Patient/Study/Series/SOP UIDs, Modality, Image Position/Orientation Patient, Pixel Spacing, Rescale Slope/Intercept, VOI LUT, transfer syntax, multiframe groups | Inventing missing metadata (see §6) |
| DICOM Core — Decoding | Transfer-syntax handling via validated codecs; explicit error for unsupported syntaxes | Silent fallback to a wrong decoder |
| Image Cache | LRU eviction, adjacent-slice prefetch, request prioritisation, cancellation, memory budget, cleanup on study close | Long-term storage (PACS owns that) |
| Coordinate Transform Engine | Image-index ↔ patient-coordinate mapping, orientation labels, left/right consistency | Display-only transforms masquerading as geometry |
| Measurement Engine | Distance, angle, area, ROI statistics, HU, calibrated physical units; persistence with study/series/SOP/frame + coordinate-space references | Screen-pixel measurements (forbidden — see ADR-004) |
| Annotation Engine | Points, arrows, text, key images; structured persistence | Clinical reporting (report authoring stays in VIARA RIS) |
| Volume / MPR Engine | Volume construction from validated geometry only, axial/coronal/sagittal/oblique MPR, crosshairs, MIP/MinIP/AvgIP, slab thickness | Volumes from geometrically incompatible images (must refuse with an explicit error) |
| Synchronisation Engine | Linked windowing, linked scrolling, anatomical sync across viewports | Assuming two studies are spatially aligned (Frame of Reference + verified transforms only) |
| DICOMweb Client | QIDO-RS, WADO-RS (metadata, frames, bulk data); STOW-RS in a later milestone; timeouts, retries, token attachment | Native DICOM networking in the browser (see ADR-002) |
| Export Engine (later) | Derived-image / screenshot export with derivation metadata, clearly labelled as non-diagnostic where applicable | Modifying original DICOM instances in place |
| Audit Service | Audit events: study opened, measurement saved, export, error; no patient data in logs beyond identifiers the contract permits | Silent logging failures (must surface) |
| Settings Service | User preferences, window presets (fixed `WINDOW_PRESETS` list in lib/windowing.ts); hanging-protocol customisation and mouse/keyboard binding configuration are NOT built — the four protocols are a fixed build-time catalogue in lib/hanging.ts (a centre cannot add, edit, or reorder one without a code change) | Storing credentials or tokens in settings |
| Security | Token storage (session-scoped, not localStorage for tokens — PROPOSED), origin checks, postMessage validation for embedded launch, CSP | Trusting patient context from URL parameters alone |

### 3.1 What §3 does NOT promise (PAR-08 / PAR-09, corrected 2026-12-01)

An earlier revision of this table promised shell pieces the build
does not have. They are corrected in the rows above and recorded
here so a future reader does not re-add them as requirements
without building them:

- **Layouts:** five fixed layouts only (`1×1`, `1×2`, `2×1`, `2×2`,
  `2×3` in `Toolbar.tsx`). No `3×3`, no custom layouts.
- **i18n / RTL:** no i18n framework, no locale switcher, no RTL
  layout. The only bilingual strings are the hardcoded
  `PATIENT_LABELS` map in `PatientView.tsx` (Arabic first, English
  second, always shown together) plus the Arabic subtitle in the
  app header. The rest of the UI is English-only.
- **Keyboard / mouse bindings:** one hardcoded shortcut — `[` /
  `]` for previous / next study (`App.tsx`). No binding
  configuration, no mouse-button configuration.
- **Hanging-protocol customisation:** absent. The four protocols
  (`CT → 2×2+MPR`, `MR → 2×2`, `DX → 1×1`, `US → 1×2`) are data
  in `lib/hanging.ts` and selectable via the picker, but the
  catalogue is fixed at build time.
- **Theming:** no theming system. Window presets (`WINDOW_PRESETS`,
  Brain/Lung/Bone/Abdomen/Soft Tissue) exist and are the only
  "preference" surface in the Settings Service row.

## 4. Interfaces between modules (proposed contracts)

- **Shell ↔ Workspace Manager:** `openStudy(studyUid)`, `setLayout(id)`, `assignSeries(viewportId, seriesUid)`, `activeViewportChanged(id)`. All calls carry UIDs, never patient names as keys.
- **Study Manager ↔ DICOMweb Client:** `searchStudies(filter) → Study[]`, `getSeries(studyUid) → Series[]`, `getInstanceMetadata(studyUid, seriesUid) → Metadata[]`. The client returns normalised metadata; the manager never parses raw DICOM.
- **DICOM Core ↔ Rendering Engine:** `getImage(imageId) → { pixels, metadata, geometry }`, `decode(imageId, { signal }) → DecodedImage`. Decoding is async and cancellable; a failed decode is an error value, never a blank image.
- **Rendering Engine ↔ Measurement Engine:** measurements receive patient-space points from the rendering engine (`viewportToPatient(x, y)`), never screen pixels. The measurement engine returns `{ value, unit, calibrated: boolean }`.
- **Tool Manager ↔ all tools:** every tool implements `activate() / deactivate() / onPointer(event) / cancel()`. Tools are stateless about the study; state lives in the annotation/measurement stores.
- **Hanging Protocol Engine ↔ Workspace Manager:** `resolveProtocol(study) → { layout, displaySets[] }`. Protocols are data (rules + selectors), not code paths per modality.
- **Audit ↔ everything:** `audit(eventType, { studyUid, userId, detail })`. Audit is fire-and-forget for the caller but must not fail silently at the service level.

## 5. Data flow

### 5.1 Launch from VIARA (primary path)

1. VIARA RIS (existing) authenticates the user and authorises the study.
2. VIARA issues a short-lived, study-scoped token and a launch URL carrying only a Study Instance UID reference (PROPOSED — exact parameter shape is a contract to agree with the VIARA backend; the viewer must verify the UID against the token scope on first use, not trust the URL).
3. Viewer opens, exchanges/validates the token, and calls QIDO-RS for that study only.
4. Viewer fetches series metadata, then WADO-RS frames on demand, with prefetch of adjacent slices.
5. Viewer renders the first image, reports readiness, and only then enables measurement/annotation tools.
6. On close / token expiry / navigation away: cache is cleared, token is discarded, audit event is emitted.

### 5.2 Standalone against any PACS (second path)

1. User (or a centre's launcher) configures a DICOMweb endpoint + credentials in the viewer's settings (PROPOSED — storage of credentials is out of MVP scope; see §7).
2. Viewer authenticates to that PACS per its own mechanism (PROPOSED: bearer token / basic auth over HTTPS only; exact mechanism is NOT_VERIFIED and must be specified per deployment).
3. Same QIDO/WADO flow as §5.1, but the study list is searchable (scoped by the PACS's own authorisation). The viewer must never assume it may enumerate studies it is not authorised to see.

### 5.3 Local file import (Milestone A fallback / offline path)

1. User drops DICOM files / a folder. Files are parsed locally in the browser (PROPOSED: via a DICOM parser + codecs in Web Workers).
2. Studies are grouped by Study Instance UID from the files themselves, never by filename.
3. No patient data leaves the browser in this path (PROPOSED — to be verified against the deployment's audit requirements).

## 6. Security boundaries

- **Token scope is the patient-isolation boundary.** A token is valid for one study (PROPOSED, matching the existing OHIF gateway behaviour). The DICOMweb client attaches it to every request; a request without a token, or for a different Study UID, must fail. The viewer must not implement a "browse all studies" mode in the VIARA-launched path.
- **Patient identity is never derived from a name.** Matching is by Patient ID + Issuer (where present) and by Study/Series/SOP UIDs. Similar names must not be conflated; this is a test case in the MVP checklist (§8).
- **Orientation is a safety property, not a label.** Image Orientation Patient / Image Position Patient drive orientation markers and measurement geometry. If they are missing or inconsistent, the viewer shows an explicit warning and disables calibrated measurements (see ADR-004).
- **Tokens and credentials:** PROPOSED — tokens live in session storage / memory only, never in localStorage, never in URLs after launch (strip the fragment on receipt, as the existing OHIF config does), never in logs. Credentials for the any-PACS path are out of MVP scope.
- **Embedded launch:** if the viewer is embedded (iframe) in VIARA, postMessage traffic is validated by origin (PROPOSED — exact origin allow-list is a deployment contract, NOT_VERIFIED).
- **Malicious / malformed DICOM:** ingestion enforces size, frame-count, and decompression limits (PROPOSED values to be set in Milestone A); oversized or malformed input is rejected with an explicit error, never rendered partially.
- **Audit:** every study open, measurement save, key-image bookmark, and export is audited with user, study UID, and timestamp. Audit failure must be visible, not silent.

## 7. Deployment (proposed)

- **Viewer (web):** a static single-page app (PROPOSED: React + TypeScript + Vite, matching the VIARA frontend stack) served over HTTPS. No server-side patient data in the viewer tier; the viewer is a pure client that talks to DICOMweb endpoints.
- **VIARA mode:** viewer sits beside the existing RCMS deployment — same origin or an allow-listed origin, behind the same reverse proxy rules as the existing OHIF service, talking to the existing backend DICOMweb gateway (port 3000) which in turn talks to Orthanc (8042). The viewer does NOT talk to Orthanc directly in VIARA mode (PROPOSED — to be confirmed against the backend gateway contract).
- **Any-PACS mode:** viewer talks directly to a centre's DICOMweb endpoint over HTTPS. Deployment is the same static app with a different configuration (endpoint + auth mechanism).
- **Desktop (later, not MVP):** a desktop shell is explicitly deferred. If/when added, it must reuse the same web app and the same DICOMweb client, with local-file import as its offline path; no second viewer codebase.
- **This VM cannot host the deployment:** no Docker, no GPU. Deployment validation must happen on a Docker-capable machine (see Phase 0).

## 8. MVP scope — Milestones A+B checklist (acceptance criteria tied to ground truth)

Status key: `[ ]` not done. Every item needs an evidence artifact (test id + dataset + command + output) before it can be marked done. No item is done by screenshot alone.

### Milestone A — Foundation (first vertical slice)

- [ ] **A1 — Import a genuine DICOM study (local files).** Given a public/synthetic DICOM set with known Study/Series/SOP UIDs, the viewer groups files by Study UID (not filename) and lists the correct study/series. *Ground truth: the dataset's own UIDs, verified with an independent parser (PROPOSED: pydicom).*
- [ ] **A2 — Decode a real image.** A known image decodes to the expected pixel values (min/max/mean within a pre-declared tolerance, e.g. exact for uncompressed, codec tolerance for lossy — tolerance to be declared before the test). *Ground truth: independent decode, not the viewer's own output.*
- [ ] **A3 — Display interactively.** First image renders in a viewport; zoom, pan, and stack scroll respond to input. *Acceptance: time-to-first-image measured and recorded; no placeholder image.*
- [ ] **A4 — Accurate metadata + orientation.** Patient/Study/Series identity shown matches the file metadata exactly; orientation markers match Image Orientation Patient. *Ground truth: file tags; a deliberately flipped/oblique test case must be labelled correctly.*
- [ ] **A5 — Windowing.** Window Width/Level changes alter display per the DICOM VOI transform; modality presets apply the file's own window values where present. *Ground truth: rescale slope/intercept + VOI LUT from the file.*
- [ ] **A6 — One calibrated distance measurement.** On a synthetic phantom with a known distance (declared before the test), the measured distance matches within a pre-declared tolerance (PROPOSED: ±1 mm or ±2%, whichever is larger — to be confirmed before testing). Uncalibrated images must display "uncalibrated — pixels only" and must not present a millimetre value. *Ground truth: the phantom's analytic geometry, not another viewer's reading.*
- [ ] **A7 — Automated validation.** A1–A6 are covered by automated tests that run without a human in the loop, and their results are recorded in the evidence register.

### Milestone B — Core 2D workstation

- [ ] **B1 — Study/series browser.** Study list (QIDO) and series thumbnails load for a test PACS (PROPOSED: local Orthanc with the synthetic corpus); selecting a series opens it in the active viewport.
- [ ] **B2 — Stack navigation + cine.** Scroll/cine through a multiframe or multi-slice series; frame count and current frame number match the metadata.
- [ ] **B3 — Multi-viewport layouts.** 1×1, 2×2 layouts work; each viewport keeps independent state; drag-and-drop series assignment works.
- [ ] **B4 — Basic measurements.** Length, angle, and ellipse ROI with area + mean/min/max/std-dev; all computed in patient space (see ADR-004). *Ground truth: synthetic phantom with known angle/area/intensity distribution.*
- [ ] **B5 — Launch contract.** Launch from a VIARA-style launch URL with a study-scoped token opens exactly that study; a token for study X cannot open study Y; an expired token fails with an explicit error. *Ground truth: two distinct test studies + a token-scoping test.*
- [ ] **B6 — Patient isolation.** Two studies with similar patient names are never mixed; the viewer shows the correct patient for each study. *Ground truth: a paired test dataset with similar names, different Patient IDs.*
- [ ] **B7 — Resource cleanup.** Closing a study releases its cache (measured peak memory returns toward baseline within a declared bound); no study data persists in the browser after close (PROPOSED check: cache size + storage inspection).

## 9. Explicitly OUT of scope for MVP (Milestones A+B)

- MPR, MIP/MinIP, and 3D volume rendering (Milestone D).
- Segmentation and registration (Milestone E).
- Curved planar reconstruction, vessel analysis, virtual endoscopy (Milestone E / later).
- Mammography diagnostic workflow (requires dedicated display/validation — not an MVP claim).
- PET SUV quantification (requires validated calibration parameters — not an MVP claim).
- Desktop application, offline PACS sync, local study caching with retention (later milestone).
- STOW-RS upload, DICOM print, DICOM SEG / SR export (later milestones).
- AI-assisted segmentation or diagnosis (out of scope for the viewer core; the existing PACS AI worker is a separate service and is not part of this viewer).
- Any claim of regulatory approval or diagnostic suitability (Gate 8 — cannot be passed by this project alone).

## 10. Open questions (NOT_VERIFIED — must be resolved before Milestone A code)

1. Exact launch-contract shape with the VIARA backend (parameter names, token endpoint, token lifetime, renewal path). The existing OHIF gateway is the reference implementation to read — its contract must be documented, not assumed.
2. DICOMweb gateway capabilities in the VIARA backend: which QIDO/WADO operations, which transfer syntaxes, and what happens for unsupported syntaxes.
3. Which public/synthetic DICOM datasets will be the ground-truth corpus (candidate: pydicom test data, 3D Slicer sample data, TCIA — licences to be checked per dataset).
4. Rendering-engine final selection (see ADR-001) — Cornerstone3D is the leading candidate, not a decision.
5. Performance budgets for minimum/recommended hardware (cannot be set from this VM — no GPU, no Docker, ~1 GB free RAM at Phase 0 check).
6. Whether the viewer will be served same-origin with VIARA or on its own origin (affects CSP, cookies, and postMessage contracts).
