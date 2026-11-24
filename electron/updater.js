'use strict';

const { app } = require('electron');

let autoUpdater = null;
try {
  ({ autoUpdater } = require('electron-updater'));
} catch {
  autoUpdater = null;
}

const GITHUB_FEED = {
  provider: 'github',
  owner: 'artorias-7s',
  repo: 'AetherPlay-',
};

let state = {
  currentVersion: app.getVersion(),
  isPackaged: Boolean(app.isPackaged),
  status: 'idle',
  latestVersion: null,
  percent: 0,
  restartCountdown: null,
  message: null,
};

let initialized = false;
let broadcastFn = null;
let beforeInstallFn = null;
let countdownTimer = null;
let startupTimer = null;
let installing = false;
let checkInFlight = null;

function formatUpdaterError(err) {
  const raw = err instanceof Error ? err.message : String(err || '');
  if (/404|latest\.yml|Cannot find latest/i.test(raw)) {
    return 'No published Windows release manifest (latest.yml) found on GitHub Releases yet.';
  }
  if (/ENOTFOUND|ECONNREFUSED|EAI_AGAIN|ERR_INTERNET_DISCONNECTED|net::ERR_/i.test(raw)) {
    return 'Unable to reach GitHub Releases. Check your internet connection and retry.';
  }
  if (/ETIMEDOUT|timeout/i.test(raw)) {
    return 'System update check timed out while contacting GitHub Releases.';
  }
  return raw || 'Unable to check GitHub for updates.';
}

function emitState(patch) {
  state = {
    ...state,
    ...patch,
    currentVersion: app.getVersion(),
    isPackaged: Boolean(app.isPackaged),
  };
  if (typeof broadcastFn === 'function') {
    broadcastFn('updater:state', state);
  }
  return state;
}

function clearTimers() {
  if (countdownTimer) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }
  if (startupTimer) {
    clearTimeout(startupTimer);
    startupTimer = null;
  }
}

function restartAndInstall() {
  if (installing) return false;
  clearTimers();

  if (!autoUpdater || !app.isPackaged || state.status !== 'downloaded') {
    return false;
  }

  installing = true;
  emitState({
    restartCountdown: 0,
    message: 'Closing AetherPlay to install update silently...',
  });

  if (typeof beforeInstallFn === 'function') {
    try {
      beforeInstallFn();
    } catch {
    }
  }

  setImmediate(() => {
    try {
      autoUpdater.quitAndInstall(true, true);
    } catch (err) {
      installing = false;
      emitState({
        status: 'error',
        restartCountdown: null,
        message: formatUpdaterError(err),
      });
    }
  });

  return true;
}

function startRestartCountdown() {
  if (countdownTimer) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }

  let remaining = 3;
  emitState({
    status: 'downloaded',
    percent: 100,
    restartCountdown: remaining,
    message: `Update ready — restarting AetherPlay in ${remaining}s...`,
  });

  countdownTimer = setInterval(() => {
    remaining -= 1;
    if (remaining <= 0) {
      clearInterval(countdownTimer);
      countdownTimer = null;
      restartAndInstall();
      return;
    }
    emitState({
      restartCountdown: remaining,
      message: `Update ready — restarting AetherPlay in ${remaining}s...`,
    });
  }, 1000);
}

async function checkForUpdates() {
  if (!autoUpdater) {
    return emitState({
      status: 'error',
      message: 'Auto-updater module is not available in this environment.',
    });
  }

  if (!app.isPackaged) {
    return emitState({
      status: 'dev-mode',
      latestVersion: app.getVersion(),
      message: `Auto-updates run in installed Windows builds (Current: v${app.getVersion()}).`,
    });
  }

  if (state.status === 'downloading' || state.status === 'downloaded') {
    return state;
  }

  if (checkInFlight) {
    return checkInFlight;
  }

  emitState({
    status: 'checking',
    message: 'Checking GitHub Releases for updates...',
  });

  checkInFlight = (async () => {
    try {
      await autoUpdater.checkForUpdates();
      return state;
    } catch (err) {
      return emitState({
        status: 'error',
        message: formatUpdaterError(err),
      });
    } finally {
      checkInFlight = null;
    }
  })();

  return checkInFlight;
}

function initAutoUpdater({ broadcast, onBeforeInstall } = {}) {
  broadcastFn = broadcast || null;
  beforeInstallFn = onBeforeInstall || null;

  if (initialized) return;
  initialized = true;

  if (!autoUpdater) return;

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  try {
    autoUpdater.setFeedURL(GITHUB_FEED);
  } catch {
  }

  autoUpdater.on('checking-for-update', () => {
    emitState({
      status: 'checking',
      message: 'Checking GitHub Releases for updates...',
    });
  });

  autoUpdater.on('update-available', (info) => {
    const version = info?.version ? String(info.version) : null;
    emitState({
      status: 'downloading',
      latestVersion: version,
      percent: 0,
      restartCountdown: null,
      message: version
        ? `Downloading System Update v${version}...`
        : 'Downloading System Update...',
    });
  });

  autoUpdater.on('update-not-available', (info) => {
    emitState({
      status: 'up-to-date',
      latestVersion: info?.version ? String(info.version) : app.getVersion(),
      percent: 0,
      restartCountdown: null,
      message: `AetherPlay is up to date (v${app.getVersion()}).`,
    });
  });

  autoUpdater.on('download-progress', (progress) => {
    const pct = Math.min(100, Math.max(0, Math.round(progress?.percent || 0)));
    emitState({
      status: 'downloading',
      percent: pct,
      message: state.latestVersion
        ? `Downloading System Update v${state.latestVersion}... (${pct}%)`
        : `Downloading System Update... (${pct}%)`,
    });
  });

  autoUpdater.on('update-downloaded', (info) => {
    const version = info?.version ? String(info.version) : state.latestVersion;
    emitState({
      status: 'downloaded',
      latestVersion: version,
      percent: 100,
    });
    startRestartCountdown();
  });

  autoUpdater.on('error', (err) => {
    if (countdownTimer) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }
    emitState({
      status: 'error',
      restartCountdown: null,
      message: formatUpdaterError(err),
    });
  });

  if (app.isPackaged) {
    startupTimer = setTimeout(() => {
      startupTimer = null;
      checkForUpdates().catch(() => undefined);
    }, 3000);
  }
}

function getUpdaterState() {
  return {
    ...state,
    currentVersion: app.getVersion(),
    isPackaged: Boolean(app.isPackaged),
  };
}

module.exports = {
  initAutoUpdater,
  checkForUpdates,
  restartAndInstall,
  getUpdaterState,
  clearTimers,
};
