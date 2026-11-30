"use client";

/**
 * Audio editing DSP. Everything runs locally in the browser.
 *
 * denoiseBuffer uses STFT spectral subtraction with an adaptive noise profile
 * (estimated from the quietest frames), over-subtraction, a spectral floor and
 * gain smoothing — instead of the old hard noise gate that chopped the signal.
 */

export type EditProgress = (p: number) => void;

let sharedCtx: AudioContext | null = null;
function ctxFor(sampleRate: number): BaseAudioContext {
  if (typeof window === "undefined") throw new Error("Audio editing is browser-only");
  if (!sharedCtx || sharedCtx.sampleRate !== sampleRate) {
    try {
      sharedCtx?.close();
    } catch {}
    sharedCtx = new AudioContext({ sampleRate });
  }
  return sharedCtx;
}

function newBuffer(channels: number, length: number, sampleRate: number): AudioBuffer {
  return ctxFor(sampleRate).createBuffer(channels, Math.max(1, length), sampleRate);
}

const yieldToUI = () => new Promise<void>((r) => setTimeout(r, 0));

/* ------------------------------------------------------------------ */
/* Basic edits                                                         */
/* ------------------------------------------------------------------ */

export function trimBuffer(
  buffer: AudioBuffer,
  start: number,
  end: number,
  fadeMs = 8
): AudioBuffer {
  const sr = buffer.sampleRate;
  const s = Math.max(0, Math.min(buffer.length - 1, Math.floor(start * sr)));
  const e = Math.max(s + 1, Math.min(buffer.length, Math.floor(end * sr)));
  const len = e - s;
  const out = newBuffer(buffer.numberOfChannels, len, sr);
  const fade = Math.min(Math.floor((fadeMs / 1000) * sr), Math.floor(len / 2));
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const src = buffer.getChannelData(c);
    const dst = out.getChannelData(c);
    for (let i = 0; i < len; i++) dst[i] = src[s + i] ?? 0;
    for (let i = 0; i < fade; i++) {
      const g = i / fade;
      dst[i] *= g;
      dst[len - 1 - i] *= g;
    }
  }
  return out;
}

export function cutRegion(buffer: AudioBuffer, start: number, end: number): AudioBuffer {
  const sr = buffer.sampleRate;
  const s = Math.max(0, Math.min(buffer.length, Math.floor(start * sr)));
  const e = Math.max(s, Math.min(buffer.length, Math.floor(end * sr)));
  const len = Math.max(1, buffer.length - (e - s));
  const out = newBuffer(buffer.numberOfChannels, len, sr);
  const fade = Math.min(Math.floor(0.006 * sr), Math.floor((len - 1) / 2));
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const src = buffer.getChannelData(c);
    const dst = out.getChannelData(c);
    let idx = 0;
    for (let i = 0; i < s; i++) dst[idx++] = src[i];
    for (let i = e; i < buffer.length; i++) dst[idx++] = src[i];
    // de-click at the splice point
    const p = Math.min(s, len - 1);
    for (let i = 0; i < fade && p + i < len; i++) dst[p + i] *= i / fade;
  }
  return out;
}

export function silenceRegion(buffer: AudioBuffer, start: number, end: number): AudioBuffer {
  const sr = buffer.sampleRate;
  const s = Math.max(0, Math.floor(start * sr));
  const e = Math.min(buffer.length, Math.floor(end * sr));
  const out = newBuffer(buffer.numberOfChannels, buffer.length, sr);
  const fade = Math.min(Math.floor(0.01 * sr), Math.floor((e - s) / 2));
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const src = buffer.getChannelData(c);
    const dst = out.getChannelData(c);
    dst.set(src);
    for (let i = s; i < e; i++) dst[i] = 0;
    for (let i = 0; i < fade; i++) {
      dst[s + i] *= 1 - i / fade;
      dst[e - 1 - i] *= 1 - i / fade;
    }
  }
  return out;
}

export function normalizeBuffer(buffer: AudioBuffer, targetDb = -1): AudioBuffer {
  let peak = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < d.length; i++) {
      const v = Math.abs(d[i]);
      if (v > peak) peak = v;
    }
  }
  if (peak <= 0.00001) return buffer;
  const gain = Math.pow(10, targetDb / 20) / peak;
  const out = newBuffer(buffer.numberOfChannels, buffer.length, buffer.sampleRate);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const src = buffer.getChannelData(c);
    const dst = out.getChannelData(c);
    for (let i = 0; i < src.length; i++) dst[i] = src[i] * gain;
  }
  return out;
}

export function fadeBuffer(buffer: AudioBuffer, fadeInSec: number, fadeOutSec: number): AudioBuffer {
  const sr = buffer.sampleRate;
  const out = newBuffer(buffer.numberOfChannels, buffer.length, sr);
  const fi = Math.max(0, Math.min(buffer.length, Math.floor(fadeInSec * sr)));
  const fo = Math.max(0, Math.min(buffer.length, Math.floor(fadeOutSec * sr)));
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const src = buffer.getChannelData(c);
    const dst = out.getChannelData(c);
    dst.set(src);
    for (let i = 0; i < fi; i++) dst[i] *= Math.sin((i / fi) * Math.PI * 0.5) ** 2;
    for (let i = 0; i < fo; i++) dst[buffer.length - 1 - i] *= Math.sin((i / fo) * Math.PI * 0.5) ** 2;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* FFT                                                                 */
/* ------------------------------------------------------------------ */

function fft(re: Float32Array, im: Float32Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i];
      re[i] = re[j];
      re[j] = t;
      t = im[i];
      im[i] = im[j];
      im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wRe = Math.cos(ang);
    const wIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let curRe = 1;
      let curIm = 0;
      for (let k = 0; k < len / 2; k++) {
        const uRe = re[i + k];
        const uIm = im[i + k];
        const vRe = re[i + k + len / 2] * curRe - im[i + k + len / 2] * curIm;
        const vIm = re[i + k + len / 2] * curIm + im[i + k + len / 2] * curRe;
        re[i + k] = uRe + vRe;
        im[i + k] = uIm + vIm;
        re[i + k + len / 2] = uRe - vRe;
        im[i + k + len / 2] = uIm - vIm;
        const nextRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe;
        curRe = nextRe;
      }
    }
  }
}

function ifft(re: Float32Array, im: Float32Array) {
  const n = re.length;
  for (let i = 0; i < n; i++) im[i] = -im[i];
  fft(re, im);
  for (let i = 0; i < n; i++) {
    re[i] /= n;
    im[i] = -im[i] / n;
  }
}

/* ------------------------------------------------------------------ */
/* Spectral denoise                                                    */
/* ------------------------------------------------------------------ */

const FFT_SIZE = 1024;
const HOP = 256;

function hann(n: number): Float32Array {
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  return w;
}

/**
 * Spectral-subtraction denoiser.
 * @param strength 0..1 (0.5 = natural, 1 = aggressive)
 */
export async function denoiseBuffer(
  buffer: AudioBuffer,
  strength = 0.5,
  onProgress?: EditProgress
): Promise<AudioBuffer> {
  const sr = buffer.sampleRate;
  const n = FFT_SIZE;
  const win = hann(n);
  const half = n / 2 + 1;
  const frames = Math.max(1, Math.ceil((buffer.length - n) / HOP) + 1);
  const channels = buffer.numberOfChannels;
  const out = newBuffer(channels, buffer.length, sr);

  const s = Math.max(0, Math.min(1, strength));
  // over-subtraction factor & spectral floor
  const alpha = 1.2 + s * 2.6;
  const floor = 0.002 + (1 - s) * 0.05;

  const noiseMag = new Float32Array(half);
  const gainState = new Float32Array(half);

  const windowSum = new Float32Array(buffer.length);
  const frameRe = new Float32Array(n);
  const frameIm = new Float32Array(n);

  for (let c = 0; c < channels; c++) {
    const src = buffer.getChannelData(c);
    const dst = out.getChannelData(c);
    noiseMag.fill(0);
    windowSum.fill(0);

    // ---- pass 1: frame energies to locate noise-only frames ----
    const energies = new Float32Array(frames);
    for (let f = 0; f < frames; f++) {
      const off = f * HOP;
      let e = 0;
      for (let i = 0; i < n; i++) {
        const v = src[off + i] ?? 0;
        e += v * v;
      }
      energies[f] = e / n;
    }
    const sorted = Array.from(energies).sort((a, b) => a - b);
    const p10 = sorted[Math.floor(sorted.length * 0.1)] ?? 0;
    const p25 = sorted[Math.floor(sorted.length * 0.25)] ?? 0;
    const noiseCut = Math.min(p25, Math.max(p10 * 1.6, p10 + 1e-7));

    // average magnitude spectrum of quiet frames
    let noiseFrames = 0;
    for (let f = 0; f < frames; f++) {
      if (energies[f] > noiseCut) continue;
      const off = f * HOP;
      for (let i = 0; i < n; i++) {
        frameRe[i] = (src[off + i] ?? 0) * win[i];
        frameIm[i] = 0;
      }
      fft(frameRe, frameIm);
      for (let k = 0; k < half; k++) {
        noiseMag[k] += Math.hypot(frameRe[k], frameIm[k]);
      }
      noiseFrames++;
    }
    if (noiseFrames > 0) {
      for (let k = 0; k < half; k++) noiseMag[k] /= noiseFrames;
    }
    // smooth noise profile across frequency
    const smooth = new Float32Array(half);
    for (let k = 0; k < half; k++) {
      const a = noiseMag[Math.max(0, k - 1)];
      const b = noiseMag[k];
      const d = noiseMag[Math.min(half - 1, k + 1)];
      smooth[k] = (a + 2 * b + d) / 4;
    }
    noiseMag.set(smooth);

    gainState.fill(1);

    // ---- pass 2: subtract & overlap-add ----
    for (let f = 0; f < frames; f++) {
      const off = f * HOP;
      for (let i = 0; i < n; i++) {
        frameRe[i] = (src[off + i] ?? 0) * win[i];
        frameIm[i] = 0;
      }
      fft(frameRe, frameIm);

      for (let k = 0; k < half; k++) {
        const mag = Math.hypot(frameRe[k], frameIm[k]);
        const noise = noiseMag[k] * alpha;
        const cleaned = Math.max(mag - noise, mag * floor);
        let g = mag > 1e-9 ? cleaned / mag : floor;
        if (g > 1) g = 1;
        // temporal smoothing reduces "musical noise"
        g = gainState[k] * 0.55 + g * 0.45;
        gainState[k] = g;
        frameRe[k] *= g;
        frameIm[k] *= g;
        if (k > 0 && k < n / 2) {
          frameRe[n - k] *= g;
          frameIm[n - k] *= g;
        }
      }

      ifft(frameRe, frameIm);

      for (let i = 0; i < n; i++) {
        const idx = off + i;
        if (idx >= buffer.length) break;
        dst[idx] += frameRe[i] * win[i];
        windowSum[idx] += win[i] * win[i];
      }

      if (f % 128 === 0) {
        onProgress?.(((c + f / frames) / channels) * 0.98);
        await yieldToUI();
      }
    }

    for (let i = 0; i < buffer.length; i++) {
      dst[i] *= windowSum[i] > 1e-6 ? 1 / windowSum[i] : 1;
    }
  }

  onProgress?.(1);
  return out;
}

/* ------------------------------------------------------------------ */
/* Vocal removal → instrumental                                        */
/* ------------------------------------------------------------------ */

/** Center-channel cancellation with bass preservation (karaoke style). */
export function makeInstrumentalBuffer(buffer: AudioBuffer, amount = 0.95): AudioBuffer {
  const sr = buffer.sampleRate;
  const out = newBuffer(2, buffer.length, sr);
  const L = buffer.getChannelData(0);
  const R = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : L;
  const oL = out.getChannelData(0);
  const oR = out.getChannelData(1);

  // simple one-pole low-pass on the mid channel to keep kick/bass centered
  const fc = 140;
  const a = Math.exp((-2 * Math.PI * fc) / sr);
  let lpL = 0;
  let lpR = 0;
  const k = Math.max(0, Math.min(1, amount));

  for (let i = 0; i < buffer.length; i++) {
    const l = L[i];
    const r = R[i];
    const mid = (l + r) * 0.5;
    const sideL = l - mid * k;
    const sideR = r - mid * k;
    lpL = lpL * a + mid * (1 - a);
    lpR = lpR * a + mid * (1 - a);
    oL[i] = sideL + lpL;
    oR[i] = sideR + lpR;
  }
  return normalizeBuffer(out, -1);
}

/* ------------------------------------------------------------------ */
/* Peaks (waveform rendering)                                          */
/* ------------------------------------------------------------------ */

export type Peaks = { min: Float32Array; max: Float32Array };

export function computePeaks(buffer: AudioBuffer, buckets: number): Peaks {
  const min = new Float32Array(buckets);
  const max = new Float32Array(buckets);
  const chans = buffer.numberOfChannels;
  const per = buffer.length / buckets;
  for (let c = 0; c < chans; c++) {
    const d = buffer.getChannelData(c);
    for (let b = 0; b < buckets; b++) {
      const s = Math.floor(b * per);
      const e = Math.min(buffer.length, Math.floor((b + 1) * per));
      let lo = 1;
      let hi = -1;
      for (let i = s; i < e; i++) {
        const v = d[i];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      if (lo < min[b]) min[b] = lo;
      if (hi > max[b]) max[b] = hi;
    }
  }
  return { min, max };
}

export function bufferPeakDb(buffer: AudioBuffer): number {
  let peak = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < d.length; i++) {
      const v = Math.abs(d[i]);
      if (v > peak) peak = v;
    }
  }
  return peak > 0 ? 20 * Math.log10(peak) : -Infinity;
}
