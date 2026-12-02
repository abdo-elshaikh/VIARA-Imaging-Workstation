#!/usr/bin/env python3
"""Generate the Milestone F2/F3 synthetic comparison dataset.

datasets/synthetic-comparison/
  Two studies for the SAME patient (PatientID VIARA-CMP-001), so
  current-vs-prior comparison is allowed by canCompare() in
  apps/viewer/src/lib/sync.ts:
    current/  StudyDate 20260115, 3 slices, 64x64, 1.0 mm spacing
    prior/    StudyDate 20251201, 3 slices, 64x64, 1.0 mm spacing
  Both series share ONE FrameOfReferenceUID, the same IOP
  [1,0,0, 0,1,0] and the same slice positions (z = -1, 0, +1 mm),
  so linked scrolling is allowed via the shared-FoR path.
  Each slice carries the same 10 mm sphere (centre patient (0,0,0),
  HU 100 on HU -1024) as the volume phantom, truncated to 3 slices:
  sphere voxels = slices z=-1,0,+1 of the volume-phantom mask.

Ground truth is merged into ground-truth.json under the key
"comparison" (UIDs read back from the files, never invented).
Idempotent: existing files are NEVER rewritten, so UIDs are stable.

Usage:
    .venv/bin/python datasets/generate_comparison.py
    .venv/bin/python datasets/validate_comparison.py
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
CMP_DIR = BASE / "synthetic-comparison"

ROWS = COLS = 64
PIXEL_SPACING = [1.0, 1.0]
IOP = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0]
IPP_ORIGIN = [-32.0, -32.0]
Z_POSITIONS = [-1.0, 0.0, 1.0]
SLICE_THICKNESS = 1.0
RESCALE_SLOPE = 1
RESCALE_INTERCEPT = -1024
BACKGROUND_STORED = 0
SPHERE_STORED = 1124
SPHERE_RADIUS_MM = 10.0
SPHERE_CENTRE_ROW = 32
SPHERE_CENTRE_COL = 32

PATIENT_ID = "VIARA-CMP-001"
PATIENT_NAME = "Phantom^Comparison"
# Phase 4 (§13/F2): B-13 remediation made canCompare() require a
# complete Patient ID issuer (sync.ts 'missing-authority' refusal) —
# the comparison pair must carry IssuerOfPatientID, using the same
# 'VIARA-HOSP-A' convention as datasets/generate_qualified_suite.py.
ISSUER_OF_PATIENT_ID = "VIARA-HOSP-A"
STUDIES = {
    "current": {"study_date": "20260115", "series_description": "Current - CT chest"},
    "prior": {"study_date": "20251201", "series_description": "Prior - CT chest"},
}


def _make_dataset(
    *,
    study_uid: str,
    series_uid: str,
    sop_uid: str,
    study_date: str,
    instance_number: int,
    ipp: list[float],
    pixel_array: np.ndarray,
    series_description: str,
    frame_of_reference_uid: str,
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
    ds.FrameOfReferenceUID = frame_of_reference_uid
    ds.Modality = "CT"
    ds.PatientID = PATIENT_ID
    ds.IssuerOfPatientID = ISSUER_OF_PATIENT_ID
    ds.PatientName = PATIENT_NAME
    ds.StudyID = "VIARA-CMP"
    ds.StudyDate = study_date
    ds.SeriesNumber = 1
    ds.InstanceNumber = instance_number
    ds.SeriesDescription = series_description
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
    ds.ImageOrientationPatient = [float(v) for v in IOP]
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


def _sphere_mask_3() -> np.ndarray:
    """Boolean (3, 64, 64) mask: the 10 mm sphere at z = -1, 0, +1."""
    rr, cc = np.ogrid[:ROWS, :COLS]
    in_plane = (rr - SPHERE_CENTRE_ROW) ** 2 + (cc - SPHERE_CENTRE_COL) ** 2
    mask = np.zeros((len(Z_POSITIONS), ROWS, COLS), dtype=bool)
    for k, z in enumerate(Z_POSITIONS):
        mask[k] = in_plane + z * z <= SPHERE_RADIUS_MM ** 2
    return mask


def generate() -> dict:
    mask = _sphere_mask_3()
    # One shared Frame of Reference UID for BOTH studies, so linked
    # scrolling is allowed via the shared-FoR path in lib/sync.ts.
    shared_for_uid = generate_uid()
    out: dict = {"patient_id": PATIENT_ID, "patient_name": PATIENT_NAME,
                  "issuer_of_patient_id": ISSUER_OF_PATIENT_ID}
    for side, spec in STUDIES.items():
        side_dir = CMP_DIR / side
        side_dir.mkdir(parents=True, exist_ok=True)
        files = [f"CMP-{side.upper()}-{i + 1:04d}.dcm" for i in range(len(Z_POSITIONS))]
        paths = [side_dir / f for f in files]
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
                    study_date=spec["study_date"],
                    instance_number=idx + 1,
                    ipp=[IPP_ORIGIN[0], IPP_ORIGIN[1], float(z)],
                    pixel_array=arr,
                    series_description=spec["series_description"],
                    frame_of_reference_uid=shared_for_uid,
                )
                ds.save_as(str(paths[idx]), enforce_file_format=True)
                print(f"wrote {paths[idx]}  z={z:+.0f} mm")
        headers = [pydicom.dcmread(str(p), stop_before_pixels=True) for p in paths]
        out[side] = {
            "study_instance_uid": str(headers[0].StudyInstanceUID),
            "series_instance_uid": str(headers[0].SeriesInstanceUID),
            "frame_of_reference_uid": str(headers[0].FrameOfReferenceUID),
            "study_date": spec["study_date"],
            "directory": f"synthetic-comparison/{side}/",
            "files": files,
            "sop_instance_uids": [str(h.SOPInstanceUID) for h in headers],
            "rows": ROWS,
            "columns": COLS,
            "slices": len(Z_POSITIONS),
            "pixel_spacing_mm": PIXEL_SPACING,
            "image_orientation_patient": IOP,
            "slice_positions_mm": [float(z) for z in Z_POSITIONS],
            "sphere_voxel_count": int(mask.sum()),
        }
    return out


def main() -> int:
    gt = json.loads(GT_PATH.read_text(encoding="utf-8")) if GT_PATH.exists() else {}
    gt["comparison"] = generate()
    gt.setdefault("tolerances", {})["comparison"] = (
        "see artifacts/validation/milestone-f-tolerances.md"
    )
    GT_PATH.write_text(json.dumps(gt, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {GT_PATH}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
