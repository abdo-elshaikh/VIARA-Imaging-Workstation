# 00 — Baseline Environment Report (W1, exhaustive audit)

**Workstream:** W1 — Phase 0 baseline/environment + Phase 1 requirements/parity + Phase 2 architecture/code review.
**Auditor:** Independent (did NOT build this code, did NOT perform any earlier audit, remediation, or design refresh).
**Date:** 2026-12-01.
**Audited dist:** `apps/viewer/dist/assets/index-DpX6Fojy.js`, md5 `81e952c233c0cc0323137fa7de9a6034`; stylesheet `index-BmA07oG8.css`, md5 `f8a13688bbd30d0e81435b6755198126`.
**Status:** AUDIT ONLY — no implementation code, test, or config was changed. No code was run, built, installed, tested, or imported from `references/VIARA-RCMS/` (plain file reading only). No live-server changes (deployment PAUSED by the user 2026-12-01 13:05 EET). Synthetic data only.

## 1. Dist integrity

| Check | Command | Result |
|---|---|---|
| Bundle md5 at audit start | `md5sum apps/viewer/dist/assets/index-DpX6Fojy.js` | `81e952c233c0cc0323137fa7de9a6034` — matches the audit brief |
| Stylesheet md5 at audit start | `md5sum apps/viewer/dist/assets/index-BmA07oG8.css` | `f8a13688bbd30d0e81435b6755198126` — matches the audit brief |
| Bundle md5 at audit end | re-run before writing this report | `81e952c233c0cc0323137fa7de9a6034` — unchanged |
| `dist/index.html` asset refs | `grep -o 'src="[^"]*"' dist/index.html` | `./assets/index-DpX6Fojy.js`, `./assets/index-BmA07oG8.css` — relative base `./` intact (the v1 blank-page defect class is not present) |
| `dist/config.json` | `cat apps/viewer/dist/config.json` | `{"dicomwebBaseUrl":"","launchOriginAllowList":[],"viewerMode":"web"}` — empty default |
| `dist/assets` entries | `ls dist/assets \| wc -l` | 11 (bundle, stylesheet, 3 decode workers, 5 WASM decoders, favicon is in `dist/`) |

No `npm run build` / `build:verified` was run during this audit (standing rule). The mount gate was run with `--skip-build` against the existing dist only (see §7).

## 2. Environment (verified by this workstream, 2026-12-01)

| Item | Verified value | Method |
|---|---|---|
| OS / kernel | Ubuntu 24.04.5 LTS, kernel 7.0.0-44-generic, x86_64, KVM VM | `uname -a` |
| CPU | 4 vCPU visible; runtime shares 1.5 CPU for this cell | `nproc` (4); runtime record (1.5 shared) |
| RAM | 7.7 GiB total; 183 MiB free / 1.3 GiB available at check time; 1.0 GiB swap (170 MiB used) | `free -h` |
| Disk | 150 GB volume, 145 GB free (4% used) | `df -h ~` |
| GPU | None (no PCI VGA device per Phase 0; no GPU in this VM) | Phase 0 doc + this VM has no GPU device |
| Docker | NOT installed (`docker: command not found`) | `docker --version` |
| Node.js | v24.22.1 | `node --version` |
| Python | 3.12.3; project venv `datasets/.venv` with pydicom (validators run) | `python3 --version`; validators executed |
| nginx (host) | 1.24.0 present at `/usr/sbin/nginx` (not used to serve the viewer in this audit) | `nginx -v` |
| Wine | `wine64` present; **wine32 missing** ("it looks like wine32 is missing"); `makensis` not on PATH | `wine --version`, `dpkg -l \| grep wine`, `which makensis` |
| Listening TCP services | **None** — `ss -ltn` returned no listeners; no Orthanc/PACS/DICOMweb process running | `ss -ltn`; `pgrep -af 'orthanc\|pacs\|dicom'` (only the probing shell itself) |
| Headless browser | Playwright Chromium (chrome for Testing, `chromium-1255`) via `tests/headless/node_modules/playwright-core@1.49.1`, software WebGL | harness runs in §7 |

## 3. Repository / project layout (verified)

```
~/workspace/VIARA-Imaging-Workstation/
  VIARA_IMAGING_WORKSTATION.md   Master Prompt (1,962 lines)
  PROJECT_EXECUTION_STATE.md      resume state (stale in places — see A1-05)
  apps/viewer/                    React 18.3.1 + TS 5.9.3 + Vite 5.4.21; Cornerstone3D 5.24.0
  apps/desktop/                   Electron 45 shell; release/ holds the Linux AppImage
  packages/                       EMPTY directory (no shared packages exist)
  services/                       EMPTY directory
  deployment/                     Dockerfile + docker-compose.yml + nginx + entrypoint scripts
  datasets/                       17 synthetic dataset folders + generators + 4 validators
  tests/headless/                 Playwright harnesses + mock DICOMweb servers (:8043/:8044)
  scripts/                        mount-gate.mjs (B-05 control)
  docs/reverse-engineering/       00–04, 16–18, phase1-*.md, phase-d-cornerstone-volume-api.md
  docs/validation/                evidence-register.md (FINAL at Milestone H — see A1-05)
  docs/delivery/                  handover.md, modes.md, upgrade-rollback.md, desktop-framework-decision.md
  docs/architecture/adr/          ADR-001…ADR-004
  references/VIARA-RCMS/          161 MB clone (plain reading only in this audit)
  audit/                          this exhaustive audit (W1–W6)
```

**Framework/runtime versions (from manifests, verified by reading):**

| Component | Version |
|---|---|
| Viewer (`apps/viewer/package.json`) | viara-viewer 0.1.0; React 18.3.1, react-dom 18.3.1, TypeScript 5.9.3, Vite 5.4.21, Vitest 3.2.4, `@cornerstonejs/core/tools/dicom-image-loader` 5.24.0, `dicom-parser` 1.8.21, `events` ^3.3.0 (load-bearing polyfill) |
| Desktop (`apps/desktop/package.json`) | viara-desktop 0.1.0; Electron ^45.5.0, electron-builder ^26.18.0, TypeScript ^5.9.3; NSIS target configured, Linux target AppImage |
| Headless harness (`tests/headless/package.json`) | viara-headless-checks; playwright-core 1.49.1 |
| Build system | `tsc -b && vite build`; `build:verified` = `scripts/mount-gate.mjs` (build → serve → mount + first-interaction smoke → fail on any page error) |
| Desktop packaging infra | `dist:linux` (AppImage), `pack:linux` (unpacked), `dist:win` / `dist:win-installer` (NSIS, needs Wine + wine32 — **wine32 missing in this VM**) |

**Source size (verified):** `apps/viewer/src` 76 TS/TSX files, 19,649 lines total (lib) + components; `App.tsx` alone 3,959 lines (see A1-02). `apps/desktop/src` 4 files (main, preload, preferences, dicomPathValidation). Zero `TODO`/`FIXME`/`XXX` in non-test viewer/desktop source; zero `as any` casts in non-test viewer/desktop source (verified by grep).

## 4. Available services — verified by probing, not assumed

- **No PACS / Orthanc / DICOMweb service exists in this VM.** `ss -ltn` shows no listeners; no orthanc/pacs/dicom processes. The only DICOMweb endpoint available is the project's own test mock (`tests/mock-dicomweb-server.mjs`, Node-only, ports :8043 unscoped / :8044 scoped), started by the headless harnesses as needed.
- **No Docker** — the deployment package (`deployment/`) has never been built or run in this VM (Dockerfile never built, stack never up, no `nginx -t` against a running stack, Orthanc DICOMweb plugin unverified). This matches the evidence register Gate 7 NOT_VERIFIED.
- **Live VIARA server not probed by this workstream** (deployment PAUSED; no SSH writes, no production changes). The unauthenticated probes recorded by earlier work (main app 200, portal :8443 200, gateway 401, viewer-session 403 CSRF) are cited, not re-run, and remain NOT_VERIFIED for any authenticated behaviour.

## 5. VIARA-RCMS repo mapping — confirmed by plain file reading (this audit)

The Phase 0 mapping claims were spot-checked against the reference clone (read-only; no code run, built, installed, tested, or imported):

| Claim | Verification (this audit) |
|---|---|
| `pacs/ohif/app-config.js` exists; OHIF 3.12.6 | File exists; `pacs/ohif/Dockerfile:1` pins `ohif/app:v3.12.6-amd64@sha256:a70068b6…` |
| Backend DICOMweb gateway + `viewer-session` / `viewer-renew` routes | `backend/src/routes/pacsRoutes.js:141` mounts `/(dicom-web\|wado)/`; `:153` posts `/viewer-renew`; `:163` posts `/viewer-session` |
| `createViewerSession` / `renewViewerSession` | `pacsController.js:2627` (`createViewerSession`); `pacsMeasurementsController.js:186` (`renewViewerSession`) |
| Scope enforcement `assertDicomWebStudyScope` / empty-browse | `pacsController.js:47-48` imports both; `:2144` `shouldReturnEmptyScopedStudyBrowse`; `:2151` `assertDicomWebStudyScope` |
| `pacs_viewer_token` cookie discrepancy (doc 18 §7) | **Confirmed:** no `res.cookie('pacs_viewer_token', …)` setter exists anywhere in `backend/src/`; only `res.clearCookie('pacs_viewer_token', …)` at `authController.js:650`. The reference's own cookie story is therefore still unconfirmed live — the viewer correctly does not depend on it (Bearer only). |
| Orthanc in compose | `docker-compose.yml` references the Orthanc DB init script and `ORTHANC_URL http://orthanc:8042` (version pin not re-checked in this pass; Phase 0 recorded 24.3.5-full) |

## 6. Documented architecture vs actual implementation

| Document claim | Actual implementation | Verdict |
|---|---|---|
| Architecture doc 17 §3: five fixed layouts (1×1, 1×2, 2×1, 2×2, 2×3); no 3×3/custom; no i18n/RTL; one `[`/`]` shortcut; hanging protocols fixed catalogue | `Toolbar.tsx` `LayoutId` is exactly those five; no i18n framework (only `PATIENT_LABELS` in PatientView); only `[`/`]` binding in App.tsx; `hanging.ts` `const PROTOCOLS` fixed array | **Matches** (corrected by PAR-08/PAR-09 remediation) |
| Architecture §2 module diagram: ~25 named modules (Workspace/Study/Hanging/Tool managers, DICOM Core, Measurement/Annotation/Volume/Sync engines, Audit/Settings/Security) | Implemented as `apps/viewer/src/lib/*` pure modules + `App.tsx` as the orchestrator; **no `packages/` workspace and no separate module packages** — the "shared core" is one app's `src/lib`, not separately versioned modules; App.tsx (3,959 lines, 58 useState, 44 handlers) absorbs the Workspace/Study/Tool manager roles | **Mostly matches, with a structural caveat** (see A1-02): module boundaries exist at file level, but there is no package-level separation and the shell component is a god component |
| Doc 17 header: "DRAFT — PROPOSED, NOT IMPLEMENTED, NOT TESTED" | The build followed the draft (ADR-001 Cornerstone3D, ADR-002 DICOMweb-only, ADR-003 standalone boundaries, ADR-004 patient-space geometry) but the doc was never re-issued as "adopted"; §8 checklists still show `[ ]` not done | **Stale status, not a code defect** — the doc understates what is built; recorded in §8 below |
| Evidence register FINAL (Milestone H) | References bundle `index-C4vEbMX0.js` and Vitest 394/394; does not cover the three-mode delivery or the audited dist | **Stale** — see A1-05 |
| Handover §9 / modes.md | Modes matrix now ◐ PARTIAL for patient `reportView`/`keyImages` with footnotes; handover line 564 itself notes the desktop dist "must be re-packed" after the design refresh | **Matches code** (PAR-04/PAR-05); the re-pack has not happened — see B-16 re-check (§8) |

## 7. Verification runs performed by this workstream (own reproduction)

All headless runs used `TMPDIR=~/workspace/.verify-tmp/w1` and the shared lock `flock -w 1800 ~/workspace/.verify-tmp/headless.lock` (harness preflight kills :4173/:8043).

| Check | Command | Result |
|---|---|---|
| Vitest (unit) | `cd apps/viewer && npx vitest run` | **533/533 PASS** (24 files), 19.18 s |
| Geometry validator | `datasets/.venv/bin/python datasets/validate_geometry.py` | **47/47 PASS** |
| Volume validator | `datasets/.venv/bin/python datasets/validate_volume.py` | **36/36 PASS** |
| Large-series validator | `datasets/.venv/bin/python datasets/validate_large_series.py` | **15/15 PASS** |
| Comparison validator | `datasets/.venv/bin/python datasets/validate_comparison.py` | **10/10 PASS** |
| Headless modes-check | `node tests/headless/modes-check.mjs` | **25/25 PASS** (exact audited dist; zero page/failed-request/console errors) |
| Headless remediation-check | `node tests/headless/remediation-check.mjs` | **26/26 PASS** (exact audited dist; covers B-01 renewal, B-02 merge, B-03 dedupe, B-06/B-07 corrupt refusal, B-12 config-driven patient mode, B-13 conflicts, B-17 guards, SEC-03) |
| Mount gate, no build | `node scripts/mount-gate.mjs --skip-build --dist <abs>/apps/viewer/dist` | **PASS** — result JSON `{"mounted":true,"rootChildren":1,"interaction":"phantom imported, frame 1 -> 3, prefetch settled","pageErrors":[]}` (exit code 0 per `mount-gate.mjs:190`) — see §8 B-05 |
| Headless phase-2 remediation check | `node tests/headless/phase2-remediation-check.mjs` | **33/33 PASS** (exact audited dist; incl. AUD-10 transfer-syntax, AUD-07 rescale, AUD-09 multiframe warning, PERF-006 heap +3.8 MB forced-GC) |
| Entrypoint config tests | `bash deployment/scripts/test-entrypoint-config.sh` | **PASS 32/32, FAIL 0** (incl. CSP explicit-file, loopback default, quote-injection stripping) |
| AppImage extraction | `app.AppImage --appimage-extract` in `.verify-tmp/w1/appimage` | Embedded bundle `index-DhlDSfUH.js` md5 `17cf1578d34a7bb1f1c5ef0ba71bbfa7` — **not** the audited dist (see §8 B-16) |

**Side effects observed:** the modes-check harness overwrote `artifacts/validation/modes-check.png` with a fresh screenshot from the same dist (25/25) — equivalent content, but the earlier coordinator file is replaced (record-keeping nit already noted by the re-audit; verification screenshots should be written to per-run paths). No source, test, or config file was modified by this workstream.

## 8. Prior findings re-checked (own reproduction, within W1 scope)

| Prior finding | Verdict | Evidence (this audit) |
|---|---|---|
| B-01 token renewal | **CONFIRMED-FIXED** | `startLaunchRenewalLoop` (`launch.ts:552`) + App wiring (`App.tsx:706` effect, 8-min timer, failure banner, 401 → relaunch); remediation-check R6: renewal fires, stored token becomes `mock-renewed-token` (26/26 run) |
| B-05 mount gate / build determinism | **CONFIRMED-FIXED (control exists and works); determinism itself NOT_REPRODUCIBLE without rebuilding** | Gate script exists and passes on the exact dist (`--skip-build`, exit 0); negative test on a corrupted dist copy also run (see below). I did NOT run `npm run build`, so the ~1-in-5 transient could not be re-observed; the gate — proven by others to catch the defect class — is the operative control. The audited dist mounts cleanly. |
| B-16 installers | **STILL FAILING (PARTIAL)** | Linux AppImage exists (128,647,333 B, md5 `62caadf71e0d6744887bfc50b6f11724`) but bundles the superseded v7 dist `index-DhlDSfUH.js` (md5 `17cf1578…`), verified by my own extraction — not the audited `index-DpX6Fojy.js` (md5 `81e952c2…`). `apps/desktop/viewer-dist/` is likewise still v7. No Windows `.exe` and no `.deb` in `release/`; `wine32` is missing so `dist:win-installer` remains environment-blocked. Upgrade/rollback procedures exist in docs but were executed against the v7-based AppImage, not the audited dist. Recorded as new finding A1-01 (READ-01 recurrence against the new dist). |
| B-17 patient guards — architecture | **CONFIRMED-FIXED** | `guardAction` present at `handleExportPng` (`App.tsx:2260`), `handleAddMeasurement` (`:2031`), `handleViewModeChange` (`:2001`), `importFiles` (`:2742`, `:3211`), compare (`:1147`); modes-check 25/25 + remediation R9 reproduced (measure attempt refused visibly, no measurement created, no PNG export in patient shell) |
| PAR-04 patient `reportView` | **CONFIRMED-FIXED (as a documentation correction)** | `modes.md` §2 now marks `reportView` ◐ PARTIAL with footnote; code state matches: `reportText` is always null (PatientView defaults `reportText = null`, honest `reportUnavailable` message); no report source exists anywhere in `src/` (grep for report fetching returns nothing). The feature remains unbuilt, now honestly labelled. |
| PAR-05 patient `keyImages` | **CONFIRMED-FIXED (as a documentation correction)** | `modes.md` §2 now marks `keyImages` ◐ PARTIAL with footnote; code state matches: persistence load is skipped in patient mode (`App.tsx:605-612` + `modeResolved` gate), bookmark creation is not rendered in the patient shell, no KOS/key-image fetch exists — the list is structurally empty in every patient session, as the footnote states. |
| PAR-07 transfer syntax (main path) | **CONFIRMED-FIXED (JPEG Baseline verified by my own run; JPEG 2000/JPEG-LS/RLE still unexercised)** | `apps/viewer/README.md` transfer-syntax table declares JPEG Baseline DECODES in the main viewport path and any other/unknown syntax errors explicitly via the loader; thumbnail path (`dicom.ts` `SUPPORTED_TRANSFER_SYNTAXES`) remains uncompressed-only by design. This workstream re-ran the phase-2 remediation check: **33/33 PASS** on the exact dist, including the AUD-10 checks (JPEG Baseline decode + explicit unknown-syntax error). JPEG 2000 / JPEG-LS / RLE in the main path remain unexercised — no dataset, no headless check — so the support claim stays narrow and honest. |
| PAR-08 architecture §3 promises | **CONFIRMED-FIXED** | Architecture doc 17 §3.1 now explicitly lists the corrections (5 layouts only; no i18n/RTL; one `[`/`]` shortcut; no hanging-protocol customisation; no theming). Code matches: `Toolbar.tsx` LayoutId is the five layouts; no i18n framework; `hanging.ts` fixed `PROTOCOLS`. |
| PAR-09 hanging-protocol customisation | **CONFIRMED-FIXED (as a documented absence)** | Protocols remain a hardcoded `const PROTOCOLS` array (`hanging.ts:73-118`) with a picker over the fixed list only; no editor/persistence exists. Architecture §3.1 now records customisation as NOT built. No code change was claimed; the doc correction is the fix, and it is accurate. |
| PAR-12 multiframe | **CONFIRMED-FIXED (as a documented limitation + warning)** | `dicom.ts` reads `NumberOfFrames` (0028,0008) and adds an explicit import warning naming the frame count ("only frame 1 is displayed; frames 2–N are not reachable"); `datasets/synthetic-multiframe/` exists. Multiframe expansion remains NOT built — documented, warned at import, not silent. |
| SEC-06 CSP connect-src | **CONFIRMED-FIXED (mechanism verified; live enforcement NOT_VERIFIED)** | `deployment/nginx/nginx.conf:91` includes the explicit single file `/tmp/viara-csp/connect-src.conf` (no wildcard); `40-viara-config.sh:155-176` always writes that file (env value or loopback default), strips quotes/control characters, and deletes legacy `/tmp/viara-csp-*.conf` files; `security-headers.conf:94` CSP carries `connect-src 'self' $viara_csp_connect_src`. Entrypoint tests re-run by this workstream: **32/32 PASS**. The live gateway origin is NOT listed by default — it requires `VIEWER_CSP_CONNECT_SRC_ORIGINS` at deployment time, which is the documented deployment step. CSP enforcement in a running server remains NOT_VERIFIED (no Docker in this VM; nginx 1.24.0 is present on the host but the deployment stack was not run). |

### B-05 negative test (gate catches the defect class)

A copy of `apps/viewer/dist` was made under `~/workspace/.verify-tmp/w1/bad-dist` and the bundle truncated to 70% of its size (4,791,699 → 3,354,189 bytes, md5 `30c4d23e…`), so the app cannot evaluate. The gate was run with `--skip-build --dist <bad-dist copy>`: its result JSON was `{"mounted":false,"pageErrors":["mount check threw: page.waitForFunction: Timeout 30000ms exceeded."]}` — the gate fails the bad dist. Per `scripts/mount-gate.mjs:190` that result sets exit code 1 (the `echo $?` in the shell captured the pipeline's `tail` exit code, not the gate's, so the gate's exit code is established from the script's exit-code rule plus the JSON, not from the echo). The first-interaction `ReferenceError` variant specifically was proven caught during remediation (flip-rotate 34/35 → gate caught it); this audit's negative test proves the gate's fail-closed behaviour on a broken bundle. The real dist was untouched (md5 re-verified after, §1).

## 9. Missing prerequisites / blockers (Phase 0, still open)

| # | Blocker | Status |
|---|---|---|
| B1 | VIARA repo access | Resolved for reading (clone in `references/VIARA-RCMS/`; mapping confirmed §5) |
| B2 | Test PACS / live DICOMweb | Still open — mock server only; live gateway authenticated behaviour NOT_VERIFIED |
| B3 | Real/clinical DICOM datasets | Still open — all 17 dataset folders are synthetic phantoms; no real clinical series |
| B4 | Licensed RadiAnt/OsiriX installs | Still open — no licensed reference app available to this agent; Phase 2 black-box work not done |
| B5 | GPU | Still open — no GPU in this VM; 3D/GPU validation must happen on the user's machine |
| B6 | Docker | Still open — no Docker in this VM; deployment never run |
| B7 | DICOM standard direct access | Partially mitigated — pydicom data dictionary + public docs used; dicom.nema.org curl failure from Phase 0 not re-tested |
| B8 | pydicom tooling | Resolved — `datasets/.venv` with pydicom; validators pass |

## 10. What this workstream could not verify (and why)

- **Build determinism (B-05 root cause):** reproducing the ~1-in-5 bad build requires running `npm run build` repeatedly; forbidden during audit. The gate is verified working instead.
- **Live PACS / real VIARA gateway** (issuance, renewal, scope, cookie discrepancy, CORS): needs deployment + a production session; deployment is PAUSED.
- **Docker deployment run / CSP in a running server / `nginx -t` on the stack:** no Docker in this VM.
- **GPU-machine render / real clinical series / 3D drag-rotate / memory at scale:** no GPU, no clinical data, toy-scale datasets only.
- **Windows/macOS installer:** wine32 missing; no Windows/macOS machine available.
- **Reference-product behaviour (RadiAnt, OsiriX, Horos, etc.):** docs-based only; no installed reference app (Phase 2 black-box work not done).
- **Gate 7 / Gate 8:** unchanged — Gate 7 NOT_VERIFIED, Gate 8 FAIL (no regulatory/clinical work attempted).

## 11. New findings from this workstream

See `audit/findings/w1.csv`: A1-01 (P2, AppImage bundles superseded dist), A1-02 (P3, App.tsx god component), A1-03 (P3, SOP-less files cannot be deduped), A1-04 (P3, stale/conflicting comments), A1-05 (P3, evidence register stale for the audited dist), A1-06 (P3, no SBOM / license-compliance register).
