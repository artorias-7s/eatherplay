using System.Text.Json.Serialization;

namespace AetherPlay.Core.Models;

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum MusicScene
{
    Welcome,
    Dashboard,
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum MusicTrackKind
{
    None,
    Ambient,
    Custom,
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum SfxKind
{
    WelcomeStartupChime,
    Navigate,
    Confirm,
    Back,
    Error,
    Notification,
    Launch,
}

public sealed record AudioStateSnapshot(
    MusicScene Scene,
    MusicTrackKind ActiveTrackKind,
    string ActiveCustomUrl,
    int ActiveAudioCount,
    int FadingOutCount,
    bool AmbientLoopActive,
    bool IsPlaying,
    bool InGameSuspended,
    bool StandaloneOverlayMode);

public sealed record AudioTrackHandle(
    long Id,
    MusicScene Scene,
    string SourceUrl,
    long Generation);
