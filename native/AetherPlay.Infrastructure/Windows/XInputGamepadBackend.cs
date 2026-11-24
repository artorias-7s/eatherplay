using System.Runtime.InteropServices;
using AetherPlay.Core.Models;

namespace AetherPlay.Infrastructure.Windows;

/// <summary>
/// Native Windows XInput backend (xinput1_4.dll with xinput9_1_0.dll fallback) for Xbox & XInput-compatible controllers.
/// Note: XInput sThumbLY/RY are +32767 = UP, -32768 = DOWN; this backend normalizes Y to -1.0 = UP, +1.0 = DOWN.
/// </summary>
public sealed class XInputGamepadBackend
{
    private const int MaxUsers = 4;
    private const uint ErrorSuccess = 0;

    [Flags]
    private enum XInputButtons : ushort
    {
        DPadUp = 0x0001,
        DPadDown = 0x0002,
        DPadLeft = 0x0004,
        DPadRight = 0x0008,
        Start = 0x0010,
        Back = 0x0020,
        LeftThumb = 0x0040,
        RightThumb = 0x0080,
        LeftShoulder = 0x0100,
        RightShoulder = 0x0200,
        Guide = 0x0400,
        A = 0x1000,
        B = 0x2000,
        X = 0x4000,
        Y = 0x8000,
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct XInputGamepad
    {
        public ushort wButtons;
        public byte bLeftTrigger;
        public byte bRightTrigger;
        public short sThumbLX;
        public short sThumbLY;
        public short sThumbRX;
        public short sThumbRY;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct XInputState
    {
        public uint dwPacketNumber;
        public XInputGamepad Gamepad;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct XInputVibration
    {
        public ushort wLeftMotorSpeed;
        public ushort wRightMotorSpeed;
    }

    [DllImport("xinput1_4.dll", EntryPoint = "XInputGetState")]
    private static extern uint XInputGetState14(int dwUserIndex, out XInputState pState);

    [DllImport("xinput1_4.dll", EntryPoint = "XInputSetState")]
    private static extern uint XInputSetState14(int dwUserIndex, ref XInputVibration pVibration);

    [DllImport("xinput9_1_0.dll", EntryPoint = "XInputGetState")]
    private static extern uint XInputGetState910(int dwUserIndex, out XInputState pState);

    [DllImport("xinput9_1_0.dll", EntryPoint = "XInputSetState")]
    private static extern uint XInputSetState910(int dwUserIndex, ref XInputVibration pVibration);

    private bool _preferLegacyDll;

    public IReadOnlyList<RawGamepadSnapshot> PollPads()
    {
        var list = new List<RawGamepadSnapshot>(MaxUsers);
        for (var i = 0; i < MaxUsers; i++)
        {
            if (!TryGetState(i, out var state)) continue;
            var gp = state.Gamepad;
            var buttons = (XInputButtons)gp.wButtons;

            var btnStates = new GamepadButtonState[17];
            btnStates[0] = new(buttons.HasFlag(XInputButtons.A), buttons.HasFlag(XInputButtons.A) ? 1.0 : 0.0);
            btnStates[1] = new(buttons.HasFlag(XInputButtons.B), buttons.HasFlag(XInputButtons.B) ? 1.0 : 0.0);
            btnStates[2] = new(buttons.HasFlag(XInputButtons.X), buttons.HasFlag(XInputButtons.X) ? 1.0 : 0.0);
            btnStates[3] = new(buttons.HasFlag(XInputButtons.Y), buttons.HasFlag(XInputButtons.Y) ? 1.0 : 0.0);
            btnStates[4] = new(buttons.HasFlag(XInputButtons.LeftShoulder), buttons.HasFlag(XInputButtons.LeftShoulder) ? 1.0 : 0.0);
            btnStates[5] = new(buttons.HasFlag(XInputButtons.RightShoulder), buttons.HasFlag(XInputButtons.RightShoulder) ? 1.0 : 0.0);
            var ltVal = gp.bLeftTrigger / 255.0;
            var rtVal = gp.bRightTrigger / 255.0;
            btnStates[6] = new(ltVal > 0.55, ltVal);
            btnStates[7] = new(rtVal > 0.55, rtVal);
            btnStates[8] = new(buttons.HasFlag(XInputButtons.Back), buttons.HasFlag(XInputButtons.Back) ? 1.0 : 0.0);
            btnStates[9] = new(buttons.HasFlag(XInputButtons.Start), buttons.HasFlag(XInputButtons.Start) ? 1.0 : 0.0);
            btnStates[10] = new(buttons.HasFlag(XInputButtons.LeftThumb), buttons.HasFlag(XInputButtons.LeftThumb) ? 1.0 : 0.0);
            btnStates[11] = new(buttons.HasFlag(XInputButtons.RightThumb), buttons.HasFlag(XInputButtons.RightThumb) ? 1.0 : 0.0);
            btnStates[12] = new(buttons.HasFlag(XInputButtons.DPadUp), buttons.HasFlag(XInputButtons.DPadUp) ? 1.0 : 0.0);
            btnStates[13] = new(buttons.HasFlag(XInputButtons.DPadDown), buttons.HasFlag(XInputButtons.DPadDown) ? 1.0 : 0.0);
            btnStates[14] = new(buttons.HasFlag(XInputButtons.DPadLeft), buttons.HasFlag(XInputButtons.DPadLeft) ? 1.0 : 0.0);
            btnStates[15] = new(buttons.HasFlag(XInputButtons.DPadRight), buttons.HasFlag(XInputButtons.DPadRight) ? 1.0 : 0.0);
            btnStates[16] = new(buttons.HasFlag(XInputButtons.Guide), buttons.HasFlag(XInputButtons.Guide) ? 1.0 : 0.0);

            list.Add(new RawGamepadSnapshot
            {
                PadKey = $"xinput:{i}",
                PadIndex = i,
                DeviceName = $"Xbox Controller (XInput #{i + 1})",
                IsConnected = true,
                IsStandardMapping = true,
                VendorId = "045e",
                ProductId = null,
                Buttons = btnStates,
                LeftStickX = NormalizeShortAxis(gp.sThumbLX),
                LeftStickY = -NormalizeShortAxis(gp.sThumbLY),
                RightStickX = NormalizeShortAxis(gp.sThumbRX),
                RightStickY = -NormalizeShortAxis(gp.sThumbRY),
            });
        }

        return list;
    }

    public bool TrySetVibration(int userIndex, double weakMagnitude, double strongMagnitude)
    {
        if (userIndex is < 0 or >= MaxUsers) return false;
        var vib = new XInputVibration
        {
            wLeftMotorSpeed = (ushort)Math.Round(Math.Clamp(strongMagnitude, 0.0, 1.0) * 65535.0),
            wRightMotorSpeed = (ushort)Math.Round(Math.Clamp(weakMagnitude, 0.0, 1.0) * 65535.0),
        };

        try
        {
            if (!_preferLegacyDll)
            {
                return XInputSetState14(userIndex, ref vib) == ErrorSuccess;
            }
        }
        catch (DllNotFoundException)
        {
            _preferLegacyDll = true;
        }

        try
        {
            return XInputSetState910(userIndex, ref vib) == ErrorSuccess;
        }
        catch
        {
            return false;
        }
    }

    private bool TryGetState(int userIndex, out XInputState state)
    {
        try
        {
            if (!_preferLegacyDll)
            {
                return XInputGetState14(userIndex, out state) == ErrorSuccess;
            }
        }
        catch (DllNotFoundException)
        {
            _preferLegacyDll = true;
        }

        try
        {
            return XInputGetState910(userIndex, out state) == ErrorSuccess;
        }
        catch
        {
            state = default;
            return false;
        }
    }

    private static double NormalizeShortAxis(short raw) =>
        raw < 0 ? raw / 32768.0 : raw / 32767.0;
}
