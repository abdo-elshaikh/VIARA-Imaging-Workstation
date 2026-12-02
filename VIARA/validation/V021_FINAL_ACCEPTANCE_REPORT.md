# v0.2.1 Final Engineering Acceptance

**Candidate status:** GitHub Actions verified at commit `4715c132ff7ae83e323e74d8f9efcf45176adb34`; unpublished

**Decision:** `ENGINEERING_PROTOTYPE_ONLY`  
**Clinical / production use:** Not approved

## Verification summary

| Area | Result |
|---|---|
| GitHub Actions CI | **PASS** — install/lockfile, viewer + desktop TypeScript, 56/56 files and 885/885 Vitest tests, 120 Python validators on Python 3.12, dependency and license checks ([run 46979847632](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46979847632)) |
| Build and mount verification | **PASS** — production build, mount gate, CI-01 negative controls and clean-checkout run; exact viewer `dist` checksummed and uploaded ([run 46979847415](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46979847415)) |
| Browser regression | **394/394 PASS** — including 9 standards checks, 15 visual/DPR/mobile/RTL checks, and exact image-area flip/rotate restoration ([run 46979847558](https://github.com/abdo-elshaikh/VIARA-Imaging-Workstation/actions/runs/46979847558)) |
| Viewer bundle provenance | CI-built from commit `4715c132ff7ae83e323e74d8f9efcf45176adb34`; `index-BHvNXt72.js` SHA-256 `a72d1b978395cc548779307d7c23ec9ee321ca2583a5a278acbc1e1fda89f501` |
| Local standards / visual checks | **9/9** standards and **15/15** visual, DPR, mobile, and RTL checks passed locally |
| Isolated Orthanc persistence | **8/8 PASS** for STOW-RS, QIDO-RS, WADO-RS, SOP identity, and pixel bytes |
| Desktop typecheck / IPC / navigation | **PASS**; IPC 15/15 and navigation 7/7 |
| OSV dependency scan | **0 hits** across the scanned viewer and desktop package sets |
| 30-minute MPR-ready soak | **PASS**; 1,804.2 seconds, 515 loops, 0.00752 MB/loop steady-state slope, 0 errors, clean closes |
| Windows NSIS installer | Built and staged locally; **execution/install qualification not performed**, and the local installer is not tied to the CI source commit |

Detailed local evidence is in the `V021_*` reports in this directory and the machine-readable browser, Orthanc, visual, and soak results under `artifacts/validation/`. The CI-built viewer bundle and SHA-256 manifests are available from the build workflow artifacts.

## Open release gates

1. The locally staged Windows installer has not undergone clean-install, upgrade, rollback, or uninstall qualification; its source provenance cannot be asserted, so it is not attached to the candidate release.
2. A v0.2.1 Linux package and packaged-runtime qualification remain outstanding. Staged v0.1.0/v0.2.0 AppImages are historical artifacts only.
3. No clinical cohort, hospital PACS deployment, regulatory clearance, or diagnostic-use validation is claimed.

**Final disposition:** The source commit and CI-built viewer bundle passed the listed GitHub Actions gates, and local engineering checks also pass, including the 30-minute memory gate. This does **not** qualify the Windows installer or Linux package, and the product remains **`ENGINEERING_PROTOTYPE_ONLY`**, not approved for diagnosis, clinical decision-making, or patient care.
