#!/usr/bin/env python3
"""
Independent Asymmetric Anatomical Landmark Phantom Generator & Pixel-Based Verifier.

Generates a 64x64x64 isotropic (1.0 x 1.0 x 1.0 mm) CT volume centered at LPS (0,0,0)
with distinct mid-plane landmarks so default center MPR slices expose mirroring or
orientation errors directly in rendered pixels (independent of viewer coordinate helpers):

  - Background: -1000 HU
  - Central sphere at (0,0,0), radius 10 mm: +250 HU (independent circularity target)
  - Axial mid-plane (z in [-3,+3]):
      * Right-Anterior  (x in [-22,-14], y in [-22,-14]): +1000 HU -> MUST be Top-Left on Axial (A=top, R=left)
      * Left-Posterior  (x in [+14,+22], y in [+14,+22]):  +550 HU -> MUST be Bottom-Right on Axial
  - Coronal mid-plane (y in [-3,+3]):
      * Right-Head      (x in [-22,-14], z in [+14,+22]): +1000 HU -> MUST be Top-Left on Coronal (H=top, R=left)
  - Sagittal mid-plane (x in [-3,+3]):
      * Anterior-Head   (y in [-22,-14], z in [+14,+22]): +1000 HU -> MUST be Top-Left on Sagittal (H=top, A=left)
"""
import json
import pathlib
import sys
import numpy as np
from PIL import Image
from pydicom.dataset import FileDataset, FileMetaDataset
from pydicom.uid import CTImageStorage, ExplicitVRLittleEndian, generate_uid


def generate_asymmetric_phantom(out_dir: pathlib.Path) -> dict:
    out_dir.mkdir(parents=True, exist_ok=True)
    n = 64
    half = (n - 1) / 2.0  # 31.5 -> voxel index 31.5 maps to 0.0 mm
    xs = np.arange(n, dtype=np.float64) - half  # LPS X: -31.5 (Right) .. +31.5 (Left)
    ys = np.arange(n, dtype=np.float64) - half  # LPS Y: -31.5 (Anterior) .. +31.5 (Posterior)
    zs = np.arange(n, dtype=np.float64) - half  # LPS Z: -31.5 (Foot) .. +31.5 (Head)

    study_uid = generate_uid()
    series_uid = generate_uid()
    for_uid = generate_uid()
    files = []

    yy, xx = np.meshgrid(ys, xs, indexing="ij")  # row=Y, col=X

    for k, z in enumerate(zs):
        sl = np.full((n, n), -1000, dtype=np.int16)

        # Central sphere r = 10 mm (+250 HU)
        r2 = xx * xx + yy * yy + z * z
        sl[r2 <= 10.0 * 10.0] = 250

        # Axial mid-plane landmarks (z in [-3, +3])
        if -3.0 <= z <= 3.0:
            sl[(xx >= -22) & (xx <= -14) & (yy >= -22) & (yy <= -14)] = 1000
            sl[(xx >= 14) & (xx <= 22) & (yy >= 14) & (yy <= 22)] = 550

        # Coronal mid-plane landmark: Right-Head (x in [-22,-14], y in [-3,+3], z in [+14,+22])
        if 14.0 <= z <= 22.0:
            sl[(xx >= -22) & (xx <= -14) & (yy >= -3) & (yy <= 3)] = 1000

        # Sagittal mid-plane landmark: Anterior-Head (x in [-3,+3], y in [-22,-14], z in [+14,+22])
        if 14.0 <= z <= 22.0:
            sl[(xx >= -3) & (xx <= 3) & (yy >= -22) & (yy <= -14)] = 1000

        fp = out_dir / f"ASYM-{k + 1:04d}.dcm"
        sop_uid = generate_uid()
        meta = FileMetaDataset()
        meta.MediaStorageSOPClassUID = CTImageStorage
        meta.MediaStorageSOPInstanceUID = sop_uid
        meta.TransferSyntaxUID = ExplicitVRLittleEndian
        meta.ImplementationClassUID = "1.2.826.0.1.3680043.10.9999"

        ds = FileDataset(str(fp), {}, file_meta=meta, preamble=b"\x00" * 128)
        ds.set_original_encoding(False, True)
        ds.SOPClassUID = CTImageStorage
        ds.SOPInstanceUID = sop_uid
        ds.StudyInstanceUID = study_uid
        ds.SeriesInstanceUID = series_uid
        ds.FrameOfReferenceUID = for_uid
        ds.Modality = "CT"
        ds.SeriesDescription = "Asymmetric Anatomical Landmark Phantom"
        ds.PatientID = "VIARA-ASYM-001"
        ds.IssuerOfPatientID = "VIARA-ORACLE"
        ds.PatientName = "Phantom^Asymmetric^Landmarks"
        ds.StudyDate = "20261205"
        ds.InstanceNumber = k + 1
        ds.SamplesPerPixel = 1
        ds.PhotometricInterpretation = "MONOCHROME2"
        ds.Rows = n
        ds.Columns = n
        ds.BitsAllocated = 16
        ds.BitsStored = 16
        ds.HighBit = 15
        ds.PixelRepresentation = 1
        ds.PixelSpacing = [1.0, 1.0]
        ds.SliceThickness = 1.0
        ds.ImagePositionPatient = [float(xs[0]), float(ys[0]), float(z)]
        ds.ImageOrientationPatient = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0]
        ds.RescaleIntercept = "0"
        ds.RescaleSlope = "1"
        ds.WindowCenter = "0"
        ds.WindowWidth = "2000"
        ds.PixelData = sl.astype("<i2").tobytes()
        ds.save_as(fp, enforce_file_format=True)
        files.append(str(fp))

    return {
        "files": files,
        "count": len(files),
        "dimensions": [n, n, n],
        "spacingMm": [1.0, 1.0, 1.0],
    }


def analyze_plane_png(png_path: pathlib.Path, plane: str) -> dict:
    """
    Independently analyze a rendered MPR viewport PNG.
    1. Exclude outer 8% border (HUD/orientation marker text) and colored crosshair lines
       (where R, G, B differ significantly; grayscale CT pixels have max(R,G,B)-min(R,G,B) <= 12).
    2. Locate the brightest grayscale cluster (+1000 HU landmark) -> must lie in Top-Left quadrant
       relative to the rendered phantom center (or viewport center).
    3. Locate the central +250 HU sphere pixels around the center and measure horizontal vs vertical span.
    """
    img = np.asarray(Image.open(png_path).convert("RGB"), dtype=np.int16)
    h, w, _ = img.shape
    r, g, b = img[:, :, 0], img[:, :, 1], img[:, :, 2]
    chroma = np.maximum(np.maximum(r, g), b) - np.minimum(np.minimum(r, g), b)
    gray = ((r + g + b) / 3.0)

    # Mask out outer HUD margins (12% each edge) and colored crosshairs (chroma > 15)
    my, mx = int(h * 0.12), int(w * 0.12)
    roi_mask = np.zeros((h, w), dtype=bool)
    roi_mask[my : h - my, mx : w - mx] = True
    gray_mask = roi_mask & (chroma <= 15)

    # Brightest landmark (+1000 HU renders near 255 under WW=2000/WL=0 -> gray >= 220)
    bright_mask = gray_mask & (gray >= 210)
    by, bx = np.where(bright_mask)
    if len(bx) < 4:
        return {
            "plane": plane,
            "ok": False,
            "reason": f"bright_landmark_not_found (pixels={len(bx)})",
            "imageSize": [w, h],
        }

    # All non-background phantom pixels (sphere + landmarks: gray >= 110)
    fg_mask = gray_mask & (gray >= 110)
    fy, fx = np.where(fg_mask)
    # Approximate phantom center from central sphere (gray in [115, 195] around viewport center)
    mid_mask = gray_mask & (gray >= 115) & (gray <= 195)
    # Restrict central sphere search to a symmetric square box around viewport center
    # (half_box = 22% of min(w, h) cleanly isolates the central r=10mm sphere from ±18mm landmarks)
    half_box = int(min(w, h) * 0.22)
    cy0, cy1 = max(0, h // 2 - half_box), min(h, h // 2 + half_box)
    cx0, cx1 = max(0, w // 2 - half_box), min(w, w // 2 + half_box)
    center_box = np.zeros((h, w), dtype=bool)
    center_box[cy0:cy1, cx0:cx1] = True
    sphere_mask = mid_mask & center_box
    sy, sx = np.where(sphere_mask)

    if len(sx) < 16:
        return {
            "plane": plane,
            "ok": False,
            "reason": f"central_sphere_not_found (pixels={len(sx)})",
            "imageSize": [w, h],
        }

    sphere_cx = float(np.mean(sx))
    sphere_cy = float(np.mean(sy))
    sphere_w = float(np.max(sx) - np.min(sx) + 1)
    sphere_h = float(np.max(sy) - np.min(sy) + 1)
    pixel_circle_aspect = round(sphere_w / sphere_h, 4) if sphere_h > 0 else None

    landmark_cx = float(np.mean(bx))
    landmark_cy = float(np.mean(by))
    dx = round(landmark_cx - sphere_cx, 2)
    dy = round(landmark_cy - sphere_cy, 2)

    # On all 3 conventional MPR planes, our +1000 HU landmark is at:
    #   Axial:    Right (left, dx < 0) & Anterior (top, dy < 0)
    #   Coronal:  Right (left, dx < 0) & Head     (top, dy < 0)
    #   Sagittal: Anterior (left, dx < 0) & Head  (top, dy < 0)
    quadrant_ok = (dx < -5.0) and (dy < -5.0)
    aspect_ok = (pixel_circle_aspect is not None) and (abs(pixel_circle_aspect - 1.0) <= 0.08)

    return {
        "plane": plane,
        "imageSize": [w, h],
        "sphereCenterPx": [round(sphere_cx, 2), round(sphere_cy, 2)],
        "sphereSpanPx": [round(sphere_w, 1), round(sphere_h, 1)],
        "pixelCircleAspect": pixel_circle_aspect,
        "brightLandmarkPx": [round(landmark_cx, 2), round(landmark_cy, 2)],
        "landmarkOffsetFromCenterPx": [dx, dy],
        "expectedQuadrant": "top-left (dx < 0, dy < 0)",
        "quadrantOk": quadrant_ok,
        "aspectOk": aspect_ok,
        "ok": quadrant_ok and aspect_ok,
    }


def main():
    cmd = sys.argv[1]
    if cmd == "generate":
        out = pathlib.Path(sys.argv[2])
        print(json.dumps(generate_asymmetric_phantom(out)))
    elif cmd == "verify":
        # args: verify axial.png coronal.png sagittal.png
        planes = ["axial", "coronal", "sagittal"]
        results = [analyze_plane_png(pathlib.Path(sys.argv[2 + i]), p) for i, p in enumerate(planes)]
        all_ok = all(r["ok"] for r in results)
        print(json.dumps({"allOk": all_ok, "planes": results}, indent=2))
        sys.exit(0 if all_ok else 1)
    else:
        raise SystemExit(f"Unknown command: {cmd}")


if __name__ == "__main__":
    main()
