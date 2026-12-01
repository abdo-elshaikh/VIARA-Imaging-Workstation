# 04 — Reference Limitations (Phase 1)

**Date:** 2026-12-01

## Method limits (apply to all of Phase 1)

1. **Docs only, no execution.** No reference application was installed or run. No measurement, rendering, or performance claim was tested. Vendor performance claims are NOT_VERIFIED.
2. **No proprietary source.** Nothing was decompiled, and no licence was bypassed. Commercial findings are official-docs findings only.
3. **Point-in-time.** Versions and prices are as read on 2026-11-30 / 2026-12-01. OHIF 3.14 was beta-only at that date; pin decisions must be re-checked before building.
4. **Unresolved items (must be closed before they are relied on):**
   - Cornerstone transfer-syntax support table — INFERRED from a secondary summary; re-verify from the image-loader docs before committing.
   - Horos maintenance status — conflicting sources; NOT_VERIFIED.
   - InVesalius licence — GPL-2.0 vs GPLv3 conflict; unresolved.
   - MITK current version — NOT_VERIFIED.
   - RadiAnt licence terms — unread. RadiAnt regulatory status — NOT_VERIFIED.
   - MedDream Specification file — unread; price quote-only.
   - MicroDicom Conformance Statement — unread.
   - VTK.js licence — secondary source; re-check official LICENSE before SBOM.
   - Native DIMSE in the browser — NOT_VERIFIED as a path; ADR-002 proposes DICOMweb-only for that reason.
5. **Regulatory caution.** OHIF, Weasis, 3D Slicer, ITK-SNAP, MITK, InVesalius, and MicroDicom are not presented by their makers as cleared for primary diagnosis (MicroDicom states this explicitly; 3D Slicer is research use only). OsiriX MD and MedDream clearance claims are vendor claims, not independently verified here. Nothing in Phase 1 establishes diagnostic suitability for VIARA's viewer — that is Gate 8 work, not Phase 1 work.
6. **Open-source ≠ free to redistribute closed.** Weasis (EPL), ITK-SNAP / InVesalius / Horos (copyleft) need legal review before any code reuse in a closed product. Libraries (ITK, VTK, codecs) are the reusable layer, not the apps.
