import React, { useEffect, useState } from 'react';
import { Activity, Gamepad2, Keyboard, X } from 'lucide-react';
import { useControllerScopeActions } from '../context/ControllerContext';
import { audioEngine } from '../utils/audioEngine';
import { ControllerGlyph, GamepadLayout } from './ControllerGlyph';
import { ControllerTester } from './ControllerTester';

interface ControllerGuideModalProps {
  isOpen: boolean;
  connected: boolean;
  gamepadName: string | null;
  layout: GamepadLayout;
  initialTab?: 'tester' | 'shortcuts';
  onToggleLayout: () => void;
  onClose: () => void;
}

export const ControllerGuideModal: React.FC<ControllerGuideModalProps> = ({
  isOpen,
  connected,
  gamepadName,
  layout,
  initialTab = 'tester',
  onToggleLayout,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<'tester' | 'shortcuts'>(initialTab);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
    }
  }, [initialTab, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        audioEngine.playBack();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, onClose]);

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
      data-scope-id="controller-guide"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 pb-16 md:p-6 md:pb-16"
      role="dialog"
      aria-modal="true"
      aria-labelledby="controller-guide-title"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl rounded-2xl bg-[#0B0F18]/96 border border-white/15 shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
      >
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-white/10">
          <div className="flex items-center gap-3 min-w-0">
            <Gamepad2
              className={`w-5 h-5 shrink-0 ${
                connected ? 'text-emerald-400' : 'text-slate-400'
              }`}
            />
            <div className="min-w-0">
              <h2
                id="controller-guide-title"
                className="font-display text-lg font-semibold text-white truncate"
              >
                Controller Tester &amp; Guide
              </h2>
              <p className="text-xs text-slate-400 mt-0.5 truncate">
                {connected
                  ? gamepadName || 'Wireless / Pro Controller Connected'
                  : 'Connect any controller and press a button to test live inputs'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <div className="inline-flex items-center p-1 rounded-xl bg-[#06080D] border border-white/10">
              <button
                type="button"
                onClick={() => {
                  audioEngine.playNavigate();
                  setActiveTab('tester');
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  activeTab === 'tester'
                    ? 'bg-white text-[#06080D] font-semibold shadow-sm'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Activity className="w-3.5 h-3.5" />
                <span>Live Tester</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  audioEngine.playNavigate();
                  setActiveTab('shortcuts');
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  activeTab === 'shortcuts'
                    ? 'bg-white text-[#06080D] font-semibold shadow-sm'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Keyboard className="w-3.5 h-3.5" />
                <span>Shortcuts</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                audioEngine.playBack();
                onClose();
              }}
              aria-label="Close controller tester and guide"
              className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 p-6 space-y-5 overflow-y-auto launcher-scroll">
          {activeTab === 'tester' ? (
            <ControllerTester
              layout={layout}
              onToggleLayout={onToggleLayout}
              onCloseModal={onClose}
            />
          ) : (
            <>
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
                  onClick={() => {
                    audioEngine.playConfirm();
                    onToggleLayout();
                  }}
                  className="px-3.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium text-white transition-colors shrink-0"
                >
                  {layout === 'symbols'
                    ? 'Geometric Symbols (✕ ○ □ △)'
                    : 'Xbox (A B X Y)'}
                </button>
              </div>

              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Library Carousel &amp; Inspection
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <div className="flex items-center justify-between p-3 rounded-xl bg-[#06080D] border border-white/10">
                    <span className="text-slate-300">Browse Games / Sliders</span>
                    <span className="inline-flex items-center gap-1.5 text-slate-200">
                      <ControllerGlyph button="dpad" layout={layout} />
                      <span>/ Left Stick</span>
                    </span>
                  </div>
                  <div className="flex items-center justify-between p-3 rounded-xl bg-[#06080D] border border-white/10">
                    <span className="text-slate-300">3D Card Tilt &amp; Sheen</span>
                    <span className="inline-flex items-center gap-1.5 text-slate-200">
                      <ControllerGlyph button="rs" layout={layout} />
                      <span>Right Stick</span>
                    </span>
                  </div>
                  <div className="flex items-center justify-between p-3 rounded-xl bg-[#06080D] border border-white/10">
                    <span className="text-slate-300">Play / Confirm</span>
                    <ControllerGlyph button="confirm" layout={layout} />
                  </div>
                  <div className="flex items-center justify-between p-3 rounded-xl bg-[#06080D] border border-white/10">
                    <span className="text-slate-300">Back / Close Screen</span>
                    <ControllerGlyph button="back" layout={layout} />
                  </div>
                </div>
              </div>

              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Instant Global Console Shortcuts
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <div className="flex items-center justify-between p-3 rounded-xl bg-[#06080D] border border-white/10">
                    <span className="text-slate-300">Search Games &amp; .exe</span>
                    <ControllerGlyph button="y" layout={layout} />
                  </div>
                  <div className="flex items-center justify-between p-3 rounded-xl bg-[#06080D] border border-white/10">
                    <span className="text-slate-300">Add Game (.exe Picker)</span>
                    <ControllerGlyph button="x" layout={layout} />
                  </div>
                  <div className="flex items-center justify-between p-3 rounded-xl bg-[#06080D] border border-white/10">
                    <span className="text-slate-300">Open Friends Menu</span>
                    <ControllerGlyph button="select" layout={layout} />
                  </div>
                  <div className="flex items-center justify-between p-3 rounded-xl bg-[#06080D] border border-white/10">
                    <span className="text-slate-300">Open Settings Menu</span>
                    <ControllerGlyph button="start" layout={layout} />
                  </div>
                  <div className="flex items-center justify-between p-3 rounded-xl bg-[#06080D] border border-white/10">
                    <span className="text-slate-300">Prev / Next Game &amp; Tabs</span>
                    <span className="inline-flex items-center gap-1">
                      <ControllerGlyph button="lb" layout={layout} />
                      <ControllerGlyph button="rb" layout={layout} />
                    </span>
                  </div>
                  <div className="sm:col-span-2 flex items-center justify-between p-3 rounded-xl bg-[#06080D] border border-white/10">
                    <span className="text-slate-300">
                      In-Game Overlay (While Game Running)
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-slate-200">
                      <ControllerGlyph button="guide" layout={layout} />
                      <span>or</span>
                      <ControllerGlyph button="select" layout={layout} />
                      <span>+</span>
                      <ControllerGlyph button="start" layout={layout} />
                    </span>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>

        <div className="shrink-0 flex items-center justify-between gap-3 px-6 py-3.5 border-t border-white/10 bg-[#080B12]">
          <span className="inline-flex items-center gap-2 text-xs text-slate-400">
            {activeTab === 'tester' ? (
              <span>Press Esc or click Done to exit live tester</span>
            ) : (
              <>
                <ControllerGlyph button="back" layout={layout} />
                <span>Close</span>
              </>
            )}
          </span>
          <button
            type="button"
            onClick={() => {
              audioEngine.playConfirm();
              onClose();
            }}
            className="px-4 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium text-white transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
