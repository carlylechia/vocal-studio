"use client";

import {
  applyBiquad,
  biquadCoeffs,
  clamp,
  fft,
  gainToDb,
  hannWindow,
  yieldToUI,
} from "./dsp";

export type AudioAnalysis = {
  duration: number;
  sampleRate: number;
  channels: number;
  peakDb: number;
  truePeakDb: number;
  rmsDb: number;
  crestDb: number;
  integratedLufs: number;
  momentaryMaxLufs: number;
  loudnessRange: number;
  spectral: {
    sub: number;
    bass: number;
    lowMid: number;
    mid: number;
    highMid: number;
    presence: number;
    air: number;
    centroidHz: number;
  };
  stereo: {
    width: number;
    correlation: number;
    sideRatio: number;
  };
  dcOffset: number;
  clippedSamples: number;
  noiseFloorDb: number;
};

export type QuickTrackMetrics = {
  peakDb: number;
  rmsDb: number;
  crestDb: number;
  lowPct: number;
  midPct: number;
  highPct: number;
  centroidHz: number;
};

const BAND_EDGES = [20, 60, 250, 500, 2000, 6000, 10000, 20000] as const;
const BAND_KEYS = ["sub", "bass", "lowMid", "mid", "highMid", "presence", "air"] as const;

function kWeighted(data: Float32Array, sampleRate: number): Float32Array {
  // BS.1770 approximation: high-shelf (+4 dB above 1681 Hz) then 38 Hz HPF.
  const shelf = biquadCoeffs("highshelf", 1681, sampleRate, 0.7071, 4);
  const hp = biquadCoeffs("highpass", 38, sampleRate, 0.5);
  const out = new Float32Array(data.length);
  out.set(data);
  applyBiquad(out, shelf);
  applyBiquad(out, hp);
  return out;
}

function blockPowers(
  buffer: AudioBuffer,
  sampleRate: number,
  blockSeconds = 0.4,
  hopSeconds = 0.1
): number[] {
  const len = buffer.length;
  if (len === 0) return [];
  const block = Math.max(1, Math.floor(blockSeconds * sampleRate));
  const hop = Math.max(1, Math.floor(hopSeconds * sampleRate));
  const channels = buffer.numberOfChannels;
  const filtered = Array.from({ length: channels }, (_, c) =>
    kWeighted(buffer.getChannelData(c), sampleRate)
  );
  const powers: number[] = [];
  for (let start = 0; start + block <= len; start += hop) {
    let sum = 0;
    for (let c = 0; c < channels; c++) {
      const data = filtered[c];
      for (let i = start; i < start + block; i += 4) {
        const v = data[i];
        sum += v * v;
      }
    }
    // correct for the 4x decimation used while summing
    const mean = sum / ((block / 4) * channels);
    powers.push(mean);
  }
  return powers;
}

function lufsFromPower(power: number): number {
  return power > 0 ? -0.691 + 10 * Math.log10(power) : -Infinity;
}

/** Integrated LUFS (BS.1770-style gating). */
export function integratedLufsOf(buffer: AudioBuffer): number {
  const powers = blockPowers(buffer, buffer.sampleRate);
  if (powers.length === 0) {
    // very short clip — fall back to a single 400 ms-equivalent block
    const p = blockPowers(buffer, buffer.sampleRate, Math.max(0.05, buffer.duration), Math.max(0.05, buffer.duration));
    const usable = p.filter((v) => v > 0);
    if (usable.length === 0) return -Infinity;
    return lufsFromPower(usable.reduce((a, b) => a + b, 0) / usable.length);
  }
  const absGated = powers.filter((p) => lufsFromPower(p) > -70);
  if (absGated.length === 0) return -Infinity;
  const absMean = absGated.reduce((a, b) => a + b, 0) / absGated.length;
  const relThreshold = absMean * Math.pow(10, -10 / 10);
  const gated = absGated.filter((p) => p >= relThreshold);
  const use = gated.length > 0 ? gated : absGated;
  return lufsFromPower(use.reduce((a, b) => a + b, 0) / use.length);
}

/** Peak estimate with 4x linear interpolation near the loudest samples. */
export function estimateTruePeakDb(buffer: AudioBuffer): number {
  let peak = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < d.length; i++) {
      const v = Math.abs(d[i]);
      if (v > peak) peak = v;
    }
  }
  if (peak <= 0) return -Infinity;
  const threshold = peak * 0.5;
  let tp = peak;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < d.length - 1; i++) {
      if (Math.abs(d[i]) < threshold && Math.abs(d[i + 1]) < threshold) continue;
      for (let k = 1; k <= 3; k++) {
        const v = Math.abs(d[i] + (d[i + 1] - d[i]) * (k / 4));
        if (v > tp) tp = v;
      }
    }
  }
  return gainToDb(tp);
}

function analyseSpectrum(buffer: AudioBuffer): {
  pct: Record<(typeof BAND_KEYS)[number], number>;
  centroidHz: number;
} {
  const n = 2048;
  const hop = 512;
  const win = hannWindow(n);
  const len = buffer.length;
  const channels = buffer.numberOfChannels;
  const half = n / 2 + 1;
  const power = new Float64Array(half);
  const maxFrames = 320;
  const available = Math.max(1, Math.floor((len - n) / hop) + 1);
  const frames = Math.min(maxFrames, available);
  const re = new Float32Array(n);
  const im = new Float32Array(n);

  for (let f = 0; f < frames; f++) {
    const off = frames > 1 ? Math.floor((f * Math.max(0, len - n)) / (frames - 1)) : 0;
    for (let i = 0; i < n; i++) {
      let v = 0;
      for (let c = 0; c < channels; c++) v += buffer.getChannelData(c)[off + i] || 0;
      re[i] = (v / channels) * win[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 0; k < half; k++) power[k] += re[k] * re[k] + im[k] * im[k];
  }

  const binHz = buffer.sampleRate / n;
  const bands = new Array<number>(BAND_KEYS.length).fill(0);
  let total = 0;
  let weighted = 0;
  for (let k = 1; k < half; k++) {
    const hz = k * binHz;
    if (hz < 20 || hz > 20000) continue;
    const p = power[k];
    total += p;
    weighted += hz * p;
    for (let b = 0; b < BAND_KEYS.length; b++) {
      if (hz >= BAND_EDGES[b] && hz < BAND_EDGES[b + 1]) {
        bands[b] += p;
        break;
      }
    }
  }
  const pct = {} as Record<(typeof BAND_KEYS)[number], number>;
  BAND_KEYS.forEach((key, i) => {
    pct[key] = total > 0 ? bands[i] / total : 0;
  });
  return { pct, centroidHz: total > 0 ? weighted / total : 0 };
}

function noiseFloorDb(buffer: AudioBuffer): number {
  const block = Math.max(1, Math.floor(buffer.sampleRate * 0.05));
  const channels = buffer.numberOfChannels;
  const levels: number[] = [];
  for (let start = 0; start + block <= buffer.length; start += block) {
    let sum = 0;
    for (let c = 0; c < channels; c++) {
      const d = buffer.getChannelData(c);
      for (let i = start; i < start + block; i += 2) sum += d[i] * d[i];
    }
    const rms = Math.sqrt(sum / ((block / 2) * channels));
    levels.push(rms);
  }
  if (levels.length === 0) return -Infinity;
  levels.sort((a, b) => a - b);
  const p10 = levels[Math.floor(levels.length * 0.1)] ?? levels[0];
  return gainToDb(p10);
}

export async function analyzeBuffer(
  buffer: AudioBuffer,
  onProgress?: (p: number) => void
): Promise<AudioAnalysis> {
  const sr = buffer.sampleRate;
  const channels = buffer.numberOfChannels;
  const len = buffer.length;
  let peak = 0;
  let sumSq = 0;
  let count = 0;
  let dcSum = 0;
  let clipped = 0;
  let sumL2 = 0;
  let sumR2 = 0;
  let sumLR = 0;
  let sumMid2 = 0;
  let sumSide2 = 0;

  onProgress?.(0.05);
  for (let c = 0; c < channels; c++) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < len; i++) {
      const v = d[i];
      const a = Math.abs(v);
      if (a > peak) peak = a;
      if (a >= 0.9995) clipped++;
      sumSq += v * v;
      count++;
      if (c === 0) dcSum += v;
    }
    if (c === 0) await yieldToUI();
  }

  const L = buffer.getChannelData(0);
  const R = channels > 1 ? buffer.getChannelData(1) : L;
  const step = Math.max(1, Math.floor(len / 400000));
  for (let i = 0; i < len; i += step) {
    const l = L[i];
    const r = R[i];
    sumL2 += l * l;
    sumR2 += r * r;
    sumLR += l * r;
    const m = (l + r) * 0.5;
    const s = (l - r) * 0.5;
    sumMid2 += m * m;
    sumSide2 += s * s;
  }

  onProgress?.(0.35);
  const integrated = integratedLufsOf(buffer);
  const powers = blockPowers(buffer, sr);
  const blockLufs = powers
    .map(lufsFromPower)
    .filter((v) => Number.isFinite(v) && v > -70)
    .sort((a, b) => a - b);
  const momentaryMax = blockLufs.length ? blockLufs[blockLufs.length - 1] : integrated;
  const p10 = blockLufs.length ? blockLufs[Math.floor(blockLufs.length * 0.1)] : integrated;
  const p95 = blockLufs.length ? blockLufs[Math.floor(blockLufs.length * 0.95)] : integrated;
  const lra = Number.isFinite(p95 - p10) ? Math.max(0, p95 - p10) : 0;

  onProgress?.(0.65);
  const spec = analyseSpectrum(buffer);

  onProgress?.(0.85);
  const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
  const correlation =
    sumL2 > 1e-12 && sumR2 > 1e-12 ? clamp(sumLR / Math.sqrt(sumL2 * sumR2), -1, 1) : 1;
  const width = sumMid2 > 1e-12 ? Math.sqrt(sumSide2 / sumMid2) : 0;

  onProgress?.(1);
  return {
    duration: buffer.duration,
    sampleRate: sr,
    channels,
    peakDb: gainToDb(peak),
    truePeakDb: estimateTruePeakDb(buffer),
    rmsDb: gainToDb(rms),
    crestDb: gainToDb(peak) - gainToDb(rms),
    integratedLufs: integrated,
    momentaryMaxLufs: momentaryMax,
    loudnessRange: lra,
    spectral: { ...spec.pct, centroidHz: spec.centroidHz },
    stereo: { width, correlation, sideRatio: width },
    dcOffset: count > 0 ? Math.abs(dcSum / (count / channels)) : 0,
    clippedSamples: clipped,
    noiseFloorDb: noiseFloorDb(buffer),
  };
}

/** A-weighting power response, so band balance matches what the ear hears. */
function aWeightPower(hz: number): number {
  const f2 = hz * hz;
  const num = 12194 * 12194 * f2 * f2;
  const den =
    (f2 + 20.6 * 20.6) *
    Math.sqrt((f2 + 107.7 * 107.7) * (f2 + 737.9 * 737.9)) *
    (f2 + 12194 * 12194);
  const db = 20 * Math.log10(num / den) + 2.0;
  return Math.pow(10, db / 10);
}

/**
 * Fast per-track metrics used to balance a mix before mastering.
 * `weighting: "a"` reports band balance as perceived (used by the producer),
 * while the default raw balance drives the EQ decisions of the sound engineer.
 */
export function quickTrackMetrics(buffer: AudioBuffer, weighting: "raw" | "a" = "raw"): QuickTrackMetrics {
  const sr = buffer.sampleRate;
  const len = buffer.length;
  const channels = buffer.numberOfChannels;
  const L = buffer.getChannelData(0);
  const R = channels > 1 ? buffer.getChannelData(1) : L;
  let peak = 0;
  let sumSq = 0;
  let count = 0;
  const stride = Math.max(1, Math.floor(len / 600000));
  for (let i = 0; i < len; i += stride) {
    const l = L[i];
    const r = channels > 1 ? R[i] : l;
    const a = Math.max(Math.abs(l), Math.abs(r));
    if (a > peak) peak = a;
    sumSq += l * l + r * r;
    count += 2;
  }
  const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;

  const n = 2048;
  const hop = 1024;
  const win = hannWindow(n);
  const half = n / 2 + 1;
  const power = new Float64Array(half);
  const available = Math.max(1, Math.floor((len - n) / hop) + 1);
  const frames = Math.min(48, available);
  const re = new Float32Array(n);
  const im = new Float32Array(n);
  for (let f = 0; f < frames; f++) {
    const off = frames > 1 ? Math.floor((f * Math.max(0, len - n)) / (frames - 1)) : 0;
    for (let i = 0; i < n; i++) {
      const l = L[off + i] || 0;
      const r = channels > 1 ? R[off + i] || 0 : l;
      re[i] = ((l + r) * 0.5) * win[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 0; k < half; k++) power[k] += re[k] * re[k] + im[k] * im[k];
  }
  const binHz = sr / n;
  let low = 0;
  let mid = 0;
  let high = 0;
  let total = 0;
  let weighted = 0;
  for (let k = 1; k < half; k++) {
    const hz = k * binHz;
    if (hz < 20 || hz > 20000) continue;
    const p = weighting === "a" ? power[k] * aWeightPower(hz) : power[k];
    total += p;
    weighted += hz * p;
    if (hz < 250) low += p;
    else if (hz < 4000) mid += p;
    else high += p;
  }
  return {
    peakDb: gainToDb(peak),
    rmsDb: gainToDb(rms),
    crestDb: gainToDb(peak) - gainToDb(rms),
    lowPct: total > 0 ? low / total : 0,
    midPct: total > 0 ? mid / total : 0,
    highPct: total > 0 ? high / total : 0,
    centroidHz: total > 0 ? weighted / total : 0,
  };
}

export function fmtDb(v: number, digits = 1): string {
  if (!Number.isFinite(v)) return "−∞";
  return `${v > 0 ? "+" : ""}${v.toFixed(digits)}`;
}

export function fmtLufs(v: number): string {
  if (!Number.isFinite(v)) return "−∞";
  return `${v.toFixed(1)} LUFS`;
}
