#!/usr/bin/env python3
"""Generate the v0.2.0 P1 (medical image correctness) fixtures.

datasets/v020-p1-fixtures/
  p1-lut-signed-ss.dcm        16-bit SIGNED CT, Modality LUT with LUTData VR SS
                              containing NEGATIVE entries (LUT[i] = i-100).
                              Old parser read LUTData as unsigned: -100 became
                              65436, probe reported 65436 and the display hook
                              refused (range check). Correct: stored 0 -> -100,
                              stored 100 (block) -> 0, stored 50 (disk) -> -50.
  p1-lut-padding-0001.dcm     2-slice 16-bit CT series, non-identity monotonic
  p1-lut-padding-0002.dcm     Modality LUT (LUT[i] = i+1000, 1024 entries) +
                              PixelPaddingValue (0028,0120) = 0. Stored:
                              background 0 (padding), block 100, disk 50,
                              marker 1000 at (63,63). Modality values:
                              background 1000 (padding), block 1100,
                              disk 1050, marker 2000. ROI rect rows 8..40 /
                              cols 8..40: 1089 px, 256 @1100 + 833 @1000.
                              With padding exclusion (via LUT inversion):
                              count 256, mean/min/max 1100. Without:
                              count 1089, mean ~1023.51, min 1000.
  p1-voi-lut-max.dcm          VOI LUT, 16-bit entries spanning 0..65535
                              (LUT[i] = i*257): display normalisation must
                              use the max-entry scale, not bitsPerEntry.
  p1-deflate-valid.dcm        Valid Deflated (1.2.840.10008.1.2.1.99) control:
                              imports, pixels identical to the base pattern.
  p1-deflate-bomb-valid.dcm   Valid Deflated DICOM whose dataset inflates to
                              ~8 MiB (2048x2048 zeros PixelData): imports
                              under the default cap; must be refused when an
                              explicit 1 MiB inflated cap is applied.
  p1-deflate-bomb-raw.dcm     Raw-deflate(8 MiB zeros) as the dataset (not a
                              valid DICOM after inflate): the inflated-size
                              cap must trip during inflate, before parsing.
  p1-deflate-truncated.dcm    Valid deflated file, payload cut to ~55%:
                              refused, inflate failure named.
  p1-deflate-corrupt.dcm      Valid deflated file, one payload byte flipped:
                              refused, inflate failure named.
  p1-deflate-zlib.dcm         Dataset compressed with a ZLIB wrapper (not raw
                              deflate) under a Deflated TS meta: refused.
  p1-deflate-empty.dcm        Raw-deflate of an empty dataset: refused
                              (inflated dataset is empty).
  p1-deflate-trailing.dcm     Valid deflated payload + 17 trailing garbage
                              bytes: refused (trailing data after the stream).

Ground truth is merged into ground-truth.json under "v020-p1" (UIDs read
back from the files, never invented). Idempotent: existing files are
NEVER rewritten, so UIDs are stable.

Usage:
    datasets/.venv/bin/python datasets/generate_v020_p1_fixtures.py
"""
from __future__ import annotations

import json
import struct
import zlib
from pathlib import Path

import numpy as np
import pydicom
from pydicom.dataset import Dataset, FileDataset, FileMetaDataset
from pydicom.uid import ExplicitVRLittleEndian, generate_uid

BASE = Path(__file__).resolve().parent
GT_PATH = BASE / "ground-truth.json"
OUT = BASE / "v020-p1-fixtures"
OUT.mkdir(parents=True, exist_ok=True)

ROWS = COLS = 64
CT_SOP_CLASS = "1.2.840.10008.5.1.4.1.1.2"  # CT Image Storage
DEFLATED_TS = "1.2.840.10008.1.2.1.99"


def _base_ds(
    *,
    sop_class: str = CT_SOP_CLASS,
    sop_uid: str,
    study_uid: str,
    series_uid: str,
    instance_number: int = 1,
    rows: int = ROWS,
    cols: int = COLS,
    pixel_representation: int = 0,
    ipp_z: float = 0.0,
    patient_id: str = "VIARA-P1-001",
    patient_name: str = "P1^Fixture",
) -> FileDataset:
    file_meta = FileMetaDataset()
    file_meta.MediaStorageSOPClassUID = sop_class
    file_meta.MediaStorageSOPInstanceUID = sop_uid
    file_meta.TransferSyntaxUID = ExplicitVRLittleEndian
    file_meta.ImplementationClassUID = generate_uid()
    file_meta.ImplementationVersionName = "VIARA-P1"
    ds = FileDataset(None, {}, file_meta=file_meta, preamble=b"\x00" * 128)
    ds.SOPClassUID = sop_class
    ds.SOPInstanceUID = sop_uid
    ds.StudyInstanceUID = study_uid
    ds.SeriesInstanceUID = series_uid
    ds.Modality = "CT"
    ds.PatientID = patient_id
    ds.PatientName = patient_name
    ds.StudyDate = "20260101"
    ds.SeriesNumber = 1
    ds.InstanceNumber = instance_number
    ds.Rows = rows
    ds.Columns = cols
    ds.BitsAllocated = 16
    ds.BitsStored = 16
    ds.HighBit = 15
    ds.PixelRepresentation = pixel_representation
    ds.SamplesPerPixel = 1
    ds.PhotometricInterpretation = "MONOCHROME2"
    ds.PixelSpacing = [1.0, 1.0]
    ds.ImagePositionPatient = [0.0, 0.0, float(ipp_z)]
    ds.ImageOrientationPatient = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0]
    ds.RescaleSlope = 1
    ds.RescaleIntercept = 0
    ds.WindowCenter = 40
    ds.WindowWidth = 400
    ds.is_little_endian = True
    ds.is_implicit_VR = False
    return ds


def _pattern_block_disk(background: int, block: int, disk: int, dtype) -> np.ndarray:
    a = np.full((ROWS, COLS), background, dtype=dtype)
    a[16:32, 16:32] = block
    rr, cc = np.ogrid[:ROWS, :COLS]
    a[(rr - 48) ** 2 + (cc - 48) ** 2 <= 36] = disk
    return a


def _lut_item(descriptor, data_vr: str, data: np.ndarray) -> Dataset:
    item = Dataset()
    item.LUTDescriptor = descriptor
    # US/SS LUT Data must be a list of ints (raw bytes are misread as
    # a list of 2-byte strings); OW keeps raw bytes (wave2 convention).
    if data_vr in ("US", "SS"):
        item.add_new(0x00283006, data_vr, [int(v) for v in np.asarray(data).tolist()])
    else:
        item.add_new(0x00283006, data_vr, np.asarray(data).tobytes())
    return item


def _save(ds: FileDataset, path: Path) -> None:
    ds.save_as(str(path), enforce_file_format=True)
    print(f"wrote {path}")


# ---------------------------------------------------------------- LUT fixtures
def _gen_signed_ss() -> dict:
    path = OUT / "p1-lut-signed-ss.dcm"
    if not path.exists():
        ds = _base_ds(
            sop_uid=generate_uid(),
            study_uid=generate_uid(),
            series_uid=generate_uid(),
            pixel_representation=1,
        )
        px = _pattern_block_disk(0, 100, 50, np.int16)
        px[63, 63] = -20  # one negative stored value: forces the loader's
        # decoded array to Int16Array (min -20) instead of Uint8Array.
        ds.PixelData = px.astype("<i2").tobytes()
        # Modality LUT, LUTData VR SS with negative entries: LUT[i] = i-100.
        ds.ModalityLUTSequence = [
            _lut_item([256, 0, 16], "SS", (np.arange(256, dtype=np.int16) - 100))
        ]
        _save(ds, path)
    h = pydicom.dcmread(str(path), stop_before_pixels=True)
    lut = h.ModalityLUTSequence[0]
    assert lut[0x00283006].VR == "SS", lut[0x00283006].VR
    assert list(lut.LUTData[:3]) == [-100, -99, -98], list(lut.LUTData[:3])
    return {
        "file": "v020-p1-fixtures/p1-lut-signed-ss.dcm",
        "pixel_representation": 1,
        "lut_data_vr": "SS",
        "lut": "LUT[i] = i-100, descriptor [256, 0, 16]",
        "stored": {"background": 0, "block": 100, "disk": 50, "corner_63_63": -20},
        "modality": {"background": -100, "block": 0, "disk": -50, "corner_63_63": -100},
        "note": "corner stored -20 is below firstMapped 0 so it clamps to LUT[0] = -100",
    }


def _gen_padding() -> dict:
    study_uid = generate_uid()
    series_uid = generate_uid()
    files = []
    for i, z in enumerate((0.0, 2.0), start=1):
        path = OUT / f"p1-lut-padding-{i:04d}.dcm"
        if not path.exists():
            ds = _base_ds(
                sop_uid=generate_uid(),
                study_uid=study_uid,
                series_uid=series_uid,
                instance_number=i,
                ipp_z=z,
            )
            px = _pattern_block_disk(0, 100, 50, np.uint16)
            px[63, 63] = 1000  # forces loader array to Uint16 (stored max 1000)
            ds.PixelData = px.astype("<u2").tobytes()
            # Monotonic non-identity Modality LUT: LUT[i] = i + 1000.
            ds.ModalityLUTSequence = [
                _lut_item(
                    [1024, 0, 16],
                    "US",
                    (np.arange(1024, dtype=np.uint32) + 1000).astype("<u2"),
                )
            ]
            ds.add_new(0x00280120, "US", 0)  # Pixel Padding Value = 0
            _save(ds, path)
        files.append(f"v020-p1-fixtures/p1-lut-padding-{i:04d}.dcm")
    return {
        "files": files,
        "slices": 2,
        "slice_spacing_mm": 2.0,
        "lut": "LUT[i] = i+1000, descriptor [1024, 0, 16], monotonic",
        "pixel_padding_value": 0,
        "stored": {"background": 0, "block": 100, "disk": 50, "marker_63_63": 1000},
        "modality": {"background": 1000, "block": 1100, "disk": 1050, "marker_63_63": 2000},
        "roi_rect_rows_8_40_cols_8_40": {
            "pixels": 1089,
            "block_pixels": 256,
            "padding_pixels": 833,
            "with_exclusion": {"count": 256, "mean": 1100, "min": 1100, "max": 1100},
            "without_exclusion": {"count": 1089, "mean": 1023.506, "min": 1000, "max": 1100},
        },
        "threshold_1060_1150_voxels_both_slices": 512,
        "threshold_1050_1150_voxels_both_slices": 738,
    }


def _gen_lut_overflow_u8() -> dict:
    """8-bit stored image whose Modality LUT output (max 510) CANNOT fit
    the decoded Uint8Array: the display hook must refuse in place (loud
    warning), while the probe still reports LUT-mapped values. The
    phase3 lut-modality-nonidentity fixture does NOT exercise this: its
    LUT is min(2*i, 255), max 255, so it fits Uint8 and applies."""
    path = OUT / "p1-lut-overflow-u8.dcm"
    if not path.exists():
        ds = _base_ds(
            sop_uid=generate_uid(),
            study_uid=generate_uid(),
            series_uid=generate_uid(),
        )
        ds.BitsAllocated = 8
        ds.BitsStored = 8
        ds.HighBit = 7
        # Uniform 0..255 pattern, each value 16x, centre (32,32) = 32 —
        # the same pattern as the phase3 modality fixtures.
        px = np.array(
            [[(r * COLS + c) % 256 for c in range(COLS)] for r in range(ROWS)],
            dtype=np.uint8,
        )
        ds.PixelData = px.astype("<u1").tobytes()
        ds.ModalityLUTSequence = [
            _lut_item(
                [256, 0, 16],
                "US",
                (np.arange(256, dtype=np.uint32) * 2).astype("<u2"),
            )
        ]
        _save(ds, path)
    h = pydicom.dcmread(str(path), stop_before_pixels=True)
    lut = h.ModalityLUTSequence[0]
    assert max(lut.LUTData) == 510, max(lut.LUTData)
    return {
        "file": "v020-p1-fixtures/p1-lut-overflow-u8.dcm",
        "bits_stored": 8,
        "lut": "LUT[i] = 2*i (uncapped), descriptor [256, 0, 16], max 510",
        "stored_centre_32_32": 32,
        "modality_centre_32_32": 64,
        "expect": "display hook refuses (array-cannot-hold-lut); probe reports 64",
    }


def _gen_voi_max() -> dict:
    path = OUT / "p1-voi-lut-max.dcm"
    if not path.exists():
        ds = _base_ds(
            sop_uid=generate_uid(),
            study_uid=generate_uid(),
            series_uid=generate_uid(),
        )
        a = np.zeros((ROWS, COLS), dtype=np.uint16)
        a[:, :32] = 1000
        a[:, 32:] = 3000
        # Normalisation marker: one in-range pixel (stored 128) so the
        # headless probe can verify the max-entry scale end to end:
        # LUT[128] = 32896 -> 32896/65535*255 = 128.0 gray. The 1000/3000
        # halves are above the LUT input range [0,255] and clamp to the
        # LAST entry -> 255.0 gray.
        a[32, 32] = 128
        ds.PixelData = a.astype("<u2").tobytes()
        ds.VOILUTSequence = [
            _lut_item(
                [256, 0, 16],
                "US",
                (np.arange(256, dtype=np.uint32) * 257).astype("<u2"),
            )
        ]
        _save(ds, path)
    return {
        "file": "v020-p1-fixtures/p1-voi-lut-max.dcm",
        "voi_lut": "LUT[i] = i*257, descriptor [256, 0, 16], max entry 65535",
        "pattern": "left half 1000, right half 3000, marker (32,32) = 128",
        "display": {"value_0": 0, "value_128": 128.0, "value_255": 255},
        "probe": {
            # Headless probe (WC 40 / WW 400 -> VOI range [-160, 240]):
            # the app indexes the VOI LUT by the value's position in the
            # window, so stored 128 -> (128+160)/400 = 0.72 -> LUT index
            # 183.6 -> LUT value 183.6*257 = 47185 -> 47185/65535*255 =
            # 183.6 gray. (The sampler-level values in "display" above
            # are the raw-index mapping with no window applied.)
            "marker_32_32": 183.6,
            "right_half_32_48_clamps_to_last_entry": 255.0,
            "left_half_32_16_clamps_to_last_entry": 255.0,
        },
    }


# ------------------------------------------------------- Deflated construction
def _dataset_bytes(ds: FileDataset) -> bytes:
    """Serialise ds as Explicit VR Little Endian and strip the file meta."""
    import io

    buf = io.BytesIO()
    ds.file_meta.TransferSyntaxUID = ExplicitVRLittleEndian
    ds.is_little_endian = True
    ds.is_implicit_VR = False
    ds.save_as(buf, enforce_file_format=True)
    raw = buf.getvalue()
    assert raw[128:132] == b"DICM", raw[128:132]
    # (0002,0000) UL, 4-byte value at offset 132+8.
    assert struct.unpack_from("<H", raw, 132)[0] == 0x0002
    assert struct.unpack_from("<H", raw, 134)[0] == 0x0000
    meta_len = struct.unpack_from("<I", raw, 140)[0]
    return raw[132 + 12 + meta_len:]


def _ui_element(group: int, element: int, value: str) -> bytes:
    raw = value.encode("ascii")
    padded = raw if len(raw) % 2 == 0 else raw + b"\x00"
    return struct.pack("<HH", group, element) + b"UI" + struct.pack("<H", len(padded)) + padded


def _meta_block(sop_class: str, sop_uid: str) -> bytes:
    body = b"".join(
        [
            # (0002,0001) OB uses the Explicit VR LONG form: VR + 2 reserved
            # bytes + 4-byte length (an 8-byte short header mis-parses).
            struct.pack("<HH", 0x0002, 0x0001) + b"OB" + b"\x00\x00" + struct.pack("<I", 2) + b"\x00\x01",
            _ui_element(0x0002, 0x0002, sop_class),
            _ui_element(0x0002, 0x0003, sop_uid),
            _ui_element(0x0002, 0x0010, DEFLATED_TS),
            _ui_element(0x0002, 0x0012, generate_uid()),
            struct.pack("<HH", 0x0002, 0x0013)
            + b"SH"
            + struct.pack("<H", 8)
            + b"VIARA-P1",
        ]
    )
    group_len = (
        struct.pack("<HH", 0x0002, 0x0000) + b"UL" + struct.pack("<H", 4) + struct.pack("<I", len(body))
    )
    return group_len + body


def _deflated_file(payload: bytes, sop_class: str, sop_uid: str) -> bytes:
    return b"\x00" * 128 + b"DICM" + _meta_block(sop_class, sop_uid) + payload


def _raw_deflate(data: bytes) -> bytes:
    co = zlib.compressobj(level=9, wbits=-15)
    return co.compress(data) + co.flush()


def _gen_deflated() -> dict:
    out: dict = {}
    # Base valid dataset (Explicit VR LE) for the control / truncated / corrupt.
    base_ds = _base_ds(
        sop_uid=generate_uid(),
        study_uid=generate_uid(),
        series_uid=generate_uid(),
    )
    a = np.zeros((ROWS, COLS), dtype=np.uint16)
    a[:, :32] = 1000
    a[:, 32:] = 3000
    base_ds.PixelData = a.astype("<u2").tobytes()
    ds_bytes = _dataset_bytes(base_ds)
    sop_class = CT_SOP_CLASS
    sop_uid = str(base_ds.SOPInstanceUID)

    specs: dict[str, tuple[bytes, str]] = {}
    specs["p1-deflate-valid.dcm"] = (
        _raw_deflate(ds_bytes),
        "control: valid Deflated file, imports, pixels == base pattern",
    )
    # Bomb-valid: 2048x2048 zeros PixelData -> ~8 MiB inflated dataset.
    bomb_ds = _base_ds(
        sop_uid=generate_uid(),
        study_uid=generate_uid(),
        series_uid=generate_uid(),
        rows=2048,
        cols=2048,
    )
    bomb_ds.PixelData = np.zeros((2048, 2048), dtype="<u2").tobytes()
    bomb_ds_bytes = _dataset_bytes(bomb_ds)
    specs["p1-deflate-bomb-valid.dcm"] = (
        _raw_deflate(bomb_ds_bytes),
        f"valid DICOM, inflated dataset {len(bomb_ds_bytes)} bytes from "
        f"{len(_raw_deflate(bomb_ds_bytes))} deflated bytes",
    )
    # Bomb-raw: raw deflate of 8 MiB zeros, not a DICOM dataset.
    specs["p1-deflate-bomb-raw.dcm"] = (
        _raw_deflate(b"\x00" * 8_388_608),
        "8 MiB zeros as the deflate payload (not a DICOM dataset): the "
        "inflated-size cap must trip during inflate",
    )
    valid_payload = _raw_deflate(ds_bytes)
    specs["p1-deflate-truncated.dcm"] = (
        valid_payload[: int(len(valid_payload) * 0.55)],
        "valid deflated payload cut to 55%: refused, inflate failure named",
    )
    corrupt = bytearray(valid_payload)
    corrupt[len(corrupt) // 2] ^= 0xFF
    specs["p1-deflate-corrupt.dcm"] = (
        bytes(corrupt),
        "valid deflated payload with one byte flipped mid-stream: refused",
    )
    specs["p1-deflate-zlib.dcm"] = (
        zlib.compress(ds_bytes, level=9),
        "dataset compressed with a ZLIB wrapper (not raw deflate): refused",
    )
    specs["p1-deflate-empty.dcm"] = (
        _raw_deflate(b""),
        "raw deflate of an empty dataset: refused (inflated dataset empty)",
    )
    specs["p1-deflate-trailing.dcm"] = (
        valid_payload + b"TRAILING-GARBAGE!",
        "valid deflated payload + 17 trailing garbage bytes: refused",
    )
    for name, (payload, expect) in specs.items():
        path = OUT / name
        if not path.exists():
            data = _deflated_file(payload, sop_class, generate_uid())
            path.write_bytes(data)
            print(f"wrote {path} ({len(data)} bytes)")
        h = None
        raw = path.read_bytes()
        assert DEFLATED_TS.encode("ascii") in raw, f"{name}: no Deflated TS UID in meta"
        if name in ("p1-deflate-valid.dcm", "p1-deflate-bomb-valid.dcm"):
            # Control files must inflate with pydicom and match the base pattern.
            h = pydicom.dcmread(str(path))
            assert str(h.file_meta.TransferSyntaxUID) == DEFLATED_TS
            px = h.pixel_array
            if name == "p1-deflate-valid.dcm":
                assert px.shape == (64, 64) and int(px[0, 0]) == 1000 and int(px[0, 63]) == 3000
            else:
                assert px.shape == (2048, 2048) and int(px.max()) == 0
        out[name.replace(".dcm", "")] = {
            "file": f"v020-p1-fixtures/{name}",
            "transfer_syntax_uid": DEFLATED_TS,
            "expect": expect,
            "deflated_bytes": len(payload),
        }
    out["p1-deflate-bomb-valid"]["inflated_dataset_bytes"] = len(bomb_ds_bytes)
    out["p1-deflate-bomb-raw"]["inflated_dataset_bytes"] = 8_388_608
    return out


def main() -> None:
    gt = json.loads(GT_PATH.read_text())
    p1 = {
        "lut_signed_ss": _gen_signed_ss(),
        "lut_padding": _gen_padding(),
        "lut_overflow_u8": _gen_lut_overflow_u8(),
        "voi_lut_max": _gen_voi_max(),
        "deflated": _gen_deflated(),
    }
    gt["v020-p1"] = p1
    GT_PATH.write_text(json.dumps(gt, indent=1) + "\n")
    print(json.dumps(p1, indent=1))


if __name__ == "__main__":
    main()
