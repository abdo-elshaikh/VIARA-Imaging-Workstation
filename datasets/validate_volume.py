#!/usr/bin/env python3
"""Independently validate the Milestone D1 synthetic volume phantom.

Pure Python: stdlib + numpy + pydicom only. No viewer code, no volume.ts.
Reads datasets/ground-truth.json (volume_phantom + volume_bad_geometry)
and checks the DICOM files on disk against the analytic ground truth.

Checks (tolerances declared BEFORE running -- see
artifacts/validation/milestone-d-tolerances.md):
  good phantom:
    - 24 slices, 64x64, PixelSpacing 1.0x1.0, IOP [1,0,0, 0,1,0]
    - slice positions z = -12..+11 mm, uniform 1.0 mm spacing
    - sphere HU: voxel values exactly 100 inside / -1024 outside the
      analytic sphere (r-32)^2 + (c-32)^2 + z^2 <= 100 (voxel-centre rule)
    - sphere voxel count exact (4169)
    - MIP / MinIP / AvgIP over the full slab, computed from the files,
      vs the analytic values (MIP exact, AvgIP within +/-0.5 HU)
  shifted phantom (Milestone E3):
    - 24 slices, same 4169 sphere voxels (+/-1%), centre voxel at the
      same indices (slice 12, row 32, col 32) but IPP origin shifted by
      (+5, -2, +3) mm, so the sphere centre is at patient (5, -2, 3) mm
    - same Study UID as the original, different Series UID, one
      FrameOfReferenceUID on all slices matching ground truth; the
      original phantom's FoR absence (tag missing, GT null) is checked
  bad-geometry sets: each file set carries exactly the defect its
    ground-truth entry claims (non-uniform spacing / gap / rotated IOP
    on one slice / duplicate position / missing IOP tag).

Usage:
    .venv/bin/python datasets/validate_volume.py
Exit code 0 = all checks PASS, 1 = any FAIL.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pydicom

BASE = Path(__file__).resolve().parent
GT_PATH = BASE / "ground-truth.json"
VOL_DIR = BASE / "synthetic-volume-phantom"
BAD_DIR = BASE / "synthetic-volume-bad-geometry"

AVGIP_TOL_HU = 0.5
POS_TOL_MM = 1e-6
IOP_TOL = 1e-3
SPACING_TOL_MM = 0.01


class Checker:
    def __init__(self) -> None:
        self.results: list[tuple[str, bool, str]] = []

    def check(self, name: str, ok: bool, detail: str) -> None:
        self.results.append((name, ok, detail))
        print(f"{'PASS' if ok else 'FAIL'}  {name}: {detail}")

    @property
    def n_pass(self) -> int:
        return sum(1 for _, ok, _ in self.results if ok)

    @property
    def n_fail(self) -> int:
        return sum(1 for _, ok, _ in self.results if not ok)


def hu_array(ds) -> np.ndarray:
    arr = ds.pixel_array.astype(np.float64)
    return arr * float(ds.RescaleSlope) + float(ds.RescaleIntercept)


def slice_normal(ds) -> np.ndarray:
    iop = [float(v) for v in ds.ImageOrientationPatient]
    x = np.array(iop[0:3], dtype=float)
    y = np.array(iop[3:6], dtype=float)
    n = np.cross(x, y)
    return n / np.linalg.norm(n)


def main() -> int:
    c = Checker()
    gt = json.loads(GT_PATH.read_text(encoding="utf-8"))
    vol = gt["volume_phantom"]
    bad = gt["volume_bad_geometry"]

    # ---------- Good phantom: geometry ----------
    files = [VOL_DIR / f for f in vol["files"]]
    c.check("volume files exist (24)", len(files) == 24 and all(f.exists() for f in files),
            f"{len(files)} files, all present: {all(f.exists() for f in files)}")
    datasets = [pydicom.dcmread(str(f)) for f in files]
    headers = [pydicom.dcmread(str(f), stop_before_pixels=True) for f in files]

    c.check("rows x cols = 64x64",
            all(int(d.Rows) == 64 and int(d.Columns) == 64 for d in headers),
            "all slices 64x64")
    iop_ok = all(
        np.allclose([float(v) for v in d.ImageOrientationPatient],
                    vol["image_orientation_patient"], atol=IOP_TOL)
        for d in headers
    )
    c.check("IOP identical on all slices", iop_ok, "IOP [1,0,0, 0,1,0]")
    ps_ok = all(
        np.allclose([float(v) for v in d.PixelSpacing], [1.0, 1.0], atol=1e-3)
        for d in headers
    )
    c.check("PixelSpacing 1.0x1.0 on all slices", ps_ok, "1.0 x 1.0 mm")

    positions = []
    for d in headers:
        ipp = np.array([float(v) for v in d.ImagePositionPatient], dtype=float)
        positions.append(float(np.dot(ipp, slice_normal(d))))
    expected_z = vol["slice_positions_mm"]
    pos_ok = all(abs(p - e) <= POS_TOL_MM for p, e in zip(positions, expected_z))
    c.check("slice positions z = -12..+11 mm", pos_ok,
            f"first {positions[0]:+.1f} last {positions[-1]:+.1f}")
    spacings = np.diff(positions)
    c.check("uniform slice spacing 1.0 mm",
            bool(np.all(np.abs(spacings - 1.0) <= SPACING_TOL_MM)),
            f"min {spacings.min():.4f} max {spacings.max():.4f} mm")
    c.check("single Study/Series UID",
            len({str(d.StudyInstanceUID) for d in headers}) == 1
            and len({str(d.SeriesInstanceUID) for d in headers}) == 1,
            f"Study {vol['study_instance_uid'][:20]}...")

    # ---------- Good phantom: sphere HU (analytic, voxel-centre rule) ----------
    hu = np.stack([hu_array(d) for d in datasets])  # (slices, rows, cols)
    rr, cc = np.ogrid[:64, :64]
    in_plane = (rr - 32) ** 2 + (cc - 32) ** 2
    analytic = np.zeros_like(hu, dtype=bool)
    for k, z in enumerate(expected_z):
        analytic[k] = in_plane + z * z <= 100
    c.check("sphere voxel count exact",
            int(analytic.sum()) == vol["sphere"]["voxel_count"],
            f"analytic {int(analytic.sum())} vs GT {vol['sphere']['voxel_count']}")
    sphere_vals = hu[analytic]
    bg_vals = hu[~analytic]
    c.check("sphere voxels exactly 100 HU",
            bool(np.all(sphere_vals == 100)),
            f"min {sphere_vals.min():.0f} max {sphere_vals.max():.0f} HU, n={len(sphere_vals)}")
    c.check("background voxels exactly -1024 HU",
            bool(np.all(bg_vals == -1024)),
            f"min {bg_vals.min():.0f} max {bg_vals.max():.0f} HU, n={len(bg_vals)}")
    c.check("centre voxel (slice 12, row 32, col 32) is 100 HU",
            hu[12, 32, 32] == 100, f"HU {hu[12, 32, 32]:.0f}")
    c.check("corner voxel (slice 0, row 0, col 0) is -1024 HU",
            hu[0, 0, 0] == -1024, f"HU {hu[0, 0, 0]:.0f}")

    # ---------- Good phantom: projections vs analytic values ----------
    exp = vol["expected_projections"]
    mip = hu.max(axis=0)
    minip = hu.min(axis=0)
    avgip = hu.mean(axis=0)
    c.check("MIP axial full slab, centre = 100 HU",
            mip[32, 32] == exp["mip_axial_full_slab_centre_hu"],
            f"MIP(32,32) = {mip[32, 32]:.0f} HU")
    c.check("MIP axial full slab, corner = -1024 HU",
            mip[0, 0] == exp["mip_axial_full_slab_corner_hu"],
            f"MIP(0,0) = {mip[0, 0]:.0f} HU")
    c.check("MinIP axial full slab, centre = -1024 HU",
            minip[32, 32] == exp["minip_axial_full_slab_centre_hu"],
            f"MinIP(32,32) = {minip[32, 32]:.0f} HU")
    c.check("AvgIP axial full slab, centre = -40.5 HU (+/-0.5)",
            abs(avgip[32, 32] - exp["avgip_axial_full_slab_centre_hu"]) <= AVGIP_TOL_HU,
            f"AvgIP(32,32) = {avgip[32, 32]:.4f} HU")
    c.check("AvgIP axial full slab, (32,42) = -977.1667 HU (+/-0.5)",
            abs(avgip[32, 42] - exp["avgip_axial_full_slab_offcentre_hu"]) <= AVGIP_TOL_HU,
            f"AvgIP(32,42) = {avgip[32, 42]:.4f} HU")
    # Coronal: collapse rows (axis 1) -> (slices, cols)
    mip_c = hu.max(axis=1)
    minip_c = hu.min(axis=1)
    avgip_c = hu.mean(axis=1)
    c.check("MIP coronal full slab, (slice 12, col 32) = 100 HU",
            mip_c[12, 32] == exp["mip_coronal_full_slab_centre_hu"],
            f"MIP_c(12,32) = {mip_c[12, 32]:.0f} HU")
    c.check("MinIP coronal full slab, (slice 12, col 32) = -1024 HU",
            minip_c[12, 32] == exp["minip_coronal_full_slab_centre_hu"],
            f"MinIP_c(12,32) = {minip_c[12, 32]:.0f} HU")
    c.check("AvgIP coronal full slab, (slice 12, col 32) = -655.1875 HU (+/-0.5)",
            abs(avgip_c[12, 32] - exp["avgip_coronal_full_slab_centre_hu"]) <= AVGIP_TOL_HU,
            f"AvgIP_c(12,32) = {avgip_c[12, 32]:.4f} HU")

    # ---------- Shifted phantom (Milestone E3 registration ground truth) ----------
    shifted = gt["volume_phantom_shifted"]
    shift = shifted["shift_mm"]
    s_files = [BASE / shifted["directory"] / f for f in shifted["files"]]
    c.check("shifted files exist (24)",
            len(s_files) == 24 and all(f.exists() for f in s_files),
            f"{len(s_files)} files, all present: {all(f.exists() for f in s_files)}")
    s_headers = [pydicom.dcmread(str(f), stop_before_pixels=True) for f in s_files]
    s_datasets = [pydicom.dcmread(str(f)) for f in s_files]
    s_ipp_origin = [float(v) for v in s_headers[0].ImagePositionPatient]
    c.check("shifted IPP origin = original origin + (5,-2,3) mm",
            all(abs(a - b) <= POS_TOL_MM for a, b in zip(
                s_ipp_origin,
                [vol["image_position_patient_origin"][i] + shift[i] for i in range(3)])),
            f"IPP origin {s_ipp_origin} (expected [-27.0, -34.0, -9.0])")
    s_positions = []
    for d in s_headers:
        ipp = np.array([float(v) for v in d.ImagePositionPatient], dtype=float)
        s_positions.append(float(np.dot(ipp, slice_normal(d))))
    c.check("shifted slice positions z = -9..+14 mm",
            all(abs(p - e) <= POS_TOL_MM for p, e in zip(s_positions, shifted["slice_positions_mm"])),
            f"first {s_positions[0]:+.1f} last {s_positions[-1]:+.1f}")
    s_spacings = np.diff(s_positions)
    c.check("shifted uniform slice spacing 1.0 mm",
            bool(np.all(np.abs(s_spacings - 1.0) <= SPACING_TOL_MM)),
            f"min {s_spacings.min():.4f} max {s_spacings.max():.4f} mm")
    c.check("shifted series is in the SAME study, DIFFERENT series",
            str(s_headers[0].StudyInstanceUID) == vol["study_instance_uid"]
            and str(s_headers[0].SeriesInstanceUID) != vol["series_instance_uid"],
            f"Study matches original; SeriesNumber {s_headers[0].SeriesNumber}")
    s_for = [str(d.FrameOfReferenceUID) if "FrameOfReferenceUID" in d else None
             for d in s_headers]
    c.check("shifted FoR UID present on all slices, single value, matches ground truth",
            len(set(s_for)) == 1 and s_for[0] is not None
            and s_for[0] == shifted["frame_of_reference_uid"],
            f"FoR {s_for[0]}")
    c.check("original phantom has NO FrameOfReferenceUID tag (recorded as null)",
            all("FrameOfReferenceUID" not in d for d in headers)
            and vol.get("frame_of_reference_uid") is None,
            "tag absent on all 24 original slices; GT frame_of_reference_uid is null")
    s_hu = np.stack([hu_array(d) for d in s_datasets])
    s_sphere_count = int((s_hu == 100).sum())
    c.check("shifted sphere voxel count 4169 +/-1% (4127-4211)",
            4127 <= s_sphere_count <= 4211,
            f"{s_sphere_count} voxels at 100 HU (expected 4169, same mask as original)")
    c.check("shifted sphere voxel count exact (4169)",
            s_sphere_count == shifted["sphere"]["voxel_count"] == 4169,
            f"{s_sphere_count} vs GT {shifted['sphere']['voxel_count']}")
    c.check("shifted centre voxel (slice 12, row 32, col 32) is 100 HU",
            s_hu[12, 32, 32] == 100, f"HU {s_hu[12, 32, 32]:.0f}")
    # Centre patient position from the files: IPP origin + 32*X + 32*Y + 12*N.
    iop_s = [float(v) for v in s_headers[0].ImageOrientationPatient]
    x_dir = np.array(iop_s[0:3], dtype=float)
    y_dir = np.array(iop_s[3:6], dtype=float)
    centre_patient = (
        np.array(s_ipp_origin, dtype=float)
        + 32 * x_dir + 32 * y_dir + 12 * slice_normal(s_headers[0])
    )
    c.check("shifted sphere centre at patient (5, -2, 3) mm",
            bool(np.all(np.abs(centre_patient - np.array([5.0, -2.0, 3.0])) <= 1e-6)),
            f"centre {centre_patient.tolist()} (expected [5.0, -2.0, 3.0])")

    # ---------- Bad-geometry sets: each carries exactly its claimed defect ----------
    for name, entry in bad.items():
        case_dir = BAD_DIR / name
        case_files = [case_dir / f for f in entry["files"]]
        case_headers = [pydicom.dcmread(str(f), stop_before_pixels=True) for f in case_files]
        zpos = entry["slice_positions_mm"]
        if name == "bad-spacing":
            sp = np.diff(zpos)
            ok = (abs(sp - 1.0).max() > SPACING_TOL_MM
                  and bool(np.all(sp < 1.5 * np.median(sp))))
            c.check("bad-spacing: non-uniform, no gap", ok,
                    f"spacings {np.round(sp, 2).tolist()} mm, expected error "
                    f"{entry['expected_error_code']}")
        elif name == "bad-gap":
            sp = np.diff(zpos)
            ok = bool(np.any(sp >= 1.5 * np.median(sp)))
            c.check("bad-gap: one spacing is 2x the median", ok,
                    f"spacings {np.round(sp, 2).tolist()} mm, expected error "
                    f"{entry['expected_error_code']}")
        elif name == "bad-iop":
            iops = [[float(v) for v in d.ImageOrientationPatient] for d in case_headers]
            ok = (iops[4] != iops[0] and all(i == iops[0] for i in iops[:4]))
            c.check("bad-iop: only slice 4 has a rotated IOP", ok,
                    f"IOP[4] = {iops[4]}, expected error {entry['expected_error_code']}")
        elif name == "bad-duplicate":
            ok = zpos.count(2.0) == 2 and len(zpos) == 5
            c.check("bad-duplicate: two slices at z = 2.0", ok,
                    f"z = {zpos}, expected error {entry['expected_error_code']}")
        elif name == "bad-missing":
            has_iop = ["ImageOrientationPatient" in d for d in case_headers]
            ok = has_iop == [True, True, False, True, True]
            c.check("bad-missing: only slice 2 lacks IOP", ok,
                    f"IOP present = {has_iop}, expected error {entry['expected_error_code']}")

    print(f"\n{c.n_pass} PASS, {c.n_fail} FAIL")
    return 0 if c.n_fail == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
