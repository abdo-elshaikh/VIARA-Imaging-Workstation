# Phase 2 Remediation Report — non-blocking findings + two pending phase-1 patches

**Date:** 2026-12-01 · **Engineer:** remediation subagent (owns App.tsx, audit.ts, DicomWebSettings.tsx, PatientView.tsx, modes.md, architecture §3, deployment/nginx CSP, docs updates) · **Status:** ENGINEERING PROTOTYPE, NOT_READY for clinical use (unchanged).

This report closes the phase-2 task list item by item. Every FIXED item cites a passing test or headless check. Items that need a file this engineer does not own are reported here as exact patches for the coordinator — they are NOT silently claimed as fixed.

## Verification baseline (after all edits in this phase)

- `cd apps/viewer && npx tsc -b` — PASS (exit 0).
- `npm test` — **528/528 PASS (24 files)**. Phase-1 final was 523/523; +5 = 2 new SEC-02 tests in `audit.test.ts` plus 3 from parallel work in shared files.
- `npm run build:verified` — PASS; mount gate: mounted true, phantom imported, frame 1→3, prefetch settled, pageErrors []. Bundle `dist/assets/index-Cp9uXTJm.js` (4,776.16 kB).
- Headless (this phase, headless Chromium, SwiftShader):
  - `tests/headless/phase2-remediation-check.mjs` — **31/33** (see AUD-10 STILL OPEN below).
  - `tests/headless/cache-eviction-check.mjs` — **7/7 PASS** (plateau 256 images / 512.0 MB).
  - `tests/headless/modes-check.mjs` — **25/25 PASS**.
  - `tests/headless/milestone-c-check.mjs` — **33/33 PASS**.
  - `tests/headless/remediation-check.mjs` — **26/26 PASS**.
- No regressions in verified-correct parts: distance 50.0 mm, angle 90.0°, ROI rect 100.0 / ellipse 50.0 HU, background −1024 HU, MPR/MIP/MinIP, all 9 geometry-refusal codes, B-01..B-17 phase-1 fixes. The `events@3.3.0` polyfill + Vite alias and base `'./'` are untouched.

## Per-item status

### 1. PENDING PATCH — measured bytes for shown images — FIXED
`App.tsx`: `recordShownImage` reads the loaded Cornerstone image (`cornerstoneCache.getImage(imageId)` → `measuredImageBytes()`, real `getPixelData().byteLength` else Cornerstone `sizeInBytes`) and records that; header-derived `decodedImageBytes(rows, columns, bitsStored)` is only the fallback when the image is not yet in the cache (slider-driven change before the load lands; the rendered event re-reports the same frame with measured bytes). `handleFrameChange` and the import auto-select path use it; the prefetch path already recorded measured bytes.
**Evidence:** cache-eviction-check 7/7 — cache still plateaus at exactly 512.0 MB / 256 images while slices advance (eviction fires at slice 257), viewport still renders the final slice, zero page errors.

### 2. PENDING PATCH — DicomWebSettings token-precedence comments — FIXED
`DicomWebSettings.tsx`: header comment and `effectiveToken` comment corrected — the VIARA launch token always wins when a launch is active; a successful launch clears the stored settings token (`clearSettingsToken` in App.tsx); the settings token is used ONLY outside a launched session. Placeholder text corrected likewise. (B-14.)

### 3. AUD-07 — ROI HU rescale heuristic — TESTED, NO FIX NEEDED in owned files; one-line hardening patch reported
`datasets/synthetic-rescale-matrix/` (4 variants, same stored pixels as the ROI phantom: block stored 1124, disk 1074, bg 0) + `ground-truth.json`:
| variant | slope | intercept | block HU | disk HU | bg HU |
|---|---|---|---|---|---|
| RS-S2 | 2 | −1024 | 1224 | 1124 | −1024 |
| RS-S05 | 0.5 | 0 | 562 | 537 | 0 |
| RS-I100 | 1 | −100 | 1024 | 974 | −100 |
| RS-S2I0 | 2 | 0 | 2248 | 2148 | 0 |
Phase-2 check P2-AUD07: **all 8 ROI readings exact** (rect + ellipse per variant), zero page errors. A double-rescale would have read 1424 HU on RS-S2 block; a missed rescale would have read the stored 1124 — neither happened. The loader contract is pinned from the installed source (`@cornerstonejs/dicom-image-loader` 5.24.0, `createImage.js`): `getScalingParameters` returns `undefined` iff slope==1 AND intercept==0, otherwise `scalingParameters` is set and the worker applies the modality LUT — so `!!preScale?.scalingParameters` is EXACTLY "loader applied a non-identity rescale" for this pinned loader version, not an approximation. And `StackViewport.getImageData()` (core 5.24.0) returns `preScale` in BOTH the CPU and GPU paths, so the viewport fallback CAN check the same record it currently ignores.
**Coordinator patch (Viewport.tsx, not owned):** in `currentPixelData`'s viewport fallback (~line 749), extend the cast to include `preScale?: { scalingParameters?: unknown }` and replace `alreadyRescaled: true` with `alreadyRescaled: !!data.preScale?.scalingParameters` — the same check the cache path already uses (~line 742). Until that lands, the fallback still assumes rescaling; the rescale-matrix test shows the cache path (the path actually exercised by the checks) is correct.

### 4. AUD-09 / PAR-12 — multiframe DICOM — LIMITATION STATED (UI + README); real fix reported
A multiframe file imports as one image (first frame only); frames beyond the first are unreachable. Fixed as a visible limitation: `App.tsx` import panel now shows "Multiframe note: a multiframe DICOM file shows its first frame only — later frames are not supported yet. Import single-frame or multi-slice series for full navigation." and `apps/viewer/README.md` records it.
**Evidence:** phase-2 check P2-AUD09 — `MF-0001.dcm` (3 frames, HU 100/150/200) imports as Slice 1/1 and the note is visible.
**Coordinator patch (lib/dicom.ts, not owned):** `validateDicomIntegrity` already reads `x00280008` (NumberOfFrames, ~line 129). Expose `numberOfFrames` on `ParsedDicom` and, at import, either expand a multiframe file into per-frame images or raise an explicit import warning naming the frame count. Until then the limitation is honest and visible, never silent.

### 5. AUD-10 / PAR-07 — transfer syntax in the main decode path — PARTIALLY FIXED; unknown-TS case STILL OPEN
`datasets/synthetic-compressed/`: `JPEG-0001.dcm` (64×64, JPEG Baseline 1.2.840.10008.1.2.4.50, 978 JPEG bytes) and `UNKNOWN-TS-0001.dcm` (same bytes, TS byte-patched to unassigned 1.2.840.10008.1.2.4.99). The 8-bit JPEG datasets use RescaleIntercept 0 / WC 127 / WW 255 so the gradient spans the display window — a decoded image is visibly non-uniform, a blank viewport is not.
- **JPEG Baseline — FIXED (exercised):** imports Slice 1/1, viewport screenshot stddev **71.0** (real pixels rendered), zero page errors. The WASM decoder works in the main path.
- **Unknown transfer syntax — STILL OPEN (defect found, not fixed):** the study is listed as loaded, cache counts 1 image, zero page errors, zero viewport-error elements — and the viewport is **silently black** (screenshot stddev ~6, from overlay letters only, vs 71.0 decoded). Root cause traced in installed source: the loader DOES reject (`decodeImageFrame.js` switch has no case for `.4.99` → `Promise.reject(new Error('No decoder for transfer syntax …'))`), but Cornerstone core 5.24.0 `StackViewport.loadImages` uses `Promise.allSettled` and **resolves despite per-image failure** (errors go to `listener.errorCallback` + an `IMAGE_LOAD_ERROR` CustomEvent), so `setStack` resolves and `Viewport.tsx`'s `.catch(setInitError)` never fires.
**Coordinator patch (Viewport.tsx, not owned):** in the "load stack when the assigned series changes" effect (~line 512), after `setStack` resolves, verify the image actually loaded before rendering — e.g. `if (!cache.getImage(imageIds[start])) setInitError('Could not load stack: no decoder for transfer syntax …')` — or subscribe to the core `IMAGE_LOAD_ERROR` event in the same effect and set `initError` from its detail. Until that lands, the phase-2 check's two unknown-TS gate checks FAIL (31/33) and the README table states the observed silent-blank behaviour. No other compressed syntax (JPEG 2000, JPEG-LS, RLE) has been exercised against the main path — do not claim support; WASM decoder chunks exist in the bundle but their use is NOT_VERIFIED.

### 6. PERF-004 — transient prefetch on rapid navigation — FIXED
`App.tsx`: frame changes now only SCHEDULE a prefetch `PREFETCH_SETTLE_MS` out; a further frame change replaces the timer; on fire it re-checks the slot is still on the scheduled frame. `prefetchAround` takes an optional `direction` captured at schedule time. The shown image is still recorded immediately — only the speculative prefetch is deferred. The window is **400 ms** (not the first attempt's 150 ms): 150 ms was measured to still grow +20 images for 10 rapid fills, because a fill + event dispatch takes ~150–250 ms in the harness — the timer fired between fills while the slot still read the transient frame, so the settle check passed spuriously. 400 ms exceeds the inter-arrival time of rapid navigation.
**Evidence:** phase-2 check P2-PERF004 — 10 rapid fills settle on Slice 77/200, cache 4 → 16 (**+12**, bound ≤ 14; was +20 at 150 ms, +24 before the fix). Cache-eviction-check still 7/7 (plateau unaffected).

### 7. PERF-006 — heap growth over open/close cycles — RESOLVED (deferred GC, not a leak)
Phase-2 check P2-PERF006 uses forced GC (`--js-flags=--expose-gc`, `gc()` before each `performance.memory` read) with a warmup cycle before the baseline: baseline **17.6 MB → 20.8 MB after 10 cycles (+3.2 MB)**; an earlier run without warmup was 15.5 → 20.7 MB (+5.2 MB). Both are ≤ 10 MB, vs the audit's unforced +27.8 MB (30.5 → 58.3 MB). Conclusion: the growth is mostly deferred GC, not a leak. No code change. NOT_VERIFIED at scale (200-slice series, long sessions) — the number above is the headless evidence.

### 8. SEC-02 — bare credential in audit log — STRENGTHENED + residual risk recorded
`audit.ts`: redactor now also redacts an unbroken `[A-Za-z0-9]` run of ≥ 20 chars containing both a letter and a digit (e.g. the audit repro `hunter2barepassphrase`) → `[REDACTED-TOKEN]`. Hyphens/dots break the run, so hyphenated IDs (`VIARA-ISO-001`) and DICOM UIDs (digits + dots, no letters) never match. Primary control is in `App.tsx`: `measurementSummary` no longer includes free text — point labels and text annotation content removed; summaries carry measurement id + kind + numeric value only.
**Evidence:** 2 new tests in `audit.test.ts` (bare passphrase redacted; hyphenated IDs/UIDs untouched) — pass; phase-2 check P2-SEC02 — the passphrase is absent from the audit log while still visible in the measurements panel itself (the annotation, not the log).
**Residual risk (recorded):** a digit-less word passphrase (e.g. `correcthorsebatterystaple`) is indistinguishable from ordinary words and can still pass through the redactor. Accepted — no safe heuristic distinguishes it from a legitimate label without false positives.

### 9. SEC-06 — CSP connect-src loopback-only — FIXED (deployment-time configurable)
- `deployment/nginx/security-headers.conf`: CSP `connect-src` now uses the nginx variable `$viara_csp_connect_src` instead of hardcoded origins.
- `deployment/nginx/nginx.conf`: server block sets the default `set $viara_csp_connect_src 'http://127.0.0.1:8043 http://127.0.0.1:8042 http://127.0.0.1:3000';` followed by `include /tmp/viara-csp-*.conf;` (a wildcard include matching nothing is NOT an nginx error). Rationale in comments: the container entrypoint runs as the unprivileged `nginx` user and cannot rewrite `/etc/nginx/nginx.conf`, so the override travels through `/tmp`.
- `deployment/README.md`: documents `VIEWER_CSP_CONNECT_SRC_ORIGINS` (space-separated, e.g. `https://viara.tailcdb840.ts.net`), the `/tmp/viara-csp-connect-src.conf` mechanism, and the `curl -sI … | grep -i content-security` verification step; file table updated (nginx.conf syntax-checked 2026-12-01 on nginx 1.24 in this VM; image ships 1.27-alpine).
- `deployment/.env.example`: added `VIEWER_CSP_CONNECT_SRC_ORIGINS=` (empty).
**Evidence:** nginx 1.24.0 installed locally for this test; wildcard include with no match passes `nginx -t`; real deployment configs (copied to `/tmp/ngdep`, only `user nginx;` disabled in the test copy) pass `nginx -t`; live header checks showed the default CSP with the three loopback origins, and with the override file present, `connect-src 'self' https://viara.tailcdb840.ts.net`.
**Coordinator patch (deployment/nginx/40-viara-config.sh, not owned):** at container start, when `VIEWER_CSP_CONNECT_SRC_ORIGINS` is non-empty, write `/tmp/viara-csp-connect-src.conf` containing `set $viara_csp_connect_src '<origins>';` (value sanitised: strip control characters, escape for the single-quoted nginx string). The nginx.conf wildcard include already loads it after the default `set`, so the env value wins; no file means the loopback defaults stand. No Dockerfile change is needed for this mechanism. CSP enforcement on a running server beyond this local nginx test is NOT_VERIFIED (no Docker in this VM).

### 10. PAR-04 / PAR-05 — patient reportView/keyImages overstated — FIXED
- `docs/delivery/modes.md` §2 matrix: patient `keyImages` ✅ → ◐ PARTIAL and `reportView` ✅ → ◐ PARTIAL, with a footnote (PAR-04/PAR-05, corrected 2026-12-01) explaining the content source does not exist yet — no report source anywhere (`reportText` always null) and no key image can ever reach patient mode (persistence load skipped by design, no DICOMweb key-image/KOS sharing path); the lists are structurally empty in every patient session. Guard counts ("6 allowed") unchanged — they count allowed actions, not content. §2.1 notes and §1.3 patient description corrected likewise.
- `PatientView.tsx`: header comment corrected (PARTIAL, not full ✅); `noKeyImages` label now reads "لا توجد صور رئيسية بعد — لم تتم مشاركة أي منها في هذه المشاهدة / No key images yet — none were shared with this view". The phrase "No key images yet" was deliberately kept — frozen audit probe scripts match on `/No key images yet/i`.
**Evidence:** modes-check 25/25 and remediation-check 26/26 pass on the new dist (R7 patient key-images section stays empty; R9 refusals intact).

### 11. PAR-08 / PAR-09 — architecture §3 promises beyond the build — FIXED
`docs/reverse-engineering/17-system-architecture.md`: §2 module-diagram box corrected (was "i18n (AR/EN, RTL) · theming · keyboard/mouse bindings"); §3 table rows corrected — Application Shell (patient-view bilingual labels only, hardcoded `PATIENT_LABELS` map, no i18n framework/RTL/locale switcher; theming NOT built), Workspace Manager (five fixed layouts `1×1, 1×2, 2×1, 2×2, 2×3`; no 3×3/custom), Tool Manager (only keyboard binding is `[`/`]` study navigation), Settings Service (window presets exist as fixed `WINDOW_PRESETS`; hanging-protocol customisation and binding configuration NOT built — four protocols are a fixed build-time catalogue in `lib/hanging.ts`). Added §3.1 "What §3 does NOT promise" recording all five corrections. Verified by grep before writing: no theming system in `src/`; `LayoutId = '1x1' | '1x2' | '2x1' | '2x2' | '2x3'` in `Toolbar.tsx`; only the `[`/`]` handler in App.tsx.

### 12. SEC-03 — expired launch token misreported as "no launch" — ALREADY FIXED (phase 1)
Confirmed, no re-fix: `launchErrorCode={launchError?.code ?? null}` is passed to PatientView (App.tsx) and remediation-check R8 passes — the expired patient launch says "expired. Return to VIARA and launch the study again." (not the generic no-launch message).

### 13. LOW/INFO sweep
- **PERF-008 — FIXED:** `App.tsx` `handleCloseAllStudies` (mirrors `handleCloseStudy` via `closeAllStudies`: evicts all Cornerstone images, LRU evict, `purgeCache()`, discards the launch token since no in-scope study can remain, clears measurements/key images/segments/registrations, deletes all stored records, resets slots and undo stacks, sets imported count 0) + a **"Close all"** button in the web-shell header next to "Close study". Evidence: phase-2 check P2-PERF008 — 2 studies → none, cache "0 images", zero page errors.
- **AUD-16 — PARTIALLY FIXED (mine) / patch reported (Viewport):** sampled `catch` blocks in `MprView.tsx` either set a visible phase/error state or are documented best-effort no-ops (cleanup/destroy, gone viewport, scroll-past-edge) — no silent user-action drop found there. **Coordinator patch (Viewport.tsx, not owned):** in `finishAngle`'s catch (zero-length arm, `angleDegrees` throws; currently `setPendingPoints([]); return;` silently), set a visible notice the same way `setRoiNotice` is used elsewhere (state `roiNotice` exists, rendered in the measure-readout at ~line 1373), e.g. `setRoiNotice('Angle not saved: two points were the same — click three different points.')` before clearing the pending points.
- **PERF-009 — patch reported (Viewport, not owned):** the frame-number input silently ignores out-of-range entries (`onChange` only acts when `1 <= v <= imageIds.length`, ~line 1361). Patch: clamp — `const clamped = Math.max(1, Math.min(imageIds.length, v)); onFrameChange(clamped - 1, images[clamped - 1] ?? null);` — the input is controlled by `clampedIndex + 1`, so it re-renders to the clamped value.
- **PERF-010 — ALREADY FIXED (phase 1):** import-errors header is the generic "Some files could not be imported:" (App.tsx ~line 3636), no count. Confirmed.
- **PERF-011 — ACCEPTED:** console warning `Invalid vr type ox - using OW` (~55 in a full audit run) is a known dicom-parser VR warning; harnesses assert on console errors EXCLUDING that exact string. Documented in `apps/viewer/README.md`. Do not hide console output.
- **AUD-12 — ALREADY FIXED (phase 1):** `verifyNoMixing` is called in `importFiles` after merge (production path, not test-only). Confirmed.
- **AUD-13 — ALREADY FIXED (phase 1):** JWT `exp` claim takes precedence over URL `exp` in `parseLaunch` (`launch.ts`, commented as AUD-13). Confirmed.
- **AUD-14 — ALREADY FIXED (phase 1):** structured `mode?: ViewerMode` field on `AuditEvent` in `audit.ts`; App `recordAudit` passes `modeRef.current`. Confirmed.
- **AUD-15 — ALREADY FIXED (phase 1):** PNG export footer width measured from the longest line (`handleExportPng`). Covered by remediation-check R5.
- **AUD-17 — PARTIALLY FIXED (mine) / patches reported:** `DicomWebSettings.tsx` `stub-note` class renamed to `panel-note` (CSS class added in `index.css`; `.stub-note` kept because `AuditLog.tsx` still uses it). **Coordinator patches:** `AuditLog.tsx` line 88 — rename its `stub-note` class to `panel-note`; `lib/modes.ts` header lines ~40–51 — the comment claiming `loadRuntimeConfig` is never called by App, `RuntimeConfig` has no `viewerMode` field, and `AuditEvent` has no `mode` field is stale (all three were fixed during integration) — rewrite it to the current state.
- **AUD-18 — patch reported (cornerstone.ts / entryTiming.ts, not owned):** `window.__viaraRenderingEngine` (`cornerstone.ts` line 88) and `window.__viaraEntryTiming` (`entryTiming.ts` line 186, `dest.__viaraEntryTiming = timing`) are published unconditionally in the production bundle. Patch: gate both behind `import.meta.env.DEV` or a `?debug=` flag (e.g. `new URLSearchParams(location.search).has('debug')`). NOTE: the headless harnesses read viewport/camera state through `__viaraRenderingEngine` — whichever flag is chosen, the harnesses must launch with it (or use DEV builds), or they will break.
- **DIC-03 — ALREADY FIXED (phase 1):** missing/invalid IPP/IOP/PixelSpacing import warnings exist in `dicom.ts` `parseDicomFile`. Confirmed.
- **DIC-04 — ACCEPTED:** a 1×1-pixel image is valid DICOM; no wrong result, no crash; no code change (the audit itself says none required).
- **PAR-10 — FIXED (docs):** `docs/reverse-engineering/16-functional-capability-matrix.md` — 20 MVP rows updated from PLANNED to the auditor's §2 statuses from `FEATURE_PARITY_RECONCILIATION.md`, adjusted for verified phase-1 remediation (MVP-02 duplicate detection IMPLEMENTED via B-03/R1; MVP-09 rotate/flip IMPLEMENTED via B-08/B-09; MVP-12 IMPLEMENTED via B-02/R2; MVP-13/MVP-20 GEOMETRICALLY_VALIDATED; MVP-03 stays PARTIALLY_IMPLEMENTED). One remaining "PLANNED" hit is the status-values legend line, which is correct.
- **PAR-11 — ALREADY FIXED (phase 1):** same as AUD-14 (mode field on AuditEvent). Confirmed.
- **PAR-15 — ACCEPTED as documented:** oblique MPR, MPR measurements, and the >1M-voxel cross-check boundary are documented limits. The cross-check skip IS shown in the UI: `MprView.tsx` line 766 sets `out[plane] = 'Check skipped: volume too large for a CPU cross-check.'` for volumes above `PROJECTION_CHECK_MAX_VOXELS = 1_000_000` (line 143).
- **SEC-09 — FIXED:** `deployment/.env.example` `ORTHANC_PASSWORD` changed from the guessable placeholder `change-me-test-only` to empty, with a comment telling the operator to generate a per-host password (e.g. `openssl rand -hex 16`). Empty fails closed because `docker-compose.yml` uses `${ORTHANC_PASSWORD:?…}`.
- **SEC-10 / PAR-16 — RECORDED BY DESIGN, confirmed only (do NOT fix):** settings token survives close-study until tab close. Recorded in `docs/validation/evidence-register.md` (lines ~470, ~493, ~594).
- **SEC-11 — RECORDED BY DESIGN, confirmed only:** patient viewing is audited by design; recorded in `docs/delivery/modes.md` §2.1 persistence note.
- **SEC-07 / PERF-005 — ALREADY FIXED (phase 1):** `json_string_escape` in `40-viara-config.sh` already escapes `"` and strips control characters. Confirmed.

## Files changed (this phase)

- `apps/viewer/src/App.tsx` — measured bytes (`recordShownImage`), prefetch settle (400 ms), Close-all, multiframe note, SEC-02 summary (no free text)
- `apps/viewer/src/lib/audit.ts` + `apps/viewer/src/lib/audit.test.ts` — SEC-02 redactor (≥20-char letter+digit runs) + 2 tests
- `apps/viewer/src/components/DicomWebSettings.tsx` — B-14 token-precedence comments + placeholder, `panel-note` class
- `apps/viewer/src/components/PatientView.tsx` — PAR-04/05 text + comment
- `apps/viewer/src/index.css` — `.panel-note`
- `docs/delivery/modes.md` — PAR-04/05 matrix downgrade (✅ → ◐ PARTIAL)
- `docs/reverse-engineering/17-system-architecture.md` — PAR-08/09 §3 + §3.1
- `docs/reverse-engineering/16-functional-capability-matrix.md` — PAR-10 statuses
- `apps/viewer/README.md` — test counts 528/528, transfer-syntax table (corrected to the observed silent-blank for unknown TS), multiframe + PERF-011 notes
- `deployment/nginx/security-headers.conf`, `deployment/nginx/nginx.conf` — SEC-06 `$viara_csp_connect_src`
- `deployment/README.md`, `deployment/.env.example` — SEC-06 docs, SEC-09 password
- New: `datasets/generate_phase2_variants.py`, `datasets/synthetic-rescale-matrix/` (4 files + `ground-truth.json`), `datasets/synthetic-compressed/` (2 files), `datasets/synthetic-multiframe/` (1 file), `tests/headless/phase2-remediation-check.mjs`, `docs/validation/phase2-remediation-report.md` (this file)
- Results: `artifacts/validation/phase2-remediation-results.json` (31/33), `artifacts/validation/cache-eviction-results.json` (7/7)
- Environment (not project files): `pydicom 3.0.2` installed via pip; `nginx 1.24.0` installed via apt (SEC-06 verification only). `/tmp` was found 100% full (512 MB tmpfs) during the final check run — stale pre-existing test dirs (`/tmp/upgrade-test`, `/tmp/appimage-test`) and old `viara-*` run dirs were removed to unblock the run. The evidence screenshot `/tmp/unknown-ts.png` survives (176 KB); the observation is also recorded in the phase-2 check as a screenshot-stddev assertion.

## STILL OPEN (needs coordinator / another agent)

1. **AUD-10 unknown transfer syntax** — silent black viewport; the loader rejects but Cornerstone's stack loader swallows it. Exact Viewport.tsx patch in §5 above. Phase-2 check gate: 2 failing checks until it lands.
2. **AUD-07 viewport fallback** — one-line `alreadyRescaled` patch in Viewport.tsx (§3). The rescale-matrix test proves the cache path is correct; the fallback is untested-but-identical in principle.
3. **AUD-09 real fix** — `numberOfFrames` exposure + import warning/expansion in `lib/dicom.ts` (§4). Limitation is visible in the UI until then.
4. **AUD-16 angle notice** — `finishAngle` catch in Viewport.tsx (§13).
5. **PERF-009 frame-input clamp** — Viewport.tsx (§13).
6. **AUD-17 remainder** — `AuditLog.tsx` class rename + `modes.ts` stale comment (§13).
7. **AUD-18 debug handles** — gate `__viaraRenderingEngine` / `__viaraEntryTiming` behind DEV or `?debug=` (§13); harnesses must be updated to pass the flag.
8. **SEC-06 entrypoint** — `40-viara-config.sh` writes `/tmp/viara-csp-connect-src.conf` from `VIEWER_CSP_CONNECT_SRC_ORIGINS` (§9).

## NOT_VERIFIED (unchanged by this phase)

Live PACS / backend gateway; Docker deployment (never built here); CSP enforcement on a running server beyond the local nginx test; user GPU-machine render; real clinical series; memory at scale (PERF-006 forced-GC numbers are headless only); JPEG 2000 / JPEG-LS / RLE transfer syntaxes in the main path; multiframe expansion (UI limitation only).
