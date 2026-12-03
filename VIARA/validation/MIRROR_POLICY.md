# VIARA/validation mirror policy — frozen Phase 5 snapshot

## Policy

`VIARA/validation/datasets/` and `VIARA/validation/automated-tests/` are
**frozen snapshots, not live mirrors.**

- `VIARA/validation/datasets/` is a frozen copy of `datasets/` as of Phase 5.
- `VIARA/validation/automated-tests/` is a frozen copy of `tests/headless/`
  as of Phase 5.

They are the record of **exactly what was run against the v0.2.0 final dist
(`index-CdvEGHc6.js`)** — see `automated-tests/README.md` ("these copies are
the frozen Phase 5 record of what was run against the final dist") and
`datasets/VALIDATION-NOTE.md`. That is why they exist separately from the
live sources: a validation record must not change when the live harnesses
move on.

## Consequences

1. **Do not edit the frozen copies to match the live sources.** The live
   harnesses changed after the freeze (v0.2.1 hardening), so the two trees
   now legitimately differ. "Fixing" the mirror would rewrite the frozen
   record.
2. **Do not edit the frozen copies at all** without a deliberate re-freeze
   (see below).
3. **Do not delete the mirrors.** They are the Phase 5 evidence; the live
   sources alone do not prove what was run against the v0.2.0 final dist.

## Known, expected divergences from the live sources

Exactly three harness files differ from `tests/headless/` — frozen Phase 5
versions vs live v0.2.1 versions. Recorded in
`scripts/check-validation-mirrors.mjs` (`EXPECTED_DIVERGENCE`):

| Mirror file | Why it differs |
|---|---|
| `automated-tests/flip-rotate-pixel-diff.mjs` | Frozen Phase 5 version (viewport-element screenshots, no `--inset`). Live changed by `cea2517` (close Transform popover), `845a7f06` (canvas-only screenshots), `4715c13` (blanket `--inset 40`). |
| `automated-tests/milestone-c-check.mjs` | Frozen Phase 5 version (substring distance assertion). Live tightened by `687e9d2` (parsed calibrated distance, `\|valueMm-50\|<=0.1`). |
| `automated-tests/milestone-f-check.mjs` | Frozen Phase 5 version (no render wait). Live gained `dbbfb6e0` (wait for comparison viewport render). |

Every other file present in both a mirror and its live source is
byte-identical. Mirror-only files (frozen-only artifacts: the mirror
READMEs, `dicom-patch.mjs`, `mock-dicomweb-server.mjs`,
`phase5-integration-probe.mjs`, `datasets/SHA256SUMS`,
`datasets/VALIDATION-NOTE.md`) exist only in the frozen record.

## The datasets mirror is a subset, by design

The mirror holds the generator/validator scripts, ground-truth JSONs, and
a few small fixtures — **not** the generated `.dcm` binaries. Those are
gitignored duplicates (`.gitignore`: `VIARA/validation/datasets/**/*.dcm`
and `**/DICOMDIR`, 528+ MiB), reproducible from `datasets/` via the
generator scripts. The mirror's `datasets/SHA256SUMS` therefore references
mostly-absent files; that file is itself part of the frozen record and is
not regenerated here. (Known limitation, recorded in the independent
review: `VIARA/validation/V021_SHA256SUMS` has the same CRLF-generation
problem at the v0.2.1 level — a separate workstream.)

## Enforcement

`scripts/check-validation-mirrors.mjs` enforces this policy (dependency-free,
Node builtins only):

```
node scripts/check-validation-mirrors.mjs
```

- **Check A — frozen integrity:** every mirror file must match the sha256 in
  `scripts/validation-mirror-baseline.json`. Any changed, added, or removed
  mirror file fails.
- **Check B — source sync:** every mirror file that also exists in its live
  source must be byte-identical, unless listed in `EXPECTED_DIVERGENCE`.
  Any new divergence fails.

Exit 0 = PASS, exit 1 = FAIL. The script is not yet wired into CI; adding
it to a workflow is a follow-up (it needs no dependencies and runs in
under a second).

## Re-freezing (deliberate only)

A new validation round that supersedes the Phase 5 record re-freezes the
mirrors in one commit:

1. Copy the new live sources into the mirror directories (same subset rules
   for `datasets/` — scripts, ground truths, small fixtures; no `.dcm`).
2. `node scripts/check-validation-mirrors.mjs --write-baseline`
3. Update the `EXPECTED_DIVERGENCE` list in the script if the new freeze
   intentionally differs from the live sources, and update this file's
   freeze record below.
4. Commit the mirror files + baseline + this note together.

## Freeze record

| Frozen | Commit | Baseline |
|---|---|---|
| Phase 5 (v0.2.0 final dist `index-CdvEGHc6.js`) | `c0e005b` / `0eec1e1` (integrated) | recorded 2026-12-03 at `02f46fa` — `scripts/validation-mirror-baseline.json`, 60 files |
