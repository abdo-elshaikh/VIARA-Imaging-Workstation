#!/usr/bin/env bash
# VIARA Portable Viewer — Offline Linux Launcher (127.0.0.1 loopback only, zero install, zero network)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MEDIA_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
if [ ! -f "${MEDIA_ROOT}/DICOMDIR" ]; then
  MEDIA_ROOT="${SCRIPT_DIR}"
fi

exec python3 - "${MEDIA_ROOT}" <<'PYEOF'
import http.server, json, os, socket, sys, threading, urllib.parse, webbrowser

MEDIA_ROOT = os.path.realpath(sys.argv[1])

class PortableHandler(http.server.SimpleHTTPRequestHandler):
    def translate_path(self, path):
        clean = urllib.parse.unquote(path.split("?", 1)[0])
        if clean in ("/", "/index.html"):
            clean = "/VIEWER/index.html"
        rel = clean.lstrip("/")
        full = os.path.realpath(os.path.join(MEDIA_ROOT, rel))
        if not full.startswith(MEDIA_ROOT + os.sep) and full != MEDIA_ROOT:
            return os.path.join(MEDIA_ROOT, "__FORBIDDEN__")
        return full

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "credentialless")
        super().end_headers()

    def do_GET(self):
        if self.path.split("?", 1)[0] == "/api/portable-manifest.json":
            dicom_files = []
            dicom_dir = os.path.join(MEDIA_ROOT, "DICOM")
            if os.path.isdir(dicom_dir):
                for root, _, files in os.walk(dicom_dir):
                    for fn in files:
                        rel = os.path.relpath(os.path.join(root, fn), MEDIA_ROOT).replace("\\", "/")
                        dicom_files.append(rel)
            dicom_files.sort()
            manifest_path = os.path.join(MEDIA_ROOT, "VIARA_MEDIA_MANIFEST.json")
            manifest = None
            if os.path.isfile(manifest_path):
                with open(manifest_path, "r", encoding="utf-8") as fh:
                    manifest = json.load(fh)
            payload = {
                "offlinePortable": True,
                "hasDicomDir": os.path.isfile(os.path.join(MEDIA_ROOT, "DICOMDIR")),
                "reportPdfUrl": "/REPORT/FINAL_REPORT.pdf" if os.path.isfile(os.path.join(MEDIA_ROOT, "REPORT", "FINAL_REPORT.pdf")) else None,
                "dicomFiles": dicom_files,
                "mediaManifest": manifest,
            }
            raw = json.dumps(payload).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)
            return
        return super().do_GET()

sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
sock.bind(("127.0.0.1", 0))
port = sock.getsockname()[1]
sock.close()

server = http.server.ThreadingHTTPServer(("127.0.0.1", port), PortableHandler)
url = f"http://127.0.0.1:{port}/VIEWER/index.html?mode=portable"
print(f"VIARA_PORTABLE_READY {url}", flush=True)
if os.environ.get("VIARA_PORTABLE_NO_BROWSER") != "1":
    threading.Timer(0.4, lambda: webbrowser.open(url)).start()
try:
    server.serve_forever()
except KeyboardInterrupt:
    pass
PYEOF
