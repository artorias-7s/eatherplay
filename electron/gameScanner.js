'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const IGNORED_STEAM_APPIDS = new Set([
  '228980',
  '1070560',
  '1391110',
  '1493710',
  '1628350',
  '1826330',
  '2805730',
]);

const IGNORED_SUBDIRS = new Set([
  'node_modules',
  '.git',
  '__installer',
  '_commonredist',
  'commonredist',
  'redist',
  'directx',
  'vcredist',
  'support',
  'installers',
  'prerequisites',
  'crashpad',
  'crashreport',
  'logs',
  'cache',
  'saved',
  'saves',
  'soundtrack',
  'artbook',
  'bonus',
  'manuals',
  'tools',
  'sdk',
  'dedicatedserver',
  'modtools',
  'docs',
]);

const STORE_CLIENT_FOLDERS = new Set([
  'steam',
  'epic games',
  'gog galaxy',
  'ubisoft game launcher',
  'ea desktop',
  'origin',
  'riot client',
  'battle.net',
  'blizzard app',
  'amazon games',
  'rockstar games launcher',
  'launcher',
  'common',
  'temp',
  'downloads',
]);

const GENERIC_EXE_STEMS = new Set([
  'launcher',
  'game',
  'start',
  'play',
  'client',
  'bootstrap',
  'bootstrapper',
  'main',
  'app',
  'application',
  'win64-shipping',
  'win32-shipping',
  'shipping',
  'retail',
  'release',
  'binary',
  'binaries',
  'x64',
  'x86',
  'win64',
  'win32',
  'dx11',
  'dx12',
  'vulkan',
]);

const GENERIC_FOLDER_NAMES = new Set([
  'bin',
  'bins',
  'binaries',
  'win64',
  'win32',
  'x64',
  'x86',
  'amd64',
  'game',
  'games',
  'pc games',
  'my games',
  'retail',
  'release',
  'build',
  'content',
  'engine',
  'system',
  'system64',
  'data',
  'program files',
  'program files (x86)',
  'steamapps',
  'common',
  'steamlibrary',
  'epic games',
  'gog games',
  'gog galaxy',
  'ea games',
  'origin games',
  'ubisoft',
  'ubisoft game launcher',
  'riot games',
  'xboxgames',
  'programs',
  'apps',
]);

const HELPER_EXE_PATTERNS = [
  /^unins\d*\.exe$/i,
  /uninstall/i,
  /^setup(?:[-_.\s]|$)/i,
  /^install(?:er)?(?:[-_.\s]|$)/i,
  /vcredist|vc_redist|dxsetup|dxwebsetup|dotnet|ndp\d+|physx|openal|xnafx/i,
  /ue[345]?prereq|prereqsetup|crashreport|crashhandler|unitycrashhandler/i,
  /cefsubprocess|webhelper|webview2/i,
  /easyanticheat|eac_launcher|battleye|beservice|beclient|anticheat|vanguard/i,
  /^(?:updater|patcher|repair|touchup|cleanup|activationui|node|python|7z|7za|ffmpeg)\.exe$/i,
  /^(?:report|crash|senddmp|error|bugreport).*\.exe$/i,
];

function isHelperExeName(fileName) {
  const base = path.basename(String(fileName || '').trim());
  if (!base || !base.toLowerCase().endsWith('.exe')) return true;
  return HELPER_EXE_PATTERNS.some((pattern) => pattern.test(base));
}

function normalizePathKey(p) {
  return String(p || '')
    .trim()
    .replace(/\//g, '\\')
    .replace(/\\+$/, '')
    .toLowerCase();
}

function cleanTitleTokens(raw) {
  return String(raw || '')
    .replace(/[_.-]+/g, ' ')
    .replace(/\b(win64|win32|x64|x86|amd64|shipping|dx12|dx11|vulkan|retail)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function resolveGameTitleFromExePath(exePath, preferredTitle = '') {
  const cleanPreferred = String(preferredTitle || '').trim();
  if (cleanPreferred && !GENERIC_EXE_STEMS.has(cleanPreferred.toLowerCase())) {
    return cleanPreferred;
  }

  const normalized = String(exePath || '').trim();
  const rawBase = path.win32.basename(normalized, path.win32.extname(normalized));
  const cleanedBase = cleanTitleTokens(rawBase);

  if (
    cleanedBase &&
    !GENERIC_EXE_STEMS.has(cleanedBase.toLowerCase()) &&
    !GENERIC_EXE_STEMS.has(rawBase.toLowerCase())
  ) {
    return cleanedBase;
  }

  let cursor = path.win32.dirname(normalized);
  for (let depth = 0; depth < 5; depth += 1) {
    if (!cursor || /^[a-z]:\\?$/i.test(cursor) || cursor === '.' || cursor === '\\') {
      break;
    }
    const segment = path.win32.basename(cursor).trim();
    const lowerSeg = segment.toLowerCase();
    if (segment && !GENERIC_FOLDER_NAMES.has(lowerSeg)) {
      const cleanedFolder = segment.replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
      if (cleanedFolder) return cleanedFolder;
    }
    const parent = path.win32.dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }

  return cleanedBase || rawBase || 'PC Game';
}

function tokenizeWords(raw) {
  return String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3);
}

function findMainExecutableInDir(gameDir, titleHint = '', maxDepth = 3) {
  const rootDir = String(gameDir || '').trim();
  if (!rootDir || !fs.existsSync(rootDir)) return '';

  const candidates = [];

  const walk = (dir, depth) => {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const name = entry.name;
      if (!name) continue;
      const fullPath = path.join(dir, name);
      if (entry.isDirectory()) {
        if (depth >= maxDepth) continue;
        if (IGNORED_SUBDIRS.has(name.toLowerCase())) continue;
        walk(fullPath, depth + 1);
      } else if (entry.isFile() && name.toLowerCase().endsWith('.exe')) {
        if (isHelperExeName(name)) continue;
        let size = 0;
        try {
          size = fs.statSync(fullPath).size || 0;
        } catch {
          size = 0;
        }
        // Skip tiny zero-byte/stub placeholders under 16 KB
        if (size > 0 && size < 16 * 1024) continue;
        candidates.push({
          fullPath: path.normalize(fullPath),
          baseName: name,
          depth,
          size,
        });
      }
    }
  };

  walk(rootDir, 0);
  if (candidates.length === 0) return '';

  const hintWords = tokenizeWords(titleHint);
  const dirWords = tokenizeWords(path.basename(rootDir));
  const hintCompact = String(titleHint || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  const dirCompact = path
    .basename(rootDir)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

  let best = candidates[0];
  let bestScore = -Infinity;

  for (const cand of candidates) {
    const lowerBase = cand.baseName.toLowerCase();
    const stem = lowerBase.replace(/\.exe$/i, '');
    const stemCompact = stem.replace(/[^a-z0-9]/g, '');
    let score = 0;

    if (hintCompact && stemCompact === hintCompact) score += 140;
    if (dirCompact && stemCompact === dirCompact) score += 120;

    for (const w of hintWords) {
      if (stem.includes(w)) score += 35;
    }
    for (const w of dirWords) {
      if (stem.includes(w)) score += 28;
    }

    if (/-win64-shipping\.exe$/i.test(lowerBase) || /-shipping\.exe$/i.test(lowerBase)) {
      score += 65;
    }
    if (cand.depth === 0) score += 28;
    else if (cand.depth === 1) score += 14;

    if (/\b(launcher|config|settings|benchmark|server|editor|crash|modmanager)\b/i.test(stem)) {
      score -= 50;
    }

    score += Math.min(32, Math.log10(Math.max(1024, cand.size)) * 4.2);

    if (score > bestScore) {
      bestScore = score;
      best = cand;
    }
  }

  return best ? best.fullPath : '';
}

function queryWindowsRegistryValue(regKey, valueName) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve(null);
      return;
    }
    execFile(
      'reg.exe',
      ['query', regKey, '/v', valueName],
      { windowsHide: true, timeout: 2500 },
      (err, stdout) => {
        if (err || !stdout) {
          resolve(null);
          return;
        }
        const match = stdout.match(/REG_SZ\s+(.+)$/im);
        resolve(match ? match[1].trim() : null);
      },
    );
  });
}

function queryWindowsRegistryTree(regKey) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve('');
      return;
    }
    execFile(
      'reg.exe',
      ['query', regKey, '/s'],
      { windowsHide: true, timeout: 4000, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => {
        if (err || !stdout) {
          resolve('');
          return;
        }
        resolve(String(stdout));
      },
    );
  });
}

function queryWindowsRegistryDword(regKey, valueName) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve(null);
      return;
    }
    execFile(
      'reg.exe',
      ['query', regKey, '/v', valueName],
      { windowsHide: true, timeout: 2500 },
      (err, stdout) => {
        if (err || !stdout) {
          resolve(null);
          return;
        }
        const match = stdout.match(/REG_DWORD\s+(0x[0-9a-f]+|\d+)/im);
        if (!match) {
          resolve(null);
          return;
        }
        const raw = match[1].trim();
        const num = raw.toLowerCase().startsWith('0x')
          ? Number.parseInt(raw, 16)
          : Number.parseInt(raw, 10);
        resolve(Number.isFinite(num) ? num : null);
      },
    );
  });
}

function parseRegistryBlocks(stdoutText) {
  const blocks = [];
  let current = null;
  const lines = String(stdoutText || '').split(/\r?\n/);

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (/^HKEY_/i.test(trimmed)) {
      if (current) blocks.push(current);
      current = { key: trimmed, values: {} };
      continue;
    }
    if (!current) continue;
    const m = rawLine.match(/^\s+([^\s]+(?:\s+[^\s]+)*?)\s+REG_(?:SZ|EXPAND_SZ|DWORD)\s+(.+)$/i);
    if (m) {
      current.values[m[1].trim().toLowerCase()] = m[2].trim();
    }
  }
  if (current) blocks.push(current);
  return blocks;
}

function getAvailableWindowsDrives() {
  if (process.platform !== 'win32') return [];
  const drives = [];
  for (let code = 67; code <= 90; code += 1) {
    const letter = String.fromCharCode(code);
    const root = `${letter}:\\`;
    try {
      if (fs.existsSync(root)) drives.push(root);
    } catch {
    }
  }
  return drives;
}

async function resolveSteamRoot() {
  const candidates = [];

  const hkcuPath = await queryWindowsRegistryValue(
    'HKCU\\Software\\Valve\\Steam',
    'SteamPath',
  );
  if (hkcuPath) candidates.push(path.normalize(hkcuPath));

  const hklmWowPath = await queryWindowsRegistryValue(
    'HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam',
    'InstallPath',
  );
  if (hklmWowPath) candidates.push(path.normalize(hklmWowPath));

  const hklmNativePath = await queryWindowsRegistryValue(
    'HKLM\\SOFTWARE\\Valve\\Steam',
    'InstallPath',
  );
  if (hklmNativePath) candidates.push(path.normalize(hklmNativePath));

  candidates.push('C:\\Program Files (x86)\\Steam');
  candidates.push('C:\\Program Files\\Steam');

  for (const driveRoot of getAvailableWindowsDrives()) {
    candidates.push(path.join(driveRoot, 'Steam'));
  }

  for (const dir of candidates) {
    if (dir && fs.existsSync(path.join(dir, 'steamapps'))) {
      return dir;
    }
  }
  return null;
}

function parseVdfLibraryPaths(vdfText, defaultRoot) {
  const libraries = new Set([path.normalize(defaultRoot)]);
  const pathRegex = /"path"\s+"([^"]+)"/gi;
  let match;
  while ((match = pathRegex.exec(vdfText)) !== null) {
    const clean = match[1].replace(/\\\\/g, '\\').trim();
    if (clean) libraries.add(path.normalize(clean));
  }
  const legacyRegex = /"\d+"\s+"([A-Za-z]:\\\\[^"]+)"/g;
  while ((match = legacyRegex.exec(vdfText)) !== null) {
    const clean = match[1].replace(/\\\\/g, '\\').trim();
    if (clean) libraries.add(path.normalize(clean));
  }
  return Array.from(libraries);
}

function parseAcfManifest(acfText) {
  const extract = (key) => {
    const re = new RegExp(`"${key}"\\s+"([^"]*)"`, 'i');
    const m = acfText.match(re);
    return m ? m[1].trim() : '';
  };
  return {
    appId: extract('appid'),
    name: extract('name'),
    installDir: extract('installdir'),
  };
}

async function scanSteamGames() {
  const steamRoot = await resolveSteamRoot();
  const librarySet = new Set();

  if (steamRoot) {
    librarySet.add(path.normalize(steamRoot));
    const vdfPath = path.join(steamRoot, 'steamapps', 'libraryfolders.vdf');
    if (fs.existsSync(vdfPath)) {
      try {
        const rawVdf = fs.readFileSync(vdfPath, 'utf8');
        for (const lib of parseVdfLibraryPaths(rawVdf, steamRoot)) {
          librarySet.add(lib);
        }
      } catch {
      }
    }
  }

  for (const driveRoot of getAvailableWindowsDrives()) {
    const extraLib = path.join(driveRoot, 'SteamLibrary');
    if (fs.existsSync(path.join(extraLib, 'steamapps'))) {
      librarySet.add(path.normalize(extraLib));
    }
  }

  if (librarySet.size === 0) return [];

  const seenAppIds = new Set();
  const detected = [];

  for (const libRoot of librarySet) {
    const steamAppsDir = path.join(libRoot, 'steamapps');
    if (!fs.existsSync(steamAppsDir)) continue;

    let files = [];
    try {
      files = fs.readdirSync(steamAppsDir);
    } catch {
      continue;
    }

    for (const file of files) {
      if (!/^appmanifest_\d+\.acf$/i.test(file)) continue;
      try {
        const rawAcf = fs.readFileSync(path.join(steamAppsDir, file), 'utf8');
        const parsed = parseAcfManifest(rawAcf);
        if (
          !parsed.appId ||
          !/^\d+$/.test(parsed.appId) ||
          IGNORED_STEAM_APPIDS.has(parsed.appId) ||
          seenAppIds.has(parsed.appId)
        ) {
          continue;
        }
        seenAppIds.add(parsed.appId);
        const gameDir = parsed.installDir
          ? path.join(steamAppsDir, 'common', parsed.installDir)
          : steamAppsDir;
        const resolvedExe =
          parsed.installDir && fs.existsSync(gameDir)
            ? findMainExecutableInDir(gameDir, parsed.name, 3)
            : '';

        detected.push({
          id: `steam-${parsed.appId}`,
          title: parsed.name || `Steam App ${parsed.appId}`,
          exePath: resolvedExe,
          directory: gameDir,
          coverUrl: '',
          heroUrl: '',
          source: 'steam',
          steamAppId: parsed.appId,
          launchUri: `steam://rungameid/${parsed.appId}`,
          playtimeHours: 0,
          pinned: false,
          addedAt: Date.now(),
        });
      } catch {
      }
    }
  }

  return detected;
}

function getEpicManifestDir() {
  const programData = process.env.PROGRAMDATA || 'C:\\ProgramData';
  const candidates = [
    path.join(programData, 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests'),
    'C:\\ProgramData\\Epic\\EpicGamesLauncher\\Data\\Manifests',
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  return null;
}

function scanEpicGames() {
  const seenApps = new Set();
  const detected = [];
  const manifestDir = getEpicManifestDir();

  if (manifestDir) {
    let files = [];
    try {
      files = fs.readdirSync(manifestDir);
    } catch {
      files = [];
    }

    for (const file of files) {
      if (!file.toLowerCase().endsWith('.item')) continue;
      try {
        const raw = fs.readFileSync(path.join(manifestDir, file), 'utf8');
        const item = JSON.parse(raw);
        const appName = String(item.AppName || '').trim();
        const displayName = String(item.DisplayName || '').trim();
        const installLocation = String(item.InstallLocation || '').trim();
        const launchExecutable = String(item.LaunchExecutable || '').trim();

        if (!appName || !displayName || seenApps.has(appName)) continue;
        if (/^UE_[\d.]+$/i.test(appName) || item.bIsApplication === false) continue;

        seenApps.add(appName);
        const directExe =
          installLocation && launchExecutable
            ? path.join(installLocation, launchExecutable)
            : '';
        const resolvedExe =
          directExe && fs.existsSync(directExe)
            ? path.normalize(directExe)
            : installLocation && fs.existsSync(installLocation)
              ? findMainExecutableInDir(installLocation, displayName, 3)
              : '';

        detected.push({
          id: `epic-${appName}`,
          title: displayName,
          exePath: resolvedExe,
          directory: installLocation || manifestDir,
          coverUrl: '',
          heroUrl: '',
          source: 'epic',
          epicAppName: appName,
          launchUri: `com.epicgames.launcher://apps/${encodeURIComponent(
            appName,
          )}?action=launch&silent=true`,
          playtimeHours: 0,
          pinned: false,
          addedAt: Date.now(),
        });
      } catch {
      }
    }
  }

  // Fallback for Epic titles listed in LauncherInstalled.dat without a .item manifest
  const programData = process.env.PROGRAMDATA || 'C:\\ProgramData';
  const launcherInstalledPath = path.join(
    programData,
    'Epic',
    'UnrealEngineLauncher',
    'LauncherInstalled.dat',
  );
  if (fs.existsSync(launcherInstalledPath)) {
    try {
      const rawDat = JSON.parse(fs.readFileSync(launcherInstalledPath, 'utf8'));
      const list = Array.isArray(rawDat?.InstallationList) ? rawDat.InstallationList : [];
      for (const entry of list) {
        const appName = String(entry?.AppName || '').trim();
        const installLocation = String(entry?.InstallLocation || '').trim();
        if (!appName || !installLocation || seenApps.has(appName)) continue;
        if (/^UE_[\d.]+$/i.test(appName) || !fs.existsSync(installLocation)) continue;
        const resolvedExe = findMainExecutableInDir(installLocation, path.basename(installLocation), 3);
        if (!resolvedExe) continue;
        seenApps.add(appName);
        detected.push({
          id: `epic-${appName}`,
          title: resolveGameTitleFromExePath(resolvedExe, path.basename(installLocation)),
          exePath: resolvedExe,
          directory: path.normalize(installLocation),
          coverUrl: '',
          heroUrl: '',
          source: 'epic',
          epicAppName: appName,
          launchUri: `com.epicgames.launcher://apps/${encodeURIComponent(
            appName,
          )}?action=launch&silent=true`,
          playtimeHours: 0,
          pinned: false,
          addedAt: Date.now(),
        });
      }
    } catch {
    }
  }

  return detected;
}

function parseGogRegistryOutput(stdoutText) {
  const blocks = parseRegistryBlocks(stdoutText);
  const games = [];
  for (const block of blocks) {
    const exe = block.values.exe || block.values.exe64 || '';
    const installPath = block.values.path || block.values.workingdir || '';
    const gameName = block.values.gamename || '';
    const gameId = block.values.gameid || path.win32.basename(block.key);
    if (!exe && !installPath) continue;
    games.push({
      gameId: String(gameId || '').trim(),
      gameName: String(gameName || '').trim(),
      exe: String(exe || '').trim(),
      installPath: String(installPath || '').trim(),
    });
  }
  return games;
}

async function scanGogGames() {
  if (process.platform !== 'win32') return [];
  const outputs = await Promise.all([
    queryWindowsRegistryTree('HKLM\\SOFTWARE\\WOW6432Node\\GOG.com\\Games'),
    queryWindowsRegistryTree('HKLM\\SOFTWARE\\GOG.com\\Games'),
  ]);

  const seenIds = new Set();
  const detected = [];

  for (const out of outputs) {
    if (!out) continue;
    for (const entry of parseGogRegistryOutput(out)) {
      if (entry.gameId && seenIds.has(entry.gameId)) continue;
      let resolvedExe =
        entry.exe && fs.existsSync(entry.exe) ? path.normalize(entry.exe) : '';
      if (!resolvedExe && entry.installPath && fs.existsSync(entry.installPath)) {
        resolvedExe = findMainExecutableInDir(entry.installPath, entry.gameName, 3);
      }
      if (!resolvedExe || isHelperExeName(resolvedExe)) continue;
      if (entry.gameId) seenIds.add(entry.gameId);

      const dir =
        entry.installPath && fs.existsSync(entry.installPath)
          ? path.normalize(entry.installPath)
          : path.dirname(resolvedExe);
      detected.push({
        id: `gog-${entry.gameId || detected.length + 1}`,
        title: resolveGameTitleFromExePath(resolvedExe, entry.gameName),
        exePath: resolvedExe,
        directory: dir,
        coverUrl: '',
        heroUrl: '',
        source: 'pc',
        playtimeHours: 0,
        pinned: false,
        addedAt: Date.now(),
      });
    }
  }

  return detected;
}

function parseUbisoftRegistryOutput(stdoutText) {
  const blocks = parseRegistryBlocks(stdoutText);
  const installs = [];
  for (const block of blocks) {
    const installDir = block.values.installdir || '';
    if (!installDir) continue;
    installs.push({
      installId: path.win32.basename(block.key),
      installDir: path.normalize(installDir),
    });
  }
  return installs;
}

async function scanUbisoftGames() {
  if (process.platform !== 'win32') return [];
  const outputs = await Promise.all([
    queryWindowsRegistryTree('HKLM\\SOFTWARE\\WOW6432Node\\Ubisoft\\Launcher\\Installs'),
    queryWindowsRegistryTree('HKLM\\SOFTWARE\\Ubisoft\\Launcher\\Installs'),
  ]);

  const seenDirs = new Set();
  const detected = [];

  for (const out of outputs) {
    if (!out) continue;
    for (const entry of parseUbisoftRegistryOutput(out)) {
      const normDir = normalizePathKey(entry.installDir);
      if (!normDir || seenDirs.has(normDir) || !fs.existsSync(entry.installDir)) continue;
      const folderName = path.basename(entry.installDir);
      if (STORE_CLIENT_FOLDERS.has(folderName.toLowerCase())) continue;

      const resolvedExe = findMainExecutableInDir(entry.installDir, folderName, 3);
      if (!resolvedExe) continue;
      seenDirs.add(normDir);
      detected.push({
        id: `ubisoft-${entry.installId || detected.length + 1}`,
        title: resolveGameTitleFromExePath(resolvedExe, folderName),
        exePath: resolvedExe,
        directory: entry.installDir,
        coverUrl: '',
        heroUrl: '',
        source: 'pc',
        playtimeHours: 0,
        pinned: false,
        addedAt: Date.now(),
      });
    }
  }

  return detected;
}

function scanXboxGames(drives, claimedExes, claimedDirs) {
  const detected = [];
  for (const driveRoot of drives) {
    const xboxRoot = path.join(driveRoot, 'XboxGames');
    if (!fs.existsSync(xboxRoot)) continue;

    let folders = [];
    try {
      folders = fs.readdirSync(xboxRoot, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of folders) {
      if (!entry.isDirectory()) continue;
      const gameDir = path.join(xboxRoot, entry.name);
      const normDir = normalizePathKey(gameDir);
      if (claimedDirs.has(normDir)) continue;

      const contentDir = fs.existsSync(path.join(gameDir, 'Content'))
        ? path.join(gameDir, 'Content')
        : gameDir;

      let resolvedExe = '';
      let configTitle = '';
      const configPath = path.join(contentDir, 'MicrosoftGame.config');
      if (fs.existsSync(configPath)) {
        try {
          const xml = fs.readFileSync(configPath, 'utf8');
          const exeMatch = xml.match(/<Executable[^>]*\bName="([^"]+\.exe)"/i);
          if (exeMatch?.[1]) {
            const cand = path.join(contentDir, exeMatch[1].trim());
            if (fs.existsSync(cand) && !isHelperExeName(cand)) {
              resolvedExe = path.normalize(cand);
            }
          }
          const titleMatch = xml.match(/<ShellVisuals[^>]*\bDefaultDisplayName="([^"]+)"/i);
          if (titleMatch?.[1] && !/^ms-resource:/i.test(titleMatch[1].trim())) {
            configTitle = titleMatch[1].trim();
          }
        } catch {
        }
      }

      if (!resolvedExe) {
        resolvedExe = findMainExecutableInDir(contentDir, configTitle || entry.name, 3);
      }
      if (!resolvedExe) continue;
      const normExe = normalizePathKey(resolvedExe);
      if (claimedExes.has(normExe)) continue;

      claimedExes.add(normExe);
      claimedDirs.add(normDir);
      detected.push({
        id: `pc-${Buffer.from(normExe).toString('base64url').slice(0, 16)}`,
        title: resolveGameTitleFromExePath(resolvedExe, configTitle || entry.name),
        exePath: resolvedExe,
        directory: path.normalize(gameDir),
        coverUrl: '',
        heroUrl: '',
        source: 'pc',
        playtimeHours: 0,
        pinned: false,
        addedAt: Date.now(),
      });
    }
  }
  return detected;
}

function scanStandalonePcGames(drives, claimedExes, claimedDirs) {
  const candidateRoots = [];
  for (const driveRoot of drives) {
    candidateRoots.push(
      path.join(driveRoot, 'Games'),
      path.join(driveRoot, 'PC Games'),
      path.join(driveRoot, 'My Games'),
      path.join(driveRoot, 'GOG Games'),
      path.join(driveRoot, 'EA Games'),
      path.join(driveRoot, 'Riot Games'),
      path.join(driveRoot, 'Program Files', 'EA Games'),
      path.join(driveRoot, 'Program Files (x86)', 'Origin Games'),
      path.join(driveRoot, 'Program Files (x86)', 'GOG Galaxy', 'Games'),
      path.join(driveRoot, 'Program Files (x86)', 'Ubisoft', 'Ubisoft Game Launcher', 'games'),
      path.join(driveRoot, 'Program Files', 'Epic Games'),
    );
  }

  const userProfile = process.env.USERPROFILE || os.homedir();
  if (userProfile) {
    candidateRoots.push(path.join(userProfile, 'Games'));
  }
  const localAppData = process.env.LOCALAPPDATA;
  if (localAppData) {
    candidateRoots.push(path.join(localAppData, 'Programs', 'Games'));
  }

  const visitedRoots = new Set();
  const detected = [];

  for (const rootDir of candidateRoots) {
    const normRoot = normalizePathKey(rootDir);
    if (!normRoot || visitedRoots.has(normRoot) || !fs.existsSync(rootDir)) continue;
    visitedRoots.add(normRoot);

    let entries = [];
    try {
      entries = fs.readdirSync(rootDir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      const fullEntryPath = path.join(rootDir, entry.name);
      if (entry.isDirectory()) {
        const lowerName = entry.name.toLowerCase();
        if (STORE_CLIENT_FOLDERS.has(lowerName) || IGNORED_SUBDIRS.has(lowerName)) continue;

        const normDir = normalizePathKey(fullEntryPath);
        if (claimedDirs.has(normDir)) continue;

        const resolvedExe = findMainExecutableInDir(fullEntryPath, entry.name, 3);
        if (!resolvedExe) continue;

        const normExe = normalizePathKey(resolvedExe);
        if (claimedExes.has(normExe)) continue;

        claimedExes.add(normExe);
        claimedDirs.add(normDir);
        detected.push({
          id: `pc-${Buffer.from(normExe).toString('base64url').slice(0, 16)}`,
          title: resolveGameTitleFromExePath(resolvedExe, entry.name),
          exePath: resolvedExe,
          directory: path.normalize(fullEntryPath),
          coverUrl: '',
          heroUrl: '',
          source: 'pc',
          playtimeHours: 0,
          pinned: false,
          addedAt: Date.now(),
        });
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.exe')) {
        if (isHelperExeName(entry.name)) continue;
        const normExe = normalizePathKey(fullEntryPath);
        if (claimedExes.has(normExe)) continue;

        claimedExes.add(normExe);
        detected.push({
          id: `pc-${Buffer.from(normExe).toString('base64url').slice(0, 16)}`,
          title: resolveGameTitleFromExePath(fullEntryPath),
          exePath: path.normalize(fullEntryPath),
          directory: path.normalize(rootDir),
          coverUrl: '',
          heroUrl: '',
          source: 'pc',
          playtimeHours: 0,
          pinned: false,
          addedAt: Date.now(),
        });
      }
    }
  }

  return detected;
}

function detectSourceFromExePath(exePath) {
  const normalized = path.normalize(String(exePath || '')).toLowerCase();
  if (
    normalized.includes(`${path.sep}steamapps${path.sep}common${path.sep}`.toLowerCase()) ||
    normalized.includes('steamapps/common/')
  ) {
    return 'steam';
  }
  if (
    normalized.includes(`${path.sep}epic games${path.sep}`.toLowerCase()) ||
    normalized.includes('epicgames')
  ) {
    return 'epic';
  }
  return 'pc';
}

async function scanInstalledGames() {
  const [steamGames, epicGames, gogGames, ubisoftGames] = await Promise.all([
    scanSteamGames(),
    Promise.resolve(scanEpicGames()),
    scanGogGames(),
    scanUbisoftGames(),
  ]);

  const claimedExes = new Set();
  const claimedDirs = new Set();

  const registerClaimed = (list) => {
    for (const g of list) {
      if (g.exePath) claimedExes.add(normalizePathKey(g.exePath));
      if (g.directory) claimedDirs.add(normalizePathKey(g.directory));
    }
  };

  registerClaimed(steamGames);
  registerClaimed(epicGames);
  registerClaimed(gogGames);
  registerClaimed(ubisoftGames);

  const drives = getAvailableWindowsDrives();
  const xboxGames = scanXboxGames(drives, claimedExes, claimedDirs);
  const standaloneGames = scanStandalonePcGames(drives, claimedExes, claimedDirs);

  return [
    ...steamGames,
    ...epicGames,
    ...gogGames,
    ...ubisoftGames,
    ...xboxGames,
    ...standaloneGames,
  ];
}

module.exports = {
  scanInstalledGames,
  detectSourceFromExePath,
  resolveSteamRoot,
  queryWindowsRegistryDword,
  findMainExecutableInDir,
  resolveGameTitleFromExePath,
  isHelperExeName,
  parseGogRegistryOutput,
  parseUbisoftRegistryOutput,
};
