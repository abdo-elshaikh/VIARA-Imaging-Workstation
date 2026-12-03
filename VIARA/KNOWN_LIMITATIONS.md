# Known Limitations & Clinical Restrictions — VIARA Imaging Workstation v0.2.1 (candidate `cae3015`, 2026-12-03)

Final dist: `apps/viewer/dist/assets/index-CXUqWbG6.js`
(md5 `9c339513f5b11277a496d36d1b7304dc`; candidate `f119369`, docs commit
`cae3015` on branch `qualification/v0.2.1-roi`). Decision: **ENGINEERING_PROTOTYPE_ONLY
(Gate H FAIL)**. See `FINAL_ACCEPTANCE_REPORT.md` and `RELEASE_BLOCKERS.md`.
The v0.2.0 P6 values below are preserved as dated history where marked.

1. **NOT FOR CLINICAL OR DIAGNOSTIC USE (`Gate H FAIL`):** This package is an **ENGINEERING_PROTOTYPE_ONLY** deliverable. It has no regulatory authorization, ISO 14971 risk-management file, IEC 62304 software lifecycle approval, IEC 62366-1 human-factors validation, or multi-site clinical trial evaluation.
2. **Explicitly Gated Higher-Risk Capabilities (`clinicalGates.ts`):** `pet-suv`, `deformable-registration`, and `mammography-diagnostic` remain disabled (`DISABLED_UNQUALIFIED`).
3. **DICOMweb Only / Browser Boundary (`P-03`):** Native DIMSE (C-ECHO/FIND/MOVE/C-GET/C-STORE) requires a DICOMweb PACS gateway; browsers cannot open raw DICOM UL TCP sockets. No native DIMSE capability exists in this tree (verified by code inspection, Phase 5).
4. **Windows installer 0.2.1 — BUILT in CI, NOT natively qualified:** The
   installer was built in CI from candidate `f119369` (Package Windows
   installer run 47109386770, `success`): `VIARA Desktop Workstation-0.2.1-setup.exe`,
   124,308,146 bytes, sha256 `c8cb4f093499e7d61bf778b92368c4f5e70bc49e532abadd38d69e01fa5c39f3`,
   blockmap sha256 `7159e548f31388088b707510bd04b8f6b5c52f2c1294aad07beaa71af932e734`.
   It exists only as a CI run artifact (gitignored, not in repo) and has NOT
   been installed or tested on a real Windows machine. Native qualification is
   BLOCKED — clean desktop, real install, ordinary-user use, native dialogs,
   upgrade/rollback, settings + measurements persist, uninstall/reinstall,
   screenshots + run logs (see `RELEASE_BLOCKERS.md`, Native qualification).
   Windows packaging is BLOCKED in this VM (Wine 9.0 64-bit exists;
   `wine32:i386` is missing and uninstallable — `electron-builder --win nsis`
   hangs at the NSIS step); that VM limitation is superseded for *building* by
   the CI packaging workflow — native *verification* is the open item.
   The v0.1.0 installer built on the user's Windows host is recorded in
   `release-manifest.json` by hash only (sha256 `985a4ad8…`, 124,139,168 bytes).
   It is NOT present in this repo; it was smoke/IPC/nav-tested on the Windows
   host and uploaded as a GitHub Release v0.1.0 asset (asset entry not
   independently confirmed from this VM). v0.1.0 B-16 is closed by the user's
   own evidence. The v0.2.0 installer was later built natively on the user's
   Windows host (124,162,792 bytes, sha256 `a7260024…`) — hash-only evidence,
   binary never independently verified from this VM.
5. **Linux AppImage 0.2.1 — BUILT in CI, real desktop run pending:**
   Package Linux AppImage run 47109638473 (`success`) from `f119369`:
   128,473,208 bytes, sha256
   `86767041b8fadd0b578a4dd11b7bae9242b9aafd1f312c9962b2492ae3ec375c`
   (build/extraction/startup verified headlessly by the workflow). A real
   X11/Wayland desktop run is BLOCKED — the user's Linux box is in "starting"
   state. The v0.2.0 AppImage (128,926,219 bytes, md5 `6b2e69f5…`, re-packed in
   the re-baseline pass) and the v0.1.0 AppImage (128,761,832 bytes,
   md5 `3cf57e84…`) are historical; instructions in `builds/linux/README.md`.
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
11. **External verification items (NOT_VERIFIED):** live hospital PACS gateway deployment and real portal launch, physical GPU hardware rendering, real clinical series, Docker deployment run, CSP enforcement in a running server, memory at scale, code-signing certificates, storage-exhaustion / interrupted-save (A3-11), workflows B (MRI) and C (X-ray) — no datasets exist. **Native qualification (v0.2.1, BLOCKED):** native Windows qualification (clean desktop, real install, ordinary-user use, native dialogs, upgrade/rollback, settings + measurements persist, uninstall/reinstall, screenshots + run logs), native Linux desktop qualification (real X11/Wayland AppImage run), real CT/MRI/X-ray visual review, human-factors validation (IEC 62366-1).
