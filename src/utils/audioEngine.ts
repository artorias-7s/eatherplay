import { ThemeId } from '../types/launcher';
import { CONSOLE_THEMES } from './themes';

export type MusicScene = 'welcome' | 'dashboard';

interface CustomAudioEntry {
  id: number;
  url: string;
  scene: MusicScene;
  generation: number;
  el: HTMLAudioElement;
  state: 'starting' | 'playing' | 'blocked' | 'fading-out' | 'disposed';
  fadeInRafId: number | null;
  fadeOutRafId: number | null;
  fadeOutTimerId: number | null;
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
  activeTrackKind: 'custom' | 'ambient' | 'none';
  activeCustomUrl: string;
  activeAudioCount: number;
  fadingOutCount: number;
  ambientLoopActive: boolean;
  playing: boolean;
}

class ConsoleAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private sfxFilter: BiquadFilterNode | null = null;
  private lowpass: BiquadFilterNode | null = null;
  private reverbNode: ConvolverNode | null = null;

  private enabled = true;
  private sfxEnabled = true;
  private musicEnabled = true;
  private musicManuallyPaused = false;

  private masterVolume = 0.65;
  private sfxVolume = 0.78;
  private musicVolume = 0.55;

  private themeId: ThemeId = 'aether-white-gold';
  private customAudioUrl = '';
  private welcomeCustomAudioUrl = '';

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
  }

  public subscribePlayback(listener: (playing: boolean) => void): () => void {
    this.playbackListeners.add(listener);
    listener(this.isMusicPlaying());
    return () => {
      this.playbackListeners.delete(listener);
    };
  }

  public getMusicScene(): MusicScene {
    return this.musicScene;
  }

  public getMusicState(): AudioEngineDebugState {
    let fadingOutCount = 0;
    this.audioEntries.forEach((entry) => {
      if (entry.state === 'fading-out') fadingOutCount += 1;
    });
    const activeCustomUrl = this.getActiveCustomAudioUrl();
    const activeAmbient = Boolean(this.activeAmbient && !this.activeAmbient.disposed);
    const activeTrackKind =
      this.activeEntry && this.activeEntry.state !== 'disposed'
        ? 'custom'
        : activeAmbient
          ? 'ambient'
          : 'none';
    return {
      scene: this.musicScene,
      activeTrackKind,
      activeCustomUrl,
      activeAudioCount: this.audioEntries.size,
      fadingOutCount,
      ambientLoopActive: activeAmbient,
      playing: this.isMusicPlaying(),
    };
  }

  public isMusicPlaying(): boolean {
    if (!this.shouldPlayMusic()) {
      return false;
    }
    if (this.getActiveCustomAudioUrl()) {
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

      this.masterGain = master;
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
    return Math.max(0, Math.min(1, this.musicVolume * 0.55));
  }

  private getEffectiveSfxGainValue(): number {
    if (!this.enabled || !this.sfxEnabled || this.inGameSuspended) {
      return 0;
    }
    return Math.max(0, Math.min(1.2, this.sfxVolume * 0.85));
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
    return Math.max(0, Math.min(1, this.masterVolume * this.musicVolume * 0.92));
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

  private getActiveCustomAudioUrl(): string {
    return this.musicScene === 'welcome'
      ? this.welcomeCustomAudioUrl
      : this.customAudioUrl;
  }

  private shouldPlayMusic(): boolean {
    return (
      !this.standaloneOverlayMode &&
      this.enabled &&
      this.musicEnabled &&
      !this.musicManuallyPaused &&
      !this.inGameSuspended
    );
  }

  private startCustomAudioElement(url: string, generation: number) {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') return;
    const audio = new Audio(url);
    audio.loop = true;
    audio.preload = 'auto';
    audio.volume = 0;

    const entry: CustomAudioEntry = {
      id: this.nextEntryId++,
      url,
      scene: this.musicScene,
      generation,
      el: audio,
      state: 'starting',
      fadeInRafId: null,
      fadeOutRafId: null,
      fadeOutTimerId: null,
    };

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
        this.fadeActiveEntryVolume(entry, targetVol, 480);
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
    const desiredUrl = this.getActiveCustomAudioUrl();
    const shouldPlay = this.shouldPlayMusic();

    if (desiredUrl) {
      this.retireAmbientInstance(this.activeAmbient, forceRestart ? 300 : 200);

      const current = this.activeEntry;
      const needsNewElement =
        forceRestart ||
        !current ||
        current.state === 'disposed' ||
        current.state === 'fading-out' ||
        current.url !== desiredUrl ||
        current.scene !== this.musicScene;

      if (needsNewElement) {
        this.trackGeneration += 1;
        const gen = this.trackGeneration;
        this.retireAllCustomEntries(320);
        this.startCustomAudioElement(desiredUrl, gen);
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
      if (ctx) {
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
      !this.getActiveCustomAudioUrl() &&
      this.musicScene === 'dashboard' &&
      this.ctx
    ) {
      this.startAmbientLoop(true);
    }
  }

  public setMusicScene(scene: MusicScene) {
    if (this.musicScene === scene) return;
    this.musicScene = scene;
    this.syncActiveMusicTrack(true);
  }

  public setCustomAudio(url: string, forcePlay = false) {
    const changed = this.customAudioUrl !== url;
    this.customAudioUrl = url;
    if (forcePlay) {
      this.musicManuallyPaused = false;
    }
    if (this.musicScene === 'dashboard' && (changed || forcePlay)) {
      this.syncActiveMusicTrack(true);
    }
  }

  public setWelcomeCustomAudio(url: string, forcePlay = false) {
    const changed = this.welcomeCustomAudioUrl !== url;
    this.welcomeCustomAudioUrl = url;
    if (forcePlay && this.musicScene === 'welcome') {
      this.musicManuallyPaused = false;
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
    this.trackGeneration += 1;
    this.retireAmbientInstance(this.activeAmbient, 0);
    this.retireAllRetiringAmbientsImmediate();
    this.retireAllCustomEntries(0);
    this.notifyPlaybackListeners();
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
      this.musicGain.gain.setTargetAtTime(this.getEffectiveMusicGainValue(), now, 0.1);
    }
    if (this.sfxGain) {
      this.sfxGain.gain.cancelScheduledValues(now);
      this.sfxGain.gain.setTargetAtTime(this.getEffectiveSfxGainValue(), now, 0.03);
    }
  }

  private canPlaySfx(): boolean {
    return this.enabled && this.sfxEnabled && !this.inGameSuspended;
  }

  public playWelcomeStartupChime() {
    if (!this.canPlaySfx()) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;

    const now = ctx.currentTime;
    const notes = [196.0, 293.66, 369.99, 440.0, 587.33];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = idx < 2 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(freq, now + idx * 0.14);

      const start = now + idx * 0.14;
      g.gain.setValueAtTime(0.0001, start);
      g.gain.linearRampToValueAtTime(0.11 / (1 + idx * 0.2), start + 0.35);
      g.gain.exponentialRampToValueAtTime(0.0001, start + 3.4);

      osc.connect(g);
      g.connect(this.sfxGain!);
      osc.start(start);
      osc.stop(start + 3.5);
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
    if (!this.shouldPlayMusic() || this.getActiveCustomAudioUrl()) return;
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
        this.getActiveCustomAudioUrl()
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
    if (!this.canPlaySfx()) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    [587.33, 880.0].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.085);
      g.gain.setValueAtTime(0.0001, now + idx * 0.085);
      g.gain.linearRampToValueAtTime(0.11, now + idx * 0.085 + 0.018);
      g.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.085 + 0.44);
      osc.connect(g);
      g.connect(this.sfxGain!);
      osc.start(now + idx * 0.085);
      osc.stop(now + idx * 0.085 + 0.46);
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
}

export const audioEngine = new ConsoleAudioEngine();
