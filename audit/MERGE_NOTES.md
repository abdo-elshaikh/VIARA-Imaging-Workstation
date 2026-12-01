# MERGE NOTES — findings register consolidation (coordinator, 2026-12-01)

## Inputs
Six workstream CSVs (`audit/findings/w1.csv` … `w6.csv`), uniform 17-column schema.
New findings before merge: 71 (0 P0, 5 P1, 23 P2, 43 P3).

## Deduplication (merged away — 2 rows)
- **A2-07 → A3-01.** Same defect: PNG export ignores display transforms (Flip H / Rotate). Kept A3-01 (P1; reproduced with pixel diffs by both W2 and W3). A2-07's evidence is cited in A3-01's record via the merge note.
- **A1-03 → A2-08.** Same defect: file without SOP Instance UID cannot be deduped; re-import doubles the stack. Kept A2-08 (reproduced re-import doubling). A1-03's evidence is cited in A2-08's record.

## Linked, not merged (kept separate — remediation must adjudicate)
- **A5-01 ↔ A2-01.** A5-01 is the generic unsupported-transfer-syntax silent black viewport; A2-01 is the specific JPEG Lossless 4.57 case with a 3× pixel array. Remediation must determine whether one root cause (decoder result handling) covers both. Note also: W2 confirmed AUD-10 fixed for *unknown* transfer syntax (explicit error for 4.99) — the AUD-10 fix does not cover 4.57, which is a nominally-supported syntax that decodes wrong.
- **A5-02 ↔ B-14.** A5-02 is the residual of prior blocker B-14 (panel mount-time state still sends the stored settings token). B-14 is PARTIAL, not fixed.
- **A1-01 ↔ READ-01.** A1-01 is a recurrence of READ-01 against the redesigned dist. READ-01 re-check: STILL FAILING.

## Severity normalisation
W6's re-check rows used prior labels (`HIGH (prior)` etc.); normalised HIGH→P1, MEDIUM→P2, LOW→P3, INFO→P3 in `PRIOR_FINDINGS_STATUS.csv`.
W6's re-check rows for B-12, B-17, READ-01 had verdict/evidence text in the wrong columns; verdicts repaired from the W6 report and probe logs (B-12 CONFIRMED-FIXED, B-17 CONFIRMED-FIXED, READ-01 STILL FAILING).

## Numbering gaps
- `w3.csv` IDs skip A3-03 and A3-05 (never issued). IDs are kept as issued; the gap is documented, not renumbered.
- `w4.csv` contains 21 new rows + 5 re-check rows; `w6.csv` contains 11 new rows + 11 re-check rows. Other workstreams recorded their re-checks in their docs; those were compiled into `PRIOR_FINDINGS_STATUS.csv` from the workstream reports (65 rows, 47 distinct prior IDs).

## Prior-findings adjudication (conflicts between workstreams)
- **B-14 → PARTIAL.** W1 recorded CONFIRMED-FIXED (guards/storage); W5 reproduced the panel mount-time stale-token send (A5-02). The panel path is decisive.
- **AUD-09 → PARTIAL.** W2 recorded the limitation as fixed (frame-1 + note); W3 shows the note is unconditional static text with a stale code comment. Behaviour fixed; presentation partial.
- **PERF-006 → PARTIAL.** W3 NOT REPRODUCIBLE (+1.2 MB/5 cycles); W5 PARTIAL (small residual +1.7 MB/10 cycles after forced GC). Runaway growth is gone; a small residual remains.
- **B-15 → CONFIRMED-FIXED.** W3 and W5 agree (7/7 eviction, plateau 512.0 MB / 256 images).
- **READ-01 → STILL FAILING.** W1 (A1-01) and W6 agree: shipped AppImage embeds the pre-redesign dist.
- **B-16 → STILL FAILING.** W1 and W6 agree: no Windows installer; wine32 missing.
- **V3-02 → NOT REPRODUCIBLE.** W6: `win-unpacked/` is gone (trashed by the parent agent after the v7 upload).

## Final register counts
`MASTER_FINDINGS_REGISTER.csv`: **69 rows — 0 P0, 5 P1, 22 P2, 42 P3** (all Implementation status OPEN, Final status OPEN).
`PRIOR_FINDINGS_STATUS.csv`: 65 rows / 47 distinct prior IDs — 49 CONFIRMED-FIXED, 8 STILL FAILING, 6 PARTIAL, 2 NOT REPRODUCIBLE.
`REMEDIATION_REGISTER.csv`: skeleton (Wave by severity: P0/P1 → Wave 1, P2 → Wave 2, P3 → Wave 4; A1-01 → Wave 5). Wave assignments are proposals for the remediation coordinator to confirm — P2 architecture/performance items (e.g. A1-02 god component, A5-05/A5-11 cache/heap, A3-08 circular cross-check, A3-10 test coverage) belong in Wave 3 by the prompt's wave definitions, and the coordinator should reassign them.
`FEATURE_PARITY_RECONCILIATION.csv`: copy of W1's parity table (94 rows).
`REQUIREMENTS_TRACEABILITY_MATRIX.csv`: 94 parity rows + explicitly referenced findings only (no inferred links).
`DESIGN_ACCEPTANCE_MATRIX.csv`: A4 rows + V4-01/V4-02.
`EVIDENCE_REGISTER.csv`: 88 files under audit/ + artifacts/audit/ at merge time.
