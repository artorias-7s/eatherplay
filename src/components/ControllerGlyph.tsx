import React from 'react';

export type GamepadLayout = 'xbox' | 'symbols';

export type ControllerButtonName =
  | 'confirm'
  | 'back'
  | 'x'
  | 'y'
  | 'lb'
  | 'rb'
  | 'lt'
  | 'rt'
  | 'dpad'
  | 'rs'
  | 'start'
  | 'select'
  | 'guide';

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
  const isSymbols = layout === 'symbols';

  if (button === 'confirm') {
    return (
      <span
        aria-hidden="true"
        className={`inline-flex items-center justify-center w-4 h-4 rounded-full text-[10px] font-bold leading-none border shrink-0 ${
          isSymbols
            ? 'border-sky-400/60 text-sky-300 bg-sky-500/15'
            : 'border-emerald-400/60 text-emerald-300 bg-emerald-500/15'
        } ${className}`}
      >
        {isSymbols ? '✕' : 'A'}
      </span>
    );
  }

  if (button === 'back') {
    return (
      <span
        aria-hidden="true"
        className={`inline-flex items-center justify-center w-4 h-4 rounded-full text-[10px] font-bold leading-none border shrink-0 border-rose-400/60 text-rose-300 bg-rose-500/15 ${className}`}
      >
        {isSymbols ? '○' : 'B'}
      </span>
    );
  }

  if (button === 'x') {
    return (
      <span
        aria-hidden="true"
        className={`inline-flex items-center justify-center w-4 h-4 rounded-full text-[10px] font-bold leading-none border shrink-0 ${
          isSymbols
            ? 'border-fuchsia-400/60 text-fuchsia-300 bg-fuchsia-500/15'
            : 'border-blue-400/60 text-blue-300 bg-blue-500/15'
        } ${className}`}
      >
        {isSymbols ? '□' : 'X'}
      </span>
    );
  }

  if (button === 'y') {
    return (
      <span
        aria-hidden="true"
        className={`inline-flex items-center justify-center w-4 h-4 rounded-full text-[10px] font-bold leading-none border shrink-0 ${
          isSymbols
            ? 'border-emerald-400/60 text-emerald-300 bg-emerald-500/15'
            : 'border-amber-400/60 text-amber-300 bg-amber-500/15'
        } ${className}`}
      >
        {isSymbols ? '△' : 'Y'}
      </span>
    );
  }

  const labelMap: Record<
    Exclude<ControllerButtonName, 'confirm' | 'back' | 'x' | 'y'>,
    string
  > = {
    lb: isSymbols ? 'L1' : 'LB',
    rb: isSymbols ? 'R1' : 'RB',
    lt: isSymbols ? 'L2' : 'LT',
    rt: isSymbols ? 'R2' : 'RT',
    dpad: 'D-Pad',
    rs: isSymbols ? 'R3' : 'RS',
    start: isSymbols ? 'Options' : 'Menu',
    select: isSymbols ? 'Create' : 'View',
    guide: isSymbols ? 'Home' : 'Guide',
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
