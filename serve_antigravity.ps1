param(
  [int]$Port = 8000,
  [int]$HttpsPort = 8443
)

$ErrorActionPreference = "Stop"
$Root = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot "dist"))

function Get-PrimaryLanIp {
  $candidates = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object {
      $_.IPAddress -notlike '127.*' -and
      $_.IPAddress -notlike '169.254.*' -and
      $_.InterfaceAlias -notlike '*vEthernet*' -and
      $_.InterfaceAlias -notlike '*Loopback*' -and
      $_.InterfaceAlias -notlike '*WSL*' -and
      $_.InterfaceAlias -notlike '*Docker*'
    }
  $wifi = $candidates | Where-Object { $_.InterfaceAlias -like '*Wi-Fi*' -or $_.InterfaceAlias -like '*Ethernet*' } | Select-Object -First 1
  if ($wifi) { return $wifi.IPAddress }
  $first = $candidates | Select-Object -First 1
  if ($first) { return $first.IPAddress }
  return "127.0.0.1"
}

$LanIp = Get-PrimaryLanIp

function Ensure-SanCertificate([string]$ip) {
  $existing = Get-ChildItem Cert:\CurrentUser\My -ErrorAction SilentlyContinue |
    Where-Object { $_.FriendlyName -eq 'SpatialLab-LAN-Dev' -and $_.NotAfter -gt (Get-Date).AddDays(7) -and $_.HasPrivateKey } |
    Sort-Object NotAfter -Descending |
    Select-Object -First 1
  if ($existing) {
    $sanExt = ($existing.Extensions | Where-Object { $_.Oid.Value -eq '2.5.29.17' })
    $sanText = if ($sanExt) { $sanExt.Format($false) } else { "" }
    if ($sanText -like "*$ip*") {
      return $existing
    }
  }
  $sanList = "DNS=localhost&IPAddress=127.0.0.1"
  if ($ip -and $ip -ne "127.0.0.1") {
    $sanList += "&IPAddress=$ip"
  }
  return New-SelfSignedCertificate `
    -Subject 'CN=SpatialLab-LAN' `
    -CertStoreLocation 'Cert:\CurrentUser\My' `
    -FriendlyName 'SpatialLab-LAN-Dev' `
    -NotAfter (Get-Date).AddYears(2) `
    -KeyAlgorithm RSA -KeyLength 2048 -HashAlgorithm SHA256 `
    -TextExtension @("2.5.29.17={text}$sanList")
}

$Cert = $null
try {
  $Cert = Ensure-SanCertificate -ip $LanIp
} catch {
  Write-Warning ("Could not create HTTPS certificate automatically: " + $_.Exception.Message)
}

$CSharpSource = @'
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Security;
using System.Net.Sockets;
using System.Security.Authentication;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

public sealed class CamRoomSlot {
    public readonly object Sync = new object();
    public byte[] FrameBytes;
    public long Seq;
    public long TimestampMs;
    public long LastViewerMs;
    public long LastSenderMs;
    public int Width;
    public int Height;
    public string Facing = "environment";
    public bool IsHd;
}

public sealed class SpatialDualServer {
    private readonly string _root;
    private readonly int _httpPort;
    private readonly int _httpsPort;
    private readonly string _lanIp;
    private readonly X509Certificate2 _cert;
    private readonly ConcurrentDictionary<string, CamRoomSlot> _rooms = new ConcurrentDictionary<string, CamRoomSlot>(StringComparer.OrdinalIgnoreCase);
    private readonly CancellationTokenSource _cts = new CancellationTokenSource();
    private readonly Dictionary<string, string> _mime = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase) {
        {".html", "text/html; charset=utf-8"},
        {".js", "text/javascript; charset=utf-8"},
        {".mjs", "text/javascript; charset=utf-8"},
        {".css", "text/css; charset=utf-8"},
        {".json", "application/json; charset=utf-8"},
        {".png", "image/png"},
        {".jpg", "image/jpeg"},
        {".jpeg", "image/jpeg"},
        {".webp", "image/webp"},
        {".mp4", "video/mp4"},
        {".svg", "image/svg+xml"},
        {".wasm", "application/wasm"},
        {".zip", "application/zip"},
        {".ply", "application/octet-stream"}
    };

    public SpatialDualServer(string root, int httpPort, int httpsPort, string lanIp, X509Certificate2 cert) {
        _root = Path.GetFullPath(root);
        _httpPort = httpPort;
        _httpsPort = httpsPort;
        _lanIp = string.IsNullOrEmpty(lanIp) ? "127.0.0.1" : lanIp;
        _cert = cert;
    }

    public void RunBlocking() {
        var httpListener = new TcpListener(IPAddress.Any, _httpPort);
        httpListener.Start(128);
        var tasks = new List<Task> { AcceptLoopAsync(httpListener, false, _cts.Token) };

        if (_cert != null && _httpsPort > 0) {
            var httpsListener = new TcpListener(IPAddress.Any, _httpsPort);
            httpsListener.Start(128);
            tasks.Add(AcceptLoopAsync(httpsListener, true, _cts.Token));
        }

        Task.WhenAll(tasks).GetAwaiter().GetResult();
    }

    private async Task AcceptLoopAsync(TcpListener listener, bool tls, CancellationToken ct) {
        while (!ct.IsCancellationRequested) {
            bool sleep = false;
            try {
                TcpClient client = await listener.AcceptTcpClientAsync().ConfigureAwait(false);
                client.NoDelay = true;
                var _ = Task.Run(() => HandleClientAsync(client, tls), ct);
            } catch {
                if (ct.IsCancellationRequested) break;
                sleep = true;
            }
            if (sleep) await Task.Delay(25).ConfigureAwait(false);
        }
    }

    private async Task HandleClientAsync(TcpClient client, bool tls) {
        using (client) {
            try {
                client.ReceiveTimeout = 12000;
                client.SendTimeout = 15000;
                Stream stream = client.GetStream();
                if (tls) {
                    var ssl = new SslStream(stream, false);
                    await ssl.AuthenticateAsServerAsync(_cert, false, SslProtocols.None, false).ConfigureAwait(false);
                    stream = ssl;
                }
                using (stream) {
                    await ProcessHttpRequestAsync(stream).ConfigureAwait(false);
                }
            } catch {
                // Ignore client aborts / TLS probe errors silently
            }
        }
    }

    private async Task ProcessHttpRequestAsync(Stream stream) {
        var headerBuf = new byte[32768];
        int totalRead = 0, headerEnd = -1;
        while (totalRead < headerBuf.Length) {
            int n = await stream.ReadAsync(headerBuf, totalRead, headerBuf.Length - totalRead).ConfigureAwait(false);
            if (n <= 0) break;
            int scanFrom = Math.Max(0, totalRead - 3);
            totalRead += n;
            for (int i = scanFrom; i <= totalRead - 4; i++) {
                if (headerBuf[i] == '\r' && headerBuf[i + 1] == '\n' && headerBuf[i + 2] == '\r' && headerBuf[i + 3] == '\n') {
                    headerEnd = i + 4;
                    break;
                }
            }
            if (headerEnd > 0) break;
        }
        if (headerEnd <= 0) return;

        string rawHeader = Encoding.ASCII.GetString(headerBuf, 0, headerEnd);
        string[] lines = rawHeader.Split(new[] { "\r\n" }, StringSplitOptions.RemoveEmptyEntries);
        if (lines.Length == 0) return;
        string[] reqParts = lines[0].Split(' ');
        if (reqParts.Length < 2) return;

        string method = reqParts[0].ToUpperInvariant();
        string fullUrl = reqParts[1];
        string pathOnly = fullUrl;
        string query = "";
        int qIdx = fullUrl.IndexOf('?');
        if (qIdx >= 0) {
            pathOnly = fullUrl.Substring(0, qIdx);
            query = fullUrl.Substring(qIdx + 1);
        }

        int contentLength = 0;
        bool expectContinue = false;
        for (int i = 1; i < lines.Length; i++) {
            int colon = lines[i].IndexOf(':');
            if (colon <= 0) continue;
            string name = lines[i].Substring(0, colon).Trim();
            string val = lines[i].Substring(colon + 1).Trim();
            if (name.Equals("Content-Length", StringComparison.OrdinalIgnoreCase)) {
                int.TryParse(val, out contentLength);
            } else if (name.Equals("Expect", StringComparison.OrdinalIgnoreCase) && val.IndexOf("100-continue", StringComparison.OrdinalIgnoreCase) >= 0) {
                expectContinue = true;
            }
        }

        if (expectContinue) {
            byte[] cont = Encoding.ASCII.GetBytes("HTTP/1.1 100 Continue\r\n\r\n");
            await stream.WriteAsync(cont, 0, cont.Length).ConfigureAwait(false);
            await stream.FlushAsync().ConfigureAwait(false);
        }

        byte[] body = null;
        if (contentLength > 0) {
            if (contentLength > 2500000) {
                await SendAsync(stream, 413, "Payload Too Large", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Frame too large"), null).ConfigureAwait(false);
                return;
            }
            body = new byte[contentLength];
            int already = Math.Min(contentLength, totalRead - headerEnd);
            if (already > 0) Buffer.BlockCopy(headerBuf, headerEnd, body, 0, already);
            int read = already;
            while (read < contentLength) {
                int n = await stream.ReadAsync(body, read, contentLength - read).ConfigureAwait(false);
                if (n <= 0) break;
                read += n;
            }
            if (read != contentLength) return;
        }

        if (method == "OPTIONS") {
            await SendAsync(stream, 204, "No Content", "text/plain", new byte[0], null).ConfigureAwait(false);
            return;
        }

        var qp = ParseQuery(query);
        string cleanPath = Uri.UnescapeDataString(pathOnly);

        if (cleanPath.Equals("/api/lan-info", StringComparison.OrdinalIgnoreCase)) {
            string json = string.Format(
                "{{\"hostIp\":\"{0}\",\"httpPort\":{1},\"httpsPort\":{2},\"httpsEnabled\":{3},\"phoneBridge\":true}}",
                EscapeJson(_lanIp), _httpPort, _httpsPort, (_cert != null ? "true" : "false")
            );
            await SendAsync(stream, 200, "OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(json), null).ConfigureAwait(false);
            return;
        }

        if (cleanPath.Equals("/api/cam/push", StringComparison.OrdinalIgnoreCase) && method == "POST") {
            string room = SanitizeRoom(GetParam(qp, "room", "default"));
            int w = 640, h = 480;
            int.TryParse(GetParam(qp, "w", "640"), out w);
            int.TryParse(GetParam(qp, "h", "480"), out h);
            string facing = GetParam(qp, "facing", "environment");
            bool isHd = GetParam(qp, "hd", "0") == "1";

            if (body == null || body.Length < 32) {
                await SendAsync(stream, 400, "Bad Request", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":false}"), null).ConfigureAwait(false);
                return;
            }

            long nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            var slot = _rooms.GetOrAdd(room, _ => new CamRoomSlot());
            long seq;
            bool pcActive;
            lock (slot.Sync) {
                slot.FrameBytes = body;
                slot.Seq++;
                seq = slot.Seq;
                slot.TimestampMs = nowMs;
                slot.LastSenderMs = nowMs;
                slot.Width = w;
                slot.Height = h;
                slot.Facing = facing;
                slot.IsHd = isHd;
                pcActive = (nowMs - slot.LastViewerMs) < 3500;
            }
            string resp = string.Format("{{\"ok\":true,\"seq\":{0},\"pcConnected\":{1}}}", seq, pcActive ? "true" : "false");
            await SendAsync(stream, 200, "OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(resp), null).ConfigureAwait(false);
            return;
        }

        if (cleanPath.Equals("/api/cam/latest", StringComparison.OrdinalIgnoreCase)) {
            string room = SanitizeRoom(GetParam(qp, "room", "default"));
            long after = 0;
            long.TryParse(GetParam(qp, "after", "0"), out after);
            var slot = _rooms.GetOrAdd(room, _ => new CamRoomSlot());

            long startMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            while (true) {
                long nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                byte[] frameCopy = null;
                long seq = 0, ts = 0;
                int w = 0, h = 0;
                string facing = "environment";
                bool hd = false;
                lock (slot.Sync) {
                    slot.LastViewerMs = nowMs;
                    if (slot.FrameBytes != null && slot.Seq > after) {
                        frameCopy = slot.FrameBytes;
                        seq = slot.Seq;
                        ts = slot.TimestampMs;
                        w = slot.Width;
                        h = slot.Height;
                        facing = slot.Facing;
                        hd = slot.IsHd;
                    }
                }
                if (frameCopy != null) {
                    var extra = new Dictionary<string, string> {
                        { "X-Cam-Seq", seq.ToString() },
                        { "X-Cam-Ts", ts.ToString() },
                        { "X-Cam-Width", w.ToString() },
                        { "X-Cam-Height", h.ToString() },
                        { "X-Cam-Facing", facing },
                        { "X-Cam-Hd", hd ? "1" : "0" },
                        { "Access-Control-Expose-Headers", "X-Cam-Seq, X-Cam-Ts, X-Cam-Width, X-Cam-Height, X-Cam-Facing, X-Cam-Hd" }
                    };
                    await SendAsync(stream, 200, "OK", "image/jpeg", frameCopy, extra).ConfigureAwait(false);
                    return;
                }
                if (nowMs - startMs >= 190) {
                    await SendAsync(stream, 204, "No Content", "text/plain", new byte[0], null).ConfigureAwait(false);
                    return;
                }
                await Task.Delay(8).ConfigureAwait(false);
            }
        }

        if (cleanPath.Equals("/api/cam/status", StringComparison.OrdinalIgnoreCase)) {
            string room = SanitizeRoom(GetParam(qp, "room", "default"));
            var slot = _rooms.GetOrAdd(room, _ => new CamRoomSlot());
            long nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            string statusJson;
            lock (slot.Sync) {
                bool senderAlive = slot.FrameBytes != null && (nowMs - slot.LastSenderMs) < 3500;
                bool viewerAlive = (nowMs - slot.LastViewerMs) < 3500;
                statusJson = string.Format(
                    "{{\"senderConnected\":{0},\"viewerConnected\":{1},\"seq\":{2},\"width\":{3},\"height\":{4}}}",
                    senderAlive ? "true" : "false", viewerAlive ? "true" : "false", slot.Seq, slot.Width, slot.Height
                );
            }
            await SendAsync(stream, 200, "OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(statusJson), null).ConfigureAwait(false);
            return;
        }

        string relPath = cleanPath.TrimStart('/').Replace('/', Path.DirectorySeparatorChar);
        if (string.IsNullOrWhiteSpace(relPath)) relPath = "index.html";
        string fullPath = Path.GetFullPath(Path.Combine(_root, relPath));
        if (!fullPath.StartsWith(_root, StringComparison.OrdinalIgnoreCase)) {
            await SendAsync(stream, 403, "Forbidden", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("403 Forbidden"), null).ConfigureAwait(false);
            return;
        }
        if (Directory.Exists(fullPath)) fullPath = Path.Combine(fullPath, "index.html");
        if (!File.Exists(fullPath)) {
            await SendAsync(stream, 404, "Not Found", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("404 Not Found: " + relPath), null).ConfigureAwait(false);
            return;
        }

        string ext = Path.GetExtension(fullPath);
        string ctype;
        if (!_mime.TryGetValue(ext, out ctype)) ctype = "application/octet-stream";
        byte[] fileBytes = File.ReadAllBytes(fullPath);
        await SendAsync(stream, 200, "OK", ctype, fileBytes, null).ConfigureAwait(false);
    }

    private async Task SendAsync(Stream stream, int code, string reason, string contentType, byte[] body, Dictionary<string, string> extraHeaders) {
        var sb = new StringBuilder();
        sb.AppendFormat("HTTP/1.1 {0} {1}\r\n", code, reason);
        sb.AppendFormat("Content-Type: {0}\r\n", contentType);
        sb.AppendFormat("Content-Length: {0}\r\n", body.Length);
        sb.Append("Cache-Control: no-store\r\n");
        sb.Append("Access-Control-Allow-Origin: *\r\n");
        sb.Append("Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n");
        sb.Append("Access-Control-Allow-Headers: Content-Type\r\n");
        if (extraHeaders != null) {
            foreach (var kv in extraHeaders) sb.AppendFormat("{0}: {1}\r\n", kv.Key, kv.Value);
        }
        sb.Append("Connection: close\r\n\r\n");
        byte[] head = Encoding.ASCII.GetBytes(sb.ToString());
        await stream.WriteAsync(head, 0, head.Length).ConfigureAwait(false);
        if (body.Length > 0) await stream.WriteAsync(body, 0, body.Length).ConfigureAwait(false);
        await stream.FlushAsync().ConfigureAwait(false);
    }

    private static Dictionary<string, string> ParseQuery(string q) {
        var dict = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        if (string.IsNullOrEmpty(q)) return dict;
        foreach (string part in q.Split('&')) {
            int eq = part.IndexOf('=');
            if (eq <= 0) continue;
            string k = Uri.UnescapeDataString(part.Substring(0, eq));
            string v = Uri.UnescapeDataString(part.Substring(eq + 1));
            dict[k] = v;
        }
        return dict;
    }

    private static string GetParam(Dictionary<string, string> q, string k, string defVal) {
        string v;
        return q.TryGetValue(k, out v) && !string.IsNullOrEmpty(v) ? v : defVal;
    }

    private static string SanitizeRoom(string s) {
        var sb = new StringBuilder();
        foreach (char ch in s) {
            if (char.IsLetterOrDigit(ch) || ch == '-' || ch == '_') sb.Append(ch);
            if (sb.Length >= 32) break;
        }
        return sb.Length > 0 ? sb.ToString() : "default";
    }

    private static string EscapeJson(string s) {
        return (s ?? "").Replace("\\", "\\\\").Replace("\"", "\\\"");
    }
}
'@

Add-Type -TypeDefinition $CSharpSource -ReferencedAssemblies System.dll, System.Core.dll

Write-Host "Spatial Lab V18 Dual Server:"
Write-Host ("  PC Studio (HTTP):   http://127.0.0.1:$Port/")
if ($Cert) {
  Write-Host ("  Phone HTTPS (LAN):  https://${LanIp}:$HttpsPort/phone-cam.html")
  Write-Host ("  Mobile Studio:      https://${LanIp}:$HttpsPort/")
}
Write-Host "Serving directory: $Root"

$Server = New-Object SpatialDualServer($Root, $Port, $HttpsPort, $LanIp, $Cert)
$Server.RunBlocking()
