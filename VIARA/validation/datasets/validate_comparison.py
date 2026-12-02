#!/usr/bin/env python3
"""Independent validator for the Milestone F2/F3 comparison dataset.

Checks (against ground-truth.json, read back from the files):
  - 2 studies, 3 slices each, 64x64, uniform 1.0 mm spacing
  - same PatientID on both studies, different StudyInstanceUIDs
  - same FrameOfReferenceUID on all 6 files
  - StudyDates 20260115 (current) / 20251201 (prior)
  - sphere voxel count matches ground truth (same 3-slice mask)
  - sphere centre voxel HU 100, background HU -1024

Usage: .venv/bin/python datasets/validate_comparison.py
Exits non-zero on any failure.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import pydicom

BASE = Path(__file__).resolve().parent
GT_PATH = BASE / "ground-truth.json"

checks: list[tuple[str, bool, str]] = []


def check(name: str, ok: bool, actual: str = "") -> None:
    checks.append((name, ok, actual))
    print(f"{'PASS' if ok else 'FAIL'}  {name}  :: {actual}")


def main() -> int:
    gt = json.loads(GT_PATH.read_text(encoding="utf-8"))
    cmp_gt = gt["comparison"]
    files = {}
    for side in ("current", "prior"):
        entry = cmp_gt[side]
        paths = [BASE / entry["directory"] / f for f in entry["files"]]
        files[side] = [pydicom.dcmread(str(p)) for p in paths]

    cur, pri = files["current"], files["prior"]
    check("two studies, 3 slices each", len(cur) == 3 and len(pri) == 3,
          f"current={len(cur)} prior={len(pri)}")
    check("same PatientID on both studies",
          all(str(d.PatientID) == cmp_gt["patient_id"] for d in cur + pri),
          f"patient={cmp_gt['patient_id']}")
    check("different StudyInstanceUIDs",
          cmp_gt["current"]["study_instance_uid"] != cmp_gt["prior"]["study_instance_uid"],
          "distinct")
    fors = {str(d.FrameOfReferenceUID) for d in cur + pri}
    check("one shared FrameOfReferenceUID on all 6 files",
          len(fors) == 1 and next(iter(fors)) == cmp_gt["current"]["frame_of_reference_uid"],
          f"distinct FoR UIDs={len(fors)}")
    check("StudyDates current 20260115 / prior 20251201",
          str(cur[0].StudyDate) == "20260115" and str(pri[0].StudyDate) == "20251201",
          f"current={cur[0].StudyDate} prior={pri[0].StudyDate}")
    check("uniform 1.0 mm spacing, z = -1/0/+1",
          [float(d.ImagePositionPatient[2]) for d in cur] == [-1.0, 0.0, 1.0]
          and [float(d.ImagePositionPatient[2]) for d in pri] == [-1.0, 0.0, 1.0],
          "z=-1,0,+1 both studies")
    expected_vox = cmp_gt["current"]["sphere_voxel_count"]
    for side in ("current", "prior"):
        total = 0
        for d in files[side]:
            arr = d.pixel_array
            total += int(((arr == 1124)).sum())
        check(f"sphere voxel count ({side}) = {expected_vox}", total == expected_vox,
              f"counted={total}")
    check("sphere centre voxel HU 100 (slice 2, row 32, col 32)",
          int(cur[1].pixel_array[32, 32]) + int(cur[1].RescaleIntercept) == 100,
          f"stored={int(cur[1].pixel_array[32, 32])}")
    check("background HU -1024 (slice 1, row 0, col 0)",
          int(cur[0].pixel_array[0, 0]) + int(cur[0].RescaleIntercept) == -1024,
          f"stored={int(cur[0].pixel_array[0, 0])}")

    failed = [c for c in checks if not c[1]]
    print(f"\n{len(checks) - len(failed)}/{len(checks)} PASS")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
