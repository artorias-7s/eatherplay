import React, { useEffect, useRef, useState } from 'react';
import {
  AudioLines,
  BellOff,
  Bluetooth,
  Check,
  Cpu,
  Download,
  Gamepad2,
  Globe,
  Info,
  KeyRound,
  Monitor,
  Music,
  Palette,
  Pause,
  Play,
  Power,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sliders,
  Trash2,
  Upload,
  UserCheck,
  Vibrate,
  Volume2,
  X,
} from 'lucide-react';
import { useController, useControllerScopeActions } from '../context/ControllerContext';
import { useLanguage } from '../context/LanguageContext';
import {
  AppLanguage,
  BackgroundMode,
  DiscordRpcStatus,
  DisplayMode,
  EmulatorId,
  EmulatorInstallProgress,
  EmulatorStatusesMap,
  LauncherSettings,
  OverlayPosition,
  SteamSyncData,
  SystemUpdaterState,
  UserProfile,
} from '../types/launcher';
import {
  APP_VERSION,
  formatDisplayVersion,
  GITHUB_RELEASES_PAGE_URL,
} from '../utils/appVersion';
import { audioEngine } from '../utils/audioEngine';
import { voiceEngine } from '../utils/voiceEngine';
import { AvatarMedia } from './AvatarMedia';
import {
  CONTROLLER_ACTIONS,
  getDefaultBindingsForProfile,
  getLocalizedControllerActionMeta,
  getPhysicalButtonLabel,
} from '../utils/controllerMapping';
import {
  DEFAULT_EMULATOR_STATUSES,
  getAutoStartEnabled,
  getEncryptedSecrets,
  isElectronRuntime,
  pickLocalMediaFile,
  saveEncryptedSecret,
  setAutoStartEnabled,
} from '../utils/platformBridge';
import { CONSOLE_THEMES, THEME_LIST } from '../utils/themes';
import { AdminPanel } from './AdminPanel';
import { ControllerGlyph } from './ControllerGlyph';
import { EmulatorPanel } from './EmulatorPanel';
import { SteamIconSvg } from './SteamStatusBadge';

export type SettingsTab =
  | 'general'
  | 'appearance'
  | 'audio'
  | 'display'
  | 'controller'
  | 'emulators'
  | 'overlay'
  | 'integrations'
  | 'system'
  | 'about'
  | 'account'
  | 'admin';

type ConsoleSettingsCategory =
  | 'general'
  | 'audio'
  | 'controller'
  | 'emulators'
  | 'account'
  | 'system'
  | 'about'
  | 'admin';

function resolveCategory(tab?: SettingsTab): ConsoleSettingsCategory {
  if (!tab || tab === 'general' || tab === 'appearance' || tab === 'display' || tab === 'overlay') {
    return 'general';
  }
  if (tab === 'audio') return 'audio';
  if (tab === 'controller') return 'controller';
  if (tab === 'emulators') return 'emulators';
  if (tab === 'account' || tab === 'integrations') return 'account';
  if (tab === 'system') return 'system';
  if (tab === 'about') return 'about';
  if (tab === 'admin') return 'admin';
  return 'general';
}

interface ToggleSwitchProps {
  label: string;
  description?: string;
  checked: boolean;
  disabled?: boolean;
  icon?: React.ReactNode;
  onToggle: (next: boolean) => void;
}

const ToggleSwitch: React.FC<ToggleSwitchProps> = ({
  label,
  description,
  checked,
  disabled = false,
  icon,
  onToggle,
}) => {
  const { t } = useLanguage();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      data-focusable="true"
      data-controller-focusable="true"
      onClick={() => {
        const next = !checked;
        if (next) audioEngine.playConfirm();
        else audioEngine.playBack();
        onToggle(next);
      }}
      className="w-full p-4 rounded-2xl bg-white/[0.03] hover:bg-white/[0.06] border border-white/10 flex items-center justify-between gap-4 text-left transition-all disabled:opacity-50"
    >
      <div className="flex items-start gap-3 min-w-0">
        {icon && <div className="mt-0.5 text-slate-300 shrink-0">{icon}</div>}
        <div className="min-w-0 space-y-0.5">
          <p className="text-sm font-medium text-white leading-snug">{label}</p>
          {description && (
            <p className="text-xs text-slate-400 leading-relaxed">{description}</p>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2.5 shrink-0">
        <span
          className={`text-[11px] font-mono font-semibold uppercase tracking-wider ${
            checked ? 'text-emerald-300' : 'text-slate-400'
          }`}
        >
          {checked ? t('ON') : t('OFF')}
        </span>
        <span
          aria-hidden="true"
          className={`relative inline-flex h-6 w-11 items-center rounded-full border transition-colors duration-200 ${
            checked
              ? 'bg-emerald-500/85 border-emerald-300/60'
              : 'bg-white/10 border-white/15'
          }`}
        >
          <span
            className={`inline-block h-4 w-4 rounded-full bg-white shadow-md transition-transform duration-200 ${
              checked ? 'translate-x-5.5' : 'translate-x-1'
            }`}
          />
        </span>
      </div>
    </button>
  );
};

interface RangeSliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  icon?: React.ReactNode;
  accentHex?: string;
  onChange: (value: number) => void;
}

const RangeSliderRow: React.FC<RangeSliderRowProps> = ({
  label,
  value,
  min,
  max,
  step = 1,
  unit = '%',
  icon,
  accentHex = '#38BDF8',
  onChange,
}) => {
  const clamped = Math.max(min, Math.min(max, value));
  const pct = max > min ? ((clamped - min) / (max - min)) * 100 : 0;

  return (
    <div className="p-4 rounded-2xl bg-white/[0.03] border border-white/10 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <span className="inline-flex items-center gap-2 text-sm font-medium text-white min-w-0">
          {icon && <span className="text-slate-300 shrink-0">{icon}</span>}
          <span className="leading-snug">{label}</span>
        </span>
        <span className="px-2.5 py-1 rounded-lg bg-white/10 border border-white/10 font-mono text-xs font-semibold text-white tabular-nums shrink-0">
          {clamped}
          {unit}
        </span>
      </div>

      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={clamped}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label={label}
        className="w-full aether-slider"
        style={{
          background: `linear-gradient(to right, ${accentHex} 0%, ${accentHex} ${pct}%, rgba(255,255,255,0.12) ${pct}%, rgba(255,255,255,0.12) 100%)`,
        }}
      />
    </div>
  );
};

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
  onExitApp?: () => Promise<void> | void;
  onOpenControllerTester?: () => void;
  emulatorStatuses?: EmulatorStatusesMap;
  emulatorProgress?: Partial<Record<EmulatorId, EmulatorInstallProgress>>;
  onInstallEmulator?: (id: EmulatorId) => Promise<void>;
  onCancelEmulatorInstall?: (id: EmulatorId) => Promise<void>;
  onUninstallEmulator?: (id: EmulatorId) => Promise<void>;
  onOpenEmulatorApp?: (id: EmulatorId) => Promise<void>;
  onOpenEmulatorFolder?: (id: EmulatorId, kind?: 'install' | 'bios') => Promise<void>;
  onPickCustomEmulatorExe?: (id: EmulatorId) => Promise<void>;
  onAddConsoleGame?: (id: EmulatorId, pickFolder?: boolean) => Promise<void>;
  onScanConsoleFolder?: (id: EmulatorId) => Promise<void>;
  onAutoInstallAllEmulators?: () => Promise<void>;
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
  onExitApp,
  onOpenControllerTester,
  emulatorStatuses = DEFAULT_EMULATOR_STATUSES,
  emulatorProgress = {},
  onInstallEmulator,
  onCancelEmulatorInstall,
  onUninstallEmulator,
  onOpenEmulatorApp,
  onOpenEmulatorFolder,
  onPickCustomEmulatorExe,
  onAddConsoleGame,
  onScanConsoleFolder,
  onAutoInstallAllEmulators,
}) => {
  const [category, setCategory] = useState<ConsoleSettingsCategory>(() =>
    resolveCategory(initialTab),
  );
  const [steamGridKey, setSteamGridKey] = useState('');
  const [steamWebKey, setSteamWebKey] = useState('');
  const [steamId64, setSteamId64] = useState(settings.steamId64);
  const [giphyKey, setGiphyKey] = useState('');
  const [tenorKey, setTenorKey] = useState('');
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [savedError, setSavedError] = useState<string | null>(null);
  const [savingKeys, setSavingKeys] = useState(false);
  const [vibrationStatus, setVibrationStatus] = useState<string | null>(null);
  const [autoStartEnabledState, setAutoStartEnabledState] = useState(
    Boolean(settings.autoStartOnBoot),
  );
  const [autoStartSupported, setAutoStartSupported] = useState(false);
  const [autoStartBusy, setAutoStartBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [pairingBtRumble, setPairingBtRumble] = useState(false);
  const [musicPlaying, setMusicPlaying] = useState(() => audioEngine.isMusicPlaying());
  const [startupPreviewing, setStartupPreviewing] = useState(() =>
    audioEngine.isPreviewingStartup(),
  );
  const [discordClientIdInput, setDiscordClientIdInput] = useState(
    settings.discordClientId || '',
  );
  const [discordStatus, setDiscordStatus] = useState<DiscordRpcStatus | null>(null);
  const [discordSaveNote, setDiscordSaveNote] = useState<string | null>(null);

  const apiVaultRef = useRef<HTMLFormElement | null>(null);
  const overlaySectionRef = useRef<HTMLDivElement | null>(null);
  const displaySectionRef = useRef<HTMLDivElement | null>(null);

  const {
    layout,
    toggleLayout,
    gamepadConnected,
    gamepadName,
    pulseTestDetailed,
    pairBluetoothController,
    detectedProfile,
    padButtonCount,
    pressedPhysicalButtons,
    effectiveBindings,
    captureActionId,
    captureConflict,
    mappingError,
    startButtonCapture,
    cancelButtonCapture,
    resolveMappingConflict,
    clearMappingNotice,
    restoreDefaultMappings,
    setLiveMonitorEnabled,
  } = useController();

  const isStaff = Boolean(profile?.isDev || profile?.isAdmin);
  const { language, setLanguage, t, tr } = useLanguage();

  const categories: {
    id: ConsoleSettingsCategory;
    label: string;
    subtitle: string;
    icon: React.ReactNode;
  }[] = [
    {
      id: 'general',
      label: t('General & Appearance'),
      subtitle: t('Themes, Display & Overlay'),
      icon: <Palette className="w-4 h-4" />,
    },
    {
      id: 'audio',
      label: t('Audio & Music'),
      subtitle: t('Volumes, SFX & .mp3 Tracks'),
      icon: <Music className="w-4 h-4" />,
    },
    {
      id: 'controller',
      label: t('Controller & Haptics'),
      subtitle: t('Glyphs & Dual-Rumble'),
      icon: <Gamepad2 className="w-4 h-4" />,
    },
    {
      id: 'emulators',
      label: tr('Emulators (PS3 & PS2)', 'Émulateurs (PS3 et PS2)'),
      subtitle: tr('RPCS3, PCSX2 & Backups', 'RPCS3, PCSX2 et copies'),
      icon: <Cpu className="w-4 h-4" />,
    },
    {
      id: 'account',
      label: t('Account & Privacy'),
      subtitle: t('Session, API Vault & Discord'),
      icon: <KeyRound className="w-4 h-4" />,
    },
    {
      id: 'system',
      label: t('System & Updates'),
      subtitle: t('OTA Software & Startup'),
      icon: <Cpu className="w-4 h-4" />,
    },
    {
      id: 'about',
      label: t('About'),
      subtitle: t('Version & Independence'),
      icon: <Info className="w-4 h-4" />,
    },
    ...(isStaff
      ? [
          {
            id: 'admin' as const,
            label: t('Dev & Safety'),
            subtitle: t('Moderation & Staff Tools'),
            icon: <ShieldCheck className="w-4 h-4" />,
          },
        ]
      : []),
  ];

  useEffect(() => {
    const unsubPlay = audioEngine.subscribePlayback(setMusicPlaying);
    const unsubPreview = audioEngine.subscribeStartupPreview(setStartupPreviewing);
    return () => {
      unsubPlay();
      unsubPreview();
    };
  }, []);

  useEffect(() => {
    if (!isOpen) {
      setConfirmDelete(false);
      setDeletingAccount(false);
      setDeleteError(null);
      return;
    }

    const nextCategory = resolveCategory(initialTab);
    setCategory(nextCategory);
    setSteamId64(settings.steamId64);
    setDiscordClientIdInput(settings.discordClientId || '');
    setSavedNotice(null);
    setSavedError(null);
    setDiscordSaveNote(null);
    setConfirmDelete(false);
    setDeleteError(null);

    let active = true;
    getEncryptedSecrets().then((s) => {
      if (!active) return;
      setSteamGridKey(s.steamGridDbApiKey || '');
      setSteamWebKey(s.steamWebApiKey || '');
      setGiphyKey(s.giphyApiKey || '');
      setTenorKey(s.tenorApiKey || '');
    });
    getAutoStartEnabled()
      .then((res) => {
        if (!active) return;
        setAutoStartEnabledState(Boolean(res.enabled));
        setAutoStartSupported(Boolean(res.supported));
      })
      .catch(() => undefined);

    window.electronAPI
      ?.getDiscordRpcStatus?.()
      .then((st) => {
        if (active && st) setDiscordStatus(st);
      })
      .catch(() => undefined);

    const unsubDiscord = window.electronAPI?.onDiscordRpcStatus?.((st) => {
      if (active) setDiscordStatus(st);
    });

    const timer = window.setTimeout(() => {
      if (initialTab === 'integrations') {
        apiVaultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else if (initialTab === 'overlay') {
        overlaySectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else if (initialTab === 'display') {
        displaySectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, 80);

    return () => {
      active = false;
      unsubDiscord?.();
      window.clearTimeout(timer);
    };
  }, [isOpen, initialTab, settings.steamId64, settings.discordClientId]);

  const cycleCategory = (dir: -1 | 1) => {
    if (confirmDelete) return;
    const idx = categories.findIndex((c) => c.id === category);
    const nextIdx = (idx + dir + categories.length) % categories.length;
    audioEngine.playNavigate();
    setCategory(categories[nextIdx].id);
  };

  useEffect(() => {
    const active = isOpen && category === 'controller';
    setLiveMonitorEnabled(active);
    if (!active) {
      cancelButtonCapture();
    }
    return () => {
      setLiveMonitorEnabled(false);
    };
  }, [isOpen, category, setLiveMonitorEnabled, cancelButtonCapture]);

  useControllerScopeActions(
    'modal',
    {
      onBack: () => {
        if (captureActionId) {
          cancelButtonCapture();
          return;
        }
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
        if (!confirmDelete && !captureActionId) onClose();
      },
      onLb: () => {
        if (!captureActionId) cycleCategory(-1);
      },
      onRb: () => {
        if (!captureActionId) cycleCategory(1);
      },
    },
    isOpen,
  );

  if (!isOpen) return null;

  const handlePickCustomBg = async (kind: 'image' | 'video') => {
    const prev =
      kind === 'image' ? settings.customBgImageUrl : settings.customBgVideoUrl;
    const picked = await pickLocalMediaFile(kind, prev);
    if (!picked) return;
    audioEngine.playConfirm();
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
    audioEngine.playConfirm();
    onUpdateSettings({
      soundEnabled: true,
      musicEnabled: true,
      customAudioUrl: picked.mediaUrl,
      customBgmUrl: picked.mediaUrl,
      customAudioName: picked.fileName,
    });
    audioEngine.setCustomAudio(picked.mediaUrl, true);
  };

  const handlePickWelcomeMusic = async () => {
    const picked = await pickLocalMediaFile('audio', settings.welcomeAudioUrl);
    if (!picked) return;
    audioEngine.playConfirm();
    onUpdateSettings({
      soundEnabled: true,
      musicEnabled: true,
      welcomeAudioUrl: picked.mediaUrl,
      welcomeAudioName: picked.fileName,
    });
    audioEngine.setWelcomeCustomAudio(picked.mediaUrl);
  };

  const handleSaveApiKeys = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingKeys) return;
    setSavingKeys(true);
    setSavedNotice(null);
    setSavedError(null);

    try {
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
        const synced = await onSyncSteamProfile({
          apiKey: cleanWebKey,
          steamId: cleanSteamId,
        });
        if (synced?.linked) {
          audioEngine.playConfirm();
          setSavedNotice(
            tr(
              `Keys saved & Steam Linked as ${synced.personaName} (${synced.ownedGames.length} games).`,
              `Clés enregistrées et compte Steam lié (${synced.personaName}, ${synced.ownedGames.length} jeux).`,
            ),
          );
          return;
        }
      }

      audioEngine.playConfirm();
      setSavedNotice(
        isElectronRuntime()
          ? tr(
              'Encrypted via Windows DPAPI safeStorage.',
              'Chiffré via Windows DPAPI safeStorage.',
            )
          : tr(
              'Saved for current browser session.',
              'Enregistré pour la session de navigation actuelle.',
            ),
      );
    } catch (err) {
      audioEngine.playError();
      setSavedError(
        err instanceof Error
          ? err.message
          : tr(
              'Keys saved, but Steam verification failed.',
              'Clés enregistrées, mais la vérification Steam a échoué.',
            ),
      );
    } finally {
      setSavingKeys(false);
    }
  };

  const activeTheme = CONSOLE_THEMES[settings.themeId] || CONSOLE_THEMES['aether-white-gold'];
  const sfxEnabled = settings.sfxEnabled ?? settings.soundEnabled ?? true;
  const musicEnabled = settings.musicEnabled ?? settings.soundEnabled ?? true;
  const sfxVolume = settings.sfxVolume ?? 0.78;
  const musicVolume = settings.musicVolume ?? 0.55;
  const activeCatMeta = categories.find((c) => c.id === category) || categories[0];

  return (
    <div
      data-controller-scope="modal"
      data-scope-id={`settings-${category}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-3 md:p-6 pb-16"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-drawer-title"
    >
      <div className="w-full max-w-5xl h-[min(86vh,760px)] rounded-3xl bg-[#090D16]/96 border border-white/15 shadow-[0_32px_90px_rgba(0,0,0,0.85)] overflow-hidden flex flex-col">
        <div className="flex items-center justify-between gap-4 px-6 py-4 border-b border-white/10 bg-[#060911] shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="w-9 h-9 rounded-xl border border-white/15 flex items-center justify-center shrink-0"
              style={{ backgroundColor: `${activeTheme.accentHex}22`, color: activeTheme.accentHex }}
            >
              {activeCatMeta.icon}
            </div>
            <div className="min-w-0">
              <h2
                id="settings-drawer-title"
                className="font-display text-lg font-semibold text-white truncate"
              >
                {t('Console Settings')}
              </h2>
              <p className="text-xs text-slate-400 truncate">
                {activeCatMeta.label} · {activeCatMeta.subtitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-white/5 border border-white/10 text-[11px] text-slate-300">
              <ControllerGlyph button="lb" layout={layout} />
              <ControllerGlyph button="rb" layout={layout} />
              <span>{t('Categories')}</span>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('Open Settings')}
              className="h-9 w-9 rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 text-slate-300 hover:text-white flex items-center justify-center transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 flex flex-col md:flex-row">
          <nav
            aria-label={t('Categories')}
            className="w-full md:w-[276px] shrink-0 bg-[#060911]/85 border-b md:border-b-0 md:border-r border-white/10 p-3 md:p-4 flex flex-row md:flex-col gap-1.5 overflow-x-auto md:overflow-y-auto launcher-scroll"
          >
            {categories.map((cat) => {
              const active = cat.id === category;
              return (
                <button
                  key={cat.id}
                  type="button"
                  data-focusable="true"
                  data-controller-default={active ? 'true' : undefined}
                  onClick={() => {
                    audioEngine.playNavigate();
                    setCategory(cat.id);
                  }}
                  className={`relative shrink-0 md:w-full flex items-center gap-3 px-3.5 py-2.5 rounded-2xl text-left transition-all ${
                    active
                      ? 'bg-white text-[#06080D] shadow-lg'
                      : 'text-slate-300 hover:text-white hover:bg-white/[0.07]'
                  }`}
                >
                  <span
                    className={`w-7 h-7 rounded-xl flex items-center justify-center shrink-0 ${
                      active
                        ? 'bg-[#06080D]/10 text-[#06080D]'
                        : 'bg-white/[0.06] text-slate-300'
                    }`}
                  >
                    {cat.icon}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p
                      className={`text-xs font-semibold leading-snug whitespace-nowrap md:whitespace-normal ${
                        active ? 'text-[#06080D]' : 'text-white'
                      }`}
                    >
                      {cat.label}
                    </p>
                    <p
                      className={`hidden md:block text-[10px] truncate ${
                        active ? 'text-slate-700' : 'text-slate-400'
                      }`}
                    >
                      {cat.subtitle}
                    </p>
                  </div>
                </button>
              );
            })}
          </nav>

          <div className="flex-1 min-h-0 overflow-y-auto launcher-scroll p-5 md:p-7 space-y-6">
            {category === 'general' && (
              <div className="space-y-6">
                <section className="p-5 rounded-2xl bg-white/[0.03] border border-white/10 space-y-4">
                  <div className="flex items-center gap-2.5">
                    <Globe className="w-4 h-4 text-sky-300 shrink-0" />
                    <div>
                      <h3 className="text-sm font-semibold text-white">
                        {t('Language & Region')}
                      </h3>
                      <p className="text-xs text-slate-400 mt-0.5">
                        {t('Choose your preferred interface language for AetherPlay')}
                      </p>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    {(
                      [
                        { id: 'en', label: t('English'), badge: 'EN' },
                        { id: 'fr', label: t('French'), badge: 'FR' },
                      ] as { id: AppLanguage; label: string; badge: string }[]
                    ).map((langOpt) => {
                      const active = language === langOpt.id;
                      return (
                        <button
                          key={langOpt.id}
                          type="button"
                          data-focusable="true"
                          data-controller-focusable="true"
                          onClick={() => {
                            audioEngine.playConfirm();
                            setLanguage(langOpt.id);
                            onUpdateSettings({ language: langOpt.id });
                          }}
                          className={`min-h-11 py-2 px-4 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 transition-colors ${
                            active
                              ? 'bg-white/15 border-white/50 text-white shadow-md'
                              : 'bg-black/35 border-white/10 text-slate-300 hover:border-white/25'
                          }`}
                        >
                          <span className="inline-flex items-center gap-2.5">
                            <span className="px-1.5 py-0.5 rounded bg-white/10 font-mono text-[10px] font-bold text-slate-200">
                              {langOpt.badge}
                            </span>
                            <span>{langOpt.label}</span>
                          </span>
                          {active && <Check className="w-4 h-4 text-emerald-400 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section className="p-5 rounded-2xl bg-white/[0.03] border border-white/10 space-y-4">
                  <div>
                    <h3 className="text-sm font-semibold text-white">
                      {t('Console Color Themes')}
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      {t('Switch lighting accents, waves backdrop, and harmonic chord palette')}
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {THEME_LIST.map((themeOpt) => {
                      const active = settings.themeId === themeOpt.id;
                      return (
                        <button
                          key={themeOpt.id}
                          type="button"
                          data-focusable="true"
                          onClick={() => {
                            audioEngine.playConfirm();
                            onUpdateSettings({ themeId: themeOpt.id });
                          }}
                          className={`p-3.5 rounded-2xl border text-left transition-all ${
                            active
                              ? 'border-white/75 bg-white/12 shadow-lg'
                              : 'border-white/10 bg-black/35 hover:border-white/30'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 mb-2">
                            <span className="text-xs font-semibold text-white truncate">
                              {themeOpt.name}
                            </span>
                            {active && <Check className="w-4 h-4 text-emerald-400 shrink-0" />}
                          </div>
                          <div className="flex items-center gap-2">
                            <span
                              className="h-3 flex-1 rounded-full border border-white/15"
                              style={{
                                background: `linear-gradient(90deg, ${themeOpt.bgBaseHex}, ${themeOpt.secondaryHex}, ${themeOpt.accentHex})`,
                              }}
                            />
                            <span className="text-[10px] uppercase text-slate-400 shrink-0">
                              {themeOpt.generation}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section className="p-5 rounded-2xl bg-white/[0.03] border border-white/10 space-y-4">
                  <div>
                    <h3 className="text-sm font-semibold text-white">
                      {t('Dashboard Background Mode')}
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      {t('Dynamic Game Art only renders behind the carousel when selected')}
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {(
                      [
                        { id: 'theme', label: t('Theme Waves & Particles') },
                        { id: 'dynamic-game', label: t('Dynamic Game Art') },
                        { id: 'custom-image', label: t('Custom Wallpaper Image') },
                        { id: 'custom-video', label: t('Custom Video (.mp4 / .webm)') },
                      ] as { id: BackgroundMode; label: string }[]
                    ).map((m) => {
                      const active = settings.backgroundMode === m.id;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          data-focusable="true"
                          onClick={() => {
                            audioEngine.playConfirm();
                            onUpdateSettings({ backgroundMode: m.id });
                          }}
                          className={`min-h-10 py-2 px-4 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 text-left transition-colors ${
                            active
                              ? 'bg-white/15 border-white/45 text-white'
                              : 'bg-black/35 border-white/10 text-slate-300 hover:border-white/25'
                          }`}
                        >
                          <span className="leading-snug">{m.label}</span>
                          {active && <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 pt-1">
                    <button
                      type="button"
                      data-focusable="true"
                      onClick={() => handlePickCustomBg('image')}
                      className="h-9 inline-flex items-center gap-2 px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-xs font-medium text-white transition-colors"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>{t('Upload Wallpaper Image')}</span>
                    </button>
                    <button
                      type="button"
                      data-focusable="true"
                      onClick={() => handlePickCustomBg('video')}
                      className="h-9 inline-flex items-center gap-2 px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-xs font-medium text-white transition-colors"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>{t('Upload Looping Video')}</span>
                    </button>
                  </div>
                </section>

                <section
                  ref={displaySectionRef}
                  className="p-5 rounded-2xl bg-white/[0.03] border border-white/10 space-y-4"
                >
                  <div className="flex items-center gap-2">
                    <Monitor className="w-4 h-4 text-sky-300" />
                    <h3 className="text-sm font-semibold text-white">
                      {t('Display & Notifications')}
                    </h3>
                  </div>

                  <div className="grid grid-cols-3 gap-2.5">
                    {(
                      [
                        { id: 'borderless', label: t('Borderless') },
                        { id: 'fullscreen', label: t('Fullscreen') },
                        { id: 'windowed', label: t('Windowed') },
                      ] as { id: DisplayMode; label: string }[]
                    ).map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        data-focusable="true"
                        onClick={() => {
                          audioEngine.playConfirm();
                          const nextDisplay = { ...settings.display, displayMode: d.id };
                          onUpdateSettings({ display: nextDisplay });
                          window.electronAPI?.applyDisplaySettings(nextDisplay);
                        }}
                        className={`min-h-10 py-2 px-2 rounded-xl border text-xs font-medium transition-colors ${
                          settings.display.displayMode === d.id
                            ? 'bg-white/15 border-white/45 text-white'
                            : 'bg-black/35 border-white/10 text-slate-300 hover:border-white/25'
                        }`}
                      >
                        {d.label}
                      </button>
                    ))}
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="disp-res" className="block text-xs text-slate-300">
                      {t('Target Windowed Resolution')}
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
                      className="w-full h-10 bg-[#06080D] border border-white/15 rounded-xl px-4 text-xs text-white"
                    >
                      <option value="1280x720">1280 × 720 (720p HD)</option>
                      <option value="1920x1080">1920 × 1080 (1080p Full HD)</option>
                      <option value="2560x1080">2560 × 1080 (21:9 Ultrawide FHD)</option>
                      <option value="2560x1440">2560 × 1440 (1440p QHD)</option>
                      <option value="3440x1440">3440 × 1440 (21:9 Ultrawide QHD)</option>
                      <option value="3840x2160">3840 × 2160 (4K UHD)</option>
                      <option value="5120x1440">5120 × 1440 (32:9 Super Ultrawide)</option>
                      <option value="5120x2880">5120 × 2880 (5K Retina UHD)</option>
                    </select>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <ToggleSwitch
                      label={t('V-Sync')}
                      description={t('Sync frames to native refresh rate (60Hz–240Hz+)')}
                      checked={settings.display.vsync}
                      onToggle={(val) =>
                        onUpdateSettings({
                          display: { ...settings.display, vsync: val },
                        })
                      }
                    />
                    <ToggleSwitch
                      label={t('Hardware Acceleration')}
                      description={t('Requires restart to apply')}
                      checked={settings.display.hardwareAcceleration}
                      onToggle={(val) =>
                        onUpdateSettings({
                          display: { ...settings.display, hardwareAcceleration: val },
                        })
                      }
                    />
                  </div>

                  <ToggleSwitch
                    label={t('Do Not Disturb')}
                    description={t('Silence non-urgent popups and Windows toasts while gaming')}
                    icon={<BellOff className="w-4 h-4" />}
                    checked={settings.doNotDisturb}
                    onToggle={(val) => onUpdateSettings({ doNotDisturb: val })}
                  />

                  {onScanInstalledGames && (
                    <div className="pt-1 flex flex-wrap items-center justify-between gap-3">
                      <p className="text-xs text-slate-400">
                        {t('Scan Steam and Epic Games manifests on Windows 11')}
                      </p>
                      <button
                        type="button"
                        data-focusable="true"
                        disabled={scanningGames}
                        onClick={() => onScanInstalledGames()}
                        className="h-9 inline-flex items-center gap-2 px-4 rounded-xl bg-white/10 hover:bg-white/15 disabled:opacity-45 border border-white/10 text-xs font-medium text-white transition-colors"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${scanningGames ? 'animate-spin' : ''}`}
                        />
                        <span>
                          {scanningGames ? t('Scanning Library...') : t('Scan Installed Games')}
                        </span>
                      </button>
                    </div>
                  )}
                </section>

                <section
                  ref={overlaySectionRef}
                  className="p-5 rounded-2xl bg-white/[0.03] border border-white/10 space-y-4"
                >
                  <div className="flex items-center gap-2">
                    <Sliders className="w-4 h-4 text-sky-300" />
                    <h3 className="text-sm font-semibold text-white">
                      {t('Control Center Overlay')}
                    </h3>
                  </div>

                  <div className="grid grid-cols-3 gap-2.5">
                    {(['bottom', 'top', 'side'] as OverlayPosition[]).map((pos) => (
                      <button
                        key={pos}
                        type="button"
                        data-focusable="true"
                        onClick={() => {
                          audioEngine.playConfirm();
                          onUpdateSettings({
                            overlay: { ...settings.overlay, position: pos },
                          });
                        }}
                        className={`min-h-10 py-2 px-2 rounded-xl border text-xs font-medium transition-colors ${
                          settings.overlay.position === pos
                            ? 'bg-white/15 border-white/45 text-white'
                            : 'bg-black/35 border-white/10 text-slate-300'
                        }`}
                      >
                        {t(`${pos} Dock`)}
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <RangeSliderRow
                      label={t('Backdrop Blur')}
                      value={settings.overlay.blurPx}
                      min={8}
                      max={40}
                      unit="px"
                      accentHex={settings.overlay.accentColor}
                      onChange={(val) =>
                        onUpdateSettings({
                          overlay: { ...settings.overlay, blurPx: val },
                        })
                      }
                    />
                    <RangeSliderRow
                      label={t('Overlay Opacity')}
                      value={Math.round(settings.overlay.opacity * 100)}
                      min={45}
                      max={96}
                      unit="%"
                      accentHex={settings.overlay.accentColor}
                      onChange={(val) =>
                        onUpdateSettings({
                          overlay: { ...settings.overlay, opacity: val / 100 },
                        })
                      }
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="space-y-1.5">
                      <span className="block text-xs text-slate-300">{t('Overlay Accent')}</span>
                      <div className="flex items-center gap-2.5">
                        {ACCENT_SWATCHES.map((hex) => (
                          <button
                            key={hex}
                            type="button"
                            data-focusable="true"
                            onClick={() => {
                              audioEngine.playConfirm();
                              onUpdateSettings({
                                overlay: { ...settings.overlay, accentColor: hex },
                              });
                            }}
                            aria-label={`${t('Overlay Accent')} ${hex}`}
                            className={`w-7 h-7 rounded-full border-2 transition-transform ${
                              settings.overlay.accentColor === hex
                                ? 'border-white scale-110'
                                : 'border-transparent opacity-70 hover:opacity-100'
                            }`}
                            style={{ backgroundColor: hex }}
                          />
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1.5 min-w-[200px]">
                      <label htmlFor="overlay-shortcut" className="block text-xs text-slate-300">
                        {t('Global Keyboard Shortcut')}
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
                        className="w-full h-10 bg-[#06080D] border border-white/15 rounded-xl px-4 text-xs text-white"
                      >
                        <option value="Shift+Tab">Shift + Tab</option>
                        <option value="Alt+O">Alt + O</option>
                        <option value="Ctrl+Shift+O">Ctrl + Shift + O</option>
                        <option value="F9">F9</option>
                      </select>
                    </div>
                  </div>
                </section>
              </div>
            )}

            {category === 'audio' && (
              <div className="space-y-5">
                <section className="space-y-3">
                  <ToggleSwitch
                    label={t('UI Sound Effects')}
                    description={t('Crisp spatial clicks, harmonic chimes, and notification tones')}
                    icon={<Volume2 className="w-4 h-4" />}
                    checked={sfxEnabled}
                    onToggle={(val) =>
                      onUpdateSettings({
                        sfxEnabled: val,
                        soundEnabled: val || musicEnabled,
                      })
                    }
                  />

                  <ToggleSwitch
                    label={t('Background Music')}
                    description={tr(
                      `Ambient ${activeTheme.name} pads or custom .mp3 track (auto-fades in games)`,
                      `Nappes d’ambiance ${activeTheme.name} ou piste .mp3 personnalisée (atténuée en jeu)`,
                    )}
                    icon={<Music className="w-4 h-4" />}
                    checked={musicEnabled}
                    onToggle={(val) => {
                      onUpdateSettings({
                        musicEnabled: val,
                        soundEnabled: val || sfxEnabled,
                      });
                      audioEngine.setMusicPaused(!val);
                    }}
                  />

                  <ToggleSwitch
                    label={t('Voice Call Noise Suppression')}
                    description={t('Suppress fan hum, keyboard clicks, and room noise during Aether Voice calls')}
                    icon={<AudioLines className="w-4 h-4" />}
                    checked={settings.voiceNoiseSuppression ?? true}
                    onToggle={(val) => {
                      onUpdateSettings({ voiceNoiseSuppression: val });
                      voiceEngine.setNoiseSuppression(val);
                    }}
                  />
                </section>

                <section className="space-y-3">
                  <RangeSliderRow
                    label={t('Master Volume')}
                    value={Math.round(settings.masterVolume * 100)}
                    min={0}
                    max={100}
                    icon={<Volume2 className="w-4 h-4" />}
                    accentHex={activeTheme.accentHex}
                    onChange={(val) => onUpdateSettings({ masterVolume: val / 100 })}
                  />

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <RangeSliderRow
                      label={t('UI SFX Volume')}
                      value={Math.round(sfxVolume * 100)}
                      min={0}
                      max={100}
                      accentHex="#38BDF8"
                      onChange={(val) =>
                        onUpdateSettings({
                          sfxEnabled: val > 0 ? true : sfxEnabled,
                          sfxVolume: val / 100,
                        })
                      }
                    />
                    <RangeSliderRow
                      label={t('Music Volume')}
                      value={Math.round(musicVolume * 100)}
                      min={0}
                      max={100}
                      accentHex="#A855F7"
                      onChange={(val) =>
                        onUpdateSettings({
                          musicEnabled: val > 0 ? true : musicEnabled,
                          musicVolume: val / 100,
                        })
                      }
                    />
                  </div>
                </section>

                <section className="p-5 rounded-2xl bg-white/[0.03] border border-white/10 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-white">
                        {tr(
                          'Dashboard Music Player (.mp3, .wav, .ogg)',
                          'Lecteur de musique du menu (.mp3, .wav, .ogg)',
                        )}
                      </p>
                      <p className="text-xs text-slate-400 truncate mt-0.5">
                        {settings.customAudioName
                          ? tr(`Track: ${settings.customAudioName}`, `Piste : ${settings.customAudioName}`)
                          : tr(
                              'Built-In AetherPlay Home Menu Ambient (2:40 Loop)',
                              'Musique d’ambiance AetherPlay intégrée (boucle 2:40)',
                            )}
                      </p>
                    </div>

                    <button
                      type="button"
                      data-focusable="true"
                      onClick={() => {
                        audioEngine.unlockAndStart();
                        const playing = audioEngine.toggleMusicPlayback();
                        if (playing && !musicEnabled) {
                          onUpdateSettings({ musicEnabled: true, soundEnabled: true });
                        }
                        audioEngine.playConfirm();
                      }}
                      className={`h-9 inline-flex items-center gap-2 px-4 rounded-xl text-xs font-semibold transition-colors ${
                        musicPlaying
                          ? 'bg-emerald-500/20 border border-emerald-400/45 text-emerald-100'
                          : 'bg-white text-[#06080D] hover:bg-slate-100'
                      }`}
                    >
                      {musicPlaying ? (
                        <>
                          <Pause className="w-3.5 h-3.5" />
                          <span>{t('Pause Music')}</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-3.5 h-3.5 fill-current" />
                          <span>{t('Play Music')}</span>
                        </>
                      )}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      data-focusable="true"
                      onClick={handlePickCustomMusic}
                      className="h-9 inline-flex items-center gap-2 px-4 rounded-xl bg-white hover:bg-slate-100 text-xs font-semibold text-[#06080D] transition-colors"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>{t('Upload Custom .mp3')}</span>
                    </button>

                    {(settings.customAudioUrl || settings.customBgmUrl) && (
                      <button
                        type="button"
                        data-focusable="true"
                        onClick={() => {
                          audioEngine.playBack();
                          onUpdateSettings({
                            customAudioUrl: '',
                            customBgmUrl: '',
                            customAudioName: '',
                          });
                          audioEngine.setCustomAudio('', true);
                        }}
                        className="h-9 inline-flex items-center gap-1.5 px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-xs text-slate-200 transition-colors"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>{t('Reset to Built-In Soundtrack')}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      data-focusable="true"
                      onClick={() => audioEngine.playConfirm()}
                      className="h-9 inline-flex items-center gap-1.5 px-3.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-xs text-slate-200 transition-colors"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                      <span>{t('Test UI Sound')}</span>
                    </button>
                  </div>
                </section>

                <section className="p-5 rounded-2xl bg-white/[0.03] border border-white/10 space-y-3">
                  <div>
                    <p className="text-sm font-semibold text-white">
                      {tr(
                        'Startup & Welcome Screen Audio (.mp3, .wav, .ogg)',
                        'Audio de démarrage et d’accueil (.mp3, .wav, .ogg)',
                      )}
                    </p>
                    <p className="text-xs text-slate-400 mt-0.5">
                      {settings.welcomeAudioName
                        ? tr(
                            `Active Login Track: ${settings.welcomeAudioName}`,
                            `Piste d’accueil active : ${settings.welcomeAudioName}`,
                          )
                        : tr(
                            'Using built-in AetherPlay Futuristic Startup Sound (2:00)',
                            'Son de démarrage futuriste AetherPlay intégré (2:00)',
                          )}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      data-focusable="true"
                      data-controller-focusable="true"
                      onClick={() => {
                        const active = audioEngine.toggleStartupPreview();
                        if (active && (!settings.soundEnabled || !musicEnabled)) {
                          onUpdateSettings({ soundEnabled: true, musicEnabled: true });
                        }
                      }}
                      className={`h-9 inline-flex items-center gap-2 px-4 rounded-xl text-xs font-semibold transition-colors ${
                        startupPreviewing
                          ? 'bg-sky-500/25 border border-sky-400/50 text-sky-100'
                          : 'bg-white/10 hover:bg-white/15 border border-white/10 text-white'
                      }`}
                    >
                      {startupPreviewing ? (
                        <>
                          <Pause className="w-3.5 h-3.5" />
                          <span>{t('Stop Startup Preview')}</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-3.5 h-3.5 fill-current" />
                          <span>{t('Preview Startup Sound')}</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      data-focusable="true"
                      data-controller-focusable="true"
                      onClick={handlePickWelcomeMusic}
                      className="h-9 inline-flex items-center gap-2 px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-xs font-medium text-white transition-colors"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>{t('Choose Login Track')}</span>
                    </button>
                    {settings.welcomeAudioUrl && (
                      <button
                        type="button"
                        data-focusable="true"
                        data-controller-focusable="true"
                        onClick={() => {
                          audioEngine.playBack();
                          onUpdateSettings({ welcomeAudioUrl: '', welcomeAudioName: '' });
                        }}
                        className="h-9 inline-flex items-center gap-1.5 px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-xs text-slate-200 transition-colors"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>{t('Use Built-In Startup Sound')}</span>
                      </button>
                    )}
                  </div>
                </section>
              </div>
            )}

            {category === 'controller' && (
              <div className="space-y-5">
                <section className="p-5 rounded-2xl bg-white/[0.03] border border-white/10 flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-1 min-w-0">
                    <p className="text-sm font-semibold text-white">
                      {t('Connected Wireless / USB Controller')}
                    </p>
                    <p className="text-xs text-slate-400 truncate">
                      {gamepadConnected
                        ? `${tr('Active:', 'Actif :')} ${gamepadName || tr('Wireless Controller', 'Manette sans fil')}`
                        : t('Press any button on your controller to activate full navigation')}
                    </p>
                  </div>
                  <button
                    type="button"
                    data-focusable="true"
                    data-controller-focusable="true"
                    onClick={() => {
                      audioEngine.playConfirm();
                      toggleLayout();
                    }}
                    className="min-h-10 py-2 inline-flex items-center gap-2 px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-medium text-white transition-colors"
                  >
                    <ControllerGlyph button="confirm" layout={layout} />
                    <span>
                      {tr('Prompt Style:', 'Style d’icônes :')}{' '}
                      {layout === 'xbox'
                        ? 'A / B / X / Y'
                        : tr('Geometric Symbols', 'Symboles géométriques')}
                    </span>
                  </button>
                </section>

                <ToggleSwitch
                  label={t('Controller Dual-Rumble Vibration')}
                  description={t('Tactile micro-pulses on carousel scrolling, confirmations, and notifications over USB & Bluetooth')}
                  icon={<Vibrate className="w-4 h-4" />}
                  checked={settings.hapticsEnabled}
                  onToggle={(val) => onUpdateSettings({ hapticsEnabled: val })}
                />

                <section className="p-5 rounded-2xl bg-white/[0.03] border border-white/10 space-y-4">
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-white">
                      {tr(
                        'USB & Bluetooth HID Rumble Calibration',
                        'Calibration des vibrations USB et Bluetooth HID',
                      )}
                    </p>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      {tr(
                        'Standard XInput controllers vibrate automatically over USB and Bluetooth. For wireless HID controllers where Windows hides standard rumble, authorize Bluetooth HID output once below.',
                        'Les manettes XInput standard vibrent automatiquement en USB et Bluetooth. Pour les manettes HID sans fil dont Windows masque la vibration standard, autorisez la sortie HID Bluetooth ci-dessous.',
                      )}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      data-focusable="true"
                      disabled={pairingBtRumble}
                      onClick={async () => {
                        setPairingBtRumble(true);
                        setVibrationStatus(null);
                        try {
                          const res = await pairBluetoothController();
                          setVibrationStatus(res.message);
                          audioEngine.playConfirm();
                        } finally {
                          setPairingBtRumble(false);
                        }
                      }}
                      className="h-10 inline-flex items-center gap-2 px-4 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 disabled:opacity-50 border border-sky-400/45 text-xs font-semibold text-sky-100 transition-colors"
                    >
                      <Bluetooth className="w-4 h-4" />
                      <span>
                        {pairingBtRumble
                          ? t('Pairing Bluetooth HID...')
                          : t('Pair / Calibrate Bluetooth Rumble')}
                      </span>
                    </button>

                    <button
                      type="button"
                      data-focusable="true"
                      onClick={async () => {
                        await window.electronAPI?.focusWindow?.();
                        if (!settings.hapticsEnabled) {
                          audioEngine.playError();
                          setVibrationStatus(
                            tr(
                              'Enable Controller Vibration above first.',
                              'Activez d’abord les vibrations de la manette ci-dessus.',
                            ),
                          );
                          return;
                        }
                        const res = await pulseTestDetailed();
                        if (res.fired) audioEngine.playConfirm();
                        else audioEngine.playError();
                        setVibrationStatus(
                          res.fired
                            ? tr(
                                `Dual-rumble vibration pulse sent via ${res.transport}!`,
                                `Impulsion de vibration envoyée via ${res.transport} !`,
                              )
                            : tr(
                                'No vibration-capable controller detected. Press a controller button or pair Bluetooth HID.',
                                'Aucune manette compatible détectée. Appuyez sur un bouton ou appairez en Bluetooth HID.',
                              ),
                        );
                      }}
                      className="h-10 inline-flex items-center gap-2 px-4 rounded-xl bg-white hover:bg-slate-100 text-xs font-semibold text-[#06080D] transition-colors"
                    >
                      <Vibrate className="w-4 h-4" />
                      <span>{t('Test Controller Vibration')}</span>
                    </button>

                    {onOpenControllerTester && (
                      <button
                        type="button"
                        data-focusable="true"
                        onClick={() => {
                          audioEngine.playConfirm();
                          onOpenControllerTester();
                        }}
                        className="h-10 inline-flex items-center gap-2 px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold text-white transition-colors"
                      >
                        <Gamepad2 className="w-4 h-4 text-emerald-300" />
                        <span>{t('Open Live Controller Tester')}</span>
                      </button>
                    )}
                  </div>

                  {vibrationStatus && (
                    <p className="p-3 rounded-xl bg-sky-500/10 border border-sky-400/30 text-xs text-sky-200 leading-relaxed">
                      {vibrationStatus}
                    </p>
                  )}
                </section>

                <section className="p-5 rounded-2xl bg-white/[0.03] border border-white/10 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-semibold text-white">
                          {t('Custom Controller Button Mapping')}
                        </p>
                        <span className="px-2 py-0.5 rounded-md bg-white/10 border border-white/15 text-[11px] font-medium text-sky-200">
                          {detectedProfile.label}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-white/5 border border-white/10 text-[10px] font-mono text-slate-300">
                          {detectedProfile.isStandardMapping
                            ? tr('Standard Input', 'Entrée standard')
                            : 'DirectInput / HID'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 leading-relaxed">
                        {tr(
                          'Default shortcuts bind Start/Options to Settings and Share/View to Friends. Remap any button below — changes apply immediately across controller reconnects.',
                          'Par défaut, Start/Options ouvre les Paramètres et Share/View ouvre les Amis. Reconfigurez n’importe quel bouton ci-dessous.',
                        )}
                      </p>
                    </div>
                    <button
                      type="button"
                      data-focusable="true"
                      data-controller-focusable="true"
                      onClick={() => restoreDefaultMappings()}
                      className="h-9 inline-flex items-center gap-1.5 px-3.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-medium text-white transition-colors shrink-0"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>{t('Restore Defaults')}</span>
                    </button>
                  </div>

                  <div className="p-3.5 rounded-xl bg-[#06080D] border border-white/10 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-medium text-slate-300">
                        {tr(
                          `Detected Physical Buttons (${padButtonCount})`,
                          `Boutons physiques détectés (${padButtonCount})`,
                        )}
                      </span>
                      <span className="text-slate-400">
                        {gamepadConnected
                          ? pressedPhysicalButtons.length > 0
                            ? `${tr('Pressed:', 'Appuyé :')} ${pressedPhysicalButtons
                                .map((idx) => getPhysicalButtonLabel(idx, detectedProfile))
                                .join(', ')}`
                            : tr(
                                'Press any button to inspect physical input',
                                'Appuyez sur un bouton pour tester l’entrée physique',
                              )
                          : tr(
                              'Connect controller to test live physical inputs',
                              'Connectez une manette pour tester les entrées physiques',
                            )}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {Array.from(
                        {
                          length: Math.max(
                            Math.min(18, padButtonCount),
                            pressedPhysicalButtons.reduce((m, v) => Math.max(m, v + 1), 0),
                          ),
                        },
                        (_, idx) => {
                          const pressed = pressedPhysicalButtons.includes(idx);
                          return (
                            <span
                              key={idx}
                              className={`px-2 py-1 rounded-lg border text-[10px] font-mono transition-colors ${
                                pressed
                                  ? 'bg-sky-500/25 border-sky-400 text-sky-100'
                                  : 'bg-white/[0.03] border-white/10 text-slate-400'
                              }`}
                            >
                              #{idx}: {getPhysicalButtonLabel(idx, detectedProfile)}
                            </span>
                          );
                        },
                      )}
                    </div>
                  </div>

                  {captureActionId && (
                    <div
                      data-controller-trap="strict"
                      className="p-4 rounded-xl bg-sky-500/15 border border-sky-400/45 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="space-y-0.5">
                        <p className="text-xs font-semibold text-white">
                          {tr('Waiting for controller input for ', 'En attente d’une touche pour ')}
                          <span className="text-sky-200">
                            {getLocalizedControllerActionMeta(captureActionId, language).label}
                          </span>
                          ...
                        </p>
                        <p className="text-[11px] text-sky-100/80">
                          {tr(
                            'Press the desired physical button on your controller now (or Esc to cancel).',
                            'Appuyez maintenant sur le bouton souhaité de la manette (ou Échap pour annuler).',
                          )}
                        </p>
                      </div>
                      <button
                        type="button"
                        data-focusable="true"
                        onClick={() => {
                          audioEngine.playBack();
                          cancelButtonCapture();
                        }}
                        className="h-8 px-3 rounded-lg bg-black/40 hover:bg-black/60 border border-white/15 text-xs font-medium text-white transition-colors"
                      >
                        {t('Cancel')}
                      </button>
                    </div>
                  )}

                  {captureConflict && captureConflict.conflict.conflictingAction && (() => {
                    const localizedConflict = getLocalizedControllerActionMeta(
                      captureConflict.conflict.conflictingAction.id,
                      language,
                    );
                    return (
                    <div className="p-4 rounded-xl bg-amber-500/15 border border-amber-400/45 space-y-3">
                      <div className="space-y-1">
                        <p className="text-xs font-semibold text-amber-100">
                          {tr('Button Conflict Detected', 'Conflit de bouton détecté')}
                        </p>
                        <p className="text-xs text-amber-100/85 leading-relaxed">
                          <span className="font-semibold text-white">
                            {getPhysicalButtonLabel(
                              captureConflict.buttonIndex,
                              detectedProfile,
                            )}
                          </span>{' '}
                          {tr('is already assigned to ', 'est déjà attribué à ')}
                          <span className="font-semibold text-white">
                            {localizedConflict.label}
                          </span>
                          .
                        </p>
                        {!captureConflict.conflict.canReplaceWithoutSwap && (
                          <p className="text-[11px] text-amber-200/80">
                            {tr(
                              `Because ${localizedConflict.label} is an essential navigation or control action, it cannot be left unassigned. Use Swap Bindings to keep both accessible.`,
                              `Comme ${localizedConflict.label} est une action essentielle, il ne peut pas rester sans touche. Utilisez Échanger les touches.`,
                            )}
                          </p>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          data-focusable="true"
                          data-controller-focusable="true"
                          onClick={() => resolveMappingConflict('swap')}
                          className="h-8 px-3.5 rounded-lg bg-white hover:bg-slate-100 text-xs font-semibold text-[#06080D] transition-colors"
                        >
                          {t('Swap Bindings')}
                        </button>
                        {captureConflict.conflict.canReplaceWithoutSwap && (
                          <button
                            type="button"
                            data-focusable="true"
                            data-controller-focusable="true"
                            onClick={() => resolveMappingConflict('replace')}
                            className="h-8 px-3.5 rounded-lg bg-amber-500/25 hover:bg-amber-500/35 border border-amber-400/40 text-xs font-medium text-amber-100 transition-colors"
                          >
                            {t('Replace & Clear Other')}
                          </button>
                        )}
                        <button
                          type="button"
                          data-focusable="true"
                          data-controller-focusable="true"
                          onClick={() => resolveMappingConflict('cancel')}
                          className="h-8 px-3 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-medium text-white transition-colors"
                        >
                          {t('Cancel')}
                        </button>
                      </div>
                    </div>
                    );
                  })()}

                  {mappingError && (
                    <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-400/35 flex items-center justify-between gap-2 text-xs text-rose-200">
                      <span>{mappingError}</span>
                      <button
                        type="button"
                        onClick={clearMappingNotice}
                        className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/15 text-[11px] text-white"
                      >
                        {t('Dismiss')}
                      </button>
                    </div>
                  )}

                  <div className="space-y-4">
                    {(['Navigation', 'Core Actions', 'Launcher Shortcuts'] as const).map(
                      (groupName) => {
                        const groupActions = CONTROLLER_ACTIONS.filter(
                          (a) =>
                            a.category === groupName && a.id !== 'lt' && a.id !== 'rt',
                        );
                        const defaults = getDefaultBindingsForProfile(
                          detectedProfile.id,
                          detectedProfile.isStandardMapping,
                        );
                        const groupLabel =
                          groupName === 'Navigation'
                            ? tr('Navigation', 'Navigation')
                            : groupName === 'Core Actions'
                              ? tr('Core Actions', 'Actions principales')
                              : tr('Launcher Shortcuts', 'Raccourcis du lanceur');
                        return (
                          <div key={groupName} className="space-y-2">
                            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                              {groupLabel}
                            </p>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                              {groupActions.map((action) => {
                                const localizedAction = getLocalizedControllerActionMeta(
                                  action.id,
                                  language,
                                );
                                const boundIndex = effectiveBindings[action.id];
                                const isListening = captureActionId === action.id;
                                const isCustomized = boundIndex !== defaults[action.id];
                                return (
                                  <div
                                    key={action.id}
                                    className={`flex items-center justify-between gap-3 p-3 rounded-xl border transition-colors ${
                                      isListening
                                        ? 'bg-sky-500/15 border-sky-400/50'
                                        : 'bg-[#06080D] border-white/10'
                                    }`}
                                  >
                                    <div className="min-w-0">
                                      <div className="flex items-center gap-1.5">
                                        <p className="text-xs font-medium text-white leading-snug">
                                          {localizedAction.label}
                                        </p>
                                        {action.essential && (
                                          <span className="px-1.5 py-0.5 rounded bg-white/10 text-[9px] font-semibold uppercase tracking-wide text-slate-300 shrink-0">
                                            {t('Required')}
                                          </span>
                                        )}
                                      </div>
                                      <p className="text-[11px] text-slate-400 leading-snug mt-0.5">
                                        {localizedAction.description}
                                      </p>
                                    </div>
                                    <div className="flex items-center gap-2 shrink-0">
                                      <span
                                        className={`px-2 py-1 rounded-lg border text-[11px] font-mono whitespace-nowrap ${
                                          boundIndex === null
                                            ? 'bg-white/5 border-white/10 text-slate-500'
                                            : isCustomized
                                              ? 'bg-sky-500/20 border-sky-400/40 text-sky-100'
                                              : 'bg-white/10 border-white/15 text-slate-200'
                                        }`}
                                      >
                                        {getPhysicalButtonLabel(boundIndex, detectedProfile)}
                                      </span>
                                      <button
                                        type="button"
                                        data-focusable="true"
                                        data-controller-focusable="true"
                                        onClick={() => {
                                          if (isListening) {
                                            audioEngine.playBack();
                                            cancelButtonCapture();
                                          } else {
                                            audioEngine.playSelect();
                                            startButtonCapture(action.id);
                                          }
                                        }}
                                        className={`h-8 px-2.5 rounded-lg border text-[11px] font-medium whitespace-nowrap transition-colors ${
                                          isListening
                                            ? 'bg-sky-500/30 border-sky-300 text-white'
                                            : 'bg-white/10 hover:bg-white/15 border-white/15 text-white'
                                        }`}
                                      >
                                        {isListening ? t('Listening...') : t('Remap')}
                                      </button>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      },
                    )}
                  </div>
                </section>
              </div>
            )}

            {category === 'emulators' && (
              <EmulatorPanel
                statuses={emulatorStatuses}
                progressById={emulatorProgress}
                onInstallEmulator={async (id) => {
                  await onInstallEmulator?.(id);
                }}
                onCancelInstall={async (id) => {
                  await onCancelEmulatorInstall?.(id);
                }}
                onUninstallEmulator={async (id) => {
                  await onUninstallEmulator?.(id);
                }}
                onOpenEmulatorApp={async (id) => {
                  await onOpenEmulatorApp?.(id);
                }}
                onOpenEmulatorFolder={async (id, kind) => {
                  await onOpenEmulatorFolder?.(id, kind);
                }}
                onPickCustomExe={async (id) => {
                  await onPickCustomEmulatorExe?.(id);
                }}
                onAddConsoleGame={async (id, pickFolder) => {
                  await onAddConsoleGame?.(id, pickFolder);
                }}
                onScanConsoleFolder={async (id) => {
                  await onScanConsoleFolder?.(id);
                }}
                onAutoInstallAll={onAutoInstallAllEmulators}
              />
            )}

            {category === 'account' && (
              <div className="space-y-6">
                <section className="p-5 rounded-2xl bg-white/[0.03] border border-white/10 flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="w-11 h-11 rounded-full overflow-hidden border border-white/20 bg-[#06080D] flex items-center justify-center shrink-0">
                      <AvatarMedia
                        src={profile?.avatarUrl}
                        isVideo={profile?.avatarIsVideo}
                        alt={profile?.username || 'Account'}
                        fallbackText={profile?.username}
                        accentColor={profile?.accentColor}
                        fallbackNode={<UserCheck className="w-5 h-5 text-sky-300" />}
                      />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-white truncate">
                        {profile
                          ? `${profile.username} ${profile.tagCode}`
                          : tr('No Active Profile', 'Aucun profil actif')}
                      </p>
                      <p className="text-xs text-slate-400 truncate">
                        {profile?.email ||
                          tr(
                            'Return to account switcher or manage session',
                            'Revenir au sélecteur de compte ou gérer la session',
                          )}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    data-focusable="true"
                    data-controller-focusable="true"
                    onClick={onSwitchAccount}
                    className="h-9 px-4 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-medium text-white transition-colors"
                  >
                    {t('Switch Aether Account')}
                  </button>
                </section>

                <form
                  ref={apiVaultRef}
                  onSubmit={handleSaveApiKeys}
                  className="p-5 rounded-2xl bg-white/[0.03] border border-white/10 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-semibold text-white">
                        {t('Encrypted API Vault & Steam Sync')}
                      </h3>
                      <p className="text-xs text-slate-400 mt-0.5">
                        {t('Encrypted on disk with Windows DPAPI safeStorage')}
                      </p>
                    </div>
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
                          ? `${tr('Steam Linked', 'Steam lié')} • ${steamSync.personaName}`
                          : tr('Steam Not Linked', 'Steam non lié')}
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

                  <div className="p-4 rounded-2xl bg-sky-500/10 border border-sky-400/30 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-0.5 min-w-0">
                      <p className="text-xs font-semibold text-white">
                        {t('1-Click Steam Account Link')}
                      </p>
                      <p className="text-[11px] text-slate-300">
                        {t('Auto-detects SteamID64 from Windows & captures your Web API key')}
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
                          audioEngine.playError();
                          setSavedError(
                            tr(
                              'Guided Steam sign-in runs inside the Windows 11 Electron app.',
                              'La connexion Steam guidée fonctionne dans l’application Windows 11.',
                            ),
                          );
                          return;
                        }
                        try {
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
                            audioEngine.playConfirm();
                            setSavedNotice(
                              tr(
                                `Steam Connected! Encrypted API Key${
                                  res.steamId64 ? ` & SteamID64 (${res.steamId64})` : ''
                                } saved and synced.`,
                                `Steam connecté ! Clé API chiffrée${
                                  res.steamId64 ? ` et SteamID64 (${res.steamId64})` : ''
                                } enregistrés et synchronisés.`,
                              ),
                            );
                          } else if (res?.cancelled) {
                            setSavedNotice(
                              res.steamId64
                                ? tr(
                                    `Detected SteamID64 (${res.steamId64}). Sign-in window closed before key capture.`,
                                    `SteamID64 détecté (${res.steamId64}). Fenêtre fermée avant récupération de la clé.`,
                                  )
                                : tr(
                                    'Steam sign-in window closed before capturing key.',
                                    'Fenêtre de connexion Steam fermée avant récupération de la clé.',
                                  ),
                            );
                          }
                        } catch (err) {
                          audioEngine.playError();
                          setSavedError(
                            err instanceof Error
                              ? err.message
                              : tr('Unable to connect Steam.', 'Impossible de connecter Steam.'),
                          );
                        }
                      }}
                      className="h-9 inline-flex items-center gap-2 px-4 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-xs font-semibold text-[#06080D] shadow-lg cursor-pointer transition-colors"
                    >
                      <SteamIconSvg className="w-4 h-4" />
                      <span>
                        {connectingSteam
                          ? t('Waiting for Steam...')
                          : steamSync?.linked
                            ? t('Reconnect Steam')
                            : t('Connect Steam Account')}
                      </span>
                    </button>
                  </div>

                  <div className="space-y-3">
                    <div className="space-y-1.5">
                      <label htmlFor="sgdb-key" className="block text-xs text-slate-300">
                        {tr(
                          'SteamGridDB API Key (Vertical 600×900 & Hero Art)',
                          'Clé API SteamGridDB (jaquettes 600×900 et fonds)',
                        )}
                      </label>
                      <input
                        id="sgdb-key"
                        type="password"
                        value={steamGridKey}
                        onChange={(e) => setSteamGridKey(e.target.value)}
                        placeholder={tr(
                          'Enter SteamGridDB Bearer API Key...',
                          'Entrez la clé API Bearer SteamGridDB...',
                        )}
                        className="w-full h-10 bg-[#06080D] border border-white/15 rounded-xl px-3.5 text-xs font-mono text-white"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <label htmlFor="steam-web-key" className="block text-xs text-slate-300">
                          {t('Steam Web API Key')}
                        </label>
                        <input
                          id="steam-web-key"
                          type="password"
                          value={steamWebKey}
                          onChange={(e) => setSteamWebKey(e.target.value)}
                          placeholder={tr(
                            'Enter Steam Web API Key...',
                            'Entrez la clé API Web Steam...',
                          )}
                          className="w-full h-10 bg-[#06080D] border border-white/15 rounded-xl px-3.5 text-xs font-mono text-white"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label htmlFor="steam-id64" className="block text-xs text-slate-300">
                          {t('Default SteamID64 (17 digits)')}
                        </label>
                        <input
                          id="steam-id64"
                          type="text"
                          value={steamId64}
                          onChange={(e) => setSteamId64(e.target.value)}
                          placeholder="76561198000000000"
                          className="w-full h-10 bg-[#06080D] border border-white/15 rounded-xl px-3.5 text-xs font-mono text-white"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <label htmlFor="giphy-key" className="block text-xs text-slate-300">
                          {tr('GIPHY API Key (Optional Override)', 'Clé API GIPHY (facultative)')}
                        </label>
                        <input
                          id="giphy-key"
                          type="password"
                          value={giphyKey}
                          onChange={(e) => setGiphyKey(e.target.value)}
                          placeholder={tr('Built-in search if empty...', 'Recherche intégrée si vide...')}
                          className="w-full h-10 bg-[#06080D] border border-white/15 rounded-xl px-3.5 text-xs font-mono text-white"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label htmlFor="tenor-key" className="block text-xs text-slate-300">
                          {tr('Tenor v2 API Key (Optional Override)', 'Clé API Tenor v2 (facultative)')}
                        </label>
                        <input
                          id="tenor-key"
                          type="password"
                          value={tenorKey}
                          onChange={(e) => setTenorKey(e.target.value)}
                          placeholder={tr('Built-in search if empty...', 'Recherche intégrée si vide...')}
                          className="w-full h-10 bg-[#06080D] border border-white/15 rounded-xl px-3.5 text-xs font-mono text-white"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 pt-1">
                    <button
                      type="submit"
                      data-focusable="true"
                      disabled={savingKeys}
                      className="h-9 px-5 rounded-xl bg-white hover:bg-slate-100 disabled:opacity-50 text-xs font-semibold text-[#06080D] inline-flex items-center gap-2 transition-colors"
                    >
                      {savingKeys && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                      <span>{savingKeys ? t('Saving Keys...') : t('Save Encrypted Keys')}</span>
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
                              audioEngine.playConfirm();
                              setSavedNotice(
                                tr(
                                  `Synced Steam: ${res.personaName} · ${res.ownedGames.length} games, ${res.trophyTotals.unlockedCount} achievements.`,
                                  `Steam synchronisé : ${res.personaName} · ${res.ownedGames.length} jeux, ${res.trophyTotals.unlockedCount} succès.`,
                                ),
                              );
                            }
                          } catch (err) {
                            audioEngine.playError();
                            setSavedError(
                              err instanceof Error
                                ? err.message
                                : tr('Steam sync failed.', 'Échec de la synchronisation Steam.'),
                            );
                          }
                        }}
                        className="h-9 inline-flex items-center gap-2 px-4 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 disabled:opacity-50 border border-sky-400/40 text-xs font-semibold text-sky-100 transition-colors"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${syncingSteam ? 'animate-spin' : ''}`}
                        />
                        <span>
                          {syncingSteam ? t('Syncing Steam...') : t('Sync Steam Trophies & Games')}
                        </span>
                      </button>
                    )}
                  </div>
                </form>

                {/* Discord Rich Presence */}
                <section className="p-5 rounded-2xl bg-white/[0.03] border border-white/10 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-semibold text-white">
                        {t('Discord Rich Presence')}
                      </h3>
                      <p className="text-xs text-slate-400 mt-0.5">
                        {t('Broadcast the game you are playing and elapsed session time to your Discord profile')}
                      </p>
                    </div>
                    <span
                      className={`text-xs font-medium ${
                        discordStatus?.connected
                          ? 'text-emerald-300'
                          : settings.discordRpcEnabled === false
                            ? 'text-slate-400'
                            : 'text-sky-300'
                      }`}
                    >
                      {isElectronRuntime()
                        ? discordStatus?.statusText || tr('Checking Discord client...', 'Vérification du client Discord...')
                        : tr('Windows Desktop App Only', 'Application bureau Windows uniquement')}
                    </span>
                  </div>

                  <ToggleSwitch
                    label={t('Enable Discord Rich Presence')}
                    description={t('Connects directly to your running Discord desktop app over local IPC')}
                    checked={settings.discordRpcEnabled !== false}
                    onToggle={(val) => {
                      setDiscordSaveNote(null);
                      onUpdateSettings({ discordRpcEnabled: val });
                    }}
                  />

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <ToggleSwitch
                      label={t('Share Library Browsing')}
                      description={t('Show when browsing titles in AetherPlay')}
                      checked={settings.discordRpcShowBrowsing !== false}
                      disabled={settings.discordRpcEnabled === false}
                      onToggle={(val) => onUpdateSettings({ discordRpcShowBrowsing: val })}
                    />
                    <ToggleSwitch
                      label={t('Show Elapsed Timer')}
                      description={t('Display active session timer on Discord')}
                      checked={settings.discordRpcShowElapsed !== false}
                      disabled={settings.discordRpcEnabled === false}
                      onToggle={(val) => onUpdateSettings({ discordRpcShowElapsed: val })}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label htmlFor="discord-client-id" className="block text-xs text-slate-300">
                        {tr('Discord Application Client ID (Snowflake)', 'ID d’application Discord (Snowflake)')}
                      </label>
                      {isElectronRuntime() ? (
                        <button
                          type="button"
                          onClick={() =>
                            void window.electronAPI?.openExternal?.(
                              'https://discord.com/developers/applications',
                            )
                          }
                          className="text-[11px] text-sky-300 hover:text-sky-200 underline underline-offset-2"
                        >
                          {t('Open Discord Developer Portal')}
                        </button>
                      ) : (
                        <a
                          href="https://discord.com/developers/applications"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[11px] text-sky-300 hover:text-sky-200 underline underline-offset-2"
                        >
                          {t('Open Discord Developer Portal')}
                        </a>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        id="discord-client-id"
                        type="text"
                        value={discordClientIdInput}
                        onChange={(e) => setDiscordClientIdInput(e.target.value)}
                        placeholder={tr(
                          'e.g. 1234567890123456789 (17–22 digits)',
                          'ex. 1234567890123456789 (17 à 22 chiffres)',
                        )}
                        className="flex-1 min-w-[220px] h-10 bg-[#06080D] border border-white/15 rounded-xl px-3.5 text-xs font-mono text-white"
                      />
                      <button
                        type="button"
                        data-focusable="true"
                        onClick={() => {
                          const trimmed = discordClientIdInput.trim();
                          if (trimmed && !/^\d{17,22}$/.test(trimmed)) {
                            audioEngine.playError();
                            setDiscordSaveNote(
                              tr(
                                'Discord Application ID must be 17 to 22 digits (numbers only).',
                                'L’ID d’application Discord doit comporter 17 à 22 chiffres.',
                              ),
                            );
                            return;
                          }
                          audioEngine.playConfirm();
                          onUpdateSettings({ discordClientId: trimmed });
                          setDiscordSaveNote(
                            trimmed
                              ? tr(
                                  'Discord Application ID saved and connecting.',
                                  'ID d’application Discord enregistré, connexion en cours.',
                                )
                              : tr('Discord Application ID cleared.', 'ID d’application Discord effacé.'),
                          );
                        }}
                        className="h-10 px-4 rounded-xl bg-white hover:bg-slate-100 text-xs font-semibold text-[#06080D] transition-colors shrink-0"
                      >
                        {t('Save ID')}
                      </button>
                    </div>
                    <p className="text-[11px] text-slate-400">
                      {tr(
                        'Create an app named "AetherPlay" in the Discord Developer Portal and copy its Application ID here.',
                        'Créez une application nommée « AetherPlay » sur le portail développeur Discord et collez son ID ici.',
                      )}
                    </p>
                  </div>

                  {discordSaveNote && (
                    <p className="p-3 rounded-xl bg-sky-500/12 border border-sky-400/35 text-xs text-sky-200">
                      {discordSaveNote}
                    </p>
                  )}

                  {/* Discord Profile Activity Preview */}
                  <div className="p-3.5 rounded-xl bg-[#070A12] border border-white/10 space-y-2">
                    <p className="text-[11px] font-semibold text-slate-300">
                      {t('Discord Activity Preview')}
                    </p>
                    <div className="flex items-center gap-3">
                      <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-sky-500/30 to-indigo-600/30 border border-sky-400/35 flex items-center justify-center shrink-0">
                        <Gamepad2 className="w-5 h-5 text-sky-200" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-white truncate">
                          AetherPlay
                        </p>
                        <p className="text-xs text-slate-300 truncate">
                          {discordStatus?.currentDetails ||
                            (settings.discordRpcEnabled === false
                              ? tr('Rich Presence Disabled', 'Rich Presence désactivé')
                              : settings.discordRpcShowBrowsing !== false
                                ? tr('Browsing Library · AetherPlay', 'Parcourt la bibliothèque · AetherPlay')
                                : tr('Playing Active Game', 'Joue au jeu actif'))}
                        </p>
                        <p className="text-[11px] text-slate-400 truncate tabular-nums">
                          {discordStatus?.currentState ||
                            `${profile?.username || tr('Player', 'Joueur')} · ${tr('AetherPlay Console', 'Console AetherPlay')}`}
                          {settings.discordRpcShowElapsed !== false
                            ? tr(' · 00:01 elapsed', ' · 00:01 écoulé')
                            : ''}
                        </p>
                      </div>
                    </div>
                  </div>
                </section>

                <section className="p-5 rounded-2xl bg-rose-500/10 border border-rose-400/30 space-y-3">
                  <h3 className="text-sm font-semibold text-rose-200">
                    {t('Delete Aether Account & Local Vault')}
                  </h3>
                  <p className="text-xs text-rose-100/80 leading-relaxed">
                    {tr(
                      'Permanently deletes your Aether Account, profile, trophies, friends, and all chat messages from cloud and local ',
                      'Supprime définitivement votre compte Aether, votre profil, vos trophées, vos amis et tous vos messages du cloud et du dossier local ',
                    )}
                    <code className="font-mono">%APPDATA%</code>.
                  </p>

                  <button
                    type="button"
                    data-focusable="true"
                    data-controller-focusable="true"
                    onClick={() => {
                      audioEngine.playConfirm();
                      setDeleteError(null);
                      setConfirmDelete(true);
                    }}
                    className="h-9 inline-flex items-center gap-1.5 px-4 rounded-xl bg-rose-600/80 hover:bg-rose-500 border border-rose-400/45 text-xs font-semibold text-white transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{t('Delete Aether Account')}</span>
                  </button>
                </section>
              </div>
            )}

            {category === 'system' && (
              <div className="space-y-5">
                <section className="p-5 rounded-2xl bg-white/[0.03] border border-white/10 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-semibold text-white">
                        {t('AetherPlay System Software')}
                      </h3>
                      <p className="text-xs text-slate-400 mt-0.5">
                        {tr('Installed Version:', 'Version installée :')}{' '}
                        <span className="font-mono text-white font-semibold">
                          {formatDisplayVersion(updaterState?.currentVersion || APP_VERSION)}
                        </span>
                      </p>
                    </div>
                    <span className="px-2.5 py-1 rounded-lg bg-white/10 border border-white/15 text-[11px] font-mono text-sky-300">
                      github.com/artorias-7s/AetherPlay
                    </span>
                  </div>

                  {updaterState?.status === 'downloading' && (
                    <div className="p-3.5 rounded-xl bg-sky-500/15 border border-sky-400/35 space-y-2">
                      <div className="flex items-center justify-between text-xs text-sky-100 font-medium">
                        <span>
                          {tr('Downloading System Update ', 'Téléchargement de la mise à jour ')}
                          {updaterState.latestVersion
                            ? formatDisplayVersion(updaterState.latestVersion)
                            : ''}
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
                          {tr('System Update ', 'Mise à jour système ')}
                          {updaterState.latestVersion
                            ? `${formatDisplayVersion(updaterState.latestVersion)} `
                            : ''}
                          {tr('Ready', 'prête')}
                        </p>
                        <p className="text-emerald-200/80 mt-0.5">
                          {updaterState.restartCountdown !== null
                            ? tr(
                                `Restarting silently and relaunching in ${updaterState.restartCountdown}s...`,
                                `Redémarrage silencieux et relance dans ${updaterState.restartCountdown} s...`,
                              )
                            : tr(
                                'Click Restart Now to apply update silently.',
                                'Cliquez sur Redémarrer maintenant pour appliquer la mise à jour.',
                              )}
                        </p>
                      </div>
                      <button
                        type="button"
                        data-focusable="true"
                        data-controller-focusable="true"
                        onClick={() => onRestartAndInstall?.()}
                        className="h-9 inline-flex items-center gap-1.5 px-4 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-xs font-semibold text-[#06080D]"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{t('Restart Now')}</span>
                      </button>
                    </div>
                  )}

                  {updaterState?.status === 'available' && (
                    <div className="p-3.5 rounded-xl bg-sky-500/15 border border-sky-400/40 flex flex-wrap items-center justify-between gap-3">
                      <div className="text-xs text-sky-100">
                        <p className="font-semibold">
                          {tr(
                            `Update ${formatDisplayVersion(updaterState.latestVersion || APP_VERSION)} Available`,
                            `Mise à jour ${formatDisplayVersion(updaterState.latestVersion || APP_VERSION)} disponible`,
                          )}
                        </p>
                        <p className="text-sky-200/80 mt-0.5">
                          {updaterState.message ||
                            tr(
                              'A newer AetherPlay release is available on GitHub Releases.',
                              'Une version plus récente d’AetherPlay est disponible sur GitHub Releases.',
                            )}
                        </p>
                      </div>
                      {isElectronRuntime() && window.electronAPI?.openExternal ? (
                        <button
                          type="button"
                          data-focusable="true"
                          data-controller-focusable="true"
                          onClick={() =>
                            void window.electronAPI?.openExternal?.(
                              updaterState.releaseUrl || GITHUB_RELEASES_PAGE_URL,
                            )
                          }
                          className="h-9 inline-flex items-center gap-1.5 px-4 rounded-xl bg-sky-400 hover:bg-sky-300 text-xs font-semibold text-[#06080D]"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>{t('Open Release')}</span>
                        </button>
                      ) : (
                        <a
                          href={updaterState.releaseUrl || GITHUB_RELEASES_PAGE_URL}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-focusable="true"
                          data-controller-focusable="true"
                          className="h-9 inline-flex items-center gap-1.5 px-4 rounded-xl bg-sky-400 hover:bg-sky-300 text-xs font-semibold text-[#06080D]"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>{t('Open Release')}</span>
                        </a>
                      )}
                    </div>
                  )}

                  {updaterState?.message &&
                    updaterState.status !== 'downloading' &&
                    updaterState.status !== 'downloaded' &&
                    updaterState.status !== 'available' && (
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
                      {tr(
                        'Updates install silently without setup wizards and relaunch AetherPlay automatically when ready.',
                        'Les mises à jour s’installent silencieusement sans assistant et relancent AetherPlay automatiquement.',
                      )}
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
                      className="h-9 inline-flex items-center gap-2 px-4 rounded-xl bg-white hover:bg-slate-100 disabled:opacity-50 text-xs font-semibold text-[#06080D] transition-colors"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${
                          updaterState?.status === 'checking' ? 'animate-spin' : ''
                        }`}
                      />
                      <span>
                        {updaterState?.status === 'checking'
                          ? t('Checking GitHub...')
                          : t('Check for System Update')}
                      </span>
                    </button>
                  </div>
                </section>

                <ToggleSwitch
                  label={t('Launch AetherPlay at PC Startup')}
                  description={
                    autoStartSupported || !isElectronRuntime()
                      ? tr(
                          'Automatically start AetherPlay in console mode when Windows boots.',
                          'Démarrer automatiquement AetherPlay en mode console au lancement de Windows.',
                        )
                      : tr(
                          'Packaged Windows build registers startup automatically; preference is saved for release builds.',
                          'La version packagée Windows enregistre le démarrage automatique ; la préférence est conservée.',
                        )
                  }
                  disabled={autoStartBusy}
                  checked={autoStartEnabledState}
                  onToggle={async (nextVal) => {
                    setAutoStartBusy(true);
                    try {
                      const res = await setAutoStartEnabled(nextVal);
                      setAutoStartEnabledState(Boolean(res.enabled));
                      setAutoStartSupported(Boolean(res.supported));
                      onUpdateSettings({ autoStartOnBoot: Boolean(res.enabled) });
                    } finally {
                      setAutoStartBusy(false);
                    }
                  }}
                />

                <section className="p-5 rounded-2xl bg-white/[0.03] border border-white/10 flex flex-wrap items-center justify-between gap-3">
                  <div className="max-w-md space-y-1">
                    <p className="text-sm font-semibold text-white">{t('Power & Exit')}</p>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      {tr(
                        'Cleanly disconnect Aether presence, leave active voice rooms, and close AetherPlay to Windows.',
                        'Déconnecte proprement votre statut Aether, quitte les salons vocaux et ferme AetherPlay.',
                      )}
                    </p>
                  </div>
                  <button
                    type="button"
                    data-focusable="true"
                    data-controller-focusable="true"
                    onClick={() => {
                      audioEngine.playBack();
                      void onExitApp?.();
                    }}
                    className="h-9 inline-flex items-center gap-2 px-4 rounded-xl bg-rose-600/80 hover:bg-rose-500 border border-rose-400/45 text-xs font-semibold text-white transition-colors"
                  >
                    <Power className="w-3.5 h-3.5" />
                    <span>{t('Close AetherPlay')}</span>
                  </button>
                </section>
              </div>
            )}

            {category === 'about' && (
              <div className="space-y-5">
                <section className="p-5 rounded-2xl bg-white/[0.03] border border-white/10 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="font-display text-base font-semibold text-white">
                        AetherPlay
                      </h3>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Version{' '}
                        <span className="font-mono text-white font-semibold">
                          {formatDisplayVersion(updaterState?.currentVersion || APP_VERSION)}
                        </span>
                      </p>
                    </div>
                    <span className="px-2.5 py-1 rounded-lg bg-white/10 border border-white/15 text-[11px] font-mono text-sky-300">
                      github.com/artorias-7s/AetherPlay
                    </span>
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    {tr(
                      'High-FPS desktop game launcher featuring a controller-driven 3D showcase, dynamic theme art, encrypted local API storage, Steam library syncing, and real-time social chat & WebRTC voice rooms with multi-resolution screen sharing.',
                      'Lanceur de jeux PC fluide piloté à la manette avec vitrine 3D, thèmes dynamiques, coffre API local chiffré, synchronisation Steam, messagerie temps réel et salons vocaux WebRTC avec partage d’écran multi-résolution.',
                    )}
                  </p>
                </section>

                <section className="p-5 rounded-2xl bg-white/[0.03] border border-white/15 space-y-2">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                    {t('Independence & Trademark Notice')}
                  </h4>
                  <p className="text-xs text-slate-200 leading-relaxed">
                    {tr(
                      'AetherPlay is an independent PC game launcher and is not affiliated with or endorsed by any console manufacturer or storefront.',
                      'AetherPlay est un lanceur de jeux PC indépendant, sans affiliation ni approbation de la part de fabricants de consoles ou de boutiques tierces.',
                    )}
                  </p>
                </section>
              </div>
            )}

            {category === 'admin' && isStaff && <AdminPanel />}
          </div>
        </div>

        <div className="px-6 py-3 border-t border-white/10 bg-[#060911] flex items-center justify-between text-xs text-slate-400 shrink-0">
          <div className="flex items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <ControllerGlyph button="confirm" layout={layout} />
              <span>{t('Toggle / Edit')}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <ControllerGlyph button="dpad" layout={layout} />
              <span>{t('Navigate & Sliders')}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <ControllerGlyph button="back" layout={layout} />
              <span>{t('Close')}</span>
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-4 rounded-xl bg-white/10 hover:bg-white/20 border border-white/10 text-xs font-medium text-white transition-colors"
          >
            {t('Done')}
          </button>
        </div>
      </div>

      {confirmDelete && (
        <div
          data-controller-scope="modal"
          data-controller-trap="strict"
          data-scope-id="settings-delete-confirm"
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
                  {tr('Delete Aether Account?', 'Supprimer le compte Aether ?')}
                </h3>
                <p
                  id="delete-account-dialog-desc"
                  className="text-xs text-slate-300 leading-relaxed"
                >
                  {tr(
                    'This will permanently delete your Aether Account, profile, trophies, friends, and all chat messages. This cannot be undone.',
                    'Cette action supprimera définitivement votre compte Aether, votre profil, vos trophées, vos amis et tous vos messages. Cette opération est irréversible.',
                  )}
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
                className="h-9 px-4 rounded-xl bg-white/10 hover:bg-white/20 disabled:opacity-45 text-xs font-medium text-white transition-colors"
              >
                {t('Cancel')}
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
                        : tr(
                            'Unable to delete account right now. Please try again.',
                            'Impossible de supprimer le compte pour le moment. Veuillez réessayer.',
                          ),
                    );
                    setDeletingAccount(false);
                  }
                }}
                className="h-9 inline-flex items-center gap-1.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-xs font-semibold text-white shadow-lg transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>
                  {deletingAccount
                    ? tr('Deleting Account...', 'Suppression du compte...')
                    : tr('Confirm Permanent Deletion', 'Confirmer la suppression définitive')}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
