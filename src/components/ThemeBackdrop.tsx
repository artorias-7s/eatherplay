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
  const theme = CONSOLE_THEMES[themeId] || CONSOLE_THEMES['ps5-white-gold'];

  // Dual-slot ping-pong crossfade state so outgoing hero smoothly fades out over 450ms
  const showHeroLayer =
    backgroundMode === 'dynamic-game' || backgroundMode === 'theme';
  const resolvedHeroUrl = showHeroLayer ? dynamicHeroUrl || '' : '';

  const [heroSlots, setHeroSlots] = useState<[string, string]>([
    resolvedHeroUrl,
    '',
  ]);
  const [slotEpochs, setSlotEpochs] = useState<[number, number]>([1, 0]);
  const [activeSlot, setActiveSlot] = useState<0 | 1>(0);
  const [failedUrls, setFailedUrls] = useState<Record<string, boolean>>({});
  const activeUrlRef = useRef<string>(resolvedHeroUrl);
  const activeSlotRef = useRef<0 | 1>(0);

  useEffect(() => {
    if (resolvedHeroUrl === activeUrlRef.current) return;

    if (!resolvedHeroUrl) {
      activeUrlRef.current = '';
      const clearTimer = window.setTimeout(() => {
        setHeroSlots(['', '']);
      }, 480);
      return () => window.clearTimeout(clearTimer);
    }

    const nextSlot: 0 | 1 = activeSlotRef.current === 0 ? 1 : 0;
    activeUrlRef.current = resolvedHeroUrl;
    activeSlotRef.current = nextSlot;

    setHeroSlots((prev) =>
      nextSlot === 0 ? [resolvedHeroUrl, prev[1]] : [prev[0], resolvedHeroUrl],
    );
    setSlotEpochs((prev) =>
      nextSlot === 0 ? [prev[0] + 1, prev[1]] : [prev[0], prev[1] + 1],
    );
    setActiveSlot(nextSlot);

    const oldSlot: 0 | 1 = nextSlot === 0 ? 1 : 0;
    const cleanupTimer = window.setTimeout(() => {
      if (activeSlotRef.current === nextSlot) {
        setHeroSlots((prev) =>
          oldSlot === 0 ? ['', prev[1]] : [prev[0], ''],
        );
      }
    }, 500);

    return () => window.clearTimeout(cleanupTimer);
  }, [resolvedHeroUrl]);

  // Pause background video while a game is actively running
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    if (paused) {
      vid.pause();
    } else {
      vid.play().catch(() => undefined);
    }
  }, [paused, customVideoUrl, backgroundMode]);

  // Lightweight hardware-accelerated Canvas waves & PS5 particles (fully suspended while in-game)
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
        // Silky PS4 Flow Ribbons / Aurora bands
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

      // Floating golden / theme dust particles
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

  const targetHeroOpacity = backgroundMode === 'dynamic-game' ? 0.5 : 0.2;

  return (
    <div
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden transition-colors duration-700"
      style={{ backgroundColor: theme.bgBaseHex }}
    >
      {/* Theme atmospheric gradient */}
      <div
        className="absolute inset-0"
        style={{ background: theme.bgGradient }}
      />

      {/* Dynamic Highlighted Game Hero Art (450ms GPU opacity crossfade + Ken Burns settle) */}
      {showHeroLayer &&
        ([0, 1] as const).map((slotIdx) => {
          const url = heroSlots[slotIdx];
          const isVisible =
            Boolean(url) &&
            !failedUrls[url] &&
            Boolean(resolvedHeroUrl) &&
            activeSlot === slotIdx;

          return (
            <div
              key={slotIdx}
              className="ps-hero-layer absolute inset-0 overflow-hidden"
              style={{ opacity: isVisible ? targetHeroOpacity : 0 }}
            >
              {url && !failedUrls[url] && (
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
                    paused ? 'ps-hero-kenburns-paused' : 'ps-hero-kenburns'
                  }`}
                />
              )}
            </div>
          );
        })}

      {/* Mode 3: Static Custom Image */}
      {backgroundMode === 'custom-image' && customImageUrl && (
        <img
          src={customImageUrl}
          alt=""
          aria-hidden="true"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-55"
        />
      )}

      {/* Mode 4: Looping Custom Video (paused while game runs) */}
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

      {/* Mode 1 (and subtle overlay on dynamic-game): PS4 Waves / PS5 Particles */}
      {(backgroundMode === 'theme' || backgroundMode === 'dynamic-game') && (
        <canvas
          ref={canvasRef}
          className="absolute inset-0 w-full h-full opacity-90"
        />
      )}

      {/* Editorial contrast scrim so HUD text and cards remain legible */}
      <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-black/60" />
    </div>
  );
};
