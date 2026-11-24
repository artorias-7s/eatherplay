using System.Text.RegularExpressions;
using AetherPlay.Core.Models;

namespace AetherPlay.Core.Controller;

/// <summary>
/// Pure, deterministic controller profile detection, button remapping, conflict resolution,
/// and DirectInput HAT decoding ported faithfully from controllerMapping.ts.
/// </summary>
public static partial class ControllerMappingEngine
{
    public const int MaxPhysicalButtonIndex = 31;

    public static IReadOnlyList<ControllerActionMeta> Actions { get; } =
    [
        new(ControllerActionId.NavUp, "Navigate Up", "Move highlight up or enter header bar from library", ControllerActionCategory.Navigation, true),
        new(ControllerActionId.NavDown, "Navigate Down", "Move highlight down or enter footer actions", ControllerActionCategory.Navigation, true),
        new(ControllerActionId.NavLeft, "Navigate Left / Previous Game", "Move left through games, tabs, and sliders", ControllerActionCategory.Navigation, true),
        new(ControllerActionId.NavRight, "Navigate Right / Next Game", "Move right through games, tabs, and sliders", ControllerActionCategory.Navigation, true),
        new(ControllerActionId.Confirm, "Confirm / Play", "Launch selected game or activate focused control", ControllerActionCategory.CoreActions, true),
        new(ControllerActionId.Back, "Back / Cancel", "Return to previous menu or close active panel", ControllerActionCategory.CoreActions, true),
        new(ControllerActionId.Start, "Open Settings (Start)", "Toggle Settings menu from anywhere in the launcher", ControllerActionCategory.LauncherShortcuts, false),
        new(ControllerActionId.Select, "Open Friends List (Share)", "Toggle Friends & Party Chat sidebar from anywhere", ControllerActionCategory.LauncherShortcuts, false),
        new(ControllerActionId.AddGame, "Quick Search / Add Game", "Open Quick Search & Add Game dialog", ControllerActionCategory.LauncherShortcuts, false),
        new(ControllerActionId.QuickFriends, "Quick Friends / View Profile", "Jump to Friends or inspect highlighted friend profile", ControllerActionCategory.LauncherShortcuts, false),
        new(ControllerActionId.Lb, "Previous Tab / Category", "Switch to previous Settings tab or open Settings", ControllerActionCategory.LauncherShortcuts, false),
        new(ControllerActionId.Rb, "Next Tab / Trophies", "Switch to next tab or jump to Trophy showcase", ControllerActionCategory.LauncherShortcuts, false),
        new(ControllerActionId.Lt, "Quick Settings Trigger", "Instant Settings drawer toggle shortcut", ControllerActionCategory.LauncherShortcuts, false),
        new(ControllerActionId.Rt, "My Profile Shortcut", "Open or close your AetherPlay Profile page", ControllerActionCategory.LauncherShortcuts, false),
        new(ControllerActionId.Guide, "In-Game Control Center", "Open or close Overlay while playing a game", ControllerActionCategory.LauncherShortcuts, false),
    ];

    private static readonly IReadOnlyDictionary<ControllerActionId, ControllerActionMeta> MetaById =
        Actions.ToDictionary(a => a.Id);

    private static readonly IReadOnlyDictionary<ControllerActionId, int?> StandardDefaultBindings =
        new Dictionary<ControllerActionId, int?>
        {
            [ControllerActionId.NavUp] = 12,
            [ControllerActionId.NavDown] = 13,
            [ControllerActionId.NavLeft] = 14,
            [ControllerActionId.NavRight] = 15,
            [ControllerActionId.Confirm] = 0,
            [ControllerActionId.Back] = 1,
            [ControllerActionId.AddGame] = 2,
            [ControllerActionId.QuickFriends] = 3,
            [ControllerActionId.Lb] = 4,
            [ControllerActionId.Rb] = 5,
            [ControllerActionId.Lt] = 6,
            [ControllerActionId.Rt] = 7,
            [ControllerActionId.Select] = 8,
            [ControllerActionId.Start] = 9,
            [ControllerActionId.Guide] = 16,
        };

    private static readonly IReadOnlyDictionary<ControllerActionId, int?> SonyRawHidDefaultBindings =
        new Dictionary<ControllerActionId, int?>
        {
            [ControllerActionId.NavUp] = 14,
            [ControllerActionId.NavDown] = 16,
            [ControllerActionId.NavLeft] = 17,
            [ControllerActionId.NavRight] = 15,
            [ControllerActionId.Confirm] = 1,
            [ControllerActionId.Back] = 2,
            [ControllerActionId.AddGame] = 0,
            [ControllerActionId.QuickFriends] = 3,
            [ControllerActionId.Lb] = 4,
            [ControllerActionId.Rb] = 5,
            [ControllerActionId.Lt] = 6,
            [ControllerActionId.Rt] = 7,
            [ControllerActionId.Select] = 8,
            [ControllerActionId.Start] = 9,
            [ControllerActionId.Guide] = 12,
        };

    private static readonly IReadOnlyDictionary<int, string> StandardXboxLabels = new Dictionary<int, string>
    {
        [0] = "A", [1] = "B", [2] = "X", [3] = "Y",
        [4] = "LB", [5] = "RB", [6] = "LT", [7] = "RT",
        [8] = "View / Share", [9] = "Menu / Start",
        [10] = "L3 (LS Press)", [11] = "R3 (RS Press)",
        [12] = "D-Pad Up", [13] = "D-Pad Down", [14] = "D-Pad Left", [15] = "D-Pad Right",
        [16] = "Guide",
    };

    private static readonly IReadOnlyDictionary<int, string> StandardDs4Labels = new Dictionary<int, string>
    {
        [0] = "Cross (✕)", [1] = "Circle (○)", [2] = "Square (□)", [3] = "Triangle (△)",
        [4] = "L1", [5] = "R1", [6] = "L2", [7] = "R2",
        [8] = "SHARE", [9] = "OPTIONS", [10] = "L3", [11] = "R3",
        [12] = "D-Pad Up", [13] = "D-Pad Down", [14] = "D-Pad Left", [15] = "D-Pad Right",
        [16] = "PS Button", [17] = "Touchpad",
    };

    private static readonly IReadOnlyDictionary<int, string> StandardDualSenseLabels = new Dictionary<int, string>
    {
        [0] = "Cross (✕)", [1] = "Circle (○)", [2] = "Square (□)", [3] = "Triangle (△)",
        [4] = "L1", [5] = "R1", [6] = "L2", [7] = "R2",
        [8] = "Create (Share)", [9] = "Options (Start)", [10] = "L3", [11] = "R3",
        [12] = "D-Pad Up", [13] = "D-Pad Down", [14] = "D-Pad Left", [15] = "D-Pad Right",
        [16] = "PS Button", [17] = "Touchpad",
    };

    private static readonly IReadOnlyDictionary<int, string> RawSonyLabels = new Dictionary<int, string>
    {
        [0] = "Square (□)", [1] = "Cross (✕)", [2] = "Circle (○)", [3] = "Triangle (△)",
        [4] = "L1", [5] = "R1", [6] = "L2", [7] = "R2",
        [8] = "SHARE / Create", [9] = "OPTIONS", [10] = "L3", [11] = "R3",
        [12] = "PS Button", [13] = "Touchpad", [14] = "Mic / Extra 14",
    };

    private static readonly IReadOnlyDictionary<int, string> GenericLabels = new Dictionary<int, string>
    {
        [0] = "Button 0 (South)", [1] = "Button 1 (East)", [2] = "Button 2 (West)", [3] = "Button 3 (North)",
        [4] = "Button 4 (L1 / LB)", [5] = "Button 5 (R1 / RB)", [6] = "Button 6 (L2 / LT)", [7] = "Button 7 (R2 / RT)",
        [8] = "Button 8 (Share / Select)", [9] = "Button 9 (Start / Menu)", [10] = "Button 10 (L3)", [11] = "Button 11 (R3)",
        [12] = "Button 12 (D-Pad Up)", [13] = "Button 13 (D-Pad Down)", [14] = "Button 14 (D-Pad Left)", [15] = "Button 15 (D-Pad Right)",
        [16] = "Button 16 (Home / Guide)",
    };

    [GeneratedRegex(@"vendor:\s*([0-9a-f]{4})", RegexOptions.IgnoreCase)]
    private static partial Regex VendorRegex();

    [GeneratedRegex(@"product:\s*([0-9a-f]{4})", RegexOptions.IgnoreCase)]
    private static partial Regex ProductRegex();

    [GeneratedRegex(@"vid[_:]([0-9a-f]{4}).*?pid[_:]([0-9a-f]{4})", RegexOptions.IgnoreCase)]
    private static partial Regex VidPidRegex();

    public static ControllerActionMeta GetActionMeta(ControllerActionId actionId) => MetaById[actionId];

    public static (string? VendorId, string? ProductId) ExtractVendorProduct(string? deviceName)
    {
        var raw = (deviceName ?? string.Empty).ToLowerInvariant();
        var vMatch = VendorRegex().Match(raw);
        var pMatch = ProductRegex().Match(raw);
        if (vMatch.Success || pMatch.Success)
        {
            return (
                vMatch.Success ? vMatch.Groups[1].Value : null,
                pMatch.Success ? pMatch.Groups[1].Value : null);
        }

        var vidPid = VidPidRegex().Match(raw);
        if (vidPid.Success)
        {
            return (vidPid.Groups[1].Value, vidPid.Groups[2].Value);
        }

        return (null, null);
    }

    public static DetectedControllerProfile DetectProfile(
        string? deviceName,
        bool isStandardMapping = true,
        string? explicitVendorId = null,
        string? explicitProductId = null)
    {
        var raw = (deviceName ?? string.Empty).ToLowerInvariant();
        var (parsedVid, parsedPid) = ExtractVendorProduct(raw);
        var vendorId = !string.IsNullOrWhiteSpace(explicitVendorId)
            ? explicitVendorId.ToLowerInvariant()
            : parsedVid;
        var productId = !string.IsNullOrWhiteSpace(explicitProductId)
            ? explicitProductId.ToLowerInvariant()
            : parsedPid;

        if (vendorId == "045e" || Regex.IsMatch(raw, @"\bxbox\b|\bxinput\b|x-box|\b045e\b"))
        {
            return new DetectedControllerProfile(
                ControllerProfileId.Xbox,
                "Xbox Controller",
                "Xbox",
                true,
                PromptLayout.Xbox,
                vendorId,
                productId);
        }

        if ((vendorId == "054c" && productId is "0ce6" or "0df2") ||
            Regex.IsMatch(raw, @"dualsense|0ce6|0df2"))
        {
            return new DetectedControllerProfile(
                ControllerProfileId.DualSense,
                "PlayStation 5 (DualSense)",
                "PS5 DualSense",
                isStandardMapping,
                PromptLayout.Symbols,
                vendorId,
                productId);
        }

        if ((vendorId == "054c" && productId is "05c4" or "09cc" or "0ba0") ||
            Regex.IsMatch(raw, @"dualshock|05c4|09cc|0ba0|054c") ||
            (raw.Contains("wireless controller") && !raw.Contains("xbox")))
        {
            return new DetectedControllerProfile(
                ControllerProfileId.Ds4,
                "PlayStation 4 (DualShock 4)",
                "PS4 DualShock 4",
                isStandardMapping,
                PromptLayout.Symbols,
                vendorId,
                productId);
        }

        return new DetectedControllerProfile(
            ControllerProfileId.Generic,
            "Generic Bluetooth / HID Controller",
            "Generic BT",
            isStandardMapping,
            isStandardMapping ? PromptLayout.Xbox : PromptLayout.Symbols,
            vendorId,
            productId);
    }

    public static ControllerBindingMap GetDefaultBindings(
        ControllerProfileId profileId,
        bool isStandardMapping = true)
    {
        if (!isStandardMapping && profileId is ControllerProfileId.Ds4 or ControllerProfileId.DualSense)
        {
            return new ControllerBindingMap(new Dictionary<ControllerActionId, int?>(SonyRawHidDefaultBindings));
        }

        return new ControllerBindingMap(new Dictionary<ControllerActionId, int?>(StandardDefaultBindings));
    }

    public static ControllerBindingMap ResolveEffectiveBindings(
        DetectedControllerProfile profile,
        PersistedControllerMappings? persisted)
    {
        var defaults = GetDefaultBindings(profile.Id, profile.IsStandardMapping);
        if (persisted is null || !persisted.TryGetValue(profile.Id, out var overrides) || overrides is null)
        {
            return defaults;
        }

        var merged = new Dictionary<ControllerActionId, int?>(defaults.AsReadOnly());
        foreach (var action in Actions)
        {
            if (!overrides.TryGetValue(action.Id, out var val))
            {
                continue;
            }

            if (val is null && !action.Essential)
            {
                merged[action.Id] = null;
            }
            else if (val is >= 0 and <= MaxPhysicalButtonIndex)
            {
                merged[action.Id] = val;
            }
        }

        return new ControllerBindingMap(merged);
    }

    public static Dictionary<ControllerActionId, int?> ExtractProfileOverrides(
        DetectedControllerProfile profile,
        ControllerBindingMap effective)
    {
        var defaults = GetDefaultBindings(profile.Id, profile.IsStandardMapping);
        var overrides = new Dictionary<ControllerActionId, int?>();
        foreach (var action in Actions)
        {
            var val = effective[action.Id];
            if (val != defaults[action.Id])
            {
                overrides[action.Id] = val;
            }
        }

        return overrides;
    }

    public static string GetPhysicalButtonLabel(int? buttonIndex, DetectedControllerProfile profile)
    {
        if (buttonIndex is null or < 0)
        {
            return "Unassigned";
        }

        var idx = buttonIndex.Value;
        return profile.Id switch
        {
            ControllerProfileId.Xbox => StandardXboxLabels.GetValueOrDefault(idx, $"Button {idx}"),
            ControllerProfileId.Ds4 => profile.IsStandardMapping
                ? StandardDs4Labels.GetValueOrDefault(idx, $"Button {idx}")
                : RawSonyLabels.GetValueOrDefault(idx, $"Button {idx}"),
            ControllerProfileId.DualSense => profile.IsStandardMapping
                ? StandardDualSenseLabels.GetValueOrDefault(idx, $"Button {idx}")
                : RawSonyLabels.GetValueOrDefault(idx, $"Button {idx}"),
            _ => GenericLabels.GetValueOrDefault(idx, $"Button {idx}"),
        };
    }

    public static ConflictCheckResult FindMappingConflict(
        ControllerBindingMap bindings,
        ControllerActionId targetActionId,
        int physicalButtonIndex)
    {
        foreach (var action in Actions)
        {
            if (action.Id == targetActionId) continue;
            if (bindings[action.Id] == physicalButtonIndex)
            {
                return new ConflictCheckResult(true, action, !action.Essential);
            }
        }

        return new ConflictCheckResult(false, null, true);
    }

    public static AssignmentOutcome ApplyButtonAssignment(
        ControllerBindingMap bindings,
        ControllerActionId targetActionId,
        int physicalButtonIndex,
        AssignmentMode mode)
    {
        if (physicalButtonIndex is < 0 or > MaxPhysicalButtonIndex)
        {
            return new AssignmentOutcome(bindings, false, $"Physical button index {physicalButtonIndex} is out of range (0..{MaxPhysicalButtonIndex}).");
        }

        var prevTargetButton = bindings[targetActionId];
        if (prevTargetButton == physicalButtonIndex)
        {
            return new AssignmentOutcome(bindings, false);
        }

        var conflict = FindMappingConflict(bindings, targetActionId, physicalButtonIndex);
        if (!conflict.HasConflict || conflict.ConflictingAction is null)
        {
            return new AssignmentOutcome(bindings.WithAssignment(targetActionId, physicalButtonIndex), true);
        }

        var other = conflict.ConflictingAction;
        if (mode == AssignmentMode.Swap)
        {
            if (prevTargetButton is null && other.Essential)
            {
                return new AssignmentOutcome(
                    bindings,
                    false,
                    $"\"{other.Label}\" is essential and cannot become unassigned.");
            }

            var swapped = bindings
                .WithAssignment(targetActionId, physicalButtonIndex)
                .WithAssignment(other.Id, prevTargetButton);
            return new AssignmentOutcome(swapped, true);
        }

        if (mode == AssignmentMode.Replace)
        {
            if (other.Essential)
            {
                return new AssignmentOutcome(
                    bindings,
                    false,
                    $"\"{other.Label}\" is an essential action and cannot be left unassigned. Choose Swap Bindings instead.");
            }

            var replaced = bindings
                .WithAssignment(targetActionId, physicalButtonIndex)
                .WithAssignment(other.Id, null);
            return new AssignmentOutcome(replaced, true);
        }

        return new AssignmentOutcome(bindings, false);
    }

    public static PersistedControllerMappings SanitizePersistedMappings(PersistedControllerMappings? raw)
    {
        var output = new PersistedControllerMappings();
        if (raw is null) return output;

        foreach (var profileId in Enum.GetValues<ControllerProfileId>())
        {
            if (!raw.TryGetValue(profileId, out var rawProfile) || rawProfile is null) continue;
            var cleaned = new Dictionary<ControllerActionId, int?>();
            foreach (var (actionId, buttonIdx) in rawProfile)
            {
                if (!MetaById.TryGetValue(actionId, out var meta)) continue;
                if (buttonIdx is null && !meta.Essential)
                {
                    cleaned[actionId] = null;
                }
                else if (buttonIdx is >= 0 and <= MaxPhysicalButtonIndex)
                {
                    cleaned[actionId] = buttonIdx;
                }
            }

            if (cleaned.Count > 0)
            {
                output[profileId] = cleaned;
            }
        }

        return output;
    }

    public static NavigationDirection? DecodeRawHatDirection(double hatAxisValue)
    {
        if (!double.IsFinite(hatAxisValue) || hatAxisValue > 1.05 || hatAxisValue < -1.05)
        {
            return null;
        }

        if (hatAxisValue <= -0.82) return NavigationDirection.Up;
        if (hatAxisValue is <= -0.25 and >= -0.6) return NavigationDirection.Right;
        if (hatAxisValue is >= -0.05 and <= 0.3) return NavigationDirection.Down;
        if (hatAxisValue is >= 0.55 and <= 0.88) return NavigationDirection.Left;
        return null;
    }

    public static bool NormalizeButtonPress(
        RawGamepadSnapshot snapshot,
        int buttonIndex,
        DetectedControllerProfile profile)
    {
        if (buttonIndex < 0 || buttonIndex >= snapshot.Buttons.Count)
        {
            return false;
        }

        var btn = snapshot.Buttons[buttonIndex];
        if (btn.Pressed) return true;

        // Analog triggers (LT = 6, RT = 7) act as digital buttons past deadzone threshold.
        if (buttonIndex is 6 or 7)
        {
            return btn.Value > (profile.IsStandardMapping ? 0.55 : 0.40);
        }

        return false;
    }
}
