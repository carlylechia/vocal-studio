"use client";

/**
 * Shared, dependency-free DSP primitives used by the analysis, mastering and
 * instrumental-extraction engines. Everything runs locally in the browser.
 */

let sharedCtx: AudioContext | null = null;

export function audioContextFor(sampleRate = 48000): BaseAudioContext {
  if (typeof window === "undefined") throw new Error("Audio DSP is browser-only");
  if (!sharedCtx || sharedCtx.sampleRate !== sampleRate) {
    try {
      sharedCtx?.close();
    } catch {}
    sharedCtx = new AudioContext({ sampleRate });
  }
  return sharedCtx;
}

export function newAudioBuffer(channels: number, length: number, sampleRate: number): AudioBuffer {
  return audioContextFor(sampleRate).createBuffer(channels, Math.max(1, length), sampleRate);
}

export const yieldToUI = () => new Promise<void>((r) => setTimeout(r, 0));

export function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

export function gainToDb(gain: number): number {
  return gain > 0 ? 20 * Math.log10(gain) : -Infinity;
}

export function softClip(x: number, drive = 1): number {
  const k = Math.max(0.001, drive);
  return ((1 + k) * x) / (1 + k * Math.abs(x));
}

/* ------------------------------------------------------------------ */
/* FFT                                                                 */
/* ------------------------------------------------------------------ */

export function fft(re: Float32Array, im: Float32Array): void {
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

export function ifft(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  for (let i = 0; i < n; i++) im[i] = -im[i];
  fft(re, im);
  for (let i = 0; i < n; i++) {
    re[i] /= n;
    im[i] = -im[i] / n;
  }
}

export function hannWindow(n: number): Float32Array {
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  return w;
}

export function blackmanWindow(n: number): Float32Array {
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (2 * Math.PI * i) / n;
    w[i] = 0.42 - 0.5 * Math.cos(x) + 0.08 * Math.cos(2 * x);
  }
  return w;
}

/* ------------------------------------------------------------------ */
/* Biquad filters (RBJ cookbook)                                       */
/* ------------------------------------------------------------------ */

export type BiquadType = "lowpass" | "highpass" | "peaking" | "lowshelf" | "highshelf" | "notch";

export type BiquadCoeffs = {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
};

export function biquadCoeffs(
  type: BiquadType,
  freq: number,
  sampleRate: number,
  Q = 0.7071,
  gainDb = 0
): BiquadCoeffs {
  const nyq = sampleRate * 0.5;
  const f = clamp(freq, 10, nyq * 0.98);
  const w0 = (2 * Math.PI * f) / sampleRate;
  const cosW = Math.cos(w0);
  const sinW = Math.sin(w0);
  const alpha = sinW / (2 * Math.max(0.0001, Q));
  const A = Math.pow(10, gainDb / 40);

  let b0 = 1;
  let b1 = 0;
  let b2 = 0;
  let a0 = 1;
  let a1 = 0;
  let a2 = 0;

  switch (type) {
    case "lowpass":
      b0 = (1 - cosW) / 2;
      b1 = 1 - cosW;
      b2 = (1 - cosW) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
      break;
    case "highpass":
      b0 = (1 + cosW) / 2;
      b1 = -(1 + cosW);
      b2 = (1 + cosW) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
      break;
    case "peaking":
      b0 = 1 + alpha * A;
      b1 = -2 * cosW;
      b2 = 1 - alpha * A;
      a0 = 1 + alpha / A;
      a1 = -2 * cosW;
      a2 = 1 - alpha / A;
      break;
    case "notch":
      b0 = 1;
      b1 = -2 * cosW;
      b2 = 1;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
      break;
    case "lowshelf": {
      const beta = 2 * Math.sqrt(A) * alpha;
      b0 = A * (A + 1 - (A - 1) * cosW + beta);
      b1 = 2 * A * (A - 1 - (A + 1) * cosW);
      b2 = A * (A + 1 - (A - 1) * cosW - beta);
      a0 = A + 1 + (A - 1) * cosW + beta;
      a1 = -2 * (A - 1 + (A + 1) * cosW);
      a2 = A + 1 + (A - 1) * cosW - beta;
      break;
    }
    case "highshelf": {
      const beta = 2 * Math.sqrt(A) * alpha;
      b0 = A * (A + 1 + (A - 1) * cosW + beta);
      b1 = -2 * A * (A - 1 + (A + 1) * cosW);
      b2 = A * (A + 1 + (A - 1) * cosW - beta);
      a0 = A + 1 - (A - 1) * cosW + beta;
      a1 = 2 * (A - 1 - (A + 1) * cosW);
      a2 = A + 1 - (A - 1) * cosW - beta;
      break;
    }
  }

  return {
    b0: b0 / a0,
    b1: b1 / a0,
    b2: b2 / a0,
    a1: a1 / a0,
    a2: a2 / a0,
  };
}

export function applyBiquad(data: Float32Array, c: BiquadCoeffs): void {
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < data.length; i++) {
    const x = data[i];
    const y = c.b0 * x + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    data[i] = y;
  }
}

export function applyBiquadBuffer(
  buffer: AudioBuffer,
  type: BiquadType,
  freq: number,
  Q = 0.7071,
  gainDb = 0
): void {
  const c = biquadCoeffs(type, freq, buffer.sampleRate, Q, gainDb);
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    applyBiquad(buffer.getChannelData(ch), c);
  }
}

/* ------------------------------------------------------------------ */
/* Metering helpers                                                    */
/* ------------------------------------------------------------------ */

export function peakOf(buffer: AudioBuffer): number {
  let peak = 0;
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < data.length; i++) {
      const v = Math.abs(data[i]);
      if (v > peak) peak = v;
    }
  }
  return peak;
}

export function peakDbOf(buffer: AudioBuffer): number {
  return gainToDb(peakOf(buffer));
}

export function rmsOf(buffer: AudioBuffer): number {
  let sum = 0;
  let count = 0;
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
    count += data.length;
  }
  return count > 0 ? Math.sqrt(sum / count) : 0;
}

export function applyGainDb(buffer: AudioBuffer, db: number): void {
  const g = dbToGain(db);
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < data.length; i++) data[i] *= g;
  }
}

/**
 * Linked look-ahead peak limiter. Computes one gain envelope for all channels
 * so the stereo image never shifts while limiting.
 */
export function limitBuffer(
  buffer: AudioBuffer,
  ceilingDb = -1,
  lookaheadMs = 5,
  releaseMs = 120
): void {
  const sr = buffer.sampleRate;
  const len = buffer.length;
  if (len === 0) return;
  const channels = buffer.numberOfChannels;
  const ceiling = dbToGain(ceilingDb);
  const look = Math.max(1, Math.round((lookaheadMs / 1000) * sr));
  const attackCoef = Math.exp(-1 / Math.max(1, sr * 0.0006));
  const releaseCoef = Math.exp(-1 / Math.max(1, (sr * releaseMs) / 1000));
  const gains = new Float32Array(len + look);
  const chans = Array.from({ length: channels }, (_, c) => buffer.getChannelData(c));

  let env = 1;
  for (let i = 0; i < len + look; i++) {
    let peak = 0;
    if (i < len) {
      for (let c = 0; c < channels; c++) {
        const v = Math.abs(chans[c][i]);
        if (v > peak) peak = v;
      }
    }
    const need = peak > ceiling ? ceiling / peak : 1;
    if (need < env) env = need + (env - need) * attackCoef;
    else env = need + (env - need) * releaseCoef;
    gains[i] = env;
  }

  for (let c = 0; c < channels; c++) {
    const data = chans[c];
    for (let i = 0; i < len; i++) {
      const v = data[i] * gains[i + look];
      data[i] = v > ceiling ? ceiling : v < -ceiling ? -ceiling : v;
    }
  }
}

/* ------------------------------------------------------------------ */
/* Mid / side                                                          */
/* ------------------------------------------------------------------ */

export function midSide(
  buffer: AudioBuffer
): { mid: Float32Array; side: Float32Array } {
  const len = buffer.length;
  const L = buffer.getChannelData(0);
  const R = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : L;
  const mid = new Float32Array(len);
  const side = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    mid[i] = (L[i] + R[i]) * 0.5;
    side[i] = (L[i] - R[i]) * 0.5;
  }
  return { mid, side };
}

export function setMidSide(buffer: AudioBuffer, mid: Float32Array, side: Float32Array): void {
  const L = buffer.getChannelData(0);
  const R = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : L;
  const len = Math.min(buffer.length, mid.length, side.length);
  for (let i = 0; i < len; i++) {
    L[i] = mid[i] + side[i];
    if (buffer.numberOfChannels > 1) R[i] = mid[i] - side[i];
  }
}

export function fadeEdges(buffer: AudioBuffer, seconds = 0.004): void {
  const n = Math.max(1, Math.floor(buffer.sampleRate * seconds));
  const len = buffer.length;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < n && i < len; i++) {
      const g = i / n;
      d[i] *= g;
      d[len - 1 - i] *= g;
    }
  }
}
