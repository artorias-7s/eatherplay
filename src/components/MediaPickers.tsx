import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import {
  useController,
  useControllerScopeActions,
} from '../context/ControllerContext';
import {
  SAFE_EMOJI_ENTRIES,
  SAFE_PG_GIFS,
  SafeGifItem,
  searchSafePgGifs,
} from '../utils/safetyModeration';
import { ChatActivityKind } from '../utils/supabaseClient';
import { AvatarMedia } from './AvatarMedia';

interface TypingDotsBubbleProps {
  participants: {
    id: string;
    username: string;
    avatarUrl?: string;
    avatarIsVideo?: boolean;
    accentColor?: string;
    kind: Exclude<ChatActivityKind, 'idle'>;
  }[];
}

export const TypingDotsBubble: React.FC<TypingDotsBubbleProps> = ({
  participants,
}) => {
  if (participants.length === 0) return null;

  const choosingGifUsers = participants.filter((p) => p.kind === 'choosing_gif');
  const primary = participants[0];
  let statusText = '';
  if (participants.length === 1) {
    statusText =
      primary.kind === 'choosing_gif' ? 'is choosing a GIF' : 'is typing';
  } else if (choosingGifUsers.length > 0) {
    statusText = `${participants.length} people typing / choosing a GIF`;
  } else {
    statusText = `${participants.length} people typing`;
  }

  return (
    <div
      className="flex items-end gap-2 pt-1"
      aria-live="polite"
      aria-label={`${primary.username} ${statusText}`}
    >
      {primary.avatarUrl ? (
        <div className="w-6 h-6 rounded-full overflow-hidden border border-white/15 shrink-0 mb-0.5">
          <AvatarMedia
            src={primary.avatarUrl}
            isVideo={primary.avatarIsVideo}
            alt={primary.username}
            fallbackText={primary.username}
            accentColor={primary.accentColor}
            className="w-6 h-6 rounded-full object-cover"
            fallbackClassName="w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold text-white"
          />
        </div>
      ) : (
        <div
          className="w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold text-white border border-white/15 shrink-0 mb-0.5"
          style={{ backgroundColor: primary.accentColor || '#3B82F6' }}
        >
          {primary.username.slice(0, 1).toUpperCase()}
        </div>
      )}

      <div className="inline-flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl bg-white/10 border border-white/15 text-xs text-slate-200 shadow-sm">
        <span className="inline-flex items-center gap-1" aria-hidden="true">
          <span
            className="w-1.5 h-1.5 rounded-full bg-sky-300 animate-bounce"
            style={{ animationDelay: '0ms', animationDuration: '900ms' }}
          />
          <span
            className="w-1.5 h-1.5 rounded-full bg-sky-300 animate-bounce"
            style={{ animationDelay: '160ms', animationDuration: '900ms' }}
          />
          <span
            className="w-1.5 h-1.5 rounded-full bg-sky-300 animate-bounce"
            style={{ animationDelay: '320ms', animationDuration: '900ms' }}
          />
        </span>
        <span className="text-[11px] text-slate-300 font-medium">
          {participants.length === 1
            ? `${primary.username} ${statusText}`
            : statusText}
        </span>
      </div>
    </div>
  );
};

interface SmartGifImageProps {
  src: string;
  previewUrl?: string;
  mp4Url?: string;
  alt: string;
  className?: string;
  wrapperClassName?: string;
}

export const SmartGifImage: React.FC<SmartGifImageProps> = ({
  src,
  previewUrl,
  mp4Url,
  alt,
  className = '',
  wrapperClassName = 'inline-flex max-w-full overflow-hidden items-center justify-center',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [inView, setInView] = useState(true);
  const [mp4Failed, setMp4Failed] = useState(false);
  const [imgFallback, setImgFallback] = useState(false);

  useEffect(() => {
    setMp4Failed(false);
    setImgFallback(false);
  }, [src, previewUrl, mp4Url]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) {
          setInView(entry.isIntersecting);
        }
      },
      { rootMargin: '120px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    if (inView) {
      vid.play().catch(() => undefined);
    } else {
      vid.pause();
    }
  }, [inView]);

  if (mp4Url && !mp4Failed) {
    return (
      <div ref={containerRef} className={wrapperClassName}>
        <video
          ref={videoRef}
          src={mp4Url}
          autoPlay={inView}
          loop
          muted
          playsInline
          onError={() => setMp4Failed(true)}
          className={className}
        />
      </div>
    );
  }

  const resolvedImgSrc = !imgFallback && previewUrl ? previewUrl : src;

  return (
    <div ref={containerRef} className={wrapperClassName}>
      <img
        src={resolvedImgSrc}
        alt={alt}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => {
          if (!imgFallback && previewUrl && previewUrl !== src) {
            setImgFallback(true);
          }
        }}
        className={className}
      />
    </div>
  );
};

interface SearchableEmojiPickerProps {
  onSelectEmoji: (emoji: string) => void;
  compact?: boolean;
}

export const SearchableEmojiPicker: React.FC<SearchableEmojiPickerProps> = ({
  onSelectEmoji,
  compact = false,
}) => {
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return SAFE_EMOJI_ENTRIES;
    return SAFE_EMOJI_ENTRIES.filter(
      (item) =>
        item.name.toLowerCase().includes(term) ||
        item.keywords.some((k) => k.includes(term)),
    );
  }, [query]);

  return (
    <div className="p-2.5 rounded-xl bg-black/75 border border-white/15 space-y-2">
      <div className="relative">
        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search emojis (fire, trophy, gg, lol)..."
          className="w-full bg-black/50 border border-white/10 rounded-lg pl-8 pr-2.5 py-1.5 text-xs text-white placeholder:text-slate-500"
        />
      </div>

      {filtered.length === 0 ? (
        <p className="text-[11px] text-slate-400 text-center py-3">
          No matching safe emojis found.
        </p>
      ) : (
        <div className="max-h-36 overflow-y-auto launcher-scroll flex flex-wrap gap-1">
          {filtered.map((item) => (
            <button
              key={item.name + item.emoji}
              type="button"
              data-focusable="true"
              title={item.name}
              onClick={() => onSelectEmoji(item.emoji)}
              className={`${
                compact ? 'w-7 h-7 text-sm' : 'w-8 h-8 text-base'
              } rounded-lg hover:bg-white/15 flex items-center justify-center transition-colors`}
            >
              {item.emoji}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

let cachedTrendingGifs: SafeGifItem[] | null = null;

const GIF_QUICK_TAGS: { label: string; query: string }[] = [
  { label: 'Trending', query: '' },
  { label: 'GG', query: 'gg' },
  { label: 'Victory', query: 'victory' },
  { label: 'Funny', query: 'funny' },
  { label: 'Hype', query: 'hype' },
  { label: 'Gaming', query: 'gaming' },
];

export const GIF_PICKER_VISIBLE_TARGET = 4;

interface SearchableGifPickerProps {
  onSelectGif: (url: string, title: string) => void;
  onClose?: () => void;
  columns?: 2 | 3 | 4;
  variant?: 'modal' | 'inline';
}

export const SearchableGifPicker: React.FC<SearchableGifPickerProps> = ({
  onSelectGif,
  onClose,
  columns = 2,
  variant = 'modal',
}) => {
  const [query, setQuery] = useState('');
  const [gifs, setGifs] = useState<SafeGifItem[]>(
    () => cachedTrendingGifs || SAFE_PG_GIFS,
  );
  const [searching, setSearching] = useState(!cachedTrendingGifs);
  const gridScrollRef = useRef<HTMLDivElement | null>(null);
  const { gamepadConnected, rightStickRef, subscribeRightStick } = useController();

  useControllerScopeActions(
    'modal',
    {
      onBack: onClose,
    },
    variant === 'modal' && Boolean(onClose),
  );

  useEffect(() => {
    if (variant !== 'modal' || !onClose) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, variant]);

  useEffect(() => {
    let targetY = rightStickRef.current.y;
    let rafId = 0;
    let lastTime = 0;

    const tick = (now: number) => {
      const prev = lastTime || now;
      const dt = Math.min(0.05, Math.max(0.004, (now - prev) / 1000));
      lastTime = now;

      const container = gridScrollRef.current;
      if (container && Math.abs(targetY) > 0.14) {
        const speedPxPerSec = 680;
        container.scrollTop += targetY * speedPxPerSec * dt;
        rafId = window.requestAnimationFrame(tick);
      } else {
        rafId = 0;
        lastTime = 0;
      }
    };

    const ensureLoop = () => {
      if (!rafId && Math.abs(targetY) > 0.14) {
        lastTime = performance.now();
        rafId = window.requestAnimationFrame(tick);
      }
    };

    if (Math.abs(targetY) > 0.14) {
      ensureLoop();
    }

    const unsubscribe = subscribeRightStick((_sx, sy) => {
      targetY = sy;
      ensureLoop();
    });

    return () => {
      unsubscribe();
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [rightStickRef, subscribeRightStick]);

  useEffect(() => {
    let cancelled = false;
    const trimmed = query.trim();

    if (!trimmed) {
      if (cachedTrendingGifs && cachedTrendingGifs.length > 0) {
        setGifs(cachedTrendingGifs);
        setSearching(false);
        return;
      }
      setSearching(true);
      searchSafePgGifs('')
        .then((results) => {
          if (cancelled) return;
          const next = results.length > 0 ? results : SAFE_PG_GIFS;
          cachedTrendingGifs = next;
          setGifs(next);
        })
        .catch(() => {
          if (!cancelled) setGifs(SAFE_PG_GIFS);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
      return () => {
        cancelled = true;
      };
    }

    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const results = await searchSafePgGifs(trimmed);
        if (!cancelled) {
          setGifs(results);
        }
      } finally {
        if (!cancelled) {
          setSearching(false);
        }
      }
    }, 240);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  useEffect(() => {
    if (gridScrollRef.current) {
      gridScrollRef.current.scrollTop = 0;
    }
  }, [query]);

  const masonryColsClass =
    columns === 4
      ? 'columns-2 md:columns-3 lg:columns-4'
      : columns === 3
        ? 'columns-2 md:columns-3'
        : 'columns-2';

  const pickerBody = (
    <div
      className={
        variant === 'modal'
          ? 'w-full max-w-2xl rounded-2xl bg-[#0A0E18] border border-white/20 shadow-2xl p-4 sm:p-5 flex flex-col gap-3.5'
          : 'p-3.5 rounded-2xl bg-[#0A0E18]/95 border border-white/20 space-y-3 shadow-2xl'
      }
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <h3 className="font-display text-base font-semibold text-white">
            GIFs
          </h3>
          <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/30 text-[10px] font-semibold text-emerald-300 shrink-0">
            PG Safe
          </span>
          {gifs.length > GIF_PICKER_VISIBLE_TARGET && (
            <span className="hidden sm:inline-flex text-[11px] text-slate-400 truncate">
              {gamepadConnected
                ? 'Right Stick ↕ or Scroll for more'
                : 'Scroll down/up for more'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {gifs.length > GIF_PICKER_VISIBLE_TARGET && (
            <>
              <button
                type="button"
                onClick={() =>
                  gridScrollRef.current?.scrollBy({ top: -220, behavior: 'smooth' })
                }
                aria-label="Scroll GIFs Up"
                title="Scroll Up"
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 hover:text-white transition-colors"
              >
                <ChevronUp className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() =>
                  gridScrollRef.current?.scrollBy({ top: 220, behavior: 'smooth' })
                }
                aria-label="Scroll GIFs Down"
                title="Scroll Down"
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 hover:text-white transition-colors"
              >
                <ChevronDown className="w-4 h-4" />
              </button>
            </>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close GIF Picker"
              className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-slate-200 hover:text-white transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            autoFocus={variant === 'modal'}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search GIFs (gta 6, elden ring, memes, gg)..."
            className="w-full bg-black/55 border border-white/15 rounded-xl pl-9 pr-3 py-2 text-xs sm:text-sm text-white placeholder:text-slate-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {GIF_QUICK_TAGS.map((tag) => {
            const active = query.trim().toLowerCase() === tag.query;
            return (
              <button
                key={tag.label}
                type="button"
                onClick={() => setQuery(tag.query)}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition-colors ${
                  active
                    ? 'bg-white text-[#06080D] border-white'
                    : 'bg-white/5 hover:bg-white/15 border-white/10 text-slate-300 hover:text-white'
                }`}
              >
                {tag.label}
              </button>
            );
          })}
        </div>
      </div>

      {searching ? (
        <div className="h-[416px] sm:h-[448px] flex items-center justify-center">
          <p className="text-xs text-slate-400">
            {query.trim() ? 'Searching GIFs...' : 'Loading trending GIFs...'}
          </p>
        </div>
      ) : gifs.length === 0 ? (
        <div className="h-[416px] sm:h-[448px] flex items-center justify-center">
          <p className="text-xs text-slate-400">
            No safe GIFs matched that search.
          </p>
        </div>
      ) : (
        <div
          ref={gridScrollRef}
          className={`${
            variant === 'modal'
              ? 'h-[416px] sm:h-[448px]'
              : 'max-h-[380px]'
          } overflow-y-auto launcher-scroll pr-1`}
        >
          <div className={`${masonryColsClass} gap-3 space-y-3`}>
            {gifs.map((g) => (
              <div key={g.id} className="break-inside-avoid">
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => onSelectGif(g.url, g.title)}
                  className="group w-full rounded-xl overflow-hidden border border-white/15 hover:border-white/50 text-left bg-black/35 flex flex-col transition-colors"
                >
                  <SmartGifImage
                    src={g.url}
                    previewUrl={g.previewUrl}
                    mp4Url={g.mp4Url}
                    alt={g.title}
                    wrapperClassName="w-full overflow-hidden flex items-center justify-center"
                    className="w-full h-auto block transition-transform duration-200 group-hover:scale-[1.02]"
                  />
                  <p className="px-2.5 py-1.5 text-[11px] font-medium text-slate-200 truncate border-t border-white/10 bg-black/40">
                    {g.title}
                  </p>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  if (variant === 'modal') {
    return (
      <div
        data-controller-scope="modal"
        data-scope-id="gif-picker"
        className="fixed inset-0 z-[85] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 sm:p-6"
        role="dialog"
        aria-modal="true"
        aria-label="Choose a GIF"
        onClick={() => onClose?.()}
      >
        {pickerBody}
      </div>
    );
  }

  return pickerBody;
};
