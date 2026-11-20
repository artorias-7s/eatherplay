import React from 'react';
import { Gamepad2, X } from 'lucide-react';
import { ControllerGlyph, GamepadLayout } from './ControllerGlyph';

interface ControllerGuideModalProps {
  isOpen: boolean;
  connected: boolean;
  gamepadName: string | null;
  layout: GamepadLayout;
  onToggleLayout: () => void;
  onClose: () => void;
}

export const ControllerGuideModal: React.FC<ControllerGuideModalProps> = ({
  isOpen,
  connected,
  gamepadName,
  layout,
  onToggleLayout,
  onClose,
}) => {
  if (!isOpen) return null;

  return (
    <div
      data-controller-scope="modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 md:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="controller-guide-title"
    >
      <div className="w-full max-w-xl rounded-2xl bg-[#0B0F18] border border-white/10 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/10">
          <div className="flex items-center gap-3">
            <Gamepad2
              className={`w-5 h-5 ${connected ? 'text-emerald-400' : 'text-slate-400'}`}
            />
            <div>
              <h2
                id="controller-guide-title"
                className="font-display text-lg font-semibold text-white"
              >
                Controller Controls
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                {connected
                  ? gamepadName || 'XInput / Standard Gamepad Connected'
                  : 'Connect a controller and press any button to activate'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close controller guide"
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5 max-h-[75vh] overflow-y-auto launcher-scroll">
          {/* Glyph Layout Switcher */}
          <div className="flex items-center justify-between gap-4 p-3.5 rounded-xl bg-[#06080D] border border-white/10">
            <div className="space-y-0.5">
              <p className="text-xs font-medium text-white">Button Prompt Style</p>
              <p className="text-xs text-slate-400">
                Auto-detected from hardware, or toggle manually
              </p>
            </div>
            <button
              type="button"
              onClick={onToggleLayout}
              className="px-3.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium text-white transition-colors shrink-0"
            >
              {layout === 'playstation' ? 'PlayStation (✕ ○ □ △)' : 'Xbox (A B X Y)'}
            </button>
          </div>

          {/* 3D Launcher Mappings */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Main Library Carousel
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <div className="flex items-center justify-between p-3 rounded-xl bg-[#06080D] border border-white/10">
                <span className="text-slate-300">Browse Games</span>
                <span className="inline-flex items-center gap-1.5 text-slate-200">
                  <ControllerGlyph button="dpad" layout={layout} />
                  <span>/ Left Stick</span>
                </span>
              </div>
              <div className="flex items-center justify-between p-3 rounded-xl bg-[#06080D] border border-white/10">
                <span className="text-slate-300">Inspect 3D Case</span>
                <span className="inline-flex items-center gap-1.5 text-slate-200">
                  <ControllerGlyph button="rs" layout={layout} />
                  <span>Right Stick</span>
                </span>
              </div>
              <div className="flex items-center justify-between p-3 rounded-xl bg-[#06080D] border border-white/10">
                <span className="text-slate-300">Launch Selected Game</span>
                <ControllerGlyph button="confirm" layout={layout} />
              </div>
              <div className="flex items-center justify-between p-3 rounded-xl bg-[#06080D] border border-white/10">
                <span className="text-slate-300">Reset Box Angle</span>
                <ControllerGlyph button="back" layout={layout} />
              </div>
              <div className="flex items-center justify-between p-3 rounded-xl bg-[#06080D] border border-white/10">
                <span className="text-slate-300">Switch Platform Tab</span>
                <span className="inline-flex items-center gap-1.5">
                  <ControllerGlyph button="lb" layout={layout} />
                  <ControllerGlyph button="rb" layout={layout} />
                </span>
              </div>
              <div className="flex items-center justify-between p-3 rounded-xl bg-[#06080D] border border-white/10">
                <span className="text-slate-300">Focus Header / Actions</span>
                <span className="text-slate-200 font-medium">D-Pad Up / Down</span>
              </div>
            </div>
          </div>

          {/* Quick Shortcuts & Menus */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Menus, Profiles & On-Screen Keyboard
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <div className="flex items-center justify-between p-3 rounded-xl bg-[#06080D] border border-white/10">
                <span className="text-slate-300">Background Music</span>
                <ControllerGlyph button="x" layout={layout} />
              </div>
              <div className="flex items-center justify-between p-3 rounded-xl bg-[#06080D] border border-white/10">
                <span className="text-slate-300">Settings & Emulators</span>
                <span className="inline-flex items-center gap-1.5">
                  <ControllerGlyph button="y" layout={layout} />
                  <span className="text-slate-500">/</span>
                  <ControllerGlyph button="start" layout={layout} />
                </span>
              </div>
              <div className="flex items-center justify-between p-3 rounded-xl bg-[#06080D] border border-white/10">
                <span className="text-slate-300">Player Profile & Stats</span>
                <ControllerGlyph button="select" layout={layout} />
              </div>
              <div className="flex items-center justify-between p-3 rounded-xl bg-[#06080D] border border-white/10">
                <span className="text-slate-300">Edit Text / Pick Option</span>
                <span className="inline-flex items-center gap-1.5 text-slate-200">
                  <ControllerGlyph button="confirm" layout={layout} />
                  <span>on field</span>
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 px-6 py-4 border-t border-white/10 bg-[#080B12]">
          <span className="inline-flex items-center gap-2 text-xs text-slate-400">
            <ControllerGlyph button="back" layout={layout} />
            <span>Close</span>
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium text-white transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
