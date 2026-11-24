using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;
using AetherPlay.Core.Models;
using AetherPlay.Services.Abstractions;
using Microsoft.Extensions.Logging;

namespace AetherPlay.Infrastructure.Services;

public sealed partial class SteamGridArtworkService : IArtworkFetcherService
{
    private const string ApiBase = "https://www.steamgriddb.com/api/v2";
    private readonly HttpClient _http;
    private readonly ILogger<SteamGridArtworkService> _logger;

    [GeneratedRegex(@"[™®©]")]
    private static partial Regex TrademarkRegex();

    [GeneratedRegex(@"\([^)]*\)|\[[^\]]*\]")]
    private static partial Regex BracketRegex();

    [GeneratedRegex(@"\b(win64|x64|shipping|dx12|dx11|launcher|edition)\b", RegexOptions.IgnoreCase)]
    private static partial Regex NoiseWordsRegex();

    [GeneratedRegex(@"\s+")]
    private static partial Regex MultiSpaceRegex();

    public SteamGridArtworkService(HttpClient http, ILogger<SteamGridArtworkService> logger)
    {
        _http = http;
        _logger = logger;
    }

    public static string SanitizeTitleForSearch(string? rawTitle)
    {
        var text = TrademarkRegex().Replace(rawTitle ?? string.Empty, string.Empty);
        text = BracketRegex().Replace(text, " ");
        text = NoiseWordsRegex().Replace(text, " ");
        return MultiSpaceRegex().Replace(text, " ").Trim();
    }

    public async Task<ArtworkSearchResult> FetchGameArtworkAsync(
        string title,
        string? steamAppId,
        string? apiKey,
        string artworkCacheDirectory,
        CancellationToken cancellationToken = default)
    {
        var cleanKey = (apiKey ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(cleanKey))
        {
            return new ArtworkSearchResult(
                false,
                string.Empty,
                string.Empty,
                "MISSING_API_KEY",
                "Add your SteamGridDB API key in Settings -> API Keys & Steam to download cover art.");
        }

        try
        {
            var gameId = await ResolveGameIdAsync(title, steamAppId, cleanKey, cancellationToken);
            if (gameId is null)
            {
                return new ArtworkSearchResult(
                    false,
                    string.Empty,
                    string.Empty,
                    "NOT_FOUND",
                    $"No SteamGridDB match found for \"{title}\".");
            }

            string? gridUrl = null;
            var gridsDoc = await FetchJsonAsync($"/grids/game/{gameId.Value}?dimensions=600x900&limit=5", cleanKey, cancellationToken);
            if (gridsDoc is not null &&
                gridsDoc.RootElement.TryGetProperty("data", out var gridData) &&
                gridData.ValueKind == JsonValueKind.Array &&
                gridData.GetArrayLength() > 0)
            {
                gridUrl = gridData[0].GetProperty("url").GetString();
            }

            if (string.IsNullOrWhiteSpace(gridUrl))
            {
                var fallbackDoc = await FetchJsonAsync($"/grids/game/{gameId.Value}?types=static&limit=10", cleanKey, cancellationToken);
                if (fallbackDoc is not null &&
                    fallbackDoc.RootElement.TryGetProperty("data", out var allGrids) &&
                    allGrids.ValueKind == JsonValueKind.Array)
                {
                    foreach (var g in allGrids.EnumerateArray())
                    {
                        var h = g.TryGetProperty("height", out var hp) ? hp.GetInt32() : 0;
                        var w = g.TryGetProperty("width", out var wp) ? wp.GetInt32() : 0;
                        if (h >= w || string.IsNullOrWhiteSpace(gridUrl))
                        {
                            gridUrl = g.GetProperty("url").GetString();
                            if (h >= w) break;
                        }
                    }
                }
            }

            string? heroUrl = null;
            var heroesDoc = await FetchJsonAsync($"/heroes/game/{gameId.Value}?limit=3", cleanKey, cancellationToken);
            if (heroesDoc is not null &&
                heroesDoc.RootElement.TryGetProperty("data", out var heroData) &&
                heroData.ValueKind == JsonValueKind.Array &&
                heroData.GetArrayLength() > 0)
            {
                heroUrl = heroData[0].GetProperty("url").GetString();
            }

            Directory.CreateDirectory(artworkCacheDirectory);
            var localCoverTask = DownloadImageAsync(gridUrl, $"cover-{gameId.Value}", artworkCacheDirectory, cancellationToken);
            var localHeroTask = DownloadImageAsync(heroUrl, $"hero-{gameId.Value}", artworkCacheDirectory, cancellationToken);
            await Task.WhenAll(localCoverTask, localHeroTask);

            var localCover = localCoverTask.Result;
            var localHero = localHeroTask.Result;
            if (string.IsNullOrWhiteSpace(localCover) && string.IsNullOrWhiteSpace(localHero))
            {
                return new ArtworkSearchResult(
                    false,
                    string.Empty,
                    string.Empty,
                    "NOT_FOUND",
                    $"SteamGridDB matched \"{title}\", but returned no downloadable artwork.");
            }

            return new ArtworkSearchResult(true, localCover, localHero);
        }
        catch (UnauthorizedAccessException ex)
        {
            return new ArtworkSearchResult(false, string.Empty, string.Empty, "INVALID_API_KEY", ex.Message);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "SteamGridDB artwork lookup failed for {Title}", title);
            return new ArtworkSearchResult(false, string.Empty, string.Empty, "NETWORK_ERROR", ex.Message);
        }
    }

    private async Task<int?> ResolveGameIdAsync(
        string title,
        string? steamAppId,
        string apiKey,
        CancellationToken cancellationToken)
    {
        var cleanSteamId = (steamAppId ?? string.Empty).Trim();
        if (cleanSteamId.Length > 0 && cleanSteamId.All(char.IsDigit))
        {
            var exact = await FetchJsonAsync($"/games/steam/{cleanSteamId}", apiKey, cancellationToken);
            if (exact is not null &&
                exact.RootElement.TryGetProperty("data", out var data) &&
                data.TryGetProperty("id", out var idEl) &&
                idEl.TryGetInt32(out var steamMatchedId))
            {
                return steamMatchedId;
            }
        }

        var cleanTitle = SanitizeTitleForSearch(title);
        if (string.IsNullOrWhiteSpace(cleanTitle)) cleanTitle = title.Trim();
        if (string.IsNullOrWhiteSpace(cleanTitle)) return null;

        var search = await FetchJsonAsync(
            $"/search/autocomplete/{Uri.EscapeDataString(cleanTitle)}",
            apiKey,
            cancellationToken);
        if (search is not null &&
            search.RootElement.TryGetProperty("data", out var arr) &&
            arr.ValueKind == JsonValueKind.Array &&
            arr.GetArrayLength() > 0 &&
            arr[0].TryGetProperty("id", out var firstId) &&
            firstId.TryGetInt32(out var resolved))
        {
            return resolved;
        }

        return null;
    }

    private async Task<JsonDocument?> FetchJsonAsync(string endpointPath, string apiKey, CancellationToken cancellationToken)
    {
        using var req = new HttpRequestMessage(HttpMethod.Get, $"{ApiBase}{endpointPath}");
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", apiKey);
        req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));

        using var res = await _http.SendAsync(req, cancellationToken);
        if (res.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
        {
            throw new UnauthorizedAccessException("Invalid or unauthorized SteamGridDB API key.");
        }

        if (!res.IsSuccessStatusCode)
        {
            return null;
        }

        await using var stream = await res.Content.ReadAsStreamAsync(cancellationToken);
        return await JsonDocument.ParseAsync(stream, cancellationToken: cancellationToken);
    }

    private async Task<string> DownloadImageAsync(
        string? url,
        string prefix,
        string artworkCacheDirectory,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(url) || !Uri.TryCreate(url, UriKind.Absolute, out var uri))
        {
            return string.Empty;
        }

        if (uri.Scheme != Uri.UriSchemeHttps || IsDisallowedHost(uri.Host))
        {
            return string.Empty;
        }

        using var req = new HttpRequestMessage(HttpMethod.Get, uri);
        req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("image/*"));
        using var res = await _http.SendAsync(req, cancellationToken);
        if (!res.IsSuccessStatusCode) return string.Empty;

        var bytes = await res.Content.ReadAsByteArrayAsync(cancellationToken);
        if (bytes.Length == 0) return string.Empty;

        var contentType = res.Content.Headers.ContentType?.MediaType ?? string.Empty;
        var ext = Path.GetExtension(uri.AbsolutePath).ToLowerInvariant();
        if (contentType.Contains("png", StringComparison.OrdinalIgnoreCase) || ext == ".png") ext = ".png";
        else if (contentType.Contains("webp", StringComparison.OrdinalIgnoreCase) || ext == ".webp") ext = ".webp";
        else ext = ".jpg";

        var suffix = Convert.ToHexString(RandomNumberGenerator.GetBytes(4)).ToLowerInvariant();
        var fileName = $"{prefix}-{suffix}{ext}";
        var fullPath = Path.Combine(artworkCacheDirectory, fileName);
        await File.WriteAllBytesAsync(fullPath, bytes, cancellationToken);

        return new Uri(fullPath).AbsoluteUri;
    }

    private static bool IsDisallowedHost(string host)
    {
        var lower = host.ToLowerInvariant();
        return string.IsNullOrWhiteSpace(lower) ||
               lower == "localhost" ||
               lower.EndsWith(".local", StringComparison.Ordinal) ||
               lower.StartsWith("127.", StringComparison.Ordinal) ||
               lower.StartsWith("10.", StringComparison.Ordinal) ||
               lower.StartsWith("192.168.", StringComparison.Ordinal) ||
               lower.StartsWith("169.254.", StringComparison.Ordinal);
    }
}
