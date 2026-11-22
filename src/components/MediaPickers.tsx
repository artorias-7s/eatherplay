import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import {
  SAFE_EMOJI_ENTRIES,
  SAFE_PG_GIFS,
  SafeGifItem,
  searchSafePgGifs,
} from '../utils/safetyModeration';

interface SmartGifImageProps {
  src: string;
  previewUrl?: string;
  mp4Url?: string;
  alt: string;
  className?: string;
}

/**
 * Memory-conscious animated media component:
 * Pauses off-screen videos/GIFs using IntersectionObserver so RAM & GPU stay light.
 */
export const SmartGifImage: React.FC<SmartGifImageProps> = ({
  src,
  previewUrl,
  mp4Url,
  alt,
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [inView, setInView] = useState(true);
  const [mp4Failed, setMp4Failed] = useState(false);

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
      { rootMargin: '80px' },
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
      <div ref={containerRef} className="overflow-hidden bg-black/30">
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

  return (
    <div ref={containerRef} className="overflow-hidden bg-black/30">
      <img
        src={previewUrl || src}
        alt={alt}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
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

interface SearchableGifPickerProps {
  onSelectGif: (url: string, title: string) => void;
  columns?: 2 | 4;
}

export const SearchableGifPicker: React.FC<SearchableGifPickerProps> = ({
  onSelectGif,
  columns = 2,
}) => {
  const [query, setQuery] = useState('');
  const [gifs, setGifs] = useState<SafeGifItem[]>(
    () => cachedTrendingGifs || SAFE_PG_GIFS,
  );
  const [searching, setSearching] = useState(!cachedTrendingGifs);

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

  return (
    <div className="p-2.5 rounded-xl bg-black/75 border border-white/15 space-y-2">
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search GIFs (gta 6, elden ring, memes, gg)..."
            className="w-full bg-black/50 border border-white/10 rounded-lg pl-8 pr-2.5 py-1.5 text-xs text-white placeholder:text-slate-500"
          />
        </div>
        <span className="px-2 py-1 rounded-md bg-emerald-500/15 border border-emerald-400/30 text-[10px] font-semibold text-emerald-300 shrink-0">
          PG Safe
        </span>
      </div>

      {searching ? (
        <p className="text-[11px] text-slate-400 text-center py-4">
          {query.trim() ? 'Searching GIFs...' : 'Loading trending GIFs...'}
        </p>
      ) : gifs.length === 0 ? (
        <p className="text-[11px] text-slate-400 text-center py-4">
          No safe GIFs matched that search.
        </p>
      ) : (
        <div
          className={`max-h-44 overflow-y-auto launcher-scroll grid ${
            columns === 4 ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-2'
          } gap-2`}
        >
          {gifs.map((g) => (
            <button
              key={g.id}
              type="button"
              data-focusable="true"
              onClick={() => onSelectGif(g.url, g.title)}
              className="rounded-lg overflow-hidden border border-white/10 hover:border-white/40 text-left bg-black/40"
            >
              <SmartGifImage
                src={g.url}
                previewUrl={g.previewUrl}
                mp4Url={g.mp4Url}
                alt={g.title}
                className="w-full h-16 object-cover"
              />
              <p className="px-2 py-1 text-[10px] text-slate-200 truncate">{g.title}</p>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
