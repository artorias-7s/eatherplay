import { ThemeId } from '../types/launcher';
import { CONSOLE_THEMES } from './themes';

export type MusicScene = 'welcome' | 'dashboard';

export const BUILTIN_STARTUP_AUDIO_URL = './assets/audio/aether-startup.ogg';
export const BUILTIN_HOME_AMBIENT_AUDIO_URL = './assets/audio/aether-home-menu.ogg';

interface DesiredTrackSpec {
  url: string;
  kind: 'custom' | 'builtin';
  loop: boolean;
  isPreview: boolean;
}

interface CustomAudioEntry {
  id: number;
  url: string;
  kind: 'custom' | 'builtin';
  isPreview: boolean;
  scene: MusicScene;
  generation: number;
  el: HTMLAudioElement;
  state: 'starting' | 'playing' | 'blocked' | 'fading-out' | 'disposed';
  fadeInRafId: number | null;
  fadeOutRafId: number | null;
  fadeOutTimerId: number | null;
  cleanupListeners?: () => void;
}

interface AmbientSceneInstance {
  scene: MusicScene;
  themeId: ThemeId;
  sceneGain: GainNode;
  oscillators: OscillatorNode[];
  loopTimer: number | null;
  disposed: boolean;
  cleanupTimer: number | null;
}

export interface AudioEngineDebugState {
  scene: MusicScene;
  activeTrackKind: 'custom' | 'builtin' | 'ambient' | 'none';
  activeCustomUrl: string;
  activeAudioCount: number;
  fadingOutCount: number;
  ambientLoopActive: boolean;
  playing: boolean;
  voiceCallDucked: boolean;
  ringtoneActive: boolean;
  startupPreviewActive: boolean;
}

class ConsoleAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private alertGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private sfxFilter: BiquadFilterNode | null = null;
  private lowpass: BiquadFilterNode | null = null;
  private reverbNode: ConvolverNode | null = null;

  private enabled = true;
  private sfxEnabled = true;
  private musicEnabled = true;
  private doNotDisturb = false;
  private musicManuallyPaused = false;

  private masterVolume = 0.65;
  private sfxVolume = 0.78;
  private musicVolume = 0.55;

  private themeId: ThemeId = 'aether-white-gold';
  private customAudioUrl = '';
  private welcomeCustomAudioUrl = '';
  private failedBuiltinUrls = new Set<string>();
  private welcomeStartupCompleted = false;
  private startupPreviewActive = false;
  private startupPreviewListeners = new Set<(previewing: boolean) => void>();

  private nextEntryId = 1;
  private trackGeneration = 0;
  private activeEntry: CustomAudioEntry | null = null;
  private audioEntries = new Set<CustomAudioEntry>();

  private activeAmbient: AmbientSceneInstance | null = null;
  private retiringAmbients = new Set<AmbientSceneInstance>();

  private retryGestureBound = false;
  private globalUnlockBound = false;

  private inGameSuspended = false;
  private standaloneOverlayMode = false;
  private voiceCallDucked = false;
  private ringtoneActive = false;
  private ringtoneLoopTimer: number | null = null;
  private ringtoneNodes: Set<{ stop: () => void; disconnect: () => void }> = new Set();
  private notifWavUrl: string | null = null;
  private ringtoneWavUrl: string | null = null;
  private notifFallbackAudio: HTMLAudioElement | null = null;
  private ringtoneFallbackAudio: HTMLAudioElement | null = null;
  private readonly voiceDuckMultiplier = 0.12;
  private bootPlayed = false;
  private musicScene: MusicScene = 'welcome';
  private playbackListeners = new Set<(playing: boolean) => void>();

  constructor() {
    this.bindGlobalGestureUnlock();
  }

  public setStandaloneOverlayMode(enabled: boolean) {
    this.standaloneOverlayMode = enabled;
    if (enabled) {
      this.bootPlayed = true;
      this.stopIncomingCallRingtone();
      this.trackGeneration += 1;
      this.retireAmbientInstance(this.activeAmbient, 0);
      this.retireAllRetiringAmbientsImmediate();
      this.retireAllCustomEntries(0);
      this.syncChannelGains();
      this.notifyPlaybackListeners();
    }
  }

  private bindGlobalGestureUnlock() {
    if (this.globalUnlockBound || typeof window === 'undefined') return;
    this.globalUnlockBound = true;
    const onFirstGesture = () => {
      window.removeEventListener('pointerdown', onFirstGesture, true);
      window.removeEventListener('keydown', onFirstGesture, true);
      window.removeEventListener('click', onFirstGesture, true);
      if (!this.standaloneOverlayMode) {
        this.unlockAndStart();
      }
    };
    window.addEventListener('pointerdown', onFirstGesture, { capture: true, passive: true });
    window.addEventListener('keydown', onFirstGesture, { capture: true, passive: true });
    window.addEventListener('click', onFirstGesture, { capture: true, passive: true });
  }

  private notifyPlaybackListeners() {
    const playing = this.isMusicPlaying();
    this.playbackListeners.forEach((fn) => fn(playing));
    this.startupPreviewListeners.forEach((fn) => fn(this.startupPreviewActive));
  }

  public subscribePlayback(listener: (playing: boolean) => void): () => void {
    this.playbackListeners.add(listener);
    listener(this.isMusicPlaying());
    return () => {
      this.playbackListeners.delete(listener);
    };
  }

  public subscribeStartupPreview(listener: (previewing: boolean) => void): () => void {
    this.startupPreviewListeners.add(listener);
    listener(this.startupPreviewActive);
    return () => {
      this.startupPreviewListeners.delete(listener);
    };
  }

  public isPreviewingStartup(): boolean {
    return this.startupPreviewActive;
  }

  public getMusicScene(): MusicScene {
    return this.musicScene;
  }

  public getMusicState(): AudioEngineDebugState {
    let fadingOutCount = 0;
    this.audioEntries.forEach((entry) => {
      if (entry.state === 'fading-out') fadingOutCount += 1;
    });
    const desired = this.resolveDesiredTrack();
    const activeAmbient = Boolean(this.activeAmbient && !this.activeAmbient.disposed);
    const activeTrackKind: AudioEngineDebugState['activeTrackKind'] =
      this.activeEntry && this.activeEntry.state !== 'disposed'
        ? this.activeEntry.kind
        : activeAmbient
          ? 'ambient'
          : 'none';
    return {
      scene: this.musicScene,
      activeTrackKind,
      activeCustomUrl: desired?.url || '',
      activeAudioCount: this.audioEntries.size,
      fadingOutCount,
      ambientLoopActive: activeAmbient,
      playing: this.isMusicPlaying(),
      voiceCallDucked: this.voiceCallDucked,
      ringtoneActive: this.ringtoneActive,
      startupPreviewActive: this.startupPreviewActive,
    };
  }

  public isMusicPlaying(): boolean {
    if (!this.shouldPlayMusic()) {
      return false;
    }
    if (this.resolveDesiredTrack()) {
      return Boolean(
        this.activeEntry &&
          this.activeEntry.state !== 'disposed' &&
          this.activeEntry.state !== 'fading-out' &&
          !this.activeEntry.el.paused,
      );
    }
    return Boolean(this.activeAmbient && !this.activeAmbient.disposed);
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return null;

      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.enabled && !this.inGameSuspended ? this.masterVolume : 0;

      const lpf = ctx.createBiquadFilter();
      lpf.type = 'lowpass';
      lpf.frequency.value = 1950;
      lpf.Q.value = 0.55;

      const reverb = ctx.createConvolver();
      reverb.buffer = this.buildStereoHallImpulse(ctx, 2.8, 2.6);

      const reverbWet = ctx.createGain();
      reverbWet.gain.value = 0.34;

      const musicGain = ctx.createGain();
      musicGain.gain.value = this.getEffectiveMusicGainValue();

      const sfxFilter = ctx.createBiquadFilter();
      sfxFilter.type = 'lowpass';
      sfxFilter.frequency.value = 5400;
      sfxFilter.Q.value = 0.4;

      const sfxGain = ctx.createGain();
      sfxGain.gain.value = this.getEffectiveSfxGainValue();

      const alertGain = ctx.createGain();
      alertGain.gain.value = this.getEffectiveAlertGainValue();

      musicGain.connect(lpf);
      lpf.connect(master);
      lpf.connect(reverb);
      reverb.connect(reverbWet);
      reverbWet.connect(master);

      sfxGain.connect(sfxFilter);
      sfxFilter.connect(master);

      const sfxReverbSend = ctx.createGain();
      sfxReverbSend.gain.value = 0.14;
      sfxFilter.connect(sfxReverbSend);
      sfxReverbSend.connect(reverb);

      master.connect(ctx.destination);
      alertGain.connect(ctx.destination);

      this.masterGain = master;
      this.alertGain = alertGain;
      this.musicGain = musicGain;
      this.sfxGain = sfxGain;
      this.sfxFilter = sfxFilter;
      this.lowpass = lpf;
      this.reverbNode = reverb;
    }

    if (this.ctx.state === 'suspended' && !this.inGameSuspended) {
      this.ctx.resume().catch(() => undefined);
    }

    return this.ctx;
  }

  private getEffectiveMusicGainValue(): number {
    if (
      this.standaloneOverlayMode ||
      !this.enabled ||
      !this.musicEnabled ||
      this.musicManuallyPaused ||
      this.inGameSuspended
    ) {
      return 0;
    }
    const duckFactor =
      this.voiceCallDucked || this.ringtoneActive ? this.voiceDuckMultiplier : 1;
    return Math.max(0, Math.min(1, this.musicVolume * 0.55 * duckFactor));
  }

  private getEffectiveSfxGainValue(): number {
    if (!this.enabled || !this.sfxEnabled || this.inGameSuspended) {
      return 0;
    }
    return Math.max(0, Math.min(1.2, this.sfxVolume * 0.85));
  }

  private getEffectiveAlertGainValue(): number {
    if (!this.enabled || !this.sfxEnabled || this.doNotDisturb) {
      return 0;
    }
    const masterFactor = Math.max(0.35, this.masterVolume);
    const sfxFactor = Math.max(0.45, this.sfxVolume);
    return Math.max(0, Math.min(1.1, masterFactor * sfxFactor));
  }

  private buildStereoHallImpulse(
    ctx: AudioContext,
    durationSec: number,
    decay: number,
  ): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * durationSec);
    const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        const env = Math.pow(1 - i / length, decay);
        data[i] = (Math.random() * 2 - 1) * env * 0.42;
      }
    }
    return impulse;
  }

  private getTargetCustomVolume(): number {
    if (!this.shouldPlayMusic()) {
      return 0;
    }
    const duckFactor =
      this.voiceCallDucked || this.ringtoneActive ? this.voiceDuckMultiplier : 1;
    return Math.max(
      0,
      Math.min(1, this.masterVolume * this.musicVolume * 0.92 * duckFactor),
    );
  }

  private cancelEntryFadeIn(entry: CustomAudioEntry) {
    if (entry.fadeInRafId !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(entry.fadeInRafId);
    }
    entry.fadeInRafId = null;
  }

  private cancelEntryFadeOut(entry: CustomAudioEntry) {
    if (entry.fadeOutRafId !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(entry.fadeOutRafId);
    }
    entry.fadeOutRafId = null;
    if (entry.fadeOutTimerId !== null && typeof window !== 'undefined') {
      window.clearTimeout(entry.fadeOutTimerId);
    }
    entry.fadeOutTimerId = null;
  }

  private fadeActiveEntryVolume(
    entry: CustomAudioEntry,
    toVolume: number,
    durationMs: number,
    onDone?: () => void,
  ) {
    if (
      entry.state === 'disposed' ||
      entry.state === 'fading-out' ||
      entry.state === 'blocked'
    ) {
      return;
    }
    this.cancelEntryFadeIn(entry);
    const target = Math.max(0, Math.min(1, toVolume));
    const fromVolume = entry.el.volume;

    if (
      typeof window === 'undefined' ||
      durationMs <= 16 ||
      Math.abs(target - fromVolume) < 0.005
    ) {
      entry.el.volume = target;
      onDone?.();
      return;
    }

    const startTime = performance.now();
    const tick = (now: number) => {
      if (
        entry.state === 'disposed' ||
        entry.state === 'fading-out' ||
        this.activeEntry !== entry
      ) {
        entry.fadeInRafId = null;
        return;
      }
      const progress = Math.min(1, (now - startTime) / durationMs);
      const eased = 1 - Math.pow(1 - progress, 2);
      entry.el.volume = Math.max(
        0,
        Math.min(1, fromVolume + (target - fromVolume) * eased),
      );
      if (progress < 1) {
        entry.fadeInRafId = window.requestAnimationFrame(tick);
      } else {
        entry.fadeInRafId = null;
        onDone?.();
      }
    };
    entry.fadeInRafId = window.requestAnimationFrame(tick);
  }

  private disposeEntryImmediate(entry: CustomAudioEntry) {
    if (entry.state === 'disposed') return;
    entry.state = 'disposed';
    this.cancelEntryFadeIn(entry);
    this.cancelEntryFadeOut(entry);
    if (entry.cleanupListeners) {
      entry.cleanupListeners();
      entry.cleanupListeners = undefined;
    }
    if (this.activeEntry === entry) {
      this.activeEntry = null;
    }
    this.audioEntries.delete(entry);
    try {
      entry.el.volume = 0;
      entry.el.pause();
      entry.el.src = '';
    } catch {
    }
  }

  private retireEntry(entry: CustomAudioEntry | null, fadeOutMs = 320) {
    if (!entry || entry.state === 'disposed') return;
    if (this.activeEntry === entry) {
      this.activeEntry = null;
    }
    this.cancelEntryFadeIn(entry);

    if (
      entry.state === 'starting' ||
      entry.state === 'blocked' ||
      fadeOutMs <= 0 ||
      entry.el.paused ||
      entry.el.volume <= 0.01 ||
      typeof window === 'undefined'
    ) {
      this.disposeEntryImmediate(entry);
      return;
    }

    if (entry.state === 'fading-out') {
      return;
    }

    entry.state = 'fading-out';
    const startVol = entry.el.volume;
    const startedAt = performance.now();

    const stepOut = (now: number) => {
      if (entry.state !== 'fading-out') return;
      const p = Math.min(1, (now - startedAt) / fadeOutMs);
      entry.el.volume = Math.max(0, startVol * (1 - p));
      if (p < 1) {
        entry.fadeOutRafId = window.requestAnimationFrame(stepOut);
      } else {
        this.disposeEntryImmediate(entry);
      }
    };

    entry.fadeOutRafId = window.requestAnimationFrame(stepOut);
    entry.fadeOutTimerId = window.setTimeout(() => {
      this.disposeEntryImmediate(entry);
    }, fadeOutMs + 60);
  }

  private retireAllCustomEntries(fadeOutMs: number) {
    const snapshot = Array.from(this.audioEntries);
    for (const entry of snapshot) {
      if (fadeOutMs <= 0 || entry.state === 'fading-out') {
        this.disposeEntryImmediate(entry);
      } else {
        this.retireEntry(entry, fadeOutMs);
      }
    }
    if (fadeOutMs <= 0) {
      this.activeEntry = null;
    }
  }

  private bindAutoplayGestureRetry() {
    if (this.standaloneOverlayMode || this.retryGestureBound || typeof window === 'undefined') {
      return;
    }
    this.retryGestureBound = true;
    const retry = () => {
      window.removeEventListener('pointerdown', retry, true);
      window.removeEventListener('keydown', retry, true);
      this.retryGestureBound = false;
      if (!this.standaloneOverlayMode) {
        this.unlockAndStart();
      }
    };
    window.addEventListener('pointerdown', retry, { capture: true, once: true });
    window.addEventListener('keydown', retry, { capture: true, once: true });
  }

  private resolveDesiredTrack(): DesiredTrackSpec | null {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') {
      return null;
    }

    if (this.startupPreviewActive && !this.failedBuiltinUrls.has(BUILTIN_STARTUP_AUDIO_URL)) {
      return {
        url: BUILTIN_STARTUP_AUDIO_URL,
        kind: 'builtin',
        loop: false,
        isPreview: true,
      };
    }

    if (this.musicScene === 'welcome') {
      if (this.welcomeCustomAudioUrl) {
        return {
          url: this.welcomeCustomAudioUrl,
          kind: 'custom',
          loop: true,
          isPreview: false,
        };
      }
      if (!this.welcomeStartupCompleted && !this.failedBuiltinUrls.has(BUILTIN_STARTUP_AUDIO_URL)) {
        return {
          url: BUILTIN_STARTUP_AUDIO_URL,
          kind: 'builtin',
          loop: false,
          isPreview: false,
        };
      }
      if (!this.failedBuiltinUrls.has(BUILTIN_HOME_AMBIENT_AUDIO_URL)) {
        return {
          url: BUILTIN_HOME_AMBIENT_AUDIO_URL,
          kind: 'builtin',
          loop: true,
          isPreview: false,
        };
      }
      return null;
    }

    if (this.customAudioUrl) {
      return {
        url: this.customAudioUrl,
        kind: 'custom',
        loop: true,
        isPreview: false,
      };
    }
    if (!this.failedBuiltinUrls.has(BUILTIN_HOME_AMBIENT_AUDIO_URL)) {
      return {
        url: BUILTIN_HOME_AMBIENT_AUDIO_URL,
        kind: 'builtin',
        loop: true,
        isPreview: false,
      };
    }
    return null;
  }

  private shouldPlayMusic(): boolean {
    return (
      !this.standaloneOverlayMode &&
      this.enabled &&
      (this.musicEnabled || this.startupPreviewActive) &&
      !this.musicManuallyPaused &&
      !this.inGameSuspended
    );
  }

  private startCustomAudioElement(spec: DesiredTrackSpec, generation: number) {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') return;
    const audio = new Audio(spec.url);
    audio.loop = spec.loop;
    audio.preload = 'auto';
    audio.volume = 0;

    const entry: CustomAudioEntry = {
      id: this.nextEntryId++,
      url: spec.url,
      kind: spec.kind,
      isPreview: spec.isPreview,
      scene: this.musicScene,
      generation,
      el: audio,
      state: 'starting',
      fadeInRafId: null,
      fadeOutRafId: null,
      fadeOutTimerId: null,
    };

    const onError = () => {
      if (entry.state === 'disposed' || entry.kind !== 'builtin') return;
      this.failedBuiltinUrls.add(entry.url);
      if (entry.isPreview) {
        this.startupPreviewActive = false;
      }
      if (this.activeEntry === entry && this.trackGeneration === generation) {
        this.disposeEntryImmediate(entry);
        this.syncActiveMusicTrack(true);
      } else {
        this.disposeEntryImmediate(entry);
      }
    };

    const onEnded = () => {
      if (entry.state === 'disposed' || this.activeEntry !== entry) return;
      if (entry.isPreview) {
        this.startupPreviewActive = false;
        this.disposeEntryImmediate(entry);
        this.syncActiveMusicTrack(true);
        return;
      }
      if (entry.kind === 'builtin' && entry.scene === 'welcome' && !this.welcomeCustomAudioUrl) {
        this.welcomeStartupCompleted = true;
        this.disposeEntryImmediate(entry);
        this.syncActiveMusicTrack(true);
      }
    };

    if (typeof audio.addEventListener === 'function') {
      audio.addEventListener('error', onError);
      audio.addEventListener('ended', onEnded);
      entry.cleanupListeners = () => {
        audio.removeEventListener?.('error', onError);
        audio.removeEventListener?.('ended', onEnded);
      };
    }

    this.audioEntries.add(entry);
    this.activeEntry = entry;

    if (!this.shouldPlayMusic()) {
      this.notifyPlaybackListeners();
      return;
    }

    const targetVol = this.getTargetCustomVolume();
    Promise.resolve(audio.play())
      .then(() => {
        if (
          entry.state !== 'starting' ||
          this.activeEntry !== entry ||
          this.trackGeneration !== generation ||
          !this.shouldPlayMusic()
        ) {
          if (entry.state !== 'fading-out') {
            this.disposeEntryImmediate(entry);
          } else {
            try {
              audio.pause();
            } catch {
            }
          }
          return;
        }
        entry.state = 'playing';
        this.fadeActiveEntryVolume(entry, targetVol, entry.kind === 'builtin' ? 1100 : 480);
        this.notifyPlaybackListeners();
      })
      .catch(() => {
        if (
          entry.state === 'starting' &&
          this.activeEntry === entry &&
          this.trackGeneration === generation
        ) {
          entry.state = 'blocked';
          this.bindAutoplayGestureRetry();
          this.notifyPlaybackListeners();
        } else if (entry.state !== 'fading-out') {
          this.disposeEntryImmediate(entry);
        }
      });
  }

  private syncActiveMusicTrack(forceRestart = false) {
    const desired = this.resolveDesiredTrack();
    const shouldPlay = this.shouldPlayMusic();

    if (desired) {
      this.retireAmbientInstance(this.activeAmbient, forceRestart ? 300 : 200);

      const current = this.activeEntry;
      const needsNewElement =
        forceRestart ||
        !current ||
        current.state === 'disposed' ||
        current.state === 'fading-out' ||
        current.url !== desired.url ||
        current.scene !== this.musicScene ||
        current.isPreview !== desired.isPreview;

      if (needsNewElement) {
        this.trackGeneration += 1;
        const gen = this.trackGeneration;
        this.retireAllCustomEntries(320);
        this.startCustomAudioElement(desired, gen);
        return;
      }

      if (current) {
        if (shouldPlay) {
          const targetVol = this.getTargetCustomVolume();
          if (current.el.paused) {
            if (current.state === 'starting') {
              return;
            }
            const gen = this.trackGeneration;
            current.state = 'starting';
            current.el.volume = 0;
            Promise.resolve(current.el.play())
              .then(() => {
                if (
                  current.state !== 'starting' ||
                  this.activeEntry !== current ||
                  this.trackGeneration !== gen ||
                  !this.shouldPlayMusic()
                ) {
                  if (current.state !== 'fading-out') {
                    this.disposeEntryImmediate(current);
                  }
                  return;
                }
                current.state = 'playing';
                this.fadeActiveEntryVolume(current, targetVol, 420);
                this.notifyPlaybackListeners();
              })
              .catch(() => {
                if (current.state === 'starting' && this.activeEntry === current) {
                  current.state = 'blocked';
                  this.bindAutoplayGestureRetry();
                  this.notifyPlaybackListeners();
                }
              });
          } else if (
            current.state === 'playing' &&
            Math.abs(current.el.volume - targetVol) > 0.01
          ) {
            this.fadeActiveEntryVolume(current, targetVol, 200);
            this.notifyPlaybackListeners();
          }
        } else if (!current.el.paused && current.state !== 'fading-out') {
          const gen = this.trackGeneration;
          this.fadeActiveEntryVolume(current, 0, 220, () => {
            if (!this.shouldPlayMusic() || this.trackGeneration !== gen) {
              try {
                current.el.pause();
              } catch {
              }
              this.notifyPlaybackListeners();
            }
          });
        } else {
          this.notifyPlaybackListeners();
        }
      }
      return;
    }

    if (this.audioEntries.size > 0) {
      this.retireAllCustomEntries(300);
    }

    if (shouldPlay) {
      this.ensureContext();
      this.startAmbientLoop(forceRestart);
    } else {
      this.retireAmbientInstance(this.activeAmbient, 220);
    }
    this.notifyPlaybackListeners();
  }

  public unlockAndStart() {
    if (this.standaloneOverlayMode) {
      this.ensureContext();
      return;
    }
    const ctx = this.ensureContext();
    if (!this.bootPlayed) {
      this.bootPlayed = true;
      const desired = this.resolveDesiredTrack();
      const willPlayFullStartupTrack =
        desired?.kind === 'builtin' && desired.url === BUILTIN_STARTUP_AUDIO_URL;
      if (ctx && !willPlayFullStartupTrack) {
        this.playWelcomeStartupChime();
      }
    }
    this.syncActiveMusicTrack(false);
  }

  public setEnabled(enabled: boolean) {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    this.syncChannelGains();
    this.syncActiveMusicTrack(false);
  }

  public setSfxEnabled(enabled: boolean) {
    if (this.sfxEnabled === enabled) return;
    this.sfxEnabled = enabled;
    if (!enabled) {
      this.stopRingtoneFallbackAudio();
    }
    this.syncChannelGains();
  }

  public setDoNotDisturb(dnd: boolean) {
    const next = Boolean(dnd);
    if (this.doNotDisturb === next) return;
    this.doNotDisturb = next;
    if (next) {
      this.stopIncomingCallRingtone();
    }
    this.syncChannelGains();
  }

  public setMusicEnabled(enabled: boolean) {
    if (this.musicEnabled === enabled && (!enabled || !this.musicManuallyPaused)) return;
    this.musicEnabled = enabled;
    if (enabled) {
      this.musicManuallyPaused = false;
    }
    this.syncChannelGains();
    this.syncActiveMusicTrack(false);
  }

  public toggleMusicPlayback(): boolean {
    if (!this.enabled || !this.musicEnabled) {
      this.musicEnabled = true;
      this.musicManuallyPaused = false;
    } else {
      this.musicManuallyPaused = !this.musicManuallyPaused;
    }
    this.syncChannelGains();
    this.syncActiveMusicTrack(false);
    return !this.musicManuallyPaused;
  }

  public setMusicPaused(paused: boolean) {
    if (this.musicManuallyPaused === paused) return;
    this.musicManuallyPaused = paused;
    this.syncChannelGains();
    this.syncActiveMusicTrack(false);
  }

  public setMasterVolume(vol: number) {
    const clamped = Math.max(0, Math.min(1, vol));
    if (Math.abs(this.masterVolume - clamped) < 0.001) return;
    this.masterVolume = clamped;
    this.syncChannelGains();
    if (this.activeEntry && this.activeEntry.state === 'playing' && this.shouldPlayMusic()) {
      this.fadeActiveEntryVolume(this.activeEntry, this.getTargetCustomVolume(), 120);
    }
  }

  public setSfxVolume(vol: number) {
    const clamped = Math.max(0, Math.min(1, vol));
    if (Math.abs(this.sfxVolume - clamped) < 0.001) return;
    this.sfxVolume = clamped;
    this.syncChannelGains();
  }

  public setMusicVolume(vol: number) {
    const clamped = Math.max(0, Math.min(1, vol));
    if (Math.abs(this.musicVolume - clamped) < 0.001) return;
    this.musicVolume = clamped;
    this.syncChannelGains();
    if (this.activeEntry && this.activeEntry.state === 'playing' && this.shouldPlayMusic()) {
      this.fadeActiveEntryVolume(this.activeEntry, this.getTargetCustomVolume(), 120);
    }
  }

  public setTheme(themeId: ThemeId) {
    if (this.themeId === themeId) return;
    this.themeId = themeId;
    if (
      this.shouldPlayMusic() &&
      !this.resolveDesiredTrack() &&
      this.musicScene === 'dashboard' &&
      this.ctx
    ) {
      this.startAmbientLoop(true);
    }
  }

  public setMusicScene(scene: MusicScene) {
    if (this.musicScene === scene) return;
    this.musicScene = scene;
    this.startupPreviewActive = false;
    if (scene === 'welcome') {
      this.welcomeStartupCompleted = false;
    }
    this.syncActiveMusicTrack(true);
  }

  public toggleStartupPreview(): boolean {
    if (this.standaloneOverlayMode) return false;
    this.ensureContext();
    this.startupPreviewActive = !this.startupPreviewActive;
    if (this.startupPreviewActive) {
      this.failedBuiltinUrls.delete(BUILTIN_STARTUP_AUDIO_URL);
      this.enabled = true;
      this.musicManuallyPaused = false;
    }
    this.syncChannelGains();
    this.syncActiveMusicTrack(true);
    return this.startupPreviewActive;
  }

  public stopStartupPreview() {
    if (!this.startupPreviewActive) return;
    this.startupPreviewActive = false;
    this.syncChannelGains();
    this.syncActiveMusicTrack(true);
  }

  public setCustomAudio(url: string, forcePlay = false) {
    const changed = this.customAudioUrl !== url;
    this.customAudioUrl = url;
    if (forcePlay) {
      this.musicManuallyPaused = false;
      this.startupPreviewActive = false;
    }
    if (this.musicScene === 'dashboard' && (changed || forcePlay)) {
      this.syncActiveMusicTrack(true);
    }
  }

  public setWelcomeCustomAudio(url: string, forcePlay = false) {
    const changed = this.welcomeCustomAudioUrl !== url;
    this.welcomeCustomAudioUrl = url;
    if (changed) {
      this.welcomeStartupCompleted = false;
    }
    if (forcePlay && this.musicScene === 'welcome') {
      this.musicManuallyPaused = false;
      this.startupPreviewActive = false;
    }
    if (this.musicScene === 'welcome' && (changed || forcePlay)) {
      this.syncActiveMusicTrack(true);
    }
  }

  public suspendForGame() {
    if (this.inGameSuspended) return;
    this.inGameSuspended = true;
    this.trackGeneration += 1;
    const ctx = this.ctx;
    if (ctx && this.masterGain) {
      const now = ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(0, now, 0.25);
    }
    if (this.activeEntry && !this.activeEntry.el.paused) {
      const entry = this.activeEntry;
      this.fadeActiveEntryVolume(entry, 0, 360, () => {
        if (this.inGameSuspended) {
          try {
            entry.el.pause();
          } catch {
          }
        }
      });
      if (typeof window !== 'undefined') {
        window.setTimeout(() => {
          if (this.inGameSuspended && this.activeEntry === entry && !entry.el.paused) {
            try {
              entry.el.volume = 0;
              entry.el.pause();
            } catch {
            }
            this.notifyPlaybackListeners();
          }
        }, 420);
      }
    }
    this.retireAmbientInstance(this.activeAmbient, 280);
    this.notifyPlaybackListeners();
    if (typeof window !== 'undefined') {
      window.setTimeout(() => {
        if (this.inGameSuspended && this.ctx?.state === 'running') {
          this.ctx.suspend().catch(() => undefined);
        }
      }, 650);
    }
  }

  public resumeFromGame() {
    if (!this.inGameSuspended) return;
    this.inGameSuspended = false;
    const ctx = this.ensureContext();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => undefined);
    }
    this.syncChannelGains();
    this.syncActiveMusicTrack(false);
  }

  public disposeAllMusic() {
    this.startupPreviewActive = false;
    this.welcomeStartupCompleted = false;
    this.stopIncomingCallRingtone();
    if (this.notifFallbackAudio) {
      try {
        this.notifFallbackAudio.pause();
      } catch {
      }
    }
    this.trackGeneration += 1;
    this.retireAmbientInstance(this.activeAmbient, 0);
    this.retireAllRetiringAmbientsImmediate();
    this.retireAllCustomEntries(0);
    this.notifyPlaybackListeners();
  }

  public setVoiceCallDucking(ducked: boolean) {
    const next = Boolean(ducked);
    if (this.voiceCallDucked === next) return;
    this.voiceCallDucked = next;
    this.syncChannelGains();
    if (
      this.activeEntry &&
      this.activeEntry.state !== 'disposed' &&
      this.activeEntry.state !== 'fading-out' &&
      this.activeEntry.state !== 'blocked'
    ) {
      this.fadeActiveEntryVolume(
        this.activeEntry,
        this.getTargetCustomVolume(),
        next ? 420 : 580,
      );
    }
  }

  private syncChannelGains() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (this.masterGain) {
      const target = this.enabled && !this.inGameSuspended ? this.masterVolume : 0;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(target, now, 0.08);
    }
    if (this.musicGain) {
      this.musicGain.gain.cancelScheduledValues(now);
      this.musicGain.gain.setTargetAtTime(
        this.getEffectiveMusicGainValue(),
        now,
        this.voiceCallDucked || this.ringtoneActive ? 0.14 : 0.18,
      );
    }
    if (this.sfxGain) {
      this.sfxGain.gain.cancelScheduledValues(now);
      this.sfxGain.gain.setTargetAtTime(this.getEffectiveSfxGainValue(), now, 0.03);
    }
    if (this.alertGain) {
      this.alertGain.gain.cancelScheduledValues(now);
      this.alertGain.gain.setTargetAtTime(this.getEffectiveAlertGainValue(), now, 0.02);
    }
  }

  private canPlaySfx(): boolean {
    return this.enabled && this.sfxEnabled && !this.inGameSuspended;
  }

  private canPlayAlert(): boolean {
    return this.enabled && this.sfxEnabled && !this.doNotDisturb;
  }

  private buildWavDataUri(
    durationSec: number,
    sampleRate: number,
    renderSample: (t: number) => number,
  ): string {
    const numSamples = Math.max(1, Math.floor(durationSec * sampleRate));
    const buffer = new Uint8Array(44 + numSamples * 2);
    const view = new DataView(buffer.buffer);

    const writeAscii = (offset: number, str: string) => {
      for (let i = 0; i < str.length; i += 1) {
        buffer[offset + i] = str.charCodeAt(i);
      }
    };

    writeAscii(0, 'RIFF');
    view.setUint32(4, 36 + numSamples * 2, true);
    writeAscii(8, 'WAVE');
    writeAscii(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeAscii(36, 'data');
    view.setUint32(40, numSamples * 2, true);

    for (let i = 0; i < numSamples; i += 1) {
      const s = Math.max(-0.98, Math.min(0.98, renderSample(i / sampleRate)));
      view.setInt16(44 + i * 2, Math.round(s * 32767), true);
    }

    let bin = '';
    const chunk = 0x4000;
    for (let i = 0; i < buffer.length; i += chunk) {
      bin += String.fromCharCode(...buffer.subarray(i, i + chunk));
    }
    if (typeof btoa === 'function') {
      return `data:audio/wav;base64,${btoa(bin)}`;
    }
    return `data:audio/wav;base64,${Buffer.from(buffer).toString('base64')}`;
  }

  private getNotificationWavUrl(): string {
    if (this.notifWavUrl) return this.notifWavUrl;
    const notes = [
      { freq: 659.25, start: 0.0, dur: 0.34, amp: 0.34 },
      { freq: 987.77, start: 0.085, dur: 0.44, amp: 0.36 },
      { freq: 1318.51, start: 0.17, dur: 0.52, amp: 0.24 },
    ];
    this.notifWavUrl = this.buildWavDataUri(0.75, 22050, (t) => {
      let sample = 0;
      for (const n of notes) {
        const localT = t - n.start;
        if (localT >= 0 && localT <= n.dur) {
          const attack = Math.min(1, localT / 0.012);
          const decay = Math.exp(-localT * 6.5);
          const wave =
            Math.sin(2 * Math.PI * n.freq * localT) +
            0.22 * Math.sin(2 * Math.PI * n.freq * 2 * localT);
          sample += wave * attack * decay * n.amp;
        }
      }
      return sample;
    });
    return this.notifWavUrl;
  }

  private getRingtoneWavUrl(): string {
    if (this.ringtoneWavUrl) return this.ringtoneWavUrl;
    const motif = [
      { freq: 659.25, start: 0.02, dur: 0.32 },
      { freq: 830.61, start: 0.17, dur: 0.32 },
      { freq: 987.77, start: 0.32, dur: 0.36 },
      { freq: 1318.51, start: 0.5, dur: 0.48 },
      { freq: 1174.66, start: 0.82, dur: 0.3 },
      { freq: 987.77, start: 1.0, dur: 0.68 },
    ];
    this.ringtoneWavUrl = this.buildWavDataUri(2.55, 22050, (t) => {
      let sample = 0;
      if (t <= 1.95) {
        const padEnv = Math.min(1, t / 0.15) * Math.exp(-t * 1.45);
        sample +=
          (Math.sin(2 * Math.PI * 164.81 * t) +
            0.7 * Math.sin(2 * Math.PI * 246.94 * t) +
            0.55 * Math.sin(2 * Math.PI * 329.63 * t)) *
          padEnv *
          0.075;
      }
      for (const n of motif) {
        const localT = t - n.start;
        if (localT >= 0 && localT <= n.dur) {
          const attack = Math.min(1, localT / 0.016);
          const decay = Math.exp(-localT * 4.4);
          const wave =
            Math.sin(2 * Math.PI * n.freq * localT) +
            0.28 * Math.sin(2 * Math.PI * n.freq * 2 * localT);
          sample += wave * attack * decay * 0.22;
        }
      }
      return sample;
    });
    return this.ringtoneWavUrl;
  }

  private playNotificationFallbackAudio() {
    if (
      this.standaloneOverlayMode ||
      typeof window === 'undefined' ||
      typeof Audio === 'undefined'
    ) {
      return;
    }
    try {
      if (!this.notifFallbackAudio) {
        this.notifFallbackAudio = new Audio(this.getNotificationWavUrl());
        this.notifFallbackAudio.preload = 'auto';
      }
      this.notifFallbackAudio.volume = Math.max(0.15, Math.min(1, this.getEffectiveAlertGainValue() * 0.78));
      this.notifFallbackAudio.currentTime = 0;
      Promise.resolve(this.notifFallbackAudio.play()).catch(() => undefined);
    } catch {
    }
  }

  private startRingtoneFallbackAudio() {
    if (
      this.standaloneOverlayMode ||
      !this.ringtoneActive ||
      !this.canPlayAlert() ||
      typeof window === 'undefined' ||
      typeof Audio === 'undefined'
    ) {
      return;
    }
    try {
      if (!this.ringtoneFallbackAudio) {
        this.ringtoneFallbackAudio = new Audio(this.getRingtoneWavUrl());
        this.ringtoneFallbackAudio.loop = true;
        this.ringtoneFallbackAudio.preload = 'auto';
      }
      this.ringtoneFallbackAudio.volume = Math.max(0.2, Math.min(1, this.getEffectiveAlertGainValue() * 0.85));
      if (this.ringtoneFallbackAudio.paused) {
        this.ringtoneFallbackAudio.currentTime = 0;
        Promise.resolve(this.ringtoneFallbackAudio.play()).catch(() => undefined);
      }
    } catch {
    }
  }

  private stopRingtoneFallbackAudio() {
    if (!this.ringtoneFallbackAudio) return;
    try {
      this.ringtoneFallbackAudio.pause();
      this.ringtoneFallbackAudio.currentTime = 0;
    } catch {
    }
  }

  public playWelcomeStartupChime() {
    if (!this.canPlaySfx()) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;

    const now = ctx.currentTime;
    // Deep cinematic D1/D2 bass resonance + warm atmospheric fifth + crystalline D Lydian confirmation chime
    const bassFreqs = [
      { freq: 73.42, peak: 0.14, dur: 4.2 },
      { freq: 110.0, peak: 0.08, dur: 3.9 },
    ];
    bassFreqs.forEach((b) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(b.freq, now);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(b.peak, now + 0.45);
      g.gain.exponentialRampToValueAtTime(0.0001, now + b.dur);
      osc.connect(g);
      g.connect(this.sfxGain!);
      osc.start(now);
      osc.stop(now + b.dur + 0.05);
    });

    const chimes = [
      { freq: 587.33, delay: 0.28, dur: 3.0, peak: 0.095, type: 'sine' as OscillatorType },
      { freq: 880.0, delay: 0.46, dur: 3.2, peak: 0.09, type: 'triangle' as OscillatorType },
      { freq: 1174.66, delay: 0.66, dur: 3.6, peak: 0.085, type: 'sine' as OscillatorType },
      { freq: 1479.98, delay: 0.9, dur: 3.8, peak: 0.055, type: 'sine' as OscillatorType },
    ];
    chimes.forEach((c) => {
      const start = now + c.delay;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = c.type;
      osc.frequency.setValueAtTime(c.freq, start);
      g.gain.setValueAtTime(0.0001, start);
      g.gain.linearRampToValueAtTime(c.peak, start + 0.04);
      g.gain.exponentialRampToValueAtTime(0.0001, start + c.dur);
      osc.connect(g);
      g.connect(this.sfxGain!);
      osc.start(start);
      osc.stop(start + c.dur + 0.06);
    });
  }

  private cleanupAmbientInstanceImmediate(inst: AmbientSceneInstance) {
    if (inst.disposed && inst.oscillators.length === 0 && inst.loopTimer === null) return;
    inst.disposed = true;
    if (inst.loopTimer !== null && typeof window !== 'undefined') {
      window.clearInterval(inst.loopTimer);
      inst.loopTimer = null;
    }
    if (inst.cleanupTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(inst.cleanupTimer);
      inst.cleanupTimer = null;
    }
    inst.oscillators.forEach((osc) => {
      try {
        osc.stop();
        osc.disconnect();
      } catch {
      }
    });
    inst.oscillators = [];
    try {
      inst.sceneGain.disconnect();
    } catch {
    }
    if (this.activeAmbient === inst) {
      this.activeAmbient = null;
    }
    this.retiringAmbients.delete(inst);
  }

  private retireAllRetiringAmbientsImmediate() {
    Array.from(this.retiringAmbients).forEach((inst) => {
      this.cleanupAmbientInstanceImmediate(inst);
    });
  }

  private retireAmbientInstance(inst: AmbientSceneInstance | null, fadeOutMs = 300) {
    if (!inst) return;
    if (this.activeAmbient === inst) {
      this.activeAmbient = null;
    }
    inst.disposed = true;
    if (inst.loopTimer !== null && typeof window !== 'undefined') {
      window.clearInterval(inst.loopTimer);
      inst.loopTimer = null;
    }
    if (fadeOutMs <= 0 || !this.ctx || typeof window === 'undefined') {
      this.cleanupAmbientInstanceImmediate(inst);
      return;
    }
    this.retiringAmbients.add(inst);
    try {
      const now = this.ctx.currentTime;
      inst.sceneGain.gain.cancelScheduledValues(now);
      inst.sceneGain.gain.setValueAtTime(
        Math.max(0.0001, inst.sceneGain.gain.value),
        now,
      );
      inst.sceneGain.gain.exponentialRampToValueAtTime(
        0.0001,
        now + fadeOutMs / 1000,
      );
    } catch {
    }
    if (inst.cleanupTimer !== null) {
      window.clearTimeout(inst.cleanupTimer);
    }
    inst.cleanupTimer = window.setTimeout(() => {
      this.cleanupAmbientInstanceImmediate(inst);
    }, fadeOutMs + 60);
  }

  private startAmbientLoop(forceRestart = false) {
    if (!this.shouldPlayMusic() || this.resolveDesiredTrack()) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.musicGain) return;

    const current = this.activeAmbient;
    const sameTrack =
      current &&
      !current.disposed &&
      current.scene === this.musicScene &&
      (this.musicScene === 'welcome' || current.themeId === this.themeId);

    if (!forceRestart && sameTrack) {
      return;
    }

    this.retireAllRetiringAmbientsImmediate();
    if (current) {
      this.retireAmbientInstance(current, 300);
    }

    const scene = this.musicScene;
    const themeId = this.themeId;
    const theme = CONSOLE_THEMES[themeId] || CONSOLE_THEMES['aether-white-gold'];
    const welcomeChord = [174.61, 261.63, 329.63, 392.0];
    const baseChord = scene === 'welcome' ? welcomeChord : theme.ambientChord;
    const now = ctx.currentTime;

    const sceneGain = ctx.createGain();
    sceneGain.gain.setValueAtTime(0.0001, now);
    sceneGain.gain.linearRampToValueAtTime(1, now + 1.4);
    sceneGain.connect(this.musicGain);

    const inst: AmbientSceneInstance = {
      scene,
      themeId,
      sceneGain,
      oscillators: [],
      loopTimer: null,
      disposed: false,
      cleanupTimer: null,
    };
    this.activeAmbient = inst;

    baseChord.slice(0, 3).forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      osc.detune.setValueAtTime((i - 1) * 4, now);

      g.gain.setValueAtTime(scene === 'welcome' ? 0.09 : 0.085, now);

      osc.connect(g);
      g.connect(sceneGain);
      osc.start(now);
      inst.oscillators.push(osc);
    });

    let step = 0;
    const triggerDroplet = () => {
      if (
        inst.disposed ||
        this.activeAmbient !== inst ||
        !this.shouldPlayMusic() ||
        !this.ctx ||
        this.resolveDesiredTrack()
      ) {
        return;
      }
      const chord =
        inst.scene === 'welcome'
          ? welcomeChord
          : CONSOLE_THEMES[inst.themeId]?.ambientChord || theme.ambientChord;
      const freq = chord[step % chord.length] * (inst.scene === 'welcome' ? 2 : 1.5);
      step += 1;

      const t = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);

      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.055, t + 0.18);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 2.8);

      osc.connect(g);
      g.connect(inst.sceneGain);
      osc.start(t);
      osc.stop(t + 2.9);
    };

    triggerDroplet();
    inst.loopTimer = window.setInterval(triggerDroplet, 3600);
  }

  public playNavigate() {
    if (!this.canPlaySfx()) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(480, now);
    osc.frequency.exponentialRampToValueAtTime(640, now + 0.045);

    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.11, now + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);

    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.095);
  }

  public playConfirm() {
    if (!this.canPlaySfx()) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    [523.25, 783.99].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.045);
      g.gain.setValueAtTime(0.0001, now + i * 0.045);
      g.gain.linearRampToValueAtTime(0.12, now + i * 0.045 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.045 + 0.24);
      osc.connect(g);
      g.connect(this.sfxGain!);
      osc.start(now + i * 0.045);
      osc.stop(now + i * 0.045 + 0.26);
    });
  }

  public playSelect() {
    this.playConfirm();
  }

  public playBack() {
    if (!this.canPlaySfx()) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(460, now);
    osc.frequency.exponentialRampToValueAtTime(280, now + 0.11);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.1, now + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.15);
  }

  public playError() {
    if (!this.canPlaySfx()) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    [220, 175].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + idx * 0.07);
      g.gain.setValueAtTime(0.0001, now + idx * 0.07);
      g.gain.linearRampToValueAtTime(0.11, now + idx * 0.07 + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.07 + 0.18);
      osc.connect(g);
      g.connect(this.sfxGain!);
      osc.start(now + idx * 0.07);
      osc.stop(now + idx * 0.07 + 0.2);
    });
  }

  public playNotification() {
    if (!this.canPlayAlert()) return;
    if (this.inGameSuspended) {
      this.playNotificationFallbackAudio();
      return;
    }

    const ctx = this.ensureContext();
    const targetNode = this.alertGain || this.sfxGain;
    if (!ctx || !targetNode || ctx.state !== 'running') {
      this.playNotificationFallbackAudio();
      return;
    }

    const now = ctx.currentTime;
    const notes = [
      { freq: 659.25, delay: 0, dur: 0.38, peak: 0.22, type: 'sine' as OscillatorType },
      { freq: 987.77, delay: 0.085, dur: 0.46, peak: 0.25, type: 'sine' as OscillatorType },
      { freq: 1318.51, delay: 0.165, dur: 0.54, peak: 0.14, type: 'triangle' as OscillatorType },
    ];
    notes.forEach((n) => {
      const start = now + n.delay;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = n.type;
      osc.frequency.setValueAtTime(n.freq, start);
      g.gain.setValueAtTime(0.0001, start);
      g.gain.linearRampToValueAtTime(n.peak, start + 0.014);
      g.gain.exponentialRampToValueAtTime(0.0001, start + n.dur);
      osc.connect(g);
      g.connect(targetNode);
      osc.start(start);
      osc.stop(start + n.dur + 0.04);
    });
  }

  public playLaunch() {
    if (!this.canPlaySfx()) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    [261.63, 392.0, 523.25].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.06);
      g.gain.setValueAtTime(0.0001, now + idx * 0.06);
      g.gain.linearRampToValueAtTime(0.12, now + idx * 0.06 + 0.025);
      g.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.06 + 0.65);
      osc.connect(g);
      g.connect(this.sfxGain!);
      osc.start(now + idx * 0.06);
      osc.stop(now + idx * 0.06 + 0.7);
    });
  }

  public playVoiceJoin() {
    if (!this.canPlaySfx()) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const steps = [
      { freq: 440.0, delay: 0, dur: 0.16, type: 'sine' as OscillatorType, peak: 0.12 },
      { freq: 554.37, delay: 0.065, dur: 0.18, type: 'triangle' as OscillatorType, peak: 0.11 },
      { freq: 659.25, delay: 0.13, dur: 0.34, type: 'sine' as OscillatorType, peak: 0.13 },
      { freq: 880.0, delay: 0.19, dur: 0.42, type: 'sine' as OscillatorType, peak: 0.085 },
    ];
    steps.forEach((step) => {
      const start = now + step.delay;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = step.type;
      osc.frequency.setValueAtTime(step.freq, start);
      g.gain.setValueAtTime(0.0001, start);
      g.gain.linearRampToValueAtTime(step.peak, start + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, start + step.dur);
      osc.connect(g);
      g.connect(this.sfxGain!);
      osc.start(start);
      osc.stop(start + step.dur + 0.03);
    });
  }

  public playVoiceLeave() {
    if (!this.canPlaySfx()) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const steps = [
      { freq: 523.25, delay: 0, dur: 0.16, type: 'triangle' as OscillatorType, peak: 0.11 },
      { freq: 392.0, delay: 0.08, dur: 0.2, type: 'sine' as OscillatorType, peak: 0.11 },
      { freq: 293.66, delay: 0.16, dur: 0.32, type: 'sine' as OscillatorType, peak: 0.1 },
    ];
    steps.forEach((step) => {
      const start = now + step.delay;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = step.type;
      osc.frequency.setValueAtTime(step.freq, start);
      g.gain.setValueAtTime(0.0001, start);
      g.gain.linearRampToValueAtTime(step.peak, start + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, start + step.dur);
      osc.connect(g);
      g.connect(this.sfxGain!);
      osc.start(start);
      osc.stop(start + step.dur + 0.03);
    });
  }

  public playScreenShareStart() {
    if (!this.canPlaySfx()) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const notes = [392.0, 587.33, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      const start = now + idx * 0.05;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = idx % 2 === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, start);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.03, start + 0.14);
      g.gain.setValueAtTime(0.0001, start);
      g.gain.linearRampToValueAtTime(0.11 / (1 + idx * 0.14), start + 0.014);
      g.gain.exponentialRampToValueAtTime(0.0001, start + 0.34);
      osc.connect(g);
      g.connect(this.sfxGain!);
      osc.start(start);
      osc.stop(start + 0.38);
    });
  }

  public playScreenShareStop() {
    if (!this.canPlaySfx()) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    [659.25, 440.0].forEach((freq, idx) => {
      const start = now + idx * 0.075;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      g.gain.setValueAtTime(0.0001, start);
      g.gain.linearRampToValueAtTime(0.095, start + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, start + 0.24);
      osc.connect(g);
      g.connect(this.sfxGain!);
      osc.start(start);
      osc.stop(start + 0.27);
    });
  }

  private playIncomingCallPhrase() {
    if (!this.ringtoneActive || !this.canPlayAlert()) return;

    if (this.inGameSuspended) {
      this.startRingtoneFallbackAudio();
      return;
    }

    const ctx = this.ensureContext();
    const targetNode = this.alertGain || this.sfxGain;
    if (!ctx || !targetNode || ctx.state !== 'running') {
      this.startRingtoneFallbackAudio();
      return;
    }
    this.stopRingtoneFallbackAudio();
    const now = ctx.currentTime;

    // Warm ethereal pad chord underneath the incoming call ringtone
    const padFreqs = [164.81, 246.94, 329.63];
    padFreqs.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      osc.detune.setValueAtTime((i - 1) * 5, now);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.095, now + 0.16);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 2.05);
      osc.connect(g);
      g.connect(targetNode);
      osc.start(now);
      osc.stop(now + 2.1);

      const handle = {
        stop: () => {
          try {
            osc.stop();
          } catch {
          }
        },
        disconnect: () => {
          try {
            osc.disconnect();
            g.disconnect();
          } catch {
          }
        },
      };
      this.ringtoneNodes.add(handle);
      if (typeof window !== 'undefined') {
        window.setTimeout(() => {
          this.ringtoneNodes.delete(handle);
        }, 2200);
      }
    });

    // Signature incoming call melodic motif (E5 -> G#5 -> B5 -> E6 -> D#6 -> B5)
    const motif = [
      { freq: 659.25, delay: 0.02, dur: 0.34 },
      { freq: 830.61, delay: 0.18, dur: 0.34 },
      { freq: 987.77, delay: 0.34, dur: 0.38 },
      { freq: 1318.51, delay: 0.54, dur: 0.52 },
      { freq: 1174.66, delay: 0.86, dur: 0.32 },
      { freq: 987.77, delay: 1.06, dur: 0.72 },
    ];
    motif.forEach((note, idx) => {
      const start = now + note.delay;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = idx % 2 === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(note.freq, start);
      g.gain.setValueAtTime(0.0001, start);
      g.gain.linearRampToValueAtTime(0.22, start + 0.018);
      g.gain.exponentialRampToValueAtTime(0.0001, start + note.dur);
      osc.connect(g);
      g.connect(targetNode);
      osc.start(start);
      osc.stop(start + note.dur + 0.04);

      const handle = {
        stop: () => {
          try {
            osc.stop();
          } catch {
          }
        },
        disconnect: () => {
          try {
            osc.disconnect();
            g.disconnect();
          } catch {
          }
        },
      };
      this.ringtoneNodes.add(handle);
      if (typeof window !== 'undefined') {
        window.setTimeout(() => {
          this.ringtoneNodes.delete(handle);
        }, (note.delay + note.dur) * 1000 + 120);
      }
    });
  }

  public startIncomingCallRingtone() {
    if (this.ringtoneActive || !this.canPlayAlert()) return;
    this.ringtoneActive = true;
    this.syncChannelGains();
    if (
      this.activeEntry &&
      this.activeEntry.state !== 'disposed' &&
      this.activeEntry.state !== 'fading-out' &&
      this.activeEntry.state !== 'blocked'
    ) {
      this.fadeActiveEntryVolume(this.activeEntry, this.getTargetCustomVolume(), 320);
    }

    this.playIncomingCallPhrase();
    if (typeof window !== 'undefined') {
      if (this.ringtoneLoopTimer !== null) {
        window.clearInterval(this.ringtoneLoopTimer);
      }
      this.ringtoneLoopTimer = window.setInterval(() => {
        if (!this.ringtoneActive) return;
        this.playIncomingCallPhrase();
      }, 2600);
    }
  }

  public stopIncomingCallRingtone() {
    const wasActive = this.ringtoneActive;
    this.ringtoneActive = false;
    if (this.ringtoneLoopTimer !== null && typeof window !== 'undefined') {
      window.clearInterval(this.ringtoneLoopTimer);
      this.ringtoneLoopTimer = null;
    }
    this.stopRingtoneFallbackAudio();
    this.ringtoneNodes.forEach((node) => {
      node.stop();
      node.disconnect();
    });
    this.ringtoneNodes.clear();
    if (wasActive) {
      this.syncChannelGains();
      if (
        this.activeEntry &&
        this.activeEntry.state !== 'disposed' &&
        this.activeEntry.state !== 'fading-out' &&
        this.activeEntry.state !== 'blocked'
      ) {
        this.fadeActiveEntryVolume(this.activeEntry, this.getTargetCustomVolume(), 480);
      }
    }
  }
}

export const audioEngine = new ConsoleAudioEngine();
