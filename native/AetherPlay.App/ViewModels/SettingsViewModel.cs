using System.Collections.ObjectModel;
using AetherPlay.App.Services;
using AetherPlay.Core.Controller;
using AetherPlay.Core.Models;
using AetherPlay.Core.Security;
using AetherPlay.Core.Themes;
using AetherPlay.Services.Abstractions;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;

namespace AetherPlay.App.ViewModels;

public enum SettingsTabId
{
    General,
    Appearance,
    Display,
    Overlay,
    Audio,
    Controller,
    AccountKeys,
    Updates,
    About,
}

public sealed record ControllerBindingRow(
    ControllerActionId ActionId,
    string Label,
    string Description,
    string CategoryLabel,
    bool Essential,
    int? PhysicalButtonIndex,
    string AssignedButtonLabel,
    bool IsCustomOverride,
    bool IsCapturing);

public sealed record MappingConflictPrompt(
    ControllerActionId TargetActionId,
    string TargetLabel,
    int PhysicalButtonIndex,
    string PhysicalButtonLabel,
    ControllerActionMeta ConflictingAction,
    bool CanReplaceWithoutSwap);

public sealed partial class SettingsViewModel : ObservableObject
{
    private readonly IControllerInputManager _controller;
    private readonly IAudioManager _audio;
    private readonly UiThemeService _themeService;
    private readonly UiDispatcher _dispatcher;
    private LauncherSettings _settings = LauncherSettings.Default;
    private bool _isLoading;

    [ObservableProperty]
    private SettingsTabId _activeTab = SettingsTabId.General;

    [ObservableProperty]
    private bool _autoStartOnBoot;

    [ObservableProperty]
    private bool _doNotDisturb;

    [ObservableProperty]
    private ThemeId _selectedThemeId = ThemeId.AetherWhiteGold;

    [ObservableProperty]
    private BackgroundMode _backgroundMode = BackgroundMode.Theme;

    [ObservableProperty]
    private string _customBgImageUrl = string.Empty;

    [ObservableProperty]
    private string _customBgVideoUrl = string.Empty;

    [ObservableProperty]
    private DisplayMode _displayMode = DisplayMode.Borderless;

    [ObservableProperty]
    private string _resolution = "1920x1080";

    [ObservableProperty]
    private bool _vsync = true;

    [ObservableProperty]
    private bool _hardwareAcceleration = true;

    [ObservableProperty]
    private int _overlayBlurPx = 24;

    [ObservableProperty]
    private double _overlayOpacity = 0.78;

    [ObservableProperty]
    private OverlayPosition _overlayPosition = OverlayPosition.Bottom;

    [ObservableProperty]
    private string _overlayShortcut = "Shift+Tab";

    [ObservableProperty]
    private bool _soundEnabled = true;

    [ObservableProperty]
    private bool _sfxEnabled = true;

    [ObservableProperty]
    private bool _musicEnabled = true;

    [ObservableProperty]
    private double _masterVolumePct = 65;

    [ObservableProperty]
    private double _sfxVolumePct = 78;

    [ObservableProperty]
    private double _musicVolumePct = 55;

    [ObservableProperty]
    private string _menuAudioName = string.Empty;

    [ObservableProperty]
    private string _welcomeAudioName = string.Empty;

    [ObservableProperty]
    private bool _hapticsEnabled = true;

    [ObservableProperty]
    private string _controllerStatusTitle = "No controller connected";

    [ObservableProperty]
    private string _controllerProfileBadge = "Generic";

    [ObservableProperty]
    private string _livePressedButtonsText = "None";

    [ObservableProperty]
    private ControllerActionId? _capturingActionId;

    [ObservableProperty]
    private MappingConflictPrompt? _pendingConflict;

    [ObservableProperty]
    private string _mappingBannerMessage = string.Empty;

    [ObservableProperty]
    private string _steamGridApiKeyInput = string.Empty;

    [ObservableProperty]
    private string _steamWebApiKeyInput = string.Empty;

    [ObservableProperty]
    private string _steamId64Input = string.Empty;

    [ObservableProperty]
    private bool _hasSteamGridKey;

    [ObservableProperty]
    private bool _hasSteamWebKey;

    [ObservableProperty]
    private string _currentVersion = "2.4.0-native";

    [ObservableProperty]
    private string _updateStatusLabel = "Ready to check GitHub releases";

    [ObservableProperty]
    private bool _isCheckingUpdates;

    [ObservableProperty]
    private bool _isUpdateAvailable;

    [ObservableProperty]
    private bool _isUpdateDownloaded;

    [ObservableProperty]
    private int _updateProgressPct;

    public IReadOnlyList<ConsoleThemeDefinition> Themes => ThemeCatalog.OrderedList;
    public IReadOnlyList<string> Resolutions { get; } = ["1280x720", "1920x1080", "2560x1440", "3840x2160"];
    public ObservableCollection<ControllerBindingRow> ControllerBindings { get; } = [];

    public bool IsGeneralTab => ActiveTab == SettingsTabId.General;
    public bool IsAppearanceTab => ActiveTab == SettingsTabId.Appearance;
    public bool IsDisplayTab => ActiveTab == SettingsTabId.Display;
    public bool IsOverlayTab => ActiveTab == SettingsTabId.Overlay;
    public bool IsAudioTab => ActiveTab == SettingsTabId.Audio;
    public bool IsControllerTab => ActiveTab == SettingsTabId.Controller;
    public bool IsAccountKeysTab => ActiveTab == SettingsTabId.AccountKeys;
    public bool IsUpdatesTab => ActiveTab == SettingsTabId.Updates;
    public bool IsAboutTab => ActiveTab == SettingsTabId.About;

    public event EventHandler<LauncherSettings>? SettingsUpdated;
    public event EventHandler? PickCustomImageRequested;
    public event EventHandler? PickCustomVideoRequested;
    public event EventHandler? PickMenuAudioRequested;
    public event EventHandler? PickWelcomeAudioRequested;
    public event EventHandler<(string KeyName, string Value)>? SaveSecretRequested;
    public event EventHandler? CheckUpdatesRequested;
    public event EventHandler? DownloadUpdateRequested;
    public event EventHandler? InstallUpdateRequested;
    public event EventHandler? ScanPcGamesRequested;
    public event EventHandler? AutoDetectSteamRequested;
    public event EventHandler? SyncSteamRequested;
    public event EventHandler? OpenControllerGuideRequested;

    public SettingsViewModel(
        IControllerInputManager controller,
        IAudioManager audio,
        UiThemeService themeService,
        UiDispatcher dispatcher)
    {
        _controller = controller;
        _audio = audio;
        _themeService = themeService;
        _dispatcher = dispatcher;

        _controller.ConnectionChanged += (_, _) => _dispatcher.Run(RefreshControllerRows);
        _controller.ProfileChanged += (_, _) => _dispatcher.Run(RefreshControllerRows);
        _controller.CustomMappingsChanged += (_, mappings) => _dispatcher.Run(() =>
        {
            CapturingActionId = null;
            PendingConflict = null;
            RefreshControllerRows();
            EmitSettings(_settings with { ControllerMappings = mappings });
        });
        _controller.MappingConflictDetected += (_, args) => _dispatcher.Run(() =>
        {
            if (args.Conflict.ConflictingAction is null) return;
            var profile = _controller.ActiveProfile;
            PendingConflict = new MappingConflictPrompt(
                args.Target,
                ControllerMappingEngine.GetActionMeta(args.Target).Label,
                args.ButtonIndex,
                ControllerMappingEngine.GetPhysicalButtonLabel(args.ButtonIndex, profile),
                args.Conflict.ConflictingAction,
                args.Conflict.CanReplaceWithoutSwap);
            CapturingActionId = null;
            RefreshControllerRows();
        });
    }

    public void LoadFromSettings(LauncherSettings settings)
    {
        _isLoading = true;
        _settings = settings;
        AutoStartOnBoot = settings.AutoStartOnBoot;
        DoNotDisturb = settings.DoNotDisturb;
        SelectedThemeId = settings.ThemeId;
        BackgroundMode = settings.BackgroundMode;
        CustomBgImageUrl = settings.CustomBgImageUrl;
        CustomBgVideoUrl = settings.CustomBgVideoUrl;
        DisplayMode = settings.Display.DisplayMode;
        Resolution = settings.Display.Resolution;
        Vsync = settings.Display.VSync;
        HardwareAcceleration = settings.Display.HardwareAcceleration;
        OverlayBlurPx = settings.Overlay.BlurPx;
        OverlayOpacity = settings.Overlay.Opacity;
        OverlayPosition = settings.Overlay.Position;
        OverlayShortcut = settings.Overlay.Shortcut;
        SoundEnabled = settings.SoundEnabled;
        SfxEnabled = settings.SfxEnabled;
        MusicEnabled = settings.MusicEnabled;
        MasterVolumePct = Math.Round(settings.MasterVolume * 100);
        SfxVolumePct = Math.Round(settings.SfxVolume * 100);
        MusicVolumePct = Math.Round(settings.MusicVolume * 100);
        MenuAudioName = settings.CustomAudioName;
        WelcomeAudioName = settings.WelcomeAudioName;
        HapticsEnabled = settings.HapticsEnabled;
        HasSteamGridKey = settings.HasSteamGridKey;
        HasSteamWebKey = settings.HasSteamWebKey;
        SteamId64Input = settings.SteamId64;
        _isLoading = false;

        RefreshControllerRows();
    }

    public void UpdateLivePressedButtons()
    {
        var pressed = _controller.PressedPhysicalButtons;
        var profile = _controller.ActiveProfile;
        LivePressedButtonsText = pressed.Count == 0
            ? "None"
            : string.Join(", ", pressed.Select(b => ControllerMappingEngine.GetPhysicalButtonLabel(b, profile)));
    }

    public void RefreshControllerRows()
    {
        var profile = _controller.ActiveProfile;
        var bindings = _controller.EffectiveBindings;
        var defaults = ControllerMappingEngine.GetDefaultBindings(profile.Id, profile.IsStandardMapping);

        ControllerStatusTitle = _controller.IsConnected
            ? $"Connected: {_controller.ActivePadName}"
            : "No controller detected — defaults ready";
        ControllerProfileBadge = profile.Label;

        ControllerBindings.Clear();
        foreach (var action in ControllerMappingEngine.Actions)
        {
            var assigned = bindings[action.Id];
            var category = action.Category switch
            {
                ControllerActionCategory.Navigation => "Navigation",
                ControllerActionCategory.CoreActions => "Core Actions",
                _ => "Launcher Shortcuts",
            };
            ControllerBindings.Add(new ControllerBindingRow(
                action.Id,
                action.Label,
                action.Description,
                category,
                action.Essential,
                assigned,
                ControllerMappingEngine.GetPhysicalButtonLabel(assigned, profile),
                assigned != defaults[action.Id],
                CapturingActionId == action.Id));
        }
    }

    partial void OnActiveTabChanged(SettingsTabId value)
    {
        _controller.LiveMonitorEnabled = value == SettingsTabId.Controller;
        if (value != SettingsTabId.Controller && CapturingActionId is not null)
        {
            _controller.CancelButtonCapture();
            CapturingActionId = null;
        }

        OnPropertyChanged(nameof(IsGeneralTab));
        OnPropertyChanged(nameof(IsAppearanceTab));
        OnPropertyChanged(nameof(IsDisplayTab));
        OnPropertyChanged(nameof(IsOverlayTab));
        OnPropertyChanged(nameof(IsAudioTab));
        OnPropertyChanged(nameof(IsControllerTab));
        OnPropertyChanged(nameof(IsAccountKeysTab));
        OnPropertyChanged(nameof(IsUpdatesTab));
        OnPropertyChanged(nameof(IsAboutTab));
    }

    partial void OnAutoStartOnBootChanged(bool value)
    {
        if (_isLoading) return;
        EmitSettings(_settings with { AutoStartOnBoot = value });
    }

    partial void OnDoNotDisturbChanged(bool value)
    {
        if (_isLoading) return;
        EmitSettings(_settings with { DoNotDisturb = value });
    }

    partial void OnVsyncChanged(bool value)
    {
        if (_isLoading) return;
        EmitSettings(_settings with { Display = _settings.Display with { VSync = value } });
    }

    partial void OnHardwareAccelerationChanged(bool value)
    {
        if (_isLoading) return;
        EmitSettings(_settings with { Display = _settings.Display with { HardwareAcceleration = value } });
    }

    partial void OnResolutionChanged(string value)
    {
        if (_isLoading || string.IsNullOrWhiteSpace(value)) return;
        EmitSettings(_settings with { Display = _settings.Display with { Resolution = value } });
    }

    partial void OnOverlayBlurPxChanged(int value)
    {
        if (_isLoading) return;
        EmitSettings(_settings with { Overlay = _settings.Overlay with { BlurPx = value } });
    }

    partial void OnOverlayOpacityChanged(double value)
    {
        if (_isLoading) return;
        EmitSettings(_settings with { Overlay = _settings.Overlay with { Opacity = value } });
    }

    partial void OnSoundEnabledChanged(bool value)
    {
        if (_isLoading) return;
        _ = _audio.SetEnabledAsync(value);
        EmitSettings(_settings with { SoundEnabled = value });
    }

    partial void OnSfxEnabledChanged(bool value)
    {
        if (_isLoading) return;
        _ = _audio.SetSfxEnabledAsync(value);
        EmitSettings(_settings with { SfxEnabled = value });
    }

    partial void OnMusicEnabledChanged(bool value)
    {
        if (_isLoading) return;
        _ = _audio.SetMusicEnabledAsync(value);
        EmitSettings(_settings with { MusicEnabled = value });
    }

    partial void OnMasterVolumePctChanged(double value)
    {
        if (_isLoading) return;
        var norm = Math.Clamp(value / 100.0, 0, 1);
        _ = _audio.SetMasterVolumeAsync(norm);
        EmitSettings(_settings with { MasterVolume = norm });
    }

    partial void OnSfxVolumePctChanged(double value)
    {
        if (_isLoading) return;
        var norm = Math.Clamp(value / 100.0, 0, 1);
        _ = _audio.SetSfxVolumeAsync(norm);
        EmitSettings(_settings with { SfxVolume = norm });
    }

    partial void OnMusicVolumePctChanged(double value)
    {
        if (_isLoading) return;
        var norm = Math.Clamp(value / 100.0, 0, 1);
        _ = _audio.SetMusicVolumeAsync(norm);
        EmitSettings(_settings with { MusicVolume = norm });
    }

    partial void OnHapticsEnabledChanged(bool value)
    {
        if (_isLoading) return;
        _controller.HapticsEnabled = value;
        EmitSettings(_settings with { HapticsEnabled = value });
    }

    [RelayCommand]
    private void SelectTab(string? tabName)
    {
        if (Enum.TryParse<SettingsTabId>(tabName, out var tab))
        {
            _ = _audio.PlaySfxAsync(SfxKind.Move);
            ActiveTab = tab;
        }
    }

    public void StepCategory(int delta)
    {
        var all = Enum.GetValues<SettingsTabId>();
        var idx = Array.IndexOf(all, ActiveTab);
        var next = (idx + delta + all.Length) % all.Length;
        ActiveTab = all[next];
    }

    [RelayCommand]
    private void SelectTheme(ThemeId themeId)
    {
        _ = _audio.PlaySfxAsync(SfxKind.Confirm);
        SelectedThemeId = themeId;
        _themeService.SetTheme(themeId);
        _ = _audio.SetThemeAsync(themeId);
        EmitSettings(_settings with { ThemeId = themeId });
    }

    [RelayCommand]
    private void SelectBackgroundMode(string? modeStr)
    {
        if (!Enum.TryParse<BackgroundMode>(modeStr, out var mode)) return;
        _ = _audio.PlaySfxAsync(SfxKind.Confirm);
        BackgroundMode = mode;
        EmitSettings(_settings with { BackgroundMode = mode });
    }

    [RelayCommand]
    private void SelectDisplayMode(string? modeStr)
    {
        if (!Enum.TryParse<DisplayMode>(modeStr, out var mode)) return;
        DisplayMode = mode;
        EmitSettings(_settings with { Display = _settings.Display with { DisplayMode = mode } });
    }

    [RelayCommand]
    private void SelectOverlayPosition(string? posStr)
    {
        if (!Enum.TryParse<OverlayPosition>(posStr, out var pos)) return;
        OverlayPosition = pos;
        EmitSettings(_settings with { Overlay = _settings.Overlay with { Position = pos } });
    }

    [RelayCommand]
    private void PickCustomImage() => PickCustomImageRequested?.Invoke(this, EventArgs.Empty);

    [RelayCommand]
    private void PickCustomVideo() => PickCustomVideoRequested?.Invoke(this, EventArgs.Empty);

    [RelayCommand]
    private void PickMenuAudio() => PickMenuAudioRequested?.Invoke(this, EventArgs.Empty);

    [RelayCommand]
    private void ClearMenuAudio()
    {
        MenuAudioName = string.Empty;
        _ = _audio.SetCustomAudioAsync(string.Empty);
        EmitSettings(_settings with { CustomAudioUrl = string.Empty, CustomAudioName = string.Empty });
    }

    [RelayCommand]
    private void PickWelcomeAudio() => PickWelcomeAudioRequested?.Invoke(this, EventArgs.Empty);

    [RelayCommand]
    private void ClearWelcomeAudio()
    {
        WelcomeAudioName = string.Empty;
        _ = _audio.SetWelcomeCustomAudioAsync(string.Empty);
        EmitSettings(_settings with { WelcomeAudioUrl = string.Empty, WelcomeAudioName = string.Empty });
    }

    [RelayCommand]
    private void TestHaptics() => _ = _controller.PulseTestAsync();

    [RelayCommand]
    private void BeginButtonCapture(ControllerActionId actionId)
    {
        MappingBannerMessage = $"Press any controller button to bind \"{ControllerMappingEngine.GetActionMeta(actionId).Label}\"...";
        CapturingActionId = actionId;
        PendingConflict = null;
        _controller.StartButtonCapture(actionId);
        RefreshControllerRows();
    }

    [RelayCommand]
    private void CancelButtonCapture()
    {
        _controller.CancelButtonCapture();
        CapturingActionId = null;
        MappingBannerMessage = string.Empty;
        RefreshControllerRows();
    }

    [RelayCommand]
    private void ResolveConflictSwap()
    {
        if (PendingConflict is null) return;
        var outcome = _controller.ResolveMappingConflict(
            PendingConflict.TargetActionId,
            PendingConflict.PhysicalButtonIndex,
            AssignmentMode.Swap);
        MappingBannerMessage = outcome.BlockedReason ?? $"Swapped {PendingConflict.PhysicalButtonLabel}.";
        PendingConflict = null;
        RefreshControllerRows();
    }

    [RelayCommand]
    private void ResolveConflictReplace()
    {
        if (PendingConflict is null) return;
        var outcome = _controller.ResolveMappingConflict(
            PendingConflict.TargetActionId,
            PendingConflict.PhysicalButtonIndex,
            AssignmentMode.Replace);
        MappingBannerMessage = outcome.BlockedReason ?? $"Replaced binding with {PendingConflict.PhysicalButtonLabel}.";
        PendingConflict = null;
        RefreshControllerRows();
    }

    [RelayCommand]
    private void DismissConflict()
    {
        PendingConflict = null;
        MappingBannerMessage = string.Empty;
    }

    [RelayCommand]
    private void RestoreControllerDefaults()
    {
        _controller.RestoreDefaultMappings(_controller.ActiveProfile.Id);
        MappingBannerMessage = $"Restored defaults for {_controller.ActiveProfile.ShortLabel}.";
        RefreshControllerRows();
    }

    [RelayCommand]
    private void SaveApiKeys()
    {
        if (!string.IsNullOrWhiteSpace(SteamGridApiKeyInput))
        {
            SaveSecretRequested?.Invoke(this, (AppConstants.SecretSteamGridDbKey, SteamGridApiKeyInput.Trim()));
            HasSteamGridKey = true;
            SteamGridApiKeyInput = string.Empty;
        }

        if (!string.IsNullOrWhiteSpace(SteamWebApiKeyInput))
        {
            SaveSecretRequested?.Invoke(this, (AppConstants.SecretSteamWebApiKey, SteamWebApiKeyInput.Trim()));
            HasSteamWebKey = true;
            SteamWebApiKeyInput = string.Empty;
        }

        EmitSettings(_settings with
        {
            HasSteamGridKey = HasSteamGridKey,
            HasSteamWebKey = HasSteamWebKey,
            SteamId64 = SteamId64Input.Trim(),
        });
    }

    [RelayCommand]
    private void CheckForUpdates() => CheckUpdatesRequested?.Invoke(this, EventArgs.Empty);

    [RelayCommand]
    private void DownloadUpdate() => DownloadUpdateRequested?.Invoke(this, EventArgs.Empty);

    [RelayCommand]
    private void InstallUpdate() => InstallUpdateRequested?.Invoke(this, EventArgs.Empty);

    [RelayCommand]
    private void AutoDetectSteam() => AutoDetectSteamRequested?.Invoke(this, EventArgs.Empty);

    [RelayCommand]
    private void SyncSteamNow() => SyncSteamRequested?.Invoke(this, EventArgs.Empty);

    [RelayCommand]
    private void ScanPcGames() => ScanPcGamesRequested?.Invoke(this, EventArgs.Empty);

    [RelayCommand]
    private void OpenControllerGuide() => OpenControllerGuideRequested?.Invoke(this, EventArgs.Empty);

    private void EmitSettings(LauncherSettings next)
    {
        _settings = next;
        SettingsUpdated?.Invoke(this, next);
    }
}
