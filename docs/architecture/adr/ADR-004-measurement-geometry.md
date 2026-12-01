# ADR-004 — Measurement geometry in DICOM patient space (PROPOSED)

**Status:** PROPOSED — not decided, not implemented, not tested.
**Date:** 2026-12-01

## Context

A diagnostic viewer must report physical measurements (millimetres, square millimetres, Hounsfield Units) that a clinician can trust. Screen pixels are not physical units: they change with zoom, rotation, flip, and viewport size. DICOM defines the correct mapping from image indices to patient coordinates, and the Master Prompt states it explicitly. Getting this wrong — silently, or by substituting nominal spacing — is a patient-safety defect, not a cosmetic bug.

## Decision (proposed)

**All physical measurements are computed in DICOM patient space, never from screen pixels.**

For a valid planar image, an image index (r, c) maps to a patient-space point as:

```
P(r, c) = S + c × columnSpacing × X + r × rowSpacing × Y
```

where S is Image Position Patient, X and Y are the row/column direction cosines from Image Orientation Patient, and row/column spacing are the two values of Pixel Spacing. Zero-based indices and the DICOM pixel-centre convention apply. Distance is computed between patient-space points, so it is invariant to zoom, rotation, and flip by construction.

Rules that follow:

- **Anisotropic / non-square pixels, oblique orientation:** handled by the formula above; no special-casing by modality.
- **Missing or inconsistent geometry:** if Pixel Spacing, Image Position Patient, or Image Orientation Patient is absent or inconsistent, calibrated measurements are disabled and the viewer shows an explicit "uncalibrated" state. It must never silently substitute nominal spacing.
- **Uncalibrated results:** displayed explicitly as pixels (or as "physical measurement unavailable"), never as a millimetre value.
- **Projection / ultrasound calibration:** where a modality needs additional calibration (magnification, ultrasound region calibration), that calibration is a separate, named input to the measurement engine — if it is unavailable, the measurement is uncalibrated, not approximated.
- **ROI statistics:** area, perimeter, min/max/mean/standard deviation/median, and pixel count are computed from the decoded pixel values after the correct Modality LUT (Rescale Slope/Intercept) and, where applicable, Real World Value Mapping — with the modality and transform recorded alongside the result.
- **Persistence:** every saved measurement/annotation references patient, study, series, SOP instance, frame, and coordinate space, so it can be re-derived and audited.

## Alternatives considered

- **Screen-pixel measurements with a zoom factor:** rejected — wrong under rotation/flip and fragile under layout changes; this is the failure mode the Master Prompt explicitly forbids.
- **Delegating all geometry to the rendering engine:** rejected — geometry is a safety property of the measurement engine and must be independently testable without a rendered viewport.
- **Using Slice Location / Instance Number for stack ordering:** rejected — stacks are ordered by validated spatial geometry (Image Position Patient projected onto the slice normal), not by filename, instance number, or slice location alone.

## Consequences

- Positive: measurements are testable against analytic ground truth (synthetic phantoms with known distances/angles/areas/volumes), independent of the rendering engine and of the display.
- Negative: more work up front — a coordinate-transform engine, geometry validation, and explicit uncalibrated states — and some images will legitimately refuse calibrated measurement. That refusal is a feature, not a bug, and must be visible in the UI.
- MPR and volume work (Milestone D) depend on this engine; they cannot start until its geometry validation passes.

## What is still NOT_VERIFIED

- The exact acceptance tolerances for the MVP phantom tests (PROPOSED in the architecture doc: ±1 mm or ±2%, whichever is larger — to be confirmed before testing, not chosen to make an implementation pass).
- How the VIARA backend gateway exposes the geometry tags the viewer needs (Image Position/Orientation, Pixel Spacing, multiframe functional groups) — to be confirmed against the gateway contract.
- Behaviour for enhanced multiframe geometry (per-frame functional groups) — deferred to the MPR milestone, not assumed for MVP.
- Interpolation error bounds for MPR/volume measurements — a Milestone D concern, not an MVP one.
