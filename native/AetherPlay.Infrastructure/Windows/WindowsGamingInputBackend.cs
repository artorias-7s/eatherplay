using AetherPlay.Core.Models;
using Windows.Gaming.Input;

namespace AetherPlay.Infrastructure.Windows;

/// <summary>
/// Supported Windows Runtime Windows.Gaming.Input.Gamepad backend.
/// Reads Xbox, PlayStation DualSense, DualShock 4, and Bluetooth standard gamepads natively,
/// normalizing Y axes to AetherPlay convention (-1 = UP, +1 = DOWN).
/// </summary>
public sealed class WindowsGamingInputBackend
{
    public IReadOnlyList<(RawGamepadSnapshot Snapshot, Gamepad NativePad)> PollPads()
    {
        var gamepads = Gamepad.Gamepads;
        if (gamepads.Count == 0)
        {
            return Array.Empty<(RawGamepadSnapshot, Gamepad)>();
        }

        var results = new List<(RawGamepadSnapshot, Gamepad)>(gamepads.Count);
        for (var i = 0; i < gamepads.Count; i++)
        {
            var gp = gamepads[i];
            var reading = gp.GetCurrentReading();
            var raw = RawGameController.FromGameController(gp);

            var vidHex = raw is not null ? raw.HardwareVendorId.ToString("x4") : null;
            var pidHex = raw is not null ? raw.HardwareProductId.ToString("x4") : null;
            var name = !string.IsNullOrWhiteSpace(raw?.DisplayName)
                ? raw!.DisplayName
                : $"Windows Gamepad #{i + 1}";

            var b = reading.Buttons;
            var buttons = new GamepadButtonState[17];
            buttons[0] = new(b.HasFlag(GamepadButtons.A), b.HasFlag(GamepadButtons.A) ? 1.0 : 0.0);
            buttons[1] = new(b.HasFlag(GamepadButtons.B), b.HasFlag(GamepadButtons.B) ? 1.0 : 0.0);
            buttons[2] = new(b.HasFlag(GamepadButtons.X), b.HasFlag(GamepadButtons.X) ? 1.0 : 0.0);
            buttons[3] = new(b.HasFlag(GamepadButtons.Y), b.HasFlag(GamepadButtons.Y) ? 1.0 : 0.0);
            buttons[4] = new(b.HasFlag(GamepadButtons.LeftShoulder), b.HasFlag(GamepadButtons.LeftShoulder) ? 1.0 : 0.0);
            buttons[5] = new(b.HasFlag(GamepadButtons.RightShoulder), b.HasFlag(GamepadButtons.RightShoulder) ? 1.0 : 0.0);
            buttons[6] = new(reading.LeftTrigger > 0.55, reading.LeftTrigger);
            buttons[7] = new(reading.RightTrigger > 0.55, reading.RightTrigger);
            buttons[8] = new(b.HasFlag(GamepadButtons.View), b.HasFlag(GamepadButtons.View) ? 1.0 : 0.0);
            buttons[9] = new(b.HasFlag(GamepadButtons.Menu), b.HasFlag(GamepadButtons.Menu) ? 1.0 : 0.0);
            buttons[10] = new(b.HasFlag(GamepadButtons.LeftThumbstick), b.HasFlag(GamepadButtons.LeftThumbstick) ? 1.0 : 0.0);
            buttons[11] = new(b.HasFlag(GamepadButtons.RightThumbstick), b.HasFlag(GamepadButtons.RightThumbstick) ? 1.0 : 0.0);
            buttons[12] = new(b.HasFlag(GamepadButtons.DPadUp), b.HasFlag(GamepadButtons.DPadUp) ? 1.0 : 0.0);
            buttons[13] = new(b.HasFlag(GamepadButtons.DPadDown), b.HasFlag(GamepadButtons.DPadDown) ? 1.0 : 0.0);
            buttons[14] = new(b.HasFlag(GamepadButtons.DPadLeft), b.HasFlag(GamepadButtons.DPadLeft) ? 1.0 : 0.0);
            buttons[15] = new(b.HasFlag(GamepadButtons.DPadRight), b.HasFlag(GamepadButtons.DPadRight) ? 1.0 : 0.0);
            buttons[16] = new(false, 0.0); // WGI reserves Guide/System button for Windows Game Bar

            var key = raw is not null
                ? $"wgi:{vidHex}:{pidHex}:{raw.NonRoamableId}"
                : $"wgi:idx:{i}";

            var snapshot = new RawGamepadSnapshot
            {
                PadKey = key,
                PadIndex = i,
                DeviceName = name,
                IsConnected = true,
                IsStandardMapping = true,
                VendorId = vidHex,
                ProductId = pidHex,
                Buttons = buttons,
                LeftStickX = reading.LeftThumbstickX,
                LeftStickY = -reading.LeftThumbstickY,
                RightStickX = reading.RightThumbstickX,
                RightStickY = -reading.RightThumbstickY,
            };

            results.Add((snapshot, gp));
        }

        return results;
    }

    public static void SetVibration(Gamepad pad, double weakMagnitude, double strongMagnitude)
    {
        pad.Vibration = new GamepadVibration
        {
            LeftMotor = Math.Clamp(strongMagnitude, 0.0, 1.0),
            RightMotor = Math.Clamp(weakMagnitude, 0.0, 1.0),
            LeftTrigger = 0.0,
            RightTrigger = 0.0,
        };
    }
}
