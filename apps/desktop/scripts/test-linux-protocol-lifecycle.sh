#!/usr/bin/env bash
# Verify distribution through real XDG and GIO tools with synthetic launchers.
set -euo pipefail

helper=${1:-"$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../build" && pwd)/linux-register-protocol.sh"}
state=$(mktemp -d)
trap 'rm -rf -- "$state"' EXIT
export HOME="$state/home"
export XDG_DATA_HOME="$state/custom data"
export XDG_CONFIG_HOME="$state/config"
export XDG_CURRENT_DESKTOP=
export DE=generic
export VIARA_PROTOCOL_TEST_OUTPUT="$state/received"
mkdir -p -- "$HOME" "$XDG_CONFIG_HOME"

original="$state/VIARA Original.AppImage"
replacement="$state/"'VIARA 100% $release "new" `build` \ copy.AppImage'
for launcher in "$original" "$replacement"; do
  cat > "$launcher" <<'EOF'
#!/bin/bash
printf '%s\n' "$0" "$#" "$@" > "$VIARA_PROTOCOL_TEST_OUTPUT.tmp"
mv -- "$VIARA_PROTOCOL_TEST_OUTPUT.tmp" "$VIARA_PROTOCOL_TEST_OUTPUT"
EOF
done

desktop_id=viara-desktop-workstation.desktop
mime_type=x-scheme-handler/viara-desktop
uri='viara-desktop://launch?fixture=linux-protocol'
check_launch() {
  local expected=$1
  rm -f -- "$VIARA_PROTOCOL_TEST_OUTPUT"
  gio open "$uri"
  for ((attempt = 0; attempt < 50; attempt++)); do
    if [[ -f "$VIARA_PROTOCOL_TEST_OUTPUT" ]]; then
      diff -u <(printf '%s\n' "$expected" 1 "$uri") "$VIARA_PROTOCOL_TEST_OUTPUT"
      return
    fi
    sleep 0.1
  done
  echo "No protocol launch observed for $expected" >&2
  return 1
}

bash "$helper" "$original"
[[ "$(xdg-mime query default "$mime_type")" == "$desktop_id" ]]
[[ -f "$XDG_DATA_HOME/applications/$desktop_id" ]]
[[ ! -e "$HOME/.local/share/applications/$desktop_id" ]]
check_launch "$original"
echo 'PASS fresh per-user XDG registration and one-argument URI launch'

bash "$helper" "$replacement"
[[ "$(xdg-mime query default "$mime_type")" == "$desktop_id" ]]
check_launch "$replacement"
echo 'PASS registration refresh and launch from a path with reserved characters'

bash "$helper" "$original"
check_launch "$original"
echo 'PASS rollback to the original AppImage path'

bad="$state/invalid=executable.AppImage"
cp -- "$original" "$bad"
if bash "$helper" "$bad"; then
  echo 'Unsupported executable path was accepted' >&2
  exit 1
fi
check_launch "$original"
echo 'PASS rejected path leaves the verified handler in place'
