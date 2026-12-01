# FINAL RELEASE BLOCKERS — VIARA Imaging Workstation (Independent Audit)

**Audit date:** 2026-12-01
**Auditor:** Independent auditor (did NOT build this code).
**Project home:** `~/workspace/VIARA-Imaging-Workstation/`
**Baseline audited:** shipped v6 dist, bundle `dist/assets/index-DsypEMLi.js`, md5 `2b25a8e5181ac78b2b3aa70988f3bc05` (verified byte-identical by three workstreams independently).
**Overall status:** ENGINEERING_PROTOTYPE, NOT_READY for clinical use. **Release is NOT approved** (see `INDEPENDENT_DELIVERY_DECISION.md`).

## 0. Counts (baseline, before any remediation)

| Source document | Findings | CRITICAL | HIGH | MEDIUM | LOW | INFO | Blocking (as written) |
|---|---:|---:|---:|---:|---:|---:|---:|
| INDEPENDENT_IMPLEMENTATION_AUDIT.md (AUD-) | 20 | 0 | 5 | 7 | 6 | 2 | 5 |
| FEATURE_PARITY_RECONCILIATION.md (PAR-) | 16 | 0 | 3 | 8 | 4 | 1 | 3 |
| INDEPENDENT_DICOM_VALIDATION.md (DIC-) | 4 | 0 | 1 | 1 | 1 | 1 | 2 |
| INDEPENDENT_GEOMETRIC_VALIDATION.md (GEO-) | 5 | 0 | 2 | 2 | 1 | 0 | 4 |
| INDEPENDENT_PATIENT_IDENTITY_SAFETY_TEST.md (PID-) | 5 | 0 | 3 | 1 | 1 | 0 | 4 |
| INDEPENDENT_SECURITY_AUDIT.md (SEC-) | 11 | 0 | 1 | 4 | 3 | 3 | 2 |
| INDEPENDENT_PERFORMANCE_BENCHMARK.md (PERF-) | 14 | 0 | 2 | 5 | 4 | 3 | 3 |
| **Total** | **75** | **0** | **17** | **28** | **20** | **10** | **23 written** |

The 23 "blocking as written" collapse to **17 unique blocking root causes** (several findings are the same defect found independently by two or three workstreams — noted in the table; duplication is corroboration, not double-counting). Two further findings are blocking **conditionally** (PERF-002, PERF-005 — Gate 7 claims only).

**What was independently verified as CORRECT (not blockers):** core calculations are genuine — distance 50.0 mm, angle 90.0°, oblique 40.0 mm, ROI rect 100.0 HU (n=4096), ellipse 50.0 HU (n=810), background −1024 HU, single-rescale proven (slope 2 → 1248.0 HU, SD 0.0), MPR crosshair (0,0,0), MIP 100 HU, MinIP −1024 HU, all 9 geometry-refusal codes exact, pydicom decode 82/82, Vitest 456/456, validators 47/47 / 36/36 / 15/15 / 10/10, headless C 31/31, D 19/19, E 34/34, F 37/37, modes-check 25/25, DICOMweb 30 s timeout at 30,438 ms, QIDO/WADO scoped mock checks, isolation A1–A12, comparison refusal, launch-token cases, zero TODO/FIXME in live code, secrets sweep clean. The defects below are real defects in an otherwise genuinely computed viewer — they do not cancel the verified-correct parts, and the verified-correct parts do not cancel the defects.

## 1. Consolidated blocking root causes (17)

| # | Root cause | Finding IDs (all workstreams) | Severity | Affected feature | Release-blocking scope |
|---|---|---|---|---|---|
| B-01 | No launch-token renewal anywhere; sessions die at 600 s despite "renewed every 8 min" claim | AUD-01, PAR-01, SEC-04 | HIGH | VIARA launch sessions / DICOMweb access | Any VIARA-launched use |
| B-02 | Import replaces all previously imported studies | AUD-02, PAR-03 | HIGH | Multi-study import, comparison | Any multi-study use |
| B-03 | No duplicate SOP detection — re-import silently doubles stacks | AUD-03, PAR-02, PID-02, PERF-001 | HIGH | Import / stack integrity | Any import use (slice-count integrity is diagnostic) |
| B-04 | Desktop IPC reads any local path ≤1 GiB, no validation; renderer `sandbox: false` | AUD-04, SEC-05 | HIGH | Desktop Workstation | Desktop distribution |
| B-05 | Build non-determinism: ~1 in 5 builds crashes on mount; no automated mount gate | AUD-05 | HIGH | Build / shipping | Any shipped build |
| B-06 | Truncated DICOM throws uncaught exception, silently listed as a normal study | DIC-01 | HIGH | Import / error handling | Any import use |
| B-07 | File without PixelData silently accepted as a normal study (black viewport) | DIC-02 | MEDIUM | Import / error handling | Any import use |
| B-08 | Flip H / Flip V are visual no-ops (camera state changes, pixels identical) | GEO-01 | HIGH | Display transforms | Any diagnostic viewing |
| B-09 | Rotate ±90° does nothing at all (and clears flipV state) | GEO-02 | HIGH | Display transforms | Any diagnostic viewing |
| B-10 | Orientation markers from IOP only; never track display transforms (latent wrong-side risk) | GEO-03 | MEDIUM | Orientation / laterality | Any viewing once B-08/B-09 are fixed |
| B-11 | Full-slab AvgIP wrong (2.3 HU vs documented −40.5 HU); slab extent off-by-one drops edge slice | GEO-04 | MEDIUM | MPR projections | MPR use |
| B-12 | Config-driven patient mode leaks staff key images into Patient Viewer (mode-resolution race) | PID-01 | HIGH | Patient Viewer / privacy | Patient mode via config.json |
| B-13 | Conflicting PatientID on same SOP UID / same Study UID silently merged under first identity | PID-03, PID-04 | HIGH | Patient identity / study isolation | Any import use |
| B-14 | Settings token shadows the scoped launch token (wrong credential exercised) | SEC-01, AUD-11 | HIGH | Launch / DICOMweb auth | Any launched use |
| B-15 | 512 MB LRU budget never exercised in a browser (max 0.4 MB); eviction never fired | PERF-003, AUD-08, PAR-14 | MEDIUM | Memory / cache | Gate 7 (performance budgets) |
| B-16 | No installers and no upgrade/rollback procedure exist | PERF-007, PAR-06 | MEDIUM | Deployment / Gate 7 | Any deployed release |
| B-17 | Patient-mode guard missing at required call sites (`handleExportPng`, `handleAddMeasurement`, `handleViewModeChange`, `importFiles`) — structural today, no bypass exists, but the guard is not uniform | AUD-06, SEC-08 | MEDIUM | Patient-mode enforcement | Patient mode (defence in depth) |

Conditional blockers (blocking only for the named claim, not for viewer function):
- **PERF-002** (HIGH for claims) — entry-timing metrics incoherent (`timeToFirstPaintMs` negative in every run); "first paint 92–144 ms" is the pre-JS shell paint. Blocks any Gate 7 performance claim citing those numbers. `apps/viewer/src/lib/entryTiming.ts`.
- **PERF-005 / SEC-07** (MEDIUM/LOW) — deployment entrypoint `sed_escape` does not escape `"` (and PERF-005: control characters) in `VIEWER_DICOMWEB_BASE_URL`, rendering invalid/broken `config.json`. Blocks reuse of the deployment template as a production template. `deployment/nginx/40-viara-config.sh` (name per SEC-07; PERF-005 cites the same entrypoint).

## 2. Blocker detail (summary; full reproduction in the source finding)

### B-01 — No token renewal (AUD-01, PAR-01, SEC-04) — HIGH — blocking any VIARA-launched use
- **Files:** `apps/viewer/src/lib/launch.ts` (`renewLaunchToken`, `viewerRenewUrlFromDicomWebBase`); `apps/viewer/src/App.tsx` (no call site); `docs/reverse-engineering/18-viara-launch-contract.md` (claims renewal every 8 min).
- **Actual:** `renewLaunchToken` defined, never called; no timer, no UI. Header comment: "The viewer does NOT auto-renew — the caller owns scheduling" — no caller owns it either.
- **Impact:** any real session exceeds 10 minutes; all PACS reads then fail mid-review with "Return to VIARA and launch the study again". Most likely failure on first live use.
- **Remediation:** wire renewal (timer ~8 min, store new token + expiry, visible `renewal-failed` handling) OR document the 10-minute hard cap in the UI at launch and remove the renewal claim. (Remediation choice is a design decision to record, not to silently make.)

### B-02 — Replace-on-import (AUD-02, PAR-03) — HIGH — blocking any multi-study use
- **Files:** `apps/viewer/src/App.tsx:2393` (`setStudies(inScopeStudies)` in `importFiles`).
- **Actual:** importing a study replaces all previously imported studies; sequential imports lose earlier studies; cross-import comparison is impossible.
- **Impact:** breaks B1 multi-study workflows and current-vs-prior comparison whenever studies arrive in separate imports.
- **Remediation:** merge imported studies into the existing list (scope-filtered), preserving prior studies; re-run B1/comparison headless checks.

### B-03 — No duplicate SOP detection (AUD-03, PAR-02, PID-02, PERF-001) — HIGH — blocking any import use
- **Files:** `apps/viewer/src/lib/dicom.ts` (`groupIntoStudies`); `apps/viewer/src/App.tsx:2361`.
- **Actual:** importing the same 5 phantom files twice yields `Slice 1 / 10` with no warning (three workstreams reproduced independently).
- **Impact:** slice-count integrity is diagnostic: doubled stacks corrupt cine, MPR, volume, and any count-based reasoning.
- **Remediation:** dedupe by SOP Instance UID (per study/series) at import; warn/skip duplicates visibly; add a regression test + headless check.

### B-04 — Desktop IPC / sandbox (AUD-04, SEC-05) — HIGH — blocking desktop distribution
- **Files:** `apps/desktop/src/main.ts` (~197–212 `viara:read-dicom-file`; `sandbox: false`).
- **Actual:** IPC reads any local path ≤1 GiB with no validation; renderer runs unsandboxed. Renderer compromise = arbitrary local file read.
- **Impact:** local file disclosure on the radiologist's workstation.
- **Remediation:** validate IPC input (allow only DICOM files, e.g. extension + magic + size, reject traversal/symlink escapes as appropriate), enable `sandbox: true` (or document why not and mitigate), re-run desktop smoke/mount.

### B-05 — Build non-determinism (AUD-05) — HIGH — blocking any shipped build
- **Files:** build output (`dist/assets/index-*.js`); `@oozcitak/dom` lazy-module wrappers emitted eagerly ~1 in 5 builds.
- **Actual:** ~1 in 5 builds of identical source emits a bundle that crashes on mount (`Object.defineProperty called on non-object`); reproduced in Milestone H (5 rebuilds, 1 differed, md5 `9d3527d1…`). No automated mount gate exists in the build pipeline.
- **Impact:** a shipped build can be a black page; the only defence today is a manual mount-check.
- **Remediation:** add an automated post-build mount gate (build → serve dist → headless mount check → fail the build on mount error) and record it as a required shipping step; keep the manual rule until the gate exists.

### B-06 — Truncated DICOM silently listed (DIC-01) — HIGH — blocking any import use
- **Files:** import path (`apps/viewer/src/lib/dicom.ts`, `apps/viewer/src/App.tsx` import handling).
- **Actual:** truncated file throws uncaught `RangeError: Invalid DataView length 8192`, no import error shown; file listed as `Slice 1 / 1` with a black viewport and full metadata. Reproduced in two independent runs.
- **Impact:** a corrupt file masquerades as a valid study; a clinician could act on an empty viewport believing the study loaded.
- **Remediation:** validate DICOM integrity at import (catch decode errors, refuse the file with an explicit error, list it as failed — never as a normal study); regression test with a truncated file.

### B-07 — No-PixelData file silently accepted (DIC-02) — MEDIUM — blocking any import use
- **Actual:** a file with no PixelData is accepted as a normal study with a black viewport, no warning.
- **Impact:** same class as B-06 — an unloadable study presented as loaded.
- **Remediation:** refuse files without PixelData at import with an explicit error (same validation path as B-06).

### B-08 — Flip is a visual no-op (GEO-01) — HIGH — blocking any diagnostic viewing
- **Files:** `apps/viewer/src/components/Viewport.tsx:592-605`.
- **Actual:** Flip H sets `flipHorizontal: true` in camera state; screenshot pixel-identical to baseline (0 changed pixels). Invert control changes 384,360 px in the same harness, so this is not a measurement artefact.
- **Impact:** a clinician flips an image to check laterality and sees no change — or believes the flip applied when it did not.
- **Remediation:** apply flip via the same presentation path the resize code uses (`getRotation`/`setViewPresentation` pattern); verify headless by pixel diff; fix orientation markers to track the transform (B-10) in the same change.

### B-09 — Rotate does nothing (GEO-02) — HIGH — blocking any diagnostic viewing
- **Files:** `apps/viewer/src/components/Viewport.tsx:585-591`.
- **Actual:** Rotate ±90° leaves camera `rotation` at 0 and pixels unchanged; Rotate −90° silently cleared a previously set flipV state.
- **Impact:** same class as B-08; plus silent state loss.
- **Remediation:** same as B-08 (correct presentation API); preserve flip state across rotation; pixel-diff regression test.

### B-10 — Orientation markers ignore display transforms (GEO-03) — MEDIUM — blocking once B-08/B-09 are fixed
- **Actual:** markers derive from IOP only. Today harmless (flip/rotate do nothing); the moment B-08/B-09 are fixed, markers will be wrong — a latent wrong-side risk.
- **Impact:** laterality mislabelling after the flip/rotate fix if markers are not updated together.
- **Remediation:** recompute markers from IOP composed with the active flip/rotation; test with flipped/rotated views.

### B-11 — Full-slab AvgIP wrong (GEO-04) — MEDIUM — blocking MPR use
- **Files:** `apps/viewer/src/lib/volume.ts` / `apps/viewer/src/lib/mpr.ts` (`planeExtentMm`).
- **Actual:** full-slab AvgIP reads 2.3 HU instead of documented −40.5 HU; `planeExtentMm` is (n−1)·spacing, clamping max slab to 23 mm and dropping the z=−12 edge slice.
- **Impact:** wrong projection values in MPR — a quantitative error in a quantitative tool.
- **Remediation:** define slab extent as n·spacing (include the edge slice); re-verify MIP/MinIP/AvgIP against ground truth; add a regression test.

### B-12 — Patient-mode config race leaks staff key images (PID-01) — HIGH — blocking patient mode via config.json
- **Files:** mode resolution + persistence load effect in `apps/viewer/src/App.tsx`; `apps/viewer/src/lib/modes.ts`.
- **Actual:** when patient mode comes only from `config.json` (`viewerMode: "patient"`), the mount-time persistence load runs while mode is still `'web'` (two-step async mode resolution), so staff records load into state and `importFiles` merges them with no mode check. Reproduced in a shared browser context: patient session showed "Key images (1) — Frame 1". Control: `?mode=patient` URL-param launch does NOT leak.
- **Impact:** staff key images (another patient's study data) visible in a Patient Viewer session — a patient-privacy breach.
- **Remediation:** resolve mode synchronously before any persistence load/import (single source of truth, no `'web'` interim state); add a regression test for config-driven patient mode in a shared context; re-run modes-check 25/25.

### B-13 — Conflicting PatientID silently merged (PID-03, PID-04) — HIGH — blocking any import use
- **Actual:** same SOP UID with PatientID `VIARA-ISO-999` vs `VIARA-ISO-001`, and same Study UID with a new series from `VIARA-ISO-999`, both merge silently under the first file's identity — no warning, conflicting identity never shown.
- **Impact:** wrong-patient attribution with no signal — the most dangerous class of finding in this audit.
- **Remediation:** detect PatientID/Study UID conflicts at import; refuse or quarantine the conflicting files with an explicit, visible warning listing both identities; add regression tests; wire `verifyNoMixing` (PID-05/AUD-12) into the production import path.

### B-14 — Settings token shadows launch token (SEC-01, AUD-11) — HIGH — blocking any launched use
- **Files:** `apps/viewer/src/lib/dicomweb.ts` (`resolveDicomWebToken`); settings token `viara.dicomweb.token`.
- **Actual:** token resolution prefers the settings token over the launch token, so a patient launch fails (401) when a staff settings token lingers in the tab — and a broader staff credential is exercised on behalf of a patient session.
- **Impact:** launched sessions break; worse, a patient session can act with a staff credential's scope.
- **Remediation:** launch token takes precedence whenever a launch is active; settings token used only outside launched sessions; clear/expire settings token on launch; add regression tests (mock 401/403 cases).

### B-15 — LRU budget never exercised (PERF-003, AUD-08, PAR-14) — MEDIUM — blocking Gate 7
- **Files:** `apps/viewer/src/lib/cache.ts`; `apps/viewer/src/App.tsx:1063-1080`.
- **Actual:** 512 MB budget exercised to at most 0.4 MB (0.08%) in a browser; eviction never fired; cache count at slice 100 measured 8 images, not the claimed 3 (count is cumulative and path-dependent).
- **Impact:** no evidence the cache protects memory at clinical scale; the "512 MB budget" is an accounting estimate (estimated bytes, not measured), not a demonstrated control.
- **Remediation:** measure real per-image bytes; drive a large-scale load until eviction fires and record it; correct the cache-count reporting (or the claim); Gate 7 cannot cite the budget until then.

### B-16 — No installers / upgrade / rollback (PERF-007, PAR-06) — MEDIUM — blocking any deployed release
- **Actual:** no AppImage/deb/NSIS .exe — only unpacked trees + an nsis.7z intermediate; no upgrade or rollback procedure exists anywhere (docs or code); desktop auto-update is an inert stub.
- **Impact:** no reproducible way to install, upgrade, or roll back the product — Gate 7 cannot pass.
- **Remediation:** produce at least one installer per target OS (or document the supported install path explicitly), write and test upgrade + rollback procedures, wire auto-update or remove the stub and document manual update.

### B-17 — Patient-mode guard gaps (AUD-06, SEC-08) — MEDIUM — blocking patient mode (defence in depth)
- **Files:** `apps/viewer/src/App.tsx` (`handleExportPng`, `handleAddMeasurement`, `handleViewModeChange`, `importFiles`); `apps/viewer/src/lib/modes.ts` (`guardAction`).
- **Actual:** `guardAction` exists and is used in most paths, but the listed call sites have no guard (including a vacuous `canExport(true)`). No bypass exists today — verified by modes-check 25/25 — so this is a hardening gap, not an open hole.
- **Impact:** any future change touching those paths can silently open a patient-mode bypass.
- **Remediation:** add `guardAction` at every listed call site; add a test that attempts each forbidden action in patient mode and asserts refusal.

## 3. Non-blocking HIGH / MEDIUM findings (recorded; must be fixed or explicitly accepted before release)

- **AUD-07** (MEDIUM) — ROI HU rests on a loader-internal `preScale` heuristic; viewport fallback assumes rescaling without checking. Fix or prove with a rescale-matrix test.
- **AUD-09 / PAR-12** (MEDIUM) — multiframe DICOM not handled on local import (frames beyond the first unreachable). Fix or state the limitation in the UI.
- **AUD-10 / PAR-07** (MEDIUM) — transfer-syntax support in the main decode path delegated to the loader, never exercised; explicit-error claim verified for thumbnails only.
- **AUD-16** (LOW, listed for its silence class) — zero-length angle discarded with no notice; several error paths swallow without surfacing.
- **DIC-03** (LOW) — missing IPP / zero PixelSpacing imports with no import-time warning.
- **GEO-05** (LOW) — oblique (45°) IOP orientation labels are an arbitrary dominant-axis tie-break.
- **PERF-004** (MEDIUM) — rapid navigation prefetches transient slices; cache fills with slices never viewed (17→41 images).
- **PERF-006** (MEDIUM) — JS heap grows 30.5→58.3 MB over 10 open/close cycles; leak vs deferred GC unresolved (needs forced-GC measurement).
- **SEC-02** (MEDIUM) — bare credential with no key label/token shape is stored verbatim in the audit log (documented best-effort limit of the redactor).
- **SEC-06** (MEDIUM) — CSP `connect-src` lists loopback test origins only; live gateway origin not listed (deployment-time configuration).
- **PAR-04 / PAR-05** (MEDIUM) — patient `reportView`/`keyImages` are ✅ in the modes matrix but report content is always `null` and no key image can ever reach patient mode (matrix over-claims).
- **PAR-08 / PAR-09** (MEDIUM) — architecture §3 promises beyond the build (3×3/custom layouts, i18n/RTL, keyboard/mouse bindings; hanging-protocol customisation absent).
- **SEC-03** (LOW) — expired launch token in patient mode misreported as "no launch".
- **PERF-008/009/010/011, AUD-12/13/14/15/17/18, DIC-04, PAR-10/11/15/16, SEC-07/09/10/11** — LOW/INFO items in the source docs; fix or accept explicitly. SEC-10 and PAR-16 are recorded-by-design items, not defects.

## 4. What is NOT a blocker (positive confirmations)

- No CRITICAL findings. No live placeholders, mocks, simulations, or hardcoded clinical values in production code (AUD-19).
- Core measurement/geometry/ROI/MPR calculations verified correct against independent ground truth (see §0).
- Patient isolation A1–A12, comparison refusal, launch-token cases, patient-mode guard (URL-param path), audit redaction for labelled/JWT/Bearer secrets, DICOMweb mock checks F1–F13, 30 s timeout, WADO frame exact — all verified passing.
- Out-of-scope items (AI, PET SUV, mammography, STOW, desktop-only claims) are correctly absent, not over-claimed (PAR-13, AUD-20).

## 5. Remediation order (recommended)

1. **B-13, B-12, B-14** — patient-identity and credential-scope defects first (safety/privacy).
2. **B-03, B-06, B-07, B-02** — import integrity (dedupe, validation, merge).
3. **B-08, B-09, B-10, B-11** — display transforms + MPR correctness.
4. **B-01** — token renewal (or documented hard cap) — decision required (see §2, B-01).
5. **B-04, B-17** — desktop IPC/sandbox + guard gaps.
6. **B-05** — automated mount gate in the build.
7. **B-15, B-16, PERF-002, PERF-005** — Gate 7 evidence (cache at scale, installers, upgrade/rollback, honest timing).

After remediation, every affected check must be re-run (Vitest, headless C/D/E/F/modes, validators, plus the auditors' own scripts) and the findings re-verified by an independent re-audit — a developer's "fixed" is not evidence. **Do not approve release while any of B-01–B-17 remains unresolved.**

## 6. Remediation (2026-12-01 — appended by the remediation coordinator; baseline §§0–5 above are unchanged)

**Result: 16 of 17 FIXED, 1 REMAINING (B-16 Windows/macOS installer).** Final dist: bundle `dist/assets/index-Cp9uXTJm.js`, md5 `c86e028e75fbd934d406ca61f44505c1` (deterministic rebuild reproduced the identical hash). **Note:** a parallel worker rebuilt the tree's dist at 09:16:37 to bundle `index-Cn6RKqtI.js` (md5 `eea5e74fda9679108f97635c874da69c`, phase-2 App.tsx change, not reviewed here) — spot-verified by the coordinator (mount gate PASS, remediation 26/26, flip-rotate 35/35) but the full regression below ran on Cp9uXTJm; see `REMEDIATION_EVIDENCE.md` §0 note. Final regression on the exact dist: Vitest **526/526** (was 456/456), `tsc -b` clean, geometry **47/47**, volume **36/36**, large-series **15/15**, comparison **10/10**, headless C **33/33**, D **19/19**, E **34/34**, F **37/37**, modes **25/25**, remediation check **26/26** (`tests/headless/remediation-check.mjs`), flip-rotate pixel-diff **35/35**, cache-eviction **7/7**. Full before/after numbers, commands, and the regression table: `REMEDIATION_EVIDENCE.md` (same directory). **Release is still NOT approved** — this section is the developer's fix record, not a re-audit; an independent re-audit must re-verify every item below.

| Root cause | Status | Evidence (all 2026-12-01, final dist unless noted) |
|---|---|---|
| B-01 Token renewal | **FIXED** | `startLaunchRenewalLoop` (`lib/launch.ts`) + App wiring: 8 min timer, new token + expiry stored, failure banner, 401 → relaunch; no renewal in patient mode (contract ties renewal to a parent staff session; patient shell shows the 600 s limit instead). Mock-verified: clock fast-forward fires renewal, stored token becomes `mock-renewed-token` (remediation R6). |
| B-02 Replace-on-import | **FIXED** | `mergeStudies` merges scope-filtered imports, keeps current slots/selection; C-check 33/33 (incl. new B-02 merge check), remediation R2. One-off flake (1 occurrence, not reproduced in 3 reruns — see evidence doc). |
| B-03 Duplicate SOP | **FIXED** | `checkImportBatch` dedupes by SOP UID per study/series; duplicate warned visibly ("Skipped 1 duplicate file…") + audited; `groupIntoStudies` dedupe backstop. Remediation R1. |
| B-04 Desktop IPC/sandbox | **FIXED** | `sandbox: true` + `dicomPathValidation.ts` (extension + DICM magic + 1 GiB cap, no symlinks/dotfiles, dialog allow-list). IPC validation **13/13**, desktop smoke + mount PASS on the final dist; all 4 abuse probes REJECTED. |
| B-05 Mount gate | **FIXED** | `scripts/mount-gate.mjs` + `npm run build:verified` (build → serve → mount → **first-interaction smoke**: phantom import, frame 1→3, prefetch settle → fail on any page error). Negative-tested: corrupted dist (bare `PREFETCH_SETTLE_MS`) mounts but gate exits 1 with the exact ReferenceError. |
| B-06/B-07 Corrupt/empty files | **FIXED** | `validateDicomIntegrity` in `parseDicomFile` (no/zero-length PixelData, offset past EOF, declared length past EOF, payload shorter than rows×cols×frames×samples×bytes; encapsulated only offset-checked) + `renderThumbnail` bounds-check. Fixtures in `datasets/synthetic-corrupt-phantom/`. Remediation R4: refused with explicit errors, never listed as studies. |
| B-08/B-09 Flip/rotate no-ops | **FIXED** | Rotate via `setViewPresentation` (normalised [0,360)); flips via single-field `setCamera` (setViewPresentation forwards the desired boolean to `flip()`, which treats truthy as a toggle — passing `false` to turn a flip OFF was a no-op). Flip-rotate check: Flip H 533 px changed / toggle restores 0 px diff; Rotate ±90° 987 px; all toggles restore baseline exactly. |
| B-10 Orientation markers | **FIXED** | `orientationMarkersForDisplay(iop, displayTransform)` — flips first, then clockwise rotation. Markers verified per transform (Flip H A/P/L/R, Flip V P/A/R/L, Rotate +90° R/L/P/A, Rotate 180° P/A/L/R, Flip V + Rotate −90° L/R/P/A); rotation-direction assumption verified: +90° is clockwise on screen. |
| B-11 AvgIP slab off-by-one | **FIXED** | `planeExtentMm` is now n·spacing. Full-slab AvgIP at centre **−40.5 HU** (24 planes, slab −12…+12 mm), MIP 100, MinIP −1024 — verified in the UI (flip-rotate B-11) and in `mpr.test.ts`. |
| B-12 Config patient-mode leak | **FIXED** | Mode resolved synchronously before any persistence load (`modeResolved` gate + re-check after load); persisted-record merge skipped in patient mode / before resolution. Remediation R7: config-driven patient mode loads the launched study (5 frames) and shows **no** staff measurement or key image (control leg proves the seed is valid in web mode). |
| B-13 Conflicting PatientID | **FIXED** | `checkImportBatch` quarantines conflicts with both PatientIDs + UIDs named; `verifyNoMixing` wired into the production import path (refuses the whole import, keeps previous studies). Remediation R3: conflict file refused, study count unchanged. |
| B-14 Token shadowing | **FIXED** | Resolution order explicit: launch → settings (`dicomweb.ts`); precedence only — the stored settings token is NOT silently cleared on launch (destructive to a user setting). **New defect found during remediation (not in the audit):** the patient auto-fetch sent NO Authorization header at all (`resolveDicomWebToken` had no production call site; `fetchStudyFiles` passed `undefined` through). Fixed in `launchFetch.ts` (explicit > launch > settings) + 3 unit tests; remediation R7 loads the study against the auth-enforcing scoped mock. |
| B-15 LRU budget | **FIXED** | Real per-image bytes (`decodedImageBytes`, prefetch records `getPixelData().byteLength`); count labelled "(tracked this session)"; eviction driven in the browser: 260-slice 1024×1024 series (520 MB decoded) — eviction at slice 258, plateau exactly **512.0 MB / 256 images**, viewport still renders (`cache-eviction-check.mjs` 7/7, final dist). Unit tests prove eviction at small budget + 512 MB clinical-size loads. |
| B-16 Installers/upgrade/rollback | **PARTIAL / REMAINING** | **Linux DONE:** AppImage `VIARA Desktop Workstation-0.1.0.AppImage` (123 MB) built from the final dist; runs directly in this VM (`--appimage-extract-and-run`, `TMPDIR=~/tmp`) and passes the desktop smoke test; upgrade/rollback tested (0.1.0→0.1.1→0.1.0, preferences preserved) in `docs/delivery/upgrade-rollback.md` §1; web-container upgrade/rollback written in `deployment/README.md` (Docker-host steps NOT_VERIFIED — no Docker in this VM). **Windows/macOS installer REMAINING:** `dist:win-installer` fails at makensis (Wine has no 32-bit support; `wine32:i386` uninstallable — VM `libzstd1` is a custom `+hatch2` build). The `viara-desktop-0.1.0-x64.nsis.7z` payload is NOT a tested installer. Needs a Windows/macOS machine. |
| B-17 Guard gaps | **FIXED** | `guardAction` added at `handleExportPng`, `handleAddMeasurement`, `handleViewModeChange`, `importFiles` (with the single trusted `internalPatientFetch` exception for the launched study arriving over DICOMweb). Remediation R9 + modes M-b: the patient "Measure" attempt button shows the visible refusal and creates no measurement; no PNG export in the patient shell. |
| PERF-002 Entry timing | **FIXED** | `firstPaintMs` is the pre-JS shell paint (navigation-relative); `timeToFirstPaintMs` omitted when the paint predates module init — never negative. Unit tests with faked paint entries. Old 92–144 ms / 547–672 ms numbers must not be cited (see evidence doc). |
| PERF-005/SEC-07 Entrypoint escaping | **FIXED** | `json_string_escape()` (JSON layer then sed layer, controls stripped) for `VIEWER_DICOMWEB_BASE_URL` + `VIEWER_MODE`; `sed_escape()` (sed layer only) for the allow-list fragment. Verified end-to-end with a hostile URL (quote, newline, tab, backslashes, pipe, ampersand): valid JSON, exact round-trip, injection stays inside the string value. |
| AUD-13 JWT exp precedence | **FIXED** | JWT `exp` claim takes precedence over URL/fragment `exp`/`iat`; URL `exp` only for non-JWT tokens, then `iat + maxAge`. Tests rewritten/added. |
| AUD-14 Audit mode field | **FIXED** | Structured `mode` field on `AuditEvent`; old `[mode:<mode>]` detail prefix retired; `filterAuditEventsByMode` added. |
| AUD-15 PNG footer clipping | **FIXED** | Footer canvas widened to the longest metadata line (scratch-context measure, +20 px). F-check PNG now **615×184** (was 64×184); remediation R5 PNG **615×376** for the 256 px phantom. |
| SEC-03 Expired token (patient) | **FIXED** | Patient launch with an expired token now reports `token-expired` with a bilingual expired-link message instead of generic `no-launch`. Remediation R8. |
| PERF-010 Out-of-scope banner count | **FIXED** | Generic header "Some files could not be imported:" — no misleading count (one entry can be a per-group "Skipped N out-of-scope studies…" bullet). |
| PERF-011 dcmjs VR warning | **FIXED** | Scoped `console.error` filter (`lib/suppressKnownWarnings.ts`, imported FIRST in `main.tsx` — dcmjs binds `console.error` at import time); suppresses only the exact `Invalid vr type ox - using OW` triple, counted on `window.__viaraSuppressedVrWarnings`. Cache-eviction run on the final dist: **0** such warnings in the console (was ~55). |
| AUD-07 Rescale heuristic | **NOT TOUCHED** (by design) | Needs a design decision — listed as a recommendation, not silently changed. |
| SEC-10 / PAR-16 / G3-10 | **NOT TOUCHED** (by design) | Marked "by design" in the audit. |
