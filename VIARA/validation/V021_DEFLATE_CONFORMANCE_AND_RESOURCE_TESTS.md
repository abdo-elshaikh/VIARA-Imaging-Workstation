# v0.2.1 Deflated DICOM Conformance and Resource Tests

## PS3.5 Annex A.5 stream handling

The implementation uses the documented `pako` inflate API and reconstructs the
dataset as Explicit VR Little Endian. It accepts a single trailing zero byte
only when required to pad an odd-length compressed stream to an even transfer
syntax value length. Unexpected nonzero or excess trailing data, malformed
streams, and output beyond the configured cap are rejected.

Verified cases include:

- Valid even-length compressed DICOM streams.
- Odd-length raw deflate plus one `0x00` pad byte.
- Unexpected trailing bytes (17-byte browser control).
- Truncated/corrupt streams and oversized inflated output in the unit suite.
- Cooperative asynchronous decompression cancellation after work has started.

The browser control imported and rendered the padded stream as Slice 1/1 and
refused the 17-byte trailing-data control without importing a study. Python
checks independently confirmed Annex A.5 padding and trailing-data behavior.

## Cancellation and memory safety

The import path propagates `AbortSignal` into cooperative asynchronous
decompression, which checks cancellation between bounded work units. Tests
abort during decompression, not only before invocation. Output size is bounded.

The implementation still has multiple simultaneous memory consumers: input
file bytes, retained inflate chunks, concatenated output, parsed dataset
structures, and decoded/transformed pixel buffers. The code applies bounds and
releases resources through import/cache lifecycles, but the complete peak-memory
budget for concurrent large imports has not been independently measured.

## Executed evidence

- Historical baseline: `v021-standards-correctness.test.ts` was included in
  the 885-test run before this hardening candidate; current candidate totals are
  recorded in `V021_FINAL_ACCEPTANCE_REPORT.md`.
- `v021-browser-verify.mjs`: 9/9 passed; valid padded stream rendered, excess
  trailing bytes rejected, no uncaught browser errors.
- `validate_v021_standards.py`: 12/12 passed; includes real fixture checks and
  an independently generated odd-length stream.
- The final 30-minute browser memory/performance soak passed: 1,804.2 seconds,
  515 MPR-ready loops, 0.00752 MB/loop steady-state slope, zero page/console
  errors, and clean cache/study closes.

## Limits

This does not qualify every deflated transfer syntax implementation or
concurrent import workload. The final memory report and independent Linux CI
run are still required. Diagnostic and production use remain prohibited.
