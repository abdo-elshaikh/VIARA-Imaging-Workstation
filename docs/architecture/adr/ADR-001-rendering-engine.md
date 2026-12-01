# ADR-001 — Rendering engine candidate (PROPOSED)

**Status:** PROPOSED — not decided, not implemented, not tested.
**Date:** 2026-12-01

## Context

The standalone viewer needs a rendering engine that can display real DICOM images in the browser, with stack navigation, windowing, zoom/pan, and later MPR and volume rendering. Candidates from the Master Prompt's Phase 3 list, and from what Phase 0 verified in VIARA, are: Cornerstone3D, OHIF modes (which themselves use Cornerstone3D), and VTK.js. VIARA already runs OHIF 3.12.6, whose rendering is Cornerstone-based; that is evidence that Cornerstone works with VIARA's Orthanc gateway, not evidence that it is the best choice for a new standalone shell.

## Decision (proposed)

**Adopt Cornerstone3D as the leading rendering-engine candidate for the standalone viewer, with OHIF's mode system as a reference — not as the host.**

- The viewer's own shell, tools, measurements, and hanging protocols are VIARA code.
- Cornerstone3D provides the viewport, image loading, and (later) volume/MPR rendering primitives.
- OHIF is kept as a reference implementation and as the existing VIARA integration; the new viewer does not embed OHIF and does not depend on OHIF's app shell, routing, or extension system.

## Alternatives considered

- **OHIF as the base (fork/customise OHIF):** fastest to a working viewer, since VIARA already runs it. Rejected as the primary path (PROPOSED) because the user requires a standalone VIARA unit with its own shell/UX/branding; forking OHIF would couple the product to OHIF's release cycle and extension model, and would make "independent" hard to demonstrate. Kept as a fallback if Cornerstone3D proves unworkable.
- **VTK.js:** strong for 3D/volume rendering and MPR, weaker as a 2D diagnostic stack viewer out of the box. Candidate for the volume/MPR module in Milestone D, not for the core 2D engine — PROPOSED, NOT_VERIFIED.
- **Fully custom WebGL2 engine from scratch:** full control, highest risk and slowest path; would need to re-prove decoding, windowing, and geometry correctness that Cornerstone3D already carries. Rejected for MVP (PROPOSED).

## Consequences

- Positive: proven DICOM rendering path, active maintenance, alignment with the engine VIARA's existing viewer already uses (so DICOMweb behaviour with Orthanc is already exercised).
- Negative: dependency on Cornerstone3D's release/API stability; any Cornerstone limitation (e.g. transfer-syntax support, multiframe handling) becomes the viewer's limitation until worked around — those limits must be recorded, not hidden.
- The measurement and geometry engines must stay engine-independent (see ADR-004), so a future engine swap does not invalidate measurement validation.

## What is still NOT_VERIFIED

- Cornerstone3D version, licence, and transitive dependencies for commercial redistribution (Phase 3 licence register required).
- Whether Cornerstone3D handles every transfer syntax the MVP corpus needs, and how it reports unsupported syntaxes.
- Performance on this VM is unmeasurable (no GPU, no Docker); benchmarks must run on representative hardware.
- Whether OHIF's mode system would in fact be faster for Milestone B — this ADR is a proposal, not a measurement.
- **What would change this decision:** a licence incompatibility, a transfer-syntax gap that cannot be worked around, or a Phase 3 evaluation showing VTK.js (or an OHIF-based approach) meets the MVP acceptance criteria with materially lower risk.
