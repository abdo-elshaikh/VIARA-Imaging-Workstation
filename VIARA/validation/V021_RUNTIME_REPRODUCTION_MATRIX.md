# v0.2.1 Runtime Reliability Reproduction Matrix

This matrix distinguishes current-build evidence from historical runs whose
source/distribution identity was not captured. Runs used Windows 11 build
26300, Node 22.17.0, headless SwiftShader, and viewport 1400×900. The
two-import smoke used Chrome 158.0.8127.108; the controlled cancellation and
1,000-transition runs used bundled Chromium 131.0.6778.33. Both used
`--no-sandbox --use-gl=angle --use-angle=swiftshader
--enable-unsafe-swiftshader`; each run's exact executable and flags are in its
provenance record.

## Common tested product identity

All four current 30-/60-/120-minute soak runs served the same copied product
bundle `index-DvAOo_Y4.js` (SHA-256
`7a8fa5a7dec33e950d436cc3a6a3efcde52656a9d9defa5bd03c98002808d04b`) from
source revision `2d3c2297c0e695836a5fe11367b38caea1cd1457`. Their viewer-source
manifest hash is `922f5c57760bb3090238b93feab8a707f90167ddc17135d5846d25efb9d7e0cd`;
the canonical copied-distribution manifest hash is
`d70658f87ec5f22f2af71d257cbd1727cd9a08e9c9b934816445265b7638fe16`.
Each run independently records its dirty-worktree hash and actual temporary
distribution path; those worktree hashes differ because evidence documents
were being reconciled between runs, while the product source manifest and
served files remained identical. This is a stable tested-artifact identity,
not a clean release commit or proof that the intermittent failure is fixed.

## Later local build and bounded verification — 2026-12-04

The later viewer build is `index-ChzlxOGj.js` (5,097,373 bytes; SHA-256
`4e6b92f52c4a415f08aa49720e0fa0c91f6305254bd46593c9c4bac436cdee31`), with
16 distribution files and canonical manifest SHA-256
`71c310e2dd82862a6e34b60e46eb7ccbdb8ef37c27d9d24c1e8a6950f4350c02`.
The 20-check browser regression passed on `apps/viewer/dist`; the complete
viewer suite passed 925/925 and the production TypeScript/Vite build passed.
These checks do not replace runtime or package qualification. All earlier
rows labeled "current bundle" refer to `index-DvAOo_Y4.js` above, not this
later build.

After the first harness correction, the source snapshot at that point was HEAD
`2d3c2297c0e695836a5fe11367b38caea1cd1457`, dirty-worktree identity
`ca19f16bd2c97f620fe397a307b299fdf70349c9a8e32abff0e1374ac0e11394`, and
viewer-source manifest
`06ffefc0a8a7649db206a11cb8ed8689b11a366825dfb29e12a9ab1ce17bffc8`.
The post-fix harness hashes are recorded in the
[runtime root-cause report](V021_RUNTIME_ROOT_CAUSE_REPORT.md). This is a
source snapshot, not a runtime test identity.

The bounded cache-eviction attempt
[`cache-eviction-focused-20261204T222701`](../../artifacts/validation/runtime-investigation/cache-eviction-focused-20261204T222701/lifecycle-results.json)
copied the later distribution to
`C:\Users\Abdo\AppData\Local\Temp\viara-v021-lifecycle-HJOtfB\dist`, but
stopped at startup before any study was imported. Injected test telemetry
failed with `COUNTER_KEY_LIMIT is not defined`; this is a harness
initialization failure, not a product cache failure and not an eviction test.
The failed attempt records its own pre-fix dirty-worktree identity
`8d971fa317b5af0761ec25c63c749ab98208c2efab828949dbb892b3a0a972ba`,
viewer-source manifest
`978dba36c39ee8a27d06c99e618f809bd1b389268b20edb7a787d13bd7e84fa7`, and
harness hashes in its result. It launched
`C:\Users\Abdo\AppData\Local\ms-playwright\chromium-1148\chrome-win\chrome.exe`
with `--no-sandbox --use-gl=angle --use-angle=swiftshader
--enable-unsafe-swiftshader`; browser version was not captured before the
startup failure. The attempt, screenshot, and exact distribution manifest
[`tested-distribution-manifest.json`](../../artifacts/validation/runtime-investigation/cache-eviction-focused-20261204T222701/tested-distribution-manifest.json)
are retained. Its historical artifact reference is null; artifact
`15747567632` remains a separate historical reference and was not used for
this local bundle.
Telemetry initialization and startup error reporting were corrected
afterward. The corrected telemetry initializer passed a lightweight blank-page
Chromium smoke (`droppedCounterKeys: 0`); this validates only injection
bootstrap, not application startup, cache behavior, or lifecycle qualification.
The full runtime attempt was not rerun.

The cache-pressure retry was withheld rather than lowering the existing
memory floor. Available physical memory was 1,106 MiB, only 82 MiB above the
harness's 1 GiB floor, leaving inadequate headroom for the 512 MiB cache
workload. Cache eviction/reload remains **INCOMPLETE**.

| Experiment | Status | Evidence / limitation |
|---|---|---|
| Same 200-slice dataset: import, verify, close, re-import | **PASS — bounded smoke only** | Two imports, 4 total lifecycle transitions; expected/rendered IDs matched (`dicomfile:0`, `dicomfile:200`), 4,096 valid pixels, decoder pending count 0, viewport render correlated. See `readiness-semantic-smoke-06/lifecycle-results.json`. This is a non-reproduction, not a fix. |
| Earlier same-dataset re-import failure | **CONFIRMED historical application-visible failure** | Decoder completion and `STACK_NEW_IMAGE` were followed by the cache-absence error. Complete causal ordering and source/bundle identity are unresolved. |
| Different synthetic datasets | **PASS — current bundle** | Six datasets (`synthetic-comparison`, `synthetic-ct-oblique`, `synthetic-large-volume`, `synthetic-tilted`, `synthetic-volume-phantom`, `synthetic-volume-shifted`) imported successfully in the controlled cancellation run; exact result and bundle identity are recorded there. |
| Close study while decoder work is pending | **PASS — controlled response-hold injection, one iteration** | In `cancellation-held-response-replay-20261204T1535`, a real worker response for image `dicomfile:622` was held after decoder completion but before delivery, while the image-load request remained pending. Close verified 0 study cards, 0 cache images, no visible measurements; a different synthetic study was opened before releasing the held response. |
| Cancellation, worker reuse, stale callback isolation | **PASS — pending request / stale response path; CPU-bound interruption remains unverified** | After delayed response release, the new study UID remained current, no stale image rendered, no measurements or loading error appeared, worker 2 completed new-study decoder work, the held worker-1 request settled, pending jobs returned to 0, and worker errors were 0. This controlled injection tests the pending promise/callback lifecycle; it does not demonstrate interrupting CPU work inside the decoder. |
| Immediate reopen after cache cleanup | **PASS — synthetic workflows** | The current-bundle cancellation run closed to 0 studies / 0 tracked cache images and reopened a distinct synthetic study with a different study UID and valid rendered image; measurements remained empty. This does not prove an eviction/reload path. |
| Cache eviction while active image references remain | **INCOMPLETE** | An earlier 260-image pressure workflow reached the tracked 256-image threshold but observed zero cache-removal events and no reload. The latest cache-only attempt was withheld before import because available memory (1,049,387,008 bytes) was below the unchanged 1,073,741,824-byte floor. No eviction or reload was demonstrated. |
| At least 1,000 lifecycle transitions | **PASS — prior tested bundle only** | `index-DvAOo_Y4.js` completed 500 import/close cycles on the 5-slice synthetic CT phantom; final cache and pending decoder jobs were zero, with zero page, console, runtime, or worker errors. Bounded event telemetry dropped 1,171 oldest events; failure records were not dropped. The later `index-ChzlxOGj.js` has not completed this test. |
| Original 30-minute non-MPR workload | **PASS — current bundle, 1,800.6 seconds / 1,173 loops** | `nompr30-current-bundle-20261204T1617`; 200 fixture files, all clean closes, 0 page/console/runtime errors, zero pending requests/jobs; whole-run / steady-state heap slopes 0.00511 / 0.00491 MB/loop. Diagnostic ring dropped 683 older events. |
| 30-minute MPR workload | **PASS — current bundle, 1,801.7 seconds / 446 loops** | MPR readiness awaited; acceptance passed, steady-state heap slope 0.01175 MB/loop, 0 runtime failure events, zero page errors, clean closes. 128 logged console messages were warnings (59 crosshairs viewport count, 68 image-ID lookup, 1 missing `viara-mpr-3d` viewport), not console errors; they remain to be reviewed. |
| Continuous 60-minute soak | **PASS — current bundle, MPR enabled; 3,603.9 seconds / 851 loops** | `mpr60-current-bundle-20261204T184753`; acceptance passed, 0 page/runtime failures, all closes clean. Heap slopes 0.00877 / 0.00811 MB/loop. 128 console messages were warnings and remain under review. |
| Continuous 120-minute soak | **PASS — current bundle, MPR enabled; 7,206.9 seconds / 1,267 loops** | `mpr120-current-bundle-20261204T194819`; acceptance passed, 0 page/runtime failures, all closes clean. Heap slopes 0.00671 / 0.00637 MB/loop. 128 console messages were warnings and remain under review. |
| Native Windows qualification | **BLOCKED / NOT COMPLETE** | Artifact `15747567632` predates the current worktree. No updated installer was built or installed. |
| Native Linux qualification | **BLOCKED / NOT COMPLETE** | No updated AppImage or representative desktop qualification was performed. |
| Credential rotation and repository-history exposure review | **NOT VERIFIED** | Rotation, secure authentication, and authorized history review are not evidenced here. |

## Harness-only failed attempts

The cache-eviction attempt above is a separate harness-only failure: the
injected telemetry initializer referenced `COUNTER_KEY_LIMIT` without passing
it into the browser callback. The application displayed an initialization
error before study import. The missing limits are now passed into the
initializer, and startup captures the browser version before checking mount
readiness. No browser rerun was made because available memory was too close to
the unchanged safety floor.

The first three readiness-smoke attempts were retained as failed harness runs,
not product failures:

- `readiness-semantic-smoke-01`: telemetry event names were prefixed
  `CORNERSTONE_`; the harness did not correlate them.
- `readiness-semantic-smoke-02`: exact per-image cache-added events were not
  visible to the injected observer; the harness incorrectly required a
  positive cache-presence event.
- `readiness-semantic-smoke-03`: decoder completion had to be correlated by
  worker request ID; the harness incorrectly expected an image ID on the
  completion event.

The final harness normalizes event names, correlates posted/completed decoder
jobs by request ID, matches requested and rendered image IDs, verifies pixel
count and render events, and records the explicit unknown cache state rather
than treating it as absent. Runs 04 and 05 completed but did not persist the
per-import readiness record; run 06 is the retained final smoke evidence.

Three incomplete cancellation attempts were preserved separately:

- `lifecycle-cancellation-active-20261204T0105` timed out during an earlier
  cache-navigation assertion before reaching cancellation.
- `cancellation-current-readiness-20261204T1530` used the abbreviated cache
  preflight path; 9 cached images / 18 MB and zero removals did not meet the
  unchanged eviction threshold, so cancellation did not begin.
- `cancellation-current-readiness-20261204T1535` completed with a reported
  pending request, but the event log shows that same request completed before
  the cancellation window; it is not evidence of cancellation during a
  pending job.
- `cancellation-controlled-response-20261204T1525` held a response, but its
  first replay did not settle the tracked request. That harness defect was
  corrected by dispatching a fresh `MessageEvent` carrying the held response
  data; preserve this attempt as failed harness instrumentation, not a product
  failure.
- `lifecycle-1000-current-bundle-20261204T1538` ran with `LIFECYCLE_MINIMAL=1`,
  which skips the transition loop; its two transitions are not 1,000-transition
  evidence. The dedicated transition-only selector was checked separately
  with six transitions before the full run.

## Controlled cancellation evidence

The final deterministic injection is
[`cancellation-held-response-replay-20261204T1535`](../../artifacts/validation/runtime-investigation/cancellation-held-response-replay-20261204T1535/lifecycle-results.json).
It completed on the frozen local distribution with one cancellation attempt
and 28 total lifecycle transitions in 236.5 seconds. The 1,024×1,024,
16-bit uncompressed DICOM request (`dicomfile:622`, 2 MiB pixel payload) was
posted to decoder worker 1; the harness intercepted its actual response before
the application received it, and recorded that request as pending. The study
was closed and its cache emptied, a distinct synthetic study was loaded, and
only then was the held response delivered. The new study UID stayed current,
there were zero stale renders, zero visible measurements, zero loading/page/
console/runtime errors, zero pending jobs, and zero worker errors. Worker 2
completed the reopened study's decoder work; worker 1's held response was
settled without changing the new study. This is controlled fault injection,
not a natural reproduction of the
historical intermittent cache error, and it does not claim that CPU-intensive
pixel decoding was interrupted mid-computation.

Run provenance: source commit `2d3c2297c0e695836a5fe11367b38caea1cd1457`,
dirty-worktree identity
`ecef2c0f4e39f821c8b10e91910544e30cac0c01df5aa5c7704f31288aec299a`,
viewer-source manifest
`59db591ceb3bc38718f3ea212e5ee1fd714f22782164df97ffb48d496700ae01`,
bundle `index-DvAOo_Y4.js` SHA-256
`7a8fa5a7dec33e950d436cc3a6a3efcde52656a9d9defa5bd03c98002808d04b`,
and distribution manifest SHA-256
`d70658f87ec5f22f2af71d257cbd1727cd9a08e9c9b934816445265b7638fe16`.
Harness SHA-256 values and the actual temporary tested-distribution path are
recorded in the result. Environment: Windows 11 build 26300, Node 22.17.0,
Chromium 131.0.6778.33, headless SwiftShader, 1400×900, flags
`--no-sandbox --use-gl=angle --use-angle=swiftshader
--enable-unsafe-swiftshader`.

## Current-bundle lifecycle transition run

The current bundle completed
[`lifecycle-1000-current-bundle-20261204T1540`](../../artifacts/validation/runtime-investigation/lifecycle-1000-current-bundle-20261204T1540/lifecycle-results.json)
with status `completed`, `qualificationPassed: true`, **1,002 transitions**,
and 500 study import/close cycles in 458.7 seconds. It included one initial
200-slice same-series import and then repeated the 5-slice synthetic CT
phantom. No MPR was used. All 500 close samples showed zero cached images and
zero pending decoder jobs; sampled JavaScript heap ranged about 31.7–42.8 MB
and DOM nodes stabilized at 1,397 after cycle 100. These are non-forced-GC
browser samples, not an RSS/GPU or soak acceptance measurement. Page errors,
console errors, unexpected runtime failures, and worker errors were all zero.
The bounded event ring dropped 1,171 older events; no failure records were
dropped.

Run identity: source commit `2d3c2297c0e695836a5fe11367b38caea1cd1457`,
dirty-worktree identity
`80fb41a8833e1d9186e5781cc40bc1b948070564efb8b33c06449b9639cc825c`,
source/harness manifest
`cc62bdf4bad04a5099a80c01abbe61963e90dfd6ff4aafc4d401c8fe3be311e7`, bundle
`index-DvAOo_Y4.js` SHA-256
`7a8fa5a7dec33e950d436cc3a6a3efcde52656a9d9defa5bd03c98002808d04b`, and
distribution manifest SHA-256
`d70658f87ec5f22f2af71d257cbd1727cd9a08e9c9b934816445265b7638fe16`.
Harness hashes and exact temporary distribution path are in the result and
copied-distribution manifest.

## Current-bundle MPR 30-minute soak

The MPR soak result is
[`mpr30-current-bundle-20261204T1545`](../../artifacts/validation/runtime-investigation/mpr30-current-bundle-20261204T1545/soak-results.json):
configured 1,800 seconds, measured 1,801.7 seconds, 446 loops, MPR enabled
and waiting for MPR `ready` state. The harness reports `status: passed`,
`acceptancePassed: true`, and all study closes clean. Baseline post-mount heap
was 21.468 MB; final 37.175 MB; maximum 37.26 MB. Whole-run and steady-state
slopes were 0.01374 and 0.01175 MB/loop (the prior threshold is 0.05). Average
MPR switch was 1,863.1 ms; average 200-slice load 1,452.4 ms. Final cache had
zero images, pending browser requests and decoder jobs were zero, worker
errors and runtime failure events were zero, and page errors were zero.

The result records 128 console messages, all `warning`, not `error`: 59
“For crosshairs to operate, at least two viewports must be given”; 68 “No
imageId found within the specified criteria”; and one “viewport
viara-mpr-3d does not exist”. The soak passed its configured acceptance checks,
but these warnings are retained as a residual observation, not reclassified
as errors or silently discarded. Diagnostic storage was bounded to 512
records; 133,357 older diagnostic events were dropped. Backing-store,
physical-GPU, and Electron RSS telemetry were not available from this
headless SwiftShader browser run (`v8BackingStorageMB` was null).

Run provenance records the source commit, dirty-worktree identity, exact
bundle and distribution manifest, harness hashes, temporary tested path,
browser version, and launch flags. Historical artifact `15747567632` is only
the separately labeled reference; the test served the copied local bundle.

## Current-bundle MPR 60-minute soak

The sequential 60-minute MPR run
[`mpr60-current-bundle-20261204T184753`](../../artifacts/validation/runtime-investigation/mpr60-current-bundle-20261204T184753/soak-results.json)
completed 3,603.9 seconds / 851 loops with `acceptancePassed: true`. Baseline,
final, and maximum heap readings were 21.453, 39.622, and 40.305 MB;
whole-run / steady-state slopes were 0.00877 / 0.00811 MB/loop. All closes
were clean; page errors and runtime failure events were zero; final pending
requests and decoder jobs were zero. There were 6,988 decoder jobs posted and
completed, two active workers, and two tracked Blob URLs in the final sample.
The 128 console messages were warnings: 48 crosshairs viewport-count, 79
image-ID lookup, and one missing MPR viewport warning. They remain unresolved
observations, not relabeled errors. The 512-record diagnostic bound dropped
429,242 older events. Average MPR switch was 2,305.8 ms and average
200-slice load 1,334.9 ms. V8 backing-store, physical-GPU, and Electron RSS
telemetry were unavailable in headless SwiftShader. Exact source, bundle,
distribution, harness, copied-path, browser, and launch identities are in the
result's provenance record; historical artifact `15747567632` was not served.

## Current-bundle MPR 120-minute soak

The sequential 120-minute MPR run
[`mpr120-current-bundle-20261204T194819`](../../artifacts/validation/runtime-investigation/mpr120-current-bundle-20261204T194819/soak-results.json)
completed 7,206.9 seconds / 1,267 loops with `acceptancePassed: true`. Baseline,
final, and maximum heap readings were 21.446, 41.692, and 42.876 MB;
whole-run / steady-state slopes were 0.00671 / 0.00637 MB/loop. All closes
were clean; page errors and runtime failure events were zero; final pending
requests and decoder jobs were zero. There were 10,416 decoder jobs posted and
completed, two active workers, and two tracked Blob URLs in the final sample.
The 128 console messages were warnings: 59 crosshairs viewport-count, 68
image-ID lookup, and one missing MPR viewport warning. They remain unresolved
observations, not relabeled errors. The 512-record diagnostic bound dropped
900,657 older events. Average MPR switch was 3,606.2 ms and average
200-slice load 1,395.2 ms. V8 backing-store, physical-GPU, and Electron RSS
telemetry were unavailable in headless SwiftShader. Exact provenance is in
the result; historical artifact `15747567632` was not served.

## Current-bundle non-MPR 30-minute soak

The original non-MPR workload completed in
[`nompr30-current-bundle-20261204T1617`](../../artifacts/validation/runtime-investigation/nompr30-current-bundle-20261204T1617/soak-results.json):
1,800.6 seconds / 1,173 loops, 200 fixture files (1,858,154 bytes), and
`acceptancePassed: true`. Baseline / final / maximum heap readings were
21.464 / 33.824 / 34.427 MB; whole-run / steady-state slopes were 0.00511 /
0.00491 MB/loop. All closes were clean; page errors, console messages,
runtime failure events, pending requests, and pending decoder jobs were zero.
The final sample recorded two active workers and one tracked Blob URL; decoder
jobs posted/completed were 2,786/2,786. The 512-record diagnostic bound dropped
683 older events. Heap slope, not mere non-reproduction, passed the configured
memory threshold. V8 backing-store, physical-GPU, and Electron RSS telemetry
were not available in headless SwiftShader. The run did not exercise MPR.

Run provenance records the exact source revision and dirty-worktree identity,
bundle hash, distribution manifest, harness hashes, copied distribution path,
browser version/launch flags, and workload. It served the current copied
bundle; artifact `15747567632` remains only a historical reference.

## Release status

The intermittent failure remains
`CONFIRMED_INTERMITTENT_FAILURE — ROOT_CAUSE_UNRESOLVED`. The smoke, four
passing continuous soaks, and 925 passing viewer tests are non-reproduction
evidence; they do not prove causation or close the intermittent failure.
Cache-eviction/reload, CPU-bound decoder interruption, MPR warning review,
native qualification, and credential closure remain open. Keep Gate H
**FAIL**, `ENGINEERING_PROTOTYPE_ONLY`, the v0.2.1 release unpublished, and
v0.2.0 assets unchanged.

The earlier continuation runs have a separate SHA-256 inventory at
`V021_RUNTIME_CONTINUATION_SHA256SUMS`; it records their historical bundle and
should not be used to verify the later `index-A0uxHt3c.js` build. The latest
run's copied-distribution manifest and harness hashes are embedded in its
`lifecycle-results.json`. Historical release checksums remain separate.

## Latest cache-observability build — 2026-12-04

The latest viewer build is `index-A0uxHt3c.js` (5,097,493 bytes; SHA-256
`7f634dac9723332a0c08d05b9ade2ad9d4a7a238c7853bb0117bc5ddd60b05aa`).
Its 16-file copied distribution manifest is
`626ae13c2daa5aed9d8bc0ada9f1dbd097e47d28a6dbe103a319d8e3cc3f8bc8`.
HEAD remains `2d3c2297c0e695836a5fe11367b38caea1cd1457`; dirty-worktree
identity is `e72ee3fcb14a7a9ba30e2d14a7b3ac39013f4419b76faba43d18eeb47e12f7d7`,
and the viewer-source manifest is
`a04297eb5cbff325a131e8bbb7339d2c194b0b5a15a05bd219fdaff3be6c8888`.
The 925/925 viewer tests and TypeScript/Vite build passed on this source.
The 20-check browser suite was not rerun on this bundle; earlier 20/20 results
belong to `index-ChzlxOGj.js`. No final candidate was frozen.

The one-import readiness smoke
[`lifecycle-cache-eviction-focused-corrected-20261204T224151`](../../artifacts/validation/runtime-investigation/lifecycle-cache-eviction-focused-corrected-20261204T224151/lifecycle-results.json)
completed two transitions on the 200-slice dataset. It correlated
`dicomfile:0`, 4,096 valid `Int16Array` pixels, a matching viewport render,
`cachePresentAtRender: true`, and zero pending decoder jobs. It used
`LIFECYCLE_MINIMAL=1`, which bypassed the cache-pressure block; it is a
readiness smoke, not an eviction test.

The subsequent cache-only run
[`lifecycle-cache-eviction-cache-only-20261204T224248`](../../artifacts/validation/runtime-investigation/lifecycle-cache-eviction-cache-only-20261204T224248/lifecycle-results.json)
served the copied build from
`C:\Users\Abdo\AppData\Local\Temp\viara-v021-lifecycle-1pHz96\dist` using
`C:\Users\Abdo\AppData\Local\ms-playwright\chromium-1148\chrome-win\chrome.exe`
(Chromium 131.0.6778.33) with
`--no-sandbox --use-gl=angle --use-angle=swiftshader
--enable-unsafe-swiftshader`. It stopped before study import because
1,049,387,008 bytes were free, below the existing 1,073,741,824-byte
cache-test floor. This is a resource-safety withholding, not a product failure
or cache result. The historical artifact reference is null. Its provenance
records dirty-worktree identity
`e72ee3fcb14a7a9ba30e2d14a7b3ac39013f4419b76faba43d18eeb47e12f7d7`,
viewer-source manifest
`a04297eb5cbff325a131e8bbb7339d2c194b0b5a15a05bd219fdaff3be6c8888`, and
harness hashes: lifecycle
`93e585f05f101cae89c6e580955b0fdf940ab359ed6c005368f04ff8837e0f3c`,
telemetry
`99909771f8ec7c810fde95aad08824f070c02e6bf9d2b6aef51808e1afdad54d`,
provenance
`be84c4372a91dc1af36ddacf3d5e39458354de797883cf9a70774fa0b94a342c`.
The original cache-absence failure remains unresolved and Gate H remains FAIL.
