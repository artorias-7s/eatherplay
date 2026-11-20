import { MusicTrackPreset } from '../types/launcher';

export type MusicScene = 'none' | 'splash' | 'profile' | 'menu';

export const MUSIC_PRESET_LABELS: Record<
  Exclude<MusicTrackPreset, 'custom'>,
  { title: string; subtitle: string }
> = {
  ambient: {
    title: 'PS5 Horizon Pad',
    subtitle: 'Serene evolving harmonics and crystalline chimes',
  },
  synthwave: {
    title: 'Midnight Arpeggio',
    subtitle: 'Warm analog bass pulse with glassy synth notes',
  },
  lofi: {
    title: 'Chill Rhodes',
    subtitle: 'Soft seventh chords with relaxed melodic intervals',
  },
  orchestral: {
    title: 'Astral Drone',
    subtitle: 'Deep cinematic fifths and atmospheric shimmer',
  },
};

class LauncherAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private filterNode: BiquadFilterNode | null = null;
  private customAudioEl: HTMLAudioElement | null = null;
  private customAudioUrl: string | null = null;

  private enabled = true;
  private currentScene: MusicScene = 'none';
  private musicPreset: MusicTrackPreset = 'ambient';
  private loopTimer: number | null = null;
  private stepIndex = 0;
  private unlockBound = false;

  private ensureGraph(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return null;

      this.ctx = new AudioCtx();
      this.filterNode = this.ctx.createBiquadFilter();
      this.filterNode.type = 'lowpass';
      this.filterNode.frequency.value = 1350;
      this.filterNode.Q.value = 0.6;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.enabled ? 0.62 : 0;

      this.filterNode.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
    }

    if (!this.unlockBound) {
      this.unlockBound = true;
      const unlock = () => {
        if (!this.ctx) return;
        if (this.ctx.state === 'suspended') {
          void this.ctx.resume().then(() => {
            if (this.currentScene !== 'none' && this.loopTimer === null) {
              this.startSceneAudio(this.currentScene);
            }
          });
        }
        if (this.musicPreset === 'custom' && this.customAudioEl && this.enabled) {
          void this.customAudioEl.play().catch(() => undefined);
        }
      };
      window.addEventListener('pointerdown', unlock, { passive: true });
      window.addEventListener('keydown', unlock, { passive: true });
      window.addEventListener('focusin', unlock, { passive: true });
    }

    return this.ctx;
  }

  public unlockAndResume(): void {
    const ctx = this.ensureGraph();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().then(() => {
        if (this.currentScene !== 'none' && this.loopTimer === null) {
          this.startSceneAudio(this.currentScene);
        }
      });
    } else if (this.currentScene !== 'none' && this.loopTimer === null) {
      this.startSceneAudio(this.currentScene);
    }
    if (
      this.musicPreset === 'custom' &&
      this.customAudioEl &&
      this.enabled &&
      this.currentScene === 'menu'
    ) {
      void this.customAudioEl.play().catch(() => undefined);
    }
  }

  public setEnabled(value: boolean) {
    this.enabled = value;
    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(value ? 0.62 : 0, now, 0.08);
    }
    if (this.customAudioEl) {
      this.customAudioEl.muted = !value;
      if (value && this.musicPreset === 'custom' && this.currentScene === 'menu') {
        void this.customAudioEl.play().catch(() => undefined);
      }
    }
  }

  public setMusicPreset(preset: MusicTrackPreset, customUrl?: string | null) {
    this.musicPreset = preset;

    if (preset === 'custom' && customUrl) {
      if (this.customAudioUrl !== customUrl) {
        if (this.customAudioEl) {
          this.customAudioEl.pause();
          this.customAudioEl.src = '';
        }
        this.customAudioUrl = customUrl;
        const audio = new Audio(customUrl);
        audio.loop = true;
        audio.volume = 0.45;
        audio.muted = !this.enabled;
        this.customAudioEl = audio;
      }
      if (this.currentScene === 'menu') {
        this.stopMusicLoop();
        if (this.enabled) {
          void this.customAudioEl?.play().catch(() => undefined);
        }
      }
      return;
    }

    if (this.customAudioEl) {
      this.customAudioEl.pause();
    }

    this.stopMusicLoop();
    this.stepIndex = 0;
    if (this.currentScene !== 'none') {
      const ctx = this.ensureGraph();
      if (ctx && ctx.state === 'running') {
        this.startSceneAudio(this.currentScene);
      }
    }
  }

  public setMusicScene(scene: MusicScene) {
    if (this.currentScene === scene) return;
    this.currentScene = scene;
    this.stopMusicLoop();
    this.stepIndex = 0;

    if (scene !== 'menu' && this.customAudioEl) {
      this.customAudioEl.pause();
    }

    if (scene === 'none') return;

    if (this.musicPreset === 'custom' && this.customAudioEl && scene === 'menu') {
      if (this.enabled) {
        void this.customAudioEl.play().catch(() => undefined);
      }
      return;
    }

    const ctx = this.ensureGraph();
    if (!ctx) return;

    if (ctx.state === 'running') {
      this.startSceneAudio(scene);
    } else {
      void ctx
        .resume()
        .then(() => {
          if (this.currentScene === scene && this.loopTimer === null) {
            this.startSceneAudio(scene);
          }
        })
        .catch(() => undefined);
    }
  }

  private stopMusicLoop() {
    if (this.loopTimer !== null) {
      window.clearInterval(this.loopTimer);
      this.loopTimer = null;
    }
  }

  private triggerPadNote(
    freq: number,
    duration: number,
    peakGain: number,
    type: OscillatorType = 'sine',
    delay = 0,
  ) {
    if (!this.ctx || !this.filterNode || !this.enabled) return;
    const start = this.ctx.currentTime + delay;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);

    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(peakGain, start + Math.min(0.28, duration * 0.22));
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);

    osc.connect(gain);
    gain.connect(this.filterNode);
    osc.start(start);
    osc.stop(start + duration + 0.05);
  }

  private startSceneAudio(scene: MusicScene) {
    this.stopMusicLoop();
    if (!this.ctx || this.ctx.state !== 'running') return;

    if (this.musicPreset === 'custom' && this.customAudioEl && scene === 'menu') {
      if (this.enabled) {
        void this.customAudioEl.play().catch(() => undefined);
      }
      return;
    }

    if (scene === 'splash') {
      // Short serene console boot fanfare
      const bootNotes = [130.81, 196.0, 293.66, 329.63, 493.88];
      bootNotes.forEach((f, idx) => {
        this.triggerPadNote(
          f,
          2.4 - idx * 0.15,
          idx < 2 ? 0.08 : 0.05,
          idx % 2 === 0 ? 'sine' : 'triangle',
          idx * 0.14,
        );
      });
      return;
    }

    if (scene === 'profile') {
      // Dedicated Profile Creation & Selection Music:
      // Warm melodic Major-9th Rhodes progression with gentle harp arpeggios
      const progression = [
        [174.61, 220.0, 261.63, 329.63, 392.0], // Fmaj9
        [164.81, 196.0, 246.94, 293.66, 392.0], // Em7(11)
        [146.83, 174.61, 220.0, 261.63, 329.63], // Dm9
        [130.81, 164.81, 196.0, 246.94, 293.66], // Cmaj9
      ];
      const playProfileBar = () => {
        const chord = progression[this.stepIndex % progression.length];
        // Bass root + warm fifth pad
        this.triggerPadNote(chord[0] * 0.5, 2.3, 0.075, 'sine', 0);
        this.triggerPadNote(chord[1], 2.1, 0.04, 'triangle', 0.06);
        this.triggerPadNote(chord[2], 2.1, 0.036, 'sine', 0.12);
        // Gentle rising profile melody notes
        [chord[2], chord[3], chord[4], chord[3] * 1.5].forEach((note, i) => {
          this.triggerPadNote(note, 0.85, 0.032, 'triangle', 0.35 + i * 0.42);
        });
        this.stepIndex++;
      };
      playProfileBar();
      this.loopTimer = window.setInterval(playProfileBar, 2200);
      return;
    }

    // Menu scene music based on active preset
    if (this.musicPreset === 'synthwave') {
      const roots = [110.0, 87.31, 98.0, 82.41];
      const arpOffsets = [1, 1.5, 2, 2.5, 2, 1.5];
      const playStep = () => {
        const root = roots[Math.floor(this.stepIndex / 2) % roots.length];
        this.triggerPadNote(root, 1.6, 0.065, 'triangle', 0);
        arpOffsets.forEach((mult, idx) => {
          this.triggerPadNote(root * mult * 1.5, 0.48, 0.028, 'sine', idx * 0.24);
        });
        this.stepIndex++;
      };
      playStep();
      this.loopTimer = window.setInterval(playStep, 1600);
      return;
    }

    if (this.musicPreset === 'lofi') {
      const jazzChords = [
        [146.83, 220.0, 261.63, 329.63],
        [196.0, 246.94, 293.66, 349.23],
        [130.81, 196.0, 246.94, 329.63],
        [110.0, 164.81, 196.0, 261.63],
      ];
      const playStep = () => {
        const chord = jazzChords[this.stepIndex % jazzChords.length];
        chord.forEach((freq, i) => {
          this.triggerPadNote(freq, 2.5, i === 0 ? 0.06 : 0.032, 'triangle', i * 0.06);
        });
        this.triggerPadNote(chord[3] * 1.5, 1.2, 0.022, 'sine', 1.1);
        this.stepIndex++;
      };
      playStep();
      this.loopTimer = window.setInterval(playStep, 2400);
      return;
    }

    if (this.musicPreset === 'orchestral') {
      const drones = [
        [65.41, 130.81, 196.0, 293.66],
        [73.42, 146.83, 220.0, 329.63],
        [82.41, 164.81, 246.94, 369.99],
        [65.41, 130.81, 196.0, 261.63],
      ];
      const playStep = () => {
        const chord = drones[this.stepIndex % drones.length];
        chord.forEach((freq, i) => {
          this.triggerPadNote(freq, 4.4, i < 2 ? 0.065 : 0.03, 'sine', i * 0.14);
        });
        this.stepIndex++;
      };
      playStep();
      this.loopTimer = window.setInterval(playStep, 4000);
      return;
    }

    // Default: 'ambient' (PS5 Horizon Pad)
    const pads = [
      [110.0, 164.81, 246.94, 329.63],
      [87.31, 174.61, 220.0, 261.63],
      [130.81, 196.0, 246.94, 329.63],
      [98.0, 146.83, 220.0, 293.66],
    ];
    const playStep = () => {
      const chord = pads[this.stepIndex % pads.length];
      chord.forEach((freq, i) => {
        this.triggerPadNote(
          freq,
          3.9,
          i === 0 ? 0.07 : 0.034,
          i === 1 ? 'triangle' : 'sine',
          i * 0.08,
        );
      });
      if (this.stepIndex % 2 === 0) {
        this.triggerPadNote(chord[3] * 2, 1.8, 0.02, 'sine', 1.5);
      }
      this.stepIndex++;
    };
    playStep();
    this.loopTimer = window.setInterval(playStep, 3600);
  }

  private getSfxContext(): AudioContext | null {
    if (!this.enabled) return null;
    const ctx = this.ensureGraph();
    if (!ctx) return null;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }
    return ctx;
  }

  public playNavigate() {
    const ctx = this.getSfxContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(480, now + 0.055);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.05, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.08);
  }

  public playCategorySwitch() {
    const ctx = this.getSfxContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(660, now + 0.045);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.045, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.07);
  }

  public playLaunch() {
    const ctx = this.getSfxContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const frequencies = [261.63, 329.63, 392.0, 523.25];
    frequencies.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      const start = now + idx * 0.035;
      osc.frequency.setValueAtTime(freq, start);

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.04, start + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.55);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.58);
    });
  }

  public playModalToggle(open: boolean) {
    const ctx = this.getSfxContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(open ? 380 : 480, now);
    osc.frequency.exponentialRampToValueAtTime(open ? 520 : 320, now + 0.08);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.04, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.095);
  }
}

export const launcherAudio = new LauncherAudioEngine();
