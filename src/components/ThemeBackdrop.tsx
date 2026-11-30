import React, { useEffect, useRef, useState } from 'react';
import { useController } from '../context/ControllerContext';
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

const ThemeBackdropInner: React.FC<ThemeBackdropProps> = ({
  themeId,
  backgroundMode,
  dynamicHeroUrl,
  customImageUrl,
  customVideoUrl,
  paused = false,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const parallaxRef = useRef<HTMLDivElement | null>(null);
  const theme = CONSOLE_THEMES[themeId] || CONSOLE_THEMES['aether-white-gold'];
  const { activeScope, launcherZone, rightStickRef, subscribeRightStick } = useController();
  const stickCarouselActive =
    activeScope === 'launcher' && launcherZone === 'carousel';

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
  const failedUrlsRef = useRef<Record<string, boolean>>({});
  const activeUrlRef = useRef<string>(resolvedHeroUrl);
  const requestedUrlRef = useRef<string>(resolvedHeroUrl);
  const activeSlotRef = useRef<0 | 1>(0);
  const loadSeqRef = useRef<number>(0);

  useEffect(() => {
    let cancelled = false;
    let rafId1 = 0;
    let rafId2 = 0;
    let settleTimer = 0;
    let cleanupTimer = 0;
    let activePreload: HTMLImageElement | null = null;
    const seq = ++loadSeqRef.current;
    requestedUrlRef.current = resolvedHeroUrl;

    if (!isDynamicGameArt || !resolvedHeroUrl) {
      activeUrlRef.current = '';
      setVisibleSlot(null);
      if (!isDynamicGameArt) {
        setHeroSlots(['', '']);
      } else {
        cleanupTimer = window.setTimeout(() => {
          if (!cancelled && loadSeqRef.current === seq) {
            setHeroSlots(['', '']);
          }
        }, 520);
      }
      return () => {
        cancelled = true;
        if (cleanupTimer) window.clearTimeout(cleanupTimer);
      };
    }

    if (
      resolvedHeroUrl === activeUrlRef.current &&
      !failedUrlsRef.current[resolvedHeroUrl]
    ) {
      return;
    }

    // Fade previous artwork out first so the new artwork never pops in abruptly on switch
    setVisibleSlot(null);

    if (failedUrlsRef.current[resolvedHeroUrl]) {
      activeUrlRef.current = '';
      cleanupTimer = window.setTimeout(() => {
        if (!cancelled && loadSeqRef.current === seq) {
          setHeroSlots(['', '']);
        }
      }, 520);
      return () => {
        cancelled = true;
        if (cleanupTimer) window.clearTimeout(cleanupTimer);
      };
    }

    const commitLoadedUrl = () => {
      if (
        cancelled ||
        loadSeqRef.current !== seq ||
        requestedUrlRef.current !== resolvedHeroUrl
      ) {
        return;
      }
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

      // Paint two frames at opacity: 0 on a promoted layer before triggering the CSS fade-in
      rafId1 = window.requestAnimationFrame(() => {
        if (
          cancelled ||
          loadSeqRef.current !== seq ||
          activeSlotRef.current !== nextSlot
        ) {
          return;
        }
        rafId2 = window.requestAnimationFrame(() => {
          if (
            !cancelled &&
            loadSeqRef.current === seq &&
            activeSlotRef.current === nextSlot
          ) {
            setVisibleSlot(nextSlot);
          }
        });
      });

      cleanupTimer = window.setTimeout(() => {
        if (
          !cancelled &&
          loadSeqRef.current === seq &&
          activeSlotRef.current === nextSlot
        ) {
          setHeroSlots((prev) =>
            oldSlot === 0 ? ['', prev[1]] : [prev[0], ''],
          );
        }
      }, 650);
    };

    // Deliberate 260ms settle beat when switching games: skips intermediate high-res decodes during rapid scrolling
    settleTimer = window.setTimeout(() => {
      if (
        cancelled ||
        loadSeqRef.current !== seq ||
        requestedUrlRef.current !== resolvedHeroUrl
      ) {
        return;
      }

      const preload = new Image();
      activePreload = preload;
      preload.referrerPolicy = 'no-referrer';
      preload.onload = () => {
        if (cancelled || loadSeqRef.current !== seq) return;
        if (typeof preload.decode === 'function') {
          preload.decode().catch(() => undefined).finally(commitLoadedUrl);
        } else {
          commitLoadedUrl();
        }
      };
      preload.onerror = () => {
        if (cancelled || loadSeqRef.current !== seq) return;
        failedUrlsRef.current[resolvedHeroUrl] = true;
        setFailedUrls((prev) => ({ ...prev, [resolvedHeroUrl]: true }));
        if (requestedUrlRef.current === resolvedHeroUrl) {
          activeUrlRef.current = '';
          setVisibleSlot(null);
          cleanupTimer = window.setTimeout(() => {
            if (!cancelled && loadSeqRef.current === seq) {
              setHeroSlots(['', '']);
            }
          }, 520);
        }
      };
      preload.src = resolvedHeroUrl;
    }, 260);

    return () => {
      cancelled = true;
      if (activePreload) {
        activePreload.onload = null;
        activePreload.onerror = null;
      }
      if (rafId1) window.cancelAnimationFrame(rafId1);
      if (rafId2) window.cancelAnimationFrame(rafId2);
      if (settleTimer) window.clearTimeout(settleTimer);
      if (cleanupTimer) window.clearTimeout(cleanupTimer);
    };
  }, [isDynamicGameArt, resolvedHeroUrl]);

  useEffect(() => {
    const el = parallaxRef.current;
    if (!el) return;
    if (!isDynamicGameArt || paused || !stickCarouselActive) {
      el.style.transform = 'perspective(1200px) translate3d(0px, 0px, 0) rotateX(0deg) rotateY(0deg) scale3d(1, 1, 1)';
      return;
    }

    let targetX = rightStickRef.current.x;
    let targetY = rightStickRef.current.y;
    let curX = 0;
    let curY = 0;
    let rafId = 0;
    let lastTime = 0;

    const applyTransform = (x: number, y: number) => {
      const node = parallaxRef.current;
      if (!node) return;
      const tx = (-x * 10).toFixed(2);
      const ty = (-y * 8).toFixed(2);
      const rx = (-y * 1.6).toFixed(3);
      const ry = (x * 1.6).toFixed(3);
      node.style.transform = `perspective(1200px) translate3d(${tx}px, ${ty}px, 0) rotateX(${rx}deg) rotateY(${ry}deg) scale3d(1.035, 1.035, 1)`;
    };

    const tick = (now: number) => {
      const prev = lastTime || now;
      const dt = Math.min(0.05, Math.max(0.004, (now - prev) / 1000));
      lastTime = now;
      const alpha = 1 - Math.exp(-10 * dt);
      curX += (targetX - curX) * alpha;
      curY += (targetY - curY) * alpha;

      const settled =
        Math.abs(targetX) < 0.001 &&
        Math.abs(targetY) < 0.001 &&
        Math.abs(curX) < 0.0015 &&
        Math.abs(curY) < 0.0015;

      if (settled) {
        curX = 0;
        curY = 0;
        applyTransform(0, 0);
        rafId = 0;
        lastTime = 0;
        return;
      }

      applyTransform(curX, curY);
      rafId = window.requestAnimationFrame(tick);
    };

    const ensureLoop = () => {
      if (!rafId) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    applyTransform(0, 0);
    if (Math.abs(targetX) > 0.001 || Math.abs(targetY) > 0.001) {
      ensureLoop();
    }

    const unsubscribe = subscribeRightStick((sx, sy) => {
      targetX = sx;
      targetY = sy;
      ensureLoop();
    });

    return () => {
      unsubscribe();
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [isDynamicGameArt, paused, rightStickRef, stickCarouselActive, subscribeRightStick]);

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
    let cachedGradients: CanvasGradient[] = [];

    const rebuildGradients = () => {
      cachedGradients = [];
      if (theme.visualStyle === 'waves' || theme.visualStyle === 'aurora') {
        for (let w = 0; w < 3; w++) {
          const baseY = height * (0.38 + w * 0.14);
          const amp = height * (0.07 + w * 0.025);
          const grad = ctx.createLinearGradient(0, baseY - amp, width, height);
          const color =
            w === 0
              ? theme.accentHex
              : w === 1
                ? theme.secondaryHex
                : theme.retroColors?.[2] || theme.accentHex;
          grad.addColorStop(0, `${color}${w === 0 ? '24' : '14'}`);
          grad.addColorStop(1, 'rgba(0,0,0,0)');
          cachedGradients.push(grad);
        }
      }
    };

    rebuildGradients();

    const onResize = () => {
      if (!canvas) return;
      width = canvas.width = window.innerWidth;
      height = canvas.height = window.innerHeight;
      rebuildGradients();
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
      if (disposed || document.hidden) {
        rafId = 0;
        return;
      }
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

          if (cachedGradients[w]) {
            ctx.fillStyle = cachedGradients[w];
            ctx.fill();
          }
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

    const onVisibilityChange = () => {
      if (disposed) return;
      if (document.hidden) {
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else if (!rafId) {
        rafId = requestAnimationFrame(renderFrame);
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    if (!document.hidden) {
      rafId = requestAnimationFrame(renderFrame);
    }

    return () => {
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisibilityChange);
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

      {isDynamicGameArt && (
        <div
          ref={parallaxRef}
          className="absolute inset-0 overflow-hidden"
          style={{
            transform: 'perspective(1200px) translate3d(0px, 0px, 0) rotateX(0deg) rotateY(0deg) scale3d(1.035, 1.035, 1)',
          }}
        >
          {([0, 1] as const).map((slotIdx) => {
            const url = heroSlots[slotIdx];
            const hasValidUrl = Boolean(url) && !failedUrls[url];
            const isVisible = hasValidUrl && visibleSlot === slotIdx;

            return (
              <div
                key={slotIdx}
                className={`aether-hero-layer ${
                  isVisible ? 'aether-hero-layer--visible' : ''
                } absolute inset-0 overflow-hidden`}
                style={{
                  zIndex: isVisible ? 2 : 1,
                  opacity: isVisible ? 1 : 0,
                  transform: 'translate3d(0, 0, 0)',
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
                      decoding="async"
                      referrerPolicy="no-referrer"
                      onError={() => {
                        failedUrlsRef.current[url] = true;
                        setFailedUrls((prev) => ({ ...prev, [url]: true }));
                      }}
                      className={`w-full h-full object-cover ${
                        paused || !isVisible
                          ? 'aether-hero-kenburns-paused'
                          : 'aether-hero-kenburns'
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
        </div>
      )}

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

export const ThemeBackdrop = React.memo(ThemeBackdropInner);
