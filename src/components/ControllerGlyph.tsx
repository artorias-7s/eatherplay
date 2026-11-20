import React from 'react';

export type GamepadLayout = 'xbox' | 'playstation';

export type ControllerButtonName =
  | 'confirm'
  | 'back'
  | 'x'
  | 'y'
  | 'lb'
  | 'rb'
  | 'dpad'
  | 'rs'
  | 'start'
  | 'select';

interface ControllerGlyphProps {
  button: ControllerButtonName;
  layout?: GamepadLayout;
  className?: string;
}

export const ControllerGlyph: React.FC<ControllerGlyphProps> = ({
  button,
  layout = 'xbox',
  className = '',
}) => {
  const isPS = layout === 'playstation';

  if (button === 'confirm') {
    return (
      <span
        aria-hidden="true"
        className={`inline-flex items-center justify-center w-4 h-4 rounded-full text-[10px] font-bold leading-none border shrink-0 ${
          isPS
            ? 'border-sky-400/60 text-sky-300 bg-sky-500/15'
            : 'border-emerald-400/60 text-emerald-300 bg-emerald-500/15'
        } ${className}`}
      >
        {isPS ? '✕' : 'A'}
      </span>
    );
  }

  if (button === 'back') {
    return (
      <span
        aria-hidden="true"
        className={`inline-flex items-center justify-center w-4 h-4 rounded-full text-[10px] font-bold leading-none border shrink-0 ${
          isPS
            ? 'border-rose-400/60 text-rose-300 bg-rose-500/15'
            : 'border-rose-400/60 text-rose-300 bg-rose-500/15'
        } ${className}`}
      >
        {isPS ? '○' : 'B'}
      </span>
    );
  }

  if (button === 'x') {
    return (
      <span
        aria-hidden="true"
        className={`inline-flex items-center justify-center w-4 h-4 rounded-full text-[10px] font-bold leading-none border shrink-0 ${
          isPS
            ? 'border-fuchsia-400/60 text-fuchsia-300 bg-fuchsia-500/15'
            : 'border-blue-400/60 text-blue-300 bg-blue-500/15'
        } ${className}`}
      >
        {isPS ? '□' : 'X'}
      </span>
    );
  }

  if (button === 'y') {
    return (
      <span
        aria-hidden="true"
        className={`inline-flex items-center justify-center w-4 h-4 rounded-full text-[10px] font-bold leading-none border shrink-0 ${
          isPS
            ? 'border-emerald-400/60 text-emerald-300 bg-emerald-500/15'
            : 'border-amber-400/60 text-amber-300 bg-amber-500/15'
        } ${className}`}
      >
        {isPS ? '△' : 'Y'}
      </span>
    );
  }

  const labelMap: Record<Exclude<ControllerButtonName, 'confirm' | 'back' | 'x' | 'y'>, string> = {
    lb: isPS ? 'L1' : 'LB',
    rb: isPS ? 'R1' : 'RB',
    dpad: 'D-Pad',
    rs: isPS ? 'R3' : 'RS',
    start: isPS ? 'Options' : 'Menu',
    select: isPS ? 'Create' : 'View',
  };

  return (
    <span
      aria-hidden="true"
      className={`inline-flex items-center justify-center px-1.5 h-4 rounded text-[9px] font-mono font-semibold leading-none border border-white/25 bg-white/10 text-slate-200 shrink-0 ${className}`}
    >
      {labelMap[button]}
    </span>
  );
};
