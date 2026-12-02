#!/usr/bin/env python3
"""
Generate independently verifiable DICOM qualification datasets for VIARA:
  1. Compressed Transfer Syntaxes (RLE, JPEG Baseline, JPEG Lossless 4.70, JPEG-LS, JPEG 2000)
  2. Signed 16-bit CT with PixelPaddingValue = -2000
  3. Enhanced MR Multiframe (4 frames with PerFrameFunctionalGroupsSequence)
  4. US Cine Multiframe (6 frames with FrameTime=100ms / CineRate=10fps)
  5. Qualified Comparison Pair (IssuerOfPatientID='VIARA-HOSP-A') + Cross-Issuer negative
  6. Real DICOMDIR directory with 3 referenced CT slices
  7. Curved-vessel 3D phantom (helical bright lumen for CPR & centerline validation)
"""
from __future__ import annotations

import json
import os
from pathlib import Path
import numpy as np
import pydicom
from pydicom.dataset import Dataset, FileDataset, FileMetaDataset
from pydicom.encaps import encapsulate
from pydicom.sequence import Sequence
from pydicom.uid import (
    ExplicitVRLittleEndian,
    ImplicitVRLittleEndian,
    RLELossless,
    JPEGBaseline8Bit,
    JPEGLosslessSV1,
    JPEGLSLossless,
    JPEG2000Lossless,
    generate_uid,
)

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "synthetic-qualified-suite"
OUT.mkdir(parents=True, exist_ok=True)


def _base_meta(sop_class: str, sop_uid: str, ts_uid: str) -> FileMetaDataset:
    fm = FileMetaDataset()
    fm.MediaStorageSOPClassUID = sop_class
    fm.MediaStorageSOPInstanceUID = sop_uid
    fm.TransferSyntaxUID = ts_uid
    fm.ImplementationClassUID = generate_uid()
    fm.ImplementationVersionName = "VIARA-QUAL-1"
    return fm


def _make_ct_block(rows=64, cols=64, dtype=np.uint16, bg=0, fg=1200) -> np.ndarray:
    arr = np.full((rows, cols), bg, dtype=dtype)
    arr[16:48, 16:48] = fg
    return arr


def _write_ct_ds(
    path: Path,
    arr: np.ndarray,
    ts_uid: str,
    *,
    sop_class: str = "1.2.840.10008.5.1.4.1.1.2",
    patient_id: str = "VIARA-QUAL-001",
    issuer: str | None = "VIARA-HOSP-A",
    study_uid: str | None = None,
    series_uid: str | None = None,
    sop_uid: str | None = None,
    modality: str = "CT",
    pixel_rep: int = 0,
    bits_alloc: int = 16,
    bits_stored: int = 16,
    slope: float = 1.0,
    intercept: float = -1024.0,
    padding: int | None = None,
    ipp: list[float] | None = None,
    for_uid: str | None = None,
    study_date: str = "20260201",
) -> Path:
    sop_uid = sop_uid or generate_uid()
    study_uid = study_uid or generate_uid()
    series_uid = series_uid or generate_uid()
    fm = _base_meta(sop_class, sop_uid, ExplicitVRLittleEndian)
    ds = FileDataset(None, {}, file_meta=fm, preamble=b"\x00" * 128)
    ds.SOPClassUID = sop_class
    ds.SOPInstanceUID = sop_uid
    ds.StudyInstanceUID = study_uid
    ds.SeriesInstanceUID = series_uid
    if for_uid:
        ds.FrameOfReferenceUID = for_uid
    ds.Modality = modality
    ds.PatientID = patient_id
    if issuer:
        ds.IssuerOfPatientID = issuer
    ds.PatientName = "Qual^Fixture"
    ds.StudyDate = study_date
    ds.SeriesNumber = 1
    ds.InstanceNumber = 1
    ds.Rows, ds.Columns = arr.shape[:2]
    ds.SamplesPerPixel = 1
    ds.PhotometricInterpretation = "MONOCHROME2"
    ds.BitsAllocated = bits_alloc
    ds.BitsStored = bits_stored
    ds.HighBit = bits_stored - 1
    ds.PixelRepresentation = pixel_rep
    ds.PixelSpacing = [1.0, 1.0]
    ds.ImagePositionPatient = ipp or [0.0, 0.0, 0.0]
    ds.ImageOrientationPatient = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0]
    ds.RescaleSlope = slope
    ds.RescaleIntercept = intercept
    ds.WindowCenter = 40
    ds.WindowWidth = 400
    if padding is not None:
        ds.PixelPaddingValue = padding
    ds.is_little_endian = True
    ds.is_implicit_VR = False
    ds.PixelData = arr.tobytes()

    if ts_uid == JPEGBaseline8Bit:
        import io
        from PIL import Image
        buf = io.BytesIO()
        Image.fromarray(arr.astype(np.uint8)).save(buf, format="JPEG", quality=98)
        ds.file_meta.TransferSyntaxUID = JPEGBaseline8Bit
        ds.PixelData = encapsulate([buf.getvalue()])
    elif ts_uid == JPEGLosslessSV1:
        import tempfile, gdcm
        tmp_raw = path.with_suffix(".raw.dcm")
        ds.save_as(str(tmp_raw), enforce_file_format=True)
        reader = gdcm.ImageReader()
        reader.SetFileName(str(tmp_raw))
        reader.Read()
        change = gdcm.ImageChangeTransferSyntax()
        change.SetTransferSyntax(gdcm.TransferSyntax(gdcm.TransferSyntax.JPEGLosslessProcess14_1))
        change.SetInput(reader.GetImage())
        if not change.Change():
            tmp_raw.unlink(missing_ok=True)
            raise RuntimeError("GDCM JPEG Lossless SV1 conversion failed")
        writer = gdcm.ImageWriter()
        writer.SetFileName(str(path))
        writer.SetFile(reader.GetFile())
        writer.SetImage(change.GetOutput())
        writer.Write()
        del writer, change, reader
        tmp_raw.unlink(missing_ok=True)
        return path
    elif ts_uid != ExplicitVRLittleEndian and ts_uid != ImplicitVRLittleEndian:
        ds.compress(ts_uid)
    elif ts_uid == ImplicitVRLittleEndian:
        ds.file_meta.TransferSyntaxUID = ImplicitVRLittleEndian
        ds.is_implicit_VR = True

    ds.save_as(str(path), enforce_file_format=True)
    return path


def generate_compressed_suite() -> dict:
    cdir = OUT / "compressed"
    cdir.mkdir(exist_ok=True)
    results = {}
    arr16 = _make_ct_block(64, 64, np.uint16, bg=24, fg=1124)
    arr8 = _make_ct_block(64, 64, np.uint8, bg=20, fg=220)

    specs = [
        ("rle-lossless.dcm", RLELossless, arr16, 16, 16, 1.0, -1024.0),
        ("jpeg-baseline-8bit.dcm", JPEGBaseline8Bit, arr8, 8, 8, 1.0, 0.0),
        ("jpeg-lossless-sv1.dcm", JPEGLosslessSV1, arr16, 16, 16, 1.0, -1024.0),
        ("jpegls-lossless.dcm", JPEGLSLossless, arr16, 16, 16, 1.0, -1024.0),
        ("jpeg2000-lossless.dcm", JPEG2000Lossless, arr16, 16, 16, 1.0, -1024.0),
    ]
    for fname, ts_uid, arr, ba, bs, slope, intercept in specs:
        p = cdir / fname
        try:
            _write_ct_ds(p, arr, ts_uid, bits_alloc=ba, bits_stored=bs, slope=slope, intercept=intercept)
            rt = pydicom.dcmread(str(p))
            dec = rt.pixel_array
            results[fname] = {
                "ts_uid": str(ts_uid),
                "shape": list(dec.shape),
                "dtype": str(dec.dtype),
                "center_val": int(dec[32, 32]),
                "corner_val": int(dec[0, 0]),
                "status": "generated",
            }
        except Exception as exc:
            results[fname] = {"ts_uid": str(ts_uid), "status": "failed", "error": str(exc)}
    return results


def generate_signed_padding() -> dict:
    p = OUT / "signed-16bit-padding.dcm"
    arr = np.full((64, 64), -2000, dtype=np.int16)
    arr[8:56, 8:56] = -1000
    arr[20:44, 20:44] = 100
    _write_ct_ds(
        p, arr, ExplicitVRLittleEndian,
        pixel_rep=1, bits_alloc=16, bits_stored=16,
        slope=1.0, intercept=0.0, padding=-2000,
    )
    return {"file": str(p.relative_to(OUT)), "padding": -2000, "center_hu": 100, "ring_hu": -1000}


def generate_enhanced_mr() -> dict:
    p = OUT / "enhanced-mr-4frames.dcm"
    sop_class = "1.2.840.10008.5.1.4.1.1.4.1"
    sop_uid = generate_uid()
    fm = _base_meta(sop_class, sop_uid, ExplicitVRLittleEndian)
    ds = FileDataset(None, {}, file_meta=fm, preamble=b"\x00" * 128)
    ds.SOPClassUID = sop_class
    ds.SOPInstanceUID = sop_uid
    ds.StudyInstanceUID = generate_uid()
    ds.SeriesInstanceUID = generate_uid()
    ds.FrameOfReferenceUID = generate_uid()
    ds.Modality = "MR"
    ds.PatientID = "VIARA-EMR-001"
    ds.IssuerOfPatientID = "VIARA-HOSP-A"
    ds.PatientName = "Enhanced^MR"
    ds.StudyDate = "20260201"
    ds.Rows, ds.Columns = 64, 64
    ds.NumberOfFrames = 4
    ds.SamplesPerPixel = 1
    ds.PhotometricInterpretation = "MONOCHROME2"
    ds.BitsAllocated = 16
    ds.BitsStored = 16
    ds.HighBit = 15
    ds.PixelRepresentation = 0
    ds.FrameTime = 250.0
    ds.is_little_endian = True
    ds.is_implicit_VR = False

    shared = Dataset()
    po = Dataset()
    po.ImageOrientationPatient = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0]
    shared.PlaneOrientationSequence = Sequence([po])
    pm = Dataset()
    pm.PixelSpacing = [0.75, 0.75]
    pm.SliceThickness = 2.5
    shared.PixelMeasuresSequence = Sequence([pm])
    ds.SharedFunctionalGroupsSequence = Sequence([shared])

    per_frames = []
    frames = np.zeros((4, 64, 64), dtype=np.uint16)
    for k in range(4):
        frames[k, :, :] = 100
        frames[k, 20:44, 20:44] = 400 + k * 200
        pf = Dataset()
        pp = Dataset()
        pp.ImagePositionPatient = [0.0, 0.0, float(k) * 2.5]
        pf.PlanePositionSequence = Sequence([pp])
        fc = Dataset()
        fc.InStackPositionNumber = k + 1
        fc.TemporalPositionIndex = 1
        pf.FrameContentSequence = Sequence([fc])
        per_frames.append(pf)
    ds.PerFrameFunctionalGroupsSequence = Sequence(per_frames)
    ds.PixelData = frames.tobytes()
    ds.save_as(str(p), enforce_file_format=True)
    return {"file": str(p.relative_to(OUT)), "frames": 4, "z_positions": [0.0, 2.5, 5.0, 7.5]}


def generate_us_cine() -> dict:
    p = OUT / "us-cine-6frames.dcm"
    sop_class = "1.2.840.10008.5.1.4.1.1.3.1"
    sop_uid = generate_uid()
    fm = _base_meta(sop_class, sop_uid, ExplicitVRLittleEndian)
    ds = FileDataset(None, {}, file_meta=fm, preamble=b"\x00" * 128)
    ds.SOPClassUID = sop_class
    ds.SOPInstanceUID = sop_uid
    ds.StudyInstanceUID = generate_uid()
    ds.SeriesInstanceUID = generate_uid()
    ds.Modality = "US"
    ds.PatientID = "VIARA-US-001"
    ds.IssuerOfPatientID = "VIARA-HOSP-A"
    ds.PatientName = "Cine^Ultrasound"
    ds.StudyDate = "20260201"
    ds.Rows, ds.Columns = 64, 64
    ds.NumberOfFrames = 6
    ds.SamplesPerPixel = 1
    ds.PhotometricInterpretation = "MONOCHROME2"
    ds.BitsAllocated = 8
    ds.BitsStored = 8
    ds.HighBit = 7
    ds.PixelRepresentation = 0
    ds.PixelSpacing = [0.25, 0.25]
    ds.FrameTime = 100.0
    ds.CineRate = 10
    ds.is_little_endian = True
    ds.is_implicit_VR = False

    frames = np.zeros((6, 64, 64), dtype=np.uint8)
    for k in range(6):
        cx = 16 + k * 6
        frames[k, 24:40, cx - 6 : cx + 6] = 220
    ds.PixelData = frames.tobytes()
    ds.save_as(str(p), enforce_file_format=True)
    return {"file": str(p.relative_to(OUT)), "frames": 6, "cine_rate": 10, "frame_time_ms": 100.0}


def generate_dicomdir_bundle() -> dict:
    ddir = OUT / "dicomdir-bundle"
    sub = ddir / "DICOM"
    sub.mkdir(parents=True, exist_ok=True)
    study_uid = generate_uid()
    series_uid = generate_uid()
    for_uid = generate_uid()
    sops = []
    for k in range(3):
        sop_uid = generate_uid()
        sops.append(sop_uid)
        arr = _make_ct_block(64, 64, np.uint16, bg=24, fg=1124 + k * 100)
        _write_ct_ds(
            sub / f"IM000{k + 1}",
            arr,
            ExplicitVRLittleEndian,
            patient_id="VIARA-DIR-001",
            issuer="VIARA-HOSP-A",
            study_uid=study_uid,
            series_uid=series_uid,
            sop_uid=sop_uid,
            ipp=[0.0, 0.0, float(k) * 2.0],
            for_uid=for_uid,
        )

    fm = _base_meta("1.2.840.10008.1.3.10", generate_uid(), ExplicitVRLittleEndian)
    dd = FileDataset(None, {}, file_meta=fm, preamble=b"\x00" * 128)
    dd.is_little_endian = True
    dd.is_implicit_VR = False
    dd.FileSetID = "VIARA_SET"
    records = []

    rec_p = Dataset()
    rec_p.DirectoryRecordType = "PATIENT"
    rec_p.PatientID = "VIARA-DIR-001"
    rec_p.PatientName = "DicomDir^Test"
    records.append(rec_p)

    rec_st = Dataset()
    rec_st.DirectoryRecordType = "STUDY"
    rec_st.StudyInstanceUID = study_uid
    rec_st.StudyDate = "20260201"
    records.append(rec_st)

    rec_se = Dataset()
    rec_se.DirectoryRecordType = "SERIES"
    rec_se.SeriesInstanceUID = series_uid
    rec_se.Modality = "CT"
    records.append(rec_se)

    for k, sop_uid in enumerate(sops):
        rec_im = Dataset()
        rec_im.DirectoryRecordType = "IMAGE"
        rec_im.ReferencedFileID = ["DICOM", f"IM000{k + 1}"]
        rec_im.ReferencedSOPClassUIDInFile = "1.2.840.10008.5.1.4.1.1.2"
        rec_im.ReferencedSOPInstanceUIDInFile = sop_uid
        records.append(rec_im)

    dd.DirectoryRecordSequence = Sequence(records)
    dd.save_as(str(ddir / "DICOMDIR"), enforce_file_format=True)
    return {"dir": str(ddir.relative_to(OUT)), "slices": 3, "study_uid": study_uid}


def generate_curved_vessel_phantom() -> dict:
    vdir = OUT / "curved-vessel-phantom"
    vdir.mkdir(exist_ok=True)
    study_uid = generate_uid()
    series_uid = generate_uid()
    for_uid = generate_uid()
    # 24 slices, 64x64, 1.0 mm isotropic spacing.
    # Vessel centerline traces a smooth arc in (x, y, z):
    #   col(z) = 32 + 10 * sin(pi * k / 23)
    #   row(z) = 32
    # Radius 3.0 mm, lumen = 300 HU (stored 1324), background = -1024 HU (stored 0).
    for k in range(24):
        arr = np.zeros((64, 64), dtype=np.uint16)
        cy = 32.0
        cx = 32.0 + 10.0 * np.sin(np.pi * k / 23.0)
        yy, xx = np.ogrid[:64, :64]
        mask = (yy - cy) ** 2 + (xx - cx) ** 2 <= 9.0
        arr[mask] = 1324  # 300 HU
        _write_ct_ds(
            vdir / f"VES-{k + 1:04d}.dcm",
            arr,
            ExplicitVRLittleEndian,
            patient_id="VIARA-VESSEL-001",
            issuer="VIARA-HOSP-A",
            study_uid=study_uid,
            series_uid=series_uid,
            ipp=[-32.0, -32.0, float(k) - 12.0],
            for_uid=for_uid,
        )
    return {"dir": str(vdir.relative_to(OUT)), "slices": 24, "lumen_hu": 300, "background_hu": -1024}


def generate_qualified_comparison() -> dict:
    qdir = OUT / "comparison-qualified"
    (qdir / "current").mkdir(parents=True, exist_ok=True)
    (qdir / "prior-same-issuer").mkdir(parents=True, exist_ok=True)
    (qdir / "prior-other-issuer").mkdir(parents=True, exist_ok=True)
    for_uid = generate_uid()
    st_cur = generate_uid()
    st_p1 = generate_uid()
    st_p2 = generate_uid()
    for k in range(3):
        arr = _make_ct_block(64, 64, np.uint16, bg=0, fg=1124)
        _write_ct_ds(
            qdir / "current" / f"CUR-{k + 1}.dcm", arr, ExplicitVRLittleEndian,
            patient_id="VIARA-CMP-QUAL", issuer="VIARA-HOSP-A",
            study_uid=st_cur, ipp=[0.0, 0.0, float(k)], for_uid=for_uid, study_date="20260210",
        )
        _write_ct_ds(
            qdir / "prior-same-issuer" / f"PRI1-{k + 1}.dcm", arr, ExplicitVRLittleEndian,
            patient_id="VIARA-CMP-QUAL", issuer="VIARA-HOSP-A",
            study_uid=st_p1, ipp=[0.0, 0.0, float(k)], for_uid=for_uid, study_date="20251201",
        )
        _write_ct_ds(
            qdir / "prior-other-issuer" / f"PRI2-{k + 1}.dcm", arr, ExplicitVRLittleEndian,
            patient_id="VIARA-CMP-QUAL", issuer="VIARA-HOSP-B",
            study_uid=st_p2, ipp=[0.0, 0.0, float(k)], for_uid=for_uid, study_date="20251001",
        )
    return {"patient_id": "VIARA-CMP-QUAL", "same_issuer": "VIARA-HOSP-A", "other_issuer": "VIARA-HOSP-B"}


def main() -> None:
    manifest = {
        "compressed": generate_compressed_suite(),
        "signed_padding": generate_signed_padding(),
        "enhanced_mr": generate_enhanced_mr(),
        "us_cine": generate_us_cine(),
        "dicomdir": generate_dicomdir_bundle(),
        "curved_vessel": generate_curved_vessel_phantom(),
        "comparison_qualified": generate_qualified_comparison(),
    }
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(json.dumps(manifest, indent=2))


if __name__ == "__main__":
    main()
