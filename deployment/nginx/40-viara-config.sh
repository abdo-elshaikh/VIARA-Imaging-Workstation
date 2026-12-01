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
#   VIEWER_CSP_CONNECT_SRC_ORIGINS  space-separated origins for the
#                                   CSP connect-src directive, e.g.
#                                   "https://viara.example.org".
#                                   Empty = keep the loopback test
#                                   defaults in nginx.conf. When set, the
#                                   entrypoint writes the value to the
#                                   explicit file
#                                   /tmp/viara-csp/connect-src.conf
#                                   (ADV-02: the include in nginx.conf
#                                   used to be the wildcard
#                                   /tmp/viara-csp-*.conf — a stray
#                                   file in /tmp demonstrably replaced
#                                   the declared connect-src. Never
#                                   use a wildcard here; only the
#                                   single named file is read).
#
# Pure POSIX sh + sed only — no envsubst, no python, no extra packages
# (the stock nginx:alpine image must not be assumed to contain them).
# If the template is missing the script exits silently and the baked-in
# dist/config.json (empty default) is served instead.
# ---------------------------------------------------------------------------
set -eu

CONFIG_TEMPLATE="/etc/nginx/config.json.template"
CONFIG_TARGET="/usr/share/nginx/html/config.json"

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

# Escape a value for use as a sed replacement (delimiter '|') in a
# JSON FRAGMENT (the allow-list array, whose structural double-quotes
# must survive): backslash, ampersand (sed "whole match"), and the
# delimiter itself. Control characters are stripped — they must never
# reach config.json. PERF-005/SEC-07: the ORIGINAL version also failed
# to escape double-quotes, which is safe here (fragment) but NOT for
# values substituted inside a JSON string literal — see
# json_string_escape below.
sed_escape() {
    printf '%s' "$1" | tr -d '\000-\037\177' | sed -e 's/\\/\\\\/g' -e 's/&/\\&/g' -e 's/|/\\|/g'
}

# Escape a value for embedding INSIDE a JSON string literal (one
# origin of the allow-list array): backslash -> \\, double-quote
# -> \". Control characters are stripped — they must never reach
# config.json (same rule as json_string_escape). This is the JSON
# layer ONLY: the assembled array still passes through sed_escape
# (the sed-replacement layer) as a whole, so the backslashes here
# must NOT be doubled again — json_string_escape (both layers) would
# be wrong here.
json_escape() {
    printf '%s' "$1" | tr -d '\000-\037\177' | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g'
}

# Escape a value substituted INSIDE a JSON string literal (base URL,
# mode). TWO layers, in this order — this is the PERF-005/SEC-07 fix:
#   1. JSON layer: backslash -> \\, double-quote -> \" (a bare " in
#      VIEWER_DICOMWEB_BASE_URL used to break out of the JSON string
#      in config.json: JSON injection via environment). Control
#      characters are stripped first — they must never reach JSON.
#   2. sed-replacement layer: the escaped text is then substituted
#      by the outer `sed s|...|...|g`, which itself collapses \\ to \
#      and \" to " — so the backslashes (and & and the | delimiter)
#      are doubled/escaped AGAIN here, or the outer sed would undo
#      layer 1. (The allow-list fragment needs only layer 2 — its
#      structural quotes must survive — so it keeps plain sed_escape;
#      each origin already got its JSON layer from origin_escaped.)
json_string_escape() {
    printf '%s' "$1" | tr -d '\000-\037\177' | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' | sed -e 's/\\/\\\\/g' -e 's/&/\\&/g' -e 's/|/\\|/g'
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
        # JSON-escape each origin (quotes + control characters, same
        # rule as the base URL — PERF-005 / SEC-07).
        origin_escaped="$(json_escape "$origin")"
        if [ -n "$json_array" ]; then
            json_array="$json_array, "
        fi
        json_array="$json_array\"$origin_escaped\""
    done
    IFS="$old_ifs"
fi

BASE_URL_ESCAPED="$(json_string_escape "$BASE_URL")"
ALLOW_JSON_ESCAPED="$(sed_escape "$json_array")"
MODE_ESCAPED="$(json_string_escape "$MODE")"

sed -e "s|__VIEWER_DICOMWEB_BASE_URL__|$BASE_URL_ESCAPED|g" \
    -e "s|__VIEWER_LAUNCH_ORIGIN_ALLOW_LIST_JSON__|$ALLOW_JSON_ESCAPED|g" \
    -e "s|__VIEWER_MODE__|$MODE_ESCAPED|g" \
    "$CONFIG_TEMPLATE" > "$CONFIG_TARGET"

chmod 644 "$CONFIG_TARGET"

# SEC-06 (remediation 2026-12-01) + ADV-02 (2026-12-01): CSP
# connect-src origins are deployment-time configurable. The override
# is written to the EXPLICIT single file
# /tmp/viara-csp/connect-src.conf, which nginx.conf includes AFTER its
# loopback default — the later `set` of the same variable wins.
# ADV-02: the include used to be the wildcard /tmp/viara-csp-*.conf,
# and a stray file in /tmp demonstrably replaced the declared
# connect-src (its later `set` won). The entrypoint now ALWAYS writes
# the single file — the env value when set, the loopback default when
# the env var is empty — so the file exists after every entrypoint
# run and a missing non-wildcard include fails loudly at nginx start
# instead of silently falling back. Legacy wildcard files
# (/tmp/viara-csp-*.conf) are removed, since nothing reads them
# anymore. Control characters are stripped (same rule as the JSON
# escapers above) and single quotes are stripped too (they cannot be
# escaped inside an nginx single-quoted string).
CSP_DIR="/tmp/viara-csp"
CSP_FILE="$CSP_DIR/connect-src.conf"
CSP_DEFAULT='http://127.0.0.1:8043 http://127.0.0.1:8042 http://127.0.0.1:3000'
mkdir -p "$CSP_DIR"
# Legacy wildcard files from the pre-ADV-02 mechanism: nothing reads
# them anymore; remove them so they cannot confuse a future operator.
rm -f /tmp/viara-csp-*.conf
CSP_ORIGINS="$(printf '%s' "${VIEWER_CSP_CONNECT_SRC_ORIGINS:-}" | tr -d '\000-\037\177' | tr -d "'")"
if [ -n "$CSP_ORIGINS" ]; then
    printf "set \$viara_csp_connect_src '%s';\n" "$CSP_ORIGINS" > "$CSP_FILE"
else
    printf "set \$viara_csp_connect_src '%s';\n" "$CSP_DEFAULT" > "$CSP_FILE"
fi
