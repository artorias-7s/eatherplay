import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useControllerScopeActions } from '../context/ControllerContext';
import { useLanguage } from '../context/LanguageContext';
import { ThemeId } from '../types/launcher';
import { audioEngine } from '../utils/audioEngine';
import { CONSOLE_THEMES } from '../utils/themes';

interface StartupIntroProps {
  themeId: ThemeId;
  onRevealStart: () => void;
  onComplete: () => void;
}

interface BokehMote {
  angle: number;
  dist: number;
  speed: number;
  radius: number;
  alpha: number;
  twinklePhase: number;
  warm: boolean;
}

export const StartupIntro: React.FC<StartupIntroProps> = ({
  themeId,
  onRevealStart,
  onComplete,
}) => {
  const { tr } = useLanguage();
  const theme = CONSOLE_THEMES[themeId] || CONSOLE_THEMES['aether-white-gold'];
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [dissolving, setDissolving] = useState(false);
  const [showSkipHint, setShowSkipHint] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);

  const startedAtRef = useRef<number>(typeof performance !== 'undefined' ? performance.now() : 0);
  const exitedRef = useRef(false);
  const revealCalledRef = useRef(false);
  const completeTimerRef = useRef<number | null>(null);
  const onRevealStartRef = useRef(onRevealStart);
  const onCompleteRef = useRef(onComplete);
  onRevealStartRef.current = onRevealStart;
  onCompleteRef.current = onComplete;

  const beginDissolve = useCallback((forceFromUser = false) => {
    if (exitedRef.current) return;
    if (forceFromUser && typeof performance !== 'undefined') {
      const elapsed = performance.now() - startedAtRef.current;
      if (elapsed < 450) return;
      audioEngine.unlockAndStart();
      audioEngine.playSelect();
    }
    exitedRef.current = true;
    setDissolving(true);
    if (!revealCalledRef.current) {
      revealCalledRef.current = true;
      onRevealStartRef.current();
    }
    if (completeTimerRef.current !== null) {
      window.clearTimeout(completeTimerRef.current);
    }
    completeTimerRef.current = window.setTimeout(() => {
      onCompleteRef.current();
    }, 740);
  }, []);

  useEffect(() => {
    startedAtRef.current = typeof performance !== 'undefined' ? performance.now() : 0;
    audioEngine.setMusicScene('welcome');
    audioEngine.unlockAndStart();

    const mql =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
    const isReduced = Boolean(mql?.matches);
    setReducedMotion(isReduced);

    const hintTimer = window.setTimeout(() => {
      if (!exitedRef.current) {
        setShowSkipHint(true);
      }
    }, 1050);

    const autoRevealTimer = window.setTimeout(
      () => {
        beginDissolve(false);
      },
      isReduced ? 1500 : 3750,
    );

    return () => {
      window.clearTimeout(hintTimer);
      window.clearTimeout(autoRevealTimer);
      if (completeTimerRef.current !== null) {
        window.clearTimeout(completeTimerRef.current);
      }
    };
  }, [beginDissolve]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape') {
        e.preventDefault();
        beginDissolve(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [beginDissolve]);

  useControllerScopeActions(
    'welcome',
    {
      onAnyButton: () => beginDissolve(true),
    },
    !dissolving,
  );

  useEffect(() => {
    if (reducedMotion) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    let disposed = false;
    let rafId = 0;
    let width = 0;
    let height = 0;
    let dpr = 1;
    let radialBloom: CanvasGradient | null = null;
    let ribbonGrads: CanvasGradient[] = [];

    const dotSpriteSize = 16;
    const dotSpriteRadius = 6;
    const spriteRadiusScale = dotSpriteSize / (dotSpriteRadius * 2);
    const makeDotSprite = (color: string) => {
      const sp = document.createElement('canvas');
      sp.width = dotSpriteSize;
      sp.height = dotSpriteSize;
      const sctx = sp.getContext('2d');
      if (sctx) {
        sctx.fillStyle = color;
        sctx.beginPath();
        sctx.arc(dotSpriteSize / 2, dotSpriteSize / 2, dotSpriteRadius, 0, Math.PI * 2);
        sctx.fill();
      }
      return sp;
    };
    const warmSprite = makeDotSprite(theme.accentHex);
    const coolSprite = makeDotSprite('#BAE6FD');

    const rebuildVisualCache = () => {
      const cx = width * 0.5;
      const cy = height * 0.47;
      const glowRadius = Math.max(width, height) * 0.44;
      const radial = ctx.createRadialGradient(cx, cy, 0, cx, cy, glowRadius);
      radial.addColorStop(0, `${theme.accentHex}2E`);
      radial.addColorStop(0.35, 'rgba(56, 189, 248, 0.14)');
      radial.addColorStop(0.7, 'rgba(15, 23, 42, 0.08)');
      radial.addColorStop(1, 'rgba(4, 6, 11, 0)');
      radialBloom = radial;

      ribbonGrads = [];
      for (let r = 0; r < 2; r++) {
        const baseY = height * (0.52 + r * 0.11);
        const amp = height * (0.045 + r * 0.02);
        const grad = ctx.createLinearGradient(0, baseY - amp, width, baseY + amp);
        grad.addColorStop(0, 'rgba(56, 189, 248, 0)');
        grad.addColorStop(0.5, r === 0 ? `${theme.accentHex}20` : 'rgba(56, 189, 248, 0.13)');
        grad.addColorStop(1, 'rgba(4, 6, 11, 0)');
        ribbonGrads.push(grad);
      }
    };

    const resize = () => {
      width = Math.max(320, window.innerWidth);
      height = Math.max(200, window.innerHeight);
      const rawDpr = window.devicePixelRatio || 1;
      const budgetScale = Math.sqrt((1920 * 1080) / Math.max(1, width * height));
      dpr = Math.max(0.65, Math.min(1.5, rawDpr, budgetScale));
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      rebuildVisualCache();
    };
    resize();
    window.addEventListener('resize', resize, { passive: true });

    const motes: BokehMote[] = Array.from({ length: 48 }, () => ({
      angle: Math.random() * Math.PI * 2,
      dist: 35 + Math.random() * 480,
      speed: 0.14 + Math.random() * 0.34,
      radius: 0.9 + Math.random() * 2.5,
      alpha: 0.14 + Math.random() * 0.42,
      twinklePhase: Math.random() * Math.PI * 2,
      warm: Math.random() > 0.45,
    }));

    const startTime = performance.now();
    let lastDrawAt = 0;

    const drawFrame = (now: number) => {
      if (disposed || document.hidden) {
        rafId = 0;
        return;
      }
      if (lastDrawAt > 0 && now - lastDrawAt < 11.5) {
        rafId = window.requestAnimationFrame(drawFrame);
        return;
      }
      const dtScale = lastDrawAt > 0 ? Math.min(2.5, (now - lastDrawAt) / 16.667) : 1;
      lastDrawAt = now;

      const elapsedSec = (now - startTime) / 1000;
      const cx = width * 0.5;
      const cy = height * 0.47;

      ctx.clearRect(0, 0, width, height);

      // Deep atmospheric horizon bloom behind the emblem
      const bloomIntensity = Math.min(1, elapsedSec / 1.15);
      if (radialBloom) {
        ctx.globalAlpha = bloomIntensity;
        ctx.fillStyle = radialBloom;
        ctx.fillRect(0, 0, width, height);
      }

      // Two silky flowing translucent light ribbons gliding gently
      const ribbonAlpha = Math.min(1, elapsedSec / 1.4);
      ctx.globalAlpha = ribbonAlpha;
      for (let r = 0; r < 2; r++) {
        ctx.beginPath();
        const baseY = height * (0.52 + r * 0.11);
        const amp = height * (0.045 + r * 0.02);

        ctx.moveTo(0, height);
        for (let x = 0; x <= width; x += 40) {
          const wave =
            Math.sin(x * 0.0024 + elapsedSec * (0.55 + r * 0.18) + r * 1.9) * amp +
            Math.cos(x * 0.0012 - elapsedSec * 0.35) * (amp * 0.4);
          ctx.lineTo(x, baseY + wave);
        }
        ctx.lineTo(width, height);
        ctx.closePath();
        if (ribbonGrads[r]) {
          ctx.fillStyle = ribbonGrads[r];
          ctx.fill();
        }
      }

      // Soft outward-drifting luminous dust motes
      const travelLimit = Math.hypot(width, height) * 0.56;
      const introAlpha = Math.min(1, elapsedSec / 0.8);
      for (let i = 0; i < motes.length; i += 1) {
        const m = motes[i];
        m.dist += m.speed * dtScale;
        m.twinklePhase += 0.028 * dtScale;
        if (m.dist > travelLimit) {
          m.dist = 24 + Math.random() * 55;
          m.angle = Math.random() * Math.PI * 2;
        }
        const px = cx + Math.cos(m.angle) * m.dist;
        const py = cy + Math.sin(m.angle) * m.dist * 0.82;
        const edgeFade = Math.min(1, (m.dist - 24) / 80) * (1 - Math.max(0, (m.dist - travelLimit * 0.72) / (travelLimit * 0.28)));
        const twinkle = 0.55 + 0.45 * Math.sin(m.twinklePhase);
        const alpha = Math.max(0, m.alpha * edgeFade * twinkle * introAlpha);
        if (alpha <= 0.005) continue;

        ctx.globalAlpha = alpha;
        const drawHalf = m.radius * spriteRadiusScale;
        ctx.drawImage(m.warm ? warmSprite : coolSprite, px - drawHalf, py - drawHalf, drawHalf * 2, drawHalf * 2);
      }
      ctx.globalAlpha = 1;

      rafId = window.requestAnimationFrame(drawFrame);
    };

    const onVisibilityChange = () => {
      if (disposed) return;
      if (document.hidden) {
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else if (!rafId) {
        lastDrawAt = 0;
        rafId = window.requestAnimationFrame(drawFrame);
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    if (!document.hidden) {
      rafId = window.requestAnimationFrame(drawFrame);
    }

    return () => {
      disposed = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [reducedMotion, theme.accentHex]);

  return (
    <div
      data-controller-scope={dissolving ? undefined : 'welcome'}
      onClick={() => beginDissolve(true)}
      className={`fixed inset-0 z-50 overflow-hidden bg-[#04060B] flex flex-col items-center justify-center select-none cursor-pointer transition-[opacity,transform] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] ${
        dissolving
          ? 'opacity-0 scale-[1.045] pointer-events-none'
          : 'opacity-100 scale-100'
      }`}
    >
      {/* Atmospheric animated light backdrop */}
      {!reducedMotion && (
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 w-full h-full"
        />
      )}

      {/* Subtle filmic vignette */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(circle at 50% 47%, transparent 22%, rgba(4, 6, 11, 0.48) 68%, rgba(2, 4, 8, 0.92) 100%)',
        }}
      />

      {/* Center cinematic logo choreography */}
      <div className="relative z-10 flex flex-col items-center justify-center text-center px-6 -mt-4">
        <div className="relative flex items-center justify-center w-[clamp(140px,18vw,200px)] h-[clamp(140px,18vw,200px)]">
          {/* Concentric expanding orbital rings */}
          {!reducedMotion && (
            <>
              <div
                aria-hidden="true"
                className="aether-intro-ring aether-intro-ring-1 absolute inset-0 rounded-full border"
                style={{ borderColor: `${theme.accentHex}55` }}
              />
              <div
                aria-hidden="true"
                className="aether-intro-ring aether-intro-ring-2 absolute inset-0 rounded-full border border-sky-300/35"
              />
            </>
          )}

          {/* Soft volumetric aura behind logo tile */}
          <div
            aria-hidden="true"
            className="aether-intro-aura absolute inset-3 rounded-full blur-2xl"
            style={{
              background: `radial-gradient(circle, ${theme.accentHex}52 0%, rgba(56, 189, 248, 0.22) 52%, transparent 76%)`,
            }}
          />

          {/* Horizontal anamorphic light streak */}
          {!reducedMotion && (
            <div
              aria-hidden="true"
              className="aether-intro-flare pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[min(78vw,640px)] h-[2px]"
              style={{
                background: `linear-gradient(90deg, transparent 0%, ${theme.accentHex}88 32%, #FFFFFF 50%, rgba(56, 189, 248, 0.85) 68%, transparent 100%)`,
                boxShadow: `0 0 22px ${theme.accentHex}80`,
              }}
            />
          )}

          {/* Glass emblem housing + diagonal specular sweep */}
          <div
            className="aether-intro-emblem-shell relative w-[clamp(108px,13vw,144px)] h-[clamp(108px,13vw,144px)] rounded-[28px] overflow-hidden border border-white/20 backdrop-blur-xl flex items-center justify-center shadow-[0_24px_70px_rgba(0,0,0,0.72)]"
            style={{
              background: `linear-gradient(145deg, rgba(255,255,255,0.12) 0%, ${theme.glassTint} 55%, rgba(6,10,18,0.88) 100%)`,
            }}
          >
            {!reducedMotion && (
              <div
                aria-hidden="true"
                className="aether-intro-sheen pointer-events-none absolute inset-y-0 -left-1/2 w-1/2"
                style={{
                  background:
                    'linear-gradient(110deg, transparent 0%, rgba(255,255,255,0.06) 35%, rgba(255,255,255,0.34) 50%, rgba(255,255,255,0.06) 65%, transparent 100%)',
                }}
              />
            )}

            {/* Official AetherPlay Prism Vector Emblem */}
            <svg
              viewBox="0 0 64 64"
              className="w-[62%] h-[62%] relative z-10"
              fill="none"
              aria-hidden="true"
            >
              <defs>
                <linearGradient id="aetherIntroPrismGrad" x1="12" y1="8" x2="52" y2="50" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#FFF7D6" />
                  <stop offset="48%" stopColor={theme.accentHex} />
                  <stop offset="100%" stopColor="#38BDF8" />
                </linearGradient>
                <linearGradient id="aetherIntroCoreGrad" x1="25" y1="36" x2="39" y2="48" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#FFFFFF" />
                  <stop offset="100%" stopColor="#CBD5E1" />
                </linearGradient>
              </defs>

              {/* Outer Prism Fill (fades in after laser contour) */}
              <path
                d="M32 8L54 48H42L32 29L22 48H10L32 8Z"
                fill="url(#aetherIntroPrismGrad)"
                className={reducedMotion ? 'opacity-100' : 'aether-intro-fill'}
              />

              {/* Inner Core Fill */}
              <path
                d="M25 48L32 36L39 48H25Z"
                fill="url(#aetherIntroCoreGrad)"
                className={reducedMotion ? 'opacity-95' : 'aether-intro-core-fill'}
              />

              {/* Precision laser trace contours */}
              <path
                d="M32 8L54 48H42L32 29L22 48H10L32 8Z"
                stroke="#F8FAFC"
                strokeOpacity="0.92"
                strokeWidth="1.45"
                strokeLinejoin="round"
                className={reducedMotion ? 'opacity-0' : 'aether-intro-stroke-outer'}
              />
              <path
                d="M25 48L32 36L39 48H25Z"
                stroke={theme.accentHex}
                strokeWidth="1.3"
                strokeLinejoin="round"
                className={reducedMotion ? 'opacity-0' : 'aether-intro-stroke-inner'}
              />
            </svg>
          </div>
        </div>

        {/* Brand Wordmark */}
        <div className="mt-6 flex flex-col items-center">
          <h1
            className={`font-display text-[clamp(2.2rem,4.2vw,3.5rem)] font-semibold text-white leading-none ${
              reducedMotion ? 'tracking-tight' : 'aether-intro-wordmark'
            }`}
          >
            AetherPlay
          </h1>
          <div
            aria-hidden="true"
            className={`mt-4 h-px w-28 ${reducedMotion ? 'opacity-60' : 'aether-intro-divider'}`}
            style={{
              background: `linear-gradient(90deg, transparent, ${theme.accentHex}, rgba(186,230,253,0.9), transparent)`,
            }}
          />
          <p
            className={`mt-3 text-[11px] uppercase tracking-[0.34em] text-slate-300/75 font-medium ${
              reducedMotion ? 'opacity-80' : 'aether-intro-subtitle'
            }`}
          >
            {tr('Console Launcher', 'Lanceur Console')}
          </p>
        </div>
      </div>

      {/* Whisper-quiet skip affordance */}
      <div
        className={`pointer-events-none absolute bottom-8 inset-x-0 flex justify-center transition-opacity duration-700 ${
          showSkipHint && !dissolving ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <span className="text-[11px] tracking-[0.18em] uppercase text-slate-400/55">
          {tr('Press any button to continue', 'Appuyez sur n’importe quel bouton pour continuer')}
        </span>
      </div>
    </div>
  );
};
