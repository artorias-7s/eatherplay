import { createClient, Session, SupabaseClient } from '@supabase/supabase-js';
import { APP_CONFIG, isSupabaseConfigured } from '../config';
import {
  ChatMessage,
  ExeGame,
  FriendRecord,
  PartyGroup,
  PartyMessage,
  UserProfile,
  WishlistItem,
} from '../types/launcher';
import { EmailConfirmedSignalPayload } from './platformBridge';
import {
  evaluateTextSafety,
  isAllowedSafeGifUrl,
  validateRealEmail,
} from './safetyModeration';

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

function isUniqueViolationError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const obj = err as { code?: unknown; message?: unknown; details?: unknown };
  const code = String(obj.code || '');
  const text = `${String(obj.message || '')} ${String(obj.details || '')}`;
  return (
    code === '23505' ||
    /23505|duplicate key|unique constraint|uq_profiles_username_lower/i.test(text)
  );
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
      const activeSession = sessionData?.session ?? null;
      let user = activeSession?.user ?? null;
      let nextRefresh = activeSession?.refresh_token;

      if (!user && options.savedRefreshToken) {
        const { data: refreshed, error: refreshErr } = await sb.auth.refreshSession({
          refresh_token: options.savedRefreshToken,
        });
        if (refreshErr) {
          logSupabaseError('auth.refreshSession', refreshErr);
        }
        user = refreshed?.session?.user ?? refreshed?.user ?? null;
        nextRefresh = refreshed?.session?.refresh_token;
      }

      if (!user) {
        options.onStatusChange?.(navigator.onLine);
        return;
      }

      if (!user.email_confirmed_at) {
        await sb.auth.signOut().catch(() => undefined);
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
    const confirmed = Boolean(session?.user?.email_confirmed_at);
    if (confirmed && session?.access_token) {
      sb.realtime.setAuth(session.access_token);
    }
    if (confirmed && session?.refresh_token) {
      options.onRefreshTokenChanged?.(session.refresh_token, session.user?.id);
    }
    if ((event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') && session?.user && confirmed) {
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
  const steamPersona = String(row.steam_persona || '');
  const bronze = Number(row.steam_trophy_bronze || 0);
  const silver = Number(row.steam_trophy_silver || 0);
  const gold = Number(row.steam_trophy_gold || 0);
  const platinum = Number(row.steam_trophy_platinum || 0);
  const unlockedCount = Number(row.steam_unlocked_count || 0);
  const totalCount = Number(row.steam_total_count || 0);

  const hasSteamSummary = Boolean(
    steamPersona || bronze || silver || gold || platinum || unlockedCount || totalCount,
  );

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
    steamSummary: hasSteamSummary
      ? {
          personaName: steamPersona || String(row.username || 'Steam Player'),
          bronze,
          silver,
          gold,
          platinum,
          unlockedCount,
          totalCount,
        }
      : undefined,
    isDev: Boolean(row.is_dev),
    isAdmin: Boolean(row.is_admin),
    isBanned: Boolean(row.is_banned),
    isCloudAccount: true,
    status: (row.status as UserProfile['status']) || 'online',
    currentGame: row.current_game ? String(row.current_game) : undefined,
    termsAcceptedAt: String(row.terms_accepted_at || ''),
  };
}

export class EmailNotConfirmedError extends Error {
  readonly code = 'EMAIL_NOT_CONFIRMED';

  constructor(
    message = 'Check your inbox and click the verification link in your email before signing in.',
  ) {
    super(message);
    this.name = 'EmailNotConfirmedError';
  }
}

export type CloudSignUpResult =
  | {
      requiresEmailVerification: true;
      email: string;
      username: string;
      session?: null;
    }
  | {
      requiresEmailVerification: false;
      profile: UserProfile;
      session: Session;
      refreshToken?: string;
    };

export async function checkUsernameAvailability(
  rawUsername: string,
): Promise<{ available: boolean; reason?: string }> {
  const cleanUsername = String(rawUsername || '').trim();
  if (cleanUsername.length < 2 || cleanUsername.length > 24) {
    return {
      available: false,
      reason: 'Gamertag must be between 2 and 24 characters.',
    };
  }

  const safety = evaluateTextSafety(cleanUsername);
  if (!safety.allowed) {
    return {
      available: false,
      reason: safety.reason || 'Gamertag rejected by safety filter.',
    };
  }

  const sb = getSupabase();
  if (!sb) {
    return { available: false, reason: 'Configure config.js to enable Aether Accounts.' };
  }

  const { data: ilikeMatches, error: ilikeErr } = await sb
    .from('profiles')
    .select('id')
    .ilike('username', cleanUsername)
    .limit(1);

  if (!ilikeErr && Array.isArray(ilikeMatches) && ilikeMatches.length > 0) {
    return {
      available: false,
      reason: 'That Gamertag is already taken — choose another',
    };
  }

  // Also check via SECURITY DEFINER RPC so unauthenticated sign-up queries honor uniqueness across all accounts
  const { data: rpcAvailable, error: rpcErr } = await sb.rpc('is_username_available', {
    candidate_username: cleanUsername,
  });

  if (!rpcErr && rpcAvailable === false) {
    return {
      available: false,
      reason: 'That Gamertag is already taken — choose another',
    };
  }

  return { available: true };
}

export async function resendSignupVerificationEmail(
  rawEmail: string,
  emailRedirectTo?: string,
): Promise<void> {
  const sb = getSupabase();
  if (!sb) throw new Error('Configure config.js to enable Aether Accounts.');

  const emailCheck = validateRealEmail(rawEmail);
  if (!emailCheck.valid) {
    throw new Error(emailCheck.reason || 'Enter a valid email address.');
  }

  const { error } = await sb.auth.resend({
    type: 'signup',
    email: emailCheck.normalized,
    options: emailRedirectTo ? { emailRedirectTo } : undefined,
  });

  if (error) {
    const msg = logSupabaseError('auth.resend', error);
    throw new Error(msg);
  }
}

export async function signUpCloudAccount(params: {
  email: string;
  password: string;
  username: string;
  termsAcceptedAt: string;
  emailRedirectTo?: string;
}): Promise<CloudSignUpResult> {
  const sb = getSupabase();
  if (!sb) throw new Error('Configure config.js to enable Aether Accounts.');

  const emailCheck = validateRealEmail(params.email);
  if (!emailCheck.valid) {
    throw new Error(emailCheck.reason || 'Enter a valid email address.');
  }

  const cleanUsername = params.username.trim();
  const safety = evaluateTextSafety(cleanUsername);
  if (!safety.allowed) {
    throw new Error(safety.reason || 'Username rejected by safety filter.');
  }

  const availability = await checkUsernameAvailability(cleanUsername);
  if (!availability.available) {
    throw new Error(
      availability.reason || 'That Gamertag is already taken — choose another',
    );
  }

  const { data: authData, error: authErr } = await sb.auth.signUp({
    email: emailCheck.normalized,
    password: params.password,
    options: {
      emailRedirectTo: params.emailRedirectTo || 'http://127.0.0.1:54321',
      data: {
        username: safety.sanitizedText.trim(),
        terms_accepted_at: params.termsAcceptedAt,
      },
    },
  });

  if (authErr || !authData.user) {
    if (isUniqueViolationError(authErr)) {
      throw new Error('That Gamertag is already taken — choose another');
    }
    if (authErr && /database error saving new user/i.test(authErr.message || '')) {
      const recheck = await checkUsernameAvailability(cleanUsername).catch(() => null);
      if (recheck && !recheck.available) {
        throw new Error('That Gamertag is already taken — choose another');
      }
    }
    const msg = logSupabaseError('auth.signUp', authErr || 'Unable to create Aether Account.');
    throw new Error(msg);
  }

  // Supabase returns empty identities when signup confirmation is enabled and the email is already registered
  if (Array.isArray(authData.user.identities) && authData.user.identities.length === 0) {
    throw new Error('An Aether Account with this email already exists. Try signing in instead.');
  }

  // Email verification required before an authenticated session is issued or trusted
  if (!authData.session || !authData.session.user?.email_confirmed_at) {
    if (authData.session) {
      await sb.auth.signOut().catch(() => undefined);
    }
    return {
      requiresEmailVerification: true,
      email: authData.user.email || emailCheck.normalized,
      username: safety.sanitizedText.trim(),
      session: null,
    };
  }

  let profRow: Record<string, unknown> | null = null;
  const { data: existingProf } = await sb
    .from('profiles')
    .select('*')
    .eq('id', authData.user.id)
    .maybeSingle();

  if (existingProf) {
    profRow = existingProf as Record<string, unknown>;
  } else {
    const { data: insertedProf, error: profErr } = await sb
      .from('profiles')
      .insert({
        id: authData.user.id,
        username: safety.sanitizedText.trim(),
        terms_accepted_at: params.termsAcceptedAt,
        status: 'online',
      })
      .select('*')
      .single();

    if (profErr || !insertedProf) {
      if (isUniqueViolationError(profErr)) {
        throw new Error('That Gamertag is already taken — choose another');
      }
      const msg = logSupabaseError(
        'profiles.insert',
        profErr || 'Unable to initialize Aether Account.',
      );
      throw new Error(msg);
    }
    profRow = insertedProf as Record<string, unknown>;
  }

  return {
    requiresEmailVerification: false,
    profile: mapProfileRow(profRow, authData.user.email || emailCheck.normalized),
    session: authData.session,
    refreshToken: authData.session.refresh_token,
  };
}

async function ensureAndFetchProfileRow(
  sb: SupabaseClient,
  user: Session['user'],
  options?: { fallbackUsername?: string; fallbackTermsAcceptedAt?: string },
): Promise<UserProfile> {
  let profRow: Record<string, unknown> | null = null;
  const { data: fetchedProf, error: profErr } = await sb
    .from('profiles')
    .select('*')
    .eq('id', user.id)
    .maybeSingle();

  if (fetchedProf) {
    profRow = fetchedProf as Record<string, unknown>;
  } else if (!profErr || profErr.code === 'PGRST116') {
    const meta = (user.user_metadata || {}) as Record<string, unknown>;
    const candidateName = String(
      options?.fallbackUsername ||
        meta.username ||
        user.email?.split('@')[0] ||
        'Player',
    ).trim();
    const safety = evaluateTextSafety(candidateName);
    if (!safety.allowed) {
      throw new Error(safety.reason || 'Gamertag rejected by safety filter.');
    }

    const { data: createdProf, error: createErr } = await sb
      .from('profiles')
      .insert({
        id: user.id,
        username: safety.sanitizedText.trim(),
        terms_accepted_at: String(
          options?.fallbackTermsAcceptedAt ||
            meta.terms_accepted_at ||
            new Date().toISOString(),
        ),
        status: 'online',
      })
      .select('*')
      .single();

    if (createErr || !createdProf) {
      if (isUniqueViolationError(createErr)) {
        throw new Error('That Gamertag is already taken — choose another');
      }
      const msg = logSupabaseError(
        'profiles.insert (post-verify)',
        createErr || 'Aether Account profile initialization failed.',
      );
      throw new Error(msg);
    }
    profRow = createdProf as Record<string, unknown>;
  } else {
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
    .eq('id', user.id);
  if (statusErr) {
    logSupabaseError('profiles.update (online)', statusErr);
  }

  return mapProfileRow(
    { ...profRow, status: 'online' },
    user.email || undefined,
  );
}

export async function signInCloudAccount(
  email: string,
  password: string,
  options?: { fallbackUsername?: string; fallbackTermsAcceptedAt?: string },
): Promise<{ profile: UserProfile; session: Session; refreshToken?: string }> {
  const sb = getSupabase();
  if (!sb) throw new Error('Configure config.js to enable Aether Accounts.');

  const { data: authData, error: authErr } = await sb.auth.signInWithPassword({
    email: email.trim().toLowerCase(),
    password,
  });
  if (authErr || !authData.user) {
    const rawMsg = authErr?.message || '';
    if (/email not confirmed/i.test(rawMsg)) {
      throw new EmailNotConfirmedError(
        'Open your email and click Confirm Account to continue.',
      );
    }
    const msg = logSupabaseError('auth.signInWithPassword', authErr || 'Invalid credentials.');
    throw new Error(msg);
  }

  if (!authData.session?.user?.email_confirmed_at) {
    await sb.auth.signOut().catch(() => undefined);
    throw new EmailNotConfirmedError(
      'Open your email and click Confirm Account to continue.',
    );
  }

  const profile = await ensureAndFetchProfileRow(sb, authData.user, options);

  return {
    profile: {
      ...profile,
      email: profile.email || email.trim().toLowerCase(),
    },
    session: authData.session,
    refreshToken: authData.session?.refresh_token,
  };
}

export async function completeEmailConfirmationFromSignal(
  signal: EmailConfirmedSignalPayload,
  options?: { fallbackUsername?: string; fallbackTermsAcceptedAt?: string },
): Promise<{ profile: UserProfile; session: Session; refreshToken?: string }> {
  const sb = getSupabase();
  if (!sb) throw new Error('Configure config.js to enable Aether Accounts.');

  if (signal.error || signal.error_description) {
    throw new Error(signal.error_description || signal.error || 'Email confirmation failed.');
  }

  let session: Session | null = null;

  if (signal.access_token && signal.refresh_token) {
    const { data, error } = await sb.auth.setSession({
      access_token: signal.access_token,
      refresh_token: signal.refresh_token,
    });
    if (error) {
      const msg = logSupabaseError('auth.setSession (email signal)', error);
      throw new Error(msg);
    }
    session = data.session;
  } else if (signal.code) {
    const { data, error } = await sb.auth.exchangeCodeForSession(signal.code);
    if (error) {
      const msg = logSupabaseError('auth.exchangeCodeForSession', error);
      throw new Error(msg);
    }
    session = data.session;
  } else if (signal.token_hash) {
    const otpType =
      signal.type === 'email_change' ||
      signal.type === 'recovery' ||
      signal.type === 'invite' ||
      signal.type === 'email'
        ? signal.type
        : 'signup';
    const { data, error } = await sb.auth.verifyOtp({
      token_hash: signal.token_hash,
      type: otpType,
    });
    if (error) {
      const msg = logSupabaseError('auth.verifyOtp (email signal)', error);
      throw new Error(msg);
    }
    session = data.session;
  } else {
    throw new Error(
      'Confirmation link did not include valid verification credentials. Try Resend Email.',
    );
  }

  if (!session?.user?.email_confirmed_at) {
    await sb.auth.signOut().catch(() => undefined);
    throw new EmailNotConfirmedError(
      'Your email is not confirmed yet. Open the confirmation link in your email.',
    );
  }

  if (session.access_token) {
    sb.realtime.setAuth(session.access_token);
  }

  const profile = await ensureAndFetchProfileRow(sb, session.user, options);

  return {
    profile,
    session,
    refreshToken: session.refresh_token,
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
    activeSession.user.email_confirmed_at &&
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
    if (error || !data.user || !data.session?.user?.email_confirmed_at) {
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
    steam_persona: string;
    steam_trophy_bronze: number;
    steam_trophy_silver: number;
    steam_trophy_gold: number;
    steam_trophy_platinum: number;
    steam_unlocked_count: number;
    steam_total_count: number;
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

export async function uploadProfileMediaToCloud(
  userId: string,
  bucket: 'avatars' | 'banners',
  localMediaUrl: string,
  hintIsVideo = false,
): Promise<string> {
  const sb = getSupabase();
  if (!sb) throw new Error('Supabase not configured');
  if (!userId || !localMediaUrl) {
    throw new Error('Missing user ID or media source.');
  }
  if (/^https:\/\//i.test(localMediaUrl)) {
    return localMediaUrl;
  }

  const resp = await fetch(localMediaUrl);
  if (!resp.ok) {
    throw new Error('Unable to read selected media file for upload.');
  }
  const blob = await resp.blob();
  const maxBytes = 15 * 1024 * 1024;
  if (blob.size > maxBytes) {
    throw new Error('Selected media exceeds the 15 MB cloud profile upload limit.');
  }

  const lowerUrl = localMediaUrl.toLowerCase();
  let contentType = blob.type || '';
  let ext = 'png';
  if (contentType.includes('mp4') || lowerUrl.endsWith('.mp4')) {
    contentType = 'video/mp4';
    ext = 'mp4';
  } else if (contentType.includes('webm') || lowerUrl.endsWith('.webm')) {
    contentType = 'video/webm';
    ext = 'webm';
  } else if (contentType.includes('gif') || lowerUrl.endsWith('.gif')) {
    contentType = 'image/gif';
    ext = 'gif';
  } else if (contentType.includes('webp') || lowerUrl.endsWith('.webp')) {
    contentType = 'image/webp';
    ext = 'webp';
  } else if (
    contentType.includes('jpeg') ||
    contentType.includes('jpg') ||
    lowerUrl.endsWith('.jpg') ||
    lowerUrl.endsWith('.jpeg')
  ) {
    contentType = 'image/jpeg';
    ext = 'jpg';
  } else if (hintIsVideo) {
    contentType = 'video/mp4';
    ext = 'mp4';
  } else {
    contentType = 'image/png';
    ext = 'png';
  }

  const objectPath = `${userId}/${bucket}-${Date.now()}.${ext}`;
  const { error: uploadErr } = await sb.storage
    .from(bucket)
    .upload(objectPath, blob, { contentType, upsert: true });
  if (uploadErr) {
    const msg = logSupabaseError(`storage.upload(${bucket})`, uploadErr);
    throw new Error(msg);
  }

  const { data } = sb.storage.from(bucket).getPublicUrl(objectPath);
  if (!data?.publicUrl) {
    throw new Error('Uploaded file URL could not be resolved.');
  }
  return data.publicUrl;
}

export type ProfilesRealtimeCallbacks =
  | ((profile: UserProfile) => void)
  | {
      onUpdate?: (profile: UserProfile) => void;
      onDelete?: (deletedUserId: string) => void;
    };

export function subscribeToProfilesUpdates(
  callbacksOrOnUpdate: ProfilesRealtimeCallbacks,
  channelName = 'profiles-realtime-updates',
): () => void {
  const sb = getSupabase();
  if (!sb) return () => {};

  const callbacks =
    typeof callbacksOrOnUpdate === 'function'
      ? { onUpdate: callbacksOrOnUpdate }
      : callbacksOrOnUpdate;

  let disposed = false;
  let activeChannel: ReturnType<SupabaseClient['channel']> | null = null;

  (async () => {
    const { data } = await sb.auth.getSession();
    if (disposed) return;
    if (data.session?.access_token) {
      sb.realtime.setAuth(data.session.access_token);
    }

    const channel = sb
      .channel(channelName)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'profiles',
        },
        (payload) => {
          if (payload.new && !disposed) {
            callbacks.onUpdate?.(mapProfileRow(payload.new as Record<string, unknown>));
          }
        },
      )
      .on(
        'postgres_changes',
        {
          event: 'DELETE',
          schema: 'public',
          table: 'profiles',
        },
        (payload) => {
          if (disposed) return;
          const oldRow = (payload.old || {}) as Record<string, unknown>;
          const deletedId = oldRow.id ? String(oldRow.id) : '';
          if (deletedId) {
            callbacks.onDelete?.(deletedId);
          }
        },
      )
      .subscribe((status, err) => {
        if (status === 'CHANNEL_ERROR' && err) {
          logSupabaseError(`realtime:${channelName}`, err);
        }
      });

    if (disposed) {
      sb.removeChannel(channel).catch(() => undefined);
      return;
    }
    activeChannel = channel;
  })().catch((err) => logSupabaseError(`realtime:${channelName}:init`, err));

  return () => {
    disposed = true;
    if (activeChannel) {
      sb.removeChannel(activeChannel).catch(() => undefined);
      activeChannel = null;
    }
  };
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

export async function removeFriendRelation(
  myUserId: string,
  friendId: string,
): Promise<void> {
  const sb = getSupabase();
  if (!sb) throw new Error('Supabase not configured');
  const { error } = await sb
    .from('friendships')
    .delete()
    .or(
      `and(requester_id.eq.${myUserId},addressee_id.eq.${friendId}),and(requester_id.eq.${friendId},addressee_id.eq.${myUserId})`,
    );
  if (error) {
    const msg = logSupabaseError('removeFriendRelation', error);
    throw new Error(msg);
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
    isRetracted: Boolean(m.is_retracted),
    createdAt: String(m.created_at || new Date().toISOString()),
    expiresAt: String(m.expires_at || ''),
  };
}

function normalizeChatMessagePayload(raw: unknown): ChatMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = String(obj.id || '');
  const senderId = String(obj.senderId ?? obj.sender_id ?? '');
  const recipientId = String(obj.recipientId ?? obj.recipient_id ?? '');
  if (!id || !senderId || !recipientId) return null;

  return {
    id,
    senderId,
    recipientId,
    body: String(obj.body || ''),
    messageType:
      ((obj.messageType ?? obj.message_type) as ChatMessage['messageType']) || 'text',
    mediaUrl:
      (obj.mediaUrl ?? obj.media_url)
        ? String(obj.mediaUrl ?? obj.media_url)
        : undefined,
    storagePath:
      (obj.storagePath ?? obj.storage_path)
        ? String(obj.storagePath ?? obj.storage_path)
        : undefined,
    reactions: (obj.reactions as Record<string, string[]>) || {},
    isRetracted: Boolean(obj.isRetracted ?? obj.is_retracted),
    createdAt: String(
      obj.createdAt ?? obj.created_at ?? new Date().toISOString(),
    ),
    expiresAt: String(obj.expiresAt ?? obj.expires_at ?? ''),
  };
}

export function getDmChannelName(userA: string, userB: string): string {
  return `dm-${[userA, userB].sort().join('-')}`;
}

interface ChatRoomCallbacks {
  onInsert?: (message: ChatMessage) => void;
  onUpdate?: (message: ChatMessage) => void;
}

interface DmRoomHubEntry {
  topic: string;
  currentUserId: string;
  friendId: string;
  listeners: Set<ChatRoomCallbacks>;
  activeBroadcasts: number;
  disposed: boolean;
  channel: ReturnType<SupabaseClient['channel']> | null;
  isSubscribed: boolean;
  readyPromise: Promise<void>;
  resolveReady: () => void;
}

const dmRoomHub = new Map<string, DmRoomHubEntry>();

function cleanupDmHubEntryIfUnused(entry: DmRoomHubEntry, sb: SupabaseClient) {
  if (entry.listeners.size > 0 || entry.activeBroadcasts > 0 || entry.disposed) {
    return;
  }
  entry.disposed = true;
  if (dmRoomHub.get(entry.topic) === entry) {
    dmRoomHub.delete(entry.topic);
  }
  entry.resolveReady();
  if (entry.channel) {
    const ch = entry.channel;
    entry.channel = null;
    sb.removeChannel(ch).catch(() => undefined);
  }
}

function acquireDmHubEntry(
  sb: SupabaseClient,
  currentUserId: string,
  friendId: string,
): DmRoomHubEntry {
  const topic = getDmChannelName(currentUserId, friendId);
  const existing = dmRoomHub.get(topic);
  if (existing && !existing.disposed) {
    return existing;
  }

  let resolveReady!: () => void;
  const readyPromise = new Promise<void>((resolve) => {
    resolveReady = resolve;
  });

  const entry: DmRoomHubEntry = {
    topic,
    currentUserId,
    friendId,
    listeners: new Set(),
    activeBroadcasts: 0,
    disposed: false,
    channel: null,
    isSubscribed: false,
    readyPromise,
    resolveReady,
  };
  dmRoomHub.set(topic, entry);

  const belongsToPair = (msg: ChatMessage) =>
    (msg.senderId === entry.friendId && msg.recipientId === entry.currentUserId) ||
    (msg.senderId === entry.currentUserId && msg.recipientId === entry.friendId);

  const dispatchInsert = (msg: ChatMessage | null) => {
    if (!msg || entry.disposed || !belongsToPair(msg)) return;
    for (const listener of entry.listeners) {
      listener.onInsert?.(msg);
    }
  };

  const dispatchUpdate = (msg: ChatMessage | null) => {
    if (!msg || entry.disposed || !belongsToPair(msg)) return;
    for (const listener of entry.listeners) {
      listener.onUpdate?.(msg);
    }
  };

  (async () => {
    try {
      const { data } = await sb.auth.getSession();
      if (entry.disposed) {
        entry.resolveReady();
        return;
      }
      if (data.session?.access_token) {
        sb.realtime.setAuth(data.session.access_token);
      }

      const channel = sb
        .channel(topic, {
          config: {
            broadcast: { self: false, ack: false },
          },
        })
        .on('broadcast', { event: 'instant-message' }, (envelope) => {
          const record = envelope as Record<string, unknown> | null | undefined;
          const raw = record && 'payload' in record ? record.payload : envelope;
          dispatchInsert(normalizeChatMessagePayload(raw));
        })
        .on('broadcast', { event: 'message-updated' }, (envelope) => {
          const record = envelope as Record<string, unknown> | null | undefined;
          const raw = record && 'payload' in record ? record.payload : envelope;
          dispatchUpdate(normalizeChatMessagePayload(raw));
        })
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
              dispatchInsert(mapChatMessageRow(payload.new as Record<string, unknown>));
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
              dispatchInsert(mapChatMessageRow(payload.new as Record<string, unknown>));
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
              dispatchUpdate(mapChatMessageRow(payload.new as Record<string, unknown>));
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
              dispatchUpdate(mapChatMessageRow(payload.new as Record<string, unknown>));
            }
          },
        )
        .subscribe((status, err) => {
          if (status === 'SUBSCRIBED') {
            entry.isSubscribed = true;
            entry.resolveReady();
          } else if (
            status === 'CHANNEL_ERROR' ||
            status === 'TIMED_OUT' ||
            status === 'CLOSED'
          ) {
            if (status === 'CHANNEL_ERROR' && err) {
              logSupabaseError(`realtime:${topic}`, err);
            }
            entry.resolveReady();
          }
        });

      if (entry.disposed) {
        sb.removeChannel(channel).catch(() => undefined);
        entry.resolveReady();
        return;
      }
      entry.channel = channel;
    } catch (err) {
      logSupabaseError(`realtime:${topic}:init`, err);
      entry.resolveReady();
    }
  })();

  return entry;
}

export async function broadcastDirectMessage(message: ChatMessage): Promise<void> {
  const sb = getSupabase();
  if (!sb || !message.senderId || !message.recipientId) return;

  const entry = acquireDmHubEntry(sb, message.senderId, message.recipientId);
  entry.activeBroadcasts += 1;
  try {
    if (!entry.isSubscribed) {
      await Promise.race([
        entry.readyPromise,
        new Promise<void>((resolve) => window.setTimeout(resolve, 1500)),
      ]);
    }
    if (entry.channel) {
      await entry.channel.send({
        type: 'broadcast',
        event: 'instant-message',
        payload: message,
      });
    }
  } catch (err) {
    logSupabaseError(`broadcastDirectMessage:${entry.topic}`, err);
  } finally {
    entry.activeBroadcasts = Math.max(0, entry.activeBroadcasts - 1);
    cleanupDmHubEntryIfUnused(entry, sb);
  }
}

export async function broadcastUserNotification(message: ChatMessage): Promise<void> {
  const sb = getSupabase();
  if (!sb || !message.recipientId || message.recipientId === message.senderId) return;

  const topic = `global-notifications-${message.recipientId}`;
  let notifyChannel: ReturnType<SupabaseClient['channel']> | null = null;
  try {
    const { data } = await sb.auth.getSession();
    if (data.session?.access_token) {
      sb.realtime.setAuth(data.session.access_token);
    }

    let resolveReady!: () => void;
    const readyPromise = new Promise<void>((resolve) => {
      resolveReady = resolve;
    });

    notifyChannel = sb
      .channel(topic, {
        config: {
          broadcast: { self: false, ack: false },
        },
      })
      .subscribe((status) => {
        if (
          status === 'SUBSCRIBED' ||
          status === 'CHANNEL_ERROR' ||
          status === 'TIMED_OUT' ||
          status === 'CLOSED'
        ) {
          resolveReady();
        }
      });

    await Promise.race([
      readyPromise,
      new Promise<void>((resolve) => window.setTimeout(resolve, 1500)),
    ]);

    await notifyChannel.send({
      type: 'broadcast',
      event: 'instant-message',
      payload: message,
    });
  } catch (err) {
    logSupabaseError(`broadcastUserNotification:${topic}`, err);
  } finally {
    if (notifyChannel) {
      sb.removeChannel(notifyChannel).catch(() => undefined);
    }
  }
}

export function subscribeToGlobalNotifications(
  currentUserId: string,
  callbacks: {
    onIncomingMessage?: (message: ChatMessage) => void;
  },
): () => void {
  const sb = getSupabase();
  if (!sb || !currentUserId) return () => {};

  const channelName = `global-notifications-${currentUserId}`;
  let disposed = false;
  let activeChannel: ReturnType<SupabaseClient['channel']> | null = null;
  const seenMessageIds = new Set<string>();

  const emitOnce = (msg: ChatMessage | null) => {
    if (disposed || !msg || !msg.id) return;
    if (msg.recipientId !== currentUserId || msg.senderId === currentUserId) return;
    if (seenMessageIds.has(msg.id)) return;
    seenMessageIds.add(msg.id);
    if (seenMessageIds.size > 250) {
      const oldest = seenMessageIds.values().next().value;
      if (oldest) seenMessageIds.delete(oldest);
    }
    callbacks.onIncomingMessage?.(msg);
  };

  (async () => {
    const { data } = await sb.auth.getSession();
    if (disposed) return;
    if (data.session?.access_token) {
      sb.realtime.setAuth(data.session.access_token);
    }

    const channel = sb
      .channel(channelName, {
        config: {
          broadcast: { self: false, ack: false },
        },
      })
      .on('broadcast', { event: 'instant-message' }, (envelope) => {
        const record = envelope as Record<string, unknown> | null | undefined;
        const raw = record && 'payload' in record ? record.payload : envelope;
        emitOnce(normalizeChatMessagePayload(raw));
      })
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
            emitOnce(mapChatMessageRow(payload.new as Record<string, unknown>));
          }
        },
      )
      .subscribe((status, err) => {
        if (status === 'CHANNEL_ERROR' && err) {
          logSupabaseError(`realtime:${channelName}`, err);
        }
      });

    if (disposed) {
      sb.removeChannel(channel).catch(() => undefined);
      return;
    }
    activeChannel = channel;
  })().catch((err) => logSupabaseError(`realtime:${channelName}:init`, err));

  return () => {
    disposed = true;
    seenMessageIds.clear();
    if (activeChannel) {
      sb.removeChannel(activeChannel).catch(() => undefined);
      activeChannel = null;
    }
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

  let disposed = false;
  let activeChannel: ReturnType<SupabaseClient['channel']> | null = null;

  (async () => {
    const { data } = await sb.auth.getSession();
    if (disposed) return;
    if (data.session?.access_token) {
      sb.realtime.setAuth(data.session.access_token);
    }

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

    if (disposed) {
      sb.removeChannel(channel).catch(() => undefined);
      return;
    }
    activeChannel = channel;
  })().catch((err) => logSupabaseError(`realtime:${channelName}:init`, err));

  return () => {
    disposed = true;
    if (activeChannel) {
      sb.removeChannel(activeChannel).catch(() => undefined);
      activeChannel = null;
    }
  };
}

export function subscribeToChatRoom(
  currentUserId: string,
  friendId: string,
  _channelNameOrCallbacks: string | ChatRoomCallbacks,
  maybeCallbacks?: ChatRoomCallbacks,
): () => void {
  const sb = getSupabase();
  if (!sb || !currentUserId || !friendId) return () => {};

  const callbacks =
    typeof _channelNameOrCallbacks === 'string'
      ? maybeCallbacks || {}
      : _channelNameOrCallbacks;

  const entry = acquireDmHubEntry(sb, currentUserId, friendId);
  entry.listeners.add(callbacks);

  return () => {
    entry.listeners.delete(callbacks);
    cleanupDmHubEntryIfUnused(entry, sb);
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
  const savedMsg: ChatMessage = {
    id: data.id,
    senderId: data.sender_id,
    recipientId: data.recipient_id,
    body: data.body,
    messageType: data.message_type,
    mediaUrl: data.media_url || undefined,
    storagePath: data.storage_path || undefined,
    reactions: data.reactions || {},
    isRetracted: Boolean(data.is_retracted),
    createdAt: data.created_at,
    expiresAt: data.expires_at,
  };

  void broadcastDirectMessage(savedMsg);
  void broadcastUserNotification(savedMsg);
  return savedMsg;
}

export async function retractChatMessage(
  messageId: string,
  storagePath?: string,
): Promise<ChatMessage | null> {
  const sb = getSupabase();
  if (!sb) return null;
  const { data, error } = await sb
    .from('chat_messages')
    .update({
      is_retracted: true,
      body: '',
      media_url: null,
      storage_path: null,
    })
    .eq('id', messageId)
    .select('*')
    .single();
  if (error) {
    logSupabaseError('retractChatMessage', error);
    return null;
  }
  if (storagePath) {
    sb.storage.from('overlay-screenshots').remove([storagePath]).catch(() => undefined);
  }
  return data ? mapChatMessageRow(data as Record<string, unknown>) : null;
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

// -----------------------------------------------------------------------------
// Local "Delete for Me" message hiding persistence
// -----------------------------------------------------------------------------
export function getHiddenMessageIds(userId: string): Set<string> {
  try {
    const raw = localStorage.getItem(`aetherplay_hidden_msgs_${userId}`);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

export function hideMessageForUser(userId: string, messageId: string): Set<string> {
  const next = getHiddenMessageIds(userId);
  next.add(messageId);
  try {
    const trimmed = Array.from(next).slice(-500);
    localStorage.setItem(`aetherplay_hidden_msgs_${userId}`, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota errors
  }
  return next;
}

// -----------------------------------------------------------------------------
// Party Group Chats & Ephemeral Group Messages
// -----------------------------------------------------------------------------
export function mapPartyMessageRow(m: Record<string, unknown>): PartyMessage {
  return {
    id: String(m.id || ''),
    groupId: String(m.group_id || ''),
    senderId: String(m.sender_id || ''),
    body: String(m.body || ''),
    messageType: (m.message_type as PartyMessage['messageType']) || 'text',
    mediaUrl: m.media_url ? String(m.media_url) : undefined,
    storagePath: m.storage_path ? String(m.storage_path) : undefined,
    reactions: (m.reactions as Record<string, string[]>) || {},
    isRetracted: Boolean(m.is_retracted),
    createdAt: String(m.created_at || new Date().toISOString()),
    expiresAt: String(m.expires_at || ''),
  };
}

export async function fetchPartyGroups(myUserId: string): Promise<PartyGroup[]> {
  const sb = getSupabase();
  if (!sb || !myUserId) return [];

  const { data: myMemberships, error: memErr } = await sb
    .from('party_group_members')
    .select('group_id')
    .eq('user_id', myUserId);
  if (memErr) {
    logSupabaseError('fetchPartyGroups.memberships', memErr);
    return [];
  }
  const groupIds = Array.from(new Set((myMemberships || []).map((r) => r.group_id)));
  if (groupIds.length === 0) return [];

  const [{ data: groupRows, error: grpErr }, { data: allMembers }] = await Promise.all([
    sb
      .from('party_groups')
      .select('*')
      .in('id', groupIds)
      .order('created_at', { ascending: false }),
    sb.from('party_group_members').select('group_id, user_id').in('group_id', groupIds),
  ]);
  if (grpErr || !groupRows) {
    if (grpErr) logSupabaseError('fetchPartyGroups.groups', grpErr);
    return [];
  }

  const memberUserIds = Array.from(
    new Set((allMembers || []).map((m) => String(m.user_id))),
  );
  const { data: profRows } = memberUserIds.length
    ? await sb.from('profiles').select('*').in('id', memberUserIds)
    : { data: [] };

  const profMap = new Map(
    (profRows || []).map((p) => [String(p.id), mapProfileRow(p as Record<string, unknown>)]),
  );

  return groupRows.map((g) => {
    const members = (allMembers || [])
      .filter((m) => m.group_id === g.id)
      .map((m) => profMap.get(String(m.user_id)))
      .filter((p): p is UserProfile => Boolean(p));
    return {
      id: String(g.id),
      name: String(g.name || 'Party'),
      creatorId: String(g.creator_id),
      members,
      createdAt: String(g.created_at || new Date().toISOString()),
    };
  });
}

export async function createPartyGroup(
  name: string,
  creatorId: string,
  memberIds: string[],
): Promise<PartyGroup> {
  const sb = getSupabase();
  if (!sb) throw new Error('Supabase not configured');

  const safety = evaluateTextSafety(name);
  if (!safety.allowed) {
    throw new Error(safety.reason || 'Party name rejected by safety policy.');
  }
  const cleanName = safety.sanitizedText.trim().slice(0, 40);
  if (cleanName.length < 2) {
    throw new Error('Party name must be at least 2 characters.');
  }

  const { data: groupRow, error: grpErr } = await sb
    .from('party_groups')
    .insert({ name: cleanName, creator_id: creatorId })
    .select('*')
    .single();
  if (grpErr || !groupRow) {
    const msg = logSupabaseError('createPartyGroup', grpErr || 'Unable to create party.');
    throw new Error(msg);
  }

  const uniqueMembers = Array.from(new Set([creatorId, ...memberIds].filter(Boolean)));
  const { error: memErr } = await sb.from('party_group_members').insert(
    uniqueMembers.map((uid) => ({ group_id: groupRow.id, user_id: uid })),
  );
  if (memErr) {
    const msg = logSupabaseError('createPartyGroup.members', memErr);
    throw new Error(msg);
  }

  const { data: profRows } = await sb
    .from('profiles')
    .select('*')
    .in('id', uniqueMembers);

  return {
    id: String(groupRow.id),
    name: String(groupRow.name),
    creatorId: String(groupRow.creator_id),
    members: (profRows || []).map((p) => mapProfileRow(p as Record<string, unknown>)),
    createdAt: String(groupRow.created_at || new Date().toISOString()),
  };
}

export async function leavePartyGroup(groupId: string, userId: string): Promise<void> {
  const sb = getSupabase();
  if (!sb) return;
  const { error } = await sb
    .from('party_group_members')
    .delete()
    .eq('group_id', groupId)
    .eq('user_id', userId);
  if (error) logSupabaseError('leavePartyGroup', error);
}

export async function fetchPartyMessages(groupId: string): Promise<PartyMessage[]> {
  const sb = getSupabase();
  if (!sb || !groupId) return [];
  const nowIso = new Date().toISOString();

  const { data, error } = await sb
    .from('party_messages')
    .select('*')
    .eq('group_id', groupId)
    .gt('expires_at', nowIso)
    .order('created_at', { ascending: true });
  if (error) {
    logSupabaseError('fetchPartyMessages', error);
    return [];
  }
  return (data || []).map((m) => mapPartyMessageRow(m as Record<string, unknown>));
}

export async function sendPartyMessage(params: {
  groupId: string;
  senderId: string;
  body: string;
  messageType: 'text' | 'gif' | 'screenshot';
  mediaUrl?: string;
  screenshotDataUrl?: string;
}): Promise<PartyMessage> {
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
    .from('party_messages')
    .insert({
      group_id: params.groupId,
      sender_id: params.senderId,
      body: check.sanitizedText,
      message_type: params.messageType,
      media_url: finalMediaUrl,
      storage_path: storagePath,
      expires_at: expiresAt,
    })
    .select('*')
    .single();

  if (error || !data) {
    const msg = logSupabaseError('sendPartyMessage', error || 'Message failed to send.');
    throw new Error(msg);
  }
  return mapPartyMessageRow(data as Record<string, unknown>);
}

export async function retractPartyMessage(
  messageId: string,
  storagePath?: string,
): Promise<PartyMessage | null> {
  const sb = getSupabase();
  if (!sb) return null;
  const { data, error } = await sb
    .from('party_messages')
    .update({
      is_retracted: true,
      body: '',
      media_url: null,
      storage_path: null,
    })
    .eq('id', messageId)
    .select('*')
    .single();
  if (error) {
    logSupabaseError('retractPartyMessage', error);
    return null;
  }
  if (storagePath) {
    sb.storage.from('overlay-screenshots').remove([storagePath]).catch(() => undefined);
  }
  return data ? mapPartyMessageRow(data as Record<string, unknown>) : null;
}

export async function togglePartyReaction(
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
    .from('party_messages')
    .update({ reactions: next })
    .eq('id', messageId);
  if (error) logSupabaseError('togglePartyReaction', error);
  return next;
}

export function subscribeToPartyRoom(
  groupId: string,
  channelName: string,
  callbacks: {
    onInsert?: (message: PartyMessage) => void;
    onUpdate?: (message: PartyMessage) => void;
  },
): () => void {
  const sb = getSupabase();
  if (!sb || !groupId) return () => {};

  let disposed = false;
  let activeChannel: ReturnType<SupabaseClient['channel']> | null = null;

  (async () => {
    const { data } = await sb.auth.getSession();
    if (disposed) return;
    if (data.session?.access_token) {
      sb.realtime.setAuth(data.session.access_token);
    }

    const channel = sb
      .channel(channelName)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'party_messages',
          filter: `group_id=eq.${groupId}`,
        },
        (payload) => {
          if (payload.new && !disposed) {
            callbacks.onInsert?.(mapPartyMessageRow(payload.new as Record<string, unknown>));
          }
        },
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'party_messages',
          filter: `group_id=eq.${groupId}`,
        },
        (payload) => {
          if (payload.new && !disposed) {
            callbacks.onUpdate?.(mapPartyMessageRow(payload.new as Record<string, unknown>));
          }
        },
      )
      .subscribe((status, err) => {
        if (status === 'CHANNEL_ERROR' && err) {
          logSupabaseError(`realtime:${channelName}`, err);
        }
      });

    if (disposed) {
      sb.removeChannel(channel).catch(() => undefined);
      return;
    }
    activeChannel = channel;
  })().catch((err) => logSupabaseError(`realtime:${channelName}:init`, err));

  return () => {
    disposed = true;
    if (activeChannel) {
      sb.removeChannel(activeChannel).catch(() => undefined);
      activeChannel = null;
    }
  };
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

export async function syncUserWishlistToCloud(
  userId: string,
  wishlist: WishlistItem[],
): Promise<void> {
  const sb = getSupabase();
  if (!sb || !userId) return;

  const { data: sessionData } = await sb.auth.getSession();
  if (sessionData?.session?.user?.id !== userId) return;

  const { error: delErr } = await sb
    .from('wishlist_items')
    .delete()
    .eq('user_id', userId);
  if (delErr) {
    logSupabaseError('syncUserWishlistToCloud.delete', delErr);
    return;
  }

  const deduped = new Map<string, WishlistItem>();
  for (const item of wishlist) {
    const cleanTitle = String(item.title || '').trim().slice(0, 120);
    if (!cleanTitle) continue;
    if (!deduped.has(cleanTitle.toLowerCase())) {
      deduped.set(cleanTitle.toLowerCase(), { ...item, title: cleanTitle });
    }
  }
  const rows = Array.from(deduped.values())
    .slice(0, 50)
    .map((item) => ({
      user_id: userId,
      title: item.title,
      cover_url: item.coverUrl?.startsWith('https://') ? item.coverUrl : '',
      steam_app_id: item.steamAppId || null,
      source: item.source === 'steam' ? 'steam' : 'manual',
    }));

  if (rows.length === 0) return;
  const { error: insErr } = await sb.from('wishlist_items').insert(rows);
  if (insErr) logSupabaseError('syncUserWishlistToCloud.insert', insErr);
}

export async function fetchUserPinnedGames(userId: string): Promise<ExeGame[]> {
  const sb = getSupabase();
  if (!sb || !userId) return [];
  const { data, error } = await sb
    .from('pinned_games')
    .select('*')
    .eq('user_id', userId)
    .order('sort_order', { ascending: true });
  if (error) {
    logSupabaseError('fetchUserPinnedGames', error);
    return [];
  }
  return (data || []).map((r, idx) => ({
    id: String(r.id || `cloud-game-${idx}`),
    title: String(r.title || 'Game'),
    exePath: '',
    directory: '',
    coverUrl: String(r.cover_url || ''),
    heroUrl: String(r.cover_url || ''),
    playtimeHours: Number(r.playtime_hours || 0),
    pinned: idx < 4,
    addedAt: r.created_at ? new Date(r.created_at).getTime() : Date.now(),
  }));
}

export async function syncUserPinnedGamesToCloud(
  userId: string,
  games: ExeGame[],
): Promise<void> {
  const sb = getSupabase();
  if (!sb || !userId) return;

  const { data: sessionData } = await sb.auth.getSession();
  if (sessionData?.session?.user?.id !== userId) return;

  const { error: delErr } = await sb
    .from('pinned_games')
    .delete()
    .eq('user_id', userId);
  if (delErr) {
    logSupabaseError('syncUserPinnedGamesToCloud.delete', delErr);
    return;
  }

  const ordered = [...games]
    .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)))
    .slice(0, 24);
  if (ordered.length === 0) return;

  const rows = ordered.map((g, idx) => ({
    user_id: userId,
    title: String(g.title || 'Game').slice(0, 120),
    cover_url: g.coverUrl?.startsWith('https://') ? g.coverUrl : '',
    playtime_hours: Number((g.playtimeHours || 0).toFixed(1)),
    sort_order: idx,
  }));

  const { error: insErr } = await sb.from('pinned_games').insert(rows);
  if (insErr) logSupabaseError('syncUserPinnedGamesToCloud.insert', insErr);
}

export async function deleteOwnCloudAccount(): Promise<void> {
  const sb = getSupabase();
  if (!sb) return;
  const { error } = await sb.rpc('delete_own_account');
  if (error) {
    const msg = logSupabaseError('deleteOwnCloudAccount', error);
    await sb.auth.signOut().catch(() => undefined);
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
