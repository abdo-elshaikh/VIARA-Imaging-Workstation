#!/usr/bin/env python3
"""Generate the large-volume phantom for the A3-04 sampled cross-check.

datasets/synthetic-large-volume/
  LVOL-0001.dcm ... LVOL-0070.dcm — 70 slices, 128x128, 1.0 mm
  spacing, 1.0 mm slice thickness: 128 x 128 x 70 = 1,146,880
  voxels, ABOVE the 1,000,000-voxel CPU cross-check budget in
  MprView (PROJECTION_CHECK_MAX_VOXELS). The same 10 mm sphere at
  patient (0, 0, 0) as the volume phantom (HU 100 on HU -1024),
  so the MPR projection cross-check must run the SAMPLED path
  (computeProjectionAtPoint at the crosshair) and label itself as
  sampled — never silently skip, never compute the full projection.

Ground truth is merged into ground-truth.json under the key
"large_volume" (UIDs read back from the files, never invented).
Idempotent: existing files are NEVER rewritten, so UIDs are stable.

Usage:
    datasets/.venv/bin/python datasets/generate_large_volume.py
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
LVOL_DIR = BASE / "synthetic-large-volume"

ROWS = COLS = 128
SLICES = 70
PIXEL_SPACING = [1.0, 1.0]
SLICE_THICKNESS = 1.0
SLICE_STEP_MM = 1.0
IPP_ORIGIN = [-64.0, -64.0, -35.0]
RESCALE_SLOPE = 1
RESCALE_INTERCEPT = -1024
BACKGROUND_STORED = 0
SPHERE_STORED = 1124
SPHERE_RADIUS_MM = 10.0
SPHERE_CENTRE = np.array([0.0, 0.0, 0.0])

PATIENT_ID = "VIARA-LVOL-001"
PATIENT_NAME = "Phantom^LargeVolume"


def generate() -> dict:
    files = [f"LVOL-{i + 1:04d}.dcm" for i in range(SLICES)]
    paths = [LVOL_DIR / f for f in files]
    LVOL_DIR.mkdir(parents=True, exist_ok=True)
    sphere_voxels = 0
    rr, cc = np.mgrid[0:ROWS, 0:COLS]
    if not all(p.exists() for p in paths):
        study_uid = generate_uid()
        series_uid = generate_uid()
        for idx in range(SLICES):
            z = IPP_ORIGIN[2] + idx * SLICE_STEP_MM
            dist2 = (rr - 64) ** 2 + (cc - 64) ** 2 + (z - 0.0) ** 2
            mask = dist2 <= SPHERE_RADIUS_MM ** 2
            sphere_voxels += int(mask.sum())
            arr = np.full((ROWS, COLS), BACKGROUND_STORED, dtype=np.uint16)
            arr[mask] = SPHERE_STORED
            file_meta = FileMetaDataset()
            sop_uid = generate_uid()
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
            ds.StudyID = "VIARA-LVOL"
            ds.StudyDate = "20260122"
            ds.SeriesNumber = 1
            ds.InstanceNumber = idx + 1
            ds.SeriesDescription = "Large volume - CT phantom 128x128x70"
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
            ds.ImageOrientationPatient = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0]
            ds.ImagePositionPatient = [IPP_ORIGIN[0], IPP_ORIGIN[1], float(z)]
            ds.SliceThickness = SLICE_THICKNESS
            ds.SliceLocation = float(z)
            ds.RescaleSlope = RESCALE_SLOPE
            ds.RescaleIntercept = RESCALE_INTERCEPT
            ds.RescaleType = "HU"
            ds.WindowCenter = 40
            ds.WindowWidth = 400
            ds.KVP = 120
            ds.is_little_endian = True
            ds.is_implicit_VR = True
            ds.PixelData = arr.astype("<u2").tobytes()
            ds.save_as(str(paths[idx]), enforce_file_format=True)
            print(f"wrote {paths[idx]}  z={z:+.0f} mm")
    else:
        for idx in range(SLICES):
            z = IPP_ORIGIN[2] + idx * SLICE_STEP_MM
            dist2 = (rr - 64) ** 2 + (cc - 64) ** 2 + (z - 0.0) ** 2
            sphere_voxels += int((dist2 <= SPHERE_RADIUS_MM ** 2).sum())
    headers = [pydicom.dcmread(str(p), stop_before_pixels=True) for p in paths]
    return {
        "patient_id": PATIENT_ID,
        "patient_name": PATIENT_NAME,
        "study_instance_uid": str(headers[0].StudyInstanceUID),
        "series_instance_uid": str(headers[0].SeriesInstanceUID),
        "directory": "synthetic-large-volume/",
        "files": files,
        "rows": ROWS,
        "columns": COLS,
        "slices": SLICES,
        "voxel_count": ROWS * COLS * SLICES,
        "cross_check_budget_voxels": 1_000_000,
        "pixel_spacing_mm": PIXEL_SPACING,
        "sphere_voxel_count": sphere_voxels,
        "sphere_hu": 100,
        "background_hu": -1024,
        "expect": "MPR projection cross-check must use the SAMPLED path (crosshair pixel only) and label itself as sampled",
    }


def main() -> int:
    gt = json.loads(GT_PATH.read_text(encoding="utf-8")) if GT_PATH.exists() else {}
    gt["large_volume"] = generate()
    GT_PATH.write_text(json.dumps(gt, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {GT_PATH}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
