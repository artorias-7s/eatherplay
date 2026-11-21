import { ThemeId } from '../types/launcher';
import { CONSOLE_THEMES } from './themes';

// Soothing PlayStation 4 & PlayStation 5 Procedural Web Audio Engine
// Engineered for ear comfort: warm stereo reverb, sine/triangle pads, < 2.2kHz low-pass cutoff,
// gentle envelopes, and 40% default master volume.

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
  private customSourceNode: MediaElementAudioSourceNode | null = null;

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

      // Ear-comfort low-pass filter (< 2.2kHz) eliminating harsh highs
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

  private getActiveCustomAudioUrl(): string {
    return this.musicScene === 'welcome'
      ? this.welcomeCustomAudioUrl
      : this.customAudioUrl;
  }

  private syncActiveMusicTrack(restartProceduralIfUnchanged = false) {
    const desiredUrl = this.getActiveCustomAudioUrl();

    if (desiredUrl !== this.activeAudioElUrl) {
      if (this.customAudioEl) {
        this.customAudioEl.pause();
        this.customAudioEl = null;
        this.customSourceNode = null;
      }
      this.activeAudioElUrl = desiredUrl;

      if (desiredUrl) {
        this.stopAmbientLoop();
        const ctx = this.ensureContext();
        if (ctx && this.musicGain) {
          const audio = new Audio(desiredUrl);
          audio.loop = true;
          audio.crossOrigin = 'anonymous';
          try {
            const src = ctx.createMediaElementSource(audio);
            src.connect(this.musicGain);
            this.customSourceNode = src;
          } catch {
            audio.volume = this.masterVolume;
          }
          this.customAudioEl = audio;
          if (this.enabled && !this.inGameSuspended) {
            audio.play().catch(() => undefined);
          }
        }
        return;
      }
    }

    if (desiredUrl) {
      if (this.customAudioEl && this.enabled && !this.inGameSuspended && this.customAudioEl.paused) {
        this.customAudioEl.play().catch(() => undefined);
      }
      return;
    }

    if (this.enabled && !this.inGameSuspended && this.ctx) {
      if (restartProceduralIfUnchanged) {
        this.stopAmbientLoop();
      }
      this.startAmbientLoop();
    }
  }

  public unlockAndStart() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (!this.bootPlayed) {
      this.bootPlayed = true;
      this.playWelcomeStartupChime();
    }
    this.syncActiveMusicTrack();
  }

  public setEnabled(enabled: boolean) {
    this.enabled = enabled;
    this.syncMasterGain();
    if (!enabled) {
      this.stopAmbientLoop();
      this.customAudioEl?.pause();
    } else if (!this.inGameSuspended && this.ctx) {
      this.syncActiveMusicTrack();
    }
  }

  public setMasterVolume(vol: number) {
    this.masterVolume = Math.max(0, Math.min(1, vol));
    this.syncMasterGain();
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

  public setCustomAudio(url: string) {
    if (this.customAudioUrl === url) return;
    this.customAudioUrl = url;
    if (this.musicScene === 'dashboard') {
      this.syncActiveMusicTrack(true);
    }
  }

  public setWelcomeCustomAudio(url: string) {
    if (this.welcomeCustomAudioUrl === url) return;
    this.welcomeCustomAudioUrl = url;
    if (this.musicScene === 'welcome') {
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
    if (this.customAudioEl) {
      this.customAudioEl.pause();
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
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => undefined);
    }
    this.syncMasterGain();
    if (this.enabled && this.customAudioEl) {
      this.customAudioEl.play().catch(() => undefined);
    }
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
      if (!this.enabled || this.inGameSuspended || !this.ctx || !this.musicGain) return;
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
