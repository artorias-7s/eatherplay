using System.Diagnostics;
using System.Net.Http.Headers;
using System.Reflection;
using System.Text.Json;
using AetherPlay.Core.Models;
using AetherPlay.Core.Security;
using AetherPlay.Services.Abstractions;
using Microsoft.Extensions.Logging;

namespace AetherPlay.Infrastructure.Services;

public sealed class GitHubReleasesUpdaterService : IGitHubUpdaterService
{
    private readonly HttpClient _http;
    private readonly ILogger<GitHubReleasesUpdaterService> _logger;
    private readonly string _downloadsDir;
    private SystemUpdaterState _state;

    public SystemUpdaterState CurrentState => _state;
    public event EventHandler<SystemUpdaterState>? StateChanged;

    public GitHubReleasesUpdaterService(HttpClient http, ILogger<GitHubReleasesUpdaterService> logger)
    {
        _http = http;
        _logger = logger;
        _downloadsDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "AetherPlay",
            "updates");

        var asmVer = Assembly.GetEntryAssembly()?.GetName().Version;
        var currentVer = asmVer is not null ? $"{asmVer.Major}.{asmVer.Minor}.{Math.Max(0, asmVer.Build)}" : "2.4.0";
        _state = new SystemUpdaterState { CurrentVersion = currentVer };
    }

    public static bool IsNewerVersion(string currentVersion, string candidateTag)
    {
        if (!TryParseSemVer(currentVersion, out var cur) || !TryParseSemVer(candidateTag, out var next))
        {
            return false;
        }

        return next > cur;
    }

    public static bool TryParseSemVer(string? raw, out Version parsed)
    {
        var clean = (raw ?? string.Empty).Trim().TrimStart('v', 'V');
        var dashIdx = clean.IndexOf('-');
        if (dashIdx >= 0) clean = clean[..dashIdx];
        if (Version.TryParse(clean, out var ver))
        {
            parsed = new Version(ver.Major, Math.Max(0, ver.Minor), Math.Max(0, ver.Build));
            return true;
        }

        parsed = new Version(0, 0, 0);
        return false;
    }

    public async Task<SystemUpdaterState> CheckForUpdatesAsync(CancellationToken cancellationToken = default)
    {
        Publish(_state with
        {
            Status = UpdaterStatus.Checking,
            Message = "Checking GitHub Releases for updates...",
        });

        try
        {
            var url = $"https://api.github.com/repos/{AppConstants.GitHubOwner}/{AppConstants.GitHubRepo}/releases/latest";
            using var req = new HttpRequestMessage(HttpMethod.Get, url);
            req.Headers.UserAgent.Add(new ProductInfoHeaderValue("AetherPlay", _state.CurrentVersion));
            req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/vnd.github+json"));

            using var res = await _http.SendAsync(req, cancellationToken);
            if (!res.IsSuccessStatusCode)
            {
                var errMsg = (int)res.StatusCode == 404
                    ? "No published Windows release found on GitHub Releases yet."
                    : $"GitHub Releases returned HTTP {(int)res.StatusCode}.";
                return Publish(_state with
                {
                    Status = UpdaterStatus.Error,
                    Message = errMsg,
                });
            }

            await using var stream = await res.Content.ReadAsStreamAsync(cancellationToken);
            using var doc = await JsonDocument.ParseAsync(stream, cancellationToken: cancellationToken);
            var root = doc.RootElement;

            var tagName = root.TryGetProperty("tag_name", out var tagEl) ? tagEl.GetString() ?? string.Empty : string.Empty;
            var latestVer = tagName.TrimStart('v', 'V');
            var htmlUrl = root.TryGetProperty("html_url", out var htmlEl) ? htmlEl.GetString() : null;
            var notes = root.TryGetProperty("body", out var bodyEl) ? bodyEl.GetString() : null;

            string? installerUrl = null;
            if (root.TryGetProperty("assets", out var assetsEl) && assetsEl.ValueKind == JsonValueKind.Array)
            {
                foreach (var asset in assetsEl.EnumerateArray())
                {
                    var name = asset.TryGetProperty("name", out var n) ? n.GetString() ?? string.Empty : string.Empty;
                    var dl = asset.TryGetProperty("browser_download_url", out var d) ? d.GetString() : null;
                    if (string.IsNullOrWhiteSpace(dl)) continue;

                    if (name.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) ||
                        name.EndsWith(".msix", StringComparison.OrdinalIgnoreCase) ||
                        name.EndsWith(".msixbundle", StringComparison.OrdinalIgnoreCase))
                    {
                        installerUrl = dl;
                        if (name.Contains("setup", StringComparison.OrdinalIgnoreCase) ||
                            name.Contains("x64", StringComparison.OrdinalIgnoreCase))
                        {
                            break;
                        }
                    }
                }
            }

            if (IsNewerVersion(_state.CurrentVersion, latestVer))
            {
                return Publish(_state with
                {
                    Status = UpdaterStatus.UpdateAvailable,
                    LatestVersion = latestVer,
                    ReleaseNotes = notes,
                    ReleaseHtmlUrl = htmlUrl,
                    InstallerDownloadUrl = installerUrl,
                    Message = $"Update v{latestVer} available on GitHub Releases.",
                });
            }

            return Publish(_state with
            {
                Status = UpdaterStatus.UpToDate,
                LatestVersion = string.IsNullOrWhiteSpace(latestVer) ? _state.CurrentVersion : latestVer,
                ReleaseNotes = notes,
                ReleaseHtmlUrl = htmlUrl,
                Message = $"AetherPlay is up to date (v{_state.CurrentVersion}).",
            });
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "GitHub update check failed");
            return Publish(_state with
            {
                Status = UpdaterStatus.Error,
                Message = $"Unable to reach GitHub Releases: {ex.Message}",
            });
        }
    }

    public async Task<SystemUpdaterState> DownloadLatestInstallerAsync(CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(_state.InstallerDownloadUrl) ||
            !Uri.TryCreate(_state.InstallerDownloadUrl, UriKind.Absolute, out var uri) ||
            uri.Scheme != Uri.UriSchemeHttps)
        {
            return Publish(_state with
            {
                Status = UpdaterStatus.Error,
                Message = "No downloadable Windows installer asset found on the release.",
            });
        }

        try
        {
            Directory.CreateDirectory(_downloadsDir);
            var fileName = Path.GetFileName(uri.AbsolutePath);
            if (string.IsNullOrWhiteSpace(fileName)) fileName = $"AetherPlay-Setup-{_state.LatestVersion}.exe";
            var destPath = Path.Combine(_downloadsDir, fileName);

            using var req = new HttpRequestMessage(HttpMethod.Get, uri);
            req.Headers.UserAgent.Add(new ProductInfoHeaderValue("AetherPlay", _state.CurrentVersion));
            using var res = await _http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, cancellationToken);
            res.EnsureSuccessStatusCode();

            var totalBytes = res.Content.Headers.ContentLength ?? -1L;
            await using var remoteStream = await res.Content.ReadAsStreamAsync(cancellationToken);
            await using var localStream = File.Create(destPath);

            var buffer = new byte[65536];
            long received = 0;
            var lastPct = -1;

            while (true)
            {
                var read = await remoteStream.ReadAsync(buffer, cancellationToken);
                if (read <= 0) break;
                await localStream.WriteAsync(buffer.AsMemory(0, read), cancellationToken);
                received += read;

                var pct = totalBytes > 0 ? (int)Math.Clamp(received * 100 / totalBytes, 0, 100) : 0;
                if (pct != lastPct)
                {
                    lastPct = pct;
                    Publish(_state with
                    {
                        Status = UpdaterStatus.Downloading,
                        Percent = pct,
                        Message = $"Downloading update v{_state.LatestVersion}... ({pct}%)",
                    });
                }
            }

            return Publish(_state with
            {
                Status = UpdaterStatus.Downloaded,
                Percent = 100,
                LocalInstallerPath = destPath,
                Message = $"Update v{_state.LatestVersion} downloaded and ready to install.",
            });
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Installer download failed");
            return Publish(_state with
            {
                Status = UpdaterStatus.Error,
                Message = $"Update download failed: {ex.Message}",
            });
        }
    }

    public bool LaunchDownloadedInstaller()
    {
        if (string.IsNullOrWhiteSpace(_state.LocalInstallerPath) || !File.Exists(_state.LocalInstallerPath))
        {
            return false;
        }

        Process.Start(new ProcessStartInfo(_state.LocalInstallerPath)
        {
            UseShellExecute = true,
        });
        return true;
    }

    private SystemUpdaterState Publish(SystemUpdaterState next)
    {
        _state = next;
        StateChanged?.Invoke(this, next);
        return next;
    }
}
