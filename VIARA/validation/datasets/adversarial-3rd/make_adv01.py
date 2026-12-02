"""Third-check ADV-01 fixtures: two files, same Study UID + same Series UID,
different Modality (CT vs MR), distinct SOP UIDs. Built from the phantom
slice IM-0001/IM-0002 by rewriting tags only (pixel data untouched)."""
import shutil
from pathlib import Path

import pydicom

ROOT = Path.home() / "workspace" / "VIARA-Imaging-Workstation"
SRC_CT = ROOT / "datasets/synthetic-ct-phantom/IM-0001.dcm"
SRC_MR = ROOT / "datasets/synthetic-ct-phantom/IM-0002.dcm"
OUT = ROOT / "datasets/adversarial-3rd"
OUT.mkdir(parents=True, exist_ok=True)

STUDY = "1.2.3.4.5.100"
SERIES = "1.2.3.4.5.101"

for src, modality, sop, name in [
    (SRC_CT, "CT", "1.2.3.4.5.201", "ADV01-CT.dcm"),
    (SRC_MR, "MR", "1.2.3.4.5.202", "ADV01-MR.dcm"),
]:
    ds = pydicom.dcmread(str(src))
    ds.StudyInstanceUID = STUDY
    ds.SeriesInstanceUID = SERIES
    ds.SOPInstanceUID = sop
    ds.Modality = modality
    ds.file_meta.MediaStorageSOPInstanceUID = sop
    ds.save_as(str(OUT / name), enforce_file_format=False)
    print(name, "Study", ds.StudyInstanceUID, "Series", ds.SeriesInstanceUID,
          "SOP", ds.SOPInstanceUID, "Modality", ds.Modality)
print("wrote", sorted(p.name for p in OUT.glob("ADV01-*.dcm")))
