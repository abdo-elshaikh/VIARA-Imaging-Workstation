# Validation — test results index (Phase 5)

Final dist for every result below: `apps/viewer/dist/assets/index-CdvEGHc6.js`,
md5 `7231b5c063e260d9b8057a8dadb8d4ec`,
sha256 `4d5988a29bb478caf00ee703ef019af3a7b1fea1739390b5b94982caf1d965c6`
(rebuilt byte-identical in Phase 5; `build-verified.log`).

## Phase 5 re-runs (this directory)

| File | Result |
|---|---|
| `vitest.log` | Vitest **52 files / 835 tests PASS** |
| `tsc.log` | `npx tsc -b` exit 0, **0 errors** |
| `build-verified.log` | `npm run build:verified` mount gate **PASS** (phantom imported, frame 1 → 3, prefetch settled, 0 page errors) |
| `h-modes-check.log` | **25/25 PASS** (staff + patient launch; 6 allowed / 11 refused in patient mode) |
| `h-milestone-f-check.log` | **37/37 PASS** (comparison identity incl. B-13 issuer gate) |
| `h-remediation-check.log` | **26/26 PASS** (B-01 renewal, B-12 patient launch, expiry handling) |
| `integration-probe.json` | DICOMweb interop probe: **20 PASS, 2 NOT IMPLEMENTED** (STOW persistence, mock QIDO issuer) — see `completion/phase5/delivery-report.md` §1 |
| `validate-geometry.log` | **47/47 PASS** |
| `validate-volume.log` | **36/36 PASS** |
| `validate-large_series.log` | **15/15 PASS** |
| `validate-comparison.log` | **10/10 PASS** |
| `ipc-validation.log` | Desktop IPC **15/15 PASS** (non-hidden TMPDIR) |
| `navigation-policy.log` | Desktop navigation policy **7/7 PASS** |
| `desktop-mount.log` | Desktop payload mount **PASS** (`?mode=desktop`, 0 page errors) |
| `appimage-smoke.log` | AppImage 0.1.0 smoke **exit 0, mounted, 0 page errors**, IPC abuse probes all rejected |
| `upgrade-0.1.1-smoke.log` | Upgrade 0.1.0 → 0.1.1 **PASS** (smoke exit 0, prefs marker preserved) |
| `rollback-0.1.0-smoke.log` | Rollback 0.1.1 → 0.1.0 **PASS** (smoke exit 0, prefs marker preserved) |
| `pack-linux.log` / `dist-linux.log` / `dist-linux-0.1.1.log` | `pack:linux` exit 0; `dist:linux` 0.1.0 + 0.1.1 exit 0 |

## Phase 4 final sweep (same dist, `completion/phase4/redesign-report.md` §9)

`phase4-final-harness-summary.txt` + `h-summary.txt` (copies of
`completion/phase2/logs/h-summary.txt`): **370/370 checks PASS** across
11 harnesses (milestone-c 33/33, milestone-e 34/34, milestone-f 37/37,
flip-rotate 35/35, phase2-remediation 34/34, wave2 64/64, wave4 59/59,
modes 25/25, remediation 26/26, cache-eviction 7/7, import-integrity 16/16).
Python validators 47/47, 36/36, 15/15, 10/10 (re-run in Phase 5, logs above).
