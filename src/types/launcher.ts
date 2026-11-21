export type ThemeId =
  | 'ps5-white-gold'
  | 'ps5-midnight-black'
  | 'ps4-flow-blue'
  | 'ps4-20th-retro'
  | 'ps5-cosmic-red'
  | 'ps5-galactic-purple';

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

export interface UserProfile {
  id: string;
  username: string;
  tagCode: string; // #00001
  email?: string;
  avatarUrl: string;
  avatarIsVideo: boolean;
  bannerUrl: string;
  accentColor: string;
  bio: string;
  discordUsername: string;
  steamId64: string;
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
  createdAt: string;
  expiresAt: string;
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
  masterVolume: number; // 0..1 (default 0.4)
  customAudioUrl: string;
  customAudioName: string;
  welcomeAudioUrl: string;
  welcomeAudioName: string;
  hapticsEnabled: boolean;
  doNotDisturb: boolean;
  display: DisplaySettings;
  overlay: OverlaySettings;
  hasSteamGridKey: boolean;
  hasSteamWebKey: boolean;
  steamId64: string;
}

export const DEFAULT_LAUNCHER_SETTINGS: LauncherSettings = {
  themeId: 'ps5-white-gold',
  backgroundMode: 'theme',
  customBgImageUrl: '',
  customBgVideoUrl: '',
  soundEnabled: true,
  masterVolume: 0.4,
  customAudioUrl: '',
  customAudioName: '',
  welcomeAudioUrl: '',
  welcomeAudioName: '',
  hapticsEnabled: true,
  doNotDisturb: false,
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
  steamId64: '',
};
