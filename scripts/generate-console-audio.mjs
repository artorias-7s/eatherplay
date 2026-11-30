import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const SAMPLE_RATE = 48000;
const TWO_PI = Math.PI * 2;
const OUTPUT_DIR = path.resolve(process.cwd(), 'public', 'assets', 'audio');

function seededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function midiToHz(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * 2-pole Butterworth Low-Pass filter in-place (zero harsh digital highs).
 */
function applyBiquadLowpassInPlace(buf, cutoffHz, q = 0.707, passes = 1) {
  const w0 = (TWO_PI * cutoffHz) / SAMPLE_RATE;
  const cosW0 = Math.cos(w0);
  const sinW0 = Math.sin(w0);
  const alpha = sinW0 / (2 * q);

  const b0 = (1 - cosW0) * 0.5;
  const b1 = 1 - cosW0;
  const b2 = (1 - cosW0) * 0.5;
  const a0 = 1 + alpha;
  const a1 = -2 * cosW0;
  const a2 = 1 - alpha;

  const nb0 = b0 / a0;
  const nb1 = b1 / a0;
  const nb2 = b2 / a0;
  const na1 = a1 / a0;
  const na2 = a2 / a0;

  for (let p = 0; p < passes; p++) {
    let x1 = 0;
    let x2 = 0;
    let y1 = 0;
    let y2 = 0;
    for (let i = 0; i < buf.length; i++) {
      const x0 = buf[i];
      const y0 = nb0 * x0 + nb1 * x1 + nb2 * x2 - na1 * y1 - na2 * y2;
      x2 = x1;
      x1 = x0;
      y2 = y1;
      y1 = y0;
      buf[i] = y0;
    }
  }
}

/**
 * Iterative Radix-2 Cooley-Tukey FFT (in-place on Float64Array re, im).
 */
function fft(re, im, inverse = false) {
  const n = re.length;
  let j = 0;
  for (let i = 0; i < n; i++) {
    if (i < j) {
      const tr = re[i];
      const ti = im[i];
      re[i] = re[j];
      im[i] = im[j];
      re[j] = tr;
      im[j] = ti;
    }
    let m = n >> 1;
    while (m >= 1 && j >= m) {
      j -= m;
      m >>= 1;
    }
    j += m;
  }

  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const theta = (sign * TWO_PI) / len;
    const wpr = Math.cos(theta);
    const wpi = Math.sin(theta);
    for (let i = 0; i < n; i += len) {
      let wr = 1;
      let wi = 0;
      for (let k = 0; k < half; k++) {
        const idx1 = i + k;
        const idx2 = idx1 + half;
        const tr = wr * re[idx2] - wi * im[idx2];
        const ti = wr * im[idx2] + wi * re[idx2];
        re[idx2] = re[idx1] - tr;
        im[idx2] = im[idx1] - ti;
        re[idx1] += tr;
        im[idx1] += ti;
        const nextWr = wr * wpr - wi * wpi;
        wi = wr * wpi + wi * wpr;
        wr = nextWr;
      }
    }
  }

  if (inverse) {
    const invN = 1 / n;
    for (let i = 0; i < n; i++) {
      re[i] *= invN;
      im[i] *= invN;
    }
  }
}

/**
 * Builds a silky, zero-ringing, warm-filtered stereo hall impulse response.
 */
function buildWarmHallImpulse(durationSec = 4.2, decayRate = 1.45, lpfCutoffHz = 1450) {
  const len = Math.round(durationSec * SAMPLE_RATE);
  const irL = new Float32Array(len);
  const irR = new Float32Array(len);
  const rand = seededRandom(773311);

  const onsetSamples = Math.round(0.035 * SAMPLE_RATE);
  for (let i = 0; i < len; i++) {
    const t = i / SAMPLE_RATE;
    const onset = i < onsetSamples ? Math.sin((i / onsetSamples) * Math.PI * 0.5) : 1;
    const env = onset * Math.exp(-t * decayRate);
    // Gaussian-like smooth density (sum of 3 uniforms) avoids harsh crackle
    const nL = (rand() + rand() + rand() - 1.5) * 0.66;
    const nR = (rand() + rand() + rand() - 1.5) * 0.66;
    irL[i] = nL * env;
    irR[i] = nR * env;
  }

  // Smooth pre-delay quiet space (first 18ms)
  const preDelay = Math.round(0.018 * SAMPLE_RATE);
  for (let i = 0; i < preDelay; i++) {
    irL[i] = 0;
    irR[i] = 0;
  }

  // Warm double-pass low-pass so reverb tail feels like velvet air
  applyBiquadLowpassInPlace(irL, lpfCutoffHz, 0.707, 2);
  applyBiquadLowpassInPlace(irR, lpfCutoffHz, 0.707, 2);

  // Normalize impulse energy so wet mix stays balanced & natural
  let energy = 0;
  for (let i = 0; i < len; i++) {
    energy += irL[i] * irL[i] + irR[i] * irR[i];
  }
  const norm = 1 / Math.sqrt(Math.max(1e-8, energy * 0.5));
  for (let i = 0; i < len; i++) {
    irL[i] *= norm;
    irR[i] *= norm;
  }
  return [irL, irR];
}

/**
 * Overlap-add FFT convolution with warm stereo hall impulse.
 * When `wrapForLoop` is true, tails wrap cleanly modulo signal length.
 */
function convolveChannel(input, ir, wrapForLoop) {
  const n = input.length;
  const m = ir.length;
  const fftSize = 262144; // 2^18: handles block + IR cleanly in ~18s blocks?Wait: 262144 > 201600
  const blockSize = fftSize - m + 1;
  const out = new Float32Array(n);

  const irRe = new Float64Array(fftSize);
  const irIm = new Float64Array(fftSize);
  for (let i = 0; i < m; i++) irRe[i] = ir[i];
  fft(irRe, irIm, false);

  const xRe = new Float64Array(fftSize);
  const xIm = new Float64Array(fftSize);

  for (let start = 0; start < n; start += blockSize) {
    xRe.fill(0);
    xIm.fill(0);
    const len = Math.min(blockSize, n - start);
    for (let i = 0; i < len; i++) {
      xRe[i] = input[start + i];
    }
    fft(xRe, xIm, false);

    // Complex multiply with IR spectrum
    for (let k = 0; k < fftSize; k++) {
      const a = xRe[k];
      const b = xIm[k];
      const c = irRe[k];
      const d = irIm[k];
      xRe[k] = a * c - b * d;
      xIm[k] = a * d + b * c;
    }
    fft(xRe, xIm, true);

    const convLen = len + m - 1;
    for (let i = 0; i < convLen; i++) {
      let outIdx = start + i;
      if (outIdx >= n) {
        if (!wrapForLoop) break;
        outIdx %= n;
      }
      out[outIdx] += xRe[i];
    }
  }
  return out;
}

/**
 * Warm analog-style lush chorused synth pad (filtered, smooth cosine swells).
 */
function addLushPadVoice(
  left,
  right,
  {
    startSec,
    durationSec,
    fadeInSec,
    fadeOutSec,
    freqHz,
    gain,
    pan = 0,
    warmth = 0.25,
    lfoCycles = 2,
    wrap = false,
    seed = 1,
  },
) {
  const totalSamples = left.length;
  const startSample = Math.round(startSec * SAMPLE_RATE);
  const segSamples = Math.round(durationSec * SAMPLE_RATE);
  const rand = seededRandom(seed);

  const detunes = [-0.0048, -0.0016, 0.0016, 0.0048];
  const phases = detunes.map(() => rand() * TWO_PI);
  const lfoPhase = rand() * TWO_PI;

  const panAngle = (clamp(pan, -1, 1) * 0.5 + 0.5) * (Math.PI * 0.5);
  const gainL = Math.cos(panAngle) * gain;
  const gainR = Math.sin(panAngle) * gain;

  const fadeInSamples = Math.max(1, Math.round(fadeInSec * SAMPLE_RATE));
  const fadeOutSamples = Math.max(1, Math.round(fadeOutSec * SAMPLE_RATE));

  for (let i = 0; i < segSamples; i++) {
    let idx = startSample + i;
    if (wrap) {
      idx = ((idx % totalSamples) + totalSamples) % totalSamples;
    } else if (idx < 0 || idx >= totalSamples) {
      continue;
    }

    let env = 1;
    if (i < fadeInSamples) {
      env *= 0.5 - 0.5 * Math.cos((Math.PI * i) / fadeInSamples);
    }
    if (i > segSamples - fadeOutSamples) {
      const rem = clamp(segSamples - i, 0, fadeOutSamples);
      env *= 0.5 - 0.5 * Math.cos((Math.PI * rem) / fadeOutSamples);
    }

    const t = i / SAMPLE_RATE;
    const progress = i / segSamples;
    const breath = 0.86 + 0.14 * Math.sin(TWO_PI * lfoCycles * progress + lfoPhase);

    let vL = 0;
    let vR = 0;
    for (let v = 0; v < detunes.length; v++) {
      const f = freqHz * (1 + detunes[v]);
      const p1 = TWO_PI * f * t + phases[v];
      const p2 = TWO_PI * (f * 2) * t + phases[v] * 1.3;
      const sample = Math.sin(p1) + warmth * 0.24 * Math.sin(p2);
      if (v % 2 === 0) vL += sample * 0.34;
      else vR += sample * 0.34;
    }

    const scale = env * breath;
    left[idx] += vL * gainL * scale;
    right[idx] += vR * gainR * scale;
  }
}

/**
 * Warm felt-piano / electric Rhodes tone (gentle 38ms attack, cozy midrange, zero click/glare).
 */
function addSoftFeltNote(
  left,
  right,
  {
    startSec,
    durationSec = 6.2,
    freqHz,
    gain = 0.18,
    pan = 0,
    rhodesBell = 0.08,
    wrap = false,
  },
) {
  const totalSamples = left.length;
  const startSample = Math.round(startSec * SAMPLE_RATE);
  const segSamples = Math.round(durationSec * SAMPLE_RATE);

  const panAngle = (clamp(pan, -1, 1) * 0.5 + 0.5) * (Math.PI * 0.5);
  const gainL = Math.cos(panAngle) * gain;
  const gainR = Math.sin(panAngle) * gain;

  const attackSamples = Math.max(1, Math.round(0.038 * SAMPLE_RATE));

  for (let i = 0; i < segSamples; i++) {
    let idx = startSample + i;
    if (wrap) {
      idx = ((idx % totalSamples) + totalSamples) % totalSamples;
    } else if (idx < 0 || idx >= totalSamples) {
      continue;
    }

    const t = i / SAMPLE_RATE;
    const attack = i < attackSamples ? 0.5 - 0.5 * Math.cos((Math.PI * i) / attackSamples) : 1;
    const tailFade = i > segSamples - 7200 ? (segSamples - i) / 7200 : 1;

    const env1 = Math.exp(-t * 0.62);
    const env2 = Math.exp(-t * 1.45);
    const env3 = Math.exp(-t * 3.1);

    const tone =
      Math.sin(TWO_PI * freqHz * t) * env1 +
      0.28 * Math.sin(TWO_PI * freqHz * 2.0 * t) * env2 +
      rhodesBell * Math.sin(TWO_PI * freqHz * 3.0 * t) * env3;

    const s = tone * attack * clamp(tailFade, 0, 1);
    left[idx] += s * gainL;
    right[idx] += s * gainR;
  }
}

/**
 * Soft warm glass chime (no harsh FM screech, cozy pure partials).
 */
function addSoftGlassTone(
  left,
  right,
  {
    startSec,
    durationSec = 5.4,
    freqHz,
    gain = 0.1,
    pan = 0,
    wrap = false,
  },
) {
  const totalSamples = left.length;
  const startSample = Math.round(startSec * SAMPLE_RATE);
  const segSamples = Math.round(durationSec * SAMPLE_RATE);

  const panAngle = (clamp(pan, -1, 1) * 0.5 + 0.5) * (Math.PI * 0.5);
  const gainL = Math.cos(panAngle) * gain;
  const gainR = Math.sin(panAngle) * gain;

  const attackSamples = Math.max(1, Math.round(0.045 * SAMPLE_RATE));

  for (let i = 0; i < segSamples; i++) {
    let idx = startSample + i;
    if (wrap) {
      idx = ((idx % totalSamples) + totalSamples) % totalSamples;
    } else if (idx < 0 || idx >= totalSamples) {
      continue;
    }

    const t = i / SAMPLE_RATE;
    const attack = i < attackSamples ? 0.5 - 0.5 * Math.cos((Math.PI * i) / attackSamples) : 1;
    const tailFade = i > segSamples - 7200 ? (segSamples - i) / 7200 : 1;

    const wave =
      Math.sin(TWO_PI * freqHz * t) * Math.exp(-t * 0.88) +
      0.16 * Math.sin(TWO_PI * freqHz * 2.0 * t) * Math.exp(-t * 2.1);

    const s = wave * attack * clamp(tailFade, 0, 1);
    left[idx] += s * gainL;
    right[idx] += s * gainR;
  }
}

/**
 * Soft, velvety sub-bass cushion (pure warm low foundation).
 */
function addVelvetBass(
  left,
  right,
  {
    startSec,
    durationSec,
    fadeInSec = 3.2,
    fadeOutSec = 3.8,
    freqHz,
    gain = 0.18,
    wrap = false,
  },
) {
  const totalSamples = left.length;
  const startSample = Math.round(startSec * SAMPLE_RATE);
  const segSamples = Math.round(durationSec * SAMPLE_RATE);
  const fadeInSamples = Math.max(1, Math.round(fadeInSec * SAMPLE_RATE));
  const fadeOutSamples = Math.max(1, Math.round(fadeOutSec * SAMPLE_RATE));

  for (let i = 0; i < segSamples; i++) {
    let idx = startSample + i;
    if (wrap) {
      idx = ((idx % totalSamples) + totalSamples) % totalSamples;
    } else if (idx < 0 || idx >= totalSamples) {
      continue;
    }

    let env = 1;
    if (i < fadeInSamples) {
      env *= 0.5 - 0.5 * Math.cos((Math.PI * i) / fadeInSamples);
    }
    if (i > segSamples - fadeOutSamples) {
      const rem = clamp(segSamples - i, 0, fadeOutSamples);
      env *= 0.5 - 0.5 * Math.cos((Math.PI * rem) / fadeOutSamples);
    }

    const t = i / SAMPLE_RATE;
    const sub = Math.sin(TWO_PI * freqHz * t) + 0.18 * Math.sin(TWO_PI * freqHz * 2 * t);
    const s = sub * env * gain;
    left[idx] += s * 0.707;
    right[idx] += s * 0.707;
  }
}

/**
 * Gentle warm stereo echo tap (lowpassed) + single-pass FFT stereo hall reverb.
 */
function mixTwoBusesWithReverb(
  padL,
  padR,
  melL,
  melR,
  irL,
  irR,
  { padDry = 0.78, padWet = 0.34, melDry = 0.66, melWet = 0.5, delayGain = 0.22, wrapForLoop = false },
) {
  const n = melL.length;

  // Warm stereo echo on melodic bus
  const dLenL = Math.round(0.48 * SAMPLE_RATE);
  const dLenR = Math.round(0.72 * SAMPLE_RATE);
  const delL = new Float32Array(n);
  const delR = new Float32Array(n);
  const bufL = new Float32Array(dLenL);
  const bufR = new Float32Array(dLenR);
  let iL = 0;
  let iR = 0;
  let lpL = 0;
  let lpR = 0;

  const tapStep = (inL, inR, writeOut, idx) => {
    const tL = bufL[iL];
    const tR = bufR[iR];
    lpL = lpL * 0.78 + tR * 0.22;
    lpR = lpR * 0.78 + tL * 0.22;
    bufL[iL] = inL * 0.5 + lpL * 0.34;
    bufR[iR] = inR * 0.5 + lpR * 0.34;
    if (++iL >= dLenL) iL = 0;
    if (++iR >= dLenR) iR = 0;
    if (writeOut) {
      delL[idx] = tL;
      delR[idx] = tR;
    }
  };

  if (wrapForLoop) {
    const pre = Math.min(n, Math.round(6 * SAMPLE_RATE));
    for (let i = n - pre; i < n; i++) tapStep(melL[i], melR[i], false, i);
  }
  for (let i = 0; i < n; i++) tapStep(melL[i], melR[i], true, i);

  const reverbInL = new Float32Array(n);
  const reverbInR = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    reverbInL[i] = padL[i] * padWet + (melL[i] + delL[i] * delayGain) * melWet;
    reverbInR[i] = padR[i] * padWet + (melR[i] + delR[i] * delayGain) * melWet;
  }

  const wetL = convolveChannel(reverbInL, irL, wrapForLoop);
  const wetR = convolveChannel(reverbInR, irR, wrapForLoop);

  const outL = new Float32Array(n);
  const outR = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    outL[i] = padL[i] * padDry + melL[i] * melDry + delL[i] * delayGain * 0.45 + wetL[i];
    outR[i] = padR[i] * padDry + melR[i] * melDry + delR[i] * delayGain * 0.45 + wetR[i];
  }
  return [outL, outR];
}

function masterCalmLevel(left, right, targetRmsDb = -19.5, maxPeak = 0.68) {
  let sumSq = 0;
  let peak = 0;
  for (let i = 0; i < left.length; i++) {
    sumSq += left[i] * left[i] + right[i] * right[i];
    const al = Math.abs(left[i]);
    const ar = Math.abs(right[i]);
    if (al > peak) peak = al;
    if (ar > peak) peak = ar;
  }
  const currentRms = Math.sqrt(sumSq / (left.length * 2));
  const desiredRms = Math.pow(10, targetRmsDb / 20);
  let gain = currentRms > 1e-8 ? desiredRms / currentRms : 1;
  if (peak * gain > maxPeak) {
    gain = maxPeak / peak;
  }

  let finalPeak = 0;
  let finalSq = 0;
  for (let i = 0; i < left.length; i++) {
    const l = clamp(left[i] * gain, -0.92, 0.92);
    const r = clamp(right[i] * gain, -0.92, 0.92);
    left[i] = l;
    right[i] = r;
    finalSq += l * l + r * r;
    const al = Math.abs(l);
    const ar = Math.abs(r);
    if (al > finalPeak) finalPeak = al;
    if (ar > finalPeak) finalPeak = ar;
  }

  return {
    peakDb: 20 * Math.log10(Math.max(1e-6, finalPeak)),
    rmsDb: 20 * Math.log10(Math.max(1e-6, Math.sqrt(finalSq / (left.length * 2)))),
  };
}

function encodeViaFfmpeg(left, right, outOggPath) {
  const n = left.length;
  const pcm = Buffer.allocUnsafe(n * 4);
  for (let i = 0; i < n; i++) {
    const lInt = clamp(Math.round(left[i] * 32767), -32768, 32767);
    const rInt = clamp(Math.round(right[i] * 32767), -32768, 32767);
    pcm.writeInt16LE(lInt, i * 4);
    pcm.writeInt16LE(rInt, i * 4 + 2);
  }
  const tmpRaw = `${outOggPath}.pcm`;
  fs.writeFileSync(tmpRaw, pcm);
  try {
    const res = spawnSync(
      'ffmpeg',
      [
        '-y',
        '-f',
        's16le',
        '-ar',
        String(SAMPLE_RATE),
        '-ac',
        '2',
        '-i',
        tmpRaw,
        '-c:a',
        'libvorbis',
        '-q:a',
        '6',
        outOggPath,
      ],
      { stdio: 'pipe' },
    );
    if (res.status !== 0) {
      throw new Error(`ffmpeg failed: ${res.stderr?.toString()}`);
    }
  } finally {
    if (fs.existsSync(tmpRaw)) fs.unlinkSync(tmpRaw);
  }
}

/**
 * Track 1: Calm, Deeply Relaxing PlayStation-Inspired Startup Sound (2:00 / 120s)
 * Eb Major 9 / C Minor 9: warm sub-bass breath -> soft floating pads & cozy felt-piano
 * -> serene warm harmonic bloom -> gentle futuristic confirmation chord + long calm tail.
 */
function synthesizeRelaxingStartup(irL, irR) {
  const durationSec = 120;
  const n = durationSec * SAMPLE_RATE;
  const padL = new Float32Array(n);
  const padR = new Float32Array(n);
  const melL = new Float32Array(n);
  const melR = new Float32Array(n);
  const bassL = new Float32Array(n);
  const bassR = new Float32Array(n);

  // Opening deep, soft cinematic bass resonance (0s - 22s)
  addVelvetBass(bassL, bassR, {
    startSec: 0.3,
    durationSec: 22.0,
    fadeInSec: 4.5,
    fadeOutSec: 5.5,
    freqHz: midiToHz(39), // Eb2 = 77.78 Hz
    gain: 0.2,
  });
  addVelvetBass(bassL, bassR, {
    startSec: 1.8,
    durationSec: 18.0,
    fadeInSec: 4.5,
    fadeOutSec: 5.0,
    freqHz: midiToHz(27), // Eb1 = 38.89 Hz
    gain: 0.14,
  });

  // Warm evolving pads in cozy midrange (Ebmaj9 -> Cm9 -> Abmaj9 -> Bb6sus4 -> Cm9 -> Ebmaj9)
  const chords = [
    { start: 6.0, dur: 22.0, notes: [51, 58, 62, 63, 67], bass: 39, gain: 0.082 }, // Ebmaj9
    { start: 24.0, dur: 22.0, notes: [48, 55, 58, 62, 63], bass: 36, gain: 0.085 }, // Cm9
    { start: 42.0, dur: 22.0, notes: [44, 51, 55, 58, 63], bass: 32, gain: 0.088 }, // Abmaj9
    { start: 60.0, dur: 20.0, notes: [46, 53, 58, 62, 65], bass: 34, gain: 0.085 }, // Bb6sus4
    { start: 76.0, dur: 20.0, notes: [44, 51, 56, 60, 67], bass: 32, gain: 0.088 }, // Abmaj7#11 (serene lift)
    { start: 92.0, dur: 17.5, notes: [46, 53, 58, 60, 63], bass: 34, gain: 0.09 }, // Bb11 gentle anticipation
    { start: 105.0, dur: 10.5, notes: [51, 58, 63, 67, 70], bass: 39, gain: 0.085 }, // Ebmaj9 resolve
  ];

  chords.forEach((ch, idx) => {
    addVelvetBass(bassL, bassR, {
      startSec: ch.start,
      durationSec: ch.dur,
      fadeInSec: 3.6,
      fadeOutSec: 4.4,
      freqHz: midiToHz(ch.bass),
      gain: 0.16,
    });
    ch.notes.forEach((midi, nIdx) => {
      addLushPadVoice(padL, padR, {
        startSec: ch.start + nIdx * 0.25,
        durationSec: ch.dur - nIdx * 0.25,
        fadeInSec: 4.2,
        fadeOutSec: idx === chords.length - 1 ? 5.2 : 4.6,
        freqHz: midiToHz(midi),
        gain: ch.gain * (nIdx === 0 ? 1.05 : 0.85),
        pan: (nIdx - 2) * 0.25,
        warmth: 0.24,
        lfoCycles: 1.5,
        seed: 900 + idx * 19 + nIdx,
      });
    });
  });

  // Gentle, unhurried felt-piano & soft glass chimes (warm midrange C4–Eb5, never piercing!)
  const melodies = [
    { t: 10.5, midi: 67, type: 'piano', pan: -0.18, gain: 0.15 }, // G4
    { t: 14.0, midi: 70, type: 'glass', pan: 0.22, gain: 0.09 }, // Bb4
    { t: 18.8, midi: 74, type: 'piano', pan: -0.1, gain: 0.14 }, // D5
    { t: 28.0, midi: 67, type: 'piano', pan: 0.15, gain: 0.15 }, // G4
    { t: 31.8, midi: 75, type: 'glass', pan: -0.22, gain: 0.09 }, // Eb5
    { t: 36.6, midi: 72, type: 'piano', pan: 0.1, gain: 0.14 }, // C5
    { t: 46.2, midi: 68, type: 'piano', pan: -0.16, gain: 0.15 }, // Ab4
    { t: 50.0, midi: 72, type: 'glass', pan: 0.2, gain: 0.09 }, // C5
    { t: 55.0, midi: 75, type: 'piano', pan: -0.12, gain: 0.14 }, // Eb5
    { t: 64.5, midi: 70, type: 'piano', pan: 0.14, gain: 0.15 }, // Bb4
    { t: 68.8, midi: 74, type: 'glass', pan: -0.2, gain: 0.09 }, // D5
    { t: 80.5, midi: 72, type: 'piano', pan: 0.12, gain: 0.14 }, // C5
    { t: 84.8, midi: 75, type: 'glass', pan: -0.18, gain: 0.09 }, // Eb5
    { t: 89.2, midi: 79, type: 'glass', pan: 0.22, gain: 0.085 }, // G5 (softest crest)
  ];

  melodies.forEach((m) => {
    if (m.type === 'piano') {
      addSoftFeltNote(melL, melR, {
        startSec: m.t,
        durationSec: 6.4,
        freqHz: midiToHz(m.midi),
        gain: m.gain,
        pan: m.pan,
        rhodesBell: 0.07,
      });
    } else {
      addSoftGlassTone(melL, melR, {
        startSec: m.t,
        durationSec: 5.6,
        freqHz: midiToHz(m.midi),
        gain: m.gain,
        pan: m.pan,
      });
    }
  });

  // Subtle warm anticipation harmonic bloom (93s - 105.5s): soft rising octave pad (Eb4 -> Bb4 -> Eb5)
  addLushPadVoice(padL, padR, {
    startSec: 93.0,
    durationSec: 12.8,
    fadeInSec: 5.5,
    fadeOutSec: 2.8,
    freqHz: midiToHz(63), // Eb4
    gain: 0.055,
    pan: -0.2,
    warmth: 0.18,
    seed: 991,
  });
  addLushPadVoice(padL, padR, {
    startSec: 96.5,
    durationSec: 9.8,
    fadeInSec: 4.5,
    fadeOutSec: 2.5,
    freqHz: midiToHz(70), // Bb4
    gain: 0.052,
    pan: 0.2,
    warmth: 0.16,
    seed: 992,
  });

  // Clean, soothing futuristic confirmation sound (105.4s - 113s)
  addSoftFeltNote(melL, melR, {
    startSec: 105.4,
    durationSec: 8.2,
    freqHz: midiToHz(63), // Eb4
    gain: 0.18,
    pan: -0.1,
    rhodesBell: 0.09,
  });
  addSoftGlassTone(melL, melR, {
    startSec: 105.62,
    durationSec: 7.8,
    freqHz: midiToHz(70), // Bb4
    gain: 0.15,
    pan: 0.12,
  });
  addSoftGlassTone(melL, melR, {
    startSec: 105.92,
    durationSec: 8.4,
    freqHz: midiToHz(75), // Eb5
    gain: 0.16,
    pan: 0.0,
  });
  addSoftGlassTone(melL, melR, {
    startSec: 106.25,
    durationSec: 8.0,
    freqHz: midiToHz(79), // G5 warm shimmer
    gain: 0.09,
    pan: 0.1,
  });

  // Warm frequency shaping on each bus before space & reverb
  applyBiquadLowpassInPlace(padL, 820, 0.707, 1);
  applyBiquadLowpassInPlace(padR, 820, 0.707, 1);
  applyBiquadLowpassInPlace(melL, 1650, 0.707, 1);
  applyBiquadLowpassInPlace(melR, 1650, 0.707, 1);
  applyBiquadLowpassInPlace(bassL, 160, 0.707, 1);
  applyBiquadLowpassInPlace(bassR, 160, 0.707, 1);

  const [spaceL, spaceR] = mixTwoBusesWithReverb(padL, padR, melL, melR, irL, irR, {
    padDry: 0.78,
    padWet: 0.34,
    melDry: 0.66,
    melWet: 0.5,
    delayGain: 0.2,
    wrapForLoop: false,
  });

  const finalL = new Float32Array(n);
  const finalR = new Float32Array(n);
  const tailStart = Math.round(113.5 * SAMPLE_RATE);
  for (let i = 0; i < n; i++) {
    let env = 1;
    if (i < 14400) env = i / 14400;
    else if (i >= tailStart) env = 1 - smoothstep(tailStart, n - 1, i);
    finalL[i] = (spaceL[i] + bassL[i]) * env;
    finalR[i] = (spaceR[i] + bassR[i]) * env;
  }

  const stats = masterCalmLevel(finalL, finalR, -20.0, 0.65);
  const outPath = path.join(OUTPUT_DIR, 'aether-startup.ogg');
  encodeViaFfmpeg(finalL, finalR, outPath);
  return { outPath, durationSec, ...stats };
}

/**
 * Track 2: Deeply Relaxing PS4-Inspired Home Menu Ambient Soundtrack (2:40 / 160s, Seamless Loop)
 * F Major 9 / D Minor 9: cozy felt piano / Rhodes + warm filtered pads + subtle bass + warm velvet space.
 */
function synthesizeRelaxingHomeMenu(irL, irR) {
  const durationSec = 160;
  const n = durationSec * SAMPLE_RATE;
  const padL = new Float32Array(n);
  const padR = new Float32Array(n);
  const melL = new Float32Array(n);
  const melR = new Float32Array(n);
  const bassL = new Float32Array(n);
  const bassR = new Float32Array(n);

  // 8 lush, serene chords x 20s = 160s exact seamless cycle in F Major / D Minor
  const chords = [
    { start: 0, dur: 25, notes: [41, 48, 53, 55, 60, 64], bass: 29 }, // Fmaj9
    { start: 20, dur: 25, notes: [38, 45, 50, 52, 57, 60], bass: 38 }, // Dm9
    { start: 40, dur: 25, notes: [46, 53, 57, 58, 62, 65], bass: 34 }, // Bbmaj9
    { start: 60, dur: 25, notes: [48, 55, 57, 60, 62, 64], bass: 36 }, // C6add9
    { start: 80, dur: 25, notes: [45, 52, 55, 59, 60, 64], bass: 33 }, // Am9
    { start: 100, dur: 25, notes: [38, 45, 50, 53, 55, 60], bass: 38 }, // Dm11
    { start: 120, dur: 25, notes: [46, 53, 57, 60, 62, 65], bass: 34 }, // Bbmaj9
    { start: 140, dur: 25, notes: [48, 55, 57, 60, 62, 67], bass: 36 }, // C6sus4 -> flows seamlessly to Fmaj9
  ];

  chords.forEach((ch, cIdx) => {
    addVelvetBass(bassL, bassR, {
      startSec: ch.start,
      durationSec: ch.dur,
      fadeInSec: 4.0,
      fadeOutSec: 5.0,
      freqHz: midiToHz(ch.bass),
      gain: 0.14,
      wrap: true,
    });
    ch.notes.forEach((midi, nIdx) => {
      addLushPadVoice(padL, padR, {
        startSec: ch.start + nIdx * 0.25,
        durationSec: ch.dur,
        fadeInSec: 5.5,
        fadeOutSec: 6.0,
        freqHz: midiToHz(midi),
        gain: nIdx === 0 ? 0.085 : 0.068,
        pan: (nIdx - 2.5) * 0.22,
        warmth: 0.22,
        lfoCycles: 2,
        wrap: true,
        seed: 1400 + cIdx * 23 + nIdx,
      });
    });
  });

  // Minimalist, soothing felt-piano & soft warm glass motifs (all in warm cozy register C4–G5)
  const motifs = [
    { t: 3.0, midi: 69, type: 'piano', pan: -0.18, gain: 0.14 }, // A4
    { t: 6.8, midi: 72, type: 'piano', pan: 0.12, gain: 0.13 }, // C5
    { t: 11.4, midi: 67, type: 'glass', pan: -0.2, gain: 0.08 }, // G4
    { t: 16.0, midi: 64, type: 'piano', pan: 0.16, gain: 0.12 }, // E4

    { t: 23.5, midi: 69, type: 'piano', pan: -0.16, gain: 0.14 }, // A4
    { t: 27.6, midi: 76, type: 'glass', pan: 0.22, gain: 0.085 }, // E5
    { t: 32.5, midi: 74, type: 'piano', pan: -0.1, gain: 0.13 }, // D5
    { t: 37.0, midi: 72, type: 'piano', pan: 0.15, gain: 0.12 }, // C5

    { t: 43.2, midi: 69, type: 'piano', pan: -0.15, gain: 0.14 }, // A4
    { t: 47.4, midi: 74, type: 'piano', pan: 0.18, gain: 0.13 }, // D5
    { t: 52.8, midi: 77, type: 'glass', pan: -0.22, gain: 0.08 }, // F5

    { t: 63.0, midi: 76, type: 'piano', pan: 0.14, gain: 0.13 }, // E5
    { t: 67.2, midi: 74, type: 'piano', pan: -0.16, gain: 0.13 }, // D5
    { t: 73.0, midi: 72, type: 'glass', pan: 0.18, gain: 0.08 }, // C5

    { t: 83.4, midi: 71, type: 'piano', pan: -0.18, gain: 0.14 }, // B4
    { t: 87.6, midi: 72, type: 'piano', pan: 0.14, gain: 0.13 }, // C5
    { t: 93.2, midi: 76, type: 'glass', pan: -0.15, gain: 0.085 }, // E5

    { t: 103.5, midi: 69, type: 'piano', pan: 0.16, gain: 0.14 }, // A4
    { t: 107.8, midi: 72, type: 'piano', pan: -0.18, gain: 0.13 }, // C5
    { t: 113.4, midi: 67, type: 'glass', pan: 0.2, gain: 0.08 }, // G4

    { t: 123.5, midi: 69, type: 'piano', pan: -0.16, gain: 0.14 }, // A4
    { t: 127.8, midi: 74, type: 'piano', pan: 0.18, gain: 0.13 }, // D5
    { t: 133.5, midi: 72, type: 'glass', pan: -0.14, gain: 0.08 }, // C5

    { t: 143.4, midi: 74, type: 'piano', pan: 0.15, gain: 0.13 }, // D5
    { t: 148.0, midi: 72, type: 'piano', pan: -0.15, gain: 0.13 }, // C5
    { t: 154.0, midi: 67, type: 'glass', pan: 0.12, gain: 0.075 }, // G4
  ];

  motifs.forEach((m) => {
    if (m.type === 'piano') {
      addSoftFeltNote(melL, melR, {
        startSec: m.t,
        durationSec: 6.6,
        freqHz: midiToHz(m.midi),
        gain: m.gain,
        pan: m.pan,
        rhodesBell: 0.06,
        wrap: true,
      });
    } else {
      addSoftGlassTone(melL, melR, {
        startSec: m.t,
        durationSec: 5.8,
        freqHz: midiToHz(m.midi),
        gain: m.gain,
        pan: m.pan,
        wrap: true,
      });
    }
  });

  // Warm analog filtering on every bus (zero harsh digital edges)
  applyBiquadLowpassInPlace(padL, 760, 0.707, 1);
  applyBiquadLowpassInPlace(padR, 760, 0.707, 1);
  applyBiquadLowpassInPlace(melL, 1450, 0.707, 1);
  applyBiquadLowpassInPlace(melR, 1450, 0.707, 1);
  applyBiquadLowpassInPlace(bassL, 150, 0.707, 1);
  applyBiquadLowpassInPlace(bassR, 150, 0.707, 1);

  const [spaceL, spaceR] = mixTwoBusesWithReverb(padL, padR, melL, melR, irL, irR, {
    padDry: 0.76,
    padWet: 0.36,
    melDry: 0.64,
    melWet: 0.52,
    delayGain: 0.22,
    wrapForLoop: true,
  });

  const finalL = new Float32Array(n);
  const finalR = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    finalL[i] = spaceL[i] + bassL[i];
    finalR[i] = spaceR[i] + bassR[i];
  }

  const stats = masterCalmLevel(finalL, finalR, -19.2, 0.65);
  const outPath = path.join(OUTPUT_DIR, 'aether-home-menu.ogg');
  encodeViaFfmpeg(finalL, finalR, outPath);
  return { outPath, durationSec, ...stats };
}

function main() {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  console.log('Building warm FFT stereo hall impulse...');
  const [irL, irR] = buildWarmHallImpulse(2.7, 1.85, 1450);

  console.log('Synthesizing calming AetherPlay Startup & Home Menu soundtracks...');
  const startup = synthesizeRelaxingStartup(irL, irR);
  console.log(
    `[Startup] ${path.relative(process.cwd(), startup.outPath)} | ${startup.durationSec}s | Peak ${startup.peakDb.toFixed(1)} dBFS | RMS ${startup.rmsDb.toFixed(1)} dBFS`,
  );

  const home = synthesizeRelaxingHomeMenu(irL, irR);
  console.log(
    `[Home Menu] ${path.relative(process.cwd(), home.outPath)} | ${home.durationSec}s (seamless loop) | Peak ${home.peakDb.toFixed(1)} dBFS | RMS ${home.rmsDb.toFixed(1)} dBFS`,
  );
}

main();
