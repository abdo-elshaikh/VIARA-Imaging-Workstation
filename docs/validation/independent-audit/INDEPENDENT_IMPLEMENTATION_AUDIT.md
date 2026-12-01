# INDEPENDENT IMPLEMENTATION AUDIT — VIARA Imaging Workstation (Workstream A)

**Auditor:** Independent auditor (did NOT build this code).
**Date:** 2026-12-01.
**Project home:** `~/workspace/VIARA-Imaging-Workstation/`
**Scope audited:** `apps/viewer/`, `apps/desktop/`, `datasets/`, `tests/`, `deployment/`, `docs/` (claims only). `references/VIARA-RCMS/` was NOT run, built, or imported (read-only reference, untouched by this audit).
**Overall status confirmed by this audit:** ENGINEERING_PROTOTYPE, NOT_READY for clinical use. No finding in this document upgrades that status; several findings block any release that relies on the affected capability.

## 0. How this audit was done (baseline, no fixes)

- Read the claims first: `PROJECT_EXECUTION_STATE.md`, `docs/validation/evidence-register.md`, `docs/delivery/handover.md`, `docs/delivery/modes.md`, `docs/reverse-engineering/17-system-architecture.md` (§8), `docs/reverse-engineering/16-functional-capability-matrix.md`, `apps/viewer/README.md`, `VIARA_IMAGING_WORKSTATION.md` (Master Prompt, Milestones A–H, Gates 1–8).
- Verified each claim by reading the actual source (`apps/viewer/src/lib/*.ts`, `apps/viewer/src/components/*.tsx`, `apps/viewer/src/App.tsx` (3,418 lines), `apps/desktop/src/*.ts`, `deployment/*`) and by running the real suites myself. Nothing was fixed, edited, or concealed; no source file was changed.
- **Reproduced by the auditor in this VM (Ubuntu, no GPU, no Docker, Node 24):**
  - `cd apps/viewer && npm test` → **456/456 PASS (22 files), Vitest 3.2.4, 20.10 s** — matches the claimed 456/456.
  - `cd apps/viewer && npx tsc -b` → **exit 0** (clean).
  - `cd apps/viewer && npm run build` → **PASS, 33.38 s**; bundle `dist/assets/index-DsypEMLi.js`, 4,758,370 bytes, **md5 `2b25a8e5181ac78b2b3aa70988f3bc05` — byte-identical to the claimed three-mode dist** (handover §1 / ZIP v6). Rollup >500 kB chunk warning persists (as previously recorded).
  - `datasets/validate_geometry.py` → **47/47 PASS**; `validate_volume.py` → **36/36 PASS**; `validate_large_series.py` → **15/15 PASS**; `validate_comparison.py` → **10/10 PASS**.
  - `node tests/headless/modes-check.mjs` → **25/25 PASS** on the rebuilt dist (zero page/failed-request/console errors, excl. known dicom-parser VR warning).
- **Honest limits of this audit:** synthetic phantoms only (no real clinical DICOM); mock DICOMweb server only (no live PACS, no live VIARA gateway); no GPU (headless Chromium / SwiftShader only); no Docker (deployment package reviewed statically only). Anything not reproduced here is marked NOT_VERIFIED, never PASS.

## 1. What the code genuinely does (verified by reading)

The core calculation engines are real, not display-only. Verified functions:

| Tool | Genuine calculation | Evidence |
|---|---|---|
| Distance (patient space) | `distanceMm` via `pixelToPatient` (IPP/IOP/spacing) | `apps/viewer/src/lib/geometry.ts:163`; called `apps/viewer/src/components/Viewport.tsx` (`finishDistance`) only when `calib.calibrated`, else `valueMm: null` |
| Angle (patient space) | `angleDegrees`, acos of patient-space vectors, clamped | `apps/viewer/src/lib/measurements.ts:144`; `Viewport.tsx` (`finishAngle`) |
| ROI stats / HU | `computeRoiStats` (pixel-centre inclusion, population stddev, median), rescale via `applyRescale` | `apps/viewer/src/lib/measurements.ts:181`, `:268`; `Viewport.tsx:757-791` |
| ROI area | `roiAreaMm2` = areaPx × rowSpacing × colSpacing, throws on bad spacing | `apps/viewer/src/lib/measurements.ts:294` |
| Window/level | `voiRange`, `mapPixelToDisplay` (linear DICOM VOI LUT) | `apps/viewer/src/lib/windowing.ts:25,44`; presets Brain/Lung/Bone/Abdomen/Soft Tissue |
| Cine | `setInterval` frame advance at 1/4/8/16/30 fps | `apps/viewer/src/components/Viewport.tsx:568-580`; `CINE_FPS_OPTIONS` at `:119` |
| Volume validation | `validateSeriesGeometry`, 9 explicit refusal codes | `apps/viewer/src/lib/volume.ts:64-72,173` |
| MPR sampling / projections | `sampleMprPoint`, `computeProjection` (MIP/MinIP/AvgIP), slab bounds | `apps/viewer/src/lib/volume.ts:403,468`; `apps/viewer/src/lib/mpr.ts:182` |
| Segmentation | `thresholdSegment`, 6-connected `regionGrow` (explicit stack), `segmentStats` (voxel count, mm³, HU stats), `brushStroke` | `apps/viewer/src/lib/segmentation.ts:100,129,186,296` |
| Registration | `computeRigidTransform` (first-3-landmark orthonormal-basis fit, det check, RMS via `registrationError`), `checkFrameOfReference` | `apps/viewer/src/lib/registration.ts:185,308` |
| Hanging protocols | Protocols as data, modality resolution | `apps/viewer/src/lib/hanging.ts:73,138,158` |
| Comparison / sync | `canCompare` (Patient ID equality, never name), `syncEligibility`, `linkedSliceIndex` (nearest patient-z), `applyLinkedWindow` (identity passthrough — one call site, no drift) | `apps/viewer/src/lib/sync.ts:84,179,272,297` |
| LRU cache | `LruImageCache.put` evicts to budget; App wires eviction to `cornerstoneCache.removeImageLoadObject` | `apps/viewer/src/lib/cache.ts:129`; `apps/viewer/src/App.tsx:1063-1080` |
| PNG export | Rendered from loader pixels through current VOI on 2D canvas + metadata footer + `NON-DIAGNOSTIC — derived image` | `apps/viewer/src/lib/export.ts:14,70`; `apps/viewer/src/App.tsx:1962-2012` |
| DICOMweb client | Real fetch: QIDO/WADO-RS, 30 s timeout, typed `DicomWebError`, 401→token-expired, multipart/related decode | `apps/viewer/src/lib/dicomweb.ts:210,366,404,437,507,550,588` |
| Launch / scope | `parseLaunch`, `isStudyInScope`, `partitionStudiesByScope`, fragment strip, sessionStorage-only token | `apps/viewer/src/lib/launch.ts:253,330,344,486,509` |
| Modes guard | `guardAction` from `MODE_CAPABILITIES` data, explicit reasons | `apps/viewer/src/lib/modes.ts:150,320` |
| Geometry calibration | `calibrationStatus` (unit-vector, orthogonality, positive spacing checks) | `apps/viewer/src/lib/geometry.ts:68` |

## 2. Placeholder / mock / simulation hunt

Command run (live code, tests excluded):

```
grep -rn -i -E 'TODO|FIXME|XXX|HACK|mock|stub|fake|simulat|hardcod|placeholder|lorem|NotImplemented' apps/viewer/src apps/desktop/src deployment/ | grep -v '.test.ts'
```

**Result: zero `TODO` / `FIXME` / `XXX` / `HACK` / `lorem` / `NotImplemented` hits anywhere in live code.** Every remaining hit is one of:

- Comments stating the opposite intent ("never fake zeros", "never faked", "not merely an empty stack / placeholder") — `apps/viewer/src/lib/measurements.ts:15,175`, `apps/viewer/src/lib/dicomweb.ts:9,37`, `apps/viewer/src/lib/segmentation.ts:44,184`, `apps/viewer/src/lib/persistence.ts:561`, `apps/viewer/src/components/Viewport.tsx:256,791`.
- Input `placeholder=` attributes on real text inputs — `apps/viewer/src/components/DicomWebSettings.tsx:157,168`, `apps/viewer/src/components/AuditLog.tsx:105`.
- The CSS class name `stub-note` on the (real, working) DICOMweb settings panel and audit log — `apps/viewer/src/components/DicomWebSettings.tsx:144`, `apps/viewer/src/components/AuditLog.tsx:88`. Cosmetic misnomer only; both panels are functional (QIDO search and audit export work). See AUD-17.
- The mock DICOMweb gateway, by design and only in test/deployment profiles — `deployment/docker-compose.yml:129-141` (profile `mock`, loopback-bound, no auth, synthetic data only), `tests/mock-dicomweb-server.mjs`. It is never on the production path.
- The desktop auto-update stub, explicitly inert until a feed URL is configured AND the user opts in — `apps/desktop/src/main.ts:17,237-258`. Documented as not-a-feature; no update is ever checked.
- Test-only fakes/stubs — `*.test.ts` (`fakeJwt`, `stubFetch`, mock-server imports). Confined to tests; no test double leaks into `src/` production paths.

**No live placeholder, mock, simulation, hardcoded clinical value, or fake-data path was found in production code.** The one deliberate "stub" (auto-update) is inert and labelled. This is a positive result, recorded as AUD-19.

## 3. Findings

### AUD-01 — No launch-token renewal exists anywhere in the app (sessions die at 600 s)

- **Severity:** HIGH
- **Affected feature:** VIARA launch sessions / DICOMweb access after 10 minutes
- **Affected implementation files:** `apps/viewer/src/lib/launch.ts` (`renewLaunchToken`, lines 412+; `viewerRenewUrlFromDicomWebBase`, line 388), `apps/viewer/src/App.tsx` (no call site), `apps/viewer/src/components/DicomWebSettings.tsx`
- **Reproduction steps:** (1) `grep -rn 'renewLaunchToken\|viewerRenewUrl' apps/viewer/src/App.tsx apps/viewer/src/lib/*.ts apps/viewer/src/components/*.tsx | grep -v test | grep -v 'lib/launch.ts'` → zero hits. (2) Launch with a 600 s token, wait past expiry, use the viewer: every DICOMweb request throws `token-expired` (`dicomweb.ts:178-204`, 401 mapping at `:249-258`).
- **Actual result:** `renewLaunchToken` is defined but never called; there is no timer, no 8-minute renewal loop, no renewal UI. The header comment in `launch.ts:59-62` states "The viewer does NOT auto-renew — the caller owns scheduling" — but no caller owns it either.
- **Expected result:** Per `docs/reverse-engineering/18-viara-launch-contract.md` and handover §2.4, the token is "renewed via `POST /api/pacs/viewer-renew` every 8 min". A launched session longer than 10 minutes must keep working, or the user must be told at launch that the session is hard-capped at 10 minutes.
- **Evidence:** grep output above (zero non-definition call sites); `launch.ts:59-62` quote: "The viewer does NOT auto-renew — the caller owns scheduling".
- **Clinical or operational impact:** Any real reporting session exceeds 10 minutes. The viewer becomes unusable mid-session (all PACS reads fail with "Return to VIARA and launch the study again"), including for a patient launch. This is the single most likely failure a user hits on first live use.
- **Required remediation:** Either wire renewal (timer at ~8 min calling `renewLaunchToken`, storing the new token + expiry, handling `renewal-failed` visibly) or, if renewal is deliberately out of scope, document the 10-minute hard cap in the UI at launch and in the handover, and remove the "renewed every 8 min" claim.
- **Release-blocking:** yes (for any VIARA-launched use).

### AUD-02 — Importing a study replaces all previously imported studies

- **Severity:** HIGH
- **Affected feature:** Study browser / multi-study workflows (incl. current-vs-prior comparison)
- **Affected implementation files:** `apps/viewer/src/App.tsx` (`importFiles`, `setStudies(inScopeStudies)` at line 2393; comment "A new import replaces the studies" at line 2483)
- **Reproduction steps:** (1) Import the CT phantom (5 files). Study browser shows 1 study. (2) Import the isolation pair (or any second study) in a separate import action. (3) Inspect the study browser.
- **Actual result:** The first study disappears from state entirely; only the second import's studies remain. Slots are reset and only the new first study auto-selects.
- **Expected result:** Imports accumulate (as the study browser, prev/next study navigation, and comparison picker all assume — comparison needs two studies present at once, and the F-check only ever imported both comparison studies in a single batch).
- **Evidence:** `App.tsx:2393` `setStudies(inScopeStudies);` — no merge with existing `studies`. Contrast with measurements, which ARE merged (`mergedMeasurements`, `:2403`).
- **Clinical or operational impact:** A radiologist cannot open a prior study after the current one without re-importing both together; any workflow that loads studies one at a time (the normal PACS workflow) silently loses the earlier study from the browser. Measurements for the dropped study stay in memory (merged) but are orphaned from any visible study until re-import.
- **Required remediation:** Merge imported studies into existing state (dedupe by StudyInstanceUID, merge series/images), or if replace-on-import is deliberate, say so in the UI ("importing replaces the current studies") and in the handover. Add a regression test: import A, import B, assert both listed.
- **Release-blocking:** yes.

### AUD-03 — No duplicate-file detection: re-importing files duplicates images in a series

- **Severity:** HIGH
- **Affected feature:** Local DICOM import / stack integrity
- **Affected implementation files:** `apps/viewer/src/App.tsx` (`importFiles` loop at lines 2345-2355, no dedupe), `apps/viewer/src/lib/dicom.ts` (`groupIntoStudies`, lines 185-223, no SOP-UID dedupe)
- **Reproduction steps:** (1) Import the 5-slice CT phantom. Series shows 5 images. (2) Import the same 5 files again (same batch or a second import — note AUD-02 replaces state on a second import, so duplicate within one batch: select the same folder twice in one multi-select, or import a folder containing the same SOP twice). (3) Count frames in the series / cine length.
- **Actual result:** The same SOP Instance UID appears twice in the series; frame count doubles; cine cycles through each slice twice; `wadouri.fileManager.add(file)` registers a second imageId for the same file. No check anywhere compares SOP Instance UIDs on import (`grep -ri duplicat apps/viewer/src` finds dedupe only for launch UID lists, persistence records, and volume duplicate-slice refusal — never for import).
- **Expected result:** MVP-02 acceptance criterion in `docs/reverse-engineering/16-functional-capability-matrix.md`: "duplicate files detected, not duplicated in the browser".
- **Evidence:** `dicom.ts:185-223` groups by UID with no SOP-level dedupe; `App.tsx:2345-2355` pushes every parsed file unconditionally.
- **Clinical or operational impact:** Doubled frames corrupt stack navigation, cine, and any slice-count-dependent logic; a duplicated slice inside a volume series is refused by `validateSeriesGeometry` (`duplicate-slice`, `volume.ts:259-264`), so MPR fails on a study the user imported "successfully". Silent data duplication in an imaging tool is a patient-safety-adjacent integrity defect.
- **Required remediation:** Dedupe on import by SOP Instance UID (within the batch and against already-imported studies), surface a "N duplicate file(s) skipped" notice, and add a regression test. Note `isolation.ts:verifyNoMixing` checks SOP-in-two-studies but is never called at runtime (see AUD-12).
- **Release-blocking:** yes.

### AUD-04 — Desktop IPC `read-dicom-file` reads any local path with no validation; renderer sandbox disabled

- **Severity:** HIGH
- **Affected feature:** VIARA Desktop Workstation (Electron shell) — local file access
- **Affected implementation files:** `apps/desktop/src/main.ts` (IPC handler lines ~197-212; `webPreferences` `sandbox: false` at line ~293), `apps/desktop/src/preload.ts` (`readDicomFile`, lines 31-32)
- **Reproduction steps:** (1) Read `main.ts` IPC handler `viara:read-dicom-file`: it checks only that `filePath` is a non-empty string, that it is a file, and that size ≤ 1 GiB (`MAX_READ_BYTES`). (2) From the renderer, call `window.viaraDesktop.readDicomFile('/etc/passwd')` (or any user-readable file, e.g. a credentials file) — the full bytes are returned over IPC. No allow-list, no confinement to user-chosen dialog paths, no extension check.
- **Actual result:** Any code running in the renderer can read any file the OS user can read, up to 1 GiB, and exfiltrate it. `sandbox: false` is set explicitly in `webPreferences` (with `nodeIntegration: false`, `contextIsolation: true` — those mitigate but do not remove the IPC read surface).
- **Expected result:** The read handler should only serve paths previously chosen through the native open dialog (or under a chosen directory), rejecting all other paths; or the renderer should receive `File` objects via the dialog path only. Electron best practice is to validate IPC file paths against an allow-list.
- **Evidence:** `main.ts` handler quoted in §1 of this audit's working notes: `if (typeof filePath !== 'string' || filePath.length === 0) throw ...; const stat = await fs.promises.stat(filePath); ... return new Uint8Array(await fs.promises.readFile(filePath));` — no path check. `preload.ts:31-32` exposes it unconditionally.
- **Clinical or operational impact:** On a radiologist's workstation the renderer handles untrusted content (DICOM metadata, annotation text, fetched study data). A renderer compromise (e.g. via crafted metadata rendered into the DOM) becomes arbitrary local file read, including other patient data, credentials, or keys on that machine.
- **Required remediation:** Restrict `read-dicom-file` to paths returned by the dialog handlers (keep a main-process allow-set per session) and reject everything else; consider enabling `sandbox: true` for the renderer; add a security note to the desktop docs. Re-audit after the fix.
- **Release-blocking:** yes (for desktop distribution; the web viewer is unaffected).

### AUD-05 — Build non-determinism: ~1 in 5 builds emits a bundle that crashes on mount; no automated mount gate

- **Severity:** HIGH
- **Affected feature:** Release packaging / shipping any rebuild
- **Affected implementation files:** `apps/viewer/vite.config.ts` (build config; `events` alias), `apps/viewer/package.json` (build script), packaging process (no mount gate — no script in the repo runs a mount check after `npm run build`)
- **Reproduction steps:** Rebuild repeatedly and mount-check each `dist/` (the Milestone H workstream did this: 5 rebuilds, 1 bad — md5 `9d3527d14c67ee8cdaf4a7392f7b6965`, `index-DVkdCw1F.js`, crashed on mount with `Object.defineProperty called on non-object` in `@oozcitak/dom` init). This auditor rebuilt once: the result was byte-identical to the claimed good dist (md5 `2b25a8e5181ac78b2b3aa70988f3bc05`), so the transient did not recur in this run — but nothing in the repo prevents shipping a bad rebuild.
- **Actual result:** The failure mode is a blank/black app for the user (React never mounts). The only mitigation is a manual standing rule ("always mount-check the exact dist before shipping", handover §3.1) with no script enforcing it.
- **Expected result:** A deterministic build, or a post-build gate that mounts the exact `dist/` in headless Chromium and fails the packaging step when mount fails, so a bad bundle can never be zipped or shipped.
- **Evidence:** Evidence register §3.9 H-04 and handover §4 item 14 record the reproduction and the mechanism (bundler emits `@oozcitak/dom` lazy-module wrappers eagerly in ~1 of 5 builds; deeper "why emission varies" not established). This auditor's rebuild md5 matches the claimed good dist, confirming the current `dist/` is good — but that is luck of this run, not a gate.
- **Clinical or operational impact:** One in five (observed rate) rebuilds ships a completely non-functional viewer. For a tool used at a workstation, that is a total loss of function on arrival, discovered only by the user.
- **Required remediation:** Add a post-build mount gate (headless Chromium mount check on the exact `dist/`, exit non-zero on failure) to the build/packaging scripts, and pursue the build-determinism fix (emission pinning / `@oozcitak/dom` dedupe). Until then, every ZIP must record the mount check actually performed on that exact bundle.
- **Release-blocking:** yes (for shipping any rebuild).

### AUD-06 — Patient-mode enforcement is structural, not uniformly guard-based; two required guard call sites are missing

- **Severity:** MEDIUM
- **Affected feature:** Patient Viewer permission enforcement (`guardAction`)
- **Affected implementation files:** `apps/viewer/src/App.tsx` (`handleViewModeChange` lines 1726-1729; `handleExportPng` lines 1962-1963; `handleStartComparison` line 975; segmentation/registration handlers; `setActiveTool` at line 432/3164), `apps/viewer/src/components/PatientView.tsx` (`attemptRestricted`, `onToolChange`)
- **Reproduction steps:** (1) In `App.tsx`, read `handleViewModeChange`: `if (mode === 'mpr') setMprRefusal(null); setViewMode(mode);` — no `guardAction(mode, 'mpr3d')` call, although `docs/delivery/modes.md` §6b states "Do not rely on the toolbar toggle alone; guard `handleViewModeChange` too." (2) Read `handleExportPng`: `if (!currentImage || !canExport(true)) return;` — `canExport(true)` is a constant `true`; there is no `guardAction(mode, 'pngExport')` call, although modes.md §6b requires it "as defence-in-depth". (3) Confirm no guard calls in `handleStartComparison`, the segmentation/registration handlers, or `setActiveTool`.
- **Actual result:** In the current build there is NO bypass: patient mode renders a separate tree (`mode === 'patient' ? patientViewElement : <div className="main">…`, `App.tsx:2999`), so the Toolbar, MPR toggle, ExportPanel, comparison picker, and Segmentation/Registration panels never mount; the patient viewport's `onAddMeasurement` refuses through the guard and audits (`App.tsx:2749`), `PatientView.attemptRestricted` consults the guard first, persistence load/save are skipped (`App.tsx:608,726`), and the modes-check reproduced here is 25/25. Enforcement is therefore real but rests on "the web shell is not rendered" plus guards at only three choke points (import buttons, patient measurement attempt, restricted-attempt surface).
- **Expected result:** Every state-changing handler that a refused capability could reach should consult `guardAction` (defence in depth), exactly as modes.md §6b specifies for `handleViewModeChange` and `handleExportPng`. A future refactor that renders one more panel in patient mode, or passes a handler down, would silently expose the capability.
- **Evidence:** `App.tsx:1726-1729` and `App.tsx:1962-1963` quoted above; `grep guardAction` in `App.tsx` shows calls only at lines 2723 (import buttons), 2749 (patient measurement refusal), 2805 (prop pass-through to PatientView).
- **Clinical or operational impact:** Today: none observed (no bypass path exists in the current tree). Tomorrow: a single wiring change could let a patient measure, export, compare, or open MPR without any guard firing, because the handlers themselves do not refuse. This is a hardening gap, not a live bypass.
- **Required remediation:** Add `guardAction` checks (with visible refusal + audit) to `handleViewModeChange`, `handleExportPng`, `handleStartComparison`, the segmentation/registration entry points, and `setActiveTool` (or a single `setActiveToolGuarded` wrapper); add a test that calls each handler in patient mode and asserts refusal.
- **Release-blocking:** no (no bypass in the current build; blocking for the next modes-related change).

### AUD-07 — ROI HU correctness rests on a loader-internal heuristic; the viewport fallback path assumes rescaling without checking

- **Severity:** MEDIUM
- **Affected feature:** ROI statistics (HU) — quantitative imaging
- **Affected implementation files:** `apps/viewer/src/components/Viewport.tsx` (`currentPixelData`, lines ~648-700; `finishRoi`, lines ~757-791), `apps/viewer/src/lib/measurements.ts` (`applyRescale`, line 268)
- **Reproduction steps:** (1) Read `currentPixelData`: the cache path decides `alreadyRescaled` from the presence of the loader's internal `preScale.scalingParameters` record (`!!preScale?.scalingParameters`). (2) Read the fallback path (`vp.getImageData()`): it returns `alreadyRescaled: true` unconditionally, with no check of any scaling record. (3) `finishRoi` applies `applyRescale` only when `alreadyRescaled` is false.
- **Actual result:** HU values are correct only if (a) the installed `dicom-image-loader` version always sets `preScale.scalingParameters` exactly when it applied the modality LUT, and (b) `getImageData()` always returns pre-scaled data. Neither is verified against the loader's contract in this repo; the heuristic is inferred from loader internals (see the long header comment at `Viewport.tsx:28-49`). This project has already had two rescale defects in this exact area (ROI ignoring rescale → 1100 instead of HU 76; ROI double-rescale → −924/−1001 HU).
- **Expected result:** The rescale decision should be derived from a verified, version-pinned loader contract (or cross-checked: compare a known stored value + slope/intercept against the delivered pixel data), and the fallback path should not assert `alreadyRescaled: true` without evidence.
- **Evidence:** `Viewport.tsx:662-694` (cache path reads `preScale?.scalingParameters`; fallback path returns `alreadyRescaled: true` with no record check); the two historical rescale defects are recorded in the evidence register (B-04, C-06).
- **Clinical or operational impact:** If the heuristic is wrong for any transfer syntax, loader version, or image type (e.g. compressed syntaxes, which were never exercised here), every ROI mean/min/max is silently wrong by slope/intercept — a quantitative error presented as a confident HU number, with no warning. The headless C-check (50.0 HU / 100.0 HU) passes on the current loader + uncompressed phantoms, so the risk is latent, not observed.
- **Required remediation:** Pin and document the loader's scaling contract (or replace the heuristic with a direct check), make the fallback path verify rescaling the same way as the cache path (or refuse ROI with an explicit notice when it cannot be established), and add a unit/headless test that exercises ROI HU through the fallback path.
- **Release-blocking:** no (current loader + uncompressed data verified; blocking before any loader upgrade or compressed-syntax support).

### AUD-08 — LRU cache byte accounting is an estimate, not a measurement; the 512 MB budget is accounting fiction at scale

- **Severity:** MEDIUM
- **Affected feature:** Memory budget / LRU cache (Milestone F4)
- **Affected implementation files:** `apps/viewer/src/App.tsx` (`recordImageLoaded` call sites: `handleFrameChange` line 1109, import auto-select line 2504, prefetch line 1096), `apps/viewer/src/lib/cache.ts` (doc comment lines 88-94: "Byte sizes are the caller's responsibility")
- **Reproduction steps:** (1) Read `handleFrameChange`: `recordImageLoaded(image.imageId, (image.rows ?? 64) * (image.columns ?? 64) * 2)` — a formula assuming 2 bytes/pixel, with `?? 64` fallbacks when rows/columns are unknown. (2) Note the prefetch path uses the loader's real `loaded.rows * loaded.columns * 2` (same 2-byte assumption). (3) Check scale: the largest validation is 200 slices × 64×64 × 2 B ≈ 1.6 MB against a 512 MB budget.
- **Actual result:** The displayed "Cache X MB / 512 MB · N images" is computed from estimated sizes, not from Cornerstone's actual cache. 8-bit images are over-counted 2×; 32-bit/float images are under-counted; images with unknown rows/columns count as 64×64. Eviction itself is real (it calls `cornerstoneCache.removeImageLoadObject` when over budget), but the budget it enforces is measured in estimated bytes.
- **Expected result:** Byte sizes should come from the decoded image object (`getPixelData().byteLength` or the loader's image size) so the 512 MB budget means something, or the UI should label the figure as estimated.
- **Evidence:** `App.tsx:1109` and `:2504` (the `(rows ?? 64) * (columns ?? 64) * 2` formula, twice); `cache.ts` header: "Byte sizes are the caller's responsibility: pass the decoded image byte size … never a guessed constant" — the caller passes a guessed constant.
- **Clinical or operational impact:** At real scale (512×512 × 16-bit × hundreds of slices) the estimate can be wrong by 2× or more in either direction: either evicting far too early (thrashing, slow scrolling) or far too late (browser memory pressure, tab crash). The 512 MB budget has only ever been exercised at ~1.6 MB, so no memory claim at scale follows.
- **Required remediation:** Use real decoded byte sizes from the image objects; re-validate the budget at realistic series sizes (1,000–5,000 images); label the cache readout as estimated until then.
- **Release-blocking:** no (for the current prototype; blocking for any memory/performance claim).

### AUD-09 — Multiframe DICOM is not handled on local import (frames beyond the first are unreachable)

- **Severity:** MEDIUM
- **Affected feature:** Stack navigation / cine for multiframe series
- **Affected implementation files:** `apps/viewer/src/lib/dicom.ts` (`parseDicomFile`, lines 109-183 — `NumberOfFrames` (0028,0008) is never read), `apps/viewer/src/App.tsx` (`importFiles` — one `ParsedDicom` per file, one imageId per file)
- **Reproduction steps:** (1) `grep -ri 'NumberOfFrames\|multiframe' apps/viewer/src` → the only hit is `dicomweb.ts:89,477-478` (QIDO metadata parsing). (2) Import a multiframe DICOM file (e.g. an ultrasound cine or a multiframe CT): it appears as a single image; there is no frame selector and no way to reach frames 2..N.
- **Actual result:** A multiframe file is treated as one single-frame image. The architecture §8 B2 criterion ("Scroll/cine through a multiframe or multi-slice series; frame count and current frame number match the metadata") is met only for multi-slice series, not multiframe.
- **Expected result:** Multiframe files should either be expanded into per-frame images (or a frame index exposed through the existing `fetchFrame`-style path) or refused with an explicit "multiframe not supported" notice at import.
- **Evidence:** `dicom.ts` reads no `x00280008`; `dicomweb.ts:477-478` shows the tag is known to the codebase but only on the QIDO path.
- **Clinical or operational impact:** Ultrasound cine loops and multiframe CT/MR — common real-world series — silently show only the first frame with no indication that frames are missing. A user could read a study believing they saw the whole series.
- **Required remediation:** Implement multiframe expansion (or an explicit refusal at import), and add a multiframe synthetic test case.
- **Release-blocking:** no (prototype scope; blocking before any ultrasound/multiframe claim).

### AUD-10 — Transfer-syntax support in the main decode path is delegated to the loader and was never exercised; the explicit-error claim is verified only for thumbnails

- **Severity:** MEDIUM
- **Affected feature:** DICOM decoding (compressed transfer syntaxes)
- **Affected implementation files:** `apps/viewer/src/lib/cornerstone.ts` (`ensureCornerstoneInitialized`, lines 47-66 — `dicomImageLoaderInit` with no codec registration or transfer-syntax list), `apps/viewer/src/lib/dicom.ts` (`SUPPORTED_TRANSFER_SYNTAXES`, lines 230-233 — only Implicit VR LE `1.2.840.10008.1.2` and Explicit VR LE `1.2.840.10008.1.2.1`, used only by `renderThumbnail`)
- **Reproduction steps:** (1) Note all 9 synthetic datasets are Implicit VR LE uncompressed. (2) Import a JPEG/JPEG 2000/JPEG-LS/RLE compressed DICOM in this VM: no test, dataset, or headless check does this. (3) Read the main-path error handling: `Viewport.tsx:376-384` surfaces loader failures as "Could not load stack: <loader message>" — the wording and the failure mode for an unsupported syntax are whatever the loader produces.
- **Actual result:** Compressed-syntax behaviour is unknown: it may decode (via the WASM decoders bundled in `dist/assets/` — `openjpegwasm`, `jpegxlwasm`, `charls`-style chunks are present), fail with a loader error, or fail silently per-frame. The MVP-03 criterion ("unsupported transfer syntax produces an explicit error, never a blank image") is verified only for the thumbnail helper (`renderThumbnail` returns `{ ok: false, reason }`), not for the viewport path.
- **Expected result:** A declared transfer-syntax support table for the main path, exercised against at least one compressed synthetic file, with an explicit unsupported-syntax error surfaced in the viewport.
- **Evidence:** `dicom.ts:230-233` (two syntaxes, thumbnail-only); `cornerstone.ts` (no syntax handling); `dist/assets/` contains WASM decoders whose use was never observed.
- **Clinical or operational impact:** Real PACS data is commonly compressed. The first compressed study could present as a load error, a partial stack, or (worst case) a blank viewport — none of which has been observed or characterised.
- **Required remediation:** Build one compressed synthetic dataset (e.g. JPEG baseline + JPEG 2000), record what the viewer does with each, declare the support table, and make the viewport refuse unsupported syntaxes explicitly.
- **Release-blocking:** no (prototype; blocking before any live-PACS claim).

### AUD-11 — A manually entered DICOMweb settings token overrides the launch token, with no client-side scope or expiry check

- **Severity:** MEDIUM
- **Affected feature:** DICOMweb authentication / launch scope (settings panel)
- **Affected implementation files:** `apps/viewer/src/lib/dicomweb.ts` (`resolveDicomWebToken`, lines 134-149; `assertStoredLaunchTokenNotExpired`, lines 178-204), `apps/viewer/src/components/DicomWebSettings.tsx` (token stored in sessionStorage, lines 45-84)
- **Reproduction steps:** (1) Launch from VIARA (scoped token in sessionStorage). (2) Open DICOMweb settings, enter any bearer token, save. (3) All subsequent DICOMweb requests use the settings token (`resolveDicomWebToken` returns the settings token first); the launch-token expiry re-check is skipped because it only applies "when the token about to be sent IS the stored launch token" (`dicomweb.ts:178-183`).
- **Actual result:** In launched mode, a user (or pasted value) can replace the scoped launch token with an arbitrary token, and the client performs no scope or expiry check on it. The gateway remains the authority (server-side scope enforcement is the real boundary), so this is a client-side bypass of the client's own checks, not of the server's.
- **Expected result:** In launched mode the settings token should not silently override the launch token (or the override should be explicit, audited, and scope-checked client-side where possible). The recorded G3-10 behaviour (settings token survives close-study until tab close, "by design") should be re-examined in this light.
- **Evidence:** `dicomweb.ts:141-145` (settings token returned first); `dicomweb.ts:178-204` (expiry check scoped to the launch token only).
- **Clinical or operational impact:** Weakens the client-side isolation story: a launched session's token can be swapped without any visible indication, and an expired/revoked launch token can be masked by a stale settings token. Impact is bounded by server-side enforcement, which is itself NOT_VERIFIED against the live gateway.
- **Required remediation:** In launched mode, ignore or warn on the settings-token override (or require explicit confirmation + audit event), and record the decision in the launch-contract doc.
- **Release-blocking:** no.

### AUD-12 — `verifyNoMixing` (patient/study isolation checker) has no production call site — it is test-only

- **Severity:** LOW
- **Affected feature:** Patient / study isolation (defence in depth)
- **Affected implementation files:** `apps/viewer/src/lib/isolation.ts` (`verifyNoMixing`, lines 51+), `apps/viewer/src/App.tsx` (no call site)
- **Reproduction steps:** `grep -rn 'verifyNoMixing' apps/viewer/src --include='*.ts' --include='*.tsx' | grep -v test` → no hits outside `isolation.ts` itself (the only `isolation` hit in `App.tsx` is a comment at line 2365).
- **Actual result:** The isolation verifier (checks: image UIDs match parent study/series; no SOP in two studies; no measurement referencing an absent SOP; no duplicate Study object) exists and is unit-tested, but is never run on imported studies at runtime. Runtime isolation relies solely on UID-keyed grouping (`dicom.ts:185-223`) and scope partitioning (`launch.ts:344`, applied at import in `App.tsx:2362-2382`).
- **Expected result:** Run the verifier after every import (and after DICOMweb fetch) and surface problems as errors, so a grouping or scope bug is caught at runtime rather than only in tests.
- **Evidence:** grep result above; `isolation.ts:35-50` documents the five checks.
- **Clinical or operational impact:** Low today (grouping + scope partition are simple and tested). If either regresses, there is no runtime tripwire: mixed-patient state would reach the screen undetected.
- **Required remediation:** Call `verifyNoMixing` in `importFiles` after grouping and refuse/audit on problems; add a headless test with a deliberately mixed import.
- **Release-blocking:** no.

### AUD-13 — `parseLaunch` trusts caller-supplied `exp`/`iat` URL parameters over the JWT `exp` claim

- **Severity:** LOW
- **Affected feature:** Launch-token expiry (client-side fast-fail)
- **Affected implementation files:** `apps/viewer/src/lib/launch.ts` (`parseLaunch`, lines 253-306; `readJwtExpirySeconds`, line 192)
- **Reproduction steps:** (1) Read `parseLaunch`: `exp` is taken first from URL/fragment `exp` params, then from the JWT claim, then `iat + maxAge`. (2) Launch with a JWT expiring in 600 s plus `&exp=<now+86400>` (or `#exp=…`): the client treats the token as valid for a day. (3) Note the token is also accepted from the `token` fragment param, not only `viaraToken`, and the study UID from the fragment as well as the query string.
- **Actual result:** The client-side expiry check can be extended arbitrarily by URL parameters. The JWT is read decode-only (no signature verification — documented; the gateway is the authority).
- **Expected result:** The JWT `exp` claim should take precedence over URL-supplied `exp` (URL params should never extend a token's lifetime), or URL `exp` should be ignored entirely.
- **Evidence:** `launch.ts:276-290` (precedence comment: "explicit fragment/query exp, then the JWT exp claim"); `launch.ts:192` (`readJwtExpirySeconds` decode-only).
- **Clinical or operational impact:** Low: the gateway still enforces real expiry, so the worst outcome is failed requests (401 → token-expired) rather than unauthorised access. But the client-side fast-fail — the only thing that stops a stale session from attempting requests — is bypassable, and the launch URL surface accepts more parameter spellings than the contract documents.
- **Required remediation:** Prefer the JWT claim over URL params; ignore URL `exp`/`iat` unless no JWT claim exists; document the accepted parameter set in doc 18.
- **Release-blocking:** no.

### AUD-14 — Audit events still carry no structured `mode` field (interim prefix only)

- **Severity:** LOW
- **Affected feature:** Audit log / mode attribution
- **Affected implementation files:** `apps/viewer/src/lib/audit.ts` (no `mode` field — `grep -n mode` returns nothing), `apps/viewer/src/App.tsx` (`recordAudit`, lines 797-800, prefixes `[mode:<mode>]`), `apps/viewer/src/lib/modes.ts` (`auditModeField`, line 349)
- **Reproduction steps:** (1) `grep -n 'mode' apps/viewer/src/lib/audit.ts` → no hits. (2) Inspect any recorded audit event: the mode appears only inside the free-text `detail` string.
- **Actual result:** Mode attribution depends on string parsing of the detail prefix. The "proper fix" named in `modes.md` §4 (add an optional `mode?: ViewerMode` field to `AuditEvent`) was never done.
- **Expected result:** A structured `mode` field on `AuditEvent`, with the prefix migrated into it (and the prefix removed in the same change, per modes.md §4).
- **Evidence:** grep result; `modes.md` §4 ("Honest limitation: `AuditEvent` … has no `mode` field today").
- **Clinical or operational impact:** Low: audit filtering by mode is fragile (a pasted annotation containing `[mode:…]` could confuse a grep-based reader), and the redaction story for the detail string is best-effort only (G3-7 standing rule).
- **Required remediation:** Add the field, migrate the prefix, update the audit export/filter to use it.
- **Release-blocking:** no.

### AUD-15 — PNG export footer text overflows and clips on narrow images

- **Severity:** LOW
- **Affected feature:** PNG export (F5 derivation metadata)
- **Affected implementation files:** `apps/viewer/src/App.tsx` (`handleExportPng`, lines 1962-2012), `apps/viewer/src/lib/export.ts` (`buildExportMetadata`, lines 70-82)
- **Reproduction steps:** (1) Export a 64×64 viewport (e.g. the volume phantom): the output canvas is 64 px wide with a 120 px footer; metadata lines (Study UID ~60+ chars, `NON-DIAGNOSTIC — derived image`) are drawn with `ctx.fillText(line, 10, …)` at `13px monospace` with no wrapping, clipping, or scaling. (2) Open the PNG: the UID lines run off the right edge unreadably. (The F-check recorded the export as "64×184 with dark footer (mean 46.2)" — footer presence, not legibility.)
- **Actual result:** The derivation metadata that justifies the export is unreadable on small images; the label meant to prevent diagnostic misuse may itself be clipped.
- **Expected result:** The footer should be at least as wide as the longest metadata line (minimum canvas width, or wrapped/truncated lines with ellipsis), so the UID and the non-diagnostic label are always legible.
- **Evidence:** `App.tsx:1997-2001` (`FOOTER_H = 120`, `ctx.font = '13px monospace'`, `lines.forEach((line, i) => ctx.fillText(line, 10, h + 20 + i * 15))` — no `measureText`, no wrap).
- **Clinical or operational impact:** Low: the exported image is still labelled in the file, but the human-readable provenance (the point of F5) is lost on small viewports, and the non-diagnostic warning may not be readable — the exact failure F5 exists to prevent.
- **Required remediation:** Compute footer width from the longest line (or wrap lines), and add a headless check that asserts the footer text fits within the canvas.
- **Release-blocking:** no.

### AUD-16 — Silent drops: zero-length angle is discarded with no notice; several error paths swallow without surfacing

- **Severity:** LOW
- **Affected feature:** Angle measurement; error surfacing generally
- **Affected implementation files:** `apps/viewer/src/components/Viewport.tsx` (`finishAngle`, lines ~720-738: `catch { setPendingPoints([]); return; }` — no notice), `apps/viewer/src/App.tsx` (eviction catch at 1074-1076; close-study cache catch at 2226-2228), `apps/viewer/src/components/MprView.tsx` (numerous `catch {}` blocks, e.g. lines 226, 299, 321, 347, 372, 425, 452, 565, 603, 608, 616, 622, 625, 631, 653, 681, 723, 733, 738, 752, 789 — most set a phase/error state, several do not)
- **Reproduction steps:** (1) With the angle tool, click the same point twice for the vertex and an arm endpoint: the angle is undefined (`angleDegrees` throws, `measurements.ts:160-164`). (2) Observe: pending points clear, nothing is saved, and no message explains why.
- **Actual result:** The most material silent drop is the angle case (user action, no feedback). The cache-eviction catches are documented best-effort and acceptable. The MprView catches were not individually traced in this audit; the count alone warrants a pass to confirm each one sets a visible phase/error.
- **Expected result:** Every user-initiated action that produces nothing should say why (consistent with the ROI path, which sets `roiNotice` on every refusal, `Viewport.tsx:779-799`).
- **Evidence:** `Viewport.tsx` `finishAngle` catch block (quoted above); grep counts for `catch` in `MprView.tsx`.
- **Clinical or operational impact:** Low: a dropped angle is a minor UX gap (the user retries). The systemic risk is that a swallowed MPR/volume error could leave a viewport in a stale state without explanation.
- **Required remediation:** Show a notice for the zero-length angle case; audit each `catch {}` in `MprView.tsx` and confirm it sets a visible error/phase or is documented best-effort.
- **Release-blocking:** no.

### AUD-17 — Stale comments and cosmetic misnomers (documentation drift in code)

- **Severity:** LOW
- **Affected feature:** Code documentation accuracy
- **Affected implementation files:** `apps/viewer/src/lib/modes.ts` (header lines 44-51: "loadRuntimeConfig is never called by App today, and RuntimeConfig has no viewerMode field" — both were fixed during integration; `modes.md` §3.1 confirms the wiring), `apps/desktop/src/main.ts` (`viewerUrl` comment: "The viewer does not consume it yet" for `?mode=desktop` — it does, via `resolveMode` at `App.tsx:536-543`), `apps/viewer/src/components/DicomWebSettings.tsx:144` and `apps/viewer/src/components/AuditLog.tsx:88` (CSS class `stub-note` on fully functional panels)
- **Reproduction steps:** Read the cited comments and compare with the current code paths.
- **Actual result:** Three comments/class names describe a past state of the code, contradicting the current implementation.
- **Expected result:** Comments should match the code they describe; the `stub-note` class should be renamed (it invites a reader to dismiss two real panels as stubs).
- **Evidence:** The cited lines; `modes.md` §3.1 ("loadRuntimeConfig is now called").
- **Clinical or operational impact:** None directly; stale comments mislead future maintainers and auditors (this audit initially flagged the DICOMweb panel as a possible stub before reading it).
- **Required remediation:** Update the three comments; rename `stub-note`.
- **Release-blocking:** no.

### AUD-18 — Debug handles exposed on `window` in production builds

- **Severity:** LOW
- **Affected feature:** Production build surface
- **Affected implementation files:** `apps/viewer/src/lib/cornerstone.ts` (line 88: `window.__viaraRenderingEngine = sharedEngine`), `apps/viewer/src/lib/entryTiming.ts` (line 144: `window.__viaraEntryTiming`), `apps/viewer/src/App.tsx:551`
- **Reproduction steps:** Load the production build, open DevTools, evaluate `window.__viaraRenderingEngine` — the live Cornerstone `RenderingEngine` object is returned.
- **Actual result:** The handles exist in the shipped bundle. The code comments state they expose no patient data and no credentials (true on inspection: engine object + timing snapshot only) and that they exist for the Playwright harnesses.
- **Expected result:** Debug handles should be dev/harness-only (gated behind a build flag or a query param), not present in the shipped production bundle.
- **Evidence:** `cornerstone.ts:86-89` (comment: "Debug handle for headless verification … Never used by the app itself").
- **Clinical or operational impact:** Low: no patient data or credentials are exposed, but any page script (including a compromised third-party script, if one were ever loaded) gains direct access to the rendering engine and viewport state. It also signals that the shipped bundle is a verification build, not a hardened production build.
- **Required remediation:** Gate the handles behind `import.meta.env.DEV` or a `?debug=` flag; keep the harnesses working via that flag.
- **Release-blocking:** no.

### AUD-19 — Positive finding: no live placeholders, mocks, simulations, or hardcoded clinical values in production code

- **Severity:** INFORMATIONAL
- **Affected feature:** Code honesty (all)
- **Affected implementation files:** `apps/viewer/src/`, `apps/desktop/src/`, `deployment/` (whole trees grepped)
- **Reproduction steps:** Ran the placeholder hunt in §2 above (full grep across all three trees, tests excluded): zero `TODO`/`FIXME`/`XXX`/`HACK`/`lorem`/`NotImplemented`; all `mock`/`stub`/`fake`/`placeholder` hits traced to (a) comments asserting no faking, (b) input placeholders, (c) the by-design mock gateway profile, (d) the inert auto-update stub, (e) test-only doubles.
- **Actual result:** Production code contains no placeholder UI, no simulated measurements, no hardcoded clinical values. Where the code cannot do something it refuses explicitly (volume refusal codes, ROI empty-region nulls, export refusal on empty viewport, comparison patient-mismatch refusal, multiframe… — see AUD-09 as the exception, where it silently shows only frame 1).
- **Expected result:** (Baseline recorded; no action.)
- **Evidence:** Grep output summarised in §2; spot-verified refusal paths (`volume.ts:64-72`, `measurements.ts:181-234`, `sync.ts:84-125`, `export.ts:70-78`).
- **Clinical or operational impact:** None — this is the baseline honesty the rest of the audit relies on.
- **Required remediation:** None.
- **Release-blocking:** no.

### AUD-20 — Documented advanced-imaging limitations verified present in the code (no over-claim)

- **Severity:** INFORMATIONAL
- **Affected feature:** MPR / 3D / registration / fusion
- **Affected implementation files:** `apps/viewer/src/components/MprView.tsx` (WebGL gate lines 420-429, `webgl-unavailable` phase at 797-806; projection cross-check budget `PROJECTION_CHECK_MAX_VOXELS = 1_000_000` at line 143; cross-check skip message at 766), `apps/viewer/src/lib/registration.ts` (first-3-landmark fit, lines 185-235; no Kabsch/SVD), `apps/viewer/src/components/FusionView.tsx` (nearest-neighbour single-slice fusion, fixed WW 400 / WL 40 per handover §4 item 9)
- **Reproduction steps:** Read the cited code and compare with handover §4 items 7-11 and the evidence register Gate 5 limitations.
- **Actual result:** The documented limitations are real and correctly described: oblique MPR is not implemented; no measurements on MPR planes; the projection cross-check is skipped above 1M voxels; registration honours only the first three landmarks exactly (residual carried by the rest, visible in RMS); fusion is a single-slice visual aid; DICOM SEG export is not built (JSON only); segment overlay exists on stack viewports only.
- **Expected result:** (Baseline recorded; no action.)
- **Evidence:** Cited lines; handover §4 items 7-11.
- **Clinical or operational impact:** None beyond the already-recorded prototype status — these are honest, documented boundaries, not hidden defects.
- **Required remediation:** None (beyond keeping the docs aligned if any of these change).
- **Release-blocking:** no.

## 4. Undocumented limitations / clinical hazards spotted in code (summary)

1. **Import replaces studies (AUD-02)** and **no duplicate detection (AUD-03)** — both undocumented; both corrupt the study list / stack silently.
2. **No token renewal (AUD-01)** — undocumented as a limitation; the handover claims renewal happens.
3. **Multiframe silent truncation (AUD-09)** — only the first frame is shown, with no notice.
4. **ROI HU heuristic (AUD-07)** — correctness depends on unverified loader internals; the fallback path assumes rescaling.
5. **LRU budget is estimated (AUD-08)** — the "512 MB" figure is not a measurement.
6. **Desktop arbitrary file read (AUD-04)** — undocumented security surface.
7. **Build non-determinism (AUD-05)** — recorded, but with no automated gate the risk recurs on every rebuild.
8. **Settings token overrides launch token (AUD-11)** — undocumented interaction with launch scope.
9. **WebGL-gate state never observed firing** (SwiftShader exposes WebGL2 in this VM) — the `webgl-unavailable` UI path (`MprView.tsx:797-806`) is implemented but untested in a truly WebGL-less browser. NOT_VERIFIED.
10. **Memory return-to-baseline after study close is NOT_VERIFIED** — `closeStudy` + `purgeCache` are wired (`App.tsx:2197-2230`) but no browser memory measurement was ever observed; the Cornerstone calls' runtime effect is marked NOT_VERIFIED in `cleanup.ts` itself.
11. **3D drag-rotate was never exercised headlessly** (preset selector only) — NOT_VERIFIED.
12. **Pixel-level linked-window VOI equality on the prior viewport was NOT verified headlessly** (unit-tested + smoke-tested only; `applyLinkedWindow` is an identity passthrough, so the risk is in the single call site, not the function).

## 5. Findings summary

| Severity | Count | Release-blocking |
|---|---|---|
| CRITICAL | 0 | 0 |
| HIGH | 5 (AUD-01, AUD-02, AUD-03, AUD-04, AUD-05) | 5 |
| MEDIUM | 7 (AUD-06, AUD-07, AUD-08, AUD-09, AUD-10, AUD-11, AUD-12) | 0 |
| LOW | 6 (AUD-13, AUD-14, AUD-15, AUD-16, AUD-17, AUD-18) | 0 |
| INFORMATIONAL | 2 (AUD-19, AUD-20) | 0 |
| **Total** | **20** | **5** |

The 3 most serious findings: **AUD-01** (sessions die at 600 s — no renewal), **AUD-04** (desktop IPC reads any local file), **AUD-02** (import replaces all previously imported studies). AUD-03 (duplicate images on re-import) and AUD-05 (1-in-5 builds crash on mount, no gate) are the other two HIGH/blocking findings.

## 6. NOT_VERIFIED list (this audit could not reproduce — never PASS)

- First render in a real browser on a GPU machine (user checklist C0–C12 + D/E/F/G + M1–M5 still pending).
- DICOMweb against a live PACS / real VIARA backend gateway: token issuance, renewal, scope enforcement, error shapes, gateway DICOMweb root path, CORS, the `pacs_viewer_token` cookie discrepancy.
- Compressed transfer syntaxes in the main decode path (AUD-10); multiframe handling (AUD-09).
- Docker deployment: Dockerfile never built, stack never up, no study loaded, no `nginx -t`, no Dockerfile lint, Orthanc DICOMweb plugin unverified, CSP enforcement in a running server (reviewed statically only).
- Memory at scale (512 MB budget exercised only at ~1.6 MB); memory return-to-baseline after close; 1,000–5,000-image series; long-session stability; real-GPU performance.
- WebGL-gate state in a truly WebGL-less browser; 3D drag-rotate; MPR/3D on a real clinical series; real clinical DICOM of any kind.
- Windows/macOS desktop installer (NSIS not produced — Wine absent); desktop native file dialogs on a real machine; desktop auto-update (inert by design).
- Pixel-level linked-window VOI equality on the prior viewport; negative sync case (same patient, different FoR) headless.
- Any diagnostic / regulatory readiness (Gate 8): no intended use, no risk file, no clinical validation, no authorisation — FAIL per the evidence register, unchanged by this audit.

## 7. Verification record (commands run by the auditor)

| Command | Result |
|---|---|
| `cd apps/viewer && npm test` | 456/456 PASS (22 files), 20.10 s |
| `cd apps/viewer && npx tsc -b` | exit 0 |
| `cd apps/viewer && npm run build` | PASS, 33.38 s; `index-DsypEMLi.js` md5 `2b25a8e5181ac78b2b3aa70988f3bc05` (byte-identical to claimed dist) |
| `datasets/.venv/bin/python datasets/validate_geometry.py` | 47/47 PASS |
| `datasets/.venv/bin/python datasets/validate_volume.py` | 36/36 PASS |
| `datasets/.venv/bin/python datasets/validate_large_series.py` | 15/15 PASS |
| `datasets/.venv/bin/python datasets/validate_comparison.py` | 10/10 PASS |
| `node tests/headless/modes-check.mjs` | 25/25 PASS on the rebuilt dist |
| Placeholder grep (§2) | Zero TODO/FIXME/XXX/HACK/lorem/NotImplemented in live code |
| `grep -rn 'renewLaunchToken' …` | Zero call sites outside `lib/launch.ts` |

*End of independent implementation audit. Baseline recorded 2026-12-01. No source file was modified.*
