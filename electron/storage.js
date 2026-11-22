'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { app, safeStorage } = require('electron');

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

function loadState() {
  const { stateFile } = ensureDirs();
  const state = readJsonSafe(stateFile, {
    games: [],
    savedAccounts: [],
    activeProfileId: null,
    settings: null,
    wishlist: [],
    pinnedGameIds: [],
    steamSync: null,
  });

  if (!Array.isArray(state.savedAccounts)) {
    state.savedAccounts = Array.isArray(state.localProfiles)
      ? state.localProfiles.filter((p) => p && p.isCloudAccount)
      : [];
  } else {
    state.savedAccounts = state.savedAccounts.filter((p) => p && p.isCloudAccount);
  }
  delete state.localProfiles;
  return state;
}

function saveState(nextState) {
  const { stateFile } = ensureDirs();
  const current = loadState();
  const merged = { ...current, ...nextState };
  delete merged.localProfiles;
  writeJsonAtomic(stateFile, merged);
  return merged;
}

// Windows DPAPI encrypted secret storage via Electron safeStorage
function getSecrets() {
  const { secretsFile } = ensureDirs();
  const vault = readJsonSafe(secretsFile, {});
  const out = {};

  for (const [key, entry] of Object.entries(vault)) {
    if (!entry || typeof entry.payload !== 'string') continue;
    try {
      if (entry.encrypted && safeStorage.isEncryptionAvailable()) {
        const buf = Buffer.from(entry.payload, 'base64');
        out[key] = safeStorage.decryptString(buf);
      } else if (!entry.encrypted) {
        out[key] = Buffer.from(entry.payload, 'base64').toString('utf8');
      }
    } catch {
      out[key] = '';
    }
  }
  return out;
}

function setSecret(key, plainValue) {
  if (!key || typeof key !== 'string') return false;
  const { secretsFile } = ensureDirs();
  const vault = readJsonSafe(secretsFile, {});

  if (!plainValue) {
    delete vault[key];
    writeJsonAtomic(secretsFile, vault);
    return true;
  }

  if (safeStorage.isEncryptionAvailable()) {
    const encryptedBuf = safeStorage.encryptString(String(plainValue));
    vault[key] = {
      encrypted: true,
      payload: encryptedBuf.toString('base64'),
    };
  } else {
    // Fallback only if OS keyring unavailable in headless test environments
    vault[key] = {
      encrypted: false,
      payload: Buffer.from(String(plainValue), 'utf8').toString('base64'),
    };
  }

  writeJsonAtomic(secretsFile, vault);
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
  const { stateFile, secretsFile, mediaDir, artworkDir } = ensureDirs();
  for (const file of [secretsFile, stateFile]) {
    try {
      if (fs.existsSync(file)) {
        fs.unlinkSync(file);
      }
    } catch {
      // Fallback: overwrite with empty JSON if file handle is momentarily busy
      try {
        fs.writeFileSync(file, '{}', 'utf8');
      } catch {
        // Ignore
      }
    }
  }
  for (const dir of [mediaDir, artworkDir]) {
    try {
      if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    } catch {
      // Ignore busy media locks on Windows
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
  resolveMediaFilePath,
  copyLocalMedia,
  deleteMediaUrl,
  wipeAllUserData,
};
