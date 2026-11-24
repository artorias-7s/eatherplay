using AetherPlay.App.ViewModels;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace AetherPlay.App.Views.Dialogs;

public sealed partial class PowerMenuDialog : UserControl
{
    private MainLauncherViewModel? _vm;

    public PowerMenuDialog()
    {
        InitializeComponent();
    }

    public void Bind(MainLauncherViewModel vm) => _vm = vm;
    private void OnSwitchAccountClicked(object sender, RoutedEventArgs e) => _vm?.SwitchAccountCommand.Execute(null);
    private void OnExitAppClicked(object sender, RoutedEventArgs e) => _vm?.ExitApplicationCommand.Execute(null);
    private void OnCancelClicked(object sender, RoutedEventArgs e) => _vm?.CloseModalsCommand.Execute(null);
}
