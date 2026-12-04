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
  const slotRefs = useRef<[HTMLDivElement | null, HTMLDivElement | null]>([null, null]);
  const imgRefs = useRef<[HTMLImageElement | null, HTMLImageElement | null]>([null, null]);
  const fadeAnimsRef = useRef<[Animation | null, Animation | null]>([null, null]);
  const kenBurnsAnimsRef = useRef<[Animation | null, Animation | null]>([null, null]);

  const theme = CONSOLE_THEMES[themeId] || CONSOLE_THEMES['aether-white-gold'];
  const { activeScope, launcherZone, rightStickRef, subscribeRightStick } = useController();
  const stickCarouselActive =
    activeScope === 'launcher' && launcherZone === 'carousel';

  const isDynamicGameArt = backgroundMode === 'dynamic-game';
  const resolvedHeroUrl = isDynamicGameArt ? dynamicHeroUrl || '' : '';

  const [heroSlots, setHeroSlots] = useState<[string, string]>(['', '']);
  const [visibleSlot, setVisibleSlot] = useState<0 | 1 | null>(null);
  const [failedUrls, setFailedUrls] = useState<Record<string, boolean>>({});

  const failedUrlsRef = useRef<Record<string, boolean>>({});
  const activeUrlRef = useRef<string>('');
  const requestedUrlRef = useRef<string>('');
  const activeSlotRef = useRef<0 | 1 | null>(null);
  const loadSeqRef = useRef<number>(0);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  useEffect(() => {
    const cancelSlotAnimations = (slotIdx: 0 | 1) => {
      try {
        fadeAnimsRef.current[slotIdx]?.cancel();
      } catch {
      }
      fadeAnimsRef.current[slotIdx] = null;
      try {
        kenBurnsAnimsRef.current[slotIdx]?.cancel();
      } catch {
      }
      kenBurnsAnimsRef.current[slotIdx] = null;
    };

    const fadeOutSlot = (slotIdx: 0 | 1, durationMs: number, onDone?: () => void) => {
      const slotEl = slotRefs.current[slotIdx];
      if (!slotEl) {
        onDone?.();
        return;
      }
      try {
        fadeAnimsRef.current[slotIdx]?.cancel();
      } catch {
      }
      fadeAnimsRef.current[slotIdx] = null;

      if (pausedRef.current || typeof slotEl.animate !== 'function') {
        slotEl.style.opacity = '0';
        onDone?.();
        return;
      }

      const computedOpacity = Number.parseFloat(getComputedStyle(slotEl).opacity || '1');
      const startOpacity = Number.isFinite(computedOpacity) ? computedOpacity : 1;
      if (startOpacity <= 0.01) {
        slotEl.style.opacity = '0';
        onDone?.();
        return;
      }

      const anim = slotEl.animate(
        [{ opacity: startOpacity }, { opacity: 0 }],
        {
          duration: durationMs,
          easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
          fill: 'forwards',
        },
      );
      fadeAnimsRef.current[slotIdx] = anim;
      anim.onfinish = () => {
        if (fadeAnimsRef.current[slotIdx] === anim) {
          fadeAnimsRef.current[slotIdx] = null;
        }
        slotEl.style.opacity = '0';
        try {
          anim.cancel();
        } catch {
        }
        onDone?.();
      };
    };

    let cancelled = false;
    let rafId1 = 0;
    let rafId2 = 0;
    let settleTimer = 0;
    let cleanupTimer = 0;
    let activePreload: HTMLImageElement | null = null;
    const seq = ++loadSeqRef.current;
    requestedUrlRef.current = resolvedHeroUrl;

    if (!isDynamicGameArt || !resolvedHeroUrl) {
      const prevSlot = activeSlotRef.current;
      activeUrlRef.current = '';
      activeSlotRef.current = null;
      setVisibleSlot(null);

      if (!isDynamicGameArt) {
        cancelSlotAnimations(0);
        cancelSlotAnimations(1);
        if (slotRefs.current[0]) slotRefs.current[0].style.opacity = '0';
        if (slotRefs.current[1]) slotRefs.current[1].style.opacity = '0';
        setHeroSlots(['', '']);
      } else if (prevSlot !== null) {
        fadeOutSlot(prevSlot, 460, () => {
          if (!cancelled && loadSeqRef.current === seq) {
            setHeroSlots(['', '']);
          }
        });
        cleanupTimer = window.setTimeout(() => {
          if (!cancelled && loadSeqRef.current === seq) {
            setHeroSlots(['', '']);
          }
        }, 560);
      } else {
        setHeroSlots(['', '']);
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

    if (failedUrlsRef.current[resolvedHeroUrl]) {
      const prevSlot = activeSlotRef.current;
      activeUrlRef.current = '';
      activeSlotRef.current = null;
      setVisibleSlot(null);
      if (prevSlot !== null) {
        fadeOutSlot(prevSlot, 420);
      }
      cleanupTimer = window.setTimeout(() => {
        if (!cancelled && loadSeqRef.current === seq) {
          setHeroSlots(['', '']);
        }
      }, 500);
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

      const prevSlot = activeSlotRef.current;
      const nextSlot: 0 | 1 = prevSlot === 0 ? 1 : 0;
      const oldSlot: 0 | 1 = nextSlot === 0 ? 1 : 0;

      activeUrlRef.current = resolvedHeroUrl;
      activeSlotRef.current = nextSlot;

      cancelSlotAnimations(nextSlot);
      if (slotRefs.current[nextSlot]) {
        slotRefs.current[nextSlot]!.style.opacity = '0';
      }

      setHeroSlots((prev) =>
        nextSlot === 0 ? [resolvedHeroUrl, prev[1]] : [prev[0], resolvedHeroUrl],
      );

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
            cancelled ||
            loadSeqRef.current !== seq ||
            activeSlotRef.current !== nextSlot
          ) {
            return;
          }

          setVisibleSlot(nextSlot);
          const nextSlotEl = slotRefs.current[nextSlot];
          const nextImgEl = imgRefs.current[nextSlot];

          if (nextSlotEl) {
            if (!pausedRef.current && typeof nextSlotEl.animate === 'function') {
              nextSlotEl.style.opacity = '0';
              const fadeAnim = nextSlotEl.animate(
                [{ opacity: 0 }, { opacity: 1 }],
                {
                  duration: 920,
                  easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
                  fill: 'forwards',
                },
              );
              fadeAnimsRef.current[nextSlot] = fadeAnim;
              fadeAnim.onfinish = () => {
                if (fadeAnimsRef.current[nextSlot] === fadeAnim) {
                  fadeAnimsRef.current[nextSlot] = null;
                }
                nextSlotEl.style.opacity = '1';
                try {
                  fadeAnim.cancel();
                } catch {
                }
              };
            } else {
              nextSlotEl.style.opacity = '1';
            }
          }

          if (nextImgEl) {
            if (!pausedRef.current && typeof nextImgEl.animate === 'function') {
              const kbAnim = nextImgEl.animate(
                [
                  { transform: 'scale3d(1.045, 1.045, 1)' },
                  { transform: 'scale3d(1, 1, 1)' },
                ],
                {
                  duration: 2600,
                  easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
                  fill: 'forwards',
                },
              );
              kenBurnsAnimsRef.current[nextSlot] = kbAnim;
              kbAnim.onfinish = () => {
                if (kenBurnsAnimsRef.current[nextSlot] === kbAnim) {
                  kenBurnsAnimsRef.current[nextSlot] = null;
                }
                nextImgEl.style.transform = 'scale3d(1, 1, 1)';
                try {
                  kbAnim.cancel();
                } catch {
                }
              };
            } else {
              nextImgEl.style.transform = 'scale3d(1, 1, 1)';
            }
          }

          if (prevSlot !== null && prevSlot === oldSlot) {
            fadeOutSlot(oldSlot, 640);
          }

          cleanupTimer = window.setTimeout(() => {
            if (
              !cancelled &&
              loadSeqRef.current === seq &&
              activeSlotRef.current === nextSlot
            ) {
              cancelSlotAnimations(oldSlot);
              if (slotRefs.current[oldSlot]) {
                slotRefs.current[oldSlot]!.style.opacity = '0';
              }
              setHeroSlots((prev) =>
                oldSlot === 0 ? ['', prev[1]] : [prev[0], ''],
              );
            }
          }, 960);
        });
      });
    };

    // Short settle beat skips redundant high-res decodes when rapidly scrubbing the carousel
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
          const prevSlot = activeSlotRef.current;
          activeUrlRef.current = '';
          activeSlotRef.current = null;
          setVisibleSlot(null);
          if (prevSlot !== null) {
            fadeOutSlot(prevSlot, 420);
          }
          cleanupTimer = window.setTimeout(() => {
            if (!cancelled && loadSeqRef.current === seq) {
              setHeroSlots(['', '']);
            }
          }, 500);
        }
      };
      preload.src = resolvedHeroUrl;
    }, 180);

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
    if (!paused) return;
    ([0, 1] as const).forEach((slotIdx) => {
      try {
        fadeAnimsRef.current[slotIdx]?.finish();
      } catch {
      }
      fadeAnimsRef.current[slotIdx] = null;
      try {
        kenBurnsAnimsRef.current[slotIdx]?.finish();
      } catch {
      }
      kenBurnsAnimsRef.current[slotIdx] = null;
    });
  }, [paused]);

  const stickCarouselActiveRef = useRef(stickCarouselActive);
  stickCarouselActiveRef.current = stickCarouselActive;
  const ensureParallaxLoopRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    ensureParallaxLoopRef.current?.();
  }, [stickCarouselActive]);

  useEffect(() => {
    const el = parallaxRef.current;
    if (!el) return;
    if (!isDynamicGameArt || paused) {
      el.style.transform = 'none';
      return;
    }

    let targetX = stickCarouselActiveRef.current ? rightStickRef.current.x : 0;
    let targetY = stickCarouselActiveRef.current ? rightStickRef.current.y : 0;
    let curX = 0;
    let curY = 0;
    let rafId = 0;
    let lastTime = 0;

    const applyTransform = (x: number, y: number, active: boolean) => {
      const node = parallaxRef.current;
      if (!node) return;
      if (!active) {
        node.style.transform = 'translate3d(0, 0, 0) scale3d(1.035, 1.035, 1)';
        return;
      }
      const tx = (-x * 12).toFixed(2);
      const ty = (-y * 9).toFixed(2);
      node.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale3d(1.035, 1.035, 1)`;
    };

    const tick = (now: number) => {
      const prev = lastTime || now;
      const dt = Math.min(0.05, Math.max(0.001, (now - prev) / 1000));
      lastTime = now;
      const desiredX = stickCarouselActiveRef.current ? targetX : 0;
      const desiredY = stickCarouselActiveRef.current ? targetY : 0;
      const alpha = 1 - Math.exp(-10 * dt);
      curX += (desiredX - curX) * alpha;
      curY += (desiredY - curY) * alpha;

      const settled =
        Math.abs(desiredX) < 0.001 &&
        Math.abs(desiredY) < 0.001 &&
        Math.abs(curX) < 0.0015 &&
        Math.abs(curY) < 0.0015;

      if (settled) {
        curX = 0;
        curY = 0;
        applyTransform(0, 0, false);
        rafId = 0;
        lastTime = 0;
        return;
      }

      applyTransform(curX, curY, true);
      rafId = window.requestAnimationFrame(tick);
    };

    const ensureLoop = () => {
      if (!rafId) {
        rafId = window.requestAnimationFrame(tick);
      }
    };
    ensureParallaxLoopRef.current = ensureLoop;

    if (Math.abs(targetX) > 0.001 || Math.abs(targetY) > 0.001) {
      ensureLoop();
    } else {
      applyTransform(0, 0, false);
    }

    const unsubscribe = subscribeRightStick((sx, sy) => {
      const nx = stickCarouselActiveRef.current ? sx : 0;
      const ny = stickCarouselActiveRef.current ? sy : 0;
      targetX = nx;
      targetY = ny;
      if (Math.abs(nx) > 0.001 || Math.abs(ny) > 0.001 || Math.abs(curX) > 0.0015 || Math.abs(curY) > 0.0015) {
        ensureLoop();
      }
    });

    return () => {
      ensureParallaxLoopRef.current = null;
      unsubscribe();
      if (rafId) window.cancelAnimationFrame(rafId);
      if (parallaxRef.current) {
        parallaxRef.current.style.transform = 'none';
      }
    };
  }, [isDynamicGameArt, paused, rightStickRef, subscribeRightStick]);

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
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    if (paused) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }

    let disposed = false;
    let rafId = 0;
    let dpr = 1;
    let width = Math.max(320, window.innerWidth);
    let height = Math.max(200, window.innerHeight);
    let windowFocused = typeof document !== 'undefined' ? document.hasFocus() : true;

    const computeCanvasScale = (w: number, h: number) => {
      const rawDpr = window.devicePixelRatio || 1;
      // Soft ambient waves & particles upscale cleanly via GPU bilinear filtering, avoiding 2M+ pixel Canvas2D fills on Intel CPUs
      const budgetScale = Math.sqrt((960 * 540) / Math.max(1, w * h));
      return Math.max(0.5, Math.min(1.0, rawDpr, budgetScale));
    };

    const applyCanvasSize = () => {
      width = Math.max(320, window.innerWidth);
      height = Math.max(200, window.innerHeight);
      dpr = computeCanvasScale(width, height);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.imageSmoothingEnabled = true;
    };

    applyCanvasSize();
    let cachedGradients: CanvasGradient[] = [];

    // Pre-render particle dot sprite once per theme to replace 28 arc() tessellations per frame with fast blits
    const dotSpriteSize = 16;
    const dotSpriteRadius = 6;
    const dotSprite = document.createElement('canvas');
    dotSprite.width = dotSpriteSize;
    dotSprite.height = dotSpriteSize;
    const dotCtx = dotSprite.getContext('2d');
    if (dotCtx) {
      dotCtx.fillStyle = theme.accentHex;
      dotCtx.beginPath();
      dotCtx.arc(dotSpriteSize / 2, dotSpriteSize / 2, dotSpriteRadius, 0, Math.PI * 2);
      dotCtx.fill();
    }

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
      applyCanvasSize();
      rebuildGradients();
    };
    const onWindowFocus = () => {
      windowFocused = true;
    };
    const onWindowBlur = () => {
      windowFocused = false;
    };
    window.addEventListener('resize', onResize, { passive: true });
    window.addEventListener('focus', onWindowFocus, { passive: true });
    window.addEventListener('blur', onWindowBlur, { passive: true });

    const particles: Particle[] = Array.from({ length: 28 }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      r: 0.9 + Math.random() * 1.6,
      vx: (Math.random() - 0.5) * 12,
      vy: -9 - Math.random() * 14,
      alpha: 0.18 + Math.random() * 0.45,
      phase: Math.random() * Math.PI * 2,
    }));

    let t = 0;
    let lastDrawAt = 0;
    const spriteRadiusScale = dotSpriteSize / (dotSpriteRadius * 2);

    const renderFrame = (now: number) => {
      rafId = 0;
      if (disposed || document.hidden) {
        return;
      }

      // Pace ambient backdrop at native 60Hz (skipping redundant 144Hz/240Hz intermediate draws) and ~30fps when unfocused
      const minFrameMs = windowFocused ? 11.5 : 30;
      if (lastDrawAt > 0 && now - lastDrawAt < minFrameMs) {
        rafId = requestAnimationFrame(renderFrame);
        return;
      }

      const dtSec =
        lastDrawAt > 0
          ? Math.min(0.06, Math.max(0.001, (now - lastDrawAt) / 1000))
          : 0.0167;
      lastDrawAt = now;

      ctx.clearRect(0, 0, width, height);

      if (theme.visualStyle === 'waves' || theme.visualStyle === 'aurora') {
        const waveStep = Math.max(40, Math.round(width / 18));
        for (let w = 0; w < 3; w++) {
          ctx.beginPath();
          const baseY = height * (0.38 + w * 0.14);
          const amp = height * (0.07 + w * 0.025);
          ctx.moveTo(0, height);
          for (let x = 0; x <= width; x += waveStep) {
            const y =
              baseY +
              Math.sin(x * 0.0024 + t * (0.65 + w * 0.2) + w * 1.6) * amp +
              Math.cos(x * 0.0012 - t * 0.4) * (amp * 0.45);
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

      for (let i = 0; i < particles.length; i += 1) {
        const p = particles[i];
        p.x += p.vx * dtSec;
        p.y += p.vy * dtSec;
        p.phase += 1.2 * dtSec;
        if (p.y < -12) {
          p.y = height + 12;
          p.x = Math.random() * width;
        }
        if (p.x < -12) p.x = width + 12;
        if (p.x > width + 12) p.x = -12;

        const twinkle = 0.55 + Math.sin(p.phase) * 0.45;
        ctx.globalAlpha = p.alpha * twinkle;
        const drawHalf = p.r * spriteRadiusScale;
        ctx.drawImage(dotSprite, p.x - drawHalf, p.y - drawHalf, drawHalf * 2, drawHalf * 2);
      }
      ctx.globalAlpha = 1;

      t += 0.84 * dtSec;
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
        lastDrawAt = 0;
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
      window.removeEventListener('focus', onWindowFocus);
      window.removeEventListener('blur', onWindowBlur);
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
        >
          {([0, 1] as const).map((slotIdx) => {
            const url = heroSlots[slotIdx];
            const hasValidUrl = Boolean(url) && !failedUrls[url];
            const isVisible = hasValidUrl && visibleSlot === slotIdx;

            return (
              <div
                key={slotIdx}
                ref={(el) => {
                  slotRefs.current[slotIdx] = el;
                }}
                className="aether-hero-layer absolute inset-0 overflow-hidden"
                style={{
                  zIndex: isVisible ? 2 : 1,
                  transform: 'translate3d(0, 0, 0)',
                }}
              >
                {hasValidUrl && (
                  <>
                    <img
                      ref={(el) => {
                        imgRefs.current[slotIdx] = el;
                      }}
                      src={url}
                      alt=""
                      aria-hidden="true"
                      decoding="sync"
                      referrerPolicy="no-referrer"
                      onError={() => {
                        failedUrlsRef.current[url] = true;
                        setFailedUrls((prev) => ({ ...prev, [url]: true }));
                      }}
                      className="aether-hero-kenburns-img w-full h-full object-cover"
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
