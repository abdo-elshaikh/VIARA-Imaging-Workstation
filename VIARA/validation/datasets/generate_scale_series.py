#!/usr/bin/env python3
"""Generate the B-15 / PERF-003 scale series (260 slices, 1024x1024).

datasets/synthetic-scale-series/:
  260 slices, 1024x1024, 16-bit unsigned, CT-like, Implicit VR Little
  Endian. Pixel Spacing 1.0 x 1.0 mm, IOP [1,0,0, 0,1,0], IPP
  [-512,-512,z], z = -130..+129 mm (1.0 mm spacing), Slice Thickness
  1.0 mm, Rescale Slope 1, Intercept -1024, Modality CT, MONOCHROME2.
  A uniform sphere, centre patient (0,0,0) mm, radius 10.0 mm, HU 100
  (stored 1124), on background HU -1024 (stored 0) — the SAME analytic
  sphere as the Milestone D volume phantom and the F4 large series,
  scaled to a 1024x1024 grid (centre voxel row/col 512, centre slice
  index 130, z = 0).

  Purpose: B-15 / PERF-003 — drive the real viewer in headless
  Chromium until the 512 MB LRU budget is crossed and eviction fires.
  One decoded image is 1024*1024*2 = 2,097,152 B, so 256 images fill
  512 MB exactly and the 257th recorded image must evict; 260 slices
  (520 MB decoded) cross the budget with margin. The series is a LOAD
  fixture, not a geometry fixture: most slices are uniform background.

Ground truth is merged into ground-truth.json under the key
"scale_series" (additive — no other entry is touched). UIDs are read
back from the files just written (never invented beforehand).
Idempotent: existing files are NEVER rewritten, so their UIDs are
stable across runs.

Usage:
    .venv/bin/python datasets/generate_scale_series.py
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pydicom
from pydicom.dataset import Dataset, FileDataset, FileMetaDataset
from pydicom.uid import CTImageStorage, ImplicitVRLittleEndian, generate_uid

BASE = Path(__file__).resolve().parent
GT_PATH = BASE / "ground-truth.json"
SCALE_DIR = BASE / "synthetic-scale-series"

ROWS = COLS = 1024
SLICES = 260
PIXEL_SPACING = [1.0, 1.0]          # [row, column] mm
IOP = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0]
IPP_ORIGIN = [-512.0, -512.0]       # x, y of the top-left pixel centre
Z_POSITIONS = list(range(-130, 130))  # -130 .. +129 mm, 1.0 mm spacing
SLICE_THICKNESS = 1.0
RESCALE_SLOPE = 1
RESCALE_INTERCEPT = -1024
BACKGROUND_STORED = 0               # HU -1024
SPHERE_STORED = 1124                # HU 100
SPHERE_CENTRE_PATIENT = [0.0, 0.0, 0.0]
SPHERE_RADIUS_MM = 10.0
SPHERE_CENTRE_ROW = 512
SPHERE_CENTRE_COL = 512
SPHERE_CENTRE_SLICE_INDEX = 130     # z = 0

PATIENT_ID = "VIARA-SCALE-001"
PATIENT_NAME = "Phantom^ScaleSeries"

BYTES_PER_IMAGE = ROWS * COLS * 2   # 2,097,152
BUDGET_BYTES = 512 * 1024 * 1024
IMAGES_TO_FILL_BUDGET = BUDGET_BYTES // BYTES_PER_IMAGE  # 256


def _make_dataset(
    *,
    study_uid: str,
    series_uid: str,
    sop_uid: str,
    series_number: int,
    instance_number: int,
    ipp: list[float],
    pixel_array: np.ndarray,
    series_description: str,
    slice_location: float,
) -> FileDataset:
    file_meta = FileMetaDataset()
    file_meta.MediaStorageSOPClassUID = CTImageStorage
    file_meta.MediaStorageSOPInstanceUID = sop_uid
    file_meta.TransferSyntaxUID = ImplicitVRLittleEndian
    file_meta.ImplementationClassUID = generate_uid()
    file_meta.ImplementationVersionName = "VIARA-PH1"

    ds = FileDataset(None, {}, file_meta=file_meta, preamble=b"\x00" * 128)
    ds.SOPClassUID = CTImageStorage
    ds.SOPInstanceUID = sop_uid
    ds.StudyInstanceUID = study_uid
    ds.SeriesInstanceUID = series_uid
    ds.Modality = "CT"
    ds.PatientID = PATIENT_ID
    ds.PatientName = PATIENT_NAME
    ds.StudyID = "VIARA-SCALE"
    ds.SeriesNumber = series_number
    ds.InstanceNumber = instance_number
    ds.SeriesDescription = series_description
    ds.ImageType = ["ORIGINAL", "PRIMARY", "AXIAL"]
    ds.Rows = ROWS
    ds.Columns = COLS
    ds.BitsAllocated = 16
    ds.BitsStored = 16
    ds.HighBit = 15
    ds.PixelRepresentation = 0  # unsigned
    ds.SamplesPerPixel = 1
    ds.PhotometricInterpretation = "MONOCHROME2"
    ds.PixelSpacing = [float(v) for v in PIXEL_SPACING]
    ds.ImageOrientationPatient = [float(v) for v in IOP]
    ds.ImagePositionPatient = [float(v) for v in ipp]
    ds.SliceThickness = SLICE_THICKNESS
    ds.SliceLocation = float(slice_location)
    ds.RescaleSlope = RESCALE_SLOPE
    ds.RescaleIntercept = RESCALE_INTERCEPT
    ds.RescaleType = "HU"
    ds.WindowCenter = 40
    ds.WindowWidth = 400
    ds.KVP = 120
    ds.is_little_endian = True
    ds.is_implicit_VR = True
    ds.PixelData = pixel_array.astype("<u2").tobytes()
    return ds


def _sphere_mask() -> np.ndarray:
    """Boolean (slices, rows, cols) mask of the analytic sphere."""
    rr, cc = np.ogrid[:ROWS, :COLS]
    in_plane = (rr - SPHERE_CENTRE_ROW) ** 2 + (cc - SPHERE_CENTRE_COL) ** 2
    mask = np.zeros((len(Z_POSITIONS), ROWS, COLS), dtype=bool)
    for k, z in enumerate(Z_POSITIONS):
        mask[k] = in_plane + z * z <= SPHERE_RADIUS_MM ** 2
    return mask


def generate_scale_series() -> dict:
    """Generate (or read back, if already present) the 260-slice series."""
    SCALE_DIR.mkdir(parents=True, exist_ok=True)
    files = [f"SCALE-{i + 1:04d}.dcm" for i in range(len(Z_POSITIONS))]
    paths = [SCALE_DIR / f for f in files]
    mask = _sphere_mask()
    if not all(p.exists() for p in paths):
        study_uid = generate_uid()
        series_uid = generate_uid()
        for idx, z in enumerate(Z_POSITIONS):
            arr = np.full((ROWS, COLS), BACKGROUND_STORED, dtype=np.uint16)
            arr[mask[idx]] = SPHERE_STORED
            ds = _make_dataset(
                study_uid=study_uid,
                series_uid=series_uid,
                sop_uid=generate_uid(),
                series_number=1,
                instance_number=idx + 1,
                ipp=[IPP_ORIGIN[0], IPP_ORIGIN[1], float(z)],
                pixel_array=arr,
                series_description=(
                    "VIARA synthetic scale series - 260 slices 1024x1024, B-15 eviction load"
                ),
                slice_location=float(z),
            )
            ds.save_as(str(paths[idx]), enforce_file_format=True)
            if idx % 50 == 0 or idx == len(Z_POSITIONS) - 1:
                print(f"wrote {paths[idx]}  z={z:+.0f} mm")

    headers = [pydicom.dcmread(str(p), stop_before_pixels=True) for p in paths]
    return {
        "study_instance_uid": str(headers[0].StudyInstanceUID),
        "series_instance_uid": str(headers[0].SeriesInstanceUID),
        "frame_of_reference_uid": None,
        "series_number": 1,
        "directory": "synthetic-scale-series/",
        "files": files,
        "sop_instance_uids": [str(h.SOPInstanceUID) for h in headers],
        "patient_id": PATIENT_ID,
        "patient_name": PATIENT_NAME,
        "rows": ROWS,
        "columns": COLS,
        "slices": len(Z_POSITIONS),
        "pixel_spacing_mm": PIXEL_SPACING,
        "image_orientation_patient": IOP,
        "image_position_patient_origin": [IPP_ORIGIN[0], IPP_ORIGIN[1], Z_POSITIONS[0]],
        "slice_positions_mm": [float(z) for z in Z_POSITIONS],
        "slice_spacing_mm": 1.0,
        "slice_thickness_mm": SLICE_THICKNESS,
        "rescale_slope": RESCALE_SLOPE,
        "rescale_intercept": RESCALE_INTERCEPT,
        "background": {"stored": BACKGROUND_STORED, "hu": -1024},
        "sphere": {
            "centre_patient_mm": SPHERE_CENTRE_PATIENT,
            "centre_row": SPHERE_CENTRE_ROW,
            "centre_col": SPHERE_CENTRE_COL,
            "centre_slice_index": SPHERE_CENTRE_SLICE_INDEX,
            "centre_slice_z_mm": 0.0,
            "radius_mm": SPHERE_RADIUS_MM,
            "stored": SPHERE_STORED,
            "hu": 100,
            "voxel_count": int(mask.sum()),
        },
        "bytes_per_image": BYTES_PER_IMAGE,
        "total_decoded_bytes": BYTES_PER_IMAGE * len(Z_POSITIONS),
        "images_to_fill_512mb_budget": IMAGES_TO_FILL_BUDGET,
    }


def main() -> int:
    gt = json.loads(GT_PATH.read_text(encoding="utf-8")) if GT_PATH.exists() else {}
    gt["scale_series"] = generate_scale_series()
    gt.setdefault("tolerances", {})["scale_series"] = (
        "B-15 / PERF-003 eviction load: 260 x 1024x1024x2 B = 520 MB decoded; "
        "eviction must fire once 256 images (512 MB) are recorded"
    )
    GT_PATH.write_text(json.dumps(gt, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {GT_PATH}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
