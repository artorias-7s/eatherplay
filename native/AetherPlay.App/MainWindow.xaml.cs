using System.ComponentModel;
using AetherPlay.App.Helpers;
using AetherPlay.App.Services;
using AetherPlay.App.ViewModels;
using AetherPlay.App.Views;
using AetherPlay.Core.Models;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using WinRT.Interop;
using Windows.Storage.Pickers;

namespace AetherPlay.App;

public sealed partial class MainWindow : Window
{
    private readonly DispatcherTimer _clockTimer;
    private readonly DispatcherTimer _liveMonitorTimer;
    private OverlayWindow? _overlayWindow;

    public MainLauncherViewModel ViewModel { get; }

    public MainWindow(MainLauncherViewModel viewModel, UiDispatcher dispatcher)
    {
        ViewModel = viewModel;
        InitializeComponent();

        dispatcher.Attach(DispatcherQueue);
        ConfigureBorderlessFullscreenExperience();

        WelcomeScreen.Bind(ViewModel.Welcome);
        SettingsDrawer.Bind(ViewModel.Settings);
        FriendsDrawer.Bind(ViewModel.Friends, () => ViewModel.ActiveProfile);
        ProfileOverlay.Bind(ViewModel.Profile);
        AddGameModal.Bind(ViewModel);
        GameOptionsModal.Bind(ViewModel);
        ControllerGuideModal.Bind(ViewModel);
        PowerMenuModal.Bind(ViewModel);

        WireViewEvents();
        WireFilePickers();

        ViewModel.PropertyChanged += OnViewModelPropertyChanged;
        ViewModel.GamesOrSelectionChanged += (_, _) => SyncLauncherStage();
        ViewModel.NotificationRequested += (_, toast) => NotificationHost.Push(toast.Title, toast.Body, toast.Kind);
        ViewModel.RightStickUpdated += (_, vec) =>
        {
            LauncherStage.ApplyRightStickTilt(vec.X, vec.Y);
            Backdrop.ApplyRightStickParallax(vec.X, vec.Y);
        };
        ViewModel.OverlayWindowToggled += (_, open) => ToggleOverlayWindow(open);
        ViewModel.AppExitRequested += (_, _) => Close();

        _clockTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1) };
        _clockTimer.Tick += (_, _) => ViewModel.RefreshClock();
        _clockTimer.Start();

        _liveMonitorTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(50) };
        _liveMonitorTimer.Tick += (_, _) =>
        {
            if (ViewModel.IsSettingsOpen && ViewModel.Settings.IsControllerTab)
            {
                ViewModel.Settings.UpdateLivePressedButtons();
            }
        };
        _liveMonitorTimer.Start();

        Closed += (_, _) =>
        {
            _clockTimer.Stop();
            _liveMonitorTimer.Stop();
            _overlayWindow?.Close();
        };

        SyncAllUiState();
    }

    private void ConfigureBorderlessFullscreenExperience()
    {
        if (AppWindow.Presenter is OverlappedPresenter presenter)
        {
            presenter.Maximize();
        }
    }

    private void WireViewEvents()
    {
        LauncherStage.SelectIndexRequested += (_, idx) => ViewModel.SelectGameAt(idx);
        LauncherStage.StepRequested += (_, delta) => ViewModel.StepSelection(delta);
        LauncherStage.LaunchSelectedRequested += async (_, _) => await ViewModel.LaunchSelectedGameAsync();

        SettingsDrawer.CloseRequested += (_, _) => ViewModel.CloseSettingsCommand.Execute(null);
        FriendsDrawer.CloseRequested += (_, _) => ViewModel.CloseFriendsCommand.Execute(null);
        ProfileOverlay.CloseRequested += (_, _) => ViewModel.CloseProfileCommand.Execute(null);
    }

    private void WireFilePickers()
    {
        ViewModel.PickGameExecutableRequested += async (_, _) =>
        {
            var path = await PickFileAsync(".exe", ".lnk", ".bat");
            if (!string.IsNullOrWhiteSpace(path))
            {
                ViewModel.AddGamePathInput = path;
                if (string.IsNullOrWhiteSpace(ViewModel.AddGameTitleInput))
                {
                    ViewModel.AddGameTitleInput = Path.GetFileNameWithoutExtension(path);
                }
            }
        };

        ViewModel.PickGameCoverRequested += async (_, _) =>
        {
            var path = await PickFileAsync(".png", ".jpg", ".jpeg", ".webp");
            if (!string.IsNullOrWhiteSpace(path)) await ViewModel.ApplyCoverImagePathAsync(path);
        };

        GameOptionsModal.PickHeroRequested += async (_, _) =>
        {
            var path = await PickFileAsync(".png", ".jpg", ".jpeg", ".webp");
            if (!string.IsNullOrWhiteSpace(path)) await ViewModel.ApplyHeroImagePathAsync(path);
        };

        ViewModel.Settings.PickCustomImageRequested += async (_, _) =>
        {
            var path = await PickFileAsync(".png", ".jpg", ".jpeg", ".webp");
            if (!string.IsNullOrWhiteSpace(path)) await ViewModel.ApplyCustomBackgroundMediaAsync(isVideo: false, path);
        };

        ViewModel.Settings.PickCustomVideoRequested += async (_, _) =>
        {
            var path = await PickFileAsync(".mp4", ".webm", ".mkv");
            if (!string.IsNullOrWhiteSpace(path)) await ViewModel.ApplyCustomBackgroundMediaAsync(isVideo: true, path);
        };

        ViewModel.Settings.PickMenuAudioRequested += async (_, _) =>
        {
            var path = await PickFileAsync(".mp3", ".wav", ".ogg", ".flac", ".m4a");
            if (!string.IsNullOrWhiteSpace(path)) await ViewModel.ApplyCustomAudioFileAsync(isWelcome: false, path);
        };

        ViewModel.Settings.PickWelcomeAudioRequested += async (_, _) =>
        {
            var path = await PickFileAsync(".mp3", ".wav", ".ogg", ".flac", ".m4a");
            if (!string.IsNullOrWhiteSpace(path)) await ViewModel.ApplyCustomAudioFileAsync(isWelcome: true, path);
        };

        ViewModel.Welcome.PickWelcomeAudioRequested += async (_, _) =>
        {
            var path = await PickFileAsync(".mp3", ".wav", ".ogg", ".flac", ".m4a");
            if (!string.IsNullOrWhiteSpace(path)) await ViewModel.ApplyCustomAudioFileAsync(isWelcome: true, path);
        };

        ViewModel.Welcome.ClearWelcomeAudioRequested += (_, _) =>
        {
            ViewModel.Settings.ClearWelcomeAudioCommand.Execute(null);
            ViewModel.Welcome.LoadSavedAccounts(ViewModel.Welcome.SavedAccounts, string.Empty);
        };

        ViewModel.Profile.PickAvatarRequested += async (_, _) =>
        {
            var path = await PickFileAsync(".png", ".jpg", ".jpeg", ".webp", ".gif");
            if (!string.IsNullOrWhiteSpace(path)) await ViewModel.ApplyProfileAvatarFileAsync(path);
        };

        ViewModel.Profile.PickBannerRequested += async (_, _) =>
        {
            var path = await PickFileAsync(".png", ".jpg", ".jpeg", ".webp", ".gif");
            if (!string.IsNullOrWhiteSpace(path)) await ViewModel.ApplyProfileBannerFileAsync(path);
        };
    }

    private async Task<string?> PickFileAsync(params string[] extensions)
    {
        var picker = new FileOpenPicker
        {
            SuggestedStartLocation = PickerLocationId.ComputerFolder,
        };
        foreach (var ext in extensions)
        {
            picker.FileTypeFilter.Add(ext);
        }

        var hwnd = WindowNative.GetWindowHandle(this);
        InitializeWithWindow.Initialize(picker, hwnd);
        var file = await picker.PickSingleFileAsync();
        return file?.Path;
    }

    private void OnViewModelPropertyChanged(object? sender, PropertyChangedEventArgs e) => SyncAllUiState();

    private void SyncAllUiState()
    {
        WelcomeScreen.Visibility = ViewModel.IsWelcomeVisible ? Visibility.Visible : Visibility.Collapsed;
        DashboardRoot.Visibility = ViewModel.IsDashboardVisible ? Visibility.Visible : Visibility.Collapsed;

        Backdrop.ThemeId = ViewModel.ThemeId;
        Backdrop.BackgroundMode = ViewModel.BackgroundMode;
        Backdrop.DynamicHeroUrl = ViewModel.DynamicHeroUrl;
        Backdrop.CustomImageUrl = ViewModel.CustomImageUrl;
        Backdrop.CustomVideoUrl = ViewModel.CustomVideoUrl;
        Backdrop.IsPaused = ViewModel.ShouldPauseAmbientAnimations;

        HeaderClockText.Text = ViewModel.HeaderClock;

        if (ViewModel.ActiveProfile is { } profile)
        {
            HeaderGamertagText.Text = profile.Username;
            HeaderTagCodeText.Text = profile.TagCode;
            HeaderAvatarInitial.Text = profile.Initial;
            HeaderAvatarCircle.Background = ColorUtils.BrushFromHex(profile.AccentColor);
            HeaderAvatarEffect.EffectId = profile.ProfileEffect;
            HeaderAvatarEffect.IsPaused = ViewModel.ShouldPauseAmbientAnimations;
        }

        ControllerPillDot.Fill = ColorUtils.BrushFromHex(ViewModel.IsControllerConnected ? "#34D399" : "#64748B");
        ControllerPillText.Text = ViewModel.IsControllerConnected
            ? (string.IsNullOrWhiteSpace(ViewModel.ControllerName) ? "Controller Active" : ViewModel.ControllerName)
            : "Keyboard Ready";

        PromptBar.IsControllerConnected = ViewModel.IsControllerConnected;
        PromptBar.ControllerName = ViewModel.ControllerName;
        PromptBar.PromptLayout = ViewModel.PromptLayout;
        PromptBar.ActiveScope = ViewModel.ActiveControllerScope;
        PromptBar.HasSelectedGame = ViewModel.HasSelectedGame;
        PromptBar.GameRunning = ViewModel.GameRunning;

        SettingsDrawer.Visibility = ViewModel.IsSettingsOpen ? Visibility.Visible : Visibility.Collapsed;
        FriendsDrawer.Visibility = ViewModel.IsFriendsOpen ? Visibility.Visible : Visibility.Collapsed;
        ProfileOverlay.Visibility = ViewModel.IsProfileOpen ? Visibility.Visible : Visibility.Collapsed;
        AddGameModal.Visibility = ViewModel.IsAddGameOpen ? Visibility.Visible : Visibility.Collapsed;
        GameOptionsModal.Visibility = ViewModel.IsGameOptionsOpen ? Visibility.Visible : Visibility.Collapsed;
        ControllerGuideModal.Visibility = ViewModel.IsControllerGuideOpen ? Visibility.Visible : Visibility.Collapsed;
        PowerMenuModal.Visibility = ViewModel.IsPowerMenuOpen ? Visibility.Visible : Visibility.Collapsed;

        SyncLauncherStage();
    }

    private void SyncLauncherStage()
    {
        EmptyLibraryCard.Visibility = ViewModel.HasGames ? Visibility.Collapsed : Visibility.Visible;
        LauncherStage.Visibility = ViewModel.HasGames ? Visibility.Visible : Visibility.Collapsed;
        LauncherStage.SetState(ViewModel.Games, ViewModel.SelectedIndex, ViewModel.ThemeId, ViewModel.GameRunning);

        if (ViewModel.SelectedGame is { } g)
        {
            SelectedGameFooter.Visibility = Visibility.Visible;
            SelectedSourceText.Text = ViewModel.SelectedGameSourceText;
            SelectedTitleText.Text = g.Title;
            SelectedMetaText.Text = ViewModel.SelectedGameMetaText;
        }
        else
        {
            SelectedGameFooter.Visibility = Visibility.Collapsed;
        }
    }

    private void ToggleOverlayWindow(bool open)
    {
        if (open)
        {
            if (_overlayWindow is null)
            {
                _overlayWindow = new OverlayWindow();
                _overlayWindow.Bind(ViewModel.Overlay);
                _overlayWindow.Closed += (_, _) =>
                {
                    _overlayWindow = null;
                    ViewModel.IsOverlayOpen = false;
                };
            }

            _overlayWindow.Activate();
        }
        else
        {
            _overlayWindow?.Close();
            _overlayWindow = null;
        }
    }

    private void OnOpenProfileClicked(object sender, RoutedEventArgs e) => ViewModel.OpenOwnProfileCommand.Execute(null);
    private void OnToggleMusicClicked(object sender, RoutedEventArgs e) => ViewModel.ToggleMusicPlaybackCommand.Execute(null);
    private void OnOpenFriendsClicked(object sender, RoutedEventArgs e) => ViewModel.OpenFriendsCommand.Execute(null);
    private void OnOpenAddGameClicked(object sender, RoutedEventArgs e) => ViewModel.OpenAddGameCommand.Execute(null);
    private void OnToggleOverlayClicked(object sender, RoutedEventArgs e) => ViewModel.ToggleOverlayCommand.Execute(null);
    private void OnOpenSettingsClicked(object sender, RoutedEventArgs e) => ViewModel.OpenSettingsCommand.Execute(null);
    private void OnOpenPowerClicked(object sender, RoutedEventArgs e) => ViewModel.OpenPowerMenuCommand.Execute(null);
    private async void OnPlaySelectedClicked(object sender, RoutedEventArgs e) => await ViewModel.LaunchSelectedGameAsync();
    private void OnSetCoverClicked(object sender, RoutedEventArgs e) => ViewModel.PickCustomCoverForSelectedCommand.Execute(null);
    private void OnRefreshArtClicked(object sender, RoutedEventArgs e) => ViewModel.RefreshSelectedArtworkCommand.Execute(null);
    private void OnGameOptionsClicked(object sender, RoutedEventArgs e) => ViewModel.OpenGameOptionsCommand.Execute(null);
    private void OnRemoveSelectedClicked(object sender, RoutedEventArgs e) => ViewModel.RemoveSelectedGameCommand.Execute(null);
}
