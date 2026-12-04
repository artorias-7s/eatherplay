import React, { useMemo } from 'react';
import { useController } from '../context/ControllerContext';
import { useLanguage } from '../context/LanguageContext';
import { ControllerButtonName, ControllerGlyph } from './ControllerGlyph';

export interface PromptHint {
  button: ControllerButtonName;
  label: string;
}

interface ControllerPromptBarProps {
  hints?: PromptHint[];
  hasSelectedGame?: boolean;
  gameRunning?: boolean;
  leftText?: string;
}

export const ControllerPromptBar: React.FC<ControllerPromptBarProps> = ({
  hints,
  hasSelectedGame = false,
  gameRunning = false,
  leftText,
}) => {
  const {
    layout,
    gamepadConnected,
    gamepadName,
    launcherZone,
    activeScope,
    activeScopeId,
    focusedControlKind,
  } = useController();
  const { t } = useLanguage();

  const resolvedHints = useMemo<PromptHint[]>(() => {
    if (hints && hints.length > 0 && activeScope === 'launcher' && launcherZone === 'carousel') {
      return hints;
    }

    if (activeScope === 'vk') {
      return [
        { button: 'confirm', label: 'Type' },
        { button: 'x', label: 'Backspace' },
        { button: 'y', label: 'Space' },
        { button: 'start', label: 'Done' },
        { button: 'back', label: 'Cancel' },
      ];
    }

    if (activeScope === 'select-picker') {
      return [
        { button: 'dpad', label: 'Choose' },
        { button: 'confirm', label: 'Apply' },
        { button: 'back', label: 'Cancel' },
      ];
    }

    if (activeScope === 'overlay') {
      return [
        { button: 'lb', label: 'Prev Module' },
        { button: 'rb', label: 'Next Module' },
        ...(focusedControlKind === 'range'
          ? [{ button: 'dpad' as const, label: 'Adjust Slider' }]
          : [{ button: 'confirm' as const, label: 'Select' }]),
        { button: 'back', label: 'Close Control Center' },
      ];
    }

    if (activeScope === 'profile-page') {
      return [
        { button: 'dpad', label: 'Navigate' },
        { button: 'lb', label: 'Prev Tab' },
        { button: 'rb', label: 'Next Tab' },
        {
          button: 'confirm',
          label: focusedControlKind === 'input' ? 'Edit Text' : 'Select',
        },
        { button: 'start', label: 'Settings' },
        { button: 'select', label: 'Friends' },
        { button: 'back', label: 'Close' },
      ];
    }

    if (activeScope === 'modal') {
      if (activeScopeId.startsWith('settings')) {
        return [
          { button: 'dpad', label: focusedControlKind === 'range' ? 'Adjust Value' : 'Navigate' },
          { button: 'lb', label: 'Prev Category' },
          { button: 'rb', label: 'Next Category' },
          { button: 'confirm', label: 'Toggle / Edit' },
          { button: 'back', label: 'Close' },
        ];
      }

      if (activeScopeId.startsWith('friends')) {
        return [
          { button: 'lb', label: 'Prev Tab' },
          { button: 'rb', label: 'Next Tab' },
          { button: 'y', label: 'View Profile' },
          { button: 'confirm', label: 'Open / Chat' },
          { button: 'back', label: 'Back' },
        ];
      }

      if (activeScopeId === 'screen-share-picker') {
        return [
          { button: 'confirm', label: 'Select Source' },
          { button: 'x', label: 'Refresh' },
          { button: 'back', label: 'Cancel' },
        ];
      }

      return [
        { button: 'dpad', label: focusedControlKind === 'range' ? 'Adjust Value' : 'Navigate' },
        { button: 'confirm', label: 'Select' },
        { button: 'back', label: 'Close' },
      ];
    }

    if (launcherZone === 'header') {
      return [
        { button: 'dpad', label: 'Header Nav' },
        { button: 'confirm', label: 'Open' },
        { button: 'select', label: 'Friends' },
        { button: 'start', label: 'Settings' },
        { button: 'back', label: 'Back to Games' },
      ];
    }

    if (launcherZone === 'footer') {
      return [
        { button: 'dpad', label: 'Actions' },
        { button: 'confirm', label: 'Activate' },
        { button: 'select', label: 'Friends' },
        { button: 'start', label: 'Settings' },
        { button: 'back', label: 'Back to Games' },
      ];
    }

    return [
      { button: 'confirm', label: hasSelectedGame ? 'Play' : 'Select' },
      { button: 'y', label: 'Search Games (.exe)' },
      { button: 'select', label: 'Friends' },
      { button: 'start', label: 'Settings' },
      ...(gameRunning ? [{ button: 'guide' as const, label: 'Overlay' }] : []),
    ];
  }, [
    activeScope,
    activeScopeId,
    focusedControlKind,
    gameRunning,
    hasSelectedGame,
    hints,
    launcherZone,
  ]);

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[72] px-[clamp(16px,2.5vw,44px)] pb-[clamp(10px,1.5vh,20px)] flex items-center justify-between gap-4">
      <div className="text-[clamp(11px,0.78vw,13px)] text-slate-300/80 truncate flex items-center gap-2">
        <span
          className={`inline-block w-2 h-2 rounded-full shrink-0 ${
            gamepadConnected
              ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]'
              : 'bg-slate-500'
          }`}
        />
        <span className="truncate">
          {leftText ||
            (gamepadConnected
              ? gamepadName || t('Wireless Controller Active')
              : t('Keyboard & Controller Ready'))}
        </span>
      </div>

      <div className="pointer-events-auto flex flex-wrap items-center gap-x-3.5 gap-y-1.5 px-4 py-2 rounded-full bg-[#0B101B]/90 border border-white/15 text-[clamp(11px,0.78vw,12px)] text-slate-200 shadow-2xl">
        {resolvedHints.map((h) => (
          <span
            key={`${h.button}-${h.label}`}
            className="inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <ControllerGlyph button={h.button} layout={layout} />
            <span>{t(h.label)}</span>
          </span>
        ))}
      </div>
    </div>
  );
};
