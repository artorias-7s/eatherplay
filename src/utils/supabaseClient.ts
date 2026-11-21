import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { APP_CONFIG, isSupabaseConfigured } from '../config';
import {
  ChatMessage,
  FriendRecord,
  UserProfile,
  WishlistItem,
} from '../types/launcher';
import { evaluateTextSafety, isAllowedSafeGifUrl } from './safetyModeration';

function logSupabaseError(operation: string, err: unknown): string {
  const message =
    err instanceof Error
      ? err.message
      : typeof err === 'object' && err !== null && 'message' in err
        ? String((err as { message: unknown }).message)
        : String(err || 'Unknown Supabase error');
  console.error(`[Supabase] ${operation} failed: ${message}`, err);
  return message;
}

function createConfiguredClient(): SupabaseClient | null {
  if (!isSupabaseConfigured()) {
    console.error(
      '[Supabase] Client unavailable: missing SUPABASE_URL or SUPABASE_ANON_KEY in src/config.js',
    );
    return null;
  }
  try {
    return createClient(APP_CONFIG.supabaseUrl, APP_CONFIG.supabaseAnonKey, {
      auth: {
        persistSession: false, // Encrypted persistence is managed via Electron safeStorage
        autoRefreshToken: true,
      },
    });
  } catch (err) {
    logSupabaseError('client initialization', err);
    return null;
  }
}

let client: SupabaseClient | null = createConfiguredClient();

export function getSupabase(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  if (!client) {
    client = createConfiguredClient();
  }
  return client;
}

export async function initAutoSupabaseConnection(options: {
  savedRefreshToken?: string;
  onSessionRestored?: (profile: UserProfile, nextRefreshToken?: string) => void;
  onRefreshTokenChanged?: (nextRefreshToken: string, userId?: string) => void;
  onStatusChange?: (connected: boolean) => void;
}): Promise<() => void> {
  const sb = getSupabase();
  if (!sb) {
    options.onStatusChange?.(false);
    return () => {};
  }

  let disposed = false;
  let activeUserId: string | null = null;
  let retryTimer: number | null = null;

  const markOnline = async (userId: string) => {
    try {
      const { error } = await sb
        .from('profiles')
        .update({ status: 'online', last_seen_at: new Date().toISOString() })
        .eq('id', userId);
      if (error) {
        logSupabaseError('markOnline', error);
        if (!disposed) options.onStatusChange?.(false);
        return;
      }
      if (!disposed) options.onStatusChange?.(true);
    } catch (err) {
      logSupabaseError('markOnline', err);
      if (!disposed) options.onStatusChange?.(false);
    }
  };

  const attemptRestore = async () => {
    if (disposed) return;
    try {
      const { data: sessionData, error: sessionErr } = await sb.auth.getSession();
      if (sessionErr) {
        logSupabaseError('auth.getSession', sessionErr);
      }
      let user = sessionData?.session?.user ?? null;
      let nextRefresh = sessionData?.session?.refresh_token;

      if (!user && options.savedRefreshToken) {
        const { data: refreshed, error: refreshErr } = await sb.auth.refreshSession({
          refresh_token: options.savedRefreshToken,
        });
        if (refreshErr) {
          logSupabaseError('auth.refreshSession', refreshErr);
        }
        user = refreshed?.user ?? null;
        nextRefresh = refreshed?.session?.refresh_token;
      }

      if (!user) {
        options.onStatusChange?.(navigator.onLine);
        return;
      }

      const { data: profRow, error: profErr } = await sb
        .from('profiles')
        .select('*')
        .eq('id', user.id)
        .single();

      if (profErr) {
        logSupabaseError('profiles.select', profErr);
        return;
      }
      if (!profRow || profRow.is_banned || disposed) return;
      activeUserId = user.id;
      await markOnline(user.id);
      if (!disposed) {
        options.onSessionRestored?.(
          mapProfileRow({ ...profRow, status: 'online' }, user.email || undefined),
          nextRefresh,
        );
      }
    } catch (err) {
      logSupabaseError('attemptRestore', err);
      if (!disposed) {
        options.onStatusChange?.(false);
        // Automatic retry if internet dropped briefly
        if (retryTimer) window.clearTimeout(retryTimer);
        retryTimer = window.setTimeout(() => {
          attemptRestore().catch((retryErr) =>
            logSupabaseError('attemptRestore retry', retryErr),
          );
        }, 6000);
      }
    }
  };

  const { data: authSub } = sb.auth.onAuthStateChange((event, session) => {
    if (disposed) return;
    if (session?.refresh_token) {
      options.onRefreshTokenChanged?.(session.refresh_token, session.user?.id);
    }
    if ((event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') && session?.user) {
      activeUserId = session.user.id;
      markOnline(session.user.id).catch(() => undefined);
    } else if (event === 'SIGNED_OUT') {
      activeUserId = null;
    }
  });

  const handleOnline = () => {
    if (disposed) return;
    if (activeUserId) {
      markOnline(activeUserId).catch(() => undefined);
    } else {
      attemptRestore().catch(() => undefined);
    }
  };

  const handleOffline = () => {
    if (!disposed) options.onStatusChange?.(false);
  };

  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);

  await attemptRestore();

  return () => {
    disposed = true;
    if (retryTimer) window.clearTimeout(retryTimer);
    authSub.subscription.unsubscribe();
    window.removeEventListener('online', handleOnline);
    window.removeEventListener('offline', handleOffline);
  };
}

function mapProfileRow(row: Record<string, unknown>, email?: string): UserProfile {
  return {
    id: String(row.id || ''),
    username: String(row.username || 'Player'),
    tagCode: String(row.tag_code || '#00001'),
    email: email || (row.email ? String(row.email) : undefined),
    avatarUrl: String(row.avatar_url || ''),
    avatarIsVideo: Boolean(row.avatar_is_video),
    bannerUrl: String(row.banner_url || ''),
    accentColor: String(row.accent_color || '#3B82F6'),
    bio: String(row.bio || ''),
    discordUsername: String(row.discord_username || ''),
    steamId64: String(row.steam_id64 || ''),
    isDev: Boolean(row.is_dev),
    isAdmin: Boolean(row.is_admin),
    isBanned: Boolean(row.is_banned),
    isCloudAccount: true,
    status: (row.status as UserProfile['status']) || 'online',
    currentGame: row.current_game ? String(row.current_game) : undefined,
    termsAcceptedAt: String(row.terms_accepted_at || ''),
  };
}

export async function signUpCloudAccount(params: {
  email: string;
  password: string;
  username: string;
  termsAcceptedAt: string;
}): Promise<{ profile: UserProfile; refreshToken?: string }> {
  const sb = getSupabase();
  if (!sb) throw new Error('Configure config.js to enable Aether Accounts.');

  const safety = evaluateTextSafety(params.username);
  if (!safety.allowed) {
    throw new Error(safety.reason || 'Username rejected by safety filter.');
  }

  const { data: authData, error: authErr } = await sb.auth.signUp({
    email: params.email.trim(),
    password: params.password,
  });
  if (authErr || !authData.user) {
    const msg = logSupabaseError('auth.signUp', authErr || 'Unable to create Aether Account.');
    throw new Error(msg);
  }

  const { data: profRow, error: profErr } = await sb
    .from('profiles')
    .insert({
      id: authData.user.id,
      username: safety.sanitizedText.trim(),
      terms_accepted_at: params.termsAcceptedAt,
      status: 'online',
    })
    .select('*')
    .single();

  if (profErr || !profRow) {
    const msg = logSupabaseError(
      'profiles.insert',
      profErr || 'Unable to initialize Aether Account.',
    );
    throw new Error(msg);
  }

  return {
    profile: mapProfileRow(profRow, authData.user.email || params.email.trim()),
    refreshToken: authData.session?.refresh_token,
  };
}

export async function signInCloudAccount(
  email: string,
  password: string,
): Promise<{ profile: UserProfile; refreshToken?: string }> {
  const sb = getSupabase();
  if (!sb) throw new Error('Configure config.js to enable Aether Accounts.');

  const { data: authData, error: authErr } = await sb.auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (authErr || !authData.user) {
    const msg = logSupabaseError('auth.signInWithPassword', authErr || 'Invalid credentials.');
    throw new Error(msg);
  }

  const { data: profRow, error: profErr } = await sb
    .from('profiles')
    .select('*')
    .eq('id', authData.user.id)
    .single();

  if (profErr || !profRow) {
    const msg = logSupabaseError('profiles.select', profErr || 'Aether Account not found.');
    throw new Error(msg);
  }
  if (profRow.is_banned) {
    await sb.auth.signOut();
    throw new Error('This Aether Account has been suspended for safety policy violations.');
  }

  const { error: statusErr } = await sb
    .from('profiles')
    .update({ status: 'online', last_seen_at: new Date().toISOString() })
    .eq('id', authData.user.id);
  if (statusErr) {
    logSupabaseError('profiles.update (online)', statusErr);
  }

  return {
    profile: mapProfileRow({ ...profRow, status: 'online' }, authData.user.email || email.trim()),
    refreshToken: authData.session?.refresh_token,
  };
}

export async function restoreCloudSession(
  refreshTokenOrTokens: string | string[],
  expectedUserId?: string,
): Promise<{ profile: UserProfile; refreshToken?: string } | null> {
  const sb = getSupabase();
  if (!sb) return null;

  const hydrateUser = async (
    userId: string,
    email?: string,
    nextRefreshToken?: string,
  ): Promise<{ profile: UserProfile; refreshToken?: string } | null> => {
    const { data: profRow, error: profErr } = await sb
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .single();
    if (profErr) {
      logSupabaseError('restoreCloudSession profile lookup', profErr);
      return null;
    }
    if (!profRow || profRow.is_banned) return null;
    await sb
      .from('profiles')
      .update({ status: 'online', last_seen_at: new Date().toISOString() })
      .eq('id', userId);
    return {
      profile: mapProfileRow({ ...profRow, status: 'online' }, email || undefined),
      refreshToken: nextRefreshToken,
    };
  };

  // 1. Reuse already-active Supabase session for the selected account (avoids re-using rotated refresh tokens)
  const { data: currentSessionData } = await sb.auth.getSession();
  const activeSession = currentSessionData?.session;
  if (
    activeSession?.user &&
    (!expectedUserId || activeSession.user.id === expectedUserId)
  ) {
    const hydrated = await hydrateUser(
      activeSession.user.id,
      activeSession.user.email,
      activeSession.refresh_token,
    );
    if (hydrated) return hydrated;
  }

  // 2. Otherwise refresh using unique non-empty candidate tokens in priority order
  const rawList = Array.isArray(refreshTokenOrTokens)
    ? refreshTokenOrTokens
    : [refreshTokenOrTokens];
  const candidates = Array.from(
    new Set(rawList.map((t) => String(t || '').trim()).filter(Boolean)),
  );

  for (const token of candidates) {
    const { data, error } = await sb.auth.refreshSession({ refresh_token: token });
    if (error || !data.user) {
      if (error) logSupabaseError('restoreCloudSession', error);
      continue;
    }
    if (expectedUserId && data.user.id !== expectedUserId) {
      continue;
    }
    const hydrated = await hydrateUser(
      data.user.id,
      data.user.email,
      data.session?.refresh_token,
    );
    if (hydrated) return hydrated;
  }

  return null;
}

export async function updateCloudProfile(
  userId: string,
  patch: Partial<{
    username: string;
    avatar_url: string;
    avatar_is_video: boolean;
    banner_url: string;
    accent_color: string;
    bio: string;
    discord_username: string;
    steam_id64: string;
    status: 'online' | 'in_game' | 'offline';
    current_game: string | null;
  }>,
): Promise<UserProfile> {
  const sb = getSupabase();
  if (!sb) throw new Error('Supabase not configured');

  if (patch.username !== undefined) {
    const check = evaluateTextSafety(patch.username);
    if (!check.allowed) throw new Error(check.reason);
    patch.username = check.sanitizedText;
  }
  if (patch.bio !== undefined) {
    const check = evaluateTextSafety(patch.bio);
    if (!check.allowed) throw new Error(check.reason);
    patch.bio = check.sanitizedText;
  }

  const { data, error } = await sb
    .from('profiles')
    .update({ ...patch, last_seen_at: new Date().toISOString() })
    .eq('id', userId)
    .select('*')
    .single();

  if (error || !data) {
    const msg = logSupabaseError('profiles.update', error || 'Profile update failed');
    throw new Error(msg);
  }
  return mapProfileRow(data);
}

export async function searchNonDevUsers(query: string): Promise<UserProfile[]> {
  const sb = getSupabase();
  if (!sb) return [];
  const check = evaluateTextSafety(query);
  if (!check.allowed) throw new Error(check.reason);

  const term = query.trim();
  if (!term) return [];

  // RLS enforces is_dev = false for regular user queries
  const { data, error } = await sb
    .from('profiles')
    .select('*')
    .eq('is_dev', false)
    .eq('is_banned', false)
    .or(`username.ilike.%${term}%,tag_code.ilike.%${term}%`)
    .limit(20);

  if (error) {
    logSupabaseError('searchNonDevUsers', error);
    return [];
  }
  if (!data) return [];
  return data.map((row) => mapProfileRow(row));
}

export async function fetchFriendsAndInvites(
  myUserId: string,
): Promise<FriendRecord[]> {
  const sb = getSupabase();
  if (!sb) return [];

  const { data: rows, error } = await sb
    .from('friendships')
    .select('*')
    .or(`requester_id.eq.${myUserId},addressee_id.eq.${myUserId}`);
  if (error) {
    logSupabaseError('fetchFriendsAndInvites', error);
    return [];
  }
  if (!rows) return [];

  const otherIds = rows
    .filter((r) => r.status !== 'declined')
    .map((r) => (r.requester_id === myUserId ? r.addressee_id : r.requester_id));
  if (otherIds.length === 0) return [];

  const { data: profiles, error: profErr } = await sb
    .from('profiles')
    .select('*')
    .in('id', otherIds);
  if (profErr) {
    logSupabaseError('fetchFriendsAndInvites profiles', profErr);
    return [];
  }
  const profMap = new Map((profiles || []).map((p) => [p.id, mapProfileRow(p)]));

  const result: FriendRecord[] = [];
  for (const r of rows) {
    if (r.status === 'declined') continue;
    const otherId = r.requester_id === myUserId ? r.addressee_id : r.requester_id;
    const prof = profMap.get(otherId);
    if (!prof) continue;
    const relationStatus =
      r.status === 'accepted'
        ? 'accepted'
        : r.requester_id === myUserId
          ? 'pending_outgoing'
          : 'pending_incoming';
    result.push({ friendshipId: r.id, profile: prof, relationStatus });
  }
  return result;
}

export async function sendFriendInvite(myUserId: string, targetId: string) {
  const sb = getSupabase();
  if (!sb) throw new Error('Supabase not configured');
  const { error } = await sb.from('friendships').insert({
    requester_id: myUserId,
    addressee_id: targetId,
    status: 'pending',
  });
  if (error) {
    const msg = logSupabaseError('sendFriendInvite', error);
    throw new Error(msg);
  }
}

export async function respondFriendInvite(
  friendshipId: string,
  accept: boolean,
) {
  const sb = getSupabase();
  if (!sb) return;
  if (accept) {
    const { error } = await sb
      .from('friendships')
      .update({ status: 'accepted', updated_at: new Date().toISOString() })
      .eq('id', friendshipId);
    if (error) logSupabaseError('respondFriendInvite (accept)', error);
  } else {
    const { error } = await sb.from('friendships').delete().eq('id', friendshipId);
    if (error) logSupabaseError('respondFriendInvite (decline)', error);
  }
}

export function mapChatMessageRow(m: Record<string, unknown>): ChatMessage {
  return {
    id: String(m.id || ''),
    senderId: String(m.sender_id || ''),
    recipientId: String(m.recipient_id || ''),
    body: String(m.body || ''),
    messageType: (m.message_type as ChatMessage['messageType']) || 'text',
    mediaUrl: m.media_url ? String(m.media_url) : undefined,
    storagePath: m.storage_path ? String(m.storage_path) : undefined,
    reactions: (m.reactions as Record<string, string[]>) || {},
    createdAt: String(m.created_at || new Date().toISOString()),
    expiresAt: String(m.expires_at || ''),
  };
}

export async function fetchUserProfileById(userId: string): Promise<UserProfile | null> {
  const sb = getSupabase();
  if (!sb || !userId) return null;
  const { data, error } = await sb
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .single();
  if (error || !data) {
    if (error) logSupabaseError('fetchUserProfileById', error);
    return null;
  }
  return mapProfileRow(data);
}

export function subscribeToChatMessages(
  currentUserId: string,
  channelName: string,
  callbacks: {
    onInsert?: (message: ChatMessage) => void;
    onUpdate?: (message: ChatMessage) => void;
  },
): () => void {
  const sb = getSupabase();
  if (!sb || !currentUserId) return () => {};

  const channel = sb
    .channel(channelName)
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'chat_messages',
        filter: `recipient_id=eq.${currentUserId}`,
      },
      (payload) => {
        if (payload.new) {
          callbacks.onInsert?.(mapChatMessageRow(payload.new as Record<string, unknown>));
        }
      },
    )
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'chat_messages',
        filter: `sender_id=eq.${currentUserId}`,
      },
      (payload) => {
        if (payload.new) {
          callbacks.onInsert?.(mapChatMessageRow(payload.new as Record<string, unknown>));
        }
      },
    )
    .on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'chat_messages',
        filter: `recipient_id=eq.${currentUserId}`,
      },
      (payload) => {
        if (payload.new) {
          callbacks.onUpdate?.(mapChatMessageRow(payload.new as Record<string, unknown>));
        }
      },
    )
    .on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'chat_messages',
        filter: `sender_id=eq.${currentUserId}`,
      },
      (payload) => {
        if (payload.new) {
          callbacks.onUpdate?.(mapChatMessageRow(payload.new as Record<string, unknown>));
        }
      },
    )
    .subscribe((status, err) => {
      if (status === 'CHANNEL_ERROR' && err) {
        logSupabaseError(`realtime:${channelName}`, err);
      }
    });

  return () => {
    sb.removeChannel(channel).catch(() => undefined);
  };
}

export async function fetchEphemeralMessages(
  myUserId: string,
  friendId: string,
): Promise<ChatMessage[]> {
  const sb = getSupabase();
  if (!sb) return [];
  const nowIso = new Date().toISOString();

  const { data, error } = await sb
    .from('chat_messages')
    .select('*')
    .gt('expires_at', nowIso)
    .or(
      `and(sender_id.eq.${myUserId},recipient_id.eq.${friendId}),and(sender_id.eq.${friendId},recipient_id.eq.${myUserId})`,
    )
    .order('created_at', { ascending: true });

  if (error) {
    logSupabaseError('fetchEphemeralMessages', error);
    return [];
  }
  if (!data) return [];
  return data.map((m) => mapChatMessageRow(m as Record<string, unknown>));
}

export async function sendModeratedChatMessage(params: {
  senderId: string;
  recipientId: string;
  body: string;
  messageType: 'text' | 'gif' | 'screenshot';
  mediaUrl?: string;
  screenshotDataUrl?: string;
}): Promise<ChatMessage> {
  const sb = getSupabase();
  if (!sb) throw new Error('Supabase not configured');

  const check = evaluateTextSafety(params.body);
  if (!check.allowed) {
    throw new Error(check.reason || 'Message blocked by child safety rules.');
  }

  let finalMediaUrl = params.mediaUrl || null;
  let storagePath: string | null = null;

  if (params.messageType === 'gif') {
    if (!finalMediaUrl || !isAllowedSafeGifUrl(finalMediaUrl)) {
      throw new Error('Only G/PG-rated GIPHY/Tenor GIFs are allowed.');
    }
  } else if (params.messageType === 'screenshot') {
    if (!params.screenshotDataUrl) {
      throw new Error('Screenshot must come from the built-in overlay capture.');
    }
    const blob = await (await fetch(params.screenshotDataUrl)).blob();
    storagePath = `${params.senderId}/${Date.now()}.jpg`;
    const { error: uploadErr } = await sb.storage
      .from('overlay-screenshots')
      .upload(storagePath, blob, { contentType: 'image/jpeg', upsert: false });
    if (uploadErr) throw new Error(uploadErr.message);

    const { data: signed } = await sb.storage
      .from('overlay-screenshots')
      .createSignedUrl(storagePath, 60 * 60 * 24);
    finalMediaUrl = signed?.signedUrl || null;
  } else {
    finalMediaUrl = null;
  }

  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await sb
    .from('chat_messages')
    .insert({
      sender_id: params.senderId,
      recipient_id: params.recipientId,
      body: check.sanitizedText,
      message_type: params.messageType,
      media_url: finalMediaUrl,
      storage_path: storagePath,
      expires_at: expiresAt,
    })
    .select('*')
    .single();

  if (error || !data) {
    const msg = logSupabaseError(
      'sendModeratedChatMessage',
      error || 'Message failed to send.',
    );
    throw new Error(msg);
  }
  return {
    id: data.id,
    senderId: data.sender_id,
    recipientId: data.recipient_id,
    body: data.body,
    messageType: data.message_type,
    mediaUrl: data.media_url || undefined,
    storagePath: data.storage_path || undefined,
    reactions: data.reactions || {},
    createdAt: data.created_at,
    expiresAt: data.expires_at,
  };
}

export async function toggleChatReaction(
  messageId: string,
  userId: string,
  emoji: string,
  currentReactions: Record<string, string[]>,
): Promise<Record<string, string[]>> {
  const sb = getSupabase();
  if (!sb) return currentReactions;
  const existing = currentReactions[emoji] || [];
  const nextUsers = existing.includes(userId)
    ? existing.filter((id) => id !== userId)
    : [...existing, userId];

  const next = { ...currentReactions };
  if (nextUsers.length === 0) delete next[emoji];
  else next[emoji] = nextUsers;

  const { error } = await sb
    .from('chat_messages')
    .update({ reactions: next })
    .eq('id', messageId);
  if (error) logSupabaseError('toggleChatReaction', error);
  return next;
}

export async function fetchUserWishlist(userId: string): Promise<WishlistItem[]> {
  const sb = getSupabase();
  if (!sb) return [];
  const { data, error } = await sb
    .from('wishlist_items')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });
  if (error) {
    logSupabaseError('fetchUserWishlist', error);
    return [];
  }
  return (data || []).map((r) => ({
    id: r.id,
    title: r.title,
    coverUrl: r.cover_url || '',
    steamAppId: r.steam_app_id || undefined,
    source: r.source,
    createdAt: r.created_at,
  }));
}

export async function deleteOwnCloudAccount(): Promise<void> {
  const sb = getSupabase();
  if (!sb) return;
  const { error } = await sb.rpc('delete_own_account');
  if (error) {
    const msg = logSupabaseError('deleteOwnCloudAccount', error);
    throw new Error(msg);
  }
  await sb.auth.signOut();
}

export async function fetchAdminAggregateStats(): Promise<{
  totalUsers: number;
  onlineUsers: number;
}> {
  const sb = getSupabase();
  if (!sb) return { totalUsers: 0, onlineUsers: 0 };
  const { data, error } = await sb.rpc('get_admin_aggregate_stats');
  if (error) {
    logSupabaseError('fetchAdminAggregateStats', error);
    return { totalUsers: 0, onlineUsers: 0 };
  }
  if (!data?.[0]) return { totalUsers: 0, onlineUsers: 0 };
  return {
    totalUsers: Number(data[0].total_users || 0),
    onlineUsers: Number(data[0].online_users || 0),
  };
}

export async function adminSearchUsers(searchTerm: string) {
  const sb = getSupabase();
  if (!sb) return [];
  const { data, error } = await sb.rpc('admin_search_users', {
    search_term: searchTerm,
  });
  if (error) {
    logSupabaseError('adminSearchUsers', error);
    return [];
  }
  if (!data) return [];
  return data as {
    id: string;
    username: string;
    tag_code: string;
    status: string;
    is_banned: boolean;
    ban_reason: string | null;
    created_at: string;
  }[];
}

export async function adminSetUserBan(
  targetUserId: string,
  banned: boolean,
  reason = 'Safety policy enforcement',
) {
  const sb = getSupabase();
  if (!sb) throw new Error('Supabase not configured');
  const { error } = await sb.rpc('admin_set_user_ban', {
    target_user_id: targetUserId,
    banned,
    reason,
  });
  if (error) {
    const msg = logSupabaseError('adminSetUserBan', error);
    throw new Error(msg);
  }
}
