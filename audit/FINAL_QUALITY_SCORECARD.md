# FINAL QUALITY SCORECARD — VIARA Imaging Workstation (§28)

**Date:** 2026-12-01. **Audited dist (final):** `apps/viewer/dist/assets/index-CcSV-hHD.js`,
md5 `9e5b252fa7f0212a7f2cf33402992e58`; CSS `index-C-u6QcJy.css`,
md5 `880f93baef5d295fca3f0b2bab5cce46`.
**Verifier:** Phase 22 — five independent agent sessions (V1–V5), none of which built the
code, performed the audit, or implemented any remediation. Verification is by
independent agent sessions, not organizationally independent humans.
**Release decision:** ENGINEERING_PROTOTYPE_ONLY (see `FINAL_PRODUCT_ACCEPTANCE_REPORT.md`).

## Rubric (defined here, applied uniformly)

- Score per category = 100 × (FIXED_AND_VERIFIED + 0.5 × PARTIAL) / (findings in category).
  ACCEPTED_WITH_DOCUMENTED_LIMITATION scores 0 — an accepted limitation is not a fix.
  REOPENED / OPEN scores 0.
- **Baseline** = audit baseline, 2026-12-01, before any remediation: every one of the 69
  findings was OPEN, so every category scores **0** by construction. The baseline is not
  an estimate of "how bad the product was" — it is the literal count of audit findings
  fixed at baseline (zero). The informative comparison is the post-remediation score
  against the remaining gaps listed per category.
- **No credit for unverified capabilities.** A capability that was never verified
  (live PACS, GPU-machine render, real clinical series, Docker deployment, CSP in a
  running server, workflows B/C) contributes nothing to any score and is listed
  separately under "Not verified / not credited" in each category.
- Severity is NOT averaged away: any P0/P1 remaining open in a category would cap that
  category at CONDITIONAL regardless of score. No P0/P1 remains open — all 5 P1s are
  FIXED_AND_VERIFIED (see §3).
- Scores are computed from `audit/REMEDIATION_REGISTER.csv` after the Phase 22 merge
  (62 FIXED_AND_VERIFIED, 6 PARTIAL, 1 ACCEPTED_WITH_DOCUMENTED_LIMITATION, 0 OPEN).

## Scores by finding family

| Category (finding family) | n | F&V | PARTIAL | ACCEPTED | Baseline | Post-remediation | Verdict |
|---|---:|---:|---:|---:|---:|---:|---|
| A1 Architecture / maintainability / docs / distribution | 5 | 3 | 1 | 1 | 0 | **70.0** | WEAKEST — god component not closed |
| A2 DICOM engine / geometry / identity | 9 | 9 | 0 | 0 | 0 | **100.0** | STRONGEST |
| A3 MPR / volume / advanced / export / test-suite | 12 | 11 | 1 | 0 | 0 | **95.8** | Strong; storage-exhaustion untested |
| A4 Design / UX | 21 | 19 | 2 | 0 | 0 | **95.2** | Strong; preferences + viewport image area partial |
| A5 State / PACS / performance | 11 | 10 | 1 | 0 | 0 | **95.5** | Strong; heap residual persists |
| A6 Security / licensing / installation | 11 | 10 | 1 | 0 | 0 | **95.5** | Strong; signing blocked, vuln disposition open |
| **Overall (69 findings)** | **69** | **62** | **6** | **1** | **0** | **94.2** | — |

## Per-category detail

### A1 — 70.0 (3 F&V, 1 PARTIAL, 1 ACCEPTED)
- Verified: A1-01 AppImage re-packed + extraction-verified (V5); A1-04 stale comments (V5);
  A1-06 license/SBOM register (V5).
- Partial: A1-05 — evidence-register addendum present and explicitly NOT FINAL, but it
  traces dists only through Wave 4; the final dist `CcSV-hHD` appears nowhere in the
  register (V5, grep count 0).
- Accepted limitation: A1-02 — import pipeline extracted to `lib/importPipeline.ts`
  (81 lines, holds), but `App.tsx` is now **4,717 lines** (3,959 at audit baseline;
  4,424 at Wave 4) — it GREW through remediation. The god-component concern is not
  closed. V4 confirmed PARTIAL.
- Not verified / not credited: nothing in this family depends on live infrastructure.

### A2 — 100.0 (9/9)
- All five P1-adjacent engine items verified: A2-01 JPEG Lossless explicit error (V1,
  ffmpeg-confirmed fixture); A2-02 MONOCHROME1 polarity viewport L=188.2 R=0.8, PNG
  L=255.0 R=0.0 (V1); A2-03 Deflated naming the TS (V1); A2-04 LUT/RWVM warned by name
  (V1); A2-05 functional-group geometry (V1, pydicom IPP [−32,−32,−1]); A2-06 issuer
  conflict refused naming HOSPITAL-A + HOSPITAL-B (V1+V3); A2-08 content-hash dedupe
  (V1+V3); A2-09 / DIC-03 pixel-only uncalibrated measurement, no mm claim (V1).
- Independent checks: pydicom decoder 82/82 (V1 — the brief's "45/45" could not be
  sourced; V1 reports the 82 actually run); validators geometry 47/47, volume 36/36,
  large-series 15/15, comparison 10/10 (V1).
- Not verified / not credited: JPEG 2000/LS/RLE in the main decode path beyond the
  flat-pattern decodes; multiframe expansion (documented limitation); real clinical
  series (no real data exists in this audit).

### A3 — 95.8 (11 F&V, 1 PARTIAL)
- Verified: A3-01 PNG export pixel-exact vs PIL mirror/rotate, abs diff 0 (V2);
  A3-02 QIDO→WADO open with scope refusal (V2); A3-04 sampled cross-check >1M voxels,
  labelled (V2); A3-06/A3-12 20.0000° tilt (V1+V2); A3-08 UI projection line equals
  independent Python ground truth MIP 100.0 / MinIP −1024.0 / AvgIP −40.5 HU, with
  V2 independently running `validate_volume.py` 36/36 (V2); A3-13 PNG tEXt+iTXt 15/15
  (V2+V3); A3-14 cancel + Try again (V2); A3-07 fusion centroid (32.0, 32.0), count 317
  (V1); A3-09 noisy/over-determined landmarks bounded (V1); A4-02 MPR tool disable (V2+V4).
- Partial: A3-11 — 4 of 5 sub-items verified headless; **storage-exhaustion /
  interrupted-save NOT_VERIFIED** (no quota control in this VM; not faked).
- Not verified / not credited: LUT application to pixel values (A2-04 warns only);
  staff-launch auto-fetch (deliberately not wired).

### A4 — 95.2 (19 F&V, 2 PARTIAL)
- Verified: all 19 by V5's own reproduction — override gating, MPR tooltip, context
  menu (open/act/close), compare-picker default, labels toggle (distance stays
  50.0 mm), topbar hint untruncated at both widths, MPR panes 3×101 px, redrawn
  glyphs at 16 px, six titles, audit-log placement, readable timestamps, viewport
  788×444.8 @1280×720, annotation tokens + dash patterns, shortcuts (1–9/L/B/Space/
  M/P/Esc), icon count corrected 45→50. No visual regression vs Phase 21 finals
  (pixel diff 0–130 px / ~1M, ≤0.01%).
- Partial: A4-15 — minimal preferences exist and honestly state no protocol/key-binding
  editing; that editing genuinely does not exist. A4-18 — columns meet the criterion
  (274.4 px @1280, 360.4 px @1400) BUT the actual image area `.viewport-element` is
  166.4 px @1280 and **252.4 px @1400 — the ~250 px height complained about is
  unchanged**; each cell carries ~108 px of chrome.
- Not verified / not credited: 3840×2160 / ultrawide layouts (not executed);
  DSF 1.75 (not executed).

### A5 — 95.5 (10 F&V, 1 PARTIAL)
- Verified: A5-03 error boundary (unit 4/4 + W2-01); A5-04 import progress/cancel
  (cancel after 9/200, prior study intact); A5-05 rapid-nav growth exactly +3 by two
  methods (V4); A5-07 frame-999 clamp; A5-08 synthetic context loss/restore (real GPU
  loss NOT_VERIFIED); A5-09 retry (503/network/429 retried, 401/403/404/timeout never
  retried — V4's own vite-node probe); A5-10 README/nginx consistent + own `nginx -t`
  passes (Docker-host run NOT_VERIFIED); A5-11 heap surfaced, plateau re-measured
  716.8–760.6 MB vs 512.0 MB tracked (V4); A3-10 component tests 678/678 with
  mutation proof (onToolChange removal fails 1 test, restored byte-identical).
- Partial: A5-06 / PERF-006 — residual +1.0 to +3.4 MB per 10 cycles persists after
  forced GC (three methods, V4); retained set confirmed (InstructionStream +2073 KB,
  JSArrayBufferData +1538 KB, exactly 61 interned UID strings). Runaway growth gone;
  no code fix per documented decision (close path is the most regression-sensitive
  area after the Wave 3 ABA incident).
- Not verified / not credited: real GPU context loss; memory at scale (500+/1000+/
  5000-image series); 30 s timeout behaviour beyond the mocked legs.

### A6 — 95.5 (10 F&V, 1 PARTIAL)
- Verified: A6-01 launch token never routed to a stored arbitrary origin (0 requests
  to `evil.example.org`, V3); A6-02 all three size caps (V3); A6-03 desktop navigation
  deny-by-default, live Electron smoke (V3); A6-05 compose mount narrowed + lint
  (live `docker compose up` NOT run — no Docker); A6-06 OSV scan reproduced (viewer
  25 hits, same IDs; desktop now 2 hits — new advisory GHSA-c859-jr93-m5j4 minimatch);
  A6-07 IPC 15/15 incl. hidden TMPDIR, `~/.ssh/id_ed25519` rejected (V3); A6-08 UID
  validation (V3); A6-09 rechoir MIT from LICENSE file (V3); A6-10 NOTICE in dist and
  inside AppImage `app.asar` (V3); A6-11 token discarded on 401/403 (V3).
- Partial: A6-04 — checksums half done (v9 ZIP + nsis.7z OK; AppImage entry FAILED at
  verification time because the file listed the superseded Wave 5 pack); **signing
  BLOCKED (no certificate)**. CHECKSUMS re-issued by the coordinator post-Phase 22
  (see `FINAL_PRODUCT_ACCEPTANCE_REPORT.md`).
- **Release-gate disposition OPEN (not scored away):** prod `adm-zip` 5 HIGH + 3
  MODERATE, `fflate` 1 MODERATE, `uuid` 1 MODERATE; dev `tinypool` 2 CRITICAL,
  `vitest` 1 CRITICAL, `vite` 1 HIGH; plus desktop minimatch GHSA-c859-jr93-m5j4.
  All still present in the lockfiles, none upgraded or waived (V3).
- Not verified / not credited: CSP enforcement in a running server (SEC-06 PARTIAL —
  config mechanism verified, enforcement NOT_VERIFIED); live PACS; vulnerability
  scan from a network with registry access is still the required pre-release step
  for any future dependency change.

## Severity roll-up (69 findings)

| Severity | Total | FIXED_AND_VERIFIED | PARTIAL | ACCEPTED | OPEN |
|---|---:|---:|---:|---:|---:|
| P0 | 0 | 0 | 0 | 0 | 0 |
| P1 | 5 | 5 | 0 | 0 | 0 |
| P2 | 22 | 20 | 2 (A3-11, A6-04) | 0 | 0 |
| P3 | 42 | 37 | 4 (A1-05, A4-15, A4-18, A5-06) | 1 (A1-02) | 0 |
| **Total** | **69** | **62** | **6** | **1** | **0** |

All 5 P1s verified fixed: A2-01, A2-02, A3-01, A5-01, A5-02. Zero P0/P1 open.
The 2 open P2 residuals are both partials with a NOT_VERIFIED sub-item (A3-11
storage-exhaustion) or a blocked item (A6-04 signing).

## Prior findings (65 rows / 47 distinct IDs) — post-Phase 22

| Verdict | Rows | Note |
|---|---:|---|
| FIXED_AND_VERIFIED | 25 | Re-probed in Phase 22 (B-01, B-12, B-13, B-14, B-15, DIC-03, GEO-05, READ-01, V4-01, V4-02, V3-01, V3-03, PERF-004, PERF-009, SEC-02, SEC-07, AUD-09, AUD-10, AUD-16, + others) |
| CONFIRMED-FIXED | 32 | Carried from prior verification; NOT re-probed in Phase 22 (B-02–B-11, B-17, ADV-01/02, PAR-*, PERF-002/005, SEC-03, etc.). Status stands on the earlier evidence, not on Phase 22. |
| PARTIAL | 5 | PERF-006 (2 rows), SEC-06 (3 rows — same finding, three workstream rows) |
| REOPENED | 2 | B-16 (2 rows — Windows installer still does not exist) |
| NOT REPRODUCIBLE | 1 | V3-02 (win-unpacked/ gone) |

## End-to-end workflows A–G (V4, re-executed on the exact dist)

| Workflow | Verdict | Evidence |
|---|---|---|
| A — CT diagnosis | PASS | C 33/33, D 19/19, E 34/34, F 37/37, flip-rotate 35/35; A3-01 PNG caveat closed (export matches references exactly, total=0) |
| B — MRI | FAIL — not executed | No MRI dataset exists (raw Modality-tag inventory: all CT except OT) |
| C — X-ray | FAIL — not executed | No DX/CR dataset exists |
| D — PACS (mock) | PASS with limitations | QIDO 4 studies, WADO-RS loads, renewal fires; staff QIDO→WADO open absent by design; no live PACS |
| E — Failure recovery | PARTIAL | All executed failure cases handled; mid-WADO network interruption + interrupted save unexecuted |
| F — Multi-study session | PASS | F 37/37, comparison + linked scroll/window, different-patient refusal |
| G — Design / usability | PASS with notes | wave4 59/59; V4-01/V4-02 verified fixed |

## Headline regression numbers (Phase 22, exact dist)

Vitest **678/678** (36 files); modes 25/25; C 33/33; D 19/19; E 34/34; F 37/37;
flip-rotate 35/35; import-integrity 16/16; remediation 26/26; phase2 33/33;
wave2 62/62; wave3 9/9; wave4 59/59; Wave 1 probe 17/18 (0 failed, 1 info);
cache-eviction 7/7 (Wave 1 slice-178 mid-run death NOT reproduced by V4);
validators geometry 47/47, volume 36/36, large-series 15/15, comparison 10/10;
pydicom decoder 82/82 (V1). One load-induced harness abort (milestone C first run,
4/5, 15 s timeout under extreme VM load) — standalone re-run 33/33; recorded, not hidden.

## Not verified / not credited (carried forward honestly)

GPU-machine render; live PACS / real backend gateway / real portal launch; Docker
deployment run; CSP enforcement in a running server; memory at scale (500+/1000+/
5000-image series); real clinical series; Windows/macOS installers and
upgrade/rollback end to end (upgrade/rollback re-run by Wave 5 on the Wave 5 pack,
not re-run by V5 on the final pack); JPEG 2000/LS/RLE in the main decode path beyond
flat-pattern decodes; multiframe expansion; patient-mode launch against the real
VIARA portal; native file dialogs on a real machine; WebGL context loss at runtime
(synthetic only); any vulnerability-database check beyond the OSV scan; workflows
B and C (no datasets); storage-exhaustion / interrupted-save; A2-04 LUT application
(warn only); A3-02 staff auto-fetch (deliberately not wired); 3840×2160 / ultrawide
layouts; DSF 1.75.
