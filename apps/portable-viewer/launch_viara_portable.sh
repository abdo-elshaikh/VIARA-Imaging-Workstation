#!/usr/bin/env bash
# VIARA Portable Viewer — Hardened Offline Linux Launcher
# 127.0.0.1 loopback only, strict path allowlist + traversal/symlink escape protection,
# per-session shutdown nonce + automatic idle timeout, zero install, zero network, zero telemetry.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MEDIA_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
if [ ! -f "${MEDIA_ROOT}/DICOMDIR" ]; then
  MEDIA_ROOT="${SCRIPT_DIR}"
fi

exec python3 - "${MEDIA_ROOT}" <<'PYEOF'
import hmac, http.server, json, os, secrets, socket, sys, threading, time, urllib.parse, webbrowser

MEDIA_ROOT = os.path.realpath(sys.argv[1])
SESSION_TOKEN = secrets.token_hex(16)
IDLE_TIMEOUT = max(5, int(os.environ.get("VIARA_PORTABLE_IDLE_TIMEOUT", "300")))
LAST_ACTIVITY = time.monotonic()
SHUTDOWN_EVENT = threading.Event()

ALLOWED_ROOT_FILES = {"DICOMDIR", "VIARA_MEDIA_MANIFEST.json", "README_START_HERE.txt", "INDEX.HTM"}
ALLOWED_ROOT_DIRS = {"VIEWER", "DICOM", "REPORT"}

def touch_activity():
    global LAST_ACTIVITY
    LAST_ACTIVITY = time.monotonic()

def resolve_safe_path(raw_path):
    path_only = raw_path.split("?", 1)[0]
    if ".." in path_only or "%2e" in path_only.lower() or "%5c" in path_only.lower() or "\\" in path_only or "\x00" in path_only:
        return None, 403
    d1 = urllib.parse.unquote(path_only)
    d2 = urllib.parse.unquote(d1)
    if ".." in d1 or ".." in d2 or "\\" in d1 or "\\" in d2 or "\x00" in d2:
        return None, 403
    if d1 in ("/", "/index.html"):
        d1 = "/VIEWER/index.html"
    segments = [s for s in d1.lstrip("/").split("/") if s]
    if not segments:
        return None, 404
    for s in segments:
        if s in (".", "..") or s.startswith(".") or ":" in s:
            return None, 403
    if len(segments) == 1:
        if segments[0] not in ALLOWED_ROOT_FILES:
            return None, 403
    else:
        if segments[0] not in ALLOWED_ROOT_DIRS:
            return None, 403
    candidate = os.path.realpath(os.path.join(MEDIA_ROOT, *segments))
    if not candidate.startswith(MEDIA_ROOT + os.sep):
        return None, 403
    if not os.path.isfile(candidate):
        return None, 404
    return candidate, 200

class PortableHandler(http.server.BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        return

    def _send_security_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "credentialless")
        self.send_header("Referrer-Policy", "no-referrer")

    def _check_loopback(self):
        if self.client_address[0] not in ("127.0.0.1", "::1"):
            self.send_response(403)
            self._send_security_headers()
            self.end_headers()
            return False
        touch_activity()
        return True

    def do_POST(self):
        if not self._check_loopback():
            return
        parsed = urllib.parse.urlsplit(self.path)
        qs = urllib.parse.parse_qs(parsed.query)
        supplied = (qs.get("session") or [""])[0]
        if not hmac.compare_digest(supplied, SESSION_TOKEN):
            self.send_response(403)
            self._send_security_headers()
            self.end_headers()
            return
        if parsed.path == "/api/portable-heartbeat":
            self.send_response(204)
            self._send_security_headers()
            self.end_headers()
            return
        if parsed.path == "/api/portable-shutdown":
            body = b'{"shuttingDown":true}'
            self.send_response(200)
            self._send_security_headers()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            print("VIARA_PORTABLE_SESSION_SHUTDOWN", flush=True)
            SHUTDOWN_EVENT.set()
            threading.Timer(0.1, self.server.shutdown).start()
            return
        self.send_response(405)
        self._send_security_headers()
        self.end_headers()

    def _serve_get(self, send_body=True):
        if not self._check_loopback():
            return
        path_only = self.path.split("?", 1)[0]
        if path_only == "/api/portable-manifest.json":
            dicom_files = []
            dicom_dir = os.path.join(MEDIA_ROOT, "DICOM")
            if os.path.isdir(dicom_dir):
                for root, _, files in os.walk(dicom_dir):
                    for fn in files:
                        full = os.path.realpath(os.path.join(root, fn))
                        if full.startswith(MEDIA_ROOT + os.sep) and os.path.isfile(full):
                            rel = os.path.relpath(full, MEDIA_ROOT).replace("\\", "/")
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
            self._send_security_headers()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            if send_body:
                self.wfile.write(raw)
            return

        full, status = resolve_safe_path(self.path)
        if status != 200 or not full:
            self.send_response(status)
            self._send_security_headers()
            self.end_headers()
            return

        ext = os.path.splitext(full)[1].lower()
        ctype = {
            ".html": "text/html; charset=utf-8",
            ".htm": "text/html; charset=utf-8",
            ".js": "application/javascript; charset=utf-8",
            ".mjs": "application/javascript; charset=utf-8",
            ".css": "text/css; charset=utf-8",
            ".json": "application/json; charset=utf-8",
            ".wasm": "application/wasm",
            ".svg": "image/svg+xml",
            ".png": "image/png",
            ".pdf": "application/pdf",
            ".txt": "text/plain; charset=utf-8",
        }.get(ext, "application/octet-stream")
        with open(full, "rb") as fh:
            data = fh.read()
        self.send_response(200)
        self._send_security_headers()
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        if send_body:
            self.wfile.write(data)

    def do_GET(self):
        self._serve_get(True)

    def do_HEAD(self):
        self._serve_get(False)

sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
sock.bind(("127.0.0.1", 0))
port = sock.getsockname()[1]
sock.close()

server = http.server.ThreadingHTTPServer(("127.0.0.1", port), PortableHandler)
url = f"http://127.0.0.1:{port}/VIEWER/index.html?mode=portable&session={SESSION_TOKEN}"
print(f"VIARA_PORTABLE_READY {url}", flush=True)

def watchdog():
    while not SHUTDOWN_EVENT.is_set():
        time.sleep(1)
        if time.monotonic() - LAST_ACTIVITY >= IDLE_TIMEOUT:
            print("VIARA_PORTABLE_IDLE_SHUTDOWN", flush=True)
            SHUTDOWN_EVENT.set()
            server.shutdown()
            break

threading.Thread(target=watchdog, daemon=True).start()

if os.environ.get("VIARA_PORTABLE_NO_BROWSER") != "1":
    threading.Timer(0.4, lambda: webbrowser.open(url)).start()
try:
    server.serve_forever()
except KeyboardInterrupt:
    pass
PYEOF
