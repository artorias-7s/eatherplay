import React from 'react';
import { useController } from '../context/ControllerContext';
import { ControllerButtonName, ControllerGlyph } from './ControllerGlyph';

export interface PromptHint {
  button: ControllerButtonName;
  label: string;
}

interface ControllerPromptBarProps {
  hints: PromptHint[];
  leftText?: string;
}

export const ControllerPromptBar: React.FC<ControllerPromptBarProps> = ({
  hints,
  leftText,
}) => {
  const { layout, gamepadConnected, gamepadName } = useController();

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 px-[clamp(16px,2.5vw,44px)] pb-[clamp(12px,1.8vh,22px)] flex items-center justify-between gap-4">
      <div className="text-[clamp(11px,0.78vw,13px)] text-slate-300/75 truncate">
        {leftText || (gamepadConnected ? gamepadName || 'Controller Active' : 'Keyboard & Controller Ready')}
      </div>

      <div className="pointer-events-auto flex flex-wrap items-center gap-x-4 gap-y-1.5 px-4 py-2 rounded-full bg-black/45 backdrop-blur-md border border-white/10 text-[clamp(11px,0.78vw,13px)] text-slate-200 shadow-lg">
        {hints.map((h) => (
          <span
            key={`${h.button}-${h.label}`}
            className="inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <ControllerGlyph button={h.button} layout={layout} />
            <span>{h.label}</span>
          </span>
        ))}
      </div>
    </div>
  );
};
