using System.Collections.ObjectModel;
using AetherPlay.Core.Models;
using AetherPlay.Infrastructure.Configuration;
using AetherPlay.Services.Abstractions;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;

namespace AetherPlay.App.ViewModels;

public enum OverlayModuleTab
{
    FriendsChat,
    Screenshot,
    Navigator,
    Downloads,
    GameTrophies,
}

public sealed partial class OverlayViewModel : ObservableObject
{
    private readonly IAudioManager _audio;
    private readonly IScreenCaptureService _screenCapture;
    private readonly string _mediaDirectory;

    [ObservableProperty]
    private OverlayModuleTab _activeModule = OverlayModuleTab.FriendsChat;

    [ObservableProperty]
    private string _activeGameTitle = "Idle — No Active Game";

    [ObservableProperty]
    private string _clockText = DateTime.Now.ToString("HH:mm");

    [ObservableProperty]
    private double _panelOpacity = 0.78;

    [ObservableProperty]
    private string _navigatorUrl = "https://store.steampowered.com";

    [ObservableProperty]
    private bool _doNotDisturb;

    [ObservableProperty]
    private bool _isMusicPlaying;

    [ObservableProperty]
    private string _screenshotStatus = "Capture crisp desktop or active-game screenshots cleanly.";

    public ObservableCollection<string> RecentScreenshots { get; } = [];

    public bool IsFriendsModule => ActiveModule == OverlayModuleTab.FriendsChat;
    public bool IsScreenshotModule => ActiveModule == OverlayModuleTab.Screenshot;
    public bool IsNavigatorModule => ActiveModule == OverlayModuleTab.Navigator;
    public bool IsDownloadsModule => ActiveModule == OverlayModuleTab.Downloads;
    public bool IsGameTrophiesModule => ActiveModule == OverlayModuleTab.GameTrophies;

    public event EventHandler? CloseOverlayRequested;

    public OverlayViewModel(
        IAudioManager audio,
        IScreenCaptureService screenCapture,
        AetherPlayOptions options)
    {
        _audio = audio;
        _screenCapture = screenCapture;
        _mediaDirectory = Path.Combine(options.ResolveDataDirectory(), "media");
    }

    partial void OnActiveModuleChanged(OverlayModuleTab value)
    {
        OnPropertyChanged(nameof(IsFriendsModule));
        OnPropertyChanged(nameof(IsScreenshotModule));
        OnPropertyChanged(nameof(IsNavigatorModule));
        OnPropertyChanged(nameof(IsDownloadsModule));
        OnPropertyChanged(nameof(IsGameTrophiesModule));
    }

    public void RefreshClock() => ClockText = DateTime.Now.ToString("HH:mm");

    public void StepModule(int delta)
    {
        var all = Enum.GetValues<OverlayModuleTab>();
        var idx = Array.IndexOf(all, ActiveModule);
        ActiveModule = all[(idx + delta + all.Length) % all.Length];
    }

    [RelayCommand]
    private void SelectModule(string? moduleName)
    {
        if (Enum.TryParse<OverlayModuleTab>(moduleName, out var module))
        {
            _ = _audio.PlaySfxAsync(SfxKind.Move);
            ActiveModule = module;
        }
    }

    [RelayCommand]
    private void Close() => CloseOverlayRequested?.Invoke(this, EventArgs.Empty);

    [RelayCommand]
    private async Task CaptureScreenshotAsync()
    {
        try
        {
            var res = await _screenCapture.CapturePrimaryDisplayAsync(_mediaDirectory);
            RecentScreenshots.Insert(0, res.FilePath);
            ScreenshotStatus = $"Saved {res.Width}x{res.Height} screenshot to {res.FilePath}";
            await _audio.PlaySfxAsync(SfxKind.Confirm);
        }
        catch (Exception ex)
        {
            ScreenshotStatus = $"Screenshot failed: {ex.Message}";
        }
    }

    [RelayCommand]
    private async Task ToggleMusicAsync()
    {
        IsMusicPlaying = await _audio.ToggleMusicPlaybackAsync();
    }
}
