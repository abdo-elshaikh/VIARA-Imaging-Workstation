# Independent Patient Identity Safety Test — VIARA Imaging Workstation

**Auditor:** Independent subagent — did not build this system. No source file was
modified during this audit (baseline only).
**Date:** 2026-12-01
**Scope audited:** `apps/viewer/`, `apps/desktop/`, `datasets/`, `tests/`,
`deployment/`, `docs/` (read-only reference to `references/VIARA-RCMS/` for the
launch contract only; nothing was run, built, or imported from it).
**Status of the system under audit:** ENGINEERING_PROTOTYPE — NOT READY for
clinical/diagnostic use (per the project's own evidence register; Gate 8 FAIL).

## 1. Baseline

- Shipped viewer dist bundle `apps/viewer/dist/assets/index-DsypEMLi.js`,
  md5 `2b25a8e5181ac78b2b3aa70988f3bc05` — **matches the claimed v6 dist**.
  Desktop `apps/desktop/viewer-dist/assets/index-*.js` has the same md5.
- All runtime checks drove the real built app in headless Chromium
  (Chrome for Testing, `chromium-1255`, software rendering), served over HTTP
  on `127.0.0.1:4173` — never `file://`. Mock DICOMweb on `:8043` (unscoped)
  and `:8044` (scoped to the phantom study only).
- Ground-truth datasets:
  - Isolation A — Study UID
    `1.2.826.0.1.3680043.8.498.63670198670743084921363012413450714471`,
    PatientID `VIARA-ISO-001`, PatientName `Ahmed^Mohamed`
    (`datasets/synthetic-isolation/ISO-A-0001.dcm`, `ISO-A-0002.dcm`).
  - Isolation B — Study UID
    `1.2.826.0.1.3680043.8.498.25973082036611962513080466720512983444`,
    PatientID `VIARA-ISO-002`, same PatientName `Ahmed^Mohamed`
    (`ISO-B-0001.dcm`, `ISO-B-0002.dcm`).
  - CT phantom — Study UID
    `1.2.826.0.1.3680043.8.498.38038141909108577931230305512492347028`
    (`datasets/synthetic-ct-phantom/IM-0001.dcm` … `IM-0005.dcm`).
- Auditor fixtures (generated with pydicom, kept in the project):
  `tests/headless/independent-audit/fixtures/ISO-A-conflict-patient.dcm`
  (same Study/Series/SOP UID as ISO-A-0001, PatientID `VIARA-ISO-999`,
  name `Other^Name`) and `ISO-A-conflict-series.dcm` (same Study UID, new
  Series UID `1.2.3.4.5.6.7.8.9`, new SOP UID `1.2.3.4.5.6.7.8.10`,
  PatientID `VIARA-ISO-999`).

## 2. Method and probe tallies

| Probe | Script | Result |
|---|---|---|
| Web isolation / launch / comparison / audit | `tests/headless/independent-audit/audit-probe-web.mjs` | 58 PASS, 4 FAIL, 9 INFO (of 71) |
| Patient mode guards / storage / scope / fetch | `tests/headless/independent-audit/audit-probe-patient.mjs` | 29 PASS, 3 FAIL, 7 INFO (of 39) |
| P4 seed diagnostic retest | `tests/headless/independent-audit/audit-probe-p4retest.mjs` | 7 PASS, 0 FAIL (of 15) |
| P4 shared-context race test (config-driven) | `tests/headless/independent-audit/audit-probe-p4retest2.mjs` | 7 PASS, **1 FAIL** (of 11) |
| P4 shared-context control (URL-param) | `tests/headless/independent-audit/audit-probe-p4control.mjs` | 8 PASS, 0 FAIL (of 11) |
| Desktop smoke | `npm run smoke` in `apps/desktop` | PASS (shell mounts, preload bridge present, zero page errors) |

Logs: `tests/headless/independent-audit/web-probe.log`,
`patient-probe.log`, `p4retest.log`, `p4retest2.log`, `p4control.log`,
`desktop-smoke.log`.

Two of the three FAILs in the first patient-probe run were **harness artifacts**,
not app defects, and were corrected and re-run rather than reported as findings:
- `PAT-P4a` (staff seed) failed because the probe read the persisted IndexedDB
  record as an object, while the app stores it as a **JSON string**. After parsing,
  the seed was confirmed present (measurements=1, keyImages=1).
- The first P4 race runs used a fresh Playwright `browser.newContext()` per phase.
  Contexts have **isolated storage**, so the patient phase could never see the
  staff record and the test was vacuous. The corrected runs
  (`audit-probe-p4retest2.mjs`, `audit-probe-p4control.mjs`) use **one shared
  browser context** for staff and patient pages — the real-world shape (staff tab
  and patient tab in the same browser profile share IndexedDB for the origin).

## 3. Findings

### PID-01 — Config-driven patient mode leaks staff key images into the Patient Viewer

- **Severity:** HIGH
- **Affected feature:** Patient Viewer (`?mode=patient` equivalent via
  `config.json`), persistence isolation between staff and patient sessions.
- **Affected implementation files:**
  - `apps/viewer/src/App.tsx` — two-step mode resolution (~lines 533–550);
    C1 persistence load effect guard (~lines 603–621); `importFiles`
    persisted-record merge (~lines 2404–2440, `setKeyImages(mergedKeyImages)`).
  - `apps/viewer/src/components/PatientView.tsx` — key-image list
    (`data-testid="patient-key-image-list"`, lines 435–439) renders
    `keyImages` received from App state.
  - `apps/viewer/dist/config.json` — deployment-time `viewerMode` setting.
- **Reproduction steps:**
  1. In web mode (same browser context/origin `http://localhost:4173`),
     import `ISO-A-0001.dcm` + `ISO-A-0002.dcm`, create a Point measurement,
     mark it as a key image. Verify the IndexedDB record for the study holds
     measurements=1, keyImages=1.
  2. Serve a copy of the exact dist with `config.json`
     `{"dicomwebBaseUrl":"http://127.0.0.1:8043","launchOriginAllowList":[],"viewerMode":"patient"}`
     on the same origin — **no `?mode=` parameter**.
  3. In the **same browser context**, open
     `http://localhost:4173/?StudyInstanceUIDs=<ISO-A>#viaraToken=<token>`.
  4. Wait for the patient study to load, open "Key images".
- **Actual result:** The patient session shows **"Key images (1)" — "Frame 1"**:
  the staff member's key image for that study is visible in the Patient Viewer.
  (Probe `P4S-e` FAIL — "LEAKED: Frame 1".) The staff record itself is not
  destroyed (measurements=1, keyImages=1 afterwards; `P4S-f` PASS), and the
  staff point is still intact on reload (`P4S-g` PASS).
- **Expected result:** Patient mode must never load saved annotations — the
  key-image list must read "No key images yet", as the mode's own contract
  states ("Patient mode: saved annotations are not loaded or saved.").
- **Evidence:**
  - `tests/headless/independent-audit/p4retest2.log` — `P4S-e FAIL`,
    shared-storage proof `P4S-c` (record visible from the patient page before
    load: measurements=1, keyImages=1), `P4S-d` (mode resolves to Patient Viewer).
  - Screenshot: `tests/headless/independent-audit/audit-patient-config-race-shared.png`
    — Patient Viewer showing "Key images (1) / Frame 1".
  - Control run `p4control.log` — `P4C-e PASS`: the **same** scenario with
    mode from `?mode=patient` (URL parameter) shows "No key images yet".
    The leak is specific to config-driven mode.
  - Code mechanism: mode is resolved in two steps — step 1 synchronously from
    `?mode=` (default `'web'`), step 2 asynchronously from `config.json`.
    The C1 load effect reads `modeRef.current` at mount, i.e. **before** step 2,
    so with config-only patient mode it runs while mode is still `'web'`,
    loads every persisted record into `persistedRef`, and `importFiles` merges
    them into live state with **no mode check**. `PatientView` then receives
    the staff `keyImages`. The same merge also loads staff measurements,
    segments, and registrations into App state (not rendered by PatientView,
    but present in memory).
- **Clinical or operational impact:** A patient opening their study on a
  browser where staff previously used the viewer (shared workstation, kiosk,
  or any deployment that sets patient mode via `config.json`) is shown staff
  work product for their study. The patient-mode isolation guarantee — the
  basis for handing patients a link — is broken in a supported deployment
  configuration. The mechanism is not scoped to key images: any persisted
  record for the launched study is loaded.
- **Required remediation:** Make the patient-mode persistence gate independent
  of mount timing: resolve the effective mode **before** the C1 load effect
  runs (e.g. gate the load on `runtimeConfigReady`, or re-check mode after
  step 2 and purge `persistedRef`/state if the resolved mode is patient), and
  add a mode check to the `importFiles` merge itself (defence in depth — the
  merge must never run in patient mode regardless of what `persistedRef`
  contains). Add a regression test that reproduces this exact scenario:
  shared browser context, staff seed, config-driven patient launch.
- **Release-blocking:** **Yes.**

### PID-02 — Duplicate SOP import is not deduplicated (same file twice → "Slice 1 / 2")

- **Severity:** MEDIUM
- **Affected feature:** Local DICOM import / study grouping.
- **Affected implementation files:**
  - `apps/viewer/src/lib/dicom.ts` — `groupIntoStudies` (line 185): groups by
    Study/Series UID with no SOP-level dedup.
  - `apps/viewer/src/App.tsx` — `importFiles` (merge ~lines 2404–2440).
- **Reproduction steps:** In web mode, import `ISO-A-0001.dcm` twice
  (same file selected twice).
- **Actual result:** The stack shows "Slice 1 / 2" — the same SOP Instance UID
  appears twice in the series. (Probe `PID-B1` FAIL, "observed Slice 1 / 2".)
- **Expected result:** Importing the same SOP Instance UID twice must be
  deduplicated (or explicitly refused with a message): slice count stays 1.
- **Evidence:** `tests/headless/independent-audit/web-probe.log` —
  `INFO PID-B1 same file imported twice -> slice count :: Slice 1 / 2`,
  `FAIL PID-B1 duplicate SOP import is deduplicated (expect 1 slice)`.
- **Clinical or operational impact:** Inflated slice counts, duplicated frames
  in the stack and in cine, ambiguous frame numbering for measurements
  ("Frame 1" of 2 where the second frame is the first image again). A
  duplicated series could mislead a reader about the number of acquired
  slices.
- **Required remediation:** Deduplicate on SOP Instance UID at import
  (first occurrence wins, subsequent duplicates skipped with an import
  summary count), and surface the skipped-duplicate count in the UI.
- **Release-blocking:** **Yes** (slice-count integrity is a diagnostic
  correctness property).

### PID-03 — Conflicting PatientID on the same SOP Instance UID is silently dropped

- **Severity:** HIGH
- **Affected feature:** Local DICOM import / patient identity attribution.
- **Affected implementation files:**
  - `apps/viewer/src/lib/dicom.ts` — `groupIntoStudies` (line 185): no
    PatientID-conflict check; first file's identity wins.
  - `apps/viewer/src/App.tsx` — `importFiles`.
- **Reproduction steps:** In web mode, import `ISO-A-0001.dcm`
  (PatientID `VIARA-ISO-001`) together with auditor fixture
  `tests/headless/independent-audit/fixtures/ISO-A-conflict-patient.dcm`
  (identical Study/Series/SOP UID, PatientID `VIARA-ISO-999`,
  PatientName `Other^Name`).
- **Actual result:** One study, 2 slices, showing only `VIARA-ISO-001`.
  The conflicting PatientID `VIARA-ISO-999` is never shown; no warning, no
  conflict flag anywhere in the UI. (Probe `PID-B2` FAIL.)
- **Expected result:** A PatientID conflict on the same SOP UID must be
  flagged loudly (refuse the conflicting file, or quarantine it into a
  separate conflict record with a visible warning) — never silently merged
  under the first file's identity.
- **Evidence:** `tests/headless/independent-audit/web-probe.log` —
  `INFO PID-B2 same SOP, conflicting PatientID -> slices=2, studies=1,
  shows ISO-999: false, shows ISO-001: true`; `FAIL PID-B2 … first file's
  identity wins silently; conflicting PatientID VIARA-ISO-999 never shown,
  no warning in UI`.
- **Clinical or operational impact:** Wrong-patient attribution with no
  signal. If files from two patients ever share a SOP UID (re-used UIDs,
  corrupted export, mislabelled media), one patient's images are displayed
  under another patient's identity and any measurement/report made on them
  is attributed to the wrong patient. This is the exact failure mode the
  isolation workstream exists to prevent.
- **Required remediation:** On import, verify PatientID (and PatientName)
  consistency per SOP UID and per Study UID; on conflict, refuse/quarantine
  the conflicting files and show an explicit, persistent warning naming both
  identities. Add `verifyNoMixing`-style checks at import time (see PID-05).
- **Release-blocking:** **Yes.**

### PID-04 — Conflicting PatientID on the same Study UID (new series) is silently dropped

- **Severity:** HIGH
- **Affected feature:** Local DICOM import / study grouping and patient
  identity attribution.
- **Affected implementation files:** Same as PID-03 —
  `apps/viewer/src/lib/dicom.ts` (`groupIntoStudies`, line 185),
  `apps/viewer/src/App.tsx` (`importFiles`).
- **Reproduction steps:** In web mode, import `ISO-A-0001.dcm` /
  `ISO-A-0002.dcm` together with auditor fixture
  `tests/headless/independent-audit/fixtures/ISO-A-conflict-series.dcm`
  (same Study UID, new Series UID `1.2.3.4.5.6.7.8.9`, new SOP UID
  `1.2.3.4.5.6.7.8.10`, PatientID `VIARA-ISO-999`).
- **Actual result:** One study under the first file's PatientID
  (`VIARA-ISO-001`); the conflicting identity is never shown and the extra
  series is merged in silently. (Probe `PID-B3` FAIL.)
- **Expected result:** Same as PID-03 — a PatientID conflict within one Study
  UID must be refused or quarantined with a visible warning.
- **Evidence:** `tests/headless/independent-audit/web-probe.log` —
  `INFO PID-B3 same Study UID, new series, conflicting PatientID ::
  studies=1, shows ISO-999: false, shows ISO-001: true`; `FAIL PID-B3 …
  merged into 1 study under first file's PatientID; conflicting identity
  silently dropped`.
- **Clinical or operational impact:** Same wrong-patient risk as PID-03, at
  the more likely real-world shape: a second patient's series filed under an
  existing Study UID is absorbed into that study and displayed as if it
  belonged to the first patient.
- **Required remediation:** Same as PID-03 (per-study PatientID consistency
  check at import, refuse/quarantine + visible warning).
- **Release-blocking:** **Yes.**

### PID-05 — `verifyNoMixing` is never called at runtime (test-only guard)

- **Severity:** LOW
- **Affected feature:** Study isolation defence in depth.
- **Affected implementation files:**
  - `apps/viewer/src/lib/isolation.ts` — `verifyNoMixing` (defined, used only
    in `apps/viewer/src/lib/launch-isolation.test.ts`).
  - `apps/viewer/src/App.tsx` — no runtime call site.
- **Reproduction steps:** Code search: `verifyNoMixing` has call sites only
  in `launch-isolation.test.ts`; none in `App.tsx` or any other runtime file.
- **Actual result:** The mixing check exists as a tested pure function but is
  never executed against live imported studies.
- **Expected result:** Call it after every import/launch merge and surface a
  failure as a blocking UI warning (it would have caught PID-03/PID-04 at
  runtime if wired to the study list).
- **Evidence:** `grep -rn verifyNoMixing apps/viewer/src apps/viewer/tests tests`
  — runtime hits: none; test hits only.
- **Clinical or operational impact:** Low on its own (it is a second line of
  defence, not the primary control), but it is the cheapest available
  mitigation for PID-03/PID-04 and its absence means the only identity
  checks are the ones that just failed.
- **Required remediation:** Wire `verifyNoMixing` into the post-import path
  and the launch path; on failure, block display and show the conflict.
- **Release-blocking:** No (remediation is folded into PID-03/PID-04).

## 4. Verified behaviour (no finding — reproduced and passing)

- **Study isolation (PID-A1–A12, web probe):** Two same-name/different-ID
  studies list separately; both PatientIDs shown; a point annotation on study A
  does not appear under study B; metadata shows the correct PatientID per study;
  the point returns on switching back; it persists across reload for A only;
  JSON export binds the point to study A's UID only (B's record empty).
- **Comparison refusal (PID-C1/C2):** Current-vs-prior comparison of the two
  same-name studies is refused with an explicit message ("Comparison refused:
  Patient ID mismatch — current study is Patient VIARA-ISO-001 and prior study
  is Patient VIARA-ISO-002…"); no comparison view opens. `canCompare`
  (`apps/viewer/src/lib/sync.ts`) uses exact Patient ID equality; name is never
  used; missing ID refuses.
- **Launch-mode tests (PID-D1–D7):** Missing token → `missing-token` error, no
  token stored, no study loaded. Malformed UID `1.2..3` → error, token stripped
  from URL, not stored. Expired fragment `exp=1000000000` and expired JWT `exp`
  claim → `token-expired`, stripped, not stored. Valid launch → fragment
  stripped, token in sessionStorage only; out-of-scope import refused explicitly
  ("Skipped 1 out-of-scope study in launched mode…"), study never displayed, no
  IndexedDB study record for it, refusal audited, launch token retained. Closing
  the last in-scope study discards the launch token; closing one of two keeps
  it. Failed launch blocks local import entirely.
- **Patient-mode guard (PAT-P1):** Measure attempt is refused visibly
  ("Patient mode is read-only: measurements is not available…",
  "Action refused: measure. No measurement was created.") and audited as an
  error event. No forbidden panels/tools render (except the Measure attempt
  surface, by design). Header Import buttons disabled; no `.main` drop-zone in
  patient mode; file inputs unreachable. After a patient launch, IndexedDB
  `study-data` holds only `viara.audit.log` — no study record; localStorage
  holds no persistence keys (only `loglevel` and Cornerstone capability keys).
  Zero page errors.
- **Patient scope refusals (PAT-P2):** Multi-study launch refused
  ("Patient Viewer opens one study at a time… Refusal code: multi-study-scope.
  No study was loaded."). No-launch patient mode refused (`no-launch`).
- **Patient fetch failures (PAT-P3a/b/d):** Out-of-scope study fetch → visible
  `patient-load-error` (real client 403/401 surfaced); no images shown. No
  DICOMweb endpoint configured → visible load error, never a silent empty viewer.
- **Patient close-study (PAT-P5):** The Close-study button is enabled in patient
  mode, but closing discards the launch token and shows the no-study screen —
  verified safe, not a finding.
- **Live gateway (unauthenticated probes only, no credentials used):**
  `GET https://viara.tailcdb840.ts.net/api/pacs/dicom-web/studies` → HTTP 401
  `{"error":"Access Denied: No Token Provided"}`.
  `POST https://viara.tailcdb840.ts.net/api/pacs/viewer-session` (empty JSON) →
  HTTP 403 `CSRF token validation failed` / `CSRF_ERROR`. Sanity `GET /` → 200.
  Auth is enforced at the gateway, matching the Milestone G launch contract.

## 5. NOT_VERIFIED

Anything below was **not** reproduced by this audit and must not be read as PASS.

- Live PACS behaviour beyond the two unauthenticated gateway probes above
  (no live PACS in this environment; mock DICOMweb server only).
- Real clinical series (all runtime checks used synthetic datasets and
  auditor fixtures).
- First render on the user's GPU machine / real browser render (headless
  Chromium with software rendering only in this VM).
- Patient launch against the real VIARA portal (mock only).
- Docker deployment (no Docker in this VM — Dockerfile never built, stack
  never run; see the security audit doc for the static CSP/config findings).
- CSP enforcement in a running server.
- Memory behaviour at scale (large series, long sessions).
- Windows/macOS desktop installer and native file dialogs on a real machine.
- Whether the `importFiles` merge in patient mode also exposes staff
  **measurements/segments/registrations** through any other surface
  (they are loaded into App state by the same PID-01 mechanism but are not
  rendered by PatientView; only key images were observed leaking).
