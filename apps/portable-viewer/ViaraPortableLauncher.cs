using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Threading;

namespace ViaraPortableViewer
{
    /// <summary>
    /// Zero-install, offline, 127.0.0.1-only read-only launcher for VIARA Portable Viewer on CD/DVD/USB.
    /// Security controls:
    /// - Binds strictly to 127.0.0.1 loopback only (never 0.0.0.0)
    /// - Strict top-level allowlist + canonical path prefix check + symlink/reparse-point rejection
    /// - Rejects path traversal (.., %2e, backslash traversal, null bytes)
    /// - Per-session cryptographic nonce for /api/portable-shutdown + automatic idle watchdog shutdown
    /// - No network access, no PACS credentials, no login, no telemetry, no autorun
    /// </summary>
    internal static class Program
    {
        private static string _mediaRoot = "";
        private static string _sessionToken = "";
        private static volatile bool _running = true;
        private static long _lastActivityTicks = DateTime.UtcNow.Ticks;
        private static int _idleTimeoutSeconds = 300;
        private static HttpListener _listener = null;

        private static readonly HashSet<string> AllowedRootFiles = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "DICOMDIR",
            "VIARA_MEDIA_MANIFEST.json",
            "README_START_HERE.txt",
            "INDEX.HTM"
        };

        private static readonly HashSet<string> AllowedRootDirs = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "VIEWER",
            "DICOM",
            "REPORT"
        };

        private static int Main(string[] args)
        {
            Console.OutputEncoding = Encoding.UTF8;
            bool noBrowser = false;
            int requestedPort = 0;

            for (int i = 0; i < args.Length; i++)
            {
                if (args[i] == "--no-browser") noBrowser = true;
                else if (args[i] == "--port" && i + 1 < args.Length) int.TryParse(args[++i], out requestedPort);
                else if (args[i] == "--root" && i + 1 < args.Length) _mediaRoot = Path.GetFullPath(args[++i]);
                else if (args[i] == "--idle-timeout" && i + 1 < args.Length) int.TryParse(args[++i], out _idleTimeoutSeconds);
            }

            if (_idleTimeoutSeconds < 5) _idleTimeoutSeconds = 5;

            if (string.IsNullOrEmpty(_mediaRoot))
            {
                string exeDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\', '/');
                DirectoryInfo parent = Directory.GetParent(exeDir);
                _mediaRoot = (parent != null && File.Exists(Path.Combine(parent.FullName, "DICOMDIR")))
                    ? parent.FullName
                    : exeDir;
            }
            _mediaRoot = Path.GetFullPath(_mediaRoot);
            _sessionToken = GenerateSessionToken();

            int port = requestedPort > 0 ? requestedPort : FindFreeLoopbackPort();
            string baseUrl = "http://127.0.0.1:" + port + "/";
            string viewerUrl = baseUrl + "VIEWER/index.html?mode=portable&session=" + _sessionToken;

            _listener = new HttpListener();
            _listener.Prefixes.Add(baseUrl);
            try
            {
                _listener.Start();
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("[VIARA Portable] Failed to bind local loopback server: " + ex.Message);
                return 1;
            }

            Console.WriteLine("VIARA_PORTABLE_READY " + viewerUrl);
            Console.WriteLine("Media root: " + _mediaRoot);
            Console.WriteLine("Offline mode: 127.0.0.1 loopback only (auto-stops on viewer close or " + _idleTimeoutSeconds + "s idle).");

            Console.CancelKeyPress += (s, e) =>
            {
                e.Cancel = true;
                StopServer();
            };

            // Background idle watchdog ensures local loopback service terminates if browser closes abruptly
            var watchdog = new Thread(() =>
            {
                while (_running)
                {
                    Thread.Sleep(1000);
                    long last = Interlocked.Read(ref _lastActivityTicks);
                    double idleSec = (DateTime.UtcNow - new DateTime(last, DateTimeKind.Utc)).TotalSeconds;
                    if (idleSec >= _idleTimeoutSeconds)
                    {
                        Console.WriteLine("VIARA_PORTABLE_IDLE_SHUTDOWN");
                        StopServer();
                        break;
                    }
                }
            }) { IsBackground = true };
            watchdog.Start();

            if (!noBrowser)
            {
                try
                {
                    Process.Start(new ProcessStartInfo(viewerUrl) { UseShellExecute = true });
                }
                catch { }
            }

            while (_running && _listener.IsListening)
            {
                HttpListenerContext ctx;
                try
                {
                    ctx = _listener.GetContext();
                }
                catch
                {
                    break;
                }
                Interlocked.Exchange(ref _lastActivityTicks, DateTime.UtcNow.Ticks);
                ThreadPool.QueueUserWorkItem(_ => HandleRequest(ctx));
            }
            return 0;
        }

        private static void StopServer()
        {
            _running = false;
            try { if (_listener != null && _listener.IsListening) _listener.Stop(); } catch { }
        }

        private static string GenerateSessionToken()
        {
            byte[] buf = new byte[16];
            using (var rng = RandomNumberGenerator.Create()) { rng.GetBytes(buf); }
            var sb = new StringBuilder(32);
            for (int i = 0; i < buf.Length; i++) sb.Append(buf[i].ToString("x2"));
            return sb.ToString();
        }

        private static bool ConstantTimeEquals(string a, string b)
        {
            if (a == null || b == null || a.Length != b.Length) return false;
            int diff = 0;
            for (int i = 0; i < a.Length; i++) diff |= a[i] ^ b[i];
            return diff == 0;
        }

        private static bool IsSafeMediaPath(string rawRequestPath, out string resolvedFullPath)
        {
            resolvedFullPath = null;
            if (string.IsNullOrEmpty(rawRequestPath)) return false;
            if (rawRequestPath.IndexOf('\0') >= 0 || rawRequestPath.IndexOf('\\') >= 0) return false;

            // Decode once and twice to block double-encoded traversal (%252e%252e)
            string decoded1 = Uri.UnescapeDataString(rawRequestPath);
            string decoded2 = Uri.UnescapeDataString(decoded1);
            if (decoded1.Contains("..") || decoded2.Contains("..") || decoded1.IndexOf('\\') >= 0 || decoded2.IndexOf('\\') >= 0 || decoded2.IndexOf('\0') >= 0)
            {
                return false;
            }

            string clean = decoded1;
            if (clean == "/" || clean == "/index.html") clean = "/VIEWER/index.html";
            string trimmed = clean.TrimStart('/');
            if (string.IsNullOrEmpty(trimmed)) return false;

            string[] segments = trimmed.Split(new[] { '/' }, StringSplitOptions.RemoveEmptyEntries);
            if (segments.Length == 0) return false;
            for (int i = 0; i < segments.Length; i++)
            {
                string seg = segments[i];
                if (seg == "." || seg == ".." || seg.StartsWith(".") || seg.Contains(":")) return false;
            }

            // Enforce strict media root allowlist (blocks arbitrary files outside VIEWER/, DICOM/, REPORT/, and explicit root files)
            if (segments.Length == 1)
            {
                if (!AllowedRootFiles.Contains(segments[0])) return false;
            }
            else
            {
                if (!AllowedRootDirs.Contains(segments[0])) return false;
            }

            string candidate = Path.GetFullPath(Path.Combine(_mediaRoot, string.Join(Path.DirectorySeparatorChar.ToString(), segments)));
            string rootWithSep = _mediaRoot.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            if (!candidate.StartsWith(rootWithSep, StringComparison.OrdinalIgnoreCase)) return false;
            if (!File.Exists(candidate)) return false;

            // Reject symlinks / junction reparse points along the path to prevent directory escape
            string checkDir = Path.GetDirectoryName(candidate);
            while (!string.IsNullOrEmpty(checkDir) && checkDir.Length >= _mediaRoot.Length)
            {
                if ((File.GetAttributes(checkDir) & FileAttributes.ReparsePoint) != 0) return false;
                if (string.Equals(checkDir.TrimEnd(Path.DirectorySeparatorChar), _mediaRoot.TrimEnd(Path.DirectorySeparatorChar), StringComparison.OrdinalIgnoreCase)) break;
                checkDir = Path.GetDirectoryName(checkDir);
            }
            if ((File.GetAttributes(candidate) & FileAttributes.ReparsePoint) != 0) return false;

            resolvedFullPath = candidate;
            return true;
        }

        private static void HandleRequest(HttpListenerContext ctx)
        {
            try
            {
                HttpListenerRequest req = ctx.Request;
                HttpListenerResponse res = ctx.Response;
                res.Headers["Cache-Control"] = "no-store";
                res.Headers["X-Content-Type-Options"] = "nosniff";
                res.Headers["Cross-Origin-Opener-Policy"] = "same-origin";
                res.Headers["Cross-Origin-Embedder-Policy"] = "credentialless";
                res.Headers["Referrer-Policy"] = "no-referrer";

                // Enforce strictly loopback remote endpoint
                if (req.RemoteEndPoint == null || !IPAddress.IsLoopback(req.RemoteEndPoint.Address))
                {
                    res.StatusCode = 403;
                    res.Close();
                    return;
                }

                string rawPath = req.Url != null ? (req.Url.AbsolutePath ?? "/") : "/";

                if (req.HttpMethod == "POST")
                {
                    string suppliedToken = req.QueryString["session"] ?? "";
                    if (!ConstantTimeEquals(suppliedToken, _sessionToken))
                    {
                        res.StatusCode = 403;
                        res.Close();
                        return;
                    }
                    if (rawPath == "/api/portable-heartbeat")
                    {
                        Interlocked.Exchange(ref _lastActivityTicks, DateTime.UtcNow.Ticks);
                        res.StatusCode = 204;
                        res.Close();
                        return;
                    }
                    if (rawPath == "/api/portable-shutdown")
                    {
                        res.StatusCode = 200;
                        byte[] ok = Encoding.UTF8.GetBytes("{\"shuttingDown\":true}");
                        res.ContentType = "application/json; charset=utf-8";
                        res.ContentLength64 = ok.Length;
                        res.OutputStream.Write(ok, 0, ok.Length);
                        res.Close();
                        Console.WriteLine("VIARA_PORTABLE_SESSION_SHUTDOWN");
                        ThreadPool.QueueUserWorkItem(_ => { Thread.Sleep(150); StopServer(); });
                        return;
                    }
                    res.StatusCode = 405;
                    res.Close();
                    return;
                }

                if (req.HttpMethod != "GET" && req.HttpMethod != "HEAD")
                {
                    res.StatusCode = 405;
                    res.Close();
                    return;
                }

                if (rawPath == "/api/portable-manifest.json")
                {
                    ServePortableManifest(res);
                    return;
                }

                // Inspect RawUrl (before HttpListener normalization) to catch traversal attempts cleanly
                string rawUrlPath = (req.RawUrl ?? "/").Split('?')[0];
                if (rawUrlPath.Contains("..") || rawUrlPath.IndexOf("%2e", StringComparison.OrdinalIgnoreCase) >= 0 || rawUrlPath.IndexOf("%5c", StringComparison.OrdinalIgnoreCase) >= 0 || rawUrlPath.IndexOf('\\') >= 0)
                {
                    res.StatusCode = 403;
                    res.Close();
                    return;
                }

                string full;
                if (!IsSafeMediaPath(rawPath, out full))
                {
                    res.StatusCode = 404;
                    res.Close();
                    return;
                }

                res.ContentType = GuessContentType(full);
                byte[] bytes = File.ReadAllBytes(full);
                res.ContentLength64 = bytes.Length;
                if (req.HttpMethod == "GET")
                {
                    res.OutputStream.Write(bytes, 0, bytes.Length);
                }
                res.Close();
            }
            catch
            {
                try { ctx.Response.StatusCode = 500; ctx.Response.Close(); } catch { }
            }
        }

        private static void ServePortableManifest(HttpListenerResponse res)
        {
            string manifestPath = Path.Combine(_mediaRoot, "VIARA_MEDIA_MANIFEST.json");
            bool hasReport = File.Exists(Path.Combine(_mediaRoot, "REPORT", "FINAL_REPORT.pdf"));
            bool hasDicomDir = File.Exists(Path.Combine(_mediaRoot, "DICOMDIR"));

            var dicomPaths = new List<string>();
            string dicomDir = Path.Combine(_mediaRoot, "DICOM");
            if (Directory.Exists(dicomDir))
            {
                foreach (string f in Directory.GetFiles(dicomDir, "*", SearchOption.AllDirectories))
                {
                    string rel = f.Substring(_mediaRoot.Length).TrimStart('\\', '/').Replace('\\', '/');
                    dicomPaths.Add("\"" + rel.Replace("\"", "\\\"") + "\"");
                }
            }
            dicomPaths.Sort(StringComparer.Ordinal);

            string embeddedManifest = File.Exists(manifestPath) ? File.ReadAllText(manifestPath, Encoding.UTF8) : "null";
            string json = "{"
                + "\"offlinePortable\":true,"
                + "\"hasDicomDir\":" + (hasDicomDir ? "true" : "false") + ","
                + "\"reportPdfUrl\":" + (hasReport ? "\"/REPORT/FINAL_REPORT.pdf\"" : "null") + ","
                + "\"dicomFiles\":[" + string.Join(",", dicomPaths.ToArray()) + "],"
                + "\"mediaManifest\":" + embeddedManifest
                + "}";

            byte[] data = Encoding.UTF8.GetBytes(json);
            res.ContentType = "application/json; charset=utf-8";
            res.ContentLength64 = data.Length;
            res.OutputStream.Write(data, 0, data.Length);
            res.Close();
        }

        private static int FindFreeLoopbackPort()
        {
            var l = new TcpListener(IPAddress.Loopback, 0);
            l.Start();
            int port = ((IPEndPoint)l.LocalEndpoint).Port;
            l.Stop();
            return port;
        }

        private static string GuessContentType(string filePath)
        {
            string ext = Path.GetExtension(filePath).ToLowerInvariant();
            switch (ext)
            {
                case ".html":
                case ".htm": return "text/html; charset=utf-8";
                case ".js":
                case ".mjs": return "application/javascript; charset=utf-8";
                case ".css": return "text/css; charset=utf-8";
                case ".json": return "application/json; charset=utf-8";
                case ".wasm": return "application/wasm";
                case ".svg": return "image/svg+xml";
                case ".png": return "image/png";
                case ".pdf": return "application/pdf";
                case ".txt": return "text/plain; charset=utf-8";
                default: return "application/octet-stream";
            }
        }
    }
}
