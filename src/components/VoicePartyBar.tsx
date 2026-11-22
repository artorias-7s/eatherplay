import React, { useEffect, useState } from 'react';
import {
  Headphones,
  Mic,
  MicOff,
  Phone,
  PhoneIncoming,
  PhoneOff,
  SlidersHorizontal,
  VolumeX,
} from 'lucide-react';
import { UserProfile, VoiceCallInvite } from '../types/launcher';
import { voiceEngine, VoiceEngineSnapshot } from '../utils/voiceEngine';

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
  compact?: boolean;
}

export const VoicePartyBar: React.FC<VoicePartyBarProps> = ({
  currentUser,
  incomingInvite,
  onAcceptInvite,
  onDeclineInvite,
  compact = false,
}) => {
  const voice = useVoiceState();
  const [showMixer, setShowMixer] = useState(false);

  const selfSpeaking = Boolean(voice.speakingMap[currentUser.id]);
  const hasActiveCall = voice.status !== 'idle';

  if (!incomingInvite && !hasActiveCall) {
    return null;
  }

  return (
    <div
      className={
        compact
          ? 'w-full space-y-2'
          : 'fixed bottom-12 right-5 z-[55] w-[min(92vw,370px)] space-y-2 pointer-events-auto'
      }
    >
      {/* Incoming Call Toast */}
      {incomingInvite && (
        <div className="p-3.5 rounded-2xl bg-[#0B1220]/95 backdrop-blur-xl border border-emerald-400/45 shadow-2xl flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="relative w-10 h-10 rounded-full overflow-hidden border-2 border-emerald-400 bg-[#06080D] shrink-0 flex items-center justify-center">
              {incomingInvite.fromUser.avatarUrl &&
              !incomingInvite.fromUser.avatarIsVideo ? (
                <img
                  src={incomingInvite.fromUser.avatarUrl}
                  alt={incomingInvite.fromUser.username}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : (
                <PhoneIncoming className="w-4 h-4 text-emerald-300 animate-pulse" />
              )}
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-white truncate">
                {incomingInvite.fromUser.username} is calling...
              </p>
              <p className="text-[11px] text-emerald-300 truncate">
                {incomingInvite.roomLabel} · WebRTC Voice
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              data-focusable="true"
              onClick={onAcceptInvite}
              aria-label="Accept Voice Call"
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-xs font-semibold text-[#06080D] transition-colors"
            >
              <Phone className="w-3.5 h-3.5" />
              <span>Join</span>
            </button>
            <button
              type="button"
              data-focusable="true"
              onClick={onDeclineInvite}
              aria-label="Decline Voice Call"
              className="p-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/35 text-rose-200 transition-colors"
            >
              <PhoneOff className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Active Persistent Voice Party Bar */}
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
                  {voice.roomLabel || 'Aether Voice Party'}
                </p>
              </div>
              <p className="text-[11px] text-slate-400 truncate">
                {voice.status === 'connecting'
                  ? 'Connecting low-latency Opus audio...'
                  : voice.peers.length === 0
                    ? 'Waiting for friends to join...'
                    : `${voice.peers.length + 1} in voice · Ultra-low latency P2P`}
              </p>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                data-focusable="true"
                onClick={() => voiceEngine.setMuted(!voice.muted)}
                title={voice.muted ? 'Unmute Microphone' : 'Mute Microphone'}
                aria-label={voice.muted ? 'Unmute Microphone' : 'Mute Microphone'}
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
                title={voice.deafened ? 'Undeafen Audio' : 'Deafen Audio'}
                aria-label={voice.deafened ? 'Undeafen Audio' : 'Deafen Audio'}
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

              {voice.peers.length > 0 && (
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => setShowMixer((s) => !s)}
                  title="Friend Voice Volumes"
                  aria-label="Friend Voice Volumes"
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
                title="Disconnect Voice Call"
                aria-label="Disconnect Voice Call"
                className="p-2 rounded-xl bg-rose-500/25 hover:bg-rose-500/40 border border-rose-400/45 text-rose-200 transition-colors"
              >
                <PhoneOff className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Participant Avatars with Live Green VAD Speaking Rings */}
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
                {currentUser.avatarUrl && !currentUser.avatarIsVideo ? (
                  <img
                    src={currentUser.avatarUrl}
                    alt={currentUser.username}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  currentUser.username.slice(0, 1).toUpperCase()
                )}
              </div>
              <span className="text-[11px] text-slate-200 max-w-20 truncate">
                You
              </span>
              {(voice.muted || voice.deafened) && (
                <MicOff className="w-3 h-3 text-rose-400" />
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
                    {peer.avatarUrl && !peer.avatarIsVideo ? (
                      <img
                        src={peer.avatarUrl}
                        alt={peer.username}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      peer.username.slice(0, 1).toUpperCase()
                    )}
                  </div>
                  <span className="text-[11px] text-slate-200 max-w-20 truncate">
                    {peer.username}
                  </span>
                  {(peer.muted || peer.deafened) && (
                    <MicOff className="w-3 h-3 text-rose-400" />
                  )}
                </div>
              );
            })}
          </div>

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
  );
};
