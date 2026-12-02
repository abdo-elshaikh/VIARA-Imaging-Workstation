# Validation — automated tests index

Copies of the headless harness scripts (the live originals stay in
`tests/headless/` and `apps/viewer/tests/`; these copies are the frozen
Phase 5 record of what was run against the final dist
`index-CdvEGHc6.js`). Diagnostic one-offs (`*diag*.mjs`) are excluded.

| Harness | Checks (final dist) | Result |
|---|---|---|
| `modes-check.mjs` | 25 | 25/25 PASS |
| `milestone-c-check.mjs` | 33 | 33/33 PASS (Phase 4) |
| `milestone-d-probe.mjs` | 19 | 19/19 PASS (Phase 4) |
| `milestone-e-check.mjs` | 34 | 34/34 PASS (Phase 4) |
| `milestone-f-check.mjs` | 37 | 37/37 PASS (Phase 5 re-run) |
| `flip-rotate-pixel-diff.mjs` | 35 | 35/35 PASS (Phase 4) |
| `phase2-remediation-check.mjs` | 34 | 34/34 PASS (Phase 4) |
| `wave2-check.mjs` | 64 | 64/64 PASS (Phase 4) |
| `wave3-check.mjs` | 9 | 9/9 PASS (Phase 4) |
| `wave4-check.mjs` | 59 | 59/59 PASS (Phase 4) |
| `remediation-check.mjs` | 26 | 26/26 PASS (Phase 5 re-run) |
| `cache-eviction-check.mjs` | 7 | 7/7 PASS (Phase 4) |
| `import-integrity-check.mjs` | 16 | 16/16 PASS (Phase 4) |
| **Total** | **370** | **370/370 PASS** |

Supporting servers (copies): `mock-dicomweb-server.mjs` (+ `.d.mts` types) —
QIDO-RS/WADO-RS/STOW-RS mock on :8043; `mock-scoped-server.mjs` — scoped
launch-token mode on :8044. Phase 5 protocol probe:
`phase5-integration-probe.mjs` (20 PASS, 2 NOT IMPLEMENTED — STOW
persistence, mock QIDO issuer; see `completion/phase5/delivery-report.md` §1).

Run convention: `TMPDIR=~/workspace/.verify-tmp/phase5 flock -w 1800
~/workspace/.verify-tmp/headless.lock node tests/headless/<harness>.mjs`.
Unit suite: `cd apps/viewer && npm test` — 52 files / 835 tests PASS.
