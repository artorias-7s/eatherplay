using AetherPlay.Core.Models;
using AetherPlay.Services.Abstractions;

namespace AetherPlay.Tests.TestDoubles;

public sealed class FakeTimeProvider : ITimeProvider
{
    public long UtcNowMilliseconds { get; set; } = 1_000;

    public void Advance(long ms) => UtcNowMilliseconds += ms;
}

public sealed class FakeGamepadBackend : IGamepadBackend
{
    public List<RawGamepadSnapshot> Pads { get; } = [];

    public IReadOnlyList<RawGamepadSnapshot> PollConnectedPads() => Pads.ToList();

    public static RawGamepadSnapshot CreateStandardPad(
        string padKey = "xbox:0",
        string deviceName = "Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)",
        bool isStandard = true,
        string? vendorId = "045e",
        string? productId = "0b13",
        int[]? pressedButtons = null,
        double leftX = 0,
        double leftY = 0,
        double rightX = 0,
        double rightY = 0,
        double? rawHat = null)
    {
        var buttons = new GamepadButtonState[18];
        for (var i = 0; i < buttons.Length; i++)
        {
            var isDown = pressedButtons is not null && pressedButtons.Contains(i);
            buttons[i] = new GamepadButtonState(isDown, isDown ? 1.0 : 0.0);
        }

        return new RawGamepadSnapshot
        {
            PadKey = padKey,
            PadIndex = 0,
            DeviceName = deviceName,
            IsConnected = true,
            IsStandardMapping = isStandard,
            VendorId = vendorId,
            ProductId = productId,
            Buttons = buttons,
            LeftStickX = leftX,
            LeftStickY = leftY,
            RightStickX = rightX,
            RightStickY = rightY,
            RawHatAxis = rawHat,
        };
    }
}

public sealed class FakeHapticsBackend : IHapticsBackend
{
    public sealed record VibrationCall(
        string? PadKey,
        DetectedControllerProfile? Profile,
        int DurationMs,
        double WeakMagnitude,
        double StrongMagnitude);

    public List<VibrationCall> Calls { get; } = [];
    public int StopAllCount { get; private set; }
    public string TransportName => "FakeTestHaptics";

    public Task<bool> SendVibrationAsync(
        string? preferredPadKey,
        DetectedControllerProfile? profile,
        int durationMs,
        double weakMagnitude,
        double strongMagnitude,
        CancellationToken cancellationToken = default)
    {
        Calls.Add(new VibrationCall(preferredPadKey, profile, durationMs, weakMagnitude, strongMagnitude));
        return Task.FromResult(true);
    }

    public Task StopAllAsync(CancellationToken cancellationToken = default)
    {
        StopAllCount++;
        return Task.CompletedTask;
    }
}

public sealed class FakeAudioOutputBackend : IAudioOutputBackend
{
    public sealed record TrackRecord(long Id, string SourceUrl, MusicScene Scene, double Volume, bool Disposed);
    public sealed record SfxCall(SfxKind Kind, double Volume);

    private long _nextId = 1;
    public Dictionary<long, TrackRecord> Tracks { get; } = new();
    public List<TrackRecord> ActiveTracks => Tracks.Values.Where(t => !t.Disposed).ToList();
    public List<(MusicScene Scene, ThemeId Theme, double Volume)> AmbientStartCalls { get; } = [];
    public bool AmbientCurrentlyRunning { get; private set; }
    public MusicScene? ActiveAmbientScene { get; private set; }
    public List<SfxCall> SfxCalls { get; } = [];
    public int SimulatedStartDelayMs { get; set; }

    public async Task<long> StartCustomTrackAsync(
        string sourceUrl,
        MusicScene scene,
        double initialVolume,
        CancellationToken cancellationToken = default)
    {
        if (SimulatedStartDelayMs > 0)
        {
            await Task.Delay(SimulatedStartDelayMs, cancellationToken).ConfigureAwait(false);
        }

        var id = Interlocked.Increment(ref _nextId);
        Tracks[id] = new TrackRecord(id, sourceUrl, scene, initialVolume, false);
        return id;
    }

    public Task FadeTrackVolumeAsync(
        long handleId,
        double targetVolume,
        int durationMs,
        CancellationToken cancellationToken = default)
    {
        if (Tracks.TryGetValue(handleId, out var existing) && !existing.Disposed)
        {
            Tracks[handleId] = existing with { Volume = targetVolume };
        }

        return Task.CompletedTask;
    }

    public Task StopAndDisposeTrackAsync(
        long handleId,
        int fadeOutMs,
        CancellationToken cancellationToken = default)
    {
        if (Tracks.TryGetValue(handleId, out var existing))
        {
            Tracks[handleId] = existing with { Volume = 0, Disposed = true };
        }

        return Task.CompletedTask;
    }

    public Task StartAmbientSceneAsync(
        MusicScene scene,
        ThemeId themeId,
        double targetVolume,
        int fadeInMs,
        CancellationToken cancellationToken = default)
    {
        AmbientCurrentlyRunning = true;
        ActiveAmbientScene = scene;
        AmbientStartCalls.Add((scene, themeId, targetVolume));
        return Task.CompletedTask;
    }

    public Task StopAmbientSceneAsync(int fadeOutMs, CancellationToken cancellationToken = default)
    {
        AmbientCurrentlyRunning = false;
        ActiveAmbientScene = null;
        return Task.CompletedTask;
    }

    public Task SetAmbientVolumeAsync(double targetVolume, int fadeMs, CancellationToken cancellationToken = default) =>
        Task.CompletedTask;

    public Task PlaySfxAsync(SfxKind kind, double volume, CancellationToken cancellationToken = default)
    {
        SfxCalls.Add(new SfxCall(kind, volume));
        return Task.CompletedTask;
    }
}
