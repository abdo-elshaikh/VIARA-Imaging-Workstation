# Independent Performance Benchmark — Workstream D (PERF)

**Auditor:** independent subagent (did not build the viewer). **Date:** 2026-12-01.
**Project:** `~/workspace/VIARA-Imaging-Workstation/` (VIARA Imaging Workstation, standalone viewer).
**Scope audited:** `apps/viewer/`, `apps/desktop/`, `datasets/`, `tests/`, `deployment/`, `docs/`.
`references/VIARA-RCMS/` was **not** run, built, or imported — read-only reference only, per task rules.
**No source file was fixed or edited.** All verification was by execution against a fresh build.

## 0. Baseline (machine context — every number below is conditioned on this)

| Item | Value |
|---|---|
| VM | Ubuntu 24.04.5, 4 vCPU, 7.7 GB RAM, **no GPU**, **no Docker**, Node v24.22.1 |
| Browser | Headless Chromium, Playwright `chromium-1255` (`~/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome`), launched `--no-sandbox --disable-gpu --use-gl=angle --use-angle=swiftshader` (software rendering). **Never** `/opt/meta-chromium/chrome`. Viewport 1400×900 |
| App served | Production `dist/` over HTTP (`python3 -m http.server`), **never** `file://` |
| Mock PACS | `apps/viewer/tests/mock-dicomweb-server.mjs` only (unscoped + scoped modes). **No live PACS, no live VIARA gateway** |
| Build reproduced by auditor | `cd apps/viewer && npm run build` — see PERF-012 |
| Harness | `tests/headless/independent-audit/audit-d-harness.mjs` (main run), `audit-d-followup.mjs` (WADO/timeout corrections), `audit-d-cdp.mjs` (CDP listener attempt). Raw log: `docs/validation/independent-audit/audit-d-results.json` |

**Methodology note — interrupted first run.** The first harness run (ports 4173/8043/8052) was killed mid-run when a parallel auditor's harness ran its port preflight (`fuser -k 4173/tcp 8043/tcp`) and took the ports. No result was fabricated from it. The harness was re-run to completion on distinct ports (dist :4181, mock :8051, scoped mock :8052). The partial first-run numbers are cited only where they corroborate load variance (mounts 2983–4583 ms, 200-slice import 2143 ms under concurrent load; cache series identical: 5/8/11/12 images at slices 50/100/150/200).

**Claims checked against:** `PROJECT_EXECUTION_STATE.md`, `docs/validation/evidence-register.md`,
`docs/delivery/handover.md`, `deployment/README.md`,
`artifacts/validation/milestone-f-evidence-note.md`,
`artifacts/validation/milestone-g2-deployment-validation.md`, `apps/viewer/README.md`.
Key claims under test: 200-slice import **1,366 ms**; cache **3 images at slice 100** (`0.0 MB / 512 MB`);
rapid navigation settles on last slice; CT protocol MPR visible **166 ms**; first paint **92–144 ms**,
time-to-mount **547–672 ms** (modes note); 512 MB LRU budget; 30 s DICOMweb timeout; Gate 7 NOT_VERIFIED.

## 1. Measured-numbers table (auditor-measured, this VM)

| # | Measurement | Claimed | Auditor-measured (quiet VM unless noted) | Verdict |
|---|---|---|---|---|
| M1 | Production build (`npm run build`) | ~26–28 s; bundle 4,759,167 B, md5 `2b25a8e5…` | **47.6 s wall** (tsc + vite; vite itself 33.53 s); bundle **4,759,167 B, md5 `2b25a8e5181ac78b2b3aa70988f3bc05`** — byte-identical; gzip 1,348,889 B; `dist/` 9.7 MB | Size/hash **agree exactly**; wall time varies with VM load |
| M2 | Time to "Viewer ready" (wall, 3 cold loads, quiet VM) | — (no wall budget declared) | **1496, 1711, 2310 ms** (loaded VM run 1: 2983, 3946, 4583 ms) | Passes the only declared budget (10 s first-image) by a wide margin; load-sensitive |
| M3 | `__viaraEntryTiming.timeToMountMs` | 547–672 ms (modes note) | **806, 1019, 1095 ms** (loaded run 1: 1604, 1997, 2700 ms) | **Does not reproduce** — see PERF-002 |
| M4 | `firstPaintMs` (paint entry) | 92–144 ms (modes note) | **120, 196, 220 ms** (loaded run 1: 212, 308, 460 ms) | Does not reproduce (1 of 3 runs in range) — see PERF-002 |
| M5 | `timeToFirstPaintMs` (derived) | — | **−277, −365, −498 ms** in every run (run 1: −611 to −779 ms) | **Always negative** — see PERF-002 |
| M6 | Baseline JS heap after mount | — | `performance.memory` used **20.2 MB** (total 23.4 MB, limit 4063 MB); cache `0.0 MB / 512 MB · 0 images`; 0 page errors | Baseline established |
| M7 | 5-slice phantom import | 258 ms (F-check, volume phantom 24 files) | **574 ms** (5 files, slice 1/5); cache `0.1 MB · 1 image`; heap 21.9 MB | Same order; not directly comparable (different file count) |
| M8 | 200-slice series import | **1,366 ms** | **1498 ms** (quiet); 2143 ms under concurrent load | **Agrees within ~10% quiet** (57% under load — load, not product) |
| M9 | Cache after 200-slice import | 2 images (H1 fix) | **`0.1 MB · 2 images`** | **Agrees exactly** |
| M10 | Cache at slice 50 / 100 / 150 / 200 (1.5 s settle each) | 3 images at slice 100 | **5 / 8 / 11 / 12 images**; `0.2 MB` throughout | **Disagrees**: 8, not 3, at slice 100 (see §2) |
| M11 | Cache after navigating 200→199→100 | — | 15 images at 199; **17 images** back at 100 (`0.3 MB`) | Cache is cumulative, never shrinks on navigation |
| M12 | Rapid navigation (10 frame fills in ~1 s, ending 77) | settles on last slice | Settled **Slice 77/200 in 942 ms**; cache jumped **17 → 41 images** (`0.4 MB`) | Settles correctly; prefetch bloat — see PERF-004 |
| M13 | Cache/memory before close (200-slice, slice 100) | — | Cache `0.4 MB · 41 images`; heap used **26.8 MB** (total 39.1 MB) | — |
| M14 | Close study: cache / heap at 0 s / 5 s / 30 s | "return-to-baseline" NOT_VERIFIED in prior work | Cache **41 → 1 image** (`0.1 MB`, still-open phantom study's image — correct, see §3); heap used **27.6 → 27.8 → 19.2 MB**; total heap **39.1 → 20.0 MB**; **0 network requests in 30 s after close** | Heap **returns to baseline (~20 MB) by 30 s at this scale**; cache accounting correct per-study |
| M15 | Reload after close | no leaked state | 0 study headers; cache `0.0 MB · 0 images`; heap 23.7 MB | **No leaked study** |
| M16 | Open/close same study 10× | — | Imports **55–202 ms** each; cache **0 images after every close**; 0 page errors; heap total grew **30.5 → 58.3 MB**, used **32.6 MB** at end | See PERF-006 |
| M17 | DICOMweb QIDO via UI (mock :8051) | 4 studies | **"Server reachable — 4 studie(s) found"** incl. Phantom^Test, 6 instances | **Agrees** |
| M18 | DICOMweb bad-token via UI | 401 shown | Panel: "DICOMweb server rejected t…" (401/token-expired wording) | **Agrees** |
| M19 | Scoped mock direct fetch (port :8052) | 401/403/empty-browse | No token **401**; wrong token **401** `INVALID_ACCESS_TOKEN`; expired token **401** `TOKEN_EXPIRED`; in-scope query **200**; out-of-scope query **403**; out-of-scope series path **403**; valid token + bare browse **200 `[]`** + header `X-VIARA-DICOMweb-Scoped: empty-study-browse`; renew **200** `{viewerToken: mock-renewed-token}` | **Agrees — mock scope contract holds** |
| M20 | WADO-RS frame / whole instance | — | Frame **200, `application/octet-stream`, 131,072 B** (= 256×256×2, exact); whole instance **200, `application/dicom`, 132,160 B**; instances list **5** | **Verified** (corrects an initial harness FAIL that was my truncation bug — see PERF-014) |
| M21 | DICOMweb 30 s timeout in real UI | 30 s default | **30,438 ms** to "Request timed out — the se…" panel message (base URL pointed at mock `/__test/hang`) | **Verified in the browser** |
| M22 | Expired-token launch (fake JWT, exp −1 h) | `token-expired`, no token left in URL | Banner "Launch token has expired…", **fragment stripped, `sessionStorage` token absent** | **Agrees** |
| M23 | Out-of-scope local import under valid launch | refused at import | **0 studies loaded**; banner "Skipped 2 out-of-scope studies in launched mode…" with both UIDs | **Agrees** (banner count label wrong — see PERF-010) |
| M24 | Desktop packaged binary (`release/linux-unpacked/viara-desktop`) | smoke/mount/pack PASS (source shell) | Launched headless under Xvfb, exit 0 in ~12 s: `DESKTOP_SMOKE_TEST_RESULT {mounted:true, pageErrors:[], readyTextIncludesViewerReady:true, modeFlagInUrl:true, preloadBridgePresent:true}`; packaged `viewer-dist` bundle md5 **matches current build** | **Verified for the unpacked binary**; installer still absent — see PERF-007 |
| M25 | Duplicate import (same 5 files twice in one batch) | — | Stack becomes **Slice 1 / 10** (was 1/5), no warning | **Defect** — see PERF-001 |
| M26 | Frame input 999 / 0 | — | Stays on current slice (5/10), no error, no clamp message | See PERF-009 |
| M27 | WW = 1 / WW = 100000 | — | Applied, no crash (`WW 1 / WL 40`, `WW 100000 / WL 40`) | Pass (no validation cap; rendering did not crash) |
| M28 | Non-DICOM import (`.txt` + 0-byte `.dcm`) | per-file errors | **"2 file(s) could not be imported"** with per-file `dicomParser.readFixedString: attempt to read past end of buffer`; 0 page errors | **Pass — clean errors** |
| M29 | Distance drawn then reload | persistence (C1) | Readout **"Distance: 51.0 mm"** before reload; after reload 0 studies (correct — files are session-only); re-import merges saved records by id (code path verified, `App.tsx:2410+`) | **Inconclusive as a UI observation** (see NOT_VERIFIED); C-check 31/31 already covers persistence |
| M30 | Console errors at end of full run | "zero console errors" (prior checks, filtered) | **0 page errors**; console errors: **~55× "Invalid vr type ox - using OW"** (dicom-parser, every decode) + expected 401/403 resource errors from the auth tests + 1 aborted `/__test/hang` request | See PERF-011 |

## 2. Performance findings (what the numbers mean)

- **Import and mount are fast at this scale and reproduce.** 200-slice import 1498 ms vs claimed 1366 ms is within normal VM variance (2143 ms when another auditor's harness ran concurrently). Bundle size/hash reproduce byte-identically (PERF-012).
- **The cache counter is cumulative, not a window.** At slice 100 the F-check claimed 3 images; I measured **8 images** in two independent runs (and 5/11/12 at 50/150/200). The difference is real, not noise: each navigation records the shown image **plus 2 prefetched neighbours**, and nothing is ever evicted below the 512 MB budget, so the count only grows (17 after a 200→199→100 walk, 41 after rapid navigation). The F-check's "3 images" was presumably measured on a fresh import navigated once to 100; my path navigated 1→50→100, accumulating 2 (import) + 3 + 3 = 8. Both are consistent with the same code — the claim is **path-dependent and therefore not a stable benchmark**. The 512 MB budget itself was exercised to at most **0.4 MB (0.08%)**; LRU eviction never fired in any browser run (PERF-003).
- **Memory does return toward baseline after close — at toy scale.** Heap used fell 27.6 → 19.2 MB by 30 s after closing the 200-slice study, total heap 39.1 → 20.0 MB, and zero network requests followed the close. That is the first browser memory measurement for close-study in this project (prior status: NOT_VERIFIED). It is **not** a memory claim at scale: images here are 64×64 (8 KB each); a 512×512 clinical series is 64× the bytes per image.

## 3. Memory + resource cleanup (detail)

Close-study (single active study) removed the closed study's 41 LRU entries; the **1 remaining image** was the still-open 5-slice phantom study, which is correct per-study behaviour (`App.tsx:2204 handleCloseStudy`, `lib/cleanup.ts:closeStudy`) — my harness's initial "expect 0" assertion was wrong, not the product. Reload after close showed 0 studies and a 0-image cache: no leaked study state. The 10× open/close cycles returned the cache to 0 every time, but total JS heap grew 30.5 → 58.3 MB across the cycles with cache at 0 (PERF-006 — leak vs deferred GC unresolved). Listener/timer enumeration after close could **not** be performed: Playwright's CDP session in this headless shell has no `DOMDebugger` domain (`'DOMDebugger.enable' wasn't found`; `getEventListeners` → invalid parameters). Indirect evidence only: 0 requests in 30 s post-close, no page errors, cache 0 after reload.

## 4. DICOMweb vs mock server (what the mock proves)

Proven against the mock (real client in the real UI + direct fetch): QIDO study search (4 studies), series/instance listing, WADO frame (131,072 B exact) and whole-instance retrieval (132,160 B, `application/dicom`), bad-token 401 surfaced in the UI, scoped-mode 401 (no/wrong/expired token) and 403 (out-of-scope study and series path), scoped empty-browse 200 + `X-VIARA-DICOMweb-Scoped: empty-study-browse`, renewal 200, and the **30 s client timeout in the browser (30,438 ms)**. What only a live PACS/gateway could prove (NOT_VERIFIED): real Orthanc/PACS QIDO/WADO behaviour, compressed transfer syntaxes, the real VIARA gateway's token issuance/renewal/scope enforcement, the `pacs_viewer_token` cookie discrepancy, CORS from a cross-origin viewer, and any behaviour on real clinical series. The mock serves only the 4 synthetic studies (phantom, ROI, 2 isolation) with Implicit VR LE uncompressed pixels.

## 5. Installation / upgrade / rollback verification (static only — no Docker in this VM)

| Check | Method | Result |
|---|---|---|
| `deployment/docker-compose.yml` parses | `yaml.safe_load` (PyYAML 6.0.1) | PASS — 3 services (`viewer`, `orthanc`, `mock-gateway` under profile `mock`); all ports `127.0.0.1:`-bound (8080/4242/8042/8043); `ORTHANC_PASSWORD` required via `:?`; named volume `orthanc-test-data` |
| Compose image tags | Read | `orthancteam/orthanc:24.3.5-full`, `node:24-alpine`, viewer image `viara-viewer:test` (built, not pulled); healthchecks use `wget` (present in both alpine images) |
| Dockerfile (multi-stage, user, ports, COPY) | Read + existence check of every COPY source | PASS on structure: `node:24-alpine` build (`npm ci` + `npm run build`, asserts `dist/index.html` + `dist/config.json` exist), `nginx:1.27-alpine` serve, `USER nginx`, `EXPOSE 8080`, healthcheck. **Every COPY source exists** (`apps/viewer/package.json`, `package-lock.json`, `index.html`, `tsconfig.json`, `vite.config.ts`, `public/`, `src/`, `deployment/nginx/*`). No `.dockerignore` — build context includes the 161 MB `references/VIARA-RCMS/` clone (Dockerfile comment acknowledges this; first build is slower, no correctness impact) |
| `deployment/nginx/40-viara-config.sh` | `sh -n` + 5 executed render cases against a stubbed template/target | `sh -n` PASS. Cases: no env → valid JSON (empty base, `[]`, `web`); mock URL + 2 origins + `patient` → valid JSON; `&`/`|` in URL + bogus mode → valid JSON, mode falls back to `web`; uppercase `DESKTOP` → `desktop`. **FAIL cases: `"` or a raw tab in `VIEWER_DICOMWEB_BASE_URL` → INVALID JSON** (PERF-005) |
| `deployment/scripts/load-synthetic-datasets.sh` | `sh -n` + read | `sh -n` PASS. Uploads `datasets/synthetic-*/**/*.dcm` via `curl -u user:pass …/instances`; fails loudly if any upload fails; safe to re-run (Orthanc dedupes by SOP UID). Never executed (no Orthanc) |
| `deployment/README.md` steps vs actual files | Check each named file/command | All named files exist, **including `deployment/.env.example`** (hidden file; a plain `ls` misses it). Commands (`docker compose … up --build`, `curl …/config.json`, loader script) are consistent with the compose file. README honestly states the package was never run |
| `deployment/nginx/nginx.conf` + `security-headers.conf` | Read only | Structure sound (SPA fallback, hashed assets `immutable`, `index.html` no-cache, `config.json` no-store, CSP with load-bearing `worker-src 'self' blob:` and `script-src 'wasm-unsafe-eval'`). **Syntax never checked: no nginx binary in this VM (`nginx -t` NOT_VERIFIED)** |
| Desktop `pack:linux` output | Inspect `apps/desktop/release/` + launch binary | `release/linux-unpacked/viara-desktop` (224 MB) **launches headless under Xvfb and smoke-passes** (M24); `viewer-dist` inside matches the current build md5. **But no distributable exists**: no `.AppImage`, no `.deb` (the configured linux targets), no Windows NSIS `.exe` installer — only `--dir` unpacked trees plus a 118 MB `viara-desktop-0.1.0-x64.nsis.7z` electron-builder intermediate (PERF-007) |
| Upgrade / rollback | Search docs + deployment README | **No upgrade or rollback procedure exists anywhere** (deployment README: only up/down/rebuild; `down -v` deletes Orthanc test data with no backup/restore step; desktop README + `docs/delivery/desktop-framework-decision.md` both record upgrade/rollback as untested). Nothing to execute without Docker/an installer — see NOT_VERIFIED |

**Not verified (Docker):** Dockerfile build, compose stack up, viewer serving from nginx, study load through the stack, `nginx -t`, hadolint, Orthanc DICOMweb plugin presence in `24.3.5-full`, VIARA gateway DICOMweb root path + CORS, CSP headers actually served. Each is NOT_VERIFIED because there is no Docker in this VM — not because it failed.

## 6. Adversarial + boundary results (auditor's own cases, headless)

| Case | Actual behaviour | Verdict |
|---|---|---|
| Empty / non-DICOM import (`.txt` + 0-byte `.dcm`) | Clean per-file errors, no crash, 0 page errors | PASS |
| Rapid open/close same study 10× | Every cycle settles, cache 0 after each close, 0 page errors; heap total grows (PERF-006) | PASS with caveat |
| Reload mid-measurement (51.0 mm distance drawn, reload, re-import) | No crash; 0 studies after reload (correct); measurement merge on re-import is by record id in code (`App.tsx:2410+`) and covered by C-check 31/31 | **Inconclusive as a UI observation** — my harness asserted on a truncated excerpt with a loose regex; do not cite this run as persistence proof |
| Expired-token launch | Explicit `token-expired` banner, fragment stripped, no token in `sessionStorage` | PASS |
| Token for another study (valid launch for phantom UID, import isolation files) | 0 studies loaded; "Skipped 2 out-of-scope studies…" with both UIDs | PASS (banner count label wrong — PERF-010) |
| Scroll beyond last slice (frame 999, then 0) | Silently stays on current slice, no error | PASS with note (PERF-009) |
| Window/level extremes (WW=1, WW=100000) | Applied, no crash | PASS |
| Import same file twice (5 files × 2 in one batch) | Stack doubles to **10 slices**, no warning | **FAIL** — PERF-001 |

## 7. Unsupported-feature visibility (UI + docs)

| Feature | Stated in the UI? | Stated in docs? |
|---|---|---|
| Not for diagnostic use | **Yes, prominently** — app header on every mode: "MVP — NOT FOR DIAGNOSTIC USE"; Export PNG panel: "NON-DIAGNOSTIC — derived image"; Segmentation panel: "Segmentation overlay is a visual aid — not for diagnostic use." | Yes — handover §6/§8, README, evidence register Gate 8 FAIL |
| DICOM SEG export | No UI mention (there is no SEG button to mislead) | Yes — viewer README + handover: "DICOM SEG export: NOT built… JSON is the export" |
| STOW-RS upload / DICOM print / SR export | Silently absent from UI | Yes — listed out of scope in handover §1, `docs/delivery/modes.md:168-170` ("No mode has: AI, PET SUV, mammography, DICOM SEG/SR export, STOW-RS upload, DICOM print, DIMSE, deformable registration") |
| PET SUV quantification | Silently absent from UI | Yes — out of scope (same sources) |
| Mammography | Silently absent from UI | Yes — out of scope |
| AI / AI-assisted diagnosis | Silently absent from UI | Yes — out of scope |
| Deformable registration | **Yes in UI** — Registration panel: "Rigid registration only — rotation + translation, no deformable registration." | Yes |
| DIMSE (C-STORE/C-FIND/C-MOVE) | Silently absent; DICOMweb panel states "No Orthanc REST, no hardcoded credentials" and "WADO-RS retrieval … is implemented in lib/dicomweb.ts" | Yes — out of scope |

**Assessment:** the diagnostic-use disclaimer is visible where it matters (persistent header + export + segmentation). The rest are stated in docs but **silently absent from the UI** — which is honest (no fake capability is offered) but means a user exploring the UI alone cannot tell what is deliberately unsupported vs merely undiscovered. That is a documentation/UX gap, not a functional defect; no finding is raised for it beyond this table (the one UI-visible gap is covered by PERF-010's banner wording).

## 8. Findings

### PERF-001 — Duplicate SOP import silently doubles the stack
- **Severity:** HIGH
- **Affected feature:** Local DICOM import / study grouping (stack integrity)
- **Affected implementation files:** `apps/viewer/src/lib/dicom.ts` (`groupIntoStudies`, `series.images.push(img)` — no SOP-UID dedupe), `apps/viewer/src/App.tsx:2361` (`groupIntoStudies(parsed)` on the import batch; a new import replaces studies, so the duplicates land in one series)
- **Reproduction steps:** 1. Serve `dist/` on HTTP, open the viewer headless. 2. `setInputFiles` with the 5 phantom files **twice in one batch** (10 file entries, 5 unique SOP UIDs). 3. Read the slice readout.
- **Actual result:** Readout `Slice 1 / 10` (was `Slice 1 / 5`); one study, no duplicate warning, no error. Each slice now appears twice in the stack (cine traverses duplicates; slice counts and any per-slice counting are wrong).
- **Expected result:** Second copy of each SOP Instance UID is skipped (or the import reports "5 duplicate file(s) skipped") and the stack stays at 5 slices.
- **Evidence:** `audit-d-results.json` entry `ADV-duplicate-import` ("studies=1 slice=Slice 1 / 10 · WW 400 / WL 40 cache=Cache 0.3 MB / 512 MB · 2 images body-has-duplicate-warning=false"); screenshot `docs/validation/independent-audit/audit-d-screenshots/adv-duplicate.png`; code `apps/viewer/src/lib/dicom.ts:215` (unconditional push), `apps/viewer/src/App.tsx:2361`.
- **Clinical or operational impact:** A user re-selecting a folder, or a folder containing a file twice, silently gets a doubled stack: wrong slice counts, duplicated frames in cine, and measurements keyed by imageId colliding across the two copies of the same SOP. In a diagnostic-adjacent workflow this is a data-integrity defect.
- **Required remediation:** Deduplicate by SOP Instance UID at import (in `groupIntoStudies` or in the App import path), keep the first copy, and surface a "duplicate file(s) skipped" count in the import-errors area.
- **Release-blocking:** **Yes.**

### PERF-002 — Entry-timing metrics are incoherent; claimed first-paint / time-to-mount do not reproduce
- **Severity:** HIGH
- **Affected feature:** Web Viewer entry performance measurement (`window.__viaraEntryTiming`, modes-check M2)
- **Affected implementation files:** `apps/viewer/src/lib/entryTiming.ts` (`getEntryTiming`: `timeToFirstPaintMs = firstPaintMs - moduleInitMs`), `apps/viewer/src/main.tsx` (records first paint), `apps/viewer/src/App.tsx` (`recordMount`/`publishEntryTiming`)
- **Reproduction steps:** 1. Cold-load `http://localhost:<port>/` 3× in fresh browser contexts. 2. Read `window.__viaraEntryTiming` and `performance.getEntriesByType('paint')`.
- **Actual result:** Quiet VM, 3 runs: `firstPaintMs` **120 / 196 / 220 ms**, `timeToMountMs` **806 / 1019 / 1095 ms**, `moduleInitMs` 397–718 ms, and `timeToFirstPaintMs` **−277 / −365 / −498 ms** in every run. Under concurrent load (run 1): first paint 212–460 ms, time-to-mount 1604–2700 ms.
- **Expected result:** If the modes note's numbers are the benchmark — first paint 92–144 ms, time-to-mount 547–672 ms — a re-run on the same VM should land in or near those ranges, and a derived "time to first paint" must never be negative.
- **Evidence:** `audit-d-results.json` entries `PERF-mount-3runs`, `PERF-first-paint-claim-check` (both runs). Root cause is definitional: paint entries are navigation-relative, so the *pre-JS shell* paints (120–220 ms) before the 4.7 MB bundle is even imported (`moduleInitMs` 397–1185 ms); `firstPaintMs − moduleInitMs` is therefore negative by construction, and "first paint 92–144 ms" measures the empty HTML shell, not the viewer rendering. `timeToMountMs` (module import → mount) is the honest number and it is 20–60% above the claimed range even on a quiet VM.
- **Clinical or operational impact:** None on image rendering. But the headline performance evidence for the Web Viewer (modes-check M2) does not measure what it claims, so no first-paint or mount claim can be relied on for Gate 7 or for hardware-tier decisions.
- **Required remediation:** Redefine the metric: report `firstPaintMs` only as the shell paint (label it as such), and gate on `timeToMountMs` (and/or first-contentful-paint, 1376–3084 ms here) with a re-baselined budget measured on a quiet VM; fix or drop the negative `timeToFirstPaintMs` derivation.
- **Release-blocking:** **No** for viewer function; **Yes** for any Gate 7 performance claim that cites these numbers.

### PERF-003 — 512 MB LRU cache budget and eviction are never exercised in the browser
- **Severity:** MEDIUM
- **Affected feature:** F4 LRU image cache / prefetch (`Cache … / 512 MB · N images`)
- **Affected implementation files:** `apps/viewer/src/lib/cache.ts` (`LruImageCache`, `DEFAULT_CACHE_BUDGET_BYTES = 512 MB`), `apps/viewer/src/App.tsx:1063` (`recordImageLoaded`), `apps/viewer/src/App.tsx:1081` (`prefetchAround`), `apps/viewer/src/App.tsx:3156` (cache status line)
- **Reproduction steps:** Import the 200-slice series, navigate 1→50→100→150→200→199→100, then 10 rapid fills; read `.cache-status` after each step.
- **Actual result:** Peak cache observed **0.4 MB / 512 MB · 41 images** — 0.08% of budget. The eviction branch (`removeImageLoadObject` on evicted ids) never fires; the counter only ever grows within a study (2 → 5 → 8 → 11 → 12 → 15 → 17 → 41). The unit tests (`cache.test.ts`, 22 tests) prove the pure LRU math, not the browser wiring at budget.
- **Expected result:** A benchmark that actually approaches the budget (or a smaller test budget) demonstrating eviction fires, the counter falls, and the viewport keeps working — or an explicit statement that the budget is unproven in-browser.
- **Evidence:** `audit-d-results.json` M9–M12; `artifacts/validation/milestone-f-evidence-note.md` itself concedes "200 slices × 8 KB ≈ 1.6 MB total at this scale — the 512 MB budget is far from exercised".
- **Clinical or operational impact:** At clinical scale (512×512×2 B ≈ 0.5 MB/image) 512 MB holds ~1000 images — a large CT could hit eviction mid-study. Until eviction is observed in a browser, the "512 MB budget protects memory" claim is unproven and a runaway-cache failure mode is untested.
- **Required remediation:** Run a scale benchmark (1000+ slices of 512×512, or a temporarily reduced budget in a test build) and record eviction firing, counter behaviour, and render continuity; then set the hardware tiers.
- **Release-blocking:** **Yes** for Gate 7 (performance budgets evaluated); no for the prototype as-is.

### PERF-004 — Rapid navigation prefetches transient slices; the cache fills with slices never viewed
- **Severity:** MEDIUM
- **Affected feature:** F4 prefetch (max 2, scroll direction) + stale-load tokens
- **Affected implementation files:** `apps/viewer/src/App.tsx:1081` (`prefetchAround`), `apps/viewer/src/App.tsx:1104` (`handleFrameChange`), `apps/viewer/src/lib/cache.ts` (`isLoadStale`, `PrefetchPlanner`)
- **Reproduction steps:** Load the 200-slice series, navigate to slice 100 (cache 17 images), then fill the frame input 10 times in ~1 s (10, 60, 120, 180, 30, 90, 150, 200, 5, 77).
- **Actual result:** Viewport correctly settles on Slice 77/200 in 942 ms, but the cache grows **17 → 41 images**. The stale-load token check (`isLoadStale`) cannot prevent this at this scale: 8 KB images load faster than the next navigation arrives, so each transient slice's prefetch lands before it can be invalidated.
- **Expected result:** Prefetches for abandoned navigations are dropped (or at least not recorded in the LRU), so rapid scrolling does not accumulate ~2.4 cached images per transient slice.
- **Evidence:** `audit-d-results.json` `PERF-rapid-nav-10fills`; code `apps/viewer/src/App.tsx:1090-1100` (fire-and-forget `loadImage().then(recordImageLoaded)` guarded only by the token check at completion).
- **Clinical or operational impact:** On clinical-size images the same pattern fills the cache with unviewed slices and brings the (unproven) eviction path into play sooner; it also wastes decode work during fast scrolling.
- **Required remediation:** Debounce prefetch until navigation settles (e.g. only prefetch from the *settled* frame), or check staleness before `recordImageLoaded` against the *navigation* token rather than the prefetch token.
- **Release-blocking:** **No.**

### PERF-005 — Deployment entrypoint renders invalid JSON for `"` / control characters in `VIEWER_DICOMWEB_BASE_URL`
- **Severity:** MEDIUM
- **Affected feature:** Deployment runtime config (`config.json` rendered at container start)
- **Affected implementation files:** `deployment/nginx/40-viara-config.sh` (only `sed_escape` is applied to `BASE_URL`; origins get JSON escaping, the base URL does not), `deployment/nginx/config.json.template`
- **Reproduction steps:** Copy the script + template to a scratch dir, point `CONFIG_TEMPLATE`/`CONFIG_TARGET` at them, run with `VIEWER_DICOMWEB_BASE_URL='http://x/"><script>'` (or a URL containing a raw tab).
- **Actual result:** Output is **invalid JSON** (`json.load` fails: `Expecting ',' delimiter` for `"`, `Invalid control character` for tab). A backslash is worse in the other direction: `http://x/\nfoo` renders as *valid* JSON whose decoded value contains a real newline — the URL is silently corrupted. The viewer then falls back silently (`loadRuntimeConfig` never throws; a missing/invalid `config.json` is a silent no-op), so the deployment serves the wrong/no gateway URL with no error.
- **Expected result:** Any env value renders valid JSON (JSON-escape the base URL the same way origins are escaped), or the script fails loudly at container start.
- **Evidence:** `docs/validation/independent-audit/deploy-scratch/` (script copy + template); executed cases: case1 (no env) valid, case2 (mock + origins + patient) valid, case3 (`&`/`|` + bogus mode) valid with mode→`web`, **case4 (`"`) INVALID JSON**, backslash-n valid-but-corrupted, tab INVALID JSON, case5 uppercase `DESKTOP` → `desktop` valid.
- **Clinical or operational impact:** A test deployment pointed at a gateway URL containing a quote/tab silently gets no gateway configured; the viewer then shows "no study" / connection errors with no indication the container rendered a broken `config.json`. Env values are operator-controlled, so exploitability is low — this is a robustness defect, not a security hole.
- **Required remediation:** JSON-escape `VIEWER_DICOMWEB_BASE_URL` (and `VIEWER_MODE`) before `sed` substitution, and add a `python3 -m json.tool` / `jq` validation step in the entrypoint that exits non-zero on invalid output.
- **Release-blocking:** **No** for the loopback test deployment; **Yes** if this script is ever reused as a production deployment template.

### PERF-006 — JS heap grows across 10 open/close cycles; a leak cannot be distinguished from deferred GC
- **Severity:** MEDIUM
- **Affected feature:** Study open/close lifecycle, resource cleanup (B7)
- **Affected implementation files:** `apps/viewer/src/App.tsx:2204` (`handleCloseStudy`), `apps/viewer/src/lib/cleanup.ts`
- **Reproduction steps:** Import the 5-slice phantom, close the study, repeat 10×; sample `performance.memory` before the loop and after cycle 10.
- **Actual result:** Cache returns to **0 images after every close** (correct), but total JS heap grows **30.5 → 58.3 MB** and used heap ends at **32.6 MB** (baseline after mount was ~20 MB). No page errors.
- **Expected result:** After forced GC, heap returns near the post-mount baseline; or a documented measurement showing the growth is retained-but-collectable.
- **Evidence:** `audit-d-results.json` `ADV-open-close-10x` (per-cycle imports 55–202 ms, all `sliceGone:true`) and `PERF-reload-after-close` (heap 23.7 MB after reload). Note the counter-evidence: after a single 200-slice close, heap *did* fall to 19.2 MB by 30 s (M14) — GC does run; the 10-cycle growth may be deferred collection.
- **Clinical or operational impact:** If it is a real leak (retained viewports, listeners, or Cornerstone cache entries — `wadouri.fileManager.remove` is deliberately *not* called on close, per `cleanup.ts` header), long sessions opening many studies would grow memory until the tab slows or crashes. Unproven either way.
- **Required remediation:** Re-run the 10× cycle with `--js-flags=--expose-gc` and a forced `gc()` before each sample (plus a heap snapshot diff if growth persists) to separate leak from deferred GC; if a leak is confirmed, fix the retained references.
- **Release-blocking:** **No** (unproven); becomes release-blocking if forced-GC measurement confirms retention.

### PERF-007 — No installers and no upgrade/rollback procedure exist (Gate 7)
- **Severity:** MEDIUM
- **Affected feature:** Desktop distribution + deployment lifecycle (install / upgrade / rollback)
- **Affected implementation files:** `apps/desktop/package.json` (linux target `AppImage, deb`; win target `nsis`), `apps/desktop/release/` (contents), `deployment/README.md` (no upgrade/rollback section), `docs/delivery/desktop-framework-decision.md:157-159`
- **Reproduction steps:** 1. List `apps/desktop/release/` and search `apps/desktop` for `*.AppImage`, `*.deb`, `*-setup.exe`. 2. Search `deployment/README.md` and `docs/delivery/` for upgrade/rollback procedures.
- **Actual result:** `release/` contains only `linux-unpacked/`, `win-unpacked/`, `viara-desktop-0.1.0-x64.nsis.7z` (118 MB electron-builder intermediate — not an installer) and `builder-debug.yml`. **No `.AppImage`, no `.deb`, no NSIS `.exe` installer.** The unpacked Linux binary itself works (PERF-013). No upgrade or rollback procedure is documented anywhere; the deployment README's only destructive step is `docker compose down -v`, which deletes Orthanc test data with no backup/restore step.
- **Expected result:** The configured distributables exist and install/upgrade/rollback are each executed once (install v0.1.0 → upgrade → roll back, data intact), or Gate 7 stays NOT_VERIFIED on these items.
- **Evidence:** `find apps/desktop -name '*.AppImage' -o -name '*.deb' -o -name '*-setup.exe'` → no results outside unpacked dirs; `grep -rn upgrade|rollback deployment/README.md apps/desktop/README.md` → only the statements that they are untested (desktop README:151-152, desktop-framework-decision.md:157-159).
- **Clinical or operational impact:** There is no supported way to install the desktop app on a user's machine, update it, or roll it back if an update breaks — a deployment cannot be operated or recovered. This is the same gap the handover already records; my check confirms it is still true after the three-mode phase.
- **Required remediation:** Produce the configured distributables (`dist:linux` AppImage/deb; `dist:win-installer` NSIS `.exe` on a Windows/Wine host), test install → upgrade → rollback with data intact, and document a deployment upgrade/rollback runbook (including an Orthanc data backup before `down -v`).
- **Release-blocking:** **Yes** for any deployed release (desktop or Docker-host).

### PERF-008 — No Close-all control in the UI; the close-all path is unit-tested only
- **Severity:** LOW
- **Affected feature:** Study close / resource cleanup (B7)
- **Affected implementation files:** `apps/viewer/src/App.tsx:2974` (only a "Close study" button exists), `apps/viewer/src/lib/cleanup.ts:178` (`closeAllStudies` — pure function, no UI call site)
- **Reproduction steps:** Open two studies, look for a Close-all control; `grep -rn "Close all" apps/viewer/src/` → no UI match.
- **Actual result:** Only per-study "Close study" exists. Full purge (`cache.purgeCache()` when nothing remains) is reachable only by closing studies one by one. The close-all transition itself is covered by unit tests (`launch-isolation.test.ts:767+`) but has never been exercised in a browser.
- **Expected result:** Either a Close-all control exists, or the close-all path is documented as intentionally UI-less with its browser behaviour verified via the last-study close.
- **Evidence:** UI inspection (header in `audit-d-screenshots/adv-out-of-scope.png` shows only "Close study"); grep results above.
- **Clinical or operational impact:** Minimal — closing the last study purges the cache anyway. Operationally, a user with many studies open has no one-click way to clear the session.
- **Required remediation:** Add a Close-all button wired to `closeAllStudies` (with the same per-image eviction + purge), or explicitly document it as out of scope.
- **Release-blocking:** **No.**

### PERF-009 — Out-of-range frame numbers are silently ignored
- **Severity:** LOW
- **Affected feature:** Stack navigation (frame input)
- **Affected implementation files:** `apps/viewer/src/components/Viewport.tsx` (frame input handling), `apps/viewer/src/App.tsx:1104` (`handleFrameChange`)
- **Reproduction steps:** Load the phantom (5 slices, doubled to 10 by PERF-001 in this run), go to slice 5, type `999` in the frame input, then `0`.
- **Actual result:** Readout stays `Slice 5 / 10` after both entries; no error, no clamp, no message. 0 page errors.
- **Expected result:** Clamp to the valid range (1…N) with the readout updating, or an explicit "out of range" message.
- **Evidence:** `audit-d-results.json` `ADV-slice-999`, `ADV-slice-0`.
- **Clinical or operational impact:** Negligible — a no-op is safe. A user typing a slice number gets no feedback that the jump did not happen, which can be confusing when navigating a long series.
- **Required remediation:** Clamp out-of-range frame input to [1, N] (and reflect the clamped value in the input).
- **Release-blocking:** **No.**

### PERF-010 — Out-of-scope import banner miscounts ("1 file(s)" for 2 skipped studies)
- **Severity:** LOW
- **Affected feature:** Import error reporting (launched mode)
- **Affected implementation files:** `apps/viewer/src/App.tsx:3146` (`<strong>{importErrors.length} file(s) could not be imported:</strong>`), `apps/viewer/src/App.tsx:2378-2387` (one error entry is pushed per *group* of skipped studies, not per file)
- **Reproduction steps:** Launch with a valid token scoped to the phantom study; import the 4 isolation files (2 studies).
- **Actual result:** Header reads **"1 file(s) could not be imported:"** while the bullet correctly says "Skipped **2** out-of-scope studies in launched mode…" with both UIDs. 0 studies loaded (correct behaviour).
- **Expected result:** The header count matches what was skipped (e.g. "2 studie(s) could not be imported" or a generic "Some files could not be imported:").
- **Evidence:** `audit-d-results.json` `ADV-out-of-scope-import`; screenshot `docs/validation/independent-audit/audit-d-screenshots/adv-out-of-scope.png` (header vs bullet visible).
- **Clinical or operational impact:** Cosmetic — the refusal itself is correct and explicit. A miscounted header undermines trust in the error reporting and could confuse an operator counting failed files.
- **Required remediation:** Count skipped files/studies in the header (or drop the numeric prefix when the list mixes per-file and per-study entries).
- **Release-blocking:** **No.**

### PERF-011 — Console is flooded with "Invalid vr type ox" warnings; "zero console errors" depends on filtering them
- **Severity:** LOW
- **Affected feature:** DICOM decoding console hygiene (dicom-parser)
- **Affected implementation files:** `apps/viewer/src/lib/dicom.ts` (parse path), `apps/viewer/src/lib/cornerstone.ts` (loader init); the warning originates in `dicom-parser` (PixelData VR `OX` handling — the synthetic files are Implicit VR LE, `pydicom` reports PixelData VR `OW`)
- **Reproduction steps:** Run any headless check that imports DICOM and collect `console` `error` events without filtering.
- **Actual result:** **~55 "Invalid vr type ox - using OW" console errors** in one full audit run, plus the expected 401/403 resource errors from the auth tests. Page errors: 0. Prior checks report "zero console errors" only because their harnesses filter this known warning (`milestone-c-evidence-note.md:30`).
- **Expected result:** A clean console, or the warning suppressed at the source with the suppression documented in one place, so a *new* console error is immediately visible.
- **Evidence:** `audit-d-results.json` `PERF-final-errors` (full console-error list); `datasets/synthetic-ct-phantom/IM-0001.dcm` PixelData VR `OW` per pydicom.
- **Clinical or operational impact:** None on rendering. Operationally, a permanently noisy console trains operators (and future harnesses) to ignore console errors, so a real failure can hide in the noise.
- **Required remediation:** Suppress or fix the warning at the dicom-parser call site (or document the filter in the viewer README as the single canonical exclusion) and make every headless harness assert on the *filtered* count explicitly.
- **Release-blocking:** **No.**

### PERF-012 — Build reproduces byte-identically (informational; the D-transient did not recur)
- **Severity:** INFORMATIONAL
- **Affected feature:** Production build determinism
- **Affected implementation files:** `apps/viewer/vite.config.ts`, `apps/viewer/package.json`
- **Reproduction steps:** `cd apps/viewer && npm run build`; `md5sum dist/assets/index-*.js`.
- **Actual result:** Bundle **`index-DsypEMLi.js`, 4,759,167 bytes, md5 `2b25a8e5181ac78b2b3aa70988f3bc05`** — identical to the claimed three-mode build. Wall time 47.6 s (vite 33.53 s) vs ~26–28 s claimed; the difference tracks VM load (another auditor's harness was running during part of the build window), not the product. The D-transient mount crash did **not** recur in this build, and the built dist mounted cleanly in every headless run.
- **Expected result:** Same hash as the shipped dist (achieved).
- **Evidence:** `/tmp/audit-build.log` equivalent — build output captured in this audit (see §1 M1); `dist/assets/` listing before/after build.
- **Clinical or operational impact:** None. The standing rule (always mount-check the exact dist before shipping) remains necessary — one clean rebuild does not retire it.
- **Required remediation:** None; keep the mount-check rule.
- **Release-blocking:** **No.**

### PERF-013 — Packaged desktop binary launches headless and smoke-passes (informational)
- **Severity:** INFORMATIONAL
- **Affected feature:** Desktop Workstation (Electron shell)
- **Affected implementation files:** `apps/desktop/release/linux-unpacked/viara-desktop`, `apps/desktop/src/main.ts`, `apps/desktop/viewer-dist/`
- **Reproduction steps:** `cd apps/desktop && ELECTRON_DISABLE_SANDBOX=1 xvfb-run -a ./release/linux-unpacked/viara-desktop --smoke-test` (timeout 60 s).
- **Actual result:** Exit 0 in ~12 s. Log: `[viara-desktop] loading viewer from: file://…/release/linux-unpacked/resources/viewer-dist/index.html?mode=desktop`, `viewer page finished loading`, `DESKTOP_SMOKE_TEST_RESULT {"check":"desktop-shell-mount","viewerSource":"viewer-dist","mounted":true,"pageErrors":[],"readyTextIncludesViewerReady":true,"modeFlagInUrl":true,"preloadBridgePresent":true}`. Packaged `viewer-dist` bundle md5 matches the current viewer build. (dbus errors in the log are VM noise; WebGL2 was blocklisted, so rendering was software-only.)
- **Expected result:** As observed.
- **Evidence:** `docs/validation/independent-audit/desktop-smoke.log` (full log saved).
- **Clinical or operational impact:** Positive: the unpacked Linux binary is a real, working artifact — stronger than the handover's "smoke + mount + pack:linux PASS" already claims for the source shell. It does **not** close the installer gap (PERF-007).
- **Required remediation:** None for the binary; produce the actual installers (PERF-007).
- **Release-blocking:** **No.**

### PERF-014 — DICOMweb 30 s timeout and WADO retrieval verified in the browser (informational; corrects an initial harness FAIL)
- **Severity:** INFORMATIONAL
- **Affected feature:** DICOMweb client (`lib/dicomweb.ts`, 30 s timeout) + WADO-RS
- **Affected implementation files:** `apps/viewer/src/lib/dicomweb.ts` (`DEFAULT_DICOMWEB_TIMEOUT_MS = 30_000`), `apps/viewer/tests/mock-dicomweb-server.mjs` (`/__test/hang`, WADO frame/instance endpoints)
- **Reproduction steps:** 1. In the UI, set DICOMweb base URL to `http://127.0.0.1:<mock>/__test/hang` and click "Test connection". 2. Direct-fetch the scoped mock's series → instances → frame/whole-instance (without truncating the JSON first).
- **Actual result:** Timeout surfaced in the UI after **30,438 ms** ("Request timed out — …"). WADO frame **200, 131,072 B exact**; whole instance **200, `application/dicom`, 132,160 B**. (My main harness initially recorded `DICOMWEB-wado-frame-bytes: FAIL` — that was **my bug**: I `JSON.parse`d a 300-char-truncated instances body. The follow-up probe with the full body passes; the product was never at fault.)
- **Expected result:** As observed.
- **Evidence:** `audit-d-followup.mjs` output (`TIMEOUT-UI: elapsed=30438ms`; `WADO frame: 200 … bytes: 131072`; `WADO whole instance: 200 … bytes: 132160`).
- **Clinical or operational impact:** None — this closes, rather than opens, a verification gap: the 30 s timeout is now browser-observed, not only unit-tested.
- **Required remediation:** None.
- **Release-blocking:** **No.**

## 9. NOT_VERIFIED list (everything I could not reproduce — never PASS)

- **Live PACS / real Orthanc:** no live PACS exists in this VM; all DICOMweb results are mock-only.
- **Live VIARA backend gateway:** token issuance (`POST /api/pacs/viewer-session`), renewal against the real backend, scope enforcement by the real gateway, the `pacs_viewer_token` cookie discrepancy, gateway DICOMweb root path, CORS for a cross-origin viewer.
- **Docker deployment (whole stack):** Dockerfile build, compose up, nginx serving, study load through the stack, `nginx -t`, hadolint, Orthanc DICOMweb plugin in `24.3.5-full`, CSP headers actually served. (Static validation in §5 is the ceiling here.)
- **Desktop installer / upgrade / rollback execution:** no installer artifact exists to run; Windows/macOS installer, native file dialogs on a real machine.
- **GPU rendering / real-browser render:** all rendering is SwiftShader software rendering in headless Chromium; the user's GPU-machine checklist (C0–C12 + D/E/F/G + M1–M5) remains open.
- **Real clinical series:** all series are synthetic phantoms (largest 200 × 64×64, 8 KB/image). No 512×512 series, no compressed transfer syntaxes, no 1000–5000-image series.
- **Memory / cache at scale:** 512 MB budget, LRU eviction, peak RAM/GPU, long-session stability, and the 10-cycle heap growth (PERF-006) all need a scale run with forced GC.
- **Listener/timer enumeration after close:** CDP `DOMDebugger` is unavailable in this headless shell (`'DOMDebugger.enable' wasn't found`); only indirect evidence exists (0 requests in 30 s post-close, cache 0, heap returning to baseline).
- **Measurement resurrection in my reload check:** my reload-mid-measurement UI assertion was inconclusive (truncated excerpt, loose regex). Persistence itself is covered by the C-check (31/31) and by the merge-by-id code path — do not cite my run for it.
- **MPR/3D performance:** not in this workstream's scope to re-measure; no GPU claim is made.
- **Upgrade/rollback of the Docker stack and of desktop:** no procedure exists to execute (PERF-007).

## 10. Summary counts

| Severity | Count | IDs |
|---|---|---|
| CRITICAL | 0 | — |
| HIGH | 2 | PERF-001, PERF-002 |
| MEDIUM | 5 | PERF-003, PERF-004, PERF-005, PERF-006, PERF-007 |
| LOW | 4 | PERF-008, PERF-009, PERF-010, PERF-011 |
| INFORMATIONAL | 3 | PERF-012, PERF-013, PERF-014 |
| **Total** | **14** | |

**Release-blocking: Yes — PERF-001** (duplicate import), **PERF-003** (Gate 7 cache-budget evidence), **PERF-007** (no installers / upgrade-rollback). All other findings are non-blocking, including PERF-002 for function (blocking only for Gate 7 performance claims).

**Three most serious findings:**
1. **PERF-001 (HIGH, blocking)** — importing the same DICOM files twice silently doubles the stack to 10 slices with no warning (no SOP-UID dedupe in `groupIntoStudies`).
2. **PERF-002 (HIGH)** — the entry-timing evidence is incoherent: `timeToFirstPaintMs` is negative in every run, "first paint 92–144 ms" is the pre-JS shell paint, and time-to-mount (806–1095 ms quiet) does not reproduce the claimed 547–672 ms.
3. **PERF-003 (MEDIUM, blocking for Gate 7)** — the 512 MB LRU budget was exercised to at most 0.4 MB (0.08%); eviction has never been observed in a browser, and the "3 images at slice 100" claim is path-dependent (auditor measured 8).

**What reproduced cleanly:** byte-identical build (PERF-012); 200-slice import 1498 ms vs 1366 ms claimed; cache 2 images after import; rapid navigation settling on the last slice; close-study heap returning to ~19 MB by 30 s with 0 post-close requests; QIDO (4 studies), scoped 401/403, empty-browse, renewal, WADO frame (131,072 B exact), and the 30 s timeout in the real UI (30,438 ms); expired-token and out-of-scope launch refusals with no token left in the URL/fragment; clean per-file errors for non-DICOM input; WW extremes without crash; desktop unpacked binary launching headless with a passing smoke test.

**Files produced by this audit (in this directory):**
- `INDEPENDENT_PERFORMANCE_BENCHMARK.md` (this file)
- `audit-d-results.json` — full 56-entry harness log (both runs' key numbers are in §1)
- `audit-d-screenshots/` — `adv-bad-import.png`, `adv-duplicate.png`, `adv-measure-reimport.png`, `adv-out-of-scope.png`, `adv-ww1.png`, `adv-ww100000.png`, `final.png` (the follow-up probe's after-close screenshot was not written — that probe errored at the CDP step before screenshotting)
- `desktop-smoke.log` — packaged Linux binary launch log
- `deploy-scratch/` — entrypoint render-test copies (script + template; outputs were ephemeral)
- `not-dicom.txt`, `empty.dcm` — adversarial import inputs
- Harness scripts (not deliverables, kept for re-runs): `tests/headless/independent-audit/audit-d-harness.mjs`, `audit-d-followup.mjs`, `audit-d-cdp.mjs`

*Status unchanged by this audit: ENGINEERING_PROTOTYPE, NOT_READY for clinical use. Gate 7 remains NOT_VERIFIED (PERF-003, PERF-007, plus the Docker and scale items in §9); Gate 8 remains FAIL per the evidence register.*
