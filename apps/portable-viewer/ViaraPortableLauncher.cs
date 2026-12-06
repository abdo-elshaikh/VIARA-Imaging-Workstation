using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;

namespace ViaraPortableViewer
{
    /// <summary>
    /// Zero-install, offline, 127.0.0.1-only read-only launcher for VIARA Portable Viewer on CD/DVD/USB.
    /// No network access, no PACS credentials, no login, no telemetry, no autorun.
    /// </summary>
    internal static class Program
    {
        private static string _mediaRoot = "";
        private static volatile bool _running = true;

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
            }

            if (string.IsNullOrEmpty(_mediaRoot))
            {
                string exeDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\', '/');
                DirectoryInfo parent = Directory.GetParent(exeDir);
                _mediaRoot = (parent != null && File.Exists(Path.Combine(parent.FullName, "DICOMDIR")))
                    ? parent.FullName
                    : exeDir;
            }

            int port = requestedPort > 0 ? requestedPort : FindFreeLoopbackPort();
            string baseUrl = "http://127.0.0.1:" + port + "/";
            string viewerUrl = baseUrl + "VIEWER/index.html?mode=portable";

            var listener = new HttpListener();
            listener.Prefixes.Add(baseUrl);
            try
            {
                listener.Start();
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("[VIARA Portable] Failed to bind local loopback server: " + ex.Message);
                return 1;
            }

            Console.WriteLine("VIARA_PORTABLE_READY " + viewerUrl);
            Console.WriteLine("Media root: " + _mediaRoot);
            Console.WriteLine("Offline mode: 127.0.0.1 loopback only (no network, no login, no telemetry). Press Ctrl+C to close.");

            Console.CancelKeyPress += (s, e) =>
            {
                e.Cancel = true;
                _running = false;
                try { listener.Stop(); } catch { }
            };

            if (!noBrowser)
            {
                try
                {
                    Process.Start(new ProcessStartInfo(viewerUrl) { UseShellExecute = true });
                }
                catch { }
            }

            while (_running && listener.IsListening)
            {
                HttpListenerContext ctx;
                try
                {
                    ctx = listener.GetContext();
                }
                catch
                {
                    break;
                }
                ThreadPool.QueueUserWorkItem(_ => HandleRequest(ctx));
            }
            return 0;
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

                if (req.HttpMethod != "GET" && req.HttpMethod != "HEAD")
                {
                    res.StatusCode = 405;
                    res.Close();
                    return;
                }

                string rawPath = Uri.UnescapeDataString(req.Url.AbsolutePath ?? "/");
                if (rawPath == "/" || rawPath == "/index.html")
                {
                    rawPath = "/VIEWER/index.html";
                }

                if (rawPath == "/api/portable-manifest.json")
                {
                    ServePortableManifest(res);
                    return;
                }

                string rel = rawPath.TrimStart('/').Replace('/', Path.DirectorySeparatorChar);
                string full = Path.GetFullPath(Path.Combine(_mediaRoot, rel));
                string rootWithSep = _mediaRoot.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
                if (!full.StartsWith(rootWithSep, StringComparison.OrdinalIgnoreCase) || !File.Exists(full))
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
