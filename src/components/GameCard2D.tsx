import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Gamepad2, Play } from 'lucide-react';
import { ExeGame, ThemeId } from '../types/launcher';
import { CONSOLE_THEMES } from '../utils/themes';
import { useController } from '../context/ControllerContext';

export interface GameCard2DProps {
  game: ExeGame;
  themeId: ThemeId;
  isSelected: boolean;
  offsetFromCenter?: number;
  gameRunning?: boolean;
  onSelect: () => void;
  onLaunch: () => void;
}

const MAX_TILT_DEG = 9.5;
const POINTER_TILT_SCALE = 1;

function clampUnit(v: number): number {
  return Math.max(-1, Math.min(1, v));
}

const GameCard2DInner: React.FC<GameCard2DProps> = ({
  game,
  themeId,
  isSelected,
  offsetFromCenter = 0,
  gameRunning = false,
  onSelect,
  onLaunch,
}) => {
  const theme = CONSOLE_THEMES[themeId] || CONSOLE_THEMES['aether-white-gold'];
  const coverSrc = game.coverUrl || game.cover || game.boxArt || '';
  const [imgFailed, setImgFailed] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
  );

  const { rightStickRef, subscribeRightStick } = useController();

  const tiltStageRef = useRef<HTMLDivElement | null>(null);
  const ringRef = useRef<HTMLDivElement | null>(null);
  const sheenRef = useRef<HTMLDivElement | null>(null);
  const badgeLayerRef = useRef<HTMLDivElement | null>(null);
  const coverLayerRef = useRef<HTMLDivElement | null>(null);

  const stickTargetRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const pointerTargetRef = useRef<{ x: number; y: number; active: boolean }>({
    x: 0,
    y: 0,
    active: false,
  });
  const currentTiltRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const rafRef = useRef<number | null>(null);
  const lastFrameTimeRef = useRef<number>(0);

  const canTilt = isSelected && !gameRunning && !reducedMotion;

  useEffect(() => {
    setImgFailed(false);
  }, [coverSrc]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReducedMotion(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const applyTiltDom = useCallback(
    (nx: number, ny: number, elevated: boolean) => {
      const mag = Math.min(1, Math.hypot(nx, ny));
      const rotY = nx * MAX_TILT_DEG;
      const rotX = -ny * MAX_TILT_DEG;

      if (tiltStageRef.current) {
        tiltStageRef.current.style.transform = `perspective(1050px) rotateX(${rotX.toFixed(3)}deg) rotateY(${rotY.toFixed(3)}deg)`;
      }
      if (coverLayerRef.current) {
        coverLayerRef.current.style.transform = elevated
          ? `translate3d(${(-nx * 5.5).toFixed(2)}px, ${(-ny * 5.5).toFixed(2)}px, 0) scale3d(1.03, 1.03, 1)`
          : 'translate3d(0, 0, 0) scale3d(1, 1, 1)';
      }
      if (sheenRef.current) {
        sheenRef.current.style.transform = `translate3d(${(-nx * 24).toFixed(2)}%, ${(-ny * 24).toFixed(2)}%, 0)`;
        sheenRef.current.style.opacity = elevated ? (mag * 0.72).toFixed(3) : '0';
      }
      if (ringRef.current) {
        ringRef.current.style.transform = elevated
          ? `translate3d(0, 0, ${(6 + mag * 5).toFixed(2)}px)`
          : 'translate3d(0, 0, 0px)';
      }
      if (badgeLayerRef.current) {
        badgeLayerRef.current.style.transform = elevated
          ? `translate3d(${(nx * 4).toFixed(2)}px, ${(ny * 4).toFixed(2)}px, ${(16 + mag * 6).toFixed(2)}px)`
          : 'translate3d(0, 0, 0px)';
      }
    },
    [],
  );

  const stopLoop = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    lastFrameTimeRef.current = 0;
  }, []);

  const startTiltLoop = useCallback(() => {
    if (!canTilt || rafRef.current !== null) return;

    const step = (now: number) => {
      if (!canTilt) {
        stopLoop();
        return;
      }

      const prev = lastFrameTimeRef.current || now;
      const dt = Math.min(0.05, Math.max(0.004, (now - prev) / 1000));
      lastFrameTimeRef.current = now;

      const stick = stickTargetRef.current;
      const pointer = pointerTargetRef.current;
      const hasStick = Math.abs(stick.x) > 0.001 || Math.abs(stick.y) > 0.001;
      const targetX = hasStick ? stick.x : pointer.active ? pointer.x : 0;
      const targetY = hasStick ? stick.y : pointer.active ? pointer.y : 0;

      const alpha = 1 - Math.exp(-15 * dt);
      const curr = currentTiltRef.current;
      curr.x += (targetX - curr.x) * alpha;
      curr.y += (targetY - curr.y) * alpha;

      const settled =
        Math.abs(targetX) < 0.001 &&
        Math.abs(targetY) < 0.001 &&
        Math.abs(curr.x) < 0.0015 &&
        Math.abs(curr.y) < 0.0015;

      if (settled) {
        curr.x = 0;
        curr.y = 0;
        applyTiltDom(0, 0, true);
        stopLoop();
        return;
      }

      applyTiltDom(curr.x, curr.y, true);
      rafRef.current = requestAnimationFrame(step);
    };

    rafRef.current = requestAnimationFrame(step);
  }, [applyTiltDom, canTilt, stopLoop]);

  useEffect(() => {
    if (!canTilt) {
      stopLoop();
      stickTargetRef.current = { x: 0, y: 0 };
      pointerTargetRef.current = { x: 0, y: 0, active: false };
      currentTiltRef.current = { x: 0, y: 0 };
      applyTiltDom(0, 0, false);
      return;
    }

    const initialStick = rightStickRef.current;
    stickTargetRef.current = { x: initialStick.x, y: initialStick.y };
    applyTiltDom(currentTiltRef.current.x, currentTiltRef.current.y, true);
    if (
      Math.abs(initialStick.x) > 0.001 ||
      Math.abs(initialStick.y) > 0.001 ||
      pointerTargetRef.current.active
    ) {
      startTiltLoop();
    }

    const unsubscribe = subscribeRightStick((sx, sy) => {
      stickTargetRef.current = { x: sx, y: sy };
      startTiltLoop();
    });

    return () => {
      unsubscribe();
      stopLoop();
    };
  }, [applyTiltDom, canTilt, rightStickRef, startTiltLoop, stopLoop, subscribeRightStick]);

  const activeHighlight = isSelected || hovered;
  const sourceLabel =
    game.source === 'steam' ? 'Steam' : game.source === 'epic' ? 'Epic' : 'PC';

  const cardTransform = isSelected
    ? 'scale3d(1.12, 1.12, 1) translate3d(0, -8px, 0)'
    : hovered
      ? 'scale3d(0.98, 0.98, 1) translate3d(0, -2px, 0)'
      : 'scale3d(0.92, 0.92, 1) translate3d(0, 0, 0)';

  const cardOpacity = isSelected ? 1 : hovered ? 0.92 : 0.72;
  const cardZIndex = isSelected ? 20 : hovered ? 10 : 1;

  const clampedOffset = Math.max(-2, Math.min(2, offsetFromCenter));
  const coverParallaxX = isSelected ? 0 : -clampedOffset * 7;
  const coverTransform = isSelected
    ? hovered
      ? 'scale3d(1.04, 1.04, 1) translate3d(0, 0, 0)'
      : 'scale3d(1.01, 1.01, 1) translate3d(0, 0, 0)'
    : `scale3d(1.07, 1.07, 1) translate3d(${coverParallaxX}px, 0, 0)`;

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!canTilt) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = clampUnit(((e.clientX - rect.left) / rect.width) * 2 - 1);
    const ny = clampUnit(((e.clientY - rect.top) / rect.height) * 2 - 1);
    pointerTargetRef.current = {
      x: nx * POINTER_TILT_SCALE,
      y: ny * POINTER_TILT_SCALE,
      active: true,
    };
    startTiltLoop();
  };

  const handleMouseLeave = () => {
    setHovered(false);
    if (pointerTargetRef.current.active) {
      pointerTargetRef.current = { x: 0, y: 0, active: false };
      startTiltLoop();
    }
  };

  return (
    <div
      data-focusable="true"
      data-controller-focusable="true"
      role="button"
      tabIndex={0}
      aria-label={`${game.title} (${sourceLabel})`}
      aria-pressed={isSelected}
      onMouseEnter={() => setHovered(true)}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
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
      className="group relative shrink-0 w-[205px] sm:w-[235px] lg:w-[258px] aspect-[2/3] cursor-pointer select-none aether-spring-transition focus:outline-none"
    >
      <div
        ref={tiltStageRef}
        className="relative w-full h-full"
        style={{
          transformStyle: 'preserve-3d',
          transform: 'perspective(1050px) rotateX(0deg) rotateY(0deg)',
          willChange: canTilt ? 'transform' : undefined,
        }}
      >
        {!gameRunning && (
          <div
            aria-hidden="true"
            className={`aether-card-ambient-glow pointer-events-none absolute -inset-4 rounded-[34px] blur-2xl aether-opacity-transition ${
              activeHighlight ? 'opacity-90' : 'opacity-0'
            }`}
            style={{
              transform: 'translate3d(0, 0, -24px)',
              background: `radial-gradient(circle at 50% 45%, ${theme.accentHex}58, ${theme.secondaryHex}28 55%, transparent 78%)`,
            }}
          />
        )}

        <div
          className="relative w-full h-full rounded-[24px] p-[2px] bg-white/10"
          style={{ transformStyle: 'preserve-3d' }}
        >
          <div
            ref={ringRef}
            aria-hidden="true"
            className={`pointer-events-none absolute inset-0 rounded-[24px] aether-opacity-transition ${
              activeHighlight ? 'opacity-100' : 'opacity-0'
            }`}
            style={{
              transform: canTilt ? 'translate3d(0, 0, 8px)' : 'translate3d(0, 0, 0px)',
              ...(gameRunning
                ? { backgroundColor: theme.accentHex }
                : {
                    backgroundImage: `linear-gradient(125deg, ${theme.accentHex}, #ffffff, ${theme.secondaryHex}, ${theme.accentHex})`,
                    boxShadow: `0 22px 46px -14px rgba(0, 0, 0, 0.88), 0 0 26px ${theme.accentHex}48`,
                  }),
            }}
          />

          <div className="relative z-10 w-full h-full rounded-[22px] overflow-hidden bg-[#0B101B]">
            <div ref={coverLayerRef} className="w-full h-full">
              {coverSrc && !imgFailed ? (
                <img
                  src={coverSrc}
                  alt={game.title}
                  draggable={false}
                  referrerPolicy="no-referrer"
                  onError={() => setImgFailed(true)}
                  style={{ transform: coverTransform }}
                  className="w-full h-full object-cover aether-spring-transition"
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
            </div>

            {canTilt && (
              <div
                ref={sheenRef}
                aria-hidden="true"
                className="pointer-events-none absolute -inset-[45%] will-change-transform"
                style={{
                  opacity: 0,
                  background:
                    'radial-gradient(circle at 50% 50%, rgba(255,255,255,0.44) 0%, rgba(190,225,255,0.2) 26%, rgba(255,255,255,0.05) 48%, transparent 72%)',
                  mixBlendMode: 'screen',
                  transform: 'translate3d(0%, 0%, 0)',
                }}
              />
            )}

            {isSelected && !gameRunning && (
              <div
                key={`focus-sheen-${game.id}`}
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 overflow-hidden"
              >
                <div
                  className="aether-sheen-once absolute -inset-y-12 -left-1/2 w-1/2"
                  style={{
                    background:
                      'linear-gradient(105deg, transparent 10%, rgba(255,255,255,0.26) 48%, rgba(255,255,255,0.06) 62%, transparent 90%)',
                  }}
                />
              </div>
            )}

            <div
              className={`pointer-events-none absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-black/90 via-black/45 to-transparent aether-opacity-transition ${
                activeHighlight ? 'opacity-100' : 'opacity-80'
              }`}
            />
          </div>

          <div
            ref={badgeLayerRef}
            className="pointer-events-none absolute inset-x-[2px] bottom-[2px] z-20 p-3.5 flex items-end justify-between gap-2"
            style={{
              transform: canTilt ? 'translate3d(0, 0, 22px)' : 'translate3d(0, 0, 0px)',
            }}
          >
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
                className="pointer-events-auto shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 text-[11px] font-semibold text-[#06080D] shadow-lg transition-transform active:scale-95"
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

export const GameCard2D = React.memo(GameCard2DInner);
