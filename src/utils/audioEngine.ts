import { ThemeId } from '../types/launcher';
import { CONSOLE_THEMES } from './themes';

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
  private activeAudioElUrl = '';
  private customAudioEl: HTMLAudioElement | null = null;
  private fadeRafId: number | null = null;
  private retryGestureBound = false;
  private globalUnlockBound = false;

  private padOscillators: OscillatorNode[] = [];
  private loopTimer: number | null = null;
  private inGameSuspended = false;
  private bootPlayed = false;
  private musicScene: 'welcome' | 'dashboard' = 'welcome';
  private playbackListeners = new Set<(playing: boolean) => void>();

  constructor() {
    this.bindGlobalGestureUnlock();
  }

  private bindGlobalGestureUnlock() {
    if (this.globalUnlockBound || typeof window === 'undefined') return;
    this.globalUnlockBound = true;
    const onFirstGesture = () => {
      window.removeEventListener('pointerdown', onFirstGesture, true);
      window.removeEventListener('keydown', onFirstGesture, true);
      window.removeEventListener('click', onFirstGesture, true);
      this.unlockAndStart();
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

  public isMusicPlaying(): boolean {
    if (!this.enabled || !this.musicEnabled || this.musicManuallyPaused || this.inGameSuspended) {
      return false;
    }
    if (this.getActiveCustomAudioUrl()) {
      return Boolean(this.customAudioEl && !this.customAudioEl.paused);
    }
    return this.padOscillators.length > 0;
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
    if (!this.enabled || !this.musicEnabled || this.musicManuallyPaused || this.inGameSuspended) {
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
    if (!this.enabled || !this.musicEnabled || this.musicManuallyPaused || this.inGameSuspended) {
      return 0;
    }
    return Math.max(0, Math.min(1, this.masterVolume * this.musicVolume * 0.92));
  }

  private cancelFade() {
    if (this.fadeRafId !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(this.fadeRafId);
      this.fadeRafId = null;
    }
  }

  private fadeAudioElement(
    el: HTMLAudioElement,
    toVolume: number,
    durationMs: number,
    onDone?: () => void,
  ) {
    if (typeof window === 'undefined') {
      el.volume = Math.max(0, Math.min(1, toVolume));
      onDone?.();
      return;
    }
    this.cancelFade();
    const fromVolume = el.volume;
    const target = Math.max(0, Math.min(1, toVolume));
    if (durationMs <= 16 || Math.abs(target - fromVolume) < 0.005) {
      el.volume = target;
      onDone?.();
      return;
    }

    const startTime = performance.now();
    const tick = (now: number) => {
      if (this.customAudioEl !== el && toVolume > 0) {
        return;
      }
      const progress = Math.min(1, (now - startTime) / durationMs);
      const eased = 1 - Math.pow(1 - progress, 2);
      el.volume = Math.max(0, Math.min(1, fromVolume + (target - fromVolume) * eased));
      if (progress < 1) {
        this.fadeRafId = window.requestAnimationFrame(tick);
      } else {
        this.fadeRafId = null;
        onDone?.();
      }
    };
    this.fadeRafId = window.requestAnimationFrame(tick);
  }

  private bindAutoplayGestureRetry() {
    if (this.retryGestureBound || typeof window === 'undefined') return;
    this.retryGestureBound = true;
    const retry = () => {
      window.removeEventListener('pointerdown', retry, true);
      window.removeEventListener('keydown', retry, true);
      this.retryGestureBound = false;
      this.unlockAndStart();
    };
    window.addEventListener('pointerdown', retry, { capture: true, once: true });
    window.addEventListener('keydown', retry, { capture: true, once: true });
  }

  private stopAndDisposeCustomElement(fadeOutMs = 350) {
    const oldEl = this.customAudioEl;
    this.customAudioEl = null;
    this.activeAudioElUrl = '';
    this.cancelFade();
    if (!oldEl) return;

    if (fadeOutMs <= 0 || oldEl.paused || oldEl.volume <= 0.01 || typeof window === 'undefined') {
      oldEl.pause();
      oldEl.src = '';
      return;
    }

    const startVol = oldEl.volume;
    const startedAt = performance.now();
    const stepOut = (now: number) => {
      const p = Math.min(1, (now - startedAt) / fadeOutMs);
      oldEl.volume = Math.max(0, startVol * (1 - p));
      if (p < 1) {
        window.requestAnimationFrame(stepOut);
      } else {
        oldEl.pause();
        oldEl.src = '';
      }
    };
    window.requestAnimationFrame(stepOut);
  }

  private getActiveCustomAudioUrl(): string {
    return this.musicScene === 'welcome'
      ? this.welcomeCustomAudioUrl
      : this.customAudioUrl;
  }

  private shouldPlayMusic(): boolean {
    return (
      this.enabled &&
      this.musicEnabled &&
      !this.musicManuallyPaused &&
      !this.inGameSuspended
    );
  }

  private startCustomAudioElement(url: string) {
    if (typeof window === 'undefined') return;
    const audio = new Audio(url);
    audio.loop = true;
    audio.preload = 'auto';
    audio.volume = 0;

    this.customAudioEl = audio;
    this.activeAudioElUrl = url;

    if (this.shouldPlayMusic()) {
      const targetVol = this.getTargetCustomVolume();
      audio
        .play()
        .then(() => {
          if (this.customAudioEl === audio && this.shouldPlayMusic()) {
            this.fadeAudioElement(audio, targetVol, 550);
          }
          this.notifyPlaybackListeners();
        })
        .catch(() => {
          this.bindAutoplayGestureRetry();
          this.notifyPlaybackListeners();
        });
    } else {
      this.notifyPlaybackListeners();
    }
  }

  private syncActiveMusicTrack(forceRestart = false) {
    const desiredUrl = this.getActiveCustomAudioUrl();
    const shouldPlay = this.shouldPlayMusic();

    if (desiredUrl) {
      this.stopAmbientLoop();

      if (forceRestart || desiredUrl !== this.activeAudioElUrl || !this.customAudioEl) {
        this.stopAndDisposeCustomElement(260);
        this.startCustomAudioElement(desiredUrl);
        return;
      }

      if (this.customAudioEl) {
        if (shouldPlay) {
          const targetVol = this.getTargetCustomVolume();
          if (this.customAudioEl.paused) {
            this.customAudioEl.volume = 0;
            this.customAudioEl
              .play()
              .then(() => {
                if (this.customAudioEl && this.shouldPlayMusic()) {
                  this.fadeAudioElement(this.customAudioEl, targetVol, 450);
                }
                this.notifyPlaybackListeners();
              })
              .catch(() => {
                this.bindAutoplayGestureRetry();
                this.notifyPlaybackListeners();
              });
          } else {
            this.fadeAudioElement(this.customAudioEl, targetVol, 220);
            this.notifyPlaybackListeners();
          }
        } else if (!this.customAudioEl.paused) {
          this.fadeAudioElement(this.customAudioEl, 0, 220, () => {
            if (!this.shouldPlayMusic()) {
              this.customAudioEl?.pause();
              this.notifyPlaybackListeners();
            }
          });
        } else {
          this.notifyPlaybackListeners();
        }
      }
      return;
    }

    if (this.customAudioEl || this.activeAudioElUrl) {
      this.stopAndDisposeCustomElement(280);
    }

    if (shouldPlay) {
      this.ensureContext();
      if (forceRestart) {
        this.stopAmbientLoop();
      }
      this.startAmbientLoop();
    } else {
      this.stopAmbientLoop();
    }
    this.notifyPlaybackListeners();
  }

  public unlockAndStart() {
    const ctx = this.ensureContext();
    if (!this.bootPlayed) {
      this.bootPlayed = true;
      if (ctx) {
        this.playWelcomeStartupChime();
      }
    }
    this.syncActiveMusicTrack();
  }

  public setEnabled(enabled: boolean) {
    this.enabled = enabled;
    this.syncChannelGains();
    this.syncActiveMusicTrack();
  }

  public setSfxEnabled(enabled: boolean) {
    this.sfxEnabled = enabled;
    this.syncChannelGains();
  }

  public setMusicEnabled(enabled: boolean) {
    this.musicEnabled = enabled;
    if (enabled) {
      this.musicManuallyPaused = false;
    }
    this.syncChannelGains();
    this.syncActiveMusicTrack();
  }

  public toggleMusicPlayback(): boolean {
    if (!this.enabled || !this.musicEnabled) {
      this.musicEnabled = true;
      this.musicManuallyPaused = false;
    } else {
      this.musicManuallyPaused = !this.musicManuallyPaused;
    }
    this.syncChannelGains();
    this.syncActiveMusicTrack();
    return !this.musicManuallyPaused;
  }

  public setMusicPaused(paused: boolean) {
    this.musicManuallyPaused = paused;
    this.syncChannelGains();
    this.syncActiveMusicTrack();
  }

  public setMasterVolume(vol: number) {
    this.masterVolume = Math.max(0, Math.min(1, vol));
    this.syncChannelGains();
    if (this.customAudioEl && this.shouldPlayMusic()) {
      this.fadeAudioElement(this.customAudioEl, this.getTargetCustomVolume(), 120);
    }
  }

  public setSfxVolume(vol: number) {
    this.sfxVolume = Math.max(0, Math.min(1, vol));
    this.syncChannelGains();
  }

  public setMusicVolume(vol: number) {
    this.musicVolume = Math.max(0, Math.min(1, vol));
    this.syncChannelGains();
    if (this.customAudioEl && this.shouldPlayMusic()) {
      this.fadeAudioElement(this.customAudioEl, this.getTargetCustomVolume(), 120);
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
      this.stopAmbientLoop();
      this.startAmbientLoop();
    }
  }

  public setMusicScene(scene: 'welcome' | 'dashboard') {
    if (this.musicScene === scene) return;
    this.musicScene = scene;
    this.syncActiveMusicTrack(true);
  }

  public setCustomAudio(url: string, forcePlay = false) {
    const changed = this.customAudioUrl !== url;
    this.customAudioUrl = url;
    if (forcePlay) {
      this.musicScene = 'dashboard';
      this.musicManuallyPaused = false;
    }
    if (this.musicScene === 'dashboard' && (changed || forcePlay)) {
      this.syncActiveMusicTrack(true);
    }
  }

  public setWelcomeCustomAudio(url: string, forcePlay = false) {
    const changed = this.welcomeCustomAudioUrl !== url;
    this.welcomeCustomAudioUrl = url;
    if (forcePlay) {
      this.musicScene = 'welcome';
      this.musicManuallyPaused = false;
    }
    if (this.musicScene === 'welcome' && (changed || forcePlay)) {
      this.syncActiveMusicTrack(true);
    }
  }

  public suspendForGame() {
    this.inGameSuspended = true;
    const ctx = this.ctx;
    if (ctx && this.masterGain) {
      const now = ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(0, now, 0.25);
    }
    if (this.customAudioEl && !this.customAudioEl.paused) {
      this.fadeAudioElement(this.customAudioEl, 0, 380, () => {
        if (this.inGameSuspended) this.customAudioEl?.pause();
      });
    }
    this.notifyPlaybackListeners();
    window.setTimeout(() => {
      if (this.inGameSuspended && this.ctx?.state === 'running') {
        this.ctx.suspend().catch(() => undefined);
      }
    }, 650);
  }

  public resumeFromGame() {
    this.inGameSuspended = false;
    const ctx = this.ensureContext();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => undefined);
    }
    this.syncChannelGains();
    this.syncActiveMusicTrack();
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

  private startAmbientLoop() {
    if (!this.shouldPlayMusic() || this.getActiveCustomAudioUrl()) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.musicGain) return;

    if (this.padOscillators.length > 0) return;

    const theme = CONSOLE_THEMES[this.themeId] || CONSOLE_THEMES['aether-white-gold'];
    const welcomeChord = [174.61, 261.63, 329.63, 392.0];
    const baseChord = this.musicScene === 'welcome' ? welcomeChord : theme.ambientChord;
    const now = ctx.currentTime;

    baseChord.slice(0, 3).forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      osc.detune.setValueAtTime((i - 1) * 4, now);

      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(this.musicScene === 'welcome' ? 0.09 : 0.085, now + 2.0);

      osc.connect(g);
      g.connect(this.musicGain!);
      osc.start(now);
      this.padOscillators.push(osc);
    });

    let step = 0;
    const triggerDroplet = () => {
      if (
        !this.shouldPlayMusic() ||
        !this.ctx ||
        !this.musicGain ||
        this.getActiveCustomAudioUrl()
      ) {
        return;
      }
      const chord =
        this.musicScene === 'welcome'
          ? welcomeChord
          : CONSOLE_THEMES[this.themeId]?.ambientChord || theme.ambientChord;
      const freq = chord[step % chord.length] * (this.musicScene === 'welcome' ? 2 : 1.5);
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
      g.connect(this.musicGain);
      osc.start(t);
      osc.stop(t + 2.9);
    };

    triggerDroplet();
    this.loopTimer = window.setInterval(triggerDroplet, 3600);
  }

  private stopAmbientLoop() {
    if (this.loopTimer !== null) {
      window.clearInterval(this.loopTimer);
      this.loopTimer = null;
    }
    this.padOscillators.forEach((osc) => {
      try {
        osc.stop();
        osc.disconnect();
      } catch {
      }
    });
    this.padOscillators = [];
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
