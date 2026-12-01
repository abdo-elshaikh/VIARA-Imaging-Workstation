#!/bin/sh
# ---------------------------------------------------------------------------
# 40-viara-config.sh — runtime config for the viewer SPA.
#
# Runs automatically from /docker-entrypoint.d/ (official nginx image)
# before nginx starts, as the nginx user. Renders
# /usr/share/nginx/html/config.json from environment variables so the
# viewer can be pointed at a different DICOMweb gateway WITHOUT rebuilding
# the image:
#
#   VIEWER_DICOMWEB_BASE_URL        e.g. http://127.0.0.1:8043
#                                   (mock gateway) or
#                                   http://127.0.0.1:8042/dicom-web
#                                   (test Orthanc DICOMweb root) or
#                                   https://viara.example.org/api/dicomweb
#                                   (VIARA backend gateway).
#                                   Empty = not configured; the viewer
#                                   falls back to its in-app DICOMweb
#                                   settings / the launch `baseUrl` param.
#   VIEWER_LAUNCH_ORIGIN_ALLOW_LIST comma-separated origins allowed to
#                                   embed/launch the viewer, e.g.
#                                   "https://viara.example.org,https://ris.example.org".
#                                   Empty = none declared. NOTE: this is a
#                                   deployment declaration for the embedding
#                                   host. The viewer has NO postMessage
#                                   embedding in Milestone G2 and does not
#                                   enforce this list itself; the nginx
#                                   frame-ancestors CSP directive (see
#                                   security-headers.conf) is the framing
#                                   control, and it must be edited to match
#                                   when embedding cross-origin.
#   VIEWER_MODE                     default viewer mode for this
#                                   deployment: web | desktop | patient.
#                                   Empty = web. Any other value is
#                                   replaced with web (the viewer's own
#                                   loader drops invalid values too).
#                                   A launch URL ?mode= still beats this.
#
# Pure POSIX sh + sed only — no envsubst, no python, no extra packages
# (the stock nginx:alpine image must not be assumed to contain them).
# If the template is missing the script exits silently and the baked-in
# dist/config.json (empty default) is served instead.
# ---------------------------------------------------------------------------
set -eu

CONFIG_TEMPLATE="/home/hatch/workspace/VIARA-Imaging-Workstation/docs/validation/independent-audit/deploy-scratch/template.json"
CONFIG_TARGET="/home/hatch/workspace/VIARA-Imaging-Workstation/docs/validation/independent-audit/deploy-scratch/out.json"

[ -f "$CONFIG_TEMPLATE" ] || exit 0

BASE_URL="${VIEWER_DICOMWEB_BASE_URL:-}"
ALLOW_LIST="${VIEWER_LAUNCH_ORIGIN_ALLOW_LIST:-}"
# Three-mode phase: default viewer mode; validated here so a bad env
# value can never render an invalid config.json (viewer drops invalid
# values too — defence in depth).
MODE="$(printf '%s' "${VIEWER_MODE:-web}" | tr '[:upper:]' '[:lower:]' | sed -e 's/^ *//;s/ *$//')"
case "$MODE" in
  web|desktop|patient) ;;
  *) MODE="web" ;;
esac

# Escape a value for use as a sed replacement (delimiter '|'):
# backslash, ampersand (sed "whole match"), and the delimiter itself.
sed_escape() {
    printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/&/\\&/g' -e 's/|/\\|/g'
}

# Build a JSON array body from a comma-separated origin list, e.g.
#   "https://a.example.org, https://b.example.org"
# becomes: "https://a.example.org", "https://b.example.org"
# Each origin is JSON-escaped (backslash, double-quote). Empty input
# produces an empty array body (the template then yields []).
json_array=""
if [ -n "$ALLOW_LIST" ]; then
    old_ifs="$IFS"
    IFS=","
    # shellcheck disable=SC2086: word-splitting on IFS is intended here.
    for origin in $ALLOW_LIST; do
        # Trim surrounding whitespace.
        origin="$(printf '%s' "$origin" | sed -e 's/^ *//;s/ *$//')"
        [ -n "$origin" ] || continue
        origin_escaped="$(printf '%s' "$origin" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g')"
        if [ -n "$json_array" ]; then
            json_array="$json_array, "
        fi
        json_array="$json_array\"$origin_escaped\""
    done
    IFS="$old_ifs"
fi

BASE_URL_ESCAPED="$(sed_escape "$BASE_URL")"
ALLOW_JSON_ESCAPED="$(sed_escape "$json_array")"
MODE_ESCAPED="$(sed_escape "$MODE")"

sed -e "s|__VIEWER_DICOMWEB_BASE_URL__|$BASE_URL_ESCAPED|g" \
    -e "s|__VIEWER_LAUNCH_ORIGIN_ALLOW_LIST_JSON__|$ALLOW_JSON_ESCAPED|g" \
    -e "s|__VIEWER_MODE__|$MODE_ESCAPED|g" \
    "$CONFIG_TEMPLATE" > "$CONFIG_TARGET"

chmod 644 "$CONFIG_TARGET"
