#!/usr/bin/env bash
# Per-user Linux desktop entry & viara-desktop:// protocol registration helper
# for VIARA Desktop Workstation AppImage installations.
set -euo pipefail

APPIMAGE_PATH="${1:-}"
if [ -z "$APPIMAGE_PATH" ] || [ ! -f "$APPIMAGE_PATH" ]; then
  echo "Usage: $0 /absolute/path/to/VIARA-Desktop-Workstation-x86_64.AppImage" >&2
  exit 1
fi

ABS_PATH="$(readlink -f "$APPIMAGE_PATH")"
chmod +x "$ABS_PATH"

APP_DIR="${HOME}/.local/share/applications"
mkdir -p "$APP_DIR"
DESKTOP_FILE="${APP_DIR}/viara-desktop-workstation.desktop"

cat > "$DESKTOP_FILE" <<EOF
[Desktop Entry]
Name=VIARA Desktop Workstation
Comment=VIARA Medical Imaging Desktop Workstation (Engineering Prototype)
Exec="${ABS_PATH}" %u
Type=Application
Terminal=false
Categories=Graphics;MedicalSoftware;
MimeType=x-scheme-handler/viara-desktop;
StartupWMClass=VIARA Desktop Workstation
EOF

chmod 644 "$DESKTOP_FILE"
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$APP_DIR" || true
fi
if command -v xdg-mime >/dev/null 2>&1; then
  xdg-mime default viara-desktop-workstation.desktop x-scheme-handler/viara-desktop
fi

echo "Registered viara-desktop:// handler -> ${ABS_PATH}"
echo "Verify with: xdg-mime query default x-scheme-handler/viara-desktop"
