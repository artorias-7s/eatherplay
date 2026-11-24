using AetherPlay.Core.Models;
using AetherPlay.Services.Audio;
using AetherPlay.Services.Controller;
using AetherPlay.Services.Navigation;
using AetherPlay.Tests.TestDoubles;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace AetherPlay.Tests;

public sealed class ControllerInputManagerTests
{
    private static (
        ControllerInputManager Manager,
        FakeGamepadBackend Gamepad,
        FakeHapticsBackend Haptics,
        FakeAudioOutputBackend Audio,
        FakeTimeProvider Time) CreateRig()
    {
        var time = new FakeTimeProvider();
        var gamepad = new FakeGamepadBackend();
        var haptics = new FakeHapticsBackend();
        var audioBackend = new FakeAudioOutputBackend();
        var audio = new AudioManager(audioBackend, NullLogger<AudioManager>.Instance);
        var mgr = new ControllerInputManager(
            gamepad,
            haptics,
            audio,
            time,
            NullLogger<ControllerInputManager>.Instance);
        return (mgr, gamepad, haptics, audioBackend, time);
    }

    [Fact]
    public void StartOpensSettings_AndShareOpensFriends_WithNoHoldSpam()
    {
        var (mgr, gamepad, _, _, time) = CreateRig();
        var settingsCount = 0;
        var friendsCount = 0;
        var released = new List<ControllerActionId>();

        mgr.OpenSettingsRequested += (_, _) => settingsCount++;
        mgr.OpenFriendsRequested += (_, _) => friendsCount++;
        mgr.ActionReleased += (_, e) => released.Add(e.Action);

        // Hold START (button 9) across multiple frames -> must trigger exactly ONCE.
        gamepad.Pads.Add(FakeGamepadBackend.CreateStandardPad(pressedButtons: [9]));
        mgr.ProcessFrame();
        time.Advance(30);
        mgr.ProcessFrame();
        time.Advance(100);
        mgr.ProcessFrame();
        Assert.Equal(1, settingsCount);
        Assert.Equal(0, friendsCount);

        // Release START -> release event emitted cleanly.
        gamepad.Pads[0] = FakeGamepadBackend.CreateStandardPad(pressedButtons: []);
        time.Advance(50);
        mgr.ProcessFrame();
        Assert.Contains(ControllerActionId.Start, released);

        // Press SHARE / View (button 8) -> opens Friends once.
        gamepad.Pads[0] = FakeGamepadBackend.CreateStandardPad(pressedButtons: [8]);
        time.Advance(100);
        mgr.ProcessFrame();
        Assert.Equal(1, friendsCount);
        Assert.Equal(1, settingsCount);
    }

    [Fact]
    public void DuplicateBluetoothButtonPressWithin75ms_IsSuppressed()
    {
        var (mgr, gamepad, _, _, time) = CreateRig();
        var confirmCount = 0;
        mgr.ActionTriggered += (_, e) =>
        {
            if (e.Action == ControllerActionId.Confirm) confirmCount++;
        };

        // First press at t=1000
        gamepad.Pads.Add(FakeGamepadBackend.CreateStandardPad(pressedButtons: [0]));
        mgr.ProcessFrame();

        // Bounce release at t=1016, spurious re-press at t=1032 (within 75ms debounce window)
        time.Advance(16);
        gamepad.Pads[0] = FakeGamepadBackend.CreateStandardPad(pressedButtons: []);
        mgr.ProcessFrame();

        time.Advance(16);
        gamepad.Pads[0] = FakeGamepadBackend.CreateStandardPad(pressedButtons: [0]);
        mgr.ProcessFrame();

        Assert.Equal(1, confirmCount);

        // Release & deliberate second press after >75ms succeeds
        time.Advance(50);
        gamepad.Pads[0] = FakeGamepadBackend.CreateStandardPad(pressedButtons: []);
        mgr.ProcessFrame();

        time.Advance(50);
        gamepad.Pads[0] = FakeGamepadBackend.CreateStandardPad(pressedButtons: [0]);
        mgr.ProcessFrame();

        Assert.Equal(2, confirmCount);
    }

    [Fact]
    public void NavigationBoundaryGuard_SuppressesVibrationAtFirstAndLastItem()
    {
        var (mgr, gamepad, haptics, audio, time) = CreateRig();
        var carousel = new CarouselNavigationGuard();
        carousel.UpdateCount(3, preferredIndex: 0); // 3 games, currently on first game (index 0)

        mgr.NavigationRequested += (_, e) =>
        {
            e.HandledAndMoved = e.Direction switch
            {
                NavigationDirection.Left => carousel.TryMovePrevious(),
                NavigationDirection.Right => carousel.TryMoveNext(),
                _ => false,
            };
        };

        // Attempt to navigate LEFT at index 0 -> blocked at boundary -> ZERO vibration & ZERO navigate sound!
        gamepad.Pads.Add(FakeGamepadBackend.CreateStandardPad(pressedButtons: [14]));
        mgr.ProcessFrame();
        Assert.Equal(0, carousel.SelectedIndex);
        Assert.Empty(haptics.Calls);
        Assert.Empty(audio.SfxCalls);

        // Release
        time.Advance(100);
        gamepad.Pads[0] = FakeGamepadBackend.CreateStandardPad(pressedButtons: []);
        mgr.ProcessFrame();

        // Move RIGHT from 0 -> 1 -> succeeds -> 1 vibration pulse + 1 nav sound
        time.Advance(100);
        gamepad.Pads[0] = FakeGamepadBackend.CreateStandardPad(pressedButtons: [15]);
        mgr.ProcessFrame();
        Assert.Equal(1, carousel.SelectedIndex);
        Assert.Single(haptics.Calls);
        Assert.Single(audio.SfxCalls);

        // Move RIGHT from 1 -> 2 (last game) after cooldown
        time.Advance(100);
        gamepad.Pads[0] = FakeGamepadBackend.CreateStandardPad(pressedButtons: []);
        mgr.ProcessFrame();
        time.Advance(100);
        gamepad.Pads[0] = FakeGamepadBackend.CreateStandardPad(pressedButtons: [15]);
        mgr.ProcessFrame();
        Assert.Equal(2, carousel.SelectedIndex);
        Assert.Equal(2, haptics.Calls.Count);

        // Attempt to move RIGHT past last game (index 2) -> blocked -> NO additional vibration!
        time.Advance(100);
        gamepad.Pads[0] = FakeGamepadBackend.CreateStandardPad(pressedButtons: []);
        mgr.ProcessFrame();
        time.Advance(100);
        gamepad.Pads[0] = FakeGamepadBackend.CreateStandardPad(pressedButtons: [15]);
        mgr.ProcessFrame();
        Assert.Equal(2, carousel.SelectedIndex);
        Assert.Equal(2, haptics.Calls.Count);
        Assert.Equal(2, audio.SfxCalls.Count);
    }

    [Fact]
    public void SelectPlusStartCombo_OpensOverlayWithoutTriggeringSettingsOrFriends()
    {
        var (mgr, gamepad, _, _, _) = CreateRig();
        var overlayCount = 0;
        var settingsCount = 0;
        var friendsCount = 0;

        mgr.ToggleOverlayRequested += (_, _) => overlayCount++;
        mgr.OpenSettingsRequested += (_, _) => settingsCount++;
        mgr.OpenFriendsRequested += (_, _) => friendsCount++;

        gamepad.Pads.Add(FakeGamepadBackend.CreateStandardPad(pressedButtons: [8, 9]));
        mgr.ProcessFrame();

        Assert.Equal(1, overlayCount);
        Assert.Equal(0, settingsCount);
        Assert.Equal(0, friendsCount);
    }
}
