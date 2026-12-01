# 27 — VIARA Integration Validation (Phase 11)

**Workstream:** W5 (independent audit; the auditor did not build the code and did not perform any earlier audit, remediation, or design refresh).
**Audited dist:** `apps/viewer/dist/assets/index-DpX6Fojy.js`, md5 `81e952c233c0cc0323137fa7de9a6034`; stylesheet `index-BmA07oG8.css`, md5 `f8a13688bbd30d0e81435b6755198126`. Verified unchanged before and after this audit's work. No build was run; the existing dist was exercised.
**Date:** 2026-12-01.
**Environment:** Ubuntu 24.04.5 VM, 4 vCPU visible (runtime shares 1.5), 7.7 GB RAM, no GPU, no Docker, Node v24.22.1. Headless Chromium (Playwright chromium-1255), software WebGL (SwiftShader).
**Scope:** **local mock gateway only.** Deployment on `viara.tailcdb840.ts.net` is PAUSED by the user; production was not re-probed and nothing was changed on the server. Already-recorded live probes (cited, not re-run): main app 200, portal `:8443` 200, gateway `/api/pacs/dicom-web/studies` 401 without token, POST `/api/pacs/viewer-session` 403 CSRF. Anything needing the live gateway is NOT_VERIFIED — mocked responses are never substituted for integration acceptance.
**Launch contract reference:** `docs/reverse-engineering/18-viara-launch-contract.md` — issuance `POST /api/pacs/viewer-session`, JWT HS256 scope `pacs-viewer`, lifetime `min(600, parent login remaining)` s, fragment transport `#viaraToken=`, renewal `POST /api/pacs/viewer-renew` every 8 min, gateway `/api/pacs/dicom-web`, scope enforcement `assertDicomWebStudyScope` (403 out-of-scope, empty-browse 200 + `X-VIARA-DICOMweb-Scoped` header).

## Verdict

Against the mock, the VIARA launch contract holds where it can be exercised locally: fragment-token launches load the scoped study, expired and tampered launches are refused with the correct messages, renewal fires at 8 minutes, and a query-string token is ignored. The material defect is the B-14 residual (A5-02, P1 — see doc 26 §2): the DICOMweb panel can still send a pre-stored settings token on behalf of a launched session. Patient mode is read-only by design and never auto-renews. There is **no** worklist or report integration in the viewer, and measurement persistence and audit logging are local-only. Multi-tenant/branch isolation, live issuance/renewal, and the `pacs_viewer_token` cookie discrepancy all need the live gateway and are NOT_VERIFIED.

## 1. Secure viewer launch

| Case | How tested | Result |
|---|---|---|
| Valid staff launch | `/?StudyInstanceUIDs=<phantom UID>#viaraToken=remediation-scoped-token&exp=<now+600>` | Launch banner present; launch token stored; DICOMweb panel shows "Session token expires at … — renewed automatically every 8 minutes while this tab stays open." |
| Valid patient launch | Same URL with the patient shell | Bilingual patient shell renders; session shown as valid for 600 s; no auto-renewal (by design — tied to the parent staff session). |
| Expired launch token | `#viaraToken=remediation-expired-token` | "Launch token has expired. Return to VIARA and launch…" (bilingual patient shell); fragment stripped (hash empty). **SEC-03 CONFIRMED-FIXED.** |
| Tampered UID (patient launch) | Patient launch with a UID outside the token's scope | Out-of-scope study is **not** loaded (run3 PASS). |
| Token in query string | `?viaraToken=…` / `?token=…` on a fresh context | Ignored: stored token null, no launch banner (run4, fresh context). An earlier run3 FAIL on this check was my harness bug (the page reused a context that already held a launch token). |
| Out-of-scope local import | Import a file whose Study UID is outside the launch scope | Refused, 0 studies (run3 PASS). |
| UID validation | Study UID from the fragment vs the token's scope | Enforced by the mock's scope check (403 for out-of-scope / tampered UIDs — doc 26 §1.3). |
| Launch error codes | Expired / invalid / out-of-scope launches | Distinct, actionable messages (expired → "Launch token has expired…"; 401 → "token is expired or not accepted. Return to VIARA and launch the study again."). |

## 2. Authentication and authorisation

- **Token transport:** fragment only (`#viaraToken=`); the token is never placed in the query string by the viewer and a query-string token is ignored (§1). The mock does not accept `?token=` (401).
- **Token storage:** sessionStorage only (`viara.dicomweb.token` for settings, launch token for the session); no localStorage persistence of tokens observed.
- **Token precedence:** launch → settings in `resolveDicomWebToken` (code-verified) and the stored settings token is cleared on a successful launch (`App.tsx:658`) — **but the DICOMweb panel's mount-time React state still holds the old token and sends it as the explicit token, outranking the launch token. A5-02 (P1).** See doc 26 §2 for the decisive header capture.
- **Scope enforcement:** the mock enforces study scope (403 out-of-scope, empty-browse 200 + `X-VIARA-DICOMweb-Scoped` header) — verified by direct fetch and by UI (doc 26 §1.1/§1.3). Scope enforcement against the **real** backend is NOT_VERIFIED.
- **Roles:** staff mode (full tools) and patient mode (read-only shell). The patient-mode refusal matrix (6 allowed, 11 refused including all measurements) was established by the prior audit and **not re-run by me**; my own patient-mode evidence is limited to the launch path (expired/tampered launches refused, bilingual shell, 600 s limit shown) and the read-only shell rendering.

## 3. Patient / study identity

- **PatientID conflict:** a single conflicting-identity file imports normally on its own (1 study, no error — expected; a conflict only arises when mixed). The mixed-import refusal was observed once in run2 on a shared page and is not cleanly attributable, so **B-13 is NOT re-verified by me** (see doc 26 §1.3).
- **Accession numbers:** accession-number handling is not exercised by the mock (no accession-based search path was tested); the viewer surfaces Study/Series/SOP UIDs. No accession-specific defect was observed, and none is claimed.
- **Study identity:** launches are keyed by StudyInstanceUID; the merge/dedupe logic keys on SOP Instance UID within a series (B-02/B-03 re-verified — doc 26 §1.4).

## 4. Branch / tenant isolation

- **Not testable against the mock.** The mock supports a single tenant and a single scoped token (`remediation-scoped-token` → the phantom study). There is no multi-tenant, multi-branch, or multi-role fixture in the mock, and no tenant/branch parameter in the viewer launch contract I could exercise. **Branch/tenant isolation is NOT_VERIFIED.** Nothing in the viewer code I read suggests a tenant parameter is honoured or ignored — it is simply absent from the local contract.

## 5. Report integration and worklist integration

- **None exists in the viewer.** Grep over `apps/viewer/src/` finds no calls to `/api/pacs/viewer-state`, `/viewer-telemetry`, or bookmarks APIs, and no worklist or report-viewing UI. This is a scope fact, not a defect: the viewer is a standalone image viewer that launches from VIARA; it does not embed the VIARA worklist or reports. Any claim of report/worklist integration would be false, and none is made here.

## 6. Measurement persistence

- **Local-only.** Measurements/annotations persist per study in IndexedDB (preferred) with a localStorage fallback on quota/blocked failure. Save/load failures surface as a visible `persistenceError` ("Could not load/save saved annotations: …"). Corrupt UID-keyed entries are reported, not skipped silently (code-verified; the load-failure path was not triggered live in my runs).
- There is **no server-side measurement persistence** — nothing is sent to VIARA. That matches the standalone architecture (the viewer talks to VIARA only through defined launch/auth contracts) but means measurements do not follow the patient record.

## 7. Audit logging

- **Local-only.** The viewer keeps an on-device audit trail (study opened, measurements, key images, imports, exports, errors) shown in the Audit log panel and stored on the device only. No audit events are sent to a backend (no `/viewer-telemetry` calls). A reviewer cannot see a user's audit trail from the server side.

## 8. Session expiration

- **Staff mode:** renewal loop starts at launch (`startLaunchRenewalLoop`, `App.tsx:706`), renews every 8 minutes, and stops on launch end, mode change, or the first failure (no retry — per the reference). Verified against the mock: clock fast-forward 8 min → "Session renewed", stored token became `mock-renewed-token` (B-01 CONFIRMED-FIXED, mock only). A 401 during a DICOMweb call discards the token and clears relaunch state (`token-expired`).
- **Patient mode:** never auto-renews by design (tied to the parent staff session); the panel shows the 600 s limit. Behaviour **at** the 600 s expiry mid-viewing was not exercised (it would require waiting 10 minutes or a patient-mode clock fast-forward, and expiry is discovered only on the next request) — **not tested**.
- **Renewal against the real backend** is NOT_VERIFIED.

## 9. Prior findings in scope — re-check verdicts

| Finding | Verdict | My evidence |
|---|---|---|
| B-01 token renewal | CONFIRMED-FIXED (mock only) | §8; doc 26 §7. |
| B-14 token precedence | PARTIAL / STILL FAILING (panel path) | A5-02; doc 26 §2. |
| B-13 conflicting PatientID | NOT re-verified by me | §3. |
| SEC-03 expired launch token misreported | CONFIRMED-FIXED | §1. |

## 10. New findings in this phase

| ID | Sev | Finding |
|---|---|---|
| A5-02 | P1 | DICOMweb panel's stale in-memory token defeats the launch-time clearing (B-14 residual). |

Full reproduction steps, baseline evidence, impact, and proposed correction: `audit/findings/w5.csv`.

## 11. NOT_VERIFIED (Phase 11 — VIARA)

- Live gateway issuance (`POST /api/pacs/viewer-session`), renewal against the real backend, scope enforcement, gateway root path + CORS.
- The backend comment's claim of an httpOnly `pacs_viewer_token` cookie that no code sets — needs live confirmation.
- Multi-tenant / multi-branch / multi-role behaviour (mock supports one tenant).
- Patient-mode behaviour at the 600 s session expiry.
- Patient-mode refusal matrix (6 allowed / 11 refused) — prior audit's evidence only; not re-run by me.
- B-13 mixed-identity refusal (see §3).
- Live patient launch vs the real VIARA portal.
- Report/worklist integration (none exists — by design; not a live-integration gap).
