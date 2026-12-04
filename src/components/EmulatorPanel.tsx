import React from 'react';
import {
  CheckCircle2,
  Cpu,
  Disc,
  Download,
  ExternalLink,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  HardDrive,
  Play,
  RefreshCw,
  ShieldAlert,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import {
  EmulatorId,
  EmulatorInstallProgress,
  EmulatorStatusesMap,
} from '../types/launcher';
import { audioEngine } from '../utils/audioEngine';
import { isElectronRuntime } from '../utils/platformBridge';

interface EmulatorPanelProps {
  statuses: EmulatorStatusesMap;
  progressById: Partial<Record<EmulatorId, EmulatorInstallProgress>>;
  onInstallEmulator: (id: EmulatorId) => Promise<void>;
  onCancelInstall: (id: EmulatorId) => Promise<void>;
  onUninstallEmulator: (id: EmulatorId) => Promise<void>;
  onOpenEmulatorApp: (id: EmulatorId) => Promise<void>;
  onOpenEmulatorFolder: (id: EmulatorId, kind?: 'install' | 'bios') => Promise<void>;
  onPickCustomExe: (id: EmulatorId) => Promise<void>;
  onAddConsoleGame: (id: EmulatorId, pickFolder?: boolean) => Promise<void>;
  onScanConsoleFolder: (id: EmulatorId) => Promise<void>;
  onAutoInstallAll?: () => Promise<void>;
}

function formatBytesMb(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 MB';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const EmulatorPanel: React.FC<EmulatorPanelProps> = ({
  statuses,
  progressById,
  onInstallEmulator,
  onCancelInstall,
  onUninstallEmulator,
  onOpenEmulatorApp,
  onOpenEmulatorFolder,
  onPickCustomExe,
  onAddConsoleGame,
  onScanConsoleFolder,
  onAutoInstallAll,
}) => {
  const { tr } = useLanguage();
  const inElectron = isElectronRuntime();
  const anyMissing = !statuses.rpcs3.installed || !statuses.pcsx2.installed;
  const anyDownloading = statuses.rpcs3.downloading || statuses.pcsx2.downloading;

  const cards: Array<{
    id: EmulatorId;
    badge: string;
    accentClass: string;
    badgeClass: string;
    supportedFormats: string;
    legalBody: string;
    setupBody: string;
  }> = [
    {
      id: 'rpcs3',
      badge: 'PS3',
      accentClass: 'from-sky-500/20 to-indigo-500/15 border-sky-400/35 text-sky-200',
      badgeClass: 'bg-sky-500/20 border-sky-400/40 text-sky-200',
      supportedFormats: 'EBOOT.BIN · PS3_GAME · ISO',
      legalBody: tr(
        'Requires your own legally dumped PS3 backups and official Sony PS3 System Software (PS3UPDAT.PUP). No games or firmware are bundled or downloaded.',
        'Nécessite vos propres sauvegardes PS3 et le firmware officiel Sony (PS3UPDAT.PUP). Aucun jeu ni firmware n’est fourni ou téléchargé.',
      ),
      setupBody: tr(
        'Launch RPCS3 -> File -> Install Firmware to install your official PS3UPDAT.PUP file before starting PS3 games.',
        'Ouvrez RPCS3 → File → Install Firmware pour installer votre fichier officiel PS3UPDAT.PUP avant de lancer un jeu PS3.',
      ),
    },
    {
      id: 'pcsx2',
      badge: 'PS2',
      accentClass: 'from-violet-500/20 to-blue-500/15 border-violet-400/35 text-violet-200',
      badgeClass: 'bg-violet-500/20 border-violet-400/40 text-violet-200',
      supportedFormats: 'ISO · CHD · CSO · BIN/CUE · GZ',
      legalBody: tr(
        'Requires your own legally dumped PS2 BIOS and disc backups from your PlayStation 2 console. No BIOS files or ROMs/ISOs are included or downloaded.',
        'Nécessite votre propre BIOS PS2 et vos copies de disques extraits de votre console PlayStation 2. Aucun BIOS ni ROM/ISO n’est inclus ou téléchargé.',
      ),
      setupBody: tr(
        'Place your dumped PS2 BIOS file inside the PCSX2 bios folder or select it in Open PCSX2 -> Settings -> BIOS.',
        'Placez votre propre BIOS PS2 dans le dossier bios de PCSX2 ou sélectionnez-le dans Ouvrir PCSX2 → Settings → BIOS.',
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <section className="p-4 rounded-2xl bg-amber-500/10 border border-amber-400/35 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-400/35 flex items-center justify-center shrink-0 mt-0.5">
            <ShieldAlert className="w-4 h-4 text-amber-300" />
          </div>
          <div className="space-y-1">
            <p className="text-xs font-semibold text-amber-100">
              {tr(
                'Legal Backups & Anti-Piracy Policy',
                'Politique anti-piratage et sauvegardes légales',
              )}
            </p>
            <p className="text-[11px] text-amber-100/85 leading-relaxed">
              {tr(
                'AetherPlay downloads only official open-source RPCS3 and PCSX2 builds directly from GitHub. No games, ROMs, ISOs, or PlayStation BIOS/firmware files are ever provided or downloaded. Use only backups dumped from hardware and discs you legally own.',
                'AetherPlay télécharge uniquement les versions officielles open-source de RPCS3 et PCSX2 depuis GitHub. Aucun jeu, ROM, ISO, BIOS ou firmware PlayStation n’est fourni ni téléchargé. Utilisez uniquement des copies issues de votre propre matériel.',
              )}
            </p>
          </div>
        </div>

        {onAutoInstallAll && inElectron && anyMissing && (
          <button
            type="button"
            data-focusable="true"
            data-controller-focusable="true"
            disabled={anyDownloading}
            onClick={() => {
              audioEngine.playConfirm();
              void onAutoInstallAll();
            }}
            className="shrink-0 h-9 inline-flex items-center gap-2 px-4 rounded-xl bg-white hover:bg-slate-100 disabled:opacity-50 text-xs font-semibold text-[#06080D] shadow-md transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            <span>
              {tr('Auto-Download Missing Emulators', 'Télécharger les émulateurs manquants')}
            </span>
          </button>
        )}
      </section>

      {!inElectron && (
        <div className="p-3.5 rounded-xl bg-sky-500/10 border border-sky-400/30 text-xs text-sky-100">
          {tr(
            'Automatic emulator downloading, archive extraction, and direct launching run inside the Windows desktop app.',
            'Le téléchargement automatique des émulateurs, l’extraction et le lancement direct fonctionnent dans l’application bureau Windows.',
          )}
        </div>
      )}

      {cards.map((card) => {
        const st = statuses[card.id];
        const liveProgress = progressById[card.id] || st.progress;
        const isBusy = st.downloading;

        return (
          <section
            key={card.id}
            className="p-5 rounded-2xl bg-white/[0.03] border border-white/10 space-y-4"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <div
                  className={`w-11 h-11 rounded-2xl bg-gradient-to-br border flex items-center justify-center shrink-0 ${card.accentClass}`}
                >
                  <Disc className="w-5 h-5" />
                </div>
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold text-white">{st.name}</h3>
                    <span
                      className={`px-2 py-0.5 rounded-md border text-[10px] font-bold uppercase tracking-wider ${card.badgeClass}`}
                    >
                      {card.badge}
                    </span>
                    <span className="text-[11px] text-slate-400">{st.consoleName}</span>
                  </div>
                  <p className="text-[11px] font-mono text-slate-400 truncate">
                    {card.supportedFormats}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {isBusy ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-sky-500/15 border border-sky-400/40 text-[11px] font-medium text-sky-200">
                    <RefreshCw className="w-3 h-3 animate-spin" />
                    <span>
                      {liveProgress?.percent
                        ? `${liveProgress.percent}%`
                        : tr('Downloading...', 'Téléchargement...')}
                    </span>
                  </span>
                ) : st.installed ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-400/40 text-[11px] font-medium text-emerald-200">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>
                      {tr('Installed', 'Installé')}
                      {st.version ? ` · ${st.version}` : ''}
                    </span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/5 border border-white/10 text-[11px] font-medium text-slate-400">
                    <Cpu className="w-3.5 h-3.5" />
                    <span>{tr('Not Installed', 'Non installé')}</span>
                  </span>
                )}
              </div>
            </div>

            {isBusy && liveProgress && (
              <div className="p-3.5 rounded-xl bg-sky-500/10 border border-sky-400/30 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-sky-100">
                  <span className="truncate">{liveProgress.message}</span>
                  <span className="font-mono tabular-nums shrink-0">
                    {liveProgress.totalBytes > 0
                      ? `${formatBytesMb(liveProgress.receivedBytes)} / ${formatBytesMb(liveProgress.totalBytes)} (${liveProgress.percent}%)`
                      : `${liveProgress.percent}%`}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-black/50 overflow-hidden">
                  <div
                    className="h-full bg-sky-400 transition-all duration-200"
                    style={{ width: `${Math.max(4, liveProgress.percent)}%` }}
                  />
                </div>
              </div>
            )}

            {!isBusy && liveProgress?.stage === 'error' && liveProgress.message && (
              <p className="p-3 rounded-xl bg-rose-500/15 border border-rose-400/35 text-xs text-rose-200">
                {liveProgress.message}
              </p>
            )}

            <div className="p-3 rounded-xl bg-[#06080D]/80 border border-white/10 space-y-1">
              <p className="text-[11px] text-slate-300 leading-relaxed">{card.legalBody}</p>
              <p className="text-[11px] text-sky-200/85 leading-relaxed">{card.setupBody}</p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {!isBusy ? (
                <button
                  type="button"
                  data-focusable="true"
                  data-controller-focusable="true"
                  disabled={!inElectron}
                  onClick={() => {
                    audioEngine.playConfirm();
                    void onInstallEmulator(card.id);
                  }}
                  className="h-9 inline-flex items-center gap-1.5 px-4 rounded-xl bg-white hover:bg-slate-100 disabled:opacity-45 text-xs font-semibold text-[#06080D] transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>
                    {st.installed
                      ? tr(`Update ${st.name}`, `Mettre à jour ${st.name}`)
                      : tr(`Download & Install ${st.name}`, `Télécharger et installer ${st.name}`)}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  data-focusable="true"
                  data-controller-focusable="true"
                  onClick={() => {
                    audioEngine.playBack();
                    void onCancelInstall(card.id);
                  }}
                  className="h-9 inline-flex items-center gap-1.5 px-4 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-xs font-semibold text-rose-100 transition-colors"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  <span>{tr('Cancel Download', 'Annuler le téléchargement')}</span>
                </button>
              )}

              {st.installed && (
                <button
                  type="button"
                  data-focusable="true"
                  data-controller-focusable="true"
                  disabled={!inElectron}
                  onClick={() => {
                    audioEngine.playConfirm();
                    void onOpenEmulatorApp(card.id);
                  }}
                  className="h-9 inline-flex items-center gap-1.5 px-3.5 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 disabled:opacity-45 border border-sky-400/40 text-xs font-medium text-sky-100 transition-colors"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>{tr(`Open ${st.name} Setup`, `Ouvrir ${st.name}`)}</span>
                </button>
              )}

              <button
                type="button"
                data-focusable="true"
                data-controller-focusable="true"
                disabled={!inElectron}
                onClick={() => {
                  audioEngine.playConfirm();
                  void onAddConsoleGame(card.id, false);
                }}
                className="h-9 inline-flex items-center gap-1.5 px-3.5 rounded-xl bg-white/10 hover:bg-white/15 disabled:opacity-45 border border-white/15 text-xs font-medium text-white transition-colors"
              >
                <FolderPlus className="w-3.5 h-3.5 text-emerald-300" />
                <span>
                  {card.id === 'rpcs3'
                    ? tr('Add PS3 Backup File', 'Ajouter un fichier PS3')
                    : tr('Add PS2 Disc Backup', 'Ajouter une image PS2')}
                </span>
              </button>

              {card.id === 'rpcs3' && (
                <button
                  type="button"
                  data-focusable="true"
                  data-controller-focusable="true"
                  disabled={!inElectron}
                  onClick={() => {
                    audioEngine.playConfirm();
                    void onAddConsoleGame('rpcs3', true);
                  }}
                  className="h-9 inline-flex items-center gap-1.5 px-3.5 rounded-xl bg-white/10 hover:bg-white/15 disabled:opacity-45 border border-white/15 text-xs font-medium text-white transition-colors"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-sky-300" />
                  <span>{tr('Add PS3 Game Folder', 'Ajouter un dossier PS3')}</span>
                </button>
              )}

              <button
                type="button"
                data-focusable="true"
                data-controller-focusable="true"
                disabled={!inElectron}
                onClick={() => {
                  audioEngine.playConfirm();
                  void onScanConsoleFolder(card.id);
                }}
                className="h-9 inline-flex items-center gap-1.5 px-3.5 rounded-xl bg-white/10 hover:bg-white/15 disabled:opacity-45 border border-white/15 text-xs font-medium text-white transition-colors"
              >
                <FolderSearch className="w-3.5 h-3.5 text-amber-300" />
                <span>{tr('Scan Backups Folder', 'Analyser un dossier')}</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-white/10 text-[11px]">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-focusable="true"
                  disabled={!inElectron}
                  onClick={() => {
                    audioEngine.playSelect();
                    void onPickCustomExe(card.id);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 disabled:opacity-45 border border-white/10 text-slate-300 hover:text-white transition-colors"
                >
                  <HardDrive className="w-3 h-3" />
                  <span>{tr('Use Existing .exe', 'Utiliser un .exe existant')}</span>
                </button>

                {st.installed && card.id === 'pcsx2' && (
                  <button
                    type="button"
                    data-focusable="true"
                    disabled={!inElectron}
                    onClick={() => {
                      audioEngine.playSelect();
                      void onOpenEmulatorFolder('pcsx2', 'bios');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 disabled:opacity-45 border border-white/10 text-slate-300 hover:text-white transition-colors"
                  >
                    <FolderOpen className="w-3 h-3" />
                    <span>{tr('Open BIOS Folder', 'Ouvrir le dossier BIOS')}</span>
                  </button>
                )}

                {st.installed && (
                  <button
                    type="button"
                    data-focusable="true"
                    disabled={!inElectron}
                    onClick={() => {
                      audioEngine.playSelect();
                      void onOpenEmulatorFolder(card.id, 'install');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 disabled:opacity-45 border border-white/10 text-slate-300 hover:text-white transition-colors"
                  >
                    <FolderOpen className="w-3 h-3" />
                    <span>{tr('Open Install Folder', 'Ouvrir le dossier')}</span>
                  </button>
                )}

                {st.installed && !st.customPath && (
                  <button
                    type="button"
                    data-focusable="true"
                    disabled={!inElectron || isBusy}
                    onClick={() => {
                      audioEngine.playBack();
                      void onUninstallEmulator(card.id);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-45 border border-rose-400/25 text-rose-200 transition-colors"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>{tr('Remove Managed Build', 'Supprimer l’émulateur')}</span>
                  </button>
                )}
              </div>

              {window.electronAPI?.openExternal ? (
                <button
                  type="button"
                  onClick={() => void window.electronAPI?.openExternal?.(st.quickstartUrl)}
                  className="inline-flex items-center gap-1 text-sky-300 hover:text-sky-200 underline underline-offset-2"
                >
                  <span>{tr('Official Setup Guide', 'Guide officiel')}</span>
                  <ExternalLink className="w-3 h-3" />
                </button>
              ) : (
                <a
                  href={st.quickstartUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-sky-300 hover:text-sky-200 underline underline-offset-2"
                >
                  <span>{tr('Official Setup Guide', 'Guide officiel')}</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
};
