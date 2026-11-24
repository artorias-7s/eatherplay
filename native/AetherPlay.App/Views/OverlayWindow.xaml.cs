using System.ComponentModel;
using AetherPlay.App.ViewModels;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace AetherPlay.App.Views;

public sealed partial class OverlayWindow : Window
{
    private OverlayViewModel? _vm;

    public OverlayWindow()
    {
        InitializeComponent();
        ConfigureWindowChrome();
    }

    public void Bind(OverlayViewModel vm)
    {
        if (_vm is not null) _vm.PropertyChanged -= OnVmPropertyChanged;
        _vm = vm;
        _vm.PropertyChanged += OnVmPropertyChanged;
        Sync();
    }

    private void ConfigureWindowChrome()
    {
        if (AppWindow.Presenter is OverlappedPresenter presenter)
        {
            presenter.IsAlwaysOnTop = true;
            presenter.IsResizable = false;
            presenter.IsMinimizable = false;
            presenter.IsMaximizable = false;
            presenter.SetBorderAndTitleBar(false, false);
        }

        AppWindow.Resize(new Windows.Graphics.SizeInt32(980, 560));
    }

    private void OnVmPropertyChanged(object? sender, PropertyChangedEventArgs e) => Sync();

    private void Sync()
    {
        if (_vm is null) return;
        ActiveGameText.Text = _vm.ActiveGameTitle;
        ClockText.Text = _vm.ClockText;
        ScreenshotStatusText.Text = _vm.ScreenshotStatus;

        FriendsModulePanel.Visibility = _vm.IsFriendsModule ? Visibility.Visible : Visibility.Collapsed;
        ScreenshotModulePanel.Visibility = _vm.IsScreenshotModule ? Visibility.Visible : Visibility.Collapsed;
        NavigatorModulePanel.Visibility = _vm.IsNavigatorModule ? Visibility.Visible : Visibility.Collapsed;
        DownloadsModulePanel.Visibility = _vm.IsDownloadsModule ? Visibility.Visible : Visibility.Collapsed;
        TrophiesModulePanel.Visibility = _vm.IsGameTrophiesModule ? Visibility.Visible : Visibility.Collapsed;
    }

    private void OnModuleClicked(object sender, RoutedEventArgs e)
    {
        if (sender is Button { Tag: string mod }) _vm?.SelectModuleCommand.Execute(mod);
    }

    private void OnToggleMusicClicked(object sender, RoutedEventArgs e) => _vm?.ToggleMusicCommand.Execute(null);
    private void OnCaptureScreenshotClicked(object sender, RoutedEventArgs e) => _vm?.CaptureScreenshotCommand.Execute(null);
    private void OnCloseClicked(object sender, RoutedEventArgs e) => _vm?.CloseCommand.Execute(null);
}
