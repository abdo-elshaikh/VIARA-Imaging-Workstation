#!/usr/bin/env python3
"""Generate the synthetic CT phantom series for VIARA Imaging Workstation MVP.

Main series: 5 slices, 256x256, 16-bit unsigned, CT-like.
  Pixel Spacing 0.5 x 0.5 mm, IOP [1,0,0, 0,1,0], IPP z = -4,-2,0,2,4 mm,
  Slice Thickness 2.0 mm, Rescale Slope 1, Intercept -1024, Modality CT,
  Photometric MONOCHROME2, Transfer Syntax Implicit VR Little Endian
  (1.2.840.10008.1.2) -- uncompressed only.

Pixel data: background stored value 0 (HU -1024). Three bright markers
(stored value 1100 => HU 76), small disks radius 3 px, on the middle slice
(slice index 2, z = 0):
  A (row 128, col 78), B (row 128, col 178), C (row 78, col 78).
  |AB| = 100 px * 0.5 mm = 50.0 mm (horizontal).
  Angle at A between B and C = 90.0 degrees.

Optional oblique/anisotropic variant: one single slice, Pixel Spacing
[row, col] = [0.5, 1.0] mm, IOP [1/sqrt(2), 1/sqrt(2), 0,
-1/sqrt(2), 1/sqrt(2), 0] (45-degree in-plane rotation), two markers
40.0 mm apart along the row direction (Delta-col = 40 px * 1.0 mm).

Ground truth is written to ground-truth.json AFTER generation, with UIDs
read back from the files just written (never invented beforehand).

Milestone B additions (additive, idempotent): a 1-slice ROI phantom
(`synthetic-roi-phantom/`, uniform 64x64 block HU 100 + uniform disk
HU 50) and two patient-isolation studies (`synthetic-isolation/`,
same PatientName, different PatientIDs / Study UIDs / marker HU).
Re-running the generator NEVER rewrites the legacy phantom files:
if they already exist their UIDs are reused and only the new series
are generated (or read back) and merged into ground-truth.json.

Usage:
    .venv/bin/python datasets/generate_synthetic.py
    # or from the datasets/ directory:
    ../datasets/.venv/bin/python generate_synthetic.py  (see README.md)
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
OUT_DIR = BASE / "synthetic-ct-phantom"
OBLIQUE_DIR = BASE / "synthetic-ct-oblique"
GT_PATH = BASE / "ground-truth.json"

ROWS = COLS = 256
PIXEL_SPACING = [0.5, 0.5]          # [row, column] mm
IOP = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0]
Z_POSITIONS = [-4.0, -2.0, 0.0, 2.0, 4.0]
SLICE_THICKNESS = 2.0
RESCALE_SLOPE = 1
RESCALE_INTERCEPT = -1024
BACKGROUND_STORED = 0               # HU -1024
MARKER_STORED = 1100                # HU 76
MARKER_RADIUS_PX = 3

# Markers on middle slice (index 2): (row, col)
MARKERS = {
    "A": (128, 78),
    "B": (128, 178),
    "C": (78, 78),
}
EXPECTED_DISTANCE_AB_MM = 50.0      # 100 px * 0.5 mm
EXPECTED_ANGLE_AT_A_DEG = 90.0

# Oblique variant
OBLIQUE_PIXEL_SPACING = [0.5, 1.0]  # [row, column] mm
SQRT2_INV = round(2 ** -0.5, 8)     # 0.70710678
OBLIQUE_IOP = [SQRT2_INV, SQRT2_INV, 0.0, -SQRT2_INV, SQRT2_INV, 0.0]
OBLIQUE_MARKERS = {"D": (128, 88), "E": (128, 128)}  # Delta-col 40 px
EXPECTED_OBLIQUE_DISTANCE_MM = 40.0  # 40 px * 1.0 mm (column spacing)


def _disk(arr: np.ndarray, centre: tuple[int, int], radius: int, value: int) -> None:
    r0, c0 = centre
    rr, cc = np.ogrid[: arr.shape[0], : arr.shape[1]]
    mask = (rr - r0) ** 2 + (cc - c0) ** 2 <= radius ** 2
    arr[mask] = value


def _make_dataset(
    *,
    study_uid: str,
    series_uid: str,
    sop_uid: str,
    series_number: int,
    instance_number: int,
    ipp: list[float],
    iop: list[float],
    pixel_spacing: list[float],
    pixel_array: np.ndarray,
    series_description: str,
    slice_location: float,
    patient_id: str = "VIARA-PHANTOM-001",
    patient_name: str = "Phantom^Test",
    study_id: str = "VIARA-PHANTOM",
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


# ---- ROI phantom (Milestone B, additive) ----
# 1 slice, 256x256, 0.5x0.5 mm, background HU -1024. A uniform 64x64 px
# square block at HU 100 (rows/cols 96..159 inclusive, centre 127.5,127.5)
# and a uniform disk at HU 50 (centre (64,64), radius 20 px).
ROI_DIR = BASE / "synthetic-roi-phantom"
ROI_PATIENT_ID = "VIARA-ROI-001"
ROI_PATIENT_NAME = "Phantom^ROI"
ROI_BLOCK = {"row_start": 96, "row_end": 159, "col_start": 96, "col_end": 159}
ROI_BLOCK_STORED = 1124              # HU 100
ROI_BLOCK_HU = 100
ROI_DISK = {"row": 64, "col": 64, "radius_px": 20}
ROI_DISK_STORED = 1074               # HU 50
ROI_DISK_HU = 50

# ---- Patient-isolation studies (Milestone B, additive) ----
# TWO studies, SAME PatientName "Ahmed^Mohamed", DIFFERENT PatientIDs,
# different Study/Series UIDs, 2 slices each (z = -1, +1 mm), markers at
# the SAME pixel coords as the main phantom so a mix is detectable ONLY
# by PatientID / Study UID / marker HU, never by geometry.
ISO_DIR = BASE / "synthetic-isolation"
ISO_PATIENT_NAME = "Ahmed^Mohamed"
ISO_Z_POSITIONS = [-1.0, 1.0]
ISO_STUDIES = {
    # label: (patient_id, marker stored value, marker HU)
    "A": ("VIARA-ISO-001", 1100, 76),
    "B": ("VIARA-ISO-002", 1224, 200),
}
ISO_MARKERS = {"A": (128, 78), "B": (128, 178)}  # disks radius 3 px, slice 0 only


def _disk_pixel_count(centre: tuple[int, int], radius: int) -> int:
    """Analytic pixel count of a disk (pixel centres with d^2 <= r^2)."""
    r0, c0 = centre
    rr, cc = np.ogrid[:ROWS, :COLS]
    return int((((rr - r0) ** 2 + (cc - c0) ** 2) <= radius ** 2).sum())


def _legacy_exists() -> bool:
    """True when the original phantom + oblique files and GT already exist."""
    if not GT_PATH.exists():
        return False
    if not all((OUT_DIR / f"IM-{i + 1:04d}.dcm").exists() for i in range(5)):
        return False
    return (OBLIQUE_DIR / "OBL-0001.dcm").exists()


def generate_roi_phantom() -> dict:
    """Generate (or read back, if already present) the ROI phantom series.

    Idempotent: existing files are NEVER rewritten, so their UIDs are
    stable across runs; UIDs are always read back from the files on disk.
    Returns the ground-truth entry for this series.
    """
    ROI_DIR.mkdir(parents=True, exist_ok=True)
    path = ROI_DIR / "ROI-0001.dcm"
    disk_count = _disk_pixel_count(
        (ROI_DISK["row"], ROI_DISK["col"]), ROI_DISK["radius_px"]
    )
    if not path.exists():
        arr = np.full((ROWS, COLS), BACKGROUND_STORED, dtype=np.uint16)
        arr[
            ROI_BLOCK["row_start"] : ROI_BLOCK["row_end"] + 1,
            ROI_BLOCK["col_start"] : ROI_BLOCK["col_end"] + 1,
        ] = ROI_BLOCK_STORED
        _disk(arr, (ROI_DISK["row"], ROI_DISK["col"]), ROI_DISK["radius_px"], ROI_DISK_STORED)
        study_uid = generate_uid()
        series_uid = generate_uid()
        sop_uid = generate_uid()
        ds = _make_dataset(
            study_uid=study_uid,
            series_uid=series_uid,
            sop_uid=sop_uid,
            series_number=3,
            instance_number=1,
            ipp=[0.0, 0.0, 0.0],
            iop=IOP,
            pixel_spacing=PIXEL_SPACING,
            pixel_array=arr,
            series_description="VIARA synthetic ROI phantom - block + disk",
            slice_location=0.0,
            patient_id=ROI_PATIENT_ID,
            patient_name=ROI_PATIENT_NAME,
            study_id="VIARA-ROI",
        )
        ds.save_as(str(path), enforce_file_format=True)
        print(f"wrote {path}  SOP={sop_uid}")

    d = pydicom.dcmread(str(path), stop_before_pixels=True)
    block_rows = ROI_BLOCK["row_end"] - ROI_BLOCK["row_start"] + 1
    block_cols = ROI_BLOCK["col_end"] - ROI_BLOCK["col_start"] + 1
    return {
        "study_instance_uid": str(d.StudyInstanceUID),
        "series_instance_uid": str(d.SeriesInstanceUID),
        "series_number": 3,
        "directory": "synthetic-roi-phantom/",
        "files": ["ROI-0001.dcm"],
        "sop_instance_uid": str(d.SOPInstanceUID),
        "patient_id": ROI_PATIENT_ID,
        "patient_name": ROI_PATIENT_NAME,
        "image_position_patient": [float(v) for v in d.ImagePositionPatient],
        "image_orientation_patient": [float(v) for v in d.ImageOrientationPatient],
        "pixel_spacing": [float(v) for v in d.PixelSpacing],
        "background": {"stored": BACKGROUND_STORED, "hu": -1024},
        "block": {
            "row_start": ROI_BLOCK["row_start"],
            "row_end": ROI_BLOCK["row_end"],
            "col_start": ROI_BLOCK["col_start"],
            "col_end": ROI_BLOCK["col_end"],
            "rows": block_rows,
            "cols": block_cols,
            "pixel_count": block_rows * block_cols,
            "centre_row": (ROI_BLOCK["row_start"] + ROI_BLOCK["row_end"]) / 2,
            "centre_col": (ROI_BLOCK["col_start"] + ROI_BLOCK["col_end"]) / 2,
            "stored": ROI_BLOCK_STORED,
            "hu": ROI_BLOCK_HU,
        },
        "disk": {
            "centre_row": ROI_DISK["row"],
            "centre_col": ROI_DISK["col"],
            "radius_px": ROI_DISK["radius_px"],
            "pixel_count": disk_count,
            "stored": ROI_DISK_STORED,
            "hu": ROI_DISK_HU,
        },
        "expected_roi": {
            "background_ellipse": {
                "kind": "ellipse",
                "centre_row": 200,
                "centre_col": 200,
                "rx": 10,
                "ry": 10,
                "expected_mean_hu": -1024,
                "expected_stddev_hu": 0,
            },
            "block_rect": {
                "kind": "rect",
                "centre_row": 127.5,
                "centre_col": 127.5,
                "rx": 32,
                "ry": 32,
                "expected_mean_hu": 100,
                "expected_count": 4096,
            },
            "disk_ellipse": {
                "kind": "ellipse",
                "centre_row": 64,
                "centre_col": 64,
                "rx": 20,
                "ry": 20,
                "expected_mean_hu": 50,
                "expected_count": disk_count,
            },
        },
    }


def generate_isolation_studies() -> dict:
    """Generate (or read back, if already present) the isolation studies.

    Idempotent like generate_roi_phantom: existing files are never
    rewritten. Returns the ground-truth entry for both studies.
    """
    ISO_DIR.mkdir(parents=True, exist_ok=True)
    studies: list[dict] = []
    for label in ("A", "B"):
        patient_id, marker_stored, marker_hu = ISO_STUDIES[label]
        files = [f"ISO-{label}-000{i + 1}.dcm" for i in range(2)]
        paths = [ISO_DIR / f for f in files]
        if not all(p.exists() for p in paths):
            study_uid = generate_uid()
            series_uid = generate_uid()
            sop_uids: list[str] = []
            for idx, z in enumerate(ISO_Z_POSITIONS):
                arr = np.full((ROWS, COLS), BACKGROUND_STORED, dtype=np.uint16)
                if idx == 0:  # markers on the first slice only
                    for centre in ISO_MARKERS.values():
                        _disk(arr, centre, MARKER_RADIUS_PX, marker_stored)
                sop_uid = generate_uid()
                sop_uids.append(sop_uid)
                ds = _make_dataset(
                    study_uid=study_uid,
                    series_uid=series_uid,
                    sop_uid=sop_uid,
                    series_number=1,
                    instance_number=idx + 1,
                    ipp=[0.0, 0.0, z],
                    iop=IOP,
                    pixel_spacing=PIXEL_SPACING,
                    pixel_array=arr,
                    series_description=f"VIARA isolation study {label} - distinct ID",
                    slice_location=z,
                    patient_id=patient_id,
                    patient_name=ISO_PATIENT_NAME,
                    study_id=f"VIARA-ISO-{label}",
                )
                ds.save_as(str(paths[idx]), enforce_file_format=True)
                print(f"wrote {paths[idx]}  z={z:+.1f} mm  SOP={sop_uid}")
        headers = [pydicom.dcmread(str(p), stop_before_pixels=True) for p in paths]
        studies.append(
            {
                "label": label,
                "patient_id": patient_id,
                "patient_name": ISO_PATIENT_NAME,
                "study_instance_uid": str(headers[0].StudyInstanceUID),
                "series_instance_uid": str(headers[0].SeriesInstanceUID),
                "series_number": 1,
                "directory": "synthetic-isolation/",
                "files": files,
                "sop_instance_uids": [str(h.SOPInstanceUID) for h in headers],
                "slices_z_mm": ISO_Z_POSITIONS,
                "markers_slice_0": {
                    name: {"row": r, "col": c}
                    for name, (r, c) in ISO_MARKERS.items()
                },
                "marker_stored": marker_stored,
                "marker_hu": marker_hu,
            }
        )
    return {"patient_name": ISO_PATIENT_NAME, "studies": studies}


def main() -> int:
    # Additive-only (Milestone B): if the legacy phantom already exists,
    # NEVER regenerate it — its files and UIDs are frozen. Only generate
    # the new ROI / isolation series and merge them into ground-truth.json.
    if _legacy_exists():
        gt = json.loads(GT_PATH.read_text(encoding="utf-8"))
        gt["roi_phantom"] = generate_roi_phantom()
        gt["isolation"] = generate_isolation_studies()
        gt.setdefault("tolerances", {})["roi_hu"] = "exact"
        gt["tolerances"]["roi_pixel_count"] = "exact"
        GT_PATH.write_text(json.dumps(gt, indent=2) + "\n", encoding="utf-8")
        print(f"wrote {GT_PATH} (legacy phantom untouched)")
        return 0

    study_uid = generate_uid()
    series_uid = generate_uid()
    oblique_series_uid = generate_uid()

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    OBLIQUE_DIR.mkdir(parents=True, exist_ok=True)

    # ---- Main series: 5 slices ----
    sop_uids: list[str] = []
    for idx, z in enumerate(Z_POSITIONS):
        arr = np.full((ROWS, COLS), BACKGROUND_STORED, dtype=np.uint16)
        if idx == 2:  # middle slice only
            for centre in MARKERS.values():
                _disk(arr, centre, MARKER_RADIUS_PX, MARKER_STORED)
        sop_uid = generate_uid()
        sop_uids.append(sop_uid)
        ds = _make_dataset(
            study_uid=study_uid,
            series_uid=series_uid,
            sop_uid=sop_uid,
            series_number=1,
            instance_number=idx + 1,
            ipp=[0.0, 0.0, z],
            iop=IOP,
            pixel_spacing=PIXEL_SPACING,
            pixel_array=arr,
            series_description="VIARA synthetic CT phantom - 50mm / 90deg ground truth",
            slice_location=z,
        )
        path = OUT_DIR / f"IM-{idx + 1:04d}.dcm"
        ds.save_as(str(path), enforce_file_format=True)
        print(f"wrote {path}  z={z:+.1f} mm  SOP={sop_uid}")

    # ---- Oblique / anisotropic single slice ----
    arr = np.full((ROWS, COLS), BACKGROUND_STORED, dtype=np.uint16)
    for centre in OBLIQUE_MARKERS.values():
        _disk(arr, centre, MARKER_RADIUS_PX, MARKER_STORED)
    oblique_sop_uid = generate_uid()
    ds = _make_dataset(
        study_uid=study_uid,
        series_uid=oblique_series_uid,
        sop_uid=oblique_sop_uid,
        series_number=2,
        instance_number=1,
        ipp=[0.0, 0.0, 0.0],
        iop=OBLIQUE_IOP,
        pixel_spacing=OBLIQUE_PIXEL_SPACING,
        pixel_array=arr,
        series_description="VIARA synthetic CT phantom - oblique/anisotropic variant",
        slice_location=0.0,
    )
    oblique_path = OBLIQUE_DIR / "OBL-0001.dcm"
    ds.save_as(str(oblique_path), enforce_file_format=True)
    print(f"wrote {oblique_path}  SOP={oblique_sop_uid}")

    # ---- Ground truth: UIDs read BACK from the files just written ----
    read_back: list[dict] = []
    for idx in range(len(Z_POSITIONS)):
        d = pydicom.dcmread(str(OUT_DIR / f"IM-{idx + 1:04d}.dcm"), stop_before_pixels=True)
        read_back.append(
            {
                "file": f"IM-{idx + 1:04d}.dcm",
                "instance_number": int(d.InstanceNumber),
                "sop_instance_uid": str(d.SOPInstanceUID),
                "image_position_patient": [float(v) for v in d.ImagePositionPatient],
                "slice_location": float(d.SliceLocation),
            }
        )
    d_obl = pydicom.dcmread(str(oblique_path), stop_before_pixels=True)

    gt = {
        "phantom": "VIARA synthetic CT phantom (synthetic data only, no patient data)",
        "patient_id": "VIARA-PHANTOM-001",
        "patient_name": "Phantom^Test",
        "study_instance_uid": str(pydicom.dcmread(str(OUT_DIR / "IM-0001.dcm"), stop_before_pixels=True).StudyInstanceUID),
        "series": {
            "main": {
                "series_instance_uid": series_uid,
                "series_number": 1,
                "directory": "synthetic-ct-phantom/",
                "files": [f"IM-{i + 1:04d}.dcm" for i in range(5)],
                "sop_instance_uids": sop_uids,
                "per_slice": read_back,
            },
            "oblique_anisotropic": {
                "series_instance_uid": oblique_series_uid,
                "series_number": 2,
                "directory": "synthetic-ct-oblique/",
                "files": ["OBL-0001.dcm"],
                "sop_instance_uid": oblique_sop_uid,
                "image_position_patient": [float(v) for v in d_obl.ImagePositionPatient],
                "image_orientation_patient": [float(v) for v in d_obl.ImageOrientationPatient],
                "pixel_spacing": [float(v) for v in d_obl.PixelSpacing],
            },
        },
        "image": {
            "rows": ROWS,
            "columns": COLS,
            "bits_allocated": 16,
            "pixel_representation": 0,
            "photometric_interpretation": "MONOCHROME2",
            "modality": "CT",
            "transfer_syntax_uid": "1.2.840.10008.1.2",
            "transfer_syntax": "Implicit VR Little Endian (uncompressed)",
            "sop_class_uid": "1.2.840.10008.5.1.4.1.1.2",
            "pixel_spacing_mm": PIXEL_SPACING,
            "image_orientation_patient": IOP,
            "slice_thickness_mm": SLICE_THICKNESS,
            "rescale_slope": RESCALE_SLOPE,
            "rescale_intercept": RESCALE_INTERCEPT,
            "window_center": 40,
            "window_width": 400,
        },
        "slices_z_mm": Z_POSITIONS,
        "expected_stack_order_by_geometry": [f"IM-{i + 1:04d}.dcm" for i in range(5)],
        "pixel_values": {
            "background_stored": BACKGROUND_STORED,
            "background_hu": BACKGROUND_STORED * RESCALE_SLOPE + RESCALE_INTERCEPT,
            "marker_stored": MARKER_STORED,
            "marker_hu": MARKER_STORED * RESCALE_SLOPE + RESCALE_INTERCEPT,
            "marker_radius_px": MARKER_RADIUS_PX,
        },
        "markers_middle_slice_index_2": {
            name: {"row": r, "col": c, "centroid_row": float(r), "centroid_col": float(c)}
            for name, (r, c) in MARKERS.items()
        },
        "expected_distance_AB_mm": EXPECTED_DISTANCE_AB_MM,
        "expected_angle_at_A_deg": EXPECTED_ANGLE_AT_A_DEG,
        "oblique_markers": {
            name: {"row": r, "col": c, "centroid_row": float(r), "centroid_col": float(c)}
            for name, (r, c) in OBLIQUE_MARKERS.items()
        },
        "expected_oblique_distance_DE_mm": EXPECTED_OBLIQUE_DISTANCE_MM,
        "tolerances": {
            "distance_mm": "max(0.5 mm, 1% of expected)",
            "angle_deg": 0.5,
            "ww_wl_mapping": "exact for uncompressed data (rescale slope/intercept)",
            "roi_hu": "exact",
            "roi_pixel_count": "exact",
        },
        "geometry_formula": "P(r,c) = S + c*colSpacing*X + r*rowSpacing*Y (zero-based, pixel-centre)",
    }
    # Sanity: UIDs in JSON must match files on disk (they were read back above).
    assert gt["series"]["main"]["sop_instance_uids"] == [
        s["sop_instance_uid"] for s in read_back
    ]
    # New series (Milestone B): generated / read back above, merged here so a
    # fresh run also produces them in the same ground-truth.json.
    gt["roi_phantom"] = generate_roi_phantom()
    gt["isolation"] = generate_isolation_studies()
    GT_PATH.write_text(json.dumps(gt, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {GT_PATH}")
    print(f"Study UID:  {study_uid}")
    print(f"Series UID: {series_uid}")
    print(f"Oblique Series UID: {oblique_series_uid}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
