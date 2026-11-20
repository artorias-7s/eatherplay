import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

export type GamePlatform = 'steam' | 'epic' | 'emulator';

export interface UnifiedGame {
  /** Deterministic unique ID, e.g. "steam:1245620", "epic:Sugar", "emu:ryujinx:tears" */
  id: string;
  platform: GamePlatform;
  /** Platform-native identifier (Steam AppID, Epic AppName, or ROM filename hash) */
  externalId: string;
  title: string;
  installPath: string;
  /** Relative or absolute executable path when applicable */
  executablePath?: string;
  /** Protocol URI for Steam / Epic (e.g. steam://rungameid/1245620) */
  launchUri?: string;
  /** Emulator-specific launch configuration */
  emulatorId?: string;
  emulatorName?: string;
  emulatorExecutable?: string;
  launchArgs?: string[];
  romPath?: string;
  sizeBytes?: number;
  lastUpdated?: number;
}

export interface EmulatorConfig {
  id: string;
  name: string;
  executablePath: string;
  romFolderPath: string;
  /** Comma-separated or array of extensions, e.g. ['.iso', '.nsp', '.gba'] */
  extensions: string[];
  /** CLI template, e.g. '-f -g "{rom}"' */
  launchArgsTemplate: string;
}

export interface ScannerOptions {
  steamLibraryVdfPath?: string;
  epicManifestsDir?: string;
  emulators?: EmulatorConfig[];
}

const DEFAULT_STEAM_VDF_PATH =
  'C:\\Program Files (x86)\\Steam\\steamapps\\libraryfolders.vdf';
const DEFAULT_EPIC_MANIFESTS_DIR =
  'C:\\ProgramData\\Epic\\EpicGamesLauncher\\Data\\Manifests';

// ---------------------------------------------------------------------------
// Valve KeyValues (VDF / ACF) Tokenizer & Recursive Parser
// ---------------------------------------------------------------------------

type VdfValue = string | VdfNode;
export interface VdfNode {
  [key: string]: VdfValue;
}

function tokenizeVdf(input: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  const len = input.length;

  while (i < len) {
    const ch = input[i];

    // Skip whitespace
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      i++;
      continue;
    }

    // Skip single-line comments
    if (ch === '/' && input[i + 1] === '/') {
      while (i < len && input[i] !== '\n') i++;
      continue;
    }

    // Block braces
    if (ch === '{' || ch === '}') {
      tokens.push(ch);
      i++;
      continue;
    }

    // Quoted string (supports \" and \\ escapes)
    if (ch === '"') {
      i++;
      let value = '';
      while (i < len) {
        const c = input[i];
        if (c === '\\' && i + 1 < len) {
          const next = input[i + 1];
          if (next === '"' || next === '\\') {
            value += next;
            i += 2;
            continue;
          }
          if (next === 'n') {
            value += '\n';
            i += 2;
            continue;
          }
          if (next === 't') {
            value += '\t';
            i += 2;
            continue;
          }
        }
        if (c === '"') {
          i++;
          break;
        }
        value += c;
        i++;
      }
      tokens.push(value);
      continue;
    }

    // Unquoted bareword token
    let bare = '';
    while (
      i < len &&
      input[i] !== ' ' &&
      input[i] !== '\t' &&
      input[i] !== '\r' &&
      input[i] !== '\n' &&
      input[i] !== '{' &&
      input[i] !== '}'
    ) {
      bare += input[i];
      i++;
    }
    if (bare.length > 0) {
      tokens.push(bare);
    }
  }

  return tokens;
}

export function parseVdf(content: string): VdfNode {
  const tokens = tokenizeVdf(content);
  let cursor = 0;

  function parseBlock(): VdfNode {
    const node: VdfNode = {};
    while (cursor < tokens.length) {
      const token = tokens[cursor];
      if (token === '}') {
        cursor++;
        return node;
      }
      const key = token;
      cursor++;
      if (cursor >= tokens.length) break;

      const next = tokens[cursor];
      if (next === '{') {
        cursor++;
        node[key] = parseBlock();
      } else {
        node[key] = next;
        cursor++;
      }
    }
    return node;
  }

  return parseBlock();
}

function getCaseInsensitive(node: VdfNode, key: string): VdfValue | undefined {
  const lower = key.toLowerCase();
  for (const [k, v] of Object.entries(node)) {
    if (k.toLowerCase() === lower) {
      return v;
    }
  }
  return undefined;
}

function asString(value: VdfValue | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function asNode(value: VdfValue | undefined): VdfNode | undefined {
  return typeof value === 'object' && value !== null ? value : undefined;
}

// ---------------------------------------------------------------------------
// Steam Scanner (.vdf & .acf)
// ---------------------------------------------------------------------------

async function extractSteamLibraryPaths(vdfPath: string): Promise<string[]> {
  try {
    const raw = await fs.readFile(vdfPath, 'utf-8');
    const parsed = parseVdf(raw);
    const root = asNode(getCaseInsensitive(parsed, 'libraryfolders')) ?? parsed;

    const libraries = new Set<string>();
    // Always include the parent Steam root derived from libraryfolders.vdf
    libraries.add(path.dirname(path.dirname(vdfPath)));

    for (const [key, val] of Object.entries(root)) {
      if (!/^\d+$/.test(key)) continue;

      if (typeof val === 'string') {
        // Legacy libraryfolders.vdf format: "1" "D:\\SteamLibrary"
        libraries.add(path.normalize(val));
      } else if (typeof val === 'object' && val !== null) {
        // Modern libraryfolders.vdf format: "0" { "path" "D:\\SteamLibrary" ... }
        const libPath = asString(getCaseInsensitive(val, 'path'));
        if (libPath) {
          libraries.add(path.normalize(libPath));
        }
      }
    }

    return Array.from(libraries);
  } catch {
    return [];
  }
}

export async function scanSteamGames(
  vdfPath: string = DEFAULT_STEAM_VDF_PATH,
): Promise<UnifiedGame[]> {
  const libraryPaths = await extractSteamLibraryPaths(vdfPath);
  const games: UnifiedGame[] = [];
  const seenAppIds = new Set<string>();

  for (const libRoot of libraryPaths) {
    const steamappsDir = path.join(libRoot, 'steamapps');
    let entries: string[];
    try {
      entries = await fs.readdir(steamappsDir);
    } catch {
      continue;
    }

    const manifests = entries.filter(
      (name) => name.startsWith('appmanifest_') && name.endsWith('.acf'),
    );

    for (const manifestFile of manifests) {
      const fullPath = path.join(steamappsDir, manifestFile);
      try {
        const raw = await fs.readFile(fullPath, 'utf-8');
        const parsed = parseVdf(raw);
        const appState = asNode(getCaseInsensitive(parsed, 'AppState')) ?? parsed;

        const appId = asString(getCaseInsensitive(appState, 'appid'));
        const name = asString(getCaseInsensitive(appState, 'name'));
        const installDir = asString(getCaseInsensitive(appState, 'installdir'));

        if (!appId || !name || !installDir || seenAppIds.has(appId)) {
          continue;
        }

        // Skip Steamworks Common Redistributables (228980) & Proton runtimes
        if (appId === '228980' || /^Proton\s/i.test(name)) {
          continue;
        }

        seenAppIds.add(appId);

        const sizeStr = asString(getCaseInsensitive(appState, 'SizeOnDisk'));
        const updatedStr = asString(getCaseInsensitive(appState, 'LastUpdated'));

        games.push({
          id: `steam:${appId}`,
          platform: 'steam',
          externalId: appId,
          title: name,
          installPath: path.join(steamappsDir, 'common', installDir),
          launchUri: `steam://rungameid/${appId}`,
          sizeBytes: sizeStr ? Number(sizeStr) || undefined : undefined,
          lastUpdated: updatedStr ? Number(updatedStr) || undefined : undefined,
        });
      } catch {
        // Ignore malformed or locked manifest files
      }
    }
  }

  return games;
}

// ---------------------------------------------------------------------------
// Epic Games Scanner (.item JSON manifests)
// ---------------------------------------------------------------------------

interface EpicItemManifest {
  AppName?: string;
  DisplayName?: string;
  InstallLocation?: string;
  LaunchExecutable?: string;
  InstallSize?: number;
  bIsIncompleteInstall?: boolean;
  AppCategories?: string[];
  CatalogNamespace?: string;
  CatalogItemId?: string;
}

export async function scanEpicGames(
  manifestsDir: string = DEFAULT_EPIC_MANIFESTS_DIR,
): Promise<UnifiedGame[]> {
  let entries: string[];
  try {
    entries = await fs.readdir(manifestsDir);
  } catch {
    return [];
  }

  const itemFiles = entries.filter((name) => name.toLowerCase().endsWith('.item'));
  const games: UnifiedGame[] = [];
  const seenApps = new Set<string>();

  for (const file of itemFiles) {
    try {
      const raw = await fs.readFile(path.join(manifestsDir, file), 'utf-8');
      const manifest = JSON.parse(raw) as EpicItemManifest;

      if (manifest.bIsIncompleteInstall) continue;
      if (!manifest.AppName || !manifest.DisplayName || !manifest.InstallLocation) {
        continue;
      }

      // Skip engine tooling or non-game plugins if flagged solely as engines
      const categories = manifest.AppCategories ?? [];
      if (categories.includes('engines') && !categories.includes('games')) {
        continue;
      }

      if (seenApps.has(manifest.AppName)) continue;
      seenApps.add(manifest.AppName);

      const executablePath = manifest.LaunchExecutable
        ? path.join(manifest.InstallLocation, manifest.LaunchExecutable)
        : undefined;

      games.push({
        id: `epic:${manifest.AppName}`,
        platform: 'epic',
        externalId: manifest.AppName,
        title: manifest.DisplayName,
        installPath: path.normalize(manifest.InstallLocation),
        executablePath,
        launchUri: `com.epicgames.launcher://apps/${encodeURIComponent(
          manifest.AppName,
        )}?action=launch&silent=true`,
        sizeBytes: typeof manifest.InstallSize === 'number' ? manifest.InstallSize : undefined,
      });
    } catch {
      // Ignore unreadable or corrupt .item files
    }
  }

  return games;
}

// ---------------------------------------------------------------------------
// Custom Emulator ROM Scanner
// ---------------------------------------------------------------------------

function cleanRomTitle(filename: string): string {
  const stem = path.basename(filename, path.extname(filename));
  return stem
    .replace(/\s*\([^)]*\)/g, '') // Strip region/revision tags like (USA), (Rev 1)
    .replace(/\s*\[[^\]]*\]/g, '') // Strip dump tags like [!], [v1.2]
    .replace(/[_]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function parseLaunchArgsTemplate(template: string, romPath: string): string[] {
  const args: string[] = [];
  const regex = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(template)) !== null) {
    const rawToken = match[1] ?? match[2] ?? match[3] ?? '';
    args.push(rawToken.replace(/\{rom\}/gi, romPath));
  }

  return args;
}

async function collectRomFiles(
  dir: string,
  allowedExts: Set<string>,
  depth = 0,
): Promise<string[]> {
  if (depth > 3) return [];
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const results: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await collectRomFiles(fullPath, allowedExts, depth + 1)));
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (allowedExts.has(ext)) {
        results.push(fullPath);
      }
    }
  }
  return results;
}

export async function scanEmulatorRoms(
  emulators: EmulatorConfig[],
): Promise<UnifiedGame[]> {
  const games: UnifiedGame[] = [];

  for (const emu of emulators) {
    const allowedExts = new Set(
      emu.extensions.map((ext) => {
        const trimmed = ext.trim().toLowerCase();
        return trimmed.startsWith('.') ? trimmed : `.${trimmed}`;
      }),
    );

    if (allowedExts.size === 0 || !emu.romFolderPath) continue;

    const romFiles = await collectRomFiles(emu.romFolderPath, allowedExts);

    for (const romPath of romFiles) {
      let sizeBytes: number | undefined;
      try {
        const stat = await fs.stat(romPath);
        sizeBytes = stat.size;
      } catch {
        sizeBytes = undefined;
      }

      const title = cleanRomTitle(romPath);
      const launchArgs = parseLaunchArgsTemplate(
        emu.launchArgsTemplate || '"{rom}"',
        romPath,
      );

      games.push({
        id: `emu:${emu.id}:${path.basename(romPath)}`,
        platform: 'emulator',
        externalId: path.basename(romPath),
        title,
        installPath: path.dirname(romPath),
        emulatorId: emu.id,
        emulatorName: emu.name,
        emulatorExecutable: emu.executablePath,
        launchArgs,
        romPath,
        sizeBytes,
      });
    }
  }

  return games;
}

// ---------------------------------------------------------------------------
// Unified Scan & Game Launch Dispatcher
// ---------------------------------------------------------------------------

export async function scanAllGames(
  options: ScannerOptions = {},
): Promise<UnifiedGame[]> {
  const [steamGames, epicGames, emulatorGames] = await Promise.all([
    scanSteamGames(options.steamLibraryVdfPath),
    scanEpicGames(options.epicManifestsDir),
    scanEmulatorRoms(options.emulators ?? []),
  ]);

  return [...steamGames, ...epicGames, ...emulatorGames].sort((a, b) =>
    a.title.localeCompare(b.title),
  );
}

/**
 * Launches a UnifiedGame from the Electron main process.
 * Pass Electron's `shell.openExternal` for Steam/Epic protocol URIs.
 */
export async function launchUnifiedGame(
  game: UnifiedGame,
  openExternal: (uri: string) => Promise<void>,
): Promise<void> {
  if (game.platform === 'steam' || game.platform === 'epic') {
    if (!game.launchUri) {
      throw new Error(`Missing launch URI for ${game.title}`);
    }
    await openExternal(game.launchUri);
    return;
  }

  if (game.platform === 'emulator') {
    if (!game.emulatorExecutable || !game.romPath) {
      throw new Error(`Missing emulator executable or ROM path for ${game.title}`);
    }

    const child = spawn(game.emulatorExecutable, game.launchArgs ?? [game.romPath], {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    child.unref();
  }
}
