'use strict';

const path = require('path');
const { execFile } = require('child_process');

const IGNORED_HELPER_EXES = new Set([
  'epicgameslauncher.exe',
  'epicwebhelper.exe',
  'crashreportclient.exe',
  'unrealcefsubprocess.exe',
  'unitycrashhandler64.exe',
  'unitycrashhandler32.exe',
  'steam.exe',
  'steamwebhelper.exe',
]);

const GENERIC_PROCESS_NAMES = new Set([
  'launcher.exe',
  'bootstrap.exe',
  'bootstrapper.exe',
  'setup.exe',
  'install.exe',
  'installer.exe',
  'game.exe',
  'start.exe',
  'play.exe',
]);

const NESTED_BINARY_SUBFOLDERS = new Set([
  'bin',
  'binaries',
  'win64',
  'win32',
  'x64',
  'x86',
  'amd64',
  'retail',
  'release',
  'system',
  'system64',
]);

const PROTECTED_PARENT_DIRS = new Set([
  'games',
  'pc games',
  'my games',
  'gog games',
  'ea games',
  'origin games',
  'riot games',
  'xboxgames',
  'epic games',
  'steamapps',
  'common',
  'program files',
  'program files (x86)',
  'programs',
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
  const candidate = rawDir || (exePath ? path.win32.dirname(exePath) : '');
  let norm = normalizeWinPath(candidate);
  if (!norm || norm === 'local executable') return '';
  if (/^[a-z]:$/.test(norm)) return '';
  if (norm.endsWith('\\epicgameslauncher\\data\\manifests')) return '';

  // If the executable sits inside a binary subfolder (e.g. ...\Game\Binaries\Win64 or ...\bin\x64),
  // widen monitor directory to the game root so child game processes in sibling folders are tracked.
  for (let i = 0; i < 3; i += 1) {
    const base = path.win32.basename(norm);
    if (!NESTED_BINARY_SUBFOLDERS.has(base)) break;
    const parent = normalizeWinPath(path.win32.dirname(norm));
    if (!parent || parent === norm || /^[a-z]:$/.test(parent)) break;
    const parentBase = path.win32.basename(parent);
    if (PROTECTED_PARENT_DIRS.has(parentBase)) break;
    norm = parent;
  }

  return norm;
}

function matchesGameProcess(procPathOrName, gameDirectory, expectedExePath = '') {
  const normProc = normalizeWinPath(procPathOrName);
  if (!normProc || !normProc.endsWith('.exe')) return false;

  const procBase = path.win32.basename(normProc);
  if (IGNORED_HELPER_EXES.has(procBase)) return false;

  const normDir = normalizeWinPath(gameDirectory);
  if (
    normDir &&
    normProc.includes('\\') &&
    (normProc.startsWith(`${normDir}\\`) || normProc === normDir)
  ) {
    return true;
  }

  const expectedBase = expectedExePath
    ? path.win32.basename(normalizeWinPath(expectedExePath))
    : '';
  if (expectedBase && !GENERIC_PROCESS_NAMES.has(expectedBase) && procBase === expectedBase) {
    return true;
  }

  return false;
}

/**
 * @param {any} game
 * @param {boolean} exeExists
 * @param {{ installed?: boolean; exePath?: string; romExists?: boolean } | null} [emulatorInfo]
 */
function decideLaunchStrategy(game, exeExists, emulatorInfo = null) {
  const isConsoleEmulator =
    game?.source === 'ps3' ||
    game?.source === 'ps2' ||
    game?.emulatorId === 'rpcs3' ||
    game?.emulatorId === 'pcsx2';

  if (isConsoleEmulator) {
    const emulatorId =
      game?.emulatorId === 'rpcs3' || game?.source === 'ps3' ? 'rpcs3' : 'pcsx2';
    const romPath = String(game?.romPath || game?.exePath || '').trim();
    const romExists = Boolean(
      emulatorInfo && typeof emulatorInfo.romExists === 'boolean'
        ? emulatorInfo.romExists
        : exeExists,
    );
    if (!romPath || !romExists) {
      return { mode: 'invalid', reason: 'MISSING_ROM' };
    }
    return {
      mode: 'emulator',
      emulatorId,
      source: emulatorId === 'rpcs3' ? 'ps3' : 'ps2',
      romPath,
      emulatorExePath: String(emulatorInfo?.exePath || '').trim(),
      needsInstall: !Boolean(emulatorInfo?.installed && emulatorInfo?.exePath),
    };
  }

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

  // Steam titles should also launch via steam://rungameid/... when available so Steam DRM,
  // cloud saves, and Steam Input remain active even when exePath is populated for tracking/search.
  if (isSteamUri && game?.source === 'steam') {
    return { mode: 'uri', uri: game.launchUri, source: 'steam' };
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

function parseTasklistCsv(stdoutText) {
  const rows = [];
  const lines = String(stdoutText || '').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || !trimmed.startsWith('"')) continue;
    const match = trimmed.match(/^"([^"]+)","(\d+)"/);
    if (!match) continue;
    const imageName = match[1].trim();
    const pid = Number.parseInt(match[2], 10) || 0;
    if (imageName && pid > 0) {
      rows.push({ pid, name: imageName });
    }
  }
  return rows;
}

function queryWindowsTasklistFast() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve([]);
      return;
    }

    execFile(
      'tasklist.exe',
      ['/FO', 'CSV', '/NH'],
      { windowsHide: true, timeout: 2500, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => {
        if (err || !stdout) {
          resolve([]);
          return;
        }
        resolve(parseTasklistCsv(stdout));
      },
    );
  });
}

function queryWindowsRunningProcesses() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve([]);
      return;
    }

    const psCommand =
      'Get-CimInstance Win32_Process | Select-Object ProcessId,Name,ExecutablePath | ConvertTo-Json -Compress';

    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psCommand],
      { windowsHide: true, timeout: 3500, maxBuffer: 6 * 1024 * 1024 },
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
              .filter((r) => r && (r.ExecutablePath || r.Name))
              .map((r) => ({
                pid: Number(r.ProcessId) || 0,
                path: String(r.ExecutablePath || r.Name || ''),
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

  const expectedBase = expectedExePath
    ? path.win32.basename(normalizeWinPath(expectedExePath))
    : '';

  // Fast native Windows tasklist.exe check avoids spinning up PowerShell/.NET CLR every poll
  // and also detects elevated (Administrator) .exe processes where WMI ExecutablePath is null.
  if (
    expectedBase &&
    expectedBase.endsWith('.exe') &&
    !IGNORED_HELPER_EXES.has(expectedBase) &&
    !GENERIC_PROCESS_NAMES.has(expectedBase)
  ) {
    const taskRows = await queryWindowsTasklistFast();
    const fastHits = taskRows.filter((r) => r.name.toLowerCase() === expectedBase);
    if (fastHits.length > 0) {
      return fastHits.map((r) => ({
        pid: r.pid,
        path: expectedExePath || r.name,
      }));
    }
  }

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
  parseTasklistCsv,
  findRunningGameProcesses,
  terminateMatchingGameProcesses,
};
