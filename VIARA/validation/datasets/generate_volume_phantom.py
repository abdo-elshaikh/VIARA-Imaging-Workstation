#!/usr/bin/env python3
"""Generate the Milestone D1 synthetic volumetric phantom + bad-geometry sets.

Good phantom (datasets/synthetic-volume-phantom/):
  24 slices, 64x64, 16-bit unsigned, CT-like, Implicit VR Little Endian.
  Pixel Spacing 1.0 x 1.0 mm, IOP [1,0,0, 0,1,0], IPP [-32,-32,z],
  z = -12..+11 mm (1.0 mm spacing), Slice Thickness 1.0 mm,
  Rescale Slope 1, Intercept -1024, Modality CT, MONOCHROME2.
  A uniform sphere, centre patient (0,0,0) mm, radius 10.0 mm, HU 100
  (stored 1124), on background HU -1024 (stored 0). Voxel (row r, col c,
  slice z) is inside the sphere iff (r-32)^2 + (c-32)^2 + z^2 <= 100
  (voxel-centre convention). The sphere centre therefore lands exactly
  on voxel (row 32, col 32, slice index 12, z = 0).

Bad-geometry sets (datasets/synthetic-volume-bad-geometry/<case>/):
  each a small 64x64 series with ONE deliberate geometry defect, for the
  refusal tests in apps/viewer/src/lib/volume.test.ts:
    bad-spacing/    z = 0, 1, 2.2, 3.2, 4.2  (non-uniform, no gap)
    bad-gap/        z = 0, 1, 2, 4, 5        (2x spacing = missing slice)
    bad-iop/        slice 4 has IOP rotated 90 deg in-plane
    bad-duplicate/  z = 0, 1, 2, 2, 3        (two slices at z = 2)
    bad-missing/    slice 2 has NO ImageOrientationPatient tag
  All bad sets use the same sphere-free uniform background (HU -1024)
  so pixel values never confuse the geometry checks.

Shifted phantom (datasets/synthetic-volume-shifted/, Milestone E3):
  the SAME sphere phantom (same voxel mask, same 4169 sphere voxels,
  same 24 slices / 64x64 / 1.0 mm) but with every ImagePositionPatient
  shifted by the KNOWN translation SHIFT_MM = (+5.0, -2.0, +3.0) mm,
  i.e. IPP origin [-27, -34, -9..+14] and the sphere centre therefore
  at patient (5, -2, 3) mm, at the same voxel indices (row 32, col 32,
  slice index 12). It is a second series (SeriesNumber 2) in the SAME
  study as the original phantom — the fixed/moving pair for
  registration. It carries a FrameOfReferenceUID tag (the original
  phantom files were generated before Milestone E and carry NO
  FrameOfReferenceUID tag; that absence is recorded as null in
  ground-truth.json rather than invented — see
  generate_volume_phantom() and generate_volume_shifted()).

Ground truth is merged into ground-truth.json under the keys
"volume_phantom", "volume_phantom_shifted" and "volume_bad_geometry"; UIDs are read back from the
files just written (never invented beforehand). Idempotent: existing
files are NEVER rewritten, so their UIDs are stable across runs.

Usage:
    .venv/bin/python datasets/generate_volume_phantom.py
    .venv/bin/python datasets/validate_volume.py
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
VOL_DIR = BASE / "synthetic-volume-phantom"
BAD_DIR = BASE / "synthetic-volume-bad-geometry"
SHIFTED_DIR = BASE / "synthetic-volume-shifted"

ROWS = COLS = 64
PIXEL_SPACING = [1.0, 1.0]          # [row, column] mm
IOP = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0]
IPP_ORIGIN = [-32.0, -32.0]         # x, y of the top-left pixel centre
Z_POSITIONS = list(range(-12, 12))  # -12 .. +11 mm, 1.0 mm spacing
SLICE_THICKNESS = 1.0
RESCALE_SLOPE = 1
RESCALE_INTERCEPT = -1024
BACKGROUND_STORED = 0               # HU -1024
SPHERE_STORED = 1124                # HU 100
SPHERE_CENTRE_PATIENT = [0.0, 0.0, 0.0]
SPHERE_RADIUS_MM = 10.0
SPHERE_CENTRE_ROW = 32
SPHERE_CENTRE_COL = 32
SPHERE_CENTRE_SLICE_INDEX = 12      # z = 0

# Milestone E3: known translation applied to every IPP of the shifted
# series (mm, patient space). Sphere centre moves (0,0,0) -> (5,-2,3).
SHIFT_MM = [5.0, -2.0, 3.0]
SHIFTED_IPP_ORIGIN = [
    IPP_ORIGIN[0] + SHIFT_MM[0],
    IPP_ORIGIN[1] + SHIFT_MM[1],
]  # [-27.0, -34.0]; z origin becomes Z_POSITIONS[0] + 3.0 = -9.0
SHIFTED_CENTRE_PATIENT = [
    SPHERE_CENTRE_PATIENT[0] + SHIFT_MM[0],
    SPHERE_CENTRE_PATIENT[1] + SHIFT_MM[1],
    SPHERE_CENTRE_PATIENT[2] + SHIFT_MM[2],
]  # [5.0, -2.0, 3.0]

PATIENT_ID = "VIARA-VOL-001"
PATIENT_NAME = "Phantom^Volume"
BAD_PATIENT_ID = "VIARA-VOLBAD-001"

# Bad-geometry cases: name -> (z positions, defect description)
BAD_CASES = {
    "bad-spacing": {
        "z": [0.0, 1.0, 2.2, 3.2, 4.2],
        "defect": "non-uniform slice spacing (1.0, 1.2, 1.0, 1.0 mm), no gap",
        "expected_error_code": "non-uniform-spacing",
    },
    "bad-gap": {
        "z": [0.0, 1.0, 2.0, 4.0, 5.0],
        "defect": "slice gap: 2.0 mm spacing between z=2 and z=4 (missing slice)",
        "expected_error_code": "slice-gap",
    },
    "bad-iop": {
        "z": [0.0, 1.0, 2.0, 3.0, 4.0],
        "defect": "slice 4 (index 4) has IOP rotated 90 deg in-plane",
        "expected_error_code": "inconsistent-orientation",
    },
    "bad-duplicate": {
        "z": [0.0, 1.0, 2.0, 2.0, 3.0],
        "defect": "two slices at z = 2.0 mm (duplicate slice position)",
        "expected_error_code": "duplicate-slice",
    },
    "bad-missing": {
        "z": [0.0, 1.0, 2.0, 3.0, 4.0],
        "defect": "slice 2 (index 2) has NO ImageOrientationPatient tag",
        "expected_error_code": "missing-geometry",
    },
}


def _make_dataset(
    *,
    study_uid: str,
    series_uid: str,
    sop_uid: str,
    series_number: int,
    instance_number: int,
    ipp: list[float],
    iop: list[float] | None,
    pixel_spacing: list[float],
    pixel_array: np.ndarray,
    series_description: str,
    slice_location: float,
    patient_id: str = PATIENT_ID,
    patient_name: str = PATIENT_NAME,
    study_id: str = "VIARA-VOLUME",
    frame_of_reference_uid: str | None = None,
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
    if frame_of_reference_uid is not None:
        ds.FrameOfReferenceUID = frame_of_reference_uid
    ds.Modality = "CT"
    ds.PatientID = patient_id
    ds.PatientName = patient_name
    ds.StudyID = study_id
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
    ds.PixelSpacing = [float(v) for v in pixel_spacing]
    if iop is not None:
        ds.ImageOrientationPatient = [float(v) for v in iop]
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


def generate_volume_phantom() -> dict:
    """Generate (or read back, if already present) the good volume phantom."""
    VOL_DIR.mkdir(parents=True, exist_ok=True)
    files = [f"VOL-{i + 1:04d}.dcm" for i in range(len(Z_POSITIONS))]
    paths = [VOL_DIR / f for f in files]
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
                iop=IOP,
                pixel_spacing=PIXEL_SPACING,
                pixel_array=arr,
                series_description="VIARA synthetic volume phantom - 10mm sphere",
                slice_location=float(z),
            )
            ds.save_as(str(paths[idx]), enforce_file_format=True)
            print(f"wrote {paths[idx]}  z={z:+.0f} mm")

    headers = [pydicom.dcmread(str(p), stop_before_pixels=True) for p in paths]
    # The original phantom predates Milestone E and carries NO
    # FrameOfReferenceUID tag; record that absence (None) as read back
    # from the files — never invent a UID for it.
    original_for_uid = (
        str(headers[0].FrameOfReferenceUID)
        if "FrameOfReferenceUID" in headers[0]
        else None
    )
    return {
        "study_instance_uid": str(headers[0].StudyInstanceUID),
        "series_instance_uid": str(headers[0].SeriesInstanceUID),
        "frame_of_reference_uid": original_for_uid,
        "series_number": 1,
        "directory": "synthetic-volume-phantom/",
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
        "expected_projections": {
            "mip_axial_full_slab_centre_hu": 100,
            "mip_axial_full_slab_corner_hu": -1024,
            "minip_axial_full_slab_centre_hu": -1024,
            # 21 of 24 slices inside the sphere at the centre column:
            "avgip_axial_full_slab_centre_hu": (21 * 100 + 3 * -1024) / 24,
            # 10 mm off centre in x: only z = 0 inside the sphere:
            "avgip_axial_full_slab_offcentre_hu": (100 + 23 * -1024) / 24,
            "mip_coronal_full_slab_centre_hu": 100,
            "minip_coronal_full_slab_centre_hu": -1024,
            # 21 of 64 rows inside the sphere at z = 0, col 32:
            "avgip_coronal_full_slab_centre_hu": (21 * 100 + 43 * -1024) / 64,
        },
        "expected_mpr": {
            "centre_axial": {"plane_index": 12, "row": 32.0, "col": 32.0},
            "centre_coronal": {"plane_index": 32, "row": 12.0, "col": 32.0},
            "centre_sagittal": {"plane_index": 32, "row": 12.0, "col": 32.0},
        },
    }


def generate_volume_shifted(original: dict) -> dict:
    """Generate (or read back, if already present) the shifted phantom.

    Same sphere voxel mask as the original phantom, every IPP shifted
    by SHIFT_MM = (+5.0, -2.0, +3.0) mm, so the sphere centre is at
    patient (5, -2, 3) mm at the same voxel indices (row 32, col 32,
    slice index 12). Second series (SeriesNumber 2) in the SAME study
    as the original phantom. Carries a FrameOfReferenceUID tag; the
    original phantom has none (recorded as null there), so the shifted
    series' FoR UID is a fresh UID generated here and read back from
    the files below — it is NOT claimed to equal an original FoR UID,
    because the original files carry no such tag.
    """
    SHIFTED_DIR.mkdir(parents=True, exist_ok=True)
    shifted_z = [float(z) + SHIFT_MM[2] for z in Z_POSITIONS]
    files = [f"VOL-SHIFT-{i + 1:04d}.dcm" for i in range(len(Z_POSITIONS))]
    paths = [SHIFTED_DIR / f for f in files]
    mask = _sphere_mask()
    if not all(p.exists() for p in paths):
        series_uid = generate_uid()
        frame_of_reference_uid = generate_uid()
        for idx, z in enumerate(shifted_z):
            arr = np.full((ROWS, COLS), BACKGROUND_STORED, dtype=np.uint16)
            arr[mask[idx]] = SPHERE_STORED
            ds = _make_dataset(
                study_uid=original["study_instance_uid"],
                series_uid=series_uid,
                sop_uid=generate_uid(),
                series_number=2,
                instance_number=idx + 1,
                ipp=[SHIFTED_IPP_ORIGIN[0], SHIFTED_IPP_ORIGIN[1], float(z)],
                iop=IOP,
                pixel_spacing=PIXEL_SPACING,
                pixel_array=arr,
                series_description=(
                    "VIARA volume phantom shifted (+5,-2,+3) mm"
                ),
                slice_location=float(z),
                frame_of_reference_uid=frame_of_reference_uid,
            )
            ds.save_as(str(paths[idx]), enforce_file_format=True)
            print(f"wrote {paths[idx]}  z={z:+.0f} mm")

    headers = [pydicom.dcmread(str(p), stop_before_pixels=True) for p in paths]
    for_uids = {
        str(h.FrameOfReferenceUID) if "FrameOfReferenceUID" in h else None
        for h in headers
    }
    if len(for_uids) != 1 or next(iter(for_uids)) is None:
        raise RuntimeError(
            f"shifted phantom: expected one FrameOfReferenceUID on all "
            f"slices, read back {for_uids}"
        )
    return {
        "study_instance_uid": str(headers[0].StudyInstanceUID),
        "series_instance_uid": str(headers[0].SeriesInstanceUID),
        "frame_of_reference_uid": next(iter(for_uids)),
        "series_number": 2,
        "directory": "synthetic-volume-shifted/",
        "files": files,
        "sop_instance_uids": [str(h.SOPInstanceUID) for h in headers],
        "patient_id": PATIENT_ID,
        "patient_name": PATIENT_NAME,
        "rows": ROWS,
        "columns": COLS,
        "slices": len(Z_POSITIONS),
        "pixel_spacing_mm": PIXEL_SPACING,
        "image_orientation_patient": IOP,
        "image_position_patient_origin": [
            SHIFTED_IPP_ORIGIN[0],
            SHIFTED_IPP_ORIGIN[1],
            shifted_z[0],
        ],
        "slice_positions_mm": shifted_z,
        "slice_spacing_mm": 1.0,
        "slice_thickness_mm": SLICE_THICKNESS,
        "rescale_slope": RESCALE_SLOPE,
        "rescale_intercept": RESCALE_INTERCEPT,
        "background": {"stored": BACKGROUND_STORED, "hu": -1024},
        "shift_mm": SHIFT_MM,
        "shift_applied_to": "image_position_patient of every slice",
        "sphere": {
            "centre_patient_mm": SHIFTED_CENTRE_PATIENT,
            "centre_row": SPHERE_CENTRE_ROW,
            "centre_col": SPHERE_CENTRE_COL,
            "centre_slice_index": SPHERE_CENTRE_SLICE_INDEX,
            "centre_slice_z_mm": SHIFT_MM[2],
            "radius_mm": SPHERE_RADIUS_MM,
            "stored": SPHERE_STORED,
            "hu": 100,
            "voxel_count": int(mask.sum()),
        },
    }


def generate_bad_geometry() -> dict:
    """Generate (or read back) the five incompatible-geometry series."""
    cases: dict = {}
    for name, spec in BAD_CASES.items():
        case_dir = BAD_DIR / name
        case_dir.mkdir(parents=True, exist_ok=True)
        z_list = spec["z"]
        files = [f"{name.upper()}-{i + 1:04d}.dcm" for i in range(len(z_list))]
        paths = [case_dir / f for f in files]
        if not all(p.exists() for p in paths):
            study_uid = generate_uid()
            series_uid = generate_uid()
            for idx, z in enumerate(z_list):
                arr = np.full((ROWS, COLS), BACKGROUND_STORED, dtype=np.uint16)
                iop: list[float] | None = IOP
                if name == "bad-iop" and idx == 4:
                    # 90-degree in-plane rotation of the row/col directions.
                    iop = [0.0, 1.0, 0.0, -1.0, 0.0, 0.0]
                if name == "bad-missing" and idx == 2:
                    iop = None  # no ImageOrientationPatient tag at all
                ds = _make_dataset(
                    study_uid=study_uid,
                    series_uid=series_uid,
                    sop_uid=generate_uid(),
                    series_number=1,
                    instance_number=idx + 1,
                    ipp=[IPP_ORIGIN[0], IPP_ORIGIN[1], float(z)],
                    iop=iop,
                    pixel_spacing=PIXEL_SPACING,
                    pixel_array=arr,
                    series_description=f"VIARA bad-geometry case {name}",
                    slice_location=float(z),
                    patient_id=BAD_PATIENT_ID,
                    patient_name=PATIENT_NAME,
                    study_id="VIARA-VOLBAD",
                )
                ds.save_as(str(paths[idx]), enforce_file_format=True)
                print(f"wrote {paths[idx]}  z={z:+.1f} mm")
        headers = [pydicom.dcmread(str(p), stop_before_pixels=True) for p in paths]
        cases[name] = {
            "directory": f"synthetic-volume-bad-geometry/{name}/",
            "files": files,
            "study_instance_uid": str(headers[0].StudyInstanceUID),
            "series_instance_uid": str(headers[0].SeriesInstanceUID),
            "slice_positions_mm": [float(z) for z in z_list],
            "defect": spec["defect"],
            "expected_error_code": spec["expected_error_code"],
        }
    return cases


def main() -> int:
    gt = json.loads(GT_PATH.read_text(encoding="utf-8")) if GT_PATH.exists() else {}
    gt["volume_phantom"] = generate_volume_phantom()
    gt["volume_phantom_shifted"] = generate_volume_shifted(gt["volume_phantom"])
    gt["volume_bad_geometry"] = generate_bad_geometry()
    gt.setdefault("tolerances", {})["volume"] = (
        "see artifacts/validation/milestone-d-tolerances.md"
    )
    gt.setdefault("tolerances", {})["registration"] = (
        "see artifacts/validation/milestone-e-tolerances.md"
    )
    GT_PATH.write_text(json.dumps(gt, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {GT_PATH}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
