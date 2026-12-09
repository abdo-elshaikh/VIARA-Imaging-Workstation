#!/usr/bin/env bash
# Register the VIARA Desktop Workstation AppImage for the current Linux user.
set -euo pipefail

appimage=${1:-}
if [[ $# -ne 1 || ! -f "$appimage" ]]; then
  echo "Usage: $0 /path/to/VIARA-Desktop-Workstation-x86_64.AppImage" >&2
  exit 1
fi

if ! command -v xdg-mime >/dev/null 2>&1; then
  echo 'xdg-mime is required to register the VIARA protocol handler (install xdg-utils).' >&2
  exit 1
fi

IFS= read -r -d '' abs_path < <(readlink -fz -- "$appimage")
case "$abs_path" in
  *$'\n'*|*$'\r'*|*=*)
    echo 'The AppImage path cannot contain line breaks or an equals sign.' >&2
    exit 1
    ;;
esac

data_home=${XDG_DATA_HOME:-}
if [[ "$data_home" != /* ]]; then
  data_home="$HOME/.local/share"
fi
export XDG_DATA_HOME="$data_home"

app_dir="$data_home/applications"
desktop_id=viara-desktop-workstation.desktop
mime_type=x-scheme-handler/viara-desktop
mkdir -p -- "$app_dir"
chmod u+x -- "$abs_path"

# A fixed executable lets XDG identify the entry before expanding its arguments.
# Exec arguments are quoted first, then escaped as desktop-entry strings.
exec_path=${abs_path//\\/\\\\}
exec_path=${exec_path//\"/\\\"}
exec_path=${exec_path//\`/\\\`}
exec_path=${exec_path//\$/\\\$}
exec_path=${exec_path//%/%%}
exec_path=${exec_path//\\/\\\\}
exec_path=${exec_path//$'\t'/\\t}

entry=$(mktemp -- "$app_dir/.viara-desktop-workstation.XXXXXX")
trap 'rm -f -- "$entry"' EXIT
cat > "$entry" <<EOF
[Desktop Entry]
Name=VIARA Desktop Workstation
Comment=VIARA Medical Imaging Desktop Workstation (Engineering Prototype)
Exec=env -- "$exec_path" %u
Type=Application
Terminal=false
Categories=Graphics;MedicalSoftware;
MimeType=$mime_type;
StartupWMClass=VIARA Desktop Workstation
EOF
chmod 644 -- "$entry"
mv -fT -- "$entry" "$app_dir/$desktop_id"

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$app_dir"
fi

xdg-mime default "$desktop_id" "$mime_type"
if [[ "$(xdg-mime query default "$mime_type")" != "$desktop_id" ]]; then
  echo 'The desktop did not select VIARA as the default viara-desktop:// handler.' >&2
  exit 1
fi
printf 'Registered viara-desktop:// handler -> %s\n' "$abs_path"
