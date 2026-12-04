import {
  sanitizePersistedControllerMappings,
} from './controllerMapping';
import {
  ArtworkFetchResult,
  DealsAndFreeGamesResponse,
  DEFAULT_LAUNCHER_SETTINGS,
  DiscordRpcStatus,
  DownloadItem,
  EmulatorId,
  EmulatorInstallProgress,
  EmulatorStatus,
  EmulatorStatusesMap,
  ExeGame,
  GameSource,
  LauncherSettings,
  NewsFeedResponse,
  PerformanceMetricsSnapshot,
  ScreenShareSource,
  SteamSyncData,
  SteamTrophyReport,
  SystemUpdaterState,
  ThemeId,
  TrophyUnlockToastEvent,
  UserProfile,
  WishlistItem,
} from '../types/launcher';

export interface PersistedLauncherState {
  deviceId?: string;
  games: ExeGame[];
  savedAccounts: UserProfile[];
  activeProfileId: string | null;
  settings: LauncherSettings;
  wishlist: WishlistItem[];
  pinnedGameIds: string[];
  initialScanDone?: boolean;
  steamSync?: SteamSyncData | null;
  hasAnyAccountData?: boolean;
  welcomeThemeId?: ThemeId;
  welcomeAudioUrl?: string;
  welcomeAudioName?: string;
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
  storeGet: (accountId?: string | null) => Promise<Partial<PersistedLauncherState>>;
  storeSet: (
    partial: Partial<PersistedLauncherState>,
    accountId?: string | null,
  ) => Promise<PersistedLauncherState>;
  storeWipeAccount?: (accountId: string) => Promise<boolean>;
  secretGetAll: (accountId?: string | null) => Promise<Record<string, string>>;
  secretSet: (
    key: string,
    value: string,
    accountId?: string | null,
  ) => Promise<boolean>;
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
    needsEmulatorInstall?: boolean;
    emulatorId?: EmulatorId;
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
  fetchDealsAndFreeGames?: (payload?: {
    wishlistItems?: Array<{ id: string; title: string; steamAppId?: string }>;
    forceRefresh?: boolean;
  }) => Promise<DealsAndFreeGamesResponse>;
  getPerformanceMetrics?: () => Promise<PerformanceMetricsSnapshot>;
  setOverlayHudMode?: (payload: { hudActive: boolean }) => Promise<boolean>;
  notifyTrophyUnlock?: (payload: TrophyUnlockToastEvent) => Promise<boolean>;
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
  getEmulatorStatuses?: () => Promise<EmulatorStatusesMap>;
  installEmulator?: (
    emulatorId: EmulatorId,
  ) => Promise<{ ok: boolean; exePath: string; status: EmulatorStatus }>;
  cancelEmulatorInstall?: (emulatorId: EmulatorId) => Promise<boolean>;
  uninstallEmulator?: (emulatorId: EmulatorId) => Promise<EmulatorStatus>;
  openEmulatorApp?: (emulatorId: EmulatorId) => Promise<boolean>;
  openEmulatorFolder?: (emulatorId: EmulatorId, kind?: 'install' | 'bios') => Promise<boolean>;
  pickCustomEmulatorExecutable?: (emulatorId: EmulatorId) => Promise<EmulatorStatus | null>;
  pickEmulatorGame?: (
    emulatorId: EmulatorId,
    pickFolder?: boolean,
  ) => Promise<{
    romPath: string;
    directory: string;
    title: string;
    source: 'ps3' | 'ps2';
    emulatorId: EmulatorId;
  } | null>;
  scanEmulatorFolder?: (emulatorId: EmulatorId) => Promise<{
    canceled: boolean;
    folder: string;
    games: ExeGame[];
  }>;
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
  onOverlayModeChanged?: (
    cb: (mode: { interactive: boolean; hudActive?: boolean }) => void,
  ) => () => void;
  onTrophyUnlocked?: (cb: (event: TrophyUnlockToastEvent) => void) => () => void;
  onUpdaterState: (cb: (state: SystemUpdaterState) => void) => () => void;
  onAuthConfirmedSignal?: (
    cb: (payload: EmailConfirmedSignalPayload) => void,
  ) => () => void;
  onDiscordRpcStatus?: (cb: (status: DiscordRpcStatus) => void) => () => void;
  onEmulatorProgress?: (cb: (progress: EmulatorInstallProgress) => void) => () => void;
  onEmulatorStatusesChanged?: (cb: (statuses: EmulatorStatusesMap) => void) => () => void;
}

declare global {
  interface Window {
    electronAPI?: ElectronBridge;
  }
}

const BROWSER_STATE_KEY = 'aetherplay_state_v2';
const BROWSER_DEVICE_ID_KEY = 'aetherplay_device_id_v1';
const SCOPED_SECRET_KEYS = new Set([
  'steamGridDbApiKey',
  'steamWebApiKey',
  'giphyApiKey',
  'tenorApiKey',
  'supabaseRefreshToken',
  'activeSessionId',
]);

const inFlightIpcCalls = new Map<string, Promise<unknown>>();
const browserSessionSecrets: Record<string, string> = {};

interface BrowserAccountBucket {
  games: ExeGame[];
  wishlist: WishlistItem[];
  pinnedGameIds: string[];
  settings: Partial<LauncherSettings> | null;
  steamSync: SteamSyncData | null;
  initialScanDone: boolean;
}

interface BrowserRawStoreV2 {
  version: 2;
  deviceId: string;
  activeProfileId: string | null;
  savedAccounts: UserProfile[];
  welcomeThemeId: ThemeId;
  welcomeAudioUrl: string;
  welcomeAudioName: string;
  accountData: Record<string, BrowserAccountBucket>;
}

function generateRandomId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function getOrCreateLocalDeviceId(): string {
  if (typeof localStorage === 'undefined') return generateRandomId();
  try {
    const existing = localStorage.getItem(BROWSER_DEVICE_ID_KEY);
    if (existing && existing.trim()) return existing.trim();
    const created = generateRandomId();
    localStorage.setItem(BROWSER_DEVICE_ID_KEY, created);
    return created;
  } catch {
    return generateRandomId();
  }
}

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

function buildNormalizedSettings(
  rawSettings: Partial<LauncherSettings> | null | undefined,
  fallbackWelcome?: { themeId?: ThemeId; audioUrl?: string; audioName?: string },
): LauncherSettings {
  return {
    ...DEFAULT_LAUNCHER_SETTINGS,
    ...(rawSettings || {}),
    themeId: normalizeThemeId(rawSettings?.themeId ?? fallbackWelcome?.themeId),
    customAudioUrl:
      rawSettings?.customAudioUrl || rawSettings?.customBgmUrl || '',
    customBgmUrl:
      rawSettings?.customBgmUrl || rawSettings?.customAudioUrl || '',
    welcomeAudioUrl:
      rawSettings?.welcomeAudioUrl ?? fallbackWelcome?.audioUrl ?? '',
    welcomeAudioName:
      rawSettings?.welcomeAudioName ?? fallbackWelcome?.audioName ?? '',
    display: {
      ...DEFAULT_LAUNCHER_SETTINGS.display,
      ...(rawSettings?.display || {}),
    },
    overlay: {
      ...DEFAULT_LAUNCHER_SETTINGS.overlay,
      ...(rawSettings?.overlay || {}),
    },
    controllerMappings: sanitizePersistedControllerMappings(
      rawSettings?.controllerMappings,
    ),
  };
}

function readBrowserRawStore(): BrowserRawStoreV2 {
  const deviceId = getOrCreateLocalDeviceId();
  const empty: BrowserRawStoreV2 = {
    version: 2,
    deviceId,
    activeProfileId: null,
    savedAccounts: [],
    welcomeThemeId: 'aether-white-gold',
    welcomeAudioUrl: '',
    welcomeAudioName: '',
    accountData: {},
  };

  try {
    const rawStr = localStorage.getItem(BROWSER_STATE_KEY);
    if (!rawStr) return empty;
    const parsed = JSON.parse(rawStr) as Partial<BrowserRawStoreV2> &
      Partial<PersistedLauncherState> & {
        localProfiles?: UserProfile[];
      };

    const rawAccounts = Array.isArray(parsed?.savedAccounts)
      ? parsed.savedAccounts
      : Array.isArray(parsed?.localProfiles)
        ? parsed.localProfiles
        : [];
    const savedAccounts = rawAccounts.filter((p) => p && p.isCloudAccount && p.id);
    const activeProfileId =
      typeof parsed?.activeProfileId === 'string' && parsed.activeProfileId.trim()
        ? parsed.activeProfileId.trim()
        : null;

    const accountData: Record<string, BrowserAccountBucket> = {};
    if (parsed?.accountData && typeof parsed.accountData === 'object') {
      for (const [uid, bucket] of Object.entries(parsed.accountData)) {
        if (!uid) continue;
        accountData[uid] = {
          games: Array.isArray(bucket?.games) ? bucket.games : [],
          wishlist: Array.isArray(bucket?.wishlist) ? bucket.wishlist : [],
          pinnedGameIds: Array.isArray(bucket?.pinnedGameIds) ? bucket.pinnedGameIds : [],
          settings: bucket?.settings || null,
          steamSync: bucket?.steamSync ?? null,
          initialScanDone: Boolean(bucket?.initialScanDone),
        };
      }
    }

    const hasLegacy =
      (Array.isArray(parsed?.games) && parsed.games.length > 0) ||
      (Array.isArray(parsed?.wishlist) && parsed.wishlist.length > 0) ||
      Boolean(parsed?.settings) ||
      Boolean(parsed?.steamSync);

    if (hasLegacy && Object.keys(accountData).length === 0) {
      const ownerId = activeProfileId || savedAccounts[0]?.id || null;
      if (ownerId) {
        accountData[ownerId] = {
          games: Array.isArray(parsed?.games) ? parsed.games : [],
          wishlist: Array.isArray(parsed?.wishlist) ? parsed.wishlist : [],
          pinnedGameIds: Array.isArray(parsed?.pinnedGameIds) ? parsed.pinnedGameIds : [],
          settings: parsed?.settings || null,
          steamSync: parsed?.steamSync ?? null,
          initialScanDone: Boolean(parsed?.initialScanDone),
        };
      }
    }

    const next: BrowserRawStoreV2 = {
      version: 2,
      deviceId: parsed?.deviceId || deviceId,
      activeProfileId,
      savedAccounts,
      welcomeThemeId: normalizeThemeId(
        parsed?.welcomeThemeId ?? parsed?.settings?.themeId,
      ),
      welcomeAudioUrl:
        typeof parsed?.welcomeAudioUrl === 'string'
          ? parsed.welcomeAudioUrl
          : parsed?.settings?.welcomeAudioUrl || '',
      welcomeAudioName:
        typeof parsed?.welcomeAudioName === 'string'
          ? parsed.welcomeAudioName
          : parsed?.settings?.welcomeAudioName || '',
      accountData,
    };
    return next;
  } catch {
    return empty;
  }
}

function writeBrowserRawStore(store: BrowserRawStoreV2): void {
  try {
    localStorage.setItem(BROWSER_STATE_KEY, JSON.stringify(store));
  } catch {
  }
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

export async function loadPersistedState(
  accountIdOverride?: string | null,
): Promise<PersistedLauncherState> {
  const emptyDefault: PersistedLauncherState = {
    deviceId: getOrCreateLocalDeviceId(),
    games: [],
    savedAccounts: [],
    activeProfileId: null,
    settings: DEFAULT_LAUNCHER_SETTINGS,
    wishlist: [],
    pinnedGameIds: [],
    initialScanDone: false,
    steamSync: null,
    hasAnyAccountData: false,
    welcomeThemeId: 'aether-white-gold',
    welcomeAudioUrl: '',
    welcomeAudioName: '',
  };

  if (window.electronAPI) {
    try {
      const api = window.electronAPI;
      const dedupeKey =
        accountIdOverride !== undefined
          ? `store:get:${accountIdOverride || 'none'}`
          : 'store:get';
      const raw = (await runDeduplicatedIpc(dedupeKey, () =>
        api.storeGet(accountIdOverride),
      )) as Partial<PersistedLauncherState> & {
        localProfiles?: UserProfile[];
      };
      const rawAccounts = Array.isArray(raw?.savedAccounts)
        ? raw.savedAccounts
        : Array.isArray(raw?.localProfiles)
          ? raw.localProfiles
          : [];
      return {
        deviceId: raw?.deviceId || getOrCreateLocalDeviceId(),
        games: Array.isArray(raw?.games) ? raw.games : [],
        savedAccounts: rawAccounts.filter((p) => p && p.isCloudAccount),
        activeProfileId: raw?.activeProfileId ?? null,
        settings: buildNormalizedSettings(raw?.settings, {
          themeId: raw?.welcomeThemeId,
          audioUrl: raw?.welcomeAudioUrl,
          audioName: raw?.welcomeAudioName,
        }),
        wishlist: Array.isArray(raw?.wishlist) ? raw.wishlist : [],
        pinnedGameIds: Array.isArray(raw?.pinnedGameIds) ? raw.pinnedGameIds : [],
        initialScanDone: Boolean(raw?.initialScanDone),
        steamSync: raw?.steamSync ?? null,
        hasAnyAccountData: Boolean(raw?.hasAnyAccountData),
        welcomeThemeId: normalizeThemeId(raw?.welcomeThemeId),
        welcomeAudioUrl: raw?.welcomeAudioUrl || '',
        welcomeAudioName: raw?.welcomeAudioName || '',
      };
    } catch {
      return emptyDefault;
    }
  }

  const rawStore = readBrowserRawStore();
  const targetId =
    accountIdOverride !== undefined ? accountIdOverride : rawStore.activeProfileId;
  const bucket = targetId ? rawStore.accountData[targetId] : undefined;
  const hasOtherAccounts = Object.keys(rawStore.accountData).some(
    (uid) => uid !== targetId,
  );

  return {
    deviceId: rawStore.deviceId,
    games: bucket?.games || [],
    savedAccounts: rawStore.savedAccounts,
    activeProfileId: rawStore.activeProfileId,
    settings: buildNormalizedSettings(bucket?.settings, {
      themeId: rawStore.welcomeThemeId,
      audioUrl: rawStore.welcomeAudioUrl,
      audioName: rawStore.welcomeAudioName,
    }),
    wishlist: bucket?.wishlist || [],
    pinnedGameIds: bucket?.pinnedGameIds || [],
    initialScanDone: targetId
      ? Boolean(bucket?.initialScanDone || (hasOtherAccounts && !bucket))
      : true,
    steamSync: bucket?.steamSync ?? null,
    hasAnyAccountData: Object.keys(rawStore.accountData).length > 0,
    welcomeThemeId: rawStore.welcomeThemeId,
    welcomeAudioUrl: rawStore.welcomeAudioUrl,
    welcomeAudioName: rawStore.welcomeAudioName,
  };
}

export async function savePersistedState(
  partial: Partial<PersistedLauncherState>,
  accountIdOverride?: string | null,
): Promise<void> {
  if (window.electronAPI) {
    await window.electronAPI.storeSet(partial, accountIdOverride);
    return;
  }

  try {
    const rawStore = readBrowserRawStore();
    if (Array.isArray(partial.savedAccounts)) {
      rawStore.savedAccounts = partial.savedAccounts.filter(
        (p) => p && p.isCloudAccount && p.id,
      );
    }
    if (partial.activeProfileId !== undefined) {
      rawStore.activeProfileId = partial.activeProfileId || null;
    }
    if (partial.welcomeThemeId) {
      rawStore.welcomeThemeId = normalizeThemeId(partial.welcomeThemeId);
    }
    if (typeof partial.welcomeAudioUrl === 'string') {
      rawStore.welcomeAudioUrl = partial.welcomeAudioUrl;
    }
    if (typeof partial.welcomeAudioName === 'string') {
      rawStore.welcomeAudioName = partial.welcomeAudioName;
    }

    const targetId =
      accountIdOverride !== undefined ? accountIdOverride : rawStore.activeProfileId;
    const hasAccountFields =
      partial.games !== undefined ||
      partial.wishlist !== undefined ||
      partial.pinnedGameIds !== undefined ||
      partial.settings !== undefined ||
      partial.steamSync !== undefined ||
      partial.initialScanDone !== undefined;

    if (hasAccountFields && targetId) {
      const existing: BrowserAccountBucket = rawStore.accountData[targetId] || {
        games: [],
        wishlist: [],
        pinnedGameIds: [],
        settings: null,
        steamSync: null,
        initialScanDone: false,
      };
      const updated: BrowserAccountBucket = { ...existing };
      if (Array.isArray(partial.games)) updated.games = partial.games;
      if (Array.isArray(partial.wishlist)) updated.wishlist = partial.wishlist;
      if (Array.isArray(partial.pinnedGameIds)) {
        updated.pinnedGameIds = partial.pinnedGameIds;
      }
      if (partial.settings !== undefined) {
        updated.settings = partial.settings;
        if (partial.settings?.themeId) {
          rawStore.welcomeThemeId = normalizeThemeId(partial.settings.themeId);
        }
        if (typeof partial.settings?.welcomeAudioUrl === 'string') {
          rawStore.welcomeAudioUrl = partial.settings.welcomeAudioUrl;
        }
        if (typeof partial.settings?.welcomeAudioName === 'string') {
          rawStore.welcomeAudioName = partial.settings.welcomeAudioName;
        }
      }
      if (partial.steamSync !== undefined) {
        updated.steamSync = partial.steamSync;
      }
      if (partial.initialScanDone !== undefined) {
        updated.initialScanDone = Boolean(partial.initialScanDone);
      }
      rawStore.accountData[targetId] = updated;
    } else if (partial.settings && !targetId) {
      if (partial.settings.themeId) {
        rawStore.welcomeThemeId = normalizeThemeId(partial.settings.themeId);
      }
      if (typeof partial.settings.welcomeAudioUrl === 'string') {
        rawStore.welcomeAudioUrl = partial.settings.welcomeAudioUrl;
      }
      if (typeof partial.settings.welcomeAudioName === 'string') {
        rawStore.welcomeAudioName = partial.settings.welcomeAudioName;
      }
    }

    writeBrowserRawStore(rawStore);
  } catch {
  }
}

export async function wipeAccountLocalStorage(accountId: string): Promise<void> {
  if (!accountId) return;
  for (const key of Object.keys(browserSessionSecrets)) {
    if (key.endsWith(`:${accountId}`)) {
      delete browserSessionSecrets[key];
    }
  }
  if (window.electronAPI?.storeWipeAccount) {
    await window.electronAPI.storeWipeAccount(accountId);
    return;
  }
  const rawStore = readBrowserRawStore();
  delete rawStore.accountData[accountId];
  rawStore.savedAccounts = rawStore.savedAccounts.filter((p) => p.id !== accountId);
  if (rawStore.activeProfileId === accountId) {
    rawStore.activeProfileId = null;
  }
  writeBrowserRawStore(rawStore);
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

export async function saveEncryptedSecret(
  key: string,
  value: string,
  accountIdOverride?: string | null,
): Promise<void> {
  if (window.electronAPI) {
    await window.electronAPI.secretSet(key, value, accountIdOverride);
    return;
  }
  const rawStore = readBrowserRawStore();
  const activeId =
    accountIdOverride !== undefined ? accountIdOverride : rawStore.activeProfileId;
  let storageKey = key;
  if (!key.includes(':') && SCOPED_SECRET_KEYS.has(key)) {
    if (!activeId) return;
    storageKey = `${key}:${activeId}`;
  }
  if (!value) {
    delete browserSessionSecrets[storageKey];
  } else {
    browserSessionSecrets[storageKey] = value;
  }
}

export async function getEncryptedSecrets(
  accountIdOverride?: string | null,
): Promise<Record<string, string>> {
  if (window.electronAPI) {
    const api = window.electronAPI;
    const dedupeKey =
      accountIdOverride !== undefined
        ? `secrets:getAll:${accountIdOverride || 'none'}`
        : 'secrets:getAll';
    return runDeduplicatedIpc(dedupeKey, () => api.secretGetAll(accountIdOverride));
  }
  const rawStore = readBrowserRawStore();
  const activeId =
    accountIdOverride !== undefined ? accountIdOverride : rawStore.activeProfileId;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(browserSessionSecrets)) {
    const colonIdx = k.indexOf(':');
    if (colonIdx > 0) {
      const base = k.slice(0, colonIdx);
      const owner = k.slice(colonIdx + 1);
      out[k] = v;
      if (SCOPED_SECRET_KEYS.has(base) && activeId && owner === activeId) {
        out[base] = v;
      }
    } else if (!SCOPED_SECRET_KEYS.has(k)) {
      out[k] = v;
    }
  }
  return out;
}

export function cleanExeDisplayName(fileName: string): string {
  const base = fileName.replace(/\.[^.]+$/, '');
  return (
    base
      .replace(/[_.-]+/g, ' ')
      .replace(/\b(win64|win32|x64|x86|amd64|shipping|dx12|dx11|vulkan|retail|launcher)\b/gi, '')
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

export async function fetchDealsAndFreeGamesFeed(options?: {
  wishlistItems?: Array<{ id: string; title: string; steamAppId?: string }>;
  forceRefresh?: boolean;
}): Promise<DealsAndFreeGamesResponse> {
  const payload = {
    wishlistItems: options?.wishlistItems || [],
    forceRefresh: Boolean(options?.forceRefresh),
  };

  if (window.electronAPI?.fetchDealsAndFreeGames) {
    try {
      return await window.electronAPI.fetchDealsAndFreeGames(payload);
    } catch {
    }
  }

  try {
    const res = await fetch('/api/deals-feed', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      cache: 'no-store',
    });
    if (res.ok) {
      const data = (await res.json()) as DealsAndFreeGamesResponse;
      if (data && Array.isArray(data.freeGames)) {
        return data;
      }
    }
  } catch {
  }

  return {
    ok: false,
    freeGames: [],
    wishlistPrices: {},
    fetchedAt: new Date().toISOString(),
    error: 'Unable to reach storefront deals right now.',
  };
}

export async function samplePerformanceMetrics(
  sessionStartedAtMs?: number | null,
): Promise<PerformanceMetricsSnapshot> {
  if (window.electronAPI?.getPerformanceMetrics) {
    try {
      return await window.electronAPI.getPerformanceMetrics();
    } catch {
    }
  }

  const nav = typeof navigator !== 'undefined'
    ? (navigator as Navigator & {
        deviceMemory?: number;
        getBattery?: () => Promise<{ charging: boolean; level: number }>;
      })
    : undefined;
  let onBattery: boolean | null = null;
  let batteryPercent: number | null = null;
  if (nav?.getBattery) {
    try {
      const bat = await nav.getBattery();
      onBattery = !bat.charging;
      batteryPercent = Math.round(bat.level * 100);
    } catch {
    }
  }

  const perfMem =
    typeof performance !== 'undefined'
      ? (performance as Performance & {
          memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number };
        }).memory
      : undefined;
  const totalGb = nav?.deviceMemory || 16;
  const launcherRamMb = perfMem
    ? Math.round(perfMem.usedJSHeapSize / (1024 * 1024))
    : 0;
  const sessionSeconds = sessionStartedAtMs
    ? Math.max(0, Math.floor((Date.now() - sessionStartedAtMs) / 1000))
    : 0;

  return {
    cpuPercent: 0,
    ramUsedGb: Number((launcherRamMb / 1024).toFixed(2)),
    ramTotalGb: totalGb,
    ramPercent: Math.min(100, Math.round(((launcherRamMb / 1024) / totalGb) * 100)),
    launcherRamMb,
    onBattery,
    batteryPercent,
    sessionSeconds,
    sampledAt: Date.now(),
  };
}

export const DEFAULT_EMULATOR_STATUSES: EmulatorStatusesMap = {
  rpcs3: {
    id: 'rpcs3',
    name: 'RPCS3',
    consoleName: 'PlayStation 3 (PS3)',
    source: 'ps3',
    installed: false,
    exePath: '',
    installDir: '',
    biosDir: '',
    version: '',
    customPath: false,
    updatedAt: null,
    downloading: false,
    progress: null,
    legalNotice:
      'Requires your own legally dumped PS3 game backups and official Sony PS3 firmware (PS3UPDAT.PUP). No games or firmware are bundled or downloaded.',
    setupHint:
      'Open RPCS3 -> File -> Install Firmware to install your official PS3UPDAT.PUP file before launching PS3 games.',
    quickstartUrl: 'https://rpcs3.net/quickstart',
    releasesPageUrl: 'https://github.com/RPCS3/rpcs3-binaries-win/releases',
  },
  pcsx2: {
    id: 'pcsx2',
    name: 'PCSX2',
    consoleName: 'PlayStation 2 (PS2)',
    source: 'ps2',
    installed: false,
    exePath: '',
    installDir: '',
    biosDir: '',
    version: '',
    customPath: false,
    updatedAt: null,
    downloading: false,
    progress: null,
    legalNotice:
      'Requires your own legally dumped PS2 BIOS and disc backups from hardware you own. No BIOS images or ROMs/ISOs are included or downloaded.',
    setupHint:
      'Place your own dumped PS2 BIOS file in the PCSX2 bios folder or select it in Open PCSX2 -> Settings -> BIOS.',
    quickstartUrl: 'https://pcsx2.net/docs/setup/wizard/',
    releasesPageUrl: 'https://github.com/PCSX2/pcsx2/releases',
  },
};
