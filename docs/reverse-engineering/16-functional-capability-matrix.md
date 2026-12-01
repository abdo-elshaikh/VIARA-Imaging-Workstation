# 16 — Functional Capability Matrix (MVP slice only)

**Project:** VIARA Imaging Workstation — standalone architectural unit
**Date:** 2026-12-01
**Updated:** 2026-12-01 (PAR-10, phase 2) — statuses below are the auditor's §2 statuses from `docs/validation/independent-audit/FEATURE_PARITY_RECONCILIATION.md`, adjusted for phase-1 remediation where re-verified: MVP-02 duplicate detection is now IMPLEMENTED (B-03 fix, remediation-check R1), MVP-09 rotate/flip is now IMPLEMENTED (B-08/B-09 fix, flip-rotate-pixel-diff), MVP-12 multi-study is now IMPLEMENTED (B-02 merge-on-import, R2). MVP-03 stays PARTIALLY_IMPLEMENTED: uncompressed decoding is implemented and the main-path explicit-error behaviour for compressed/unknown syntaxes was exercised in phase 2 (see `tests/headless/phase2-remediation-check.mjs`, AUD-10) — see the transfer-syntax support table in `apps/viewer/README.md`.
**Status:** MVP scope (Milestone A + core of B). This is NOT the full parity matrix — that remains future work once the MVP is validated. Every feature below has a pre-declared acceptance criterion tied to ground truth, not to screenshots.
**Tolerances (declared BEFORE testing):** distance ±0.5 mm or ±1% (whichever is larger); angle ±0.5°; pixel values exact for uncompressed data; stack order must match geometry-sorted order exactly.

## Status values

- NOT_ANALYZED / ANALYZED / SPECIFIED / PLANNED / IMPLEMENTED / PARTIALLY_IMPLEMENTED / FUNCTIONALLY_TESTED / GEOMETRICALLY_VALIDATED / PERFORMANCE_VALIDATED / BLOCKED / UNSUPPORTED

## MVP — IN scope

| ID | Feature | Category | Acceptance criterion (ground truth) | Status |
|---|---|---|---|---|
| MVP-01 | Local DICOM import — file picker | DICOM Core | Import the synthetic 5-slice series; files grouped by StudyInstanceUID, not filename; correct Study/Series/SOP UIDs listed | IMPLEMENTED |
| MVP-02 | Local DICOM import — drag-drop + folder | DICOM Core | Same as MVP-01 via drag-drop of the folder; duplicate files detected, not duplicated in the browser | IMPLEMENTED |
| MVP-03 | Real decoding (Implicit VR LE, uncompressed) | DICOM Core | Decoded pixels match independent pydicom decode exactly (min/max/mean); unsupported transfer syntax produces an explicit error, never a blank image | PARTIALLY_IMPLEMENTED |
| MVP-04 | One interactive 2D stack viewport | Viewer | First image renders; wheel scrolls the stack; current slice number and total match metadata | IMPLEMENTED |
| MVP-05 | Zoom | Viewer | Zoom changes display scale only; a calibrated measurement taken before/after zoom gives the same mm value within tolerance | IMPLEMENTED |
| MVP-06 | Pan | Viewer | Pan changes display offset only; measurement unchanged within tolerance | IMPLEMENTED |
| MVP-07 | Window Width / Level + presets | Viewer | WW/WL numeric inputs + presets (Brain/Lung/Bone/Abdomen/Soft Tissue) change display per DICOM VOI transform using Rescale Slope/Intercept; file's own window values used where present | IMPLEMENTED |
| MVP-08 | Inversion | Viewer | Inversion flips display polarity; pixel values and measurements unchanged | IMPLEMENTED |
| MVP-09 | Rotate / flip (display only) | Viewer | Rotation/flip change display only; orientation markers and calibrated distance unchanged within tolerance | IMPLEMENTED |
| MVP-10 | Orientation markers | Viewer | Markers derived from Image Orientation Patient match the phantom's known orientation; missing IOP shows "orientation unknown" explicitly | IMPLEMENTED |
| MVP-11 | Metadata inspector | Viewer | All listed tags match the file tags exactly (verified against pydicom dump); missing tags shown as "—", never fabricated | IMPLEMENTED |
| MVP-12 | Study / series browser | Workflow | Study → series → slice count for the imported study; selecting a series loads it in the active viewport | IMPLEMENTED |
| MVP-13 | Calibrated distance measurement | Measurement | On the synthetic phantom, measured distance = 50.0 mm within tolerance; angle = 90.0° within tolerance (if angle tool in MVP — see note); anisotropic + oblique cases pass unit tests | GEOMETRICALLY_VALIDATED |
| MVP-14 | Uncalibrated state | Measurement / Safety | File with missing Pixel Spacing shows "uncalibrated — pixels only", displays pixels only, never a mm value, never substitutes nominal spacing | IMPLEMENTED |
| MVP-15 | Stack sorting by geometry | DICOM Core | Slices ordered by projecting Image Position Patient onto the slice normal; a shuffled filename order still yields the correct z order | IMPLEMENTED |
| MVP-16 | Cine playback | Viewer | Play/pause cycles through the stack; frame number shown matches the displayed slice | IMPLEMENTED |
| MVP-17 | DICOMweb client stub | PACS | Configurable base URL + study-scoped bearer token (in-memory/sessionStorage only); QIDO-RS test button performs a real fetch and reports the real HTTP status/error; no hardcoded Orthanc credentials; no direct Orthanc REST | IMPLEMENTED |
| MVP-18 | Unit tests — geometry / WW/WL / sorting | Testing | Vitest: coordinate transform, distance (axial + anisotropic + oblique), WW/WL mapping, geometry sorting — all pass | IMPLEMENTED |
| MVP-19 | Synthetic ground-truth dataset | Validation | 5-slice CT-like phantom, 256×256, 0.5×0.5 mm, known 50.0 mm distance + 90.0° angle, ground-truth JSON generated from the files themselves | IMPLEMENTED |
| MVP-20 | Automated geometry validation | Validation | `validate_geometry.py` run against the phantom: distance/angle/pixel-value checks PASS/FAIL with actual vs expected numbers recorded in `artifacts/validation/` | GEOMETRICALLY_VALIDATED |

Note on MVP-13: the MVP measurement tool is distance. Angle is validated in the geometry unit tests and in the Python validation script against the phantom; a UI angle tool is NOT required for MVP.

## MVP — OUT of scope (explicitly)

| Feature | Why deferred | Milestone |
|---|---|---|
| MPR (axial/coronal/sagittal/oblique), MIP/MinIP | Needs volume engine + geometry validation | D |
| 3D volume rendering | Needs GPU validation; this VM has no GPU | D |
| Segmentation, registration, fusion | High-risk, dedicated validation | E |
| Hanging protocols beyond a single default 1×1 layout | Workflow, after core 2D is proven | F |
| Mammography diagnostic workflow | Dedicated display/validation required | — |
| PET SUV quantification | Requires validated calibration parameters | — |
| Native DICOM networking (DIMSE C-ECHO/FIND/MOVE/STORE) | Browser cannot speak native DICOM; server-side concern (ADR-002) | F |
| STOW-RS upload, DICOM print, SEG/SR export | Later milestones | — |
| AI-assisted segmentation / diagnosis | Out of viewer core scope | — |
| Desktop app, offline PACS sync, local caching with retention | Later milestone; web app first | G |
| Multi-viewport layouts (2×2 etc.), prior-study comparison | Core of B, after MVP slice is validated | B (later) |
| Any diagnostic / regulatory claim | Gate 8 — cannot be passed by this project alone | — |

## Evidence required before MVP can be called done

1. `datasets/ground-truth.json` + `datasets/validate_geometry.py` output in `artifacts/validation/geometry-validation.txt` — real numbers, PASS/FAIL per check.
2. `apps/viewer/` Vitest output — real pass/fail counts.
3. `apps/viewer/` `npm run build` output — real result.
4. `apps/viewer/` `npm run dev` start check — real result (port + whether it serves).
5. No claim of diagnostic readiness anywhere in the UI, README, or this matrix.
