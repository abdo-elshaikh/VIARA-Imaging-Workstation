# VIARA Imaging Workstation — Deployment (Milestone G2)

TEST deployment package for the standalone viewer SPA. Everything here is
for a **loopback-bound test host** (a developer machine or a test VM with
Docker). It is not a production deployment: no TLS, no real auth in front
of the viewer, and a test-only Orthanc password.

**What is NOT validated here:** this package was built and checked
statically only (YAML parsing, shell syntax, entrypoint behaviour, image
tags on Docker Hub, `npm run build` in this VM). There is **no Docker in
this VM**, so the Dockerfile has never been built, the compose stack has
never been brought up, and no study has ever been loaded through it.
See [§ What is NOT validated](#what-is-not-validated) and
`artifacts/validation/milestone-g2-deployment-validation.md`.

## Contents

| File | What it is |
|---|---|
| `Dockerfile` | Multi-stage viewer image: Node 24 build (`npm run build` → `dist/`) + nginx:1.27-alpine serve on 8080 as the unprivileged `nginx` user. No secrets in the image. |
| `docker-compose.yml` | Test stack: `viewer` + `orthanc` (test PACS) + `mock-gateway` (profile `mock`). |
| `.env.example` | Test-only environment values. Copy to `.env` and edit. |
| `nginx/nginx.conf` | Static serving, SPA fallback, cache rules, commented-out TLS 443 block. CSP `connect-src` origins are set here (loopback defaults) and overridden from the environment — see the SEC-06 note in the file. Syntax-checked with `nginx -t` on 2026-12-01 (nginx 1.24 in this VM; the image ships 1.27-alpine). |
| `nginx/security-headers.conf` | Security headers incl. the CSP. Read the comments before changing it: `worker-src blob:` and `script-src 'wasm-unsafe-eval'` are load-bearing for Cornerstone. The CSP `connect-src` reads the `$viara_csp_connect_src` variable — do NOT hardcode origins here. |
| `nginx/config.json.template` | Runtime-config template rendered at container start. |
| `nginx/40-viara-config.sh` | Entrypoint script (runs via the official image's `/docker-entrypoint.d/`): renders `config.json` from env vars. Pure POSIX sh + sed. |
| `scripts/load-synthetic-datasets.sh` | Uploads the synthetic `.dcm` files into the test Orthanc via its REST API. |

## Prerequisites (deployment host)

- Docker Engine + Docker Compose v2 (the `docker compose` plugin).
- Ports free on host loopback: 8080 (viewer), 4242 (Orthanc DICOM),
  8042 (Orthanc REST), 8043 (mock gateway, only with `--profile mock`).
- Outbound network for the first build/pull (npm registry for `npm ci`,
  Docker Hub for `node:24-alpine`, `nginx:1.27-alpine`,
  `orthancteam/orthanc:24.3.5-full`).
- `curl` on the host only if you use `load-synthetic-datasets.sh`.
- No GPU is needed to serve the viewer; the browser does the rendering.
- The viewer runs in the **user's browser**, not in a container. Its
  DICOMweb base URL must be reachable from the browser — that is why
  every gateway port below is published on host loopback. There is no
  server-side proxying in this package.

## Build & run

From the **project root** (`~/workspace/VIARA-Imaging-Workstation/`):

```sh
# 1. Test-only environment (required: compose refuses to start without
#    ORTHANC_PASSWORD — there is deliberately no default password).
cp deployment/.env.example deployment/.env
# Edit deployment/.env and set ORTHANC_PASSWORD to a test-only value.

# 2. Build the viewer image and start viewer + test Orthanc.
docker compose -f deployment/docker-compose.yml up --build -d

# 3. Check health.
docker compose -f deployment/docker-compose.yml ps
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/config.json

# 4. Open the viewer.
#    http://127.0.0.1:8080/
```

Stop / tear down:

```sh
docker compose -f deployment/docker-compose.yml down        # keep Orthanc data
docker compose -f deployment/docker-compose.yml down -v     # also delete test Orthanc data
```

Rebuild after viewer source changes:

```sh
docker compose -f deployment/docker-compose.yml up --build -d viewer
```

## Three ways to point the viewer at a DICOMweb endpoint

The viewer reads its DICOMweb base URL at runtime, in this priority:

1. **Launch URL `baseUrl` parameter** (VIARA mode) — see below.
2. **In-app DICOMweb settings panel** (stored in sessionStorage only).
3. **`config.json`** — prefilled from the `VIEWER_DICOMWEB_BASE_URL`
   environment variable at container start (rendered by
   `40-viara-config.sh`). A stored value (1/2) always wins over it.
   Verify what the container rendered with:
   `curl -s http://127.0.0.1:8080/config.json`

To change the endpoint without rebuilding, edit `.env` and recreate the
viewer container:

```sh
VIEWER_DICOMWEB_BASE_URL=http://127.0.0.1:8042/dicom-web docker compose -f deployment/docker-compose.yml up -d viewer
```

### Mode 1 — VIARA backend gateway (port 3000, the production path)

The viewer does **not** talk to Orthanc directly in VIARA mode. It talks
to the existing VIARA backend DICOMweb gateway (Node/Express, port 3000),
which in turn talks to Orthanc (8042) — see
`docs/reverse-engineering/17-system-architecture.md` §7.

VIARA launches the viewer with a URL carrying only a Study UID reference
plus a short-lived, study-scoped token in the **fragment** (never the
query string — fragments are not sent to the server):

```
http://127.0.0.1:8080/?StudyInstanceUIDs=<STUDY_UID>&baseUrl=<GATEWAY_DICOMWEB_ROOT>#viaraToken=<TOKEN>
```

- `StudyInstanceUIDs` — first value is the study; the token is valid for
  exactly that one study (`src/lib/launch.ts`).
- `baseUrl` — the VIARA gateway's DICOMweb root. **Confirm the exact
  path against the VIARA backend contract — it is NOT_VERIFIED here.**
  The OHIF integration in VIARA uses a backend DICOMweb path; the
  equivalent viewer value is expected to look like
  `http://127.0.0.1:3000/api/dicomweb`, but do not assume that path
  until it is read from the backend routes.
- `viaraToken` — study-scoped bearer token. The viewer strips the
  fragment from the address bar immediately and keeps the token in
  sessionStorage only (`viara.launch.token`). Never put the token in a
  query string, a log, or a bookmark.
- The gateway must send CORS headers if the viewer is served from a
  different origin than the gateway (the mock gateway already does;
  the VIARA gateway serves OHIF same-origin today, so confirm CORS
  when the viewer is cross-origin).
- The CSP `connect-src` defaults to the loopback test origins
  (`http://127.0.0.1:8043`, `:8042`, `:3000`). A real deployment
  MUST set `VIEWER_CSP_CONNECT_SRC_ORIGINS` to its gateway origin(s)
  (space-separated, e.g. `VIEWER_CSP_CONNECT_SRC_ORIGINS="https://viara.tailcdb840.ts.net"`):
  the entrypoint writes the value to the explicit file
  `/tmp/viara-csp/connect-src.conf` at container start and nginx
  picks it up (SEC-06). ADV-02 (2026-12-01): the include used to be
  the wildcard `/tmp/viara-csp-*.conf` — a stray file in /tmp
  demonstrably replaced the declared connect-src. Only the single
  named file `/tmp/viara-csp/connect-src.conf` is read now; never
  place other files in `/tmp/viara-csp/`. The entrypoint always
  writes the file (loopback default when the env var is empty), so
  a missing file fails loudly at nginx start instead of silently
  falling back. Without the env var, the browser blocks DICOMweb
  calls to the real gateway with a CSP error and studies fail to
  load. Verify after deploy with
  `curl -sI http://127.0.0.1:8080/ | grep -i content-security`
  — the `connect-src` in the header must list the real gateway origin.

### Mode 2 — Test Orthanc (direct DICOMweb)

1. Start the stack (Orthanc is a default service, no profile needed).
2. Load the synthetic datasets (see next section).
3. Point the viewer at the Orthanc DICOMweb root:

```sh
VIEWER_DICOMWEB_BASE_URL=http://127.0.0.1:8042/dicom-web docker compose -f deployment/docker-compose.yml up -d viewer
```

   Then open `http://127.0.0.1:8080/` and use the DICOMweb settings
   panel ("Test connection" runs a real QIDO-RS search). Orthanc
   requires basic auth for DICOMweb; enter the test username/password
   from `.env` in the panel's token field as appropriate for the test
   (the viewer sends it as a bearer token — for a real deployment the
   gateway must accept the token the viewer sends; do not invent a
   mapping here).
4. **First-run confirmation required:** the Orthanc DICOMweb plugin is
   enabled in compose via `ORTHANC__DICOMWEB__ENABLE=true`, but whether
   the plugin ships usable in `orthancteam/orthanc:24.3.5-full` was
   **not verified in this VM**. On the Docker host, confirm before
   relying on it:

```sh
curl -u "viara-test:<password>" http://127.0.0.1:8042/dicom-web/studies
```

   If that 404s, the plugin is not enabled/available in this image —
   check Orthanc's startup log for the DICOMweb plugin line and the
   Orthanc configuration reference, and use the mock gateway (Mode 3)
   meanwhile.

### Mode 3 — Mock DICOMweb gateway (no upload, no auth)

Fastest path to see the synthetic studies in the viewer:

```sh
docker compose -f deployment/docker-compose.yml --profile mock up --build -d
```

- The mock (`apps/viewer/tests/mock-dicomweb-server.mjs`, Node 24,
  port 8043) serves the synthetic datasets from `./datasets` over
  QIDO/WADO-RS with `Access-Control-Allow-Origin: *`. No upload, no
  auth (a `Bearer bad-token` header is answered 401 only as a test
  sentinel — it is not a credential).
- The viewer's default `VIEWER_DICOMWEB_BASE_URL` is already
  `http://127.0.0.1:8043`, so no env change is needed.
- The mock is test-only: synthetic data, no auth, no persistence.

## Loading the synthetic datasets (into test Orthanc)

```sh
ORTHANC_USERNAME=viara-test ORTHANC_PASSWORD='<test password>' \
  sh deployment/scripts/load-synthetic-datasets.sh
```

- POSTs every `datasets/synthetic-*/**/*.dcm` to Orthanc REST
  `/instances`. Safe to re-run (Orthanc deduplicates by SOP UID).
- Sets included: CT phantom (5 slices, 50.0 mm ground truth), oblique
  CT, ROI phantom (block 100 HU / disk 50 HU / background −1024 HU),
  isolation pair (same patient name, different Patient IDs),
  comparison current+prior, volume phantom, volume-shifted, large
  series (200 slices), bad-geometry (the viewer must refuse it).
- Verify: `curl -u "viara-test:<password>" http://127.0.0.1:8042/studies`
- The mock gateway (Mode 3) needs none of this — it reads the same
  files directly from the project tree.

## Configuration reference

| Variable | Default | What it does |
|---|---|---|
| `VIEWER_PORT` | `8080` | Host loopback port publishing the viewer. |
| `VIEWER_DICOMWEB_BASE_URL` | `http://127.0.0.1:8043` | DICOMweb base URL rendered into `config.json` at container start. |
| `VIEWER_LAUNCH_ORIGIN_ALLOW_LIST` | _(empty)_ | Comma-separated origins allowed to embed/launch the viewer, e.g. `https://viara.example.org,https://ris.example.org`. Rendered into `config.json`. **Deployment declaration only** — the viewer does not enforce it (no postMessage embedding in Milestone G2). Cross-origin embedding also needs `frame-ancestors` extended in `nginx/security-headers.conf`. |
| `ORTHANC_USERNAME` / `ORTHANC_PASSWORD` | `viara-test` / **required, no default** | Test Orthanc basic-auth credentials. Compose fails without the password. Test-only. |
| `ORTHANC_DICOM_PORT` / `ORTHANC_REST_PORT` | `4242` / `8042` | Host loopback ports for Orthanc DICOM / REST. |
| `ORTHANC_AET` | `VIARA-TEST` | Orthanc DICOM Application Entity Title. |
| `MOCK_DICOMWEB_PORT` | `8043` | Host loopback port for the mock gateway (`--profile mock`). |

## TLS / HTTPS

- This package serves **plain HTTP on 8080** (test deployment).
- To serve over TLS directly: uncomment the 443 block in
  `nginx/nginx.conf`, mount real certificates **read-only**
  (e.g. Let's Encrypt `fullchain.pem` / `privkey.pem` under
  `/etc/nginx/certs/`), never copy them into the image, and run
  `nginx -t` after editing. Enable `Strict-Transport-Security` only
  inside the TLS block.
- In production the usual shape is TLS termination at a reverse proxy
  in front of this container (the VIARA deployment already terminates
  TLS for its frontend/OHIF); then this container stays HTTP on
  loopback behind it.
- The CSP `connect-src` must list the real gateway origin over
  `https://` when TLS is on; set it with
  `VIEWER_CSP_CONNECT_SRC_ORIGINS` (see above) — the loopback
  `http://` defaults in `nginx.conf` are test-only.

## Security notes

- No secrets are baked into the viewer image (no `.env`, no tokens,
  no certificates). Runtime config arrives via env vars at start.
- All published ports are loopback-bound (`127.0.0.1:`). Do not remove
  the bind without adding TLS + auth in front.
- The viewer image runs as the unprivileged `nginx` user.
- Hashed assets (`/assets/*`) are served `immutable` for a year;
  `index.html` is `no-cache` and `config.json` is `no-store`, so a
  redeploy or a config change is picked up immediately.
- The CSP deliberately allows `worker-src blob:` and
  `script-src 'wasm-unsafe-eval'` — Cornerstone spawns decode workers
  from Blob URLs and compiles WASM decoders; removing either breaks
  image decoding. See the comments in `security-headers.conf`.

## Upgrade / rollback (viewer container) — B-16

The viewer container is stateless: all state lives in the user's
browser (sessionStorage token, IndexedDB annotations) or in Orthanc.
Upgrading or rolling back the viewer therefore never touches patient
data — it only changes which bundle `index.html` serves. The whole
procedure is: **tag the running image first, then rebuild, then
verify the new bundle hash is served; rollback is retag + recreate.**

> **NOT_VERIFIED on a Docker host.** There is no Docker in this VM,
> so the commands below were NOT executed end-to-end here. What WAS
> tested in this VM: the entrypoint rendering (`40-viara-config.sh`)
> with hostile values (valid JSON, exact round-trip — see
> `docs/validation/independent-audit/REMEDIATION_EVIDENCE.md`), and
> the mount gate on the bundle that the image build would embed
> (`npm run build:verified` — mount + first-interaction smoke PASS).
> Run the "first-run checks" in
> `artifacts/validation/milestone-g2-deployment-validation.md` on the
> Docker host before relying on this procedure.

### Upgrade (to a new viewer source tree)

From the **project root** on the deployment host:

```sh
# 0. Record what is running now (bundle hash + image id) — the
#    rollback reference. The bundle hash is the ground truth: the
#    viewer is served from hashed assets, so a new hash means a new
#    bundle is actually live.
docker compose -f deployment/docker-compose.yml exec viewer \
  sh -c 'grep -o "assets/index-[A-Za-z0-9_-]*\.js" /usr/share/nginx/html/index.html'
docker inspect viara-viewer --format '{{.Image}}'

# 1. Tag the running image BEFORE rebuilding, so rollback is one command.
docker tag viara-viewer:test viara-viewer:previous

# 2. Rebuild the viewer image from the new source and recreate only
#    the viewer container (Orthanc keeps running; no data loss).
docker compose -f deployment/docker-compose.yml up --build -d viewer

# 3. Verify the new bundle is served (hash must differ from step 0,
#    and the page must answer 200). index.html is no-cache and
#    config.json is no-store, so no stale-bundle window is expected.
curl -s http://127.0.0.1:8080/ | grep -o 'assets/index-[A-Za-z0-9_-]*\.js'
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/config.json

# 4. Smoke-check in a browser: open http://127.0.0.1:8080/ — the
#    viewer must mount ("Viewer ready") and a study must load. If the
#    mount gate was run before packaging (npm run build:verified),
#    the bundle has already passed mount + first-interaction smoke
#    headlessly; the browser check is the GPU-machine confirmation.
```

### Rollback (to the previously running image)

```sh
# 1. Stop the new viewer and point the service back at the tagged image.
docker compose -f deployment/docker-compose.yml stop viewer
docker tag viara-viewer:previous viara-viewer:test

# 2. Recreate the viewer from the old image (no --build: the image
#    already exists locally).
docker compose -f deployment/docker-compose.yml up -d --no-build viewer

# 3. Verify the OLD bundle hash is served again (compare with step 0
#    of the upgrade) and the page answers 200.
curl -s http://127.0.0.1:8080/ | grep -o 'assets/index-[A-Za-z0-9_-]*\.js'
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/
```

### Desktop (AppImage) upgrade / rollback

See `docs/delivery/upgrade-rollback.md` §1 — the full desktop
procedure, tested in this VM (upgrade 0.1.0 → 0.1.1 → rollback to
0.1.0, preferences preserved; re-executed 2026-12-01 against the
repacked AppImage). Summary: the AppImage is a single
file (`apps/desktop/release/VIARA Desktop Workstation-0.1.0.AppImage`,
128,663,723 bytes, md5 `a5ed8f05fe18c2956f1dbba9869d73ad`, built
2026-12-01 (Wave 5 re-pack) from the mount-gated bundle
`index-D8krKyTt.js`, md5 `00ade9dd4d3db74df9cfba1d486a7b49` —
verified by extracting the AppImage and matching the embedded
bundle md5 + full viewer-dist); there is
no auto-updater (inert stub by design). Upgrade = replace the file
and relaunch; rollback = relaunch the kept previous file. User data
(preferences) lives in the OS user-data directory and survives both.
**Verified in this VM (2026-12-01):** the 0.1.0 AppImage runs
directly with `--appimage-extract-and-run` and `TMPDIR=~/tmp`
(`/tmp` is a 512 MB tmpfs — the ~290 MB extraction fails there;
on a normal machine it runs directly, no FUSE workarounds needed)
and passes the desktop smoke test (mounted, zero page errors, all
IPC abuse probes rejected). The Windows NSIS installer is REMAINING
(needs a Windows machine — see `upgrade-rollback.md` §2 for the
exact Wine blocker).

## What is NOT validated

- **Upgrade / rollback procedure (§ above):** the compose commands
  were not executed end-to-end — no Docker in this VM. The entrypoint
  rendering and the mount gate on the packaged bundle were tested;
  the Docker-host steps (tag, rebuild, recreate, curl verification)
  are NOT_VERIFIED until run on a Docker host.
- **No Docker in this VM:** the Dockerfile has never been built, the
  compose stack has never been brought up, and no study has been
  loaded through it. First-run checks on a Docker host are listed in
  `artifacts/validation/milestone-g2-deployment-validation.md`.
- **nginx config syntax:** `nginx -t` WAS run and passes (verified
  2026-12-01 twice: by the audit and by the Wave 4 re-run — nginx
  1.24.0 extracted from the Ubuntu package in this VM, since no nginx
  binary is installed here; VM-only adjustments were `user nginx;` →
  `user root;`, a mime.types stub, and stubs for the connect-src and
  security-headers includes). The Docker-host run (image
  nginx:1.27-alpine, `user nginx;`) is still NOT_VERIFIED.
- **Dockerfile lint:** no hadolint or equivalent in this VM; manual
  review against Dockerfile best practices only.
- **Orthanc DICOMweb plugin:** enabled by flag, but its presence and
  behaviour in `orthancteam/orthanc:24.3.5-full` are not verified here.
- **VIARA gateway path and CORS:** the exact DICOMweb root path on the
  VIARA backend (port 3000) and its CORS behaviour for a cross-origin
  viewer are NOT_VERIFIED; confirm against the backend routes.
- **No GPU in this VM:** rendering performance (especially MPR/3D) is
  not validated by this package; validate on the user's GPU machine.
- **No clinical/regulatory claim:** this is an engineering test
  deployment of an MVP viewer, not a diagnostic deployment.
