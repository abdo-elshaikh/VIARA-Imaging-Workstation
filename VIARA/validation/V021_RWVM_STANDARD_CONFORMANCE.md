# v0.2.1 RWVM Standard-Conformance Evidence

## Scope and status

This report covers linear Real World Value Mapping (RWVM) in the current local
candidate. It is an engineering verification record, not a DICOM conformance
claim for all modalities or clinical use. The product remains
`ENGINEERING_PROTOTYPE_ONLY`.

The implementation keeps stored, modality-transformed, quantitative real-world,
and VOI/display values as separate representations. RWVM is evaluated against
the stored pixel value, independently of Rescale Slope/Intercept and the
Modality LUT, consistent with DICOM PS3.3 C.7.6.16.2.11.1.1.

## Independent numerical control

For stored value 100, rescale slope 2/intercept 10, and RWVM slope 3/intercept
5:

- Modality value: `100 * 2 + 10 = 210`.
- RWVM value: `100 * 3 + 5 = 305`.
- Incorrect chained result: `210 * 3 + 5 = 635`.

The direct unit test and headless browser pixel probe both reported
`305.0 SUVbw`; the Python standards validator independently reported modality
210, RWVM 305, and chained-bug control 635. The incorrect 635 result is rejected.

## Verified behavior

- Signed stored values and negative first/last mapped bounds are covered.
- Stored-value bounds are enforced; values outside a mapping do not use that
  mapping.
- Multiple disjoint linear items are selected by stored-value range; overlapping
  matches are rejected as ambiguous rather than silently taking the first.
- The parser handles top-level, Shared Functional Groups, and Per-Frame
  Functional Groups. The direct v0.2.1 test exercises Per-Frame Functional
  Groups; broader shared-group fixture coverage remains desirable.
- Missing mandatory slope, intercept, or mapped bounds fail validation rather
  than defaulting to identity.
- Unsupported nonlinear RWVM LUT data is refused rather than approximated.
- Display stays on the modality/VOI path; quantitative measurements use the
  mapped real-world units when a valid mapping applies.

## Executed evidence

- `apps/viewer/src/lib/v021-standards-correctness.test.ts`: included in the
  historical 56-file, 885-test Vitest run (all passed); this does not qualify
  the current hardening candidate. Current totals are in
  `V021_FINAL_ACCEPTANCE_REPORT.md`.
- `tests/headless/v021-browser-verify.mjs`: 9/9 passed; direct probe returned
  305.0 and zero uncaught page errors.
- `datasets/validate_v021_standards.py`: 12/12 passed, including the independent
  numerical control.

## Limits

This evidence is fixture-based. It does not establish accuracy for all
measurement codes, all Enhanced multi-frame organizations, every modality, or
clinical quantitative workflows. No diagnostic or production use is approved.
