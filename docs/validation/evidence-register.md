# Evidence Register — FINAL (Milestone H, H3/H4)

**Status:** FINAL — 2026-12-01. Prepared by the H3/H4 workstream and
finalised after the coordinator's H2 regression run on the exact final
dist (bundle `dist/assets/index-C4vEbMX0.js`, md5
`2ae5a2ca14f6429daaa2ea1e6aca8458`, 4,736,715 bytes; this build is
byte-identical to the H1 build 5 and mount-checked). All numbers marked
**TO RE-CONFIRM (H2)** in the draft have been replaced with the final
H2-verified numbers in §7/§8 below. Gate verdicts in §2 are final
assessments, not release decisions — the overall status remains
ENGINEERING_PROTOTYPE, NOT_READY for clinical use.

**Sources read for this register (plain reading only; no code run, no builds,
no tests executed by this workstream):**
`VIARA_IMAGING_WORKSTATION.md` (Master Prompt, §29 Gates 1–8),
`PROJECT_EXECUTION_STATE.md`, `docs/reverse-engineering/17-system-architecture.md`
(§8 MVP checklist, §9 out of scope, §10 open questions), and every evidence
note in `artifacts/validation/` (mvp, milestone-b/c/d/e/f/g evidence notes,
`milestone-g-security-review.md`, `milestone-g2-deployment-validation.md`,
`browser-verification-results.md`, `geometry-validation.txt`,
`volume-validation.txt`, `browser-verification-checklist.md`).

**Overall project status as recorded:** ENGINEERING_PROTOTYPE,
NOT_READY for any clinical use. First render on the user's GPU machine
still NOT_VERIFIED (ZIP v4 checklist pending). No live PACS, no Docker
deployment, no real clinical series have ever been exercised.

---

## 1. How to read this register

- **Result** = the number/result as recorded in the cited evidence note.
  Rows that carried a **TO RE-CONFIRM (H2)** mark in the draft have been
  re-run by the coordinator in the H2 final regression (2026-12-01, §8)
  and now carry their final verified values.
- **Environment (all runs):** Ubuntu 24.04.5, Node 24.22.1, Python 3.12.3,
  this VM — no GPU, no Docker. Headless browser = Playwright Chromium
  (Chrome for Testing), software WebGL (SwiftShader) only. Nothing in this
  register is a real-GPU, real-browser, live-PACS, or clinical result.
- **Datasets** are synthetic phantoms generated in-repo (see
  `datasets/README.md`, `datasets/ground-truth.json`). No patient data.
- A check recorded as PASS in a note is reproduced verbatim; this register
  does not upgrade any headless/mock result into a live result.

---

## 2. Gates 1–8 — final assessment

Gate requirements are quoted/paraphrased from Master Prompt §29
("QUALITY GATES AND RELEASE BLOCKERS"). Verdict scale:
PASS / CONDITIONAL / FAIL / NOT_VERIFIED. A gate is NOT_VERIFIED where the
bearing evidence is headless-only, mock-only, or user-GPU-pending.

### Gate 1 — Environment Readiness — **PASS (final)**

**Requirement (Master Prompt §29):** Repository inspected. Dependencies
verified. Architecture understood. Blockers documented.

**Evidence:**
- Phase 0: `docs/reverse-engineering/00-environment-readiness.md` —
  Ubuntu 24.04.5, 4 vCPU, 7.7 GB RAM, no GPU, no Docker, Node 24.22.1,
  Python 3.12.3, git 2.43, ffmpeg 8.1.2; verified no VIARA repo, no DICOM
  files, no PACS/Orthanc in this VM at that time.
- Repo mapping (2026-12-01, plain file reading): `references/VIARA-RCMS/`
  cloned (161 MB, 220 commits, main, Private, latest 25 Nov 2026) —
  Node/Express backend (port 3000), React 18 + Vite frontend (5173),
  portal (5174), PostgreSQL 15 + Redis, Orthanc 24.3.5-full, OHIF 3.12.6
  via a backend DICOMweb gateway with study-scoped tokens.
- Blockers documented in `PROJECT_EXECUTION_STATE.md` (B1 resolved by
  the temporary-public clone; no-GPU / no-Docker limits recorded).

**Justification:** Every sub-requirement is met and evidenced. The
environment limits (no GPU, no Docker) are documented blockers, not
gate failures — they constrain later gates instead.

### Gate 2 — Research Readiness — **CONDITIONAL (final)**

**Requirement (Master Prompt §29):** Reference evidence recorded. Feature
inventory completed for agreed scope. Licensing reviewed. Independent
specifications established.

**Evidence:**
- Reference evidence recorded: `docs/reverse-engineering/01-reference-product-inventory.md`,
  `02-reference-source-register.md`, `03-reference-capability-matrix.md`,
  `04-reference-limitations.md`, plus `phase1-ohif-cornerstone.md`,
  `phase1-opensource-viewers.md`, `phase1-commercial-viewers.md`
  (OHIF 3.13.0 / Cornerstone 5.0, Weasis 4.8.1, 3D Slicer 5.12.x,
  RadiAnt, OsiriX MD, MedDream, MicroDicom — all docs-based, no
  black-box execution).
- Feature inventory for the **agreed MVP scope**: `docs/reverse-engineering/16-functional-capability-matrix.md`
  (MVP-01…MVP-20, IN/OUT lists, pre-declared tolerances).
- Licensing reviewed at Phase 1 evaluation level (OHIF + Cornerstone3D
  MIT; Weasis EPL-2.0 OR Apache-2.0; ITK-SNAP GPL-3.0 copyleft-blocked;
  InVesalius GPL conflict flagged). **No formal license-compliance
  register exists** — `docs/reverse-engineering/14-license-compliance-register.md`
  was never created, and docs 05–15, 19–22 (black-box analysis,
  interaction spec, open-source architecture analysis, dependency
  matrix, code-reuse strategy, component/data-flow/API/security/
  deployment architecture) do not exist in the repo.
- Independent specifications: architecture draft `17-system-architecture.md`
  + ADR-001…ADR-004 (all PROPOSED at drafting time; ADR-001/002/004
  effectively adopted by the build that followed).

**Justification:** The research needed for the agreed MVP scope is
recorded and the licensing picture for the chosen engine is documented,
but the gate as written in the Master Prompt presupposes the full Phase 1–4
artefact set, which was deliberately reduced to the MVP slice (no
black-box execution — no licensed RadiAnt/OsiriX install was available;
no formal license register). The gate is therefore met only for the
reduced scope, hence CONDITIONAL, not PASS.

### Gate 3 — Core Imaging Readiness — **CONDITIONAL (final)**

**Requirement (Master Prompt §29):** Real DICOM images decoded. Pixel
values verified. Orientation verified. Patient identity verified.

**Evidence:**
- Real DICOM decoded: synthetic CT phantom (5 slices, 256×256,
  Implicit VR LE, slope 1 / intercept −1024) decoded by Cornerstone3D
  5.24.0 + dicom-image-loader; headless render verified
  (`artifacts/validation/viewer-fixed-headless.png`, 237 gray levels,
  markers visible). Geometry validation **47/47 PASS**
  (`artifacts/validation/geometry-validation.txt`) — distance 50.0000 mm
  vs 50.0, angle 90.0000° vs 90.0, oblique 40.0000 mm, HU 76 / −1024 exact.
- Pixel values verified: ROI phantom block 100 HU / disk 50 HU /
  background −1024 HU exact (Python validator + headless C-check:
  rect mean 100.0 HU n=4096, ellipse mean 50.0 HU n=805).
- Orientation verified: IOP [1,0,0,0,1,0] axial + 45° oblique variant;
  orientation markers A/P/R/L rendered headless.
- Patient identity verified: isolation pair (same name `Ahmed^Mohamed`,
  Patient IDs VIARA-ISO-001 / VIARA-ISO-002, markers HU 76 vs 200) —
  geometry validation 47/47 + headless C9-equivalent checks; no mixing
  observed.

**Justification:** Every sub-requirement is evidenced — but only on
synthetic data, in headless Chromium with software rendering. The first
render in a real browser on the user's GPU machine (checklist C0–C12,
ZIP v4) is still NOT_VERIFIED, and no real clinical DICOM has ever been
decoded. The gate is therefore CONDITIONAL on the pending GPU-machine
observation, not PASS.

### Gate 4 — Measurement Readiness — **CONDITIONAL (final)**

**Requirement (Master Prompt §29):** Physical geometry validated.
Numerical accuracy tested. Unsupported calibration handled explicitly.
Persistence verified.

**Evidence:**
- Physical geometry validated: `datasets/validate_geometry.py`
  **47/47 PASS** (see §3, rows G-01…G-47); Vitest geometry suite 25 tests
  PASS within the 370 total.
- Numerical accuracy tested: distance 50.0 mm, angle 90.0°, ROI ellipse
  50.0 HU / rect 100.0 HU observed end-to-end in the headless C-check
  (**31/31 PASS**); two rescale defects found and fixed during
  verification (ROI ignoring rescale → would have read 1100 instead of
  HU 76; ROI double-rescale → read −924/−1001 HU).
- Unsupported calibration handled explicitly: uncalibrated state is
  explicit (`calibrated: false`, `unit: 'px'`, "uncalibrated — pixels
  only") in the viewer and in persisted records.
- Persistence verified: headless C-check 31/31 — measurements,
  annotations, key images survive reload; JSON export/import round-trip
  verified; audit events recorded (study-opened, measurement-saved,
  key-image-added, export, import, error).

**Justification:** The measurement engine is validated against analytic
ground truth with pre-declared tolerances, and persistence is verified
headless. But all end-to-end measurement evidence is headless-only
(software rendering) on synthetic phantoms; the user-GPU checklist
(C4 50.0 mm, C5 90.0°, C6 ROI) is pending, and no real clinical series
has been measured. CONDITIONAL, not PASS.

### Gate 5 — Advanced Imaging Readiness — **CONDITIONAL (final)**

**Requirement (Master Prompt §29):** Volume construction validated. MPR
geometry validated. Reconstruction limitations documented. 3D rendering
tested.

**Evidence:**
- Volume construction validated: `datasets/validate_volume.py` recorded
  **36/36 PASS** in the Milestone E/G notes (26 volume + 10 shifted-series
  checks; 9 explicit refusal codes incl. `[slice-gap]`), **re-confirmed
  in H2: 36/36 PASS** on the final build, and the on-disk
  `artifacts/validation/volume-validation.txt` was **REGENERATED by the
  coordinator in H2 and now records "36 PASS, 0 FAIL"** — the stale-25
  conflict is RESOLVED (see §5 item 1).
- MPR geometry validated: headless D-probe **19/19 PASS** — crosshair at
  sphere centre (0,0,0) mm, axial 13/24, coronal/sagittal 33/64, click/drag
  linking verified, MIP "MIP — 10 mm slab" + cross-check 100.0 HU,
  reformatted disks circular (aspect 0.95–1.02).
- Reconstruction limitations documented: `milestone-d-evidence-note.md`
  (plain world-space orientations only; oblique MPR skipped; no
  measurements on MPR planes; projection cross-check only for volumes
  ≤1M voxels; WebGL-gate state implemented but never observed firing),
  `milestone-e-evidence-note.md` (rigid-only registration, first-3-landmark
  orthonormal-basis fit — NOT Kabsch/SVD; fusion is nearest-neighbour on
  one axial slice, fixed WW 400 / WL 40, a visual aid; DICOM SEG export
  deliberately NOT built; no segment overlay on MPR planes).
- 3D rendering tested: headless only (SwiftShader exposed WebGL2 in this
  VM; VOLUME_3D slot opens, CT-Bone preset; drag-rotate NOT exercised
  headlessly).

**Justification:** Volume/MPR/segmentation/registration are validated
against analytic phantoms with pre-declared tolerances, and limitations
are honestly documented. But every 3D/MPR result is headless
software-rendering on a 24-slice 64×64 phantom; no GPU-machine render,
no real multi-slice clinical series. The volume-validator file conflict
is resolved (regenerated, 36/36 — §5 item 1). CONDITIONAL, pending the
GPU-machine D/E checks.

### Gate 6 — Integration Readiness — **CONDITIONAL (final)**

**Requirement (Master Prompt §29):** PACS communication verified. VIARA
integration verified. Authorization tested. Patient and study isolation
verified.

**Evidence:**
- PACS communication verified **only against the local mock DICOMweb
  server** (`tests/mock-dicomweb-server.mjs`, port 8043): real QIDO-RS
  search/series/instances + WADO-RS frames in the headless C-check
  (31/31; QIDO returns 4 studies incl. `Phantom^Test`). Never against a
  live PACS/Orthanc or the real VIARA gateway.
- VIARA integration verified **by plain file reading only** (no code run
  from `references/VIARA-RCMS/`): `docs/reverse-engineering/18-viara-launch-contract.md`
  (23-row comparison table) — issuance `POST /api/pacs/viewer-session`,
  JWT HS256 scope `pacs-viewer`, lifetime `min(600, parent login remaining)` s,
  fragment transport `#viaraToken=`, renewal `POST /api/pacs/viewer-renew`
  every 8 min, gateway `/api/pacs/dicom-web`, scope enforcement
  `assertDicomWebStudyScope` (403 out-of-scope, empty-browse 200 +
  `X-VIARA-DICOMweb-Scoped` header). Viewer adjusted to match (600 s
  default, multi-study scope, JWT `exp` read decode-only, renewal API).
  One discrepancy recorded: backend comments claim an httpOnly
  `pacs_viewer_token` cookie that no code sets — needs live confirmation.
- Authorization tested: mock-server scoped mode (401 no/invalid/expired,
  403 out-of-scope, empty-browse) + Vitest launch-isolation suite
  (65 tests in the final 370) + failed-launch token-strip fix (G3-1).
  Server-side enforcement by the real gateway is NOT_VERIFIED — the
  gateway remains the authority and was never exercised.
- Patient/study isolation verified: synthetic isolation pair + comparison
  refusal (same name, different Patient IDs → explicit Patient ID
  mismatch error, no comparison view) in headless C/F checks; launch
  scope restricts the study list to the launched study/studies.

**Justification:** The launch contract is documented from the real VIARA
code and the viewer matches it, and the DICOMweb client works against a
real (mock) server — but no live PACS, no live VIARA backend gateway,
and no live token issuance/renewal/scope enforcement have ever been
observed. The gate's core ("PACS communication verified", "VIARA
integration verified") is therefore only partially met. CONDITIONAL,
with live-gateway verification as the outstanding item.

### Gate 7 — Operational Readiness — **NOT_VERIFIED (final)**

**Requirement (Master Prompt §29):** Performance budgets evaluated.
Installer tested. Upgrade tested. Rollback tested. Security findings
reviewed.

**Evidence:**
- Performance budgets evaluated **only at small scale**: declared budgets
  in `artifacts/validation/milestone-f-tolerances.md` (512 MB LRU cache,
  prefetch max 2 in scroll direction, headless first-image budget 10 s);
  observed headless: 200-slice import 1,366 ms, cache `0.0 MB / 512 MB ·
  3 images` at slice 100, CT protocol MPR visible 166 ms after click.
  **B-15 correction (2026-12-01): "3 images at slice 100" was
  path-dependent (auditor: 8 on a 1→50→100 path); the count is
  cumulative and now labelled "(tracked this session)", and eviction at
  the 512 MB budget was driven headlessly — see
  `tests/headless/cache-eviction-check.mjs`.**
  Phase 17 benchmarks (50 / 200 / 500 / 1,000 / 2,000 / 5,000 images,
  compressed/uncompressed, median/percentiles, peak RAM/GPU, long-session
  stability) were NOT run; the 512 MB budget was verified only at
  ~1.6 MB scale (200 × 8 KB). Minimum/recommended hardware tiers were
  never set (cannot be set from this VM — no GPU).
- Installer tested: **no (stale sentence corrected 2026-12-01,
  Wave 4 A1-05).** The sentence that used to sit here — "no desktop
  application was ever built" — was true at Milestone H but is stale
  since the three-mode phase: a desktop application WAS built
  (Electron 45; `apps/desktop/` scaffold loads the verified viewer
  dist; Linux AppImage packed and smoke/mount/pack-verified — see
  `audit/remediation/wave3-architecture-performance.md` and
  PROJECT_EXECUTION_STATE.md). What is still NOT tested: the Windows
  NSIS installer (not built in this VM — the user builds it himself
  on his Windows machine) and the installer on Windows/macOS.
  Deployment package exists (`deployment/`, Milestone G2) but was
  validated statically only (see below).
- Upgrade tested: **no**. Rollback tested: **no**.
- Security findings reviewed: **yes, statically** —
  `artifacts/validation/milestone-g-security-review.md` (G3-1 Medium +
  G3-2 Low fixed; G3-3…G3-8, G3-10 recorded, not fixed; secrets sweep
  clean; no XSS sinks; CSP was FAILING at review time and is now CLOSED
  by the G2 nginx config — but CSP enforcement in a running server is
  unobserved). Deployment validation
  (`milestone-g2-deployment-validation.md`): compose parses, entrypoint
  renders valid JSON (3 cases), image tags verified on Docker Hub,
  `npm run build` PASS — but **Dockerfile never built, stack never
  brought up, no study loaded, no `nginx -t`, no Dockerfile lint,
  Orthanc DICOMweb plugin unverified, gateway root path + CORS
  unverified** (no Docker in this VM).

**Justification:** Three of the five sub-requirements (installer,
upgrade, rollback) have no evidence at all because no installer/desktop
build exists, performance was evaluated only at toy scale, and the
deployment package has never run. "Security findings reviewed" is the
only sub-requirement met, and even there CSP enforcement is unobserved.
This gate is NOT_VERIFIED — it has not been attempted, not merely
failed — and cannot be passed without a Docker-host deployment trial
and a decision on whether a desktop installer is in scope at all.

### Gate 8 — Diagnostic Use Readiness — **FAIL (final)**

**Requirement (Master Prompt §29):** Formal intended use established.
Applicable regulatory requirements assessed. Independent clinical review
completed. Required clinical validation completed. Required regulatory
authorization established. The Master Prompt states explicitly:
"Gate 8 cannot be passed solely by an AI agent or automated test suite."

**Evidence:** None of the five sub-requirements has been attempted:
- No formal intended use has been established (no intended-use document
  exists in the repo).
- No regulatory assessment has been performed (IEC 62304 / ISO 14971 /
  IEC 62366-1 / applicable medical-device regulations are listed as
  "investigate applicability" in Phase 18 — not done; no risk-management
  register exists in `docs/validation/`).
- No independent clinical review has been completed.
- No clinical validation has been completed (all validation is synthetic
  phantoms + headless Chromium; no clinical series, no radiologist
  review).
- No regulatory authorization exists (no FDA/CE or other clearance;
  the Master Prompt's own rule 17 forbids claiming regulatory approval
  or diagnostic suitability without independent evidence, and §30's
  highest readiness status `DIAGNOSTIC_USE_AUTHORIZED` is explicitly
  "only when independently established and documented").

**Justification:** This is a FAIL, not merely NOT_VERIFIED, because the
gap is structural, not observational: passing Gate 8 requires work that
this project, by its own charter, cannot do by itself — a formally
established intended use, a regulatory assessment (IEC 62304, ISO 14971,
IEC 62366-1, target-market device regulations), independent clinical
review, clinical validation on real data with qualified reviewers, and
regulatory authorization where required. Automated tests and an AI agent
cannot supply any of these. The viewer is and remains
ENGINEERING_PROTOTYPE, NOT_READY for clinical use. What would be needed
instead: (1) a written intended-use statement and target-market
regulatory determination; (2) a risk-management file per ISO 14971 and a
software lifecycle per IEC 62304; (3) clinical validation on real,
de-identified clinical series against independent ground truth, reviewed
by qualified radiologists; (4) usability validation per IEC 62366-1;
(5) regulatory submission/authorization in each intended market; and
(6) a quality-management system covering the whole of it. None of this
is in scope for the current engineering track.

---

## 3. Consolidated evidence register (Milestones A–G)

Every row: check → command (as recorded) → recorded result → dataset →
evidence file. Rows that carried a **TO RE-CONFIRM (H2)** mark in the
draft were re-run by the coordinator in the H2 final regression
(2026-12-01, §8) and now show their final verified values.

### 3.1 Milestone A — Foundation (first vertical slice)

| # | Check | Command (as recorded) | Recorded result | Dataset | Evidence file |
|---|---|---|---|---|---|
| A-01 | Geometry validation (Python) | `datasets/.venv/bin/python datasets/validate_geometry.py` | **31/31 PASS** — distance 50.0000 mm, angle 90.0000°, oblique 40.0000 mm, HU 76 / −1024 exact | `datasets/synthetic-ct-phantom/` (5 slices, 256×256, 0.5×0.5 mm, z −4…+4 mm) + `synthetic-ct-oblique/` | `artifacts/validation/geometry-validation.txt` (superseded by 47/47 below), `artifacts/validation/mvp-evidence-note.md` |
| A-02 | Unit tests (Vitest) | `cd apps/viewer && npx vitest run` | **25/25 PASS** (1 file, Vitest 3.2.4, 666 ms) | — (unit) | `artifacts/validation/mvp-evidence-note.md` |
| A-03 | Production build | `cd apps/viewer && npm run build` | **PASS** — `tsc -b && vite build`, 26.28 s, `dist/index.html` exists, ~9.5 MB. Rollup chunk-size warning (>500 kB chunks) | — | `artifacts/validation/mvp-evidence-note.md` |
| A-04 | Dev/preview servers | `npm run dev` / `npm run preview` | **PASS (builder-reported, not re-run by coordinator)** — Vite ready 252 ms, HTTP 200 on 5173; preview HTTP 200 on 4173 | — | `artifacts/validation/mvp-evidence-note.md` |
| A-05 | First browser render | — | **NOT_VERIFIED** — no GPU / no browser automation in this VM; import → decode → pixels on screen never observed | — | `artifacts/validation/mvp-evidence-note.md` |
| A-06 | DICOMweb vs live PACS | — | **NOT_VERIFIED** — stub only; no test PACS in this VM | — | `artifacts/validation/mvp-evidence-note.md` |

### 3.2 Milestone B — Core 2D Workstation (B1–B7)

| # | Check | Command (as recorded) | Recorded result | Dataset | Evidence file |
|---|---|---|---|---|---|
| B-01 | Geometry validation (Python) | `datasets/.venv/bin/python datasets/validate_geometry.py` | **47/47 PASS** — 31 original + 16 new (8 ROI + 8 isolation) | + `synthetic-roi-phantom/` (1 slice; block 100 HU / disk 50 HU / bg −1024 HU) + `synthetic-isolation/` (2 studies, same name, IDs VIARA-ISO-001/002, markers HU 76 vs 200) | `artifacts/validation/geometry-validation.txt` (regenerated), `artifacts/validation/milestone-b-evidence-note.md` |
| B-02 | Unit tests (Vitest) | `cd apps/viewer && npx vitest run` | **83/83 PASS** (3 files) — geometry 25, measurements 21 (incl. 4 new `applyRescale`), launch-isolation 37 | — (unit) | `artifacts/validation/milestone-b-evidence-note.md` |
| B-03 | Production build | `cd apps/viewer && npm run build` | **PASS** — 25.70 s, `dist/index.html` exists. Rollup chunk-size warning persists (4.60 MB JS chunk) | — | `artifacts/validation/milestone-b-evidence-note.md` |
| B-04 | Defect fixed: ROI rescale | — | ROI stats had ignored DICOM rescale (would have read 1100 instead of HU 76). Fixed with `applyRescale` + 4 unit tests | ROI phantom | `artifacts/validation/milestone-b-evidence-note.md` |
| B-05 | Real-browser render / live PACS / memory baseline | — | **NOT_VERIFIED** (all three) | — | `artifacts/validation/milestone-b-evidence-note.md` |

### 3.3 Browser verification packaging (v1–v3) — between B and C

| # | Check | Command / action (as recorded) | Recorded result | Dataset | Evidence file |
|---|---|---|---|---|---|
| V-01 | Single-file build attempt | `vite-plugin-singlefile` build (temp config, `--no-save`) | **FAILED (honest)** — build succeeded (8.4 MB inlined index.html) but decode workers (3.0 + 4.2 MB) remain separate files and WASM decoders absent from output. Temp config + output removed; `package.json` unchanged | — | `artifacts/validation/browser-verification-results.md` §1 |
| V-02 | ZIP v1 upload | remote-storage upload of `VIARA-viewer-verification.zip` (2,939,221 bytes, 33 entries) | Uploaded; link expires 2026-12-03 00:57 EET. **SUPERSEDED — do not use** (absolute-path blank-page bug) | 3 synthetic datasets | `artifacts/validation/browser-verification-results.md` §2 |
| V-03 | Blank-page defect (user-found) | User report + curl HTTP checks on :4180/:4181 | **CONFIRMED + FIXED** — v1 `dist/index.html` used absolute `/assets/...` (Vite default `base: '/'`); 404 under subpath `/viewer-dist/`. Fix: `base: './'` in `vite.config.ts`. Re-verified: build PASS (27.30 s), Vitest 83/83, geometry 47/47; all subpath assets HTTP 200 | — | `artifacts/validation/browser-verification-results.md` §0 |
| V-04 | ZIP v2 upload | Re-upload (2,939,638 bytes, 33 entries, `unzip -t` clean) | Link expires 2026-12-03 01:03 EET. **SUPERSEDED — do not use** (startup crash) | 3 synthetic datasets | `artifacts/validation/browser-verification-results.md` §2 |
| V-05 | Startup crash (user-found) | User Console screenshot; reproduced twice in headless Chromium (Playwright) | **CONFIRMED, ROOT-CAUSED, FIXED, VERIFIED HEADLESS** — `Uncaught TypeError: Class extends value undefined is not a constructor or null` at bundle offset 4385. Root cause: Vite stubbed Node's `events` builtin; `xmlbuilder2` (via vtk.js) extends `EventEmitter` → threw before React mounted. Fix: `events@3.3.0` + `resolve.alias: { events: 'events' }`. Verified headless: app mounts ("Viewer ready", zero page errors), phantom imports + renders (237 gray levels). Tests: build PASS (24.98 s), Vitest 83/83, geometry 47/47. Screenshot `viewer-fixed-headless.png` | CT phantom | `artifacts/validation/browser-verification-results.md` §0b |
| V-06 | ZIP v3 upload | Fresh upload by parent agent (2,944,088 bytes, 33 entries, `unzip -t` clean) | Link: https://muse.ai/files/1351317791408285/985088874320581/cvey319l4lx2vyg4it2r7sm2/VIARA-viewer-verification.zip — expires **2026-12-03 01:46 EET**. **SUPERSEDED by v4 — do not use** (pre-C/D/E/F/G) | 3 synthetic datasets | `artifacts/validation/browser-verification-results.md` §2b |
| V-07 | Checklist | — | `browser-verification-checklist.md` (C0–C12). Correction recorded: ROI ground truth is block 100 HU / disk 50 HU / bg −1024 HU (not the main phantom's HU 76) | — | `artifacts/validation/browser-verification-checklist.md` |

### 3.4 Milestone C — Quantitative Imaging (C1–C6)

Tolerances declared BEFORE any C6 measurement ran
(`artifacts/validation/milestone-c-tolerances.md`).

| # | Check | Command (as recorded) | Recorded result | Dataset | Evidence file |
|---|---|---|---|---|---|
| C-01 | Type check | `cd apps/viewer && npx tsc -b` | **PASS** (exit 0) | — | `artifacts/validation/milestone-c-evidence-note.md` |
| C-02 | Unit tests (Vitest) | `cd apps/viewer && npm test` | **150/150 PASS** (7 files, ~5.7 s) — geometry 25, measurements 21, launch-isolation 37, persistence 24, history 7, audit 17, dicomweb 19 | — (unit) | `artifacts/validation/milestone-c-evidence-note.md` |
| C-03 | Geometry validation (Python) | `datasets/.venv/bin/python datasets/validate_geometry.py` | **47/47 PASS** | CT + ROI + isolation phantoms | `artifacts/validation/milestone-c-evidence-note.md` |
| C-04 | Production build | `cd apps/viewer && npm run build` | **PASS** — 29.50 s, `dist/index.html` exists. Rollup chunk-size warning persists (4.65 MB JS chunk) | — | `artifacts/validation/milestone-c-evidence-note.md` |
| C-05 | Headless end-to-end check | `node tests/headless/milestone-c-check.mjs` (serves `dist/` on :4173 + mock DICOMweb on :8043, drives headless Chromium) | **31/31 PASS** (final run 2026-12-01 ~00:19 UTC). Observed: distance 50.0 mm, angle 90.0°, ROI ellipse mean 50.0 HU (n=805, area 201.2 mm²), ROI rect mean 100.0 HU (n=4096, area 1024.7 mm²), persistence across reload + export/import round-trip, QIDO-RS 4 studies incl. `Phantom^Test`, audit shows study-opened + measurement-saved, zero page/failed-request/console errors (excl. known dicom-parser VR warning). Screenshot `milestone-c-headless.png` | CT phantom, ROI phantom, mock DICOMweb | `artifacts/validation/milestone-c-evidence-note.md` |
| C-06 | Defects fixed (5) | — | (1) ROI double-rescale (loader already applies rescale; HU-100 block had read −924); (2) mock-server CORS + stale server shadowing :8043; (3) audit log poisoned persistence load (`viara.audit.log` broke `loadAll()` — fixed with `viara.*` key namespace + 2 regression tests); (4) favicon 404 console error; (5) audit events never recorded (wired `App.tsx` handlers) | — | `artifacts/validation/milestone-c-evidence-note.md` |
| C-07 | GPU-machine render / live PACS / memory baseline | — | **NOT_VERIFIED** (all three); user could not test 2026-12-01 | — | `artifacts/validation/milestone-c-evidence-note.md` |

### 3.5 Milestone D — Volumetric Imaging (D1 volume math + D2–D5 UI)

Tolerances declared BEFORE testing
(`artifacts/validation/milestone-d-tolerances.md`).

| # | Check | Command (as recorded) | Recorded result | Dataset | Evidence file |
|---|---|---|---|---|---|
| D-01 | Volume validation (Python, D1) | `datasets/.venv/bin/python datasets/validate_volume.py` | **25/25 PASS** (as recorded in `volume-validation.txt`) — sphere 4169 voxels / 100 HU, MIP/MinIP/AvgIP analytic values, 5 bad-geometry series refused with expected codes | `datasets/synthetic-volume-phantom/` (24 slices, 64×64, 1.0 mm, 10 mm sphere HU 100 at (0,0,0)) + `synthetic-volume-bad-geometry/` (bad-spacing / bad-gap / bad-iop / bad-duplicate / bad-missing) | `artifacts/validation/volume-validation.txt`, `artifacts/validation/milestone-d-evidence-note.md` |
| D-02 | Volume unit tests (D1) | `cd apps/viewer && npx vitest run` (volume.test.ts) | **30/30 PASS** (volume module); full suite **180/180 PASS** at D1 | — (unit) | `PROJECT_EXECUTION_STATE.md` (Milestone D1 entry) |
| D-03 | Unit tests (D2–D5) | `cd apps/viewer && npx vitest run` | **199/199 PASS** (+19 mpr tests) | — (unit) | `artifacts/validation/milestone-d-evidence-note.md` |
| D-04 | Production build | `cd apps/viewer && npm run build` | **PASS** (tsc clean, ~26 s; Rollup chunk-size warning persists) | — | `artifacts/validation/milestone-d-evidence-note.md` |
| D-05 | Headless C-check (regression) | `node tests/headless/milestone-c-check.mjs` | **31/31 PASS** | — | `artifacts/validation/milestone-d-evidence-note.md` |
| D-06 | Headless D-probe | `node tests/headless/milestone-d-probe.mjs` | **19/19 PASS** — MPR ready headless (SwiftShader DID expose WebGL2); crosshair (0,0,0) mm; axial 13/24, coronal/sagittal 33/64; click in coronal moves shared point (z 0 → +6.4, axial 13 → 20); drag raises x (6.4 → 12.8); axial MIP "MIP — 10 mm slab" + cross-check 100.0 HU; 3D slot opens (CT-Bone); bad-gap refused `[slice-gap]`; MPR disabled for single-slice; zero page/console errors. Screenshots `milestone-d-headless-mpr/mip/3d/refusal.png` | Volume phantom + bad-gap series | `artifacts/validation/milestone-d-evidence-note.md` |
| D-07 | Pixel verification (screenshots) | Colour-filtered blob analysis of D-probe screenshots | Reformatted disks circular — aspect 0.95–1.00 (3-col layout), 1.00–1.02 (2×2 layout) after re-fit fix | Volume phantom | `artifacts/validation/milestone-d-evidence-note.md` |
| D-08 | Geometry validation (carried) | — | **47/47 PASS** — datasets unchanged; **not re-run** at D2–D5 (no dataset/geometry code changed) | — | `artifacts/validation/milestone-d-evidence-note.md` |
| D-09 | Defects fixed (2 + 1 transient) | — | (1) MPR canvases stretched 3.1:1 after layout change — fixed with `RenderingEngine.resize()` + `resetCameraForResize()`; (2) crosshair readout stale after click — fixed by reading `CORNERSTONE_TOOLS_CROSSHAIR_TOOL_CENTER_CHANGED`. **Unexplained transient:** one build crashed on mount (`Object.defineProperty called on non-object` in @oozcitak/dom init); identical source rebuilt cleanly twice, byte-identical (md5 `fff31edab78edd9927094ede9509ee6e`) — root cause NOT established; mitigation: always mount-check the exact dist before shipping | — | `artifacts/validation/milestone-d-evidence-note.md` |
| D-10 | GPU-machine render / real clinical series / WebGL-gate in a truly WebGL-less browser / 3D drag-rotate / DICOMweb series into MPR / memory at scale | — | **NOT_VERIFIED** (all) | — | `artifacts/validation/milestone-d-evidence-note.md` |

### 3.6 Milestone E — Advanced Imaging (segmentation + registration)

Tolerances declared BEFORE any E test ran
(`artifacts/validation/milestone-e-tolerances.md`).

| # | Check | Command (as recorded) | Recorded result | Dataset | Evidence file |
|---|---|---|---|---|---|
| E-01 | Type check | `cd apps/viewer && npx tsc -b` | **PASS** (clean) | — | `artifacts/validation/milestone-e-evidence-note.md` |
| E-02 | Unit tests (Vitest) | `cd apps/viewer && npm test` | **256/256 PASS** (12 files) — incl. segmentation 21/21, registration 18/18, persistence-segments 18/18 | — (unit) | `artifacts/validation/milestone-e-evidence-note.md` |
| E-03 | Geometry validation (Python) | `datasets/.venv/bin/python datasets/validate_geometry.py` | **47/47 PASS** | CT + ROI + isolation phantoms | `artifacts/validation/milestone-e-evidence-note.md` |
| E-04 | Volume validation (Python) | `datasets/.venv/bin/python datasets/validate_volume.py` | **36/36 PASS** (26 pre-existing + 10 shifted-series) — the on-disk `volume-validation.txt` conflict is **RESOLVED in H2** (regenerated by the coordinator; now records "36 PASS, 0 FAIL") — see §5 item 1 | Volume phantom + `synthetic-volume-shifted/` (same study, series 2, IPP shifted (+5.0, −2.0, +3.0) mm, 4169 voxels) | `artifacts/validation/milestone-e-evidence-note.md`; `artifacts/validation/volume-validation.txt` (regenerated in H2) |
| E-05 | Production build | `cd apps/viewer && npm run build` | **PASS** (28–32 s; final bundle `dist/assets/index-C3xJrJ5K.js`, md5 `764770858d5fec2b308f6a86816f808d`) | — | `artifacts/validation/milestone-e-evidence-note.md` |
| E-06 | Headless C-check (regression) | `node tests/headless/milestone-c-check.mjs` | **31/31 PASS** | — | `artifacts/validation/milestone-e-evidence-note.md` |
| E-07 | Headless D-probe (regression) | `node tests/headless/milestone-d-probe.mjs` | **19/19 PASS** | — | `artifacts/validation/milestone-e-evidence-note.md` |
| E-08 | Headless E-check | `node tests/headless/milestone-e-check.mjs` | **34/34 PASS** — threshold 4169 voxels / 4169.0 mm³ / mean 100.0 HU; region grow 4169 voxels; brush 27 voxels (analytic 29, tolerance 27–32) with erase + undo; recovered translation **(5.0, −2.0, 3.0) mm exact, RMS 0.33 mm**; <3-pair explicit error; FoR NOT-matched warning (original phantom has no FoR UID — kept as-is by coordinator decision); persistence across reload + JSON export round-trip (RLE 4169 ones, transform [5.008, −1.991, 3.000]); zero page/failed-request/console errors. Screenshot `milestone-e-headless.png` | Volume phantom + shifted series | `artifacts/validation/milestone-e-evidence-note.md` |
| E-09 | Defects fixed (2) | — | (1) Segment stats invisible (CSS flex squeeze to width 0); (2) stack viewports never re-fit after layout change + click mapping shifted ~2.7 mm by the viewport label wrapping — fixed with per-viewport `resetCameraForResize()` + down-frame pixel capture + single-line label. E-check went 29/34 → 31/34 → 34/34 | — | `artifacts/validation/milestone-e-evidence-note.md` |
| E-10 | DICOM SEG export | — | **NOT BUILT (deliberate)** — no DICOM writer/validator dependency; a hand-built SEG cannot be validated in this VM; never faked. JSON is the export | — | `artifacts/validation/milestone-e-evidence-note.md` |
| E-11 | GPU-machine render / live PACS / real clinical series / memory at scale / WebGL-gate | — | **NOT_VERIFIED** (all) | — | `artifacts/validation/milestone-e-evidence-note.md` |

### 3.7 Milestone F — Clinical Integration (hanging protocols, comparison, sync, cache, export)

Tolerances/budgets declared BEFORE any F test ran
(`artifacts/validation/milestone-f-tolerances.md`).

| # | Check | Command (as recorded) | Recorded result | Dataset | Evidence file |
|---|---|---|---|---|---|
| F-01 | Type check | `cd apps/viewer && npx tsc -b` | **PASS** (clean) | — | `artifacts/validation/milestone-f-evidence-note.md` |
| F-02 | Unit tests (Vitest) | `cd apps/viewer && npx vitest run` | **324/324 PASS** (16 files) — hanging 13, sync 23, cache 22, export 10 (+ earlier suites) | — (unit) | `artifacts/validation/milestone-f-evidence-note.md` |
| F-03 | Production build | `cd apps/viewer && npm run build` | **PASS** (27.05 s; main bundle `dist/assets/index-CjpL46wB.js`, 4,733,083 bytes, md5 `e853166e2bdf4a58c997ec3366a0f06b`, gzip 1,338,959 bytes) | — | `artifacts/validation/milestone-f-evidence-note.md` |
| F-04 | Geometry validation (Python) | `.venv/bin/python datasets/validate_geometry.py` | **47/47 PASS** | CT + ROI + isolation phantoms | `artifacts/validation/milestone-f-evidence-note.md` |
| F-05 | Volume validation (Python) | `.venv/bin/python datasets/validate_volume.py` | **36/36 PASS** (as recorded in the note; the on-disk txt conflict is **RESOLVED in H2** — regenerated, "36 PASS, 0 FAIL", see §5 item 1) | Volume + shifted phantoms | `artifacts/validation/milestone-f-evidence-note.md` |
| F-06 | Large-series validation (Python) | `.venv/bin/python datasets/validate_large_series.py` | **15/15 PASS** | `synthetic-large-series/` (200 slices, 64×64, 1.0 mm, z −100…+99 mm) | `artifacts/validation/milestone-f-evidence-note.md` |
| F-07 | Comparison validation (Python) | `.venv/bin/python datasets/validate_comparison.py` | **10/10 PASS** | `synthetic-comparison/` (same PatientID VIARA-CMP-001, shared FoR UID, dates 20260115 / 20251201, 3 slices each) | `artifacts/validation/milestone-f-evidence-note.md` |
| F-08 | Headless C-check (regression) | `node tests/headless/milestone-c-check.mjs` | **31/31 PASS** (final dist) | — | `artifacts/validation/milestone-f-evidence-note.md` |
| F-09 | Headless D-probe (regression) | `node tests/headless/milestone-d-probe.mjs` | **19/19 PASS** (final dist) | — | `artifacts/validation/milestone-f-evidence-note.md` |
| F-10 | Headless E-check (regression) | `node tests/headless/milestone-e-check.mjs` | **34/34 PASS** (final dist) | — | `artifacts/validation/milestone-f-evidence-note.md` |
| F-11 | Headless F-check | `node tests/headless/milestone-f-check.mjs` | **36/36 PASS** (as recorded at Milestone F; superseded by the H2 final run, **37/37 PASS** — see G-17 / §8) — CT protocol MPR visible 166 ms after study-header click (budget 10 s); 200-slice import 1,366 ms; cache `0.0 MB / 512 MB · 3 images` at slice 100 **(B-15 correction 2026-12-01: path-dependent — auditor measured 8 on a 1→50→100 path; count is cumulative, now labelled "(tracked this session)")**; rapid navigation settles on slice 50/200; PNG export 64×184 with dark footer (mean 46.2), label `NON-DIAGNOSTIC — derived image`; same-patient comparison opens (dates 2026-01-15 / 2025-12-01), linked scroll moves prior to slice 3/3; different-patient pair (VIARA-ISO-001 vs VIARA-ISO-002) refused with explicit Patient ID mismatch error; zero page/failed-request/console errors. Screenshot `milestone-f-headless.png` | Volume phantom, large series, comparison pair, isolation pair | `artifacts/validation/milestone-f-evidence-note.md` |
| F-12 | Defects fixed (7) | — | TS2448 ordering, invalid `captureMode="idle"`, optional rows/columns guard, wrong `ExportPanel` props, missing `imagesForAssignment` helper, comparison slot-0 assignment, harness metadata-colon mismatch (first F-check run 35/36 → 36/36) | — | `artifacts/validation/milestone-f-evidence-note.md` |
| F-13 | Known limitation: LRU accounting lags one navigation | — | Image first shown by an import is not LRU-counted until the first frame change (`0 images` right after 200-slice import). Cornerstone cache still holds the image. Fix before any memory claim at scale | Large series | `artifacts/validation/milestone-f-evidence-note.md` |
| F-14 | GPU-machine render / live PACS / real clinical series / memory at scale / real-GPU performance / pixel-level linked-window VOI equality / negative sync case headless | — | **NOT_VERIFIED** (all) | — | `artifacts/validation/milestone-f-evidence-note.md` |

### 3.8 Milestone G — VIARA Integration + Deployment (G1–G4)

No code was run from `references/VIARA-RCMS/` anywhere in this milestone
(plain file reading only).

| # | Check | Command / action (as recorded) | Recorded result | Dataset | Evidence file |
|---|---|---|---|---|---|
| G-01 | G1 launch-contract verification (code reading) | Plain read of `references/VIARA-RCMS/` backend + frontend | **Documented** in `docs/reverse-engineering/18-viara-launch-contract.md` (23-row comparison table): issuance `POST /api/pacs/viewer-session`; JWT HS256 scope `pacs-viewer`, lifetime `min(600, parent login remaining)` s; fragment transport `#viaraToken=`; renewal `POST /api/pacs/viewer-renew` every 8 min; gateway `/api/pacs/dicom-web`; scope enforcement `assertDicomWebStudyScope` (403 out-of-scope, empty-browse 200 + `X-VIARA-DICOMweb-Scoped`). **Discrepancy:** backend comments claim an httpOnly `pacs_viewer_token` cookie no code sets — needs live confirmation | VIARA RCMS reference (read-only) | `docs/reverse-engineering/18-viara-launch-contract.md`, `artifacts/validation/milestone-g-evidence-note.md` |
| G-02 | G1 viewer adjustments + tests | `npx vitest run` (launch-isolation 37→65, dicomweb 19→28) | Viewer now: 600 s default, multi-study scope list, JWT `exp` read (decode-only), renewal API. Kept stricter: DICOM-strict UID validation, no query-string token, no auto-renewal timer, no postMessage intake | — (unit) | `artifacts/validation/milestone-g-evidence-note.md` |
| G-03 | G2 deployment package — static validation | `python3 -c yaml.safe_load` (PyYAML 6.0.1); `sh -n`; `curl` Docker Hub API; real `npm run build` | **PASS (static only)** — compose parses (3 services, mock under profile `mock`, loopback-bound, `ORTHANC_PASSWORD` required via `:?`); Dockerfile references the real build (`npm ci` + `npm run build` → `dist/`, 26.66 s, bundle `index-DAkm1li6.js` 4,734.26 kB, `dist/config.json` present); entrypoint renders valid JSON in 3 executed cases; shell scripts parse; image tags verified live on Docker Hub (`orthancteam/orthanc:24.3.5-full` tag id 628925523, `nginx:1.27-alpine`, `node:24-alpine`); Orthanc version/binding matches VIARA's own compose | — | `artifacts/validation/milestone-g2-deployment-validation.md` |
| G-04 | G2 deployment — what could NOT be validated | — | **NOT_VERIFIED:** Dockerfile never built, stack never up, no study loaded, no `nginx -t`, no Dockerfile lint, Orthanc DICOMweb plugin unverified, VIARA gateway DICOMweb root path + CORS unverified (no Docker in this VM) | — | `artifacts/validation/milestone-g2-deployment-validation.md` |
| G-05 | G3 security review (static) | Code reading + greps (commands verbatim in §2 of the review) | **Reviewed.** Passed: tokens sessionStorage-only, never in logs/URLs/exports; zero `console.*` in `src/`; no XSS sinks; no postMessage; secrets sweep clean. **Fixed:** G3-1 (Medium — failed launch left token in URL fragment; `settleLaunchAttempt()`), G3-2 (Low — failed launch never audited at launch time). **Recorded, not fixed:** G3-3 out-of-scope assignment not audited; G3-4 launch-time-only expiry; G3-5 dead `launch.baseUrl`; G3-6 `resolveDicomWebToken` no production call site; G3-7 audit free-text can carry pasted annotation text; G3-8 out-of-scope local imports load into state; G3-10 settings token survives close-study until tab close (by design). CSP was FAILING at review time, now CLOSED by the G2 nginx config (matches the G3 required list) — **enforcement unobserved, no running server** | — | `artifacts/validation/milestone-g-security-review.md` |
| G-06 | G3 tests after fixes | `npx tsc -b`; `npx vitest run` | `tsc` exit 0; Vitest **327/327 PASS** (16 files) at that point in the milestone — mid-milestone snapshot, superseded by G4's 370/370 (see §5, apparent conflict, resolved) | — (unit) | `artifacts/validation/milestone-g-security-review.md` §1.3 |
| G-07 | H2 final regression — type check | `cd apps/viewer && npx tsc -b` | **PASS** (exit 0) — final H2, 2026-12-01 | — | `artifacts/validation/milestone-g-evidence-note.md` |
| G-08 | H2 final regression — unit tests | `cd apps/viewer && npx vitest run` | **394/394 PASS** (17 files) — final H2, 2026-12-01 (+24 vs the G4 370/370) | — (unit) | `artifacts/validation/milestone-g-evidence-note.md` |
| G-09 | H2 final regression — production build | `cd apps/viewer && npm run build` | **PASS** (27.59 s; bundle `dist/assets/index-C4vEbMX0.js`, 4,736,715 bytes, md5 `2ae5a2ca14f6429daaa2ea1e6aca8458`; zero `__vite-browser-external`). Final H2, 2026-12-01. This build is byte-identical to the H1 build 5 and mount-checked. (G4 historical build: 25.63 s, `index-DAkm1li6.js`, md5 `64bf43bfbf05cbf5a89a14a4a2db0ab5`.) | — | `artifacts/validation/milestone-g-evidence-note.md` |
| G-10 | H2 — geometry validation | `datasets/.venv/bin/python datasets/validate_geometry.py` | **47/47 PASS** — final H2, 2026-12-01 | CT + ROI + isolation phantoms | `artifacts/validation/milestone-g-evidence-note.md` |
| G-11 | H2 — volume validation | `datasets/.venv/bin/python datasets/validate_volume.py` | **36/36 PASS** — final H2, 2026-12-01; `volume-validation.txt` regenerated by the coordinator, now '36 PASS, 0 FAIL' (§5 item 1, RESOLVED) | Volume + shifted phantoms | `artifacts/validation/milestone-g-evidence-note.md` |
| G-12 | H2 — large-series validation | `datasets/.venv/bin/python datasets/validate_large_series.py` | **15/15 PASS** — final H2, 2026-12-01 | Large series | `artifacts/validation/milestone-g-evidence-note.md` |
| G-13 | H2 — comparison validation | `datasets/.venv/bin/python datasets/validate_comparison.py` | **10/10 PASS** — final H2, 2026-12-01 | Comparison pair | `artifacts/validation/milestone-g-evidence-note.md` |
| G-14 | H2 — headless C-check (regression, final dist) | `node tests/headless/milestone-c-check.mjs` | **31/31 PASS** — final H2, 2026-12-01 | CT + ROI phantoms, mock DICOMweb | `artifacts/validation/milestone-g-evidence-note.md` |
| G-15 | H2 — headless D-probe (regression, final dist) | `node tests/headless/milestone-d-probe.mjs` | **19/19 PASS** — final H2, 2026-12-01 | Volume phantom | `artifacts/validation/milestone-g-evidence-note.md` |
| G-16 | H2 — headless E-check (regression, final dist) | `node tests/headless/milestone-e-check.mjs` | **34/34 PASS** — final H2, 2026-12-01 | Volume + shifted phantoms | `artifacts/validation/milestone-g-evidence-note.md` |
| G-17 | H2 — headless F-check (regression, final dist) | `node tests/headless/milestone-f-check.mjs` | **37/37 PASS** — final H2, 2026-12-01 (36 as at Milestone F + 1 new H1 LRU assertion; the F LRU accounting gap is fixed — see §7) | Volume, large series, comparison + isolation pairs | `artifacts/validation/milestone-g-evidence-note.md` |
| G-18 | ZIP v4 packaged + uploaded | `unzip -t` + remote-storage upload (one run, exit 0) | `artifacts/validation/VIARA-viewer-verification.zip` (3,238,304 bytes, 328 files, integrity clean; bundle md5 inside ZIP re-checked: `64bf43bfbf05cbf5a89a14a4a2db0ab5`). Link: https://muse.ai/files/1351317791408285/1684132809778600/nlgz3whtuh0t1n985yk9zqmm/VIARA-viewer-verification.zip — **expires 2026-12-03 07:43 EET**. v3 superseded. **TODO (coordinator): replace with v5 ZIP link + expiry when packaged.** | All 9 synthetic dataset folders + ground-truth.json | `artifacts/validation/milestone-g-evidence-note.md`, `artifacts/validation/browser-verification-results.md` §2c |
| G-19 | Checklist updated | — | `browser-verification-checklist.md` now covers C0–C12 + D/E/F/G (launch + DICOMweb sections corrected to 600 s, multi-study scope, real QIDO/WADO client) | — | `artifacts/validation/milestone-g-evidence-note.md` |
| G-20 | GPU-machine render / live PACS + real VIARA gateway / deployment run / CSP enforcement / memory at scale / real-GPU performance / real clinical series | — | **NOT_VERIFIED** (all) | — | `artifacts/validation/milestone-g-evidence-note.md` |

### 3.9 Milestone H — Final Verification (H3/H4 final)

| # | Check | Command / action | Recorded result | Dataset | Evidence file |
|---|---|---|---|---|---|
| H-01 | Gates 1–8 final assessment | Plain reading of Master Prompt §29 + all evidence notes | Final verdicts in §2 above (Gate 1 PASS; Gates 2–6 CONDITIONAL; Gate 7 NOT_VERIFIED; Gate 8 FAIL) | — | This file (FINAL) |
| H-02 | H2 regression run (coordinator) | Re-ran G-07…G-17 on the final source/dist (bundle `index-C4vEbMX0.js`, md5 `2ae5a2ca14f6429daaa2ea1e6aca8458`) | **COMPLETE 2026-12-01** — `tsc -b` PASS; Vitest **394/394 PASS** (17 files); build PASS (27.59 s); geometry **47/47**; volume **36/36** (txt regenerated); large-series **15/15**; comparison **10/10**; headless C **31/31**, D **19/19**, E **34/34**, F **37/37**. Full detail in §8 | — | This file (§8) |
| H-03 | H1 fixes in the final build | Coordinator fixes G3-3…G3-8, G3-10 + F LRU fix (see §7) | All in the final build: G3-3 out-of-scope refusal audited + banner (dedup by study UID); G3-4 per-request launch-token expiry re-check + 401→token-expired; G3-5 dead `launch.baseUrl` removed; G3-6 `resolveDicomWebToken` consolidated (DicomWebSettings delegates to it); G3-7 narrow audit redaction (`redactAuditDetail`, best-effort); G3-8 out-of-scope studies refused at import in launched mode; G3-10 RECORDED by design (settings token survives close-study until tab close); F LRU accounting gap fixed (first image counted at import; cache now reads 2 images after the 200-slice import in the F-check) | — | `docs/validation/evidence-register.md` (§7); `docs/delivery/handover.md` |
| H-04 | D-transient reproduced (H1) | Coordinator rebuilds in H1 | **REPRODUCED** — the bundler emits @oozcitak/dom lazy-module wrappers eagerly in ~1 of 5 builds; bad build md5 `9d3527d14c67ee8cdaf4a7392f7b6965` (`index-DVkdCw1F.js`) crashed on mount with the exact `Object.defineProperty called on non-object` error; good builds md5 `2ae5a2ca…`. Deeper "why emission varies" not fully established. Standing mitigation (proven necessary): always mount-check the exact dist before shipping; never ship an unchecked rebuild. Recommended follow-up: build-determinism fix (emission pinning / @oozcitak/dom dedupe / post-build mount gate in packaging) | — | This file (§7); `docs/delivery/handover.md` |

---

## 4. Datasets used (synthetic ground truth)

| Dataset folder | Contents / ground truth | Validators |
|---|---|---|
| `datasets/synthetic-ct-phantom/` | 5 slices, 256×256, 0.5×0.5 mm, z −4…+4 mm; markers A/B/C; distance 50.0 mm, angle 90.0°, HU 76 / −1024 | `validate_geometry.py` (47-check run) |
| `datasets/synthetic-ct-oblique/` | Single slice, anisotropic spacing 0.5×1.0 mm, 45° IOP; distance 40.0 mm | `validate_geometry.py` |
| `datasets/synthetic-roi-phantom/` | 1 slice; uniform block 100 HU (4096 px), disk 50 HU (1257 px), background −1024 HU | `validate_geometry.py` |
| `datasets/synthetic-isolation/` | 2 studies × 2 slices; same name `Ahmed^Mohamed`, Patient IDs VIARA-ISO-001 / VIARA-ISO-002, markers HU 76 vs 200 | `validate_geometry.py` |
| `datasets/synthetic-volume-phantom/` | 24 slices, 64×64, 1.0 mm; 10 mm sphere HU 100 at patient (0,0,0); 4169 voxels | `validate_volume.py` |
| `datasets/synthetic-volume-bad-geometry/` | 5 defective series (bad-spacing / bad-gap / bad-iop / bad-duplicate / bad-missing) — each must be refused with its expected code | `validate_volume.py` |
| `datasets/synthetic-volume-shifted/` | Same study as volume phantom, series 2; IPP shifted (+5.0, −2.0, +3.0) mm; FoR UID present only here | `validate_volume.py` |
| `datasets/synthetic-large-series/` | 200 slices, 64×64, 1.0 mm, z −100…+99 mm | `validate_large_series.py` (15/15) |
| `datasets/synthetic-comparison/` | 2 studies, same PatientID VIARA-CMP-001, shared FoR UID, dates 20260115 / 20251201, 3 slices each | `validate_comparison.py` (10/10) |

Generators: `datasets/generate_synthetic.py`, `generate_volume_phantom.py`,
`generate_large_series.py`, `generate_comparison.py`. Ground truth:
`datasets/ground-truth.json`. All synthetic; no patient data; no public
clinical dataset (TCIA / pydicom / 3D Slicer sample data) was ever adopted.

---

## 5. Conflicts and discrepancies found while compiling this register

1. **Volume validation: 25 vs 36 — RESOLVED in H2 (2026-12-01).**
   `artifacts/validation/volume-validation.txt` recorded "25 PASS, 0 FAIL"
   (the D1-era output) while the Milestone E, F and G evidence notes
   recorded `validate_volume.py` as **36/36 PASS** (26 pre-existing + 10
   shifted-series checks added in Milestone E). The coordinator
   **regenerated `volume-validation.txt` in H2**; it now records
   **"36 PASS, 0 FAIL"**, matching the notes. The 36/36 figure is now
   file-evidenced, not merely note-reported. No further action.
2. **Vitest 327/327 vs 370/370 (apparent conflict — resolved on inspection).**
   The G3 security review records **327/327 PASS (16 files)** after the
   G3 fixes ("was 324/324; +3 new tests"). The G4 final run records
   **370/370 PASS (17 files)**. This is not a contradiction: 327 was a
   mid-milestone snapshot; the G1 test additions (launch-isolation
   37→65, dicomweb 19→28, +37 total including the 3 G3 tests) and the
   G2 runtimeConfig tests (+9) landed between the two runs:
   324 + 37 + 9 = 370. ✓. No action needed, recorded here so the two
   numbers are not mistaken for a regression.
3. **Registration RMS tolerance wording — RESOLVED in H2 (2026-12-01).**
   `artifacts/validation/milestone-e-tolerances.md` stated RMS ≤ 1.0 mm
   for the shifted-series UI check (≤ 0.5 mm for pure math), while the
   browser checklist (E3) stated RMS ≤ 0.5 mm. Observed RMS was
   **0.33 mm**, which satisfies both wordings. **Aligned in Milestone H:**
   the tolerances file now states **RMS ≤ 0.5 mm** for the shifted-series
   UI check, with a dated note (2026-12-01, Milestone H) recording the
   observed 0.33 mm and that the stricter wording now governs both
   documents. The checklist was NOT changed (it already said ≤ 0.5 mm).
4. **Build times vary run to run (not a conflict).** Recorded build times
   differ across milestones (26.28 s, 25.70 s, 29.50 s, ~26 s, 28–32 s,
   27.05 s, 25.63 s, 26.66 s, 27.59 s (H2)) — different builds on
   different days, not contradictory results. Bundle hashes differ per
   build as expected (final H2 bundle md5
   `2ae5a2ca14f6429daaa2ea1e6aca8458`; G4 bundle md5
   `64bf43bfbf05cbf5a89a14a4a2db0ab5`).

---

## 6. What this register does NOT establish

- No real-browser render on a GPU machine (checklist C0–C12 + D/E/F/G
  pending with ZIP v4; v4 link expires 2026-12-03 07:43 EET).
- No live PACS / real VIARA backend gateway behaviour (issuance, renewal,
  scope enforcement, the `pacs_viewer_token` cookie discrepancy).
- No running deployment (no Docker build, no stack up, no study loaded,
  no `nginx -t`, no CSP enforcement observed).
- No performance claim beyond the small-scale headless numbers in §3.7
  (200 slices × 8 KB ≈ 1.6 MB; 512 MB budget not exercised).
- No memory return-to-baseline, no real-GPU performance, no real clinical
  series, no diagnostic or regulatory claim of any kind.
- Overall status remains **ENGINEERING_PROTOTYPE, NOT_READY for clinical
  use**. Final readiness decision (Milestone H, 2026-12-01):
  **ENGINEERING_PROTOTYPE / NOT_READY** per Master Prompt §30 — see
  `docs/delivery/handover.md` §7.

---

---

## 7. Milestone H1 — fixes in the final build

All of the following are in the final H2-verified build
(`index-C4vEbMX0.js`, md5 `2ae5a2ca14f6429daaa2ea1e6aca8458`).
They close the security-review items recorded, not fixed, at Milestone G3
(`artifacts/validation/milestone-g-security-review.md`) plus the Milestone F
LRU accounting gap.

| # | Fix | What changed |
|---|---|---|
| G3-3 | Out-of-scope runtime assignment not audited | Out-of-scope refusal is now audited + shown as a banner (dedup by study UID) |
| G3-4 | Launch-time-only expiry | Per-request launch-token expiry re-check; a 401 from the gateway is now mapped to `token-expired` |
| G3-5 | Dead `launch.baseUrl` | Removed (it had to be allow-listed before any use; removal closes the question) |
| G3-6 | `resolveDicomWebToken` had no production call site | Consolidated — `DicomWebSettings` now delegates to it |
| G3-7 | Audit free-text can carry pasted annotation text | Narrow audit redaction (`redactAuditDetail`), **best-effort only** — see the standing user note in the handover (`docs/delivery/handover.md`): **do not paste credentials into annotations** |
| G3-8 | Out-of-scope local imports load into state in launched mode | Out-of-scope studies are now refused at import in launched mode |
| G3-10 | Settings token survives close-study until tab close | **RECORDED by design** — not a defect; no change |
| F-LRU | LRU accounting lagged one navigation (image first shown by an import not counted until the first frame change) | **Fixed** — the first image is counted at import; the F-check now reads 2 images after the 200-slice import (and the F-check total is 37/37, +1 H1 LRU assertion) |

Remaining open from the G3 review: none of G3-3…G3-8 remain open; G3-10
stands by design. The G3-7 redaction is best-effort, not a guarantee —
annotation text is user-supplied free text and must not be used for
credentials or other secrets.

## 8. Milestone H2 — final regression (coordinator, 2026-12-01)

Run on the exact final dist (bundle `dist/assets/index-C4vEbMX0.js`,
md5 `2ae5a2ca14f6429daaa2ea1e6aca8458`, 4,736,715 bytes). This build is
byte-identical to the H1 build 5 and mount-checked.

| Check | Command | Final result |
|---|---|---|
| Type check | `cd apps/viewer && npx tsc -b` | **PASS** (exit 0) |
| Unit tests | `cd apps/viewer && npx vitest run` | **394/394 PASS** (17 files) |
| Production build | `cd apps/viewer && npm run build` | **PASS** (27.59 s) |
| Geometry validation | `datasets/.venv/bin/python datasets/validate_geometry.py` | **47/47 PASS** |
| Volume validation | `datasets/.venv/bin/python datasets/validate_volume.py` | **36/36 PASS** (`volume-validation.txt` regenerated — §5 item 1 RESOLVED) |
| Large-series validation | `datasets/.venv/bin/python datasets/validate_large_series.py` | **15/15 PASS** |
| Comparison validation | `datasets/.venv/bin/python datasets/validate_comparison.py` | **10/10 PASS** |
| Headless C-check | `node tests/headless/milestone-c-check.mjs` | **31/31 PASS** |
| Headless D-probe | `node tests/headless/milestone-d-probe.mjs` | **19/19 PASS** |
| Headless E-check | `node tests/headless/milestone-e-check.mjs` | **34/34 PASS** |
| Headless F-check | `node tests/headless/milestone-f-check.mjs` | **37/37 PASS** (+1 H1 LRU assertion vs the 36/36 at Milestone F) |

### D-transient — reproduced in H1, mechanism identified

The Milestone D unexplained transient (one build crashing on mount with
`Object.defineProperty called on non-object` in @oozcitak/dom init) was
**reproduced in H1** and its mechanism identified: the bundler emits
@oozcitak/dom lazy-module wrappers eagerly in ~1 of 5 builds. The bad
build (md5 `9d3527d14c67ee8cdaf4a7392f7b6965`,
`index-DVkdCw1F.js`) crashed on mount with the exact
`Object.defineProperty called on non-object` error; good builds carry md5
`2ae5a2ca…`. The deeper question of *why* emission varies between
identical-source builds is **not fully established**.

**Standing rule (proven necessary): always mount-check the exact dist
before shipping; never ship an unchecked rebuild.** Recommended follow-up:
a build-determinism fix — emission pinning, @oozcitak/dom dedupe, and/or
a post-build mount gate in the packaging step (ZIP v5 packaging is the
place to add it).

---

*End of register (FINAL, 2026-12-01). This register describes an
engineering prototype. It makes no diagnostic or regulatory claim.*

---

## Addendum — 2026-12-01 (Wave 4, A1-05): three-mode, design-refresh, Wave 3, Wave 4

**Status: ADDENDUM, not FINAL.** The FINAL section above (§1–§8)
traces the Milestone H dist only (`index-C4vEbMX0.js`,
`2ae5a2ca…`, Vitest 394/394). It was never re-issued for the
three-mode delivery, the design refresh, or Waves 1–4. This addendum
traces those dists from the verification notes that do record them.
It does NOT re-stamp anything FINAL, and it does NOT change the
overall status: ENGINEERING_PROTOTYPE, NOT_READY for clinical use.
Gate 8 is still FAIL (no regulatory/clinical work). The desktop
installer sentence in Gate 7 was corrected in place above (Wave 4
A1-05): a desktop application WAS built in the three-mode phase.

### Dist traceability

| Delivery | Bundle | md5 | Vitest | Headless gates | Evidence |
|---|---|---|---|---|---|
| Milestone H (FINAL §1–§8) | `index-C4vEbMX0.js` (4,736,715 bytes) | `2ae5a2ca14f6429daaa2ea1e6aca8458` | 394/394 (17 files) | C 33/33, D 19/19, E 34/34, F 37/37, mount PASS | This register, FINAL |
| Three-mode | `index-DsypEMLi.js` | `2b25a8e5181ac78b2b3aa70988f3bc05` | 456/456 | modes 25/25, C 33/33, D 19/19, E 34/34, F 37/37, mount PASS | `PROJECT_EXECUTION_STATE.md` (three-mode section); `docs/delivery/handover.md` |
| Design refresh | `index-DpX6Fojy.js` | `81e952c233c0cc0323137fa7de9a6034` | 533/533 | mount PASS; icons verified by screenshot | `artifacts/validation/design-refresh-evidence-note.md`; `artifacts/validation/design-refresh-verification-note.md` |
| Wave 1 remediation | `index-C5IE8YRr.js` | `5b5759f3986e44a2804ab2d356d8ec99` | 579/579 | wave1 probe 17/17, all headless green | `audit/remediation/wave1-*.md` (register: 12 FIXED_NOT_VERIFIED, 57 OPEN) |
| Wave 2 remediation | `index-B3-BnmVB.js` | `672acd3fe6f0ce7f82cbd4b5160b4312` | 609/609 | wave2-check 62/62, wave1 probe 17/18 (0 failed, 1 info), all headless green | `audit/remediation/wave2-*.md` (register: 31 FIXED_NOT_VERIFIED, 38 OPEN) |
| Wave 3 remediation | `index-DomK_zF5.js` | `fd8f3232493cf237fd069d676268110f` | 645/645 | wave3-check 9/9, all headless green | `audit/remediation/wave3-architecture-performance.md` (register: 36 FIXED_NOT_VERIFIED, 1 ACCEPTED_WITH_DOCUMENTED_LIMITATION (A1-02), 32 OPEN) |
| Wave 4 remediation | `index-D8krKyTt.js` (+ CSS `index-C-u6QcJy.css`, md5 `880f93baef5d295fca3f0b2bab5cce46`) | `00ade9dd4d3db74df9cfba1d486a7b49` | 667/667 (36 files) | wave4-check 59/59, wave3-check 9/9, wave2-check 62/62, modes 25/25, C 33/33, D 19/19, E 34/34, F 37/37, flip-rotate 35/35, import-integrity 16/16, remediation 26/26, phase2 33/33, cache-eviction 7/7, wave1 probe 17/18 (0 failed, 1 info), third-adv01 6/6, mount PASS | `audit/remediation/wave4-design-ux.md`; `audit/REMEDIATION_REGISTER.csv` Wave 4 rows (FIXED_NOT_VERIFIED) |

Notes on the Wave 4 row: the Wave 4 dist went through six
mount-gated builds in one day (JS `index-Tg8n7f81.js` →
`index-CXCYv5LN.js` → `index-CoTyY2U8.js` → `index-Dq4G4q59.js` →
`index-28aK8x4U.js` → `index-D8krKyTt.js`); the first five are
superseded intermediate builds, not shipped dists. The CSS hash
`880f93ba…` is shared by the last three builds (CSS-only change
between them, then a JS-only change). The NOTICE file (`dist/NOTICE`, 101 production
packages, MIT 69) is generated at build time by
`scripts/generate-notice.mjs` and rides into the desktop package
via `copy-viewer-dist.mjs`; the AppImage was NOT re-packed in
Wave 4.

### What is still NOT verified (unchanged by this addendum)

First render on the user's GPU Windows machine, live PACS /
backend gateway launch, Docker deployment on a Docker host, CSP in
a running server, memory at scale, real clinical series, the
Windows NSIS installer (the user builds it himself on his Windows
machine), and the desktop installer on Windows/macOS. The OSV scan
(`audit/remediation/osv-scan-results.json`, viewer 25 hits: 3
CRITICAL, 6 HIGH) still awaits a release-gate disposition.

*End of addendum (2026-12-01, Wave 4). The FINAL section above
remains the Milestone H record; this addendum traces the later
dists without re-stamping FINAL.*
