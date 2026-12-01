# 00 — Environment Readiness (Phase 0)

**Project:** VIARA Imaging Workstation
**Date:** 2026-11-30
**Status:** Phase 0 COMPLETE — with blockers documented below. No VIARA source code was found in this environment. This is a verified finding, not an assumption.
**Author:** Muse (Phase 0 execution)
**Evidence method:** Direct shell inspection of this VM (`~/workspace`, `~/user`, `~/memory`, `~/workspace/goals`), `find` for `.git` / `package.json` / `*.dcm` / `*orthanc*` / `*pacs*`, `curl` checks, `lscpu` / `free` / `df`, tool version checks. Commands and outputs are summarised below; raw outputs are in the agent session log for 2026-11-30.

---

## 1. Verified environment information

| Item | Verified value |
|---|---|
| OS | Ubuntu 24.04.5 LTS (Noble Numbat), kernel 7.0.0-44-generic, x86_64, VM under KVM |
| CPU | AMD EPYC 9D25, 4 vCPU visible; runtime shares 1.5 CPU for this cell. Flags include AVX2, AVX-512, FMA, AES — suitable for WASM / CPU image decoding |
| RAM | 7.7 GiB total; only ~1.1 GiB available at inspection time (6.7 GiB used). Swap 1.0 GiB |
| Disk | 150 GB volume, 147 GB free (2% used) — ample for datasets and builds |
| GPU | **None detected.** No PCI VGA device, no `nvidia-smi`. All rendering in this VM is CPU / software WebGL. GPU-accelerated volume rendering cannot be validated here |
| Node.js | v24.22.1, npm present, no global packages installed |
| Python | 3.12.3, pip3 present. numpy 1.26.4, Pillow 10.2.0 installed. **pydicom NOT installed** |
| Bun | Present at `/opt/hatch-image/bin/bun` (not yet version-checked) |
| Git | 2.43.0 |
| FFmpeg | 8.1.2 |
| Docker | **NOT installed** (`docker: command not found`) — Orthanc / PACS test containers cannot run here without installation |
| Java | Not found in PATH — relevant because Weasis / DCMTK-adjacent tooling and some PACS tooling need it |
| Chrome / Chromium binary | Not found as a CLI binary in this VM; browser work goes through the Muse cloud/device browser |
| Network (curl, 2026-11-30) | github.com → 200 (1.6s). radiantviewer.com → 200 (1.2s). orthanc-server.com → 200 (1.1s). dicom.nema.org PS3.5 page → 000 / empty reply — **NOT accessible by direct curl in this check**; retry via browser/search before treating the DICOM standard as unavailable |

## 2. Repository inventory — what was actually found

**No VIARA source repository exists in this environment. Verified by `find` for `.git` across `~/workspace`, `~/user`, `~/memory`: zero results.**

| Location | What it actually is | Relevance to the viewer |
|---|---|---|
| `~/workspace/viara/` | Marketing / promo production only. 11 rendered ad videos, build scripts (`build_hybrid_promo.py` etc.), stock footage, logo PNGs, voiceover MP3 | No RIS/PACS/viewer code. Build scripts are ffmpeg-only video assembly |
| `~/workspace/viara/VIARA-Promo-Kit-AR/` | 30 UI screenshots (`screens/01–30`), 20 short UI recordings (`clips/`), README-AR.md | **Best available evidence of VIARA RIS.** Shows modules: workspaces, operations, booking, reception, worklist, modality, nursing, PACS (08), report authoring, approval, patient tracking, doctor/patient portals, cashier/billing/insurance, finance, equipment, inventory, purchasing, HR, payroll, analytics, facility, access control, audit, backups, referrals, communications, campaigns. README states screenshots are from the VIARA local demo environment, 9–10 Nov 2026, synthetic data, and: “عارض PACS يستخدم عينة عامة لأغراض العرض” — the PACS viewer in the promo uses a public sample for display purposes |
| `~/workspace/viara/drive/motion/viara-motion/` | Remotion promo project (React 18.3.1, Remotion 4.0.541, `private: true`), extracted from `viara-motion.rar` (568 MB) on 25 Nov 2026 | Motion-graphics promo only. Per prior instruction, never run its npm/Remotion code — edit finished media with ffmpeg only. Contains `src/scenes/Pacs.tsx` etc. as **promo scenes, not a real viewer** |
| `~/workspace/goals/` | 3 goals: morning-briefing, uploaded-video-improvement, viara-promotional-video-production | Promo work only |
| `~/workspace/user/files/` | Uploaded photos, VIARA promo kit zip, cinematic trailer, `VIARA_IMAGING_WORKSTATION.md` (the Master Prompt, 30 Nov 2026) | Source document for this project |
| `~/workspace/ts-spaces/working/` | Unrelated TS spaces working dir (React, Tailwind) | Not VIARA; do not reuse as the viewer base without a decision record |
| DICOM files (`*.dcm`) | **Zero found anywhere in `~/workspace`** | No test datasets yet |

### 2.1 What this means

- There is **no DICOM viewer, no medical imaging engine, no DICOMweb endpoint, no Orthanc integration, no study management service, no patient identity service, no reporting service, and no PACS** in this VM to reuse or inspect.
- The path `D:\VIARA\VIARA IMAGING WORKSTATION.md` in the user's message is a Windows local path on the user's machine. It is **not accessible from this VM** and was not inspected. Only the uploaded copy at `~/workspace/user/files/VIARA_IMAGING_WORKSTATION.md` was read.
- Any claim about VIARA's current stack (language, framework, backend, database, auth, deployment) would be **NOT_VERIFIED** at this point. The promo screenshots prove a web UI exists somewhere (the user's demo/local environment); they do not prove its stack, API, or PACS wiring.

## 3. Integration opportunities — all UNVERIFIED, pending repo access

- **VIARA RIS modules (from screenshots only):** worklist, PACS screen, report authoring, patient/doctor portals. If the real RIS exposes a worklist / study list API, the viewer should launch from it with a verified Study Instance UID — not from URL parameters alone.
- **Shared services to confirm once the repo is available:** authentication, authorisation, patient identity, accession numbers, audit logging, user preferences, branch/tenant isolation.
- **Reuse-first rule applies:** do not introduce a second auth system, a second patient store, or a second PACS until the existing ones are inspected. At present there is nothing to reuse here, so the viewer must be built as a **standalone module with clean integration seams** (DICOMweb client + launch-by-StudyUID + auth token passthrough), exactly as the Master Prompt recommends.

## 4. Existing technical debt

- None applicable to the viewer: there is no existing viewer code to carry debt.
- Adjacent debt to note: the promo `viara-motion` Remotion project is a marketing asset, not a product codebase; it must not be mistaken for VIARA RIS source. The earlier “never run npm/Remotion” rule for that project remains in force.

## 5. Missing prerequisites (blockers / gaps)

| # | Missing item | Impact | Owner / unblocker |
|---|---|---|---|
| B1 | **VIARA source repository access** — repo URL, branch, stack, or a zipped export | Cannot do Phase 0 integration mapping, cannot reuse auth/PACS/RIS services, cannot verify deployment | User: provide repo access, or confirm the viewer is a greenfield standalone product with no repo to integrate |
| B2 | **PACS / DICOMweb endpoint or a test PACS** | Cannot test QIDO-RS / WADO-RS / STOW-RS, C-FIND/C-MOVE, or real study loading | Either user provides endpoint + test credentials, or we stand up Orthanc locally (needs Docker install or a native Orthanc install in this VM) |
| B3 | **Real or synthetic DICOM test datasets** (CT, MRI, CR/DX, US, multiframe) | Cannot validate decoding, geometry, measurements, or MPR | Download public de-identified sets (TCIA / pydicom test data / 3D Slicer sample data) once B1 scope is confirmed; generate synthetic phantoms with known geometry |
| B4 | **Licensed reference applications** (RadiAnt, OsiriX MD) | Black-box analysis (Phase 2) is limited to public docs/demos until a licensed install is available on a machine the agent can observe | User: confirm which references are licensed/available, and on which machine |
| B5 | **GPU** | Volume rendering / 3D performance cannot be validated in this VM; CPU fallback and WebGL2 software rendering only | Validate 3D on the user's Windows machine (Chrome extension browser) or a GPU machine later; record as a known limitation |
| B6 | **Docker** | Cannot run Orthanc / test PACS as containers without installing it | Install Docker, or install Orthanc natively, or use a hosted test PACS |
| B7 | **DICOM standard direct access (dicom.nema.org via curl failed)** | Must verify whether this is a transient/proxy issue before relying on it | Retry via browser search; use the DICOM standard via alternative mirrors / the `pydicom` data dictionary as a secondary source, and mark provenance |
| B8 | **pydicom / DICOM tooling** | No DICOM parsing in Python yet | `pip install pydicom` (or a venv) when datasets arrive; record versions in the SBOM |

None of B1–B8 blocks starting Phase 1 (reference research) or the architecture evaluation (Phase 5) or the first vertical slice against **synthetic/public datasets with a local Orthanc**. B1 and B2 block any VIARA-specific integration work.

## 6. Risks

1. **Building against screenshots, not a system.** The promo PACS screen is a display sample, not a working viewer. Treating it as a spec would fabricate requirements.
2. **Scope risk.** The Master Prompt is 23 phases / 8 milestones. Without a repo and without datasets, the honest Phase 0 outcome is: greenfield standalone viewer, Milestones A–B first, everything else gated on evidence.
3. **Hardware risk.** 1.1 GiB RAM available at check time and no GPU means large studies (1,000–5,000 images) and volume rendering cannot be benchmarked here as specified in Phase 17. Benchmarks must run on representative hardware and be labelled as such.
4. **Regulatory risk.** No regulatory status, intended-use statement, or clinical validation exists. Gate 8 (Diagnostic Use Readiness) cannot be passed by this project alone — recorded here so it is not discovered late.
5. **Licence risk.** RadiAnt / OsiriX MD are commercial; black-box observation of a licensed copy is the permitted route, decompilation / code copying is not. Open-source references (OHIF, Weasis, Horos, 3D Slicer) must each be checked against their actual licences before reuse.

## 7. Recommended execution strategy

1. **Confirm scope with the user (one decision):** greenfield standalone `VIARA Imaging Workstation` in `~/workspace/VIARA-Imaging-Workstation/`, OR wait for VIARA repo access before writing product code. Recommended: proceed greenfield with integration seams; do not block on B1.
2. **Phase 1 next:** reference-product research from public docs + GitHub (OHIF, Cornerstone3D, Weasis, 3D Slicer, Horos) — all reachable (GitHub 200). Produce `01-reference-product-inventory.md`, `02-reference-source-register.md`, `03-reference-capability-matrix.md`, `04-reference-limitations.md`.
3. **In parallel, unblock datasets + test PACS:** install pydicom in a venv, fetch pydicom / 3D Slicer sample DICOM, generate a synthetic geometric phantom with known distances/angles/volumes; evaluate Orthanc (native install vs Docker install) as the local test PACS.
4. **Architecture (Phase 5) before code:** evaluate React + TypeScript + Cornerstone3D + DICOMweb + Orthanc, record ADRs; do not adopt the stack blindly.
5. **First vertical slice (Milestone A):** import a genuine DICOM study → decode → display interactively → metadata + orientation → zoom/pan/windowing/stack → one calibrated distance measurement, validated against known ground truth. No PACS, no MPR, no 3D until that slice passes.
6. **Keep the evidence discipline:** every claim in later phases carries a classification (VERIFIED_BY_EXECUTION / SOURCE_CODE / OFFICIAL_DOCUMENTATION / PUBLIC_DEMONSTRATION / INFERRED / NOT_VERIFIED / NOT_ACCESSIBLE). Nothing in this file beyond §1–§2 is claimed as verified about VIARA's real system.

## 8. Project workspace established

Created `~/workspace/VIARA-Imaging-Workstation/` with:

```
AGENTS.md (to be written — Master Prompt as the working directive)
PROJECT_EXECUTION_STATE.md (to be written — resume state)
VIARA_IMAGING_WORKSTATION.md (copy of the uploaded Master Prompt)
apps/ packages/ services/ references/ datasets/ tests/
artifacts/validation/
docs/reverse-engineering/ (this file: 00-environment-readiness.md)
docs/architecture/adr/ docs/specifications/ docs/validation/ docs/delivery/
```

## 9. Gate 1 — Environment Readiness: verdict

**CONDITIONAL PASS for greenfield start; FAIL for VIARA-integrated start.**

- Repository inspected: YES — verified absent from this VM.
- Dependencies verified: PARTIAL — Node/Python/ffmpeg/git present; pydicom, Docker, Java, GPU absent.
- Architecture understood: NO — VIARA's real architecture is NOT_VERIFIED; only promo screenshots exist.
- Blockers documented: YES — B1–B8 above.

**Next executable task:** user decision on B1 (repo access vs greenfield), then Phase 1 reference research. Do not write viewer product code until the Phase 1 capability matrix and the Phase 5 architecture decision exist.

## Addendum — 2026-12-01 00:01 EET: VIARA-RCMS repo verified via user's browser

User sent `https://github.com/abdo-elshaikh/VIARA-RCMS.git` (2026-12-01 00:00 EET) and confirmed it is Private.

- **Direct clone from this VM: FAILED.** `git clone` → “could not read Username”, GitHub API → 404 Not Found (the API returns 404 for private repos when unauthenticated — this does not mean the repo does not exist). `browser.open` → 404 for the same reason.
- **Browser check via the user's logged-in Chrome (00:00–00:01 EET): CONFIRMED the repo exists and is accessible in that session.** Visibility: Private. Branch: main, 6 branches, 2 tags, 220 commits. Latest commit: merge PR #13, d51ec75, 25 Nov 2026. Release: “VIARA v1.0.0 Commercial Release (Production Certified)”, 21 Nov 2026. Contributors: abdo-elshaikh, claude. Languages: JavaScript 85.2%, CSS 5.1%, PLpgSQL 4%, TypeScript 3.5%, Shell 0.8%, Python 0.5%.
- **Root folders (16):** `.agents`, `.github`, `backend`, `database`, `deploy/remote-access`, `docs`, `frontend`, `monitoring`, `pacs-worklists`, `pacs`, `performance-tests`, `portal`, `scripts`, `tests`, `viara-customer-release`, `viara-production-package`. Plus `docker-compose.yml`, `docker-compose.local-pacs.yml`, `docker-compose.demo.yml`, `docker-compose.test.yml`, `package.json`, `playwright.*.config.js`, start-services scripts.
- **README (as shown in browser):** “VIARA - Radiology Information System (RIS) & PACS Management Platform”, bilingual AR/EN. It describes RIS + PACS/DICOM **including an OHIF viewer and Modality Worklist**, hybrid AI diagnostic assistance, billing/cashier/insurance, HR/payroll, patient/referring-physician portal, CRM/loyalty, inventory, bilingual marketing CMS, 250 database migrations, RTL/i18n, DICOM 3.0 conformance, Nginx, deployment (Linux, Windows Server, Docker, Kubernetes, on-premise), disaster recovery, security (HIPAA/GDPR references, AES-256-GCM, audit hash chains, ClamAV).
- **Critical implication (NOT_VERIFIED until code is inspected):** the README claims an OHIF viewer already exists. If true, the viewer project must start by inspecting the existing `pacs/` + `frontend/` OHIF integration — its completeness, version, and gaps — instead of assuming a greenfield build. Do not duplicate it.
- **Access blocker B1 remains open.** This VM has no GitHub credentials for this private repo. Unblockers, in order of preference: (a) user uploads a ZIP of the repo (without `node_modules`, without `.env`/secrets/patient data), (b) a read-only fine-grained Personal Access Token supplied via the Secure Vault, (c) temporary public visibility, (d) a Drive link to the ZIP as used before for `viara-motion.rar`.
- A background clone of the public `RadiologyCenter` repo was started and then stopped (killed) following a runtime execution-risk notice on that tool result; that inspection is NOT complete and is not claimed as done.

## Addendum — 2026-12-01 00:08 EET: clone verification

- User confirmed “تم” (repo made Public temporarily).
- GitHub API re-checked at 00:08 EET: `private: false`, repo id 1319688850.
- Clone to `references/VIARA-RCMS/` SUCCEEDED: 161 MB, root listing matches the browser report (backend, frontend, database, pacs, pacs-worklists, portal, docs, docker-compose*.yml, package.json).
- User instruction 00:09 EET: notify when a copy is taken so he can revert to Private. Copy confirmed taken 00:09–00:10 EET; user was told he may revert now — reverting visibility does not affect the local copy.
- The clone tool result triggered a runtime execution-risk check. Further work on the cloned content is limited to plain file reading with no execution (no running, building, installing, testing, or git/package-manager commands inside it) unless the user explicitly confirms going ahead after being told processing it can run code. Mapping of stack / OHIF / PACS is BLOCKED on that confirmation.

## Addendum — 2026-12-01 00:12 EET: repo mapping by plain file reading (user said “كمل”)

Method: `muse.read` only (directory listings and file text). No code was run, built, installed, or tested. No secrets are reproduced here. Findings are file-evidence, not runtime verification — the app was not launched and no DICOM study was loaded.

### Verified stack (from package manifests and compose file, read 2026-12-01)

- **Monorepo orchestrator:** root manifest describes a service orchestrator with start/dev/docker/test scripts; services are started by a Node orchestrator script.
- **Backend:** Node.js API, Express, entry point in `backend/src/server.js`. Dependencies include Postgres client, Redis client, JWT, WebAuthn, DICOM parsing helpers, PDF generation, mailing, and test tooling (Jest + supertest). Port 3000 in the compose file.
- **Frontend (staff app):** React 18 + Vite + Tailwind, Redux Toolkit, React Router, bilingual i18n (Arabic/English), served on 5173 in dev / port 80 in its container. Pages include Worklist, Modality, PacsViewer, PacsSettings, PacsReconciliation, ReportEditor, and a viewer-chrome page.
- **Portal (patient / referring doctor):** separate Vite app on 5174 in the compose file.
- **Database:** PostgreSQL 15, schema plus a migrations folder; the README claims 250 migrations (count not independently verified in this pass). A separate Orthanc database creation script exists.
- **Cache / jobs:** Redis, background jobs including PACS MWL, PACS AI analysis, PACS tiering, and PACS reconciliation jobs.
- **Security services in compose:** ClamAV malware scanning for uploads/PACS, Prometheus + Grafana monitoring (opt-in profile), Keycloak OIDC for local dev testing only.
- **Auth (from backend structure, not runtime-tested):** JWT, RBAC middleware, branch-context middleware, WebAuthn/passkeys, CSRF, rate limiting, audit logging. PACS access uses short-lived study-scoped bearer tokens (see OHIF below), with an OIDC issuer/audience/JWKS configuration for PACS and a required scope for PACS reads.

### Verified PACS / DICOM (from compose file and `pacs/` tree)

- **Orthanc 24.3.5-full** as the DICOM core: DICOM port 4242, REST port 8042 (loopback-bound in compose), GDCM plugin enabled, PostgreSQL-backed index, webhook back to the backend PACS endpoint, Modality Worklist files under `pacs-worklists/`, a Lua reconciliation script, and optional object-storage plugins (S3 / Azure / GCS). An HA replica profile exists (REST-only, shares storage/index).
- **OHIF viewer already exists — this is the key Phase 0 finding.** `pacs/ohif/` holds an OHIF deployment (production image pinned to OHIF 3.12.6; a staging image at 3.13.13), served on port 3005, reverse-proxying its API calls to the backend so DICOMweb requests stay same-origin. Its runtime config defines a single DICOMweb data source rooted at the backend DICOMweb path, with WADO-RS rendering, lazy study loading, and a study-scoped bearer token taken from the URL fragment into session storage (never in HTTP requests/referrers, per the config comment). It also defines VIARA hanging protocols for DX/CR, CT, MR, and US, a clinical study-context badge/modal, key-image bookmarking (keyboard shortcut), measurement-draft bridge loading, viewer-session renewal, and parent-frame status messages (ready/error with load metrics).
- **OHIF fallback:** `pacs/ohif-fallback/server.js` exists — purpose not yet inspected; do not assume it is a second viewer.
- **Weasis:** only a documentation file was seen (`docs/WEASIS_VIEWERHUB_INTEGRATION.md`). No Weasis deployment was verified in the compose file in this pass. Treat Weasis integration as NOT_VERIFIED.
- **Backend PACS services (file names only):** DICOMweb service, OIDC token service, MWL service, reconcile service, study-readiness service, measurements controller, bookmarks controller, export service, upload service, archive-sync, cold-storage, tiering, and backup services; routes and controllers for PACS exist alongside the main RIS modules (patients, appointments, exams, reports, finance, HR, inventory, insurance, portal).
- **AI worker (opt-in profile):** a Python worker for chest X-ray analysis (TorchXRayVision model family named in compose), port 3015, CPU inference allowed, disabled by default.
- **Synthetic/reference PACS data:** scripts exist to generate, validate, and import a synthetic PACS corpus and to provision a reference exam; a reference-data folder with baselines/manifest exists. These are the natural test datasets for the viewer work — verify their contents before relying on them.

### What this changes for the viewer project

- **Do not start from a greenfield viewer.** VIARA already ships a real, integrated OHIF 3.x viewer wired to Orthanc via a scoped DICOMweb gateway. The Master Prompt's Milestone A (first DICOM display) is, on paper, already built.
- **The honest next question is an audit, not a build:** what does the existing OHIF integration actually do well, what is missing or broken (MPR behaviour, measurements accuracy, hanging protocols in practice, prior-study comparison, mammography, 3D, segmentation, performance on large studies), and what should be fixed/extended inside OHIF vs built as a separate VIARA viewer?
- **Integration seams already exist and must be reused:** backend DICOMweb gateway, study-scoped tokens, worklist/MWL, Orthanc webhook/reconciliation, PACS settings/reconciliation pages in the frontend. A new viewer must not introduce a second auth, patient, or PACS path.
- **Gate 1 verdict updated: PASS for repo-mapped start.** Repository inspected (by plain reading), stack identified, PACS/OHIF located, blockers B1 (repo access) now resolved for reading. Remaining blockers: B2 (live test PACS / real DICOM studies — synthetic corpus exists but is unverified), B4 (licensed RadiAnt/OsiriX for black-box comparison), B5 (no GPU in this VM), B6 (no Docker in this VM — the compose stack cannot run here).
- **Not verified in this pass:** that the compose stack actually starts, that OHIF loads a real study, measurement geometry accuracy, MPR/3D behaviour, DICOM conformance in practice, or the 250-migration count. All of those need runtime validation on a machine with Docker (the user's Windows machine or a deployment host), not claims from the README or compose file.
