import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Gamepad2, Play } from 'lucide-react';
import { ExeGame, ThemeId } from '../types/launcher';
import { CONSOLE_THEMES } from '../utils/themes';
import { useController } from '../context/ControllerContext';
import { useLanguage } from '../context/LanguageContext';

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
  const carouselStickActiveRef = useRef(carouselStickActive);
  carouselStickActiveRef.current = carouselStickActive;

  const stickTargetRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const currentTiltRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const rafRef = useRef<number | null>(null);
  const lastFrameTimeRef = useRef<number>(0);

  const applyTiltDom = useCallback(
    (nx: number, ny: number, elevated: boolean) => {
      const mag = Math.min(1, Math.hypot(nx, ny));
      const rotY = nx * MAX_TILT_DEG;
      const rotX = -ny * MAX_TILT_DEG;

      if (tiltStageRef.current) {
        tiltStageRef.current.style.transform = elevated
          ? `rotateX(${rotX.toFixed(3)}deg) rotateY(${rotY.toFixed(3)}deg)`
          : 'none';
      }
      if (coverLayerRef.current) {
        coverLayerRef.current.style.transform = elevated
          ? `translate3d(${(-nx * 5).toFixed(2)}px, ${(-ny * 5).toFixed(2)}px, 0) scale3d(1.03, 1.03, 1)`
          : 'none';
      }
      if (sheenRef.current) {
        const sx = elevated ? (-nx * 12).toFixed(2) : '0';
        const sy = elevated ? (-ny * 12 - (1 - mag) * 4).toFixed(2) : '-4';
        sheenRef.current.style.transform = `translate3d(${sx}%, ${sy}%, 0)`;
        sheenRef.current.style.opacity = elevated
          ? (0.36 + mag * 0.44).toFixed(3)
          : '0';
      }
      if (ringRef.current) {
        const rx = elevated ? (-nx * 28).toFixed(2) : '0';
        const ry = elevated ? (-ny * 28).toFixed(2) : '0';
        ringRef.current.style.transform = `translate3d(${rx}%, ${ry}%, 0)`;
        ringRef.current.style.opacity = elevated
          ? (0.45 + mag * 0.55).toFixed(3)
          : '0';
      }
      if (badgeLayerRef.current) {
        badgeLayerRef.current.style.transform = elevated
          ? `translate3d(${(nx * 5).toFixed(2)}px, ${(ny * 5).toFixed(2)}px, 0)`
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
      const dt = Math.min(0.05, Math.max(0.001, (now - prev) / 1000));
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
      }

      const alpha = 1 - Math.exp(-15 * dt);
      const curr = currentTiltRef.current;
      curr.x += (targetX - curr.x) * alpha;
      curr.y += (targetY - curr.y) * alpha;

      const settled =
        !hasStick &&
        !pointer.active &&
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
  }, [applyTiltDom, pointerTargetRef, stopLoop]);

  useEffect(() => {
    if (!carouselStickActive) {
      stickTargetRef.current = { x: 0, y: 0 };
      if (
        Math.abs(currentTiltRef.current.x) > 0.0015 ||
        Math.abs(currentTiltRef.current.y) > 0.0015
      ) {
        startTiltLoop();
      }
    } else {
      const s = rightStickRef.current;
      if (Math.abs(s.x) > 0.001 || Math.abs(s.y) > 0.001) {
        stickTargetRef.current = { x: s.x, y: s.y };
        startTiltLoop();
      }
    }
  }, [carouselStickActive, rightStickRef, startTiltLoop]);

  useEffect(() => {
    startLoopRef.current = startTiltLoop;
    const initialStick = carouselStickActiveRef.current
      ? rightStickRef.current
      : { x: 0, y: 0 };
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
      const nextStick = carouselStickActiveRef.current
        ? { x: sx, y: sy }
        : { x: 0, y: 0 };
      const changed =
        Math.abs(nextStick.x - stickTargetRef.current.x) > 0.001 ||
        Math.abs(nextStick.y - stickTargetRef.current.y) > 0.001;
      stickTargetRef.current = nextStick;
      if (
        changed ||
        Math.abs(nextStick.x) > 0.001 ||
        Math.abs(nextStick.y) > 0.001 ||
        Math.abs(currentTiltRef.current.x) > 0.0015 ||
        Math.abs(currentTiltRef.current.y) > 0.0015
      ) {
        startTiltLoop();
      }
    });

    const onVisibilityChange = () => {
      if (
        !document.hidden &&
        (pointerTargetRef.current.active ||
          Math.abs(stickTargetRef.current.x) > 0.001 ||
          Math.abs(stickTargetRef.current.y) > 0.001)
      ) {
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
    applyTiltDom,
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
  const { t, tr } = useLanguage();
  const theme = CONSOLE_THEMES[themeId] || CONSOLE_THEMES['aether-white-gold'];
  const coverSrc = game.coverUrl || game.cover || game.boxArt || '';
  const [imgFailed, setImgFailed] = useState(false);
  const [hovered, setHovered] = useState(false);

  const prevSelectedRef = useRef(isSelected);
  const tiltStageRef = useRef<HTMLDivElement | null>(null);
  const switchStageRef = useRef<HTMLDivElement | null>(null);
  const sheenOnceRef = useRef<HTMLDivElement | null>(null);
  const ringRef = useRef<HTMLDivElement | null>(null);
  const sheenRef = useRef<HTMLDivElement | null>(null);
  const badgeLayerRef = useRef<HTMLDivElement | null>(null);
  const coverLayerRef = useRef<HTMLDivElement | null>(null);
  const switchAnimRef = useRef<Animation | null>(null);
  const sheenAnimRef = useRef<Animation | null>(null);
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
    const wasSelected = prevSelectedRef.current;
    prevSelectedRef.current = isSelected;

    if (!isSelected || gameRunning) {
      try {
        switchAnimRef.current?.cancel();
      } catch {
      }
      switchAnimRef.current = null;
      try {
        sheenAnimRef.current?.cancel();
      } catch {
      }
      sheenAnimRef.current = null;
      return;
    }

    if (!wasSelected) {
      const switchEl = switchStageRef.current;
      if (switchEl && typeof switchEl.animate === 'function') {
        try {
          switchAnimRef.current?.cancel();
        } catch {
        }
        const yawStart = navDirection >= 0 ? 11 : -11;
        const yawOvershoot = navDirection >= 0 ? -2.6 : 2.6;
        const xStart = navDirection >= 0 ? 18 : -18;
        const anim = switchEl.animate(
          [
            {
              transform: `rotateY(${yawStart}deg) rotateX(2.5deg) translate3d(${xStart}px, 0, -24px) scale3d(0.955, 0.955, 1)`,
            },
            {
              transform: `rotateY(${yawOvershoot}deg) rotateX(-0.8deg) translate3d(0, -2px, 14px) scale3d(1.018, 1.018, 1)`,
              offset: 0.48,
            },
            {
              transform: 'rotateY(0deg) rotateX(0deg) translate3d(0, 0, 0) scale3d(1, 1, 1)',
            },
          ],
          {
            duration: 460,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
            fill: 'none',
          },
        );
        switchAnimRef.current = anim;
        anim.onfinish = () => {
          if (switchAnimRef.current === anim) {
            switchAnimRef.current = null;
          }
        };
      }

      const sheenEl = sheenOnceRef.current;
      if (sheenEl && typeof sheenEl.animate === 'function') {
        try {
          sheenAnimRef.current?.cancel();
        } catch {
        }
        const sheenAnim = sheenEl.animate(
          [
            { opacity: 0, transform: 'translate3d(-145%, 0, 0) skewX(-22deg)' },
            { opacity: 1, offset: 0.18 },
            { opacity: 0.9, offset: 0.82 },
            { opacity: 0, transform: 'translate3d(245%, 0, 0) skewX(-22deg)' },
          ],
          {
            duration: 780,
            easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
            fill: 'forwards',
          },
        );
        sheenAnimRef.current = sheenAnim;
        sheenAnim.onfinish = () => {
          if (sheenAnimRef.current === sheenAnim) {
            sheenAnimRef.current = null;
          }
        };
      }
    }
  }, [gameRunning, isSelected, navDirection]);

  const activeHighlight = isSelected || hovered;
  const sourceLabel =
    game.source === 'steam'
      ? 'Steam'
      : game.source === 'epic'
        ? 'Epic'
        : game.source === 'ps3'
          ? 'PS3'
          : game.source === 'ps2'
            ? 'PS2'
            : 'PC';

  const clampedOffset = Math.max(-2, Math.min(2, visualOffset));
  const absOffset = Math.abs(clampedOffset);

  // Use identical transform-function order across all card slots so GPU interpolation never falls back to matrix decomposition
  let cardTransform =
    'perspective(1200px) rotateY(0deg) translate3d(0, 0, 0) scale3d(0.88, 0.88, 1)';
  if (isSelected) {
    cardTransform =
      'perspective(1200px) rotateY(0deg) translate3d(0, -6px, 0) scale3d(1.09, 1.09, 1)';
  } else if (absOffset === 1) {
    const gentleYaw = -clampedOffset * (hovered ? 2.5 : 5);
    const neighborScale = hovered ? 0.98 : 0.93;
    cardTransform = `perspective(1200px) rotateY(${gentleYaw.toFixed(1)}deg) translate3d(0, 0, 0) scale3d(${neighborScale}, ${neighborScale}, 1)`;
  } else {
    const outerScale = hovered ? 0.95 : 0.88;
    cardTransform = `perspective(1200px) rotateY(0deg) translate3d(0, 0, 0) scale3d(${outerScale}, ${outerScale}, 1)`;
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
      className="group relative shrink-0 w-[clamp(200px,min(14.2vw,28vh),400px)] aspect-[2/3] cursor-pointer select-none aether-card-transition focus:outline-none"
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

      {isSelected && !gameRunning && (
        <div
          aria-hidden="true"
          className="aether-card-ambient-glow pointer-events-none absolute -inset-7 z-0 rounded-[42px] opacity-90 aether-opacity-transition"
          style={{
            background: `radial-gradient(circle at 50% 48%, ${theme.accentHex}54 0%, ${theme.secondaryHex}24 44%, transparent 72%)`,
          }}
        />
      )}

      <div
        className="relative z-10 w-full h-full"
        style={{
          perspective: canTilt ? '1050px' : undefined,
        }}
      >
        <div
          ref={tiltStageRef}
          className="relative w-full h-full"
          style={{
            willChange: canTilt ? 'transform' : undefined,
          }}
        >
          <div
            ref={switchStageRef}
            className="relative w-full h-full"
            style={{
              willChange: canTilt ? 'transform' : undefined,
            }}
          >
            <div
              className="relative w-full h-full rounded-[24px] p-[2px] bg-[#0B101B]"
              style={{
                boxShadow:
                  activeHighlight && !gameRunning
                    ? `0 22px 46px -14px rgba(0, 0, 0, 0.88), 0 0 26px ${theme.accentHex}48`
                    : '0 14px 32px -12px rgba(0, 0, 0, 0.72)',
              }}
            >
              {/* Maskless 2px bezel outline layer: opaque cover inner surface masks the center naturally on AMD & NVIDIA */}
              <div
                aria-hidden="true"
                className={`pointer-events-none absolute inset-0 z-0 rounded-[24px] overflow-hidden aether-opacity-transition ${
                  activeHighlight ? 'opacity-100' : 'opacity-45'
                }`}
                style={{
                  background: activeHighlight
                    ? gameRunning
                      ? theme.accentHex
                      : `linear-gradient(135deg, ${theme.accentHex}dd 0%, rgba(255,255,255,0.42) 50%, ${theme.secondaryHex}dd 100%)`
                    : 'rgba(255, 255, 255, 0.24)',
                }}
              >
                {activeHighlight && !gameRunning && (
                  <div
                    className="aether-card-outline-shine"
                    style={{
                      background: `conic-gradient(from 0deg, transparent 0deg, ${theme.accentHex} 24deg, rgba(255,255,255,0.98) 44deg, ${theme.secondaryHex} 64deg, transparent 90deg, transparent 180deg, ${theme.accentHex} 204deg, rgba(255,255,255,0.92) 224deg, ${theme.secondaryHex} 244deg, transparent 270deg, transparent 360deg)`,
                    }}
                  />
                )}
                {canTilt && (
                  <div
                    ref={ringRef}
                    className="pointer-events-none absolute -inset-[55%] will-change-transform"
                    style={{
                      opacity: 0.45,
                      background: `radial-gradient(circle at 50% 50%, rgba(255,255,255,0.96) 0%, ${theme.accentHex}cc 34%, transparent 68%)`,
                    }}
                  />
                )}
              </div>

              <div className="relative z-10 w-full h-full rounded-[22px] overflow-hidden bg-[#0B101B]">
                <div ref={coverLayerRef} className="relative z-[1] w-full h-full">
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
                    className={`pointer-events-none absolute inset-0 z-[5] bg-[#06080D] aether-opacity-transition ${
                      hovered ? 'opacity-10' : 'opacity-28'
                    }`}
                  />
                )}

                {canTilt && (
                  <div
                    ref={sheenRef}
                    aria-hidden="true"
                    className="pointer-events-none absolute -inset-[45%] z-[12] will-change-transform"
                    style={{
                      background:
                        'radial-gradient(circle at 50% 50%, rgba(255,255,255,0.34) 0%, rgba(195,228,255,0.16) 28%, rgba(255,255,255,0.05) 52%, transparent 76%), linear-gradient(135deg, rgba(255,255,255,0.1) 0%, transparent 45%, rgba(255,255,255,0.06) 100%)',
                    }}
                  />
                )}

                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 z-[14] overflow-hidden"
                >
                  <div
                    ref={sheenOnceRef}
                    className="absolute -inset-y-12 -left-1/2 w-1/2 will-change-transform"
                    style={{
                      opacity: 0,
                      background:
                        'linear-gradient(105deg, transparent 10%, rgba(255,255,255,0.26) 48%, rgba(255,255,255,0.06) 62%, transparent 90%)',
                    }}
                  />
                </div>

                <div
                  className={`pointer-events-none absolute inset-x-0 bottom-0 z-[15] h-28 bg-gradient-to-t from-black/90 via-black/45 to-transparent aether-opacity-transition ${
                    activeHighlight ? 'opacity-100' : 'opacity-80'
                  }`}
                />
              </div>

              <div
                ref={badgeLayerRef}
                className="pointer-events-none absolute inset-x-[2px] bottom-[2px] z-20 p-3.5 flex items-end justify-between gap-2"
              >
                <div className="min-w-0">
                  <span className="inline-block px-2 py-0.5 rounded-md border border-white/15 bg-[#090D16]/85 text-[10px] font-semibold uppercase tracking-wider text-slate-100">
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
                      gameRunning
                        ? tr(`Switch warning for ${game.title}`, `Avertissement de changement pour ${game.title}`)
                        : `${t('Play')} ${game.title}`
                    }
                    className="pointer-events-auto shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 text-[11px] font-semibold text-[#06080D] shadow-lg transition-transform active:scale-95"
                  >
                    <Play className="w-3 h-3 fill-current" />
                    <span>{t('Play')}</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export const GameCard2D = React.memo(GameCard2DInner);
