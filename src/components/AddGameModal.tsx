import React, { useEffect, useMemo, useState } from 'react';
import { FolderPlus, Play, ScanSearch, Search, X } from 'lucide-react';
import { useController, useControllerScopeActions } from '../context/ControllerContext';
import { ExeGame } from '../types/launcher';
import { audioEngine } from '../utils/audioEngine';
import { ControllerGlyph } from './ControllerGlyph';

interface AddGameModalProps {
  isOpen: boolean;
  scanningGames: boolean;
  games?: ExeGame[];
  onClose: () => void;
  onPickExe: () => void;
  onScanInstalled: () => void;
  onSelectLibraryGame?: (gameId: string) => void;
}

export const AddGameModal: React.FC<AddGameModalProps> = ({
  isOpen,
  scanningGames,
  games = [],
  onClose,
  onPickExe,
  onScanInstalled,
  onSelectLibraryGame,
}) => {
  const { layout } = useController();
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (isOpen) {
      setQuery('');
    }
  }, [isOpen]);

  const filteredGames = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return games.slice(0, 6);
    return games
      .filter(
        (g) =>
          g.title.toLowerCase().includes(q) ||
          g.directory.toLowerCase().includes(q) ||
          g.exePath?.toLowerCase().includes(q) ||
          g.source?.toLowerCase().includes(q),
      )
      .slice(0, 8);
  }, [games, query]);

  useControllerScopeActions(
    'modal',
    {
      onBack: onClose,
      onY: onClose,
    },
    isOpen,
  );

  if (!isOpen) return null;

  return (
    <div
      data-controller-scope="modal"
      data-scope-id="add-game-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-4 pb-16"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-game-modal-title"
    >
      <div className="w-full max-w-lg rounded-2xl bg-[#0B0F18]/95 border border-white/15 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/10">
          <div>
            <h2
              id="add-game-modal-title"
              className="font-display text-lg font-semibold text-white"
            >
              Search Games &amp; .exe
            </h2>
            <p className="text-xs text-slate-400">
              Search installed games by title or .exe path, or browse for a Windows executable
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Search Games & .exe dialog"
            className="p-2 rounded-xl bg-white/5 hover:bg-white/15 text-slate-300 hover:text-white transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto launcher-scroll">
          {games.length > 0 && onSelectLibraryGame && (
            <div className="space-y-2.5">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  data-focusable="true"
                  data-controller-default="true"
                  data-vk-label="Search Games & .exe"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search games or .exe path..."
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[#06080D] border border-white/15 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400/60"
                />
              </div>

              {filteredGames.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {filteredGames.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      data-focusable="true"
                      onClick={() => {
                        audioEngine.playConfirm();
                        onSelectLibraryGame(g.id);
                        onClose();
                      }}
                      className="flex items-center gap-2.5 p-2 rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 text-left transition-colors"
                    >
                      <div className="w-9 h-11 rounded-lg bg-[#06080D] overflow-hidden shrink-0 flex items-center justify-center">
                        {g.coverUrl ? (
                          <img
                            src={g.coverUrl}
                            alt={g.title}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <Play className="w-3.5 h-3.5 text-slate-500" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-white truncate">
                          {g.title}
                        </p>
                        <p className="text-[11px] text-slate-400 uppercase tracking-wider">
                          {g.source || 'PC'} · {g.playtimeHours.toFixed(1)}h
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate-400 px-1 py-1">
                  No library titles matching &ldquo;{query}&rdquo;.
                </p>
              )}
            </div>
          )}

          <div className="space-y-2.5 pt-1 border-t border-white/10">
            <button
              type="button"
              data-focusable="true"
              data-controller-default={games.length === 0 ? 'true' : undefined}
              onClick={() => {
                audioEngine.playConfirm();
                onClose();
                onPickExe();
              }}
              className="w-full p-4 rounded-2xl bg-white hover:bg-slate-100 text-left flex items-center gap-3.5 transition-colors"
            >
              <div className="w-10 h-10 rounded-xl bg-[#06080D]/10 flex items-center justify-center shrink-0">
                <FolderPlus className="w-5 h-5 text-[#06080D]" />
              </div>
              <div>
                <p className="text-sm font-semibold text-[#06080D]">Add Game (.exe Picker)</p>
                <p className="text-xs text-slate-700">
                  Browse for any Windows .exe and fetch 2D cover art
                </p>
              </div>
            </button>

            <button
              type="button"
              data-focusable="true"
              disabled={scanningGames}
              onClick={() => {
                audioEngine.playConfirm();
                onClose();
                onScanInstalled();
              }}
              className="w-full p-4 rounded-2xl bg-white/10 hover:bg-white/15 disabled:opacity-50 border border-white/15 text-left flex items-center gap-3.5 transition-colors"
            >
              <div className="w-10 h-10 rounded-xl bg-emerald-500/20 flex items-center justify-center shrink-0">
                <ScanSearch className="w-5 h-5 text-emerald-300" />
              </div>
              <div>
                <p className="text-sm font-semibold text-white">
                  {scanningGames ? 'Scanning Installed Games...' : 'Scan Installed Games'}
                </p>
                <p className="text-xs text-slate-300">
                  Auto-detect Steam &amp; Epic Games installed on Windows 11
                </p>
              </div>
            </button>
          </div>
        </div>

        <div className="px-6 py-3 border-t border-white/10 bg-[#080B12] flex items-center justify-between text-xs text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <ControllerGlyph button="confirm" layout={layout} />
            <span>Select / Jump</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <ControllerGlyph button="back" layout={layout} />
            <span>Cancel</span>
          </span>
        </div>
      </div>
    </div>
  );
};
