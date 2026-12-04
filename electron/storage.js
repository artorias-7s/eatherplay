'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { app, safeStorage } = require('electron');

const SCOPED_SECRET_KEYS = new Set([
  'steamGridDbApiKey',
  'steamWebApiKey',
  'giphyApiKey',
  'tenorApiKey',
  'supabaseRefreshToken',
  'activeSessionId',
]);

function getBaseDirs() {
  const userData = app.getPath('userData');
  const mediaDir = path.join(userData, 'media');
  const artworkDir = path.join(userData, 'artwork');
  return {
    userData,
    mediaDir,
    artworkDir,
    stateFile: path.join(userData, 'launcher-state.json'),
    secretsFile: path.join(userData, 'secrets.vault.json'),
  };
}

function ensureDirs() {
  const dirs = getBaseDirs();
  fs.mkdirSync(dirs.userData, { recursive: true });
  fs.mkdirSync(dirs.mediaDir, { recursive: true });
  fs.mkdirSync(dirs.artworkDir, { recursive: true });
  return dirs;
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, data) {
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

let cachedRawStore = null;

function cloneStateSafe(obj) {
  try {
    return structuredClone(obj);
  } catch {
    return JSON.parse(JSON.stringify(obj));
  }
}

function createEmptyAccountBucket() {
  return {
    games: [],
    wishlist: [],
    pinnedGameIds: [],
    settings: null,
    steamSync: null,
    initialScanDone: false,
  };
}

function normalizeAccountBucket(rawBucket) {
  const bucket = rawBucket && typeof rawBucket === 'object' ? { ...rawBucket } : {};
  return {
    games: Array.isArray(bucket.games) ? bucket.games : [],
    wishlist: Array.isArray(bucket.wishlist) ? bucket.wishlist : [],
    pinnedGameIds: Array.isArray(bucket.pinnedGameIds) ? bucket.pinnedGameIds : [],
    settings:
      bucket.settings && typeof bucket.settings === 'object' ? { ...bucket.settings } : null,
    steamSync:
      bucket.steamSync && typeof bucket.steamSync === 'object' ? { ...bucket.steamSync } : null,
    initialScanDone: Boolean(bucket.initialScanDone),
  };
}

function readRawVault() {
  const { secretsFile } = ensureDirs();
  return readJsonSafe(secretsFile, {});
}

function writeRawVault(vault) {
  const { secretsFile } = ensureDirs();
  writeJsonAtomic(secretsFile, vault);
}

function migrateLegacyUnscopedSecretsIfNeeded(ownerId) {
  if (!ownerId) return;
  try {
    const vault = readRawVault();
    let changed = false;
    for (const key of SCOPED_SECRET_KEYS) {
      if (key === 'supabaseRefreshToken' || key === 'activeSessionId') continue;
      const scopedKey = `${key}:${ownerId}`;
      if (vault[key] && !vault[scopedKey]) {
        vault[scopedKey] = vault[key];
        delete vault[key];
        changed = true;
      } else if (vault[key]) {
        delete vault[key];
        changed = true;
      }
    }
    if (changed) {
      writeRawVault(vault);
    }
  } catch {
  }
}

function normalizeStoreStructure(rawInput) {
  const raw = rawInput && typeof rawInput === 'object' ? { ...rawInput } : {};
  const rawAccounts = Array.isArray(raw.savedAccounts)
    ? raw.savedAccounts
    : Array.isArray(raw.localProfiles)
      ? raw.localProfiles
      : [];
  const savedAccounts = rawAccounts.filter((p) => p && p.isCloudAccount && p.id);
  const activeProfileId =
    typeof raw.activeProfileId === 'string' && raw.activeProfileId.trim()
      ? raw.activeProfileId.trim()
      : null;

  const deviceId =
    typeof raw.deviceId === 'string' && raw.deviceId.trim()
      ? raw.deviceId.trim()
      : crypto.randomUUID();

  const accountData = {};
  if (raw.accountData && typeof raw.accountData === 'object') {
    for (const [uid, bucket] of Object.entries(raw.accountData)) {
      if (uid && typeof uid === 'string') {
        accountData[uid] = normalizeAccountBucket(bucket);
      }
    }
  }

  const hasLegacyPayload =
    (Array.isArray(raw.games) && raw.games.length > 0) ||
    (Array.isArray(raw.wishlist) && raw.wishlist.length > 0) ||
    (raw.settings && typeof raw.settings === 'object') ||
    (raw.steamSync && typeof raw.steamSync === 'object') ||
    Boolean(raw.initialScanDone);

  if (hasLegacyPayload && Object.keys(accountData).length === 0) {
    const legacyOwnerId = activeProfileId || savedAccounts[0]?.id || null;
    if (legacyOwnerId) {
      accountData[legacyOwnerId] = normalizeAccountBucket({
        games: raw.games,
        wishlist: raw.wishlist,
        pinnedGameIds: raw.pinnedGameIds,
        settings: raw.settings,
        steamSync: raw.steamSync,
        initialScanDone: raw.initialScanDone,
      });
      migrateLegacyUnscopedSecretsIfNeeded(legacyOwnerId);
    }
  }

  const welcomeThemeId =
    typeof raw.welcomeThemeId === 'string' && raw.welcomeThemeId.trim()
      ? raw.welcomeThemeId.trim()
      : raw.settings?.themeId || 'aether-white-gold';
  const welcomeAudioUrl =
    typeof raw.welcomeAudioUrl === 'string'
      ? raw.welcomeAudioUrl
      : raw.settings?.welcomeAudioUrl || '';
  const welcomeAudioName =
    typeof raw.welcomeAudioName === 'string'
      ? raw.welcomeAudioName
      : raw.settings?.welcomeAudioName || '';

  return {
    version: 2,
    deviceId,
    activeProfileId,
    savedAccounts,
    welcomeThemeId,
    welcomeAudioUrl,
    welcomeAudioName,
    accountData,
  };
}

function loadRawStore() {
  if (cachedRawStore) {
    return cloneStateSafe(cachedRawStore);
  }
  const { stateFile } = ensureDirs();
  const raw = readJsonSafe(stateFile, {});
  const normalized = normalizeStoreStructure(raw);
  cachedRawStore = cloneStateSafe(normalized);
  if (
    raw &&
    (raw.version !== 2 ||
      'games' in raw ||
      'wishlist' in raw ||
      'settings' in raw ||
      'localProfiles' in raw ||
      !raw.deviceId)
  ) {
    try {
      writeJsonAtomic(stateFile, normalized);
    } catch {
    }
  }
  return cloneStateSafe(cachedRawStore);
}

function writeRawStore(nextRawStore) {
  const { stateFile } = ensureDirs();
  cachedRawStore = cloneStateSafe(nextRawStore);
  writeJsonAtomic(stateFile, nextRawStore);
  return cloneStateSafe(cachedRawStore);
}

function projectViewState(rawStore, accountIdOverride) {
  const targetAccountId =
    accountIdOverride !== undefined ? accountIdOverride : rawStore.activeProfileId;

  const bucket =
    targetAccountId && rawStore.accountData[targetAccountId]
      ? normalizeAccountBucket(rawStore.accountData[targetAccountId])
      : createEmptyAccountBucket();

  const hasAnyOtherAccountData = Object.keys(rawStore.accountData || {}).some(
    (uid) => uid !== targetAccountId,
  );

  const effectiveSettings = bucket.settings
    ? {
        ...bucket.settings,
        welcomeAudioUrl:
          bucket.settings.welcomeAudioUrl ?? rawStore.welcomeAudioUrl ?? '',
        welcomeAudioName:
          bucket.settings.welcomeAudioName ?? rawStore.welcomeAudioName ?? '',
      }
    : targetAccountId
      ? null
      : {
          themeId: rawStore.welcomeThemeId || 'aether-white-gold',
          welcomeAudioUrl: rawStore.welcomeAudioUrl || '',
          welcomeAudioName: rawStore.welcomeAudioName || '',
        };

  return {
    deviceId: rawStore.deviceId,
    activeProfileId: rawStore.activeProfileId,
    savedAccounts: rawStore.savedAccounts,
    games: bucket.games,
    wishlist: bucket.wishlist,
    pinnedGameIds: bucket.pinnedGameIds,
    settings: effectiveSettings,
    steamSync: bucket.steamSync,
    initialScanDone: targetAccountId
      ? bucket.initialScanDone || (hasAnyOtherAccountData && !rawStore.accountData[targetAccountId])
      : true,
    hasAnyAccountData: Object.keys(rawStore.accountData || {}).length > 0,
    welcomeThemeId: rawStore.welcomeThemeId || 'aether-white-gold',
    welcomeAudioUrl: rawStore.welcomeAudioUrl || '',
    welcomeAudioName: rawStore.welcomeAudioName || '',
  };
}

function loadState(accountIdOverride) {
  const rawStore = loadRawStore();
  return projectViewState(rawStore, accountIdOverride);
}

function saveState(nextState, accountIdOverride) {
  const rawStore = loadRawStore();
  const patch = nextState && typeof nextState === 'object' ? { ...nextState } : {};

  if (Array.isArray(patch.savedAccounts)) {
    rawStore.savedAccounts = patch.savedAccounts.filter((p) => p && p.isCloudAccount && p.id);
  }
  if (patch.activeProfileId !== undefined) {
    rawStore.activeProfileId =
      typeof patch.activeProfileId === 'string' && patch.activeProfileId.trim()
        ? patch.activeProfileId.trim()
        : null;
  }
  if (typeof patch.welcomeThemeId === 'string' && patch.welcomeThemeId.trim()) {
    rawStore.welcomeThemeId = patch.welcomeThemeId.trim();
  }
  if (typeof patch.welcomeAudioUrl === 'string') {
    rawStore.welcomeAudioUrl = patch.welcomeAudioUrl;
  }
  if (typeof patch.welcomeAudioName === 'string') {
    rawStore.welcomeAudioName = patch.welcomeAudioName;
  }

  const targetAccountId =
    accountIdOverride !== undefined ? accountIdOverride : rawStore.activeProfileId;

  const hasAccountFields =
    patch.games !== undefined ||
    patch.wishlist !== undefined ||
    patch.pinnedGameIds !== undefined ||
    patch.settings !== undefined ||
    patch.steamSync !== undefined ||
    patch.initialScanDone !== undefined;

  if (hasAccountFields && targetAccountId) {
    const existing = rawStore.accountData[targetAccountId]
      ? normalizeAccountBucket(rawStore.accountData[targetAccountId])
      : createEmptyAccountBucket();

    const updatedBucket = { ...existing };
    if (Array.isArray(patch.games)) updatedBucket.games = patch.games;
    if (Array.isArray(patch.wishlist)) updatedBucket.wishlist = patch.wishlist;
    if (Array.isArray(patch.pinnedGameIds)) {
      updatedBucket.pinnedGameIds = patch.pinnedGameIds;
    }
    if (patch.settings !== undefined) {
      updatedBucket.settings =
        patch.settings && typeof patch.settings === 'object'
          ? { ...patch.settings }
          : null;
      if (patch.settings?.themeId) {
        rawStore.welcomeThemeId = patch.settings.themeId;
      }
      if (typeof patch.settings?.welcomeAudioUrl === 'string') {
        rawStore.welcomeAudioUrl = patch.settings.welcomeAudioUrl;
      }
      if (typeof patch.settings?.welcomeAudioName === 'string') {
        rawStore.welcomeAudioName = patch.settings.welcomeAudioName;
      }
    }
    if (patch.steamSync !== undefined) {
      updatedBucket.steamSync =
        patch.steamSync && typeof patch.steamSync === 'object'
          ? { ...patch.steamSync }
          : null;
    }
    if (patch.initialScanDone !== undefined) {
      updatedBucket.initialScanDone = Boolean(patch.initialScanDone);
    }

    rawStore.accountData[targetAccountId] = updatedBucket;
  } else if (patch.settings && typeof patch.settings === 'object' && !targetAccountId) {
    if (patch.settings.themeId) rawStore.welcomeThemeId = patch.settings.themeId;
    if (typeof patch.settings.welcomeAudioUrl === 'string') {
      rawStore.welcomeAudioUrl = patch.settings.welcomeAudioUrl;
    }
    if (typeof patch.settings.welcomeAudioName === 'string') {
      rawStore.welcomeAudioName = patch.settings.welcomeAudioName;
    }
  }

  writeRawStore(rawStore);
  return projectViewState(rawStore, targetAccountId);
}

function decryptVaultEntry(entry) {
  if (!entry || typeof entry.payload !== 'string') return '';
  try {
    if (entry.encrypted && safeStorage.isEncryptionAvailable()) {
      const buf = Buffer.from(entry.payload, 'base64');
      return safeStorage.decryptString(buf);
    }
    if (!entry.encrypted) {
      return Buffer.from(entry.payload, 'base64').toString('utf8');
    }
  } catch {
    return '';
  }
  return '';
}

function getSecrets(accountIdOverride) {
  const rawStore = loadRawStore();
  const activeAccountId =
    accountIdOverride !== undefined ? accountIdOverride : rawStore.activeProfileId;
  const vault = readRawVault();
  const out = {};

  for (const [key, entry] of Object.entries(vault)) {
    if (!entry || typeof entry.payload !== 'string') continue;
    const colonIdx = key.indexOf(':');
    if (colonIdx > 0) {
      const baseKey = key.slice(0, colonIdx);
      const ownerId = key.slice(colonIdx + 1);
      if (SCOPED_SECRET_KEYS.has(baseKey)) {
        if (activeAccountId && ownerId === activeAccountId) {
          out[baseKey] = decryptVaultEntry(entry);
        }
        out[key] = decryptVaultEntry(entry);
      } else {
        out[key] = decryptVaultEntry(entry);
      }
    } else if (SCOPED_SECRET_KEYS.has(key)) {
      if (activeAccountId && !vault[`${key}:${activeAccountId}`]) {
        continue;
      }
    } else {
      out[key] = decryptVaultEntry(entry);
    }
  }

  if (activeAccountId) {
    for (const baseKey of SCOPED_SECRET_KEYS) {
      const scoped = `${baseKey}:${activeAccountId}`;
      if (vault[scoped] && out[baseKey] === undefined) {
        out[baseKey] = decryptVaultEntry(vault[scoped]);
      }
    }
  }

  return out;
}

function setSecret(key, plainValue, accountIdOverride) {
  if (!key || typeof key !== 'string') return false;
  const rawStore = loadRawStore();
  const activeAccountId =
    accountIdOverride !== undefined ? accountIdOverride : rawStore.activeProfileId;

  let storageKey = key;
  if (!key.includes(':') && SCOPED_SECRET_KEYS.has(key)) {
    if (!activeAccountId) {
      return false;
    }
    storageKey = `${key}:${activeAccountId}`;
  }

  const vault = readRawVault();
  if (!plainValue) {
    delete vault[storageKey];
    writeRawVault(vault);
    return true;
  }

  if (safeStorage.isEncryptionAvailable()) {
    const encryptedBuf = safeStorage.encryptString(String(plainValue));
    vault[storageKey] = {
      encrypted: true,
      payload: encryptedBuf.toString('base64'),
    };
  } else {
    vault[storageKey] = {
      encrypted: false,
      payload: Buffer.from(String(plainValue), 'utf8').toString('base64'),
    };
  }

  writeRawVault(vault);
  return true;
}

function collectMediaUrlsFromBucket(bucket) {
  const urls = new Set();
  if (!bucket || typeof bucket !== 'object') return urls;
  for (const g of bucket.games || []) {
    for (const u of [g?.coverUrl, g?.cover, g?.boxArt, g?.heroUrl]) {
      if (typeof u === 'string' && u.startsWith('media://')) {
        urls.add(u);
      }
    }
  }
  const s = bucket.settings;
  if (s && typeof s === 'object') {
    for (const u of [s.customBgImageUrl, s.customBgVideoUrl, s.customAudioUrl, s.customBgmUrl]) {
      if (typeof u === 'string' && u.startsWith('media://')) {
        urls.add(u);
      }
    }
  }
  return urls;
}

function wipeAccountData(accountId) {
  if (!accountId || typeof accountId !== 'string') return false;
  const rawStore = loadRawStore();
  const removedBucket = rawStore.accountData[accountId];
  delete rawStore.accountData[accountId];
  rawStore.savedAccounts = rawStore.savedAccounts.filter((p) => p.id !== accountId);
  if (rawStore.activeProfileId === accountId) {
    rawStore.activeProfileId = null;
  }
  writeRawStore(rawStore);

  const vault = readRawVault();
  let vaultChanged = false;
  for (const key of Object.keys(vault)) {
    if (key.endsWith(`:${accountId}`)) {
      delete vault[key];
      vaultChanged = true;
    }
  }
  if (vaultChanged) {
    writeRawVault(vault);
  }

  if (removedBucket) {
    const referencedElsewhere = new Set();
    for (const bucket of Object.values(rawStore.accountData)) {
      for (const u of collectMediaUrlsFromBucket(bucket)) {
        referencedElsewhere.add(u);
      }
    }
    if (rawStore.welcomeAudioUrl?.startsWith('media://')) {
      referencedElsewhere.add(rawStore.welcomeAudioUrl);
    }
    for (const url of collectMediaUrlsFromBucket(removedBucket)) {
      if (!referencedElsewhere.has(url)) {
        deleteMediaUrl(url);
      }
    }
  }

  return true;
}

function resolveMediaFilePath(relativePath) {
  const { userData } = ensureDirs();
  const cleanRel = String(relativePath || '').replace(/^\/+/, '');
  const resolved = path.resolve(userData, cleanRel);
  const mediaBase = path.resolve(userData, 'media') + path.sep;
  const artworkBase = path.resolve(userData, 'artwork') + path.sep;

  if (!resolved.startsWith(mediaBase) && !resolved.startsWith(artworkBase)) {
    return null;
  }
  return resolved;
}

function inferMimeTypeFromExt(ext) {
  switch (String(ext || '').toLowerCase()) {
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.webp':
      return 'image/webp';
    case '.gif':
      return 'image/gif';
    case '.webm':
      return 'video/webm';
    case '.mp4':
      return 'video/mp4';
    default:
      return 'application/octet-stream';
  }
}

function readMediaForUpload(mediaUrl, maxBytes = 15 * 1024 * 1024) {
  if (!mediaUrl || typeof mediaUrl !== 'string' || !mediaUrl.startsWith('media://')) {
    throw new Error('Invalid local media URL.');
  }
  let relPath = '';
  try {
    const parsed = new URL(mediaUrl);
    relPath = path.posix.join(parsed.hostname, decodeURIComponent(parsed.pathname));
  } catch {
    relPath = mediaUrl.slice('media://'.length).split('?')[0];
  }

  const fullPath = resolveMediaFilePath(relPath);
  if (!fullPath || !fs.existsSync(fullPath)) {
    throw new Error('Selected local media file could not be found on disk.');
  }

  const stat = fs.statSync(fullPath);
  if (!stat.isFile()) {
    throw new Error('Selected media path is not a file.');
  }
  if (stat.size <= 0) {
    throw new Error('Selected media file is empty.');
  }
  if (stat.size > maxBytes) {
    const mb = (maxBytes / (1024 * 1024)).toFixed(0);
    throw new Error(`Selected media file exceeds the ${mb} MB upload limit.`);
  }

  const buf = fs.readFileSync(fullPath);
  const ext = path.extname(fullPath).toLowerCase();
  return {
    bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength),
    mimeType: inferMimeTypeFromExt(ext),
    fileName: path.basename(fullPath),
  };
}

function copyLocalMedia(sourceFilePath, category = 'media', previousMediaUrl = '') {
  if (!sourceFilePath || !fs.existsSync(sourceFilePath)) {
    throw new Error('Selected media file does not exist');
  }
  const { mediaDir, artworkDir } = ensureDirs();
  const targetDir = category === 'artwork' ? artworkDir : mediaDir;
  const ext = path.extname(sourceFilePath).toLowerCase() || '.bin';
  const filename = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`;
  const destPath = path.join(targetDir, filename);

  fs.copyFileSync(sourceFilePath, destPath);

  if (previousMediaUrl && previousMediaUrl.startsWith('media://')) {
    deleteMediaUrl(previousMediaUrl);
  }

  const folder = category === 'artwork' ? 'artwork' : 'media';
  return `media://${folder}/${filename}`;
}

function deleteMediaUrl(mediaUrl) {
  if (!mediaUrl || typeof mediaUrl !== 'string') return false;
  if (!mediaUrl.startsWith('media://')) return false;
  const rel = mediaUrl.slice('media://'.length).split('?')[0];
  const fullPath = resolveMediaFilePath(rel);
  if (fullPath && fs.existsSync(fullPath)) {
    try {
      fs.unlinkSync(fullPath);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

function wipeAllUserData() {
  cachedRawStore = null;
  const { stateFile, secretsFile, mediaDir, artworkDir } = ensureDirs();
  for (const file of [secretsFile, stateFile]) {
    try {
      if (fs.existsSync(file)) {
        fs.unlinkSync(file);
      }
    } catch {
      try {
        fs.writeFileSync(file, '{}', 'utf8');
      } catch {
      }
    }
  }
  for (const dir of [mediaDir, artworkDir]) {
    try {
      if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    } catch {
    }
  }
  ensureDirs();
  return true;
}

module.exports = {
  getBaseDirs,
  ensureDirs,
  loadState,
  saveState,
  getSecrets,
  setSecret,
  wipeAccountData,
  resolveMediaFilePath,
  readMediaForUpload,
  copyLocalMedia,
  deleteMediaUrl,
  wipeAllUserData,
};
