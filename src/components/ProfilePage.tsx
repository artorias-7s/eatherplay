import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Award,
  Camera,
  Expand,
  Heart,
  Image as ImageIcon,
  KeyRound,
  MessageSquare,
  Phone,
  Pin,
  Plus,
  RefreshCw,
  Trash2,
  Trophy,
  UserMinus,
  X,
} from 'lucide-react';
import { useController, useControllerScopeActions } from '../context/ControllerContext';
import {
  ExeGame,
  LauncherSettings,
  ProfileEffectId,
  SteamGameTrophySummary,
  SteamSyncData,
  SteamTrophyReport,
  UserProfile,
  WishlistItem,
} from '../types/launcher';
import {
  getEncryptedSecrets,
  isElectronRuntime,
  loadPersistedState,
  pickLocalMediaFile,
} from '../utils/platformBridge';
import { evaluateTextSafety } from '../utils/safetyModeration';
import {
  LivePresenceSnapshot,
  applyLivePresenceToProfile,
  checkUsernameAvailability,
  fetchUserPinnedGames,
  fetchUserProfileById,
  fetchUserWishlist,
  removeFriendRelation,
  subscribeToAetherPresence,
  subscribeToProfilesUpdates,
  updateCloudProfile,
  uploadProfileMediaToCloud,
} from '../utils/supabaseClient';
import { ControllerGlyph } from './ControllerGlyph';
import {
  PROFILE_EFFECT_OPTIONS,
  ProfileEffectFrame,
  normalizeProfileEffect,
} from './ProfileEffectFrame';
import { SteamStatusBadge } from './SteamStatusBadge';

interface ProfilePageProps {
  isOpen: boolean;
  profile: UserProfile;
  viewedUserId?: string | null;
  viewedProfileHint?: UserProfile | null;
  initialTab?: 'overview' | 'wishlist' | 'trophies';
  settings: LauncherSettings;
  steamSync: SteamSyncData | null;
  syncingSteam: boolean;
  connectingSteam?: boolean;
  games: ExeGame[];
  wishlist: WishlistItem[];
  gameRunning: boolean;
  onClose: () => void;
  onOpenSteamSettings: () => void;
  onConnectSteam?: () => Promise<{
    connected: boolean;
    cancelled: boolean;
    steamId64: string;
    personaName: string | null;
    detectedSource: 'registry' | 'loginusers' | null;
  }>;
  onSyncSteamProfile: (override?: {
    apiKey?: string;
    steamId?: string;
  }) => Promise<SteamSyncData | null>;
  onUpdateProfile: (next: UserProfile) => void;
  onTogglePinGame: (gameId: string) => void;
  onAddWishlistItem: (item: WishlistItem) => void;
  onRemoveWishlistItem: (id: string) => void;
  onSyncSteamWishlist: (items: WishlistItem[]) => void;
  onSendMessageToFriend?: (friend: UserProfile) => void;
  onStartVoiceCall?: (friend: UserProfile) => void;
  onFriendRemoved?: (friendId: string) => void;
  onNotify: (
    title: string,
    body: string,
    kind: 'friend' | 'message' | 'download' | 'screenshot' | 'trophy' | 'safety',
  ) => void;
}

const ACCENT_OPTIONS = ['#F5C451', '#3B82F6', '#93C5FD', '#F43F5E', '#A78BFA', '#10B981'];

export const ProfilePage: React.FC<ProfilePageProps> = ({
  isOpen,
  profile,
  viewedUserId = null,
  viewedProfileHint = null,
  initialTab = 'overview',
  settings,
  steamSync,
  syncingSteam,
  connectingSteam = false,
  games,
  wishlist,
  gameRunning,
  onClose,
  onOpenSteamSettings,
  onConnectSteam,
  onSyncSteamProfile,
  onUpdateProfile,
  onTogglePinGame,
  onAddWishlistItem,
  onRemoveWishlistItem,
  onSyncSteamWishlist,
  onSendMessageToFriend,
  onStartVoiceCall,
  onFriendRemoved,
  onNotify,
}) => {
  const isViewingFriend = Boolean(viewedUserId && viewedUserId !== profile.id);

  const [tab, setTab] = useState<'overview' | 'wishlist' | 'trophies'>('overview');
  const [editingUsername, setEditingUsername] = useState(profile.username);
  const [editingBio, setEditingBio] = useState(profile.bio);
  const [editingDiscord, setEditingDiscord] = useState(profile.discordUsername);
  const [editingSteamId, setEditingSteamId] = useState(
    profile.steamId64 || settings.steamId64 || '',
  );
  const [editingEffect, setEditingEffect] = useState<ProfileEffectId>(() =>
    normalizeProfileEffect(profile.profileEffect),
  );
  const [savingDetails, setSavingDetails] = useState(false);
  const [wishlistInput, setWishlistInput] = useState('');
  const [trophyAppId, setTrophyAppId] = useState('');
  const [trophyReport, setTrophyReport] = useState<SteamTrophyReport | null>(null);
  const [selectedSyncedGame, setSelectedSyncedGame] =
    useState<SteamGameTrophySummary | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [localSyncing, setLocalSyncing] = useState(false);
  const [resolvedSteamReady, setResolvedSteamReady] = useState(false);
  const [friendProfile, setFriendProfile] = useState<UserProfile | null>(null);
  const [friendGames, setFriendGames] = useState<ExeGame[]>([]);
  const [friendWishlist, setFriendWishlist] = useState<WishlistItem[]>([]);
  const [friendSteamSync, setFriendSteamSync] = useState<SteamSyncData | null>(null);
  const [loadingFriend, setLoadingFriend] = useState(false);
  const [avatarLightboxOpen, setAvatarLightboxOpen] = useState(false);
  const [uploadingMedia, setUploadingMedia] = useState<'avatar' | 'banner' | null>(null);
  const [confirmRemoveFriend, setConfirmRemoveFriend] = useState(false);
  const [removingFriend, setRemovingFriend] = useState(false);
  const [presenceSnapshot, setPresenceSnapshot] = useState<LivePresenceSnapshot>({
    ready: false,
    map: {},
  });
  const autoSyncedOnOpenRef = useRef(false);

  const { layout } = useController();
  const syncing = syncingSteam || localSyncing;

  useEffect(() => {
    if (isOpen && !isViewingFriend) {
      setTab(initialTab);
    }
  }, [initialTab, isOpen, isViewingFriend]);

  const profileTabs = ['overview', 'wishlist', 'trophies'] as const;
  const cycleProfileTab = (dir: -1 | 1) => {
    const idx = profileTabs.indexOf(tab);
    const nextIdx = (idx + dir + profileTabs.length) % profileTabs.length;
    setTab(profileTabs[nextIdx]);
  };

  useControllerScopeActions(
    'profile-page',
    {
      onBack: () => {
        if (avatarLightboxOpen) {
          setAvatarLightboxOpen(false);
        } else {
          onClose();
        }
      },
      onLb: () => {
        if (!avatarLightboxOpen) cycleProfileTab(-1);
      },
      onRb: () => {
        if (!avatarLightboxOpen) cycleProfileTab(1);
      },
    },
    isOpen,
  );

  const resolveCredentials = useCallback(async () => {
    const [persisted, secrets] = await Promise.all([
      loadPersistedState().catch(() => null),
      getEncryptedSecrets().catch(() => ({} as Record<string, string>)),
    ]);

    const apiKey = String(secrets?.steamWebApiKey || '').trim();
    const steamId = String(
      editingSteamId ||
        settings.steamId64 ||
        persisted?.settings?.steamId64 ||
        profile.steamId64 ||
        '',
    ).trim();

    const hasKey = Boolean(apiKey || settings.hasSteamWebKey || persisted?.settings?.hasSteamWebKey);
    const validId = /^\d{17}$/.test(steamId);
    setResolvedSteamReady(hasKey && validId);
    return { apiKey, steamId, hasKey, validId };
  }, [
    editingSteamId,
    profile.steamId64,
    settings.hasSteamWebKey,
    settings.steamId64,
  ]);

  const runFullSteamSync = useCallback(
    async (silent = false) => {
      if (syncing) return;
      setStatusError(null);
      setStatusNotice(null);

      const { apiKey, steamId, hasKey, validId } = await resolveCredentials();
      if (!isElectronRuntime()) {
        const msg =
          'Steam Web API syncing runs in the Windows 11 Electron app to bypass browser CORS.';
        if (!silent) {
          setStatusError(msg);
          onNotify('Electron Required', msg, 'trophy');
        }
        return;
      }

      if (!hasKey || !validId) {
        const msg = !hasKey
          ? 'Steam Web API Key is missing. Open Settings → API Vault to add it.'
          : 'Enter a valid 17-digit SteamID64 to link and sync your Steam account.';
        if (!silent) {
          setStatusError(msg);
          onNotify('Steam Not Linked', msg, 'trophy');
        }
        return;
      }

      setLocalSyncing(true);
      try {
        const synced = await onSyncSteamProfile({
          apiKey: apiKey || undefined,
          steamId,
        });
        if (synced) {
          if (synced.isPrivate) {
            const warn = `Steam Linked (${synced.personaName}), but your Steam Game Details are set to Private.`;
            setStatusError(warn);
            onNotify('Steam Privacy Notice', warn, 'trophy');
          } else if (!silent) {
            setStatusNotice(
              `Synced ${synced.personaName}: ${synced.ownedGames.length} games, ${synced.trophyTotals.unlockedCount} unlocked achievements.`,
            );
          }
          if (synced.gameTrophies.length > 0 && !selectedSyncedGame) {
            setSelectedSyncedGame(synced.gameTrophies[0]);
          }
        }
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Unable to sync Steam profile.';
        setStatusError(msg);
        onNotify('Steam Sync Failed', msg, 'trophy');
      } finally {
        setLocalSyncing(false);
      }
    },
    [onNotify, onSyncSteamProfile, resolveCredentials, selectedSyncedGame, syncing],
  );

  useEffect(() => {
    if (!isOpen || !isViewingFriend || !viewedUserId) {
      setFriendProfile(null);
      setFriendGames([]);
      setFriendWishlist([]);
      setFriendSteamSync(null);
      setLoadingFriend(false);
      return;
    }

    let cancelled = false;
    setTab('overview');
    setTrophyReport(null);
    setSelectedSyncedGame(null);
    setStatusError(null);
    setStatusNotice(null);
    setAvatarLightboxOpen(false);
    setConfirmRemoveFriend(false);
    setFriendProfile(viewedProfileHint ?? null);
    setFriendGames([]);
    setFriendWishlist([]);
    setFriendSteamSync(null);
    setLoadingFriend(true);

    const unsubscribeLive = subscribeToProfilesUpdates((updated) => {
      if (!cancelled && updated.id === viewedUserId) {
        setFriendProfile((prev) => ({
          ...(prev || updated),
          ...updated,
        }));
      }
    }, `profile-live-${viewedUserId}`);

    (async () => {
      try {
        const [cloudProf, cloudGames, cloudWishlist] = await Promise.all([
          fetchUserProfileById(viewedUserId).catch(() => null),
          fetchUserPinnedGames(viewedUserId).catch(() => [] as ExeGame[]),
          fetchUserWishlist(viewedUserId).catch(() => [] as WishlistItem[]),
        ]);
        if (cancelled) return;

        const targetProfile = cloudProf || viewedProfileHint || null;
        setFriendProfile(targetProfile);
        setFriendGames(cloudGames);
        setFriendWishlist(cloudWishlist);
        setLoadingFriend(false);

        const friendSteamId = String(targetProfile?.steamId64 || '').trim();
        if (
          /^\d{17}$/.test(friendSteamId) &&
          isElectronRuntime() &&
          window.electronAPI
        ) {
          const secrets = await getEncryptedSecrets().catch(
            () => ({} as Record<string, string>),
          );
          const viewerKey = String(secrets?.steamWebApiKey || '').trim();
          if (cancelled || (!viewerKey && !settings.hasSteamWebKey)) return;

          const synced = await window.electronAPI
            .syncSteamProfile({
              apiKey: viewerKey || undefined,
              steamId: friendSteamId,
            })
            .catch(() => null);
          if (cancelled || !synced) return;

          setFriendSteamSync(synced);
          if (synced.gameTrophies.length > 0) {
            setSelectedSyncedGame(synced.gameTrophies[0]);
          }
          if (synced.wishlist.length > 0) {
            setFriendWishlist((prev) => {
              const seen = new Set(
                prev.map((w) =>
                  w.steamAppId ? `app:${w.steamAppId}` : `t:${w.title.toLowerCase()}`,
                ),
              );
              const extras = synced.wishlist.filter((item) => {
                const key = item.steamAppId
                  ? `app:${item.steamAppId}`
                  : `t:${item.title.toLowerCase()}`;
                if (seen.has(key)) return false;
                seen.add(key);
                return true;
              });
              return [...prev, ...extras];
            });
          }
        }
      } finally {
        if (!cancelled) {
          setLoadingFriend(false);
        }
      }
    })();

    const unsubscribePresence = subscribeToAetherPresence(
      profile.id,
      setPresenceSnapshot,
    );

    return () => {
      cancelled = true;
      unsubscribeLive();
      unsubscribePresence();
    };
  }, [
    isOpen,
    isViewingFriend,
    profile.id,
    settings.hasSteamWebKey,
    viewedProfileHint,
    viewedUserId,
  ]);

  useEffect(() => {
    if (!isOpen) {
      autoSyncedOnOpenRef.current = false;
      return;
    }
    if (isViewingFriend) return;

    setEditingUsername(profile.username);
    setEditingBio(profile.bio);
    setEditingDiscord(profile.discordUsername);
    setEditingSteamId(profile.steamId64 || settings.steamId64 || '');
    setEditingEffect(normalizeProfileEffect(profile.profileEffect));
    setStatusError(null);
    setStatusNotice(null);

    if (steamSync?.gameTrophies?.length && !selectedSyncedGame) {
      setSelectedSyncedGame(steamSync.gameTrophies[0]);
    }

    resolveCredentials().then(({ hasKey, validId, steamId }) => {
      if (
        hasKey &&
        validId &&
        isElectronRuntime() &&
        !autoSyncedOnOpenRef.current &&
        (!steamSync?.linked || steamSync.steamId64 !== steamId)
      ) {
        autoSyncedOnOpenRef.current = true;
        runFullSteamSync(true).catch(() => undefined);
      }
    });
  }, [
    isOpen,
    isViewingFriend,
    profile.bio,
    profile.discordUsername,
    profile.profileEffect,
    profile.steamId64,
    profile.username,
    resolveCredentials,
    runFullSteamSync,
    selectedSyncedGame,
    settings.steamId64,
    steamSync?.gameTrophies,
    steamSync?.linked,
    steamSync?.steamId64,
  ]);

  if (!isOpen) return null;

  const rawDisplayProfile = isViewingFriend
    ? friendProfile || viewedProfileHint || profile
    : profile;
  const displayProfile = isViewingFriend
    ? applyLivePresenceToProfile(rawDisplayProfile, presenceSnapshot)
    : rawDisplayProfile;
  const displayGames = isViewingFriend ? friendGames : games;
  const displayWishlist = isViewingFriend ? friendWishlist : wishlist;
  const displaySteamSync = isViewingFriend ? friendSteamSync : steamSync;
  const friendHasValidSteamId = Boolean(
    isViewingFriend && /^\d{17}$/.test((displayProfile.steamId64 || '').trim()),
  );

  const effectiveTrophyTotals = displaySteamSync?.linked
    ? displaySteamSync.trophyTotals
    : displayProfile.steamSummary
      ? {
          bronze: displayProfile.steamSummary.bronze,
          silver: displayProfile.steamSummary.silver,
          gold: displayProfile.steamSummary.gold,
          platinum: displayProfile.steamSummary.platinum,
          unlockedCount: displayProfile.steamSummary.unlockedCount,
          totalCount: displayProfile.steamSummary.totalCount,
        }
      : null;

  const effectiveSteamPersona =
    displaySteamSync?.personaName ||
    displayProfile.steamSummary?.personaName ||
    (friendHasValidSteamId ? displayProfile.steamId64 : undefined);

  const isSteamLinked = isViewingFriend
    ? Boolean(
        displaySteamSync?.linked ||
          friendHasValidSteamId ||
          displayProfile.steamSummary,
      )
    : Boolean(steamSync?.linked || (resolvedSteamReady && settings.hasSteamWebKey));
  const sortedGames = [...displayGames].sort(
    (a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)),
  );

  const handlePickAvatar = async () => {
    const picked = await pickLocalMediaFile('avatar', profile.avatarUrl);
    if (!picked) return;
    setStatusError(null);
    setStatusNotice(null);

    let finalUrl = picked.mediaUrl;
    if (profile.isCloudAccount) {
      setUploadingMedia('avatar');
      try {
        finalUrl = await uploadProfileMediaToCloud(
          profile.id,
          'avatars',
          picked.mediaUrl,
          picked.isVideo,
        );
        await updateCloudProfile(profile.id, {
          avatar_url: finalUrl,
          avatar_is_video: picked.isVideo,
        });
        setStatusNotice('Profile avatar synced live to Supabase Storage.');
      } catch (err) {
        setStatusError(
          err instanceof Error
            ? `Cloud avatar upload failed: ${err.message}`
            : 'Unable to upload avatar to Supabase Storage.',
        );
        return;
      } finally {
        setUploadingMedia(null);
      }
    }

    onUpdateProfile({
      ...profile,
      avatarUrl: finalUrl,
      avatarIsVideo: picked.isVideo,
    });
  };

  const handlePickBanner = async () => {
    const picked = await pickLocalMediaFile('image', profile.bannerUrl);
    if (!picked) return;
    setStatusError(null);
    setStatusNotice(null);

    let finalUrl = picked.mediaUrl;
    if (profile.isCloudAccount) {
      setUploadingMedia('banner');
      try {
        finalUrl = await uploadProfileMediaToCloud(
          profile.id,
          'banners',
          picked.mediaUrl,
          false,
        );
        await updateCloudProfile(profile.id, { banner_url: finalUrl });
        setStatusNotice('Profile banner synced live to Supabase Storage.');
      } catch (err) {
        setStatusError(
          err instanceof Error
            ? `Cloud banner upload failed: ${err.message}`
            : 'Unable to upload banner to Supabase Storage.',
        );
        return;
      } finally {
        setUploadingMedia(null);
      }
    }

    onUpdateProfile({ ...profile, bannerUrl: finalUrl });
  };

  const handleConfirmRemoveFriend = async () => {
    if (!isViewingFriend || !displayProfile.id || removingFriend) return;
    setRemovingFriend(true);
    try {
      await removeFriendRelation(profile.id, displayProfile.id);
      onNotify(
        'Friend Removed',
        `${displayProfile.username} was removed from your friends list.`,
        'friend',
      );
      onFriendRemoved?.(displayProfile.id);
      onClose();
    } catch (err) {
      setStatusError(
        err instanceof Error ? err.message : 'Unable to remove friend right now.',
      );
    } finally {
      setRemovingFriend(false);
    }
  };

  const handleSaveDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingDetails) return;
    setStatusError(null);
    setStatusNotice(null);

    const rawUsername = editingUsername.trim();
    if (rawUsername.length < 2 || rawUsername.length > 24) {
      setStatusError('Gamertag must be between 2 and 24 characters.');
      return;
    }

    const usernameCheck = evaluateTextSafety(rawUsername);
    if (!usernameCheck.allowed) {
      setStatusError(usernameCheck.reason || 'Gamertag blocked by safety policy.');
      return;
    }
    const cleanUsername = usernameCheck.sanitizedText.trim();

    const bioCheck = evaluateTextSafety(editingBio);
    if (!bioCheck.allowed) {
      setStatusError(bioCheck.reason || 'Bio blocked by safety policy.');
      return;
    }

    const cleanSteamId = editingSteamId.trim();
    const nextEffect = normalizeProfileEffect(editingEffect);

    setSavingDetails(true);
    try {
      if (
        profile.isCloudAccount &&
        cleanUsername.toLowerCase() !== profile.username.trim().toLowerCase()
      ) {
        const avail = await checkUsernameAvailability(cleanUsername, profile.id);
        if (!avail.available) {
          setStatusError(avail.reason || 'That Gamertag is already taken — choose another.');
          return;
        }
      }

      const updated: UserProfile = {
        ...profile,
        username: cleanUsername,
        bio: bioCheck.sanitizedText,
        discordUsername: editingDiscord.trim(),
        steamId64: cleanSteamId,
        profileEffect: nextEffect,
      };

      if (profile.isCloudAccount) {
        const cloudUpdated = await updateCloudProfile(profile.id, {
          username: updated.username,
          bio: updated.bio,
          discord_username: updated.discordUsername,
          steam_id64: updated.steamId64,
          accent_color: updated.accentColor,
          profile_effect: nextEffect,
        });
        onUpdateProfile({
          ...updated,
          ...cloudUpdated,
          profileEffect: nextEffect,
          email: updated.email || cloudUpdated.email,
        });
      } else {
        onUpdateProfile(updated);
      }

      setStatusNotice('Profile customization saved.');
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Unable to save profile.');
    } finally {
      setSavingDetails(false);
    }
  };

  const handleAddManualWishlist = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = wishlistInput.trim();
    if (!title) return;

    let coverUrl = '';
    if (window.electronAPI) {
      const art = await window.electronAPI.fetchSteamGridArtwork(title).catch(() => null);
      coverUrl = art?.coverUrl || '';
    }

    onAddWishlistItem({
      id: `wish-${Date.now().toString(36)}`,
      title,
      coverUrl,
      source: 'manual',
      createdAt: new Date().toISOString(),
    });
    setWishlistInput('');
  };

  const handleSyncSteamWishlist = async () => {
    setStatusError(null);
    const { steamId, hasKey, validId } = await resolveCredentials();
    if (!window.electronAPI || !hasKey || !validId) {
      const msg =
        'Link your 17-digit SteamID64 and configure your Steam Web API key in Settings → API Vault.';
      setStatusError(msg);
      onNotify('Steam Not Linked', msg, 'trophy');
      return;
    }
    setLocalSyncing(true);
    try {
      const items = await window.electronAPI.fetchSteamWishlist(steamId);
      onSyncSteamWishlist(
        items.map((i) => ({
          id: `steam-wish-${i.steamAppId}`,
          title: i.title,
          coverUrl: i.coverUrl,
          steamAppId: i.steamAppId,
          source: 'steam',
          createdAt: new Date().toISOString(),
        })),
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Steam wishlist sync failed.';
      setStatusError(msg);
      onNotify('Steam Wishlist Error', msg, 'trophy');
    } finally {
      setLocalSyncing(false);
    }
  };

  const handleFetchSteamTrophies = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusError(null);
    const { steamId, hasKey, validId } = await resolveCredentials();
    if (!window.electronAPI || !hasKey || !validId || !trophyAppId.trim()) {
      const msg =
        'Enter a Steam AppID and ensure your Steam Web API Key & 17-digit SteamID64 are saved.';
      setStatusError(msg);
      return;
    }
    setLocalSyncing(true);
    try {
      const report = await window.electronAPI.fetchSteamTrophies(
        steamId,
        trophyAppId.trim(),
      );
      setTrophyReport(report);
      setSelectedSyncedGame(null);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to fetch Steam achievements.';
      setStatusError(msg);
      onNotify('Steam Trophies Error', msg, 'trophy');
    } finally {
      setLocalSyncing(false);
    }
  };

  const activeTrophyView: SteamTrophyReport | null =
    trophyReport ||
    (selectedSyncedGame
      ? {
          gameName: selectedSyncedGame.gameName,
          achievements: selectedSyncedGame.achievements,
          summary: {
            bronze: selectedSyncedGame.bronze,
            silver: selectedSyncedGame.silver,
            gold: selectedSyncedGame.gold,
            platinum: selectedSyncedGame.platinum,
            completionPct: selectedSyncedGame.completionPct,
          },
        }
      : null);

  return (
    <div
      data-controller-scope="profile-page"
      data-scope-id={`profile-${tab}-${isViewingFriend ? 'friend' : 'self'}`}
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 backdrop-blur-md p-4 pb-16 md:p-6 md:pb-16"
      role="dialog"
      aria-modal="true"
      aria-labelledby="profile-page-title"
    >
      <div className="w-full max-w-4xl max-h-[86vh] rounded-2xl bg-[#0B0F18]/95 border border-white/15 shadow-2xl overflow-hidden flex flex-col">
        <div className="relative h-40 bg-gradient-to-r from-[#0F172A] to-[#1E293B] overflow-hidden shrink-0">
          {displayProfile.bannerUrl && (
            <img
              src={displayProfile.bannerUrl}
              alt="Profile cover"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover opacity-70 pointer-events-none"
            />
          )}
          <div
            className="absolute inset-0 pointer-events-none"
            style={{
              background: `linear-gradient(180deg, transparent 10%, #0B0F18 100%), radial-gradient(circle at 18% 40%, ${displayProfile.accentColor}40, transparent 60%)`,
            }}
          />

          <div className="absolute top-4 right-4 z-20 flex items-center gap-2">
            {isViewingFriend ? (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-black/60 border border-white/15 text-[11px] font-medium text-sky-200">
                <span
                  className={`w-2 h-2 rounded-full ${
                    displayProfile.status === 'in_game'
                      ? 'bg-sky-400'
                      : displayProfile.status === 'online'
                        ? 'bg-emerald-400'
                        : 'bg-slate-500'
                  }`}
                />
                <span>
                  {displayProfile.status === 'in_game' && displayProfile.currentGame
                    ? `Playing ${displayProfile.currentGame}`
                    : displayProfile.status === 'online'
                      ? 'Online Friend'
                      : 'Disconnected / Offline'}
                </span>
              </span>
            ) : (
              <button
                type="button"
                data-focusable="true"
                disabled={uploadingMedia !== null}
                onClick={handlePickBanner}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-black/60 hover:bg-black/80 disabled:opacity-50 border border-white/15 text-xs text-white"
              >
                <ImageIcon className="w-3.5 h-3.5" />
                <span>
                  {uploadingMedia === 'banner' ? 'Uploading...' : 'Change Banner'}
                </span>
              </button>
            )}
            <button
              type="button"
              data-focusable="true"
              onClick={onClose}
              aria-label="Close profile page"
              className="p-2 rounded-xl bg-black/60 hover:bg-black/80 border border-white/15 text-slate-200 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="absolute bottom-4 left-6 right-6 z-20 flex items-end justify-between gap-4">
            <div className="flex items-end gap-4 min-w-0">
              <div className="relative shrink-0">
                <ProfileEffectFrame
                  effect={isViewingFriend ? displayProfile.profileEffect : editingEffect}
                  paused={gameRunning}
                  className="w-20 h-20"
                >
                  {isViewingFriend ? (
                    <button
                      type="button"
                      data-focusable="true"
                      disabled={!displayProfile.avatarUrl}
                      onClick={() => {
                        if (displayProfile.avatarUrl) setAvatarLightboxOpen(true);
                      }}
                      title={
                        displayProfile.avatarUrl
                          ? 'Expand full uncropped avatar'
                          : displayProfile.username
                      }
                      className="relative w-20 h-20 rounded-full overflow-hidden border-2 border-white/25 bg-[#06080D] shrink-0 group cursor-pointer disabled:cursor-default"
                    >
                      {displayProfile.avatarUrl ? (
                        displayProfile.avatarIsVideo ? (
                          <video
                            src={displayProfile.avatarUrl}
                            autoPlay={!gameRunning}
                            loop
                            muted
                            playsInline
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <img
                            src={displayProfile.avatarUrl}
                            alt={displayProfile.username}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        )
                      ) : (
                        <div
                          className="w-full h-full flex items-center justify-center font-display text-2xl font-bold text-white"
                          style={{ backgroundColor: `${displayProfile.accentColor}38` }}
                        >
                          {displayProfile.username.slice(0, 1).toUpperCase()}
                        </div>
                      )}
                      {displayProfile.avatarUrl && (
                        <span className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                          <Expand className="w-5 h-5 text-white" />
                        </span>
                      )}
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-focusable="true"
                      disabled={uploadingMedia !== null}
                      onClick={handlePickAvatar}
                      title="Change static or animated avatar"
                      className="relative w-20 h-20 rounded-full overflow-hidden border-2 border-white/25 bg-[#06080D] shrink-0 group disabled:opacity-60"
                    >
                      {displayProfile.avatarUrl ? (
                        displayProfile.avatarIsVideo ? (
                          <video
                            src={displayProfile.avatarUrl}
                            autoPlay={!gameRunning}
                            loop
                            muted
                            playsInline
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <img
                            src={displayProfile.avatarUrl}
                            alt={displayProfile.username}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        )
                      ) : (
                        <div
                          className="w-full h-full flex items-center justify-center font-display text-2xl font-bold text-white"
                          style={{ backgroundColor: `${displayProfile.accentColor}38` }}
                        >
                          {displayProfile.username.slice(0, 1).toUpperCase()}
                        </div>
                      )}
                      <span className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                        <Camera className="w-5 h-5 text-white" />
                      </span>
                    </button>
                  )}
                </ProfileEffectFrame>
                {!isViewingFriend && displayProfile.avatarUrl && (
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() => setAvatarLightboxOpen(true)}
                    title="View full uncropped avatar"
                    aria-label="View full uncropped avatar"
                    className="absolute -bottom-1 -right-1 z-20 w-6 h-6 rounded-full bg-[#0B0F18] hover:bg-white/20 border border-white/25 text-white flex items-center justify-center shadow-lg"
                  >
                    <Expand className="w-3 h-3" />
                  </button>
                )}
              </div>

              <div className="pb-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2
                    id="profile-page-title"
                    className="font-display text-2xl font-semibold text-white truncate"
                  >
                    {displayProfile.username}
                  </h2>
                  <span className="font-mono text-sm text-slate-300">
                    {displayProfile.tagCode}
                  </span>
                  <SteamStatusBadge
                    linked={isSteamLinked}
                    personaName={effectiveSteamPersona}
                    syncing={!isViewingFriend && (syncing || connectingSteam)}
                    onClick={
                      isViewingFriend
                        ? () => {
                            if (isSteamLinked) setTab('trophies');
                          }
                        : async () => {
                            if (isSteamLinked) {
                              setTab('trophies');
                              runFullSteamSync(false);
                            } else if (isElectronRuntime() && onConnectSteam) {
                              setStatusError(null);
                              setStatusNotice(null);
                              const res = await onConnectSteam();
                              if (res?.steamId64) {
                                setEditingSteamId(res.steamId64);
                              }
                              if (res?.connected) {
                                setStatusNotice(
                                  'Steam account connected and synced automatically!',
                                );
                              }
                            } else {
                              onOpenSteamSettings();
                            }
                          }
                    }
                  />
                </div>
                <p className="text-xs text-slate-300 mt-1 truncate">
                  {displayProfile.discordUsername
                    ? `Discord: ${displayProfile.discordUsername} · `
                    : ''}
                  {displayGames.length}{' '}
                  {displayGames.length === 1 ? 'Showcased Title' : 'Showcased Titles'}
                  {displaySteamSync?.linked
                    ? ` · ${displaySteamSync.ownedGames.length} Steam Games`
                    : ''}
                </p>
              </div>
            </div>

            {isViewingFriend ? (
              <div className="shrink-0 flex items-center gap-2">
                {onSendMessageToFriend && (
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() => onSendMessageToFriend(displayProfile)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-slate-100 text-xs font-semibold text-[#06080D] shadow-lg transition-colors"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    <span>Message</span>
                  </button>
                )}
                {onStartVoiceCall && (
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() => onStartVoiceCall(displayProfile)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/45 text-xs font-semibold text-emerald-100 shadow-lg transition-colors"
                  >
                    <Phone className="w-3.5 h-3.5" />
                    <span>Voice Call</span>
                  </button>
                )}
              </div>
            ) : (
              <button
                type="button"
                data-focusable="true"
                data-controller-focusable="true"
                disabled={syncing}
                onClick={() => runFullSteamSync(false)}
                className="shrink-0 relative z-20 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 disabled:opacity-50 border border-sky-400/45 text-xs font-semibold text-sky-100 shadow-lg cursor-pointer transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                <span>
                  {syncing ? 'Syncing Steam...' : 'Sync Steam Trophies & Games'}
                </span>
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 px-4 pt-2 pb-0 border-b border-white/10 bg-[#080B12] shrink-0">
          <button
            type="button"
            onClick={() => cycleProfileTab(-1)}
            aria-label="Previous Profile Tab"
            title="Previous Tab (L1 / LB)"
            className="shrink-0 mb-2 p-1.5 rounded-lg bg-white/5 hover:bg-white/15 border border-white/10 transition-colors"
          >
            <ControllerGlyph button="lb" layout={layout} />
          </button>

          <div className="flex items-center justify-center gap-2 flex-1">
            {(
              [
                { id: 'overview', label: 'Aether Account & Owned Games' },
                { id: 'wishlist', label: `Wishlist (${displayWishlist.length})` },
                {
                  id: 'trophies',
                  label: effectiveTrophyTotals?.unlockedCount
                    ? `Steam Trophies (${effectiveTrophyTotals.unlockedCount})`
                    : 'Steam Trophies',
                },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                data-focusable="true"
                data-controller-default={t.id === tab ? 'true' : undefined}
                onClick={() => setTab(t.id)}
                className={`px-4 py-2.5 text-xs font-medium border-b-2 transition-colors ${
                  tab === t.id
                    ? 'border-white text-white'
                    : 'border-transparent text-slate-400 hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => cycleProfileTab(1)}
            aria-label="Next Profile Tab"
            title="Next Tab (R1 / RB)"
            className="shrink-0 mb-2 p-1.5 rounded-lg bg-white/5 hover:bg-white/15 border border-white/10 transition-colors"
          >
            <ControllerGlyph button="rb" layout={layout} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto launcher-scroll p-6 space-y-6">
          {statusError && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-400/35 text-xs text-rose-200 flex flex-wrap items-center justify-between gap-2">
              <span>{statusError}</span>
              {!isSteamLinked && (
                <button
                  type="button"
                  data-focusable="true"
                  onClick={onOpenSteamSettings}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white font-semibold"
                >
                  <KeyRound className="w-3 h-3" />
                  <span>Open API Vault</span>
                </button>
              )}
            </div>
          )}

          {statusNotice && (
            <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-400/35 text-xs text-emerald-200">
              {statusNotice}
            </div>
          )}

          {tab === 'overview' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {isViewingFriend ? (
                <div className="lg:col-span-5 space-y-4">
                  <div className="p-4 rounded-2xl bg-[#06080D] border border-white/10 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Aether Bio
                      </span>
                      <span
                        className="w-3 h-3 rounded-full border border-white/30"
                        style={{ backgroundColor: displayProfile.accentColor }}
                        title="Profile accent"
                      />
                    </div>
                    <p className="text-xs text-slate-200 leading-relaxed whitespace-pre-wrap">
                      {displayProfile.bio?.trim() ||
                        `${displayProfile.username} hasn't written a bio yet.`}
                    </p>
                  </div>

                  <div className="p-4 rounded-2xl bg-[#06080D] border border-white/10 space-y-2.5 text-xs">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-slate-400">Aether ID</span>
                      <span className="font-mono text-white">
                        {displayProfile.username} {displayProfile.tagCode}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-slate-400">Discord</span>
                      <span className="font-mono text-slate-200">
                        {displayProfile.discordUsername || 'Not linked'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-slate-400">SteamID64</span>
                      <span className="font-mono text-slate-200">
                        {displayProfile.steamId64 || 'Not linked'}
                      </span>
                    </div>
                  </div>

                  <div className="p-4 rounded-2xl bg-[#06080D] border border-white/10 space-y-2.5">
                    <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Quick Actions
                    </span>
                    <div className="flex flex-wrap gap-2">
                      {onSendMessageToFriend && (
                        <button
                          type="button"
                          data-focusable="true"
                          onClick={() => onSendMessageToFriend(displayProfile)}
                          className="flex-1 min-w-[120px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-slate-100 text-xs font-semibold text-[#06080D] transition-colors"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          <span>Send Message</span>
                        </button>
                      )}
                      {onStartVoiceCall && (
                        <button
                          type="button"
                          data-focusable="true"
                          onClick={() => onStartVoiceCall(displayProfile)}
                          className="flex-1 min-w-[120px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-xs font-semibold text-emerald-100 transition-colors"
                        >
                          <Phone className="w-3.5 h-3.5" />
                          <span>Start Voice Call</span>
                        </button>
                      )}
                    </div>

                    {!confirmRemoveFriend ? (
                      <button
                        type="button"
                        data-focusable="true"
                        onClick={() => setConfirmRemoveFriend(true)}
                        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-400/25 text-xs font-medium text-rose-200 transition-colors"
                      >
                        <UserMinus className="w-3.5 h-3.5" />
                        <span>Remove Friend</span>
                      </button>
                    ) : (
                      <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-400/35 flex items-center justify-between gap-2 text-xs">
                        <span className="text-rose-100">
                          Remove {displayProfile.username}?
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            data-focusable="true"
                            disabled={removingFriend}
                            onClick={handleConfirmRemoveFriend}
                            className="px-2.5 py-1 rounded-lg bg-rose-500 hover:bg-rose-400 disabled:opacity-50 text-white font-semibold"
                          >
                            {removingFriend ? 'Removing...' : 'Confirm'}
                          </button>
                          <button
                            type="button"
                            data-focusable="true"
                            onClick={() => setConfirmRemoveFriend(false)}
                            className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <form onSubmit={handleSaveDetails} className="lg:col-span-5 space-y-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="prof-gamertag" className="block text-xs text-slate-300">
                        Gamertag
                      </label>
                      <span className="font-mono text-[11px] text-slate-400">
                        {profile.tagCode}
                      </span>
                    </div>
                    <input
                      id="prof-gamertag"
                      type="text"
                      minLength={2}
                      maxLength={24}
                      value={editingUsername}
                      onChange={(e) => setEditingUsername(e.target.value)}
                      placeholder="Enter your Gamertag..."
                      className="w-full bg-[#06080D] border border-white/10 rounded-xl px-3.5 py-2 text-xs text-white placeholder:text-slate-500"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="prof-bio" className="block text-xs text-slate-300">
                      Bio / Status
                    </label>
                    <textarea
                      id="prof-bio"
                      rows={3}
                      maxLength={160}
                      value={editingBio}
                      onChange={(e) => setEditingBio(e.target.value)}
                      placeholder="Share your status or favorite co-op genres..."
                      className="w-full bg-[#06080D] border border-white/10 rounded-xl p-3 text-xs text-white placeholder:text-slate-500"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="prof-discord" className="block text-xs text-slate-300">
                      Linked Discord Username
                    </label>
                    <input
                      id="prof-discord"
                      type="text"
                      maxLength={32}
                      value={editingDiscord}
                      onChange={(e) => setEditingDiscord(e.target.value)}
                      placeholder="@username"
                      className="w-full bg-[#06080D] border border-white/10 rounded-xl px-3.5 py-2 text-xs font-mono text-white placeholder:text-slate-500"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="prof-steamid" className="block text-xs text-slate-300">
                      SteamID64 (For Wishlist &amp; Trophies)
                    </label>
                    <input
                      id="prof-steamid"
                      type="text"
                      maxLength={24}
                      value={editingSteamId}
                      onChange={(e) => setEditingSteamId(e.target.value)}
                      placeholder="76561198000000000"
                      className="w-full bg-[#06080D] border border-white/10 rounded-xl px-3.5 py-2 text-xs font-mono text-white placeholder:text-slate-500"
                    />
                  </div>

                  <div className="space-y-2">
                    <span className="block text-xs text-slate-300">Profile Accent</span>
                    <div className="flex items-center gap-2">
                      {ACCENT_OPTIONS.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          onClick={() => onUpdateProfile({ ...profile, accentColor: hex })}
                          aria-label={`Accent color ${hex}`}
                          className={`w-7 h-7 rounded-full border-2 transition-transform ${
                            profile.accentColor === hex
                              ? 'border-white scale-110'
                              : 'border-transparent opacity-70 hover:opacity-100'
                          }`}
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <span className="block text-xs text-slate-300">Profile Effect</span>
                    <div className="grid grid-cols-2 gap-1.5">
                      {PROFILE_EFFECT_OPTIONS.map((opt) => {
                        const active = editingEffect === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            data-focusable="true"
                            onClick={() => {
                              setEditingEffect(opt.id);
                              onUpdateProfile({ ...profile, profileEffect: opt.id });
                            }}
                            className={`flex items-center gap-2 px-2.5 py-2 rounded-xl border text-left transition-colors ${
                              active
                                ? 'bg-white/15 border-white/50 text-white'
                                : 'bg-[#06080D] border-white/10 text-slate-300 hover:border-white/25 hover:text-white'
                            }`}
                          >
                            <span
                              aria-hidden="true"
                              className="w-4 h-4 rounded-full shrink-0 border border-white/25"
                              style={{ background: opt.swatch }}
                            />
                            <span className="text-[11px] font-medium truncate">
                              {opt.label}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <button
                    type="submit"
                    data-focusable="true"
                    disabled={savingDetails}
                    className="w-full py-2.5 rounded-xl bg-white hover:bg-slate-100 disabled:opacity-60 text-xs font-semibold text-[#06080D]"
                  >
                    {savingDetails ? 'Saving Customization...' : 'Save Profile Customization'}
                  </button>
                </form>
              )}

              <div className="lg:col-span-7 space-y-4">
                <div className="space-y-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    {isViewingFriend
                      ? `${displayProfile.username}'s Showcased Games`
                      : 'Owned Games Showcase (Pin Favorites to Top)'}
                  </h3>
                  {sortedGames.length === 0 ? (
                    <p className="p-6 rounded-xl bg-[#06080D] border border-dashed border-white/10 text-xs text-slate-400 text-center">
                      {loadingFriend
                        ? 'Loading showcased games...'
                        : isViewingFriend
                          ? `${displayProfile.username} hasn't showcased any PC games yet.`
                          : 'No .exe games added yet. Click "+ Add Game" on the main dashboard to populate your showcase.'}
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {sortedGames.map((g) => (
                        <div
                          key={g.id}
                          className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#06080D] border border-white/10"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            {g.coverUrl && (
                              <img
                                src={g.coverUrl}
                                alt={g.title}
                                referrerPolicy="no-referrer"
                                className="w-8 h-11 rounded object-cover shrink-0 bg-slate-900"
                              />
                            )}
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-white truncate">
                                {g.title}
                              </p>
                              <p className="text-[11px] text-slate-400 tabular-nums">
                                {g.playtimeHours.toFixed(1)} hrs played
                              </p>
                            </div>
                          </div>
                          {isViewingFriend ? (
                            g.pinned && (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-amber-500/15 border border-amber-400/30 text-amber-200">
                                <Pin className="w-3 h-3" />
                                <span>Pinned</span>
                              </span>
                            )
                          ) : (
                            <button
                              type="button"
                              onClick={() => onTogglePinGame(g.id)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition-colors ${
                                g.pinned
                                  ? 'bg-amber-500/20 border-amber-400/40 text-amber-200'
                                  : 'bg-white/5 border-white/10 text-slate-300 hover:text-white'
                              }`}
                            >
                              <Pin className="w-3 h-3" />
                              <span>{g.pinned ? 'Pinned' : 'Pin'}</span>
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {displaySteamSync?.linked && displaySteamSync.ownedGames.length > 0 && (
                  <div className="space-y-2.5 pt-2">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-sky-300">
                        Synced Steam Account ({displaySteamSync.ownedGames.length} Games)
                      </h3>
                      <span className="text-[11px] text-slate-400">
                        {displaySteamSync.personaName}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {displaySteamSync.ownedGames.slice(0, 6).map((sg) => (
                        <div
                          key={sg.appId}
                          className="flex items-center gap-2.5 p-2.5 rounded-xl bg-[#06080D] border border-white/10"
                        >
                          <img
                            src={sg.coverUrl}
                            alt={sg.name}
                            referrerPolicy="no-referrer"
                            className="w-8 h-11 rounded object-cover shrink-0 bg-slate-900"
                          />
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-white truncate">
                              {sg.name}
                            </p>
                            <p className="text-[11px] text-slate-400 tabular-nums">
                              {sg.playtimeHours.toFixed(1)} hrs
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'wishlist' && (
            <div className="space-y-4">
              {!isViewingFriend && (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <form
                    onSubmit={handleAddManualWishlist}
                    className="flex items-center gap-2 flex-1 min-w-[240px]"
                  >
                    <input
                      type="text"
                      value={wishlistInput}
                      onChange={(e) => setWishlistInput(e.target.value)}
                      placeholder="Add game title to wishlist..."
                      className="flex-1 bg-[#06080D] border border-white/10 rounded-xl px-3.5 py-2 text-xs text-white placeholder:text-slate-500"
                    />
                    <button
                      type="submit"
                      data-focusable="true"
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white hover:bg-slate-100 text-xs font-semibold text-[#06080D]"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add</span>
                    </button>
                  </form>

                  <button
                    type="button"
                    data-focusable="true"
                    data-controller-focusable="true"
                    onClick={handleSyncSteamWishlist}
                    disabled={syncing}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 disabled:opacity-50 text-xs font-medium text-white cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                    <span>{syncing ? 'Syncing Steam...' : 'Sync Steam Wishlist'}</span>
                  </button>
                </div>
              )}

              {displayWishlist.length === 0 ? (
                <div className="p-10 rounded-xl bg-[#06080D] border border-dashed border-white/10 text-center space-y-2">
                  <Heart className="w-7 h-7 mx-auto text-slate-500" />
                  <p className="text-xs text-slate-400">
                    {loadingFriend
                      ? 'Loading wishlist...'
                      : isViewingFriend
                        ? `${displayProfile.username}'s wishlist is currently empty.`
                        : 'Your wishlist is currently empty.'}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                  {displayWishlist.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#06080D] border border-white/10"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        {item.coverUrl && (
                          <img
                            src={item.coverUrl}
                            alt={item.title}
                            referrerPolicy="no-referrer"
                            className="w-10 h-14 rounded-md object-cover shrink-0"
                          />
                        )}
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-white truncate">
                            {item.title}
                          </p>
                          <p className="text-[11px] text-slate-400">
                            {item.source === 'steam' ? 'Steam Sync' : 'Manual'}
                          </p>
                        </div>
                      </div>
                      {!isViewingFriend && (
                        <button
                          type="button"
                          onClick={() => onRemoveWishlistItem(item.id)}
                          aria-label={`Remove ${item.title}`}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'trophies' && (
            <div className="space-y-4">
              {effectiveTrophyTotals && (
                <div className="p-4 rounded-xl bg-[#06080D] border border-sky-400/25 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-semibold text-white">
                      {effectiveSteamPersona || displayProfile.username}&apos;s Trophy Cabinet
                    </p>
                    <p className="text-xs text-slate-400">
                      {effectiveTrophyTotals.unlockedCount} of{' '}
                      {effectiveTrophyTotals.totalCount} achievements across synced games
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-xs tabular-nums font-medium">
                    <span className="text-amber-600">
                      Bronze: {effectiveTrophyTotals.bronze}
                    </span>
                    <span className="text-slate-300">
                      Silver: {effectiveTrophyTotals.silver}
                    </span>
                    <span className="text-amber-400">
                      Gold: {effectiveTrophyTotals.gold}
                    </span>
                    <span className="text-sky-300 font-semibold">
                      Platinum: {effectiveTrophyTotals.platinum}
                    </span>
                  </div>
                </div>
              )}

              {!isViewingFriend && (
                <div className="flex flex-wrap items-center gap-2">
                  <form
                    onSubmit={handleFetchSteamTrophies}
                    className="flex items-center gap-2 flex-1 min-w-[240px]"
                  >
                    <input
                      type="text"
                      value={trophyAppId}
                      onChange={(e) => setTrophyAppId(e.target.value)}
                      placeholder="Enter Steam AppID (e.g. 1245620)..."
                      className="flex-1 bg-[#06080D] border border-white/10 rounded-xl px-3.5 py-2 text-xs font-mono text-white placeholder:text-slate-500"
                    />
                    <button
                      type="submit"
                      data-focusable="true"
                      data-controller-focusable="true"
                      disabled={syncing}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white hover:bg-slate-100 disabled:opacity-50 text-xs font-semibold text-[#06080D] cursor-pointer"
                    >
                      <Trophy className="w-3.5 h-3.5" />
                      <span>{syncing ? 'Loading...' : 'Load AppID Trophies'}</span>
                    </button>
                  </form>

                  <button
                    type="button"
                    data-focusable="true"
                    data-controller-focusable="true"
                    disabled={syncing}
                    onClick={() => runFullSteamSync(false)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 disabled:opacity-50 border border-sky-400/40 text-xs font-semibold text-sky-100 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                    <span>
                      {syncing ? 'Syncing Steam...' : 'Sync Steam Trophies & Games'}
                    </span>
                  </button>
                </div>
              )}

              {displaySteamSync && displaySteamSync.gameTrophies.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {displaySteamSync.gameTrophies.map((gt) => {
                    const active =
                      !trophyReport && selectedSyncedGame?.appId === gt.appId;
                    return (
                      <button
                        key={gt.appId}
                        type="button"
                        data-focusable="true"
                        onClick={() => {
                          setTrophyReport(null);
                          setSelectedSyncedGame(gt);
                        }}
                        className={`px-3 py-1.5 rounded-xl border text-xs transition-colors ${
                          active
                            ? 'bg-white text-[#06080D] border-white font-semibold'
                            : 'bg-[#06080D] border-white/10 text-slate-300 hover:border-white/30 hover:text-white'
                        }`}
                      >
                        {gt.gameName} ({gt.completionPct}%)
                      </button>
                    );
                  })}
                </div>
              )}

              {activeTrophyView ? (
                <div className="space-y-4">
                  <div className="p-4 rounded-xl bg-[#06080D] border border-white/10 flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <p className="text-sm font-semibold text-white">
                        {activeTrophyView.gameName}
                      </p>
                      <p className="text-xs text-slate-400">
                        {activeTrophyView.summary.completionPct}% Completion
                      </p>
                    </div>
                    <div className="flex items-center gap-4 text-xs tabular-nums">
                      <span className="text-amber-600">
                        Bronze: {activeTrophyView.summary.bronze}
                      </span>
                      <span className="text-slate-300">
                        Silver: {activeTrophyView.summary.silver}
                      </span>
                      <span className="text-amber-400">
                        Gold: {activeTrophyView.summary.gold}
                      </span>
                      <span className="text-sky-300 font-semibold">
                        {activeTrophyView.summary.platinum
                          ? 'Platinum Unlocked'
                          : 'No Platinum'}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {activeTrophyView.achievements.map((a) => (
                      <div
                        key={a.apiName}
                        className={`flex items-center gap-3 p-3 rounded-xl border ${
                          a.unlocked
                            ? 'bg-[#06080D] border-white/20'
                            : 'bg-[#06080D]/50 border-white/5 opacity-60'
                        }`}
                      >
                        {a.iconUrl ? (
                          <img
                            src={a.iconUrl}
                            alt=""
                            referrerPolicy="no-referrer"
                            className="w-7 h-7 rounded object-cover shrink-0"
                          />
                        ) : (
                          <Award
                            className={`w-5 h-5 shrink-0 ${
                              a.tier === 'gold'
                                ? 'text-amber-400'
                                : a.tier === 'silver'
                                  ? 'text-slate-300'
                                  : 'text-amber-700'
                            }`}
                          />
                        )}
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-white truncate">
                            {a.title}
                          </p>
                          <p className="text-[11px] text-slate-400 truncate">
                            {a.description || (a.unlocked ? 'Unlocked' : 'Locked')}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="p-8 rounded-xl bg-[#06080D] border border-dashed border-white/10 text-xs text-slate-400 text-center">
                  {isViewingFriend
                    ? friendHasValidSteamId
                      ? `${displayProfile.username} has linked SteamID64 ${displayProfile.steamId64}. ${
                          displaySteamSync?.isPrivate
                            ? 'Their Steam Game Details are set to Private.'
                            : isElectronRuntime()
                              ? 'Add your Steam Web API Key in Settings → API Vault to view friend achievements.'
                              : 'Open the Windows Electron app with a Steam Web API Key to view live friend achievements.'
                        }`
                      : `${displayProfile.username} hasn't linked a Steam account yet.`
                    : 'Click "Sync Steam Trophies & Games" above (with your Steam Web API Key and 17-digit SteamID64 saved in Settings → API Vault) to load real unlocked achievements mapped to Bronze, Silver, Gold, and Platinum tiers.'}
                </p>
              )}
            </div>
          )}
        </div>

        <div className="px-6 py-3.5 border-t border-white/10 bg-[#080B12] flex items-center justify-between text-xs text-slate-400 shrink-0">
          <div className="flex items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <ControllerGlyph button="confirm" layout={layout} />
              <span>Select</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <ControllerGlyph button="back" layout={layout} />
              <span>Close</span>
            </span>
          </div>
          <button
            type="button"
            data-focusable="true"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg text-xs font-medium text-slate-200 hover:text-white hover:bg-white/10"
          >
            Done
          </button>
        </div>
      </div>

      {avatarLightboxOpen && displayProfile.avatarUrl && (
        <div
          className="fixed inset-0 z-[80] bg-black/90 backdrop-blur-lg flex items-center justify-center p-6"
          onClick={() => setAvatarLightboxOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Full uncropped avatar preview"
        >
          <div
            className="relative max-w-2xl w-full max-h-[85vh] flex flex-col items-center gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              data-focusable="true"
              onClick={() => setAvatarLightboxOpen(false)}
              aria-label="Close full avatar preview"
              className="self-end p-2.5 rounded-full bg-white/10 hover:bg-white/20 border border-white/20 text-white"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="w-full max-h-[72vh] rounded-2xl overflow-hidden bg-[#06080D] border border-white/15 flex items-center justify-center p-2">
              {displayProfile.avatarIsVideo ? (
                <video
                  src={displayProfile.avatarUrl}
                  autoPlay={!gameRunning}
                  loop
                  muted
                  playsInline
                  controls
                  className="max-w-full max-h-[68vh] object-contain rounded-xl"
                />
              ) : (
                <img
                  src={displayProfile.avatarUrl}
                  alt={`${displayProfile.username} full avatar`}
                  referrerPolicy="no-referrer"
                  className="max-w-full max-h-[68vh] object-contain rounded-xl"
                />
              )}
            </div>

            <p className="text-xs text-slate-300 font-medium">
              {displayProfile.username}{' '}
              <span className="font-mono text-slate-400">{displayProfile.tagCode}</span>
            </p>
          </div>
        </div>
      )}
    </div>
  );
};
