import React, { useEffect, useState } from 'react';
import { Gamepad2, Play } from 'lucide-react';
import { ExeGame, ThemeId } from '../types/launcher';
import { CONSOLE_THEMES } from '../utils/themes';

export interface GameCard2DProps {
  game: ExeGame;
  themeId: ThemeId;
  isSelected: boolean;
  offsetFromCenter?: number;
  gameRunning?: boolean;
  onSelect: () => void;
  onLaunch: () => void;
}

export const GameCard2D: React.FC<GameCard2DProps> = ({
  game,
  themeId,
  isSelected,
  offsetFromCenter = 0,
  gameRunning = false,
  onSelect,
  onLaunch,
}) => {
  const theme = CONSOLE_THEMES[themeId] || CONSOLE_THEMES['ps5-white-gold'];
  const coverSrc = game.coverUrl || game.cover || game.boxArt || '';
  const [imgFailed, setImgFailed] = useState(false);
  const [hovered, setHovered] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [coverSrc]);

  const activeHighlight = isSelected || hovered;
  const sourceLabel =
    game.source === 'steam' ? 'Steam' : game.source === 'epic' ? 'Epic' : 'PC';

  // Staggered GPU-only card depth transform & opacity
  const cardTransform = isSelected
    ? 'scale3d(1.12, 1.12, 1) translate3d(0, -8px, 0)'
    : hovered
      ? 'scale3d(0.98, 0.98, 1) translate3d(0, -2px, 0)'
      : 'scale3d(0.92, 0.92, 1) translate3d(0, 0, 0)';

  const cardOpacity = isSelected ? 1 : hovered ? 0.92 : 0.72;
  const cardZIndex = isSelected ? 20 : hovered ? 10 : 1;

  // Subtle GPU-composited cover art parallax shift inside the card frame
  const clampedOffset = Math.max(-2, Math.min(2, offsetFromCenter));
  const coverParallaxX = isSelected ? 0 : -clampedOffset * 7;
  const coverTransform = isSelected
    ? hovered
      ? 'scale3d(1.04, 1.04, 1) translate3d(0, 0, 0)'
      : 'scale3d(1.01, 1.01, 1) translate3d(0, 0, 0)'
    : `scale3d(1.07, 1.07, 1) translate3d(${coverParallaxX}px, 0, 0)`;

  return (
    <div
      data-focusable="true"
      data-controller-focusable="true"
      role="button"
      tabIndex={0}
      aria-label={`${game.title} (${sourceLabel})`}
      aria-pressed={isSelected}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onClick={() => {
        if (isSelected) {
          onLaunch();
        } else {
          onSelect();
        }
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (isSelected) {
            onLaunch();
          } else {
            onSelect();
          }
        }
      }}
      style={{
        transform: cardTransform,
        opacity: cardOpacity,
        zIndex: cardZIndex,
      }}
      className="group relative shrink-0 w-[205px] sm:w-[235px] lg:w-[258px] aspect-[2/3] cursor-pointer select-none ps-spring-transition focus:outline-none"
    >
      {/* Soft Ambient Drop Glow Behind Focused / Hovered Card (opacity-only transition, disabled in Game-Active Standby) */}
      {!gameRunning && (
        <div
          aria-hidden="true"
          className={`ps-card-ambient-glow pointer-events-none absolute -inset-4 rounded-[34px] blur-2xl ps-opacity-transition ${
            activeHighlight ? 'opacity-90' : 'opacity-0'
          }`}
          style={{
            background: `radial-gradient(circle at 50% 45%, ${theme.accentHex}58, ${theme.secondaryHex}28 55%, transparent 78%)`,
          }}
        />
      )}

      {/* Luminous Theme-Colored Border Ring (opacity-only transition, zero animated box-shadow) */}
      <div className="relative w-full h-full rounded-[24px] p-[2px] bg-white/10">
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 rounded-[24px] ps-opacity-transition ${
            activeHighlight ? 'opacity-100' : 'opacity-0'
          }`}
          style={
            gameRunning
              ? { backgroundColor: theme.accentHex }
              : {
                  backgroundImage: `linear-gradient(125deg, ${theme.accentHex}, #ffffff, ${theme.secondaryHex}, ${theme.accentHex})`,
                  boxShadow: `0 22px 46px -14px rgba(0, 0, 0, 0.88), 0 0 26px ${theme.accentHex}48`,
                }
          }
        />

        {/* Sleek 2D Card Surface */}
        <div className="relative z-10 w-full h-full rounded-[22px] overflow-hidden bg-[#0B101B]">
          {coverSrc && !imgFailed ? (
            <img
              src={coverSrc}
              alt={game.title}
              draggable={false}
              onError={() => setImgFailed(true)}
              style={{ transform: coverTransform }}
              className="w-full h-full object-cover ps-spring-transition"
            />
          ) : (
            <div
              className="w-full h-full flex flex-col items-center justify-center p-5 text-center relative overflow-hidden"
              style={{
                background: `linear-gradient(155deg, ${theme.bgBaseHex} 0%, #141C2E 52%, #070A12 100%)`,
              }}
            >
              <div
                aria-hidden="true"
                className="absolute inset-0 opacity-35"
                style={{
                  background: `radial-gradient(circle at 50% 35%, ${theme.accentHex}40, transparent 68%)`,
                }}
              />
              <div className="relative z-10 w-14 h-14 rounded-2xl bg-white/10 border border-white/15 flex items-center justify-center mb-4">
                <Gamepad2 className="w-7 h-7 text-slate-100" />
              </div>
              <p className="relative z-10 font-display text-base font-semibold text-white line-clamp-3 leading-snug">
                {game.title}
              </p>
              <span className="relative z-10 mt-2 text-[10px] font-mono uppercase tracking-widest text-slate-400">
                {sourceLabel}
              </span>
            </div>
          )}

          {/* Automatic One-Shot Diagonal Glossy Light Sheen Sweep on Focus Lock */}
          {isSelected && !gameRunning && (
            <div
              key={`focus-sheen-${game.id}`}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 overflow-hidden"
            >
              <div
                className="ps-sheen-once absolute -inset-y-12 -left-1/2 w-1/2"
                style={{
                  background:
                    'linear-gradient(105deg, transparent 10%, rgba(255,255,255,0.26) 48%, rgba(255,255,255,0.06) 62%, transparent 90%)',
                }}
              />
            </div>
          )}

          {/* Soft Bottom Gradient Scrim + Metadata & Play CTA */}
          <div
            className={`pointer-events-none absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-black/90 via-black/45 to-transparent ps-opacity-transition ${
              activeHighlight ? 'opacity-100' : 'opacity-80'
            }`}
          />

          <div className="absolute inset-x-0 bottom-0 p-3.5 flex items-end justify-between gap-2">
            <div className="min-w-0">
              <span
                className={`inline-block px-2 py-0.5 rounded-md border border-white/15 text-[10px] font-semibold uppercase tracking-wider text-slate-100 ${
                  gameRunning ? 'bg-[#090D16]/95' : 'bg-black/60 backdrop-blur-md'
                }`}
              >
                {sourceLabel}
              </span>
              {!coverSrc || imgFailed ? null : (
                <p className="mt-1 text-xs font-semibold text-white truncate drop-shadow">
                  {game.title}
                </p>
              )}
            </div>

            {isSelected && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onLaunch();
                }}
                aria-label={
                  gameRunning ? `Switch warning for ${game.title}` : `Play ${game.title}`
                }
                className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 text-[11px] font-semibold text-[#06080D] shadow-lg transition-transform active:scale-95"
              >
                <Play className="w-3 h-3 fill-current" />
                <span>Play</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
