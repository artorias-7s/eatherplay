using System.Collections.ObjectModel;
using AetherPlay.Core.Models;
using AetherPlay.Services.Abstractions;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;

namespace AetherPlay.App.ViewModels;

public enum ProfileTabId
{
    Overview,
    Wishlist,
    Trophies,
}

public sealed partial class ProfileViewModel : ObservableObject
{
    private readonly IAudioManager _audio;
    private readonly ISupabaseCloudService _cloud;

    [ObservableProperty]
    private UserProfile _profile = new()
    {
        Username = "AetherPlayer",
        TagCode = "#00001",
        AccentColor = "#3B82F6",
        ProfileEffect = ProfileEffectId.NeonPulse,
    };

    [ObservableProperty]
    private bool _isOwnProfile = true;

    [ObservableProperty]
    private ProfileTabId _activeTab = ProfileTabId.Overview;

    [ObservableProperty]
    private bool _isEditing;

    [ObservableProperty]
    private bool _isSaving;

    [ObservableProperty]
    private string _editUsername = string.Empty;

    [ObservableProperty]
    private string _editBio = string.Empty;

    [ObservableProperty]
    private string _editDiscordUsername = string.Empty;

    [ObservableProperty]
    private string _editAccentColor = "#3B82F6";

    [ObservableProperty]
    private ProfileEffectId _editEffectId = ProfileEffectId.None;

    [ObservableProperty]
    private string _newWishlistTitle = string.Empty;

    [ObservableProperty]
    private string _statusNotice = string.Empty;

    public IReadOnlyList<ProfileEffectOption> AvailableEffects => ProfileEffectCatalog.Options;
    public IReadOnlyList<string> AccentSwatches { get; } =
    [
        "#3B82F6", "#F5C451", "#F43F5E", "#A78BFA", "#10B981", "#22D3EE", "#FB923C",
    ];

    public ObservableCollection<ExeGame> PinnedGames { get; } = [];
    public ObservableCollection<WishlistItem> Wishlist { get; } = [];
    public ObservableCollection<SteamTrophyReport> TrophyReports { get; } = [];

    public bool IsOverviewTab => ActiveTab == ProfileTabId.Overview;
    public bool IsWishlistTab => ActiveTab == ProfileTabId.Wishlist;
    public bool IsTrophiesTab => ActiveTab == ProfileTabId.Trophies;

    public ProfileEffectId DisplayedEffect => IsEditing ? EditEffectId : Profile.ProfileEffect;
    public string DisplayedAccent => IsEditing ? EditAccentColor : Profile.AccentColor;

    public event EventHandler<UserProfile>? ProfileSaved;
    public event EventHandler? PickAvatarRequested;
    public event EventHandler? PickBannerRequested;

    public ProfileViewModel(IAudioManager audio, ISupabaseCloudService cloud)
    {
        _audio = audio;
        _cloud = cloud;
    }

    partial void OnActiveTabChanged(ProfileTabId value)
    {
        OnPropertyChanged(nameof(IsOverviewTab));
        OnPropertyChanged(nameof(IsWishlistTab));
        OnPropertyChanged(nameof(IsTrophiesTab));
    }

    partial void OnIsEditingChanged(bool value)
    {
        OnPropertyChanged(nameof(DisplayedEffect));
        OnPropertyChanged(nameof(DisplayedAccent));
    }

    partial void OnEditEffectIdChanged(ProfileEffectId value) => OnPropertyChanged(nameof(DisplayedEffect));
    partial void OnEditAccentColorChanged(string value) => OnPropertyChanged(nameof(DisplayedAccent));

    public void Load(
        UserProfile profile,
        bool isOwnProfile,
        IEnumerable<ExeGame> games,
        IEnumerable<WishlistItem> wishlistItems,
        ProfileTabId initialTab = ProfileTabId.Overview,
        IEnumerable<SteamTrophyReport>? trophyReports = null)
    {
        Profile = profile;
        IsOwnProfile = isOwnProfile;
        ActiveTab = initialTab;
        IsEditing = false;
        StatusNotice = string.Empty;

        EditUsername = profile.Username;
        EditBio = profile.Bio;
        EditDiscordUsername = profile.DiscordUsername;
        EditAccentColor = string.IsNullOrWhiteSpace(profile.AccentColor) ? "#3B82F6" : profile.AccentColor;
        EditEffectId = profile.ProfileEffect;

        PinnedGames.Clear();
        foreach (var g in games.Where(g => g.Pinned).Take(6))
        {
            PinnedGames.Add(g);
        }

        if (PinnedGames.Count == 0)
        {
            foreach (var g in games.OrderByDescending(g => g.PlaytimeHours).Take(6))
            {
                PinnedGames.Add(g);
            }
        }

        Wishlist.Clear();
        foreach (var item in wishlistItems)
        {
            Wishlist.Add(item);
        }

        if (trophyReports is not null)
        {
            TrophyReports.Clear();
            foreach (var rep in trophyReports) TrophyReports.Add(rep);
        }

        OnPropertyChanged(nameof(DisplayedEffect));
        OnPropertyChanged(nameof(DisplayedAccent));
    }

    public void StepTab(int delta)
    {
        var all = Enum.GetValues<ProfileTabId>();
        var idx = Array.IndexOf(all, ActiveTab);
        ActiveTab = all[(idx + delta + all.Length) % all.Length];
    }

    [RelayCommand]
    private void SelectTab(string? tabName)
    {
        if (Enum.TryParse<ProfileTabId>(tabName, out var tab))
        {
            _ = _audio.PlaySfxAsync(SfxKind.Move);
            ActiveTab = tab;
        }
    }

    [RelayCommand]
    private void ToggleEdit()
    {
        if (!IsOwnProfile) return;
        _ = _audio.PlaySfxAsync(SfxKind.Confirm);
        if (!IsEditing)
        {
            EditUsername = Profile.Username;
            EditBio = Profile.Bio;
            EditDiscordUsername = Profile.DiscordUsername;
            EditAccentColor = string.IsNullOrWhiteSpace(Profile.AccentColor) ? "#3B82F6" : Profile.AccentColor;
            EditEffectId = Profile.ProfileEffect;
        }

        IsEditing = !IsEditing;
    }

    [RelayCommand]
    private void SelectEffect(ProfileEffectId effectId)
    {
        _ = _audio.PlaySfxAsync(SfxKind.Move);
        EditEffectId = effectId;
    }

    [RelayCommand]
    private void SelectAccentSwatch(string hex)
    {
        _ = _audio.PlaySfxAsync(SfxKind.Move);
        EditAccentColor = hex;
    }

    [RelayCommand]
    private async Task SaveChangesAsync()
    {
        if (IsSaving) return;
        var nextName = EditUsername.Trim();
        if (nextName.Length < 2)
        {
            StatusNotice = "Gamertag must be at least 2 characters.";
            return;
        }

        IsSaving = true;
        try
        {
            var updated = Profile with
            {
                Username = nextName,
                Bio = EditBio.Trim(),
                DiscordUsername = EditDiscordUsername.Trim(),
                AccentColor = EditAccentColor,
                ProfileEffect = EditEffectId,
            };

            if (Profile.IsCloudAccount && _cloud.IsAuthenticated)
            {
                updated = await _cloud.UpdateProfileAsync(
                    Profile.Id,
                    username: nextName,
                    bio: EditBio.Trim(),
                    discordUsername: EditDiscordUsername.Trim(),
                    accentColor: EditAccentColor,
                    profileEffect: EditEffectId);
            }

            Profile = updated;
            IsEditing = false;
            StatusNotice = "Profile saved & synced.";
            await _audio.PlaySfxAsync(SfxKind.Confirm);
            ProfileSaved?.Invoke(this, updated);
        }
        catch (Exception ex)
        {
            StatusNotice = ex.Message;
        }
        finally
        {
            IsSaving = false;
        }
    }

    [RelayCommand]
    private void AddWishlistEntry()
    {
        var title = NewWishlistTitle.Trim();
        if (string.IsNullOrWhiteSpace(title)) return;

        Wishlist.Insert(0, new WishlistItem(
            $"wish-{Guid.NewGuid():N}",
            title,
            string.Empty,
            null,
            "PC",
            DateTimeOffset.UtcNow.ToString("O")));
        NewWishlistTitle = string.Empty;
        _ = _audio.PlaySfxAsync(SfxKind.Confirm);
    }

    [RelayCommand]
    private void PickAvatar() => PickAvatarRequested?.Invoke(this, EventArgs.Empty);

    [RelayCommand]
    private void PickBanner() => PickBannerRequested?.Invoke(this, EventArgs.Empty);
}
