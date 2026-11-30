import assert from 'node:assert/strict';

interface MockAudioRecord {
  id: number;
  url: string;
  src: string;
  volume: number;
  paused: boolean;
  loop: boolean;
  preload: string;
  currentTime: number;
  playCount: number;
  pauseCount: number;
  play: () => Promise<void>;
  pause: () => void;
}

const createdAudios: MockAudioRecord[] = [];
let nextAudioId = 1;
let playRejectMode = false;

class MockAudio implements MockAudioRecord {
  id = nextAudioId++;
  url: string;
  src: string;
  volume = 1;
  paused = true;
  loop = false;
  preload = '';
  currentTime = 0;
  playCount = 0;
  pauseCount = 0;
  private evListeners = new Map<string, Set<() => void>>();

  constructor(url = '') {
    this.url = url;
    this.src = url;
    createdAudios.push(this);
  }

  addEventListener(type: string, cb: () => void): void {
    if (!this.evListeners.has(type)) this.evListeners.set(type, new Set());
    this.evListeners.get(type)?.add(cb);
  }

  removeEventListener(type: string, cb: () => void): void {
    this.evListeners.get(type)?.delete(cb);
  }

  emitEvent(type: string): void {
    this.evListeners.get(type)?.forEach((cb) => cb());
  }

  play(): Promise<void> {
    this.playCount += 1;
    if (playRejectMode) {
      return Promise.reject(new Error('Autoplay blocked'));
    }
    this.paused = false;
    return Promise.resolve();
  }

  pause(): void {
    this.paused = true;
    this.pauseCount += 1;
  }
}

interface MockGainParam {
  value: number;
  cancelScheduledValues: () => void;
  setValueAtTime: (v: number) => void;
  setTargetAtTime: (v: number) => void;
  linearRampToValueAtTime: (v: number) => void;
  exponentialRampToValueAtTime: (v: number) => void;
}

interface MockOscRecord {
  stopped: boolean;
  disconnected: boolean;
  type: OscillatorType;
  frequency: MockGainParam;
  detune: MockGainParam;
  connect: () => void;
  disconnect: () => void;
  start: () => void;
  stop: () => void;
}

const createdOscillators: MockOscRecord[] = [];

function createMockParam(initial = 0): MockGainParam {
  const param: MockGainParam = {
    value: initial,
    cancelScheduledValues: () => undefined,
    setValueAtTime: (v: number) => {
      param.value = v;
    },
    setTargetAtTime: (v: number) => {
      param.value = v;
    },
    linearRampToValueAtTime: (v: number) => {
      param.value = v;
    },
    exponentialRampToValueAtTime: (v: number) => {
      param.value = v;
    },
  };
  return param;
}

class MockAudioContext {
  state: AudioContextState = 'running';
  sampleRate = 48000;
  currentTime = 0;
  destination = {};

  createGain() {
    return {
      gain: createMockParam(1),
      connect: () => undefined,
      disconnect: () => undefined,
    };
  }

  createBiquadFilter() {
    return {
      type: 'lowpass',
      frequency: createMockParam(1000),
      Q: createMockParam(1),
      connect: () => undefined,
      disconnect: () => undefined,
    };
  }

  createConvolver() {
    return {
      buffer: null,
      connect: () => undefined,
      disconnect: () => undefined,
    };
  }

  createBuffer(channels: number, length: number) {
    const channelData = Array.from({ length: channels }, () => new Float32Array(length));
    return {
      getChannelData: (ch: number) => channelData[ch],
    };
  }

  createOscillator() {
    const osc: MockOscRecord = {
      stopped: false,
      disconnected: false,
      type: 'sine',
      frequency: createMockParam(440),
      detune: createMockParam(0),
      connect: () => undefined,
      disconnect: () => {
        osc.disconnected = true;
      },
      start: () => undefined,
      stop: () => {
        osc.stopped = true;
      },
    };
    createdOscillators.push(osc);
    return osc;
  }

  resume() {
    this.state = 'running';
    return Promise.resolve();
  }

  suspend() {
    this.state = 'suspended';
    return Promise.resolve();
  }
}

let rafSeq = 1;
const rafMap = new Map<number, number>();
const listeners = new Map<string, Set<EventListener>>();

const mockWindow = {
  AudioContext: MockAudioContext,
  addEventListener: (type: string, fn: EventListener) => {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type)?.add(fn);
  },
  removeEventListener: (type: string, fn: EventListener) => {
    listeners.get(type)?.delete(fn);
  },
  requestAnimationFrame: (cb: FrameRequestCallback) => {
    const id = rafSeq++;
    const timer = setTimeout(() => {
      rafMap.delete(id);
      cb(performance.now());
    }, 16) as unknown as number;
    rafMap.set(id, timer);
    return id;
  },
  cancelAnimationFrame: (id: number) => {
    const timer = rafMap.get(id);
    if (timer !== undefined) {
      clearTimeout(timer);
      rafMap.delete(id);
    }
  },
  setTimeout: globalThis.setTimeout.bind(globalThis),
  clearTimeout: globalThis.clearTimeout.bind(globalThis),
  setInterval: globalThis.setInterval.bind(globalThis),
  clearInterval: globalThis.clearInterval.bind(globalThis),
};

Object.defineProperty(globalThis, 'window', {
  configurable: true,
  value: mockWindow,
});
Object.defineProperty(globalThis, 'Audio', {
  configurable: true,
  value: MockAudio,
});

async function runTests() {
  const { audioEngine } = await import('../src/utils/audioEngine');

  const countPlayingAudios = () =>
    createdAudios.filter((a) => !a.paused && a.src !== '');

  audioEngine.setStandaloneOverlayMode(false);
  audioEngine.setEnabled(true);
  audioEngine.setMusicEnabled(true);
  audioEngine.setWelcomeCustomAudio('media://audio/welcome.mp3');
  audioEngine.setCustomAudio('media://audio/mainmenu.mp3');
  audioEngine.setMusicScene('welcome');
  audioEngine.unlockAndStart();

  await new Promise((r) => setTimeout(r, 40));
  assert.equal(countPlayingAudios().length, 1);
  assert.equal(countPlayingAudios()[0].url, 'media://audio/welcome.mp3');
  assert.equal(audioEngine.getMusicState().scene, 'welcome');
  assert.equal(audioEngine.getMusicState().activeAudioCount, 1);

  audioEngine.setMusicScene('dashboard');
  await new Promise((r) => setTimeout(r, 60));
  await new Promise((r) => setTimeout(r, 400));

  const playingAfterTransition = countPlayingAudios();
  assert.equal(playingAfterTransition.length, 1);
  assert.equal(playingAfterTransition[0].url, 'media://audio/mainmenu.mp3');
  const welcomeAudio = createdAudios.find((a) => a.url === 'media://audio/welcome.mp3');
  assert.ok(welcomeAudio);
  assert.equal(welcomeAudio.paused, true);
  assert.equal(welcomeAudio.src, '');
  assert.equal(welcomeAudio.volume, 0);
  assert.equal(audioEngine.getMusicState().activeAudioCount, 1);
  assert.equal(audioEngine.getMusicState().fadingOutCount, 0);

  const audioCountBeforeMenuNav = createdAudios.length;
  audioEngine.setMusicScene('dashboard');
  audioEngine.unlockAndStart();
  audioEngine.setWelcomeCustomAudio('media://audio/welcome-v2.mp3');
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(createdAudios.length, audioCountBeforeMenuNav);
  assert.equal(countPlayingAudios().length, 1);
  assert.equal(countPlayingAudios()[0].url, 'media://audio/mainmenu.mp3');

  audioEngine.setMusicScene('welcome');
  await new Promise((r) => setTimeout(r, 450));
  assert.equal(countPlayingAudios().length, 1);
  assert.equal(countPlayingAudios()[0].url, 'media://audio/welcome-v2.mp3');
  const mainMenuAudio = createdAudios.find((a) => a.url === 'media://audio/mainmenu.mp3');
  assert.ok(mainMenuAudio?.paused);
  assert.equal(mainMenuAudio?.src, '');

  audioEngine.setMusicScene('dashboard');
  audioEngine.setMusicScene('welcome');
  audioEngine.setMusicScene('dashboard');
  audioEngine.setMusicScene('welcome');
  audioEngine.setMusicScene('dashboard');
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(countPlayingAudios().length, 1);
  assert.equal(countPlayingAudios()[0].url, 'media://audio/mainmenu.mp3');
  assert.equal(audioEngine.getMusicState().activeAudioCount, 1);
  assert.equal(audioEngine.getMusicState().fadingOutCount, 0);

  // Clearing custom audio transitions cleanly to built-in studio Home Menu soundtrack
  audioEngine.setCustomAudio('');
  await new Promise((r) => setTimeout(r, 420));
  assert.equal(countPlayingAudios().length, 1);
  assert.equal(countPlayingAudios()[0].url, './assets/audio/aether-home-menu.ogg');
  assert.equal(countPlayingAudios()[0].loop, true);
  assert.equal(audioEngine.getMusicState().activeTrackKind, 'builtin');
  assert.equal(audioEngine.getMusicState().ambientLoopActive, false);

  // Startup preview plays built-in 2-minute startup audio and toggles back cleanly
  assert.equal(audioEngine.toggleStartupPreview(), true);
  await new Promise((r) => setTimeout(r, 420));
  assert.equal(countPlayingAudios().length, 1);
  assert.equal(countPlayingAudios()[0].url, './assets/audio/aether-startup.ogg');
  assert.equal(countPlayingAudios()[0].loop, false);
  assert.equal(audioEngine.isPreviewingStartup(), true);

  assert.equal(audioEngine.toggleStartupPreview(), false);
  await new Promise((r) => setTimeout(r, 420));
  assert.equal(countPlayingAudios().length, 1);
  assert.equal(countPlayingAudios()[0].url, './assets/audio/aether-home-menu.ogg');
  assert.equal(audioEngine.isPreviewingStartup(), false);

  // Clearing welcome custom audio plays built-in 2-minute startup audio on Welcome screen,
  // and transitions seamlessly into built-in home ambient when startup ends
  audioEngine.setWelcomeCustomAudio('');
  audioEngine.setMusicScene('welcome');
  await new Promise((r) => setTimeout(r, 420));
  assert.equal(audioEngine.getMusicState().scene, 'welcome');
  assert.equal(audioEngine.getMusicState().activeTrackKind, 'builtin');
  assert.equal(countPlayingAudios().length, 1);
  assert.equal(countPlayingAudios()[0].url, './assets/audio/aether-startup.ogg');
  assert.equal(countPlayingAudios()[0].loop, false);

  (countPlayingAudios()[0] as unknown as MockAudio).emitEvent('ended');
  await new Promise((r) => setTimeout(r, 420));
  assert.equal(countPlayingAudios().length, 1);
  assert.equal(countPlayingAudios()[0].url, './assets/audio/aether-home-menu.ogg');
  assert.equal(countPlayingAudios()[0].loop, true);

  // If built-in audio fails to decode, seamlessly falls back to WebAudio ambient oscillators
  (countPlayingAudios()[0] as unknown as MockAudio).emitEvent('error');
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(countPlayingAudios().length, 0);
  assert.equal(audioEngine.getMusicState().activeTrackKind, 'ambient');
  assert.equal(audioEngine.getMusicState().ambientLoopActive, true);
  const activeOscFallback = createdOscillators.filter((o) => !o.stopped).length;
  assert.ok(activeOscFallback >= 3);

  audioEngine.setMusicScene('dashboard');
  audioEngine.setCustomAudio('media://audio/mainmenu.mp3', true);
  await new Promise((r) => setTimeout(r, 450));
  assert.equal(countPlayingAudios().length, 1);
  assert.equal(audioEngine.getMusicState().activeTrackKind, 'custom');
  assert.equal(audioEngine.getMusicState().ambientLoopActive, false);
  const leftoverActiveOsc = createdOscillators.filter((o) => !o.stopped).length;
  assert.equal(leftoverActiveOsc, 0);

  const countBeforeGame = createdAudios.length;
  audioEngine.suspendForGame();
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(countPlayingAudios().length, 0);
  audioEngine.resumeFromGame();
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(countPlayingAudios().length, 1);
  assert.equal(createdAudios.length, countBeforeGame);

  audioEngine.setStandaloneOverlayMode(true);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(countPlayingAudios().length, 0);
  assert.equal(audioEngine.getMusicState().activeAudioCount, 0);
  assert.equal(audioEngine.getMusicState().ambientLoopActive, false);

  audioEngine.setStandaloneOverlayMode(false);
  audioEngine.disposeAllMusic();
  playRejectMode = true;
  audioEngine.setMusicScene('welcome');
  audioEngine.setWelcomeCustomAudio('media://audio/welcome.mp3', true);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(countPlayingAudios().length, 0);
  playRejectMode = false;
  audioEngine.unlockAndStart();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(countPlayingAudios().length, 1);
  assert.equal(countPlayingAudios()[0].url, 'media://audio/welcome.mp3');

  const activeCallAudio = countPlayingAudios()[0];
  await new Promise((r) => setTimeout(r, 420));
  const volumeBeforeCall = activeCallAudio.volume;
  assert.ok(volumeBeforeCall > 0.2, `Expected volume > 0.2 before call, got ${volumeBeforeCall}`);
  assert.equal(audioEngine.getMusicState().voiceCallDucked, false);

  audioEngine.setVoiceCallDucking(true);
  await new Promise((r) => setTimeout(r, 520));
  const volumeDuringCall = activeCallAudio.volume;
  assert.equal(audioEngine.getMusicState().voiceCallDucked, true);
  assert.ok(
    volumeDuringCall < volumeBeforeCall * 0.25,
    `Expected ducked volume < 25% of ${volumeBeforeCall}, got ${volumeDuringCall}`,
  );

  audioEngine.setVoiceCallDucking(false);
  await new Promise((r) => setTimeout(r, 700));
  const volumeAfterCall = activeCallAudio.volume;
  assert.equal(audioEngine.getMusicState().voiceCallDucked, false);
  assert.ok(
    Math.abs(volumeAfterCall - volumeBeforeCall) < 0.05,
    `Expected restored volume ~${volumeBeforeCall}, got ${volumeAfterCall}`,
  );

  // Incoming call ringtone ducks background music & cleans up cleanly on stop
  const oscCountBeforeRing = createdOscillators.length;
  audioEngine.startIncomingCallRingtone();
  await new Promise((r) => setTimeout(r, 420));
  const volumeDuringRing = activeCallAudio.volume;
  assert.ok(
    createdOscillators.length > oscCountBeforeRing,
    'Expected incoming call ringtone oscillators to play',
  );
  assert.ok(
    volumeDuringRing < volumeBeforeCall * 0.35,
    `Expected ringtone-ducked volume < 35% of ${volumeBeforeCall}, got ${volumeDuringRing}`,
  );
  audioEngine.stopIncomingCallRingtone();
  await new Promise((r) => setTimeout(r, 600));
  assert.ok(
    Math.abs(activeCallAudio.volume - volumeBeforeCall) < 0.05,
    `Expected volume restored after ringtone stop ~${volumeBeforeCall}, got ${activeCallAudio.volume}`,
  );

  // Voice join/leave & screen share start/stop SFX generate distinct notes
  audioEngine.setSfxEnabled(true);
  const oscBeforeVoiceSfx = createdOscillators.length;
  audioEngine.playVoiceJoin();
  const afterJoin = createdOscillators.length;
  assert.ok(afterJoin - oscBeforeVoiceSfx >= 3, 'playVoiceJoin should synthesize chime notes');

  audioEngine.playVoiceLeave();
  const afterLeave = createdOscillators.length;
  assert.ok(afterLeave - afterJoin >= 3, 'playVoiceLeave should synthesize leave notes');

  audioEngine.playScreenShareStart();
  const afterShareStart = createdOscillators.length;
  assert.ok(afterShareStart - afterLeave >= 3, 'playScreenShareStart should synthesize rising chord');

  audioEngine.playScreenShareStop();
  const afterShareStop = createdOscillators.length;
  assert.ok(afterShareStop - afterShareStart >= 2, 'playScreenShareStop should synthesize closing notes');

  // Standalone overlay mode disables music but still allows voice/screen-share SFX when not suspended
  audioEngine.setStandaloneOverlayMode(true);
  const oscOverlayBefore = createdOscillators.length;
  audioEngine.playVoiceJoin();
  audioEngine.playScreenShareStart();
  assert.ok(
    createdOscillators.length > oscOverlayBefore,
    'Overlay SFX should still play in standalone overlay mode',
  );
  audioEngine.setStandaloneOverlayMode(false);

  // Notification chime synthesizes cleanly in normal mode
  const oscBeforeNotif = createdOscillators.length;
  audioEngine.playNotification();
  assert.ok(
    createdOscillators.length - oscBeforeNotif >= 3,
    'playNotification should synthesize harmonic alert notes',
  );

  // During an active game (suspended AudioContext), notification chime & incoming ringtone still fire via WAV fallback
  const audioCountBeforeSuspendedAlerts = createdAudios.length;
  audioEngine.suspendForGame();
  audioEngine.playNotification();
  assert.ok(
    createdAudios.length > audioCountBeforeSuspendedAlerts,
    'playNotification should use WAV fallback while game is suspended',
  );
  const notifWav = createdAudios[createdAudios.length - 1];
  assert.ok(notifWav.url.startsWith('data:audio/wav;base64,'));
  assert.equal(notifWav.paused, false);

  audioEngine.startIncomingCallRingtone();
  assert.equal(audioEngine.getMusicState().ringtoneActive, true);
  const ringWav = createdAudios[createdAudios.length - 1];
  assert.ok(ringWav.url.startsWith('data:audio/wav;base64,'));
  assert.equal(ringWav.loop, true);
  assert.equal(ringWav.paused, false);

  audioEngine.stopIncomingCallRingtone();
  assert.equal(audioEngine.getMusicState().ringtoneActive, false);
  assert.equal(ringWav.paused, true);

  // Do Not Disturb suppresses both notification sounds and incoming call ringtone
  audioEngine.setDoNotDisturb(true);
  const ringPlaysBeforeDnd = ringWav.playCount;
  audioEngine.startIncomingCallRingtone();
  assert.equal(audioEngine.getMusicState().ringtoneActive, false);
  assert.equal(ringWav.playCount, ringPlaysBeforeDnd);
  audioEngine.setDoNotDisturb(false);
  audioEngine.resumeFromGame();

  audioEngine.disposeAllMusic();
  assert.equal(countPlayingAudios().length, 0);
  assert.equal(audioEngine.getMusicState().activeAudioCount, 0);
  console.log('ALL CENTRALIZED AUDIO TRANSITION, RINGTONE & VOICE SFX TESTS PASSED');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
