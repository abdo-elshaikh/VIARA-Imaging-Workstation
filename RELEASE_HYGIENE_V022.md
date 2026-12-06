# VIARA Imaging Workstation — Release Hygiene & Provenance Notice (v0.2.2)

- **Governance Posture:** `ENGINEERING_STAGING_ONLY` | **`CLINICAL_GATE_H: FAIL`** | **`PRODUCTION_RELEASE: NOT AUTHORIZED`**
- **Frozen Application Source Baseline:** `37460b27406cfbde4f86e58e2e9d4152ccfd177a` (`integration/ris-pacs-bridge`)
- **Companion RIS/PACS Baseline:** `d8c8308e6ea87acead71c40f2d06954d5131a95c` (`VIARA-RCMS` `integration/viara-workstation-v0.2.1`)
- **Desktop Release:** `0.2.2` (`Electron 45.5.0`, `UNSIGNED_ENGINEERING_PROTOTYPE`)
  - Frozen Web Viewer: `index-B0nosvCj.js` (SHA-256 `be9cc0114869b01242c189d7302d7abf9fe137fb37e208019ac7d49f4fab136f`)
  - Native Desktop Viewer: `index-OqzXX437.js` (SHA-256 `648e2da9754f6171730629ec82ae599ad2d5ae18de3c559b0932318ca4cf8288`)

## Scope & Preserved Capabilities
- **Web Viewer, Windows Desktop, Linux Desktop, PKCE Native Integration, DICOM Core (MPR/3D/Oblique/CPR/Segmentation/Fusion), Medical Media Export, and Offline Portable Viewer** are preserved untouched at the frozen `v0.2.2` baseline.
- Synthetic scale test fixtures (`datasets/synthetic-scale-series/`) are intentionally retained because they are required by `tests/headless/cache-eviction-check.mjs` and `tests/headless/v021-runtime-lifecycle-verify.mjs`.
- Bulky release installers, ISOs, and raw verification evidence remain external in `VIARA_V022_AUDIT_CORRECTIONS_FINAL`.
- Open hardware/signing/clinical gates: `QUAL-OPTICAL-01` (physical CD-R/DVD-R burning & separate-PC verification), `QUAL-NATIVE-01` (Authenticode/GPG signing, AMD GPU, multi-hour soak), `QUAL-PACS-01`, `SEC-ROTATION-01`, `P19-CLEAN-INSTALL`, and `GATE-H-01`.
