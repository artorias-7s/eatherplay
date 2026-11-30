import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Award,
  Camera,
  Check,
  Expand,
  Gamepad2,
  Heart,
  Image as ImageIcon,
  KeyRound,
  Lock,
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
import { audioEngine } from '../utils/audioEngine';
import {
  GAMERTAG_COOLDOWN_DAYS,
  formatGamertagUnlockDate,
  getGamertagCooldownStatus,
  recordGamertagChangeTimestamp,
} from '../utils/gamertagCooldown';
import { AvatarMedia, sanitizeMediaUrl } from './AvatarMedia';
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
  const [showAllSteamGames, setShowAllSteamGames] = useState(false);
  const [presenceSnapshot, setPresenceSnapshot] = useState<LivePresenceSnapshot>({
    ready: false,
    map: {},
  });
  const autoSyncedOnOpenRef = useRef(false);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const rightStickYRef = useRef(0);

  const { layout, subscribeRightStick } = useController();
  const syncing = syncingSteam || localSyncing;
  const gamertagCooldown = getGamertagCooldownStatus(profile);
  const gamertagUnlockLabel = formatGamertagUnlockDate(gamertagCooldown.nextAvailableAt);

  useEffect(() => {
    if (isOpen && !isViewingFriend) {
      setTab(initialTab);
    }
    if (!isOpen) {
      setAvatarLightboxOpen(false);
      setShowAllSteamGames(false);
    }
  }, [initialTab, isOpen, isViewingFriend]);

  useEffect(() => {
    if (!isOpen || !avatarLightboxOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        audioEngine.playBack();
        setAvatarLightboxOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [avatarLightboxOpen, isOpen]);

  useEffect(() => {
    if (!isOpen || avatarLightboxOpen) {
      rightStickYRef.current = 0;
      return;
    }
    const unsubscribe = subscribeRightStick((_x, y) => {
      rightStickYRef.current = y;
    });
    let rafId = 0;
    const step = () => {
      const y = rightStickYRef.current;
      const el = scrollContainerRef.current;
      if (el && Math.abs(y) > 0.08) {
        el.scrollTop += y * 15;
      }
      rafId = window.requestAnimationFrame(step);
    };
    rafId = window.requestAnimationFrame(step);
    return () => {
      unsubscribe();
      window.cancelAnimationFrame(rafId);
      rightStickYRef.current = 0;
    };
  }, [avatarLightboxOpen, isOpen, subscribeRightStick]);

  const profileTabs = ['overview', 'wishlist', 'trophies'] as const;
  const cycleProfileTab = (dir: -1 | 1) => {
    const idx = profileTabs.indexOf(tab);
    const nextIdx = (idx + dir + profileTabs.length) % profileTabs.length;
    audioEngine.playNavigate();
    setTab(profileTabs[nextIdx]);
    scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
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

  const handleSelectAccent = async (hex: string) => {
    if (profile.accentColor === hex) return;
    audioEngine.playConfirm();
    setStatusError(null);
    const optimistic: UserProfile = { ...profile, accentColor: hex };
    onUpdateProfile(optimistic);
    if (profile.isCloudAccount) {
      try {
        const cloudUpdated = await updateCloudProfile(profile.id, { accent_color: hex });
        onUpdateProfile({
          ...optimistic,
          ...cloudUpdated,
          email: optimistic.email || cloudUpdated.email,
        });
      } catch (err) {
        setStatusError(
          err instanceof Error ? err.message : 'Unable to sync accent color.',
        );
      }
    }
  };

  const handleSelectProfileEffect = async (effectId: ProfileEffectId) => {
    const normalized = normalizeProfileEffect(effectId);
    audioEngine.playConfirm();
    setEditingEffect(normalized);
    setStatusError(null);
    const optimistic: UserProfile = { ...profile, profileEffect: normalized };
    onUpdateProfile(optimistic);
    if (profile.isCloudAccount) {
      try {
        const cloudUpdated = await updateCloudProfile(profile.id, {
          profile_effect: normalized,
        });
        onUpdateProfile({
          ...optimistic,
          ...cloudUpdated,
          profileEffect: normalized,
          email: optimistic.email || cloudUpdated.email,
        });
      } catch (err) {
        setStatusError(
          err instanceof Error ? err.message : 'Unable to sync profile effect.',
        );
      }
    }
  };

  const handleSaveDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingDetails) return;
    setStatusError(null);
    setStatusNotice(null);

    const cooldown = getGamertagCooldownStatus(profile);
    const previousUsername = profile.username.trim();
    const candidateRawUsername = cooldown.locked
      ? previousUsername
      : editingUsername.trim();

    if (
      cooldown.locked &&
      editingUsername.trim().toLowerCase() !== previousUsername.toLowerCase()
    ) {
      audioEngine.playError();
      const unlockText = formatGamertagUnlockDate(cooldown.nextAvailableAt);
      setStatusError(
        `Gamertag can only be edited once every ${GAMERTAG_COOLDOWN_DAYS} days. Next change available ${
          unlockText ? `on ${unlockText}` : `in ${cooldown.remainingDays} day(s)`
        }.`,
      );
      return;
    }

    if (candidateRawUsername.length < 2 || candidateRawUsername.length > 24) {
      audioEngine.playError();
      setStatusError('Gamertag must be between 2 and 24 characters.');
      return;
    }

    const usernameCheck = evaluateTextSafety(candidateRawUsername);
    if (!usernameCheck.allowed) {
      audioEngine.playError();
      setStatusError(usernameCheck.reason || 'Gamertag blocked by safety policy.');
      return;
    }
    const cleanUsername = usernameCheck.sanitizedText.trim();
    const isUsernameChanging =
      !cooldown.locked &&
      cleanUsername.toLowerCase() !== previousUsername.toLowerCase();

    const bioCheck = evaluateTextSafety(editingBio);
    if (!bioCheck.allowed) {
      audioEngine.playError();
      setStatusError(bioCheck.reason || 'Bio blocked by safety policy.');
      return;
    }

    const cleanSteamId = editingSteamId.trim();
    if (cleanSteamId && !/^\d{17}$/.test(cleanSteamId)) {
      audioEngine.playError();
      setStatusError(
        'SteamID64 must be a valid 17-digit number (leave blank if unlinked).',
      );
      return;
    }
    const nextEffect = normalizeProfileEffect(editingEffect);

    setSavingDetails(true);
    try {
      if (profile.isCloudAccount && isUsernameChanging) {
        const avail = await checkUsernameAvailability(cleanUsername, profile.id);
        if (!avail.available) {
          audioEngine.playError();
          setStatusError(avail.reason || 'That Gamertag is already taken — choose another.');
          return;
        }
      }

      const nextUsernameChangedAt = isUsernameChanging
        ? recordGamertagChangeTimestamp(profile.id)
        : profile.usernameChangedAt || cooldown.lastChangedAt || undefined;

      const updated: UserProfile = {
        ...profile,
        username: cleanUsername,
        usernameChangedAt: nextUsernameChangedAt,
        bio: bioCheck.sanitizedText,
        discordUsername: editingDiscord.trim(),
        steamId64: cleanSteamId,
        profileEffect: nextEffect,
      };

      if (profile.isCloudAccount) {
        const cloudUpdated = await updateCloudProfile(profile.id, {
          ...(isUsernameChanging ? { username: updated.username } : {}),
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
          usernameChangedAt: cloudUpdated.usernameChangedAt || nextUsernameChangedAt,
          email: updated.email || cloudUpdated.email,
        });
      } else {
        onUpdateProfile(updated);
      }

      audioEngine.playConfirm();
      setStatusNotice(
        isUsernameChanging
          ? `Profile saved! Your Gamertag is locked for the next ${GAMERTAG_COOLDOWN_DAYS} days.`
          : 'Profile customization saved.',
      );
    } catch (err) {
      audioEngine.playError();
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

  const totalUnlockedCount = effectiveTrophyTotals?.unlockedCount ?? 0;
  const hasUnsavedDetails =
    (!gamertagCooldown.locked &&
      editingUsername.trim() !== profile.username.trim()) ||
    editingBio !== profile.bio ||
    editingDiscord.trim() !== profile.discordUsername.trim() ||
    editingSteamId.trim() !== (profile.steamId64 || settings.steamId64 || '').trim() ||
    editingEffect !== normalizeProfileEffect(profile.profileEffect);

  return (
    <div
      data-controller-scope="profile-page"
      data-scope-id={`profile-${tab}-${isViewingFriend ? 'friend' : 'self'}`}
      className="fixed inset-0 z-[70] flex items-center justify-center bg-[#05070C]/80 backdrop-blur-md p-4 pb-16 md:p-6 md:pb-16"
      role="dialog"
      aria-modal="true"
      aria-labelledby="profile-page-title"
    >
      <div
        data-controller-ignore={avatarLightboxOpen ? 'true' : undefined}
        className="w-full max-w-5xl max-h-[88vh] rounded-2xl bg-[#101622] border border-white/[0.09] shadow-[0_28px_80px_-16px_rgba(0,0,0,0.85)] overflow-hidden flex flex-col"
      >
        {/* Top Cover Banner */}
        <div className="relative h-32 sm:h-40 bg-[#151D2E] overflow-hidden shrink-0">
          {displayProfile.bannerUrl && (
            <img
              src={displayProfile.bannerUrl}
              alt="Profile cover"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover opacity-80 pointer-events-none"
            />
          )}
          <div
            className="absolute inset-0 pointer-events-none"
            style={{
              background: `linear-gradient(180deg, rgba(16,22,34,0.12) 0%, rgba(16,22,34,0.58) 65%, #101622 100%), radial-gradient(circle at 16% 35%, ${displayProfile.accentColor}36, transparent 58%)`,
            }}
          />

          <div className="absolute top-4 right-5 z-20 flex items-center gap-2.5">
            {isViewingFriend ? (
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#0B101B]/75 backdrop-blur-sm border border-white/10 text-xs font-medium text-slate-200">
                <span
                  aria-hidden="true"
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
                      ? 'Online'
                      : 'Offline'}
                </span>
              </div>
            ) : (
              <button
                type="button"
                data-focusable="true"
                disabled={uploadingMedia !== null}
                onClick={handlePickBanner}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0B101B]/75 hover:bg-[#0B101B]/95 backdrop-blur-sm disabled:opacity-50 border border-white/12 text-xs font-medium text-slate-100 whitespace-nowrap shrink-0 transition-colors"
              >
                <ImageIcon className="w-3.5 h-3.5 text-slate-300" />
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
              className="p-2 rounded-lg bg-[#0B101B]/75 hover:bg-[#0B101B]/95 backdrop-blur-sm border border-white/12 text-slate-300 hover:text-white transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Identity Strip */}
        <div className="relative z-10 px-6 sm:px-8 pb-5 -mt-10 border-b border-white/[0.07] shrink-0">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div className="flex items-end gap-4 sm:gap-5 min-w-0">
              <div className="relative shrink-0">
                <ProfileEffectFrame
                  effect={isViewingFriend ? displayProfile.profileEffect : editingEffect}
                  paused={gameRunning}
                  className="w-20 h-20 sm:w-24 sm:h-24"
                >
                  {isViewingFriend ? (
                    <button
                      type="button"
                      data-focusable="true"
                      disabled={!sanitizeMediaUrl(displayProfile.avatarUrl)}
                      onClick={() => {
                        if (sanitizeMediaUrl(displayProfile.avatarUrl)) {
                          setAvatarLightboxOpen(true);
                        }
                      }}
                      title={
                        sanitizeMediaUrl(displayProfile.avatarUrl)
                          ? 'Expand full uncropped avatar'
                          : displayProfile.username
                      }
                      className="relative w-20 h-20 sm:w-24 sm:h-24 rounded-full overflow-hidden ring-4 ring-[#101622] border border-white/20 bg-[#0B101B] shrink-0 group cursor-pointer disabled:cursor-default"
                    >
                      <AvatarMedia
                        src={displayProfile.avatarUrl}
                        isVideo={displayProfile.avatarIsVideo}
                        alt={displayProfile.username}
                        fallbackText={displayProfile.username}
                        accentColor={displayProfile.accentColor}
                        paused={gameRunning}
                        fallbackClassName="w-full h-full flex items-center justify-center font-display text-2xl sm:text-3xl font-bold text-white"
                      />
                      {sanitizeMediaUrl(displayProfile.avatarUrl) && (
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
                      className="relative w-20 h-20 sm:w-24 sm:h-24 rounded-full overflow-hidden ring-4 ring-[#101622] border border-white/20 bg-[#0B101B] shrink-0 group disabled:opacity-60"
                    >
                      <AvatarMedia
                        src={displayProfile.avatarUrl}
                        isVideo={displayProfile.avatarIsVideo}
                        alt={displayProfile.username}
                        fallbackText={displayProfile.username}
                        accentColor={displayProfile.accentColor}
                        paused={gameRunning}
                        fallbackClassName="w-full h-full flex items-center justify-center font-display text-2xl sm:text-3xl font-bold text-white"
                      />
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
                    className="absolute bottom-0 right-0 z-20 w-7 h-7 rounded-full bg-[#182133] hover:bg-[#23304A] border border-white/20 text-slate-100 flex items-center justify-center shadow-lg transition-colors"
                  >
                    <Expand className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="pt-2 min-w-0">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h2
                    id="profile-page-title"
                    className="font-display text-2xl sm:text-[1.75rem] font-semibold tracking-tight text-slate-50 truncate [text-wrap:balance]"
                  >
                    {displayProfile.username}
                  </h2>
                  <span className="font-mono text-sm text-slate-400 tabular-nums">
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
                <div className="flex flex-wrap items-center gap-2 text-xs sm:text-[13px] text-slate-400 mt-1.5 tabular-nums">
                  {displayProfile.discordUsername && (
                    <>
                      <span>Discord: {displayProfile.discordUsername}</span>
                      <span aria-hidden="true" className="text-slate-600">·</span>
                    </>
                  )}
                  <span>
                    {displayGames.length}{' '}
                    {displayGames.length === 1 ? 'Showcased Title' : 'Showcased Titles'}
                  </span>
                  {displaySteamSync?.linked && (
                    <>
                      <span aria-hidden="true" className="text-slate-600">·</span>
                      <span>{displaySteamSync.ownedGames.length} Steam Games</span>
                    </>
                  )}
                  {totalUnlockedCount > 0 && (
                    <>
                      <span aria-hidden="true" className="text-slate-600">·</span>
                      <span>{totalUnlockedCount} Trophies</span>
                    </>
                  )}
                </div>
              </div>
            </div>

            {isViewingFriend ? (
              <div className="shrink-0 flex items-center gap-2.5">
                {onSendMessageToFriend && (
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() => onSendMessageToFriend(displayProfile)}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-100 hover:bg-white text-xs font-semibold text-[#0B101B] shadow-sm whitespace-nowrap shrink-0 transition-colors"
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
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/35 text-xs font-semibold text-emerald-100 whitespace-nowrap shrink-0 transition-colors"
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
                className="shrink-0 relative z-20 inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 disabled:opacity-50 border border-sky-400/35 text-xs font-semibold text-sky-100 cursor-pointer whitespace-nowrap transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                <span>
                  {syncing ? 'Syncing Steam...' : 'Sync Steam Trophies & Games'}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center justify-between gap-3 px-6 sm:px-8 bg-[#0D131E] border-b border-white/[0.07] shrink-0">
          <button
            type="button"
            tabIndex={-1}
            data-controller-ignore="true"
            onClick={() => cycleProfileTab(-1)}
            aria-label="Previous Profile Tab"
            title="Previous Tab (L1 / LB)"
            className="shrink-0 p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.08] transition-colors"
          >
            <ControllerGlyph button="lb" layout={layout} />
          </button>

          <nav className="flex items-center justify-center gap-2 sm:gap-4 flex-1 overflow-x-auto">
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
            ).map((t) => {
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  data-focusable="true"
                  data-controller-default={active ? 'true' : undefined}
                  onClick={() => {
                    if (tab !== t.id) {
                      audioEngine.playNavigate();
                      setTab(t.id);
                      scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                    }
                  }}
                  className={`relative px-3.5 py-3 text-[13px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'text-slate-50'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <span>{t.label}</span>
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-2 bottom-0 h-[2px] rounded-full"
                      style={{ backgroundColor: displayProfile.accentColor || '#FFFFFF' }}
                    />
                  )}
                </button>
              );
            })}
          </nav>

          <button
            type="button"
            tabIndex={-1}
            data-controller-ignore="true"
            onClick={() => cycleProfileTab(1)}
            aria-label="Next Profile Tab"
            title="Next Tab (R1 / RB)"
            className="shrink-0 p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.08] transition-colors"
          >
            <ControllerGlyph button="rb" layout={layout} />
          </button>
        </div>

        {/* Scrollable Content */}
        <div
          ref={scrollContainerRef}
          className="flex-1 overflow-y-auto launcher-scroll p-6 sm:p-8 space-y-6"
        >
          {statusError && (
            <div className="px-4 py-3 rounded-xl bg-rose-500/10 border border-rose-400/25 text-[13px] text-rose-200 flex flex-wrap items-center justify-between gap-3">
              <span>{statusError}</span>
              {!isSteamLinked && (
                <button
                  type="button"
                  data-focusable="true"
                  onClick={onOpenSteamSettings}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs text-white font-semibold whitespace-nowrap shrink-0 transition-colors"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>Open API Vault</span>
                </button>
              )}
            </div>
          )}

          {statusNotice && (
            <div className="px-4 py-3 rounded-xl bg-emerald-500/10 border border-emerald-400/25 text-[13px] text-emerald-200">
              {statusNotice}
            </div>
          )}

          {tab === 'overview' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              {/* Left Column: Customization (self) or Info/Actions (friend) */}
              {isViewingFriend ? (
                <div className="lg:col-span-5 space-y-6">
                  <section className="p-5 rounded-xl bg-white/[0.025] border border-white/[0.07] space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold text-slate-300 tracking-wide">
                        About
                      </h3>
                      <span
                        className="w-3 h-3 rounded-full border border-white/25"
                        style={{ backgroundColor: displayProfile.accentColor }}
                        title="Profile accent"
                      />
                    </div>
                    <p className="text-[13px] text-slate-200 leading-relaxed whitespace-pre-wrap">
                      {displayProfile.bio?.trim() ||
                        `${displayProfile.username} hasn't written a bio yet.`}
                    </p>
                  </section>

                  <section className="p-5 rounded-xl bg-white/[0.025] border border-white/[0.07] divide-y divide-white/[0.06] text-[13px]">
                    <div className="pb-3 flex items-center justify-between gap-3">
                      <span className="text-slate-400">Aether ID</span>
                      <span className="font-mono text-slate-100 tabular-nums">
                        {displayProfile.username} {displayProfile.tagCode}
                      </span>
                    </div>
                    <div className="py-3 flex items-center justify-between gap-3">
                      <span className="text-slate-400">Discord</span>
                      <span className="font-mono text-slate-200">
                        {displayProfile.discordUsername || 'Not linked'}
                      </span>
                    </div>
                    <div className="pt-3 flex items-center justify-between gap-3">
                      <span className="text-slate-400">SteamID64</span>
                      <span className="font-mono text-slate-200 tabular-nums">
                        {displayProfile.steamId64 || 'Not linked'}
                      </span>
                    </div>
                  </section>

                  <section className="p-5 rounded-xl bg-white/[0.025] border border-white/[0.07] space-y-3">
                    <h3 className="text-xs font-semibold text-slate-300 tracking-wide">
                      Quick Actions
                    </h3>
                    <div className="flex flex-wrap gap-2.5">
                      {onSendMessageToFriend && (
                        <button
                          type="button"
                          data-focusable="true"
                          onClick={() => onSendMessageToFriend(displayProfile)}
                          className="flex-1 min-w-[130px] inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-white text-xs font-semibold text-[#0B101B] whitespace-nowrap transition-colors"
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
                          className="flex-1 min-w-[130px] inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/35 text-xs font-semibold text-emerald-100 whitespace-nowrap transition-colors"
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
                        className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/15 border border-rose-400/20 text-xs font-medium text-rose-200 transition-colors"
                      >
                        <UserMinus className="w-3.5 h-3.5" />
                        <span>Remove Friend</span>
                      </button>
                    ) : (
                      <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-400/30 flex items-center justify-between gap-2 text-xs">
                        <span className="text-rose-100">
                          Remove {displayProfile.username}?
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            data-focusable="true"
                            disabled={removingFriend}
                            onClick={handleConfirmRemoveFriend}
                            className="px-3 py-1.5 rounded-lg bg-rose-500 hover:bg-rose-400 disabled:opacity-50 text-white font-semibold"
                          >
                            {removingFriend ? 'Removing...' : 'Confirm'}
                          </button>
                          <button
                            type="button"
                            data-focusable="true"
                            onClick={() => setConfirmRemoveFriend(false)}
                            className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </section>
                </div>
              ) : (
                <form
                  onSubmit={handleSaveDetails}
                  className="lg:col-span-5 p-5 sm:p-6 rounded-xl bg-white/[0.025] border border-white/[0.07] space-y-5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-slate-300 tracking-wide">
                      Profile Details
                    </h3>
                    {hasUnsavedDetails && (
                      <span className="text-[11px] font-medium text-amber-300">
                        Unsaved changes
                      </span>
                    )}
                  </div>

                  <div className="space-y-4">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="prof-gamertag"
                          className="block text-xs font-medium text-slate-300"
                        >
                          Gamertag
                        </label>
                        <span className="font-mono text-xs text-slate-400 tabular-nums">
                          {profile.tagCode}
                        </span>
                      </div>
                      <input
                        id="prof-gamertag"
                        type="text"
                        minLength={2}
                        maxLength={24}
                        disabled={gamertagCooldown.locked}
                        value={gamertagCooldown.locked ? profile.username : editingUsername}
                        onChange={(e) => {
                          if (!gamertagCooldown.locked) {
                            setEditingUsername(e.target.value);
                          }
                        }}
                        aria-describedby="prof-gamertag-cooldown"
                        placeholder="Enter your Gamertag..."
                        className={`w-full bg-[#0B101B]/90 border border-white/[0.09] focus:border-sky-400/50 focus:outline-none rounded-xl px-3.5 py-2.5 text-[13px] text-slate-100 placeholder:text-slate-500 transition-colors ${
                          gamertagCooldown.locked ? 'opacity-65 cursor-not-allowed' : ''
                        }`}
                      />
                      <p
                        id="prof-gamertag-cooldown"
                        className={`flex items-center gap-1.5 text-[11px] leading-snug ${
                          gamertagCooldown.locked ? 'text-amber-300/90' : 'text-slate-400'
                        }`}
                      >
                        {gamertagCooldown.locked ? (
                          <>
                            <Lock className="w-3 h-3 shrink-0" />
                            <span>
                              Editable once per {GAMERTAG_COOLDOWN_DAYS} days · Next change{' '}
                              {gamertagUnlockLabel
                                ? `on ${gamertagUnlockLabel}`
                                : `in ${gamertagCooldown.remainingDays} day(s)`}
                            </span>
                          </>
                        ) : (
                          <span>
                            You can change your Gamertag once every {GAMERTAG_COOLDOWN_DAYS} days.
                          </span>
                        )}
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="prof-bio"
                          className="block text-xs font-medium text-slate-300"
                        >
                          Bio / Status
                        </label>
                        <span className="text-[11px] text-slate-500 tabular-nums">
                          {editingBio.length}/160
                        </span>
                      </div>
                      <textarea
                        id="prof-bio"
                        rows={3}
                        maxLength={160}
                        value={editingBio}
                        onChange={(e) => setEditingBio(e.target.value)}
                        placeholder="Share your status or favorite co-op genres..."
                        className="w-full bg-[#0B101B]/90 border border-white/[0.09] focus:border-sky-400/50 focus:outline-none rounded-xl p-3.5 text-[13px] leading-relaxed text-slate-100 placeholder:text-slate-500 resize-none transition-colors"
                      />
                    </div>
                  </div>

                  <div className="pt-4 border-t border-white/[0.06] space-y-4">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="prof-discord"
                        className="block text-xs font-medium text-slate-300"
                      >
                        Linked Discord Username
                      </label>
                      <input
                        id="prof-discord"
                        type="text"
                        maxLength={32}
                        value={editingDiscord}
                        onChange={(e) => setEditingDiscord(e.target.value)}
                        placeholder="@username"
                        className="w-full bg-[#0B101B]/90 border border-white/[0.09] focus:border-sky-400/50 focus:outline-none rounded-xl px-3.5 py-2.5 text-[13px] font-mono text-slate-100 placeholder:text-slate-500 transition-colors"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="prof-steamid"
                        className="block text-xs font-medium text-slate-300"
                      >
                        SteamID64 (For Wishlist &amp; Trophies)
                      </label>
                      <input
                        id="prof-steamid"
                        type="text"
                        maxLength={24}
                        value={editingSteamId}
                        onChange={(e) => setEditingSteamId(e.target.value)}
                        placeholder="76561198000000000"
                        className="w-full bg-[#0B101B]/90 border border-white/[0.09] focus:border-sky-400/50 focus:outline-none rounded-xl px-3.5 py-2.5 text-[13px] font-mono tabular-nums text-slate-100 placeholder:text-slate-500 transition-colors"
                      />
                    </div>
                  </div>

                  <div className="pt-4 border-t border-white/[0.06] space-y-4">
                    <div className="space-y-2.5">
                      <span className="block text-xs font-medium text-slate-300">
                        Profile Accent
                      </span>
                      <div className="flex flex-wrap items-center gap-2.5">
                        {ACCENT_OPTIONS.map((hex) => {
                          const selected = profile.accentColor === hex;
                          return (
                            <button
                              key={hex}
                              type="button"
                              data-focusable="true"
                              onClick={() => void handleSelectAccent(hex)}
                              aria-label={`Accent color ${hex}`}
                              aria-pressed={selected}
                              className={`w-8 h-8 rounded-full flex items-center justify-center transition-transform ${
                                selected
                                  ? 'ring-2 ring-white ring-offset-2 ring-offset-[#101622] scale-105'
                                  : 'opacity-75 hover:opacity-100'
                              }`}
                              style={{ backgroundColor: hex }}
                            >
                              {selected && (
                                <Check className="w-3.5 h-3.5 text-[#0B101B] stroke-[2.75]" />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="space-y-2.5">
                      <span className="block text-xs font-medium text-slate-300">
                        Profile Effect
                      </span>
                      <div className="grid grid-cols-2 gap-2">
                        {PROFILE_EFFECT_OPTIONS.map((opt) => {
                          const active = editingEffect === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              data-focusable="true"
                              aria-pressed={active}
                              onClick={() => void handleSelectProfileEffect(opt.id)}
                              className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl border text-left transition-colors ${
                                active
                                  ? 'bg-white/[0.1] border-white/40 text-white'
                                  : 'bg-[#0B101B]/75 border-white/[0.08] text-slate-300 hover:border-white/20 hover:text-white'
                              }`}
                            >
                              <span
                                aria-hidden="true"
                                className="w-4 h-4 rounded-full shrink-0 border border-white/25"
                                style={{ background: opt.swatch }}
                              />
                              <span className="text-xs font-medium truncate">
                                {opt.label}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  <button
                    type="submit"
                    data-focusable="true"
                    disabled={savingDetails}
                    className="w-full py-2.5 px-4 rounded-xl bg-slate-100 hover:bg-white disabled:opacity-60 text-[13px] font-semibold text-[#0B101B] transition-colors"
                  >
                    {savingDetails ? 'Saving Customization...' : 'Save Profile Customization'}
                  </button>
                </form>
              )}

              {/* Right Column: Showcased Games & Synced Steam Library */}
              <div className="lg:col-span-7 space-y-6">
                <section className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-100">
                      {isViewingFriend
                        ? `${displayProfile.username}'s Showcased Games`
                        : 'Owned Games Showcase'}
                    </h3>
                    {!isViewingFriend && sortedGames.length > 0 && (
                      <span className="text-xs text-slate-400">
                        Pin favorites to the top
                      </span>
                    )}
                  </div>

                  {sortedGames.length === 0 ? (
                    <div className="p-8 rounded-xl bg-white/[0.02] border border-dashed border-white/[0.1] text-center space-y-2">
                      <Gamepad2 className="w-6 h-6 mx-auto text-slate-500" />
                      <p className="text-[13px] text-slate-400 leading-relaxed">
                        {loadingFriend
                          ? 'Loading showcased games...'
                          : isViewingFriend
                            ? `${displayProfile.username} hasn't showcased any PC games yet.`
                            : 'No .exe games added yet. Click "+ Add Game" on the main dashboard to populate your showcase.'}
                      </p>
                    </div>
                  ) : (
                    <div className="rounded-xl bg-white/[0.025] border border-white/[0.07] divide-y divide-white/[0.06] overflow-hidden">
                      {sortedGames.map((g) => (
                        <div
                          key={g.id}
                          className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-white/[0.025] transition-colors"
                        >
                          <div className="flex items-center gap-3.5 min-w-0">
                            {g.coverUrl ? (
                              <img
                                src={g.coverUrl}
                                alt={g.title}
                                referrerPolicy="no-referrer"
                                className="w-9 h-12 rounded-md object-cover shrink-0 bg-[#0B101B]"
                              />
                            ) : (
                              <div className="w-9 h-12 rounded-md bg-[#0B101B] border border-white/[0.08] flex items-center justify-center shrink-0">
                                <Gamepad2 className="w-4 h-4 text-slate-500" />
                              </div>
                            )}
                            <div className="min-w-0">
                              <p className="text-[13px] font-medium text-slate-100 truncate">
                                {g.title}
                              </p>
                              <p className="text-xs text-slate-400 tabular-nums mt-0.5">
                                {g.playtimeHours.toFixed(1)} hrs played
                              </p>
                            </div>
                          </div>
                          {isViewingFriend ? (
                            g.pinned && (
                              <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-300 shrink-0">
                                <Pin className="w-3 h-3" />
                                <span>Pinned</span>
                              </span>
                            )
                          ) : (
                            <button
                              type="button"
                              data-focusable="true"
                              onClick={() => {
                                audioEngine.playConfirm();
                                onTogglePinGame(g.id);
                              }}
                              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border whitespace-nowrap shrink-0 transition-colors ${
                                g.pinned
                                  ? 'bg-amber-400/15 border-amber-400/35 text-amber-200'
                                  : 'bg-white/[0.04] border-white/[0.09] text-slate-300 hover:text-white hover:bg-white/[0.08]'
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
                </section>

                {displaySteamSync?.linked && displaySteamSync.ownedGames.length > 0 && (
                  <section className="space-y-3 pt-2">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-sky-200">
                        Synced Steam Account ({displaySteamSync.ownedGames.length} Games)
                      </h3>
                      <div className="flex items-center gap-3">
                        <span className="text-xs text-slate-400">
                          {displaySteamSync.personaName}
                        </span>
                        {displaySteamSync.ownedGames.length > 6 && (
                          <button
                            type="button"
                            data-focusable="true"
                            onClick={() => setShowAllSteamGames((prev) => !prev)}
                            className="text-xs font-medium text-sky-300 hover:text-sky-200 whitespace-nowrap transition-colors"
                          >
                            {showAllSteamGames
                              ? 'Show Fewer'
                              : `Show All (${displaySteamSync.ownedGames.length})`}
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {(showAllSteamGames
                        ? displaySteamSync.ownedGames
                        : displaySteamSync.ownedGames.slice(0, 6)
                      ).map((sg) => (
                        <div
                          key={sg.appId}
                          className="flex items-center gap-3 p-3 rounded-xl bg-white/[0.025] border border-white/[0.07]"
                        >
                          {sg.coverUrl ? (
                            <img
                              src={sg.coverUrl}
                              alt={sg.name}
                              referrerPolicy="no-referrer"
                              className="w-9 h-12 rounded-md object-cover shrink-0 bg-[#0B101B]"
                            />
                          ) : (
                            <div className="w-9 h-12 rounded-md bg-[#0B101B] border border-white/[0.08] flex items-center justify-center shrink-0">
                              <Gamepad2 className="w-4 h-4 text-slate-500" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="text-[13px] font-medium text-slate-100 truncate">
                              {sg.name}
                            </p>
                            <p className="text-xs text-slate-400 tabular-nums mt-0.5">
                              {sg.playtimeHours.toFixed(1)} hrs
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}
              </div>
            </div>
          )}

          {tab === 'wishlist' && (
            <div className="space-y-6">
              {!isViewingFriend && (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <form
                    onSubmit={handleAddManualWishlist}
                    className="flex items-center gap-2.5 flex-1 min-w-[260px]"
                  >
                    <label htmlFor="prof-wishlist-input" className="sr-only">
                      Add game title to wishlist
                    </label>
                    <input
                      id="prof-wishlist-input"
                      type="text"
                      aria-label="Add game title to wishlist"
                      value={wishlistInput}
                      onChange={(e) => setWishlistInput(e.target.value)}
                      placeholder="Add game title to wishlist..."
                      className="flex-1 bg-[#0B101B]/90 border border-white/[0.09] focus:border-sky-400/50 focus:outline-none rounded-xl px-4 py-2.5 text-[13px] text-slate-100 placeholder:text-slate-500 transition-colors"
                    />
                    <button
                      type="submit"
                      data-focusable="true"
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-white text-xs font-semibold text-[#0B101B] whitespace-nowrap shrink-0 transition-colors"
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
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.1] disabled:opacity-50 text-xs font-medium text-slate-100 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                    <span>{syncing ? 'Syncing Steam...' : 'Sync Steam Wishlist'}</span>
                  </button>
                </div>
              )}

              {displayWishlist.length === 0 ? (
                <div className="p-12 rounded-xl bg-white/[0.02] border border-dashed border-white/[0.1] text-center space-y-2.5">
                  <Heart className="w-7 h-7 mx-auto text-slate-500" />
                  <p className="text-[13px] text-slate-400">
                    {loadingFriend
                      ? 'Loading wishlist...'
                      : isViewingFriend
                        ? `${displayProfile.username}'s wishlist is currently empty.`
                        : 'Your wishlist is currently empty.'}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {displayWishlist.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-white/[0.025] border border-white/[0.07] hover:bg-white/[0.045] transition-colors"
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        {item.coverUrl ? (
                          <img
                            src={item.coverUrl}
                            alt={item.title}
                            referrerPolicy="no-referrer"
                            className="w-10 h-14 rounded-md object-cover shrink-0 bg-[#0B101B]"
                          />
                        ) : (
                          <div className="w-10 h-14 rounded-md bg-[#0B101B] border border-white/[0.08] flex items-center justify-center shrink-0">
                            <Gamepad2 className="w-4 h-4 text-slate-500" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="text-[13px] font-medium text-slate-100 truncate">
                            {item.title}
                          </p>
                          <p className="text-xs text-slate-400 mt-0.5">
                            {item.source === 'steam' ? 'Steam Sync' : 'Manual'}
                          </p>
                        </div>
                      </div>
                      {!isViewingFriend && (
                        <button
                          type="button"
                          data-focusable="true"
                          onClick={() => {
                            audioEngine.playBack();
                            onRemoveWishlistItem(item.id);
                          }}
                          aria-label={`Remove ${item.title}`}
                          className="p-2 rounded-lg text-slate-500 hover:text-rose-300 hover:bg-rose-500/10 transition-colors shrink-0"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'trophies' && (
            <div className="space-y-6">
              {effectiveTrophyTotals && (
                <div className="p-5 rounded-xl bg-white/[0.03] border border-sky-400/20 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-semibold text-slate-100">
                      {effectiveSteamPersona || displayProfile.username}&apos;s Trophy Cabinet
                    </p>
                    <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
                      {effectiveTrophyTotals.unlockedCount} of{' '}
                      {effectiveTrophyTotals.totalCount} achievements across synced games
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-5 text-xs sm:text-[13px] tabular-nums font-medium">
                    <span className="text-amber-400/90">
                      Bronze: {effectiveTrophyTotals.bronze}
                    </span>
                    <span className="text-slate-200">
                      Silver: {effectiveTrophyTotals.silver}
                    </span>
                    <span className="text-amber-300">
                      Gold: {effectiveTrophyTotals.gold}
                    </span>
                    <span className="text-sky-300 font-semibold">
                      Platinum: {effectiveTrophyTotals.platinum}
                    </span>
                  </div>
                </div>
              )}

              {!isViewingFriend && (
                <div className="flex flex-wrap items-center gap-3">
                  <form
                    onSubmit={handleFetchSteamTrophies}
                    className="flex items-center gap-2.5 flex-1 min-w-[260px]"
                  >
                    <label htmlFor="prof-trophy-appid" className="sr-only">
                      Steam AppID
                    </label>
                    <input
                      id="prof-trophy-appid"
                      type="text"
                      aria-label="Steam AppID"
                      value={trophyAppId}
                      onChange={(e) => setTrophyAppId(e.target.value)}
                      placeholder="Enter Steam AppID (e.g. 1245620)..."
                      className="flex-1 bg-[#0B101B]/90 border border-white/[0.09] focus:border-sky-400/50 focus:outline-none rounded-xl px-4 py-2.5 text-[13px] font-mono tabular-nums text-slate-100 placeholder:text-slate-500 transition-colors"
                    />
                    <button
                      type="submit"
                      data-focusable="true"
                      data-controller-focusable="true"
                      disabled={syncing}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-white disabled:opacity-50 text-xs font-semibold text-[#0B101B] cursor-pointer whitespace-nowrap shrink-0 transition-colors"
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
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 disabled:opacity-50 border border-sky-400/35 text-xs font-semibold text-sky-100 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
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
                        className={`px-3.5 py-2 rounded-xl border text-xs whitespace-nowrap shrink-0 tabular-nums transition-colors ${
                          active
                            ? 'bg-slate-100 text-[#0B101B] border-slate-100 font-semibold'
                            : 'bg-white/[0.03] border-white/[0.08] text-slate-300 hover:border-white/25 hover:text-white'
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
                  <div className="p-5 rounded-xl bg-white/[0.025] border border-white/[0.08] space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <p className="text-sm font-semibold text-slate-100">
                          {activeTrophyView.gameName}
                        </p>
                        <p className="text-xs text-slate-400 tabular-nums mt-0.5">
                          {activeTrophyView.summary.completionPct}% Completion
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-4 text-xs sm:text-[13px] tabular-nums">
                        <span className="text-amber-400/90">
                          Bronze: {activeTrophyView.summary.bronze}
                        </span>
                        <span className="text-slate-200">
                          Silver: {activeTrophyView.summary.silver}
                        </span>
                        <span className="text-amber-300">
                          Gold: {activeTrophyView.summary.gold}
                        </span>
                        <span className="text-sky-300 font-semibold">
                          {activeTrophyView.summary.platinum
                            ? 'Platinum Unlocked'
                            : 'No Platinum'}
                        </span>
                      </div>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-white/[0.07] overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${Math.max(0, Math.min(100, activeTrophyView.summary.completionPct))}%`,
                          backgroundColor: displayProfile.accentColor || '#38BDF8',
                        }}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {activeTrophyView.achievements.map((a) => (
                      <div
                        key={a.apiName}
                        className={`flex items-center gap-3.5 p-3.5 rounded-xl border ${
                          a.unlocked
                            ? 'bg-white/[0.035] border-white/[0.12]'
                            : 'bg-white/[0.015] border-white/[0.05] opacity-60'
                        }`}
                      >
                        {a.iconUrl ? (
                          <img
                            src={a.iconUrl}
                            alt=""
                            referrerPolicy="no-referrer"
                            className="w-8 h-8 rounded-md object-cover shrink-0 bg-[#0B101B]"
                          />
                        ) : (
                          <Award
                            className={`w-5 h-5 shrink-0 ${
                              a.tier === 'gold'
                                ? 'text-amber-300'
                                : a.tier === 'silver'
                                  ? 'text-slate-200'
                                  : 'text-amber-400/90'
                            }`}
                          />
                        )}
                        <div className="min-w-0">
                          <p className="text-[13px] font-medium text-slate-100 truncate">
                            {a.title}
                          </p>
                          <p className="text-xs text-slate-400 truncate mt-0.5">
                            {a.description || (a.unlocked ? 'Unlocked' : 'Locked')}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="p-10 rounded-xl bg-white/[0.02] border border-dashed border-white/[0.1] text-center space-y-2.5">
                  <Trophy className="w-7 h-7 mx-auto text-slate-500" />
                  <p className="text-[13px] text-slate-400 max-w-xl mx-auto leading-relaxed">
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
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer Action Bar */}
        <div className="px-6 sm:px-8 py-3.5 border-t border-white/[0.07] bg-[#0D131E] flex items-center justify-between text-xs text-slate-400 shrink-0">
          <div className="flex items-center gap-5">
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
            className="px-4 py-2 rounded-lg text-xs font-medium text-slate-200 hover:text-white hover:bg-white/10 whitespace-nowrap shrink-0 transition-colors"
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
              data-controller-default="true"
              onClick={() => {
                audioEngine.playBack();
                setAvatarLightboxOpen(false);
              }}
              aria-label="Close full avatar preview"
              className="self-end p-2.5 rounded-full bg-white/10 hover:bg-white/20 border border-white/20 text-white"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="w-full max-h-[72vh] rounded-2xl overflow-hidden bg-[#101622] border border-white/15 flex items-center justify-center p-2">
              <AvatarMedia
                src={displayProfile.avatarUrl}
                isVideo={displayProfile.avatarIsVideo}
                alt={`${displayProfile.username} full avatar`}
                fallbackText={displayProfile.username}
                accentColor={displayProfile.accentColor}
                paused={gameRunning}
                controls={true}
                className="max-w-full max-h-[68vh] object-contain rounded-xl"
                fallbackClassName="w-40 h-40 rounded-full flex items-center justify-center font-display text-5xl font-bold text-white"
              />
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
