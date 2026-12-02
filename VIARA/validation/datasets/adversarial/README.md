# Adversarial import fixtures (B-06 / B-07 / DIC-03)

Generated 2026-12-01 from `../synthetic-volume-phantom/VOL-0013.dcm`
(64×64, Implicit VR Little Endian, 8192 bytes PixelData) with pydicom
3.0.2 (`datasets/.venv/bin/python`), reproducing the auditor's
`tests/headless/independent-audit/adversarial/ADV-*.dcm` files:

| File | How built | Expected import behaviour |
|---|---|---|
| `ADV-truncated.dcm` | First 50% of the source bytes (4,635 of 9,270), cut mid-PixelData | Refused: `PixelData … is truncated` (B-06 / DIC-01). Never listed as a study; no uncaught `RangeError`. |
| `ADV-no-pixeldata.dcm` | Source with the PixelData element (7FE0,0010) deleted | Refused: `No PixelData (7FE0,0010)` (B-07 / DIC-02). Never listed as a study. |
| `ADV-no-ipp.dcm` | Source with ImagePositionPatient (0020,0032) deleted | Imports, with an import-time warning naming the missing IPP; measurements pixels-only (DIC-03). |
| `ADV-zero-spacing.dcm` | Source with PixelSpacing (0028,0030) set to [0, 0] | Imports, with an import-time warning naming the zero PixelSpacing; measurements pixels-only (DIC-03). |

Regression tests: `apps/viewer/src/lib/dicom-import.test.ts`
("parseDicomFile — real-file regression") and the headless
`tests/headless/import-integrity-check.mjs`.
