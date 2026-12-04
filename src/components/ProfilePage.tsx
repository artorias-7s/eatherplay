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
import { useLanguage } from '../context/LanguageContext';
import { audioEngine } from '../utils/audioEngine';
import {
  GAMERTAG_COOLDOWN_DAYS,
  formatGamertagUnlockDate,
  getGamertagCooldownStatus,
  recordGamertagChangeTimestamp,
} from '../utils/gamertagCooldown';
import { AvatarMedia, sanitizeMediaUrl } from './AvatarMedia';
import {
  DisplayNameFontId,
  ExeGame,
  LauncherSettings,
  ProfileBannerPresetId,
  ProfileEffectId,
  ProfileNameplateId,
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
  parseSupabaseStoragePublicUrl,
  removeFriendRelation,
  resolveSupabaseStorageMediaUrl,
  subscribeToAetherPresence,
  subscribeToProfilesUpdates,
  updateCloudProfile,
  uploadProfileMediaToCloud,
} from '../utils/supabaseClient';
import { ControllerGlyph } from './ControllerGlyph';
import {
  DisplayNameText,
  NameplateBackdrop,
  ProfileBannerArt,
} from './ProfileCosmetics';
import {
  PROFILE_EFFECT_OPTIONS,
  ProfileEffectFrame,
  normalizeProfileEffect,
} from './ProfileEffectFrame';
import {
  DISPLAY_NAME_FONTS,
  PROFILE_BANNER_PRESETS,
  PROFILE_NAMEPLATES,
  normalizeDisplayNameFont,
  normalizeProfileBannerPreset,
  normalizeProfileNameplate,
} from '../utils/profileCosmetics';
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
  const [editingBannerPreset, setEditingBannerPreset] = useState<ProfileBannerPresetId>(
    () => normalizeProfileBannerPreset(profile.bannerPreset),
  );
  const [editingDisplayNameFont, setEditingDisplayNameFont] = useState<DisplayNameFontId>(
    () => normalizeDisplayNameFont(profile.displayNameFont),
  );
  const [editingNameplate, setEditingNameplate] = useState<ProfileNameplateId>(() =>
    normalizeProfileNameplate(profile.nameplate),
  );
  const [cosmeticsStudioTab, setCosmeticsStudioTab] = useState<
    'decorations' | 'banners' | 'fonts' | 'nameplates'
  >('decorations');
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
  const [resolvedBannerUrl, setResolvedBannerUrl] = useState<string | null>(null);
  const [bannerFailed, setBannerFailed] = useState(false);
  const bannerRecoveryAttemptedRef = useRef<string | null>(null);
  const autoSyncedOnOpenRef = useRef(false);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  const { language, t, tr } = useLanguage();
  const { layout } = useController();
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
        const msg = tr(
          'Steam Web API syncing runs in the Windows 11 Electron app to bypass browser CORS.',
          'La synchronisation de l’API Web Steam fonctionne dans l’application Electron Windows 11 pour contourner les restrictions CORS.',
        );
        if (!silent) {
          setStatusError(msg);
          onNotify(tr('Electron Required', 'Electron requis'), msg, 'trophy');
        }
        return;
      }

      if (!hasKey || !validId) {
        const msg = !hasKey
          ? tr(
              'Steam Web API Key is missing. Open Settings → API Vault to add it.',
              'La clé API Web Steam est manquante. Ouvrez Paramètres → Coffre API pour l’ajouter.',
            )
          : tr(
              'Enter a valid 17-digit SteamID64 to link and sync your Steam account.',
              'Saisissez un SteamID64 valide à 17 chiffres pour lier et synchroniser votre compte Steam.',
            );
        if (!silent) {
          setStatusError(msg);
          onNotify(tr('Steam Not Linked', 'Steam non lié'), msg, 'trophy');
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
            const warn = tr(
              `Steam Linked (${synced.personaName}), but your Steam Game Details are set to Private.`,
              `Compte Steam lié (${synced.personaName}), mais vos détails de jeux Steam sont définis sur Privé.`,
            );
            setStatusError(warn);
            onNotify(tr('Steam Privacy Notice', 'Confidentialité Steam'), warn, 'trophy');
          } else if (!silent) {
            setStatusNotice(
              tr(
                `Synced ${synced.personaName}: ${synced.ownedGames.length} games, ${synced.trophyTotals.unlockedCount} unlocked achievements.`,
                `Synchronisation réussie (${synced.personaName}) : ${synced.ownedGames.length} jeux, ${synced.trophyTotals.unlockedCount} succès débloqués.`,
              ),
            );
          }
          if (synced.gameTrophies.length > 0 && !selectedSyncedGame) {
            setSelectedSyncedGame(synced.gameTrophies[0]);
          }
        }
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : tr('Unable to sync Steam profile.', 'Impossible de synchroniser le profil Steam.');
        setStatusError(msg);
        onNotify(tr('Steam Sync Failed', 'Échec synchro Steam'), msg, 'trophy');
      } finally {
        setLocalSyncing(false);
      }
    },
    [onNotify, onSyncSteamProfile, resolveCredentials, selectedSyncedGame, syncing, tr],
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
    setEditingBannerPreset(normalizeProfileBannerPreset(profile.bannerPreset));
    setEditingDisplayNameFont(normalizeDisplayNameFont(profile.displayNameFont));
    setEditingNameplate(normalizeProfileNameplate(profile.nameplate));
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
    profile.bannerPreset,
    profile.bio,
    profile.discordUsername,
    profile.displayNameFont,
    profile.nameplate,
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

  const rawDisplayProfile = isViewingFriend
    ? friendProfile || viewedProfileHint || profile
    : profile;
  const displayProfile = isViewingFriend
    ? applyLivePresenceToProfile(rawDisplayProfile, presenceSnapshot)
    : rawDisplayProfile;
  const rawBannerUrl = sanitizeMediaUrl(displayProfile.bannerUrl);

  useEffect(() => {
    setResolvedBannerUrl(null);
    setBannerFailed(false);
    bannerRecoveryAttemptedRef.current = null;
  }, [rawBannerUrl]);

  if (!isOpen) return null;

  const effectiveBannerUrl = resolvedBannerUrl || rawBannerUrl;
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
        setStatusNotice(
          tr(
            'Profile avatar updated and synced.',
            'Avatar du profil mis à jour et synchronisé.',
          ),
        );
      } catch (err) {
        setStatusError(
          err instanceof Error
            ? `${tr('Cloud avatar upload failed', 'Échec du téléversement de l’avatar')} : ${err.message}`
            : tr(
                'Unable to upload avatar to Supabase Storage.',
                'Impossible de téléverser l’avatar vers le stockage cloud.',
              ),
        );
        return;
      } finally {
        setUploadingMedia(null);
      }
    }

    onUpdateProfile({
      ...profile,
      email: profile.email,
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
        await updateCloudProfile(profile.id, {
          banner_url: finalUrl,
          banner_preset: 'none',
        });
        setStatusNotice(
          tr(
            'Profile banner updated and synced.',
            'Bannière du profil mise à jour et synchronisée.',
          ),
        );
      } catch (err) {
        setStatusError(
          err instanceof Error
            ? `${tr('Cloud banner upload failed', 'Échec du téléversement de la bannière')} : ${err.message}`
            : tr(
                'Unable to upload banner to Supabase Storage.',
                'Impossible de téléverser la bannière vers le stockage cloud.',
              ),
        );
        return;
      } finally {
        setUploadingMedia(null);
      }
    }

    setEditingBannerPreset('none');
    onUpdateProfile({
      ...profile,
      email: profile.email,
      bannerUrl: finalUrl,
      bannerPreset: 'none',
    });
  };

  const handleConfirmRemoveFriend = async () => {
    if (!isViewingFriend || !displayProfile.id || removingFriend) return;
    setRemovingFriend(true);
    try {
      await removeFriendRelation(profile.id, displayProfile.id);
      onNotify(
        tr('Friend Removed', 'Ami retiré'),
        tr(
          `${displayProfile.username} was removed from your friends list.`,
          `${displayProfile.username} a été retiré de votre liste d’amis.`,
        ),
        'friend',
      );
      onFriendRemoved?.(displayProfile.id);
      onClose();
    } catch (err) {
      setStatusError(
        err instanceof Error
          ? err.message
          : tr('Unable to remove friend right now.', 'Impossible de retirer cet ami pour le moment.'),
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
          err instanceof Error
            ? err.message
            : tr('Unable to sync accent color.', 'Impossible de synchroniser la couleur d’accent.'),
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
          err instanceof Error
            ? err.message
            : tr('Unable to sync profile effect.', 'Impossible de synchroniser l’effet de profil.'),
        );
      }
    }
  };

  const handleSelectBannerPreset = async (presetId: ProfileBannerPresetId) => {
    const normalized = normalizeProfileBannerPreset(presetId);
    audioEngine.playConfirm();
    setEditingBannerPreset(normalized);
    setStatusError(null);
    const optimistic: UserProfile = { ...profile, bannerPreset: normalized };
    onUpdateProfile(optimistic);
    if (profile.isCloudAccount) {
      try {
        const cloudUpdated = await updateCloudProfile(profile.id, {
          banner_preset: normalized,
        });
        onUpdateProfile({
          ...optimistic,
          ...cloudUpdated,
          bannerPreset: normalized,
          email: optimistic.email || cloudUpdated.email,
        });
      } catch (err) {
        setStatusError(
          err instanceof Error
            ? err.message
            : tr('Unable to sync banner decoration.', 'Impossible de synchroniser la bannière décorative.'),
        );
      }
    }
  };

  const handleSelectDisplayNameFont = async (fontId: DisplayNameFontId) => {
    const normalized = normalizeDisplayNameFont(fontId);
    audioEngine.playConfirm();
    setEditingDisplayNameFont(normalized);
    setStatusError(null);
    const optimistic: UserProfile = { ...profile, displayNameFont: normalized };
    onUpdateProfile(optimistic);
    if (profile.isCloudAccount) {
      try {
        const cloudUpdated = await updateCloudProfile(profile.id, {
          display_name_font: normalized,
        });
        onUpdateProfile({
          ...optimistic,
          ...cloudUpdated,
          displayNameFont: normalized,
          email: optimistic.email || cloudUpdated.email,
        });
      } catch (err) {
        setStatusError(
          err instanceof Error
            ? err.message
            : tr('Unable to sync display name font.', 'Impossible de synchroniser la police du nom.'),
        );
      }
    }
  };

  const handleSelectNameplate = async (nameplateId: ProfileNameplateId) => {
    const normalized = normalizeProfileNameplate(nameplateId);
    audioEngine.playConfirm();
    setEditingNameplate(normalized);
    setStatusError(null);
    const optimistic: UserProfile = { ...profile, nameplate: normalized };
    onUpdateProfile(optimistic);
    if (profile.isCloudAccount) {
      try {
        const cloudUpdated = await updateCloudProfile(profile.id, {
          nameplate: normalized,
        });
        onUpdateProfile({
          ...optimistic,
          ...cloudUpdated,
          nameplate: normalized,
          email: optimistic.email || cloudUpdated.email,
        });
      } catch (err) {
        setStatusError(
          err instanceof Error
            ? err.message
            : tr('Unable to sync nameplate.', 'Impossible de synchroniser la plaque nominative.'),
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
        tr(
          `Gamertag can only be edited once every ${GAMERTAG_COOLDOWN_DAYS} days. Next change available ${
            unlockText ? `on ${unlockText}` : `in ${cooldown.remainingDays} day(s)`
          }.`,
          `Le Gamertag ne peut être modifié qu’une fois tous les ${GAMERTAG_COOLDOWN_DAYS} jours. Prochaine modification disponible ${
            unlockText ? `le ${unlockText}` : `dans ${cooldown.remainingDays} jour(s)`
          }.`,
        ),
      );
      return;
    }

    if (candidateRawUsername.length < 2 || candidateRawUsername.length > 24) {
      audioEngine.playError();
      setStatusError(
        tr(
          'Gamertag must be between 2 and 24 characters.',
          'Le Gamertag doit contenir entre 2 et 24 caractères.',
        ),
      );
      return;
    }

    const usernameCheck = evaluateTextSafety(candidateRawUsername);
    if (!usernameCheck.allowed) {
      audioEngine.playError();
      setStatusError(
        usernameCheck.reason ||
          tr('Gamertag blocked by safety policy.', 'Gamertag bloqué par le filtre de sécurité.'),
      );
      return;
    }
    const cleanUsername = usernameCheck.sanitizedText.trim();
    const isUsernameChanging =
      !cooldown.locked &&
      cleanUsername.toLowerCase() !== previousUsername.toLowerCase();

    const bioCheck = evaluateTextSafety(editingBio);
    if (!bioCheck.allowed) {
      audioEngine.playError();
      setStatusError(
        bioCheck.reason ||
          tr('Bio blocked by safety policy.', 'Bio bloquée par le filtre de sécurité.'),
      );
      return;
    }

    const cleanSteamId = editingSteamId.trim();
    if (cleanSteamId && !/^\d{17}$/.test(cleanSteamId)) {
      audioEngine.playError();
      setStatusError(
        tr(
          'SteamID64 must be a valid 17-digit number (leave blank if unlinked).',
          'Le SteamID64 doit comporter 17 chiffres valides (laissez vide si non lié).',
        ),
      );
      return;
    }
    const nextEffect = normalizeProfileEffect(editingEffect);
    const nextBannerPreset = normalizeProfileBannerPreset(editingBannerPreset);
    const nextDisplayFont = normalizeDisplayNameFont(editingDisplayNameFont);
    const nextNameplate = normalizeProfileNameplate(editingNameplate);

    setSavingDetails(true);
    try {
      if (profile.isCloudAccount && isUsernameChanging) {
        const avail = await checkUsernameAvailability(cleanUsername, profile.id);
        if (!avail.available) {
          audioEngine.playError();
          setStatusError(
            avail.reason ||
              tr(
                'That Gamertag is already taken — choose another.',
                'Ce Gamertag est déjà utilisé — choisissez-en un autre.',
              ),
          );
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
        bannerPreset: nextBannerPreset,
        displayNameFont: nextDisplayFont,
        nameplate: nextNameplate,
      };

      if (profile.isCloudAccount) {
        const cloudUpdated = await updateCloudProfile(profile.id, {
          ...(isUsernameChanging ? { username: updated.username } : {}),
          bio: updated.bio,
          discord_username: updated.discordUsername,
          steam_id64: updated.steamId64,
          accent_color: updated.accentColor,
          profile_effect: nextEffect,
          banner_preset: nextBannerPreset,
          display_name_font: nextDisplayFont,
          nameplate: nextNameplate,
        });
        onUpdateProfile({
          ...updated,
          ...cloudUpdated,
          profileEffect: nextEffect,
          bannerPreset: nextBannerPreset,
          displayNameFont: nextDisplayFont,
          nameplate: nextNameplate,
          usernameChangedAt: cloudUpdated.usernameChangedAt || nextUsernameChangedAt,
          email: updated.email || cloudUpdated.email,
        });
      } else {
        onUpdateProfile(updated);
      }

      audioEngine.playConfirm();
      setStatusNotice(
        isUsernameChanging
          ? tr(
              `Profile saved! Your Gamertag is locked for the next ${GAMERTAG_COOLDOWN_DAYS} days.`,
              `Profil enregistré ! Votre Gamertag est verrouillé pour les ${GAMERTAG_COOLDOWN_DAYS} prochains jours.`,
            )
          : tr('Profile customization saved.', 'Personnalisation du profil enregistrée.'),
      );
    } catch (err) {
      audioEngine.playError();
      setStatusError(
        err instanceof Error
          ? err.message
          : tr('Unable to save profile.', 'Impossible d’enregistrer le profil.'),
      );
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
      const msg = tr(
        'Link your 17-digit SteamID64 and configure your Steam Web API key in Settings → API Vault.',
        'Liez votre SteamID64 à 17 chiffres et configurez votre clé API Web Steam dans Paramètres → Coffre API.',
      );
      setStatusError(msg);
      onNotify(tr('Steam Not Linked', 'Steam non lié'), msg, 'trophy');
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
      const msg =
        err instanceof Error
          ? err.message
          : tr('Steam wishlist sync failed.', 'Échec de la synchronisation de la liste de souhaits Steam.');
      setStatusError(msg);
      onNotify(tr('Steam Wishlist Error', 'Erreur liste de souhaits Steam'), msg, 'trophy');
    } finally {
      setLocalSyncing(false);
    }
  };

  const handleFetchSteamTrophies = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusError(null);
    const { steamId, hasKey, validId } = await resolveCredentials();
    if (!window.electronAPI || !hasKey || !validId || !trophyAppId.trim()) {
      const msg = tr(
        'Enter a Steam AppID and ensure your Steam Web API Key & 17-digit SteamID64 are saved.',
        'Saisissez un AppID Steam et vérifiez que votre clé API Web Steam et votre SteamID64 sont enregistrés.',
      );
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
        err instanceof Error
          ? err.message
          : tr('Unable to fetch Steam achievements.', 'Impossible de récupérer les succès Steam.');
      setStatusError(msg);
      onNotify(tr('Steam Trophies Error', 'Erreur trophées Steam'), msg, 'trophy');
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
    editingEffect !== normalizeProfileEffect(profile.profileEffect) ||
    editingBannerPreset !== normalizeProfileBannerPreset(profile.bannerPreset) ||
    editingDisplayNameFont !== normalizeDisplayNameFont(profile.displayNameFont) ||
    editingNameplate !== normalizeProfileNameplate(profile.nameplate);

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
        <div className="relative h-36 sm:h-44 bg-[#151D2E] overflow-hidden shrink-0">
          <ProfileBannerArt
            preset={isViewingFriend ? displayProfile.bannerPreset : editingBannerPreset}
            imageUrl={effectiveBannerUrl}
            accentColor={displayProfile.accentColor}
            paused={gameRunning}
            imageFailed={bannerFailed}
            onImageError={() => {
              if (
                !resolvedBannerUrl &&
                rawBannerUrl &&
                bannerRecoveryAttemptedRef.current !== rawBannerUrl &&
                parseSupabaseStoragePublicUrl(rawBannerUrl)
              ) {
                bannerRecoveryAttemptedRef.current = rawBannerUrl;
                void resolveSupabaseStorageMediaUrl(rawBannerUrl).then((resolved) => {
                  if (resolved) {
                    setResolvedBannerUrl(resolved);
                    setBannerFailed(false);
                  } else {
                    setBannerFailed(true);
                  }
                });
                return;
              }
              setBannerFailed(true);
            }}
          />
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
                    ? `${tr('Playing', 'Joue à')} ${displayProfile.currentGame}`
                    : displayProfile.status === 'online'
                      ? tr('Online', 'En ligne')
                      : tr('Offline', 'Hors ligne')}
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
                  {uploadingMedia === 'banner'
                    ? tr('Uploading...', 'Téléversement...')
                    : tr('Change Banner', 'Changer la bannière')}
                </span>
              </button>
            )}
            <button
              type="button"
              data-focusable="true"
              onClick={onClose}
              aria-label={tr('Close profile page', 'Fermer la page de profil')}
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
                          ? tr('Expand full uncropped avatar', 'Afficher l’avatar complet')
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
                      title={tr(
                        'Change static or animated avatar',
                        'Changer l’avatar fixe ou animé',
                      )}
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
                    title={tr('View full uncropped avatar', 'Voir l’avatar en entier')}
                    aria-label={tr('View full uncropped avatar', 'Voir l’avatar en entier')}
                    className="absolute bottom-0 right-0 z-20 w-7 h-7 rounded-full bg-[#182133] hover:bg-[#23304A] border border-white/20 text-slate-100 flex items-center justify-center shadow-lg transition-colors"
                  >
                    <Expand className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="relative rounded-2xl px-3.5 py-2.5 -ml-1.5 min-w-0 overflow-hidden">
                <NameplateBackdrop
                  nameplate={isViewingFriend ? displayProfile.nameplate : editingNameplate}
                  accentColor={displayProfile.accentColor}
                  paused={gameRunning}
                />
                <div className="relative z-10 min-w-0">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2
                      id="profile-page-title"
                      className="text-2xl sm:text-[1.75rem] text-slate-50 truncate [text-wrap:balance]"
                    >
                      <DisplayNameText
                        username={displayProfile.username}
                        fontId={
                          isViewingFriend
                            ? displayProfile.displayNameFont
                            : editingDisplayNameFont
                        }
                        nameplate={
                          isViewingFriend ? displayProfile.nameplate : editingNameplate
                        }
                      />
                    </h2>
                    <span className="font-mono text-sm text-slate-300 tabular-nums">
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
                                  tr(
                                    'Steam account connected and synced automatically!',
                                    'Compte Steam connecté et synchronisé automatiquement !',
                                  ),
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
                    {displayGames.length === 1
                      ? tr('Showcased Title', 'Titre en vitrine')
                      : tr('Showcased Titles', 'Titres en vitrine')}
                  </span>
                  {displaySteamSync?.linked && (
                    <>
                      <span aria-hidden="true" className="text-slate-600">·</span>
                      <span>
                        {displaySteamSync.ownedGames.length} {tr('Steam Games', 'Jeux Steam')}
                      </span>
                    </>
                  )}
                  {totalUnlockedCount > 0 && (
                    <>
                      <span aria-hidden="true" className="text-slate-600">·</span>
                      <span>
                        {totalUnlockedCount} {t('Trophies')}
                      </span>
                    </>
                  )}
                </div>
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
                    <span>{tr('Message', 'Message')}</span>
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
                    <span>{tr('Voice Call', 'Appel vocal')}</span>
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
                  {syncing ? t('Syncing Steam...') : t('Sync Steam Trophies & Games')}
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
            aria-label={tr('Previous Profile Tab', 'Onglet de profil précédent')}
            title={tr('Previous Tab (L1 / LB)', 'Onglet précédent (L1 / LB)')}
            className="shrink-0 p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.08] transition-colors"
          >
            <ControllerGlyph button="lb" layout={layout} />
          </button>

          <nav className="flex items-center justify-start sm:justify-center gap-2 sm:gap-4 flex-1 overflow-x-auto launcher-scroll">
            {(
              [
                {
                  id: 'overview',
                  label: tr('Aether Account & Owned Games', 'Compte Aether et jeux'),
                },
                { id: 'wishlist', label: `${t('Wishlist')} (${displayWishlist.length})` },
                {
                  id: 'trophies',
                  label: effectiveTrophyTotals?.unlockedCount
                    ? `${t('Steam Trophies')} (${effectiveTrophyTotals.unlockedCount})`
                    : t('Steam Trophies'),
                },
              ] as const
            ).map((tabItem) => {
              const active = tab === tabItem.id;
              return (
                <button
                  key={tabItem.id}
                  type="button"
                  data-focusable="true"
                  data-controller-default={active ? 'true' : undefined}
                  onClick={() => {
                    if (tab !== tabItem.id) {
                      audioEngine.playNavigate();
                      setTab(tabItem.id);
                      scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                    }
                  }}
                  className={`relative px-3.5 py-3 text-[13px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'text-slate-50'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <span>{tabItem.label}</span>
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
            aria-label={tr('Next Profile Tab', 'Onglet de profil suivant')}
            title={tr('Next Tab (R1 / RB)', 'Onglet suivant (R1 / RB)')}
            className="shrink-0 p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.08] transition-colors"
          >
            <ControllerGlyph button="rb" layout={layout} />
          </button>
        </div>

        {/* Scrollable Content */}
        <div
          ref={scrollContainerRef}
          data-right-stick-scroll={avatarLightboxOpen ? undefined : 'primary'}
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
                  <span>{tr('Open API Vault', 'Ouvrir le coffre API')}</span>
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
                        {t('About')}
                      </h3>
                      <span
                        className="w-3 h-3 rounded-full border border-white/25"
                        style={{ backgroundColor: displayProfile.accentColor }}
                        title={tr('Profile accent', 'Couleur d’accentuation')}
                      />
                    </div>
                    <p className="text-[13px] text-slate-200 leading-relaxed whitespace-pre-wrap">
                      {displayProfile.bio?.trim() ||
                        tr(
                          `${displayProfile.username} hasn't written a bio yet.`,
                          `${displayProfile.username} n’a pas encore rédigé de bio.`,
                        )}
                    </p>
                  </section>

                  <section className="p-5 rounded-xl bg-white/[0.025] border border-white/[0.07] divide-y divide-white/[0.06] text-[13px]">
                    <div className="pb-3 flex items-center justify-between gap-3">
                      <span className="text-slate-400">{tr('Aether ID', 'ID Aether')}</span>
                      <span className="text-slate-100 tabular-nums flex items-center gap-1.5 min-w-0">
                        <DisplayNameText
                          username={displayProfile.username}
                          fontId={displayProfile.displayNameFont}
                          nameplate={displayProfile.nameplate}
                          className="truncate"
                        />
                        <span className="font-mono text-slate-400 shrink-0">
                          {displayProfile.tagCode}
                        </span>
                      </span>
                    </div>
                    <div className="py-3 flex items-center justify-between gap-3">
                      <span className="text-slate-400">Discord</span>
                      <span className="font-mono text-slate-200">
                        {displayProfile.discordUsername || tr('Not linked', 'Non lié')}
                      </span>
                    </div>
                    <div className="pt-3 flex items-center justify-between gap-3">
                      <span className="text-slate-400">SteamID64</span>
                      <span className="font-mono text-slate-200 tabular-nums">
                        {displayProfile.steamId64 || tr('Not linked', 'Non lié')}
                      </span>
                    </div>
                  </section>

                  <section className="p-5 rounded-xl bg-white/[0.025] border border-white/[0.07] space-y-3">
                    <h3 className="text-xs font-semibold text-slate-300 tracking-wide">
                      {tr('Quick Actions', 'Actions rapides')}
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
                          <span>{tr('Send Message', 'Envoyer un message')}</span>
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
                          <span>{tr('Start Voice Call', 'Lancer l’appel vocal')}</span>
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
                        <span>{tr('Remove Friend', 'Retirer des amis')}</span>
                      </button>
                    ) : (
                      <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-400/30 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="text-rose-100 min-w-0">
                          {tr(
                            `Remove ${displayProfile.username}?`,
                            `Retirer ${displayProfile.username} ?`,
                          )}
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            data-focusable="true"
                            disabled={removingFriend}
                            onClick={handleConfirmRemoveFriend}
                            className="px-3 py-1.5 rounded-lg bg-rose-500 hover:bg-rose-400 disabled:opacity-50 text-white font-semibold"
                          >
                            {removingFriend ? tr('Removing...', 'Suppression...') : t('Confirm')}
                          </button>
                          <button
                            type="button"
                            data-focusable="true"
                            onClick={() => setConfirmRemoveFriend(false)}
                            className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200"
                          >
                            {t('Cancel')}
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
                      {tr('Profile Details', 'Détails du profil')}
                    </h3>
                    {hasUnsavedDetails && (
                      <span className="text-[11px] font-medium text-amber-300">
                        {tr('Unsaved changes', 'Modifications non enregistrées')}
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
                        placeholder={tr('Enter your Gamertag...', 'Saisissez votre Gamertag...')}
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
                              {tr(
                                `Editable once per ${GAMERTAG_COOLDOWN_DAYS} days · Next change ${
                                  gamertagUnlockLabel
                                    ? `on ${gamertagUnlockLabel}`
                                    : `in ${gamertagCooldown.remainingDays} day(s)`
                                }`,
                                `Modifiable tous les ${GAMERTAG_COOLDOWN_DAYS} jours · Prochain changement ${
                                  gamertagUnlockLabel
                                    ? `le ${gamertagUnlockLabel}`
                                    : `dans ${gamertagCooldown.remainingDays} jour(s)`
                                }`,
                              )}
                            </span>
                          </>
                        ) : (
                          <span>
                            {tr(
                              `You can change your Gamertag once every ${GAMERTAG_COOLDOWN_DAYS} days.`,
                              `Vous pouvez modifier votre Gamertag une fois tous les ${GAMERTAG_COOLDOWN_DAYS} jours.`,
                            )}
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
                          {tr('Bio / Status', 'Bio / Statut')}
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
                        placeholder={tr(
                          'Share your status or favorite co-op genres...',
                          'Partagez votre statut ou vos genres coop favoris...',
                        )}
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
                        {tr('Linked Discord Username', 'Nom d’utilisateur Discord lié')}
                      </label>
                      <input
                        id="prof-discord"
                        type="text"
                        maxLength={32}
                        value={editingDiscord}
                        onChange={(e) => setEditingDiscord(e.target.value)}
                        placeholder={tr('@username', '@pseudo')}
                        className="w-full bg-[#0B101B]/90 border border-white/[0.09] focus:border-sky-400/50 focus:outline-none rounded-xl px-3.5 py-2.5 text-[13px] font-mono text-slate-100 placeholder:text-slate-500 transition-colors"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="prof-steamid"
                        className="block text-xs font-medium text-slate-300"
                      >
                        {tr(
                          'SteamID64 (For Wishlist & Trophies)',
                          'SteamID64 (pour la liste de souhaits et les trophées)',
                        )}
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
                        {tr('Profile Accent', 'Couleur d’accentuation')}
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
                              aria-label={`${tr('Accent color', 'Couleur d’accentuation')} ${hex}`}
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

                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-medium text-slate-300">
                          {tr('Identity & Decoration Studio', 'Studio d’identité et décorations')}
                        </span>
                        <span className="text-[11px] text-slate-400">
                          {tr('Previews live above', 'Aperçu en direct ci-dessus')}
                        </span>
                      </div>

                      <div className="flex items-center gap-1 p-1 rounded-xl bg-[#0B101B]/90 border border-white/[0.08] overflow-x-auto launcher-scroll">
                        {(
                          [
                            {
                              id: 'decorations',
                              label: tr('Decorations', 'Décorations'),
                            },
                            {
                              id: 'banners',
                              label: tr('Banners', 'Bannières'),
                            },
                            {
                              id: 'fonts',
                              label: tr('Name Fonts', 'Polices'),
                            },
                            {
                              id: 'nameplates',
                              label: tr('Nameplates', 'Plaques'),
                            },
                          ] as const
                        ).map((studioTab) => {
                          const active = cosmeticsStudioTab === studioTab.id;
                          return (
                            <button
                              key={studioTab.id}
                              type="button"
                              data-focusable="true"
                              onClick={() => {
                                audioEngine.playNavigate();
                                setCosmeticsStudioTab(studioTab.id);
                              }}
                              className={`flex-1 min-w-fit px-2.5 py-1.5 rounded-lg text-[11px] font-medium whitespace-nowrap transition-colors ${
                                active
                                  ? 'bg-white text-[#0B101B] font-semibold shadow-sm'
                                  : 'text-slate-400 hover:text-slate-100'
                              }`}
                            >
                              {studioTab.label}
                            </button>
                          );
                        })}
                      </div>

                      {cosmeticsStudioTab === 'decorations' && (
                        <div className="grid grid-cols-2 gap-2.5">
                          {PROFILE_EFFECT_OPTIONS.map((opt) => {
                            const active = editingEffect === opt.id;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                data-focusable="true"
                                aria-pressed={active}
                                onClick={() => void handleSelectProfileEffect(opt.id)}
                                className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl border text-left transition-colors ${
                                  active
                                    ? 'bg-white/[0.11] border-white/45 text-white'
                                    : 'bg-[#0B101B]/75 border-white/[0.08] text-slate-300 hover:border-white/20 hover:text-white'
                                }`}
                              >
                                <ProfileEffectFrame
                                  effect={opt.id}
                                  paused={gameRunning || cosmeticsStudioTab !== 'decorations'}
                                  className="w-7 h-7"
                                >
                                  <span
                                    aria-hidden="true"
                                    className="w-6 h-6 rounded-full bg-[#0E1525] border border-white/15 block"
                                  />
                                </ProfileEffectFrame>
                                <div className="min-w-0">
                                  <span className="block text-xs font-medium leading-snug truncate">
                                    {language === 'fr' ? opt.labelFr : opt.label}
                                  </span>
                                  <span className="block text-[10px] text-slate-400 truncate mt-0.5">
                                    {language === 'fr' ? opt.subtitleFr : opt.subtitle}
                                  </span>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {cosmeticsStudioTab === 'banners' && (
                        <div className="space-y-2.5">
                          <div className="grid grid-cols-2 gap-2">
                            {PROFILE_BANNER_PRESETS.map((preset) => {
                              const active = editingBannerPreset === preset.id;
                              return (
                                <button
                                  key={preset.id}
                                  type="button"
                                  data-focusable="true"
                                  aria-pressed={active}
                                  onClick={() => void handleSelectBannerPreset(preset.id)}
                                  className={`group relative overflow-hidden rounded-xl border text-left transition-colors ${
                                    active
                                      ? 'border-white/60 ring-1 ring-white/35'
                                      : 'border-white/[0.09] hover:border-white/25'
                                  }`}
                                >
                                  <div
                                    className="h-12 w-full relative overflow-hidden"
                                    style={{ background: preset.swatch }}
                                  >
                                    {preset.id !== 'none' && (
                                      <ProfileBannerArt
                                        preset={preset.id}
                                        accentColor={profile.accentColor}
                                        paused={gameRunning || cosmeticsStudioTab !== 'banners'}
                                      />
                                    )}
                                    <div className="absolute inset-0 bg-gradient-to-t from-[#0B101B]/95 via-[#0B101B]/25 to-transparent" />
                                  </div>
                                  <div className="px-2.5 py-2 bg-[#0B101B]/95">
                                    <p className="text-xs font-medium text-slate-100 leading-snug">
                                      {language === 'fr' ? preset.labelFr : preset.label}
                                    </p>
                                    <p className="text-[10px] text-slate-400 truncate mt-0.5">
                                      {language === 'fr' ? preset.subtitleFr : preset.subtitle}
                                    </p>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                          <button
                            type="button"
                            data-focusable="true"
                            disabled={uploadingMedia !== null}
                            onClick={handlePickBanner}
                            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] disabled:opacity-50 border border-white/[0.1] text-xs font-medium text-slate-200 transition-colors"
                          >
                            <ImageIcon className="w-3.5 h-3.5 text-slate-300" />
                            <span>
                              {uploadingMedia === 'banner'
                                ? tr('Uploading custom banner...', 'Téléversement...')
                                : tr('Upload Custom Cover Image', 'Importer une image de bannière')}
                            </span>
                          </button>
                        </div>
                      )}

                      {cosmeticsStudioTab === 'fonts' && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {DISPLAY_NAME_FONTS.map((font) => {
                            const active = editingDisplayNameFont === font.id;
                            return (
                              <button
                                key={font.id}
                                type="button"
                                data-focusable="true"
                                aria-pressed={active}
                                onClick={() => void handleSelectDisplayNameFont(font.id)}
                                className={`flex flex-col items-start gap-0.5 px-3 py-2.5 rounded-xl border text-left transition-colors ${
                                  active
                                    ? 'bg-white/[0.11] border-white/45 text-white'
                                    : 'bg-[#0B101B]/75 border-white/[0.08] text-slate-300 hover:border-white/20 hover:text-white'
                                }`}
                              >
                                <span
                                  className="text-sm text-white truncate max-w-full"
                                  style={{
                                    fontFamily: font.fontFamily,
                                    fontWeight: font.fontWeight,
                                    letterSpacing: font.letterSpacing,
                                  }}
                                >
                                  {editingUsername.trim() || profile.username}
                                </span>
                                <span className="text-[11px] text-slate-400 leading-snug">
                                  {language === 'fr' ? font.labelFr : font.label} ·{' '}
                                  {language === 'fr' ? font.sampleTagFr : font.sampleTag}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {cosmeticsStudioTab === 'nameplates' && (
                        <div className="grid grid-cols-1 gap-2">
                          {PROFILE_NAMEPLATES.map((np) => {
                            const active = editingNameplate === np.id;
                            return (
                              <button
                                key={np.id}
                                type="button"
                                data-focusable="true"
                                aria-pressed={active}
                                onClick={() => void handleSelectNameplate(np.id)}
                                className={`relative overflow-hidden flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border text-left transition-colors ${
                                  active
                                    ? 'border-white/60 ring-1 ring-white/35'
                                    : 'border-white/[0.09] hover:border-white/25'
                                }`}
                              >
                                <NameplateBackdrop
                                  nameplate={np.id}
                                  accentColor={profile.accentColor}
                                  paused={gameRunning || cosmeticsStudioTab !== 'nameplates'}
                                />
                                <div className="relative z-10 min-w-0">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <DisplayNameText
                                      username={editingUsername.trim() || profile.username}
                                      fontId={editingDisplayNameFont}
                                      nameplate={np.id}
                                      className="text-xs text-white truncate"
                                    />
                                    <span className="font-mono text-[10px] text-slate-300 shrink-0">
                                      {profile.tagCode}
                                    </span>
                                  </div>
                                  <p className="text-[10px] text-slate-300/85 truncate mt-0.5">
                                    {language === 'fr' ? np.labelFr : np.label} ·{' '}
                                    {language === 'fr' ? np.subtitleFr : np.subtitle}
                                  </p>
                                </div>
                                {active && (
                                  <Check className="relative z-10 w-3.5 h-3.5 text-white shrink-0" />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>

                  <button
                    type="submit"
                    data-focusable="true"
                    disabled={savingDetails}
                    className="w-full py-2.5 px-4 rounded-xl bg-slate-100 hover:bg-white disabled:opacity-60 text-[13px] font-semibold text-[#0B101B] transition-colors"
                  >
                    {savingDetails
                      ? tr('Saving Customization...', 'Enregistrement...')
                      : tr('Save Profile Customization', 'Enregistrer la personnalisation')}
                  </button>
                </form>
              )}

              {/* Right Column: Showcased Games & Synced Steam Library */}
              <div className="lg:col-span-7 space-y-6">
                <section className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-100">
                      {isViewingFriend
                        ? tr(
                            `${displayProfile.username}'s Showcased Games`,
                            `Jeux en vitrine de ${displayProfile.username}`,
                          )
                        : tr('Owned Games Showcase', 'Vitrine des jeux possédés')}
                    </h3>
                    {!isViewingFriend && sortedGames.length > 0 && (
                      <span className="text-xs text-slate-400">
                        {tr('Pin favorites to the top', 'Épinglez vos favoris en haut')}
                      </span>
                    )}
                  </div>

                  {sortedGames.length === 0 ? (
                    <div className="p-8 rounded-xl bg-white/[0.02] border border-dashed border-white/[0.1] text-center space-y-2">
                      <Gamepad2 className="w-6 h-6 mx-auto text-slate-500" />
                      <p className="text-[13px] text-slate-400 leading-relaxed">
                        {loadingFriend
                          ? tr('Loading showcased games...', 'Chargement des jeux en vitrine...')
                          : isViewingFriend
                            ? tr(
                                `${displayProfile.username} hasn't showcased any PC games yet.`,
                                `${displayProfile.username} n’a pas encore mis de jeu PC en vitrine.`,
                              )
                            : tr(
                                'No .exe games added yet. Click "+ Add Game" on the main dashboard to populate your showcase.',
                                'Aucun jeu .exe ajouté. Cliquez sur « + Ajouter un jeu » sur l’accueil pour remplir votre vitrine.',
                              )}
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
                                {g.playtimeHours.toFixed(1)} {t('hrs played')}
                              </p>
                            </div>
                          </div>
                          {isViewingFriend ? (
                            g.pinned && (
                              <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-300 shrink-0">
                                <Pin className="w-3 h-3" />
                                <span>{tr('Pinned', 'Épinglé')}</span>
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
                              <span>{g.pinned ? tr('Pinned', 'Épinglé') : tr('Pin', 'Épingler')}</span>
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
                        {tr(
                          `Synced Steam Account (${displaySteamSync.ownedGames.length} Games)`,
                          `Compte Steam synchronisé (${displaySteamSync.ownedGames.length} jeux)`,
                        )}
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
                              ? tr('Show Fewer', 'Voir moins')
                              : tr(
                                  `Show All (${displaySteamSync.ownedGames.length})`,
                                  `Tout afficher (${displaySteamSync.ownedGames.length})`,
                                )}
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
                              {sg.playtimeHours.toFixed(1)} {tr('hrs', 'h')}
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
                      {tr('Add game title to wishlist', 'Ajouter un jeu à la liste de souhaits')}
                    </label>
                    <input
                      id="prof-wishlist-input"
                      type="text"
                      aria-label={tr(
                        'Add game title to wishlist',
                        'Ajouter un jeu à la liste de souhaits',
                      )}
                      value={wishlistInput}
                      onChange={(e) => setWishlistInput(e.target.value)}
                      placeholder={tr(
                        'Add game title to wishlist...',
                        'Ajouter un jeu à la liste de souhaits...',
                      )}
                      className="flex-1 bg-[#0B101B]/90 border border-white/[0.09] focus:border-sky-400/50 focus:outline-none rounded-xl px-4 py-2.5 text-[13px] text-slate-100 placeholder:text-slate-500 transition-colors"
                    />
                    <button
                      type="submit"
                      data-focusable="true"
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-white text-xs font-semibold text-[#0B101B] whitespace-nowrap shrink-0 transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{t('Add')}</span>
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
                    <span>
                      {syncing
                        ? t('Syncing Steam...')
                        : tr('Sync Steam Wishlist', 'Synchroniser la liste Steam')}
                    </span>
                  </button>
                </div>
              )}

              {displayWishlist.length === 0 ? (
                <div className="p-12 rounded-xl bg-white/[0.02] border border-dashed border-white/[0.1] text-center space-y-2.5">
                  <Heart className="w-7 h-7 mx-auto text-slate-500" />
                  <p className="text-[13px] text-slate-400">
                    {loadingFriend
                      ? tr('Loading wishlist...', 'Chargement de la liste de souhaits...')
                      : isViewingFriend
                        ? tr(
                            `${displayProfile.username}'s wishlist is currently empty.`,
                            `La liste de souhaits de ${displayProfile.username} est vide.`,
                          )
                        : tr(
                            'Your wishlist is currently empty.',
                            'Votre liste de souhaits est vide.',
                          )}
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
                            {item.source === 'steam'
                              ? tr('Steam Sync', 'Synchro Steam')
                              : tr('Manual', 'Manuel')}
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
                          aria-label={`${t('Remove')} ${item.title}`}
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
                      {tr(
                        `${effectiveSteamPersona || displayProfile.username}'s Trophy Cabinet`,
                        `Vitrine de trophées de ${effectiveSteamPersona || displayProfile.username}`,
                      )}
                    </p>
                    <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
                      {tr(
                        `${effectiveTrophyTotals.unlockedCount} of ${effectiveTrophyTotals.totalCount} achievements across synced games`,
                        `${effectiveTrophyTotals.unlockedCount} sur ${effectiveTrophyTotals.totalCount} succès sur les jeux synchronisés`,
                      )}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-5 text-xs sm:text-[13px] tabular-nums font-medium">
                    <span className="text-amber-400/90">
                      {tr('Bronze', 'Bronze')}: {effectiveTrophyTotals.bronze}
                    </span>
                    <span className="text-slate-200">
                      {tr('Silver', 'Argent')}: {effectiveTrophyTotals.silver}
                    </span>
                    <span className="text-amber-300">
                      {tr('Gold', 'Or')}: {effectiveTrophyTotals.gold}
                    </span>
                    <span className="text-sky-300 font-semibold">
                      {tr('Platinum', 'Platine')}: {effectiveTrophyTotals.platinum}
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
                      placeholder={tr(
                        'Enter Steam AppID (e.g. 1245620)...',
                        'Saisissez un AppID Steam (ex. 1245620)...',
                      )}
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
                      <span>
                        {syncing
                          ? tr('Loading...', 'Chargement...')
                          : tr('Load AppID Trophies', 'Charger les trophées AppID')}
                      </span>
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
                      {syncing ? t('Syncing Steam...') : t('Sync Steam Trophies & Games')}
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
                          {activeTrophyView.summary.completionPct}%{' '}
                          {tr('Completion', 'Complétion')}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-4 text-xs sm:text-[13px] tabular-nums">
                        <span className="text-amber-400/90">
                          {tr('Bronze', 'Bronze')}: {activeTrophyView.summary.bronze}
                        </span>
                        <span className="text-slate-200">
                          {tr('Silver', 'Argent')}: {activeTrophyView.summary.silver}
                        </span>
                        <span className="text-amber-300">
                          {tr('Gold', 'Or')}: {activeTrophyView.summary.gold}
                        </span>
                        <span className="text-sky-300 font-semibold">
                          {activeTrophyView.summary.platinum
                            ? tr('Platinum Unlocked', 'Platine débloqué')
                            : tr('No Platinum', 'Sans platine')}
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
                            {a.description ||
                              (a.unlocked
                                ? tr('Unlocked', 'Débloqué')
                                : tr('Locked', 'Verrouillé'))}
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
                        ? `${tr(
                            `${displayProfile.username} has linked SteamID64 ${displayProfile.steamId64}. `,
                            `${displayProfile.username} a lié son SteamID64 ${displayProfile.steamId64}. `,
                          )}${
                            displaySteamSync?.isPrivate
                              ? tr(
                                  'Their Steam Game Details are set to Private.',
                                  'Ses détails de jeux Steam sont définis sur Privé.',
                                )
                              : isElectronRuntime()
                                ? tr(
                                    'Add your Steam Web API Key in Settings → API Vault to view friend achievements.',
                                    'Ajoutez votre clé API Web Steam dans Paramètres → Coffre API pour voir les succès de vos amis.',
                                  )
                                : tr(
                                    'Open the Windows Electron app with a Steam Web API Key to view live friend achievements.',
                                    'Ouvrez l’application Electron Windows avec une clé API Web Steam pour afficher les succès de vos amis.',
                                  )
                          }`
                        : tr(
                            `${displayProfile.username} hasn't linked a Steam account yet.`,
                            `${displayProfile.username} n’a pas encore lié de compte Steam.`,
                          )
                      : tr(
                          'Click "Sync Steam Trophies & Games" above (with your Steam Web API Key and 17-digit SteamID64 saved in Settings → API Vault) to load real unlocked achievements mapped to Bronze, Silver, Gold, and Platinum tiers.',
                          'Cliquez sur « Synchroniser jeux et trophées Steam » ci-dessus (avec votre clé API Web Steam et votre SteamID64 à 17 chiffres dans Paramètres → Coffre API) pour charger vos succès classés en Bronze, Argent, Or et Platine.',
                        )}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer Action Bar */}
        <div className="px-6 sm:px-8 py-3.5 border-t border-white/[0.07] bg-[#0D131E] flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 shrink-0">
          <div className="flex items-center gap-5">
            <span className="inline-flex items-center gap-1.5">
              <ControllerGlyph button="confirm" layout={layout} />
              <span>{t('Select')}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <ControllerGlyph button="back" layout={layout} />
              <span>{t('Close')}</span>
            </span>
          </div>
          <button
            type="button"
            data-focusable="true"
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-xs font-medium text-slate-200 hover:text-white hover:bg-white/10 whitespace-nowrap shrink-0 transition-colors"
          >
            {t('Done')}
          </button>
        </div>
      </div>

      {avatarLightboxOpen && displayProfile.avatarUrl && (
        <div
          data-right-stick-scroll="off"
          className="fixed inset-0 z-[80] bg-black/90 backdrop-blur-lg flex items-center justify-center p-6"
          onClick={() => setAvatarLightboxOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label={tr('Full uncropped avatar preview', 'Aperçu complet de l’avatar')}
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
              aria-label={tr('Close full avatar preview', 'Fermer l’aperçu complet de l’avatar')}
              className="self-end p-2.5 rounded-full bg-white/10 hover:bg-white/20 border border-white/20 text-white"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="w-full max-h-[72vh] rounded-2xl overflow-hidden bg-[#101622] border border-white/15 flex items-center justify-center p-2">
              <AvatarMedia
                src={displayProfile.avatarUrl}
                isVideo={displayProfile.avatarIsVideo}
                alt={`${displayProfile.username} ${tr('full avatar', 'avatar complet')}`}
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
