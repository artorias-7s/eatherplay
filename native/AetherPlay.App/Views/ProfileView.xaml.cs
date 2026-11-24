using System.ComponentModel;
using AetherPlay.App.Helpers;
using AetherPlay.App.ViewModels;
using AetherPlay.Core.Models;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Imaging;

namespace AetherPlay.App.Views;

public sealed partial class ProfileView : UserControl
{
    private ProfileViewModel? _vm;

    public event EventHandler? CloseRequested;

    public ProfileView()
    {
        InitializeComponent();
    }

    public void Bind(ProfileViewModel vm)
    {
        if (_vm is not null)
        {
            _vm.PropertyChanged -= OnVmPropertyChanged;
        }

        _vm = vm;
        _vm.PropertyChanged += OnVmPropertyChanged;
        SwatchesItems.ItemsSource = _vm.AccentSwatches;
        EffectsItems.ItemsSource = _vm.AvailableEffects;
        OverviewGamesItems.ItemsSource = _vm.PinnedGames;
        WishlistItems.ItemsSource = _vm.Wishlist;
        TrophyReportsItems.ItemsSource = _vm.TrophyReports;
        Sync();
    }

    private void OnVmPropertyChanged(object? sender, PropertyChangedEventArgs e) => Sync();

    private void Sync()
    {
        if (_vm is null) return;
        var p = _vm.Profile;

        EditProfileButton.Visibility = _vm.IsOwnProfile ? Visibility.Visible : Visibility.Collapsed;
        EditorPanel.Visibility = _vm.IsEditing && _vm.IsOwnProfile ? Visibility.Visible : Visibility.Collapsed;
        ChangeAvatarButton.Visibility = _vm.IsEditing && _vm.IsOwnProfile ? Visibility.Visible : Visibility.Collapsed;
        ChangeBannerButton.Visibility = _vm.IsEditing && _vm.IsOwnProfile ? Visibility.Visible : Visibility.Collapsed;

        GamertagText.Text = _vm.IsEditing && !string.IsNullOrWhiteSpace(_vm.EditUsername) ? _vm.EditUsername : p.Username;
        TagCodeText.Text = p.TagCode;
        BioText.Text = string.IsNullOrWhiteSpace(p.Bio) ? "No bio set yet." : p.Bio;
        DiscordHandleText.Text = string.IsNullOrWhiteSpace(p.DiscordUsername) ? string.Empty : $"Discord: {p.DiscordUsername}";

        var effectMeta = ProfileEffectCatalog.Get(_vm.DisplayedEffect);
        ProfileEffectBadgeText.Text = $"Effect: {effectMeta.Label}";
        AvatarEffectFrame.EffectId = _vm.DisplayedEffect;

        var accentBrush = ColorUtils.BrushFromHex(_vm.DisplayedAccent);
        AvatarFallbackCircle.Background = accentBrush;
        AvatarInitialText.Text = p.Initial;
        BannerFallbackBg.Background = ColorUtils.BrushFromHex(_vm.DisplayedAccent, 76);

        if (!string.IsNullOrWhiteSpace(p.AvatarUrl) && Uri.TryCreate(p.AvatarUrl, UriKind.RelativeOrAbsolute, out var avUri))
        {
            AvatarImageEllipse.Fill = new ImageBrush { ImageSource = new BitmapImage(avUri), Stretch = Stretch.UniformToFill };
            AvatarImageEllipse.Visibility = Visibility.Visible;
            AvatarFallbackCircle.Visibility = Visibility.Collapsed;
        }
        else
        {
            AvatarImageEllipse.Visibility = Visibility.Collapsed;
            AvatarFallbackCircle.Visibility = Visibility.Visible;
        }

        if (!string.IsNullOrWhiteSpace(p.BannerUrl) && Uri.TryCreate(p.BannerUrl, UriKind.RelativeOrAbsolute, out var banUri))
        {
            BannerImage.Source = new BitmapImage(banUri);
            BannerImage.Visibility = Visibility.Visible;
        }
        else
        {
            BannerImage.Visibility = Visibility.Collapsed;
        }

        if (_vm.IsEditing)
        {
            if (EditGamertagBox.Text != _vm.EditUsername) EditGamertagBox.Text = _vm.EditUsername;
            if (EditBioBox.Text != _vm.EditBio) EditBioBox.Text = _vm.EditBio;
            if (EditDiscordBox.Text != _vm.EditDiscordUsername) EditDiscordBox.Text = _vm.EditDiscordUsername;
        }

        OverviewGamesItems.Visibility = _vm.IsOverviewTab ? Visibility.Visible : Visibility.Collapsed;
        WishlistPanel.Visibility = _vm.IsWishlistTab ? Visibility.Visible : Visibility.Collapsed;
        TrophiesPanel.Visibility = _vm.IsTrophiesTab ? Visibility.Visible : Visibility.Collapsed;
        TrophiesEmptyText.Visibility = _vm.TrophyReports.Count == 0 ? Visibility.Visible : Visibility.Collapsed;
        ProfileStatusNoticeText.Text = _vm.StatusNotice;
        ProfileStatusNoticeText.Visibility = string.IsNullOrWhiteSpace(_vm.StatusNotice) ? Visibility.Collapsed : Visibility.Visible;
    }

    private void OnCloseClicked(object sender, RoutedEventArgs e) => CloseRequested?.Invoke(this, EventArgs.Empty);
    private void OnToggleEditClicked(object sender, RoutedEventArgs e) => _vm?.ToggleEditCommand.Execute(null);
    private void OnPickAvatarClicked(object sender, RoutedEventArgs e) => _vm?.PickAvatarCommand.Execute(null);
    private void OnPickBannerClicked(object sender, RoutedEventArgs e) => _vm?.PickBannerCommand.Execute(null);

    private void OnTabClicked(object sender, RoutedEventArgs e)
    {
        if (sender is Button { Tag: string tab }) _vm?.SelectTabCommand.Execute(tab);
    }

    private void OnSwatchClicked(object sender, RoutedEventArgs e)
    {
        if (sender is Button { Tag: string hex }) _vm?.SelectAccentSwatchCommand.Execute(hex);
    }

    private void OnEffectCardClicked(object sender, RoutedEventArgs e)
    {
        if (sender is Button { Tag: ProfileEffectId id }) _vm?.SelectEffectCommand.Execute(id);
    }

    private void OnSaveProfileClicked(object sender, RoutedEventArgs e)
    {
        if (_vm is null) return;
        _vm.EditUsername = EditGamertagBox.Text;
        _vm.EditBio = EditBioBox.Text;
        _vm.EditDiscordUsername = EditDiscordBox.Text;
        _vm.SaveChangesCommand.Execute(null);
    }

    private void OnAddWishlistClicked(object sender, RoutedEventArgs e)
    {
        if (_vm is null) return;
        _vm.NewWishlistTitle = WishlistInputBox.Text;
        _vm.AddWishlistEntryCommand.Execute(null);
        WishlistInputBox.Text = string.Empty;
    }
}
