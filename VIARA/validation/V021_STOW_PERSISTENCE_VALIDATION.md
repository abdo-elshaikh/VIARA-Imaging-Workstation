# v0.2.1 STOW-RS Persistence Validation

## Acceptance semantics and safeguards

STOW-RS outcomes are represented explicitly. A 2xx response without parseable
instance-level details is not converted into fabricated per-instance success.
The client parses Referenced and Failed SOP Sequences, retains incomplete or
unknown outcomes, enforces upload size limits, chunks large batches, and supports
request cancellation and response-body timeouts.

Regression cases cover HTTP 200/202 with missing response detail, partial
acceptance, authorization failures, malformed responses, failed instances,
duplicate SOPs, network errors, timeout, size limits, chunking, and cancellation.
These behaviors are covered by the v0.2.1 test suite; they are not a guarantee
that every PACS uses identical response conventions.

## Isolated Orthanc verification

Evidence file: `artifacts/validation/v021-orthanc-stow-results.json`.

The isolated Orthanc 1.13.1 + DICOMweb plugin run recorded **8/8 PASS**:

1. Isolated service started with temporary storage.
2. HTTP 401 remained an authorization error.
3. Five synthetic CT instances were stored and instance identities parsed.
4. QIDO found the expected Study, Series, and five SOP Instance UIDs.
5. WADO returned the expected SOP UID and byte-identical PixelData (131,072
   bytes).
6. Re-sending duplicate SOPs did not increase the instance count.
7. Mixed valid/corrupt input did not report all instances stored.
8. AbortController cancellation terminated the upload cleanly.

No patient data was sent; the probe used synthetic fixtures and a loopback-only
Orthanc instance.

## Limits

This is one isolated Orthanc version/configuration, not enterprise VIARA
qualification or interoperability evidence for arbitrary PACS. Authentication
flows beyond the tested 401 case, retries after uncertain network delivery, and
production endpoint authorization remain deployment-specific. The product is
not approved for clinical or production use.
