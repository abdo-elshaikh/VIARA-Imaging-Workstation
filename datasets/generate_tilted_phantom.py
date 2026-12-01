#!/usr/bin/env python3
"""Generate the tilted-acquisition phantom (A3-12).

datasets/synthetic-tilted/
  TILT-0001.dcm ... TILT-0024.dcm — 24 slices, 64x64, 1.0 mm spacing,
  1.0 mm slice thickness, gantry tilt 20 degrees from axial:
    IOP row [1, 0, 0], col [0, cos20, sin20] = [0, 0.9397, 0.3420]
    slice normal (row x col) = (0, -sin20, cos20) = (0, -0.3420, 0.9397)
    IPP steps 1.0 mm along that normal from [-32, -32, -12]
  Pixel content is the same 10 mm sphere at patient (0, 0, 0) as the
  volume phantom (HU 100 on HU -1024), computed in patient space so
  the sphere is a true sphere in the tilted acquisition, not a
  per-slice circle pasted at fixed row/col.

The viewer's Wave 1 tilt warning (A3-06, acquisitionTilt in
lib/mpr.ts) must fire for this series: tilt 20.0 degrees from the
axial plane. Ground truth is merged into ground-truth.json under
the key "tilted" (UIDs read back from the files, never invented).
Idempotent: existing files are NEVER rewritten, so UIDs are stable.

Usage:
    datasets/.venv/bin/python datasets/generate_tilted_phantom.py
"""
from __future__ import annotations

import json
import math
import sys
from pathlib import Path

import numpy as np
import pydicom
from pydicom.dataset import Dataset, FileDataset, FileMetaDataset
from pydicom.uid import CTImageStorage, ImplicitVRLittleEndian, generate_uid

BASE = Path(__file__).resolve().parent
GT_PATH = BASE / "ground-truth.json"
TILT_DIR = BASE / "synthetic-tilted"

ROWS = COLS = 64
SLICES = 24
TILT_DEG = 20.0
PIXEL_SPACING = [1.0, 1.0]
SLICE_THICKNESS = 1.0
SLICE_STEP_MM = 1.0
IPP_ORIGIN = [-32.0, -32.0, -12.0]
RESCALE_SLOPE = 1
RESCALE_INTERCEPT = -1024
BACKGROUND_STORED = 0
SPHERE_STORED = 1124
SPHERE_RADIUS_MM = 10.0
SPHERE_CENTRE = np.array([0.0, 0.0, 0.0])

PATIENT_ID = "VIARA-TILT-001"
PATIENT_NAME = "Phantom^Tilted"


def _make_dataset(
    *,
    study_uid: str,
    series_uid: str,
    sop_uid: str,
    instance_number: int,
    ipp: list[float],
    iop: list[float],
    pixel_array: np.ndarray,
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
    ds.StudyID = "VIARA-TILT"
    ds.StudyDate = "20260120"
    ds.SeriesNumber = 1
    ds.InstanceNumber = instance_number
    ds.SeriesDescription = "Tilted acquisition - CT phantom 20 deg"
    ds.ImageType = ["ORIGINAL", "PRIMARY", "AXIAL"]
    ds.Rows = ROWS
    ds.Columns = COLS
    ds.BitsAllocated = 16
    ds.BitsStored = 16
    ds.HighBit = 15
    ds.PixelRepresentation = 0
    ds.SamplesPerPixel = 1
    ds.PhotometricInterpretation = "MONOCHROME2"
    ds.PixelSpacing = [float(v) for v in PIXEL_SPACING]
    ds.ImageOrientationPatient = [float(v) for v in iop]
    ds.ImagePositionPatient = [float(v) for v in ipp]
    ds.SliceThickness = SLICE_THICKNESS
    ds.SliceLocation = float(ipp[2])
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


def generate() -> dict:
    tilt_rad = math.radians(TILT_DEG)
    row_dir = np.array([1.0, 0.0, 0.0])
    col_dir = np.array([0.0, math.cos(tilt_rad), math.sin(tilt_rad)])
    # Slice normal = row x col = (0, -sin20, cos20).
    normal = np.cross(row_dir, col_dir)
    iop = [float(v) for v in row_dir] + [float(v) for v in col_dir]
    origin = np.array(IPP_ORIGIN, dtype=float)

    files = [f"TILT-{i + 1:04d}.dcm" for i in range(SLICES)]
    paths = [TILT_DIR / f for f in files]
    TILT_DIR.mkdir(parents=True, exist_ok=True)

    # Patient-space coordinates of every voxel centre, per slice:
    # p = IPP + col * row_dir + row * col_dir.
    rr, cc = np.mgrid[0:ROWS, 0:COLS]
    in_plane = (
        cc[..., None] * row_dir[None, None, :]
        + rr[..., None] * col_dir[None, None, :]
    )  # (64, 64, 3)
    sphere_voxels = 0
    if not all(p.exists() for p in paths):
        study_uid = generate_uid()
        series_uid = generate_uid()
        for idx in range(SLICES):
            ipp = origin + idx * SLICE_STEP_MM * normal
            patient = ipp[None, None, :] + in_plane
            dist2 = ((patient - SPHERE_CENTRE) ** 2).sum(axis=2)
            mask = dist2 <= SPHERE_RADIUS_MM ** 2
            sphere_voxels += int(mask.sum())
            arr = np.full((ROWS, COLS), BACKGROUND_STORED, dtype=np.uint16)
            arr[mask] = SPHERE_STORED
            ds = _make_dataset(
                study_uid=study_uid,
                series_uid=series_uid,
                sop_uid=generate_uid(),
                instance_number=idx + 1,
                ipp=[float(v) for v in ipp],
                iop=iop,
                pixel_array=arr,
            )
            ds.save_as(str(paths[idx]), enforce_file_format=True)
            print(f"wrote {paths[idx]}  ipp={[round(float(v), 2) for v in ipp]}")
    else:
        # Files already exist (idempotent rerun): recount the sphere
        # from the same analytic mask instead of re-reading pixels.
        for idx in range(SLICES):
            ipp = origin + idx * SLICE_STEP_MM * normal
            patient = ipp[None, None, :] + in_plane
            dist2 = ((patient - SPHERE_CENTRE) ** 2).sum(axis=2)
            sphere_voxels += int((dist2 <= SPHERE_RADIUS_MM ** 2).sum())

    headers = [pydicom.dcmread(str(p), stop_before_pixels=True) for p in paths]
    return {
        "patient_id": PATIENT_ID,
        "patient_name": PATIENT_NAME,
        "study_instance_uid": str(headers[0].StudyInstanceUID),
        "series_instance_uid": str(headers[0].SeriesInstanceUID),
        "directory": "synthetic-tilted/",
        "files": files,
        "rows": ROWS,
        "columns": COLS,
        "slices": SLICES,
        "pixel_spacing_mm": PIXEL_SPACING,
        "slice_thickness_mm": SLICE_THICKNESS,
        "image_orientation_patient": iop,
        "image_position_patient_origin": IPP_ORIGIN,
        "slice_normal": [float(v) for v in normal],
        "tilt_degrees_from_axial": TILT_DEG,
        "nearest_plane": "axial",
        "sphere_voxel_count": sphere_voxels,
        "sphere_hu": 100,
        "background_hu": -1024,
        "expect": "MPR must show the Wave 1 tilt warning: Tilted acquisition: 20.0 degrees from the axial plane",
    }


def main() -> int:
    gt = json.loads(GT_PATH.read_text(encoding="utf-8")) if GT_PATH.exists() else {}
    gt["tilted"] = generate()
    GT_PATH.write_text(json.dumps(gt, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {GT_PATH}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
