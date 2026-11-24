using AetherPlay.App.ViewModels;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace AetherPlay.App.Views.Dialogs;

public sealed partial class GameOptionsDialog : UserControl
{
    private MainLauncherViewModel? _vm;

    public event EventHandler? PickHeroRequested;

    public GameOptionsDialog()
    {
        InitializeComponent();
    }

    public void Bind(MainLauncherViewModel vm)
    {
        _vm = vm;
        _vm.GamesOrSelectionChanged += (_, _) => Sync();
        Sync();
    }

    public void Sync()
    {
        var g = _vm?.SelectedGame;
        if (g is null) return;
        GameTitleText.Text = g.Title;
        GamePathText.Text = string.IsNullOrWhiteSpace(g.ExePath) ? g.LaunchUri ?? g.Directory : g.ExePath;
        PinToggleButton.Content = g.Pinned ? "Unpin from Profile" : "Pin to Profile";
    }

    private void OnSetCoverClicked(object sender, RoutedEventArgs e) => _vm?.PickCustomCoverForSelectedCommand.Execute(null);
    private void OnSetHeroClicked(object sender, RoutedEventArgs e) => PickHeroRequested?.Invoke(this, EventArgs.Empty);
    private void OnTogglePinClicked(object sender, RoutedEventArgs e) => _vm?.ToggleSelectedPinnedCommand.Execute(null);
    private void OnRemoveGameClicked(object sender, RoutedEventArgs e) => _vm?.RemoveSelectedGameCommand.Execute(null);
    private void OnCloseClicked(object sender, RoutedEventArgs e) => _vm?.CloseModalsCommand.Execute(null);
}
