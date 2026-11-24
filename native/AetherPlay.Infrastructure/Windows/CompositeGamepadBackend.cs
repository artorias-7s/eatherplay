using AetherPlay.Core.Models;
using AetherPlay.Services.Abstractions;

namespace AetherPlay.Infrastructure.Windows;

/// <summary>
/// Combines Windows.Gaming.Input (supporting Xbox, DualSense, DualShock 4, and generic HID)
/// with XInput fallback (which additionally exposes the Guide button bit when not captured by Game Bar),
/// while preventing duplicate pad reporting for the same physical Xbox controller.
/// </summary>
public sealed class CompositeGamepadBackend : IGamepadBackend
{
    private readonly WindowsGamingInputBackend _wgi;
    private readonly XInputGamepadBackend _xinput;

    public CompositeGamepadBackend(WindowsGamingInputBackend wgi, XInputGamepadBackend xinput)
    {
        _wgi = wgi;
        _xinput = xinput;
    }

    public IReadOnlyList<RawGamepadSnapshot> PollConnectedPads()
    {
        var wgiPads = _wgi.PollPads();
        var xinputPads = _xinput.PollPads();

        var combined = new List<RawGamepadSnapshot>(wgiPads.Count + xinputPads.Count);
        var hasWgiXbox = wgiPads.Any(p =>
            string.Equals(p.Snapshot.VendorId, "045e", StringComparison.OrdinalIgnoreCase) ||
            p.Snapshot.DeviceName.Contains("xbox", StringComparison.OrdinalIgnoreCase));

        // If XInput exposes Guide (button 16) on an Xbox pad also exposed by WGI, merge Guide state into WGI
        // instead of returning two separate controllers that would spam duplicate inputs.
        var xinputGuideDown = xinputPads.Any(x => x.Buttons.Count > 16 && x.Buttons[16].Pressed);

        foreach (var (snapshot, _) in wgiPads)
        {
            if (xinputGuideDown &&
                snapshot.Buttons.Count > 16 &&
                (string.Equals(snapshot.VendorId, "045e", StringComparison.OrdinalIgnoreCase) ||
                 snapshot.DeviceName.Contains("xbox", StringComparison.OrdinalIgnoreCase)))
            {
                var patchedButtons = snapshot.Buttons.ToArray();
                patchedButtons[16] = new GamepadButtonState(true, 1.0);
                combined.Add(snapshot with { Buttons = patchedButtons });
            }
            else
            {
                combined.Add(snapshot);
            }
        }

        if (!hasWgiXbox)
        {
            combined.AddRange(xinputPads);
        }

        return combined;
    }
}
