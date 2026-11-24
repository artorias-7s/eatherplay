using AetherPlay.App.ViewModels;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace AetherPlay.App.Views.Dialogs;

public sealed partial class ControllerGuideDialog : UserControl
{
    private MainLauncherViewModel? _vm;

    public ControllerGuideDialog()
    {
        InitializeComponent();
    }

    public void Bind(MainLauncherViewModel vm) => _vm = vm;
    private void OnCloseClicked(object sender, RoutedEventArgs e) => _vm?.CloseModalsCommand.Execute(null);
}
