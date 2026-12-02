# v0.2.1 Memory Soak Report

**Result: PASS — local engineering gate only**  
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

Machine-readable samples and metrics: [`v021-soak-results.json`](../../artifacts/validation/v021-soak-results.json).
