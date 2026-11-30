import {
  sanitizePersistedControllerMappings,
} from './controllerMapping';
import {
  ArtworkFetchResult,
  DEFAULT_LAUNCHER_SETTINGS,
  DiscordRpcStatus,
  DownloadItem,
  ExeGame,
  GameSource,
  LauncherSettings,
  NewsFeedResponse,
  ScreenShareSource,
  SteamSyncData,
  SteamTrophyReport,
  SystemUpdaterState,
  ThemeId,
  UserProfile,
  WishlistItem,
} from '../types/launcher';

export interface PersistedLauncherState {
  games: ExeGame[];
  savedAccounts: UserProfile[];
  activeProfileId: string | null;
  settings: LauncherSettings;
  wishlist: WishlistItem[];
  pinnedGameIds: string[];
  initialScanDone?: boolean;
  steamSync?: SteamSyncData | null;
}

export interface EmailConfirmedSignalPayload {
  access_token?: string;
  refresh_token?: string;
  code?: string;
  token_hash?: string;
  type?: string;
  error?: string;
  error_description?: string;
}

interface ElectronBridge {
  isElectron?: boolean;
  storeGet: () => Promise<Partial<PersistedLauncherState>>;
  storeSet: (partial: Partial<PersistedLauncherState>) => Promise<PersistedLauncherState>;
  secretGetAll: () => Promise<Record<string, string>>;
  secretSet: (key: string, value: string) => Promise<boolean>;
  wipeAllData: () => Promise<boolean>;
  focusWindow: () => Promise<boolean>;
  startEmailCallbackServer?: () => Promise<{
    ok: boolean;
    redirectUrl?: string;
    error?: string;
  }>;
  stopEmailCallbackServer?: () => Promise<boolean>;
  pickAndCopyMedia: (
    kind: 'audio' | 'image' | 'video' | 'avatar' | 'cover',
    previousUrl?: string,
  ) => Promise<{ mediaUrl: string; fileName: string; isVideo: boolean } | null>;
  deleteMediaUrl: (mediaUrl: string) => Promise<boolean>;
  readMediaForUpload?: (
    mediaUrl: string,
  ) => Promise<{ bytes: Uint8Array; mimeType: string; fileName: string }>;
  pickExeFile: () => Promise<{
    exePath: string;
    title: string;
    directory: string;
    source: GameSource;
  } | null>;
  scanInstalledGames: () => Promise<ExeGame[]>;
  launchExeGame: (game: ExeGame) => Promise<{
    launched: boolean;
    blocked?: boolean;
    activeGame?: { id: string; title: string; startedAt?: number } | null;
  }>;
  forceQuitActiveGame: () => Promise<boolean>;
  getActiveGameState: () => Promise<{ running: boolean; game: { id: string; title: string } | null }>;
  fetchSteamGridArtwork: (
    payload: string | { gameId?: string; title: string; steamAppId?: string },
  ) => Promise<ArtworkFetchResult>;
  fetchSteamOwnedGames: (
    steamId64: string,
  ) => Promise<{ appId: string; name: string; playtimeHours: number; coverUrl: string }[]>;
  fetchSteamWishlist: (
    steamId64: string,
  ) => Promise<{ steamAppId: string; title: string; coverUrl: string; source: 'steam' }[]>;
  fetchSteamTrophies: (steamId64: string, appId: string) => Promise<SteamTrophyReport>;
  syncSteamProfile: (payload?: { apiKey?: string; steamId?: string }) => Promise<SteamSyncData>;
  autoDetectSteamId: () => Promise<{
    steamId64: string | null;
    personaName: string | null;
    source: 'registry' | 'loginusers' | null;
  }>;
  connectSteamGuided: (payload?: { steamId?: string }) => Promise<{
    connected: boolean;
    cancelled: boolean;
    steamId64: string;
    personaName: string | null;
    detectedSource: 'registry' | 'loginusers' | null;
  }>;
  applyDisplaySettings: (display: LauncherSettings['display']) => Promise<boolean>;
  getAutoStart?: () => Promise<{ enabled: boolean; supported: boolean }>;
  setAutoStart?: (enabled: boolean) => Promise<{ enabled: boolean; supported: boolean }>;
  quitApp: () => Promise<void>;
  notify?: (payload: { title: string; body: string }) => Promise<boolean>;
  notifyNative: (payload: { title: string; body: string }) => Promise<boolean>;
  searchGifs?: (
    payload:
      | string
      | { query: string; giphyApiKey?: string; tenorApiKey?: string },
  ) => Promise<
    Array<{
      id: string;
      title: string;
      url: string;
      previewUrl?: string;
      mp4Url?: string;
      keywords: string[];
    }>
  >;
  captureScreenshot: () => Promise<{
    mediaUrl: string;
    dataUrl: string;
    fileName: string;
    byteLength: number;
  }>;
  getScreenSources?: () => Promise<ScreenShareSource[]>;
  toggleOverlay: () => Promise<boolean>;
  sendToggleOverlay?: () => void;
  closeOverlay: () => Promise<boolean>;
  registerOverlayShortcut: (accelerator: string) => Promise<boolean>;
  getDownloads: () => Promise<DownloadItem[]>;
  pauseDownload: (id: string) => Promise<boolean>;
  resumeDownload: (id: string) => Promise<boolean>;
  cancelDownload: (id: string) => Promise<boolean>;
  revealDownload: (id: string) => Promise<boolean>;
  getUpdaterState: () => Promise<SystemUpdaterState>;
  checkForSystemUpdate: () => Promise<SystemUpdaterState>;
  restartAndInstallUpdate: () => Promise<boolean>;
  fetchGamingNews?: (payload?: { forceRefresh?: boolean }) => Promise<NewsFeedResponse>;
  getDiscordRpcStatus?: () => Promise<DiscordRpcStatus>;
  configureDiscordRpc?: (payload: {
    enabled?: boolean;
    showBrowsing?: boolean;
    showElapsed?: boolean;
    clientId?: string;
  }) => Promise<DiscordRpcStatus>;
  setDiscordRpcPresence?: (payload: {
    mode?: 'playing' | 'browsing' | 'idle';
    gameTitle?: string;
    gameSource?: GameSource;
    selectedGameTitle?: string;
    libraryCount?: number;
    username?: string;
    startedAtMs?: number;
  }) => Promise<DiscordRpcStatus>;
  openExternal?: (url: string) => Promise<boolean>;
  onGameStateChange: (
    cb: (data: {
      running: boolean;
      elapsedHours?: number;
      gameId?: string;
      game?: { id: string; title: string; startedAt?: number } | null;
    }) => void,
  ) => () => void;
  onGameArtworkUpdated: (
    cb: (data: {
      gameId?: string | null;
      title?: string;
      steamAppId?: string;
      coverUrl: string;
      cover: string;
      boxArt: string;
      heroUrl: string;
    }) => void,
  ) => () => void;
  onDownloadsUpdate: (cb: (list: DownloadItem[]) => void) => () => void;
  onDownloadBlocked: (cb: (info: { filename: string; reason: string }) => void) => () => void;
  onOverlayToggled: (cb: (open: boolean) => void) => () => void;
  onUpdaterState: (cb: (state: SystemUpdaterState) => void) => () => void;
  onAuthConfirmedSignal?: (
    cb: (payload: EmailConfirmedSignalPayload) => void,
  ) => () => void;
  onDiscordRpcStatus?: (cb: (status: DiscordRpcStatus) => void) => () => void;
}

declare global {
  interface Window {
    electronAPI?: ElectronBridge;
  }
}

const BROWSER_STATE_KEY = 'aetherplay_state_v2';
const inFlightIpcCalls = new Map<string, Promise<unknown>>();

export function runDeduplicatedIpc<T>(key: string, task: () => Promise<T>): Promise<T> {
  const existing = inFlightIpcCalls.get(key);
  if (existing) {
    return existing as Promise<T>;
  }
  const promise = task().finally(() => {
    if (inFlightIpcCalls.get(key) === promise) {
      inFlightIpcCalls.delete(key);
    }
  });
  inFlightIpcCalls.set(key, promise);
  return promise;
}

export function isElectronRuntime(): boolean {
  return Boolean(window.electronAPI?.isElectron);
}

const VALID_THEME_IDS: readonly ThemeId[] = [
  'aether-white-gold',
  'aether-midnight-black',
  'aether-flow-blue',
  'aether-retro-grey',
  'aether-cosmic-red',
  'aether-galactic-purple',
];

export function normalizeThemeId(raw: unknown): ThemeId {
  const value = String(raw || '').trim();
  if ((VALID_THEME_IDS as readonly string[]).includes(value)) {
    return value as ThemeId;
  }
  if (value.endsWith('midnight-black')) return 'aether-midnight-black';
  if (value.endsWith('flow-blue')) return 'aether-flow-blue';
  if (value.endsWith('retro') || value.endsWith('retro-grey')) return 'aether-retro-grey';
  if (value.endsWith('cosmic-red')) return 'aether-cosmic-red';
  if (value.endsWith('galactic-purple')) return 'aether-galactic-purple';
  return 'aether-white-gold';
}

export async function getAutoStartEnabled(): Promise<{
  enabled: boolean;
  supported: boolean;
}> {
  if (window.electronAPI?.getAutoStart) {
    try {
      return await window.electronAPI.getAutoStart();
    } catch {
      return { enabled: false, supported: false };
    }
  }
  return { enabled: false, supported: false };
}

export async function setAutoStartEnabled(
  enabled: boolean,
): Promise<{ enabled: boolean; supported: boolean }> {
  if (window.electronAPI?.setAutoStart) {
    return window.electronAPI.setAutoStart(enabled);
  }
  return { enabled: false, supported: false };
}

export async function startEmailCallbackServer(): Promise<{
  ok: boolean;
  redirectUrl?: string;
  error?: string;
}> {
  if (window.electronAPI?.startEmailCallbackServer) {
    return window.electronAPI.startEmailCallbackServer();
  }
  const webRedirect =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'http://127.0.0.1:54321';
  return { ok: true, redirectUrl: webRedirect };
}

export async function stopEmailCallbackServer(): Promise<void> {
  if (window.electronAPI?.stopEmailCallbackServer) {
    await window.electronAPI.stopEmailCallbackServer().catch(() => undefined);
  }
}

export function subscribeToAuthConfirmedSignal(
  cb: (payload: EmailConfirmedSignalPayload) => void,
): () => void {
  if (window.electronAPI?.onAuthConfirmedSignal) {
    return window.electronAPI.onAuthConfirmedSignal(cb);
  }
  return () => {};
}

export async function loadPersistedState(): Promise<PersistedLauncherState> {
  const emptyDefault: PersistedLauncherState = {
    games: [],
    savedAccounts: [],
    activeProfileId: null,
    settings: DEFAULT_LAUNCHER_SETTINGS,
    wishlist: [],
    pinnedGameIds: [],
  };

  if (window.electronAPI) {
    try {
      const api = window.electronAPI;
      const raw = (await runDeduplicatedIpc('store:get', () =>
        api.storeGet(),
      )) as Partial<PersistedLauncherState> & {
        localProfiles?: UserProfile[];
      };
      const rawAccounts = Array.isArray(raw?.savedAccounts)
        ? raw.savedAccounts
        : Array.isArray(raw?.localProfiles)
          ? raw.localProfiles
          : [];
      return {
        games: Array.isArray(raw?.games) ? raw.games : [],
        savedAccounts: rawAccounts.filter((p) => p && p.isCloudAccount),
        activeProfileId: raw?.activeProfileId ?? null,
        settings: {
          ...DEFAULT_LAUNCHER_SETTINGS,
          ...(raw?.settings || {}),
          themeId: normalizeThemeId(raw?.settings?.themeId),
          customAudioUrl:
            raw?.settings?.customAudioUrl || raw?.settings?.customBgmUrl || '',
          customBgmUrl:
            raw?.settings?.customBgmUrl || raw?.settings?.customAudioUrl || '',
          display: {
            ...DEFAULT_LAUNCHER_SETTINGS.display,
            ...(raw?.settings?.display || {}),
          },
          overlay: {
            ...DEFAULT_LAUNCHER_SETTINGS.overlay,
            ...(raw?.settings?.overlay || {}),
          },
          controllerMappings: sanitizePersistedControllerMappings(
            raw?.settings?.controllerMappings,
          ),
        },
        wishlist: Array.isArray(raw?.wishlist) ? raw.wishlist : [],
        pinnedGameIds: Array.isArray(raw?.pinnedGameIds) ? raw.pinnedGameIds : [],
        initialScanDone: Boolean(raw?.initialScanDone),
        steamSync: raw?.steamSync ?? null,
      };
    } catch {
      return emptyDefault;
    }
  }

  try {
    const raw = localStorage.getItem(BROWSER_STATE_KEY);
    if (!raw) return emptyDefault;
    const parsed = JSON.parse(raw) as Partial<PersistedLauncherState> & {
      localProfiles?: UserProfile[];
    };
    const rawAccounts = Array.isArray(parsed?.savedAccounts)
      ? parsed.savedAccounts
      : Array.isArray(parsed?.localProfiles)
        ? parsed.localProfiles
        : [];
    return {
      games: Array.isArray(parsed?.games) ? parsed.games : [],
      savedAccounts: rawAccounts.filter((p) => p && p.isCloudAccount),
      activeProfileId: parsed?.activeProfileId ?? null,
      settings: {
        ...DEFAULT_LAUNCHER_SETTINGS,
        ...(parsed?.settings || {}),
        themeId: normalizeThemeId(parsed?.settings?.themeId),
        customAudioUrl:
          parsed?.settings?.customAudioUrl || parsed?.settings?.customBgmUrl || '',
        customBgmUrl:
          parsed?.settings?.customBgmUrl || parsed?.settings?.customAudioUrl || '',
        display: {
          ...DEFAULT_LAUNCHER_SETTINGS.display,
          ...(parsed?.settings?.display || {}),
        },
        overlay: {
          ...DEFAULT_LAUNCHER_SETTINGS.overlay,
          ...(parsed?.settings?.overlay || {}),
        },
        controllerMappings: sanitizePersistedControllerMappings(
          parsed?.settings?.controllerMappings,
        ),
      },
      wishlist: Array.isArray(parsed?.wishlist) ? parsed.wishlist : [],
      pinnedGameIds: Array.isArray(parsed?.pinnedGameIds) ? parsed.pinnedGameIds : [],
      initialScanDone: Boolean(parsed?.initialScanDone),
      steamSync: parsed?.steamSync ?? null,
    };
  } catch {
    return emptyDefault;
  }
}

export async function savePersistedState(
  partial: Partial<PersistedLauncherState>,
): Promise<void> {
  if (window.electronAPI) {
    await window.electronAPI.storeSet(partial);
    return;
  }

  try {
    const current = await loadPersistedState();
    const merged = { ...current, ...partial };
    localStorage.setItem(BROWSER_STATE_KEY, JSON.stringify(merged));
  } catch {
  }
}

export async function wipeAllLocalStorage(): Promise<void> {
  for (const key of Object.keys(browserSessionSecrets)) {
    delete browserSessionSecrets[key];
  }
  if (window.electronAPI) {
    await window.electronAPI.wipeAllData();
    return;
  }
  localStorage.removeItem(BROWSER_STATE_KEY);
}

export async function saveEncryptedSecret(key: string, value: string): Promise<void> {
  if (window.electronAPI) {
    await window.electronAPI.secretSet(key, value);
    return;
  }
  if (!value) {
    delete browserSessionSecrets[key];
  } else {
    browserSessionSecrets[key] = value;
  }
}

const browserSessionSecrets: Record<string, string> = {};

export async function getEncryptedSecrets(): Promise<Record<string, string>> {
  if (window.electronAPI) {
    const api = window.electronAPI;
    return runDeduplicatedIpc('secrets:getAll', () => api.secretGetAll());
  }
  return { ...browserSessionSecrets };
}

export function cleanExeDisplayName(fileName: string): string {
  const base = fileName.replace(/\.[^.]+$/, '');
  return (
    base
      .replace(/[_.-]+/g, ' ')
      .replace(/\b(win64|x64|shipping|dx12|dx11|launcher)\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim() || base
  );
}

export async function pickLocalMediaFile(
  kind: 'audio' | 'image' | 'video' | 'avatar' | 'cover',
  previousUrl?: string,
): Promise<{ mediaUrl: string; fileName: string; isVideo: boolean } | null> {
  if (window.electronAPI) {
    return window.electronAPI.pickAndCopyMedia(kind, previousUrl);
  }

  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept =
      kind === 'audio'
        ? 'audio/*'
        : kind === 'video'
          ? 'video/mp4,video/webm'
          : kind === 'avatar'
            ? 'image/*,video/mp4,video/webm'
            : 'image/*';
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) {
        resolve(null);
        return;
      }
      const isVideo = file.type.startsWith('video/');
      const url = URL.createObjectURL(file);
      resolve({ mediaUrl: url, fileName: file.name, isVideo });
    };
    input.click();
  });
}

export async function readLocalMediaBytes(
  mediaUrl: string,
): Promise<{ bytes: Uint8Array; mimeType: string; fileName: string } | null> {
  if (mediaUrl.startsWith('media://') && window.electronAPI?.readMediaForUpload) {
    return window.electronAPI.readMediaForUpload(mediaUrl);
  }
  return null;
}

export async function triggerNativeToast(
  title: string,
  body: string,
  dnd: boolean,
): Promise<void> {
  if (dnd) return;
  if (window.electronAPI) {
    const fn = window.electronAPI.notify || window.electronAPI.notifyNative;
    await fn({ title, body });
    return;
  }
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try {
      new Notification(title, { body, silent: true });
    } catch {
    }
  }
}

export async function captureScreenshotDataUrl(): Promise<{
  mediaUrl: string;
  dataUrl: string;
  fileName: string;
}> {
  if (window.electronAPI) {
    return window.electronAPI.captureScreenshot();
  }

  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const webglCanvas = document.querySelector('canvas');
    ctx.fillStyle = '#06080D';
    ctx.fillRect(0, 0, 1280, 720);
    if (webglCanvas) {
      try {
        ctx.drawImage(webglCanvas, 0, 0, 1280, 720);
      } catch {
      }
    }
    ctx.fillStyle = 'rgba(248, 250, 252, 0.85)';
    ctx.font = '600 22px "Outfit", sans-serif';
    ctx.fillText('AetherPlay Overlay Capture', 36, 52);
  }
  const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
  return {
    mediaUrl: dataUrl,
    dataUrl,
    fileName: `capture-${Date.now()}.jpg`,
  };
}

export async function getScreenShareSources(): Promise<ScreenShareSource[]> {
  if (window.electronAPI?.getScreenSources) {
    try {
      const list = await window.electronAPI.getScreenSources();
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }
  return [];
}

export function sanitizeSafeExternalUrl(rawUrl: string): string {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
  }
  return '';
}

export async function fetchGamingNewsFeed(
  options?: { forceRefresh?: boolean },
): Promise<NewsFeedResponse> {
  const forceRefresh = Boolean(options?.forceRefresh);
  if (window.electronAPI?.fetchGamingNews) {
    return window.electronAPI.fetchGamingNews({ forceRefresh });
  }

  try {
    const res = await fetch(
      `/api/gaming-news${forceRefresh ? '?refresh=1' : ''}`,
      { cache: 'no-store' },
    );
    if (res.ok) {
      const data = (await res.json()) as NewsFeedResponse;
      if (data && Array.isArray(data.items)) {
        return data;
      }
    }
  } catch {
  }

  return {
    ok: false,
    items: [],
    sources: [],
    fetchedAt: new Date().toISOString(),
    error: 'Unable to load gaming news feeds right now.',
  };
}
