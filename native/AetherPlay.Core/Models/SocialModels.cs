using System.Text.Json.Serialization;

namespace AetherPlay.Core.Models;

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum PresenceStatus
{
    Online,
    InGame,
    Offline,
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum FriendRelationStatus
{
    PendingIncoming,
    PendingOutgoing,
    Accepted,
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum ChatMessageType
{
    Text,
    Gif,
    Screenshot,
}

public sealed record PublicSteamSummary
{
    public string PersonaName { get; init; } = string.Empty;
    public int Bronze { get; init; }
    public int Silver { get; init; }
    public int Gold { get; init; }
    public int Platinum { get; init; }
    public int UnlockedCount { get; init; }
    public int TotalCount { get; init; }
}

public sealed record UserProfile
{
    public string Id { get; init; } = string.Empty;
    public string Username { get; init; } = string.Empty;
    public string TagCode { get; init; } = "#00001";
    public string? Email { get; init; }
    public string AvatarUrl { get; init; } = string.Empty;
    public bool AvatarIsVideo { get; init; }
    public string BannerUrl { get; init; } = string.Empty;
    public string AccentColor { get; init; } = "#3B82F6";
    public ProfileEffectId ProfileEffect { get; init; } = ProfileEffectId.None;
    public string Bio { get; init; } = string.Empty;
    public string DiscordUsername { get; init; } = string.Empty;
    public string SteamId64 { get; init; } = string.Empty;
    public PublicSteamSummary? SteamSummary { get; init; }
    public bool IsDev { get; init; }
    public bool IsAdmin { get; init; }
    public bool IsBanned { get; init; }
    public bool IsCloudAccount { get; init; }
    public PresenceStatus Status { get; init; } = PresenceStatus.Online;
    public string? CurrentGame { get; init; }
    public string TermsAcceptedAt { get; init; } = string.Empty;

    public string Initial => string.IsNullOrWhiteSpace(Username) ? "?" : Username[..1].ToUpperInvariant();
}

public sealed record FriendRecord(
    string FriendshipId,
    UserProfile Profile,
    FriendRelationStatus RelationStatus,
    int UnreadCount = 0);

public sealed record ChatMessage
{
    public string Id { get; init; } = string.Empty;
    public string SenderId { get; init; } = string.Empty;
    public string RecipientId { get; init; } = string.Empty;
    public string Body { get; init; } = string.Empty;
    public ChatMessageType MessageType { get; init; } = ChatMessageType.Text;
    public string? MediaUrl { get; init; }
    public bool IsRetracted { get; init; }
    public string CreatedAtIso { get; init; } = string.Empty;
    public string ExpiresAtIso { get; init; } = string.Empty;
    public bool IsFromSelf { get; init; }
    public string SenderDisplayName { get; init; } = string.Empty;
}

public sealed record PartyGroup
{
    public string Id { get; init; } = string.Empty;
    public string Name { get; init; } = string.Empty;
    public string CreatorId { get; init; } = string.Empty;
    public IReadOnlyList<UserProfile> Members { get; init; } = Array.Empty<UserProfile>();
    public string CreatedAtIso { get; init; } = string.Empty;
}

public sealed record WishlistItem(
    string Id,
    string Title,
    string CoverUrl,
    string? SteamAppId,
    string Source,
    string CreatedAtIso);

public sealed record SteamAchievement(
    string ApiName,
    string Title,
    string Description,
    string IconUrl,
    bool Unlocked,
    long UnlockTime,
    string Tier);

public sealed record SteamTrophyReport(
    string GameName,
    int Bronze,
    int Silver,
    int Gold,
    bool Platinum,
    int CompletionPct,
    IReadOnlyList<SteamAchievement> Achievements);

public sealed record LauncherNotification(
    string Id,
    string Title,
    string Body,
    string Kind,
    long CreatedAtMs);

public sealed record ProfileEffectOption(
    ProfileEffectId Id,
    string Label,
    string Subtitle,
    string PrimaryHex,
    string SecondaryHex,
    string TertiaryHex);

public static class ProfileEffectCatalog
{
    public static IReadOnlyList<ProfileEffectOption> Options { get; } =
    [
        new(ProfileEffectId.None, "Classic", "Clean border", "#475569", "#94A3B8", "#334155"),
        new(ProfileEffectId.NeonPulse, "Neon Pulse", "Cyan & electric blue orbit", "#38BDF8", "#818CF8", "#22D3EE"),
        new(ProfileEffectId.CosmicAurora, "Cosmic Aurora", "Emerald & violet shimmer", "#34D399", "#38BDF8", "#A78BFA"),
        new(ProfileEffectId.CrimsonEmber, "Crimson Ember", "Solar flare & ember aura", "#FB7185", "#F97316", "#FACC15"),
        new(ProfileEffectId.HoloPrism, "Holo Prism", "Iridescent spectrum ring", "#F472B6", "#38BDF8", "#4ADE80"),
        new(ProfileEffectId.CyberGrid, "Cyber Overdrive", "Magenta & volt energy", "#E879F9", "#22D3EE", "#F43F5E"),
        new(ProfileEffectId.GoldenHalo, "Golden Halo", "Champagne & warm gold crest", "#FDE68A", "#F59E0B", "#FEF08A"),
    ];

    public static ProfileEffectOption Get(ProfileEffectId id) =>
        Options.FirstOrDefault(o => o.Id == id) ?? Options[0];
}
