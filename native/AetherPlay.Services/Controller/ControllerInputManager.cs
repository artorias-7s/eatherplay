using AetherPlay.Core.Controller;
using AetherPlay.Core.Models;
using AetherPlay.Services.Abstractions;
using Microsoft.Extensions.Logging;

namespace AetherPlay.Services.Controller;

/// <summary>
/// Centralized controller input manager handling Xbox, DualShock 4, DualSense, and Generic HID pads.
/// Guarantees:
/// - Rising/falling edge button press & release detection (held buttons never re-trigger).
/// - Per-pad (75ms) & global (40ms) debounce blocking Bluetooth duplicate events.
/// - START opens Settings; SHARE (Select) opens Friends; SELECT+START opens Overlay cleanly without leak.
/// - Navigation boundary protection: vibrates & plays nav SFX ONLY when the target selection/focus moves.
/// </summary>
public sealed class ControllerInputManager : IControllerInputManager
{
    private const long PerPadEdgeDebounceMs = 75;
    private const long GlobalEdgeDebounceMs = 40;
    private const long GuideComboCooldownMs = 500;
    private const long MicroPulseCooldownMs = 75;
    private const long DirectionInitialHoldMs = 290;
    private const long CarouselRepeatMs = 210;
    private const long DefaultRepeatMs = 145;
    private const long SliderRepeatMs = 95;
    private const double StickDeadzone = 0.08;

    private readonly IGamepadBackend _gamepadBackend;
    private readonly IHapticsBackend _hapticsBackend;
    private readonly IAudioManager _audioManager;
    private readonly ITimeProvider _timeProvider;
    private readonly ILogger<ControllerInputManager> _logger;

    private readonly object _sync = new();
    private readonly Dictionary<string, bool[]> _prevButtonsByPad = new(StringComparer.Ordinal);
    private readonly Dictionary<string, Dictionary<int, long>> _lastEdgeByPad = new(StringComparer.Ordinal);
    private readonly Dictionary<int, long> _lastGlobalEdgeByButton = new();

    private PeriodicTimer? _pollTimer;
    private CancellationTokenSource? _pollCts;

    private string? _activePadKey;
    private string? _activePadName;
    private DetectedControllerProfile _activeProfile = ControllerMappingEngine.DetectProfile(null, true);
    private PersistedControllerMappings _persistedMappings = new();
    private ControllerBindingMap _effectiveBindings = ControllerMappingEngine.GetDefaultBindings(ControllerProfileId.Generic, true);

    private NavigationDirection? _lastDirection;
    private long _directionPressedAtMs;
    private long _lastDirectionStepAtMs;
    private long _lastGuideTriggerAtMs = -1000;
    private long _lastMicroPulseAtMs = -1000;
    private bool _comboSelectStartLock;
    private bool _awaitCaptureRelease;
    private ControllerActionId? _captureActionId;
    private IReadOnlyList<int> _pressedPhysicalButtons = Array.Empty<int>();
    private RightStickVector _currentRightStick = new(0, 0);

    public bool IsConnected { get; private set; }
    public string? ActivePadName => _activePadName;
    public DetectedControllerProfile ActiveProfile => _activeProfile;
    public ControllerBindingMap EffectiveBindings => _effectiveBindings;
    public PersistedControllerMappings CustomMappings => _persistedMappings;
    public bool HapticsEnabled { get; set; } = true;
    public bool StandbyMode { get; set; }
    public bool LiveMonitorEnabled { get; set; }
    public bool IsCarouselZoneActive { get; set; } = true;
    public bool IsSliderFocused { get; set; }
    public ControllerActionId? CaptureActionId => _captureActionId;
    public IReadOnlyList<int> PressedPhysicalButtons => _pressedPhysicalButtons;
    public RightStickVector CurrentRightStick => _currentRightStick;

    public event EventHandler<bool>? ConnectionChanged;
    public event EventHandler<DetectedControllerProfile>? ProfileChanged;
    public event EventHandler<NavigationEventArgs>? NavigationRequested;
    public event EventHandler<ControllerActionEventArgs>? ActionTriggered;
    public event EventHandler<ControllerActionEventArgs>? ActionReleased;
    public event EventHandler? OpenSettingsRequested;
    public event EventHandler? OpenFriendsRequested;
    public event EventHandler? ToggleOverlayRequested;
    public event EventHandler<RightStickVector>? RightStickMoved;
    public event EventHandler<(ControllerActionId Target, int ButtonIndex, ConflictCheckResult Conflict)>? MappingConflictDetected;
    public event EventHandler<PersistedControllerMappings>? CustomMappingsChanged;

    public ControllerInputManager(
        IGamepadBackend gamepadBackend,
        IHapticsBackend hapticsBackend,
        IAudioManager audioManager,
        ITimeProvider timeProvider,
        ILogger<ControllerInputManager> logger)
    {
        _gamepadBackend = gamepadBackend;
        _hapticsBackend = hapticsBackend;
        _audioManager = audioManager;
        _timeProvider = timeProvider;
        _logger = logger;
    }

    public void StartPolling(TimeSpan? interval = null)
    {
        StopPolling();
        var period = interval ?? TimeSpan.FromMilliseconds(16);
        _pollCts = new CancellationTokenSource();
        _pollTimer = new PeriodicTimer(period);
        var token = _pollCts.Token;

        _ = Task.Run(async () =>
        {
            try
            {
                while (await _pollTimer.WaitForNextTickAsync(token).ConfigureAwait(false))
                {
                    ProcessFrame();
                }
            }
            catch (OperationCanceledException)
            {
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Unhandled exception inside controller polling loop.");
            }
        }, token);
    }

    public void StopPolling()
    {
        _pollCts?.Cancel();
        _pollTimer?.Dispose();
        _pollCts?.Dispose();
        _pollCts = null;
        _pollTimer = null;
    }

    public void ProcessFrame()
    {
        var now = _timeProvider.UtcNowMilliseconds;
        var pads = _gamepadBackend.PollConnectedPads()
            .Where(p => p.IsConnected)
            .ToList();

        var pad = PickActivePad(pads);
        var nowConnected = pad is not null;
        var connectionChanged = false;
        DetectedControllerProfile? profileToEmit = null;

        lock (_sync)
        {
            if (nowConnected != IsConnected)
            {
                IsConnected = nowConnected;
                connectionChanged = true;
            }

            if (pad is null)
            {
                _activePadKey = null;
                _activePadName = null;
                _comboSelectStartLock = false;
                _lastDirection = null;
                UpdateRightStick(0, 0);
                if (connectionChanged)
                {
                    ConnectionChanged?.Invoke(this, false);
                }

                return;
            }

            var detected = ControllerMappingEngine.DetectProfile(
                pad.DeviceName,
                pad.IsStandardMapping,
                pad.VendorId,
                pad.ProductId);

            if (!Equals(detected, _activeProfile) || _activePadKey != pad.PadKey)
            {
                _activePadKey = pad.PadKey;
                _activePadName = pad.DeviceName;
                _activeProfile = detected;
                _effectiveBindings = ControllerMappingEngine.ResolveEffectiveBindings(detected, _persistedMappings);
                profileToEmit = detected;
            }
        }

        if (connectionChanged)
        {
            ConnectionChanged?.Invoke(this, true);
        }

        if (profileToEmit is not null)
        {
            ProfileChanged?.Invoke(this, profileToEmit);
        }

        // Keep other pads' previous button state synchronized to avoid stale edges on pad switch.
        foreach (var other in pads)
        {
            if (other.PadKey == pad.PadKey) continue;
            var otherProfile = ControllerMappingEngine.DetectProfile(
                other.DeviceName,
                other.IsStandardMapping,
                other.VendorId,
                other.ProductId);
            _prevButtonsByPad[other.PadKey] = NormalizeAllButtons(other, otherProfile);
        }

        var profile = _activeProfile;
        var bindings = _effectiveBindings;
        var pressedNow = NormalizeAllButtons(pad, profile);
        var prevButtons = _prevButtonsByPad.TryGetValue(pad.PadKey, out var prev)
            ? prev
            : new bool[pressedNow.Length];

        if (LiveMonitorEnabled)
        {
            var indices = new List<int>();
            for (var i = 0; i < pressedNow.Length; i++)
            {
                if (pressedNow[i]) indices.Add(i);
            }

            if (!_pressedPhysicalButtons.SequenceEqual(indices))
            {
                _pressedPhysicalButtons = indices;
            }
        }

        // Capture mode for custom button remapping UI.
        if (_captureActionId is { } targetAction)
        {
            UpdateRightStick(0, 0);
            var captured = Array.FindIndex(pressedNow, 0, pressedNow.Length, _ => false);
            for (var i = 0; i < pressedNow.Length; i++)
            {
                var wasDown = i < prevButtons.Length && prevButtons[i];
                if (pressedNow[i] && !wasDown)
                {
                    captured = i;
                    break;
                }
            }

            _prevButtonsByPad[pad.PadKey] = pressedNow;
            if (captured >= 0)
            {
                _captureActionId = null;
                _awaitCaptureRelease = true;

                var conflict = ControllerMappingEngine.FindMappingConflict(bindings, targetAction, captured);
                if (!conflict.HasConflict)
                {
                    var applied = ControllerMappingEngine.ApplyButtonAssignment(
                        bindings,
                        targetAction,
                        captured,
                        AssignmentMode.Assign);
                    if (applied.Changed)
                    {
                        CommitEffectiveBindings(profile, applied.NextBindings);
                        _ = _audioManager.PlaySfxAsync(SfxKind.Confirm);
                        _ = PulseConfirmAsync();
                    }
                }
                else
                {
                    _ = _audioManager.PlaySfxAsync(SfxKind.Confirm);
                    MappingConflictDetected?.Invoke(this, (targetAction, captured, conflict));
                }
            }

            return;
        }

        if (_awaitCaptureRelease)
        {
            if (pressedNow.Any(b => b))
            {
                _prevButtonsByPad[pad.PadKey] = pressedNow;
                return;
            }

            _awaitCaptureRelease = false;
        }

        if (!_lastEdgeByPad.TryGetValue(pad.PadKey, out var padEdges))
        {
            padEdges = new Dictionary<int, long>();
            _lastEdgeByPad[pad.PadKey] = padEdges;
        }

        bool IsPhysicalPressed(int? idx) =>
            idx is >= 0 && idx.Value < pressedNow.Length && pressedNow[idx.Value];

        bool WasPhysicalPressed(int? idx) =>
            idx is >= 0 && idx.Value < prevButtons.Length && prevButtons[idx.Value];

        bool JustPhysicalPressed(int? idx)
        {
            if (idx is null or < 0 || idx.Value >= pressedNow.Length) return false;
            var buttonIdx = idx.Value;
            if (!pressedNow[buttonIdx] || WasPhysicalPressed(buttonIdx)) return false;

            if (padEdges.TryGetValue(buttonIdx, out var prevPadEdge) &&
                now - prevPadEdge < PerPadEdgeDebounceMs)
            {
                return false;
            }

            if (_lastGlobalEdgeByButton.TryGetValue(buttonIdx, out var prevGlobalEdge) &&
                now - prevGlobalEdge < GlobalEdgeDebounceMs)
            {
                return false;
            }

            padEdges[buttonIdx] = now;
            _lastGlobalEdgeByButton[buttonIdx] = now;
            return true;
        }

        bool JustPhysicalReleased(int? idx)
        {
            if (idx is null or < 0 || idx.Value >= pressedNow.Length) return false;
            return !pressedNow[idx.Value] && WasPhysicalPressed(idx.Value);
        }

        // 1. Check SELECT + START combo -> Overlay toggle without leaking Settings/Friends edges.
        var selectIdx = bindings[ControllerActionId.Select];
        var startIdx = bindings[ControllerActionId.Start];
        var selectAndStartDown =
            selectIdx is not null &&
            startIdx is not null &&
            selectIdx != startIdx &&
            IsPhysicalPressed(selectIdx) &&
            IsPhysicalPressed(startIdx);

        if (!selectAndStartDown)
        {
            _comboSelectStartLock = false;
        }

        var selectOrStartJustPressed =
            (selectIdx is >= 0 && IsPhysicalPressed(selectIdx) && !WasPhysicalPressed(selectIdx)) ||
            (startIdx is >= 0 && IsPhysicalPressed(startIdx) && !WasPhysicalPressed(startIdx));

        var guideComboEdge = selectAndStartDown && selectOrStartJustPressed && !_comboSelectStartLock;
        if (guideComboEdge)
        {
            _comboSelectStartLock = true;
        }

        if ((JustPhysicalPressed(bindings[ControllerActionId.Guide]) || guideComboEdge) &&
            now - _lastGuideTriggerAtMs >= GuideComboCooldownMs)
        {
            _lastGuideTriggerAtMs = now;
            _ = _audioManager.PlaySfxAsync(SfxKind.Notification);
            _ = PulseConfirmAsync();
            ActionTriggered?.Invoke(this, new ControllerActionEventArgs(ControllerActionId.Guide, pad.PadKey, profile));
            ToggleOverlayRequested?.Invoke(this, EventArgs.Empty);
            _prevButtonsByPad[pad.PadKey] = pressedNow;
            return;
        }

        // 2. Right-stick telemetry (3D parallax).
        if (!StandbyMode && IsCarouselZoneActive)
        {
            UpdateRightStick(
                ApplyStickDeadzone(pad.RightStickX, StickDeadzone),
                ApplyStickDeadzone(pad.RightStickY, StickDeadzone));
        }
        else
        {
            UpdateRightStick(0, 0);
        }

        // 3. Directional navigation (D-Pad bindings -> Raw Sony HAT -> Left Stick with hysteresis).
        NavigationDirection? dir = null;
        if (IsPhysicalPressed(bindings[ControllerActionId.NavUp])) dir = NavigationDirection.Up;
        else if (IsPhysicalPressed(bindings[ControllerActionId.NavDown])) dir = NavigationDirection.Down;
        else if (IsPhysicalPressed(bindings[ControllerActionId.NavLeft])) dir = NavigationDirection.Left;
        else if (IsPhysicalPressed(bindings[ControllerActionId.NavRight])) dir = NavigationDirection.Right;

        if (dir is null && !profile.IsStandardMapping && pad.RawHatAxis.HasValue)
        {
            dir = ControllerMappingEngine.DecodeRawHatDirection(pad.RawHatAxis.Value);
        }

        dir ??= ResolveStickDirection(pad.LeftStickX, pad.LeftStickY, _lastDirection);

        if (dir is { } activeDir)
        {
            if (activeDir != _lastDirection)
            {
                _lastDirection = activeDir;
                _directionPressedAtMs = now;
                _lastDirectionStepAtMs = now;
                DispatchDirectionalNavigation(activeDir, pad.PadKey, profile);
            }
            else
            {
                var heldMs = now - _directionPressedAtMs;
                var repeatInterval = IsCarouselZoneActive
                    ? CarouselRepeatMs
                    : IsSliderFocused
                        ? SliderRepeatMs
                        : DefaultRepeatMs;

                if (heldMs > DirectionInitialHoldMs && now - _lastDirectionStepAtMs >= repeatInterval)
                {
                    _lastDirectionStepAtMs = now;
                    DispatchDirectionalNavigation(activeDir, pad.PadKey, profile);
                }
            }
        }
        else
        {
            _lastDirection = null;
        }

        // 4. Discrete button press & release detection across mapped actions.
        foreach (var meta in ControllerMappingEngine.Actions)
        {
            if (meta.Id is ControllerActionId.NavUp or ControllerActionId.NavDown or
                ControllerActionId.NavLeft or ControllerActionId.NavRight or ControllerActionId.Guide)
            {
                continue;
            }

            var physBtn = bindings[meta.Id];

            if ((meta.Id == ControllerActionId.Start || meta.Id == ControllerActionId.Select) &&
                _comboSelectStartLock)
            {
                continue;
            }

            if (JustPhysicalPressed(physBtn))
            {
                var args = new ControllerActionEventArgs(meta.Id, pad.PadKey, profile);
                ActionTriggered?.Invoke(this, args);

                if (meta.Id == ControllerActionId.Start)
                {
                    _ = _audioManager.PlaySfxAsync(SfxKind.Confirm);
                    _ = PulseConfirmAsync();
                    OpenSettingsRequested?.Invoke(this, EventArgs.Empty);
                }
                else if (meta.Id == ControllerActionId.Select)
                {
                    _ = _audioManager.PlaySfxAsync(SfxKind.Confirm);
                    _ = PulseConfirmAsync();
                    OpenFriendsRequested?.Invoke(this, EventArgs.Empty);
                }
            }
            else if (JustPhysicalReleased(physBtn))
            {
                ActionReleased?.Invoke(this, new ControllerActionEventArgs(meta.Id, pad.PadKey, profile));
            }
        }

        _prevButtonsByPad[pad.PadKey] = pressedNow;
    }

    public void StartButtonCapture(ControllerActionId actionId)
    {
        _awaitCaptureRelease = true;
        _captureActionId = actionId;
    }

    public void CancelButtonCapture()
    {
        _captureActionId = null;
        _awaitCaptureRelease = false;
    }

    public AssignmentOutcome ResolveMappingConflict(
        ControllerActionId targetActionId,
        int physicalButtonIndex,
        AssignmentMode mode)
    {
        var outcome = ControllerMappingEngine.ApplyButtonAssignment(
            _effectiveBindings,
            targetActionId,
            physicalButtonIndex,
            mode);

        if (outcome.Changed)
        {
            CommitEffectiveBindings(_activeProfile, outcome.NextBindings);
            _ = _audioManager.PlaySfxAsync(SfxKind.Confirm);
            _ = PulseConfirmAsync();
        }
        else if (!string.IsNullOrEmpty(outcome.BlockedReason))
        {
            _ = _audioManager.PlaySfxAsync(SfxKind.Error);
        }

        return outcome;
    }

    public void RestoreDefaultMappings(ControllerProfileId? profileId = null)
    {
        var targetProfile = profileId ?? _activeProfile.Id;
        var next = CloneMappings(_persistedMappings);
        next.Remove(targetProfile);
        _persistedMappings = next;
        if (targetProfile == _activeProfile.Id)
        {
            _effectiveBindings = ControllerMappingEngine.GetDefaultBindings(targetProfile, _activeProfile.IsStandardMapping);
        }

        CustomMappingsChanged?.Invoke(this, CloneMappings(_persistedMappings));
        _ = _audioManager.PlaySfxAsync(SfxKind.Confirm);
        _ = PulseConfirmAsync();
    }

    public void SyncPersistedMappings(PersistedControllerMappings? mappings)
    {
        _persistedMappings = ControllerMappingEngine.SanitizePersistedMappings(mappings);
        _effectiveBindings = ControllerMappingEngine.ResolveEffectiveBindings(_activeProfile, _persistedMappings);
    }

    public Task<bool> PulseNavigationAsync(CancellationToken cancellationToken = default) =>
        FireMicroPulseAsync(30, 0.35, 0.15, cancellationToken);

    public Task<bool> PulseConfirmAsync(CancellationToken cancellationToken = default) =>
        FireMicroPulseAsync(42, 0.35, 0.15, cancellationToken);

    public Task<bool> PulseNotificationAsync(CancellationToken cancellationToken = default) =>
        FireMicroPulseAsync(40, 0.35, 0.15, cancellationToken);

    public Task<bool> PulseTestAsync(CancellationToken cancellationToken = default)
    {
        if (!HapticsEnabled) return Task.FromResult(false);
        return _hapticsBackend.SendVibrationAsync(
            _activePadKey,
            _activeProfile,
            240,
            0.78,
            0.85,
            cancellationToken);
    }

    private void DispatchDirectionalNavigation(
        NavigationDirection direction,
        string padKey,
        DetectedControllerProfile profile)
    {
        var args = new NavigationEventArgs(direction, padKey, profile);
        NavigationRequested?.Invoke(this, args);

        // CRITICAL FIX: Never vibrate or emit nav sound when selection could not move
        // (e.g. first game or last game reached).
        if (!args.HandledAndMoved)
        {
            return;
        }

        _ = _audioManager.PlaySfxAsync(SfxKind.Navigate);
        _ = PulseNavigationAsync();
    }

    private Task<bool> FireMicroPulseAsync(
        int durationMs,
        double weakMagnitude,
        double strongMagnitude,
        CancellationToken cancellationToken)
    {
        if (!HapticsEnabled) return Task.FromResult(false);
        var now = _timeProvider.UtcNowMilliseconds;
        if (now - _lastMicroPulseAtMs < MicroPulseCooldownMs)
        {
            return Task.FromResult(false);
        }

        _lastMicroPulseAtMs = now;
        return _hapticsBackend.SendVibrationAsync(
            _activePadKey,
            _activeProfile,
            durationMs,
            weakMagnitude,
            strongMagnitude,
            cancellationToken);
    }

    private void CommitEffectiveBindings(DetectedControllerProfile profile, ControllerBindingMap nextBindings)
    {
        _effectiveBindings = nextBindings;
        var nextPersisted = CloneMappings(_persistedMappings);
        var overrides = ControllerMappingEngine.ExtractProfileOverrides(profile, nextBindings);
        if (overrides.Count == 0)
        {
            nextPersisted.Remove(profile.Id);
        }
        else
        {
            nextPersisted[profile.Id] = overrides;
        }

        _persistedMappings = nextPersisted;
        CustomMappingsChanged?.Invoke(this, CloneMappings(_persistedMappings));
    }

    private void UpdateRightStick(double x, double y)
    {
        if (Math.Abs(_currentRightStick.X - x) < 0.002 &&
            Math.Abs(_currentRightStick.Y - y) < 0.002)
        {
            return;
        }

        _currentRightStick = new RightStickVector(x, y);
        RightStickMoved?.Invoke(this, _currentRightStick);
    }

    private RawGamepadSnapshot? PickActivePad(IReadOnlyList<RawGamepadSnapshot> pads)
    {
        if (pads.Count == 0) return null;

        if (!string.IsNullOrEmpty(_activePadKey))
        {
            var current = pads.FirstOrDefault(p => p.PadKey == _activePadKey);
            if (current is not null && HasRecentActivity(current))
            {
                return current;
            }
        }

        foreach (var candidate in pads)
        {
            if (HasRecentActivity(candidate))
            {
                return candidate;
            }
        }

        if (!string.IsNullOrEmpty(_activePadKey))
        {
            var current = pads.FirstOrDefault(p => p.PadKey == _activePadKey);
            if (current is not null) return current;
        }

        return pads[0];
    }

    private static bool HasRecentActivity(RawGamepadSnapshot pad)
    {
        if (pad.Buttons.Any(b => b.Pressed || b.Value > 0.35)) return true;
        return Math.Abs(pad.LeftStickX) > 0.28 ||
               Math.Abs(pad.LeftStickY) > 0.28 ||
               Math.Abs(pad.RightStickX) > 0.28 ||
               Math.Abs(pad.RightStickY) > 0.28;
    }

    private static bool[] NormalizeAllButtons(RawGamepadSnapshot snapshot, DetectedControllerProfile profile)
    {
        var result = new bool[snapshot.Buttons.Count];
        for (var i = 0; i < snapshot.Buttons.Count; i++)
        {
            result[i] = ControllerMappingEngine.NormalizeButtonPress(snapshot, i, profile);
        }

        return result;
    }

    private static double ApplyStickDeadzone(double raw, double deadzone)
    {
        var abs = Math.Abs(raw);
        if (abs <= deadzone) return 0;
        var norm = Math.Min(1.0, (abs - deadzone) / (1.0 - deadzone));
        return raw < 0 ? -norm : norm;
    }

    private static NavigationDirection? ResolveStickDirection(
        double leftX,
        double leftY,
        NavigationDirection? prevDir)
    {
        var upThresh = prevDir == NavigationDirection.Up ? -0.38 : -0.55;
        var downThresh = prevDir == NavigationDirection.Down ? 0.38 : 0.55;
        var leftThresh = prevDir == NavigationDirection.Left ? -0.38 : -0.55;
        var rightThresh = prevDir == NavigationDirection.Right ? 0.38 : 0.55;

        if (Math.Abs(leftY) >= Math.Abs(leftX))
        {
            if (leftY < upThresh) return NavigationDirection.Up;
            if (leftY > downThresh) return NavigationDirection.Down;
            if (leftX < leftThresh) return NavigationDirection.Left;
            if (leftX > rightThresh) return NavigationDirection.Right;
        }
        else
        {
            if (leftX < leftThresh) return NavigationDirection.Left;
            if (leftX > rightThresh) return NavigationDirection.Right;
            if (leftY < upThresh) return NavigationDirection.Up;
            if (leftY > downThresh) return NavigationDirection.Down;
        }

        return null;
    }

    private static PersistedControllerMappings CloneMappings(PersistedControllerMappings source)
    {
        var clone = new PersistedControllerMappings();
        foreach (var (profileId, map) in source)
        {
            clone[profileId] = new Dictionary<ControllerActionId, int?>(map);
        }

        return clone;
    }

    public void Dispose()
    {
        StopPolling();
        _ = _hapticsBackend.StopAllAsync();
    }
}
