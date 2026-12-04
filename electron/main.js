'use strict';

const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');
const {
  app,
  BrowserWindow,
  desktopCapturer,
  dialog,
  globalShortcut,
  ipcMain,
  net,
  protocol,
  screen,
  session,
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
  destroyOverlay,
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
const {
  scanInstalledGames,
  detectSourceFromExePath,
  findMainExecutableInDir,
  resolveGameTitleFromExePath,
} = require('./gameScanner');
const {
  decideLaunchStrategy,
  resolveMonitorDirectory,
  findRunningGameProcesses,
  terminateMatchingGameProcesses,
} = require('./gameSession');
const { searchGifs } = require('./gifSearch');
const { fetchGamingNews } = require('./newsFetcher');
const discordRpc = require('./discordRpc');
const updater = require('./updater');
const {
  buildEmulatorLaunchArgs,
  cancelEmulatorInstall,
  getAllEmulatorStatuses,
  getEmulatorInstallInfo,
  installOrUpdateEmulator,
  openStandaloneEmulator,
  resolvePs2GameMetadata,
  resolvePs3GameMetadata,
  scanLocalConsoleGamesFolder,
  setCustomEmulatorExecutable,
  uninstallManagedEmulator,
} = require('./emulatorManager');

const APP_USER_MODEL_ID = 'com.aetherplay.launcher';
const IS_DEV = !app.isPackaged;
const DEV_SERVER_URL = process.env.VITE_DEV_SERVER_URL || 'http://localhost:3000';
const BUILD_INDEX_HTML = path.join(__dirname, '..', 'build', 'index.html');
const DIST_INDEX_HTML = fs.existsSync(BUILD_INDEX_HTML)
  ? BUILD_INDEX_HTML
  : path.join(__dirname, '..', 'dist', 'index.html');

const AUTH_CALLBACK_HOST = '127.0.0.1';
const AUTH_CALLBACK_PORT = 54321;
const AUTH_CALLBACK_URL = `http://${AUTH_CALLBACK_HOST}:${AUTH_CALLBACK_PORT}`;

let mainWindow = null;
let activeGameChild = null;
let activeGameMeta = null;
let activeGameMonitorTimer = null;
let activeGameToken = 0;
let currentShortcut = 'Shift+Tab';
let lastOverlayToggleAt = 0;
let authCallbackServer = null;
let authCallbackIdleTimer = null;

function closeAuthCallbackServer() {
  if (authCallbackIdleTimer) {
    clearTimeout(authCallbackIdleTimer);
    authCallbackIdleTimer = null;
  }
  const server = authCallbackServer;
  authCallbackServer = null;
  if (!server) return;
  try {
    if (typeof server.closeAllConnections === 'function') {
      server.closeAllConnections();
    }
    server.close();
  } catch {
  }
}

function buildConfirmationThankYouHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Account Confirmed — AetherPlay</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
      font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, Roboto, sans-serif;
      color: #f8fafc;
      background:
        radial-gradient(circle at 20% 20%, rgba(56, 189, 248, 0.2), transparent 45%),
        radial-gradient(circle at 80% 75%, rgba(250, 204, 21, 0.14), transparent 50%),
        #06080D;
      overflow: hidden;
    }
    .card {
      width: 100%;
      max-width: 480px;
      padding: 40px 32px;
      border-radius: 24px;
      background: rgba(15, 23, 42, 0.78);
      border: 1px solid rgba(255, 255, 255, 0.14);
      box-shadow: 0 28px 80px rgba(0, 0, 0, 0.65), 0 0 60px rgba(56, 189, 248, 0.12);
      text-align: center;
      backdrop-filter: blur(18px);
    }
    .badge {
      width: 68px;
      height: 68px;
      margin: 0 auto 22px;
      border-radius: 20px;
      display: flex;
      align-items: center;
      justify-content: center;
      background: linear-gradient(135deg, rgba(56, 189, 248, 0.25), rgba(59, 130, 246, 0.15));
      border: 1px solid rgba(56, 189, 248, 0.45);
      box-shadow: 0 0 32px rgba(56, 189, 248, 0.25);
    }
    .badge svg { width: 34px; height: 34px; color: #38bdf8; }
    .eyebrow {
      font-size: 11px;
      letter-spacing: 0.22em;
      text-transform: uppercase;
      color: #94a3b8;
      margin-bottom: 10px;
    }
    h1 {
      font-size: 24px;
      font-weight: 600;
      letter-spacing: -0.02em;
      margin-bottom: 12px;
      color: #ffffff;
    }
    p {
      font-size: 14px;
      line-height: 1.65;
      color: #cbd5e1;
    }
    .status {
      margin-top: 22px;
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 8px 14px;
      border-radius: 999px;
      background: rgba(16, 185, 129, 0.12);
      border: 1px solid rgba(52, 211, 153, 0.35);
      font-size: 12px;
      color: #a7f3d0;
    }
    .dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: #34d399;
      box-shadow: 0 0 10px #34d399;
    }
  </style>
</head>
<body>
  <main class="card">
    <div class="badge" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
        <polyline points="22 4 12 14.01 9 11.01" />
      </svg>
    </div>
    <div class="eyebrow">AetherPlay Account</div>
    <h1>Email Confirmed</h1>
    <p>Thank you for confirming your account! You can close this window&mdash;AetherPlay is opening your account now.</p>
    <div id="status-pill" class="status">
      <span class="dot"></span>
      <span id="status-text">Connecting to AetherPlay...</span>
    </div>
  </main>
  <script>
    (function () {
      var statusEl = document.getElementById('status-text');
      try {
        var hashParams = new URLSearchParams((window.location.hash || '').replace(/^#/, ''));
        var searchParams = new URLSearchParams(window.location.search || '');
        var payload = {
          access_token: hashParams.get('access_token') || searchParams.get('access_token') || '',
          refresh_token: hashParams.get('refresh_token') || searchParams.get('refresh_token') || '',
          code: searchParams.get('code') || hashParams.get('code') || '',
          token_hash: searchParams.get('token_hash') || hashParams.get('token_hash') || '',
          type: hashParams.get('type') || searchParams.get('type') || 'signup',
          error: hashParams.get('error') || searchParams.get('error') || '',
          error_description: hashParams.get('error_description') || searchParams.get('error_description') || ''
        };

        if (window.history && window.history.replaceState) {
          window.history.replaceState(null, '', window.location.pathname || '/');
        }

        fetch('${AUTH_CALLBACK_URL}', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          keepalive: true
        }).then(function (res) {
          if (statusEl) {
            statusEl.textContent = res.ok
              ? 'Signal received by AetherPlay'
              : 'Please return to AetherPlay';
          }
        }).catch(function () {
          if (statusEl) {
            statusEl.textContent = 'Return to the AetherPlay window';
          }
        });
      } catch (_err) {
        if (statusEl) {
          statusEl.textContent = 'Return to the AetherPlay window';
        }
      }
    })();
  </script>
</body>
</html>`;
}

function startAuthCallbackServer() {
  closeAuthCallbackServer();

  return new Promise((resolve) => {
    let settled = false;
    const finish = (res) => {
      if (settled) return;
      settled = true;
      resolve(res);
    };

    const server = http.createServer((req, res) => {
      const remoteAddr = req.socket?.remoteAddress || '';
      if (
        remoteAddr !== '127.0.0.1' &&
        remoteAddr !== '::1' &&
        remoteAddr !== '::ffff:127.0.0.1'
      ) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end('Forbidden');
        return;
      }

      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'Access-Control-Allow-Origin': AUTH_CALLBACK_URL,
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
        });
        res.end();
        return;
      }

      if (req.method === 'POST') {
        const chunks = [];
        let totalBytes = 0;
        let aborted = false;

        req.on('data', (chunk) => {
          totalBytes += chunk.length;
          if (totalBytes > 32 * 1024) {
            aborted = true;
            res.writeHead(413, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false }));
            req.destroy();
            return;
          }
          chunks.push(chunk);
        });

        req.on('end', () => {
          if (aborted) return;
          let parsed = {};
          try {
            const rawBody = Buffer.concat(chunks).toString('utf8');
            parsed = rawBody ? JSON.parse(rawBody) : {};
          } catch {
            parsed = {};
          }

          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'Access-Control-Allow-Origin': AUTH_CALLBACK_URL,
          });
          res.end(JSON.stringify({ ok: true }));

          const payload = {
            access_token: typeof parsed.access_token === 'string' ? parsed.access_token : '',
            refresh_token: typeof parsed.refresh_token === 'string' ? parsed.refresh_token : '',
            code: typeof parsed.code === 'string' ? parsed.code : '',
            token_hash: typeof parsed.token_hash === 'string' ? parsed.token_hash : '',
            type: typeof parsed.type === 'string' ? parsed.type : 'signup',
            error: typeof parsed.error === 'string' ? parsed.error : '',
            error_description:
              typeof parsed.error_description === 'string' ? parsed.error_description : '',
          };

          if (mainWindow && !mainWindow.isDestroyed()) {
            if (mainWindow.isMinimized()) {
              mainWindow.restore();
            }
            mainWindow.show();
            mainWindow.focus();
            mainWindow.webContents.send('auth:confirmedSignal', payload);
          }

          closeAuthCallbackServer();
        });
        return;
      }

      if (req.method === 'GET') {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(buildConfirmationThankYouHtml());
        return;
      }

      res.writeHead(405, { 'Content-Type': 'text/plain' });
      res.end('Method Not Allowed');
    });

    server.once('error', (err) => {
      if (authCallbackServer === server) {
        authCallbackServer = null;
      }
      finish({ ok: false, error: err?.message || 'Unable to bind local callback listener.' });
    });

    server.listen(AUTH_CALLBACK_PORT, AUTH_CALLBACK_HOST, () => {
      authCallbackServer = server;
      authCallbackIdleTimer = setTimeout(() => {
        if (authCallbackServer === server) {
          closeAuthCallbackServer();
        }
      }, 15 * 60 * 1000);
      finish({ ok: true, redirectUrl: AUTH_CALLBACK_URL });
    });
  });
}

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
if (process.platform === 'win32') {
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
  app.commandLine.appendSwitch('force_high_performance_gpu');
}
app.setAppUserModelId(APP_USER_MODEL_ID);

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

const bootState = storage.loadState();
if (bootState?.settings?.display?.hardwareAcceleration === false) {
  app.disableHardwareAcceleration();
} else if (bootState?.settings?.display?.vsync === false) {
  app.commandLine.appendSwitch('disable-gpu-vsync');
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
  const reqWidth = Math.max(1024, Number(wStr) || 1920);
  const reqHeight = Math.max(600, Number(hStr) || 1080);

  if (mode === 'fullscreen') {
    mainWindow.setFullScreen(true);
  } else if (mode === 'borderless') {
    mainWindow.setFullScreen(false);
    mainWindow.setMenuBarVisibility(false);
    mainWindow.maximize();
  } else {
    mainWindow.setFullScreen(false);
    mainWindow.unmaximize();
    let width = reqWidth;
    let height = reqHeight;
    try {
      const targetDisplay = screen.getDisplayMatching(mainWindow.getBounds());
      const work = targetDisplay?.workAreaSize;
      if (work?.width && work?.height) {
        width = Math.min(reqWidth, work.width);
        height = Math.min(reqHeight, work.height);
      }
    } catch {
    }
    mainWindow.setSize(width, height);
    mainWindow.center();
  }
}

function isGameSessionActive() {
  return Boolean(activeGameChild || activeGameMeta);
}

function stopActiveGameMonitor() {
  if (activeGameMonitorTimer) {
    clearInterval(activeGameMonitorTimer);
    activeGameMonitorTimer = null;
  }
}

function endActiveGameSession(trackElapsed = true) {
  activeGameToken += 1;
  stopActiveGameMonitor();
  const prevMeta = activeGameMeta;
  const prevChild = activeGameChild;
  activeGameChild = null;
  activeGameMeta = null;

  const started = prevMeta?.startedAt || Date.now();
  const elapsedHours = trackElapsed
    ? Number(((Date.now() - started) / 3600000).toFixed(2))
    : 0;

  if (prevChild) {
    try {
      prevChild.removeAllListeners('exit');
      prevChild.removeAllListeners('error');
    } catch {
    }
  }

  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.webContents.setBackgroundThrottling(false);
    } catch {
    }
  }
  unregisterOverlayShortcuts();
  hideOverlay();
  broadcast('overlay:toggled', false);
  broadcast('game:stateChanged', {
    running: false,
    elapsedHours,
    gameId: prevMeta?.id || null,
  });
  discordRpc.setPresence({
    mode: 'browsing',
    gameTitle: undefined,
    gameSource: undefined,
  });
}

function startActiveGameDirectoryMonitor(sessionMeta, sessionToken) {
  stopActiveGameMonitor();
  if (process.platform !== 'win32') return;
  const monDir = resolveMonitorDirectory(sessionMeta);
  if (!monDir && !sessionMeta?.exePath) return;

  let sawRunningProcess = false;
  let consecutiveMisses = 0;
  let pollBusy = false;

  activeGameMonitorTimer = setInterval(async () => {
    if (pollBusy || activeGameToken !== sessionToken || !activeGameMeta) return;
    pollBusy = true;
    try {
      const matches = await findRunningGameProcesses(monDir, sessionMeta.exePath || '');
      if (activeGameToken !== sessionToken || !activeGameMeta) return;

      if (matches.length > 0) {
        sawRunningProcess = true;
        consecutiveMisses = 0;
      } else if (sawRunningProcess) {
        consecutiveMisses += 1;
        if (consecutiveMisses >= 2) {
          endActiveGameSession(true);
        }
      }
    } catch {
    } finally {
      pollBusy = false;
    }
  }, 5000);
}

function performOverlayToggle() {
  if (!isGameSessionActive()) {
    hideOverlay();
    broadcast('overlay:toggled', false);
    return false;
  }
  const now = Date.now();
  if (now - lastOverlayToggleAt < 350) {
    const ov = getOverlayWindow();
    return Boolean(ov && !ov.isDestroyed() && ov.isVisible());
  }
  lastOverlayToggleAt = now;
  const open = toggleOverlay({
    isDev: IS_DEV,
    devServerUrl: DEV_SERVER_URL,
    distIndexHtml: DIST_INDEX_HTML,
  });
  broadcast('overlay:toggled', open);
  return open;
}

function unregisterOverlayShortcuts() {
  try {
    globalShortcut.unregisterAll();
  } catch {
  }
}

function registerShortcut(accelerator) {
  const target = accelerator || currentShortcut || 'Shift+Tab';
  currentShortcut = target;
  unregisterOverlayShortcuts();
  if (!isGameSessionActive()) {
    return true;
  }
  let ok = false;
  try {
    ok = globalShortcut.register(target, () => {
      performOverlayToggle();
    });
    if (target.toLowerCase() !== 'alt+x') {
      globalShortcut.register('Alt+X', () => {
        performOverlayToggle();
      });
    }
    if (target.toLowerCase() !== 'shift+tab') {
      globalShortcut.register('Shift+Tab', () => {
        performOverlayToggle();
      });
    }
  } catch {
    return false;
  }
  return ok;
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
      backgroundThrottling: false,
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

  const triggerLightweightRepaint = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    try {
      const shouldThrottle = isGameSessionActive() && !mainWindow.isFocused();
      mainWindow.webContents.setBackgroundThrottling(shouldThrottle);
    } catch {
    }
    if (isGameSessionActive()) {
      mainWindow.webContents.invalidate();
    }
  };
  const enableWindowThrottling = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    try {
      mainWindow.webContents.setBackgroundThrottling(true);
    } catch {
    }
  };
  mainWindow.on('focus', triggerLightweightRepaint);
  mainWindow.on('restore', triggerLightweightRepaint);
  mainWindow.on('show', triggerLightweightRepaint);
  mainWindow.on('minimize', enableWindowThrottling);
  mainWindow.on('hide', enableWindowThrottling);
  mainWindow.on('blur', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (isGameSessionActive() || mainWindow.isMinimized() || !mainWindow.isVisible()) {
      enableWindowThrottling();
    }
  });

  mainWindow.on('closed', () => {
    stopActiveGameMonitor();
    unregisterOverlayShortcuts();
    destroyOverlay();
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  storage.ensureDirs();

  session.defaultSession.setPermissionCheckHandler((_webContents, permission) => {
    return (
      permission === 'media' ||
      permission === 'audioCapture' ||
      permission === 'desktopCapture' ||
      permission === 'display-capture' ||
      permission === 'fullscreen' ||
      permission === 'notifications' ||
      permission === 'hid'
    );
  });
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    const allowed =
      permission === 'media' ||
      permission === 'audioCapture' ||
      permission === 'desktopCapture' ||
      permission === 'display-capture' ||
      permission === 'fullscreen' ||
      permission === 'notifications' ||
      permission === 'hid';
    callback(allowed);
  });

  const ALLOWED_HID_VENDORS = new Set([0x054c, 0x045e]);
  session.defaultSession.setDevicePermissionHandler((details) => {
    if (details.deviceType === 'hid' && details.device) {
      return ALLOWED_HID_VENDORS.has(Number(details.device.vendorId));
    }
    return false;
  });

  session.defaultSession.on('select-hid-device', (event, details, callback) => {
    event.preventDefault();
    const list = Array.isArray(details?.deviceList) ? details.deviceList : [];
    const preferred =
      list.find((d) => {
        const vid = Number(d.vendorId);
        if (!ALLOWED_HID_VENDORS.has(vid)) return false;
        return Array.isArray(d.collections)
          ? d.collections.some(
              (c) => Number(c.usagePage) === 1 && (Number(c.usage) === 5 || Number(c.usage) === 4),
            )
          : false;
      }) ||
      list.find((d) => ALLOWED_HID_VENDORS.has(Number(d.vendorId))) ||
      list[0];
    callback(preferred ? preferred.deviceId : '');
  });

  protocol.handle('media', async (request) => {
    const url = new URL(request.url);
    const relPath = path.posix.join(url.hostname, decodeURIComponent(url.pathname));
    const resolved = storage.resolveMediaFilePath(relPath);
    if (!resolved || !fs.existsSync(resolved)) {
      return new Response('Not found', { status: 404 });
    }
    const resp = await net.fetch(pathToFileURL(resolved).toString());
    const headers = new Headers(resp.headers);
    headers.set('Access-Control-Allow-Origin', '*');
    return new Response(resp.body, {
      status: resp.status,
      statusText: resp.statusText,
      headers,
    });
  });

  setupDownloadManager(broadcast, (note) => {
    const current = storage.loadState();
    showNativeToast({
      ...note,
      dnd: Boolean(current?.settings?.doNotDisturb),
    });
  });

  createMainWindow();

  updater.initAutoUpdater({
    broadcast,
    onBeforeInstall: () => {
      hideOverlay();
    },
  });

  currentShortcut = bootState?.settings?.overlay?.shortcut || 'Shift+Tab';
  unregisterOverlayShortcuts();

  const rpcSettings = bootState?.settings || {};
  discordRpc.onStatusChange((status) => broadcast('discord:statusChanged', status));
  discordRpc.configure({
    enabled: rpcSettings.discordRpcEnabled !== false,
    showBrowsing: rpcSettings.discordRpcShowBrowsing !== false,
    showElapsed: rpcSettings.discordRpcShowElapsed !== false,
    clientId: rpcSettings.discordClientId || '',
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('will-quit', () => {
  discordRpc.shutdown();
  stopActiveGameMonitor();
  closeAuthCallbackServer();
  updater.clearTimers();
  unregisterOverlayShortcuts();
  destroyOverlay();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

ipcMain.handle('store:get', () => storage.loadState());
ipcMain.handle('store:set', (_e, partial) => storage.saveState(partial));
ipcMain.handle('secrets:getAll', () => storage.getSecrets());
ipcMain.handle('secrets:set', (_e, { key, value }) => storage.setSecret(key, value));
ipcMain.handle('store:wipeAll', () => {
  unregisterOverlayShortcuts();
  destroyOverlay();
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
ipcMain.handle('media:readForUpload', (_e, mediaUrl) => storage.readMediaForUpload(mediaUrl));

ipcMain.handle('game:pickExe', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Select Windows Game Executable (.exe or .lnk)',
    properties: ['openFile'],
    filters: [
      { name: 'Windows Games (.exe, .lnk)', extensions: ['exe', 'lnk'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  });
  if (result.canceled || !result.filePaths[0]) return null;

  const picked = result.filePaths[0];
  let exePath = picked;
  let preferredTitle = '';
  let gameDir = path.dirname(picked);

  if (picked.toLowerCase().endsWith('.lnk') && process.platform === 'win32') {
    preferredTitle = path.basename(picked, path.extname(picked)).trim();
    try {
      const shortcut = shell.readShortcutLink(picked);
      const target = String(shortcut?.target || '').trim();
      const cwd = String(shortcut?.cwd || '').trim();
      if (target && target.toLowerCase().endsWith('.exe') && fs.existsSync(target)) {
        exePath = path.normalize(target);
        gameDir = cwd && fs.existsSync(cwd) ? path.normalize(cwd) : path.dirname(exePath);
      } else if (cwd && fs.existsSync(cwd)) {
        const foundExe = findMainExecutableInDir(cwd, preferredTitle, 3);
        if (foundExe) {
          exePath = foundExe;
          gameDir = path.normalize(cwd);
        } else {
          return null;
        }
      } else {
        return null;
      }
    } catch {
      return null;
    }
  } else if (!exePath.toLowerCase().endsWith('.exe')) {
    return null;
  }

  return {
    exePath: path.normalize(exePath),
    title: resolveGameTitleFromExePath(exePath, preferredTitle),
    directory: path.normalize(gameDir || path.dirname(exePath)),
    source: detectSourceFromExePath(exePath),
  };
});

ipcMain.handle('window:focus', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.focus();
  }
  return true;
});

ipcMain.handle('auth:startEmailCallbackServer', () => startAuthCallbackServer());
ipcMain.handle('auth:stopEmailCallbackServer', () => {
  closeAuthCallbackServer();
  return true;
});

ipcMain.handle('games:scanInstalled', async () => scanInstalledGames());

ipcMain.handle('game:launch', async (_e, game) => {
  if (isGameSessionActive()) {
    return {
      launched: false,
      blocked: true,
      activeGame: activeGameMeta,
    };
  }

  const exeExists = Boolean(game?.exePath && fs.existsSync(game.exePath));
  const isConsoleEmulator =
    game?.source === 'ps3' ||
    game?.source === 'ps2' ||
    game?.emulatorId === 'rpcs3' ||
    game?.emulatorId === 'pcsx2';
  const targetEmulatorId =
    isConsoleEmulator
      ? game?.emulatorId === 'rpcs3' || game?.source === 'ps3'
        ? 'rpcs3'
        : 'pcsx2'
      : null;
  const emInfo = targetEmulatorId ? getEmulatorInstallInfo(targetEmulatorId) : null;
  const romCandidate = isConsoleEmulator ? String(game?.romPath || game?.exePath || '').trim() : '';
  const romExists = isConsoleEmulator ? Boolean(romCandidate && fs.existsSync(romCandidate)) : false;

  const strategy = decideLaunchStrategy(
    game,
    exeExists,
    emInfo ? { ...emInfo, romExists } : null,
  );

  if (strategy.mode === 'emulator') {
    if (strategy.needsInstall) {
      return {
        launched: false,
        blocked: false,
        needsEmulatorInstall: true,
        emulatorId: strategy.emulatorId,
      };
    }

    const state = storage.loadState();
    const displayMode = state?.settings?.display?.displayMode || 'borderless';
    const args = buildEmulatorLaunchArgs(strategy.emulatorId, strategy.romPath, displayMode);
    const cwd = path.dirname(strategy.emulatorExePath);
    const child = spawn(strategy.emulatorExePath, args, {
      cwd,
      detached: false,
      shell: false,
      stdio: 'ignore',
    });

    activeGameToken += 1;
    const myToken = activeGameToken;
    const startedAt = Date.now();
    activeGameChild = child;
    activeGameMeta = {
      id: game.id,
      title: game.title,
      source: strategy.source,
      emulatorId: strategy.emulatorId,
      directory: game.directory || path.dirname(strategy.romPath),
      exePath: strategy.emulatorExePath,
      isUriSession: false,
      startedAt,
    };

    registerShortcut(currentShortcut);
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isFocused()) {
      try {
        mainWindow.webContents.setBackgroundThrottling(true);
      } catch {
      }
    }
    broadcast('game:stateChanged', { running: true, game: activeGameMeta });
    discordRpc.setPresence({
      mode: 'playing',
      gameTitle: game.title,
      gameSource: strategy.source,
      startedAtMs: activeGameMeta.startedAt,
    });

    let exitHandled = false;
    child.once('exit', async () => {
      if (exitHandled || activeGameToken !== myToken) return;
      exitHandled = true;

      const quickExit = Date.now() - startedAt < 5000;
      if (process.platform === 'win32' && quickExit && strategy.emulatorExePath) {
        await new Promise((r) => setTimeout(r, 1000));
        if (activeGameToken !== myToken || !activeGameMeta) return;
        const handedOff = await findRunningGameProcesses(cwd, strategy.emulatorExePath);
        if (activeGameToken !== myToken || !activeGameMeta) return;
        if (handedOff.length > 0) {
          activeGameChild = null;
          startActiveGameDirectoryMonitor(
            { ...activeGameMeta, directory: cwd, exePath: strategy.emulatorExePath },
            myToken,
          );
          return;
        }
      }

      if (activeGameToken === myToken) {
        endActiveGameSession(true);
      }
    });

    child.once('error', () => {
      if (exitHandled || activeGameToken !== myToken) return;
      exitHandled = true;
      endActiveGameSession(false);
    });

    return { launched: true, blocked: false, activeGame: activeGameMeta };
  }

  if (strategy.mode === 'exe') {
    const cwd = path.dirname(strategy.exePath);
    const child = spawn(strategy.exePath, [], {
      cwd,
      detached: false,
      shell: false,
      stdio: 'ignore',
    });

    activeGameToken += 1;
    const myToken = activeGameToken;
    const startedAt = Date.now();
    activeGameChild = child;
    activeGameMeta = {
      id: game.id,
      title: game.title,
      source: strategy.source,
      directory: game.directory || cwd,
      exePath: strategy.exePath,
      isUriSession: false,
      startedAt,
    };

    registerShortcut(currentShortcut);
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isFocused()) {
      try {
        mainWindow.webContents.setBackgroundThrottling(true);
      } catch {
      }
    }
    broadcast('game:stateChanged', { running: true, game: activeGameMeta });
    discordRpc.setPresence({
      mode: 'playing',
      gameTitle: game.title,
      gameSource: strategy.source,
      startedAtMs: activeGameMeta.startedAt,
    });

    let exitHandled = false;
    child.once('exit', async () => {
      if (exitHandled || activeGameToken !== myToken) return;
      exitHandled = true;

      const quickExit = Date.now() - startedAt < 20000;
      const monDir = resolveMonitorDirectory(activeGameMeta);
      if (
        process.platform === 'win32' &&
        (quickExit || strategy.source === 'epic') &&
        (monDir || strategy.exePath)
      ) {
        await new Promise((r) => setTimeout(r, 1400));
        if (activeGameToken !== myToken || !activeGameMeta) return;
        const handedOff = await findRunningGameProcesses(monDir, strategy.exePath);
        if (activeGameToken !== myToken || !activeGameMeta) return;
        if (handedOff.length > 0) {
          activeGameChild = null;
          startActiveGameDirectoryMonitor(activeGameMeta, myToken);
          return;
        }
      }

      if (activeGameToken === myToken) {
        endActiveGameSession(true);
      }
    });

    child.once('error', () => {
      if (exitHandled || activeGameToken !== myToken) return;
      exitHandled = true;
      endActiveGameSession(false);
    });

    return { launched: true, blocked: false, activeGame: activeGameMeta };
  }

  if (strategy.mode === 'uri') {
    await shell.openExternal(strategy.uri);

    activeGameToken += 1;
    const myToken = activeGameToken;
    activeGameChild = null;
    activeGameMeta = {
      id: game.id,
      title: game.title,
      source: strategy.source,
      directory: game.directory || '',
      exePath: game.exePath || '',
      launchUri: strategy.uri,
      isUriSession: true,
      startedAt: Date.now(),
    };

    registerShortcut(currentShortcut);
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isFocused()) {
      try {
        mainWindow.webContents.setBackgroundThrottling(true);
      } catch {
      }
    }
    broadcast('game:stateChanged', { running: true, game: activeGameMeta });
    discordRpc.setPresence({
      mode: 'playing',
      gameTitle: game.title,
      gameSource: strategy.source,
      startedAtMs: activeGameMeta.startedAt,
    });
    startActiveGameDirectoryMonitor(activeGameMeta, myToken);

    return { launched: true, blocked: false, activeGame: activeGameMeta };
  }

  throw new Error('Invalid game executable path or launch URI');
});

ipcMain.handle('game:forceQuit', async () => {
  if (!isGameSessionActive()) {
    return false;
  }

  const prevChild = activeGameChild;
  const prevMeta = activeGameMeta;
  if (prevChild) {
    try {
      prevChild.kill('SIGTERM');
    } catch {
    }
  } else if (prevMeta) {
    await terminateMatchingGameProcesses(prevMeta.directory, prevMeta.exePath).catch(() => 0);
  }

  endActiveGameSession(true);
  return true;
});

ipcMain.handle('game:activeState', () => ({
  running: isGameSessionActive(),
  game: activeGameMeta,
}));

ipcMain.handle('steamgrid:fetch', async (_e, payload) => {
  const secrets = storage.getSecrets();
  const art = await fetchSteamGridArtwork(payload, secrets.steamGridDbApiKey || '');

  if (art?.ok && (art.coverUrl || art.heroUrl)) {
    const reqId = typeof payload === 'object' ? String(payload?.gameId || '') : '';
    const reqSteamId = typeof payload === 'object' ? String(payload?.steamAppId || '') : '';
    const reqTitle =
      typeof payload === 'string'
        ? payload.trim().toLowerCase()
        : String(payload?.title || '').trim().toLowerCase();

    const state = storage.loadState();
    const gamesList = Array.isArray(state?.games) ? state.games : [];
    let matchedGameId = reqId || null;
    let didUpdate = false;

    const updatedGames = gamesList.map((g) => {
      const idMatch = Boolean(reqId && g.id === reqId);
      const steamMatch = Boolean(reqSteamId && g.steamAppId && String(g.steamAppId) === reqSteamId);
      const titleMatch = Boolean(reqTitle && String(g.title || '').trim().toLowerCase() === reqTitle);
      if (idMatch || steamMatch || (!reqId && titleMatch)) {
        didUpdate = true;
        matchedGameId = g.id;
        const nextCover = art.coverUrl || g.coverUrl || '';
        const prevDistinctHero =
          g.heroUrl && g.heroUrl !== g.coverUrl && g.heroUrl !== nextCover ? g.heroUrl : '';
        const nextHero =
          art.heroUrl && art.heroUrl !== nextCover ? art.heroUrl : prevDistinctHero;
        return {
          ...g,
          coverUrl: nextCover,
          cover: art.coverUrl || g.cover || g.coverUrl || '',
          boxArt: art.coverUrl || g.boxArt || g.coverUrl || '',
          heroUrl: nextHero,
        };
      }
      return g;
    });

    if (didUpdate) {
      storage.saveState({ games: updatedGames });
    }

    broadcast('game:artworkUpdated', {
      gameId: matchedGameId,
      title: typeof payload === 'object' ? payload?.title || '' : String(payload || ''),
      steamAppId: reqSteamId,
      coverUrl: art.coverUrl || '',
      cover: art.coverUrl || '',
      boxArt: art.coverUrl || '',
      heroUrl: art.heroUrl && art.heroUrl !== art.coverUrl ? art.heroUrl : '',
    });
  }

  return art;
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

ipcMain.handle('system:getAutoStart', () => {
  if (!app.isPackaged) {
    const st = storage.loadState();
    return {
      enabled: Boolean(st?.settings?.autoStartOnBoot),
      supported: false,
    };
  }
  const login = app.getLoginItemSettings({ path: process.execPath });
  return {
    enabled: Boolean(login.openAtLogin),
    supported: true,
  };
});

ipcMain.handle('system:setAutoStart', (_e, enabled) => {
  const nextEnabled = Boolean(enabled);
  const current = storage.loadState();
  storage.saveState({
    settings: {
      ...(current?.settings || {}),
      autoStartOnBoot: nextEnabled,
    },
  });
  if (!app.isPackaged) {
    return {
      enabled: nextEnabled,
      supported: false,
    };
  }
  app.setLoginItemSettings({
    openAtLogin: nextEnabled,
    path: process.execPath,
    args: [],
  });
  const login = app.getLoginItemSettings({ path: process.execPath });
  return {
    enabled: Boolean(login.openAtLogin),
    supported: true,
  };
});

ipcMain.handle('app:quit', () => {
  discordRpc.shutdown();
  stopActiveGameMonitor();
  unregisterOverlayShortcuts();
  destroyOverlay();
  closeAuthCallbackServer();
  updater.clearTimers();
  app.quit();
});

ipcMain.handle('notify:native', (_e, payload) => {
  const state = storage.loadState();
  return showNativeToast({
    ...payload,
    dnd: Boolean(state?.settings?.doNotDisturb),
  });
});

ipcMain.handle('gifs:search', async (_e, payload) => {
  const secrets = storage.getSecrets();
  return searchGifs(payload, {
    giphyApiKey: secrets.giphyApiKey || '',
    tenorApiKey: secrets.tenorApiKey || '',
  });
});

ipcMain.handle('screenshot:capture', async () => captureActiveScreen());

ipcMain.handle('screen:getSources', async () => {
  try {
    const sources = await desktopCapturer.getSources({
      types: ['window', 'screen'],
      thumbnailSize: { width: 320, height: 180 },
      fetchWindowIcons: false,
    });
    return sources
      .filter((src) => src && src.id && src.name)
      .map((src) => ({
        id: src.id,
        name: src.name,
        thumbnailDataUrl:
          src.thumbnail && !src.thumbnail.isEmpty() ? src.thumbnail.toDataURL() : '',
        kind: String(src.id).startsWith('screen:') ? 'screen' : 'window',
      }));
  } catch {
    return [];
  }
});

ipcMain.on('overlay:toggle', () => {
  performOverlayToggle();
});

ipcMain.handle('overlay:toggle', () => performOverlayToggle());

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

ipcMain.handle('updater:getState', () => updater.getUpdaterState());
ipcMain.handle('updater:check', () => updater.checkForUpdates());
ipcMain.handle('updater:restartAndInstall', () => updater.restartAndInstall());
ipcMain.handle('news:fetch', async (_e, payload) => {
  return fetchGamingNews(payload || {});
});

ipcMain.handle('discord:getStatus', () => discordRpc.getStatus());
ipcMain.handle('discord:configure', (_e, payload) => discordRpc.configure(payload || {}));
ipcMain.handle('discord:setPresence', (_e, payload) => discordRpc.setPresence(payload || {}));

ipcMain.handle('emulator:getStatuses', () => getAllEmulatorStatuses());
ipcMain.handle('emulator:installOrUpdate', (_e, emulatorId) =>
  installOrUpdateEmulator(emulatorId, broadcast),
);
ipcMain.handle('emulator:cancelInstall', (_e, emulatorId) => cancelEmulatorInstall(emulatorId));
ipcMain.handle('emulator:uninstall', (_e, emulatorId) =>
  uninstallManagedEmulator(emulatorId, broadcast),
);
ipcMain.handle('emulator:openApp', (_e, emulatorId) => openStandaloneEmulator(emulatorId));

ipcMain.handle('emulator:openFolder', async (_e, payload) => {
  const emulatorId = typeof payload === 'string' ? payload : payload?.emulatorId;
  const kind = typeof payload === 'object' ? payload?.kind : 'install';
  const info = getEmulatorInstallInfo(emulatorId);
  if (!info) return false;
  const targetDir = kind === 'bios' ? info.biosDir : info.installDir;
  fs.mkdirSync(targetDir, { recursive: true });
  const errMsg = await shell.openPath(targetDir);
  return !errMsg;
});

ipcMain.handle('emulator:pickCustomExecutable', async (_e, emulatorId) => {
  const title =
    emulatorId === 'rpcs3'
      ? 'Select Existing RPCS3 Executable (rpcs3.exe)'
      : 'Select Existing PCSX2 Executable (pcsx2-qt.exe)';
  const result = await dialog.showOpenDialog(mainWindow, {
    title,
    properties: ['openFile'],
    filters: [{ name: 'Emulator Executable', extensions: ['exe'] }],
  });
  if (result.canceled || !result.filePaths[0]) return null;
  return setCustomEmulatorExecutable(emulatorId, result.filePaths[0], broadcast);
});

ipcMain.handle('emulator:pickGame', async (_e, payload) => {
  const emulatorId = typeof payload === 'string' ? payload : payload?.emulatorId;
  const pickFolder = Boolean(typeof payload === 'object' && payload?.pickFolder);

  if (emulatorId === 'rpcs3' && pickFolder) {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Owned PS3 Game Folder (containing PS3_GAME)',
      properties: ['openDirectory'],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const meta = resolvePs3GameMetadata(result.filePaths[0]);
    if (!meta) {
      throw new Error(
        'Selected folder does not contain PS3_GAME/USRDIR/EBOOT.BIN. Select a decrypted PS3 backup folder or ISO.',
      );
    }
    return {
      ...meta,
      source: 'ps3',
      emulatorId: 'rpcs3',
    };
  }

  const isPs3 = emulatorId === 'rpcs3';
  const result = await dialog.showOpenDialog(mainWindow, {
    title: isPs3
      ? 'Select Owned PS3 Backup (.iso or EBOOT.BIN)'
      : 'Select Owned PS2 Disc Backup (.iso, .chd, .cso, .bin, .gz)',
    properties: ['openFile'],
    filters: isPs3
      ? [
          { name: 'PS3 Game Backup', extensions: ['iso', 'bin'] },
          { name: 'All Files', extensions: ['*'] },
        ]
      : [
          {
            name: 'PS2 Disc Image',
            extensions: ['iso', 'chd', 'cso', 'bin', 'gz', 'mdf', 'nrg', 'pbp'],
          },
        ],
  });
  if (result.canceled || !result.filePaths[0]) return null;

  const picked = result.filePaths[0];
  const meta = isPs3 ? resolvePs3GameMetadata(picked) : resolvePs2GameMetadata(picked);
  if (!meta) {
    throw new Error(
      isPs3
        ? 'Select a valid PS3 .iso image or PS3_GAME/USRDIR/EBOOT.BIN file.'
        : 'Select a valid PS2 disc backup (.iso, .chd, .cso, .bin, .gz, .mdf, .nrg, .pbp).',
    );
  }
  return {
    ...meta,
    source: isPs3 ? 'ps3' : 'ps2',
    emulatorId: isPs3 ? 'rpcs3' : 'pcsx2',
  };
});

ipcMain.handle('emulator:scanFolder', async (_e, emulatorId) => {
  const isPs3 = emulatorId === 'rpcs3';
  const result = await dialog.showOpenDialog(mainWindow, {
    title: isPs3
      ? 'Select Folder Containing Owned PS3 Game Backups'
      : 'Select Folder Containing Owned PS2 Disc Backups',
    properties: ['openDirectory'],
  });
  if (result.canceled || !result.filePaths[0]) {
    return { canceled: true, folder: '', games: [] };
  }
  const folder = result.filePaths[0];
  const games = scanLocalConsoleGamesFolder(emulatorId, folder);
  return { canceled: false, folder, games };
});

ipcMain.handle('shell:openExternal', async (_e, rawUrl) => {
  try {
    const parsed = new URL(String(rawUrl || ''));
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      await shell.openExternal(parsed.toString());
      return true;
    }
  } catch {
  }
  return false;
});
