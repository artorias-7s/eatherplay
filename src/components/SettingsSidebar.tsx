import React, { useEffect, useState } from 'react';
import {
  BellOff,
  Check,
  Cpu,
  Download,
  KeyRound,
  Monitor,
  Music,
  Palette,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sliders,
  Trash2,
  Upload,
  Vibrate,
  Volume2,
  X,
} from 'lucide-react';
import { useController, useControllerScopeActions } from '../context/ControllerContext';
import {
  BackgroundMode,
  DisplayMode,
  LauncherSettings,
  OverlayPosition,
  SystemUpdaterState,
  UserProfile,
} from '../types/launcher';
import { audioEngine } from '../utils/audioEngine';
import {
  getEncryptedSecrets,
  isElectronRuntime,
  pickLocalMediaFile,
  saveEncryptedSecret,
} from '../utils/platformBridge';
import { CONSOLE_THEMES, THEME_LIST } from '../utils/themes';
import { AdminPanel } from './AdminPanel';
import { ControllerGlyph } from './ControllerGlyph';
import { SteamIconSvg } from './SteamStatusBadge';
import { SteamSyncData } from '../types/launcher';

export type SettingsTab =
  | 'appearance'
  | 'audio'
  | 'display'
  | 'overlay'
  | 'integrations'
  | 'system'
  | 'account'
  | 'admin';

interface SettingsSidebarProps {
  isOpen: boolean;
  initialTab?: SettingsTab;
  profile: UserProfile | null;
  settings: LauncherSettings;
  steamSync?: SteamSyncData | null;
  updaterState?: SystemUpdaterState | null;
  scanningGames?: boolean;
  syncingSteam?: boolean;
  connectingSteam?: boolean;
  onCheckSystemUpdate?: () => Promise<void>;
  onRestartAndInstall?: () => Promise<void>;
  onScanInstalledGames?: () => Promise<void>;
  onConnectSteam?: (preferredSteamId?: string) => Promise<{
    connected: boolean;
    cancelled: boolean;
    steamId64: string;
    personaName: string | null;
    detectedSource: 'registry' | 'loginusers' | null;
  }>;
  onSyncSteamProfile?: (override?: {
    apiKey?: string;
    steamId?: string;
  }) => Promise<SteamSyncData | null>;
  onClose: () => void;
  onUpdateSettings: (partial: Partial<LauncherSettings>) => void;
  onSwitchAccount: () => void;
  onDeleteAccount: () => Promise<void>;
}

const ACCENT_SWATCHES = [
  '#F5C451',
  '#3B82F6',
  '#60A5FA',
  '#F43F5E',
  '#A855F7',
  '#10B981',
];

export const SettingsSidebar: React.FC<SettingsSidebarProps> = ({
  isOpen,
  initialTab,
  profile,
  settings,
  steamSync,
  updaterState,
  scanningGames = false,
  syncingSteam = false,
  connectingSteam = false,
  onCheckSystemUpdate,
  onRestartAndInstall,
  onScanInstalledGames,
  onConnectSteam,
  onSyncSteamProfile,
  onClose,
  onUpdateSettings,
  onSwitchAccount,
  onDeleteAccount,
}) => {
  const [tab, setTab] = useState<SettingsTab>(initialTab || 'appearance');
  const [steamGridKey, setSteamGridKey] = useState('');
  const [steamWebKey, setSteamWebKey] = useState('');
  const [steamId64, setSteamId64] = useState(settings.steamId64);
  const [giphyKey, setGiphyKey] = useState('');
  const [tenorKey, setTenorKey] = useState('');
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [savedError, setSavedError] = useState<string | null>(null);
  const [vibrationStatus, setVibrationStatus] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const { layout, gamepadConnected, gamepadName, pulseNav, pulseTest } = useController();
  const isStaff = Boolean(profile?.isDev || profile?.isAdmin);

  const tabs: { id: SettingsTab; label: string; icon: React.ReactNode }[] = [
    { id: 'appearance', label: 'Themes & BG', icon: <Palette className="w-4 h-4" /> },
    { id: 'audio', label: 'Audio', icon: <Music className="w-4 h-4" /> },
    { id: 'display', label: 'Display', icon: <Monitor className="w-4 h-4" /> },
    { id: 'overlay', label: 'Overlay', icon: <Sliders className="w-4 h-4" /> },
    { id: 'integrations', label: 'API Vault', icon: <KeyRound className="w-4 h-4" /> },
    { id: 'system', label: 'System', icon: <Cpu className="w-4 h-4" /> },
    { id: 'account', label: 'Account', icon: <Trash2 className="w-4 h-4" /> },
    ...(isStaff
      ? [
          {
            id: 'admin' as const,
            label: 'Dev & Safety',
            icon: <ShieldCheck className="w-4 h-4" />,
          },
        ]
      : []),
  ];

  useEffect(() => {
    if (!isOpen) {
      setConfirmDelete(false);
      setDeletingAccount(false);
      setDeleteError(null);
      return;
    }
    if (initialTab) {
      setTab(initialTab);
    }
    setSteamId64(settings.steamId64);
    setSavedNotice(null);
    setSavedError(null);
    setConfirmDelete(false);
    setDeleteError(null);
    getEncryptedSecrets().then((s) => {
      setSteamGridKey(s.steamGridDbApiKey || '');
      setSteamWebKey(s.steamWebApiKey || '');
      setGiphyKey(s.giphyApiKey || '');
      setTenorKey(s.tenorApiKey || '');
    });
  }, [isOpen, initialTab, settings.steamId64]);

  const cycleSettingsTab = (dir: -1 | 1) => {
    if (confirmDelete) return;
    const idx = tabs.findIndex((t) => t.id === tab);
    const nextIdx = (idx + dir + tabs.length) % tabs.length;
    audioEngine.playNavigate();
    pulseNav();
    setTab(tabs[nextIdx].id);
  };

  useControllerScopeActions(
    'modal',
    {
      onBack: () => {
        if (confirmDelete) {
          if (!deletingAccount) {
            setConfirmDelete(false);
            setDeleteError(null);
          }
          return;
        }
        onClose();
      },
      onStart: () => {
        if (!confirmDelete) onClose();
      },
      onLb: () => cycleSettingsTab(-1),
      onRb: () => cycleSettingsTab(1),
    },
    isOpen,
  );

  if (!isOpen) return null;

  const handlePickCustomBg = async (kind: 'image' | 'video') => {
    const prev =
      kind === 'image' ? settings.customBgImageUrl : settings.customBgVideoUrl;
    const picked = await pickLocalMediaFile(kind, prev);
    if (!picked) return;
    if (kind === 'image') {
      onUpdateSettings({
        backgroundMode: 'custom-image',
        customBgImageUrl: picked.mediaUrl,
      });
    } else {
      onUpdateSettings({
        backgroundMode: 'custom-video',
        customBgVideoUrl: picked.mediaUrl,
      });
    }
  };

  const handlePickCustomMusic = async () => {
    const picked = await pickLocalMediaFile(
      'audio',
      settings.customAudioUrl || settings.customBgmUrl,
    );
    if (!picked) return;
    onUpdateSettings({
      customAudioUrl: picked.mediaUrl,
      customBgmUrl: picked.mediaUrl,
      customAudioName: picked.fileName,
    });
    audioEngine.setCustomAudio(picked.mediaUrl, true);
  };

  const handlePickWelcomeMusic = async () => {
    const picked = await pickLocalMediaFile('audio', settings.welcomeAudioUrl);
    if (!picked) return;
    onUpdateSettings({
      welcomeAudioUrl: picked.mediaUrl,
      welcomeAudioName: picked.fileName,
    });
    audioEngine.setWelcomeCustomAudio(picked.mediaUrl, true);
  };

  const handleSaveApiKeys = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavedNotice(null);
    setSavedError(null);

    const cleanGridKey = steamGridKey.trim();
    const cleanWebKey = steamWebKey.trim();
    const cleanSteamId = steamId64.trim();
    const cleanGiphyKey = giphyKey.trim();
    const cleanTenorKey = tenorKey.trim();

    await saveEncryptedSecret('steamGridDbApiKey', cleanGridKey);
    await saveEncryptedSecret('steamWebApiKey', cleanWebKey);
    await saveEncryptedSecret('giphyApiKey', cleanGiphyKey);
    await saveEncryptedSecret('tenorApiKey', cleanTenorKey);
    onUpdateSettings({
      steamId64: cleanSteamId,
      hasSteamGridKey: Boolean(cleanGridKey),
      hasSteamWebKey: Boolean(cleanWebKey),
      hasGiphyKey: Boolean(cleanGiphyKey),
      hasTenorKey: Boolean(cleanTenorKey),
    });

    if (cleanWebKey && /^\d{17}$/.test(cleanSteamId) && onSyncSteamProfile) {
      try {
        const synced = await onSyncSteamProfile({
          apiKey: cleanWebKey,
          steamId: cleanSteamId,
        });
        if (synced?.linked) {
          setSavedNotice(
            `Keys saved & Steam Linked as ${synced.personaName} (${synced.ownedGames.length} games).`,
          );
          return;
        }
      } catch (err) {
        setSavedError(
          err instanceof Error
            ? err.message
            : 'Keys saved, but Steam verification failed.',
        );
        return;
      }
    }

    setSavedNotice(
      isElectronRuntime()
        ? 'Encrypted via Windows DPAPI safeStorage.'
        : 'Saved for current browser session.',
    );
  };

  const activeTheme = CONSOLE_THEMES[settings.themeId] || CONSOLE_THEMES['ps5-white-gold'];

  return (
    <div
      data-controller-scope="modal"
      data-scope-id={confirmDelete ? 'settings-delete-confirm' : `settings-${tab}`}
      className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-drawer-title"
    >
      <div className="w-full max-w-3xl h-full bg-[#0A0E18]/95 border-l border-white/15 shadow-2xl flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/10">
          <div>
            <h2
              id="settings-drawer-title"
              className="font-display text-xl font-semibold text-white"
            >
              Console Settings
            </h2>
            <p className="text-xs text-slate-400">
              Themes, soothing audio, display scaling, overlay & encrypted vault
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Settings"
            className="p-2 rounded-xl bg-white/5 hover:bg-white/15 text-slate-300 hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation Tabs with L1 / R1 Bumper Badges */}
        <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-white/10 bg-[#070A12]">
          <button
            type="button"
            onClick={() => cycleSettingsTab(-1)}
            aria-label="Previous Settings Tab"
            className="shrink-0 p-1.5 rounded-lg bg-white/5 hover:bg-white/15 border border-white/10 transition-colors"
            title="Previous Tab (L1 / LB)"
          >
            <ControllerGlyph button="lb" layout={layout} />
          </button>

          <div className="flex flex-wrap items-center justify-center gap-1.5 flex-1">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                data-controller-default={t.id === tab ? 'true' : undefined}
                onClick={() => {
                  audioEngine.playNavigate();
                  setTab(t.id);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium transition-colors ${
                  tab === t.id
                    ? 'bg-white text-[#06080D] font-semibold'
                    : 'text-slate-300 hover:text-white hover:bg-white/10'
                }`}
              >
                {t.icon}
                <span>{t.label}</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => cycleSettingsTab(1)}
            aria-label="Next Settings Tab"
            className="shrink-0 p-1.5 rounded-lg bg-white/5 hover:bg-white/15 border border-white/10 transition-colors"
            title="Next Tab (R1 / RB)"
          >
            <ControllerGlyph button="rb" layout={layout} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto launcher-scroll p-6 space-y-6">
          {tab === 'appearance' && (
            <div className="space-y-6">
              <div className="space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  6 Curated PS4 & PS5 Console Themes
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {THEME_LIST.map((t) => {
                    const active = settings.themeId === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          audioEngine.playSelect();
                          onUpdateSettings({ themeId: t.id });
                        }}
                        className={`p-3.5 rounded-2xl border text-left transition-all ${
                          active
                            ? 'border-white/60 bg-white/10'
                            : 'border-white/10 bg-black/35 hover:border-white/25'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-2">
                          <span className="text-xs font-semibold text-white">
                            {t.name}
                          </span>
                          {active && <Check className="w-4 h-4 text-emerald-400" />}
                        </div>
                        <div className="flex items-center gap-2">
                          <span
                            className="h-3 flex-1 rounded-full border border-white/15"
                            style={{
                              background: `linear-gradient(90deg, ${t.bgBaseHex}, ${t.secondaryHex}, ${t.accentHex})`,
                            }}
                          />
                          <span className="text-[10px] uppercase text-slate-400">
                            {t.generation} Case
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Background Mode
                </h3>
                <div className="grid grid-cols-2 gap-2.5">
                  {(
                    [
                      { id: 'theme', label: 'Theme Waves & Particles' },
                      { id: 'dynamic-game', label: 'Dynamic Game Key Art' },
                      { id: 'custom-image', label: 'Custom Wallpaper Image' },
                      { id: 'custom-video', label: 'Custom Video (.mp4 / .webm)' },
                    ] as { id: BackgroundMode; label: string }[]
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => onUpdateSettings({ backgroundMode: m.id })}
                      className={`p-3 rounded-xl border text-xs font-medium text-left transition-colors ${
                        settings.backgroundMode === m.id
                          ? 'bg-white/15 border-white/40 text-white'
                          : 'bg-black/35 border-white/10 text-slate-300 hover:border-white/25'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => handlePickCustomBg('image')}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs text-white"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Upload Background Image</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handlePickCustomBg('video')}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs text-white"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Upload Background Video</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {tab === 'audio' && (
            <div className="space-y-5">
              <div className="p-4 rounded-2xl bg-black/35 border border-white/10 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-semibold text-white">
                      Soothing Console Audio
                    </p>
                    <p className="text-xs text-slate-400">
                      Warm reverb pads capped below 2.2 kHz ({activeTheme.name});
                      auto-fades while playing games
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateSettings({ soundEnabled: !settings.soundEnabled })
                    }
                    className={`px-4 py-2 rounded-xl text-xs font-semibold ${
                      settings.soundEnabled
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/35'
                        : 'bg-white/10 text-slate-300'
                    }`}
                  >
                    {settings.soundEnabled ? 'Audio On' : 'Muted'}
                  </button>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs text-slate-300">
                    <span className="inline-flex items-center gap-1.5">
                      <Volume2 className="w-4 h-4" />
                      <span>Master Volume</span>
                    </span>
                    <span className="font-mono tabular-nums">
                      {Math.round(settings.masterVolume * 100)}%
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateSettings({
                          masterVolume: Math.max(0, Number((settings.masterVolume - 0.1).toFixed(2))),
                        })
                      }
                      className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs text-white"
                    >
                      -10%
                    </button>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={Math.round(settings.masterVolume * 100)}
                      onChange={(e) =>
                        onUpdateSettings({ masterVolume: Number(e.target.value) / 100 })
                      }
                      aria-label="Master Volume"
                      className="flex-1 accent-blue-400"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateSettings({
                          masterVolume: Math.min(1, Number((settings.masterVolume + 0.1).toFixed(2))),
                        })
                      }
                      className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs text-white"
                    >
                      +10%
                    </button>
                  </div>
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-black/35 border border-white/10 space-y-3">
                <p className="text-sm font-semibold text-white">
                  Dashboard Background Track (.mp3, .wav, .ogg)
                </p>
                <p className="text-xs text-slate-400">
                  {settings.customAudioName
                    ? `Active Dashboard Track: ${settings.customAudioName}`
                    : 'Using built-in procedural PS4/PS5 warm ambient chords.'}
                </p>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={handlePickCustomMusic}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white hover:bg-slate-100 text-xs font-semibold text-[#06080D]"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Choose Dashboard Track</span>
                  </button>
                  {(settings.customAudioUrl || settings.customBgmUrl) && (
                    <button
                      type="button"
                      onClick={() => {
                        onUpdateSettings({
                          customAudioUrl: '',
                          customBgmUrl: '',
                          customAudioName: '',
                        });
                        audioEngine.setCustomAudio('', true);
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs text-slate-200"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Reset to Built-In PS5 Synth</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-black/35 border border-white/10 space-y-3">
                <p className="text-sm font-semibold text-white">
                  Welcome &amp; Account Screen Music (.mp3, .wav, .ogg)
                </p>
                <p className="text-xs text-slate-400">
                  {settings.welcomeAudioName
                    ? `Active Login Track: ${settings.welcomeAudioName}`
                    : 'Using built-in Welcome & Account Selection ambient pads.'}
                </p>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={handlePickWelcomeMusic}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white hover:bg-slate-100 text-xs font-semibold text-[#06080D]"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Choose Login Track</span>
                  </button>
                  {settings.welcomeAudioUrl && (
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateSettings({ welcomeAudioUrl: '', welcomeAudioName: '' })
                      }
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs text-slate-200"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Use Built-In Login Audio</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {tab === 'display' && (
            <div className="space-y-4">
              <div className="space-y-2">
                <span className="block text-xs text-slate-300">Display Mode</span>
                <div className="grid grid-cols-3 gap-2.5">
                  {(
                    [
                      { id: 'borderless', label: 'Borderless' },
                      { id: 'fullscreen', label: 'Fullscreen' },
                      { id: 'windowed', label: 'Windowed' },
                    ] as { id: DisplayMode; label: string }[]
                  ).map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => {
                        const nextDisplay = { ...settings.display, displayMode: d.id };
                        onUpdateSettings({ display: nextDisplay });
                        window.electronAPI?.applyDisplaySettings(nextDisplay);
                      }}
                      className={`py-2.5 rounded-xl border text-xs font-medium ${
                        settings.display.displayMode === d.id
                          ? 'bg-white/15 border-white/40 text-white'
                          : 'bg-black/35 border-white/10 text-slate-300'
                      }`}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="disp-res" className="block text-xs text-slate-300">
                  Target Windowed Resolution
                </label>
                <select
                  id="disp-res"
                  value={settings.display.resolution}
                  onChange={(e) => {
                    const nextDisplay = {
                      ...settings.display,
                      resolution: e.target.value as LauncherSettings['display']['resolution'],
                    };
                    onUpdateSettings({ display: nextDisplay });
                    window.electronAPI?.applyDisplaySettings(nextDisplay);
                  }}
                  className="w-full bg-[#06080D] border border-white/15 rounded-xl px-4 py-2.5 text-xs text-white"
                >
                  <option value="1280x720">1280 × 720 (720p HD)</option>
                  <option value="1920x1080">1920 × 1080 (1080p Full HD)</option>
                  <option value="2560x1440">2560 × 1440 (1440p QHD)</option>
                  <option value="3840x2160">3840 × 2160 (4K UHD)</option>
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSettings({
                      display: { ...settings.display, vsync: !settings.display.vsync },
                    })
                  }
                  className="p-3.5 rounded-xl bg-black/35 border border-white/10 flex items-center justify-between text-xs text-white"
                >
                  <span>V-Sync</span>
                  <span className="font-mono text-blue-300">
                    {settings.display.vsync ? 'ON' : 'OFF'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    onUpdateSettings({
                      display: {
                        ...settings.display,
                        hardwareAcceleration: !settings.display.hardwareAcceleration,
                      },
                    })
                  }
                  className="p-3.5 rounded-xl bg-black/35 border border-white/10 flex items-center justify-between text-xs text-white"
                >
                  <span>Hardware Accel (Restart)</span>
                  <span className="font-mono text-blue-300">
                    {settings.display.hardwareAcceleration ? 'ON' : 'OFF'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    onUpdateSettings({ hapticsEnabled: !settings.hapticsEnabled })
                  }
                  className="p-3.5 rounded-xl bg-black/35 border border-white/10 flex items-center justify-between text-xs text-white"
                >
                  <span>Controller Haptics</span>
                  <span className="font-mono text-blue-300">
                    {settings.hapticsEnabled ? 'ON' : 'OFF'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    onUpdateSettings({ doNotDisturb: !settings.doNotDisturb })
                  }
                  className="p-3.5 rounded-xl bg-black/35 border border-white/10 flex items-center justify-between text-xs text-white"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <BellOff className="w-3.5 h-3.5" />
                    <span>Do Not Disturb</span>
                  </span>
                  <span className="font-mono text-blue-300">
                    {settings.doNotDisturb ? 'ON' : 'OFF'}
                  </span>
                </button>
              </div>

              {/* XInput Vibration Tester */}
              <div className="p-4 rounded-2xl bg-black/35 border border-white/10 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-white">
                      Controller Vibration & Library Scan
                    </p>
                    <p className="text-xs text-slate-400">
                      {gamepadConnected
                        ? `Active: ${gamepadName || 'XInput / Gamepad'}`
                        : 'Press any button on your controller to wake XInput polling'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        await window.electronAPI?.focusWindow?.();
                        if (!settings.hapticsEnabled) {
                          setVibrationStatus('Enable Controller Haptics above first.');
                          return;
                        }
                        const fired = pulseTest();
                        setVibrationStatus(
                          fired
                            ? 'Dual-rumble vibration pulse sent!'
                            : 'No vibration-capable controller detected. Press a controller button first.',
                        );
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white hover:bg-slate-100 text-xs font-semibold text-[#06080D]"
                    >
                      <Vibrate className="w-3.5 h-3.5" />
                      <span>Test Controller Vibration</span>
                    </button>

                    {onScanInstalledGames && (
                      <button
                        type="button"
                        disabled={scanningGames}
                        onClick={() => onScanInstalledGames()}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 disabled:opacity-45 text-xs font-medium text-white"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${scanningGames ? 'animate-spin' : ''}`}
                        />
                        <span>
                          {scanningGames ? 'Scanning...' : 'Scan Steam & Epic Games'}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
                {vibrationStatus && (
                  <p className="text-xs text-blue-300">{vibrationStatus}</p>
                )}
              </div>
            </div>
          )}

          {tab === 'overlay' && (
            <div className="space-y-5">
              <div className="space-y-2">
                <span className="block text-xs text-slate-300">Overlay Dock Position</span>
                <div className="grid grid-cols-3 gap-2.5">
                  {(['bottom', 'top', 'side'] as OverlayPosition[]).map((pos) => (
                    <button
                      key={pos}
                      type="button"
                      onClick={() =>
                        onUpdateSettings({
                          overlay: { ...settings.overlay, position: pos },
                        })
                      }
                      className={`py-2.5 rounded-xl border text-xs font-medium capitalize ${
                        settings.overlay.position === pos
                          ? 'bg-white/15 border-white/40 text-white'
                          : 'bg-black/35 border-white/10 text-slate-300'
                      }`}
                    >
                      {pos}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex justify-between text-xs text-slate-300">
                  <span>Backdrop Blur</span>
                  <span className="font-mono">{settings.overlay.blurPx}px</span>
                </div>
                <input
                  type="range"
                  min={8}
                  max={40}
                  value={settings.overlay.blurPx}
                  onChange={(e) =>
                    onUpdateSettings({
                      overlay: { ...settings.overlay, blurPx: Number(e.target.value) },
                    })
                  }
                  aria-label="Overlay Blur"
                  className="w-full accent-blue-400"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex justify-between text-xs text-slate-300">
                  <span>Background Opacity</span>
                  <span className="font-mono">
                    {Math.round(settings.overlay.opacity * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={45}
                  max={96}
                  value={Math.round(settings.overlay.opacity * 100)}
                  onChange={(e) =>
                    onUpdateSettings({
                      overlay: {
                        ...settings.overlay,
                        opacity: Number(e.target.value) / 100,
                      },
                    })
                  }
                  aria-label="Overlay Opacity"
                  className="w-full accent-blue-400"
                />
              </div>

              <div className="space-y-2">
                <span className="block text-xs text-slate-300">Overlay Accent</span>
                <div className="flex items-center gap-2.5">
                  {ACCENT_SWATCHES.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() =>
                        onUpdateSettings({
                          overlay: { ...settings.overlay, accentColor: hex },
                        })
                      }
                      aria-label={`Overlay accent ${hex}`}
                      className={`w-7 h-7 rounded-full border-2 ${
                        settings.overlay.accentColor === hex
                          ? 'border-white scale-110'
                          : 'border-transparent opacity-70'
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="overlay-shortcut" className="block text-xs text-slate-300">
                  Global Shortcut
                </label>
                <select
                  id="overlay-shortcut"
                  value={settings.overlay.shortcut}
                  onChange={(e) => {
                    const shortcut = e.target.value;
                    onUpdateSettings({
                      overlay: { ...settings.overlay, shortcut },
                    });
                    window.electronAPI?.registerOverlayShortcut(shortcut);
                  }}
                  className="w-full bg-[#06080D] border border-white/15 rounded-xl px-4 py-2.5 text-xs text-white"
                >
                  <option value="Shift+Tab">Shift + Tab</option>
                  <option value="Alt+O">Alt + O</option>
                  <option value="Ctrl+Shift+O">Ctrl + Shift + O</option>
                  <option value="F9">F9</option>
                </select>
              </div>
            </div>
          )}

          {tab === 'integrations' && (
            <form onSubmit={handleSaveApiKeys} className="space-y-4">
              <div className="p-4 rounded-xl bg-blue-500/10 border border-blue-400/25 text-xs text-slate-200 leading-relaxed flex flex-wrap items-center justify-between gap-3">
                <span>
                  API keys are encrypted on disk with Windows DPAPI (
                  <code className="font-mono">safeStorage</code>) and never written in
                  plaintext.
                </span>
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-medium ${
                    steamSync?.linked
                      ? 'bg-sky-500/15 border-sky-400/45 text-sky-100'
                      : 'bg-white/5 border-white/10 text-slate-400'
                  }`}
                >
                  <SteamIconSvg className="w-3.5 h-3.5" />
                  <span>
                    {steamSync?.linked
                      ? `Steam Linked • ${steamSync.personaName}`
                      : 'Steam Not Linked'}
                  </span>
                </span>
              </div>

              {savedNotice && (
                <p className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-400/35 text-xs text-emerald-200">
                  {savedNotice}
                </p>
              )}

              {savedError && (
                <p className="p-3 rounded-xl bg-rose-500/15 border border-rose-400/35 text-xs text-rose-200">
                  {savedError}
                </p>
              )}

              {/* 1-Click Guided Steam Connect Card */}
              <div className="p-4 rounded-2xl bg-sky-500/10 border border-sky-400/30 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5 min-w-0">
                  <p className="text-sm font-semibold text-white">
                    1-Click Steam Account Link
                  </p>
                  <p className="text-xs text-slate-300">
                    Auto-detects your 17-digit SteamID64 from Windows and captures your
                    Steam Web API Key automatically.
                  </p>
                </div>
                <button
                  type="button"
                  data-focusable="true"
                  data-controller-focusable="true"
                  disabled={connectingSteam || syncingSteam}
                  onClick={async () => {
                    setSavedNotice(null);
                    setSavedError(null);
                    if (!isElectronRuntime()) {
                      setSavedError(
                        'Guided Steam sign-in runs inside the Windows 11 Electron app.',
                      );
                      return;
                    }
                    try {
                      // Pre-populate SteamID64 input immediately via Windows Registry / loginusers.vdf
                      const auto = await window.electronAPI?.autoDetectSteamId?.();
                      if (auto?.steamId64) {
                        setSteamId64(auto.steamId64);
                      }
                      const res = await onConnectSteam?.(
                        auto?.steamId64 || steamId64.trim() || undefined,
                      );
                      const updatedSecrets = await getEncryptedSecrets();
                      if (updatedSecrets.steamWebApiKey) {
                        setSteamWebKey(updatedSecrets.steamWebApiKey);
                      }
                      if (res?.steamId64) {
                        setSteamId64(res.steamId64);
                      }
                      if (res?.connected) {
                        setSavedNotice(
                          `Steam Connected! Encrypted API Key${
                            res.steamId64 ? ` & SteamID64 (${res.steamId64})` : ''
                          } saved and synced.`,
                        );
                      } else if (res?.cancelled) {
                        setSavedNotice(
                          res.steamId64
                            ? `Detected SteamID64 (${res.steamId64}). Sign-in window closed before key capture.`
                            : 'Steam sign-in window closed before capturing key.',
                        );
                      }
                    } catch (err) {
                      setSavedError(
                        err instanceof Error ? err.message : 'Unable to connect Steam.',
                      );
                    }
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-xs font-semibold text-[#06080D] shadow-lg cursor-pointer transition-colors"
                >
                  <SteamIconSvg className="w-4 h-4" />
                  <span>
                    {connectingSteam
                      ? 'Waiting for Steam...'
                      : steamSync?.linked
                        ? 'Reconnect Steam Account'
                        : 'Connect Steam Account'}
                  </span>
                </button>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="sgdb-key" className="block text-xs text-slate-300">
                  SteamGridDB API Key (Vertical 600×900 & Hero Art)
                </label>
                <input
                  id="sgdb-key"
                  type="password"
                  value={steamGridKey}
                  onChange={(e) => setSteamGridKey(e.target.value)}
                  placeholder="Enter SteamGridDB Bearer API Key..."
                  className="w-full bg-[#06080D] border border-white/15 rounded-xl px-3.5 py-2.5 text-xs font-mono text-white"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="steam-web-key" className="block text-xs text-slate-300">
                  Steam Web API Key (Owned Games, Wishlist & Trophies)
                </label>
                <input
                  id="steam-web-key"
                  type="password"
                  value={steamWebKey}
                  onChange={(e) => setSteamWebKey(e.target.value)}
                  placeholder="Enter Steam Web API Key..."
                  className="w-full bg-[#06080D] border border-white/15 rounded-xl px-3.5 py-2.5 text-xs font-mono text-white"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="steam-id64" className="block text-xs text-slate-300">
                  Default SteamID64 (17 digits)
                </label>
                <input
                  id="steam-id64"
                  type="text"
                  value={steamId64}
                  onChange={(e) => setSteamId64(e.target.value)}
                  placeholder="76561198000000000"
                  className="w-full bg-[#06080D] border border-white/15 rounded-xl px-3.5 py-2.5 text-xs font-mono text-white"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div className="space-y-1.5">
                  <label htmlFor="giphy-key" className="block text-xs text-slate-300">
                    GIPHY API Key (Optional Override)
                  </label>
                  <input
                    id="giphy-key"
                    type="password"
                    value={giphyKey}
                    onChange={(e) => setGiphyKey(e.target.value)}
                    placeholder="Uses built-in search if empty..."
                    className="w-full bg-[#06080D] border border-white/15 rounded-xl px-3.5 py-2.5 text-xs font-mono text-white"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="tenor-key" className="block text-xs text-slate-300">
                    Tenor v2 API Key (Optional Override)
                  </label>
                  <input
                    id="tenor-key"
                    type="password"
                    value={tenorKey}
                    onChange={(e) => setTenorKey(e.target.value)}
                    placeholder="Uses built-in search if empty..."
                    className="w-full bg-[#06080D] border border-white/15 rounded-xl px-3.5 py-2.5 text-xs font-mono text-white"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="submit"
                  data-focusable="true"
                  className="px-5 py-2.5 rounded-xl bg-white hover:bg-slate-100 text-xs font-semibold text-[#06080D]"
                >
                  Save Encrypted Keys
                </button>

                {onSyncSteamProfile && (
                  <button
                    type="button"
                    data-focusable="true"
                    data-controller-focusable="true"
                    disabled={syncingSteam}
                    onClick={async () => {
                      setSavedNotice(null);
                      setSavedError(null);
                      const cleanWebKey = steamWebKey.trim();
                      const cleanSteamId = steamId64.trim();
                      try {
                        if (cleanWebKey) {
                          await saveEncryptedSecret('steamWebApiKey', cleanWebKey);
                        }
                        if (cleanSteamId) {
                          onUpdateSettings({
                            steamId64: cleanSteamId,
                            hasSteamWebKey: Boolean(cleanWebKey || settings.hasSteamWebKey),
                          });
                        }
                        const res = await onSyncSteamProfile({
                          apiKey: cleanWebKey || undefined,
                          steamId: cleanSteamId || undefined,
                        });
                        if (res?.linked) {
                          setSavedNotice(
                            `Synced Steam: ${res.personaName} · ${res.ownedGames.length} games, ${res.trophyTotals.unlockedCount} achievements.`,
                          );
                        }
                      } catch (err) {
                        setSavedError(
                          err instanceof Error ? err.message : 'Steam sync failed.',
                        );
                      }
                    }}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 disabled:opacity-50 border border-sky-400/40 text-xs font-semibold text-sky-100"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${syncingSteam ? 'animate-spin' : ''}`}
                    />
                    <span>
                      {syncingSteam ? 'Syncing Steam...' : 'Sync Steam Trophies & Games'}
                    </span>
                  </button>
                )}
              </div>
            </form>
          )}

          {tab === 'system' && (
            <div className="space-y-5">
              <div className="p-5 rounded-2xl bg-black/35 border border-white/10 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-white">
                      AetherPlay System Software
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Installed Version:{' '}
                      <span className="font-mono text-white font-semibold">
                        v{updaterState?.currentVersion || '1.0.1'}
                      </span>
                    </p>
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-white/10 border border-white/15 text-[11px] font-mono text-sky-300">
                    github.com/artorias-7s/AetherPlay-
                  </span>
                </div>

                {updaterState?.status === 'downloading' && (
                  <div className="p-3.5 rounded-xl bg-sky-500/15 border border-sky-400/35 space-y-2">
                    <div className="flex items-center justify-between text-xs text-sky-100 font-medium">
                      <span>
                        Downloading System Update{' '}
                        {updaterState.latestVersion ? `v${updaterState.latestVersion}` : ''}
                        ...
                      </span>
                      <span className="font-mono tabular-nums">{updaterState.percent}%</span>
                    </div>
                    <div className="h-2 rounded-full bg-black/50 overflow-hidden">
                      <div
                        className="h-full bg-sky-400 transition-all duration-300"
                        style={{ width: `${updaterState.percent}%` }}
                      />
                    </div>
                  </div>
                )}

                {updaterState?.status === 'downloaded' && (
                  <div className="p-3.5 rounded-xl bg-emerald-500/15 border border-emerald-400/40 flex flex-wrap items-center justify-between gap-3">
                    <div className="text-xs text-emerald-100">
                      <p className="font-semibold">
                        System Update{' '}
                        {updaterState.latestVersion ? `v${updaterState.latestVersion} ` : ''}
                        Ready
                      </p>
                      <p className="text-emerald-200/80 mt-0.5">
                        {updaterState.restartCountdown !== null
                          ? `Restarting silently and relaunching in ${updaterState.restartCountdown}s...`
                          : 'Click Restart Now to apply update silently.'}
                      </p>
                    </div>
                    <button
                      type="button"
                      data-focusable="true"
                      data-controller-focusable="true"
                      onClick={() => onRestartAndInstall?.()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-xs font-semibold text-[#06080D]"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Restart Now</span>
                    </button>
                  </div>
                )}

                {updaterState?.message &&
                  updaterState.status !== 'downloading' &&
                  updaterState.status !== 'downloaded' && (
                    <p
                      className={`p-3 rounded-xl text-xs border ${
                        updaterState.status === 'error'
                          ? 'bg-rose-500/15 border-rose-400/35 text-rose-200'
                          : updaterState.status === 'up-to-date'
                            ? 'bg-emerald-500/10 border-emerald-400/30 text-emerald-200'
                            : 'bg-white/5 border-white/10 text-slate-300'
                      }`}
                    >
                      {updaterState.message}
                    </p>
                  )}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <p className="text-xs text-slate-400 max-w-md leading-relaxed">
                    Updates install silently without setup wizards and relaunch AetherPlay
                    automatically when ready.
                  </p>
                  <button
                    type="button"
                    data-focusable="true"
                    data-controller-focusable="true"
                    disabled={
                      updaterState?.status === 'checking' ||
                      updaterState?.status === 'downloading'
                    }
                    onClick={() => onCheckSystemUpdate?.()}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white hover:bg-slate-100 disabled:opacity-50 text-xs font-semibold text-[#06080D] transition-colors"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${
                        updaterState?.status === 'checking' ? 'animate-spin' : ''
                      }`}
                    />
                    <span>
                      {updaterState?.status === 'checking'
                        ? 'Checking GitHub...'
                        : 'Check for System Update'}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {tab === 'account' && (
            <div className="space-y-5">
              <div className="p-4 rounded-2xl bg-black/35 border border-white/10 flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-white">Switch Aether Account</p>
                  <p className="text-xs text-slate-400">
                    Return to &quot;Who&apos;s using this controller?&quot;
                  </p>
                </div>
                <button
                  type="button"
                  data-focusable="true"
                  data-controller-focusable="true"
                  onClick={onSwitchAccount}
                  className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-medium text-white"
                >
                  Switch Aether Account
                </button>
              </div>

              <div className="p-5 rounded-2xl bg-rose-500/10 border border-rose-400/30 space-y-3">
                <h3 className="text-sm font-semibold text-rose-200">
                  Delete Aether Account &amp; Local Vault
                </h3>
                <p className="text-xs text-rose-100/80 leading-relaxed">
                  Permanently deletes your Aether Account, profile, trophies, friends,
                  and all chat messages from cloud and local{' '}
                  <code className="font-mono">%APPDATA%</code> storage.
                </p>

                <button
                  type="button"
                  data-focusable="true"
                  data-controller-focusable="true"
                  onClick={() => {
                    audioEngine.playSelect();
                    setDeleteError(null);
                    setConfirmDelete(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-rose-500/25 hover:bg-rose-500/35 border border-rose-400/40 text-xs font-semibold text-rose-100 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete Aether Account</span>
                </button>
              </div>
            </div>
          )}

          {tab === 'admin' && isStaff && <AdminPanel />}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-white/10 bg-[#070A12] flex items-center justify-between text-xs text-slate-400">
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
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg text-xs font-medium text-white hover:bg-white/10"
          >
            Done
          </button>
        </div>
      </div>

      {/* Controller-Friendly 2-Step Account Deletion Confirmation Dialog */}
      {confirmDelete && (
        <div
          className="fixed inset-0 z-[75] flex items-center justify-center bg-black/80 backdrop-blur-md p-6"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="delete-account-dialog-title"
          aria-describedby="delete-account-dialog-desc"
        >
          <div className="w-full max-w-md rounded-2xl bg-[#0B101B] border border-rose-400/40 p-6 shadow-2xl space-y-5">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-500/20 border border-rose-400/40 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5 text-rose-300" />
              </div>
              <div className="space-y-1.5">
                <h3
                  id="delete-account-dialog-title"
                  className="font-display text-lg font-semibold text-white"
                >
                  Delete Aether Account?
                </h3>
                <p
                  id="delete-account-dialog-desc"
                  className="text-xs text-slate-300 leading-relaxed"
                >
                  This will permanently delete your Aether Account, profile, trophies,
                  friends, and all chat messages. This cannot be undone.
                </p>
              </div>
            </div>

            {deleteError && (
              <p className="p-3 rounded-xl bg-rose-500/15 border border-rose-400/40 text-xs text-rose-200">
                {deleteError}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                data-focusable="true"
                data-controller-focusable="true"
                data-controller-default="true"
                disabled={deletingAccount}
                onClick={() => {
                  audioEngine.playBack();
                  setConfirmDelete(false);
                  setDeleteError(null);
                }}
                className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 disabled:opacity-45 text-xs font-medium text-white transition-colors"
              >
                Cancel
              </button>

              <button
                type="button"
                data-focusable="true"
                data-controller-focusable="true"
                disabled={deletingAccount}
                onClick={async () => {
                  setDeletingAccount(true);
                  setDeleteError(null);
                  try {
                    await onDeleteAccount();
                  } catch (err) {
                    setDeleteError(
                      err instanceof Error
                        ? err.message
                        : 'Unable to delete account right now. Please try again.',
                    );
                    setDeletingAccount(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-xs font-semibold text-white shadow-lg transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>
                  {deletingAccount ? 'Deleting Account...' : 'Confirm Permanent Deletion'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
