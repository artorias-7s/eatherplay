using System.Runtime.InteropServices;
using System.Runtime.InteropServices.WindowsRuntime;
using AetherPlay.Core.Models;
using AetherPlay.Services.Abstractions;
using Windows.Graphics.Capture;
using Windows.Graphics.Imaging;
using Windows.Storage.Streams;

namespace AetherPlay.Infrastructure.Windows;

/// <summary>
/// Captures the primary Windows desktop natively using Win32 BitBlt + WinRT BitmapEncoder
/// and exposes Windows.Graphics.Capture availability for 720p60 party screen streaming.
/// </summary>
public sealed class WindowsScreenCaptureService : IScreenCaptureService
{
    public static bool IsWinRtGraphicsCaptureSupported()
    {
        try
        {
            return GraphicsCaptureSession.IsSupported();
        }
        catch
        {
            return false;
        }
    }

    public async Task<ScreenshotResult> CapturePrimaryDisplayAsync(
        string outputDirectory,
        CancellationToken cancellationToken = default)
    {
        Directory.CreateDirectory(outputDirectory);
        var width = GetSystemMetrics(SM_CXSCREEN);
        var height = GetSystemMetrics(SM_CYSCREEN);
        if (width <= 0 || height <= 0)
        {
            throw new InvalidOperationException("Unable to determine primary Windows display dimensions.");
        }

        var bgraBytes = CaptureDesktopBgra(width, height);
        var fileName = $"shot-{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}.jpg";
        var fullPath = Path.Combine(outputDirectory, fileName);

        using (var ms = new InMemoryRandomAccessStream())
        {
            var propSet = new BitmapPropertySet
            {
                { "ImageQuality", new BitmapTypedValue(0.88f, Windows.Foundation.PropertyType.Single) },
            };
            var encoder = await BitmapEncoder.CreateAsync(BitmapEncoder.JpegEncoderId, ms, propSet);
            encoder.SetPixelData(
                BitmapPixelFormat.Bgra8,
                BitmapAlphaMode.Ignore,
                (uint)width,
                (uint)height,
                96.0,
                96.0,
                bgraBytes);
            await encoder.FlushAsync();

            ms.Seek(0);
            var outBytes = new byte[ms.Size];
            await ms.ReadAsync(outBytes.AsBuffer(), (uint)outBytes.Length, InputStreamOptions.None);
            await File.WriteAllBytesAsync(fullPath, outBytes, cancellationToken);

            return new ScreenshotResult(
                fullPath,
                new Uri(fullPath).AbsoluteUri,
                width,
                height,
                outBytes.LongLength);
        }
    }

    private static byte[] CaptureDesktopBgra(int width, int height)
    {
        var desktopHwnd = GetDesktopWindow();
        var hdcScreen = GetDC(desktopHwnd);
        var hdcMem = CreateCompatibleDC(hdcScreen);
        var hBitmap = CreateCompatibleBitmap(hdcScreen, width, height);
        var oldObj = SelectObject(hdcMem, hBitmap);

        try
        {
            BitBlt(hdcMem, 0, 0, width, height, hdcScreen, 0, 0, SRCCOPY | CAPTUREBLT);

            var bmi = new BITMAPINFO
            {
                bmiHeader = new BITMAPINFOHEADER
                {
                    biSize = (uint)Marshal.SizeOf<BITMAPINFOHEADER>(),
                    biWidth = width,
                    biHeight = -height, // top-down DIB
                    biPlanes = 1,
                    biBitCount = 32,
                    biCompression = BI_RGB,
                },
            };

            var buffer = new byte[width * height * 4];
            GetDIBits(hdcMem, hBitmap, 0, (uint)height, buffer, ref bmi, DIB_RGB_COLORS);
            return buffer;
        }
        finally
        {
            SelectObject(hdcMem, oldObj);
            DeleteObject(hBitmap);
            DeleteDC(hdcMem);
            ReleaseDC(desktopHwnd, hdcScreen);
        }
    }

    private const int SM_CXSCREEN = 0;
    private const int SM_CYSCREEN = 1;
    private const uint SRCCOPY = 0x00CC0020;
    private const uint CAPTUREBLT = 0x40000000;
    private const uint BI_RGB = 0;
    private const uint DIB_RGB_COLORS = 0;

    [StructLayout(LayoutKind.Sequential)]
    private struct BITMAPINFOHEADER
    {
        public uint biSize;
        public int biWidth;
        public int biHeight;
        public ushort biPlanes;
        public ushort biBitCount;
        public uint biCompression;
        public uint biSizeImage;
        public int biXPelsPerMeter;
        public int biYPelsPerMeter;
        public uint biClrUsed;
        public uint biClrImportant;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct BITMAPINFO
    {
        public BITMAPINFOHEADER bmiHeader;
        public uint bmiColors;
    }

    [DllImport("user32.dll")]
    private static extern int GetSystemMetrics(int nIndex);

    [DllImport("user32.dll")]
    private static extern IntPtr GetDesktopWindow();

    [DllImport("user32.dll")]
    private static extern IntPtr GetDC(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);

    [DllImport("gdi32.dll")]
    private static extern IntPtr CreateCompatibleDC(IntPtr hdc);

    [DllImport("gdi32.dll")]
    private static extern IntPtr CreateCompatibleBitmap(IntPtr hdc, int cx, int cy);

    [DllImport("gdi32.dll")]
    private static extern IntPtr SelectObject(IntPtr hdc, IntPtr hgdiobj);

    [DllImport("gdi32.dll")]
    private static extern bool BitBlt(IntPtr hdcDest, int xDest, int yDest, int width, int height, IntPtr hdcSrc, int xSrc, int ySrc, uint rop);

    [DllImport("gdi32.dll")]
    private static extern int GetDIBits(IntPtr hdc, IntPtr hbmp, uint start, uint lines, [Out] byte[] lpvBits, ref BITMAPINFO lpbmi, uint usage);

    [DllImport("gdi32.dll")]
    private static extern bool DeleteObject(IntPtr ho);

    [DllImport("gdi32.dll")]
    private static extern bool DeleteDC(IntPtr hdc);
}
