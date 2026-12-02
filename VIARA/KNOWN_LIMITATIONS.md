# Known Limitations & Clinical Restrictions — VIARA Imaging Workstation v0.2.0 (P6 update, 2026-12-02)

Final dist: `apps/viewer/dist/assets/index-C4je0Y11.js`
(md5 `793c4030019f3d0aeed9575e0f18b67a`; re-baselined 2026-12-02 — differs from the
P6 dist only by the V4-v020-01 status-line fix, CSS byte-identical). Decision: **ENGINEERING_PROTOTYPE_ONLY
(Gate H FAIL)**. See `FINAL_ACCEPTANCE_REPORT.md` and `RELEASE_BLOCKERS.md`.

1. **NOT FOR CLINICAL OR DIAGNOSTIC USE (`Gate H FAIL`):** This package is an **ENGINEERING_PROTOTYPE_ONLY** deliverable. It has no regulatory authorization, ISO 14971 risk-management file, IEC 62304 software lifecycle approval, IEC 62366-1 human-factors validation, or multi-site clinical trial evaluation.
2. **Explicitly Gated Higher-Risk Capabilities (`clinicalGates.ts`):** `pet-suv`, `deformable-registration`, and `mammography-diagnostic` remain disabled (`DISABLED_UNQUALIFIED`).
3. **DICOMweb Only / Browser Boundary (`P-03`):** Native DIMSE (C-ECHO/FIND/MOVE/C-GET/C-STORE) requires a DICOMweb PACS gateway; browsers cannot open raw DICOM UL TCP sockets. No native DIMSE capability exists in this tree (verified by code inspection, Phase 5).
4. **Windows installer 0.2.0 — NOT BUILT HERE (PENDING-ARTIFACT):** There is no
   `VIARA Desktop Workstation-0.2.0-setup.exe` in this repo and no hash is claimed
   for it. Windows packaging is BLOCKED in this VM (Wine 9.0 64-bit exists;
   `wine32:i386` is missing and uninstallable — `electron-builder --win nsis`
   hangs at the NSIS step). Build + test instructions:
   `completion/v020/p6/windows-build-instructions.md`. The v0.1.0 installer
   built on the user's Windows host is recorded in `release-manifest.json` by
   hash only (sha256 `985a4ad8…`, 124,139,168 bytes). It is NOT present in this
   repo; it was smoke/IPC/nav-tested on the Windows host and uploaded as a
   GitHub Release v0.1.0 asset (asset entry not independently confirmed from
   this VM). v0.1.0 B-16 is closed by the user's own evidence; the v0.2.0
   installer is still pending, so BL-02 stays OPEN.
5. **Linux AppImages — built in this VM:** `builds/linux/VIARA Desktop Workstation-0.2.0.AppImage`
   (128,926,219 bytes, md5 `6b2e69f5…`, re-packed in the re-baseline pass from the new qualified dist and
   extraction-verified) alongside the unchanged v0.1.0 AppImage (128,761,832 bytes,
   md5 `3cf57e84…`, re-hashed by P6); instructions in `builds/linux/README.md`.
   The AppImages are gitignored build outputs, not committed. They cannot mount
   via FUSE in this VM (headless runs used `--appimage-extract-and-run`).
   Unsigned (no code-signing certificate); integrity = `SHA256SUMS`. **No file
   associations:** the AppImage's `.desktop` file declares no `MimeType=` entry
   and the shell handles no file argument — `.dcm` files open from inside the app only.
6. **STOW-RS limits:** The client (`storeInstances`) and the DICOMweb-panel upload
   UI exist, and the local mock DICOMweb server now persists STOWed instances
   (STOW → QIDO → WADO byte-identical round-trip, P4 probe 43 PASS / 1 NOT
   IMPLEMENTED / 0 FAIL). STOW-RS persistence against a real PACS is NOT_VERIFIED.
   DICOM-JSON metadata + bulk-data STOW is refused by the mock (415) by design.
7. **Mock DICOMweb limits:** Token issuance (`POST /api/pacs/viewer-session`), JWT
   validation, and the httpOnly `pacs_viewer_token` cookie path are deliberately
   NOT mimicked by the mock. IssuerOfPatientID is now carried over the mock wire
   and shown in search results and the study sidebar (P4).
8. **Redesign targets (Phase 4 marginal misses) — CLOSED in v0.2.0 (P2/P3):** header
   38 px (target ≤40), viewport chrome 49 px/slot (target ≤54), 1×1 canvas 734 px
   @1400×900 (target ≥724), utilization 50.10 %win (target ≥49), 2×2 canvas 340 px
   (target ≥332), WW/WL preset apply 2 clicks (target 2), `App.tsx` 3,861 lines
   (target ≤3,900) — all at all 7 measured resolutions. Gate 4 is 15/15 PASS for
   this RC.
9. **Patient Viewer mobile:** the 390×844 toolbar was redesigned in v0.2.0 P2
   (217.8 px tall, slice slider bottom 841.5 ≤ 844, everything primary above the
   fold) and the closing fix corrected the series-select truncation at its start.
   The restricted-note still sits below the fold (~988 px, reachable by scrolling).
   Mobile testing was headless emulation only; pinch-to-zoom was verified with
   synthetic two-pointer events, not real fingers.
10. **Smaller known gaps:** the "6 file(s)" header label counts images in the study, not files, for DICOMweb launches; 3840×2160 2×2 backing-store observation (4th canvas 991 px vs 954 px, CSS box identical); CPR Dijkstra fallback is unit-forced only (no fixture exhausts the 250k-voxel budget headlessly); desktop DICOM import via the native file dialog in the packaged app needs a human (viewer-level import is verified by the mount gate + IPC 15/15). Fixed in v0.2.0 and no longer listed: stale WW/WL readouts (status pill and toolbar inputs now follow W/L drags) and padding-ROI exclusion with a Modality LUT in place (P1).
11. **External verification items (NOT_VERIFIED):** live hospital PACS gateway deployment and real portal launch, physical GPU hardware rendering, real clinical series, Docker deployment run, CSP enforcement in a running server, memory at scale, code-signing certificates, storage-exhaustion / interrupted-save (A3-11), workflows B (MRI) and C (X-ray) — no datasets exist.
