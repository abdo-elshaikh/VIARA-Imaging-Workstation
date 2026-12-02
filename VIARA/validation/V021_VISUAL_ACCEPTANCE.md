# v0.2.1 Visual, DPR, and Responsive Acceptance

## Executed checks

Fresh run of `tests/headless/v021-visual-and-dpr-verify.mjs` against the
current local production bundle: **15/15 PASS**, zero uncaught page errors.
Fresh screenshots and metrics are stored in:

- `artifacts/validation/v021-screenshots/`
- `artifacts/validation/v021-visual-metrics.json`

The harness covered 1280×720, 1366×768, 1440×900, 1920×1080, 2560×1440, and
3840×2160 in a 2×2 viewport layout; mobile portrait and landscape; Arabic RTL;
the Patient Viewer; and DPR 1.25, 1.5, and 2.

Measured outcomes included a 38 px header, visible mobile controls, exact
backing-store dimensions at tested DPR values, identical 4K viewport backing
dimensions, 50.0 mm coordinate measurement at all three non-integer/integer
DPR cases, RTL DICOMweb localization, and no horizontal overflow in Patient
Viewer layouts.

## Screenshot inspection

The captured 1280×720 and mobile screenshots were inspected. The fixture is a
small synthetic measurement phantom with sparse markers on a black field; it is
useful for geometry and coordinate checks but is not a representative anatomy
image. The screenshot run therefore verifies layout and rendering mechanics,
not clinical image presentation quality.

## Limits

These are Chromium/SwiftShader checks, not physical-GPU qualification or
human-factors validation. Browser DPR tests do not establish all operating
system scaling configurations or diagnostic monitor performance. Clinical,
regulatory, and operational gates remain open.
