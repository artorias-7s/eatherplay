import React, { useEffect, useState } from 'react';
import {
  Download,
  FolderOpen,
  Pause,
  Play,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { DownloadItem } from '../types/launcher';
import { useLanguage } from '../context/LanguageContext';
import { isElectronRuntime } from '../utils/platformBridge';

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export const DownloadPanel: React.FC = () => {
  const [downloads, setDownloads] = useState<DownloadItem[]>([]);
  const [blockedAlert, setBlockedAlert] = useState<string | null>(null);
  const inElectron = isElectronRuntime();
  const { t, tr } = useLanguage();

  useEffect(() => {
    const api = window.electronAPI;
    if (!api) return;

    api.getDownloads().then(setDownloads).catch(() => undefined);
    const unsubUpdate = api.onDownloadsUpdate(setDownloads);
    const unsubBlocked = api.onDownloadBlocked((info) => {
      setBlockedAlert(
        tr(
          `Blocked unsafe download "${info.filename}": ${info.reason}`,
          `Téléchargement dangereux bloqué « ${info.filename} » : ${info.reason}`,
        ),
      );
    });

    return () => {
      unsubUpdate();
      unsubBlocked();
    };
  }, [tr]);

  return (
    <div className="h-full flex flex-col gap-3 min-h-[380px]">
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/10">
        <div>
          <h3 className="text-sm font-semibold text-white">
            {t('Download Manager')}
          </h3>
          <p className="text-[11px] text-slate-400">
            {tr(
              'Tracks overlay browser downloads; blocks .exe, .bat, .msi, .scr & scripts',
              'Suit les téléchargements du navigateur overlay ; bloque .exe, .bat, .msi, .scr et scripts',
            )}
          </p>
        </div>
        <span className="text-xs font-mono text-slate-300 tabular-nums">
          {downloads.length}{' '}
          {downloads.length === 1
            ? tr('Item', 'élément')
            : tr('Items', 'éléments')}
        </span>
      </div>

      {blockedAlert && (
        <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-400/35 text-xs text-rose-200 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0" />
          <span>{blockedAlert}</span>
        </div>
      )}

      {!inElectron ? (
        <div className="flex-1 rounded-2xl border border-dashed border-white/15 bg-black/30 p-8 flex flex-col items-center justify-center text-center gap-2">
          <Download className="w-7 h-7 text-slate-500" />
          <p className="text-sm font-medium text-slate-200">
            {t('No Active Downloads')}
          </p>
          <p className="text-xs text-slate-400 max-w-md">
            {tr(
              'Safe downloads started inside the Electron overlay web browser appear here with live speed (MB/s), pause/resume controls, and folder reveal.',
              'Les téléchargements sûrs lancés depuis le navigateur web de l’overlay Electron apparaissent ici avec vitesse en direct (Mo/s), pause/reprise et accès au dossier.',
            )}
          </p>
        </div>
      ) : downloads.length === 0 ? (
        <div className="flex-1 rounded-2xl border border-dashed border-white/15 bg-black/30 p-8 flex flex-col items-center justify-center text-center gap-2">
          <Download className="w-7 h-7 text-slate-500" />
          <p className="text-sm font-medium text-slate-200">
            {t('Queue Empty')}
          </p>
          <p className="text-xs text-slate-400">
            {tr(
              'Downloads triggered inside the overlay browser will show real-time progress here.',
              'Les téléchargements lancés dans le navigateur de l’overlay afficheront leur progression en temps réel ici.',
            )}
          </p>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto launcher-scroll space-y-2.5 pr-1">
          {downloads.map((item) => {
            const pct =
              item.totalBytes > 0
                ? Math.min(100, Math.round((item.receivedBytes / item.totalBytes) * 100))
                : 0;
            return (
              <div
                key={item.id}
                className="p-3.5 rounded-xl bg-black/40 border border-white/10 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-white truncate">
                      {item.filename}
                    </p>
                    <p className="text-[11px] text-slate-400 tabular-nums">
                      {formatBytes(item.receivedBytes)}
                      {item.totalBytes > 0 ? ` / ${formatBytes(item.totalBytes)}` : ''} ·{' '}
                      {item.state === 'completed'
                        ? t('Completed')
                        : item.paused
                          ? t('Paused')
                          : `${item.speedMbps} MB/s`}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {item.state === 'progressing' && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            item.paused
                              ? window.electronAPI?.resumeDownload(item.id)
                              : window.electronAPI?.pauseDownload(item.id)
                          }
                          aria-label={
                            item.paused
                              ? tr('Resume download', 'Reprendre le téléchargement')
                              : tr('Pause download', 'Mettre en pause')
                          }
                          className="p-2 rounded-lg bg-white/10 hover:bg-white/15 text-white"
                        >
                          {item.paused ? (
                            <Play className="w-3.5 h-3.5" />
                          ) : (
                            <Pause className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => window.electronAPI?.cancelDownload(item.id)}
                          aria-label={tr('Cancel download', 'Annuler le téléchargement')}
                          className="p-2 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-200"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                    {item.state === 'completed' && (
                      <button
                        type="button"
                        onClick={() => window.electronAPI?.revealDownload(item.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs text-white"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                        <span>{t('Open Folder')}</span>
                      </button>
                    )}
                  </div>
                </div>

                {item.state === 'progressing' && (
                  <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full bg-blue-400 transition-all duration-200"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
