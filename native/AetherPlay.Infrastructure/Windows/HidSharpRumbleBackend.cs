using System.Collections.Concurrent;
using AetherPlay.Core.Controller;
using AetherPlay.Core.Models;
using AetherPlay.Services.Abstractions;
using HidSharp;
using Microsoft.Extensions.Logging;

namespace AetherPlay.Infrastructure.Windows;

/// <summary>
/// Two-layer Windows haptics backend:
/// 1) Supported Windows APIs first (Windows.Gaming.Input.Gamepad.Vibration + XInputSetState).
/// 2) Documented Sony DualShock 4 / DualSense HID Output Reports via HidSharp for Bluetooth devices
///    whose standard Windows HID driver omits XInput-style rumble routing.
/// </summary>
public sealed class HidSharpRumbleBackend : IHapticsBackend, IDisposable
{
    private readonly WindowsGamingInputBackend _wgi;
    private readonly XInputGamepadBackend _xinput;
    private readonly ILogger<HidSharpRumbleBackend> _logger;
    private readonly ConcurrentDictionary<string, Timer> _stopTimers = new(StringComparer.Ordinal);

    public string TransportName => "Windows.Gaming.Input + XInput + Sony Bluetooth HID";

    public HidSharpRumbleBackend(
        WindowsGamingInputBackend wgi,
        XInputGamepadBackend xinput,
        ILogger<HidSharpRumbleBackend> logger)
    {
        _wgi = wgi;
        _xinput = xinput;
        _logger = logger;
    }

    public Task<bool> SendVibrationAsync(
        string? preferredPadKey,
        DetectedControllerProfile? profile,
        int durationMs,
        double weakMagnitude,
        double strongMagnitude,
        CancellationToken cancellationToken = default)
    {
        var clampedMs = Math.Clamp(durationMs, 18, 2000);
        var weak = Math.Clamp(weakMagnitude, 0.0, 1.0);
        var strong = Math.Clamp(strongMagnitude, 0.0, 1.0);

        // Layer 2 when Sony controller over Bluetooth HID is detected cleanly
        if (profile is { Id: ControllerProfileId.DualSense or ControllerProfileId.Ds4 } &&
            TrySendSonyHidRumble(profile, clampedMs, weak, strong))
        {
            return Task.FromResult(true);
        }

        // Layer 1: Windows.Gaming.Input
        var wgiPads = _wgi.PollPads();
        if (wgiPads.Count > 0)
        {
            var match = !string.IsNullOrEmpty(preferredPadKey)
                ? wgiPads.FirstOrDefault(p => p.Snapshot.PadKey == preferredPadKey)
                : wgiPads[0];
            var target = match.NativePad ?? wgiPads[0].NativePad;
            var key = match.Snapshot?.PadKey ?? wgiPads[0].Snapshot.PadKey;

            WindowsGamingInputBackend.SetVibration(target, weak, strong);
            ScheduleAutoStop($"wgi:{key}", clampedMs, () => WindowsGamingInputBackend.SetVibration(target, 0, 0));
            return Task.FromResult(true);
        }

        // Layer 1b: XInput fallback
        var xPads = _xinput.PollPads();
        if (xPads.Count > 0)
        {
            var idx = xPads[0].PadIndex;
            if (_xinput.TrySetVibration(idx, weak, strong))
            {
                ScheduleAutoStop($"xinput:{idx}", clampedMs, () => _xinput.TrySetVibration(idx, 0, 0));
                return Task.FromResult(true);
            }
        }

        return Task.FromResult(false);
    }

    public Task StopAllAsync(CancellationToken cancellationToken = default)
    {
        foreach (var (key, timer) in _stopTimers)
        {
            if (_stopTimers.TryRemove(key, out _))
            {
                timer.Dispose();
            }
        }

        foreach (var (_, nativePad) in _wgi.PollPads())
        {
            try
            {
                WindowsGamingInputBackend.SetVibration(nativePad, 0, 0);
            }
            catch
            {
            }
        }

        for (var i = 0; i < 4; i++)
        {
            _xinput.TrySetVibration(i, 0, 0);
        }

        return Task.CompletedTask;
    }

    private bool TrySendSonyHidRumble(
        DetectedControllerProfile profile,
        int durationMs,
        double weak,
        double strong)
    {
        try
        {
            var hidDevices = DeviceList.Local.GetHidDevices(HidRumblePacketBuilder.VendorSony).ToList();
            if (hidDevices.Count == 0) return false;

            var target = hidDevices.FirstOrDefault(d =>
            {
                var pid = d.ProductID;
                return profile.Id == ControllerProfileId.DualSense
                    ? HidRumblePacketBuilder.DualSenseProductIds.Contains(pid)
                    : HidRumblePacketBuilder.DualShock4ProductIds.Contains(pid);
            }) ?? hidDevices[0];

            var maxOut = target.GetMaxOutputReportLength();
            if (maxOut <= 0 || !target.TryOpen(out var stream))
            {
                return false;
            }

            byte[] report = profile.Id == ControllerProfileId.DualSense
                ? (maxOut >= 78
                    ? HidRumblePacketBuilder.BuildDualSenseBtReport31(weak, strong)
                    : HidRumblePacketBuilder.BuildDualSenseUsbReport02(weak, strong))
                : (maxOut >= 78
                    ? HidRumblePacketBuilder.BuildDualShock4BtReport11(weak, strong)
                    : HidRumblePacketBuilder.BuildDualShock4UsbReport05(weak, strong));

            using (stream)
            {
                stream.Write(PadToReportLength(report, maxOut));
            }

            ScheduleAutoStop($"hid:{target.DevicePath}", durationMs, () =>
            {
                try
                {
                    if (!target.TryOpen(out var stopStream)) return;
                    using (stopStream)
                    {
                        byte[] zero = profile.Id == ControllerProfileId.DualSense
                            ? (maxOut >= 78
                                ? HidRumblePacketBuilder.BuildDualSenseBtReport31(0, 0)
                                : HidRumblePacketBuilder.BuildDualSenseUsbReport02(0, 0))
                            : (maxOut >= 78
                                ? HidRumblePacketBuilder.BuildDualShock4BtReport11(0, 0)
                                : HidRumblePacketBuilder.BuildDualShock4UsbReport05(0, 0));
                        stopStream.Write(PadToReportLength(zero, maxOut));
                    }
                }
                catch
                {
                }
            });

            return true;
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "Sony HID rumble dispatch skipped; falling back to Windows.Gaming.Input.");
            return false;
        }
    }

    private static byte[] PadToReportLength(byte[] payload, int maxOut)
    {
        if (payload.Length == maxOut) return payload;
        var sized = new byte[Math.Max(payload.Length, maxOut)];
        Buffer.BlockCopy(payload, 0, sized, 0, payload.Length);
        return sized;
    }

    private void ScheduleAutoStop(string key, int durationMs, Action stopAction)
    {
        var nextTimer = new Timer(_ =>
        {
            if (_stopTimers.TryRemove(key, out var removed))
            {
                removed.Dispose();
            }

            try
            {
                stopAction();
            }
            catch
            {
            }
        }, null, durationMs, Timeout.Infinite);

        _stopTimers.AddOrUpdate(
            key,
            nextTimer,
            (_, previous) =>
            {
                previous.Dispose();
                return nextTimer;
            });
    }

    public void Dispose()
    {
        _ = StopAllAsync();
    }
}
