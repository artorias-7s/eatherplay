import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AppWindow,
  AudioLines,
  ChevronDown,
  Eye,
  EyeOff,
  Headphones,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Monitor,
  MonitorOff,
  Phone,
  PhoneIncoming,
  PhoneOff,
  RefreshCw,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useController, useControllerScopeActions } from '../context/ControllerContext';
import { useLanguage } from '../context/LanguageContext';
import {
  ScreenShareSource,
  UserProfile,
  VoiceCallInvite,
} from '../types/launcher';
import { getScreenShareSources, isElectronRuntime } from '../utils/platformBridge';
import {
  SCREEN_SHARE_RESOLUTIONS,
  ScreenShareFps,
  ScreenShareResolutionId,
  voiceEngine,
  VoiceEngineSnapshot,
} from '../utils/voiceEngine';
import { AvatarMedia } from './AvatarMedia';
import { ControllerGlyph } from './ControllerGlyph';

export function useVoiceState(): VoiceEngineSnapshot {
  const [snap, setSnap] = useState<VoiceEngineSnapshot>(() => voiceEngine.getSnapshot());
  useEffect(() => {
    return voiceEngine.subscribe(setSnap);
  }, []);
  return snap;
}

interface VoicePartyBarProps {
  currentUser: UserProfile;
  incomingInvite: VoiceCallInvite | null;
  onAcceptInvite: () => void;
  onDeclineInvite: () => void;
  onToggleNoiseSuppression?: (enabled: boolean) => void;
  compact?: boolean;
}

interface ViewableStream {
  userId: string;
  username: string;
  avatarUrl: string;
  avatarIsVideo: boolean;
  accentColor: string;
  sourceName: string;
  stream: MediaStream;
  isSelf: boolean;
}

export const VoicePartyBar: React.FC<VoicePartyBarProps> = ({
  currentUser,
  incomingInvite,
  onAcceptInvite,
  onDeclineInvite,
  onToggleNoiseSuppression,
  compact = false,
}) => {
  const voice = useVoiceState();
  const { layout } = useController();
  const { t, tr } = useLanguage();

  const [showMixer, setShowMixer] = useState(false);
  const [showSharePicker, setShowSharePicker] = useState(false);
  const [sources, setSources] = useState<ScreenShareSource[]>([]);
  const [loadingSources, setLoadingSources] = useState(false);
  const [selectedSourceId, setSelectedSourceId] = useState<string>('');
  const [selectedResolution, setSelectedResolution] =
    useState<ScreenShareResolutionId>('1080p');
  const [selectedFps, setSelectedFps] = useState<ScreenShareFps>(60);
  const [includeAudio, setIncludeAudio] = useState(true);
  const [startingShare, setStartingShare] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);

  const [watchedUserId, setWatchedUserId] = useState<string | null>(null);
  const [streamMinimized, setStreamMinimized] = useState(false);
  const [streamVolume, setStreamVolume] = useState(0.8);
  const [streamMuted, setStreamMuted] = useState(false);
  const [nativeFullscreen, setNativeFullscreen] = useState(false);
  const [fallbackFullscreen, setFallbackFullscreen] = useState(false);
  const [expandedTheater, setExpandedTheater] = useState(false);
  const [streamDimensions, setStreamDimensions] = useState<string | null>(null);
  const isFullscreen = nativeFullscreen || fallbackFullscreen;

  const viewerContainerRef = useRef<HTMLDivElement | null>(null);
  const streamVideoRef = useRef<HTMLVideoElement | null>(null);
  const seenRemoteIdsRef = useRef<Set<string>>(new Set());

  const selfSpeaking = Boolean(voice.speakingMap[currentUser.id]);
  const hasActiveCall = voice.status !== 'idle';
  const electronAvailable = isElectronRuntime();

  const viewableStreams = useMemo<ViewableStream[]>(() => {
    const list: ViewableStream[] = voice.remoteScreens.map((rs) => ({
      userId: rs.userId,
      username: rs.username,
      avatarUrl: rs.avatarUrl,
      avatarIsVideo: rs.avatarIsVideo,
      accentColor: rs.accentColor,
      sourceName: rs.sourceName,
      stream: rs.stream,
      isSelf: false,
    }));

    if (voice.isSharingScreen && voice.localScreenStream) {
      list.push({
        userId: currentUser.id,
        username: `${currentUser.username} ${tr('(Preview)', '(Aperçu)')}`,
        avatarUrl: currentUser.avatarUrl,
        avatarIsVideo: currentUser.avatarIsVideo,
        accentColor: currentUser.accentColor,
        sourceName: voice.sharingSourceName || tr('Your Screen', 'Votre écran'),
        stream: voice.localScreenStream,
        isSelf: true,
      });
    }

    return list;
  }, [
    currentUser.accentColor,
    currentUser.avatarIsVideo,
    currentUser.avatarUrl,
    currentUser.id,
    currentUser.username,
    tr,
    voice.isSharingScreen,
    voice.localScreenStream,
    voice.remoteScreens,
    voice.sharingSourceName,
  ]);

  useEffect(() => {
    const currentRemoteIds = new Set(voice.remoteScreens.map((r) => r.userId));
    let newlyAddedRemote: string | null = null;
    for (const id of currentRemoteIds) {
      if (!seenRemoteIdsRef.current.has(id)) {
        newlyAddedRemote = id;
        break;
      }
    }
    seenRemoteIdsRef.current = currentRemoteIds;

    if (newlyAddedRemote) {
      setWatchedUserId(newlyAddedRemote);
      setStreamMinimized(false);
      return;
    }

    if (viewableStreams.length === 0) {
      setWatchedUserId(null);
      setStreamMinimized(false);
      return;
    }

    const exists = watchedUserId
      ? viewableStreams.some((s) => s.userId === watchedUserId)
      : false;
    if (!exists) {
      const firstRemote = viewableStreams.find((s) => !s.isSelf);
      if (firstRemote) {
        setWatchedUserId(firstRemote.userId);
        setStreamMinimized(false);
      } else {
        setWatchedUserId(viewableStreams[0].userId);
        setStreamMinimized(true);
      }
    }
  }, [viewableStreams, voice.remoteScreens, watchedUserId]);

  const activeStream = useMemo(() => {
    if (viewableStreams.length === 0) return null;
    return (
      viewableStreams.find((s) => s.userId === watchedUserId) ||
      viewableStreams.find((s) => !s.isSelf) ||
      viewableStreams[0]
    );
  }, [viewableStreams, watchedUserId]);

  const activeStreamId = activeStream?.stream?.id ?? null;

  useEffect(() => {
    const videoEl = streamVideoRef.current;
    if (!videoEl || !activeStream || streamMinimized) {
      if (videoEl) {
        videoEl.srcObject = null;
      }
      return;
    }

    if (videoEl.srcObject !== activeStream.stream) {
      videoEl.srcObject = activeStream.stream;
    }
    videoEl.volume = Math.max(0, Math.min(1, streamVolume));
    videoEl.muted = activeStream.isSelf || streamMuted || voice.deafened;
    videoEl.play().catch(() => undefined);
  }, [
    activeStream,
    activeStreamId,
    compact,
    fallbackFullscreen,
    nativeFullscreen,
    streamMinimized,
    streamMuted,
    streamVolume,
    voice.deafened,
  ]);

  useEffect(() => {
    const videoEl = streamVideoRef.current;
    if (!videoEl || !activeStream) return;
    videoEl.volume = Math.max(0, Math.min(1, streamVolume));
    videoEl.muted = activeStream.isSelf || streamMuted || voice.deafened;
  }, [activeStream, streamMuted, streamVolume, voice.deafened]);

  useEffect(() => {
    const onFsChange = () => {
      const container = viewerContainerRef.current;
      const fsEl =
        document.fullscreenElement ||
        (document as Document & { webkitFullscreenElement?: Element | null })
          .webkitFullscreenElement ||
        null;
      setNativeFullscreen(Boolean(container && fsEl === container));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
    };
  }, []);

  useEffect(() => {
    if (!fallbackFullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFallbackFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fallbackFullscreen]);

  useEffect(() => {
    if (!activeStreamId || streamMinimized) {
      setFallbackFullscreen(false);
      setStreamDimensions(null);
    }
  }, [activeStreamId, streamMinimized]);

  const loadSources = async () => {
    setLoadingSources(true);
    setShareError(null);
    try {
      const list = await getScreenShareSources();
      setSources(list);
      if (list.length > 0 && !list.some((s) => s.id === selectedSourceId)) {
        const firstScreen = list.find((s) => s.kind === 'screen') || list[0];
        setSelectedSourceId(firstScreen.id);
      }
    } catch {
      setSources([]);
    } finally {
      setLoadingSources(false);
    }
  };

  useEffect(() => {
    if (!showSharePicker) return;
    void loadSources();
  }, [showSharePicker]);

  useEffect(() => {
    if (!hasActiveCall && showSharePicker) {
      setShowSharePicker(false);
    }
  }, [hasActiveCall, showSharePicker]);

  useControllerScopeActions(
    'modal',
    {
      onBack: () => setShowSharePicker(false),
      onX: () => {
        if (!loadingSources) {
          void loadSources();
        }
      },
    },
    showSharePicker,
  );

  const handleConfirmShare = async () => {
    if (startingShare) return;
    setStartingShare(true);
    setShareError(null);
    try {
      const picked = sources.find((s) => s.id === selectedSourceId);
      await voiceEngine.startScreenShare(
        electronAvailable ? picked?.id : undefined,
        includeAudio,
        picked?.name || tr('Shared Screen', 'Écran partagé'),
        {
          resolution: selectedResolution,
          fps: selectedFps,
        },
      );
      setShowSharePicker(false);
    } catch (err) {
      setShareError(
        err instanceof Error
          ? err.message
          : tr('Unable to start screen sharing.', 'Impossible de démarrer le partage d’écran.'),
      );
    } finally {
      setStartingShare(false);
    }
  };

  const handleToggleFullscreen = async () => {
    const el = viewerContainerRef.current;
    const docAny = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitFullscreenEnabled?: boolean;
      webkitExitFullscreen?: () => Promise<void>;
    };
    const elAny = el as
      | (HTMLDivElement & {
          webkitRequestFullscreen?: () => Promise<void>;
        })
      | null;

    if (
      nativeFullscreen ||
      (el && (document.fullscreenElement === el || docAny.webkitFullscreenElement === el))
    ) {
      try {
        if (document.exitFullscreen) {
          await document.exitFullscreen();
        } else if (docAny.webkitExitFullscreen) {
          await docAny.webkitExitFullscreen();
        }
      } catch {
      }
      setNativeFullscreen(false);
      setFallbackFullscreen(false);
      return;
    }

    if (fallbackFullscreen) {
      setFallbackFullscreen(false);
      return;
    }

    if (!el) {
      setFallbackFullscreen(true);
      return;
    }

    const nativeAllowed =
      document.fullscreenEnabled !== false && docAny.webkitFullscreenEnabled !== false;

    if (nativeAllowed) {
      try {
        if (el.requestFullscreen) {
          await el.requestFullscreen();
        } else if (elAny?.webkitRequestFullscreen) {
          await elAny.webkitRequestFullscreen();
        }
        const entered =
          document.fullscreenElement === el || docAny.webkitFullscreenElement === el;
        if (entered) {
          setNativeFullscreen(true);
          return;
        }
      } catch {
      }
    }

    setFallbackFullscreen(true);
  };

  useControllerScopeActions(
    'modal',
    {
      onBack: () => {
        void handleToggleFullscreen();
      },
    },
    Boolean(isFullscreen && !showSharePicker),
  );

  const handleFocusStream = (userId: string) => {
    setWatchedUserId(userId);
    setStreamMinimized(false);
  };

  if (!incomingInvite && !hasActiveCall) {
    return null;
  }

  const screenSources = sources.filter((s) => s.kind === 'screen');
  const windowSources = sources.filter((s) => s.kind === 'window');

  const viewerElement =
    hasActiveCall && activeStream && !streamMinimized ? (
      <div
        ref={viewerContainerRef}
        data-controller-scope={isFullscreen ? 'modal' : undefined}
        data-scope-id={isFullscreen ? 'stream-fullscreen' : undefined}
        data-controller-trap={isFullscreen ? 'strict' : undefined}
        className={
          nativeFullscreen
            ? 'w-full h-full bg-black flex flex-col'
            : fallbackFullscreen
              ? 'fixed inset-0 z-[120] w-screen h-screen bg-black flex flex-col pointer-events-auto'
              : compact
                ? 'w-full rounded-2xl overflow-hidden bg-[#060911] border border-white/15 shadow-2xl flex flex-col'
                : `fixed bottom-[172px] right-5 z-[56] rounded-2xl overflow-hidden bg-[#070B14]/98 border border-white/15 shadow-[0_24px_70px_rgba(0,0,0,0.85)] flex flex-col pointer-events-auto transition-all duration-200 ${
                    expandedTheater ? 'w-[min(94vw,780px)]' : 'w-[min(92vw,480px)]'
                  }`
        }
      >
        <div className="px-3.5 py-2.5 bg-[#0B1220] border-b border-white/10 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-500 text-white text-[10px] font-bold tracking-wider shadow-[0_0_12px_rgba(244,63,94,0.85)] shrink-0">
              <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
              {tr('LIVE', 'DIRECT')}
            </span>
            <p className="text-xs font-semibold text-white truncate">
              {activeStream.username}
            </p>
            <span className="text-[11px] text-slate-400 truncate hidden sm:inline">
              · {activeStream.sourceName}
            </span>
            {(streamDimensions || (activeStream.isSelf && voice.sharingResolution)) && (
              <span className="px-1.5 py-0.5 rounded bg-white/10 border border-white/15 font-mono text-[10px] text-sky-300 shrink-0">
                {streamDimensions || `${voice.sharingResolution} · ${voice.sharingFps}fps`}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {!compact && !isFullscreen && (
              <button
                type="button"
                data-focusable="true"
                onClick={() => setExpandedTheater((prev) => !prev)}
                title={expandedTheater ? tr('Compact Stream', 'Flux compact') : tr('Theater Size', 'Mode cinéma')}
                aria-label={expandedTheater ? tr('Compact Stream', 'Flux compact') : tr('Theater Size', 'Mode cinéma')}
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 transition-colors"
              >
                <Eye className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              data-focusable="true"
              onClick={handleToggleFullscreen}
              title={isFullscreen ? tr('Exit Fullscreen', 'Quitter le plein écran') : tr('Fullscreen Stream', 'Plein écran')}
              aria-label={isFullscreen ? tr('Exit Fullscreen', 'Quitter le plein écran') : tr('Fullscreen Stream', 'Plein écran')}
              className={`p-1.5 rounded-lg transition-colors ${
                isFullscreen
                  ? 'bg-sky-500/25 border border-sky-400/45 text-sky-200'
                  : 'bg-white/10 hover:bg-white/20 text-slate-200'
              }`}
            >
              {isFullscreen ? (
                <Minimize2 className="w-3.5 h-3.5" />
              ) : (
                <Maximize2 className="w-3.5 h-3.5" />
              )}
            </button>
            <button
              type="button"
              data-focusable="true"
              onClick={() => {
                setFallbackFullscreen(false);
                if (nativeFullscreen && document.exitFullscreen) {
                  void document.exitFullscreen().catch(() => undefined);
                }
                setStreamMinimized(true);
              }}
              title={tr('Minimize Stream', 'Réduire le flux')}
              aria-label={tr('Minimize Stream', 'Réduire le flux')}
              className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 transition-colors"
            >
              <ChevronDown className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {viewableStreams.length > 1 && (
          <div className="px-3 py-1.5 bg-[#080D18] border-b border-white/10 flex items-center gap-1.5 overflow-x-auto launcher-scroll">
            {viewableStreams.map((entry) => {
              const active = entry.userId === activeStream.userId;
              return (
                <button
                  key={`switch-${entry.userId}`}
                  type="button"
                  onClick={() => setWatchedUserId(entry.userId)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-sky-500/25 border border-sky-400/50 text-white'
                      : 'bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300'
                  }`}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-400" />
                  <span>{entry.username}</span>
                </button>
              );
            })}
          </div>
        )}

        <div
          onDoubleClick={() => void handleToggleFullscreen()}
          title={tr('Double-click to toggle fullscreen', 'Double-cliquez pour basculer le plein écran')}
          className={
            isFullscreen
              ? 'flex-1 min-h-0 bg-black flex items-center justify-center cursor-pointer'
              : 'relative w-full aspect-video bg-black flex items-center justify-center cursor-pointer'
          }
        >
          <video
            ref={(node) => {
              streamVideoRef.current = node;
              if (node && activeStream && !streamMinimized) {
                if (node.srcObject !== activeStream.stream) {
                  node.srcObject = activeStream.stream;
                }
                node.volume = Math.max(0, Math.min(1, streamVolume));
                node.muted = activeStream.isSelf || streamMuted || voice.deafened;
                node.play().catch(() => undefined);
              }
            }}
            autoPlay
            playsInline
            muted={activeStream.isSelf || streamMuted || voice.deafened}
            onLoadedMetadata={(e) => {
              const v = e.currentTarget;
              if (v.videoWidth > 0 && v.videoHeight > 0) {
                setStreamDimensions(`${v.videoWidth}x${v.videoHeight}`);
              }
            }}
            className="w-full h-full object-contain bg-black"
          />
        </div>

        <div className="px-3.5 py-2 bg-[#0B1220] border-t border-white/10 flex items-center justify-between gap-3">
          {activeStream.isSelf ? (
            <div className="flex items-center gap-2 text-[11px] text-slate-300">
              <VolumeX className="w-3.5 h-3.5 text-slate-400" />
              <span>{t('Local preview muted to prevent feedback')}</span>
            </div>
          ) : (
            <div className="flex items-center gap-2 flex-1 max-w-[260px]">
              <button
                type="button"
                data-focusable="true"
                onClick={() => setStreamMuted((m) => !m)}
                aria-label={streamMuted ? tr('Unmute Stream Audio', 'Réactiver le son du flux') : tr('Mute Stream Audio', 'Couper le son du flux')}
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 transition-colors"
              >
                {streamMuted || streamVolume === 0 ? (
                  <VolumeX className="w-3.5 h-3.5 text-rose-300" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5 text-sky-300" />
                )}
              </button>
              <input
                type="range"
                min={0}
                max={100}
                value={streamMuted ? 0 : Math.round(streamVolume * 100)}
                onChange={(e) => {
                  const val = Number(e.target.value) / 100;
                  setStreamVolume(val);
                  if (val > 0 && streamMuted) {
                    setStreamMuted(false);
                  }
                }}
                aria-label={tr('Stream Audio Volume', 'Volume du flux')}
                className="flex-1 accent-sky-400"
              />
              <span className="font-mono text-[11px] text-slate-300 w-9 text-right tabular-nums">
                {streamMuted ? '0%' : `${Math.round(streamVolume * 100)}%`}
              </span>
            </div>
          )}

          {activeStream.isSelf && (
            <button
              type="button"
              data-focusable="true"
              onClick={() => void voiceEngine.stopScreenShare()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/40 text-[11px] font-semibold text-rose-200 transition-colors"
            >
              <MonitorOff className="w-3 h-3" />
              <span>{t('Stop Stream')}</span>
            </button>
          )}
        </div>
      </div>
    ) : null;

  const streamViewerNode =
    fallbackFullscreen && viewerElement
      ? createPortal(viewerElement, document.body)
      : viewerElement;

  return (
    <>
      {(!compact || fallbackFullscreen) && streamViewerNode}

      <div
        className={
          compact
            ? 'w-full space-y-2'
            : 'fixed bottom-12 right-5 z-[55] w-[min(92vw,370px)] space-y-2 pointer-events-auto'
        }
      >
        {compact && !fallbackFullscreen && streamViewerNode}

        {incomingInvite && (
          <div className="p-3.5 rounded-2xl bg-[#0B1220]/95 backdrop-blur-xl border border-emerald-400/45 shadow-2xl flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="relative w-10 h-10 rounded-full overflow-hidden border-2 border-emerald-400 bg-[#06080D] shrink-0 flex items-center justify-center">
                <AvatarMedia
                  src={incomingInvite.fromUser.avatarUrl}
                  isVideo={incomingInvite.fromUser.avatarIsVideo}
                  alt={incomingInvite.fromUser.username}
                  fallbackText={incomingInvite.fromUser.username}
                  accentColor={incomingInvite.fromUser.accentColor}
                  fallbackNode={
                    <PhoneIncoming className="w-4 h-4 text-emerald-300 animate-pulse" />
                  }
                />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-white truncate">
                  {tr(
                    `${incomingInvite.fromUser.username} is calling...`,
                    `${incomingInvite.fromUser.username} vous appelle...`,
                  )}
                </p>
                <p className="text-[11px] text-emerald-300 truncate">
                  {incomingInvite.roomLabel} · {tr('WebRTC Voice', 'Vocal WebRTC')}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                data-focusable="true"
                onClick={onAcceptInvite}
                aria-label={tr('Accept Voice Call', 'Accepter l’appel vocal')}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-xs font-semibold text-[#06080D] transition-colors"
              >
                <Phone className="w-3.5 h-3.5" />
                <span>{t('Join')}</span>
              </button>
              <button
                type="button"
                data-focusable="true"
                onClick={onDeclineInvite}
                aria-label={tr('Decline Voice Call', 'Refuser l’appel vocal')}
                className="p-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/35 text-rose-200 transition-colors"
              >
                <PhoneOff className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {hasActiveCall && (
          <div className="p-3 rounded-2xl bg-[#0A101D]/95 backdrop-blur-xl border border-white/15 shadow-2xl space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      voice.status === 'connected'
                        ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]'
                        : 'bg-amber-400 animate-pulse'
                    }`}
                  />
                  <p className="text-xs font-semibold text-white truncate">
                    {voice.roomLabel || t('Aether Voice Party')}
                  </p>
                </div>
                <p className="text-[11px] text-slate-400 truncate">
                  {voice.status === 'connecting'
                    ? t('Connecting low-latency Opus audio...')
                    : voice.peers.length === 0
                      ? t('Waiting for friends to join...')
                      : tr(
                          `${voice.peers.length + 1} in voice · Ultra-low latency P2P`,
                          `${voice.peers.length + 1} en vocal · P2P ultra faible latence`,
                        )}
                </p>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => voiceEngine.setMuted(!voice.muted)}
                  title={voice.muted ? t('Unmute Microphone') : t('Mute Microphone')}
                  aria-label={voice.muted ? t('Unmute Microphone') : t('Mute Microphone')}
                  className={`p-2 rounded-xl border transition-colors ${
                    voice.muted
                      ? 'bg-rose-500/25 border-rose-400/45 text-rose-200'
                      : 'bg-white/10 hover:bg-white/20 border-white/15 text-white'
                  }`}
                >
                  {voice.muted ? (
                    <MicOff className="w-3.5 h-3.5" />
                  ) : (
                    <Mic className="w-3.5 h-3.5" />
                  )}
                </button>

                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => voiceEngine.setDeafened(!voice.deafened)}
                  title={voice.deafened ? t('Undeafen Audio') : t('Deafen Audio')}
                  aria-label={voice.deafened ? t('Undeafen Audio') : t('Deafen Audio')}
                  className={`p-2 rounded-xl border transition-colors ${
                    voice.deafened
                      ? 'bg-rose-500/25 border-rose-400/45 text-rose-200'
                      : 'bg-white/10 hover:bg-white/20 border-white/15 text-white'
                  }`}
                >
                  {voice.deafened ? (
                    <VolumeX className="w-3.5 h-3.5" />
                  ) : (
                    <Headphones className="w-3.5 h-3.5" />
                  )}
                </button>

                <button
                  type="button"
                  data-focusable="true"
                  disabled={voice.status !== 'connected'}
                  onClick={() => {
                    if (voice.isSharingScreen) {
                      void voiceEngine.stopScreenShare();
                    } else {
                      setShareError(null);
                      setShowSharePicker(true);
                    }
                  }}
                  title={voice.isSharingScreen ? t('Stop Screen Share') : t('Share Screen / Game')}
                  aria-label={
                    voice.isSharingScreen ? t('Stop Screen Share') : t('Share Screen / Game')
                  }
                  className={`p-2 rounded-xl border transition-colors disabled:opacity-40 ${
                    voice.isSharingScreen
                      ? 'bg-emerald-500/25 border-emerald-400/50 text-emerald-200 shadow-[0_0_12px_rgba(16,185,129,0.35)]'
                      : 'bg-white/10 hover:bg-white/20 border-white/15 text-white'
                  }`}
                >
                  {voice.isSharingScreen ? (
                    <MonitorOff className="w-3.5 h-3.5" />
                  ) : (
                    <Monitor className="w-3.5 h-3.5" />
                  )}
                </button>

                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => {
                    const next = !voice.noiseSuppression;
                    voiceEngine.setNoiseSuppression(next);
                    onToggleNoiseSuppression?.(next);
                  }}
                  aria-pressed={voice.noiseSuppression}
                  title={
                    voice.noiseSuppression
                      ? tr('Voice Noise Suppression: On', 'Réduction du bruit vocal : activée')
                      : tr('Voice Noise Suppression: Off', 'Réduction du bruit vocal : désactivée')
                  }
                  aria-label={
                    voice.noiseSuppression
                      ? tr('Disable Voice Noise Suppression', 'Désactiver la réduction du bruit vocal')
                      : tr('Enable Voice Noise Suppression', 'Activer la réduction du bruit vocal')
                  }
                  className={`p-2 rounded-xl border transition-colors ${
                    voice.noiseSuppression
                      ? 'bg-sky-500/25 border-sky-400/45 text-sky-200'
                      : 'bg-white/10 hover:bg-white/20 border-white/15 text-slate-400'
                  }`}
                >
                  <AudioLines className="w-3.5 h-3.5" />
                </button>

                {voice.peers.length > 0 && (
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() => setShowMixer((s) => !s)}
                    title={tr('Friend Voice Volumes', 'Volumes des participants')}
                    aria-label={tr('Friend Voice Volumes', 'Volumes des participants')}
                    className={`p-2 rounded-xl border transition-colors ${
                      showMixer
                        ? 'bg-sky-500/25 border-sky-400/45 text-sky-200'
                        : 'bg-white/10 hover:bg-white/20 border-white/15 text-slate-200'
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                  </button>
                )}

                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => voiceEngine.leaveRoom()}
                  title={tr('Disconnect Voice Call', 'Quitter l’appel vocal')}
                  aria-label={tr('Disconnect Voice Call', 'Quitter l’appel vocal')}
                  className="p-2 rounded-xl bg-rose-500/25 hover:bg-rose-500/40 border border-rose-400/45 text-rose-200 transition-colors"
                >
                  <PhoneOff className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 pr-2 py-0.5 rounded-full bg-white/5 border border-white/10">
                <div
                  className={`w-6 h-6 rounded-full overflow-hidden flex items-center justify-center text-[10px] font-bold text-white transition-all ${
                    selfSpeaking
                      ? 'ring-2 ring-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.85)]'
                      : 'ring-1 ring-white/20'
                  }`}
                  style={{ backgroundColor: `${currentUser.accentColor || '#3B82F6'}44` }}
                >
                  <AvatarMedia
                    src={currentUser.avatarUrl}
                    isVideo={currentUser.avatarIsVideo}
                    alt={currentUser.username}
                    fallbackText={currentUser.username}
                    accentColor={currentUser.accentColor}
                    fallbackClassName="w-full h-full flex items-center justify-center text-[10px] font-bold text-white"
                  />
                </div>
                <span className="text-[11px] text-slate-200 max-w-20 truncate">
                  {tr('You', 'Vous')}
                </span>
                {(voice.muted || voice.deafened) && (
                  <MicOff className="w-3 h-3 text-rose-400" />
                )}
                {voice.isSharingScreen && (
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() => handleFocusStream(currentUser.id)}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-rose-500 hover:bg-rose-400 text-[9px] font-bold uppercase tracking-wider text-white shadow-[0_0_10px_rgba(244,63,94,0.85)] transition-colors"
                  >
                    {tr('LIVE', 'DIRECT')}
                  </button>
                )}
              </div>

              {voice.peers.map((peer) => {
                const speaking = Boolean(voice.speakingMap[peer.userId]);
                return (
                  <div
                    key={peer.userId}
                    className="flex items-center gap-1.5 pr-2 py-0.5 rounded-full bg-white/5 border border-white/10"
                  >
                    <div
                      className={`w-6 h-6 rounded-full overflow-hidden flex items-center justify-center text-[10px] font-bold text-white transition-all ${
                        speaking
                          ? 'ring-2 ring-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.85)]'
                          : 'ring-1 ring-white/20'
                      }`}
                      style={{ backgroundColor: `${peer.accentColor || '#3B82F6'}44` }}
                    >
                      <AvatarMedia
                        src={peer.avatarUrl}
                        isVideo={peer.avatarIsVideo}
                        alt={peer.username}
                        fallbackText={peer.username}
                        accentColor={peer.accentColor}
                        fallbackClassName="w-full h-full flex items-center justify-center text-[10px] font-bold text-white"
                      />
                    </div>
                    <span className="text-[11px] text-slate-200 max-w-20 truncate">
                      {peer.username}
                    </span>
                    {(peer.muted || peer.deafened) && (
                      <MicOff className="w-3 h-3 text-rose-400" />
                    )}
                    {peer.screenSharing && (
                      <button
                        type="button"
                        data-focusable="true"
                        onClick={() => handleFocusStream(peer.userId)}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-rose-500 hover:bg-rose-400 text-[9px] font-bold uppercase tracking-wider text-white shadow-[0_0_10px_rgba(244,63,94,0.85)] transition-colors"
                      >
                        {tr('LIVE', 'DIRECT')}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {activeStream && streamMinimized && (
              <button
                type="button"
                data-focusable="true"
                onClick={() => setStreamMinimized(false)}
                className="w-full px-3 py-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 flex items-center justify-between gap-2 text-xs text-white transition-colors"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="px-1.5 py-0.5 rounded bg-rose-500 text-[9px] font-bold tracking-wider text-white">
                    {tr('LIVE', 'DIRECT')}
                  </span>
                  <span className="truncate font-medium">
                    {tr('Watch', 'Regarder')} {activeStream.username} · {activeStream.sourceName}
                  </span>
                </div>
                <EyeOff className="w-3.5 h-3.5 text-sky-300 shrink-0" />
              </button>
            )}

            {showMixer && voice.peers.length > 0 && (
              <div className="pt-2 border-t border-white/10 space-y-2">
                {voice.peers.map((peer) => (
                  <div
                    key={`vol-${peer.userId}`}
                    className="flex items-center justify-between gap-2 text-[11px]"
                  >
                    <span className="text-slate-300 truncate w-24">{peer.username}</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={Math.round(peer.volume * 100)}
                      onChange={(e) =>
                        voiceEngine.setPeerVolume(peer.userId, Number(e.target.value) / 100)
                      }
                      className="flex-1 accent-sky-400"
                    />
                    <span className="font-mono text-slate-400 w-9 text-right tabular-nums">
                      {Math.round(peer.volume * 100)}%
                    </span>
                  </div>
                ))}
              </div>
            )}

            {voice.error && (
              <p className="text-[11px] text-rose-300 leading-snug">{voice.error}</p>
            )}
          </div>
        )}
      </div>

      {showSharePicker &&
        createPortal(
          <div
            data-controller-scope="modal"
            data-scope-id="screen-share-picker"
            data-controller-trap="strict"
            className="fixed inset-0 z-[80] flex items-center justify-center p-4 pb-14 bg-black/75 backdrop-blur-md"
            role="dialog"
            aria-modal="true"
            aria-label={tr('Share Screen or Game Window', 'Partager l’écran ou une fenêtre de jeu')}
          >
          <div className="w-full max-w-3xl max-h-[86vh] rounded-3xl bg-[#0B101C]/98 border border-white/15 shadow-2xl overflow-hidden flex flex-col">
            <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-sky-500/20 border border-sky-400/40 flex items-center justify-center text-sky-300">
                  <Monitor className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-display text-base font-semibold text-white">
                    {tr('Share Screen or Game Window', 'Partager l’écran ou une fenêtre de jeu')}
                  </h3>
                  <p className="text-xs text-slate-400">
                    {tr(
                      `Stream ${selectedResolution} ${selectedFps}fps directly to your active Aether Voice call`,
                      `Diffusez en ${selectedResolution} ${selectedFps} FPS dans votre appel vocal Aether`,
                    )}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {electronAvailable && (
                  <button
                    type="button"
                    data-focusable="true"
                    disabled={loadingSources}
                    onClick={() => void loadSources()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-medium text-slate-200 disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${loadingSources ? 'animate-spin' : ''}`}
                    />
                    <span>{t('Refresh')}</span>
                  </button>
                )}
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => setShowSharePicker(false)}
                  aria-label={tr('Close Screen Picker', 'Fermer le sélecteur d’écran')}
                  className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-slate-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto launcher-scroll p-6 space-y-5">
              {electronAvailable ? (
                loadingSources ? (
                  <div className="py-16 text-center text-xs text-slate-300">
                    {tr(
                      'Scanning displays and open game windows...',
                      'Recherche des écrans et fenêtres de jeu ouvertes...',
                    )}
                  </div>
                ) : sources.length === 0 ? (
                  <div className="py-14 rounded-2xl border border-dashed border-white/15 text-center space-y-2">
                    <p className="text-sm font-medium text-white">
                      {tr('No capture sources detected', 'Aucune source de capture détectée')}
                    </p>
                    <p className="text-xs text-slate-400">
                      {tr(
                        'Open a game window or click Refresh to scan displays again.',
                        'Ouvrez une fenêtre de jeu ou cliquez sur Actualiser.',
                      )}
                    </p>
                  </div>
                ) : (
                  <>
                    {screenSources.length > 0 && (
                      <div className="space-y-2.5">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          {tr('Screens', 'Écrans')} ({screenSources.length})
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                          {screenSources.map((src, idx) => {
                            const selected = src.id === selectedSourceId;
                            return (
                              <button
                                key={src.id}
                                type="button"
                                data-focusable="true"
                                data-controller-default={idx === 0 ? 'true' : undefined}
                                onClick={() => setSelectedSourceId(src.id)}
                                className={`group rounded-2xl overflow-hidden text-left border transition-all ${
                                  selected
                                    ? 'border-sky-400 bg-sky-500/15 ring-2 ring-sky-400/50'
                                    : 'border-white/10 bg-black/40 hover:border-white/25'
                                }`}
                              >
                                <div className="aspect-video w-full bg-[#05080F] overflow-hidden flex items-center justify-center">
                                  {src.thumbnailDataUrl ? (
                                    <img
                                      src={src.thumbnailDataUrl}
                                      alt={src.name}
                                      className="w-full h-full object-cover"
                                    />
                                  ) : (
                                    <Monitor className="w-7 h-7 text-slate-500" />
                                  )}
                                </div>
                                <div className="px-3 py-2 flex items-center gap-2">
                                  <Monitor className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                                  <span className="text-xs font-medium text-white truncate">
                                    {src.name}
                                  </span>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {windowSources.length > 0 && (
                      <div className="space-y-2.5">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          {tr('Game & Application Windows', 'Fenêtres de jeu et d’applications')} ({windowSources.length})
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                          {windowSources.map((src, idx) => {
                            const selected = src.id === selectedSourceId;
                            return (
                              <button
                                key={src.id}
                                type="button"
                                data-focusable="true"
                                data-controller-default={
                                  screenSources.length === 0 && idx === 0 ? 'true' : undefined
                                }
                                onClick={() => setSelectedSourceId(src.id)}
                                className={`group rounded-2xl overflow-hidden text-left border transition-all ${
                                  selected
                                    ? 'border-sky-400 bg-sky-500/15 ring-2 ring-sky-400/50'
                                    : 'border-white/10 bg-black/40 hover:border-white/25'
                                }`}
                              >
                                <div className="aspect-video w-full bg-[#05080F] overflow-hidden flex items-center justify-center">
                                  {src.thumbnailDataUrl ? (
                                    <img
                                      src={src.thumbnailDataUrl}
                                      alt={src.name}
                                      className="w-full h-full object-cover"
                                    />
                                  ) : (
                                    <AppWindow className="w-7 h-7 text-slate-500" />
                                  )}
                                </div>
                                <div className="px-3 py-2 flex items-center gap-2">
                                  <AppWindow className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                                  <span className="text-xs font-medium text-white truncate">
                                    {src.name}
                                  </span>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </>
                )
              ) : (
                <div className="p-6 rounded-2xl bg-black/40 border border-white/10 text-center space-y-2">
                  <Monitor className="w-8 h-8 text-sky-400 mx-auto" />
                  <p className="text-sm font-semibold text-white">
                    {tr('Browser Screen Capture Ready', 'Capture d’écran du navigateur prête')}
                  </p>
                  <p className="text-xs text-slate-400">
                    {tr(
                      `Press Go Live to choose a monitor, window, or browser tab to broadcast at ${selectedResolution} ${selectedFps}fps.`,
                      `Cliquez sur Passer en direct pour choisir un écran, une fenêtre ou un onglet à diffuser en ${selectedResolution} ${selectedFps} FPS.`,
                    )}
                  </p>
                </div>
              )}

              {shareError && (
                <p className="text-xs text-rose-300 bg-rose-500/15 border border-rose-400/30 rounded-xl px-3.5 py-2.5">
                  {shareError}
                </p>
              )}

              <div className="p-3.5 rounded-2xl bg-black/35 border border-white/10 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    {tr('Stream Resolution', 'Résolution du flux')}
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {SCREEN_SHARE_RESOLUTIONS.map((preset) => {
                      const active = selectedResolution === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          data-focusable="true"
                          onClick={() => setSelectedResolution(preset.id)}
                          aria-pressed={active}
                          className={`px-3 py-1.5 rounded-xl border text-xs font-medium transition-colors ${
                            active
                              ? 'bg-sky-500/25 border-sky-400/60 text-white'
                              : 'bg-white/5 hover:bg-white/10 border-white/10 text-slate-300'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    {tr('Frame Rate', 'Fréquence d’images')}
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {([30, 60, 120, 144] as ScreenShareFps[]).map((fpsOption) => {
                      const active = selectedFps === fpsOption;
                      return (
                        <button
                          key={fpsOption}
                          type="button"
                          data-focusable="true"
                          onClick={() => setSelectedFps(fpsOption)}
                          aria-pressed={active}
                          className={`px-3 py-1.5 rounded-xl border text-xs font-medium transition-colors ${
                            active
                              ? 'bg-sky-500/25 border-sky-400/60 text-white'
                              : 'bg-white/5 hover:bg-white/10 border-white/10 text-slate-300'
                          }`}
                        >
                          {fpsOption} FPS
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            <div className="px-6 py-4 border-t border-white/10 bg-[#080C16] flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-4 flex-wrap">
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => setIncludeAudio((a) => !a)}
                  aria-pressed={includeAudio}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-medium transition-colors ${
                    includeAudio
                      ? 'bg-emerald-500/20 border-emerald-400/45 text-emerald-200'
                      : 'bg-white/5 border-white/15 text-slate-300'
                  }`}
                >
                  {includeAudio ? (
                    <Volume2 className="w-3.5 h-3.5" />
                  ) : (
                    <VolumeX className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {includeAudio
                      ? tr('Include Game Audio: On', 'Audio du jeu inclus : Activé')
                      : tr('Include Game Audio: Off', 'Audio du jeu inclus : Désactivé')}
                  </span>
                </button>

                <div className="hidden md:flex items-center gap-3 text-xs text-slate-400">
                  <span className="inline-flex items-center gap-1">
                    <ControllerGlyph button="confirm" layout={layout} />
                    <span>{t('Select')}</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <ControllerGlyph button="x" layout={layout} />
                    <span>{t('Refresh')}</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <ControllerGlyph button="back" layout={layout} />
                    <span>{t('Cancel')}</span>
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => setShowSharePicker(false)}
                  className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold text-white transition-colors"
                >
                  {t('Cancel')}
                </button>
                <button
                  type="button"
                  data-focusable="true"
                  disabled={
                    startingShare || (electronAvailable && !selectedSourceId)
                  }
                  onClick={() => void handleConfirmShare()}
                  className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-45 text-xs font-semibold text-[#06080D] shadow-lg transition-colors"
                >
                  <Monitor className="w-3.5 h-3.5" />
                  <span>
                    {startingShare
                      ? tr('Starting Stream...', 'Lancement du direct...')
                      : tr('Go Live', 'Passer en direct')}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
};
