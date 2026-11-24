import assert from 'node:assert/strict';

interface MockAudioRecord {
  id: number;
  url: string;
  src: string;
  volume: number;
  paused: boolean;
  loop: boolean;
  preload: string;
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
  playCount = 0;
  pauseCount = 0;

  constructor(url = '') {
    this.url = url;
    this.src = url;
    createdAudios.push(this);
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

  audioEngine.setCustomAudio('');
  await new Promise((r) => setTimeout(r, 420));
  assert.equal(countPlayingAudios().length, 0);
  assert.equal(audioEngine.getMusicState().activeTrackKind, 'ambient');
  assert.equal(audioEngine.getMusicState().ambientLoopActive, true);
  const activeOscBeforeSwitch = createdOscillators.filter((o) => !o.stopped).length;
  assert.ok(activeOscBeforeSwitch >= 3);

  audioEngine.setWelcomeCustomAudio('');
  audioEngine.setMusicScene('welcome');
  await new Promise((r) => setTimeout(r, 420));
  assert.equal(audioEngine.getMusicState().scene, 'welcome');
  assert.equal(audioEngine.getMusicState().ambientLoopActive, true);
  const activeOscWelcome = createdOscillators.filter((o) => !o.stopped).length;
  assert.equal(activeOscWelcome, 3);

  audioEngine.setMusicScene('dashboard');
  audioEngine.setCustomAudio('media://audio/mainmenu.mp3', true);
  await new Promise((r) => setTimeout(r, 450));
  assert.equal(countPlayingAudios().length, 1);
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

  audioEngine.disposeAllMusic();
  assert.equal(countPlayingAudios().length, 0);
  assert.equal(audioEngine.getMusicState().activeAudioCount, 0);
  console.log('ALL CENTRALIZED AUDIO TRANSITION TESTS PASSED');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
