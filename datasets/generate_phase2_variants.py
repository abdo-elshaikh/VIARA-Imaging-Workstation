#!/usr/bin/env python3
"""Generate phase-2 remediation datasets (2026-12-01).

AUD-07 rescale matrix, AUD-10 transfer-syntax probes, AUD-09
multiframe witness. All derived from the existing synthetic ROI
phantom (datasets/synthetic-roi-phantom/ROI-0001.dcm) so the pixel
geometry (256x256, block rows/cols 96..159, disk centre (64,64)
r=20) and the ROI drag coordinates of milestone-c-check.mjs apply
unchanged; only the rescale / encoding changes.

  datasets/synthetic-rescale-matrix/RS-*.dcm
      Same stored pixels as the ROI phantom, four (slope, intercept)
      pairs. Expected HU (stored * slope + intercept):
        base   slope 1,   int -1024: block 100,  disk 50,  bg -1024
        RS-S2  slope 2,   int -1024: block 1224, disk 1124, bg -1024
        RS-S05 slope 0.5, int 0:     block 562,  disk 537, bg 0
        RS-I100 slope 1,  int -100:  block 1024, disk 974, bg -100
        RS-S2I0 slope 2,  int 0:     block 2248, disk 2148, bg 0
      A double-rescale defect (applying rescale to already-HU pixels)
      or a missed rescale shows up immediately: e.g. on RS-S2 the
      block reads 1224 HU correct, 1424 HU if rescale is applied
      twice (1224*2-1024), 1124 HU if it is skipped (stored value).
  datasets/synthetic-compressed/JPEG-0001.dcm
      64x64 8-bit gradient, JPEG Baseline (1.2.840.10008.1.2.4.50),
      encapsulated PixelData. No ground-truth HU (lossy) — the check
      records whether the main viewport path decodes it or refuses it
      with an explicit error; either outcome is evidence, a blank
      viewport is a failure.
  datasets/synthetic-compressed/UNKNOWN-TS-0001.dcm
      Same JPEG bytes, TransferSyntaxUID rewritten to the unassigned
      1.2.840.10008.1.2.4.99. The viewer must refuse it with an
      explicit error, never a blank viewport.
  datasets/synthetic-multiframe/MF-0001.dcm
      3 frames (NumberOfFrames=3), each 64x64 with a distinct uniform
      value (frames read 100 / 150 / 200 HU). Witness for AUD-09:
      multiframe is now FULLY supported (product completion) — the
      viewer imports all 3 frames as 3 images with frame navigation;
      the phase-2 check asserts Slice 1 / 3 on import and Slice 3 / 3
      after navigating to frame 3. (Pre-completion the viewer imported
      it as ONE image, first frame only, with a visible note — that
      limitation is retired.)

Idempotent: existing files are never rewritten (UIDs stay stable).
Run: python3 datasets/generate_phase2_variants.py
"""
from __future__ import annotations

import io
import json
import sys
from pathlib import Path

import numpy as np
import pydicom
from pydicom.dataset import Dataset, FileDataset, FileMetaDataset
from pydicom.encaps import encapsulate
from pydicom.uid import (
    ExplicitVRLittleEndian,
    JPEGBaseline8Bit,
    SecondaryCaptureImageStorage,
    generate_uid,
)

BASE = Path(__file__).resolve().parent
ROI_FILE = BASE / "synthetic-roi-phantom" / "ROI-0001.dcm"

# Stored pixel values in the ROI phantom (slope 1, intercept -1024).
BLOCK_STORED = 1124
DISK_STORED = 1074
BG_STORED = 0

MATRIX_DIR = BASE / "synthetic-rescale-matrix"
COMPRESSED_DIR = BASE / "synthetic-compressed"
MULTIFRAME_DIR = BASE / "synthetic-multiframe"
GT_PATH = BASE / "synthetic-rescale-matrix" / "ground-truth.json"

# (label, slope, intercept)
RESCALE_VARIANTS = [
    ("RS-S2", 2, -1024),
    ("RS-S05", 0.5, 0),
    ("RS-I100", 1, -100),
    ("RS-S2I0", 2, 0),
]


def _hu(stored: int, slope: float, intercept: float) -> float:
    return stored * slope + intercept


def generate_rescale_matrix() -> dict:
    MATRIX_DIR.mkdir(parents=True, exist_ok=True)
    entries = {}
    for label, slope, intercept in RESCALE_VARIANTS:
        path = MATRIX_DIR / f"{label}.dcm"
        if not path.exists():
            ds = pydicom.dcmread(str(ROI_FILE))
            ds.RescaleSlope = slope
            ds.RescaleIntercept = intercept
            ds.StudyInstanceUID = generate_uid()
            ds.SeriesInstanceUID = generate_uid()
            ds.SOPInstanceUID = generate_uid()
            ds.SeriesDescription = f"VIARA rescale-matrix {label} (slope {slope}, intercept {intercept})"
            ds.save_as(str(path), enforce_file_format=True)
            print(f"wrote {path}")
        entries[label] = {
            "file": f"synthetic-rescale-matrix/{label}.dcm",
            "rescale_slope": slope,
            "rescale_intercept": intercept,
            "expected_hu": {
                "block": _hu(BLOCK_STORED, slope, intercept),
                "disk": _hu(DISK_STORED, slope, intercept),
                "background": _hu(BG_STORED, slope, intercept),
            },
            "block": {"row_start": 96, "row_end": 159, "col_start": 96, "col_end": 159},
            "disk": {"centre_row": 64, "centre_col": 64, "radius_px": 20},
        }
    return entries


def _jpeg_bytes(arr: np.ndarray) -> bytes:
    from PIL import Image

    buf = io.BytesIO()
    Image.fromarray(arr.astype(np.uint8), mode="L").save(buf, format="JPEG", quality=95)
    return buf.getvalue()


def _compressed_dataset(
    *, study_uid: str, series_uid: str, sop_uid: str, ts_uid: str, jpeg: bytes,
) -> FileDataset:
    file_meta = FileMetaDataset()
    file_meta.MediaStorageSOPClassUID = SecondaryCaptureImageStorage
    file_meta.MediaStorageSOPInstanceUID = sop_uid
    file_meta.TransferSyntaxUID = ts_uid
    file_meta.ImplementationClassUID = generate_uid()
    ds = FileDataset(None, {}, file_meta=file_meta, preamble=b"\0" * 128)
    ds.SOPClassUID = SecondaryCaptureImageStorage
    ds.SOPInstanceUID = sop_uid
    ds.StudyInstanceUID = study_uid
    ds.SeriesInstanceUID = series_uid
    ds.Modality = "OT"
    ds.PatientName = "Phantom^JPEG"
    ds.PatientID = "VIARA-JPEG-001"
    ds.StudyID = "VIARA-JPEG"
    ds.SeriesNumber = 1
    ds.InstanceNumber = 1
    ds.ImagePositionPatient = [0.0, 0.0, 0.0]
    ds.ImageOrientationPatient = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0]
    ds.PixelSpacing = [0.5, 0.5]
    ds.SamplesPerPixel = 1
    ds.PhotometricInterpretation = "MONOCHROME2"
    ds.Rows = 64
    ds.Columns = 64
    ds.BitsAllocated = 8
    ds.BitsStored = 8
    ds.HighBit = 7
    ds.PixelRepresentation = 0
    # 8-bit JPEG stores 0..255. RescaleIntercept 0 (not -1024) and a
    # matching window (WC 127 / WW 255) so the gradient spans the full
    # display range: a decoded image is visibly non-uniform, while a
    # silent blank viewport is uniform black. With intercept -1024
    # every pixel would map below the window and decode success would
    # be indistinguishable from a blank viewport.
    ds.RescaleSlope = 1
    ds.RescaleIntercept = 0
    ds.RescaleType = "HU"
    ds.WindowCenter = 127
    ds.WindowWidth = 255
    ds.NumberOfFrames = 1
    ds.is_little_endian = True
    ds.is_implicit_VR = False
    ds.PixelData = encapsulate([jpeg])
    return ds


def generate_compressed() -> None:
    COMPRESSED_DIR.mkdir(parents=True, exist_ok=True)
    rows, cols = np.mgrid[0:64, 0:64]
    gradient = ((rows * 2 + cols * 2) % 256).astype(np.uint8)
    jpeg = _jpeg_bytes(gradient)
    jpeg_path = COMPRESSED_DIR / "JPEG-0001.dcm"
    if not jpeg_path.exists():
        ds = _compressed_dataset(
            study_uid=generate_uid(),
            series_uid=generate_uid(),
            sop_uid=generate_uid(),
            ts_uid=JPEGBaseline8Bit,
            jpeg=jpeg,
        )
        ds.SeriesDescription = "VIARA JPEG Baseline probe (AUD-10)"
        ds.save_as(str(jpeg_path), enforce_file_format=True)
        print(f"wrote {jpeg_path} ({len(jpeg)} JPEG bytes)")
    unknown_path = COMPRESSED_DIR / "UNKNOWN-TS-0001.dcm"
    if not unknown_path.exists():
        ds = _compressed_dataset(
            study_uid=generate_uid(),
            series_uid=generate_uid(),
            sop_uid=generate_uid(),
            ts_uid=JPEGBaseline8Bit,
            jpeg=jpeg,
        )
        ds.SeriesDescription = "VIARA unknown transfer syntax probe (AUD-10)"
        tmp = str(unknown_path) + ".tmp"
        ds.save_as(tmp, enforce_file_format=True)
        # pydicom refuses to write an unregistered TransferSyntaxUID,
        # so patch the UID bytes in the written file instead. Both
        # UIDs are 20 chars, so offsets/lengths are unchanged and the
        # file stays valid DICOM with an unassigned transfer syntax.
        raw = Path(tmp).read_bytes()
        patched = raw.replace(
            b"1.2.840.10008.1.2.4.50", b"1.2.840.10008.1.2.4.99", 1
        )
        assert patched != raw, "TransferSyntaxUID bytes not found to patch"
        unknown_path.write_bytes(patched)
        Path(tmp).unlink()
        print(f"wrote {unknown_path} (TS patched to 1.2.840.10008.1.2.4.99)")


def generate_multiframe() -> None:
    MULTIFRAME_DIR.mkdir(parents=True, exist_ok=True)
    path = MULTIFRAME_DIR / "MF-0001.dcm"
    if path.exists():
        return
    ds = pydicom.dcmread(str(ROI_FILE))
    frames = []
    for stored in (1124, 1174, 1224):  # HU 100 / 150 / 200 at slope 1, int -1024
        frames.append(np.full((64, 64), stored, dtype=np.uint16))
    stack = np.stack(frames)
    ds.Rows = 64
    ds.Columns = 64
    ds.NumberOfFrames = 3
    ds.PixelData = stack.astype("<u2").tobytes()
    ds.StudyInstanceUID = generate_uid()
    ds.SeriesInstanceUID = generate_uid()
    ds.SOPInstanceUID = generate_uid()
    ds.SeriesDescription = "VIARA multiframe witness, 3 frames (AUD-09)"
    ds.save_as(str(path), enforce_file_format=True)
    print(f"wrote {path}")


def main() -> int:
    if not ROI_FILE.exists():
        print(f"ROI phantom missing: {ROI_FILE} — run datasets/generate_synthetic.py first", file=sys.stderr)
        return 1
    entries = generate_rescale_matrix()
    generate_compressed()
    generate_multiframe()
    gt = {
        "base": {
            "file": "synthetic-roi-phantom/ROI-0001.dcm",
            "rescale_slope": 1,
            "rescale_intercept": -1024,
            "expected_hu": {"block": 100, "disk": 50, "background": -1024},
        },
        "variants": entries,
    }
    GT_PATH.write_text(json.dumps(gt, indent=2))
    print(f"wrote {GT_PATH}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
