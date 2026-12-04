import React from 'react';
import { useLanguage } from '../context/LanguageContext';

interface SteamStatusBadgeProps {
  linked: boolean;
  personaName?: string;
  compact?: boolean;
  syncing?: boolean;
  onClick: () => void;
}

export const SteamIconSvg: React.FC<{ className?: string }> = ({
  className = 'w-4 h-4',
}) => (
  <svg
    viewBox="0 0 24 24"
    fill="currentColor"
    aria-hidden="true"
    className={className}
  >
    <path d="M11.979 0C5.678 0 .511 4.86.022 11.037l6.432 2.658a3.387 3.387 0 0 1 1.912-.59c.064 0 .128.003.19.008l2.861-4.142V8.91a4.528 4.528 0 0 1 4.524-4.524c2.494 0 4.524 2.03 4.524 4.524s-2.03 4.524-4.524 4.524h-.105l-4.076 2.911c0 .052.004.105.004.159 0 1.875-1.515 3.396-3.39 3.396a3.406 3.406 0 0 1-3.329-2.707L.436 15.27C1.862 20.307 6.486 24 11.979 24c6.627 0 11.999-5.373 11.999-12S18.606 0 11.979 0zM7.54 18.21l-1.473-.61a2.54 2.54 0 0 0 4.664-1.367 2.54 2.54 0 0 0-2.54-2.54c-.266 0-.523.042-.765.118l1.522.629a1.87 1.87 0 0 1-1.408 3.47v.3zm8.4-5.736a3.014 3.014 0 0 0 3.011-3.011 3.014 3.014 0 0 0-3.011-3.01 3.014 3.014 0 0 0-3.01 3.01 3.014 3.014 0 0 0 3.01 3.011zm-2.26-3.01a2.26 2.26 0 1 1 4.52 0 2.26 2.26 0 0 1-4.52 0z" />
  </svg>
);

export const SteamStatusBadge: React.FC<SteamStatusBadgeProps> = ({
  linked,
  personaName,
  compact = false,
  syncing = false,
  onClick,
}) => {
  const { tr } = useLanguage();
  const label = linked
    ? personaName
      ? `${tr('Steam Linked', 'Steam lié')} • ${personaName}`
      : tr('Steam Linked', 'Steam lié')
    : tr('Steam Not Linked', 'Steam non lié');

  return (
    <button
      type="button"
      data-focusable="true"
      data-controller-focusable="true"
      onClick={onClick}
      title={
        linked
          ? `${label} — ${tr('Click to view or refresh synced Steam library', 'Cliquez pour afficher ou actualiser votre bibliothèque Steam')}`
          : tr(
              'Steam Not Linked — Click to configure Steam Web API Key & SteamID64 in Settings',
              'Steam non lié — Cliquez pour configurer la clé API Steam et le SteamID64 dans les paramètres',
            )
      }
      className={`inline-flex items-center gap-1.5 rounded-xl border transition-all cursor-pointer select-none ${
        compact ? 'px-2.5 py-1.5 text-[11px]' : 'px-3 py-1 text-xs'
      } ${
        linked
          ? 'bg-sky-500/15 border-sky-400/50 text-sky-100 shadow-[0_0_16px_rgba(56,189,248,0.28)] hover:bg-sky-500/25'
          : 'bg-white/5 border-white/10 text-slate-400 opacity-75 hover:opacity-100 hover:bg-white/10 hover:border-white/20 hover:text-slate-200'
      }`}
    >
      <SteamIconSvg
        className={`w-3.5 h-3.5 shrink-0 ${
          syncing
            ? 'animate-pulse text-sky-300'
            : linked
              ? 'text-sky-300 drop-shadow-[0_0_6px_rgba(56,189,248,0.75)]'
              : 'text-slate-500'
        }`}
      />
      <span
        className={`truncate ${
          compact ? 'hidden xl:inline max-w-[165px]' : 'max-w-[230px]'
        } font-medium`}
      >
        {label}
      </span>
      {linked && (
        <span
          aria-hidden="true"
          className="w-1.5 h-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)] shrink-0"
        />
      )}
    </button>
  );
};
