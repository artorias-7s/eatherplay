using AetherPlay.Core.Models;

namespace AetherPlay.Services.Abstractions;

public interface ISupabaseCloudService : IDisposable
{
    bool IsConfigured { get; }
    bool IsAuthenticated { get; }
    CloudAuthSession? CurrentSession { get; }

    event EventHandler<bool>? ConnectionChanged;
    event EventHandler<UserProfile>? ProfileRealtimeUpdated;
    event EventHandler<ChatMessage>? DirectMessageReceived;
    event EventHandler<VoiceCallInvite>? IncomingVoiceCall;

    Task<UserProfile?> TryRestoreSessionAsync(string? savedRefreshToken, CancellationToken cancellationToken = default);
    Task<UsernameAvailabilityResult> CheckUsernameAvailabilityAsync(string candidateUsername, string? excludeUserId = null, CancellationToken cancellationToken = default);
    Task<CloudSignUpResult> SignUpAsync(string email, string password, string username, string termsAcceptedAtIso, CancellationToken cancellationToken = default);
    Task<(UserProfile Profile, CloudAuthSession Session)> SignInAsync(string identifier, string password, CancellationToken cancellationToken = default);
    Task ResendVerificationEmailAsync(string email, CancellationToken cancellationToken = default);
    Task SignOutAsync(CancellationToken cancellationToken = default);

    Task<UserProfile> UpdateProfileAsync(
        string userId,
        string? username = null,
        string? bio = null,
        string? discordUsername = null,
        string? accentColor = null,
        ProfileEffectId? profileEffect = null,
        string? avatarUrl = null,
        bool? avatarIsVideo = null,
        string? bannerUrl = null,
        string? steamId64 = null,
        PublicSteamSummary? steamSummary = null,
        PresenceStatus? status = null,
        string? currentGame = null,
        CancellationToken cancellationToken = default);

    Task<string> UploadProfileMediaAsync(
        string userId,
        string bucket,
        string localFilePathOrUri,
        bool hintIsVideo = false,
        CancellationToken cancellationToken = default);

    Task<IReadOnlyList<UserProfile>> SearchUsersAsync(string query, CancellationToken cancellationToken = default);
    Task<IReadOnlyList<FriendRecord>> FetchFriendsAndInvitesAsync(string myUserId, CancellationToken cancellationToken = default);
    Task SendFriendInviteAsync(string myUserId, string targetUserId, CancellationToken cancellationToken = default);
    Task RespondFriendInviteAsync(string friendshipId, bool accept, CancellationToken cancellationToken = default);
    Task RemoveFriendAsync(string myUserId, string friendUserId, CancellationToken cancellationToken = default);

    Task<IReadOnlyList<ChatMessage>> FetchEphemeralMessagesAsync(string myUserId, string friendId, CancellationToken cancellationToken = default);
    Task<ChatMessage> SendModeratedChatMessageAsync(string senderId, string recipientId, string body, ChatMessageType messageType = ChatMessageType.Text, string? mediaUrl = null, CancellationToken cancellationToken = default);
    Task<bool> RetractChatMessageAsync(string messageId, CancellationToken cancellationToken = default);

    Task<IReadOnlyList<PartyGroup>> FetchPartyGroupsAsync(string myUserId, CancellationToken cancellationToken = default);
    Task<PartyGroup> CreatePartyGroupAsync(string creatorId, string name, IReadOnlyList<string> memberIds, CancellationToken cancellationToken = default);

    Task SyncWishlistAsync(string userId, IEnumerable<WishlistItem> items, CancellationToken cancellationToken = default);
    Task SyncPinnedGamesAsync(string userId, IEnumerable<ExeGame> games, CancellationToken cancellationToken = default);

    Task StartRealtimeAsync(string myUserId, CancellationToken cancellationToken = default);
    Task StopRealtimeAsync();
    Task BroadcastVoiceRingAsync(string targetUserId, UserProfile fromUser, string roomId, string roomLabel, string mode, CancellationToken cancellationToken = default);
}

public interface IGameScannerService
{
    Task<IReadOnlyList<ExeGame>> ScanInstalledGamesAsync(CancellationToken cancellationToken = default);
    GameSource DetectSourceFromPath(string? exePath);
    Task<DetectedSteamUser> AutoDetectSteamIdAsync(CancellationToken cancellationToken = default);
    void SetStartupRegistration(bool enabled, string appExecutablePath);
}

public interface IArtworkFetcherService
{
    Task<ArtworkSearchResult> FetchGameArtworkAsync(
        string title,
        string? steamAppId,
        string? apiKey,
        string artworkCacheDirectory,
        CancellationToken cancellationToken = default);
}

public interface ISteamService
{
    Task<SteamSyncData> SyncProfileAsync(string apiKey, string steamId64, CancellationToken cancellationToken = default);
    Task<SteamTrophyReport> FetchGameTrophiesAsync(string apiKey, string steamId64, string appId, string fallbackGameName = "", CancellationToken cancellationToken = default);
}

public interface IGitHubUpdaterService
{
    SystemUpdaterState CurrentState { get; }
    event EventHandler<SystemUpdaterState>? StateChanged;

    Task<SystemUpdaterState> CheckForUpdatesAsync(CancellationToken cancellationToken = default);
    Task<SystemUpdaterState> DownloadLatestInstallerAsync(CancellationToken cancellationToken = default);
    bool LaunchDownloadedInstaller();
}

public interface INativeToastService
{
    bool ShowToast(string title, string body, bool silent = true, bool doNotDisturb = false);
}

public interface IScreenCaptureService
{
    Task<ScreenshotResult> CapturePrimaryDisplayAsync(string outputDirectory, CancellationToken cancellationToken = default);
}

public interface IVoicePartyService : IDisposable
{
    VoiceEngineSnapshot Snapshot { get; }
    event EventHandler<VoiceEngineSnapshot>? SnapshotChanged;

    Task JoinRoomAsync(UserProfile selfProfile, string roomId, string roomLabel, string mode = "direct", CancellationToken cancellationToken = default);
    Task LeaveRoomAsync();
    void ToggleMute();
    void ToggleDeafen();
    Task StartScreenShareAsync(string? sourceName = null, CancellationToken cancellationToken = default);
    Task StopScreenShareAsync();
}
