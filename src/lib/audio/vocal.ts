"use client";

import type { EditProgress } from "./edit";

// We re-use the AudioContext factory from edit.ts by importing its helpers indirectly.
// To avoid circular imports, we create buffers via a local context.

let ctx: AudioContext | null = null;
function getCtx(sampleRate: number): BaseAudioContext {
  if (typeof window === "undefined") throw new Error("browser only");
  if (!ctx || ctx.sampleRate !== sampleRate) {
    try { ctx?.close(); } catch {}
    ctx = new AudioContext({ sampleRate });
  }
  return ctx;
}
function newBuffer(channels: number, length: number, sampleRate: number): AudioBuffer {
  return getCtx(sampleRate).createBuffer(channels, Math.max(1, length), sampleRate);
}
const yieldToUI = () => new Promise<void>((r) => setTimeout(r, 0));

function clamp(v: number, min: number, max: number) {
  return Math.min(max, Math.max(min, v));
}

/* ------------------------------------------------------------------ */
/* Pitch shifting (granular, duration-preserving)                       */
/* ------------------------------------------------------------------ */

function hann(n: number): Float32Array {
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  return w;
}

function interpolate(src: Float32Array, idx: number): number {
  const i0 = Math.floor(idx);
  const i1 = Math.min(src.length - 1, i0 + 1);
  const f = idx - i0;
  const a = src[Math.max(0, Math.min(src.length - 1, i0))];
  const b = src[i1];
  return a + (b - a) * f;
}

export async function pitchShiftBuffer(
  buffer: AudioBuffer,
  semitones: number,
  onProgress?: EditProgress
): Promise<AudioBuffer> {
  if (Math.abs(semitones) < 0.001) return buffer;
  const sr = buffer.sampleRate;
  const alpha = Math.pow(2, semitones / 12); // pitch ratio
  const channels = buffer.numberOfChannels;
  const N = buffer.length;
  const grainSize = 1024;
  const hop = 256;
  const pad = grainSize;
  const out = newBuffer(channels, N, sr);
  const inWindow = hann(grainSize);

  for (let c = 0; c < channels; c++) {
    const src = buffer.getChannelData(c);
    const dst = out.getChannelData(c);
    const padded = new Float32Array(N + 2 * pad);
    padded.set(src, pad);
    const wsum = new Float32Array(N + grainSize);
    const grainOutLen = Math.max(8, Math.round(grainSize / alpha));
    const outWindow = hann(grainOutLen);
    const numGrains = Math.ceil((N + pad) / hop) + 1;
    for (let g = 0; g < numGrains; g++) {
      const inPos = g * hop;
      const outPos = inPos - pad;
      // extract + window input grain
      const grain = new Float32Array(grainSize);
      for (let k = 0; k < grainSize; k++) {
        const idx = inPos + k;
        const v = idx >= 0 && idx < padded.length ? padded[idx] : 0;
        grain[k] = v * inWindow[k];
      }
      // resample grain -> grainOutLen
      for (let k = 0; k < grainOutLen; k++) {
        const srcIdx = k * alpha;
        const v = interpolate(grain, srcIdx);
        const oIdx = outPos + k;
        if (oIdx >= 0 && oIdx < N) {
          dst[oIdx] += v * outWindow[k];
          wsum[oIdx] += outWindow[k];
        }
      }
      if (g % 64 === 0) {
        onProgress?.(((c + g / numGrains) / channels) * 0.95);
        await yieldToUI();
      }
    }
    // normalize
    for (let i = 0; i < N; i++) {
      if (wsum[i] > 1e-6) dst[i] /= wsum[i];
    }
  }
  onProgress?.(1);
  return out;
}

/* ------------------------------------------------------------------ */
/* Pitch detection (autocorrelation)                                    */
/* ------------------------------------------------------------------ */

function detectPitch(frame: Float32Array, sr: number): number {
  const minLag = Math.floor(sr / 1000); // 1000 Hz
  const maxLag = Math.floor(sr / 60); // 60 Hz
  // RMS
  let rms = 0;
  for (let i = 0; i < frame.length; i++) rms += frame[i] * frame[i];
  rms = Math.sqrt(rms / frame.length);
  if (rms < 0.005) return 0; // unvoiced
  let bestLag = 0;
  let bestCorr = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let corr = 0;
    let n = 0;
    for (let i = 0; i + lag < frame.length; i++) {
      corr += frame[i] * frame[i + lag];
      n++;
    }
    corr /= n;
    if (corr > bestCorr) {
      bestCorr = corr;
      bestLag = lag;
    }
  }
  if (bestCorr < 0.15 || bestLag === 0) return 0;
  // parabolic refinement
  // (skip for simplicity)
  return sr / bestLag;
}

const SCALES: Record<string, number[]> = {
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  "pentatonic major": [0, 2, 4, 7, 9],
  "pentatonic minor": [0, 3, 5, 7, 10],
};

function nearestScaleNote(freq: number, scale: string): number {
  if (freq <= 0) return 0;
  const midi = 69 + 12 * Math.log2(freq / 440);
  const pc = ((Math.round(midi) % 12) + 12) % 12;
  const notes = SCALES[scale] || SCALES.chromatic;
  // find nearest scale pitch class
  let best = notes[0];
  let bestDist = 12;
  for (const n of notes) {
    const d = Math.min(Math.abs(n - pc), 12 - Math.abs(n - pc));
    if (d < bestDist) {
      bestDist = d;
      best = n;
    }
  }
  const octave = Math.floor(midi / 12);
  const targetMidi = octave * 12 + best;
  // choose nearest octave
  let t = targetMidi;
  if (Math.abs(t - midi) > 6) t += (midi > t ? 12 : -12);
  return 440 * Math.pow(2, (t - 69) / 12);
}

export async function autoTuneBuffer(
  buffer: AudioBuffer,
  scale: string,
  strength: number, // 0..1
  onProgress?: EditProgress
): Promise<AudioBuffer> {
  const sr = buffer.sampleRate;
  const channels = buffer.numberOfChannels;
  const N = buffer.length;
  // mono mix for pitch detection
  const mono = new Float32Array(N);
  for (let c = 0; c < channels; c++) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < N; i++) mono[i] += d[i] / channels;
  }
  const frameSize = 2048;
  const hop = 512;
  const numFrames = Math.ceil(N / hop);
  const corrections: number[] = [];
  for (let f = 0; f < numFrames; f++) {
    const start = f * hop;
    const frame = new Float32Array(frameSize);
    for (let i = 0; i < frameSize; i++) {
      const idx = start + i;
      frame[i] = idx < N ? mono[idx] : 0;
    }
    const pitch = detectPitch(frame, sr);
    if (pitch > 0) {
      const target = nearestScaleNote(pitch, scale);
      const semi = 12 * Math.log2(target / pitch);
      corrections.push(clamp(semi, -2, 2) * strength);
    } else {
      corrections.push(0);
    }
    if (f % 64 === 0) {
      onProgress?.((f / numFrames) * 0.3);
      await yieldToUI();
    }
  }
  // median correction
  const sorted = [...corrections].filter((x) => x !== 0).sort((a, b) => a - b);
  const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
  const correction = clamp(median, -2, 2);
  if (Math.abs(correction) < 0.05) {
    onProgress?.(1);
    return buffer;
  }
  onProgress?.(0.4);
  const out = await pitchShiftBuffer(buffer, correction, (p) => onProgress?.(0.4 + p * 0.6));
  return out;
}

/* ------------------------------------------------------------------ */
/* De-esser (dynamic high-shelf)                                        */
/* ------------------------------------------------------------------ */

export async function deEssBuffer(buffer: AudioBuffer, amount: number, onProgress?: EditProgress): Promise<AudioBuffer> {
  const sr = buffer.sampleRate;
  const channels = buffer.numberOfChannels;
  const N = buffer.length;
  const out = newBuffer(channels, N, sr);
  const a = Math.exp((-2 * Math.PI * 4000) / sr); // lowpass for sibilance band
  const amt = clamp(amount, 0, 1);
  for (let c = 0; c < channels; c++) {
    const src = buffer.getChannelData(c);
    const dst = out.getChannelData(c);
    let lp = 0;
    let gain = 1;
    let env = 0;
    for (let i = 0; i < N; i++) {
      lp = lp + (1 - a) * (src[i] - lp);
      const hf = src[i] - lp;
      env = env * 0.9 + Math.abs(hf) * 0.1;
      const threshold = 0.015;
      let target = 1;
      if (env > threshold) {
        const excess = env - threshold;
        target = Math.pow(10, (-amt * 14 * excess) / (excess + 0.05) / 20);
      }
      gain = gain * 0.92 + target * 0.08;
      dst[i] = lp + hf * gain;
    }
    if (c === 0) {
      onProgress?.(0.5);
      await yieldToUI();
    }
  }
  onProgress?.(1);
  return out;
}

/* ------------------------------------------------------------------ */
/* Noise gate / breath control                                          */
/* ------------------------------------------------------------------ */

export async function gateBuffer(buffer: AudioBuffer, threshold: number, onProgress?: EditProgress): Promise<AudioBuffer> {
  const sr = buffer.sampleRate;
  const channels = buffer.numberOfChannels;
  const N = buffer.length;
  const out = newBuffer(channels, N, sr);
  const thr = clamp(threshold, 0, 1) * 0.05 + 0.001;
  const attack = Math.exp(-1 / (0.005 * sr));
  const release = Math.exp(-1 / (0.08 * sr));
  for (let c = 0; c < channels; c++) {
    const src = buffer.getChannelData(c);
    const dst = out.getChannelData(c);
    let env = 0;
    let gain = 1;
    for (let i = 0; i < N; i++) {
      const x = Math.abs(src[i]);
      env = x > env ? attack * env + (1 - attack) * x : release * env + (1 - release) * x;
      const target = env > thr ? 1 : 0.05;
      gain = target > gain ? gain + (1 - attack) * (target - gain) : gain + (1 - release) * (target - gain);
      dst[i] = src[i] * gain;
    }
  }
  onProgress?.(1);
  return out;
}

/* ------------------------------------------------------------------ */
/* Vocal rider / leveler                                                */
/* ------------------------------------------------------------------ */

export async function levelerBuffer(buffer: AudioBuffer, amount: number, onProgress?: EditProgress): Promise<AudioBuffer> {
  const sr = buffer.sampleRate;
  const channels = buffer.numberOfChannels;
  const N = buffer.length;
  const out = newBuffer(channels, N, sr);
  const winSize = Math.floor(0.15 * sr);
  const amt = clamp(amount, 0, 1);
  const targetRms = 0.12;
  // compute per-window gain on mono mix
  const mono = new Float32Array(N);
  for (let c = 0; c < channels; c++) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < N; i++) mono[i] += d[i] / channels;
  }
  const numWins = Math.ceil(N / winSize);
  const gains = new Float32Array(numWins + 1);
  for (let w = 0; w < numWins; w++) {
    const s = w * winSize;
    const e = Math.min(N, s + winSize);
    let sum = 0;
    for (let i = s; i < e; i++) sum += mono[i] * mono[i];
    const rms = Math.sqrt(sum / (e - s));
    const g = rms > 1e-4 ? targetRms / rms : 1;
    gains[w] = clamp(g, 0.3, 3);
  }
  gains[numWins] = gains[numWins - 1] || 1;
  // smooth gains
  for (let w = 1; w < numWins; w++) gains[w] = gains[w - 1] * 0.4 + gains[w] * 0.6;
  // apply per sample with interpolation, scaled by amount
  for (let c = 0; c < channels; c++) {
    const src = buffer.getChannelData(c);
    const dst = out.getChannelData(c);
    for (let i = 0; i < N; i++) {
      const w = i / winSize;
      const w0 = Math.floor(w);
      const frac = w - w0;
      const g0 = gains[Math.min(numWins, w0)] ?? 1;
      const g1 = gains[Math.min(numWins, w0 + 1)] ?? g0;
      const g = g0 + (g1 - g0) * frac;
      const applied = 1 + amt * (g - 1);
      dst[i] = src[i] * applied;
    }
  }
  onProgress?.(1);
  return out;
}

/* ------------------------------------------------------------------ */
/* Warmth (tape-style saturation + low shelf)                           */
/* ------------------------------------------------------------------ */

export async function warmthBuffer(buffer: AudioBuffer, amount: number, onProgress?: EditProgress): Promise<AudioBuffer> {
  const sr = buffer.sampleRate;
  const channels = buffer.numberOfChannels;
  const N = buffer.length;
  const out = newBuffer(channels, N, sr);
  const amt = clamp(amount, 0, 1);
  const drive = 1 + amt * 3;
  for (let c = 0; c < channels; c++) {
    const src = buffer.getChannelData(c);
    const dst = out.getChannelData(c);
    for (let i = 0; i < N; i++) {
      const x = src[i] * drive;
      const sat = Math.tanh(x);
      // low shelf boost via simple one-pole (approx)
      dst[i] = src[i] * (1 - amt * 0.3) + sat * (amt * 0.3 + 0.05);
    }
  }
  onProgress?.(1);
  return out;
}

/* ------------------------------------------------------------------ */
/* Exciter / air (high-frequency harmonic enhancement)                   */
/* ------------------------------------------------------------------ */

export async function exciterBuffer(buffer: AudioBuffer, amount: number, onProgress?: EditProgress): Promise<AudioBuffer> {
  const sr = buffer.sampleRate;
  const channels = buffer.numberOfChannels;
  const N = buffer.length;
  const out = newBuffer(channels, N, sr);
  const amt = clamp(amount, 0, 1);
  const a = Math.exp((-2 * Math.PI * 3000) / sr); // highpass ~3k
  for (let c = 0; c < channels; c++) {
    const src = buffer.getChannelData(c);
    const dst = out.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < N; i++) {
      lp = lp + (1 - a) * (src[i] - lp);
      const hf = src[i] - lp;
      const excited = Math.tanh(hf * (1 + amt * 4)) * (0.5 + amt * 0.5);
      dst[i] = src[i] + excited * amt * 0.4;
    }
  }
  onProgress?.(1);
  return out;
}

/* ------------------------------------------------------------------ */
/* Stereo widener (mid-side)                                            */
/* ------------------------------------------------------------------ */

export async function widenBuffer(buffer: AudioBuffer, amount: number, onProgress?: EditProgress): Promise<AudioBuffer> {
  const channels = buffer.numberOfChannels;
  const N = buffer.length;
  const sr = buffer.sampleRate;
  const out = newBuffer(Math.max(2, channels), N, sr);
  const amt = clamp(amount, 0, 1);
  if (channels === 1) {
    // Haas: left dry, right delayed
    const delay = Math.floor(0.008 * amt * sr);
    const src = buffer.getChannelData(0);
    const L = out.getChannelData(0);
    const R = out.getChannelData(1);
    for (let i = 0; i < N; i++) {
      L[i] = src[i];
      const di = i - delay;
      R[i] = di >= 0 ? src[di] : 0;
    }
  } else {
    const Ls = buffer.getChannelData(0);
    const Rs = buffer.getChannelData(1);
    const Lo = out.getChannelData(0);
    const Ro = out.getChannelData(1);
    const width = 1 + amt * 1.5;
    for (let i = 0; i < N; i++) {
      const mid = (Ls[i] + Rs[i]) * 0.5;
      const side = (Ls[i] - Rs[i]) * 0.5 * width;
      Lo[i] = mid + side;
      Ro[i] = mid - side;
    }
  }
  // copy extra channels if any
  for (let c = 2; c < channels; c++) {
    out.getChannelData(c).set(buffer.getChannelData(c));
  }
  onProgress?.(1);
  return out;
}

/* ------------------------------------------------------------------ */
/* Harmony generator (pitch shift + mix)                                */
/* ------------------------------------------------------------------ */

export async function harmonyBuffer(
  buffer: AudioBuffer,
  interval: number, // semitones
  mix: number,
  onProgress?: EditProgress
): Promise<AudioBuffer> {
  const shifted = await pitchShiftBuffer(buffer, interval, (p) => onProgress?.(p * 0.8));
  const channels = buffer.numberOfChannels;
  const N = buffer.length;
  const sr = buffer.sampleRate;
  const out = newBuffer(channels, N, sr);
  const m = clamp(mix, 0, 1);
  for (let c = 0; c < channels; c++) {
    const a = buffer.getChannelData(c);
    const b = shifted.getChannelData(Math.min(c, shifted.numberOfChannels - 1));
    const dst = out.getChannelData(c);
    for (let i = 0; i < N; i++) dst[i] = a[i] * (1 - m * 0.6) + b[i] * (m * 0.6);
  }
  onProgress?.(1);
  return out;
}

/* ------------------------------------------------------------------ */
/* Tremolo (amplitude modulation)                                       */
/* ------------------------------------------------------------------ */

export async function tremoloBuffer(buffer: AudioBuffer, rate: number, depth: number, onProgress?: EditProgress): Promise<AudioBuffer> {
  const sr = buffer.sampleRate;
  const channels = buffer.numberOfChannels;
  const N = buffer.length;
  const out = newBuffer(channels, N, sr);
  const d = clamp(depth, 0, 1);
  for (let c = 0; c < channels; c++) {
    const src = buffer.getChannelData(c);
    const dst = out.getChannelData(c);
    for (let i = 0; i < N; i++) {
      const mod = 1 - d * 0.5 + d * 0.5 * Math.sin((2 * Math.PI * rate * i) / sr);
      dst[i] = src[i] * mod;
    }
  }
  onProgress?.(1);
  return out;
}

/* ------------------------------------------------------------------ */
/* Convolution reverb (via OfflineAudioContext)                          */
/* ------------------------------------------------------------------ */

export async function reverbBuffer(
  buffer: AudioBuffer,
  roomSize: number, // 0..1
  decay: number, // seconds-ish 0.5..4
  mix: number,
  onProgress?: EditProgress
): Promise<AudioBuffer> {
  const sr = buffer.sampleRate;
  const channels = buffer.numberOfChannels;
  const N = buffer.length;
  const dur = buffer.duration;
  const irLen = Math.min(Math.floor(sr * (0.3 + roomSize * 2.5)), Math.floor(sr * 3));
  // generate IR (exponential decay noise, lowpassed)
  const ir = newBuffer(channels, irLen, sr);
  for (let c = 0; c < channels; c++) {
    const d = ir.getChannelData(c);
    let lp = 0;
    const a = Math.exp((-2 * Math.PI * (2000 + (1 - roomSize) * 4000)) / sr);
    for (let i = 0; i < irLen; i++) {
      const t = i / irLen;
      const env = Math.pow(1 - t, 1 + (1 - roomSize) * 3) * Math.pow(0.001, t * (decay / 2));
      const noise = (Math.random() * 2 - 1) * env;
      lp = lp + (1 - a) * (noise - lp);
      d[i] = lp;
    }
  }
  // convolve via OfflineAudioContext
  const offline = new OfflineAudioContext(channels, Math.ceil((dur + irLen / sr) * sr), sr);
  const src = offline.createBufferSource();
  src.buffer = buffer;
  const conv = offline.createConvolver();
  conv.buffer = ir;
  const dry = offline.createGain();
  const wet = offline.createGain();
  dry.gain.value = 1 - clamp(mix, 0, 1);
  wet.gain.value = clamp(mix, 0, 1);
  src.connect(dry);
  src.connect(conv);
  conv.connect(wet);
  dry.connect(offline.destination);
  wet.connect(offline.destination);
  src.start(0);
  onProgress?.(0.3);
  const rendered = await offline.startRendering();
  onProgress?.(0.9);
  // trim to original duration
  const out = newBuffer(channels, N, sr);
  for (let c = 0; c < channels; c++) {
    const s = rendered.getChannelData(c);
    const d = out.getChannelData(c);
    for (let i = 0; i < N; i++) d[i] = s[i] ?? 0;
  }
  onProgress?.(1);
  return out;
}

/* ------------------------------------------------------------------ */
/* Scales export                                                        */
/* ------------------------------------------------------------------ */

export const VOCAL_SCALES = Object.keys(SCALES);
export const HARMONY_INTERVALS: { label: string; value: number }[] = [
  { label: "+3 (third)", value: 3 },
  { label: "+4 (fourth)", value: 4 },
  { label: "+5 (fifth)", value: 5 },
  { label: "+7 (seventh)", value: 7 },
  { label: "+12 (octave)", value: 12 },
  { label: "-3 (lower third)", value: -3 },
  { label: "-5 (lower fifth)", value: -5 },
];
