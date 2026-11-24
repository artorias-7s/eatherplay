using System.Net;
using System.Net.Http.Headers;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using AetherPlay.Core.Models;
using AetherPlay.Core.Moderation;
using AetherPlay.Infrastructure.Configuration;
using AetherPlay.Services.Abstractions;
using Microsoft.Extensions.Logging;

namespace AetherPlay.Infrastructure.Services;

public sealed class SupabaseCloudService : ISupabaseCloudService
{
    private readonly HttpClient _http;
    private readonly ILogger<SupabaseCloudService> _logger;
    private readonly string _supabaseUrl;
    private readonly string _anonKey;

    private ClientWebSocket? _ws;
    private CancellationTokenSource? _wsCts;
    private int _wsRefCounter;

    public bool IsConfigured =>
        !string.IsNullOrWhiteSpace(_supabaseUrl) &&
        !string.IsNullOrWhiteSpace(_anonKey) &&
        _supabaseUrl.StartsWith("https://", StringComparison.OrdinalIgnoreCase);

    public CloudAuthSession? CurrentSession { get; private set; }
    public bool IsAuthenticated => CurrentSession is not null && !string.IsNullOrWhiteSpace(CurrentSession.AccessToken);

    public event EventHandler<bool>? ConnectionChanged;
    public event EventHandler<UserProfile>? ProfileRealtimeUpdated;
    public event EventHandler<ChatMessage>? DirectMessageReceived;
    public event EventHandler<VoiceCallInvite>? IncomingVoiceCall;

    public SupabaseCloudService(
        HttpClient http,
        AetherPlayOptions options,
        ILogger<SupabaseCloudService> logger)
    {
        _http = http;
        _logger = logger;
        _supabaseUrl = (options.SupabaseUrl ?? string.Empty).Trim().TrimEnd('/');
        _anonKey = (options.SupabaseAnonKey ?? string.Empty).Trim();
    }

    public async Task<UserProfile?> TryRestoreSessionAsync(
        string? savedRefreshToken,
        CancellationToken cancellationToken = default)
    {
        if (!IsConfigured || string.IsNullOrWhiteSpace(savedRefreshToken))
        {
            ConnectionChanged?.Invoke(this, false);
            return null;
        }

        try
        {
            var body = new JsonObject { ["refresh_token"] = savedRefreshToken };
            var doc = await SendJsonAsync(
                HttpMethod.Post,
                "/auth/v1/token?grant_type=refresh_token",
                body,
                useSessionToken: false,
                cancellationToken: cancellationToken);

            var session = ParseAuthSession(doc.RootElement);
            if (session is null)
            {
                ConnectionChanged?.Invoke(this, false);
                return null;
            }

            CurrentSession = session;
            var profile = await FetchProfileByIdAsync(session.UserId, session.Email, cancellationToken);
            if (profile is null || profile.IsBanned)
            {
                CurrentSession = null;
                ConnectionChanged?.Invoke(this, false);
                return null;
            }

            profile = await UpdateProfileAsync(
                profile.Id,
                status: PresenceStatus.Online,
                cancellationToken: cancellationToken);

            ConnectionChanged?.Invoke(this, true);
            await StartRealtimeAsync(profile.Id, cancellationToken);
            return profile;
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Unable to restore Supabase session");
            ConnectionChanged?.Invoke(this, false);
            return null;
        }
    }

    public async Task<UsernameAvailabilityResult> CheckUsernameAvailabilityAsync(
        string candidateUsername,
        string? excludeUserId = null,
        CancellationToken cancellationToken = default)
    {
        var clean = (candidateUsername ?? string.Empty).Trim();
        if (clean.Length is < 2 or > 24)
        {
            return new UsernameAvailabilityResult(false, "Gamertag must be between 2 and 24 characters.");
        }

        var safety = SafetyModerationEngine.EvaluateTextSafety(clean);
        if (!safety.Allowed)
        {
            return new UsernameAvailabilityResult(false, safety.Reason);
        }

        if (!IsConfigured)
        {
            return new UsernameAvailabilityResult(true);
        }

        var filter = $"username=ilike.{Uri.EscapeDataString(clean)}";
        if (!string.IsNullOrWhiteSpace(excludeUserId))
        {
            filter += $"&id=neq.{Uri.EscapeDataString(excludeUserId)}";
        }

        var doc = await SendJsonAsync(
            HttpMethod.Get,
            $"/rest/v1/profiles?select=id&{filter}&limit=1",
            null,
            useSessionToken: true,
            cancellationToken: cancellationToken);

        if (doc.RootElement.ValueKind == JsonValueKind.Array && doc.RootElement.GetArrayLength() > 0)
        {
            return new UsernameAvailabilityResult(false, "That Gamertag is already taken — choose another.");
        }

        return new UsernameAvailabilityResult(true);
    }

    public async Task<CloudSignUpResult> SignUpAsync(
        string email,
        string password,
        string username,
        string termsAcceptedAtIso,
        CancellationToken cancellationToken = default)
    {
        if (!IsConfigured)
        {
            throw new InvalidOperationException("Supabase URL/Anon key not configured in appsettings.json.");
        }

        var emailCheck = SafetyModerationEngine.ValidateRealEmail(email);
        if (!emailCheck.Valid) throw new InvalidOperationException(emailCheck.Reason);

        var avail = await CheckUsernameAvailabilityAsync(username, cancellationToken: cancellationToken);
        if (!avail.Available) throw new InvalidOperationException(avail.Reason);

        var safety = SafetyModerationEngine.EvaluateTextSafety(username.Trim());
        var cleanUsername = safety.SanitizedText.Trim();

        var payload = new JsonObject
        {
            ["email"] = emailCheck.Normalized,
            ["password"] = password,
            ["data"] = new JsonObject
            {
                ["username"] = cleanUsername,
                ["terms_accepted_at"] = termsAcceptedAtIso,
            },
        };

        var doc = await SendJsonAsync(
            HttpMethod.Post,
            "/auth/v1/signup",
            payload,
            useSessionToken: false,
            cancellationToken: cancellationToken);

        var root = doc.RootElement;
        var session = ParseAuthSession(root);
        if (session is null)
        {
            return new CloudSignUpResult(true, emailCheck.Normalized, cleanUsername);
        }

        CurrentSession = session;
        var profile = await FetchProfileByIdAsync(session.UserId, emailCheck.Normalized, cancellationToken)
            ?? new UserProfile
            {
                Id = session.UserId,
                Username = cleanUsername,
                Email = emailCheck.Normalized,
                IsCloudAccount = true,
            };

        ConnectionChanged?.Invoke(this, true);
        await StartRealtimeAsync(profile.Id, cancellationToken);
        return new CloudSignUpResult(false, emailCheck.Normalized, profile.Username, profile, session);
    }

    public async Task<(UserProfile Profile, CloudAuthSession Session)> SignInAsync(
        string identifier,
        string password,
        CancellationToken cancellationToken = default)
    {
        if (!IsConfigured)
        {
            throw new InvalidOperationException("Supabase is not configured in appsettings.json.");
        }

        var cleanId = (identifier ?? string.Empty).Trim();
        var email = cleanId;
        if (!cleanId.Contains('@', StringComparison.Ordinal))
        {
            var tagFilter = cleanId.Split('#')[0].Trim();
            var rpcDoc = await SendJsonAsync(
                HttpMethod.Post,
                "/rest/v1/rpc/resolve_login_email",
                new JsonObject { ["identifier"] = tagFilter },
                useSessionToken: false,
                cancellationToken: cancellationToken);

            if (rpcDoc.RootElement.ValueKind == JsonValueKind.String &&
                !string.IsNullOrWhiteSpace(rpcDoc.RootElement.GetString()))
            {
                email = rpcDoc.RootElement.GetString()!;
            }
            else
            {
                throw new InvalidOperationException("Sign in with your account email address or verified Gamertag.");
            }
        }

        var payload = new JsonObject
        {
            ["email"] = email,
            ["password"] = password,
        };

        var doc = await SendJsonAsync(
            HttpMethod.Post,
            "/auth/v1/token?grant_type=password",
            payload,
            useSessionToken: false,
            cancellationToken: cancellationToken);

        var session = ParseAuthSession(doc.RootElement)
            ?? throw new InvalidOperationException("Authentication succeeded without a valid session token.");
        CurrentSession = session;

        var profile = await FetchProfileByIdAsync(session.UserId, session.Email, cancellationToken)
            ?? throw new InvalidOperationException("User profile row not found.");
        if (profile.IsBanned)
        {
            CurrentSession = null;
            throw new InvalidOperationException("This account has been suspended.");
        }

        profile = await UpdateProfileAsync(
            profile.Id,
            status: PresenceStatus.Online,
            cancellationToken: cancellationToken);

        ConnectionChanged?.Invoke(this, true);
        await StartRealtimeAsync(profile.Id, cancellationToken);
        return (profile, session);
    }

    public async Task ResendVerificationEmailAsync(string email, CancellationToken cancellationToken = default)
    {
        if (!IsConfigured) throw new InvalidOperationException("Supabase is not configured.");
        var check = SafetyModerationEngine.ValidateRealEmail(email);
        if (!check.Valid) throw new InvalidOperationException(check.Reason);

        await SendJsonAsync(
            HttpMethod.Post,
            "/auth/v1/resend",
            new JsonObject { ["type"] = "signup", ["email"] = check.Normalized },
            useSessionToken: false,
            cancellationToken: cancellationToken);
    }

    public async Task SignOutAsync(CancellationToken cancellationToken = default)
    {
        if (IsConfigured && IsAuthenticated)
        {
            try
            {
                if (!string.IsNullOrWhiteSpace(CurrentSession?.UserId))
                {
                    await UpdateProfileAsync(
                        CurrentSession.UserId,
                        status: PresenceStatus.Offline,
                        currentGame: string.Empty,
                        cancellationToken: cancellationToken);
                }

                await SendJsonAsync(HttpMethod.Post, "/auth/v1/logout", null, useSessionToken: true, cancellationToken: cancellationToken);
            }
            catch
            {
                // Best effort sign-out
            }
        }

        CurrentSession = null;
        await StopRealtimeAsync();
        ConnectionChanged?.Invoke(this, false);
    }

    public async Task<UserProfile> UpdateProfileAsync(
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
        CancellationToken cancellationToken = default)
    {
        if (!IsConfigured) throw new InvalidOperationException("Supabase is not configured.");

        var patch = new JsonObject
        {
            ["last_seen_at"] = DateTimeOffset.UtcNow.ToString("O"),
        };

        if (username is not null)
        {
            var avail = await CheckUsernameAvailabilityAsync(username, userId, cancellationToken);
            if (!avail.Available) throw new InvalidOperationException(avail.Reason);
            patch["username"] = username.Trim();
        }

        if (bio is not null)
        {
            var check = SafetyModerationEngine.EvaluateTextSafety(bio);
            if (!check.Allowed) throw new InvalidOperationException(check.Reason);
            patch["bio"] = check.SanitizedText;
        }

        if (discordUsername is not null) patch["discord_username"] = discordUsername.Trim();
        if (accentColor is not null) patch["accent_color"] = accentColor.Trim();
        if (profileEffect is not null) patch["profile_effect"] = ToSnakeEffectId(profileEffect.Value);
        if (avatarUrl is not null) patch["avatar_url"] = avatarUrl;
        if (avatarIsVideo is not null) patch["avatar_is_video"] = avatarIsVideo.Value;
        if (bannerUrl is not null) patch["banner_url"] = bannerUrl;
        if (steamId64 is not null) patch["steam_id64"] = steamId64;
        if (steamSummary is not null)
        {
            patch["steam_persona"] = steamSummary.PersonaName;
            patch["steam_trophy_bronze"] = steamSummary.Bronze;
            patch["steam_trophy_silver"] = steamSummary.Silver;
            patch["steam_trophy_gold"] = steamSummary.Gold;
            patch["steam_trophy_platinum"] = steamSummary.Platinum;
            patch["steam_unlocked_count"] = steamSummary.UnlockedCount;
            patch["steam_total_count"] = steamSummary.TotalCount;
        }

        if (status is not null)
        {
            patch["status"] = status.Value switch
            {
                PresenceStatus.InGame => "in_game",
                PresenceStatus.Offline => "offline",
                _ => "online",
            };
        }

        if (currentGame is not null)
        {
            patch["current_game"] = string.IsNullOrWhiteSpace(currentGame) ? null : currentGame;
        }

        try
        {
            var doc = await SendJsonAsync(
                HttpMethod.Patch,
                $"/rest/v1/profiles?id=eq.{Uri.EscapeDataString(userId)}&select=*",
                patch,
                useSessionToken: true,
                preferRepresentation: true,
                cancellationToken: cancellationToken);

            var row = doc.RootElement.ValueKind == JsonValueKind.Array && doc.RootElement.GetArrayLength() > 0
                ? doc.RootElement[0]
                : doc.RootElement;
            return MapProfile(row);
        }
        catch (InvalidOperationException ex) when (patch.ContainsKey("profile_effect") && ex.Message.Contains("profile_effect", StringComparison.OrdinalIgnoreCase))
        {
            patch.Remove("profile_effect");
            var doc = await SendJsonAsync(
                HttpMethod.Patch,
                $"/rest/v1/profiles?id=eq.{Uri.EscapeDataString(userId)}&select=*",
                patch,
                useSessionToken: true,
                preferRepresentation: true,
                cancellationToken: cancellationToken);

            var row = doc.RootElement.ValueKind == JsonValueKind.Array && doc.RootElement.GetArrayLength() > 0
                ? doc.RootElement[0]
                : doc.RootElement;
            var mapped = MapProfile(row);
            return profileEffect is not null ? mapped with { ProfileEffect = profileEffect.Value } : mapped;
        }
    }

    public async Task<string> UploadProfileMediaAsync(
        string userId,
        string bucket,
        string localFilePathOrUri,
        bool hintIsVideo = false,
        CancellationToken cancellationToken = default)
    {
        if (!IsConfigured) throw new InvalidOperationException("Supabase is not configured.");
        if (!IsAuthenticated) throw new InvalidOperationException("Sign in to your Aether Account to upload cloud avatars or banners.");
        if (localFilePathOrUri.StartsWith("https://", StringComparison.OrdinalIgnoreCase)) return localFilePathOrUri;

        var filePath = localFilePathOrUri.StartsWith("file://", StringComparison.OrdinalIgnoreCase) &&
                       Uri.TryCreate(localFilePathOrUri, UriKind.Absolute, out var parsed)
            ? parsed.LocalPath
            : localFilePathOrUri;

        if (!File.Exists(filePath))
        {
            throw new FileNotFoundException("Selected media file could not be read from disk.", filePath);
        }

        var bytes = await File.ReadAllBytesAsync(filePath, cancellationToken);
        const int maxBytes = 15 * 1024 * 1024;
        if (bytes.Length == 0 || bytes.Length > maxBytes)
        {
            throw new InvalidOperationException("Selected media must be non-empty and under 15 MB.");
        }

        var ext = Path.GetExtension(filePath).ToLowerInvariant();
        var (mime, cleanExt) = ext switch
        {
            ".mp4" => ("video/mp4", "mp4"),
            ".webm" => ("video/webm", "webm"),
            ".gif" => ("image/gif", "gif"),
            ".webp" => ("image/webp", "webp"),
            ".jpg" or ".jpeg" => ("image/jpeg", "jpg"),
            _ when hintIsVideo => ("video/mp4", "mp4"),
            _ => ("image/png", "png"),
        };

        var ts = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        var objectPath = $"{userId}/{bucket}-{ts}.{cleanExt}";
        var endpoint = $"{_supabaseUrl}/storage/v1/object/{bucket}/{objectPath}";

        using var req = new HttpRequestMessage(HttpMethod.Post, endpoint);
        req.Headers.Add("apikey", _anonKey);
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", CurrentSession!.AccessToken);
        req.Headers.Add("x-upsert", "true");
        req.Content = new ByteArrayContent(bytes);
        req.Content.Headers.ContentType = new MediaTypeHeaderValue(mime);

        using var res = await _http.SendAsync(req, cancellationToken);
        if (!res.IsSuccessStatusCode)
        {
            var errBody = await res.Content.ReadAsStringAsync(cancellationToken);
            throw new InvalidOperationException($"Cloud {bucket} upload failed ({(int)res.StatusCode}): {errBody}");
        }

        return $"{_supabaseUrl}/storage/v1/object/public/{bucket}/{objectPath}?v={ts}";
    }

    public async Task<IReadOnlyList<UserProfile>> SearchUsersAsync(string query, CancellationToken cancellationToken = default)
    {
        if (!IsConfigured) return [];
        var safety = SafetyModerationEngine.EvaluateTextSafety(query);
        if (!safety.Allowed) throw new InvalidOperationException(safety.Reason);

        var term = (query ?? string.Empty).Trim();
        if (string.IsNullOrEmpty(term)) return [];

        var orExpr = Uri.EscapeDataString($"(username.ilike.*{term}*,tag_code.ilike.*{term}*)");
        var doc = await SendJsonAsync(
            HttpMethod.Get,
            $"/rest/v1/profiles?select=*&is_dev=eq.false&is_banned=eq.false&or={orExpr}&limit=20",
            null,
            useSessionToken: true,
            cancellationToken: cancellationToken);

        return MapProfileList(doc.RootElement);
    }

    public async Task<IReadOnlyList<FriendRecord>> FetchFriendsAndInvitesAsync(string myUserId, CancellationToken cancellationToken = default)
    {
        if (!IsConfigured || string.IsNullOrWhiteSpace(myUserId)) return [];

        var orExpr = Uri.EscapeDataString($"(requester_id.eq.{myUserId},addressee_id.eq.{myUserId})");
        var doc = await SendJsonAsync(
            HttpMethod.Get,
            $"/rest/v1/friendships?select=*&or={orExpr}",
            null,
            useSessionToken: true,
            cancellationToken: cancellationToken);

        if (doc.RootElement.ValueKind != JsonValueKind.Array) return [];

        var rows = new List<(string Id, string RequesterId, string AddresseeId, string Status)>();
        var otherIds = new HashSet<string>(StringComparer.Ordinal);
        foreach (var el in doc.RootElement.EnumerateArray())
        {
            var status = GetString(el, "status");
            if (status == "declined") continue;
            var reqId = GetString(el, "requester_id");
            var addrId = GetString(el, "addressee_id");
            var other = reqId == myUserId ? addrId : reqId;
            if (!string.IsNullOrEmpty(other)) otherIds.Add(other);
            rows.Add((GetString(el, "id"), reqId, addrId, status));
        }

        if (otherIds.Count == 0) return [];
        var inClause = Uri.EscapeDataString($"({string.Join(",", otherIds)})");
        var profDoc = await SendJsonAsync(
            HttpMethod.Get,
            $"/rest/v1/profiles?select=*&id=in.{inClause}",
            null,
            useSessionToken: true,
            cancellationToken: cancellationToken);

        var profMap = MapProfileList(profDoc.RootElement).ToDictionary(p => p.Id, StringComparer.Ordinal);
        var result = new List<FriendRecord>();
        foreach (var row in rows)
        {
            var other = row.RequesterId == myUserId ? row.AddresseeId : row.RequesterId;
            if (!profMap.TryGetValue(other, out var profile)) continue;

            var rel = row.Status == "accepted"
                ? FriendRelationStatus.Accepted
                : row.RequesterId == myUserId
                    ? FriendRelationStatus.PendingOutgoing
                    : FriendRelationStatus.PendingIncoming;
            result.Add(new FriendRecord(row.Id, profile, rel));
        }

        return result;
    }

    public async Task SendFriendInviteAsync(string myUserId, string targetUserId, CancellationToken cancellationToken = default)
    {
        if (!IsConfigured) throw new InvalidOperationException("Supabase is not configured.");
        await SendJsonAsync(
            HttpMethod.Post,
            "/rest/v1/friendships",
            new JsonObject
            {
                ["requester_id"] = myUserId,
                ["addressee_id"] = targetUserId,
                ["status"] = "pending",
            },
            useSessionToken: true,
            cancellationToken: cancellationToken);
    }

    public async Task RespondFriendInviteAsync(string friendshipId, bool accept, CancellationToken cancellationToken = default)
    {
        if (!IsConfigured) return;
        if (accept)
        {
            await SendJsonAsync(
                HttpMethod.Patch,
                $"/rest/v1/friendships?id=eq.{Uri.EscapeDataString(friendshipId)}",
                new JsonObject
                {
                    ["status"] = "accepted",
                    ["updated_at"] = DateTimeOffset.UtcNow.ToString("O"),
                },
                useSessionToken: true,
                cancellationToken: cancellationToken);
        }
        else
        {
            await SendJsonAsync(
                HttpMethod.Delete,
                $"/rest/v1/friendships?id=eq.{Uri.EscapeDataString(friendshipId)}",
                null,
                useSessionToken: true,
                cancellationToken: cancellationToken);
        }
    }

    public async Task RemoveFriendAsync(string myUserId, string friendUserId, CancellationToken cancellationToken = default)
    {
        if (!IsConfigured) return;
        var orExpr = Uri.EscapeDataString(
            $"(and(requester_id.eq.{myUserId},addressee_id.eq.{friendUserId}),and(requester_id.eq.{friendUserId},addressee_id.eq.{myUserId}))");
        await SendJsonAsync(
            HttpMethod.Delete,
            $"/rest/v1/friendships?or={orExpr}",
            null,
            useSessionToken: true,
            cancellationToken: cancellationToken);
    }

    public async Task<IReadOnlyList<ChatMessage>> FetchEphemeralMessagesAsync(string myUserId, string friendId, CancellationToken cancellationToken = default)
    {
        if (!IsConfigured) return [];
        var nowIso = Uri.EscapeDataString(DateTimeOffset.UtcNow.ToString("O"));
        var orExpr = Uri.EscapeDataString(
            $"(and(sender_id.eq.{myUserId},recipient_id.eq.{friendId}),and(sender_id.eq.{friendId},recipient_id.eq.{myUserId}))");

        var doc = await SendJsonAsync(
            HttpMethod.Get,
            $"/rest/v1/chat_messages?select=*&expires_at=gt.{nowIso}&or={orExpr}&order=created_at.asc",
            null,
            useSessionToken: true,
            cancellationToken: cancellationToken);

        var list = new List<ChatMessage>();
        if (doc.RootElement.ValueKind != JsonValueKind.Array) return list;
        foreach (var el in doc.RootElement.EnumerateArray())
        {
            var senderId = GetString(el, "sender_id");
            list.Add(MapChatMessage(el, senderId == myUserId));
        }

        return list;
    }

    public async Task<ChatMessage> SendModeratedChatMessageAsync(
        string senderId,
        string recipientId,
        string body,
        ChatMessageType messageType = ChatMessageType.Text,
        string? mediaUrl = null,
        CancellationToken cancellationToken = default)
    {
        if (!IsConfigured) throw new InvalidOperationException("Supabase is not configured.");
        var safety = SafetyModerationEngine.EvaluateTextSafety(body);
        if (!safety.Allowed) throw new InvalidOperationException(safety.Reason);

        if (messageType == ChatMessageType.Gif && !SafetyModerationEngine.IsAllowedSafeGifUrl(mediaUrl))
        {
            throw new InvalidOperationException("Only G/PG-rated GIPHY or Tenor GIFs are allowed.");
        }

        var doc = await SendJsonAsync(
            HttpMethod.Post,
            "/rest/v1/chat_messages?select=*",
            new JsonObject
            {
                ["sender_id"] = senderId,
                ["recipient_id"] = recipientId,
                ["body"] = safety.SanitizedText,
                ["message_type"] = messageType.ToString().ToLowerInvariant(),
                ["media_url"] = mediaUrl,
                ["expires_at"] = DateTimeOffset.UtcNow.AddHours(24).ToString("O"),
            },
            useSessionToken: true,
            preferRepresentation: true,
            cancellationToken: cancellationToken);

        var row = doc.RootElement.ValueKind == JsonValueKind.Array && doc.RootElement.GetArrayLength() > 0
            ? doc.RootElement[0]
            : doc.RootElement;
        return MapChatMessage(row, isFromSelf: true);
    }

    public async Task<bool> RetractChatMessageAsync(string messageId, CancellationToken cancellationToken = default)
    {
        if (!IsConfigured) return false;
        await SendJsonAsync(
            HttpMethod.Patch,
            $"/rest/v1/chat_messages?id=eq.{Uri.EscapeDataString(messageId)}",
            new JsonObject
            {
                ["is_retracted"] = true,
                ["body"] = "Message retracted",
                ["media_url"] = null,
            },
            useSessionToken: true,
            cancellationToken: cancellationToken);
        return true;
    }

    public async Task<IReadOnlyList<PartyGroup>> FetchPartyGroupsAsync(string myUserId, CancellationToken cancellationToken = default)
    {
        if (!IsConfigured || string.IsNullOrWhiteSpace(myUserId)) return [];
        var doc = await SendJsonAsync(
            HttpMethod.Get,
            $"/rest/v1/party_group_members?select=group_id,party_groups(id,name,creator_id,created_at)&user_id=eq.{Uri.EscapeDataString(myUserId)}",
            null,
            useSessionToken: true,
            cancellationToken: cancellationToken);

        var list = new List<PartyGroup>();
        if (doc.RootElement.ValueKind != JsonValueKind.Array) return list;
        foreach (var el in doc.RootElement.EnumerateArray())
        {
            if (!el.TryGetProperty("party_groups", out var pg) || pg.ValueKind != JsonValueKind.Object) continue;
            list.Add(new PartyGroup
            {
                Id = GetString(pg, "id"),
                Name = GetString(pg, "name"),
                CreatorId = GetString(pg, "creator_id"),
                CreatedAtIso = GetString(pg, "created_at"),
            });
        }

        return list;
    }

    public async Task<PartyGroup> CreatePartyGroupAsync(
        string creatorId,
        string name,
        IReadOnlyList<string> memberIds,
        CancellationToken cancellationToken = default)
    {
        if (!IsConfigured) throw new InvalidOperationException("Supabase is not configured.");
        var safety = SafetyModerationEngine.EvaluateTextSafety(name);
        if (!safety.Allowed) throw new InvalidOperationException(safety.Reason);

        var doc = await SendJsonAsync(
            HttpMethod.Post,
            "/rest/v1/party_groups?select=*",
            new JsonObject { ["name"] = safety.SanitizedText.Trim(), ["creator_id"] = creatorId },
            useSessionToken: true,
            preferRepresentation: true,
            cancellationToken: cancellationToken);

        var row = doc.RootElement.ValueKind == JsonValueKind.Array ? doc.RootElement[0] : doc.RootElement;
        var groupId = GetString(row, "id");

        var membersPayload = new JsonArray();
        foreach (var uid in new HashSet<string>(memberIds.Prepend(creatorId), StringComparer.Ordinal))
        {
            if (!string.IsNullOrWhiteSpace(uid))
            {
                membersPayload.Add(new JsonObject { ["group_id"] = groupId, ["user_id"] = uid });
            }
        }

        await SendJsonAsync(HttpMethod.Post, "/rest/v1/party_group_members", membersPayload, useSessionToken: true, cancellationToken: cancellationToken);

        return new PartyGroup
        {
            Id = groupId,
            Name = GetString(row, "name"),
            CreatorId = creatorId,
            CreatedAtIso = GetString(row, "created_at"),
        };
    }

    public async Task SyncWishlistAsync(string userId, IEnumerable<WishlistItem> items, CancellationToken cancellationToken = default)
    {
        if (!IsConfigured || !IsAuthenticated) return;
        await SendJsonAsync(HttpMethod.Delete, $"/rest/v1/wishlist_items?user_id=eq.{Uri.EscapeDataString(userId)}", null, true, cancellationToken: cancellationToken);

        var rows = new JsonArray();
        foreach (var item in items.Take(40))
        {
            rows.Add(new JsonObject
            {
                ["user_id"] = userId,
                ["title"] = item.Title,
                ["cover_url"] = item.CoverUrl,
                ["steam_app_id"] = item.SteamAppId,
                ["source"] = item.Source,
            });
        }

        if (rows.Count > 0)
        {
            await SendJsonAsync(HttpMethod.Post, "/rest/v1/wishlist_items", rows, true, cancellationToken: cancellationToken);
        }
    }

    public async Task SyncPinnedGamesAsync(string userId, IEnumerable<ExeGame> games, CancellationToken cancellationToken = default)
    {
        if (!IsConfigured || !IsAuthenticated) return;
        await SendJsonAsync(HttpMethod.Delete, $"/rest/v1/pinned_games?user_id=eq.{Uri.EscapeDataString(userId)}", null, true, cancellationToken: cancellationToken);

        var rows = new JsonArray();
        foreach (var game in games.Where(g => g.Pinned).Take(12))
        {
            rows.Add(new JsonObject
            {
                ["user_id"] = userId,
                ["game_id"] = game.Id,
                ["title"] = game.Title,
                ["cover_url"] = game.CoverUrl,
                ["source"] = game.Source.ToString().ToLowerInvariant(),
            });
        }

        if (rows.Count > 0)
        {
            await SendJsonAsync(HttpMethod.Post, "/rest/v1/pinned_games", rows, true, cancellationToken: cancellationToken);
        }
    }

    public async Task StartRealtimeAsync(string myUserId, CancellationToken cancellationToken = default)
    {
        if (!IsConfigured || !IsAuthenticated) return;
        await StopRealtimeAsync();

        _wsCts = new CancellationTokenSource();
        var linked = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken, _wsCts.Token);

        var wsUri = _supabaseUrl.Replace("https://", "wss://", StringComparison.OrdinalIgnoreCase) +
                    $"/realtime/v1/websocket?apikey={Uri.EscapeDataString(_anonKey)}&vsn=1.0.0";

        _ws = new ClientWebSocket();
        try
        {
            await _ws.ConnectAsync(new Uri(wsUri), linked.Token);
            await JoinPhoenixChannelAsync("realtime:public:profiles", linked.Token);
            await JoinPhoenixChannelAsync($"realtime:voice-ring:{myUserId}", linked.Token);
            await JoinPhoenixChannelAsync($"realtime:dm-user:{myUserId}", linked.Token);

            _ = Task.Run(() => RunRealtimeLoopAsync(_ws, linked.Token), linked.Token);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Supabase Realtime WebSocket connection failed");
        }
    }

    public async Task StopRealtimeAsync()
    {
        _wsCts?.Cancel();
        _wsCts?.Dispose();
        _wsCts = null;

        if (_ws is not null)
        {
            try
            {
                if (_ws.State == WebSocketState.Open)
                {
                    await _ws.CloseAsync(WebSocketCloseStatus.NormalClosure, "bye", CancellationToken.None);
                }
            }
            catch
            {
                // Ignore WebSocket shutdown exceptions
            }

            _ws.Dispose();
            _ws = null;
        }
    }

    public async Task BroadcastVoiceRingAsync(
        string targetUserId,
        UserProfile fromUser,
        string roomId,
        string roomLabel,
        string mode,
        CancellationToken cancellationToken = default)
    {
        if (_ws is not { State: WebSocketState.Open }) return;
        var payload = new JsonObject
        {
            ["topic"] = $"realtime:voice-ring:{targetUserId}",
            ["event"] = "broadcast",
            ["payload"] = new JsonObject
            {
                ["type"] = "broadcast",
                ["event"] = "voice-invite",
                ["payload"] = new JsonObject
                {
                    ["roomId"] = roomId,
                    ["roomLabel"] = roomLabel,
                    ["mode"] = mode,
                    ["fromUser"] = new JsonObject
                    {
                        ["id"] = fromUser.Id,
                        ["username"] = fromUser.Username,
                        ["tagCode"] = fromUser.TagCode,
                        ["avatarUrl"] = fromUser.AvatarUrl,
                        ["accentColor"] = fromUser.AccentColor,
                    },
                },
            },
            ["ref"] = Interlocked.Increment(ref _wsRefCounter).ToString(),
        };

        var bytes = Encoding.UTF8.GetBytes(payload.ToJsonString());
        await _ws.SendAsync(bytes, WebSocketMessageType.Text, true, cancellationToken);
    }

    public void Dispose()
    {
        _ = StopRealtimeAsync();
    }

    private async Task JoinPhoenixChannelAsync(string topic, CancellationToken ct)
    {
        if (_ws is not { State: WebSocketState.Open }) return;
        var joinMsg = new JsonObject
        {
            ["topic"] = topic,
            ["event"] = "phx_join",
            ["payload"] = new JsonObject
            {
                ["access_token"] = CurrentSession?.AccessToken ?? _anonKey,
            },
            ["ref"] = Interlocked.Increment(ref _wsRefCounter).ToString(),
        };

        var bytes = Encoding.UTF8.GetBytes(joinMsg.ToJsonString());
        await _ws.SendAsync(bytes, WebSocketMessageType.Text, true, ct);
    }

    private async Task RunRealtimeLoopAsync(ClientWebSocket ws, CancellationToken ct)
    {
        var buffer = new byte[16384];
        using var hbTimer = new PeriodicTimer(TimeSpan.FromSeconds(25));
        var nextHb = hbTimer.WaitForNextTickAsync(ct);

        while (!ct.IsCancellationRequested && ws.State == WebSocketState.Open)
        {
            try
            {
                var recv = ws.ReceiveAsync(buffer, ct);
                var completed = await Task.WhenAny(recv, nextHb.AsTask());
                if (completed == recv)
                {
                    var result = await recv;
                    if (result.MessageType == WebSocketMessageType.Close) break;
                    var raw = Encoding.UTF8.GetString(buffer, 0, result.Count);
                    HandleRealtimeFrame(raw);
                }
                else
                {
                    var hb = new JsonObject
                    {
                        ["topic"] = "phoenix",
                        ["event"] = "heartbeat",
                        ["payload"] = new JsonObject(),
                        ["ref"] = Interlocked.Increment(ref _wsRefCounter).ToString(),
                    };
                    await ws.SendAsync(Encoding.UTF8.GetBytes(hb.ToJsonString()), WebSocketMessageType.Text, true, ct);
                    nextHb = hbTimer.WaitForNextTickAsync(ct);
                }
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch
            {
                break;
            }
        }
    }

    private void HandleRealtimeFrame(string rawJson)
    {
        try
        {
            using var doc = JsonDocument.Parse(rawJson);
            var root = doc.RootElement;
            var evt = GetString(root, "event");
            var topic = GetString(root, "topic");
            if (!root.TryGetProperty("payload", out var payload)) return;

            if (evt == "postgres_changes" &&
                payload.TryGetProperty("data", out var data) &&
                data.TryGetProperty("record", out var rec) &&
                topic.Contains("profiles", StringComparison.Ordinal))
            {
                ProfileRealtimeUpdated?.Invoke(this, MapProfile(rec));
            }
            else if (evt == "broadcast" && payload.TryGetProperty("event", out var bEvt))
            {
                var bName = bEvt.GetString();
                if (bName == "voice-invite" && payload.TryGetProperty("payload", out var invEl))
                {
                    var fromEl = invEl.GetProperty("fromUser");
                    var invite = new VoiceCallInvite(
                        GetString(invEl, "roomId"),
                        GetString(invEl, "roomLabel"),
                        GetString(invEl, "mode", "direct"),
                        new UserProfile
                        {
                            Id = GetString(fromEl, "id"),
                            Username = GetString(fromEl, "username", "Player"),
                            TagCode = GetString(fromEl, "tagCode", "#00001"),
                            AvatarUrl = GetString(fromEl, "avatarUrl"),
                            AccentColor = GetString(fromEl, "accentColor", "#3B82F6"),
                        });
                    IncomingVoiceCall?.Invoke(this, invite);
                }
                else if (bName == "dm-message" && payload.TryGetProperty("payload", out var msgEl))
                {
                    DirectMessageReceived?.Invoke(this, MapChatMessage(msgEl, isFromSelf: false));
                }
            }
        }
        catch
        {
            // Ignore malformed realtime frames
        }
    }

    private async Task<UserProfile?> FetchProfileByIdAsync(string userId, string? email, CancellationToken ct)
    {
        var doc = await SendJsonAsync(
            HttpMethod.Get,
            $"/rest/v1/profiles?select=*&id=eq.{Uri.EscapeDataString(userId)}&limit=1",
            null,
            useSessionToken: true,
            cancellationToken: ct);

        if (doc.RootElement.ValueKind != JsonValueKind.Array || doc.RootElement.GetArrayLength() == 0)
        {
            return null;
        }

        return MapProfile(doc.RootElement[0], email);
    }

    private async Task<JsonDocument> SendJsonAsync(
        HttpMethod method,
        string pathAndQuery,
        JsonNode? body,
        bool useSessionToken,
        bool preferRepresentation = false,
        CancellationToken cancellationToken = default)
    {
        using var req = new HttpRequestMessage(method, $"{_supabaseUrl}{pathAndQuery}");
        req.Headers.Add("apikey", _anonKey);
        req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));

        var bearer = useSessionToken && !string.IsNullOrWhiteSpace(CurrentSession?.AccessToken)
            ? CurrentSession!.AccessToken
            : _anonKey;
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", bearer);

        if (preferRepresentation)
        {
            req.Headers.Add("Prefer", "return=representation");
        }

        if (body is not null)
        {
            req.Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json");
        }

        using var res = await _http.SendAsync(req, cancellationToken);
        var text = await res.Content.ReadAsStringAsync(cancellationToken);
        if (!res.IsSuccessStatusCode)
        {
            var errMsg = text;
            try
            {
                using var errDoc = JsonDocument.Parse(text);
                errMsg = GetString(errDoc.RootElement, "msg",
                    GetString(errDoc.RootElement, "message",
                        GetString(errDoc.RootElement, "error_description", text)));
            }
            catch
            {
                // Keep raw text error
            }

            throw new InvalidOperationException(string.IsNullOrWhiteSpace(errMsg)
                ? $"Supabase HTTP {(int)res.StatusCode}"
                : errMsg);
        }

        return JsonDocument.Parse(string.IsNullOrWhiteSpace(text) ? "{}" : text);
    }

    private static CloudAuthSession? ParseAuthSession(JsonElement root)
    {
        var sessionEl = root.TryGetProperty("session", out var s) && s.ValueKind == JsonValueKind.Object ? s : root;
        var access = GetString(sessionEl, "access_token");
        var refresh = GetString(sessionEl, "refresh_token");
        if (string.IsNullOrWhiteSpace(access) || string.IsNullOrWhiteSpace(refresh)) return null;

        var userEl = sessionEl.TryGetProperty("user", out var u) && u.ValueKind == JsonValueKind.Object
            ? u
            : (root.TryGetProperty("user", out var ru) ? ru : default);

        var userId = userEl.ValueKind == JsonValueKind.Object ? GetString(userEl, "id") : string.Empty;
        var email = userEl.ValueKind == JsonValueKind.Object ? GetString(userEl, "email") : null;
        var expires = sessionEl.TryGetProperty("expires_at", out var ex) ? ex.GetInt64() : 0L;

        return new CloudAuthSession(access, refresh, userId, string.IsNullOrWhiteSpace(email) ? null : email, expires);
    }

    private static List<UserProfile> MapProfileList(JsonElement arr)
    {
        var list = new List<UserProfile>();
        if (arr.ValueKind != JsonValueKind.Array) return list;
        foreach (var el in arr.EnumerateArray())
        {
            list.Add(MapProfile(el));
        }

        return list;
    }

    private static UserProfile MapProfile(JsonElement row, string? emailOverride = null)
    {
        var bronze = GetInt(row, "steam_trophy_bronze");
        var silver = GetInt(row, "steam_trophy_silver");
        var gold = GetInt(row, "steam_trophy_gold");
        var plat = GetInt(row, "steam_trophy_platinum");
        var unlocked = GetInt(row, "steam_unlocked_count");
        var total = GetInt(row, "steam_total_count");
        var steamPersona = GetString(row, "steam_persona");

        PublicSteamSummary? summary = !string.IsNullOrEmpty(steamPersona) || bronze + silver + gold + plat + unlocked > 0
            ? new PublicSteamSummary
            {
                PersonaName = steamPersona,
                Bronze = bronze,
                Silver = silver,
                Gold = gold,
                Platinum = plat,
                UnlockedCount = unlocked,
                TotalCount = total,
            }
            : null;

        return new UserProfile
        {
            Id = GetString(row, "id"),
            Username = GetString(row, "username", "Player"),
            TagCode = GetString(row, "tag_code", "#00001"),
            Email = emailOverride ?? GetNullableString(row, "email"),
            AvatarUrl = GetString(row, "avatar_url"),
            AvatarIsVideo = GetBool(row, "avatar_is_video"),
            BannerUrl = GetString(row, "banner_url"),
            AccentColor = GetString(row, "accent_color", "#3B82F6"),
            ProfileEffect = ParseEffectId(GetString(row, "profile_effect")),
            Bio = GetString(row, "bio"),
            DiscordUsername = GetString(row, "discord_username"),
            SteamId64 = GetString(row, "steam_id64"),
            SteamSummary = summary,
            IsDev = GetBool(row, "is_dev"),
            IsAdmin = GetBool(row, "is_admin"),
            IsBanned = GetBool(row, "is_banned"),
            IsCloudAccount = true,
            Status = GetString(row, "status") switch
            {
                "in_game" => PresenceStatus.InGame,
                "offline" => PresenceStatus.Offline,
                _ => PresenceStatus.Online,
            },
            CurrentGame = GetNullableString(row, "current_game"),
            TermsAcceptedAt = GetString(row, "terms_accepted_at"),
        };
    }

    private static ChatMessage MapChatMessage(JsonElement el, bool isFromSelf) => new()
    {
        Id = GetString(el, "id"),
        SenderId = GetString(el, "sender_id"),
        RecipientId = GetString(el, "recipient_id"),
        Body = GetString(el, "body"),
        MessageType = GetString(el, "message_type") switch
        {
            "gif" => ChatMessageType.Gif,
            "screenshot" => ChatMessageType.Screenshot,
            _ => ChatMessageType.Text,
        },
        MediaUrl = GetNullableString(el, "media_url"),
        IsRetracted = GetBool(el, "is_retracted"),
        CreatedAtIso = GetString(el, "created_at"),
        ExpiresAtIso = GetString(el, "expires_at"),
        IsFromSelf = isFromSelf,
        SenderDisplayName = isFromSelf ? "You" : "Friend",
    };

    private static ProfileEffectId ParseEffectId(string raw) => raw.ToLowerInvariant() switch
    {
        "neon-pulse" or "neonpulse" => ProfileEffectId.NeonPulse,
        "cosmic-aurora" or "cosmicaurora" => ProfileEffectId.CosmicAurora,
        "crimson-ember" or "crimsonember" => ProfileEffectId.CrimsonEmber,
        "holo-prism" or "holoprism" => ProfileEffectId.HoloPrism,
        "cyber-grid" or "cybergrid" => ProfileEffectId.CyberGrid,
        "golden-halo" or "goldenhalo" => ProfileEffectId.GoldenHalo,
        _ => ProfileEffectId.None,
    };

    private static string ToSnakeEffectId(ProfileEffectId id) => id switch
    {
        ProfileEffectId.NeonPulse => "neon-pulse",
        ProfileEffectId.CosmicAurora => "cosmic-aurora",
        ProfileEffectId.CrimsonEmber => "crimson-ember",
        ProfileEffectId.HoloPrism => "holo-prism",
        ProfileEffectId.CyberGrid => "cyber-grid",
        ProfileEffectId.GoldenHalo => "golden-halo",
        _ => "none",
    };

    private static string GetString(JsonElement el, string prop, string fallback = "") =>
        el.TryGetProperty(prop, out var val) && val.ValueKind == JsonValueKind.String
            ? val.GetString() ?? fallback
            : fallback;

    private static string? GetNullableString(JsonElement el, string prop) =>
        el.TryGetProperty(prop, out var val) && val.ValueKind == JsonValueKind.String
            ? val.GetString()
            : null;

    private static int GetInt(JsonElement el, string prop) =>
        el.TryGetProperty(prop, out var val) && val.TryGetInt32(out var n) ? n : 0;

    private static bool GetBool(JsonElement el, string prop) =>
        el.TryGetProperty(prop, out var val) && val.ValueKind == JsonValueKind.True;
}
