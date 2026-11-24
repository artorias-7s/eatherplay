namespace AetherPlay.Core.Controller;

/// <summary>
/// Constructs controller-specific Sony DualShock 4 and DualSense HID rumble output packets
/// with Bluetooth L2CAP CRC32 checksums (seed 0xA2).
///
/// Protocol Notes:
/// - Windows native Gaming.Input / XInput handles standard controllers and DualSense when routed via driver,
///   but over raw Windows Bluetooth HID, Sony DualShock 4 (VID 0x054C, PID 0x05C4 / 0x09CC) and DualSense
///   (VID 0x054C, PID 0x0CE6 / 0x0DF2) require explicit HID Output Reports with trailing CRC32 checksums
///   computed over [0xA2, ReportId, Payload[0..72]].
/// - All buffers returned include byte[0] = ReportId ready for Windows HidStream.Write() / WriteFile().
/// </summary>
public static class HidRumblePacketBuilder
{
    public const int VendorSony = 0x054C;
    public const int VendorMicrosoft = 0x045E;

    public static readonly IReadOnlySet<int> DualSenseProductIds = new HashSet<int> { 0x0CE6, 0x0DF2 };
    public static readonly IReadOnlySet<int> DualShock4ProductIds = new HashSet<int> { 0x05C4, 0x09CC, 0x0BA0 };

    private static readonly uint[] Crc32Table = BuildCrc32Table();

    private static uint[] BuildCrc32Table()
    {
        var table = new uint[256];
        for (uint i = 0; i < 256; i++)
        {
            var c = i;
            for (var k = 0; k < 8; k++)
            {
                c = (c & 1) != 0 ? (0xEDB88320u ^ (c >> 1)) : (c >> 1);
            }

            table[i] = c;
        }

        return table;
    }

    public static uint ComputeBtHidCrc32(byte seedByte, byte reportId, ReadOnlySpan<byte> payloadWithoutCrc)
    {
        var crc = 0xFFFFFFFFu;
        crc = Crc32Table[(crc ^ seedByte) & 0xFF] ^ (crc >> 8);
        crc = Crc32Table[(crc ^ reportId) & 0xFF] ^ (crc >> 8);
        foreach (var b in payloadWithoutCrc)
        {
            crc = Crc32Table[(crc ^ b) & 0xFF] ^ (crc >> 8);
        }

        return crc ^ 0xFFFFFFFFu;
    }

    /// <summary>
    /// DualSense Bluetooth Output Report 0x31 (78 bytes total including Report ID byte at [0]).
    /// Bytes [1..77] hold payload + CRC32 at [74..77].
    /// </summary>
    public static byte[] BuildDualSenseBtReport31(double weakMagnitude, double strongMagnitude)
    {
        var report = new byte[78];
        report[0] = 0x31; // HID Report ID
        report[1] = 0x02; // DualSense BT sub-header
        report[2] = 0x03; // Enable weak + strong motor flags
        report[3] = 0x00;
        report[4] = ScaleByte(weakMagnitude);
        report[5] = ScaleByte(strongMagnitude);

        var crc = ComputeBtHidCrc32(0xA2, 0x31, report.AsSpan(1, 73));
        report[74] = (byte)(crc & 0xFF);
        report[75] = (byte)((crc >> 8) & 0xFF);
        report[76] = (byte)((crc >> 16) & 0xFF);
        report[77] = (byte)((crc >> 24) & 0xFF);
        return report;
    }

    /// <summary>
    /// DualSense USB Output Report 0x02 (48 bytes total including Report ID byte at [0]).
    /// </summary>
    public static byte[] BuildDualSenseUsbReport02(double weakMagnitude, double strongMagnitude)
    {
        var report = new byte[48];
        report[0] = 0x02;
        report[1] = 0x03;
        report[2] = 0x00;
        report[3] = ScaleByte(weakMagnitude);
        report[4] = ScaleByte(strongMagnitude);
        return report;
    }

    /// <summary>
    /// DualShock 4 Bluetooth Output Report 0x11 (78 bytes total including Report ID byte at [0]).
    /// </summary>
    public static byte[] BuildDualShock4BtReport11(double weakMagnitude, double strongMagnitude)
    {
        var report = new byte[78];
        report[0] = 0x11; // HID Report ID
        report[1] = 0xC0; // BT polling flag
        report[2] = 0x00;
        report[3] = 0x01; // Enable rumble bit
        report[6] = ScaleByte(weakMagnitude);
        report[7] = ScaleByte(strongMagnitude);

        var crc = ComputeBtHidCrc32(0xA2, 0x11, report.AsSpan(1, 73));
        report[74] = (byte)(crc & 0xFF);
        report[75] = (byte)((crc >> 8) & 0xFF);
        report[76] = (byte)((crc >> 16) & 0xFF);
        report[77] = (byte)((crc >> 24) & 0xFF);
        return report;
    }

    /// <summary>
    /// DualShock 4 USB Output Report 0x05 (32 bytes total including Report ID byte at [0]).
    /// </summary>
    public static byte[] BuildDualShock4UsbReport05(double weakMagnitude, double strongMagnitude)
    {
        var report = new byte[32];
        report[0] = 0x05;
        report[1] = 0x01; // Enable rumble bit
        report[4] = ScaleByte(weakMagnitude);
        report[5] = ScaleByte(strongMagnitude);
        return report;
    }

    private static byte ScaleByte(double magnitude) =>
        (byte)Math.Round(Math.Clamp(magnitude, 0.0, 1.0) * 255.0);
}
