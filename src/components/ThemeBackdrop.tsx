import React, { useEffect, useRef, useState } from 'react';
import { BackgroundMode, ThemeId } from '../types/launcher';
import { CONSOLE_THEMES } from '../utils/themes';

interface ThemeBackdropProps {
  themeId: ThemeId;
  backgroundMode: BackgroundMode;
  dynamicHeroUrl?: string;
  customImageUrl?: string;
  customVideoUrl?: string;
  paused?: boolean;
}

interface Particle {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  alpha: number;
  phase: number;
}

export const ThemeBackdrop: React.FC<ThemeBackdropProps> = ({
  themeId,
  backgroundMode,
  dynamicHeroUrl,
  customImageUrl,
  customVideoUrl,
  paused = false,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const theme = CONSOLE_THEMES[themeId] || CONSOLE_THEMES['aether-white-gold'];

  const isDynamicGameArt = backgroundMode === 'dynamic-game';
  const resolvedHeroUrl = isDynamicGameArt ? dynamicHeroUrl || '' : '';

  const [heroSlots, setHeroSlots] = useState<[string, string]>([
    resolvedHeroUrl,
    '',
  ]);
  const [slotEpochs, setSlotEpochs] = useState<[number, number]>([
    resolvedHeroUrl ? 1 : 0,
    0,
  ]);
  const [visibleSlot, setVisibleSlot] = useState<0 | 1 | null>(
    resolvedHeroUrl ? 0 : null,
  );
  const [failedUrls, setFailedUrls] = useState<Record<string, boolean>>({});
  const activeUrlRef = useRef<string>(resolvedHeroUrl);
  const activeSlotRef = useRef<0 | 1>(0);

  useEffect(() => {
    if (!isDynamicGameArt || !resolvedHeroUrl) {
      activeUrlRef.current = '';
      setVisibleSlot(null);
      setHeroSlots(['', '']);
      return;
    }

    if (resolvedHeroUrl === activeUrlRef.current) return;

    const nextSlot: 0 | 1 = activeSlotRef.current === 0 ? 1 : 0;
    const oldSlot: 0 | 1 = nextSlot === 0 ? 1 : 0;
    activeUrlRef.current = resolvedHeroUrl;
    activeSlotRef.current = nextSlot;

    setHeroSlots((prev) =>
      nextSlot === 0 ? [resolvedHeroUrl, prev[1]] : [prev[0], resolvedHeroUrl],
    );
    setSlotEpochs((prev) =>
      nextSlot === 0 ? [prev[0] + 1, prev[1]] : [prev[0], prev[1] + 1],
    );

    let cancelled = false;
    const rafId = window.requestAnimationFrame(() => {
      if (!cancelled && activeSlotRef.current === nextSlot) {
        setVisibleSlot(nextSlot);
      }
    });

    const cleanupTimer = window.setTimeout(() => {
      if (!cancelled && activeSlotRef.current === nextSlot) {
        setHeroSlots((prev) =>
          oldSlot === 0 ? ['', prev[1]] : [prev[0], ''],
        );
      }
    }, 500);

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(cleanupTimer);
    };
  }, [isDynamicGameArt, resolvedHeroUrl]);

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    if (paused) {
      vid.pause();
    } else {
      vid.play().catch(() => undefined);
    }
  }, [paused, customVideoUrl, backgroundMode]);

  useEffect(() => {
    if (backgroundMode !== 'theme' && backgroundMode !== 'dynamic-game') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (paused) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }

    let disposed = false;
    let rafId = 0;
    let width = (canvas.width = window.innerWidth);
    let height = (canvas.height = window.innerHeight);

    const onResize = () => {
      if (!canvas) return;
      width = canvas.width = window.innerWidth;
      height = canvas.height = window.innerHeight;
    };
    window.addEventListener('resize', onResize);

    const particles: Particle[] = Array.from({ length: 42 }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      r: 0.9 + Math.random() * 2.2,
      vx: (Math.random() - 0.5) * 0.22,
      vy: -0.15 - Math.random() * 0.28,
      alpha: 0.16 + Math.random() * 0.45,
      phase: Math.random() * Math.PI * 2,
    }));

    let t = 0;

    const renderFrame = () => {
      if (disposed) return;
      ctx.clearRect(0, 0, width, height);

      if (theme.visualStyle === 'waves' || theme.visualStyle === 'aurora') {
        for (let w = 0; w < 3; w++) {
          ctx.beginPath();
          const baseY = height * (0.38 + w * 0.14);
          const amp = height * (0.07 + w * 0.025);
          ctx.moveTo(0, height);
          for (let x = 0; x <= width; x += 32) {
            const y =
              baseY +
              Math.sin(x * 0.0022 + t * (0.65 + w * 0.2) + w * 1.6) * amp +
              Math.cos(x * 0.0011 - t * 0.4) * (amp * 0.45);
            ctx.lineTo(x, y);
          }
          ctx.lineTo(width, height);
          ctx.closePath();

          const grad = ctx.createLinearGradient(0, baseY - amp, width, height);
          const color =
            w === 0
              ? theme.accentHex
              : w === 1
                ? theme.secondaryHex
                : theme.retroColors?.[2] || theme.accentHex;
          grad.addColorStop(0, `${color}${w === 0 ? '24' : '14'}`);
          grad.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = grad;
          ctx.fill();
        }
      }

      for (const p of particles) {
        p.x += p.vx;
        p.y += p.vy;
        p.phase += 0.02;
        if (p.y < -12) {
          p.y = height + 12;
          p.x = Math.random() * width;
        }
        if (p.x < -12) p.x = width + 12;
        if (p.x > width + 12) p.x = -12;

        const twinkle = 0.55 + Math.sin(p.phase) * 0.45;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fillStyle = theme.accentHex;
        ctx.globalAlpha = p.alpha * twinkle;
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      t += 0.014;
      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
    };
  }, [backgroundMode, theme, paused]);

  return (
    <div
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden transition-colors duration-700"
      style={{ backgroundColor: theme.bgBaseHex }}
    >
      <div
        className="absolute inset-0"
        style={{ background: theme.bgGradient }}
      />

      {isDynamicGameArt &&
        ([0, 1] as const).map((slotIdx) => {
          const url = heroSlots[slotIdx];
          const hasValidUrl = Boolean(url) && !failedUrls[url];
          const isVisible = hasValidUrl && visibleSlot === slotIdx;

          return (
            <div
              key={slotIdx}
              className="aether-hero-layer absolute inset-0 overflow-hidden"
              style={{
                opacity: isVisible ? 1 : 0,
                transition: paused ? 'none' : undefined,
              }}
            >
              {hasValidUrl && (
                <>
                  <img
                    key={`hero-slot-${slotIdx}-${slotEpochs[slotIdx]}`}
                    src={url}
                    alt=""
                    aria-hidden="true"
                    referrerPolicy="no-referrer"
                    onError={() =>
                      setFailedUrls((prev) => ({ ...prev, [url]: true }))
                    }
                    className={`w-full h-full object-cover ${
                      paused ? 'aether-hero-kenburns-paused' : 'aether-hero-kenburns'
                    }`}
                  />
                  <div
                    aria-hidden="true"
                    className="absolute inset-0"
                    style={{
                      background:
                        'radial-gradient(ellipse at 50% 42%, rgba(6,8,13,0.18) 0%, rgba(6,8,13,0.68) 72%, rgba(6,8,13,0.92) 100%)',
                    }}
                  />
                </>
              )}
            </div>
          );
        })}

      {backgroundMode === 'custom-image' && customImageUrl && (
        <img
          src={customImageUrl}
          alt=""
          aria-hidden="true"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-55"
        />
      )}

      {backgroundMode === 'custom-video' && customVideoUrl && (
        <video
          ref={videoRef}
          src={customVideoUrl}
          autoPlay={!paused}
          loop
          muted
          playsInline
          className="absolute inset-0 w-full h-full object-cover opacity-55"
        />
      )}

      {(backgroundMode === 'theme' || backgroundMode === 'dynamic-game') && (
        <canvas
          ref={canvasRef}
          className={`absolute inset-0 w-full h-full ${
            isDynamicGameArt ? 'opacity-55' : 'opacity-90'
          }`}
        />
      )}

      <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/30 to-black/60" />
    </div>
  );
};
