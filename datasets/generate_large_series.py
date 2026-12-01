#!/usr/bin/env python3
"""Generate the Milestone F4 synthetic large series (200 slices).

datasets/synthetic-large-series/:
  200 slices, 64x64, 16-bit unsigned, CT-like, Implicit VR Little Endian.
  Pixel Spacing 1.0 x 1.0 mm, IOP [1,0,0, 0,1,0], IPP [-32,-32,z],
  z = -100..+99 mm (1.0 mm spacing), Slice Thickness 1.0 mm,
  Rescale Slope 1, Intercept -1024, Modality CT, MONOCHROME2.
  A uniform sphere, centre patient (0,0,0) mm, radius 10.0 mm, HU 100
  (stored 1124), on background HU -1024 (stored 0). Voxel (row r, col c,
  slice z) is inside the sphere iff (r-32)^2 + (c-32)^2 + z^2 <= 100
  (voxel-centre convention) — the SAME analytic sphere as the Milestone
  D volume phantom, so the sphere voxel count is the same 4169; the
  sphere centre lands exactly on voxel (row 32, col 32, slice index
  100, z = 0). The other 179 slices are uniform background, which is
  what makes this a load / cache / prefetch stress series rather than
  a geometry fixture: 200 slices to import, scroll and evict through.

Ground truth is merged into ground-truth.json under the key
"large_series" (additive — no other entry is touched). UIDs are read
back from the files just written (never invented beforehand).
Idempotent: existing files are NEVER rewritten, so their UIDs are
stable across runs.

Usage:
    .venv/bin/python datasets/generate_large_series.py
    .venv/bin/python datasets/validate_large_series.py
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
LARGE_DIR = BASE / "synthetic-large-series"

ROWS = COLS = 64
SLICES = 200
PIXEL_SPACING = [1.0, 1.0]          # [row, column] mm
IOP = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0]
IPP_ORIGIN = [-32.0, -32.0]         # x, y of the top-left pixel centre
Z_POSITIONS = list(range(-100, 100))  # -100 .. +99 mm, 1.0 mm spacing
SLICE_THICKNESS = 1.0
RESCALE_SLOPE = 1
RESCALE_INTERCEPT = -1024
BACKGROUND_STORED = 0               # HU -1024
SPHERE_STORED = 1124                # HU 100
SPHERE_CENTRE_PATIENT = [0.0, 0.0, 0.0]
SPHERE_RADIUS_MM = 10.0
SPHERE_CENTRE_ROW = 32
SPHERE_CENTRE_COL = 32
SPHERE_CENTRE_SLICE_INDEX = 100     # z = 0

PATIENT_ID = "VIARA-LARGE-001"
PATIENT_NAME = "Phantom^LargeSeries"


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
    ds.StudyID = "VIARA-LARGE"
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


def generate_large_series() -> dict:
    """Generate (or read back, if already present) the 200-slice series."""
    LARGE_DIR.mkdir(parents=True, exist_ok=True)
    files = [f"LARGE-{i + 1:04d}.dcm" for i in range(len(Z_POSITIONS))]
    paths = [LARGE_DIR / f for f in files]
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
                    "VIARA synthetic large series - 200 slices, 10mm sphere"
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
        "directory": "synthetic-large-series/",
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
    }


def main() -> int:
    gt = json.loads(GT_PATH.read_text(encoding="utf-8")) if GT_PATH.exists() else {}
    gt["large_series"] = generate_large_series()
    gt.setdefault("tolerances", {})["large_series"] = (
        "see artifacts/validation/milestone-f-tolerances.md"
    )
    GT_PATH.write_text(json.dumps(gt, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {GT_PATH}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
