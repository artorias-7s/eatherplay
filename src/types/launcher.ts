import type { PersistedControllerMappings } from '../utils/controllerMapping';

export type ThemeId =
  | 'aether-white-gold'
  | 'aether-midnight-black'
  | 'aether-flow-blue'
  | 'aether-retro-grey'
  | 'aether-cosmic-red'
  | 'aether-galactic-purple';

export type BackgroundMode = 'theme' | 'dynamic-game' | 'custom-image' | 'custom-video';

export type DisplayMode = 'borderless' | 'fullscreen' | 'windowed';

export type OverlayPosition = 'bottom' | 'top' | 'side';

export type GameSource = 'steam' | 'epic' | 'pc';

export interface ExeGame {
  id: string;
  title: string;
  exePath: string;
  directory: string;
  coverUrl: string;
  cover?: string;
  boxArt?: string;
  heroUrl: string;
  source?: GameSource;
  steamAppId?: string;
  epicAppName?: string;
  launchUri?: string;
  playtimeHours: number;
  pinned?: boolean;
  addedAt: number;
  lastPlayedAt?: number;
}

export interface ArtworkFetchResult {
  ok: boolean;
  coverUrl: string;
  cover?: string;
  boxArt?: string;
  heroUrl: string;
  reason?: 'MISSING_API_KEY' | 'INVALID_API_KEY' | 'NOT_FOUND' | 'NETWORK_ERROR';
  message?: string;
}

export interface WishlistItem {
  id: string;
  title: string;
  coverUrl: string;
  steamAppId?: string;
  source: 'manual' | 'steam';
  createdAt: string;
}

export interface PublicSteamSummary {
  personaName: string;
  bronze: number;
  silver: number;
  gold: number;
  platinum: number;
  unlockedCount: number;
  totalCount: number;
}

export type ProfileEffectId =
  | 'none'
  | 'neon-pulse'
  | 'cosmic-aurora'
  | 'crimson-ember'
  | 'holo-prism'
  | 'cyber-grid'
  | 'golden-halo';

export interface UserProfile {
  id: string;
  username: string;
  usernameChangedAt?: string;
  tagCode: string;
  email?: string;
  avatarUrl: string;
  avatarIsVideo: boolean;
  bannerUrl: string;
  accentColor: string;
  profileEffect?: ProfileEffectId;
  bio: string;
  discordUsername: string;
  steamId64: string;
  steamSummary?: PublicSteamSummary;
  isDev: boolean;
  isAdmin: boolean;
  isBanned: boolean;
  isCloudAccount: boolean;
  status: 'online' | 'in_game' | 'offline';
  currentGame?: string;
  termsAcceptedAt: string;
}

export interface FriendRecord {
  friendshipId: string;
  profile: UserProfile;
  relationStatus: 'pending_incoming' | 'pending_outgoing' | 'accepted';
}

export interface ChatMessage {
  id: string;
  senderId: string;
  recipientId: string;
  body: string;
  messageType: 'text' | 'gif' | 'screenshot';
  mediaUrl?: string;
  storagePath?: string;
  reactions: Record<string, string[]>;
  isRetracted?: boolean;
  createdAt: string;
  expiresAt: string;
}

export interface PartyGroup {
  id: string;
  name: string;
  creatorId: string;
  members: UserProfile[];
  createdAt: string;
}

export interface PartyMessage {
  id: string;
  groupId: string;
  senderId: string;
  content: string;
  body: string;
  messageType: 'text' | 'gif' | 'screenshot';
  gifUrl?: string;
  screenshotUrl?: string;
  mediaUrl?: string;
  storagePath?: string;
  reactions: Record<string, string[]>;
  isRetracted?: boolean;
  createdAt: string;
  expiresAt: string;
}

export interface VoiceCallInvite {
  roomId: string;
  roomLabel: string;
  mode: 'direct' | 'party';
  fromUser: UserProfile;
  createdAt: number;
}

export interface ScreenShareSource {
  id: string;
  name: string;
  thumbnailDataUrl: string;
  kind: 'screen' | 'window';
}

export interface DownloadItem {
  id: string;
  filename: string;
  savePath: string;
  receivedBytes: number;
  totalBytes: number;
  speedMbps: number;
  state: 'progressing' | 'completed' | 'cancelled' | 'interrupted';
  paused: boolean;
}

export interface SteamAchievement {
  apiName: string;
  title: string;
  description: string;
  iconUrl: string;
  unlocked: boolean;
  unlockTime: number;
  tier: 'bronze' | 'silver' | 'gold';
}

export interface SteamTrophyReport {
  gameName: string;
  achievements: SteamAchievement[];
  summary: {
    bronze: number;
    silver: number;
    gold: number;
    platinum: boolean;
    completionPct: number;
  };
}

export interface SteamOwnedGame {
  appId: string;
  name: string;
  playtimeHours: number;
  coverUrl: string;
}

export interface SteamGameTrophySummary {
  appId: string;
  gameName: string;
  bronze: number;
  silver: number;
  gold: number;
  platinum: boolean;
  unlockedCount: number;
  totalCount: number;
  completionPct: number;
  achievements: SteamAchievement[];
}

export interface SteamSyncData {
  linked: boolean;
  steamId64: string;
  personaName: string;
  avatarUrl: string;
  profileUrl: string;
  isPrivate: boolean;
  lastSyncedAt: string;
  ownedGames: SteamOwnedGame[];
  trophyTotals: {
    bronze: number;
    silver: number;
    gold: number;
    platinum: number;
    unlockedCount: number;
    totalCount: number;
  };
  gameTrophies: SteamGameTrophySummary[];
  wishlist: WishlistItem[];
}

export interface LauncherNotification {
  id: string;
  title: string;
  body: string;
  kind: 'friend' | 'message' | 'download' | 'screenshot' | 'trophy' | 'safety';
  createdAt: number;
  avatarUrl?: string;
  avatarIsVideo?: boolean;
  accentColor?: string;
  action?: {
    label: string;
    onClick: () => void;
  };
}

export interface DisplaySettings {
  displayMode: DisplayMode;
  resolution: '1280x720' | '1920x1080' | '2560x1440' | '3840x2160';
  vsync: boolean;
  hardwareAcceleration: boolean;
}

export interface OverlaySettings {
  blurPx: number;
  opacity: number;
  accentColor: string;
  position: OverlayPosition;
  shortcut: string;
}

export interface LauncherSettings {
  themeId: ThemeId;
  backgroundMode: BackgroundMode;
  customBgImageUrl: string;
  customBgVideoUrl: string;
  soundEnabled: boolean;
  sfxEnabled: boolean;
  musicEnabled: boolean;
  masterVolume: number;
  sfxVolume: number;
  musicVolume: number;
  customAudioUrl: string;
  customBgmUrl?: string;
  customAudioName: string;
  welcomeAudioUrl: string;
  welcomeAudioName: string;
  hapticsEnabled: boolean;
  voiceNoiseSuppression?: boolean;
  controllerMappings?: PersistedControllerMappings;
  doNotDisturb: boolean;
  display: DisplaySettings;
  overlay: OverlaySettings;
  hasSteamGridKey: boolean;
  hasSteamWebKey: boolean;
  hasGiphyKey?: boolean;
  hasTenorKey?: boolean;
  steamId64: string;
  autoStartOnBoot?: boolean;
  discordRpcEnabled?: boolean;
  discordRpcShowBrowsing?: boolean;
  discordRpcShowElapsed?: boolean;
  discordClientId?: string;
}

export const DEFAULT_LAUNCHER_SETTINGS: LauncherSettings = {
  themeId: 'aether-white-gold',
  backgroundMode: 'theme',
  customBgImageUrl: '',
  customBgVideoUrl: '',
  soundEnabled: true,
  sfxEnabled: true,
  musicEnabled: true,
  masterVolume: 0.65,
  sfxVolume: 0.78,
  musicVolume: 0.55,
  customAudioUrl: '',
  customBgmUrl: '',
  customAudioName: '',
  welcomeAudioUrl: '',
  welcomeAudioName: '',
  hapticsEnabled: true,
  voiceNoiseSuppression: true,
  controllerMappings: {},
  doNotDisturb: false,
  autoStartOnBoot: false,
  display: {
    displayMode: 'borderless',
    resolution: '1920x1080',
    vsync: true,
    hardwareAcceleration: true,
  },
  overlay: {
    blurPx: 24,
    opacity: 0.78,
    accentColor: '#3B82F6',
    position: 'bottom',
    shortcut: 'Shift+Tab',
  },
  hasSteamGridKey: false,
  hasSteamWebKey: false,
  hasGiphyKey: false,
  hasTenorKey: false,
  steamId64: '',
  discordRpcEnabled: true,
  discordRpcShowBrowsing: true,
  discordRpcShowElapsed: true,
  discordClientId: '',
};

export interface SystemUpdaterState {
  currentVersion: string;
  isPackaged: boolean;
  status:
    | 'idle'
    | 'checking'
    | 'available'
    | 'downloading'
    | 'downloaded'
    | 'up-to-date'
    | 'error'
    | 'dev-mode';
  latestVersion: string | null;
  percent: number;
  restartCountdown: number | null;
  releaseUrl?: string | null;
  message: string | null;
}

export type NewsTopic = 'general' | 'pc' | 'deals' | 'updates' | 'features';

export interface NewsArticle {
  id: string;
  title: string;
  summary: string;
  url: string;
  sourceId: string;
  sourceName: string;
  topic: NewsTopic;
  tags: string[];
  author: string;
  imageUrl: string;
  publishedAt: string;
}

export interface NewsFeedResponse {
  ok: boolean;
  items: NewsArticle[];
  sources: string[];
  fetchedAt: string;
  cached?: boolean;
  error?: string;
}

export interface DiscordRpcStatus {
  supported: boolean;
  enabled: boolean;
  connected: boolean;
  hasClientId: boolean;
  clientId: string;
  discordUser: string | null;
  statusText: string;
  currentDetails: string;
  currentState: string;
}
