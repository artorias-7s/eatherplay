using System.Text.Json.Serialization;

namespace AetherPlay.Core.Models;

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum UpdaterStatus
{
    Idle,
    Checking,
    UpToDate,
    UpdateAvailable,
    Downloading,
    Downloaded,
    Error,
}

public sealed record SystemUpdaterState
{
    public string CurrentVersion { get; init; } = "2.4.0";
    public UpdaterStatus Status { get; init; } = UpdaterStatus.Idle;
    public string? LatestVersion { get; init; }
    public int Percent { get; init; }
    public string? ReleaseNotes { get; init; }
    public string? ReleaseHtmlUrl { get; init; }
    public string? InstallerDownloadUrl { get; init; }
    public string? LocalInstallerPath { get; init; }
    public string Message { get; init; } = "Ready to check GitHub Releases.";
}

public sealed record ArtworkSearchResult(
    bool Ok,
    string CoverUrl,
    string HeroUrl,
    string? Reason = null,
    string? Message = null);

public sealed record SteamOwnedGame(
    string AppId,
    string Name,
    double PlaytimeHours,
    string CoverUrl);

public sealed record SteamSyncData
{
    public bool Linked { get; init; }
    public string SteamId64 { get; init; } = string.Empty;
    public string PersonaName { get; init; } = string.Empty;
    public string AvatarUrl { get; init; } = string.Empty;
    public string ProfileUrl { get; init; } = string.Empty;
    public bool IsPrivate { get; init; }
    public string LastSyncedAtIso { get; init; } = string.Empty;
    public IReadOnlyList<SteamOwnedGame> OwnedGames { get; init; } = Array.Empty<SteamOwnedGame>();
    public PublicSteamSummary TrophyTotals { get; init; } = new();
    public IReadOnlyList<SteamTrophyReport> GameTrophies { get; init; } = Array.Empty<SteamTrophyReport>();
    public IReadOnlyList<WishlistItem> Wishlist { get; init; } = Array.Empty<WishlistItem>();
}

public sealed record DetectedSteamUser(
    string? SteamId64,
    string? PersonaName,
    string? Source);

public sealed record CloudAuthSession(
    string AccessToken,
    string RefreshToken,
    string UserId,
    string? Email,
    long ExpiresAtUnixSeconds);

public sealed record CloudSignUpResult(
    bool RequiresEmailVerification,
    string Email,
    string Username,
    UserProfile? Profile = null,
    CloudAuthSession? Session = null);

public sealed record UsernameAvailabilityResult(
    bool Available,
    string? Reason = null);

public sealed record VoiceCallInvite(
    string RoomId,
    string RoomLabel,
    string Mode,
    UserProfile FromUser);

public sealed record VoicePeerState(
    string UserId,
    string Username,
    string TagCode,
    string AvatarUrl,
    string AccentColor,
    bool Muted,
    bool Deafened,
    bool ScreenSharing,
    string? ScreenSourceName,
    string ConnectionState);

public sealed record VoiceEngineSnapshot
{
    public string Status { get; init; } = "idle";
    public string? RoomId { get; init; }
    public string RoomLabel { get; init; } = string.Empty;
    public string Mode { get; init; } = "direct";
    public bool Muted { get; init; }
    public bool Deafened { get; init; }
    public double LocalLevel { get; init; }
    public bool IsSharingScreen { get; init; }
    public string? SharingSourceName { get; init; }
    public string? Error { get; init; }
    public IReadOnlyList<VoicePeerState> Peers { get; init; } = Array.Empty<VoicePeerState>();
}

public sealed record ScreenshotResult(
    string FilePath,
    string MediaUri,
    int Width,
    int Height,
    long ByteLength);
