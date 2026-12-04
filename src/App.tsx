import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Gamepad2,
  ImagePlus,
  Newspaper,
  Play,
  Plus,
  Power,
  RefreshCw,
  ScanSearch,
  Search,
  Settings,
  SlidersHorizontal,
  Trash2,
  Trophy,
  Users,
} from 'lucide-react';
import { AddGameModal } from './components/AddGameModal';
import { AvatarMedia } from './components/AvatarMedia';
import { ControllerGlyph } from './components/ControllerGlyph';
import { ControllerGuideModal } from './components/ControllerGuideModal';
import { ControllerPromptBar } from './components/ControllerPromptBar';
import { FriendsSidebar } from './components/FriendsSidebar';
import { GameOptionsModal } from './components/GameOptionsModal';
import { LauncherStage } from './components/LauncherStage';
import { NewsHubModal } from './components/NewsHubModal';
import { NotificationHost } from './components/NotificationHost';
import { OverlayWindow } from './components/OverlayWindow';
import { DisplayNameText, NameplateBackdrop } from './components/ProfileCosmetics';
import { ProfileEffectFrame } from './components/ProfileEffectFrame';
import { ProfilePage } from './components/ProfilePage';
import { SettingsSidebar, SettingsTab } from './components/SettingsSidebar';
import { StartupIntro } from './components/StartupIntro';
import { SteamStatusBadge } from './components/SteamStatusBadge';
import { ThemeBackdrop } from './components/ThemeBackdrop';
import { VoicePartyBar } from './components/VoicePartyBar';
import { WelcomeScreen } from './components/WelcomeScreen';
import {
  useController,
  useControllerScopeActions,
  useGlobalControllerShortcuts,
} from './context/ControllerContext';
import { useLanguage } from './context/LanguageContext';
import { useLauncherInput } from './hooks/useLauncherInput';
import {
  DEFAULT_LAUNCHER_SETTINGS,
  EmulatorId,
  EmulatorInstallProgress,
  EmulatorStatusesMap,
  ExeGame,
  LauncherNotification,
  LauncherSettings,
  PartyGroup,
  SteamSyncData,
  SystemUpdaterState,
  UserProfile,
  VoiceCallInvite,
  WishlistItem,
} from './types/launcher';
import {
  APP_VERSION,
  checkGitHubLatestRelease,
  extractVersionComponents,
  formatDisplayVersion,
  shouldNotifyAvailableUpdate,
} from './utils/appVersion';
import { audioEngine } from './utils/audioEngine';
import {
  cleanExeDisplayName,
  DEFAULT_EMULATOR_STATUSES,
  getEncryptedSecrets,
  isElectronRuntime,
  loadPersistedState,
  pickLocalMediaFile,
  saveEncryptedSecret,
  savePersistedState,
  triggerNativeToast,
  wipeAllLocalStorage,
} from './utils/platformBridge';
import {
  deleteOwnCloudAccount,
  fetchFriendsAndInvites,
  fetchUserProfileById,
  initAutoSupabaseConnection,
  markProfileOfflineKeepalive,
  restoreCloudSession,
  subscribeToAetherPresence,
  subscribeToGlobalNotifications,
  subscribeToIncomingFriendRequests,
  subscribeToProfilesUpdates,
  syncUserPinnedGamesToCloud,
  syncUserWishlistToCloud,
  teardownAetherPresence,
  updateAetherPresence,
  updateCloudProfile,
} from './utils/supabaseClient';
import { saveLocalProfileCosmeticsCache } from './utils/profileCosmetics';
import { CONSOLE_THEMES } from './utils/themes';
import { voiceEngine } from './utils/voiceEngine';

function upsertAccountList(list: UserProfile[], next: UserProfile): UserProfile[] {
  const filtered = list.filter((p) => p.id !== next.id && p.isCloudAccount);
  return [next, ...filtered];
}

export default function App() {
  const isStandaloneOverlay =
    typeof window !== 'undefined' && window.location.hash === '#/overlay';

  const [booted, setBooted] = useState(false);
  const [introPhase, setIntroPhase] = useState<'playing' | 'dissolving' | 'done'>(() =>
    isStandaloneOverlay ? 'done' : 'playing',
  );
  const [games, setGames] = useState<ExeGame[]>([]);
  const [savedAccounts, setSavedAccounts] = useState<UserProfile[]>([]);
  const [activeProfile, setActiveProfile] = useState<UserProfile | null>(null);
  const [wishlist, setWishlist] = useState<WishlistItem[]>([]);
  const [settings, setSettings] = useState<LauncherSettings>(DEFAULT_LAUNCHER_SETTINGS);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [navDirection, setNavDirection] = useState<1 | -1>(1);
  const [gameRunning, setGameRunning] = useState(false);
  const [activeGameTitle, setActiveGameTitle] = useState<string | null>(null);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] =
    useState<SettingsTab>('general');
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileInitialTab, setProfileInitialTab] =
    useState<'overview' | 'wishlist' | 'trophies'>('overview');
  const [viewedFriendProfile, setViewedFriendProfile] = useState<UserProfile | null>(
    null,
  );
  const [friendsOpen, setFriendsOpen] = useState(false);
  const [friendsInitialTab, setFriendsInitialTab] = useState<
    'friends' | 'parties' | 'requests' | 'add' | null
  >(null);
  const [addGameOpen, setAddGameOpen] = useState(false);
  const [newsOpen, setNewsOpen] = useState(false);
  const [gameOptionsOpen, setGameOptionsOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [powerMenuOpen, setPowerMenuOpen] = useState(false);
  const [overlayOpen, setOverlayOpen] = useState(isStandaloneOverlay);
  const [notifications, setNotifications] = useState<LauncherNotification[]>([]);
  const [scanningGames, setScanningGames] = useState(false);
  const [refreshingArt, setRefreshingArt] = useState(false);
  const [steamSync, setSteamSync] = useState<SteamSyncData | null>(null);
  const [updaterState, setUpdaterState] = useState<SystemUpdaterState | null>(() => ({
    currentVersion: APP_VERSION,
    isPackaged: isElectronRuntime(),
    status: 'idle',
    latestVersion: null,
    percent: 0,
    restartCountdown: null,
    message: null,
  }));
  const [syncingSteam, setSyncingSteam] = useState(false);
  const [connectingSteam, setConnectingSteam] = useState(false);
  const [unreadByFriend, setUnreadByFriend] = useState<Record<string, number>>({});
  const [initialChatFriend, setInitialChatFriend] = useState<UserProfile | null>(null);
  const [incomingVoiceInvite, setIncomingVoiceInvite] =
    useState<VoiceCallInvite | null>(null);
  const [emulatorStatuses, setEmulatorStatuses] = useState<EmulatorStatusesMap>(
    DEFAULT_EMULATOR_STATUSES,
  );
  const [emulatorProgress, setEmulatorProgress] = useState<
    Partial<Record<EmulatorId, EmulatorInstallProgress>>
  >({});

  const exeFallbackInputRef = useRef<HTMLInputElement | null>(null);
  const friendsOpenRef = useRef(friendsOpen);
  friendsOpenRef.current = friendsOpen;
  const overlayOpenRef = useRef(overlayOpen);
  overlayOpenRef.current = overlayOpen;
  const activeLauncherChatFriendIdRef = useRef<string | null>(null);
  const activeOverlayChatFriendIdRef = useRef<string | null>(null);
  const friendProfilesCacheRef = useRef<Map<string, UserProfile>>(new Map());
  const activeProfileRef = useRef<UserProfile | null>(null);
  activeProfileRef.current = activeProfile;
  const headerAvatarVideoRef = useRef<HTMLVideoElement | null>(null);
  const scanningGamesRef = useRef(false);
  const syncingSteamRef = useRef(false);
  const autoHeroAttemptedRef = useRef<Set<string>>(new Set());
  const knownIncomingFriendshipIdsRef = useRef<Set<string>>(new Set());
  const friendRequestsInitializedForRef = useRef<string | null>(null);
  const notifiedUpdateVersionRef = useRef<string | null>(null);
  const notifiedDownloadedVersionRef = useRef<string | null>(null);
  const {
    gamepadConnected,
    gamepadName,
    layout,
    toggleLayout,
    pulseNotification,
    setHapticsEnabled,
    setStandbyMode,
    syncPersistedMappings,
  } = useController();
  const { setLanguage, t, tr } = useLanguage();

  useEffect(() => {
    audioEngine.setStandaloneOverlayMode(isStandaloneOverlay);
    let mounted = true;
    let disposeSupabase: (() => void) | null = null;

    Promise.all([loadPersistedState(), getEncryptedSecrets()]).then(
      async ([loaded, secrets]) => {
        if (!mounted) return;
        setGames(loaded.games);
        setSavedAccounts(loaded.savedAccounts);
        setWishlist(loaded.wishlist);
        const normalizedSettings: LauncherSettings = {
          ...loaded.settings,
          sfxEnabled:
            loaded.settings.sfxEnabled ?? loaded.settings.soundEnabled ?? true,
          musicEnabled:
            loaded.settings.musicEnabled ?? loaded.settings.soundEnabled ?? true,
          sfxVolume: loaded.settings.sfxVolume ?? 0.78,
          musicVolume: loaded.settings.musicVolume ?? 0.55,
          customAudioUrl:
            loaded.settings.customAudioUrl || loaded.settings.customBgmUrl || '',
          customBgmUrl:
            loaded.settings.customBgmUrl || loaded.settings.customAudioUrl || '',
          hasSteamGridKey:
            loaded.settings.hasSteamGridKey || Boolean(secrets.steamGridDbApiKey?.trim()),
          hasSteamWebKey:
            loaded.settings.hasSteamWebKey || Boolean(secrets.steamWebApiKey?.trim()),
          hasGiphyKey:
            Boolean(loaded.settings.hasGiphyKey) || Boolean(secrets.giphyApiKey?.trim()),
          hasTenorKey:
            Boolean(loaded.settings.hasTenorKey) || Boolean(secrets.tenorApiKey?.trim()),
          language: loaded.settings.language,
        };
        if (
          loaded.settings.language === 'en' ||
          loaded.settings.language === 'fr'
        ) {
          setLanguage(loaded.settings.language);
        }
        setSettings(normalizedSettings);
        if (loaded.steamSync) {
          setSteamSync(loaded.steamSync);
        }
        setHapticsEnabled(normalizedSettings.hapticsEnabled);
        syncPersistedMappings(normalizedSettings.controllerMappings, (nextMappings) => {
          setSettings((prev) => {
            const updated: LauncherSettings = {
              ...prev,
              controllerMappings: nextMappings,
            };
            savePersistedState({ settings: updated }).catch(() => undefined);
            return updated;
          });
        });

        audioEngine.setTheme(normalizedSettings.themeId);
        audioEngine.setMasterVolume(normalizedSettings.masterVolume);
        audioEngine.setSfxEnabled(normalizedSettings.sfxEnabled);
        audioEngine.setSfxVolume(normalizedSettings.sfxVolume);
        audioEngine.setMusicEnabled(normalizedSettings.musicEnabled);
        audioEngine.setMusicVolume(normalizedSettings.musicVolume);
        audioEngine.setEnabled(
          normalizedSettings.soundEnabled ||
            normalizedSettings.sfxEnabled ||
            normalizedSettings.musicEnabled,
        );
        audioEngine.setCustomAudio(
          normalizedSettings.customAudioUrl || normalizedSettings.customBgmUrl || '',
        );
        audioEngine.setWelcomeCustomAudio(normalizedSettings.welcomeAudioUrl || '');
        if (!isStandaloneOverlay) {
          audioEngine.unlockAndStart();
        }
        if (loaded.games.length > 0) {
          setSelectedId(loaded.games[0].id);
        }
        if (isStandaloneOverlay && loaded.activeProfileId) {
          const match =
            loaded.savedAccounts.find((p) => p.id === loaded.activeProfileId) ?? null;
          setActiveProfile(match);
        }
        setBooted(true);

        disposeSupabase = await initAutoSupabaseConnection({
          savedRefreshToken: secrets.supabaseRefreshToken,
          onRefreshTokenChanged: (nextToken, userId) => {
            saveEncryptedSecret('supabaseRefreshToken', nextToken).catch(() => undefined);
            if (userId) {
              saveEncryptedSecret(`supabaseRefreshToken:${userId}`, nextToken).catch(
                () => undefined,
              );
            }
          },
          onSessionRestored: (restoredProfile, nextRefresh) => {
            if (!mounted) return;
            if (nextRefresh) {
              saveEncryptedSecret('supabaseRefreshToken', nextRefresh).catch(
                () => undefined,
              );
              saveEncryptedSecret(
                `supabaseRefreshToken:${restoredProfile.id}`,
                nextRefresh,
              ).catch(() => undefined);
            }
            setSavedAccounts((prev) => {
              const next = upsertAccountList(prev, restoredProfile);
              savePersistedState({ savedAccounts: next }).catch(() => undefined);
              return next;
            });
            if (isStandaloneOverlay) {
              setActiveProfile((prev) => prev ?? restoredProfile);
            }
          },
        });

        if (
          isElectronRuntime() &&
          window.electronAPI &&
          loaded.games.length === 0 &&
          !loaded.initialScanDone
        ) {
          try {
            const scanned = await window.electronAPI.scanInstalledGames();
            if (!mounted) return;
            if (scanned.length > 0) {
              setGames(scanned);
              setSelectedId(scanned[0].id);
              await savePersistedState({ games: scanned, initialScanDone: true });
              for (const g of scanned) {
                if (!mounted) break;
                const art = await window.electronAPI
                  .fetchSteamGridArtwork({
                    gameId: g.id,
                    title: g.title,
                    steamAppId: g.steamAppId,
                  })
                  .catch(() => null);
                if (art?.ok && (art.coverUrl || art.heroUrl)) {
                  setGames((prev) => {
                    const updated = prev.map((item) =>
                      item.id === g.id
                        ? {
                            ...item,
                            coverUrl: art.coverUrl || item.coverUrl,
                            cover: art.coverUrl || item.cover || item.coverUrl,
                            boxArt: art.coverUrl || item.boxArt || item.coverUrl,
                            heroUrl: art.heroUrl || item.heroUrl,
                          }
                        : item,
                    );
                    savePersistedState({ games: updated }).catch(() => undefined);
                    return updated;
                  });
                }
              }
            } else {
              await savePersistedState({ initialScanDone: true });
            }
          } catch {
          }
        }
      },
    );

    return () => {
      mounted = false;
      disposeSupabase?.();
    };
  }, [isStandaloneOverlay, setHapticsEnabled, syncPersistedMappings]);

  useEffect(() => {
    const sfxOn = settings.sfxEnabled ?? settings.soundEnabled ?? true;
    const musicOn = settings.musicEnabled ?? settings.soundEnabled ?? true;
    audioEngine.setTheme(settings.themeId);
    audioEngine.setMasterVolume(settings.masterVolume);
    audioEngine.setSfxEnabled(sfxOn);
    audioEngine.setSfxVolume(settings.sfxVolume ?? 0.78);
    audioEngine.setMusicEnabled(musicOn);
    audioEngine.setMusicVolume(settings.musicVolume ?? 0.55);
    audioEngine.setEnabled(settings.soundEnabled || sfxOn || musicOn);
    audioEngine.setDoNotDisturb(Boolean(settings.doNotDisturb));
    audioEngine.setCustomAudio(settings.customAudioUrl || settings.customBgmUrl || '');
    audioEngine.setWelcomeCustomAudio(settings.welcomeAudioUrl);
    audioEngine.setMusicScene(activeProfile ? 'dashboard' : 'welcome');
    voiceEngine.setNoiseSuppression(settings.voiceNoiseSuppression ?? true);
  }, [
    activeProfile,
    settings.themeId,
    settings.masterVolume,
    settings.soundEnabled,
    settings.sfxEnabled,
    settings.sfxVolume,
    settings.musicEnabled,
    settings.musicVolume,
    settings.doNotDisturb,
    settings.voiceNoiseSuppression,
    settings.customAudioUrl,
    settings.customBgmUrl,
    settings.welcomeAudioUrl,
  ]);

  useEffect(() => {
    setHapticsEnabled(settings.hapticsEnabled);
  }, [settings.hapticsEnabled, setHapticsEnabled]);

  useEffect(() => {
    const activeStandby = gameRunning && !isStandaloneOverlay;
    setStandbyMode(activeStandby);
    if (typeof document !== 'undefined') {
      if (activeStandby) {
        document.documentElement.dataset.gameStandby = 'true';
      } else {
        delete document.documentElement.dataset.gameStandby;
      }
    }
    const vid = headerAvatarVideoRef.current;
    if (vid) {
      if (gameRunning) vid.pause();
      else vid.play().catch(() => undefined);
    }
    return () => {
      if (typeof document !== 'undefined') {
        delete document.documentElement.dataset.gameStandby;
      }
    };
  }, [gameRunning, isStandaloneOverlay, setStandbyMode]);

  const doNotDisturbRef = useRef(settings.doNotDisturb);
  doNotDisturbRef.current = settings.doNotDisturb;

  const pushNotification = useCallback(
    (
      title: string,
      body: string,
      kind: LauncherNotification['kind'],
      action?: LauncherNotification['action'],
      meta?: {
        avatarUrl?: string;
        avatarIsVideo?: boolean;
        accentColor?: string;
      },
    ) => {
      const note: LauncherNotification = {
        id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title,
        body,
        kind,
        createdAt: Date.now(),
        avatarUrl: meta?.avatarUrl,
        avatarIsVideo: meta?.avatarIsVideo,
        accentColor: meta?.accentColor,
        action,
      };
      if (!settings.doNotDisturb || Boolean(action)) {
        audioEngine.playNotification();
        pulseNotification();
        setNotifications((prev) => [note, ...prev].slice(0, 4));
        if (!settings.doNotDisturb && !isStandaloneOverlay) {
          triggerNativeToast(title, body, settings.doNotDisturb);
        }
        window.setTimeout(() => {
          setNotifications((prev) => prev.filter((n) => n.id !== note.id));
        }, action ? 6500 : 4200);
      }
    },
    [isStandaloneOverlay, pulseNotification, settings.doNotDisturb],
  );

  const pushNotificationRef = useRef(pushNotification);
  pushNotificationRef.current = pushNotification;

  const handleClearUnread = useCallback((friendId: string) => {
    setUnreadByFriend((prev) => {
      if (!prev[friendId]) return prev;
      const next = { ...prev };
      delete next[friendId];
      return next;
    });
  }, []);

  const handleLauncherActiveFriendChange = useCallback((friendId: string | null) => {
    activeLauncherChatFriendIdRef.current = friendId;
  }, []);

  const handleOverlayActiveFriendChange = useCallback((friendId: string | null) => {
    activeOverlayChatFriendIdRef.current = friendId;
  }, []);

  const handleOpenOwnProfile = useCallback(
    (tab: 'overview' | 'wishlist' | 'trophies' = 'overview') => {
      setViewedFriendProfile(null);
      setProfileInitialTab(tab);
      setProfileOpen(true);
    },
    [],
  );

  const handleViewFriendProfile = useCallback((friend: UserProfile) => {
    setViewedFriendProfile(friend);
    setProfileOpen(true);
  }, []);

  const handleSendMessageToFriend = useCallback((friend: UserProfile) => {
    setProfileOpen(false);
    setViewedFriendProfile(null);
    setFriendsInitialTab(null);
    setInitialChatFriend(friend);
    setFriendsOpen(true);
  }, []);

  const handleOpenFriendRequests = useCallback(() => {
    audioEngine.playConfirm();
    setSettingsOpen(false);
    setProfileOpen(false);
    setViewedFriendProfile(null);
    setAddGameOpen(false);
    setGameOptionsOpen(false);
    setGuideOpen(false);
    setPowerMenuOpen(false);
    setOverlayOpen(false);
    setInitialChatFriend(null);
    setFriendsInitialTab('requests');
    setFriendsOpen(true);
  }, []);

  const handleFriendRemoved = useCallback((friendId: string) => {
    friendProfilesCacheRef.current.delete(friendId);
    setUnreadByFriend((prev) => {
      if (!prev[friendId]) return prev;
      const next = { ...prev };
      delete next[friendId];
      return next;
    });
  }, []);

  const handleStartDirectVoiceCall = useCallback(
    async (friend: UserProfile) => {
      if (!activeProfile) return;
      const roomId = `dm-${[activeProfile.id, friend.id].sort().join('-')}`;
      try {
        await voiceEngine.joinRoom({
          roomId,
          roomLabel: `Voice • ${friend.username}`,
          mode: 'direct',
          currentUser: activeProfile,
          inviteFriendIds: [friend.id],
        });
        pushNotificationRef.current(
          `Calling ${friend.username}`,
          'Low-latency Opus voice channel ready.',
          'friend',
        );
      } catch (err) {
        pushNotificationRef.current(
          'Voice Call Failed',
          err instanceof Error ? err.message : 'Unable to start WebRTC voice call.',
          'safety',
        );
      }
    },
    [activeProfile],
  );

  const handleJoinPartyVoice = useCallback(
    async (group: PartyGroup) => {
      if (!activeProfile) return;
      try {
        await voiceEngine.joinRoom({
          roomId: `party-${group.id}`,
          roomLabel: `Party • ${group.name}`,
          mode: 'party',
          currentUser: activeProfile,
          inviteFriendIds: group.members
            .filter((m) => m.id !== activeProfile.id)
            .map((m) => m.id),
        });
        pushNotificationRef.current(
          `Joined ${group.name} Voice`,
          'Connected to multi-friend Opus voice chat.',
          'friend',
        );
      } catch (err) {
        pushNotificationRef.current(
          'Party Voice Error',
          err instanceof Error ? err.message : 'Unable to join party voice.',
          'safety',
        );
      }
    },
    [activeProfile],
  );

  const handleAcceptVoiceInvite = useCallback(async () => {
    if (!incomingVoiceInvite || !activeProfile) return;
    const invite = incomingVoiceInvite;
    audioEngine.stopIncomingCallRingtone();
    setIncomingVoiceInvite(null);
    try {
      await voiceEngine.joinRoom({
        roomId: invite.roomId,
        roomLabel: invite.roomLabel,
        mode: invite.mode,
        currentUser: activeProfile,
      });
    } catch (err) {
      pushNotificationRef.current(
        'Voice Join Failed',
        err instanceof Error ? err.message : 'Unable to connect microphone.',
        'safety',
      );
    }
  }, [activeProfile, incomingVoiceInvite]);

  const handleDeclineVoiceInvite = useCallback(() => {
    audioEngine.stopIncomingCallRingtone();
    setIncomingVoiceInvite(null);
  }, []);

  useEffect(() => {
    if (!booted || isStandaloneOverlay || !activeProfile?.isCloudAccount) return;
    const timer = window.setTimeout(() => {
      syncUserPinnedGamesToCloud(activeProfile.id, games).catch(() => undefined);
      syncUserWishlistToCloud(activeProfile.id, wishlist).catch(() => undefined);
    }, 600);
    return () => window.clearTimeout(timer);
  }, [activeProfile?.id, activeProfile?.isCloudAccount, booted, games, isStandaloneOverlay, wishlist]);

  useEffect(() => {
    if (!booted || !activeProfile?.isCloudAccount) return;
    const unsubPresence = subscribeToAetherPresence(
      activeProfile.id,
      () => undefined,
      { trackSelf: !isStandaloneOverlay },
    );

    const handleBeforeUnload = () => {
      markProfileOfflineKeepalive(activeProfile.id);
      void teardownAetherPresence();
    };
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      unsubPresence();
    };
  }, [activeProfile?.id, activeProfile?.isCloudAccount, booted, isStandaloneOverlay]);

  useEffect(() => {
    if (!booted || isStandaloneOverlay || !activeProfile?.isCloudAccount) return;
    void updateAetherPresence(
      gameRunning ? 'in-game' : 'online',
      gameRunning ? activeGameTitle : null,
      {
        profileEffect: activeProfile.profileEffect,
        bannerPreset: activeProfile.bannerPreset,
        displayNameFont: activeProfile.displayNameFont,
        nameplate: activeProfile.nameplate,
      },
    );
  }, [
    activeGameTitle,
    activeProfile?.bannerPreset,
    activeProfile?.displayNameFont,
    activeProfile?.id,
    activeProfile?.isCloudAccount,
    activeProfile?.nameplate,
    activeProfile?.profileEffect,
    booted,
    gameRunning,
    isStandaloneOverlay,
  ]);

  useEffect(() => {
    if (!booted || !activeProfile?.isCloudAccount) {
      setUnreadByFriend({});
      friendProfilesCacheRef.current.clear();
      return;
    }

    let cancelled = false;
    fetchFriendsAndInvites(activeProfile.id)
      .then((records) => {
        if (cancelled) return;
        for (const rec of records) {
          friendProfilesCacheRef.current.set(rec.profile.id, rec.profile);
        }
      })
      .catch(() => undefined);

    const unsubscribe = subscribeToGlobalNotifications(activeProfile.id, {
      onIncomingMessage: async (msg) => {
        if (cancelled) return;
        if (msg.recipientId !== activeProfile.id || msg.senderId === activeProfile.id) {
          return;
        }

        const isWindowFocused =
          typeof document !== 'undefined' && document.hasFocus() && !document.hidden;
        const openInLauncher =
          isWindowFocused &&
          friendsOpenRef.current &&
          activeLauncherChatFriendIdRef.current === msg.senderId;
        const openInOverlay =
          isWindowFocused &&
          (isStandaloneOverlay || overlayOpenRef.current) &&
          activeOverlayChatFriendIdRef.current === msg.senderId;

        if (openInLauncher || openInOverlay) {
          return;
        }

        setUnreadByFriend((prev) => ({
          ...prev,
          [msg.senderId]: (prev[msg.senderId] || 0) + 1,
        }));

        if (doNotDisturbRef.current) {
          return;
        }

        let sender = friendProfilesCacheRef.current.get(msg.senderId) || null;
        if (!sender) {
          sender = await fetchUserProfileById(msg.senderId).catch(() => null);
          if (sender && !cancelled) {
            friendProfilesCacheRef.current.set(sender.id, sender);
          }
        }
        if (cancelled) return;

        const senderLabel = sender
          ? `${sender.username} (${sender.tagCode})`
          : 'Aether Friend';
        const preview =
          msg.messageType === 'screenshot'
            ? 'Sent a screenshot'
            : msg.messageType === 'gif'
              ? 'Sent a GIF'
              : msg.body || 'Sent a message';

        pushNotificationRef.current(
          senderLabel,
          preview,
          'message',
          undefined,
          {
            avatarUrl: sender?.avatarUrl,
            avatarIsVideo: sender?.avatarIsVideo,
            accentColor: sender?.accentColor,
          },
        );
      },
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [activeProfile?.id, activeProfile?.isCloudAccount, booted, isStandaloneOverlay]);

  useEffect(() => {
    if (!booted || !activeProfile?.isCloudAccount) {
      setIncomingVoiceInvite(null);
      return;
    }

    let inviteTimeout: number | null = null;
    const unsubProfiles = subscribeToProfilesUpdates(
      {
        onUpdate: (updated) => {
          friendProfilesCacheRef.current.set(updated.id, updated);
          setViewedFriendProfile((prev) =>
            prev && prev.id === updated.id ? { ...prev, ...updated } : prev,
          );
          setSavedAccounts((prev) =>
            prev.map((acct) =>
              acct.id === updated.id
                ? { ...updated, email: acct.email || updated.email }
                : acct,
            ),
          );
          if (updated.id === activeProfile.id) {
            setActiveProfile((prev) =>
              prev
                ? {
                    ...updated,
                    email: prev.email || updated.email,
                  }
                : prev,
            );
          }
        },
        onDelete: (deletedUserId) => {
          friendProfilesCacheRef.current.delete(deletedUserId);
          setUnreadByFriend((prev) => {
            if (!prev[deletedUserId]) return prev;
            const next = { ...prev };
            delete next[deletedUserId];
            return next;
          });
          setInitialChatFriend((prev) =>
            prev && prev.id === deletedUserId ? null : prev,
          );
          setViewedFriendProfile((prev) => {
            if (prev && prev.id === deletedUserId) {
              setProfileOpen(false);
              return null;
            }
            return prev;
          });
          setSavedAccounts((prev) => {
            if (!prev.some((a) => a.id === deletedUserId)) return prev;
            const next = prev.filter((a) => a.id !== deletedUserId);
            savePersistedState({ savedAccounts: next }).catch(() => undefined);
            return next;
          });
          if (deletedUserId === activeProfile.id) {
            audioEngine.stopIncomingCallRingtone();
            voiceEngine.leaveRoom({ silent: true }).catch(() => undefined);
            saveEncryptedSecret('supabaseRefreshToken', '').catch(() => undefined);
            saveEncryptedSecret(`supabaseRefreshToken:${deletedUserId}`, '').catch(
              () => undefined,
            );
            setSettingsOpen(false);
            setProfileOpen(false);
            setFriendsOpen(false);
            setAddGameOpen(false);
            setGuideOpen(false);
            setOverlayOpen(false);
            setActiveProfile(null);
            audioEngine.setMusicScene('welcome');
          }
        },
      },
      'app-global-profiles',
    );

    const unsubVoiceRing = isStandaloneOverlay
      ? () => {}
      : voiceEngine.subscribeToIncomingCalls(activeProfile.id, (invite) => {
          setIncomingVoiceInvite(invite);
          pushNotificationRef.current(
            `Voice Call from ${invite.fromUser.username}`,
            invite.roomLabel,
            'friend',
          );
          if (inviteTimeout) window.clearTimeout(inviteTimeout);
          inviteTimeout = window.setTimeout(() => {
            setIncomingVoiceInvite((curr) =>
              curr?.createdAt === invite.createdAt ? null : curr,
            );
          }, 30000);
        });

    let unsubFriendRequests = () => {};
    let friendRequestPollTimer: number | null = null;
    let friendRequestsDisposed = false;

    const syncIncomingFriendRequests = async () => {
      if (
        friendRequestsDisposed ||
        isStandaloneOverlay ||
        (typeof navigator !== 'undefined' && navigator.onLine === false)
      ) {
        return;
      }
      try {
        const records = await fetchFriendsAndInvites(activeProfile.id);
        if (friendRequestsDisposed) return;

        for (const rec of records) {
          friendProfilesCacheRef.current.set(rec.profile.id, rec.profile);
        }

        const pendingIncoming = records.filter(
          (r) => r.relationStatus === 'pending_incoming',
        );
        const nextIds = new Set(pendingIncoming.map((r) => r.friendshipId));

        if (friendRequestsInitializedForRef.current !== activeProfile.id) {
          friendRequestsInitializedForRef.current = activeProfile.id;
          knownIncomingFriendshipIdsRef.current = nextIds;

          if (pendingIncoming.length === 1) {
            const req = pendingIncoming[0];
            pushNotificationRef.current(
              `Friend Request from ${req.profile.username}`,
              `${req.profile.tagCode} sent you a friend request.`,
              'friend',
              {
                label: 'View Requests',
                onClick: handleOpenFriendRequests,
              },
              {
                avatarUrl: req.profile.avatarUrl,
                avatarIsVideo: req.profile.avatarIsVideo,
                accentColor: req.profile.accentColor,
              },
            );
          } else if (pendingIncoming.length > 1) {
            pushNotificationRef.current(
              `${pendingIncoming.length} Pending Friend Requests`,
              'Review your incoming friend requests in Friends.',
              'friend',
              {
                label: 'View Requests',
                onClick: handleOpenFriendRequests,
              },
            );
          }
          return;
        }

        const newlyArrived = pendingIncoming.filter(
          (r) => !knownIncomingFriendshipIdsRef.current.has(r.friendshipId),
        );
        knownIncomingFriendshipIdsRef.current = nextIds;

        for (const req of newlyArrived) {
          pushNotificationRef.current(
            `Friend Request from ${req.profile.username}`,
            `${req.profile.tagCode} wants to be friends on AetherPlay.`,
            'friend',
            {
              label: 'View Requests',
              onClick: handleOpenFriendRequests,
            },
            {
              avatarUrl: req.profile.avatarUrl,
              avatarIsVideo: req.profile.avatarIsVideo,
              accentColor: req.profile.accentColor,
            },
          );
        }
      } catch {
      }
    };

    const handleOnlineFriendSync = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void syncIncomingFriendRequests();
    };

    if (!isStandaloneOverlay) {
      knownIncomingFriendshipIdsRef.current.clear();
      friendRequestsInitializedForRef.current = null;
      void syncIncomingFriendRequests();
      unsubFriendRequests = subscribeToIncomingFriendRequests(
        activeProfile.id,
        {
          onChanged: () => {
            void syncIncomingFriendRequests();
          },
        },
        'app-notif',
      );
      friendRequestPollTimer = window.setInterval(() => {
        if (!document.hidden) {
          void syncIncomingFriendRequests();
        }
      }, 15000);
      window.addEventListener('online', handleOnlineFriendSync);
      document.addEventListener('visibilitychange', handleOnlineFriendSync);
    }

    return () => {
      friendRequestsDisposed = true;
      if (inviteTimeout) window.clearTimeout(inviteTimeout);
      if (friendRequestPollTimer !== null) {
        window.clearInterval(friendRequestPollTimer);
      }
      window.removeEventListener('online', handleOnlineFriendSync);
      document.removeEventListener('visibilitychange', handleOnlineFriendSync);
      unsubProfiles();
      unsubVoiceRing();
      unsubFriendRequests();
    };
  }, [
    activeProfile?.id,
    activeProfile?.isCloudAccount,
    booted,
    handleOpenFriendRequests,
    isStandaloneOverlay,
  ]);

  useEffect(() => {
    if (isStandaloneOverlay) return;
    if (incomingVoiceInvite && !settings.doNotDisturb) {
      audioEngine.startIncomingCallRingtone();
    } else {
      audioEngine.stopIncomingCallRingtone();
    }
    return () => {
      audioEngine.stopIncomingCallRingtone();
    };
  }, [incomingVoiceInvite, isStandaloneOverlay, settings.doNotDisturb]);

  useEffect(() => {
    if (isStandaloneOverlay) return;
    const unsubVoice = voiceEngine.subscribe((snap) => {
      if (snap.status !== 'idle') {
        audioEngine.stopIncomingCallRingtone();
      }
      audioEngine.setVoiceCallDucking(snap.status !== 'idle');
    });
    return () => {
      unsubVoice();
      audioEngine.setVoiceCallDucking(false);
    };
  }, [isStandaloneOverlay]);

  useEffect(() => {
    const api = window.electronAPI;
    if (!api) return;

    api
      .getActiveGameState()
      .then((state) => {
        const running = Boolean(state.running);
        setGameRunning(running);
        setActiveGameTitle(state.game?.title || null);
        if (running && !isStandaloneOverlay) {
          audioEngine.suspendForGame();
        }
      })
      .catch(() => undefined);

    if (api.getUpdaterState) {
      api
        .getUpdaterState()
        .then((nextState) => setUpdaterState(nextState))
        .catch(() => undefined);
    }
    const unsubUpdater = api.onUpdaterState
      ? api.onUpdaterState((nextState) => {
          setUpdaterState(nextState);
        })
      : undefined;

    const unsubGame = api.onGameStateChange((data) => {
      setGameRunning(data.running);
      if (data.running) {
        if (data.game?.title) {
          setActiveGameTitle(data.game.title);
        }
        if (!isStandaloneOverlay) {
          audioEngine.suspendForGame();
        }
      } else {
        setActiveGameTitle(null);
        if (!isStandaloneOverlay) {
          audioEngine.resumeFromGame();
        }
        if (data.gameId && data.elapsedHours && data.elapsedHours > 0) {
          setGames((prev) => {
            const next = prev.map((g) =>
              g.id === data.gameId
                ? {
                    ...g,
                    playtimeHours: Number((g.playtimeHours + data.elapsedHours!).toFixed(2)),
                  }
                : g,
            );
            savePersistedState({ games: next });
            return next;
          });
        }
        const profileNow = activeProfileRef.current;
        if (profileNow?.isCloudAccount) {
          updateCloudProfile(profileNow.id, {
            status: 'online',
            current_game: null,
          }).catch(() => undefined);
        }
      }
    });

    const unsubArtwork = api.onGameArtworkUpdated((data) => {
      if (!data.coverUrl && !data.heroUrl) return;
      setGames((prev) => {
        let changed = false;
        const next = prev.map((g) => {
          const idMatch = Boolean(data.gameId && g.id === data.gameId);
          const steamMatch = Boolean(
            data.steamAppId && g.steamAppId && String(g.steamAppId) === String(data.steamAppId),
          );
          const titleMatch = Boolean(
            !data.gameId &&
              data.title &&
              g.title.trim().toLowerCase() === data.title.trim().toLowerCase(),
          );
          if (idMatch || steamMatch || titleMatch) {
            changed = true;
            const nextCover = data.coverUrl || g.coverUrl;
            const prevDistinctHero =
              g.heroUrl && g.heroUrl !== g.coverUrl && g.heroUrl !== nextCover
                ? g.heroUrl
                : '';
            const incomingHero =
              data.heroUrl && data.heroUrl !== nextCover ? data.heroUrl : prevDistinctHero;
            return {
              ...g,
              coverUrl: nextCover,
              cover: data.cover || data.coverUrl || g.cover || g.coverUrl,
              boxArt: data.boxArt || data.coverUrl || g.boxArt || g.coverUrl,
              heroUrl: incomingHero,
            };
          }
          return g;
        });
        if (changed) {
          savePersistedState({ games: next }).catch(() => undefined);
        }
        return changed ? next : prev;
      });
    });

    const unsubOverlay = api.onOverlayToggled((open) => {
      if (isStandaloneOverlay) {
        if (open) {
          audioEngine.playNotification();
        }
        return;
      }
      setOverlayOpen((prev) => (open ? prev : false));
    });

    if (api.getEmulatorStatuses) {
      api
        .getEmulatorStatuses()
        .then((statuses) => setEmulatorStatuses(statuses))
        .catch(() => undefined);
    }
    const unsubEmuStatus = api.onEmulatorStatusesChanged
      ? api.onEmulatorStatusesChanged((statuses) => {
          setEmulatorStatuses(statuses);
        })
      : undefined;
    const unsubEmuProgress = api.onEmulatorProgress
      ? api.onEmulatorProgress((progress) => {
          setEmulatorProgress((prev) => ({
            ...prev,
            [progress.id]: progress,
          }));
        })
      : undefined;

    return () => {
      unsubGame();
      unsubArtwork();
      unsubOverlay();
      unsubUpdater?.();
      unsubEmuStatus?.();
      unsubEmuProgress?.();
    };
  }, [isStandaloneOverlay]);

  const persistUpdate = useCallback(
    (partial: Parameters<typeof savePersistedState>[0]) => {
      savePersistedState(partial).catch(() => undefined);
    },
    [],
  );

  const handleUpdateSettings = useCallback(
    (partial: Partial<LauncherSettings>) => {
      if (partial.language === 'en' || partial.language === 'fr') {
        setLanguage(partial.language);
      }
      setSettings((prev) => {
        const nextCustomAudio =
          partial.customAudioUrl !== undefined
            ? partial.customAudioUrl
            : partial.customBgmUrl !== undefined
              ? partial.customBgmUrl
              : prev.customAudioUrl;
        const next: LauncherSettings = {
          ...prev,
          ...partial,
          customAudioUrl: nextCustomAudio,
          customBgmUrl: nextCustomAudio,
          display: { ...prev.display, ...(partial.display || {}) },
          overlay: { ...prev.overlay, ...(partial.overlay || {}) },
        };
        persistUpdate({ settings: next });
        if (
          partial.discordRpcEnabled !== undefined ||
          partial.discordRpcShowBrowsing !== undefined ||
          partial.discordRpcShowElapsed !== undefined ||
          partial.discordClientId !== undefined
        ) {
          window.electronAPI
            ?.configureDiscordRpc?.({
              enabled: next.discordRpcEnabled !== false,
              showBrowsing: next.discordRpcShowBrowsing !== false,
              showElapsed: next.discordRpcShowElapsed !== false,
              clientId: next.discordClientId || '',
            })
            .catch(() => undefined);
        }
        return next;
      });
    },
    [persistUpdate, setLanguage],
  );

  const sortedGames = useMemo(() => {
    return [...games].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  }, [games]);

  const selectedIndex = useMemo(() => {
    if (sortedGames.length === 0) return 0;
    const idx = sortedGames.findIndex((g) => g.id === selectedId);
    return idx >= 0 ? idx : 0;
  }, [sortedGames, selectedId]);

  const selectedGame = sortedGames[selectedIndex] ?? sortedGames[0] ?? null;

  useEffect(() => {
    if (!booted || isStandaloneOverlay || gameRunning) return;
    window.electronAPI
      ?.setDiscordRpcPresence?.({
        mode: 'browsing',
        selectedGameTitle: selectedGame?.title,
        libraryCount: sortedGames.length,
        username: activeProfile?.username || '',
      })
      .catch(() => undefined);
  }, [
    activeProfile?.username,
    booted,
    gameRunning,
    isStandaloneOverlay,
    selectedGame?.title,
    sortedGames.length,
  ]);

  useEffect(() => {
    if (settings.backgroundMode !== 'dynamic-game' || !selectedGame) return;
    if (!window.electronAPI) return;

    const currentHero = selectedGame.heroUrl || '';
    const hasDistinctHero =
      Boolean(currentHero) &&
      currentHero !== selectedGame.coverUrl &&
      currentHero !== selectedGame.cover &&
      currentHero !== selectedGame.boxArt;
    if (hasDistinctHero) return;

    const attemptKey = `${selectedGame.id}:${selectedGame.steamAppId || ''}:${selectedGame.title}`;
    if (autoHeroAttemptedRef.current.has(attemptKey)) return;
    autoHeroAttemptedRef.current.add(attemptKey);

    let active = true;
    window.electronAPI
      .fetchSteamGridArtwork({
        gameId: selectedGame.id,
        title: selectedGame.title,
        steamAppId: selectedGame.steamAppId,
      })
      .then((art) => {
        if (!active || !art?.ok) return;
        const nextHero =
          art.heroUrl && art.heroUrl !== selectedGame.coverUrl && art.heroUrl !== art.coverUrl
            ? art.heroUrl
            : '';
        if (!nextHero) return;

        setGames((prev) => {
          const next = prev.map((g) => {
            if (g.id !== selectedGame.id) return g;
            const resolvedCover = g.coverUrl || art.coverUrl || '';
            return {
              ...g,
              coverUrl: resolvedCover,
              cover: g.cover || resolvedCover,
              boxArt: g.boxArt || resolvedCover,
              heroUrl: nextHero !== resolvedCover ? nextHero : '',
            };
          });
          savePersistedState({ games: next }).catch(() => undefined);
          return next;
        });
      })
      .catch(() => undefined);

    return () => {
      active = false;
    };
  }, [
    selectedGame?.boxArt,
    selectedGame?.cover,
    selectedGame?.coverUrl,
    selectedGame?.heroUrl,
    selectedGame?.id,
    selectedGame?.steamAppId,
    selectedGame?.title,
    settings.backgroundMode,
  ]);

  const selectedGameTrophy = useMemo(() => {
    if (!selectedGame || !steamSync?.gameTrophies?.length) return null;
    if (selectedGame.steamAppId) {
      const byAppId = steamSync.gameTrophies.find(
        (gt) => String(gt.appId) === String(selectedGame.steamAppId),
      );
      if (byAppId) return byAppId;
    }
    const normalizedTitle = selectedGame.title.trim().toLowerCase();
    return (
      steamSync.gameTrophies.find(
        (gt) => gt.gameName.trim().toLowerCase() === normalizedTitle,
      ) ?? null
    );
  }, [selectedGame, steamSync?.gameTrophies]);

  const selectByIndex = useCallback(
    (nextIndex: number): boolean => {
      if (sortedGames.length === 0) return false;
      const clamped = Math.max(0, Math.min(sortedGames.length - 1, nextIndex));
      const target = sortedGames[clamped];
      if (target && target.id !== selectedId) {
        if (clamped !== selectedIndex) {
          setNavDirection(clamped > selectedIndex ? 1 : -1);
        }
        setSelectedId(target.id);
        audioEngine.playNavigate();
        return true;
      }
      return false;
    },
    [sortedGames, selectedId, selectedIndex],
  );

  const handleScanInstalledGames = useCallback(async () => {
    if (scanningGamesRef.current) return;
    if (!window.electronAPI) {
      pushNotification(
        tr('Desktop App Required', 'Application bureau requise'),
        tr(
          'Automatic Steam & Epic scanning reads your Windows Registry and local manifests inside the Windows Electron app.',
          'L’analyse automatique Steam et Epic lit le registre Windows et les manifestes locaux dans l’application Electron Windows.',
        ),
        'safety',
      );
      return;
    }

    scanningGamesRef.current = true;
    setScanningGames(true);
    try {
      const scanned = await window.electronAPI.scanInstalledGames();
      if (scanned.length === 0) {
        pushNotification(
          tr('Scan Complete', 'Analyse terminée'),
          tr(
            'No Steam or Epic Games installations were detected on this PC.',
            'Aucune installation Steam ou Epic Games n’a été détectée sur ce PC.',
          ),
          'trophy',
        );
        return;
      }

      const newlyAdded: ExeGame[] = [];
      let updatedExistingCount = 0;
      setGames((prev) => {
        const existingKeys = new Set(
          prev.flatMap((g) => [
            g.steamAppId ? `steam:${g.steamAppId}` : '',
            g.epicAppName ? `epic:${g.epicAppName}` : '',
            g.exePath ? `exe:${g.exePath.toLowerCase()}` : '',
            g.directory ? `dir:${g.directory.toLowerCase()}` : '',
          ]),
        );

        const bySteamId = new Map<string, ExeGame>();
        const byEpicName = new Map<string, ExeGame>();
        for (const candidate of scanned) {
          if (candidate.steamAppId) bySteamId.set(candidate.steamAppId, candidate);
          if (candidate.epicAppName) byEpicName.set(candidate.epicAppName, candidate);
        }

        const refreshedPrev = prev.map((existing) => {
          const matched =
            (existing.steamAppId ? bySteamId.get(existing.steamAppId) : undefined) ||
            (existing.epicAppName ? byEpicName.get(existing.epicAppName) : undefined);
          if (matched && !existing.exePath && matched.exePath) {
            updatedExistingCount += 1;
            return {
              ...existing,
              exePath: matched.exePath,
              directory: existing.directory || matched.directory,
            };
          }
          return existing;
        });

        for (const candidate of scanned) {
          const kSteam = candidate.steamAppId ? `steam:${candidate.steamAppId}` : '';
          const kEpic = candidate.epicAppName ? `epic:${candidate.epicAppName}` : '';
          const kExe = candidate.exePath ? `exe:${candidate.exePath.toLowerCase()}` : '';
          const kDir = candidate.directory ? `dir:${candidate.directory.toLowerCase()}` : '';
          if (
            (kSteam && existingKeys.has(kSteam)) ||
            (kEpic && existingKeys.has(kEpic)) ||
            (kExe && existingKeys.has(kExe)) ||
            (candidate.source === 'pc' && kDir && existingKeys.has(kDir))
          ) {
            continue;
          }
          if (kSteam) existingKeys.add(kSteam);
          if (kEpic) existingKeys.add(kEpic);
          if (kExe) existingKeys.add(kExe);
          if (kDir) existingKeys.add(kDir);
          newlyAdded.push(candidate);
        }

        const next = [...newlyAdded, ...refreshedPrev];
        if (newlyAdded.length > 0 || updatedExistingCount > 0) {
          persistUpdate({ games: next, initialScanDone: true });
          return next;
        }
        return prev;
      });

      if (newlyAdded.length > 0) {
        setSelectedId(newlyAdded[0].id);
        audioEngine.playSelect();
        pushNotification(
          tr('Games Detected', 'Jeux détectés'),
          tr(
            `Added ${newlyAdded.length} detected ${newlyAdded.length === 1 ? 'title' : 'titles'}.`,
            `${newlyAdded.length} ${newlyAdded.length === 1 ? 'jeu détecté ajouté' : 'jeux détectés ajoutés'}.`,
          ),
          'trophy',
        );

        let missingKeyNotified = false;
        for (const item of newlyAdded) {
          const art = await window.electronAPI
            .fetchSteamGridArtwork({
              gameId: item.id,
              title: item.title,
              steamAppId: item.steamAppId,
            })
            .catch(() => null);
          if (art?.ok && (art.coverUrl || art.heroUrl)) {
            setGames((prev) => {
              const updated = prev.map((g) =>
                g.id === item.id
                  ? {
                      ...g,
                      coverUrl: art.coverUrl || g.coverUrl,
                      cover: art.coverUrl || g.cover || g.coverUrl,
                      boxArt: art.coverUrl || g.boxArt || g.coverUrl,
                      heroUrl: art.heroUrl || g.heroUrl,
                    }
                  : g,
              );
              persistUpdate({ games: updated });
              return updated;
            });
          } else if (
            !missingKeyNotified &&
            (art?.reason === 'MISSING_API_KEY' || art?.reason === 'INVALID_API_KEY')
          ) {
            missingKeyNotified = true;
            pushNotification(
              tr('Artwork Needs SteamGridDB Key', 'Clé SteamGridDB requise'),
              art.message ||
                tr(
                  'Check your SteamGridDB key in Settings -> API Vault.',
                  'Vérifiez votre clé SteamGridDB dans Paramètres → Coffre API.',
                ),
              'safety',
            );
          }
        }
      } else {
        pushNotification(
          tr('Library Up to Date', 'Bibliothèque à jour'),
          tr(
            'All detected Steam & Epic Games are already in your showcase.',
            'Tous les jeux Steam et Epic détectés sont déjà dans votre vitrine.',
          ),
          'trophy',
        );
      }
    } catch (err) {
      pushNotification(
        tr('Scan Failed', 'Échec de l’analyse'),
        err instanceof Error
          ? err.message
          : tr('Unable to scan local game manifests.', 'Impossible d’analyser les manifestes locaux.'),
        'safety',
      );
    } finally {
      scanningGamesRef.current = false;
      setScanningGames(false);
    }
  }, [persistUpdate, pushNotification, tr]);

  const handleRefreshSelectedArtwork = useCallback(async () => {
    if (!selectedGame) return;
    if (!window.electronAPI) {
      pushNotification(
        tr('Desktop App Required', 'Application bureau requise'),
        tr(
          'SteamGridDB cover downloading runs natively inside the Electron Main Process.',
          'Le téléchargement de jaquettes SteamGridDB s’exécute nativement dans l’application Electron.',
        ),
        'safety',
      );
      return;
    }

    setRefreshingArt(true);
    try {
      const art = await window.electronAPI.fetchSteamGridArtwork({
        gameId: selectedGame.id,
        title: selectedGame.title,
        steamAppId: selectedGame.steamAppId,
      });

      if (!art.ok) {
        pushNotification(
          tr('Artwork Fetch Issue', 'Problème de récupération d’image'),
          art.message ||
            tr(
              'Unable to download cover art from SteamGridDB.',
              'Impossible de télécharger la jaquette depuis SteamGridDB.',
            ),
          'safety',
        );
        return;
      }

      setGames((prev) => {
        const next = prev.map((g) =>
          g.id === selectedGame.id
            ? {
                ...g,
                coverUrl: art.coverUrl || g.coverUrl,
                cover: art.coverUrl || g.cover || g.coverUrl,
                boxArt: art.coverUrl || g.boxArt || g.coverUrl,
                heroUrl: art.heroUrl || g.heroUrl,
              }
            : g,
        );
        persistUpdate({ games: next });
        return next;
      });
      audioEngine.playSelect();
      pushNotification(
        tr('Artwork Refreshed', 'Visuels actualisés'),
        tr(
          `Downloaded SteamGridDB artwork for ${selectedGame.title}.`,
          `Visuels SteamGridDB téléchargés pour ${selectedGame.title}.`,
        ),
        'trophy',
      );
    } catch (err) {
      pushNotification(
        tr('Artwork Error', 'Erreur d’image'),
        err instanceof Error
          ? err.message
          : tr('Failed to fetch cover artwork.', 'Impossible de récupérer la jaquette.'),
        'safety',
      );
    } finally {
      setRefreshingArt(false);
    }
  }, [persistUpdate, pushNotification, selectedGame, tr]);

  const handleAddGameExe = useCallback(async () => {
    if (window.electronAPI) {
      const picked = await window.electronAPI.pickExeFile();
      if (!picked) return;
      const newGameId = `exe-${Date.now().toString(36)}`;
      const art = await window.electronAPI
        .fetchSteamGridArtwork({ gameId: newGameId, title: picked.title })
        .catch(() => null);
      const cover = art?.coverUrl || '';
      const newGame: ExeGame = {
        id: newGameId,
        title: picked.title,
        exePath: picked.exePath,
        directory: picked.directory,
        coverUrl: cover,
        cover,
        boxArt: cover,
        heroUrl: art?.heroUrl || '',
        source: picked.source || 'pc',
        playtimeHours: 0,
        pinned: false,
        addedAt: Date.now(),
      };
      setGames((prev) => {
        const next = [newGame, ...prev];
        persistUpdate({ games: next });
        return next;
      });
      setSelectedId(newGame.id);
      audioEngine.playSelect();
      pushNotification(
        tr('Game Added', 'Jeu ajouté'),
        tr(
          `${newGame.title} added to library.`,
          `${newGame.title} ajouté à la bibliothèque.`,
        ),
        'trophy',
      );
      if (art && !art.ok && art.message) {
        pushNotification(tr('Cover Art Notice', 'Info jaquette'), art.message, 'safety');
      }
      return;
    }

    exeFallbackInputRef.current?.click();
  }, [persistUpdate, pushNotification, tr]);

  const handleInstallEmulator = useCallback(
    async (emulatorId: EmulatorId, quiet = false): Promise<boolean> => {
      const emuName = emulatorId === 'rpcs3' ? 'RPCS3 (PS3)' : 'PCSX2 (PS2)';
      if (!window.electronAPI?.installEmulator) {
        if (!quiet) {
          pushNotification(
            tr('Desktop App Required', 'Application bureau requise'),
            tr(
              `Automatic downloading of official ${emuName} builds runs inside the Windows Electron app.`,
              `Le téléchargement automatique des builds officiels de ${emuName} s’exécute dans l’application Windows Electron.`,
            ),
            'safety',
          );
        }
        return false;
      }

      if (!quiet) {
        pushNotification(
          tr(`Downloading ${emuName}`, `Téléchargement de ${emuName}`),
          tr(
            `Fetching the latest official ${emuName} Windows build from GitHub...`,
            `Récupération de la dernière version officielle Windows de ${emuName} sur GitHub...`,
          ),
          'download',
        );
      }

      try {
        const res = await window.electronAPI.installEmulator(emulatorId);
        if (res.status) {
          setEmulatorStatuses((prev) => ({ ...prev, [emulatorId]: res.status }));
        }
        if (res.ok) {
          audioEngine.playSelect();
          pushNotification(
            tr(`${emuName} Ready`, `${emuName} prêt`),
            tr(
              `Installed official ${emuName} build (${res.status?.version || 'latest'}) cleanly.`,
              `Version officielle ${emuName} (${res.status?.version || 'récente'}) installée avec succès.`,
            ),
            'trophy',
          );
          return true;
        }
      } catch (err) {
        const rawMsg = err instanceof Error ? err.message : '';
        const msg = rawMsg.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '').trim();
        if (!/cancelled/i.test(msg)) {
          pushNotification(
            tr(`${emuName} Download Failed`, `Échec du téléchargement de ${emuName}`),
            msg ||
              tr(
                'Unable to install emulator from official upstream GitHub release.',
                'Impossible d’installer l’émulateur depuis GitHub officiel.',
              ),
            'safety',
          );
        }
      }
      return false;
    },
    [pushNotification, tr],
  );

  const handleCancelEmulatorInstall = useCallback(
    async (emulatorId: EmulatorId) => {
      await window.electronAPI?.cancelEmulatorInstall?.(emulatorId);
    },
    [],
  );

  const handleUninstallEmulator = useCallback(
    async (emulatorId: EmulatorId) => {
      const emuName = emulatorId === 'rpcs3' ? 'RPCS3' : 'PCSX2';
      try {
        const status = await window.electronAPI?.uninstallEmulator?.(emulatorId);
        if (status) {
          setEmulatorStatuses((prev) => ({ ...prev, [emulatorId]: status }));
          audioEngine.playBack();
          pushNotification(
            tr(`${emuName} Removed`, `${emuName} supprimé`),
            tr(
              'Removed managed emulator binaries. User saves and firmware were preserved if moved or backed up.',
              'Exécutables gérés supprimés.',
            ),
            'trophy',
          );
        }
      } catch (err) {
        pushNotification(
          tr(`Failed to Remove ${emuName}`, `Échec de suppression (${emuName})`),
          err instanceof Error
            ? err.message
            : tr('Unable to uninstall emulator.', 'Impossible de supprimer l’émulateur.'),
          'safety',
        );
      }
    },
    [pushNotification, tr],
  );

  const handleOpenEmulatorApp = useCallback(
    async (emulatorId: EmulatorId) => {
      const emuName = emulatorId === 'rpcs3' ? 'RPCS3' : 'PCSX2';
      if (!window.electronAPI?.openEmulatorApp) {
        pushNotification(
          tr('Desktop App Required', 'Application bureau requise'),
          tr(
            `Run inside the Windows Electron app to launch ${emuName} configuration.`,
            `Exécutez dans l’application Windows Electron pour configurer ${emuName}.`,
          ),
          'safety',
        );
        return;
      }
      try {
        await window.electronAPI.openEmulatorApp(emulatorId);
      } catch (err) {
        pushNotification(
          tr(`Unable to Open ${emuName}`, `Impossible d’ouvrir ${emuName}`),
          err instanceof Error
            ? err.message
            : tr('Emulator is not installed yet.', 'L’émulateur n’est pas encore installé.'),
          'safety',
        );
      }
    },
    [pushNotification, tr],
  );

  const handleOpenEmulatorFolder = useCallback(
    async (emulatorId: EmulatorId, kind: 'install' | 'bios' = 'install') => {
      await window.electronAPI?.openEmulatorFolder?.(emulatorId, kind);
    },
    [],
  );

  const handlePickCustomEmulatorExe = useCallback(
    async (emulatorId: EmulatorId) => {
      if (!window.electronAPI?.pickCustomEmulatorExecutable) return;
      try {
        const status = await window.electronAPI.pickCustomEmulatorExecutable(emulatorId);
        if (status) {
          setEmulatorStatuses((prev) => ({ ...prev, [emulatorId]: status }));
          audioEngine.playSelect();
          pushNotification(
            tr('Custom Emulator Linked', 'Émulateur personnalisé lié'),
            tr(
              `Linked custom ${emulatorId.toUpperCase()} executable.`,
              `Exécutable ${emulatorId.toUpperCase()} personnalisé lié.`,
            ),
            'trophy',
          );
        }
      } catch (err) {
        pushNotification(
          tr('Invalid Executable', 'Exécutable invalide'),
          err instanceof Error
            ? err.message
            : tr('Unable to link selected executable.', 'Impossible de lier cet exécutable.'),
          'safety',
        );
      }
    },
    [pushNotification, tr],
  );

  const handleAutoInstallAllEmulators = useCallback(async () => {
    const missing: EmulatorId[] = (['rpcs3', 'pcsx2'] as EmulatorId[]).filter(
      (id) => !emulatorStatuses[id]?.installed && !emulatorStatuses[id]?.downloading,
    );
    if (missing.length === 0) {
      pushNotification(
        tr('Emulators Ready', 'Émulateurs prêts'),
        tr(
          'RPCS3 and PCSX2 are already installed.',
          'RPCS3 et PCSX2 sont déjà installés.',
        ),
        'trophy',
      );
      return;
    }
    for (const id of missing) {
      await handleInstallEmulator(id);
    }
  }, [emulatorStatuses, handleInstallEmulator, pushNotification, tr]);

  const handleAddConsoleGame = useCallback(
    async (emulatorId: EmulatorId, pickFolder = false) => {
      if (!window.electronAPI?.pickEmulatorGame) {
        pushNotification(
          tr('Desktop App Required', 'Application bureau requise'),
          tr(
            'Adding local PS3/PS2 game backups runs inside the Windows Electron desktop app.',
            'L’ajout de jeux PS3/PS2 locaux s’effectue dans l’application Windows Electron.',
          ),
          'safety',
        );
        return;
      }
      const picked = await window.electronAPI.pickEmulatorGame(emulatorId, pickFolder);
      if (!picked) return;

      const newGameId = `${picked.source}-${Date.now().toString(36)}`;
      const art = await window.electronAPI
        .fetchSteamGridArtwork({ gameId: newGameId, title: picked.title })
        .catch(() => null);
      const cover = art?.coverUrl || '';
      const newGame: ExeGame = {
        id: newGameId,
        title: picked.title,
        exePath: picked.romPath,
        romPath: picked.romPath,
        directory: picked.directory,
        coverUrl: cover,
        cover,
        boxArt: cover,
        heroUrl: art?.heroUrl || '',
        source: picked.source,
        emulatorId: picked.emulatorId,
        playtimeHours: 0,
        pinned: false,
        addedAt: Date.now(),
      };
      setGames((prev) => {
        const exists = prev.some(
          (g) => (g.romPath || g.exePath).toLowerCase() === picked.romPath.toLowerCase(),
        );
        const next = exists ? prev : [newGame, ...prev];
        persistUpdate({ games: next });
        return next;
      });
      setSelectedId(newGame.id);
      audioEngine.playSelect();
      pushNotification(
        tr(`${picked.source.toUpperCase()} Game Added`, `Jeu ${picked.source.toUpperCase()} ajouté`),
        tr(
          `${newGame.title} added to your library.`,
          `${newGame.title} ajouté à votre bibliothèque.`,
        ),
        'trophy',
      );

      if (!emulatorStatuses[emulatorId]?.installed && !emulatorStatuses[emulatorId]?.downloading) {
        void handleInstallEmulator(emulatorId);
      }
    },
    [emulatorStatuses, handleInstallEmulator, persistUpdate, pushNotification, tr],
  );

  const handleScanConsoleFolder = useCallback(
    async (emulatorId: EmulatorId) => {
      if (!window.electronAPI?.scanEmulatorFolder) {
        pushNotification(
          tr('Desktop App Required', 'Application bureau requise'),
          tr(
            'Folder scanning for user-owned PS3/PS2 backups runs inside the Windows Electron app.',
            'L’analyse de dossiers PS3/PS2 s’effectue dans l’application Windows Electron.',
          ),
          'safety',
        );
        return;
      }
      const scanRes = await window.electronAPI.scanEmulatorFolder(emulatorId);
      if (!scanRes || scanRes.canceled) return;
      const scanned = scanRes.games || [];
      if (scanned.length === 0) {
        pushNotification(
          tr('No Games Found', 'Aucun jeu détecté'),
          tr(
            `No valid ${emulatorId === 'rpcs3' ? 'PS3' : 'PS2'} game backups were found in the selected folder.`,
            `Aucun jeu ${emulatorId === 'rpcs3' ? 'PS3' : 'PS2'} valide n’a été trouvé dans ce dossier.`,
          ),
          'trophy',
        );
        return;
      }

      const newlyAdded: ExeGame[] = [];
      setGames((prev) => {
        const existingPaths = new Set(
          prev.map((g) => (g.romPath || g.exePath || '').toLowerCase()),
        );
        for (const item of scanned) {
          const itemRom = item.romPath || item.exePath || '';
          if (!itemRom) continue;
          const lowerRom = itemRom.toLowerCase();
          if (existingPaths.has(lowerRom)) continue;
          existingPaths.add(lowerRom);
          if (!newlyAdded.some((x) => (x.romPath || x.exePath).toLowerCase() === lowerRom)) {
            newlyAdded.push({
              id: `${item.source || (emulatorId === 'rpcs3' ? 'ps3' : 'ps2')}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
              title: item.title,
              exePath: itemRom,
              romPath: itemRom,
              directory: item.directory,
              coverUrl: item.coverUrl || '',
              cover: item.cover || item.coverUrl || '',
              boxArt: item.boxArt || item.coverUrl || '',
              heroUrl: item.heroUrl || '',
              source: item.source || (emulatorId === 'rpcs3' ? 'ps3' : 'ps2'),
              emulatorId: item.emulatorId || emulatorId,
              playtimeHours: 0,
              pinned: false,
              addedAt: Date.now(),
            });
          }
        }
        const next = [...newlyAdded, ...prev];
        persistUpdate({ games: next });
        return next;
      });

      if (newlyAdded.length === 0) {
        pushNotification(
          tr('Folder Already Imported', 'Dossier déjà importé'),
          tr(
            'All found console backups are already in your library.',
            'Tous les jeux détectés sont déjà dans votre bibliothèque.',
          ),
          'trophy',
        );
        return;
      }

      setSelectedId(newlyAdded[0].id);
      audioEngine.playSelect();
      pushNotification(
        tr('Console Backups Imported', 'Jeux console importés'),
        tr(
          `Added ${newlyAdded.length} ${emulatorId === 'rpcs3' ? 'PS3' : 'PS2'} ${newlyAdded.length === 1 ? 'title' : 'titles'}.`,
          `${newlyAdded.length} ${newlyAdded.length === 1 ? 'jeu ajouté' : 'jeux ajoutés'}.`,
        ),
        'trophy',
      );

      if (!emulatorStatuses[emulatorId]?.installed && !emulatorStatuses[emulatorId]?.downloading) {
        void handleInstallEmulator(emulatorId);
      }

      for (const item of newlyAdded) {
        const art = await window.electronAPI
          .fetchSteamGridArtwork({ gameId: item.id, title: item.title })
          .catch(() => null);
        if (art?.ok && (art.coverUrl || art.heroUrl)) {
          setGames((prev) => {
            const updated = prev.map((g) =>
              g.id === item.id
                ? {
                    ...g,
                    coverUrl: art.coverUrl || g.coverUrl,
                    cover: art.coverUrl || g.cover || g.coverUrl,
                    boxArt: art.coverUrl || g.boxArt || g.coverUrl,
                    heroUrl: art.heroUrl || g.heroUrl,
                  }
                : g,
            );
            persistUpdate({ games: updated });
            return updated;
          });
        }
      }
    },
    [emulatorStatuses, handleInstallEmulator, persistUpdate, pushNotification, tr],
  );

  const handleBrowserExePicked = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      const title = cleanExeDisplayName(file.name);
      const newGame: ExeGame = {
        id: `exe-${Date.now().toString(36)}`,
        title,
        exePath: file.name,
        directory: 'Local Executable',
        coverUrl: '',
        cover: '',
        boxArt: '',
        heroUrl: '',
        playtimeHours: 0,
        pinned: false,
        addedAt: Date.now(),
      };
      setGames((prev) => {
        const next = [newGame, ...prev];
        persistUpdate({ games: next });
        return next;
      });
      setSelectedId(newGame.id);
      audioEngine.playSelect();
      pushNotification(
        tr('Game Added', 'Jeu ajouté'),
        tr(`${title} added to library.`, `${title} ajouté à la bibliothèque.`),
        'trophy',
      );
    },
    [persistUpdate, pushNotification, tr],
  );

  const handleRemoveSelectedGame = useCallback(async () => {
    if (!selectedGame) return;
    audioEngine.playBack();
    if (window.electronAPI && selectedGame.coverUrl.startsWith('media://')) {
      await window.electronAPI.deleteMediaUrl(selectedGame.coverUrl).catch(() => undefined);
    }
    if (
      window.electronAPI &&
      selectedGame.heroUrl &&
      selectedGame.heroUrl !== selectedGame.coverUrl &&
      selectedGame.heroUrl.startsWith('media://')
    ) {
      await window.electronAPI.deleteMediaUrl(selectedGame.heroUrl).catch(() => undefined);
    }
    const remaining = games.filter((g) => g.id !== selectedGame.id);
    setGames(remaining);
    persistUpdate({ games: remaining });
    setSelectedId(remaining[0]?.id ?? null);
  }, [games, persistUpdate, selectedGame]);

  const handleSetManualCover = useCallback(async () => {
    if (!selectedGame) return;
    const picked = await pickLocalMediaFile('cover', selectedGame.coverUrl);
    if (!picked) return;
    setGames((prev) => {
      const next = prev.map((g) =>
        g.id === selectedGame.id
          ? {
              ...g,
              coverUrl: picked.mediaUrl,
              cover: picked.mediaUrl,
              boxArt: picked.mediaUrl,
              heroUrl: g.heroUrl === g.coverUrl ? '' : g.heroUrl,
            }
          : g,
      );
      persistUpdate({ games: next });
      return next;
    });
    audioEngine.playSelect();
  }, [persistUpdate, selectedGame]);

  const handleSetManualHero = useCallback(async () => {
    if (!selectedGame) return;
    const previousDistinctHero =
      selectedGame.heroUrl && selectedGame.heroUrl !== selectedGame.coverUrl
        ? selectedGame.heroUrl
        : undefined;
    const picked = await pickLocalMediaFile('cover', previousDistinctHero);
    if (!picked) return;
    setGames((prev) => {
      const next = prev.map((g) =>
        g.id === selectedGame.id
          ? {
              ...g,
              heroUrl: picked.mediaUrl,
            }
          : g,
      );
      persistUpdate({ games: next });
      return next;
    });
    audioEngine.playSelect();
  }, [persistUpdate, selectedGame]);

  const showRunningGameWarning = useCallback(
    (runningTitle?: string | null) => {
      audioEngine.playBack();
      const targetTitle =
        runningTitle || activeGameTitle || tr('the current game', 'le jeu en cours');
      pushNotification(
        tr('Game Already Running', 'Jeu déjà en cours'),
        tr(
          `Close ${targetTitle} before starting another game.`,
          `Fermez ${targetTitle} avant de lancer un autre jeu.`,
        ),
        'safety',
        {
          label: tr('Close Running Game', 'Fermer le jeu en cours'),
          onClick: () => {
            window.electronAPI?.forceQuitActiveGame().catch(() => undefined);
          },
        },
      );
    },
    [activeGameTitle, pushNotification, tr],
  );

  const handleLaunchGame = useCallback(async () => {
    if (!selectedGame) return;

    if (gameRunning) {
      showRunningGameWarning(activeGameTitle);
      return;
    }

    audioEngine.playLaunch();
    setActiveGameTitle(selectedGame.title);

    if (window.electronAPI) {
      try {
        setGameRunning(true);
        audioEngine.suspendForGame();
        let res = await window.electronAPI.launchExeGame(selectedGame);
        if (res?.blocked) {
          setGameRunning(Boolean(res.activeGame));
          setActiveGameTitle(res.activeGame?.title || null);
          audioEngine.resumeFromGame();
          showRunningGameWarning(res.activeGame?.title);
          return;
        }
        if (res?.needsEmulatorInstall && res.emulatorId) {
          setGameRunning(false);
          setActiveGameTitle(null);
          audioEngine.resumeFromGame();
          const installed = await handleInstallEmulator(res.emulatorId);
          if (!installed) {
            return;
          }
          setActiveGameTitle(selectedGame.title);
          setGameRunning(true);
          audioEngine.suspendForGame();
          res = await window.electronAPI.launchExeGame(selectedGame);
          if (res?.blocked) {
            setGameRunning(Boolean(res.activeGame));
            setActiveGameTitle(res.activeGame?.title || null);
            audioEngine.resumeFromGame();
            showRunningGameWarning(res.activeGame?.title);
            return;
          }
        }
        if (activeProfile?.isCloudAccount) {
          updateCloudProfile(activeProfile.id, {
            status: 'in_game',
            current_game: selectedGame.title,
          }).catch(() => undefined);
        }
        setGames((prev) => {
          const next = prev.map((g) =>
            g.id === selectedGame.id ? { ...g, lastPlayedAt: Date.now() } : g,
          );
          persistUpdate({ games: next });
          return next;
        });
      } catch (err) {
        setGameRunning(false);
        setActiveGameTitle(null);
        audioEngine.resumeFromGame();
        pushNotification(
          tr('Launch Failed', 'Échec du lancement'),
          err instanceof Error
            ? err.message
            : tr('Unable to start executable.', 'Impossible de démarrer l’exécutable.'),
          'safety',
        );
      }
    } else {
      if (activeProfile?.isCloudAccount) {
        updateCloudProfile(activeProfile.id, {
          status: 'in_game',
          current_game: selectedGame.title,
        }).catch(() => undefined);
      }
      pushNotification(
        `${tr('Starting', 'Démarrage de')} ${selectedGame.title}`,
        tr(
          `Spawns "${selectedGame.exePath}" with parent directory as cwd inside Electron.`,
          `Lance « ${selectedGame.exePath} » depuis son dossier parent dans Electron.`,
        ),
        'trophy',
      );
    }
  }, [
    activeGameTitle,
    activeProfile,
    gameRunning,
    handleInstallEmulator,
    persistUpdate,
    pushNotification,
    selectedGame,
    showRunningGameWarning,
    tr,
  ]);

  const handleToggleOverlay = useCallback(() => {
    if (!gameRunning) {
      return;
    }
    if (window.electronAPI) {
      if (window.electronAPI.sendToggleOverlay) {
        window.electronAPI.sendToggleOverlay();
      } else {
        window.electronAPI.toggleOverlay();
      }
    } else {
      setOverlayOpen((o) => {
        if (!o) audioEngine.playNotification();
        return !o;
      });
    }
  }, [gameRunning]);

  const handleCheckSystemUpdate = useCallback(async () => {
    setUpdaterState((prev) => ({
      currentVersion: prev?.currentVersion || APP_VERSION,
      isPackaged: prev?.isPackaged ?? isElectronRuntime(),
      status: 'checking',
      latestVersion: prev?.latestVersion || null,
      percent: 0,
      restartCountdown: null,
      releaseUrl: prev?.releaseUrl || null,
      message: tr(
        'Checking GitHub Releases for updates...',
        'Vérification des mises à jour sur GitHub...',
      ),
    }));
    try {
      if (window.electronAPI?.checkForSystemUpdate) {
        const next = await window.electronAPI.checkForSystemUpdate();
        setUpdaterState(next);
        return;
      }
      const next = await checkGitHubLatestRelease(APP_VERSION, false);
      setUpdaterState(next);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : tr('Unable to check for updates.', 'Impossible de vérifier les mises à jour.');
      setUpdaterState((prev) => ({
        currentVersion: prev?.currentVersion || APP_VERSION,
        isPackaged: prev?.isPackaged ?? isElectronRuntime(),
        status: 'error',
        latestVersion: prev?.latestVersion || null,
        percent: 0,
        restartCountdown: null,
        releaseUrl: prev?.releaseUrl || null,
        message,
      }));
      pushNotification(tr('Update Check Failed', 'Échec de vérification de mise à jour'), message, 'safety');
    }
  }, [pushNotification, tr]);

  const handleRestartAndInstall = useCallback(async () => {
    if (!window.electronAPI?.restartAndInstallUpdate) return;
    await window.electronAPI.restartAndInstallUpdate();
  }, []);

  const handleSaveSelectedGameSteamAppId = useCallback(
    (steamAppId: string) => {
      if (!selectedGame) return;
      const cleanId = steamAppId.trim() || undefined;
      setGames((prev) => {
        const next = prev.map((g) =>
          g.id === selectedGame.id ? { ...g, steamAppId: cleanId } : g,
        );
        persistUpdate({ games: next });
        return next;
      });
      pushNotification(
        tr('Steam App ID Saved', 'ID d’application Steam enregistré'),
        cleanId
          ? tr(
              `Linked ${selectedGame.title} to Steam AppID ${cleanId}.`,
              `${selectedGame.title} lié à l’AppID Steam ${cleanId}.`,
            )
          : tr(
              `Cleared Steam App ID for ${selectedGame.title}.`,
              `ID d’application Steam effacé pour ${selectedGame.title}.`,
            ),
        'trophy',
      );
    },
    [persistUpdate, pushNotification, selectedGame, tr],
  );

  const handleTogglePinGame = useCallback(
    (gameId: string) => {
      setGames((prev) => {
        const next = prev.map((g) =>
          g.id === gameId ? { ...g, pinned: !g.pinned } : g,
        );
        persistUpdate({ games: next });
        return next;
      });
    },
    [persistUpdate],
  );

  const handleRenameGame = useCallback(
    (gameId: string, nextTitle: string) => {
      const cleanTitle = nextTitle.trim().slice(0, 120);
      if (!cleanTitle) return;
      const existing = games.find((g) => g.id === gameId);
      if (!existing || existing.title.trim() === cleanTitle) return;
      const next = games.map((g) =>
        g.id === gameId ? { ...g, title: cleanTitle } : g,
      );
      setGames(next);
      persistUpdate({ games: next });
      pushNotification(
        tr('Game Renamed', 'Jeu renommé'),
        tr(
          `Renamed "${existing.title}" to "${cleanTitle}".`,
          `« ${existing.title} » renommé en « ${cleanTitle} ».`,
        ),
        'trophy',
      );
    },
    [games, persistUpdate, pushNotification, tr],
  );

  const handleUpdateProfile = useCallback(
    (nextProf: UserProfile) => {
      saveLocalProfileCosmeticsCache(nextProf.id, {
        profileEffect: nextProf.profileEffect,
        bannerPreset: nextProf.bannerPreset,
        displayNameFont: nextProf.displayNameFont,
        nameplate: nextProf.nameplate,
      });
      setActiveProfile(nextProf);
      setSavedAccounts((prev) => {
        const next = upsertAccountList(prev, nextProf);
        persistUpdate({ savedAccounts: next });
        return next;
      });
    },
    [persistUpdate],
  );

  const handleDeleteAccount = useCallback(async () => {
    const deletingUserId = activeProfile?.id;
    audioEngine.stopIncomingCallRingtone();
    await teardownAetherPresence().catch(() => undefined);
    await voiceEngine.leaveRoom({ silent: true }).catch(() => undefined);
    if (activeProfile?.isCloudAccount) {
      await deleteOwnCloudAccount();
    }
    await saveEncryptedSecret('supabaseRefreshToken', '').catch(() => undefined);
    if (deletingUserId) {
      await saveEncryptedSecret(`supabaseRefreshToken:${deletingUserId}`, '').catch(
        () => undefined,
      );
    }
    await wipeAllLocalStorage();
    friendProfilesCacheRef.current.clear();
    knownIncomingFriendshipIdsRef.current.clear();
    friendRequestsInitializedForRef.current = null;
    setGames([]);
    setSavedAccounts([]);
    setWishlist([]);
    setSteamSync(null);
    setSettings(DEFAULT_LAUNCHER_SETTINGS);
    setSelectedId(null);
    setActiveProfile(null);
    setUnreadByFriend({});
    setInitialChatFriend(null);
    setFriendsInitialTab(null);
    setIncomingVoiceInvite(null);
    setSettingsOpen(false);
    setProfileOpen(false);
    setViewedFriendProfile(null);
    setFriendsOpen(false);
    setAddGameOpen(false);
    setGuideOpen(false);
    setPowerMenuOpen(false);
    setOverlayOpen(false);
    audioEngine.setMusicScene('welcome');
  }, [activeProfile]);

  const handleExitApp = useCallback(async () => {
    audioEngine.stopIncomingCallRingtone();
    audioEngine.playBack();
    setPowerMenuOpen(false);
    setSettingsOpen(false);
    if (activeProfile?.isCloudAccount) {
      markProfileOfflineKeepalive(activeProfile.id);
      await Promise.all([
        updateCloudProfile(activeProfile.id, {
          status: 'offline',
          current_game: null,
        }).catch(() => undefined),
        teardownAetherPresence().catch(() => undefined),
      ]);
    } else {
      await teardownAetherPresence().catch(() => undefined);
    }
    await voiceEngine.leaveRoom({ silent: true }).catch(() => undefined);
    audioEngine.setEnabled(false);
    if (window.electronAPI?.quitApp) {
      await window.electronAPI.quitApp();
      return;
    }
    pushNotification(
      tr('Exit Ready', 'Prêt à quitter'),
      tr(
        'Presence set offline. Close the browser tab or run Electron desktop build to quit.',
        'Statut défini hors ligne. Fermez l’onglet du navigateur ou utilisez l’application bureau Electron pour quitter.',
      ),
      'trophy',
    );
  }, [activeProfile, pushNotification, tr]);

  const handleOpenSettingsAtTab = useCallback((nextTab: SettingsTab) => {
    setProfileOpen(false);
    setViewedFriendProfile(null);
    setFriendsOpen(false);
    setAddGameOpen(false);
    setSettingsInitialTab(nextTab);
    setSettingsOpen(true);
  }, []);

  useEffect(() => {
    if (!booted || isStandaloneOverlay) return;
    if (window.electronAPI?.checkForSystemUpdate && updaterState?.isPackaged) {
      return;
    }
    const timer = window.setTimeout(() => {
      if (window.electronAPI?.checkForSystemUpdate) {
        window.electronAPI
          .checkForSystemUpdate()
          .then((next) => setUpdaterState(next))
          .catch(() => undefined);
      } else {
        checkGitHubLatestRelease(APP_VERSION, false)
          .then((next) => setUpdaterState(next))
          .catch(() => undefined);
      }
    }, 3500);
    return () => window.clearTimeout(timer);
  }, [booted, isStandaloneOverlay, updaterState?.isPackaged]);

  useEffect(() => {
    if (isStandaloneOverlay || !updaterState) return;
    const availableVersion = shouldNotifyAvailableUpdate(
      updaterState,
      notifiedUpdateVersionRef.current,
    );
    if (availableVersion) {
      notifiedUpdateVersionRef.current = availableVersion;
      const displayLatest = formatDisplayVersion(availableVersion);
      const displayCurrent = formatDisplayVersion(
        updaterState.currentVersion || APP_VERSION,
      );
      pushNotificationRef.current(
        'New Version Available',
        `AetherPlay ${displayLatest} is now available (current: ${displayCurrent}).`,
        'download',
        {
          label: 'View Update',
          onClick: () => handleOpenSettingsAtTab('system'),
        },
      );
    }

    if (updaterState.status === 'downloaded' && updaterState.latestVersion) {
      const downloadedCanonical =
        extractVersionComponents(updaterState.latestVersion).canonical ||
        updaterState.latestVersion;
      if (downloadedCanonical !== notifiedDownloadedVersionRef.current) {
        notifiedDownloadedVersionRef.current = downloadedCanonical;
        pushNotificationRef.current(
          'Update Ready to Install',
          `AetherPlay ${formatDisplayVersion(downloadedCanonical)} has finished downloading.`,
          'download',
          window.electronAPI?.restartAndInstallUpdate
            ? {
                label: 'Restart & Install',
                onClick: () => {
                  void handleRestartAndInstall();
                },
              }
            : {
                label: 'View Update',
                onClick: () => handleOpenSettingsAtTab('system'),
              },
        );
      }
    }
  }, [
    handleOpenSettingsAtTab,
    handleRestartAndInstall,
    isStandaloneOverlay,
    updaterState,
  ]);

  const handleSyncSteamProfile = useCallback(
    async (override?: { apiKey?: string; steamId?: string }) => {
      if (syncingSteamRef.current) return null;
      if (!window.electronAPI) {
        throw new Error(
          'Steam Web API syncing requires the Windows 11 Electron desktop app.',
        );
      }

      syncingSteamRef.current = true;
      setSyncingSteam(true);
      try {
        const secrets = await getEncryptedSecrets().catch(
          () => ({} as Record<string, string>),
        );
        const apiKey = String(
          override?.apiKey ?? secrets.steamWebApiKey ?? '',
        ).trim();
        const steamId = String(
          override?.steamId || settings.steamId64 || activeProfile?.steamId64 || '',
        ).trim();

        const synced = await window.electronAPI.syncSteamProfile({ apiKey, steamId });
        setSteamSync(synced);

        if (activeProfile?.isCloudAccount) {
          updateCloudProfile(activeProfile.id, {
            steam_id64: steamId,
            steam_persona: synced.personaName || '',
            steam_trophy_bronze: synced.trophyTotals.bronze,
            steam_trophy_silver: synced.trophyTotals.silver,
            steam_trophy_gold: synced.trophyTotals.gold,
            steam_trophy_platinum: synced.trophyTotals.platinum,
            steam_unlocked_count: synced.trophyTotals.unlockedCount,
            steam_total_count: synced.trophyTotals.totalCount,
          }).catch(() => undefined);
        }

        if (synced.wishlist.length > 0) {
          setWishlist((prev) => {
            const merged = [
              ...prev.filter((w) => w.source !== 'steam'),
              ...synced.wishlist,
            ];
            persistUpdate({ wishlist: merged, steamSync: synced });
            return merged;
          });
        } else {
          persistUpdate({ steamSync: synced });
        }

        if (synced.isPrivate) {
          pushNotificationRef.current(
            'Steam Profile Privacy Notice',
            `Linked ${synced.personaName}, but Game Details are set to Private on Steam.`,
            'trophy',
          );
        } else {
          pushNotificationRef.current(
            `Steam Linked • ${synced.personaName}`,
            `${synced.ownedGames.length} games & ${synced.trophyTotals.unlockedCount} trophies synced.`,
            'trophy',
          );
        }

        return synced;
      } finally {
        syncingSteamRef.current = false;
        setSyncingSteam(false);
      }
    },
    [
      activeProfile?.id,
      activeProfile?.isCloudAccount,
      activeProfile?.steamId64,
      persistUpdate,
      settings.steamId64,
    ],
  );

  const handleConnectSteamGuided = useCallback(
    async (preferredSteamId?: string) => {
      if (!window.electronAPI) {
        handleOpenSettingsAtTab('integrations');
        return {
          connected: false,
          cancelled: false,
          steamId64: '',
          personaName: null,
          detectedSource: null as 'registry' | 'loginusers' | null,
        };
      }

      setConnectingSteam(true);
      try {
        const detected = await window.electronAPI
          .autoDetectSteamId()
          .catch(() => ({ steamId64: null, personaName: null, source: null }));
        const candidateId =
          detected.steamId64 ||
          (preferredSteamId && /^\d{17}$/.test(preferredSteamId.trim())
            ? preferredSteamId.trim()
            : '') ||
          settings.steamId64 ||
          activeProfile?.steamId64 ||
          '';

        if (candidateId && candidateId !== settings.steamId64) {
          handleUpdateSettings({ steamId64: candidateId });
        }

        const res = await window.electronAPI.connectSteamGuided({
          steamId: candidateId || undefined,
        });

        const finalSteamId = res.steamId64 || candidateId;
        if (finalSteamId) {
          handleUpdateSettings({
            steamId64: finalSteamId,
            hasSteamWebKey: res.connected ? true : settings.hasSteamWebKey,
          });
          if (activeProfile && activeProfile.steamId64 !== finalSteamId) {
            handleUpdateProfile({ ...activeProfile, steamId64: finalSteamId });
          }
        } else if (res.connected) {
          handleUpdateSettings({ hasSteamWebKey: true });
        }

        if (res.connected && finalSteamId) {
          await handleSyncSteamProfile({ steamId: finalSteamId }).catch((err) => {
            pushNotification(
              tr('Steam Sync Warning', 'Avertissement synchro Steam'),
              err instanceof Error
                ? err.message
                : tr('Unable to sync Steam trophies yet.', 'Impossible de synchroniser les trophées Steam pour le moment.'),
              'trophy',
            );
          });
        } else if (res.connected && !finalSteamId) {
          pushNotification(
            tr('Steam Key Captured', 'Clé Steam enregistrée'),
            tr(
              'API key saved! Enter your 17-digit SteamID64 in Settings → API Vault to sync.',
              'Clé API enregistrée ! Saisissez votre SteamID64 à 17 chiffres dans Paramètres → Coffre API pour synchroniser.',
            ),
            'trophy',
          );
        }

        return res;
      } finally {
        setConnectingSteam(false);
      }
    },
    [
      activeProfile,
      handleOpenSettingsAtTab,
      handleSyncSteamProfile,
      handleUpdateProfile,
      handleUpdateSettings,
      pushNotification,
      settings.hasSteamWebKey,
      settings.steamId64,
      tr,
    ],
  );

  const anyModalOpen =
    settingsOpen ||
    profileOpen ||
    friendsOpen ||
    addGameOpen ||
    newsOpen ||
    gameOptionsOpen ||
    guideOpen ||
    powerMenuOpen ||
    overlayOpen;

  const handleCloseTopModal = useCallback(() => {
    if (powerMenuOpen) setPowerMenuOpen(false);
    else if (gameOptionsOpen) setGameOptionsOpen(false);
    else if (profileOpen) {
      setProfileOpen(false);
      setViewedFriendProfile(null);
    } else if (addGameOpen) setAddGameOpen(false);
    else if (newsOpen) setNewsOpen(false);
    else if (guideOpen) setGuideOpen(false);
    else if (overlayOpen) setOverlayOpen(false);
    else if (friendsOpen) setFriendsOpen(false);
    else if (settingsOpen) setSettingsOpen(false);
  }, [
    addGameOpen,
    friendsOpen,
    gameOptionsOpen,
    guideOpen,
    newsOpen,
    overlayOpen,
    powerMenuOpen,
    profileOpen,
    settingsOpen,
  ]);

  useGlobalControllerShortcuts(
    {
      onX: () => {
        audioEngine.playConfirm();
        setPowerMenuOpen(false);
        setGameOptionsOpen(false);
        setNewsOpen(false);
        void handleAddGameExe();
      },
      onY: () => {
        audioEngine.playConfirm();
        setSettingsOpen(false);
        setFriendsOpen(false);
        setProfileOpen(false);
        setViewedFriendProfile(null);
        setGameOptionsOpen(false);
        setNewsOpen(false);
        setGuideOpen(false);
        setPowerMenuOpen(false);
        setOverlayOpen(false);
        setAddGameOpen((prev) => !prev);
      },
      onSelect: () => {
        audioEngine.playConfirm();
        setSettingsOpen(false);
        setProfileOpen(false);
        setViewedFriendProfile(null);
        setAddGameOpen(false);
        setNewsOpen(false);
        setGameOptionsOpen(false);
        setGuideOpen(false);
        setPowerMenuOpen(false);
        setOverlayOpen(false);
        setFriendsInitialTab(null);
        setFriendsOpen((prev) => !prev);
      },
      onStart: () => {
        audioEngine.playConfirm();
        setProfileOpen(false);
        setViewedFriendProfile(null);
        setFriendsOpen(false);
        setAddGameOpen(false);
        setNewsOpen(false);
        setGameOptionsOpen(false);
        setGuideOpen(false);
        setPowerMenuOpen(false);
        setOverlayOpen(false);
        setSettingsInitialTab('general');
        setSettingsOpen((prev) => !prev);
      },
      onGuide: handleToggleOverlay,
    },
    booted && Boolean(activeProfile) && !isStandaloneOverlay,
  );

  useControllerScopeActions(
    'modal',
    {
      onBack: () => setPowerMenuOpen(false),
    },
    powerMenuOpen,
  );

  useControllerScopeActions(
    'launcher',
    {
      onPrev: () => selectByIndex(selectedIndex - 1),
      onNext: () => selectByIndex(selectedIndex + 1),
      onLaunch: handleLaunchGame,
      onLb: () => selectByIndex(selectedIndex - 1),
      onRb: () => selectByIndex(selectedIndex + 1),
    },
    booted && Boolean(activeProfile) && !anyModalOpen && !isStandaloneOverlay,
  );

  useLauncherInput({
    disabled: !booted || !activeProfile || anyModalOpen || isStandaloneOverlay,
    onPrev: () => selectByIndex(selectedIndex - 1),
    onNext: () => selectByIndex(selectedIndex + 1),
    onLaunch: handleLaunchGame,
    onCloseTopModal: handleCloseTopModal,
    onToggleOverlay: handleToggleOverlay,
  });

  if (!booted) {
    return <div className="w-screen h-screen bg-[#06080D]" />;
  }

  if (isStandaloneOverlay) {
    return (
      <div className="w-screen h-screen bg-transparent select-none">
        <OverlayWindow
          isOpen={true}
          currentUser={activeProfile}
          activeGameTitle={activeGameTitle}
          settings={settings}
          unreadByFriend={unreadByFriend}
          onClearUnread={handleClearUnread}
          onActiveFriendChange={handleOverlayActiveFriendChange}
          onViewFriendProfile={handleViewFriendProfile}
          onStartVoiceCall={handleStartDirectVoiceCall}
          onJoinPartyVoice={handleJoinPartyVoice}
          incomingVoiceInvite={incomingVoiceInvite}
          onAcceptVoiceInvite={handleAcceptVoiceInvite}
          onDeclineVoiceInvite={handleDeclineVoiceInvite}
          onUpdateSettings={handleUpdateSettings}
          onClose={() => window.electronAPI?.closeOverlay()}
          onNotify={pushNotification}
        />
        {activeProfile && (
          <ProfilePage
            isOpen={profileOpen}
            profile={activeProfile}
            viewedUserId={viewedFriendProfile?.id ?? null}
            viewedProfileHint={viewedFriendProfile}
            settings={settings}
            steamSync={steamSync}
            syncingSteam={syncingSteam}
            connectingSteam={connectingSteam}
            games={sortedGames}
            wishlist={wishlist}
            gameRunning={true}
            onClose={() => {
              setProfileOpen(false);
              setViewedFriendProfile(null);
            }}
            onOpenSteamSettings={() => undefined}
            onSyncSteamProfile={handleSyncSteamProfile}
            onUpdateProfile={handleUpdateProfile}
            onTogglePinGame={handleTogglePinGame}
            onAddWishlistItem={() => undefined}
            onRemoveWishlistItem={() => undefined}
            onSyncSteamWishlist={() => undefined}
            onStartVoiceCall={handleStartDirectVoiceCall}
            onFriendRemoved={handleFriendRemoved}
            onNotify={pushNotification}
          />
        )}
        <NotificationHost
          notifications={notifications}
          onDismiss={(id) =>
            setNotifications((prev) => prev.filter((n) => n.id !== id))
          }
        />
      </div>
    );
  }

  if (!activeProfile) {
    return (
      <>
        <WelcomeScreen
          themeId={settings.themeId}
          savedAccounts={savedAccounts}
          welcomeAudioUrl={settings.welcomeAudioUrl}
          welcomeAudioName={settings.welcomeAudioName}
          introActive={introPhase === 'playing'}
          onChangeWelcomeAudio={(url, name) =>
            handleUpdateSettings({ welcomeAudioUrl: url, welcomeAudioName: name })
          }
          onSelectSavedAccount={async (prof) => {
            const secrets = await getEncryptedSecrets().catch(
              () => ({} as Record<string, string>),
            );
            const candidateTokens = [
              secrets[`supabaseRefreshToken:${prof.id}`],
              secrets.supabaseRefreshToken,
            ].filter(Boolean);
            const restored = await restoreCloudSession(candidateTokens, prof.id).catch(
              () => null,
            );
            if (!restored) return false;

            const nextProf: UserProfile = {
              ...restored.profile,
              email: restored.profile.email || prof.email,
            };
            if (restored.refreshToken) {
              await saveEncryptedSecret('supabaseRefreshToken', restored.refreshToken);
              await saveEncryptedSecret(
                `supabaseRefreshToken:${nextProf.id}`,
                restored.refreshToken,
              );
            }
            const nextSaved = upsertAccountList(savedAccounts, nextProf);
            setSavedAccounts(nextSaved);
            setActiveProfile(nextProf);
            persistUpdate({ savedAccounts: nextSaved, activeProfileId: nextProf.id });
            audioEngine.setMusicScene('dashboard');
            return true;
          }}
          onRemoveSavedAccount={(id) => {
            const next = savedAccounts.filter((p) => p.id !== id);
            setSavedAccounts(next);
            persistUpdate({ savedAccounts: next });
            saveEncryptedSecret(`supabaseRefreshToken:${id}`, '').catch(() => undefined);
          }}
          onAuthenticated={async (prof, refreshToken) => {
            if (refreshToken) {
              await saveEncryptedSecret('supabaseRefreshToken', refreshToken);
              await saveEncryptedSecret(
                `supabaseRefreshToken:${prof.id}`,
                refreshToken,
              );
            }
            const nextSaved = upsertAccountList(savedAccounts, prof);
            setSavedAccounts(nextSaved);
            setActiveProfile(prof);
            persistUpdate({ savedAccounts: nextSaved, activeProfileId: prof.id });
            audioEngine.setMusicScene('dashboard');
          }}
          onExitApp={handleExitApp}
        />

        {introPhase !== 'done' && (
          <StartupIntro
            themeId={settings.themeId}
            onRevealStart={() => setIntroPhase('dissolving')}
            onComplete={() => setIntroPhase('done')}
          />
        )}
      </>
    );
  }

  const theme = CONSOLE_THEMES[settings.themeId] || CONSOLE_THEMES['aether-white-gold'];
  const totalUnreadMessages = Object.values(unreadByFriend).reduce(
    (sum, count) => sum + count,
    0,
  );

  return (
    <div
      data-controller-scope="launcher"
      onPointerDown={() => audioEngine.unlockAndStart()}
      className="relative w-screen h-screen overflow-hidden bg-[#06080D] select-none"
    >
      <input
        ref={exeFallbackInputRef}
        type="file"
        accept=".exe"
        onChange={handleBrowserExePicked}
        className="hidden"
      />

      <ThemeBackdrop
        themeId={settings.themeId}
        backgroundMode={settings.backgroundMode}
        dynamicHeroUrl={
          settings.backgroundMode === 'dynamic-game' &&
          selectedGame?.heroUrl &&
          selectedGame.heroUrl !== selectedGame.coverUrl &&
          selectedGame.heroUrl !== selectedGame.cover &&
          selectedGame.heroUrl !== selectedGame.boxArt
            ? selectedGame.heroUrl
            : undefined
        }
        customImageUrl={settings.customBgImageUrl}
        customVideoUrl={settings.customBgVideoUrl}
        paused={gameRunning}
      />

      <main className="absolute inset-0 z-10">
        {sortedGames.length > 0 ? (
          <LauncherStage
            games={sortedGames}
            themeId={settings.themeId}
            selectedIndex={selectedIndex}
            navDirection={navDirection}
            gameRunning={gameRunning}
            onSelectIndex={selectByIndex}
            onLaunchSelected={handleLaunchGame}
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center px-6">
            <div
              className="max-w-md w-full p-8 rounded-3xl border border-white/15 backdrop-blur-2xl text-center space-y-5 shadow-2xl"
              style={{ backgroundColor: theme.glassTint }}
            >
              <div className="w-14 h-14 mx-auto rounded-2xl bg-white/10 flex items-center justify-center">
                <Plus className="w-7 h-7 text-white" />
              </div>
              <div className="space-y-1.5">
                <h2 className="font-display text-2xl font-semibold text-white">
                  {t('Your Showcase Is Ready')}
                </h2>
                <p className="text-xs text-slate-300 leading-relaxed">
                  {tr(
                    'Add any Windows .exe game directly to display its sleek 2D showcase card and fetch artwork automatically.',
                    'Ajoutez directement un jeu Windows (.exe) pour afficher sa carte 2D et récupérer automatiquement ses visuels.',
                  )}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  data-controller-default="true"
                  onClick={handleAddGameExe}
                  className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-white hover:bg-slate-100 text-xs font-semibold text-[#06080D] shadow-lg transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  <span>{t('Add Game (.exe)')}</span>
                </button>

                <button
                  type="button"
                  disabled={scanningGames}
                  onClick={handleScanInstalledGames}
                  className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-semibold text-white transition-colors"
                >
                  <ScanSearch className={`w-4 h-4 ${scanningGames ? 'animate-pulse' : ''}`} />
                  <span>{scanningGames ? t('Scanning...') : t('Scan Installed Games')}</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </main>

      <header
        data-controller-zone="header"
        className="relative z-20 flex items-center justify-between gap-4 px-[clamp(16px,2.8vw,48px)] pt-[clamp(14px,2.2vh,26px)]"
      >
        <div className="flex items-center gap-3 min-w-0">
          <span className="font-display text-[clamp(1.1rem,1.4vw,1.45rem)] font-semibold tracking-tight text-white whitespace-nowrap">
            AetherPlay
          </span>
          <span className="hidden sm:inline-block text-xs text-slate-400 tabular-nums">
            {sortedGames.length} {sortedGames.length === 1 ? t('Title') : t('Titles')}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setAddGameOpen(true)}
            title={t('Quick Search & Add Game')}
            aria-label={t('Quick Search Library')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0B101B]/80 hover:bg-white/15 border border-white/15 text-xs font-medium text-white whitespace-nowrap transition-colors"
          >
            <Search className="w-3.5 h-3.5 text-sky-300 shrink-0" />
            <span className="hidden xl:inline">{t('Search')}</span>
          </button>

          <button
            type="button"
            disabled={scanningGames}
            onClick={handleScanInstalledGames}
            title={t('Scan Steam & Epic Games installed on Windows')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0B101B]/80 hover:bg-white/15 disabled:opacity-45 border border-white/15 text-xs font-medium text-white whitespace-nowrap transition-colors"
          >
            <ScanSearch className={`w-3.5 h-3.5 text-emerald-300 shrink-0 ${scanningGames ? 'animate-pulse' : ''}`} />
            <span className="hidden lg:inline 2xl:hidden">
              {scanningGames ? t('Scanning...') : tr('Scan', 'Analyser')}
            </span>
            <span className="hidden 2xl:inline">
              {scanningGames ? t('Scanning...') : t('Scan Installed Games')}
            </span>
          </button>

          <button
            type="button"
            onClick={handleAddGameExe}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white hover:bg-slate-100 text-xs font-semibold text-[#06080D] shadow-md whitespace-nowrap transition-colors"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span>{t('Add Game')}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              audioEngine.playConfirm();
              setNewsOpen(true);
            }}
            title={t('Gaming News Hub')}
            aria-label={t('Open Gaming News Hub')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0B101B]/80 hover:bg-white/15 border border-white/15 text-xs font-medium text-white whitespace-nowrap transition-colors"
          >
            <Newspaper className="w-3.5 h-3.5 text-amber-300 shrink-0" />
            <span className="hidden md:inline">{t('News')}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setFriendsInitialTab(null);
              setFriendsOpen((s) => !s);
            }}
            className="relative inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0B101B]/80 hover:bg-white/15 border border-white/15 text-xs font-medium text-white whitespace-nowrap transition-colors"
          >
            <Users className="w-3.5 h-3.5 text-blue-300 shrink-0" />
            <span className="hidden md:inline">{t('Friends')}</span>
            {totalUnreadMessages > 0 && (
              <span className="min-w-4 h-4 px-1 rounded-full bg-sky-500 text-[10px] font-bold text-white flex items-center justify-center tabular-nums">
                {totalUnreadMessages > 99 ? '99+' : totalUnreadMessages}
              </span>
            )}
          </button>

          <SteamStatusBadge
            linked={Boolean(
              steamSync?.linked ||
                (settings.hasSteamWebKey &&
                  /^\d{17}$/.test(
                    (settings.steamId64 || activeProfile.steamId64 || '').trim(),
                  )),
            )}
            personaName={steamSync?.personaName}
            compact={true}
            syncing={syncingSteam}
            onClick={() => {
              if (
                steamSync?.linked ||
                (settings.hasSteamWebKey &&
                  /^\d{17}$/.test(
                    (settings.steamId64 || activeProfile.steamId64 || '').trim(),
                  ))
              ) {
                handleOpenOwnProfile('trophies');
              } else {
                handleOpenSettingsAtTab('account');
              }
            }}
          />

          <button
            type="button"
            onClick={() => handleOpenOwnProfile('overview')}
            className="relative overflow-hidden inline-flex items-center gap-2 pl-1.5 pr-3 py-1.5 rounded-xl bg-[#0B101B]/80 hover:bg-white/15 border border-white/15 text-xs font-medium text-white transition-colors"
          >
            <NameplateBackdrop
              nameplate={activeProfile.nameplate}
              accentColor={activeProfile.accentColor}
              paused={gameRunning}
              compact
            />
            <span className="relative z-10 inline-flex items-center gap-2">
              <ProfileEffectFrame
                effect={activeProfile.profileEffect}
                paused={gameRunning}
                showOrnaments={false}
                className="w-6 h-6"
              >
                <div className="w-6 h-6 rounded-full overflow-hidden flex items-center justify-center">
                  <AvatarMedia
                    src={activeProfile.avatarUrl}
                    isVideo={activeProfile.avatarIsVideo}
                    alt={activeProfile.username}
                    fallbackText={activeProfile.username}
                    accentColor={activeProfile.accentColor}
                    paused={gameRunning}
                    videoRef={headerAvatarVideoRef}
                    className="w-6 h-6 rounded-full object-cover"
                    fallbackClassName="w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-bold text-white"
                  />
                </div>
              </ProfileEffectFrame>
              <DisplayNameText
                username={activeProfile.username}
                fontId={activeProfile.displayNameFont}
                nameplate={activeProfile.nameplate}
                className="max-w-28 truncate"
              />
              <span className="hidden sm:inline font-mono text-slate-300">
                {activeProfile.tagCode}
              </span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => setGuideOpen(true)}
            title={t('Controller Tester & Guide')}
            aria-label={t('Controller Tester & Guide')}
            className="p-2 rounded-xl bg-[#0B101B]/80 hover:bg-white/15 border border-white/15 text-slate-200 transition-colors"
          >
            <Gamepad2
              className={`w-4 h-4 ${
                gamepadConnected ? 'text-emerald-400' : 'text-slate-300'
              }`}
            />
          </button>

          <button
            type="button"
            onClick={() => handleOpenSettingsAtTab('general')}
            aria-label={t('Open Settings')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0B101B]/80 hover:bg-white/15 border border-white/15 text-xs font-medium text-white transition-colors"
          >
            <Settings className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{t('Settings')}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              audioEngine.playSelect();
              setPowerMenuOpen(true);
            }}
            title={t('Power & Exit')}
            aria-label={t('Power & Exit')}
            className="p-2 rounded-xl bg-[#0B101B]/80 hover:bg-rose-500/25 border border-white/15 hover:border-rose-400/40 text-slate-200 hover:text-rose-100 transition-colors"
          >
            <Power className="w-4 h-4" />
          </button>
        </div>
      </header>

      {selectedGame && (
        <footer
          data-controller-zone="footer"
          className="pointer-events-none absolute inset-x-0 bottom-12 z-20 px-[clamp(16px,2.8vw,48px)] flex items-end justify-start"
        >
          <div key={selectedGame.id} className="pointer-events-auto max-w-[min(92vw,72rem)]">
            <div className="space-y-1.5">
              <div
                className={`${
                  navDirection >= 0 ? 'aether-switch-reveal-next' : 'aether-switch-reveal-prev'
                } flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-300 tabular-nums min-w-0`}
                style={{ animationDelay: '0ms' }}
              >
                <span className="shrink-0 px-2 py-0.5 rounded-md bg-white/10 border border-white/15 font-semibold uppercase text-[10px] tracking-wider text-white">
                  {selectedGame.source === 'steam'
                    ? 'Steam'
                    : selectedGame.source === 'epic'
                      ? 'Epic Games'
                      : selectedGame.source === 'ps3'
                        ? 'PS3 · RPCS3'
                        : selectedGame.source === 'ps2'
                          ? 'PS2 · PCSX2'
                          : 'PC'}
                </span>
                <span className="shrink-0 font-mono text-slate-200">
                  {selectedGame.playtimeHours.toFixed(1)} {t('hrs played')}
                </span>
                <span aria-hidden="true" className="shrink-0 text-slate-500">
                  ·
                </span>
                <span className="shrink-0 inline-flex items-center gap-1 font-mono text-amber-200">
                  <Trophy className="w-3.5 h-3.5 text-amber-300" />
                  <span>
                    {selectedGameTrophy
                      ? `${selectedGameTrophy.unlockedCount}/${selectedGameTrophy.totalCount} ${t('Trophies')}`
                      : t('0 Trophies')}
                  </span>
                </span>
                <span aria-hidden="true" className="shrink-0 text-slate-500">
                  ·
                </span>
                <span className="min-w-0 truncate max-w-md text-slate-400">
                  {selectedGame.directory}
                </span>
              </div>

              <h1
                className={`${
                  navDirection >= 0 ? 'aether-switch-reveal-next' : 'aether-switch-reveal-prev'
                } font-display text-[clamp(1.75rem,3.4vw,3.1rem)] font-semibold tracking-tight text-white [text-wrap:balance]`}
                style={{ animationDelay: '35ms' }}
              >
                {selectedGame.title}
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-4">
              <button
                type="button"
                onClick={handleLaunchGame}
                style={{ animationDelay: '70ms' }}
                className={`${
                  navDirection >= 0 ? 'aether-switch-reveal-next' : 'aether-switch-reveal-prev'
                } shrink-0 inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-white hover:bg-slate-100 text-xs md:text-sm font-semibold text-[#06080D] shadow-xl transition-transform active:scale-95`}
              >
                <Play className="w-4 h-4 fill-current" />
                <span>{t('Play')}</span>
                {gamepadConnected && (
                  <ControllerGlyph button="confirm" layout={layout} />
                )}
              </button>

              <div
                style={{ animationDelay: '105ms' }}
                className={`${
                  navDirection >= 0 ? 'aether-switch-reveal-next' : 'aether-switch-reveal-prev'
                } flex flex-wrap items-center gap-2.5`}
              >
                <button
                  type="button"
                  disabled={refreshingArt}
                  onClick={handleRefreshSelectedArtwork}
                  className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-[#0B101B]/80 hover:bg-white/15 disabled:opacity-45 border border-white/15 text-xs font-medium text-slate-100 transition-colors"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${refreshingArt ? 'animate-spin' : ''}`} />
                  <span>{refreshingArt ? t('Fetching...') : t('Refresh Artwork')}</span>
                </button>

                <button
                  type="button"
                  onClick={handleSetManualCover}
                  className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-[#0B101B]/80 hover:bg-white/15 border border-white/15 text-xs font-medium text-slate-100 transition-colors"
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  <span>{t('Set Cover')}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    audioEngine.playConfirm();
                    setGameOptionsOpen(true);
                  }}
                  className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-[#0B101B]/80 hover:bg-white/15 border border-white/15 text-xs font-medium text-slate-100 transition-colors"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>{t('Options')}</span>
                </button>

                <button
                  type="button"
                  onClick={handleRemoveSelectedGame}
                  aria-label={`${t('Remove')} ${selectedGame.title}`}
                  className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-[#0B101B]/80 hover:bg-rose-500/25 border border-white/15 text-xs font-medium text-slate-300 hover:text-rose-200 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{t('Remove')}</span>
                </button>
              </div>
            </div>
          </div>
        </footer>
      )}

      <ControllerPromptBar
        hasSelectedGame={Boolean(selectedGame)}
        gameRunning={gameRunning}
      />

      <SettingsSidebar
        isOpen={settingsOpen}
        initialTab={settingsInitialTab}
        profile={activeProfile}
        settings={settings}
        steamSync={steamSync}
        updaterState={updaterState}
        scanningGames={scanningGames}
        syncingSteam={syncingSteam}
        connectingSteam={connectingSteam}
        onCheckSystemUpdate={handleCheckSystemUpdate}
        onRestartAndInstall={handleRestartAndInstall}
        onScanInstalledGames={handleScanInstalledGames}
        onConnectSteam={handleConnectSteamGuided}
        onSyncSteamProfile={handleSyncSteamProfile}
        onClose={() => setSettingsOpen(false)}
        onUpdateSettings={handleUpdateSettings}
        onSwitchAccount={() => {
          audioEngine.stopIncomingCallRingtone();
          if (activeProfile?.isCloudAccount) {
            markProfileOfflineKeepalive(activeProfile.id);
            updateCloudProfile(activeProfile.id, {
              status: 'offline',
              current_game: null,
            }).catch(() => undefined);
          }
          teardownAetherPresence().catch(() => undefined);
          voiceEngine.leaveRoom({ silent: true }).catch(() => undefined);
          knownIncomingFriendshipIdsRef.current.clear();
          friendRequestsInitializedForRef.current = null;
          setSettingsOpen(false);
          setProfileOpen(false);
          setNewsOpen(false);
          setPowerMenuOpen(false);
          setViewedFriendProfile(null);
          setUnreadByFriend({});
          setInitialChatFriend(null);
          setFriendsInitialTab(null);
          setIncomingVoiceInvite(null);
          setActiveProfile(null);
          audioEngine.setMusicScene('welcome');
        }}
        onDeleteAccount={handleDeleteAccount}
        onExitApp={handleExitApp}
        onOpenControllerTester={() => {
          setSettingsOpen(false);
          setGuideOpen(true);
        }}
        emulatorStatuses={emulatorStatuses}
        emulatorProgress={emulatorProgress}
        onInstallEmulator={async (id) => {
          await handleInstallEmulator(id);
        }}
        onCancelEmulatorInstall={handleCancelEmulatorInstall}
        onUninstallEmulator={handleUninstallEmulator}
        onOpenEmulatorApp={handleOpenEmulatorApp}
        onOpenEmulatorFolder={handleOpenEmulatorFolder}
        onPickCustomEmulatorExe={handlePickCustomEmulatorExe}
        onAddConsoleGame={handleAddConsoleGame}
        onScanConsoleFolder={handleScanConsoleFolder}
        onAutoInstallAllEmulators={handleAutoInstallAllEmulators}
      />

      <FriendsSidebar
        isOpen={friendsOpen}
        currentUser={activeProfile}
        unreadByFriend={unreadByFriend}
        initialFriend={initialChatFriend}
        initialTab={friendsInitialTab}
        onClearUnread={handleClearUnread}
        onActiveFriendChange={handleLauncherActiveFriendChange}
        onViewFriendProfile={handleViewFriendProfile}
        onStartVoiceCall={handleStartDirectVoiceCall}
        onJoinPartyVoice={handleJoinPartyVoice}
        onClose={() => {
          setFriendsOpen(false);
          setInitialChatFriend(null);
          setFriendsInitialTab(null);
        }}
        onNotify={(title, body, kind) => pushNotification(title, body, kind)}
      />

      <AddGameModal
        isOpen={addGameOpen}
        scanningGames={scanningGames}
        games={sortedGames}
        emulatorStatuses={emulatorStatuses}
        onClose={() => setAddGameOpen(false)}
        onPickExe={handleAddGameExe}
        onScanInstalled={handleScanInstalledGames}
        onSelectLibraryGame={(gameId) => {
          setSelectedId(gameId);
          audioEngine.playNavigate();
        }}
        onAddConsoleGame={(id, pickFolder) => {
          void handleAddConsoleGame(id, pickFolder);
        }}
        onScanConsoleFolder={(id) => {
          void handleScanConsoleFolder(id);
        }}
        onOpenEmulatorsSettings={() => handleOpenSettingsAtTab('emulators')}
      />

      <GameOptionsModal
        isOpen={gameOptionsOpen}
        game={selectedGame}
        refreshingArt={refreshingArt}
        gameRunning={gameRunning}
        onClose={() => setGameOptionsOpen(false)}
        onPlay={handleLaunchGame}
        onRenameGame={(nextTitle) => {
          if (selectedGame) handleRenameGame(selectedGame.id, nextTitle);
        }}
        onChangeCover={handleSetManualCover}
        onChangeHero={handleSetManualHero}
        onRefreshArt={handleRefreshSelectedArtwork}
        onTogglePin={() => {
          if (selectedGame) handleTogglePinGame(selectedGame.id);
        }}
        onSaveSteamAppId={handleSaveSelectedGameSteamAppId}
        onOpenEmulatorApp={
          selectedGame?.source === 'ps3' || selectedGame?.source === 'ps2'
            ? () => {
                void handleOpenEmulatorApp(
                  selectedGame.source === 'ps3' ? 'rpcs3' : 'pcsx2',
                );
              }
            : undefined
        }
        onRemoveGame={handleRemoveSelectedGame}
      />

      <OverlayWindow
        isOpen={overlayOpen && gameRunning}
        currentUser={activeProfile}
        activeGameTitle={activeGameTitle}
        settings={settings}
        unreadByFriend={unreadByFriend}
        onClearUnread={handleClearUnread}
        onActiveFriendChange={handleOverlayActiveFriendChange}
        onViewFriendProfile={handleViewFriendProfile}
        onStartVoiceCall={handleStartDirectVoiceCall}
        onJoinPartyVoice={handleJoinPartyVoice}
        incomingVoiceInvite={incomingVoiceInvite}
        onAcceptVoiceInvite={handleAcceptVoiceInvite}
        onDeclineVoiceInvite={handleDeclineVoiceInvite}
        onUpdateSettings={handleUpdateSettings}
        onClose={() => setOverlayOpen(false)}
        onNotify={pushNotification}
      />

      <ProfilePage
        isOpen={profileOpen}
        profile={activeProfile}
        viewedUserId={viewedFriendProfile?.id ?? null}
        viewedProfileHint={viewedFriendProfile}
        initialTab={profileInitialTab}
        settings={settings}
        steamSync={steamSync}
        syncingSteam={syncingSteam}
        connectingSteam={connectingSteam}
        games={sortedGames}
        wishlist={wishlist}
        gameRunning={gameRunning}
        onClose={() => {
          setProfileOpen(false);
          setViewedFriendProfile(null);
        }}
        onOpenSteamSettings={() => handleOpenSettingsAtTab('account')}
        onConnectSteam={() => handleConnectSteamGuided()}
        onSyncSteamProfile={handleSyncSteamProfile}
        onUpdateProfile={handleUpdateProfile}
        onTogglePinGame={handleTogglePinGame}
        onAddWishlistItem={(item) => {
          const next = [item, ...wishlist];
          setWishlist(next);
          persistUpdate({ wishlist: next });
        }}
        onRemoveWishlistItem={(id) => {
          const next = wishlist.filter((w) => w.id !== id);
          setWishlist(next);
          persistUpdate({ wishlist: next });
        }}
        onSyncSteamWishlist={(items) => {
          const merged = [
            ...wishlist.filter((w) => w.source !== 'steam'),
            ...items,
          ];
          setWishlist(merged);
          persistUpdate({ wishlist: merged });
          pushNotification(
            tr('Steam Wishlist Synced', 'Liste de souhaits Steam synchronisée'),
            tr(`${items.length} items imported.`, `${items.length} éléments importés.`),
            'trophy',
          );
        }}
        onSendMessageToFriend={handleSendMessageToFriend}
        onStartVoiceCall={handleStartDirectVoiceCall}
        onFriendRemoved={handleFriendRemoved}
        onNotify={pushNotification}
      />

      <ControllerGuideModal
        isOpen={guideOpen}
        connected={gamepadConnected}
        gamepadName={gamepadName}
        layout={layout}
        onToggleLayout={toggleLayout}
        onClose={() => setGuideOpen(false)}
      />

      <NewsHubModal
        isOpen={newsOpen}
        themeId={settings.themeId}
        onClose={() => setNewsOpen(false)}
      />

      <VoicePartyBar
        currentUser={activeProfile}
        incomingInvite={incomingVoiceInvite}
        onAcceptInvite={handleAcceptVoiceInvite}
        onDeclineInvite={handleDeclineVoiceInvite}
        onToggleNoiseSuppression={(val) =>
          handleUpdateSettings({ voiceNoiseSuppression: val })
        }
      />

      {powerMenuOpen && (
        <div
          data-controller-scope="modal"
          data-scope-id="power-menu"
          data-controller-trap="strict"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-6 pb-16"
          role="dialog"
          aria-modal="true"
          aria-labelledby="power-menu-title"
          onClick={() => setPowerMenuOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-[#0A0E18]/95 border border-white/15 p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-500/15 border border-rose-400/35 flex items-center justify-center shrink-0">
                <Power className="w-5 h-5 text-rose-300" />
              </div>
              <div>
                <h2
                  id="power-menu-title"
                  className="font-display text-lg font-semibold text-white"
                >
                  {t('Power & Session')}
                </h2>
                <p className="text-xs text-slate-400">
                  {t('Switch active user or close AetherPlay cleanly')}
                </p>
              </div>
            </div>

            <div className="space-y-2 pt-1">
              <button
                type="button"
                data-focusable="true"
                data-controller-focusable="true"
                data-controller-default="true"
                onClick={() => void handleExitApp()}
                className="w-full flex items-center justify-between gap-2 px-4 py-3 rounded-xl bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/40 text-xs font-semibold text-rose-100 transition-colors"
              >
                <span>{t('Close AetherPlay (Exit to Windows)')}</span>
                <Power className="w-4 h-4" />
              </button>

              <button
                type="button"
                data-focusable="true"
                data-controller-focusable="true"
                onClick={() => {
                  audioEngine.stopIncomingCallRingtone();
                  audioEngine.playSelect();
                  if (activeProfile?.isCloudAccount) {
                    markProfileOfflineKeepalive(activeProfile.id);
                    updateCloudProfile(activeProfile.id, {
                      status: 'offline',
                      current_game: null,
                    }).catch(() => undefined);
                  }
                  teardownAetherPresence().catch(() => undefined);
                  voiceEngine.leaveRoom({ silent: true }).catch(() => undefined);
                  knownIncomingFriendshipIdsRef.current.clear();
                  friendRequestsInitializedForRef.current = null;
                  setPowerMenuOpen(false);
                  setSettingsOpen(false);
                  setProfileOpen(false);
                  setNewsOpen(false);
                  setViewedFriendProfile(null);
                  setUnreadByFriend({});
                  setInitialChatFriend(null);
                  setFriendsInitialTab(null);
                  setIncomingVoiceInvite(null);
                  setActiveProfile(null);
                  audioEngine.setMusicScene('welcome');
                }}
                className="w-full flex items-center justify-between gap-2 px-4 py-3 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-medium text-white transition-colors"
              >
                <span>{t('Switch Aether Account')}</span>
                <Users className="w-4 h-4 text-sky-300" />
              </button>

              <button
                type="button"
                data-focusable="true"
                data-controller-focusable="true"
                onClick={() => {
                  audioEngine.playBack();
                  setPowerMenuOpen(false);
                }}
                className="w-full py-2.5 rounded-xl bg-black/40 hover:bg-white/10 border border-white/10 text-xs text-slate-300 transition-colors"
              >
                {t('Cancel')}
              </button>
            </div>
          </div>
        </div>
      )}

      <NotificationHost
        notifications={notifications}
        onDismiss={(id) =>
          setNotifications((prev) => prev.filter((n) => n.id !== id))
        }
      />
    </div>
  );
}
