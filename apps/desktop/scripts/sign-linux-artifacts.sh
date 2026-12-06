#!/usr/bin/env bash
# VIARA Desktop & Media Export — Linux GPG Release-Signing Workflow.
# Produces detached ASCII-armored GPG signatures (.asc) for Linux AppImage, DEB, and SHA256SUMS.txt.
# Fails closed unless an authorized GPG signing key ID is explicitly provided.
set -euo pipefail

DRY_RUN="${VIARA_SIGN_DRY_RUN:-0}"
GPG_KEY_ID="${VIARA_GPG_KEY_ID:-}"

if [ "$#" -lt 1 ]; then
  echo "Usage: $0 <artifact1> [artifact2 ...]" >&2
  exit 2
fi

if [ "${DRY_RUN}" = "1" ]; then
  echo "[DRY-RUN] Signing status remains UNSIGNED_ENGINEERING_PROTOTYPE."
  for f in "$@"; do
    echo "[DRY-RUN] Would detach-sign: ${f} -> ${f}.asc"
  done
  exit 0
fi

if ! command -v gpg >/dev/null 2>&1; then
  echo "ERROR: gpg not installed. Release MUST remain UNSIGNED_ENGINEERING_PROTOTYPE." >&2
  exit 1
fi
if [ -z "${GPG_KEY_ID}" ]; then
  echo "ERROR: VIARA_GPG_KEY_ID is not set. Release MUST remain UNSIGNED_ENGINEERING_PROTOTYPE." >&2
  exit 1
fi

for f in "$@"; do
  if [ ! -f "${f}" ]; then
    echo "ERROR: artifact not found: ${f}" >&2
    exit 1
  fi
  gpg --batch --yes --armor --detach-sign --local-user "${GPG_KEY_ID}" --output "${f}.asc" "${f}"
  gpg --verify "${f}.asc" "${f}"
done

echo "GPG_SIGNED_AND_VERIFIED: $# artifact(s)."
