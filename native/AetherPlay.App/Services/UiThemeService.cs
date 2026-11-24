using AetherPlay.Core.Models;
using AetherPlay.Core.Themes;
using CommunityToolkit.Mvvm.ComponentModel;

namespace AetherPlay.App.Services;

public sealed partial class UiThemeService : ObservableObject
{
    [ObservableProperty]
    private ThemeId _currentThemeId = ThemeId.AetherWhiteGold;

    public ConsoleThemeDefinition CurrentTheme => ThemeCatalog.Get(CurrentThemeId);

    public event EventHandler<ConsoleThemeDefinition>? ThemeChanged;

    public void SetTheme(ThemeId themeId)
    {
        if (CurrentThemeId == themeId) return;
        CurrentThemeId = themeId;
        OnPropertyChanged(nameof(CurrentTheme));
        ThemeChanged?.Invoke(this, CurrentTheme);
    }
}
