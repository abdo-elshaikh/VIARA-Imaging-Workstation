# 25 — Application State and Failure Recovery Audit (Phase 10)

**Workstream:** W5 (independent audit; the auditor did not build the code and did not perform any earlier audit, remediation, or design refresh).
**Audited dist:** `apps/viewer/dist/assets/index-DpX6Fojy.js`, md5 `81e952c233c0cc0323137fa7de9a6034`; stylesheet `index-BmA07oG8.css`, md5 `f8a13688bbd30d0e81435b6755198126`. Verified unchanged before and after this audit's work. No build was run; the existing dist was exercised.
**Date:** 2026-12-01.
**Environment:** Ubuntu 24.04.5 VM, 4 vCPU visible (runtime shares 1.5), 7.7 GB RAM (~1.6 GB free at start, as low as ~155 MB free while other workstreams ran), no GPU, no Docker, Node v24.22.1, Python 3.12.3. Headless Chromium (Playwright chromium-1255), software WebGL (SwiftShader). All timings are headless numbers on this VM and are not GPU-machine performance.
**Method:** fresh-page probes per case (harness `audit/w5-harness2.mjs`, `audit/w5-harness3.mjs`), code reading of `apps/viewer/src/`, and pixel analysis of viewport screenshots (PIL). Evidence logs: `~/workspace/.verify-tmp/w5/w5-run3.log` (29 checks), `w5-run4.log`, `w5-run5.log`, `w5-run6.log`; results JSON `audit/w5-results2.json`, `audit/w5-results3.json`.
**Scope note:** an early run (w5-run2) shared one page across error probes, so its error-banner results are polluted by banner leakage from the CONFLICT study and are **not cited** here. Only the clean fresh-page probes of run3 are cited for error states.

## Verdict

The viewer handles the common failure states well: invalid, truncated, and no-PixelData files are refused with explicit per-file errors; PACS-down, authentication failure, timeout, and malformed responses all surface actionable messages; a failed import never corrupts an already-loaded study; reload is safe. Three gaps are material:

1. **A5-01 (P1):** an unsupported transfer syntax imports as a normal study and shows a black viewport with no error.
2. **A5-03 (P2):** there is no React error boundary anywhere — a render throw blanks the whole app with no fallback UI.
3. **A5-04 (P2):** imports have no progress indicator and no cancel.

WebGL context loss cannot be triggered headless and has no runtime handler in code (A5-08, P2). Insufficient memory/storage exhaustion, interrupted import, and unexpected-shutdown recovery were **not tested** (see §7, NOT_VERIFIED).

## 1. State matrix

| # | State | How tested | Result |
|---|---|---|---|
| 1 | Initial launch | Cold load, 3 fresh contexts (quiet VM) + 3 (loaded VM) | "Viewer ready", 0 page errors. `timeToMountMs` 508–1084 ms; `firstPaintMs` 100–208 ms (pre-JS shell paint); `timeToFirstPaintMs` omitted in all runs (paint predates module init — correct per PERF-002 fix, never negative). Wall 1074–1764 ms. |
| 2 | Empty workspace | Fresh page, no import | No studies, no fake content; PNG export button disabled. No "Cancel" affordance anywhere in the empty state (0 matches). |
| 3 | Loading study / series | Import 5-slice phantom 183–211 ms; 50-slice 304 ms; 200-slice 917 ms; 260×1024×1024 scale series 2991 ms | All import and render. 200-slice import is faster than the documented 1366 ms claim (see doc 28). |
| 4 | Progressive loading | Watch UI during 200-slice import | Only the button label changes to "Importing…". No per-file progress, no cancel — **A5-04**. |
| 5 | Decoding failure — truncated file | Fresh page, `TRUNCATED-0001.dcm` (declared 131072 B at offset 1088, file 2048 B) | Refused, 0 studies, explicit error: "PixelData in file TRUNCATED-0001.dcm is truncated: declared 131072 bytes at offset 1088 but the file is only 2048 bytes." 0 page errors. |
| 6 | Decoding failure — no PixelData | Fresh page, `NO-PIXELDATA-0001.dcm` | Refused, 0 studies, explicit error: "No PixelData (7FE0,0010) in file NO-PIXELDATA-0001.dcm — the file has no image data and cannot be displayed." |
| 7 | Invalid DICOM | Fresh page, empty file; fresh page, non-DICOM `.txt` | Both refused, 0 studies, explicit error: "Not a readable DICOM file: dicomParser.readFixedString: attempt to read past end of buffer". |
| 8 | Unsupported transfer syntax | Fresh page, `UNKNOWN-TS-0001.dcm` (TS 1.2.840.10008.1.2.4.99, same JPEG bytes as the JPEG file) | **A5-01 (P1):** imports as a normal study (Slice 1 / 1), no error banner, 0 page errors, viewport essentially black (PIL: 824×617 mean 0.7/255, std 9.3, 0.7% pixels >10). Control JPEG Baseline (1.2.840.10008.1.2.4.50) renders (mean 94.6, 74.7% pixels >10) despite not being in `SUPPORTED_TRANSFER_SYNTAXES` — so the supported set is understated in code and unenforced on the main import path (only `renderThumbnail` refuses it honestly). |
| 9 | Multiframe | Fresh page, 3-frame file | Imports, Slice 1 / 1, and the body contains the warning "only frame 1 is displayed; frames 2–N are not reachable in this viewer" — not silent. Correct. |
| 10 | Missing metadata (IPP) | Fresh page, file without ImagePositionPatient | Imports, Slice 1 / 1, no import error. The warning is rendered in the MetadataPanel (`parseWarnings`, `MetadataPanel.tsx:63-66` — code-verified; the panel was not opened in this probe). |
| 11 | Missing spatial calibration | Fresh page, file with zero PixelSpacing | Imports, Slice 1 / 1, no import error. Per code (DIC-03) measurements become pixels-only/uncalibrated and the warning is in the MetadataPanel. |
| 12 | PACS unavailable | DICOMweb base URL pointing at closed port 8999 | Actionable error surfaced (run3 PASS). |
| 13 | Authentication failure | Wrong token / expired token against the scoped mock | 401 → "DICOMweb server rejected the request (HTTP 401): the token is expired or not accepted. Return to VIARA and launch the study again." |
| 14 | Session expiration (forced 401) | Expired launch token (`remediation-expired-token`) | 401 → `token-expired` kind; token discarded, relaunch state cleared; patient shell shows "Launch token has expired. Return to VIARA and launch…" (SEC-03, CONFIRMED-FIXED). Fragment stripped after the error. |
| 15 | Network interruption | Mock `/__test/hang` (never responds) | 30 s client timeout; measured **30,102 ms** in the UI with a "timed out" message (run4). An earlier run3 FAIL on this check was my harness bug (the harness measured its own 1.2 s sleep, not the timeout). |
| 16 | Slow network | Mock with artificial latency | "Searching…" indicator shown while the request is in flight (run3 PASS). |
| 17 | Malformed QIDO response | Mock `/__test/bad-json/studies` ("this is not json") | Surfaced as a typed `malformed` error (run3 PASS). |
| 18 | Permission denied | Out-of-scope study fetch / tampered UID against scoped mock | 403; local out-of-scope import refused (0 studies). See doc 26 for the full attack table. |
| 19 | GPU failure / WebGL context loss | `WEBGL_lose_context` probe on the viewport canvas; grep for `webglcontextlost` | **NOT_VERIFIED at runtime** — headless Chromium returned "no gl context" (could not obtain a context to lose); the app stayed mounted, 0 page errors. Statically there is **no** `webglcontextlost`/`webglcontextrestored`/`loseContext` handler anywhere in `apps/viewer/src/` (grep 0 matches) — **A5-08 (P2)**. The MPR WebGL gate is a mount-time capability check only. |
| 20 | Insufficient memory / storage | — | **NOT TESTED.** The LRU eviction path caps tracked cache at 512 MB (see doc 29), but no memory- or disk-exhaustion probe was run. |
| 21 | Failed export | PNG export of the phantom | Succeeded in 71 ms; download received (`viara-export-1.2.826…png`). The failure path (e.g. canvas readback failure, download blocked) was not triggerable headless — **not tested**. |
| 22 | Interrupted import | — | **NOT TESTED** as a mid-flight kill, and there is no cancel affordance to interrupt with — **A5-04**. |
| 23 | App restart (reload) | Reload with a loaded study; reload with a stray corrupt localStorage entry | No crash; workspace is empty after reload (files are session-only — expected); stray corrupt entry tolerated, 0 page errors. |
| 24 | Unexpected shutdown | — | **NOT TESTED** — no crash-recovery probe (no persisted session to recover; annotations persist per study in IndexedDB/localStorage, but recovery after a killed tab was not exercised). |
| 25 | Out-of-range frame input | Type 999 then 0 in the frame input (5-slice series) | Readout stays on the current slice ("Slice 5 / 5") with **no feedback** — PERF-009 still present, **A5-07 (P3)**. |
| 26 | Reload with persisted annotations | Reload after saving annotations | Persistence load failures surface as visible `persistenceError` ("Could not load/save saved annotations: …"); corrupt UID-keyed entries are reported, not skipped silently (code-verified). |

## 2. Error boundaries and exception handling

- **No `ErrorBoundary` exists anywhere in `apps/viewer/src/`** (grep count 0). `main.tsx` renders `<StrictMode><App/></StrictMode>` with no fallback UI. **A5-03 (P2).** No render throw occurred naturally in any headless run (zero page errors across all runs), so the blank-page consequence is inferred from React semantics, not observed — the finding is recorded as a code-inspection finding with that limitation stated.
- DICOMweb errors are typed (`network | http | timeout | malformed | token-expired`) in `dicomweb.ts` and mapped to user-facing messages by the settings panel. Malformed JSON, non-array responses, and missing `StudyInstanceUID` are typed `malformed` errors (code-verified, and the bad-JSON case was observed live).
- Import integrity: `validateDicomIntegrity` refuses no/empty PixelData, offsets past EOF, and declared lengths past EOF (encapsulated: offset-checked only). It does **not** check transfer syntax (A5-01).
- Multiframe files get an explicit warning, not silence (§1 row 9).
- Missing geometry (IPP/IOP/PixelSpacing, including zero/non-finite spacing) is an import-time warning rendered in the MetadataPanel, not silence (DIC-03 remediation; code-verified, panel not opened in this probe).

## 3. Retries, timeouts, cleanup

- **Retries: none anywhere in the DICOMweb/launch fetch paths** (grep `retry` → 0 matches in `dicomweb.ts`/`launchFetch.ts`). A single transient failure fails the search; the only retry is the operator clicking again. **A5-09 (P3).** The renewal loop also has no retry, but that is per the VIARA reference (loop stops on first failure) and is not counted as a defect here.
- **Timeouts:** DICOMweb client default 30 s via AbortController — verified live at 30,102 ms (§1 row 15).
- **Cleanup:** close-study and close-all paths exist (`closeStudy`/`closeAllStudies` in `cleanup.ts`; "Close all" button at `App.tsx:3473` — PERF-008's gap is closed). The LRU cache returns to 0 images after every close (verified across the 10-cycle PERF-006 run). Listener/timer enumeration after close was not performed (no CDP DOMDebugger in this shell) — indirect evidence only.

## 4. Recovery and data integrity

- A failed import never corrupts an already-loaded study: merge (B-02) and dedupe (B-03) were re-verified — a second import merges (3 study headers after phantom + isolation imports) and a duplicate re-import does not double the stack (no `Slice 1 / 10`).
- Reload is safe (empty workspace, no crash) but session-only: loaded files are not restored after reload — by design, but it means an operator who reloads mid-reading loses the loaded studies and must re-import.
- Failed operations do not present partial images as fully loaded, **except A5-01**: the unsupported-transfer-syntax file is presented as a loaded study with a black viewport.
- No fake progress was observed: the import shows no progress at all rather than a fake one (A5-04 is the absence of progress, not fake progress).

## 5. Prior findings in scope — re-check verdicts

| Finding | Verdict | My evidence |
|---|---|---|
| B-06 truncated file | CONFIRMED-FIXED | §1 row 5: explicit error, 0 studies. |
| B-07 no-PixelData | CONFIRMED-FIXED | §1 row 6: explicit error, 0 studies. |
| SEC-03 expired launch token misreported | CONFIRMED-FIXED | §1 row 14: "Launch token has expired…", fragment stripped. |
| PERF-009 out-of-range frame input | STILL FAILING | §1 row 25 / A5-07. |
| PERF-008 close-all missing | CONFIRMED-FIXED | "Close all" button exists and is wired; used by the harness. |
| PERF-010 banner count | CONFIRMED-FIXED | Import error area now uses the generic header "Some files could not be imported:" (observed in run3 clean probes). |
| PERF-011 VR warning suppression | CONFIRMED-FIXED | Zero console errors (excluding the known dicom-parser VR warnings) across all runs, including the eviction run. |

## 6. New findings in this phase

| ID | Sev | Finding |
|---|---|---|
| A5-01 | P1 | Unsupported transfer syntax imports as a normal study with a silent black viewport (main import path has no transfer-syntax check). |
| A5-03 | P2 | No React error boundary anywhere; a render throw blanks the whole app with no fallback UI. |
| A5-04 | P2 | Import has no progress indicator and no cancel (sequential parse loop, only an "Importing…" label). |
| A5-07 | P3 | Out-of-range frame input silently ignored (PERF-009 still present). |
| A5-08 | P2 | No WebGL context-loss handling (no listener; runtime behaviour unverified headless). |
| A5-09 | P3 | No retry on transient DICOMweb failures (single attempt; manual re-click only). |

Full reproduction steps, baseline evidence, impact, and proposed corrections: `audit/findings/w5.csv`.

## 7. NOT_VERIFIED (Phase 10)

- WebGL context-loss / GPU failure handling at runtime (could not obtain a GL context to lose headless; no handler in code — A5-08).
- Insufficient memory/storage exhaustion behaviour (no probe run).
- Interrupted import mid-flight (no cancel exists to test with; browser-kill mid-import not attempted).
- Failed-export path (export succeeded in every run; failure not triggerable headless).
- Unexpected-shutdown / crash recovery (no persisted session to recover; tab-kill recovery not exercised).
- Whether the missing-metadata warnings actually render in the MetadataPanel (code-verified only; the panel was not opened in the missing-IPP/zero-spacing probes).
- Patient-mode behaviour at the 600 s session expiry (renewal does not run in patient mode by design; expiry is discovered only on the next request — not exercised).
