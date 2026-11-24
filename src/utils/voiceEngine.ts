import type { RealtimeChannel } from '@supabase/supabase-js';
import { UserProfile, VoiceCallInvite } from '../types/launcher';
import { getSupabase } from './supabaseClient';

export interface VoicePeerState {
  userId: string;
  username: string;
  tagCode: string;
  avatarUrl: string;
  avatarIsVideo: boolean;
  accentColor: string;
  muted: boolean;
  deafened: boolean;
  volume: number;
  connectionState: RTCPeerConnectionState;
  screenSharing: boolean;
  screenSourceName: string | null;
}

export interface RemoteScreenShare {
  userId: string;
  username: string;
  avatarUrl: string;
  avatarIsVideo: boolean;
  accentColor: string;
  sourceName: string;
  stream: MediaStream;
}

export interface VoiceEngineSnapshot {
  status: 'idle' | 'connecting' | 'connected';
  roomId: string | null;
  roomLabel: string;
  mode: 'direct' | 'party';
  muted: boolean;
  deafened: boolean;
  localLevel: number;
  peers: VoicePeerState[];
  speakingMap: Record<string, boolean>;
  error: string | null;
  isSharingScreen: boolean;
  sharingSourceName: string | null;
  sharingWithAudio: boolean;
  localScreenStream: MediaStream | null;
  remoteScreens: RemoteScreenShare[];
}

interface SelfPeerWirePayload extends VoicePeerState {
  screenStreamId: string | null;
}

interface PeerRuntime {
  pc: RTCPeerConnection;
  state: VoicePeerState;
  pendingIce: RTCIceCandidateInit[];
  micStreamId: string | null;
  screenStreamId: string | null;
  remoteStream: MediaStream | null;
  remoteScreenStream: MediaStream | null;
  screenSenders: RTCRtpSender[];
  pendingOffer: boolean;
  audioEl: HTMLAudioElement | null;
  analyser: AnalyserNode | null;
  sourceNode: MediaStreamAudioSourceNode | null;
  dataBuffer: Uint8Array | null;
}

const FAST_STUN_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

function tuneOpusSdp(sdp: string): string {
  if (!sdp) return sdp;
  const lines = sdp.split('\r\n');
  const opusLine = lines.find((l) => /^a=rtpmap:\d+ opus\/48000\/2/i.test(l));
  if (!opusLine) return sdp;
  const ptMatch = opusLine.match(/^a=rtpmap:(\d+) opus\/48000\/2/i);
  if (!ptMatch) return sdp;
  const pt = ptMatch[1];

  let patched = false;
  const out = lines.map((line) => {
    if (line.startsWith(`a=fmtp:${pt} `)) {
      patched = true;
      let next = line;
      if (!next.includes('minptime=')) next += ';minptime=10';
      if (!next.includes('useinbandfec=')) next += ';useinbandfec=1';
      if (!next.includes('stereo=')) next += ';stereo=0';
      return next;
    }
    return line;
  });

  if (!patched) {
    const idx = out.findIndex((l) => l.startsWith(`a=rtpmap:${pt} `));
    if (idx >= 0) {
      out.splice(idx + 1, 0, `a=fmtp:${pt} minptime=10;useinbandfec=1;stereo=0`);
    }
  }
  return out.join('\r\n');
}

class VoiceEngine {
  private status: VoiceEngineSnapshot['status'] = 'idle';
  private roomId: string | null = null;
  private roomLabel = '';
  private mode: 'direct' | 'party' = 'direct';
  private muted = false;
  private deafened = false;
  private error: string | null = null;

  private isSharingScreen = false;
  private sharingSourceName: string | null = null;
  private sharingWithAudio = false;
  private screenStream: MediaStream | null = null;

  private currentUser: UserProfile | null = null;
  private localStream: MediaStream | null = null;
  private channel: RealtimeChannel | null = null;
  private peers = new Map<string, PeerRuntime>();

  private audioCtx: AudioContext | null = null;
  private localAnalyser: AnalyserNode | null = null;
  private localSource: MediaStreamAudioSourceNode | null = null;
  private localBuffer: Uint8Array | null = null;
  private vadTimer: number | null = null;
  private speakingMap: Record<string, boolean> = {};
  private localLevel = 0;

  private listeners = new Set<(snap: VoiceEngineSnapshot) => void>();

  getSnapshot(): VoiceEngineSnapshot {
    const remoteScreens: RemoteScreenShare[] = [];
    for (const runtime of this.peers.values()) {
      if (runtime.state.screenSharing && runtime.remoteScreenStream) {
        const hasLiveTrack = runtime.remoteScreenStream
          .getTracks()
          .some((t) => t.readyState === 'live');
        if (hasLiveTrack) {
          remoteScreens.push({
            userId: runtime.state.userId,
            username: runtime.state.username,
            avatarUrl: runtime.state.avatarUrl,
            avatarIsVideo: runtime.state.avatarIsVideo,
            accentColor: runtime.state.accentColor,
            sourceName: runtime.state.screenSourceName || 'Shared Screen',
            stream: runtime.remoteScreenStream,
          });
        }
      }
    }

    return {
      status: this.status,
      roomId: this.roomId,
      roomLabel: this.roomLabel,
      mode: this.mode,
      muted: this.muted,
      deafened: this.deafened,
      localLevel: this.localLevel,
      peers: Array.from(this.peers.values()).map((p) => ({ ...p.state })),
      speakingMap: { ...this.speakingMap },
      error: this.error,
      isSharingScreen: this.isSharingScreen,
      sharingSourceName: this.sharingSourceName,
      sharingWithAudio: this.sharingWithAudio,
      localScreenStream: this.screenStream,
      remoteScreens,
    };
  }

  subscribe(listener: (snap: VoiceEngineSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit() {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  subscribeToIncomingCalls(
    myUserId: string,
    onInvite: (invite: VoiceCallInvite) => void,
  ): () => void {
    const sb = getSupabase();
    if (!sb || !myUserId) return () => {};

    let disposed = false;
    let ringChannel: RealtimeChannel | null = null;

    (async () => {
      const { data } = await sb.auth.getSession();
      if (disposed) return;
      if (data.session?.access_token) {
        sb.realtime.setAuth(data.session.access_token);
      }

      const ch = sb.channel(`voice-ring:${myUserId}`, {
        config: { broadcast: { self: false } },
      });

      ch.on('broadcast', { event: 'voice-invite' }, ({ payload }) => {
        if (disposed || !payload) return;
        const invite = payload as VoiceCallInvite;
        if (!invite.roomId || !invite.fromUser?.id || invite.fromUser.id === myUserId) {
          return;
        }
        onInvite(invite);
      }).subscribe();

      if (disposed) {
        sb.removeChannel(ch).catch(() => undefined);
        return;
      }
      ringChannel = ch;
    })().catch(() => undefined);

    return () => {
      disposed = true;
      if (ringChannel) {
        sb.removeChannel(ringChannel).catch(() => undefined);
        ringChannel = null;
      }
    };
  }

  async ringFriend(
    targetUserId: string,
    fromUser: UserProfile,
    roomId: string,
    roomLabel: string,
    mode: 'direct' | 'party' = 'direct',
  ): Promise<void> {
    const sb = getSupabase();
    if (!sb || !targetUserId || targetUserId === fromUser.id) return;

    const { data } = await sb.auth.getSession();
    if (data.session?.access_token) {
      sb.realtime.setAuth(data.session.access_token);
    }

    const ch = sb.channel(`voice-ring:${targetUserId}`, {
      config: { broadcast: { self: false } },
    });

    await new Promise<void>((resolve) => {
      const timeout = window.setTimeout(resolve, 900);
      ch.subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          window.clearTimeout(timeout);
          resolve();
        }
      });
    });

    const invite: VoiceCallInvite = {
      roomId,
      roomLabel,
      mode,
      fromUser: {
        ...fromUser,
        email: undefined,
      },
      createdAt: Date.now(),
    };

    await ch
      .send({
        type: 'broadcast',
        event: 'voice-invite',
        payload: invite,
      })
      .catch(() => undefined);

    sb.removeChannel(ch).catch(() => undefined);
  }

  private async captureMicrophone(): Promise<MediaStream> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone capture API is unavailable in this environment.');
    }
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
          latency: 0.01,
        } as MediaTrackConstraints,
        video: false,
      });
    } catch {
      return await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
    }
  }

  async joinRoom(options: {
    roomId: string;
    roomLabel: string;
    mode: 'direct' | 'party';
    currentUser: UserProfile;
    inviteFriendIds?: string[];
  }): Promise<void> {
    const sb = getSupabase();
    if (!sb) {
      throw new Error('Supabase Realtime is required for Aether Voice.');
    }

    if (this.roomId === options.roomId && this.status !== 'idle') {
      return;
    }

    await this.leaveRoom();

    this.status = 'connecting';
    this.roomId = options.roomId;
    this.roomLabel = options.roomLabel;
    this.mode = options.mode;
    this.muted = false;
    this.deafened = false;
    this.error = null;
    this.currentUser = options.currentUser;
    this.emit();

    try {
      const stream = await this.captureMicrophone();
      if (this.roomId !== options.roomId) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      this.localStream = stream;
      this.setupLocalAnalyser(stream);

      const { data } = await sb.auth.getSession();
      if (data.session?.access_token) {
        sb.realtime.setAuth(data.session.access_token);
      }

      const ch = sb.channel(`voice-room-${options.roomId}`, {
        config: { broadcast: { self: false } },
      });
      this.channel = ch;

      ch.on('broadcast', { event: 'voice-hello' }, ({ payload }) => {
        if (!payload || !this.currentUser) return;
        const from = payload.user as SelfPeerWirePayload | undefined;
        if (!from?.userId || from.userId === this.currentUser.id) return;
        const runtime = this.ensurePeer(from);
        this.broadcastState('voice-welcome', from.userId);
        if (this.currentUser.id > from.userId && runtime.pc.signalingState === 'stable') {
          this.sendOffer(from.userId).catch(() => undefined);
        }
      })
        .on('broadcast', { event: 'voice-welcome' }, ({ payload }) => {
          if (!payload || !this.currentUser) return;
          if (payload.toUserId && payload.toUserId !== this.currentUser.id) return;
          const from = payload.user as SelfPeerWirePayload | undefined;
          if (!from?.userId || from.userId === this.currentUser.id) return;
          const runtime = this.ensurePeer(from);
          if (this.currentUser.id > from.userId && runtime.pc.signalingState === 'stable') {
            this.sendOffer(from.userId).catch(() => undefined);
          }
        })
        .on('broadcast', { event: 'voice-offer' }, async ({ payload }) => {
          if (!payload || !this.currentUser) return;
          if (payload.toUserId !== this.currentUser.id) return;
          const from = payload.user as SelfPeerWirePayload | undefined;
          if (!from?.userId || !payload.sdp) return;
          const runtime = this.ensurePeer(from);
          try {
            const polite = this.currentUser.id < from.userId;
            if (runtime.pc.signalingState !== 'stable') {
              if (!polite) return;
              await runtime.pc.setLocalDescription({ type: 'rollback' });
            }
            await runtime.pc.setRemoteDescription(
              new RTCSessionDescription({ type: 'offer', sdp: payload.sdp }),
            );
            await this.flushPendingIce(runtime);
            const answer = await runtime.pc.createAnswer();
            const tunedSdp = tuneOpusSdp(answer.sdp || '');
            await runtime.pc.setLocalDescription({ type: 'answer', sdp: tunedSdp });
            this.channel
              ?.send({
                type: 'broadcast',
                event: 'voice-answer',
                payload: {
                  toUserId: from.userId,
                  fromUserId: this.currentUser.id,
                  sdp: tunedSdp,
                },
              })
              .catch(() => undefined);
          } catch {
          }
        })
        .on('broadcast', { event: 'voice-answer' }, async ({ payload }) => {
          if (!payload || !this.currentUser) return;
          if (payload.toUserId !== this.currentUser.id) return;
          const runtime = this.peers.get(String(payload.fromUserId || ''));
          if (!runtime || !payload.sdp) return;
          try {
            await runtime.pc.setRemoteDescription(
              new RTCSessionDescription({ type: 'answer', sdp: payload.sdp }),
            );
            await this.flushPendingIce(runtime);
          } catch {
          }
        })
        .on('broadcast', { event: 'voice-ice' }, async ({ payload }) => {
          if (!payload || !this.currentUser) return;
          if (payload.toUserId !== this.currentUser.id) return;
          const runtime = this.peers.get(String(payload.fromUserId || ''));
          if (!runtime || !payload.candidate) return;
          const iceInit = payload.candidate as RTCIceCandidateInit;
          if (!runtime.pc.remoteDescription) {
            runtime.pendingIce.push(iceInit);
            return;
          }
          await runtime.pc.addIceCandidate(new RTCIceCandidate(iceInit)).catch(() => undefined);
        })
        .on('broadcast', { event: 'voice-state' }, ({ payload }) => {
          if (!payload || !this.currentUser) return;
          const runtime = this.peers.get(String(payload.userId || ''));
          if (!runtime) return;
          runtime.state.muted = Boolean(payload.muted);
          runtime.state.deafened = Boolean(payload.deafened);
          if (runtime.state.muted) {
            this.speakingMap[runtime.state.userId] = false;
          }
          this.emit();
        })
        .on('broadcast', { event: 'screen-share-started' }, ({ payload }) => {
          if (!payload || !this.currentUser) return;
          const runtime = this.peers.get(String(payload.userId || ''));
          if (!runtime) return;
          runtime.state.screenSharing = true;
          runtime.state.screenSourceName =
            typeof payload.sourceName === 'string' && payload.sourceName.trim()
              ? payload.sourceName.trim()
              : 'Shared Screen';
          if (typeof payload.streamId === 'string' && payload.streamId) {
            runtime.screenStreamId = payload.streamId;
          }
          this.emit();
        })
        .on('broadcast', { event: 'screen-share-stopped' }, ({ payload }) => {
          if (!payload || !this.currentUser) return;
          const runtime = this.peers.get(String(payload.userId || ''));
          if (!runtime) return;
          runtime.state.screenSharing = false;
          runtime.state.screenSourceName = null;
          runtime.screenStreamId = null;
          runtime.remoteScreenStream = null;
          this.emit();
        })
        .on('broadcast', { event: 'voice-bye' }, ({ payload }) => {
          if (!payload?.userId) return;
          this.removePeer(String(payload.userId));
        });

      await new Promise<void>((resolve, reject) => {
        const timeout = window.setTimeout(() => resolve(), 3500);
        ch.subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            window.clearTimeout(timeout);
            resolve();
          } else if (status === 'CHANNEL_ERROR') {
            window.clearTimeout(timeout);
            reject(new Error('Unable to connect to Aether Voice signaling channel.'));
          }
        });
      });

      if (this.roomId !== options.roomId) return;
      this.status = 'connected';
      this.startVadLoop();
      this.broadcastState('voice-hello');
      this.emit();

      if (options.inviteFriendIds?.length) {
        for (const friendId of options.inviteFriendIds) {
          this.ringFriend(
            friendId,
            options.currentUser,
            options.roomId,
            options.roomLabel,
            options.mode,
          ).catch(() => undefined);
        }
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Microphone access or WebRTC voice initialization failed.';
      await this.leaveRoom();
      this.error = msg;
      this.emit();
      throw new Error(msg);
    }
  }

  private buildSelfPeerPayload(): SelfPeerWirePayload {
    const u = this.currentUser!;
    return {
      userId: u.id,
      username: u.username,
      tagCode: u.tagCode,
      avatarUrl: u.avatarUrl,
      avatarIsVideo: u.avatarIsVideo,
      accentColor: u.accentColor,
      muted: this.muted,
      deafened: this.deafened,
      volume: 1,
      connectionState: 'connected',
      screenSharing: this.isSharingScreen,
      screenSourceName: this.sharingSourceName,
      screenStreamId: this.screenStream?.id || null,
    };
  }

  private broadcastState(event: 'voice-hello' | 'voice-welcome', toUserId?: string) {
    if (!this.channel || !this.currentUser) return;
    this.channel
      .send({
        type: 'broadcast',
        event,
        payload: {
          toUserId,
          user: this.buildSelfPeerPayload(),
        },
      })
      .catch(() => undefined);
  }

  private ensurePeer(remote: Partial<SelfPeerWirePayload> & { userId: string }): PeerRuntime {
    const existing = this.peers.get(remote.userId);
    if (existing) {
      existing.state = {
        ...existing.state,
        username: remote.username ?? existing.state.username,
        tagCode: remote.tagCode ?? existing.state.tagCode,
        avatarUrl: remote.avatarUrl ?? existing.state.avatarUrl,
        avatarIsVideo: remote.avatarIsVideo ?? existing.state.avatarIsVideo,
        accentColor: remote.accentColor ?? existing.state.accentColor,
        muted: remote.muted ?? existing.state.muted,
        deafened: remote.deafened ?? existing.state.deafened,
        screenSharing:
          remote.screenSharing !== undefined
            ? Boolean(remote.screenSharing)
            : existing.state.screenSharing,
        screenSourceName:
          remote.screenSourceName !== undefined
            ? remote.screenSourceName
            : existing.state.screenSourceName,
      };
      if (remote.screenStreamId) {
        existing.screenStreamId = remote.screenStreamId;
      }
      this.emit();
      return existing;
    }

    const pc = new RTCPeerConnection({
      iceServers: FAST_STUN_ICE_SERVERS,
      iceCandidatePoolSize: 4,
    });

    const runtime: PeerRuntime = {
      pc,
      state: {
        userId: remote.userId,
        username: remote.username || 'Player',
        tagCode: remote.tagCode || '',
        avatarUrl: remote.avatarUrl || '',
        avatarIsVideo: Boolean(remote.avatarIsVideo),
        accentColor: remote.accentColor || '#3B82F6',
        muted: Boolean(remote.muted),
        deafened: Boolean(remote.deafened),
        volume: 1,
        connectionState: pc.connectionState,
        screenSharing: Boolean(remote.screenSharing),
        screenSourceName: remote.screenSourceName || null,
      },
      pendingIce: [],
      micStreamId: null,
      screenStreamId: remote.screenStreamId || null,
      remoteStream: null,
      remoteScreenStream: null,
      screenSenders: [],
      pendingOffer: false,
      audioEl: null,
      analyser: null,
      sourceNode: null,
      dataBuffer: null,
    };

    if (this.localStream) {
      for (const track of this.localStream.getAudioTracks()) {
        pc.addTrack(track, this.localStream);
      }
    }

    if (this.screenStream && this.isSharingScreen) {
      for (const track of this.screenStream.getTracks()) {
        if (track.readyState === 'live') {
          const sender = pc.addTrack(track, this.screenStream);
          runtime.screenSenders.push(sender);
          this.tuneScreenVideoSender(pc, sender, track);
        }
      }
    }

    pc.onicecandidate = (ev) => {
      if (!ev.candidate || !this.channel || !this.currentUser) return;
      this.channel
        .send({
          type: 'broadcast',
          event: 'voice-ice',
          payload: {
            toUserId: remote.userId,
            fromUserId: this.currentUser.id,
            candidate: ev.candidate.toJSON(),
          },
        })
        .catch(() => undefined);
    };

    pc.onsignalingstatechange = () => {
      if (pc.signalingState === 'stable' && runtime.pendingOffer) {
        runtime.pendingOffer = false;
        this.sendOffer(remote.userId).catch(() => undefined);
      }
    };

    pc.onconnectionstatechange = () => {
      runtime.state.connectionState = pc.connectionState;
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        this.removePeer(remote.userId);
        return;
      }
      this.emit();
    };

    pc.ontrack = (ev) => {
      const eventStream = ev.streams?.[0] || null;
      const streamId = eventStream?.id || null;
      const matchesExpectedScreen = Boolean(
        runtime.screenStreamId && streamId && streamId === runtime.screenStreamId,
      );
      const isDifferentSecondaryStream = Boolean(
        runtime.micStreamId && streamId && streamId !== runtime.micStreamId,
      );
      const isScreenTrack =
        ev.track.kind === 'video' || matchesExpectedScreen || isDifferentSecondaryStream;

      if (isScreenTrack) {
        if (streamId) {
          runtime.screenStreamId = streamId;
        }
        const target =
          eventStream ||
          runtime.remoteScreenStream ||
          new MediaStream();
        if (!target.getTracks().some((t) => t.id === ev.track.id)) {
          target.addTrack(ev.track);
        }
        runtime.remoteScreenStream = target;
        runtime.state.screenSharing = true;
        if (!runtime.state.screenSourceName) {
          runtime.state.screenSourceName = 'Shared Screen';
        }

        ev.track.onended = () => {
          const activeRuntime = this.peers.get(remote.userId);
          if (!activeRuntime || !activeRuntime.remoteScreenStream) return;
          const stillHasVideo = activeRuntime.remoteScreenStream
            .getVideoTracks()
            .some((t) => t.readyState === 'live');
          if (!stillHasVideo) {
            activeRuntime.state.screenSharing = false;
            activeRuntime.state.screenSourceName = null;
            activeRuntime.remoteScreenStream = null;
            this.emit();
          }
        };

        this.emit();
        return;
      }

      if (streamId) {
        runtime.micStreamId = streamId;
      }
      const micStream = eventStream || new MediaStream([ev.track]);
      runtime.remoteStream = micStream;

      if (!runtime.audioEl) {
        const audio = document.createElement('audio');
        audio.autoplay = true;
        audio.setAttribute('playsinline', 'true');
        audio.style.display = 'none';
        document.body.appendChild(audio);
        runtime.audioEl = audio;
      }
      runtime.audioEl.srcObject = micStream;
      runtime.audioEl.volume = Math.max(0, Math.min(1, runtime.state.volume));
      runtime.audioEl.muted = this.deafened;
      runtime.audioEl.play().catch(() => undefined);

      this.attachRemoteAnalyser(runtime, micStream);
      this.emit();
    };

    this.peers.set(remote.userId, runtime);
    this.emit();
    return runtime;
  }

  private renegotiatePeer(targetUserId: string) {
    const runtime = this.peers.get(targetUserId);
    if (!runtime || !this.channel || !this.currentUser) return;
    if (runtime.pc.signalingState === 'stable') {
      runtime.pendingOffer = false;
      this.sendOffer(targetUserId).catch(() => undefined);
    } else {
      runtime.pendingOffer = true;
    }
  }

  private async flushPendingIce(runtime: PeerRuntime) {
    if (!runtime.pc.remoteDescription || runtime.pendingIce.length === 0) return;
    const queued = [...runtime.pendingIce];
    runtime.pendingIce = [];
    for (const c of queued) {
      await runtime.pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => undefined);
    }
  }

  private async sendOffer(targetUserId: string) {
    const runtime = this.peers.get(targetUserId);
    if (!runtime || !this.channel || !this.currentUser) return;
    if (runtime.pc.signalingState !== 'stable') {
      runtime.pendingOffer = true;
      return;
    }
    const offer = await runtime.pc.createOffer({
      offerToReceiveAudio: true,
      offerToReceiveVideo: true,
    });
    const tunedSdp = tuneOpusSdp(offer.sdp || '');
    await runtime.pc.setLocalDescription({ type: 'offer', sdp: tunedSdp });
    await this.channel.send({
      type: 'broadcast',
      event: 'voice-offer',
      payload: {
        toUserId: targetUserId,
        user: this.buildSelfPeerPayload(),
        sdp: tunedSdp,
      },
    });
  }

  private tuneScreenVideoSender(
    pc: RTCPeerConnection,
    sender: RTCRtpSender,
    track: MediaStreamTrack,
  ) {
    if (track.kind !== 'video') return;
    try {
      if ('contentHint' in track) {
        track.contentHint = 'motion';
      }
    } catch {
    }

    try {
      const caps = RTCRtpReceiver.getCapabilities?.('video');
      if (caps?.codecs?.length) {
        const preferred = caps.codecs.filter((c) =>
          /video\/(vp8|h264)/i.test(c.mimeType),
        );
        const others = caps.codecs.filter(
          (c) => !/video\/(vp8|h264)/i.test(c.mimeType),
        );
        if (preferred.length > 0) {
          const transceiver = pc
            .getTransceivers()
            .find((t) => t.sender === sender);
          if (transceiver && typeof transceiver.setCodecPreferences === 'function') {
            transceiver.setCodecPreferences([...preferred, ...others]);
          }
        }
      }
    } catch {
    }

    try {
      const params = sender.getParameters();
      const encodings =
        Array.isArray(params.encodings) && params.encodings.length > 0
          ? params.encodings
          : [{}];
      encodings[0] = {
        ...encodings[0],
        maxBitrate: 4_500_000,
        maxFramerate: 60,
        priority: 'high',
      };
      sender
        .setParameters({
          ...params,
          degradationPreference: 'maintain-framerate',
          encodings,
        })
        .catch(() => undefined);
    } catch {
    }
  }

  private async captureDesktopMediaStream(
    sourceId?: string,
    includeAudio = true,
  ): Promise<MediaStream> {
    if (!navigator.mediaDevices) {
      throw new Error('Media capture API is unavailable in this environment.');
    }

    const isElectronDesktop = Boolean(window.electronAPI?.isElectron && sourceId);

    if (isElectronDesktop && sourceId) {
      const videoConstraint = {
        mandatory: {
          chromeMediaSource: 'desktop',
          chromeMediaSourceId: sourceId,
          maxWidth: 1280,
          maxHeight: 720,
          maxFrameRate: 60,
        },
      } as unknown as MediaTrackConstraints;

      if (includeAudio) {
        const audioConstraint = {
          mandatory: {
            chromeMediaSource: 'desktop',
            chromeMediaSourceId: sourceId,
          },
        } as unknown as MediaTrackConstraints;

        try {
          return await navigator.mediaDevices.getUserMedia({
            audio: audioConstraint,
            video: videoConstraint,
          });
        } catch {
        }
      }

      return await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: videoConstraint,
      });
    }

    if (!navigator.mediaDevices.getDisplayMedia) {
      throw new Error('Screen sharing is not supported in this runtime.');
    }

    return await navigator.mediaDevices.getDisplayMedia({
      video: {
        width: { ideal: 1280, max: 1280 },
        height: { ideal: 720, max: 720 },
        frameRate: { ideal: 60, max: 60 },
      },
      audio: includeAudio,
    });
  }

  async startScreenShare(
    sourceId?: string,
    includeAudio = true,
    sourceName?: string,
  ): Promise<void> {
    if (this.status !== 'connected' || !this.currentUser) {
      throw new Error('Join an active voice call before sharing your screen.');
    }

    if (this.isSharingScreen || this.screenStream) {
      await this.stopScreenShare();
    }

    this.error = null;
    const stream = await this.captureDesktopMediaStream(sourceId, includeAudio);

    if (!includeAudio) {
      for (const audioTrack of stream.getAudioTracks()) {
        audioTrack.stop();
        stream.removeTrack(audioTrack);
      }
    }

    if (this.status !== 'connected') {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }

    this.screenStream = stream;
    this.isSharingScreen = true;
    this.sharingWithAudio = stream.getAudioTracks().length > 0;
    this.sharingSourceName =
      sourceName?.trim() || stream.getVideoTracks()[0]?.label || 'Shared Screen';

    for (const track of stream.getTracks()) {
      track.onended = () => {
        if (this.screenStream === stream) {
          void this.stopScreenShare();
        }
      };
    }

    for (const [peerId, runtime] of this.peers.entries()) {
      for (const track of stream.getTracks()) {
        const sender = runtime.pc.addTrack(track, stream);
        runtime.screenSenders.push(sender);
        this.tuneScreenVideoSender(runtime.pc, sender, track);
      }
      this.renegotiatePeer(peerId);
    }

    this.channel
      ?.send({
        type: 'broadcast',
        event: 'screen-share-started',
        payload: {
          userId: this.currentUser.id,
          sourceName: this.sharingSourceName,
          streamId: stream.id,
          withAudio: this.sharingWithAudio,
        },
      })
      .catch(() => undefined);

    this.emit();
  }

  private stopLocalScreenTracksOnly() {
    if (this.screenStream) {
      for (const track of this.screenStream.getTracks()) {
        track.onended = null;
        try {
          track.stop();
        } catch {
        }
      }
      this.screenStream = null;
    }
    this.isSharingScreen = false;
    this.sharingSourceName = null;
    this.sharingWithAudio = false;
  }

  async stopScreenShare(): Promise<void> {
    if (!this.isSharingScreen && !this.screenStream) return;

    this.stopLocalScreenTracksOnly();

    for (const [peerId, runtime] of this.peers.entries()) {
      if (runtime.screenSenders.length > 0) {
        for (const sender of runtime.screenSenders) {
          try {
            runtime.pc.removeTrack(sender);
          } catch {
          }
        }
        runtime.screenSenders = [];
        this.renegotiatePeer(peerId);
      }
    }

    if (this.channel && this.currentUser) {
      this.channel
        .send({
          type: 'broadcast',
          event: 'screen-share-stopped',
          payload: {
            userId: this.currentUser.id,
          },
        })
        .catch(() => undefined);
    }

    this.emit();
  }

  private removePeer(userId: string) {
    const runtime = this.peers.get(userId);
    if (!runtime) return;
    runtime.screenSenders = [];
    runtime.remoteScreenStream = null;
    runtime.remoteStream = null;
    try {
      runtime.pc.close();
    } catch {
    }
    try {
      runtime.sourceNode?.disconnect();
      runtime.analyser?.disconnect();
    } catch {
    }
    if (runtime.audioEl) {
      runtime.audioEl.pause();
      runtime.audioEl.srcObject = null;
      runtime.audioEl.remove();
    }
    delete this.speakingMap[userId];
    this.peers.delete(userId);
    this.emit();
  }

  private ensureAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.audioCtx) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      if (Ctx) {
        this.audioCtx = new Ctx({ latencyHint: 'interactive' });
      }
    }
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => undefined);
    }
    return this.audioCtx;
  }

  private setupLocalAnalyser(stream: MediaStream) {
    const ctx = this.ensureAudioContext();
    if (!ctx) return;
    try {
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.45;
      source.connect(analyser);
      this.localSource = source;
      this.localAnalyser = analyser;
      this.localBuffer = new Uint8Array(analyser.frequencyBinCount);
    } catch {
    }
  }

  private attachRemoteAnalyser(runtime: PeerRuntime, stream: MediaStream) {
    const ctx = this.ensureAudioContext();
    if (!ctx) return;
    try {
      runtime.sourceNode?.disconnect();
      runtime.analyser?.disconnect();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.45;
      source.connect(analyser);
      runtime.sourceNode = source;
      runtime.analyser = analyser;
      runtime.dataBuffer = new Uint8Array(analyser.frequencyBinCount);
    } catch {
    }
  }

  private measureLevel(analyser: AnalyserNode | null, buf: Uint8Array | null): number {
    if (!analyser || !buf) return 0;
    analyser.getByteFrequencyData(buf as Uint8Array<ArrayBuffer>);
    let sum = 0;
    const sampleBins = Math.min(28, buf.length);
    for (let i = 0; i < sampleBins; i += 1) {
      sum += buf[i];
    }
    return sum / (sampleBins * 255);
  }

  private startVadLoop() {
    if (this.vadTimer) window.clearInterval(this.vadTimer);
    this.vadTimer = window.setInterval(() => {
      if (this.status !== 'connected' || !this.currentUser) return;
      let changed = false;

      const myId = this.currentUser.id;
      const prevSelf = Boolean(this.speakingMap[myId]);
      const nextLevel =
        this.muted || this.deafened
          ? 0
          : this.measureLevel(this.localAnalyser, this.localBuffer);
      const nextSelf = !this.muted && !this.deafened && nextLevel > 0.055;
      this.localLevel = nextLevel;
      if (prevSelf !== nextSelf) {
        this.speakingMap[myId] = nextSelf;
        changed = true;
      }

      for (const [peerId, runtime] of this.peers.entries()) {
        const prevPeer = Boolean(this.speakingMap[peerId]);
        const level =
          this.deafened || runtime.state.muted
            ? 0
            : this.measureLevel(runtime.analyser, runtime.dataBuffer);
        const nextPeer = !this.deafened && !runtime.state.muted && level > 0.055;
        if (prevPeer !== nextPeer) {
          this.speakingMap[peerId] = nextPeer;
          changed = true;
        }
      }

      if (changed) {
        this.emit();
      }
    }, 110);
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (this.localStream) {
      for (const track of this.localStream.getAudioTracks()) {
        track.enabled = !muted && !this.deafened;
      }
    }
    if (muted && this.currentUser) {
      this.speakingMap[this.currentUser.id] = false;
      this.localLevel = 0;
    }
    if (this.channel && this.currentUser) {
      this.channel
        .send({
          type: 'broadcast',
          event: 'voice-state',
          payload: {
            userId: this.currentUser.id,
            muted: this.muted,
            deafened: this.deafened,
          },
        })
        .catch(() => undefined);
    }
    this.emit();
  }

  setDeafened(deafened: boolean) {
    this.deafened = deafened;
    if (this.localStream) {
      for (const track of this.localStream.getAudioTracks()) {
        track.enabled = !this.muted && !deafened;
      }
    }
    for (const runtime of this.peers.values()) {
      if (runtime.audioEl) {
        runtime.audioEl.muted = deafened;
      }
      if (deafened) {
        this.speakingMap[runtime.state.userId] = false;
      }
    }
    if (deafened && this.currentUser) {
      this.speakingMap[this.currentUser.id] = false;
      this.localLevel = 0;
    }
    if (this.channel && this.currentUser) {
      this.channel
        .send({
          type: 'broadcast',
          event: 'voice-state',
          payload: {
            userId: this.currentUser.id,
            muted: this.muted || this.deafened,
            deafened: this.deafened,
          },
        })
        .catch(() => undefined);
    }
    this.emit();
  }

  setPeerVolume(peerId: string, volume: number) {
    const runtime = this.peers.get(peerId);
    if (!runtime) return;
    const clamped = Math.max(0, Math.min(1, volume));
    runtime.state.volume = clamped;
    if (runtime.audioEl) {
      runtime.audioEl.volume = clamped;
    }
    this.emit();
  }

  async leaveRoom(): Promise<void> {
    if (this.vadTimer) {
      window.clearInterval(this.vadTimer);
      this.vadTimer = null;
    }

    if (this.isSharingScreen && this.channel && this.currentUser) {
      await this.channel
        .send({
          type: 'broadcast',
          event: 'screen-share-stopped',
          payload: { userId: this.currentUser.id },
        })
        .catch(() => undefined);
    }

    this.stopLocalScreenTracksOnly();

    if (this.channel && this.currentUser) {
      await this.channel
        .send({
          type: 'broadcast',
          event: 'voice-bye',
          payload: { userId: this.currentUser.id },
        })
        .catch(() => undefined);
    }

    if (this.channel) {
      const sb = getSupabase();
      if (sb) {
        await sb.removeChannel(this.channel).catch(() => undefined);
      }
      this.channel = null;
    }

    for (const peerId of Array.from(this.peers.keys())) {
      this.removePeer(peerId);
    }

    try {
      this.localSource?.disconnect();
      this.localAnalyser?.disconnect();
    } catch {
    }
    this.localSource = null;
    this.localAnalyser = null;
    this.localBuffer = null;

    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        track.stop();
      }
      this.localStream = null;
    }

    if (this.audioCtx) {
      this.audioCtx.close().catch(() => undefined);
      this.audioCtx = null;
    }

    this.speakingMap = {};
    this.localLevel = 0;
    this.status = 'idle';
    this.roomId = null;
    this.roomLabel = '';
    this.muted = false;
    this.deafened = false;
    this.error = null;
    this.emit();
  }
}

export const voiceEngine = new VoiceEngine();
