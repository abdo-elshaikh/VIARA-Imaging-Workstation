#!/usr/bin/env python3
"""INDEPENDENT audit decoder for VIARA Imaging Workstation (workstream B).

Written from scratch by the auditor. Does NOT import or reuse the
project's validators (datasets/validate_*.py). Uses pydicom + numpy only.

Decodes every synthetic dataset, recomputes ground truth from the DICOM
tags themselves, and prints PASS/FAIL per check against the tolerances
declared in docs/validation/independent-audit/INDEPENDENT_DICOM_VALIDATION.md
(section 1).

Usage: datasets/.venv/bin/python tests/headless/independent-audit/audit_decode.py
"""
import json, math, os, sys
import numpy as np
import pydicom

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
DS = os.path.join(ROOT, "datasets")
GT = json.load(open(os.path.join(DS, "ground-truth.json")))

results = []
def check(name, ok, actual):
    results.append((name, bool(ok), str(actual)))
    print(f"{'PASS' if ok else 'FAIL'}  {name}  :: {actual}")

def load(d):
    files = sorted(f for f in os.listdir(d) if f.endswith(".dcm"))
    return [pydicom.dcmread(os.path.join(d, f)) for f in files], files

def hu(ds):
    arr = ds.pixel_array.astype(np.float64)
    return arr * float(ds.RescaleSlope) * 1.0 + float(ds.RescaleIntercept)

def p2p(ds, r, c):
    """DICOM PS3.3 C.7.6.2.1.1 patient position of pixel centre (r,c)."""
    S = np.array(ds.ImagePositionPatient, float)
    X = np.array(ds.ImageOrientationPatient[:3], float)
    Y = np.array(ds.ImageOrientationPatient[3:], float)
    rs, cs = [float(v) for v in ds.PixelSpacing]
    return S + c * cs * X + r * rs * Y

# ---------------------------------------------------------------- 1. main phantom
dss, files = load(os.path.join(DS, "synthetic-ct-phantom"))
check("DIC-01 main phantom file count = 5", len(dss) == 5, f"{len(dss)} files")
for ds in dss:
    check(f"DIC-01 {ds.SOPInstanceUID[-4:]} rows/cols 256x256",
          (int(ds.Rows), int(ds.Columns)) == (256, 256), f"{ds.Rows}x{ds.Columns}")
    check(f"DIC-01 spacing 0.5x0.5", list(map(float, ds.PixelSpacing)) == [0.5, 0.5], ds.PixelSpacing)
    check(f"DIC-01 IOP [1,0,0,0,1,0]", list(map(float, ds.ImageOrientationPatient)) == [1,0,0,0,1,0], ds.ImageOrientationPatient)
    check(f"DIC-01 rescale slope 1 / intercept -1024",
          float(ds.RescaleSlope) == 1 and float(ds.RescaleIntercept) == -1024,
          f"slope={ds.RescaleSlope} intercept={ds.RescaleIntercept}")
    check(f"DIC-01 transfer syntax Implicit VR LE",
          str(ds.file_meta.TransferSyntaxUID) == "1.2.840.10008.1.2", ds.file_meta.TransferSyntaxUID)
zs = sorted(float(ds.ImagePositionPatient[2]) for ds in dss)
check("DIC-01 slice z positions -4,-2,0,2,4", zs == [-4.0, -2.0, 0.0, 2.0, 4.0], zs)
mid = [ds for ds in dss if float(ds.ImagePositionPatient[2]) == 0.0][0]
arr = hu(mid)
check("DIC-01 marker A stored 1100 -> HU 76", arr[128, 78] == 76, f"HU={arr[128,78]}")
check("DIC-01 marker B HU 76", arr[128, 178] == 76, f"HU={arr[128,178]}")
check("DIC-01 marker C HU 76", arr[78, 78] == 76, f"HU={arr[78,78]}")
check("DIC-01 background HU -1024", arr[0, 0] == -1024, f"HU={arr[0,0]}")
# marker disk pixel counts (radius 3, pixel-centre rule)
for name, (r, c) in {"A": (128, 78), "B": (128, 178), "C": (78, 78)}.items():
    n = int(np.sum(arr[max(0,r-4):r+5, max(0,c-4):c+5] == 76))
    check(f"DIC-01 marker {name} disk = 29 px", n == 29, f"n={n}")
A, B, C = p2p(mid, 128, 78), p2p(mid, 128, 178), p2p(mid, 78, 78)
d_ab = float(np.linalg.norm(B - A))
v1, v2 = B - A, C - A
ang = math.degrees(math.acos(float(np.dot(v1, v2) / (np.linalg.norm(v1) * np.linalg.norm(v2)))))
check("GEO distance A-B = 50.0 mm (tol max(0.5,1%))", abs(d_ab - 50.0) <= 0.5, f"{d_ab:.4f} mm")
check("GEO angle at A = 90.0 deg (tol 0.5)", abs(ang - 90.0) <= 0.5, f"{ang:.4f} deg")

# ---------------------------------------------------------------- 2. oblique
dss, _ = load(os.path.join(DS, "synthetic-ct-oblique"))
ds = dss[0]
check("DIC-02 oblique 1 file, 256x256", len(dss) == 1 and (int(ds.Rows), int(ds.Columns)) == (256, 256), f"{len(dss)} files {ds.Rows}x{ds.Columns}")
check("DIC-02 oblique spacing [0.5,1.0]", list(map(float, ds.PixelSpacing)) == [0.5, 1.0], ds.PixelSpacing)
iop = list(map(float, ds.ImageOrientationPatient))
check("DIC-02 oblique IOP 45deg", all(abs(a-b) < 1e-6 for a, b in zip(iop, [0.70710678, 0.70710678, 0, -0.70710678, 0.70710678, 0])), iop)
D, E = p2p(ds, 128, 88), p2p(ds, 128, 128)
d_de = float(np.linalg.norm(E - D))
check("GEO oblique distance D-E = 40.0 mm (tol max(0.5,1%))", abs(d_de - 40.0) <= 0.5, f"{d_de:.4f} mm")
check("DIC-02 oblique markers HU 76", hu(ds)[128, 88] == 76 and hu(ds)[128, 128] == 76, f"D={hu(ds)[128,88]} E={hu(ds)[128,128]}")

# ---------------------------------------------------------------- 3. ROI phantom
dss, _ = load(os.path.join(DS, "synthetic-roi-phantom"))
ds = dss[0]
a = hu(ds)
check("DIC-03 ROI 256x256 spacing 0.5", (int(ds.Rows), int(ds.Columns)) == (256, 256) and list(map(float, ds.PixelSpacing)) == [0.5, 0.5], f"{ds.Rows}x{ds.Columns} {ds.PixelSpacing}")
check("DIC-03 ROI rescale 1/-1024", float(ds.RescaleSlope) == 1 and float(ds.RescaleIntercept) == -1024, f"{ds.RescaleSlope}/{ds.RescaleIntercept}")
block = a[96:160, 96:160]
check("DIC-03 ROI block mean 100 HU exact, n=4096", block.mean() == 100 and block.size == 4096, f"mean={block.mean()} n={block.size}")
yy, xx = np.ogrid[:256, :256]
disk_mask = (yy - 64) ** 2 + (xx - 64) ** 2 <= 20 ** 2
check("DIC-03 ROI disk count 1257 px exact", int(disk_mask.sum()) == 1257, f"n={int(disk_mask.sum())}")
check("DIC-03 ROI disk mean 50 HU exact", a[disk_mask].mean() == 50, f"mean={a[disk_mask].mean()}")
bg = a[190:211, 190:211]
check("DIC-03 ROI background ellipse region mean -1024 exact", bg.mean() == -1024, f"mean={bg.mean()}")
# full-disk ellipse via pixel-centre rule (same rule as the app)
el = ((yy - 64) / 20) ** 2 + ((xx - 64) / 20) ** 2 <= 1
check("DIC-03 ROI full-disk ellipse count 1257", int(el.sum()) == 1257, f"n={int(el.sum())}")
el16 = ((yy - 64) / 16) ** 2 + ((xx - 64) / 16) ** 2 <= 1
check("DIC-03 ROI inscribed ellipse r=16 count 797", int(el16.sum()) == 797, f"n={int(el16.sum())}")
check("DIC-03 ROI inscribed ellipse mean 50", a[el16].mean() == 50, f"mean={a[el16].mean()}")

# ---------------------------------------------------------------- 4. isolation
for label, pid, exp_hu in (("A", "VIARA-ISO-001", 76), ("B", "VIARA-ISO-002", 200)):
    dss, _ = load(os.path.join(DS, "synthetic-isolation"))
    sub = [ds for ds in dss if str(ds.PatientID) == pid]
    check(f"DIC-04 isolation {label} 2 slices, same name Ahmed^Mohamed",
          len(sub) == 2 and str(sub[0].PatientName) == "Ahmed^Mohamed", f"{len(sub)} slices, name={sub[0].PatientName}")
    check(f"DIC-04 isolation {label} marker HU {exp_hu}",
          hu(sub[0])[128, 78] == exp_hu, f"HU={hu(sub[0])[128,78]}")
    check(f"DIC-04 isolation {label} StudyUID != other study",
          str(sub[0].StudyInstanceUID) != str([ds for ds in dss if str(ds.PatientID) != pid][0].StudyInstanceUID), "UIDs differ")

# ---------------------------------------------------------------- 5. volume phantom
dss, _ = load(os.path.join(DS, "synthetic-volume-phantom"))
check("DIC-05 volume 24 slices 64x64", len(dss) == 24 and (int(dss[0].Rows), int(dss[0].Columns)) == (64, 64), f"{len(dss)} slices")
zs = sorted(float(ds.ImagePositionPatient[2]) for ds in dss)
check("DIC-05 volume z -12..+11 step 1.0", zs == list(range(-12, 12)), f"z={zs[0]}..{zs[-1]}")
vol = np.stack([hu(ds) for ds in sorted(dss, key=lambda d: float(d.ImagePositionPatient[2]))])
check("DIC-05 volume sphere voxel count 4169", int((vol == 100).sum()) == 4169, f"n={int((vol == 100).sum())}")
check("DIC-05 volume sphere centre (slice12,row32,col32) HU 100", vol[12, 32, 32] == 100, f"HU={vol[12,32,32]}")
check("DIC-05 volume background HU -1024", vol[0, 0, 0] == -1024, f"HU={vol[0,0,0]}")
check("DIC-05 volume MIP axial centre 100", vol.max(axis=0)[32, 32] == 100, f"{vol.max(axis=0)[32,32]}")
check("DIC-05 volume MIP axial corner -1024", vol.max(axis=0)[0, 0] == -1024, f"{vol.max(axis=0)[0,0]}")
check("DIC-05 volume MinIP axial centre -1024", vol.min(axis=0)[32, 32] == -1024, f"{vol.min(axis=0)[32,32]}")
check("DIC-05 volume AvgIP axial centre -40.5 (+-0.5)", abs(vol.mean(axis=0)[32, 32] - (-40.5)) <= 0.5, f"{vol.mean(axis=0)[32,32]:.4f}")
check("DIC-05 volume AvgIP axial (32,42) -977.1667 (+-0.5)", abs(vol.mean(axis=0)[32, 42] - (-977.1666667)) <= 0.5, f"{vol.mean(axis=0)[32,42]:.4f}")
check("DIC-05 volume AvgIP coronal centre -655.1875 (+-0.5)", abs(vol.mean(axis=1)[12, 32] - (-655.1875)) <= 0.5, f"{vol.mean(axis=1)[12,32]:.4f}")
check("DIC-05 volume rescale 1/-1024 all slices",
      all(float(ds.RescaleSlope) == 1 and float(ds.RescaleIntercept) == -1024 for ds in dss), "all 1/-1024")

# ---------------------------------------------------------------- 6. bad geometry (verify the defect is really in the files)
exp = {"bad-spacing": [0.0, 1.0, 2.2, 3.2, 4.2], "bad-gap": [0.0, 1.0, 2.0, 4.0, 5.0],
       "bad-iop": None, "bad-duplicate": [0.0, 1.0, 2.0, 2.0, 3.0], "bad-missing": None}
for name, zexp in exp.items():
    dss, _ = load(os.path.join(DS, "synthetic-volume-bad-geometry", name))
    zs = sorted(float(ds.ImagePositionPatient[2]) for ds in dss)
    if zexp is not None:
        check(f"DIC-06 {name} z positions as documented", zs == zexp, zs)
    if name == "bad-iop":
        iops = [tuple(map(float, ds.ImageOrientationPatient)) for ds in dss]
        check("DIC-06 bad-iop slice 4 IOP differs", len(set(iops)) == 2, f"{len(set(iops))} distinct IOPs")
    if name == "bad-missing":
        has_iop = [("ImageOrientationPatient" in ds) for ds in dss]
        check("DIC-06 bad-missing exactly one slice lacks IOP", has_iop.count(False) == 1, has_iop)

# ---------------------------------------------------------------- 7. shifted series
dss, _ = load(os.path.join(DS, "synthetic-volume-shifted"))
check("DIC-07 shifted 24 slices", len(dss) == 24, f"{len(dss)}")
orig = np.array(GT["volume_phantom"]["image_position_patient_origin"], float)
sh = np.array(GT["volume_phantom_shifted"]["image_position_patient_origin"], float)
check("DIC-07 shifted origin delta = (+5,-2,+3) mm", list(sh - orig) == [5.0, -2.0, 3.0], list(sh - orig))
vol2 = np.stack([hu(ds) for ds in sorted(dss, key=lambda d: float(d.ImagePositionPatient[2]))])
check("DIC-07 shifted sphere voxels 4169", int((vol2 == 100).sum()) == 4169, f"n={int((vol2 == 100).sum())}")

# ---------------------------------------------------------------- 8. large series + comparison
dss, _ = load(os.path.join(DS, "synthetic-large-series"))
check("DIC-08 large series 200 slices 64x64", len(dss) == 200, f"{len(dss)}")
zs = sorted(float(ds.ImagePositionPatient[2]) for ds in dss)
check("DIC-08 large series z -100..+99 step 1.0", zs == list(range(-100, 100)), f"z={zs[0]}..{zs[-1]}")
for side in ("current", "prior"):
    dss, _ = load(os.path.join(DS, "synthetic-comparison", side))
    check(f"DIC-09 comparison {side} 3 slices, PatientID VIARA-CMP-001",
          len(dss) == 3 and str(dss[0].PatientID) == "VIARA-CMP-001", f"{len(dss)} slices {dss[0].PatientID}")
    check(f"DIC-09 comparison {side} FoR shared",
          str(dss[0].FrameOfReferenceUID) == GT["comparison"]["current"]["frame_of_reference_uid"], str(dss[0].FrameOfReferenceUID)[:20])

failed = [r for r in results if not r[1]]
print(f"\n==== {len(results) - len(failed)}/{len(results)} independent decode checks passed ====")
if failed:
    print("FAILED:", ", ".join(f[0] for f in failed))
    sys.exit(1)
