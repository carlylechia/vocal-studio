"use client";

export type Note = { midi: number; start: number; end: number; freq: number };

// YIN pitch detection for a single frame. Returns frequency in Hz or 0 if unvoiced.
function yinFrame(data: Float32Array, sampleRate: number): number {
  const tauMin = Math.floor(sampleRate / 1000); // ~1000 Hz max
  const tauMax = Math.floor(sampleRate / 60); // ~60 Hz min
  const size = data.length;
  if (size < tauMax * 2) return 0;

  // difference function
  const diff = new Float32Array(tauMax + 1);
  for (let tau = 0; tau <= tauMax; tau++) {
    let sum = 0;
    for (let i = 0; i < tauMax; i++) {
      const delta = data[i] - data[i + tau];
      sum += delta * delta;
    }
    diff[tau] = sum;
  }
  // CMND
  const cmnd = new Float32Array(tauMax + 1);
  cmnd[0] = 1;
  let runningSum = 0;
  for (let tau = 1; tau <= tauMax; tau++) {
    runningSum += diff[tau];
    cmnd[tau] = diff[tau] * tau / (runningSum || 1);
  }
  // absolute threshold
  let tauEstimate = -1;
  const threshold = 0.15;
  for (let tau = tauMin; tau < tauMax; tau++) {
    if (cmnd[tau] < threshold) {
      while (tau + 1 < tauMax && cmnd[tau + 1] < cmnd[tau]) tau++;
      tauEstimate = tau;
      break;
    }
  }
  if (tauEstimate === -1) {
    // fallback: global min
    let minVal = Infinity;
    for (let tau = tauMin; tau < tauMax; tau++) {
      if (cmnd[tau] < minVal) {
        minVal = cmnd[tau];
        tauEstimate = tau;
      }
    }
    if (minVal > 0.5) return 0;
  }
  if (tauEstimate <= 0) return 0;
  // parabolic interpolation
  const t = tauEstimate;
  const better =
    t > 0 && t < tauMax
      ? t + (cmnd[t - 1] - cmnd[t + 1]) / (2 * (2 * cmnd[t] - cmnd[t - 1] - cmnd[t + 1]) || 1) * 0.5
      : t;
  const freq = sampleRate / better;
  if (freq < 60 || freq > 1000) return 0;
  return freq;
}

export function detectPitch(buffer: AudioBuffer): Note[] {
  const sr = buffer.sampleRate;
  const data = buffer.getChannelData(0);
  const frameSize = 2048;
  const hop = 512;
  const frames: { t: number; freq: number; midi: number }[] = [];
  for (let start = 0; start + frameSize < data.length; start += hop) {
    const slice = data.subarray(start, start + frameSize);
    const frame = new Float32Array(slice);
    // remove DC
    let mean = 0;
    for (let i = 0; i < frame.length; i++) mean += frame[i];
    mean /= frame.length;
    for (let i = 0; i < frame.length; i++) frame[i] -= mean;
    const freq = yinFrame(frame, sr);
    const midi = freq > 0 ? Math.round(69 + 12 * Math.log2(freq / 440)) : 0;
    frames.push({ t: start / sr, freq, midi: freq > 0 ? midi : 0 });
  }

  // segment into notes: consecutive frames with same nonzero midi
  const notes: Note[] = [];
  let cur: { midi: number; start: number; end: number; freqSum: number; n: number } | null = null;
  const minFrames = 3;
  for (const f of frames) {
    if (f.midi === 0) {
      if (cur && cur.n >= minFrames) {
        notes.push({ midi: cur.midi, start: cur.start, end: cur.end, freq: cur.freqSum / cur.n });
      }
      cur = null;
      continue;
    }
    if (cur && f.midi === cur.midi) {
      cur.end = f.t + hop / sr;
      cur.freqSum += f.freq;
      cur.n++;
    } else {
      if (cur && cur.n >= minFrames) {
        notes.push({ midi: cur.midi, start: cur.start, end: cur.end, freq: cur.freqSum / cur.n });
      }
      cur = { midi: f.midi, start: f.t, end: f.t + hop / sr, freqSum: f.freq, n: 1 };
    }
  }
  if (cur && cur.n >= minFrames) {
    notes.push({ midi: cur.midi, start: cur.start, end: cur.end, freq: cur.freqSum / cur.n });
  }
  // merge adjacent same-note
  const merged: Note[] = [];
  for (const n of notes) {
    const last = merged[merged.length - 1];
    if (last && last.midi === n.midi && n.start - last.end < 0.08) {
      last.end = n.end;
    } else {
      merged.push({ ...n });
    }
  }
  return merged;
}

export function midiToName(midi: number): string {
  const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const oct = Math.floor(midi / 12) - 1;
  return names[midi % 12] + oct;
}
