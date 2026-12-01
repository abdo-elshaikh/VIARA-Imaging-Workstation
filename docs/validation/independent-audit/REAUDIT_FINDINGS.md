# SECOND INDEPENDENT RE-AUDIT — FINDINGS

**Re-audit date:** 2026-12-01
**Re-auditor:** Independent auditor (did NOT build this code, did NOT perform the first audit, did NOT perform the remediation).
**Project home:** `~/workspace/VIARA-Imaging-Workstation/`
**Build under re-audit:** `apps/viewer/dist/assets/index-AXnfkXbO.js`, md5 `2d76ee1c8101b6133d9cd9212bd8af6f`, built via `npm run build:verified` (mount gate).
**Dist identity:** md5 verified by every workstream before testing and re-verified unchanged at the end of each workstream's runs. No rebuild in place; nothing was fixed by the re-audit team; nothing was run from `references/VIARA-RCMS/` (read-only reference only).
**Baseline:** first audit, `FINAL_RELEASE_BLOCKERS.md` (75 findings; 17 blocking root causes B-01..B-17), `INDEPENDENT_DELIVERY_DECISION.md` (NOT APPROVED).
**Remediation under test:** `REMEDIATION_EVIDENCE.md` + Addendum 2, `artifacts/validation/remediation-evidence-note.md` (claims: 16/17 FIXED, B-16 Windows/macOS installer remaining).

**Method:** four parallel verification workstreams, each reproducing the first auditor's tests with its own probes and scripts on the exact shipped dist (headless Chromium, Chrome for Testing, SwiftShader; never `/opt/meta-chromium/chrome`; HTTP, never `file://`). Workstream records:
- `artifacts/validation/reaudit-workstream-regression.md` (full regression table)
- `artifacts/validation/reaudit-workstream-blockers-A.md` (B-01..B-09)
- `artifacts/validation/reaudit-workstream-blockers-B.md` (B-10..B-17)
- `artifacts/validation/reaudit-workstream-adversarial.md` (non-blocking spot-check + 9 new adversarial tests)

**Headline: 16 of 17 blocking root causes are REPRODUCED-FIXED. 1 remains (B-16, PARTIAL / STILL FAILING). 3 new findings (1 MEDIUM, 2 LOW); none CRITICAL or HIGH. Release is still NOT APPROVED — see `REAUDIT_DELIVERY_DECISION.md`.**

## 0. Per-blocker re-verification table

| # | Root cause | Re-audit verdict | Evidence (this re-audit's own observation) |
|---|---|---|---|
| B-01 | No token renewal | **REPRODUCED-FIXED** | 8-min clock fast-forward renews; stored token becomes `mock-renewed-token` + future `viara.launch.token.exp`; forced 401 → visible "Session renewal failed (token-expired)" banner, stored token discarded (null). Mock renew endpoint: no/wrong token → 401, scoped token → 200. |
| B-02 | Replace-on-import | **REPRODUCED-FIXED** | Second separate import (ROI study) keeps viewport on phantom Slice 1/5; study browser lists 2 cards. |
| B-03 | Duplicate SOP | **REPRODUCED-FIXED** | Re-import of the same 5 files keeps Slice 1/5 (no Slice 1/10), 1 study, "Skipped 5 duplicate files…" naming all 5 SOP UIDs. |
| B-04 | Desktop IPC / sandbox | **REPRODUCED-FIXED** | `sandbox: true` in `main.ts`; IPC validation 13/13; desktop smoke PASS, all 4 live renderer abuse probes REJECTED (`/etc/passwd`, relative path, `~/.ssh/id_ed25519`, valid DICOM not dialog-chosen). |
| B-05 | Build non-determinism, no mount gate | **REPRODUCED-FIXED** | Gate exits 0 on the shipped dist; 5 rebuilds in `/tmp` all reproduce md5 `2d76ee1c…`; corrupted dist (prefetch const declaration removed, md5 `26073c32…`) still mounts but the gate exits 1 with exactly `ReferenceError: SFt is not defined`. Caveat: a 5-run sample does not disprove the ~1-in-5 transient — the gate, proven to catch the defect class, is the operative control. |
| B-06 | Truncated DICOM silently listed | **REPRODUCED-FIXED** | Fixture alone refused: "PixelData … is truncated: declared 131072 bytes at offset 1088 but the file is only 2048 bytes"; 0 studies, 0 page/console errors. |
| B-07 | No-PixelData file accepted | **REPRODUCED-FIXED** | EMPTY refused ("Not a readable DICOM file: dicomParser.readFixedString: attempt to read past end of buffer"); NO-PIXELDATA refused ("No PixelData (7FE0,0010) … has no image data"); both 0 studies, 0 errors. |
| B-08 | Flip is a visual no-op | **REPRODUCED-FIXED** | Flip-rotate 35/35: Flip H 533 px changed (6 clusters mirrored x → W−1−x), Flip V 558 px; toggles restore baseline exactly (0 px). Invert control 384,360 px (harness sensitivity proven). |
| B-09 | Rotate does nothing + clears flipV | **REPRODUCED-FIXED** | Rotate −90° from Flip V: 987 px, flipVertical preserved, rotation 270; Rotate +90°: 987 px, rotation 90; all toggles restore baseline exactly (0 px). |
| B-10 | Markers ignore transforms | **REPRODUCED-FIXED** | Flip H A/P/L/R, Flip V P/A/R/L, Rotate +90° R/L/P/A, Rotate 180° P/A/L/R, Flip V + Rotate −90° L/R/P/A; every toggle restores baseline pixels exactly (0 px). |
| B-11 | Full-slab AvgIP wrong | **REPRODUCED-FIXED** | UI reads `AVGIP @ crosshair = -40.5 HU (slab -12.0–12.0 mm, 24 planes)`; MIP 100.0 HU, MinIP −1024.0 HU; crosshair (0,0,0). |
| B-12 | Config patient-mode leak | **REPRODUCED-FIXED** | Remediation check 26/26. Config-driven patient launch (no `?mode=`) loads 5 frames, shows `Key images (0)`, no staff label/key image; seed proven valid in web mode; URL-param control leg also clean. |
| B-13 | Conflicting PatientID merged | **REPRODUCED-FIXED** | Own probe 11/11. All three shapes refused naming BOTH PatientIDs: same SOP UID (VIARA-ISO-001 vs 999), same Study UID new series, phantom CONFLICT-0001.dcm (VIARA-PHANTOM-001 vs 999). Study/slice counts unchanged; prior studies survive. |
| B-14 | Token shadowing | **REPRODUCED-FIXED** | Stale settings token seeded + scoped launch: study loads 5 frames; request interception shows 9 DICOMweb requests, ALL carrying `Authorization: Bearer <scoped launch token>`, stale token never sent — confirming the auto-fetch no longer sends no header at all. |
| B-15 | LRU budget never exercised | **REPRODUCED-FIXED** | Cache-eviction 7/7 on re-run: 260-slice 1024×1024 series imports in 3,542 ms; eviction fires at slice 258; cache plateaus at exactly **512.0 MB / 256 images** through slice 260; never exceeds budget; viewport still renders (Slice 260/260); zero page errors. |
| B-16 | No installers / upgrade / rollback | **PARTIAL / STILL FAILING** | Linux AppImage exists (128,647,386 B) and runs + passes smoke — BUT it bundles the OLD dist `index-Cp9uXTJm.js` (md5 `c86e028e…`), not the final dist (see new finding READ-01). No Windows NSIS installer exists (never executed; only the `nsis.7z` intermediate + unpacked tree); no `.deb` (by design). Desktop Linux upgrade/rollback executed per the delivery doc (not re-verified here — test files were ephemeral); Windows and Docker upgrade/rollback NOT_VERIFIED. |
| B-17 | Guard gaps | **REPRODUCED-FIXED** | `guardAction` present at all four call sites in code (read in App.tsx). Runtime: patient Measure attempt refused visibly ("Patient mode is read-only… No measurement was created"), no measurement created; no PNG export / MPR / import surface in the patient shell (modes-check 25/25). |

**Counts: 16 REPRODUCED-FIXED, 1 PARTIAL / STILL FAILING (B-16). 0 CRITICAL, 0 HIGH findings remain open from the baseline.**

## 1. Full regression re-run (this re-audit's own runs, exact dist)

| Check | Command | Result (observed by re-audit) |
|---|---|---|
| TypeScript | `npx tsc -b` (apps/viewer) | PASS, exit 0 |
| Vitest | `npx vitest run` (apps/viewer) | **529/529 PASS** (24 files) |
| Geometry validator | `datasets/validate_geometry.py` | **47/47** |
| Volume validator | `datasets/validate_volume.py` | **36/36** |
| Large-series validator | `datasets/validate_large_series.py` | **15/15** |
| Comparison validator | `datasets/validate_comparison.py` | **10/10** |
| Headless modes-check | `node tests/headless/modes-check.mjs` | **25/25** |
| Headless C-check | `node tests/headless/milestone-c-check.mjs` | **33/33** |
| Headless D-probe | `node tests/headless/milestone-d-probe.mjs` | **19/19** |
| Headless E-check | `node tests/headless/milestone-e-check.mjs` | **34/34** |
| Headless F-check | `node tests/headless/milestone-f-check.mjs` | **37/37** |
| Import-integrity check | `node tests/headless/import-integrity-check.mjs` | **16/16** |
| Flip-rotate pixel-diff | `node tests/headless/flip-rotate-pixel-diff.mjs` | **35/35** |
| Cache-eviction check | `node tests/headless/cache-eviction-check.mjs` | **7/7** |
| Phase-2 remediation check | `node tests/headless/phase2-remediation-check.mjs` | **33/33** |
| Remediation check | `node tests/headless/remediation-check.mjs` | **26/26** |
| Auditor P4 retest | `node tests/headless/independent-audit/audit-probe-p4retest.mjs` | **7 PASS / 0 FAIL** |
| Desktop IPC validation | `npm run test:ipc-validation` (apps/desktop) | **13/13** |
| Desktop mount | `npm run test:mount` (apps/desktop) | PASS |
| Desktop smoke | `npm run smoke` (apps/desktop) | PASS (mounted, preload bridge present, all 4 IPC abuse probes rejected) |
| Entrypoint tests | `deployment/scripts/test-entrypoint-config.sh` | **26/26** (dash + BusyBox sh) |

Independent spot-verifications (own pydicom/numpy script, no project code): distance A–B on CT phantom middle slice **50.0000 mm** (claim 50.0); full-slab AvgIP at volume-phantom centre **−40.5000 HU** (claim −40.5). Both exact.

**Failures in the regression table: none. Flakes: none in the final runs.** (Two first-attempt harnesses died from parallel-workstream contention on this 1.5-CPU VM — one remediation-check run at 18/19 when another workstream overwrote shared `/tmp` harness copies; one cache-eviction first attempt timing out under load — both passed cleanly on re-run; recorded as environment artifacts, not app defects. The remediation's own B-02 one-off flake was not reproduced.)

## 2. Non-blocking findings spot-check (32 IDs)

26 VERIFIED-FIXED, 6 VERIFIED-AS-ACCEPTED, **0 DISAGREE**. Detail in `reaudit-workstream-adversarial.md` §Part (a).

| ID | Verdict | One line of evidence |
|---|---|---|
| AUD-07 | VERIFIED-FIXED | Rescale-matrix ROI 12/12 exact (fallback from `preScale.scalingParameters`). |
| AUD-09 | VERIFIED-FIXED | Multiframe warning visible; `numberOfFrames` exposed. |
| AUD-10 | VERIFIED-FIXED | Unknown transfer syntax → explicit viewport error; JPEG Baseline decodes (stddev 71.0). |
| AUD-12 | VERIFIED-FIXED | `verifyNoMixing` in the production import path. |
| AUD-13 | VERIFIED-FIXED | JWT `exp` wins over URL/fragment `exp`/`iat` (unit test). |
| AUD-14 / PAR-11 | VERIFIED-FIXED | Structured `mode` field on `AuditEvent`; `[mode:<mode>]` prefix retired. |
| AUD-15 | VERIFIED-FIXED | PNG footer canvas widened (615×376 for the 256 px phantom). |
| AUD-16 | VERIFIED-FIXED | Zero-length angle surfaces a notice at runtime. |
| AUD-17 | VERIFIED-FIXED | `panel-note` rename; stale header comment rewritten. |
| AUD-18 | VERIFIED-FIXED | Debug handles absent without `?debug=`, present with it. |
| PERF-004 | VERIFIED-FIXED | Rapid navigation prefetch bound: cache +12 ≤ 14. |
| PERF-006 | VERIFIED-FIXED | Forced-GC heap +3.3 MB over 10 open/close cycles — deferred GC, not a leak. |
| PERF-008 | VERIFIED-FIXED | Close-all behaviour verified. |
| PERF-009 | VERIFIED-FIXED | Frame input clamps (999→5/5, 0→1/5, probed). |
| PERF-010 | VERIFIED-FIXED | Generic import-errors header, no misleading count. |
| PERF-011 | VERIFIED-FIXED | Exact-triple VR-warning suppression, 0 console errors; counted. |
| SEC-03 | VERIFIED-FIXED | Expired token in patient mode → bilingual `token-expired`. |
| SEC-06 | VERIFIED-FIXED | Entrypoint writes CSP override; hostile inputs contained; `nginx -t` passes; served CSP header carries the override (see ADV-02 wrinkle). |
| SEC-09 | VERIFIED-FIXED | Placeholder password → empty, fails closed. |
| DIC-03 | VERIFIED-FIXED | Missing IPP named in the import summary. |
| PAR-04/05 | VERIFIED-FIXED | Matrix ◐ PARTIAL + footnote (report/key images). |
| PAR-08/09 | VERIFIED-FIXED | Architecture §3 corrected. |
| PAR-10 | VERIFIED-FIXED | Matrix PLANNED count now 1 = legend line. |
| PAR-15 | VERIFIED-FIXED | Cross-check skip rendered in the UI. |
| SEC-02 | VERIFIED-AS-ACCEPTED (agreed) | Digit-less passphrase residual is real and unit-tested, but the primary control now keeps label text out of audit detail entirely. |
| DIC-04 | VERIFIED-AS-ACCEPTED (agreed) | 1×1 is valid DICOM; no wrong result. |
| SEC-10 / PAR-16 | VERIFIED-AS-ACCEPTED (agreed) | Settings-token retention is safe now that launch precedence is fixed (proven by the expired-launch + lingering-settings-token test). |
| SEC-11 | VERIFIED-AS-ACCEPTED (agreed) | Patient auditing is desirable traceability. |
| PERF-011 | VERIFIED-AS-ACCEPTED (agreed) | Narrow, counted VR-warning exclusion. |

Nit (INFO, not a finding): dead `.stub-note` CSS rule + stale comment remain in `apps/viewer/src/index.css:228-232`.

## 3. New adversarial tests (this re-audit's own design, 9 tests)

| # | Test | Expected | Actual | Verdict |
|---|---|---|---|---|
| T-DUPNAME | Same SOP UID, different filename | Deduped | Deduped | PASS |
| T-SERIESMOD | Two files, one Series UID, CT vs MR | Warning / split | Merged silently into one 2-slice series, `CT, MR`, no warning | **FAIL → ADV-01** |
| T-ROWSCOLS | Rows/Columns contradict PixelData length | Refused | Refused | PASS |
| T-IMPORT3 | 3-study import → Close-all → re-import | Clean | Clean | PASS |
| T-MPR2 | MPR on a 2-slice series | Renders | Renders | PASS |
| T-BITS | Window/level, BitsStored 12 vs 16 | Same render + same WW/L effect | Identical render; identical WW/L effect (MAD 1.73 both) | PASS |
| T-RESLOPE | Inconsistent rescale slope across slices in one series | Per-slice rescale exact | Exact HU on both slices (1124/1224 on slope-2 slice, 537/562 on slope-0.5 slice) | PASS |
| T-EXPSET | Launch with expired JWT `exp` + lingering settings token | `token-expired`, settings token never used | `token-expired`; zero requests sent with the settings token | PASS |
| T-PATOOS | Patient-mode launch, out-of-scope study UID | Bilingual refusal, no images | Bilingual refusal, no images | PASS |

**8 PASS, 1 FAIL.**

## 4. New findings (this re-audit)

### READ-01 — Shipped Linux AppImage bundles a superseded viewer dist — MEDIUM — RELEASE-BLOCKING for desktop distribution
- **Affected feature:** Desktop Workstation distribution (Linux AppImage).
- **Affected files:** `apps/desktop/release/VIARA Desktop Workstation-0.1.0.AppImage` (128,647,386 B, md5 `cecc4e85a84ad17e0dff628633fe74d6`); `docs/delivery/upgrade-rollback.md` §4 (records a different AppImage md5, `cf73fc1e…`).
- **Reproduction:** extract the AppImage (`--appimage-extract`) and inspect `squashfs-root/resources/viewer-dist/assets/`. Observed by the re-audit coordinator (independent of the workstream that first reported it): the bundled viewer is `index-Cp9uXTJm.js`, md5 `c86e028e75fbd934d406ca61f44505c1` — the remediation-phase dist, NOT the final `index-AXnfkXbO.js` (md5 `2d76ee1c8101b6133d9cd9212bd8af6f`). The source-tree `apps/desktop/viewer-dist/` IS in sync with the final dist (md5 match verified), so the re-pack step claimed in `REMEDIATION_EVIDENCE.md` Addendum 2 ("desktop viewer-dist re-sync + AppImage re-pack") did not land in the AppImage file.
- **Actual vs expected:** expected the shipped installer to contain the final verified dist; actual it contains the previous dist, which predates the nine phase-2 patches — including the AUD-10 explicit transfer-syntax error, AUD-07 rescale fallback, AUD-16 zero-length-angle notice, PERF-009 frame clamp, AUD-09 multiframe warning, SEC-06 CSP override, AUD-17/18 cleanups. (The phase-1 B-01..B-17 fixes ARE present in Cp9uXTJm, so the privacy defects are fixed in the AppImage; the gap is the nine phase-2 fixes.)
- **Evidence:** extraction + md5 above; AppImage md5 also differs from the md5 recorded in `upgrade-rollback.md` §4, so the file in `release/` is not the one that document describes.
- **Clinical/operational impact:** a desktop user installing the only Linux installer gets a build with a known silent-black-viewport defect (AUD-10) and eight other missing fixes, while the documentation claims it is the final verified build. The "final verified dist" claim does not hold for the desktop artifact.
- **Required remediation:** re-run `pack:linux` from the synced `viewer-dist/`, verify the embedded bundle md5 equals `2d76ee1c…` inside the extracted AppImage, record the new AppImage md5 in `upgrade-rollback.md`, and re-run the desktop smoke test on the repacked AppImage.
- **Release-blocking:** yes — for desktop distribution. (The web viewer dist is unaffected.)

### ADV-01 — Files sharing one Series UID but different Modalities merge silently into one series — LOW — not release-blocking
- **Affected feature:** Import / series grouping.
- **Affected files:** `apps/viewer/src/lib/dicom.ts` (`groupIntoStudies` — groups by Series UID only, never checks Modality consistency); `apps/viewer/src/App.tsx` (import path, no warning).
- **Reproduction:** import two files together with the same Study UID and same Series UID, Modality CT vs MR. Repeatable 3/3.
- **Actual vs expected:** viewer shows one study, one series, `Slice 1 / 2`, study-browser line `ID: VIARA-ADV-SERIESMOD · CT, MR`, with no warning. Expected: a warning (or split), since a DICOM series is single-modality by construction; the merged series got the CT hanging protocol, so the MR slice is read under CT assumptions.
- **Evidence:** adversarial workstream adv-check runs (both attempts: `studies=1 slice=Slice 1 / 2 seriesItems=1`).
- **Impact:** low. Requires malformed input (a PACS would not normally emit this); no wrong-patient or wrong-HU result observed — the MR file here carries CT rescale tags, so HU still computed. Risk is a silently incoherent series with no signal.
- **Required remediation:** at import, warn (or split) when one Series UID carries more than one Modality — same mechanism as the B-13 PatientID-conflict warning. Add a regression test.
- **Release-blocking:** no.

### ADV-02 — Deployment CSP override uses a wildcard include over /tmp — LOW — not release-blocking
- **Affected feature:** Deployment (nginx CSP `connect-src` override).
- **Affected files:** `deployment/nginx/nginx.conf:77` (`include /tmp/viara-csp-*.conf;`); `deployment/nginx/40-viara-config.sh:157-160` (writes `/tmp/viara-csp-connect-src.conf`).
- **Reproduction:** while one workstream ran nginx on a test port with its override file (`/tmp/viara-csp-connect-src.conf` = `https://viara.tailcdb840.ts.net`), the served CSP header was `connect-src 'self' https://a.example.orghttps://b.example.orghttps://c.example.org` — the value of a parallel workstream's stray file `/tmp/viara-csp-ctrl.conf`, which sorts after `…-connect-src.conf` and whose later `set` wins. `nginx -t` still passes; nothing errors.
- **Actual vs expected:** the override mechanism works (the header did carry an override, not the loopback default), but the wildcard means the effective connect-src is "whatever matching file sorts last in /tmp", not "the deployment's declared origins". A leftover test file, a second entrypoint run, or any process that can write `/tmp` can silently widen (or break) connect-src.
- **Evidence:** `ls /tmp/viara-csp*` (two files, both root-owned); served header captured by `curl -sI` from the test nginx on `:18080`; `nginx -t` output (syntax ok, nginx 1.24.0).
- **Impact:** low in the intended container (container-local /tmp, operator-controlled). Foot-gun, not an open hole: it can silently change which origins the browser may contact, and it demonstrably did so during this audit.
- **Required remediation:** write the override to a dedicated directory (e.g. `/tmp/viara-csp/connect-src.conf`) and include that exact path (a missing non-wildcard include is an nginx error, so the directory/file must exist); or keep the wildcard but have the entrypoint delete stale `viara-csp-*.conf` files first. Document that /tmp must not contain other `viara-csp-*.conf` files.
- **Release-blocking:** no.

## 5. What remains NOT_VERIFIED (unchanged from the first audit, narrowed)

- User GPU-machine render (ZIP v6/v5/v4 links all expired; a fresh ZIP v7 is needed from the final dist when the user tests).
- Live PACS / real VIARA backend gateway — including live token renewal, issuance, scope, and the `pacs_viewer_token` cookie discrepancy; the live gateway was probed unauthenticated only (401/403 as expected).
- Docker deployment run; CSP enforcement in a running production server (local `nginx -t` + test-port header check only).
- Memory at scale beyond the 260-slice scale series; real clinical series; real-GPU performance.
- Windows installer (environment-blocked — Wine needs `wine32:i386`, uninstallable here) and macOS installer; Windows/macOS upgrade/rollback end to end; desktop native file dialogs on a real machine.
- JPEG 2000 / JPEG-LS / RLE transfer syntaxes in the main decode path (JPEG Baseline only verified); multiframe per-frame expansion (documented limitation, not built).
- Desktop Linux upgrade/rollback: executed per `docs/delivery/upgrade-rollback.md` §1 but not independently re-verified here (test files were ephemeral); the AppImage md5 in that document does not match the file in `release/`.
- Gate 7 NOT_VERIFIED; Gate 8 FAIL (unchanged — no regulatory/clinical work attempted).

## 6. Record-keeping observations (not findings)

- The adversarial workstream's modes-check copy overwrote `artifacts/validation/modes-check.png` with a fresh screenshot from the same final dist at 25/25 — equivalent content, but the coordinator's earlier file is replaced; verification screenshots should be written to per-run paths.
- Parallel-workstream contention on this 1.5-CPU VM caused transient harness timeouts (see §1); all affected checks passed cleanly on re-run. The B-02 one-off flake from the remediation record was not reproduced.
