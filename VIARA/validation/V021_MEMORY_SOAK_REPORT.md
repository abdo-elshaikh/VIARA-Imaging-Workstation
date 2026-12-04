# v0.2.1 Memory Soak Evidence

## Frozen candidate `2d3c229` attempt — FAILED / INCOMPLETE

The requested 1,800-second run did not complete. At loop 350, the harness timed
out after 60 seconds waiting for `Slice 1 / 200` during the periodic 200-slice
synthetic series import. The captured UI state showed one imported study and
the application error `Could not load this image: it failed to decode — the
image failed to load (nothing was cached for it)`. The viewport did not become
ready; this is more than a missing test label.

- Last emitted sample was loop 349 at 1,567.1 seconds. Loops 347–349 measured
  36.033, 35.965, and 36.014 MB JS heap; DOM stayed at 1,118 nodes and the
  cache reported zero images. The failure state had no page or console errors.
- The failed run wrote no valid completion metrics or regression slopes. The
  existing machine-readable result below is dated 2026-12-02 and belongs to a
  prior historical run; it is not evidence that this frozen-candidate attempt
  passed.
- No assertion or timeout was weakened, and no second soak was started. The
  intermittent large-series decode/load failure remains unresolved and blocks
  closing MEM-01.

Failure screenshot: [`v021-soak-failure-exact-2d3c229.png`](../../artifacts/validation/v021-soak-failure-exact-2d3c229.png).

## Runtime continuation — bounded re-import smoke, not a soak

The current dirty worktree ran the corrected minimal harness against the exact
copied viewer distribution on 2026-12-04. Two imports of the same 200-slice
synthetic dataset completed, with 4 total study transitions. For each import,
the expected image ID matched the decoded image and the subsequent rendered
image; the worker request completed with zero pending jobs, pixel count was
4,096 for the 64×64 single-component image, and the cache status showed one
tracked image. Browser page and console errors were zero.

This is a short non-reproduction only. It does not establish a fix, prove
per-image cache membership at render time, exercise eviction, or substitute
for 1,000 transitions or a continuous soak. Exact identity and per-import
readiness samples are recorded in
[`readiness-semantic-smoke-06`](../../artifacts/validation/runtime-investigation/readiness-semantic-smoke-06/lifecycle-results.json);
the copied distribution's canonical file manifest is in the same directory.
The source HEAD is `2d3c2297c0e695836a5fe11367b38caea1cd1457` with dirty-worktree
identity `6cad9d627def221222a5ac398658147546a08eece5223387bb824f1e825b6176`.
The tested bundle is `index-DvAOo_Y4.js`, SHA-256
`7a8fa5a7dec33e950d436cc3a6a3efcde52656a9d9defa5bd03c98002808d04b`;
distribution-manifest SHA-256 is
`d70658f87ec5f22f2af71d257cbd1727cd9a08e9c9b934816445265b7638fe16`.
Chrome 158.0.8127.108 ran on Windows 11 build 26300 with SwiftShader.

The 59-transition / 17-cycle failed attempt and 1,025-transition / 500-cycle
successful attempt remain historical. Both results use the same
`unqualified-local-targeted-remediation` label and declared distribution hash
`37384cc9…`; neither contains a distribution path, per-bundle digest, or
harness hash. Their exact source and bundle identities therefore cannot be
determined retrospectively. The successful run is not proof against the
failure observed in the failed run.

The controlled response-hold cancellation check
[`cancellation-held-response-replay-20261204T1535`](../../artifacts/validation/runtime-investigation/cancellation-held-response-replay-20261204T1535/lifecycle-results.json)
completed 28 lifecycle transitions in 236.5 seconds and passed its
pending-request/stale-response assertions. It is not a soak. Separate
current-bundle MPR and non-MPR 30-minute soaks are recorded below, as are
60-/120-minute MPR soaks. CPU-bound decoder interruption remains pending, and
the original intermittent cache failure remains unresolved.

The current bundle separately completed 1,002 lifecycle transitions / 500
cycles in 458.7 seconds. Every recorded close had zero cached images and zero
pending decoder jobs; sampled JavaScript heap was 31.7–42.8 MB and DOM counts
stabilized at 1,397 after cycle 100. The telemetry ring dropped 1,171 older
events, and the run did not collect RSS/GPU/WASM or forced-GC soak slopes.
This lifecycle result is not a memory-soak pass; see
[`lifecycle-1000-current-bundle-20261204T1540`](../../artifacts/validation/runtime-investigation/lifecycle-1000-current-bundle-20261204T1540/lifecycle-results.json).

The current-bundle MPR soak
[`mpr30-current-bundle-20261204T1545`](../../artifacts/validation/runtime-investigation/mpr30-current-bundle-20261204T1545/soak-results.json)
completed 1,801.7 seconds / 446 loops with `acceptancePassed: true`. Baseline
post-mount heap was 21.468 MB, final 37.175 MB, maximum 37.26 MB; whole-run
slope was 0.01374 MB/loop and steady-state slope 0.01175 MB/loop. Average MPR
switch was 1,863.1 ms; average 200-slice load 1,452.4 ms. All closes were
clean, final cache and pending decoder jobs were zero, and page errors and
runtime failure events were zero. There were 128 console messages, all
warnings: 59 crosshairs viewport-count, 68 image-ID lookup, and one missing
`viara-mpr-3d` viewport warning. The bounded diagnostic ring retained 512
records and dropped 133,357 older events. V8 backing-storage, physical GPU,
and Electron RSS were not observable in this headless SwiftShader run.

The current-bundle non-MPR soak
[`nompr30-current-bundle-20261204T1617`](../../artifacts/validation/runtime-investigation/nompr30-current-bundle-20261204T1617/soak-results.json)
completed 1,800.6 seconds / 1,173 loops with `acceptancePassed: true`. Baseline,
final, and maximum heap readings were 21.464, 33.824, and 34.427 MB; whole-run
and steady-state slopes were 0.00511 and 0.00491 MB/loop. All closes were
clean; page errors, console messages, runtime failure events, pending requests,
and pending decoder jobs were zero. There were 2,786 decoder jobs posted and
completed, two active workers, and one tracked Blob URL in the final sample.
The bounded 512-record ring dropped 683 older events. Backing-store,
physical-GPU, and Electron RSS telemetry were not available in headless
SwiftShader. This 30-minute run did not exercise MPR.

The sequential 60-minute MPR soak
[`mpr60-current-bundle-20261204T184753`](../../artifacts/validation/runtime-investigation/mpr60-current-bundle-20261204T184753/soak-results.json)
completed 3,603.9 seconds / 851 loops with `acceptancePassed: true`. Baseline,
final, and maximum heap were 21.453, 39.622, and 40.305 MB; whole-run and
steady-state slopes were 0.00877 and 0.00811 MB/loop. All closes were clean,
with zero page/runtime failures and no final pending requests or decoder jobs.
It logged 128 console warnings (48 crosshairs viewport-count, 79 image-ID
lookup, one missing MPR viewport); 429,242 older diagnostics were dropped by
the 512-event ring. Average MPR switch / 200-slice load were 2,305.8 / 1,334.9
ms. Physical-GPU, V8 backing-store, and Electron RSS were unavailable.

The sequential 120-minute MPR soak
[`mpr120-current-bundle-20261204T194819`](../../artifacts/validation/runtime-investigation/mpr120-current-bundle-20261204T194819/soak-results.json)
completed 7,206.9 seconds / 1,267 loops with `acceptancePassed: true`.
Baseline, final, and maximum heap were 21.446, 41.692, and 42.876 MB;
whole-run / steady-state slopes were 0.00671 / 0.00637 MB/loop. All closes
were clean, with zero page/runtime failures and no final pending requests or
decoder jobs. It logged 128 console warnings (59 crosshairs viewport-count,
68 image-ID lookup, one missing MPR viewport); 900,657 older diagnostics were
dropped. Average MPR switch / 200-slice load were 3,606.2 / 1,395.2 ms.
Physical-GPU, V8 backing-store, and Electron RSS were unavailable.

Across these four independent current-bundle runs, cumulative successful
runtime was 14,413.1 seconds and 3,737 loops; this is not one uninterrupted
four-hour process. The same product bundle and distribution-manifest hash
were tested, with each run retaining its own source/worktree and harness
provenance. Passing these memory/runtime checks is non-reproduction, not proof
that the historical cache-absence failure is fixed.

## Historical run — 2026-12-02 (not exact-source release evidence)

**Historical result: PASS — local engineering gate only**

**Run:** 2026-12-02T20:47:31Z

**Runtime:** Windows x64, Node.js 22.17.0, Playwright Core 1.49.1, Chrome for Testing 159.0.8154.6

## Configuration and coverage

- Configured duration: 1,800 seconds; measured duration: 1,804.2 seconds.
- MPR enabled; each transition waited for the MPR panel's `ready` phase before returning to Stack.
- Each loop imported the five-slice phantom, navigated to slice 3, imported the LUT-overflow, padding, and deflated fixtures, and closed all studies.
- The 200-slice synthetic series was loaded on loop 1 and every tenth loop thereafter.
- V8 garbage collection was requested before each heap sample. The cache-status check required zero cached images and no remaining studies after each close.

## Results

| Metric | Result | Gate |
|---|---:|---:|
| Completed loops | 515 | — |
| MPR transitions | 515 / 515 | — |
| 200-slice loads | 52 | — |
| Baseline post-mount JS heap | 16.695 MB | — |
| Final JS heap | 31.166 MB | — |
| Maximum sampled JS heap | 31.167 MB | — |
| Whole-run regression slope | 0.00899 MB/loop | Informational |
| Steady-state regression slope | **0.00752 MB/loop** | **≤ 0.05 MB/loop** |
| Average MPR transition to `ready` | 1,831.2 ms | Informational |
| Average 200-slice load | 1,339.3 ms | Informational |
| Clean study/cache closes | **PASS** | Required |
| Browser page / console errors | **0 / 0** | Required |

The measured steady-state slope is below the unchanged 0.05 MB/loop limit. A shorter 180-second diagnostic did not meet that limit; it is not the qualification result. A separate five-minute MPR-ready run measured 0.03525 MB/loop before the 30-minute run.

## Scope and limitations

These are forced-GC JavaScript heap measurements from the synthetic headless workload. They do not measure total process RSS, GPU/driver allocations, long-term behavior on clinical series, or clinical suitability. At the time of this historical soak, the source worktree was dirty and uncommitted; this report does not establish exact source-to-artifact provenance or release readiness.

Historical machine-readable samples and metrics: [`v021-soak-results.json`](../../artifacts/validation/v021-soak-results.json). Its result predates and must not replace the failed frozen-candidate attempt above.
