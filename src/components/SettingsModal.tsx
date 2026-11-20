import React, { useState } from 'react';
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  FolderOpen,
  Gamepad2,
  HardDrive,
  KeyRound,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { useController, useControllerScopeActions } from '../context/ControllerContext';
import { EmulatorConfig, LauncherGame, LauncherSettings } from '../types/launcher';
import { launcherAudio } from '../utils/soundEffects';
import { ControllerGlyph } from './ControllerGlyph';

interface SettingsModalProps {
  isOpen: boolean;
  settings: LauncherSettings;
  onClose: () => void;
  onSaveSettings: (next: LauncherSettings) => void;
  onAddEmulatorRom: (emulator: EmulatorConfig, romFilename: string) => void;
}

type SettingsTab = 'sources' | 'emulators' | 'blueprint';

const FOLDER_STRUCTURE_TEXT = `aetherplay-launcher/
├── electron/
│   ├── main.ts              # Window lifecycle, IPC handlers, appdata/covers protocol
│   ├── preload.ts           # Context-isolated window.launcherAPI bridge
│   ├── gameScanner.ts       # Steam .vdf/.acf, Epic .item, & Emulator ROM scanner
│   ├── steamGridDb.ts       # SteamGridDB API client & local cover downloader
│   └── database.ts          # SQLite (better-sqlite3) schema & repository
├── src/
│   ├── components/
│   │   ├── GameBox3D.tsx    # R3F 3D physical game case + translucent plastic spine
│   │   ├── LauncherStage.tsx# Three.js Canvas, RoomEnvironment, 3-point lighting
│   │   └── SettingsModal.tsx# SteamGridDB key & custom emulator manager
│   ├── hooks/
│   │   └── useLauncherInput.ts # Keyboard + XInput Gamepad API navigation
│   ├── utils/
│   │   └── soundEffects.ts  # Procedural Web Audio UI feedback
│   ├── types/
│   │   └── launcher.ts
│   ├── App.tsx
│   └── main.tsx
├── package.json
├── tsconfig.json
└── vite.config.ts`;

const NPM_INSTALL_COMMANDS = `# 1. Initialize Vite + React + TypeScript project
npm create vite@latest aetherplay-launcher -- --template react-ts
cd aetherplay-launcher

# 2. Install UI, 3D (React 19 compatible), and Icons
npm install three @react-three/fiber@^9 @react-three/drei@^10 lucide-react
npm install -D @types/three tailwindcss @tailwindcss/vite

# 3. Install Electron, SQLite, and Windows native build tooling
npm install better-sqlite3
npm install -D electron electron-builder tsx concurrently wait-on @types/better-sqlite3

# 4. Rebuild native SQLite addon against your Electron ABI
npx electron-rebuild -f -w better-sqlite3`;

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  settings,
  onClose,
  onSaveSettings,
  onAddEmulatorRom,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>('sources');
  const [draft, setDraft] = useState<LauncherSettings>(settings);
  const [showKey, setShowKey] = useState(false);
  const [copiedBlock, setCopiedBlock] = useState<'tree' | 'npm' | null>(null);

  // New emulator form state
  const [emuName, setEmuName] = useState('');
  const [emuExe, setEmuExe] = useState('');
  const [emuRomDir, setEmuRomDir] = useState('');
  const [emuExts, setEmuExts] = useState('.iso, .nsp, .gba');
  const [emuArgs, setEmuArgs] = useState('-f -g "{rom}"');

  // Quick ROM test entry
  const [selectedEmuId, setSelectedEmuId] = useState<string>(
    settings.emulators[0]?.id ?? '',
  );
  const [romFilename, setRomFilename] = useState('');
  const [romAddedNotice, setRomAddedNotice] = useState<string | null>(null);
  const { layout } = useController();

  const TAB_ORDER: SettingsTab[] = ['sources', 'emulators', 'blueprint'];

  useControllerScopeActions(
    'modal',
    {
      onBack: onClose,
      onLb: () => {
        const idx = TAB_ORDER.indexOf(activeTab);
        const next = TAB_ORDER[(idx - 1 + TAB_ORDER.length) % TAB_ORDER.length];
        launcherAudio.playCategorySwitch();
        setActiveTab(next);
      },
      onRb: () => {
        const idx = TAB_ORDER.indexOf(activeTab);
        const next = TAB_ORDER[(idx + 1) % TAB_ORDER.length];
        launcherAudio.playCategorySwitch();
        setActiveTab(next);
      },
    },
    isOpen,
  );

  if (!isOpen) return null;

  const handleCopy = async (text: string, block: 'tree' | 'npm') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedBlock(block);
      setTimeout(() => setCopiedBlock(null), 1800);
    } catch {
      // Clipboard unavailable in restricted context
    }
  };

  const handleAddEmulator = (e: React.FormEvent) => {
    e.preventDefault();
    if (!emuName.trim() || !emuExe.trim() || !emuRomDir.trim()) return;

    const extensions = emuExts
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
      .map((ext) => (ext.startsWith('.') ? ext : `.${ext}`));

    const newEmu: EmulatorConfig = {
      id: emuName.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + Date.now().toString(36),
      name: emuName.trim(),
      executablePath: emuExe.trim(),
      romFolderPath: emuRomDir.trim(),
      extensions: extensions.length > 0 ? extensions : ['.iso'],
      launchArgsTemplate: emuArgs.trim() || '"{rom}"',
    };

    const next = { ...draft, emulators: [...draft.emulators, newEmu] };
    setDraft(next);
    setSelectedEmuId(newEmu.id);
    setEmuName('');
    setEmuExe('');
    setEmuRomDir('');
  };

  const handleDeleteEmulator = (id: string) => {
    const remaining = draft.emulators.filter((e) => e.id !== id);
    setDraft({ ...draft, emulators: remaining });
    if (selectedEmuId === id) {
      setSelectedEmuId(remaining[0]?.id ?? '');
    }
  };

  const handleSimulateRomAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const targetEmu = draft.emulators.find((em) => em.id === selectedEmuId);
    if (!targetEmu || !romFilename.trim()) return;

    onSaveSettings(draft);
    onAddEmulatorRom(targetEmu, romFilename.trim());
    setRomAddedNotice(`Added "${romFilename.trim()}" under ${targetEmu.name}`);
    setRomFilename('');
    setTimeout(() => setRomAddedNotice(null), 3000);
  };

  const handleSaveAndClose = () => {
    onSaveSettings(draft);
    onClose();
  };

  return (
    <div
      data-controller-scope="modal"
      data-scope-id={activeTab}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 md:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
    >
      <div className="w-full max-w-3xl max-h-[88vh] flex flex-col rounded-xl bg-[#0B0F18] border border-white/10 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/10">
          <div>
            <h2
              id="settings-modal-title"
              className="font-display text-lg font-semibold text-white"
            >
              Launcher Settings & Sources
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Configure SteamGridDB artwork caching, local manifest paths, and custom emulators
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
            aria-label="Close settings"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Sub-Navigation Tabs */}
        <div className="flex items-center gap-2 px-6 pt-3 border-b border-white/10 bg-[#080B12]">
          <button
            type="button"
            onClick={() => setActiveTab('sources')}
            className={`px-3.5 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'sources'
                ? 'border-blue-500 text-white'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            SteamGridDB & Paths
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('emulators')}
            className={`px-3.5 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'emulators'
                ? 'border-blue-500 text-white'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            Emulators & ROMs ({draft.emulators.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('blueprint')}
            className={`px-3.5 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'blueprint'
                ? 'border-blue-500 text-white'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            Electron Setup
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto launcher-scroll p-6 space-y-6">
          {activeTab === 'sources' && (
            <>
              {/* SteamGridDB API Key */}
              <section className="space-y-3">
                <div className="flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-blue-400" />
                  <h3 className="text-sm font-semibold text-white">
                    SteamGridDB Artwork Integration
                  </h3>
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Automatically queries SteamGridDB for vertical 600×900 cover art and hero
                  banners, caching textures locally in{' '}
                  <code className="font-mono text-slate-200">appdata/covers</code> for
                  instant offline 3D rendering.
                </p>

                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <input
                      type={showKey ? 'text' : 'password'}
                      value={draft.steamGridDbApiKey}
                      onChange={(e) =>
                        setDraft({ ...draft, steamGridDbApiKey: e.target.value })
                      }
                      placeholder="Paste your SteamGridDB Bearer API Key..."
                      className="w-full bg-[#06080D] border border-white/10 rounded-lg px-3.5 py-2.5 pr-10 text-sm font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                    />
                    <button
                      type="button"
                      onClick={() => setShowKey((prev) => !prev)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-white"
                      aria-label={showKey ? 'Hide API key' : 'Show API key'}
                    >
                      {showKey ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                <label className="flex items-center justify-between pt-2 cursor-pointer">
                  <span className="text-xs text-slate-300">
                    Cache downloaded 600×900 covers locally for offline 3D textures
                  </span>
                  <input
                    type="checkbox"
                    checked={draft.cacheCoversLocally}
                    onChange={(e) =>
                      setDraft({ ...draft, cacheCoversLocally: e.target.checked })
                    }
                    className="h-4 w-4 rounded border-white/20 bg-[#06080D] accent-blue-500"
                  />
                </label>
              </section>

              <hr className="border-white/10" />

              {/* Storefront Manifest Paths */}
              <section className="space-y-4">
                <div className="flex items-center gap-2">
                  <HardDrive className="w-4 h-4 text-blue-400" />
                  <h3 className="text-sm font-semibold text-white">
                    Windows Storefront Manifest Paths
                  </h3>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-300">
                    Steam Library VDF Path
                  </label>
                  <input
                    type="text"
                    value={draft.steamVdfPath}
                    onChange={(e) =>
                      setDraft({ ...draft, steamVdfPath: e.target.value })
                    }
                    className="w-full bg-[#06080D] border border-white/10 rounded-lg px-3.5 py-2 text-xs font-mono text-slate-200 focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-300">
                    Epic Games Manifests Directory
                  </label>
                  <input
                    type="text"
                    value={draft.epicManifestsDir}
                    onChange={(e) =>
                      setDraft({ ...draft, epicManifestsDir: e.target.value })
                    }
                    className="w-full bg-[#06080D] border border-white/10 rounded-lg px-3.5 py-2 text-xs font-mono text-slate-200 focus:outline-none focus:border-blue-500"
                  />
                </div>

                <label className="flex items-center justify-between pt-1 cursor-pointer">
                  <span className="text-xs text-slate-300">
                    Enable procedural navigation & launch sound effects
                  </span>
                  <input
                    type="checkbox"
                    checked={draft.soundEnabled}
                    onChange={(e) =>
                      setDraft({ ...draft, soundEnabled: e.target.checked })
                    }
                    className="h-4 w-4 rounded border-white/20 bg-[#06080D] accent-blue-500"
                  />
                </label>
              </section>
            </>
          )}

          {activeTab === 'emulators' && (
            <>
              {/* Configured Emulators */}
              <section className="space-y-3">
                <div className="flex items-center gap-2">
                  <Gamepad2 className="w-4 h-4 text-blue-400" />
                  <h3 className="text-sm font-semibold text-white">
                    Configured Emulators
                  </h3>
                </div>

                {draft.emulators.length === 0 ? (
                  <p className="text-xs text-slate-400 py-4 border border-dashed border-white/10 rounded-lg text-center">
                    No emulators configured yet. Add one below to scan ROM folders.
                  </p>
                ) : (
                  <div className="divide-y divide-white/10 border border-white/10 rounded-lg bg-[#06080D]">
                    {draft.emulators.map((emu) => (
                      <div
                        key={emu.id}
                        className="p-3.5 flex items-start justify-between gap-4"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 text-sm font-medium text-white">
                            <span>{emu.name}</span>
                            <span className="text-slate-500">·</span>
                            <span className="text-xs font-mono text-slate-400">
                              {emu.extensions.join(', ')}
                            </span>
                          </div>
                          <p className="text-xs font-mono text-slate-400 truncate">
                            Exe: {emu.executablePath}
                          </p>
                          <p className="text-xs font-mono text-slate-500 truncate">
                            ROMs: {emu.romFolderPath} · Args: {emu.launchArgsTemplate}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeleteEmulator(emu.id)}
                          className="p-1.5 rounded-md text-slate-400 hover:text-rose-400 hover:bg-white/5 transition-colors shrink-0"
                          aria-label={`Remove ${emu.name}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Quick Test ROM Injection into Live 3D Carousel */}
              {draft.emulators.length > 0 && (
                <section className="p-4 rounded-lg bg-[#06080D] border border-white/10 space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-semibold text-slate-200">
                      Test ROM Detection in 3D Carousel
                    </h4>
                    {romAddedNotice && (
                      <span className="text-xs text-emerald-400">{romAddedNotice}</span>
                    )}
                  </div>
                  <form
                    onSubmit={handleSimulateRomAdd}
                    className="grid grid-cols-1 sm:grid-cols-12 gap-2.5"
                  >
                    <select
                      value={selectedEmuId}
                      onChange={(e) => setSelectedEmuId(e.target.value)}
                      className="sm:col-span-4 bg-[#0B0F18] border border-white/10 rounded-lg px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
                    >
                      {draft.emulators.map((emu) => (
                        <option key={emu.id} value={emu.id}>
                          {emu.name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={romFilename}
                      onChange={(e) => setRomFilename(e.target.value)}
                      placeholder="e.g. Metroid Prime (USA).iso"
                      className="sm:col-span-5 bg-[#0B0F18] border border-white/10 rounded-lg px-3 py-2 text-xs font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                    />
                    <button
                      type="submit"
                      className="sm:col-span-3 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white transition-colors whitespace-nowrap"
                    >
                      Add ROM Case
                    </button>
                  </form>
                </section>
              )}

              {/* Add New Emulator Form */}
              <section className="space-y-3 pt-1">
                <div className="flex items-center gap-2">
                  <FolderOpen className="w-4 h-4 text-blue-400" />
                  <h3 className="text-sm font-semibold text-white">
                    Add Custom Emulator
                  </h3>
                </div>

                <form onSubmit={handleAddEmulator} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="block text-xs text-slate-400">
                        Emulator Name
                      </label>
                      <input
                        type="text"
                        required
                        value={emuName}
                        onChange={(e) => setEmuName(e.target.value)}
                        placeholder="Dolphin (GameCube / Wii)"
                        className="w-full bg-[#06080D] border border-white/10 rounded-lg px-3 py-2 text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-xs text-slate-400">
                        Supported Extensions
                      </label>
                      <input
                        type="text"
                        required
                        value={emuExts}
                        onChange={(e) => setEmuExts(e.target.value)}
                        placeholder=".iso, .rvz, .wbfs"
                        className="w-full bg-[#06080D] border border-white/10 rounded-lg px-3 py-2 text-xs font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-xs text-slate-400">
                      Executable Path (.exe)
                    </label>
                    <input
                      type="text"
                      required
                      value={emuExe}
                      onChange={(e) => setEmuExe(e.target.value)}
                      placeholder="D:\Emulators\Dolphin\Dolphin.exe"
                      className="w-full bg-[#06080D] border border-white/10 rounded-lg px-3 py-2 text-xs font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="block text-xs text-slate-400">
                        ROM Folder Path
                      </label>
                      <input
                        type="text"
                        required
                        value={emuRomDir}
                        onChange={(e) => setEmuRomDir(e.target.value)}
                        placeholder="D:\ROMs\GameCube"
                        className="w-full bg-[#06080D] border border-white/10 rounded-lg px-3 py-2 text-xs font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-xs text-slate-400">
                        CLI Launch Arguments
                      </label>
                      <input
                        type="text"
                        value={emuArgs}
                        onChange={(e) => setEmuArgs(e.target.value)}
                        placeholder='-b -e "{rom}"'
                        className="w-full bg-[#06080D] border border-white/10 rounded-lg px-3 py-2 text-xs font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium text-white transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Register Emulator
                  </button>
                </form>
              </section>
            </>
          )}

          {activeTab === 'blueprint' && (
            <div className="space-y-5">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-white">
                    Recommended Project Structure
                  </h3>
                  <button
                    type="button"
                    onClick={() => handleCopy(FOLDER_STRUCTURE_TEXT, 'tree')}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white/5 hover:bg-white/10 text-xs text-slate-300 transition-colors"
                  >
                    {copiedBlock === 'tree' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    {copiedBlock === 'tree' ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <pre className="p-3.5 rounded-lg bg-[#06080D] border border-white/10 text-xs font-mono text-slate-300 overflow-x-auto leading-relaxed">
                  {FOLDER_STRUCTURE_TEXT}
                </pre>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-white">
                    Project Initialization & Dependencies
                  </h3>
                  <button
                    type="button"
                    onClick={() => handleCopy(NPM_INSTALL_COMMANDS, 'npm')}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white/5 hover:bg-white/10 text-xs text-slate-300 transition-colors"
                  >
                    {copiedBlock === 'npm' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    {copiedBlock === 'npm' ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <pre className="p-3.5 rounded-lg bg-[#06080D] border border-white/10 text-xs font-mono text-slate-300 overflow-x-auto leading-relaxed">
                  {NPM_INSTALL_COMMANDS}
                </pre>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-t border-white/10 bg-[#080B12]">
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <ControllerGlyph button="lb" layout={layout} />
              <ControllerGlyph button="rb" layout={layout} />
              <span>Tabs</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <ControllerGlyph button="confirm" layout={layout} />
              <span>Edit / Toggle</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <ControllerGlyph button="back" layout={layout} />
              <span>Close</span>
            </span>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-xs font-medium text-slate-300 hover:text-white hover:bg-white/5 transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSaveAndClose}
              className="px-5 py-2 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white transition-colors"
            >
              Save Configuration
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export function buildRomLauncherGame(
  emulator: EmulatorConfig,
  romFilename: string,
): LauncherGame {
  const cleanTitle = romFilename
    .replace(/\.[^.]+$/, '')
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/\s*\[[^\]]*\]/g, '')
    .replace(/[_]+/g, ' ')
    .trim();

  const romPath = `${emulator.romFolderPath}\\${romFilename}`;
  const args = (emulator.launchArgsTemplate || '"{rom}"').replace(/\{rom\}/gi, romPath);

  return {
    id: `emu:${emulator.id}:${romFilename}`,
    platform: 'emulator',
    externalId: romFilename,
    title: cleanTitle || romFilename,
    genre: 'Emulated ROM',
    developer: emulator.name,
    releaseYear: 2026,
    synopsis: `Detected in ${emulator.romFolderPath}. Configured to launch directly via ${emulator.name} with custom CLI arguments.`,
    coverUrl: '',
    accentColor: '#10B981',
    caseColor: '#0F1B1D',
    sizeLabel: 'ROM Image',
    playtimeHours: 0,
    lastPlayedLabel: 'Never played',
    installPath: emulator.romFolderPath,
    launchCommand: `"${emulator.executablePath}" ${args}`,
    emulatorName: emulator.name,
  };
}
