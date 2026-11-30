'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { app, net, shell } = require('electron');
const {
  compareSemver,
  formatDisplayVersion,
  parseLatestYml,
  resolveReleaseVersion,
  selectBestReleaseCandidate,
  selectInstallerAsset,
} = require('./updaterHelpers');

let autoUpdater = null;
try {
  ({ autoUpdater } = require('electron-updater'));
} catch {
  autoUpdater = null;
}

const GITHUB_FEED = {
  provider: 'github',
  owner: 'artorias-7s',
  repo: 'AetherPlay',
};

const GITHUB_RELEASES_LIST_URL = `https://api.github.com/repos/${GITHUB_FEED.owner}/${GITHUB_FEED.repo}/releases?per_page=10`;
const GITHUB_RELEASES_LATEST_URL = `https://api.github.com/repos/${GITHUB_FEED.owner}/${GITHUB_FEED.repo}/releases/latest`;
const GITHUB_RELEASES_PAGE_URL = `https://github.com/${GITHUB_FEED.owner}/${GITHUB_FEED.repo}/releases`;

let state = {
  currentVersion: app.getVersion(),
  isPackaged: Boolean(app.isPackaged),
  status: 'idle',
  latestVersion: null,
  percent: 0,
  restartCountdown: null,
  releaseUrl: GITHUB_RELEASES_PAGE_URL,
  message: null,
};

let initialized = false;
let broadcastFn = null;
let beforeInstallFn = null;
let countdownTimer = null;
let startupTimer = null;
let installing = false;
let checkInFlight = null;
let activeCheckControllingErrors = false;
let pendingManualInstallerPath = null;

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

function formatUpdaterError(err) {
  const raw = err instanceof Error ? err.message : String(err || '');
  if (/404|latest\.yml|Cannot find latest|No published versions/i.test(raw)) {
    return 'No matching Windows release installer was found on GitHub Releases yet.';
  }
  if (/ENOTFOUND|ECONNREFUSED|EAI_AGAIN|ERR_INTERNET_DISCONNECTED|net::ERR_/i.test(raw)) {
    return 'Unable to reach GitHub Releases. Check your internet connection and retry.';
  }
  if (/ETIMEDOUT|timeout|abort/i.test(raw)) {
    return 'System update check timed out while contacting GitHub Releases.';
  }
  return raw || 'Unable to check GitHub for updates.';
}

async function fetchJsonWithTimeout(url, timeoutMs = 10000) {
  const current = app.getVersion();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await net.fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `AetherPlay/${current}`,
      },
    });
    return { status: res.status, ok: res.ok, data: res.ok ? await res.json() : null };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchTextWithTimeout(url, timeoutMs = 8000) {
  const current = app.getVersion();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await net.fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'text/plain, text/yaml, */*',
        'User-Agent': `AetherPlay/${current}`,
      },
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function startRestartCountdown() {
  if (countdownTimer) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }

  let remaining = 3;
  const versionLabel = formatDisplayVersion(state.latestVersion || app.getVersion());
  emitState({
    status: 'downloaded',
    percent: 100,
    restartCountdown: remaining,
    message: `Update ${versionLabel} ready — restarting AetherPlay in ${remaining}s...`,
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
      message: `Update ${versionLabel} ready — restarting AetherPlay in ${remaining}s...`,
    });
  }, 1000);
}

async function downloadInstallerAsset({ asset, latestVersion, releaseUrl, expectedSha512 }) {
  const parsedUrl = new URL(String(asset.browser_download_url || ''));
  if (parsedUrl.protocol !== 'https:') {
    throw new Error('Blocked non-HTTPS installer download URL.');
  }

  const updateDir = path.join(app.getPath('temp'), 'aetherplay-updates');
  fs.mkdirSync(updateDir, { recursive: true });
  const safeBaseName = path
    .basename(asset.name || `AetherPlay-Setup-${latestVersion}.exe`)
    .replace(/[^a-zA-Z0-9._-]/g, '_');
  const tempPath = path.join(updateDir, `${safeBaseName}.part`);
  const finalPath = path.join(updateDir, safeBaseName);

  try {
    if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
  } catch {
  }

  const displayLatest = formatDisplayVersion(latestVersion);
  emitState({
    status: 'downloading',
    latestVersion,
    percent: 0,
    restartCountdown: null,
    releaseUrl,
    message: `Downloading System Update ${displayLatest}...`,
  });

  const controller = new AbortController();
  const timeoutTimer = setTimeout(() => controller.abort(), 10 * 60 * 1000);

  try {
    const res = await net.fetch(parsedUrl.toString(), {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        Accept: 'application/octet-stream',
        'User-Agent': `AetherPlay/${app.getVersion()}`,
      },
    });
    if (!res.ok) {
      throw new Error(`Installer download failed with HTTP ${res.status}.`);
    }

    const totalBytesHeader = Number.parseInt(res.headers.get('content-length') || '0', 10);
    const totalBytes =
      Number.isFinite(totalBytesHeader) && totalBytesHeader > 0
        ? totalBytesHeader
        : Number(asset.size || 0);

    const hasher = crypto.createHash('sha512');
    let downloadedBytes = 0;
    let lastEmitPercent = -1;
    let lastEmitTime = 0;

    const writeStream = fs.createWriteStream(tempPath);
    try {
      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;
          const chunk = Buffer.from(value);
          hasher.update(chunk);
          downloadedBytes += chunk.byteLength;
          if (!writeStream.write(chunk)) {
            await new Promise((resolve) => writeStream.once('drain', resolve));
          }

          if (totalBytes > 0) {
            const pct = Math.min(99, Math.max(0, Math.round((downloadedBytes / totalBytes) * 100)));
            const now = Date.now();
            if (pct !== lastEmitPercent && (now - lastEmitTime >= 150 || pct >= 99)) {
              lastEmitPercent = pct;
              lastEmitTime = now;
              emitState({
                status: 'downloading',
                latestVersion,
                percent: pct,
                restartCountdown: null,
                releaseUrl,
                message: `Downloading System Update ${displayLatest}... (${pct}%)`,
              });
            }
          }
        }
      } else {
        const buf = Buffer.from(await res.arrayBuffer());
        hasher.update(buf);
        downloadedBytes = buf.byteLength;
        writeStream.write(buf);
      }

      await new Promise((resolve, reject) => {
        writeStream.on('error', reject);
        writeStream.end(resolve);
      });
    } catch (streamErr) {
      try {
        writeStream.destroy();
      } catch {
      }
      throw streamErr;
    }

    if (downloadedBytes < 1024 * 1024) {
      throw new Error('Downloaded installer file is incomplete.');
    }

    if (expectedSha512) {
      const actualSha512 = hasher.digest('base64');
      if (actualSha512 !== expectedSha512.trim()) {
        throw new Error('Downloaded update failed SHA-512 integrity verification.');
      }
    }

    try {
      if (fs.existsSync(finalPath)) fs.unlinkSync(finalPath);
    } catch {
    }
    fs.renameSync(tempPath, finalPath);
    pendingManualInstallerPath = finalPath;

    emitState({
      status: 'downloaded',
      latestVersion,
      percent: 100,
      releaseUrl,
    });
    startRestartCountdown();
    return state;
  } catch (err) {
    try {
      if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
    } catch {
    }
    throw err;
  } finally {
    clearTimeout(timeoutTimer);
  }
}

async function checkViaGitHubWebLatest() {
  const current = app.getVersion();
  const displayCurrent = formatDisplayVersion(current);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);

  let releaseUrl = GITHUB_RELEASES_PAGE_URL;
  let tag = '';
  try {
    const res = await net.fetch(`${GITHUB_RELEASES_PAGE_URL}/latest`, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'User-Agent': `AetherPlay/${current}`,
      },
    });
    if (res.status === 404) {
      return emitState({
        status: 'up-to-date',
        latestVersion: current,
        percent: 0,
        restartCountdown: null,
        releaseUrl: GITHUB_RELEASES_PAGE_URL,
        message: `You are running AetherPlay ${displayCurrent}. No newer GitHub release is published yet.`,
      });
    }
    if (!res.ok) {
      throw new Error(`GitHub Releases returned HTTP ${res.status}.`);
    }
    releaseUrl = res.url || GITHUB_RELEASES_PAGE_URL;
    const tagMatch = releaseUrl.match(/\/releases\/tag\/([^/?#]+)/i);
    tag = tagMatch ? decodeURIComponent(tagMatch[1]) : '';
  } finally {
    clearTimeout(timer);
  }

  const ymlText = await fetchTextWithTimeout(
    `${GITHUB_RELEASES_PAGE_URL}/latest/download/latest.yml`,
  );
  const ymlMeta = ymlText ? parseLatestYml(ymlText) : null;
  const latestVersion =
    resolveReleaseVersion({ tag_name: tag, name: tag }, ymlMeta) || current;

  if (compareSemver(latestVersion, current) <= 0) {
    return emitState({
      status: 'up-to-date',
      latestVersion,
      percent: 0,
      restartCountdown: null,
      releaseUrl,
      message: `AetherPlay is up to date (${displayCurrent}).`,
    });
  }

  let exeAsset = null;
  if (tag) {
    const assetsHtml = await fetchTextWithTimeout(
      `${GITHUB_RELEASES_PAGE_URL}/expanded_assets/${encodeURIComponent(tag)}`,
    );
    if (assetsHtml) {
      const hrefMatches = Array.from(
        assetsHtml.matchAll(/href="([^"]*\/releases\/download\/[^"]+\.exe)"/gi),
      );
      const fakeRelease = {
        assets: hrefMatches.map((m) => {
          const href = m[1].startsWith('http')
            ? m[1]
            : `https://github.com${m[1]}`;
          const name = decodeURIComponent(href.split('/').pop() || '');
          return {
            name,
            browser_download_url: href,
            size: ymlMeta?.size || 0,
          };
        }),
      };
      exeAsset = selectInstallerAsset(fakeRelease, ymlMeta?.path);
    }
  }

  if (app.isPackaged && process.platform === 'win32' && exeAsset) {
    return await downloadInstallerAsset({
      asset: exeAsset,
      latestVersion,
      releaseUrl,
      expectedSha512: ymlMeta?.sha512 || '',
    });
  }

  return emitState({
    status: 'available',
    latestVersion,
    percent: 0,
    restartCountdown: null,
    releaseUrl,
    message: app.isPackaged
      ? `System Update ${formatDisplayVersion(latestVersion)} is available on GitHub Releases (upload the Setup .exe asset to enable automatic install).`
      : `Update ${formatDisplayVersion(latestVersion)} is available on GitHub Releases (current: ${displayCurrent}).`,
  });
}

async function checkAndDownloadViaGitHubApi() {
  const current = app.getVersion();
  const displayCurrent = formatDisplayVersion(current);

  let releasesPayload = [];
  const listRes = await fetchJsonWithTimeout(GITHUB_RELEASES_LIST_URL, 10000);
  if (listRes.ok && Array.isArray(listRes.data) && listRes.data.length > 0) {
    releasesPayload = listRes.data;
  } else if (listRes.status === 403 || listRes.status === 429) {
    return await checkViaGitHubWebLatest();
  } else if (listRes.status === 404 || (listRes.ok && Array.isArray(listRes.data))) {
    const latestRes = await fetchJsonWithTimeout(GITHUB_RELEASES_LATEST_URL, 8000);
    if (latestRes.ok && latestRes.data) {
      releasesPayload = [latestRes.data];
    } else if (latestRes.status === 403 || latestRes.status === 429) {
      return await checkViaGitHubWebLatest();
    } else if (latestRes.status === 404) {
      return emitState({
        status: 'up-to-date',
        latestVersion: current,
        percent: 0,
        restartCountdown: null,
        releaseUrl: GITHUB_RELEASES_PAGE_URL,
        message: `You are running AetherPlay ${displayCurrent}. No newer GitHub release is published yet.`,
      });
    } else if (!listRes.ok) {
      throw new Error(`GitHub Releases returned HTTP ${listRes.status}.`);
    }
  } else {
    throw new Error(`GitHub Releases returned HTTP ${listRes.status}.`);
  }

  const candidate = selectBestReleaseCandidate(releasesPayload, current);
  if (!candidate) {
    return emitState({
      status: 'up-to-date',
      latestVersion: current,
      percent: 0,
      restartCountdown: null,
      releaseUrl: GITHUB_RELEASES_PAGE_URL,
      message: `AetherPlay is up to date (${displayCurrent}).`,
    });
  }

  let ymlMeta = null;
  if (candidate.ymlAsset?.browser_download_url) {
    const ymlText = await fetchTextWithTimeout(candidate.ymlAsset.browser_download_url);
    if (ymlText) {
      ymlMeta = parseLatestYml(ymlText);
    }
  }

  const latestVersion = resolveReleaseVersion(candidate.release, ymlMeta) || candidate.version || current;
  const releaseUrl = candidate.release?.html_url || GITHUB_RELEASES_PAGE_URL;
  const exeAsset = selectInstallerAsset(candidate.release, ymlMeta?.path);

  if (compareSemver(latestVersion, current) > 0) {
    if (app.isPackaged && process.platform === 'win32' && exeAsset) {
      return await downloadInstallerAsset({
        asset: exeAsset,
        latestVersion,
        releaseUrl,
        expectedSha512: ymlMeta?.sha512 || '',
      });
    }

    return emitState({
      status: 'available',
      latestVersion,
      percent: 0,
      restartCountdown: null,
      releaseUrl,
      message: app.isPackaged
        ? `System Update ${formatDisplayVersion(latestVersion)} is available on GitHub Releases (upload the Setup .exe asset to enable automatic install).`
        : `Update ${formatDisplayVersion(latestVersion)} is available on GitHub Releases (current: ${displayCurrent}).`,
    });
  }

  return emitState({
    status: 'up-to-date',
    latestVersion,
    percent: 0,
    restartCountdown: null,
    releaseUrl,
    message: `AetherPlay is up to date (${displayCurrent}).`,
  });
}

function restartAndInstall() {
  if (installing) return false;
  clearTimers();

  if (!app.isPackaged || state.status !== 'downloaded') {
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
      if (pendingManualInstallerPath && fs.existsSync(pendingManualInstallerPath)) {
        const installerPath = pendingManualInstallerPath;
        const child = spawn(installerPath, ['--updated', '/S', '--force-run'], {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
        });
        child.on('error', (spawnErr) => {
          shell.openPath(installerPath).catch(() => {
            installing = false;
            emitState({
              status: 'error',
              restartCountdown: null,
              message: formatUpdaterError(spawnErr),
            });
          });
        });
        child.unref();
        setTimeout(() => {
          app.exit(0);
        }, 250);
        return;
      }

      if (!autoUpdater) {
        installing = false;
        emitState({
          status: 'error',
          restartCountdown: null,
          message: 'Installer package is no longer available on disk. Please retry update check.',
        });
        return;
      }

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

async function checkForUpdates() {
  if (state.status === 'downloading' || state.status === 'downloaded') {
    return state;
  }

  if (checkInFlight) {
    return checkInFlight;
  }

  pendingManualInstallerPath = null;
  emitState({
    status: 'checking',
    percent: 0,
    restartCountdown: null,
    message: 'Checking GitHub Releases for updates...',
  });

  checkInFlight = (async () => {
    try {
      if (!autoUpdater || !app.isPackaged) {
        return await checkAndDownloadViaGitHubApi();
      }

      activeCheckControllingErrors = true;
      let nativeResult = null;
      let nativeFailed = false;
      try {
        nativeResult = await autoUpdater.checkForUpdates();
        if (nativeResult?.downloadPromise) {
          await nativeResult.downloadPromise;
        }
      } catch {
        nativeFailed = true;
      } finally {
        activeCheckControllingErrors = false;
      }

      if (
        !nativeFailed &&
        (state.status === 'downloaded' || state.status === 'downloading')
      ) {
        return state;
      }

      // Either electron-updater errored (e.g. non-semver tag like alpha1.0.3 or missing .blockmap)
      // or reported no update via Atom/latest.yml; verify cleanly against GitHub Releases REST API.
      return await checkAndDownloadViaGitHubApi();
    } catch (err) {
      activeCheckControllingErrors = false;
      return emitState({
        status: 'error',
        restartCountdown: null,
        message: formatUpdaterError(err),
      });
    } finally {
      activeCheckControllingErrors = false;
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
  autoUpdater.allowPrerelease = true;
  autoUpdater.allowDowngrade = false;
  autoUpdater.disableDifferentialDownload = true;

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
        ? `Downloading System Update ${formatDisplayVersion(version)}...`
        : 'Downloading System Update...',
    });
  });

  autoUpdater.on('update-not-available', () => {
    // Handled after GitHub REST API cross-check in checkForUpdates().
  });

  autoUpdater.on('download-progress', (progress) => {
    const pct = Math.min(100, Math.max(0, Math.round(progress?.percent || 0)));
    emitState({
      status: 'downloading',
      percent: pct,
      message: state.latestVersion
        ? `Downloading System Update ${formatDisplayVersion(state.latestVersion)}... (${pct}%)`
        : `Downloading System Update... (${pct}%)`,
    });
  });

  autoUpdater.on('update-downloaded', (info) => {
    pendingManualInstallerPath = null;
    const version = info?.version ? String(info.version) : state.latestVersion;
    emitState({
      status: 'downloaded',
      latestVersion: version,
      percent: 100,
    });
    startRestartCountdown();
  });

  autoUpdater.on('error', (err) => {
    if (activeCheckControllingErrors) {
      return;
    }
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
