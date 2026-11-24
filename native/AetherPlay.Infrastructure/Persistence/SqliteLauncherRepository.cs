using System.Text.Json;
using AetherPlay.Core.Controller;
using AetherPlay.Core.Models;
using AetherPlay.Services.Abstractions;
using Microsoft.Extensions.Logging;

namespace AetherPlay.Infrastructure.Persistence;

public sealed class SqliteLauncherRepository : ILauncherRepository
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        WriteIndented = false,
    };

    private readonly SqliteConnectionFactory _connectionFactory;
    private readonly ILogger<SqliteLauncherRepository> _logger;
    private readonly SemaphoreSlim _initGate = new(1, 1);
    private bool _initialized;

    public SqliteLauncherRepository(
        SqliteConnectionFactory connectionFactory,
        ILogger<SqliteLauncherRepository> logger)
    {
        _connectionFactory = connectionFactory;
        _logger = logger;
    }

    public async Task InitializeAsync(CancellationToken cancellationToken = default)
    {
        if (_initialized) return;
        await _initGate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            if (_initialized) return;
            await using var conn = await _connectionFactory.OpenConnectionAsync(cancellationToken).ConfigureAwait(false);
            await using var cmd = conn.CreateCommand();
            cmd.CommandText = """
                CREATE TABLE IF NOT EXISTS schema_version (
                    version INTEGER PRIMARY KEY,
                    applied_at_utc TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS app_settings (
                    key TEXT PRIMARY KEY,
                    json_value TEXT NOT NULL,
                    updated_at_utc TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS games (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    exe_path TEXT NOT NULL,
                    directory TEXT NOT NULL,
                    cover_url TEXT NOT NULL,
                    hero_url TEXT NOT NULL,
                    source TEXT NOT NULL,
                    steam_app_id TEXT NULL,
                    epic_app_name TEXT NULL,
                    launch_uri TEXT NULL,
                    playtime_hours REAL NOT NULL DEFAULT 0,
                    pinned INTEGER NOT NULL DEFAULT 0,
                    added_at_unix_ms INTEGER NOT NULL,
                    last_played_at_unix_ms INTEGER NULL
                );

                CREATE TABLE IF NOT EXISTS controller_mappings (
                    profile_id TEXT NOT NULL,
                    action_id TEXT NOT NULL,
                    physical_button_index INTEGER NULL,
                    PRIMARY KEY (profile_id, action_id)
                );

                INSERT OR IGNORE INTO schema_version(version, applied_at_utc)
                VALUES (1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
                """;

            await cmd.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
            _initialized = true;
            _logger.LogInformation("Initialized AetherPlay SQLite schema at {DbPath}", _connectionFactory.DatabasePath);
        }
        finally
        {
            _initGate.Release();
        }
    }

    public async Task<LauncherSettings> GetSettingsAsync(CancellationToken cancellationToken = default)
    {
        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await using var conn = await _connectionFactory.OpenConnectionAsync(cancellationToken).ConfigureAwait(false);
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT json_value FROM app_settings WHERE key = 'launcher_settings' LIMIT 1;";
        var raw = await cmd.ExecuteScalarAsync(cancellationToken).ConfigureAwait(false) as string;

        var settings = !string.IsNullOrWhiteSpace(raw)
            ? JsonSerializer.Deserialize<LauncherSettings>(raw, JsonOptions) ?? LauncherSettings.Default
            : LauncherSettings.Default;

        var mappings = await GetControllerMappingsAsync(cancellationToken).ConfigureAwait(false);
        return settings with { ControllerMappings = mappings };
    }

    public async Task SaveSettingsAsync(LauncherSettings settings, CancellationToken cancellationToken = default)
    {
        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        var sanitizedMappings = ControllerMappingEngine.SanitizePersistedMappings(settings.ControllerMappings);
        var toStore = settings with { ControllerMappings = sanitizedMappings };
        var json = JsonSerializer.Serialize(toStore, JsonOptions);

        await using var conn = await _connectionFactory.OpenConnectionAsync(cancellationToken).ConfigureAwait(false);
        await using var tx = await conn.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);

        await using (var cmd = conn.CreateCommand())
        {
            cmd.Transaction = (Microsoft.Data.Sqlite.SqliteTransaction)tx;
            cmd.CommandText = """
                INSERT INTO app_settings (key, json_value, updated_at_utc)
                VALUES ('launcher_settings', $json, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
                ON CONFLICT(key) DO UPDATE SET
                    json_value = excluded.json_value,
                    updated_at_utc = excluded.updated_at_utc;
                """;
            cmd.Parameters.AddWithValue("$json", json);
            await cmd.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
        }

        await SaveControllerMappingsInternalAsync(conn, (Microsoft.Data.Sqlite.SqliteTransaction)tx, sanitizedMappings, cancellationToken).ConfigureAwait(false);
        await tx.CommitAsync(cancellationToken).ConfigureAwait(false);
    }

    public async Task<IReadOnlyList<ExeGame>> GetGamesAsync(CancellationToken cancellationToken = default)
    {
        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await using var conn = await _connectionFactory.OpenConnectionAsync(cancellationToken).ConfigureAwait(false);
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            SELECT id, title, exe_path, directory, cover_url, hero_url, source,
                   steam_app_id, epic_app_name, launch_uri, playtime_hours, pinned,
                   added_at_unix_ms, last_played_at_unix_ms
            FROM games
            ORDER BY pinned DESC, COALESCE(last_played_at_unix_ms, added_at_unix_ms) DESC;
            """;

        var list = new List<ExeGame>();
        await using var reader = await cmd.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
        while (await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
        {
            var sourceText = reader.GetString(6);
            _ = Enum.TryParse<GameSource>(sourceText, ignoreCase: true, out var source);

            list.Add(new ExeGame
            {
                Id = reader.GetString(0),
                Title = reader.GetString(1),
                ExePath = reader.GetString(2),
                Directory = reader.GetString(3),
                CoverUrl = reader.GetString(4),
                HeroUrl = reader.GetString(5),
                Source = source,
                SteamAppId = reader.IsDBNull(7) ? null : reader.GetString(7),
                EpicAppName = reader.IsDBNull(8) ? null : reader.GetString(8),
                LaunchUri = reader.IsDBNull(9) ? null : reader.GetString(9),
                PlaytimeHours = reader.GetDouble(10),
                Pinned = reader.GetInt64(11) != 0,
                AddedAtUnixMs = reader.GetInt64(12),
                LastPlayedAtUnixMs = reader.IsDBNull(13) ? null : reader.GetInt64(13),
            });
        }

        return list;
    }

    public async Task UpsertGameAsync(ExeGame game, CancellationToken cancellationToken = default)
    {
        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await using var conn = await _connectionFactory.OpenConnectionAsync(cancellationToken).ConfigureAwait(false);
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            INSERT INTO games (
                id, title, exe_path, directory, cover_url, hero_url, source,
                steam_app_id, epic_app_name, launch_uri, playtime_hours, pinned,
                added_at_unix_ms, last_played_at_unix_ms
            ) VALUES (
                $id, $title, $exe, $dir, $cover, $hero, $source,
                $steamId, $epicName, $uri, $playtime, $pinned, $addedAt, $lastPlayedAt
            )
            ON CONFLICT(id) DO UPDATE SET
                title = excluded.title,
                exe_path = excluded.exe_path,
                directory = excluded.directory,
                cover_url = excluded.cover_url,
                hero_url = excluded.hero_url,
                source = excluded.source,
                steam_app_id = excluded.steam_app_id,
                epic_app_name = excluded.epic_app_name,
                launch_uri = excluded.launch_uri,
                playtime_hours = excluded.playtime_hours,
                pinned = excluded.pinned,
                added_at_unix_ms = excluded.added_at_unix_ms,
                last_played_at_unix_ms = excluded.last_played_at_unix_ms;
            """;

        cmd.Parameters.AddWithValue("$id", game.Id);
        cmd.Parameters.AddWithValue("$title", game.Title);
        cmd.Parameters.AddWithValue("$exe", game.ExePath);
        cmd.Parameters.AddWithValue("$dir", game.Directory);
        cmd.Parameters.AddWithValue("$cover", game.CoverUrl);
        cmd.Parameters.AddWithValue("$hero", game.HeroUrl);
        cmd.Parameters.AddWithValue("$source", game.Source.ToString());
        cmd.Parameters.AddWithValue("$steamId", (object?)game.SteamAppId ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$epicName", (object?)game.EpicAppName ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$uri", (object?)game.LaunchUri ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$playtime", game.PlaytimeHours);
        cmd.Parameters.AddWithValue("$pinned", game.Pinned ? 1 : 0);
        cmd.Parameters.AddWithValue("$addedAt", game.AddedAtUnixMs);
        cmd.Parameters.AddWithValue("$lastPlayedAt", (object?)game.LastPlayedAtUnixMs ?? DBNull.Value);

        await cmd.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
    }

    public async Task DeleteGameAsync(string gameId, CancellationToken cancellationToken = default)
    {
        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await using var conn = await _connectionFactory.OpenConnectionAsync(cancellationToken).ConfigureAwait(false);
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = "DELETE FROM games WHERE id = $id;";
        cmd.Parameters.AddWithValue("$id", gameId);
        await cmd.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
    }

    public async Task<PersistedControllerMappings> GetControllerMappingsAsync(CancellationToken cancellationToken = default)
    {
        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await using var conn = await _connectionFactory.OpenConnectionAsync(cancellationToken).ConfigureAwait(false);
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT profile_id, action_id, physical_button_index FROM controller_mappings;";

        var raw = new PersistedControllerMappings();
        await using var reader = await cmd.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
        while (await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
        {
            if (!Enum.TryParse<ControllerProfileId>(reader.GetString(0), true, out var profileId)) continue;
            if (!Enum.TryParse<ControllerActionId>(reader.GetString(1), true, out var actionId)) continue;
            int? physBtn = reader.IsDBNull(2) ? null : reader.GetInt32(2);

            if (!raw.TryGetValue(profileId, out var dict))
            {
                dict = new Dictionary<ControllerActionId, int?>();
                raw[profileId] = dict;
            }

            dict[actionId] = physBtn;
        }

        return ControllerMappingEngine.SanitizePersistedMappings(raw);
    }

    public async Task SaveControllerMappingsAsync(PersistedControllerMappings mappings, CancellationToken cancellationToken = default)
    {
        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        var sanitized = ControllerMappingEngine.SanitizePersistedMappings(mappings);

        await using var conn = await _connectionFactory.OpenConnectionAsync(cancellationToken).ConfigureAwait(false);
        await using var tx = await conn.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        await SaveControllerMappingsInternalAsync(conn, (Microsoft.Data.Sqlite.SqliteTransaction)tx, sanitized, cancellationToken).ConfigureAwait(false);
        await tx.CommitAsync(cancellationToken).ConfigureAwait(false);
    }

    private static async Task SaveControllerMappingsInternalAsync(
        Microsoft.Data.Sqlite.SqliteConnection conn,
        Microsoft.Data.Sqlite.SqliteTransaction tx,
        PersistedControllerMappings mappings,
        CancellationToken cancellationToken)
    {
        await using (var del = conn.CreateCommand())
        {
            del.Transaction = tx;
            del.CommandText = "DELETE FROM controller_mappings;";
            await del.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
        }

        foreach (var (profileId, profileMap) in mappings)
        {
            foreach (var (actionId, physBtn) in profileMap)
            {
                await using var ins = conn.CreateCommand();
                ins.Transaction = tx;
                ins.CommandText = """
                    INSERT INTO controller_mappings (profile_id, action_id, physical_button_index)
                    VALUES ($profile, $action, $btn);
                    """;
                ins.Parameters.AddWithValue("$profile", profileId.ToString());
                ins.Parameters.AddWithValue("$action", actionId.ToString());
                ins.Parameters.AddWithValue("$btn", (object?)physBtn ?? DBNull.Value);
                await ins.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
            }
        }
    }
}
