using System.ComponentModel;
using AetherPlay.App.ViewModels;
using AetherPlay.Core.Models;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;

namespace AetherPlay.App.Views;

public sealed partial class FriendsDrawerView : UserControl
{
    private FriendsViewModel? _vm;
    private Func<UserProfile?>? _selfProfileProvider;

    public event EventHandler? CloseRequested;

    public FriendsDrawerView()
    {
        InitializeComponent();
    }

    public void Bind(FriendsViewModel vm, Func<UserProfile?> selfProfileProvider)
    {
        if (_vm is not null)
        {
            _vm.PropertyChanged -= OnVmPropertyChanged;
        }

        _vm = vm;
        _selfProfileProvider = selfProfileProvider;
        _vm.PropertyChanged += OnVmPropertyChanged;

        FriendsItems.ItemsSource = _vm.Friends;
        PartiesItems.ItemsSource = _vm.Parties;
        MessagesItems.ItemsSource = _vm.ActiveMessages;
        Sync();
    }

    private void OnVmPropertyChanged(object? sender, PropertyChangedEventArgs e) => Sync();

    private void Sync()
    {
        if (_vm is null) return;

        StatusSubtext.Text = _vm.StatusMessage;
        ChatsPanel.Visibility = _vm.IsChatsTab ? Visibility.Visible : Visibility.Collapsed;
        FriendsPanel.Visibility = _vm.IsFriendsTab ? Visibility.Visible : Visibility.Collapsed;
        PartiesPanel.Visibility = _vm.IsPartiesTab ? Visibility.Visible : Visibility.Collapsed;
        AddFriendPanel.Visibility = _vm.IsAddFriendTab ? Visibility.Visible : Visibility.Collapsed;

        EmptyFriendsText.Visibility = _vm.Friends.Count == 0 ? Visibility.Visible : Visibility.Collapsed;

        VoiceCallBanner.Visibility = _vm.IsInVoiceCall || !string.IsNullOrWhiteSpace(_vm.VoiceBannerText)
            ? Visibility.Visible
            : Visibility.Collapsed;
        VoiceBannerTextBlock.Text = _vm.VoiceBannerText;
        VoiceMuteBtn.Content = _vm.IsVoiceMuted ? "Unmute" : "Mute";
        VoiceDeafenBtn.Content = _vm.IsVoiceDeafened ? "Undeafen" : "Deafen";
        VoiceShareBtn.Content = _vm.IsSharingScreen ? "Stop Share" : "Share Screen";

        if (_vm.SelectedFriend is { } selected)
        {
            ActiveChatHeaderText.Text = $"{selected.Profile.Username}{selected.Profile.TagCode}";
            ChatViewProfileBtn.Visibility = Visibility.Visible;
            ChatVoiceBtn.Visibility = Visibility.Visible;
        }
        else
        {
            ActiveChatHeaderText.Text = "Select a friend to open direct chat";
            ChatViewProfileBtn.Visibility = Visibility.Collapsed;
            ChatVoiceBtn.Visibility = Visibility.Collapsed;
        }
    }

    private void OnBackdropTapped(object sender, TappedRoutedEventArgs e) => CloseRequested?.Invoke(this, EventArgs.Empty);
    private void OnCloseClicked(object sender, RoutedEventArgs e) => CloseRequested?.Invoke(this, EventArgs.Empty);

    private void OnTabClicked(object sender, RoutedEventArgs e)
    {
        if (sender is Button { Tag: string tab }) _vm?.SelectTabCommand.Execute(tab);
    }

    private void OnFriendChatClicked(object sender, RoutedEventArgs e)
    {
        if (sender is Button { Tag: FriendRecord friend }) _vm?.OpenChatCommand.Execute(friend);
    }

    private void OnFriendProfileClicked(object sender, RoutedEventArgs e)
    {
        if (sender is Button { Tag: FriendRecord friend }) _vm?.InspectFriendProfileCommand.Execute(friend);
    }

    private void OnChatViewProfileClicked(object sender, RoutedEventArgs e)
    {
        if (_vm?.SelectedFriend is not null) _vm.InspectFriendProfileCommand.Execute(_vm.SelectedFriend);
    }

    private void OnChatCallClicked(object sender, RoutedEventArgs e)
    {
        if (_vm?.SelectedFriend is not null) _vm.CallFriendCommand.Execute(_vm.SelectedFriend);
    }

    private void OnSendChatClicked(object sender, RoutedEventArgs e)
    {
        if (_vm is null) return;
        _vm.ChatDraftText = ChatInputBox.Text;
        _vm.SendMessageCommand.Execute(_selfProfileProvider?.Invoke());
        ChatInputBox.Text = string.Empty;
    }

    private void OnCreatePartyClicked(object sender, RoutedEventArgs e)
    {
        if (_vm is null) return;
        _vm.NewPartyName = PartyNameBox.Text;
        _vm.CreatePartyGroupCommand.Execute(null);
        PartyNameBox.Text = string.Empty;
    }

    private void OnSendFriendRequestClicked(object sender, RoutedEventArgs e)
    {
        if (_vm is null) return;
        _vm.AddFriendQuery = AddFriendBox.Text;
        _vm.SendFriendRequestCommand.Execute(null);
        AddFriendBox.Text = string.Empty;
    }

    private async void OnRefreshFriendsClicked(object sender, RoutedEventArgs e)
    {
        if (_vm is null) return;
        await _vm.RefreshSocialAsync(_selfProfileProvider?.Invoke());
    }

    private void OnVoiceMuteClicked(object sender, RoutedEventArgs e) => _vm?.ToggleVoiceMuteCommand.Execute(null);
    private void OnVoiceDeafenClicked(object sender, RoutedEventArgs e) => _vm?.ToggleVoiceDeafenCommand.Execute(null);
    private void OnVoiceShareClicked(object sender, RoutedEventArgs e) => _vm?.ToggleScreenShareCommand.Execute(null);
    private void OnVoiceLeaveClicked(object sender, RoutedEventArgs e) => _vm?.LeaveVoiceCommand.Execute(null);
}
