using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Security.Cryptography;
using System.Text;
using System.Threading;

namespace ViaraDiscBurner
{
    internal static class Program
    {
        private const int FsiFileSystemISO9660 = 1;
        private const int FsiFileSystemJoliet = 2;
        private const int FsiFileSystemUDF = 4;
        private const int SectorSize = 2048;

        private static volatile bool _cancelRequested = false;

        [STAThread]
        private static int Main(string[] args)
        {
            Console.OutputEncoding = Encoding.UTF8;
            if (args == null || args.Length == 0)
            {
                WriteJsonError("USAGE", "Commands: list-drives | media-info <uniqueId> | create-iso <sourceDir> <isoPath> <volumeLabel> | burn-dir <uniqueId> <sourceDir> <volumeLabel> <speedKbps> <finalize> | burn-iso <uniqueId> <isoPath> <speedKbps> <finalize> | eject <uniqueId>");
                return 2;
            }

            StartStdinCancelWatcher();

            try
            {
                string cmd = args[0].Trim().ToLowerInvariant();
                switch (cmd)
                {
                    case "list-drives":
                        return CmdListDrives();
                    case "media-info":
                        if (args.Length < 2) { WriteJsonError("USAGE", "media-info requires <uniqueId>"); return 2; }
                        return CmdMediaInfo(args[1]);
                    case "create-iso":
                        if (args.Length < 4) { WriteJsonError("USAGE", "create-iso requires <sourceDir> <isoPath> <volumeLabel>"); return 2; }
                        return CmdCreateIso(args[1], args[2], args[3]);
                    case "burn-dir":
                        if (args.Length < 6) { WriteJsonError("USAGE", "burn-dir requires <uniqueId> <sourceDir> <volumeLabel> <speedKbps> <finalize>"); return 2; }
                        return CmdBurnDir(args[1], args[2], args[3], ParseInt(args[4], 0), ParseBool(args[5], true));
                    case "burn-iso":
                        if (args.Length < 5) { WriteJsonError("USAGE", "burn-iso requires <uniqueId> <isoPath> <speedKbps> <finalize>"); return 2; }
                        return CmdBurnIso(args[1], args[2], ParseInt(args[3], 0), ParseBool(args[4], true));
                    case "eject":
                        if (args.Length < 2) { WriteJsonError("USAGE", "eject requires <uniqueId>"); return 2; }
                        return CmdEject(args[1]);
                    default:
                        WriteJsonError("UNKNOWN_COMMAND", "Unsupported command: " + cmd);
                        return 2;
                }
            }
            catch (COMException comEx)
            {
                WriteJsonError("IMAPI_COM_ERROR", string.Format("HRESULT=0x{0:X8}: {1}", comEx.ErrorCode, comEx.Message));
                return 1;
            }
            catch (Exception ex)
            {
                WriteJsonError("UNEXPECTED_ERROR", ex.Message);
                return 1;
            }
        }

        private static void StartStdinCancelWatcher()
        {
            Thread t = new Thread(() =>
            {
                try
                {
                    string line;
                    while ((line = Console.ReadLine()) != null)
                    {
                        if (line.Trim().Equals("CANCEL", StringComparison.OrdinalIgnoreCase))
                        {
                            _cancelRequested = true;
                            break;
                        }
                    }
                }
                catch { }
            });
            t.IsBackground = true;
            t.Start();
        }

        private static int CmdListDrives()
        {
            dynamic master = CreateComObject("IMAPI2.MsftDiscMaster2");
            var drives = new List<string>();
            bool supported = false;
            try
            {
                supported = (bool)master.IsSupportedEnvironment;
            }
            catch { supported = false; }

            int count = 0;
            try { count = (int)master.Count; } catch { count = 0; }

            for (int i = 0; i < count; i++)
            {
                string uniqueId = (string)master[i];
                drives.Add(InspectRecorderJson(uniqueId));
            }

            Console.WriteLine("{\"ok\":true,\"imapiSupported\":" + (supported ? "true" : "false") + ",\"drives\":[" + string.Join(",", drives.ToArray()) + "]}");
            return 0;
        }

        private static int CmdMediaInfo(string uniqueId)
        {
            Console.WriteLine("{\"ok\":true,\"drive\":" + InspectRecorderJson(uniqueId) + "}");
            return 0;
        }

        private static string InspectRecorderJson(string uniqueId)
        {
            dynamic recorder = CreateComObject("IMAPI2.MsftDiscRecorder2");
            recorder.InitializeDiscRecorder(uniqueId);

            string vendor = SafeStr(() => (string)recorder.VendorId).Trim();
            string product = SafeStr(() => (string)recorder.ProductId).Trim();
            string revision = SafeStr(() => (string)recorder.ProductRevision).Trim();
            string driveLetter = "";
            try
            {
                object[] paths = (object[])recorder.VolumePathNames;
                if (paths != null && paths.Length > 0 && paths[0] != null)
                {
                    driveLetter = paths[0].ToString().TrimEnd('\\');
                }
            }
            catch { }

            bool supportsWrite = false;
            bool mediaLoaded = false;
            bool mediaBlank = false;
            bool mediaWritable = false;
            string mediaType = "NONE";
            long freeSectors = 0;
            long totalSectors = 0;
            var speeds = new List<string>();

            try
            {
                dynamic formatData = CreateComObject("IMAPI2.MsftDiscFormat2Data");
                supportsWrite = (bool)formatData.IsRecorderSupported(recorder);
                formatData.Recorder = recorder;
                formatData.ClientName = "VIARA_MEDIA";

                try
                {
                    int currentMedia = (int)formatData.CurrentPhysicalMediaType;
                    mediaType = MapImapiMediaType(currentMedia);
                    mediaLoaded = currentMedia != 0;
                }
                catch { mediaLoaded = false; }

                if (mediaLoaded)
                {
                    try { mediaBlank = (bool)formatData.MediaHeuristicallyBlank || (bool)formatData.MediaPhysicallyBlank; } catch { }
                    try { mediaWritable = (bool)formatData.IsCurrentMediaSupported(recorder) && !((bool)formatData.MediaPhysicallyBlank == false && Convert.ToInt64(formatData.FreeSectorsOnMedia) <= 0); } catch { }
                    try { freeSectors = Convert.ToInt64(formatData.FreeSectorsOnMedia); } catch { }
                    try { totalSectors = Convert.ToInt64(formatData.TotalSectorsOnMedia); } catch { }
                    try
                    {
                        object[] rawSpeeds = (object[])formatData.SupportedWriteSpeeds;
                        if (rawSpeeds != null)
                        {
                            foreach (object s in rawSpeeds)
                            {
                                long sp = Convert.ToInt64(s);
                                if (sp > 0) speeds.Add(sp.ToString());
                            }
                        }
                    }
                    catch { }
                }
            }
            catch { }

            long freeBytes = freeSectors * SectorSize;
            long totalBytes = totalSectors * SectorSize;

            return "{"
                + "\"uniqueId\":" + JsonStr(uniqueId)
                + ",\"driveLetter\":" + JsonStr(driveLetter)
                + ",\"vendorId\":" + JsonStr(vendor)
                + ",\"productId\":" + JsonStr(product)
                + ",\"productRevision\":" + JsonStr(revision)
                + ",\"displayName\":" + JsonStr(((vendor + " " + product).Trim() + (string.IsNullOrEmpty(driveLetter) ? "" : " (" + driveLetter + ")")).Trim())
                + ",\"supportsWrite\":" + (supportsWrite ? "true" : "false")
                + ",\"mediaLoaded\":" + (mediaLoaded ? "true" : "false")
                + ",\"mediaType\":" + JsonStr(mediaType)
                + ",\"mediaBlank\":" + (mediaBlank ? "true" : "false")
                + ",\"mediaWritable\":" + (mediaWritable ? "true" : "false")
                + ",\"freeSectors\":" + freeSectors
                + ",\"totalSectors\":" + totalSectors
                + ",\"freeBytes\":" + freeBytes
                + ",\"totalBytes\":" + totalBytes
                + ",\"supportedWriteSpeedsSectorsPerSec\":[" + string.Join(",", speeds.ToArray()) + "]"
                + "}";
        }

        private static int CmdCreateIso(string sourceDir, string isoPath, string volumeLabel)
        {
            if (!Directory.Exists(sourceDir))
            {
                WriteJsonError("SOURCE_NOT_FOUND", "Source directory does not exist: " + sourceDir);
                return 1;
            }
            string outDir = Path.GetDirectoryName(Path.GetFullPath(isoPath));
            if (!string.IsNullOrEmpty(outDir) && !Directory.Exists(outDir))
            {
                Directory.CreateDirectory(outDir);
            }

            string cleanLabel = SanitizeVolumeLabel(volumeLabel);
            EmitProgress("PREPARING_MEDIA", 5, "Creating ISO9660+Joliet+UDF filesystem image via IMAPI2FS");

            dynamic fsi = CreateComObject("IMAPI2FS.MsftFileSystemImage");
            fsi.FileSystemsToCreate = FsiFileSystemISO9660 | FsiFileSystemJoliet | FsiFileSystemUDF;
            fsi.VolumeName = cleanLabel;
            fsi.UDFRevision = 0x102;
            fsi.FreeMediaBlocks = 12219392; // Up to 25GB BD-R capacity for ISO generation
            fsi.Root.AddTree(Path.GetFullPath(sourceDir), false);

            dynamic result = fsi.CreateResultImage();
            IStream comStream = (IStream)result.ImageStream;
            long totalBlocks = Convert.ToInt64(result.TotalBlocks);
            long totalBytes = totalBlocks * SectorSize;

            long written = 0;
            byte[] buffer = new byte[256 * 1024];
            IntPtr bytesReadPtr = Marshal.AllocCoTaskMem(sizeof(int));
            try
            {
                using (FileStream fs = new FileStream(isoPath, FileMode.Create, FileAccess.Write, FileShare.None))
                using (SHA256 sha = SHA256.Create())
                {
                    while (true)
                    {
                        if (_cancelRequested)
                        {
                            WriteJsonError("CANCELLED", "ISO creation cancelled by user");
                            return 3;
                        }
                        comStream.Read(buffer, buffer.Length, bytesReadPtr);
                        int read = Marshal.ReadInt32(bytesReadPtr);
                        if (read <= 0) break;
                        fs.Write(buffer, 0, read);
                        sha.TransformBlock(buffer, 0, read, null, 0);
                        written += read;
                        int pct = totalBytes > 0 ? (int)Math.Min(99, (written * 100L) / totalBytes) : 50;
                        EmitProgress("PREPARING_MEDIA", pct, "Writing ISO sectors");
                    }
                    sha.TransformFinalBlock(new byte[0], 0, 0);
                    string hashHex = BytesToHex(sha.Hash);
                    EmitProgress("PREPARING_MEDIA", 100, "ISO image finalized");
                    Console.WriteLine("{\"ok\":true,\"isoPath\":" + JsonStr(Path.GetFullPath(isoPath)) + ",\"volumeLabel\":" + JsonStr(cleanLabel) + ",\"sizeBytes\":" + written + ",\"totalBlocks\":" + totalBlocks + ",\"sha256\":" + JsonStr(hashHex) + "}");
                    return 0;
                }
            }
            finally
            {
                Marshal.FreeCoTaskMem(bytesReadPtr);
            }
        }

        private static int CmdBurnDir(string uniqueId, string sourceDir, string volumeLabel, int speedSectorsPerSec, bool finalize)
        {
            if (!Directory.Exists(sourceDir))
            {
                WriteJsonError("SOURCE_NOT_FOUND", "Source directory does not exist: " + sourceDir);
                return 1;
            }

            dynamic recorder = CreateComObject("IMAPI2.MsftDiscRecorder2");
            recorder.InitializeDiscRecorder(uniqueId);
            dynamic formatData = CreateComObject("IMAPI2.MsftDiscFormat2Data");
            formatData.Recorder = recorder;
            formatData.ClientName = "VIARA_MEDIA";
            formatData.ForceMediaToBeClosed = finalize;

            if (!(bool)formatData.IsCurrentMediaSupported(recorder))
            {
                WriteJsonError("MEDIA_REQUIRED", "No supported writable blank optical disc is loaded in the selected recorder");
                return 4;
            }
            if (!((bool)formatData.MediaHeuristicallyBlank || (bool)formatData.MediaPhysicallyBlank))
            {
                WriteJsonError("MEDIA_NOT_BLANK", "Loaded optical disc is not blank; VIARA will never overwrite existing discs automatically");
                return 5;
            }

            if (speedSectorsPerSec > 0)
            {
                try { formatData.SetWriteSpeed(speedSectorsPerSec, false); } catch { }
            }

            recorder.AcquireExclusiveAccess(false, "VIARA_MEDIA");
            try
            {
                EmitProgress("PREPARING_MEDIA", 10, "Building optical filesystem image for loaded media");
                dynamic fsi = CreateComObject("IMAPI2FS.MsftFileSystemImage");
                fsi.ChooseImageDefaults(recorder);
                fsi.VolumeName = SanitizeVolumeLabel(volumeLabel);
                fsi.Root.AddTree(Path.GetFullPath(sourceDir), false);

                dynamic result = fsi.CreateResultImage();
                IStream imageStream = (IStream)result.ImageStream;
                long totalBlocks = Convert.ToInt64(result.TotalBlocks);
                long freeSectors = Convert.ToInt64(formatData.FreeSectorsOnMedia);
                if (totalBlocks > freeSectors)
                {
                    WriteJsonError("INSUFFICIENT_CAPACITY", string.Format("Image requires {0} sectors but media only has {1} free sectors", totalBlocks, freeSectors));
                    return 6;
                }

                EmitProgress("BURNING", 15, "Writing optical media via IMAPI 2.0");
                formatData.Write(imageStream);
                EmitProgress("FINALIZING", 100, "Optical disc write & finalization completed");
                Console.WriteLine("{\"ok\":true,\"uniqueId\":" + JsonStr(uniqueId) + ",\"totalBlocks\":" + totalBlocks + ",\"finalized\":" + (finalize ? "true" : "false") + "}");
                return 0;
            }
            finally
            {
                try { recorder.ReleaseExclusiveAccess(); } catch { }
            }
        }

        private static int CmdBurnIso(string uniqueId, string isoPath, int speedSectorsPerSec, bool finalize)
        {
            if (!File.Exists(isoPath))
            {
                WriteJsonError("ISO_NOT_FOUND", "ISO image not found: " + isoPath);
                return 1;
            }

            dynamic recorder = CreateComObject("IMAPI2.MsftDiscRecorder2");
            recorder.InitializeDiscRecorder(uniqueId);
            dynamic formatData = CreateComObject("IMAPI2.MsftDiscFormat2Data");
            formatData.Recorder = recorder;
            formatData.ClientName = "VIARA_MEDIA";
            formatData.ForceMediaToBeClosed = finalize;

            if (!(bool)formatData.IsCurrentMediaSupported(recorder))
            {
                WriteJsonError("MEDIA_REQUIRED", "No supported writable optical disc loaded in the selected recorder");
                return 4;
            }
            if (!((bool)formatData.MediaHeuristicallyBlank || (bool)formatData.MediaPhysicallyBlank))
            {
                WriteJsonError("MEDIA_NOT_BLANK", "Loaded optical disc is not blank; refusing automatic overwrite");
                return 5;
            }
            if (speedSectorsPerSec > 0)
            {
                try { formatData.SetWriteSpeed(speedSectorsPerSec, false); } catch { }
            }

            IStream isoStream;
            int hr = SHCreateStreamOnFileEx(Path.GetFullPath(isoPath), 0x00000020 /* STGM_READ | STGM_SHARE_DENY_WRITE */, 0x80, false, null, out isoStream);
            if (hr != 0) Marshal.ThrowExceptionForHR(hr);

            recorder.AcquireExclusiveAccess(false, "VIARA_MEDIA");
            try
            {
                EmitProgress("BURNING", 10, "Burning ISO image via IMAPI 2.0");
                formatData.Write(isoStream);
                EmitProgress("FINALIZING", 100, "ISO burn & finalization completed");
                Console.WriteLine("{\"ok\":true,\"uniqueId\":" + JsonStr(uniqueId) + ",\"isoPath\":" + JsonStr(Path.GetFullPath(isoPath)) + ",\"finalized\":" + (finalize ? "true" : "false") + "}");
                return 0;
            }
            finally
            {
                try { recorder.ReleaseExclusiveAccess(); } catch { }
                try { Marshal.ReleaseComObject(isoStream); } catch { }
            }
        }

        private static int CmdEject(string uniqueId)
        {
            dynamic recorder = CreateComObject("IMAPI2.MsftDiscRecorder2");
            recorder.InitializeDiscRecorder(uniqueId);
            recorder.EjectMedia();
            Console.WriteLine("{\"ok\":true,\"ejected\":true,\"uniqueId\":" + JsonStr(uniqueId) + "}");
            return 0;
        }

        [DllImport("shlwapi.dll", CharSet = CharSet.Unicode)]
        private static extern int SHCreateStreamOnFileEx(
            string pszFile,
            uint grfMode,
            uint dwAttributes,
            bool fCreate,
            IStream pstmTemplate,
            out IStream ppstm);

        private static object CreateComObject(string progId)
        {
            Type t = Type.GetTypeFromProgID(progId, true);
            return Activator.CreateInstance(t);
        }

        private static string MapImapiMediaType(int code)
        {
            switch (code)
            {
                case 0: return "NONE";
                case 1: return "CD-ROM";
                case 2: return "CD-R";
                case 3: return "CD-RW";
                case 4: return "DVD-ROM";
                case 5: return "DVD-RAM";
                case 6: return "DVD+R";
                case 7: return "DVD+RW";
                case 8: return "DVD+R DL";
                case 9: return "DVD-R";
                case 10: return "DVD-RW";
                case 11: return "DVD-R DL";
                case 18: return "BD-ROM";
                case 19: return "BD-R";
                case 20: return "BD-RE";
                default: return "OPTICAL_" + code;
            }
        }

        private static string SanitizeVolumeLabel(string raw)
        {
            if (string.IsNullOrWhiteSpace(raw)) return "VIARA_MEDIA";
            var sb = new StringBuilder();
            foreach (char c in raw.ToUpperInvariant())
            {
                if ((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_') sb.Append(c);
                if (sb.Length >= 16) break;
            }
            return sb.Length > 0 ? sb.ToString() : "VIARA_MEDIA";
        }

        private static void EmitProgress(string stage, int percent, string message)
        {
            Console.WriteLine("{\"event\":\"progress\",\"stage\":" + JsonStr(stage) + ",\"percent\":" + percent + ",\"message\":" + JsonStr(message) + "}");
        }

        private static void WriteJsonError(string code, string message)
        {
            Console.WriteLine("{\"ok\":false,\"code\":" + JsonStr(code) + ",\"error\":" + JsonStr(message) + "}");
        }

        private static string SafeStr(Func<string> getter)
        {
            try { return getter() ?? ""; } catch { return ""; }
        }

        private static int ParseInt(string s, int fallback)
        {
            int v;
            return int.TryParse(s, out v) ? v : fallback;
        }

        private static bool ParseBool(string s, bool fallback)
        {
            bool v;
            return bool.TryParse(s, out v) ? v : fallback;
        }

        private static string BytesToHex(byte[] bytes)
        {
            var sb = new StringBuilder(bytes.Length * 2);
            foreach (byte b in bytes) sb.Append(b.ToString("x2"));
            return sb.ToString();
        }

        private static string JsonStr(string value)
        {
            if (value == null) return "\"\"";
            var sb = new StringBuilder(value.Length + 2);
            sb.Append('"');
            foreach (char c in value)
            {
                switch (c)
                {
                    case '\\': sb.Append("\\\\"); break;
                    case '"': sb.Append("\\\""); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < 0x20) sb.AppendFormat("\\u{0:x4}", (int)c);
                        else sb.Append(c);
                        break;
                }
            }
            sb.Append('"');
            return sb.ToString();
        }
    }
}
