using AetherPlay.Core.Controller;
using AetherPlay.Core.Models;
using Xunit;

namespace AetherPlay.Tests;

public sealed class ControllerMappingTests
{
    [Fact]
    public void DetectProfile_IdentifiesXboxDualShock4DualSenseAndGeneric()
    {
        var xbox = ControllerMappingEngine.DetectProfile("Xbox Wireless Controller (Vendor: 045e Product: 0b13)", true);
        Assert.Equal(ControllerProfileId.Xbox, xbox.Id);
        Assert.Equal(PromptLayout.Xbox, xbox.PromptLayout);

        var ds4 = ControllerMappingEngine.DetectProfile("Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)", true);
        Assert.Equal(ControllerProfileId.Ds4, ds4.Id);
        Assert.Equal(PromptLayout.Symbols, ds4.PromptLayout);

        var dualsense = ControllerMappingEngine.DetectProfile("DualSense Wireless Controller (Vendor: 054c Product: 0ce6)", false);
        Assert.Equal(ControllerProfileId.DualSense, dualsense.Id);
        Assert.False(dualsense.IsStandardMapping);
        Assert.Equal(PromptLayout.Symbols, dualsense.PromptLayout);

        var generic = ControllerMappingEngine.DetectProfile("8BitDo Pro 2", true);
        Assert.Equal(ControllerProfileId.Generic, generic.Id);
    }

    [Fact]
    public void RawSonyBindings_MapCrossCircleAndOptionsCorrectly()
    {
        var rawBindings = ControllerMappingEngine.GetDefaultBindings(ControllerProfileId.DualSense, isStandardMapping: false);
        Assert.Equal(1, rawBindings[ControllerActionId.Confirm]);
        Assert.Equal(2, rawBindings[ControllerActionId.Back]);
        Assert.Equal(9, rawBindings[ControllerActionId.Start]);
        Assert.Equal(8, rawBindings[ControllerActionId.Select]);
    }

    [Fact]
    public void ApplyButtonAssignment_PreventsReplacingEssentialActionWithoutSwap()
    {
        var defaults = ControllerMappingEngine.GetDefaultBindings(ControllerProfileId.Xbox, true);
        var replaceEssential = ControllerMappingEngine.ApplyButtonAssignment(
            defaults,
            ControllerActionId.Start,
            0, // Confirm (A) is essential
            AssignmentMode.Replace);

        Assert.False(replaceEssential.Changed);
        Assert.NotNull(replaceEssential.BlockedReason);
        Assert.Equal(0, replaceEssential.NextBindings[ControllerActionId.Confirm]);
    }

    [Fact]
    public void ApplyButtonAssignment_SwapsButtonsCleanlyOnConflict()
    {
        var defaults = ControllerMappingEngine.GetDefaultBindings(ControllerProfileId.Xbox, true);
        var swap = ControllerMappingEngine.ApplyButtonAssignment(
            defaults,
            ControllerActionId.Start,
            0,
            AssignmentMode.Swap);

        Assert.True(swap.Changed);
        Assert.Equal(0, swap.NextBindings[ControllerActionId.Start]);
        Assert.Equal(9, swap.NextBindings[ControllerActionId.Confirm]);
    }

    [Fact]
    public void DecodeRawHatDirection_DecodesAllFourCardinalValues()
    {
        Assert.Equal(NavigationDirection.Up, ControllerMappingEngine.DecodeRawHatDirection(-1.0));
        Assert.Equal(NavigationDirection.Right, ControllerMappingEngine.DecodeRawHatDirection(-0.43));
        Assert.Equal(NavigationDirection.Down, ControllerMappingEngine.DecodeRawHatDirection(0.14));
        Assert.Equal(NavigationDirection.Left, ControllerMappingEngine.DecodeRawHatDirection(0.71));
        Assert.Null(ControllerMappingEngine.DecodeRawHatDirection(2.5));
    }

    [Fact]
    public void HidRumblePacketBuilder_GeneratesValidCrc32PacketsForDualSenseAndDs4()
    {
        var dsBt = HidRumblePacketBuilder.BuildDualSenseBtReport31(0.5, 1.0);
        Assert.Equal(78, dsBt.Length);
        Assert.Equal(0x31, dsBt[0]);
        Assert.Equal(128, dsBt[4]);
        Assert.Equal(255, dsBt[5]);

        var expectedCrc = HidRumblePacketBuilder.ComputeBtHidCrc32(0xA2, 0x31, dsBt.AsSpan(1, 73));
        var encodedCrc = (uint)(dsBt[74] | (dsBt[75] << 8) | (dsBt[76] << 16) | (dsBt[77] << 24));
        Assert.Equal(expectedCrc, encodedCrc);

        var ds4Bt = HidRumblePacketBuilder.BuildDualShock4BtReport11(0.25, 0.75);
        Assert.Equal(78, ds4Bt.Length);
        Assert.Equal(0x11, ds4Bt[0]);
        Assert.Equal(64, ds4Bt[6]);
        Assert.Equal(191, ds4Bt[7]);
    }
}
