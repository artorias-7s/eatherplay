import React from 'react';
import { Gamepad2, X } from 'lucide-react';
import { useControllerScopeActions } from '../context/ControllerContext';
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 md:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="controller-guide-title"
    >
      <div className="w-full max-w-xl rounded-2xl bg-[#0B0F18]/95 border border-white/15 shadow-2xl overflow-hidden">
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
                  ? gamepadName || 'XInput / DualSense Gamepad Connected'
                  : 'Connect any controller and press a button to activate'}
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
          <div className="flex items-center justify-between gap-4 p-3.5 rounded-xl bg-[#06080D] border border-white/10">
            <div className="space-y-0.5">
              <p className="text-xs font-medium text-white">Button Prompt Style</p>
              <p className="text-xs text-slate-400">
                Auto-detected from hardware, or switch manually
              </p>
            </div>
            <button
              type="button"
              data-controller-default="true"
              onClick={onToggleLayout}
              className="px-3.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium text-white transition-colors shrink-0"
            >
              {layout === 'playstation' ? 'PlayStation (✕ ○ □ △)' : 'Xbox (A B X Y)'}
            </button>
          </div>

          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Main 3D Showcase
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
                <span className="text-slate-300">Launch Selected .exe</span>
                <ControllerGlyph button="confirm" layout={layout} />
              </div>
              <div className="flex items-center justify-between p-3 rounded-xl bg-[#06080D] border border-white/10">
                <span className="text-slate-300">Reset Box Angle</span>
                <ControllerGlyph button="back" layout={layout} />
              </div>
              <div className="flex items-center justify-between p-3 rounded-xl bg-[#06080D] border border-white/10">
                <span className="text-slate-300">Add .exe / Scan Games</span>
                <ControllerGlyph button="x" layout={layout} />
              </div>
              <div className="flex items-center justify-between p-3 rounded-xl bg-[#06080D] border border-white/10">
                <span className="text-slate-300">Aether Profile &amp; Trophies</span>
                <ControllerGlyph button="y" layout={layout} />
              </div>
            </div>
          </div>

          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Sidebars, Chat &amp; In-Game Overlay
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <div className="flex items-center justify-between p-3 rounded-xl bg-[#06080D] border border-white/10">
                <span className="text-slate-300">Toggle Friends &amp; Chat</span>
                <ControllerGlyph button="select" layout={layout} />
              </div>
              <div className="flex items-center justify-between p-3 rounded-xl bg-[#06080D] border border-white/10">
                <span className="text-slate-300">Toggle Settings Sidebar</span>
                <ControllerGlyph button="start" layout={layout} />
              </div>
              <div className="flex items-center justify-between p-3 rounded-xl bg-[#06080D] border border-white/10">
                <span className="text-slate-300">Switch Panel Tabs</span>
                <span className="inline-flex items-center gap-1">
                  <ControllerGlyph button="lb" layout={layout} />
                  <ControllerGlyph button="rb" layout={layout} />
                </span>
              </div>
              <div className="flex items-center justify-between p-3 rounded-xl bg-[#06080D] border border-white/10">
                <span className="text-slate-300">In-Game Overlay (Active Game)</span>
                <ControllerGlyph button="guide" layout={layout} />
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
