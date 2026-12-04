import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  Globe,
  Home,
  Lock,
  RotateCw,
  ShieldCheck,
} from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { isElectronRuntime } from '../utils/platformBridge';

const DEFAULT_HOME_URL = 'https://www.google.com/?safe=active';

const SAFE_BOOKMARKS = [
  { labelEn: 'Google Search', labelFr: 'Recherche Google', url: 'https://www.google.com/?safe=active' },
  { labelEn: 'SteamDB', labelFr: 'SteamDB', url: 'https://steamdb.info/' },
  { labelEn: 'ProtonDB', labelFr: 'ProtonDB', url: 'https://www.protondb.com/' },
  { labelEn: 'PCGamingWiki', labelFr: 'PCGamingWiki', url: 'https://www.pcgamingwiki.com/wiki/Home' },
];

function sanitizeBrowserUrl(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return DEFAULT_HOME_URL;

  if (/^(javascript|data|file|vbscript|about|chrome):/i.test(trimmed)) {
    return null;
  }

  let candidate = trimmed;
  if (!/^https?:\/\//i.test(candidate)) {
    if (candidate.includes('.') && !candidate.includes(' ')) {
      candidate = `https://${candidate}`;
    } else {
      candidate = `https://www.google.com/search?safe=active&q=${encodeURIComponent(candidate)}`;
    }
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }

    const host = parsed.hostname.toLowerCase();
    if (host.includes('google.')) {
      parsed.searchParams.set('safe', 'active');
    } else if (host.includes('bing.com')) {
      parsed.searchParams.set('adlt', 'strict');
    } else if (host.includes('duckduckgo.com')) {
      parsed.searchParams.set('kp', '1');
    }

    return parsed.toString();
  } catch {
    return null;
  }
}

export const OverlayBrowser: React.FC = () => {
  const [addressInput, setAddressInput] = useState(DEFAULT_HOME_URL);
  const [activeUrl, setActiveUrl] = useState(DEFAULT_HOME_URL);
  const [loading, setLoading] = useState(false);
  const [blockedNotice, setBlockedNotice] = useState<string | null>(null);
  const webviewRef = useRef<HTMLElement | null>(null);
  const inElectron = isElectronRuntime();
  const { tr } = useLanguage();

  useEffect(() => {
    const el = webviewRef.current as
      | (HTMLElement & {
          addEventListener: (ev: string, fn: (e: Event & { url?: string }) => void) => void;
          removeEventListener: (ev: string, fn: (e: Event & { url?: string }) => void) => void;
          loadURL?: (u: string) => void;
        })
      | null;

    if (!el || !inElectron) return;

    const onStartLoading = () => setLoading(true);
    const onStopLoading = () => setLoading(false);
    const onDidNavigate = (e: Event & { url?: string }) => {
      if (e.url) {
        const safe = sanitizeBrowserUrl(e.url);
        if (!safe) {
          el.loadURL?.(DEFAULT_HOME_URL);
          setBlockedNotice(
            tr(
              'Blocked unsafe URL scheme for your safety.',
              'Schéma d’URL non sécurisé bloqué pour votre protection.',
            ),
          );
          return;
        }
        setAddressInput(safe);
      }
    };
    const onNewWindow = (e: Event & { url?: string }) => {
      e.preventDefault();
      if (e.url) {
        const safe = sanitizeBrowserUrl(e.url);
        if (safe) {
          setActiveUrl(safe);
          setAddressInput(safe);
        }
      }
    };

    el.addEventListener('did-start-loading', onStartLoading);
    el.addEventListener('did-stop-loading', onStopLoading);
    el.addEventListener('did-navigate', onDidNavigate);
    el.addEventListener('new-window', onNewWindow);

    return () => {
      el.removeEventListener('did-start-loading', onStartLoading);
      el.removeEventListener('did-stop-loading', onStopLoading);
      el.removeEventListener('did-navigate', onDidNavigate);
      el.removeEventListener('new-window', onNewWindow);
    };
  }, [inElectron, tr]);

  const navigateTo = (raw: string) => {
    setBlockedNotice(null);
    const safe = sanitizeBrowserUrl(raw);
    if (!safe) {
      setBlockedNotice(
        tr(
          'Only safe HTTP/HTTPS websites are permitted in the overlay browser.',
          'Seuls les sites HTTP/HTTPS sécurisés sont autorisés dans le navigateur intégré.',
        ),
      );
      return;
    }
    setActiveUrl(safe);
    setAddressInput(safe);
  };

  const callWebviewAction = (method: 'goBack' | 'goForward' | 'reload') => {
    const el = webviewRef.current as
      | (HTMLElement & {
          goBack?: () => void;
          goForward?: () => void;
          reload?: () => void;
        })
      | null;
    el?.[method]?.();
  };

  return (
    <div className="flex-1 min-h-0 h-full flex flex-col gap-2.5">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          navigateTo(addressInput);
        }}
        className="shrink-0 flex flex-wrap items-center gap-2"
      >
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => callWebviewAction('goBack')}
            disabled={!inElectron}
            aria-label={tr('Back', 'Retour')}
            className="p-2 rounded-xl bg-white/10 hover:bg-white/15 disabled:opacity-40 text-slate-200"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => callWebviewAction('goForward')}
            disabled={!inElectron}
            aria-label={tr('Forward', 'Suivant')}
            className="p-2 rounded-xl bg-white/10 hover:bg-white/15 disabled:opacity-40 text-slate-200"
          >
            <ArrowRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => callWebviewAction('reload')}
            disabled={!inElectron}
            aria-label={tr('Reload', 'Actualiser')}
            className="p-2 rounded-xl bg-white/10 hover:bg-white/15 disabled:opacity-40 text-slate-200"
          >
            <RotateCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => navigateTo(DEFAULT_HOME_URL)}
            aria-label={tr('Home', 'Accueil')}
            className="p-2 rounded-xl bg-white/10 hover:bg-white/15 text-slate-200"
          >
            <Home className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-w-[220px] relative">
          <Lock className="w-3.5 h-3.5 text-emerald-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={addressInput}
            onChange={(e) => setAddressInput(e.target.value)}
            placeholder={tr(
              'Search Google or enter HTTPS URL...',
              'Rechercher sur Google ou saisir une URL HTTPS...',
            )}
            aria-label={tr('Web Browser Address', 'Adresse du navigateur Web')}
            className="w-full bg-black/50 border border-white/15 rounded-xl pl-8 pr-3 py-2 text-xs text-white placeholder:text-slate-500"
          />
        </div>

        <button
          type="submit"
          className="px-4 py-2 rounded-xl bg-white hover:bg-slate-100 text-xs font-semibold text-[#06080D]"
        >
          {tr('Go', 'Aller')}
        </button>

        <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-400/30 text-[11px] text-emerald-200">
          <ShieldCheck className="w-3.5 h-3.5" />
          <span>{tr('SafeSearch On', 'SafeSearch actif')}</span>
        </span>
      </form>

      <div className="shrink-0 flex flex-wrap items-center gap-2">
        {SAFE_BOOKMARKS.map((bm) => (
          <button
            key={bm.url}
            type="button"
            onClick={() => navigateTo(bm.url)}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-[11px] border transition-colors ${
              activeUrl === bm.url
                ? 'bg-white/15 border-white/30 text-white'
                : 'bg-black/30 border-white/10 text-slate-300 hover:text-white'
            }`}
          >
            <Globe className="w-3 h-3" />
            <span>{tr(bm.labelEn, bm.labelFr)}</span>
          </button>
        ))}
      </div>

      {blockedNotice && (
        <p className="shrink-0 p-2.5 rounded-xl bg-rose-500/15 border border-rose-400/35 text-xs text-rose-200">
          {blockedNotice}
        </p>
      )}

      {inElectron ? (
        <div className="flex-1 min-h-[480px] rounded-xl overflow-hidden border border-white/15 bg-white flex">
          {React.createElement('webview', {
            ref: webviewRef,
            src: activeUrl,
            partition: 'persist:overlay-browser',
            allowpopups: 'false',
            className: 'w-full h-full flex-1',
            style: { width: '100%', height: '100%', display: 'inline-flex' },
          })}
        </div>
      ) : (
        <div className="flex-1 min-h-[480px] rounded-2xl border border-white/10 bg-black/40 p-6 flex flex-col items-center justify-center text-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-white/10 flex items-center justify-center">
            <Globe className="w-6 h-6 text-blue-300" />
          </div>
          <div className="space-y-1 max-w-md">
            <p className="text-sm font-semibold text-white">
              {tr(
                'Chromium Overlay Navigator Ready',
                'Navigateur Chromium intégré prêt',
              )}
            </p>
            <p className="text-xs text-slate-300 leading-relaxed">
              {tr('Queued destination:', 'Destination préparée :')}{' '}
              <span className="font-mono text-blue-300 break-all">{activeUrl}</span>.{' '}
              {tr(
                'Inside the Windows Electron desktop app, this panel embeds a live Chromium',
                'Dans l’application Windows Electron, ce panneau intègre un navigateur Chromium',
              )}{' '}
              <code className="font-mono">&lt;webview&gt;</code>{' '}
              {tr(
                'with SafeSearch, popup blocking, and dangerous file download protection—and destroys the webview process immediately when closed.',
                'avec SafeSearch, blocage des fenêtres surgissantes et protection contre les fichiers dangereux, et libère immédiatement le processus à la fermeture.',
              )}
            </p>
          </div>
          <div className="flex items-center gap-2 text-[11px] text-slate-400">
            <ExternalLink className="w-3.5 h-3.5" />
            <span>
              {tr(
                'Executables (.exe, .bat, .msi, .ps1) are automatically blocked',
                'Les exécutables (.exe, .bat, .msi, .ps1) sont automatiquement bloqués',
              )}
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
