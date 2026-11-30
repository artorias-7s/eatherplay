import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Gamepad2, Play } from 'lucide-react';
import { ExeGame, ThemeId } from '../types/launcher';
import { CONSOLE_THEMES } from '../utils/themes';
import { useController } from '../context/ControllerContext';

export interface GameCard2DProps {
  game: ExeGame;
  index: number;
  themeId: ThemeId;
  isSelected: boolean;
  navDirection?: 1 | -1;
  visualOffset?: number;
  eagerImage?: boolean;
  gameRunning?: boolean;
  onSelectIndex: (index: number) => void;
  onLaunch: () => void;
}

const MAX_TILT_DEG = 12.5;
const POINTER_TILT_SCALE = 1;

function clampUnit(v: number): number {
  return Math.max(-1, Math.min(1, v));
}

interface TiltDomRefs {
  tiltStageRef: React.RefObject<HTMLDivElement | null>;
  ringRef: React.RefObject<HTMLDivElement | null>;
  sheenRef: React.RefObject<HTMLDivElement | null>;
  badgeLayerRef: React.RefObject<HTMLDivElement | null>;
  coverLayerRef: React.RefObject<HTMLDivElement | null>;
  pointerTargetRef: React.MutableRefObject<{ x: number; y: number; active: boolean }>;
  startLoopRef: React.MutableRefObject<(() => void) | null>;
}

const SelectedCardTiltRig: React.FC<TiltDomRefs> = ({
  tiltStageRef,
  ringRef,
  sheenRef,
  badgeLayerRef,
  coverLayerRef,
  pointerTargetRef,
  startLoopRef,
}) => {
  const { activeScope, launcherZone, rightStickRef, subscribeRightStick } =
    useController();
  const carouselStickActive =
    activeScope === 'launcher' && launcherZone === 'carousel';

  const [reducedMotion, setReducedMotion] = useState(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
  );

  const stickTargetRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const currentTiltRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const rafRef = useRef<number | null>(null);
  const lastFrameTimeRef = useRef<number>(0);

  const allowAmbientFloat = !reducedMotion;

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
        tiltStageRef.current.style.transform = elevated
          ? `perspective(1050px) rotateX(${rotX.toFixed(3)}deg) rotateY(${rotY.toFixed(3)}deg)`
          : 'none';
      }
      if (coverLayerRef.current) {
        coverLayerRef.current.style.transform = elevated
          ? `translate3d(${(-nx * 5).toFixed(2)}px, ${(-ny * 5).toFixed(2)}px, 0) scale3d(1.03, 1.03, 1)`
          : 'none';
      }
      if (sheenRef.current) {
        sheenRef.current.style.transform = `translate3d(${(-nx * 24).toFixed(2)}%, ${(-ny * 24).toFixed(2)}%, 0)`;
        sheenRef.current.style.opacity = elevated ? (0.08 + mag * 0.6).toFixed(3) : '0';
      }
      if (ringRef.current) {
        ringRef.current.style.transform = elevated
          ? `translate3d(0, 0, ${(2 + mag * 2).toFixed(2)}px)`
          : 'none';
      }
      if (badgeLayerRef.current) {
        badgeLayerRef.current.style.transform = elevated
          ? `translate3d(${(nx * 5).toFixed(2)}px, ${(ny * 5).toFixed(2)}px, ${(18 + mag * 8).toFixed(2)}px)`
          : 'none';
      }
    },
    [badgeLayerRef, coverLayerRef, ringRef, sheenRef, tiltStageRef],
  );

  const stopLoop = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    lastFrameTimeRef.current = 0;
  }, []);

  const startTiltLoop = useCallback(() => {
    if (rafRef.current !== null) return;

    const step = (now: number) => {
      if (typeof document !== 'undefined' && document.hidden) {
        stopLoop();
        return;
      }

      const prev = lastFrameTimeRef.current || now;
      const dt = Math.min(0.05, Math.max(0.004, (now - prev) / 1000));
      lastFrameTimeRef.current = now;

      const stick = stickTargetRef.current;
      const pointer = pointerTargetRef.current;
      const hasStick = Math.abs(stick.x) > 0.001 || Math.abs(stick.y) > 0.001;

      let targetX = 0;
      let targetY = 0;
      if (hasStick) {
        targetX = stick.x;
        targetY = stick.y;
      } else if (pointer.active) {
        targetX = pointer.x;
        targetY = pointer.y;
      } else if (allowAmbientFloat) {
        const t = now * 0.0011;
        targetX = Math.sin(t) * 0.16;
        targetY = Math.cos(t * 0.82) * 0.11;
      }

      const alpha = 1 - Math.exp(-15 * dt);
      const curr = currentTiltRef.current;
      curr.x += (targetX - curr.x) * alpha;
      curr.y += (targetY - curr.y) * alpha;

      const settled =
        !allowAmbientFloat &&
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
  }, [allowAmbientFloat, applyTiltDom, pointerTargetRef, stopLoop]);

  useEffect(() => {
    startLoopRef.current = startTiltLoop;
    const initialStick = carouselStickActive
      ? rightStickRef.current
      : { x: 0, y: 0 };
    stickTargetRef.current = { x: initialStick.x, y: initialStick.y };
    applyTiltDom(currentTiltRef.current.x, currentTiltRef.current.y, true);

    if (
      allowAmbientFloat ||
      Math.abs(initialStick.x) > 0.001 ||
      Math.abs(initialStick.y) > 0.001 ||
      pointerTargetRef.current.active
    ) {
      startTiltLoop();
    }

    const unsubscribe = subscribeRightStick((sx, sy) => {
      stickTargetRef.current = carouselStickActive
        ? { x: sx, y: sy }
        : { x: 0, y: 0 };
      startTiltLoop();
    });

    const onVisibilityChange = () => {
      if (!document.hidden) {
        startTiltLoop();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      startLoopRef.current = null;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      unsubscribe();
      stopLoop();
      stickTargetRef.current = { x: 0, y: 0 };
      pointerTargetRef.current = { x: 0, y: 0, active: false };
      currentTiltRef.current = { x: 0, y: 0 };
      applyTiltDom(0, 0, false);
    };
  }, [
    allowAmbientFloat,
    applyTiltDom,
    carouselStickActive,
    pointerTargetRef,
    rightStickRef,
    startLoopRef,
    startTiltLoop,
    stopLoop,
    subscribeRightStick,
  ]);

  return null;
};

const GameCard2DInner: React.FC<GameCard2DProps> = ({
  game,
  index,
  themeId,
  isSelected,
  navDirection = 1,
  visualOffset = 0,
  eagerImage = true,
  gameRunning = false,
  onSelectIndex,
  onLaunch,
}) => {
  const theme = CONSOLE_THEMES[themeId] || CONSOLE_THEMES['aether-white-gold'];
  const coverSrc = game.coverUrl || game.cover || game.boxArt || '';
  const [imgFailed, setImgFailed] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [switchPulse, setSwitchPulse] = useState<{ key: number; dir: 1 | -1 } | null>(
    null,
  );

  const prevSelectedRef = useRef(isSelected);
  const tiltStageRef = useRef<HTMLDivElement | null>(null);
  const ringRef = useRef<HTMLDivElement | null>(null);
  const sheenRef = useRef<HTMLDivElement | null>(null);
  const badgeLayerRef = useRef<HTMLDivElement | null>(null);
  const coverLayerRef = useRef<HTMLDivElement | null>(null);
  const pointerTargetRef = useRef<{ x: number; y: number; active: boolean }>({
    x: 0,
    y: 0,
    active: false,
  });
  const startLoopRef = useRef<(() => void) | null>(null);

  const canTilt = isSelected && !gameRunning;

  useEffect(() => {
    setImgFailed(false);
  }, [coverSrc]);

  useEffect(() => {
    if (isSelected && !prevSelectedRef.current && !gameRunning) {
      setSwitchPulse((prev) => ({
        key: (prev?.key ?? 0) + 1,
        dir: navDirection,
      }));
    } else if (!isSelected && switchPulse !== null) {
      setSwitchPulse(null);
    }
    prevSelectedRef.current = isSelected;
  }, [gameRunning, isSelected, navDirection, switchPulse]);

  const activeHighlight = isSelected || hovered;
  const sourceLabel =
    game.source === 'steam' ? 'Steam' : game.source === 'epic' ? 'Epic' : 'PC';

  const clampedOffset = Math.max(-2, Math.min(2, visualOffset));
  const absOffset = Math.abs(clampedOffset);

  // Keep the 3rd+ cards on both sides (|offset| >= 2) strictly upright and vertically centered
  // so they never skew, drop off-axis, or detach from their frame edges.
  let cardTransform = 'scale3d(0.88, 0.88, 1) translate3d(0, 0, 0)';
  if (isSelected) {
    cardTransform = 'scale3d(1.09, 1.09, 1) translate3d(0, -6px, 0)';
  } else if (absOffset === 1) {
    const gentleYaw = -clampedOffset * (hovered ? 2.5 : 5);
    const neighborScale = hovered ? 0.98 : 0.93;
    cardTransform = `perspective(1200px) rotateY(${gentleYaw.toFixed(1)}deg) scale3d(${neighborScale}, ${neighborScale}, 1) translate3d(0, 0, 0)`;
  } else {
    const outerScale = hovered ? 0.95 : 0.88;
    cardTransform = `scale3d(${outerScale}, ${outerScale}, 1) translate3d(0, 0, 0)`;
  }

  const cardZIndex = isSelected ? 20 : hovered ? 12 : Math.max(1, 5 - absOffset);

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
    startLoopRef.current?.();
  };

  const handleMouseLeave = () => {
    setHovered(false);
    if (pointerTargetRef.current.active) {
      pointerTargetRef.current = { x: 0, y: 0, active: false };
      startLoopRef.current?.();
    }
  };

  return (
    <div
      data-focusable="true"
      data-controller-focusable="true"
      data-selected-card={isSelected ? 'true' : 'false'}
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
          onSelectIndex(index);
        }
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (isSelected) {
            onLaunch();
          } else {
            onSelectIndex(index);
          }
        }
      }}
      style={{
        transform: cardTransform,
        zIndex: cardZIndex,
      }}
      className="group relative shrink-0 w-[205px] sm:w-[235px] lg:w-[258px] aspect-[2/3] cursor-pointer select-none aether-card-transition focus:outline-none"
    >
      {canTilt && (
        <SelectedCardTiltRig
          tiltStageRef={tiltStageRef}
          ringRef={ringRef}
          sheenRef={sheenRef}
          badgeLayerRef={badgeLayerRef}
          coverLayerRef={coverLayerRef}
          pointerTargetRef={pointerTargetRef}
          startLoopRef={startLoopRef}
        />
      )}

      <div
        ref={tiltStageRef}
        className="relative w-full h-full"
        style={{
          transformStyle: canTilt ? 'preserve-3d' : undefined,
          willChange: canTilt ? 'transform' : undefined,
        }}
      >
        <div
          key={switchPulse ? `switch-3d-${switchPulse.key}` : 'switch-3d-idle'}
          onAnimationEnd={() => setSwitchPulse(null)}
          className={`relative w-full h-full ${
            switchPulse && canTilt
              ? switchPulse.dir >= 0
                ? 'aether-card-3d-switch-next'
                : 'aether-card-3d-switch-prev'
              : ''
          }`}
          style={{
            transformStyle: canTilt ? 'preserve-3d' : undefined,
          }}
        >
        {isSelected && !gameRunning && (
          <div
            aria-hidden="true"
            className="aether-card-ambient-glow pointer-events-none absolute -inset-7 rounded-[42px] opacity-90 aether-opacity-transition"
            style={{
              transform: 'translate3d(0, 0, -20px)',
              background: `radial-gradient(circle at 50% 48%, ${theme.accentHex}4a 0%, ${theme.secondaryHex}20 42%, transparent 72%)`,
            }}
          />
        )}

        <div
          className="relative w-full h-full rounded-[24px] p-[2px] bg-[#0B101B]"
          style={{
            transformStyle: canTilt ? 'preserve-3d' : undefined,
            boxShadow:
              activeHighlight && !gameRunning
                ? `0 22px 46px -14px rgba(0, 0, 0, 0.88), 0 0 24px ${theme.accentHex}44`
                : '0 14px 32px -12px rgba(0, 0, 0, 0.72)',
          }}
        >
          <div
            ref={ringRef}
            aria-hidden="true"
            className={`pointer-events-none absolute inset-0 rounded-[24px] aether-opacity-transition ${
              activeHighlight ? 'opacity-100' : 'opacity-25'
            }`}
            style={{
              padding: '2px',
              WebkitMask:
                'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
              WebkitMaskComposite: 'xor',
              mask: 'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
              maskComposite: 'exclude',
              ...(activeHighlight
                ? gameRunning
                  ? { backgroundColor: theme.accentHex }
                  : {
                      backgroundImage: `linear-gradient(125deg, ${theme.accentHex}, #ffffff, ${theme.secondaryHex}, ${theme.accentHex})`,
                    }
                : { backgroundColor: 'rgba(255, 255, 255, 0.45)' }),
            }}
          />

          <div
            className="relative z-10 w-full h-full rounded-[22px] overflow-hidden bg-[#0B101B]"
            style={{
              transform: canTilt ? 'translate3d(0, 0, 6px)' : undefined,
              transformStyle: canTilt ? 'preserve-3d' : undefined,
            }}
          >
            <div ref={coverLayerRef} className="w-full h-full">
              {coverSrc && !imgFailed ? (
                <img
                  src={coverSrc}
                  alt={game.title}
                  draggable={false}
                  loading={eagerImage ? 'eager' : 'lazy'}
                  decoding="async"
                  referrerPolicy="no-referrer"
                  onError={() => setImgFailed(true)}
                  className="w-full h-full object-cover object-center transition-transform duration-300 ease-out"
                  style={{
                    transform: isSelected
                      ? hovered
                        ? 'scale3d(1.03, 1.03, 1)'
                        : 'scale3d(1.01, 1.01, 1)'
                      : 'scale3d(1, 1, 1)',
                  }}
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

            {/* Internal opaque-card dimming overlay: keeps unselected cards solid without letting background bleed through */}
            {!isSelected && (
              <div
                aria-hidden="true"
                className={`pointer-events-none absolute inset-0 bg-[#06080D] aether-opacity-transition ${
                  hovered ? 'opacity-10' : 'opacity-28'
                }`}
              />
            )}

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
              transform: canTilt ? 'translate3d(0, 0, 18px)' : undefined,
            }}
          >
            <div className="min-w-0">
              <span
                className={`inline-block px-2 py-0.5 rounded-md border border-white/15 text-[10px] font-semibold uppercase tracking-wider text-slate-100 ${
                  isSelected && !gameRunning
                    ? 'bg-black/60 backdrop-blur-md'
                    : 'bg-[#090D16]/90'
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
    </div>
  );
};

export const GameCard2D = React.memo(GameCard2DInner);
