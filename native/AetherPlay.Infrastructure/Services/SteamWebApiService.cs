using System.Net;
using System.Text.Json;
using AetherPlay.Core.Models;
using AetherPlay.Services.Abstractions;
using Microsoft.Extensions.Logging;

namespace AetherPlay.Infrastructure.Services;

public sealed class SteamWebApiService : ISteamService
{
    private const string SteamApiBase = "https://api.steampowered.com";
    private const string SteamStoreBase = "https://store.steampowered.com";
    private readonly HttpClient _http;
    private readonly ILogger<SteamWebApiService> _logger;

    public SteamWebApiService(HttpClient http, ILogger<SteamWebApiService> logger)
    {
        _http = http;
        _logger = logger;
    }

    public async Task<SteamSyncData> SyncProfileAsync(
        string apiKey,
        string steamId64,
        CancellationToken cancellationToken = default)
    {
        var cleanKey = (apiKey ?? string.Empty).Trim();
        var cleanId = (steamId64 ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(cleanKey))
        {
            throw new InvalidOperationException("Steam Web API Key is missing. Add it in Settings -> API Keys & Steam.");
        }

        if (cleanId.Length != 17 || !cleanId.All(char.IsDigit))
        {
            throw new InvalidOperationException("SteamID64 must be a 17-digit number (e.g. 76561198000000000).");
        }

        var summaryDoc = await FetchJsonAsync(
            $"{SteamApiBase}/ISteamUser/GetPlayerSummaries/v0002/?key={Uri.EscapeDataString(cleanKey)}&steamids={Uri.EscapeDataString(cleanId)}",
            cancellationToken);

        var players = summaryDoc.RootElement.GetProperty("response").GetProperty("players");
        if (players.GetArrayLength() == 0)
        {
            throw new InvalidOperationException("Steam profile not found. Check your 17-digit SteamID64.");
        }

        var p = players[0];
        var personaName = GetString(p, "personaname", "Steam Player");
        var avatarUrl = GetString(p, "avatarfull");
        var profileUrl = GetString(p, "profileurl");
        var visibility = p.TryGetProperty("communityvisibilitystate", out var vis) ? vis.GetInt32() : 1;
        var isPrivate = visibility != 3;

        var ownedGames = await FetchOwnedGamesAsync(cleanKey, cleanId, cancellationToken);
        if (ownedGames.Count == 0) isPrivate = true;

        var candidates = ownedGames.Where(g => g.PlaytimeHours > 0).Take(12).ToList();
        if (candidates.Count == 0) candidates = ownedGames.Take(6).ToList();

        var reports = new List<SteamTrophyReport>();
        int bronze = 0, silver = 0, gold = 0, platinum = 0, unlockedTotal = 0, achTotal = 0;

        foreach (var g in candidates)
        {
            try
            {
                var rep = await FetchGameTrophiesAsync(cleanKey, cleanId, g.AppId, g.Name, cancellationToken);
                if (rep.Achievements.Count == 0) continue;

                reports.Add(rep);
                bronze += rep.Bronze;
                silver += rep.Silver;
                gold += rep.Gold;
                if (rep.Platinum) platinum++;
                unlockedTotal += rep.Achievements.Count(a => a.Unlocked);
                achTotal += rep.Achievements.Count;
            }
            catch (Exception ex) when (ex.Message.Contains("not public", StringComparison.OrdinalIgnoreCase))
            {
                isPrivate = true;
            }
            catch (Exception ex)
            {
                _logger.LogDebug(ex, "Skipping Steam trophy fetch for {AppId}", g.AppId);
            }
        }

        var wishlist = await FetchWishlistAsync(cleanKey, cleanId, cancellationToken);

        return new SteamSyncData
        {
            Linked = true,
            SteamId64 = cleanId,
            PersonaName = personaName,
            AvatarUrl = avatarUrl,
            ProfileUrl = profileUrl,
            IsPrivate = isPrivate,
            LastSyncedAtIso = DateTimeOffset.UtcNow.ToString("O"),
            OwnedGames = ownedGames,
            TrophyTotals = new PublicSteamSummary
            {
                PersonaName = personaName,
                Bronze = bronze,
                Silver = silver,
                Gold = gold,
                Platinum = platinum,
                UnlockedCount = unlockedTotal,
                TotalCount = achTotal,
            },
            GameTrophies = reports,
            Wishlist = wishlist,
        };
    }

    public async Task<SteamTrophyReport> FetchGameTrophiesAsync(
        string apiKey,
        string steamId64,
        string appId,
        string fallbackGameName = "",
        CancellationToken cancellationToken = default)
    {
        var playerTask = FetchJsonAsync(
            $"{SteamApiBase}/ISteamUserStats/GetPlayerAchievements/v0001/?appid={Uri.EscapeDataString(appId)}&key={Uri.EscapeDataString(apiKey)}&steamid={Uri.EscapeDataString(steamId64)}",
            cancellationToken);

        var schemaTask = TryFetchJsonAsync(
            $"{SteamApiBase}/ISteamUserStats/GetSchemaForGame/v2/?key={Uri.EscapeDataString(apiKey)}&appid={Uri.EscapeDataString(appId)}",
            cancellationToken);

        await Task.WhenAll(playerTask, schemaTask);

        var playerStats = playerTask.Result.RootElement.GetProperty("playerstats");
        if (playerStats.TryGetProperty("success", out var succEl) && !succEl.GetBoolean())
        {
            var err = GetString(playerStats, "error", "Unable to load Steam achievements");
            throw new InvalidOperationException(err);
        }

        var schemaMap = new Dictionary<string, (string Title, string Desc, string Icon, string IconGray)>(StringComparer.Ordinal);
        if (schemaTask.Result is { } schemaDoc &&
            schemaDoc.RootElement.TryGetProperty("game", out var gameEl) &&
            gameEl.TryGetProperty("availableGameStats", out var statsEl) &&
            statsEl.TryGetProperty("achievements", out var schemaArr))
        {
            foreach (var item in schemaArr.EnumerateArray())
            {
                var name = GetString(item, "name");
                if (string.IsNullOrEmpty(name)) continue;
                schemaMap[name] = (
                    GetString(item, "displayName", name),
                    GetString(item, "description"),
                    GetString(item, "icon"),
                    GetString(item, "icongray"));
            }
        }

        var achievements = new List<SteamAchievement>();
        int bronze = 0, silver = 0, gold = 0;

        if (playerStats.TryGetProperty("achievements", out var achArr) && achArr.ValueKind == JsonValueKind.Array)
        {
            var idx = 0;
            foreach (var ach in achArr.EnumerateArray())
            {
                var apiName = GetString(ach, "apiname");
                var unlocked = ach.TryGetProperty("achieved", out var achEl) && achEl.GetInt32() == 1;
                var unlockTime = ach.TryGetProperty("unlocktime", out var utEl) ? utEl.GetInt64() : 0;
                var tier = idx % 10 == 0 ? "gold" : idx % 3 == 0 ? "silver" : "bronze";
                idx++;

                if (unlocked)
                {
                    if (tier == "gold") gold++;
                    else if (tier == "silver") silver++;
                    else bronze++;
                }

                schemaMap.TryGetValue(apiName, out var meta);
                achievements.Add(new SteamAchievement(
                    apiName,
                    string.IsNullOrEmpty(meta.Title) ? apiName : meta.Title,
                    meta.Desc ?? string.Empty,
                    unlocked ? meta.Icon ?? string.Empty : meta.IconGray ?? string.Empty,
                    unlocked,
                    unlockTime,
                    tier));
            }
        }

        var unlockedCount = achievements.Count(a => a.Unlocked);
        var platinum = achievements.Count > 0 && unlockedCount == achievements.Count;
        var pct = achievements.Count > 0 ? (int)Math.Round(unlockedCount * 100.0 / achievements.Count) : 0;
        var gameName = GetString(playerStats, "gameName", string.IsNullOrWhiteSpace(fallbackGameName) ? $"App {appId}" : fallbackGameName);

        return new SteamTrophyReport(gameName, bronze, silver, gold, platinum, pct, achievements);
    }

    private async Task<List<SteamOwnedGame>> FetchOwnedGamesAsync(
        string apiKey,
        string steamId64,
        CancellationToken cancellationToken)
    {
        var doc = await FetchJsonAsync(
            $"{SteamApiBase}/IPlayerService/GetOwnedGames/v0001/?key={Uri.EscapeDataString(apiKey)}&steamid={Uri.EscapeDataString(steamId64)}&include_appinfo=1&include_played_free_games=1&format=json",
            cancellationToken);

        var list = new List<SteamOwnedGame>();
        if (doc.RootElement.TryGetProperty("response", out var resp) &&
            resp.TryGetProperty("games", out var gamesArr) &&
            gamesArr.ValueKind == JsonValueKind.Array)
        {
            foreach (var g in gamesArr.EnumerateArray())
            {
                var appId = g.TryGetProperty("appid", out var idEl) ? idEl.GetInt64().ToString() : string.Empty;
                if (string.IsNullOrEmpty(appId)) continue;
                var name = GetString(g, "name", $"App {appId}");
                var mins = g.TryGetProperty("playtime_forever", out var ptEl) ? ptEl.GetDouble() : 0;
                list.Add(new SteamOwnedGame(
                    appId,
                    name,
                    Math.Round(mins / 60.0, 1),
                    $"https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/{appId}/library_600x900_2x.jpg"));
            }
        }

        return [.. list.OrderByDescending(g => g.PlaytimeHours)];
    }

    private async Task<List<WishlistItem>> FetchWishlistAsync(
        string apiKey,
        string steamId64,
        CancellationToken cancellationToken)
    {
        var doc = await TryFetchJsonAsync(
            $"{SteamApiBase}/IWishlistService/GetWishlist/v1/?key={Uri.EscapeDataString(apiKey)}&steamid={Uri.EscapeDataString(steamId64)}",
            cancellationToken);
        if (doc is null ||
            !doc.RootElement.TryGetProperty("response", out var resp) ||
            !resp.TryGetProperty("items", out var items) ||
            items.ValueKind != JsonValueKind.Array)
        {
            return [];
        }

        var results = new List<WishlistItem>();
        foreach (var item in items.EnumerateArray().Take(25))
        {
            var appId = item.TryGetProperty("appid", out var idEl) ? idEl.GetInt64().ToString() : string.Empty;
            if (string.IsNullOrEmpty(appId)) continue;
            var title = $"Steam App {appId}";
            var detail = await TryFetchJsonAsync($"{SteamStoreBase}/api/appdetails?appids={appId}&filters=basic", cancellationToken);
            if (detail is not null &&
                detail.RootElement.TryGetProperty(appId, out var appObj) &&
                appObj.TryGetProperty("data", out var dataObj))
            {
                title = GetString(dataObj, "name", title);
            }

            results.Add(new WishlistItem(
                $"steam-wish-{appId}",
                title,
                $"https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/{appId}/library_600x900_2x.jpg",
                appId,
                "steam",
                DateTimeOffset.UtcNow.ToString("O")));
        }

        return results;
    }

    private async Task<JsonDocument> FetchJsonAsync(string url, CancellationToken cancellationToken)
    {
        using var res = await _http.GetAsync(url, cancellationToken);
        var text = await res.Content.ReadAsStringAsync(cancellationToken);
        if (!res.IsSuccessStatusCode)
        {
            var message = res.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden
                ? "Invalid Steam Web API Key or private Steam profile"
                : $"Steam HTTP {(int)res.StatusCode}";
            throw new InvalidOperationException(message);
        }

        return JsonDocument.Parse(string.IsNullOrWhiteSpace(text) ? "{}" : text);
    }

    private async Task<JsonDocument?> TryFetchJsonAsync(string url, CancellationToken cancellationToken)
    {
        try
        {
            return await FetchJsonAsync(url, cancellationToken);
        }
        catch
        {
            return null;
        }
    }

    private static string GetString(JsonElement el, string prop, string fallback = "") =>
        el.TryGetProperty(prop, out var val) && val.ValueKind == JsonValueKind.String
            ? val.GetString() ?? fallback
            : fallback;
}
