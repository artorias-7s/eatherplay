'use strict';

const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');

let electronModule = null;
try {
  electronModule = require('electron');
} catch {
  electronModule = null;
}

const ALLOWED_EMULATOR_HOSTS = new Set([
  'api.github.com',
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com',
  'codeload.github.com',
]);

const EMULATOR_DEFINITIONS = {
  rpcs3: {
    id: 'rpcs3',
    name: 'RPCS3',
    consoleName: 'PlayStation 3 (PS3)',
    source: 'ps3',
    githubApiUrl: 'https://api.github.com/repos/RPCS3/rpcs3-binaries-win/releases/latest',
    releasesPageUrl: 'https://github.com/RPCS3/rpcs3-binaries-win/releases',
    quickstartUrl: 'https://rpcs3.net/quickstart',
    exeCandidates: ['rpcs3.exe'],
    customExePattern: /^rpcs3.*\.exe$/i,
    legalNotice:
      'Requires your own legally dumped PS3 game backups and official Sony PS3 firmware (PS3UPDAT.PUP). No games or firmware are bundled or downloaded.',
    setupHint:
      'Open RPCS3 -> File -> Install Firmware to install your official PS3UPDAT.PUP file before launching PS3 games.',
  },
  pcsx2: {
    id: 'pcsx2',
    name: 'PCSX2',
    consoleName: 'PlayStation 2 (PS2)',
    source: 'ps2',
    githubApiUrl: 'https://api.github.com/repos/PCSX2/pcsx2/releases?per_page=15',
    releasesPageUrl: 'https://github.com/PCSX2/pcsx2/releases',
    quickstartUrl: 'https://pcsx2.net/docs/setup/wizard/',
    exeCandidates: [
      'pcsx2-qt.exe',
      'pcsx2-qtx64-avx2.exe',
      'pcsx2-qtx64.exe',
      'pcsx2x64.exe',
      'pcsx2.exe',
    ],
    customExePattern: /^pcsx2.*\.exe$/i,
    legalNotice:
      'Requires your own legally dumped PS2 BIOS and disc backups from hardware you own. No BIOS images or ROMs/ISOs are included or downloaded.',
    setupHint:
      'Place your own dumped PS2 BIOS file in the PCSX2 bios folder or select it in Open PCSX2 -> Settings -> BIOS.',
  },
};

const activeJobs = new Map();

function normalizeRequestError(err) {
  const msg = String(err?.message || err || 'Network error');
  return msg.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '').trim();
}

function isDisallowedHostname(hostname) {
  const lower = String(hostname || '').trim().toLowerCase();
  if (!lower || lower === 'localhost' || lower.endsWith('.local')) return true;
  if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(lower)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(lower)) return true;
  if (lower === '::1' || lower === '[::1]' || lower.startsWith('fc') || lower.startsWith('fd')) {
    return true;
  }
  return false;
}

function isAllowedEmulatorDownloadUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  const host = parsed.hostname.toLowerCase();
  if (isDisallowedHostname(host)) return false;
  if (ALLOWED_EMULATOR_HOSTS.has(host)) return true;
  if (host.endsWith('.githubusercontent.com')) return true;
  return false;
}

function isPathInsideDir(targetPath, baseDir) {
  const resolvedTarget = path.resolve(String(targetPath || ''));
  const resolvedBase = path.resolve(String(baseDir || ''));
  const baseWithSep = resolvedBase.endsWith(path.sep) ? resolvedBase : resolvedBase + path.sep;
  if (process.platform === 'win32') {
    return (
      resolvedTarget.toLowerCase() === resolvedBase.toLowerCase() ||
      resolvedTarget.toLowerCase().startsWith(baseWithSep.toLowerCase())
    );
  }
  return resolvedTarget === resolvedBase || resolvedTarget.startsWith(baseWithSep);
}

function isSafeArchiveEntryPath(entryPath) {
  const raw = String(entryPath || '');
  if (!raw || raw.includes('\0')) return false;
  const normalizedSlashes = raw.replace(/\\/g, '/');
  if (normalizedSlashes.startsWith('/')) return false;
  if (/^[a-zA-Z]:/.test(normalizedSlashes)) return false;
  if (normalizedSlashes.startsWith('//')) return false;
  const segments = normalizedSlashes.split('/');
  for (const seg of segments) {
    if (seg === '..') return false;
  }
  return true;
}

function getEmulatorsRootDir() {
  const app = electronModule?.app;
  const userData = app ? app.getPath('userData') : path.join(process.cwd(), '.userData');
  const dir = path.join(userData, 'emulators');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function resolveManagedEmulatorDir(emulatorId) {
  if (!Object.prototype.hasOwnProperty.call(EMULATOR_DEFINITIONS, emulatorId)) {
    throw new Error(`Unsupported emulator: ${emulatorId}`);
  }
  const root = getEmulatorsRootDir();
  const dir = path.join(root, emulatorId);
  if (!isPathInsideDir(dir, root)) {
    throw new Error('Resolved emulator path escapes managed root.');
  }
  return dir;
}

function readManifest(installDir) {
  try {
    const p = path.join(installDir, '.aether-emulator.json');
    if (!fs.existsSync(p)) return {};
    return JSON.parse(fs.readFileSync(p, 'utf8')) || {};
  } catch {
    return {};
  }
}

function writeManifest(installDir, manifest) {
  fs.mkdirSync(installDir, { recursive: true });
  const p = path.join(installDir, '.aether-emulator.json');
  const tmp = `${p}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2), 'utf8');
  fs.renameSync(tmp, p);
}

function findExecutableInDir(dirPath, emulatorId, maxDepth = 3) {
  const def = EMULATOR_DEFINITIONS[emulatorId];
  if (!def || !dirPath || !fs.existsSync(dirPath)) return '';

  for (const candidate of def.exeCandidates) {
    const direct = path.join(dirPath, candidate);
    if (fs.existsSync(direct) && fs.statSync(direct).isFile()) {
      return direct;
    }
  }

  const queue = [{ dir: dirPath, depth: 0 }];
  while (queue.length > 0) {
    const current = queue.shift();
    let entries = [];
    try {
      entries = fs.readdirSync(current.dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const candidate of def.exeCandidates) {
      const match = entries.find(
        (e) => e.isFile() && e.name.toLowerCase() === candidate.toLowerCase(),
      );
      if (match) {
        return path.join(current.dir, match.name);
      }
    }

    const fuzzyExe = entries.find(
      (e) =>
        e.isFile() &&
        def.customExePattern.test(e.name) &&
        !/unins|crash|updater|qtwebengine/i.test(e.name),
    );
    if (fuzzyExe) {
      return path.join(current.dir, fuzzyExe.name);
    }

    if (current.depth < maxDepth) {
      for (const entry of entries) {
        if (entry.isDirectory() && !entry.name.startsWith('.')) {
          queue.push({ dir: path.join(current.dir, entry.name), depth: current.depth + 1 });
        }
      }
    }
  }

  return '';
}

function getEmulatorInstallInfo(emulatorId) {
  const def = EMULATOR_DEFINITIONS[emulatorId];
  if (!def) return null;

  const managedDir = resolveManagedEmulatorDir(emulatorId);
  const manifest = readManifest(managedDir);
  const customExe =
    manifest.customExePath &&
    typeof manifest.customExePath === 'string' &&
    fs.existsSync(manifest.customExePath)
      ? manifest.customExePath
      : '';
  const managedExe = findExecutableInDir(managedDir, emulatorId, 3);
  const exePath = customExe || managedExe || '';
  const installed = Boolean(exePath && fs.existsSync(exePath));
  const effectiveInstallDir = exePath ? path.dirname(exePath) : managedDir;
  const biosDir =
    emulatorId === 'pcsx2'
      ? path.join(effectiveInstallDir, 'bios')
      : path.join(effectiveInstallDir, 'dev_flash');

  const job = activeJobs.get(emulatorId) || null;

  return {
    id: def.id,
    name: def.name,
    consoleName: def.consoleName,
    source: def.source,
    installed,
    exePath,
    installDir: effectiveInstallDir,
    biosDir,
    version: manifest.version || (installed ? 'Installed' : ''),
    customPath: Boolean(customExe && customExe === exePath),
    updatedAt: manifest.updatedAt || null,
    downloading: Boolean(job),
    progress: job?.lastProgress || null,
    legalNotice: def.legalNotice,
    setupHint: def.setupHint,
    quickstartUrl: def.quickstartUrl,
    releasesPageUrl: def.releasesPageUrl,
  };
}

function getAllEmulatorStatuses() {
  return {
    rpcs3: getEmulatorInstallInfo('rpcs3'),
    pcsx2: getEmulatorInstallInfo('pcsx2'),
  };
}

function selectEmulatorArchiveAsset(emulatorId, releaseOrList) {
  const releases = Array.isArray(releaseOrList)
    ? releaseOrList
    : releaseOrList
      ? [releaseOrList]
      : [];

  const sortedReleases = [...releases].filter((r) => r && !r.draft && Array.isArray(r.assets));
  if (sortedReleases.length === 0) return null;

  for (const rel of sortedReleases) {
    const assets = rel.assets.filter(
      (a) =>
        a &&
        typeof a.name === 'string' &&
        typeof a.browser_download_url === 'string' &&
        isAllowedEmulatorDownloadUrl(a.browser_download_url),
    );

    if (emulatorId === 'rpcs3') {
      const preferred =
        assets.find(
          (a) =>
            /win64|windows/i.test(a.name) &&
            /\.(7z|zip)$/i.test(a.name) &&
            !/symbols|pdb|sha256/i.test(a.name),
        ) ||
        assets.find(
          (a) => /\.(7z|zip)$/i.test(a.name) && !/symbols|pdb|linux|macos|appimage/i.test(a.name),
        );
      if (preferred) {
        return {
          release: rel,
          asset: preferred,
          version: String(rel.tag_name || rel.name || 'latest').trim(),
        };
      }
    }

    if (emulatorId === 'pcsx2') {
      const preferred =
        assets.find(
          (a) =>
            /windows/i.test(a.name) &&
            /x64/i.test(a.name) &&
            /qt/i.test(a.name) &&
            /\.(7z|zip)$/i.test(a.name) &&
            !/symbols|pdb|installer/i.test(a.name),
        ) ||
        assets.find(
          (a) =>
            /win(dows)?[-_.]?(x64|64)/i.test(a.name) &&
            /\.(7z|zip)$/i.test(a.name) &&
            !/symbols|pdb|installer|arm64/i.test(a.name),
        );
      if (preferred) {
        return {
          release: rel,
          asset: preferred,
          version: String(rel.tag_name || rel.name || 'latest').trim(),
        };
      }
    }
  }

  return null;
}

function ensureExecutableIfPosix(binPath) {
  if (!binPath || !fs.existsSync(binPath)) return '';
  if (process.platform !== 'win32') {
    try {
      fs.accessSync(binPath, fs.constants.X_OK);
    } catch {
      try {
        fs.chmodSync(binPath, 0o755);
      } catch {
      }
    }
    try {
      fs.accessSync(binPath, fs.constants.X_OK);
    } catch {
      return '';
    }
  }
  return binPath;
}

function resolve7zExecutable() {
  try {
    const sevenZipBin = require('7zip-bin');
    if (sevenZipBin?.path7za) {
      const rawPath = String(sevenZipBin.path7za);
      const unpacked = rawPath.includes('app.asar')
        ? rawPath.replace('app.asar', 'app.asar.unpacked')
        : rawPath;
      const validUnpacked = ensureExecutableIfPosix(unpacked);
      if (validUnpacked) return validUnpacked;
      const validRaw = ensureExecutableIfPosix(rawPath);
      if (validRaw) return validRaw;
    }
  } catch {
  }

  const archDir = process.arch === 'ia32' ? 'ia32' : process.arch === 'arm64' ? 'arm64' : 'x64';
  const binName = process.platform === 'win32' ? '7za.exe' : '7za';
  const platDir = process.platform === 'win32' ? 'win' : process.platform === 'darwin' ? 'mac' : 'linux';

  const packagedCandidates = [
    process.resourcesPath
      ? path.join(process.resourcesPath, 'app.asar.unpacked', 'node_modules', '7zip-bin', platDir, archDir, binName)
      : '',
    process.resourcesPath
      ? path.join(process.resourcesPath, 'node_modules', '7zip-bin', platDir, archDir, binName)
      : '',
    path.join(__dirname, '..', 'node_modules', '7zip-bin', platDir, archDir, binName),
    'C:\\Program Files\\7-Zip\\7z.exe',
    'C:\\Program Files (x86)\\7-Zip\\7z.exe',
    '/usr/bin/7z',
    '/usr/bin/7za',
    '/usr/local/bin/7z',
    '/usr/local/bin/7za',
  ].filter(Boolean);

  for (const p of packagedCandidates) {
    const valid = ensureExecutableIfPosix(p);
    if (valid) return valid;
  }
  return '';
}

function execFileAsync(bin, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { windowsHide: true, shell: false, ...opts }, (err, stdout, stderr) => {
      if (err) {
        const msg = stderr ? `${err.message}: ${stderr.trim()}` : err.message;
        reject(new Error(msg));
        return;
      }
      resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

async function verifyAndExtractArchive(archivePath, destDir) {
  const ext = path.extname(archivePath).toLowerCase();
  const sevenZip = resolve7zExecutable();

  if (sevenZip) {
    const { stdout } = await execFileAsync(sevenZip, ['l', '-slt', archivePath], {
      maxBuffer: 24 * 1024 * 1024,
      timeout: 60000,
    });

    const lines = stdout.split(/\r?\n/);
    let inEntriesSection = false;
    for (const line of lines) {
      const trimmed = line.trim();
      if (!inEntriesSection) {
        if (trimmed === '----------') {
          inEntriesSection = true;
        }
        continue;
      }
      if (line.startsWith('Path = ')) {
        const entryPath = line.slice('Path = '.length).trim();
        if (entryPath && entryPath !== archivePath && !isSafeArchiveEntryPath(entryPath)) {
          throw new Error(`Blocked unsafe archive entry path: ${entryPath}`);
        }
      } else if (line.startsWith('Symbolic Link = ') && line.slice('Symbolic Link = '.length).trim()) {
        throw new Error('Blocked archive containing symbolic links.');
      } else if (line.startsWith('Attributes = ')) {
        const attrs = line.slice('Attributes = '.length).trim();
        if (/\bL\b|symlink/i.test(attrs)) {
          throw new Error('Blocked archive containing symlink attributes.');
        }
      }
    }

    await execFileAsync(sevenZip, ['x', archivePath, `-o${destDir}`, '-y'], {
      maxBuffer: 16 * 1024 * 1024,
      timeout: 180000,
    });
    return;
  }

  if (ext === '.zip' && process.platform === 'win32') {
    await execFileAsync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        `Expand-Archive -LiteralPath '${archivePath.replace(/'/g, "''")}' -DestinationPath '${destDir.replace(/'/g, "''")}' -Force`,
      ],
      { timeout: 180000 },
    );
    return;
  }

  throw new Error(
    'Archive extractor (7za) is not available on this system. Install 7-Zip or rebuild with 7zip-bin unpacked.',
  );
}

function unwrapSingleRootDir(stagingDir) {
  const entries = fs.readdirSync(stagingDir, { withFileTypes: true }).filter((e) => e.name !== '.DS_Store');
  if (entries.length === 1 && entries[0].isDirectory()) {
    return path.join(stagingDir, entries[0].name);
  }
  return stagingDir;
}

function copyTreeSafe(srcDir, targetDir, rootLimit) {
  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  fs.mkdirSync(targetDir, { recursive: true });
  for (const entry of entries) {
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(targetDir, entry.name);
    if (!isPathInsideDir(dstPath, rootLimit)) {
      throw new Error(`Refusing write outside emulator directory: ${dstPath}`);
    }
    if (entry.isSymbolicLink()) {
      continue;
    }
    if (entry.isDirectory()) {
      copyTreeSafe(srcPath, dstPath, rootLimit);
    } else if (entry.isFile()) {
      if (fs.existsSync(dstPath)) {
        try {
          fs.chmodSync(dstPath, 0o666);
        } catch {
        }
      }
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

function openAllowedHttpsStream(url, headers, signal, redirectDepth = 0, maxRedirects = 8) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Download cancelled by user.'));
      return;
    }
    if (!isAllowedEmulatorDownloadUrl(url)) {
      reject(new Error(`Blocked non-allowlisted download host: ${url}`));
      return;
    }

    let req = null;
    let settled = false;
    const finishErr = (err) => {
      if (settled) return;
      settled = true;
      if (signal && onAbort) {
        signal.removeEventListener('abort', onAbort);
      }
      reject(err);
    };

    const onAbort = () => {
      try {
        req?.destroy();
      } catch {
      }
      finishErr(new Error('Download cancelled by user.'));
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    try {
      req = https.request(
        url,
        {
          method: 'GET',
          headers,
          timeout: 30000,
        },
        (res) => {
          const status = Number(res.statusCode || 0);
          if (status >= 300 && status < 400) {
            const location = res.headers.location;
            res.resume();
            if (!location) {
              finishErr(new Error(`HTTP ${status} redirect missing Location header.`));
              return;
            }
            if (redirectDepth >= maxRedirects) {
              finishErr(new Error('Too many redirects while downloading official emulator build.'));
              return;
            }
            let nextUrl;
            try {
              nextUrl = new URL(location, url).toString();
            } catch {
              finishErr(new Error(`Invalid redirect URL received: ${location}`));
              return;
            }
            if (signal && onAbort) {
              signal.removeEventListener('abort', onAbort);
            }
            settled = true;
            openAllowedHttpsStream(nextUrl, headers, signal, redirectDepth + 1, maxRedirects)
              .then(resolve, reject);
            return;
          }

          if (settled) {
            res.resume();
            return;
          }
          settled = true;
          if (signal && onAbort) {
            signal.removeEventListener('abort', onAbort);
          }
          resolve({ res, finalUrl: url });
        },
      );

      req.on('timeout', () => {
        try {
          req.destroy();
        } catch {
        }
        finishErr(new Error('Connection timed out while contacting official GitHub release server.'));
      });

      req.on('error', (err) => {
        finishErr(new Error(normalizeRequestError(err)));
      });

      req.end();
    } catch (err) {
      finishErr(new Error(normalizeRequestError(err)));
    }
  });
}

async function fetchAllowedText(url, headers, signal) {
  const { res, finalUrl } = await openAllowedHttpsStream(url, headers, signal);
  const status = Number(res.statusCode || 0);
  const chunks = [];
  await new Promise((resolve, reject) => {
    const onAbort = () => {
      try {
        res.destroy();
      } catch {
      }
      reject(new Error('Download cancelled by user.'));
    };
    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }
    res.on('data', (chunk) => chunks.push(chunk));
    res.on('error', reject);
    res.on('end', () => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    });
  });
  return {
    status,
    ok: status >= 200 && status < 300,
    finalUrl,
    text: Buffer.concat(chunks).toString('utf8'),
  };
}

async function fetchGithubReleasesWebFallback(emulatorId, signal) {
  const def = EMULATOR_DEFINITIONS[emulatorId];
  const baseRepoUrl =
    emulatorId === 'rpcs3'
      ? 'https://github.com/RPCS3/rpcs3-binaries-win'
      : 'https://github.com/PCSX2/pcsx2';

  const latestRes = await fetchAllowedText(
    `${baseRepoUrl}/releases/latest`,
    {
      'User-Agent': 'AetherPlay-Launcher',
      Accept: 'text/html,application/xhtml+xml',
    },
    signal,
  );

  const tagMatch =
    latestRes.finalUrl.match(/\/releases\/tag\/([^/?#]+)/i) ||
    latestRes.text.match(/\/releases\/tag\/([^"'<>?\s#]+)/i);

  const tags = [];
  if (tagMatch?.[1]) {
    tags.push(decodeURIComponent(tagMatch[1]));
  } else {
    const listRes = await fetchAllowedText(
      def.releasesPageUrl,
      {
        'User-Agent': 'AetherPlay-Launcher',
        Accept: 'text/html,application/xhtml+xml',
      },
      signal,
    );
    const reTag = /\/releases\/tag\/([^"'<>?\s#]+)/gi;
    let m;
    while ((m = reTag.exec(listRes.text)) !== null && tags.length < 8) {
      const decoded = decodeURIComponent(m[1]);
      if (!tags.includes(decoded)) tags.push(decoded);
    }
  }

  const syntheticReleases = [];
  for (const tag of tags) {
    const expandedUrl = `${baseRepoUrl}/releases/expanded_assets/${encodeURIComponent(tag)}`;
    const assetsRes = await fetchAllowedText(
      expandedUrl,
      {
        'User-Agent': 'AetherPlay-Launcher',
        Accept: 'text/html,application/xhtml+xml',
      },
      signal,
    );
    if (!assetsRes.ok) continue;

    const assets = [];
    const seen = new Set();
    const linkRe = /href="([^"]*\/releases\/download\/[^"]+)"/gi;
    let match;
    while ((match = linkRe.exec(assetsRes.text)) !== null) {
      const fullUrl = new URL(match[1], 'https://github.com').toString();
      if (seen.has(fullUrl) || !isAllowedEmulatorDownloadUrl(fullUrl)) continue;
      seen.add(fullUrl);
      const name = decodeURIComponent(path.basename(new URL(fullUrl).pathname));
      assets.push({
        name,
        browser_download_url: fullUrl,
        size: 0,
      });
    }
    if (assets.length > 0) {
      syntheticReleases.push({
        tag_name: tag,
        name: tag,
        draft: false,
        assets,
      });
    }
  }

  return syntheticReleases;
}

async function downloadFileWithProgress(url, destFile, signal, onProgress) {
  const { res } = await openAllowedHttpsStream(
    url,
    {
      'User-Agent': 'AetherPlay-Launcher',
      Accept: 'application/octet-stream, */*',
    },
    signal,
  );

  const status = Number(res.statusCode || 0);
  if (status < 200 || status >= 300) {
    res.resume();
    throw new Error(`Download failed with HTTP ${status}`);
  }

  const totalBytes = Number(res.headers['content-length'] || 0);
  let receivedBytes = 0;
  let lastEmitAt = 0;
  const out = fs.createWriteStream(destFile);

  await new Promise((resolve, reject) => {
    let settled = false;
    const cleanupErr = (err) => {
      if (settled) return;
      settled = true;
      if (signal && onAbort) {
        signal.removeEventListener('abort', onAbort);
      }
      try {
        res.destroy();
      } catch {
      }
      try {
        out.destroy();
      } catch {
      }
      reject(err);
    };

    const onAbort = () => {
      cleanupErr(new Error('Download cancelled by user.'));
    };

    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    res.on('data', (chunk) => {
      receivedBytes += chunk.length;
      const now = Date.now();
      if (now - lastEmitAt >= 120) {
        lastEmitAt = now;
        onProgress(receivedBytes, totalBytes);
      }
    });

    res.on('error', cleanupErr);
    out.on('error', cleanupErr);
    out.on('finish', () => {
      if (settled) return;
      settled = true;
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
      onProgress(receivedBytes, totalBytes || receivedBytes);
      resolve();
    });

    res.pipe(out);
  });
}

async function installOrUpdateEmulator(emulatorId, broadcast) {
  const def = EMULATOR_DEFINITIONS[emulatorId];
  if (!def) {
    throw new Error(`Unsupported emulator: ${emulatorId}`);
  }

  const existingJob = activeJobs.get(emulatorId);
  if (existingJob) {
    return existingJob.promise;
  }

  const controller = new AbortController();
  const emitProgress = (payload) => {
    const progress = {
      id: emulatorId,
      stage: payload.stage || 'checking',
      percent: Math.max(0, Math.min(100, Math.round(payload.percent || 0))),
      receivedBytes: payload.receivedBytes || 0,
      totalBytes: payload.totalBytes || 0,
      version: payload.version || '',
      message: payload.message || '',
    };
    const job = activeJobs.get(emulatorId);
    if (job) job.lastProgress = progress;
    if (typeof broadcast === 'function') {
      broadcast('emulator:progress', progress);
    }
  };

  const runTask = (async () => {
    const rootDir = getEmulatorsRootDir();
    const installDir = resolveManagedEmulatorDir(emulatorId);
    const stagingDir = path.join(
      rootDir,
      `.staging-${emulatorId}-${crypto.randomBytes(4).toString('hex')}`,
    );
    const archiveTmpDir = path.join(
      rootDir,
      `.download-${emulatorId}-${crypto.randomBytes(4).toString('hex')}`,
    );

    try {
      emitProgress({
        stage: 'checking',
        percent: 4,
        message: `Checking official ${def.name} release on GitHub...`,
      });

      let releaseData = null;
      let apiFailureMsg = '';
      try {
        const metaRes = await fetchAllowedText(
          def.githubApiUrl,
          {
            'User-Agent': 'AetherPlay-Launcher',
            Accept: 'application/vnd.github+json',
          },
          controller.signal,
        );

        if (metaRes.ok) {
          releaseData = JSON.parse(metaRes.text);
        } else {
          apiFailureMsg = `GitHub API HTTP ${metaRes.status} when checking ${def.name} release.`;
        }
      } catch (apiErr) {
        if (controller.signal.aborted || /cancelled/i.test(apiErr?.message || '')) {
          throw apiErr;
        }
        apiFailureMsg = normalizeRequestError(apiErr);
      }

      if (!releaseData) {
        releaseData = await fetchGithubReleasesWebFallback(emulatorId, controller.signal);
        if (!Array.isArray(releaseData) || releaseData.length === 0) {
          throw new Error(apiFailureMsg || `Unable to fetch official ${def.name} release from GitHub.`);
        }
      }

      let selected = selectEmulatorArchiveAsset(emulatorId, releaseData);
      if (!selected?.asset?.browser_download_url) {
        const fallbackReleases = await fetchGithubReleasesWebFallback(emulatorId, controller.signal);
        selected = selectEmulatorArchiveAsset(emulatorId, fallbackReleases);
      }
      if (!selected?.asset?.browser_download_url) {
        throw new Error(`No Windows x64 archive found in official ${def.name} releases.`);
      }

      const downloadUrl = selected.asset.browser_download_url;
      if (!isAllowedEmulatorDownloadUrl(downloadUrl)) {
        throw new Error('Official release URL failed domain allowlist check.');
      }

      const safeFilename = path.basename(selected.asset.name).replace(/[^a-zA-Z0-9._-]/g, '_');
      fs.mkdirSync(archiveTmpDir, { recursive: true });
      fs.mkdirSync(stagingDir, { recursive: true });
      const archivePath = path.join(archiveTmpDir, safeFilename);

      emitProgress({
        stage: 'downloading',
        percent: 8,
        version: selected.version,
        totalBytes: selected.asset.size || 0,
        message: `Downloading ${def.name} ${selected.version}...`,
      });

      await downloadFileWithProgress(downloadUrl, archivePath, controller.signal, (recv, tot) => {
        const effectiveTotal = tot || selected.asset.size || 0;
        const pct = effectiveTotal > 0 ? 8 + (recv / effectiveTotal) * 68 : 40;
        emitProgress({
          stage: 'downloading',
          percent: pct,
          receivedBytes: recv,
          totalBytes: effectiveTotal,
          version: selected.version,
          message: `Downloading ${def.name} ${selected.version}...`,
        });
      });

      if (controller.signal.aborted) {
        throw new Error('Download cancelled by user.');
      }

      emitProgress({
        stage: 'extracting',
        percent: 82,
        version: selected.version,
        message: `Verifying & extracting ${def.name} safely...`,
      });

      await verifyAndExtractArchive(archivePath, stagingDir);

      const contentRoot = unwrapSingleRootDir(stagingDir);
      const foundInStage = findExecutableInDir(contentRoot, emulatorId, 3);
      if (!foundInStage) {
        throw new Error(
          `Extracted ${def.name} archive did not contain an expected ${def.name} executable.`,
        );
      }

      fs.mkdirSync(installDir, { recursive: true });
      copyTreeSafe(contentRoot, installDir, installDir);

      if (emulatorId === 'pcsx2') {
        const portableIni = path.join(installDir, 'portable.ini');
        if (!fs.existsSync(portableIni)) {
          fs.writeFileSync(portableIni, '', 'utf8');
        }
        fs.mkdirSync(path.join(installDir, 'bios'), { recursive: true });
      }

      const finalExePath = findExecutableInDir(installDir, emulatorId, 3);
      const prevManifest = readManifest(installDir);
      writeManifest(installDir, {
        ...prevManifest,
        id: emulatorId,
        version: selected.version,
        assetName: selected.asset.name,
        sourceRepo: def.githubApiUrl,
        customExePath: '',
        updatedAt: new Date().toISOString(),
      });

      emitProgress({
        stage: 'ready',
        percent: 100,
        version: selected.version,
        message: `${def.name} ${selected.version} installed.`,
      });

      return {
        ok: true,
        exePath: finalExePath,
        status: getEmulatorInstallInfo(emulatorId),
      };
    } catch (err) {
      const cancelled = controller.signal.aborted || /cancelled/i.test(err?.message || '');
      emitProgress({
        stage: cancelled ? 'cancelled' : 'error',
        percent: 0,
        message: err?.message || `Failed to install ${def.name}.`,
      });
      throw err;
    } finally {
      try {
        fs.rmSync(archiveTmpDir, { recursive: true, force: true });
      } catch {
      }
      try {
        fs.rmSync(stagingDir, { recursive: true, force: true });
      } catch {
      }
      activeJobs.delete(emulatorId);
      if (typeof broadcast === 'function') {
        broadcast('emulator:statusesChanged', getAllEmulatorStatuses());
      }
    }
  })();

  activeJobs.set(emulatorId, {
    controller,
    promise: runTask,
    lastProgress: {
      id: emulatorId,
      stage: 'checking',
      percent: 2,
      receivedBytes: 0,
      totalBytes: 0,
      version: '',
      message: `Preparing ${def.name} installation...`,
    },
  });

  if (typeof broadcast === 'function') {
    broadcast('emulator:statusesChanged', getAllEmulatorStatuses());
  }

  return runTask;
}

function cancelEmulatorInstall(emulatorId) {
  const job = activeJobs.get(emulatorId);
  if (!job) return false;
  job.controller.abort();
  return true;
}

function setCustomEmulatorExecutable(emulatorId, exePath, broadcast) {
  const def = EMULATOR_DEFINITIONS[emulatorId];
  if (!def) throw new Error(`Unsupported emulator: ${emulatorId}`);
  const resolved = path.resolve(String(exePath || ''));
  if (!resolved || !fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    throw new Error('Selected emulator executable does not exist.');
  }
  const base = path.basename(resolved);
  if (!def.customExePattern.test(base)) {
    throw new Error(`Please select a valid ${def.name} executable (${def.exeCandidates[0]}).`);
  }
  const installDir = resolveManagedEmulatorDir(emulatorId);
  const prev = readManifest(installDir);
  writeManifest(installDir, {
    ...prev,
    id: emulatorId,
    customExePath: resolved,
    version: prev.version || 'Custom Local Build',
    updatedAt: new Date().toISOString(),
  });
  if (typeof broadcast === 'function') {
    broadcast('emulator:statusesChanged', getAllEmulatorStatuses());
  }
  return getEmulatorInstallInfo(emulatorId);
}

function uninstallManagedEmulator(emulatorId, broadcast) {
  const job = activeJobs.get(emulatorId);
  if (job) job.controller.abort();
  const installDir = resolveManagedEmulatorDir(emulatorId);
  if (fs.existsSync(installDir)) {
    fs.rmSync(installDir, { recursive: true, force: true });
  }
  if (typeof broadcast === 'function') {
    broadcast('emulator:statusesChanged', getAllEmulatorStatuses());
  }
  return getEmulatorInstallInfo(emulatorId);
}

function parseParamSfoTitle(sfoPath) {
  try {
    if (!sfoPath || !fs.existsSync(sfoPath)) return '';
    const buf = fs.readFileSync(sfoPath);
    if (buf.length < 20) return '';
    if (buf[0] !== 0x00 || buf[1] !== 0x50 || buf[2] !== 0x53 || buf[3] !== 0x46) {
      return '';
    }
    const keyTableStart = buf.readUInt32LE(8);
    const dataTableStart = buf.readUInt32LE(12);
    const entryCount = buf.readUInt32LE(16);

    for (let i = 0; i < entryCount; i += 1) {
      const offset = 20 + i * 16;
      if (offset + 16 > buf.length) break;
      const keyOffset = buf.readUInt16LE(offset);
      const dataLen = buf.readUInt32LE(offset + 4);
      const dataOffset = buf.readUInt32LE(offset + 12);

      const keyPos = keyTableStart + keyOffset;
      const keyEnd = buf.indexOf(0, keyPos);
      if (keyPos >= buf.length || keyEnd < 0) continue;
      const key = buf.toString('utf8', keyPos, keyEnd);
      if (key === 'TITLE') {
        const valStart = dataTableStart + dataOffset;
        const valEnd = Math.min(buf.length, valStart + dataLen);
        const rawVal = buf.toString('utf8', valStart, valEnd).replace(/\0.*$/, '');
        return rawVal.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
      }
    }
  } catch {
  }
  return '';
}

function cleanConsoleGameTitle(rawName) {
  const base = String(rawName || '')
    .replace(/\.(iso|bin|chd|cso|gz|mdf|nrg|pbp)$/i, '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\((?:USA|Europe|Japan|World|En(?:,[A-Za-z]{2})*|Rev\s*\d*|Disc\s*\d*|v?\d+\.\d+)\)/gi, ' ')
    .replace(/\b(?:BLUS|BLES|BCUS|BCES|NPUB|NPEB|SLUS|SLES|SCUS|SCES)[-_]?\d{4,6}\b/gi, ' ')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return base || String(rawName || '').trim();
}

function resolvePs3GameMetadata(selectedPath) {
  const resolved = path.resolve(String(selectedPath || ''));
  if (!fs.existsSync(resolved)) return null;

  const stat = fs.statSync(resolved);
  if (stat.isDirectory()) {
    const directEboot = path.join(resolved, 'PS3_GAME', 'USRDIR', 'EBOOT.BIN');
    const directSfo = path.join(resolved, 'PS3_GAME', 'PARAM.SFO');
    const nestedEboot = path.join(resolved, 'USRDIR', 'EBOOT.BIN');
    const nestedSfo = path.join(resolved, 'PARAM.SFO');

    if (fs.existsSync(directEboot)) {
      const sfoTitle = parseParamSfoTitle(directSfo);
      return {
        romPath: directEboot,
        directory: resolved,
        title: sfoTitle || cleanConsoleGameTitle(path.basename(resolved)),
      };
    }
    if (fs.existsSync(nestedEboot)) {
      const sfoTitle = parseParamSfoTitle(nestedSfo);
      const parentTitle = cleanConsoleGameTitle(path.basename(path.dirname(resolved)));
      return {
        romPath: nestedEboot,
        directory: resolved,
        title: sfoTitle || parentTitle,
      };
    }
    return null;
  }

  const ext = path.extname(resolved).toLowerCase();
  const base = path.basename(resolved);
  if (base.toUpperCase() === 'EBOOT.BIN') {
    const usrdir = path.dirname(resolved);
    const ps3GameDir = path.dirname(usrdir);
    const sfoPath = path.join(ps3GameDir, 'PARAM.SFO');
    const sfoTitle = parseParamSfoTitle(sfoPath);
    const gameRootDir =
      path.basename(ps3GameDir).toUpperCase() === 'PS3_GAME'
        ? path.dirname(ps3GameDir)
        : ps3GameDir;
    return {
      romPath: resolved,
      directory: gameRootDir,
      title: sfoTitle || cleanConsoleGameTitle(path.basename(gameRootDir)),
    };
  }

  if (ext === '.iso') {
    return {
      romPath: resolved,
      directory: path.dirname(resolved),
      title: cleanConsoleGameTitle(base),
    };
  }

  return null;
}

const PS2_EXTENSIONS = new Set(['.iso', '.chd', '.cso', '.bin', '.gz', '.mdf', '.nrg', '.pbp']);

function resolvePs2GameMetadata(selectedPath) {
  const resolved = path.resolve(String(selectedPath || ''));
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) return null;
  const ext = path.extname(resolved).toLowerCase();
  if (!PS2_EXTENSIONS.has(ext)) return null;
  return {
    romPath: resolved,
    directory: path.dirname(resolved),
    title: cleanConsoleGameTitle(path.basename(resolved)),
  };
}

function scanLocalConsoleGamesFolder(emulatorId, folderPath, maxDepth = 3) {
  const root = path.resolve(String(folderPath || ''));
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) return [];

  const seenPaths = new Set();
  const discovered = [];

  function walk(dir, depth) {
    if (depth > maxDepth) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    if (emulatorId === 'rpcs3') {
      const ps3GameMeta = resolvePs3GameMetadata(dir);
      if (ps3GameMeta && !seenPaths.has(ps3GameMeta.romPath.toLowerCase())) {
        seenPaths.add(ps3GameMeta.romPath.toLowerCase());
        discovered.push({
          id: `ps3-${crypto.createHash('sha1').update(ps3GameMeta.romPath.toLowerCase()).digest('hex').slice(0, 10)}`,
          title: ps3GameMeta.title,
          exePath: ps3GameMeta.romPath,
          romPath: ps3GameMeta.romPath,
          directory: ps3GameMeta.directory,
          coverUrl: '',
          heroUrl: '',
          source: 'ps3',
          emulatorId: 'rpcs3',
          playtimeHours: 0,
          pinned: false,
          addedAt: Date.now(),
        });
        return;
      }
    }

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.')) {
          walk(fullPath, depth + 1);
        }
      } else if (entry.isFile()) {
        if (emulatorId === 'rpcs3' && path.extname(entry.name).toLowerCase() === '.iso') {
          const meta = resolvePs3GameMetadata(fullPath);
          if (meta && !seenPaths.has(meta.romPath.toLowerCase())) {
            seenPaths.add(meta.romPath.toLowerCase());
            discovered.push({
              id: `ps3-${crypto.createHash('sha1').update(meta.romPath.toLowerCase()).digest('hex').slice(0, 10)}`,
              title: meta.title,
              exePath: meta.romPath,
              romPath: meta.romPath,
              directory: meta.directory,
              coverUrl: '',
              heroUrl: '',
              source: 'ps3',
              emulatorId: 'rpcs3',
              playtimeHours: 0,
              pinned: false,
              addedAt: Date.now(),
            });
          }
        } else if (emulatorId === 'pcsx2') {
          const ext = path.extname(entry.name).toLowerCase();
          // Skip .bin if a matching .cue exists in the same folder? Prefer direct image formats, allow .bin if no .cue or include .iso/.chd/.cso/.gz
          if (PS2_EXTENSIONS.has(ext)) {
            if (ext === '.bin') {
              const cueSibling = fullPath.replace(/\.bin$/i, '.cue');
              if (fs.existsSync(cueSibling)) {
                // Use .bin or keep .bin
              }
            }
            const meta = resolvePs2GameMetadata(fullPath);
            if (meta && !seenPaths.has(meta.romPath.toLowerCase())) {
              seenPaths.add(meta.romPath.toLowerCase());
              discovered.push({
                id: `ps2-${crypto.createHash('sha1').update(meta.romPath.toLowerCase()).digest('hex').slice(0, 10)}`,
                title: meta.title,
                exePath: meta.romPath,
                romPath: meta.romPath,
                directory: meta.directory,
                coverUrl: '',
                heroUrl: '',
                source: 'ps2',
                emulatorId: 'pcsx2',
                playtimeHours: 0,
                pinned: false,
                addedAt: Date.now(),
              });
            }
          }
        }
      }
    }
  }

  walk(root, 0);
  return discovered;
}

function buildEmulatorLaunchArgs(emulatorId, romPath, displayMode = 'borderless') {
  const fullscreen = displayMode === 'fullscreen' || displayMode === 'borderless';
  if (emulatorId === 'rpcs3') {
    return ['--no-gui', romPath];
  }
  if (emulatorId === 'pcsx2') {
    const args = ['-batch'];
    if (fullscreen) args.push('-fullscreen');
    args.push('-nogui', '--', romPath);
    return args;
  }
  return [romPath];
}

function openStandaloneEmulator(emulatorId) {
  const info = getEmulatorInstallInfo(emulatorId);
  if (!info || !info.installed || !info.exePath) {
    throw new Error(`${EMULATOR_DEFINITIONS[emulatorId]?.name || emulatorId} is not installed yet.`);
  }
  const child = spawn(info.exePath, [], {
    cwd: path.dirname(info.exePath),
    detached: true,
    shell: false,
    stdio: 'ignore',
  });
  child.unref();
  return true;
}

module.exports = {
  EMULATOR_DEFINITIONS,
  ALLOWED_EMULATOR_HOSTS,
  isAllowedEmulatorDownloadUrl,
  isPathInsideDir,
  isSafeArchiveEntryPath,
  selectEmulatorArchiveAsset,
  cleanConsoleGameTitle,
  parseParamSfoTitle,
  resolvePs3GameMetadata,
  resolvePs2GameMetadata,
  scanLocalConsoleGamesFolder,
  buildEmulatorLaunchArgs,
  getEmulatorInstallInfo,
  getAllEmulatorStatuses,
  installOrUpdateEmulator,
  cancelEmulatorInstall,
  setCustomEmulatorExecutable,
  uninstallManagedEmulator,
  openStandaloneEmulator,
  resolve7zExecutable,
};
