using Microsoft.UI;
using Microsoft.UI.Xaml.Media;
using Windows.UI;

namespace AetherPlay.App.Helpers;

public static class ColorUtils
{
    public static Color ParseHex(string? hex, byte? overrideAlpha = null)
    {
        if (string.IsNullOrWhiteSpace(hex))
        {
            return Color.FromArgb(overrideAlpha ?? 255, 59, 130, 246);
        }

        var clean = hex.Trim().TrimStart('#');
        try
        {
            if (clean.Length == 6)
            {
                var r = Convert.ToByte(clean[0..2], 16);
                var g = Convert.ToByte(clean[2..4], 16);
                var b = Convert.ToByte(clean[4..6], 16);
                return Color.FromArgb(overrideAlpha ?? 255, r, g, b);
            }

            if (clean.Length == 8)
            {
                var a = overrideAlpha ?? Convert.ToByte(clean[0..2], 16);
                var r = Convert.ToByte(clean[2..4], 16);
                var g = Convert.ToByte(clean[4..6], 16);
                var b = Convert.ToByte(clean[6..8], 16);
                return Color.FromArgb(a, r, g, b);
            }
        }
        catch
        {
        }

        return Color.FromArgb(overrideAlpha ?? 255, 59, 130, 246);
    }

    public static SolidColorBrush BrushFromHex(string? hex, byte? overrideAlpha = null) =>
        new(ParseHex(hex, overrideAlpha));
}
