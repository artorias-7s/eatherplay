using AetherPlay.Core.Models;

namespace AetherPlay.Core.Themes;

public enum ThemeVisualStyle
{
    Particles,
    Waves,
    Aurora,
}

public sealed record ConsoleThemeDefinition(
    ThemeId Id,
    string Name,
    string Generation,
    string Subtitle,
    string AccentHex,
    string SecondaryHex,
    string BgBaseHex,
    string PrimaryGlowHex,
    string SecondaryGlowHex,
    string GlassTintHex,
    double GlassOpacity,
    string CaseHeaderHex,
    ThemeVisualStyle VisualStyle,
    IReadOnlyList<double> AmbientChord,
    IReadOnlyList<string>? RetroColors = null);

public static class ThemeCatalog
{
    public static IReadOnlyDictionary<ThemeId, ConsoleThemeDefinition> All { get; } =
        new Dictionary<ThemeId, ConsoleThemeDefinition>
        {
            [ThemeId.AetherWhiteGold] = new(
                ThemeId.AetherWhiteGold,
                "Aether Horizon White & Gold",
                "Horizon",
                "Floating golden light dust & crisp frosted glass",
                "#F5C451",
                "#E2E8F0",
                "#0A0D14",
                "#33F5C451",
                "#24E2E8F0",
                "#121622",
                0.62,
                "#F1F5F9",
                ThemeVisualStyle.Particles,
                [130.81, 196.0, 246.94, 293.66, 329.63]),

            [ThemeId.AetherMidnightBlack] = new(
                ThemeId.AetherMidnightBlack,
                "Aether Midnight Black",
                "Horizon",
                "Deep OLED obsidian & subtle silver-blue rim light",
                "#93C5FD",
                "#64748B",
                "#04060A",
                "#2493C5FD",
                "#28334155",
                "#080B12",
                0.72,
                "#0F172A",
                ThemeVisualStyle.Particles,
                [110.0, 164.81, 220.0, 261.63, 329.63]),

            [ThemeId.AetherFlowBlue] = new(
                ThemeId.AetherFlowBlue,
                "Aether Classic Flow Blue",
                "Classic",
                "Silky flowing Aether blue ribbon waves",
                "#3B82F6",
                "#1D4ED8",
                "#031230",
                "#552563EB",
                "#300EA5E9",
                "#061434",
                0.64,
                "#00439C",
                ThemeVisualStyle.Waves,
                [146.83, 220.0, 261.63, 329.63, 392.0]),

            [ThemeId.AetherRetroGrey] = new(
                ThemeId.AetherRetroGrey,
                "Aether Heritage Retro",
                "Classic",
                "Classic warm grey & four-color emblem accents",
                "#D4D0C8",
                "#00AC9F",
                "#19191B",
                "#28D4D0C8",
                "#2000AC9F",
                "#1E1F23",
                0.68,
                "#52525B",
                ThemeVisualStyle.Waves,
                [130.81, 164.81, 196.0, 246.94, 293.66],
                ["#DF0024", "#F3C300", "#00AC9F", "#2E6DB4"]),

            [ThemeId.AetherCosmicRed] = new(
                ThemeId.AetherCosmicRed,
                "Aether Crimson Red",
                "Horizon",
                "Deep crimson nebula waves & warm ember dust",
                "#F43F5E",
                "#FB7185",
                "#12050A",
                "#42E11D48",
                "#2CBE185D",
                "#180910",
                0.66,
                "#881337",
                ThemeVisualStyle.Waves,
                [116.54, 174.61, 207.65, 261.63, 311.13]),

            [ThemeId.AetherGalacticPurple] = new(
                ThemeId.AetherGalacticPurple,
                "Aether Galactic Purple",
                "Horizon",
                "Vibrant violet-indigo ambient aurora",
                "#A78BFA",
                "#6366F1",
                "#0A0716",
                "#458B5CF6",
                "#354F46E5",
                "#0F0B1F",
                0.66,
                "#4C1D95",
                ThemeVisualStyle.Aurora,
                [123.47, 185.0, 246.94, 293.66, 369.99]),
        };

    public static ConsoleThemeDefinition Get(ThemeId id) =>
        All.TryGetValue(id, out var theme) ? theme : All[ThemeId.AetherWhiteGold];

    public static IReadOnlyList<ConsoleThemeDefinition> OrderedList { get; } =
    [
        All[ThemeId.AetherWhiteGold],
        All[ThemeId.AetherMidnightBlack],
        All[ThemeId.AetherFlowBlue],
        All[ThemeId.AetherRetroGrey],
        All[ThemeId.AetherCosmicRed],
        All[ThemeId.AetherGalacticPurple],
    ];
}
