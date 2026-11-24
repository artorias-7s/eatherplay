using AetherPlay.Services.Abstractions;
using Microsoft.Windows.AppNotifications;
using Microsoft.Windows.AppNotifications.Builder;

namespace AetherPlay.App.Services;

public sealed class WindowsAppNotificationService : INativeToastService
{
    private bool _registered;

    public bool ShowToast(string title, string body, bool silent = true, bool doNotDisturb = false)
    {
        if (doNotDisturb) return false;

        try
        {
            if (!_registered)
            {
                AppNotificationManager.Default.Register();
                _registered = true;
            }

            var builder = new AppNotificationBuilder()
                .AddText(string.IsNullOrWhiteSpace(title) ? "AetherPlay" : title)
                .AddText(body ?? string.Empty);

            if (silent)
            {
                builder.MuteAudio();
            }

            AppNotificationManager.Default.Show(builder.BuildNotification());
            return true;
        }
        catch
        {
            return false;
        }
    }
}
