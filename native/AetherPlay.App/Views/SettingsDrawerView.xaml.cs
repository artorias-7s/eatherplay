using System.ComponentModel;
using AetherPlay.App.ViewModels;
using AetherPlay.Core.Models;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Controls.Primitives;
using Microsoft.UI.Xaml.Input;

namespace AetherPlay.App.Views;

public sealed partial class SettingsDrawerView : UserControl
{
    private SettingsViewModel? _vm;
    private bool _syncing;

    public event EventHandler? CloseRequested;

    public SettingsDrawerView()
    {
        InitializeComponent();
    }

    public void Bind(SettingsViewModel vm)
    {
        if (_vm is not null)
        {
            _vm.PropertyChanged -= OnVmPropertyChanged;
        }

        _vm = vm;
        _vm.PropertyChanged += OnVmPropertyChanged;
        ThemesItems.ItemsSource = _vm.Themes;
        ResolutionCombo.ItemsSource = _vm.Resolutions;
        MappingView.Bind(_vm);
        SyncAll();
    }

    private void OnVmPropertyChanged(object? sender, PropertyChangedEventArgs e) => SyncAll();

    private void SyncAll()
    {
        if (_vm is null) return;
        _syncing = true;

        GeneralPanel.Visibility = _vm.IsGeneralTab ? Visibility.Visible : Visibility.Collapsed;
        AppearancePanel.Visibility = _vm.IsAppearanceTab ? Visibility.Visible : Visibility.Collapsed;
        DisplayPanel.Visibility = _vm.IsDisplayTab ? Visibility.Visible : Visibility.Collapsed;
        OverlayPanel.Visibility = _vm.IsOverlayTab ? Visibility.Visible : Visibility.Collapsed;
        AudioPanel.Visibility = _vm.IsAudioTab ? Visibility.Visible : Visibility.Collapsed;
        ControllerPanel.Visibility = _vm.IsControllerTab ? Visibility.Visible : Visibility.Collapsed;
        AccountKeysPanel.Visibility = _vm.IsAccountKeysTab ? Visibility.Visible : Visibility.Collapsed;
        UpdatesPanel.Visibility = _vm.IsUpdatesTab ? Visibility.Visible : Visibility.Collapsed;
        AboutPanel.Visibility = _vm.IsAboutTab ? Visibility.Visible : Visibility.Collapsed;

        ActiveSectionTitle.Text = _vm.ActiveTab switch
        {
            SettingsTabId.Appearance => "Appearance & Themes",
            SettingsTabId.Display => "Display",
            SettingsTabId.Overlay => "Control Center Overlay",
            SettingsTabId.Audio => "Audio & Music",
            SettingsTabId.Controller => "Controller & Mapping",
            SettingsTabId.AccountKeys => "API Keys & Steam",
            SettingsTabId.Updates => "System Update",
            SettingsTabId.About => "About AetherPlay",
            _ => "General",
        };

        AutoStartToggle.IsOn = _vm.AutoStartOnBoot;
        DndToggle.IsOn = _vm.DoNotDisturb;
        VsyncToggle.IsOn = _vm.Vsync;
        HwAccelToggle.IsOn = _vm.HardwareAcceleration;
        ResolutionCombo.SelectedItem = _vm.Resolution;

        OverlayOpacitySlider.Value = Math.Round(_vm.OverlayOpacity * 100);
        OverlayBlurSlider.Value = _vm.OverlayBlurPx;

        MasterSoundToggle.IsOn = _vm.SoundEnabled;
        SfxToggle.IsOn = _vm.SfxEnabled;
        MusicToggle.IsOn = _vm.MusicEnabled;
        MasterVolumeSlider.Value = _vm.MasterVolumePct;
        SfxVolumeSlider.Value = _vm.SfxVolumePct;
        MusicVolumeSlider.Value = _vm.MusicVolumePct;
        MenuAudioFileText.Text = string.IsNullOrWhiteSpace(_vm.MenuAudioName) ? "Ambient Synth Active" : _vm.MenuAudioName;
        WelcomeAudioFileText.Text = string.IsNullOrWhiteSpace(_vm.WelcomeAudioName) ? "Ambient Welcome Synth Active" : _vm.WelcomeAudioName;

        HapticsToggle.IsOn = _vm.HapticsEnabled;
        SteamIdBox.Text = _vm.SteamId64Input;
        VersionText.Text = $"Version {_vm.CurrentVersion}";
        UpdateStatusText.Text = _vm.UpdateStatusLabel;
        UpdateProgressBar.Value = _vm.UpdateProgressPct;
        UpdateProgressBar.Visibility = _vm.IsCheckingUpdates ? Visibility.Visible : Visibility.Collapsed;
        DownloadUpdateBtn.Visibility = _vm.IsUpdateAvailable ? Visibility.Visible : Visibility.Collapsed;
        InstallUpdateBtn.Visibility = _vm.IsUpdateDownloaded ? Visibility.Visible : Visibility.Collapsed;

        _syncing = false;
    }

    private void OnBackdropTapped(object sender, TappedRoutedEventArgs e) => CloseRequested?.Invoke(this, EventArgs.Empty);
    private void OnCloseClicked(object sender, RoutedEventArgs e) => CloseRequested?.Invoke(this, EventArgs.Empty);

    private void OnTabClicked(object sender, RoutedEventArgs e)
    {
        if (sender is Button { Tag: string tab }) _vm?.SelectTabCommand.Execute(tab);
    }

    private void OnThemeCardClicked(object sender, RoutedEventArgs e)
    {
        if (sender is Button { Tag: ThemeId id }) _vm?.SelectThemeCommand.Execute(id);
    }

    private void OnBgModeClicked(object sender, RoutedEventArgs e)
    {
        if (sender is Button { Tag: string mode }) _vm?.SelectBackgroundModeCommand.Execute(mode);
    }

    private void OnDisplayModeClicked(object sender, RoutedEventArgs e)
    {
        if (sender is Button { Tag: string mode }) _vm?.SelectDisplayModeCommand.Execute(mode);
    }

    private void OnOverlayPosClicked(object sender, RoutedEventArgs e)
    {
        if (sender is Button { Tag: string pos }) _vm?.SelectOverlayPositionCommand.Execute(pos);
    }

    private void OnGeneralToggled(object sender, RoutedEventArgs e)
    {
        if (_syncing || _vm is null) return;
        _vm.AutoStartOnBoot = AutoStartToggle.IsOn;
        _vm.DoNotDisturb = DndToggle.IsOn;
    }

    private void OnDisplayToggled(object sender, RoutedEventArgs e)
    {
        if (_syncing || _vm is null) return;
        _vm.Vsync = VsyncToggle.IsOn;
        _vm.HardwareAcceleration = HwAccelToggle.IsOn;
    }

    private void OnResolutionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (_syncing || _vm is null) return;
        if (ResolutionCombo.SelectedItem is string res) _vm.Resolution = res;
    }

    private void OnOverlaySliderChanged(object sender, RangeBaseValueChangedEventArgs e)
    {
        if (_syncing || _vm is null) return;
        _vm.OverlayOpacity = Math.Clamp(OverlayOpacitySlider.Value / 100.0, 0.35, 0.98);
        _vm.OverlayBlurPx = (int)OverlayBlurSlider.Value;
    }

    private void OnAudioToggled(object sender, RoutedEventArgs e)
    {
        if (_syncing || _vm is null) return;
        _vm.SoundEnabled = MasterSoundToggle.IsOn;
        _vm.SfxEnabled = SfxToggle.IsOn;
        _vm.MusicEnabled = MusicToggle.IsOn;
    }

    private void OnAudioSliderChanged(object sender, RangeBaseValueChangedEventArgs e)
    {
        if (_syncing || _vm is null) return;
        _vm.MasterVolumePct = MasterVolumeSlider.Value;
        _vm.SfxVolumePct = SfxVolumeSlider.Value;
        _vm.MusicVolumePct = MusicVolumeSlider.Value;
    }

    private void OnHapticsToggled(object sender, RoutedEventArgs e)
    {
        if (_syncing || _vm is null) return;
        _vm.HapticsEnabled = HapticsToggle.IsOn;
    }

    private void OnPickBgImageClicked(object sender, RoutedEventArgs e) => _vm?.PickCustomImageCommand.Execute(null);
    private void OnPickBgVideoClicked(object sender, RoutedEventArgs e) => _vm?.PickCustomVideoCommand.Execute(null);
    private void OnPickMenuAudioClicked(object sender, RoutedEventArgs e) => _vm?.PickMenuAudioCommand.Execute(null);
    private void OnClearMenuAudioClicked(object sender, RoutedEventArgs e) => _vm?.ClearMenuAudioCommand.Execute(null);
    private void OnPickWelcomeAudioClicked(object sender, RoutedEventArgs e) => _vm?.PickWelcomeAudioCommand.Execute(null);
    private void OnClearWelcomeAudioClicked(object sender, RoutedEventArgs e) => _vm?.ClearWelcomeAudioCommand.Execute(null);
    private void OnTestHapticsClicked(object sender, RoutedEventArgs e) => _vm?.TestHapticsCommand.Execute(null);
    private void OnOpenControllerGuideClicked(object sender, RoutedEventArgs e) => _vm?.OpenControllerGuideCommand.Execute(null);
    private void OnCheckUpdatesClicked(object sender, RoutedEventArgs e) => _vm?.CheckForUpdatesCommand.Execute(null);
    private void OnDownloadUpdateClicked(object sender, RoutedEventArgs e) => _vm?.DownloadUpdateCommand.Execute(null);
    private void OnInstallUpdateClicked(object sender, RoutedEventArgs e) => _vm?.InstallUpdateCommand.Execute(null);
    private void OnAutoDetectSteamClicked(object sender, RoutedEventArgs e) => _vm?.AutoDetectSteamCommand.Execute(null);
    private void OnSyncSteamClicked(object sender, RoutedEventArgs e) => _vm?.SyncSteamNowCommand.Execute(null);
    private void OnScanPcGamesClicked(object sender, RoutedEventArgs e) => _vm?.ScanPcGamesCommand.Execute(null);

    private void OnSaveKeysClicked(object sender, RoutedEventArgs e)
    {
        if (_vm is null) return;
        _vm.SteamId64Input = SteamIdBox.Text;
        _vm.SteamGridApiKeyInput = SteamGridKeyBox.Password;
        _vm.SteamWebApiKeyInput = SteamWebKeyBox.Password;
        _vm.SaveApiKeysCommand.Execute(null);
        SteamGridKeyBox.Password = string.Empty;
        SteamWebKeyBox.Password = string.Empty;
    }
}
