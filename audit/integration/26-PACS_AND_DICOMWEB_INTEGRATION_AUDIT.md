# 26 — PACS and DICOMweb Integration Audit (Phase 11)

**Workstream:** W5 (independent audit; the auditor did not build the code and did not perform any earlier audit, remediation, or design refresh).
**Audited dist:** `apps/viewer/dist/assets/index-DpX6Fojy.js`, md5 `81e952c233c0cc0323137fa7de9a6034`; stylesheet `index-BmA07oG8.css`, md5 `f8a13688bbd30d0e81435b6755198126`. Verified unchanged before and after this audit's work. No build was run; the existing dist was exercised.
**Date:** 2026-12-01.
**Environment:** Ubuntu 24.04.5 VM, 4 vCPU visible (runtime shares 1.5), 7.7 GB RAM, no GPU, no Docker, Node v24.22.1. Headless Chromium (Playwright chromium-1255), software WebGL (SwiftShader).
**Scope:** **local mock gateway only** — unscoped mock on `:8043`, scoped mock on `:8044` (`apps/viewer/tests/mock-dicomweb-server.mjs`, `tests/headless/mock-scoped-server.mjs`). **Never production.** Deployment on `viara.tailcdb840.ts.net` is PAUSED by the user; production was not re-probed. Already-recorded live probes (cited, not re-run): main app 200, portal `:8443` 200, gateway `/api/pacs/dicom-web/studies` 401 without token, POST `/api/pacs/viewer-session` 403 CSRF.

## Verdict

Against the mock, QIDO-RS and WADO-RS work correctly: searches return studies, frames retrieve at full size, out-of-scope access is refused with 403, and every attack I tried against the mock failed at the mock's scope check. The one material defect is **A5-02 (P1)**: the DICOMweb settings panel's stale in-memory token defeats the B-14 launch-time clearing, so a launched session sends the pre-stored settings token instead of the launch token. Everything needing the live gateway (real issuance, renewal against the real backend, scope enforcement, the `pacs_viewer_token` cookie, gateway root path + CORS) is **NOT_VERIFIED**.

## 1. What was tested and what passed

### 1.1 QIDO-RS (study search)

| Case | Result |
|---|---|
| Search via UI against unscoped mock `:8043` | 4 studies returned (run2/run3 PASS). |
| Scoped browse (valid token, no query) | 200, `[]`, header `X-VIARA-DICOMweb-Scoped: empty-study-browse` (direct fetch, run1). |
| In-scope query (phantom Study UID) | 200, study returned. |
| PACS down (closed port 8999) | Actionable error surfaced (run3 PASS). |
| Slow network | "Searching…" indicator while in flight (run3 PASS). |
| Malformed response (`/__test/bad-json/studies` returns `this is not json`) | Typed `malformed` error surfaced (run3 PASS). |
| Timeout (`/__test/hang`, never responds) | 30 s client timeout; **30,102 ms** measured in the UI with a "timed out" message (run4). |
| No token | 401 (direct fetch, run1). |
| Wrong token | 401 (direct fetch, run1). |
| Expired token | 401 (direct fetch, run1). |
| Renewed token accepted | Renewal POST 200 `{viewerToken: mock-renewed-token}`; renewed token accepted for in-scope query (run1). |
| Renew with expired token | 401 (run1). |
| OPTIONS preflight | 204 (run1). |

### 1.2 WADO-RS (retrieval)

| Case | Result |
|---|---|
| Frame retrieval (unscoped mock) | 200, exactly **131,072 B** (run1). |
| Series / instance retrieval | Implemented in `lib/dicomweb.ts`; exercised by the viewer flows above. |
| Multiframe retrieval | Only frame 1 is displayed; the viewer shows an explicit warning that frames 2–N are not reachable (doc 25 §1 row 9). |
| STOW-RS (`POST /studies`) | **405** — not implemented, which is correct for a viewer (it does not store). |

### 1.3 Scope-enforcement attacks (all against the scoped mock, run1 direct fetch + run3/run6 UI)

| Attack | Expected | Actual |
|---|---|---|
| Out-of-scope study fetch (query) | 403 | 403 ✓ |
| Out-of-scope series path | 403 | 403 ✓ |
| Tampered / unknown Study UID | 403 | 403 ✓ |
| Token in query string (`?token=`) | Rejected / ignored | **401** — the mock does not accept a query-string token. In the UI, a launch URL carrying the token in the query string is ignored (stored token null, no launch banner — run4, fresh context). |
| Expired token | 401 | 401 ✓ |
| Out-of-scope local import | Refused | 0 studies (run3 PASS). |
| Patient launch with tampered UID | Study not loaded | Study not loaded (run3 PASS). |
| Conflicting patient identity (mixed import) | Refused | Observed once in run2 (banner "Some files could not be imported:" appeared when the conflict file was imported after the phantom) — **not re-verified with a clean two-page probe**; single-file import of the conflict file alone is expected to succeed (1 study, no error — run3). B-13 is therefore recorded as not re-verified by me; the prior audit's evidence stands on its own. |

### 1.4 Duplicate handling

- Duplicate re-import of the same SOP instances does not double the stack (no `Slice 1 / 10` after re-import) — **B-03 CONFIRMED-FIXED**.
- A second import of a different study merges with the existing one (3 study headers after phantom + isolation imports) — **B-02 CONFIRMED-FIXED**.

## 2. The B-14 residual — A5-02 (P1)

**B-14 as remediated:** on a successful launch the app clears the stored settings token (`App.tsx:658`, `clearSettingsToken()`), and `resolveDicomWebToken` prefers the launch token over a settings token (`dicomweb.ts`). Both were confirmed: after a launch the stored settings token is `null` and the launch token is stored.

**What still fails:** `DicomWebSettings.tsx` captures its token into React `useState` from sessionStorage **at mount** (first render, before App's launch effect runs) and never re-syncs. `effectiveToken()` passes that panel state as the explicit token, which outranks the launch token in `resolveDicomWebToken`.

**Decisive reproduction (run6, `audit/w5-harness5.mjs`, request/response listeners — no route-pattern dependency):**

- **LEG-A** (settings token `bogus-staff-settings-token` pre-stored, then a valid launch with `remediation-scoped-token`): panel token field still shows `bogus-staff-settings-token`; stored settings token `null` (storage clearing works); the panel sent exactly one request — `GET http://127.0.0.1:8044/studies` with `Authorization: Bearer bogus-staff-settings-token` → **401**. The panel's own note ("when a VIARA launch is active the launch token is used instead of any token entered here (B-14)") is false in this path.
- **LEG-B** (control, no pre-stored token): the panel sent `Authorization: Bearer remediation-scoped-token` → **200**, "Server reachable — no studies returned for this query."

**Impact:** availability — launched sessions fail DICOMweb calls with 401 whenever a settings token was stored before the launch. Security — with a real (valid) staff token instead of the bogus one, the gateway would accept it with staff scope, so a launched/patient-scoped session would act with a broader staff credential: the exact B-14 hazard the remediation was meant to close. **B-14 verdict: PARTIAL — the storage/resolver half is fixed; the panel's in-memory half still fails.**

**Proposed correction:** re-sync the panel token state when a launch becomes active (or derive the effective token from storage at call time instead of mount-time state); add a regression test that pre-stores a settings token, launches, and asserts the Authorization header sent is the launch token. Full finding: `audit/findings/w5.csv` (A5-02).

## 3. Configuration, AE titles, TLS

- **PACS configuration:** base URL + bearer token stored in sessionStorage only (`viara.dicomweb.baseUrl`, `viara.dicomweb.token`); configurable from the DICOMweb panel; no hardcoded credentials found in the viewer (panel text states this; no credentials in `apps/viewer/src/`).
- **AE titles:** n/a for a DICOMweb viewer — there are no AE titles in the viewer or the mock; nothing to configure.
- **TLS:** n/a locally — the mock is plain HTTP on loopback; TLS to the live gateway is NOT_VERIFIED.
- **Prior studies / worklist / report integration:** no VIARA worklist or report integration exists in the viewer (no calls to `/api/pacs/viewer-state`, `/viewer-telemetry`, or bookmarks APIs — verified by grep). Measurement persistence is local-only (IndexedDB preferred, localStorage fallback). See doc 27.

## 4. Retry, cancellation, progress

- **Retry:** none. QIDO/WADO requests are single-attempt (grep `retry` → 0 matches in `dicomweb.ts`/`launchFetch.ts`); a transient failure fails the search and the only retry is the operator clicking again — **A5-09 (P3)**.
- **Cancellation:** the DICOMweb client has a 30 s AbortController timeout but no user-facing cancel for an in-flight search; local import has no cancel at all (A5-04, doc 25).
- **Progress:** the search shows "Searching…" while in flight; there is no per-byte progress for WADO retrieval (not observed as a defect at the sizes tested).

## 5. DIMSE — out of scope, verified as absent

STOW-RS, C-ECHO, C-FIND, C-MOVE, C-GET, and C-STORE are DIMSE operations and out of scope for a DICOMweb viewer. Verified: no DIMSE, no STOW-RS, no Orthanc REST anywhere in the viewer source or the mock gateway. STOW-RS is additionally confirmed absent at runtime (`POST /studies` → 405). This is recorded honestly as out of scope, not as a gap.

## 6. Static verifications in this scope

| Check | Method | Result |
|---|---|---|
| PERF-005 / SEC-07 entrypoint escaping | Ran `deployment/nginx/40-viara-config.sh` against hostile values in scratch | **CONFIRMED-FIXED.** `"` in a URL round-trips exactly (`http://x/"><script>alert(1)</script>` → valid JSON, exact value); raw tab stripped; `\n` backslash preserved literally (`\\n`); control characters stripped; `'` in CSP origins stripped so the value stays inside the nginx single-quoted string; normal override `https://viara.tailcdb840.ts.net https://other.example.org` written verbatim; loopback defaults when env is empty. |
| ADV-02 CSP wildcard include | Read `deployment/nginx/nginx.conf:91` + live nginx run | **CONFIRMED-FIXED.** The include is an explicit single file (`include /tmp/viara-csp/connect-src.conf`), no wildcard. |
| SEC-06 CSP connect-src | Ran nginx 1.24.0 serving the dist (root `apps/viewer/dist`, port 8080) | **CONFIRMED-FIXED.** Served header: `connect-src 'self' https://viara.tailcdb840.ts.net` (the env-override value). A planted stray file `/tmp/viara-csp/stray.conf` (dated 11:54, `set $viara_csp_connect_src 'https://evil.example.org'`) was **ignored**. `nginx -t` passes on the real config with only the `user nginx;` line changed to `user root;` (no `nginx` user in this VM — `getpwnam("nginx") failed`). This resolves a contradiction in `deployment/README.md` (line 23 claims syntax-checked 2026-12-01; line ~365 says `nginx -t` was not run) — **A5-10 (P3)**, docs fix. Note: this is the host nginx 1.24.0, not the container image — Docker deployment remains NOT_VERIFIED. |

## 7. Prior findings in scope — re-check verdicts

| Finding | Verdict | My evidence |
|---|---|---|
| B-01 token renewal | CONFIRMED-FIXED (mock only) | Clock fast-forward 8 min → "Session renewed", stored token became `mock-renewed-token`; panel shows expiry + renewal note. Renewal against the real backend is NOT_VERIFIED. |
| B-14 token precedence | **PARTIAL / STILL FAILING (panel path)** | §2 / A5-02. Storage clearing + resolver precedence confirmed; panel stale state sends the old settings token → 401. |
| B-02 merge | CONFIRMED-FIXED | §1.4. |
| B-03 duplicate SOP | CONFIRMED-FIXED | §1.4. |
| PERF-005 / SEC-07 entrypoint escaping | CONFIRMED-FIXED | §6. |
| ADV-02 CSP wildcard include | CONFIRMED-FIXED | §6. |
| SEC-06 CSP connect-src | CONFIRMED-FIXED | §6 (host nginx, not container). |
| B-13 conflicting PatientID | NOT re-verified by me | Single clean observation only (conflict file alone imports fine, as expected); the mixed-import refusal was observed once in run2 on a shared page and is not cleanly attributable. Prior audit's evidence stands on its own. |

## 8. New findings in this phase

| ID | Sev | Finding |
|---|---|---|
| A5-02 | P1 | DICOMweb panel's stale in-memory token defeats the launch-time clearing (B-14 residual). |
| A5-09 | P3 | No retry on transient DICOMweb failures. |
| A5-10 | P3 | `deployment/README.md` contradicts itself on whether `nginx -t` was run (line 23 vs ~365). |

Full reproduction steps, baseline evidence, impact, and proposed corrections: `audit/findings/w5.csv`.

## 9. NOT_VERIFIED (Phase 11 — DICOMweb)

- Live PACS / Orthanc; live VIARA gateway (issuance, renewal against the real backend, scope enforcement, `pacs_viewer_token` cookie discrepancy, gateway root path + CORS).
- Docker deployment (Dockerfile build, compose up, nginx serving from the container, `nginx -t` inside the image — the host-nginx check in §6 is not the container check).
- GPU-machine render; real clinical series.
- Multi-tenant / multi-branch / multi-role behaviour (the mock supports one tenant and one scoped token).
- STOW-RS / C-ECHO / C-FIND / C-MOVE / C-GET / C-STORE (DIMSE — out of scope by design; verified absent).
- B-13 mixed-identity refusal (see §1.3).
