# Handover — VIARA Imaging Workstation (standalone viewer) — FINAL

**Status:** FINAL — 2026-12-01. Prepared by the Milestone H H3/H4
workstream and finalised after the coordinator's H2 regression run on the
exact final dist (bundle `dist/assets/index-C4vEbMX0.js`, md5
`2ae5a2ca14f6429daaa2ea1e6aca8458`, 4,736,715 bytes; byte-identical to the
H1 build 5 and mount-checked). Final H2 numbers are in §1 and §3.1.
**Overall status: ENGINEERING_PROTOTYPE, NOT_READY for any clinical use.**

**Open items (not blockers for this handover):**
- [x] **v5 verification ZIP — DONE (2026-12-01):** https://muse.ai/files/1351317791408285/28949261898107279/q6f18w0bhq1rfqmyy7s7l1u5/VIARA-viewer-verification.zip — 4,591,126 bytes, 309 files, bundle md5 `2ae5a2ca14f6429daaa2ea1e6aca8458` re-checked inside the ZIP; expires **2026-12-03 08:25 EET**. v4 (expires 2026-12-03 07:43 EET) is superseded.
- [x] **v6 verification ZIP — DONE (2026-12-01, three-mode package):** https://muse.ai/files/1351317791408285/2209925486567704/f1gmzgr9v1qaz78vdjwfe2gb/VIARA-viewer-verification.zip — 3,281,996 bytes, 333 files, bundle `index-DsypEMLi.js` md5 `2b25a8e5181ac78b2b3aa70988f3bc05` re-checked inside the ZIP; expires **2026-12-03 09:15 EET**. v5 is superseded. Checklist now covers the three modes (M1–M5); the ZIP also includes `modes.md` and a `mock-gateway/` for the patient-launch check.
- [x] **v7 verification ZIP — DONE (2026-12-01, post-remediation final dist), uploaded after user approval:** https://muse.ai/files/1351317791408285/2699827910473811/xn3ilxm8nu1jiimewz1d7pgq/VIARA-viewer-verification.zip — 3,290,737 bytes, 333 files, bundle `index-DhlDSfUH.js` md5 `17cf1578d34a7bb1f1c5ef0ba71bbfa7` re-checked inside the ZIP; mount gate PASS; Vitest **533/533**; expires **2026-12-03 12:27 EET**. v6 is superseded for testing (kept only as the audit baseline record). Release is still NOT approved (B-16 Windows installer open). v7 itself is now superseded by v8 (design refresh, below).
- [x] **v8 verification ZIP — DONE (2026-12-01, design-refresh dist), uploaded after user approval:** https://muse.ai/files/1351317791408285/2322220781932958/ai3k41fsgqvzzf4gz2k59aqq/VIARA-viewer-verification.zip — 3,295,717 bytes, 333 files, bundle `index-DpX6Fojy.js` md5 `81e952c233c0cc0323137fa7de9a6034` re-checked inside the ZIP; mount gate PASS; Vitest **533/533**; focused independent re-verification of this dist complete (see `artifacts/validation/design-refresh-verification-note.md`); expires **2026-12-03 13:26 EET**. v7 is superseded (pre-redesign dist). Release is still NOT approved (B-16 Windows installer open).
- [x] **v9 verification ZIP — PACKAGED ON DISK ONLY (2026-12-01, Wave 4 remediation final dist, Wave 5 packaging), NOT UPLOADED — no upload approval:** `artifacts/validation/VIARA-viewer-verification-v9.zip` — 3,313,633 bytes, 334 files, bundle `index-D8krKyTt.js` md5 `00ade9dd4d3db74df9cfba1d486a7b49` re-checked inside the ZIP; mount gate PASS on the extracted copy; `unzip -t` clean; Vitest **667/667** on this exact dist. v8 is superseded (design-refresh dist). Release is still NOT approved (B-16 Windows installer open; Wave 5 re-attempt failed at makensis in this VM — Wine has no 32-bit support; the installer must be built on a Windows machine from the source tree). Evidence: `audit/remediation/wave5-release-delivery.md`. Checksums: `artifacts/validation/CHECKSUMS-wave5.sha256`.
- [x] **v10 verification ZIP — PACKAGED ON DISK ONLY (2026-12-01, final dist after Wave 6 + Phase 21 + Phase 22 second independent verification), NOT UPLOADED — no upload approval:** `artifacts/validation/VIARA-viewer-verification-v10.zip` — 3,317,112 bytes, 334 files, bundle `index-CcSV-hHD.js` md5 `9e5b252fa7f0212a7f2cf33402992e58` re-checked inside the ZIP; mount gate PASS on the extracted copy; `unzip -t` clean; Vitest **678/678** on this exact dist; Phase 22 second independent verification complete (5 workstreams V1–V5: 62 FIXED_AND_VERIFIED, 6 PARTIAL, 1 ACCEPTED, 0 OPEN, 1 REOPENED — B-16 Windows installer; see `audit/FINAL_PRODUCT_ACCEPTANCE_REPORT.md`, `audit/FINAL_QUALITY_SCORECARD.md`, `audit/FINAL_QUALITY_GATES.md`). v9 is superseded (Wave 4 dist). Release is still NOT approved — ENGINEERING_PROTOTYPE_ONLY (Gate H FAIL; B-16 open; OSV disposition open; Gates A/D/E/F/G CONDITIONAL). Evidence: `audit/verification/v1-core-geometry-pixels.md`, `v2-rendering-mpr-advanced.md`, `v3-identity-security-pacs.md`, `v4-state-performance-e2e.md`, `v5-visual-design-installation.md`. Checksums: `artifacts/validation/CHECKSUMS-final.sha256`.
- [ ] **TODO-GPU-RESULTS:** user GPU-machine checklist results (C0–C12 +
  D/E/F/G) once reported.
- **Final readiness decision (Milestone H, 2026-12-01):**
  **ENGINEERING_PROTOTYPE / NOT_READY** per Master Prompt §30. This
  status is not upgraded by this handover.

---

## 1. What was built (Milestones A–H, in plain terms)

A standalone, independently deployable web DICOM viewer — the **VIARA
Imaging Workstation** — built from fresh code in `apps/viewer/` (React 18
+ TypeScript + Vite + Cornerstone3D 5.24.0). It is a separate architectural
unit from VIARA RIS/PACS: it talks DICOMweb to a PACS and to VIARA only
through a defined launch/auth contract (study-scoped token, verified
Study UID). No direct RIS database access, no shared-code coupling. The
existing OHIF integration in VIARA stays as a reference/existing
integration, not the host of this viewer.

- **Milestone A — Foundation:** local DICOM file/folder import (picker +
  drag-drop), real decoding, one interactive 2D stack viewport (scroll,
  zoom, pan, WW/WL + presets, invert, rotate/flip), metadata inspector,
  orientation markers, one calibrated distance measurement in patient
  space (ADR-004), explicit uncalibrated-pixels-only state.
- **Milestone B — Core 2D workstation:** multi-viewport layouts
  1×1/1×2/2×1/2×2/2×3, angle + ellipse/rect ROI (rescale-corrected HU) +
  point/text annotations, study/series browser with prev/next, cine
  1–30 fps, launch contract (fragment token → sessionStorage, 300 s
  then 600 s default expiry, explicit error codes), patient isolation
  (two same-name studies), resource cleanup on close.
- **Milestone C — Quantitative imaging:** annotation/measurement
  persistence per study (IndexedDB preferred, localStorage fallback,
  JSON export/import), measurement panel (list, click-to-jump, edit,
  delete, Undo/Redo), key images, audit events (study-opened,
  measurement-saved/deleted, key-image-added/removed, export, import,
  error), real DICOMweb client (QIDO-RS/WADO-RS, bearer token, 30 s
  timeout, typed errors) + local mock server on :8043.
- **Milestone D — Volumetric imaging:** volume construction from validated
  geometry only (9 explicit refusal codes, e.g. `[slice-gap]`), MPR
  axial/coronal/sagittal with crosshairs, MIP/MinIP/AvgIP with slab
  thickness, basic 3D volume rendering (VOLUME_3D, 4 presets).
- **Milestone E — Advanced imaging:** threshold + region-growing
  segmentation with coloured overlays and per-segment statistics,
  brush/erase with undo, rigid registration (automatic Frame of Reference
  check + manual ≥3-landmark fit, fusion display). DICOM SEG export
  deliberately NOT built (JSON is the export).
- **Milestone F — Clinical integration:** hanging protocols as data
  (CT → 2×2 + MPR, MR → 2×2, DX → 1×1, US → 1×2), current-vs-prior
  comparison (same Patient ID required, isolation pair refused), linked
  scroll/window, LRU cache with 512 MB budget + prefetch, honest PNG
  export labelled `NON-DIAGNOSTIC — derived image`.
- **Milestone G — VIARA integration + deployment:** launch contract
  verified against the real VIARA code by plain file reading
  (`docs/reverse-engineering/18-viara-launch-contract.md`) and viewer
  adjusted to match (600 s, multi-study scope, JWT `exp` read, renewal
  API); deployment package in `deployment/` (Dockerfile + nginx + CSP +
  docker-compose with Orthanc 24.3.5 + mock-gateway profile); security
  review (2 findings fixed, 8 recorded); verification ZIP v4.
- **Milestone H — Final verification (H1/H2/H3/H4 COMPLETE 2026-12-01;
  H5 packaging pending with the coordinator):** H1 security + LRU fixes
  (G3-3…G3-8 fixed, G3-10 by design; F LRU gap fixed — see §4), H2 final
  regression on the exact final dist (see §3.1), gates assessment
  (Gate 1 PASS; Gates 2–6 CONDITIONAL; Gate 7 NOT_VERIFIED; Gate 8 FAIL
  — see `docs/validation/evidence-register.md` §2), this handover
  (H3/H4 final). H5 — the v5 verification package — is packaged by the
  coordinator after this handover; its link is a TODO placeholder in
  §2.2. Final readiness decision: **ENGINEERING_PROTOTYPE / NOT_READY**.

**What was NOT built (out of scope, per architecture §9 and the Master
Prompt):** mammography diagnostic workflow, PET SUV quantification,
desktop application, STOW-RS upload, DICOM print, DICOM SEG / SR export,
AI-assisted segmentation or diagnosis, native DICOM networking (DIMSE),
curved planar reconstruction / vessel analysis / virtual endoscopy,
deformable registration, any diagnostic or regulatory claim.

**Key numbers — FINAL H2 regression (2026-12-01, exact final dist):**
`npx tsc -b` PASS (exit 0); Vitest **394/394 PASS** (17 files);
production build PASS (27.59 s, bundle `index-C4vEbMX0.js`, 4,736,715
bytes, md5 `2ae5a2ca14f6429daaa2ea1e6aca8458`); geometry validation
**47/47**; volume **36/36** (`volume-validation.txt` regenerated by the
coordinator in H2 — the stale-25 conflict is resolved, see the evidence

**Update (three-mode phase, 2026-12-01, after H2):** Vitest is now
**456/456 PASS** (22 files), `tsc -b` clean, build PASS (bundle
`index-DsypEMLi.js`, 4,759,167 bytes, md5
`2b25a8e5181ac78b2b3aa70988f3bc05`); headless C 31/31, D 19/19,
E 34/34, F 37/37, modes-check **25/25**. See
`artifacts/validation/modes-evidence-note.md`. ZIP v5 above is
pre-modes; a v6 ZIP is needed for the user's GPU-machine test.
register §5 item 1); large-series **15/15**; comparison **10/10**;
headless C-check **31/31**, D-probe **19/19**, E-check **34/34**,
F-check **37/37** (+1 H1 LRU assertion vs 36/36 at Milestone F).
(G4 historical numbers: Vitest 370/370, build 25.63 s,
`index-DAkm1li6.js`, md5 `64bf43bfbf05cbf5a89a14a4a2db0ab5`.)

---

## 2. How to run it

### 2.1 From source (development)

```sh
cd ~/workspace/VIARA-Imaging-Workstation/apps/viewer
npm install
npm run dev        # http://localhost:5173/
npm run build      # production build -> dist/ (tsc -b && vite build)
npm test           # Vitest
npx tsc -b         # type check
```

### 2.2 Prebuilt verification package (no build needed) — ZIP v10 (current, on disk only — NOT uploaded)

> **2026-12-01: ZIP v10 is the FINAL-dist package (bundle
> `index-CcSV-hHD.js`, md5
> `9e5b252fa7f0212a7f2cf33402992e58`) — the final dist after Wave 6
> (stragglers) + Phase 21 (design polish, no further polish applied)
> + Phase 22 second independent verification (5 fresh workstreams
> V1–V5, none of which built the code or implemented the fixes).
> Verified on this exact dist (mount gate PASS, Vitest 678/678, all
> headless gates green) and packaged by the coordinator without
> rebuilding the viewer. ZIP v9 (bundle `index-D8krKyTt.js`) is
> superseded — it is the Wave 4 dist. Do NOT use v9 to judge the
> final dist. ZIP v10 is ON DISK ONLY (no upload approval); see
> `audit/FINAL_PRODUCT_ACCEPTANCE_REPORT.md` and
> `artifacts/validation/CHECKSUMS-final.sha256`.**

- **File:** `artifacts/validation/VIARA-viewer-verification-v10.zip`
  (size + file count: see the v10 line in §1 above; recorded in `artifacts/validation/browser-verification-results.md`, §0g) — contains `viewer-dist/` (the exact
  final dist, bundle `index-CcSV-hHD.js` md5 `9e5b252fa7f0212a7f2cf33402992e58` re-checked inside the ZIP), all 9
  synthetic dataset folders + `ground-truth.json`, the updated checklist
  (C0–C12 + D/E/F/G + modes M1–M5), `modes.md`, `mock-gateway/` (mock
  DICOMweb server for the patient-launch check), and a ZIP README.
- **Download link (v9):** NOT UPLOADED — on disk only; upload needs explicit user approval.
- **Download link (v8 — SUPERSEDED, design-refresh dist):** https://muse.ai/files/1351317791408285/2322220781932958/ai3k41fsgqvzzf4gz2k59aqq/VIARA-viewer-verification.zip
- **Expires: 2026-12-03 13:26 EET** (48 h; anyone with the link can access it). Synthetic data only — no patient data in the package.
- **Download link (v7 — SUPERSEDED, pre-redesign dist):** https://muse.ai/files/1351317791408285/2699827910473811/xn3ilxm8nu1jiimewz1d7pgq/VIARA-viewer-verification.zip
- **v7 expires: 2026-12-03 12:27 EET.** v6 (expires 2026-12-03 09:15 EET), v5 (expires 2026-12-03 08:25 EET), v4 (expires 2026-12-03 07:43 EET),
  v3 (expires 2026-12-03 01:46 EET) and v2 (expires 2026-12-03 01:03 EET)
  are superseded — do not use them.

Run it locally:

```sh
cd VIARA-viewer-verification/viewer-dist
npx serve . -l 4173        # or: python3 -m http.server 4173
# open http://localhost:4173/
# Or serve the ZIP root and open http://localhost:4173/viewer-dist/
# NEVER open index.html with file:// — decode workers and WASM will not load.
```

### 2.2b Packaging checklist — REQUIRED whenever the viewer dist changes (A1-01 / READ-01)

Every viewer rebuild produces a new `dist/`; every artifact that embeds
or ships that dist MUST be re-packed from the new dist before it is
handed over. Shipping a stale dist is a repeat of READ-01 / A1-01
(the Wave 4 AppImage bundled the pre-redesign dist until Wave 5
re-packed it). Checklist, in order:

1. **Verify the new dist first:** `md5sum apps/viewer/dist/assets/index-*.js`
   + mount gate on the exact dist (`scripts/mount-gate.mjs --skip-build`).
   Do NOT package a dist that has not mount-gated.
2. **Re-pack the Linux AppImage (REQUIRED):** in `apps/desktop`,
   `npm run copy-viewer-dist` (syncs `apps/viewer/dist/` into
   `viewer-dist/`), then `npm run dist:linux` (AppImage) — and
   `npm run pack:linux` first if a fresh `linux-unpacked/` is needed.
   Never ship an AppImage built from an older `viewer-dist/`. The
   desktop-shell NOTICE regenerates automatically at the start of
   every pack (`npm run generate-notice` is the first step of
   `pack:linux` / `dist:linux` / `dist:win` / `dist:win-installer`,
   A6-10) — if it fails, the pack fails closed; do not bypass it.
3. **Verify the AppImage by extraction (REQUIRED):** extract it
   (`--appimage-extract`, outside `/tmp`), `md5sum` the embedded
   `resources/viewer-dist/assets/index-*.js` — it MUST equal the new
   dist's md5 — and `diff -rq` the embedded `viewer-dist/` against
   `apps/viewer/dist/`. Also confirm the desktop NOTICE ships inside
   (`app.asar` lists `/NOTICE`) and the viewer NOTICE is in
   `viewer-dist/NOTICE`.
4. **Smoke + IPC on the repacked artifact:** headless smoke on the
   AppImage itself (`--appimage-extract-and-run`, exit 0, mounted,
   0 page errors, IPC abuse probes rejected) + `npm run
   test:ipc-validation` 13/13. (Note: run the IPC suite with a
   NON-hidden TMPDIR — the path validator rejects dot-directories, so
   `~/workspace/.verify-tmp/...` fails 11/13 spuriously; use e.g.
   `~/workspace/verify-tmp-wave5`.)
5. **Upgrade/rollback:** re-run §1 of `docs/delivery/upgrade-rollback.md`
   against the repacked AppImage (0.1.0 → 0.1.1 → 0.1.0, marker prefs
   preserved), then reset the marker to defaults.
6. **Re-package the verification ZIP** (`artifacts/validation/
   VIARA-viewer-verification/`) from the new dist: sync `viewer-dist/`,
   update the ZIP README + checklist header (bundle name/md5, Vitest
   count), update `docs/delivery/handover.md` §2.2, zip, then verify
   inside the ZIP (bundle md5, mount gate on the extracted copy,
   `unzip -t` clean).
7. **Checksums:** record md5 + sha256 for EVERY artifact in the
   CHECKSUMS file next to them (`artifacts/validation/
   CHECKSUMS-wave5.sha256` pattern). Code signing is BLOCKED (no
   certificate — A6-04); checksums are the integrity mechanism until a
   cert exists. Never upload without explicit user approval.
8. **Windows installer:** `npm run dist:win-installer` in this VM is
   expected to fail at makensis (Wine has no 32-bit support — B-16);
   the installer is built on a Windows machine from the source tree
   (`apps/desktop/README.md` §Build/packaging). Never ship the
   `nsis.7z` intermediate as an installer, and delete the `.exe` stub
   a failed run leaves behind.

### 2.3 Docker trial deployment (test host only)

Full steps: `deployment/README.md`. Summary (project root):

```sh
cp deployment/.env.example deployment/.env
# Edit deployment/.env — set ORTHANC_PASSWORD (test-only value; compose
# refuses to start without it).
docker compose -f deployment/docker-compose.yml up --build -d
# Viewer: http://127.0.0.1:8080/   Orthanc REST: 127.0.0.1:8042
# Mock gateway (no auth, synthetic data): add --profile mock (port 8043)
docker compose -f deployment/docker-compose.yml --profile mock up --build -d

# Load the synthetic datasets into test Orthanc:
ORTHANC_USERNAME=viara-test ORTHANC_PASSWORD='<test password>' \
  sh deployment/scripts/load-synthetic-datasets.sh
# Verify: curl -u "viara-test:<password>" http://127.0.0.1:8042/studies
```

**This package has never actually run** — no Docker exists in the build
VM, so the Dockerfile was never built, the stack never brought up, no
study loaded, `nginx -t` never run, no Dockerfile lint, Orthanc DICOMweb
plugin presence unverified, VIARA gateway DICOMweb root path + CORS
unverified. Treat the first Docker-host run as a validation exercise,
not a deployment. It is a loopback-bound **test** deployment: plain HTTP
on 8080, no TLS, no real auth in front of the viewer, test-only Orthanc
password. See `artifacts/validation/milestone-g2-deployment-validation.md`.

**Three ways to point the viewer at a DICOMweb endpoint** (priority order):
1. Launch URL `baseUrl` parameter (VIARA mode) — see §2.4.
2. In-app DICOMweb settings panel (stored in sessionStorage only).
3. `config.json` — rendered from `VIEWER_DICOMWEB_BASE_URL` at container
   start (default `http://127.0.0.1:8043`, the mock gateway). A stored
   value (1/2) always wins over it.

### 2.4 Launch from VIARA (the production path, as documented from code)

```
http://127.0.0.1:8080/?StudyInstanceUIDs=<STUDY_UID>&baseUrl=<GATEWAY_DICOMWEB_ROOT>#viaraToken=<TOKEN>
```

- Token: JWT HS256, scope `pacs-viewer`, lifetime
  `min(600, parent login remaining)` seconds, issued by
  `POST /api/pacs/viewer-session`, renewed via
  `POST /api/pacs/viewer-renew` every 8 min. The viewer strips the
  fragment immediately and keeps the token in sessionStorage only
  (`viara.launch.token`). Never put the token in a query string, a log,
  or a bookmark.
- The viewer talks to the VIARA backend DICOMweb gateway (port 3000),
  which talks to Orthanc (8042). It does NOT talk to Orthanc directly
  in VIARA mode.
- **Confirm the exact gateway DICOMweb root path against the VIARA
  backend routes before pointing a deployment at port 3000** — it is
  NOT_VERIFIED (the deployment README's `http://127.0.0.1:3000/api/dicomweb`
  is an expectation, not a verified path). The gateway must send CORS
  headers if the viewer is served cross-origin.
- **Known discrepancy:** backend comments claim an httpOnly
  `pacs_viewer_token` cookie that no code sets — needs live confirmation
  (see `docs/reverse-engineering/18-viara-launch-contract.md` §7).
- Full contract: `docs/reverse-engineering/18-viara-launch-contract.md`.

---

## 3. How to test it

### 3.1 Regression gates (run after ANY change to the viewer, persistence, audit, MPR, segmentation/registration, hanging protocols, comparison/sync, cache, or export)

From the project root (`~/workspace/VIARA-Imaging-Workstation/`):

```sh
cd apps/viewer && npx tsc -b && npx vitest run && npm run build
cd ~/workspace/VIARA-Imaging-Workstation
datasets/.venv/bin/python datasets/validate_geometry.py        # expect 47/47
datasets/.venv/bin/python datasets/validate_volume.py          # expect 36/36
datasets/.venv/bin/python datasets/validate_large_series.py    # expect 15/15
datasets/.venv/bin/python datasets/validate_comparison.py      # expect 10/10
node tests/headless/milestone-c-check.mjs    # expect 31/31
node tests/headless/milestone-d-probe.mjs    # expect 19/19
node tests/headless/milestone-e-check.mjs    # expect 34/34
node tests/headless/milestone-f-check.mjs    # expect 37/37
```

Final H2 numbers (2026-12-01, exact final dist): `tsc -b` PASS;
Vitest **394/394** (17 files); build PASS (27.59 s,
`index-C4vEbMX0.js`, md5 `2ae5a2ca14f6429daaa2ea1e6aca8458`).
Three-mode update (2026-12-01): Vitest **456/456** (22 files);
final dist bundle `index-DsypEMLi.js`, md5
`2b25a8e5181ac78b2b3aa70988f3bc05`; modes-check **25/25**.
The headless harnesses serve `dist/` on :4173 + the mock DICOMweb
server on :8043 and drive headless Chromium (software rendering). They
are the regression gates — they must stay green.

**Standing rule — always mount-check the exact dist before shipping;
never ship an unchecked rebuild.** The Milestone D transient mount
crash was **reproduced in H1** and its mechanism identified: the bundler
emits @oozcitak/dom lazy-module wrappers eagerly in ~1 of 5 builds (bad
build md5 `9d3527d14c67ee8cdaf4a7392f7b6965`, `index-DVkdCw1F.js`,
crashed on mount with the exact `Object.defineProperty called on
non-object` error; good builds md5 `2ae5a2ca…`). The deeper "why emission
varies" is not fully established. Recommended follow-up: a
build-determinism fix (emission pinning / @oozcitak/dom dedupe /
post-build mount gate in packaging).

### 3.2 Browser verification on a GPU machine (user's machine — still pending)

Checklist: `artifacts/validation/browser-verification-checklist.md`
(C0–C12 + D/E/F/G). Package: ZIP v4 (link + expiry in §2.2).

- **C0–C12:** environment/WebGL2, app load, first render (key check),
  stack/WW-WL/zoom/pan, distance **50.0 mm ±0.5**, angle **90.0° ±0.5**,
  ROI block **100 HU** / disk **50 HU** / background **−1024 HU**,
  2×2 layout, cine, patient isolation (same name, different Patient IDs),
  launch contract (scoped token), close/cleanup, DICOMweb client.
  Minimum for "browser render verified": **C2 + C4 PASS** in a real browser.
- **D checks (MPR/3D):** 3 reformats (axial 13/24, coronal/sagittal 33/64),
  crosshair at (0,0,0) mm, MIP "MIP — 10 mm slab" + cross-check 100.0 HU,
  3D preset + drag-rotate, bad-gap refusal `[slice-gap]`.
- **E checks (segmentation/registration):** threshold → 4169 voxels /
  4169.0 mm³ / mean 100.0 HU; region grow → 4169 voxels; register
  original → shifted with 3 landmarks → translation (5.0, −2.0, 3.0) mm,
  RMS ≤ 0.5 mm (checklist wording; the tolerances file was aligned to
  the same ≤ 0.5 mm in Milestone H, 2026-12-01 — observed RMS 0.33 mm;
  see `artifacts/validation/milestone-e-tolerances.md`).
- **F checks:** CT study header → 2×2 + MPR; picker override to DX → 1×1;
  same-patient comparison (dates 2026-01-15 / 2025-12-01) with link scroll
  → prior follows to slice 3/3; isolation pair → explicit Patient ID
  mismatch refusal; PNG export → metadata + `NON-DIAGNOSTIC — derived
  image` label.
- **G checks:** multi-study launch accepted; failed launch leaves no token
  in the URL fragment; CSP headers present on the deployed viewer
  (`worker-src 'self' blob:`, `script-src 'self' 'wasm-unsafe-eval'`,
  `frame-ancestors 'self'`).
- **TODO (coordinator): record the filled checklist results here once the
  user reports them.** A browser PASS does not establish diagnostic
  suitability.

### 3.3 Ground truth (all synthetic — no patient data)

| Dataset | Ground truth |
|---|---|
| `synthetic-ct-phantom/` (5 slices) | distance 50.0 mm, angle 90.0°, HU 76 / −1024 |
| `synthetic-ct-oblique/` | anisotropic 0.5×1.0 mm, 45° IOP, distance 40.0 mm |
| `synthetic-roi-phantom/` | block 100 HU (4096 px), disk 50 HU (1257 px), background −1024 HU |
| `synthetic-isolation/` | same name `Ahmed^Mohamed`, Patient IDs VIARA-ISO-001 / VIARA-ISO-002, markers HU 76 vs 200 |
| `synthetic-volume-phantom/` (24 slices) | 10 mm sphere HU 100 at (0,0,0), 4169 voxels |
| `synthetic-volume-bad-geometry/` | 5 defective series — each must be refused with its expected code |
| `synthetic-volume-shifted/` | sphere shifted (+5.0, −2.0, +3.0) mm, same study, series 2 |
| `synthetic-large-series/` (200 slices) | z −100…+99 mm |
| `synthetic-comparison/` | same PatientID VIARA-CMP-001, shared FoR UID, dates 20260115 / 20251201 |

Tolerances were declared BEFORE testing in
`artifacts/validation/milestone-{c,d,e,f}-tolerances.md` (distance ±0.5 mm
or ±1%; angle ±0.5°; pixel values exact for uncompressed data; ROI means
exact ±0 HU; threshold 4169 voxels ±1%; cache budget 512 MB; prefetch max
2; headless first-image budget 10 s).

---

## 4. Known limitations (honest — not defects of the declared behaviour)

1. **No real-browser render observed.** Everything end-to-end was verified
   in headless Chromium with software rendering. The user's GPU-machine
   checklist (C0–C12 + D/E/F/G) is pending.
2. **No live PACS, no live VIARA gateway.** DICOMweb was exercised only
   against the local mock server. Token issuance, renewal, scope
   enforcement, error shapes, and the `pacs_viewer_token` cookie
   discrepancy are all unverified live. The gateway is the authority;
   the viewer's client-side expiry check is a launch-time fast-fail only.
3. **No running deployment.** Dockerfile never built, stack never up, no
   study loaded through it, no `nginx -t`, no Dockerfile lint, Orthanc
   DICOMweb plugin unverified, gateway path + CORS unverified, CSP
   enforcement unobserved.
4. **No performance claim at scale.** 512 MB cache budget verified only at
   ~1.6 MB scale (200 slices × 8 KB). 1,000–5,000-image series never run.
   No minimum/recommended hardware tiers. No real-GPU performance.
5. **LRU accounting lag — FIXED in Milestone H1.** The image first shown
   by an import used to be uncounted until the first frame change; the
   first image is now counted at import (the F-check reads 2 images after
   the 200-slice import). Memory at scale is still NOT_VERIFIED — no
   memory claim at scale follows from this fix alone.
6. **Memory return-to-baseline after study close is NOT_VERIFIED** (no
   browser memory measurement was ever observed).
7. **WebGL-gate state in a truly WebGL-less browser is implemented but
   never observed firing** (SwiftShader exposed WebGL2 in this VM).
8. **3D drag-rotate not exercised headlessly** (preset selector verified
   present only). MPR/3D on a real clinical series not tested.
9. **Registration is rigid only, first-3-landmark orthonormal-basis fit**
   (NOT Kabsch/SVD least-squares). For noisy/over-determined data the
   basis honours the first three landmarks exactly and the residual is
   carried by the remaining pairs (visible in RMS). No automatic /
   intensity-based registration. Fusion is nearest-neighbour on one axial
   slice, fixed WW 400 / WL 40 — a visual aid, not a diagnostic fusion.
10. **DICOM SEG export not built** (deliberate — no validated writer;
    never faked). JSON is the export. No STOW-RS, print, SR export.
11. **Segment overlay on stack viewports only** (axial slice = current
    frame); no overlay on MPR planes. Brush paints on the axial plane of
    the active slice only. No measurements on MPR planes.
12. **Pixel-level linked-window VOI equality on the prior viewport was
    NOT verified headlessly** (unit-tested + smoke-tested only). The
    negative sync case (same patient, different FoR) is unit-tested only.
13. **Security findings — FIXED in Milestone H1 (except G3-10, by
    design):** G3-3 out-of-scope refusal now audited + banner (dedup by
    study UID); G3-4 per-request launch-token expiry re-check +
    401→token-expired; G3-5 dead `launch.baseUrl` removed; G3-6
    `resolveDicomWebToken` consolidated (DicomWebSettings delegates to
    it); G3-7 narrow audit redaction (`redactAuditDetail`, best-effort —
    see the user note below); G3-8 out-of-scope studies refused at import
    in launched mode; G3-10 settings token survives close-study until tab
    close (by design, unchanged). **User note (G3-7 standing rule): do
    not paste credentials into annotations — audit detail is redacted
    best-effort only, not guaranteed.**
14. **Build transient — REPRODUCED in H1, mechanism identified**
    (Milestone D origin): the bundler emits @oozcitak/dom lazy-module
    wrappers eagerly in ~1 of 5 builds; the bad build
    (md5 `9d3527d14c67ee8cdaf4a7392f7b6965`) crashed on mount with the
    exact `Object.defineProperty called on non-object` error. The deeper
    "why emission varies" is not fully established. **Standing rule:
    always mount-check the exact dist before shipping; never ship an
    unchecked rebuild.** Recommended follow-up: build-determinism fix
    (emission pinning / @oozcitak/dom dedupe / post-build mount gate in
    packaging).
15. **The refit on element resize resets zoom/pan** (image re-fits the new
    pane) but preserves rotate/flip.
16. **Original volume phantom carries no FrameOfReferenceUID** (kept
    as-is by coordinator decision — regenerating would invalidate the
    47/47 geometry ground truth). The FoR-match path is exercised in
    unit tests; the NOT-matched path is headless-verified.
17. **Desktop application exists; installers partial (2026-12-01 remediation):** Electron shell in `apps/desktop/` with a Linux AppImage (128.6 MB, smoke-tested) and tested upgrade/rollback procedures (`docs/delivery/upgrade-rollback.md`); auto-update stub removed, updates are manual. **Windows NSIS installer NOT produced** (needs Wine/Windows machine); macOS installer not attempted. Gate 7 is NOT_VERIFIED on that basis alone.
18. **No diagnostic / regulatory claim of any kind.** See §6.
19. **Independent audit + remediation (2026-12-01):** an independent auditor found 75 findings (0 CRITICAL, 17 HIGH) and 17 blocking root causes B-01..B-17; release was NOT approved. Remediation fixed 16 of 17 (B-16 Windows NSIS remains open, environment-blocked) plus the non-blocking findings; final dist `index-AXnfkXbO.js` (md5 `2d76ee1c…`), Vitest **529/529**, all headless gates green (modes 25/25, C 33/33, D 19/19, E 34/34, F 37/37, import-integrity 16/16, flip-rotate 35/35, cache-eviction 7/7, phase-2 33/33). Behaviour changes to know: later imports merge and do NOT yank the viewport; unknown transfer syntax now errors explicitly instead of a silent black viewport; debug handles (`window.__viara*`) appear only with `?debug=`; multiframe files warn that only frame 1 is shown; token renewal is wired (8-min loop). Full record: `artifacts/validation/remediation-evidence-note.md`. **Release is still NOT approved — an independent re-audit is required.**
20. **Desktop follow-up (2026-12-01):** the second independent re-audit's three desktop-only findings are fixed and verified. READ-01 — Linux AppImage re-packed from the new final dist `index-DhlDSfUH.js` (md5 `17cf1578d34a7bb1f1c5ef0ba71bbfa7`); new AppImage 128,647,333 bytes, md5 `62caadf71e0d6744887bfc50b6f11724`; embedded bundle verified by extraction (md5 match + full viewer-dist identical); upgrade/rollback re-executed PASS (0.1.0 → 0.1.1 → 0.1.0, preferences preserved). ADV-01 — same Series UID with different Modalities now shows a visible warning naming both modalities (warn only); 4 new unit tests, Vitest **533/533**. ADV-02 — deployment CSP override is now an explicit single-file include; stray-file injection verified unable to replace the declared connect-src; entrypoint tests **32/32**. Desktop checks on the repacked AppImage: IPC 13/13, mount PASS, smoke PASS. Full record: `artifacts/validation/desktop-followup-evidence-note.md`. **Release is still NOT approved** — B-16 Windows installer still open, a third desktop-only independent check is still required, Gate 7 NOT_VERIFIED, Gate 8 FAIL.

---

## 5. Open questions (architecture §10) — current status

| # | Question (from `17-system-architecture.md` §10) | Status (2026-12-01) |
|---|---|---|
| 1 | Exact launch-contract shape with the VIARA backend (parameter names, token endpoint, token lifetime, renewal path) | **RESOLVED** — documented from the real VIARA code in `docs/reverse-engineering/18-viara-launch-contract.md` (23-row table); viewer adjusted to match (600 s, multi-study scope, JWT `exp` read, renewal API). One open item: the httpOnly `pacs_viewer_token` cookie discrepancy needs live confirmation. |
| 2 | DICOMweb gateway capabilities in the VIARA backend: which QIDO/WADO operations, which transfer syntaxes, what happens for unsupported syntaxes | **PARTIALLY RESOLVED** — QIDO/WADO paths and scope enforcement documented from code (doc 18). Transfer-syntax support by the gateway is NOT_VERIFIED (Phase 1 transfer-syntax table was INFERRED and needs re-verification); unsupported-syntax behaviour never observed live. |
| 3 | Which public/synthetic DICOM datasets will be the ground-truth corpus (pydicom test data, 3D Slicer sample data, TCIA — licences per dataset) | **RESOLVED for synthetic phantoms** — 9 in-repo synthetic datasets with generators + validators + ground truth. **Still open for real data** — no public clinical dataset was ever adopted or licence-checked; real-data validation has not happened. |
| 4 | Rendering-engine final selection (ADR-001) — Cornerstone3D leading candidate, not a decision | **RESOLVED** — Cornerstone3D 5.24.0 adopted and built on (ADR-001); OHIF is REFERENCE_ONLY. |
| 5 | Performance budgets for minimum/recommended hardware (cannot be set from this VM — no GPU, no Docker, ~1 GB free RAM at Phase 0 check) | **PARTIALLY RESOLVED** — per-milestone budgets declared (512 MB cache, prefetch max 2, 10 s headless first-image budget). Minimum/recommended hardware tiers still NOT set; no benchmarks at 1,000–5,000 images. |
| 6 | Whether the viewer will be served same-origin with VIARA or on its own origin (affects CSP, cookies, postMessage) | **UNRESOLVED** — ADR-003 still PROPOSED. The deployment package serves the viewer on its own origin (loopback 8080) with CSP `frame-ancestors 'self'`; no VIARA embedding decision has been taken; gateway CORS for a cross-origin viewer is unverified. |

---

## 6. What the next team / user must do before ANY clinical or production use

This viewer is an **ENGINEERING_PROTOTYPE**. Nothing in this handover
authorises clinical or diagnostic use. Before any clinical or production
use, all of the following are required (not optional, not deferrable):

1. **User GPU-machine verification** — run checklist C0–C12 + D/E/F/G
   with the current ZIP and report the filled table (TODO in §7).
2. **Docker-host deployment trial** — build the Dockerfile, bring the
   stack up, load the synthetic datasets into test Orthanc, confirm the
   Orthanc DICOMweb plugin answers, run `nginx -t`, confirm CSP headers
   are actually served. Record the results; do not rely on the package
   until then.
3. **Live VIARA gateway verification** — token issuance
   (`POST /api/pacs/viewer-session`), renewal (`viewer-renew`), scope
   enforcement (403 out-of-scope, empty-browse), error shapes, the exact
   DICOMweb root path, CORS behaviour, and the `pacs_viewer_token`
   cookie discrepancy — against the real backend, on staging first.
4. **Live PACS verification** — QIDO/WADO against a real Orthanc/PACS
   with real (de-identified) clinical series, including multi-slice
   512×512 series, compressed transfer syntaxes, and the unsupported-
   syntax error path.
5. **Performance and memory validation at scale** — 1,000–5,000-image
   series, peak RAM/GPU, memory return-to-baseline after study close,
   long-session stability. (The LRU accounting lag is fixed in H1 — see
   §4 item 5 — but that alone is not a memory claim at scale.)
6. **Security follow-ups** — G3-3…G3-8 are fixed in H1 and G3-10 stands
   by design (see §4 item 13); remaining: dynamic / penetration testing;
   transitive-dependency audit (276 lockfile entries were listed, not
   audited). Remember the G3-7 standing rule: do not paste credentials
   into annotations — audit redaction is best-effort only.
7. **Gate 7 closure** — decide whether a desktop installer is in scope;
   if so, build it and test install/upgrade/rollback. Set
   minimum/recommended hardware tiers from measured benchmarks.
8. **Gate 8 (diagnostic use) — the long road, outside this engineering
   track:** establish a formal intended use; assess applicable regulatory
   requirements (IEC 62304, ISO 14971, IEC 62366-1, target-market medical
   device regulations); build a risk-management file; complete clinical
   validation on real data with independent, qualified clinical review;
   complete usability validation; obtain regulatory authorization in each
   intended market; operate under a quality-management system. **No
   automated test suite and no AI agent can pass this gate.**
9. **Evidence conflicts — RESOLVED in Milestone H:** `volume-validation.txt`
   was regenerated in H2 (now "36 PASS, 0 FAIL") and the registration RMS
   tolerance wording was aligned to ≤ 0.5 mm in both documents (observed
   RMS 0.33 mm). See the evidence register §5 items 1 and 3.
10. **Do not use viara.net as a CTA or reference** — it is a parked
    GoDaddy domain for sale, not VIARA's site (established 2026-11-25).
    The viewer's end cards / contact surface use the phone number
    01111927272 where applicable (promo context, not viewer code).

**If any of items 1–6 above fails or is skipped, the affected capability
must be treated as NOT_VERIFIED and must not be relied on.** Any
unresolved critical patient-identity, orientation, geometry,
measurement, or security defect blocks the affected release (Master
Prompt §29).

---

## 7. Handover checklist for the coordinator (TODOs)

- [x] **H2 numbers — DONE (2026-12-01):** full regression re-run
  (§3.1); volume-validation 25-vs-36 conflict resolved by regenerating
  `volume-validation.txt`; RMS wording aligned to ≤ 0.5 mm.
- [x] **v5 ZIP — DONE (2026-12-01):** verification ZIP v5 packaged and uploaded (exact H2-verified dist + datasets + updated checklist + handover doc), link + expiry recorded in §2.2 and in `artifacts/validation/browser-verification-results.md`.
- [ ] **TODO-GPU-RESULTS:** collect the user's filled checklist
  (C0–C12 + D/E/F/G) and record the verdicts.
- [x] **Final decision — DONE (2026-12-01):** **ENGINEERING_PROTOTYPE /
  NOT_READY** per Master Prompt §30 (never DIAGNOSTIC_USE_AUTHORIZED).
  Drafts promoted: `docs/validation/evidence-register-DRAFT.md` →
  `docs/validation/evidence-register.md`; this file →
  `docs/delivery/handover.md`. Both DRAFT files deleted to avoid drift.
- [ ] Update `PROJECT_EXECUTION_STATE.md` with the Milestone H outcome
  and the next executable task (H3/H4 workstream updates it in this
  milestone; the coordinator confirms on packaging).

---

## 8. Where things live (quick map)

| What | Path |
|---|---|
| Viewer source | `apps/viewer/` (React 18 + TS + Vite + Cornerstone3D 5.24.0) |
| Synthetic datasets + generators + validators | `datasets/` (9 dataset folders, `ground-truth.json`, `README.md`) |
| Headless checks + mock DICOMweb server | `tests/headless/milestone-{c,d,e,f}-check.mjs` (+ `*-probe.mjs`), `tests/mock-dicomweb-server.mjs` |
| Evidence notes + screenshots + ZIPs | `artifacts/validation/` |
| Evidence register (FINAL) | `docs/validation/evidence-register.md` |
| Handover (FINAL) | `docs/delivery/handover.md` (this file) |
| Architecture + ADRs | `docs/reverse-engineering/17-system-architecture.md`, `docs/architecture/adr/ADR-001…004` |
| Launch contract (from real VIARA code) | `docs/reverse-engineering/18-viara-launch-contract.md` |
| Deployment package | `deployment/` (Dockerfile, docker-compose.yml, nginx/, scripts/, README.md) |
| Master Prompt (gates, phases, milestones) | `VIARA_IMAGING_WORKSTATION.md` (§29 gates, §30 final decisions) |
| Execution state | `PROJECT_EXECUTION_STATE.md` |
| VIARA reference (read-only — never run/build/import) | `references/VIARA-RCMS/` |

---

---

## 9. Three-mode phase (COMPLETE 2026-12-01 — was queued at handover time)

The user asked for the viewer in three modes, and the phase was
completed after Milestone H (H5 packaging first), per the user's
instruction to continue without re-asking for approval. Full
evidence: `artifacts/validation/modes-evidence-note.md`.

- **VIARA Web Viewer** — fast browser viewer (`web` mode, the
  current app formalised; entry timing + EntryState added).
- **VIARA Desktop Workstation** — advanced app for radiologists
  (**Electron 45**; Tauri cannot build in this VM — see
  `docs/delivery/desktop-framework-decision.md`). Shell in
  `apps/desktop/`; smoke + mount + Linux re-pack PASS on the
  final dist. **Windows NSIS installer NOT produced** (missing
  Wine) — Gate 7 remains NOT_VERIFIED.
- **VIARA Patient Viewer** — simplified viewer for patients and
  referring doctors (`patient` mode, read-only, bilingual,
  single-study scope, **no persistence** — verified at runtime).

Shared core (Cornerstone engine, geometry, DICOMweb client) stays
one codebase; the modes differ in shell, features, and permissions
— not in duplicated engines. Mode matrix:
`docs/delivery/modes.md`; enforcement in code via `guardAction`
(not just hidden buttons). Final numbers: Vitest **456/456**
(22 files), `tsc -b` clean, headless C 31/31, D 19/19, E 34/34,
F 37/37, **modes-check 25/25** (incl. real HU-76 marker pixels
in a patient launch). Final dist bundle `index-DsypEMLi.js`,
md5 `2b25a8e5181ac78b2b3aa70988f3bc05`. **ZIP v5 (above) is
pre-modes** — a new verification ZIP (v6) is needed when the
user tests on his GPU machine. Status remains
ENGINEERING_PROTOTYPE, NOT_READY for clinical use.

---

## 10. Design refresh (COMPLETE 2026-12-01 — visual polish only, after the third desktop-only check)

Professional redesign of all three modes with distinctive hand-written
inline SVG icons (new shared `components/Icon.tsx`, 50 icons — 49
distinct glyphs, `star`/`starFilled` share one path — no
library/CDN/webfont/emoji). Toolbar: icon-only tools with aria-labels,
labelled groups, 3 rows at 1400x900. Header, panels (measurements,
segmentation, registration, export, MPR, audit log), and Patient
Viewer (bilingual labels kept) all iconised. One consistent dark
palette via CSS variables; focus-visible states throughout.

Visual only: no behaviour, geometry, measurement, DICOM, launch/auth,
cache, export, permission, or guard logic changed; `vite.config.ts`
untouched; all harness selectors and button accessible names
preserved. New final dist `index-DpX6Fojy.js`
(md5 `81e952c233c0cc0323137fa7de9a6034`), mount gate PASS.
Vitest 533/533; headless modes 25/25, C 33/33, D 19/19, E 34/34,
F 37/37, flip-rotate 35/35, import-integrity 16/16, remediation
26/26, phase-2 33/33, cache-eviction 7/7. Screenshots:
`artifacts/validation/final-look-{web,desktop,patient}.png`.
Evidence: `artifacts/validation/design-refresh-evidence-note.md`.

Consequences: the web viewer code changed, so the re-audit's "no
further re-audit unless it changes" condition now applies — a focused
re-verification of this dist is recommended. ZIP v7 (pre-redesign) is
superseded; the Linux desktop AppImage still bundles the pre-redesign
dist and must be re-packed. Release remains NOT APPROVED (B-16 open;
Gate 7 NOT_VERIFIED; Gate 8 FAIL).

---

*End of handover (FINAL, 2026-12-01). This document describes an
engineering prototype. It makes no diagnostic or regulatory claim.*
