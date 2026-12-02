"""Mint the P3 inverted-VOI-LUT fixture.

Copies the P1 VOI-max fixture's pixel pattern (left half stored 1000,
right half 3000, marker (32,32) = 128, 64x64) but with an INVERTED VOI
LUT: LUT[i] = (255-i)*257, descriptor [256, 0, 16], max entry 65535.
This fixture DISTINGUISHES a VOI-LUT-aware mapping from the old linear
export map (the P1 linear LUT cannot: both give 183.6 for the marker).

Ground truth with the slot window WW 400 / WL 40 (VOI range [-160, 240]):
  marker 128 -> window position 0.72 -> LUT index 183.6
             -> entry (255-183.6)*257 = 18348 -> 18348/65535*255 = 71.4 gray
  halves 1000/3000 -> clamp to last entry LUT[255] = 0 -> 0 gray (black)
Old linear export would give marker 183.6, halves 255 (white).
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pydicom
from pydicom.uid import generate_uid

BASE = Path(__file__).resolve().parent
SRC = BASE / "v020-p1-fixtures" / "p1-voi-lut-max.dcm"
OUT = BASE / "v020-p3-fixtures" / "p3-voi-lut-inverted.dcm"
GT_PATH = BASE / "v020-p3-fixtures" / "ground-truth.json"

ds = pydicom.dcmread(str(SRC))
ds.SOPInstanceUID = generate_uid()
ds.StudyInstanceUID = generate_uid()
ds.SeriesInstanceUID = generate_uid()
ds.SeriesInstanceUID = ds.SeriesInstanceUID
item = ds.VOILUTSequence[0]
item.LUTData = [int(v) for v in ((255 - np.arange(256, dtype=np.uint32)) * 257).tolist()]
ds.save_as(str(OUT), enforce_file_format=True)

gt = {
    "file": "v020-p3-fixtures/p3-voi-lut-inverted.dcm",
    "voi_lut": "LUT[i] = (255-i)*257, descriptor [256, 0, 16], max entry 65535",
    "pattern": "left half 1000, right half 3000, marker (32,32) = 128",
    "study_uid": str(ds.StudyInstanceUID),
    "sop_uid": str(ds.SOPInstanceUID),
    "window": {"window_width": 400, "window_center": 40},
    "expect_display_and_export_gray": {
        "marker_32_32": 71.4,
        "left_half": 0,
        "right_half": 0,
    },
    "old_linear_export_would_give": {
        "marker_32_32": 183.6,
        "left_half": 255,
        "right_half": 255,
    },
}
GT_PATH.write_text(json.dumps(gt, indent=1))
print(json.dumps(gt, indent=1))
