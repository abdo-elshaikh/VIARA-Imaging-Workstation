# Independent Security Audit — VIARA Imaging Workstation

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
  and `:8044` (scoped to the phantom study only, tokens
  `mock-scoped-token` / `mock-expired-token` / `mock-renewed-token`).
- Live-gateway probes were **unauthenticated only**: `GET
  https://viara.tailcdb840.ts.net/api/pacs/dicom-web/studies` (expect 401) and
  `POST /api/pacs/viewer-session` (expect 403 CSRF). No credentials were used,
  no vault login was touched, no auth bypass was attempted.
- Secrets sweep: grep over `apps/viewer/src`, `apps/desktop/src`, `deployment`
  — clean (see §4). Zero `console.*` in viewer `src/`; zero
  `dangerouslySetInnerHTML` / `innerHTML` / `eval` / `postMessage` in
  viewer/desktop `src/`.

## 2. Method and probe tallies

| Probe | Script | Result |
|---|---|---|
| Web isolation / launch / audit / DICOMweb UI | `tests/headless/independent-audit/audit-probe-web.mjs` | 58 PASS, 4 FAIL, 9 INFO (of 71) |
| Patient mode guards / storage / scope / fetch | `tests/headless/independent-audit/audit-probe-patient.mjs` | 29 PASS, 3 FAIL, 7 INFO (of 39) |
| P4 seed diagnostic retest | `tests/headless/independent-audit/audit-probe-p4retest.mjs` | 7 PASS, 0 FAIL (of 15) |
| P4 shared-context race test (config-driven) | `tests/headless/independent-audit/audit-probe-p4retest2.mjs` | 7 PASS, **1 FAIL** (of 11) |
| P4 shared-context control (URL-param) | `tests/headless/independent-audit/audit-probe-p4control.mjs` | 8 PASS, 0 FAIL (of 11) |
| Desktop smoke | `npm run smoke` in `apps/desktop` | PASS |

Logs: `tests/headless/independent-audit/web-probe.log`,
`patient-probe.log`, `p4retest.log`, `p4retest2.log`, `p4control.log`,
`desktop-smoke.log`.

Two of the three FAILs in the first patient-probe run were **harness artifacts**,
not app defects: `PAT-P4a` failed because the probe read the persisted IndexedDB
record as an object while the app stores it as a JSON string (after parsing, the
seed was confirmed present), and the first P4 race runs used a fresh Playwright
context per phase — contexts have isolated storage, so the patient phase could
never see the staff record. Both were corrected and re-run (see the patient
identity test doc, §2). `PAT-P6` was a real finding and is SEC-01 below.

## 3. Findings

### SEC-01 — Stale settings token shadows the scoped launch token (patient fetch uses the wrong credential)

- **Severity:** HIGH
- **Affected feature:** DICOMweb client token resolution; patient launch.
- **Affected implementation files:**
  - `apps/viewer/src/lib/dicomweb.ts` — `resolveDicomWebToken` (lines 129–148):
    explicit argument wins, **then the settings token
    (`viara.dicomweb.token`), then the launch token
    (`viara.launch.token`)**. Documented in the file header (lines 16–19).
  - `apps/viewer/src/lib/launchFetch.ts` — patient auto-fetch (cap 2000
    instances) resolves its token through this client.
- **Reproduction steps:**
  1. In a browser tab, seed `sessionStorage['viara.dicomweb.token'] =
     'stale-staff-settings-token'` and
     `sessionStorage['viara.dicomweb.baseUrl'] = 'http://127.0.0.1:8044'`
     (the scoped mock, which accepts only `mock-scoped-token`).
  2. Patient-launch the phantom study with the valid scoped token:
     `http://localhost:4173/?mode=patient&StudyInstanceUIDs=<phantom>#viaraToken=mock-scoped-token`.
- **Actual result:** The patient load **fails** — "No study open" / "Could not
  load the study. DICOMweb server rejected the request (HTTP 401): the token
  is expired or not accepted." The client sent the stale settings token, not
  the scoped launch token. (Probe `PAT-P6` FAIL.)
- **Expected result:** A launch-scoped token must take precedence over any
  ambient settings token for a launched (especially patient) session — or, at
  minimum, the settings token must be ignored/cleared when a launch token is
  present. A valid scoped launch must load.
- **Evidence:**
  - `tests/headless/independent-audit/patient-probe.log` — `FAIL PAT-P6
    patient fetch uses the scoped launch token, not a stale settings token`,
    `INFO PAT-P6 … load-error: … HTTP 401 … token is expired or not accepted`.
  - Code: `apps/viewer/src/lib/dicomweb.ts:129–148` (settings before launch).
- **Clinical or operational impact:** Twofold. (a) **Availability:** any
  browser where a staff settings token lingers (same tab/profile — and the
  settings token survives close-study until tab close, see SEC-10) breaks
  every subsequent patient launch with a misleading "token expired" error.
  (b) **Authority confusion:** the request is sent with staff credentials
  instead of the study-scoped token, defeating the launch contract's scoping
  model — a broader staff token is exercised on behalf of a patient session.
  The 401 here is the mock being strict; a permissive gateway would have
  served data under the wrong authority.
- **Required remediation:** Invert the precedence for launched sessions
  (launch token first, settings token only when no launch token exists), or
  clear/ignore `viara.dicomweb.token` whenever a launch token is consumed.
  Add a regression test: stale settings token + valid scoped launch token →
  study loads (the exact PAT-P6 scenario).
- **Release-blocking:** **Yes.**

### SEC-02 — Bare credential with no key label / token shape is stored verbatim in the audit log

- **Severity:** MEDIUM
- **Affected feature:** Audit log integrity / secret redaction.
- **Affected implementation files:**
  - `apps/viewer/src/lib/audit.ts` — `redactAuditDetail` (line 121);
    applied at storage (line 275). Documented as best-effort (line 79).
  - `apps/viewer/src/App.tsx` — `measurementSummary` puts full annotation
    text/label into audit detail.
- **Reproduction steps:** In web mode, create a point annotation and edit its
  label to a bare passphrase with no key label and no token shape
  (e.g. `hunter2barepassphrase`), then inspect the stored audit log in
  IndexedDB (`viara-viewer` / `study-data` / `viara.audit.log`).
- **Actual result:** The bare passphrase is **stored verbatim** in the audit
  log (and survives into the audit JSON export path). (Probe `SEC-E5` FAIL —
  "BARE SECRET STORED VERBATIM (known best-effort gap)".)
- **Expected result:** No user-typed secret should persist in the audit log;
  at minimum, annotation text that lands in audit detail should be
  truncated/never include free-text labels, or the audit store should be
  treated as sensitive data.
- **Evidence:** `tests/headless/independent-audit/web-probe.log` —
  `FAIL SEC-E5 bare credential with no key label / no token shape
  (best-effort limit)`. Control cases all passed: `password=…`, JWT-shaped
  strings, 48-char token-like runs, and `Authorization: Bearer …` pasted into
  annotations were all redacted (`SEC-E1–E4` PASS); the JSON export redacts
  the same shapes (`SEC-E6` INFO); a corrupt audit log does not crash the app
  on reload (`SEC-E7` PASS).
- **Clinical or operational impact:** Secrets typed into annotation labels
  (a plausible mistake — labels are free text) persist in a client-side store
  and in any exported audit JSON, recoverable by anyone with access to the
  browser profile or the export file. The redactor only recognises labelled
  credentials, JWT shapes, long token-like runs, and `Bearer` headers — a
  plain passphrase defeats it by design.
- **Required remediation:** Stop putting free-text annotation labels into audit
  detail (log the measurement id/kind and a hash or truncated label instead),
  and document that the audit log is sensitive data (retention + export
  handling). Treat the redactor as a second line of defence, not the control.
- **Release-blocking:** No (documented best-effort limit; fix is required
  before clinical use, but the failure mode needs a user to type a secret
  into an annotation label).

### SEC-03 — Expired launch token in patient mode shows a misleading "no launch" message

- **Severity:** LOW
- **Affected feature:** Launch error reporting in patient mode.
- **Affected implementation files:**
  - `apps/viewer/src/lib/launch.ts` — expiry detection (`exp` fragment →
    JWT `exp` claim → `iat` + 600 s; lines 42–53, 183–205, 229–260).
  - `apps/viewer/src/App.tsx` — launch-failure handling (~lines 575–600);
    `components/PatientView.tsx` scope-refusal rendering.
- **Reproduction steps:** Open
  `http://localhost:4173/?mode=patient&StudyInstanceUIDs=<ISO-A>#viaraToken=tok-patient-exp&exp=1000000000`
  (expired token).
- **Actual result:** The app shows the generic no-launch refusal — "No study
  was launched for Patient Viewer. Open your images from VIARA. … Refusal
  code: no-launch. No study was loaded." The word "expired" appears nowhere.
  Nothing loads (safe), but the cause is misreported. (Probes `PAT-P3c` FAIL
  and `P3R-c` — `expired-word=false, no-launch-screen=true, images=false`.)
- **Expected result:** An expired launch must be reported as expired
  ("Your link has expired — return to VIARA for a new link"), distinct from
  "no launch was attempted". (Web mode already reports `token-expired` for
  the same input — probe D3 PASS.)
- **Evidence:** `tests/headless/independent-audit/p4retest.log` —
  `INFO P3R-c body text :: … No study was launched for Patient Viewer. …
  Refusal code: no-launch.`; `patient-probe.log` — `FAIL PAT-P3c`.
- **Clinical or operational impact:** Low — nothing unsafe loads. The impact
  is support/UX: a patient with an expired link is told no study was launched,
  which points them (and support staff) at the wrong cause and the wrong fix.
- **Required remediation:** In patient mode, surface the launch-failure code
  (`token-expired`, `missing-token`, etc.) in the refusal screen instead of
  collapsing all failures into `no-launch`.
- **Release-blocking:** No.

### SEC-04 — No renewal timer: sessions longer than 600 s hit token expiry mid-review

- **Severity:** MEDIUM
- **Affected feature:** Launch-token lifecycle / session continuity.
- **Affected implementation files:**
  - `docs/reverse-engineering/18-viara-launch-contract.md` §5.2 — no renewal
    timer by design; `renewLaunchToken` shape exists, caller owns scheduling;
    renewal expected every 8 min.
  - `apps/viewer/src/lib/launch.ts` — token lifetime 600 s (`iat` + 600 s
    default, line 125); `apps/viewer/src/lib/dicomweb.ts` — pre-request
    expiry re-check (lines 168–213) refuses expired tokens client-side.
- **Reproduction steps:** Code review + runtime confirmation that no renewal
  is scheduled: launch with a valid token, wait past expiry (or use an expired
  token), attempt a DICOMweb call → `token-expired` (probes D3/D4, SEC-F4
  PASS). No code path calls `renewLaunchToken` on a timer.
- **Actual result:** Tokens live at most 600 s; a review session longer than
  10 minutes fails mid-study with `token-expired` and the only recovery is a
  fresh launch from VIARA.
- **Expected result:** The viewer schedules renewal at ~8 minutes (as the
  launch contract documents) so a normal review session is not interrupted,
  or the session limit is surfaced to the user before expiry.
- **Evidence:** `docs/reverse-engineering/18-viara-launch-contract.md` §5.2;
  runtime probes D3/D4/F4 (expired → `token-expired`, no renewal attempted).
- **Clinical or operational impact:** A radiologist mid-review loses access
  to the study after 10 minutes and must re-launch; unsaved in-progress work
  is at risk (persistence saves locally, but the study itself must be
  re-fetched). For clinical use this is a workflow-breaking limit, not an
  edge case — reviews routinely exceed 10 minutes.
- **Required remediation:** Implement the documented renewal scheduling
  (renew at ~8 min via the mock-verified renew endpoint shape; re-verify
  against the live gateway), plus a pre-expiry warning.
- **Release-blocking:** **Yes** (for clinical release; the fix is small and
  the contract already defines it).

### SEC-05 — Desktop: `sandbox: false` plus an unvalidated `viara:read-dicom-file` IPC channel

- **Severity:** MEDIUM
- **Affected feature:** Desktop Workstation (Electron) renderer isolation.
- **Affected implementation files:**
  - `apps/desktop/src/main.ts` — `sandbox: false` (line 285);
    `viara:read-dicom-file` IPC handler (lines 198–207): validates only that
    the path is a non-empty string, is a file, and is ≤1 GiB — no path,
    extension, or allow-list validation.
  - `apps/desktop/src/preload.ts` — bridge exposes the channel (line 30).
  - `apps/desktop/src/main.ts` — `getAppInfo` exposes `userDataDir` to the
    renderer (line 230).
- **Reproduction steps:** Code review (static; the desktop shell itself was
  smoke-tested headless — `npm run smoke` PASS — but no IPC abuse test was
  run, because exploiting it would require renderer code execution).
- **Actual result:** Any code running in the renderer with access to the
  preload bridge can read **any file on the machine up to 1 GiB** through the
  IPC channel (e.g. `~/.ssh/id_ed25519`, browser profile files, documents),
  with no sandbox as a second layer.
- **Expected result:** The IPC handler should allow-list the file types it
  serves (DICOM extensions / MIME sniffing) and, ideally, restrict reads to
  user-selected files or directories; the renderer should run sandboxed
  (`sandbox: true`) as Electron recommends.
- **Evidence:** `apps/desktop/src/main.ts:198–207, 230, 285`;
  `apps/desktop/src/preload.ts:30`. (Static finding — exploitation was not
  attempted; no renderer compromise vector was found in this audit.)
- **Clinical or operational impact:** A renderer compromise (e.g. via a
  crafted string rendered unsafely — none found in this audit, but the
  codebase renders DICOM metadata and free-text labels) escalates directly
  to arbitrary local file read. On a radiologist's workstation that can mean
  credentials, patient files outside the viewer, and other sensitive data.
- **Required remediation:** Validate the IPC path (DICOM extension/MIME,
  reject dotfiles and sensitive locations, or restrict to files the user
  picked through the native dialog); enable the sandbox; drop `userDataDir`
  from `getAppInfo` unless the renderer genuinely needs it.
- **Release-blocking:** No (prototype; required before desktop distribution).

### SEC-06 — CSP `connect-src` lists loopback test origins only; live gateway origin not listed

- **Severity:** MEDIUM
- **Affected feature:** Deployment headers / DICOMweb connectivity in production.
- **Affected implementation files:**
  - `deployment/nginx/security-headers.conf` — CSP header (line 79):
    `connect-src 'self' http://127.0.0.1:8043 http://127.0.0.1:8042
    http://127.0.0.1:3000`; `frame-ancestors 'self'` (line 59 comment);
    `Cross-Origin-Resource-Policy: same-origin` (see §4).
- **Reproduction steps:** Static read of the shipped header config (no Docker
  in this VM, so the running-server behaviour is NOT_VERIFIED — see §5).
- **Actual result:** As shipped, the viewer may only `connect-src` to itself
  and three loopback test origins. The live gateway origin
  (`https://viara.tailcdb840.ts.net`) is not listed, so a production
  deployment using this config verbatim would have its DICOMweb calls blocked
  by the browser. `CORP: same-origin` + `frame-ancestors 'self'` would also
  block cross-origin iframe embedding of the viewer.
- **Expected result:** The production CSP must list the real gateway origin(s)
  (and the deployment docs must call this out as a per-environment step); the
  embedding policy should match the intended integration (iframe vs standalone).
- **Evidence:** `deployment/nginx/security-headers.conf:79` (CSP),
  `:42` (commented `connect-src` note), `:59–62` (frame-ancestors comment —
  the file itself notes the VIARA origin would need adding).
- **Clinical or operational impact:** A deploy-from-this-config production
  install silently fails to load studies (browser-blocked fetches, surfaced
  only as a generic load error), or an operator "fixes" it by loosening the
  whole CSP. The header set is otherwise sound (see §4).
- **Required remediation:** Parameterise `connect-src` (and `frame-ancestors`
  if embedding is intended) from the deployment environment; add a
  deployment checklist item and a runtime smoke check that the gateway origin
  is reachable under the shipped CSP.
- **Release-blocking:** No (deployment-time configuration, not a code defect).

### SEC-07 — `40-viara-config.sh`: `sed_escape` does not escape `"`, so a crafted base URL can break/inject `config.json`

- **Severity:** LOW
- **Affected feature:** Deployment config generation (`config.json`).
- **Affected implementation files:**
  - `deployment/nginx/40-viara-config.sh` — `sed_escape()` (line 64) escapes
    backslash, `&`, `|` but **not `"`**; `BASE_URL_ESCAPED` is substituted
    into a JSON string (lines 91–95). `VIEWER_MODE` is validated to
    web/desktop/patient, so it is not injectable; the allow-list origins are
    quote-escaped.
- **Reproduction steps:** Static read. Set
  `VIEWER_DICOMWEB_BASE_URL='http://x/" , "viewerMode":"patient'` (or any
  value containing `"`) and run the entrypoint script; the generated
  `config.json` is malformed or carries injected keys.
- **Actual result:** A `"` in the base URL breaks out of the JSON string in
  the generated `config.json`.
- **Expected result:** `sed_escape` must also escape `"` (or the script must
  build JSON with a real JSON encoder, e.g. `jq`/`python -m json.tool`).
- **Evidence:** `deployment/nginx/40-viara-config.sh:64, 91–95`.
- **Clinical or operational impact:** Low — the variable is operator-controlled
  (deployment environment, not user input), so exploitation requires control
  of the deployment environment, where worse damage is already possible. The
  realistic impact is a broken deployment from an unusual-but-legal URL, or a
  `viewerMode` flip via injection if an attacker ever controls that variable.
- **Required remediation:** Escape `"` in `sed_escape`, or generate
  `config.json` with `jq` and validate it with `python -m json.tool` in the
  entrypoint.
- **Release-blocking:** No.

### SEC-08 — No mode guard on `handleExportPng` / `handleAddMeasurement` / `handleViewModeChange` / `importFiles`

- **Severity:** LOW
- **Affected feature:** Patient-mode enforcement (defence in depth).
- **Affected implementation files:**
  - `apps/viewer/src/App.tsx` — `handleViewModeChange` (line 1726),
    `handleAddMeasurement` (line 1745), `handleExportPng` (line 1962), and
    the `importFiles` persisted-record merge (~lines 2404–2440) have **no
    mode check**. Their UI surfaces are not rendered in patient mode, and the
    measure attempt path is guarded by `guardAction`
    (`apps/viewer/src/lib/modes.ts:320–321`, `MODE_CAPABILITIES` patient: 6
    allowed, 11 refused — verified refused at runtime, PAT-P1i).
- **Reproduction steps:** Code review: none of the four functions reads
  `mode`/`modeRef` before acting. Runtime: no patient-mode path reaches them
  through the rendered UI (verified — no forbidden panels/tools render,
  PAT-P1d PASS; header Import buttons disabled, PAT-P1e/f PASS).
- **Actual result:** Patient-mode safety currently rests entirely on the UI
  not rendering the surfaces. If any future code path (or a stale event
  handler) invokes these functions in patient mode, nothing stops them.
- **Expected result:** Each of these functions should refuse when
  `mode === 'patient'` (the same `guardAction` used by the attempt surface),
  so the guarantee is enforced in code, not just by hiding buttons — the
  project's own stated rule ("permission rules enforced in code, not just by
  hiding buttons").
- **Evidence:** `apps/viewer/src/App.tsx:1726, 1745, 1962, ~2404–2440`;
  runtime probes PAT-P1d–P1h (surfaces absent/disabled).
- **Clinical or operational impact:** Low today (no reachable path), but this
  is the class of gap that turns a future UI change into a patient-mode
  bypass. Note PID-01 in the companion doc is exactly this pattern realised:
  the `importFiles` merge had no mode check and the timing-dependent load
  guard failed.
- **Required remediation:** Add `guardAction`/mode checks at the top of all
  four functions; add a regression test invoking them in patient mode.
- **Release-blocking:** No.

### SEC-09 — `deployment/.env.example` ships a guessable placeholder password

- **Severity:** INFORMATIONAL
- **Affected feature:** Deployment example configuration.
- **Affected implementation files:** `deployment/.env.example` line 35 —
  `ORTHANC_PASSWORD=change-me-test-only`.
- **Reproduction steps:** Read the file. `docker-compose.yml` requires the
  password from the environment (`:?` error if unset); the Orthanc service is
  loopback-only.
- **Actual result:** A placeholder password is present in the repo. It is
  clearly a placeholder and the compose file refuses to start without a real
  value from the environment.
- **Expected result:** No credential-like value, even a placeholder, in the
  repo — or an explicit comment that it must be replaced.
- **Evidence:** `deployment/.env.example:35`; `deployment/docker-compose.yml`.
- **Clinical or operational impact:** Negligible as shipped; the risk is an
  operator copying `.env.example` to `.env` unchanged. Worth one line of
  comment, not a code change.
- **Required remediation:** Replace the value with an empty/commented
  placeholder and a comment ("set a generated password; never reuse the
  example").
- **Release-blocking:** No.

### SEC-10 — Settings token (`viara.dicomweb.token`) survives close-study until tab close (recorded by design)

- **Severity:** INFORMATIONAL
- **Affected feature:** Token lifecycle.
- **Affected implementation files:**
  - `apps/viewer/src/App.tsx` — `handleCloseStudy` (line 2204) discards the
    launch token only when no in-scope study remains; the settings token is
    never cleared on close-study (recorded as G3-10, by design).
- **Reproduction steps:** Seed a settings token, open a study, close it, read
  sessionStorage. Runtime probe `SEC-G1`: token still present after
  close-study.
- **Actual result:** `viara.dicomweb.token` remains in sessionStorage until
  the tab closes. This is the documented design, not a defect.
- **Expected result:** Documented behaviour — but see SEC-01: the surviving
  settings token is what shadows the next launch's scoped token, so the
  "by design" status should be revisited together with the SEC-01 fix.
- **Evidence:** `tests/headless/independent-audit/web-probe.log` —
  `INFO SEC-G1 settings token after close-study … STILL PRESENT:
  staff-settings-token-xyz`; `PASS SEC-G1 settings token survives
  close-study (recorded by design, verify)`.
- **Clinical or operational impact:** Informational on its own; it is the
  precondition for SEC-01.
- **Required remediation:** None on its own — resolve via SEC-01 (launch
  token precedence / clearing the settings token on launch).
- **Release-blocking:** No.

### SEC-11 — Patient-mode viewing is audited by design (audit log written in patient mode)

- **Severity:** INFORMATIONAL
- **Affected feature:** Audit coverage.
- **Affected implementation files:**
  - `apps/viewer/src/lib/audit.ts`; `apps/viewer/src/App.tsx` —
    `recordAudit`; `apps/viewer/src/lib/modes.ts` §2.1 (audit is not part of
    the `persistence` capability, so it is not disabled in patient mode).
- **Reproduction steps:** Patient launch; inspect IndexedDB — `study-data`
  keys are `["viara.audit.log"]` only (no study record), and the log contains
  `study-opened` plus the refused-measure error event (probes PAT-P1k/l/m/n
  PASS).
- **Actual result:** Patient viewing is audited (study-opened, refusals), while
  no study/annotations are persisted. This is the intended design and is
  desirable for traceability.
- **Expected result:** As observed.
- **Evidence:** `tests/headless/independent-audit/patient-probe.log` —
  `PASS PAT-P1k refused measure attempt is audited (error event)`,
  `PASS PAT-P1l study-opened is audited in patient mode`,
  `PASS PAT-P1m NO IndexedDB study record for the patient study`.
- **Clinical or operational impact:** None — informational. Recorded so the
  audit-log writes in patient mode are not mistaken for a persistence leak.
- **Required remediation:** None.
- **Release-blocking:** No.

## 4. Verified behaviour (no finding — reproduced and passing)

- **Token handling:** Fragment token `#viaraToken=` → sessionStorage
  `viara.launch.token` only; fragment stripped on success **and** failure
  (`settleLaunchAttempt`, `apps/viewer/src/lib/launch.ts:22–24`). Expiry
  precedence: fragment `exp` → JWT `exp` claim (decode-only) → `iat` + 600 s.
  Pre-request launch-token expiry re-check before DICOMweb calls
  (`dicomweb.ts:168–213`); 401 mapped to `token-expired`; token value never
  echoed in errors or URLs (probes D1–D7, SEC-F2b PASS).
- **Audit redaction:** `password=…`, JWT-shaped strings, 48-char token-like
  runs, and `Authorization: Bearer …` pasted into annotations are all redacted
  from the stored audit log (SEC-E1–E4 PASS); redaction holds in the JSON
  export (SEC-E6); a corrupt audit log does not crash the app on reload
  (SEC-E7 PASS); zero page errors in the audit run (SEC-E8 PASS).
- **DICOMweb client (mock):** Unscoped QIDO search returns 4 studies (SEC-F1);
  wrong token → 401 shown as `token-expired`, value never echoed (SEC-F2/F2b);
  scoped bare browse → empty list, no study enumeration (SEC-F3); expired and
  wrong scoped tokens → `token-expired` (SEC-F4/F5); scoped QIDO with in-scope
  UID → 200, out-of-scope UID → 403, out-of-scope path → 403, bare browse
  without token → 401 (SEC-F6–F9); mock renew with valid token → 200 +
  renewed token, with expired token → 401 (SEC-F10/F11); scoped series list →
  200 (SEC-F12); WADO-RS frame fetch → 200, 131072 bytes for a 256×256 int16
  frame (SEC-F13).
- **Launch scope:** Out-of-scope import refused explicitly, study never
  displayed, no IndexedDB record, refusal audited (D5); failed launch blocks
  local import (D7); close-study token lifecycle verified (D6, P5b).
- **CSP/headers (static):** `deployment/nginx/security-headers.conf` (line 79)
  — `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src
  'self' blob:; child-src blob:; style-src 'self' 'unsafe-inline'; img-src
  'self' data: blob:; font-src 'self'; connect-src 'self' <loopback test
  origins>; media-src 'none'; object-src 'none'; form-action 'none';
  base-uri 'self'; frame-ancestors 'self'` — plus `X-Content-Type-Options:
  nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: no-referrer`,
  `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()`,
  `Cross-Origin-Opener-Policy: same-origin`,
  `Cross-Origin-Resource-Policy: same-origin`. No HSTS (plain-HTTP test
  deployment by design). The directive set covers what the app needs (workers,
  WASM via `wasm-unsafe-eval`, `blob:` workers/frames, `data:`/`blob:` images,
  inline styles); no directive would allow inline scripts (`script-src` has no
  `unsafe-inline`). Gaps are SEC-06 (connect-src) and the missing HSTS for any
  HTTPS deployment.
- **Secrets sweep:** No hardcoded credentials, keys, passwords, or tokens in
  `apps/viewer/src`, `apps/desktop/src`, or `deployment` (excluding documented
  example domains, test-only sentinels such as `'super-secret-token-xyz'` in
  `dicomweb.test.ts` and `bad-token` in the mock server, and the redaction
  regex itself). Config handling (`public/config.json`, runtime env vars) does
  not leak secrets — `config.json` carries only a base URL, an allow-list, and
  a mode.
- **Desktop smoke:** `npm run smoke` PASS — shell mounts, preload bridge
  present, zero page errors. Preferences are plain JSON in the OS user-data
  dir (window bounds, lastDirectory, recentPaths max 10, autoUpdateEnabled,
  dicomwebBaseUrl — no secrets). Auto-updater is inert unless
  `VIARA_UPDATE_FEED_URL` is set and the user opts in.
- **Live gateway (unauthenticated probes only):**
  `GET https://viara.tailcdb840.ts.net/api/pacs/dicom-web/studies` → HTTP 401
  `{"error":"Access Denied: No Token Provided"}`.
  `POST https://viara.tailcdb840.ts.net/api/pacs/viewer-session` (empty JSON) →
  HTTP 403 `CSRF token validation failed` / `CSRF_ERROR`. Sanity `GET /` → 200.

## 5. NOT_VERIFIED

Anything below was **not** reproduced by this audit and must not be read as PASS.

- Live PACS behaviour beyond the two unauthenticated gateway probes above
  (no live PACS in this environment; mock DICOMweb server only for QIDO/WADO).
  What the mock proves vs. what only a live PACS can prove: the mock proves the
  client's request shaping, token handling, and error mapping; it cannot prove
  real Orthanc/DICOMweb behaviour, real study data, or the live gateway's
  scoping/renewal semantics.
- Docker deployment: Dockerfile never built, stack never run, no `nginx -t`
  (no Docker in this VM). All deployment items — including CSP enforcement in
  a running server (SEC-06) and the `40-viara-config.sh` behaviour (SEC-07) —
  are static findings only.
- Real-GPU browser render (headless Chromium, software rendering only).
- Real clinical series (synthetic datasets and auditor fixtures only).
- Memory behaviour at scale (large series, long sessions).
- Windows/macOS desktop installer; native file dialogs on a real machine;
  the SEC-05 IPC risk was assessed statically and not exploited.
- Whether the live gateway's renewal endpoint behaves like the mock's
  (SEC-F10/F11 are mock-only; SEC-04's remediation must be re-verified live).
- HSTS / HTTPS deployment posture (no HSTS header in the shipped config;
  the test deployment is plain HTTP by design).
