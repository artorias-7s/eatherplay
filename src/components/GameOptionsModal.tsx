import React, { useEffect, useState } from 'react';
import {
  Check,
  Cpu,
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
import { useLanguage } from '../context/LanguageContext';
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
  onRenameGame: (nextTitle: string) => void;
  onChangeCover: () => void;
  onChangeHero: () => void;
  onRefreshArt: () => void;
  onTogglePin: () => void;
  onSaveSteamAppId: (steamAppId: string) => void;
  onOpenEmulatorApp?: () => void;
  onRemoveGame: () => void;
}

export const GameOptionsModal: React.FC<GameOptionsModalProps> = ({
  isOpen,
  game,
  refreshingArt,
  gameRunning,
  onClose,
  onPlay,
  onRenameGame,
  onChangeCover,
  onChangeHero,
  onRefreshArt,
  onTogglePin,
  onSaveSteamAppId,
  onOpenEmulatorApp,
  onRemoveGame,
}) => {
  const { layout } = useController();
  const { t, tr } = useLanguage();
  const [titleDraft, setTitleDraft] = useState('');
  const [steamAppIdDraft, setSteamAppIdDraft] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);

  useEffect(() => {
    if (isOpen && game) {
      setTitleDraft(game.title || '');
      setSteamAppIdDraft(game.steamAppId ? String(game.steamAppId) : '');
      setConfirmRemove(false);
    }
  }, [game?.id, game?.steamAppId, game?.title, isOpen]);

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

  const isConsoleGame = game.source === 'ps3' || game.source === 'ps2';
  const sourceLabel =
    game.source === 'steam'
      ? t('Steam Title')
      : game.source === 'epic'
        ? t('Epic Games Title')
        : game.source === 'ps3'
          ? tr('PS3 Backup · RPCS3', 'Jeu PS3 · RPCS3')
          : game.source === 'ps2'
            ? tr('PS2 Disc · PCSX2', 'Jeu PS2 · PCSX2')
            : t('PC Executable');

  const trimmedTitle = titleDraft.trim();
  const canSaveTitle =
    trimmedTitle.length > 0 && trimmedTitle !== game.title.trim();

  const handleSaveTitle = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSaveTitle) return;
    audioEngine.playConfirm();
    onRenameGame(trimmedTitle.slice(0, 120));
  };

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
        className="w-full max-w-md max-h-[88vh] flex flex-col rounded-2xl bg-[#0B0F18]/98 border border-white/15 shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-white/10 shrink-0">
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
                {sourceLabel} · {game.playtimeHours.toFixed(1)} h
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
            aria-label={t('Close')}
            className="p-2 rounded-xl bg-white/5 hover:bg-white/15 text-slate-300 hover:text-white transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3 overflow-y-auto launcher-scroll flex-1 min-h-0">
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
            className="w-full min-h-11 py-2 px-4 rounded-xl bg-white hover:bg-slate-100 disabled:opacity-45 text-xs font-semibold text-[#06080D] flex items-center justify-between gap-2 transition-colors"
          >
            <span className="inline-flex items-center gap-2.5 min-w-0">
              <Play className="w-4 h-4 fill-current shrink-0" />
              <span className="truncate">{gameRunning ? t('Game Currently Running') : t('Launch Game')}</span>
            </span>
            <ControllerGlyph button="confirm" layout={layout} />
          </button>

          <form onSubmit={handleSaveTitle} className="space-y-1.5 pt-1">
            <label
              htmlFor="game-options-title-input"
              className="block text-[11px] font-medium uppercase tracking-wider text-slate-400"
            >
              {tr('Game Name', 'Nom du jeu')}
            </label>
            <div className="flex items-center gap-2">
              <input
                id="game-options-title-input"
                type="text"
                maxLength={120}
                data-focusable="true"
                data-vk-label={tr('Game Name', 'Nom du jeu')}
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                placeholder={tr('Enter custom game title...', 'Saisir le nom du jeu...')}
                className="flex-1 min-w-0 h-10 px-3.5 rounded-xl bg-[#06080D] border border-white/15 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400/60"
              />
              <button
                type="submit"
                disabled={!canSaveTitle}
                data-focusable="true"
                className="h-10 px-3.5 rounded-xl bg-white/12 hover:bg-white/20 disabled:opacity-40 border border-white/20 text-xs font-semibold text-white inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap transition-colors"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{t('Save')}</span>
              </button>
            </div>
          </form>

          <form onSubmit={handleSaveAppId} className="space-y-1.5 pt-1">
            <label
              htmlFor="game-options-steam-appid"
              className="block text-[11px] font-medium uppercase tracking-wider text-slate-400"
            >
              {t('Steam App ID (Optional)')}
            </label>
            <div className="flex items-center gap-2">
              <input
                id="game-options-steam-appid"
                type="text"
                data-focusable="true"
                data-vk-label="Steam App ID"
                value={steamAppIdDraft}
                onChange={(e) => setSteamAppIdDraft(e.target.value)}
                placeholder={tr('e.g. 1091500', 'ex. 1091500')}
                className="flex-1 min-w-0 h-10 px-3.5 rounded-xl bg-[#06080D] border border-white/15 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400/60"
              />
              <button
                type="submit"
                data-focusable="true"
                className="h-10 px-3.5 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/40 text-xs font-semibold text-sky-100 inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap transition-colors"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{t('Save ID')}</span>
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
              className="w-full min-h-10 py-2 px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-medium text-white flex items-center gap-2.5 text-left transition-colors"
            >
              <ImagePlus className="w-4 h-4 text-sky-300 shrink-0" />
              <span>{t('Change Cover Image')}</span>
            </button>

            <button
              type="button"
              data-focusable="true"
              onClick={() => {
                audioEngine.playConfirm();
                onChangeHero();
              }}
              className="w-full min-h-10 py-2 px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-medium text-white flex items-center gap-2.5 text-left transition-colors"
            >
              <ImagePlus className="w-4 h-4 text-emerald-300 shrink-0" />
              <span>{t('Change Background Art')}</span>
            </button>

            <button
              type="button"
              data-focusable="true"
              disabled={refreshingArt}
              onClick={() => {
                audioEngine.playConfirm();
                onRefreshArt();
              }}
              className="w-full min-h-10 py-2 px-4 rounded-xl bg-white/10 hover:bg-white/15 disabled:opacity-45 border border-white/15 text-xs font-medium text-white flex items-center gap-2.5 text-left transition-colors"
            >
              {refreshingArt ? (
                <Loader2 className="w-4 h-4 text-sky-300 animate-spin shrink-0" />
              ) : (
                <RefreshCw className="w-4 h-4 text-sky-300 shrink-0" />
              )}
              <span>
                {refreshingArt
                  ? t('Fetching SteamGridDB Artwork...')
                  : t('Refresh Artwork (SteamGridDB)')}
              </span>
            </button>

            <button
              type="button"
              data-focusable="true"
              onClick={() => {
                audioEngine.playConfirm();
                onTogglePin();
              }}
              className="w-full min-h-10 py-2 px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-medium text-white flex items-center gap-2.5 text-left transition-colors"
            >
              {game.pinned ? (
                <PinOff className="w-4 h-4 text-amber-300 shrink-0" />
              ) : (
                <Pin className="w-4 h-4 text-amber-300 shrink-0" />
              )}
              <span>{game.pinned ? t('Unpin from Top') : t('Pin to Top')}</span>
            </button>

            {isConsoleGame && onOpenEmulatorApp && (
              <button
                type="button"
                data-focusable="true"
                onClick={() => {
                  audioEngine.playConfirm();
                  onClose();
                  onOpenEmulatorApp();
                }}
                className="w-full min-h-10 py-2 px-4 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/35 text-xs font-medium text-amber-100 flex items-center gap-2.5 text-left transition-colors"
              >
                <Cpu className="w-4 h-4 text-amber-300 shrink-0" />
                <span>
                  {game.source === 'ps3'
                    ? tr('Open RPCS3 Emulator Settings', 'Ouvrir les paramètres RPCS3')
                    : tr('Open PCSX2 Emulator Settings', 'Ouvrir les paramètres PCSX2')}
                </span>
              </button>
            )}

            {!confirmRemove ? (
              <button
                type="button"
                data-focusable="true"
                onClick={() => {
                  audioEngine.playNavigate();
                  setConfirmRemove(true);
                }}
                className="w-full min-h-10 py-2 px-4 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/35 text-xs font-semibold text-rose-200 flex items-center gap-2.5 text-left transition-colors"
              >
                <Trash2 className="w-4 h-4 shrink-0" />
                <span>{t('Remove Game from Library')}</span>
              </button>
            ) : (
              <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-400/45 space-y-2.5">
                <p className="text-xs text-rose-100">
                  {tr('Remove ', 'Retirer ')}
                  <span className="font-semibold">{game.title}</span>
                  {tr(
                    ' from your AetherPlay showcase? Local game files are untouched.',
                    ' de votre vitrine AetherPlay ? Les fichiers locaux du jeu ne seront pas supprimés.',
                  )}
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
                    {t('Cancel')}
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
                    {t('Confirm Remove')}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="px-6 py-3 border-t border-white/10 bg-[#080B12] flex items-center justify-between text-xs text-slate-400 shrink-0">
          <span className="inline-flex items-center gap-1.5">
            <ControllerGlyph button="confirm" layout={layout} />
            <span>{t('Confirm')}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <ControllerGlyph button="back" layout={layout} />
            <span>{t('Back')}</span>
          </span>
        </div>
      </div>
    </div>
  );
};
