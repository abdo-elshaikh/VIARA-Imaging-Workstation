#!/bin/sh
# ---------------------------------------------------------------------------
# load-synthetic-datasets.sh — upload the project's synthetic DICOM files
# into the TEST Orthanc (deployment/docker-compose.yml, `orthanc` service).
#
# Usage (from the project root, with the test Orthanc running):
#   ORTHANC_USERNAME=viara-test ORTHANC_PASSWORD='<test password>' \
#     sh deployment/scripts/load-synthetic-datasets.sh
#
# What it does: POSTs every *.dcm under datasets/synthetic-*/ to
# Orthanc's REST /instances endpoint (basic auth). Orthanc deduplicates
# by SOP Instance UID, so re-running the script is safe (already-loaded
# instances are returned, not duplicated). The exit status is 0 only if
# every file uploaded; failures are listed and cause a non-zero exit.
#
# What it does NOT do: it does not start Orthanc, does not touch the
# mock gateway (which serves the same datasets without any upload), and
# does not load any real patient data — every file here is synthetic
# (ground truth in datasets/ground-truth.json).
#
# Included sets: CT phantom (5 slices, 50.0 mm ground truth), oblique
# CT, ROI phantom (100 / 50 / -1024 HU), isolation pair (same patient
# name, different Patient IDs), comparison current+prior, volume
# phantom, volume-shifted, large series (200 slices), and the
# bad-geometry set (deliberately invalid geometry — the viewer must
# REFUSE to build a volume from it; uploading it only proves the
# refusal path against a real PACS).
#
# Requirements on the host: curl. Orthanc must be up and healthy first:
#   docker compose -f deployment/docker-compose.yml ps
# ---------------------------------------------------------------------------
set -eu

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
PROJECT_ROOT="$(CDPATH= cd -- "$SCRIPT_DIR/../.." && pwd)"
DATASETS_DIR="$PROJECT_ROOT/datasets"

ORTHANC_REST_URL="${ORTHANC_REST_URL:-http://127.0.0.1:8042}"
ORTHANC_USERNAME="${ORTHANC_USERNAME:-viara-test}"
ORTHANC_PASSWORD="${ORTHANC_PASSWORD:?Set ORTHANC_PASSWORD to the test Orthanc password (same value as in deployment/.env)}"

command -v curl >/dev/null 2>&1 || {
    echo "error: curl is required on the host to upload to Orthanc." >&2
    exit 1
}
[ -d "$DATASETS_DIR" ] || {
    echo "error: datasets directory not found: $DATASETS_DIR" >&2
    exit 1
}

echo "Orthanc REST: $ORTHANC_REST_URL (user: $ORTHANC_USERNAME)"
echo "Datasets:    $DATASETS_DIR"
echo ""

# Write results to temp files (the upload loop runs in a pipeline
# subshell, so counters kept in shell variables would be lost).
ok_list="$(mktemp)"
fail_list="$(mktemp)"
trap 'rm -f "$ok_list" "$fail_list"' EXIT INT TERM

find "$DATASETS_DIR" -type f -name '*.dcm' -path '*/synthetic-*/*' -print |
while IFS= read -r file; do
    rel="${file#$PROJECT_ROOT/}"
    if curl -fsS -u "$ORTHANC_USERNAME:$ORTHANC_PASSWORD" \
            -X POST "$ORTHANC_REST_URL/instances" \
            --data-binary "@$file" \
            -o /dev/null; then
        echo "OK   $rel"
        echo "$rel" >> "$ok_list"
    else
        echo "FAIL $rel" >&2
        echo "$rel" >> "$fail_list"
    fi
done

ok_count="$(wc -l < "$ok_list" | tr -d ' ')"
fail_count="$(wc -l < "$fail_list" | tr -d ' ')"

echo ""
echo "Uploaded: $ok_count file(s), failed: $fail_count file(s)."
if [ "$fail_count" -gt 0 ]; then
    echo "Failed files:" >&2
    cat "$fail_list" >&2
    echo ""
    echo "Check that the test Orthanc is running and the password matches deployment/.env." >&2
    exit 1
fi

echo ""
echo "Verify in Orthanc:"
echo "  curl -u \"$ORTHANC_USERNAME:<password>\" $ORTHANC_REST_URL/studies"
echo "Then open the viewer and point it at the Orthanc DICOMweb root:"
echo "  $ORTHANC_REST_URL/dicom-web"
echo "(If /dicom-web does not answer, the DICOMweb plugin is not enabled"
echo " in this Orthanc image — see deployment/README.md, Test Orthanc mode.)"
