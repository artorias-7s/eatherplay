using System.Text.Json;
using System.Text.RegularExpressions;
using AetherPlay.Core.Models;
using AetherPlay.Core.Security;
using AetherPlay.Services.Abstractions;
using Microsoft.Win32;

namespace AetherPlay.Infrastructure.Services;

public sealed partial class GameScannerService : IGameScannerService
{
    private const long SteamId64Base = 76561197960265728L;

    private static readonly HashSet<string> IgnoredSteamAppIds = new(StringComparer.Ordinal)
    {
        "228980", "1070560", "1391110", "1493710", "1628350", "1826330", "2805730",
    };

    [GeneratedRegex(@"""path""\s+""([^""]+)""", RegexOptions.IgnoreCase)]
    private static partial Regex VdfPathRegex();

    [GeneratedRegex(@"""\d+""\s+""([A-Za-z]:\\\\[^""]+)""")]
    private static partial Regex LegacyVdfPathRegex();

    [GeneratedRegex(@"""(\d{17})""\s*\{([^}]*)\}")]
    private static partial Regex LoginUsersBlockRegex();

    public Task<IReadOnlyList<ExeGame>> ScanInstalledGamesAsync(CancellationToken cancellationToken = default)
    {
        return Task.Run<IReadOnlyList<ExeGame>>(() =>
        {
            var results = new List<ExeGame>();
            results.AddRange(ScanSteamLibraries(ResolveSteamRoot()));
            results.AddRange(ScanEpicManifests(ResolveEpicManifestDir()));
            return results;
        }, cancellationToken);
    }

    public GameSource DetectSourceFromPath(string? exePath)
    {
        var norm = (exePath ?? string.Empty).Replace('/', '\\').ToLowerInvariant();
        if (norm.Contains("\\steamapps\\common\\", StringComparison.Ordinal)) return GameSource.Steam;
        if (norm.Contains("\\epic games\\", StringComparison.Ordinal) || norm.Contains("epicgames", StringComparison.Ordinal))
        {
            return GameSource.Epic;
        }

        return GameSource.Pc;
    }

    public Task<DetectedSteamUser> AutoDetectSteamIdAsync(CancellationToken cancellationToken = default)
    {
        return Task.Run(() =>
        {
            string? activeSteamId64 = null;
            if (OperatingSystem.IsWindows())
            {
                try
                {
                    using var key = Registry.CurrentUser.OpenSubKey(@"Software\Valve\Steam\ActiveProcess");
                    var raw = key?.GetValue("ActiveUser");
                    if (raw is int activeUser && activeUser > 0)
                    {
                        var candidate = (SteamId64Base + activeUser).ToString();
                        if (candidate.Length == 17) activeSteamId64 = candidate;
                    }
                }
                catch
                {
                    // Ignore registry access failures
                }
            }

            var steamRoot = ResolveSteamRoot();
            var vdfCandidates = new List<string>();
            if (!string.IsNullOrWhiteSpace(steamRoot))
            {
                vdfCandidates.Add(Path.Combine(steamRoot, "config", "loginusers.vdf"));
            }
            vdfCandidates.Add(@"C:\Program Files (x86)\Steam\config\loginusers.vdf");
            vdfCandidates.Add(@"C:\Program Files\Steam\config\loginusers.vdf");

            var users = new List<(string SteamId64, bool MostRecent, string PersonaName, long Timestamp)>();
            foreach (var vdfPath in vdfCandidates)
            {
                if (!File.Exists(vdfPath)) continue;
                try
                {
                    users = ParseLoginUsersVdf(File.ReadAllText(vdfPath));
                    if (users.Count > 0) break;
                }
                catch
                {
                    // Ignore read errors
                }
            }

            if (!string.IsNullOrEmpty(activeSteamId64))
            {
                var matched = users.FirstOrDefault(u => u.SteamId64 == activeSteamId64);
                return new DetectedSteamUser(activeSteamId64, matched.PersonaName, "registry");
            }

            var recent = users.FirstOrDefault(u => u.MostRecent);
            if (string.IsNullOrEmpty(recent.SteamId64) && users.Count > 0)
            {
                recent = users.OrderByDescending(u => u.Timestamp).First();
            }

            return !string.IsNullOrEmpty(recent.SteamId64)
                ? new DetectedSteamUser(recent.SteamId64, recent.PersonaName, "loginusers")
                : new DetectedSteamUser(null, null, null);
        }, cancellationToken);
    }

    public void SetStartupRegistration(bool enabled, string appExecutablePath)
    {
        if (!OperatingSystem.IsWindows()) return;
        try
        {
            using var runKey = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run", writable: true);
            if (runKey is null) return;
            if (enabled && !string.IsNullOrWhiteSpace(appExecutablePath))
            {
                runKey.SetValue(AppConstants.AppName, $"\"{appExecutablePath}\"");
            }
            else
            {
                runKey.DeleteValue(AppConstants.AppName, throwOnMissingValue: false);
            }
        }
        catch
        {
            // Ignore restricted registry environments
        }
    }

    public static IReadOnlyList<string> ParseVdfLibraryPaths(string vdfText, string defaultRoot)
    {
        var libs = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { defaultRoot };
        foreach (Match match in VdfPathRegex().Matches(vdfText))
        {
            var clean = match.Groups[1].Value.Replace(@"\\", @"\").Trim();
            if (!string.IsNullOrEmpty(clean)) libs.Add(clean);
        }

        foreach (Match match in LegacyVdfPathRegex().Matches(vdfText))
        {
            var clean = match.Groups[1].Value.Replace(@"\\", @"\").Trim();
            if (!string.IsNullOrEmpty(clean)) libs.Add(clean);
        }

        return [.. libs];
    }

    public static (string AppId, string Name, string InstallDir) ParseAcfManifest(string acfText)
    {
        static string Extract(string src, string key)
        {
            var m = Regex.Match(src, $"\"{key}\"\\s+\"([^\"]*)\"", RegexOptions.IgnoreCase);
            return m.Success ? m.Groups[1].Value.Trim() : string.Empty;
        }

        return (Extract(acfText, "appid"), Extract(acfText, "name"), Extract(acfText, "installdir"));
    }

    public static List<(string SteamId64, bool MostRecent, string PersonaName, long Timestamp)> ParseLoginUsersVdf(string vdfText)
    {
        var entries = new List<(string, bool, string, long)>();
        foreach (Match match in LoginUsersBlockRegex().Matches(vdfText ?? string.Empty))
        {
            var steamId = match.Groups[1].Value;
            var body = match.Groups[2].Value;
            var mrMatch = Regex.Match(body, @"""MostRecent""\s+""([^""]*)""", RegexOptions.IgnoreCase);
            var pMatch = Regex.Match(body, @"""PersonaName""\s+""([^""]*)""", RegexOptions.IgnoreCase);
            var tsMatch = Regex.Match(body, @"""Timestamp""\s+""(\d+)""", RegexOptions.IgnoreCase);
            entries.Add((
                steamId,
                mrMatch.Success && mrMatch.Groups[1].Value.Trim() == "1",
                pMatch.Success ? pMatch.Groups[1].Value.Trim() : string.Empty,
                tsMatch.Success && long.TryParse(tsMatch.Groups[1].Value, out var ts) ? ts : 0L));
        }

        return entries;
    }

    public static List<ExeGame> ScanSteamLibraries(string? steamRoot)
    {
        if (string.IsNullOrWhiteSpace(steamRoot)) return [];
        var rootSteamApps = Path.Combine(steamRoot, "steamapps");
        if (!Directory.Exists(rootSteamApps)) return [];

        var vdfPath = Path.Combine(rootSteamApps, "libraryfolders.vdf");
        var libRoots = File.Exists(vdfPath)
            ? ParseVdfLibraryPaths(File.ReadAllText(vdfPath), steamRoot)
            : [steamRoot];

        var seen = new HashSet<string>(StringComparer.Ordinal);
        var detected = new List<ExeGame>();
        var nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

        foreach (var lib in libRoots)
        {
            var steamAppsDir = Path.Combine(lib, "steamapps");
            if (!Directory.Exists(steamAppsDir)) continue;

            foreach (var acfFile in Directory.EnumerateFiles(steamAppsDir, "appmanifest_*.acf"))
            {
                try
                {
                    var (appId, name, installDir) = ParseAcfManifest(File.ReadAllText(acfFile));
                    if (string.IsNullOrEmpty(appId) ||
                        !appId.All(char.IsDigit) ||
                        IgnoredSteamAppIds.Contains(appId) ||
                        !seen.Add(appId))
                    {
                        continue;
                    }

                    var gameDir = !string.IsNullOrEmpty(installDir)
                        ? Path.Combine(steamAppsDir, "common", installDir)
                        : steamAppsDir;

                    detected.Add(new ExeGame
                    {
                        Id = $"steam-{appId}",
                        Title = string.IsNullOrEmpty(name) ? $"Steam App {appId}" : name,
                        Directory = gameDir,
                        Source = GameSource.Steam,
                        SteamAppId = appId,
                        LaunchUri = $"steam://rungameid/{appId}",
                        AddedAtUnixMs = nowMs,
                    });
                }
                catch
                {
                    // Skip corrupted manifest files
                }
            }
        }

        return detected;
    }

    public static List<ExeGame> ScanEpicManifests(string? manifestDir)
    {
        if (string.IsNullOrWhiteSpace(manifestDir) || !Directory.Exists(manifestDir)) return [];

        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var detected = new List<ExeGame>();
        var nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

        foreach (var itemFile in Directory.EnumerateFiles(manifestDir, "*.item"))
        {
            try
            {
                using var doc = JsonDocument.Parse(File.ReadAllText(itemFile));
                var root = doc.RootElement;
                var appName = root.TryGetProperty("AppName", out var aEl) ? aEl.GetString()?.Trim() ?? string.Empty : string.Empty;
                var displayName = root.TryGetProperty("DisplayName", out var dEl) ? dEl.GetString()?.Trim() ?? string.Empty : string.Empty;
                var installLocation = root.TryGetProperty("InstallLocation", out var iEl) ? iEl.GetString()?.Trim() ?? string.Empty : string.Empty;
                var launchExe = root.TryGetProperty("LaunchExecutable", out var lEl) ? lEl.GetString()?.Trim() ?? string.Empty : string.Empty;
                var isApp = !root.TryGetProperty("bIsApplication", out var appFlag) || appFlag.GetBoolean();

                if (string.IsNullOrEmpty(appName) || string.IsNullOrEmpty(displayName) || !isApp) continue;
                if (appName.StartsWith("UE_", StringComparison.OrdinalIgnoreCase) || !seen.Add(appName)) continue;

                var fullExe = !string.IsNullOrEmpty(installLocation) && !string.IsNullOrEmpty(launchExe)
                    ? Path.Combine(installLocation, launchExe)
                    : string.Empty;

                detected.Add(new ExeGame
                {
                    Id = $"epic-{appName}",
                    Title = displayName,
                    ExePath = !string.IsNullOrEmpty(fullExe) && File.Exists(fullExe) ? fullExe : string.Empty,
                    Directory = string.IsNullOrEmpty(installLocation) ? manifestDir : installLocation,
                    Source = GameSource.Epic,
                    EpicAppName = appName,
                    LaunchUri = $"com.epicgames.launcher://apps/{Uri.EscapeDataString(appName)}?action=launch&silent=true",
                    AddedAtUnixMs = nowMs,
                });
            }
            catch
            {
                // Skip invalid manifest
            }
        }

        return detected;
    }

    private static string? ResolveSteamRoot()
    {
        var candidates = new List<string?>();
        if (OperatingSystem.IsWindows())
        {
            try
            {
                using var hkcu = Registry.CurrentUser.OpenSubKey(@"Software\Valve\Steam");
                candidates.Add(hkcu?.GetValue("SteamPath") as string);
                using var hklm = Registry.LocalMachine.OpenSubKey(@"SOFTWARE\WOW6432Node\Valve\Steam");
                candidates.Add(hklm?.GetValue("InstallPath") as string);
            }
            catch
            {
                // Ignore registry read issues
            }
        }

        candidates.Add(@"C:\Program Files (x86)\Steam");
        candidates.Add(@"C:\Program Files\Steam");

        return candidates.FirstOrDefault(dir =>
            !string.IsNullOrWhiteSpace(dir) && Directory.Exists(Path.Combine(dir, "steamapps")));
    }

    private static string? ResolveEpicManifestDir()
    {
        var programData = Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData);
        if (string.IsNullOrWhiteSpace(programData)) programData = @"C:\ProgramData";
        var candidates = new[]
        {
            Path.Combine(programData, "Epic", "EpicGamesLauncher", "Data", "Manifests"),
            @"C:\ProgramData\Epic\EpicGamesLauncher\Data\Manifests",
        };
        return candidates.FirstOrDefault(Directory.Exists);
    }
}
