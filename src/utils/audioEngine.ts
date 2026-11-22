import { ThemeId } from '../types/launcher';
import { CONSOLE_THEMES } from './themes';

// Soothing PlayStation 4 & PlayStation 5 Audio Engine
// Supports crystal-clear looping custom .mp3/.wav/.ogg music with smooth fade-in/fade-out
// alongside procedural < 2.2kHz stereo reverb ambient pads & console UI chimes.

class ConsoleAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private lowpass: BiquadFilterNode | null = null;
  private reverbNode: ConvolverNode | null = null;

  private enabled = true;
  private masterVolume = 0.4;
  private themeId: ThemeId = 'ps5-white-gold';
  private customAudioUrl = '';
  private welcomeCustomAudioUrl = '';
  private activeAudioElUrl = '';
  private customAudioEl: HTMLAudioElement | null = null;
  private fadeRafId: number | null = null;
  private retryGestureBound = false;

  private padOscillators: OscillatorNode[] = [];
  private loopTimer: number | null = null;
  private inGameSuspended = false;
  private bootPlayed = false;
  private musicScene: 'welcome' | 'dashboard' = 'welcome';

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

      // Ear-comfort low-pass filter (< 2.2kHz) for procedural synths & soft UI chimes
      const lpf = ctx.createBiquadFilter();
      lpf.type = 'lowpass';
      lpf.frequency.value = 1950;
      lpf.Q.value = 0.55;

      // Spacious stereo reverb impulse response
      const reverb = ctx.createConvolver();
      reverb.buffer = this.buildStereoHallImpulse(ctx, 2.8, 2.6);

      const reverbWet = ctx.createGain();
      reverbWet.gain.value = 0.38;

      const musicGain = ctx.createGain();
      musicGain.gain.value = 0.32;

      const sfxGain = ctx.createGain();
      sfxGain.gain.value = 0.55;

      musicGain.connect(lpf);
      sfxGain.connect(lpf);

      lpf.connect(master);
      lpf.connect(reverb);
      reverb.connect(reverbWet);
      reverbWet.connect(master);

      master.connect(ctx.destination);

      this.masterGain = master;
      this.musicGain = musicGain;
      this.sfxGain = sfxGain;
      this.lowpass = lpf;
      this.reverbNode = reverb;
    }

    if (this.ctx.state === 'suspended' && !this.inGameSuspended) {
      this.ctx.resume().catch(() => undefined);
    }

    return this.ctx;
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
        data[i] = (Math.random() * 2 - 1) * env * 0.45;
      }
    }
    return impulse;
  }

  private getTargetCustomVolume(): number {
    if (!this.enabled || this.inGameSuspended) return 0;
    return Math.max(0, Math.min(1, this.masterVolume * 0.72));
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

  private startCustomAudioElement(url: string) {
    if (typeof window === 'undefined') return;
    const audio = new Audio(url);
    audio.loop = true;
    audio.preload = 'auto';
    audio.volume = 0;

    this.customAudioEl = audio;
    this.activeAudioElUrl = url;

    if (this.enabled && !this.inGameSuspended) {
      const targetVol = this.getTargetCustomVolume();
      audio
        .play()
        .then(() => {
          if (this.customAudioEl === audio && this.enabled && !this.inGameSuspended) {
            this.fadeAudioElement(audio, targetVol, 700);
          }
        })
        .catch(() => {
          // If Chromium blocks autoplay prior to user interaction, retry on first gesture
          this.bindAutoplayGestureRetry();
        });
    }
  }

  private syncActiveMusicTrack(forceRestart = false) {
    const desiredUrl = this.getActiveCustomAudioUrl();

    if (desiredUrl) {
      // Custom .mp3/.wav/.ogg track active — ensure procedural synth loop is halted immediately
      this.stopAmbientLoop();

      if (forceRestart || desiredUrl !== this.activeAudioElUrl || !this.customAudioEl) {
        this.stopAndDisposeCustomElement(260);
        this.startCustomAudioElement(desiredUrl);
        return;
      }

      if (this.customAudioEl) {
        if (this.enabled && !this.inGameSuspended) {
          const targetVol = this.getTargetCustomVolume();
          if (this.customAudioEl.paused) {
            this.customAudioEl.volume = 0;
            this.customAudioEl
              .play()
              .then(() => {
                if (this.customAudioEl && this.enabled && !this.inGameSuspended) {
                  this.fadeAudioElement(this.customAudioEl, targetVol, 550);
                }
              })
              .catch(() => {
                this.bindAutoplayGestureRetry();
              });
          } else {
            this.fadeAudioElement(this.customAudioEl, targetVol, 280);
          }
        } else if (!this.customAudioEl.paused) {
          this.fadeAudioElement(this.customAudioEl, 0, 260, () => {
            if (!this.enabled || this.inGameSuspended) {
              this.customAudioEl?.pause();
            }
          });
        }
      }
      return;
    }

    // Reverting to built-in PS4/PS5 procedural synth pads
    if (this.customAudioEl || this.activeAudioElUrl) {
      this.stopAndDisposeCustomElement(320);
    }

    if (this.enabled && !this.inGameSuspended) {
      this.ensureContext();
      if (forceRestart) {
        this.stopAmbientLoop();
      }
      this.startAmbientLoop();
    }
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
    this.syncMasterGain();
    if (!enabled) {
      this.stopAmbientLoop();
      if (this.customAudioEl && !this.customAudioEl.paused) {
        this.fadeAudioElement(this.customAudioEl, 0, 240, () => {
          if (!this.enabled) this.customAudioEl?.pause();
        });
      }
    } else if (!this.inGameSuspended) {
      this.syncActiveMusicTrack();
    }
  }

  public setMasterVolume(vol: number) {
    this.masterVolume = Math.max(0, Math.min(1, vol));
    this.syncMasterGain();
    if (this.customAudioEl && this.enabled && !this.inGameSuspended) {
      this.fadeAudioElement(this.customAudioEl, this.getTargetCustomVolume(), 140);
    }
  }

  public setTheme(themeId: ThemeId) {
    if (this.themeId === themeId) return;
    this.themeId = themeId;
    if (
      this.enabled &&
      !this.inGameSuspended &&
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
    this.syncMasterGain();
    this.syncActiveMusicTrack();
  }

  private syncMasterGain() {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const target = this.enabled && !this.inGameSuspended ? this.masterVolume : 0;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setTargetAtTime(target, now, 0.16);
  }

  public playWelcomeStartupChime() {
    if (!this.enabled || this.inGameSuspended) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;

    const now = ctx.currentTime;
    // Warm PS5-inspired ascending suspended-9th welcome chord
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
    if (!this.enabled || this.inGameSuspended || this.getActiveCustomAudioUrl()) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.musicGain) return;

    if (this.padOscillators.length > 0) return;

    const theme = CONSOLE_THEMES[this.themeId] || CONSOLE_THEMES['ps5-white-gold'];
    const welcomeChord = [174.61, 261.63, 329.63, 392.0]; // Ethereal Fmaj9 login pads
    const baseChord = this.musicScene === 'welcome' ? welcomeChord : theme.ambientChord;
    const now = ctx.currentTime;

    // Gentle continuous sine harmonic drone pad
    baseChord.slice(0, 3).forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      osc.detune.setValueAtTime((i - 1) * 4, now);

      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(this.musicScene === 'welcome' ? 0.08 : 0.075, now + 2.2);

      osc.connect(g);
      g.connect(this.musicGain!);
      osc.start(now);
      this.padOscillators.push(osc);
    });

    // Subtle slow melodic Rhodes-style shimmer droplets every 3.6s
    let step = 0;
    const triggerDroplet = () => {
      if (
        !this.enabled ||
        this.inGameSuspended ||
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
      g.gain.linearRampToValueAtTime(0.05, t + 0.18);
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
        // Ignore already stopped
      }
    });
    this.padOscillators = [];
  }

  public playNavigate() {
    if (!this.enabled || this.inGameSuspended) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(420, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.055);

    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.08, now + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);

    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  public playSelect() {
    if (!this.enabled || this.inGameSuspended) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    [523.25, 659.25].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + i * 0.05);
      g.gain.setValueAtTime(0.0001, now + i * 0.05);
      g.gain.linearRampToValueAtTime(0.09, now + i * 0.05 + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.05 + 0.24);
      osc.connect(g);
      g.connect(this.sfxGain!);
      osc.start(now + i * 0.05);
      osc.stop(now + i * 0.05 + 0.25);
    });
  }

  public playBack() {
    if (!this.enabled || this.inGameSuspended) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(440, now);
    osc.frequency.exponentialRampToValueAtTime(290, now + 0.12);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.08, now + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.15);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.16);
  }

  public playNotification() {
    if (!this.enabled || this.inGameSuspended) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    [587.33, 880.0].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.09);
      g.gain.setValueAtTime(0.0001, now + idx * 0.09);
      g.gain.linearRampToValueAtTime(0.085, now + idx * 0.09 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.09 + 0.45);
      osc.connect(g);
      g.connect(this.sfxGain!);
      osc.start(now + idx * 0.09);
      osc.stop(now + idx * 0.09 + 0.48);
    });
  }

  public playLaunch() {
    if (!this.enabled || this.inGameSuspended) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    [261.63, 392.0, 523.25].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.06);
      g.gain.setValueAtTime(0.0001, now + idx * 0.06);
      g.gain.linearRampToValueAtTime(0.1, now + idx * 0.06 + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.06 + 0.65);
      osc.connect(g);
      g.connect(this.sfxGain!);
      osc.start(now + idx * 0.06);
      osc.stop(now + idx * 0.06 + 0.7);
    });
  }
}

export const audioEngine = new ConsoleAudioEngine();
