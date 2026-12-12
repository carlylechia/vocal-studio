"use client";

import { clamp, fft, gainToDb, hannWindow, ifft, yieldToUI } from "../dsp";
import type { DrumKind, NoteEvent, PerformanceAnalysis } from "./types";
import { estimateKey, snapToKey } from "./theory";

type Frame = {
  time: number;
  energy: number;
  low: number;
  mid: number;
  high: number;
  flux: number;
};

function mixToMono(buffer: AudioBuffer): Float32Array {
  const len = buffer.length;
  const channels = buffer.numberOfChannels;
  const out = new Float32Array(len);
  if (channels === 1) {
    out.set(buffer.getChannelData(0));
    return out;
  }
  const a = buffer.getChannelData(0);
  const b = buffer.getChannelData(1);
  for (let i = 0; i < len; i++) out[i] = (a[i] + b[i]) * 0.5;
  return out;
}

function frameFeatures(mono: Float32Array, sr: number, onProgress?: (p: number) => void): Frame[] {
  const n = 1024;
  const hop = 512;
  const win = hannWindow(n);
  const half = n / 2 + 1;
  const frames: Frame[] = [];
  const re = new Float32Array(n);
  const im = new Float32Array(n);
  const prevMag = new Float32Array(half);
  const mag = new Float32Array(half);
  const binHz = sr / n;
  let prevEnergy = 0;

  for (let off = 0; off + n <= mono.length; off += hop) {
    for (let i = 0; i < n; i++) {
      re[i] = mono[off + i] * win[i];
      im[i] = 0;
    }
    fft(re, im);
    let energy = 0;
    let low = 0;
    let mid = 0;
    let high = 0;
    let flux = 0;
    for (let k = 1; k < half; k++) {
      const m = Math.hypot(re[k], im[k]);
      mag[k] = m;
      const p = m * m;
      energy += p;
      const hz = k * binHz;
      if (hz < 180) low += p;
      else if (hz < 2500) mid += p;
      else if (hz < 12000) high += p;
      if (m > prevMag[k]) flux += m - prevMag[k];
      prevMag[k] = m;
    }
    const rms = Math.sqrt(energy / Math.max(1, n));
    // A little energy-rise term catches soft hums that a pure spectral flux misses.
    const rise = prevEnergy > 1e-9 ? Math.max(0, rms - prevEnergy) / prevEnergy : 0;
    frames.push({
      time: off / sr,
      energy: rms,
      low,
      mid,
      high,
      flux: flux / Math.max(1, n) + rise * 0.08,
    });
    prevEnergy = rms;
    if (frames.length % 64 === 0) {
      onProgress?.(Math.min(0.55, (off / Math.max(1, mono.length)) * 0.55));
    }
  }
  return frames;
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * p)))];
}

function detectOnsets(frames: Frame[], hopSeconds: number): { time: number; strength: number; kind: DrumKind }[] {
  if (frames.length === 0) return [];
  const strengths = frames.map((f) => f.flux);
  const mean = strengths.reduce((a, b) => a + b, 0) / strengths.length;
  const variance = strengths.reduce((a, b) => a + (b - mean) * (b - mean), 0) / strengths.length;
  const std = Math.sqrt(Math.max(0, variance));
  const floor = percentile(strengths, 0.55);
  const threshold = Math.max(floor, mean + std * 0.9);
  const peak = Math.max(...strengths, 1e-9);
  const minGapFrames = Math.max(1, Math.round(0.075 / hopSeconds));
  const raw: { index: number; strength: number }[] = [];

  for (let i = 1; i < frames.length - 1; i++) {
    if (frames[i].flux < threshold) continue;
    if (frames[i].flux < frames[i - 1].flux || frames[i].flux < frames[i + 1].flux) continue;
    if (raw.length > 0 && i - raw[raw.length - 1].index < minGapFrames) {
      if (frames[i].flux > frames[raw[raw.length - 1].index].flux) raw[raw.length - 1] = { index: i, strength: frames[i].flux };
      continue;
    }
    raw.push({ index: i, strength: frames[i].flux });
  }

  return raw.map(({ index, strength }) => {
    const f = frames[index];
    const total = f.low + f.mid + f.high + 1e-12;
    const low = f.low / total;
    const high = f.high / total;
    const mid = f.mid / total;
    let kind: DrumKind = "snare";
    if (low > 0.52 && f.low > f.mid * 0.8) kind = "kick";
    else if (high > 0.52 && high > mid * 0.9) kind = "hat";
    else if (mid > 0.55) kind = "snare";
    else if (low > 0.4) kind = "kick";
    else if (high > 0.38) kind = "hat";
    return {
      time: f.time,
      strength: clamp(strength / peak, 0.05, 1),
      kind,
    };
  });
}

function estimateTempo(
  frames: Frame[],
  hopSeconds: number
): { bpm: number; confidence: number; beatOffset: number } {
  if (frames.length < 8) return { bpm: 96, confidence: 0, beatOffset: 0 };
  const onset = frames.map((f) => f.flux);
  const mean = onset.reduce((a, b) => a + b, 0) / onset.length;
  const centred = onset.map((v) => Math.max(0, v - mean));
  const minLag = Math.max(2, Math.round(0.28 / hopSeconds)); // 214 bpm
  const maxLag = Math.min(centred.length - 2, Math.round(1.15 / hopSeconds)); // 52 bpm
  let bestLag = minLag;
  let bestScore = -Infinity;
  let second = -Infinity;

  for (let lag = minLag; lag <= maxLag; lag++) {
    let score = 0;
    for (let i = lag; i < centred.length; i++) score += centred[i] * centred[i - lag];
    score /= centred.length - lag;
    // Prefer a musical range, but let the performance decide.
    const bpm = 60 / (lag * hopSeconds);
    const preference = Math.exp(-Math.pow(Math.log2(bpm / 104) / 1.15, 2));
    score *= 0.55 + 0.45 * preference;
    if (score > bestScore) {
      second = bestScore;
      bestScore = score;
      bestLag = lag;
    } else if (score > second) second = score;
  }

  let bpm = 60 / (bestLag * hopSeconds);
  while (bpm < 70) bpm *= 2;
  while (bpm > 180) bpm /= 2;
  const confidence = bestScore > 1e-12 ? clamp((bestScore - Math.max(0, second)) / bestScore, 0, 1) : 0;

  // Phase: align the beat grid to the strongest onsets.
  const beatDur = 60 / bpm;
  const step = Math.max(1, Math.round(0.01 / hopSeconds));
  let bestOffset = 0;
  let bestPhase = -Infinity;
  for (let offsetFrame = 0; offsetFrame < Math.round(beatDur / hopSeconds); offsetFrame += step) {
    let sum = 0;
    for (let i = offsetFrame; i < frames.length; i += Math.max(1, Math.round(beatDur / hopSeconds))) {
      sum += frames[i].flux;
    }
    if (sum > bestPhase) {
      bestPhase = sum;
      bestOffset = offsetFrame * hopSeconds;
    }
  }

  return { bpm: Math.round(bpm * 10) / 10, confidence, beatOffset: bestOffset };
}

/** Fast autocorrelation pitch track, run on a mono signal. */
function detectMelody(
  mono: Float32Array,
  sr: number,
  snap: { root: number; mode: "major" | "minor" } | null,
  onProgress?: (p: number) => void
): { notes: NoteEvent[]; pitchedRatio: number } {
  const decim = Math.max(1, Math.round(sr / 8000));
  const sr2 = sr / decim;
  const len = Math.floor(mono.length / decim);
  if (len < 1024) return { notes: [], pitchedRatio: 0 };
  const down = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    let v = 0;
    for (let d = 0; d < decim; d++) v += mono[i * decim + d] || 0;
    down[i] = v / decim;
  }

  const frameSize = 1024;
  const hop = 256;
  const fftSize = 2048;
  const tauMin = Math.max(4, Math.floor(sr2 / 1000));
  const tauMax = Math.min(500, Math.floor(sr2 / 65));
  const frames: { time: number; midi: number; clarity: number; rms: number }[] = [];
  const re = new Float32Array(fftSize);
  const im = new Float32Array(fftSize);
  const prefix = new Float64Array(frameSize + 1);
  const centre = new Float32Array(frameSize);

  for (let off = 0; off + frameSize <= len; off += hop) {
    let mean = 0;
    for (let i = 0; i < frameSize; i++) mean += down[off + i];
    mean /= frameSize;
    let energy = 0;
    prefix[0] = 0;
    for (let i = 0; i < frameSize; i++) {
      const v = down[off + i] - mean;
      centre[i] = v;
      energy += v * v;
      prefix[i + 1] = energy;
    }
    const rms = Math.sqrt(energy / frameSize);
    if (rms < 0.0035) {
      frames.push({ time: off / sr2, midi: 0, clarity: 0, rms });
      continue;
    }

    // Autocorrelation in one FFT: R(tau) = IFFT(|FFT(x)|^2).
    re.fill(0);
    im.fill(0);
    re.set(centre);
    fft(re, im);
    for (let k = 0; k < fftSize; k++) {
      const p = re[k] * re[k] + im[k] * im[k];
      re[k] = p;
      im[k] = 0;
    }
    ifft(re, im);
    const ac = re;

    // Normalised square difference (NSDF) over the useful lag range.
    let bestTau = -1;
    let bestVal = 0;
    const val = (tau: number) => {
      const limit = frameSize - tau;
      const denom = prefix[limit] + (prefix[frameSize] - prefix[tau]);
      return denom > 1e-9 ? (2 * ac[tau]) / denom : 0;
    };
    for (let tau = tauMin; tau <= tauMax; tau++) {
      const v = val(tau);
      if (v > bestVal) {
        bestVal = v;
        bestTau = tau;
      }
    }
    // Prefer the true fundamental over a half-period octave jump.
    if (bestTau > 0) {
      while (bestTau * 2 <= tauMax && val(bestTau * 2) >= bestVal * 0.9) {
        bestTau *= 2;
        bestVal = val(bestTau);
      }
    }
    if (bestTau < 0 || bestVal < 0.38) {
      frames.push({ time: off / sr2, midi: 0, clarity: bestVal, rms });
      continue;
    }
    const v0 = bestTau > tauMin ? val(bestTau - 1) : bestVal;
    const v2 = bestTau < tauMax ? val(bestTau + 1) : bestVal;
    const denom = v0 - 2 * bestVal + v2;
    const delta = Math.abs(denom) > 1e-9 ? (0.5 * (v0 - v2)) / denom : 0;
    const freq = sr2 / Math.max(1, bestTau + Math.max(-0.5, Math.min(0.5, delta)));
    const midi = freq > 0 ? Math.round(69 + 12 * Math.log2(freq / 440)) : 0;
    frames.push({ time: off / sr2, midi: midi >= 24 && midi <= 108 ? midi : 0, clarity: bestVal, rms });
    if (frames.length % 96 === 0) onProgress?.(0.55 + Math.min(0.35, (off / len) * 0.35));
  }

  // Median-filter the pitch track to remove octave jumps and glitches.
  const cleaned = frames.map((f) => f.midi);
  for (let i = 1; i < frames.length - 1; i++) {
    const a = frames[i - 1].midi;
    const b = frames[i].midi;
    const c = frames[i + 1].midi;
    if (a > 0 && b > 0 && c > 0) {
      const sorted = [a, b, c].sort((x, y) => x - y);
      cleaned[i] = sorted[1];
    }
  }

  const frameDur = hop / sr2;
  const notes: NoteEvent[] = [];
  let cur: { midi: number; start: number; end: number; clarity: number; rms: number } | null = null;
  const push = () => {
    if (!cur) return;
    if (cur.end - cur.start >= 0.09 && cur.clarity >= 0.45) {
      notes.push({
        time: cur.start,
        duration: Math.max(0.09, cur.end - cur.start),
        midi: snap ? snapToKey(cur.midi, snap.root, snap.mode) : cur.midi,
        velocity: clamp(0.4 + cur.rms * 18, 0.35, 1),
      });
    }
  };
  for (let i = 0; i < frames.length; i++) {
    const midi = cleaned[i];
    if (midi <= 0) {
      push();
      cur = null;
      continue;
    }
    if (cur && Math.abs(midi - cur.midi) <= 0 && frames[i].clarity >= 0.42) {
      cur.end = frames[i].time + frameDur;
      cur.clarity = Math.max(cur.clarity, frames[i].clarity);
      cur.rms = Math.max(cur.rms, frames[i].rms);
    } else {
      push();
      cur = { midi, start: frames[i].time, end: frames[i].time + frameDur, clarity: frames[i].clarity, rms: frames[i].rms };
    }
  }
  push();

  const voiced = frames.filter((f) => f.midi > 0).length;
  return { notes, pitchedRatio: frames.length > 0 ? voiced / frames.length : 0 };
}

export async function analyzePerformance(
  buffer: AudioBuffer,
  onProgress?: (p: number) => void
): Promise<PerformanceAnalysis> {
  const t0 = performance.now();
  const mono = mixToMono(buffer);
  const sr = buffer.sampleRate;
  onProgress?.(0.03);
  const frames = frameFeatures(mono, sr, onProgress);
  await yieldToUI();
  onProgress?.(0.6);
  const hopSeconds = 512 / sr;
  const onsets = detectOnsets(frames, hopSeconds);
  const tempo = estimateTempo(frames, hopSeconds);
  onProgress?.(0.68);

  // Detect the raw contour once, estimate the key from that pitch histogram,
  // then snap the same notes to the key. This avoids a second expensive pass.
  const melodyPass = detectMelody(mono, sr, null, onProgress);
  const weights = new Array(12).fill(0);
  for (const n of melodyPass.notes) {
    weights[((n.midi % 12) + 12) % 12] += n.duration;
  }
  const key =
    weights.some((w) => w > 0) && melodyPass.pitchedRatio > 0.06
      ? estimateKey(weights)
      : { root: 9, mode: "minor" as const, confidence: 0.2 };
  const melody = melodyPass.notes.map((n) => ({
    ...n,
    midi: snapToKey(n.midi, key.root, key.mode),
  }));

  onProgress?.(0.94);
  let peak = 0;
  let sum = 0;
  for (let i = 0; i < mono.length; i += 2) {
    const v = Math.abs(mono[i]);
    if (v > peak) peak = v;
    sum += mono[i] * mono[i];
  }
  const rms = Math.sqrt(sum / Math.max(1, mono.length / 2));
  const block = Math.max(1, Math.floor(sr * 0.05));
  const levels: number[] = [];
  for (let start = 0; start + block <= mono.length; start += block) {
    let s = 0;
    for (let i = start; i < start + block; i++) s += mono[i] * mono[i];
    levels.push(Math.sqrt(s / block));
  }
  levels.sort((a, b) => a - b);
  const noiseFloor = levels.length ? gainToDb(levels[Math.floor(levels.length * 0.1)] ?? 0) : -Infinity;
  const loudP = levels.length ? levels[Math.floor(levels.length * 0.92)] ?? 0 : 0;
  const dynamicRangeDb = Math.max(0, gainToDb(loudP) - noiseFloor);
  const bpm = clamp(tempo.bpm || 96, 55, 190);
  const std = Math.round((performance.now() - t0) / 10) / 100;

  const notes: string[] = [];
  notes.push(
    `${onsets.length} onsets mapped · ${Math.round(onsets.filter((o) => o.kind === "kick").length)} kick, ${Math.round(
      onsets.filter((o) => o.kind === "snare").length
    )} snare, ${Math.round(onsets.filter((o) => o.kind === "hat").length)} hat.`
  );
  notes.push(
    tempo.confidence > 0.18
      ? `Tempo locked at ${Math.round(bpm)} BPM from the performance (${Math.round(tempo.confidence * 100)}% confidence).`
      : `Tempo estimated at ${Math.round(bpm)} BPM — the producer will lock it to the grid.`
  );
  notes.push(
    melody.length > 0
      ? `Melodic contour found: ${melody.length} phrases in ${key.root} ${key.mode}, snapped to key.`
      : `No reliable pitched contour — the producer will write an original topline from the groove.`
  );
  notes.push(`Analysis took ${std}s on this device.`);

  onProgress?.(1);
  return {
    duration: buffer.duration,
    sampleRate: sr,
    mono,
    bpm,
    bpmConfidence: tempo.confidence,
    beatOffset: tempo.beatOffset,
    keyRoot: key.root,
    keyMode: key.mode,
    keyConfidence: key.confidence,
    onsets,
    melody,
    pitchedRatio: melodyPass.pitchedRatio,
    dynamicRangeDb,
    noiseFloorDb: noiseFloor,
    peakDb: gainToDb(peak),
    notes,
  };
}
