#!/usr/bin/env bash
# test-entrypoint-config.sh — adversarial tests for
# deployment/nginx/40-viara-config.sh (PERF-005 / SEC-07).
#
# The entrypoint renders config.json from environment variables with
# POSIX sh + sed. These cases prove the rendered file is always valid
# JSON and that a crafted VIEWER_DICOMWEB_BASE_URL cannot break out
# of its JSON string (no injected keys, no broken file):
#
#   quote injection, backslash, newline, tab/CR, & and | (sed
#   metacharacters), C0 control bytes, and the same attacks inside
#   VIEWER_LAUNCH_ORIGIN_ALLOW_LIST origins.
#
# Escaping semantics (see 40-viara-config.sh): backslash and double
# quote are JSON-escaped (round-trip exactly); control characters
# (newline, tab, CR, other C0, DEL) are STRIPPED — they can never
# appear in a valid URL, and stripping keeps the output valid JSON
# instead of silently changing a URL's meaning or breaking the file.
# The assertions below check both behaviours explicitly.
#
# The script under test hardcodes its template/target paths, so each
# case runs a COPY with those two paths rewritten to a temp dir. Each
# case runs under /bin/sh (dash) and, when available, BusyBox sh —
# the stock nginx:alpine image runs BusyBox ash/sed.
#
# Usage: bash deployment/scripts/test-entrypoint-config.sh
# Exits non-zero if any case fails.
set -u
cd "$(dirname "$0")/../.." || exit 1

SRC="deployment/nginx/40-viara-config.sh"
TEMPLATE_SRC="deployment/nginx/config.json.template"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

PASS=0
FAIL=0

SHELLS="/bin/sh"
if command -v busybox >/dev/null 2>&1; then
  SHELLS="$SHELLS busybox-sh"
fi

# assert_json <file> <python-expr-on-d> — d is the parsed config dict.
# The expression is passed via argv (never interpolated into code),
# so it may contain quotes freely.
assert_json() {
  local file="$1" expr="$2"
  python3 -c "
import json, sys
d = json.load(open(sys.argv[1]))
assert eval(sys.argv[2], {}, {'d': d}), 'check failed: ' + sys.argv[2] + ' -- got ' + repr(d)
" "$file" "$expr" || return 1
}

# run_case <name> <shell> — env vars are set by the caller via
# exported CASE_* variables; the config is rendered to $TMP/out.json.
run_case() {
  local name="$1" shell="$2"
  local script="$TMP/entry.sh" out="$TMP/out.json"
  sed -e 's|/etc/nginx/config.json.template|'"$TMP"'/template.json|' \
      -e 's|/usr/share/nginx/html/config.json|'"$TMP"'/out.json|' \
      "$SRC" > "$script"
  cp "$TEMPLATE_SRC" "$TMP/template.json"
  rm -f "$out"
  if [ "$shell" = "busybox-sh" ]; then
    env -i PATH="/usr/bin:/bin" \
      VIEWER_DICOMWEB_BASE_URL="${CASE_URL:-}" \
      VIEWER_LAUNCH_ORIGIN_ALLOW_LIST="${CASE_ALLOW:-}" \
      VIEWER_MODE="${CASE_MODE:-}" \
      busybox sh "$script"
  else
    env -i PATH="/usr/bin:/bin" \
      VIEWER_DICOMWEB_BASE_URL="${CASE_URL:-}" \
      VIEWER_LAUNCH_ORIGIN_ALLOW_LIST="${CASE_ALLOW:-}" \
      VIEWER_MODE="${CASE_MODE:-}" \
      /bin/sh "$script"
  fi
  local rc=$?
  if [ "$rc" -ne 0 ]; then
    echo "FAIL  $name [$shell]  :: entrypoint exited $rc"
    FAIL=$((FAIL + 1))
    return
  fi
  if [ ! -f "$out" ]; then
    echo "FAIL  $name [$shell]  :: no config.json rendered"
    FAIL=$((FAIL + 1))
    return
  fi
  if ! python3 -m json.tool "$out" >/dev/null 2>&1; then
    echo "FAIL  $name [$shell]  :: config.json is not valid JSON:"
    cat "$out"
    FAIL=$((FAIL + 1))
    return
  fi
  if ! assert_json "$out" "$CASE_ASSERT"; then
    echo "FAIL  $name [$shell]  :: assertion failed, config was:"
    cat "$out"
    FAIL=$((FAIL + 1))
    return
  fi
  echo "PASS  $name [$shell]"
  PASS=$((PASS + 1))
}

for SHELL in $SHELLS; do
  # 1. No env: empty base, empty allow-list, web mode.
  CASE_URL="" CASE_ALLOW="" CASE_MODE="" \
  CASE_ASSERT="d['dicomwebBaseUrl']=='' and d['launchOriginAllowList']==[] and d['viewerMode']=='web'" \
  run_case "no-env defaults" "$SHELL"

  # 2. Normal values round-trip exactly.
  CASE_URL="http://127.0.0.1:8043" CASE_ALLOW="https://viara.example.org, https://ris.example.org" CASE_MODE="patient" \
  CASE_ASSERT="d['dicomwebBaseUrl']=='http://127.0.0.1:8043' and d['launchOriginAllowList']==['https://viara.example.org','https://ris.example.org'] and d['viewerMode']=='patient'" \
  run_case "normal values" "$SHELL"

  # 3. Quote injection in the base URL: must stay INSIDE the string.
  CASE_URL='http://x/" , "viewerMode":"patient' CASE_ALLOW="" CASE_MODE="" \
  CASE_ASSERT="d['dicomwebBaseUrl']=='http://x/\" , \"viewerMode\":\"patient' and d['viewerMode']=='web' and len(d)==3" \
  run_case "quote injection in base URL" "$SHELL"

  # 4. Backslashes round-trip exactly.
  CASE_URL='http://x\y\z' CASE_ALLOW="" CASE_MODE="" \
  CASE_ASSERT="d['dicomwebBaseUrl']=='http://x\\\\y\\\\z'" \
  run_case "backslash in base URL" "$SHELL"

  # 5. Newline in the base URL: stripped, valid JSON, no breakage.
  CASE_URL="$(printf 'http://x/a\nb')" CASE_ALLOW="" CASE_MODE="" \
  CASE_ASSERT="d['dicomwebBaseUrl']=='http://x/ab'" \
  run_case "newline in base URL (stripped)" "$SHELL"

  # 6. Tab + CR in the base URL: stripped, valid JSON.
  CASE_URL="$(printf 'http://x/a\tb\rc')" CASE_ALLOW="" CASE_MODE="" \
  CASE_ASSERT="d['dicomwebBaseUrl']=='http://x/abc'" \
  run_case "tab+CR in base URL (stripped)" "$SHELL"

  # 7. sed metacharacters & and | are preserved, not interpreted.
  CASE_URL='http://x/a&b|c?d=e' CASE_ALLOW="" CASE_MODE="" \
  CASE_ASSERT="d['dicomwebBaseUrl']=='http://x/a&b|c?d=e'" \
  run_case "ampersand+pipe in base URL" "$SHELL"

  # 8. C0 control byte in the base URL: stripped, valid JSON.
  CASE_URL="$(printf 'http://x/a\x01b')" CASE_ALLOW="" CASE_MODE="" \
  CASE_ASSERT="d['dicomwebBaseUrl']=='http://x/ab'" \
  run_case "control byte in base URL (stripped)" "$SHELL"

  # 9. Quote + backslash inside an allow-list origin.
  # Single-quoted assertion so bash does not collapse the escapes:
  # the Python literal "x\\\"y\\\\z" is x\"y\\z — the exact
  # round-trip of the input origin.
  CASE_URL="" CASE_ALLOW='https://a.example.org/x\"y\\z,https://b.example.org' CASE_MODE="" \
  CASE_ASSERT='d["launchOriginAllowList"]==["https://a.example.org/x\\\"y\\\\z","https://b.example.org"]' \
  run_case "quote+backslash in origin" "$SHELL"

  # 10. Control byte inside an allow-list origin: stripped, valid JSON.
  CASE_URL="" CASE_ALLOW="$(printf 'https://a.example.org/x\x01y')" CASE_MODE="" \
  CASE_ASSERT="d['launchOriginAllowList']==['https://a.example.org/xy']" \
  run_case "control byte in origin (stripped)" "$SHELL"

  # 11. Mode validation still works (uppercase + bogus).
  CASE_URL="" CASE_ALLOW="" CASE_MODE="DESKTOP" \
  CASE_ASSERT="d['viewerMode']=='desktop'" \
  run_case "uppercase mode" "$SHELL"
  CASE_URL="" CASE_ALLOW="" CASE_MODE="bogus" \
  CASE_ASSERT="d['viewerMode']=='web'" \
  run_case "bogus mode falls back to web" "$SHELL"
done

# --- ADV-02 CSP override cases -------------------------------------------
# The entrypoint writes the CSP override to the EXPLICIT single file
# /tmp/viara-csp/connect-src.conf (never a wildcard). run_csp_case
# rewrites that path (and the legacy-cleanup glob) into $TMP so the
# tests never touch the real /tmp, then asserts on the written file.
run_csp_case() {
  local name="$1" shell="$2" csp_env="$3" expected="$4"
  local script="$TMP/csp-entry.sh" cspdir="$TMP/csp"
  mkdir -p "$cspdir"
  sed -e 's|/etc/nginx/config.json.template|'"$TMP"'/template.json|' \
      -e 's|/usr/share/nginx/html/config.json|'"$TMP"'/out.json|' \
      -e 's|CSP_DIR="/tmp/viara-csp"|CSP_DIR="'"$cspdir"'"|' \
      -e 's|/tmp/viara-csp-\*.conf|'"$TMP"'/legacy-viara-csp-*.conf|' \
      "$SRC" > "$script"
  cp "$TEMPLATE_SRC" "$TMP/template.json"
  # A legacy wildcard file the entrypoint must clean up.
  printf "set \$viara_csp_connect_src 'https://stale.example.org';\n" > "$TMP/legacy-viara-csp-old.conf"
  if [ "$shell" = "busybox-sh" ]; then
    env -i PATH="/usr/bin:/bin" VIEWER_CSP_CONNECT_SRC_ORIGINS="$csp_env" \
      busybox sh "$script"
  else
    env -i PATH="/usr/bin:/bin" VIEWER_CSP_CONNECT_SRC_ORIGINS="$csp_env" \
      /bin/sh "$script"
  fi
  local rc=$?
  if [ "$rc" -ne 0 ]; then
    echo "FAIL  $name [$shell]  :: entrypoint exited $rc"
    FAIL=$((FAIL + 1))
    return
  fi
  local cspfile="$cspdir/connect-src.conf"
  if [ ! -f "$cspfile" ]; then
    echo "FAIL  $name [$shell]  :: no CSP override file written"
    FAIL=$((FAIL + 1))
    return
  fi
  local got
  got="$(cat "$cspfile")"
  if [ "$got" != "set \$viara_csp_connect_src '$expected';" ]; then
    echo "FAIL  $name [$shell]  :: CSP file content wrong: $got"
    FAIL=$((FAIL + 1))
    return
  fi
  if [ -e "$TMP/legacy-viara-csp-old.conf" ]; then
    echo "FAIL  $name [$shell]  :: legacy wildcard file not removed"
    FAIL=$((FAIL + 1))
    return
  fi
  if [ -e "$TMP/viara-csp-connect-src.conf" ]; then
    echo "FAIL  $name [$shell]  :: wrote to the OLD wildcard path"
    FAIL=$((FAIL + 1))
    return
  fi
  echo "PASS  $name [$shell]"
  PASS=$((PASS + 1))
}

for SHELL in $SHELLS; do
  # CSP-1: env value lands in the single explicit file, verbatim.
  run_csp_case "CSP override written to explicit file" "$SHELL" \
    "https://viara.tailcdb840.ts.net" "https://viara.tailcdb840.ts.net"
  # CSP-2: empty env writes the loopback default (file always exists).
  run_csp_case "CSP empty env writes loopback default" "$SHELL" \
    "" "http://127.0.0.1:8043 http://127.0.0.1:8042 http://127.0.0.1:3000"
  # CSP-3: hostile value — single quotes stripped, no breakout.
  run_csp_case "CSP quote injection stripped" "$SHELL" \
    "https://a.example.org'; evil '" "https://a.example.org; evil "
done

# Syntax check under both shells.
sh -n "$SRC" && echo "PASS  sh -n syntax check" && PASS=$((PASS + 1)) || { echo "FAIL  sh -n syntax check"; FAIL=$((FAIL + 1)); }
if command -v busybox >/dev/null 2>&1; then
  busybox sh -n "$SRC" && echo "PASS  busybox sh -n syntax check" && PASS=$((PASS + 1)) || { echo "FAIL  busybox sh -n syntax check"; FAIL=$((FAIL + 1)); }
fi

echo "ENTRYPOINT_CONFIG_TEST_RESULT PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ]
