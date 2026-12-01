"use client";

import type { MasterSettings } from "./engine";
import type { AudioAnalysis, QuickTrackMetrics } from "./analysis";
import { integratedLufsOf } from "./analysis";
import {
  applyGainDb,
  clamp,
  dbToGain,
  fadeEdges,
  limitBuffer,
  midSide,
  peakDbOf,
  setMidSide,
} from "./dsp";

export type PlatformId = "spotify" | "apple" | "youtube" | "club" | "loud" | "podcast" | "cinema";

export const PLATFORM_PRESETS: {
  id: PlatformId;
  label: string;
  detail: string;
  targetLufs: number;
  ceiling: number;
}[] = [
  { id: "spotify", label: "Spotify", detail: "Streaming reference · −14 LUFS", targetLufs: -14, ceiling: -1 },
  { id: "apple", label: "Apple Music", detail: "Sound Check · −16 LUFS", targetLufs: -16, ceiling: -1 },
  { id: "youtube", label: "YouTube", detail: "Normalised playback · −14 LUFS", targetLufs: -14, ceiling: -1 },
  { id: "club", label: "Club / DJ", detail: "Loud and punchy · −9 LUFS", targetLufs: -9, ceiling: -0.8 },
  { id: "loud", label: "Loud master", detail: "Maximum impact · −8 LUFS", targetLufs: -8, ceiling: -0.8 },
  { id: "podcast", label: "Podcast / Voice", detail: "Speech-first · −16 LUFS", targetLufs: -16, ceiling: -1 },
  { id: "cinema", label: "Cinema / Score", detail: "Dynamic headroom · −18 LUFS", targetLufs: -18, ceiling: -1 },
];

export type MasterProfile = {
  targetLufs: number;
  ceiling: number;
  lowCut: number;
  eqLow: number;
  eqMid: number;
  eqHigh: number;
  compThreshold: number;
  compRatio: number;
  compAttack: number;
  compRelease: number;
  width: number;
  saturation: number;
  intensity: number;
  notes: string[];
};

export type EngineerReport = {
  before: AudioAnalysis;
  after: AudioAnalysis;
  profile: MasterProfile;
  notes: string[];
  provider: string;
  targetLufs: number;
  ceiling: number;
  createdAt: number;
};

export type MixAdjustment = {
  gain: number;
  eqLow: number;
  eqMid: number;
  eqHigh: number;
};

function fmtSigned(v: number, digits = 1) {
  return `${v > 0 ? "+" : ""}${v.toFixed(digits)}`;
}

/**
 * Deterministic mix-balancing from measured track tone. No model is involved:
 * this is the guaranteed baseline that always runs.
 */
export function mixAdjustment(metrics: QuickTrackMetrics, kind: "vocal" | "instrumental" | "import"): MixAdjustment {
  const isVocal = kind === "vocal";
  const targetRms = isVocal ? -20 : -18.5;
  let gain = Number.isFinite(metrics.rmsDb)
    ? dbToGain(targetRms - metrics.rmsDb)
    : 1;
  // never let a track push the master into clipping before the limiter
  if (Number.isFinite(metrics.peakDb)) gain = Math.min(gain, dbToGain(-1.5 - metrics.peakDb));
  gain = clamp(gain, 0.18, 3);

  const lowRef = isVocal ? 0.12 : 0.3;
  const midRef = isVocal ? 0.56 : 0.48;
  const highRef = isVocal ? 0.32 : 0.22;
  const eqLow = clamp((lowRef - metrics.lowPct) * 14, -2.5, 2.5);
  const eqMid = clamp((midRef - metrics.midPct) * 10, -1.8, 1.8);
  const eqHigh = clamp((highRef - metrics.highPct) * 11, -2.2, 2.2);

  return {
    gain: Number(gain.toFixed(2)),
    eqLow: Number(eqLow.toFixed(1)),
    eqMid: Number(eqMid.toFixed(1)),
    eqHigh: Number(eqHigh.toFixed(1)),
  };
}

export function platformById(id: PlatformId) {
  return PLATFORM_PRESETS.find((p) => p.id === id) ?? PLATFORM_PRESETS[0];
}

/**
 * Deterministic mastering decisions derived only from measurement. This is the
 * quality floor: it runs even when no AI model is connected.
 */
export function deriveMasterProfile(
  a: AudioAnalysis,
  opts: {
    platform?: PlatformId;
    targetLufs?: number;
    intensity?: number;
    genre?: string;
  } = {}
): MasterProfile {
  const platform = platformById(opts.platform ?? "spotify");
  const targetLufs = clamp(opts.targetLufs ?? platform.targetLufs, -20, -7);
  const ceiling = clamp(platform.ceiling, -3, -0.1);
  const intensity = clamp(opts.intensity ?? 0.62, 0, 1);
  const notes: string[] = [];

  const lowPct = a.spectral.sub + a.spectral.bass;
  const midPct = a.spectral.lowMid + a.spectral.mid;
  const highPct = a.spectral.highMid + a.spectral.presence + a.spectral.air;
  const lowRef = 0.3;
  const midRef = 0.48;
  const highRef = 0.22;

  const eqLow = clamp((lowRef - lowPct) * 13, -3, 3);
  const eqMid = clamp((midRef - midPct) * 9, -2.5, 2.5);
  let eqHigh = clamp((highRef - highPct) * 11, -2.5, 2.5);

  // protect a thin master from becoming brittle; tame an over-bright one
  if (a.spectral.presence > 0.16) eqHigh -= 1.2;
  if (a.spectral.air < 0.02) eqHigh += 0.8;
  if (a.stereo.correlation < 0.15) {
    eqHigh -= 0.5;
    notes.push("The mix is very wide — high end was tamed slightly to protect mono fold-down.");
  }

  const lowCut = a.dcOffset > 0.0025 ? 34 : a.spectral.sub > 0.14 ? 31 : 26;
  if (a.dcOffset > 0.0025) notes.push("DC offset detected — a gentle 34 Hz roll-off keeps the bass clean.");

  const crest = Number.isFinite(a.crestDb) ? a.crestDb : 12;
  const compAmount = clamp((crest - 7) / 11, 0, 1) * (0.55 + intensity * 0.7);
  const compThreshold = clamp(-12 - compAmount * 11, -26, -8);
  const compRatio = Number((1.35 + compAmount * 1.45 + intensity * 0.25).toFixed(2));
  const compAttack = Number((0.006 + compAmount * 0.018).toFixed(3));
  const compRelease = Number((0.1 + compAmount * 0.13).toFixed(3));

  let width = 1.04;
  if (a.stereo.width < 0.12 && a.stereo.correlation > 0.82) width = 1.18;
  else if (a.stereo.width > 0.65 || a.stereo.correlation < 0.25) width = 0.98;
  else if (a.stereo.width < 0.25) width = 1.1;
  width = clamp(width + (intensity - 0.6) * 0.06, 0.9, 1.3);

  const saturation = clamp(0.015 + intensity * 0.075 + (targetLufs > -12 ? 0.035 : 0), 0, 0.35);

  if (Math.abs(eqLow) > 0.6) {
    notes.push(`Low end is ${eqLow > 0 ? "light" : "heavy"} — low shelf ${fmtSigned(eqLow)} dB.`);
  }
  if (Math.abs(eqHigh) > 0.6) {
    notes.push(`Top end is ${eqHigh > 0 ? "soft" : "bright"} — high shelf ${fmtSigned(eqHigh)} dB.`);
  }
  notes.push(
    `Crest factor ${crest.toFixed(1)} dB — ${compRatio.toFixed(1)}:1 glue compression at ${compThreshold.toFixed(1)} dB.`
  );
  notes.push(`Target ${targetLufs.toFixed(0)} LUFS with a ${ceiling.toFixed(1)} dBTP ceiling.`);

  return {
    targetLufs,
    ceiling,
    lowCut,
    eqLow: Number(clamp(eqLow, -3, 3).toFixed(2)),
    eqMid: Number(clamp(eqMid, -3, 3).toFixed(2)),
    eqHigh: Number(clamp(eqHigh, -3, 3).toFixed(2)),
    compThreshold: Number(compThreshold.toFixed(2)),
    compRatio,
    compAttack,
    compRelease,
    width: Number(width.toFixed(2)),
    saturation: Number(saturation.toFixed(2)),
    intensity,
    notes,
  };
}

type CreativeProfile = {
  tone?: string;
  punch?: number;
  energy?: number;
  width?: number;
  loudness?: number;
  notes?: unknown;
};

/**
 * A model may suggest creative direction, but every value is mapped through a
 * narrow, clamped vocabulary. The local engine still owns EQ, dynamics,
 * limiter and loudness decisions.
 */
export function applyCreativeProfile(base: MasterProfile, raw: unknown): MasterProfile {
  if (!raw || typeof raw !== "object") return base;
  const p = raw as CreativeProfile;
  const next: MasterProfile = { ...base, notes: [...base.notes] };
  const tone = typeof p.tone === "string" ? p.tone.toLowerCase() : "";

  if (tone.includes("warm")) {
    next.eqLow = clamp(next.eqLow + 0.8, -3, 3);
    next.eqHigh = clamp(next.eqHigh - 0.5, -2.5, 2.5);
    next.notes.push("Creative direction: warm, front-footed low mids.");
  } else if (tone.includes("bright") || tone.includes("crisp") || tone.includes("air")) {
    next.eqHigh = clamp(next.eqHigh + 0.9, -2.5, 2.5);
    next.notes.push("Creative direction: open, crisp top end.");
  } else if (tone.includes("punch")) {
    next.compThreshold = clamp(next.compThreshold - 1.2, -26, -8);
    next.compRatio = clamp(next.compRatio + 0.25, 1.2, 4);
    next.notes.push("Creative direction: extra punch and transient snap.");
  } else if (tone.includes("neutral") || tone.includes("balanced")) {
    next.notes.push("Creative direction: neutral, transparent balance.");
  }

  const num = (v: unknown): number => {
    const n = typeof v === "number" ? v : parseFloat(String(v));
    return Number.isFinite(n) ? n : NaN;
  };

  const punch = num(p.punch);
  if (Number.isFinite(punch)) {
    const v = clamp(punch, 0, 1);
    next.compThreshold = clamp(next.compThreshold - v * 1.5, -26, -8);
    next.compRatio = clamp(next.compRatio + v * 0.35, 1.2, 4);
    next.saturation = clamp(next.saturation + v * 0.03, 0, 0.35);
  }

  const width = num(p.width);
  if (Number.isFinite(width)) {
    next.width = clamp(next.width + (clamp(width, 0, 1) - 0.5) * 0.22, 0.88, 1.32);
  }

  const loudness = Number.isFinite(num(p.loudness)) ? num(p.loudness) : NaN;
  const energy = num(p.energy);
  if (Number.isFinite(loudness)) {
    next.targetLufs = clamp(loudness, -18, -7);
  } else if (Number.isFinite(energy)) {
    next.targetLufs = clamp(next.targetLufs + (clamp(energy, 0, 1) - 0.5) * 2, -18, -7);
  }

  if (Array.isArray(p.notes)) {
    p.notes
      .filter((n): n is string => typeof n === "string" && n.trim().length > 0)
      .slice(0, 3)
      .forEach((n) => next.notes.push(n.trim().slice(0, 140)));
  }

  // final guard rails — nothing can escape the safe zone
  next.eqLow = clamp(next.eqLow, -3.5, 3.5);
  next.eqMid = clamp(next.eqMid, -3, 3);
  next.eqHigh = clamp(next.eqHigh, -3, 3);
  next.compThreshold = clamp(next.compThreshold, -26, -8);
  next.compRatio = clamp(next.compRatio, 1.2, 4);
  next.width = clamp(next.width, 0.88, 1.32);
  next.saturation = clamp(next.saturation, 0, 0.35);
  next.targetLufs = clamp(next.targetLufs, -18, -7);
  return next;
}

export function profileToSettings(profile: MasterProfile, prev: MasterSettings): MasterSettings {
  return {
    ...prev,
    inputGain: 1,
    lowCut: profile.lowCut,
    eqLow: profile.eqLow,
    eqMid: profile.eqMid,
    eqHigh: profile.eqHigh,
    compThreshold: profile.compThreshold,
    compRatio: profile.compRatio,
    compAttack: profile.compAttack,
    compRelease: profile.compRelease,
    limiterThreshold: profile.ceiling,
    ceiling: profile.ceiling,
    outputGain: 0,
    targetLufs: profile.targetLufs,
    width: profile.width,
    saturation: profile.saturation,
    intensity: profile.intensity,
  };
}

export function settingsToProfile(settings: MasterSettings): MasterProfile {
  return {
    targetLufs: settings.targetLufs ?? -14,
    ceiling: settings.ceiling ?? settings.limiterThreshold ?? -1,
    lowCut: settings.lowCut ?? 30,
    eqLow: settings.eqLow ?? 0,
    eqMid: settings.eqMid ?? 0,
    eqHigh: settings.eqHigh ?? 0,
    compThreshold: settings.compThreshold ?? -18,
    compRatio: settings.compRatio ?? 2.5,
    compAttack: settings.compAttack ?? 0.01,
    compRelease: settings.compRelease ?? 0.15,
    width: settings.width ?? 1,
    saturation: settings.saturation ?? 0,
    intensity: settings.intensity ?? 0.6,
    notes: [],
  };
}

/**
 * Final delivery stage shared by every export: stereo width, analogue-style
 * saturation, true-peak limiting and loudness normalisation to the target.
 */
export function finalizeMaster(buffer: AudioBuffer, settings: MasterSettings): AudioBuffer {
  const width = clamp(settings.width ?? 1, 0.5, 1.8);
  const saturation = clamp(settings.saturation ?? 0, 0, 1);
  const targetLufs = clamp(settings.targetLufs ?? -14, -24, -5);
  const ceiling = clamp(settings.ceiling ?? settings.limiterThreshold ?? -1, -3, -0.1);

  if (buffer.numberOfChannels > 1 && Math.abs(width - 1) > 0.001) {
    const { mid, side } = midSide(buffer);
    for (let i = 0; i < side.length; i++) side[i] *= width;
    setMidSide(buffer, mid, side);
  }

  if (saturation > 0.001) {
    const k = 1 + saturation * 5;
    const norm = Math.tanh(k);
    const mix = saturation * 0.45;
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const d = buffer.getChannelData(c);
      for (let i = 0; i < d.length; i++) {
        const x = d[i];
        const shaped = Math.tanh(k * x) / norm;
        d[i] = x * (1 - mix) + shaped * mix;
      }
    }
  }

  fadeEdges(buffer, 0.004);

  for (let pass = 0; pass < 3; pass++) {
    const lufs = integratedLufsOf(buffer);
    if (!Number.isFinite(lufs)) break;
    const delta = targetLufs - lufs;
    if (Math.abs(delta) < 0.15) break;
    applyGainDb(buffer, clamp(delta, -9, 9));
    limitBuffer(buffer, ceiling);
  }

  // Guarantee the ceiling even if the loudness target needed a lot of gain.
  // Do not peak-normalise afterwards: that would push the loudness above the
  // requested target on dynamic mixes.
  limitBuffer(buffer, ceiling);

  if (!Number.isFinite(targetLufs)) {
    const peak = peakDbOf(buffer);
    if (Number.isFinite(peak) && peak < ceiling - 0.05) {
      applyGainDb(buffer, ceiling - peak);
      limitBuffer(buffer, ceiling);
    }
  }

  return buffer;
}
