#!/usr/bin/env python3
"""INDEPENDENT adversarial DICOM generator (auditor-owned).

Builds malformed / edge-case files by mutating copies of the synthetic
phantoms with pydicom. Output dir: tests/headless/independent-audit/adversarial/
"""
import os, shutil
import pydicom

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
DS = os.path.join(ROOT, "datasets")
OUT = os.path.join(os.path.dirname(__file__), "adversarial")
os.makedirs(OUT, exist_ok=True)

def base():
    return pydicom.dcmread(os.path.join(DS, "synthetic-volume-phantom", "VOL-0013.dcm"))

def save(ds, name):
    p = os.path.join(OUT, name)
    ds.save_as(p, enforce_file_format=True)
    print("wrote", p, os.path.getsize(p), "bytes")

# ADV-1: truncated file (first 50% of bytes)
src = os.path.join(DS, "synthetic-volume-phantom", "VOL-0013.dcm")
data = open(src, "rb").read()
open(os.path.join(OUT, "ADV-truncated.dcm"), "wb").write(data[: len(data) // 2])
print("wrote ADV-truncated.dcm", len(data) // 2, "bytes (of", len(data), ")")

# ADV-2: missing PixelData
ds = base(); del ds.PixelData; save(ds, "ADV-no-pixeldata.dcm")

# ADV-3: missing ImagePositionPatient
ds = base(); del ds.ImagePositionPatient; save(ds, "ADV-no-ipp.dcm")

# ADV-4: zero PixelSpacing
ds = base(); ds.PixelSpacing = [0, 0]; save(ds, "ADV-zero-spacing.dcm")

# ADV-5: 1x1 image (single pixel, HU 100)
ds = base()
ds.Rows = 1; ds.Columns = 1
ds.PixelData = (1124).to_bytes(2, "little")
save(ds, "ADV-1x1.dcm")

# ADV-6: non-identity rescale (slope 2, intercept -1000) on a copy of the
# ROI phantom: block stored 1124 -> 1248 HU, disk 1074 -> 1148 HU, bg 0 -> -1000 HU
ds = pydicom.dcmread(os.path.join(DS, "synthetic-roi-phantom", "ROI-0001.dcm"))
ds.RescaleSlope = 2; ds.RescaleIntercept = -1000
save(ds, "ADV-slope2-roi.dcm")

# ADV-7: inconsistent dimensions (one 32x32 slice among 64x64) — volume refusal
for i in range(5):
    ds = pydicom.dcmread(os.path.join(DS, "synthetic-volume-phantom", f"VOL-{i+1:04d}.dcm"))
    if i == 4:
        ds.Rows = 32; ds.Columns = 32
        import numpy as np
        ds.PixelData = np.zeros(32 * 32, dtype="<u2").tobytes()
    save(ds, f"ADV-bad-dims-{i+1}.dcm")

# ADV-8: inconsistent pixel spacing (one slice 2.0 mm)
for i in range(5):
    ds = pydicom.dcmread(os.path.join(DS, "synthetic-volume-phantom", f"VOL-{i+1:04d}.dcm"))
    if i == 4:
        ds.PixelSpacing = [2.0, 2.0]
    save(ds, f"ADV-bad-spacing2-{i+1}.dcm")

# ADV-9: inconsistent rescale (one slice slope 2)
for i in range(5):
    ds = pydicom.dcmread(os.path.join(DS, "synthetic-volume-phantom", f"VOL-{i+1:04d}.dcm"))
    if i == 4:
        ds.RescaleSlope = 2
    save(ds, f"ADV-bad-rescale-{i+1}.dcm")

# ADV-10: missing IOP (volume refusal missing-geometry via MPR) — reuse ADV-3
# ADV-11: not a DICOM at all
open(os.path.join(OUT, "ADV-not-dicom.dcm"), "wb").write(b"This is not a DICOM file at all.\n" * 10)
print("wrote ADV-not-dicom.dcm")

# ADV-12: 2-slice volume with a gap (z 0 and 3) — gap vs too-few boundary
for i, z in enumerate((0, 3)):
    ds = pydicom.dcmread(os.path.join(DS, "synthetic-volume-phantom", f"VOL-{i+1:04d}.dcm"))
    ds.ImagePositionPatient = [-32, -32, z]
    save(ds, f"ADV-gap2-{i+1}.dcm")
print("done")
