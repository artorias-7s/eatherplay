using System.Text.Json.Serialization;

namespace AetherPlay.Core.Models;

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum ControllerProfileId
{
    Xbox,
    Ds4,
    DualSense,
    Generic,
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum ControllerActionId
{
    NavUp,
    NavDown,
    NavLeft,
    NavRight,
    Confirm,
    Back,
    Start,
    Select,
    AddGame,
    QuickFriends,
    Lb,
    Rb,
    Lt,
    Rt,
    Guide,
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum PromptLayout
{
    Xbox,
    Symbols,
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum NavigationDirection
{
    Up,
    Down,
    Left,
    Right,
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum ControllerActionCategory
{
    Navigation,
    CoreActions,
    LauncherShortcuts,
}

public sealed record ControllerActionMeta(
    ControllerActionId Id,
    string Label,
    string Description,
    ControllerActionCategory Category,
    bool Essential);

public sealed record DetectedControllerProfile(
    ControllerProfileId Id,
    string Label,
    string ShortLabel,
    bool IsStandardMapping,
    PromptLayout PromptLayout,
    string? VendorId,
    string? ProductId);

public sealed class ControllerBindingMap
{
    private readonly Dictionary<ControllerActionId, int?> _bindings;

    public ControllerBindingMap(IDictionary<ControllerActionId, int?> bindings)
    {
        _bindings = new Dictionary<ControllerActionId, int?>(bindings);
    }

    public int? this[ControllerActionId actionId] =>
        _bindings.TryGetValue(actionId, out var val) ? val : null;

    public IReadOnlyDictionary<ControllerActionId, int?> AsReadOnly() => _bindings;

    public ControllerBindingMap WithAssignment(ControllerActionId actionId, int? physicalButtonIndex)
    {
        var copy = new Dictionary<ControllerActionId, int?>(_bindings)
        {
            [actionId] = physicalButtonIndex,
        };
        return new ControllerBindingMap(copy);
    }
}

public sealed class PersistedControllerMappings : Dictionary<ControllerProfileId, Dictionary<ControllerActionId, int?>>
{
}

public sealed record ConflictCheckResult(
    bool HasConflict,
    ControllerActionMeta? ConflictingAction,
    bool CanReplaceWithoutSwap);

public sealed record AssignmentOutcome(
    ControllerBindingMap NextBindings,
    bool Changed,
    string? BlockedReason = null);

public enum AssignmentMode
{
    Assign,
    Swap,
    Replace,
}

public sealed record GamepadButtonState(bool Pressed, double Value);

public sealed record RawGamepadSnapshot
{
    public string PadKey { get; init; } = string.Empty;
    public int PadIndex { get; init; }
    public string DeviceName { get; init; } = string.Empty;
    public bool IsConnected { get; init; }
    public bool IsStandardMapping { get; init; } = true;
    public string? VendorId { get; init; }
    public string? ProductId { get; init; }
    public IReadOnlyList<GamepadButtonState> Buttons { get; init; } = Array.Empty<GamepadButtonState>();
    /// <summary>
    /// Normalized sticks where LeftX/RightX are [-1..1] (-1 left, +1 right)
    /// and LeftY/RightY follow AetherPlay convention (-1 up, +1 down).
    /// </summary>
    public double LeftStickX { get; init; }
    public double LeftStickY { get; init; }
    public double RightStickX { get; init; }
    public double RightStickY { get; init; }
    /// <summary>Optional raw HAT axis [-1..1] for non-standard DirectInput devices.</summary>
    public double? RawHatAxis { get; init; }
}

public sealed record RightStickVector(double X, double Y);

public sealed record ControllerActionEventArgs(
    ControllerActionId Action,
    string PadKey,
    DetectedControllerProfile Profile);

public sealed record NavigationEventArgs(
    NavigationDirection Direction,
    string PadKey,
    DetectedControllerProfile Profile)
{
    /// <summary>
    /// Handlers set HandledAndMoved = true only when focus/selection actually changed
    /// (never at first/last boundaries). Haptic pulse triggers ONLY when HandledAndMoved is true.
    /// </summary>
    public bool HandledAndMoved { get; set; }
}
