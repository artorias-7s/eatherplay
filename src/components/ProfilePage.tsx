import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Award,
  Camera,
  Heart,
  Image as ImageIcon,
  KeyRound,
  Pin,
  Plus,
  RefreshCw,
  Trash2,
  Trophy,
  X,
} from 'lucide-react';
import { useController, useControllerScopeActions } from '../context/ControllerContext';
import {
  ExeGame,
  LauncherSettings,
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
import { updateCloudProfile } from '../utils/supabaseClient';
import { ControllerGlyph } from './ControllerGlyph';
import { SteamStatusBadge } from './SteamStatusBadge';

interface ProfilePageProps {
  isOpen: boolean;
  profile: UserProfile;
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
  onNotify,
}) => {
  const [tab, setTab] = useState<'overview' | 'wishlist' | 'trophies'>('overview');
  const [editingBio, setEditingBio] = useState(profile.bio);
  const [editingDiscord, setEditingDiscord] = useState(profile.discordUsername);
  const [editingSteamId, setEditingSteamId] = useState(
    profile.steamId64 || settings.steamId64 || '',
  );
  const [wishlistInput, setWishlistInput] = useState('');
  const [trophyAppId, setTrophyAppId] = useState('');
  const [trophyReport, setTrophyReport] = useState<SteamTrophyReport | null>(null);
  const [selectedSyncedGame, setSelectedSyncedGame] =
    useState<SteamGameTrophySummary | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [localSyncing, setLocalSyncing] = useState(false);
  const [resolvedSteamReady, setResolvedSteamReady] = useState(false);
  const autoSyncedOnOpenRef = useRef(false);

  const { layout, pulseNav } = useController();
  const syncing = syncingSteam || localSyncing;

  const profileTabs = ['overview', 'wishlist', 'trophies'] as const;
  const cycleProfileTab = (dir: -1 | 1) => {
    const idx = profileTabs.indexOf(tab);
    const nextIdx = (idx + dir + profileTabs.length) % profileTabs.length;
    pulseNav();
    setTab(profileTabs[nextIdx]);
  };

  useControllerScopeActions(
    'modal',
    {
      onBack: onClose,
      onLb: () => cycleProfileTab(-1),
      onRb: () => cycleProfileTab(1),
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

  // Sync credential readiness & auto-load Steam data when Profile opens
  useEffect(() => {
    if (!isOpen) {
      autoSyncedOnOpenRef.current = false;
      return;
    }

    setEditingBio(profile.bio);
    setEditingDiscord(profile.discordUsername);
    setEditingSteamId(profile.steamId64 || settings.steamId64 || '');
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
    profile.bio,
    profile.discordUsername,
    profile.steamId64,
    resolveCredentials,
    runFullSteamSync,
    selectedSyncedGame,
    settings.steamId64,
    steamSync?.gameTrophies,
    steamSync?.linked,
    steamSync?.steamId64,
  ]);

  if (!isOpen) return null;

  const isSteamLinked = Boolean(
    steamSync?.linked || (resolvedSteamReady && settings.hasSteamWebKey),
  );
  const sortedGames = [...games].sort((a, b) => Number(b.pinned) - Number(a.pinned));

  const handlePickAvatar = async () => {
    const picked = await pickLocalMediaFile('avatar', profile.avatarUrl);
    if (!picked) return;
    const updated: UserProfile = {
      ...profile,
      avatarUrl: picked.mediaUrl,
      avatarIsVideo: picked.isVideo,
    };
    onUpdateProfile(updated);
    if (profile.isCloudAccount) {
      updateCloudProfile(profile.id, {
        avatar_url: picked.mediaUrl,
        avatar_is_video: picked.isVideo,
      }).catch(() => undefined);
    }
  };

  const handlePickBanner = async () => {
    const picked = await pickLocalMediaFile('image', profile.bannerUrl);
    if (!picked) return;
    const updated: UserProfile = { ...profile, bannerUrl: picked.mediaUrl };
    onUpdateProfile(updated);
    if (profile.isCloudAccount) {
      updateCloudProfile(profile.id, { banner_url: picked.mediaUrl }).catch(() => undefined);
    }
  };

  const handleSaveDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusError(null);
    setStatusNotice(null);

    const bioCheck = evaluateTextSafety(editingBio);
    if (!bioCheck.allowed) {
      setStatusError(bioCheck.reason || 'Bio blocked by safety policy.');
      return;
    }

    const cleanSteamId = editingSteamId.trim();
    const updated: UserProfile = {
      ...profile,
      bio: bioCheck.sanitizedText,
      discordUsername: editingDiscord.trim(),
      steamId64: cleanSteamId,
    };

    if (profile.isCloudAccount) {
      try {
        await updateCloudProfile(profile.id, {
          bio: updated.bio,
          discord_username: updated.discordUsername,
          steam_id64: updated.steamId64,
          accent_color: updated.accentColor,
        });
      } catch (err) {
        setStatusError(err instanceof Error ? err.message : 'Unable to save profile.');
        return;
      }
    }

    onUpdateProfile(updated);
    setStatusNotice('Profile customization saved.');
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
      data-controller-scope="modal"
      data-scope-id={`profile-${tab}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 md:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="profile-page-title"
    >
      <div className="w-full max-w-4xl max-h-[90vh] rounded-2xl bg-[#0B0F18]/95 border border-white/15 shadow-2xl overflow-hidden flex flex-col">
        {/* Custom Cover Banner Header */}
        <div className="relative h-40 bg-gradient-to-r from-[#0F172A] to-[#1E293B] overflow-hidden shrink-0">
          {profile.bannerUrl && (
            <img
              src={profile.bannerUrl}
              alt="Profile cover"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover opacity-70 pointer-events-none"
            />
          )}
          <div
            className="absolute inset-0 pointer-events-none"
            style={{
              background: `linear-gradient(180deg, transparent 10%, #0B0F18 100%), radial-gradient(circle at 18% 40%, ${profile.accentColor}40, transparent 60%)`,
            }}
          />

          <div className="absolute top-4 right-4 z-20 flex items-center gap-2">
            <button
              type="button"
              data-focusable="true"
              onClick={handlePickBanner}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-black/60 hover:bg-black/80 border border-white/15 text-xs text-white"
            >
              <ImageIcon className="w-3.5 h-3.5" />
              <span>Change Banner</span>
            </button>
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
              <button
                type="button"
                data-focusable="true"
                onClick={handlePickAvatar}
                title="Change static or animated avatar"
                className="relative w-20 h-20 rounded-2xl overflow-hidden border-2 border-white/25 bg-[#06080D] shrink-0 group"
              >
                {profile.avatarUrl ? (
                  profile.avatarIsVideo ? (
                    <video
                      src={profile.avatarUrl}
                      autoPlay={!gameRunning}
                      loop
                      muted
                      playsInline
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <img
                      src={profile.avatarUrl}
                      alt={profile.username}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  )
                ) : (
                  <div
                    className="w-full h-full flex items-center justify-center font-display text-2xl font-bold text-white"
                    style={{ backgroundColor: `${profile.accentColor}38` }}
                  >
                    {profile.username.slice(0, 1).toUpperCase()}
                  </div>
                )}
                <span className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                  <Camera className="w-5 h-5 text-white" />
                </span>
              </button>

              <div className="pb-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2
                    id="profile-page-title"
                    className="font-display text-2xl font-semibold text-white truncate"
                  >
                    {profile.username}
                  </h2>
                  <span className="font-mono text-sm text-slate-300">{profile.tagCode}</span>
                  <SteamStatusBadge
                    linked={isSteamLinked}
                    personaName={steamSync?.personaName}
                    syncing={syncing || connectingSteam}
                    onClick={async () => {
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
                    }}
                  />
                </div>
                <p className="text-xs text-slate-300 mt-1 truncate">
                  {profile.discordUsername
                    ? `Discord: ${profile.discordUsername} · `
                    : ''}
                  {games.length} {games.length === 1 ? 'Local Title' : 'Local Titles'}
                  {steamSync?.linked
                    ? ` · ${steamSync.ownedGames.length} Steam Games`
                    : ''}
                </p>
              </div>
            </div>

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
          </div>
        </div>

        {/* Sub-Tabs with L1 / R1 Bumper Navigation */}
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
                { id: 'wishlist', label: `Wishlist (${wishlist.length})` },
                {
                  id: 'trophies',
                  label: steamSync?.gameTrophies?.length
                    ? `Steam Trophies (${steamSync.trophyTotals.unlockedCount})`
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

        {/* Body */}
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
              <form onSubmit={handleSaveDetails} className="lg:col-span-5 space-y-4">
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
                    SteamID64 (For Wishlist & Trophies)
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

                <button
                  type="submit"
                  data-focusable="true"
                  className="w-full py-2.5 rounded-xl bg-white hover:bg-slate-100 text-xs font-semibold text-[#06080D]"
                >
                  Save Profile Customization
                </button>
              </form>

              <div className="lg:col-span-7 space-y-4">
                <div className="space-y-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Owned Games Showcase (Pin Favorites to Top)
                  </h3>
                  {sortedGames.length === 0 ? (
                    <p className="p-6 rounded-xl bg-[#06080D] border border-dashed border-white/10 text-xs text-slate-400 text-center">
                      No .exe games added yet. Click &quot;+ Add Game&quot; on the main
                      dashboard to populate your showcase.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {sortedGames.map((g) => (
                        <div
                          key={g.id}
                          className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#06080D] border border-white/10"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-white truncate">
                              {g.title}
                            </p>
                            <p className="text-[11px] text-slate-400 tabular-nums">
                              {g.playtimeHours.toFixed(1)} hrs played
                            </p>
                          </div>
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
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {steamSync?.linked && steamSync.ownedGames.length > 0 && (
                  <div className="space-y-2.5 pt-2">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-sky-300">
                        Synced Steam Account ({steamSync.ownedGames.length} Games)
                      </h3>
                      <span className="text-[11px] text-slate-400">
                        {steamSync.personaName}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {steamSync.ownedGames.slice(0, 6).map((sg) => (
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

              {wishlist.length === 0 ? (
                <div className="p-10 rounded-xl bg-[#06080D] border border-dashed border-white/10 text-center space-y-2">
                  <Heart className="w-7 h-7 mx-auto text-slate-500" />
                  <p className="text-xs text-slate-400">Your wishlist is currently empty.</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                  {wishlist.map((item) => (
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
                      <button
                        type="button"
                        onClick={() => onRemoveWishlistItem(item.id)}
                        aria-label={`Remove ${item.title}`}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'trophies' && (
            <div className="space-y-4">
              {/* Aggregate Steam Trophy Cabinet */}
              {steamSync?.linked && (
                <div className="p-4 rounded-xl bg-[#06080D] border border-sky-400/25 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-semibold text-white">
                      {steamSync.personaName}&apos;s Trophy Cabinet
                    </p>
                    <p className="text-xs text-slate-400">
                      {steamSync.trophyTotals.unlockedCount} of{' '}
                      {steamSync.trophyTotals.totalCount} achievements across top synced
                      games
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-xs tabular-nums font-medium">
                    <span className="text-amber-600">
                      Bronze: {steamSync.trophyTotals.bronze}
                    </span>
                    <span className="text-slate-300">
                      Silver: {steamSync.trophyTotals.silver}
                    </span>
                    <span className="text-amber-400">
                      Gold: {steamSync.trophyTotals.gold}
                    </span>
                    <span className="text-sky-300 font-semibold">
                      Platinum: {steamSync.trophyTotals.platinum}
                    </span>
                  </div>
                </div>
              )}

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

              {steamSync && steamSync.gameTrophies.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {steamSync.gameTrophies.map((gt) => {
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
                  Click &quot;Sync Steam Trophies &amp; Games&quot; above (with your Steam
                  Web API Key and 17-digit SteamID64 saved in Settings → API Vault) to load
                  real unlocked achievements mapped to Bronze, Silver, Gold, and Platinum
                  tiers.
                </p>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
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
    </div>
  );
};
