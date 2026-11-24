using AetherPlay.Core.Models;
using AetherPlay.Services.Abstractions;
using Microsoft.Extensions.Logging;

namespace AetherPlay.Services.Audio;

/// <summary>
/// Centralized screen-aware audio coordinator.
/// Enforces single-track exclusivity across Welcome Screen and Main Menu transitions:
/// switching to Main Menu always retires & fades out any Welcome track cleanly with a
/// monotonic TrackGeneration guard so two music tracks can never play concurrently.
/// </summary>
public sealed class AudioManager : IAudioManager
{
    private const int DefaultCrossfadeOutMs = 320;
    private const int DefaultFadeInMs = 480;

    private readonly IAudioOutputBackend _backend;
    private readonly ILogger<AudioManager> _logger;
    private readonly SemaphoreSlim _gate = new(1, 1);

    private bool _enabled = true;
    private bool _sfxEnabled = true;
    private bool _musicEnabled = true;
    private bool _musicManuallyPaused;
    private bool _inGameSuspended;
    private bool _standaloneOverlayMode;
    private bool _bootChimePlayed;

    private double _masterVolume = 0.65;
    private double _sfxVolume = 0.78;
    private double _musicVolume = 0.55;

    private ThemeId _themeId = ThemeId.AetherWhiteGold;
    private MusicScene _musicScene = MusicScene.Welcome;
    private string _customDashboardUrl = string.Empty;
    private string _customWelcomeUrl = string.Empty;

    private long _trackGeneration;
    private AudioTrackHandle? _activeCustomTrack;
    private readonly Dictionary<long, AudioTrackHandle> _fadingOutTracks = new();
    private bool _ambientActive;
    private MusicScene _ambientScene = MusicScene.Welcome;
    private ThemeId _ambientTheme = ThemeId.AetherWhiteGold;

    public MusicScene CurrentScene => _musicScene;
    public bool IsMusicPlaying => ComputeIsMusicPlaying();

    public event EventHandler<bool>? PlaybackChanged;

    public AudioManager(IAudioOutputBackend backend, ILogger<AudioManager> logger)
    {
        _backend = backend;
        _logger = logger;
    }

    public AudioStateSnapshot GetMusicState()
    {
        var activeUrl = GetActiveCustomAudioUrl();
        var activeKind = _activeCustomTrack is not null
            ? MusicTrackKind.Custom
            : _ambientActive
                ? MusicTrackKind.Ambient
                : MusicTrackKind.None;

        var activeCount = (_activeCustomTrack is not null ? 1 : 0) + _fadingOutTracks.Count;

        return new AudioStateSnapshot(
            _musicScene,
            activeKind,
            activeUrl,
            activeCount,
            _fadingOutTracks.Count,
            _ambientActive,
            ComputeIsMusicPlaying(),
            _inGameSuspended,
            _standaloneOverlayMode);
    }

    public async Task UnlockAndStartAsync(CancellationToken cancellationToken = default)
    {
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            if (_standaloneOverlayMode) return;
            if (!_bootChimePlayed)
            {
                _bootChimePlayed = true;
                if (CanPlaySfx())
                {
                    await _backend.PlaySfxAsync(SfxKind.WelcomeStartupChime, GetEffectiveSfxVolume(), cancellationToken).ConfigureAwait(false);
                }
            }

            await SyncActiveMusicTrackLockedAsync(forceRestart: false, cancellationToken).ConfigureAwait(false);
        }
        finally
        {
            _gate.Release();
        }

        NotifyPlaybackChanged();
    }

    public async Task SetMusicSceneAsync(MusicScene scene, CancellationToken cancellationToken = default)
    {
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            if (_musicScene == scene) return;
            _logger.LogInformation("Audio scene transition: {OldScene} -> {NewScene}", _musicScene, scene);
            _musicScene = scene;
            await SyncActiveMusicTrackLockedAsync(forceRestart: true, cancellationToken).ConfigureAwait(false);
        }
        finally
        {
            _gate.Release();
        }

        NotifyPlaybackChanged();
    }

    public async Task SetThemeAsync(ThemeId themeId, CancellationToken cancellationToken = default)
    {
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            if (_themeId == themeId) return;
            _themeId = themeId;
            if (ShouldPlayMusic() &&
                string.IsNullOrEmpty(GetActiveCustomAudioUrl()) &&
                _musicScene == MusicScene.Dashboard)
            {
                await StartAmbientLockedAsync(forceRestart: true, cancellationToken).ConfigureAwait(false);
            }
        }
        finally
        {
            _gate.Release();
        }

        NotifyPlaybackChanged();
    }

    public async Task SetCustomAudioAsync(string url, bool forcePlay = false, CancellationToken cancellationToken = default)
    {
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            var normalized = url?.Trim() ?? string.Empty;
            var changed = !string.Equals(_customDashboardUrl, normalized, StringComparison.Ordinal);
            _customDashboardUrl = normalized;
            if (forcePlay && _musicScene == MusicScene.Dashboard)
            {
                _musicManuallyPaused = false;
            }

            if (_musicScene == MusicScene.Dashboard && (changed || forcePlay))
            {
                await SyncActiveMusicTrackLockedAsync(forceRestart: true, cancellationToken).ConfigureAwait(false);
            }
        }
        finally
        {
            _gate.Release();
        }

        NotifyPlaybackChanged();
    }

    public async Task SetWelcomeCustomAudioAsync(string url, bool forcePlay = false, CancellationToken cancellationToken = default)
    {
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            var normalized = url?.Trim() ?? string.Empty;
            var changed = !string.Equals(_customWelcomeUrl, normalized, StringComparison.Ordinal);
            _customWelcomeUrl = normalized;
            if (forcePlay && _musicScene == MusicScene.Welcome)
            {
                _musicManuallyPaused = false;
            }

            if (_musicScene == MusicScene.Welcome && (changed || forcePlay))
            {
                await SyncActiveMusicTrackLockedAsync(forceRestart: true, cancellationToken).ConfigureAwait(false);
            }
        }
        finally
        {
            _gate.Release();
        }

        NotifyPlaybackChanged();
    }

    public async Task SetEnabledAsync(bool enabled, CancellationToken cancellationToken = default)
    {
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            if (_enabled == enabled) return;
            _enabled = enabled;
            await SyncActiveMusicTrackLockedAsync(forceRestart: false, cancellationToken).ConfigureAwait(false);
        }
        finally
        {
            _gate.Release();
        }

        NotifyPlaybackChanged();
    }

    public Task SetSfxEnabledAsync(bool enabled, CancellationToken cancellationToken = default)
    {
        _sfxEnabled = enabled;
        return Task.CompletedTask;
    }

    public async Task SetMusicEnabledAsync(bool enabled, CancellationToken cancellationToken = default)
    {
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            if (_musicEnabled == enabled && (!enabled || !_musicManuallyPaused)) return;
            _musicEnabled = enabled;
            if (enabled)
            {
                _musicManuallyPaused = false;
            }

            await SyncActiveMusicTrackLockedAsync(forceRestart: false, cancellationToken).ConfigureAwait(false);
        }
        finally
        {
            _gate.Release();
        }

        NotifyPlaybackChanged();
    }

    public async Task<bool> ToggleMusicPlaybackAsync(CancellationToken cancellationToken = default)
    {
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            if (!_enabled || !_musicEnabled)
            {
                _musicEnabled = true;
                _musicManuallyPaused = false;
            }
            else
            {
                _musicManuallyPaused = !_musicManuallyPaused;
            }

            await SyncActiveMusicTrackLockedAsync(forceRestart: false, cancellationToken).ConfigureAwait(false);
        }
        finally
        {
            _gate.Release();
        }

        NotifyPlaybackChanged();
        return !_musicManuallyPaused;
    }

    public async Task SetMusicPausedAsync(bool paused, CancellationToken cancellationToken = default)
    {
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            if (_musicManuallyPaused == paused) return;
            _musicManuallyPaused = paused;
            await SyncActiveMusicTrackLockedAsync(forceRestart: false, cancellationToken).ConfigureAwait(false);
        }
        finally
        {
            _gate.Release();
        }

        NotifyPlaybackChanged();
    }

    public async Task SetMasterVolumeAsync(double volume, CancellationToken cancellationToken = default)
    {
        var clamped = Math.Clamp(volume, 0.0, 1.0);
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            if (Math.Abs(_masterVolume - clamped) < 0.001) return;
            _masterVolume = clamped;
            await ApplyCurrentVolumesLockedAsync(cancellationToken).ConfigureAwait(false);
        }
        finally
        {
            _gate.Release();
        }
    }

    public Task SetSfxVolumeAsync(double volume, CancellationToken cancellationToken = default)
    {
        _sfxVolume = Math.Clamp(volume, 0.0, 1.0);
        return Task.CompletedTask;
    }

    public async Task SetMusicVolumeAsync(double volume, CancellationToken cancellationToken = default)
    {
        var clamped = Math.Clamp(volume, 0.0, 1.0);
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            if (Math.Abs(_musicVolume - clamped) < 0.001) return;
            _musicVolume = clamped;
            await ApplyCurrentVolumesLockedAsync(cancellationToken).ConfigureAwait(false);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task SuspendForGameAsync(CancellationToken cancellationToken = default)
    {
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            if (_inGameSuspended) return;
            _inGameSuspended = true;
            _trackGeneration++;
            await RetireActiveCustomLockedAsync(DefaultCrossfadeOutMs, cancellationToken).ConfigureAwait(false);
            await StopAmbientLockedAsync(280, cancellationToken).ConfigureAwait(false);
        }
        finally
        {
            _gate.Release();
        }

        NotifyPlaybackChanged();
    }

    public async Task ResumeFromGameAsync(CancellationToken cancellationToken = default)
    {
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            if (!_inGameSuspended) return;
            _inGameSuspended = false;
            await SyncActiveMusicTrackLockedAsync(forceRestart: false, cancellationToken).ConfigureAwait(false);
        }
        finally
        {
            _gate.Release();
        }

        NotifyPlaybackChanged();
    }

    public async Task SetStandaloneOverlayModeAsync(bool enabled, CancellationToken cancellationToken = default)
    {
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            _standaloneOverlayMode = enabled;
            if (enabled)
            {
                _bootChimePlayed = true;
                _trackGeneration++;
                await RetireAllTracksImmediateLockedAsync(cancellationToken).ConfigureAwait(false);
                await StopAmbientLockedAsync(0, cancellationToken).ConfigureAwait(false);
            }
        }
        finally
        {
            _gate.Release();
        }

        NotifyPlaybackChanged();
    }

    public async Task DisposeAllMusicAsync(CancellationToken cancellationToken = default)
    {
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            _trackGeneration++;
            await RetireAllTracksImmediateLockedAsync(cancellationToken).ConfigureAwait(false);
            await StopAmbientLockedAsync(0, cancellationToken).ConfigureAwait(false);
        }
        finally
        {
            _gate.Release();
        }

        NotifyPlaybackChanged();
    }

    public Task PlaySfxAsync(SfxKind kind, CancellationToken cancellationToken = default)
    {
        if (!CanPlaySfx()) return Task.CompletedTask;
        return _backend.PlaySfxAsync(kind, GetEffectiveSfxVolume(), cancellationToken);
    }

    private async Task SyncActiveMusicTrackLockedAsync(bool forceRestart, CancellationToken cancellationToken)
    {
        var desiredUrl = GetActiveCustomAudioUrl();
        var shouldPlay = ShouldPlayMusic();

        if (!string.IsNullOrEmpty(desiredUrl))
        {
            await StopAmbientLockedAsync(forceRestart ? 300 : 200, cancellationToken).ConfigureAwait(false);

            var current = _activeCustomTrack;
            var needsNewTrack =
                forceRestart ||
                current is null ||
                !string.Equals(current.SourceUrl, desiredUrl, StringComparison.Ordinal) ||
                current.Scene != _musicScene;

            if (!shouldPlay)
            {
                if (current is not null)
                {
                    await RetireActiveCustomLockedAsync(DefaultCrossfadeOutMs, cancellationToken).ConfigureAwait(false);
                }

                return;
            }

            if (!needsNewTrack)
            {
                await _backend.FadeTrackVolumeAsync(current!.Id, GetTargetCustomVolume(), 200, cancellationToken).ConfigureAwait(false);
                return;
            }

            // Retire ALL prior custom tracks before starting the new scene track.
            var generation = ++_trackGeneration;
            await RetireActiveCustomLockedAsync(DefaultCrossfadeOutMs, cancellationToken).ConfigureAwait(false);

            var handleId = await _backend.StartCustomTrackAsync(desiredUrl, _musicScene, 0.0, cancellationToken).ConfigureAwait(false);
            if (_trackGeneration != generation || !ShouldPlayMusic())
            {
                // Race condition defeated: another scene switch occurred while loading.
                await _backend.StopAndDisposeTrackAsync(handleId, 0, cancellationToken).ConfigureAwait(false);
                return;
            }

            _activeCustomTrack = new AudioTrackHandle(handleId, _musicScene, desiredUrl, generation);
            await _backend.FadeTrackVolumeAsync(handleId, GetTargetCustomVolume(), DefaultFadeInMs, cancellationToken).ConfigureAwait(false);
            return;
        }

        // Ambient mode requested: stop any active custom tracks cleanly first.
        if (_activeCustomTrack is not null)
        {
            _trackGeneration++;
            await RetireActiveCustomLockedAsync(DefaultCrossfadeOutMs, cancellationToken).ConfigureAwait(false);
        }

        if (shouldPlay)
        {
            await StartAmbientLockedAsync(forceRestart, cancellationToken).ConfigureAwait(false);
        }
        else
        {
            await StopAmbientLockedAsync(220, cancellationToken).ConfigureAwait(false);
        }
    }

    private async Task StartAmbientLockedAsync(bool forceRestart, CancellationToken cancellationToken)
    {
        var sameAmbient =
            _ambientActive &&
            _ambientScene == _musicScene &&
            (_musicScene == MusicScene.Welcome || _ambientTheme == _themeId);

        if (!forceRestart && sameAmbient)
        {
            await _backend.SetAmbientVolumeAsync(GetEffectiveAmbientVolume(), 200, cancellationToken).ConfigureAwait(false);
            return;
        }

        if (_ambientActive)
        {
            await _backend.StopAmbientSceneAsync(300, cancellationToken).ConfigureAwait(false);
        }

        _ambientScene = _musicScene;
        _ambientTheme = _themeId;
        _ambientActive = true;
        await _backend.StartAmbientSceneAsync(_musicScene, _themeId, GetEffectiveAmbientVolume(), 1400, cancellationToken).ConfigureAwait(false);
    }

    private async Task StopAmbientLockedAsync(int fadeOutMs, CancellationToken cancellationToken)
    {
        if (!_ambientActive) return;
        _ambientActive = false;
        await _backend.StopAmbientSceneAsync(fadeOutMs, cancellationToken).ConfigureAwait(false);
    }

    private async Task RetireActiveCustomLockedAsync(int fadeOutMs, CancellationToken cancellationToken)
    {
        if (_activeCustomTrack is not { } retiring) return;
        _activeCustomTrack = null;
        _fadingOutTracks[retiring.Id] = retiring;

        try
        {
            await _backend.StopAndDisposeTrackAsync(retiring.Id, fadeOutMs, cancellationToken).ConfigureAwait(false);
        }
        finally
        {
            _fadingOutTracks.Remove(retiring.Id);
        }
    }

    private async Task RetireAllTracksImmediateLockedAsync(CancellationToken cancellationToken)
    {
        if (_activeCustomTrack is { } active)
        {
            _activeCustomTrack = null;
            await _backend.StopAndDisposeTrackAsync(active.Id, 0, cancellationToken).ConfigureAwait(false);
        }

        foreach (var id in _fadingOutTracks.Keys.ToList())
        {
            _fadingOutTracks.Remove(id);
            await _backend.StopAndDisposeTrackAsync(id, 0, cancellationToken).ConfigureAwait(false);
        }
    }

    private async Task ApplyCurrentVolumesLockedAsync(CancellationToken cancellationToken)
    {
        if (!ShouldPlayMusic()) return;
        if (_activeCustomTrack is not null)
        {
            await _backend.FadeTrackVolumeAsync(_activeCustomTrack.Id, GetTargetCustomVolume(), 120, cancellationToken).ConfigureAwait(false);
        }
        else if (_ambientActive)
        {
            await _backend.SetAmbientVolumeAsync(GetEffectiveAmbientVolume(), 120, cancellationToken).ConfigureAwait(false);
        }
    }

    private string GetActiveCustomAudioUrl() =>
        _musicScene == MusicScene.Welcome ? _customWelcomeUrl : _customDashboardUrl;

    private bool ShouldPlayMusic() =>
        !_standaloneOverlayMode &&
        _enabled &&
        _musicEnabled &&
        !_musicManuallyPaused &&
        !_inGameSuspended;

    private bool CanPlaySfx() =>
        _enabled && _sfxEnabled && !_inGameSuspended;

    private double GetTargetCustomVolume() =>
        ShouldPlayMusic() ? Math.Clamp(_masterVolume * _musicVolume * 0.92, 0.0, 1.0) : 0.0;

    private double GetEffectiveAmbientVolume() =>
        ShouldPlayMusic() ? Math.Clamp(_masterVolume * _musicVolume * 0.55, 0.0, 1.0) : 0.0;

    private double GetEffectiveSfxVolume() =>
        CanPlaySfx() ? Math.Clamp(_masterVolume * _sfxVolume * 0.85, 0.0, 1.0) : 0.0;

    private bool ComputeIsMusicPlaying()
    {
        if (!ShouldPlayMusic()) return false;
        return !string.IsNullOrEmpty(GetActiveCustomAudioUrl())
            ? _activeCustomTrack is not null
            : _ambientActive;
    }

    private void NotifyPlaybackChanged() => PlaybackChanged?.Invoke(this, IsMusicPlaying);
}
