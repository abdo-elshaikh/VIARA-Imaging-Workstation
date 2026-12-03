# 40 px inset — investigation and removal (Phase 1, Workstream 1)

- **Date:** Dec 3, 2026
- **Baseline:** `02f46fa` (review clone `~/workspace/VIARA-Imaging-Workstation-review/`)
- **Outcome: (a)** — blanket inset replaced with a targeted fix at the source.
  No inset of any size remains in the harness; comparisons are full-canvas.
- **Files changed:** `tests/headless/flip-rotate-pixel-diff.mjs` only.
  `tests/headless/pixel_diff.py` unchanged (`--inset` option retained as an
  ad-hoc utility flag; no harness passes it now).

## 1. What motivated the inset (from the record)

- PR #1 has **0 comments and 0 review comments** (public GitHub API) — no
  discussion of the inset anywhere.
- Commit `4715c13` ("Compare transformed viewport image pixels only",
  Dec 2 23:57 EET) has a one-line message with no bug, bbox, or pixel counts.
- The public Actions API shows the browser-regression workflow **failed on
  five consecutive commits** (`dbbfb6e0` → `cea25172`, runs 46975354300 →
  46979098548) and **first passed on `4715c13`** (run 46979847558,
  `success`). The inset was the change that turned CI green.
- Commit `781cdd07` uploads `flip-rotate-debug` PNG artifacts on harness
  failure. Such artifacts **exist and are not expired** for the two failing
  runs that had the upload step (run 46979098548 on `cea25172`, 59,862 B;
  run 46978327609 on `781cdd07`, 72,825 B) — but they are **not
  retrievable from this VM**: the artifact ZIP endpoint returns 401
  ("Requires authentication") unauthenticated, and the connected GitHub
  MCP server exposes no artifact-download tool. The original CI failure
  evidence therefore could not be inspected; the failure was reproduced
  locally instead (see §2).
- Sequence context: `845a7f06` moved screenshots to the canvas element,
  `cea25172` added close-menu + park-mouse-at-(1399,899) in `shot()` and
  **still failed in CI** (run 46979098548), and `4715c13` deleted that fix
  and added the inset four minutes later.

## 2. Reproduction — the inset was masking one measured artifact

Baseline run of the unmodified harness (inset 40): **35/35 PASS**,
canvas 860×734, compared interior 780×654 = 510,120 px
(`run-baseline-inset40.log`).

Re-running `pixel_diff.py` with inset 0 on the saved baseline screenshots:

| Pair | changed (inset 0) | bbox | Meaning |
|---|---|---|---|
| base vs flipH-back | **2,858** | [557, 0, 762, 14] | must be 0 — FAILS |
| base vs base-restored | **2,858** | [557, 0, 762, 14] | must be 0 — FAILS |
| base vs base-restored-2 | **2,858** | [557, 0, 762, 14] | must be 0 — FAILS |
| base vs invert-back | **2,858** | [557, 0, 762, 14] | must be 0 — FAILS |
| flipV vs flipV-rotBack | 776 | [559, 0, 729, 12] | must be 0 — FAILS |
| base vs flipH | 3,577 | [10, 0, 852, 377] | 719 true flip px + 2,858 artifact |
| base vs invert | 538,580 | [63, 0, 797, 734] | control |

The restore-pair artifact is **exactly 2,858 px in every case**, confined to
**x 557–761, y 0–13** — a 205 px wide, 14-row strip at the top of the canvas.
Row counts: y 0–10 have exactly 205 changed px each; y 11–13 taper
(203/201/199) — a rounded bottom edge. Pixel colours in the later shots are
dark slate (`[96,103,110]`, `[26,35,43]`, `[42,54,63]`) against pure black
`[0,0,0]` in the baseline: this is the **open Transform popover panel**
(`.toolbar-popover.is-open`: `position: fixed; top: 88px`) overlapping the
canvas top edge. The baseline shot is taken with the menu closed; every later
shot is taken with it open (the popover stays open across transform clicks),
so every base-vs-later comparison carries the strip. The 776 px
flipV-vs-rotBack diff (both shots menu-open, bbox [559,0,729,12], maxDiff 92)
is the same popover with different button hover states. The strip matches the
earlier `845a7f06` finding (popover edge, bbox y 0–5, x 557–761).

No other edge artifact exists: outside the strip, base vs flipH has 719
changed px (x 10–851, y 216–376 — genuine phantom marker pixels, including
~105 px within 40 px of the canvas edge that the inset was blinding).

Blinded area removed: inset 40 discarded 121,120 of 631,240 px (**19.19%**).

## 3. The fix (targeted, at the source)

In `shot()` (`tests/headless/flip-rotate-pixel-diff.mjs`): if the Transform
toggle's `aria-expanded` is `true`, click it to close the popover, then **poll
until `aria-expanded` is `'false'` (up to 5 s) plus a 250 ms settle** before
screenshotting. If it is still open after 5 s, a warning is logged and the
shot proceeds — the pixel check then fails loudly with the strip in its bbox
instead of being silently masked.

Why this succeeds where `cea25172` failed: `cea25172` screenshotted
immediately after the close click, racing React's re-render (the popover is
a CSS-class change, `is-open` → `is-closed`, applied on re-render; there is
no close animation to wait out — `.is-closed` moves it off-screen
immediately once applied). The poll waits for the close to actually land.
The hardcoded mouse park at (1399, 899) was **not** restored: it is
viewport-coupled and unnecessary — with the popover closed nothing overlaps
the canvas, and the mouse resting on the toolbar toggle cannot appear in a
canvas-element screenshot. Two consecutive green full-canvas runs confirm it
is not needed.

In `pixelDiff()`: the `'--inset', '40'` argument is removed; the comparison
is the full 860×734 canvas (631,240 px).

## 4. Verification

| Run | Result |
|---|---|
| Baseline, inset 40 (unmodified harness) | **35/35 PASS** (Flip H 614/510,120; Invert 480,036) |
| Fix run 1, full canvas | **35/35 PASS** (Flip H 719/631,240; Flip V 752; Rotate 1,299; Invert 538,580; all restores exactly 0) |
| Fix run 2, full canvas (stability re-run) | **35/35 PASS**, byte-identical log to run 1, no warnings |

Direct re-check of the fix run 1 screenshots with inset 0: base vs
flipH-back, base vs base-restored, base vs invert-back, flipV vs
flipV-rotBack are all `{"changed": 0, "total": 631240, "maxDiff": 0,
"bbox": null}`.

Recovered genuine pixels the inset had blinded: Flip H +105, Flip V +126,
Rotate ±90° +207, Invert +58,544 vs the inset-40 counts. The Invert control
(538,580 px) is now much closer to the audit's full-canvas expectation than
the inset-40 count (480,036).

Runs used `TMPDIR=~/workspace/.verify-tmp/...` under
`flock -w 1800 ~/workspace/.verify-tmp/headless.lock` (serialized with the
other Phase 1 workstreams). Dist was the review's existing build
(`index-CjTyf25J.js`, md5 `bc0c7edecd2a43a9360193984c9c2b58`) — no rebuild
was needed. No full Vitest suite or 405-check sweep was run (coordinator's
job at the end); only this harness.

## 5. Evidence in this directory

- `diffmap-base-vs-flipH-back-inset0.png` — changed pixels (red) on the full
  canvas, inset 0: only the top strip.
- `topstrip-comparison.png` (and `topstrip-base.png` / `topstrip-flipH-back.png`)
  — 3× crops of canvas rows 0–39, x 500–820: black in base (menu closed),
  popover panel in flipH-back (menu open).
- `evidence-base-menu-closed.png`, `evidence-flipH-back-menu-open.png` —
  the raw screenshots the measurement was made from.
- `run-baseline-inset40.log`, `run-fix-1.log`, `run-fix-2.log` — full harness
  output of the three runs above.

## 6. Left open / notes for the coordinator

- The original CI-only failure was **reproduced locally and explained**, not
  merely unreproduced: outcome (a) with a measured root cause (this report),
  not outcome (b).
- The CI failure PNGs (`flip-rotate-debug` artifacts on runs 46979098548 /
  46978327609) still exist unexpired on GitHub but need an authenticated
  download; nobody has inspected them. The local measurement makes them
  unnecessary for this fix, but they are the only direct record of the exact
  CI failure.
- `scripts/check-validation-mirrors.mjs` EXPECTED_DIVERGENCE entry for the
  live flip-rotate harness mentions `4715c13 (blanket --inset 40)` as live
  history; the live file no longer contains the inset. The note is historical
  and the mirror check still passes (file already listed as diverged), but
  the wording is now stale — a one-line touch for whoever next edits that
  script (not this workstream's file).
- The fix's close-wait relies on the popover having no close animation; if
  the toolbar is ever redesigned with an animated popover close, the 250 ms
  settle may need revisiting. The failure mode is loud (restore checks fail
  with the strip bbox), not silent.
- Release decision unchanged by this workstream: ENGINEERING_PROTOTYPE_ONLY,
  Gate H FAIL.
