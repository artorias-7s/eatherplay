using System.Text.Json.Serialization;

namespace AetherPlay.Core.Models;

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum ThemeId
{
    AetherWhiteGold,
    AetherMidnightBlack,
    AetherFlowBlue,
    AetherRetroGrey,
    AetherCosmicRed,
    AetherGalacticPurple,
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum BackgroundMode
{
    Theme,
    DynamicGame,
    CustomImage,
    CustomVideo,
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum DisplayMode
{
    Borderless,
    Fullscreen,
    Windowed,
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum OverlayPosition
{
    Bottom,
    Top,
    Side,
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum GameSource
{
    Steam,
    Epic,
    Pc,
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum ProfileEffectId
{
    None,
    NeonPulse,
    CosmicAurora,
    CrimsonEmber,
    HoloPrism,
    CyberGrid,
    GoldenHalo,
}

public sealed record ExeGame
{
    public string Id { get; init; } = string.Empty;
    public string Title { get; init; } = string.Empty;
    public string ExePath { get; init; } = string.Empty;
    public string Directory { get; init; } = string.Empty;
    public string CoverUrl { get; init; } = string.Empty;
    public string HeroUrl { get; init; } = string.Empty;
    public GameSource Source { get; init; } = GameSource.Pc;
    public string? SteamAppId { get; init; }
    public string? EpicAppName { get; init; }
    public string? LaunchUri { get; init; }
    public double PlaytimeHours { get; init; }
    public bool Pinned { get; init; }
    public long AddedAtUnixMs { get; init; }
    public long? LastPlayedAtUnixMs { get; init; }
}

public sealed record DisplaySettings
{
    public DisplayMode DisplayMode { get; init; } = DisplayMode.Borderless;
    public string Resolution { get; init; } = "1920x1080";
    public bool VSync { get; init; } = true;
    public bool HardwareAcceleration { get; init; } = true;
}

public sealed record OverlaySettings
{
    public int BlurPx { get; init; } = 24;
    public double Opacity { get; init; } = 0.78;
    public string AccentColor { get; init; } = "#3B82F6";
    public OverlayPosition Position { get; init; } = OverlayPosition.Bottom;
    public string Shortcut { get; init; } = "Shift+Tab";
}

public sealed record LauncherSettings
{
    public ThemeId ThemeId { get; init; } = ThemeId.AetherWhiteGold;
    public BackgroundMode BackgroundMode { get; init; } = BackgroundMode.Theme;
    public string CustomBgImageUrl { get; init; } = string.Empty;
    public string CustomBgVideoUrl { get; init; } = string.Empty;
    public bool SoundEnabled { get; init; } = true;
    public bool SfxEnabled { get; init; } = true;
    public bool MusicEnabled { get; init; } = true;
    public double MasterVolume { get; init; } = 0.65;
    public double SfxVolume { get; init; } = 0.78;
    public double MusicVolume { get; init; } = 0.55;
    public string CustomAudioUrl { get; init; } = string.Empty;
    public string CustomAudioName { get; init; } = string.Empty;
    public string WelcomeAudioUrl { get; init; } = string.Empty;
    public string WelcomeAudioName { get; init; } = string.Empty;
    public bool HapticsEnabled { get; init; } = true;
    public PersistedControllerMappings ControllerMappings { get; init; } = new();
    public bool DoNotDisturb { get; init; }
    public bool AutoStartOnBoot { get; init; }
    public DisplaySettings Display { get; init; } = new();
    public OverlaySettings Overlay { get; init; } = new();
    public bool HasSteamGridKey { get; init; }
    public bool HasSteamWebKey { get; init; }
    public bool HasGiphyKey { get; init; }
    public bool HasTenorKey { get; init; }
    public string SteamId64 { get; init; } = string.Empty;

    public static LauncherSettings Default => new();
}
