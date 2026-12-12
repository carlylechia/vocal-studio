"use client";

import type { PlatformId } from "../mastering";
import type { MasterSettings } from "../engine";

export type StyleId =
  | "afrobeats"
  | "amapiano"
  | "trap"
  | "drill"
  | "rnb"
  | "pop"
  | "house"
  | "ballad"
  | "dancehall"
  | "latin";

export type ProducerMood = "dark" | "warm" | "bright" | "nostalgic" | "energetic" | "intimate";

export type ProducerOptions = {
  style: StyleId;
  /** 0 = let the engine decide from the performance / brief. */
  bpm?: number;
  /** 0 = let the engine decide from the performance / brief. */
  bars: number;
  keyRoot?: number; // 0..11, -1/undefined = auto
  keyMode?: "major" | "minor" | "auto";
  swing: number; // 0..1
  energy: number; // 0..1
  /** keep the melodic contour of a hummed take */
  keepMelody: boolean;
  /** add arrangement sections, drops and fills */
  arrangement: boolean;
  /** seed controls the variation. Retrying with a new seed is the "try again" loop. */
  seed: number;
  mood?: ProducerMood;
  /** optional natural-language direction from the artist or the AI agent */
  brief?: string;
  sampleRate?: number;
};

export type DrumKind =
  | "kick"
  | "snare"
  | "clap"
  | "hat"
  | "openhat"
  | "perc"
  | "rim"
  | "crash"
  | "riser"
  | "impact";

export type DrumEvent = {
  time: number;
  kind: DrumKind;
  velocity: number;
  /** optional pitched 808 note (MIDI) */
  note?: number;
  /** slide target for 808 glides */
  slideTo?: number;
};

export type NoteEvent = {
  time: number;
  duration: number;
  midi: number;
  velocity: number;
};

export type BassEvent = {
  time: number;
  duration: number;
  midi: number;
  velocity: number;
  /** legato slide target (808 glide) */
  slideTo?: number;
};

export type FxEvent = {
  time: number;
  kind: "riser" | "impact" | "reverse" | "sweep" | "noise";
  velocity: number;
  duration: number;
};

export type SectionKind = "intro" | "verse" | "pre" | "chorus" | "bridge" | "outro" | "break";

export type Section = {
  kind: SectionKind;
  startBar: number;
  bars: number;
  energy: number;
  /** chord MIDI notes for each bar */
  chords: number[][];
  /** low root note for each bar, used by the bass */
  bassRoots: number[];
  label: string;
};

export type StemName = "drums" | "bass" | "harmony" | "melody" | "fx";

export type Arrangement = {
  style: StyleId;
  styleName: string;
  bpm: number;
  bars: number;
  keyRoot: number;
  keyMode: "major" | "minor";
  keyLabel: string;
  swing: number;
  seed: number;
  duration: number;
  sections: Section[];
  drums: DrumEvent[];
  bass: BassEvent[];
  chords: NoteEvent[];
  melody: NoteEvent[];
  counter: NoteEvent[];
  pads: NoteEvent[];
  fx: FxEvent[];
  notes: string[];
};

export type PerformanceAnalysis = {
  duration: number;
  sampleRate: number;
  mono: Float32Array;
  bpm: number;
  bpmConfidence: number;
  beatOffset: number;
  keyRoot: number;
  keyMode: "major" | "minor";
  keyConfidence: number;
  onsets: { time: number; strength: number; kind: DrumKind }[];
  melody: NoteEvent[];
  pitchedRatio: number;
  dynamicRangeDb: number;
  noiseFloorDb: number;
  peakDb: number;
  notes: string[];
};

export type StemBuffers = {
  mix: AudioBuffer;
  drums: AudioBuffer;
  bass: AudioBuffer;
  harmony: AudioBuffer;
  melody: AudioBuffer;
  fx: AudioBuffer;
};

export type InstrumentalVariant = {
  id: string;
  name: string;
  tagline: string;
  arrangement: Arrangement;
  /** finished, mastered instrumental */
  mix: AudioBuffer;
  /** rendered on demand so multiple takes stay light on memory */
  stems?: StemBuffers;
  analysis: PerformanceAnalysis;
  score: number;
  metrics: {
    lufs: number;
    peakDb: number;
    crestDb: number;
    width: number;
    lowPct: number;
    midPct: number;
    highPct: number;
  };
  createdAt: number;
};

export type ProducerBrief = {
  style: StyleId;
  mood: ProducerMood;
  bpm: number;
  bars: number;
  energy: number;
  keyRoot: number | null;
  keyMode: "major" | "minor" | null;
  notes: string[];
  source: "ai" | "keywords" | "default";
};

export type VocalCandidateMetrics = {
  lufs: number;
  peakDb: number;
  crestDb: number;
  lowPct: number;
  midPct: number;
  highPct: number;
  levelConsistency: number;
  noiseFloorDb: number;
};

export type VocalCandidate = {
  id: string;
  name: string;
  tagline: string;
  preset: string;
  settings: Record<string, number | string>;
  buffer: AudioBuffer;
  metrics: VocalCandidateMetrics;
  score: number;
  notes: string[];
  createdAt: number;
};

export type MasterCandidate = {
  id: string;
  name: string;
  tagline: string;
  platform: PlatformId;
  targetLufs: number;
  ceiling: number;
  width: number;
  saturation: number;
  buffer: AudioBuffer;
  settings: MasterSettings;
  before: { lufs: number; peakDb: number; crestDb: number; width: number };
  after: { lufs: number; peakDb: number; crestDb: number; width: number };
  score: number;
  notes: string[];
  createdAt: number;
};
