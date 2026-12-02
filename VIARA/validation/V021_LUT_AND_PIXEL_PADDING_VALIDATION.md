# v0.2.1 Modality LUT and Pixel Padding Validation

## Modality LUT representation

The display pipeline promotes decoded pixel storage when validated LUT output
cannot be represented by the original typed array. It refuses cases for which
an exact numeric representation cannot be guaranteed, rather than wrapping,
skipping the display LUT, or allowing display and measurement paths to diverge.

The independent fixture `p1-lut-overflow-u8.dcm` contains 8-bit input and a
Modality LUT with a maximum mapped value of 510. Browser verification confirmed
that the promoted path renders a gradient and saturation bands, reads the
mapped value through the pixel probe, and exports a valid PNG. The tested centre
probe was 64.0 HU and PNG output was 22,583 bytes.

Signed LUT output is covered with `p1-lut-signed-ss.dcm`; the independent Python
validator confirms negative LUT values and signed stored-pixel interpretation.
The numerical regression tests cover promotion rather than accepting the former
display/measurement split.

## Pixel Padding

Padding is captured from the stored pixel values before irreversible mappings
as a compact bit-packed mask. The mask is retained with image data and consumed
by ROI statistics, volume construction, and segmentation pathways; stored-value
ownership is released through the image-cache eviction lifecycle.

The many-to-one control deliberately maps stored padding value 0 and
non-padding tissue value 10 to the same modality value 500. The stored-value
mask remains `[true, false, true, false]` and quantitative statistics do not
reconstruct padding through an ambiguous inverse LUT.

Browser verification selected an ROI spanning background and a tissue block:
644 padding pixels were excluded and the result remained 1100.0 rather than
being diluted to approximately 1023. The Python validator independently
confirmed 833 excluded pixels and mean 1100.0 in its ROI fixture.

Signed Pixel Padding and Pixel Padding Range Limit are covered by unit and
Python checks. Clamped LUT and signed-range behavior are part of the regression
suite; broader per-frame padding and full clinical volume/segmentation
qualification remain outstanding.

## Executed evidence and limitations

- Historical baseline Vitest: 56 files, 885 tests passed before the current
  hardening candidate; current candidate totals are recorded in
  `V021_FINAL_ACCEPTANCE_REPORT.md`.
- `v021-browser-verify.mjs`: 9/9 passed, including WebGL render, probe, ROI, and
  export checks.
- `validate_v021_standards.py`: 12/12 passed, including LUT overflow,
  signed-value, and padding-collision controls.

These are synthetic fixtures and do not establish clinical accuracy across all
GPU drivers or DICOM objects. Candidate status remains engineering prototype
only.
