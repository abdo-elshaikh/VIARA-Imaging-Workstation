# v0.2.1 Numerical and Test-Quality Audit

## Review objective

The audit focused on tests relevant to IMG-01 through IMG-05 that previously
accepted current behavior instead of an independent standard-derived result.
Existing tests were retained; the v0.2.1 suite adds Part-10 binary fixtures,
independent expected values, negative controls, and browser/runtime checks.

## Independent numerical oracles

- RWVM: stored 100, rescale `(2,10)`, RWVM `(3,5)` yields 305. The chained 635
  value is explicitly identified as the bug, not used as expected output.
- LUT overflow: the fixture maps 8-bit data into a range ending at 510; browser
  rendering, probe value, and PNG export are checked on the actual built bundle.
- Padding: distinct stored values 0 and 10 intentionally collide at mapped
  value 500; the pre-transform mask, not a reverse-engineered LUT result,
  determines padding.
- Deflate: valid odd-length stream padding and forbidden excess trailing bytes
  are generated/checked independently of the import outcome.
- Python standards checks read DICOM fixture attributes and calculate
  expectations outside the TypeScript implementation.

## Negative and integration controls

- Seven mount-gate regression cases include clean checkout, valid dist, missing
  dist under `--skip-build`, failed build, corrupted JS, runtime mount failure,
  and successful production mount.
- Nine browser checks exercise the production bundle, Cornerstone/WebGL render,
  pixel probe, ROI, export, RWVM, padding, and deflated import.
- Fifteen additional visual checks exercise viewport geometry, DPR, clinical
  coordinate measurement, mobile, Arabic RTL, and errors.
- Orthanc persistence tests cover STOW → QIDO → WADO using an isolated local
  service rather than only a mocked response.

## Results and limitations

At the time of this historical audit, Vitest passed **885/885 tests in 56
files**. Those results do not qualify the current hardening candidate. Its
latest local test totals and limitations are recorded in
`V021_FINAL_ACCEPTANCE_REPORT.md`. The mount-gate, standards browser,
visual/DPR, Python, and Orthanc results listed below are evidence from the
earlier audit.

This is a targeted audit, not an independent review of every historical test
oracle. Some legacy tests still use mocks and do not represent real DICOM,
Cornerstone, GPU, or PACS execution. No result here supports diagnostic use.
