# FINAL QUALITY GATES A–H (§29)

**Date:** 2026-12-01. **Audited dist (final):** `apps/viewer/dist/assets/index-CcSV-hHD.js`,
md5 `9e5b252fa7f0212a7f2cf33402992e58`; CSS `index-C-u6QcJy.css`,
md5 `880f93baef5d295fca3f0b2bab5cce46`.
**Verifier:** Phase 22 — five independent agent sessions (V1–V5), none of which built the
code, performed the audit, or implemented any remediation. Verification is by
independent agent sessions, not organizationally independent humans.

## Note on the gate definitions

The master prompt's §29 names gates A–H but its text is not reproduced in the project
files. The eight gates below are the coordinator's mapping of the audit's phase
structure onto those letters (A requirements, B DICOM/geometry, C rendering/MPR,
D PACS integration, E security, F performance, G installation/delivery, H clinical
readiness). Each gate lists its evidence; where a gate rests on a limitation of the
environment rather than on the product, that is stated.

Verdict scale: PASS / FAIL / CONDITIONAL / BLOCKED / NOT_APPLICABLE.

## Gate A — Requirements & feature parity: CONDITIONAL

- **Evidence for:** requirements traceability matrix, 94 rows, reconciled
  (`audit/REQUIREMENTS_TRACEABILITY_MATRIX.csv`); feature-parity reconciliation, 94
  rows (`audit/FEATURE_PARITY_RECONCILIATION.csv`); all A1 findings except A1-02/A1-05
  FIXED_AND_VERIFIED (A1-01 AppImage re-pack, A1-04 stale comments, A1-06 license
  register — V5).
- **Evidence against / limiting:** A1-05 PARTIAL — the evidence register addendum is
  explicitly NOT FINAL and traces dists only through Wave 4; the final dist
  `CcSV-hHD` appears nowhere in the register (V5, grep count 0). A1-02 ACCEPTED —
  `App.tsx` 4,717 lines and growing (V4), so the architecture does not match the
  modular-maintainable requirement in the Master Prompt Phase 5.
- **Verdict rationale:** the product demonstrably does what the requirements say in
  the areas tested, but the traceability record is stale for the shipped dist and the
  shell architecture carries an accepted limitation. CONDITIONAL, not PASS.

## Gate B — DICOM engine, geometry & measurements: PASS

- **Evidence:** all 9 A2 findings FIXED_AND_VERIFIED (V1, with V3 confirming A2-06/A2-08
  independently). Measurements reproduced exactly: distance 50.0 mm, angle 90.0°, ROI
  block 100 HU (n=4096), disk 50 HU (n=801), background −1024 HU via pydicom ground
  truth. Validators: geometry 47/47, volume 36/36, large-series 15/15, comparison
  10/10 (V1). Independent pydicom decoder 82/82 (V1). A2-01 explicit decode error
  (never silent black); A2-02 polarity correct in viewport and PNG export; A2-03
  Deflated names the TS; A2-04 LUT/RWVM warned by name; A2-05 functional-group
  geometry read; A2-09/DIC-03 pixel-only uncalibrated measurement, no mm claim.
  Milestone C 33/33 and D 19/19 re-run green by V4.
- **Caveats (do not change the verdict):** background −1024 HU has no dedicated
  headless ROI leg (pydicom-verified only, V1); no git history, so "no test weakened"
  rests on reading current exact-value assertions, not a diff (V1); real clinical
  series NOT_VERIFIED (no real data exists in this audit).
- **Verdict rationale:** every DICOM/geometry/measurement claim in scope was reproduced
  independently with exact values. PASS.

## Gate C — Rendering, MPR, volume & advanced imaging: PASS

- **Evidence:** MPR renders true reformats (sphere disc present in axial, coronal AND
  sagittal panes, V2). UI projection line equals the independent Python validator:
  MIP 100.0 / MinIP −1024.0 / AvgIP −40.5 HU (V2, plus V2's own `validate_volume.py`
  36/36 run). Flip/rotate pixel-exact (35/35, V4; V2's own probe abs diff 0 vs PIL
  mirror/rotate). PNG export reflects flip/rotate (A3-01, V2). Fusion pixel ground
  truth centroid (32.0, 32.0), count 317 (V1+V2). Registration translation
  (5.0, −2.0, 3.0) mm, RMS 0.32 mm; segmentation 4169 voxels / 100.0 HU (V2/V4).
  Tilt exactly 20.0000° with MPR warning (V1). Comparison viewports render at
  399×312 / 407×312 px with visible images — the zero-height defect is gone (V2).
  Milestone E 34/34, F 37/37 re-run green (V4).
- **Caveats:** A3-11 storage-exhaustion is a persistence matter, not rendering, and is
  carried under Gate G/E workflows, not here.
- **Verdict rationale:** rendering and MPR correctness were reproduced independently at
  pixel level against independent ground truth. PASS.

## Gate D — PACS / DICOMweb / VIARA integration: CONDITIONAL

- **Evidence for:** against the local mock gateway (:8043/:8044) everything in scope
  verified — QIDO search 4 studies, WADO-RS open with scope check (out-of-scope
  refused by name, loads nothing), patient launch loads 5 frames, token renewal fires
  at 8 min with a real `POST /viewer-renew` observed, launch token only (no stale
  settings token), token discarded on 401/403, caps enforced (V3+V4). Workflow D
  PASS with limitations (V4).
- **Evidence against:** **live PACS / real backend gateway / real portal launch
  NOT_VERIFIED** — deployment is PAUSED by the user; no production session was
  attempted and none may be claimed. The `pacs_viewer_token` cookie discrepancy
  (no setter in the backend, only `clearCookie`) was confirmed by plain reading, not
  by a live launch. Staff QIDO→WADO auto-fetch deliberately not wired (A3-02
  decision, recorded).
- **Verdict rationale:** integration is verified against the mock only. A PASS would
  require a live launch against the real VIARA backend; that has not happened.
  CONDITIONAL.

## Gate E — Security, privacy & dependencies: CONDITIONAL

- **Evidence for:** all identity/token holes closed and re-verified — A6-01 (0 requests
  to a pre-stored arbitrary origin), A5-02/B-14 (launch token only), A6-11 (token
  discarded on 401/403), B-12 (patient mode leaks zero staff data, Key images 0),
  B-13 (conflicting PatientID refused), A2-06/A2-08 (identity key + content-hash
  dedupe), A6-03 (desktop navigation deny-by-default, live Electron smoke), A6-07
  (IPC 15/15 incl. hidden TMPDIR, `~/.ssh/id_ed25519` rejected), A6-08 (UID
  validation), A6-09/A6-10 (licences + NOTICE shipped), SEC-02/SEC-07 (V3). OSV scan
  reproduced exactly (V3). SBOM: 276 viewer packages, zero copyleft (V5).
- **Evidence against:** **OSV disposition OPEN** — prod `adm-zip` 5 HIGH + 3 MODERATE,
  `fflate` 1 MODERATE, `uuid` 1 MODERATE; dev `tinypool` 2 CRITICAL, `vitest` 1
  CRITICAL, `vite` 1 HIGH; plus a NEW desktop advisory since the claimed scan
  (GHSA-c859-jr93-m5j4, minimatch). None upgraded or waived. **Code signing BLOCKED**
  (no certificate — A6-04 PARTIAL). **CSP enforcement in a running server
  NOT_VERIFIED** (SEC-06 PARTIAL — config mechanism verified, enforcement not
  observed). SEC-02 redaction is best-effort (a bare passphrase with no digit, or a
  multi-word passphrase, can still pass through).
- **Verdict rationale:** no live exploitable hole remains verified, so this is not a
  FAIL; but a release cannot be called secure while known HIGH/CRITICAL dependencies
  are undispositioned, installers are unsigned, and CSP enforcement is unobserved.
  CONDITIONAL.

## Gate F — Performance & resources: CONDITIONAL

- **Evidence for:** cache eviction verified 7/7 by V4 (plateau 512.0 MB / 256 images,
  cache never exceeded budget, viewport renders at slice 260; the Wave 1 slice-178
  mid-run death NOT reproduced). Rapid-nav growth exactly +3 by two methods (V4).
  Cold mount 196 ms first paint / 638.7 ms mount (V4 modes run). 200-slice import
  ~990–1071 ms. Heap surfaced in the cache-status line (A5-11); plateau heap
  re-measured 716.8–760.6 MB vs 512.0 MB tracked (V4).
- **Evidence against:** residual heap growth **+1.0 to +3.4 MB per 10 cycles** persists
  after forced GC (A5-06/PERF-006 PARTIAL, three methods, V4); retained set confirmed
  (InstructionStream +2073 KB, JSArrayBufferData +1538 KB, 61 interned UID strings).
  Heap runs **~205–249 MB (~40–49%) above** the displayed 512 MB budget — the budget
  bounds tracked image bytes only; no heap-aware eviction trigger (documented
  decision). Memory at scale (500+/1000+/5000-image series) NOT_VERIFIED. Real GPU
  context loss NOT_VERIFIED (synthetic events only). Cache-eviction runs very slowly
  near the plateau under VM load (~1 slice per ~3 min, swap in use — V4).
- **Verdict rationale:** the budgets hold as specified and runaway growth is gone, but
  the heap envelope is understated by the displayed budget and a residual leak
  persists. CONDITIONAL.

## Gate G — Installation, delivery & test suite: CONDITIONAL

- **Evidence for:** AppImage re-packed from the final dist and extraction-verified by
  V5 (embedded bundle md5 = final dist, `diff -rq` clean, NOTICE present; smoke
  exit 0, 0 page errors, IPC abuse probes rejected). ZIP v9 verified by V5
  (`unzip -t` clean, 334 files, mount gate PASS on extracted copy) — but see below.
  Test suite: Vitest **678/678** (36 files) re-run by V4, incl. 35+ component tests
  with mutation proof (onToolChange removal fails 1 test, restored byte-identical).
  All 13 headless suites re-run green by V4. CHECKSUMS re-issued by the coordinator
  post-Phase 22 (see acceptance report).
- **Evidence against:** **B-16 Windows installer does not exist** (REOPENED by V5 —
  no `.exe`; nsis.7z is the electron-builder intermediate; Wine attempt exit 1,
  ntdll.dll c0000135). **ZIP v9 packages the Wave 4 dist, not the final dist**
  (V5; ZIP v10 packaged by the coordinator post-Phase 22 — see acceptance report).
  CHECKSUMS was stale for the final AppImage at verification time (V3+V5).
  Upgrade/rollback was NOT re-run by V5 on the final pack (Wave 5 evidence cited;
  requires a scratch 0.1.1 AppImage build). A1-05 evidence register stale for the
  final dist. No code signing (Gate E).
- **Verdict rationale:** the Linux delivery is verified; the Windows delivery does not
  exist and the shipped ZIP/checksums lagged the final dist at verification time.
  CONDITIONAL.

## Gate H — Clinical / regulatory readiness: FAIL

- **Evidence:** `audit/40-CLINICAL_SAFETY_AND_RISK_REASSESSMENT.md` records Gate H as
  **FAIL**, not NOT_VERIFIED, because the gap is structural: passing it requires work
  this project cannot do by itself. The 7 reasons, each independently sufficient
  (see that document §2): no written intended use; no risk-management file per
  ISO 14971; no software lifecycle per IEC 62304; no usability validation per
  IEC 62366-1; no clinical validation on real data with independent qualified
  clinical review; no regulatory authorisation in any intended market; hazards
  HAZ-01–HAZ-20 without a risk-management process behind them.
- **Standing rule:** Gate H must NOT be self-approved by an AI agent. This gate is
  recorded as FAIL by the coordinator on the strength of the audit's clinical-risk
  document, not by any agent's self-assessment.
- **Verdict rationale:** technical testing alone — including every headless check cited
  in this audit — does not establish clinical suitability. FAIL.

## Gate summary

| Gate | Verdict | One-line reason |
|---|---|---|
| A Requirements & parity | CONDITIONAL | Traceability stale for final dist (A1-05); god component accepted (A1-02) |
| B DICOM / geometry / measurements | PASS | All exact values reproduced independently |
| C Rendering / MPR / advanced | PASS | Pixel-level reproduction vs independent ground truth |
| D PACS / DICOMweb / VIARA integration | CONDITIONAL | Mock verified; live PACS / real gateway / portal launch NOT_VERIFIED |
| E Security / privacy / dependencies | CONDITIONAL | Holes closed; OSV disposition open, signing blocked, CSP enforcement unobserved |
| F Performance & resources | CONDITIONAL | Budgets hold; heap residual +1.0–3.4 MB/10 cycles, heap ~40–49% above displayed budget |
| G Installation / delivery / test suite | CONDITIONAL | Linux delivery verified; Windows installer missing; ZIP/checksums lagged final dist at verification |
| H Clinical / regulatory readiness | FAIL | Structural: no intended use, no ISO 14971 / IEC 62304 / IEC 62366-1, no clinical validation, no authorisation |

**Gate tally: 2 PASS, 5 CONDITIONAL, 1 FAIL, 0 BLOCKED, 0 NOT_APPLICABLE.**
No gate is BLOCKED — every gate was assessable from the evidence in hand. Gate H
being FAIL (not merely unassessed) is the binding constraint on the release decision.
