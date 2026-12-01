# 05 — Software Architecture and Code Audit (W1, exhaustive audit)

**Auditor:** Independent (did NOT build this code). **Date:** 2026-12-01.
**Audited dist:** `apps/viewer/dist/assets/index-DpX6Fojy.js`, md5 `81e952c233c0cc0323137fa7de9a6034`.
**Scope:** all first-party source — `apps/viewer/src` (76 files), `apps/desktop/src` (4 files), `packages/` (empty), `deployment/`, `tests/` (harnesses + mocks). No refactoring was done (audit only).

## 1. Architecture verdict

**Verdict: SOUND AT MODULE LEVEL, FRAGILE AT THE SHELL.** The pure `lib/` modules are well-factored, well-tested, and honestly documented; the dependency direction is correct (UI → lib → Cornerstone, never the reverse); the standalone boundaries (ADR-003) are respected in code. The weaknesses are concentration, not chaos: one 3,959-line orchestrator component (`App.tsx`) holds all workspace/study/tool/persistence/launch state; there is no package-level separation (`packages/` is empty); and several load-bearing behaviours rest on narrow, hard-won workarounds (the `events` polyfill, `base: './'`, the mount gate) that are documented but remain single points of failure. **Maintainability: adequate for a prototype, not yet for a product.** No architectural change is recommended except the ones in §8, each tied to a measurable correctness/maintainability gain.

## 2. Module inventory and boundaries

### 2.1 Viewer (`apps/viewer/src`)

| Module | Responsibility | Lines | Importers (prod) | Assessment |
|---|---|---|---|---|
| `lib/geometry.ts` | Patient-space transforms, distance/angle, orientation markers, stack sorting, calibration status | ~330 | 12 | **Excellent.** Pure, fully tested (25 tests), the safety-critical core. `orientationMarkersForDisplay` composes IOP with display transforms (B-10). |
| `lib/dicom.ts` | Local import, tag extraction, grouping, dedupe/conflict gate, merge, thumbnails, integrity validation | 692 | 11 | **Strong.** Import gate (`checkImportBatch`), backstop dedupe, integrity validation, ADV-01 modality warning. One gap: SOP-less files cannot be deduped (A1-03). |
| `lib/launch.ts` | Launch parsing, token storage/strip, expiry precedence, renewal API + loop, CSRF read | 760 | 5 | **Strong.** Renewal loop wired (B-01); `settleLaunchAttempt` strips the fragment on failure too. Renewal URL derivation only for `/dicom-web`/`/wado` bases (documented hard cap otherwise). |
| `lib/dicomweb.ts` | QIDO/WADO client, token resolution (launch > settings), pre-request expiry re-check, typed errors | 650 | 3 | **Strong.** B-14 precedence correct; `clearSettingsToken` defence-in-depth. |
| `lib/launchFetch.ts` | Patient auto-fetch over DICOMweb (cap 2,000 instances) | ~120 | 1 | **Sound.** Explicit token > launch > settings; the B-14 "no header at all" defect is fixed. |
| `lib/modes.ts` | Mode parsing/resolution, capability matrix as data, `guardAction` | ~380 | 4 | **Strong.** Pure, tested; single source of truth for mode. One doc nit: stale prefix comment (A1-04). |
| `lib/persistence.ts` | Per-study records, IndexedDB/localStorage adapters, JSON export/import, reload merge | 1,235 | 6 | **Sound.** Largest lib module; key namespacing (`viara.*`) fixed the audit-log poisoning defect. |
| `lib/audit.ts` | Audit events, redaction, structured `mode` field, export/clear | ~400 | 3 | **Sound.** Best-effort redaction is honestly documented (SEC-02 residual: bare passphrases still stored — accepted by re-audit). |
| `lib/volume.ts` / `lib/mpr.ts` | Volume construction + 9 refusal codes; MPR planes/projections | 572 / ~230 | 6 / 1 | **Strong.** Pure math, 30 + 19 tests; slab extent `n·spacing` (B-11). |
| `lib/segmentation.ts` / `lib/registration.ts` | Threshold/region-grow/brush; rigid landmark fit | ~350 / ~330 | 2 / 5 | **Sound.** Registration is first-3-landmark orthonormal-basis fit, NOT Kabsch/SVD — documented, not hidden. |
| `lib/hanging.ts` / `lib/sync.ts` / `lib/cache.ts` | Protocols as data; comparison/sync rules; LRU + real byte sizes | ~230 / ~320 / ~300 | 3 / 2 / 1 | **Sound.** Cache now uses real `getPixelData().byteLength` (B-15); count labelled "(tracked this session)". |
| `lib/measurements.ts` / `lib/history.ts` | Measurement math + persistence contract; Undo/Redo ≤50 | ~330 / ~120 | 1 / 1 | **Strong.** |
| `lib/isolation.ts` / `lib/cleanup.ts` / `lib/patientScope.ts` | `verifyNoMixing`; close-study state transitions; patient scope rules | ~120 / ~150 / ~150 | 2 / 1 / 1 | **Sound.** `verifyNoMixing` is in the production import path (App.tsx:2848). |
| `lib/cornerstone.ts` | One-time init, tool registration, shared RenderingEngine | ~130 | 3 | **Sound.** Idempotent init; debug handle gated behind `?debug=` (AUD-18). |
| `lib/windowing.ts` / `lib/export.ts` / `lib/entryTiming.ts` / `lib/runtimeConfig.ts` / `lib/desktopBridge.ts` | Presets; PNG export metadata; first-paint timing; config.json; desktop bridge | small | 5 / 1 / 3 / 2 / 1 | **Sound.** Entry timing no longer goes negative (PERF-002 fix). |
| `lib/suppressKnownWarnings.ts` | Scoped `console.error` filter for one exact dcmjs VR warning triple | ~50 | 0 (side-effect import in `main.tsx`) | **Sound but fragile by construction:** it must be imported FIRST in `main.tsx` because dcmjs binds `console.error` at import time; the ordering dependency is documented in a comment, not enforced. |
| `components/Viewport.tsx` | Stack viewport, tools, flip/rotate via `setViewPresentation`, resize/refit | ~750 | 4 | **Sound.** The flip/rotate fix is verified by pixel diff (35/35, prior re-audit). Resize handling re-applies presentation after `resetCameraForResize` — subtle, well-commented. |
| `components/MprView.tsx` | MPR viewports, crosshairs, projections, 3D slot | ~800 | 1 | **Sound.** Cross-check skip above 1M voxels now shown in UI. |
| `components/PatientView.tsx` | Bilingual read-only patient shell | ~550 | 1 | **Sound.** Honest empty states for report/key images. |
| `components/Toolbar.tsx` / `Icon.tsx` | Toolbar + 45 hand-drawn inline SVG icons | ~250 / ~600 | 2 / 1 | **Sound.** Visual-only refresh; icon-only tools fixed the 50.1 mm toolbar-blowout defect. |
| Other components | StudyBrowser, MetadataPanel, MeasurementPanel, SegmentationPanel, RegistrationPanel, FusionView, ComparisonView, ExportPanel, HangingProtocolPicker, DicomWebSettings, AuditLog, EntryState | — | 1 each | **All used** (verified by import graph; no dead components). |
| `App.tsx` | **Everything else** — see §3 | **3,959** | — | **God component (A1-02).** |
| `main.tsx` | StrictMode root, import ordering, first-paint | ~25 | — | **Sound.** Ordering comments are accurate. |

### 2.2 Desktop (`apps/desktop/src`)

| File | Lines | Assessment |
|---|---|---|
| `main.ts` | 452 | **Strong.** `sandbox: true`, `nodeIntegration: false`, `contextIsolation: true`, no remote content, dialog allow-list IPC, smoke test with live abuse probes. One stale comment (`viewerUrl()` says the viewer "does not consume" `?mode=` — it does; A1-04). No auto-update (stub removed, B-16 — updates are manual, documented). |
| `dicomPathValidation.ts` | ~230 | **Strong.** Six ordered checks (allow-list, shape, extension, symlink, size, DICM magic); pure and unit-tested (13/13 in prior runs). |
| `preload.ts` / `preload-api.d.ts` | 50 / 68 | **Sound.** Minimal contextBridge API. |
| `preferences.ts` | 117 | **Sound.** Plain JSON in OS user-data dir; no secrets. |

### 2.3 Deployment (`deployment/`)

Dockerfile (multi-stage node:24-alpine → nginx:1.27-alpine, unprivileged `nginx` user, port 8080, healthcheck), docker-compose.yml (viewer + Orthanc 24.3.5-full loopback-bound + mock-gateway profile), nginx.conf + security-headers.conf (CSP incl. `script-src 'self' 'wasm-unsafe-eval'`, `worker-src 'self' blob:`, `frame-ancestors 'self'`, no HSTS — plain-HTTP test deployment by design), 40-viara-config.sh (JSON escaping + CSP override to the explicit single file, stale wildcard files removed — ADV-02 fix). **Static quality is good; runtime validation is zero** (no Docker in this VM). The Dockerfile build context includes the 161 MB `references/VIARA-RCMS` clone (noted in its own header comment as a speed concern, not a correctness one — a `.dockerignore` would help).

### 2.4 Tests (`tests/headless/`)

Playwright harnesses (C/D/E/F/modes/remediation/flip-rotate/cache-eviction/import-integrity/phase2) + mock DICOMweb servers (:8043 unscoped, :8044 scoped) + `mock-scoped-server.mjs`. Harnesses kill :4173/:8043 as preflight and must be serialised with the shared lock — a real operational hazard on this 1.5-CPU VM (parallel runs caused transient timeouts in the re-audit). **Test architecture is good; the shared-port design is fragile under parallelism** (recorded, not a finding against the app).

## 3. The god component — App.tsx (A1-02)

`App.tsx` is 3,959 lines with 58 `useState` calls, 12 `useEffect` calls, and 44 handlers. It owns: mode resolution, launch handling, renewal loop, study/series state (+ `studiesRef` mirror), measurements (+ `measurementsRef` mirror), persistence load/merge, import pipeline, viewport slots and layouts, hanging protocols, comparison, sync, MPR/3D view-mode switching, segmentation/registration panels, export, audit recording, DICOMweb settings, desktop bridge, patient shell, and all banners/errors. The first audit recorded it at 3,418 lines; it has grown ~540 lines since, with no extraction.

**Why it matters:** every new feature lands in the same file; the state-mirror pattern (`studies` + `studiesRef`, `measurements` + `measurementsRef`, `launch` + `launchRef`, `mode` + `modeRef`) exists precisely because handlers close over stale state — the mirrors are a symptom, not a design. A defect in one concern (e.g. the renewal effect's dependency on the `runtimeConfig` object identity) can restart unrelated behaviour. **Recommendation (no large-scale refactor now):** extract one concern at a time behind the existing lib modules when a feature next touches it — first candidate is the import pipeline (`importFiles` + gate + merge + verify, ~250 lines) into a `lib/importPipeline.ts` with the same unit-test coverage; second is the launch/renewal effect into a `useLaunchSession` hook. Do not attempt a big-bang split.

## 4. Dependency direction and coupling

- **Direction is correct:** components → lib modules → Cornerstone/dicom-parser; lib modules never import components; `lib/*` has no React imports except where a hook lives (none — all lib modules are pure TS). Desktop `main.ts` depends on the viewer only through the copied `dist/` (no source coupling).
- **No circular dependencies found** (verified by the import graph scan: every lib module's importers are components/App or tests; no lib↔lib cycles were observed in the import lists).
- **No duplicated engines:** one Cornerstone engine, one geometry module, one DICOMweb client, one measurement engine shared by all three modes (modes differ in shell/guards, not engines) — the three-mode design holds.
- **Coupling notes:**
  - `App.tsx` ↔ `Viewport.tsx`/`MprView.tsx` via a large prop surface (Viewport takes ~20 props); acceptable for React, but the prop drilling is another symptom of §3.
  - `dicom.ts` imports `@cornerstonejs/dicom-image-loader` (`wadouri.fileManager`) for imageId registration — the parse module is coupled to the loader's file registry. Acceptable (documented), but it means `parseDicomFile` cannot run in a pure-Node test without the loader.
  - `persistence.ts` (1,235 lines) mixes adapters, schema migration, and export/import; a split would help but is not required.
  - `cache.ts` header says "byte sizes are the caller's responsibility" while also providing `decodedImageBytes` — the responsibility split is now explicit and tested; fine.

## 5. State management

- **Local React state + refs, no store library.** State lives in `App.tsx` (`useState` + `useRef` mirrors for async handlers). Measurements/annotations persist via `persistence.ts` (IndexedDB preferred, localStorage fallback) keyed by study UID; audit log is a separate IndexedDB key (`viara.audit.log`).
- **State duplication (deliberate, with a cost):** `studies`/`studiesRef`, `measurements`/`measurementsRef`, `launch`/`launchRef`, `mode`/`modeRef` — four mirrors. The mirrors are kept in sync by discipline (every setter has a ref assignment); a missed sync is a stale-closure bug waiting to happen. No such miss was found in this audit, but the pattern is fragile — see §3.
- **No global store, no context providers.** Props drill from App to panels/viewports. Works at this size; will not scale to multi-window desktop.
- **Persistence merge semantics:** persisted records wait in `persistedRef` and merge by study UID at import; patient mode never loads them (B-12 gate on `modeResolved`). Verified headless (modes-check M-g: no IndexedDB record for the patient study).

## 6. Rendering / image-processing architecture

- **Rendering:** Cornerstone3D 5.24.0 StackViewports (2D) + VolumeViewports (MPR, orthographic, one shared CrosshairsTool group) + VOLUME_3D slot (4 presets, TrackballRotateTool). One shared RenderingEngine for the session, never destroyed per close-study (documented). Resize handling: `RenderingEngine.resize()` + `resetCameraForResize()` with focal-point restore + presentation re-application.
- **Decoding:** `dicom-image-loader` (wadouri file loader for local files; WADO-RS for DICOMweb) with WASM codecs (JPEG Baseline verified decoding; JPEG 2000/JPEG-LS/RLE present as WASM files but unexercised). Decode workers: `computeWorker` + `decodeImageFrameWorker` as ES-module workers, excluded from Vite pre-bundling.
- **Image processing:** all measurement/ROI/volume math is in pure TS lib modules with analytic ground truth (no ITK-Wasm, no native processing service — the Master Prompt's Phase 5 candidates were not adopted; the build uses Cornerstone + hand-written math, which is appropriate for the MVP scope and fully tested).
- **Load-bearing fragilities (documented, verified intact):** `events@3.3.0` polyfill + Vite `resolve.alias` (without it the bundle crashes on mount — the 2026-12-01 startup crash); `base: './'` (absolute paths 404 under a subpath); the mount gate (B-05). All three are load-bearing and all three are comments in code, not enforced by any check other than the gate. The gate is the enforcement; it works (verified §7 of the baseline report).

## 7. API contracts, auth, IPC, config, logging, error handling

| Area | Assessment |
|---|---|
| Launch contract | Matches doc 18 (600 s, multi-study scope, JWT `exp` decode-only, renewal API + loop). Stricter than the reference where it matters (DICOM-strict UID validation, no query-string token, no postMessage intake). |
| DICOMweb client | QIDO-RS/WADO-RS GET only; bearer token (launch > settings); 30 s timeout; typed errors; pre-request expiry re-check. No STOW-RS, no rendered-image path. |
| Auth | Tokens in sessionStorage only; fragment stripped on success AND failure; token never logged/echoed; settings token cleared on successful launch (defence in depth). Residual: settings token survives close-study until tab close (G3-10, by design, safe now that launch precedence is fixed). |
| Desktop IPC | Narrow: 6 channels; `viara:read-dicom-file` validated (allow-list + shape + extension + symlink + 1 GiB + DICM magic); renderer sandboxed. |
| Config | `public/config.json` (empty default) + runtime `loadRuntimeConfig` (never throws, `{}` on any failure); deployment renders it from env vars with JSON escaping (PERF-005/SEC-07 fix, tests 32/32 re-run). |
| Logging | Zero `console.*` in viewer `src/` (only the scoped VR-warning filter, which counts suppressions on `window.__viaraSuppressedVrWarnings`); desktop main process logs to stdout (no log file yet — noted in a comment). |
| Error handling | Typed errors on the DICOMweb/launch paths; import errors surfaced per file with explicit messages; refusal codes for MPR geometry (9 codes); audit failures shown as banners, never silent. Residual silence class: zero-length angle now surfaces a notice (AUD-16 fixed); multiframe warns at import (AUD-09 fixed). |
| Audit | Events with ISO timestamp + study UID + structured `mode`; redaction best-effort (SEC-02 residual: bare passphrases stored verbatim — accepted by re-audit as a documented limit). |

## 8. Defects and recommendations (code-level; findings in `audit/findings/w1.csv`)

| # | Item | Severity | Detail |
|---|---|---|---|
| A1-01 | Desktop AppImage bundles the superseded v7 dist | P2 | Extraction: embedded `index-DhlDSfUH.js` md5 `17cf1578…`, not the audited `index-DpX6Fojy.js` (md5 `81e952c2…`). `apps/desktop/viewer-dist/` is also still v7. Re-pack required after every dist change; the step is manual and was missed after the design refresh. |
| A1-02 | `App.tsx` god component (3,959 lines) | P3 | §3 above. Extract the import pipeline first when next touched; do not big-bang refactor. |
| A1-03 | Files without a SOP Instance UID cannot be deduped | P3 | `checkImportBatch` and the `groupIntoStudies` backstop both guard dedupe on `sopInstanceUID` being present; two SOP-less copies of the same file both import and double the stack. Files without SOP UIDs are malformed, but the failure mode is silent doubling — the same class B-03 fixed for SOP-carrying files. Proposed correction: dedupe SOP-less files by (Study UID + Series UID + Instance Number + file size + a content hash of the PixelData element) or refuse them with an explicit "no SOP UID — cannot dedupe" warning. |
| A1-04 | Stale/conflicting comments | P3 | `modes.ts:46` vs `audit.ts:88`/`modes.ts:346` on the `[mode:<mode>]` prefix; `main.ts` `viewerUrl()` comment on `?mode=` consumption. One-line fixes; no behaviour change. |
| A1-05 | Evidence register stale for the audited dist | P3 | `docs/validation/evidence-register.md` is FINAL at Milestone H (bundle C4vEbMX0, 394/394) and does not cover the three-mode delivery or the audited dist. Traceability for DpX6Fojy lives only in scattered notes. Proposed correction: issue a dated addendum covering the three-mode + design-refresh dists, or re-issue the register. |
| A1-06 | No SBOM / license-compliance register | P3 | No LICENSE file, no SBOM, no `docs/reverse-engineering/14-license-compliance-register.md` (Master Prompt Phase 3/§30 require both). Dependency licences are known at evaluation level (Cornerstone3D/OHIF MIT, dicom-parser, Electron) but not registered. Proposed correction: generate an SBOM from the lockfiles and write the register (including the ITK-SNAP GPL-3.0 copyleft block and InVesalius licence conflict from doc 04). |

## 9. Code-hygiene findings (verified by this audit)

- **Dead code:** none found. Every lib module and every component has at least one production importer (verified by import-graph scan; apparent gaps — AuditLog, FusionView, HangingProtocolPicker, suppressKnownWarnings — are imported via sibling-relative paths / side-effect import in `main.tsx`). One dead CSS rule remains: `.stub-note` (`index.css:270`, noted by the re-audit as a nit; its comment says renaming is a one-line patch).
- **Unreachable functionality:** none found in production code. `launch.baseUrl` was removed (only a comment remains explaining why).
- **Duplicates:** none material. `verifyNoMixing` + `checkImportBatch` overlap deliberately (gate + backstop + post-merge verifier — defence in depth, not duplication).
- **Unsafe casts:** zero `as any` in non-test viewer/desktop source. `as unknown as Record<string, unknown>` appears only for the gated `window.__viara*` debug handles.
- **Unhandled promises:** `void` is used consistently for fire-and-forget calls in App.tsx (e.g. `void recordAuditEvent(...)`); no floating-promise lint is configured, so this was checked by reading, not by tooling.
- **Hardcoded values:** window presets (5), hanging protocols (4), LRU budget (512 MB), launch lifetime (600 s), renewal cadence (8 min), DICOMweb timeout (30 s), prefetch (max 2), cache-eviction test scale — all are named constants with documented provenance, not magic numbers. The two that deserve a second look are the 512 MB budget (declared, exercised headlessly once at scale) and the 2,000-instance patient-fetch cap (`LAUNCH_FETCH_MAX_INSTANCES`, arbitrary but explicit).
- **Fake data:** none on any production path. The only mock is the test DICOMweb gateway (profile-gated, loopback, synthetic data).
- **Race conditions:** the mode-resolution race (B-12) is fixed with the synchronous `modeResolved` gate; the renewal loop stops on first failure (no retry, per the reference); prefetch uses stale-load tokens. No new race was found in this audit.
- **Memory leaks:** no new leak found by reading; PERF-006 (heap +3.3 MB over 10 open/close cycles) was resolved by the re-audit as deferred GC, not a leak. `wadouri.fileManager.remove` is never called on close-study (documented NOT_VERIFIED behaviour in `cleanup.ts`) — the File objects are dropped with the Study references and left to GC.
- **Incorrect cleanup:** none found. Close-study removes Cornerstone image-load objects and purges the cache when the last study closes; the shared RenderingEngine is deliberately never destroyed per close-study.

## 10. Suitability assessment

| Dimension | Assessment |
|---|---|
| Maintainability | Adequate for a prototype. Pure lib modules + tests are the strength; App.tsx (§3) and the 1,235-line `persistence.ts` are the debts. |
| Modularity | Good at file level; absent at package level (`packages/` empty). The three modes share one core correctly. |
| Multi-modality / multi-viewport / multi-study | Implemented for the tested set (CT/MR/DX/US protocols; 5 layouts; merge-on-import). Modality-specific workflows are not verified capabilities. |
| Desktop + web | One core, two shells — the design holds. Desktop adds only dialogs/preferences/IPC; no desktop-only viewer capability yet. |
| Offline | Local import works offline; DICOMweb needs a reachable gateway; no offline PACS sync or cache retention. |
| PACS | DICOMweb-only (ADR-002), mock-verified; live PACS unproven. |
| Future features | The lib-module seams (geometry, volume, segmentation, registration, hanging, sync, cache) are the right extension points; App.tsx is the bottleneck for adding any of them. |
| Clinical safety (code level) | Identity, geometry, and guard logic are sound and tested; the safety gaps are evidence gaps (no clinical data, no GPU render, no live PACS), not code defects — except A1-01 (stale desktop dist) and A1-03 (SOP-less dedupe), which are real. |
