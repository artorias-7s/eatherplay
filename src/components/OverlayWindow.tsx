import React, { useState } from 'react';
import {
  Camera,
  Download,
  Gamepad2,
  Globe,
  MessageSquare,
  Power,
  Trophy,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useController, useControllerScopeActions } from '../context/ControllerContext';
import { useLanguage } from '../context/LanguageContext';
import {
  LauncherNotification,
  LauncherSettings,
  PartyGroup,
  SteamTrophyReport,
  UserProfile,
  VoiceCallInvite,
} from '../types/launcher';
import { audioEngine } from '../utils/audioEngine';
import { captureScreenshotDataUrl, isElectronRuntime } from '../utils/platformBridge';
import { ChatPanel } from './ChatPanel';
import { ControllerGlyph } from './ControllerGlyph';
import { DownloadPanel } from './DownloadPanel';
import { OverlayBrowser } from './OverlayBrowser';
import { VoicePartyBar } from './VoicePartyBar';

type OverlayTab = 'chat' | 'screenshot' | 'browser' | 'downloads' | 'controls';

interface OverlayWindowProps {
  isOpen: boolean;
  currentUser: UserProfile | null;
  activeGameTitle: string | null;
  settings: LauncherSettings;
  unreadByFriend?: Record<string, number>;
  onClearUnread?: (friendId: string) => void;
  onActiveFriendChange?: (friendId: string | null) => void;
  onViewFriendProfile?: (friend: UserProfile) => void;
  onStartVoiceCall?: (friend: UserProfile) => void;
  onJoinPartyVoice?: (group: PartyGroup) => void;
  incomingVoiceInvite?: VoiceCallInvite | null;
  onAcceptVoiceInvite?: () => void;
  onDeclineVoiceInvite?: () => void;
  onUpdateSettings: (partial: Partial<LauncherSettings>) => void;
  onClose: () => void;
  onNotify: (
    title: string,
    body: string,
    kind: LauncherNotification['kind'],
  ) => void;
}

const OVERLAY_TABS: { id: OverlayTab; label: string; icon: React.ReactNode }[] = [
  { id: 'chat', label: 'Friends & Chat', icon: <MessageSquare className="w-4 h-4" /> },
  { id: 'screenshot', label: 'Screenshot', icon: <Camera className="w-4 h-4" /> },
  { id: 'browser', label: 'Web Browser', icon: <Globe className="w-4 h-4" /> },
  { id: 'downloads', label: 'Downloads', icon: <Download className="w-4 h-4" /> },
  { id: 'controls', label: 'Game & Trophies', icon: <Gamepad2 className="w-4 h-4" /> },
];

export const OverlayWindow: React.FC<OverlayWindowProps> = ({
  isOpen,
  currentUser,
  activeGameTitle,
  settings,
  unreadByFriend,
  onClearUnread,
  onActiveFriendChange,
  onViewFriendProfile,
  onStartVoiceCall,
  onJoinPartyVoice,
  incomingVoiceInvite = null,
  onAcceptVoiceInvite,
  onDeclineVoiceInvite,
  onUpdateSettings,
  onClose,
  onNotify,
}) => {
  const [tab, setTab] = useState<OverlayTab>('chat');
  const [lastCapture, setLastCapture] = useState<{
    dataUrl: string;
    fileName: string;
  } | null>(null);
  const [trophyAppId, setTrophyAppId] = useState('');
  const [trophies, setTrophies] = useState<SteamTrophyReport | null>(null);
  const [busy, setBusy] = useState(false);

  const { layout } = useController();
  const { t, tr } = useLanguage();

  const stepTab = (dir: -1 | 1) => {
    const idx = OVERLAY_TABS.findIndex((tabItem) => tabItem.id === tab);
    const next = (idx + dir + OVERLAY_TABS.length) % OVERLAY_TABS.length;
    audioEngine.playNavigate();
    setTab(OVERLAY_TABS[next].id);
  };

  useControllerScopeActions(
    'overlay',
    {
      onBack: onClose,
      onLb: () => stepTab(-1),
      onRb: () => stepTab(1),
      onY: () => {
        if (tab === 'chat') {
          window.dispatchEvent(new CustomEvent('aetherplay-overlay-y'));
        }
      },
    },
    isOpen,
  );

  if (!isOpen) return null;

  const handleCapture = async () => {
    setBusy(true);
    try {
      const shot = await captureScreenshotDataUrl();
      setLastCapture({ dataUrl: shot.dataUrl, fileName: shot.fileName });
      onNotify(
        tr('Screenshot Captured', 'Capture enregistrée'),
        tr(`Saved ${shot.fileName}`, `${shot.fileName} enregistrée`),
        'screenshot',
      );
    } catch (err) {
      onNotify(
        tr('Capture Failed', 'Échec de la capture'),
        err instanceof Error
          ? err.message
          : tr('Unable to capture screen.', 'Impossible de capturer l’écran.'),
        'safety',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleForceQuit = async () => {
    if (window.electronAPI) {
      await window.electronAPI.forceQuitActiveGame();
      onNotify(
        tr('Game Closed', 'Jeu fermé'),
        tr('Returned control to launcher.', 'Contrôle rendu au lanceur.'),
        'trophy',
      );
      onClose();
    }
  };

  const handleFetchTrophies = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!window.electronAPI || !settings.steamId64 || !trophyAppId.trim()) return;
    setBusy(true);
    try {
      const report = await window.electronAPI.fetchSteamTrophies(
        settings.steamId64,
        trophyAppId.trim(),
      );
      setTrophies(report);
    } catch {
    } finally {
      setBusy(false);
    }
  };

  const isBrowserTab = tab === 'browser';

  return (
    <div
      data-controller-scope="overlay"
      data-scope-id={tab}
      className={`fixed inset-0 z-[65] flex items-center justify-center bg-black/60 ${
        isBrowserTab ? 'p-2 sm:p-3' : 'p-4 md:p-8'
      }`}
      role="dialog"
      aria-modal="true"
      aria-label={tr('In-Game Control Center Overlay', 'Overlay du centre de contrôle en jeu')}
    >
      <div
        className={`w-full rounded-3xl border shadow-2xl overflow-hidden flex flex-col transition-[max-width,height] duration-200 ${
          isBrowserTab
            ? 'max-w-[96vw] h-[94vh] max-h-[94vh]'
            : 'max-w-6xl max-h-[88vh]'
        }`}
        style={{
          backgroundColor: `rgba(10, 15, 26, ${settings.overlay.opacity})`,
          backdropFilter: `blur(${settings.overlay.blurPx}px)`,
          borderColor: `${settings.overlay.accentColor}55`,
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-3.5 border-b border-white/10">
          <div className="flex items-center gap-3">
            <span
              className="w-2.5 h-2.5 rounded-full"
              style={{ backgroundColor: settings.overlay.accentColor }}
            />
            <div>
              <h2 className="font-display text-base font-semibold text-white">
                {t('AetherPlay Control Center Overlay')}
              </h2>
              <p className="text-[11px] text-slate-300">
                {activeGameTitle
                  ? tr(`Active Session: ${activeGameTitle}`, `Session active : ${activeGameTitle}`)
                  : tr(
                      `Shortcut: ${settings.overlay.shortcut} or Guide Button`,
                      `Raccourci : ${settings.overlay.shortcut} ou bouton Guide`,
                    )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {OVERLAY_TABS.map((tabItem) => {
              const active = tabItem.id === tab;
              return (
                <button
                  key={tabItem.id}
                  type="button"
                  data-controller-default={active ? 'true' : undefined}
                  onClick={() => {
                    audioEngine.playNavigate();
                    setTab(tabItem.id);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors ${
                    active
                      ? 'text-white border-white/30 bg-white/15'
                      : 'text-slate-300 border-white/5 bg-black/25 hover:text-white'
                  }`}
                >
                  {tabItem.icon}
                  <span className="hidden sm:inline">{t(tabItem.label)}</span>
                </button>
              );
            })}

            <button
              type="button"
              onClick={onClose}
              aria-label={tr('Close Overlay', 'Fermer l’overlay')}
              className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div
          className={
            isBrowserTab
              ? 'flex-1 min-h-0 flex flex-col p-3 sm:p-4 gap-3 overflow-hidden'
              : 'flex-1 min-h-0 overflow-y-auto launcher-scroll p-6 space-y-4'
          }
        >
          {currentUser && onAcceptVoiceInvite && onDeclineVoiceInvite && (
            <div className={isBrowserTab ? 'shrink-0' : undefined}>
              <VoicePartyBar
                compact
                currentUser={currentUser}
                incomingInvite={incomingVoiceInvite}
                onAcceptInvite={onAcceptVoiceInvite}
                onDeclineInvite={onDeclineVoiceInvite}
                onToggleNoiseSuppression={(val) =>
                  onUpdateSettings({ voiceNoiseSuppression: val })
                }
              />
            </div>
          )}

          {tab === 'chat' && currentUser && (
            <ChatPanel
              currentUser={currentUser}
              unreadByFriend={unreadByFriend}
              onClearUnread={onClearUnread}
              onActiveFriendChange={onActiveFriendChange}
              onViewFriendProfile={onViewFriendProfile}
              onStartVoiceCall={onStartVoiceCall}
              onJoinPartyVoice={onJoinPartyVoice}
              onNotify={(title, body, kind) => onNotify(title, body, kind)}
            />
          )}

          {tab === 'chat' && !currentUser && (
            <div className="py-16 text-center text-sm text-slate-300">
              {tr(
                'Sign in with an Aether Account on the Welcome Screen to open Friends & Chat.',
                'Connectez-vous avec un compte Aether sur l’écran d’accueil pour ouvrir Amis et discussion.',
              )}
            </div>
          )}

          {tab === 'screenshot' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-white">
                    {tr('Instant In-Game Capture', 'Capture instantanée en jeu')}
                  </h3>
                  <p className="text-xs text-slate-400">
                    {tr(
                      'Saved locally inside your encrypted app media folder',
                      'Enregistrée localement dans le dossier média chiffré de l’application',
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleCapture}
                  disabled={busy}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-white hover:bg-slate-100 text-xs font-semibold text-[#06080D]"
                >
                  <Camera className="w-4 h-4" />
                  <span>
                    {busy
                      ? tr('Capturing...', 'Capture...')
                      : tr('Take Screenshot', 'Prendre une capture')}
                  </span>
                </button>
              </div>

              {lastCapture ? (
                <div className="rounded-2xl overflow-hidden border border-white/15 bg-black/50">
                  <img
                    src={lastCapture.dataUrl}
                    alt={tr('Captured screen', 'Écran capturé')}
                    className="w-full max-h-[360px] object-contain"
                  />
                  <p className="px-4 py-2 text-xs font-mono text-slate-300 border-t border-white/10">
                    {lastCapture.fileName}
                  </p>
                </div>
              ) : (
                <div className="p-14 rounded-2xl border border-dashed border-white/15 text-center text-xs text-slate-400">
                  {tr(
                    'Click "Take Screenshot" to capture your active display.',
                    'Cliquez sur « Prendre une capture » pour capturer votre écran actif.',
                  )}
                </div>
              )}
            </div>
          )}

          {tab === 'browser' && <OverlayBrowser />}

          {tab === 'downloads' && <DownloadPanel />}

          {tab === 'controls' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div className="p-5 rounded-2xl bg-black/35 border border-white/10 space-y-4">
                <h3 className="text-sm font-semibold text-white">
                  {tr('Quick Controls', 'Contrôles rapides')}
                </h3>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs text-slate-300">{t('Do Not Disturb')}</span>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateSettings({ doNotDisturb: !settings.doNotDisturb })
                    }
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold border ${
                      settings.doNotDisturb
                        ? 'bg-amber-500/20 border-amber-400/40 text-amber-200'
                        : 'bg-white/10 border-white/15 text-white'
                    }`}
                  >
                    {settings.doNotDisturb ? tr('DND On', 'NPD actif') : tr('DND Off', 'NPD inactif')}
                  </button>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs text-slate-300">
                    {tr('Launcher Music', 'Musique du lanceur')}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateSettings({ soundEnabled: !settings.soundEnabled })
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-xs text-white"
                  >
                    {settings.soundEnabled ? (
                      <>
                        <Volume2 className="w-3.5 h-3.5" />
                        <span>{tr('Unmuted', 'Son activé')}</span>
                      </>
                    ) : (
                      <>
                        <VolumeX className="w-3.5 h-3.5" />
                        <span>{tr('Muted', 'Muet')}</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="pt-2 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={onClose}
                    className="flex-1 py-2.5 rounded-xl bg-white hover:bg-slate-100 text-xs font-semibold text-[#06080D]"
                  >
                    {tr('Resume', 'Reprendre')}
                  </button>
                  {activeGameTitle && isElectronRuntime() && (
                    <button
                      type="button"
                      onClick={handleForceQuit}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-xs font-semibold text-rose-200"
                    >
                      <Power className="w-3.5 h-3.5" />
                      <span>{tr('Force Quit Game', 'Forcer l’arrêt du jeu')}</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="p-5 rounded-2xl bg-black/35 border border-white/10 space-y-3">
                <div className="flex items-center gap-2">
                  <Trophy className="w-4 h-4 text-amber-400" />
                  <h3 className="text-sm font-semibold text-white">{t('Steam Trophies')}</h3>
                </div>
                <form onSubmit={handleFetchTrophies} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={trophyAppId}
                    onChange={(e) => setTrophyAppId(e.target.value)}
                    placeholder="Steam AppID..."
                    className="flex-1 bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-xs font-mono text-white"
                  />
                  <button
                    type="submit"
                    disabled={busy || !isElectronRuntime()}
                    className="px-3.5 py-2 rounded-xl bg-white/15 hover:bg-white/25 disabled:opacity-40 text-xs text-white"
                  >
                    {tr('Load', 'Charger')}
                  </button>
                </form>

                {trophies ? (
                  <div className="p-3 rounded-xl bg-black/40 border border-white/10 text-xs space-y-1">
                    <p className="font-semibold text-white">{trophies.gameName}</p>
                    <p className="text-slate-300 tabular-nums">
                      {tr(
                        `Bronze ${trophies.summary.bronze} · Silver ${trophies.summary.silver} · Gold ${trophies.summary.gold} · ${trophies.summary.completionPct}%`,
                        `Bronze ${trophies.summary.bronze} · Argent ${trophies.summary.silver} · Or ${trophies.summary.gold} · ${trophies.summary.completionPct}%`,
                      )}
                    </p>
                  </div>
                ) : (
                  <p className="text-xs text-slate-400">
                    {tr(
                      'Enter a Steam AppID with your Steam Web API key configured to check real achievement progress in-game.',
                      'Entrez un Steam AppID avec votre clé API Web Steam configurée pour consulter vos succès en jeu.',
                    )}
                  </p>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="px-6 py-2.5 border-t border-white/10 bg-black/40 flex items-center justify-between text-xs text-slate-300">
          <div className="flex items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <ControllerGlyph button="lb" layout={layout} />
              <span>/</span>
              <ControllerGlyph button="rb" layout={layout} />
              <span>{tr('Switch Module', 'Changer de module')}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <ControllerGlyph button="confirm" layout={layout} />
              <span>{t('Select')}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <ControllerGlyph button="back" layout={layout} />
              <span>{tr('Close Overlay', 'Fermer l’overlay')}</span>
            </span>
          </div>
          <span className="hidden sm:inline text-slate-400 font-mono">
            {settings.overlay.shortcut}
          </span>
        </div>
      </div>
    </div>
  );
};
