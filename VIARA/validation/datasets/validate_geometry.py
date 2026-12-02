#!/usr/bin/env python3
"""Validate measurement geometry of the VIARA synthetic CT phantom.

Pure Python: stdlib + numpy + pydicom only. No rendering engine, no viewer.

Checks (tolerances defined BEFORE running -- see ground-truth.json):
  distance: +/- max(0.5 mm, 1% of expected)
  angle:    +/- 0.5 degrees
  WW/WL / rescale mapping: exact for uncompressed data
  ROI HU (mean/stddev) and ROI pixel counts: exact (uniform regions,
  integer HU, pixel-centre inclusion rule shared with
  apps/viewer/src/lib/measurements.ts: ellipse
  ((r-cr)/ry)^2+((c-cc)/rx)^2 <= 1; rect |r-cr|<=ry and |c-cc|<=rx)
  isolation: PatientName equal, PatientIDs / Study UIDs / Series UIDs
  differ, marker HU exact per study

Stack ordering is by geometry: Image Position Patient projected onto the
slice normal (cross(X, Y)), NOT by filename, Instance Number, or Slice
Location alone (ADR-004).

Distance/angle use the ADR-004 formula:
  P(r, c) = S + c * colSpacing * X + r * rowSpacing * Y
  (zero-based indices, pixel-centre convention)

Marker centroids are measured from the pixel data (threshold + clustering
around the nominal centres), not assumed from the nominal coordinates.

Usage:
    .venv/bin/python datasets/validate_geometry.py
Exit code 0 = all checks PASS, 1 = any FAIL.
"""
from __future__ import annotations

import json
import math
import sys
from pathlib import Path

import numpy as np
import pydicom

BASE = Path(__file__).resolve().parent
GT_PATH = BASE / "ground-truth.json"
MAIN_DIR = BASE / "synthetic-ct-phantom"
OBLIQUE_DIR = BASE / "synthetic-ct-oblique"
ROI_DIR = BASE / "synthetic-roi-phantom"
ISO_DIR = BASE / "synthetic-isolation"

DIST_TOL_MM = 0.5        # or 1% of expected, whichever is larger
DIST_TOL_FRAC = 0.01
ANGLE_TOL_DEG = 0.5
CENTROID_TOL_PX = 0.5


def dist_tol(expected: float) -> float:
    return max(DIST_TOL_MM, DIST_TOL_FRAC * abs(expected))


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


def patient_point(ds, r: float, c: float) -> np.ndarray:
    s = np.array([float(v) for v in ds.ImagePositionPatient], dtype=float)
    iop = [float(v) for v in ds.ImageOrientationPatient]
    x = np.array(iop[0:3], dtype=float)   # row direction
    y = np.array(iop[3:6], dtype=float)   # column direction
    row_spacing, col_spacing = [float(v) for v in ds.PixelSpacing]
    return s + c * col_spacing * x + r * row_spacing * y


def slice_normal(ds) -> np.ndarray:
    iop = [float(v) for v in ds.ImageOrientationPatient]
    x = np.array(iop[0:3], dtype=float)
    y = np.array(iop[3:6], dtype=float)
    n = np.cross(x, y)
    return n / np.linalg.norm(n)


def centroid_near(arr: np.ndarray, centre: tuple[int, int], radius: int = 10) -> tuple[float, float, int]:
    """Centroid of bright pixels (stored >= 500) within `radius` px of centre."""
    r0, c0 = centre
    r_lo, r_hi = max(0, r0 - radius), min(arr.shape[0], r0 + radius + 1)
    c_lo, c_hi = max(0, c0 - radius), min(arr.shape[1], c0 + radius + 1)
    sub = arr[r_lo:r_hi, c_lo:c_hi]
    mask = sub >= 500
    count = int(mask.sum())
    if count == 0:
        raise ValueError(f"no bright pixels near {centre}")
    rr, cc = np.nonzero(mask)
    # intensity-weighted centroid (all marker pixels have equal value, so
    # this equals the unweighted centroid)
    w = sub[mask].astype(float)
    cr = float((rr * w).sum() / w.sum()) + r_lo
    cc_ = float((cc * w).sum() / w.sum()) + c_lo
    return cr, cc_, count


def angle_deg(p_vertex: np.ndarray, p1: np.ndarray, p2: np.ndarray) -> float:
    v1 = p1 - p_vertex
    v2 = p2 - p_vertex
    cosang = float(np.dot(v1, v2) / (np.linalg.norm(v1) * np.linalg.norm(v2)))
    return math.degrees(math.acos(max(-1.0, min(1.0, cosang))))


def hu_array(ds) -> np.ndarray:
    """Pixel data converted to HU (exact integer arithmetic, slope 1)."""
    return ds.pixel_array.astype(np.int64) * int(ds.RescaleSlope) + int(ds.RescaleIntercept)


def roi_stats(hu: np.ndarray, kind: str, cr: float, cc: float, rx: float, ry: float) -> dict:
    """ROI stats with the SAME pixel-centre inclusion rule as
    measurements.ts computeRoiStats (ellipse/rect, population stddev)."""
    rows, cols = hu.shape
    rr, cc_grid = np.ogrid[:rows, :cols]
    if kind == "ellipse":
        mask = ((rr - cr) / ry) ** 2 + ((cc_grid - cc) / rx) ** 2 <= 1
    elif kind == "rect":
        mask = (np.abs(rr - cr) <= ry) & (np.abs(cc_grid - cc) <= rx)
    else:
        raise ValueError(f"unknown ROI kind {kind!r}")
    vals = hu[mask].astype(float)
    count = int(vals.size)
    if count == 0:
        return {"count": 0, "min": None, "max": None, "mean": None,
                "stddev": None, "median": None}
    return {
        "count": count,
        "min": float(vals.min()),
        "max": float(vals.max()),
        "mean": float(vals.mean()),
        "stddev": float(vals.std(ddof=0)),  # population stddev
        "median": float(np.median(vals)),
    }


def main() -> int:
    ck = Checker()
    gt = json.loads(GT_PATH.read_text(encoding="utf-8"))

    # ---- Load main series ----
    files = sorted(MAIN_DIR.glob("*.dcm"))
    ck.check("main series file count", len(files) == 5,
             f"found {len(files)}, expected 5")
    if len(files) != 5:
        print(f"SUMMARY: {ck.n_pass} PASS, {ck.n_fail} FAIL")
        return 1
    datasets = [pydicom.dcmread(str(f)) for f in files]

    # ---- Sort by geometry: IPP projected onto slice normal ----
    normals = [slice_normal(d) for d in datasets]
    ck.check("slice normals consistent",
             all(np.allclose(n, normals[0], atol=1e-9) for n in normals),
             f"normal = {normals[0].tolist()}")
    normal = normals[0]
    order = sorted(range(len(datasets)),
                   key=lambda i: float(np.dot(
                       np.array([float(v) for v in datasets[i].ImagePositionPatient]),
                       normal)))
    ordered = [datasets[i] for i in order]
    ordered_names = [files[i].name for i in order]
    expected_order = gt["expected_stack_order_by_geometry"]
    ck.check("stack order by geometry (IPP . normal)",
             ordered_names == expected_order,
             f"ordered = {ordered_names}, expected = {expected_order}")

    z_vals = [float(np.dot(np.array([float(v) for v in d.ImagePositionPatient]), normal))
              for d in ordered]
    ck.check("slice z positions",
             np.allclose(z_vals, gt["slices_z_mm"], atol=1e-6),
             f"z = {z_vals}, expected = {gt['slices_z_mm']}")
    dz = np.diff(z_vals)
    ck.check("slice spacing uniform 2.0 mm",
             np.allclose(dz, 2.0, atol=1e-6),
             f"dz = {dz.tolist()}")

    # ---- Header / geometry tags (all slices) ----
    d0 = ordered[0]
    ck.check("Transfer Syntax Implicit VR LE (uncompressed)",
             str(d0.file_meta.TransferSyntaxUID) == "1.2.840.10008.1.2",
             f"TransferSyntaxUID = {d0.file_meta.TransferSyntaxUID}")
    ck.check("SOP Class CT Image Storage",
             str(d0.SOPClassUID) == "1.2.840.10008.5.1.4.1.1.2",
             f"SOPClassUID = {d0.SOPClassUID}")
    ck.check("Study/Series UID consistent across slices",
             len({str(d.StudyInstanceUID) for d in datasets}) == 1
             and len({str(d.SeriesInstanceUID) for d in datasets}) == 1
             and str(d0.StudyInstanceUID) == gt["study_instance_uid"]
             and str(d0.SeriesInstanceUID) == gt["series"]["main"]["series_instance_uid"],
             f"Study = {d0.StudyInstanceUID}, Series = {d0.SeriesInstanceUID}")
    ck.check("PatientID / PatientName",
             str(d0.PatientID) == "VIARA-PHANTOM-001"
             and str(d0.PatientName) == "Phantom^Test",
             f"PatientID = {d0.PatientID}, PatientName = {d0.PatientName}")
    for d in ordered:
        pass  # per-slice tag checks below use the middle slice + all-slice loop
    all_tags_ok = all(
        int(d.Rows) == 256 and int(d.Columns) == 256
        and int(d.BitsAllocated) == 16 and int(d.PixelRepresentation) == 0
        and str(d.PhotometricInterpretation) == "MONOCHROME2"
        and str(d.Modality) == "CT"
        and np.allclose([float(v) for v in d.PixelSpacing], [0.5, 0.5])
        and np.allclose([float(v) for v in d.ImageOrientationPatient], [1, 0, 0, 0, 1, 0])
        and float(d.SliceThickness) == 2.0
        and float(d.RescaleSlope) == 1 and float(d.RescaleIntercept) == -1024
        for d in ordered
    )
    ck.check("per-slice tags (256x256, 16-bit unsigned, MONOCHROME2, CT, "
             "spacing 0.5x0.5, IOP [1,0,0,0,1,0], thickness 2.0, slope 1 / intercept -1024)",
             all_tags_ok, "all 5 slices match" if all_tags_ok else "mismatch on at least one slice")

    # ---- Pixel values: background + markers, rescale exactness ----
    mid = ordered[2]  # z = 0, middle slice
    arr = mid.pixel_array
    ck.check("middle slice is z=0",
             np.allclose([float(v) for v in mid.ImagePositionPatient], [0.0, 0.0, 0.0]),
             f"IPP = {[float(v) for v in mid.ImagePositionPatient]}")
    ck.check("pixel_array dtype / shape (uncompressed, lossless)",
             arr.dtype == np.uint16 and arr.shape == (256, 256),
             f"dtype = {arr.dtype}, shape = {arr.shape}")
    bg = arr[0, 0]
    bg_hu = int(bg) * int(mid.RescaleSlope) + int(mid.RescaleIntercept)
    ck.check("background HU",
             int(bg) == 0 and bg_hu == -1024,
             f"stored = {int(bg)}, HU = {bg_hu}, expected stored 0 / HU -1024")
    # Other slices must be pure background (no markers off the middle slice).
    other_clean = all(int(d.pixel_array.max()) == 0 for d in ordered if d is not mid)
    ck.check("non-middle slices are pure background",
             other_clean,
             "max stored value on slices 0,1,3,4 = 0" if other_clean else "bright pixels found off middle slice")

    # ---- Marker centroids (measured, not assumed) ----
    centroids: dict[str, tuple[float, float]] = {}
    for name, m in gt["markers_middle_slice_index_2"].items():
        centre = (int(m["row"]), int(m["col"]))
        cr, cc_, count = centroid_near(arr, centre)
        centroids[name] = (cr, cc_)
        err = math.hypot(cr - centre[0], cc_ - centre[1])
        ck.check(f"marker {name} centroid",
                 err <= CENTROID_TOL_PX and count == 29,
                 f"measured centroid = ({cr:.3f}, {cc_:.3f}) px, "
                 f"expected ({centre[0]}, {centre[1]}), error = {err:.3f} px, "
                 f"disk pixels = {count} (expected 29 for r=3)")
        # marker HU at the centre pixel
        hu = int(arr[centre]) * int(mid.RescaleSlope) + int(mid.RescaleIntercept)
        ck.check(f"marker {name} HU",
                 int(arr[centre]) == 1100 and hu == 76,
                 f"stored = {int(arr[centre])}, HU = {hu}, expected stored 1100 / HU 76")

    # ---- Distance AB in patient space (ADR-004 formula) ----
    pa = patient_point(mid, *centroids["A"])
    pb = patient_point(mid, *centroids["B"])
    pc = patient_point(mid, *centroids["C"])
    dist_ab = float(np.linalg.norm(pb - pa))
    exp_dist = float(gt["expected_distance_AB_mm"])
    tol = dist_tol(exp_dist)
    ck.check("distance A-B (patient space)",
             abs(dist_ab - exp_dist) <= tol,
             f"actual = {dist_ab:.4f} mm, expected = {exp_dist:.4f} mm, "
             f"tolerance = +/-{tol:.4f} mm, error = {dist_ab - exp_dist:+.4f} mm")
    ck.check("distance A-B (raw pixel count sanity)",
             abs((centroids["B"][1] - centroids["A"][1]) * 0.5 - exp_dist) <= tol,
             f"delta-col = {centroids['B'][1] - centroids['A'][1]:.3f} px * 0.5 mm = "
             f"{(centroids['B'][1] - centroids['A'][1]) * 0.5:.4f} mm")

    # ---- Angle at A between B and C ----
    ang = angle_deg(pa, pb, pc)
    exp_ang = float(gt["expected_angle_at_A_deg"])
    ck.check("angle at A between B and C",
             abs(ang - exp_ang) <= ANGLE_TOL_DEG,
             f"actual = {ang:.4f} deg, expected = {exp_ang:.4f} deg, "
             f"tolerance = +/-{ANGLE_TOL_DEG} deg, error = {ang - exp_ang:+.4f} deg")

    # ---- WW/WL mapping exactness (uncompressed) ----
    # Rescale is exact integer arithmetic; verify on every distinct stored value.
    stored_vals = np.unique(arr)
    hu_vals = stored_vals.astype(np.int64) * int(mid.RescaleSlope) + int(mid.RescaleIntercept)
    exact = set(zip(stored_vals.tolist(), hu_vals.tolist())) == {(0, -1024), (1100, 76)}
    ck.check("WW/WL + rescale mapping exact (stored -> HU)",
             exact,
             f"stored->HU pairs = {sorted(zip(stored_vals.tolist(), hu_vals.tolist()))}, "
             f"expected [(0, -1024), (1100, 76)]")
    ck.check("Window Center/Width tags present",
             int(mid.WindowCenter) == 40 and int(mid.WindowWidth) == 400,
             f"WC = {mid.WindowCenter}, WW = {mid.WindowWidth}")

    # ---- Oblique / anisotropic variant (if present) ----
    obl_files = sorted(OBLIQUE_DIR.glob("*.dcm"))
    if obl_files:
        od = pydicom.dcmread(str(obl_files[0]))
        oarr = od.pixel_array
        ck.check("oblique: Pixel Spacing [0.5, 1.0] mm",
                 np.allclose([float(v) for v in od.PixelSpacing], [0.5, 1.0]),
                 f"PixelSpacing = {[float(v) for v in od.PixelSpacing]}")
        ck.check("oblique: IOP 45-degree in-plane",
                 np.allclose([float(v) for v in od.ImageOrientationPatient],
                             gt["series"]["oblique_anisotropic"]["image_orientation_patient"], atol=1e-6),
                 f"IOP = {[float(v) for v in od.ImageOrientationPatient]}")
        ck.check("oblique: same Study UID, different Series UID",
                 str(od.StudyInstanceUID) == gt["study_instance_uid"]
                 and str(od.SeriesInstanceUID) == gt["series"]["oblique_anisotropic"]["series_instance_uid"]
                 and str(od.SeriesInstanceUID) != gt["series"]["main"]["series_instance_uid"],
                 f"Study = {od.StudyInstanceUID}, Series = {od.SeriesInstanceUID}")
        ocent: dict[str, tuple[float, float]] = {}
        for name, m in gt["oblique_markers"].items():
            centre = (int(m["row"]), int(m["col"]))
            cr, cc_, count = centroid_near(oarr, centre)
            ocent[name] = (cr, cc_)
            err = math.hypot(cr - centre[0], cc_ - centre[1])
            ck.check(f"oblique marker {name} centroid",
                     err <= CENTROID_TOL_PX and count == 29,
                     f"measured = ({cr:.3f}, {cc_:.3f}) px, expected ({centre[0]}, {centre[1]}), "
                     f"error = {err:.3f} px, disk pixels = {count}")
        pd_ = patient_point(od, *ocent["D"])
        pe = patient_point(od, *ocent["E"])
        dist_de = float(np.linalg.norm(pe - pd_))
        exp_de = float(gt["expected_oblique_distance_DE_mm"])
        tol_de = dist_tol(exp_de)
        ck.check("oblique distance D-E (patient space, anisotropic + 45 deg)",
                 abs(dist_de - exp_de) <= tol_de,
                 f"actual = {dist_de:.4f} mm, expected = {exp_de:.4f} mm, "
                 f"tolerance = +/-{tol_de:.4f} mm, error = {dist_de - exp_de:+.4f} mm")
    else:
        ck.check("oblique variant present", False, "no files in synthetic-ct-oblique/")

    # ---- ROI phantom (Milestone B) ----
    roi_files = sorted(ROI_DIR.glob("*.dcm"))
    ck.check("roi phantom file count",
             len(roi_files) == 1,
             f"found {len(roi_files)}, expected 1")
    if roi_files and "roi_phantom" in gt:
        rg = gt["roi_phantom"]
        rd = pydicom.dcmread(str(roi_files[0]))
        ck.check("roi phantom tags (256x256, spacing 0.5x0.5, IOP axial, "
                 "slope 1 / intercept -1024, PatientID VIARA-ROI-001)",
                 int(rd.Rows) == 256 and int(rd.Columns) == 256
                 and np.allclose([float(v) for v in rd.PixelSpacing], [0.5, 0.5])
                 and np.allclose([float(v) for v in rd.ImageOrientationPatient], [1, 0, 0, 0, 1, 0])
                 and float(rd.RescaleSlope) == 1 and float(rd.RescaleIntercept) == -1024
                 and str(rd.PatientID) == "VIARA-ROI-001",
                 f"PatientID = {rd.PatientID}, PixelSpacing = {[float(v) for v in rd.PixelSpacing]}")
        ck.check("roi phantom Study/Series UID match ground truth",
                 str(rd.StudyInstanceUID) == rg["study_instance_uid"]
                 and str(rd.SeriesInstanceUID) == rg["series_instance_uid"]
                 and str(rd.SOPInstanceUID) == rg["sop_instance_uid"],
                 f"Study = {rd.StudyInstanceUID}")
        hu = hu_array(rd)
        bg = rg["expected_roi"]["background_ellipse"]
        s_bg = roi_stats(hu, bg["kind"], bg["centre_row"], bg["centre_col"], bg["rx"], bg["ry"])
        ck.check("roi: ellipse over background => mean -1024 HU, stddev 0 (exact)",
                 s_bg["mean"] == bg["expected_mean_hu"]
                 and s_bg["stddev"] == bg["expected_stddev_hu"],
                 f"count = {s_bg['count']}, mean = {s_bg['mean']}, stddev = {s_bg['stddev']}")
        blk = rg["expected_roi"]["block_rect"]
        s_blk = roi_stats(hu, blk["kind"], blk["centre_row"], blk["centre_col"], blk["rx"], blk["ry"])
        ck.check("roi: rect over uniform block => mean 100 HU, count = block pixels (exact)",
                 s_blk["mean"] == blk["expected_mean_hu"]
                 and s_blk["count"] == blk["expected_count"]
                 and s_blk["stddev"] == 0,
                 f"count = {s_blk['count']} (expected {blk['expected_count']}), "
                 f"mean = {s_blk['mean']}, stddev = {s_blk['stddev']}")
        dsk = rg["expected_roi"]["disk_ellipse"]
        s_dsk = roi_stats(hu, dsk["kind"], dsk["centre_row"], dsk["centre_col"], dsk["rx"], dsk["ry"])
        ck.check("roi: ellipse over uniform disk => mean 50 HU, count = disk pixels (exact)",
                 s_dsk["mean"] == dsk["expected_mean_hu"]
                 and s_dsk["count"] == dsk["expected_count"]
                 and s_dsk["stddev"] == 0,
                 f"count = {s_dsk['count']} (expected {dsk['expected_count']}), "
                 f"mean = {s_dsk['mean']}, stddev = {s_dsk['stddev']}")
        ck.check("roi: block centre pixel HU 100",
                 int(hu[128, 128]) == rg["block"]["hu"],
                 f"HU at (128,128) = {int(hu[128, 128])}")
        ck.check("roi: disk centre pixel HU 50",
                 int(hu[64, 64]) == rg["disk"]["hu"],
                 f"HU at (64,64) = {int(hu[64, 64])}")
    else:
        ck.check("roi phantom present in ground truth", False,
                 "no files in synthetic-roi-phantom/ or no roi_phantom key")

    # ---- Patient-isolation studies (Milestone B) ----
    if "isolation" in gt:
        iso = gt["isolation"]
        by_label = {s["label"]: s for s in iso["studies"]}
        a_files = sorted(ISO_DIR.glob("ISO-A-*.dcm"))
        b_files = sorted(ISO_DIR.glob("ISO-B-*.dcm"))
        ck.check("isolation file counts (2 slices per study)",
                 len(a_files) == 2 and len(b_files) == 2,
                 f"study A files = {len(a_files)}, study B files = {len(b_files)}")
        a_ds = [pydicom.dcmread(str(f)) for f in a_files]
        b_ds = [pydicom.dcmread(str(f)) for f in b_files]
        ck.check("isolation: same PatientName in both studies",
                 all(str(d.PatientName) == iso["patient_name"] for d in a_ds + b_ds)
                 and str(a_ds[0].PatientName) == "Ahmed^Mohamed",
                 f"name A = {a_ds[0].PatientName}, name B = {b_ds[0].PatientName}")
        ck.check("isolation: PatientIDs differ (VIARA-ISO-001 vs VIARA-ISO-002)",
                 str(a_ds[0].PatientID) == "VIARA-ISO-001"
                 and str(b_ds[0].PatientID) == "VIARA-ISO-002"
                 and str(a_ds[0].PatientID) != str(b_ds[0].PatientID),
                 f"ID A = {a_ds[0].PatientID}, ID B = {b_ds[0].PatientID}")
        ck.check("isolation: Study UIDs differ",
                 str(a_ds[0].StudyInstanceUID) == by_label["A"]["study_instance_uid"]
                 and str(b_ds[0].StudyInstanceUID) == by_label["B"]["study_instance_uid"]
                 and str(a_ds[0].StudyInstanceUID) != str(b_ds[0].StudyInstanceUID),
                 f"Study A = {a_ds[0].StudyInstanceUID}, Study B = {b_ds[0].StudyInstanceUID}")
        ck.check("isolation: Series UIDs differ",
                 str(a_ds[0].SeriesInstanceUID) != str(b_ds[0].SeriesInstanceUID),
                 f"Series A = {a_ds[0].SeriesInstanceUID}, Series B = {b_ds[0].SeriesInstanceUID}")
        ck.check("isolation: slices within each study share its Study UID, z = -1/+1 mm",
                 len({str(d.StudyInstanceUID) for d in a_ds}) == 1
                 and len({str(d.StudyInstanceUID) for d in b_ds}) == 1
                 and sorted(float(d.SliceLocation) for d in a_ds) == [-1.0, 1.0]
                 and sorted(float(d.SliceLocation) for d in b_ds) == [-1.0, 1.0],
                 f"z A = {sorted(float(d.SliceLocation) for d in a_ds)}, "
                 f"z B = {sorted(float(d.SliceLocation) for d in b_ds)}")
        for label, ds_list in (("A", a_ds), ("B", b_ds)):
            entry = by_label[label]
            m = entry["markers_slice_0"]["A"]
            # Markers are on slice 0 (z = -1); find it by SliceLocation.
            first = sorted(ds_list, key=lambda d: float(d.SliceLocation))[0]
            hu0 = hu_array(first)
            ck.check(f"isolation study {label}: marker HU {entry['marker_hu']} (mix-detectable)",
                     int(hu0[int(m['row']), int(m['col'])]) == entry["marker_hu"],
                     f"HU at marker A = {int(hu0[int(m['row']), int(m['col'])])}, "
                     f"expected {entry['marker_hu']}")
    else:
        ck.check("isolation present in ground truth", False, "no isolation key")

    print(f"SUMMARY: {ck.n_pass} PASS, {ck.n_fail} FAIL "
          f"({ck.n_pass}/{len(ck.results)} checks)")
    return 0 if ck.n_fail == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
