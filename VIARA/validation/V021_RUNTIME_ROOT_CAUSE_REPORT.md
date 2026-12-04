# v0.2.1 Runtime Failure — Root-Cause Status

## Finding

**Classification remains `CONFIRMED_INTERMITTENT_FAILURE — ROOT_CAUSE_UNRESOLVED`.**
An earlier repeated-import run displayed the application's cache-absence decode
error after a decoder completion and `STACK_NEW_IMAGE` event. That event order
establishes an application-visible failure and a mismatch requiring
investigation; it does not establish whether the image was never cached,
evicted, or associated with a stale stack/request generation.

The 2026-12-04 two-import smoke did not reproduce the failure. Non-reproduction
is not a correction, and no root cause is claimed.

## Evidence identity reconciliation

The failed `lifecycle-lifecycle1000-postfix-20261204T0120` run stopped after
59 transitions / 17 cycles. The successful
`lifecycle-lifecycle1000-postfix-cache-race-20261204T0110` run completed
1,025 transitions / 500 cycles. Both results record
`sourceRevision: unqualified-local-targeted-remediation`,
artifact ID `15747567632`, and declared distribution SHA-256
`37384cc9825ee4fc106900ef70b163832e96099ab39b92478ffa09208cd85aff`.
Neither records the actual copied distribution path, product-bundle filename
and digest, or harness hash. Consequently the source and viewer bundle used
for either run cannot be determined precisely from the surviving result
records. The failed run cannot be assigned to the latest correction, and the
successful run cannot supersede the failure.

The latest bounded run is separately identified in
[`readiness-semantic-smoke-06`](../../artifacts/validation/runtime-investigation/readiness-semantic-smoke-06/lifecycle-results.json):

- Git HEAD: `2d3c2297c0e695836a5fe11367b38caea1cd1457` (dirty worktree).
- Dirty-worktree identity: `6cad9d627def221222a5ac398658147546a08eece5223387bb824f1e825b6176`.
- Viewer-source manifest: `cb970c3c867ab0c114a7ceb75e30d34e3b3696561056404e8f2c4182e457e291`.
- Copied product bundle: `index-DvAOo_Y4.js`, SHA-256
  `7a8fa5a7dec33e950d436cc3a6a3efcde52656a9d9defa5bd03c98002808d04b`.
- Canonical distribution manifest: SHA-256
  `d70658f87ec5f22f2af71d257cbd1727cd9a08e9c9b934816445265b7638fe16`.
- Harness hashes and the exact tested distribution path are in the result.
- Historical artifact `15747567632` is recorded separately; it is not the
  source of this local bundle.
- The separate runtime-continuation SHA-256 inventory covers the copied
  distribution files, changed runtime source/harness files, and associated
  smoke evidence. It does not replace historical release checksums.

## Current safeguards and regression scope

The current dirty worktree introduces explicit `PENDING`, `READY_VALID`,
`STALE`, and `FAILED` image states. A transient cache miss remains pending;
the active image is declared ready only when its identity is current, the
decoded cache image is loaded and pixel-count-valid, and the viewport has
rendered it. A cache miss after both decode and render signals is treated as
failure. Cache insertion can re-evaluate the exact current request. Stack,
request, and study identity tokens guard asynchronous `setStack`,
`setImageIdIndex`, and cine callbacks. Only positively verified current-image
readiness clears an image decode error.

The focused readiness suite contains deterministic state-machine cases for
cache-insertion ordering, delayed rendering, stale study events, stale
rejections, decoder rejection, invalid pixel count, missing cache, recovery,
request cancellation, and study identity changes. The complete viewer suite
passed **925/925 tests** and the viewer TypeScript build passed.

These are controlled unit-level state tests. They do **not** inject ordering
faults into Cornerstone's real `setStack`/cache promises. Therefore they are
not a deterministic reproduction of the originally observed mechanism and do
not demonstrate causation.

## Controlled cancellation evidence

The harness now has test-only decoder-response gating; production decoder
timing and behavior are unchanged. In
[`cancellation-held-response-replay-20261204T1535`](../../artifacts/validation/runtime-investigation/cancellation-held-response-replay-20261204T1535/lifecycle-results.json),
one real worker response was held after decoder computation completed but
before the application received it. The associated image-load request remained
pending while the study was closed and its cache reached zero. A different
synthetic study was loaded and validated before the old response was released.
After release, the new study UID remained current, no stale image rendered,
measurements remained empty, the held request settled, pending decoder jobs
returned to zero, and no page, console, runtime, or worker errors were
recorded. The reopened study's decoder work completed on worker 2.

This is a deterministic controlled test of pending image-load cancellation
and delayed callback isolation, not a natural reproduction of the original
cache-absence failure. It does not show cancellation of CPU-intensive pixel
decoding while that computation is in progress. The test completed 28 total
study transitions in 236.5 seconds; it is not the 1,000-transition test or a
soak. Exact commit, dirty-worktree/source/harness identities, distribution
hashes, environment, and workload are documented in the
[reproduction matrix](V021_RUNTIME_REPRODUCTION_MATRIX.md) and run result.

The final bounded browser smoke performed two same-dataset imports with close
between them. For both, the expected and rendered image IDs matched; a decoder
request completed with zero pending jobs; the 64×64 single-component image
contained 4,096 `Int16Array` pixels; and a matching viewport render event
followed. The UI cache count was one image after each load. Exact per-image
cache membership at the render event was not observable in this telemetry
capture (`cachePresentAtRender: null`), so persistent cache absence and active
cache-eviction safety remain open.

## Current-bundle lifecycle transition run

The current bundle completed 1,002 transitions in 500 import/close cycles on
the 5-slice synthetic CT phantom over 458.7 seconds. Every recorded close had
zero cached images and zero pending decoder jobs. Sampled JavaScript heap was
about 31.7–42.8 MB, DOM nodes stabilized at 1,397 after cycle 100, and no
page, console, runtime, or worker failures were recorded. The bounded event
ring dropped 1,171 older non-failure events; failure records were not dropped.
This is not a continuous soak, MPR run, RSS/GPU/WASM qualification, or
cache-eviction proof. Exact run provenance and the limitation are in the
[reproduction matrix](V021_RUNTIME_REPRODUCTION_MATRIX.md).

The current copied bundle subsequently completed a 30-minute MPR soak:
1,801.7 seconds / 446 loops with the harness acceptance flag true. Whole-run
and steady-state heap slopes were 0.01374 and 0.01175 MB/loop, and no page or
runtime failure events occurred. The run did record 128 console warnings
(crosshairs viewport count, image-ID lookup, and one missing MPR viewport);
they are retained as unresolved observations. The bounded telemetry ring
dropped 133,357 older records, and backing-store, physical-GPU, and Electron
RSS values were not available. This non-reproduction does not establish a
cause or correction for the intermittent cache-absence failure. See the
[reproduction matrix](V021_RUNTIME_REPRODUCTION_MATRIX.md) and
[memory-soak report](V021_MEMORY_SOAK_REPORT.md).

The separate current-bundle non-MPR workload completed 1,800.6 seconds /
1,173 loops with `acceptancePassed: true`; heap slopes were 0.00511 and
0.00491 MB/loop, and no page, console, runtime, pending-request, or pending-job
failures were recorded. It used the same exact product bundle and
distribution-manifest hash, but did not exercise MPR. This remains
non-reproduction evidence, not proof of cause or correction.

The sequential 60-minute and 120-minute MPR soaks also completed with
`acceptancePassed: true`: 3,603.9 seconds / 851 loops and 7,206.9 seconds /
1,267 loops. Their steady-state slopes were 0.00811 and 0.00637 MB/loop.
Both had zero page/runtime failure events, clean closes, and zero pending
requests/jobs at completion. Each logged 128 console warnings; 429,242 and
900,657 older diagnostics were dropped by the bounded ring. The warning types
and full per-run provenance remain in the
[reproduction matrix](V021_RUNTIME_REPRODUCTION_MATRIX.md). These independent
non-reproductions do not explain or disprove the historical cache-absence
failure.

## Residual decision

The historical failure did not recur in the bounded smoke or these four
continuous soaks, but no causal sequence has been independently established,
and the current worktree has not been frozen as a release commit.
Cache-eviction/reload evidence, CPU-bound decoder interruption, native Windows
and Linux qualification, and credential rotation plus authorized history
exposure review remain incomplete or blocked. Keep Gate H **FAIL**,
`ENGINEERING_PROTOTYPE_ONLY`, and v0.2.1 unpublished.

## Later local build and incomplete cache test — 2026-12-04

The changed viewer source built as `index-ChzlxOGj.js` (5,097,373 bytes,
SHA-256
`4e6b92f52c4a415f08aa49720e0fa0c91f6305254bd46593c9c4bac436cdee31`).
The actual 16-file distribution manifest is SHA-256
`71c310e2dd82862a6e34b60e46eb7ccbdb8ef37c27d9d24c1e8a6950f4350c02`.
The 20-check synthetic browser regression passed on this build. The viewer
suite passed 925/925, TypeScript/Vite build passed, the 17 acceptance
predicate tests passed, and the edited headless scripts passed Node syntax
checks. No native package, updated soak, security scan, or final candidate
freeze was performed.

The focused cache run
[`cache-eviction-focused-20261204T222701`](../../artifacts/validation/runtime-investigation/cache-eviction-focused-20261204T222701/lifecycle-results.json)
served a copied distribution at
`C:\Users\Abdo\AppData\Local\Temp\viara-v021-lifecycle-HJOtfB\dist`. It
stopped before importing any study because the injected telemetry initializer
threw `COUNTER_KEY_LIMIT is not defined`. This is a demonstrated harness
defect, not a product cache failure. The failure screenshot and copied
distribution manifest are preserved. The telemetry configuration and startup
failure reporting have since been corrected and syntax-checked. The corrected
telemetry initializer passed a lightweight blank-page Chromium smoke with
zero dropped counter keys; this does not verify application startup or cache
behavior, and the full runtime attempt was not repeated.

At the decision point only 1,106 MiB of physical memory was free, 82 MiB
above the existing 1 GiB cache-test floor. The 512 MiB cache-pressure test
was withheld rather than relaxing that floor. Thus no new evidence was
obtained for actual eviction, reload, post-reload measurements, or orientation.
The historical cache-absence failure remains unresolved; the readiness
safeguards and browser regressions do not establish its cause or prove it fixed.

The failed run's own pre-fix provenance records HEAD
`2d3c2297c0e695836a5fe11367b38caea1cd1457`, dirty-worktree identity
`8d971fa317b5af0761ec25c63c749ab98208c2efab828949dbb892b3a0a972ba`,
viewer-source manifest
`978dba36c39ee8a27d06c99e618f809bd1b389268b20edb7a787d13bd7e84fa7`, the
exact copied-distribution path, product bundle identity, distribution
manifest, and pre-fix harness hashes in the retained result. The failed
attempt selected Chromium at
`C:\Users\Abdo\AppData\Local\ms-playwright\chromium-1148\chrome-win\chrome.exe`
with `--no-sandbox --use-gl=angle --use-angle=swiftshader
--enable-unsafe-swiftshader`; its browser-version field was not populated
before startup failed. Immediately after the first harness correction, the source
snapshot was HEAD `2d3c2297c0e695836a5fe11367b38caea1cd1457`, dirty-worktree
identity `ca19f16bd2c97f620fe397a307b299fdf70349c9a8e32abff0e1374ac0e11394`,
viewer-source manifest
`06ffefc0a8a7649db206a11cb8ed8689b11a366825dfb29e12a9ab1ce17bffc8`.
The post-fix harness SHA-256 values are lifecycle
`506fff82f2c8594ddd9d09e75cb044013a9ef4f3ff7f36555c4ba394ceb0a2de`,
telemetry `a03821f4c97d2981c504e485c6f072b38278848fa34b7295b4d266f3399276d4`,
and provenance
`be84c4372a91dc1af36ddacf3d5e39458354de797883cf9a70774fa0b94a342c`.
This post-fix identity is a source snapshot only; it is not retroactively
assigned to the failed runtime attempt.

## Latest cache-observability build — 2026-12-04

The viewer was rebuilt as `index-A0uxHt3c.js`, SHA-256
`7f634dac9723332a0c08d05b9ade2ad9d4a7a238c7853bb0117bc5ddd60b05aa`,
with copied-distribution manifest SHA-256
`626ae13c2daa5aed9d8bc0ada9f1dbd097e47d28a6dbe103a319d8e3cc3f8bc8`.
The full viewer suite passed 925/925 and TypeScript/Vite build passed. A
two-transition smoke on the 200-slice fixture positively correlated image ID,
valid pixels, render identity, cache presence at render, and zero pending
decoder jobs. Its `LIFECYCLE_MINIMAL=1` selector skipped the cache-pressure
test, so this is not eviction/reload evidence.

The dedicated cache-only run
[`lifecycle-cache-eviction-cache-only-20261204T224248`](../../artifacts/validation/runtime-investigation/lifecycle-cache-eviction-cache-only-20261204T224248/lifecycle-results.json)
was withheld before study import: 1,049,387,008 bytes of available memory
were below the existing 1,073,741,824-byte safety floor. The attempt retained
its own provenance and is classified **INCOMPLETE — RESOURCE-SAFETY
WITHHELD**, not PASS and not a product failure. The harness selector now
allows the cache test to run without unrelated lifecycle workloads, but no
causal cache observation was obtained.

The exact product bundle, copied-distribution manifest, source/worktree
identity, harness hashes, browser version/flags, and tested temporary path are
in the run result. Earlier 1,002-transition and four soak results remain tied
to `index-DvAOo_Y4.js`; the 20-check browser result remains tied to
`index-ChzlxOGj.js`. They are not transferred to this build. The intermittent
cache-absence failure remains **ROOT_CAUSE_UNRESOLVED**; no correction is
claimed.

The later build is not frozen or certified. Previously reported 1,002
transitions and four long soaks belong to `index-DvAOo_Y4.js`, not this later
bundle. Maintain Gate H **FAIL**, `ENGINEERING_PROTOTYPE_ONLY`, and the
unpublished release decision.
