import React, { useRef } from 'react';
import { Check, Music, Upload, Volume2, VolumeX, X } from 'lucide-react';
import { useController, useControllerScopeActions } from '../context/ControllerContext';
import { MusicTrackPreset } from '../types/launcher';
import { MUSIC_PRESET_LABELS } from '../utils/soundEffects';
import { ControllerGlyph } from './ControllerGlyph';

interface MusicPickerModalProps {
  isOpen: boolean;
  activePreset: MusicTrackPreset;
  customTrackName: string | null;
  soundEnabled: boolean;
  onClose: () => void;
  onSelectPreset: (preset: Exclude<MusicTrackPreset, 'custom'>) => void;
  onUploadCustomTrack: (file: File) => void;
  onToggleSound: () => void;
}

const PRESET_ORDER: Exclude<MusicTrackPreset, 'custom'>[] = [
  'ambient',
  'synthwave',
  'lofi',
  'orchestral',
];

export const MusicPickerModal: React.FC<MusicPickerModalProps> = ({
  isOpen,
  activePreset,
  customTrackName,
  soundEnabled,
  onClose,
  onSelectPreset,
  onUploadCustomTrack,
  onToggleSound,
}) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const { layout } = useController();

  useControllerScopeActions(
    'modal',
    {
      onBack: onClose,
    },
    isOpen,
  );

  if (!isOpen) return null;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    onUploadCustomTrack(file);
  };

  return (
    <div
      data-controller-scope="modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 md:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="music-picker-title"
    >
      <div className="w-full max-w-md rounded-2xl bg-[#0B0F18] border border-white/10 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/10">
          <div className="flex items-center gap-2.5">
            <Music className="w-4 h-4 text-blue-400" />
            <h2
              id="music-picker-title"
              className="font-display text-lg font-semibold text-white"
            >
              Background Music
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close music selector"
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {/* Mute / Unmute Toggle */}
          <div className="flex items-center justify-between p-3.5 rounded-xl bg-[#06080D] border border-white/10">
            <div className="flex items-center gap-2.5">
              {soundEnabled ? (
                <Volume2 className="w-4 h-4 text-blue-400" />
              ) : (
                <VolumeX className="w-4 h-4 text-slate-500" />
              )}
              <span className="text-xs font-medium text-slate-200">
                {soundEnabled ? 'Music & UI Audio Active' : 'Audio Muted'}
              </span>
            </div>
            <button
              type="button"
              onClick={onToggleSound}
              className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium text-white transition-colors"
            >
              {soundEnabled ? 'Mute' : 'Unmute'}
            </button>
          </div>

          {/* Built-in Console Presets */}
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Console Soundtrack Presets
            </p>
            {PRESET_ORDER.map((presetId) => {
              const meta = MUSIC_PRESET_LABELS[presetId];
              const selected = activePreset === presetId;
              return (
                <button
                  key={presetId}
                  type="button"
                  data-controller-default={selected ? 'true' : undefined}
                  onClick={() => onSelectPreset(presetId)}
                  className={`w-full text-left p-3.5 rounded-xl border transition-colors flex items-center justify-between gap-3 ${
                    selected
                      ? 'bg-white/10 border-white/30'
                      : 'bg-[#06080D] border-white/10 hover:border-white/20'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-white">{meta.title}</p>
                    <p className="text-xs text-slate-400 truncate">{meta.subtitle}</p>
                  </div>
                  {selected && <Check className="w-4 h-4 text-blue-400 shrink-0" />}
                </button>
              );
            })}
          </div>

          {/* Custom Audio Upload */}
          <div className="pt-2 border-t border-white/10 space-y-2.5">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Custom Audio Track
            </p>
            <input
              ref={fileRef}
              type="file"
              accept="audio/*"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className={`w-full p-3.5 rounded-xl border transition-colors flex items-center justify-between gap-3 ${
                activePreset === 'custom'
                  ? 'bg-white/10 border-white/30'
                  : 'bg-[#06080D] border-dashed border-white/20 hover:border-white/35'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <Upload className="w-4 h-4 text-blue-400 shrink-0" />
                <div className="text-left min-w-0">
                  <p className="text-sm font-medium text-white truncate">
                    {activePreset === 'custom' && customTrackName
                      ? customTrackName
                      : 'Upload Custom Track (.mp3, .wav, .ogg)'}
                  </p>
                  <p className="text-xs text-slate-400">
                    Loops automatically in the main menu
                  </p>
                </div>
              </div>
              {activePreset === 'custom' && (
                <Check className="w-4 h-4 text-blue-400 shrink-0" />
              )}
            </button>
          </div>
        </div>

        <div className="px-6 py-3.5 border-t border-white/10 bg-[#080B12] flex items-center justify-between text-xs text-slate-400">
          <div className="flex items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <ControllerGlyph button="confirm" layout={layout} />
              <span>Select</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <ControllerGlyph button="back" layout={layout} />
              <span>Close</span>
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg text-xs font-medium text-slate-300 hover:text-white hover:bg-white/5 transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
