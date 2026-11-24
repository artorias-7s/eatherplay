using System.Net;
using System.Text;
using AetherPlay.Core.Models;
using AetherPlay.Core.Moderation;
using AetherPlay.Infrastructure.Services;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace AetherPlay.Tests;

public sealed class Stage4ServicesTests
{
    [Fact]
    public void SafetyModerationEngine_MasksProfanityAndBlocksZeroTolerance()
    {
        var masked = SafetyModerationEngine.EvaluateTextSafety("What the f*u*c*k is going on?");
        Assert.True(masked.Allowed);
        Assert.Equal(SafetySeverity.Profanity, masked.Severity);
        Assert.Contains("****", masked.SanitizedText);

        var blockedNsfw = SafetyModerationEngine.EvaluateTextSafety("free steam gift http://grabify.link/abc");
        Assert.False(blockedNsfw.Allowed);
        Assert.Equal(SafetySeverity.NsfwIllegal, blockedNsfw.Severity);

        var blockedCsam = SafetyModerationEngine.EvaluateTextSafety("minor nudes leak");
        Assert.False(blockedCsam.Allowed);
        Assert.Equal(SafetySeverity.CsamZeroTolerance, blockedCsam.Severity);
    }

    [Fact]
    public void SafetyModerationEngine_ValidatesEmailsAndSafeGifUrls()
    {
        Assert.False(SafetyModerationEngine.ValidateRealEmail("user@mailinator.com").Valid);
        Assert.False(SafetyModerationEngine.ValidateRealEmail("bad email@gmail.com").Valid);
        var valid = SafetyModerationEngine.ValidateRealEmail(" Player@Gmail.COM ");
        Assert.True(valid.Valid);
        Assert.Equal("player@gmail.com", valid.Normalized);

        Assert.True(SafetyModerationEngine.IsAllowedSafeGifUrl("https://media.giphy.com/media/123/giphy.gif"));
        Assert.True(SafetyModerationEngine.IsAllowedSafeGifUrl("https://c.tenor.com/xyz/tenor.gif"));
        Assert.False(SafetyModerationEngine.IsAllowedSafeGifUrl("http://media.giphy.com/media/123/giphy.gif"));
        Assert.False(SafetyModerationEngine.IsAllowedSafeGifUrl("https://evil.example.org/payload.gif"));
    }

    [Fact]
    public void GameScannerService_ParsesSteamLibrariesManifestsAndLoginUsers()
    {
        var tempRoot = Path.Combine(Path.GetTempPath(), $"aether-scan-{Guid.NewGuid():N}");
        try
        {
            var steamApps = Path.Combine(tempRoot, "Steam", "steamapps");
            var secondLib = Path.Combine(tempRoot, "GamesDrive");
            var secondSteamApps = Path.Combine(secondLib, "steamapps");
            var epicDir = Path.Combine(tempRoot, "EpicManifests");
            Directory.CreateDirectory(steamApps);
            Directory.CreateDirectory(secondSteamApps);
            Directory.CreateDirectory(epicDir);

            var escapedSecondLib = secondLib.Replace(@"\", @"\\");
            File.WriteAllText(
                Path.Combine(steamApps, "libraryfolders.vdf"),
                $$"""
                "libraryfolders"
                {
                    "0" { "path" "{{escapedSecondLib}}" }
                }
                """);

            File.WriteAllText(
                Path.Combine(secondSteamApps, "appmanifest_1245620.acf"),
                """
                "AppState"
                {
                    "appid" "1245620"
                    "name" "ELDEN RING"
                    "installdir" "ELDEN RING"
                }
                """);

            // Redistributable appid 228980 should be filtered out
            File.WriteAllText(
                Path.Combine(steamApps, "appmanifest_228980.acf"),
                """
                "AppState"
                {
                    "appid" "228980"
                    "name" "Steamworks Common Redistributables"
                    "installdir" "Steamworks Shared"
                }
                """);

            File.WriteAllText(
                Path.Combine(epicDir, "Fortnite.item"),
                """
                {
                  "AppName": "Fortnite",
                  "DisplayName": "Fortnite",
                  "InstallLocation": "C:\\Games\\Fortnite",
                  "LaunchExecutable": "FortniteLauncher.exe",
                  "bIsApplication": true
                }
                """);

            File.WriteAllText(
                Path.Combine(epicDir, "UE_5.item"),
                """
                {
                  "AppName": "UE_5.4",
                  "DisplayName": "Unreal Engine 5.4",
                  "bIsApplication": true
                }
                """);

            var steamGames = GameScannerService.ScanSteamLibraries(Path.Combine(tempRoot, "Steam"));
            Assert.Single(steamGames);
            Assert.Equal("1245620", steamGames[0].SteamAppId);
            Assert.Equal("ELDEN RING", steamGames[0].Title);
            Assert.Equal(GameSource.Steam, steamGames[0].Source);

            var epicGames = GameScannerService.ScanEpicManifests(epicDir);
            Assert.Single(epicGames);
            Assert.Equal("Fortnite", epicGames[0].EpicAppName);
            Assert.Equal(GameSource.Epic, epicGames[0].Source);

            var loginUsers = GameScannerService.ParseLoginUsersVdf(
                """
                "users"
                {
                    "76561198000000001"
                    {
                        "PersonaName" "OlderAccount"
                        "MostRecent" "0"
                        "Timestamp" "1700000000"
                    }
                    "76561198000000002"
                    {
                        "PersonaName" "ActivePlayer"
                        "MostRecent" "1"
                        "Timestamp" "1710000000"
                    }
                }
                """);
            Assert.Equal(2, loginUsers.Count);
            Assert.True(loginUsers.First(u => u.SteamId64 == "76561198000000002").MostRecent);

            var scanner = new GameScannerService();
            Assert.Equal(GameSource.Steam, scanner.DetectSourceFromPath(@"D:\SteamLibrary\steamapps\common\Hades\Hades.exe"));
            Assert.Equal(GameSource.Epic, scanner.DetectSourceFromPath(@"C:\Program Files\Epic Games\AlanWake2\AlanWake2.exe"));
            Assert.Equal(GameSource.Pc, scanner.DetectSourceFromPath(@"D:\Games\Cyberpunk\bin\x64\game.exe"));
        }
        finally
        {
            if (Directory.Exists(tempRoot)) Directory.Delete(tempRoot, recursive: true);
        }
    }

    [Fact]
    public async Task GitHubReleasesUpdaterService_DetectsNewerSemVerAndAssetUrl()
    {
        Assert.True(GitHubReleasesUpdaterService.IsNewerVersion("2.4.0", "v2.5.1"));
        Assert.False(GitHubReleasesUpdaterService.IsNewerVersion("2.4.0", "v2.4.0"));
        Assert.False(GitHubReleasesUpdaterService.IsNewerVersion("2.4.0", "v2.3.9"));

        var handler = new StubHttpHandler(_ => new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent(
                """
                {
                  "tag_name": "v9.9.0",
                  "html_url": "https://github.com/artorias-7s/AetherPlay-/releases/tag/v9.9.0",
                  "body": "Native release notes",
                  "assets": [
                    {
                      "name": "AetherPlay-Setup-x64.exe",
                      "browser_download_url": "https://github.com/artorias-7s/AetherPlay-/releases/download/v9.9.0/AetherPlay-Setup-x64.exe"
                    }
                  ]
                }
                """,
                Encoding.UTF8,
                "application/json"),
        });

        using var http = new HttpClient(handler);
        var updater = new GitHubReleasesUpdaterService(http, NullLogger<GitHubReleasesUpdaterService>.Instance);
        var state = await updater.CheckForUpdatesAsync();

        Assert.Equal(UpdaterStatus.UpdateAvailable, state.Status);
        Assert.Equal("9.9.0", state.LatestVersion);
        Assert.EndsWith("AetherPlay-Setup-x64.exe", state.InstallerDownloadUrl);
    }

    [Fact]
    public async Task SteamGridArtworkService_SanitizesTitlesAndCachesArtworkToDisk()
    {
        Assert.Equal("Hades II", SteamGridArtworkService.SanitizeTitleForSearch("Hades II™ (Win64 Shipping Edition)"));

        var handler = new StubHttpHandler(req =>
        {
            var url = req.RequestUri!.AbsoluteUri;
            if (url.Contains("/games/steam/1145360"))
            {
                return JsonResponse("""{ "data": { "id": 5279 } }""");
            }
            if (url.Contains("/grids/game/5279"))
            {
                return JsonResponse("""{ "data": [ { "url": "https://cdn2.steamgriddb.com/grid/sample_cover.png" } ] }""");
            }
            if (url.Contains("/heroes/game/5279"))
            {
                return JsonResponse("""{ "data": [ { "url": "https://cdn2.steamgriddb.com/hero/sample_hero.jpg" } ] }""");
            }
            if (url.StartsWith("https://cdn2.steamgriddb.com/", StringComparison.Ordinal))
            {
                var res = new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new ByteArrayContent([1, 2, 3, 4]),
                };
                res.Content.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue(
                    url.EndsWith(".png", StringComparison.Ordinal) ? "image/png" : "image/jpeg");
                return res;
            }

            return new HttpResponseMessage(HttpStatusCode.NotFound);
        });

        var cacheDir = Path.Combine(Path.GetTempPath(), $"aether-art-{Guid.NewGuid():N}");
        try
        {
            using var http = new HttpClient(handler);
            var svc = new SteamGridArtworkService(http, NullLogger<SteamGridArtworkService>.Instance);
            var res = await svc.FetchGameArtworkAsync("Hades", "1145360", "test-api-key", cacheDir);

            Assert.True(res.Ok);
            Assert.StartsWith("file://", res.CoverUrl);
            Assert.StartsWith("file://", res.HeroUrl);
            Assert.True(File.Exists(new Uri(res.CoverUrl).LocalPath));
            Assert.True(File.Exists(new Uri(res.HeroUrl).LocalPath));
        }
        finally
        {
            if (Directory.Exists(cacheDir)) Directory.Delete(cacheDir, recursive: true);
        }
    }

    private static HttpResponseMessage JsonResponse(string json) =>
        new(HttpStatusCode.OK)
        {
            Content = new StringContent(json, Encoding.UTF8, "application/json"),
        };

    private sealed class StubHttpHandler(Func<HttpRequestMessage, HttpResponseMessage> responder) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(responder(request));
    }
}
