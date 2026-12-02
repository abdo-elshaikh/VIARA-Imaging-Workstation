# Validation datasets — Phase 5 note

This directory is an exact copy of the repo's `datasets/` (Phase 5),
excluding the Python virtual environment (`.venv` — tooling, reproducible
via `python -m venv` + `pip install pydicom numpy`). 767 files; hashes in
`SHA256SUMS` in this directory (`sha256sum -c SHA256SUMS` passes).

**No patient data anywhere. Synthetic datasets only.**

Validator results on the final dist (Phase 5 re-run): geometry **47/47**,
volume **36/36**, large-series **15/15**, comparison **10/10** — logs in
`../test-results/validate-*.log`.

## Stale lines in the copied `README.md` (frozen copy — not edited here)

The `README.md` in this directory is the repo's dataset README, copied
verbatim. Two of its statements predate Phase 3 and are now wrong; the
corrections live in the Phase 3 report, not by editing this frozen copy:

- `W2-DEFLATED.dcm` is described as "not decodable by this viewer (A2-03)".
  **Superseded:** Phase 3 D-03 accepts Deflated via in-app inflate
  (pixel md5 vs pydicom, 12/12 headless checks PASS).
- Volume validation is quoted as "**25 PASS**" and geometry as "**47 PASS**".
  Current: volume **36/36**, geometry **47/47** (validators extended since).

Other additions since that README was written: the qualified suite
(`synthetic-qualified-suite/`), Phase 3 fixtures (`phase3-fixtures/`), and
the comparison set's IssuerOfPatientID patch (`VIARA-HOSP-A`, Phase 4).
