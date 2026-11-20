import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Gamepad2,
  Music,
  Play,
  RotateCcw,
  Settings,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { ControllerGlyph } from './components/ControllerGlyph';
import { ControllerGuideModal } from './components/ControllerGuideModal';
import { LauncherStage } from './components/LauncherStage';
import { MusicPickerModal } from './components/MusicPickerModal';
import { ProfileSwitchModal } from './components/ProfileSwitchModal';
import { buildRomLauncherGame, SettingsModal } from './components/SettingsModal';
import {
  ProfileAvatar,
  StartupFlow,
  StartupStep,
} from './components/StartupFlow';
import { useController, useControllerScopeActions } from './context/ControllerContext';
import { DEFAULT_SETTINGS, INITIAL_GAMES } from './data/mockLibrary';
import { useLauncherInput } from './hooks/useLauncherInput';
import {
  CategoryFilter,
  EmulatorConfig,
  GamePlatform,
  LauncherGame,
  LauncherSettings,
  MusicTrackPreset,
  UserProfile,
} from './types/launcher';
import { launcherAudio, MUSIC_PRESET_LABELS } from './utils/soundEffects';

const CATEGORY_TABS: { id: CategoryFilter; label: string }[] = [
  { id: 'all', label: 'All Games' },
  { id: 'steam', label: 'Steam' },
  { id: 'epic', label: 'Epic Games' },
  { id: 'emulator', label: 'Emulators' },
];

const SETTINGS_STORAGE_KEY = 'aetherplay_settings_v1';
const PROFILES_STORAGE_KEY = 'aetherplay_profiles_v1';
const MUSIC_PRESET_STORAGE_KEY = 'aetherplay_music_preset_v1';

function loadSavedSettings(): LauncherSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function loadSavedProfiles(): UserProfile[] {
  try {
    const raw = localStorage.getItem(PROFILES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((p) => ({
      ...p,
      tag: p.tag || '#0001',
      totalPlaytime: typeof p.totalPlaytime === 'number' ? p.totalPlaytime : 0,
      favoriteGenre: p.favoriteGenre || 'Action RPG',
    }));
  } catch {
    return [];
  }
}

function loadSavedMusicPreset(): MusicTrackPreset {
  try {
    const raw = localStorage.getItem(MUSIC_PRESET_STORAGE_KEY);
    if (
      raw === 'ambient' ||
      raw === 'synthwave' ||
      raw === 'lofi' ||
      raw === 'orchestral'
    ) {
      return raw;
    }
    return 'ambient';
  } catch {
    return 'ambient';
  }
}

function formatPlatformLabel(platform: GamePlatform, emulatorName?: string): string {
  if (platform === 'steam') return 'Steam';
  if (platform === 'epic') return 'Epic Games';
  return emulatorName || 'Emulator';
}

export default function App() {
  const [games, setGames] = useState<LauncherGame[]>(INITIAL_GAMES);
  const [profiles, setProfiles] = useState<UserProfile[]>(loadSavedProfiles);
  const [activeProfile, setActiveProfile] = useState<UserProfile | null>(null);
  const [startupStep, setStartupStep] = useState<StartupStep>('splash');

  const [activeCategory, setActiveCategory] = useState<CategoryFilter>('all');
  const [selectedId, setSelectedId] = useState<string>(INITIAL_GAMES[0].id);
  const [inspectRotation, setInspectRotation] = useState({ x: 0, y: 0 });
  const [settings, setSettings] = useState<LauncherSettings>(loadSavedSettings);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [musicModalOpen, setMusicModalOpen] = useState(false);
  const [controllerGuideOpen, setControllerGuideOpen] = useState(false);

  const [musicPreset, setMusicPreset] = useState<MusicTrackPreset>(loadSavedMusicPreset);
  const [customTrackName, setCustomTrackName] = useState<string | null>(null);
  const [customTrackUrl, setCustomTrackUrl] = useState<string | null>(null);
  const [launchedGame, setLaunchedGame] = useState<LauncherGame | null>(null);

  const { gamepadConnected, gamepadName, layout, toggleLayout } = useController();

  useEffect(() => {
    launcherAudio.setEnabled(settings.soundEnabled);
  }, [settings.soundEnabled]);

  useEffect(() => {
    launcherAudio.setMusicPreset(musicPreset, customTrackUrl);
    if (musicPreset !== 'custom') {
      try {
        localStorage.setItem(MUSIC_PRESET_STORAGE_KEY, musicPreset);
      } catch {
        // Ignore storage error
      }
    }
  }, [musicPreset, customTrackUrl]);

  useEffect(() => {
    if (startupStep === 'splash') {
      launcherAudio.setMusicScene('splash');
    } else if (startupStep === 'profile') {
      launcherAudio.setMusicScene('profile');
    } else {
      launcherAudio.setMusicScene('menu');
    }
  }, [startupStep]);

  useEffect(() => {
    return () => {
      if (customTrackUrl) {
        URL.revokeObjectURL(customTrackUrl);
      }
    };
  }, [customTrackUrl]);

  const persistProfiles = useCallback((next: UserProfile[]) => {
    setProfiles(next);
    try {
      localStorage.setItem(PROFILES_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const handleFinishSplash = useCallback(() => {
    setStartupStep((prev) => (prev === 'splash' ? 'profile' : prev));
  }, []);

  const handleCreateProfile = useCallback(
    (profile: UserProfile) => {
      launcherAudio.unlockAndResume();
      launcherAudio.playCategorySwitch();
      persistProfiles([profile, ...profiles]);
      setActiveProfile(profile);
      setStartupStep('platform');
    },
    [persistProfiles, profiles],
  );

  const handleSelectProfileAndContinue = useCallback((profile: UserProfile) => {
    launcherAudio.unlockAndResume();
    launcherAudio.playCategorySwitch();
    setActiveProfile(profile);
    setStartupStep('platform');
  }, []);

  const handleSwitchProfileInModal = useCallback((profile: UserProfile) => {
    launcherAudio.playCategorySwitch();
    setActiveProfile(profile);
    setProfileModalOpen(false);
  }, []);

  const handleDeleteProfile = useCallback(
    (profileId: string) => {
      const remaining = profiles.filter((p) => p.id !== profileId);
      persistProfiles(remaining);
      if (activeProfile?.id === profileId) {
        setActiveProfile(remaining[0] ?? null);
      }
    },
    [activeProfile, persistProfiles, profiles],
  );

  const handleChoosePlatform = useCallback(
    (platform: CategoryFilter) => {
      launcherAudio.unlockAndResume();
      launcherAudio.playLaunch();
      setActiveCategory(platform);
      setInspectRotation({ x: 0, y: 0 });
      const pool =
        platform === 'all' ? games : games.filter((g) => g.platform === platform);
      if (pool.length > 0) {
        setSelectedId(pool[0].id);
      }
      setStartupStep('launcher');
    },
    [games],
  );

  const filteredGames = useMemo(() => {
    if (activeCategory === 'all') return games;
    return games.filter((g) => g.platform === activeCategory);
  }, [games, activeCategory]);

  const selectedIndex = useMemo(() => {
    const idx = filteredGames.findIndex((g) => g.id === selectedId);
    return idx >= 0 ? idx : 0;
  }, [filteredGames, selectedId]);

  const selectedGame = filteredGames[selectedIndex] ?? filteredGames[0] ?? null;

  const selectByIndex = useCallback(
    (nextIndex: number) => {
      if (filteredGames.length === 0) return;
      const clamped = Math.max(0, Math.min(filteredGames.length - 1, nextIndex));
      const target = filteredGames[clamped];
      if (target && target.id !== selectedId) {
        setSelectedId(target.id);
        setInspectRotation({ x: 0, y: 0 });
        launcherAudio.playNavigate();
      }
    },
    [filteredGames, selectedId],
  );

  const handlePrev = useCallback(() => {
    selectByIndex(selectedIndex - 1);
  }, [selectByIndex, selectedIndex]);

  const handleNext = useCallback(() => {
    selectByIndex(selectedIndex + 1);
  }, [selectByIndex, selectedIndex]);

  const handleCategoryChange = useCallback(
    (cat: CategoryFilter) => {
      if (cat === activeCategory) return;
      setActiveCategory(cat);
      setInspectRotation({ x: 0, y: 0 });
      launcherAudio.playCategorySwitch();

      const nextPool = cat === 'all' ? games : games.filter((g) => g.platform === cat);
      if (nextPool.length > 0 && !nextPool.some((g) => g.id === selectedId)) {
        setSelectedId(nextPool[0].id);
      }
    },
    [activeCategory, games, selectedId],
  );

  const handleCycleCategory = useCallback(
    (dir: -1 | 1) => {
      const idx = CATEGORY_TABS.findIndex((t) => t.id === activeCategory);
      const nextIdx = (idx + dir + CATEGORY_TABS.length) % CATEGORY_TABS.length;
      handleCategoryChange(CATEGORY_TABS[nextIdx].id);
    },
    [activeCategory, handleCategoryChange],
  );

  const handleInspectChange = useCallback((dx: number, dy: number) => {
    setInspectRotation((prev) => ({
      x: Math.max(-0.55, Math.min(0.55, prev.x + dy)),
      y: prev.y + dx,
    }));
  }, []);

  const handleResetInspect = useCallback(() => {
    setInspectRotation({ x: 0, y: 0 });
  }, []);

  const handleLaunchGame = useCallback(() => {
    if (!selectedGame) return;
    launcherAudio.playLaunch();
    setLaunchedGame(selectedGame);

    setGames((prev) =>
      prev.map((g) =>
        g.id === selectedGame.id
          ? { ...g, playtimeHours: Number((g.playtimeHours + 0.5).toFixed(1)) }
          : g,
      ),
    );
    if (activeProfile) {
      const updatedProfile: UserProfile = {
        ...activeProfile,
        totalPlaytime: Number((activeProfile.totalPlaytime + 0.5).toFixed(1)),
      };
      setActiveProfile(updatedProfile);
      persistProfiles(
        profiles.map((p) => (p.id === updatedProfile.id ? updatedProfile : p)),
      );
    }
  }, [activeProfile, persistProfiles, profiles, selectedGame]);

  const handleToggleSettings = useCallback(() => {
    setSettingsOpen((prev) => {
      launcherAudio.playModalToggle(!prev);
      return !prev;
    });
  }, []);

  const handleSaveSettings = useCallback((next: LauncherSettings) => {
    setSettings(next);
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const handleAddEmulatorRom = useCallback(
    (emulator: EmulatorConfig, romFilename: string) => {
      const newGame = buildRomLauncherGame(emulator, romFilename);
      setGames((prev) => [newGame, ...prev]);
      setActiveCategory('all');
      setSelectedId(newGame.id);
      setInspectRotation({ x: 0, y: 0 });
    },
    [],
  );

  const handleToggleSound = useCallback(() => {
    launcherAudio.unlockAndResume();
    const next = { ...settings, soundEnabled: !settings.soundEnabled };
    handleSaveSettings(next);
  }, [handleSaveSettings, settings]);

  const handleSelectMusicPreset = useCallback(
    (preset: Exclude<MusicTrackPreset, 'custom'>) => {
      launcherAudio.unlockAndResume();
      setMusicPreset(preset);
      if (!settings.soundEnabled) {
        handleSaveSettings({ ...settings, soundEnabled: true });
      }
    },
    [handleSaveSettings, settings],
  );

  const handleUploadCustomTrack = useCallback(
    (file: File) => {
      launcherAudio.unlockAndResume();
      if (customTrackUrl) {
        URL.revokeObjectURL(customTrackUrl);
      }
      const nextUrl = URL.createObjectURL(file);
      setCustomTrackName(file.name);
      setCustomTrackUrl(nextUrl);
      setMusicPreset('custom');
      if (!settings.soundEnabled) {
        handleSaveSettings({ ...settings, soundEnabled: true });
      }
    },
    [customTrackUrl, handleSaveSettings, settings],
  );

  useEffect(() => {
    if (!launchedGame) return;
    const timer = window.setTimeout(() => setLaunchedGame(null), 5000);
    return () => window.clearTimeout(timer);
  }, [launchedGame]);

  const anyModalOpen =
    settingsOpen || profileModalOpen || musicModalOpen || controllerGuideOpen;

  const handleCloseTopModal = useCallback(() => {
    if (controllerGuideOpen) {
      launcherAudio.playModalToggle(false);
      setControllerGuideOpen(false);
    } else if (musicModalOpen) {
      launcherAudio.playModalToggle(false);
      setMusicModalOpen(false);
    } else if (profileModalOpen) {
      launcherAudio.playModalToggle(false);
      setProfileModalOpen(false);
    } else if (settingsOpen) {
      launcherAudio.playModalToggle(false);
      setSettingsOpen(false);
    }
  }, [controllerGuideOpen, musicModalOpen, profileModalOpen, settingsOpen]);

  useControllerScopeActions(
    'launcher',
    {
      onPrev: handlePrev,
      onNext: handleNext,
      onLaunch: handleLaunchGame,
      onLb: () => handleCycleCategory(-1),
      onRb: () => handleCycleCategory(1),
      onX: () => {
        launcherAudio.playModalToggle(true);
        setMusicModalOpen(true);
      },
      onY: handleToggleSettings,
      onSelect: () => {
        launcherAudio.playModalToggle(true);
        setProfileModalOpen(true);
      },
      onBack: () => {
        if (launchedGame) {
          setLaunchedGame(null);
        } else {
          handleResetInspect();
        }
      },
      onInspectStick: handleInspectChange,
    },
    startupStep === 'launcher' && !anyModalOpen,
  );

  useLauncherInput({
    disabled: anyModalOpen || startupStep !== 'launcher',
    onPrev: handlePrev,
    onNext: handleNext,
    onLaunch: handleLaunchGame,
    onPrevCategory: () => handleCycleCategory(-1),
    onNextCategory: () => handleCycleCategory(1),
    onResetInspect: handleResetInspect,
    onCloseTopModal: handleCloseTopModal,
  });

  const isRotated =
    Math.abs(inspectRotation.x) > 0.02 || Math.abs(inspectRotation.y) > 0.02;

  const currentMusicLabel =
    musicPreset === 'custom'
      ? customTrackName || 'Custom Track'
      : MUSIC_PRESET_LABELS[musicPreset].title;

  // Render dedicated full-screen 3D onboarding scenes instead of overlaying the launcher
  if (startupStep !== 'launcher') {
    return (
      <StartupFlow
        step={startupStep}
        profiles={profiles}
        activeProfile={activeProfile}
        games={games}
        soundEnabled={settings.soundEnabled}
        onToggleSound={handleToggleSound}
        onFinishSplash={handleFinishSplash}
        onCreateProfile={handleCreateProfile}
        onSelectProfileAndContinue={handleSelectProfileAndContinue}
        onDeleteProfile={handleDeleteProfile}
        onBackToProfiles={() => setStartupStep('profile')}
        onChoosePlatform={handleChoosePlatform}
      />
    );
  }

  return (
    <div
      data-controller-scope="launcher"
      className="relative w-screen h-screen overflow-hidden bg-[#06080D] select-none"
    >
      {/* Layer 0: Ambient Dynamic Background Artwork */}
      <div className="absolute inset-0 pointer-events-none overflow-hidden">
        {games.map((game) => {
          const active = selectedGame?.id === game.id;
          return (
            <div
              key={game.id}
              className={`absolute inset-0 transition-opacity duration-700 ease-out ${
                active ? 'opacity-100' : 'opacity-0'
              }`}
            >
              {game.coverUrl ? (
                <img
                  src={game.coverUrl}
                  alt=""
                  aria-hidden="true"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover scale-110 blur-3xl opacity-35"
                />
              ) : (
                <div
                  className="w-full h-full opacity-40"
                  style={{
                    background: `radial-gradient(circle at 50% 35%, ${game.accentColor}40, #06080D 70%)`,
                  }}
                />
              )}
            </div>
          );
        })}

        {/* Color-matched radial ambient light & editorial contrast scrim */}
        <div
          className="absolute inset-0 transition-colors duration-700"
          style={{
            background: selectedGame
              ? `radial-gradient(circle at 52% 36%, ${selectedGame.accentColor}2A 0%, transparent 56%)`
              : undefined,
          }}
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#06080D] via-[#06080D]/45 to-[#06080D]/80" />
        <div className="absolute inset-0 bg-gradient-to-r from-[#06080D]/85 via-transparent to-[#06080D]/55" />
      </div>

      {/* Layer 1: Full-Viewport 3D Game Box Carousel Stage */}
      <main className="absolute inset-0 z-10">
        {filteredGames.length > 0 ? (
          <LauncherStage
            games={filteredGames}
            selectedIndex={selectedIndex}
            inspectRotation={inspectRotation}
            onInspectChange={handleInspectChange}
            onSelectIndex={selectByIndex}
            onResetInspect={handleResetInspect}
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center">
            <p className="text-sm text-slate-400">
              No titles detected in this category yet.
            </p>
          </div>
        )}
      </main>

      {/* Layer 2: Modern Top Navigation Bar */}
      <header
        data-controller-zone="header"
        className="relative z-20 flex items-center justify-between gap-8 px-6 md:px-10 py-5"
      >
        {/* Zone 1: Single-line Brand Wordmark */}
        <span className="font-display text-xl font-semibold tracking-tight text-white whitespace-nowrap shrink-0">
          AetherPlay
        </span>

        {/* Zone 2: Segmented Category Switcher with Sliding Active Indicator */}
        <nav
          aria-label="Library Categories"
          className="flex items-center gap-1 p-1 rounded-xl bg-[#0B0F18]/80 border border-white/10 overflow-x-auto"
        >
          {CATEGORY_TABS.map((tab) => {
            const active = activeCategory === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleCategoryChange(tab.id)}
                className={`relative px-4 py-1.5 text-xs md:text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 ${
                  active ? 'text-white' : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="active-category-bg"
                    transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                    className="absolute inset-0 rounded-lg bg-white/12 border border-white/10"
                  />
                )}
                <span className="relative z-10">{tab.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Active Profile Avatar & Settings */}
        <div className="flex items-center gap-2.5 shrink-0">
          {activeProfile && (
            <button
              type="button"
              onClick={() => {
                launcherAudio.playModalToggle(true);
                setProfileModalOpen(true);
              }}
              title="View Profile Stats or Switch Profile"
              className="inline-flex items-center gap-2 pl-1.5 pr-3 py-1.5 rounded-xl bg-[#0B0F18]/85 hover:bg-white/15 border border-white/10 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
            >
              <ProfileAvatar profile={activeProfile} size="sm" />
              <span className="max-w-24 truncate">{activeProfile.name}</span>
              <span className="font-mono text-slate-400 hidden sm:inline">
                {activeProfile.tag}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              launcherAudio.playModalToggle(true);
              setControllerGuideOpen(true);
            }}
            title={
              gamepadConnected
                ? `Controller Active: ${gamepadName || 'Gamepad'}`
                : 'Controller Controls'
            }
            aria-label="Controller controls and status"
            className="p-2 rounded-xl bg-[#0B0F18]/85 hover:bg-white/15 border border-white/10 transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
          >
            <Gamepad2
              className={`w-4 h-4 ${
                gamepadConnected ? 'text-emerald-400' : 'text-slate-400'
              }`}
            />
          </button>
          <button
            type="button"
            onClick={handleToggleSettings}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#0B0F18]/85 hover:bg-white/15 border border-white/10 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
          >
            <Settings className="w-3.5 h-3.5 text-slate-300" />
            <span>Settings</span>
          </button>
        </div>
      </header>

      {/* Bottom Hero Metadata & Actions (Bottom-Right kept completely open) */}
      {selectedGame && (
        <footer
          data-controller-zone="footer"
          className="pointer-events-none absolute inset-x-0 bottom-0 z-20 px-6 md:px-10 pb-7 pt-12 flex items-end justify-start"
        >
          <div className="pointer-events-auto max-w-xl">
            <AnimatePresence mode="wait">
              <motion.div
                key={selectedGame.id}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
                className="space-y-2.5"
              >
                <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-300 tabular-nums">
                  <span className="text-blue-400 font-semibold">
                    {formatPlatformLabel(selectedGame.platform, selectedGame.emulatorName)}
                  </span>
                  <span aria-hidden="true" className="text-slate-600">
                    ·
                  </span>
                  <span>{selectedGame.genre}</span>
                  <span aria-hidden="true" className="text-slate-600">
                    ·
                  </span>
                  <span>{selectedGame.developer}</span>
                  <span aria-hidden="true" className="text-slate-600">
                    ·
                  </span>
                  <span>{selectedGame.sizeLabel}</span>
                  <span aria-hidden="true" className="text-slate-600">
                    ·
                  </span>
                  <span>{selectedGame.playtimeHours.toFixed(1)} hrs</span>
                </div>

                <h1 className="font-display text-3xl md:text-5xl font-semibold tracking-tight text-white [text-wrap:balance]">
                  {selectedGame.title}
                </h1>

                <p className="text-sm text-slate-300/90 leading-relaxed line-clamp-2 max-w-lg">
                  {selectedGame.synopsis}
                </p>
              </motion.div>
            </AnimatePresence>

            {/* Primary Action Row */}
            <div className="flex flex-wrap items-center gap-2.5 pt-4">
              <button
                type="button"
                onClick={handleLaunchGame}
                className="inline-flex items-center gap-2.5 px-6 py-2.5 rounded-xl bg-white hover:bg-slate-100 text-sm font-semibold text-[#06080D] shadow-lg shadow-black/40 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
              >
                <Play className="w-4 h-4 fill-current" />
                <span>Launch Game</span>
                {gamepadConnected && (
                  <ControllerGlyph button="confirm" layout={layout} className="ml-0.5" />
                )}
              </button>

              {isRotated && (
                <button
                  type="button"
                  onClick={handleResetInspect}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#0B0F18]/90 hover:bg-white/15 border border-white/10 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset Angle</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  launcherAudio.playModalToggle(true);
                  setMusicModalOpen(true);
                }}
                className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-[#0B0F18]/90 hover:bg-white/15 border border-white/10 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap shrink-0"
              >
                <Music className="w-3.5 h-3.5 text-blue-400" />
                <span className="max-w-36 truncate">{currentMusicLabel}</span>
              </button>

              <button
                type="button"
                onClick={handleToggleSound}
                aria-label={settings.soundEnabled ? 'Mute menu music and SFX' : 'Enable menu music and SFX'}
                className="p-2.5 rounded-xl bg-[#0B0F18]/90 hover:bg-white/15 border border-white/10 text-slate-300 hover:text-white transition-colors shrink-0"
              >
                {settings.soundEnabled ? (
                  <Volume2 className="w-4 h-4" />
                ) : (
                  <VolumeX className="w-4 h-4" />
                )}
              </button>
            </div>
          </div>
        </footer>
      )}

      {/* Launch Dispatch Notice */}
      <AnimatePresence>
        {launchedGame && (
          <motion.div
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            role="status"
            className="fixed top-20 right-6 md:right-10 z-40 w-full max-w-md rounded-xl bg-[#0B0F18]/95 border border-white/15 p-4 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <p className="text-xs font-semibold text-blue-400">
                  Launching {launchedGame.title}
                </p>
                <p className="text-xs text-slate-300">
                  {launchedGame.platform === 'emulator'
                    ? 'Spawning emulator process via child_process.spawn:'
                    : 'Opening desktop protocol URI via shell.openExternal:'}
                </p>
                <p className="mt-1.5 p-2 rounded-lg bg-[#06080D] border border-white/10 font-mono text-[11px] text-slate-200 break-all">
                  {launchedGame.launchCommand}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLaunchedGame(null)}
                className="p-1 text-slate-400 hover:text-white shrink-0"
                aria-label="Dismiss launch notice"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Profile Switch & Stats Modal */}
      <ProfileSwitchModal
        isOpen={profileModalOpen}
        profiles={profiles}
        activeProfile={activeProfile}
        onClose={() => setProfileModalOpen(false)}
        onSwitchProfile={handleSwitchProfileInModal}
        onDeleteProfile={handleDeleteProfile}
        onCreateNewProfile={() => {
          setProfileModalOpen(false);
          setStartupStep('profile');
        }}
        onSwitchPlatform={() => {
          setProfileModalOpen(false);
          setStartupStep('platform');
        }}
      />

      {/* Background Music Selector Modal */}
      <MusicPickerModal
        isOpen={musicModalOpen}
        activePreset={musicPreset}
        customTrackName={customTrackName}
        soundEnabled={settings.soundEnabled}
        onClose={() => setMusicModalOpen(false)}
        onSelectPreset={handleSelectMusicPreset}
        onUploadCustomTrack={handleUploadCustomTrack}
        onToggleSound={handleToggleSound}
      />

      {/* Settings & Emulator / ROM Manager Modal */}
      <SettingsModal
        isOpen={settingsOpen}
        settings={settings}
        onClose={() => setSettingsOpen(false)}
        onSaveSettings={handleSaveSettings}
        onAddEmulatorRom={handleAddEmulatorRom}
      />

      {/* Controller Status & Controls Guide Modal */}
      <ControllerGuideModal
        isOpen={controllerGuideOpen}
        connected={gamepadConnected}
        gamepadName={gamepadName}
        layout={layout}
        onToggleLayout={toggleLayout}
        onClose={() => setControllerGuideOpen(false)}
      />
    </div>
  );
}
