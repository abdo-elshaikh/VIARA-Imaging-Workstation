# ADR-003 — Standalone deployment and boundaries (PROPOSED)

**Status:** PROPOSED — not decided, not implemented, not tested.
**Date:** 2026-12-01

## Context

The user requires the viewer to be a standalone architectural unit ("وحده مستقلة معماريه"), not a component inside VIARA RIS and not a modification of the existing OHIF integration. VIARA RCMS is a monorepo (Node/Express backend, React frontend, portal, PostgreSQL, Redis, Orthanc, OHIF) deployed by Docker Compose. The viewer must be sellable both as part of VIARA and on its own to centres that already have a PACS.

## Decision (proposed)

**The viewer is a separate app with separate deployment and its own contracts.**

- **Separate app:** its own codebase and build (PROPOSED: React + TypeScript + Vite, matching the VIARA frontend stack — a proposal, not a decision), its own versioning and release, served as a static web app over HTTPS.
- **Separate deployment:** deployable without the VIARA RIS; in VIARA deployments it sits beside RCMS (same origin or an allow-listed origin — NOT_VERIFIED, affects CSP/cookies/postMessage) and talks only to the DICOMweb gateway and the launch/auth contract.
- **Own contracts:** (a) launch contract — verified Study UID + short-lived study-scoped token; (b) DICOMweb contract — QIDO/WADO against a gateway or a PACS; (c) audit contract — study open / measurement save / export events. No other integration surface.
- **No direct RIS database access. No shared-code coupling.** The viewer does not import VIARA RCMS code, does not read its PostgreSQL database, and does not depend on its frontend. Shared concepts (patient identity, branch/tenant) are passed through the launch contract as verified identifiers, not shared libraries.
- **Existing OHIF stays:** OHIF 3.12.6 remains the existing VIARA integration and a reference. It is not the host of the new viewer and is not removed by this project.

## Alternatives considered

- **Viewer as a component inside the VIARA frontend:** rejected — it would inherit the RIS release cycle, coupling, and deployment, and could not be sold standalone.
- **Viewer as a customised OHIF fork:** rejected as the primary path for the same independence reasons (see ADR-001); OHIF remains a reference and a fallback.
- **Viewer as a backend service with server-side rendering:** rejected for MVP — the viewer is a pure client; patient pixels are fetched by the browser under a scoped token, and no patient data is stored in the viewer tier.

## Consequences

- Positive: independent release cadence, independent testing, sellable standalone, and a clean failure boundary (a viewer failure cannot corrupt RIS data, and vice versa).
- Negative: a second app to deploy, monitor, and secure; the launch/auth contract must be designed and maintained deliberately, or the two systems drift apart. Contract drift is a named risk in the risk register (to be created in Phase 18).
- The standalone viewer must still be verified against the real VIARA gateway — independence is architectural, not a reason to skip integration testing.

## What is still NOT_VERIFIED

- Same-origin vs separate-origin serving (affects CSP, cookies, postMessage origin allow-list).
- Exact launch-contract shape (parameter names, token endpoint, lifetime, renewal) — the existing OHIF gateway is the reference to read.
- How the viewer is packaged for a standalone customer (installer / static hosting / container) — deferred beyond MVP.
- Desktop shell — explicitly deferred; if added later it must reuse this same web app, not a second viewer.
