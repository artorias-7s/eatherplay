using System.ComponentModel;
using AetherPlay.App.ViewModels;
using AetherPlay.Core.Models;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace AetherPlay.App.Views.Dialogs;

public sealed partial class AddGameDialog : UserControl
{
    private MainLauncherViewModel? _vm;

    public AddGameDialog()
    {
        InitializeComponent();
    }

    public void Bind(MainLauncherViewModel vm)
    {
        if (_vm is not null) _vm.PropertyChanged -= OnVmChanged;
        _vm = vm;
        _vm.PropertyChanged += OnVmChanged;
        Sync();
    }

    private void OnVmChanged(object? sender, PropertyChangedEventArgs e)
    {
        if (e.PropertyName is nameof(MainLauncherViewModel.AddGameTitleInput) or nameof(MainLauncherViewModel.AddGamePathInput))
        {
            Sync();
        }
    }

    private void Sync()
    {
        if (_vm is null) return;
        if (TitleInputBox.Text != _vm.AddGameTitleInput) TitleInputBox.Text = _vm.AddGameTitleInput;
        if (ExePathInputBox.Text != _vm.AddGamePathInput) ExePathInputBox.Text = _vm.AddGamePathInput;
    }

    private void OnBrowseClicked(object sender, RoutedEventArgs e) => _vm?.BrowseGameExecutableCommand.Execute(null);

    private void OnSourceClicked(object sender, RoutedEventArgs e)
    {
        if (_vm is not null && sender is Button { Tag: string s } && Enum.TryParse<GameSource>(s, out var src))
        {
            _vm.AddGameSource = src;
        }
    }

    private void OnCancelClicked(object sender, RoutedEventArgs e) => _vm?.CloseModalsCommand.Execute(null);

    private void OnConfirmClicked(object sender, RoutedEventArgs e)
    {
        if (_vm is null) return;
        _vm.AddGameTitleInput = TitleInputBox.Text;
        _vm.AddGamePathInput = ExePathInputBox.Text;
        _vm.ConfirmAddGameCommand.Execute(null);
    }
}
