import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  ExternalLink,
  Newspaper,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { useController, useControllerScopeActions } from '../context/ControllerContext';
import { useLanguage } from '../context/LanguageContext';
import { AppLanguage, NewsArticle, NewsTopic, ThemeId } from '../types/launcher';
import { audioEngine } from '../utils/audioEngine';
import {
  fetchGamingNewsFeed,
  isElectronRuntime,
  sanitizeSafeExternalUrl,
} from '../utils/platformBridge';
import { CONSOLE_THEMES } from '../utils/themes';
import { ControllerGlyph } from './ControllerGlyph';

interface NewsHubModalProps {
  isOpen: boolean;
  themeId: ThemeId;
  onClose: () => void;
}

type TopicFilter = 'all' | NewsTopic;

const TOPIC_OPTIONS: { id: TopicFilter; label: string }[] = [
  { id: 'all', label: 'All Stories' },
  { id: 'pc', label: 'PC & Hardware' },
  { id: 'updates', label: 'Releases & Updates' },
  { id: 'features', label: 'Reviews & Features' },
  { id: 'deals', label: 'Deals & Free' },
];

const TOPIC_LABELS: Record<NewsTopic, string> = {
  general: 'Gaming News',
  pc: 'PC & Hardware',
  updates: 'Release / Update',
  features: 'Feature / Review',
  deals: 'Deal / Giveaway',
};

function formatRelativeTime(iso: string, language: AppLanguage): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return language === 'fr' ? 'Récent' : 'Recent';
  const diffMin = Math.max(1, Math.floor((Date.now() - ts) / 60000));
  if (diffMin < 60) {
    return language === 'fr' ? `il y a ${diffMin} min` : `${diffMin}m ago`;
  }
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) {
    return language === 'fr' ? `il y a ${diffHr} h` : `${diffHr}h ago`;
  }
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) {
    return language === 'fr' ? `il y a ${diffDay} j` : `${diffDay}d ago`;
  }
  return new Date(ts).toLocaleDateString(language === 'fr' ? 'fr-FR' : [], {
    month: 'short',
    day: 'numeric',
  });
}

const AUTO_REFRESH_INTERVAL_MS = 2 * 60 * 1000;

const CLIENT_NSFW_TEXT_RE =
  /(?:^|[\s([\["'-])(?:18\+|plus\s*18|\+18)(?=$|[\s)\]"\'.,!?:/-])|\b(nsfw|adults?[\s-]+only|ao[\s-]+rated|nc-?17|x-?rated|r-?18|r18|eroge|hentai|ecchi|porn|pornograph\w*|xxx|onlyfans|fansly|chaturbate|camgirl|camboy|strip\s*club|strip\s*poker|stripping\s*game|sex|sexual\w*|sexually|nude|nudity|naked|topless|bottomless|erotic\w*|lewd|fetish\w*|bdsm|kink\w*|lingerie|bikini\s+mod|nude\s+mod|nsfw\s+mod|adult\s+mod|jiggle\s+physics|boob\w*|breasts?|cleavage|genital\w*|penis\w*|vagina\w*|orgasm\w*|masturbat\w*|prostitut\w*|brothel\w*|succubus|body\s+pillow|sex\s+scene\w*|intimate\s+scene\w*|uncensored\s+patch|adult\s+game\w*|explicit\s+content|sex\s+sim\w*|adult\s+visual\s+novel)\b/i;

const CLIENT_NSFW_URL_RE =
  /\/(?:nsfw|18-plus|plus-18|adult(?:-games?)?|hentai|erotic\w*|nudity|onlyfans|porn|xxx)(?:\/|-|$)/i;

function isSafeGamingArticle(item: NewsArticle): boolean {
  const combined = `${item.title || ''} ${item.summary || ''} ${(item.tags || []).join(' ')}`;
  if (CLIENT_NSFW_TEXT_RE.test(combined)) return false;
  if (CLIENT_NSFW_URL_RE.test(item.url || '')) return false;
  return true;
}

export const NewsHubModal: React.FC<NewsHubModalProps> = ({
  isOpen,
  themeId,
  onClose,
}) => {
  const { layout } = useController();
  const { language, t, tr } = useLanguage();
  const theme = CONSOLE_THEMES[themeId] || CONSOLE_THEMES['aether-white-gold'];
  const inElectron = isElectronRuntime();

  const [articles, setArticles] = useState<NewsArticle[]>([]);
  const [sources, setSources] = useState<string[]>([]);
  const [fetchedAt, setFetchedAt] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [topic, setTopic] = useState<TopicFilter>('all');
  const [query, setQuery] = useState('');
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});
  const [autoTimerTick, setAutoTimerTick] = useState(0);

  const lastFetchedMsRef = useRef<number>(0);
  const requestSeqRef = useRef<number>(0);
  const articlesCountRef = useRef<number>(0);
  articlesCountRef.current = articles.length;

  const loadNews = useCallback(async (forceRefresh = false) => {
    const seq = ++requestSeqRef.current;
    const hasExisting = articlesCountRef.current > 0;
    if (hasExisting) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setErrorMsg(null);
    try {
      const res = await fetchGamingNewsFeed({ forceRefresh });
      if (requestSeqRef.current !== seq) return;
      const safeItems = Array.isArray(res.items)
        ? res.items.filter(isSafeGamingArticle)
        : [];
      if (safeItems.length > 0) {
        setArticles(safeItems);
        setSources(res.sources || []);
        setFetchedAt(res.fetchedAt || new Date().toISOString());
        lastFetchedMsRef.current = Date.now();
        setBrokenImages({});
      } else if (!hasExisting) {
        setArticles([]);
        setErrorMsg(
          res.error ||
            tr(
              'No gaming news stories available right now.',
              'Aucune actualité gaming disponible pour le moment.',
            ),
        );
      } else {
        setErrorMsg(
          res.error ||
            tr(
              'Refresh failed — showing previous stories.',
              'Échec de l’actualisation — affichage des articles précédents.',
            ),
        );
      }
    } catch {
      if (requestSeqRef.current !== seq) return;
      if (!hasExisting) {
        setErrorMsg(
          tr(
            'Unable to reach gaming news feeds right now.',
            'Impossible de joindre les flux d’actualités pour le moment.',
          ),
        );
      } else {
        setErrorMsg(
          tr(
            'Refresh failed — showing previous stories.',
            'Échec de l’actualisation — affichage des articles précédents.',
          ),
        );
      }
    } finally {
      if (requestSeqRef.current === seq) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [tr]);

  // Silent initial prefetch so opening News Hub is instant
  useEffect(() => {
    if (lastFetchedMsRef.current === 0) {
      void loadNews(false);
    }
  }, [loadNews]);

  // Auto-refresh on open when stale (>2m) and periodically every 2 minutes while open
  useEffect(() => {
    if (!isOpen) return;

    if (
      articlesCountRef.current === 0 ||
      Date.now() - lastFetchedMsRef.current >= AUTO_REFRESH_INTERVAL_MS
    ) {
      void loadNews(true);
    }

    const intervalId = window.setInterval(() => {
      if (!document.hidden) {
        void loadNews(true);
      }
    }, AUTO_REFRESH_INTERVAL_MS);

    const onVisibility = () => {
      if (
        !document.hidden &&
        Date.now() - lastFetchedMsRef.current >= AUTO_REFRESH_INTERVAL_MS
      ) {
        void loadNews(true);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [isOpen, loadNews, autoTimerTick]);

  // Keep relative timestamps ("2m ago") fresh while modal is open
  const [, setClockTick] = useState(0);
  useEffect(() => {
    if (!isOpen) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) setClockTick((n) => n + 1);
    }, 30000);
    return () => window.clearInterval(timer);
  }, [isOpen]);

  const triggerManualRefresh = useCallback(() => {
    setAutoTimerTick((n) => n + 1);
    void loadNews(true);
  }, [loadNews]);

  useControllerScopeActions(
    'modal',
    {
      onBack: () => {
        audioEngine.playBack();
        onClose();
      },
      onX: () => {
        audioEngine.playConfirm();
        triggerManualRefresh();
      },
    },
    isOpen,
  );

  const filteredArticles = useMemo(() => {
    const q = query.trim().toLowerCase();
    return articles.filter((item) => {
      if (topic !== 'all' && item.topic !== topic) {
        return false;
      }
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q) ||
        item.sourceName.toLowerCase().includes(q) ||
        item.tags.some((tag) => tag.toLowerCase().includes(q))
      );
    });
  }, [articles, query, topic]);

  const leadStory = filteredArticles[0] || null;
  const gridStories = filteredArticles.slice(1);

  const handleOpenExternalElectron = (rawUrl: string) => {
    const safeUrl = sanitizeSafeExternalUrl(rawUrl);
    if (!safeUrl) return;
    audioEngine.playConfirm();
    void window.electronAPI?.openExternal?.(safeUrl);
  };

  if (!isOpen) return null;

  return (
    <div
      data-controller-scope="modal"
      data-scope-id="news-hub"
      data-controller-trap="strict"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-4 sm:p-6 pb-16"
      role="dialog"
      aria-modal="true"
      aria-labelledby="news-hub-title"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-6xl h-[min(86vh,860px)] rounded-2xl bg-[#0B0F18]/96 border border-white/15 shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-white/10">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="w-10 h-10 rounded-xl border border-white/15 flex items-center justify-center shrink-0"
              style={{
                background: `linear-gradient(135deg, ${theme.accentHex}28, rgba(56,189,248,0.14))`,
              }}
            >
              <Newspaper className="w-5 h-5" style={{ color: theme.accentHex }} />
            </div>
            <div className="min-w-0">
              <h2
                id="news-hub-title"
                className="font-display text-lg sm:text-xl font-semibold text-white truncate"
              >
                {t('Gaming News Hub')}
              </h2>
              <p className="text-xs text-slate-400 truncate tabular-nums">
                {sources.length > 0
                  ? tr(
                      `${filteredArticles.length} stories from ${sources.join(', ')}`,
                      `${filteredArticles.length} articles via ${sources.join(', ')}`,
                    )
                  : tr(
                      'Latest PC, console, releases, hardware & interesting gaming stories',
                      'Dernières actus PC, consoles, sorties, matériel et dossiers gaming',
                    )}
                {fetchedAt
                  ? ` · ${tr('Updated', 'Mis à jour')} ${formatRelativeTime(fetchedAt, language)}`
                  : ''}
                {` · ${tr('Auto-refresh 2m', 'Actu auto 2 min')}`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              data-focusable="true"
              disabled={loading || refreshing}
              onClick={() => {
                audioEngine.playConfirm();
                triggerManualRefresh();
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 disabled:opacity-45 border border-white/15 text-xs font-medium text-white transition-colors"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loading || refreshing ? 'animate-spin' : ''}`}
              />
              <span>
                {loading || refreshing ? t('Refreshing...') : t('Refresh')}
              </span>
            </button>

            <button
              type="button"
              data-focusable="true"
              onClick={() => {
                audioEngine.playBack();
                onClose();
              }}
              aria-label={tr('Close Gaming News Hub', 'Fermer les actualités gaming')}
              className="p-2 rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 text-slate-300 hover:text-white transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Filter & Search Bar */}
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 px-6 py-3 border-b border-white/10 bg-[#080B12]/70">
          <div className="flex flex-wrap items-center gap-1.5">
            {TOPIC_OPTIONS.map((opt) => {
              const active = topic === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  data-focusable="true"
                  onClick={() => {
                    audioEngine.playNavigate();
                    setTopic(opt.id);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                    active
                      ? 'bg-white text-[#06080D] border-white shadow-sm font-semibold'
                      : 'bg-white/5 hover:bg-white/12 text-slate-300 hover:text-white border-white/10'
                  }`}
                >
                  {t(opt.label)}
                </button>
              );
            })}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              data-focusable="true"
              data-vk-label={tr('Search gaming news', 'Rechercher des actualités')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('Search headlines, games, GPU...')}
              className="w-full pl-9 pr-3 py-1.5 rounded-lg bg-[#06080D] border border-white/15 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400/60"
            />
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto launcher-scroll p-6 space-y-6">
          {loading && articles.length === 0 ? (
            <div className="space-y-6" aria-busy="true">
              <div className="grid grid-cols-1 md:grid-cols-[1.15fr_1fr] rounded-2xl border border-white/10 bg-white/[0.03] overflow-hidden animate-pulse">
                <div className="aspect-video bg-white/10" />
                <div className="p-6 space-y-3">
                  <div className="h-3 w-28 rounded bg-white/10" />
                  <div className="h-6 w-4/5 rounded bg-white/10" />
                  <div className="h-6 w-3/5 rounded bg-white/10" />
                  <div className="h-4 w-full rounded bg-white/10 mt-2" />
                  <div className="h-4 w-2/3 rounded bg-white/10" />
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="rounded-xl border border-white/10 bg-white/[0.03] overflow-hidden animate-pulse"
                  >
                    <div className="aspect-video bg-white/10" />
                    <div className="p-4 space-y-2.5">
                      <div className="h-3 w-24 rounded bg-white/10" />
                      <div className="h-4 w-full rounded bg-white/10" />
                      <div className="h-4 w-3/4 rounded bg-white/10" />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : errorMsg && articles.length === 0 ? (
            <div className="py-16 text-center max-w-md mx-auto space-y-4">
              <div className="w-12 h-12 mx-auto rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center">
                <Newspaper className="w-6 h-6 text-slate-400" />
              </div>
              <div className="space-y-1">
                <h3 className="font-display text-base font-semibold text-white">
                  {t('Could Not Load Gaming News')}
                </h3>
                <p className="text-xs text-slate-400 leading-relaxed">{errorMsg}</p>
              </div>
              <button
                type="button"
                data-focusable="true"
                data-controller-default="true"
                onClick={() => {
                  audioEngine.playConfirm();
                  triggerManualRefresh();
                }}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white text-[#06080D] text-xs font-semibold hover:bg-slate-100 transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{t('Retry Feeds')}</span>
              </button>
            </div>
          ) : filteredArticles.length === 0 ? (
            <div className="py-16 text-center max-w-md mx-auto space-y-4">
              <p className="text-sm font-medium text-white">
                {t('No stories match your current filter.')}
              </p>
              <button
                type="button"
                data-focusable="true"
                data-controller-default="true"
                onClick={() => {
                  setTopic('all');
                  setQuery('');
                }}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-medium text-white transition-colors"
              >
                <span>{t('Show All Stories')}</span>
              </button>
            </div>
          ) : (
            <>
              {errorMsg && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-xl bg-amber-500/12 border border-amber-400/35 text-xs text-amber-100">
                  <span>{errorMsg}</span>
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() => {
                      audioEngine.playConfirm();
                      triggerManualRefresh();
                    }}
                    className="px-2.5 py-1 rounded-lg bg-amber-400/20 hover:bg-amber-400/30 border border-amber-300/35 font-medium text-amber-50 transition-colors"
                  >
                    {t('Retry Now')}
                  </button>
                </div>
              )}

              {/* Featured Lead Story */}
              {leadStory && (() => {
                const safeUrl = sanitizeSafeExternalUrl(leadStory.url);
                const showImg =
                  Boolean(leadStory.imageUrl) && !brokenImages[leadStory.id];
                const leadContent = (
                  <div className="grid grid-cols-1 md:grid-cols-[1.15fr_1fr] text-left">
                    <div className="relative aspect-video md:aspect-auto md:min-h-[250px] bg-[#06080D] overflow-hidden">
                      {showImg ? (
                        <img
                          src={leadStory.imageUrl}
                          alt={leadStory.title}
                          referrerPolicy="no-referrer"
                          loading="lazy"
                          onError={() =>
                            setBrokenImages((prev) => ({ ...prev, [leadStory.id]: true }))
                          }
                          className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                        />
                      ) : (
                        <div
                          className="w-full h-full flex items-center justify-center"
                          style={{
                            background: `linear-gradient(135deg, ${theme.accentHex}24, rgba(15,23,42,0.92))`,
                          }}
                        >
                          <Newspaper className="w-12 h-12 text-white/30" />
                        </div>
                      )}
                      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent" />
                      <span className="absolute top-3 left-3 inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-black/70 backdrop-blur-md border border-white/15 text-[10px] font-semibold uppercase tracking-wider text-white">
                        <Sparkles className="w-3 h-3" style={{ color: theme.accentHex }} />
                        <span>{t('Featured')}</span>
                      </span>
                    </div>

                    <div className="p-5 sm:p-6 flex flex-col justify-between gap-4">
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-300 tabular-nums">
                          <span
                            className="font-semibold"
                            style={{ color: theme.accentHex }}
                          >
                            {leadStory.sourceName}
                          </span>
                          <span className="text-slate-600">·</span>
                          <span className="text-slate-400">
                            {t(TOPIC_LABELS[leadStory.topic])}
                          </span>
                          <span className="text-slate-600">·</span>
                          <span className="font-mono text-slate-400">
                            {formatRelativeTime(leadStory.publishedAt, language)}
                          </span>
                        </div>

                        <h3 className="font-display text-lg sm:text-xl font-semibold text-white leading-snug group-hover:text-sky-200 transition-colors">
                          {leadStory.title}
                        </h3>

                        {leadStory.summary && (
                          <p className="text-xs sm:text-sm text-slate-300/90 leading-relaxed line-clamp-3">
                            {leadStory.summary}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-3 pt-2 border-t border-white/10">
                        <span className="text-[11px] text-slate-400 truncate">
                          {leadStory.author
                            ? `${tr('By', 'Par')} ${leadStory.author}`
                            : leadStory.tags.slice(0, 2).join(' · ') ||
                              tr('Read external article', 'Lire l’article externe')}
                        </span>
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-white shrink-0 group-hover:translate-x-0.5 transition-transform">
                          <span>{tr('Read Story', 'Lire l’article')}</span>
                          <ExternalLink className="w-3.5 h-3.5 text-sky-300" />
                        </span>
                      </div>
                    </div>
                  </div>
                );

                return inElectron ? (
                  <button
                    type="button"
                    data-focusable="true"
                    data-controller-default="true"
                    onClick={() => handleOpenExternalElectron(safeUrl)}
                    className="group block w-full rounded-2xl border border-white/15 bg-white/[0.04] hover:bg-white/[0.07] hover:border-white/25 overflow-hidden transition-colors"
                  >
                    {leadContent}
                  </button>
                ) : (
                  <a
                    href={safeUrl || '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-focusable="true"
                    data-controller-default="true"
                    onClick={() => audioEngine.playConfirm()}
                    className="group block w-full rounded-2xl border border-white/15 bg-white/[0.04] hover:bg-white/[0.07] hover:border-white/25 overflow-hidden transition-colors"
                  >
                    {leadContent}
                  </a>
                );
              })()}

              {/* Stories Grid */}
              {gridStories.length > 0 && (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                  {gridStories.map((item) => {
                    const safeUrl = sanitizeSafeExternalUrl(item.url);
                    const showImg = Boolean(item.imageUrl) && !brokenImages[item.id];
                    const cardInner = (
                      <>
                        <div className="relative aspect-video w-full bg-[#06080D] overflow-hidden border-b border-white/10">
                          {showImg ? (
                            <img
                              src={item.imageUrl}
                              alt={item.title}
                              referrerPolicy="no-referrer"
                              loading="lazy"
                              onError={() =>
                                setBrokenImages((prev) => ({ ...prev, [item.id]: true }))
                              }
                              className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.04]"
                            />
                          ) : (
                            <div
                              className="w-full h-full flex items-center justify-center"
                              style={{
                                background: `linear-gradient(135deg, ${theme.accentHex}1E, rgba(15,23,42,0.9))`,
                              }}
                            >
                              <Newspaper className="w-8 h-8 text-white/25" />
                            </div>
                          )}
                          <span className="absolute bottom-2.5 left-2.5 px-2 py-0.5 rounded-md bg-black/75 backdrop-blur-md border border-white/15 text-[10px] font-medium text-slate-200">
                            {t(TOPIC_LABELS[item.topic])}
                          </span>
                        </div>

                        <div className="p-4 flex-1 flex flex-col justify-between gap-3 text-left">
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
                              <span
                                className="font-semibold truncate"
                                style={{ color: theme.accentHex }}
                              >
                                {item.sourceName}
                              </span>
                              <span className="font-mono text-slate-400 shrink-0">
                                {formatRelativeTime(item.publishedAt, language)}
                              </span>
                            </div>

                            <h4 className="font-display text-sm font-semibold text-white leading-snug line-clamp-2 group-hover:text-sky-200 transition-colors">
                              {item.title}
                            </h4>

                            {item.summary && (
                              <p className="text-xs text-slate-400 leading-relaxed line-clamp-2">
                                {item.summary}
                              </p>
                            )}
                          </div>

                          <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/10 text-[11px] text-slate-400">
                            <span className="truncate">
                              {item.tags[0] || item.author || tr('Open link', 'Ouvrir le lien')}
                            </span>
                            <span className="inline-flex items-center gap-1 text-slate-200 font-medium shrink-0">
                              <span>{t('Open')}</span>
                              <ArrowUpRight className="w-3.5 h-3.5 text-sky-300" />
                            </span>
                          </div>
                        </div>
                      </>
                    );

                    return inElectron ? (
                      <button
                        key={item.id}
                        type="button"
                        data-focusable="true"
                        onClick={() => handleOpenExternalElectron(safeUrl)}
                        className="group flex flex-col rounded-xl border border-white/12 bg-white/[0.03] hover:bg-white/[0.07] hover:border-white/25 overflow-hidden transition-colors"
                      >
                        {cardInner}
                      </button>
                    ) : (
                      <a
                        key={item.id}
                        href={safeUrl || '#'}
                        target="_blank"
                        rel="noopener noreferrer"
                        data-focusable="true"
                        onClick={() => audioEngine.playConfirm()}
                        className="group flex flex-col rounded-xl border border-white/12 bg-white/[0.03] hover:bg-white/[0.07] hover:border-white/25 overflow-hidden transition-colors"
                      >
                        {cardInner}
                      </a>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>

        {/* Controller Prompt Footer */}
        <div className="shrink-0 px-6 py-3 border-t border-white/10 bg-[#080B12]/90 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
          <span>
            {tr(
              'Links open safely in your default web browser',
              'Les liens s’ouvrent en toute sécurité dans votre navigateur par défaut',
            )}
          </span>
          <div className="flex items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <ControllerGlyph button="dpad" layout={layout} />
              <span>{tr('Browse', 'Parcourir')}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <ControllerGlyph button="confirm" layout={layout} />
              <span>{tr('Open Link', 'Ouvrir le lien')}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <ControllerGlyph button="x" layout={layout} />
              <span>{t('Refresh')}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <ControllerGlyph button="back" layout={layout} />
              <span>{t('Close')}</span>
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
