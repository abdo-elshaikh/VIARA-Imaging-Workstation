# syntax=docker/dockerfile:1
# ---------------------------------------------------------------------------
# VIARA Imaging Workstation — viewer image (Milestone G2)
#
# Multi-stage build for the standalone viewer SPA (React 18 + TS + Vite).
#
#   Stage 1 "build" : Node 24 — runs the real production build
#                       (`npm run build` = `tsc -b && vite build`) and
#                       produces apps/viewer/dist/.
#   Stage 2 "serve" : nginx:1.27-alpine — serves dist/ as static files
#                       over HTTP (port 8080). No application code runs
#                       server-side; the viewer talks DICOMweb directly
#                       from the browser to a gateway/PACS.
#
# BUILD CONTEXT MUST BE THE PROJECT ROOT:
#   docker build -f deployment/Dockerfile .
#   (from ~/workspace/VIARA-Imaging-Workstation/)
# The build stage copies ONLY the files the build needs (package manifests,
# index.html, tsconfig, vite.config.ts, public/, src/) — node_modules/ and
# dist/ from the host are never copied, so no .dockerignore is required
# for correctness. The context is still sent to the daemon in full
# (including the 161 MB references/VIARA-RCMS clone), so a first build
# from a clean checkout is faster; see deployment/README.md.
#
# SECURITY — no secrets in this image:
# - No credentials, tokens, or .env files are copied or baked in.
# - Runtime configuration (DICOMweb base URL, launch-origin allow-list)
#   arrives via environment variables at container START and is rendered
#   into /usr/share/nginx/html/config.json by
#   /docker-entrypoint.d/40-viara-config.sh (see deployment/nginx/).
#   The baked-in dist/config.json is only the empty default.
# - The image runs as the unprivileged `nginx` user and listens on 8080
#   (no root, no privileged port). TLS is NOT terminated here; see
#   deployment/nginx/nginx.conf for the commented-out 443 block and
#   deployment/README.md § TLS.
#
# NOT VALIDATED HERE (no Docker / no GPU in this VM):
# - This Dockerfile has never been built in this VM. It was reviewed
#   statically only (see artifacts/validation/milestone-g2-deployment-validation.md).
#   Build it on a Docker-capable host before relying on it.
# ---------------------------------------------------------------------------

# ---- Stage 1: build --------------------------------------------------------
FROM node:24-alpine AS build

WORKDIR /apps/viewer

# Install dependencies first (layer cache): the real manifests of the
# viewer app. `npm ci` fails loudly if package.json and package-lock.json
# disagree — that is intentional.
COPY apps/viewer/package.json apps/viewer/package-lock.json ./
RUN npm ci --no-audit --no-fund

# Then the real build inputs. The events@3.3.0 polyfill + Vite alias that
# fixed the 2026-12-01 startup crash live in package.json + vite.config.ts
# below — do NOT remove them; the build will still succeed without them
# and the app will crash in the browser ("Class extends value undefined").
COPY apps/viewer/index.html apps/viewer/tsconfig.json apps/viewer/vite.config.ts ./
COPY apps/viewer/public ./public
COPY apps/viewer/src ./src
COPY apps/viewer/tests ./tests
COPY scripts /scripts

# Real production build: tsc -b && vite build -> dist/
# (relative base './', so the app also works served from a subpath).
RUN npm run build \
    && test -f dist/index.html \
    && test -f dist/config.json \
    && ls -la dist dist/assets

# ---- Stage 2: serve --------------------------------------------------------
FROM nginx:1.27-alpine

# Static nginx config (HTTP on 8080) + security-headers snippet + the
# runtime-config template rendered at container start.
COPY deployment/nginx/nginx.conf /etc/nginx/nginx.conf
COPY deployment/nginx/security-headers.conf /etc/nginx/security-headers.conf
COPY deployment/nginx/config.json.template /etc/nginx/config.json.template
# Runs automatically via the official image's /docker-entrypoint.d/
# mechanism, before nginx starts. Renders config.json from env vars.
COPY deployment/nginx/40-viara-config.sh /docker-entrypoint.d/40-viara-config.sh

# The built SPA. dist/config.json (empty default) is overwritten at
# container start by 40-viara-config.sh when env vars are set.
COPY --from=build /apps/viewer/dist /usr/share/nginx/html

# The entrypoint script runs as the nginx user (see USER below), so the
# html dir must be writable by it; the template only needs to be readable.
# ADV-02: ship the CSP override file with its loopback default so the
# image is self-consistent even if the entrypoint is bypassed — a
# missing non-wildcard include is an nginx error, so the file must
# exist. The entrypoint rewrites it at every container start (env
# value when set, loopback default otherwise); it is owned by nginx
# so the entrypoint (running as nginx) can rewrite it.
RUN chmod +x /docker-entrypoint.d/40-viara-config.sh \
    && chown -R nginx:nginx /usr/share/nginx/html /var/cache/nginx /var/log/nginx \
    && chmod 644 /etc/nginx/config.json.template \
    && mkdir -p /tmp/viara-csp \
    && printf "set \$viara_csp_connect_src 'http://127.0.0.1:8043 http://127.0.0.1:8042 http://127.0.0.1:3000';\n" > /tmp/viara-csp/connect-src.conf \
    && chown -R nginx:nginx /tmp/viara-csp \
    && rm -f /etc/nginx/conf.d/default.conf

USER nginx

EXPOSE 8080

# nginx:alpine ships busybox wget; the app is static, so a plain GET on /
# is a sufficient liveness signal.
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
    CMD wget -q -O /dev/null http://127.0.0.1:8080/ || exit 1

# Default command is the image's own entrypoint + `nginx -g 'daemon off;'`.
# No CMD override here.
