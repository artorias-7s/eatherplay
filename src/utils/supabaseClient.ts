import { createClient, Session, SupabaseClient } from '@supabase/supabase-js';
import { APP_CONFIG, isSupabaseConfigured } from '../config';
import { normalizeProfileEffect } from '../components/ProfileEffectFrame';
import { readLocalMediaBytes, type EmailConfirmedSignalPayload } from './platformBridge';
import {
  ChatMessage,
  ExeGame,
  FriendRecord,
  PartyGroup,
  PartyMessage,
  ProfileEffectId,
  UserProfile,
  WishlistItem,
} from '../types/launcher';
import {
  evaluateTextSafety,
  isAllowedSafeGifUrl,
  validateRealEmail,
} from './safetyModeration';
import {
  formatGamertagUnlockDate,
  getGamertagCooldownStatus,
  recordGamertagChangeTimestamp,
} from './gamertagCooldown';

const TRANSIENT_WARN_COOLDOWN_MS = 30_000;
const lastTransientWarnAt = new Map<string, number>();

function isBrowserOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function isTransientNetworkError(err: unknown): boolean {
  const text = (() => {
    if (err instanceof Error) return `${err.name} ${err.message}`;
    if (typeof err === 'object' && err !== null) {
      const obj = err as { message?: unknown; details?: unknown; code?: unknown };
      return `${String(obj.message || '')} ${String(obj.details || '')} ${String(obj.code || '')}`;
    }
    return String(err || '');
  })();
  return /failed to fetch|networkerror|network request failed|load failed|aborterror|socket closed|1006|connection closed|timed_out|err_network|err_internet_disconnected/i.test(
    text,
  );
}

function logSupabaseError(operation: string, err: unknown): string {
  const message =
    err instanceof Error
      ? err.message
      : typeof err === 'object' && err !== null && 'message' in err
        ? String((err as { message: unknown }).message)
        : String(err || 'Unknown Supabase error');

  if (isBrowserOffline() || isTransientNetworkError(err)) {
    const now = Date.now();
    const last = lastTransientWarnAt.get(operation) || 0;
    if (now - last >= TRANSIENT_WARN_COOLDOWN_MS) {
      lastTransientWarnAt.set(operation, now);
      console.warn(`[Supabase] ${operation} transient network issue: ${message}`);
    }
    return message;
  }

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
    console.warn(
      '[Supabase] Client unavailable: missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY in environment',
    );
    return null;
  }
  try {
    return createClient(APP_CONFIG.supabaseUrl, APP_CONFIG.supabaseAnonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: true,
      },
      realtime: {
        heartbeatIntervalMs: 25_000,
        reconnectAfterMs: (tries: number) =>
          Math.min(1000 * Math.pow(2, Math.max(0, tries - 1)), 30_000),
      },
    });
  } catch (err) {
    logSupabaseError('client initialization', err);
    return null;
  }
}

let client: SupabaseClient | null = createConfiguredClient();
let cachedAccessToken: string | null = null;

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
    if (isBrowserOffline()) {
      if (!disposed) options.onStatusChange?.(false);
      return;
    }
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
    if (isBrowserOffline()) {
      options.onStatusChange?.(false);
      return;
    }
    try {
      const { data: sessionData, error: sessionErr } = await sb.auth.getSession();
      if (sessionErr) {
        logSupabaseError('auth.getSession', sessionErr);
      }
      if (sessionData?.session?.access_token) {
        cachedAccessToken = sessionData.session.access_token;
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
        if (refreshed?.session?.access_token) {
          cachedAccessToken = refreshed.session.access_token;
        }
        user = refreshed?.user ?? null;
        nextRefresh = refreshed?.session?.refresh_token;
      }

      if (!user) {
        options.onStatusChange?.(!isBrowserOffline());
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
    if (session?.access_token) {
      cachedAccessToken = session.access_token;
      sb.realtime.setAuth(session.access_token);
    }
    if (session?.refresh_token) {
      options.onRefreshTokenChanged?.(session.refresh_token, session.user?.id);
    }
    if ((event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') && session?.user) {
      activeUserId = session.user.id;
      markOnline(session.user.id).catch(() => undefined);
    } else if (event === 'SIGNED_OUT') {
      cachedAccessToken = null;
      activeUserId = null;
    }
  });

  const handleOnline = () => {
    if (disposed) return;
    try {
      sb.realtime.connect();
    } catch {
    }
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

  const cleanAvatarUrl = (() => {
    const raw = typeof row.avatar_url === 'string' ? row.avatar_url.trim() : '';
    if (!raw) return '';
    const lower = raw.toLowerCase();
    if (
      lower === 'null' ||
      lower === 'undefined' ||
      lower.startsWith('blob:') ||
      lower.startsWith('media://')
    ) {
      return '';
    }
    return raw;
  })();
  const cleanBannerUrl = (() => {
    const raw = typeof row.banner_url === 'string' ? row.banner_url.trim() : '';
    if (!raw) return '';
    const lower = raw.toLowerCase();
    if (
      lower === 'null' ||
      lower === 'undefined' ||
      lower.startsWith('blob:') ||
      lower.startsWith('media://')
    ) {
      return '';
    }
    return raw;
  })();
  const inferredAvatarVideo =
    Boolean(row.avatar_is_video) ||
    /\.(mp4|webm|mov|m4v)(\?|#|$)/i.test(cleanAvatarUrl);

  return {
    id: String(row.id || ''),
    username: String(row.username || 'Player'),
    usernameChangedAt: row.username_changed_at
      ? String(row.username_changed_at)
      : undefined,
    tagCode: String(row.tag_code || '#00001'),
    email: email || (row.email ? String(row.email) : undefined),
    avatarUrl: cleanAvatarUrl,
    avatarIsVideo: inferredAvatarVideo,
    bannerUrl: cleanBannerUrl,
    accentColor: String(row.accent_color || '#3B82F6'),
    profileEffect: normalizeProfileEffect(row.profile_effect),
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
  constructor(
    message = 'Please verify your email first — click the link in your inbox, then press Continue.',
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
    }
  | {
      requiresEmailVerification: false;
      profile: UserProfile;
      refreshToken?: string;
      session?: Session | null;
    };

export async function checkUsernameAvailability(
  rawUsername: string,
  excludeUserId?: string,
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
    return {
      available: false,
      reason: 'Configure Supabase environment variables to enable Aether Accounts.',
    };
  }

  let ilikeQuery = sb.from('profiles').select('id').ilike('username', cleanUsername);
  if (excludeUserId) {
    ilikeQuery = ilikeQuery.neq('id', excludeUserId);
  }
  const { data: ilikeMatches, error: ilikeErr } = await ilikeQuery.limit(1);

  if (!ilikeErr && Array.isArray(ilikeMatches) && ilikeMatches.length > 0) {
    return {
      available: false,
      reason: 'That Gamertag is already taken — choose another',
    };
  }

  const rpcAttempt = excludeUserId
    ? await sb.rpc('is_username_available', {
        candidate_username: cleanUsername,
        exclude_user_id: excludeUserId,
      })
    : await sb.rpc('is_username_available', {
        candidate_username: cleanUsername,
      });

  if (rpcAttempt.error && excludeUserId) {
    const legacyRpc = await sb.rpc('is_username_available', {
      candidate_username: cleanUsername,
    });
    if (!legacyRpc.error && legacyRpc.data === false) {
      return { available: false, reason: 'That Gamertag is already taken — choose another' };
    }
  } else if (!rpcAttempt.error && rpcAttempt.data === false) {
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
  if (!sb) throw new Error('Configure Supabase environment variables to enable Aether Accounts.');

  const emailCheck = validateRealEmail(rawEmail);
  if (!emailCheck.valid) {
    throw new Error(emailCheck.reason || 'Enter a valid email address.');
  }

  const { error } = await sb.auth.resend({
    type: 'signup',
    email: emailCheck.normalized,
    ...(emailRedirectTo ? { options: { emailRedirectTo } } : {}),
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
  if (!sb) throw new Error('Configure Supabase environment variables to enable Aether Accounts.');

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
      ...(params.emailRedirectTo ? { emailRedirectTo: params.emailRedirectTo } : {}),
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

  if (Array.isArray(authData.user.identities) && authData.user.identities.length === 0) {
    throw new Error('An Aether Account with this email already exists. Try signing in instead.');
  }

  if (!authData.session || !authData.session.user?.email_confirmed_at) {
    return {
      requiresEmailVerification: true,
      email: authData.user.email || emailCheck.normalized,
      username: safety.sanitizedText.trim(),
    };
  }
  if (authData.session.access_token) {
    cachedAccessToken = authData.session.access_token;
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
    refreshToken: authData.session.refresh_token,
    session: authData.session,
  };
}

export async function signInCloudAccount(
  email: string,
  password: string,
  options?: { fallbackUsername?: string; fallbackTermsAcceptedAt?: string },
): Promise<{ profile: UserProfile; refreshToken?: string; session?: Session | null }> {
  const sb = getSupabase();
  if (!sb) throw new Error('Configure Supabase environment variables to enable Aether Accounts.');

  const { data: authData, error: authErr } = await sb.auth.signInWithPassword({
    email: email.trim().toLowerCase(),
    password,
  });
  if (authErr || !authData.user) {
    const rawMsg = authErr?.message || '';
    if (/email not confirmed/i.test(rawMsg)) {
      throw new EmailNotConfirmedError();
    }
    const msg = logSupabaseError('auth.signInWithPassword', authErr || 'Invalid credentials.');
    throw new Error(msg);
  }
  if (authData.session?.access_token) {
    cachedAccessToken = authData.session.access_token;
  }

  let profRow: Record<string, unknown> | null = null;
  const { data: fetchedProf, error: profErr } = await sb
    .from('profiles')
    .select('*')
    .eq('id', authData.user.id)
    .maybeSingle();

  if (fetchedProf) {
    profRow = fetchedProf as Record<string, unknown>;
  } else if (!profErr || profErr.code === 'PGRST116') {
    const meta = (authData.user.user_metadata || {}) as Record<string, unknown>;
    const candidateName = String(
      options?.fallbackUsername ||
        meta.username ||
        authData.user.email?.split('@')[0] ||
        'Player',
    ).trim();
    const safety = evaluateTextSafety(candidateName);
    if (!safety.allowed) {
      throw new Error(safety.reason || 'Gamertag rejected by safety filter.');
    }

    const { data: createdProf, error: createErr } = await sb
      .from('profiles')
      .insert({
        id: authData.user.id,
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
    .eq('id', authData.user.id);
  if (statusErr) {
    logSupabaseError('profiles.update (online)', statusErr);
  }

  return {
    profile: mapProfileRow(
      { ...profRow, status: 'online' },
      authData.user.email || email.trim().toLowerCase(),
    ),
    refreshToken: authData.session?.refresh_token,
    session: authData.session,
  };
}

export async function completeEmailConfirmationFromSignal(
  signal: EmailConfirmedSignalPayload,
  options?: { fallbackUsername?: string; fallbackTermsAcceptedAt?: string },
): Promise<{ profile: UserProfile; refreshToken?: string; session: Session | null }> {
  const sb = getSupabase();
  if (!sb) throw new Error('Configure Supabase environment variables to enable Aether Accounts.');

  if (signal.error) {
    throw new Error(
      signal.error_description || signal.error || 'Email confirmation failed.',
    );
  }

  let session: Session | null = null;

  if (signal.access_token && signal.refresh_token) {
    const { data, error } = await sb.auth.setSession({
      access_token: signal.access_token,
      refresh_token: signal.refresh_token,
    });
    if (error) {
      throw new Error(logSupabaseError('auth.setSession', error));
    }
    session = data.session;
  } else if (signal.code) {
    const { data, error } = await sb.auth.exchangeCodeForSession(signal.code);
    if (error) {
      throw new Error(logSupabaseError('auth.exchangeCodeForSession', error));
    }
    session = data.session;
  } else if (signal.token_hash) {
    const otpType =
      signal.type === 'email' ||
      signal.type === 'signup' ||
      signal.type === 'invite' ||
      signal.type === 'magiclink' ||
      signal.type === 'recovery' ||
      signal.type === 'email_change'
        ? signal.type
        : 'signup';
    const { data, error } = await sb.auth.verifyOtp({
      token_hash: signal.token_hash,
      type: otpType,
    });
    if (error) {
      throw new Error(logSupabaseError('auth.verifyOtp', error));
    }
    session = data.session;
  }

  if (!session?.user) {
    const { data: current } = await sb.auth.getSession();
    session = current?.session ?? null;
  }

  if (!session?.user) {
    throw new EmailNotConfirmedError(
      'Unable to complete email confirmation. Please click the verification link again or sign in.',
    );
  }
  if (session.access_token) {
    cachedAccessToken = session.access_token;
  }

  const user = session.user;
  if (!user.email_confirmed_at) {
    throw new EmailNotConfirmedError();
  }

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
      throw new Error(
        logSupabaseError(
          'profiles.insert (email confirmation)',
          createErr || 'Aether Account initialization failed.',
        ),
      );
    }
    profRow = createdProf as Record<string, unknown>;
  } else {
    throw new Error(logSupabaseError('profiles.select (email confirmation)', profErr));
  }

  if (profRow.is_banned) {
    await sb.auth.signOut();
    throw new Error('This Aether Account has been suspended for safety policy violations.');
  }

  await sb
    .from('profiles')
    .update({ status: 'online', last_seen_at: new Date().toISOString() })
    .eq('id', user.id);

  return {
    profile: mapProfileRow({ ...profRow, status: 'online' }, user.email || undefined),
    refreshToken: session.refresh_token,
    session,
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
    username_changed_at: string | null;
    avatar_url: string;
    avatar_is_video: boolean;
    banner_url: string;
    accent_color: string;
    profile_effect: ProfileEffectId;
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

  let usernameActuallyChanged = false;
  let nextUsernameChangedAt: string | undefined;

  if (patch.username !== undefined) {
    const clean = patch.username.trim();
    if (clean.length < 2 || clean.length > 24) {
      throw new Error('Gamertag must be between 2 and 24 characters.');
    }
    const check = evaluateTextSafety(clean);
    if (!check.allowed) throw new Error(check.reason);
    const sanitizedUsername = check.sanitizedText.trim();

    const { data: currentRow } = await sb
      .from('profiles')
      .select('username, username_changed_at')
      .eq('id', userId)
      .maybeSingle();

    const existingUsername = String(
      (currentRow as { username?: string } | null)?.username || '',
    ).trim();
    const existingChangedAt = (currentRow as { username_changed_at?: string | null } | null)
      ?.username_changed_at;

    usernameActuallyChanged =
      !existingUsername ||
      existingUsername.toLowerCase() !== sanitizedUsername.toLowerCase();

    if (usernameActuallyChanged) {
      const cooldown = getGamertagCooldownStatus({
        id: userId,
        usernameChangedAt: existingChangedAt ? String(existingChangedAt) : undefined,
      });
      if (cooldown.locked) {
        const unlockDate = formatGamertagUnlockDate(cooldown.nextAvailableAt);
        throw new Error(
          `Gamertag can only be edited once every 30 days. Next change available ${unlockDate ? `on ${unlockDate}` : `in ${cooldown.remainingDays} days`}.`,
        );
      }
      nextUsernameChangedAt = new Date().toISOString();
      patch.username_changed_at = nextUsernameChangedAt;
    }

    patch.username = sanitizedUsername;
  }
  if (patch.bio !== undefined) {
    const check = evaluateTextSafety(patch.bio);
    if (!check.allowed) throw new Error(check.reason);
    patch.bio = check.sanitizedText;
  }

  let { data, error } = await sb
    .from('profiles')
    .update({ ...patch, last_seen_at: new Date().toISOString() })
    .eq('id', userId)
    .select('*')
    .single();

  if (
    error &&
    (error.code === 'PGRST204' ||
      /profile_effect|username_changed_at/i.test(error.message || ''))
  ) {
    const fallbackPatch = { ...patch };
    if (/profile_effect/i.test(error.message || '')) {
      delete fallbackPatch.profile_effect;
    }
    if (/username_changed_at/i.test(error.message || '')) {
      delete fallbackPatch.username_changed_at;
    }
    if (error.code === 'PGRST204' && Object.keys(fallbackPatch).length === Object.keys(patch).length) {
      delete fallbackPatch.profile_effect;
      delete fallbackPatch.username_changed_at;
    }
    const retry = await sb
      .from('profiles')
      .update({ ...fallbackPatch, last_seen_at: new Date().toISOString() })
      .eq('id', userId)
      .select('*')
      .single();
    data = retry.data;
    error = retry.error;
  }

  if (error || !data) {
    if (isUniqueViolationError(error)) {
      throw new Error('That Gamertag is already taken — choose another.');
    }
    const msg = logSupabaseError('profiles.update', error || 'Profile update failed');
    throw new Error(msg);
  }
  if (usernameActuallyChanged && nextUsernameChangedAt) {
    recordGamertagChangeTimestamp(userId, nextUsernameChangedAt);
  }
  const mapped = mapProfileRow(data);
  if (patch.profile_effect !== undefined && !('profile_effect' in data)) {
    mapped.profileEffect = patch.profile_effect;
  }
  if (nextUsernameChangedAt && !mapped.usernameChangedAt) {
    mapped.usernameChangedAt = nextUsernameChangedAt;
  }
  return mapped;
}

export async function uploadProfileMediaToCloud(
  userId: string,
  bucket: 'avatars' | 'banners',
  localMediaUrl: string,
  hintIsVideo = false,
): Promise<string> {
  const sb = getSupabase();
  if (!sb) throw new Error('Supabase is not configured in this build.');
  if (!userId || !localMediaUrl) {
    throw new Error('Missing user ID or media source.');
  }
  if (/^https:\/\//i.test(localMediaUrl)) {
    return localMediaUrl;
  }
  const lowerInput = localMediaUrl.toLowerCase();
  if (lowerInput === 'null' || lowerInput === 'undefined') {
    throw new Error('Invalid media URL selected.');
  }

  const { data: sessionData } = await sb.auth.getSession();
  if (!sessionData?.session?.user) {
    throw new Error('Your Aether Account session expired. Please sign in again to upload media.');
  }

  const maxBytes = 15 * 1024 * 1024;
  let uploadPayload: Blob;
  let detectedType = '';

  const lowerUrl = localMediaUrl.toLowerCase();
  if (localMediaUrl.startsWith('media://')) {
    const ipcFile = await readLocalMediaBytes(localMediaUrl);
    if (ipcFile && ipcFile.bytes && ipcFile.bytes.byteLength > 0) {
      if (ipcFile.bytes.byteLength > maxBytes) {
        throw new Error('Selected media exceeds the 15 MB cloud profile upload limit.');
      }
      detectedType = ipcFile.mimeType || '';
      const copied = new Uint8Array(ipcFile.bytes.byteLength);
      copied.set(ipcFile.bytes);
      uploadPayload = new Blob([copied.buffer], {
        type: detectedType || 'application/octet-stream',
      });
    } else {
      throw new Error('Unable to read local media file via desktop bridge.');
    }
  } else {
    let resp: Response;
    try {
      resp = await fetch(localMediaUrl);
    } catch {
      throw new Error('Unable to read selected media file for upload.');
    }
    if (!resp.ok) {
      throw new Error('Unable to read selected media file for upload.');
    }
    uploadPayload = await resp.blob();
    if (uploadPayload.size > maxBytes) {
      throw new Error('Selected media exceeds the 15 MB cloud profile upload limit.');
    }
    detectedType = uploadPayload.type || '';
  }

  let contentType = detectedType;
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
    .upload(objectPath, uploadPayload, { contentType, upsert: true });
  if (uploadErr) {
    const rawMsg = logSupabaseError(`storage.upload(${bucket})`, uploadErr);
    if (/bucket not found/i.test(rawMsg)) {
      throw new Error(
        `Supabase Storage bucket "${bucket}" does not exist. Run supabase/schema.sql to create it.`,
      );
    }
    if (/row-level security|policy|unauthorized|jwt/i.test(rawMsg)) {
      throw new Error(
        'Cloud upload rejected by storage permissions. Sign out and back in, then retry.',
      );
    }
    throw new Error(rawMsg);
  }

  const { data } = sb.storage.from(bucket).getPublicUrl(objectPath);
  if (!data?.publicUrl) {
    throw new Error('Uploaded file URL could not be resolved.');
  }
  return `${data.publicUrl}?v=${Date.now()}`;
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

export interface LivePresenceEntry {
  status: 'online' | 'in_game' | 'offline';
  currentGame?: string;
}

export interface LivePresenceSnapshot {
  ready: boolean;
  map: Record<string, LivePresenceEntry>;
}

interface PresenceListenerRecord {
  trackSelf: boolean;
  onChange: (snapshot: LivePresenceSnapshot) => void;
}

interface AetherPresenceHubState {
  userId: string;
  channel: ReturnType<SupabaseClient['channel']> | null;
  subscribed: boolean;
  disposed: boolean;
  listeners: Set<PresenceListenerRecord>;
  desiredStatus: 'online' | 'in-game';
  desiredGame: string | null;
  lastSnapshot: LivePresenceSnapshot;
}

let aetherPresenceHub: AetherPresenceHubState | null = null;

function parsePresenceSnapshot(
  channel: ReturnType<SupabaseClient['channel']>,
): LivePresenceSnapshot {
  const rawState = channel.presenceState() as Record<string, unknown[]>;
  const map: Record<string, LivePresenceEntry> = {};

  for (const [key, metas] of Object.entries(rawState || {})) {
    if (!Array.isArray(metas) || key.startsWith('observer-')) continue;
    for (const rawMeta of metas) {
      if (!rawMeta || typeof rawMeta !== 'object') continue;
      const meta = rawMeta as Record<string, unknown>;
      const uid = String(meta.user_id ?? key).trim();
      if (!uid || uid.startsWith('observer-')) continue;

      const rawStatus = String(meta.status ?? 'online').toLowerCase();
      const rawGame = meta.current_game ? String(meta.current_game).trim() : '';
      const normalizedStatus: LivePresenceEntry['status'] =
        rawStatus === 'in-game' || rawStatus === 'in_game'
          ? 'in_game'
          : rawStatus === 'offline'
            ? 'offline'
            : 'online';

      const prev = map[uid];
      if (!prev || (normalizedStatus === 'in_game' && prev.status !== 'in_game')) {
        map[uid] = {
          status: normalizedStatus,
          currentGame: normalizedStatus === 'in_game' && rawGame ? rawGame : undefined,
        };
      }
    }
  }

  return { ready: true, map };
}

function shouldTrackSelfInPresence(hub: AetherPresenceHubState): boolean {
  for (const listener of hub.listeners) {
    if (listener.trackSelf) return true;
  }
  return false;
}

function notifyPresenceListeners(hub: AetherPresenceHubState) {
  for (const listener of hub.listeners) {
    listener.onChange(hub.lastSnapshot);
  }
}

export function applyLivePresenceToProfile(
  profile: UserProfile,
  snapshot: LivePresenceSnapshot,
): UserProfile {
  if (!snapshot.ready) return profile;
  const live = snapshot.map[profile.id];
  if (!live) {
    return {
      ...profile,
      status: 'offline',
      currentGame: undefined,
    };
  }
  return {
    ...profile,
    status: live.status,
    currentGame: live.status === 'in_game' ? live.currentGame : undefined,
  };
}

export function subscribeToAetherPresence(
  currentUserId: string,
  onChange: (snapshot: LivePresenceSnapshot) => void,
  options?: { trackSelf?: boolean },
): () => void {
  const sb = getSupabase();
  if (!sb || !currentUserId) return () => {};

  const trackSelf = Boolean(options?.trackSelf);
  if (aetherPresenceHub && aetherPresenceHub.userId !== currentUserId) {
    void teardownAetherPresence();
  }

  let hub = aetherPresenceHub;
  if (!hub || hub.disposed) {
    const presenceKey = trackSelf ? currentUserId : `observer-${currentUserId}`;
    hub = {
      userId: currentUserId,
      channel: null,
      subscribed: false,
      disposed: false,
      listeners: new Set(),
      desiredStatus: 'online',
      desiredGame: null,
      lastSnapshot: { ready: false, map: {} },
    };
    aetherPresenceHub = hub;

    (async () => {
      const { data } = await sb.auth.getSession();
      if (!hub || hub.disposed) return;
      if (data.session?.access_token) {
        cachedAccessToken = data.session.access_token;
        sb.realtime.setAuth(data.session.access_token);
      }

      const channel = sb.channel('aether-presence', {
        config: {
          presence: { key: presenceKey },
        },
      });

      const handleSync = () => {
        if (!hub || hub.disposed) return;
        hub.lastSnapshot = parsePresenceSnapshot(channel);
        notifyPresenceListeners(hub);
      };

      channel
        .on('presence', { event: 'sync' }, handleSync)
        .on('presence', { event: 'join' }, handleSync)
        .on('presence', { event: 'leave' }, handleSync)
        .subscribe((status, err) => {
          if (!hub || hub.disposed) return;
          if (status === 'SUBSCRIBED') {
            hub.subscribed = true;
            if (shouldTrackSelfInPresence(hub)) {
              channel
                .track({
                  user_id: hub.userId,
                  status: hub.desiredStatus,
                  current_game:
                    hub.desiredStatus === 'in-game' ? hub.desiredGame : null,
                })
                .catch((trackErr) =>
                  logSupabaseError('aether-presence:track', trackErr),
                );
            }
            handleSync();
          } else if (
            status === 'CHANNEL_ERROR' ||
            status === 'TIMED_OUT' ||
            status === 'CLOSED'
          ) {
            hub.subscribed = false;
            if (status === 'CHANNEL_ERROR' && err) {
              logSupabaseError('realtime:aether-presence', err);
            }
          }
        });

      if (hub.disposed) {
        sb.removeChannel(channel).catch(() => undefined);
        return;
      }
      hub.channel = channel;
    })().catch((err) => logSupabaseError('realtime:aether-presence:init', err));
  }

  const record: PresenceListenerRecord = { trackSelf, onChange };
  hub.listeners.add(record);
  if (hub.lastSnapshot.ready) {
    onChange(hub.lastSnapshot);
  }
  if (trackSelf && hub.subscribed && hub.channel) {
    hub.channel
      .track({
        user_id: hub.userId,
        status: hub.desiredStatus,
        current_game: hub.desiredStatus === 'in-game' ? hub.desiredGame : null,
      })
      .catch(() => undefined);
  }

  return () => {
    if (!hub) return;
    hub.listeners.delete(record);
    if (hub.listeners.size === 0) {
      hub.disposed = true;
      if (aetherPresenceHub === hub) {
        aetherPresenceHub = null;
      }
      if (hub.channel) {
        hub.channel.untrack().catch(() => undefined);
        sb.removeChannel(hub.channel).catch(() => undefined);
        hub.channel = null;
      }
    }
  };
}

export async function updateAetherPresence(
  status: 'online' | 'in-game',
  currentGame?: string | null,
): Promise<void> {
  const hub = aetherPresenceHub;
  if (!hub || hub.disposed) return;
  hub.desiredStatus = status;
  hub.desiredGame = status === 'in-game' ? currentGame || null : null;

  if (hub.subscribed && hub.channel && shouldTrackSelfInPresence(hub)) {
    try {
      await hub.channel.track({
        user_id: hub.userId,
        status: hub.desiredStatus,
        current_game: hub.desiredGame,
      });
    } catch (err) {
      logSupabaseError('updateAetherPresence', err);
    }
  }
}

export async function teardownAetherPresence(): Promise<void> {
  const sb = getSupabase();
  const hub = aetherPresenceHub;
  aetherPresenceHub = null;
  if (!hub) return;
  hub.disposed = true;
  hub.listeners.clear();
  if (hub.channel) {
    try {
      await hub.channel.untrack();
    } catch {
    }
    if (sb) {
      await sb.removeChannel(hub.channel).catch(() => undefined);
    }
    hub.channel = null;
  }
}

export function markProfileOfflineKeepalive(userId: string): void {
  if (!userId || !cachedAccessToken || !isSupabaseConfigured()) return;
  try {
    void fetch(
      `${APP_CONFIG.supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}`,
      {
        method: 'PATCH',
        keepalive: true,
        headers: {
          apikey: APP_CONFIG.supabaseAnonKey,
          Authorization: `Bearer ${cachedAccessToken}`,
          'Content-Type': 'application/json',
          Prefer: 'return=minimal',
        },
        body: JSON.stringify({
          status: 'offline',
          current_game: null,
          last_seen_at: new Date().toISOString(),
        }),
      },
    ).catch(() => undefined);
  } catch {
  }
}

export async function searchNonDevUsers(query: string): Promise<UserProfile[]> {
  const sb = getSupabase();
  if (!sb || isBrowserOffline()) return [];
  const check = evaluateTextSafety(query);
  if (!check.allowed) throw new Error(check.reason);

  const term = query.trim();
  if (!term) return [];

  try {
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
  } catch (err) {
    logSupabaseError('searchNonDevUsers', err);
    return [];
  }
}

export async function fetchFriendsAndInvites(
  myUserId: string,
): Promise<FriendRecord[]> {
  const sb = getSupabase();
  if (!sb || !myUserId || isBrowserOffline()) return [];

  try {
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
  } catch (err) {
    logSupabaseError('fetchFriendsAndInvites', err);
    return [];
  }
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

export function subscribeToIncomingFriendRequests(
  myUserId: string,
  callbacks: {
    onChanged?: () => void;
  },
  channelSuffix = 'global',
): () => void {
  const sb = getSupabase();
  if (!sb || !myUserId) return () => {};

  const channelName = `incoming-friendships-${myUserId}-${channelSuffix}`;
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
          event: '*',
          schema: 'public',
          table: 'friendships',
          filter: `addressee_id=eq.${myUserId}`,
        },
        () => {
          if (!disposed) callbacks.onChanged?.();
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
  const body = String(m.body || '');
  const messageType = (m.message_type as ChatMessage['messageType']) || 'text';
  const mediaUrl = m.media_url ? String(m.media_url) : undefined;
  const isRetracted =
    Boolean(m.is_retracted) || (messageType === 'text' && body === '' && !mediaUrl);
  return {
    id: String(m.id || ''),
    senderId: String(m.sender_id || ''),
    recipientId: String(m.recipient_id || ''),
    body,
    messageType,
    mediaUrl,
    storagePath: m.storage_path ? String(m.storage_path) : undefined,
    reactions: (m.reactions as Record<string, string[]>) || {},
    isRetracted,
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

export type ChatActivityKind = 'typing' | 'choosing_gif' | 'idle';

export interface ChatActivityEvent {
  userId: string;
  kind: ChatActivityKind;
  groupId?: string;
  timestamp: number;
}

export interface RetractMessageResult<T> {
  ok: boolean;
  mode: 'retracted' | 'deleted' | 'failed';
  message?: T | null;
  error?: string;
}

interface ChatRoomCallbacks {
  onInsert?: (message: ChatMessage) => void;
  onUpdate?: (message: ChatMessage) => void;
  onDelete?: (messageId: string) => void;
  onActivity?: (activity: ChatActivityEvent) => void;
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
      if (msg.isRetracted) {
        listener.onUpdate?.(msg);
      } else {
        listener.onInsert?.(msg);
      }
    }
  };

  const dispatchUpdate = (msg: ChatMessage | null) => {
    if (!msg || entry.disposed || !belongsToPair(msg)) return;
    for (const listener of entry.listeners) {
      listener.onUpdate?.(msg);
    }
  };

  const dispatchDelete = (messageId: string) => {
    if (!messageId || entry.disposed) return;
    for (const listener of entry.listeners) {
      listener.onDelete?.(messageId);
    }
  };

  const dispatchActivity = (raw: unknown) => {
    if (!raw || typeof raw !== 'object' || entry.disposed) return;
    const obj = raw as Record<string, unknown>;
    const userId = String(obj.userId ?? obj.user_id ?? '');
    const rawKind = String(obj.kind || '');
    if (
      userId !== entry.friendId ||
      (rawKind !== 'typing' && rawKind !== 'choosing_gif' && rawKind !== 'idle')
    ) {
      return;
    }
    const ev: ChatActivityEvent = {
      userId,
      kind: rawKind,
      timestamp: Number(obj.timestamp || Date.now()),
    };
    for (const listener of entry.listeners) {
      listener.onActivity?.(ev);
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
        .on('broadcast', { event: 'message-deleted' }, (envelope) => {
          const record = envelope as Record<string, unknown> | null | undefined;
          const raw = (record && 'payload' in record ? record.payload : envelope) as
            | Record<string, unknown>
            | null
            | undefined;
          const messageId = String(raw?.messageId ?? raw?.id ?? '');
          if (messageId) dispatchDelete(messageId);
        })
        .on('broadcast', { event: 'dm-activity' }, (envelope) => {
          const record = envelope as Record<string, unknown> | null | undefined;
          const raw = record && 'payload' in record ? record.payload : envelope;
          dispatchActivity(raw);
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
        .on(
          'postgres_changes',
          {
            event: 'DELETE',
            schema: 'public',
            table: 'chat_messages',
          },
          (payload) => {
            const oldRow = (payload.old || {}) as Record<string, unknown>;
            const deletedId = String(oldRow.id || '');
            if (deletedId) {
              dispatchDelete(deletedId);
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
            entry.isSubscribed = false;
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

export async function broadcastDirectMessageUpdate(message: ChatMessage): Promise<void> {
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
        event: 'message-updated',
        payload: message,
      });
    }
  } catch (err) {
    logSupabaseError(`broadcastDirectMessageUpdate:${entry.topic}`, err);
  } finally {
    entry.activeBroadcasts = Math.max(0, entry.activeBroadcasts - 1);
    cleanupDmHubEntryIfUnused(entry, sb);
  }
}

export async function broadcastDirectMessageDelete(
  senderId: string,
  recipientId: string,
  messageId: string,
): Promise<void> {
  const sb = getSupabase();
  if (!sb || !senderId || !recipientId || !messageId) return;

  const entry = acquireDmHubEntry(sb, senderId, recipientId);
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
        event: 'message-deleted',
        payload: { messageId },
      });
    }
  } catch {
  } finally {
    entry.activeBroadcasts = Math.max(0, entry.activeBroadcasts - 1);
    cleanupDmHubEntryIfUnused(entry, sb);
  }
}

export async function broadcastDmActivity(
  senderId: string,
  friendId: string,
  kind: ChatActivityKind,
): Promise<void> {
  const sb = getSupabase();
  if (!sb || !senderId || !friendId) return;
  const entry = dmRoomHub.get(getDmChannelName(senderId, friendId));
  if (!entry || entry.disposed || !entry.channel || !entry.isSubscribed) return;
  try {
    await entry.channel.send({
      type: 'broadcast',
      event: 'dm-activity',
      payload: {
        userId: senderId,
        kind,
        timestamp: Date.now(),
      },
    });
  } catch {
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
  if (!sb || !userId || isBrowserOffline()) return null;
  try {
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
  } catch (err) {
    logSupabaseError('fetchUserProfileById', err);
    return null;
  }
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
  if (!sb || isBrowserOffline()) return [];
  const nowIso = new Date().toISOString();

  try {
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
  } catch (err) {
    logSupabaseError('fetchEphemeralMessages', err);
    return [];
  }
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
  participants?: { senderId: string; recipientId: string },
): Promise<RetractMessageResult<ChatMessage>> {
  const sb = getSupabase();
  if (!sb) return { ok: false, mode: 'failed', error: 'Supabase not configured.' };

  const removeScreenshot = () => {
    if (storagePath) {
      sb.storage.from('overlay-screenshots').remove([storagePath]).catch(() => undefined);
    }
  };

  // 1. Primary path: soft-retract via is_retracted = true
  const { data: updateData, error: updateErr } = await sb
    .from('chat_messages')
    .update({
      is_retracted: true,
      body: '',
      media_url: null,
      storage_path: null,
    })
    .eq('id', messageId)
    .select('*')
    .maybeSingle();

  if (!updateErr && updateData) {
    removeScreenshot();
    const mapped = mapChatMessageRow(updateData as Record<string, unknown>);
    mapped.isRetracted = true;
    void broadcastDirectMessageUpdate(mapped);
    return { ok: true, mode: 'retracted', message: mapped };
  }

  if (updateErr) {
    logSupabaseError('retractChatMessage.update', updateErr);
  }

  // 2. Fallback path: hard DELETE if UPDATE policy/column is unavailable
  const { data: deletedRows, error: deleteErr } = await sb
    .from('chat_messages')
    .delete()
    .eq('id', messageId)
    .select('id');

  if (!deleteErr && Array.isArray(deletedRows) && deletedRows.length > 0) {
    removeScreenshot();
    if (participants) {
      void broadcastDirectMessageDelete(
        participants.senderId,
        participants.recipientId,
        messageId,
      );
    }
    return { ok: true, mode: 'deleted', message: null };
  }

  if (deleteErr) {
    logSupabaseError('retractChatMessage.delete', deleteErr);
  }

  // 3. Fallback if remote DB lacks is_retracted column and DELETE is disallowed
  const errMsg = String(updateErr?.message || '');
  if (
    updateErr?.code === '42703' ||
    /is_retracted/i.test(errMsg) ||
    /schema cache/i.test(errMsg)
  ) {
    const { data: legacyData, error: legacyErr } = await sb
      .from('chat_messages')
      .update({
        body: '',
        media_url: null,
        storage_path: null,
      })
      .eq('id', messageId)
      .select('*')
      .maybeSingle();

    if (!legacyErr && legacyData) {
      removeScreenshot();
      const mapped = mapChatMessageRow(legacyData as Record<string, unknown>);
      mapped.isRetracted = true;
      void broadcastDirectMessageUpdate(mapped);
      return { ok: true, mode: 'retracted', message: mapped };
    }
  }

  return {
    ok: false,
    mode: 'failed',
    error:
      deleteErr?.message ||
      updateErr?.message ||
      'Unable to unsend message (blocked by database policy).',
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
  }
  return next;
}

export const PARTY_MESSAGE_COLUMNS =
  'id, group_id, sender_id, content, gif_url, screenshot_url, is_retracted, created_at';

export function getPartyChannelName(groupId: string): string {
  return `party-${groupId}`;
}

export function mapPartyMessageRow(m: Record<string, unknown>): PartyMessage {
  const content = String(m.content ?? m.body ?? '');
  const gifUrl = m.gif_url
    ? String(m.gif_url)
    : m.gifUrl
      ? String(m.gifUrl)
      : m.message_type === 'gif' && m.media_url
        ? String(m.media_url)
        : undefined;
  const screenshotUrl = m.screenshot_url
    ? String(m.screenshot_url)
    : m.screenshotUrl
      ? String(m.screenshotUrl)
      : m.message_type === 'screenshot' && m.media_url
        ? String(m.media_url)
        : undefined;
  const messageType: PartyMessage['messageType'] = screenshotUrl
    ? 'screenshot'
    : gifUrl
      ? 'gif'
      : 'text';
  const createdAt = String(m.created_at ?? m.createdAt ?? new Date().toISOString());
  const createdMs = Date.parse(createdAt);
  const expiresAt = Number.isNaN(createdMs)
    ? new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
    : new Date(createdMs + 24 * 60 * 60 * 1000).toISOString();

  return {
    id: String(m.id || ''),
    groupId: String(m.group_id ?? m.groupId ?? ''),
    senderId: String(m.sender_id ?? m.senderId ?? ''),
    content,
    body: content,
    messageType,
    gifUrl,
    screenshotUrl,
    mediaUrl: screenshotUrl || gifUrl || undefined,
    reactions: (m.reactions as Record<string, string[]>) || {},
    isRetracted:
      Boolean(m.is_retracted ?? m.isRetracted) ||
      (messageType === 'text' && content === '' && !gifUrl && !screenshotUrl),
    createdAt,
    expiresAt,
  };
}

function normalizePartyMessagePayload(raw: unknown): PartyMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = String(r.id || '');
  const groupId = String(r.groupId ?? r.group_id ?? '');
  const senderId = String(r.senderId ?? r.sender_id ?? '');
  if (!id || !groupId || !senderId) return null;

  const content = String(r.content ?? r.body ?? '');
  const rawGifUrl = r.gifUrl ?? r.gif_url;
  const rawScreenshotUrl = r.screenshotUrl ?? r.screenshot_url;
  const fallbackMedia = r.mediaUrl ?? r.media_url;
  const rawType = r.messageType ?? r.message_type;

  const gifUrl = rawGifUrl
    ? String(rawGifUrl)
    : rawType === 'gif' && fallbackMedia
      ? String(fallbackMedia)
      : undefined;
  const screenshotUrl = rawScreenshotUrl
    ? String(rawScreenshotUrl)
    : rawType === 'screenshot' && fallbackMedia
      ? String(fallbackMedia)
      : undefined;
  const messageType: PartyMessage['messageType'] = screenshotUrl
    ? 'screenshot'
    : gifUrl
      ? 'gif'
      : 'text';
  const createdAt = String(r.createdAt ?? r.created_at ?? new Date().toISOString());
  const createdMs = Date.parse(createdAt);
  const expiresAt = String(
    r.expiresAt ??
      r.expires_at ??
      new Date((Number.isNaN(createdMs) ? Date.now() : createdMs) + 24 * 60 * 60 * 1000).toISOString(),
  );

  return {
    id,
    groupId,
    senderId,
    content,
    body: content,
    messageType,
    gifUrl,
    screenshotUrl,
    mediaUrl: screenshotUrl || gifUrl || undefined,
    reactions: (r.reactions as Record<string, string[]>) || {},
    isRetracted: Boolean(r.isRetracted ?? r.is_retracted),
    createdAt,
    expiresAt,
  };
}

export interface PartyRoomCallbacks {
  onInsert?: (message: PartyMessage) => void;
  onUpdate?: (message: PartyMessage) => void;
  onDelete?: (messageId: string) => void;
  onReaction?: (messageId: string, reactions: Record<string, string[]>) => void;
  onMembersChanged?: () => void;
  onActivity?: (activity: ChatActivityEvent) => void;
}

interface PartyRoomHubEntry {
  topic: string;
  groupId: string;
  listeners: Set<PartyRoomCallbacks>;
  activeBroadcasts: number;
  disposed: boolean;
  channel: ReturnType<SupabaseClient['channel']> | null;
  isSubscribed: boolean;
  readyPromise: Promise<void>;
  resolveReady: () => void;
}

const partyRoomHub = new Map<string, PartyRoomHubEntry>();

function cleanupPartyHubEntryIfUnused(entry: PartyRoomHubEntry, sb: SupabaseClient) {
  if (entry.disposed) return;
  if (entry.listeners.size > 0 || entry.activeBroadcasts > 0) return;

  entry.disposed = true;
  if (partyRoomHub.get(entry.topic) === entry) {
    partyRoomHub.delete(entry.topic);
  }
  if (entry.channel) {
    sb.removeChannel(entry.channel).catch(() => undefined);
    entry.channel = null;
  }
}

function acquirePartyHubEntry(sb: SupabaseClient, groupId: string): PartyRoomHubEntry {
  const topic = getPartyChannelName(groupId);
  const existing = partyRoomHub.get(topic);
  if (existing && !existing.disposed) {
    return existing;
  }

  let resolveReady!: () => void;
  const readyPromise = new Promise<void>((resolve) => {
    resolveReady = resolve;
  });

  const entry: PartyRoomHubEntry = {
    topic,
    groupId,
    listeners: new Set(),
    activeBroadcasts: 0,
    disposed: false,
    channel: null,
    isSubscribed: false,
    readyPromise,
    resolveReady,
  };
  partyRoomHub.set(topic, entry);

  const dispatchInsert = (msg: PartyMessage | null) => {
    if (!msg || entry.disposed || msg.groupId !== entry.groupId) return;
    for (const listener of entry.listeners) {
      if (msg.isRetracted) {
        listener.onUpdate?.(msg);
      } else {
        listener.onInsert?.(msg);
      }
    }
  };

  const dispatchUpdate = (msg: PartyMessage | null) => {
    if (!msg || entry.disposed || msg.groupId !== entry.groupId) return;
    for (const listener of entry.listeners) {
      listener.onUpdate?.(msg);
    }
  };

  const dispatchDelete = (messageId: string) => {
    if (!messageId || entry.disposed) return;
    for (const listener of entry.listeners) {
      listener.onDelete?.(messageId);
    }
  };

  const dispatchReaction = (messageId: string, reactions: Record<string, string[]>) => {
    if (!messageId || entry.disposed) return;
    for (const listener of entry.listeners) {
      listener.onReaction?.(messageId, reactions);
    }
  };

  const dispatchMembersChanged = () => {
    if (entry.disposed) return;
    for (const listener of entry.listeners) {
      listener.onMembersChanged?.();
    }
  };

  const dispatchActivity = (raw: unknown) => {
    if (!raw || typeof raw !== 'object' || entry.disposed) return;
    const obj = raw as Record<string, unknown>;
    const userId = String(obj.userId ?? obj.user_id ?? '');
    const msgGroupId = String(obj.groupId ?? obj.group_id ?? '');
    const rawKind = String(obj.kind || '');
    if (
      !userId ||
      msgGroupId !== entry.groupId ||
      (rawKind !== 'typing' && rawKind !== 'choosing_gif' && rawKind !== 'idle')
    ) {
      return;
    }
    const ev: ChatActivityEvent = {
      userId,
      groupId: msgGroupId,
      kind: rawKind,
      timestamp: Number(obj.timestamp || Date.now()),
    };
    for (const listener of entry.listeners) {
      listener.onActivity?.(ev);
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
        .on('broadcast', { event: 'party-message' }, (envelope) => {
          const record = envelope as Record<string, unknown> | null | undefined;
          const raw = record && 'payload' in record ? record.payload : envelope;
          dispatchInsert(normalizePartyMessagePayload(raw));
        })
        .on('broadcast', { event: 'party-reaction' }, (envelope) => {
          const record = envelope as Record<string, unknown> | null | undefined;
          const raw = (record && 'payload' in record ? record.payload : envelope) as
            | Record<string, unknown>
            | null
            | undefined;
          if (!raw) return;
          const msgGroupId = String(raw.groupId ?? raw.group_id ?? '');
          const messageId = String(raw.messageId ?? raw.message_id ?? '');
          if (msgGroupId !== entry.groupId || !messageId) return;
          dispatchReaction(
            messageId,
            (raw.reactions as Record<string, string[]>) || {},
          );
        })
        .on('broadcast', { event: 'party-activity' }, (envelope) => {
          const record = envelope as Record<string, unknown> | null | undefined;
          const raw = record && 'payload' in record ? record.payload : envelope;
          dispatchActivity(raw);
        })
        .on('broadcast', { event: 'party-message-deleted' }, (envelope) => {
          const record = envelope as Record<string, unknown> | null | undefined;
          const raw = (record && 'payload' in record ? record.payload : envelope) as
            | Record<string, unknown>
            | null
            | undefined;
          const msgGroupId = String(raw?.groupId ?? raw?.group_id ?? '');
          const messageId = String(raw?.messageId ?? raw?.id ?? '');
          if (msgGroupId === entry.groupId && messageId) {
            dispatchDelete(messageId);
          }
        })
        .on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'party_messages',
            filter: `group_id=eq.${groupId}`,
          },
          (payload) => {
            if (payload.new) {
              dispatchInsert(mapPartyMessageRow(payload.new as Record<string, unknown>));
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
            if (payload.new) {
              dispatchUpdate(mapPartyMessageRow(payload.new as Record<string, unknown>));
            }
          },
        )
        .on(
          'postgres_changes',
          {
            event: 'DELETE',
            schema: 'public',
            table: 'party_messages',
          },
          (payload) => {
            const oldRow = (payload.old || {}) as Record<string, unknown>;
            const deletedId = String(oldRow.id || '');
            if (deletedId) {
              dispatchDelete(deletedId);
            }
          },
        )
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'party_group_members',
            filter: `group_id=eq.${groupId}`,
          },
          () => {
            dispatchMembersChanged();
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
            entry.isSubscribed = false;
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

export async function broadcastPartyMessage(message: PartyMessage): Promise<void> {
  const sb = getSupabase();
  if (!sb || !message.groupId || !message.senderId) return;

  const entry = acquirePartyHubEntry(sb, message.groupId);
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
        event: 'party-message',
        payload: message,
      });
    }
  } catch (err) {
    logSupabaseError(`broadcastPartyMessage:${entry.topic}`, err);
  } finally {
    entry.activeBroadcasts = Math.max(0, entry.activeBroadcasts - 1);
    cleanupPartyHubEntryIfUnused(entry, sb);
  }
}

export async function broadcastPartyMessageDelete(
  groupId: string,
  messageId: string,
): Promise<void> {
  const sb = getSupabase();
  if (!sb || !groupId || !messageId) return;

  const entry = acquirePartyHubEntry(sb, groupId);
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
        event: 'party-message-deleted',
        payload: { groupId, messageId },
      });
    }
  } catch {
  } finally {
    entry.activeBroadcasts = Math.max(0, entry.activeBroadcasts - 1);
    cleanupPartyHubEntryIfUnused(entry, sb);
  }
}

export async function broadcastPartyActivity(
  senderId: string,
  groupId: string,
  kind: ChatActivityKind,
): Promise<void> {
  const sb = getSupabase();
  if (!sb || !senderId || !groupId) return;
  const entry = partyRoomHub.get(getPartyChannelName(groupId));
  if (!entry || entry.disposed || !entry.channel || !entry.isSubscribed) return;
  try {
    await entry.channel.send({
      type: 'broadcast',
      event: 'party-activity',
      payload: {
        userId: senderId,
        groupId,
        kind,
        timestamp: Date.now(),
      },
    });
  } catch {
  }
}

export async function fetchPartyGroups(myUserId: string): Promise<PartyGroup[]> {
  const sb = getSupabase();
  if (!sb || !myUserId || isBrowserOffline()) return [];

  try {
    const { data: myMemberships, error: memErr } = await sb
      .from('party_group_members')
      .select('group_id, party_groups(id, name, creator_id, created_at)')
      .eq('user_id', myUserId);

    if (memErr) {
      logSupabaseError('fetchPartyGroups.memberships', memErr);
      return [];
    }

  const groupRecordMap = new Map<string, Record<string, unknown>>();
  for (const row of myMemberships || []) {
    const rawGroup = (row as Record<string, unknown>).party_groups;
    const joined = Array.isArray(rawGroup) ? rawGroup[0] : rawGroup;
    if (joined && typeof joined === 'object') {
      const grp = joined as Record<string, unknown>;
      const id = String(grp.id || row.group_id || '');
      if (id) groupRecordMap.set(id, grp);
    }
  }

  const groupIds = Array.from(groupRecordMap.keys());
  if (groupIds.length === 0) return [];

  const { data: allMembers, error: allMemErr } = await sb
    .from('party_group_members')
    .select('group_id, user_id')
    .in('group_id', groupIds);

  if (allMemErr) {
    logSupabaseError('fetchPartyGroups.allMembers', allMemErr);
  }

  const memberUserIds = Array.from(
    new Set([
      myUserId,
      ...(allMembers || []).map((m) => String(m.user_id)).filter(Boolean),
    ]),
  );

  const { data: profRows } = memberUserIds.length
    ? await sb.from('profiles').select('*').in('id', memberUserIds)
    : { data: [] };

  const profMap = new Map(
    (profRows || []).map((p) => [String(p.id), mapProfileRow(p as Record<string, unknown>)]),
  );

  return Array.from(groupRecordMap.values())
    .sort((a, b) =>
      String(b.created_at || '').localeCompare(String(a.created_at || '')),
    )
    .map((g) => {
      const gid = String(g.id);
      const memberIdsForGroup = Array.from(
        new Set(
          (allMembers || [])
            .filter((m) => String(m.group_id) === gid)
            .map((m) => String(m.user_id)),
        ),
      );
      if (!memberIdsForGroup.includes(myUserId)) {
        memberIdsForGroup.unshift(myUserId);
      }
      const members = memberIdsForGroup
        .map((uid) => profMap.get(uid))
        .filter((p): p is UserProfile => Boolean(p));

      return {
        id: gid,
        name: String(g.name || 'Party'),
        creatorId: String(g.creator_id || ''),
        members,
        createdAt: String(g.created_at || new Date().toISOString()),
      };
    });
  } catch (err) {
    logSupabaseError('fetchPartyGroups', err);
    return [];
  }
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
    .select('id, name, creator_id, created_at')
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

  const profMap = new Map(
    (profRows || []).map((p) => [String(p.id), mapProfileRow(p as Record<string, unknown>)]),
  );

  return {
    id: String(groupRow.id),
    name: String(groupRow.name),
    creatorId: String(groupRow.creator_id),
    members: uniqueMembers
      .map((uid) => profMap.get(uid))
      .filter((p): p is UserProfile => Boolean(p)),
    createdAt: String(groupRow.created_at || new Date().toISOString()),
  };
}

export async function addPartyGroupMembers(
  groupId: string,
  memberIds: string[],
): Promise<UserProfile[]> {
  const sb = getSupabase();
  if (!sb) throw new Error('Supabase not configured');

  const uniqueIds = Array.from(new Set(memberIds.filter(Boolean)));
  if (!groupId || uniqueIds.length === 0) return [];

  const { error } = await sb
    .from('party_group_members')
    .upsert(
      uniqueIds.map((uid) => ({ group_id: groupId, user_id: uid })),
      { onConflict: 'group_id,user_id', ignoreDuplicates: true },
    );
  if (error) {
    const msg = logSupabaseError('addPartyGroupMembers', error);
    throw new Error(msg);
  }

  const { data: profRows } = await sb
    .from('profiles')
    .select('*')
    .in('id', uniqueIds);

  return (profRows || []).map((p) => mapProfileRow(p as Record<string, unknown>));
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
  if (!sb || !groupId || isBrowserOffline()) return [];
  const cutoffIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  try {
    const { data, error } = await sb
      .from('party_messages')
      .select(PARTY_MESSAGE_COLUMNS)
      .eq('group_id', groupId)
      .gte('created_at', cutoffIso)
      .order('created_at', { ascending: true });

    if (error) {
      logSupabaseError('fetchPartyMessages', error);
      return [];
    }
    return (data || []).map((m) => mapPartyMessageRow(m as Record<string, unknown>));
  } catch (err) {
    logSupabaseError('fetchPartyMessages', err);
    return [];
  }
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

  let gifUrl: string | null = null;
  let screenshotUrl: string | null = null;

  if (params.messageType === 'gif') {
    if (!params.mediaUrl || !isAllowedSafeGifUrl(params.mediaUrl)) {
      throw new Error('Only G/PG-rated GIPHY/Tenor GIFs are allowed.');
    }
    gifUrl = params.mediaUrl;
  } else if (params.messageType === 'screenshot') {
    if (!params.screenshotDataUrl) {
      throw new Error('Screenshot must come from the built-in overlay capture.');
    }
    const blob = await (await fetch(params.screenshotDataUrl)).blob();
    const storagePath = `${params.senderId}/${Date.now()}.jpg`;
    const { error: uploadErr } = await sb.storage
      .from('overlay-screenshots')
      .upload(storagePath, blob, { contentType: 'image/jpeg', upsert: false });
    if (uploadErr) throw new Error(uploadErr.message);

    const { data: signed } = await sb.storage
      .from('overlay-screenshots')
      .createSignedUrl(storagePath, 60 * 60 * 24);
    screenshotUrl = signed?.signedUrl || null;
  }

  const { data, error } = await sb
    .from('party_messages')
    .insert({
      group_id: params.groupId,
      sender_id: params.senderId,
      content: check.sanitizedText,
      gif_url: gifUrl,
      screenshot_url: screenshotUrl,
      is_retracted: false,
    })
    .select(PARTY_MESSAGE_COLUMNS)
    .single();

  if (error || !data) {
    const msg = logSupabaseError('sendPartyMessage', error || 'Message failed to send.');
    throw new Error(msg);
  }

  const savedMsg = mapPartyMessageRow(data as Record<string, unknown>);
  void broadcastPartyMessage(savedMsg);
  return savedMsg;
}

function extractOverlayScreenshotPath(url?: string): string | null {
  if (!url) return null;
  const marker = '/overlay-screenshots/';
  const idx = url.indexOf(marker);
  if (idx < 0) return null;
  const rawPath = url.slice(idx + marker.length).split('?')[0];
  return rawPath ? decodeURIComponent(rawPath) : null;
}

export async function retractPartyMessage(
  messageId: string,
  groupId?: string,
  screenshotUrl?: string,
): Promise<RetractMessageResult<PartyMessage>> {
  const sb = getSupabase();
  if (!sb) return { ok: false, mode: 'failed', error: 'Supabase not configured.' };

  const removeScreenshot = () => {
    const storagePath = extractOverlayScreenshotPath(screenshotUrl);
    if (storagePath) {
      sb.storage.from('overlay-screenshots').remove([storagePath]).catch(() => undefined);
    }
  };

  const { data: updateData, error: updateErr } = await sb
    .from('party_messages')
    .update({
      is_retracted: true,
      content: '',
      gif_url: null,
      screenshot_url: null,
    })
    .eq('id', messageId)
    .select(PARTY_MESSAGE_COLUMNS)
    .maybeSingle();

  if (!updateErr && updateData) {
    removeScreenshot();
    const retractedMsg = mapPartyMessageRow(updateData as Record<string, unknown>);
    retractedMsg.isRetracted = true;
    if (!retractedMsg.groupId && groupId) {
      retractedMsg.groupId = groupId;
    }
    void broadcastPartyMessage(retractedMsg);
    return { ok: true, mode: 'retracted', message: retractedMsg };
  }

  if (updateErr) {
    logSupabaseError('retractPartyMessage.update', updateErr);
  }

  const { data: deletedRows, error: deleteErr } = await sb
    .from('party_messages')
    .delete()
    .eq('id', messageId)
    .select('id');

  if (!deleteErr && Array.isArray(deletedRows) && deletedRows.length > 0) {
    removeScreenshot();
    if (groupId) {
      void broadcastPartyMessageDelete(groupId, messageId);
    }
    return { ok: true, mode: 'deleted', message: null };
  }

  if (deleteErr) {
    logSupabaseError('retractPartyMessage.delete', deleteErr);
  }

  const errMsg = String(updateErr?.message || '');
  if (
    updateErr?.code === '42703' ||
    /is_retracted/i.test(errMsg) ||
    /schema cache/i.test(errMsg)
  ) {
    const { data: legacyData, error: legacyErr } = await sb
      .from('party_messages')
      .update({
        content: '',
        gif_url: null,
        screenshot_url: null,
      })
      .eq('id', messageId)
      .select(PARTY_MESSAGE_COLUMNS)
      .maybeSingle();

    if (!legacyErr && legacyData) {
      removeScreenshot();
      const retractedMsg = mapPartyMessageRow(legacyData as Record<string, unknown>);
      retractedMsg.isRetracted = true;
      if (!retractedMsg.groupId && groupId) {
        retractedMsg.groupId = groupId;
      }
      void broadcastPartyMessage(retractedMsg);
      return { ok: true, mode: 'retracted', message: retractedMsg };
    }
  }

  return {
    ok: false,
    mode: 'failed',
    error:
      deleteErr?.message ||
      updateErr?.message ||
      'Unable to unsend message (blocked by database policy).',
  };
}

export async function togglePartyReaction(
  messageId: string,
  groupId: string,
  userId: string,
  emoji: string,
  currentReactions: Record<string, string[]>,
): Promise<Record<string, string[]>> {
  const sb = getSupabase();
  const existing = currentReactions[emoji] || [];
  const nextUsers = existing.includes(userId)
    ? existing.filter((id) => id !== userId)
    : [...existing, userId];

  const next = { ...currentReactions };
  if (nextUsers.length === 0) delete next[emoji];
  else next[emoji] = nextUsers;

  if (!sb || !groupId) return next;

  const entry = acquirePartyHubEntry(sb, groupId);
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
        event: 'party-reaction',
        payload: { messageId, groupId, reactions: next },
      });
    }
  } catch (err) {
    logSupabaseError(`togglePartyReaction:${entry.topic}`, err);
  } finally {
    entry.activeBroadcasts = Math.max(0, entry.activeBroadcasts - 1);
    cleanupPartyHubEntryIfUnused(entry, sb);
  }

  return next;
}

export function subscribeToPartyRoom(
  groupId: string,
  channelNameOrCallbacks: string | PartyRoomCallbacks,
  maybeCallbacks?: PartyRoomCallbacks,
): () => void {
  const sb = getSupabase();
  if (!sb || !groupId) return () => {};

  const callbacks =
    typeof channelNameOrCallbacks === 'string'
      ? maybeCallbacks || {}
      : channelNameOrCallbacks;

  const entry = acquirePartyHubEntry(sb, groupId);
  entry.listeners.add(callbacks);

  return () => {
    entry.listeners.delete(callbacks);
    cleanupPartyHubEntryIfUnused(entry, sb);
  };
}

export function subscribeToUserPartiesRealtime(
  currentUserId: string,
  channelName: string,
  onChanged: () => void,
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
          event: '*',
          schema: 'public',
          table: 'party_group_members',
          filter: `user_id=eq.${currentUserId}`,
        },
        () => {
          if (!disposed) onChanged();
        },
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'party_groups',
        },
        () => {
          if (!disposed) onChanged();
        },
      )
      .on(
        'postgres_changes',
        {
          event: 'DELETE',
          schema: 'public',
          table: 'party_groups',
        },
        () => {
          if (!disposed) onChanged();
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
  if (!sb || isBrowserOffline()) return [];
  try {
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
  } catch (err) {
    logSupabaseError('fetchUserWishlist', err);
    return [];
  }
}

export async function syncUserWishlistToCloud(
  userId: string,
  wishlist: WishlistItem[],
): Promise<void> {
  const sb = getSupabase();
  if (!sb || !userId || isBrowserOffline()) return;

  try {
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
  } catch (err) {
    logSupabaseError('syncUserWishlistToCloud', err);
  }
}

export async function fetchUserPinnedGames(userId: string): Promise<ExeGame[]> {
  const sb = getSupabase();
  if (!sb || !userId || isBrowserOffline()) return [];
  try {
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
      heroUrl: '',
      playtimeHours: Number(r.playtime_hours || 0),
      pinned: idx < 4,
      addedAt: r.created_at ? new Date(r.created_at).getTime() : Date.now(),
    }));
  } catch (err) {
    logSupabaseError('fetchUserPinnedGames', err);
    return [];
  }
}

export async function syncUserPinnedGamesToCloud(
  userId: string,
  games: ExeGame[],
): Promise<void> {
  const sb = getSupabase();
  if (!sb || !userId || isBrowserOffline()) return;

  try {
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
  } catch (err) {
    logSupabaseError('syncUserPinnedGamesToCloud', err);
  }
}

export async function deleteOwnCloudAccount(): Promise<void> {
  const sb = getSupabase();
  if (!sb) return;
  const { error } = await sb.rpc('delete_own_account');
  cachedAccessToken = null;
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
