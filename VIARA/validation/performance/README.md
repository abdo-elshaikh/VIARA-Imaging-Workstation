# Validation — performance

## Leak fix (Phase 3 Step 6, leak P1) — logs in this directory

RB-C protocol re-run on dist `index-Dhk6qB1u.js` (Step 6 build; Steps 7–10 do
not touch the close paths, so the soak applies to the final dist's code):

- Probe-2, 30 open/close cycles (`probe-2-heap-run1.log`): whole-run slope
  **+0.0478 MB/cycle** (RB-C baseline +0.1779, −73%); steady-state slopes
  cycles 11–30 **+0.0170**, 16–30 +0.0122, 21–30 +0.0093 (tolerance ≤0.02).
  The whole-run slope stays above tolerance only because of a first-6-cycle
  warm-up ramp.
- 30-min soak (`probe-4-soak-run1.log`): **483 loops in 1809.7 s, 0 errors**,
  forced-GC heap slope **+0.0061 MB/loop — MEETS the ≤0.02 tolerance**
  (RB-C baseline +0.1105 MB/loop, R²=0.9975; final forced-GC heap 24.49 MB vs
  RB-C's 75.78 MB). Late-window slopes: loops≥100 −0.0001, loops≥150 −0.0062 —
  the heap plateaus at ~25–27 MB. Listeners flat 354 → 354; longtasks 0 → 0.
- Buffer retainers (`buffer-8k-after-run1.log`, `buffer-8k-soak-after.log`):
  **3 × 8 KB (0.02 MB)** vs RB-C's 4,752 × 8 KB (37.13 MB); the 3 are live
  viewport images, not metadata retention.
- Residuals (honest): DOM nodes +12/cycle during probe-2 warm-up (flat 2620
  for the rest of the soak); ~60 KB retained UID strings from the session
  audit trail (by design). Re-confirmed on the final dist by wave3-check
  W3-03 heap delta **0.5 MB** (bar < 15 MB).

**Verdict: leak P1 FIXED.**

## Scale benchmark (completion cycle, `../performance_benchmark.json`)

50 images 19.57 ms (2554.9 img/s); 200 → 70.01 ms; 500 → 168.94 ms;
1000 → 294.82 ms; 2000 → 624.72 ms; 5000 → 1224.78 ms (4082.4 img/s,
+5.70 MB heap delta). Not re-run in Phase 5 (same dist family as the
completion benchmark; the numbers are cited, not re-measured here).

## UI / functional metrics (completion cycle, `../ui_and_functional_metrics.json`)

Desktop 1280×720…3840×2160: topbar 40 px, single-row toolbar 44 px,
statusbar 24 px, `clippedButtons: 0`, `overflowX: 0`, `pageErrors: []`.
2×2 cell min-height at 1440×900: 294.5 px (baseline 252.4 px).
Mobile Patient Viewer 390×844: `overflowX: 0`, `pageErrors: []`.
Superseded in part by the Phase 4 redesign measurements
(`completion/phase4/measurements/measure-after.json`: 1×1 canvas 860×717
@1400×900, 48.94 %win / 85.28 %center; 2×2 canvas 427.5×324.5) — see
`completion/phase4/redesign-report.md` §7 for the current numbers and the
T1/T3/T4/T5/T6 marginal misses.
