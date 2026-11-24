using AetherPlay.Core.Models;

namespace AetherPlay.Services.Abstractions;

public interface ITimeProvider
{
    long UtcNowMilliseconds { get; }
}

public sealed class SystemTimeProvider : ITimeProvider
{
    public long UtcNowMilliseconds => Environment.TickCount64;
}

public interface ILauncherRepository
{
    Task InitializeAsync(CancellationToken cancellationToken = default);
    Task<LauncherSettings> GetSettingsAsync(CancellationToken cancellationToken = default);
    Task SaveSettingsAsync(LauncherSettings settings, CancellationToken cancellationToken = default);
    Task<IReadOnlyList<ExeGame>> GetGamesAsync(CancellationToken cancellationToken = default);
    Task UpsertGameAsync(ExeGame game, CancellationToken cancellationToken = default);
    Task DeleteGameAsync(string gameId, CancellationToken cancellationToken = default);
    Task<PersistedControllerMappings> GetControllerMappingsAsync(CancellationToken cancellationToken = default);
    Task SaveControllerMappingsAsync(PersistedControllerMappings mappings, CancellationToken cancellationToken = default);
}

public interface ISecureStorageService
{
    Task SetSecretAsync(string key, string value, CancellationToken cancellationToken = default);
    Task<string?> GetSecretAsync(string key, CancellationToken cancellationToken = default);
    Task<bool> HasSecretAsync(string key, CancellationToken cancellationToken = default);
    Task DeleteSecretAsync(string key, CancellationToken cancellationToken = default);
}

public interface IGamepadBackend
{
    IReadOnlyList<RawGamepadSnapshot> PollConnectedPads();
}

public interface IHapticsBackend
{
    string TransportName { get; }
    Task<bool> SendVibrationAsync(
        string? preferredPadKey,
        DetectedControllerProfile? profile,
        int durationMs,
        double weakMagnitude,
        double strongMagnitude,
        CancellationToken cancellationToken = default);
    Task StopAllAsync(CancellationToken cancellationToken = default);
}

public interface IAudioOutputBackend
{
    Task<long> StartCustomTrackAsync(
        string sourceUrl,
        MusicScene scene,
        double initialVolume,
        CancellationToken cancellationToken = default);

    Task FadeTrackVolumeAsync(
        long handleId,
        double targetVolume,
        int durationMs,
        CancellationToken cancellationToken = default);

    Task StopAndDisposeTrackAsync(
        long handleId,
        int fadeOutMs,
        CancellationToken cancellationToken = default);

    Task StartAmbientSceneAsync(
        MusicScene scene,
        ThemeId themeId,
        double targetVolume,
        int fadeInMs,
        CancellationToken cancellationToken = default);

    Task StopAmbientSceneAsync(int fadeOutMs, CancellationToken cancellationToken = default);

    Task SetAmbientVolumeAsync(double targetVolume, int fadeMs, CancellationToken cancellationToken = default);

    Task PlaySfxAsync(SfxKind kind, double volume, CancellationToken cancellationToken = default);
}

public interface IControllerInputManager : IDisposable
{
    bool IsConnected { get; }
    string? ActivePadName { get; }
    DetectedControllerProfile ActiveProfile { get; }
    ControllerBindingMap EffectiveBindings { get; }
    PersistedControllerMappings CustomMappings { get; }
    bool HapticsEnabled { get; set; }
    bool StandbyMode { get; set; }
    bool LiveMonitorEnabled { get; set; }
    bool IsCarouselZoneActive { get; set; }
    bool IsSliderFocused { get; set; }
    ControllerActionId? CaptureActionId { get; }
    IReadOnlyList<int> PressedPhysicalButtons { get; }
    RightStickVector CurrentRightStick { get; }

    event EventHandler<bool>? ConnectionChanged;
    event EventHandler<DetectedControllerProfile>? ProfileChanged;
    event EventHandler<NavigationEventArgs>? NavigationRequested;
    event EventHandler<ControllerActionEventArgs>? ActionTriggered;
    event EventHandler<ControllerActionEventArgs>? ActionReleased;
    event EventHandler? OpenSettingsRequested;
    event EventHandler? OpenFriendsRequested;
    event EventHandler? ToggleOverlayRequested;
    event EventHandler<RightStickVector>? RightStickMoved;
    event EventHandler<(ControllerActionId Target, int ButtonIndex, ConflictCheckResult Conflict)>? MappingConflictDetected;
    event EventHandler<PersistedControllerMappings>? CustomMappingsChanged;

    void StartPolling(TimeSpan? interval = null);
    void StopPolling();
    void ProcessFrame();

    void StartButtonCapture(ControllerActionId actionId);
    void CancelButtonCapture();
    AssignmentOutcome ResolveMappingConflict(
        ControllerActionId targetActionId,
        int physicalButtonIndex,
        AssignmentMode mode);
    void RestoreDefaultMappings(ControllerProfileId? profileId = null);
    void SyncPersistedMappings(PersistedControllerMappings? mappings);

    Task<bool> PulseNavigationAsync(CancellationToken cancellationToken = default);
    Task<bool> PulseConfirmAsync(CancellationToken cancellationToken = default);
    Task<bool> PulseNotificationAsync(CancellationToken cancellationToken = default);
    Task<bool> PulseTestAsync(CancellationToken cancellationToken = default);
}

public interface IAudioManager
{
    MusicScene CurrentScene { get; }
    bool IsMusicPlaying { get; }
    AudioStateSnapshot GetMusicState();

    event EventHandler<bool>? PlaybackChanged;

    Task UnlockAndStartAsync(CancellationToken cancellationToken = default);
    Task SetMusicSceneAsync(MusicScene scene, CancellationToken cancellationToken = default);
    Task SetThemeAsync(ThemeId themeId, CancellationToken cancellationToken = default);
    Task SetCustomAudioAsync(string url, bool forcePlay = false, CancellationToken cancellationToken = default);
    Task SetWelcomeCustomAudioAsync(string url, bool forcePlay = false, CancellationToken cancellationToken = default);

    Task SetEnabledAsync(bool enabled, CancellationToken cancellationToken = default);
    Task SetSfxEnabledAsync(bool enabled, CancellationToken cancellationToken = default);
    Task SetMusicEnabledAsync(bool enabled, CancellationToken cancellationToken = default);
    Task<bool> ToggleMusicPlaybackAsync(CancellationToken cancellationToken = default);
    Task SetMusicPausedAsync(bool paused, CancellationToken cancellationToken = default);

    Task SetMasterVolumeAsync(double volume, CancellationToken cancellationToken = default);
    Task SetSfxVolumeAsync(double volume, CancellationToken cancellationToken = default);
    Task SetMusicVolumeAsync(double volume, CancellationToken cancellationToken = default);

    Task SuspendForGameAsync(CancellationToken cancellationToken = default);
    Task ResumeFromGameAsync(CancellationToken cancellationToken = default);
    Task SetStandaloneOverlayModeAsync(bool enabled, CancellationToken cancellationToken = default);
    Task DisposeAllMusicAsync(CancellationToken cancellationToken = default);

    Task PlaySfxAsync(SfxKind kind, CancellationToken cancellationToken = default);
}
