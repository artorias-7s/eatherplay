import React from 'react';
import { FolderPlus, ScanSearch, X } from 'lucide-react';
import { useController, useControllerScopeActions } from '../context/ControllerContext';
import { ControllerGlyph } from './ControllerGlyph';

interface AddGameModalProps {
  isOpen: boolean;
  scanningGames: boolean;
  onClose: () => void;
  onPickExe: () => void;
  onScanInstalled: () => void;
}

export const AddGameModal: React.FC<AddGameModalProps> = ({
  isOpen,
  scanningGames,
  onClose,
  onPickExe,
  onScanInstalled,
}) => {
  const { layout } = useController();

  useControllerScopeActions(
    'modal',
    {
      onBack: onClose,
    },
    isOpen,
  );

  if (!isOpen) return null;

  return (
    <div
      data-controller-scope="modal"
      data-scope-id="add-game-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-game-modal-title"
    >
      <div className="w-full max-w-md rounded-2xl bg-[#0B0F18]/95 border border-white/15 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/10">
          <div>
            <h2
              id="add-game-modal-title"
              className="font-display text-lg font-semibold text-white"
            >
              Add to Library
            </h2>
            <p className="text-xs text-slate-400">
              Select a Windows executable or auto-scan Steam &amp; Epic Games
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Add Game dialog"
            className="p-2 rounded-xl bg-white/5 hover:bg-white/15 text-slate-300 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3">
          <button
            type="button"
            data-controller-default="true"
            onClick={() => {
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
                Browse for any Windows .exe and fetch 3D cover art
              </p>
            </div>
          </button>

          <button
            type="button"
            disabled={scanningGames}
            onClick={() => {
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

        <div className="px-6 py-3 border-t border-white/10 bg-[#080B12] flex items-center justify-between text-xs text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <ControllerGlyph button="confirm" layout={layout} />
            <span>Select</span>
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
