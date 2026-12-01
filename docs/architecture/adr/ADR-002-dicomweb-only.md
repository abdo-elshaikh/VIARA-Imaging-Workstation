# ADR-002 — DICOMweb-only PACS access (PROPOSED)

**Status:** PROPOSED — not decided, not implemented, not tested.
**Date:** 2026-12-01

## Context

PACS access can be native DICOM networking (C-ECHO, C-FIND, C-MOVE, C-GET, C-STORE over TCP/DICOM) or DICOMweb (QIDO-RS, WADO-RS, STOW-RS over HTTPS). A browser cannot speak native DICOM directly. VIARA's existing architecture already uses Orthanc behind a backend DICOMweb gateway, and the existing OHIF viewer uses only DICOMweb through that gateway.

## Decision (proposed)

**The standalone viewer talks to PACS only via DICOMweb (QIDO-RS / WADO-RS in MVP; STOW-RS later). No native DICOM networking in the browser.**

- In VIARA mode, the viewer talks to the existing VIARA backend DICOMweb gateway (which talks to Orthanc). The viewer does not talk to Orthanc directly in VIARA mode (PROPOSED — to be confirmed against the gateway contract).
- In any-PACS mode, the viewer talks to the centre's DICOMweb endpoint directly over HTTPS.
- Native DICOM operations (C-STORE from a modality, C-MOVE, MWL generation) remain server-side concerns of Orthanc / the VIARA backend, not of the viewer.

## Alternatives considered

- **Native DICOM via a desktop/native helper or a backend proxy:** needed only if a target PACS exposes no DICOMweb at all. Deferred — if a customer PACS is DICOM-only, the integration is a separate gateway service, not a change to the viewer.
- **Direct Orthanc REST access from the viewer:** rejected (PROPOSED) — Orthanc's REST API is not a DICOMweb contract, would bypass the backend's authorisation/token scoping, and would couple the viewer to one PACS product.

## Consequences

- Positive: one protocol, one auth model (bearer tokens), works in any modern browser, matches the existing VIARA gateway, and keeps patient-isolation enforcement server-side.
- Negative: the viewer inherits the gateway's limitations — if the gateway does not expose an operation or a transfer syntax, the viewer cannot work around it client-side. Those gaps must be listed as known limitations.
- The viewer must handle DICOMweb failures explicitly (timeouts, 401/403, unsupported syntax) with user-visible errors, never a blank viewport.

## What is still NOT_VERIFIED

- The exact QIDO/WADO surface of the VIARA backend gateway (operations, query parameters, transfer-syntax support, error behaviour).
- The any-PACS authentication mechanism (bearer vs basic vs OIDC — per-deployment, not yet specified).
- Whether any target customer PACS lacks DICOMweb (would trigger the deferred gateway option above).
