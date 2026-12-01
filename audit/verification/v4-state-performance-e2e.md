# Phase 22 Verification — Workstream V4: State / Performance / End-to-End Workflows

**Verifier:** independent workstream V4 (did not build the code, did not perform the audit, did not implement any remediation).
**Project home:** `~/workspace/VIARA-Imaging-Workstation/`
**Date:** 2026-12-01. **Environment:** Ubuntu 24.04.5, Node 24.22.1, Playwright Chromium 1255 (SwiftShader software WebGL, no GPU), 1.5 shared CPU, 7.7 GB RAM. Synthetic datasets only; no patient data. No live-server use (deployment PAUSED); local mock DICOMweb on :8043/:8044 only. No code changes, no rebuilds, no uploads. (One deliberate exception, required by the task: a single-line mutation of `Toolbar.tsx` for the A3-10 mutation test, restored byte-identical afterwards — md5 verified, see §5.)
**Headless lock:** all headless runs serialised with `flock -w 1800 ~/workspace/.verify-tmp/headless.lock` (never nested). Other Phase 22 workstreams ran in parallel; VM load averaged ~1–5 on 1.5 CPUs and swap was in use at times, which made several runs very slow (see §1.1, §2.1) but did not change any outcome except the one recorded abort-and-rerun.

## 0. Dist verification (done FIRST, before anything else)

| Asset | Expected md5 | Observed md5 | Verdict |
|---|---|---|---|
| `apps/viewer/dist/assets/index-CcSV-hHD.js` | `9e5b252fa7f0212a7f2cf33402992e58` | `9e5b252fa7f0212a7f2cf33402992e58` | MATCH |
| `apps/viewer/dist/assets/index-C-u6QcJy.css` | `880f93baef5d295fca3f0b2bab5cce46` | `880f93baef5d295fca3f0b2bab5cce46` | MATCH |

All checks below ran against this exact dist.

## 1. Headless regression suite — exact numbers observed

All runs: `TMPDIR=~/workspace/.verify-tmp/v22-v4 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/<check>.mjs`, logs in `~/workspace/.verify-tmp/v22-v4/`.

| Check | Claimed | Observed (V4, this run) |
|---|---|---|
| modes-check | 25/25 | **25/25 PASS** (exit 0). First paint 196.0 ms; mount 638.7 ms. Patient bilingual labels, read-only refusal, no persistence (`idb=absent lsKeys=[]`), 0 page errors. |
| milestone-c-check | 33/33 | **First run ABORTED 4/5** (see §1.1); **standalone re-run 33/33 PASS** (exit 0). Distance 50.0 mm, angle 90.0°, ellipse ROI mean 50.0 HU (n=801, 201.0 mm²), rect ROI mean 100.0 HU (n=4096, 1023.9 mm²), QIDO 4 studies, 0 page errors. |
| milestone-d-probe | 19/19 | **19/19 PASS** (exit 0). MPR axial 13/24, crosshair (0,0,0), MIP 100.0 HU, crosshair drag x 0→6.4→13.5, axial 13→20, 3D preset CT-Bone, slice-gap refusal with `[slice-gap]` code, MPR disabled for 1-slice series, 0 page errors. |
| milestone-e-check | 34/34 | **34/34 PASS** (exit 0). Threshold segment 4169 voxels / 4169.0 mm³ / mean 100.0 HU; brush 27 voxels; registration recovered (+5.0, −2.0, +3.0) mm, RMS 0.32 mm; segments + registration persist across reload; JSON export RLE mask 4169 ones, transform [5.012, −2.000, 3.000]. |
| milestone-f-check | 37/37 | **37/37 PASS** (exit 0, 16 s). CT protocol MPR in 247 ms; 200-slice import 990 ms; cache 4 images after prefetch; rapid nav settles Slice 50/200; PNG export 615×184 + dark footer; comparison dates 2026-01-15 / 2025-12-01, linked scroll to 3/3, linked window; different-patient refusal; 0 page errors. |
| flip-rotate-pixel-diff | 35/35 | **35/35 PASS** (exit 0). Flip H/V + Rotate ±90°/180° all pixel-exact on toggle-back (0 px differ); markers compose correctly; full-slab AvgIP −40.5 HU, MIP 100.0, MinIP −1024.0; oblique IOP markers combined. |
| import-integrity-check | 16/16 | **16/16 PASS** (exit 0). Duplicate SOP warns once; truncated file refused naming truncation; no-PixelData refused; no-IPP + zero-PixelSpacing warn; 0 page errors. |
| remediation-check | 26/26 | **26/26 PASS** (exit 0). Duplicate/conflict/corrupt refusals (R1/R3/R4); PNG 615×376; renewal fires, `mock-renewed-token` stored (R6); staff measurement/key image do NOT leak to Patient Viewer (R7); patient refusal + no PNG (R9); expired launch bilingual (R8). |
| phase2-remediation-check | 33/33 | **33/33 PASS** (exit 0). Audit-log redaction (passphrase in panel, NOT in log); rescale-matrix ROI values exact (1124/1224, 537/562, 974/1024, 2148/2248 HU); JPEG Baseline renders (std 71.1); unknown-TS refused naming syntax, 0 studies; multiframe first-frame note; rapid-nav growth **+3** (4→7); close-all empties cache (0 images); PERF-006 **+3.4 MB** (18.1→21.5 MB, forced GC). |
| wave2-check | 62/62 | **62/62 PASS** (exit 0). Legs for A5-03/04/07/08 and A4-02 in §3. |
| wave3-check | 9/9 | **9/9 PASS** (exit 0). W3-01 rapid-nav growth **+3** (1→4, settled Slice 25/50); W3-02 MIP 100 / MinIP −1024 / AvgIP −40.5 HU vs Python ground truth; W3-03 PERF-006 **+1.0 MB** (23.0→24.0 over 10 cycles, forced GC; series 23, 23.1, 23.3, 23.5, 23.7, 23.9, 24.1, 24.2, 23.9, 24.0); W3-04 heap in status line (`heap 24.2 MB`). |
| wave4-check | 59/59 | **59/59 PASS** (exit 0). All design/UX legs green incl. viewport 616.8 px @1400×900 (toolbar 122 px), 444.8 px @1280×720 (toolbar 114 px), 2×2 columns 274.4/360.4 px, shortcuts, context menu, presets persist, distance 50.0 mm, hint not truncated (V4-01), patient preset fits (V4-02). |
| Wave 1 probe (`~/workspace/.verify-tmp/wave1/wave1-probe.mjs`) | 17/18, 0 failed, 1 info | **17/18, 0 failed, 1 info** (exit 0). Same split as claimed: 17 PASS + 1 INFO (A3-01-dir rotation-direction note). Notable: A3-01 export after Flip H matches the mirrored reference exactly (total=0); Rotate +90 export matches rotated reference (total=0); A2-01 4.57 decode surfaces explicit error; 1 GiB file cap refused in 8139 ms; 4 GiB batch cap refused in 5123 ms. |
| cache-eviction-check | 7/7 | **7/7 PASS** (exit 0). See §2. |

**Headless totals: 13/13 suites green on the exact dist** (milestone C after one load-induced abort + clean re-run; see §1.1). No suite scored below its claimed number on a completed run.

### 1.1 Milestone C first-run abort (load-induced, not a product defect — recorded exactly)

- First run: 4/5 checks passed (`C0` mount ×3, `C6 phantom imports (Slice 1 / 5)`), then harness error:
  `locator.waitFor: Timeout 15000ms exceeded — waiting for getByText('Slice 3 / 5').first() to be visible` at `tests/headless/milestone-c-check.mjs:131:47` (after `fill('3')` in the frame-number input). Exit 1, `==== 4/5 checks passed ====`, `FAILED: harness`. Log: `milestone-c.log`.
- Context at the time: VM load average ~3.0–3.7 on 1.5 shared CPUs; a concurrent workstream was running `npm exec vitest` (82% CPU in `ps`). The mount step alone had taken ~2.5 min.
- Standalone re-run (same command, same dist, no code change) passed the identical step and finished **33/33**. Conclusion: the abort was a harness-timeout under extreme VM load, not a reproducible product failure. The abort is recorded here rather than hidden; the re-run is the verification result.

## 2. Performance / resources

### 2.1 Cache eviction — 7/7 PASS, NO mid-run death

- Run: `cache-eviction-check.mjs`, 260-slice 1024×1024 scale series (2,097,152 B decoded/image).
- Import: 260 files in 4645 ms; first image counted immediately (`Cache 2.0 MB / 512 MB · 1 images … · heap 126.3 MB`).
- Plateau: **512.0 MB / 256 images reached at slice 256**; count held at 256 through slices 257–260 while slices advanced (eviction engaged: slice 257 `512.0 MB · 256 images`, slice 258 same, slice 260 `512.0 MB · 256 images`). Cache never exceeded 512 MB (max 512 MB). Final viewport `Slice 260 / 260 · WW 400 / WL 40`, zero page errors, zero non-VR-warning console errors.
- **Wave 1 incident NOT reproduced:** the run passed slice 178 alive (`slice 178: Cache 356.0 MB · 178 images · heap 521.1 MB`) with no death, crash, or error, and completed all 260 slices. The run was very slow near the plateau under VM load (~18 s/slice early, degrading to ~1 slice per ~3 min around slices 241–253 with heap ~700 MB, load average 3.47 on 1.5 CPUs, swap in use) — slowness, not failure.
- Full per-slice trace: `~/workspace/.verify-tmp/v22-v4/cache-eviction.log`; harness JSON: `artifacts/validation/cache-eviction-results.json`.

### 2.2 Plateau heap (A5-11) — re-measured

Status-line heap figure (`· heap N.N MB`) at slices 252–260: 722.6, 756.9, 741.5, 716.8, 738.8, 760.6, 757.7, 737.0, 750.5 MB → **range 716.8–760.6 MB** (second `heap=` figure in the same lines: 707–773 MB). Claimed range was 719–785 MB. My measured range sits inside / just below the claimed envelope (max 760.6 vs claimed 785; min 716.8 vs claimed 719 — 2.2 MB below the claimed floor, within run-to-run variation). Tracked cache at plateau is 512.0 MB, so the heap envelope is **~205–249 MB (~40–49%) above the displayed 512 MB budget** — the A5-11 observation (budget bounds tracked image bytes only) still holds numerically. The heap figure IS surfaced in the cache-status line (confirmed in every slice line and in W3-04).

### 2.3 Rapid navigation (A5-05 / PERF-004) — reproduced twice, two methods

- wave3 W3-01 (w5 method, 50-slice series, 10 jumps): **growth +3** (1 → 4 images, settled Slice 25 / 50), threshold ≤3 met exactly.
- phase2 P2-PERF004 (200-slice series, 10 jumps): **growth +3** (4 → 7 images, settled Slice 77 / 200), threshold ≤14 met with margin.
- Both match the claimed fix. Before-fix baseline (+11/+12) not re-run (would need the old dist; the fix code — settled-only recording via `scheduleSettledRecord`, `App.tsx:1551-1578` — is present and both headless methods confirm its effect).

### 2.4 Open/close-cycle heap, PERF-006 residual (A5-06) — three independent measurements

| Method | Result (forced GC) |
|---|---|
| wave3 W3-03 (10 cycles, 5-slice phantom) | **23.0 → 24.0 MB, delta +1.0 MB**; total heap flat 28.4–29.2 MB after cycle 1; cache 0 images after every close |
| phase2 P2-PERF006 (10 cycles) | **18.1 → 21.5 MB, delta +3.4 MB** (threshold ≤10 MB met) |
| wave6-heap-diff (10 cycles + snapshots) | **18.1 → 21.3 MB, delta +3.2 MB** (claimed +2.9 MB); total heap 28.1–29.2 MB flat |

All three confirm the same shape: runaway growth is gone (original auditor finding was +27.8 MB over 10 cycles without forced GC); a small residual of **+1.0 to +3.4 MB per 10 cycles** persists after forced GC. See §4 for the retained-set confirmation.

## 3. State / error handling — per-finding evidence (all reproduced on the exact dist)

- **A5-03 error boundary:** W2-01 PASS — no fallback on normal mount or after import (the throw/recovery path is the unit test). Code: `main.tsx:12,22` wraps `<App/>`; `App.tsx:25,3828,3955,4023` wraps patient viewport, stack-grid viewports, MprView. `ErrorBoundary.test.tsx` 4/4 in my Vitest run (fallback + onError, Close study, Try-again recovery, healthy child).
- **A5-04 import progress + cancel:** W2-02 PASS — progress `Importing file 1 of 200 — LARGE-0001.dcm`; Cancel offered; cancel after **9 of 200** with notice `Import cancelled after 9 of 200 file(s) — the imported files were kept and earlier studies are unchanged.`; prior phantom intact (`Slice 1 / 5`), app usable. Code: `lib/importPipeline.ts` (81 lines, `parseFilesWithProgress`, `isCancelled()` checks, yield every 8 files); `App.tsx:556` `importCancelRef`, `:3474` cancel handler.
- **A5-07 frame-999 clamp:** W2-13 PASS — exact notice `Frame 999 is out of range — valid frames are 1–5; showing frame 5.` and readout lands on `Slice 5 / 5`. Code: `Viewport.tsx:1741,1756` (`.frame-range-notice`, role=status).
- **A5-08 context loss:** W2-03 PASS — synthetic `webglcontextlost` on stack canvas shows banner `Graphics context lost — the image may be blank… | Re-initialise rendering / Reload viewer`; `webglcontextrestored` clears it; same for the MPR banner. Code: `lib/cornerstone.ts:111` capture-phase listener. `cornerstone.test.ts` 2/2 in my Vitest run. **Real GPU context loss: NOT_VERIFIED** (no GPU in this VM; headless Chromium cannot produce a real driver reset — see §6).
- **A5-09 DICOMweb retry:** `dicomweb.test.ts` 52 tests, all passing in my Vitest run, including the 4 A5-09 tests — 503-then-200 (2 calls, onRetry http/503), network-error-twice-then-success (3 calls, retries [1,2]), 429 retried (2 calls), 404+401 NOT retried (1 call each), retries:0 disables (1 call). My own throwaway probe (`~/workspace/.verify-tmp/v22-v4/retry-probe.mjs`, run with `vite-node`, not part of the repo) extended execution coverage to the untested branches: **403 → kind http, 1 call**; **timeout → kind timeout, 1 call** (with a signal-honoring fake fetch); `isRetryableDicomWebError(403) = false`. Caveat found by the probe: the timeout rejection only fires when the underlying fetch honors the abort signal — true for real `fetch` (the unit test at `dicomweb.test.ts:217` uses the real mock server and passes), but a non-aborting fetch would hang the await; that is a property of the fetch contract, not a retry defect. Code: `dicomweb.ts:169` `DICOMWEB_MAX_RETRIES = 2`, `:171` base delay 200 ms, `:181` `isRetryableDicomWebError`.
- **A5-10 docs (README/nginx):** see §4.
- **A5-11 heap in status line:** W3-04 PASS + §2.2. Code: `App.tsx:1381-1419` `heapStatusPart()` + comment documenting the ~200–260 MB envelope above the tracked budget. Heap-aware eviction trigger explicitly NOT implemented (documented decision in the remediation register; not re-litigated here).

## 4. A5-10 — nginx / README (verified independently by my own run)

- `deployment/README.md:23` table claim and `:365` NOT_VERIFIED bullet are now **consistent**: both state `nginx -t` WAS run and passes (2026-12-01, twice: audit + Wave 4 re-run, nginx 1.24.0); Docker-host run (nginx:1.27-alpine, `user nginx;`) still NOT_VERIFIED. The pre-fix contradiction is gone. `deployment/nginx/nginx.conf` header states the same position.
- My own run (2026-12-01, this verification): `/usr/sbin/nginx -v` → `nginx/1.24.0 (Ubuntu)` (binary present in this VM now). Ran `nginx -t` against a test copy of the shipped `deployment/nginx/nginx.conf` with VM-only adjustments (`user nginx;` → `user root;` — no `nginx` user in this VM; stub `connect-src.conf`; stub `security-headers.conf`; `/etc/nginx/mime.types` exists). Result: **`syntax is ok / test is successful`**, exit 0. Test copy: `~/workspace/.verify-tmp/v22-v4/nginx/nginx-test.conf`.
- Caveat (unchanged, as documented): the Docker-host run with the shipped `user nginx;` line is still NOT_VERIFIED — no Docker in this VM.

## 5. Unit / component tests (A3-10) — run + mutation, by my own hand

- Full Vitest run (my own, `apps/viewer`, `npx vitest run`): **678/678 PASS, 36 files** (claimed at Wave 4 was 667/667 — 11 more tests exist now; no failures). Key files: `dicomweb.test.ts` 52, `Toolbar.test.tsx` 10, `PatientView.test.tsx` 8, `MprPlaneControls.test.tsx` 6, `App.test.tsx` 4, `ErrorBoundary.test.tsx` 4, `importPipeline.test.ts` 5, `loaderCache.test.ts` 6, `cornerstone.test.ts` 2. Log: `~/workspace/.verify-tmp/v22-v4/vitest-full.log`. (The `HTMLCanvasElement.getContext not implemented` jsdom stderr lines in `App.test.tsx` are expected jsdom noise; the tests still pass — Cornerstone init fails gracefully without a Worker.)
- Component tests exist and render React: `Toolbar.test.tsx` (311 lines), `PatientView.test.tsx` (220), `MprPlaneControls.test.tsx` (199), `App.test.tsx` (188), `ErrorBoundary.test.tsx` (144), `HangingProtocolPicker.test.tsx` (67); `MprPlaneControls.tsx` extracted from `MprView.tsx` as a presentational component.
- **Mutation test (mine):** removed the `onToolChange(tool)` call from the tool-button `onClick` in `src/components/Toolbar.tsx:139` (original md5 `2e2467ebd0e73474e6b124a282051afa`). Result: `Toolbar.test.tsx` **1 failed / 9 passed (10)** — the tool-buttons test failed at `expect(h.onToolChange).toHaveBeenCalledWith('angle')`. Restored from the saved copy: md5 back to `2e2467ebd0e73474e6b124a282051afa`, `diff` empty (`RESTORE-IDENTICAL`), re-run **10/10 PASS**. The component tests genuinely fail on a wiring mutation and the source is byte-identical after restore.

## 6. A5-06 retained set — heap-snapshot diff re-run (mine)

Script: `tests/headless/wave6-heap-diff.mjs` (diagnostic, exit 0). Snapshots: `~/workspace/.verify-tmp/v22-v4/wave6-heap-before.heapsnapshot` (31.6 MB), `wave6-heap-after.heapsnapshot` (35.7 MB).

| Quantity | Wave 6 claimed | V4 measured |
|---|---|---|
| Used heap, 10 cycles (forced GC) | 18.1 → 21.0 MB (+2.9 MB) | **18.1 → 21.3 MB (+3.2 MB)**; series 18.1, 18.8, 19.4, 19.6, 19.9, 20.1, 20.3, 20.5, 21.1, 21.3; total heap flat 28.1–29.2 MB |
| Snapshot nodes / self-size | 302,806 / 22.0 MB → 342,815 / 27.4 MB (+40,009 nodes, +5.39 MB) | **302,927 / 22.0 MB → 349,595 / 27.7 MB (+46,668 nodes, +5.71 MB)** |
| Top retained growth by self-size | InstructionStream +2,056 KB; 12×128 KB PixelData ArrayBuffers +1.54 MB; 61 interned UID strings | **InstructionStream +2073.4 KB (count +1661)**; **JSArrayBufferData +1538.2 KB (count +31)**; **"1.2.826" string nodes 0 → 61**; "VIARA-PHANTOM" 0 → 5; "imported" 4 → 34 |

The claimed retained set is confirmed in kind and magnitude: V8 JIT/code growth dominates (+2.07 MB InstructionStream, plus BytecodeArray +242.7 KB, FeedbackVector +222.6 KB), ArrayBuffer data +1.50 MB (≈ the claimed 12×128 KB PixelData buffers held in Cornerstone metadata), and exactly 61 interned UID strings. No code fix was made for A5-06 (documented decision: the close path is the most regression-sensitive area); per the task I confirm the numbers and do not re-litigate the fix decision.

## 7. Modes (second independent confirmation; A4-02 also owned by V2)

- modes-check **25/25**: Web (`data-mode="web"`, "VIARA Web Viewer"), Desktop (`data-mode="desktop"`, "VIARA Desktop Workstation"), Patient (`data-mode="patient"`, "VIARA Patient Viewer") all mount. Patient: bilingual controls (Next / Zoom / Brightness / Key images / Report), measure attempt refused visibly (`غير متاح / Not available | Patient mode is read-only…`), no measurement created, multi-study launch refused (2 studies → nothing loaded), patient launch loads 5 frames over DICOMweb with bilingual counter (`الصورة 1 من 5 / Image 1 of 5`), real phantom pixels (67 bright marker pixels), nothing persisted (`idb=absent lsKeys=[]`).
- A4-02 (wave2 W2-07): Measure enabled in stack view; entering MPR disables it with title `Measurements are not available on MPR planes — use the stack view to measure.`; leaving MPR restores it (enabled again). Second independent confirmation — V2 owns this finding; my run agrees.
- Patient read-only hint (W2-09) and bilingual slice label `الشريحة / Slice` (W2-10) also confirmed in wave2.

## 8. End-to-end clinical workflows A–G (audit/39 definitions)

| Workflow | Verdict (V4) | Evidence |
|---|---|---|
| A — CT diagnosis (import → measure → MPR → 3D → save → reload → export) | **PASS** | C 33/33 (import, 50.0 mm, 90.0°, ROI 50/100 HU, persistence, JSON export); D 19/19 (MPR 13/24, crosshair (0,0,0)→(13.5,0,6.7), MIP 100 HU, 3D CT-Bone); E 34/34 (segmentation, registration, persistence); F 37/37 (protocols, export PNG 615×184 + NON-DIAGNOSTIC); flip-rotate 35/35; wave1 probe: A3-01 export caveat from the audit is **closed by my re-run** — export after Flip H matches the mirrored reference exactly (total=0), Rotate +90 export matches the rotated reference (total=0). |
| B — MRI | **FAIL — not executed (no MRI dataset exists)** | Dataset inventory by raw DICOM tag parse (Modality (0008,0060)) over every `datasets/synthetic-*/` folder: all CT except `synthetic-compressed` (OT, 2 files). No MR folder, no MR file anywhere. Same as audit — a missing-test-data failure, not a product failure. |
| C — X-ray | **FAIL — not executed (no DX/CR dataset exists)** | Same inventory: no DX/CR/US/MG modality anywhere. Same as audit — missing-test-data failure, not a product failure. |
| D — PACS workflow (local mock only) | **PASS with limitations** | QIDO-RS returns 4 studies, `Phantom^Test` listed (C5, W2-04); patient launch retrieves 5 frames over WADO-RS (modes M-g); staff in-scope open over WADO-RS loads Slice 1/5, out-of-scope refused explicitly (W2-04); renewal loop fires, `mock-renewed-token` stored (R6); patient mode never persists (M-g). Limitation (A3-02, unchanged): no user-driven QIDO→WADO open for staff — a launched web session starts empty and the study arrives via Open, not auto-fetch (W2-04 leg text). No live PACS touched. |
| E — Failure recovery | **PARTIAL** | Every executed failure case handled explicitly: duplicate/conflict/corrupt refusals (R1/R3/R4, import-integrity 16/16), bad geometry refused with codes (D2b `[slice-gap]`), unknown-TS refused naming the syntax (phase2 AUD10), multiframe first-frame note, expired launch bilingual (R8), import cancel (W2-02) and load cancel with Try-again recovery (W2-05/W2-06). **Improvement vs the audit:** the audit's "no cancel control" gap (A3-14) is now closed — cancel exists for import and for study/patient loads. **Still not executed:** network interruption mid-WADO load, and interrupted save / storage exhaustion — no harness exists for either in this VM. |
| F — Multi-study session | **PASS** | F-check 37/37 (comparison, linked scroll 3/3, linked window, different-patient refusal); C B-02 leg (merge import keeps current study on screen); phase2 PERF008 (close-all empties study list + cache 0 images); E-check persistence per study. |
| G — Design / usability | **PASS with notes** | wave4-check 59/59 (layouts, shortcuts, context menu, presets, hints, icons, timestamps); modes bilingual patient mode; wave2 W2-09/W2-10 (read-only hint, bilingual slice label). Notes: the audit's pre-existing cosmetic INFO items V4-01 (desktop hint truncation) and V4-02 (patient preset truncation) are **verified fixed** in wave4 (hint `truncated=false` at 1280×720 and desktop 1400×900; preset placeholder `Preset / إعداد` fits, text 77 px in 170 px select). |

## 9. Re-classification table (V4 scope — 15 findings)

| Finding | V4 verdict | Evidence (my own reproduction on the exact dist) |
|---|---|---|
| A5-03 | **FIXED_AND_VERIFIED** | ErrorBoundary.test.tsx 4/4; W2-01 no fallback on normal mount/import; boundaries wired in main.tsx + App.tsx (3 sites). |
| A5-04 | **FIXED_AND_VERIFIED** | W2-02: progress `Importing file 1 of 200 — LARGE-0001.dcm`; cancel after 9/200 with explicit notice; prior phantom intact Slice 1/5. |
| A5-05 | **FIXED_AND_VERIFIED** | W3-01 growth +3 (1→4, settled Slice 25/50); phase2 P2-PERF004 growth +3 (4→7, settled Slice 77/200). |
| A5-07 | **FIXED_AND_VERIFIED** | W2-13: exact notice `Frame 999 is out of range — valid frames are 1–5; showing frame 5.`; lands on Slice 5/5. |
| A5-08 | **FIXED_AND_VERIFIED** (synthetic leg only) | W2-03: synthetic loss shows stack + MPR banners with Re-initialise/Reload; restore clears both; cornerstone.test.ts 2/2. Real GPU loss remains NOT_VERIFIED (see §10). |
| A5-09 | **FIXED_AND_VERIFIED** | dicomweb.test.ts A5-09 tests pass (503→2 calls, network→3 calls retries [1,2], 429→2 calls, 401/404→1 call, retries:0→1 call); my vite-node probe: 403→1 call, timeout→1 call. |
| A5-10 | **FIXED_AND_VERIFIED** | README :23/:365 consistent; my own `nginx -t` passes (nginx 1.24.0, VM-only adjustments); Docker-host run still NOT_VERIFIED as documented. |
| A5-11 | **FIXED_AND_VERIFIED** | W3-04 heap in status line; plateau heap re-measured 716.8–760.6 MB vs 512.0 MB tracked (§2.2); envelope documented in App.tsx comments. Heap-aware eviction trigger explicitly not implemented (documented decision, not re-litigated). |
| A5-06 | **PARTIAL** | Residual confirmed by three methods: +1.0 MB (W3-03), +3.4 MB (phase2), +3.2 MB (heap-diff); retained set confirmed (§6). No code fix per documented decision; runaway growth gone. |
| A3-10 | **FIXED_AND_VERIFIED** | Component tests exist and run (Toolbar 10, PatientView 8, MprPlaneControls 6, App 4, ErrorBoundary 4); full Vitest 678/678; mutation (onToolChange removed) fails 1 test, restored byte-identical, 10/10 again. |
| A1-02 | **PARTIAL** | Import-pipeline extraction holds: `lib/importPipeline.ts` (81 lines), `App.tsx:62` imports `parseFilesWithProgress`, `:3196-3203` calls it. But the god-component concern is NOT closed: `App.tsx` is now **4717 lines** (was 4424 at Wave 4, 3959 at audit baseline) — it grew, and the register itself records the concern as not closed. Verdict is about the documented limitation, not a fix. |
| B-15 | **FIXED_AND_VERIFIED** | Cache eviction 7/7 on exact dist; plateau 512.0 MB / 256 images; cache never exceeded budget; viewport renders at slice 260; Wave 1 mid-run death at slice 178 NOT reproduced. |
| PERF-004 | **FIXED_AND_VERIFIED** | Rapid-nav growth +3 by two independent methods (W3-01, P2-PERF004); threshold ≤3 met. |
| PERF-006 | **PARTIAL** | Same residual as A5-06 (+1.0 to +3.4 MB / 10 cycles across three methods, all << 15 MB threshold and << original +27.8 MB). Runaway growth gone; small residual remains. |
| PERF-009 | **FIXED_AND_VERIFIED** | Closed via A5-07: W2-13 exact notice + clamped landing (see A5-07). |

**Verdict counts (15 in scope): FIXED_AND_VERIFIED 12, PARTIAL 3, REOPENED 0, NOT_REPRODUCIBLE 0, NOT_VERIFIED 0.**
(Finding-level NOT_VERIFIED count is 0 because the untestable items — real GPU loss, live PACS, Docker host, B/C datasets — are recorded as workflow/environment limitations in §8/§10, not as finding verdicts; A5-08's fix itself is verified on its synthetic leg.)

## 10. What remains NOT_VERIFIED (this environment cannot test it)

- Real GPU WebGL context loss / driver reset (A5-08 runtime behaviour): headless SwiftShader only; synthetic dispatch is the only observable leg.
- Live PACS / live VIARA backend gateway / real clinical series / GPU-machine render: deployment PAUSED; no live server touched.
- Docker-host nginx run (A5-10 remainder), Docker deployment, CSP in a running server: no Docker in this VM.
- Windows/macOS desktop installer, native file dialogs on a real machine.
- Workflows B (MRI) and C (X-ray): no datasets exist (recorded as FAIL — not executed, not as product failures).
- Workflow E: network interruption mid-WADO load; interrupted save / storage exhaustion — no harness exists.
- Gate 7/8 items: unchanged by this workstream — NOT_VERIFIED / FAIL per the evidence register.

## 11. Reproduction commands

```bash
cd ~/workspace/VIARA-Imaging-Workstation
md5sum apps/viewer/dist/assets/index-CcSV-hHD.js apps/viewer/dist/assets/index-C-u6QcJy.css
# each headless check (serialised on the shared lock; never nest flock):
TMPDIR=~/workspace/.verify-tmp/v22-v4 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/modes-check.mjs
TMPDIR=~/workspace/.verify-tmp/v22-v4 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/milestone-c-check.mjs
TMPDIR=~/workspace/.verify-tmp/v22-v4 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/milestone-d-probe.mjs
TMPDIR=~/workspace/.verify-tmp/v22-v4 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/milestone-e-check.mjs
TMPDIR=~/workspace/.verify-tmp/v22-v4 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/milestone-f-check.mjs
TMPDIR=~/workspace/.verify-tmp/v22-v4 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/flip-rotate-pixel-diff.mjs
TMPDIR=~/workspace/.verify-tmp/v22-v4 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/import-integrity-check.mjs
TMPDIR=~/workspace/.verify-tmp/v22-v4 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/remediation-check.mjs
TMPDIR=~/workspace/.verify-tmp/v22-v4 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/phase2-remediation-check.mjs
TMPDIR=~/workspace/.verify-tmp/v22-v4 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/wave2-check.mjs
TMPDIR=~/workspace/.verify-tmp/v22-v4 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/wave3-check.mjs
TMPDIR=~/workspace/.verify-tmp/v22-v4 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/wave4-check.mjs
TMPDIR=~/workspace/.verify-tmp/v22-v4 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/cache-eviction-check.mjs
TMPDIR=~/workspace/.verify-tmp/v22-v4 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/wave6-heap-diff.mjs
TMPDIR=~/workspace/.verify-tmp/wave1 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node ~/workspace/.verify-tmp/wave1/wave1-probe.mjs
# unit/component tests (no lock needed):
cd apps/viewer && TMPDIR=~/workspace/.verify-tmp/v22-v4 npx vitest run
# A5-09 extra probe (throwaway, in ~/workspace/.verify-tmp/v22-v4/retry-probe.mjs):
cd apps/viewer && ./node_modules/.bin/vite-node ~/workspace/.verify-tmp/v22-v4/retry-probe.mjs
# nginx (A5-10), VM-only adjustments (user root; stub connect-src + security-headers includes):
sed 's/^user nginx;/user root;/' deployment/nginx/nginx.conf > ~/workspace/.verify-tmp/v22-v4/nginx/nginx-test.conf
/usr/sbin/nginx -t -c ~/workspace/.verify-tmp/v22-v4/nginx/nginx-test.conf -p ~/workspace/.verify-tmp/v22-v4/nginx/ -g "daemon off;"
```

## 12. Logs and artifacts (V4)

- Deliverable: `audit/verification/v4-state-performance-e2e.md` (this file).
- Run logs: `~/workspace/.verify-tmp/v22-v4/` — `cache-eviction.log`, `modes-check.log`, `milestone-c.log` (aborted first run), `milestone-c-rerun.log` (33/33), `milestone-d.log`, `milestone-e.log`, `milestone-f.log`, `flip-rotate.log`, `import-integrity.log`, `remediation-check.log`, `phase2.log`, `wave2-check.log`, `wave3-check.log`, `wave4-check.log`, `wave1-probe.log`, `wave6-heap-diff.log`, `vitest-full.log`, `retry-probe.mjs`, `Toolbar.tsx.orig` (mutation-test original), `nginx/nginx-test.conf`.
- Heap snapshots: `~/workspace/.verify-tmp/v22-v4/wave6-heap-before.heapsnapshot` (31.6 MB), `wave6-heap-after.heapsnapshot` (35.7 MB).
- Harness JSON: `artifacts/validation/cache-eviction-results.json` (rewritten by my eviction run).
