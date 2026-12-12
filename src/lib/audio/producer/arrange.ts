"use client";

import {
  chordLabel,
  degreeToMidi,
  diatonicQuality,
  humanize,
  keyLabel,
  makeMotif,
  mulberry32,
  pick,
  scaleFor,
  snapToKey,
  voiceChord,
  type ChordQuality,
  type ChordSpec,
  type Rng,
} from "./theory";
import type {
  Arrangement,
  BassEvent,
  DrumEvent,
  DrumKind,
  FxEvent,
  NoteEvent,
  PerformanceAnalysis,
  ProducerMood,
  ProducerOptions,
  Section,
  SectionKind,
  StyleId,
} from "./types";

type Pattern = number[];

export type StylePreset = {
  id: StyleId;
  name: string;
  tagline: string;
  bpm: number;
  mode: "major" | "minor";
  swing: number;
  kick: Pattern;
  snare: Pattern;
  clap: Pattern;
  hat: Pattern;
  openhat: Pattern;
  perc: Pattern;
  bass: { step: number; len: number; octave?: number; slide?: boolean }[];
  chordRhythm: { step: number; len: number }[];
  pad: boolean;
  arp: "off" | "eighth" | "sixteenth" | "broken";
  colour: "7" | "9" | "triad" | "min7" | "maj7" | "add9";
  bassTone: "808" | "sub" | "pluck" | "log";
  drumBus: "acoustic" | "trap" | "afro" | "house";
  notes: string;
};

const p = (values: number[]): Pattern => {
  const out = new Array(16).fill(0);
  values.forEach((v, i) => (out[i] = v));
  return out;
};

export const STYLE_PRESETS: StylePreset[] = [
  {
    id: "afrobeats",
    name: "Afrobeats",
    tagline: "Rolling percussion, warm low end",
    bpm: 104,
    mode: "minor",
    swing: 0.18,
    kick: p([1, 0, 0, 0, 0, 0, 0.72, 0, 0, 0.9, 0, 0, 0, 0, 0.66, 0]),
    snare: p([0, 0, 0, 0, 0.82, 0, 0, 0, 0, 0, 0, 0, 0.76, 0, 0, 0]),
    clap: p([0, 0, 0, 0, 0.42, 0, 0, 0, 0, 0, 0, 0, 0.38, 0, 0, 0]),
    hat: p([0.5, 0, 0.3, 0, 0.55, 0, 0.32, 0, 0.48, 0, 0.3, 0, 0.54, 0, 0.34, 0]),
    openhat: p([0, 0, 0.2, 0, 0, 0, 0.18, 0, 0, 0, 0.2, 0, 0, 0, 0.18, 0]),
    perc: p([0, 0.22, 0, 0.3, 0, 0.18, 0, 0.28, 0, 0.22, 0, 0.3, 0, 0.18, 0, 0.3]),
    bass: [
      { step: 0, len: 4, octave: -2 },
      { step: 6, len: 2, octave: -2 },
      { step: 10, len: 3, octave: -2 },
      { step: 14, len: 2, octave: -1, slide: true },
    ],
    chordRhythm: [
      { step: 0, len: 3 },
      { step: 6, len: 2 },
      { step: 10, len: 3 },
    ],
    pad: true,
    arp: "broken",
    colour: "7",
    bassTone: "log",
    drumBus: "afro",
    notes: "Live-feeling percussion with a syncopated kick and log-drum bass.",
  },
  {
    id: "amapiano",
    name: "Amapiano",
    tagline: "Log drums, airy keys, deep swing",
    bpm: 112,
    mode: "minor",
    swing: 0.24,
    kick: p([0.95, 0, 0, 0.35, 0, 0, 0.85, 0, 0, 0, 0.9, 0, 0, 0.32, 0.7, 0]),
    snare: p([0, 0, 0, 0, 0.35, 0, 0, 0.22, 0, 0, 0, 0, 0.4, 0, 0, 0]),
    clap: p([0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0, 0, 0, 0.5, 0, 0, 0]),
    hat: p([0.3, 0, 0.2, 0, 0.3, 0, 0.24, 0, 0.3, 0, 0.2, 0, 0.3, 0, 0.24, 0]),
    openhat: p([0, 0, 0.18, 0, 0, 0, 0.18, 0, 0, 0, 0.18, 0, 0, 0, 0.18, 0]),
    perc: p([0, 0.25, 0, 0.18, 0, 0.28, 0, 0.18, 0, 0.25, 0, 0.18, 0, 0.28, 0, 0.18]),
    bass: [
      { step: 0, len: 3, octave: -2 },
      { step: 4, len: 2, octave: -2, slide: true },
      { step: 7, len: 3, octave: -2 },
      { step: 11, len: 2, octave: -1 },
      { step: 14, len: 2, octave: -2, slide: true },
    ],
    chordRhythm: [
      { step: 2, len: 2 },
      { step: 7, len: 3 },
      { step: 12, len: 2 },
    ],
    pad: true,
    arp: "broken",
    colour: "9",
    bassTone: "log",
    drumBus: "afro",
    notes: "Log-drum bass, shaker beds and spacious keys.",
  },
  {
    id: "trap",
    name: "Trap",
    tagline: "Hard 808s, skittering hats",
    bpm: 142,
    mode: "minor",
    swing: 0.02,
    kick: p([1, 0, 0, 0, 0, 0, 0, 0.8, 0, 0, 0.92, 0, 0, 0, 0.7, 0]),
    snare: p([0, 0, 0, 0, 0.9, 0, 0, 0, 0, 0, 0, 0, 0.88, 0, 0, 0]),
    clap: p([0, 0, 0, 0, 0.4, 0, 0, 0, 0, 0, 0, 0, 0.4, 0, 0, 0]),
    hat: p([0.6, 0.18, 0.38, 0.2, 0.55, 0.18, 0.38, 0.2, 0.6, 0.18, 0.38, 0.2, 0.55, 0.18, 0.42, 0.24]),
    openhat: p([0, 0, 0, 0, 0, 0, 0.18, 0, 0, 0, 0, 0, 0, 0, 0.18, 0]),
    perc: p([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.16]),
    bass: [
      { step: 0, len: 4, octave: -2 },
      { step: 7, len: 3, octave: -2, slide: true },
      { step: 10, len: 3, octave: -2 },
      { step: 14, len: 2, octave: -1, slide: true },
    ],
    chordRhythm: [
      { step: 0, len: 4 },
      { step: 8, len: 4 },
    ],
    pad: false,
    arp: "sixteenth",
    colour: "triad",
    bassTone: "808",
    drumBus: "trap",
    notes: "Hard 808 glides, tight snares and 16th-note hat movement.",
  },
  {
    id: "drill",
    name: "Drill",
    tagline: "Sliding 808s, dark minor energy",
    bpm: 140,
    mode: "minor",
    swing: 0.04,
    kick: p([0.95, 0, 0, 0.72, 0, 0, 0, 0, 0.9, 0, 0, 0, 0, 0.62, 0, 0]),
    snare: p([0, 0, 0, 0, 0.88, 0, 0, 0, 0, 0, 0, 0, 0.86, 0, 0, 0.24]),
    clap: p([0, 0, 0, 0, 0.35, 0, 0, 0, 0, 0, 0, 0, 0.35, 0, 0, 0]),
    hat: p([0.55, 0.2, 0.4, 0.2, 0.55, 0.2, 0.4, 0.2, 0.55, 0.2, 0.4, 0.2, 0.55, 0.2, 0.4, 0.24]),
    openhat: p([0, 0, 0, 0, 0, 0, 0.16, 0, 0, 0, 0, 0, 0, 0, 0.16, 0]),
    perc: p([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
    bass: [
      { step: 0, len: 5, octave: -2, slide: true },
      { step: 6, len: 2, octave: -2 },
      { step: 9, len: 4, octave: -1, slide: true },
      { step: 14, len: 2, octave: -2 },
    ],
    chordRhythm: [
      { step: 0, len: 6 },
      { step: 8, len: 5 },
    ],
    pad: false,
    arp: "broken",
    colour: "triad",
    bassTone: "808",
    drumBus: "trap",
    notes: "Sparse kick, sliding 808s and dark melodic loops.",
  },
  {
    id: "rnb",
    name: "R&B",
    tagline: "Silky keys, laid-back pocket",
    bpm: 88,
    mode: "minor",
    swing: 0.16,
    kick: p([1, 0, 0, 0, 0, 0, 0, 0.7, 0, 0, 0.85, 0, 0, 0, 0.55, 0]),
    snare: p([0, 0, 0, 0, 0.78, 0, 0, 0, 0, 0, 0, 0, 0.74, 0, 0, 0.2]),
    clap: p([0, 0, 0, 0, 0.32, 0, 0, 0, 0, 0, 0, 0, 0.32, 0, 0, 0]),
    hat: p([0.35, 0, 0.24, 0, 0.4, 0, 0.24, 0, 0.35, 0, 0.24, 0, 0.4, 0, 0.24, 0]),
    openhat: p([0, 0, 0.15, 0, 0, 0, 0.15, 0, 0, 0, 0.15, 0, 0, 0, 0.15, 0]),
    perc: p([0, 0.14, 0, 0.1, 0, 0.14, 0, 0.1, 0, 0.14, 0, 0.1, 0, 0.14, 0, 0.1]),
    bass: [
      { step: 0, len: 5, octave: -2 },
      { step: 7, len: 3, octave: -2 },
      { step: 11, len: 3, octave: -1 },
    ],
    chordRhythm: [
      { step: 0, len: 7 },
      { step: 8, len: 6 },
    ],
    pad: true,
    arp: "broken",
    colour: "9",
    bassTone: "sub",
    drumBus: "acoustic",
    notes: "Laid-back drums, rich 9th chords and a deep pocket.",
  },
  {
    id: "pop",
    name: "Pop",
    tagline: "Bright, radio-ready lift",
    bpm: 112,
    mode: "major",
    swing: 0.06,
    kick: p([1, 0, 0, 0, 0.85, 0, 0, 0, 1, 0, 0, 0, 0.85, 0, 0, 0]),
    snare: p([0, 0, 0, 0, 0.86, 0, 0, 0, 0, 0, 0, 0, 0.86, 0, 0, 0]),
    clap: p([0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0, 0, 0, 0.5, 0, 0, 0]),
    hat: p([0.45, 0, 0.32, 0, 0.45, 0, 0.32, 0, 0.45, 0, 0.32, 0, 0.45, 0, 0.32, 0]),
    openhat: p([0, 0, 0.2, 0, 0, 0, 0.2, 0, 0, 0, 0.2, 0, 0, 0, 0.2, 0]),
    perc: p([0, 0, 0, 0.18, 0, 0, 0, 0.18, 0, 0, 0, 0.18, 0, 0, 0, 0.18]),
    bass: [
      { step: 0, len: 4, octave: -2 },
      { step: 4, len: 2, octave: -2 },
      { step: 8, len: 4, octave: -2 },
      { step: 12, len: 2, octave: -2 },
    ],
    chordRhythm: [
      { step: 0, len: 4 },
      { step: 8, len: 4 },
    ],
    pad: true,
    arp: "eighth",
    colour: "add9",
    bassTone: "pluck",
    drumBus: "acoustic",
    notes: "Four-square drums, bright keys and a singable top line.",
  },
  {
    id: "house",
    name: "House",
    tagline: "Four-on-the-floor, club lift",
    bpm: 124,
    mode: "minor",
    swing: 0.05,
    kick: p([1, 0, 0, 0, 0.95, 0, 0, 0, 1, 0, 0, 0, 0.95, 0, 0, 0]),
    snare: p([0, 0, 0, 0, 0.3, 0, 0, 0, 0, 0, 0, 0, 0.3, 0, 0, 0]),
    clap: p([0, 0, 0, 0, 0.82, 0, 0, 0, 0, 0, 0, 0, 0.82, 0, 0, 0]),
    hat: p([0.3, 0, 0.2, 0, 0.3, 0, 0.2, 0, 0.3, 0, 0.2, 0, 0.3, 0, 0.2, 0]),
    openhat: p([0, 0, 0.5, 0, 0, 0, 0.5, 0, 0, 0, 0.5, 0, 0, 0, 0.5, 0]),
    perc: p([0, 0.18, 0, 0, 0, 0.18, 0, 0, 0, 0.18, 0, 0, 0, 0.18, 0, 0]),
    bass: [
      { step: 2, len: 2, octave: -2 },
      { step: 6, len: 2, octave: -2 },
      { step: 10, len: 2, octave: -2 },
      { step: 14, len: 2, octave: -2 },
    ],
    chordRhythm: [
      { step: 2, len: 2 },
      { step: 6, len: 2 },
      { step: 10, len: 2 },
      { step: 14, len: 2 },
    ],
    pad: true,
    arp: "sixteenth",
    colour: "min7",
    bassTone: "pluck",
    drumBus: "house",
    notes: "Four-on-the-floor kick, offbeat open hats and a pumping bass.",
  },
  {
    id: "ballad",
    name: "Ballad",
    tagline: "Space, emotion, live feel",
    bpm: 72,
    mode: "major",
    swing: 0.1,
    kick: p([0.9, 0, 0, 0, 0, 0, 0, 0, 0.75, 0, 0, 0, 0, 0, 0.5, 0]),
    snare: p([0, 0, 0, 0, 0.68, 0, 0, 0, 0, 0, 0, 0, 0.64, 0, 0, 0]),
    clap: p([0, 0, 0, 0, 0.18, 0, 0, 0, 0, 0, 0, 0, 0.18, 0, 0, 0]),
    hat: p([0.25, 0, 0, 0, 0.3, 0, 0, 0, 0.25, 0, 0, 0, 0.3, 0, 0, 0]),
    openhat: p([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.1, 0]),
    perc: p([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
    bass: [
      { step: 0, len: 8, octave: -2 },
      { step: 8, len: 7, octave: -2 },
    ],
    chordRhythm: [{ step: 0, len: 15 }],
    pad: true,
    arp: "off",
    colour: "maj7",
    bassTone: "sub",
    drumBus: "acoustic",
    notes: "Room to breathe, wide pads and a vocal-first arrangement.",
  },
  {
    id: "dancehall",
    name: "Dancehall",
    tagline: "Dembow bounce, island energy",
    bpm: 100,
    mode: "minor",
    swing: 0.14,
    kick: p([0.95, 0, 0, 0, 0, 0, 0, 0, 0.9, 0, 0, 0, 0, 0, 0.55, 0]),
    snare: p([0, 0, 0, 0.7, 0, 0, 0.72, 0, 0, 0, 0, 0.7, 0, 0, 0.72, 0]),
    clap: p([0, 0, 0, 0, 0.35, 0, 0, 0, 0, 0, 0, 0, 0.35, 0, 0, 0]),
    hat: p([0.4, 0, 0.3, 0, 0.4, 0, 0.3, 0, 0.4, 0, 0.3, 0, 0.4, 0, 0.3, 0]),
    openhat: p([0, 0, 0, 0.2, 0, 0, 0.2, 0, 0, 0, 0, 0.2, 0, 0, 0.2, 0]),
    perc: p([0, 0.2, 0, 0, 0.16, 0.2, 0, 0, 0, 0.2, 0, 0, 0.16, 0.2, 0, 0]),
    bass: [
      { step: 0, len: 3, octave: -2 },
      { step: 3, len: 2, octave: -2 },
      { step: 8, len: 3, octave: -2 },
      { step: 11, len: 3, octave: -1 },
    ],
    chordRhythm: [
      { step: 0, len: 3 },
      { step: 6, len: 2 },
      { step: 10, len: 3 },
    ],
    pad: true,
    arp: "broken",
    colour: "triad",
    bassTone: "sub",
    drumBus: "afro",
    notes: "Dembow snare, syncopated bass and a sunny top line.",
  },
  {
    id: "latin",
    name: "Latin",
    tagline: "Clave, warmth, movement",
    bpm: 96,
    mode: "minor",
    swing: 0.12,
    kick: p([0.9, 0, 0, 0, 0, 0, 0.6, 0, 0.8, 0, 0, 0, 0, 0, 0.55, 0]),
    snare: p([0, 0, 0, 0.5, 0, 0, 0.55, 0, 0, 0, 0.5, 0, 0, 0, 0, 0.5]),
    clap: p([0, 0, 0, 0, 0.25, 0, 0, 0, 0, 0, 0, 0, 0.25, 0, 0, 0]),
    hat: p([0.35, 0, 0.25, 0, 0.35, 0, 0.25, 0, 0.35, 0, 0.25, 0, 0.35, 0, 0.25, 0]),
    openhat: p([0, 0, 0.16, 0, 0, 0, 0.16, 0, 0, 0, 0.16, 0, 0, 0, 0.16, 0]),
    perc: p([0.4, 0, 0, 0.3, 0, 0, 0.4, 0, 0.3, 0, 0, 0.4, 0, 0, 0.3, 0]),
    bass: [
      { step: 0, len: 3, octave: -2 },
      { step: 6, len: 2, octave: -2 },
      { step: 10, len: 3, octave: -2 },
      { step: 14, len: 2, octave: -1 },
    ],
    chordRhythm: [
      { step: 0, len: 3 },
      { step: 6, len: 2 },
      { step: 10, len: 3 },
    ],
    pad: true,
    arp: "broken",
    colour: "7",
    bassTone: "pluck",
    drumBus: "afro",
    notes: "Clave-based percussion, nylon-key stabs and a warm low end.",
  },
];

export function styleById(id: StyleId): StylePreset {
  return STYLE_PRESETS.find((s) => s.id === id) ?? STYLE_PRESETS[0];
}

const PROGRESSIONS_MINOR: number[][] = [
  [0, 5, 3, 4],
  [0, 3, 5, 4],
  [0, 6, 5, 4],
  [0, 4, 5, 3],
  [0, 2, 5, 4],
  [0, 5, 6, 4],
];
const PROGRESSIONS_MAJOR: number[][] = [
  [0, 4, 5, 3],
  [0, 5, 3, 4],
  [0, 3, 4, 4],
  [0, 5, 2, 6],
  [0, 1, 3, 4],
  [0, 3, 0, 4],
];

function sectionTemplate(bars: number): { kind: SectionKind; bars: number; energy: number; label: string }[] {
  const t = (kind: SectionKind, bars: number, energy: number, label: string) => ({ kind, bars, energy, label });
  let template: { kind: SectionKind; bars: number; energy: number; label: string }[];
  if (bars <= 4) template = [t("verse", Math.max(2, bars - 2), 0.55, "Verse"), t("chorus", 2, 0.9, "Hook")];
  else if (bars <= 8) template = [t("intro", 1, 0.35, "Intro"), t("verse", 3, 0.58, "Verse"), t("chorus", 4, 0.92, "Hook")];
  else if (bars <= 16)
    template = [
      t("intro", 2, 0.35, "Intro"),
      t("verse", 4, 0.58, "Verse"),
      t("pre", 2, 0.72, "Pre"),
      t("chorus", 4, 0.94, "Hook"),
      t("chorus", 4, 0.88, "Hook"),
    ];
  else if (bars <= 32)
    template = [
      t("intro", 3, 0.35, "Intro"),
      t("verse", 5, 0.56, "Verse"),
      t("pre", 2, 0.7, "Pre"),
      t("chorus", 6, 0.94, "Hook"),
      t("verse", 5, 0.6, "Verse 2"),
      t("pre", 2, 0.74, "Pre 2"),
      t("chorus", 6, 0.96, "Hook 2"),
      t("outro", 3, 0.4, "Outro"),
    ];
  else
    template = [
      t("intro", 4, 0.34, "Intro"),
      t("verse", 8, 0.55, "Verse"),
      t("pre", 4, 0.7, "Pre"),
      t("chorus", 8, 0.93, "Hook"),
      t("verse", 8, 0.6, "Verse 2"),
      t("pre", 4, 0.74, "Pre 2"),
      t("chorus", 8, 0.97, "Hook 2"),
      t("bridge", 8, 0.52, "Bridge"),
      t("chorus", 8, 0.98, "Final hook"),
      t("outro", 4, 0.38, "Outro"),
    ];

  // Scale the template to the requested length while keeping at least one bar.
  const total = template.reduce((a, b) => a + b.bars, 0);
  const scaled = template.map((s) => ({ ...s, bars: Math.max(1, Math.round((s.bars / total) * bars)) }));
  let diff = bars - scaled.reduce((a, b) => a + b.bars, 0);
  let i = scaled.length - 1;
  while (diff !== 0 && i >= 0) {
    if (diff > 0) {
      scaled[i].bars += 1;
      diff -= 1;
    } else if (scaled[i].bars > 1) {
      scaled[i].bars -= 1;
      diff += 1;
    }
    i = i === 0 ? scaled.length - 1 : i - 1;
  }
  return scaled;
}

function buildSections(
  bars: number,
  rootPc: number,
  mode: "major" | "minor",
  style: StylePreset,
  rng: Rng,
  energy: number
): Section[] {
  const template = sectionTemplate(bars);
  const progressions = mode === "major" ? PROGRESSIONS_MAJOR : PROGRESSIONS_MINOR;
  const main = pick(rng, progressions);
  const alt = pick(rng, progressions);
  const bridge = pick(rng, progressions);
  const sections: Section[] = [];
  let start = 0;
  let prevVoicing: number[] | null = null;
  for (const s of template) {
    const prog = s.kind === "bridge" ? bridge : s.kind === "verse" && rng() < 0.25 ? alt : main;
    const chords: number[][] = [];
    const bassRoots: number[] = [];
    for (let b = 0; b < s.bars; b++) {
      const degree = prog[b % prog.length];
      const colour = style.colour === "triad" ? 0 : style.colour === "7" || style.colour === "min7" || style.colour === "maj7" ? 1 : 2;
      const quality: ChordQuality = diatonicQuality(mode, degree, colour);
      const chordPc = (rootPc + scaleFor(mode)[((degree % 7) + 7) % 7]) % 12;
      const voicing = voiceChord(chordPc, quality, prevVoicing, s.kind === "chorus" ? 4 : 3, 0);
      prevVoicing = voicing;
      chords.push(voicing);
      bassRoots.push(60 + chordPc);
    }
    sections.push({
      kind: s.kind,
      startBar: start,
      bars: s.bars,
      energy: Math.min(1, Math.max(0.1, s.energy * (0.82 + energy * 0.36))),
      chords,
      bassRoots,
      label: s.label,
    });
    start += s.bars;
  }
  // Keep the total exact if rounding ever drifts.
  if (sections.length > 0) {
    const sum = sections.reduce((a, b) => a + b.bars, 0);
    sections[sections.length - 1].bars += bars - sum;
  }
  return sections;
}

function chorderLabel(rootPc: number, mode: "major" | "minor", degree: number, quality: ChordQuality): string {
  const pc = (rootPc + scaleFor(mode)[((degree % 7) + 7) % 7]) % 12;
  return chordLabel(pc, quality);
}

function addPattern(
  out: DrumEvent[],
  pattern: Pattern,
  kind: DrumKind,
  startTime: number,
  barDur: number,
  stepDur: number,
  swing: number,
  humanizeSec: number,
  rng: Rng,
  energy: number
) {
  for (let step = 0; step < 16; step++) {
    const v = pattern[step];
    if (v <= 0) continue;
    const swung = step % 2 === 1 ? stepDur * swing : 0;
    out.push({
      time: startTime + step * stepDur + swung + humanize(rng, 0, humanizeSec * 1000),
      kind,
      velocity: Math.min(1, v * (0.85 + energy * 0.28) + (rng() - 0.5) * 0.06),
    });
  }
}

function quantizeSourceGroove(
  analysis: PerformanceAnalysis,
  style: StylePreset,
  bars: number,
  bpm: number,
  swing: number,
  rng: Rng
): { pattern: DrumEvent[]; used: boolean } {
  const beatsPerBar = 4;
  const barDur = (60 / bpm) * beatsPerBar;
  const stepDur = barDur / 16;
  if (analysis.onsets.length < 4 || analysis.bpmConfidence < 0.08) return { pattern: [], used: false };
  const usable = analysis.onsets.filter((o) => o.strength > 0.14);
  if (usable.length < 4) return { pattern: [], used: false };

  // Build a one-bar template by folding every detected onset into the bar.
  const folded: DrumEvent[] = [];
  for (const o of usable) {
    const t = o.time;
    const bar = Math.floor(t / barDur);
    const inBar = t - bar * barDur;
    let step = Math.round(inBar / stepDur);
    if (step >= 16) step = 15;
    const swung = step % 2 === 1 ? stepDur * swing : 0;
    folded.push({
      time: step * stepDur + swung,
      kind: o.kind,
      velocity: Math.min(1, 0.5 + o.strength * 0.5),
    });
  }
  // Dedupe per step/kind and keep the strongest.
  const map = new Map<string, DrumEvent>();
  for (const e of folded) {
    const key = `${Math.round((e.time / stepDur) * 2)}:${e.kind}`;
    const prev = map.get(key);
    if (!prev || e.velocity > prev.velocity) map.set(key, e);
  }
  const oneBar = [...map.values()];
  const out: DrumEvent[] = [];
  for (let bar = 0; bar < bars; bar++) {
    for (const e of oneBar) {
      out.push({
        time: bar * barDur + e.time + humanize(rng, 0, 5),
        kind: e.kind,
        velocity: e.velocity * 0.92,
      });
    }
  }
  return { pattern: out, used: out.length >= 4 };
}

export function buildArrangement(
  analysis: PerformanceAnalysis,
  options: ProducerOptions,
  brief?: { style?: StyleId; mood?: ProducerMood; notes?: string[] } | null
): Arrangement {
  const style = styleById(brief?.style ?? options.style);
  const rng = mulberry32((options.seed || 1) * 7919 + style.id.length * 31 + Math.round((options.bpm ?? style.bpm) * 17));
  const bars = Math.max(2, Math.round(options.bars || 16));
  const bpm = Math.round(analysis.bpmConfidence > 0.22 && !options.bpm ? analysis.bpm : options.bpm || style.bpm);
  const mode: "major" | "minor" =
    options.keyMode && options.keyMode !== "auto"
      ? options.keyMode
      : analysis.keyConfidence > 0.28 && analysis.pitchedRatio > 0.05
        ? analysis.keyMode
        : style.mode;
  const keyRoot =
    typeof options.keyRoot === "number" && options.keyRoot >= 0
      ? options.keyRoot
      : analysis.keyConfidence > 0.28 && analysis.pitchedRatio > 0.05
        ? analysis.keyRoot
        : style.mode === "minor"
          ? 9
          : 0;
  const swing = Math.max(0, Math.min(0.45, options.swing ?? style.swing));
  const energy = Math.max(0, Math.min(1, options.energy ?? 0.7));
  const barDur = (60 / bpm) * 4;
  const stepDur = barDur / 16;
  const totalDur = bars * barDur;

  const sections = buildSections(bars, keyRoot, mode, style, rng, energy);
  const drums: DrumEvent[] = [];
  const bass: BassEvent[] = [];
  const chords: NoteEvent[] = [];
  const pads: NoteEvent[] = [];
  const melody: NoteEvent[] = [];
  const counter: NoteEvent[] = [];
  const fx: FxEvent[] = [];
  const notes: string[] = [style.notes];

  // ---- source groove -------------------------------------------------------
  const sourceGroove = options.arrangement
    ? quantizeSourceGroove(analysis, style, bars, bpm, swing, rng)
    : { pattern: [], used: false };
  const userKicks = sourceGroove.pattern.filter((e) => e.kind === "kick");
  const userSnares = sourceGroove.pattern.filter((e) => e.kind === "snare");
  const userHats = sourceGroove.pattern.filter((e) => e.kind === "hat");

  // ---- melody from the hum -------------------------------------------------
  const sourceMelody: NoteEvent[] = [];
  if (options.keepMelody && analysis.melody.length > 0) {
    const beatOffset = analysis.beatOffset % barDur;
    for (const n of analysis.melody) {
      const rel = n.time - beatOffset;
      const bar = Math.floor(rel / barDur + 1e-6);
      if (bar < 0 || bar >= Math.min(8, bars)) continue;
      const inBar = ((rel % barDur) + barDur) % barDur;
      const step = Math.round(inBar / stepDur);
      const snapped = snapToKey(n.midi, keyRoot, mode);
      sourceMelody.push({
        time: bar * barDur + step * stepDur,
        duration: Math.max(stepDur, Math.min(barDur, n.duration * (bpm / Math.max(60, analysis.bpm)))),
        midi: snapped,
        velocity: Math.min(1, n.velocity),
      });
    }
  }
  if (sourceMelody.length > 0) {
    notes.push(`Kept the artist's hummed contour (${sourceMelody.length} notes) and snapped it to ${keyLabel(keyRoot, mode)}.`);
  }

  // ---- chord, bass, pad, melody per section --------------------------------
  let motifSeed = Math.floor(rng() * 100000);
  for (const section of sections) {
    const sectionStart = section.startBar * barDur;
    const isChorus = section.kind === "chorus" || section.kind === "pre";
    const isBreak = section.kind === "bridge" || section.kind === "outro";
    const sectionEnergy = section.energy;
    const drumEnergy = section.kind === "intro" ? 0.4 : section.kind === "outro" ? 0.45 : sectionEnergy;

    // Chords / pads / stabs
    for (let b = 0; b < section.bars; b++) {
      const chord = section.chords[b] ?? section.chords[0] ?? [60, 63, 67];
      const barStart = sectionStart + b * barDur;
      const chLabel = chorderLabel(
        keyRoot,
        mode,
        ((b + section.startBar) % 4) % 7,
        "min7"
      );
      // Pad: sustained, slightly filtered in the intro/verse.
      if (style.pad) {
        pads.push({
          time: barStart,
          duration: barDur * 0.97,
          midi: chord[0] - 12,
          velocity: 0.28 + sectionEnergy * 0.25,
        });
        for (let i = 1; i < chord.length; i++) {
          pads.push({
            time: barStart,
            duration: barDur * 0.97,
            midi: chord[i] - 12,
            velocity: 0.2 + sectionEnergy * 0.22,
          });
        }
      }
      // Keys / stabs
      const rhythm = style.chordRhythm;
      for (const r of rhythm) {
        if (section.kind === "intro" && r.step > 8) continue;
        if (section.kind === "outro" && r.step > 8) continue;
        for (let i = 0; i < chord.length; i++) {
          chords.push({
            time: barStart + r.step * stepDur + (r.step % 2 ? stepDur * swing : 0),
            duration: r.len * stepDur,
            midi: chord[i],
            velocity: (0.28 + sectionEnergy * 0.38) * (i === 0 ? 1 : 0.82),
          });
        }
      }
      // Counter / arp
      if (style.arp !== "off" && (isChorus || section.kind === "verse" || section.kind === "bridge") && b % 2 === 0) {
        const arpStep = style.arp === "sixteenth" ? 16 : style.arp === "eighth" ? 8 : 8;
        const stepLen = barDur / arpStep;
        for (let s = 0; s < arpStep; s++) {
          const idx = (s + b) % chord.length;
          counter.push({
            time: barStart + s * stepLen,
            duration: stepLen * 0.9,
            midi: chord[idx] + 12,
            velocity: 0.16 + sectionEnergy * 0.18,
          });
        }
      }

      // Bass
      for (const bp of style.bass) {
        const bassBase = section.bassRoots[b] ?? chord[0];
        const bassRoot = bassBase + (bp.octave ?? -2) * 12;
        const note = bassRoot;
        const next = style.bass[(style.bass.indexOf(bp) + 1) % style.bass.length];
        const nextRoot = bassBase + (next.octave ?? -2) * 12;
        bass.push({
          time: barStart + bp.step * stepDur + (bp.step % 2 ? stepDur * swing : 0),
          duration: bp.len * stepDur * 0.92,
          midi: note,
          velocity: 0.62 + sectionEnergy * 0.28,
          slideTo: bp.slide ? nextRoot : undefined,
        });
      }
    }

    // Melody / lead
    if (isChorus || section.kind === "verse" || section.kind === "bridge" || section.kind === "outro") {
      const useSource = sourceMelody.length > 0 && (isChorus || section.kind === "verse");
      if (useSource) {
        // Repeat the hummed phrase across the section with a small answer at the end.
        const phraseLen = Math.min(4, Math.max(2, Math.round(sourceMelody[sourceMelody.length - 1].time / barDur) + 1));
        for (let b = 0; b < section.bars; b++) {
          const barStart = sectionStart + b * barDur;
          const phraseBar = b % phraseLen;
          for (const n of sourceMelody) {
            if (Math.floor(n.time / barDur + 1e-6) !== phraseBar) continue;
            const rel = n.time - phraseBar * barDur;
            melody.push({
              time: barStart + rel,
              duration: n.duration,
              midi: n.midi + (section.kind === "chorus" ? 0 : 0),
              velocity: Math.min(1, n.velocity * (0.72 + sectionEnergy * 0.3)),
            });
          }
        }
      } else {
        // Original topline: a 2-bar motif, repeated with slight variation.
        const motif = makeMotif(mulberry32(motifSeed), keyRoot, mode, 2, 4, 0.62);
        const motifBars = 2;
        for (let b = 0; b < section.bars; b++) {
          const barStart = sectionStart + b * barDur;
          for (const m of motif) {
            if (m.step >= motifBars * 16) continue;
            const vary = rng() < 0.16 ? (rng() < 0.5 ? 1 : -1) : 0;
            melody.push({
              time: barStart + m.step * stepDur,
              duration: m.length * stepDur * 0.9,
              midi: degreeToMidi(m.degree + vary, keyRoot, mode, isChorus ? 5 : 4),
              velocity: 0.42 + sectionEnergy * 0.36,
            });
          }
        }
        motifSeed += 101;
      }
    }

    // Drums
    for (let b = 0; b < section.bars; b++) {
      const barStart = sectionStart + b * barDur;
      const lastBar = b === section.bars - 1;
      const fill = lastBar && section.bars >= 4 && section.kind !== "outro" && rng() < 0.55;
      const half = lastBar && section.bars === 2 && rng() < 0.4;

      const add = (pattern: Pattern, kind: DrumKind, source?: DrumEvent[], replace = false) => {
        if (source && source.length) {
          const bar = Math.floor((barStart + 0.001) / barDur) % Math.max(1, Math.ceil(analysis.duration / barDur));
          const slice = source.filter((e) => Math.abs((e.time % barDur) - e.time % barDur) >= 0);
          // The folded source groove is already one bar; use it directly.
          for (const e of source) {
            if (e.time >= barDur) continue;
            outPush(e.time + barStart, kind, e.velocity * (0.7 + drumEnergy * 0.4));
          }
          return;
        }
        if (replace && source && source.length === 0) return;
        for (let step = 0; step < 16; step++) {
          const v = pattern[step];
          if (v <= 0) continue;
          if (section.kind === "intro" && kind !== "kick" && step % 2 === 1) continue;
          if ((fill || half) && step > 11) continue; // leave room for the fill
          const swung = step % 2 === 1 ? stepDur * swing : 0;
          outPush(
            barStart + step * stepDur + swung + humanize(rng, 0, 6),
            kind,
            Math.min(1, v * (0.7 + drumEnergy * 0.45) + (rng() - 0.5) * 0.06)
          );
        }
      };
      const outPush = (time: number, kind: DrumKind, velocity: number) => {
        drums.push({ time, kind, velocity: Math.max(0.05, Math.min(1, velocity)) });
      };

      // Use the source groove for kick/snare/hat when it is reliable, then add
      // style hats and percussion around it.
      add(style.kick, "kick", sourceGroove.used ? userKicks : undefined);
      add(style.snare, "snare", sourceGroove.used ? userSnares : undefined);
      add(style.clap, "clap");
      add(style.hat, "hat", sourceGroove.used && userHats.length > 3 ? userHats : undefined);
      add(style.openhat, "openhat");
      add(style.perc, "perc");

      // Fills and transitions
      if (fill) {
        for (let s = 12; s < 16; s++) {
          outPush(barStart + s * stepDur + (s % 2 ? stepDur * swing : 0), "snare", 0.35 + (s - 12) * 0.13);
        }
      }
      if (lastBar && section.kind === "pre") {
        for (let s = 0; s < 16; s += 2) outPush(barStart + s * stepDur, "hat", 0.2 + (s / 16) * 0.5);
        fx.push({ time: barStart, kind: "riser", velocity: 0.7, duration: barDur });
      }
      if (b === 0 && (section.kind === "chorus" || section.kind === "verse" || section.kind === "bridge")) {
        outPush(barStart, "crash", 0.5);
        fx.push({ time: barStart, kind: "impact", velocity: section.kind === "chorus" ? 0.8 : 0.5, duration: 0.6 });
      }
      if (section.kind === "intro" && b === 0) {
        fx.push({ time: barStart, kind: "sweep", velocity: 0.35, duration: barDur * Math.min(2, section.bars) });
      }
    }
  }

  // De-duplicate simultaneous kick/snare hits from the source + style.
  const cleanDrums = dedupeDrums(drums);
  const cleanBass = dedupeBass(bass);
  const sorted = (arr: { time: number }[]) => arr.sort((a, b) => a.time - b.time);
  sorted(cleanDrums);
  sorted(cleanBass);
  sorted(chords);
  sorted(pads);
  sorted(melody);
  sorted(counter);
  sorted(fx);

  // Humanise velocities once more, and make sure nothing lands after the end.
  for (const d of cleanDrums) d.velocity = Math.max(0.05, Math.min(1, d.velocity));
  const end = totalDur;
  const clip = <T extends { time: number }>(arr: T[]) => arr.filter((e) => e.time >= 0 && e.time < end + 0.001);
  const finalDrums = clip(cleanDrums);
  const finalBass = clip(cleanBass);
  const finalChords = clip(chords);
  const finalPads = clip(pads);
  const finalMelody = clip(melody);
  const finalCounter = clip(counter);
  const finalFx = clip(fx);

  notes.push(`Produced in ${style.name} at ${bpm} BPM in ${keyLabel(keyRoot, mode)}, ${bars} bars.`);
  if (sourceGroove.used) notes.push("The producer locked the drums to the groove you performed.");
  else notes.push("No reliable groove was found, so the producer wrote a style-appropriate pocket.");
  if (brief?.notes?.length) notes.push(...brief.notes.slice(0, 2));

  return {
    style: style.id,
    styleName: style.name,
    bpm,
    bars,
    keyRoot,
    keyMode: mode,
    keyLabel: keyLabel(keyRoot, mode),
    swing,
    seed: options.seed,
    duration: totalDur,
    sections,
    drums: finalDrums,
    bass: finalBass,
    chords: finalChords,
    melody: finalMelody,
    counter: finalCounter,
    pads: finalPads,
    fx: finalFx,
    notes,
  };
}

function dedupeDrums(events: DrumEvent[]): DrumEvent[] {
  const map = new Map<string, DrumEvent>();
  for (const e of events) {
    const key = `${Math.round(e.time * 200)}:${e.kind}`;
    const prev = map.get(key);
    if (!prev || e.velocity > prev.velocity) map.set(key, e);
  }
  return [...map.values()];
}

function dedupeBass(events: BassEvent[]): BassEvent[] {
  const map = new Map<string, BassEvent>();
  for (const e of events) {
    const key = `${Math.round(e.time * 200)}:${e.midi}`;
    const prev = map.get(key);
    if (!prev || e.velocity > prev.velocity) map.set(key, e);
  }
  return [...map.values()];
}
