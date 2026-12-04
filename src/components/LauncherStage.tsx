import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { ExeGame, ThemeId } from '../types/launcher';
import { GameCard2D } from './GameCard2D';

interface LauncherStageProps {
  games: ExeGame[];
  themeId: ThemeId;
  selectedIndex: number;
  navDirection?: 1 | -1;
  gameRunning?: boolean;
  onSelectIndex: (index: number) => void;
  onLaunchSelected: () => void;
}

interface TrackMetrics {
  viewportWidth: number;
  firstCenterX: number;
  stride: number;
}

const LauncherStageInner: React.FC<LauncherStageProps> = ({
  games,
  themeId,
  selectedIndex,
  navDirection = 1,
  gameRunning = false,
  onSelectIndex,
  onLaunchSelected,
}) => {
  const { t } = useLanguage();
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef<(HTMLDivElement | null)[]>([]);
  const wheelStampRef = useRef(0);
  const wheelDeltaAccRef = useRef(0);

  const [metrics, setMetrics] = useState<TrackMetrics>({
    viewportWidth: 0,
    firstCenterX: 0,
    stride: 0,
  });
  const [transitionReady, setTransitionReady] = useState(false);

  const measureTrack = useCallback(() => {
    const viewport = viewportRef.current;
    const firstCard = cardRefs.current[0];
    if (!viewport || !firstCard) return;

    const secondCard = cardRefs.current[1];
    const viewportWidth = viewport.clientWidth;
    const firstCenterX = firstCard.offsetLeft + firstCard.offsetWidth / 2;
    const stride = secondCard
      ? secondCard.offsetLeft - firstCard.offsetLeft
      : firstCard.offsetWidth + 32;

    setMetrics((prev) =>
      prev.viewportWidth === viewportWidth &&
      prev.firstCenterX === firstCenterX &&
      prev.stride === stride
        ? prev
        : { viewportWidth, firstCenterX, stride },
    );
  }, []);

  useLayoutEffect(() => {
    measureTrack();
  }, [measureTrack, games.length]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;

    const rafId = window.requestAnimationFrame(() => {
      setTransitionReady(true);
    });

    const observer = new ResizeObserver(() => {
      measureTrack();
    });
    observer.observe(viewport);
    if (cardRefs.current[0]) {
      observer.observe(cardRefs.current[0]);
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [measureTrack, games.length]);

  const handleWheel = useCallback(
    (e: React.WheelEvent<HTMLDivElement>) => {
      if (games.length <= 1) return;
      const dominantDelta =
        Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (dominantDelta === 0) return;

      wheelDeltaAccRef.current += dominantDelta;
      const now = performance.now();
      if (now - wheelStampRef.current < 95 || Math.abs(wheelDeltaAccRef.current) < 24) {
        return;
      }

      const direction = wheelDeltaAccRef.current > 0 ? 1 : -1;
      wheelDeltaAccRef.current = 0;
      wheelStampRef.current = now;
      onSelectIndex(selectedIndex + direction);
    },
    [games.length, onSelectIndex, selectedIndex],
  );

  const trackOffsetX =
    metrics.viewportWidth > 0 && metrics.firstCenterX > 0
      ? Math.round(
          (metrics.viewportWidth / 2 -
            (metrics.firstCenterX + selectedIndex * metrics.stride)) *
            100,
        ) / 100
      : 0;

  return (
    <div
      ref={viewportRef}
      onWheel={handleWheel}
      className="w-full h-full flex items-center relative pb-14 pt-6 overflow-hidden"
      role="listbox"
      aria-label={t('Game Library Showcase')}
    >
      <div
        className={`flex items-center gap-7 sm:gap-9 py-14 ${
          transitionReady ? 'aether-carousel-track' : ''
        }`}
        style={{
          transform: `translate3d(${trackOffsetX}px, 0, 0)`,
        }}
      >
        {games.map((game, idx) => {
          const delta = idx - selectedIndex;
          const visualOffset = Math.max(-2, Math.min(2, delta));
          return (
            <div
              key={game.id}
              ref={(el) => {
                cardRefs.current[idx] = el;
              }}
              className="shrink-0"
            >
              <GameCard2D
                game={game}
                index={idx}
                themeId={themeId}
                isSelected={idx === selectedIndex}
                navDirection={navDirection}
                visualOffset={visualOffset}
                eagerImage={Math.abs(delta) <= 5}
                gameRunning={gameRunning}
                onSelectIndex={onSelectIndex}
                onLaunch={onLaunchSelected}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const LauncherStage = React.memo(LauncherStageInner);
