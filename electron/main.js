'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  net,
  protocol,
  shell,
} = require('electron');
const { pathToFileURL } = require('url');

const storage = require('./storage');
const { showNativeToast } = require('./notifications');
const {
  setupDownloadManager,
  getDownloadsList,
  pauseDownload,
  resumeDownload,
  cancelDownload,
  revealDownload,
} = require('./downloadManager');
const {
  toggleOverlay,
  hideOverlay,
  getOverlayWindow,
} = require('./overlay');
const { captureActiveScreen } = require('./screenshot');
const {
  fetchSteamGridArtwork,
  fetchSteamOwnedGames,
  fetchSteamWishlist,
  fetchSteamTrophies,
  syncSteamProfile,
  autoDetectSteamId,
} = require('./steamApi');
const { scanInstalledGames, detectSourceFromExePath } = require('./gameScanner');

const APP_USER_MODEL_ID = 'com.aetherplay.launcher';
const IS_DEV = !app.isPackaged;
const DEV_SERVER_URL = process.env.VITE_DEV_SERVER_URL || 'http://localhost:3000';
const DIST_INDEX_HTML = path.join(__dirname, '..', 'dist', 'index.html');

let mainWindow = null;
let activeGameChild = null;
let activeGameMeta = null;
let currentShortcut = 'Shift+Tab';

app.setAppUserModelId(APP_USER_MODEL_ID);

// Register media:// scheme privileges before app ready
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
    },
  },
]);

// Apply hardware acceleration setting if persisted before ready
const bootState = storage.loadState();
if (bootState?.settings?.display?.hardwareAcceleration === false) {
  app.disableHardwareAcceleration();
}

function broadcast(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
  const ov = getOverlayWindow();
  if (ov && !ov.isDestroyed()) {
    ov.webContents.send(channel, payload);
  }
}

function applyDisplayConfig(display) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const mode = display?.displayMode || 'borderless';
  const resolution = display?.resolution || '1920x1080';
  const [wStr, hStr] = resolution.split('x');
  const width = Math.max(1024, Number(wStr) || 1920);
  const height = Math.max(600, Number(hStr) || 1080);

  if (mode === 'fullscreen') {
    mainWindow.setFullScreen(true);
  } else if (mode === 'borderless') {
    mainWindow.setFullScreen(false);
    mainWindow.setMenuBarVisibility(false);
    mainWindow.maximize();
  } else {
    mainWindow.setFullScreen(false);
    mainWindow.unmaximize();
    mainWindow.setSize(width, height);
    mainWindow.center();
  }
}

function registerShortcut(accelerator) {
  globalShortcut.unregisterAll();
  const target = accelerator || 'Shift+Tab';
  try {
    const ok = globalShortcut.register(target, () => {
      if (!activeGameChild) {
        return;
      }
      const open = toggleOverlay({
        isDev: IS_DEV,
        devServerUrl: DEV_SERVER_URL,
        distIndexHtml: DIST_INDEX_HTML,
      });
      broadcast('overlay:toggled', open);
    });
    if (ok) currentShortcut = target;
    return ok;
  } catch {
    return false;
  }
}

function createMainWindow() {
  const state = storage.loadState();
  const display = state?.settings?.display || {
    displayMode: 'borderless',
    resolution: '1920x1080',
  };

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    backgroundColor: '#06080D',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
      sandbox: false,
    },
  });

  if (IS_DEV) {
    mainWindow.loadURL(DEV_SERVER_URL);
  } else {
    mainWindow.loadFile(DIST_INDEX_HTML);
  }

  mainWindow.once('ready-to-show', () => {
    applyDisplayConfig(display);
    mainWindow.show();
    mainWindow.focus();
  });

  mainWindow.on('closed', () => {
    hideOverlay();
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  storage.ensureDirs();

  // Confined media:// protocol serving userData/media & userData/artwork safely
  protocol.handle('media', (request) => {
    const url = new URL(request.url);
    const relPath = path.posix.join(url.hostname, decodeURIComponent(url.pathname));
    const resolved = storage.resolveMediaFilePath(relPath);
    if (!resolved || !fs.existsSync(resolved)) {
      return new Response('Not found', { status: 404 });
    }
    return net.fetch(pathToFileURL(resolved).toString());
  });

  setupDownloadManager(broadcast, (note) => {
    const current = storage.loadState();
    showNativeToast({
      ...note,
      dnd: Boolean(current?.settings?.doNotDisturb),
    });
  });

  createMainWindow();

  const savedShortcut = bootState?.settings?.overlay?.shortcut || 'Shift+Tab';
  registerShortcut(savedShortcut);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

// -----------------------------------------------------------------------------
// IPC Handlers
// -----------------------------------------------------------------------------
ipcMain.handle('store:get', () => storage.loadState());
ipcMain.handle('store:set', (_e, partial) => storage.saveState(partial));
ipcMain.handle('secrets:getAll', () => storage.getSecrets());
ipcMain.handle('secrets:set', (_e, { key, value }) => storage.setSecret(key, value));
ipcMain.handle('store:wipeAll', () => {
  hideOverlay();
  return storage.wipeAllUserData();
});

ipcMain.handle('media:pickAndCopy', async (_e, { kind, previousUrl }) => {
  const filters =
    kind === 'audio'
      ? [{ name: 'Audio Tracks', extensions: ['mp3', 'wav', 'ogg', 'flac'] }]
      : kind === 'video'
        ? [{ name: 'Video Files', extensions: ['mp4', 'webm'] }]
        : kind === 'avatar'
          ? [
              {
                name: 'Images & Animated Avatars',
                extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'webm', 'mp4'],
              },
            ]
          : [{ name: 'Image Files', extensions: ['png', 'jpg', 'jpeg', 'webp'] }];

  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile'],
    filters,
  });
  if (result.canceled || !result.filePaths[0]) return null;

  const picked = result.filePaths[0];
  const category = kind === 'cover' ? 'artwork' : 'media';
  const mediaUrl = storage.copyLocalMedia(picked, category, previousUrl);
  const ext = path.extname(picked).toLowerCase();
  return {
    mediaUrl,
    fileName: path.basename(picked),
    isVideo: ext === '.mp4' || ext === '.webm',
  };
});

ipcMain.handle('media:delete', (_e, mediaUrl) => storage.deleteMediaUrl(mediaUrl));

ipcMain.handle('game:pickExe', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Select Windows Game Executable (.exe)',
    properties: ['openFile'],
    filters: [{ name: 'Windows Executable', extensions: ['exe'] }],
  });
  if (result.canceled || !result.filePaths[0]) return null;

  const exePath = result.filePaths[0];
  const rawName = path.basename(exePath, path.extname(exePath));
  const cleanTitle = rawName
    .replace(/[_.-]+/g, ' ')
    .replace(/\b(win64|x64|shipping|dx12|dx11|launcher)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    exePath,
    title: cleanTitle || rawName,
    directory: path.dirname(exePath),
    source: detectSourceFromExePath(exePath),
  };
});

ipcMain.handle('window:focus', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.focus();
  }
  return true;
});

ipcMain.handle('games:scanInstalled', async () => scanInstalledGames());

function isAllowedLaunchUri(uri) {
  if (typeof uri !== 'string') return false;
  return (
    /^steam:\/\/rungameid\/\d{1,12}$/.test(uri) ||
    /^com\.epicgames\.launcher:\/\/apps\/[A-Za-z0-9_.:%-]+\?action=launch&silent=true$/.test(uri)
  );
}

ipcMain.handle('game:launch', async (_e, game) => {
  // Prefer direct .exe when available, or strictly allowlisted Steam/Epic protocol URI
  if (game?.exePath && path.extname(game.exePath).toLowerCase() === '.exe') {
    if (!fs.existsSync(game.exePath)) {
      throw new Error(`Executable not found: ${game.exePath}`);
    }

    const cwd = path.dirname(game.exePath);
    const child = spawn(game.exePath, [], {
      cwd,
      detached: false,
      shell: false,
      stdio: 'ignore',
    });

    activeGameChild = child;
    activeGameMeta = { id: game.id, title: game.title, startedAt: Date.now() };
    broadcast('game:stateChanged', { running: true, game: activeGameMeta });

    child.once('exit', () => {
      const started = activeGameMeta?.startedAt || Date.now();
      const elapsedHours = Number(((Date.now() - started) / 3600000).toFixed(2));
      activeGameChild = null;
      activeGameMeta = null;
      hideOverlay();
      broadcast('game:stateChanged', { running: false, elapsedHours, gameId: game.id });
    });

    return { launched: true };
  }

  if (game?.launchUri && isAllowedLaunchUri(game.launchUri)) {
    await shell.openExternal(game.launchUri);
    return { launched: true };
  }

  throw new Error('Invalid game executable path or launch URI');
});

ipcMain.handle('game:forceQuit', () => {
  if (activeGameChild) {
    try {
      activeGameChild.kill('SIGTERM');
    } catch {
      // Ignore already exited
    }
    activeGameChild = null;
    activeGameMeta = null;
    hideOverlay();
    broadcast('game:stateChanged', { running: false });
    return true;
  }
  return false;
});

ipcMain.handle('game:activeState', () => ({
  running: Boolean(activeGameChild),
  game: activeGameMeta,
}));

ipcMain.handle('steamgrid:fetch', async (_e, payload) => {
  const secrets = storage.getSecrets();
  return fetchSteamGridArtwork(payload, secrets.steamGridDbApiKey || '');
});

ipcMain.handle('steam:ownedGames', async (_e, steamId64) => {
  const secrets = storage.getSecrets();
  return fetchSteamOwnedGames(secrets.steamWebApiKey, steamId64);
});

ipcMain.handle('steam:wishlist', async (_e, steamId64) => {
  const secrets = storage.getSecrets();
  return fetchSteamWishlist(secrets.steamWebApiKey, steamId64);
});

ipcMain.handle('steam:trophies', async (_e, { steamId64, appId }) => {
  const secrets = storage.getSecrets();
  return fetchSteamTrophies(secrets.steamWebApiKey, steamId64, appId);
});

ipcMain.handle('steam:syncProfile', async (_e, payload) => {
  const secrets = storage.getSecrets();
  const state = storage.loadState();
  const apiKey = String(payload?.apiKey || secrets.steamWebApiKey || '').trim();
  const steamId = String(
    payload?.steamId || state?.settings?.steamId64 || '',
  ).trim();

  const synced = await syncSteamProfile({ apiKey, steamId });

  const existingWishlist = Array.isArray(state?.wishlist) ? state.wishlist : [];
  const nextWishlist =
    synced.wishlist.length > 0
      ? [...existingWishlist.filter((w) => w.source !== 'steam'), ...synced.wishlist]
      : existingWishlist;

  storage.saveState({
    steamSync: synced,
    wishlist: nextWishlist,
  });

  return synced;
});

ipcMain.handle('steam:autoDetectId', async () => autoDetectSteamId());

ipcMain.handle('steam:connectGuided', async (_e, payload) => {
  const detected = await autoDetectSteamId().catch(() => ({
    steamId64: null,
    personaName: null,
    source: null,
  }));
  const state = storage.loadState();
  const providedId = String(payload?.steamId || '').trim();
  const existingId = String(state?.settings?.steamId64 || '').trim();
  const finalSteamId =
    detected.steamId64 ||
    (/^\d{17}$/.test(providedId) ? providedId : '') ||
    (/^\d{17}$/.test(existingId) ? existingId : '');

  if (finalSteamId) {
    const nextSettings = {
      ...(state?.settings || {}),
      steamId64: finalSteamId,
    };
    storage.saveState({ settings: nextSettings });
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const authWin = new BrowserWindow({
      width: 800,
      height: 650,
      parent: mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined,
      modal: Boolean(mainWindow && !mainWindow.isDestroyed()),
      backgroundColor: '#0B0F18',
      autoHideMenuBar: true,
      title: 'Connect Steam Account — AetherPlay',
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    authWin.webContents.setWindowOpenHandler(({ url }) => {
      try {
        const parsed = new URL(url);
        if (
          parsed.protocol === 'https:' &&
          (parsed.hostname.endsWith('steamcommunity.com') ||
            parsed.hostname.endsWith('steampowered.com'))
        ) {
          authWin.loadURL(url);
        }
      } catch {
        // Ignore malformed popup URLs
      }
      return { action: 'deny' };
    });

    const injectBannerAndInspectKey = async () => {
      if (authWin.isDestroyed()) return;
      try {
        const capturedKey = await authWin.webContents.executeJavaScript(`
          (() => {
            if (!document.getElementById('aetherplay-steam-banner')) {
              const banner = document.createElement('div');
              banner.id = 'aetherplay-steam-banner';
              banner.style.position = 'fixed';
              banner.style.top = '0';
              banner.style.left = '0';
              banner.style.right = '0';
              banner.style.zIndex = '999999';
              banner.style.background = 'linear-gradient(90deg, #0c4a6e, #1e3a8a)';
              banner.style.color = '#f8fafc';
              banner.style.fontFamily = 'system-ui, -apple-system, Segoe UI, sans-serif';
              banner.style.fontSize = '13px';
              banner.style.fontWeight = '600';
              banner.style.padding = '12px 18px';
              banner.style.borderBottom = '1px solid rgba(56, 189, 248, 0.45)';
              banner.style.boxShadow = '0 6px 20px rgba(0,0,0,0.45)';
              banner.style.textAlign = 'center';
              banner.textContent = "Sign in to Steam, type 'localhost', and click Register — AetherPlay will capture your key automatically.";
              if (document.body) {
                document.body.prepend(banner);
                document.body.style.paddingTop = '48px';
              }
            }

            const bodyEx = document.getElementById('bodyContents_ex');
            const text = bodyEx ? bodyEx.innerText || '' : '';
            if (!text || !/Key\\s*:/i.test(text)) return null;
            const keyMatch = text.match(/Key\\s*:\\s*([A-Fa-f0-9]{32})/);
            return keyMatch ? keyMatch[1] : null;
          })();
        `);

        if (capturedKey && /^[A-Fa-f0-9]{32}$/.test(capturedKey)) {
          storage.setSecret('steamWebApiKey', capturedKey);
          const latestState = storage.loadState();
          storage.saveState({
            settings: {
              ...(latestState?.settings || {}),
              steamId64: finalSteamId || latestState?.settings?.steamId64 || '',
              hasSteamWebKey: true,
            },
          });

          finish({
            connected: true,
            cancelled: false,
            steamId64: finalSteamId,
            personaName: detected.personaName || null,
            detectedSource: detected.source || null,
          });
          if (!authWin.isDestroyed()) {
            authWin.close();
          }
        }
      } catch {
        // Ignore transient navigation execution errors
      }
    };

    authWin.webContents.on('did-finish-load', injectBannerAndInspectKey);
    authWin.on('closed', () => {
      finish({
        connected: false,
        cancelled: true,
        steamId64: finalSteamId,
        personaName: detected.personaName || null,
        detectedSource: detected.source || null,
      });
    });

    authWin.loadURL('https://steamcommunity.com/dev/apikey');
  });
});

ipcMain.handle('display:apply', (_e, displaySettings) => {
  applyDisplayConfig(displaySettings);
  return true;
});

ipcMain.handle('app:quit', () => {
  app.quit();
});

ipcMain.handle('notify:native', (_e, payload) => {
  const state = storage.loadState();
  return showNativeToast({
    ...payload,
    dnd: Boolean(state?.settings?.doNotDisturb),
  });
});

ipcMain.handle('screenshot:capture', async () => captureActiveScreen());

ipcMain.handle('overlay:toggle', () => {
  if (!activeGameChild) {
    hideOverlay();
    broadcast('overlay:toggled', false);
    return false;
  }
  const open = toggleOverlay({
    isDev: IS_DEV,
    devServerUrl: DEV_SERVER_URL,
    distIndexHtml: DIST_INDEX_HTML,
  });
  broadcast('overlay:toggled', open);
  return open;
});

ipcMain.handle('overlay:close', () => {
  hideOverlay();
  broadcast('overlay:toggled', false);
  return true;
});

ipcMain.handle('overlay:setShortcut', (_e, accelerator) => registerShortcut(accelerator));

ipcMain.handle('download:list', () => getDownloadsList());
ipcMain.handle('download:pause', (_e, id) => pauseDownload(id));
ipcMain.handle('download:resume', (_e, id) => resumeDownload(id));
ipcMain.handle('download:cancel', (_e, id) => cancelDownload(id));
ipcMain.handle('download:reveal', (_e, id) => revealDownload(id));
