'use strict';

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const IGNORED_STEAM_APPIDS = new Set([
  '228980', // Steamworks Common Redistributables
  '1070560', // Steam Linux Runtime
  '1391110', // Steam Linux Runtime - Soldier
  '1493710', // Proton Experimental
  '1628350', // Steam Linux Runtime - Sniper
  '1826330',
  '2805730',
]);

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

async function resolveSteamRoot() {
  const candidates = [];

  const hkcuPath = await queryWindowsRegistryValue(
    'HKCU\\Software\\Valve\\Steam',
    'SteamPath',
  );
  if (hkcuPath) candidates.push(path.normalize(hkcuPath));

  const hklmPath = await queryWindowsRegistryValue(
    'HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam',
    'InstallPath',
  );
  if (hklmPath) candidates.push(path.normalize(hklmPath));

  candidates.push('C:\\Program Files (x86)\\Steam');
  candidates.push('C:\\Program Files\\Steam');

  for (const dir of candidates) {
    if (dir && fs.existsSync(path.join(dir, 'steamapps'))) {
      return dir;
    }
  }
  return null;
}

function parseVdfLibraryPaths(vdfText, defaultRoot) {
  const libraries = new Set([path.normalize(defaultRoot)]);
  // Modern libraryfolders.vdf: "path" "D:\\SteamLibrary"
  const pathRegex = /"path"\s+"([^"]+)"/gi;
  let match;
  while ((match = pathRegex.exec(vdfText)) !== null) {
    const clean = match[1].replace(/\\\\/g, '\\').trim();
    if (clean) libraries.add(path.normalize(clean));
  }
  // Legacy libraryfolders.vdf: "1" "D:\\SteamLibrary"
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
  if (!steamRoot) return [];

  const vdfPath = path.join(steamRoot, 'steamapps', 'libraryfolders.vdf');
  let libraryRoots = [steamRoot];
  if (fs.existsSync(vdfPath)) {
    try {
      const rawVdf = fs.readFileSync(vdfPath, 'utf8');
      libraryRoots = parseVdfLibraryPaths(rawVdf, steamRoot);
    } catch {
      libraryRoots = [steamRoot];
    }
  }

  const seenAppIds = new Set();
  const detected = [];

  for (const libRoot of libraryRoots) {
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

        detected.push({
          id: `steam-${parsed.appId}`,
          title: parsed.name || `Steam App ${parsed.appId}`,
          exePath: '',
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
        // Skip unreadable manifest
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
  const manifestDir = getEpicManifestDir();
  if (!manifestDir) return [];

  let files = [];
  try {
    files = fs.readdirSync(manifestDir);
  } catch {
    return [];
  }

  const seenApps = new Set();
  const detected = [];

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
      const fullExe =
        installLocation && launchExecutable
          ? path.join(installLocation, launchExecutable)
          : '';

      detected.push({
        id: `epic-${appName}`,
        title: displayName,
        exePath: fullExe && fs.existsSync(fullExe) ? fullExe : '',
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
      // Skip malformed .item manifest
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
  const [steamGames, epicGames] = await Promise.all([
    scanSteamGames(),
    Promise.resolve(scanEpicGames()),
  ]);
  return [...steamGames, ...epicGames];
}

module.exports = {
  scanInstalledGames,
  detectSourceFromExePath,
  resolveSteamRoot,
  queryWindowsRegistryDword,
};
