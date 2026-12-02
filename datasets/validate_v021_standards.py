#!/usr/bin/env python3
"""Independent Python ground-truth verification for VIARA v0.2.1 (CI-02 / IMG-01..04).

Verifies DICOM standard compliance on real repository fixtures and analytical
PS3.3/PS3.5 invariants using `pydicom`, `numpy`, and stdlib `zlib`:
  - IMG-01: RWVM independence from Modality LUT / Rescale (PS3.3 C.7.6.16.2.11.1.1)
  - IMG-02: Modality LUT range bounds & signed SS descriptor checks (PS3.3 C.11.1)
  - IMG-03: Exact Pixel Padding exclusion vs many-to-one LUTs (PS3.3 C.7.5.1.1.2)
  - IMG-04: Deflated Transfer Syntax PS3.5 Annex A.5 single NULL byte parity
"""
from __future__ import annotations

import struct
import zlib
from pathlib import Path

import numpy as np
import pydicom

ROOT = Path(__file__).resolve().parent.parent
DATASETS = ROOT / "datasets"

passes = 0
fails = 0


def check(name: str, ok: bool, detail: str) -> None:
    global passes, fails
    if ok:
        passes += 1
        print(f"PASS  {name}  :: {detail}")
    else:
        fails += 1
        print(f"FAIL  {name}  :: {detail}")


def _locate_deflate_payload(raw_bytes: bytes) -> bytes:
    """Locate the start of the deflated dataset immediately after Group 0002."""
    assert raw_bytes[128:132] == b"DICM", "Not a Part-10 DICOM file"
    off = 132
    while off + 8 <= len(raw_bytes):
        grp, elem = struct.unpack_from("<HH", raw_bytes, off)
        if grp != 0x0002:
            break
        vr = raw_bytes[off + 4 : off + 6].decode("ascii", errors="replace")
        if vr in ("OB", "OW", "OF", "SQ", "UC", "UR", "UT", "UN", "OD", "OL"):
            length = struct.unpack_from("<I", raw_bytes, off + 8)[0]
            off += 12 + length
        else:
            length = struct.unpack_from("<H", raw_bytes, off + 6)[0]
            off += 8 + length
    return raw_bytes[off:]


def validate_img01_rwvm() -> None:
    # 1. Analytical control: stored=100, rescale=(2,10), rwvm=(3,5) -> 305 (NOT 635)
    stored = 100
    rescale_slope, rescale_intercept = 2.0, 10.0
    rwvm_slope, rwvm_intercept = 3.0, 5.0
    modality_val = stored * rescale_slope + rescale_intercept
    rwvm_independent = stored * rwvm_slope + rwvm_intercept
    rwvm_chained_bug = modality_val * rwvm_slope + rwvm_intercept
    check(
        "IMG-01 analytical PS3.3 C.7.6.16.2.11.1.1 RWVM independence",
        modality_val == 210.0 and rwvm_independent == 305.0 and rwvm_chained_bug == 635.0,
        f"modality={modality_val}, rwvm_independent={rwvm_independent}, chained_bug={rwvm_chained_bug}",
    )

    # 2. rb-rwvm-linear.dcm fixture ground truth
    ds_lin = pydicom.dcmread(str(DATASETS / "phase3-fixtures/rb-rwvm-linear.dcm"))
    item = ds_lin.RealWorldValueMappingSequence[0]
    check(
        "IMG-01 rb-rwvm-linear.dcm carries linear RWVM slope/intercept & bounds",
        float(item.RealWorldValueSlope) == 2.0
        and float(item.RealWorldValueIntercept) == 10.0
        and int(item.RealWorldValueFirstValueMapped) == 0
        and int(item.RealWorldValueLastValueMapped) == 65535,
        f"slope={item.RealWorldValueSlope}, intercept={item.RealWorldValueIntercept}, units={item.MeasurementUnitsCodeSequence[0].CodeValue}",
    )

    # 3. rb-rwvm-nonlinear.dcm fixture carries LUTData rather than linear mapping
    ds_nl = pydicom.dcmread(str(DATASETS / "phase3-fixtures/rb-rwvm-nonlinear.dcm"))
    nl_item = ds_nl.RealWorldValueMappingSequence[0]
    check(
        "IMG-01 rb-rwvm-nonlinear.dcm carries nonlinear RealWorldValueLUTData (0040,9212)",
        hasattr(nl_item, "RealWorldValueLUTData") and not hasattr(nl_item, "RealWorldValueSlope"),
        f"has_lut_data={hasattr(nl_item, 'RealWorldValueLUTData')}",
    )

    # 4. W2-LUTS-NONIDENTITY.dcm simultaneous Modality/VOI/RWVM presence
    ds_w2 = pydicom.dcmread(str(DATASETS / "synthetic-wave2/W2-LUTS-NONIDENTITY.dcm"))
    check(
        "IMG-01 W2-LUTS-NONIDENTITY.dcm has ModalityLUT + VOILUT + RWVM",
        hasattr(ds_w2, "ModalityLUTSequence")
        and hasattr(ds_w2, "VOILUTSequence")
        and hasattr(ds_w2, "RealWorldValueMappingSequence"),
        "all 3 sequences verified present",
    )


def validate_img02_modality_lut_overflow() -> None:
    ds_u8 = pydicom.dcmread(str(DATASETS / "v020-p1-fixtures/p1-lut-overflow-u8.dcm"))
    arr = ds_u8.pixel_array
    lut_data = np.asarray(ds_u8.ModalityLUTSequence[0].LUTData, dtype=np.int64)
    mapped = lut_data[arr.astype(np.int64)]
    check(
        "IMG-02 p1-lut-overflow-u8.dcm LUT range overflows uint8 (max=510) and fits uint16 cleanly",
        arr.dtype == np.uint8
        and int(lut_data.max()) == 510
        and int(mapped[32, 32]) == 64
        and int(mapped.max()) == 510
        and mapped.max() <= 65535,
        f"stored_dtype={arr.dtype}, centre_stored={arr[32,32]}, centre_mapped={mapped[32,32]}, max_mapped={mapped.max()}",
    )

    ds_ss = pydicom.dcmread(str(DATASETS / "v020-p1-fixtures/p1-lut-signed-ss.dcm"))
    arr_ss = ds_ss.pixel_array
    lut_ss = np.asarray(ds_ss.ModalityLUTSequence[0].LUTData, dtype=np.int64)
    check(
        "IMG-02 p1-lut-signed-ss.dcm signed SS LUT has negative values and signed PixelRepresentation=1",
        int(ds_ss.PixelRepresentation) == 1
        and int(arr_ss[63, 63]) == -20
        and int(lut_ss[0]) == -100
        and int(lut_ss[50]) == -50
        and int(lut_ss[100]) == 0,
        f"corner_stored={arr_ss[63,63]}, lut[0]={lut_ss[0]}, lut[100]={lut_ss[100]}",
    )


def validate_img03_pixel_padding() -> None:
    ds1 = pydicom.dcmread(str(DATASETS / "v020-p1-fixtures/p1-lut-padding-0001.dcm"))
    px = ds1.pixel_array
    lut = np.asarray(ds1.ModalityLUTSequence[0].LUTData, dtype=np.int64)
    pad_val = int(ds1.PixelPaddingValue)
    roi_stored = px[8:41, 8:41]
    roi_mod = lut[roi_stored]
    pad_mask = roi_stored == pad_val
    non_pad = roi_mod[~pad_mask]
    check(
        "IMG-03 p1-lut-padding ROI [8:41, 8:41] excludes exact 833 padding pixels -> mean 1100.0",
        int(roi_stored.size) == 1089
        and int(pad_mask.sum()) == 833
        and int(non_pad.size) == 256
        and abs(float(non_pad.mean()) - 1100.0) < 1e-6,
        f"total={roi_stored.size}, excluded={pad_mask.sum()}, included={non_pad.size}, mean={non_pad.mean():.2f}",
    )

    # Many-to-one collision ground truth: both stored 0 (padding) and stored 10 (tissue) -> 500
    colliding_lut = np.arange(256, dtype=np.int32) * 4
    colliding_lut[0] = 500
    colliding_lut[10] = 500
    stored_vec = np.array([0, 10, 0, 10], dtype=np.uint8)
    mask_vec = stored_vec == 0
    mapped_vec = colliding_lut[stored_vec]
    check(
        "IMG-03 pre-transform padding mask isolates stored=0 from colliding tissue stored=10 (both map to 500)",
        int(mapped_vec[~mask_vec].size) == 2 and bool((mapped_vec[~mask_vec] == 500).all()),
        f"mapped={mapped_vec.tolist()}, mask={mask_vec.tolist()}",
    )


def validate_img04_deflated_ps35() -> None:
    for rel in ("phase3-fixtures/ts-deflated-16.dcm", "v020-p1-fixtures/p1-deflate-valid.dcm"):
        raw = (DATASETS / rel).read_bytes()
        payload = _locate_deflate_payload(raw)
        dc = zlib.decompressobj(-zlib.MAX_WBITS)
        out = dc.decompress(payload) + dc.flush()
        trailing = len(dc.unused_data)
        consumed = len(payload) - trailing
        ps35_ok = trailing == 0 or (trailing == 1 and dc.unused_data == b"\x00" and consumed % 2 == 1)
        check(
            f"IMG-04 {rel} satisfies PS3.5 Annex A.5 stream rules",
            len(out) > 0 and dc.eof and ps35_ok,
            f"inflated={len(out)}, consumed={consumed}, trailing={trailing}",
        )

    trail_raw = (DATASETS / "v020-p1-fixtures/p1-deflate-trailing.dcm").read_bytes()
    trail_payload = _locate_deflate_payload(trail_raw)
    dc_trail = zlib.decompressobj(-zlib.MAX_WBITS)
    _ = dc_trail.decompress(trail_payload) + dc_trail.flush()
    check(
        "IMG-04 p1-deflate-trailing.dcm has 17 trailing bytes (rejected by Annex A.5)",
        len(dc_trail.unused_data) == 17,
        f"unused_data_len={len(dc_trail.unused_data)}",
    )

    # Explicit odd-length stream + single trailing 0x00 control
    sample = b"VIARA-PS35-CHECK-" * 7 + b"Z"
    for pad_len in range(64):
        comp = zlib.compressobj(level=6, wbits=-zlib.MAX_WBITS)
        stream = comp.compress(sample + bytes([pad_len] * pad_len)) + comp.flush()
        if len(stream) % 2 == 1:
            padded = stream + b"\x00"
            dc_odd = zlib.decompressobj(-zlib.MAX_WBITS)
            _ = dc_odd.decompress(padded) + dc_odd.flush()
            consumed = len(padded) - len(dc_odd.unused_data)
            check(
                "IMG-04 synthetic odd-length raw deflate + single 0x00 byte accepted per Annex A.5",
                dc_odd.eof and consumed % 2 == 1 and dc_odd.unused_data == b"\x00",
                f"consumed={consumed}, trailing={dc_odd.unused_data!r}",
            )
            break
    else:
        check("IMG-04 synthetic odd-length raw deflate generated", False, "could not find odd stream")


def main() -> int:
    validate_img01_rwvm()
    validate_img02_modality_lut_overflow()
    validate_img03_pixel_padding()
    validate_img04_deflated_ps35()
    print(f"\n{passes}/{passes + fails} v0.2.1 Python standards checks PASSED ({fails} failed)")
    return 1 if fails else 0


if __name__ == "__main__":
    raise SystemExit(main())
