# 18 — VIARA launch contract (Milestone G1)

**Status:** documented by plain file reading of the VIARA-RCMS reference
on 2026-12-01; viewer adjusted to match where safe (see §4). Anything
that needs a running backend is marked **NOT_VERIFIED** — nothing in this
document claims a live-backend check.

**Method:** plain reading only of `references/VIARA-RCMS/` (read-only).
No reference code was run, built, installed, tested, or imported, and no
OHIF code or proprietary UI was copied into the viewer.

**Reference sources (exact paths, relative to `references/VIARA-RCMS/`):**

| Area | File |
|---|---|
| OHIF runtime config | `pacs/ohif/app-config.js` |
| OHIF container / version | `pacs/ohif/Dockerfile` (`ohif/app:v3.12.6-amd64`), `pacs/ohif/nginx.conf`, `pacs/ohif/entrypoint.sh`, `docker-compose.yml` (`ohif` service) |
| Viewer-session issuance | `backend/src/controllers/pacsController.js` — `createViewerSession` (~line 2627) |
| Session renewal | `backend/src/controllers/pacsMeasurementsController.js` — `renewViewerSession` |
| DICOMweb proxy | `backend/src/controllers/pacsController.js` — `dicomWebProxy` (~line 2124); `backend/src/services/pacsDicomWebService.js` — `proxyToOrthanc` |
| Scope / UID rules | `backend/src/services/pacsAccessPolicyService.js` — `parseStudyUidList`, `isValidStudyUid`, `decodeDicomUid`, `getRequestedStudyUids`, `assertDicomWebStudyScope`, `shouldReturnEmptyScopedStudyBrowse` |
| Gateway auth | `backend/src/middleware/authMiddleware.js` — `authenticateDicomWeb`, `acceptViewerSession`, `authenticateToken` |
| Routes | `backend/src/routes/pacsRoutes.js`; mounted at `/api/pacs` in `backend/src/server.js:937` |
| Parent page (issues the launch) | `frontend/src/pages/PacsViewer.jsx` |

---

## 1. The reference launch contract, as documented in code

### 1.1 Token issuance — `POST /api/pacs/viewer-session`

- **Route:** `router.post('/viewer-session', hasAnyPermission(pool,
  ['VIEW_PACS_IMAGES', 'MANAGE_PACS']), createViewerSession(pool))`
  (`backend/src/routes/pacsRoutes.js`), after the global
  `authenticateToken` JWT guard (the route sits after
  `router.use(authenticateToken)`). So issuance requires an **active
  staff login** (Bearer JWT) **plus** `VIEW_PACS_IMAGES` or
  `MANAGE_PACS`.
- **Request body** (`frontend/src/pages/PacsViewer.jsx:443-452`):
  `{ studyInstanceUids: string[] | comma-string, examId?: string,
  orderNumber?: string }`. The backend also reads `StudyInstanceUIDs`,
  `accessionNumber`, `order_number`, `exam_id` as aliases
  (`pacsController.js` `createViewerSession`).
- **Access checks before minting:** an active `session_id` is required;
  the parent login must be unexpired. Access is resolved through
  `assertExamViewerAccess` (exam/order locator) or `assertStudyAccess`
  (raw UIDs). Extra UIDs beyond the exam's own study are allowed **only
  if they belong to the same patient** — otherwise 403
  (`'Comparison studies must belong to the same patient as the selected
  examination'`). This is where the multi-study scope is *earned*; the
  token itself only carries the resulting list.
- **Response JSON:** `{ success: true, studyInstanceUids: string[],
  viewerSessionReady: true, authMode: 'scopedBearer', viewerToken:
  <JWT>, expiresInSeconds: number, exam: <exam context | null> }`,
  with `Cache-Control: no-store`.
- **Token:** JWT, HS256, `JWT_SECRET`. Claims:
  `user_id`, `session_id`, `parent_session_expires_at` (unix seconds,
  copied from the parent login's `exp`), `role`,
  `scope: 'pacs-viewer'`, `branch_id`, `study_instance_uids: string[]`,
  `exam_id`, `order_number`, plus optional emergency-access fields
  (`emergencyAccessId`, `elevatedPermissions`, `breakGlassExpiry`).
- **Lifetime:** `expiresInSeconds = Math.min(600, parentRemaining)`,
  where `parentRemaining = parent login exp − now`. **600 seconds is
  the maximum; the token never outlives the parent staff login.**
  There is no refresh-token or sliding extension at issuance — a new
  token comes only from renewal (§1.3) or a fresh `viewer-session` call.
- **Failure:** 401 when no active/unexpired staff login
  (`'An active staff login is required for the viewer'` /
  `'An unexpired staff login is required for the viewer'`); 400/403/404
  from the access asserts; every denial is audited
  (`auditPacsAccessDenied`, `PACS_ACCESS_DENIED`). The parent maps
  401/403 to *'Your account is not authorized to open this imaging
  study.'* and 5xx to *'The PACS service is temporarily unavailable.'*
  (`getSessionErrorMessage`, `PacsViewer.jsx:145-157`).

### 1.2 How the token reaches the viewer

The parent (`PacsViewer.jsx`, `viewerUrl` memo) builds the OHIF iframe
URL as:

```
${OHIF_BASE}/viewer?StudyInstanceUIDs=<comma-joined UIDs>&lang=<lang>#viaraToken=<viewerToken>&parentOrigin=<window.location.origin>
```

- **Study UIDs:** query parameter `StudyInstanceUIDs`, comma-separated;
  the first value is the primary study. The parent page itself accepts
  `StudyInstanceUIDs | StudyInstanceUID | studyUIDs | studyUID |
  studyUid | study` as *input* locators (`PacsViewer.jsx:203-204`),
  plus `examId`/`exam_id`/`exam` and
  `accession`/`accessionNumber`/`accession_number`/`order`/`orderNumber`/
  `order_number` as exam locators.
- **Token:** URL **fragment** `#viaraToken=…` (plus `parentOrigin` in
  the same fragment). Never in the query string. OHIF's `app-config.js`
  reads it on load:
  `sessionStorage.setItem('VIARA_viewer_token', viewerToken)` then
  `history.replaceState(null, '', pathname + search)` — fragment
  stripped immediately. The header comment states the reason:
  *"Credentials travel in the URL fragment (never in HTTP requests or
  referrers)."*
- **Second channel:** `postMessage({ type: 'viara:viewer-token', token
  }, parentOrigin)` from parent to iframe — used for renewal delivery
  (§1.3). `app-config.js` accepts it only when `event.origin ===
  parentOrigin && event.source === window.parent`, and stores it in the
  same `sessionStorage` key. No other origin is trusted.
- **No `exp`/`iat` in the launch URL.** The reference fragment carries
  only `viaraToken` and `parentOrigin`. Expiry lives **inside the JWT**
  (`exp` claim); the viewer never sees a separate expiry parameter.

### 1.3 Renewal — two paths, same 8-minute cadence

Token lifetime is 600 s; both renewal paths run every **8 minutes**
(480 s), i.e. inside the lifetime.

**Path A — inside the viewer (detached OHIF only).**
`window.VIARA_renewViewerSession` in `pacs/ohif/app-config.js`:

- `POST /api/pacs/viewer-renew` with `Authorization: Bearer <token>`
  and, when present, `x-csrf-token: <csrf_token cookie, URL-decoded>`,
  `AbortSignal.timeout(15000)` (15 s).
- Runs on `setInterval(..., 8 * 60 * 1000)` **only when
  `window.parent === window`** (detached viewer). In the embedded
  iframe the parent owns renewal (Path B).
- **Server side** (`renewViewerSession`,
  `pacsMeasurementsController.js`): requires `scope === 'pacs-viewer'`
  and `parent_session_expires_at` still in the future, re-asserts study
  access for the token's `study_instance_uids`, then signs a **new JWT
  with the same scope** (`study_instance_uids` copied verbatim, never
  widened) and `expiresIn: min(600, remaining)`. Response:
  `{ viewerToken: <new JWT> }` only, `Cache-Control: no-store`.
  Failure → 401 `'Reopen the viewer from an active staff session'`.
- **Client failure handling:** any non-OK response or exception →
  `sessionStorage.removeItem('VIARA_viewer_token')` +
  `notifyParent('error', 'Viewer session renewal failed.')`.
  There is no retry, no backoff, no second attempt.

**Path B — parent re-issues.** `PacsViewer.jsx` renewal effect: every
8 minutes it re-`POST`s `/api/pacs/viewer-session` with the effective
UID list (resolved UIDs + comparison prior, if any) and the exam/order
context, then stores the new token in its own `sessionStorage` under
`VIARA_viewer_token` and `postMessage`s
`{ type: 'viara:viewer-token', token }` into the iframe. A 400/401/403/
404 response ends the session with an error state instead.

### 1.4 The DICOMweb gateway — paths the viewer talks to

- **Mount:** `router.all(/^\\/(dicom-web|wado)(\\/.*)?$/,
  authenticateDicomWeb, hasAnyPermission(pool, ['VIEW_PACS_IMAGES',
  'MANAGE_PACS']), dicomWebProxy(pool))` (`pacsRoutes.js`). Full
  prefix: `/api/pacs/dicom-web` (and legacy alias `/api/pacs/wado`).
  Mounted **before** the global JWT guard because the iframe
  authenticates with the scoped token/cookie rather than the SPA Bearer.
- **OHIF data source** (`app-config.js`, `dataSources[0]`):
  `namespace: '@ohif/extension-default.dataSourcesModule.dicomweb'`,
  `qidoRoot: '/api/pacs/dicom-web'`, `wadoRoot:
  '/api/pacs/dicom-web'`, `wadoUriRoot: '/api/pacs/dicom-web'`,
  `imageRendering: 'wadors'`, `thumbnailRendering: 'wadors'`,
  `enableStudyLazyLoad: true`, `qidoSupportsIncludeField: true`,
  `supportsFuzzyMatching: false`, `supportsWildcard: true`,
  `supportsReject: false`, `dicomUploadEnabled: false`,
  `showStudyList: false`, `routerBasename: '/pacs-viewer/'` (or `'/'`).
  Auth header comes from `userAuthenticationService`:
  `getAuthorizationHeader()` returns
  `{ Authorization: 'Bearer ' + sessionStorage.getItem('VIARA_viewer_token') }`
  (empty object when absent).
- **Proxy behaviour** (`dicomWebProxy` + `proxyToOrthanc`,
  `pacsDicomWebService.js`): **GET/HEAD/OPTIONS only** — any other
  method → 405 *'DICOMweb writes are not supported through the viewer
  proxy; use the PACS upload endpoint'*. The sub-path is forwarded
  verbatim to Orthanc's DICOMweb plugin with **server-side Basic auth**
  injected; the browser's `Authorization`/`Cookie` headers are stripped
  and never forwarded. Orthanc BulkDataURI values in DICOM JSON are
  rewritten to the proxy root. 5-minute request timeout; upstream
  failure → 502 `{ success: false, message: 'PACS backend unreachable' }`.
  Study-level reads are audited (`IMAGE_VIEW`); bare study searches
  are audited as `PACS_STUDY_SEARCH`.
- **Paths exposed (QIDO-RS / WADO-RS, all under `/api/pacs/dicom-web`):**

| Path | Use |
|---|---|
| `GET /studies` (+ `?StudyInstanceUID=…`, `PatientID`, `ModalitiesInStudy`, …) | QIDO study search |
| `GET /studies/{studyUID}` | QIDO single study |
| `GET /studies/{studyUID}/series` | QIDO series list |
| `GET /studies/{studyUID}/series/{seriesUID}/instances` | QIDO instance list |
| `GET /studies/{studyUID}/metadata` | QIDO study metadata (bulk) |
| `GET /studies/{studyUID}/series/{seriesUID}/instances/{sopUID}` | WADO-RS instance |
| `GET …/instances/{sopUID}/frames/{n}` | WADO-RS frame |
| `GET …/frames/{n}/rendered` | WADO rendered (JPEG; Accept forced to `image/jpeg`) |
| `/wado/...` | legacy alias for the same proxy |

  The viewer also uses the sibling (non-DICOMweb) endpoints
  `GET/PUT /api/pacs/viewer-state/:studyInstanceUid/measurements`
  (drafts, `viara-ohif-measurements-v1` JSON — explicitly *not* GSPS),
  `POST /api/pacs/viewer-renew`, `POST /api/pacs/viewer-telemetry`,
  and `GET/PUT /api/pacs/studies/:studyInstanceUid/bookmarks`.
  Those are outside this viewer's scope except renewal.

### 1.5 Study-scope enforcement (gateway side)

`assertDicomWebStudyScope` (`pacsAccessPolicyService.js:366`) runs on
every proxied request, **before** the Orthanc proxy:

- **Scoped token** (`authType` `pacs_viewer_cookie` /
  `pacs_viewer_bearer`): `allowed = token.study_instance_uids`.
  Every requested study UID (from the path and from query keys
  `StudyInstanceUID`, `StudyInstanceUIDs`, `studyUID`, `studyUIDs`,
  `0020000D`) must be in `allowed`, else 403
  *'PACS viewer session is not scoped to this study'*. A request with
  **no** requested UID → 403 *'Scoped PACS viewer sessions cannot
  browse all studies'*. Series/SOP UIDs in the path that cannot be
  resolved to an indexed study → 403 *'Requested DICOM object is not
  indexed for this viewer session'*.
- **Deliberate exception — empty browse:** `shouldReturnEmptyScopedStudyBrowse`
  makes `GET /dicom-web/studies` with no StudyInstanceUID answer
  **200 `[]`** with header
  `X-VIARA-DICOMweb-Scoped: empty-study-browse` instead of 403, because
  OHIF's study browser would otherwise render an empty rail. OHIF's
  `app-config.js` patches `query.studies.search` to fall back to rows
  the same gateway authorised earlier in the page view — never widening
  scope. (The comment is explicit: *"no request carries authorization
  the token lacks, and out-of-scope studies remain invisible both here
  and upstream."*)
- **Non-scoped tokens:** a study browse with no UID and no query keys
  → 403 *'Study-scoped PACS access is required'* (except Admin +
  `MANAGE_PACS`, who may browse); emergency-access tokens must also
  resolve to accessible studies via `assertStudyAccess`.
- **Auth acceptance** (`authenticateDicomWeb`): in order — (1) Bearer
  `pacs-viewer` JWT → `acceptViewerSession` (verifies `session_id`
  still equals the user's `current_session_id`, account active, role
  matches, `parent_session_expires_at` not passed, branch matches,
  emergency grant still valid); (2) Bearer regular JWT → normal
  `authenticateToken`, which **rejects** `scope === 'pacs-viewer'`
  with 401 `INVALID_ACCESS_TOKEN` (a viewer token is never replayable
  as a general credential); (3) PACS OIDC token when configured;
  (4) `?token=` / `?access_token=` query parameter carrying a
  `pacs-viewer` JWT; (5) httpOnly cookie `pacs_viewer_token`.
  See §7 for the cookie discrepancy found by reading.

### 1.6 Error behaviour (reference)

| Situation | Gateway / issuer answer | OHIF / parent UI text |
|---|---|---|
| No token at all | 401 `{ error: 'Access Denied: No Token Provided' }` | *'Your imaging session is unavailable. Reopen the viewer.'* |
| Expired JWT | 401 `{ error: 'Access token expired', code: 'TOKEN_EXPIRED' }` | *'Your imaging session expired. Reopen the viewer.'* |
| Invalid JWT | 401 `{ error: 'Invalid Token', code: 'INVALID_ACCESS_TOKEN' }` | same as expired |
| Session revoked (logout elsewhere, role/password change, parent login expired) | 401 `{ error: 'Viewer session revoked' / 'Viewer session must be renewed' / 'Parent login expired', code: 'VIEWER_SESSION_REVOKED' / 'INVALID_VIEWER_SESSION' }` | *'Your imaging session expired. Reopen the viewer.'* |
| Out-of-scope study | 403, AppError message *'PACS viewer session is not scoped to this study'* (audited `PACS_ACCESS_DENIED`) | *'The imaging service rejected the study request.'* (fetch wrapper, 1 s delay) |
| Browse-all attempt (scoped) | 403 *'Scoped PACS viewer sessions cannot browse all studies'* — except bare `GET /studies`, which is 200 `[]` + `X-VIARA-DICOMweb-Scoped: empty-study-browse` | study browser falls back to authorised rows |
| Non-GET/HEAD/OPTIONS on the proxy | 405 *'DICOMweb writes are not supported…'* | — |
| Orthanc unreachable | 502 `{ success: false, message: 'PACS backend unreachable' }` | *'The imaging service is unreachable.'* (fetch/XHR failure) |
| No study UID in launch URL | — (parent never builds such a URL) | *'No imaging study selected'* |
| No token in viewer tab | — | *'Your imaging session is unavailable. Reopen the viewer.'* |
| No first image within 30 s | — | *'Imaging data loaded too slowly or no image could be rendered.'* |
| Renewal fails | 401 (see §1.3) | token removed; *'Viewer session renewal failed.'* |

### 1.7 UID validation (reference)

- Backend `isValidStudyUid` (`pacsAccessPolicyService.js:70`):
  `/^[0-9][0-9.]{2,127}$/`, no `..`, no trailing `.` — i.e. **3–128
  characters**, digits and dots, and it **allows leading-zero
  components** (e.g. `1.2.03` passes). Path UIDs are matched with
  `/\/studies\/([0-9.]+)/`; query UIDs are split on commas by
  `parseStudyUidList` (array or comma string, trimmed, de-duplicated).
- `decodeDicomUid` percent-decodes path UIDs and throws 400
  `'Invalid DICOM UID'` on bad encoding.

### 1.8 What the reference viewer does NOT do

- No `localStorage` for the token (only `sessionStorage`, plus a
  `shownTours` localStorage entry unrelated to auth).
- No token in any log, error message, or `postMessage` other than the
  `viara:viewer-token` delivery to the verified parent origin.
- No client-side expiry countdown: OHIF never reads the JWT `exp`;
  expiry is discovered only when the gateway answers 401.
- No study list (`showStudyList: false`); the viewer opens exactly the
  launched study/studies.
- No write path through DICOMweb (STOW-RS is not exposed; uploads go
  through `/exams/:examId/images`).

---

## 2. Comparison: reference vs this viewer

| # | Aspect | VIARA reference (read from code) | This viewer — before G1 | This viewer — after G1 | Verdict |
|---|---|---|---|---|---|
| 1 | Launch URL study param | `?StudyInstanceUIDs=<comma list>`; parent also accepts `StudyInstanceUID`, `studyUIDs`, `studyUID`, `studyUid`, `study` as input | Only `StudyInstanceUIDs` (+ fragment `studyUID`) | `StudyInstanceUIDs`, `StudyInstanceUID`, `studyUIDs`, `studyUID` (query) + `studyUID`/`studyUIDs` (fragment) | **Match (changed)** |
| 2 | Token transport | Fragment `#viaraToken=…` (+ `parentOrigin`); never query | Fragment `#viaraToken=…` | Unchanged | **Match** |
| 3 | Token storage | `sessionStorage['VIARA_viewer_token']` | `sessionStorage['viara.launch.token']` | Unchanged | **Differ — kept deliberately** (§5.1) |
| 4 | Fragment stripping | `history.replaceState` on load (success path) | On success only (pre-G3); on success **and** failure since G3 (`settleLaunchAttempt`) | Unchanged | **Match — viewer stricter** (strips on failure too) |
| 5 | Token lifetime | JWT `min(600, parent remaining)` s | `iat` fast-fail default 300 s | Default 600 s (`VIEWER_TOKEN_LIFETIME_SECONDS`); `iat` + 600 s | **Match (changed)** |
| 6 | Expiry source | `exp` claim inside the JWT; fragment carries no expiry | Optional fragment/query `exp` / `iat` only | Precedence: fragment `exp` → **JWT `exp` claim** (`readJwtExpirySeconds`) → `iat` + maxAge | **Match (changed)** — JWT read is decode-only, no signature verification; gateway stays authoritative |
| 7 | Renewal | `POST /api/pacs/viewer-renew`, 8-min cadence, 15 s timeout, `x-csrf-token`, `{ viewerToken }`, same scope | None | `renewLaunchToken()` + `viewerRenewUrlFromDicomWebBase()` + constants `VIEWER_RENEW_INTERVAL_MS` (8 min), `VIEWER_RENEW_TIMEOUT_MS` (15 s); **no auto-scheduling** — caller owns the timer | **Match, partial (changed)** — shape implemented, scheduling deliberately not added (§5.2) |
| 8 | Renewal failure | Any failure → token removed + *'Viewer session renewal failed.'*; 401 → relaunch | n/a | 401 → `token-expired`; anything else → `renewal-failed`; token never in errors | **Match (changed)** |
| 9 | Scope shape | `study_instance_uids: string[]` — primary + same-patient comparisons | Exactly one study (`isStudyInScope` = strict equality) | `studyInstanceUIDs: string[]` on `LaunchRequest`; `isStudyInScope` = list membership; primary = first | **Match (changed)** |
| 10 | Same-patient rule for extra studies | Enforced at issuance (403 otherwise) | n/a (single study) | **Not re-derived** — issuance is the gateway's job; the viewer never widens scope from the URL | **Match by design** (documented in `launch.ts`) |
| 11 | Browse-all in launched mode | 403, except bare `GET /studies` → 200 `[]` + `X-VIARA-DICOMweb-Scoped: empty-study-browse` | No browse-all (launched mode filters to the one study) | Unchanged — still no browse-all; the empty-browse header is a gateway behaviour, not a client one | **Match** (client side) |
| 12 | Out-of-scope enforcement | Gateway 403 before proxy; client never sees the study | Client-side `isStudyInScope` refuses assignments/navigation | Same, now list-based; close-study discards the token only when the **last** in-scope study closes (`App.tsx`) | **Match (changed)** |
| 13 | UID validation | Backend regex: 3–128 chars, leading zeros allowed | DICOM PS3.5: 1–64 chars, no leading zeros, no empty components | Unchanged | **Differ — viewer stricter, kept** (§5.3) |
| 14 | Malformed UID in list | Gateway rejects invalid entity UIDs 400 | Whole launch rejected `malformed-study-uid` | Unchanged, now explicit: **any** invalid entry rejects the whole launch (never silently drops a study) | **Match** |
| 15 | DICOMweb roots | `qidoRoot = wadoRoot = wadoUriRoot = /api/pacs/dicom-web` | Client takes an arbitrary base URL; paths `/studies`, `/studies/{uid}/series`, `…/instances`, `…/frames/{n}` | Unchanged | **Match** (paths identical; base is configurable by design) |
| 16 | Auth on DICOMweb | `Authorization: Bearer <token>` (from sessionStorage) | Same, resolved explicit → settings token → launch token | Unchanged | **Match** |
| 17 | Gateway methods | GET/HEAD/OPTIONS only; writes 405 | Client only ever GETs | Unchanged | **Match** |
| 18 | Token in query string | Accepted by gateway as `?token=`/`?access_token=` fallback | Never sent in query (fragment only) | Unchanged | **Differ — viewer stricter, kept** (§5.4) |
| 19 | Cookie auth | Gateway accepts httpOnly `pacs_viewer_token` cookie | Not used | Unchanged | **Differ — see §7** (no setter found in reference code either) |
| 20 | `postMessage` token delivery | Parent → iframe `viara:viewer-token` (origin-checked) | Not implemented (standalone viewer, no parent) | Unchanged | **Differ — out of scope** (§5.5) |
| 21 | Error codes | HTTP 401/403 + `code` (`TOKEN_EXPIRED`, `INVALID_ACCESS_TOKEN`, `VIEWER_SESSION_REVOKED`, …) | Client-side `missing-token`, `missing-study-uid`, `malformed-study-uid`, `token-expired`, `out-of-scope` | Unchanged; renewal adds `renewal-failed` alongside `token-expired` | **Match in spirit** (client codes describe launch parsing; gateway codes describe HTTP auth — different layers) |
| 22 | `parentOrigin` / iframe embedding | Viewer is an embedded iframe; `parentOrigin` in fragment, CSP `frame-ancestors 'self' <app origin>` | Standalone app; no parent, no iframe | Unchanged | **Differ by architecture** (standalone viewer by design) |
| 23 | Slow-load / no-image handling | 30 s timeout → error; fetch/XHR wrappers report rejected/unreachable | Client has typed `timeout` errors (30 s default) | Unchanged | **Match in spirit** |

---

## 3. What the reference does that the viewer cannot verify from code alone

**NOT_VERIFIED** (each needs a live backend / real token — none was
available or used):

1. That `POST /api/pacs/viewer-session` actually returns the documented
   shape for a real exam (only the code path was read).
2. That a real `viewerToken` JWT decodes to the documented claims and
   that `min(600, parentRemaining)` is honoured at runtime (e.g. a
   parent login with 120 s left → 120 s token).
3. That `POST /api/pacs/viewer-renew` renews a live session and that
   the 8-minute cadence keeps a real reading session alive.
4. That the gateway's scope checks behave at runtime exactly as
   `assertDicomWebStudyScope` reads (403 messages, empty-browse header,
   unresolved-entity 403, emergency-access branch).
5. That Orthanc answers the proxied QIDO/WADO paths for a real study,
   including `/rendered` and the REST preview fallback.
6. That the `pacs_viewer_token` cookie is ever set in production (see
   §7) — and whether the parent's `authenticatedFetch` attaches it.
7. Whether the staging OHIF (`Dockerfile.staging`, `ohif:v3.13.13-staging`)
   carries a different `app-config.js` — only the production
   `pacs/ohif/app-config.js` was read.
8. Behaviour of `assertExamViewerAccess` / `assertStudyAccess` for
   branch-scoped, org-admin, and break-glass users (read only in
   outline; SQL was not traced in full).

---

## 4. Changes made in G1 (this milestone)

**`apps/viewer/src/lib/launch.ts`**

- `LaunchRequest` gains `studyInstanceUIDs: string[]` (full scope
  list); `studyInstanceUID` stays the primary (first) UID.
- `parseLaunch` parses the full comma list (de-duplicated,
  order-preserved), accepts singular `StudyInstanceUID` / `studyUIDs` /
  `studyUID` query keys and fragment `studyUIDs`, and rejects the whole
  launch if **any** entry is malformed.
- `isStudyInScope` is now list membership (falls back to the single
  primary UID for launches built without the list).
- `DEFAULT_TOKEN_MAX_AGE_SECONDS`: 300 → **600**
  (`VIEWER_TOKEN_LIFETIME_SECONDS = 600`), matching the reference.
- New `readJwtExpirySeconds(token)`: decode-only read of the JWT `exp`
  claim; used in `parseLaunch` after an explicit fragment `exp` and
  before the `iat` rule. Never throws, never logs.
- New renewal API: `renewLaunchToken({ renewUrl, token, csrfToken?,
  timeoutMs?, fetchImpl? })` (POST, Bearer + optional `x-csrf-token`,
  15 s default timeout; 401 → `token-expired`, anything else →
  `renewal-failed`; response must contain a non-empty `viewerToken`),
  `viewerRenewUrlFromDicomWebBase(baseUrl)` (derives
  `/api/pacs/viewer-renew` from a `/dicom-web` or `/wado` base, else
  `null`), and constants `VIEWER_RENEW_INTERVAL_MS = 8*60*1000`,
  `VIEWER_RENEW_TIMEOUT_MS = 15_000`.
- `hasLaunchParams` recognises the new singular keys. Header comment
  rewritten to cite this document and the reference files.

**`apps/viewer/src/App.tsx`**

- Close-study now discards the launch token only when no in-scope
  study remains open (multi-study launch: closing one study must not
  kill the session for the others). Comment updated accordingly.

**`apps/viewer/src/lib/audit.ts`** — comment only: `LaunchRequest`
shape updated to include `studyInstanceUIDs`.

**`apps/viewer/tests/mock-dicomweb-server.mjs` (+ `.d.mts`)**

- `startMockDicomwebServer(port, options?)` with scoped mode
  (`scopedToken`, `scopedStudyUIDs`, `expiredToken`, `renewedToken`):
  401 no-token / invalid-token / `TOKEN_EXPIRED` shapes, 403 for
  out-of-scope study queries and paths, bare `GET /studies` → 200 `[]`
  with `X-VIARA-DICOMweb-Scoped: empty-study-browse`, and
  `POST /viewer-renew` issuing the renewed token (which is then
  accepted). Default (unscoped) behaviour is unchanged.
- Deliberately **not** mimicked: issuance (`viewer-session`), JWT
  verification, branch/emergency checks, cookie auth.

**Tests**

- `src/lib/launch-isolation.test.ts` (37 → 65 tests): multi-study
  parsing/dedup/malformed-any, singular UID keys, JWT `exp` fast-fail
  (past/future/precedence/garbage-payload), 600 s default, renewal
  (success + headers, 401 → `token-expired`, 500/empty/malformed →
  `renewal-failed`, network/timeout, empty input), renew-URL
  derivation, lifetime constants. One pre-existing test updated: the
  `iat` default-expiry case now uses 1601 s (600 s default) instead of
  1301 s (old 300 s default).
- `src/lib/dicomweb.test.ts` (19 → 28 tests): scoped mock — empty
  browse + header, scoped query, out-of-scope 403 (query and path),
  missing/expired/wrong token 401, end-to-end renew via the mock and
  use of the renewed token.
- Full suite: **370/370 Vitest pass; `npx tsc -b` clean.**
  `vite.config.ts` untouched (`base: './'`, `events` alias intact).

---

## 5. Deliberate divergences — viewer kept stricter (or different by design)

### 5.1 sessionStorage key: `viara.launch.token`, not `VIARA_viewer_token`

The key is internal to each app. Renaming would break the viewer's
own token resolution (`dicomweb.ts` → launch token first when a
launch is active, then the settings token — B-14 remediation; the
previous order was settings-first and shadowed the launch token)
and any stored sessions, for zero interop gain:
the standalone viewer is never loaded as the OHIF iframe, so nothing
else reads this key. Recorded, not changed.

### 5.2 Automatic renewal scheduling (remediated 2026-12-01, B-01)

The reference renews on a timer (8 min) because OHIF is a long-lived
embedded iframe. This viewer originally had no renewal loop:
`renewLaunchToken` implemented the request/response shape, but no
caller owned the timer. Remediation B-01 wired it: the viewer now
owns the Path A timer itself (`startLaunchRenewalLoop` in
`lib/launch.ts`, `VIEWER_RENEW_INTERVAL_MS` = 8 min, first fire after
the interval, never immediately). On success the new token AND its
expiry are stored (`storeLaunchToken`) and the launch state is
updated; on failure there is no retry — the failure is audited and
shown visibly in the launch-status panel, and a `token-expired`
failure discards the stored token and surfaces the relaunch state.
Two deliberate limits, both from the contract: patient mode never
auto-renews (renewal is tied to a parent staff session,
`parent_session_expires_at`, which a patient launch has no parent
for — the patient shell shows the 600 s session limit instead), and
no renewal is attempted when `viewerRenewUrlFromDicomWebBase`
returns `null` (a non-VIARA PACS base has no known renew endpoint —
the panel says the session ends at its stored expiry). The original
"no timer" rationale is therefore retired, not the null-guard: a
standalone viewer pointed at a non-VIARA PACS still fires no
renewal POSTs.

### 5.3 UID validation stays DICOM-strict (1–64 chars, no leading zeros)

The backend regex accepts 3–128 chars and leading-zero components
(`1.2.03`). The viewer keeps PS3.5 §9.1 validation. A UID the viewer
rejects is one the DICOM standard itself forbids; accepting it would
only let a malformed launch travel further before failing at the
gateway. The stricter side is the client, so no valid reference launch
is affected: every UID the reference legitimately issues is a valid
DICOM UID.

### 5.4 Token never sent in a query string

The gateway accepts `?token=` / `?access_token=` as a fallback
(`authenticateDicomWeb`). The viewer does not use it and will not: query
strings are logged by servers and proxies, which is exactly why the
reference parent puts the token in the fragment. The gateway fallback
exists for the "fallback viewer" path; the standalone viewer has no
such path.

### 5.5 No `postMessage` token intake, no `parentOrigin`, no iframe role

The reference viewer is an embedded iframe that trusts exactly one
parent origin. The standalone viewer has no parent; adding a
`message` listener that accepts tokens from any sender would be a
hole, and accepting from a configured origin would be a host-integration
feature, not a launch-contract fix. If a host later embeds this viewer,
that integration should add origin-checked intake explicitly — not
silently in this milestone.

### 5.6 Fragment `exp` / `iat` kept as a viewer-local extension

The reference never sends `exp`/`iat` in the launch URL. The viewer's
support for them (used by tooling and tests) is kept: it is harmless
(the gateway remains authoritative) and removing it would break the
existing verification harness. The JWT-`exp` read (§2 row 6) is now
the primary client-side expiry source for real reference tokens.

---

## 6. What remains unverified / next steps

- Live-backend verification of §3 (issuance, renewal, scope, errors)
  against a real VIARA backend + Orthanc — needs the coordinator's
  live environment, not this VM.
- First browser render on the user's GPU machine is still
  NOT_VERIFIED (unchanged from Milestones B–F; ZIP v3 is pre-C/D/E/F/G1).
- If the viewer is ever embedded as a VIARA iframe, revisit §5.5
  (origin-checked `postMessage` intake) and §5.2 (renewal timer driven
  by `VIEWER_RENEW_INTERVAL_MS` against the gateway-derived renew URL).
- The mock's scoped mode is a contract mimic, not a gateway: it does
  not validate JWTs, branches, or exam access.

---

## 7. Discrepancy found while reading (needs a live/config check, not a code change)

The backend's comments say `createViewerSession` mints *"a short-lived,
httpOnly cookie"* (`pacsController.js:2540-2548`) and that the DICOMweb
proxy *"authenticates with the httpOnly `pacs_viewer_token` cookie"*
(`pacsRoutes.js:136-137`), and `authenticateDicomWeb` does read that
cookie (`authMiddleware.js:374`). **But no `res.cookie('pacs_viewer_token',
…)` call exists anywhere in the backend** — the only cookie writes
found are `refreshToken` cookies in `authController.js`, and the only
`pacs_viewer_token` write is `res.clearCookie(...)` on logout
(`authController.js:650`). `createViewerSession` returns the token as
JSON (`viewerToken`) only. Possibilities: the cookie is set by a
reverse proxy / older code path, or the comment is stale and the cookie
path is vestigial. The viewer does not depend on it either way (Bearer
only), but the reference's own cookie story should be confirmed
against a live deployment before anyone relies on it. Recorded here so
it is not silently assumed.
