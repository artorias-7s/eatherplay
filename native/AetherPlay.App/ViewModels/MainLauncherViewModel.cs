using System.Collections.ObjectModel;
using System.Diagnostics;
using AetherPlay.App.Services;
using AetherPlay.Core.Models;
using AetherPlay.Core.Security;
using AetherPlay.Infrastructure.Configuration;
using AetherPlay.Services.Abstractions;
using AetherPlay.Services.Navigation;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;

namespace AetherPlay.App.ViewModels;

public sealed partial class MainLauncherViewModel : ObservableObject
{
    private readonly ILauncherRepository _repository;
    private readonly ISecureStorageService _secureStorage;
    private readonly IControllerInputManager _controller;
    private readonly IAudioManager _audio;
    private readonly ISupabaseCloudService _cloud;
    private readonly IGameScannerService _scanner;
    private readonly IArtworkFetcherService _artworkFetcher;
    private readonly ISteamService _steam;
    private readonly IGitHubUpdaterService _updater;
    private readonly INativeToastService _toasts;
    private readonly AetherPlayOptions _options;
    private readonly UiThemeService _themeService;
    private readonly UiDispatcher _dispatcher;
    private readonly CarouselNavigationGuard _navGuard = new();

    private LauncherSettings _settings = LauncherSettings.Default;
    private readonly List<WishlistItem> _wishlist = [];
    private readonly List<SteamTrophyReport> _trophyReports = [];

    [ObservableProperty]
    private bool _isBooted;

    [ObservableProperty]
    private UserProfile? _activeProfile;

    [ObservableProperty]
    private int _selectedIndex;

    [ObservableProperty]
    private ExeGame? _selectedGame;

    [ObservableProperty]
    private ThemeId _themeId = ThemeId.AetherWhiteGold;

    [ObservableProperty]
    private BackgroundMode _backgroundMode = BackgroundMode.Theme;

    [ObservableProperty]
    private string _dynamicHeroUrl = string.Empty;

    [ObservableProperty]
    private string _customImageUrl = string.Empty;

    [ObservableProperty]
    private string _customVideoUrl = string.Empty;

    [ObservableProperty]
    private bool _gameRunning;

    [ObservableProperty]
    private string _activeGameTitle = string.Empty;

    [ObservableProperty]
    private bool _isSettingsOpen;

    [ObservableProperty]
    private bool _isFriendsOpen;

    [ObservableProperty]
    private bool _isProfileOpen;

    [ObservableProperty]
    private bool _isAddGameOpen;

    [ObservableProperty]
    private bool _isGameOptionsOpen;

    [ObservableProperty]
    private bool _isControllerGuideOpen;

    [ObservableProperty]
    private bool _isPowerMenuOpen;

    [ObservableProperty]
    private bool _isOverlayOpen;

    [ObservableProperty]
    private bool _isControllerConnected;

    [ObservableProperty]
    private string _controllerName = string.Empty;

    [ObservableProperty]
    private PromptLayout _promptLayout = PromptLayout.Xbox;

    [ObservableProperty]
    private bool _isMusicPlaying;

    [ObservableProperty]
    private string _headerClock = DateTime.Now.ToString("HH:mm");

    [ObservableProperty]
    private int _unreadBadgeCount;

    [ObservableProperty]
    private string _addGameTitleInput = string.Empty;

    [ObservableProperty]
    private string _addGamePathInput = string.Empty;

    [ObservableProperty]
    private GameSource _addGameSource = GameSource.Pc;

    public ObservableCollection<ExeGame> Games { get; } = [];

    public WelcomeViewModel Welcome { get; }
    public SettingsViewModel Settings { get; }
    public FriendsViewModel Friends { get; }
    public ProfileViewModel Profile { get; }
    public OverlayViewModel Overlay { get; }

    public bool IsWelcomeVisible => IsBooted && ActiveProfile is null;
    public bool IsDashboardVisible => IsBooted && ActiveProfile is not null;
    public bool HasSelectedGame => SelectedGame is not null;
    public bool HasGames => Games.Count > 0;
    public bool ShouldPauseAmbientAnimations => GameRunning || IsWelcomeVisible || IsOverlayOpen;

    public string ActiveControllerScope
    {
        get
        {
            if (IsOverlayOpen) return "overlay";
            if (IsSettingsOpen) return "settings";
            if (IsFriendsOpen) return "friends";
            if (IsProfileOpen) return "profile";
            return "launcher";
        }
    }

    public string SelectedGameSourceText => SelectedGame?.Source switch
    {
        GameSource.Steam => "STEAM LIBRARY",
        GameSource.Epic => "EPIC GAMES",
        GameSource.Pc => "LOCAL PC",
        _ => string.Empty,
    };

    public string SelectedGameMetaText => SelectedGame is null
        ? string.Empty
        : $"{SelectedGame.PlaytimeHours:0.0} hrs played  •  {SelectedGame.Directory}";

    public event EventHandler<(string Title, string Body, string Kind)>? NotificationRequested;
    public event EventHandler<RightStickVector>? RightStickUpdated;
    public event EventHandler<bool>? OverlayWindowToggled;
    public event EventHandler? GamesOrSelectionChanged;
    public event EventHandler? PickGameExecutableRequested;
    public event EventHandler? PickGameCoverRequested;
    public event EventHandler? AppExitRequested;

    public MainLauncherViewModel(
        ILauncherRepository repository,
        ISecureStorageService secureStorage,
        IControllerInputManager controller,
        IAudioManager audio,
        ISupabaseCloudService cloud,
        IGameScannerService scanner,
        IArtworkFetcherService artworkFetcher,
        ISteamService steam,
        IGitHubUpdaterService updater,
        INativeToastService toasts,
        AetherPlayOptions options,
        UiThemeService themeService,
        UiDispatcher dispatcher,
        WelcomeViewModel welcome,
        SettingsViewModel settings,
        FriendsViewModel friends,
        ProfileViewModel profile,
        OverlayViewModel overlay)
    {
        _repository = repository;
        _secureStorage = secureStorage;
        _controller = controller;
        _audio = audio;
        _cloud = cloud;
        _scanner = scanner;
        _artworkFetcher = artworkFetcher;
        _steam = steam;
        _updater = updater;
        _toasts = toasts;
        _options = options;
        _themeService = themeService;
        _dispatcher = dispatcher;
        Welcome = welcome;
        Settings = settings;
        Friends = friends;
        Profile = profile;
        Overlay = overlay;

        WireSubViewModels();
        WireControllerAndAudioEvents();
        WireCloudAndUpdaterEvents();
    }

    public async Task InitializeAsync()
    {
        _settings = await _repository.GetSettingsAsync();
        var loadedGames = await _repository.GetGamesAsync();

        Games.Clear();
        foreach (var game in loadedGames)
        {
            Games.Add(game);
        }

        _navGuard.SetItemCount(Games.Count);
        SelectedIndex = 0;
        SyncSelectedGame();

        if (string.IsNullOrWhiteSpace(_settings.SteamId64))
        {
            var detected = await _scanner.AutoDetectSteamIdAsync();
            if (!string.IsNullOrWhiteSpace(detected.SteamId64))
            {
                _settings = _settings with { SteamId64 = detected.SteamId64 };
                await _repository.SaveSettingsAsync(_settings);
            }
        }

        ApplySettingsSnapshot(_settings);
        Settings.LoadFromSettings(_settings);
        Settings.CurrentVersion = _updater.CurrentState.CurrentVersion;
        Settings.UpdateStatusLabel = _updater.CurrentState.Message;

        _controller.HapticsEnabled = _settings.HapticsEnabled;
        _controller.SyncPersistedMappings(_settings.ControllerMappings);
        _controller.StartPolling();

        await _audio.SetMasterVolumeAsync(_settings.MasterVolume);
        await _audio.SetSfxEnabledAsync(_settings.SfxEnabled);
        await _audio.SetSfxVolumeAsync(_settings.SfxVolume);
        await _audio.SetMusicEnabledAsync(_settings.MusicEnabled);
        await _audio.SetMusicVolumeAsync(_settings.MusicVolume);
        await _audio.SetEnabledAsync(_settings.SoundEnabled || _settings.SfxEnabled || _settings.MusicEnabled);
        await _audio.SetThemeAsync(_settings.ThemeId);
        await _audio.SetCustomAudioAsync(_settings.CustomAudioUrl);
        await _audio.SetWelcomeCustomAudioAsync(_settings.WelcomeAudioUrl);

        var savedRefresh = await _secureStorage.GetSecretAsync(AppConstants.SecretSupabaseSession);
        var restoredProfile = await _cloud.TryRestoreSessionAsync(savedRefresh);
        if (restoredProfile is not null)
        {
            UpdateActiveProfile(restoredProfile);
            if (_cloud.CurrentSession is { RefreshToken.Length: > 0 } sess)
            {
                await _secureStorage.SetSecretAsync(AppConstants.SecretSupabaseSession, sess.RefreshToken);
            }

            Welcome.LoadSavedAccounts(Welcome.SavedAccounts, _settings.WelcomeAudioName);
            await _audio.SetMusicSceneAsync(MusicScene.Dashboard);
            await Friends.RefreshSocialAsync(restoredProfile);
        }
        else
        {
            await _audio.SetMusicSceneAsync(MusicScene.Welcome);
            Welcome.LoadSavedAccounts(Array.Empty<UserProfile>(), _settings.WelcomeAudioName);
        }

        await _audio.UnlockAndStartAsync();
        IsBooted = true;
        UpdateControllerContext();

        _ = _updater.CheckForUpdatesAsync();
    }

    public void RefreshClock()
    {
        HeaderClock = DateTime.Now.ToString("HH:mm");
        Welcome.RefreshClock();
        Overlay.RefreshClock();
    }

    public void SelectGameAt(int index)
    {
        if (Games.Count == 0) return;
        var clamped = Math.Clamp(index, 0, Games.Count - 1);
        if (clamped == SelectedIndex && SelectedGame is not null) return;

        SelectedIndex = clamped;
        _navGuard.ForceSetIndex(clamped);
        SyncSelectedGame();
        _ = _audio.PlaySfxAsync(SfxKind.Move);
    }

    public void StepSelection(int delta)
    {
        if (Games.Count == 0) return;
        var direction = delta < 0 ? NavigationDirection.Left : NavigationDirection.Right;
        var moved = _navGuard.TryStep(direction);
        if (!moved) return;

        SelectedIndex = _navGuard.SelectedIndex;
        SyncSelectedGame();
        _ = _audio.PlaySfxAsync(SfxKind.Move);
        _ = _controller.PulseNavigationAsync();
    }

    [RelayCommand]
    public async Task LaunchSelectedGameAsync()
    {
        if (SelectedGame is null) return;
        var game = SelectedGame;
        await _audio.PlaySfxAsync(SfxKind.Launch);
        await _controller.PulseConfirmAsync();

        try
        {
            if (!string.IsNullOrWhiteSpace(game.LaunchUri))
            {
                Process.Start(new ProcessStartInfo(game.LaunchUri) { UseShellExecute = true });
            }
            else if (!string.IsNullOrWhiteSpace(game.ExePath) && File.Exists(game.ExePath))
            {
                var startInfo = new ProcessStartInfo(game.ExePath)
                {
                    WorkingDirectory = string.IsNullOrWhiteSpace(game.Directory)
                        ? Path.GetDirectoryName(game.ExePath) ?? Environment.CurrentDirectory
                        : game.Directory,
                    UseShellExecute = true,
                };
                var proc = Process.Start(startInfo);
                if (proc is not null)
                {
                    _ = MonitorRunningProcessAsync(proc, game);
                }
            }
            else
            {
                PushToast("Launch Failed", $"Executable not found: {game.ExePath}", "warning");
                return;
            }

            GameRunning = true;
            ActiveGameTitle = game.Title;
            Overlay.ActiveGameTitle = game.Title;
            _controller.StandbyMode = true;
            await _audio.SuspendForGameAsync();
            if (ActiveProfile is { IsCloudAccount: true } p && _cloud.IsAuthenticated)
            {
                _ = _cloud.UpdateProfileAsync(p.Id, status: PresenceStatus.InGame, currentGame: game.Title);
            }

            PushToast("Launching Game", game.Title, "launch");
        }
        catch (Exception ex)
        {
            PushToast("Launch Error", ex.Message, "warning");
        }
    }

    [RelayCommand]
    private void OpenSettings()
    {
        CloseTransientModals();
        IsFriendsOpen = false;
        IsProfileOpen = false;
        IsSettingsOpen = true;
        _ = _audio.PlaySfxAsync(SfxKind.Confirm);
        UpdateControllerContext();
    }

    [RelayCommand]
    private void ToggleSettings()
    {
        if (IsSettingsOpen) CloseSettings();
        else OpenSettings();
    }

    [RelayCommand]
    private void CloseSettings()
    {
        IsSettingsOpen = false;
        Settings.CancelButtonCaptureCommand.Execute(null);
        _ = _audio.PlaySfxAsync(SfxKind.Back);
        UpdateControllerContext();
    }

    [RelayCommand]
    private void OpenFriends()
    {
        CloseTransientModals();
        IsSettingsOpen = false;
        IsProfileOpen = false;
        IsFriendsOpen = true;
        _ = _audio.PlaySfxAsync(SfxKind.Confirm);
        UpdateControllerContext();
    }

    [RelayCommand]
    private void ToggleFriends()
    {
        if (IsFriendsOpen) CloseFriends();
        else OpenFriends();
    }

    [RelayCommand]
    private void CloseFriends()
    {
        IsFriendsOpen = false;
        _ = _audio.PlaySfxAsync(SfxKind.Back);
        UpdateControllerContext();
    }

    [RelayCommand]
    private void OpenOwnProfile(string? initialTabName = null)
    {
        if (ActiveProfile is null) return;
        CloseTransientModals();
        IsSettingsOpen = false;
        IsFriendsOpen = false;

        var tab = Enum.TryParse<ProfileTabId>(initialTabName, out var parsed)
            ? parsed
            : ProfileTabId.Overview;

        Profile.Load(ActiveProfile, isOwnProfile: true, Games, _wishlist, tab, _trophyReports);
        IsProfileOpen = true;
        _ = _audio.PlaySfxAsync(SfxKind.Confirm);
        UpdateControllerContext();
    }

    [RelayCommand]
    private void CloseProfile()
    {
        IsProfileOpen = false;
        _ = _audio.PlaySfxAsync(SfxKind.Back);
        UpdateControllerContext();
    }

    [RelayCommand]
    private void OpenAddGame()
    {
        CloseTransientModals();
        AddGameTitleInput = string.Empty;
        AddGamePathInput = string.Empty;
        AddGameSource = GameSource.Pc;
        IsAddGameOpen = true;
        _ = _audio.PlaySfxAsync(SfxKind.Confirm);
        UpdateControllerContext();
    }

    [RelayCommand]
    private void BrowseGameExecutable() => PickGameExecutableRequested?.Invoke(this, EventArgs.Empty);

    [RelayCommand]
    private async Task ConfirmAddGameAsync()
    {
        var exePath = AddGamePathInput.Trim();
        var title = AddGameTitleInput.Trim();
        if (string.IsNullOrWhiteSpace(title) && !string.IsNullOrWhiteSpace(exePath))
        {
            title = Path.GetFileNameWithoutExtension(exePath);
        }

        if (string.IsNullOrWhiteSpace(title))
        {
            PushToast("Missing Title", "Enter a game title or select an executable.", "warning");
            return;
        }

        var dir = string.IsNullOrWhiteSpace(exePath) ? string.Empty : Path.GetDirectoryName(exePath) ?? string.Empty;
        var game = new ExeGame
        {
            Id = $"game-{Guid.NewGuid():N}",
            Title = title,
            ExePath = exePath,
            Directory = dir,
            Source = AddGameSource,
            AddedAtUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
        };

        await _repository.UpsertGameAsync(game);
        Games.Insert(0, game);
        _navGuard.SetItemCount(Games.Count);
        SelectedIndex = 0;
        _navGuard.ForceSetIndex(0);
        SyncSelectedGame();
        IsAddGameOpen = false;
        await _audio.PlaySfxAsync(SfxKind.Confirm);
        PushToast("Added to Library", game.Title, "success");
    }

    [RelayCommand]
    private async Task RemoveSelectedGameAsync()
    {
        if (SelectedGame is null) return;
        var removed = SelectedGame;
        await _repository.DeleteGameAsync(removed.Id);
        Games.Remove(removed);
        _navGuard.SetItemCount(Games.Count);
        SelectedIndex = Math.Clamp(SelectedIndex, 0, Math.Max(0, Games.Count - 1));
        _navGuard.ForceSetIndex(SelectedIndex);
        SyncSelectedGame();
        IsGameOptionsOpen = false;
        await _audio.PlaySfxAsync(SfxKind.Back);
        PushToast("Removed Game", removed.Title, "info");
    }

    [RelayCommand]
    private void OpenGameOptions()
    {
        if (SelectedGame is null) return;
        IsGameOptionsOpen = true;
        _ = _audio.PlaySfxAsync(SfxKind.Confirm);
    }

    [RelayCommand]
    private void PickCustomCoverForSelected()
    {
        if (SelectedGame is null) return;
        PickGameCoverRequested?.Invoke(this, EventArgs.Empty);
    }

    [RelayCommand]
    private async Task RefreshSelectedArtworkAsync()
    {
        if (SelectedGame is null) return;
        var target = SelectedGame;
        var apiKey = await _secureStorage.GetSecretAsync(AppConstants.SecretSteamGridDbKey);
        var cacheDir = Path.Combine(_options.ResolveDataDirectory(), "artwork");

        PushToast("Artwork Fetch", $"Searching SteamGridDB for {target.Title}...", "info");
        var res = await _artworkFetcher.FetchGameArtworkAsync(target.Title, target.SteamAppId, apiKey, cacheDir);
        if (!res.Ok)
        {
            PushToast("Artwork Lookup", res.Message ?? "No matching artwork found.", "warning");
            return;
        }

        var idx = Games.IndexOf(target);
        if (idx < 0) return;

        var updated = target with
        {
            CoverUrl = string.IsNullOrWhiteSpace(res.CoverUrl) ? target.CoverUrl : res.CoverUrl,
            HeroUrl = string.IsNullOrWhiteSpace(res.HeroUrl) ? target.HeroUrl : res.HeroUrl,
        };
        Games[idx] = updated;
        SelectedGame = updated;
        await _repository.UpsertGameAsync(updated);
        SyncSelectedGame();
        await _audio.PlaySfxAsync(SfxKind.Confirm);
        PushToast("Artwork Updated", updated.Title, "success");
    }

    [RelayCommand]
    private async Task ToggleSelectedPinnedAsync()
    {
        if (SelectedGame is null) return;
        var idx = Games.IndexOf(SelectedGame);
        if (idx < 0) return;

        var updated = SelectedGame with { Pinned = !SelectedGame.Pinned };
        Games[idx] = updated;
        SelectedGame = updated;
        await _repository.UpsertGameAsync(updated);
        if (ActiveProfile is { IsCloudAccount: true } p && _cloud.IsAuthenticated)
        {
            _ = _cloud.SyncPinnedGamesAsync(p.Id, Games);
        }

        GamesOrSelectionChanged?.Invoke(this, EventArgs.Empty);
        PushToast(updated.Pinned ? "Pinned to Profile" : "Unpinned", updated.Title, "info");
    }

    [RelayCommand]
    private void OpenControllerGuide()
    {
        IsControllerGuideOpen = true;
        _ = _audio.PlaySfxAsync(SfxKind.Confirm);
    }

    [RelayCommand]
    private void OpenPowerMenu()
    {
        IsPowerMenuOpen = true;
        _ = _audio.PlaySfxAsync(SfxKind.Confirm);
    }

    [RelayCommand]
    private async Task SwitchAccountAsync()
    {
        CloseTransientModals();
        IsSettingsOpen = false;
        IsFriendsOpen = false;
        IsProfileOpen = false;
        if (ActiveProfile?.IsCloudAccount == true)
        {
            await _cloud.SignOutAsync();
            await _secureStorage.DeleteSecretAsync(AppConstants.SecretSupabaseSession);
        }

        ActiveProfile = null;
        Welcome.Stage = Welcome.SavedAccounts.Count > 0 ? WelcomeStage.AccountPicker : WelcomeStage.Greeting;
        await _audio.SetMusicSceneAsync(MusicScene.Welcome);
        UpdateControllerContext();
    }

    [RelayCommand]
    private void ToggleOverlay()
    {
        IsOverlayOpen = !IsOverlayOpen;
        OverlayWindowToggled?.Invoke(this, IsOverlayOpen);
        UpdateControllerContext();
    }

    [RelayCommand]
    private async Task ToggleMusicPlaybackAsync()
    {
        IsMusicPlaying = await _audio.ToggleMusicPlaybackAsync();
    }

    [RelayCommand]
    private void CloseModals()
    {
        CloseTransientModals();
        IsSettingsOpen = false;
        IsFriendsOpen = false;
        IsProfileOpen = false;
        UpdateControllerContext();
    }

    [RelayCommand]
    private void ExitApplication() => AppExitRequested?.Invoke(this, EventArgs.Empty);

    public async Task ApplyCoverImagePathAsync(string filePath)
    {
        if (SelectedGame is null || string.IsNullOrWhiteSpace(filePath)) return;
        var idx = Games.IndexOf(SelectedGame);
        if (idx < 0) return;

        var uri = new Uri(filePath).AbsoluteUri;
        var updated = SelectedGame with { CoverUrl = uri, HeroUrl = string.IsNullOrWhiteSpace(SelectedGame.HeroUrl) ? uri : SelectedGame.HeroUrl };
        Games[idx] = updated;
        SelectedGame = updated;
        await _repository.UpsertGameAsync(updated);
        SyncSelectedGame();
        PushToast("Cover Updated", updated.Title, "success");
    }

    public async Task ApplyHeroImagePathAsync(string filePath)
    {
        if (SelectedGame is null || string.IsNullOrWhiteSpace(filePath)) return;
        var idx = Games.IndexOf(SelectedGame);
        if (idx < 0) return;

        var uri = new Uri(filePath).AbsoluteUri;
        var updated = SelectedGame with { HeroUrl = uri };
        Games[idx] = updated;
        SelectedGame = updated;
        await _repository.UpsertGameAsync(updated);
        SyncSelectedGame();
        PushToast("Hero Artwork Updated", updated.Title, "success");
    }

    public async Task ApplyCustomBackgroundMediaAsync(bool isVideo, string filePath)
    {
        if (string.IsNullOrWhiteSpace(filePath)) return;
        var uri = new Uri(filePath).AbsoluteUri;
        var next = isVideo
            ? _settings with { BackgroundMode = BackgroundMode.CustomVideo, CustomBgVideoUrl = uri }
            : _settings with { BackgroundMode = BackgroundMode.CustomImage, CustomBgImageUrl = uri };
        await SaveAndApplySettingsAsync(next);
        Settings.LoadFromSettings(next);
    }

    public async Task ApplyCustomAudioFileAsync(bool isWelcome, string filePath)
    {
        if (string.IsNullOrWhiteSpace(filePath)) return;
        var uri = new Uri(filePath).AbsoluteUri;
        var fileName = Path.GetFileName(filePath);
        if (isWelcome)
        {
            var next = _settings with { WelcomeAudioUrl = uri, WelcomeAudioName = fileName };
            await SaveAndApplySettingsAsync(next);
            await _audio.SetWelcomeCustomAudioAsync(uri, forcePlay: ActiveProfile is null);
            Welcome.LoadSavedAccounts(Welcome.SavedAccounts, fileName);
            Settings.LoadFromSettings(next);
        }
        else
        {
            var next = _settings with { CustomAudioUrl = uri, CustomAudioName = fileName };
            await SaveAndApplySettingsAsync(next);
            await _audio.SetCustomAudioAsync(uri, forcePlay: ActiveProfile is not null);
            Settings.LoadFromSettings(next);
        }
    }

    public async Task ApplyProfileAvatarFileAsync(string filePath)
    {
        if (ActiveProfile is null || string.IsNullOrWhiteSpace(filePath)) return;
        var isVid = filePath.EndsWith(".mp4", StringComparison.OrdinalIgnoreCase) ||
                    filePath.EndsWith(".webm", StringComparison.OrdinalIgnoreCase);

        if (ActiveProfile.IsCloudAccount && _cloud.IsAuthenticated)
        {
            try
            {
                PushToast("Uploading Avatar", "Syncing avatar to Aether Cloud...", "info");
                var publicUrl = await _cloud.UploadProfileMediaAsync(ActiveProfile.Id, "avatars", filePath, isVid);
                var synced = await _cloud.UpdateProfileAsync(
                    ActiveProfile.Id,
                    avatarUrl: publicUrl,
                    avatarIsVideo: isVid);
                UpdateActiveProfile(synced);
                Profile.Load(synced, true, Games, _wishlist, Profile.ActiveTab, _trophyReports);
                PushToast("Cloud Avatar Synced", "Your avatar is now live for all friends.", "success");
            }
            catch (Exception ex)
            {
                PushToast("Avatar Upload Failed", ex.Message, "warning");
            }

            return;
        }

        var uri = new Uri(filePath).AbsoluteUri;
        var updated = ActiveProfile with { AvatarUrl = uri, AvatarIsVideo = isVid };
        UpdateActiveProfile(updated);
        Profile.Load(updated, true, Games, _wishlist, Profile.ActiveTab, _trophyReports);
        PushToast("Avatar Updated", updated.Username, "success");
    }

    public async Task ApplyProfileBannerFileAsync(string filePath)
    {
        if (ActiveProfile is null || string.IsNullOrWhiteSpace(filePath)) return;

        if (ActiveProfile.IsCloudAccount && _cloud.IsAuthenticated)
        {
            try
            {
                PushToast("Uploading Banner", "Syncing banner to Aether Cloud...", "info");
                var publicUrl = await _cloud.UploadProfileMediaAsync(ActiveProfile.Id, "banners", filePath, false);
                var synced = await _cloud.UpdateProfileAsync(
                    ActiveProfile.Id,
                    bannerUrl: publicUrl);
                UpdateActiveProfile(synced);
                Profile.Load(synced, true, Games, _wishlist, Profile.ActiveTab, _trophyReports);
                PushToast("Cloud Banner Synced", "Your banner is now live for all friends.", "success");
            }
            catch (Exception ex)
            {
                PushToast("Banner Upload Failed", ex.Message, "warning");
            }

            return;
        }

        var uri = new Uri(filePath).AbsoluteUri;
        var updated = ActiveProfile with { BannerUrl = uri };
        UpdateActiveProfile(updated);
        Profile.Load(updated, true, Games, _wishlist, Profile.ActiveTab, _trophyReports);
        PushToast("Banner Updated", updated.Username, "success");
    }

    public async Task ShutdownAsync()
    {
        _controller.StopPolling();
        await _cloud.StopRealtimeAsync();
        await _audio.DisposeAllMusicAsync();
    }

    private void WireSubViewModels()
    {
        Welcome.ProfileEntered += async (_, profile) =>
        {
            UpdateActiveProfile(profile);
            await _audio.SetMusicSceneAsync(MusicScene.Dashboard);
            UpdateControllerContext();
            await Friends.RefreshSocialAsync(profile);

            if (!string.IsNullOrWhiteSpace(_settings.SteamId64) &&
                await _secureStorage.HasSecretAsync(AppConstants.SecretSteamWebApiKey))
            {
                _ = SyncSteamNowAsync(silent: true);
            }
        };

        Settings.SettingsUpdated += async (_, next) =>
        {
            if (next.AutoStartOnBoot != _settings.AutoStartOnBoot)
            {
                _scanner.SetStartupRegistration(next.AutoStartOnBoot, Environment.ProcessPath ?? string.Empty);
            }

            await SaveAndApplySettingsAsync(next);
        };
        Settings.SaveSecretRequested += async (_, pair) => await _secureStorage.SetSecretAsync(pair.KeyName, pair.Value);
        Settings.OpenControllerGuideRequested += (_, _) => OpenControllerGuide();
        Settings.CheckUpdatesRequested += async (_, _) => await _updater.CheckForUpdatesAsync();
        Settings.DownloadUpdateRequested += async (_, _) => await _updater.DownloadLatestInstallerAsync();
        Settings.InstallUpdateRequested += (_, _) =>
        {
            if (_updater.LaunchDownloadedInstaller())
            {
                ExitApplication();
            }
            else
            {
                PushToast("System Update", "Download an update installer before installing.", "warning");
            }
        };
        Settings.ScanPcGamesRequested += async (_, _) => await ScanPcGamesAsync();
        Settings.AutoDetectSteamRequested += async (_, _) => await AutoDetectSteamAsync();
        Settings.SyncSteamRequested += async (_, _) => await SyncSteamNowAsync(silent: false);

        Profile.ProfileSaved += (_, updated) =>
        {
            UpdateActiveProfile(updated);
            PushToast("Profile Saved", $"{updated.Username}{updated.TagCode}", "success");
        };

        Friends.ViewProfileRequested += (_, friendProfile) =>
        {
            IsFriendsOpen = false;
            IsSettingsOpen = false;
            Profile.Load(friendProfile, isOwnProfile: false, Games, _wishlist, ProfileTabId.Overview);
            IsProfileOpen = true;
            UpdateControllerContext();
        };

        Overlay.CloseOverlayRequested += (_, _) =>
        {
            IsOverlayOpen = false;
            OverlayWindowToggled?.Invoke(this, false);
            UpdateControllerContext();
        };
    }

    private void WireCloudAndUpdaterEvents()
    {
        _updater.StateChanged += (_, state) => _dispatcher.Run(() =>
        {
            Settings.IsCheckingUpdates = state.Status is UpdaterStatus.Checking or UpdaterStatus.Downloading;
            Settings.IsUpdateAvailable = state.Status == UpdaterStatus.UpdateAvailable;
            Settings.IsUpdateDownloaded = state.Status == UpdaterStatus.Downloaded;
            Settings.UpdateProgressPct = state.Percent;
            Settings.UpdateStatusLabel = state.Message;
        });

        _cloud.IncomingVoiceCall += (_, invite) => _dispatcher.Run(() =>
        {
            _ = _audio.PlaySfxAsync(SfxKind.Confirm);
            PushToast("Incoming Voice Call", $"{invite.FromUser.Username} is calling ({invite.RoomLabel})", "info");
        });
    }

    private async Task ScanPcGamesAsync()
    {
        PushToast("Library Scan", "Scanning Steam & Epic Games libraries...", "info");
        var discovered = await _scanner.ScanInstalledGamesAsync();
        var added = 0;
        var apiKey = await _secureStorage.GetSecretAsync(AppConstants.SecretSteamGridDbKey);
        var cacheDir = Path.Combine(_options.ResolveDataDirectory(), "artwork");

        foreach (var candidate in discovered)
        {
            var exists = Games.Any(g =>
                string.Equals(g.Id, candidate.Id, StringComparison.OrdinalIgnoreCase) ||
                (!string.IsNullOrWhiteSpace(candidate.SteamAppId) && g.SteamAppId == candidate.SteamAppId));
            if (exists) continue;

            var enriched = candidate;
            if (!string.IsNullOrWhiteSpace(apiKey))
            {
                var art = await _artworkFetcher.FetchGameArtworkAsync(candidate.Title, candidate.SteamAppId, apiKey, cacheDir);
                if (art.Ok)
                {
                    enriched = candidate with { CoverUrl = art.CoverUrl, HeroUrl = art.HeroUrl };
                }
            }

            await _repository.UpsertGameAsync(enriched);
            Games.Add(enriched);
            added++;
        }

        _navGuard.SetItemCount(Games.Count);
        SyncSelectedGame();
        PushToast(
            "Library Scan Complete",
            added > 0 ? $"Added {added} new game(s) from Steam/Epic." : $"Scanned {discovered.Count} install(s); library already up to date.",
            "success");
    }

    private async Task AutoDetectSteamAsync()
    {
        var detected = await _scanner.AutoDetectSteamIdAsync();
        if (string.IsNullOrWhiteSpace(detected.SteamId64))
        {
            PushToast("Steam Detection", "No signed-in local Steam account found in registry or loginusers.vdf.", "warning");
            return;
        }

        Settings.SteamId64Input = detected.SteamId64;
        var next = _settings with { SteamId64 = detected.SteamId64 };
        await SaveAndApplySettingsAsync(next);
        Settings.LoadFromSettings(next);
        PushToast("Steam Detected", $"Found {detected.PersonaName ?? detected.SteamId64} ({detected.Source}).", "success");
    }

    private async Task SyncSteamNowAsync(bool silent)
    {
        var steamKey = await _secureStorage.GetSecretAsync(AppConstants.SecretSteamWebApiKey);
        var steamId = _settings.SteamId64;
        if (string.IsNullOrWhiteSpace(steamKey) || string.IsNullOrWhiteSpace(steamId))
        {
            if (!silent)
            {
                PushToast("Steam Sync", "Enter your SteamID64 and Steam Web API Key first.", "warning");
            }
            return;
        }

        try
        {
            if (!silent) PushToast("Steam Sync", "Fetching Steam profile, trophies, and wishlist...", "info");
            var sync = await _steam.SyncProfileAsync(steamKey, steamId);

            _trophyReports.Clear();
            _trophyReports.AddRange(sync.GameTrophies);

            foreach (var wish in sync.Wishlist)
            {
                if (!_wishlist.Any(w => string.Equals(w.Id, wish.Id, StringComparison.OrdinalIgnoreCase)))
                {
                    _wishlist.Add(wish);
                }
            }

            if (ActiveProfile is { IsCloudAccount: true } p && _cloud.IsAuthenticated)
            {
                var updated = await _cloud.UpdateProfileAsync(
                    p.Id,
                    steamId64: sync.SteamId64,
                    steamSummary: sync.TrophyTotals);
                UpdateActiveProfile(updated);
                await _cloud.SyncWishlistAsync(p.Id, _wishlist);
            }

            if (IsProfileOpen && Profile.IsOwnProfile && ActiveProfile is not null)
            {
                Profile.Load(ActiveProfile, true, Games, _wishlist, Profile.ActiveTab, _trophyReports);
            }

            if (!silent)
            {
                PushToast("Steam Synced", $"Loaded {sync.GameTrophies.Count} trophy report(s) for {sync.PersonaName}.", "success");
            }
        }
        catch (Exception ex)
        {
            if (!silent) PushToast("Steam Sync Failed", ex.Message, "warning");
        }
    }

    private void WireControllerAndAudioEvents()
    {
        _audio.PlaybackChanged += (_, playing) => _dispatcher.Run(() =>
        {
            IsMusicPlaying = playing;
            Overlay.IsMusicPlaying = playing;
        });

        _controller.ConnectionChanged += (_, connected) => _dispatcher.Run(() =>
        {
            IsControllerConnected = connected;
            ControllerName = _controller.ActivePadName ?? string.Empty;
            PromptLayout = _controller.ActiveProfile.PromptLayout;
        });

        _controller.ProfileChanged += (_, profile) => _dispatcher.Run(() =>
        {
            PromptLayout = profile.PromptLayout;
            ControllerName = _controller.ActivePadName ?? profile.Label;
        });

        _controller.RightStickMoved += (_, vec) => _dispatcher.Run(() => RightStickUpdated?.Invoke(this, vec));

        _controller.OpenSettingsRequested += (_, _) => _dispatcher.Run(() =>
        {
            if (IsWelcomeVisible) return;
            ToggleSettings();
        });

        _controller.OpenFriendsRequested += (_, _) => _dispatcher.Run(() =>
        {
            if (IsWelcomeVisible) return;
            ToggleFriends();
        });

        _controller.ToggleOverlayRequested += (_, _) => _dispatcher.Run(() =>
        {
            if (IsWelcomeVisible) return;
            ToggleOverlay();
        });

        _controller.NavigationRequested += (_, args) =>
        {
            if (IsWelcomeVisible || IsSettingsOpen || IsFriendsOpen || IsProfileOpen || IsOverlayOpen ||
                IsAddGameOpen || IsGameOptionsOpen || IsControllerGuideOpen || IsPowerMenuOpen)
            {
                args.HandledAndMoved = false;
                return;
            }

            if (args.Direction is NavigationDirection.Left or NavigationDirection.Right)
            {
                var moved = _navGuard.TryStep(args.Direction);
                args.HandledAndMoved = moved;
                if (moved)
                {
                    var nextIndex = _navGuard.SelectedIndex;
                    _dispatcher.Run(() =>
                    {
                        SelectedIndex = nextIndex;
                        SyncSelectedGame();
                    });
                    _ = _audio.PlaySfxAsync(SfxKind.Move);
                }
            }
        };

        _controller.ActionTriggered += (_, args) => _dispatcher.Run(async () =>
        {
            if (IsWelcomeVisible)
            {
                if (args.Action == ControllerActionId.Confirm) Welcome.EnterConsoleCommand.Execute(null);
                else if (args.Action == ControllerActionId.Back) Welcome.HandleBackNavigation();
                return;
            }

            if (IsOverlayOpen)
            {
                if (args.Action == ControllerActionId.Lb) Overlay.StepModule(-1);
                else if (args.Action == ControllerActionId.Rb) Overlay.StepModule(1);
                else if (args.Action == ControllerActionId.Back)
                {
                    IsOverlayOpen = false;
                    OverlayWindowToggled?.Invoke(this, false);
                    UpdateControllerContext();
                }

                return;
            }

            if (IsSettingsOpen)
            {
                if (args.Action == ControllerActionId.Lb) Settings.StepCategory(-1);
                else if (args.Action == ControllerActionId.Rb) Settings.StepCategory(1);
                else if (args.Action == ControllerActionId.Back) CloseSettings();
                return;
            }

            if (IsFriendsOpen)
            {
                if (args.Action == ControllerActionId.Lb) Friends.StepTab(-1);
                else if (args.Action == ControllerActionId.Rb) Friends.StepTab(1);
                else if (args.Action == ControllerActionId.Back) CloseFriends();
                return;
            }

            if (IsProfileOpen)
            {
                if (args.Action == ControllerActionId.Lb) Profile.StepTab(-1);
                else if (args.Action == ControllerActionId.Rb) Profile.StepTab(1);
                else if (args.Action == ControllerActionId.Back) CloseProfile();
                return;
            }

            switch (args.Action)
            {
                case ControllerActionId.Confirm:
                    await LaunchSelectedGameAsync();
                    break;
                case ControllerActionId.AddGame:
                    OpenAddGame();
                    break;
                case ControllerActionId.QuickFriends:
                    OpenFriends();
                    break;
                case ControllerActionId.Rt:
                    OpenOwnProfile();
                    break;
                case ControllerActionId.Rb:
                    OpenOwnProfile("Trophies");
                    break;
                case ControllerActionId.Lt:
                    OpenSettings();
                    break;
                case ControllerActionId.Back:
                    CloseModals();
                    break;
            }
        });
    }

    private void SyncSelectedGame()
    {
        SelectedGame = Games.Count > 0 && SelectedIndex >= 0 && SelectedIndex < Games.Count
            ? Games[SelectedIndex]
            : null;
        DynamicHeroUrl = SelectedGame?.HeroUrl is { Length: > 0 } h
            ? h
            : SelectedGame?.CoverUrl ?? string.Empty;

        OnPropertyChanged(nameof(HasSelectedGame));
        OnPropertyChanged(nameof(HasGames));
        OnPropertyChanged(nameof(SelectedGameSourceText));
        OnPropertyChanged(nameof(SelectedGameMetaText));
        GamesOrSelectionChanged?.Invoke(this, EventArgs.Empty);
    }

    private void UpdateActiveProfile(UserProfile profile)
    {
        ActiveProfile = profile;
        if (!Welcome.SavedAccounts.Any(a => a.Id == profile.Id))
        {
            Welcome.SavedAccounts.Insert(0, profile);
            Welcome.HasSavedAccounts = Welcome.SavedAccounts.Count > 0;
        }
        else
        {
            for (var i = 0; i < Welcome.SavedAccounts.Count; i++)
            {
                if (Welcome.SavedAccounts[i].Id == profile.Id)
                {
                    Welcome.SavedAccounts[i] = profile;
                    break;
                }
            }
        }
    }

    private async Task SaveAndApplySettingsAsync(LauncherSettings next)
    {
        ApplySettingsSnapshot(next);
        await _repository.SaveSettingsAsync(next);
    }

    private void ApplySettingsSnapshot(LauncherSettings next)
    {
        _settings = next;
        ThemeId = next.ThemeId;
        BackgroundMode = next.BackgroundMode;
        CustomImageUrl = next.CustomBgImageUrl;
        CustomVideoUrl = next.CustomBgVideoUrl;
        Overlay.PanelOpacity = next.Overlay.Opacity;
        _themeService.SetTheme(next.ThemeId);
    }

    private async Task MonitorRunningProcessAsync(Process proc, ExeGame game)
    {
        var startedAt = DateTime.UtcNow;
        try
        {
            await proc.WaitForExitAsync();
        }
        catch
        {
            // Ignore process exit inspection errors
        }

        var elapsedHours = Math.Max(0.0, (DateTime.UtcNow - startedAt).TotalHours);
        _controller.StandbyMode = false;
        await _audio.ResumeFromGameAsync();

        _dispatcher.Run(async () =>
        {
            GameRunning = false;
            ActiveGameTitle = string.Empty;
            Overlay.ActiveGameTitle = "Idle — No Active Game";
            if (ActiveProfile is { IsCloudAccount: true } p && _cloud.IsAuthenticated)
            {
                _ = _cloud.UpdateProfileAsync(p.Id, status: PresenceStatus.Online, currentGame: string.Empty);
            }

            var idx = Games.ToList().FindIndex(g => g.Id == game.Id);
            if (idx >= 0)
            {
                var updated = Games[idx] with
                {
                    PlaytimeHours = Math.Round(Games[idx].PlaytimeHours + elapsedHours, 2),
                    LastPlayedAtUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                };
                Games[idx] = updated;
                if (SelectedGame?.Id == updated.Id) SelectedGame = updated;
                await _repository.UpsertGameAsync(updated);
                SyncSelectedGame();
            }
        });
    }

    private void CloseTransientModals()
    {
        IsAddGameOpen = false;
        IsGameOptionsOpen = false;
        IsControllerGuideOpen = false;
        IsPowerMenuOpen = false;
    }

    partial void OnIsBootedChanged(bool value)
    {
        OnPropertyChanged(nameof(IsWelcomeVisible));
        OnPropertyChanged(nameof(IsDashboardVisible));
        UpdateControllerContext();
    }

    partial void OnActiveProfileChanged(UserProfile? value)
    {
        OnPropertyChanged(nameof(IsWelcomeVisible));
        OnPropertyChanged(nameof(IsDashboardVisible));
        UpdateControllerContext();
    }

    partial void OnGameRunningChanged(bool value)
    {
        OnPropertyChanged(nameof(ShouldPauseAmbientAnimations));
        GamesOrSelectionChanged?.Invoke(this, EventArgs.Empty);
    }

    partial void OnIsOverlayOpenChanged(bool value)
    {
        OnPropertyChanged(nameof(ShouldPauseAmbientAnimations));
        UpdateControllerContext();
    }

    private void UpdateControllerContext()
    {
        _controller.IsCarouselZoneActive =
            IsDashboardVisible &&
            !IsSettingsOpen &&
            !IsFriendsOpen &&
            !IsProfileOpen &&
            !IsOverlayOpen &&
            !IsAddGameOpen &&
            !IsGameOptionsOpen &&
            !IsControllerGuideOpen &&
            !IsPowerMenuOpen;
        OnPropertyChanged(nameof(ActiveControllerScope));
    }

    public void PushToast(string title, string body, string kind = "info")
    {
        NotificationRequested?.Invoke(this, (title, body, kind));
        _toasts.ShowToast(title, body, silent: true, doNotDisturb: _settings.DoNotDisturb);
    }
}
