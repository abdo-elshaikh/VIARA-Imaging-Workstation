# Known Limitations & Clinical Restrictions — VIARA Imaging Workstation v0.1.0

1. **NOT FOR CLINICAL OR DIAGNOSTIC USE (`Gate H FAIL`):** This package is an **ENGINEERING_PROTOTYPE_ONLY** deliverable. It has no regulatory authorization, ISO 14971 risk-management file, IEC 62304 software lifecycle approval, IEC 62366-1 human-factors validation, or multi-site clinical trial evaluation.
2. **Explicitly Gated Higher-Risk Capabilities (`clinicalGates.ts`):** `pet-suv`, `deformable-registration`, and `mammography-diagnostic` remain disabled (`DISABLED_UNQUALIFIED`).
3. **DICOMweb Only / Browser Boundary (`P-03`):** Native DIMSE (C-ECHO/FIND/MOVE/STORE) requires a DICOMweb PACS gateway; browsers cannot open raw DICOM UL TCP sockets.
4. **Linux AppImage Not Re-Built on Windows Host:** See `builds/linux/README.md` for instructions to build on a Linux host.
5. **External Verification Items:** Live hospital PACS gateway deployment, physical GPU hardware rendering, and authenticode/GPG code signing certificates were unavailable in this offline environment.
