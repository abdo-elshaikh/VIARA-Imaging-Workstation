# Phase 1 of v0.2.1 final-version plan — implementation report

- **Authorization:** user said "ابدأ المرحلة الأولى" (Dec 3, 2026 05:10 EET).
- **Base:** remote `main` `02f46fa0d68f9b6b815a9359255da213a89a6c7e` (merge of PR #2).
  Working tree: `~/workspace/VIARA-Imaging-Workstation-review/`.
- **Date:** Dec 3, 2026. All numbers below were run fresh in this phase.
- **Release decision:** unchanged — **ENGINEERING_PROTOTYPE_ONLY, Gate H FAIL**.
  Nothing in this phase is clinical evidence.

## 1. The 40 px inset — outcome (a): blanket inset REMOVED, root cause fixed

- **What motivated it (from the record):** PR #1 has 0 comments / 0 review
  comments; commit `4715c13`'s message is a one-liner with no bug, bbox, or
  pixel counts. Public Actions API: browser-regression failed on 5 consecutive
  commits (`dbbfb6e0` → `cea25172`) and first passed on `4715c13`. The inset
  was the change that turned CI green. The CI failure PNGs exist unexpired
  but are not retrievable from this VM (ZIP endpoint 401 unauthenticated);
  the failure was reproduced locally instead.
- **Measured evidence:** baseline (inset 40) 35/35 PASS. With inset 0, every
  exact-restore pair failed by exactly **2,858 px, bbox [557, 0, 762, 14]** —
  a 205-px-wide, 14-row strip at the canvas top (rows 0–10 full-width,
  tapering on rows 11–13, rounded bottom edge; dark-slate popover colours
  `[96,103,110]`/`[42,54,63]` over pure-black letterbox). It is the **open
  Transform popover** (`.toolbar-popover.is-open`, `position: fixed;
  top: 88px`) overlapping the canvas: the baseline shot is taken menu-closed,
  every later shot menu-open. `flipV vs flipV-rotBack` failed by 776 px in
  the same strip (different button hover states). No other edge artifact
  exists. The inset blinded 121,120/631,240 px (**19.19%**).
- **Fix** (`tests/headless/flip-rotate-pixel-diff.mjs` only, +36/−2):
  `--inset 40` removed — full 860×734 canvas (631,240 px). `shot()` closes
  the Transform popover if open, then polls until `aria-expanded` is
  `'false'` (up to 5 s) + 250 ms settle before screenshotting. This replaces
  both `4715c13`'s inset and `cea25172`'s close-and-park — the latter
  screenshotted immediately after the close click and raced React's
  re-render, which is why it still failed in CI. The hardcoded mouse park
  was NOT restored (viewport-coupled, unnecessary). If the menu is ever still
  open after 5 s, the shot proceeds and the pixel check fails loudly with
  the strip in its bbox. `tests/headless/pixel_diff.py` untouched (`--inset`
  retained as an unused ad-hoc utility flag).
- **Results:** 35/35 PASS (fix run 1), 35/35 PASS (stability re-run,
  byte-identical log), 35/35 PASS (final full sweep). All restores exactly
  `{"changed": 0, "total": 631240}`. Recovered genuine pixels the inset had
  blinded: Flip H +105, Flip V +126, Rotate +207, Invert +58,544.
- **Evidence:** `completion/v021-phase1/inset/` (INSET-REPORT.md, diff map,
  top-strip crops, raw evidence PNGs, all three run logs).

## 2. V021_SHA256SUMS + .gitattributes — regenerated from LF bytes, 0 mismatches

- **Root cause (as proven in the delta review):** the previous file was
  generated on a Windows host from CRLF working-tree files; git stores LF.
  Independent cross-check in this phase: old file vs HEAD blobs =
  **24 OK / 19 MISMATCH** (18 CRLF + README.md, edited by `161fc42` after
  the last regeneration) — exactly the delta review's count.
- **Method:** tracked files hashed from `git show HEAD:<path>` (committed LF
  bytes); the 5 Phase 1-modified files hashed from working-tree bytes after
  a CR-byte check (LF-only, i.e. exactly what git stores on commit).
  Untracked gitignored build artifacts hashed from disk when present;
  absent ones keep their recorded hash. Scope unchanged: 61 paths, same order.
  Regeneration script: `/tmp/regen-v021-sums.py` (method documented in the
  file's header comment). 20 hashes changed (15 CRLF corrections + 5 Phase 1
  updates: README, test-release-provenance, v021-browser-verify,
  V021_CI_RECOVERY_REPORT, V021_FINAL_ACCEPTANCE_REPORT).
- **New file `.gitattributes`:** `* text=auto eol=lf` (with a comment
  explaining why). Verified: adding it caused **no mass line-ending churn**
  (`git status` shows only the new file plus the Phase 1 changes).
- **Verification:** `sha256sum -c VIARA/validation/V021_SHA256SUMS` from the
  repo root → **59 OK / 0 mismatches**. The 2 non-OK entries are the
  gitignored Windows installer files
  (`VIARA/builds/windows/VIARA Desktop Workstation-0.2.1-setup.exe` +
  `.blockmap`), absent from this checkout — expected and labelled in the
  header, not a failure.

## 3. Manifest + README staleness — fixed

- `VIARA/release-manifest.json` (7 keys only, verified by key-by-key diff vs
  HEAD; every other field/hash byte-identical, incl. all v0.1.0 artifacts):
  `version` 0.2.0 → **0.2.1**; `generatedAt` → 2026-12-03T03:13:18Z;
  `gitBaselineCommit` c0e005bd → **02f46fa0d68f9b6b815a9359255da213a89a6c7e**,
  with a `gitBaselineNote` stating the final immutable v0.2.1 candidate
  commit is NOT 02f46fa — it is set when these Phase 1 changes are committed
  from the user's Windows machine; `verification.viewerVitest` → 57/57 files,
  894/894 tests; `verification.headlessHarnesses` → 405 checks PASS (CI runs
  47020918103 / 47020917931 on 02f46fa); installer self-contradiction fixed —
  the note now reads BUILT_AND_VERIFIED_WINDOWS_HOST (0.2.0 installer built
  natively on Windows, sha256 `a7260024…`, 124,162,792 B) and states the
  v0.2.1 installer has not been built yet. JSON validated.
- `README.md` (line 92) and `VIARA/validation/V021_FINAL_ACCEPTANCE_REPORT.md`
  (line 7): "main is `4bdf962`" → "main is `02f46fa…` (merge of PR #2)".
  Tree-wide grep afterwards: **0 remaining false claims** (remaining
  `4bdf962` hits are correct historical references).
- **Coordinator annotation (not in the workstream scope):**
  `VIARA/validation/V021_CI_RECOVERY_REPORT.md` line 55 carried a third
  same-class stale statement; annotated in place as a dated inspection
  record (original sentence preserved, note added that main is now 02f46fa
  and `8eaf4cb` is merged). `V021_RELEASE_PROVENANCE.json:14`
  (`remoteMainCommitAtInspection: 4bdf962…`) left untouched — correctly
  historical. Manifest `integrationProbe` "(370/370)" left untouched —
  historical reference to the P6 sweep.

## 4. Flaky checks hardened + provenance negative test — all green

- **(a) wave2 cancel test** (`tests/headless/wave2-check.mjs`): new
  `delayDicomwebRequests(page, 600)` route handler holds every DICOMweb fetch
  ~600 ms in flight; the cancel poll clicks only while `inFlight() > 0` and
  asserts ≥1 fetch was provably in flight. Diagnosis found by probe: the
  delay alone was not enough — the old `count() > 0` "loaded" detector fired
  on the shell's "no study" label before any fetch started; fixed to require
  the loaded `من 5` text. Result: **64/64 PASS** (also in the final sweep).
- **(b) v021-browser IMG-02** (`tests/headless/v021-browser-verify.mjs`):
  fixed 900 ms sleep replaced by `waitForCanvasRender` — polls the drawImage
  readback until gradient + LUT bands are present on two consecutive polls
  (bounded 15 s; deterministic failure with last stats on timeout).
  Result: **20/20 PASS**; IMG-02 settled with nonZero 538756.
- **(c) v021-visual-DPR** (`tests/headless/v021-visual-and-dpr-verify.mjs`):
  viewport loop and DPR loop each wrapped in try/catch/finally; a
  timeout/error records that viewport's FAIL and the run continues; the run
  still exits non-zero if any check failed. Fault-injection proof: injected
  throw at 1920×1080 → run continued, 13/15, exit 1; injection reverted.
  Result: **15/15 PASS** first pass in the final sweep.
- **(d) Provenance negative test** (`scripts/test-release-provenance.mjs`):
  e2e assembly extracted into `assembleBlockedCandidate({windowsLicenses,
  linuxLicenses})`; new test rejects the candidate in 4 cases (windows
  omitted, linux omitted, windows `'absent'`, linux `'not-verified'`).
  Result: **8/8 PASS** (7 original + 1 new). No workflow gating logic changed.
- **Note:** during the fault-injection run a genuine slow-render flake
  appeared once at 3840×2160-2x2 (`Slice 3 / 5` timeout under load); it
  passed on both clean runs and is now contained per-viewport instead of
  killing the run. Worth watching in CI.

## 5. .refact/ + mirror policy — done

- **`.refact/`:** `git ls-files .refact` **34 → 0** (staged `git rm`
  deletions; `.gitignore` line 29 still blocks re-adding). No other tracked
  file touched.
- **Mirror policy:** inspection showed `VIARA/validation/` copies are NOT
  live mirrors — they are the **frozen Phase 5 snapshot** (their README
  says so; they last changed at `c0e005b`/`0eec1e1` while live harnesses
  moved on in v0.2.1). Policy implemented: frozen snapshot, never edit
  except by deliberate re-freeze, never delete. Documented in
  `VIARA/validation/MIRROR_POLICY.md`.
- **Drift check:** `scripts/check-validation-mirrors.mjs` + baseline
  `scripts/validation-mirror-baseline.json` (60 files, frozen at 02f46fa).
  Check A frozen integrity + check B source sync. Result: **PASS** —
  60/60 integrity, 48 identical to live source, 4 expected divergences
  (flip-rotate, milestone-c, milestone-f, wave2 — the last added by the
  coordinator after Phase 1 changed the live wave2 harness; the flip-rotate
  note was updated to record the inset removal). Negative-tested by
  workstream 5 (deliberate tampering failed, then restored). Not wired into
  CI yet (see open items).

## Final verification (all fresh, this phase)

| Check | Result |
|---|---|
| tsc | 0 errors |
| Vitest | **894/894, 57 files** |
| Python validators (47+36+15+10+12) | **120/120** |
| `npm run build` + `build:verified` + mount gate | PASS, exit 0 |
| Dist | `index-CjTyf25J.js`, 5,089,091 B, md5 `bc0c7edecd2a43a9360193984c9c2b58`, sha256 `3dbcac30a5e55b37f3dfe82ef270aba66a5c0b5dc5f0cc4cfa8ef11f2cdc7035` — **byte-identical to the delta review's build** (no viewer source changed) |
| Headless sweep (13 workflow harnesses) | **405/405**: C 33/33, E 34/34, F 37/37, flip-rotate 35/35, phase2 34/34, wave2 64/64, wave4 59/59, modes 25/25, remediation 26/26, cache-eviction 7/7, v021-browser 20/20, v021-visual-DPR 15/15, import-integrity 16/16 |
| Milestone D probe (extra, not in the 405) | 19/19 |
| Release-provenance tests | **8/8** (incl. new negative test) |
| Mirror drift check | PASS (60/60 integrity, 4 expected divergences) |
| V021_SHA256SUMS | 59 OK / 0 mismatches / 2 expected-missing (Windows installer files) |

**Process note:** the first sweep run was interrupted by a runtime restart
during wave2-check (session lost; log-verified results C/E/F/flip-rotate/
phase2 kept). The remaining harnesses were re-run from wave2 onward;
wave2 passed 64/64 on the re-run. No harness was double-counted.

## Changed files (vs 02f46fa)

- Modified (10): `README.md`, `VIARA/release-manifest.json`,
  `VIARA/validation/V021_CI_RECOVERY_REPORT.md`,
  `VIARA/validation/V021_FINAL_ACCEPTANCE_REPORT.md`,
  `VIARA/validation/V021_SHA256SUMS`,
  `scripts/test-release-provenance.mjs`,
  `tests/headless/flip-rotate-pixel-diff.mjs`,
  `tests/headless/v021-browser-verify.mjs`,
  `tests/headless/v021-visual-and-dpr-verify.mjs`,
  `tests/headless/wave2-check.mjs`
- Deleted (34, staged): all tracked `.refact/` files
- New (6): `.gitattributes`, `VIARA/validation/MIRROR_POLICY.md`,
  `scripts/check-validation-mirrors.mjs`,
  `scripts/validation-mirror-baseline.json`,
  `completion/v021-phase1/PHASE1-REPORT.md` (this file),
  `completion/v021-phase1/inset/*` (evidence)
- Untracked, not part of Phase 1: `REVIEW-REPORT.md`,
  `REVIEW-REPORT-02f46fa.md` (prior review deliverables)

## Open items / what Phase 1 does NOT close

1. **Parallel ROI candidate `61628343`** (parent `94a5fe0`, local branch
   `qualification/v0.2.1-roi` in this clone; user uploaded it ~05:14 EET
   during Phase 1; push from this VM failed — no GitHub credentials here,
   user pushes from Windows). Phase 1 was built on `02f46fa` only. Before a
   final candidate is frozen, the Phase 1 fixes and the ROI fix must be
   merged/re-based onto one line — a decision for the parent/user, not taken
   here.
2. **Mirror drift check not wired into CI** (trivial follow-up: add
   `node scripts/check-validation-mirrors.mjs` to a workflow).
3. **Soak harness still manual-only** (not in any workflow); Orthanc 8/8
   still local-only. The 3840×2160-2x2 slow-render flake (one occurrence
   under load) is contained, not eliminated.
4. **Package workflows + final provenance assembly have not run on the
   Phase 1 tree** — CI runs on the new commit happen after the user pushes
   from Windows. The v0.2.1 Windows installer is not built yet.
5. **Delivery:** source ZIP prepared (not uploaded) at
   `~/workspace/delivery/VIARA-Imaging-Workstation-source-v021-phase1.zip`
   — see the coordinator's final message for bytes/md5/file count. Recipe:
   exclude node_modules, .git, dist, release, VIARA/builds, completion/,
   datasets/.venv; include everything else (incl. .dcm fixtures, PNGs,
   the two review reports).
