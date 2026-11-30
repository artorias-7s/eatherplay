'use strict';

const path = require('path');
const { execFile } = require('child_process');

const IGNORED_HELPER_EXES = new Set([
  'epicgameslauncher.exe',
  'epicwebhelper.exe',
  'crashreportclient.exe',
  'unrealcefsubprocess.exe',
  'steam.exe',
  'steamwebhelper.exe',
]);

function isAllowedLaunchUri(uri) {
  if (typeof uri !== 'string') return false;
  return (
    /^steam:\/\/rungameid\/\d{1,12}$/.test(uri) ||
    /^com\.epicgames\.launcher:\/\/apps\/[A-Za-z0-9_.:%-]+(?:\?[A-Za-z0-9_=&.%-]*)?$/.test(uri)
  );
}

function normalizeWinPath(p) {
  return String(p || '')
    .trim()
    .replace(/\//g, '\\')
    .replace(/\\+$/, '')
    .toLowerCase();
}

function resolveMonitorDirectory(game) {
  const rawDir = String(game?.directory || '').trim();
  const exePath = String(game?.exePath || '').trim();
  const candidate = rawDir || (exePath ? path.dirname(exePath) : '');
  const norm = normalizeWinPath(candidate);
  if (!norm || norm === 'local executable') return '';
  if (/^[a-z]:$/.test(norm)) return '';
  if (norm.endsWith('\\epicgameslauncher\\data\\manifests')) return '';
  return norm;
}

function matchesGameProcess(procPath, gameDirectory, expectedExePath = '') {
  const normProc = normalizeWinPath(procPath);
  if (!normProc || !normProc.endsWith('.exe')) return false;

  const procBase = path.win32.basename(normProc);
  if (IGNORED_HELPER_EXES.has(procBase)) return false;

  const normDir = normalizeWinPath(gameDirectory);
  if (normDir && (normProc.startsWith(`${normDir}\\`) || normProc === normDir)) {
    return true;
  }

  const expectedBase = expectedExePath ? path.win32.basename(normalizeWinPath(expectedExePath)) : '';
  if (expectedBase && expectedBase !== 'launcher.exe' && procBase === expectedBase) {
    return true;
  }

  return false;
}

function decideLaunchStrategy(game, exeExists) {
  const hasValidUri = Boolean(game?.launchUri && isAllowedLaunchUri(game.launchUri));
  const isEpicUri = Boolean(
    hasValidUri && String(game?.launchUri || '').startsWith('com.epicgames.launcher://'),
  );
  const isSteamUri = Boolean(
    hasValidUri && String(game?.launchUri || '').startsWith('steam://'),
  );

  // Epic Games titles require the Epic Games Launcher URI for EOS auth & anti-cheat
  // handoff whenever available; fall back to direct .exe if no URI is configured.
  if (isEpicUri) {
    return { mode: 'uri', uri: game.launchUri, source: 'epic' };
  }

  if (game?.exePath && path.extname(game.exePath).toLowerCase() === '.exe' && exeExists) {
    return { mode: 'exe', exePath: game.exePath, source: game.source || 'pc' };
  }

  if (isSteamUri || hasValidUri) {
    return {
      mode: 'uri',
      uri: game.launchUri,
      source: isSteamUri ? 'steam' : game?.source || 'pc',
    };
  }

  return { mode: 'invalid' };
}

function queryWindowsRunningProcesses() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve([]);
      return;
    }

    const psCommand =
      'Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath } | Select-Object ProcessId,ExecutablePath | ConvertTo-Json -Compress';

    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psCommand],
      { windowsHide: true, timeout: 3000, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => {
        if (err || !stdout) {
          resolve([]);
          return;
        }
        try {
          const parsed = JSON.parse(stdout.trim());
          const rows = Array.isArray(parsed) ? parsed : [parsed];
          resolve(
            rows
              .filter((r) => r && r.ExecutablePath)
              .map((r) => ({
                pid: Number(r.ProcessId) || 0,
                path: String(r.ExecutablePath),
              })),
          );
        } catch {
          resolve([]);
        }
      },
    );
  });
}

async function findRunningGameProcesses(gameDirectory, expectedExePath = '') {
  const normDir = resolveMonitorDirectory({ directory: gameDirectory, exePath: expectedExePath });
  if (!normDir && !expectedExePath) return [];
  const procs = await queryWindowsRunningProcesses();
  return procs.filter((p) => matchesGameProcess(p.path, normDir, expectedExePath));
}

async function terminateMatchingGameProcesses(gameDirectory, expectedExePath = '') {
  const matches = await findRunningGameProcesses(gameDirectory, expectedExePath);
  let killed = 0;
  for (const proc of matches) {
    if (!proc.pid) continue;
    try {
      process.kill(proc.pid, 'SIGTERM');
      killed += 1;
    } catch {
    }
  }
  return killed;
}

module.exports = {
  isAllowedLaunchUri,
  normalizeWinPath,
  resolveMonitorDirectory,
  matchesGameProcess,
  decideLaunchStrategy,
  findRunningGameProcesses,
  terminateMatchingGameProcesses,
};
