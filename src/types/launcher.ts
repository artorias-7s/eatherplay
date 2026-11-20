export type GamePlatform = 'steam' | 'epic' | 'emulator';

export type CategoryFilter = 'all' | GamePlatform;

export interface LauncherGame {
  id: string;
  platform: GamePlatform;
  externalId: string;
  title: string;
  genre: string;
  developer: string;
  releaseYear: number;
  synopsis: string;
  coverUrl: string;
  accentColor: string;
  caseColor: string;
  sizeLabel: string;
  playtimeHours: number;
  lastPlayedLabel: string;
  installPath: string;
  launchCommand: string;
  emulatorName?: string;
}

export interface EmulatorConfig {
  id: string;
  name: string;
  executablePath: string;
  romFolderPath: string;
  extensions: string[];
  launchArgsTemplate: string;
}

export interface LauncherSettings {
  steamGridDbApiKey: string;
  steamVdfPath: string;
  epicManifestsDir: string;
  cacheCoversLocally: boolean;
  soundEnabled: boolean;
  emulators: EmulatorConfig[];
}

export type AvatarEmblem = 'shield' | 'compass' | 'flame' | 'zap' | 'crown' | 'orbit';

export type MusicTrackPreset = 'ambient' | 'synthwave' | 'lofi' | 'orchestral' | 'custom';

export interface UserProfile {
  id: string;
  name: string;
  tag: string;
  avatarUrl?: string;
  emblem: AvatarEmblem;
  accentColor: string;
  totalPlaytime: number;
  favoriteGenre: string;
  createdAt: number;
}

