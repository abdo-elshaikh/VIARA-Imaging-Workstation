# v0.2.1 Final Engineering Acceptance

**Candidate status:** Local, unpublished, uncommitted  
**Decision:** `ENGINEERING_PROTOTYPE_ONLY`  
**Clinical / production use:** Not approved

## Local verification summary

| Area | Result |
|---|---|
| CI-01 mount-gate regression | **7/7 PASS**, including clean checkout without `dist/`; latest rerun passed |
| CI-02 Python validation | **120/120 PASS** with pinned dependencies in the local Python 3.13 environment |
| Viewer build and TypeScript | **PASS**, production build completed; zero TypeScript errors |
| Viewer unit/component suite | **56/56 files, 885/885 tests PASS** |
| Standards browser checks | **9/9 PASS** |
| Visual, DPR, mobile, and RTL checks | **15/15 PASS** |
| Isolated Orthanc persistence | **8/8 PASS** for STOW-RS, QIDO-RS, WADO-RS, SOP identity, and pixel bytes |
| Desktop typecheck / IPC / navigation | **PASS**; IPC 15/15 and navigation 7/7 |
| OSV dependency scan | **0 hits** across the scanned viewer and desktop package sets |
| 30-minute MPR-ready soak | **PASS**; 1,804.2 seconds, 515 loops, 0.00752 MB/loop steady-state slope, 0 errors, clean closes |
| Windows NSIS installer | Rebuilt and staged; **execution/install qualification not performed** |

Detailed evidence is in the `V021_*` reports in this directory and the machine-readable browser, Orthanc, visual, and soak results under `artifacts/validation/`.

## Open release gates

1. GitHub Actions have not run against this candidate. The changes remain uncommitted, and no push was authorized.
2. The Windows installer has not undergone clean-install, upgrade, rollback, or uninstall qualification.
3. A v0.2.1 Linux package and packaged-runtime qualification remain outstanding. Staged v0.1.0/v0.2.0 AppImages are historical artifacts only.
4. The v0.2.1 source tree is dirty, so the exact source commit for the browser bundle and installer cannot be asserted. `VIARA/release-manifest.json` remains the historical v0.2.0 manifest.
5. The CI-configured Python 3.12 environment was not exercised locally; Python checks ran under Python 3.13.
6. No clinical cohort, hospital PACS deployment, regulatory clearance, or diagnostic-use validation is claimed.

**Final disposition:** Local engineering checks pass, including the 30-minute memory gate. The candidate is **not release-ready** while the external CI, installation, Linux packaging, and exact provenance gates remain open. It must not be used for diagnosis, clinical decision-making, or patient care.
