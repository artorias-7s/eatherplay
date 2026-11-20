import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Compass,
  Crown,
  Flame,
  Gamepad2,
  Layers,
  Monitor,
  Orbit,
  Shield,
  Trash2,
  Upload,
  UserPlus,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useController, useControllerScopeActions } from '../context/ControllerContext';
import {
  AvatarEmblem,
  CategoryFilter,
  LauncherGame,
  UserProfile,
} from '../types/launcher';
import { launcherAudio } from '../utils/soundEffects';
import { ControllerGlyph } from './ControllerGlyph';
import { Onboarding3DBackdrop } from './Onboarding3DBackdrop';

export type StartupStep = 'splash' | 'profile' | 'platform' | 'launcher';

interface StartupFlowProps {
  step: Exclude<StartupStep, 'launcher'>;
  profiles: UserProfile[];
  activeProfile: UserProfile | null;
  games: LauncherGame[];
  soundEnabled: boolean;
  onToggleSound: () => void;
  onFinishSplash: () => void;
  onCreateProfile: (profile: UserProfile) => void;
  onSelectProfileAndContinue: (profile: UserProfile) => void;
  onDeleteProfile: (profileId: string) => void;
  onBackToProfiles: () => void;
  onChoosePlatform: (platform: CategoryFilter) => void;
}

const EMBLEM_OPTIONS: { id: AvatarEmblem; label: string }[] = [
  { id: 'shield', label: 'Shield' },
  { id: 'compass', label: 'Compass' },
  { id: 'flame', label: 'Flame' },
  { id: 'zap', label: 'Bolt' },
  { id: 'crown', label: 'Crown' },
  { id: 'orbit', label: 'Orbit' },
];

const ACCENT_SWATCHES = [
  { hex: '#3B82F6', label: 'Sapphire' },
  { hex: '#10B981', label: 'Emerald' },
  { hex: '#F59E0B', label: 'Amber' },
  { hex: '#EF4444', label: 'Crimson' },
  { hex: '#8B5CF6', label: 'Iris' },
  { hex: '#94A3B8', label: 'Titanium' },
];

const GENRE_OPTIONS = [
  'Action RPG',
  'Open-World Adventure',
  'Motorsport Sim',
  'Orbital Combat',
  'Samurai Action',
  'Naval Strategy',
];

export function ProfileEmblemIcon({
  emblem,
  className = 'w-5 h-5',
}: {
  emblem: AvatarEmblem;
  className?: string;
}) {
  switch (emblem) {
    case 'shield':
      return <Shield className={className} />;
    case 'compass':
      return <Compass className={className} />;
    case 'flame':
      return <Flame className={className} />;
    case 'zap':
      return <Zap className={className} />;
    case 'crown':
      return <Crown className={className} />;
    case 'orbit':
      return <Orbit className={className} />;
  }
}

export function ProfileAvatar({
  profile,
  size = 'md',
}: {
  profile: Pick<UserProfile, 'avatarUrl' | 'emblem' | 'accentColor' | 'name'>;
  size?: 'sm' | 'md' | 'lg';
}) {
  const dims =
    size === 'sm'
      ? 'w-7 h-7 rounded-lg'
      : size === 'lg'
        ? 'w-20 h-20 rounded-2xl'
        : 'w-11 h-11 rounded-xl';

  if (profile.avatarUrl) {
    return (
      <img
        src={profile.avatarUrl}
        alt={profile.name || 'Profile'}
        referrerPolicy="no-referrer"
        className={`${dims} object-cover border border-white/20 shrink-0`}
      />
    );
  }

  return (
    <div
      className={`${dims} flex items-center justify-center shrink-0`}
      style={{
        backgroundColor: `${profile.accentColor}26`,
        border: `1px solid ${profile.accentColor}66`,
        color: profile.accentColor,
      }}
    >
      <ProfileEmblemIcon
        emblem={profile.emblem}
        className={size === 'sm' ? 'w-3.5 h-3.5' : size === 'lg' ? 'w-8 h-8' : 'w-5 h-5'}
      />
    </div>
  );
}

export const StartupFlow: React.FC<StartupFlowProps> = ({
  step,
  profiles,
  activeProfile,
  games,
  soundEnabled,
  onToggleSound,
  onFinishSplash,
  onCreateProfile,
  onSelectProfileAndContinue,
  onDeleteProfile,
  onBackToProfiles,
  onChoosePlatform,
}) => {
  const [creatingNew, setCreatingNew] = useState(profiles.length === 0);
  const [nameInput, setNameInput] = useState('');
  const [tagInput, setTagInput] = useState('#0001');
  const [favoriteGenre, setFavoriteGenre] = useState(GENRE_OPTIONS[0]);
  const [avatarUrl, setAvatarUrl] = useState<string | undefined>(undefined);
  const [selectedEmblem, setSelectedEmblem] = useState<AvatarEmblem>('shield');
  const [selectedAccent, setSelectedAccent] = useState<string>(ACCENT_SWATCHES[0].hex);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { layout, gamepadConnected } = useController();

  useEffect(() => {
    if (step !== 'splash') return;
    const timer = window.setTimeout(() => {
      onFinishSplash();
    }, 2800);
    return () => window.clearTimeout(timer);
  }, [step, onFinishSplash]);

  useControllerScopeActions(
    'splash',
    {
      onAnyButton: () => {
        launcherAudio.unlockAndResume();
        onFinishSplash();
      },
    },
    step === 'splash',
  );

  useControllerScopeActions(
    'profile',
    {
      onBack: () => {
        if (creatingNew && profiles.length > 0) {
          launcherAudio.playNavigate();
          setCreatingNew(false);
        }
      },
      onStart: () => {
        if (creatingNew && nameInput.trim()) {
          const rawTag = tagInput.trim() || '#0001';
          const formattedTag =
            rawTag.startsWith('#') || rawTag.startsWith('@') ? rawTag : `#${rawTag}`;
          const newProfile: UserProfile = {
            id: `profile-${Date.now().toString(36)}`,
            name: nameInput.trim(),
            tag: formattedTag,
            avatarUrl,
            emblem: selectedEmblem,
            accentColor: selectedAccent,
            totalPlaytime: 0,
            favoriteGenre,
            createdAt: Date.now(),
          };
          setNameInput('');
          setTagInput('#0001');
          setFavoriteGenre(GENRE_OPTIONS[0]);
          setAvatarUrl(undefined);
          setCreatingNew(false);
          onCreateProfile(newProfile);
        }
      },
    },
    step === 'profile',
  );

  useControllerScopeActions(
    'platform',
    {
      onBack: () => {
        launcherAudio.playNavigate();
        onBackToProfiles();
      },
    },
    step === 'platform',
  );

  const steamCount = games.filter((g) => g.platform === 'steam').length;
  const epicCount = games.filter((g) => g.platform === 'epic').length;
  const emulatorCount = games.filter((g) => g.platform === 'emulator').length;

  const handleAvatarUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setAvatarUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmitProfile = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = nameInput.trim();
    if (!trimmedName) return;

    const rawTag = tagInput.trim() || '#0001';
    const formattedTag =
      rawTag.startsWith('#') || rawTag.startsWith('@') ? rawTag : `#${rawTag}`;

    const newProfile: UserProfile = {
      id: `profile-${Date.now().toString(36)}`,
      name: trimmedName,
      tag: formattedTag,
      avatarUrl,
      emblem: selectedEmblem,
      accentColor: selectedAccent,
      totalPlaytime: 0,
      favoriteGenre,
      createdAt: Date.now(),
    };
    setNameInput('');
    setTagInput('#0001');
    setFavoriteGenre(GENRE_OPTIONS[0]);
    setAvatarUrl(undefined);
    setCreatingNew(false);
    onCreateProfile(newProfile);
  };

  const platformChoices: {
    id: CategoryFilter;
    title: string;
    subtitle: string;
    count: number;
    accent: string;
    icon: React.ReactNode;
  }[] = [
    {
      id: 'all',
      title: 'All Platforms',
      subtitle: 'Unified 3D library across storefronts and local ROMs',
      count: games.length,
      accent: '#3B82F6',
      icon: <Layers className="w-5 h-5" />,
    },
    {
      id: 'steam',
      title: 'Steam',
      subtitle: 'Valve libraryfolders.vdf & steam:// protocol titles',
      count: steamCount,
      accent: '#60A5FA',
      icon: <Monitor className="w-5 h-5" />,
    },
    {
      id: 'epic',
      title: 'Epic Games',
      subtitle: 'Epic Manifests & silent launcher integration',
      count: epicCount,
      accent: '#94A3B8',
      icon: <Zap className="w-5 h-5" />,
    },
    {
      id: 'emulator',
      title: 'Emulators & Consoles',
      subtitle: 'Ryujinx (Switch), PCSX2 (PS2) & custom ROM scans',
      count: emulatorCount,
      accent: '#10B981',
      icon: <Gamepad2 className="w-5 h-5" />,
    },
  ];

  const activeAccent =
    step === 'platform' && activeProfile
      ? activeProfile.accentColor
      : step === 'profile'
        ? selectedAccent
        : '#3B82F6';

  // Scene 1: Centered Logo & App Name Boot Scene
  if (step === 'splash') {
    return (
      <div
        data-controller-scope="splash"
        onClick={() => {
          launcherAudio.unlockAndResume();
          onFinishSplash();
        }}
        className="relative w-screen h-screen overflow-hidden flex flex-col items-center justify-center bg-[#06080D] cursor-pointer select-none px-6"
      >
        <Onboarding3DBackdrop mode="splash" accentColor="#3B82F6" />

        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#06080D] via-[#06080D]/40 to-[#06080D]/75 z-10" />

        <motion.div
          initial={{ opacity: 0, scale: 0.92 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.75, ease: [0.16, 1, 0.3, 1] }}
          className="relative z-20 flex flex-col items-center gap-6"
        >
          <div className="w-24 h-24 rounded-3xl bg-[#0B0F18]/90 border border-white/15 shadow-2xl shadow-blue-950/60 flex items-center justify-center">
            <svg
              viewBox="0 0 64 64"
              className="w-12 h-12"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              aria-hidden="true"
            >
              <path
                d="M32 8L54 48H42L32 29L22 48H10L32 8Z"
                fill="url(#aetherGrad)"
              />
              <path
                d="M25 48L32 36L39 48H25Z"
                fill="#E2E8F0"
                fillOpacity="0.9"
              />
              <defs>
                <linearGradient
                  id="aetherGrad"
                  x1="10"
                  y1="8"
                  x2="54"
                  y2="48"
                  gradientUnits="userSpaceOnUse"
                >
                  <stop stopColor="#60A5FA" />
                  <stop offset="1" stopColor="#2563EB" />
                </linearGradient>
              </defs>
            </svg>
          </div>

          <div className="text-center space-y-2">
            <h1 className="font-display text-4xl md:text-5xl font-semibold tracking-tight text-white">
              AetherPlay
            </h1>
            <p className="text-xs tracking-widest uppercase text-slate-400">
              Unified 3D Game Console
            </p>
          </div>

          <motion.div
            initial={{ scaleX: 0 }}
            animate={{ scaleX: 1 }}
            transition={{ duration: 2.5, ease: 'easeInOut' }}
            className="w-40 h-0.5 origin-left rounded-full bg-gradient-to-r from-blue-500 to-slate-200 mt-2"
          />
        </motion.div>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            launcherAudio.unlockAndResume();
            onFinishSplash();
          }}
          className="relative z-20 mt-10 inline-flex items-center gap-2 text-xs text-slate-400 hover:text-white transition-colors"
        >
          {gamepadConnected ? (
            <>
              <span>Press</span>
              <ControllerGlyph button="confirm" layout={layout} />
              <span>or click anywhere to continue</span>
            </>
          ) : (
            <span>Click or press any controller button to continue</span>
          )}
        </button>
      </div>
    );
  }

  // Scenes 2 & 3: Dedicated Full-Viewport 3D Spatial Scenes (Not overlays)
  return (
    <div
      data-controller-scope={step}
      data-scope-id={step === 'profile' ? (creatingNew ? 'create' : 'list') : 'platform'}
      onPointerDown={() => launcherAudio.unlockAndResume()}
      className="relative w-screen h-screen overflow-hidden flex flex-col justify-between bg-[#06080D]"
    >
      {/* Dedicated 3D Spatial Backdrop */}
      <Onboarding3DBackdrop mode={step} accentColor={activeAccent} />

      {/* Atmospheric contrast gradient */}
      <div
        className="pointer-events-none absolute inset-0 z-10"
        style={{
          background: `radial-gradient(circle at 28% 50%, ${activeAccent}18 0%, transparent 55%)`,
        }}
      />
      <div className="pointer-events-none absolute inset-0 z-10 bg-gradient-to-r from-[#06080D]/60 via-[#06080D]/75 to-[#06080D]/95" />

      {/* Top Header */}
      <header className="relative z-20 flex items-center justify-between px-6 md:px-12 py-6">
        <span className="font-display text-xl font-semibold tracking-tight text-white">
          AetherPlay
        </span>
        <div className="flex items-center gap-4">
          <div className="hidden sm:flex items-center gap-2 text-xs text-slate-400">
            <span className={step === 'profile' ? 'text-white font-medium' : ''}>
              01. Profile Scene
            </span>
            <span aria-hidden="true" className="text-slate-600">
              /
            </span>
            <span className={step === 'platform' ? 'text-white font-medium' : ''}>
              02. Console & Platform
            </span>
          </div>
          <button
            type="button"
            onClick={onToggleSound}
            aria-label={soundEnabled ? 'Mute scene music' : 'Enable scene music'}
            className="p-2 rounded-xl bg-[#0B0F18]/85 hover:bg-white/10 border border-white/10 text-slate-300 hover:text-white transition-colors"
          >
            {soundEnabled ? (
              <Volume2 className="w-4 h-4" />
            ) : (
              <VolumeX className="w-4 h-4" />
            )}
          </button>
        </div>
      </header>

      {/* Scene Body */}
      <main className="relative z-20 flex-1 overflow-y-auto launcher-scroll px-6 md:px-12 py-4 flex items-center">
        <div className="max-w-6xl w-full mx-auto">
          <AnimatePresence mode="wait">
            {step === 'profile' ? (
              <motion.div
                key="scene-profile"
                initial={{ opacity: 0, x: 18 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -18 }}
                transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
                className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center"
              >
                {/* Left Spatial Showcase Column (displays live 3D monolith behind + player preview) */}
                <div className="hidden lg:flex lg:col-span-5 flex-col items-start justify-center space-y-5 pl-4">
                  <ProfileAvatar
                    profile={{
                      avatarUrl,
                      emblem: selectedEmblem,
                      accentColor: selectedAccent,
                      name: nameInput || activeProfile?.name || 'Player',
                    }}
                    size="lg"
                  />
                  <div className="space-y-2">
                    <p className="text-xs font-medium tracking-wider uppercase text-blue-400">
                      Player Identity
                    </p>
                    <h2 className="font-display text-4xl font-semibold text-white tracking-tight">
                      {creatingNew
                        ? nameInput.trim() || 'New Player'
                        : 'Select Your Profile'}
                    </h2>
                    <p className="text-sm font-mono text-slate-400">
                      {creatingNew
                        ? `${tagInput.trim() || '#0001'} · ${favoriteGenre}`
                        : `${profiles.length} saved local ${
                            profiles.length === 1 ? 'profile' : 'profiles'
                          }`}
                    </p>
                  </div>
                </div>

                {/* Right Profile Creation / Selection Workspace */}
                <div className="lg:col-span-7 w-full max-w-xl lg:ml-auto space-y-6">
                  {!creatingNew && profiles.length > 0 ? (
                    <>
                      <div className="space-y-1">
                        <h1 className="font-display text-3xl font-semibold text-white">
                          Choose Player Profile
                        </h1>
                        <p className="text-sm text-slate-400">
                          Continue with a saved profile or create a new player profile.
                        </p>
                      </div>

                      <div className="space-y-3">
                        {profiles.map((prof, idx) => (
                          <div
                            key={prof.id}
                            className="flex items-center justify-between gap-4 p-4 rounded-2xl bg-[#0B0F18]/85 border border-white/10 hover:border-white/25 transition-colors"
                          >
                            <div className="flex items-center gap-3.5 min-w-0">
                              <ProfileAvatar profile={prof} size="md" />
                              <div className="min-w-0">
                                <p className="text-base font-semibold text-white truncate">
                                  {prof.name}
                                </p>
                                <p className="text-xs text-slate-400 tabular-nums truncate">
                                  <span className="font-mono">{prof.tag}</span> ·{' '}
                                  {prof.totalPlaytime.toFixed(1)} hrs ·{' '}
                                  {prof.favoriteGenre}
                                </p>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => onDeleteProfile(prof.id)}
                                aria-label={`Delete ${prof.name}`}
                                className="p-2 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-white/5 transition-colors"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                data-controller-default={idx === 0 ? 'true' : undefined}
                                onClick={() => onSelectProfileAndContinue(prof)}
                                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-white hover:bg-slate-100 text-xs font-semibold text-[#06080D] transition-colors"
                              >
                                <span>Continue</span>
                                <ArrowRight className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>

                      <button
                        type="button"
                        onClick={() => setCreatingNew(true)}
                        className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-slate-200 transition-colors"
                      >
                        <UserPlus className="w-4 h-4" />
                        <span>Create New Profile</span>
                      </button>
                    </>
                  ) : (
                    <form onSubmit={handleSubmitProfile} className="space-y-5">
                      <div className="flex items-start justify-between gap-4">
                        <div className="space-y-1">
                          <h1 className="font-display text-3xl font-semibold text-white">
                            Create Your Profile
                          </h1>
                          <p className="text-sm text-slate-400">
                            Customize your name, tag, favorite genre, and profile picture.
                          </p>
                        </div>
                        {profiles.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setCreatingNew(false)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-slate-300 hover:text-white hover:bg-white/5 transition-colors shrink-0"
                          >
                            <ArrowLeft className="w-3.5 h-3.5" />
                            <span>Saved Profiles</span>
                          </button>
                        )}
                      </div>

                      {/* Profile Picture Picker */}
                      <div className="flex items-center gap-4 p-4 rounded-2xl bg-[#0B0F18]/85 border border-white/10">
                        <ProfileAvatar
                          profile={{
                            avatarUrl,
                            emblem: selectedEmblem,
                            accentColor: selectedAccent,
                            name: nameInput || 'Player',
                          }}
                          size="lg"
                        />
                        <div className="space-y-2 flex-1 min-w-0">
                          <p className="text-xs font-medium text-slate-200">
                            Profile Picture
                          </p>
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              ref={fileInputRef}
                              type="file"
                              accept="image/*"
                              onChange={handleAvatarUpload}
                              className="hidden"
                            />
                            <button
                              type="button"
                              onClick={() => fileInputRef.current?.click()}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium text-white transition-colors"
                            >
                              <Upload className="w-3.5 h-3.5" />
                              <span>{avatarUrl ? 'Change Photo' : 'Upload Picture'}</span>
                            </button>
                            {avatarUrl && (
                              <button
                                type="button"
                                onClick={() => setAvatarUrl(undefined)}
                                className="px-3 py-2 rounded-lg text-xs text-slate-400 hover:text-white hover:bg-white/5 transition-colors"
                              >
                                Use Emblem
                              </button>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Name & Tag */}
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5">
                        <div className="sm:col-span-8 space-y-1.5">
                          <label
                            htmlFor="player-name-input"
                            className="block text-xs font-medium text-slate-300"
                          >
                            Player Name
                          </label>
                          <input
                            id="player-name-input"
                            data-controller-default="true"
                            type="text"
                            required
                            maxLength={24}
                            value={nameInput}
                            onChange={(e) => setNameInput(e.target.value)}
                            placeholder="Enter your name..."
                            className="w-full bg-[#0B0F18]/90 border border-white/15 rounded-xl px-4 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                          />
                        </div>

                        <div className="sm:col-span-4 space-y-1.5">
                          <label
                            htmlFor="player-tag-input"
                            className="block text-xs font-medium text-slate-300"
                          >
                            Player Tag
                          </label>
                          <input
                            id="player-tag-input"
                            type="text"
                            required
                            maxLength={12}
                            value={tagInput}
                            onChange={(e) => setTagInput(e.target.value)}
                            placeholder="#0042"
                            className="w-full bg-[#0B0F18]/90 border border-white/15 rounded-xl px-4 py-2.5 text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                          />
                        </div>
                      </div>

                      {/* Favorite Genre */}
                      <div className="space-y-1.5">
                        <label
                          htmlFor="player-genre-select"
                          className="block text-xs font-medium text-slate-300"
                        >
                          Favorite Genre
                        </label>
                        <select
                          id="player-genre-select"
                          value={favoriteGenre}
                          onChange={(e) => setFavoriteGenre(e.target.value)}
                          className="w-full bg-[#0B0F18]/90 border border-white/15 rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none focus:border-blue-500"
                        >
                          {GENRE_OPTIONS.map((g) => (
                            <option key={g} value={g}>
                              {g}
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* Emblem & Accent Picker */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <span className="block text-xs font-medium text-slate-300">
                            Fallback Emblem
                          </span>
                          <div className="grid grid-cols-6 gap-2">
                            {EMBLEM_OPTIONS.map((opt) => {
                              const active = selectedEmblem === opt.id;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  onClick={() => {
                                    setAvatarUrl(undefined);
                                    setSelectedEmblem(opt.id);
                                  }}
                                  title={opt.label}
                                  aria-label={opt.label}
                                  className={`h-10 rounded-lg flex items-center justify-center border transition-colors ${
                                    active && !avatarUrl
                                      ? 'bg-white/15 border-white/40 text-white'
                                      : 'bg-[#0B0F18]/90 border-white/10 text-slate-400 hover:text-white'
                                  }`}
                                >
                                  <ProfileEmblemIcon emblem={opt.id} className="w-4 h-4" />
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <div className="space-y-2">
                          <span className="block text-xs font-medium text-slate-300">
                            Accent Color
                          </span>
                          <div className="grid grid-cols-6 gap-2">
                            {ACCENT_SWATCHES.map((swatch) => {
                              const active = selectedAccent === swatch.hex;
                              return (
                                <button
                                  key={swatch.hex}
                                  type="button"
                                  onClick={() => setSelectedAccent(swatch.hex)}
                                  title={swatch.label}
                                  aria-label={swatch.label}
                                  className={`h-10 rounded-lg flex items-center justify-center border transition-transform ${
                                    active
                                      ? 'border-white scale-105'
                                      : 'border-white/10 opacity-75 hover:opacity-100'
                                  }`}
                                  style={{ backgroundColor: `${swatch.hex}33` }}
                                >
                                  <span
                                    className="w-4 h-4 rounded-full"
                                    style={{ backgroundColor: swatch.hex }}
                                  />
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>

                      <div className="pt-1">
                        <button
                          type="submit"
                          disabled={!nameInput.trim()}
                          className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-white hover:bg-slate-100 disabled:opacity-40 disabled:pointer-events-none text-sm font-semibold text-[#06080D] transition-colors"
                        >
                          <span>Continue</span>
                          <ArrowRight className="w-4 h-4" />
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              </motion.div>
            ) : (
              <motion.div
                key="scene-platform"
                initial={{ opacity: 0, x: 18 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -18 }}
                transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
                className="w-full max-w-4xl mx-auto space-y-8"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-4">
                    {activeProfile && <ProfileAvatar profile={activeProfile} size="md" />}
                    <div>
                      <p className="text-xs font-medium text-slate-400">
                        {activeProfile?.name} ·{' '}
                        <span className="font-mono text-slate-300">
                          {activeProfile?.tag}
                        </span>
                      </p>
                      <h1 className="font-display text-3xl md:text-4xl font-semibold text-white">
                        Choose Console or Platform
                      </h1>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={onBackToProfiles}
                    className="inline-flex items-center gap-1.5 self-start sm:self-auto px-4 py-2 rounded-xl bg-[#0B0F18]/90 hover:bg-white/10 border border-white/10 text-xs font-medium text-slate-300 hover:text-white transition-colors"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Switch Profile</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {platformChoices.map((item, idx) => (
                    <button
                      key={item.id}
                      type="button"
                      data-controller-default={idx === 0 ? 'true' : undefined}
                      onClick={() => onChoosePlatform(item.id)}
                      className="group text-left p-6 rounded-2xl bg-[#0B0F18]/85 hover:bg-[#111726]/95 border border-white/10 hover:border-white/25 transition-all duration-200 flex flex-col justify-between gap-6 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div
                          className="w-11 h-11 rounded-xl flex items-center justify-center"
                          style={{
                            backgroundColor: `${item.accent}22`,
                            color: item.accent,
                          }}
                        >
                          {item.icon}
                        </div>
                        <span className="text-xs font-medium text-slate-400 tabular-nums">
                          {item.count} {item.count === 1 ? 'title' : 'titles'}
                        </span>
                      </div>

                      <div className="flex items-end justify-between gap-4">
                        <div className="space-y-1">
                          <h2 className="font-display text-xl font-semibold text-white">
                            {item.title}
                          </h2>
                          <p className="text-xs text-slate-400 leading-relaxed">
                            {item.subtitle}
                          </p>
                        </div>
                        <ArrowRight className="w-4 h-4 text-slate-500 group-hover:text-white group-hover:translate-x-0.5 transition-all shrink-0" />
                      </div>
                    </button>
                  ))}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </main>

      {/* Quiet Footer with Controller Hints */}
      <footer className="relative z-20 max-w-6xl w-full mx-auto px-6 md:px-12 py-5 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
        <span>Profiles saved locally</span>
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <ControllerGlyph button="dpad" layout={layout} />
            <span>Navigate</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <ControllerGlyph button="confirm" layout={layout} />
            <span>{step === 'profile' ? 'Select / Edit' : 'Choose Console'}</span>
          </span>
          {(step === 'platform' || (step === 'profile' && creatingNew && profiles.length > 0)) && (
            <span className="inline-flex items-center gap-1.5">
              <ControllerGlyph button="back" layout={layout} />
              <span>Back</span>
            </span>
          )}
        </div>
      </footer>
    </div>
  );
};
