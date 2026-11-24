using System.Collections.ObjectModel;
using AetherPlay.App.Services;
using AetherPlay.Core.Models;
using AetherPlay.Services.Abstractions;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;

namespace AetherPlay.App.ViewModels;

public enum FriendsTabId
{
    Chats,
    Friends,
    Parties,
    AddFriend,
}

public sealed partial class FriendsViewModel : ObservableObject
{
    private readonly IAudioManager _audio;
    private readonly ISupabaseCloudService _cloud;
    private readonly IVoicePartyService _voice;
    private readonly UiDispatcher _dispatcher;
    private UserProfile? _selfProfile;

    [ObservableProperty]
    private FriendsTabId _activeTab = FriendsTabId.Friends;

    [ObservableProperty]
    private FriendRecord? _selectedFriend;

    [ObservableProperty]
    private PartyGroup? _selectedParty;

    [ObservableProperty]
    private string _chatDraftText = string.Empty;

    [ObservableProperty]
    private string _addFriendQuery = string.Empty;

    [ObservableProperty]
    private string _newPartyName = string.Empty;

    [ObservableProperty]
    private string _statusMessage = "Sign in with an Aether Cloud account to sync friends & voice";

    [ObservableProperty]
    private string _voiceBannerText = string.Empty;

    [ObservableProperty]
    private bool _isInVoiceCall;

    [ObservableProperty]
    private bool _isVoiceMuted;

    [ObservableProperty]
    private bool _isVoiceDeafened;

    [ObservableProperty]
    private bool _isSharingScreen;

    public ObservableCollection<FriendRecord> Friends { get; } = [];
    public ObservableCollection<FriendRecord> PendingRequests { get; } = [];
    public ObservableCollection<PartyGroup> Parties { get; } = [];
    public ObservableCollection<ChatMessage> ActiveMessages { get; } = [];

    public bool IsChatsTab => ActiveTab == FriendsTabId.Chats;
    public bool IsFriendsTab => ActiveTab == FriendsTabId.Friends;
    public bool IsPartiesTab => ActiveTab == FriendsTabId.Parties;
    public bool IsAddFriendTab => ActiveTab == FriendsTabId.AddFriend;
    public bool HasActiveChat => SelectedFriend is not null;

    public event EventHandler<UserProfile>? ViewProfileRequested;

    public FriendsViewModel(
        IAudioManager audio,
        ISupabaseCloudService cloud,
        IVoicePartyService voice,
        UiDispatcher dispatcher)
    {
        _audio = audio;
        _cloud = cloud;
        _voice = voice;
        _dispatcher = dispatcher;

        _voice.SnapshotChanged += (_, snap) => _dispatcher.Run(() =>
        {
            IsInVoiceCall = snap.Status is "connecting" or "connected";
            IsVoiceMuted = snap.Muted;
            IsVoiceDeafened = snap.Deafened;
            IsSharingScreen = snap.IsSharingScreen;
            VoiceBannerText = IsInVoiceCall
                ? $"Voice: {snap.RoomLabel} ({snap.Peers.Count} peer(s)) {(snap.IsSharingScreen ? "• Sharing Screen" : string.Empty)}"
                : snap.Error ?? string.Empty;
        });

        _cloud.ProfileRealtimeUpdated += (_, updated) => _dispatcher.Run(() =>
        {
            for (var i = 0; i < Friends.Count; i++)
            {
                if (Friends[i].Profile.Id == updated.Id)
                {
                    Friends[i] = Friends[i] with { Profile = updated };
                    if (SelectedFriend?.Profile.Id == updated.Id) SelectedFriend = Friends[i];
                    break;
                }
            }
        });

        _cloud.DirectMessageReceived += (_, msg) => _dispatcher.Run(() =>
        {
            if (SelectedFriend is not null &&
                (msg.SenderId == SelectedFriend.Profile.Id || msg.RecipientId == SelectedFriend.Profile.Id))
            {
                if (!ActiveMessages.Any(m => m.Id == msg.Id))
                {
                    ActiveMessages.Add(msg);
                }
            }
        });
    }

    partial void OnActiveTabChanged(FriendsTabId value)
    {
        OnPropertyChanged(nameof(IsChatsTab));
        OnPropertyChanged(nameof(IsFriendsTab));
        OnPropertyChanged(nameof(IsPartiesTab));
        OnPropertyChanged(nameof(IsAddFriendTab));
    }

    partial void OnSelectedFriendChanged(FriendRecord? value)
    {
        OnPropertyChanged(nameof(HasActiveChat));
    }

    public async Task RefreshSocialAsync(UserProfile? selfProfile)
    {
        _selfProfile = selfProfile;
        if (selfProfile is null || !selfProfile.IsCloudAccount || !_cloud.IsAuthenticated)
        {
            StatusMessage = "Local profile active — sign in for Cloud Friends & Voice";
            return;
        }

        try
        {
            var records = await _cloud.FetchFriendsAndInvitesAsync(selfProfile.Id);
            var parties = await _cloud.FetchPartyGroupsAsync(selfProfile.Id);

            Friends.Clear();
            PendingRequests.Clear();
            foreach (var rec in records)
            {
                if (rec.RelationStatus == FriendRelationStatus.Accepted) Friends.Add(rec);
                else PendingRequests.Add(rec);
            }

            Parties.Clear();
            foreach (var p in parties) Parties.Add(p);

            StatusMessage = $"{Friends.Count} friend(s) • {PendingRequests.Count} pending • Real-time sync active";
        }
        catch (Exception ex)
        {
            StatusMessage = $"Social sync error: {ex.Message}";
        }
    }

    [RelayCommand]
    private void SelectTab(string? tabName)
    {
        if (Enum.TryParse<FriendsTabId>(tabName, out var tab))
        {
            _ = _audio.PlaySfxAsync(SfxKind.Move);
            ActiveTab = tab;
        }
    }

    public void StepTab(int delta)
    {
        var all = Enum.GetValues<FriendsTabId>();
        var idx = Array.IndexOf(all, ActiveTab);
        ActiveTab = all[(idx + delta + all.Length) % all.Length];
    }

    [RelayCommand]
    private async Task OpenChatAsync(FriendRecord? friend)
    {
        if (friend is null) return;
        await _audio.PlaySfxAsync(SfxKind.Confirm);
        SelectedFriend = friend;
        ActiveTab = FriendsTabId.Chats;
        ActiveMessages.Clear();

        if (_selfProfile is { IsCloudAccount: true } self && _cloud.IsAuthenticated)
        {
            try
            {
                var msgs = await _cloud.FetchEphemeralMessagesAsync(self.Id, friend.Profile.Id);
                foreach (var m in msgs) ActiveMessages.Add(m);
            }
            catch (Exception ex)
            {
                StatusMessage = ex.Message;
            }
        }
    }

    [RelayCommand]
    private async Task SendMessageAsync(UserProfile? selfProfile)
    {
        var body = ChatDraftText.Trim();
        if (string.IsNullOrWhiteSpace(body) || SelectedFriend is null) return;
        var sender = selfProfile ?? _selfProfile;

        if (sender is { IsCloudAccount: true } && _cloud.IsAuthenticated)
        {
            try
            {
                var saved = await _cloud.SendModeratedChatMessageAsync(sender.Id, SelectedFriend.Profile.Id, body);
                ActiveMessages.Add(saved);
                ChatDraftText = string.Empty;
                await _audio.PlaySfxAsync(SfxKind.Confirm);
                return;
            }
            catch (Exception ex)
            {
                StatusMessage = ex.Message;
                return;
            }
        }

        var now = DateTimeOffset.UtcNow;
        ActiveMessages.Add(new ChatMessage
        {
            Id = $"msg-{Guid.NewGuid():N}",
            SenderId = sender?.Id ?? "self",
            RecipientId = SelectedFriend.Profile.Id,
            Body = body,
            MessageType = ChatMessageType.Text,
            CreatedAtIso = now.ToString("O"),
            ExpiresAtIso = now.AddHours(24).ToString("O"),
            IsFromSelf = true,
            SenderDisplayName = sender?.Username ?? "You",
        });

        ChatDraftText = string.Empty;
        await _audio.PlaySfxAsync(SfxKind.Confirm);
    }

    [RelayCommand]
    private void InspectFriendProfile(FriendRecord? friend)
    {
        if (friend is null) return;
        _ = _audio.PlaySfxAsync(SfxKind.Confirm);
        ViewProfileRequested?.Invoke(this, friend.Profile);
    }

    [RelayCommand]
    private async Task CallFriendAsync(FriendRecord? friend)
    {
        if (friend is null || _selfProfile is null) return;
        await _audio.PlaySfxAsync(SfxKind.Confirm);

        var ids = new[] { _selfProfile.Id, friend.Profile.Id }.OrderBy(x => x, StringComparer.Ordinal).ToArray();
        var roomId = $"dm-{ids[0]}-{ids[1]}";
        await _voice.JoinRoomAsync(_selfProfile, roomId, friend.Profile.Username, "direct");
        await _cloud.BroadcastVoiceRingAsync(friend.Profile.Id, _selfProfile, roomId, _selfProfile.Username, "direct");
    }

    [RelayCommand]
    private async Task LeaveVoiceAsync() => await _voice.LeaveRoomAsync();

    [RelayCommand]
    private void ToggleVoiceMute() => _voice.ToggleMute();

    [RelayCommand]
    private void ToggleVoiceDeafen() => _voice.ToggleDeafen();

    [RelayCommand]
    private async Task ToggleScreenShareAsync()
    {
        if (_voice.Snapshot.IsSharingScreen) await _voice.StopScreenShareAsync();
        else await _voice.StartScreenShareAsync();
    }

    [RelayCommand]
    private async Task SendFriendRequestAsync()
    {
        var query = AddFriendQuery.Trim();
        if (string.IsNullOrWhiteSpace(query))
        {
            StatusMessage = "Enter a Gamertag or #TagCode to search.";
            return;
        }

        if (_selfProfile is null || !_selfProfile.IsCloudAccount || !_cloud.IsAuthenticated)
        {
            StatusMessage = "Sign in to an Aether Cloud account first to send friend requests.";
            return;
        }

        try
        {
            var term = query.Split('#')[0].Trim();
            var matches = await _cloud.SearchUsersAsync(term);
            var target = matches.FirstOrDefault(m =>
                m.Id != _selfProfile.Id &&
                (string.Equals($"{m.Username}{m.TagCode}", query, StringComparison.OrdinalIgnoreCase) ||
                 string.Equals(m.Username, term, StringComparison.OrdinalIgnoreCase)));

            if (target is null)
            {
                StatusMessage = $"No player found matching \"{query}\".";
                return;
            }

            await _cloud.SendFriendInviteAsync(_selfProfile.Id, target.Id);
            AddFriendQuery = string.Empty;
            StatusMessage = $"Friend request sent to {target.Username}{target.TagCode}!";
            await RefreshSocialAsync(_selfProfile);
            await _audio.PlaySfxAsync(SfxKind.Confirm);
        }
        catch (Exception ex)
        {
            StatusMessage = ex.Message;
        }
    }

    [RelayCommand]
    private async Task CreatePartyGroupAsync()
    {
        var name = NewPartyName.Trim();
        if (string.IsNullOrWhiteSpace(name)) return;

        if (_selfProfile is { IsCloudAccount: true } self && _cloud.IsAuthenticated)
        {
            try
            {
                var created = await _cloud.CreatePartyGroupAsync(self.Id, name, [self.Id]);
                Parties.Insert(0, created);
                SelectedParty = created;
                NewPartyName = string.Empty;
                await _audio.PlaySfxAsync(SfxKind.Confirm);
                return;
            }
            catch (Exception ex)
            {
                StatusMessage = ex.Message;
                return;
            }
        }

        var party = new PartyGroup
        {
            Id = $"party-{Guid.NewGuid():N}",
            Name = name,
            CreatedAtIso = DateTimeOffset.UtcNow.ToString("O"),
        };
        Parties.Insert(0, party);
        SelectedParty = party;
        NewPartyName = string.Empty;
        await _audio.PlaySfxAsync(SfxKind.Confirm);
    }
}
