"use client";

import { clamp, dbToGain, gainToDb, peakDbOf } from "../dsp";
import { integratedLufsOf, quickTrackMetrics } from "../analysis";
import type { AudioAnalysis } from "../analysis";
import type { MasterSettings } from "../engine";
import {
  applyCreativeProfile,
  deriveMasterProfile,
  finalizeMaster,
  platformById,
  profileToSettings,
  type MasterProfile,
} from "../mastering";
import {
  autoTuneBuffer,
  deEssBuffer,
  exciterBuffer,
  gateBuffer,
  harmonyBuffer,
  levelerBuffer,
  reverbBuffer,
  tremoloBuffer,
  warmthBuffer,
  widenBuffer,
} from "../vocal";
import { chatComplete, hasKey, type Provider } from "@/lib/ai/keys";
import { analyzePerformance } from "./analyze";
import { buildArrangement, styleById } from "./arrange";
import { renderArrangement, instrumentalMetrics, scoreInstrumental } from "./render";
import type {
  Arrangement,
  InstrumentalVariant,
  MasterCandidate,
  PerformanceAnalysis,
  ProducerBrief,
  ProducerMood,
  ProducerOptions,
  StemBuffers,
  StyleId,
  VocalCandidate,
  VocalCandidateMetrics,
} from "./types";

export function cloneBuffer(buffer: AudioBuffer): AudioBuffer {
  const out = new AudioBuffer({
    length: buffer.length,
    numberOfChannels: buffer.numberOfChannels,
    sampleRate: buffer.sampleRate,
  });
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    out.getChannelData(c).set(buffer.getChannelData(c));
  }
  return out;
}

function normalizePeak(buffer: AudioBuffer, targetDb = -1): void {
  const peak = peakDbOf(buffer);
  if (!Number.isFinite(peak)) return;
  const g = dbToGain(targetDb - peak);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < d.length; i++) d[i] *= g;
  }
}

/* --------------------------------------------------------------- briefing */

const STYLE_KEYWORDS: { style: StyleId; words: string[] }[] = [
  { style: "afrobeats", words: ["afro", "afrobeats", "burna", "wizkid", "african", "naija"] },
  { style: "amapiano", words: ["amapiano", "piano", "log drum", "south african", "yanos"] },
  { style: "trap", words: ["trap", "808", "gucci", "migos", "atlanta"] },
  { style: "drill", words: ["drill", "sliding", "brooklyn", "uk drill", "chicago"] },
  { style: "rnb", words: ["rnb", "r&b", "soul", "slow jam", "quiet storm", "sade"] },
  { style: "pop", words: ["pop", "radio", "chart", "commercial", "singalong"] },
  { style: "house", words: ["house", "club", "four on the floor", "edm", "dance"] },
  { style: "ballad", words: ["ballad", "piano", "emotional", "slow", "acoustic"] },
  { style: "dancehall", words: ["dancehall", "dembow", "island", "reggaeton", "caribbean"] },
  { style: "latin", words: ["latin", "clave", "salsa", "bachata", "reggaeton", "spanish"] },
];

const MOOD_KEYWORDS: { mood: ProducerMood; words: string[] }[] = [
  { mood: "dark", words: ["dark", "moody", "night", "sinister", "haunting"] },
  { mood: "warm", words: ["warm", "soulful", "cozy", "analog", "smooth"] },
  { mood: "bright", words: ["bright", "sunny", "happy", "uplifting", "joyful"] },
  { mood: "nostalgic", words: ["nostalgic", "retro", "old school", "throwback", "90s"] },
  { mood: "energetic", words: ["energetic", "hype", "club", "turn up", "powerful"] },
  { mood: "intimate", words: ["intimate", "close", "whisper", "bedroom", "tender"] },
];

export function parseBriefKeywords(
  text: string,
  fallback: { style: StyleId; mood: ProducerMood }
): ProducerBrief {
  const lower = text.toLowerCase();
  let style = fallback.style;
  let mood = fallback.mood;
  for (const s of STYLE_KEYWORDS) if (s.words.some((w) => lower.includes(w))) style = s.style;
  for (const m of MOOD_KEYWORDS) if (m.words.some((w) => lower.includes(w))) mood = m.mood;
  const bpmMatch = lower.match(/(\d{2,3})\s*(bpm|beats)/);
  const bpm = bpmMatch ? clamp(parseInt(bpmMatch[1], 10), 55, 190) : styleById(style).bpm;
  const barsMatch = lower.match(/(\d+)\s*bar/);
  const bars = barsMatch ? clamp(parseInt(barsMatch[1], 10), 4, 64) : 16;
  const energetic = /hype|energy|turn up|club|hard|banger|aggressive/.test(lower);
  const intimate = /soft|intimate|gentle|mellow|chill|sad|cry/.test(lower);
  const energy = energetic ? 0.88 : intimate ? 0.42 : 0.7;
  const notes: string[] = [];
  if (bpmMatch) notes.push(`Locked to ${bpm} BPM from your direction.`);
  const keyMatch = lower.match(/\b([a-g])(#|b)?\s*(minor|major|min|maj)\b/);
  let keyRoot: number | null = null;
  let keyMode: "major" | "minor" | null = null;
  if (keyMatch) {
    const names: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
    let pc = names[keyMatch[1]];
    if (keyMatch[2] === "#") pc = (pc + 1) % 12;
    if (keyMatch[2] === "b") pc = (pc + 11) % 12;
    keyRoot = pc;
    keyMode = keyMatch[3].startsWith("maj") ? "major" : "minor";
    notes.push(`Written in the key you asked for.`);
  }
  return {
    style,
    mood,
    bpm,
    bars,
    energy,
    keyRoot,
    keyMode,
    notes,
    source: text.trim() ? "keywords" : "default",
  };
}

const BRIEF_SYSTEM = `You are a master music producer and sound engineer. Convert the artist's direction into a production brief.
Reply with strict JSON only:
{"style":"afrobeats|amapiano|trap|drill|rnb|pop|house|ballad|dancehall|latin","mood":"dark|warm|bright|nostalgic|energetic|intimate","bpm":number,"bars":number,"energy":0..1,"keyRoot":0..11|null,"keyMode":"major"|"minor"|null,"notes":["short line"]}
Never invent vocals. Never output anything except JSON.`;

export async function parseBrief(
  text: string,
  fallback: { style: StyleId; mood: ProducerMood },
  opts: { useAI?: boolean } = {}
): Promise<ProducerBrief> {
  const local = parseBriefKeywords(text, fallback);
  if (!opts.useAI || !text.trim()) return local;
  const provider: Provider | null = hasKey("openai") ? "openai" : hasKey("anthropic") ? "anthropic" : null;
  if (!provider) return local;
  try {
    const raw = await chatComplete(
      provider,
      [
        { role: "system", content: BRIEF_SYSTEM },
        { role: "user", content: text.slice(0, 800) },
      ],
      provider === "openai" ? "gpt-4o-mini" : undefined
    );
    const jsonStart = raw.indexOf("{");
    const jsonEnd = raw.lastIndexOf("}");
    if (jsonStart < 0 || jsonEnd <= jsonStart) return local;
    const parsed = JSON.parse(raw.slice(jsonStart, jsonEnd + 1));
    const styles: StyleId[] = ["afrobeats", "amapiano", "trap", "drill", "rnb", "pop", "house", "ballad", "dancehall", "latin"];
    const moods: ProducerMood[] = ["dark", "warm", "bright", "nostalgic", "energetic", "intimate"];
    const style = styles.includes(parsed.style) ? (parsed.style as StyleId) : local.style;
    const mood = moods.includes(parsed.mood) ? (parsed.mood as ProducerMood) : local.mood;
    const bpm = Number.isFinite(Number(parsed.bpm)) ? clamp(Number(parsed.bpm), 55, 190) : local.bpm;
    const bars = Number.isFinite(Number(parsed.bars)) ? clamp(Math.round(Number(parsed.bars)), 4, 64) : local.bars;
    const energy = Number.isFinite(Number(parsed.energy)) ? clamp(Number(parsed.energy), 0, 1) : local.energy;
    const keyRoot = Number.isFinite(Number(parsed.keyRoot)) ? clamp(Math.round(Number(parsed.keyRoot)), 0, 11) : local.keyRoot;
    const keyMode = parsed.keyMode === "major" || parsed.keyMode === "minor" ? parsed.keyMode : local.keyMode;
    const notes = Array.isArray(parsed.notes)
      ? parsed.notes.filter((n: unknown): n is string => typeof n === "string").slice(0, 3)
      : local.notes;
    return { style, mood, bpm, bars, energy, keyRoot, keyMode, notes, source: "ai" };
  } catch {
    return local;
  }
}

/* ---------------------------------------------------------- instrumental */

export type InstrumentalProgress = (info: {
  stage: string;
  candidate: number;
  total: number;
  percent: number;
}) => void;

const STYLE_TAGLINES: Record<string, string> = {
  afrobeats: "Rolling afro percussion with a warm, danceable low end",
  amapiano: "Log-drum bass, airy keys and deep swing",
  trap: "Hard 808s with skittering modern hats",
  drill: "Sliding 808s and dark, sparse energy",
  rnb: "Silky keys, rich chords and a laid-back pocket",
  pop: "Bright, radio-ready lift with a singable topline",
  house: "Four-on-the-floor drive and club-ready lift",
  ballad: "Space, emotion and a vocal-first arrangement",
  dancehall: "Dembow bounce with island energy",
  latin: "Clave movement and warm, percussive colour",
};

export async function produceInstrumentalTakes(
  input: {
    buffer: AudioBuffer;
    options: ProducerOptions;
    brief?: ProducerBrief | null;
    takeCount?: number;
    onProgress?: InstrumentalProgress;
    onAnalysis?: (analysis: PerformanceAnalysis) => void;
  }
): Promise<{ analysis: PerformanceAnalysis; variants: InstrumentalVariant[] }> {
  const count = Math.max(1, Math.min(4, input.takeCount ?? 3));
  const progress = input.onProgress ?? (() => {});
  progress({ stage: "Listening to your idea", candidate: 0, total: count, percent: 0.02 });
  const analysis = await analyzePerformance(input.buffer, (p) =>
    progress({ stage: "Reading tempo, groove and key", candidate: 0, total: count, percent: 0.02 + p * 0.24 })
  );
  input.onAnalysis?.(analysis);

  const variants: InstrumentalVariant[] = [];
  for (let i = 0; i < count; i++) {
    const seed = (input.options.seed || 1) + i * 137;
    progress({ stage: i === 0 ? "Writing the arrangement" : "Producing an alternate take", candidate: i + 1, total: count, percent: 0.28 + (i / count) * 0.66 });
    const arrangement = buildArrangement(
      analysis,
      { ...input.options, seed },
      input.brief ? { style: input.brief.style, mood: input.brief.mood, notes: input.brief.notes } : null
    );
    const buffers = await renderArrangement(arrangement, {
      masterIt: true,
      master: {
        inputGain: 1,
        lowCut: 28,
        eqLow: 0.5,
        eqMid: -0.3,
        eqHigh: 0.8,
        compThreshold: -18,
        compRatio: 2.2,
        compAttack: 0.012,
        compRelease: 0.16,
        limiterThreshold: -1,
        ceiling: -1,
        outputGain: 0,
        targetLufs: -12.5,
        width: 1.14,
        saturation: 0.06 + i * 0.015,
        intensity: 0.7,
      },
      intensity: 0.68 + (i % 2) * 0.1,
      onProgress: (p) =>
        progress({
          stage: "Rendering real instruments",
          candidate: i + 1,
          total: count,
          percent: 0.28 + ((i + p) / count) * 0.66,
        }),
    });
    const metrics = instrumentalMetrics(buffers.mix);
    const density =
      (arrangement.drums.length + arrangement.bass.length + arrangement.chords.length) /
      Math.max(1, arrangement.bars * 16);
    const score = scoreInstrumental(metrics, density);
    const variationNames = ["Main take", "Alternate take", "Third take", "Fourth take"];
    variants.push({
      id: `inst_${Date.now().toString(36)}_${i}`,
      name: `${arrangement.styleName} · ${variationNames[i] ?? `Take ${i + 1}`}`,
      tagline: STYLE_TAGLINES[arrangement.style] ?? "A finished, release-ready production",
      arrangement,
      mix: buffers.mix,
      analysis,
      score,
      metrics,
      createdAt: Date.now(),
    });
  }
  variants.sort((a, b) => b.score - a.score);
  progress({ stage: "Finalising the best take", candidate: count, total: count, percent: 1 });
  return { analysis, variants };
}

/* --------------------------------------------------------------- vocals */

type VocalSettings = {
  autoTune: number;
  autoTuneScale: string;
  deEss: number;
  gate: number;
  leveler: number;
  warmth: number;
  exciter: number;
  widen: number;
  harmony: number;
  harmonyInterval: number;
  reverb: number;
  reverbRoom: number;
  tremolo: number;
  tremoloRate: number;
};

const VOCAL_PRESETS: { name: string; tagline: string; settings: VocalSettings }[] = [
  {
    name: "Modern Pop",
    tagline: "Polished, upfront and radio-ready",
    settings: {
      autoTune: 0.55, autoTuneScale: "C major", deEss: 0.5, gate: 0.18, leveler: 0.55,
      warmth: 0.18, exciter: 0.3, widen: 0.2, harmony: 0.16, harmonyInterval: 4,
      reverb: 0.18, reverbRoom: 0.42, tremolo: 0, tremoloRate: 5,
    },
  },
  {
    name: "Warm R&B",
    tagline: "Smooth, intimate and wide",
    settings: {
      autoTune: 0.35, autoTuneScale: "A minor", deEss: 0.42, gate: 0.14, leveler: 0.6,
      warmth: 0.36, exciter: 0.18, widen: 0.3, harmony: 0.24, harmonyInterval: 3,
      reverb: 0.26, reverbRoom: 0.55, tremolo: 0, tremoloRate: 5,
    },
  },
  {
    name: "Trap Lead",
    tagline: "Hard-tuned, bright and forward",
    settings: {
      autoTune: 0.85, autoTuneScale: "G minor", deEss: 0.42, gate: 0.22, leveler: 0.7,
      warmth: 0.1, exciter: 0.44, widen: 0.14, harmony: 0.1, harmonyInterval: 7,
      reverb: 0.12, reverbRoom: 0.35, tremolo: 0, tremoloRate: 5,
    },
  },
  {
    name: "Afro Smooth",
    tagline: "Warm top line with an afro pocket",
    settings: {
      autoTune: 0.5, autoTuneScale: "F major", deEss: 0.45, gate: 0.16, leveler: 0.6,
      warmth: 0.3, exciter: 0.26, widen: 0.24, harmony: 0.2, harmonyInterval: 3,
      reverb: 0.2, reverbRoom: 0.48, tremolo: 0.1, tremoloRate: 5.5,
    },
  },
  {
    name: "Raw & Natural",
    tagline: "Performance first, just tightened",
    settings: {
      autoTune: 0.12, autoTuneScale: "C major", deEss: 0.3, gate: 0.1, leveler: 0.42,
      warmth: 0.12, exciter: 0.1, widen: 0.06, harmony: 0, harmonyInterval: 4,
      reverb: 0.1, reverbRoom: 0.3, tremolo: 0, tremoloRate: 5,
    },
  },
];

function vocalMetrics(buffer: AudioBuffer): VocalCandidateMetrics {
  const m = quickTrackMetrics(buffer);
  const lufs = integratedLufsOf(buffer);
  const block = Math.max(1, Math.floor(buffer.sampleRate * 0.05));
  const levels: number[] = [];
  const channels = buffer.numberOfChannels;
  for (let start = 0; start + block <= buffer.length; start += block) {
    let sum = 0;
    for (let c = 0; c < channels; c++) {
      const d = buffer.getChannelData(c);
      for (let i = start; i < start + block; i += 2) sum += d[i] * d[i];
    }
    levels.push(Math.sqrt(sum / ((block / 2) * channels)));
  }
  levels.sort((a, b) => a - b);
  const p10 = levels[Math.floor(levels.length * 0.1)] ?? 0;
  const p90 = levels[Math.floor(levels.length * 0.9)] ?? 0;
  const levelConsistency = p90 > 1e-6 ? clamp(1 - (gainToDb(p90) - gainToDb(p10)) / 30, 0, 1) : 0;
  const noiseFloor = gainToDb(p10);
  return {
    lufs: Number.isFinite(lufs) ? lufs : -Infinity,
    peakDb: m.peakDb,
    crestDb: m.peakDb - m.rmsDb,
    lowPct: m.lowPct,
    midPct: m.midPct,
    highPct: m.highPct,
    levelConsistency,
    noiseFloorDb: noiseFloor,
  };
}

function scoreVocal(m: VocalCandidateMetrics): number {
  let score = 55;
  if (Number.isFinite(m.lufs)) score += Math.max(-8, 10 - Math.abs(m.lufs + 16) * 1.6);
  score += Math.max(-8, 8 - Math.abs(m.crestDb - 12) * 1.2);
  score += m.levelConsistency * 10;
  score += Math.max(-5, 5 - Math.abs(m.lowPct - 0.1) * 24);
  score += Math.max(-5, 5 - Math.abs(m.midPct - 0.58) * 22);
  score += Math.max(-5, 5 - Math.abs(m.highPct - 0.32) * 22);
  if (m.peakDb > -0.5) score -= 8;
  return Math.round(clamp(score, 35, 99));
}

async function applyVocalChain(
  buffer: AudioBuffer,
  settings: VocalSettings,
  onProgress: (p: number, label: string) => void
): Promise<AudioBuffer> {
  let b = buffer;
  const steps: { label: string; run: (x: AudioBuffer) => Promise<AudioBuffer> }[] = [];
  if (settings.autoTune > 0) steps.push({ label: "Tuning", run: (x) => autoTuneBuffer(x, settings.autoTuneScale, settings.autoTune, (p) => onProgress(p, "Tuning")) });
  if (settings.deEss > 0) steps.push({ label: "De-essing", run: (x) => deEssBuffer(x, settings.deEss, (p) => onProgress(p, "De-essing")) });
  if (settings.gate > 0) steps.push({ label: "Cleaning", run: (x) => gateBuffer(x, settings.gate, (p) => onProgress(p, "Cleaning")) });
  if (settings.leveler > 0) steps.push({ label: "Levelling", run: (x) => levelerBuffer(x, settings.leveler, (p) => onProgress(p, "Levelling")) });
  if (settings.warmth > 0) steps.push({ label: "Warming", run: (x) => warmthBuffer(x, settings.warmth, (p) => onProgress(p, "Warming")) });
  if (settings.exciter > 0) steps.push({ label: "Adding air", run: (x) => exciterBuffer(x, settings.exciter, (p) => onProgress(p, "Adding air")) });
  if (settings.widen > 0) steps.push({ label: "Widening", run: (x) => widenBuffer(x, settings.widen, (p) => onProgress(p, "Widening")) });
  if (settings.harmony > 0) steps.push({ label: "Harmonies", run: (x) => harmonyBuffer(x, settings.harmonyInterval, settings.harmony, (p) => onProgress(p, "Harmonies")) });
  if (settings.tremolo > 0) steps.push({ label: "Movement", run: (x) => tremoloBuffer(x, settings.tremoloRate, settings.tremolo, (p) => onProgress(p, "Movement")) });
  if (settings.reverb > 0) steps.push({ label: "Space", run: (x) => reverbBuffer(x, settings.reverbRoom, 2, settings.reverb, (p) => onProgress(p, "Space")) });

  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    onProgress(i / Math.max(1, steps.length), s.label);
    b = await s.run(b);
  }
  onProgress(1, "Finishing");
  const p = quickTrackMetrics(b).peakDb;
  if (Number.isFinite(p) && p > -1) {
    const g = dbToGain(-1 - p);
    for (let c = 0; c < b.numberOfChannels; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < d.length; i++) d[i] *= g;
    }
  }
  return b;
}

export type VocalProgress = (info: { stage: string; candidate: number; total: number; percent: number }) => void;

export async function produceVocalCandidates(input: {
  buffer: AudioBuffer;
  takeCount?: number;
  attempt?: number;
  onProgress?: VocalProgress;
  onCandidate?: (candidate: VocalCandidate, index: number) => void;
}): Promise<VocalCandidate[]> {
  const count = Math.max(1, Math.min(5, input.takeCount ?? 4));
  const progress = input.onProgress ?? (() => {});
  const attempt = Math.max(0, Math.round(input.attempt ?? 0));
  const rotated = [...VOCAL_PRESETS.slice(attempt % VOCAL_PRESETS.length), ...VOCAL_PRESETS.slice(0, attempt % VOCAL_PRESETS.length)];
  const presets = rotated.slice(0, count);
  const out: VocalCandidate[] = [];
  for (let i = 0; i < presets.length; i++) {
    const p = presets[i];
    const settings: VocalSettings = {
      ...p.settings,
      autoTune: Math.min(0.95, p.settings.autoTune + (attempt % 2 === 0 ? 0 : 0.06)),
      reverb: Math.min(0.4, p.settings.reverb + (attempt % 3) * 0.02),
      warmth: Math.min(0.5, p.settings.warmth + (attempt % 2) * 0.04),
    };
    progress({ stage: `Producing "${p.name}"`, candidate: i + 1, total: presets.length, percent: i / presets.length });
    const buffer = await applyVocalChain(input.buffer, settings, (pr, label) =>
      progress({
        stage: `${p.name} · ${label}`,
        candidate: i + 1,
        total: presets.length,
        percent: (i + pr) / presets.length,
      })
    );
    const metrics = vocalMetrics(buffer);
    const candidate: VocalCandidate = {
      id: `vox_${Date.now().toString(36)}_${i}`,
      name: p.name,
      tagline: p.tagline,
      preset: p.name,
      settings: settings as unknown as Record<string, number | string>,
      buffer,
      metrics,
      score: scoreVocal(metrics),
      notes: [
        `Tuning ${Math.round(settings.autoTune * 100)}% · level consistency ${Math.round(metrics.levelConsistency * 100)}%`,
        `Peak ${Number.isFinite(metrics.peakDb) ? metrics.peakDb.toFixed(1) : "-"} dB · crest ${metrics.crestDb.toFixed(1)} dB`,
      ],
      createdAt: Date.now(),
    };
    out.push(candidate);
    input.onCandidate?.(candidate, i);
  }
  out.sort((a, b) => b.score - a.score);
  progress({ stage: "Pick the one that feels right", candidate: presets.length, total: presets.length, percent: 1 });
  return out;
}

/* ------------------------------------------------------------- mastering */

export type MasterProgress = (info: { stage: string; candidate: number; total: number; percent: number }) => void;

export async function produceMasterCandidates(input: {
  buffer: AudioBuffer;
  analysis?: AudioAnalysis | null;
  platformId?: string;
  count?: number;
  creative?: unknown;
  onProgress?: MasterProgress;
}): Promise<MasterCandidate[]> {
  const count = Math.max(1, Math.min(4, input.count ?? 3));
  const progress = input.onProgress ?? (() => {});
  const platform = platformById((input.platformId as never) ?? "spotify");
  const analysis =
    input.analysis ??
    (await (await import("../analysis")).analyzeBuffer(input.buffer, (p) =>
      progress({ stage: "Measuring the mix", candidate: 0, total: count, percent: p * 0.2 })
    ));
  const intensities = [0.62, 0.78, 0.46, 0.9].slice(0, count);
  const names = ["Release Ready", "Loud & Proud", "Dynamic & Open", "Maximum Impact"];
  const out: MasterCandidate[] = [];
  for (let i = 0; i < count; i++) {
    progress({ stage: `Printing master ${i + 1} of ${count}`, candidate: i + 1, total: count, percent: 0.2 + (i / count) * 0.75 });
    const intensity = intensities[i];
    let profile = deriveMasterProfile(analysis, {
      platform: platform.id,
      intensity,
      targetLufs: platform.targetLufs + (i === 2 ? 0.8 : i === 1 ? -0.9 : 0),
    });
    if (input.creative) profile = applyCreativeProfile(profile, input.creative);
    const settings: MasterSettings = profileToSettings(profile, {
      inputGain: 1, lowCut: 30, eqLow: 0, eqMid: 0, eqHigh: 0,
      compThreshold: -18, compRatio: 2.5, compAttack: 0.01, compRelease: 0.15,
      limiterThreshold: -1, outputGain: 0, targetLufs: -14,
    });
    const buffer = cloneBuffer(input.buffer);
    finalizeMaster(buffer, settings);
    const after = {
      lufs: integratedLufsOf(buffer),
      peakDb: peakDbOf(buffer),
      crestDb: peakDbOf(buffer) - quickTrackMetrics(buffer).rmsDb,
      width: 1,
    };
    const before = {
      lufs: analysis.integratedLufs,
      peakDb: analysis.peakDb,
      crestDb: analysis.crestDb,
      width: analysis.stereo.width,
    };
    let score = 62;
    if (Number.isFinite(after.lufs)) score += Math.max(-10, 14 - Math.abs(after.lufs - platform.targetLufs) * 6);
    if (Number.isFinite(after.peakDb)) score += Math.max(-8, 10 - Math.abs(after.peakDb - platform.ceiling) * 8);
    score += clamp(10 - Math.abs(after.crestDb - (i === 2 ? 11 : 8)) * 1.2, -6, 8);
    out.push({
      id: `master_${Date.now().toString(36)}_${i}`,
      name: names[i],
      tagline:
        i === 0
          ? "Balanced, streaming-safe and loud enough to compete"
          : i === 1
            ? "Driven harder for maximum impact"
            : i === 2
              ? "Keeps the most dynamics and space"
              : "Aggressive club-grade loudness",
      platform: platform.id,
      targetLufs: settings.targetLufs,
      ceiling: settings.ceiling ?? platform.ceiling,
      width: settings.width ?? 1,
      saturation: settings.saturation ?? 0,
      buffer,
      settings,
      before,
      after: { ...after, lufs: Number.isFinite(after.lufs) ? Number(after.lufs.toFixed(2)) : -14, peakDb: Number.isFinite(after.peakDb) ? Number(after.peakDb.toFixed(2)) : -1 },
      score: Math.round(clamp(score, 35, 99)),
      notes: profile.notes.slice(0, 4),
      createdAt: Date.now(),
    });
  }
  out.sort((a, b) => b.score - a.score);
  progress({ stage: "Master ready", candidate: count, total: count, percent: 1 });
  return out;
}

/* ------------------------------------------------------------------ misc */

export function arrangementToNotes(arrangement: Arrangement): { notes: string[]; sections: string[] } {
  return {
    notes: arrangement.notes,
    sections: arrangement.sections.map((s) => `${s.label} · ${s.bars} bars`),
  };
}

export function stemsToBuffers(buffers: StemBuffers): { name: string; buffer: AudioBuffer }[] {
  return [
    { name: "Full instrumental", buffer: buffers.mix },
    { name: "Drums", buffer: buffers.drums },
    { name: "Bass", buffer: buffers.bass },
    { name: "Harmony", buffer: buffers.harmony },
    { name: "Melody", buffer: buffers.melody },
  ];
}
