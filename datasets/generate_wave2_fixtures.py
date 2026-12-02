#!/usr/bin/env python3
"""Generate the Wave 2 remediation fixtures (A2-03 / A2-04 / A2-05 / A3-11).

datasets/synthetic-wave2/
  W2-DEFLATED.dcm            Deflated transfer syntax 1.2.840.10008.1.2.1.99
                             (valid DICOM, not decodable by this viewer —
                             A2-03: the refusal must name the transfer
                             syntax, never "not a readable DICOM file").
  W2-LUTS-IDENTITY.dcm       Identity Modality LUT + identity VOI LUT,
                             NO RWVM (A2-04: no LUT warning at all).
  W2-LUTS-NONIDENTITY.dcm    Non-identity Modality LUT (x -> 2x) +
                             non-identity VOI LUT (x -> x + 10) +
                             Real World Value Mapping present (A2-04:
                             each ignored sequence must be warned
                             about by name).
  W2-ENHANCED-FG.dcm        Enhanced CT, 2 frames, geometry ONLY in
                             Shared / Per-Frame Functional Groups —
                             no top-level IPP / IOP / PixelSpacing
                             (A2-05: geometrySource must be
                             'functional-groups').
  W2-ENHANCED-FG-NOGEOM.dcm Enhanced CT with functional-group sequences
                             present but no usable geometry inside
                             (A2-05: explicit functional-groups warning,
                             not a silent "uncalibrated").

datasets/synthetic-comparison/negsync/
  CMP-NEGSYNC-0001..0003.dcm  Negative-sync prior for A3-11: SAME
                             patient as the comparison set
                             (VIARA-CMP-001) but a DIFFERENT Frame of
                             Reference UID, a DIFFERENT IOP
                             (row [0,1,0], col [0,0,1]) and a
                             different Study UID, so linked scrolling
                             must be refused (syncEligibility).

Ground truth is merged into ground-truth.json under the keys
"wave2" and "comparison-negsync" (UIDs read back from the files,
never invented). Idempotent: existing files are NEVER rewritten,
so UIDs are stable.

Usage:
    datasets/.venv/bin/python datasets/generate_wave2_fixtures.py
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pydicom
from pydicom.dataset import Dataset, FileDataset, FileMetaDataset
from pydicom.uid import (
    DeflatedExplicitVRLittleEndian,
    ExplicitVRLittleEndian,
    ImplicitVRLittleEndian,
    generate_uid,
)

BASE = Path(__file__).resolve().parent
GT_PATH = BASE / "ground-truth.json"
W2_DIR = BASE / "synthetic-wave2"
NEGSYNC_DIR = BASE / "synthetic-comparison" / "negsync"

ROWS = COLS = 64
ENHANCED_SOP_CLASS = "1.2.840.10008.5.1.4.1.1.2.1"  # Enhanced CT Image Storage
CT_SOP_CLASS = "1.2.840.10008.5.1.4.1.1.2"  # CT Image Storage
DEFLATED_TS = "1.2.840.10008.1.2.1.99"


def _pattern16() -> np.ndarray:
    """64x64, left half stored 1000, right half stored 3000."""
    a = np.zeros((ROWS, COLS), dtype=np.uint16)
    a[:, :32] = 1000
    a[:, 32:] = 3000
    return a


def _base_ds(
    *,
    sop_class: str,
    sop_uid: str,
    study_uid: str,
    series_uid: str,
    patient_id: str = "VIARA-W2-001",
    patient_name: str = "W2^Fixture",
    study_date: str = "20260101",
    instance_number: int = 1,
    rows: int = ROWS,
    cols: int = COLS,
    with_top_level_geometry: bool = True,
) -> FileDataset:
    file_meta = FileMetaDataset()
    file_meta.MediaStorageSOPClassUID = sop_class
    file_meta.MediaStorageSOPInstanceUID = sop_uid
    file_meta.TransferSyntaxUID = ImplicitVRLittleEndian
    file_meta.ImplementationClassUID = generate_uid()
    file_meta.ImplementationVersionName = "VIARA-PH1"

    ds = FileDataset(None, {}, file_meta=file_meta, preamble=b"\x00" * 128)
    ds.SOPClassUID = sop_class
    ds.SOPInstanceUID = sop_uid
    ds.StudyInstanceUID = study_uid
    ds.SeriesInstanceUID = series_uid
    ds.Modality = "CT"
    ds.PatientID = patient_id
    ds.PatientName = patient_name
    ds.StudyDate = study_date
    ds.SeriesNumber = 1
    ds.InstanceNumber = instance_number
    ds.Rows = rows
    ds.Columns = cols
    ds.BitsAllocated = 16
    ds.BitsStored = 16
    ds.HighBit = 15
    ds.PixelRepresentation = 0
    ds.SamplesPerPixel = 1
    ds.PhotometricInterpretation = "MONOCHROME2"
    if with_top_level_geometry:
        ds.PixelSpacing = [1.0, 1.0]
        ds.ImagePositionPatient = [0.0, 0.0, 0.0]
        ds.ImageOrientationPatient = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0]
    ds.RescaleSlope = 1
    ds.RescaleIntercept = 0
    ds.WindowCenter = 40
    ds.WindowWidth = 400
    ds.is_little_endian = True
    ds.is_implicit_VR = True
    return ds


def _save(ds: FileDataset, path: Path, ts_uid: str = ImplicitVRLittleEndian) -> None:
    ds.file_meta.TransferSyntaxUID = ts_uid
    ds.is_little_endian = True
    ds.is_implicit_VR = ts_uid == ImplicitVRLittleEndian
    ds.save_as(str(path), enforce_file_format=True)
    print(f"wrote {path}")


def _lut_item(descriptor: list[int], data: np.ndarray) -> Dataset:
    item = Dataset()
    item.LUTDescriptor = descriptor
    item.add_new(0x00283006, "OW", data.astype("<u2").tobytes())
    return item


def _gen_deflated() -> dict:
    path = W2_DIR / "W2-DEFLATED.dcm"
    if not path.exists():
        ds = _base_ds(
            sop_class=CT_SOP_CLASS,
            sop_uid=generate_uid(),
            study_uid=generate_uid(),
            series_uid=generate_uid(),
        )
        ds.PixelData = _pattern16().tobytes()
        # Deflated Explicit VR LE: the dataset is written deflated by
        # pydicom when the transfer syntax is set before save_as.
        _save(ds, path, ts_uid=DeflatedExplicitVRLittleEndian)
    h = pydicom.dcmread(str(path), stop_before_pixels=True)
    return {
        "file": "synthetic-wave2/W2-DEFLATED.dcm",
        "transfer_syntax_uid": str(h.file_meta.TransferSyntaxUID),
        "expect": "refused at import; message must name Deflated transfer syntax 1.2.840.10008.1.2.1.99, never 'not a readable DICOM file'",
    }


def _gen_luts_identity() -> dict:
    path = W2_DIR / "W2-LUTS-IDENTITY.dcm"
    if not path.exists():
        ds = _base_ds(
            sop_class=CT_SOP_CLASS,
            sop_uid=generate_uid(),
            study_uid=generate_uid(),
            series_uid=generate_uid(),
        )
        ds.PixelData = _pattern16().tobytes()
        # Identity Modality LUT: 65536 entries, LUTData[i] == i.
        ds.ModalityLUTSequence = [
            _lut_item([0, 0, 16], np.arange(65536, dtype=np.uint16))
        ]
        # Identity VOI LUT: 256 entries, LUTData[i] == i.
        ds.VOILUTSequence = [
            _lut_item([256, 0, 16], np.arange(256, dtype=np.uint16))
        ]
        # Deliberately NO Real World Value Mapping Sequence here.
        _save(ds, path)
    h = pydicom.dcmread(str(path), stop_before_pixels=True)
    return {
        "file": "synthetic-wave2/W2-LUTS-IDENTITY.dcm",
        "expect": "imports cleanly; NO LUT warning (both LUTs are identity, no RWVM)",
        "modality_lut_descriptor": [int(v) for v in h.ModalityLUTSequence[0].LUTDescriptor],
        "voi_lut_descriptor": [int(v) for v in h.VOILUTSequence[0].LUTDescriptor],
        "rwvm_present": (0x0040, 0x9096) in h,
    }


def _gen_luts_nonidentity() -> dict:
    path = W2_DIR / "W2-LUTS-NONIDENTITY.dcm"
    if not path.exists():
        ds = _base_ds(
            sop_class=CT_SOP_CLASS,
            sop_uid=generate_uid(),
            study_uid=generate_uid(),
            series_uid=generate_uid(),
        )
        ds.PixelData = _pattern16().tobytes()
        # Non-identity Modality LUT: LUTData[i] == 2*i (mod 65536).
        ds.ModalityLUTSequence = [
            _lut_item(
                [0, 0, 16],
                (np.arange(65536, dtype=np.uint32) * 2 % 65536).astype(np.uint16),
            )
        ]
        # Non-identity VOI LUT: LUTData[i] == i + 10.
        ds.VOILUTSequence = [
            _lut_item([256, 0, 16], np.arange(256, dtype=np.uint16) + 10)
        ]
        # Real World Value Mapping present (slope/intercept/label).
        # D-01 (2026-12-02): the sequence tag is (0040,9096); the slope /
        # intercept are (0040,9225)/(0040,9224) FD; (0040,9210) is LUTLabel
        # INSIDE the item. The generator previously wrote the sequence at
        # 0x00409210 with non-existent 0x00409245/46/47 tags — the same
        # error as the parser, which made the old test circular.
        rwv = Dataset()
        rwv.add_new(0x00409225, "FD", 1.0)  # Real World Value Slope
        rwv.add_new(0x00409224, "FD", 0.0)  # Real World Value Intercept
        rwv.add_new(0x00409210, "SH", "HU")  # LUT Label (inside the item)
        rwv.add_new(0x00409216, "US", 0)  # Real World Value First Value Mapped
        rwv.add_new(0x00409211, "US", 65535)  # Real World Value Last Value Mapped
        ds.add_new(0x00409096, "SQ", [rwv])
        _save(ds, path)
    h = pydicom.dcmread(str(path), stop_before_pixels=True)
    return {
        "file": "synthetic-wave2/W2-LUTS-NONIDENTITY.dcm",
        "expect": "imports with explicit warnings naming Modality LUT Sequence (0028,3000), VOI LUT Sequence (0028,3010) and Real World Value Mapping Sequence (0040,9096)",
        "rwvm_present": (0x0040, 0x9096) in h,
    }


def _plane_position(ipp: list[float]) -> Dataset:
    seq = Dataset()
    seq.ImagePositionPatient = [float(v) for v in ipp]
    return seq


def _plane_orientation(iop: list[float]) -> Dataset:
    seq = Dataset()
    seq.ImageOrientationPatient = [float(v) for v in iop]
    return seq


def _pixel_measures(spacing: list[float], thickness: float) -> Dataset:
    seq = Dataset()
    seq.PixelSpacing = [float(v) for v in spacing]
    seq.SliceThickness = float(thickness)
    return seq


def _gen_enhanced_fg() -> dict:
    """Enhanced CT, 2 frames, geometry ONLY in functional groups."""
    path = W2_DIR / "W2-ENHANCED-FG.dcm"
    iop = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0]
    ipps = [[-32.0, -32.0, -1.0], [-32.0, -32.0, 0.0]]
    if not path.exists():
        ds = _base_ds(
            sop_class=ENHANCED_SOP_CLASS,
            sop_uid=generate_uid(),
            study_uid=generate_uid(),
            series_uid=generate_uid(),
            with_top_level_geometry=False,
        )
        ds.NumberOfFrames = 2
        # Shared Functional Groups: orientation + pixel measures
        # (shared by both frames); plane position lives per-frame.
        shared = Dataset()
        shared.PlaneOrientationSequence = [_plane_orientation(iop)]
        shared.PixelMeasuresSequence = [_pixel_measures([1.0, 1.0], 1.0)]
        ds.SharedFunctionalGroupsSequence = [shared]
        # Per-Frame Functional Groups: one item per frame.
        per_frame = []
        for ipp in ipps:
            item = Dataset()
            item.PlanePositionSequence = [_plane_position(ipp)]
            per_frame.append(item)
        ds.PerFrameFunctionalGroupsSequence = per_frame
        frames = np.stack([_pattern16(), _pattern16()])
        ds.PixelData = frames.tobytes()
        _save(ds, path)
    h = pydicom.dcmread(str(path), stop_before_pixels=True)
    return {
        "file": "synthetic-wave2/W2-ENHANCED-FG.dcm",
        "sop_class_uid": ENHANCED_SOP_CLASS,
        "number_of_frames": int(h.NumberOfFrames),
        "image_orientation_patient": iop,
        "image_position_patient_per_frame": ipps,
        "pixel_spacing_mm": [1.0, 1.0],
        "top_level_geometry_present": (0x0020, 0x0032) in h,
        "expect": "imports calibrated; geometrySource == 'functional-groups'; no generic missing-geometry warning",
    }


def _gen_enhanced_fg_nogeom() -> dict:
    """Enhanced CT with functional groups present but unusable."""
    path = W2_DIR / "W2-ENHANCED-FG-NOGEOM.dcm"
    if not path.exists():
        ds = _base_ds(
            sop_class=ENHANCED_SOP_CLASS,
            sop_uid=generate_uid(),
            study_uid=generate_uid(),
            series_uid=generate_uid(),
            with_top_level_geometry=False,
        )
        ds.NumberOfFrames = 1
        # Shared group exists but carries NO plane position,
        # NO plane orientation and NO pixel measures.
        ds.SharedFunctionalGroupsSequence = [Dataset()]
        ds.PerFrameFunctionalGroupsSequence = [Dataset()]
        ds.PixelData = _pattern16().tobytes()
        _save(ds, path)
    h = pydicom.dcmread(str(path), stop_before_pixels=True)
    return {
        "file": "synthetic-wave2/W2-ENHANCED-FG-NOGEOM.dcm",
        "sop_class_uid": ENHANCED_SOP_CLASS,
        "functional_groups_present": (0x5200, 0x9229) in h,
        "expect": "imports uncalibrated with an explicit warning naming the functional groups (geometry could not be read from them)",
    }


def _gen_negsync() -> dict:
    """Negative-sync prior: same patient, different FoR + IOP."""
    NEGSYNC_DIR.mkdir(parents=True, exist_ok=True)
    files = [f"CMP-NEGSYNC-{i + 1:04d}.dcm" for i in range(3)]
    paths = [NEGSYNC_DIR / f for f in files]
    # Different IOP from current/prior: row [0,1,0], col [0,0,1],
    # so the slice normal is row x col = [1,0,0] and slices step
    # along x. Same patient VIARA-CMP-001, different FoR, different
    # Study UID, earlier StudyDate.
    iop = [0.0, 1.0, 0.0, 0.0, 0.0, 1.0]
    ipps = [[-1.0, -32.0, -32.0], [0.0, -32.0, -32.0], [1.0, -32.0, -32.0]]
    if not all(p.exists() for p in paths):
        study_uid = generate_uid()
        series_uid = generate_uid()
        for_uid = generate_uid()
        for idx, ipp in enumerate(ipps):
            file_meta = FileMetaDataset()
            sop_uid = generate_uid()
            file_meta.MediaStorageSOPClassUID = CT_SOP_CLASS
            file_meta.MediaStorageSOPInstanceUID = sop_uid
            file_meta.TransferSyntaxUID = ImplicitVRLittleEndian
            file_meta.ImplementationClassUID = generate_uid()
            file_meta.ImplementationVersionName = "VIARA-PH1"
            ds = FileDataset(None, {}, file_meta=file_meta, preamble=b"\x00" * 128)
            ds.SOPClassUID = CT_SOP_CLASS
            ds.SOPInstanceUID = sop_uid
            ds.StudyInstanceUID = study_uid
            ds.SeriesInstanceUID = series_uid
            ds.FrameOfReferenceUID = for_uid
            ds.Modality = "CT"
            ds.PatientID = "VIARA-CMP-001"
            ds.PatientName = "Phantom^Comparison"
            ds.StudyID = "VIARA-CMP"
            ds.StudyDate = "20251101"
            ds.SeriesNumber = 1
            ds.InstanceNumber = idx + 1
            ds.SeriesDescription = "Negative-sync prior - CT chest"
            ds.ImageType = ["ORIGINAL", "PRIMARY", "AXIAL"]
            ds.Rows = ROWS
            ds.Columns = COLS
            ds.BitsAllocated = 16
            ds.BitsStored = 16
            ds.HighBit = 15
            ds.PixelRepresentation = 0
            ds.SamplesPerPixel = 1
            ds.PhotometricInterpretation = "MONOCHROME2"
            ds.PixelSpacing = [1.0, 1.0]
            ds.ImageOrientationPatient = [float(v) for v in iop]
            ds.ImagePositionPatient = [float(v) for v in ipp]
            ds.SliceThickness = 1.0
            ds.SliceLocation = float(ipp[0])
            ds.RescaleSlope = 1
            ds.RescaleIntercept = -1024
            ds.RescaleType = "HU"
            ds.WindowCenter = 40
            ds.WindowWidth = 400
            ds.KVP = 120
            ds.is_little_endian = True
            ds.is_implicit_VR = True
            arr = np.full((ROWS, COLS), 0, dtype=np.uint16)
            arr[28:36, 28:36] = 1124
            ds.PixelData = arr.astype("<u2").tobytes()
            ds.save_as(str(paths[idx]), enforce_file_format=True)
            print(f"wrote {paths[idx]}  x={ipp[0]:+.0f} mm")
    headers = [pydicom.dcmread(str(p), stop_before_pixels=True) for p in paths]
    return {
        "patient_id": "VIARA-CMP-001",
        "study_instance_uid": str(headers[0].StudyInstanceUID),
        "series_instance_uid": str(headers[0].SeriesInstanceUID),
        "frame_of_reference_uid": str(headers[0].FrameOfReferenceUID),
        "study_date": "20251101",
        "directory": "synthetic-comparison/negsync/",
        "files": files,
        "rows": ROWS,
        "columns": COLS,
        "slices": 3,
        "pixel_spacing_mm": [1.0, 1.0],
        "image_orientation_patient": iop,
        "slice_positions_mm": [float(p[0]) for p in ipps],
        "expect": "same patient as synthetic-comparison/current, but linked scrolling must be REFUSED (different FoR, different IOP)",
    }


def generate() -> tuple[dict, dict]:
    W2_DIR.mkdir(parents=True, exist_ok=True)
    wave2 = {
        "deflated": _gen_deflated(),
        "luts_identity": _gen_luts_identity(),
        "luts_nonidentity": _gen_luts_nonidentity(),
        "enhanced_fg": _gen_enhanced_fg(),
        "enhanced_fg_nogeom": _gen_enhanced_fg_nogeom(),
    }
    negsync = _gen_negsync()
    return wave2, negsync


def main() -> int:
    gt = json.loads(GT_PATH.read_text(encoding="utf-8")) if GT_PATH.exists() else {}
    wave2, negsync = generate()
    gt["wave2"] = wave2
    gt["comparison-negsync"] = negsync
    GT_PATH.write_text(json.dumps(gt, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {GT_PATH}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
