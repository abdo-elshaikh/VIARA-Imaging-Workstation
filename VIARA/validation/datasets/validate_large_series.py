#!/usr/bin/env python3
"""Independently validate the Milestone F4 synthetic large series.

Pure Python: stdlib + numpy + pydicom only. No viewer code.
Reads datasets/ground-truth.json ("large_series") and checks the
DICOM files on disk against the analytic ground truth.

Checks (tolerances declared BEFORE running -- see
artifacts/validation/milestone-f-tolerances.md):
  - 200 slices, 64x64, PixelSpacing 1.0x1.0, IOP [1,0,0, 0,1,0]
  - slice positions z = -100..+99 mm, uniform 1.0 mm spacing
  - single Study/Series UID across all slices
  - sphere HU: voxel values exactly 100 inside / -1024 outside the
    analytic sphere (r-32)^2 + (c-32)^2 + z^2 <= 100 (voxel-centre rule)
  - sphere voxel count exact (4169, same analytic sphere as the
    Milestone D volume phantom)
  - centre voxel (slice 100, row 32, col 32) is 100 HU; a corner voxel
    and the first/last slices are uniform background (-1024 HU)

Usage:
    .venv/bin/python datasets/validate_large_series.py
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
LARGE_DIR = BASE / "synthetic-large-series"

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
    large = gt["large_series"]

    files = [LARGE_DIR / f for f in large["files"]]
    c.check("large-series files exist (200)",
            len(files) == 200 and all(f.exists() for f in files),
            f"{len(files)} files, all present: {all(f.exists() for f in files)}")
    headers = [pydicom.dcmread(str(f), stop_before_pixels=True) for f in files]
    datasets = [pydicom.dcmread(str(f)) for f in files]

    c.check("rows x cols = 64x64",
            all(int(d.Rows) == 64 and int(d.Columns) == 64 for d in headers),
            "all slices 64x64")
    iop_ok = all(
        np.allclose([float(v) for v in d.ImageOrientationPatient],
                    large["image_orientation_patient"], atol=IOP_TOL)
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
    expected_z = large["slice_positions_mm"]
    pos_ok = all(abs(p - e) <= POS_TOL_MM for p, e in zip(positions, expected_z))
    c.check("slice positions z = -100..+99 mm", pos_ok,
            f"first {positions[0]:+.1f} last {positions[-1]:+.1f}")
    spacings = np.diff(positions)
    c.check("uniform slice spacing 1.0 mm",
            bool(np.all(np.abs(spacings - 1.0) <= SPACING_TOL_MM)),
            f"min {spacings.min():.4f} max {spacings.max():.4f} mm")
    c.check("single Study/Series UID",
            len({str(d.StudyInstanceUID) for d in headers}) == 1
            and len({str(d.SeriesInstanceUID) for d in headers}) == 1,
            f"Study {large['study_instance_uid'][:20]}...")
    c.check("Study/Series UIDs match ground truth",
            str(headers[0].StudyInstanceUID) == large["study_instance_uid"]
            and str(headers[0].SeriesInstanceUID) == large["series_instance_uid"],
            "UIDs read back match GT")

    # ---------- Sphere HU (analytic, voxel-centre rule) ----------
    hu = np.stack([hu_array(d) for d in datasets])  # (slices, rows, cols)
    rr, cc = np.ogrid[:64, :64]
    in_plane = (rr - 32) ** 2 + (cc - 32) ** 2
    analytic = np.zeros_like(hu, dtype=bool)
    for k, z in enumerate(expected_z):
        analytic[k] = in_plane + z * z <= 100
    c.check("sphere voxel count exact",
            int(analytic.sum()) == large["sphere"]["voxel_count"],
            f"analytic {int(analytic.sum())} vs GT {large['sphere']['voxel_count']}")
    c.check("sphere voxel count is 4169 (same analytic sphere as volume phantom)",
            int(analytic.sum()) == 4169,
            f"{int(analytic.sum())} voxels")
    sphere_vals = hu[analytic]
    bg_vals = hu[~analytic]
    c.check("sphere voxels exactly 100 HU",
            bool(np.all(sphere_vals == 100)),
            f"min {sphere_vals.min():.0f} max {sphere_vals.max():.0f} HU, n={len(sphere_vals)}")
    c.check("background voxels exactly -1024 HU",
            bool(np.all(bg_vals == -1024)),
            f"min {bg_vals.min():.0f} max {bg_vals.max():.0f} HU, n={len(bg_vals)}")
    c.check("centre voxel (slice 100, row 32, col 32) is 100 HU",
            hu[100, 32, 32] == 100, f"HU {hu[100, 32, 32]:.0f}")
    c.check("corner voxel (slice 100, row 0, col 0) is -1024 HU",
            hu[100, 0, 0] == -1024, f"HU {hu[100, 0, 0]:.0f}")
    c.check("first and last slices are uniform background",
            bool(np.all(hu[0] == -1024)) and bool(np.all(hu[-1] == -1024)),
            "slices 0 and 199 all -1024 HU")

    print(f"\n{c.n_pass} PASS, {c.n_fail} FAIL")
    return 0 if c.n_fail == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
