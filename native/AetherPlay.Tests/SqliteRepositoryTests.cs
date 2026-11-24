using AetherPlay.Core.Models;
using AetherPlay.Infrastructure.Persistence;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace AetherPlay.Tests;

public sealed class SqliteRepositoryTests : IDisposable
{
    private readonly string _tempDir;
    private readonly SqliteLauncherRepository _repo;

    public SqliteRepositoryTests()
    {
        _tempDir = Path.Combine(Path.GetTempPath(), $"aetherplay_test_{Guid.NewGuid():N}");
        var dbPath = Path.Combine(_tempDir, "test.db");
        var factory = new SqliteConnectionFactory(dbPath);
        _repo = new SqliteLauncherRepository(factory, NullLogger<SqliteLauncherRepository>.Instance);
    }

    [Fact]
    public async Task SettingsGamesAndMappings_PersistAcrossReads()
    {
        await _repo.InitializeAsync();

        var mappings = new PersistedControllerMappings
        {
            [ControllerProfileId.DualSense] = new()
            {
                [ControllerActionId.Start] = 17,
                [ControllerActionId.Select] = 8,
            },
        };

        var settings = LauncherSettings.Default with
        {
            ThemeId = ThemeId.AetherFlowBlue,
            MasterVolume = 0.82,
            ControllerMappings = mappings,
        };

        await _repo.SaveSettingsAsync(settings);
        var loadedSettings = await _repo.GetSettingsAsync();

        Assert.Equal(ThemeId.AetherFlowBlue, loadedSettings.ThemeId);
        Assert.Equal(0.82, loadedSettings.MasterVolume, 3);
        Assert.Equal(17, loadedSettings.ControllerMappings[ControllerProfileId.DualSense][ControllerActionId.Start]);

        var game = new ExeGame
        {
            Id = "game-1",
            Title = "Valkyrie Horizon",
            ExePath = "C:\\Games\\Valkyrie\\game.exe",
            Directory = "C:\\Games\\Valkyrie",
            Source = GameSource.Steam,
            SteamAppId = "123456",
            PlaytimeHours = 12.5,
            Pinned = true,
            AddedAtUnixMs = 1700000000000,
        };

        await _repo.UpsertGameAsync(game);
        var games = await _repo.GetGamesAsync();
        Assert.Single(games);
        Assert.Equal("Valkyrie Horizon", games[0].Title);
        Assert.True(games[0].Pinned);

        await _repo.DeleteGameAsync("game-1");
        Assert.Empty(await _repo.GetGamesAsync());
    }

    public void Dispose()
    {
        try
        {
            if (Directory.Exists(_tempDir))
            {
                Directory.Delete(_tempDir, recursive: true);
            }
        }
        catch
        {
        }
    }
}
