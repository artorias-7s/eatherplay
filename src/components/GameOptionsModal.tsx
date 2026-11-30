import React, { useEffect, useState } from 'react';
import {
  Check,
  ImagePlus,
  Loader2,
  Pin,
  PinOff,
  Play,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { useController, useControllerScopeActions } from '../context/ControllerContext';
import { ExeGame } from '../types/launcher';
import { audioEngine } from '../utils/audioEngine';
import { ControllerGlyph } from './ControllerGlyph';

interface GameOptionsModalProps {
  isOpen: boolean;
  game: ExeGame | null;
  refreshingArt: boolean;
  gameRunning: boolean;
  onClose: () => void;
  onPlay: () => void;
  onChangeCover: () => void;
  onChangeHero: () => void;
  onRefreshArt: () => void;
  onTogglePin: () => void;
  onSaveSteamAppId: (steamAppId: string) => void;
  onRemoveGame: () => void;
}

export const GameOptionsModal: React.FC<GameOptionsModalProps> = ({
  isOpen,
  game,
  refreshingArt,
  gameRunning,
  onClose,
  onPlay,
  onChangeCover,
  onChangeHero,
  onRefreshArt,
  onTogglePin,
  onSaveSteamAppId,
  onRemoveGame,
}) => {
  const { layout } = useController();
  const [steamAppIdDraft, setSteamAppIdDraft] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);

  useEffect(() => {
    if (isOpen && game) {
      setSteamAppIdDraft(game.steamAppId ? String(game.steamAppId) : '');
      setConfirmRemove(false);
    }
  }, [game, isOpen]);

  useControllerScopeActions(
    'modal',
    {
      onBack: () => {
        if (confirmRemove) {
          setConfirmRemove(false);
        } else {
          onClose();
        }
      },
    },
    isOpen && Boolean(game),
  );

  if (!isOpen || !game) return null;

  const sourceLabel =
    game.source === 'steam'
      ? 'Steam Title'
      : game.source === 'epic'
        ? 'Epic Games Title'
        : 'PC Executable';

  const handleSaveAppId = (e: React.FormEvent) => {
    e.preventDefault();
    audioEngine.playConfirm();
    onSaveSteamAppId(steamAppIdDraft.trim());
  };

  return (
    <div
      data-controller-scope="modal"
      data-scope-id="game-options"
      data-controller-trap="strict"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-4 pb-16"
      role="dialog"
      aria-modal="true"
      aria-labelledby="game-options-title"
      onClick={() => {
        audioEngine.playBack();
        onClose();
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl bg-[#0B0F18]/98 border border-white/15 shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-white/10">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-12 rounded-lg bg-[#06080D] border border-white/10 overflow-hidden shrink-0 flex items-center justify-center">
              {game.coverUrl ? (
                <img
                  src={game.coverUrl}
                  alt={game.title}
                  className="w-full h-full object-cover"
                />
              ) : (
                <Play className="w-4 h-4 text-slate-500" />
              )}
            </div>
            <div className="min-w-0">
              <h2
                id="game-options-title"
                className="font-display text-base font-semibold text-white truncate"
              >
                {game.title}
              </h2>
              <p className="text-[11px] text-slate-400">
                {sourceLabel} · {game.playtimeHours.toFixed(1)} hrs
              </p>
            </div>
          </div>

          <button
            type="button"
            data-focusable="true"
            onClick={() => {
              audioEngine.playBack();
              onClose();
            }}
            aria-label="Close Game Options"
            className="p-2 rounded-xl bg-white/5 hover:bg-white/15 text-slate-300 hover:text-white transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3">
          <button
            type="button"
            data-focusable="true"
            data-controller-default="true"
            disabled={gameRunning}
            onClick={() => {
              audioEngine.playLaunch();
              onClose();
              onPlay();
            }}
            className="w-full h-11 px-4 rounded-xl bg-white hover:bg-slate-100 disabled:opacity-45 text-xs font-semibold text-[#06080D] flex items-center justify-between transition-colors"
          >
            <span className="inline-flex items-center gap-2.5">
              <Play className="w-4 h-4 fill-current" />
              <span>{gameRunning ? 'Game Currently Running' : 'Launch Game'}</span>
            </span>
            <ControllerGlyph button="confirm" layout={layout} />
          </button>

          <form onSubmit={handleSaveAppId} className="space-y-1.5 pt-1">
            <label
              htmlFor="game-options-steam-appid"
              className="block text-[11px] font-medium uppercase tracking-wider text-slate-400"
            >
              Steam App ID (Optional)
            </label>
            <div className="flex items-center gap-2">
              <input
                id="game-options-steam-appid"
                type="text"
                data-focusable="true"
                data-vk-label="Steam App ID"
                value={steamAppIdDraft}
                onChange={(e) => setSteamAppIdDraft(e.target.value)}
                placeholder="e.g. 1091500"
                className="flex-1 h-10 px-3.5 rounded-xl bg-[#06080D] border border-white/15 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400/60"
              />
              <button
                type="submit"
                data-focusable="true"
                className="h-10 px-3.5 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/40 text-xs font-semibold text-sky-100 inline-flex items-center gap-1.5 transition-colors"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Save ID</span>
              </button>
            </div>
          </form>

          <div className="grid grid-cols-1 gap-2 pt-1">
            <button
              type="button"
              data-focusable="true"
              onClick={() => {
                audioEngine.playConfirm();
                onChangeCover();
              }}
              className="w-full h-10 px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-medium text-white flex items-center gap-2.5 transition-colors"
            >
              <ImagePlus className="w-4 h-4 text-sky-300" />
              <span>Change Cover Image</span>
            </button>

            <button
              type="button"
              data-focusable="true"
              onClick={() => {
                audioEngine.playConfirm();
                onChangeHero();
              }}
              className="w-full h-10 px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-medium text-white flex items-center gap-2.5 transition-colors"
            >
              <ImagePlus className="w-4 h-4 text-emerald-300" />
              <span>Change Background Art</span>
            </button>

            <button
              type="button"
              data-focusable="true"
              disabled={refreshingArt}
              onClick={() => {
                audioEngine.playConfirm();
                onRefreshArt();
              }}
              className="w-full h-10 px-4 rounded-xl bg-white/10 hover:bg-white/15 disabled:opacity-45 border border-white/15 text-xs font-medium text-white flex items-center gap-2.5 transition-colors"
            >
              {refreshingArt ? (
                <Loader2 className="w-4 h-4 text-sky-300 animate-spin" />
              ) : (
                <RefreshCw className="w-4 h-4 text-sky-300" />
              )}
              <span>
                {refreshingArt
                  ? 'Fetching SteamGridDB Artwork...'
                  : 'Refresh Artwork (SteamGridDB)'}
              </span>
            </button>

            <button
              type="button"
              data-focusable="true"
              onClick={() => {
                audioEngine.playConfirm();
                onTogglePin();
              }}
              className="w-full h-10 px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-medium text-white flex items-center gap-2.5 transition-colors"
            >
              {game.pinned ? (
                <PinOff className="w-4 h-4 text-amber-300" />
              ) : (
                <Pin className="w-4 h-4 text-amber-300" />
              )}
              <span>{game.pinned ? 'Unpin from Top' : 'Pin to Top'}</span>
            </button>

            {!confirmRemove ? (
              <button
                type="button"
                data-focusable="true"
                onClick={() => {
                  audioEngine.playNavigate();
                  setConfirmRemove(true);
                }}
                className="w-full h-10 px-4 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/35 text-xs font-semibold text-rose-200 flex items-center gap-2.5 transition-colors"
              >
                <Trash2 className="w-4 h-4" />
                <span>Remove Game from Library</span>
              </button>
            ) : (
              <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-400/45 space-y-2.5">
                <p className="text-xs text-rose-100">
                  Remove <span className="font-semibold">{game.title}</span> from your
                  AetherPlay showcase? Local game files are untouched.
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() => {
                      audioEngine.playBack();
                      setConfirmRemove(false);
                    }}
                    className="flex-1 h-9 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-medium text-white transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() => {
                      onRemoveGame();
                      onClose();
                    }}
                    className="flex-1 h-9 rounded-lg bg-rose-500 hover:bg-rose-400 text-xs font-semibold text-white transition-colors"
                  >
                    Confirm Remove
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="px-6 py-3 border-t border-white/10 bg-[#080B12] flex items-center justify-between text-xs text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <ControllerGlyph button="confirm" layout={layout} />
            <span>Confirm</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <ControllerGlyph button="back" layout={layout} />
            <span>Back</span>
          </span>
        </div>
      </div>
    </div>
  );
};
