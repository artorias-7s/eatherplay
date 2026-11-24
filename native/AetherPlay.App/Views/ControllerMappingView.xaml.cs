using System.ComponentModel;
using AetherPlay.App.ViewModels;
using AetherPlay.Core.Models;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace AetherPlay.App.Views;

public sealed partial class ControllerMappingView : UserControl
{
    private SettingsViewModel? _vm;

    public ControllerMappingView()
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
        BindingsItems.ItemsSource = _vm.ControllerBindings;
        Sync();
    }

    private void OnVmPropertyChanged(object? sender, PropertyChangedEventArgs e) => Sync();

    private void Sync()
    {
        if (_vm is null) return;

        StatusTitleText.Text = _vm.ControllerStatusTitle;
        ProfileBadgeText.Text = _vm.ControllerProfileBadge;
        LivePressedText.Text = _vm.LivePressedButtonsText;

        var hasBanner = !string.IsNullOrWhiteSpace(_vm.MappingBannerMessage) || _vm.CapturingActionId is not null;
        BannerCard.Visibility = hasBanner ? Visibility.Visible : Visibility.Collapsed;
        BannerMessageText.Text = _vm.MappingBannerMessage;
        CancelCaptureButton.Visibility = _vm.CapturingActionId is not null ? Visibility.Visible : Visibility.Collapsed;

        if (_vm.PendingConflict is { } conflict)
        {
            ConflictCard.Visibility = Visibility.Visible;
            ConflictBodyText.Text =
                $"{conflict.PhysicalButtonLabel} is already assigned to \"{conflict.ConflictingAction.Label}\". " +
                (conflict.CanReplaceWithoutSwap
                    ? "Swap both bindings or unassign the previous shortcut?"
                    : $"\"{conflict.ConflictingAction.Label}\" is essential, so only Swap Bindings is allowed.");
            ReplaceButton.Visibility = conflict.CanReplaceWithoutSwap ? Visibility.Visible : Visibility.Collapsed;
        }
        else
        {
            ConflictCard.Visibility = Visibility.Collapsed;
        }
    }

    private void OnRemapRowClicked(object sender, RoutedEventArgs e)
    {
        if (sender is Button { Tag: ControllerActionId actionId })
        {
            _vm?.BeginButtonCaptureCommand.Execute(actionId);
        }
    }

    private void OnCancelCaptureClicked(object sender, RoutedEventArgs e) => _vm?.CancelButtonCaptureCommand.Execute(null);
    private void OnSwapClicked(object sender, RoutedEventArgs e) => _vm?.ResolveConflictSwapCommand.Execute(null);
    private void OnReplaceClicked(object sender, RoutedEventArgs e) => _vm?.ResolveConflictReplaceCommand.Execute(null);
    private void OnDismissConflictClicked(object sender, RoutedEventArgs e) => _vm?.DismissConflictCommand.Execute(null);
    private void OnRestoreDefaultsClicked(object sender, RoutedEventArgs e) => _vm?.RestoreControllerDefaultsCommand.Execute(null);
}
