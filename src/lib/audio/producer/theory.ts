"use client";

export const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;

export const MAJOR_SCALE = [0, 2, 4, 5, 7, 9, 11] as const;
export const MINOR_SCALE = [0, 2, 3, 5, 7, 8, 10] as const;
export const HARMONIC_MINOR = [0, 2, 3, 5, 7, 8, 11] as const;

export type ChordQuality =
  | "maj"
  | "min"
  | "dim"
  | "sus2"
  | "sus4"
  | "maj7"
  | "min7"
  | "dom7"
  | "maj9"
  | "min9"
  | "add9";

export type ChordSpec = { degree: number; quality: ChordQuality };

const QUALITY_INTERVALS: Record<ChordQuality, number[]> = {
  maj: [0, 4, 7],
  min: [0, 3, 7],
  dim: [0, 3, 6],
  sus2: [0, 2, 7],
  sus4: [0, 5, 7],
  maj7: [0, 4, 7, 11],
  min7: [0, 3, 7, 10],
  dom7: [0, 4, 7, 10],
  maj9: [0, 4, 7, 11, 14],
  min9: [0, 3, 7, 10, 14],
  add9: [0, 4, 7, 14],
};

export const CHORD_LABELS: Record<ChordQuality, string> = {
  maj: "",
  min: "m",
  dim: "dim",
  sus2: "sus2",
  sus4: "sus4",
  maj7: "maj7",
  min7: "m7",
  dom7: "7",
  maj9: "maj9",
  min9: "m9",
  add9: "add9",
};

export function scaleFor(mode: "major" | "minor"): readonly number[] {
  return mode === "major" ? MAJOR_SCALE : MINOR_SCALE;
}

/** Diatonic quality for a scale degree, with style-friendly 7th/9th colours. */
export function diatonicQuality(mode: "major" | "minor", degree: number, colour = 0): ChordQuality {
  const d = ((degree % 7) + 7) % 7;
  const majorQualities: ChordQuality[] = ["maj", "min", "min", "maj", "maj", "min", "dim"];
  const minorQualities: ChordQuality[] = ["min", "dim", "maj", "min", "min", "maj", "maj"];
  const base = (mode === "major" ? majorQualities : minorQualities)[d];
  if (colour <= 0) return base;
  if (base === "dim") return "dim";
  if (base === "maj") return colour > 1 ? "maj9" : "maj7";
  if (base === "min") return colour > 1 ? "min9" : "min7";
  return base;
}

export function chordMidi(
  rootPc: number,
  quality: ChordQuality,
  octave = 4,
  inversion = 0,
  spread = 0
): number[] {
  const base = 12 * (octave + 1) + rootPc;
  const intervals = QUALITY_INTERVALS[quality].slice();
  let notes = intervals.map((i) => base + i);
  const inv = ((inversion % notes.length) + notes.length) % notes.length;
  for (let i = 0; i < inv; i++) notes[i] += 12;
  notes = notes.map((n) => n + spread);
  return notes.sort((a, b) => a - b);
}

export function chordLabel(rootPc: number, quality: ChordQuality): string {
  return NOTE_NAMES[((rootPc % 12) + 12) % 12] + CHORD_LABELS[quality];
}

export function keyLabel(rootPc: number, mode: "major" | "minor"): string {
  return `${NOTE_NAMES[((rootPc % 12) + 12) % 12]} ${mode === "major" ? "major" : "minor"}`;
}

/** Pick the inversion closest to the previous voicing (smooth voice leading). */
export function voiceChord(
  rootPc: number,
  quality: ChordQuality,
  prev: number[] | null,
  octave = 4,
  spread = 0
): number[] {
  let best: number[] = chordMidi(rootPc, quality, octave, 0, spread);
  if (!prev || prev.length === 0) return best;
  const centre = prev.reduce((a, b) => a + b, 0) / prev.length;
  let bestDist = Infinity;
  for (let inv = 0; inv < 4; inv++) {
    for (const oct of [octave - 1, octave, octave + 1]) {
      const candidate = chordMidi(rootPc, quality, oct, inv, spread);
      const c = candidate.reduce((a, b) => a + b, 0) / candidate.length;
      const dist = Math.abs(c - centre);
      if (dist < bestDist) {
        bestDist = dist;
        best = candidate;
      }
    }
  }
  return best;
}

export function midiToName(midi: number): string {
  return NOTE_NAMES[((Math.round(midi) % 12) + 12) % 12] + (Math.floor(midi / 12) - 1);
}

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** Snap a MIDI note to the nearest note in a key. */
export function snapToKey(midi: number, rootPc: number, mode: "major" | "minor"): number {
  const scale = scaleFor(mode);
  const rel = ((midi - rootPc) % 12 + 12) % 12;
  let best = scale[0];
  let bestDist = 12;
  for (const s of scale) {
    const d = Math.min(Math.abs(s - rel), 12 - Math.abs(s - rel));
    if (d < bestDist) {
      bestDist = d;
      best = s;
    }
  }
  let out = Math.round((midi - rel) / 12) * 12 + rootPc + best;
  if (Math.abs(out - midi) > 6) out += midi > out ? 12 : -12;
  return out;
}

export type Rng = () => number;

export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function pick<T>(rng: Rng, list: readonly T[]): T {
  return list[Math.floor(rng() * list.length) % list.length];
}

export function humanize(rng: Rng, base: number, spreadMs = 7): number {
  return base + ((rng() * 2 - 1) * spreadMs) / 1000;
}

/** Krumhansl-style key profiles. */
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function correlation(a: number[], b: number[]): number {
  const n = a.length;
  const ma = a.reduce((x, y) => x + y, 0) / n;
  const mb = b.reduce((x, y) => x + y, 0) / n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    const x = a[i] - ma;
    const y = b[i] - mb;
    num += x * y;
    da += x * x;
    db += y * y;
  }
  return da > 1e-9 && db > 1e-9 ? num / Math.sqrt(da * db) : 0;
}

export function estimateKey(pitchClassWeights: number[]): {
  root: number;
  mode: "major" | "minor";
  confidence: number;
} {
  let best: { root: number; mode: "major" | "minor"; confidence: number } = {
    root: 0,
    mode: "major",
    confidence: -Infinity,
  };
  const rotatedMajor = new Array(12).fill(0);
  const rotatedMinor = new Array(12).fill(0);
  for (let root = 0; root < 12; root++) {
    for (let i = 0; i < 12; i++) {
      rotatedMajor[i] = MAJOR_PROFILE[((i - root) % 12 + 12) % 12];
      rotatedMinor[i] = MINOR_PROFILE[((i - root) % 12 + 12) % 12];
    }
    const maj = correlation(pitchClassWeights, rotatedMajor);
    const min = correlation(pitchClassWeights, rotatedMinor);
    if (maj > best.confidence) best = { root, mode: "major", confidence: maj };
    if (min > best.confidence) best = { root, mode: "minor", confidence: min };
  }
  return { root: best.root, mode: best.mode, confidence: Math.max(0, Math.min(1, (best.confidence + 1) / 2)) };
}

/** Build a short motif from chord tones plus passing notes in the key. */
export function makeMotif(
  rng: Rng,
  rootPc: number,
  mode: "major" | "minor",
  bars: number,
  beatsPerBar = 4,
  density = 0.6
): { step: number; length: number; degree: number }[] {
  const scale = scaleFor(mode);
  const steps = bars * beatsPerBar * 4; // 16th grid
  const out: { step: number; length: number; degree: number }[] = [];
  let step = 0;
  let degree = Math.floor(rng() * 5) + 1;
  while (step < steps) {
    const breath = rng() < 0.18;
    if (breath) {
      step += 2 + Math.floor(rng() * 3);
      continue;
    }
    const length = rng() < 0.55 ? 1 : rng() < 0.8 ? 2 : 3;
    out.push({ step, length, degree });
    // melodic contour: mostly stepwise, occasional leap
    const move = rng();
    if (move < 0.48) degree += rng() < 0.5 ? 1 : -1;
    else if (move < 0.72) degree += rng() < 0.5 ? 2 : -2;
    else if (move < 0.9) degree += rng() < 0.5 ? 3 : -3;
    degree = Math.max(-4, Math.min(9, degree));
    step += length + (rng() < density ? 0 : 1);
  }
  return out;
}

export function degreeToMidi(degree: number, rootPc: number, mode: "major" | "minor", octave = 5): number {
  const scale = scaleFor(mode);
  const oct = Math.floor(degree / 7);
  const idx = ((degree % 7) + 7) % 7;
  return 12 * (octave + oct + 1) + rootPc + scale[idx];
}
